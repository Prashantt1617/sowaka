import { forgetCorrectionsListOf } from './timeOfficeDrop';
import { overtimeTemplateFor, withOvertimeRules } from './overtimeTemplate.service';
import { activeManagerId } from './approver';
import { correctionWindowDays } from './correction-grant';
import { ObjectId, type WithId } from 'mongodb';
import { attendanceRecords, attendanceRegularizations, companies, offices, users } from '../config/db';
import { changeOf, changeRefusal } from './decisionChange.service';
import { forgetSwrExcept } from './swr-cache';
import { PunchLocation } from '../models/office.model';
import { User } from '../models/user.model';
import { locateForPunch, officeView, placeLabel, punchLocationFrom } from './geofence.service';
import { logger } from '../utils/logger';
import { claimFaceToken, faceCheckNeeded, FaceIdError, faceIdSettingsOf } from './face-id.service';
import {
  AttendanceRecord,
  AttendanceRegularization,
  OutsideLocationNote,
  PunchFaceCheck,
  REGULARIZATION_DAY_TYPES,
  RegularizationDayType,
  RegularizationStatus, PUNCH_OUT_MIN_GAP_MINUTES } from '../models/attendance.model';
import { approvalRulesFor, isWeekOffDay, managerMayDecide, policyForUser, shiftPolicyFor } from './shift.service';
import { orgUsers, orgUsersWithRows, sortLikeMongo } from './admin-scope';
import { DayMark, HALF_DAY_CORRECTION_OUTCOMES, ShiftPolicyRules, ShiftWindow } from '../models/shift.model';
import { holidayDatesForUser } from './holiday.service';
import { resolveProfilePhoto } from './s3-connect-media.service';
import { requestViewer } from '../middleware/request-viewer';
import {
  notifyCorrectionDecided, notifyCorrectionSubmitted, notifyOutOfLocationDecided,
  notifyOutOfLocationSubmitted, notifyPunchedIn, notifyPunchedOut,
} from './request-notifications.service';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const decisions = new Set<RegularizationStatus>(['approved', 'declined']);

export async function getMyAttendance(userId: string, fromInput: string, toInput: string) {
  // The signed-in person, as requireAuth read them, when it is them: only
  // their employee id and org are needed, and reading them again was a round
  // trip ahead of everything else.
  const employee = requestViewer(userId) ?? (await users().findOne({ userId }, { projection: { _id: 0, employeeId: 1, org: 1 } }));
  if (!employee) throw new AttendanceError(404, 'Employee not found');
  return getAttendanceForEmployee(userId, employee.employeeId, fromInput, toInput, employee.org);
}

// Split out so callers that already have the employee record (e.g.
// `getTeamMemberAttendance`, which fetches it for the manager-authorization
// check) don't pay for a second `users().findOne` — each `users` lookup on
// this cluster runs noticeably slower than the attendance collections'.
async function getAttendanceForEmployee(
  userId: string,
  employeeId: string | undefined,
  fromInput: string,
  toInput: string,
  org?: string,
) {
  const from = parseDate(fromInput, 'from');
  const to = parseDate(toInput, 'to');
  if (to < from) throw new AttendanceError(400, 'to cannot be before from');
  if (daysBetween(from, to) > 92) throw new AttendanceError(400, 'Date range cannot exceed 93 days');

  const recordFilter = employeeId
    ? { $or: [{ userId }, { employeeId }], workDate: { $gte: fromInput, $lte: toInput } }
    : { userId, workDate: { $gte: fromInput, $lte: toInput } };
  // The server's word on each day, graded the way payroll and the dashboard
  // grade it. Imported here, not at the top: the report imports this module.
  const { employeeDayStatuses } = await import('./attendance-report.service');
  const [records, regularizations, days] = await Promise.all([
    // Only what the rows below show: whole records carry both punches' locations and the face check.
    attendanceRecords().find(recordFilter, { projection: { _id: 1, workDate: 1, punchIn: 1, punchOut: 1, dayType: 1, outsideLocation: 1 } }).sort({ workDate: 1 }).toArray(),
    attendanceRegularizations()
      .find({ userId, workDate: { $gte: fromInput, $lte: toInput } })
      .sort({ createdAt: -1 }).toArray(),
    // A failure here must not take the punches down with it: the app grades
    // on its own when there is no server status.
    employeeDayStatuses(org, userId, fromInput, toInput).catch(() => null),
  ]);
  return {
    records: records.map((item) => ({
      id: item._id?.toHexString(), workDate: item.workDate,
      punchIn: item.punchIn?.toISOString(), punchOut: item.punchOut?.toISOString(),
      dayType: item.dayType,
      outsideLocation: outsideLocationView(item.outsideLocation),
    })),
    regularizations: regularizations.map(toRegularizationView),
    // New field: apps that predate it ignore it and keep grading on their own.
    ...(days ? { days } : {}),
  };
}

export type PunchReading = {
  latitude: number;
  longitude: number;
  accuracy?: number;
  mocked?: boolean;
};

/**
 * Punches someone in or out, having first checked they are where they say.
 *
 * The reading is raw: the app reports coordinates and this decides whether
 * they fall inside an office. Letting the app decide and send a yes/no would
 * put attendance behind a check anyone could skip by calling the endpoint
 * directly — so the app never sends a verdict, only what the device saw.
 *
 * An org with no offices configured is not geofenced at all, and punches as it
 * always did. That is how this ships before the coordinates are known.
 */
