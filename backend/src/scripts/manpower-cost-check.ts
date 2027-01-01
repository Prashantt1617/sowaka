/**
 * Manpower costing end to end (companies.features.manpowerCosting, services/manpowerCost.service.ts):
 * expense heads (add, rename, remove, the same name back), a month's expenses typed and imported
 * from a sheet (preview first, then applied), and the report by location against a pay run's
 * payslips, with invented people in the `sowaka` org. The switch off answers 403.
 *
 * Scratch database only:
 *   MONGODB_URI=mongodb://127.0.0.1:27133 npm run manpower-cost:check
 */
import { companies, connectDb, getDb, manpowerExpenses, payrollRuns, payslips, users } from '../config/db';
import type { User } from '../models/user.model';
import {
  addExpenseHead, getMonthExpenses, importMonthExpenses, listExpenseHeads, manpowerCostReport, removeExpenseHead, renameExpenseHead, saveMonthExpenses,
} from '../services/manpowerCost.service';

let passed = 0;
let failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`); }
}
async function refusal(work: () => Promise<unknown>): Promise<{ status?: number; message: string }> {
  try { await work(); return { message: '' }; } catch (error) {
    const e = error as { statusCode?: number; message?: string };
    return { status: e.statusCode, message: e.message ?? String(error) };
  }
}

const ORG = 'sowaka';
const P = '2026-11';
const person = (userId: string, employeeId: string, location: string | undefined, extra: Partial<User> = {}): User => ({
  userId, employeeId, name: `Employee ${employeeId}`, email: `${userId}@sowaka.test`, org: ORG, lifecycleStatus: 'active', role: 'employee',
  joiningDate: new Date('2025-01-01T00:00:00Z'), department: 'Production', ...(location ? { location } : {}), ...extra,
} as User);

(async () => {
  await connectDb();
  const db = getDb();
  if (!/_scratch$/.test(db.databaseName)) throw new Error(`refusing to run against ${db.databaseName}: set MONGODB_DB=manpower_cost_scratch`);
  await db.dropDatabase();
  await connectDb();

  await companies().insertMany([{ id: ORG, name: 'Sowaka (scratch)', features: {} }, { id: 'other', name: 'Other', features: { manpowerCosting: true } }] as never);
  await users().insertMany([
    person('hr', 'H1', 'Head office', { name: 'HR Admin', dashboardAccess: true, dashboardAdmin: true }),
    person('a', 'E1', 'Plant 01'),
    person('b', 'E2', 'Plant 01'),
    person('c', 'E3', 'Plant 02'),
    person('d', 'E10', 'Plant 02'),
    person('e', 'E5', undefined),
    // Left in October: not on November's grid. Joins in December: not yet. A service account: never.
    person('gone', 'E6', 'Plant 01', { lifecycleStatus: 'offboarded', endDate: new Date('2026-10-20T00:00:00Z') }),
    person('later', 'E7', 'Plant 01', { joiningDate: new Date('2026-12-05T00:00:00Z') }),
    person('svc', 'S1', 'Plant 01', { hiddenFromDirectory: true } as never),
    // Added by HR and never finished onboarding in the app: works here all the same (most of a company can be like this).
    person('new', 'E11', 'Plant 02', { lifecycleStatus: 'onboarding' }),
    // Two people on one employee ID: a sheet can't say which.
    person('twin1', 'E8', 'Plant 02'),
    person('twin2', 'e8', 'Plant 02'),
    { ...person('x', 'E1', 'Plant 01'), org: 'other' },
  ]);

  console.log('The switch');
  const off = await refusal(() => listExpenseHeads('hr'));
  ok('off: 403', off.status === 403, off);
  ok('off: the report too', (await refusal(() => manpowerCostReport('hr', P))).status === 403);
  await companies().updateOne({ id: ORG }, { $set: { 'features.manpowerCosting': true } });

  console.log('Expense heads');
  ok('none to begin with: nothing is built in', (await listExpenseHeads('hr')).heads.length === 0);
  const stay = (await addExpenseHead('hr', { name: '  Stay ' })).head;
  const travel = (await addExpenseHead('hr', { name: 'Travel' })).head;
  const food = (await addExpenseHead('hr', { name: 'Food' })).head;
  ok('three added, in the order made, names tidied', JSON.stringify((await listExpenseHeads('hr')).heads.map((h) => h.name)) === '["Stay","Travel","Food"]');
  ok('the same name again is refused', (await refusal(() => addExpenseHead('hr', { name: 'stay' }))).status === 409);
  ok('no name is refused', (await refusal(() => addExpenseHead('hr', { name: ' ' }))).status === 400);
  await renameExpenseHead('hr', travel.id, { name: 'Travel & conveyance' });
  ok('renamed', (await listExpenseHeads('hr')).heads[1].name === 'Travel & conveyance');
  ok('renamed onto another is refused', (await refusal(() => renameExpenseHead('hr', travel.id, { name: 'FOOD' }))).status === 409);
  const spare = (await addExpenseHead('hr', { name: 'Uniform' })).head;
  ok('an unused head is removed outright', (await removeExpenseHead('hr', spare.id)).keptForPastMonths === false && (await listExpenseHeads('hr')).heads.length === 3);

  console.log('A month, typed');
  const empty = await getMonthExpenses('hr', P);
  ok('the grid lists who worked that month, by location then employee ID', JSON.stringify(empty.people.map((p) => p.employeeId)) === '["H1","E1","E2","E3","E8","e8","E10","E11","E5"]', empty.people.map((p) => `${p.location}:${p.employeeId}`));
  ok('someone still "onboarding" in the app is listed: the joining date decides', empty.people.some((p) => p.userId === 'new'));
  ok('joins next month: not on this one, on the next', !empty.people.some((p) => p.userId === 'later') && (await getMonthExpenses('hr', '2026-12')).people.some((p) => p.userId === 'later'));
  ok('a service account is never listed and can\'t be saved for', !empty.people.some((p) => p.userId === 'svc') && (await refusal(() => saveMonthExpenses('hr', { period: P, rows: [{ userId: 'svc', amounts: { [stay.id]: 100 } }] }))).status === 400);
  ok('nobody on record without a location is hidden: "No location", last', empty.people.at(-1)?.location === 'No location');
  await saveMonthExpenses('hr', { period: P, rows: [
    { userId: 'a', amounts: { [stay.id]: 6_000_00, [food.id]: 2_500_00 } },
    { userId: 'c', amounts: { [stay.id]: 4_000_00, [travel.id]: 1_200_00 } },
  ] });
  let month = await getMonthExpenses('hr', P);
  const amountsOf = (m: typeof month, id: string) => m.people.find((p) => p.userId === id)?.amounts ?? {};
  ok('saved figures come back', amountsOf(month, 'a')[stay.id] === 6_000_00 && amountsOf(month, 'a')[food.id] === 2_500_00 && amountsOf(month, 'c')[travel.id] === 1_200_00);
  await saveMonthExpenses('hr', { period: P, rows: [{ userId: 'a', amounts: { [food.id]: 3_000_00 } }, { userId: 'c', amounts: { [travel.id]: null } }] });
  month = await getMonthExpenses('hr', P);
  ok('one head changed, the others left alone', amountsOf(month, 'a')[stay.id] === 6_000_00 && amountsOf(month, 'a')[food.id] === 3_000_00);
  ok('a cleared figure is gone', amountsOf(month, 'c')[travel.id] === undefined && amountsOf(month, 'c')[stay.id] === 4_000_00);
  await saveMonthExpenses('hr', { period: P, rows: [{ userId: 'b', amounts: { [food.id]: 100 } }] });
  await saveMonthExpenses('hr', { period: P, rows: [{ userId: 'b', amounts: { [food.id]: 0 } }] });
  ok('a person with nothing left keeps no row', (await manpowerExpenses().countDocuments({ org: ORG, period: P, userId: 'b' })) === 0);
  ok('clearing for someone with no row makes none', (await saveMonthExpenses('hr', { period: P, rows: [{ userId: 'd', amounts: { [food.id]: null } }] })).saved === 1 && (await manpowerExpenses().countDocuments({ org: ORG, userId: 'd' })) === 0);
  ok('another month is its own', (await getMonthExpenses('hr', '2026-12')).people.every((p) => Object.keys(p.amounts).length === 0));
  ok('December lists the December joiner', (await getMonthExpenses('hr', '2026-12')).people.some((p) => p.userId === 'later'));
  ok('someone from another company is refused', (await refusal(() => saveMonthExpenses('hr', { period: P, rows: [{ userId: 'x', amounts: { [food.id]: 100 } }] }))).status === 400);
  ok('a negative or fractional amount is refused', (await refusal(() => saveMonthExpenses('hr', { period: P, rows: [{ userId: 'a', amounts: { [food.id]: -5 } }] }))).status === 400 && (await refusal(() => saveMonthExpenses('hr', { period: P, rows: [{ userId: 'a', amounts: { [food.id]: 10.5 } }] }))).status === 400);
  ok('an unknown head is refused', (await refusal(() => saveMonthExpenses('hr', { period: P, rows: [{ userId: 'a', amounts: { ffffffffffffffffffffffff: 100 } }] }))).status === 400);
  ok('a bad month is refused', (await refusal(() => getMonthExpenses('hr', '2026-13'))).status === 400);

  console.log('A month, from a sheet');
  const sheet = [
    { row: 2, employeeId: 'e1', amounts: { [stay.id]: '6,000', [travel.id]: '₹ 1,500.50', [food.id]: '' } },
    { row: 3, employeeId: 'E2', amounts: { [stay.id]: 'Rs. 3000/-', [food.id]: 'abc' } },
    { row: 4, employeeId: 'E3', amounts: { [stay.id]: '0' } },
    { row: 5, employeeId: 'E99', amounts: { [stay.id]: '100' } },
    { row: 6, employeeId: 'E8', amounts: { [stay.id]: '100' } },
    { row: 7, employeeId: 'E1', amounts: { [stay.id]: '999' } },
    { row: 8, employeeId: '', amounts: { [stay.id]: '5' } },
    { row: 9, employeeId: 'E10', amounts: { [stay.id]: '-' } },
  ];
  const preview = await importMonthExpenses('hr', { period: P, rows: sheet });
  ok('the preview saves nothing', preview.applied === false && amountsOf(await getMonthExpenses('hr', P), 'b')[stay.id] === undefined);
  ok('differences only: travel for E1, stay for E2, stay cleared for E3', JSON.stringify(preview.changes.map((c) => [c.employeeId, c.headName, c.fromPaise, c.toPaise])) === JSON.stringify([['E1', 'Travel & conveyance', 0, 1_500_50], ['E2', 'Stay', 0, 3_000_00], ['E3', 'Stay', 4_000_00, 0]]), preview.changes);
  ok('a figure already there counts as the same', preview.same === 1);
  ok('rows that are nobody, no ID, or two people', JSON.stringify(preview.unmatched.map((u) => u.row)) === '[5,6,8]', preview.unmatched);
  ok('a cell that is not an amount, and a person twice', JSON.stringify(preview.errors.map((e) => [e.row, e.column])) === '[[3,"Food"],[7,""]]', preview.errors);
  const done = await importMonthExpenses('hr', { period: P, rows: sheet, apply: true });
  month = await getMonthExpenses('hr', P);
  ok('applied: the same changes, now saved', done.applied && done.changes.length === 3 && amountsOf(month, 'a')[travel.id] === 1_500_50 && amountsOf(month, 'b')[stay.id] === 3_000_00);
  ok('blank cells left figures alone; 0 cleared one', amountsOf(month, 'a')[food.id] === 3_000_00 && amountsOf(month, 'c')[stay.id] === undefined);
  ok('the sheet again changes nothing', (await importMonthExpenses('hr', { period: P, rows: sheet })).changes.length === 0);

  console.log('The report');
  const none = await manpowerCostReport('hr', P);
  ok('no pay run: says so, expenses only', none.run === null && none.totals.salaryPaise === 0 && none.totals.expensesPaise === 6_000_00 + 1_500_50 + 3_000_00 + 3_000_00, none.totals);
  const slip = (userId: string, employeeId: string, grossPaise: number, employerTotal = 0) => ({ org: ORG, userId, employeeId, employeeName: `Employee ${employeeId}`, department: 'Production', grossPaise, employer: { totalPaise: employerTotal } });
  const draft = await payrollRuns().insertOne({ org: ORG, period: P, status: 'draft' } as never);
  await payslips().insertMany([slip('a', 'E1', 1), slip('b', 'E2', 1)].map((s) => ({ ...s, runId: draft.insertedId.toHexString() })) as never);
  const paid = await payrollRuns().insertOne({ org: ORG, period: P, status: 'approved' } as never);
  await payslips().insertMany([slip('a', 'E1', 30_000_00, 3_600_00), slip('b', 'E2', 20_000_00, 2_400_00), slip('c', 'E3', 25_000_00), slip('e', 'E5', 18_000_00), slip('ghost', 'E77', 10_000_00)].map((s) => ({ ...s, runId: paid.insertedId.toHexString() })) as never);
  const r = await manpowerCostReport('hr', P);
  ok('the furthest-along run of the month is used', r.run?.status === 'approved' && r.run.id === paid.insertedId.toHexString());
  ok('locations in order, "No location" last', JSON.stringify(r.locations.map((l) => l.name)) === '["Head office","Plant 01","Plant 02","No location"]', r.locations.map((l) => l.name));
  const p1 = r.locations[1];
  const p2 = r.locations[2];
  ok('everyone who worked the month is listed, as on the expenses page: with no payslip, no salary', p2.people === 5 && p2.rows.filter((x) => !x.onPayRun).length === 4 && p2.rows.some((x) => x.userId === 'new' && x.salaryPaise === 0 && x.totalPaise === 0) && p2.salaryPaise === 25_000_00, p2.rows.map((x) => `${x.employeeId}:${x.onPayRun}`));
  ok('the same people as the expenses page, and whoever is only on the run', (() => { const grid = new Set(month.people.map((x) => x.userId)); const all = r.locations.flatMap((l) => l.rows.map((x) => x.userId)); return all.length === grid.size + 1 && [...grid].every((id) => all.includes(id)) && all.includes('ghost'); })());
  ok('left before the month, joins after it, a service account: not listed', !r.locations.some((l) => l.rows.some((x) => ['gone', 'later', 'svc'].includes(x.userId))));
  ok('Plant 01: two people, salary, employer share and expenses add up', p1.people === 2 && p1.salaryPaise === 50_000_00 && p1.employerPaise === 6_000_00 && p1.expensesPaise === 6_000_00 + 1_500_50 + 3_000_00 + 3_000_00 && p1.totalPaise === p1.salaryPaise + p1.employerPaise + p1.expensesPaise, p1);
  ok('Plant 01 by head', p1.expenses[stay.id] === 9_000_00 && p1.expenses[travel.id] === 1_500_50 && p1.expenses[food.id] === 3_000_00);
  ok('a person row: salary, expenses and total', (() => { const a = p1.rows.find((x) => x.userId === 'a'); return !!a && a.salaryPaise === 30_000_00 && a.employerPaise === 3_600_00 && a.expensesPaise === 10_500_50 && a.totalPaise === 44_100_50 && a.onPayRun; })());
  ok('someone on the run no longer in the company still counts, under "No location"', r.locations[3].rows.some((x) => x.employeeId === 'E77' && x.name === 'Employee E77' && x.salaryPaise === 10_000_00) && r.locations[3].people === 2);
  ok('the total is the locations added up', r.totals.people === 10 && r.totals.onPayRun === 5 && r.totals.totalPaise === r.locations.reduce((t, l) => t + l.totalPaise, 0) && r.totals.salaryPaise === 1_03_000_00 && r.totals.employerPaise === 6_000_00);
  ok('the total by head is the locations by head', r.heads.every((h) => (r.totals.expenses[h.id] ?? 0) === r.locations.reduce((t, l) => t + (l.expenses[h.id] ?? 0), 0)));

  console.log('A head taken off the list');
  ok('a head in use is kept for its months', (await removeExpenseHead('hr', travel.id)).keptForPastMonths === true);
  ok('off the list', (await listExpenseHeads('hr')).heads.every((h) => h.id !== travel.id));
  ok('still on the month that holds its figures, marked removed', (await getMonthExpenses('hr', P)).heads.some((h) => h.id === travel.id && h.removed === true) && (await manpowerCostReport('hr', P)).totals.expenses[travel.id] === 1_500_50);
  ok('not on a month without them', (await getMonthExpenses('hr', '2026-12')).heads.every((h) => h.id !== travel.id));
  ok('it can be cleared but not filled', (await refusal(() => saveMonthExpenses('hr', { period: P, rows: [{ userId: 'b', amounts: { [travel.id]: 500 } }] }))).status === 400 && (await saveMonthExpenses('hr', { period: P, rows: [{ userId: 'b', amounts: { [travel.id]: 0 } }] })).saved === 1);
  const back = (await addExpenseHead('hr', { name: 'travel & conveyance' })).head;
  ok('the same name added again is the same head, its figures with it', back.id === travel.id && (await listExpenseHeads('hr')).heads.some((h) => h.id === travel.id));

  console.log(`\n${passed} passed, ${failed} failed`);
  await db.dropDatabase();
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
