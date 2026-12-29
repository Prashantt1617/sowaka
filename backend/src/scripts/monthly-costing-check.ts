/**
 * Monthly costing end to end (companies.features.monthlyCosting, services/monthlyCosting.service.ts):
 * the company's lines and columns (made, renamed, reordered, taken off, the same name back), a
 * month's figures typed line by line, sums over the columns that count, production and cost per
 * kg, the month before, and passing a line. Invented figures in the `sowaka` org. The switch off
 * answers 403.
 *
 * Scratch database only:
 *   MONGODB_URI=mongodb://127.0.0.1:27133 npm run monthly-costing:check
 */
import { companies, connectDb, getDb, monthlyCostingMonths, users } from '../config/db';
import type { User } from '../models/user.model';
import { checkCostingLine, getCostingSetup, getMonthlyCosting, monthBefore, saveCostingSetup, saveMonthlyCosting } from '../services/monthlyCosting.service';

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
const NOV = '2026-11';
const OCT = '2026-10';
const admin = (userId: string, org: string): User => ({
  userId, employeeId: userId.toUpperCase(), name: `Admin ${userId}`, email: `${userId}@sowaka.test`, org, lifecycleStatus: 'active', role: 'employee',
  joiningDate: new Date('2025-01-01T00:00:00Z'), dashboardAccess: true, dashboardAdmin: true,
} as User);