export async function recordPunch(
  userId: string,
  type: string,
  reading?: PunchReading,
  /** Why the employee is away, when the location check has already failed once. */
  reasonInput?: string,
  /**
   * The employee chose not to say why. Allowed only where HR marks an outside
   * punch present without a manager's say-so: nobody is deciding anything on
   * the reason, so nobody is made to give one.
   */
  skipReason = false,
  /** The token a passed Face ID check handed back, where the company checks faces. */
  faceToken?: string,
) {
  if (type !== 'in' && type !== 'out') throw new AttendanceError(400, 'type must be in or out');
  // The person as the auth check read them, when the punch is their own.
  const found =
    requestViewer(userId) ?? (await users().findOne({ userId }, { projection: { profilePhotoUrl: 0 } }));
  if (!found?.employeeId) throw new AttendanceError(409, 'Employee ID is not configured');
  const employee = { ...found, employeeId: found.employeeId };

  let location: PunchLocation | undefined;
  const org = employee.org ?? '';
  // The shift, the org's offices and the day as it stands are independent,
  // so they are read together: one after another they were most of a punch's
  // two seconds. The offices are read whether or not the shift turns out to
  // be geotagged; a few small records cost nothing beside a round trip.
  const workDate = new Date().toISOString().slice(0, 10);
  const [policy, orgOffices, today, company] = await Promise.all([
    policyForUser(userId),
    org ? offices().find({ org, active: true }).toArray() : Promise.resolve([]),
    attendanceRecords().findOne({ employeeId: employee.employeeId, workDate }),
    org ? companies().findOne({ id: org }, { projection: { _id: 0, faceId: 1 } }) : Promise.resolve(null),
  ]);
  const preloaded = { workDate, record: today };
  // Narrowed once, for the closure below, which TypeScript does not narrow into. A "punch in" on a
  // day still open past midnight is its punch out (closesOpenDay).
  const kind: 'in' | 'out' = type === 'in' && closesOpenDay(today, new Date()) ? 'out' : type;
  // No punch-out in the first half hour after the punch-in: checked before the
  // face check is spent, so an early try costs nothing but the answer.
  if (kind === 'out') await refuseEarlyPunchOut(userId, workDate, today);
  // Only a geotagged shift is checked against an office. In-app punch-in is the
  // same punch without the location question — HR chooses it for people whose
  // work is not tied to a building — so asking them for a fix would refuse a
  // punch their own policy says needs none.
  const geofenced = policy.correction.punchFormat === 'Geotag (powered by Sowaka)';
  // Face first, then location: where the company checks faces, a punch made
  // in the app (geotagged or in-app, in or out) spends the token a passed
  // check handed back, or is refused. The
  // token is given back if the punch fails further on (outside the office,
  // say), so the same check carries the retry with a reason.
  if (!faceCheckNeeded(faceIdSettingsOf(company), policy.correction.punchFormat)) {
    return locateAndWrite();
  }
  let claimed: Awaited<ReturnType<typeof claimFaceToken>>;
  try {
    claimed = await claimFaceToken(userId, faceToken, `punch-${kind} ${workDate}`);
  } catch (error) {
    if (error instanceof FaceIdError) throw new AttendanceError(error.statusCode, error.message, error.details);
    throw error;
  }
  try {
    return await locateAndWrite(claimed.face);
  } catch (error) {
    await claimed.release();
    throw error;
  }

  async function locateAndWrite(face?: PunchFaceCheck) {
    const sites = geofenced && org ? orgOffices.length : 0;
    if (sites > 0) {
      if (!reading) {
        throw new AttendanceError(
          428,
          'Location is required to punch. Turn location on and try again.',
        );
      }
      const verdict = await locateForPunch(org, reading, orgOffices);
      location = punchLocationFrom(reading, verdict);
      if (!verdict.inside && verdict.reason === 'inaccurate') {
        throw new AttendanceError(
          409,
          'Your location is not precise enough yet. Move near a window and try again.',
          { location, office: verdict.office ? officeView(verdict.office) : undefined },
        );
      }
      if (!verdict.inside) {
        // Outside every office. What happens next is HR's call, per shift: the
        // punch either becomes a request the manager settles, or the day is
        // marked present with the reason and the pin kept beside it. Either way
        // the employee says why first — so a punch without a reason is sent
        // back with the list to choose from, and comes again with one.
        const rules = policy.correction.outsideLocation;
        const office = verdict.office ? officeView(verdict.office) : undefined;
        const reason = (reasonInput ?? '').replace(/\s+/g, ' ').trim();
        // A reason is optional where nobody decides on it: the day is marked
        // present outright, or this is a punch-out, which is recorded whatever
        // the outcome. A punch-in that becomes a request needs one — it is what
        // the manager decides on.
        const reasonOptional = rules.outcome === 'present' || kind === 'out';
        if (!reason && !(reasonOptional && skipReason)) {
          throw new AttendanceError(
            409,
            'You are outside the approved attendance area.',
            { location, office, outsideLocation: { outcome: rules.outcome, reasons: rules.reasons, reasonOptional } },
          );
        }
        const chosen = reason
          ? rules.reasons.find((item) => item.toLowerCase() === reason.toLowerCase())
          : '';
        if (chosen === undefined) {
          throw new AttendanceError(
            400,
            'Choose one of the reasons your company allows',
            { location, office, outsideLocation: { outcome: rules.outcome, reasons: rules.reasons } },
          );
        }
        const at = new Date();
        const note: OutsideLocationNote = {
          reason: chosen,
          punchType: kind,
          at,
          latitude: reading.latitude,
          longitude: reading.longitude,
          accuracy: reading.accuracy,
          officeId: verdict.office?.id,
          officeName: verdict.office?.name,
          distanceMeters: verdict.distanceMeters,
        };
        location = { ...location, offsite: true };
        // The request flow is about being marked present, so it applies to the
        // punch that marks the day: the punch-in. A punch-out from outside only
        // closes a day the punch-in already opened, so it is recorded with the
        // remark whichever outcome HR chose.
        if (rules.outcome === 'request' && kind === 'in') {
          return requestOutOfLocation(employee, note, location, preloaded, face);
        }
        return writePunch(employee, kind, location, policy, note, preloaded, face);
      }
    }
    return writePunch(employee, kind, location, policy, undefined, preloaded, face);
  }
}

export { PUNCH_OUT_MIN_GAP_MINUTES };

/**
 * Whether a "punch in" made at `now` is really the punch out of the day it lands on.
 *
 * A punch is filed under the UTC date, 05:30 to 05:30 in India, so a shift that began in the
 * evening is still open after midnight. App builds up to 1.4.5 (101) go by the phone's date and
 * offer only Punch In from midnight, which was refused as "Already punched in today": night
 * workers could not punch out (Maxima, December 2026). Between midnight and 05:30 a punch in on a
 * day already punched in and not yet out is therefore taken as its punch out, which is what
 * later builds send. A day the attendance machine is still filling is left to the machine.
 */
export function closesOpenDay(
  today: Pick<AttendanceRecord, 'punchIn' | 'punchOut' | 'machineOutPending'> | null | undefined,
  now: Date,
): boolean {
  if (!today?.punchIn || today.punchOut || today.machineOutPending) return false;
  const phoneDate = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  return phoneDate !== now.toISOString().slice(0, 10);
}

/**
 * Refuses a punch-out that comes within [PUNCH_OUT_MIN_GAP_MINUTES] of the
 * day's punch-in — the recorded one, or, while the day is open only as a
 * request with the manager, the moment that request was made.
 */
async function refuseEarlyPunchOut(userId: string, workDate: string, today: { punchIn?: Date | null } | null) {
  let punchedIn = today?.punchIn ?? null;
  if (!punchedIn) {
    const pending = await attendanceRegularizations().findOne(
      { userId, workDate, status: 'pending', kind: { $in: ['out_of_location', 'face_check'] } },
      { projection: { _id: 0, punchIn: 1, createdAt: 1 } },
    );
    punchedIn = pending?.punchIn ?? pending?.createdAt ?? null;
  }
  if (!punchedIn) return;
  const opensAt = new Date(new Date(punchedIn).getTime() + PUNCH_OUT_MIN_GAP_MINUTES * 60_000);
  if (Date.now() >= opensAt.getTime()) return;
  const clock = opensAt.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
  throw new AttendanceError(409, `You can punch out from ${clock}, ${PUNCH_OUT_MIN_GAP_MINUTES} minutes after punching in.`, {
    punchOutFrom: opensAt.toISOString(),
  });
}

/**
 * Writes the punch and tells the employee. Split from the location check so an
 * out-of-location punch HR marks present goes through exactly the same door.
 */
async function writePunch(
  employee: { userId: string; employeeId: string },
  type: 'in' | 'out',
  location: PunchLocation | undefined,
  policy: { minFullDayHours: number; minHalfDayHours: number },
  outside?: OutsideLocationNote,
  /** The day's record as read alongside the policy, if it is still the same day. */
  preloaded?: { workDate: string; record: WithId<AttendanceRecord> | null },
  /** The Face ID check the punch-in went through on. */
  face?: PunchFaceCheck,
) {
  const { userId } = employee;
  const now = new Date();
  const workDate = now.toISOString().slice(0, 10);
  const existing =
    preloaded && preloaded.workDate === workDate
      ? preloaded.record
      : await attendanceRecords().findOne({ employeeId: employee.employeeId, workDate });

  // The write hands back the day as it now stands, rather than a read after it.
  let updated: WithId<AttendanceRecord> | null;
  if (type === 'in') {
    if (existing?.punchIn) throw new AttendanceError(409, 'Already punched in today');
    updated = await attendanceRecords().findOneAndUpdate(
      { employeeId: employee.employeeId, workDate },
      {
        $set: {
          employeeId: employee.employeeId,
          userId,
          workDate,
          punchIn: now,
          updatedAt: now,
          ...(location ? { punchInLocation: location } : {}),
          ...(outside ? { outsideLocation: outside } : {}),
          ...(face ? { punchInFace: face } : {}),
        },
        $setOnInsert: { source: 'manual', sourceKey: `manual|${employee.employeeId}|${workDate}`, importedAt: now },
      },
      { upsert: true, returnDocument: 'after' },
    );
  } else {
    if (!existing?.punchIn) {
      // The day may be open only as an out-of-location request the manager
      // has not settled. The punch-out then rides on the request, and lands
      // on the day with the punch-in when the request is approved.
      const pending = await attendanceRegularizations().findOne({
        userId, workDate, status: 'pending', kind: { $in: ['out_of_location', 'face_check'] },
      });
      if (pending) {
        if (pending.punchOut) throw new AttendanceError(409, 'Already punched out today');
        await attendanceRegularizations().updateOne({ _id: pending._id }, { $set: { punchOut: now } });
        void forgetCorrectionsListOf(userId);
        return {
          workDate,
          punchOut: now.toISOString(),
          outsideLocation: outsideLocationView(pending.outsideLocation),
          request: toRegularizationView({ ...pending, punchOut: now }),
        };
      }
      throw new AttendanceError(409, 'Punch in before punching out');
    }
    if (existing?.punchOut) throw new AttendanceError(409, 'Already punched out today');
    updated = await attendanceRecords().findOneAndUpdate(
      { employeeId: employee.employeeId, workDate },
      {
        $set: {
          punchOut: now,
          updatedAt: now,
          ...(location ? { punchOutLocation: location } : {}),
          // A punch-out from outside is noted too, unless the day already
          // carries the punch-in's note: the first remark is the one HR reads.
          ...(outside && !existing?.outsideLocation ? { outsideLocation: outside } : {}),
        },
      },
      { returnDocument: 'after' },
    );
  }

  // The employee's own "You're in" lands in their inbox after the punch has
  // answered, not before: the button waited on its round trips.
  const tell = (sent: Promise<void>) =>
    void sent.catch((error) => logger.error('Punch notification failed', { userId, type }, error));
  if (type === 'in') {
    tell(notifyPunchedIn(userId, now));
  } else if (updated?.punchIn && updated?.punchOut) {
    // Grade the day the way the app does, so the message agrees with the
    // calendar the employee is about to open.
    const worked = (updated.punchOut.getTime() - updated.punchIn.getTime()) / 60_000;
    const band = worked >= policy.minFullDayHours * 60
      ? 'full'
      : worked >= policy.minHalfDayHours * 60
        ? 'half'
        : 'short';
    tell(notifyPunchedOut(userId, now, worked, band));
  }
  // The same shape as a row of `mine`, since the app swaps the day's row for
  // this: leaving out the day type would blank a regularised day until refresh.
  return {
    id: updated?._id?.toHexString(),
    workDate,
    punchIn: updated?.punchIn?.toISOString(),
    punchOut: updated?.punchOut?.toISOString(),
    dayType: updated?.dayType,
    office: location?.officeName,
    outsideLocation: outsideLocationView(updated?.outsideLocation),
  };
}

