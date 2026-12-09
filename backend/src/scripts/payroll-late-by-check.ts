/**
 * "Late by a set time" on a paid days template (PaidDaysTemplate.lateBy, company feature
 * `lateByDeduction`): each day someone arrives late by N minutes or more costs a set part of a paid day,
 * a decimal. Checked end to end: only a company with the feature may save the rule; a save that leaves it
 * out keeps it; a run docks each present day that late, leaves the days the calendar already docks alone
 * (half day, missed punch), takes those days out of the "Late arrivals" count, and the payslip says why.
 * Scratch database only:
 *   MONGODB_DB=payroll_late_by_scratch npm run payroll:late-by-check
 */
import { attendanceRecords, companies, connectDb, getDb, payHeads, payslips, salaryStructures, salaryTemplates, statutoryConfigs, users } from '../config/db';
import type { User } from '../models/user.model';
import { AttendanceRecord } from '../models/attendance.model';
import { parseLateByRule } from '../models/deduction.model';
import { payrollDeductions } from '../services/deduction.service';
import { fromPayslip } from '../services/employeePayroll.home';
import { createPaidDaysTemplate, listPaidDaysTemplates, updatePaidDaysTemplate } from '../services/paidDaysTemplate.service';
import { payslipHtml } from '../services/payslip-html';
import { createRun } from '../services/payrollRun.service';
import { createShift, setDefaultShift } from '../services/shift.service';
import { paidDaysWords } from '../suwi/tools/paid-days';
import { STATUTORY_SEED } from './payroll-config-seed-data';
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

const ORG = 'latebycheck';
const OTHER = 'latebyoff';
const PERIOD = '2026-09';
const person = (userId: string, org: string, extra: Partial<User> = {}): User => ({
  userId, name: userId, email: `${userId}@x.test`, org, lifecycleStatus: 'active',
  role: 'employee', joiningDate: new Date('2025-01-01T00:00:00Z'), ...extra,
} as User);

