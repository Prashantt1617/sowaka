/**
 * Scratch-database check of who is on each Grow list: Give (services/feedback360/give.service.ts),
 * the manager's Team list and the reviewer picker (manage.service.ts).
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27133 npm run feedback360-give:check
 *
 * Boss leads Meera and Lead; Meera leads Riya, Arjun, Leaving (on notice), Gone (offboarded) and a
 * hidden support login; Lead leads Sam. Orphan's manager has left. Drops and recreates its own
 * database and refuses any other.
 */
import { closeDb, companies, connectDb, feedback360Replies, feedback360Reviewers, feedback360Settings, feedback360Windows, feedbackRecords, getDb, users } from '../config/db';
import { demoSettings } from './feedback360-demo-data';
import { giveFor, givePage } from '../services/feedback360/give.service';
import { reviewersFor, searchPeople, teamView } from '../services/feedback360/manage.service';

const DB = 'feedback360_give_scratch';
const ORG = 'f360-give-scratch';
let failed = 0;
function check(name: string, ok: boolean, got?: unknown) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `  → ${JSON.stringify(got)?.slice(0, 600)}`}`);
  if (!ok) failed += 1;
}
const person = (userId: string, name: string, managerUserId?: string, extra: Record<string, unknown> = {}) => ({
  userId, name, email: `${userId}@sowaka.test`, org: ORG, lifecycleStatus: 'active', managerUserId, designation: 'Designer', department: 'Design', joiningDate: new Date('2025-04-01'), ...extra,
});
type GV = Extract<Awaited<ReturnType<typeof giveFor>>, { setUp: true }>;

(async () => {
  await connectDb();
  const db = getDb();
  if (db.databaseName !== DB) throw new Error(`refusing to run against ${db.databaseName}`);
  await db.dropDatabase();
  await connectDb();

  // 22 Dec 2026: December's window is open; November's has closed; January's opens on 20 Jan.
  const now = new Date('2026-12-22T06:00:00.000Z');
  await companies().insertOne({ id: ORG, name: 'Scratch', features: { feedback360: true } } as never);
  await feedback360Settings().insertOne(demoSettings(ORG, now));
  await feedback360Windows().insertMany([
    { org: ORG, period: '2026-11', opensOn: '2026-11-20', closesOn: '2026-11-30', createdAt: now },
    { org: ORG, period: '2026-12', opensOn: '2026-12-20', closesOn: '2026-12-31', createdAt: now },
    { org: ORG, period: '2027-01', opensOn: '2027-01-20', closesOn: '2027-01-31', createdAt: now },
  ]);
  await users().insertMany([
    person('boss', 'Boss Rao'),
    person('loner', 'Lone Wolf'),
    person('meera', 'Meera Iyer', 'boss', { designation: 'Design lead' }),
    person('lead', 'Lead Shah', 'boss', { department: 'Engineering' }),
    person('sam', 'Sam Paul', 'lead', { department: 'Engineering' }),
    person('riya', 'Riya Menon', 'meera'),
    person('arjun', 'Arjun Nair', 'meera', { joiningDate: new Date('2026-12-01') }),
    person('leaving', 'Leaving Das', 'meera', { lifecycleStatus: 'notice' }),
    person('gone', 'Gone Bose', 'meera', { lifecycleStatus: 'offboarded' }),
    person('support', 'Support Login', 'meera', { hiddenFromDirectory: true }),
    person('coach', 'Coach Counsellor', undefined, { isCounsellor: true }),
    person('orphan', 'Orphan Jain', 'gone'),
    person('finance', 'Fin Kaur', 'boss', { department: 'Finance', designation: 'Controller' }),
    ...Array.from({ length: 30 }, (_, i) => person(`p${i}`, `Person ${String(i).padStart(2, '0')}`, 'boss', { department: 'Ops' })),
  ] as never[]);
  const U = async (id: string) => (await users().findOne({ userId: id }))! as never;

  // December picks.
  await feedback360Reviewers().insertMany([
    // Meera, a manager, is also picked to review Sam (Lead's report) in his team group, as a peer.
    { org: ORG, period: '2026-12', subjectUserId: 'sam', group: 'team', giverUserIds: ['meera', 'riya', 'arjun'], pickedAt: now },
    // Riya reviews her own manager as a stakeholder, besides her upward (team) feedback.
    { org: ORG, period: '2026-12', subjectUserId: 'meera', group: 'stakeholders', giverUserIds: ['riya', 'finance'], pickedAt: now },
    // A leaver and a hidden login picked before they left / were hidden: never listed.
    { org: ORG, period: '2026-12', subjectUserId: 'gone', group: 'collaborators', giverUserIds: ['riya', 'arjun', 'sam'], pickedAt: now },
    { org: ORG, period: '2026-12', subjectUserId: 'support', group: 'collaborators', giverUserIds: ['riya', 'arjun', 'sam'], pickedAt: now },
    // Finance reviews Riya as a collaborator.
    { org: ORG, period: '2026-12', subjectUserId: 'riya', group: 'collaborators', giverUserIds: ['finance', 'sam', 'lead'], pickedAt: now },
  ] as never[]);

  // ── Give ──
  const meera = (await giveFor(ORG, await U('meera'), now)) as GV;
  const meeraTeam = meera.team.people.map((p) => `${p.userId}:${p.group}`).sort();
  check('manager: every current report is on her list (on notice too)', ['riya:review', 'arjun:review', 'leaving:review'].every((x) => meeraTeam.includes(x)), meeraTeam);
  check('manager: leavers and hidden logins are not', !meeraTeam.some((x) => x.startsWith('gone') || x.startsWith('support')), meeraTeam);
  check('manager: a peer she was picked to review in his team group is listed too', meeraTeam.includes('sam:team'), meeraTeam);
  check('manager: her own manager (upward feedback) is listed', meera.manager?.userId === 'boss', meera.manager);
  check('manager: the total counts reports, the peer, her manager and her self-review', meera.total === 3 + 1 + 1 + 1, meera.total);

  const riya = (await giveFor(ORG, await U('riya'), now)) as GV;
  check('report: her manager in the manager slot (team group)', riya.manager?.userId === 'meera' && riya.manager.group === 'team', riya.manager);
  check('report: and her manager as a stakeholder she was picked for', riya.stakeholders.people.some((p) => p.userId === 'meera'), riya.stakeholders.people);
  check('report: the peer she was picked for', riya.team.people.some((p) => p.userId === 'sam'), riya.team.people);
  check('report: a leaver or hidden login she was picked for is not listed', !riya.collaborators.people.some((p) => p.userId === 'gone' || p.userId === 'support'), riya.collaborators.people);
  check('report: self-review goes to her manager', riya.self?.managerName === 'Meera Iyer', riya.self);
  check('report: total = manager + stakeholder + peer + self', riya.total === 4, riya.total);
  check('report: her stakeholder page for her manager opens', (await givePage(ORG, await U('riya'), 'meera', 'stakeholders', now)).canGive);
  const toMgr = await givePage(ORG, await U('riya'), 'meera', 'team', now);
  check('report: the page says Meera is her manager', toMgr.relation === 'manager', toMgr.relation);

  const orphan = (await giveFor(ORG, await U('orphan'), now)) as GV;
  check('manager has left: no self-review and no manager on the list', orphan.self === null && orphan.manager === null, { self: orphan.self, manager: orphan.manager });
  check('manager has left: self-review refused', (await givePage(ORG, await U('orphan'), 'orphan', 'self', now).then(() => false, (e) => e.statusCode === 403)));

  const fin = (await giveFor(ORG, await U('finance'), now)) as GV;
  check('picked giver: sees Riya in collaborators and Meera in stakeholders', fin.collaborators.people.some((p) => p.userId === 'riya') && fin.stakeholders.people.some((p) => p.userId === 'meera'), fin);

  // A new joiner: joined after November's window opened, so "joined" shows on the page.
  const toArjun = await givePage(ORG, await U('sam'), 'arjun', 'team', now).catch((e) => e);
  check('a page for someone you are not asked about is refused', toArjun.statusCode === 403, toArjun);
  const arjunPage = await givePage(ORG, await U('meera'), 'sam', 'team', now);
  check('a peer page: not a new joiner, no joined date', arjunPage.joinedOn === null && arjunPage.relation === 'team', arjunPage);
  await feedback360Reviewers().updateOne({ org: ORG, period: '2026-12', subjectUserId: 'arjun', group: 'stakeholders' }, { $set: { giverUserIds: ['finance'], pickedAt: now } }, { upsert: true });
  const newJoiner = await givePage(ORG, await U('finance'), 'arjun', 'stakeholders', now);
  check('a new joiner: joined date on the page', newJoiner.joinedOn === '2026-12-01' && newJoiner.firstTime, newJoiner);

  // ── Between windows: 5 Jan 2027, December closed, January opens on 20 Jan ──
  const jan5 = new Date('2027-01-05T06:00:00.000Z');
  await feedback360Replies().insertOne({ org: ORG, period: '2026-12', subjectUserId: 'meera', giverUserId: 'riya', group: 'team', answers: [{ questionId: 'q', question: 'Q', score: 4 }], sentAt: now });
  const between = (await giveFor(ORG, await U('riya'), jan5)) as GV;
  check('no window open: when the next opens and closes', between.window === null && between.nextOpensOn === '2027-01-20' && between.nextClosesOn === '2027-01-31', between);
  check('no window open: December closed, 1 of 4 given, 3 missed', between.closed?.period === '2026-12' && between.closed.closesOn === '2026-12-31' && between.closed.total === 4 && between.closed.missed === 3, between.closed);
  const loner = (await giveFor(ORG, await U('loner'), jan5)) as GV;
  check('no window open: nobody on the list last time, no closed note', loner.closed === null, loner.closed);
  const boss = (await giveFor(ORG, await U('boss'), jan5)) as GV;
  check('no window open: a manager missed every report’s monthly review', boss.closed?.missed === 33 && boss.closed.total === 33, boss.closed);

  // ── The manager's Team list ──
  await feedbackRecords().insertMany([
    { managerUserId: 'meera', employeeUserId: 'riya', period: '2026-11', status: 'sent', overallScore: 4, parameters: [{ parameterId: 'p1', name: 'Quality', score: 4 }], createdAt: now, updatedAt: now, sentAt: now },
    { managerUserId: 'meera', employeeUserId: 'riya', period: '2026-12', status: 'sent', overallScore: 3, parameters: [{ parameterId: 'p1', name: 'Quality', score: 3 }], createdAt: now, updatedAt: now, sentAt: now },
  ] as never[]);
  await feedback360Replies().insertOne({ org: ORG, period: '2026-11', subjectUserId: 'riya', giverUserId: 'riya', group: 'self', answers: [{ questionId: 's', question: 'S', score: 5 }], sentAt: now });
  const team = await teamView(ORG, await U('meera'), jan5);
  const ids = team.people.map((p) => p.userId).sort().join();
  check('team list: every current direct report, nobody else', ids === 'arjun,leaving,riya', ids);
  const r = team.people.find((p) => p.userId === 'riya');
  check('team list: Riya’s latest overall and her self-review score', r?.score === 3 && r.self === 5, r);
  check('team list: someone with nothing yet has no score', team.people.find((p) => p.userId === 'arjun')?.score === null);
  check('team list: the team’s overall month by month', team.months.map((m) => `${m.period}:${m.score}`).join() === '2026-11:4,2026-12:3', team.months);
  check('team list: only a manager has one', (await teamView(ORG, await U('riya'), jan5)).people.length === 0);

  // ── The picker ──
  const pick = await reviewersFor(ORG, await U('meera'), 'riya', now);
  const suggested = pick.groups.flatMap((g) => g.suggested.map((p) => p.userId));
  check('picker: never suggests a hidden login, a leaver or a counsellor', !suggested.some((id) => ['support', 'gone', 'coach'].includes(id)), suggested);
  const all = (await searchPeople(ORG, await U('meera'), '')).people.map((p) => p.userId);
  check('search: no hidden login, leaver or counsellor', !all.some((id) => ['support', 'gone', 'coach'].includes(id)), all);
  const thirty = (await searchPeople(ORG, await U('meera'), 'Person')).people;
  check('search: every match, not the first 25', thirty.length === 30, thirty.length);
  const byDept = (await searchPeople(ORG, await U('meera'), 'finance')).people.map((p) => p.userId);
  check('search: by department or role across departments', byDept.includes('finance'), byDept);

  await db.dropDatabase();
  await closeDb();
  console.log(failed ? `\n${failed} FAILED` : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch(async (error) => {
  console.error(error);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