/**
 * An out-of-location punch-in on a shift where HR wants the manager to decide.
 *
 * Nothing is written to the day: it stands as absent until the manager
 * approves, and declined leaves it absent for the employee to raise a
 * correction against. The request carries the pin so the manager sees where
 * the punch came from, as a distance from the nearest office.
 */
async function requestOutOfLocation(
  employee: { userId: string; employeeId: string; managerUserId?: string },
  note: OutsideLocationNote,
  location: PunchLocation,
  /** The day's record as read alongside the policy, if it is still the same day. */
  preloaded?: { workDate: string; record: WithId<AttendanceRecord> | null },
  /** The Face ID check the punch-in went through on. */
  face?: PunchFaceCheck,
) {
  const { userId } = employee;
  const workDate = note.at.toISOString().slice(0, 10);
  // No manager, or one who has left: HR decides it from the dashboard (approver.ts).
  const approverId = await activeManagerId(employee);
  const existing =
    preloaded && preloaded.workDate === workDate
      ? preloaded.record
      : await attendanceRecords().findOne({ employeeId: employee.employeeId, workDate });
  if (existing?.punchIn) throw new AttendanceError(409, 'Already punched in today');
  const pending = await attendanceRegularizations().findOne({ userId, workDate, status: 'pending' });
  if (pending) {
    throw new AttendanceError(
      409,
      pending.kind === 'out_of_location'
        ? 'Your out of location request for today is already with your manager'
        : 'A correction request is already pending for today',
    );
  }
  const row: AttendanceRegularization = {
    userId, employeeId: employee.employeeId, managerUserId: approverId,
    workDate, kind: 'out_of_location', requestedDayType: 'full_day', outsideLocation: note,
    ...(face ? { punchInFace: face } : {}),
    note: '', status: 'pending', createdAt: note.at,
  };
  const result = await attendanceRegularizations().insertOne(row);
  void forgetCorrectionsListOf(userId);
  void location;
  // The employee and their approver hear once the request is saved, after the
  // punch has answered: finding the approver and their rules is a few round
  // trips the button need not wait on.
  void notifyOutOfLocationSubmitted({
    employeeUserId: userId, requestId: String(result.insertedId), workDate, reason: note.reason, place: placeLabel(note.distanceMeters, note.officeName),
  }).catch((error) => logger.error('Out-of-location notification failed', { userId, workDate }, error));
  return {
    workDate,
    outsideLocation: outsideLocationView(note),
    request: toRegularizationView({ ...row, _id: result.insertedId }),
  };
}

/** The remark as the app and the dashboard show it, with the pin and a readable place. */
/** What an outside punch with no reason given reads as, everywhere it shows. */
export const DEFAULT_AWAY_REASON = 'Working from home';

export function outsideLocationView(note?: OutsideLocationNote) {
  if (!note) return undefined;
  return {
    reason: note.reason || DEFAULT_AWAY_REASON,
    punchType: note.punchType,
    at: note.at.toISOString(),
    latitude: note.latitude,
    longitude: note.longitude,
    officeName: note.officeName,
    distanceMeters: note.distanceMeters,
    place: placeLabel(note.distanceMeters, note.officeName),
  };
}

/**
 * Whether a date is a day this employee was not due to work — their shift's
 * week-off grid, or one of their location's company holidays.
 */
async function isNonWorkingDay(
  weeklyOff: Record<string, number[]>,
  employee: { org?: string } & Record<string, unknown>,
  date: Date,
): Promise<boolean> {
  if (isWeekOffDay(date, weeklyOff)) return true;
  const holidays = await holidayDatesForUser(employee as never);
  return holidays.has(date.toISOString().slice(0, 10));
}

/**
 * Which of the four correction cases a day falls into, named exactly as the
 * Attendance correction page names them, so the policy's list can be checked
 * against it directly.
 */
export function correctionTriggerFor(punchIn: Date | null, punchOut: Date | null): string {
  if (punchIn && punchOut) return 'Both punches present';
  if (!punchIn && !punchOut) return 'Both punches missing';
  return punchIn ? 'Missing punch-out' : 'Missing punch-in';
}

/** How a day type reads back to the person who asked for it. */
const DAY_TYPE_LABELS: Record<string, string> = {
  full_day: 'Full day',
  half_day: 'Half day',
  leave: 'Leave',
  wfh: 'Working from home',
  client_visit: 'Client visit',
  office_visit: 'Client visit',
};

/**
 * What a day is currently marked as, graded exactly the way the calendar
 * grades it: a complete day on the hours worked, an incomplete one on the mark
 * HR chose for that kind of gap.
 */
export function markForDay(
  policy: Pick<
    ShiftPolicyRules,
    | 'startTime'
    | 'endTime'
    | 'minFullDayHours'
    | 'minHalfDayHours'
    | 'missingPunchIn'
    | 'missingPunchOut'
    | 'missingBoth'
    | 'correction'
  > & Partial<Pick<ShiftPolicyRules, 'halfDay'>>,
  punchIn: Date | null,
  punchOut: Date | null,
): DayMark {
  // One punch makes the day where that is all the policy asks for: there is no
  // punch-out to be missing, and no hours to grade it by.
  const { punchIn: inAt, punchOut: outAt } = normalisePunches(policy, punchIn, punchOut);
  // Four rules, each on or off; any that is on and trips makes the day a half
  // day. With all of them off a day with its punches is a full day.
  const rules = policy.halfDay ?? DEFAULT_HALF_DAY;
  const lateIn = (at: Date) =>
    rules.lateArrivalEnabled && minutesAfterShiftStart(at, policy.startTime) > rules.lateArrivalMinutes;
  const earlyOut = (at: Date) =>
    rules.earlyLeaveEnabled && minutesBeforeShiftEnd(at, policy.startTime, policy.endTime) > rules.earlyLeaveMinutes;
  if (policy.correction?.punchMode === 'Single punch') {
    // One punch: only the check-in rule can say anything.
    if (!inAt) return policy.missingBoth;
    return lateIn(inAt) ? 'Half Day' : 'Present';
  }
  if (inAt && outAt) {
    const worked = (outAt.getTime() - inAt.getTime()) / 3_600_000;
    // Too short to be even a half day, where that rule is on.
    if (rules.minHalfDayEnabled && worked < policy.minHalfDayHours) return 'Absent';
    if (rules.minFullDayEnabled && worked < policy.minFullDayHours) return 'Half Day';
    if (lateIn(inAt) || earlyOut(outAt)) return 'Half Day';
    return 'Present';
  }
  if (!inAt && !outAt) return policy.missingBoth;
  return inAt ? policy.missingPunchOut : policy.missingPunchIn;
}