(async () => {
  await connectDb();
  const db = getDb();
  if (!/_scratch$/.test(db.databaseName)) throw new Error(`refusing to run against ${db.databaseName}: set MONGODB_DB=payroll_late_by_scratch`);
  await db.dropDatabase();
  await connectDb();
  const now = new Date();
  await statutoryConfigs().insertMany(STATUTORY_SEED.map((c) => ({ ...structuredClone(c), createdAt: now, updatedAt: now, updatedByUserId: null })));
  await companies().insertMany([
    { id: ORG, name: 'Late-by Co', features: { lateByDeduction: true } },
    { id: OTHER, name: 'No late-by Co' },
  ] as never);
  await users().insertMany([
    person('hr', ORG, { dashboardAccess: true, dashboardAdmin: true, employeeId: 'H1' }),
    person('ontime', ORG, { employeeId: 'E1' }),
    person('tardy', ORG, { employeeId: 'E2' }),
    person('rough', ORG, { employeeId: 'E3' }),
    person('otherhr', OTHER, { dashboardAccess: true, dashboardAdmin: true, employeeId: 'O1' }),
  ]);

  console.log('the rule as typed');
  ok('nothing, null and zeros mean off', parseLateByRule(undefined) === undefined && parseLateByRule(null) === undefined && parseLateByRule({ minutes: 0, days: 0 }) === undefined);
  ok('a decimal day is kept to the hundredth', JSON.stringify(parseLateByRule({ minutes: 45, days: 0.333 })) === JSON.stringify({ minutes: 45, days: 0.33 }));
  const bad = (raw: unknown) => { try { parseLateByRule(raw); return false; } catch { return true; } };
  ok('minutes without days, days without minutes, half minutes and over 12 hours are refused', bad({ minutes: 30, days: 0 }) && bad({ minutes: 0, days: 0.5 }) && bad({ minutes: 12.5, days: 0.5 }) && bad({ minutes: 721, days: 0.5 }));

  console.log('saving it');
  const def = (await listPaidDaysTemplates('hr')).find((t) => t.isDefault)!;
  ok('a template starts with no late-by rule', def.lateBy === null, def.lateBy);
  const settings = { name: def.name, description: def.description, allDaysPaid: false, deductionRules: [{ trigger: 'late', every: 2, deductDays: 0.5 }], monthlyPaidLeaveDays: 0 };
  const saved = await updatePaidDaysTemplate('hr', def.code, { ...settings, lateBy: { minutes: 30, days: 0.25 } });
  ok('late by 30 minutes → a quarter day: saved as set', JSON.stringify(saved.lateBy) === JSON.stringify({ minutes: 30, days: 0.25 }), saved.lateBy);
  ok('a save that leaves the rule out (Suwi\'s card, an older page) keeps it', JSON.stringify((await updatePaidDaysTemplate('hr', def.code, settings)).lateBy) === JSON.stringify({ minutes: 30, days: 0.25 }));
  ok('a rule that makes no sense is refused (400)', (await refusal(() => updatePaidDaysTemplate('hr', def.code, { ...settings, lateBy: { minutes: 30, days: -1 } }))).status === 400);
  ok('null clears it', (await updatePaidDaysTemplate('hr', def.code, { ...settings, lateBy: null })).lateBy === null);
  await updatePaidDaysTemplate('hr', def.code, { ...settings, lateBy: { minutes: 30, days: 0.25 } });
  const made = await createPaidDaysTemplate('hr', { name: 'Strict', allDaysPaid: false, deductionRules: [], monthlyPaidLeaveDays: 0, lateBy: { minutes: 60, days: 0.5 } });
  ok('a new template can carry one', JSON.stringify(made.lateBy) === JSON.stringify({ minutes: 60, days: 0.5 }), made.lateBy);
  const otherDef = (await listPaidDaysTemplates('otherhr')).find((t) => t.isDefault)!;
  const otherSettings = { name: otherDef.name, description: otherDef.description, allDaysPaid: false, deductionRules: [], monthlyPaidLeaveDays: 0 };
  ok('a company without the feature is refused (403)', (await refusal(() => updatePaidDaysTemplate('otherhr', otherDef.code, { ...otherSettings, lateBy: { minutes: 30, days: 0.25 } }))).status === 403
    && (await refusal(() => createPaidDaysTemplate('otherhr', { ...otherSettings, name: 'X', lateBy: { minutes: 30, days: 0.25 } }))).status === 403);
  ok('…and still saves its template without one', (await updatePaidDaysTemplate('otherhr', otherDef.code, { ...otherSettings, lateBy: null })).lateBy === null);
  ok('Suwi says the rule in words', paidDaysWords({ allDaysPaid: false, deductionRules: [], monthlyPaidLeaveDays: 0, lateBy: { minutes: 90, days: 0.5 } }).some((line) => /Late by 1 h 30 min or more .* costs 0\.5 paid days each time/.test(line)));

  console.log('the sums');
  const counts = { late: 5, early: 0, absent: 0, half_day: 0, leave: 0, missed_punch: 0, unpaid_leave: 0, missedPunchLopCount: 0, missedPunchLop: 0, unpaidLeaveLop: 0, lateMinutes: [40, 30, 29, 10, 95] };
  const sums = payrollDeductions([{ trigger: 'late', every: 2, deductDays: 0.5, active: true }], counts, { minutes: 30, days: 0.1 });
  ok('three of five lates are 30 minutes or more: 3 × 0.1 = 0.3, no floating-point dust', sums.lines.find((l) => l.trigger === 'late_by')?.days === 0.3 && sums.lines.find((l) => l.trigger === 'late_by')?.count === 3, sums.lines);
  ok('the other two are what "Late arrivals" counts: one bundle of 2 → 0.5', sums.lines.find((l) => l.trigger === 'late')?.count === 2 && sums.lines.find((l) => l.trigger === 'late')?.days === 0.5 && sums.days === 0.8, sums);
  const without = payrollDeductions([{ trigger: 'late', every: 2, deductDays: 0.5, active: true }], counts);
  ok('no late-by rule: all five lates count as before, and no late-by line', without.lines.find((l) => l.trigger === 'late')?.count === 5 && without.days === 1 && !without.lines.some((l) => l.trigger === 'late_by'), without);

  console.log('a run');
  // 09:00–18:00, 10 minutes of grace, a full day at 8 hours. Sundays off.
  const shift = await createShift('hr', { name: 'General', punchFormat: 'In-app punch in' });
  await setDefaultShift('hr', shift.id);
  // tardy: 40 min late on 3 days (in 09:50, a full day still), 12 min late on 2 days (in 09:22).
  // rough: 3 hours late once (a half day by its hours), a late punch-in with no punch-out once (a missed punch),
  // and exactly 30 min late once.
  const inAt: Record<string, Record<string, string>> = {
    tardy: { '2026-09-02': '09:50', '2026-09-03': '09:50', '2026-09-04': '09:50', '2026-09-08': '09:22', '2026-09-09': '09:22' },
    rough: { '2026-09-02': '12:10', '2026-09-03': '10:30', '2026-09-04': '09:40' },
  };
  const records: AttendanceRecord[] = [];
  for (const [userId, employeeId] of [['ontime', 'E1'], ['tardy', 'E2'], ['rough', 'E3']]) {
    for (let t = Date.parse('2026-09-01'); t <= Date.parse('2026-09-30'); t += 86_400_000) {
      const date = new Date(t).toISOString().slice(0, 10);
      if (new Date(t).getUTCDay() === 0) continue;
      const noOut = userId === 'rough' && date === '2026-09-03';
      records.push({
        userId, employeeId, workDate: date,
        punchIn: new Date(`${date}T${inAt[userId]?.[date] ?? '09:00'}:00+05:30`), punchOut: noOut ? undefined : new Date(`${date}T18:45:00+05:30`),
        source: 'manual', sourceKey: `manual|${employeeId}|${date}`, importedAt: now, updatedAt: now,
      } as AttendanceRecord);
    }
  }
  await attendanceRecords().insertMany(records);
  await payHeads().insertMany(ZOHO_CATALOG.map((h) => ({ ...h, org: ORG })));
  await salaryTemplates().insertOne({ ...ZOHO_TEMPLATES.BELOW_TAXABLE, org: ORG });
  await salaryStructures().insertMany(['ontime', 'tardy', 'rough'].map((userId) => ({
    org: ORG, userId, salaryTemplateCode: 'BELOW_TAXABLE', annualCtcPaise: 3_72_000_00, status: 'active' as const, createdAt: now, updatedAt: now,
  })));
  const created = await createRun('hr', { period: PERIOD });
  ok('September on the calendar month: 30 base days', created.run.baseDays === 30, created.run);
  const slip = async (userId: string) => (await payslips().findOne({ org: ORG, period: PERIOD, userId }))!;
  const line = (s: Awaited<ReturnType<typeof slip>>, trigger: string) => (s.inputs.attendanceDeductions ?? []).find((l) => l.trigger === trigger);

  const ontime = await slip('ontime');
  ok('on time every day: nothing lost', ontime.inputs.lopDays === 0 && ontime.inputs.payableDays === 30 && line(ontime, 'late_by')?.count === 0, ontime.inputs);

  const tardy = await slip('tardy');
  ok('40 minutes late on 3 days: 3 × 0.25 = 0.75 of a day', line(tardy, 'late_by')?.count === 3 && line(tardy, 'late_by')?.days === 0.75 && line(tardy, 'late_by')?.minutes === 30 && line(tardy, 'late_by')?.label === 'Late by 30 min or more', line(tardy, 'late_by'));
  ok('the 2 shorter lates are the "Late arrivals" rule\'s: every 2 → 0.5', line(tardy, 'late')?.count === 2 && line(tardy, 'late')?.days === 0.5, line(tardy, 'late'));
  ok('loss of pay 1.25 days, 28.75 paid of 30', tardy.inputs.lopDays === 1.25 && tardy.inputs.payableDays === 28.75, tardy.inputs);
  const full = tardy.earnings.reduce((t, e) => t + e.fullPaise, 0);
  const paid = tardy.earnings.reduce((t, e) => t + e.paidPaise, 0);
  ok('the pay lost is 1.25 ÷ 30 of the month', Math.abs((full - paid) - (full * 1.25) / 30) <= tardy.earnings.length * 100, { full, paid });
  const html = payslipHtml({ ...tardy, employeeName: 'Tardy', employeeId: 'E2', joiningDate: '2025-01-01' } as never, { name: 'Late-by Co', address: '' });
  ok('the payslip says so: "Late by 30 min or more 3 → 0.75d"', html.includes('Late by 30 min or more 3 → 0.75d') && html.includes('Loss of pay · 1.25 days'), html.match(/Loss of pay[^<]*/)?.[0]);
  ok('the app is told the late-by line, to explain the loss of pay', JSON.stringify(fromPayslip(tardy as never).lateByLines) === JSON.stringify([{ label: 'Late by 30 min or more', count: 3, days: 0.75 }]), fromPayslip(tardy as never).lateByLines);

  const rough = await slip('rough');
  ok('exactly 30 minutes late counts; a half day and a missed punch that began late are the calendar\'s, not docked again',
    line(rough, 'late_by')?.count === 1 && line(rough, 'late_by')?.days === 0.25 && line(rough, 'half_day')?.count === 1 && line(rough, 'missed_punch')?.count === 1, rough.inputs.attendanceDeductions);
  ok('…so 0.5 (half day) + 1 (missed punch, counted absent) + 0.25 = 1.75 days', rough.inputs.lopDays === 1.75, rough.inputs);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
