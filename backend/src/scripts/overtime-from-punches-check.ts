/**
 * Overtime counted from punches (27 Dec 2026, Purshotam: "if their punch in punch out gap is more than their shift
 * timings they will get the overtime, say 12 hours shift I did 15, I get three hours"): an overtime template can
 * record overtime from punches instead of requests. Each day's time between punch-in and punch-out beyond the
 * shift's length is paid by the paid days template's overtime rule; requests are not offered and not counted.
 * The hourly rule can also take the month's days where the pay is on working days.
 *
 * A week off or holiday worked (29 Dec 2026, Purshotam: "present on a Sunday or a holiday: it should go into
 * comp-off or into OT by itself"): the template can count such a day in full. A template that pays overtime pays
 * the whole time between the punches; a comp-off template gives a comp-off day for it (half a day for less than
 * half the shift), with no request, and pays its people no overtime.
 *
 * November 2026: 30 days, Sundays off and one holiday on the 24th (24 working days). Shift 07:00–19:00 IST (12 hours). Invented people in the
 * `sowaka` org. Scratch database only (payroll uses transactions: a replica set):
 *   npm run overtime-from-punches:check
 */
import {
  companies, connectDb, getDb, holidays, overtimeRequests, overtimeTemplates, paidDaysTemplates, payHeads, payslips as payslipRows, salaryStructures,
  salaryTemplates, shiftTemplates, statutoryConfigs, tdsConfigs, attendanceRecords, users,
} from '../config/db';
import type { User } from '../models/user.model';
import { DEFAULT_ORG_SHIFT_POLICY } from '../models/shift.model';
import { createRun } from '../services/payrollRun.service';
import { offDaysWorkedFromPunches, overtimeHoursFromPunches } from '../services/attendance-report.service';
import { getMyLeaveBalance, leaveBalancesFor } from '../services/leave.service';
import { createOvertimeRequest } from '../services/overtime.service';
import { listOvertimeTemplates, overtimeTemplateFor, updateOvertimeTemplate, withOvertimeRules } from '../services/overtimeTemplate.service';
import { listPaidDaysTemplates } from '../services/paidDaysTemplate.service';
import { shiftPolicyFor } from '../services/shift.service';
import { runAsRequestUser } from '../services/request-user';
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
/** A punch pair on `day`, as IST clock times ("07:00"); `outNextDay` for a pair that ends after midnight. */
const punches = (userId: string, day: string, inAt: string, outAt: string, outNextDay = false) => {
  const at = (d: string, hhmm: string) => new Date(new Date(`${d}T${hhmm}:00.000Z`).getTime() - 330 * 60_000);
  const next = new Date(new Date(`${day}T00:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10);
  return { userId, employeeId: userId.toUpperCase(), workDate: day, punchIn: at(day, inAt), punchOut: at(outNextDay ? next : day, outAt), source: 'device' };
};

(async () => {
  await connectDb();
  const db = getDb();
  if (!/_scratch$/.test(db.databaseName)) throw new Error(`refusing to run against ${db.databaseName}: set MONGODB_DB=overtime_from_punches_scratch`);
  await db.dropDatabase();
  await connectDb();

  const now = new Date();
  await statutoryConfigs().insertMany(STATUTORY_SEED.map((c) => ({ ...structuredClone(c), createdAt: now, updatedAt: now, updatedByUserId: null })));
  await tdsConfigs().insertMany(TDS_SEED.map((c) => ({ ...c, createdAt: now, updatedAt: now })));
  await companies().insertOne({ id: ORG, name: 'Sowaka (scratch)' } as never);
  await users().insertMany([
    person('hr', { dashboardAccess: true, dashboardAdmin: true, employeeId: 'H1', managerUserId: undefined }),
    person('ravi', { employeeId: 'RAVI', location: 'Plant' }),
    person('sita', { employeeId: 'SITA', location: 'Plant' }),
    person('mohan', { employeeId: 'MOHAN', location: 'Office' }),
    // A week off or holiday worked counts in full: Gita's is paid, Kamal's is a comp-off day.
    person('gita', { employeeId: 'GITA', location: 'Plant', overtimeTemplateCode: 'PLANTS_FULL' }),
    person('kamal', { employeeId: 'KAMAL', location: 'Plant', overtimeTemplateCode: 'PLANTS_COMPOFF' }),
  ]);
  await holidays().insertOne({ org: ORG, name: 'A holiday', date: new Date('2026-11-24T00:00:00Z'), state: '*', updatedAt: now } as never);
  const policy = { ...structuredClone(DEFAULT_ORG_SHIFT_POLICY), startTime: '07:00', endTime: '19:00' };
  await shiftTemplates().insertOne({ org: ORG, name: 'Plant 7 to 7', active: true, isDefault: true, assignedUserIds: [], createdAt: now, updatedAt: now, policy } as never);
  await payHeads().insertMany(ZOHO_CATALOG.map((h) => ({ ...h, org: ORG })));
  await salaryTemplates().insertOne({ ...ZOHO_TEMPLATES[CODE], org: ORG });
  const overtime = { mode: 'hourly_multiple', base: 'gross', multiplier: 1, hoursPerDay: 12, days: 'month' };
  await paidDaysTemplates().insertMany([
    { org: ORG, code: 'DEFAULT', name: 'Plants', allDaysPaid: true, deductionRules: [], monthlyPaidLeaveDays: 0, overtimePay: overtime, isDefault: true, createdAt: now, updatedAt: now },
    // Pay on working days (24 in November), the hourly rate still on the month's 30.
    { org: ORG, code: 'WORKING', name: 'Working days', allDaysPaid: true, deductionRules: [], monthlyPaidLeaveDays: 0, payOnWorkingDays: true, overtimePay: overtime, isDefault: false, createdAt: now, updatedAt: now },
  ] as never[]);
  await salaryStructures().insertMany(['ravi', 'sita', 'mohan', 'gita', 'kamal'].map((userId) => ({
    org: ORG, userId, salaryTemplateCode: CODE, annualCtcPaise: 4_32_000_00, status: 'active' as const,
    ...(userId === 'sita' ? { paidDaysTemplateCode: 'WORKING' } : {}), createdAt: now, updatedAt: now,
  })));
  await overtimeTemplates().insertMany([
    { org: ORG, code: 'DEFAULT', name: 'Office', eligible: true, backdateDays: 30, approver: { kind: 'hr' }, compensation: 'pay', isDefault: true, createdAt: now, updatedAt: now },
    { org: ORG, code: 'PLANTS', name: 'Plants', eligible: true, backdateDays: 30, approver: { kind: 'hr' }, compensation: 'pay', locations: ['Plant'], isDefault: false, createdAt: now, updatedAt: now },
    { org: ORG, code: 'PLANTS_FULL', name: 'Plants: Sundays paid', eligible: true, backdateDays: 30, approver: { kind: 'hr' }, compensation: 'pay', recording: 'punches', isDefault: false, createdAt: now, updatedAt: now },
    { org: ORG, code: 'PLANTS_COMPOFF', name: 'Plants: Sundays as comp-off', eligible: true, backdateDays: 30, approver: { kind: 'hr' }, compensation: 'comp_off', recording: 'punches', isDefault: false, createdAt: now, updatedAt: now },
  ] as never[]);
  await attendanceRecords().insertMany([
    punches('ravi', '2026-11-03', '07:00', '22:00'), // 15 h on a 12-hour shift: 3 h
    punches('ravi', '2026-11-04', '06:55', '19:00'), // 12 h 05: 5 minutes
    punches('ravi', '2026-11-05', '07:00', '18:00'), // 11 h: nothing (short days are not negative overtime)
    { ...punches('ravi', '2026-11-06', '19:00', '07:00'), punchIn: punches('ravi', '2026-11-06', '07:00', '19:00').punchOut, punchOut: punches('ravi', '2026-11-06', '07:00', '19:00').punchIn }, // filed the wrong way round: 12 h, nothing
    punches('ravi', '2026-11-08', '07:00', '21:00'), // a Sunday worked 14 h: 2 h, the same rule
    { ...punches('ravi', '2026-11-09', '07:00', '20:00'), dayType: 'leave' }, // a correction approved as leave: nothing
    punches('ravi', '2026-11-10', '07:00', '07:00'), // one tap filed twice: no punch-out, nothing
    punches('sita', '2026-11-03', '07:00', '22:00'), // 3 h
    punches('mohan', '2026-11-03', '07:00', '23:00'), // 4 h, but Mohan marks overtime in the app
    punches('gita', '2026-11-03', '07:00', '22:00'), // a working day: 3 h past the shift
    punches('gita', '2026-11-15', '07:00', '19:00'), // a Sunday worked 12 h: all 12 h
    punches('gita', '2026-11-24', '07:00', '17:00'), // the holiday worked 10 h: all 10 h
    punches('kamal', '2026-11-03', '07:00', '22:00'), // a working day, 3 h past the shift: nothing (comp-off only)
    punches('kamal', '2026-11-15', '07:00', '19:00'), // a Sunday worked in full: one comp-off day
    punches('kamal', '2026-11-22', '07:00', '11:00'), // a Sunday worked 4 h of a 12-hour shift: half a day
    punches('kamal', '2026-11-24', '07:00', '19:00'), // the holiday worked: one comp-off day
  ] as never[]);
  // An approved paid request each: Mohan's is paid (his template takes requests), Ravi's is not (his counts punches).
  for (const userId of ['ravi', 'mohan']) {
    const start = new Date('2026-11-12T13:30:00Z');
    await overtimeRequests().insertOne({
      userId, managerUserId: 'hr', workDate: new Date('2026-11-12T00:00:00Z'), startTime: start, endTime: new Date(start.getTime() + 2 * 3_600_000),
      hours: 2, duration: 'half_day', status: 'approved', compensation: { kind: 'pay' }, createdAt: now, updatedAt: now,
    } as never);
  }

  console.log('HR sets the Plants overtime template to count from punches');
  const asHr = <T>(fn: () => Promise<T>) => runAsRequestUser({ userId: 'hr', org: ORG }, fn);
  const plants = async () => (await asHr(() => listOvertimeTemplates('hr'))).find((t) => t.code === 'PLANTS')!;
  const before = await plants();
  ok('marked from the app until set', before.recording === 'request', before);
  const body = { name: before.name, description: before.description, eligible: true, backdateDays: before.backdateDays, approver: { kind: 'hr' }, compensation: before.compensation };
  let refused: number | undefined;
  try { await asHr(() => updateOvertimeTemplate('hr', 'PLANTS', { ...body, recording: 'clock' })); } catch (e) { refused = (e as { statusCode?: number }).statusCode; }
  ok('an unknown way is refused', refused === 400, refused);
  ok('saved: auto from punches', (await asHr(() => updateOvertimeTemplate('hr', 'PLANTS', { ...body, recording: 'punches' }))).recording === 'punches');
  ok('a save that leaves it out keeps it', (await asHr(() => updateOvertimeTemplate('hr', 'PLANTS', body))).recording === 'punches');
  const ravi = (await users().findOne({ userId: 'ravi' }))!;
  ok('the app is told Ravi has no overtime form', withOvertimeRules(await shiftPolicyFor('ravi'), await overtimeTemplateFor(ravi)).overtimeEligible === false);
  let status: number | undefined;
  try {
    await createOvertimeRequest('ravi', { workDate: '2026-11-20', startTime: '2026-11-20T13:30:00.000Z', endTime: '2026-11-20T15:30:00.000Z', duration: 'half_day', compensation: { kind: 'pay' } });
  } catch (e) { status = (e as { statusCode?: number }).statusCode; }
  ok('…and a request from him is refused', status === 403, status);
  const mohan = (await users().findOne({ userId: 'mohan' }))!;
  ok('Mohan (Office) still marks it in the app', withOvertimeRules(await shiftPolicyFor('mohan'), await overtimeTemplateFor(mohan)).overtimeEligible === true);

  console.log('hours from punches');
  ok('Ravi: 3 h + 5 min + a Sunday\'s 2 h = 5.08 h', (await overtimeHoursFromPunches(ORG, 'ravi', '2026-11-01', '2026-11-30')) === 5.08, await overtimeHoursFromPunches(ORG, 'ravi', '2026-11-01', '2026-11-30'));
  ok('only the days asked for: 3 to 3 November, 3 h', (await overtimeHoursFromPunches(ORG, 'ravi', '2026-11-03', '2026-11-03')) === 3);
  ok('someone not in the company: 0', (await overtimeHoursFromPunches(ORG, 'nobody', '2026-11-01', '2026-11-30')) === 0);

  console.log('a week off or holiday worked, counted in full');
  const full = async (code: string) => (await asHr(() => listOvertimeTemplates('hr'))).find((t) => t.code === code)!;
  const gitaT = await full('PLANTS_FULL');
  ok('time past the shift until set', gitaT.offDayWork === 'past_shift', gitaT.offDayWork);
  const fullBody = { name: gitaT.name, description: gitaT.description, eligible: true, backdateDays: gitaT.backdateDays, approver: { kind: 'hr' }, compensation: 'pay', recording: 'punches' };
  let odd: number | undefined;
  try { await asHr(() => updateOvertimeTemplate('hr', 'PLANTS_FULL', { ...fullBody, offDayWork: 'double' })); } catch (e) { odd = (e as { statusCode?: number }).statusCode; }
  ok('an unknown choice is refused', odd === 400, odd);
  ok('Gita before it is set: 3 h, a Sunday and a holiday of 12 h or less give nothing', (await overtimeHoursFromPunches(ORG, 'gita', '2026-11-01', '2026-11-30')) === 3);
  ok('saved: the whole day', (await asHr(() => updateOvertimeTemplate('hr', 'PLANTS_FULL', { ...fullBody, offDayWork: 'whole_day' }))).offDayWork === 'whole_day');
  ok('a save that leaves it out keeps it', (await asHr(() => updateOvertimeTemplate('hr', 'PLANTS_FULL', fullBody))).offDayWork === 'whole_day');
  const kamalT = await full('PLANTS_COMPOFF');
  await asHr(() => updateOvertimeTemplate('hr', 'PLANTS_COMPOFF', { ...fullBody, name: kamalT.name, compensation: 'comp_off', offDayWork: 'whole_day' }));
  ok('Gita: 3 h + the Sunday\'s 12 h + the holiday\'s 10 h = 25 h', (await overtimeHoursFromPunches(ORG, 'gita', '2026-11-01', '2026-11-30', { offDaysInFull: true })) === 25, await overtimeHoursFromPunches(ORG, 'gita', '2026-11-01', '2026-11-30', { offDaysInFull: true }));
  const worked = await offDaysWorkedFromPunches(ORG, 'kamal', '2026-11-01', '2026-11-30');
  ok('Kamal worked two Sundays and the holiday', worked.map((d) => d.date).join() === '2026-11-15,2026-11-22,2026-11-24', worked);
  const year = 2026;
  const asOf = new Date('2026-12-15T00:00:00Z');
  const kamalBalance = await getMyLeaveBalance('kamal', year, asOf);
  ok('Kamal: 1 + ½ + 1 = 2.5 comp-off days, no request', kamalBalance.comp_off.total === 2.5 && kamalBalance.comp_off.remaining === 2.5, kamalBalance.comp_off);
  const everyone = await leaveBalancesFor(await users().find({ org: ORG, userId: { $in: ['kamal', 'gita', 'ravi'] } }).toArray() as User[], year, asOf);
  ok('…the same on the company-wide read', everyone.balances.get('kamal')?.comp_off.total === 2.5, everyone.balances.get('kamal')?.comp_off);
  ok('Gita (paid) and Ravi (time past the shift) earn no comp-off from punches', everyone.balances.get('gita')?.comp_off.total === 0 && everyone.balances.get('ravi')?.comp_off.total === 0, [everyone.balances.get('gita')?.comp_off, everyone.balances.get('ravi')?.comp_off]);

  console.log('HR sets the hourly rate\'s days');
  const working = (await listPaidDaysTemplates('hr')).find((t) => t.code === 'WORKING')!;
  ok('the month\'s days are kept on the rule', working.overtimePay?.days === 'month', working.overtimePay);

  console.log('the run pays it');
  await createRun('hr', { period: PERIOD });
  const slips = await payslipRows().find({ org: ORG, period: PERIOD }).toArray();
  const slipOf = (userId: string) => slips.find((s) => s.userId === userId)!;
  const grossOf = (userId: string) => slipOf(userId).earnings.reduce((t, e) => t + e.fullPaise, 0);
  const near = (a: number, b: number) => Math.abs(a - b) <= 1;
  const r = slipOf('ravi').inputs;
  ok('Ravi: 5.08 h from punches, not his 2 h request', r.approvedOtHours === 5.08, r);
  ok('Ravi: paid at gross ÷ (30 × 12) an hour', near(r.overtimePaise, Math.round((grossOf('ravi') / (30 * 12)) * 5.08)), { got: r.overtimePaise, expected: Math.round((grossOf('ravi') / (30 * 12)) * 5.08) });
  const s = slipOf('sita').inputs;
  ok('Sita, paid on 24 working days (25 less the holiday): the hourly rate still on the month\'s 30', s.workingDays === 24 && near(s.overtimePaise, Math.round((grossOf('sita') / (30 * 12)) * 3)), { inputs: s, expected: Math.round((grossOf('sita') / (30 * 12)) * 3) });
  const m = slipOf('mohan').inputs;
  ok('Mohan: his 2 h request, not his punches', m.approvedOtHours === 2, m);
  const g = slipOf('gita').inputs;
  ok('Gita: 25 h, the Sunday and the holiday in full', g.approvedOtHours === 25 && near(g.overtimePaise, Math.round((grossOf('gita') / (30 * 12)) * 25)), g);
  const k = slipOf('kamal').inputs;
  ok('Kamal: no overtime is paid, his days are comp-off', k.approvedOtHours === 0 && k.overtimePaise === 0, k);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
