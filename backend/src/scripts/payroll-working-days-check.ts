/**
 * Pay on working days (24 Dec 2026, a plant that pays salary × days paid ÷ working days): a paid days template
 * can make the month each person's working days, their shift's week offs and their holidays left out. Loss of
 * pay, days before joining, overtime by the hour and the payslip's base days are all worked on them; everyone
 * else stays on the period's base days.
 *
 * November 2026: 30 days, Sundays the 1st, 8th, 15th, 22nd and 29th (the default shift's week offs) and a
 * holiday on the 9th, so 24 working days. Invented people in the `sowaka` org. Scratch database only:
 *   npm run payroll:working-days-check
 */
import {
  companies, connectDb, getDb, holidays, overtimeRequests, paidDaysTemplates, payHeads, payslips as payslipRows, salaryStructures,
  salaryTemplates, shiftTemplates, statutoryConfigs, tdsConfigs, users,
} from '../config/db';
import type { User } from '../models/user.model';
import { DEFAULT_ORG_SHIFT_POLICY } from '../models/shift.model';
import { createRun } from '../services/payrollRun.service';
import { listPaidDaysTemplates, updatePaidDaysTemplate } from '../services/paidDaysTemplate.service';
import { workingDaysOf } from '../services/payroll-inputs.service';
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

