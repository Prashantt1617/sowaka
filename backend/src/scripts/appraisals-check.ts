/**
 * Appraisals (features.appraisals): the shared arithmetic and a whole cycle, from budget to a scheduled
 * release, on a scratch database with a made-up company.
 *
 *   npm run appraisals:check     (MONGODB_DB=appraisals_scratch; point MONGODB_URI at a throwaway mongod)
 */
import { closeDb, companies, connectDb, getDb } from '../config/db';
import { appraisalsOn } from '../routes/appraisals.routes';
import * as S from '../services/appraisals.service';
import { bandCounts, costOf, cycleDates, defaultMethod, placeInBands, rateRowLabel, RATE_ROWS, suggestSplit, suggestion } from '../shared/appraisals';

let failures = 0;
function ok(label: string, pass: boolean, detail: unknown = ''): void {
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${!pass && detail !== '' ? `\n      ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
}
async function refused(label: string, p: Promise<unknown>, status: number) {
  try { await p; ok(label, false, 'was not refused'); } catch (e) { ok(label, e instanceof S.AppraisalError && e.status === status, e instanceof Error ? e.message : e); }
}

const ORG = 'appr-check', OTHER = 'appr-other', ID = '2027-04';
const L = 1_00_000_00; // ₹1,00,000 in paise

async function main() {
  if (!/scratch/.test(process.env.MONGODB_DB ?? '')) throw new Error('Run on a scratch database (MONGODB_DB=…_scratch)');
  await connectDb();
  const db = getDb();
  await db.dropDatabase();

  console.log('Arithmetic');
  ok('band counts add up to the team', [7, 10, 11, 29].every((n) => bandCounts(defaultMethod('bell').bell.bands, n).reduce((a, b) => a + b, 0) === n));
  ok('10 people: 1, 2, 4, 2, 1', JSON.stringify(bandCounts(defaultMethod('bell').bell.bands, 10)) === '[1,2,4,2,1]');
  const ppl = Array.from({ length: 10 }, (_, i) => ({ userId: `u${i}`, name: `P${i}`, designation: '', score: 2.6 + i * 0.2, ctcPaise: 10 * L }));
  const placed = placeInBands(defaultMethod('bell').bell.bands, ppl);
  ok('the best score goes to the top band', placed[0].people[0].userId === 'u9' && placed[4].people[0].userId === 'u0');
  ok('band cost is CTC × increment', placed[0].cost === costOf(10 * L, 18));
  ok('rating rows read 4.5 – 5.0 … Below 3.0', rateRowLabel(RATE_ROWS, 0) === '4.5 – 5.0' && rateRowLabel(RATE_ROWS, 1) === '4.0 – 4.4' && rateRowLabel(RATE_ROWS, 4) === 'Below 3.0');
  const rate = defaultMethod('rate');
  const full = suggestion(rate, ppl, 100 * L), squeezed = suggestion(rate, ppl, 2 * L);
  ok('rating based maps scores to increments (4.4 → 11%, 3.6 → 8%, 2.6 → 0%)', full.u9 === 11 && full.u5 === 8 && full.u0 === 0, full);
  ok('scale down keeps the total within budget', ppl.reduce((s, p) => s + costOf(p.ctcPaise, squeezed[p.userId]), 0) <= 2 * L);
  ok('manual suggests nothing', Object.keys(suggestion(defaultMethod('manual'), ppl, L)).length === 0);
  const split = suggestSplit(10 * L, [{ team: 'A', people: ppl.slice(0, 5) }, { team: 'B', people: ppl.slice(5) }]);
  ok('a split stays within the company budget, in ₹10,000 steps', split.A + split.B <= 10 * L && split.A % 10_000_00 === 0 && split.B > split.A);
  ok('cycle dates: budget by 5 Mar, effective 1 April 2027, joined before 1 October 2026', cycleDates(ID).budgetBy === 'by 5 Mar' && cycleDates(ID).effectiveLabel === '1 April 2027' && cycleDates(ID).joinedBefore === '2026-10-01');

  console.log('A company and its people');
  await companies().insertOne({ id: ORG, name: 'Check Co', features: { appraisals: true } } as never);
  await companies().insertOne({ id: OTHER, name: 'Other Co', features: {} } as never);
  const mk = (i: number, department: string, joined = '2025-01-01', extra: Record<string, unknown> = {}) => ({ userId: `c${i}`, org: ORG, name: `Person ${String(i).padStart(2, '0')}`, department, designation: 'Staff', joiningDate: new Date(joined), ...extra });
  const users = [
    ...Array.from({ length: 10 }, (_, i) => mk(i, 'Design')),
    ...Array.from({ length: 3 }, (_, i) => mk(20 + i, 'Tech')),
    mk(30, 'Tech', '2026-11-01'), // joined too late
    mk(31, 'Tech', '2025-01-01', { exit: { lastWorkingDay: '2027-01-31' } }), // leaving
    mk(32, 'Leadership'), // founders are left out
    mk(33, 'Tech'), // no reviews
    { userId: 'head-d', org: ORG, name: 'Design Head', department: 'Leadership' },
    { userId: 'head-t', org: ORG, name: 'Tech Head', department: 'Leadership' },
  ];
  await db.collection('users').insertMany(users);
  await db.collection('salary_structures').insertMany(users.filter((u) => u.userId.startsWith('c')).map((u, i) => ({ org: ORG, userId: u.userId, annualCtcPaise: (8 + i) * L })));
  await db.collection('feedback_records').insertMany(users.filter((u) => u.userId.startsWith('c') && u.userId !== 'c33').flatMap((u, i) => [
    { employeeUserId: u.userId, period: '2026-06', status: 'sent', overallScore: 3 + (i % 5) * 0.4 },
    { employeeUserId: u.userId, period: '2026-03', status: 'sent', overallScore: 1 }, // before the last appraisal: not counted
    { employeeUserId: u.userId, period: '2026-07', status: 'saved', overallScore: 1 }, // not sent: not counted
  ]));
  const roster = await S.peopleOf(ORG, cycleDates(ID).joinedBefore, '2026-04');
  ok('teams by department, founders left out', JSON.stringify(roster.teams.map((t) => [t.team, t.people.length])) === '[["Design",10],["Tech",3]]', roster.teams.map((t) => [t.team, t.people.length]));
  ok('a score is the average of sent reviews since the last appraisal', roster.teams[0].people[0].score === 3);

  await db.collection('appraisal_cycles').insertOne({
    org: ORG, id: ID, stage: 'budget', companyBudgetPaise: 30 * L,
    teams: [S.newTeam('Design', 'head-d', 'bell', 10 * L), S.newTeam('Tech', 'head-t', 'manual', 3 * L)],
    demoReplies: [{ team: 'Design' }],
    release: { letter: 'Salary revision letter', seeAt: cycleDates(ID).seeAt, headsSee: true },
  });

  console.log('Settings');
  await refused('no months is refused', S.saveSettings(ORG, { sameEveryYear: true, months: [] }), 400);
  const set = await S.saveSettings(ORG, { sameEveryYear: true, months: ['Oct', 'Apr', 'Xyz'], teams: [{ team: 'Tech', months: ['Jan'] }, { team: 'Nope', months: ['Jan'] }] });
  ok('months in financial-year order, unknown ones and teams dropped', JSON.stringify(set.months) === '["Apr","Oct"]' && set.teams.length === 1);
  ok('settings read back with the teams to pick from', JSON.stringify((await S.getSettings(ORG)).teams) === '["Design","Tech"]');

  console.log('1 · Budget');
  let c = await S.readCycle(ORG, ID);
  ok('the cycle reads its teams with people and CTC', c.teams[0].people.length === 10 && c.teams[0].ctcPaise > 0 && c.teams[0].head.name === 'Design Head');
  ok('bell curve allowed from 10 people only', c.teams[0].bellAllowed && !c.teams[1].bellAllowed);
  await refused('bell curve refused for a team of 3', S.saveMethod(ORG, ID, 'Tech', { method: 'bell' }), 400);
  await refused('bands that do not add to 100% are refused', S.saveMethod(ORG, ID, 'Design', { method: 'bell', bell: { bands: [{ share: 50 }] } }), 400);
  c = await S.saveMethod(ORG, ID, 'Design', { method: 'bell', bell: { bands: [{ share: 10, inc: 20 }] } });
  ok('a band’s increment is saved', c.teams[0].method.bell.bands[0].inc === 20);
  c = await S.saveBudget(ORG, ID, { teams: [{ team: 'Tech', budgetPaise: 3 * L + 50_000_00 }] });
  ok('a team budget is saved', c.teams[1].budgetPaise === 3 * L + 50_000_00 && c.givenPaise === 13 * L + 50_000_00);
  c = await S.suggestBudgetSplit(ORG, ID);
  ok('Suwi’s split fits the company budget', c.givenPaise <= c.companyBudgetPaise && c.teams.every((t) => t.budgetPaise > 0));
  await S.saveBudget(ORG, ID, { companyBudgetPaise: 1 * L });
  await refused('sending more than the company budget is refused', S.sendToHeads(ORG, ID), 400);
  await S.saveBudget(ORG, ID, { companyBudgetPaise: 30 * L, teams: [{ team: 'Design', budgetPaise: 20 * L }, { team: 'Tech', budgetPaise: 1 * L }] });

  console.log('2–3 · Recommendations and HR review');
  c = await S.sendToHeads(ORG, ID);
  const d = c.teams[0], t = c.teams[1];
  ok('sent: the demo head answered with the method’s increments', c.stage === 'review' && d.status === 'submitted' && d.people.every((p) => p.rec === p.suggested));
  ok('the other head is waited on', t.status === 'waiting' && t.finalPaise == null);
  ok('the demo reply fits the team’s budget', (d.recommendedPaise ?? 0) <= d.budgetPaise, [d.recommendedPaise, d.budgetPaise]);
  await refused('budgets are fixed once sent', S.saveBudget(ORG, ID, { companyBudgetPaise: L }), 409);
  c = await S.remindHeads(ORG, ID, ['Tech', 'Design']);
  ok('a nudge is recorded for the waiting head only', c.teams[1].reminded && !c.teams[0].reminded && (await db.collection('appraisal_reminders').countDocuments({ org: ORG })) === 1);
  await refused('a change without a reason is refused', S.setFinal(ORG, ID, 'Design', { userId: d.people[0].userId, pct: 7 }), 400);
  c = await S.setFinal(ORG, ID, 'Design', { userId: d.people[0].userId, pct: 7, reason: 'Market correction' });
  const ed = c.teams[0].people[0];
  ok('HR’s change is kept with its reason and the head’s %', ed.final === 7 && ed.edited?.reason === 'Market correction' && ed.edited.from === d.people[0].rec);
  c = await S.setFinal(ORG, ID, 'Design', { userId: d.people[0].userId, pct: d.people[0].rec });
  ok('back to the head’s % clears the change', c.teams[0].people[0].edited === null);
  await refused('the waiting team can’t be approved', S.approveTeam(ORG, ID, 'Tech'), 409);
  c = await S.fillForHead(ORG, ID, 'Tech');
  {
    const f = c.teams[1];
    ok('HR fills in for a manual head from the budget, within it', f.status === 'submitted' && f.recsBy === 'hr' && f.people.every((p) => (p.rec ?? 0) > 0 && (p.rec! * 2) % 1 === 0) && (f.recommendedPaise ?? 0) <= f.budgetPaise && (f.recommendedPaise ?? 0) > f.budgetPaise * 0.8, [f.recommendedPaise, f.budgetPaise, f.people.map((p) => p.rec)]);
    const hi = [...f.people].sort((a, b) => b.score - a.score);
    ok('a higher score gets at least as much', (hi[0].rec ?? 0) >= (hi[hi.length - 1].rec ?? 0));
  }
  c = await S.sendBack(ORG, ID, 'Tech', 'Please type each increment');
  ok('sent back with a note', c.teams[1].status === 'sent_back' && c.teams[1].sentBackNote === 'Please type each increment');
  await S.fillForHead(ORG, ID, 'Tech');
  await S.approveTeam(ORG, ID, 'Design');
  await refused('release waits for every team', S.moveToRelease(ORG, ID), 409);
  await S.approveTeam(ORG, ID, 'Tech');
  await refused('an approved team can’t be changed', S.setFinal(ORG, ID, 'Tech', { userId: c.teams[1].people[0].userId, pct: 5, reason: 'x' }), 409);
  c = await S.moveToRelease(ORG, ID);
  ok('every team approved: on to release', c.stage === 'release');

  console.log('4 · Release');
  await refused('people must see it before the new salaries start', S.saveRelease(ORG, ID, { seeAt: '2027-04-02T10:00' }), 400);
  c = await S.saveRelease(ORG, ID, { seeAt: '2027-03-29T09:30', headsSee: false });
  ok('release settings saved', c.release.seeAt === '2027-03-29T09:30' && c.release.headsSee === false);
  const before = JSON.stringify(await db.collection('salary_structures').find({ org: ORG }).project({ _id: 0 }).toArray());
  c = await S.scheduleRelease(ORG, ID, true);
  ok('release scheduled', c.stage === 'scheduled');
  ok('salary structures untouched by scheduling', JSON.stringify(await db.collection('salary_structures').find({ org: ORG }).project({ _id: 0 }).toArray()) === before);
  c = await S.scheduleRelease(ORG, ID, false);
  ok('a scheduled release can be cancelled', c.stage === 'release');

  console.log('Only where switched on');
  ok('on for the company with the switch', await appraisalsOn(ORG));
  ok('off for a company without it', !(await appraisalsOn(OTHER)) && !(await appraisalsOn(undefined)));
  await refused('another company can’t read this cycle', S.readCycle(OTHER, ID), 404);

  await db.dropDatabase();
}

main().catch((e) => { console.error(e); failures += 1; }).finally(async () => {
  await closeDb();
  console.log(failures ? `\n${failures} FAILED` : '\nall passed');
  process.exit(failures ? 1 : 0);
});
