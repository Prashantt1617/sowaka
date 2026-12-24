/**
 * Checks Suwi's salary-register tools (5 Dec 2026): reading a payroll vendor's register (title rows above
 * the header, several months in one sheet, monthly-rate columns beside what was paid), the plan it gives
 * (components, templates, the rules found in the figures, each person's salary), the one card that saves
 * it and its Undo, the month's draft run from the register, and the run compared with the register.
 * The register here is made up. On a scratch database only:
 *   npm run suwi-salary-register:check
 */
import { companies, connectDb, getDb, paidDaysTemplates, payHeads, payrollRuns, payslips, salaryStructures, salaryTemplates, statutoryConfigs, users } from '../config/db';
import type { User } from '../models/user.model';
import { readRegister, registerMonth, registerNumber } from '../services/salaryRegister.service';
import { confirmProposal, getProposal, undoProposal } from '../suwi/proposals';
import '../suwi/registry';
import { parseSheet } from '../suwi/sheet';
import { contextFor, SUWI_AREAS, toolAllowed, toolByName, type SuwiArea, type SuwiLevel } from '../suwi/tools';
import { STATUTORY_SEED } from './payroll-config-seed-data';

let passed = 0;
let failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail).slice(0, 900)}`}`); }
}
const ORG = 'regco';
const person = (userId: string, name: string, employeeId: string, extra: Partial<User> = {}): User => ({
  userId, name, email: `${userId}@x.test`, org: ORG, lifecycleStatus: 'active', role: 'employee', state: 'Haryana', location: 'Gurugram',
  joiningDate: new Date('2025-01-01T00:00:00Z'), employeeId, managerUserId: 'hr', ...extra,
} as User);
const data = (out: { data: unknown }) => out.data as Record<string, unknown>;

// —— A made-up register: November 2026 (30 days) and October (31), PF ceiling ₹25,000 ——
type P = { id: string; name: string; basic: number; travel?: number; special: number; lwop?: number; tax?: number; state?: string; status?: string };
const PEOPLE: P[] = [
  { id: 'R001', name: 'Asha Verma', basic: 40000, travel: 3000, special: 21000, tax: 4200 },
  { id: 'R002', name: 'Bala Nair', basic: 26500, special: 12300 },
  { id: 'R003', name: 'Chitra Sen', basic: 18000, special: 4200 },
  { id: 'R004', name: 'Dev Malik', basic: 31250, travel: 1500, special: 9000, lwop: 5 },
  { id: 'R005', name: 'Esha Roy', basic: 22000, special: 8800 },
  { id: 'R006', name: 'Farid Khan', basic: 15500, special: 2000 },
  { id: 'R007', name: 'Gita Left', basic: 20000, special: 5000, status: 'SETTLE' },
  { id: 'R099', name: 'Nobody Here', basic: 20000, special: 5000 },
];
const HEAD = ['S.NO.', 'MONTH', 'EMPCODE', 'EMPLOYEE NAME', 'STATE', 'STATUS', 'PAY DAYS', 'LWOP', 'BASIC', 'HRA', 'TRAVEL ALLOW', 'SPECIAL ALLOWANCE', 'BONUS', 'GROSS PAY', 'PF', 'LWF', 'INCOME TAX', 'GROSS DED', 'NETPAY', 'EMPLOYER PF', 'EMPLOYEE LWF', 'BASIC (CTC)', 'HRA (CTC)', 'TRAVEL ALLOW (CTC)', 'SPECIAL ALLOWANCE (CTC)'];
function registerCsv(opts: { rates: boolean }): string {
  const lines = ['"RegCo Pvt Ltd, Salary register Oct–Nov 2026"', '"Source: vendor first-cut registers"', (opts.rates ? HEAD : HEAD.slice(0, 21)).join(',')];
  let n = 0;
  for (const [month, days, bonus] of [['Oct-2026', 31, 5000], ['Nov-2026', 30, 0]] as [string, number, number][]) {
    for (const p of PEOPLE) {
      const lwop = month === 'Nov-2026' ? p.lwop ?? 0 : 0;
      const f = (days - lwop) / days;
      const hraRate = Math.round(p.basic * 0.4);
      const [basic, hra, travel, special] = [p.basic, hraRate, p.travel ?? 0, p.special].map((v) => Math.round(v * f));
      const gross = basic + hra + travel + special + bonus;
      const pf = Math.round(0.12 * Math.min(basic + travel + special, 25000));
      const tax = month === 'Nov-2026' ? p.tax ?? 0 : 0;
      const row = [++n, month, p.id, p.name, 'HARYANA', p.status ?? 'LIVE', days - lwop, lwop, basic, hra, travel, special, bonus, gross, pf, 35, tax, pf + 35 + tax, gross - pf - 35 - tax, pf, 35,
        ...(opts.rates ? [p.basic, hraRate, p.travel ?? 0, p.special] : [])];
      lines.push(row.map((v) => (typeof v === 'number' && v >= 100000 ? `"${v.toLocaleString('en-IN')}"` : String(v))).join(','));
    }
  }
  return lines.join('\n');
}

