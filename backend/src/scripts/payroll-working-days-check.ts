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
  attendanceOverrides, companies, connectDb, getDb, holidays, overtimeRequests, paidDaysTemplates, payHeads, payslips as payslipRows, salaryStructures,
  salaryTemplates, shiftTemplates, statutoryConfigs, tdsConfigs, users,
} from '../config/db';
import type { User } from '../models/user.model';
import { DEFAULT_ORG_SHIFT_POLICY } from '../models/shift.model';
import { createRun } from '../services/payrollRun.service';
import { listPaidDaysTemplates, updatePaidDaysTemplate } from '../services/paidDaysTemplate.service';
import { workingDaysOf } from '../services/payroll-inputs.service';
import { offDayCounts } from '../services/deduction.service';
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

  // ── sandwich leave (30 Dec 2026): a week off or holiday between two absences counts as a day of the month ──
  console.log('sandwich leave: the off days between two absences');
  const st = (days: Record<string, string>) => new Map(Object.entries(days));
  const facts = (status: Record<string, string>, off: string[], marked: string[] = []) => offDayCounts(st(status), off, marked, '2026-11-01', '2026-11-30');
  ok('Saturday and Monday absent: the Sunday counts', facts({ '2026-11-14': 'absent', '2026-11-16': 'absent' }, ['2026-11-15']).sandwichDays === 1);
  ok('only the Monday absent: it does not', facts({ '2026-11-14': 'present', '2026-11-16': 'absent' }, ['2026-11-15']).sandwichDays === 0);
  ok('a Sunday and a holiday together, absent either side: both count', facts({ '2026-11-07': 'absent', '2026-11-10': 'absent' }, ['2026-11-08', '2026-11-09']).sandwichDays === 2);
  ok('leave without pay either side counts too', facts({ '2026-11-14': 'unpaid_leave', '2026-11-16': 'absent' }, ['2026-11-15']).sandwichDays === 1);
  ok('paid leave either side does not', facts({ '2026-11-14': 'on_leave', '2026-11-16': 'absent' }, ['2026-11-15']).sandwichDays === 0);
  ok('the month\'s first Sunday is not counted (the day before it is not known)', facts({ '2026-11-02': 'absent' }, ['2026-11-01']).sandwichDays === 0);
  const markedSunday = facts({ '2026-11-14': 'absent', '2026-11-15': 'absent', '2026-11-16': 'absent' }, [], ['2026-11-15']);
  ok('a Sunday the register marked absent is still an off day: counted once, and known as marked', markedSunday.sandwichDays === 1 && markedSunday.sandwichMarkedAbsent === 1 && markedSunday.absentOnOff === 1, markedSunday);
  const workedSunday = facts({ '2026-11-14': 'absent', '2026-11-15': 'present', '2026-11-16': 'absent' }, []);
  ok('a Sunday worked is not an off day', workedSunday.sandwichDays === 0 && workedSunday.absentOnOff === 0, workedSunday);

  console.log('sandwich leave on a run, from the marks of the month');
  await payslipRows().deleteMany({ org: ORG });
  await getDb().collection('payroll_runs').deleteMany({ org: ORG });
  const SAND = ['gita', 'hari', 'indu', 'jai', 'kavi', 'lata', 'mira', 'nila', 'omar'];
  await users().insertMany(SAND.map((userId, i) => person(userId, { employeeId: `S${i + 1}` })));
  const tpl = (code: string, extra: Record<string, unknown>) => ({ org: ORG, code, name: code, allDaysPaid: false, deductionRules: [], monthlyPaidLeaveDays: 0, isDefault: false, createdAt: now, updatedAt: now, ...extra });
  await paidDaysTemplates().insertMany([
    tpl('SAND_FIXED', { fixedMonthDays: 24, sandwichLeave: true }),
    tpl('SAND_WORKING', { payOnWorkingDays: true, sandwichLeave: true }),
    tpl('SAND_MONTH', { sandwichLeave: true }),
    tpl('PLAIN_WORKING', { payOnWorkingDays: true }),
  ] as never[]);
  // A Basic typed for the person (a fixed amount of their own), as a company loaded from its salary sheet has.
  await salaryTemplates().insertOne({ ...ZOHO_TEMPLATES[CODE], code: 'FLAT', name: 'Flat', components: [{ payHeadCode: 'BASIC', calculation: { mode: 'flat_amount' } }, { payHeadCode: 'FIXED_ALLOWANCE', calculation: { mode: 'flat_amount' } }], org: ORG } as never);
  const on: Record<string, string> = { nila: 'SAND_FIXED', omar: 'SAND_FIXED', gita: 'SAND_FIXED', hari: 'SAND_FIXED', indu: 'SAND_FIXED', jai: 'SAND_WORKING', kavi: 'SAND_MONTH', lata: 'SAND_MONTH', mira: 'PLAIN_WORKING' };
  const flat = new Set(['nila', 'omar']);
  await salaryStructures().insertMany(SAND.map((userId) => ({ org: ORG, userId, salaryTemplateCode: flat.has(userId) ? 'FLAT' : CODE, annualCtcPaise: 6_00_000_00, ...(flat.has(userId) ? { componentValues: { BASIC: 50_000_00 } } : {}), status: 'active' as const, paidDaysTemplateCode: on[userId], createdAt: now, updatedAt: now })));
  // The register's marks: present every working day (Sundays and the 9th are off), then each person's own days.
  const OFF = new Set([1, 8, 9, 15, 22, 29]);
  const own: Record<string, Record<number, 'absent' | 'present'>> = {
    gita: { 14: 'absent', 15: 'absent', 16: 'absent' },   // Saturday, the Sunday marked A, Monday
    hari: { 7: 'absent', 10: 'absent' },                  // either side of the Sunday and the holiday
    indu: { 15: 'absent', 16: 'absent' },                 // the Sunday marked A and Monday only: no sandwich
    jai: { 14: 'absent', 16: 'absent' },
    kavi: { 14: 'absent', 16: 'absent' },
    lata: { 14: 'absent', 15: 'absent', 16: 'absent' },
    mira: { 14: 'absent', 15: 'absent', 16: 'absent' },
    nila: { 14: 'absent', 16: 'absent' },                 // her Basic is a typed ₹50,000
    omar: {},
  };
  const marks = SAND.flatMap((userId) => Array.from({ length: 30 }, (_, i) => i + 1).flatMap((d) => {
    const status = own[userId][d] ?? (OFF.has(d) ? null : 'present');
    return status ? [{ org: ORG, userId, workDate: `2026-11-${String(d).padStart(2, '0')}`, status, source: 'register', setByUserId: 'hr', setAt: now }] : [];
  }));
  await attendanceOverrides().insertMany(marks as never[]);
  await createRun('hr', { period: PERIOD, lopDays: { ravi: 1, mohan: 1, amit: 1 } });
  const slips2 = await payslipRows().find({ org: ORG, period: PERIOD }).toArray();
  const of2 = (userId: string) => slips2.find((x) => x.userId === userId)!;
  const paid2 = (userId: string) => of2(userId).earnings.reduce((t, e) => t + e.paidPaise, 0);
  const close = (x: number, y: number) => Math.abs(x - y) <= 100 * of2('gita').earnings.length;

  const g = of2('gita').inputs;
  ok('fixed 24 days, Saturday and Monday absent: a day is the salary ÷ 25', g.fixedMonthDays === 25 && g.sandwichDays === 1 && g.workingDays === 24, g);
  ok('…2 days lost (the A on the Sunday is not a third), 22 days at salary ÷ 25', g.lopDays === 2 && close(paid2('gita'), (gross * 22) / 25), { lop: g.lopDays, paid: paid2('gita'), expected: (gross * 22) / 25 });
  const h = of2('hari').inputs;
  ok('fixed 24 days, absent either side of a Sunday and a holiday: salary ÷ 26, 22 days', h.fixedMonthDays === 26 && h.sandwichDays === 2 && h.lopDays === 2 && close(paid2('hari'), (gross * 22) / 26), { h, paid: paid2('hari') });
  const n = of2('indu').inputs;
  ok('fixed 24 days, Sunday marked A and Monday absent: no sandwich, 23 days at salary ÷ 24', n.fixedMonthDays === 24 && n.sandwichDays === undefined && n.lopDays === 1 && close(paid2('indu'), (gross * 23) / 24), { n, paid: paid2('indu') });
  const j = of2('jai').inputs;
  ok('on working days: the Sunday joins the month and is lost (22 of 25)', j.workingDays === 25 && j.lopDays === 3 && j.sandwichDays === 1 && close(paid2('jai'), (gross * 22) / 25), { j, paid: paid2('jai') });
  ok('…with a line of its own', (j.attendanceDeductions ?? []).some((l) => l.label === 'Sandwich leave' && l.days === 1), j.attendanceDeductions);
  const k = of2('kavi').inputs;
  ok('on the whole month: the Sunday is lost like an absence (27 of 30)', k.workingDays === 30 && k.lopDays === 3 && close(paid2('kavi'), (gross * 27) / 30), { k, paid: paid2('kavi') });
  const l = of2('lata').inputs;
  ok('…and once only when the register already marked it absent', l.lopDays === 3 && close(paid2('lata'), (gross * 27) / 30), { l, paid: paid2('lata') });
  const mi = of2('mira').inputs;
  ok('no sandwich leave on the template: 24 working days, the A on the Sunday not lost (22 of 24)', mi.workingDays === 24 && mi.lopDays === 2 && mi.sandwichDays === undefined && close(paid2('mira'), (gross * 22) / 24), { mi, paid: paid2('mira') });
  ok('a Basic typed for the person scales too: 22 days at ₹50,000 ÷ 25 = ₹44,000', of2('nila').inputs.fixedMonthDays === 25 && Math.abs(paid2('nila') - 44_000_00) <= 200, { inputs: of2('nila').inputs, paid: paid2('nila') });
  ok('…and a full month of the fixed days pays it as typed', of2('omar').inputs.lopDays === 0 && paid2('omar') === 50_000_00, { paid: paid2('omar') });
  ok('the people of the first run are paid as before', of2('ravi').inputs.workingDays === 24 && of2('amit').inputs.fixedMonthDays === 20 && of2('mohan').inputs.workingDays === 30);

  console.log('HR sets sandwich leave on a template');
  const sv = (await listPaidDaysTemplates('hr')).find((t) => t.code === 'PLAIN_WORKING')!;
  const ss = { name: sv.name, description: sv.description, allDaysPaid: sv.allDaysPaid, deductionRules: sv.deductionRules, monthlyPaidLeaveDays: sv.monthlyPaidLeaveDays };
  ok('off until set', sv.sandwichLeave === false);
  ok('saved on', (await updatePaidDaysTemplate('hr', 'PLAIN_WORKING', { ...ss, sandwichLeave: true })).sandwichLeave === true);
  ok('a save that leaves it out keeps it', (await updatePaidDaysTemplate('hr', 'PLAIN_WORKING', ss)).sandwichLeave === true);
  ok('saved off clears it', (await updatePaidDaysTemplate('hr', 'PLAIN_WORKING', { ...ss, sandwichLeave: false })).sandwichLeave === false);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
