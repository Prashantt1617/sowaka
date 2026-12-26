/**
 * Daily wage (26 Dec 2026, Purshotam's Floatex GAIL: "day rate × days present; Sundays and holidays unpaid
 * unless worked"): a salary with a day rate is paid that × the person's working days, less what attendance
 * docks, plus a day for each week off or holiday worked. Everyone else is paid as before.
 *
 * November 2026: 30 days, Sundays the 1st, 8th, 15th, 22nd and 29th and a holiday on the 9th, so 24 working
 * days. Invented people in the `sowaka` org. Scratch database only:
 *   npm run payroll:daily-wage-check
 */
import {
  attendanceOverrides, attendanceRecords, companies, connectDb, getDb, holidays, paidDaysTemplates, payHeads, payslips as payslipRows,
  salaryStructures, salaryTemplates, shiftTemplates, statutoryConfigs, tdsConfigs, users,
} from '../config/db';
import type { User } from '../models/user.model';
import { DEFAULT_ORG_SHIFT_POLICY } from '../models/shift.model';
import { createRun } from '../services/payrollRun.service';
import { offDaysWorked } from '../services/payroll-inputs.service';
import { upsertSalaryStructure } from '../services/salaryStructure.service';
import { STATUTORY_SEED, TDS_SEED } from './payroll-config-seed-data';
import { ZOHO_CATALOG, ZOHO_TEMPLATES } from './payroll-zoho-check';

let passed = 0;
let failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`); }
}

const ORG = 'sowaka';
const CODE = 'BELOW_TAXABLE';
const PERIOD = '2026-11';
const person = (userId: string, extra: Partial<User> = {}): User => ({
  userId, name: userId, email: `${userId}@sowaka.test`, org: ORG, lifecycleStatus: 'active',
  role: 'employee', joiningDate: new Date('2025-01-01T00:00:00Z'), managerUserId: 'hr', ...extra,
} as User);
const rupee = (paise: number) => Math.round(paise / 100) * 100;
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+05:30`);

