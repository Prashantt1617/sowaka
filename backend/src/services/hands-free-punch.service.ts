/**
 * Hands-free punch (2 Dec 2026): the phone punches for the person.
 *
 * The app registers each office as a geofence with the phone's own location service (iOS region
 * monitoring, Android's GeofencingClient). When the phone crosses an office's edge, the system
 * wakes the app for a few seconds and it reports one event here, with a fresh location reading:
 *
 *   enter  reached an office: punched in, if the day is a working day inside the shift's hours
 *          and nothing else has settled it. Where the company checks faces at punch, the punch
 *          cannot be made without the person, so they get a "tap to punch in" push instead.
 *   exit   left an office with the day open: noted (`leftOfficeAt`), not punched at once, since
 *          a lunch outside or a walk to the car park is not the end of the day. If they come back
 *          (an enter, or the app opened at the office) the note goes. If not, the punch-out is
 *          made at the time they left: at the shift's end for a leaving during the shift, or
 *          EXIT_GRACE_MINUTES later for one after it (settleHandsFreePunchOuts, every five minutes).
 *   open   the app came to the front: the same as an enter. It catches up a missed event, and is
 *          all there is for someone whose phone gives location only while the app is in use.
 *
 * Nothing here trusts the phone's verdict: the reading goes through the same office check as a
 * punch by hand (radius, accuracy), and a reading the phone flags as mocked is never used.
 * Not the shift setting "Present by default (Auto Punch)", which needs no punch at all.
 */
import { attendanceOverrides, attendanceRecords, companies, leaves, notifications, offices, users } from '../config/db';
import type { User } from '../models/user.model';
import { AttendanceError, recordPunch } from './attendance.service';
import { faceCheckNeeded, faceIdSettingsOf } from './face-id.service';
import { locateForPunch, officeView } from './geofence.service';
import { holidayDatesForUser } from './holiday.service';
import { notifyUsers } from './notification.service';
import { notifyHandsFreePunchOut, notifyPunchedOut } from './request-notifications.service';
import { isWeekOffDay, policyForUser } from './shift.service';
import { logger } from '../utils/logger';

/** How early before the shift starts reaching the office punches in. */
export const EARLY_MINUTES = 90;
/** How long after leaving, past the shift's end, the punch-out waits for them to come back. */
export const EXIT_GRACE_MINUTES = 15;
const GEOTAG = 'Geotag (powered by Sowaka)';
const DAY_MINUTES = 24 * 60;

export type HandsFreeEvent = 'enter' | 'exit' | 'open';
export type HandsFreeReading = { latitude: number; longitude: number; accuracy?: number; mocked?: boolean };
export type HandsFreeResult = {
  /** punched_in: done. back: a leaving was cancelled. leaving: noted. nudged: told to tap. none: nothing. */
  action: 'punched_in' | 'back' | 'leaving' | 'nudged' | 'none';
  reason?: string;
  punchIn?: string;
  office?: string;
};

function minutesOf(hhmm: string | undefined): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec((hhmm ?? '').trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** The date, and the minutes past midnight, on the offices' clock. */
function istClock(now: Date): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(now);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? '';
  return { date: `${part('year')}-${part('month')}-${part('day')}`, minutes: (Number(part('hour')) % 24) * 60 + Number(part('minute')) };
}

/** When a shift ends on a work date, as an instant (a shift ending before it starts ends the next day). */
export function shiftEndOn(workDate: string, startTime: string | undefined, endTime: string | undefined): Date | null {
  const start = minutesOf(startTime);
  const end = minutesOf(endTime);
  if (start === null || end === null) return null;
  const endMinutes = end > start ? end : end + DAY_MINUTES;
  return new Date(new Date(`${workDate}T00:00:00+05:30`).getTime() + endMinutes * 60_000);
}