/**
 * Wall-clock offset the shift times are written in. The rest of the product
 * already assumes India, and a shift saved as "09:00" means nine in the
 * morning where the office is, not nine UTC.
 */
export const SHIFT_UTC_OFFSET = '+05:30';
const DAY_MS = 24 * 3_600_000;

/** The office's offset from UTC in milliseconds, from the same '+05:30' the shift windows use. */
const OFFICE_OFFSET_MS = (() => {
  const [, sign, hh, mm] = /^([+-])(\d{2}):(\d{2})$/.exec(SHIFT_UTC_OFFSET) ?? ['', '+', '0', '0'];
  return (sign === '-' ? -1 : 1) * (Number(hh) * 60 + Number(mm)) * 60_000;
})();

/**
 * Minutes between the shift's start and a punch, in office time — negative
 * when the punch came early. The start is wall-clock where the office is, not
 * UTC; read as UTC a 09:00 start is mid-afternoon and nobody is ever late.
 */
/** What grades a day whose policy predates the rules: the full-day threshold alone. */
const DEFAULT_HALF_DAY = {
  minHalfDayEnabled: false, minFullDayEnabled: true,
  lateArrivalEnabled: false, lateArrivalMinutes: 120,
  earlyLeaveEnabled: false, earlyLeaveMinutes: 60,
};

/**
 * Minutes between a punch-out and the shift's end, in office time — positive
 * when they left early. An end at or before the start is the next day's.
 */
export function minutesBeforeShiftEnd(punchOut: Date, startTime: string, endTime: string): number {
  const officeDay = new Date(punchOut.getTime() + OFFICE_OFFSET_MS).toISOString().slice(0, 10);
  let end = new Date(`${officeDay}T${endTime}:00.000${SHIFT_UTC_OFFSET}`);
  // On an overnight shift a punch-out after midnight is measured against that
  // day's end; before midnight, against the end that falls the next morning.
  if (endTime <= startTime) {
    const start = new Date(`${officeDay}T${startTime}:00.000${SHIFT_UTC_OFFSET}`);
    if (punchOut.getTime() >= start.getTime()) end = new Date(end.getTime() + DAY_MS);
  }
  return Math.round((end.getTime() - punchOut.getTime()) / 60_000);
}

export function minutesAfterShiftStart(punchIn: Date, startTime: string): number {
  const officeDay = new Date(punchIn.getTime() + OFFICE_OFFSET_MS).toISOString().slice(0, 10);
  const start = new Date(`${officeDay}T${startTime}:00.000${SHIFT_UTC_OFFSET}`);
  return Math.round((punchIn.getTime() - start.getTime()) / 60_000);
}

/**
 * The policy with the working window this day was worked on: the template's main window, or one of
 * its `moreShifts`, whichever starts nearest the punch-in (round the clock, so a 06:50 punch is the
 * 07:00 shift and a 18:40 one the 19:00). Windows naming locations are for people there only, and
 * people there use only those. No punch-in, or one window: the policy as it is.
 */
export function shiftFor<P extends Pick<ShiftPolicyRules, 'startTime' | 'endTime'> & { moreShifts?: ShiftWindow[] }>(
  policy: P,
  punchIn: Date | null | undefined,
  location?: string | null,
): P {
  const more = policy.moreShifts ?? [];
  if (more.length === 0) return policy;
  const named = more.filter((w) => (w.locations ?? []).length > 0 && !!location && w.locations!.includes(location));
  const windows = named.length > 0
    ? named
    : [{ startTime: policy.startTime, endTime: policy.endTime }, ...more.filter((w) => (w.locations ?? []).length === 0)];
  if (!punchIn) return windows[0].startTime === policy.startTime && windows[0].endTime === policy.endTime ? policy : { ...policy, startTime: windows[0].startTime, endTime: windows[0].endTime };
  const office = new Date(punchIn.getTime() + OFFICE_OFFSET_MS);
  const at = office.getUTCHours() * 60 + office.getUTCMinutes();
  const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
  const gap = (start: string) => { const d = Math.abs(at - minutesOf(start)); return Math.min(d, 1440 - d); };
  let best = windows[0];
  for (const w of windows) if (gap(w.startTime) < gap(best.startTime)) best = w;
  if (best.startTime === policy.startTime && best.endTime === policy.endTime) return policy;
  return { ...policy, startTime: best.startTime, endTime: best.endTime };
}

/** Two taps this close together are one tap the device recorded twice. */
const ONE_TAP_MS = 60_000;

/**
 * The pair as it should be read, whatever order the device filed it in.
 *
 * A signed difference gets three things a biometric import does wrong. It can
 * file the two punches the wrong way round, so a 08:56→18:19 morning arrives
 * as in 18:19, out 08:56 and grades as minus nine hours — a half day. On an
 * overnight shift it can file the post-midnight punch-out under the same date
 * as its punch-in, which is the same negative for the opposite reason. And it
 * can record one tap as both punches, a day of zero hours. So: on a day shift
 * a reversed pair is swapped back; on an overnight shift it rolls over
 * midnight; and an identical pair is one punch — a missing punch-out, not a
 * short day.
 */
export function normalisePunches(
  policy: Pick<ShiftPolicyRules, 'startTime' | 'endTime'>,
  punchIn: Date | null,
  punchOut: Date | null,
): { punchIn: Date | null; punchOut: Date | null } {
  if (!punchIn || !punchOut) return { punchIn, punchOut };
  const diff = punchOut.getTime() - punchIn.getTime();
  if (Math.abs(diff) < ONE_TAP_MS) return { punchIn, punchOut: null };
  if (diff > 0) return { punchIn, punchOut };
  // An end at or before the start is how the policy says the shift runs overnight.
  const overnight = policy.endTime <= policy.startTime;
  if (overnight) return { punchIn, punchOut: new Date(punchOut.getTime() + DAY_MS) };
  return { punchIn: punchOut, punchOut: punchIn };
}

/** The day types HR's outcome names correspond to. */
const OUTCOME_DAY_TYPES: Record<string, RegularizationDayType> = {
  'Full day': 'full_day',
  'Half day': 'half_day',
  Leave: 'leave',
};

/**
 * What this day may be asked to become.
 *
 * A half day has exactly one answer — a full day — and it is not HR's to
 * change: there is nothing else a half day could be disputed as. An absent day
 * is the configurable one, since the reason it was absent decides whether it
 * should become a worked day or count against leave. A day already marked
 * present can only be argued down, so a full day is not on offer.
 */
export function correctionOutcomesFor(
  mark: DayMark,
  absentOutcomes: string[],
): RegularizationDayType[] {
  const allowed =
    mark === 'Half Day'
      ? HALF_DAY_CORRECTION_OUTCOMES
      : mark === 'Absent'
        ? absentOutcomes
        : absentOutcomes.filter((outcome) => outcome !== 'Full day');
  return allowed
    .map((outcome) => OUTCOME_DAY_TYPES[outcome])
    .filter((dayType): dayType is RegularizationDayType => Boolean(dayType));
}

/**
 * Raise a correction for a day.
 *
 * Current clients say what the day *should be* — a day type a manager can
 * actually vouch for. Versions already on the stores instead send the punch
 * times the person believed they worked, and know nothing about day types, so
 * those are still accepted and stored in the deprecated punch fields. One
 * backend serves both: a request carrying neither is the only one refused.
 */