(async () => {
  await connectDb();
  const db = getDb();
  if (!/_scratch$/.test(db.databaseName)) throw new Error(`refusing to run against ${db.databaseName}: set MONGODB_DB=payroll_working_days_scratch`);
  await db.dropDatabase();
  await connectDb();

  const now = new Date();
  await statutoryConfigs().insertMany(STATUTORY_SEED.map((c) => ({ ...structuredClone(c), createdAt: now, updatedAt: now, updatedByUserId: null })));
  await tdsConfigs().insertMany(TDS_SEED.map((c) => ({ ...c, createdAt: now, updatedAt: now })));
  await companies().insertOne({ id: ORG, name: 'Sowaka (scratch)' } as never);
  await users().insertMany([
    person('hr', { dashboardAccess: true, dashboardAdmin: true, employeeId: 'H1', managerUserId: undefined }),
    person('ravi', { employeeId: 'W1' }),
    person('sita', { employeeId: 'W2', joiningDate: new Date('2026-11-16T00:00:00Z') }),
    person('mohan', { employeeId: 'C1' }),
    person('amit', { employeeId: 'G1' }),
  ]);
  await shiftTemplates().insertOne({ org: ORG, name: 'General', active: true, isDefault: true, assignedUserIds: [], createdAt: now, updatedAt: now, policy: structuredClone(DEFAULT_ORG_SHIFT_POLICY) } as never);
  await holidays().insertOne({ org: ORG, state: '*', date: new Date('2026-11-09T00:00:00Z'), name: 'Festival', type: 'Public', createdAt: now.getTime() } as never);
  await payHeads().insertMany(ZOHO_CATALOG.map((h) => ({ ...h, org: ORG })));
  await salaryTemplates().insertOne({ ...ZOHO_TEMPLATES[CODE], org: ORG });
  // Every day paid by the calendar: loss of pay here is what HR types, so the base is what is checked.
  await paidDaysTemplates().insertMany([
    { org: ORG, code: 'DEFAULT', name: 'All days', allDaysPaid: true, deductionRules: [], monthlyPaidLeaveDays: 0, isDefault: true, createdAt: now, updatedAt: now },
    { org: ORG, code: 'PLANT', name: 'Plant', allDaysPaid: true, deductionRules: [], monthlyPaidLeaveDays: 0, overtimePay: { mode: 'hourly_multiple', base: 'gross', multiplier: 1, hoursPerDay: 8 }, isDefault: false, createdAt: now, updatedAt: now },
    // Fixed days a month (Ghaziabad's sheet: salary ÷ 24 a day, every month). 20 here, so November's 24 working days pay 24 ÷ 20.
    { org: ORG, code: 'FIXED', name: 'Fixed', allDaysPaid: false, deductionRules: [], monthlyPaidLeaveDays: 0, overtimePay: { mode: 'hourly_multiple', base: 'gross', multiplier: 1, hoursPerDay: 8 }, isDefault: false, createdAt: now, updatedAt: now },
  ] as never[]);
  await salaryStructures().insertMany(['ravi', 'sita', 'mohan', 'amit'].map((userId) => ({
    org: ORG, userId, salaryTemplateCode: CODE, annualCtcPaise: 6_00_000_00, status: 'active' as const,
    ...(userId === 'mohan' ? {} : { paidDaysTemplateCode: userId === 'amit' ? 'FIXED' : 'PLANT' }), createdAt: now, updatedAt: now,
  })));
  const start = new Date('2026-11-10T13:30:00Z');
  await overtimeRequests().insertMany(['ravi', 'amit'].map((userId) => ({
    userId, managerUserId: 'hr', workDate: new Date('2026-11-10T00:00:00Z'), startTime: start, endTime: new Date(start.getTime() + 10 * 3_600_000),
    hours: 10, duration: 'full_day', status: 'approved', compensation: { kind: 'pay' }, createdAt: now, updatedAt: now,
  })) as never[]);

  console.log('HR sets pay on working days on the paid days template');
  const plant = async () => (await listPaidDaysTemplates('hr')).find((t) => t.code === 'PLANT')!;
  const view = await plant();
  ok('off until set', view.payOnWorkingDays === false, view);
  const settings = { name: view.name, description: view.description, allDaysPaid: view.allDaysPaid, deductionRules: view.deductionRules, monthlyPaidLeaveDays: view.monthlyPaidLeaveDays };
  ok('saved on', (await updatePaidDaysTemplate('hr', 'PLANT', { ...settings, payOnWorkingDays: true })).payOnWorkingDays === true);
  ok('a save that leaves it out (Suwi\'s card, an older page) keeps it', (await updatePaidDaysTemplate('hr', 'PLANT', settings)).payOnWorkingDays === true);
  ok('…and the overtime rule with it', (await plant()).overtimePay?.hoursPerDay === 8);
  ok('saved off clears it', (await updatePaidDaysTemplate('hr', 'PLANT', { ...settings, payOnWorkingDays: false })).payOnWorkingDays === false);
  await updatePaidDaysTemplate('hr', 'PLANT', { ...settings, payOnWorkingDays: true });

  console.log('HR sets fixed days a month');
  const fixed = async () => (await listPaidDaysTemplates('hr')).find((t) => t.code === 'FIXED')!;
  const fv = await fixed();
  ok('none until set', fv.fixedMonthDays === null, fv);
  const fs = { name: fv.name, description: fv.description, allDaysPaid: fv.allDaysPaid, deductionRules: fv.deductionRules, monthlyPaidLeaveDays: fv.monthlyPaidLeaveDays };
  let refused = '';
  try { await updatePaidDaysTemplate('hr', 'FIXED', { ...fs, fixedMonthDays: 32 }); } catch (e) { refused = (e as Error).message; }
  ok('32 is refused', /1 to 31/.test(refused), refused);
  try { refused = ''; await updatePaidDaysTemplate('hr', 'FIXED', { ...fs, fixedMonthDays: 2.5 }); } catch (e) { refused = (e as Error).message; }
  ok('2.5 is refused', /whole number/.test(refused), refused);
  ok('20 saved', (await updatePaidDaysTemplate('hr', 'FIXED', { ...fs, fixedMonthDays: 20 })).fixedMonthDays === 20);
  ok('a save that leaves it out keeps it', (await updatePaidDaysTemplate('hr', 'FIXED', fs)).fixedMonthDays === 20);
  ok('null clears it', (await updatePaidDaysTemplate('hr', 'FIXED', { ...fs, fixedMonthDays: null })).fixedMonthDays === null);
  await updatePaidDaysTemplate('hr', 'FIXED', { ...fs, fixedMonthDays: 20 });

  console.log('working days are the shift\'s and the holidays\'');
  const ravi = (await users().findOne({ userId: 'ravi' }))!;
  ok('November: 30 days less 5 Sundays and the 9th = 24', (await workingDaysOf(ravi, '2026-11-01', '2026-11-30')) === 24, await workingDaysOf(ravi, '2026-11-01', '2026-11-30'));
  ok('1 to 15 November: 11', (await workingDaysOf(ravi, '2026-11-01', '2026-11-15')) === 11);
  ok('an empty range: 0', (await workingDaysOf(ravi, '2026-11-02', '2026-11-01')) === 0);

  console.log('the run pays on them');
  await createRun('hr', { period: PERIOD, lopDays: { ravi: 1, mohan: 1, amit: 1 } });
  const payslips = await payslipRows().find({ org: ORG, period: PERIOD }).toArray();
  const slipOf = (userId: string) => payslips.find((s) => s.userId === userId)!;
  const paid = (userId: string) => slipOf(userId).earnings.reduce((t, e) => t + e.paidPaise, 0);
  const expect = (userId: string, payable: number, base: number) => slipOf(userId).earnings.reduce((t, e) => t + (payable === base ? e.fullPaise : rupee((e.fullPaise * payable) / base)), 0);
  const gross = slipOf('ravi').earnings.reduce((t, e) => t + e.fullPaise, 0);

  const r = slipOf('ravi');
  ok('Ravi: base 24 working days, marked as such', r.inputs.workingDays === 24 && r.inputs.onWorkingDays === true, r.inputs);
  ok('Ravi: 1 day lost is 23 of 24', paid('ravi') === expect('ravi', 23, 24), { paid: paid('ravi'), expected: expect('ravi', 23, 24) });
  ok('Ravi: 10 h of overtime at gross ÷ (24 × 8)', r.inputs.overtimePaise === Math.round((gross / (24 * 8)) * 10), { got: r.inputs.overtimePaise, expected: Math.round((gross / (24 * 8)) * 10) });

  const s = slipOf('sita');
  ok('Sita, joined the 16th: the 11 working days before it are not paid', s.inputs.workingDays === 24 && s.inputs.notEmployedDays === 11 && s.inputs.lopDays === 11, s.inputs);
  ok('Sita: paid 13 of 24', paid('sita') === expect('sita', 13, 24), { paid: paid('sita'), expected: expect('sita', 13, 24) });

  const m = slipOf('mohan');
  ok('Mohan, on the Default: the period\'s 30 days, not marked', m.inputs.workingDays === 30 && m.inputs.onWorkingDays === undefined, m.inputs);
  ok('Mohan: 1 day lost is 29 of 30', paid('mohan') === expect('mohan', 29, 30), { paid: paid('mohan'), expected: expect('mohan', 29, 30) });

  const a = slipOf('amit');
  const amitGross = a.earnings.reduce((t, e) => t + e.fullPaise, 0);
  const near = (x: number, y: number) => Math.abs(x - y) <= 100 * a.earnings.length;
  ok('Amit, fixed 20 days: base 24 working days, marked with the 20', a.inputs.workingDays === 24 && a.inputs.onWorkingDays === true && a.inputs.fixedMonthDays === 20, a.inputs);
  ok('Amit: the month is the salary × 24 ÷ 20', near(amitGross, (gross * 24) / 20), { amitGross, expected: (gross * 24) / 20 });
  ok('Amit: 1 day lost is 23 days at salary ÷ 20', near(paid('amit'), (gross * 23) / 20), { paid: paid('amit'), expected: (gross * 23) / 20 });
  ok('Amit: 10 h of overtime at gross ÷ (20 × 8)', Math.abs(a.inputs.overtimePaise - (gross / (20 * 8)) * 10) <= 200, { got: a.inputs.overtimePaise, expected: (gross / (20 * 8)) * 10 });
  ok('Ravi, on working days without fixed days: no fixed days on his slip', r.inputs.fixedMonthDays === undefined);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
