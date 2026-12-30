/**
 * HR marking earlier days (`companies.features.correctPastDays`, Maxima 30 Dec 2026). Off: only the
 * current month or pay period, or a month whose payroll run is still open. On: HR may mark any day up
 * to today; a day a submitted run paid, a day to come in a later month and a day before joining stay
 * closed, and a manager on the dashboard keeps the open period. On a scratch DB:
 *   MONGODB_DB=hr_past_days_scratch npx tsx src/scripts/hr-past-days-check.ts
 */
import { attendanceOverrides, companies, connectDb, getDb, payrollRuns, users } from '../config/db';
import type { User } from '../models/user.model';
import { clearAttendanceOverride, markableDates, markRefusals, markRules, setAttendanceOverride, setMarkRemoved } from '../services/attendance-override.service';

let passed = 0; let failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`); }
}
const person = (userId: string, org: string, extra: Partial<User> = {}): User => ({
  userId, name: userId[0].toUpperCase() + userId.slice(1), email: `${userId}@x.test`, org, lifecycleStatus: 'active',
  role: 'employee', joiningDate: new Date('2024-01-01T00:00:00Z'), ...extra,
} as User);
const err = async (f: () => Promise<unknown>) => { try { await f(); return ''; } catch (e) { return (e as Error).message; } };

(async () => {
  await connectDb();
  const db = getDb();
  if (!/scratch/.test(db.databaseName)) throw new Error(`refusing to run against ${db.databaseName}`);
  await db.dropDatabase();
  await connectDb();
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const monthsBack = (n: number, day = '10') => {
    const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - n);
    return `${d.toISOString().slice(0, 7)}-${day}`;
  };
  const old = monthsBack(4), paid = monthsBack(2), ahead = monthsBack(-1);
  const now = new Date();
  await companies().insertMany([
    { id: 'open', name: 'Open', features: { correctPastDays: true, managerDashboard: true }, createdAt: now, updatedAt: now },
    { id: 'shut', name: 'Shut', features: { managerDashboard: true }, createdAt: now, updatedAt: now },
  ] as never);
  await users().insertMany([
    person('hr', 'open', { dashboardAccess: true, dashboardAdmin: true }),
    person('lead', 'open'),
    person('asha', 'open', { managerUserId: 'lead' } as Partial<User>),
    person('newbie', 'open', { joiningDate: new Date(`${monthsBack(1, '01')}T00:00:00Z`) }),
    person('hr2', 'shut', { dashboardAccess: true, dashboardAdmin: true }),
    person('bina', 'shut'),
  ]);
  // A submitted run pays the month two back, in both companies.
  await payrollRuns().insertMany(['open', 'shut'].map((org) => ({ org, period: paid.slice(0, 7), status: 'approved', createdAt: now, updatedAt: now })) as never);

  console.log('switch off');
  ok('an earlier month with no open run is refused', /Only the current month/.test(await err(() => setAttendanceOverride('hr2', 'bina', old, { status: 'present' }))));
  ok('this month is marked as before', (await err(() => setAttendanceOverride('hr2', 'bina', today, { status: 'present' }))) === '');
  ok('the calendar opens no day of that earlier month', (await markableDates('hr2', 'bina', [old])).size === 0);
  ok('Suwi is told the same', (await markRules('shut', [old], 'hr2')).pastDays === false && (await markRefusals('shut', [old], 'hr2')).has(old));

  console.log('switch on');
  ok('HR marks a day four months back', (await err(() => setAttendanceOverride('hr', 'asha', old, { status: 'half_day', note: 'from the register' }))) === ''
    && (await attendanceOverrides().findOne({ userId: 'asha', workDate: old }))?.status === 'half_day');
  ok('a late mark of that day can be taken off', (await err(() => setMarkRemoved('hr', 'asha', old, { mark: 'late' }))) === '');
  ok('and the day mark removed again', (await clearAttendanceOverride('hr', 'asha', old)).removed === true);
  ok('the calendar opens that day', (await markableDates('hr', 'asha', [old, today])).size === 2);
  ok('Suwi is told the day is open, as an earlier day', (await markRules('open', [old], 'hr')).pastDays === true && !(await markRefusals('open', [old], 'hr')).has(old));
  ok('a day a submitted run paid stays closed', /is submitted/.test(await err(() => setAttendanceOverride('hr', 'asha', paid, { status: 'present' }))) && !(await markableDates('hr', 'asha', [paid])).has(paid));
  ok('a day of a later month stays closed', /Only the current month/.test(await err(() => setAttendanceOverride('hr', 'asha', ahead, { status: 'present' }))));
  ok('a day before joining stays closed', /joined on/.test(await err(() => setAttendanceOverride('hr', 'newbie', old, { status: 'present' }))) && !(await markableDates('hr', 'newbie', [old])).has(old));
  ok('nobody marks their own day', /your own/.test(await err(() => setAttendanceOverride('hr', 'hr', old, { status: 'present' }))));
  ok('a manager on the dashboard keeps the open period for their team', /Only the current month/.test(await err(() => setAttendanceOverride('lead', 'asha', old, { status: 'present' })))
    && (await markableDates('lead', 'asha', [old, today])).size === 1 && (await err(() => setAttendanceOverride('lead', 'asha', today, { status: 'present' }))) === '');

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
