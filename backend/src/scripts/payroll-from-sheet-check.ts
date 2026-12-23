/**
 * Checks payroll from one sheet (features.payrollFromSheet, 23 Dec 2026): a trial company made by
 * payroll-trial-company.ts, then ONE Suwi card from a sheet of 8 made-up people (details, monthly salary, this
 * month's paid days, overtime, reimbursements, one person's TDS, bank details for some) that adds the people,
 * sets their salaries, makes the month's draft run and emails the new people; the same sheet again changes
 * nothing twice; next month's sheet makes next month's draft. On a scratch database with a replica set only
 * (payroll runs use transactions):
 *   npm run payroll-from-sheet:check
 */
import { companies, connectDb, getDb, employeePaymentDetails, paidDaysTemplates, payrollRuns, payslips, reimbursementClaims, salaryStructures, salaryTemplates, statutoryConfigs, statutorySettings, users } from '../config/db';
import { interceptLifecycleEmails } from '../services/lifecycle/emails';
import { createPayrollTrialCompany } from '../services/payroll-trial-company';
import { readRegister } from '../services/salaryRegister.service';
import { demoResetPreview, resetDemo } from '../services/demo-reset.service';
import { myPayrollHome } from '../services/employeePayroll.home';
import { mySalarySummary } from '../services/employeePayroll.salary';
import { ObjectId } from 'mongodb';
import { confirmProposal } from '../suwi/proposals';
import { proposalsCol } from '../suwi/store';
import '../suwi/registry';
import { parseSheet } from '../suwi/sheet';
import { contextFor, SUWI_AREAS, toolByName, type SuwiArea, type SuwiLevel } from '../suwi/tools';
import { STATUTORY_SEED, TDS_SEED } from './payroll-config-seed-data';

let passed = 0;
let failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail).slice(0, 900)}`}`); }
}
const data = (out: { data: unknown }) => out.data as Record<string, unknown>;
const ORG = 'paydemo';