(async () => {
  await connectDb();
  const db = getDb();
  if (!/_scratch$/.test(db.databaseName)) throw new Error(`refusing to run against ${db.databaseName}: set MONGODB_DB=payroll_daily_wage_scratch`);
  await db.dropDatabase();
  await connectDb();

  const now = new Date();
  await statutoryConfigs().insertMany(STATUTORY_SEED.map((c) => ({ ...structuredClone(c), createdAt: now, updatedAt: now, updatedByUserId: null })));
  await tdsConfigs().insertMany(TDS_SEED.map((c) => ({ ...c, createdAt: now, updatedAt: now })));
  await companies().insertOne({ id: ORG, name: 'Sowaka (scratch)' } as never);
  await users().insertMany([
    person('hr', { dashboardAccess: true, dashboardAdmin: true, employeeId: 'H1', managerUserId: undefined }),
    person('dina', { employeeId: 'G1' }),
    person('gopal', { employeeId: 'G2', joiningDate: new Date('2026-11-16T00:00:00Z') }),
    person('mohan', { employeeId: 'C1' }),
  ]);
  await shiftTemplates().insertOne({ org: ORG, name: 'General', active: true, isDefault: true, assignedUserIds: [], createdAt: now, updatedAt: now, policy: structuredClone(DEFAULT_ORG_SHIFT_POLICY) } as never);
  await holidays().insertOne({ org: ORG, state: '*', date: new Date('2026-11-09T00:00:00Z'), name: 'Festival', type: 'Public', createdAt: now.getTime() } as never);
  await payHeads().insertMany(ZOHO_CATALOG.map((h) => ({ ...h, org: ORG })));
  // The plants' kind of template (Purshotam's Standard): earnings only, the balance the rest, nothing else inside CTC.
  await salaryTemplates().insertMany([
    { ...ZOHO_TEMPLATES[CODE], org: ORG },
    { ...ZOHO_TEMPLATES[CODE], org: ORG, code: 'PLANT', name: 'Plant', components: [
      { payHeadCode: 'BASIC', calculation: { mode: 'percentage', percent: 85, base: 'ctc' } },
      { payHeadCode: 'HRA', calculation: { mode: 'percentage', percent: 15, base: 'basic' } },
      { payHeadCode: 'FIXED_ALLOWANCE', calculation: { mode: 'flat_amount' } },
    ] },
  ]);
  // Every working day paid by the calendar: loss of pay here is what HR types.
  await paidDaysTemplates().insertOne({ org: ORG, code: 'DEFAULT', name: 'All days', allDaysPaid: true, deductionRules: [], monthlyPaidLeaveDays: 0, isDefault: true, createdAt: now, updatedAt: now } as never);
  await salaryStructures().insertMany(['dina', 'gopal', 'mohan'].map((userId) => ({
    org: ORG, userId, salaryTemplateCode: userId === 'mohan' ? CODE : 'PLANT', annualCtcPaise: userId === 'mohan' ? 6_00_000_00 : 820_00 * 26 * 12, status: 'active' as const, createdAt: now, updatedAt: now,
  })));
  // Dina worked Sunday the 15th in full, punched in only on the 22nd, and punched on the 29th that HR marked absent.
  // A punch on a working day (the 10th) is not an extra day: it is one of her working days.
  await attendanceRecords().insertMany([
    { userId: 'dina', employeeId: 'G1', org: ORG, sourceKey: 'check-1', workDate: '2026-11-15', punchIn: at('2026-11-15', '09:00'), punchOut: at('2026-11-15', '18:00') },
    { userId: 'dina', employeeId: 'G1', org: ORG, sourceKey: 'check-2', workDate: '2026-11-22', punchIn: at('2026-11-22', '09:00') },
    { userId: 'dina', employeeId: 'G1', org: ORG, sourceKey: 'check-3', workDate: '2026-11-29', punchIn: at('2026-11-29', '09:00'), punchOut: at('2026-11-29', '18:00') },
    { userId: 'dina', employeeId: 'G1', org: ORG, sourceKey: 'check-4', workDate: '2026-11-10', punchIn: at('2026-11-10', '09:00'), punchOut: at('2026-11-10', '18:00') },
    // Gopal worked the holiday on the 9th, before he joined: not paid.
    { employeeId: 'G2', org: ORG, sourceKey: 'check-5', workDate: '2026-11-09', punchIn: at('2026-11-09', '09:00'), punchOut: at('2026-11-09', '18:00') },
  ] as never[]);
  await attendanceOverrides().insertOne({ org: ORG, userId: 'dina', workDate: '2026-11-29', status: 'absent', createdAt: now } as never);

  console.log('HR sets a day rate on the salary');
  const saved = await upsertSalaryStructure('hr', 'dina', { dailyRatePaise: 820_00 });
  ok('saved and shown', saved.structure.dailyRatePaise === 820_00, saved.structure);
  ok('a save that says nothing of it keeps it', (await upsertSalaryStructure('hr', 'dina', { bonusCategory: 'Skilled' })).structure.dailyRatePaise === 820_00);
  ok('0 makes it monthly again', (await upsertSalaryStructure('hr', 'dina', { dailyRatePaise: 0 })).structure.dailyRatePaise === undefined);
  let refused = '';
  try { await upsertSalaryStructure('hr', 'dina', { dailyRatePaise: 820.5 }); } catch (error) { refused = (error as Error).message; }
  ok('part of a paisa is refused', /daily wage/i.test(refused), refused);
  await upsertSalaryStructure('hr', 'dina', { dailyRatePaise: 820_00 });
  await upsertSalaryStructure('hr', 'gopal', { dailyRatePaise: 565_00 });

  console.log('week offs and holidays worked');
  const dina = (await users().findOne({ userId: 'dina' }))!;
  ok('Dina: the 15th in full, the 22nd half, the 29th HR marked absent = 1.5', (await offDaysWorked(dina, '2026-11-01', '2026-11-30')) === 1.5, await offDaysWorked(dina, '2026-11-01', '2026-11-30'));

  console.log('the run pays by the day');
  await createRun('hr', { period: PERIOD, lopDays: { dina: 2, mohan: 1 } });
  const payslips = await payslipRows().find({ org: ORG, period: PERIOD }).toArray();
  const slipOf = (userId: string) => payslips.find((s) => s.userId === userId)!;
  const full = (userId: string) => slipOf(userId).earnings.reduce((t, e) => t + e.fullPaise, 0);
  const paid = (userId: string) => slipOf(userId).earnings.reduce((t, e) => t + e.paidPaise, 0);
  const near = (a: number, b: number) => Math.abs(a - b) <= 300; // each earning rounds to the rupee

  const d = slipOf('dina');
  ok('Dina: 24 working days + 1.5 worked off = 25.5, at ₹820', d.inputs.workingDays === 25.5 && d.inputs.dailyRatePaise === 820_00 && d.inputs.offDaysWorked === 1.5, d.inputs);
  ok('Dina: the month is ₹820 × 25.5', near(full('dina'), 820_00 * 25.5), full('dina'));
  ok('Dina: 2 days lost leaves ₹820 × 23.5', near(paid('dina'), 820_00 * 23.5), paid('dina'));

  const g = slipOf('gopal');
  ok('Gopal, joined the 16th: 24 working days, the 11 before it not paid, the holiday before joining not counted', g.inputs.workingDays === 24 && g.inputs.notEmployedDays === 11 && g.inputs.offDaysWorked === undefined, g.inputs);
  ok('Gopal: paid ₹565 × 13', near(paid('gopal'), 565_00 * 13), paid('gopal'));

  const m = slipOf('mohan');
  ok('Mohan, monthly: the period\'s 30 days, no day rate', m.inputs.workingDays === 30 && m.inputs.dailyRatePaise === undefined && m.inputs.onWorkingDays === undefined, m.inputs);
  ok('Mohan: 1 day lost is 29 of 30', paid('mohan') === m.earnings.reduce((t, e) => t + rupee((e.fullPaise * 29) / 30), 0), { paid: paid('mohan'), full: full('mohan') });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
