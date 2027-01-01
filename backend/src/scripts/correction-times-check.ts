/**
 * Attendance corrections with the times worked (features.correctionTimes) and a
 * person's temporary correction window (User.correctionGrant):
 * times beside a day type only where the company switched it on, times that must
 * belong to the day, approval writes them and keeps the real punch for the other
 * side, and a running grant reaches further back than the shift (and the app is told).
 *
 *   npm run correction-times:check   (a throwaway mongod on 127.0.0.1:27133)
 */
export {};

let failures = 0;
const ok = (name: string, pass: boolean, detail = '') => {
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
  if (!pass) failures += 1;
};

const IST = 19_800_000;
const istDay = (d: Date) => new Date(d.getTime() + IST).toISOString().slice(0, 10);
/** A weekday at least `n` days back (office time), so no week-off gets in the way. */
const weekdayBack = (n: number) => {
  let d = new Date(Date.now() - n * 86_400_000);
  while ([0, 6].includes(new Date(`${istDay(d)}T00:00:00Z`).getUTCDay())) d = new Date(d.getTime() - 86_400_000);
  return istDay(d);
};
const at = (day: string, time: string, plusDays = 0) =>
  new Date(new Date(`${day}T${time}:00+05:30`).getTime() + plusDays * 86_400_000).toISOString();

