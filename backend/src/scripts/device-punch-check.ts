/**
 * Device punches (services/device-punch.service.ts): a key reaches only its own
 * company, a day is its first punch and the last punch of its 05:30 to 05:30
 * window (set only once the window has closed), an app punch on the same day is
 * kept and only widened, an app punch-in is never an exit, and sending the same
 * punches again changes nothing.
 *
 *   MONGODB_DB=device_punch_scratch npm run device-punch:check
 */
export {};

let failures = 0;
const ok = (name: string, pass: boolean, detail = '') => {
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
  if (!pass) failures += 1;
};

const main = async () => {
  const db = await import('../config/db');
  const { addDeviceKey, DevicePunchError, ingestDevicePunches, settleMachineDays, MAX_KEPT_PUNCHES } = await import('../services/device-punch.service');
  await db.connectDb();
  const raw = db.getDb();
  if (!/scratch/.test(raw.databaseName)) throw new Error(`refusing to run against ${raw.databaseName}`);
  await Promise.all(['users', 'attendance_records', 'attendance_device_keys'].map((c) => raw.collection(c).deleteMany({})));

  await raw.collection('users').insertMany([
    { userId: 'a-1', employeeId: 'P100001', org: 'alpha', name: 'A One', email: 'a1@device.test' },
    { userId: 'a-2', employeeId: 'P100002', org: 'alpha', name: 'A Two', email: 'a2@device.test' },
    // Another company's person: this key must never write their days.
    { userId: 'b-1', employeeId: 'B100001', org: 'beta', name: 'B One', email: 'b1@device.test' },
  ]);
  const { key } = await addDeviceKey({ org: 'alpha', label: 'Front desk PC', timezone: '+05:30' });
  const rec = (employeeId: string, workDate: string) => db.attendanceRecords().findOne({ employeeId, workDate });
  const refused = async (k: string, body: unknown) => {
    try { await ingestDevicePunches(k, body); return 0; } catch (e) { return e instanceof DevicePunchError ? e.statusCode : -1; }
  };

  ok('no key is refused', (await refused('', { punches: [] })) === 401);
  ok('a made-up key is refused', (await refused(`swk_dev_${'x'.repeat(43)}`, { punches: [] })) === 401);
  ok('a body without punches is refused', (await refused(key!, {})) === 400);
  ok('more than 1000 punches is refused', (await refused(key!, { punches: Array.from({ length: 1001 }, () => ({ id: 'P100001', at: '2026-12-01T09:00:00' })) })) === 400);

  const first = await ingestDevicePunches(`Bearer ${key}`, { punches: [
    { id: 'P100001', at: '2026-12-01T09:02:11' },
    { id: 'P100001', at: '2026-12-01T09:02:40' },
    { id: ' P100002 ', at: '2026-12-01 09:30:00.000' },
    { id: 'P100002', at: '2026-12-01T18:10:00' },
    { id: 'P100002', at: '2026-12-01T13:00:00' },
    { id: 'P999999', at: '2026-12-01T09:00:00' },
    { id: 'P100001', at: 'yesterday' },
    { id: '', at: '2026-12-01T09:00:00' },
    { id: 'P100001', at: '2999-01-01T09:00:00' },
  ] });
  ok('counts: received, matched, days, skipped', first.received === 9 && first.matched === 5 && first.days === 2 && first.changed === 2 && first.skipped === 3, JSON.stringify(first));
  ok('an ID that is nobody here is reported, not written', first.unknownIds.join() === 'P999999' && !(await rec('P999999', '2026-12-01')));

  const one = await rec('P100001', '2026-12-01');
  ok('two swipes a moment apart are one arrival, no exit', one?.punchIn?.toISOString() === '2026-12-01T03:32:11.000Z' && !one?.punchOut, `${one?.punchIn?.toISOString()} ${one?.punchOut?.toISOString()}`);
  ok('the day belongs to this company\'s person', one?.userId === 'a-1' && one?.source === 'sql_import' && one?.sourceKey === 'device|alpha|P100001|2026-12-01');
  const two = await rec('P100002', '2026-12-01');
  ok('first swipe in, last swipe out, whatever order they came in', two?.punchIn?.toISOString() === '2026-12-01T04:00:00.000Z' && two?.punchOut?.toISOString() === '2026-12-01T12:40:00.000Z');

  const again = await ingestDevicePunches(key!, { punches: [{ id: 'P100002', at: '2026-12-01T18:10:00' }, { id: 'P100002', at: '2026-12-01T09:30:00' }, { id: 'P100002', at: '2026-12-01T13:00:00' }] });
  ok('the same punches again change nothing', again.changed === 0 && (await db.attendanceRecords().countDocuments({})) === 2);

  const later = await ingestDevicePunches(key!, { punches: [{ id: 'P100001', at: '2026-12-01T18:45:00' }, { id: 'P100002', at: '2026-12-01T08:55:00' }] });
  ok('a later swipe becomes the exit; an earlier one moves the arrival', later.changed === 2
    && (await rec('P100001', '2026-12-01'))?.punchOut?.toISOString() === '2026-12-01T13:15:00.000Z'
    && (await rec('P100002', '2026-12-01'))?.punchIn?.toISOString() === '2026-12-01T03:25:00.000Z'
    && (await rec('P100002', '2026-12-01'))?.punchOut?.toISOString() === '2026-12-01T12:40:00.000Z');

  // An app punch on the day: its own fields stay, the times only widen.
  await db.attendanceRecords().insertOne({ employeeId: 'P100001', userId: 'a-1', workDate: '2026-12-02', punchIn: new Date('2026-12-02T09:10:00+05:30'), punchOut: new Date('2026-12-02T18:30:00+05:30'), dayType: 'wfh', source: 'manual', sourceKey: 'manual|P100001|2026-12-02', importedAt: new Date(), updatedAt: new Date() } as never);
  await ingestDevicePunches(key!, { punches: [{ id: 'P100001', at: '2026-12-02T09:00:00' }, { id: 'P100001', at: '2026-12-02T18:00:00' }] });
  const app = await rec('P100001', '2026-12-02');
  ok('an app punch day keeps its record; arrival moves earlier, the later exit stays', app?.source === 'manual' && app?.dayType === 'wfh' && app?.punchIn?.toISOString() === '2026-12-02T03:30:00.000Z' && app?.punchOut?.toISOString() === '2026-12-02T13:00:00.000Z'
    && (await db.attendanceRecords().countDocuments({ employeeId: 'P100001', workDate: '2026-12-02' })) === 1);

  // A night shift: in at 18:40, out at 03:25 the next morning, then in again that evening.
  await ingestDevicePunches(key!, { punches: [{ id: 'P100002', at: '2026-12-05T18:40:00' }, { id: 'P100002', at: '2026-12-06T03:25:00' }, { id: 'P100002', at: '2026-12-06T18:35:00' }] });
  const night = await rec('P100002', '2026-12-05');
  const nextNight = await rec('P100002', '2026-12-06');
  ok('an exit after midnight stays on the day the shift began', night?.punchIn?.toISOString() === '2026-12-05T13:10:00.000Z' && night?.punchOut?.toISOString() === '2026-12-05T21:55:00.000Z'
    && nextNight?.punchIn?.toISOString() === '2026-12-06T13:05:00.000Z' && !nextNight?.punchOut);

  // Another company's employee ID, sent with this company's key.
  const cross = await ingestDevicePunches(key!, { punches: [{ id: 'B100001', at: '2026-12-03T08:00:00' }, { id: 'P100001', at: '2026-12-03T08:00:00' }] });
  ok('another company\'s employee ID is unknown to this key and nothing is written for it', cross.unknownIds.join() === 'B100001' && cross.matched === 1 && !(await rec('B100001', '2026-12-03')) && (await rec('P100001', '2026-12-03'))?.userId === 'a-1');

  const kept = await db.attendanceDeviceKeys().findOne({ org: 'alpha' });
  ok('the key remembers its last call and newest punch, and holds no key text', Boolean(kept?.lastSeenAt) && kept?.lastPunchAt?.toISOString() === '2026-12-06T13:05:00.000Z' && !JSON.stringify(kept).includes(key!));

  // Every swipe of the day is kept, in order, each once.
  const keptSwipes = (await rec('P100002', '2026-12-01'))?.machinePunches?.map((at) => at.toISOString().slice(11, 16)).join();
  ok('the day keeps every swipe, in order', keptSwipes === '03:25,04:00,07:30,12:40', keptSwipes);

  // The window (05:30 to 05:30 in India) is still open: the person reads as in, whatever they swiped so far.
  const at = (ms: number) => new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 19);
  const dayStart = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
  const today = new Date(dayStart).toISOString().slice(0, 10);
  // Swipes of today that are not in the future: the window opened at dayStart; walk back from now.
  const nowMs = Math.floor(Date.now() / 1000) * 1000;
  const span = nowMs - dayStart;
  const open = span > 40 * 60_000;
  if (open) {
    const [s1, s2, s3] = [dayStart + 60_000, dayStart + Math.floor(span / 2 / 1000) * 1000, nowMs - 60_000];
    const live = await ingestDevicePunches(key!, { punches: [{ id: 'P100001', at: at(s1) }, { id: 'P100001', at: at(s2) }] });
    const mid = await rec('P100001', today);
    ok('while the window is open a swipe is not the punch out', live.changed === 1 && mid?.punchIn?.getTime() === s1 && !mid?.punchOut && mid?.machineOutPending === true && mid?.machinePunches?.length === 2,
      `${mid?.punchIn?.toISOString()} ${mid?.punchOut?.toISOString()} ${mid?.machineOutPending}`);
    ok('nothing settles before the window closes', (await settleMachineDays()) === 0 && !(await rec('P100001', today))?.punchOut);
    await ingestDevicePunches(key!, { punches: [{ id: 'P100001', at: at(s3) }] });
    ok('the same open day again changes nothing', (await ingestDevicePunches(key!, { punches: [{ id: 'P100001', at: at(s3) }, { id: 'P100001', at: at(s1) }] })).changed === 0);
    const settled = await settleMachineDays(new Date(dayStart + 86_400_000 + 60_000));
    const done = await rec('P100001', today);
    ok('when the window closes the last punch is the punch out', settled === 1 && done?.punchIn?.getTime() === s1 && done?.punchOut?.getTime() === s3 && done?.machineOutPending === undefined && done?.machinePunches?.length === 3,
      `${settled} ${done?.punchOut?.toISOString()}`);
    ok('a settled day is not settled twice', (await settleMachineDays(new Date(dayStart + 86_400_000 + 120_000))) === 0);

    // The app's punches on an open machine day: P100002 punched in on the app after swiping at the door.
    await db.attendanceRecords().insertOne({ employeeId: 'P100002', userId: 'a-2', workDate: today, punchIn: new Date(s2), source: 'manual', sourceKey: `manual|P100002|${today}`, importedAt: new Date(s2), updatedAt: new Date(s2) } as never);
    await ingestDevicePunches(key!, { punches: [{ id: 'P100002', at: at(s1) }] });
    const appIn = await rec('P100002', today);
    ok('an app punch-in after the door swipe is not an exit', appIn?.punchIn?.getTime() === s1 && !appIn?.punchOut && appIn?.source === 'manual');
    await settleMachineDays(new Date(dayStart + 86_400_000 + 60_000));
    ok('and stays no exit when the window closes on a single swipe', !(await rec('P100002', today))?.punchOut && (await rec('P100002', today))?.machineOutPending === undefined);
  } else {
    console.log('skip the open-window checks: the day began under 40 minutes ago');
  }

  // A closed day the app opened: the app's punch-in is the arrival only, its punch-out one more punch of the window.
  await db.attendanceRecords().insertMany([
    { employeeId: 'P100001', userId: 'a-1', workDate: '2026-12-08', punchIn: new Date('2026-12-08T10:47:00+05:30'), source: 'manual', sourceKey: 'manual|P100001|2026-12-08', importedAt: new Date('2026-12-08T10:47:00+05:30'), updatedAt: new Date() },
    { employeeId: 'P100002', userId: 'a-2', workDate: '2026-12-08', punchIn: new Date('2026-12-08T10:47:00+05:30'), punchOut: new Date('2026-12-08T20:15:00+05:30'), source: 'manual', sourceKey: 'manual|P100002|2026-12-08', importedAt: new Date('2026-12-08T10:47:00+05:30'), updatedAt: new Date() },
  ] as never);
  await ingestDevicePunches(key!, { punches: [{ id: 'P100001', at: '2026-12-08T10:38:00' }, { id: 'P100002', at: '2026-12-08T10:38:00' }, { id: 'P100002', at: '2026-12-08T14:50:00' }] });
  const door = await rec('P100001', '2026-12-08');
  const both = await rec('P100002', '2026-12-08');
  ok('closed day, one swipe before the app punch-in: arrival moves, no exit', door?.punchIn?.toISOString() === '2026-12-08T05:08:00.000Z' && !door?.punchOut && door?.machineOutPending === undefined);
  ok('closed day: the app punch-out stays when it is the last punch', both?.punchIn?.toISOString() === '2026-12-08T05:08:00.000Z' && both?.punchOut?.toISOString() === '2026-12-08T14:45:00.000Z');
  await ingestDevicePunches(key!, { punches: [{ id: 'P100001', at: '2026-12-08T14:50:00' }, { id: 'P100001', at: '2026-12-08T19:58:00' }, { id: 'P100001', at: '2026-12-08T13:10:00' }] });
  ok('closed day: of several swipes the last one is the punch out, not the second', (await rec('P100001', '2026-12-08'))?.punchOut?.toISOString() === '2026-12-08T14:28:00.000Z');

  // A day written before swipes were kept (first and last only): both times were swipes.
  await db.attendanceRecords().insertOne({ employeeId: 'P100001', userId: 'a-1', workDate: '2026-12-09', punchIn: new Date('2026-12-09T10:30:00+05:30'), punchOut: new Date('2026-12-09T14:55:00+05:30'), source: 'sql_import', sourceKey: 'device|alpha|P100001|2026-12-09', importedAt: new Date(), updatedAt: new Date() } as never);
  await ingestDevicePunches(key!, { punches: [{ id: 'P100001', at: '2026-12-09T09:45:00' }] });
  const old = await rec('P100001', '2026-12-09');
  ok('an older day keeps its two swipes when an earlier one arrives', old?.punchIn?.toISOString() === '2026-12-09T04:15:00.000Z' && old?.punchOut?.toISOString() === '2026-12-09T09:25:00.000Z' && old?.machinePunches?.length === 3);

  // Far more swipes than anyone makes: the record stays bounded and keeps both ends.
  const many = Array.from({ length: 300 }, (_, i) => ({ id: 'P100002', at: new Date(Date.parse('2026-12-10T06:00:00Z') + i * 180_000 + 5.5 * 3_600_000).toISOString().slice(0, 19) }));
  await ingestDevicePunches(key!, { punches: many });
  const crowd = await rec('P100002', '2026-12-10');
  ok('a day keeps a bounded number of swipes, both ends among them', crowd?.machinePunches?.length === MAX_KEPT_PUNCHES && crowd?.punchIn?.toISOString() === '2026-12-10T06:00:00.000Z' && crowd?.punchOut?.toISOString() === new Date(Date.parse('2026-12-10T06:00:00Z') + 299 * 180_000).toISOString());

  await db.attendanceDeviceKeys().updateOne({ org: 'alpha' }, { $set: { revokedAt: new Date() } });
  ok('a revoked key is refused', (await refused(key!, { punches: [] })) === 401);

  await db.closeDb();
  console.log(failures ? `\n${failures} FAILED` : '\nall ok');
  process.exitCode = failures ? 1 : 0;
};

main().catch((error) => { console.error(error); process.exit(1); });
