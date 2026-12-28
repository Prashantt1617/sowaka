/**
 * One shift template for every plant (27 Dec 2026, Purshotam): a template can carry more working
 * windows than its main one, and a day is graded on the window starting nearest its punch-in, so a
 * day shift (07:00–19:00) and a night shift (19:00–07:00) share a template; windows naming locations
 * (Plant 04's 08:00–20:00 and 20:00–08:00) are for people there only. And leave by days present:
 * a type can earn each month by the step its days present reach, for some locations only
 * (Plant 06: under 10 → 0, 10 to 21 → 1, 22 or more → 1.5), everyone else at the monthly rate.
 *
 * Invented people in the `sowaka` org. Scratch database only:
 *   npm run plant-shifts:check
 */
import { attendanceOverrides, attendanceRecords, companies, connectDb, getDb, shiftTemplates, users } from '../config/db';
import type { User } from '../models/user.model';
import { DEFAULT_ORG_SHIFT_POLICY, creditedByPresence, daysForPresence, type LeaveTypeRule } from '../models/shift.model';
import { shiftFor } from '../services/attendance.service';
import { reportDaysOfPerson } from '../services/attendance-report.service';
import { getMyLeaveBalance } from '../services/leave.service';
import { createShift, listShifts } from '../services/shift.service';

let passed = 0;
let failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`); }
}

const ORG = 'sowaka';
const ist = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00.000+05:30`);
const person = (userId: string, extra: Partial<User> = {}): User => ({
  userId, name: userId, email: `${userId}@sowaka.test`, org: ORG, lifecycleStatus: 'active',
  role: 'employee', joiningDate: new Date('2025-01-01T00:00:00Z'), managerUserId: 'hr', ...extra,
} as User);