const main = async () => {
  const db = await import('../config/db');
  const att = await import('../services/attendance.service');
  const { shiftPolicyFor } = await import('../services/shift.service');
  await db.connectDb();
  const raw = db.getDb();
  if (!/scratch/.test(raw.databaseName)) throw new Error(`refusing to run against ${raw.databaseName}`);
  await Promise.all(['users', 'companies', 'attendance_records', 'attendance_regularizations', 'shift_templates', 'shift_assignments', 'shift_policies']
    .map((c) => raw.collection(c).deleteMany({})));

  await raw.collection('companies').insertMany([
    { id: 'alpha', name: 'Alpha', features: { correctionTimes: true } },
    { id: 'beta', name: 'Beta' },
  ]);
  await raw.collection('users').insertMany([
    { userId: 'm-1', employeeId: 'A0', org: 'alpha', name: 'Manager', email: 'm@ct.test', status: 'active', lifecycleStatus: 'active' },
    { userId: 'a-1', employeeId: 'A1', org: 'alpha', name: 'A One', email: 'a1@ct.test', managerUserId: 'm-1', status: 'active', lifecycleStatus: 'active' },
    { userId: 'a-2', employeeId: 'A2', org: 'alpha', name: 'A Two', email: 'a2@ct.test', managerUserId: 'm-1', status: 'active', lifecycleStatus: 'active' },
    { userId: 'b-1', employeeId: 'B1', org: 'beta', name: 'B One', email: 'b1@ct.test', status: 'active', lifecycleStatus: 'active' },
  ]);

  const status = async (fn: () => Promise<unknown>) => {
    try { await fn(); return 200; } catch (e) { return (e as { statusCode?: number }).statusCode ?? -1; }
  };
  const d1 = weekdayBack(1);
  const d2 = weekdayBack(3);

  // A night that ran past midnight: in at 19:20, no punch out.
  await db.attendanceRecords().insertOne({
    employeeId: 'A1', userId: 'a-1', workDate: d1, punchIn: new Date(at(d1, '19:20')),
    source: 'manual', sourceKey: `manual|A1|${d1}`, importedAt: new Date(), updatedAt: new Date(),
  } as never);

  ok('times with a day type are refused where the switch is off',
    (await status(() => att.requestRegularization('b-1', { workDate: d1, dayType: 'full_day', punchOut: at(d1, '02:45', 1) }))) === 403);
  ok('an older client\'s times alone still go through where it is off',
    (await status(() => att.requestRegularization('b-1', { workDate: d2, punchIn: at(d2, '10:00'), punchOut: at(d2, '19:00') }))) === 200);
  ok('a punch-in on another day is refused',
    (await status(() => att.requestRegularization('a-1', { workDate: d1, dayType: 'full_day', punchIn: at(d1, '10:00', -1) }))) === 400);
  ok('a punch-out before the punch-in is refused',
    (await status(() => att.requestRegularization('a-1', { workDate: d1, dayType: 'full_day', punchIn: at(d1, '19:00'), punchOut: at(d1, '18:00') }))) === 400);
  ok('a punch-out two days on is refused',
    (await status(() => att.requestRegularization('a-1', { workDate: d1, dayType: 'full_day', punchOut: at(d1, '01:00', 2) }))) === 400);
  ok('a time in the future is refused',
    (await status(() => att.requestRegularization('a-1', { workDate: istDay(new Date()), dayType: 'full_day', punchOut: new Date(Date.now() + 3_600_000).toISOString() }))) !== 200);
  ok('a bad time is refused',
    (await status(() => att.requestRegularization('a-1', { workDate: d1, dayType: 'full_day', punchOut: 'soon' }))) === 400);

  const asked = await att.requestRegularization('a-1', { workDate: d1, dayType: 'full_day', punchOut: at(d1, '02:45', 1), note: 'worked late' });
  ok('the punch-out after midnight is taken with the day type', asked.requestedDayType === 'full_day' && asked.requestedPunchOut === at(d1, '02:45', 1) && !asked.requestedPunchIn, JSON.stringify(asked));
  await att.decideRegularization('m-1', String(asked.id), { decision: 'approved' });
  const day = await db.attendanceRecords().findOne({ employeeId: 'A1', workDate: d1 });
  ok('approved: the real punch-in stays, the punch-out is the one given',
    day?.punchIn?.toISOString() === at(d1, '19:20') && day?.punchOut?.toISOString() === at(d1, '02:45', 1) && day?.dayType === 'full_day',
    `${day?.punchIn?.toISOString()} ${day?.punchOut?.toISOString()} ${day?.dayType}`);

  const both = await att.requestRegularization('a-1', { workDate: d2, dayType: 'full_day', punchIn: at(d2, '10:05'), punchOut: at(d2, '19:10') });
  await att.decideRegularization('m-1', String(both.id), { decision: 'approved' });
  const day2 = await db.attendanceRecords().findOne({ employeeId: 'A1', workDate: d2 });
  ok('approved with both times on a day with no punches: both written',
    day2?.punchIn?.toISOString() === at(d2, '10:05') && day2?.punchOut?.toISOString() === at(d2, '19:10'));

  const plain = await att.requestRegularization('a-2', { workDate: d1, dayType: 'full_day' });
  await att.decideRegularization('m-1', String(plain.id), { decision: 'approved' });
  const day3 = await db.attendanceRecords().findOne({ employeeId: 'A2', workDate: d1 });
  ok('a day type alone still records the shift\'s hours', Boolean(day3?.punchIn && day3?.punchOut && day3?.dayType === 'full_day'));

  // The temporary window.
  const old = weekdayBack(12);
  const tooOld = await status(() => att.requestRegularization('a-2', { workDate: old, dayType: 'full_day' }));
  ok('12 days back is outside a 7-day shift window', tooOld === 400);
  ok('the app is told the shift\'s 7 days', (await shiftPolicyFor('a-2')).correction.backdateDays === 7);
  const backTo = weekdayBack(20);
  const today = istDay(new Date());
  await raw.collection('users').updateOne({ userId: 'a-2' }, { $set: { correctionGrant: { backTo, until: today } } });
  const told = (await shiftPolicyFor('a-2')).correction.backdateDays;
  ok('while the grant runs the app is told it reaches back to its date', told >= 20 && told <= 23, String(told));
  ok('while the grant runs 12 days back goes through', (await status(() => att.requestRegularization('a-2', { workDate: old, dayType: 'full_day' }))) === 200);
  ok('before the grant\'s date is still refused', (await status(() => att.requestRegularization('a-2', { workDate: weekdayBack(30), dayType: 'full_day' }))) === 400);
  await raw.collection('users').updateOne({ userId: 'a-2' }, { $set: { correctionGrant: { backTo, until: weekdayBack(2) } } });
  ok('an ended grant is back to the shift\'s window', (await shiftPolicyFor('a-2')).correction.backdateDays === 7
    && (await status(() => att.requestRegularization('a-2', { workDate: weekdayBack(14), dayType: 'full_day' }))) === 400);
  ok('nobody else got the grant', (await shiftPolicyFor('a-1')).correction.backdateDays === 7);

  // A "punch in" after midnight on a day still open (app builds that go by the phone's date).
  const utc = (iso: string) => new Date(iso);
  const openDay = { punchIn: utc('2026-12-16T14:00:00.000Z') };
  ok('04:30 on a day punched in at 19:30 the evening before: the punch in is its punch out', att.closesOpenDay(openDay, utc('2026-12-16T23:00:00.000Z')));
  ok('before midnight a second punch in is still refused', !att.closesOpenDay(openDay, utc('2026-12-16T18:00:00.000Z')));
  ok('a day already punched out stays closed', !att.closesOpenDay({ ...openDay, punchOut: utc('2026-12-16T22:00:00.000Z') }, utc('2026-12-16T23:00:00.000Z')));
  ok('a day with no punch in takes the punch in', !att.closesOpenDay(null, utc('2026-12-16T23:00:00.000Z')));
  ok('a day the machine is still filling is left to the machine', !att.closesOpenDay({ ...openDay, machineOutPending: true }, utc('2026-12-16T23:00:00.000Z')));

  await db.closeDb();
  console.log(failures ? `\n${failures} FAILED` : '\nall passed');
  process.exit(failures ? 1 : 0);
};

main().catch((error) => { console.error(error); process.exit(1); });