(async () => {
  await connectDb();
  const db = getDb();
  if (!/scratch/.test(db.databaseName)) throw new Error(`refusing to run against ${db.databaseName}`);
  await db.dropDatabase();
  await connectDb();
  const now = new Date();
  await statutoryConfigs().insertMany(STATUTORY_SEED.map((c) => ({ ...structuredClone(c), createdAt: now, updatedAt: now, updatedByUserId: null })) as never);
  await paidDaysTemplates().insertOne({ org: ORG, code: 'DEFAULT', name: 'Every day paid', allDaysPaid: true, deductionRules: [], monthlyPaidLeaveDays: 0, isDefault: true, createdAt: now, updatedAt: now } as never);
  await companies().insertOne({ id: ORG, name: 'RegCo' } as never);
  await users().insertMany([
    person('hr', 'Hema Rao', 'R000', { dashboardAccess: true, dashboardAdmin: true, managerUserId: undefined }),
    ...PEOPLE.filter((p) => p.id !== 'R099' && p.id !== 'R007').map((p) => person(p.id.toLowerCase(), p.name, p.id)),
    person('viewer', 'Vik Rao', 'R050', { dashboardAccess: true, dashboardTabs: ['employees'] }),
    person('svc', 'Sowaka Support', 'SUP', { hiddenFromDirectory: true }),
  ]);
  const hr = (await users().findOne({ userId: 'hr' }))!;
  const levels = Object.fromEntries(SUWI_AREAS.map((a) => [a.key, 'act'])) as Record<SuwiArea, SuwiLevel>;
  const today = '2026-12-05';
  const ctx = contextFor(hr, levels, today);
  const tool = (n: string) => toolByName(n)!;
  const TOOLS = ['salary_register_plan', 'prepare_salary_register_setup', 'prepare_register_run', 'payroll_register_check'];

  console.log('Reading the sheet');
  ok('cells are read as numbers ("1,25,000", "₹ 4,500.00", "(200)", "-")', registerNumber('1,25,000') === 125000 && registerNumber('₹ 4,500.00') === 4500 && registerNumber('(200)') === -200 && registerNumber('-') === 0 && Number.isNaN(registerNumber('LIVE')));
  ok('months are read however they are written', ['Nov-2026', 'November 2026', '2026-11', '11/2026', '2026-11-30', "Nov'26"].every((m) => registerMonth(m) === '2026-11'), ['Nov-2026', 'November 2026', '2026-11', '11/2026', '2026-11-30', "Nov'26"].map(registerMonth));
  const sheet = parseSheet('RegCo register.xlsx', `--- Sheet: Summary ---\nMonth,Employees\nOct-2026,8\n--- Sheet: Register ---\n${registerCsv({ rates: true })}`);
  ok('the header is found under the title rows, by EMPCODE, and the sheet is known as a salary register', sheet?.idColumn === 'EMPCODE' && sheet.salaryRegister === true && sheet.records?.length === 16 && sheet.records[0].__row === '4', sheet && { id: sheet.idColumn, reg: sheet.salaryRegister, n: sheet.records?.length, row: sheet.records?.[0].__row });
  ok('a plain people sheet is not called a register', parseSheet('p.csv', 'Employee ID,Name,Department\nR001,Asha,Sales')?.salaryRegister !== true);
  const read = readRegister(sheet!.records!);
  const col = (h: string) => read.columns.find((c) => c.header === h)?.readAs;
  ok('the latest month is read, and both are listed', read.period === '2026-11' && read.months.join() === '2026-10,2026-11' && read.monthDays === 30);
  ok('rate columns, paid columns and deductions are told apart', col('BASIC (CTC)') === 'monthly amount of BASIC' && col('BASIC') === 'BASIC paid' && col('PF') === 'PF (employee)' && col('BONUS') === 'one-time: BONUS' && col('NETPAY') === 'net pay', read.columns);
  ok('employer-side and repeated columns are not salary', col('EMPLOYER PF') === 'not used' && col('EMPLOYEE LWF') === 'not used' && col('GROSS DED') === 'not used' && col('S.NO.') === 'not used', [col('EMPLOYER PF'), col('EMPLOYEE LWF'), col('GROSS DED')]);
  ok('a settled leaver is left out with the reason', read.skipped.length === 1 && /SETTLE/.test(read.skipped[0].reason) && read.people.length === 7);

  console.log('Who may use it');
  ok('all four tools are registered and need payroll access', TOOLS.every((n) => toolByName(n)?.payroll === true && toolByName(n)?.area === 'payroll'));
  const viewer = contextFor((await users().findOne({ userId: 'viewer' }))!, levels, today);
  ok('someone without payroll access is not offered them', TOOLS.every((n) => !toolAllowed(viewer, tool(n))));
  ok('without a sheet, Suwi asks for one', await tool('salary_register_plan').run(ctx, {}).then(() => false, (e) => /Attach the salary register/.test((e as Error).message)));
  ctx.sheet = sheet!;

  console.log('The plan');
  const plan = data(await tool('salary_register_plan').run(ctx, {}));
  const tpls = plan.templates as { name: string; code: string; people: number; components: string[] }[];
  ok('six people are matched; the unknown row and the leaver are reported', plan.people === 6 && JSON.stringify(plan.rowsMatchingNoOne).includes('R099') && JSON.stringify(plan.rowsLeftOut).includes('R007'), plan);
  ok('an employee not in the sheet is named; a hidden account is not', JSON.stringify(plan.employeesNotInTheSheetFirst10).includes('Vik Rao') && !JSON.stringify(plan.employeesNotInTheSheetFirst10).includes('Sowaka Support') && plan.employeesNotInTheSheetCount === 2, [plan.employeesNotInTheSheetFirst10, plan.employeesNotInTheSheetCount]);
  // 23 Dec: Suwi said "10 people are not in the sheet" for 20, counting the cut list. The count is the whole number.
  await users().insertMany(Array.from({ length: 18 }, (_, n) => person(`extra${n}`, `Extra Person ${n}`, `X${100 + n}`)));
  const many = data(await tool('salary_register_plan').run(ctx, {}));
  ok('with 20 not in the sheet, the count says 20 and the list stops at 10', many.employeesNotInTheSheetCount === 20 && (many.employeesNotInTheSheetFirst10 as string[]).length === 10, [many.employeesNotInTheSheetCount, (many.employeesNotInTheSheetFirst10 as string[]).length]);
  await users().deleteMany({ org: ORG, userId: /^extra/ });
  ok('rows matching no one and rows left out are counted too', plan.rowsMatchingNoOneCount === 1 && plan.rowsLeftOutCount === 1, [plan.rowsMatchingNoOneCount, plan.rowsLeftOutCount]);
  ok('only the component the company lacks is to be added', JSON.stringify(plan.componentsToAdd) === JSON.stringify(['Travel Allowance (2 people)']) && (plan.componentsAlreadyThere as string[]).length === 3, [plan.componentsToAdd, plan.componentsAlreadyThere]);
  ok('two templates: Standard for four, with allowances for two', tpls.length === 2 && tpls[0].name === 'Standard' && tpls[0].people === 4 && tpls[1].name === 'Standard with allowances' && tpls[1].people === 2, tpls);
  ok('HRA is found as 40% of Basic and the balancing component as what is left', tpls[0].components.includes('House Rent Allowance: 40% of Basic') && tpls[0].components.includes('Special Allowance: what is left of CTC'), tpls[0].components);
  ok('the PF rule is found from the figures', (plan.rules as string[]).some((r) => /PF is 12% of every earning except House Rent Allowance, up to the PF ceiling \(₹25,000 in 2026-11\).*6 of 6/.test(r)), plan.rules);
  ok('Basic follows no one percentage, so it stays per person', (plan.rules as string[]).some((r) => /each person keeps their own Basic amount/.test(r)), plan.rules);
  ok('nobody\'s pay is in what the model reads', !/40000|26500|21000|40,000|26,500/.test(JSON.stringify(plan)));
  ok('nothing is saved by a plan', (await salaryTemplates().countDocuments({ org: ORG })) === 0 && (await payHeads().countDocuments({ org: ORG })) === 0 && (await salaryStructures().countDocuments({ org: ORG })) === 0);

  console.log('The card, Confirm and Undo');
  const prep = await tool('prepare_salary_register_setup').run(ctx, {});
  const card = await getProposal('hr', ORG, prep.proposalId!);
  ok('one card, everyone on its table, from the 1st of the register\'s month', card.preview?.rows.length === 6 && card.effectiveFrom === '2026-11-01' && card.undoable === true && /Standard · ₹/.test(card.preview.rows[1].next), card.preview?.rows.slice(0, 2));
  ok('nothing changes before Confirm', (await salaryStructures().countDocuments({ org: ORG })) === 0 && (await salaryTemplates().countDocuments({ org: ORG })) === 0);
  await confirmProposal('hr', ORG, prep.proposalId!);
  const asha = await salaryStructures().findOne({ org: ORG, userId: 'r001' });
  const bala = await salaryStructures().findOne({ org: ORG, userId: 'r002' });
  ok('Confirm creates the component and both templates', (await payHeads().countDocuments({ org: ORG, code: 'TRAVEL_ALLOWANCE' })) === 1 && (await salaryTemplates().countDocuments({ org: ORG })) === 2);
  ok('everyone has an active salary at twelve times their monthly pay', (await salaryStructures().countDocuments({ org: ORG, status: 'active' })) === 6 && asha?.annualCtcPaise === (40000 + 16000 + 3000 + 21000) * 12 * 100 && bala?.annualCtcPaise === (26500 + 10600 + 12300) * 12 * 100, [asha?.annualCtcPaise, bala?.annualCtcPaise]);
  ok('Basic is the person\'s own amount; an allowance is theirs too', asha?.overrides?.edit?.BASIC?.amountPaise === 40000_00 && asha.componentValues?.TRAVEL_ALLOWANCE === 3000_00 && asha.salaryTemplateCode === 'STANDARD_WITH_ALLOWANCES' && bala?.salaryTemplateCode === 'STANDARD', asha);
  await undoProposal('hr', ORG, prep.proposalId!);
  ok('Undo removes the salaries, the templates and the component it made', (await salaryStructures().countDocuments({ org: ORG })) === 0 && (await salaryTemplates().countDocuments({ org: ORG })) === 0 && (await payHeads().countDocuments({ org: ORG, code: 'TRAVEL_ALLOWANCE' })) === 0);

  // 23 Dec: a company that pays 26th to 25th (Sowaka Demo) got salaries from 1 Dec, splitting December's payslips.
  await db.collection('payroll_periods').insertOne({ org: ORG, period: 'default', startDay: 26 });
  const cyc = await tool('prepare_salary_register_setup').run(ctx, {});
  const cycCard = await getProposal('hr', ORG, cyc.proposalId!);
  ok('a 26th-to-25th company: salaries apply from 26 Oct for the November register', cycCard.effectiveFrom === '2026-10-26' && data(cyc).salariesApplyFromByDefault === '2026-10-26', [cycCard.effectiveFrom, data(cyc).salariesApplyFromByDefault]);
  const named = await tool('prepare_salary_register_setup').run(ctx, { from: '2026-11-05' });
  ok('a date HR names is kept', (await getProposal('hr', ORG, named.proposalId!)).effectiveFrom === '2026-11-05');
  await db.collection('payroll_periods').deleteMany({ org: ORG });

  console.log('The month from the register');
  const none = data(await tool('prepare_register_run').run(ctx, {}));
  ok('no salaries yet: the run is not prepared, and Suwi says what comes first', none.prepared === false && /set up the salaries first/.test(String(none.message)), none);
  const again = await tool('prepare_salary_register_setup').run(ctx, { templateName: 'Staff', names: { 'TRAVEL ALLOW': 'Travel Allowance' } });
  await confirmProposal('hr', ORG, again.proposalId!);
  ok('a template name can be given', (await salaryTemplates().find({ org: ORG }).toArray()).map((t) => t.name).sort().join() === 'Staff,Staff with allowances');
  // 23 Dec: Sowaka Demo already had a "Standard" template and got a second one named "Standard".
  const dup = data(await tool('salary_register_plan').run(ctx, { templateName: 'Staff' }));
  ok('a name the company already uses gets the register\'s month', JSON.stringify((dup.templates as { name: string }[]).map((t) => t.name)) === JSON.stringify(['Staff Nov 2026', 'Staff Nov 2026 with allowances']), (dup.templates as { name: string }[]).map((t) => t.name));
  await salaryTemplates().insertOne({ org: ORG, code: 'OLD_STD', name: 'Standard with allowances' } as never);
  const dup2 = data(await tool('salary_register_plan').run(ctx, {}));
  ok('either name taken is enough: both carry the month', (dup2.templates as { name: string }[]).every((t) => /^Standard Nov 2026/.test(t.name)), (dup2.templates as { name: string }[]).map((t) => t.name));
  await salaryTemplates().deleteOne({ org: ORG, code: 'OLD_STD' });
  const before = data(await tool('payroll_register_check').run(ctx, {}));
  ok('with no run yet, the check says so', before.run === null && /no payroll run for 2026-11/.test(String(before.message)), before);
  const runCard = await tool('prepare_register_run').run(ctx, {});
  ok('a card is prepared and no run exists before Confirm', Boolean(runCard.proposalId) && data(runCard).payslips === 6 && data(runCard).withLossOfPay === 1 && data(runCard).withIncomeTax === 1 && (await payrollRuns().countDocuments({ org: ORG })) === 0, runCard.data);
  await confirmProposal('hr', ORG, runCard.proposalId!);
  const run = await payrollRuns().findOne({ org: ORG, period: '2026-11' });
  ok('Confirm makes a DRAFT run with six payslips', run?.status === 'draft' && (await payslips().countDocuments({ org: ORG })) === 6, run?.status);
  const dev = await payslips().findOne({ org: ORG, userId: 'r004' });
  ok('the register\'s loss-of-pay days and income tax are on the run', dev?.inputs?.lopDays === 5 && (await payslips().findOne({ org: ORG, userId: 'r001' }))?.deductions.some((d) => d.key === 'income_tax' && d.amountPaise === 4200_00) === true, dev?.inputs);

  console.log('The run against the register');
  const check = data(await tool('payroll_register_check').run(ctx, {}));
  ok('all six match on every line', check.peopleCompared === 6 && check.matchOnEveryLine === 6 && (check.differences as unknown[]).length === 0, check);
  ok('each line is counted', ['Basic', 'House Rent Allowance', 'Gross pay', 'PF', 'LWF', 'Income tax', 'Net pay'].every((l) => (check.matchingPerLine as Record<string, number>)[l] === 6) && (check.matchingPerLine as Record<string, number>)['Travel Allowance'] === 2, check.matchingPerLine);
  await users().updateOne({ userId: 'r003' }, { $set: { state: 'Uttar Pradesh', location: 'Work from Home' } });
  const redo = await tool('prepare_register_run').run(ctx, {});
  await confirmProposal('hr', ORG, redo.proposalId!);
  const off = data(await tool('payroll_register_check').run(ctx, {}));
  const diffs = off.differences as { who: string; line: string; register: number; sowaka: number; why?: string }[];
  ok('a draft is recalculated, not made twice', (await payrollRuns().countDocuments({ org: ORG })) === 1);
  ok('a different work state shows as an LWF and net pay difference, with why', off.matchOnEveryLine === 5 && diffs.length === 2 && diffs.some((d) => d.who === 'Chitra Sen' && d.line === 'LWF' && d.register === 35 && d.sowaka === 0 && /pays them under Haryana; their work state here is Uttar Pradesh/.test(d.why ?? '')), diffs);
  await payrollRuns().updateOne({ org: ORG, period: '2026-11' }, { $set: { status: 'pending_approval' } });
  const locked = data(await tool('prepare_register_run').run(ctx, {}));
  ok('a submitted month is refused', locked.prepared === false && /submitted for approval; only a draft/.test(String(locked.message)), locked);

  console.log('Other shapes of register');
  const oct = data(await tool('salary_register_plan').run(ctx, { month: '2026-10' }));
  ok('another month of the same sheet can be asked for', oct.month === '2026-10' && oct.people === 6 && (oct.rules as string[]).some((r) => /6 of 6/.test(r)), oct.rules);
  ctx.question = 'create salary templates from this register';
  await tool('salary_register_plan').run(ctx, {}); // a new chat about the sheet: it is on the latest month
  const guessed = data(await tool('salary_register_plan').run(ctx, { month: '2026-10' }));
  ok('a month the model picked itself is dropped: the latest in the sheet is read', guessed.month === '2026-11', guessed.month);
  ctx.question = 'now do the same for October';
  ok('a month HR names is read', data(await tool('salary_register_plan').run(ctx, { month: '2026-10' })).month === '2026-10');
  ctx.question = 'show me the plan again';
  ok('a follow-up stays on the month this chat is on', data(await tool('salary_register_plan').run(ctx, { month: '2026-10' })).month === '2026-10');
  ctx.question = undefined;
  ok('a month the sheet does not have is refused', await tool('salary_register_plan').run(ctx, { month: '2026-08' }).then(() => false, (e) => /not 2026-08/.test((e as Error).message)));
  await payHeads().updateOne({ org: ORG, code: 'TRAVEL_ALLOWANCE' }, { $set: { name: 'Travel & Local Conveyance Allowances', payslipName: 'Travel & Local Conveyance Allowances' } });
  const renamed = data(await tool('salary_register_plan').run(ctx, { names: { 'TRAVEL ALLOW': 'Travel & Conveyance Allowance' } }));
  ok('the company\'s own component under a slightly different name is used, not made again', (renamed.componentsToAdd as string[]).length === 0 && (renamed.componentsAlreadyThere as string[]).includes('Travel & Local Conveyance Allowances'), [renamed.componentsToAdd, renamed.componentsAlreadyThere]);
  // As on live: the component has another code and name than the register's column gives, and no name was passed.
  await payHeads().updateOne({ org: ORG, code: 'TRAVEL_ALLOWANCE' }, { $set: { code: 'TLCA' } });
  await payslips().updateMany({ org: ORG }, { $set: { 'earnings.$[e].code': 'TLCA', 'earnings.$[e].name': 'Travel & Local Conveyance Allowances' } }, { arrayFilters: [{ 'e.code': 'TRAVEL_ALLOWANCE' }] });
  const still = data(await tool('payroll_register_check').run(ctx, {}));
  ok('the check finds a payslip line whose name differs from the register\'s column', !(still.differences as { line: string }[]).some((d) => /travel/i.test(d.line)) && (still.matchingPerLine as Record<string, number>)['Travel & Local Conveyance Allowances'] === 2, [still.differences, still.matchingPerLine]);
  ctx.sheet = parseSheet('paid-only.csv', registerCsv({ rates: false }))!;
  const paidOnly = await tool('salary_register_plan').run(ctx, {});
  const table = paidOnly.tables?.[0].rows.find((r) => r[1] === 'R004');
  ok('with no rate columns, a full month is worked back from what was paid', data(paidOnly).amountsReadFrom === 'what was paid, scaled to a full month' && Math.abs(Number(String(table?.[4]).replace(/[₹,]/g, '')) - (31250 + 12500 + 1500 + 9000)) <= 2, [data(paidOnly).amountsReadFrom, table]);
  const fixed = readRegister([{ __row: '2', 'Emp Code': 'R001', 'Fixed Allowance': '5000', Basic: '20000', 'Fixed Basic': '20000', 'Gross Pay': '25000', 'Net Pay': '25000' }], { month: '2026-11' });
  ok('"Fixed Allowance" is a component; "Fixed Basic" beside "Basic" is its rate', fixed.columns.find((c) => c.header === 'Fixed Allowance')?.readAs === 'Fixed Allowance paid' && fixed.columns.find((c) => c.header === 'Fixed Basic')?.readAs === 'monthly amount of Basic', fixed.columns);
  const mapped = readRegister(sheet!.records!, { mapping: { BONUS: 'ignore', 'TRAVEL ALLOW (CTC)': 'rate:Conveyance' } });
  ok('a column read wrongly can be corrected', mapped.columns.find((c) => c.header === 'BONUS')?.readAs === 'not used' && mapped.columns.find((c) => c.header === 'TRAVEL ALLOW (CTC)')?.readAs === 'monthly amount of Conveyance');

  console.log(`\n${passed} passed, ${failed} failed`);
  await db.dropDatabase();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
