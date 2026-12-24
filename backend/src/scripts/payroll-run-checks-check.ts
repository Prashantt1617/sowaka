/**
 * Payroll run checks end to end (companies.features.payrollChecks, services/payrollRunChecks.service.ts):
 * a submitted September run and a draft October run in the `sowaka` org, with invented people,
 * then what the 22 checks find, a row accepted with a reason, the company's limits, the manual
 * change log (a change, a second change, an undo), the sheet going out of date, and Submit
 * refused while a check is "to fix", then accepted once everything is fixed.
 *
 * Scratch database only (transactions: a replica set):
 *   MONGODB_URI=mongodb://127.0.0.1:27133/?replicaSet=rs0 npm run payroll:run-checks-check
 */
import {
  companies, connectDb, employeePaymentDetails, getDb, paidDaysTemplates, payHeads, payrollRunChanges, payrollRuns,
  salaryStructures, salaryTemplates, statutoryConfigs, statutoryRules, tdsConfigs, users,
} from '../config/db';
import type { User } from '../models/user.model';
import { createRun, recomputeRun, submitRun } from '../services/payrollRun.service';
import { getRunChecks, listRunChanges, recordRunExport, reviewCheckRow, setCheckRules } from '../services/payrollRunChecks.service';
import { STATUTORY_SEED, TDS_SEED } from './payroll-config-seed-data';
import { ZOHO_CATALOG, ZOHO_TEMPLATES } from './payroll-zoho-check';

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
const CODE = 'BELOW_TAXABLE';
const person = (userId: string, extra: Partial<User> = {}): User => ({
  userId, name: `Employee ${userId.toUpperCase()}`, email: `${userId}@sowaka.test`, org: ORG, lifecycleStatus: 'active',
  role: 'employee', joiningDate: new Date('2025-01-01T00:00:00Z'), managerUserId: 'hr', state: 'Karnataka', department: 'Engineering', ...extra,
} as User);
const structure = (userId: string, annualCtcPaise = 6_00_000_00) => ({ org: ORG, userId, salaryTemplateCode: CODE, annualCtcPaise, status: 'active' as const, createdAt: new Date(), updatedAt: new Date() });
const bank = (userId: string, accountNumber: string | undefined, updatedAt = new Date('2026-09-01T00:00:00Z')) => ({
  org: ORG, userId, payMode: 'bank_transfer' as const, ...(accountNumber ? { accountNumber, accountLast4: accountNumber.slice(-4) } : {}), pan: `ABCDE${userId.length}234F`, uan: `1000${userId.length}`, updatedAt, updatedByUserId: 'hr',
});

