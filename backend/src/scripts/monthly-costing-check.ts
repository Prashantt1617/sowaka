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
import { ObjectId } from 'mongodb';
import { companies, connectDb, getDb, monthlyCostingMonths, users, payrollRuns, payslips } from '../config/db';
import type { User } from '../models/user.model';
import { addCostingBill, decideCostingBills, importCostingBills, listCostingBills } from '../services/monthlyCostingBills.service';
import { checkCostingLine, getCostingSetup, getMonthlyCosting, monthBefore, saveCostingProduction, saveCostingSetup, saveMonthlyCosting } from '../services/monthlyCosting.service';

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

  console.log('Bills');
  {
    const set = await getCostingSetup('hr');
    const line = set.lines[0], bill = set.columns.find((c) => c.group === 'bill')!, pay = set.columns.find((c) => c.group === 'payroll')!;
    const P = '2026-08';
    ok('a bill needs an amount', (await refusal(() => addCostingBill('hr', { period: P, lineId: line.id, columnId: bill.id, amountPaise: 0 }))).status === 400);
    ok('a bill goes under a bill head, not payroll', (await refusal(() => addCostingBill('hr', { period: P, lineId: line.id, columnId: pay.id, amountPaise: 100 }))).status === 400);
    ok('a bill needs a plant on the list', (await refusal(() => addCostingBill('hr', { period: P, lineId: 'nope', columnId: bill.id, amountPaise: 100 }))).status === 400);
    await addCostingBill('hr', { period: P, lineId: line.id, columnId: bill.id, amountPaise: 1_00_000_00, vendor: ' Landlord ·  R-1 ' });
    await addCostingBill('hr', { period: P, lineId: line.id, columnId: bill.id, amountPaise: '3720000' });
    const l1 = await listCostingBills('hr', P);
    ok('listed, waiting, both bills on one row', l1.rows.length === 1 && l1.rows[0].status === 'pending' && l1.rows[0].bills.length === 2 && l1.rows[0].thisMonthPaise === 1_37_200_00 && l1.rows[0].bills[0].vendor === 'Landlord · R-1', l1.rows[0]);
    ok('not in the costing until OK\'d', ((await getMonthlyCosting('hr', P)).totals.amounts[bill.id] ?? 0) === 0);
    ok('asking needs the question', (await refusal(() => decideCostingBills('hr', { period: P, lineId: line.id, columnId: bill.id, decision: 'ask' }))).status === 400);
    await decideCostingBills('hr', { period: P, lineId: line.id, columnId: bill.id, decision: 'ask', question: 'Why so high?' });
    const l2 = await listCostingBills('hr', P);
    ok('asked: still out, the question kept', l2.rows[0].status === 'asked' && l2.rows[0].question === 'Why so high?' && ((await getMonthlyCosting('hr', P)).totals.amounts[bill.id] ?? 0) === 0);
    const done = await decideCostingBills('hr', { period: P, lineId: line.id, columnId: bill.id, decision: 'ok' });
    ok('OK adds the bills to the month', done.status === 'ok' && (await getMonthlyCosting('hr', P)).totals.amounts[bill.id] === 1_37_200_00);
    ok('a second OK adds nothing', (await refusal(() => decideCostingBills('hr', { period: P, lineId: line.id, columnId: bill.id, decision: 'ok' }))).status === 409 && (await getMonthlyCosting('hr', P)).totals.amounts[bill.id] === 1_37_200_00);
    await addCostingBill('hr', { period: '2026-09', lineId: line.id, columnId: bill.id, amountPaise: 1_50_920_00 });
    const l3 = await listCostingBills('hr', '2026-09');
    ok('the month before and the change', l3.rows[0].lastMonthPaise === 1_37_200_00 && l3.rows[0].changePct === 10, l3.rows[0]);
    const imp = await importCostingBills('hr', { period: P, rows: [{ plant: `${line.machine} ${line.plant}`, head: bill.name.toUpperCase(), amountPaise: 500_00 }, { plant: 'Nowhere', head: bill.name, amountPaise: 100 }, { plant: `${line.machine} ${line.plant}`, head: 'No such head', amountPaise: 100 }] });
    ok('a sheet: matched rows saved, the rest named', imp.saved === 1 && imp.skipped.length === 2, imp);
    ok('another company sees none', (await listCostingBills('them', P)).rows.length === 0);
  }

  console.log('Production sheet');
  const plantA = { name: 'A. Plant one', location: 'North', achieved: 64.4373, cumulative: 1598, dailyTarget: 95, monthTarget: 3000, projection: 1769.43, requiredDaily: 467, average: 57.14, dayEfficiency: 0.6783, cumulativeEfficiency: 0.6008 };
  const plantB = { name: 'B. Plant two', location: 'North', achieved: 0, cumulative: 0, dailyTarget: 0, monthTarget: 0, projection: 0, requiredDaily: 0, average: 0, dayEfficiency: null, cumulativeEfficiency: null };
  const sum = { name: 'Production Total', total: true, achieved: 64.44, cumulative: 1598, dailyTarget: 95, monthTarget: 3000, projection: 1769.43, requiredDaily: 467, average: 57.14, dayEfficiency: 0.68, cumulativeEfficiency: 0.6 };
  ok('none to begin with', (await getMonthlyCosting('hr', NOV)).production === null);
  ok('the sheet needs its day', (await refusal(() => saveCostingProduction('hr', { period: NOV, rows: [plantA] }))).status === 400);
  ok('a day in another month is refused', (await refusal(() => saveCostingProduction('hr', { period: NOV, asOf: '2026-12-28', rows: [plantA] }))).status === 400);
  ok('a figure that is not a number is refused', (await refusal(() => saveCostingProduction('hr', { period: NOV, asOf: '2026-11-28', rows: [{ ...plantA, cumulative: '1598' }] }))).status === 400);
  ok('a row needs a name', (await refusal(() => saveCostingProduction('hr', { period: NOV, asOf: '2026-11-28', rows: [{ ...plantA, name: ' ' }] }))).status === 400);
  ok('days past is a number of days', (await refusal(() => saveCostingProduction('hr', { period: NOV, asOf: '2026-11-28', daysPast: 40, rows: [plantA] }))).status === 400);
  const before = await getMonthlyCosting('hr', NOV);
  ok('saved', (await saveCostingProduction('hr', { period: NOV, asOf: '2026-11-28', workingDays: 30, daysPast: 28, rows: [plantA, plantB, sum], fileName: 'sheet.xlsx' })).rows === 3);
  const p1 = (await getMonthlyCosting('hr', NOV)).production!;
  ok('kept as the sheet has it, day and days with it', p1.asOf === '2026-11-28' && p1.workingDays === 30 && p1.daysPast === 28 && p1.rows.length === 3 && p1.rows[0].cumulative === 1598 && p1.rows[0].achieved === 64.4373 && p1.rows[0].location === 'North' && p1.fileName === 'sheet.xlsx', p1);
  ok('blank figures stay blank, totals are marked', p1.rows[1].dayEfficiency === null && p1.rows[2].total === true && p1.rows[0].total === undefined);
  ok('who imported it', p1.updatedByName === 'Admin hr');
  const after = await getMonthlyCosting('hr', NOV);
  ok('the costing figures are untouched', after.totals.totalPaise === before.totals.totalPaise && after.rows.length === before.rows.length);
  await saveCostingProduction('hr', { period: NOV, asOf: '2026-11-29', workingDays: 30, daysPast: 29, rows: [{ ...plantA, cumulative: 1660 }] });
  const p2 = (await getMonthlyCosting('hr', NOV)).production!;
  ok('a newer sheet replaces it whole', p2.asOf === '2026-11-29' && p2.rows.length === 1 && p2.rows[0].cumulative === 1660);
  ok('another month has none', (await getMonthlyCosting('hr', OCT)).production === null);
  await saveCostingProduction('hr', { period: '2026-09', asOf: '2026-09-30', rows: [plantA] });
  ok('a month with no costing yet can hold a sheet', (await getMonthlyCosting('hr', '2026-09')).production?.rows.length === 1 && (await getMonthlyCosting('hr', '2026-09')).totals.totalPaise === 0);
  ok('no rows takes it away', (await saveCostingProduction('hr', { period: NOV, rows: [] })).rows === 0 && (await getMonthlyCosting('hr', NOV)).production === null);
  ok('another company never sees it', (await getMonthlyCosting('them', NOV)).production === null);
  // The sheet against the pay run: a line names its people's location, and the month sets its payroll beside what the run paid there.
  ok('no line names a location: no payroll check', (await getMonthlyCosting('hr', NOV)).payrollCheck === null);
  const linkSetup = await getCostingSetup('hr');
  const linked = await saveCostingSetup('hr', { lines: linkSetup.lines.map((l, i) => ({ id: l.id, machine: l.machine, plant: l.plant, location: i === 0 ? 'Plant 01' : '' })), columns: linkSetup.columns.map((c) => ({ id: c.id, name: c.name, group: c.group, counts: c.counts })) });
  ok('a line keeps the location it is given', linked.lines[0].location === 'Plant 01' && linked.lines.slice(1).every((l) => !l.location));
  const kept = await saveCostingSetup('hr', { lines: linked.lines.map((l) => ({ id: l.id, machine: l.machine, plant: l.plant })), columns: linked.columns.map((c) => ({ id: c.id, name: c.name, group: c.group, counts: c.counts })) });
  ok('a save that does not mention the location keeps it', kept.lines[0].location === 'Plant 01');
  await users().insertMany([{ ...admin('w1', ORG), dashboardAdmin: false, location: 'Plant 01' }, { ...admin('w2', ORG), dashboardAdmin: false, location: 'Plant 09' }] as never);
  const runId = new ObjectId();
  await payrollRuns().insertOne({ _id: runId, org: ORG, period: NOV, status: 'draft', createdAt: new Date(), updatedAt: new Date() } as never);
  await payslips().insertMany([{ org: ORG, runId: runId.toHexString(), userId: 'w1', grossPaise: 20_000_00, employer: { totalPaise: 2_600_00 } }, { org: ORG, runId: runId.toHexString(), userId: 'w2', grossPaise: 15_000_00, employer: { totalPaise: 0 } }] as never);
  const pc = (await getMonthlyCosting('hr', NOV)).payrollCheck!;
  const plant1 = pc?.rows.find((r) => r.location === 'Plant 01');
  ok('the linked location: the run\'s gross, employer share and people', pc?.run?.status === 'draft' && plant1?.runGrossPaise === 20_000_00 && plant1?.runEmployerPaise === 2_600_00 && plant1?.people === 1, pc);
  ok('the difference is the sheet less the run', plant1 !== undefined && plant1.differencePaise === plant1.sheetPaise - 22_600_00, plant1);
  ok('a location paid on the run with no line is listed', pc.notOnSheet.some((x) => x.location === 'Plant 09' && x.runGrossPaise === 15_000_00), pc.notOnSheet);
  ok('lines with no location are listed', pc.unlinkedLines.length === linked.lines.length - 1);
  ok('another month has no run: the sheet stands alone', (await getMonthlyCosting('hr', OCT)).payrollCheck?.run === null);
  // Who settles the costing: lines, heads and the OK are a dashboard admin's; the page's other users enter.
  await users().insertOne({ ...admin('clerk', ORG), dashboardAdmin: false } as never);
  const setupNow = await getCostingSetup('hr');
  const asSent = { lines: setupNow.lines.map((l) => ({ id: l.id, machine: l.machine, plant: l.plant })), columns: setupNow.columns.map((c) => ({ id: c.id, name: c.name, group: c.group, counts: c.counts })) };
  ok('someone who is not an admin cannot change the lines and heads', (await refusal(() => saveCostingSetup('clerk', asSent))).status === 403);
  ok('nor OK an expense', (await refusal(() => decideCostingBills('clerk', { period: NOV, lineId: 'x', columnId: 'y', decision: 'ok' }))).status === 403);
  ok('an admin still can change them', (await saveCostingSetup('hr', asSent)).columns.length === setupNow.columns.length);
  ok('and they still read the month', (await getMonthlyCosting('clerk', NOV)).rows.length >= 0);
  await companies().updateOne({ id: ORG }, { $set: { 'features.monthlyCosting': false } });
  ok('switch off: 403', (await refusal(() => saveCostingProduction('hr', { period: NOV, asOf: '2026-11-28', rows: [plantA] }))).status === 403);

  console.log(`\n${passed} passed, ${failed} failed`);
  await db.dropDatabase();
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
