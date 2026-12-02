/**
 * Scratch-database check of hands-free punch (hands-free-punch.service.ts): the company switch
 * and the person's consent, mocked and outside readings, the punch-in on reaching an office, a
 * leaving noted and cancelled by coming back, the punch-out settled at the time they left (at the
 * shift's end for a leaving during the shift), a manual punch-out clearing a noted leaving, the
 * face-check nudge (once a day), leave and non-geotag shifts left alone, and HR's card. It drops
 * and recreates its own database, and refuses any other. Run with
 * MONGODB_DB=hands_free_scratch NOTIFY_ORGS=sowaka,other EMAIL_ORGS=nobody-scratch AWS_S3_BUCKET= npm run hands-free:check
 */
import { attendanceRecords, companies, connectDb, getDb, leaves, notifications, offices, shiftPolicies, users } from '../config/db';
import { recordPunch } from '../services/attendance.service';
import {
  EXIT_GRACE_MINUTES, handleHandsFreeEvent, handsFreeOverviewForAdmin, setHandsFreeConsent, setHandsFreeForAdmin, settleHandsFreePunchOuts, shiftEndOn,
} from '../services/hands-free-punch.service';

let failed = 0;
function check(name: string, ok: boolean, got?: unknown) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `  → ${JSON.stringify(got)}`}`);
  if (!ok) failed += 1;
}

const ORG = 'sowaka';
const OFFICE = { latitude: 28.4595, longitude: 77.0266 };
const INSIDE = { latitude: 28.4596, longitude: 77.0267, accuracy: 12 };
const OUTSIDE = { latitude: 28.4700, longitude: 77.0400, accuracy: 12 };
const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const person = (userId: string, extra: Record<string, unknown> = {}) => ({
  userId, name: userId, email: `${userId}@sowaka.test`, org: ORG, lifecycleStatus: 'active', employeeId: `E-${userId}`, ...extra,
});
const event = (userId: string, name: string, reading: Record<string, unknown> = INSIDE) => handleHandsFreeEvent(userId, { event: name, ...reading });
const today = () => new Date().toISOString().slice(0, 10);
const recordOf = (userId: string) => attendanceRecords().findOne({ employeeId: `E-${userId}`, workDate: today() });

(async () => {
  await connectDb();
  const db = getDb();
  if (db.databaseName !== 'hands_free_scratch') throw new Error(`refusing to run against ${db.databaseName}`);
  await db.dropDatabase();
  await connectDb();

  // A shift around now on the offices' clock, so the run works at any hour.
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
  const nowMinutes = (Number(parts.find((p) => p.type === 'hour')?.value) % 24) * 60 + Number(parts.find((p) => p.type === 'minute')?.value);
  const start = Math.max(0, nowMinutes - 20);
  const end = Math.min(24 * 60 - 1, start + 300);
  await companies().insertMany([{ id: ORG, name: 'Sowaka' }, { id: 'other', name: 'Other' }] as never[]);
  await shiftPolicies().insertMany([
    { org: ORG, startTime: hhmm(start), endTime: hhmm(end), weeklyOff: {}, correction: { punchFormat: 'Geotag (powered by Sowaka)' } },
    { org: 'other', startTime: hhmm(start), endTime: hhmm(end), weeklyOff: {}, correction: { punchFormat: 'In-app punch in' } },
  ] as never[]);
  await offices().insertOne({ id: 'off-1', org: ORG, name: 'HQ', ...OFFICE, radiusMeters: 200, active: true, createdAt: new Date(), updatedAt: new Date() } as never);
  await users().insertMany([
    person('hr', { dashboardAccess: true, dashboardAdmin: true }),
    person('asha'), person('bala'), person('chetan'), person('dev'),
    person('omar', { org: 'other' }),
  ] as never[]);

  // --- the switches
  check('off for the company: nothing', (await event('asha', 'enter')).reason === 'off_for_company');
  const card = await setHandsFreeForAdmin('hr', { enabled: true });
  check('HR turns it on', card.enabled === true && card.people.on === 0, card);
  check('not turned on by the person: nothing', (await event('asha', 'enter')).reason === 'off_for_person');
  for (const id of ['asha', 'bala', 'chetan', 'dev']) await setHandsFreeConsent(id, { on: true, permission: id === 'dev' ? 'while_using' : 'always' });
  const counted = await handsFreeOverviewForAdmin('hr');
  check('HR sees who has it on', counted.people.on === 4 && counted.people.always === 3 && counted.people.whileUsing === 1, counted.people);

  // --- reaching the office
  check('a mocked reading is never used', (await event('asha', 'enter', { ...INSIDE, mocked: true })).reason === 'mocked');
  check('no reading: nothing', (await handleHandsFreeEvent('asha', { event: 'enter' })).reason === 'no_reading');
  check('outside the office: nothing', (await event('asha', 'enter', OUTSIDE)).reason === 'outside');
  const inResult = await event('asha', 'enter');
  check('reaching the office punches in', inResult.action === 'punched_in' && inResult.office === 'HQ', inResult);
  const asha = await recordOf('asha');
  check('the punch is marked hands-free', asha?.punchInVia === 'hands_free' && Boolean(asha?.punchIn), asha);
  await new Promise((resolve) => setTimeout(resolve, 2000)); // the notification goes out after the punch answers
  const told = await notifications().findOne({ userId: 'asha', scenario: 'punch_in_hands_free' });
  check('they are told, with the office', Boolean(told?.body?.includes('HQ')), told);
  check('a second enter changes nothing', (await event('asha', 'enter')).reason === 'already_in');
  check('the app opened at the office: nothing more', (await event('asha', 'open')).reason === 'already_in');

  // --- leaving and coming back
  check('an exit with a reading still inside is drift', (await event('asha', 'exit')).reason === 'still_inside');
  check('leaving is noted, not punched', (await event('asha', 'exit', OUTSIDE)).action === 'leaving');
  const noted = await recordOf('asha');
  check('the leaving time is kept', Boolean(noted?.leftOfficeAt) && !noted?.punchOut, noted);
  check('coming back cancels it', (await event('asha', 'open')).action === 'back');
  check('the note is gone', !(await recordOf('asha'))?.leftOfficeAt);

  // --- the punch-out
  await event('asha', 'exit', OUTSIDE);
  const leftAt = (await recordOf('asha'))!.leftOfficeAt!;
  const shiftEnd = shiftEndOn(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()), hhmm(start), hhmm(end))!;
  check('a leaving during the shift waits for its end', (await settleHandsFreePunchOuts(new Date(leftAt.getTime() + (EXIT_GRACE_MINUTES + 5) * 60_000))) === 0 || shiftEnd <= new Date(leftAt.getTime() + (EXIT_GRACE_MINUTES + 5) * 60_000));
  check('at the shift\'s end it is settled', (await settleHandsFreePunchOuts(new Date(shiftEnd.getTime() + 60_000))) === 1);
  const out = await recordOf('asha');
  check('punched out at the time they left', out?.punchOut?.getTime() === leftAt.getTime() && out?.punchOutVia === 'hands_free' && !out?.leftOfficeAt, out);
  check('a day already out: an enter does nothing', (await event('asha', 'enter')).reason === 'already_out');

  // --- a leaving after the shift's end waits only the grace
  await event('bala', 'enter');
  await attendanceRecords().updateOne({ employeeId: 'E-bala', workDate: today() }, { $set: { leftOfficeAt: new Date(shiftEnd.getTime() + 10 * 60_000) } });
  check('after the end: not before the grace', (await settleHandsFreePunchOuts(new Date(shiftEnd.getTime() + 20 * 60_000))) === 0);
  check('after the end: once the grace is past', (await settleHandsFreePunchOuts(new Date(shiftEnd.getTime() + 26 * 60_000))) === 1);

  // --- a punch-out by hand clears a noted leaving
  await event('chetan', 'enter');
  await attendanceRecords().updateOne({ employeeId: 'E-chetan', workDate: today() }, { $set: { punchIn: new Date(Date.now() - 60 * 60_000) } });
  await event('chetan', 'exit', OUTSIDE);
  await recordPunch('chetan', 'out', INSIDE);
  const chetan = await recordOf('chetan');
  check('a punch-out by hand clears the note', Boolean(chetan?.punchOut) && !chetan?.leftOfficeAt && chetan?.punchOutVia === undefined, chetan);

  // --- switched off by the person while a leaving is noted
  await event('dev', 'enter');
  await event('dev', 'exit', OUTSIDE);
  await setHandsFreeConsent('dev', { on: false });
  await settleHandsFreePunchOuts(new Date(shiftEnd.getTime() + 60 * 60_000));
  const dev = await recordOf('dev');
  check('turned off: the note goes and no punch-out is made', !dev?.punchOut && !dev?.leftOfficeAt, dev);

  // --- leave, and a shift not punched against offices
  await attendanceRecords().deleteMany({ employeeId: 'E-bala' });
  const day = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())}T00:00:00.000Z`);
  await leaves().insertOne({ userId: 'bala', type: 'casual', startDate: day, endDate: day, days: 1, status: 'approved', reason: 'x', createdAt: Date.now() } as never);
  check('on approved leave: nothing', (await event('bala', 'enter')).reason === 'on_leave');
  await companies().updateOne({ id: 'other' }, { $set: { 'features.handsFreePunch': true } });
  await setHandsFreeConsent('omar', { on: true, permission: 'always' });
  check('an in-app shift is left alone', (await event('omar', 'enter')).reason === 'not_geotag_shift');

  // --- a company that checks faces: a nudge, once a day
  await companies().updateOne({ id: ORG }, { $set: { 'faceId.checkAtPunch': true } });
  await users().insertOne(person('esha') as never);
  await setHandsFreeConsent('esha', { on: true, permission: 'always' });
  const nudge = await event('esha', 'enter');
  check('faces checked: a tap-to-punch nudge instead', nudge.action === 'nudged' && !(await recordOf('esha')), nudge);
  check('the nudge comes once a day', (await event('esha', 'enter')).reason === 'nudged_already');

  check('HR turns it off', (await setHandsFreeForAdmin('hr', { enabled: false })).enabled === false);

  await db.dropDatabase();
  console.log(failed ? `\n${failed} FAILED` : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