export async function requestRegularization(
  userId: string,
  input: {
    workDate?: string;
    dayType?: string;
    note?: string;
    /** @deprecated Sent by app versions that predate day types. */
    punchIn?: string;
    /** @deprecated */
    punchOut?: string;
  },
) {
  const workDate = input.workDate ?? '';
  const date = parseDate(workDate, 'workDate');
  const today = new Date();
  const todayText = today.toISOString().slice(0, 10);
  if (workDate > todayText) throw new AttendanceError(400, 'Future dates cannot be regularized');
  // Both limits come from the policy HR saved — how far back a correction may
  // reach, and which of the four day outcomes may be corrected at all. Read as
  // of the day being corrected: it is that day's shift that says whether it
  // needed two punches, not whichever shift they are on now.
  const [policy, employee] = await Promise.all([policyForUser(userId, workDate), users().findOne({ userId })]);
  const correction = policy.correction;
  // A temporary grant on the person (User.correctionGrant) may reach further back than the shift.
  const windowDays = correctionWindowDays(correction.backdateDays, employee?.correctionGrant, todayText);
  if (daysBetween(date, new Date(`${todayText}T00:00:00.000Z`)) > windowDays) {
    throw new AttendanceError(
      400,
      `Regularization can be raised up to ${windowDays} days back`,
    );
  }
  const requestedDayType = (input.dayType ?? '').trim() as RegularizationDayType;
  const legacyPunchIn = parsePunch(input.punchIn, 'punchIn');
  const legacyPunchOut = parsePunch(input.punchOut, 'punchOut');
  const hasDayType = REGULARIZATION_DAY_TYPES.includes(requestedDayType);
  if (!hasDayType) {
    // An older client sends punch times and no day type. Refuse only when it
    // sent neither — an empty request is a bug on any version.
    if (!legacyPunchIn && !legacyPunchOut) {
      throw new AttendanceError(400, 'Choose what this day should be');
    }
    if (input.dayType?.trim()) {
      throw new AttendanceError(400, 'Choose what this day should be');
    }
    if (legacyPunchIn && legacyPunchOut && legacyPunchOut <= legacyPunchIn) {
      throw new AttendanceError(400, 'Punch-out must be after punch-in');
    }
  }
  const note = (input.note ?? '').trim();
  if (note.length > 500) throw new AttendanceError(400, 'Note cannot exceed 500 characters');

  if (!employee?.employeeId) throw new AttendanceError(409, 'Employee ID is not configured');
  // The times worked, beside the day type, where the company has switched it on.
  const timesGiven = hasDayType && Boolean(legacyPunchIn || legacyPunchOut);
  if (timesGiven) {
    const company = employee.org
      ? await companies().findOne({ id: employee.org }, { projection: { _id: 0, features: 1 } })
      : null;
    if (company?.features?.correctionTimes !== true) {
      throw new AttendanceError(403, 'Your company does not take punch times with a correction');
    }
    checkCorrectionTimes(workDate, legacyPunchIn, legacyPunchOut, today);
  }
  // No manager, or one who has left: HR decides it from the dashboard (approver.ts).
  const correctionApprover = await activeManagerId(employee);
  // Nothing to correct on a day nobody was due to work: a week-off or a
  // company holiday that was worked is an overtime claim, not a correction.
  if (await isNonWorkingDay(policy.weeklyOff, employee, date)) {
    throw new AttendanceError(
      400,
      'This day is a week-off or a company holiday — claim overtime instead',
    );
  }
  // What the day actually looks like decides whether it can be corrected: HR
  // switches each of the four outcomes on or off under Attendance correction.
  const record = await attendanceRecords().findOne({ employeeId: employee.employeeId, workDate });
  const trigger =
    correction.punchMode === 'Single punch'
      ? record?.punchIn
        ? 'Both punches present'
        : 'Both punches missing'
      : correctionTriggerFor(record?.punchIn ?? null, record?.punchOut ?? null);
  if (!correction.triggers.includes(trigger)) {
    throw new AttendanceError(
      400,
      `${trigger} cannot be regularized — your company does not allow a correction for this case`,
    );
  }
  // What the day is marked as decides what it may be asked to become. Without
  // this the app's choices were advisory: a request for anything at all went
  // through, whatever HR had allowed.
  if (hasDayType) {
    const mark = markForDay(shiftFor(policy, record?.punchIn ?? null, employee.location), record?.punchIn ?? null, record?.punchOut ?? null);
    const allowed = correctionOutcomesFor(mark, policy.correction.absentOutcomes ?? []);
    // A claim about where the day was worked is always permitted.
    // Where the day was worked, rather than what it counts as, so these sit
    // outside HR's outcome list — a manager vouches for them either way.
    const aboutPlace =
      requestedDayType === 'wfh' ||
      requestedDayType === 'client_visit' ||
      requestedDayType === 'office_visit';
    if (!aboutPlace && !allowed.includes(requestedDayType)) {
      throw new AttendanceError(
        400,
        allowed.length === 0
          ? 'Your company does not allow this day to be changed'
          : `This day can only be raised as: ${allowed
              .map((dayType) => DAY_TYPE_LABELS[dayType] ?? dayType)
              .join(', ')}`,
      );
    }
  }
  const pending = await attendanceRegularizations().findOne({ userId, workDate, status: 'pending' });
  if (pending) throw new AttendanceError(409, 'A regularization request is already pending for this date');
  const createdAt = new Date();
  // Whichever shape the request arrived in is what gets stored: a day type (with
  // the times worked, where the company takes them), or the punch times an older
  // client asked for.
  const requested = hasDayType
    ? {
        requestedDayType,
        ...(timesGiven && legacyPunchIn ? { punchIn: legacyPunchIn } : {}),
        ...(timesGiven && legacyPunchOut ? { punchOut: legacyPunchOut } : {}),
      }
    : { punchIn: legacyPunchIn, punchOut: legacyPunchOut };
  const result = await attendanceRegularizations().insertOne({
    userId, employeeId: employee.employeeId, managerUserId: correctionApprover,
    workDate, ...requested, note, status: 'pending', createdAt,
  });
  await notifyCorrectionSubmitted({ employeeUserId: userId, requestId: String(result.insertedId), workDate, reason: note });
  return toRegularizationView({
    _id: result.insertedId, userId, employeeId: employee.employeeId,
    managerUserId: correctionApprover, workDate, ...requested, note,
    status: 'pending', createdAt,
  });
}

export async function getTeamMemberAttendance(
  managerUserId: string,
  employeeUserId: string,
  fromInput: string,
  toInput: string,
) {
  const employee = await users().findOne({ userId: employeeUserId });
  if (!employee) throw new AttendanceError(404, 'Employee not found');
  // A colleague's month is open to the whole company — the profile shows
  // everyone's attendance — but never across orgs.
  const viewer = await users().findOne({ userId: managerUserId }, { projection: { org: 1 } });
  const sameOrg = Boolean(viewer && employee.org && viewer.org === employee.org);
  if (!sameOrg && !(await managesUpTheChain(managerUserId, employee))) {
    throw new AttendanceError(403, "Not authorized to view this employee's attendance");
  }
  const attendance = await getAttendanceForEmployee(
    employeeUserId,
    employee.employeeId,
    fromInput,
    toInput,
    employee.org,
  );
  // The employee's own shift decides how their days read, and they may be on a
  // different template from the manager looking at them: their week-offs,
  // grace and hour bands, whether one punch makes the day, whether they are
  // marked present without punching at all. The whole policy goes with the
  // month so the reader's calendar is a copy of the employee's own.
  // The overtime fields are the employee's overtime template's answer (on the shift template until 7 Dec 2026).
  const shift = withOvertimeRules(await shiftPolicyFor(employeeUserId), await overtimeTemplateFor(employee));
  return {
    ...attendance,
    singlePunch: shift.correction.punchMode === 'Single punch',
    shift,
  };
}

export async function getManagerRegularizations(managerUserId: string) {
  const values = await attendanceRegularizations()
    .find({ managerUserId }).sort({ createdAt: -1 }).toArray();
  return enrichRegularizations(values);
}

/**
 * Every correction raised anywhere in the admin's org.
 *
 * The manager inbox above answers "what is waiting on me"; HR is asking "what
 * is waiting on anyone", so this is scoped by org rather than by approver.
 * Pending first, then newest, because the queue is the reason to open it.
 */
export async function listAllRegularizationsForAdmin(adminUserId: string, opts: { status?: string } = {}) {
  // The roster and its requests in one round trip, and of the roster only
  // what the rows name: the whole company's records, inline photos and all,
  // were most of this page's wait. Everyone is kept, not only those with a
  // request, since a row names its manager too.
  const { employees, rows } = await orgUsersWithRows(adminUserId, attendanceRegularizations(), {
    userFields: ['userId', 'name', 'employeeId'],
    // Only these statuses, filtered in the database (Suwi's pending lists), when asked.
    ...(opts.status ? { rowMatch: { status: opts.status } } : {}),
  });
  if (employees.length === 0) return [];
  const byUserId = new Map(employees.map((employee) => [employee.userId, employee]));
  const values = sortLikeMongo(rows, [['status', -1], ['createdAt', -1]]);
  // The people behind the rows, with their faces, are read beside their punches.
  const enriched = await enrichRegularizations(values);
  // HR is looking across managers, so each row has to say whose call it is.
  return enriched.map((value) => ({
    ...value,
    manager: (value.managerUserId ? byUserId.get(value.managerUserId)?.name : undefined) ?? (value.managerUserId ? '' : 'HR'),
    employeeCode: byUserId.get(value.userId)?.employeeId ?? value.employeeId,
  }));
}

