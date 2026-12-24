/**
 * Scratch-database check of Setup › Performance › 360 feedback (services/feedback360/setup.service.ts).
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27133 npm run feedback360:setup-check
 *
 * Drops and recreates its own database and refuses any other.
 */
import { closeDb, companies, connectDb, feedback360Replies, feedback360Reviewers, getDb, growGoals, users } from '../config/db';
import { GrowError } from '../services/feedback360/people';
import { receivedFor } from '../services/feedback360/received.service';
import { deleteQuarter, deleteWindow, getSetup, saveQuarter, saveSettings, saveWindow, windowProgress } from '../services/feedback360/setup.service';
import { goalsFor } from '../services/goals.service';
import { reviewersFor, saveReviewers } from '../services/feedback360/manage.service';

const DB = 'feedback360_setup_scratch';
const ORG = 'f360-setup';
let failed = 0;
function check(name: string, ok: boolean, got?: unknown) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `  → ${JSON.stringify(got)?.slice(0, 600)}`}`);
  if (!ok) failed += 1;
}
const refusal = async (fn: () => Promise<unknown>) => { try { await fn(); return null; } catch (e) { return e instanceof GrowError ? e : null; } };
const person = (userId: string, name: string, managerUserId?: string, extra: Record<string, unknown> = {}) => ({ userId, name, email: `${userId}@sowaka.test`, org: ORG, lifecycleStatus: 'active', managerUserId, ...extra });

const groups = (over: Record<string, Record<string, unknown>> = {}) => [
  { key: 'manager', on: true, weight: 40, ...over.manager },
  { key: 'team', on: true, weight: 30, named: false, questions: [{ text: 'Gives clear direction' }, { text: '  Recognises   good work ' }], ...over.team },
  { key: 'stakeholders', on: true, weight: 30, named: true, questions: [{ id: 'stake-delivers', text: 'Delivers what was agreed' }], ...over.stakeholders },
  { key: 'collaborators', on: false, weight: 0, named: false, questions: [], ...over.collaborators },
];

(async () => {
  await connectDb();
  const db = getDb();
  if (db.databaseName !== DB) throw new Error(`refusing to run against ${db.databaseName}`);
  await db.dropDatabase();
  await connectDb();
  const now = new Date('2026-12-24T06:00:00.000Z');

  await companies().insertOne({ id: ORG, name: 'Scratch', features: { feedback360: true } } as never);
  await users().insertMany([
    person('meera', 'Meera Iyer'),
    person('riya', 'Riya Menon', 'meera', { employeeId: 'E2', department: 'Design' }),
    person('arjun', 'Arjun', 'riya'), person('kabir', 'Kabir', 'riya'),
    person('gone', 'Gone', 'riya', { lifecycleStatus: 'offboarded' }),
    person('hidden', 'Support login', undefined, { hiddenFromDirectory: true }),
  ] as never[]);

  // ——— Nothing saved: nothing assumed
  const empty = await getSetup(ORG, now);
  check('nothing saved: no settings, windows or quarters', empty.settings === null && !empty.windows.length && !empty.quarters.length, empty);
  const before = await receivedFor(ORG, 'riya', now);
  check('the app says not set up', before.enabled && !before.setUp);

  // ——— Settings
  check('needs the groups', (await refusal(() => saveSettings(ORG, {}, 'meera', now)))?.statusCode === 400);
  check('an anonymous group needs the fewest replies', (await refusal(() => saveSettings(ORG, { groups: groups() }, 'meera', now)))?.statusCode === 400);
  check('fewest replies below 2 is refused', (await refusal(() => saveSettings(ORG, { groups: groups(), minReplies: 1 }, 'meera', now)))?.statusCode === 400);
  check('a group that is on needs a question', (await refusal(() => saveSettings(ORG, { groups: groups({ team: { questions: [] } }), minReplies: 3 }, 'meera', now)))?.statusCode === 400);
  check('a share must be 1 to 100', (await refusal(() => saveSettings(ORG, { groups: groups({ team: { weight: 0 } }), minReplies: 3 }, 'meera', now)))?.statusCode === 400);
  check('the same question twice is refused', (await refusal(() => saveSettings(ORG, { groups: groups({ team: { questions: [{ text: 'Same' }, { text: 'same' }] } }), minReplies: 3 }, 'meera', now)))?.statusCode === 400);
  check('self-review on needs a question', (await refusal(() => saveSettings(ORG, { groups: groups(), minReplies: 3, self: { on: true } }, 'meera', now)))?.statusCode === 400);
  check('all groups off is refused', (await refusal(() => saveSettings(ORG, { groups: groups({ manager: { on: false }, team: { on: false }, stakeholders: { on: false } }), minReplies: 3 }, 'meera', now)))?.statusCode === 400);

  const saved = (await saveSettings(ORG, { groups: groups(), minReplies: 3, self: { on: true, questions: [{ text: 'What went well' }] }, voiceSeconds: 90 }, 'meera', now)).settings!;
  const team = saved.groups.find((g) => g.key === 'team')!;
  check('saved: four groups in order, the manager always named', saved.groups.map((g) => g.key).join() === 'manager,team,stakeholders,collaborators' && saved.groups[0]!.named === true, saved.groups);
  check('questions trimmed and given ids', team.questions.map((q) => q.text).join('|') === 'Gives clear direction|Recognises good work' && team.questions.every((q) => /^team-/.test(q.id)), team.questions);
  check('an id that came in is kept', saved.groups.find((g) => g.key === 'stakeholders')!.questions[0]!.id === 'stake-delivers');
  check('rules saved', saved.minReplies === 3 && saved.self.on && saved.voiceSeconds === 90 && saved.showAnonymousReplies === false, saved);
  const renamed = (await saveSettings(ORG, { groups: groups({ team: { questions: [{ id: team.questions[0]!.id, text: 'Sets clear direction' }, team.questions[1]] } }), minReplies: 3, self: saved.self }, 'meera', now)).settings!;
  check('renaming a question keeps its id; a cleared voice limit is removed', renamed.groups[1]!.questions[0]!.id === team.questions[0]!.id && renamed.groups[1]!.questions[0]!.text === 'Sets clear direction' && renamed.voiceSeconds === null, renamed);
  const after = await receivedFor(ORG, 'riya', now);
  check('the app is now set up', after.enabled && after.setUp === true);

  // ——— Windows
  check('window: needs a month', (await refusal(() => saveWindow(ORG, '2026-13', { opensOn: '2026-12-01', closesOn: '2026-12-31' }, now)))?.statusCode === 400);
  check('window: closes before it opens', (await refusal(() => saveWindow(ORG, '2026-12', { opensOn: '2026-12-20', closesOn: '2026-12-10' }, now)))?.statusCode === 400);
  check('window: closing date already past', (await refusal(() => saveWindow(ORG, '2026-11', { opensOn: '2026-11-20', closesOn: '2026-11-30' }, now)))?.statusCode === 400);
  let setup = await saveWindow(ORG, '2026-12', { opensOn: '2026-12-20', closesOn: '2026-12-31' }, now);
  check('window saved and open today', setup.windows.length === 1 && setup.windows[0]!.state === 'open' && setup.windows[0]!.replies === 0, setup.windows);
  check('window: overlapping another is refused', (await refusal(() => saveWindow(ORG, '2027-01', { opensOn: '2026-12-31', closesOn: '2027-01-20' }, now)))?.statusCode === 409);
  setup = await saveWindow(ORG, '2027-01', { opensOn: '2027-01-20', closesOn: '2027-01-31' }, now);
  check('next window is upcoming, newest first', setup.windows[0]!.period === '2027-01' && setup.windows[0]!.state === 'upcoming');
  setup = await saveWindow(ORG, '2027-01', { opensOn: '2027-01-22', closesOn: '2027-01-31' }, now);
  check('an upcoming window can move', setup.windows[0]!.opensOn === '2027-01-22' && setup.windows.length === 2);

  // ——— Progress: counts only, everyone listed
  await feedback360Reviewers().insertOne({ org: ORG, period: '2026-12', subjectUserId: 'riya', group: 'stakeholders', giverUserIds: ['meera', 'arjun'], pickedAt: now } as never);
  await feedback360Replies().insertMany([
    { org: ORG, period: '2026-12', subjectUserId: 'riya', giverUserId: 'arjun', group: 'team', answers: [], sentAt: now },
    { org: ORG, period: '2026-12', subjectUserId: 'riya', giverUserId: 'meera', group: 'stakeholders', answers: [], sentAt: now },
    { org: ORG, period: '2026-12', subjectUserId: 'riya', giverUserId: 'riya', group: 'self', answers: [], sentAt: now },
  ] as never[]);
  const progress = await windowProgress(ORG, '2026-12');
  const riya = progress.people.find((p) => p.userId === 'riya')!;
  check('progress lists every active person, not leavers or hidden logins', progress.people.map((p) => p.userId).sort().join() === 'arjun,kabir,meera,riya', progress.people.map((p) => p.userId));
  check('team falls back to the reports still here (2), 1 replied', riya.groups.team?.asked === 2 && riya.groups.team?.replied === 1, riya);
  check('stakeholders: 2 picked, 1 replied', riya.groups.stakeholders?.asked === 2 && riya.groups.stakeholders?.replied === 1, riya);
  check('self-review in, manager review not yet; a group that is off is not listed', riya.self === true && riya.managerReview === false && !('collaborators' in riya.groups), riya);
  check('someone with no manager has no manager review to wait for', progress.people.find((p) => p.userId === 'meera')!.managerReview === null);
  check('no names of who replied', !JSON.stringify(progress).includes('giverUserId'));
  check('progress: a month with no window is 404', (await refusal(() => windowProgress(ORG, '2026-10')))?.statusCode === 404);
  check('a window with replies cannot be removed', (await refusal(() => deleteWindow(ORG, '2026-12', now)))?.statusCode === 409);
  setup = await deleteWindow(ORG, '2027-01', now);
  check('an empty window can be removed', setup.windows.length === 1);
  check('a closed window keeps its dates', (await refusal(() => saveWindow(ORG, '2026-12', { opensOn: '2026-12-20', closesOn: '2027-01-05' }, new Date('2027-01-02T06:00:00Z'))))?.statusCode === 409);

  // ——— HR picks reviewers for the next window (the picker the app's manager screen uses)
  await saveWindow(ORG, '2027-01', { opensOn: '2027-01-22', closesOn: '2027-01-31' }, now);
  const hr = { userId: 'hr', org: ORG, dashboardAccess: true } as never;
  const picker = await reviewersFor(ORG, hr, 'riya', now);
  check('HR opens the picker for the next window; team starts as their reports', picker.window?.period === '2027-01' && picker.groups.map((g) => g.key).join() === 'team,stakeholders' && picker.groups[0]!.auto && picker.groups[0]!.picked.length === 2, picker);
  check('an anonymous group needs the fewest replies picked', (await refusal(() => saveReviewers(ORG, hr, 'riya', { groups: { team: ['arjun'] } }, now)))?.statusCode === 400);
  const picked = await saveReviewers(ORG, hr, 'riya', { groups: { stakeholders: ['meera'] } }, now);
  check('HR saves a pick', picked.groups.find((g) => g.key === 'stakeholders')!.picked.map((p) => p.userId).join() === 'meera');
  check('and it shows in that month\'s counts', (await windowProgress(ORG, '2027-01')).people.find((p) => p.userId === 'riya')!.groups.stakeholders?.asked === 1);
  check('someone without the dashboard cannot pick for a person who is not their report', (await refusal(() => reviewersFor(ORG, { userId: 'kabir', org: ORG } as never, 'riya', now)))?.statusCode === 403);

  // ——— Goal quarters
  const q = { startsOn: '2027-01-01', endsOn: '2027-03-31', opensOn: '2026-12-20', setBy: '2027-01-10', lookBackOpensOn: '2027-03-20' };
  check('quarter: needs a quarter', (await refusal(() => saveQuarter(ORG, '2027-Q5', q, now)))?.statusCode === 400);
  check('quarter: due before it opens', (await refusal(() => saveQuarter(ORG, '2027-Q1', { ...q, setBy: '2026-12-01' }, now)))?.statusCode === 400);
  check('quarter: look-back before goals are due', (await refusal(() => saveQuarter(ORG, '2027-Q1', { ...q, lookBackOpensOn: '2027-01-05' }, now)))?.statusCode === 400);
  check('before any quarter: the app says goals are not set up', ((await goalsFor(ORG, { userId: 'riya', org: ORG } as never, now)) as { setUp?: boolean }).setUp === false);
  setup = await saveQuarter(ORG, '2027-Q1', q, now);
  check('quarter saved, running (goals are open)', setup.quarters.length === 1 && setup.quarters[0]!.label === 'Jan – Mar 2027' && setup.quarters[0]!.state === 'running' && setup.quarters[0]!.goals === 0, setup.quarters);
  const opened = (await goalsFor(ORG, { userId: 'riya', org: ORG } as never, now)) as { setUp?: boolean; current?: { quarter?: string; canWrite?: boolean } };
  check('the app now opens that quarter', opened.setUp === true && opened.current?.quarter === '2027-Q1' && opened.current?.canWrite === true, opened);
  check('quarter: overlapping another is refused', (await refusal(() => saveQuarter(ORG, '2027-Q2', { ...q, startsOn: '2027-03-15', endsOn: '2027-06-30', setBy: '2027-04-10', lookBackOpensOn: '2027-06-20' }, now)))?.statusCode === 409);
  await growGoals().insertOne({ id: 'g1', org: ORG, userId: 'riya', quarter: '2027-Q1', text: 'Ship 3 flows', status: 'waiting', versions: [], sentAt: now, createdAt: now, updatedAt: now } as never);
  check('a quarter with goals cannot be removed', (await refusal(() => deleteQuarter(ORG, '2027-Q1', now)))?.statusCode === 409);
  check('and shows its goal count', (await getSetup(ORG, now)).quarters[0]!.goals === 1);

  await db.dropDatabase();
  await closeDb();
  console.log(failed ? `\n${failed} FAILED` : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch(async (e) => { console.error(e); await closeDb().catch(() => undefined); process.exit(1); });