(async () => {
  await connectDb();
  const db = getDb();
  if (!/_scratch$/.test(db.databaseName)) throw new Error(`refusing to run against ${db.databaseName}: set MONGODB_DB=payroll_run_checks_scratch`);
  await db.dropDatabase();
  await connectDb();

  const now = new Date();
  await statutoryConfigs().insertMany(STATUTORY_SEED.map((c) => ({ ...structuredClone(c), createdAt: now, updatedAt: now, updatedByUserId: null })));
  await tdsConfigs().insertMany(TDS_SEED.map((c) => ({ ...c, createdAt: now, updatedAt: now })));
  await companies().insertOne({ id: ORG, name: 'Sowaka (scratch)', features: { payrollChecks: true } } as never);
  await users().insertMany([
    person('hr', { name: 'HR Admin', dashboardAccess: true, dashboardAdmin: true, employeeId: 'H1', managerUserId: undefined }),
    person('asha', { employeeId: 'E1' }),
    person('bala', { employeeId: 'E2' }),
    person('chitra', { employeeId: 'E3' }),
    // Left on 20 Sep: on September's run, not October's.
    person('esha', { employeeId: 'E5', endDate: new Date('2026-09-20T00:00:00Z'), lifecycleStatus: 'offboarded' }),
  ]);
  await payHeads().insertMany([...ZOHO_CATALOG.map((h) => ({ ...h, org: ORG })),
    { org: ORG, code: 'ADVANCE', name: 'Salary Advance', category: 'deduction', componentType: 'other', calculation: { mode: 'flat_amount' }, recurrence: 'one_time', showInPayslip: true } as never]);
  await salaryTemplates().insertOne({ ...ZOHO_TEMPLATES[CODE], org: ORG });
  await paidDaysTemplates().insertOne({ org: ORG, code: 'DEFAULT', name: 'All days', allDaysPaid: true, deductionRules: [], monthlyPaidLeaveDays: 0, isDefault: true, createdAt: now, updatedAt: now } as never);
  await salaryStructures().insertMany(['asha', 'bala', 'chitra', 'esha'].map((u) => structure(u)));
  await employeePaymentDetails().insertMany([bank('asha', '111122223333'), bank('bala', '444455556666'), bank('esha', '777788889999')] as never);

  // ——— September: Asha has a ₹5,000 bonus; submitted.
  const sep = (await createRun('hr', { period: '2026-09' })).run;
  await recomputeRun('hr', sep.id, { componentAmounts: { asha: { BONUS_ONE_TIME: 5_000_00 } }, reason: 'Diwali bonus' });
  // The September run has a chitra with no bank: bank is added before October's check below.
  await employeePaymentDetails().insertOne(bank('chitra', '121212121212') as never);
  await submitRun('hr', sep.id);
  ok('September is submitted', (await payrollRuns().findOne({ period: '2026-09' }))?.status === 'paid');

  // ——— October changes: Dev joins on 6 Oct with no salary; Farah joins on 13 Oct with one;
  // Bala's bank account becomes Asha's (a shared account) after September's run; Chitra's bank row goes away.
  await users().insertMany([person('dev', { employeeId: 'E6', joiningDate: new Date('2026-10-06T00:00:00Z') }), person('farah', { employeeId: 'E7', joiningDate: new Date('2026-10-13T00:00:00Z') })]);
  await salaryStructures().insertOne(structure('farah'));
  await employeePaymentDetails().insertOne(bank('farah', '555566667777') as never);
  await employeePaymentDetails().updateOne({ userId: 'bala' }, { $set: { accountNumber: '111122223333', accountLast4: '3333', updatedAt: new Date() } });
  await employeePaymentDetails().deleteOne({ userId: 'chitra' });
  await salaryStructures().updateOne({ userId: 'chitra' }, { $set: { annualCtcPaise: 7_20_000_00 } });
  // Gita has worked here since 2025 with no salary at all; Asha moves department (pays the same).
  await users().insertOne(person('gita', { employeeId: 'E8', joiningDate: new Date('2025-01-01T00:00:00Z') }));
  await users().updateOne({ userId: 'asha' }, { $set: { department: 'Moved Department', designation: 'New Designation' } });

  const oct = (await createRun('hr', { period: '2026-10' })).run;
  await recomputeRun('hr', oct.id, { componentAmounts: { asha: { BONUS_ONE_TIME: 5_000_00 } }, reason: 'Second instalment' });

  // ——— The checks
  let view = await getRunChecks('hr', oct.id);
  const check = (id: string) => view.checks.find((c) => c.id === id)!;
  ok('22 checks in 5 groups', view.checks.length === 22 && view.groups.length === 5, view.checks.map((c) => c.id));
  ok('no salary: Gita to review, fixed on her salary; Dev left to the joiners check', check('no_salary').status === 'review'
    && check('no_salary').rows.some((r) => r.key === 'nosalary:gita' && r.reviewable && r.fix === 'salary' && r.userId === 'gita')
    && !check('no_salary').rows.some((r) => r.userId === 'dev'), check('no_salary').rows);
  ok('joiners: Dev is fixed on his salary', check('joiners').rows.some((r) => r.key === 'dev' && r.fix === 'salary' && r.userId === 'dev'), check('joiners').rows);
  ok('other: only bank or tax details, no department or designation', check('other').name === 'Bank or tax details changed'
    && check('other').rows.every((r) => r.cells[1] === 'Bank or tax details'), check('other').rows);
  ok('every check names its group', view.checks.every((c) => view.groups.some((g) => g.id === c.group)));
  ok('continuing: Esha left, nobody missing', check('continuing').status === 'pass' && check('continuing').rows.some((r) => r.tone === 'mute' && r.note.startsWith('Left')), check('continuing'));
  ok('joiners: Dev to fix (no salary), Farah added', check('joiners').status === 'fix'
    && check('joiners').rows.some((r) => r.key === 'dev' && r.cells[3] === 'Salary') && check('joiners').rows.some((r) => r.cells[0] === 'Employee FARAH' && r.note === 'Added'), check('joiners').rows);
  ok('details: Chitra has no bank account', check('details').status === 'fix' && check('details').rows.some((r) => r.key === 'bank:chitra'), check('details').rows);
  ok('duplicates: Asha and Bala share an account', check('duplicates').status === 'fix' && check('duplicates').rows[0].cells[1].endsWith('3333'), check('duplicates').rows);
  ok('other: Bala\'s bank changed since September, to confirm', check('other').status === 'review' && check('other').rows.some((r) => r.key === 'bank:bala' && r.reviewable));
  ok('revised: Chitra on a new salary', check('revised').rows.some((r) => r.cells[0] === 'Employee CHITRA'));
  ok('one-time: Asha\'s bonus was also paid in September', check('one_time').status === 'review' && check('one_time').rows[0].key === 'asha:BONUS_ONE_TIME', check('one_time'));
  ok('loss-of-pay limit: not set up', check('lop').status === 'not_set_up' && check('lop').rule?.value === null);
  ok('net change: not set up', check('net_change').status === 'not_set_up');
  ok('totals add up', check('totals').status === 'pass', check('totals').rows);
  ok('statutory rows read from the DB', ['pf', 'esi', 'tds', 'pt'].every((id) => check(id).rows.length > 0));
  ok('counts add up to 22', view.counts.pass + view.counts.review + view.counts.fix + view.counts.notSetUp === 22, view.counts);
  ok('details: fixed on the profile', check('details').rows.every((r) => r.tone !== 'fix' || (r.fix === 'profile' && !!r.userId)), check('details').rows);
  ok('one-time: opens the payslip', check('one_time').rows.every((r) => r.fix === 'payslip' && !!r.userId));
  ok('compare: September beside October', view.compare.previous?.period === '2026-09' && view.compare.period === '2026-10');

  // ——— Submit refused while a check is to fix
  const refused = await refusal(() => submitRun('hr', oct.id));
  ok('submit refused while checks are to fix', refused.status === 409 && /still to fix/.test(refused.message), refused);

  // ——— A row accepted with a reason; a "to fix" row cannot be
  ok('a review needs a reason', (await refusal(() => reviewCheckRow('hr', oct.id, { checkId: 'one_time', key: 'asha:BONUS_ONE_TIME', reason: ' ' }))).status === 400);
  ok('a fix row cannot be accepted', (await refusal(() => reviewCheckRow('hr', oct.id, { checkId: 'joiners', key: 'dev', reason: 'fine' }))).status === 400);
  view = await reviewCheckRow('hr', oct.id, { checkId: 'one_time', key: 'asha:BONUS_ONE_TIME', reason: 'Paid in two instalments' });
  ok('accepted row passes, with who and why', check('one_time').status === 'pass' && check('one_time').rows[0].reviewed?.reason === 'Paid in two instalments' && check('one_time').rows[0].reviewed?.byName === 'HR Admin', check('one_time').rows[0]);

  // ——— The company's limits
  await setCheckRules('hr', { lopAboveDays: 2, netChangePercent: 10 });
  await recomputeRun('hr', oct.id, { lopDays: { bala: 4 }, reason: 'Four days unpaid leave' });
  view = await getRunChecks('hr', oct.id);
  ok('loss of pay above 2 days: Bala to review', check('lop').status === 'review' && check('lop').name === 'Loss of pay above 2 days' && check('lop').rows.some((r) => r.key === 'bala'), check('lop'));
  ok('loss of pay: fixed on Bala\'s calendar', check('lop').rows.some((r) => r.fix === 'calendar' && r.userId === 'bala'), check('lop').rows);
  ok('paid days typed over attendance: Bala', check('paid_days').status === 'review' && check('paid_days').rows.some((r) => r.key === 'bala'));
  ok('net change: Bala\'s drop is explained by loss of pay', check('net_change').rows.some((r) => r.cells[0] === 'Employee BALA' && r.tone === 'ok' && /loss of pay/i.test(r.note)), check('net_change').rows);
  ok('limits refuse nonsense', (await refusal(() => setCheckRules('hr', { lopAboveDays: -1 }))).status === 400);

  // ——— Manual changes
  let changes = await listRunChanges('hr', oct.id);
  const bonus = changes.find((c) => c.userId === 'asha' && c.code === 'BONUS_ONE_TIME');
  ok('bonus change kept: nothing → ₹5,000, net up, who and why', !!bonus && bonus.before === null && bonus.after === 5_000_00 && bonus.netAfterPaise > bonus.netBeforePaise && bonus.reason === 'Second instalment' && bonus.byName === 'HR Admin', bonus);
  ok('loss of pay change kept in days', changes.some((c) => c.userId === 'bala' && c.field === 'lop_days' && c.unit === 'days' && c.after === 4));
  await recomputeRun('hr', oct.id, { componentAmounts: { asha: { BONUS_ONE_TIME: 6_000_00 } }, reason: 'Corrected amount' });
  changes = await listRunChanges('hr', oct.id);
  const again = changes.filter((c) => c.userId === 'asha' && c.code === 'BONUS_ONE_TIME');
  ok('changed again: one open record, from nothing to ₹6,000', again.length === 1 && again[0].before === null && again[0].after === 6_000_00 && again[0].reason === 'Corrected amount', again);
  await recordRunExport('hr', oct.id);
  ok('sheet just downloaded is up to date', (await getRunChecks('hr', oct.id)).sheet?.upToDate === true);
  await recomputeRun('hr', oct.id, { componentAmounts: { asha: { BONUS_ONE_TIME: null } }, reason: 'Undo' });
  changes = await listRunChanges('hr', oct.id);
  ok('undo back to nothing: no change left for it', !changes.some((c) => c.userId === 'asha' && c.code === 'BONUS_ONE_TIME'), changes);
  ok('every record of it is kept, closed', (await payrollRunChanges().countDocuments({ runId: oct.id, userId: 'asha', code: 'BONUS_ONE_TIME', undoneAt: { $exists: true } })) === 2);
  ok('sheet now out of date', (await getRunChecks('hr', oct.id)).sheet?.upToDate === false);
  await recomputeRun('hr', oct.id, { people: ['bala'] });
  ok('recalculating one person records nothing', (await listRunChanges('hr', oct.id)).length === changes.length);

  // ——— Professional tax by state: a state set up without it pays none; an unknown state is asked about
  ok('period: October ended, nothing to ask', check('period').status === 'pass' && check('period').name === 'Whole pay period counted', check('period'));
  await users().updateOne({ userId: 'bala' }, { $set: { state: 'Haryana' } });
  await users().updateOne({ userId: 'chitra' }, { $set: { state: 'Goa' } });
  view = await getRunChecks('hr', oct.id);
  const ptRow = (st: string) => check('pt').rows.find((r) => r.cells[0] === st);
  ok('pt: Haryana is set up with no professional tax, so it passes', ptRow('Haryana')?.tone === 'ok' && ptRow('Haryana')?.note === 'No professional tax in this state', check('pt').rows);
  ok('pt: Goa is not set up, so it is asked about', ptRow('Goa')?.tone === 'review' && check('pt').status === 'review', check('pt').rows);
  ok('pt: Karnataka has its slabs', ptRow('Karnataka')?.tone === 'ok');
  await statutoryRules().insertOne({ org: ORG, state: 'goa', pt: { slabs: [] }, createdAt: new Date(), updatedAt: new Date() } as never);
  view = await getRunChecks('hr', oct.id);
  ok('pt: the company\'s own Goa rule (no professional tax) answers it', ptRow('Goa')?.tone === 'ok' && check('pt').status === 'pass', check('pt').rows);
  await users().updateMany({ userId: { $in: ['bala', 'chitra'] } }, { $set: { state: 'Karnataka' } });
  await statutoryRules().deleteMany({ org: ORG });

  // ——— Fix everything, then submit
  await salaryStructures().insertOne(structure('dev'));
  await employeePaymentDetails().insertOne(bank('dev', '888899990000') as never);
  await employeePaymentDetails().insertOne(bank('chitra', '121212121212') as never);
  await employeePaymentDetails().updateOne({ userId: 'bala' }, { $set: { accountNumber: '444455556666', accountLast4: '6666' } });
  await recomputeRun('hr', oct.id, {});
  view = await getRunChecks('hr', oct.id);
  ok('nothing left to fix', view.counts.fix === 0, view.checks.filter((c) => c.status === 'fix').map((c) => [c.id, c.rows.filter((r) => r.tone === 'fix')]));
  ok('Dev added', check('joiners').status === 'pass');
  const done = await submitRun('hr', oct.id);
  ok('submit goes through once nothing is to fix', done.status === 'paid');

  // ——— Switched off
  await companies().updateOne({ id: ORG }, { $set: { 'features.payrollChecks': false } });
  ok('off: the checks answer 403', (await refusal(() => getRunChecks('hr', oct.id))).status === 403);
  const nov = (await createRun('hr', { period: '2026-11' })).run;
  await recomputeRun('hr', nov.id, { componentAmounts: { asha: { BONUS_ONE_TIME: 1_000_00 } } });
  ok('off: no change kept', (await payrollRunChanges().countDocuments({ runId: nov.id })) === 0);

  console.log(`\n${passed} passed, ${failed} failed`);
  await db.dropDatabase();
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