/** Drop the kept Punch log / out-of-location answers of this person's company (swr-cache). */
async function forgetTimeOfficeFor(userId: string): Promise<void> {
  const org = (await users().findOne({ userId }, { projection: { _id: 0, org: 1 } }))?.org;
  // Not Suwi's company bundle: the decision's write hook patches it (lifecycle/readCache.ts).
  if (org) forgetSwrExcept(org, ['suwi-org-data']);
}

export async function decideRegularization(
  managerUserId: string, id: string, input: { decision?: string; managerNote?: string },
) {
  if (!ObjectId.isValid(id)) throw new AttendanceError(400, 'Invalid request ID');
  const decision = (input.decision ?? '').trim() as RegularizationStatus;
  if (!decisions.has(decision)) throw new AttendanceError(400, 'Decision must be approved or declined');
  const managerNote = (input.managerNote ?? '').trim();
  if (managerNote.length > 500) throw new AttendanceError(400, 'Manager note cannot exceed 500 characters');
  // Who signs off a correction is decided by the policy that governs this
  // employee — their shift template's, or the org's.
  const pending = await attendanceRegularizations().findOne({ _id: new ObjectId(id) });
  if (pending) {
    const rules = await approvalRulesFor(pending.userId, 'correction');
    if (!managerMayDecide(rules.approver)) {
      throw new AttendanceError(
        403,
        `Attendance corrections are approved by ${rules.approver}, not by the reporting manager`,
      );
    }
  }

  const decidedAt = new Date();
  const result = await attendanceRegularizations().findOneAndUpdate(
    { _id: new ObjectId(id), managerUserId, status: 'pending' },
    {
      $set: {
        status: decision, managerNote, decidedAt, decidedByUserId: managerUserId, decidedByRole: 'manager' as const,
      },
    },
    { returnDocument: 'after' },
  );
  if (!result) throw new AttendanceError(404, 'Pending regularization request not found');

  await applyRegularizationDecision(result, decision, decidedAt, managerNote);
  // A decided request shows on the Time office pages at once, not after their cache's minute.
  await forgetTimeOfficeFor(result.userId);
  return (await enrichRegularizations([result]))[0];
}

/**
 * Dashboard override for a correction.
 *
 * HR settles requests across the whole org, so this matches on the request
 * rather than on the approver the way the manager path does. Everything that
 * follows an approval — the attendance record, the employee's notification —
 * is the same work, so it runs through the same helper.
 */
export async function adminDecideRegularization(
  adminUserId: string, id: string, input: { decision?: string; managerNote?: string },
) {
  if (!ObjectId.isValid(id)) throw new AttendanceError(400, 'Invalid request ID');
  const decision = (input.decision ?? '').trim() as RegularizationStatus;
  if (!decisions.has(decision)) throw new AttendanceError(400, 'Decision must be approved or declined');
  const managerNote = (input.managerNote ?? '').trim();
  if (managerNote.length > 500) throw new AttendanceError(400, 'Manager note cannot exceed 500 characters');

  const pending = await attendanceRegularizations().findOne({ _id: new ObjectId(id) });
  if (!pending) throw new AttendanceError(404, 'Correction request not found');
  if (pending.userId === adminUserId) {
    throw new AttendanceError(403, 'You cannot override your own request');
  }
  // Same org check the other dashboard overrides make: an admin decides for
  // their own company and nobody else's.
  const employees = await orgUsers(adminUserId, ['userId']);
  if (!employees.some((employee) => employee.userId === pending.userId)) {
    throw new AttendanceError(404, 'Correction request not found');
  }
  // A decided request stays decided, unless the company lets HR change decisions (features.hrChangesDecisions).
  const changing = pending.status !== 'pending';
  if (changing) {
    const refusal = await changeRefusal(adminUserId, pending.status, decision, managerNote);
    if (refusal) throw new AttendanceError(refusal.startsWith('needs') ? 400 : 409, `Correction request ${refusal === 'already been decided' ? 'has already been decided' : refusal}`);
    // An approval is taken back only when the day can be put back as it was before it.
    if (pending.status === 'approved') {
      const why = await cannotUndoApproval(pending);
      if (why) throw new AttendanceError(409, why);
    }
  }

  const decidedAt = new Date();
  const result = await attendanceRegularizations().findOneAndUpdate(
    { _id: new ObjectId(id), status: pending.status },
    {
      $set: {
        status: decision, managerNote, decidedAt, decidedByUserId: adminUserId, decidedByRole: 'admin' as const,
      },
      ...(changing
        ? { $push: { decisionChanges: changeOf(pending.status, decision, adminUserId, decidedAt, managerNote, { decidedByUserId: pending.decidedByUserId, decidedByRole: pending.decidedByRole, decidedAt: pending.decidedAt, note: pending.managerNote }) } }
        : {}),
    },
    { returnDocument: 'after' },
  );
  if (!result) throw new AttendanceError(409, 'Correction request has already been decided');

  // An approval changed to declined: the day goes back to what it was before the approval wrote to it.
  if (changing && pending.status === 'approved') await undoApproval(pending);
  await applyRegularizationDecision(result, decision, decidedAt, managerNote);
  // A decided request shows on the Time office pages at once, not after their cache's minute.
  await forgetTimeOfficeFor(result.userId);
  return (await enrichRegularizations([result]))[0];
}

/** The day's punch record as it stood before an approval wrote to it (kept on the request from 1 Jan 2027). */
type DayBefore = { exists: boolean; record?: Record<string, unknown> };

/** The approval wrote the whole record itself: nothing was there before it. */
const madeByApproval = (day: { sourceKey?: string } | null) => String(day?.sourceKey ?? '').startsWith('regularization|');

/**
 * Why an approved request's effect on the day cannot be taken back, or null when it can. With the day kept
 * from before the approval it always can. Without it (approved before that was kept): when the approval made the
 * day's record itself, or it is an out-of-location punch whose punch-in is the approved one.
 */
async function cannotUndoApproval(request: AttendanceRegularization): Promise<string | null> {
  if ((request as { dayBefore?: DayBefore }).dayBefore) return null;
  const day = await attendanceRecords().findOne({ employeeId: request.employeeId, workDate: request.workDate }, { projection: { _id: 0, sourceKey: 1, punchIn: 1 } });
  if (!day || madeByApproval(day)) return null;
  if (request.kind === 'out_of_location' && request.outsideLocation && day.punchIn && +new Date(day.punchIn) === +new Date(request.outsideLocation.at)) return null;
  return "This was approved before the day's earlier punches were kept, so it cannot be put back from here: mark the day on the employee's calendar instead";
}

/** Puts the day back as it was before the approval (see cannotUndoApproval for when that is known). */
async function undoApproval(request: AttendanceRegularization): Promise<void> {
  const key = { employeeId: request.employeeId, workDate: request.workDate };
  const before = (request as { dayBefore?: DayBefore }).dayBefore;
  if (before?.exists && before.record) {
    await attendanceRecords().replaceOne(key, { ...before.record, updatedAt: new Date() } as never, { upsert: true });
    return;
  }
  // Nothing before the approval (kept so, or the approval made the record, or the approved out-of-location punch-in).
  await attendanceRecords().deleteOne(key);
}