function readingOf(body: Record<string, unknown>): HandsFreeReading | undefined {
  const latitude = Number(body.latitude);
  const longitude = Number(body.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return undefined;
  const accuracy = Number(body.accuracy);
  return { latitude, longitude, accuracy: Number.isFinite(accuracy) ? accuracy : undefined, mocked: body.mocked === true };
}

/** One event from the phone (POST /attendance/hands-free). */
export async function handleHandsFreeEvent(userId: string, body: Record<string, unknown>): Promise<HandsFreeResult> {
  const event = String(body.event ?? '') as HandsFreeEvent;
  if (!['enter', 'exit', 'open'].includes(event)) throw new AttendanceError(400, 'event must be enter, exit or open');
  const employee = await users().findOne({ userId }, { projection: { profilePhotoUrl: 0 } });
  if (!employee?.org || !employee.employeeId) return { action: 'none', reason: 'no_employee_id' };
  const company = await companies().findOne({ id: employee.org }, { projection: { _id: 0, features: 1, faceId: 1 } });
  if (company?.features?.handsFreePunch !== true) return { action: 'none', reason: 'off_for_company' };
  if (employee.handsFreePunch?.on !== true) return { action: 'none', reason: 'off_for_person' };

  const reading = readingOf(body);
  // A reading from a mock-location app is never acted on, whatever it says.
  if (!reading || reading.mocked) return { action: 'none', reason: reading ? 'mocked' : 'no_reading' };

  const now = new Date();
  const { date: today, minutes: nowMinutes } = istClock(now);
  const policy = await policyForUser(userId, today);
  // Only a shift punched against offices: in-app (anywhere) and biometric shifts are not about
  // being at a building, and "present by default" needs no punch.
  if (policy.correction?.punchFormat !== GEOTAG) return { action: 'none', reason: 'not_geotag_shift' };

  const sites = await offices().find({ org: employee.org, active: true }).toArray();
  const verdict = await locateForPunch(employee.org, reading, sites);
  // The day's record, keyed the way a punch keys it (attendance.service.ts writePunch).
  const workDate = now.toISOString().slice(0, 10);
  const record = await attendanceRecords().findOne({ employeeId: employee.employeeId, workDate });

  if (event === 'exit') {
    if (!record?.punchIn || record.punchOut) return { action: 'none', reason: record?.punchOut ? 'already_out' : 'not_in' };
    // The phone said it left, but the reading puts it inside: drift at the edge. Wait for a real leaving.
    if (verdict.inside) return { action: 'none', reason: 'still_inside' };
    if (!record.leftOfficeAt) {
      await attendanceRecords().updateOne({ _id: record._id, punchOut: { $exists: false } }, { $set: { leftOfficeAt: now, updatedAt: now } });
    }
    return { action: 'leaving' };
  }

  // enter / open
  if (!verdict.inside) return { action: 'none', reason: verdict.reason === 'inaccurate' ? 'inaccurate' : 'outside' };
  const office = verdict.office ? officeView(verdict.office).name : undefined;
  if (record?.punchIn) {
    if (record.leftOfficeAt && !record.punchOut) {
      await attendanceRecords().updateOne({ _id: record._id }, { $unset: { leftOfficeAt: '' }, $set: { updatedAt: now } });
      return { action: 'back', office };
    }
    return { action: 'none', reason: record.punchOut ? 'already_out' : 'already_in' };
  }
  if (record?.dayType) return { action: 'none', reason: 'day_settled' };

  const due = await dueToPunchIn(employee, policy, today, nowMinutes);
  if (due !== true) return { action: 'none', reason: due };

  // A face check needs the person in front of the phone: say they are at the office, once a day.
  if (faceCheckNeeded(faceIdSettingsOf(company), GEOTAG)) {
    const nudged = await notifications().findOne({ userId, scenario: 'punch_nudge_hands_free', 'data.dateKey': today }, { projection: { _id: 1 } });
    if (nudged) return { action: 'none', reason: 'nudged_already' };
    await notifyUsers([userId], {
      scenario: 'punch_nudge_hands_free',
      title: `You're at ${office ?? 'the office'}`,
      body: 'Tap to punch in. Your company checks your face at punch-in.',
      data: { type: 'punch_in', view: 'mine', dateKey: today },
    });
    return { action: 'nudged', office };
  }

  try {
    const result = await recordPunch(userId, 'in', reading, undefined, false, undefined, { via: 'hands_free' });
    // Inside an office, so never the out-of-location request; but if the office check disagreed, nothing was punched.
    if (!('punchIn' in result) || !result.punchIn) return { action: 'none', reason: 'not_punched' };
    return { action: 'punched_in', punchIn: result.punchIn, office: result.office ?? office };
  } catch (error) {
    // Already punched in a moment ago (two events at once), outside after all: nothing to do.
    if (error instanceof AttendanceError) return { action: 'none', reason: error.message };
    throw error;
  }
}

/** Whether today is a day to punch in now, or why not. */
async function dueToPunchIn(
  employee: User,
  policy: Awaited<ReturnType<typeof policyForUser>>,
  today: string,
  nowMinutes: number,
): Promise<true | string> {
  const day = new Date(`${today}T00:00:00.000Z`);
  if (isWeekOffDay(day, policy.weeklyOff)) return 'week_off';
  const start = minutesOf(policy.startTime);
  const end = minutesOf(policy.endTime);
  if (start === null || end === null) return 'no_shift_hours';
  const endMinutes = end > start ? end : end + DAY_MINUTES;
  if (nowMinutes < start - EARLY_MINUTES || nowMinutes >= endMinutes) return 'outside_shift_hours';
  const [leave, marked, holidays] = await Promise.all([
    // A half-day leave still leaves half a day to punch for.
    leaves().findOne({ userId: employee.userId, status: 'approved', startDate: { $lte: day }, endDate: { $gte: day }, halfDay: { $ne: true } }, { projection: { _id: 1 } }),
    attendanceOverrides().findOne({ userId: employee.userId, workDate: today }, { projection: { _id: 1 } }),
    holidayDatesForUser(employee, { from: day, to: day }),
  ]);
  if (leave) return 'on_leave';
  if (marked) return 'marked_by_hr';
  if (holidays.has(today)) return 'holiday';
  return true;
}

/**
 * The punch-outs for leavings nobody came back from (every five minutes, leader only). The
 * punch-out is the time the phone left: a leaving during the shift waits for the shift's end
 * (lunch outside is not the end of the day), one after it waits EXIT_GRACE_MINUTES.
 */
export async function settleHandsFreePunchOuts(now = new Date()): Promise<number> {
  const open = await attendanceRecords()
    .find({ leftOfficeAt: { $lte: new Date(now.getTime() - EXIT_GRACE_MINUTES * 60_000) }, punchOut: { $exists: false } })
    .limit(500)
    .toArray();
  let settled = 0;
  for (const record of open) {
    try {
      const leftAt = record.leftOfficeAt!;
      const person = record.userId ? await users().findOne({ userId: record.userId }, { projection: { _id: 0, userId: 1, org: 1, handsFreePunch: 1 } }) : null;
      const company = person?.org ? await companies().findOne({ id: person.org }, { projection: { _id: 0, features: 1 } }) : null;
      // Switched off since (by HR or by them): the note goes, and the day stays as they leave it.
      if (!person || company?.features?.handsFreePunch !== true || person.handsFreePunch?.on !== true) {
        await attendanceRecords().updateOne({ _id: record._id }, { $unset: { leftOfficeAt: '' } });
        continue;
      }
      const policy = await policyForUser(person.userId, record.workDate);
      const shiftEnd = shiftEndOn(record.workDate, policy.startTime, policy.endTime);
      const dueAt = shiftEnd && leftAt < shiftEnd ? shiftEnd : new Date(leftAt.getTime() + EXIT_GRACE_MINUTES * 60_000);
      if (now < dueAt) continue;
      const updated = await attendanceRecords().findOneAndUpdate(
        { _id: record._id, punchOut: { $exists: false }, leftOfficeAt: leftAt },
        { $set: { punchOut: leftAt, punchOutVia: 'hands_free', updatedAt: now }, $unset: { leftOfficeAt: '' } },
        { returnDocument: 'after' },
      );
      if (!updated?.punchIn || !updated.punchOut) continue;
      settled += 1;
      const worked = (updated.punchOut.getTime() - updated.punchIn.getTime()) / 60_000;
      const told = worked >= policy.minFullDayHours * 60
        ? notifyHandsFreePunchOut(person.userId, leftAt, worked)
        : notifyPunchedOut(person.userId, leftAt, worked, worked >= policy.minHalfDayHours * 60 ? 'half' : 'short');
      await told.catch((error) => logger.error('Hands-free punch-out notification failed', { userId: person.userId }, error));
    } catch (error) {
      logger.error('Hands-free punch-out failed', { recordId: String(record._id) }, error);
    }
  }
  if (settled) logger.info('Hands-free punch-outs made', { settled });
  return settled;
}

/** The person's choice on the app's consent screen (PUT /attendance/hands-free/consent). */
export async function setHandsFreeConsent(userId: string, body: Record<string, unknown>) {
  if (typeof body.on !== 'boolean') throw new AttendanceError(400, 'on must be true or false');
  const permission: 'always' | 'while_using' | undefined = body.permission === 'always' || body.permission === 'while_using' ? body.permission : undefined;
  const choice = { on: body.on, at: new Date(), ...(permission ? { permission } : {}) };
  await users().updateOne({ userId }, { $set: { handsFreePunch: choice } });
  return { on: choice.on, permission: permission ?? null };
}

// ------------------------------------------------------------------ admin

async function adminOrg(adminUserId: string): Promise<string> {
  const admin = await users().findOne({ userId: adminUserId }, { projection: { _id: 0, org: 1 } });
  if (!admin?.org) throw new AttendanceError(403, 'No organisation on this account');
  return admin.org;
}

/** HR's card: the switch, and how many people have turned it on (GET /admin/hands-free-punch). */
export async function handsFreeOverviewForAdmin(adminUserId: string) {
  const org = await adminOrg(adminUserId);
  const [company, people] = await Promise.all([
    companies().findOne({ id: org }, { projection: { _id: 0, features: 1, faceId: 1 } }),
    users()
      .find({ org, lifecycleStatus: { $nin: ['offboarded', 'terminated'] }, hiddenFromDirectory: { $ne: true } }, { projection: { _id: 0, handsFreePunch: 1 } })
      .toArray(),
  ]);
  const on = people.filter((person) => person.handsFreePunch?.on === true);
  return {
    enabled: company?.features?.handsFreePunch === true,
    faceCheckAtPunch: faceIdSettingsOf(company).checkAtPunch,
    people: {
      total: people.length,
      on: on.length,
      always: on.filter((person) => person.handsFreePunch?.permission === 'always').length,
      whileUsing: on.filter((person) => person.handsFreePunch?.permission !== 'always').length,
    },
  };
}

/** HR turns it on or off for the company (PATCH /admin/hands-free-punch). */
export async function setHandsFreeForAdmin(adminUserId: string, body: Record<string, unknown>) {
  if (typeof body.enabled !== 'boolean') throw new AttendanceError(400, 'enabled must be true or false');
  const org = await adminOrg(adminUserId);
  await companies().updateOne({ id: org }, { $set: { 'features.handsFreePunch': body.enabled, updatedAt: new Date() } });
  return handsFreeOverviewForAdmin(adminUserId);
}

export const __test = { istClock, minutesOf, readingOf };