// The demo sheet's columns, as the Excel has them (the people are made up).
const HEAD = ['Employee ID', 'Full Name', 'Work Email', 'Mobile', 'Gender', 'Date of Birth', 'Date of Joining', 'Designation', 'Department', 'Work Location', 'State', 'Employee Type', 'Reporting Manager', 'Month', 'Paid Days', 'Basic (Monthly)', 'HRA (Monthly)', 'Conveyance Allowance (Monthly)', 'Special Allowance (Monthly)', 'Overtime', 'Reimbursement', 'Gross', 'Income Tax (TDS)', 'Salary Paid This Year Before Sowaka', 'TDS Deducted This Year Before Sowaka', 'Pay Mode', 'Bank Name', 'Account Holder', 'Account Number', 'IFSC', 'PAN', 'UAN'];
type P = { id: string; name: string; email: string; state: string; mgr: string; fixed: number; conv?: number; ot?: number; reimb?: number; tds?: number; ytdGross?: number; ytdTds?: number; paid: number; bank?: [string, string, string, string]; type?: string };
const PEOPLE: P[] = [
  { id: 'DEMO001', name: 'Aarav Shah', email: 'aarav.shah@paydemo.test', state: 'Maharashtra', mgr: '', fixed: 150000, ytdGross: 1200000, ytdTds: 60000, paid: 31, bank: ['HDFC Bank', '50100123450001', 'HDFC0001234', 'AAAPS1001A'] },
  { id: 'DEMO002', name: 'Diya Nair', email: 'diya.nair@paydemo.in', state: 'Maharashtra', mgr: 'DEMO001', fixed: 80000, paid: 31, bank: ['ICICI Bank', '000401234502', 'ICIC0004321', 'AAAPN1002B'] },
  { id: 'DEMO003', name: 'Kabir Verma', email: 'kabir.verma@paydemo.test', state: 'Maharashtra', mgr: 'DEMO001', fixed: 100000, conv: 1600, reimb: 2400, paid: 31 },
  { id: 'DEMO004', name: 'Ananya Iyer', email: 'ananya.iyer@paydemo.test', state: 'Maharashtra', mgr: 'DEMO003', fixed: 40000, conv: 1600, ot: 3500, paid: 30 },
  { id: 'DEMO005', name: 'Rohan Gupta', email: 'rohan.gupta@paydemo.test', state: 'Karnataka', mgr: 'DEMO001', fixed: 90000, tds: 4200, paid: 31 },
  { id: 'DEMO006', name: 'Meher Kapoor', email: 'meher.kapoor@paydemo.test', state: 'Karnataka', mgr: 'DEMO005', fixed: 60000, reimb: 1200, paid: 31 },
  { id: 'DEMO007', name: 'Ishaan Reddy', email: 'ishaan.reddy@paydemo.test', state: 'Telangana', mgr: 'DEMO002', fixed: 25000, ot: 1800, paid: 29, type: 'Contract' },
  { id: 'DEMO008', name: 'Sara Thomas', email: 'sara.thomas@paydemo.test', state: 'Karnataka', mgr: 'DEMO005', fixed: 20000, paid: 31, type: 'Intern' },
];
function sheetCsv(month: string, paidFor: (p: P) => number = (p) => p.paid, extra: (p: P) => Partial<P> = () => ({})) {
  const lines = [HEAD.join(',')];
  for (const base of PEOPLE) {
    const p = { ...base, ...extra(base) };
    const basic = Math.round(p.fixed * 0.5), hra = Math.round(basic * 0.4), conv = p.conv ?? 0;
    const row = [p.id, p.name, p.email, '98765000' + p.id.slice(-2), 'Female', '1990-01-01', '2022-04-01', 'Staff', 'Ops', 'City', p.state, p.type ?? 'Full-time', p.mgr, month, paidFor(p),
      basic, hra, conv || '', p.fixed - basic - hra - conv, p.ot ?? '', p.reimb ?? '', p.fixed, p.tds ?? '', p.ytdGross ?? '', p.ytdTds ?? '',
      p.bank ? 'Bank transfer' : '', p.bank?.[0] ?? '', p.bank ? p.name : '', p.bank?.[1] ?? '', p.bank?.[2] ?? '', p.bank?.[3] ?? '', p.bank ? `1009000000${p.id.slice(-2)}` : ''];
    lines.push(row.map(String).join(','));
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
  await db.collection('tds_configs').insertMany(TDS_SEED.map((c) => ({ ...structuredClone(c), createdAt: now, updatedAt: now })) as never);
  // The model companies a trial company starts from.
  await companies().insertMany([{ id: 'sowakahq', name: 'SOWAKA' }, { id: 'sowaka', name: 'Sowaka Test', payrollEmployee: { splitCutoffDay: 15, declarationDue: '11-30', proofsDue: '01-31', billsDue: '03-31', appEnabled: true } }] as never);
  await db.collection('shift_templates').insertOne({ org: 'sowakahq', name: 'General', isDefault: true, active: true, policy: {}, assignedUserIds: ['x'] });

  console.log('A trial company for the payroll offer');
  const made = await createPayrollTrialCompany({ id: ORG, name: 'Payroll Demo Co', admin: { name: 'Hema HR', email: 'hema@paydemo.test' }, fixedCode: true, by: 'check' });
  const company = await companies().findOne({ id: ORG });
  ok('the company has payroll from a sheet, payroll checks, email and 123456', company?.features?.payrollFromSheet === true && company?.features?.payrollChecks === true && company?.emailAllowed === true && company?.fixedSignInCode === true, company);
  ok('it is a payroll trial, with the contact', company?.trial?.kind === 'payroll' && company.trial.contact.email === 'hema@paydemo.test');
  ok('payroll is on in the app, with the model company\'s dates', company?.payrollEmployee?.appEnabled === true && company.payrollEmployee.declarationDue === '11-30');
  const pd = await paidDaysTemplates().find({ org: ORG }).toArray();
  ok('one Default paid days template, every day paid', pd.length === 1 && pd[0].isDefault && pd[0].allDaysPaid === true, pd);
  ok('TDS is on, new regime', (await statutorySettings().findOne({ org: ORG }))?.tds?.enabled === true);
  ok('a default shift template of its own, nobody on it', (await db.collection('shift_templates').findOne({ org: ORG, isDefault: true }))?.assignedUserIds?.length === 0);
  ok('Suwi is on with payroll at Act', (await db.collection('suwi_settings').findOne({ org: ORG }))?.levels?.payroll === 'act');
  const admin = (await users().findOne({ userId: made.admin.userId }))!;
  ok('the admin is a dashboard admin', admin.dashboardAdmin === true && admin.org === ORG);
  let refused = '';
  try { await createPayrollTrialCompany({ id: ORG, name: 'Again', admin: { name: 'X', email: 'x@y.test' }, by: 'check' }); } catch (e) { refused = (e as Error).message; }
  ok('the same id twice is refused', /already exists/.test(refused), refused);

  console.log('The sheet as Suwi reads it');
  const sheet = parseSheet('Payroll Demo Co - Dec 2026.xlsx', sheetCsv('Dec-2026'))!;
  ok('read as a salary register with 8 people', sheet?.salaryRegister === true && sheet.rows.length === 8, sheet && { flag: sheet.salaryRegister, rows: sheet.rows.length });
  const read = readRegister(sheet.records as never, {});
  ok('Paid Days, Overtime, Reimbursement and Income Tax are read', read.columns.find((c) => c.header === 'Paid Days')?.readAs === 'paid days' && read.columns.find((c) => c.header === 'Overtime')?.readAs === 'one-time: Overtime' && read.columns.find((c) => c.header === 'Reimbursement')?.readAs === 'one-time: Reimbursement' && read.columns.find((c) => c.header === 'Income Tax (TDS)')?.readAs === 'income tax', read.columns);
  ok('the two year-so-far columns are read', /salary paid this year/.test(String(read.columns.find((c) => c.header === 'Salary Paid This Year Before Sowaka')?.readAs)) && /TDS deducted this year/.test(String(read.columns.find((c) => c.header === 'TDS Deducted This Year Before Sowaka')?.readAs)), read.columns.slice(-12));

  const levels = Object.fromEntries(SUWI_AREAS.map((a) => [a.key, 'act'])) as Record<SuwiArea, SuwiLevel>;
  const ctx = contextFor(admin, levels, '2026-12-23');
  ctx.sheet = sheet;
  const tool = toolByName('prepare_payroll_from_sheet')!;
  ok('the tool is registered, payroll, acts', tool?.area === 'payroll' && tool.payroll === true && tool.acts === true);

  // Off: refused.
  await companies().updateOne({ id: ORG }, { $set: { 'features.payrollFromSheet': false } });
  let off = '';
  try { await tool.run(ctx, {}); } catch (e) { off = (e as Error).message; }
  ok('with the switch off it is refused', /not switched on/.test(off), off);
  await companies().updateOne({ id: ORG }, { $set: { 'features.payrollFromSheet': true } });

  console.log('The card');
  const card = await tool.run(ctx, {});
  const f = data(card);
  ok('8 new employees, 8 salaries, a new draft', f.newEmployees === 8 && f.salariesToSet === 8 && f.draftRun === 'a new draft run', f);
  ok('two templates (one with the conveyance allowance)', Array.isArray(f.salaryTemplates) && (f.salaryTemplates as string[]).length === 2, f.salaryTemplates);
  ok('the rules found: Basic 50%, HRA 40% of Basic', (f.salaryRules as string[]).some((r) => /Basic is 50% /.test(r)) && (f.salaryRules as string[]).some((r) => /40% of Basic/.test(r)), f.salaryRules);
  ok('6 full month, 2 with unpaid days', f.fullMonthPaid === 6 && f.withUnpaidDays === 2, f);
  ok('overtime for 2, reimbursements for 2', f.overtimePeople === 2 && f.reimbursementPeople === 2, f);
  ok('tax from the sheet for 1, worked out for 7', f.incomeTaxFromSheet === 1 && f.incomeTaxWorkedOutBySowaka === 7, f);
  ok('the year so far for 1 (Aarav)', f.taxYearSoFarFromSheet === 1, f.taxYearSoFarFromSheet);
  ok('one sign-in email (the .test addresses are not mailed)', f.signInEmails === 1, f.signInEmails);
  ok('no row left out', f.rowsNotAddedCount === 0, f.rowsNotAdded);
  ok('the model is told no pay', !JSON.stringify(f).includes('75000') && !JSON.stringify(f).includes('75,000'));
  const proposal = await proposalsCol().findOne({ _id: new ObjectId(card.proposalId!) });
  const stored = JSON.stringify((proposal as unknown as { payload: unknown }).payload);
  ok('the card keeps no bank, PAN or email', !stored.includes('50100123450001') && !stored.includes('AAAPS1001A') && !stored.includes('@paydemo'), stored.slice(0, 300));
  ok('the card asks for the count typed? (under 10 people: no)', !(proposal as unknown as { typeToConfirm?: string }).typeToConfirm);

  const mails: { to: string; subject: string; html: string }[] = [];
  interceptLifecycleEmails((m) => mails.push({ to: m.to, subject: m.subject, html: m.html }));
  const result = await confirmProposal(made.admin.userId, ORG, card.proposalId!);
  const msg = String((result as { message?: string })?.message ?? JSON.stringify(result));
  console.log(`      card: ${msg}`);
  const people = await users().find({ org: ORG, userId: { $ne: made.admin.userId } }).toArray();
  ok('8 people added, each with their email', people.length === 8 && PEOPLE.every((p) => people.some((u) => u.email === p.email && u.employeeId === p.id)), people.map((u) => u.email));
  const byId = new Map(people.map((u) => [u.employeeId, u]));
  ok('managers set from the sheet', byId.get('DEMO002')?.managerUserId === byId.get('DEMO001')?.userId && byId.get('DEMO007')?.managerUserId === byId.get('DEMO002')?.userId);
  ok('work state set (for PT)', byId.get('DEMO005')?.state === 'Karnataka');
  ok('bank details saved for the two who have them', (await employeePaymentDetails().countDocuments({ org: ORG })) === 2);
  const structures = await salaryStructures().find({ org: ORG, status: 'active' }).toArray();
  ok('8 salaries', structures.length === 8);
  ok('two salary templates made', (await salaryTemplates().countDocuments({ org: ORG })) === 2);
  const runs = await payrollRuns().find({ org: ORG }).toArray();
  ok('one DRAFT run for 2026-12', runs.length === 1 && runs[0].period === '2026-12' && runs[0].status === 'draft', runs.map((r) => [r.period, r.status]));
  const slips = await payslips().find({ org: ORG, runId: runs[0]?._id.toHexString() }).toArray();
  const slip = (id: string) => slips.find((s) => s.userId === byId.get(id)?.userId)!;
  ok('8 payslips', slips.length === 8);
  ok('paid days: Ananya 1 day off, Ishaan 2, Aarav none', slip('DEMO004')?.inputs?.lopDays === 1 && slip('DEMO007')?.inputs?.lopDays === 2 && slip('DEMO001')?.inputs?.lopDays === 0, [slip('DEMO004')?.inputs?.lopDays, slip('DEMO007')?.inputs?.lopDays, slip('DEMO001')?.inputs?.lopDays]);
  const fullGross = (id: string) => PEOPLE.find((p) => p.id === id)!.fixed * 100;
  ok('a full month is the full fixed pay', slip('DEMO001')?.grossPaise === fullGross('DEMO001'), [slip('DEMO001')?.grossPaise, fullGross('DEMO001')]);
  const ot = (s: typeof slips[number]) => s?.inputs?.overtimePaise ?? 0;
  ok('overtime on the draft: ₹3,500 and ₹1,800', ot(slip('DEMO004')) === 350000 && ot(slip('DEMO007')) === 180000, [ot(slip('DEMO004')), ot(slip('DEMO007'))]);
  ok('reimbursements paid back: ₹2,400 and ₹1,200', slip('DEMO003')?.reimbursementsPaise === 240000 && slip('DEMO006')?.reimbursementsPaise === 120000, [slip('DEMO003')?.reimbursementsPaise, slip('DEMO006')?.reimbursementsPaise]);
  const claims = await reimbursementClaims().find({ userId: { $in: people.map((u) => u.userId) } }).toArray();
  ok('as two approved claims from the sheet', claims.length === 2 && claims.every((c) => c.status === 'approved' && c.fromSheet?.period === '2026-12'), claims);
  const tax = (id: string) => slip(id)?.deductions?.find((d) => /income.?tax|tds/i.test(`${d.key} ${d.name}`))?.amountPaise ?? 0;
  ok('Rohan\'s TDS as the sheet has it', tax('DEMO005') === 420000, tax('DEMO005'));
  // Blank TDS: the engine works it out, with the year so far from the sheet (April to November, before Sowaka).
  const decl = await db.collection('tax_declarations').findOne({ org: ORG, userId: byId.get('DEMO001')!.userId });
  ok('Aarav\'s year so far is kept as earlier pay this year', decl?.declarations?.previousEmployerSalaryPaise === 120000000 && decl?.declarations?.previousEmployerTdsPaise === 6000000, decl?.declarations);
  ok('Aarav\'s TDS is worked out by the engine, not typed, and is not 0 (the whole year is seen)', slip('DEMO001')?.inputs?.incomeTaxEnteredByHr !== true && slip('DEMO001')?.inputs?.tds?.regime === 'new' && tax('DEMO001') > 1000000, [tax('DEMO001'), slip('DEMO001')?.inputs?.tds]);
  ok('nobody else has a year so far saved', (await db.collection('tax_declarations').countDocuments({ org: ORG, 'declarations.previousEmployerSalaryPaise': { $gt: 0 } })) === 1);
  ok('PF on the draft', (slip('DEMO001')?.deductions ?? []).some((d) => d.key === 'epf' && d.amountPaise > 0));
  ok('one sign-in email, to the real address', mails.length === 1 && mails[0].to === 'diya.nair@paydemo.in' && /payslips/i.test(mails[0].subject) && mails[0].html.includes('diya.nair@paydemo.in'), mails.map((m) => [m.to, m.subject]));
  ok('the card says 7 were not emailed', /7 people were not emailed/.test(msg), msg);

  console.log('The draft in the employee app');
  const aarav = byId.get('DEMO001')!.userId;
  const at = new Date('2026-12-23T08:00:00Z');
  const home = await myPayrollHome(aarav, '2026-12', at) as { salary?: { status?: string; takeHomePaise?: number; payslipId?: string | null } };
  ok('home shows the draft payslip, not an estimate', home.salary?.status === 'draft' && home.salary.takeHomePaise === slip("DEMO001")?.netPayablePaise && home.salary.payslipId === null, [home.salary?.status, home.salary?.takeHomePaise, slip("DEMO001")?.netPayablePaise]);
  const summary = await mySalarySummary(aarav, '2026-12', at) as { released?: boolean; draft?: boolean; takeHomePaise?: number | null };
  ok('the salary page shows it too, as a draft', summary.released === false && summary.draft === true && summary.takeHomePaise === slip("DEMO001")?.netPayablePaise, [summary.released, summary.draft, summary.takeHomePaise]);
  await companies().updateOne({ id: ORG }, { $set: { 'features.payrollFromSheet': false } });
  const estimateHome = await myPayrollHome(aarav, '2026-12', at) as { salary?: { status?: string } };
  ok('elsewhere (switch off) a draft stays HR\'s: the estimate', estimateHome.salary?.status === 'estimate', estimateHome.salary?.status);
  await companies().updateOne({ id: ORG }, { $set: { 'features.payrollFromSheet': true } });

  console.log('The same sheet again');
  const again = await tool.run(ctx, {});
  const g = data(again);
  ok('nobody new, everyone keeps their salary, the draft is recalculated', g.newEmployees === 0 && g.salariesToSet === 0 && g.salariesChanged === 0 && g.keepTheirSalary === 8 && /already has a draft/.test(String(g.draftRun)), g);
  await confirmProposal(made.admin.userId, ORG, again.proposalId!);
  ok('still 8 people, 8 salaries, 2 templates, 2 claims, one run', (await users().countDocuments({ org: ORG })) === 9 && (await salaryStructures().countDocuments({ org: ORG, status: 'active' })) === 8
    && (await salaryTemplates().countDocuments({ org: ORG })) === 2 && (await reimbursementClaims().countDocuments({ userId: { $in: people.map((u) => u.userId) } })) === 2 && (await payrollRuns().countDocuments({ org: ORG })) === 1);
  ok('no second email', mails.length === 1);

  console.log('A changed sheet: Kabir\'s reimbursement removed, Ananya now full month');
  ctx.sheet = parseSheet('Dec 2026 v2.xlsx', sheetCsv('Dec-2026', (p) => (p.id === 'DEMO004' ? 31 : p.paid), (p) => (p.id === 'DEMO003' ? { reimb: undefined } : {})))!;
  const v2 = await tool.run(ctx, {});
  await confirmProposal(made.admin.userId, ORG, v2.proposalId!);
  const slips2 = await payslips().find({ org: ORG, runId: runs[0]._id.toHexString() }).toArray();
  const s2 = (id: string) => slips2.find((s) => s.userId === byId.get(id)?.userId)!;
  ok('Kabir\'s claim is gone and nothing is paid back to him', !(await reimbursementClaims().findOne({ userId: byId.get('DEMO003')!.userId })) && (s2('DEMO003')?.reimbursementsPaise ?? 0) === 0, s2('DEMO003')?.reimbursementsPaise);
  ok('Ananya has no unpaid day now', s2('DEMO004')?.inputs?.lopDays === 0, s2('DEMO004')?.inputs?.lopDays);

  console.log('Next month\'s sheet, with a raise for Kabir');
  ctx.sheet = parseSheet('Jan 2027.xlsx', sheetCsv('Jan-2027', (p) => (p.id === 'DEMO006' ? 28 : 31), (p) => ({ ot: undefined, reimb: undefined, ...(p.id === 'DEMO003' ? { fixed: 120000 } : {}) })))!;
  const jan = await tool.run(ctx, {});
  const j = data(jan);
  ok('January: nobody new, Kabir\'s salary changed, a new draft', j.month === '2027-01' && j.newEmployees === 0 && j.salariesToSet === 0 && j.salariesChanged === 1 && j.keepTheirSalary === 7 && j.draftRun === 'a new draft run', j);
  await confirmProposal(made.admin.userId, ORG, jan.proposalId!);
  const janRun = await payrollRuns().findOne({ org: ORG, period: '2027-01' });
  const janSlips = janRun ? await payslips().find({ org: ORG, runId: janRun._id.toHexString() }).toArray() : [];
  const kabir = byId.get('DEMO003')!.userId;
  ok('Kabir is paid the new salary in January', janSlips.find((s) => s.userId === kabir)?.grossPaise === 12000000, janSlips.find((s) => s.userId === kabir)?.grossPaise);
  ok('December still pays his old salary', (await payslips().findOne({ org: ORG, runId: runs[0]._id.toHexString(), userId: kabir }))?.grossPaise === 10000000);
  const kabirSalary = await salaryStructures().findOne({ org: ORG, userId: kabir, status: 'active' }) as unknown as { revisions?: { effectiveFrom: string }[] } | null;
  ok('a revision from 1 Jan, not a correction', (kabirSalary?.revisions ?? []).some((r) => r.effectiveFrom === '2027-01-01'), kabirSalary?.revisions);
  ok('no new template for the same shape', (await salaryTemplates().countDocuments({ org: ORG })) === 2);
  ok('January draft with 8 payslips, Meher 3 days unpaid', janRun?.status === 'draft' && janSlips.length === 8 && janSlips.find((s) => s.userId === byId.get('DEMO006')?.userId)?.inputs?.lopDays === 3, [janRun?.status, janSlips.length]);

  console.log('A submitted month is not made again');
  await payrollRuns().updateOne({ _id: runs[0]._id }, { $set: { status: 'pending_approval' } });
  ctx.sheet = parseSheet('Dec again.xlsx', sheetCsv('Dec-2026'))!;
  const late = await tool.run(ctx, {});
  ok('refused, nothing prepared', data(late).prepared === false && /already pending_approval/.test(String(data(late).message)), data(late));

  console.log('Demo reset');
  // Another company's rows, which must survive.
  await users().insertOne({ userId: 'other-1', org: 'othercorp', email: 'x@other.test', name: 'Other' } as never);
  await db.collection('payroll_runs').insertOne({ org: 'othercorp', period: '2026-12', status: 'draft' });
  let off2 = '';
  try { await resetDemo(made.admin.userId); } catch (e) { off2 = (e as Error).message; }
  ok('without the switch it is refused', /not switched on/.test(off2), off2);
  await companies().updateOne({ id: ORG }, { $set: { 'features.demoReset': true } });
  let notAdmin = '';
  try { await resetDemo(byId.get('DEMO002')!.userId); } catch (e) { notAdmin = (e as Error).message; }
  ok('an employee cannot reset', /dashboard admin/.test(notAdmin), notAdmin);
  const pre = await demoResetPreview(made.admin.userId);
  ok('the dialog counts 8 people and 2 runs', pre.people === 8 && pre.runs === 2, pre);
  const reset = await resetDemo(made.admin.userId);
  console.log(`      removed: ${JSON.stringify(reset.removed)}`);
  ok('only the admin is left', (await users().countDocuments({ org: ORG })) === 1 && Boolean(await users().findOne({ userId: made.admin.userId })));
  const left = await Promise.all(['salary_structures', 'salary_templates', 'payroll_runs', 'payslips', 'reimbursement_claims', 'tax_declarations', 'employee_payment_details', 'employee_imports', 'suwi_proposals'].map(async (n) => [n, await db.collection(n).countDocuments({ org: ORG })] as const));
  ok('no salaries, templates, runs, payslips, claims, tax, bank, imports or cards left', left.every(([, n]) => n === 0), left);
  ok('the setup stays: company, shift template (nobody on it), paid days, TDS, Suwi', Boolean(await companies().findOne({ id: ORG, 'features.payrollFromSheet': true }))
    && (await db.collection('shift_templates').findOne({ org: ORG, isDefault: true }))?.assignedUserIds?.length === 0
    && (await paidDaysTemplates().countDocuments({ org: ORG })) === 1 && Boolean(await statutorySettings().findOne({ org: ORG, 'tds.enabled': true })) && Boolean(await db.collection('suwi_settings').findOne({ org: ORG })));
  ok('another company is untouched', Boolean(await users().findOne({ userId: 'other-1' })) && (await db.collection('payroll_runs').countDocuments({ org: 'othercorp' })) === 1);
  console.log('The demo again, after the reset');
  ctx.sheet = parseSheet('Payroll Demo Co - Dec 2026.xlsx', sheetCsv('Dec-2026'))!;
  const fresh = await tool.run(ctx, {});
  const fr = data(fresh);
  ok('8 new employees, 8 salaries, a new draft again', fr.newEmployees === 8 && fr.salariesToSet === 8 && fr.draftRun === 'a new draft run', fr);
  await confirmProposal(made.admin.userId, ORG, fresh.proposalId!);
  ok('a fresh December draft with 8 payslips', (await payslips().countDocuments({ org: ORG })) === 8 && (await payrollRuns().countDocuments({ org: ORG, status: 'draft' })) === 1);

  interceptLifecycleEmails(null);
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