(async () => {
  await connectDb();
  const db = getDb();
  if (!/_scratch$/.test(db.databaseName)) throw new Error(`refusing to run against ${db.databaseName}: set MONGODB_DB=plant_shifts_scratch`);
  await db.dropDatabase();
  await connectDb();
  const now = new Date();
  await companies().insertOne({ id: ORG, name: 'Sowaka (scratch)', features: { leaveCreditRules: true } } as never);
  await users().insertMany([
    person('hr', { dashboardAccess: true, dashboardAdmin: true, employeeId: 'H1', managerUserId: undefined }),
    person('day1', { employeeId: 'P1', location: 'Plant 01' }),
    person('night1', { employeeId: 'P2', location: 'Plant 01' }),
    person('p4', { employeeId: 'P4', location: 'Plant 04' }),
    person('p6a', { employeeId: 'S1', location: 'Plant 06' }),
    person('p6b', { employeeId: 'S2', location: 'Plant 06' }),
    person('p6c', { employeeId: 'S3', location: 'Plant 06' }),
  ]);
  await shiftTemplates().insertOne({ org: ORG, name: 'General', active: true, isDefault: true, assignedUserIds: [], createdAt: now, updatedAt: now, policy: structuredClone(DEFAULT_ORG_SHIFT_POLICY) } as never);

  console.log('The window a day is graded on');
  const policy = { startTime: '07:00', endTime: '19:00', moreShifts: [
    { startTime: '19:00', endTime: '07:00' },
    { startTime: '08:00', endTime: '20:00', locations: ['Plant 04'] },
    { startTime: '20:00', endTime: '08:00', locations: ['Plant 04'] },
  ] };
  const pick = (hhmm: string, loc?: string) => { const p = shiftFor(policy, ist('2026-12-01', hhmm), loc); return `${p.startTime}-${p.endTime}`; };
  ok('06:52 at Plant 01: the day shift', pick('06:52', 'Plant 01') === '07:00-19:00');
  ok('07:40 at Plant 01: still the day shift (late)', pick('07:40', 'Plant 01') === '07:00-19:00');
  ok('18:55 at Plant 01: the night shift', pick('18:55', 'Plant 01') === '19:00-07:00');
  ok('00:30 at Plant 01: the night shift (nearest round the clock)', pick('00:30', 'Plant 01') === '19:00-07:00');
  ok('07:40 at Plant 04: its own 08:00 day shift, never 07:00', pick('07:40', 'Plant 04') === '08:00-20:00');
  ok('19:20 at Plant 04: its 20:00 night shift', pick('19:20', 'Plant 04') === '20:00-08:00');
  ok('no punch at Plant 04: its first own window', `${shiftFor(policy, null, 'Plant 04').startTime}` === '08:00');
  ok('one window: the policy itself', shiftFor({ startTime: '09:00', endTime: '18:00' }, ist('2026-12-01', '21:00'), 'HQ').startTime === '09:00');

  console.log('Leave steps by days present');
  const tiers = { locations: ['Plant 06'], tiers: [{ fromDays: 0, days: 0 }, { fromDays: 10, days: 1 }, { fromDays: 22, days: 1.5 }] };
  ok('9 days → 0', daysForPresence(tiers, 9) === 0);
  ok('10 days → 1', daysForPresence(tiers, 10) === 1);
  ok('21.5 days → 1', daysForPresence(tiers, 21.5) === 1);
  ok('22 days → 1.5', daysForPresence(tiers, 22) === 1.5);
  const rule = { key: 'leave', perMonth: 1.5, resetOn: 'calendar_year', byDaysPresent: tiers } as LeaveTypeRule;
  const present: Record<string, number> = { '2027-01': 25, '2027-02': 12, '2027-03': 4 };
  const y0 = new Date('2027-01-01T00:00:00Z'); const y1 = new Date('2027-12-31T00:00:00Z');
  ok('mid-March: January 1.5 + February 1 (March still running)', creditedByPresence(rule, y0, y1, new Date('2027-03-15T00:00:00Z'), null, (m) => present[m] ?? 0) === 2.5);
  ok('on 31 March, March counts too (4 days → 0)', creditedByPresence(rule, y0, y1, new Date('2027-03-31T00:00:00Z'), null, (m) => present[m] ?? 0) === 2.5);

  console.log('HR saves one plant template');
  const saved = await createShift('hr', {
    name: 'Plants', punchFormat: 'Biometric', policy: {
      startTime: '07:00', endTime: '19:00', weeklyOff: { 1: [], 2: [], 3: [], 4: [], 5: [] }, lateGraceMinutes: 15,
      moreShifts: policy.moreShifts,
      leave: { ...structuredClone(DEFAULT_ORG_SHIFT_POLICY.leave), types: [{ key: 'leave', name: 'Leave', perMonth: 1.5, resetOn: 'calendar_year', carryForwardDays: 0, encashment: 'none', encashLimitDays: 0, advanceDays: 30, allowBackdated: true, backdatedDays: 3, byDaysPresent: { locations: ['Plant 06'], tiers: [{ fromDays: 22, days: 1.5 }, { fromDays: 10, days: 1 }] } }] },
    },
  } as never);
  ok('three more timings kept', saved.policy.moreShifts?.length === 3, saved.policy.moreShifts);
  const kept = saved.policy.leave.types[0].byDaysPresent;
  ok('steps sorted, a 0 step added at the bottom', JSON.stringify(kept?.tiers) === JSON.stringify(tiers.tiers), kept);
  ok('only for Plant 06', JSON.stringify(kept?.locations) === '["Plant 06"]');
  let refused = '';
  try { await createShift('hr', { name: 'Bad', policy: { moreShifts: [{ startTime: '25:00', endTime: '07:00' }] } } as never); } catch (e) { refused = (e as Error).message; }
  ok('a timing that is not a time is refused', refused !== '', refused);
  await shiftTemplates().updateOne({ _id: new (await import('mongodb')).ObjectId(saved.id) }, { $set: { assignedUserIds: ['day1', 'night1', 'p4', 'p6a', 'p6b', 'p6c'] } });
  ok('the list shows it', (await listShifts('hr') as unknown as { name: string }[]).some((s) => s.name === 'Plants'));

  console.log('Days graded on the window worked');
  await attendanceRecords().insertMany([
    { employeeId: 'P1', userId: 'day1', workDate: '2026-12-01', punchIn: ist('2026-12-01', '07:05'), punchOut: ist('2026-12-01', '19:02') },
    { employeeId: 'P1', userId: 'day1', workDate: '2026-12-02', punchIn: ist('2026-12-02', '07:40'), punchOut: ist('2026-12-02', '19:00') },
    { employeeId: 'P2', userId: 'night1', workDate: '2026-12-01', punchIn: ist('2026-12-01', '19:04'), punchOut: ist('2026-12-02', '07:01') },
    { employeeId: 'P2', userId: 'night1', workDate: '2026-12-02', punchIn: ist('2026-12-02', '19:50'), punchOut: ist('2026-12-03', '07:00') },
    { employeeId: 'P4', userId: 'p4', workDate: '2026-12-01', punchIn: ist('2026-12-01', '07:58'), punchOut: ist('2026-12-01', '20:01') },
    { employeeId: 'P4', userId: 'p4', workDate: '2026-12-02', punchIn: ist('2026-12-02', '19:55'), punchOut: ist('2026-12-03', '08:00') },
  ] as never[]);
  const days = async (userId: string) => (await reportDaysOfPerson(ORG, userId, '2026-12-01', '2026-12-02'))?.days ?? [];
  const [d1, n1, f4] = [await days('day1'), await days('night1'), await days('p4')];
  ok('day shift on time: present, not late', d1[0]?.[2] === 'present' && d1[0]?.[3] === 0, d1[0]);
  ok('day shift in at 07:40: late by 25 past the grace', d1[1]?.[3] === 25, d1[1]);
  ok('night shift 19:04–07:01: present, not late, not early', n1[0]?.[2] === 'present' && n1[0]?.[3] === 0 && n1[0]?.[8] === 0, n1[0]);
  ok('night shift in at 19:50: late by 35', n1[1]?.[3] === 35, n1[1]);
  ok('Plant 04 in at 07:58: on time for its 08:00 start', f4[0]?.[2] === 'present' && f4[0]?.[3] === 0, f4[0]);
  ok('Plant 04 night 19:55–08:00: present, not late', f4[1]?.[2] === 'present' && f4[1]?.[3] === 0, f4[1]);

  console.log('Plant 06 leave by days present, everyone else 1.5 a month');
  // November 2026: p6a present 25 days, p6b 15, p6c 6 (and 2 half days).
  const marks: object[] = [];
  const mark = (userId: string, n: number, status = 'present', from = 1) => { for (let d = from; d < from + n; d += 1) marks.push({ org: ORG, userId, workDate: `2026-11-${String(d).padStart(2, '0')}`, status, setByUserId: 'hr', setAt: now, source: 'register' }); };
  mark('p6a', 25); mark('p6b', 15); mark('p6c', 6); mark('p6c', 2, 'half_day', 10);
  mark('day1', 3);
  await attendanceOverrides().insertMany(marks as never[]);
  const leaveOf = async (userId: string, asOf: string) => {
    const b = await getMyLeaveBalance(userId, 2026, new Date(`${asOf}T00:00:00Z`)) as unknown as { types: { key: string; total?: number; accrued?: number; available?: number }[] };
    return b.types.find((t) => t.key === 'leave');
  };
  const a = await leaveOf('p6a', '2026-12-10');
  const b = await leaveOf('p6b', '2026-12-10');
  const c = await leaveOf('p6c', '2026-12-10');
  const d = await leaveOf('day1', '2026-12-10');
  console.log('   (balance row)', JSON.stringify(a));
  const total = (t?: { total?: number; accrued?: number }) => t?.total ?? t?.accrued;
  ok('Plant 06, 25 days present in November: 1.5 (December still running; Jan–Oct had none)', total(a) === 1.5, a);
  ok('Plant 06, 15 days present: 1', total(b) === 1, b);
  ok('Plant 06, 7 days present (6 + two halves): 0', total(c) === 0, c);
  ok('Plant 01: 1.5 a month, Jan–Dec = 18, whatever the days present', total(d) === 18, d);

  console.log(`\n${passed} passed, ${failed} failed`);
  await db.dropDatabase();
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
