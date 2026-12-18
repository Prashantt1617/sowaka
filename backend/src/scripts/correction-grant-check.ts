/**
 * A person's temporary correction window (User.correctionGrant): while it runs it
 * reaches further back than the shift, the app is told through the shift view, it
 * stops at its own date and when it ends, and nobody else gets it.
 *
 *   npm run correction-grant:check   (a throwaway mongod on 127.0.0.1:27133)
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

const main = async () => {
  const db = await import('../config/db');
  const att = await import('../services/attendance.service');
  const { shiftPolicyFor } = await import('../services/shift.service');
  await db.connectDb();
  const raw = db.getDb();
  if (!/scratch/.test(raw.databaseName)) throw new Error(`refusing to run against ${raw.databaseName}`);
  await Promise.all(['users', 'companies', 'attendance_records', 'attendance_regularizations', 'shift_templates', 'shift_assignments', 'shift_policies']
    .map((c) => raw.collection(c).deleteMany({})));

  await raw.collection('users').insertMany([
    { userId: 'a-1', employeeId: 'A1', org: 'alpha', name: 'A One', email: 'a1@ct.test', status: 'active', lifecycleStatus: 'active' },
    { userId: 'a-2', employeeId: 'A2', org: 'alpha', name: 'A Two', email: 'a2@ct.test', status: 'active', lifecycleStatus: 'active' },
  ]);
  const status = async (fn: () => Promise<unknown>) => {
    try { await fn(); return 200; } catch (e) { return (e as { statusCode?: number }).statusCode ?? -1; }
  };

  // Times are not part of a correction: sent with a day type, they are not kept.
  const d1 = weekdayBack(1);
  const plain = await att.requestRegularization('a-1', { workDate: d1, dayType: 'full_day', punchOut: new Date().toISOString() });
  ok('times sent with a day type are not kept', plain.requestedDayType === 'full_day' && !plain.requestedPunchIn && !plain.requestedPunchOut);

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

  await db.closeDb();
  console.log(failures ? `\n${failures} FAILED` : '\nall passed');
  process.exit(failures ? 1 : 0);
};

main().catch((error) => { console.error(error); process.exit(1); });