/** The work an approved or declined correction sets off, whoever decided it. */
async function applyRegularizationDecision(
  result: AttendanceRegularization,
  decision: RegularizationStatus,
  decidedAt: Date,
  managerNote: string,
) {
  if (decision === 'approved') {
    // The day as it stands now is kept on the request, so a changed decision can put it back (HR changes decisions).
    const dayNow = await attendanceRecords().findOne({ employeeId: result.employeeId, workDate: result.workDate }, { projection: { _id: 0 } });
    const requestId = (result as { _id?: ObjectId })._id;
    if (requestId) {
      await attendanceRegularizations().updateOne({ _id: requestId }, { $set: { dayBefore: dayNow ? { exists: true, record: dayNow } : { exists: false } } } as never);
    }
    // Fold the decision into the canonical attendance record so the employee's
    // calendar reflects what was approved, not just the request. Corrections
    // raised before day types still carry punch times, so both are applied.
    const punchUpdate: Record<string, Date | RegularizationDayType> = { updatedAt: decidedAt };
    // An out-of-location day is not invented from the shift's hours: the
    // employee punched in for real, and the punch-out is theirs to take. Only
    // a correction fills the day with the shift's window.
    if (result.requestedDayType && result.kind !== 'out_of_location') {
      punchUpdate.dayType = result.requestedDayType;
      // An approved day is a worked day, so it gets the shift's own hours
      // rather than staying blank: the calendar showed "-" against a day the
      // manager had just confirmed was worked.
      // The hours belong to the shift that covered the corrected day.
      const shift = await policyForUser(result.userId, result.workDate);
      const window = punchWindowFor(result.requestedDayType, result.workDate, shift);
      if (window) {
        punchUpdate.punchIn = window.punchIn;
        punchUpdate.punchOut = window.punchOut;
      }
    }
    // Times the person gave with a day type are what they worked: the one not
    // given stays the punch the day already has, not the shift's hours.
    if (result.requestedDayType && result.kind !== 'out_of_location' && (result.punchIn || result.punchOut)) {
      const day = await attendanceRecords().findOne(
        { employeeId: result.employeeId, workDate: result.workDate },
        { projection: { _id: 0, punchIn: 1, punchOut: 1 } },
      );
      if (!result.punchIn && day?.punchIn) punchUpdate.punchIn = day.punchIn;
      if (!result.punchOut && day?.punchOut) punchUpdate.punchOut = day.punchOut;
    }
    if (result.punchIn) punchUpdate.punchIn = result.punchIn;
    if (result.punchOut) punchUpdate.punchOut = result.punchOut;
    // An approved out-of-location day keeps where it was worked from, and the
    // punch the employee actually took, so HR's view of the day is the truth.
    const outside = result.kind === 'out_of_location' && result.outsideLocation
      ? {
          outsideLocation: result.outsideLocation, punchIn: result.outsideLocation.at, dayType: result.requestedDayType ?? 'full_day',
          ...(result.punchInFace ? { punchInFace: result.punchInFace } : {}),
        }
      : {};
    await attendanceRecords().updateOne(
      { employeeId: result.employeeId, workDate: result.workDate },
      {
        // updatedAt too: the Punch log reloads only the rows changed since its last read.
        $set: { employeeId: result.employeeId, userId: result.userId, workDate: result.workDate, ...punchUpdate, ...outside, updatedAt: decidedAt },
        $setOnInsert: {
          source: 'manual',
          sourceKey: `regularization|${result.employeeId}|${result.workDate}`,
          importedAt: decidedAt,
        },
      },
      { upsert: true },
    );
  }

  if (result.kind === 'out_of_location') {
    await notifyOutOfLocationDecided({
      employeeUserId: result.userId,
      workDate: result.workDate,
      reason: result.outsideLocation?.reason ?? '',
      approved: decision === 'approved',
      comment: managerNote,
      decidedByUserId: result.decidedByUserId,
    });
    return;
  }
  await notifyCorrectionDecided({
    employeeUserId: result.userId,
    workDate: result.workDate,
    approved: decision === 'approved',
    comment: managerNote,
    decidedByUserId: result.decidedByUserId,
  });
}

async function enrichRegularizations(
  values: AttendanceRegularization[],
  /** The people behind the rows, when the caller has already read them. */
  known?: Map<string, User>,
) {
  const userIds = [...new Set(values.map((value) => value.userId))];
  const employeeIds = [...new Set(values.map((value) => value.employeeId))];
  // Only the days the requests are about: every punch these people ever
  // made used to come back, to be looked up by a handful of dates.
  const workDates = [...new Set(values.map((value) => value.workDate))];
  const knownRows = known && userIds.every((id) => known.has(id)) ? userIds.map((id) => known.get(id)!) : null;
  const [employeeRows, punchRows] = await Promise.all([
    knownRows ??
      users()
        .find({ userId: { $in: userIds } })
        // The photo fields come too, or the row resolves a face it never read.
        .project<Pick<User, 'userId' | 'name' | 'department' | 'profilePhotoKey' | 'profilePhotoUrl'>>({
          userId: 1, name: 1, department: 1, profilePhotoKey: 1, profilePhotoUrl: 1,
        })
        .toArray(),
    values.length === 0
      ? []
      : attendanceRecords()
          .find({ employeeId: { $in: employeeIds }, workDate: { $in: workDates } })
          .project<Pick<AttendanceRecord, 'employeeId' | 'workDate' | 'punchIn' | 'punchOut'>>({
            _id: 0, employeeId: 1, workDate: 1, punchIn: 1, punchOut: 1,
          })
          .toArray(),
  ]);
  const employeeById = new Map(employeeRows.map((value) => [value.userId, value]));
  const punchByKey = new Map(punchRows.map((value) => [`${value.employeeId}|${value.workDate}`, value]));
  const photoByUser = new Map(
    await Promise.all(
      employeeRows.map(
        async (row) => [row.userId, await resolveProfilePhoto(row)] as [string, string | undefined],
      ),
    ),
  );
  return values.map((value) => {
    const employee = employeeById.get(value.userId);
    const punch = punchByKey.get(`${value.employeeId}|${value.workDate}`);
    return {
      ...toRegularizationView(value),
      employee: {
        name: employee?.name ?? 'Employee',
        department: employee?.department ?? 'Team',
        // Their own face on the request card, where they have set one.
        photoUrl: photoByUser.get(value.userId),
      },
      // What the device actually recorded, so the manager can compare it with
      // the requested times carried by the request itself.
      punchIn: punch?.punchIn?.toISOString(),
      punchOut: punch?.punchOut?.toISOString(),
    };
  });
}

/**
 * A corrected punch arrives as an ISO instant from the client. It must land on
 * the work date being corrected, so a mistyped day can't be smuggled through.
 */
/**
 * A punch time from an app version that predates day types. Kept only so those
 * builds keep working against this backend — nothing sends these any more.
 */
/**
 * Times given with a correction must belong to the day: the punch-in on the day
 * itself (office time), the punch-out after it and at most a day later (a night
 * shift ends the next morning), neither in the future.
 */
function checkCorrectionTimes(workDate: string, punchIn: Date | undefined, punchOut: Date | undefined, now: Date) {
  const dayStart = new Date(`${workDate}T00:00:00.000${SHIFT_UTC_OFFSET}`).getTime();
  if (punchIn) {
    const at = punchIn.getTime();
    if (at < dayStart || at >= dayStart + DAY_MS) throw new AttendanceError(400, 'The punch-in must be on the day being corrected');
    if (at > now.getTime()) throw new AttendanceError(400, 'The punch-in cannot be in the future');
  }
  if (punchOut) {
    const at = punchOut.getTime();
    if (at <= dayStart || at > dayStart + 2 * DAY_MS) throw new AttendanceError(400, 'The punch-out must be on the day being corrected or the morning after');
    if (at > now.getTime()) throw new AttendanceError(400, 'The punch-out cannot be in the future');
    if (punchIn && at <= punchIn.getTime()) throw new AttendanceError(400, 'Punch-out must be after punch-in');
    if (punchIn && at - punchIn.getTime() > DAY_MS) throw new AttendanceError(400, 'A day cannot be longer than 24 hours');
  }
}

function parsePunch(value: string | undefined, field: string): Date | undefined {
  const raw = (value ?? '').trim();
  if (!raw) return undefined;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw new AttendanceError(400, `${field} is not a valid time`);
  }
  return parsed;
}

function parseDate(value: string, field: string): Date {
  if (!datePattern.test(value)) throw new AttendanceError(400, `${field} must use YYYY-MM-DD format`);
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new AttendanceError(400, `${field} is not a valid date`);
  }
  return parsed;
}