(async () => {
  await connectDb();
  const db = getDb();
  if (!/_scratch$/.test(db.databaseName)) throw new Error(`refusing to run against ${db.databaseName}: set MONGODB_DB=monthly_costing_scratch`);
  await db.dropDatabase();
  await connectDb();

  await companies().insertMany([{ id: ORG, name: 'Sowaka (scratch)', features: {} }, { id: 'other', name: 'Other', features: { monthlyCosting: true } }] as never);
  await users().insertMany([admin('hr', ORG), admin('them', 'other')]);

  console.log('The switch');
  ok('off: 403', (await refusal(() => getCostingSetup('hr'))).status === 403);
  ok('off: the month too', (await refusal(() => getMonthlyCosting('hr', NOV))).status === 403);
  ok('off: nothing can be saved', (await refusal(() => saveCostingSetup('hr', { lines: [], columns: [] }))).status === 403);
  await companies().updateOne({ id: ORG }, { $set: { 'features.monthlyCosting': true } });

  console.log('Lines and columns');
  const none = await getCostingSetup('hr');
  ok('none to begin with: nothing is built in', none.lines.length === 0 && none.columns.length === 0);
  ok('a month with nothing set up says so', (await getMonthlyCosting('hr', NOV)).setUp === false);
  ok('a line needs a plant', (await refusal(() => saveCostingSetup('hr', { lines: [{ machine: 'Roll forming', plant: ' ' }], columns: [] }))).status === 400);
  ok('a column needs its group', (await refusal(() => saveCostingSetup('hr', { lines: [], columns: [{ name: 'Salary', counts: true }] }))).status === 400);
  ok('and whether it counts', (await refusal(() => saveCostingSetup('hr', { lines: [], columns: [{ name: 'Salary', group: 'payroll' }] }))).status === 400);
  ok('the same line twice is refused', (await refusal(() => saveCostingSetup('hr', { lines: [{ machine: 'Roll forming', plant: 'P-1' }, { machine: 'roll  forming', plant: 'p 1' }], columns: [] }))).status === 409);
  ok('the same column twice is refused', (await refusal(() => saveCostingSetup('hr', { lines: [], columns: [{ name: 'Water', group: 'bill', counts: true }, { name: 'water', group: 'bill', counts: true }] }))).status === 409);
  const made = await saveCostingSetup('hr', {
    lines: [{ machine: ' Roll  forming ', plant: 'P-1' }, { machine: 'Slitting', plant: 'P-1' }, { machine: '', plant: 'Head office' }],
    columns: [
      { name: 'Salary', group: 'payroll', counts: true },
      { name: 'Paid by bank', group: 'payroll', counts: false },
      { name: 'Room rent', group: 'bill', counts: true },
      { name: 'Water', group: 'bill', counts: true },
    ],
  });
  const [roll, slit, office] = made.lines;
  const [salary, bank, rent, water] = made.columns;
  ok('made, in the order given, names tidied', made.lines.map((l) => `${l.machine}|${l.plant}`).join(',') === 'Roll forming|P-1,Slitting|P-1,|Head office' && made.columns.map((c) => c.name).join(',') === 'Salary,Paid by bank,Room rent,Water');
  ok('the same machine at two plants, and two machines at one plant, are different lines', new Set(made.lines.map((l) => l.id)).size === 3);
  const moved = await saveCostingSetup('hr', { lines: [office, { ...roll, machine: 'Roll forming mill' }, slit], columns: [salary, bank, water, rent] });
  ok('reordered and renamed: the ids stay', moved.lines.map((l) => l.id).join() === [office.id, roll.id, slit.id].join() && moved.lines[1].machine === 'Roll forming mill' && moved.columns.map((c) => c.id).join() === [salary.id, bank.id, water.id, rent.id].join());
  ok('an id that is not on the list is refused', (await refusal(() => saveCostingSetup('hr', { lines: [{ id: 'nope', machine: 'X', plant: 'Y' }], columns: [] }))).status === 400);
  ok('another company cannot see them', (await getCostingSetup('them')).lines.length === 0);

  console.log('A month');
  ok('a bad month is refused', (await refusal(() => getMonthlyCosting('hr', '2026-13'))).status === 400);
  ok('nothing to save is refused', (await refusal(() => saveMonthlyCosting('hr', { period: NOV, rows: [] }))).status === 400);
  ok('a figure with a fraction of a paisa is refused', (await refusal(() => saveMonthlyCosting('hr', { period: NOV, rows: [{ lineId: roll.id, amounts: { [salary.id]: 10.5 } }] }))).status === 400);
  ok('a negative figure is refused', (await refusal(() => saveMonthlyCosting('hr', { period: NOV, rows: [{ lineId: roll.id, amounts: { [salary.id]: -1 } }] }))).status === 400);
  ok('a line that is not on the list is refused', (await refusal(() => saveMonthlyCosting('hr', { period: NOV, rows: [{ lineId: 'nope', amounts: { [salary.id]: 100 } }] }))).status === 400);
  ok('a column that is not on the list is refused', (await refusal(() => saveMonthlyCosting('hr', { period: NOV, rows: [{ lineId: roll.id, amounts: { nope: 100 } }] }))).status === 400);
  ok('negative production is refused', (await refusal(() => saveMonthlyCosting('hr', { period: NOV, rows: [{ lineId: roll.id, productionTonnes: -2 }] }))).status === 400);
  const saved = await saveMonthlyCosting('hr', {
    period: NOV,
    rows: [
      { lineId: roll.id, amounts: { [salary.id]: 10_00_000_00, [bank.id]: 9_00_000_00, [rent.id]: 50_000_00, [water.id]: 10_000_00 }, productionTonnes: 500 },
      { lineId: slit.id, amounts: { [salary.id]: 4_00_000_00 } },
    ],
  });
  ok('two lines saved', saved.saved === 2, saved);
  const nov = await getMonthlyCosting('hr', NOV);
  const rollRow = nov.rows.find((r) => r.line.id === roll.id)!;
  const slitRow = nov.rows.find((r) => r.line.id === slit.id)!;
  const officeRow = nov.rows.find((r) => r.line.id === office.id)!;
  ok('set up, three lines in their order', nov.setUp && nov.rows.map((r) => r.line.id).join() === [office.id, roll.id, slit.id].join());
  ok('a column that does not count is shown and left out of the sums', rollRow.amounts[bank.id] === 9_00_000_00 && rollRow.payrollPaise === 10_00_000_00 && rollRow.billsPaise === 60_000_00 && rollRow.totalPaise === 10_60_000_00, rollRow);
  ok('cost per kg is the total over tonnes × 1000', rollRow.perKg === 2.12 && slitRow.perKg === null, [rollRow.perKg, slitRow.perKg]);
  ok('a line with nothing is there with zeros', officeRow.totalPaise === 0 && officeRow.productionTonnes === null && officeRow.checked === null);
  ok('the totals add up', nov.totals.totalPaise === 14_60_000_00 && nov.totals.payrollPaise === 14_00_000_00 && nov.totals.billsPaise === 60_000_00 && nov.totals.amounts[salary.id] === 14_00_000_00 && nov.totals.productionTonnes === 500);
  ok('the company\'s cost per kg is the whole cost over everything produced', nov.totals.perKg === 2.92, nov.totals.perKg);
  ok('no month before: nothing to compare with', nov.previousPeriod === null && rollRow.previous === null);
  ok('the same figures again change nothing', (await saveMonthlyCosting('hr', { period: NOV, rows: [{ lineId: slit.id, amounts: { [salary.id]: 4_00_000_00 } }] })).saved === 0);
  ok('another company\'s month is empty', (await getMonthlyCosting('them', NOV)).rows.length === 0);

  console.log('The month before');
  ok('December comes after November, January after December', monthBefore('2026-12') === NOV && monthBefore('2027-01') === '2026-12');
  await saveMonthlyCosting('hr', { period: OCT, rows: [{ lineId: roll.id, amounts: { [salary.id]: 8_00_000_00, [rent.id]: 40_000_00 }, productionTonnes: 400 }] });
  const withLast = await getMonthlyCosting('hr', NOV);
  const rollLast = withLast.rows.find((r) => r.line.id === roll.id)!.previous;
  ok('each line carries last month\'s figures', withLast.previousPeriod === OCT && rollLast?.totalPaise === 8_40_000_00 && rollLast.amounts[rent.id] === 40_000_00 && rollLast.productionTonnes === 400, rollLast);
  ok('a line with nothing last month compares with zero', withLast.rows.find((r) => r.line.id === slit.id)!.previous?.totalPaise === 0);
  ok('last month\'s total is there', withLast.totals.previousTotalPaise === 8_40_000_00);

  console.log('Passing a line');
  ok('a line with no figures cannot be passed', (await refusal(() => checkCostingLine('hr', { period: NOV, lineId: office.id }))).status === 400);
  const passedLine = await checkCostingLine('hr', { period: NOV, lineId: roll.id });
  ok('passed, with who and when', passedLine.checked?.name === 'Admin hr' && passedLine.checked.at instanceof Date);
  ok('the month shows it and counts it', (await getMonthlyCosting('hr', NOV)).rows.find((r) => r.line.id === roll.id)!.checked?.name === 'Admin hr' && (await getMonthlyCosting('hr', NOV)).totals.checked === 1);
  await saveMonthlyCosting('hr', { period: NOV, rows: [{ lineId: slit.id, amounts: { [water.id]: 5_000_00 } }] });
  ok('another line changing leaves it passed', (await getMonthlyCosting('hr', NOV)).rows.find((r) => r.line.id === roll.id)!.checked !== null);
  await saveMonthlyCosting('hr', { period: NOV, rows: [{ lineId: roll.id, amounts: { [rent.id]: 55_000_00 } }] });
  ok('its own figure changing takes the pass away', (await getMonthlyCosting('hr', NOV)).rows.find((r) => r.line.id === roll.id)!.checked === null);
  await checkCostingLine('hr', { period: NOV, lineId: roll.id });
  ok('a pass can be taken back', (await checkCostingLine('hr', { period: NOV, lineId: roll.id, checked: false })).checked === null && (await getMonthlyCosting('hr', NOV)).totals.checked === 0);

  console.log('Clearing and taking off the list');
  await saveMonthlyCosting('hr', { period: NOV, rows: [{ lineId: slit.id, amounts: { [water.id]: null }, productionTonnes: null }] });
  ok('null clears a figure', (await getMonthlyCosting('hr', NOV)).rows.find((r) => r.line.id === slit.id)!.amounts[water.id] === undefined);
  // Water has November figures on Roll forming; Paid by bank too. Take Water and the Slitting line off.
  const less = await saveCostingSetup('hr', { lines: [office, roll], columns: [salary, bank, rent] });
  ok('off the lists', less.lines.length === 2 && less.columns.length === 3);
  const novAfter = await getMonthlyCosting('hr', NOV);
  ok('a month that holds their figures still shows them, marked removed', novAfter.columns.some((c) => c.id === water.id && c.removed === true) && novAfter.rows.some((r) => r.line.id === slit.id && r.line.removed === true));
  ok('and still counts them', novAfter.totals.totalPaise === 14_65_000_00, novAfter.totals.totalPaise);
  const dec = await getMonthlyCosting('hr', '2026-12');
  ok('a month without them does not', dec.columns.every((c) => c.id !== water.id) && dec.rows.every((r) => r.line.id !== slit.id));
  ok('they can be cleared but not filled', (await refusal(() => saveMonthlyCosting('hr', { period: NOV, rows: [{ lineId: roll.id, amounts: { [water.id]: 20_000_00 } }] }))).status === 400
    && (await refusal(() => saveMonthlyCosting('hr', { period: NOV, rows: [{ lineId: slit.id, amounts: { [salary.id]: 5_00_000_00 } }] }))).status === 400
    && (await saveMonthlyCosting('hr', { period: NOV, rows: [{ lineId: roll.id, amounts: { [water.id]: 0 } }] })).saved === 1);
  const back = await saveCostingSetup('hr', { lines: [office, roll, { machine: 'slitting', plant: 'p-1' }], columns: [salary, bank, rent] });
  ok('the same line added again is the same line, its months with it', back.lines[2].id === slit.id && (await getMonthlyCosting('hr', NOV)).rows.find((r) => r.line.id === slit.id)!.amounts[salary.id] === 4_00_000_00);
  const gone = await saveCostingSetup('hr', { lines: [roll, back.lines[2]], columns: [salary, bank, rent] });
  ok('a line no month has figures for is simply gone', gone.lines.length === 2 && (await getMonthlyCosting('hr', NOV)).rows.every((r) => r.line.id !== office.id));
  ok('one document per month', (await monthlyCostingMonths().countDocuments({ org: ORG })) === 2);

  console.log(`\n${passed} passed, ${failed} failed`);
  await db.dropDatabase();
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