function daysBetween(a: Date, b: Date) { return Math.floor((b.getTime() - a.getTime()) / 86_400_000); }
function toRegularizationView(value: AttendanceRegularization) {
  const { _id, punchIn, punchOut, outsideLocation, ...rest } = value;
  const kind = value.kind ?? 'correction';
  return {
    ...rest,
    id: _id?.toHexString(),
    kind,
    // Named here, once, so the employee, the manager and HR all read the same
    // heading — and a change of wording never waits for an app release.
    title: kind === 'out_of_location'
      ? `Out of location request${outsideLocation?.reason ? ` (${outsideLocation.reason})` : ''}`
      : kind === 'face_check'
        ? (value.faceCheck?.punchType === 'out' ? 'Punch-out without face check' : 'Punch-in without face check')
        : 'Attendance correction',
    outsideLocation: outsideLocationView(outsideLocation),
    requestedPunchIn: punchIn?.toISOString(),
    requestedPunchOut: punchOut?.toISOString(),
  };
}

/**
 * Every punch taken away from an office in the admin's org, in a date range:
 * the days HR's policy marked present with a remark, and the requests that
 * went to a manager, whatever became of them. Newest first.
 */
export async function listOutOfLocationForAdmin(adminUserId: string, fromInput: string, toInput: string) {
  const from = parseDate(fromInput, 'from');
  const to = parseDate(toInput, 'to');
  if (to < from) throw new AttendanceError(400, 'to cannot be before from');
  if (daysBetween(from, to) > 366) throw new AttendanceError(400, 'Date range cannot exceed a year');
  // Only what `who` below names.
  const employees = await orgUsers(adminUserId, ['userId', 'name', 'employeeId', 'department', 'managerUserId']);
  if (employees.length === 0) return [];
  const byUserId = new Map(employees.map((employee) => [employee.userId, employee]));
  const userIds = employees.map((employee) => employee.userId);
  const [records, requests] = await Promise.all([
    attendanceRecords()
      .find({ userId: { $in: userIds }, workDate: { $gte: fromInput, $lte: toInput }, outsideLocation: { $exists: true } })
      .toArray(),
    attendanceRegularizations()
      .find({ userId: { $in: userIds }, workDate: { $gte: fromInput, $lte: toInput }, kind: 'out_of_location' })
      .toArray(),
  ]);
  const who = (userId: string) => {
    const employee = byUserId.get(userId);
    return {
      userId,
      name: employee?.name ?? 'Employee',
      employeeCode: employee?.employeeId ?? '',
      department: employee?.department ?? '',
      manager: byUserId.get(employee?.managerUserId ?? '')?.name ?? '',
    };
  };
  // A request that was approved also wrote the record, so the record is the
  // one row for that day; the request rows cover what is pending or declined.
  const approvedDays = new Set(requests.filter((r) => r.status === 'approved').map((r) => `${r.userId}|${r.workDate}`));
  const rows = [
    ...records.map((record) => ({
      id: `record:${record._id?.toHexString()}`,
      ...who(record.userId ?? ''),
      workDate: record.workDate,
      outcome: approvedDays.has(`${record.userId}|${record.workDate}`) ? 'request' : 'present',
      status: 'approved',
      ...outsideLocationView(record.outsideLocation)!,
      decidedByRole: undefined as 'manager' | 'admin' | undefined,
      managerNote: '',
    })),
    ...requests
      .filter((r) => r.status !== 'approved')
      .map((request) => ({
        id: `request:${request._id?.toHexString()}`,
        ...who(request.userId),
        workDate: request.workDate,
        outcome: 'request',
        status: request.status,
        ...outsideLocationView(request.outsideLocation)!,
        decidedByRole: request.decidedByRole,
        managerNote: request.managerNote ?? '',
      })),
  ];
  return rows.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

/**
 * Wall-clock offset the shift times are written in. The rest of the product
 * already assumes India (see the daily lifecycle job), and a shift saved as
 * "09:00" means nine in the morning where the office is, not nine UTC.
 */

/**
 * The hours an approved correction records for the day.
 *
 * Full day and work-from-home both take the whole shift; a half day runs from
 * the shift's start for as long as the policy says a half day lasts. Leave
 * records no hours at all — it is time off, not time worked.
 */
function punchWindowFor(
  dayType: RegularizationDayType,
  workDate: string,
  shift: { startTime: string; endTime: string; minHalfDayHours: number },
): { punchIn: Date; punchOut: Date } | undefined {
  if (dayType === 'leave') return undefined;
  const at = (time: string, addDays = 0) => {
    // Built from the calendar date directly. Going through an instant and back
    // out via toISOString() lands a day early, because midnight local is the
    // previous day in UTC.
    const [year, month, day] = workDate.split('-').map(Number);
    const base = new Date(Date.UTC(year, month - 1, day + addDays));
    return new Date(
      `${base.toISOString().slice(0, 10)}T${time}:00.000${SHIFT_UTC_OFFSET}`,
    );
  };
  const punchIn = at(shift.startTime);
  if (dayType === 'half_day') {
    const hours = shift.minHalfDayHours > 0 ? shift.minHalfDayHours : 4;
    return {
      punchIn,
      punchOut: new Date(punchIn.getTime() + hours * 60 * 60 * 1000),
    };
  }
  // An end at or before the start means the shift runs into the next day.
  const overnight = shift.endTime <= shift.startTime;
  return { punchIn, punchOut: at(shift.endTime, overnight ? 1 : 0) };
}

/**
 * Where a punch from here would land, without punching: the app's location
 * step (Figma 4309:24713) shows "You're inside the office area" and only then
 * opens Face ID, so it asks first. Read-only: nothing is written, no face
 * token is spent, and the punch itself is still judged on its own reading —
 * this answer is only what the screen says next.
 */
export async function checkPunchLocation(
  userId: string,
  reading?: { latitude: number; longitude: number; accuracy?: number; mocked?: boolean },
) {
  const employee = requestViewer(userId) ?? (await users().findOne({ userId }, { projection: { _id: 0, org: 1 } }));
  const org = employee?.org ?? '';
  const [policy, orgOffices] = await Promise.all([
    policyForUser(userId),
    org ? offices().find({ org, active: true }).toArray() : Promise.resolve([]),
  ]);
  const geofenced = policy.correction.punchFormat === 'Geotag (powered by Sowaka)' && orgOffices.length > 0;
  if (!geofenced) return { geofenced: false, inside: true as const };
  if (!reading) {
    throw new AttendanceError(428, 'Location is required to punch. Turn location on and try again.');
  }
  const verdict = await locateForPunch(org, reading, orgOffices);
  const location = punchLocationFrom(reading, verdict);
  const office = verdict.office ? officeView(verdict.office) : undefined;
  if (verdict.inside) return { geofenced: true, inside: true as const, office, location };
  if (verdict.reason === 'inaccurate') {
    return {
      geofenced: true, inside: false as const, inaccurate: true, office, location,
      message: 'Your location is not precise enough yet. Move near a window and try again.',
    };
  }
  const rules = policy.correction.outsideLocation;
  return {
    geofenced: true, inside: false as const, office, location,
    message: 'You are outside the approved attendance area.',
    outsideLocation: { outcome: rules.outcome, reasons: rules.reasons },
  };
}

/**
 * The offices this employee may punch from, for the app to show before anyone
 * slides the control. An empty list means their org is not geofenced.
 */
export async function punchOfficesFor(userId: string) {
  const employee = await users().findOne({ userId });
  const org = employee?.org ?? '';
  if (!org) return [];
  const sites = await offices().find({ org, active: true }).toArray();
  return sites.map(officeView);
}

export class AttendanceError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    /**
     * Extra the client can act on — for a refused punch, the office it was
     * measured against and how far away the reading was, so the screen can say
     * where you are rather than only that you are not there.
     */
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

/**
 * Whether the viewer sits anywhere above this employee's reporting line — a
 * direct report, or a report of a report. A peer or one's own manager is not
 * the viewer's to see, so the Team tab offers no calendar for them.
 */
async function managesUpTheChain(viewerId: string, employee: { managerUserId?: string }): Promise<boolean> {
  const seen = new Set<string>();
  let managerId = employee.managerUserId;
  while (managerId && !seen.has(managerId)) {
    if (managerId === viewerId) return true;
    seen.add(managerId);
    const manager = await users().findOne({ userId: managerId }, { projection: { managerUserId: 1 } });
    managerId = manager?.managerUserId;
  }
  return false;
}
