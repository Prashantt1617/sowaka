import { scopedUserIds } from './manager-scope';
import { attendanceMarkRemovals, attendanceOverrides, attendanceRecords, holidays, leaves, shiftAssignments, shiftTemplates, users } from '../config/db';
import { requestViewer } from '../middleware/request-viewer';
import { AttendanceMarkRemoval, AttendanceOverride, AttendanceRecord, HrDayStatus } from '../models/attendance.model';
import type { Holiday } from '../models/holiday.model';
import { Leave } from '../models/leave.model';
import { DayMark, OrgShiftPolicy, PunchFormat, ShiftAssignment, ShiftTemplate, isUnpaidLeaveType } from '../models/shift.model';
import { User } from '../models/user.model';
import { getOrgShiftPolicy, isWeekOffDay, onShiftSetupChanged } from './shift.service';
import { SHIFT_UTC_OFFSET, markForDay, minutesAfterShiftStart, minutesBeforeShiftEnd, normalisePunches, shiftFor } from './attendance.service';
import { holidayAppliesTo, holidaysForUser } from './holiday.service';

/**
 * Reports › Attendance — how a date range actually went, one graded row per
 * employee per working day.
 *
 * Every employee-day in the range is graded once, against the policy that
 * governs *that* employee: the template assigned to them, or the org's if they
 * are on none. That is the same rule `policyForUser` applies one person at a
 * time; this loads the templates and the org policy once and grades everyone
 * against them, because a month for two hundred people is sixty thousand days
 * and a query each would be unusable.
 *
 * Days nobody was due to work — week-offs and their location's holidays — are
 * not graded at all. Counting them as absent is the mistake that makes every
 * attendance report read as a disaster.
 *
 * The answer is compact on purpose: who each person is goes once, in
 * `people`, and each day is a short tuple pointing at them. A month for a
 * large org is a few thousand tuples rather than a megabyte of repeated names,
 * and the dashboard does its own counting, which is instant.
 */

/**
 * What a graded day came out as.
 *
 * 'unpaid_leave' is an approved day of a leave-without-pay type: off, owing
 * nothing to correct, and loss of pay — so it is neither 'on_leave' (paid) nor
 * 'absent' (a gap). Every reader that counts days names it on its own.
 */
export type DayStatus = 'present' | 'half_day' | 'missed_punch' | 'on_leave' | 'unpaid_leave' | 'absent';

export type ReportPerson = {
  name: string;
  employeeId: string;
  department: string;
  location: string;
  /** The shift template governing them, or null when they follow the org policy. */
  template: string | null;
  punchFormat: PunchFormat;
  /** Who they report to, by name; empty at the top of the tree. */
  manager: string;
  /** Their shift at the end of the range, HH:MM in office time. */
  shiftStart: string;
  shiftEnd: string;
  /** Minutes after the start before a punch-in is late; null when nobody on it is marked late. */
  lateGraceMinutes: number | null;
};

/**
 * One graded day: [userId, date, status, lateByMinutes, punchIn, punchOut, leaveType, source, earlyByMinutes, shiftRunning?].
 * `lateByMinutes` and `earlyByMinutes` are 0 when they were within grace;
 * times are ISO strings or null.
 *
 * `shiftRunning` is 1 on a day whose shift has not ended yet and whose
 * punches are still incomplete — today, mostly. The status stays what the
 * punches so far grade to (payroll and Suwi read it unchanged); the flag lets
 * the dashboard say "not punched in yet" instead of "missed punch" while the
 * punch can still come. Left off every other day, so older readers see the
 * same nine fields.
 */
export type ReportDay = [string, string, DayStatus, number, string | null, string | null, string | null, string | null, number, 1?];

export type AttendanceReport = {
  from: string;
  to: string;
  departments: string[];
  templates: string[];
  leaveTypes: string[];
  punchFormats: string[];
  managers: string[];
  people: Record<string, ReportPerson>;
  days: ReportDay[];
  /**
   * The days in the range each person did not owe, which `days` leaves out:
   * [userId, date, 'week_off' | 'holiday'], HR's own such marks included.
   * Only the dashboard's week grid reads it; payroll and Suwi grade `days`.
   */
  /** [userId, date, kind, note?]: the note is what a company's register wrote for the day ("Comp-off"). */
  offDays: ([string, string, 'week_off' | 'holiday'] | [string, string, 'week_off' | 'holiday', string])[];
  /** `userId|date` of the leave days in `days` (paid or unpaid) that were half a day off. */
  halfDayLeave: string[];
  /**
   * `userId|date` of the absent and half-day marks in `days` that HR or a company's register put on the person's
   * own week off or holiday. Payroll reads it: for someone paid on working days such a day is not in their month,
   * so it is not loss of pay, and it still counts as an off day between two absences (sandwich leave).
   */
  markedOnOff?: string[];
};

export class ReportError extends Error {
  constructor(public readonly statusCode: number, message: string) {
    super(message);
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
/** Rows per cursor round trip. The default of a hundred turns a month into dozens of trips. */
const BATCH = 10_000;

/** A date-only UTC instant for a YYYY-MM-DD, which is how work days are keyed. */
const dayOf = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const keyOf = (date: Date) => date.toISOString().slice(0, 10);

/** Minutes short of the shift's end, once the grace period is spent. */
function earlyBy(punchOut: Date, startTime: string, endTime: string, graceMinutes: number): number {
  return Math.max(0, minutesBeforeShiftEnd(punchOut, startTime, endTime) - graceMinutes);
}

/**
 * Whether the shift covering `key` is still under way: before its end in
 * office time. An end at or before the start is the next morning's.
 */
function shiftStillRunning(key: string, startTime: string, endTime: string, now: number): boolean {
  let end = new Date(`${key}T${endTime}:00.000${SHIFT_UTC_OFFSET}`).getTime();
  if (endTime <= startTime) end += DAY_MS;
  return Number.isFinite(end) && now < end;
}

/** Minutes past the shift's start, once the grace period is spent. */
function lateBy(punchIn: Date, startTime: string, graceMinutes: number): number {
  const over = minutesAfterShiftStart(punchIn, startTime) - graceMinutes;
  return over > 0 ? over : 0;
}

type Person = Pick<User, 'userId' | 'name' | 'employeeId' | 'department' | 'location' | 'branch' | 'state' | 'managerUserId' | 'joiningDate' | 'endDate'>;

/**
 * The day someone joined, 'YYYY-MM-DD': days before it are not theirs to
 * grade, and payroll counts them as before joining. One rule for both.
 */
export const joinedOn = (user: { joiningDate?: Date | string | null }): string | undefined =>
  user.joiningDate ? new Date(user.joiningDate).toISOString().slice(0, 10) : undefined;

/**
 * Their last working day, 'YYYY-MM-DD', once HR has recorded an exit: days after it are
 * not theirs either, and payroll counts them as after leaving. Mirrors joinedOn.
 */
export const leftOn = (user: { endDate?: Date | string | null }): string | undefined =>
  user.endDate ? new Date(user.endDate).toISOString().slice(0, 10) : undefined;

/** Leavers stay on the roster this long after their last working day, so past months still grade them. */
const LEAVERS_KEPT_MS = 400 * 86_400_000;

/**
 * The roster, templates and org policy change rarely and cost the most to
 * fetch — the cluster round trip for two hundred user documents was the whole
 * of the wait. They are held for a minute so moving the date range does not
 * fetch them again.
 */
/** One employee's moves between templates, newest first. */
type Timeline = { from: string; templateId: string | null }[];
type OrgSetup = {
  roster: Person[];
  templates: ShiftTemplate[];
  orgPolicy: Omit<OrgShiftPolicy, 'org' | '_id'>;
  timelines: Map<string, Timeline>;
};
const setupCache = new Map<string, { expires: number; value: OrgSetup }>();
// The roster and templates change on the order of days; assignments only take
// effect tomorrow anyway. Five minutes stale costs nothing a reader would
// notice and saves the slowest round trip the report makes.
const SETUP_TTL_MS = 5 * 60_000;
/**
 * Past its five minutes but within this, a setup is still answered at once while one read of it runs
 * behind the reader. Before, whoever came first after the five minutes waited for the company's
 * roster, templates and assignments (the p95 of a month's GET /attendance/mine, 1.3 s, and part of
 * every Payroll home), and everyone who came at the same moment read them again alongside.
 * A change that must show at once still drops the setup (dropSetup), and the next reader waits.
 */
const SETUP_STALE_MS = 15 * 60_000;
/** The read under way per org, so readers at the same moment share it. */
const setupLoads = new Map<string, Promise<OrgSetup>>();
/** Bumped by a drop: a read that began before it is not kept. */
const setupGeneration = new Map<string, number>();

function dropSetup(org: string): void {
  setupCache.delete(org);
  setupLoads.delete(org);
  setupGeneration.set(org, (setupGeneration.get(org) ?? 0) + 1);
}

// Which org an admin belongs to never changes, and looking it up was a whole
// round trip before any real work could start.
const adminOrgCache = new Map<string, { expires: number; org: string }>();
const ADMIN_ORG_TTL_MS = 10 * 60_000;

// A finished report, keyed by what defines it. Two minutes is short enough
// that a punch landing during the day shows up on the next refresh, and long
// enough that flipping between filters, tabs and pages — none of which
// re-request — never waits on the link twice.
const reportCache = new Map<string, { expires: number; value: AttendanceReport }>();
const REPORT_TTL_MS = 2 * 60_000;
/** How long past its TTL a report is still served (while one refresh runs). */
const STALE_SERVE_MS = 13 * 60_000;
const refreshingReports = new Set<string>();
/** Bumped when an org's reports are dropped or patched: a full read that began before does not land. */
const reportGeneration = new Map<string, number>();
/** A patch under way per report key (patchAttendanceReport): readers wait for it. */
const reportPatches = new Map<string, Promise<void>>();

// A template edit, an assignment or a new default has to show on the next
// refresh; a finished report for that org is just as stale as its setup.
onShiftSetupChanged((org) => {
  dropSetup(org);
  invalidateAttendanceReport(org);
});

/** Drop an org's finished reports, so the next read reflects a change at once. */
export function invalidateAttendanceReport(org: string): void {
  reportGeneration.set(org, (reportGeneration.get(org) ?? 0) + 1);
  for (const key of reportCache.keys()) if (key.startsWith(`${org}|`)) reportCache.delete(key);
}

/** The report and the roster behind it, after a change to who someone is (a joining date). */
export function invalidateAttendanceSetup(org: string): void {
  dropSetup(org);
  invalidateAttendanceReport(org);
}

/** HR's marks for these people over a range, keyed `userId|YYYY-MM-DD`. */
async function hrMarks(userIds: string[], from: string, to: string): Promise<Map<string, AttendanceOverride>> {
  if (userIds.length === 0) return new Map();
  const rows = await attendanceOverrides()
    .find({ userId: { $in: userIds }, workDate: { $gte: from, $lte: to } }, { projection: { _id: 0 } })
    .toArray();
  return new Map(rows.map((row) => [`${row.userId}|${row.workDate}`, row]));
}

/** Late or left-early marks HR took off, keyed `userId|YYYY-MM-DD`. */
async function markRemovals(userIds: string[], from: string, to: string): Promise<Map<string, AttendanceMarkRemoval>> {
  if (userIds.length === 0) return new Map();
  const rows = await attendanceMarkRemovals()
    .find({ userId: { $in: userIds }, workDate: { $gte: from, $lte: to } }, { projection: { _id: 0 } })
    .toArray();
  return new Map(rows.map((row) => [`${row.userId}|${row.workDate}`, row]));
}

/** The calendar's words for an HR mark. */
const HR_STATUS_LABEL: Record<HrDayStatus, string> = {
  present: 'Present', half_day: 'Half day', absent: 'Absent', on_leave: 'Leave', week_off: 'Week off', holiday: 'Holiday',
};
/** A Present mark HR set as worked from home. */
const HR_WFH_LABEL = 'Work from home';

async function orgSetup(org: string): Promise<OrgSetup> {
  const hit = setupCache.get(org);
  const now = Date.now();
  if (hit && hit.expires > now) return hit.value;
  if (hit && now < hit.expires + SETUP_STALE_MS) {
    void loadSetup(org).catch(() => undefined);
    return hit.value;
  }
  return loadSetup(org);
}

/** One read of the org's setup at a time; kept unless a drop came while it read. */
function loadSetup(org: string): Promise<OrgSetup> {
  const running = setupLoads.get(org);
  if (running) return running;
  const generation = setupGeneration.get(org) ?? 0;
  const load = readSetup(org).then((value) => {
    if ((setupGeneration.get(org) ?? 0) === generation) setupCache.set(org, { expires: Date.now() + SETUP_TTL_MS, value });
    return value;
  }).finally(() => {
    if (setupLoads.get(org) === load) setupLoads.delete(org);
  });
  setupLoads.set(org, load);
  return load;
}

async function readSetup(org: string): Promise<OrgSetup> {
  const [roster, templates, orgPolicy, assignments] = await Promise.all([
    users()
      .find(
        // Everyone still here, and anyone who left in the last year or so: their days up to the
        // last working day still count (a payroll run, a past month on the calendar); after it, none do.
        { org, $or: [{ lifecycleStatus: { $nin: ['offboarded', 'terminated'] } }, { endDate: { $gte: new Date(Date.now() - LEAVERS_KEPT_MS) } }] } as never,
        { projection: { _id: 0, userId: 1, name: 1, employeeId: 1, department: 1, location: 1, branch: 1, state: 1, managerUserId: 1, joiningDate: 1, endDate: 1 } },
      )
      // One batch, not a round trip per hundred rows: on a slow link the trips
      // were the whole wait, and the whole roster is a few hundred kilobytes.
      .batchSize(BATCH)
      .toArray() as Promise<Person[]>,
    // Retired and inactive ones too: a day is graded by the template that
    // covered it, whatever became of that template since.
    shiftTemplates().find({ org }).toArray(),
    getOrgShiftPolicy(org),
    // Who moved between templates and when, so a day is graded against the
    // shift that covered it rather than the one they are on today.
    shiftAssignments().find({ org }).sort({ effectiveFrom: -1 }).batchSize(BATCH).toArray(),
  ]);
  return setupOf({ roster, templates, orgPolicy, assignments });
}

/**
 * What `orgSetup` reads, for a caller that has already read it for its own
 * use (App usage reads the roster, templates and assignments anyway): the
 * org's people not offboarded, every template, the org policy, and the org's
 * assignment rows newest first.
 */
export type AttendanceSetupRows = {
  roster: Person[];
  templates: ShiftTemplate[];
  orgPolicy: Omit<OrgShiftPolicy, 'org' | '_id'>;
  assignments: Pick<ShiftAssignment, 'userId' | 'effectiveFrom' | 'templateId'>[];
};

function setupOf({ roster, templates, orgPolicy, assignments }: AttendanceSetupRows): OrgSetup {
  const timelines = new Map<string, Timeline>();
  for (const row of assignments) {
    const list = timelines.get(row.userId) ?? [];
    list.push({ from: row.effectiveFrom, templateId: row.templateId ? row.templateId.toHexString() : null });
    timelines.set(row.userId, list);
  }
  return { roster, templates, orgPolicy, timelines };
}


/**
 * The policy covering an employee on a given day, for the whole org at once.
 *
 * Built once per template, then looked up per day: a month for two hundred
 * people is sixty thousand days, and rebuilding the object each time is the
 * difference between a report and a timeout. Shared by the org report and a
 * single employee's calendar, so the two can never grade a day differently.
 */
function dayPolicyResolver({ templates, orgPolicy, timelines }: OrgSetup) {
    // Built once per template, then looked up per day: a month for two hundred
    // people is sixty thousand days, and rebuilding the object each time is the
    // difference between a report and a timeout.
    const live = templates.filter((t) => t.active && !t.deletedAt);
    const templateFor = new Map<string, ShiftTemplate>();
    for (const template of live) {
      for (const userId of template.assignedUserIds ?? []) templateFor.set(userId, template);
    }
    const build = (template: ShiftTemplate | null) => {
      const policy = {
        ...orgPolicy,
        ...(template?.policy ?? {}),
        halfDay: { ...orgPolicy.halfDay, ...(template?.policy?.halfDay ?? {}) },
      };
      const correction = {
        ...orgPolicy.correction,
        ...(template?.policy?.correction ?? {}),
        punchFormat:
          template?.punchFormat ?? template?.policy?.correction?.punchFormat ?? orgPolicy.correction.punchFormat,
        punchMode: template?.punchMode ?? template?.policy?.correction?.punchMode ?? orgPolicy.correction.punchMode,
      };
      return { ...policy, correction, templateName: template?.name ?? null };
    };
    const byId = new Map(templates.map((t) => [t._id!.toHexString(), t]));
    // Whoever is on no template is on the default one; the org policy only
    // answers for an org that has no default yet.
    const defaultTemplate = live.find((t) => t.isDefault) ?? null;
    const orgPolicyView = build(defaultTemplate);
    const builtFor = new Map<string, ReturnType<typeof build>>();
    const forTemplateId = (id: string | null) => {
      if (!id) return orgPolicyView;
      const cached = builtFor.get(id);
      if (cached) return cached;
      const made = build(byId.get(id) ?? null);
      builtFor.set(id, made);
      return made;
    };
    /**
     * The policy covering this employee on this date.
     *
     * The timeline is newest-first, so the first entry that starts on or before
     * the day is the one that covered it. Nobody with no timeline has ever been
     * moved, so they are graded on the template they hold now — which is how
     * their history has always read.
     */
    return (user: Person, key: string) => {
      const timeline = timelines.get(user.userId);
      if (!timeline?.length) return build(templateFor.get(user.userId) ?? defaultTemplate);
      const covering = timeline.find((entry: Timeline[number]) => entry.from <= key);
      if (!covering) return build(templateFor.get(user.userId) ?? defaultTemplate);
      return forTemplateId(covering.templateId);
    };
}

/** What grading a range reads besides the org's setup: punches, approved leave, holidays and HR's marks. */
type PunchRow = Pick<AttendanceRecord, 'userId' | 'employeeId' | 'workDate' | 'punchIn' | 'punchOut' | 'dayType' | 'source'>;
type RangeData = {
  /** Punch rows by `userId|date` and `employeeId|date`. */
  punchesBy: Map<string, PunchRow>;
  approvedLeaves: Leave[];
  holidayRows: Holiday[];
  marks: Map<string, AttendanceOverride>;
  removals: Map<string, AttendanceMarkRemoval>;
  /** How many punch rows were read, for the log. */
  records: number;
};

/** Only what grading reads off a punch row: the rest (locations, face checks, notes) is never looked at. */
const PUNCH_FIELDS = { _id: 0, userId: 1, employeeId: 1, workDate: 1, punchIn: 1, punchOut: 1, dayType: 1, source: 1 };

async function rangeData(org: string, { roster }: Pick<OrgSetup, 'roster'>, from: string, to: string): Promise<RangeData> {
  const userIds = roster.map((u) => u.userId);
  // Imported rows are keyed by employee id, app punches by user id — and an
  // employee id is only unique within an org, so both sides are scoped to this
  // roster rather than to the date alone. Only the fields grading reads come
  // back: on a slow link the bytes of every row's locations and face checks
  // were most of the wait.
  const employeeIds = roster.map((u) => u.employeeId).filter((id): id is string => !!id);
  const [records, approvedLeaves, holidayRows, marks, removals] = await Promise.all([
    attendanceRecords()
      .find(
        { workDate: { $gte: from, $lte: to }, $or: [{ userId: { $in: userIds } }, { employeeId: { $in: employeeIds } }] },
        { projection: PUNCH_FIELDS },
      )
      .batchSize(BATCH)
      .toArray() as Promise<PunchRow[]>,
    leaves()
      .find({ userId: { $in: userIds }, status: 'approved', startDate: { $lte: dayOf(to) }, endDate: { $gte: dayOf(from) } })
      .batchSize(BATCH)
      .toArray(),
    holidays().find({ org, date: { $gte: dayOf(from), $lte: dayOf(to) } }).toArray(),
    hrMarks(userIds, from, to),
    markRemovals(userIds, from, to),
  ]);
  const punchesBy: RangeData['punchesBy'] = new Map();
  for (const record of records) {
    if (record.userId) punchesBy.set(`${record.userId}|${record.workDate}`, record);
    if (record.employeeId) punchesBy.set(`${record.employeeId}|${record.workDate}`, record);
  }
  return { punchesBy, approvedLeaves, holidayRows, marks, removals, records: records.length };
}

/** One employee-day, graded: off (not owed) or a graded day. Null before they joined. */
type GradedDay =
  | { key: string; off: 'week_off' | 'holiday'; note?: string }
  | { key: string; day: ReportDay; halfDayLeave: boolean; onOff?: boolean };

/**
 * How every employee-day in a range grades, given the org's setup and the
 * range's rows. The one place a day is graded for the org report, so a
 * narrower question of the same days (who had a missed punch) gets the
 * report's answer without building the report.
 */
function dayGrader(setup: OrgSetup, { punchesBy, approvedLeaves, holidayRows, marks, removals }: RangeData) {
  const policyOn = dayPolicyResolver(setup);

  // ── holidays, by the people who observe them ──────────────────────────
  // Each person's days off come from the rule their own calendar uses
  // (holidayAppliesTo), so a holiday keyed to their work location is a
  // holiday here too, and payroll, which reads this report, does not dock it.
  const holidayDatesOf = new Map<string, Set<string>>();
  for (const user of setup.roster) {
    const observed = holidayRows.filter((holiday) => holidayAppliesTo(holiday, user));
    holidayDatesOf.set(user.userId, new Set(observed.map((holiday) => keyOf(holiday.date))));
  }
  const isHoliday = (user: Person, key: string) => holidayDatesOf.get(user.userId)?.has(key) ?? false;

  // ── leave, indexed by person ──────────────────────────────────────────
  const leavesBy = new Map<string, Leave[]>();
  for (const leave of approvedLeaves) {
    leavesBy.set(leave.userId, [...(leavesBy.get(leave.userId) ?? []), leave]);
  }
  const leaveOn = (userId: string, day: Date): Leave | undefined =>
    (leavesBy.get(userId) ?? []).find((l) => l.startDate <= day && l.endDate >= day);

  const gradeDay = (user: Person, day: Date, now: number): GradedDay | null => {
    const key = keyOf(day);
    // Before someone joined there is nothing to grade: not an absence, and
    // not loss of pay (payroll counts those days on its own).
    const joined = joinedOn(user);
    if (joined && key < joined) return null;
    // After their last working day: nothing to grade either.
    const left = leftOn(user);
    if (left && key > left) return null;
    // The shift that covered this day, which is not always today's.
    const onDay = policyOn(user, key);
    // HR's mark on the day outranks everything below it.
    const hrMark = marks.get(`${user.userId}|${key}`);
    if (hrMark) {
      // An absent or half-day mark on a day the person's own calendar has off.
      const markedOnOff = (status: string) => (status === 'absent' || status === 'half_day') && (isHoliday(user, key) || isWeekOffDay(day, onDay.weeklyOff));
      if (hrMark.status === 'week_off' || hrMark.status === 'holiday') return { key, off: hrMark.status, ...(hrMark.source === 'register' && hrMark.note ? { note: hrMark.note } : {}) };
      // The register's own day: its status, with the times written in the register.
      if (hrMark.source === 'register' && hrMark.status !== 'on_leave') {
        const record = punchesBy.get(`${user.userId}|${key}`) ?? punchesBy.get(`${user.employeeId ?? ''}|${key}`);
        return { key, day: [user.userId, key, hrMark.status, 0, record?.punchIn ? new Date(record.punchIn).toISOString() : null, record?.punchOut ? new Date(record.punchOut).toISOString() : null, hrMark.wfh ? 'Work from home' : hrMark.note ?? null, record?.source ?? null, 0], halfDayLeave: false, ...(markedOnOff(hrMark.status) ? { onOff: true } : {}) };
      }
      if (hrMark.status === 'on_leave') {
        return { key, day: [user.userId, key, hrMark.unpaid ? 'unpaid_leave' : 'on_leave', 0, null, null, hrMark.leaveType ?? (hrMark.source === 'register' && hrMark.note ? hrMark.note : 'Marked by HR'), 'hr', 0], halfDayLeave: hrMark.halfDay === true };
      }
      return { key, day: [user.userId, key, hrMark.status, 0, null, null, null, 'hr', 0], halfDayLeave: false, ...(markedOnOff(hrMark.status) ? { onOff: true } : {}) };
    }
    // Not a day they owed us, so not a day to grade.
    if (isHoliday(user, key)) return { key, off: 'holiday' };
    if (isWeekOffDay(day, onDay.weeklyOff)) return { key, off: 'week_off' };

    const leave = leaveOn(user.userId, day);
    if (leave) {
      // The shift covering the day says whether its type is paid.
      // A leave taken unpaid in its type's waiting period after joining says so itself.
      const status: DayStatus = leave.unpaid === true || isUnpaidLeaveType(onDay.leave?.types, leave.type) ? 'unpaid_leave' : 'on_leave';
      return { key, day: [user.userId, key, status, 0, null, null, leave.type, null, 0], halfDayLeave: Boolean(leave.halfDay) };
    }

    // Present by default: nobody punches, so a working day is a present day.
    if (onDay.correction.punchFormat === 'Present by default (Auto Punch)') {
      return { key, day: [user.userId, key, 'present', 0, null, null, null, null, 0], halfDayLeave: false };
    }

    const record = punchesBy.get(`${user.userId}|${key}`) ?? punchesBy.get(`${user.employeeId ?? ''}|${key}`);
    // A correction approved as leave carries no punches by design; it is a
    // leave day, not an absence (payroll reads this report).
    if (record?.dayType === 'leave') {
      return { key, day: [user.userId, key, 'on_leave', 0, null, null, 'Leave (regularised)', record.source ?? null, 0], halfDayLeave: false };
    }
    // Read as they should be, not as the device filed them: a reversed pair
    // is a morning shift, and one tap recorded twice is one punch.
    // The window this day was worked on, where the template has more than one (day and night).
    const shift = shiftFor(onDay, record?.punchIn ? new Date(record.punchIn) : null, user.location);
    const { punchIn, punchOut } = normalisePunches(
      shift,
      record?.punchIn ? new Date(record.punchIn) : null,
      record?.punchOut ? new Date(record.punchOut) : null,
    );
    const singlePunch = onDay.correction.punchMode === 'Single punch';
    const missing = singlePunch ? !punchIn : !punchIn || !punchOut;
    // Nothing at all on a working day is an absence; half a record is a gap
    // in the record, which is a different conversation and a different fix.
    const nothing = !punchIn && !punchOut;
    const mark = markForDay(shift, punchIn, punchOut);
    // Late and early are each a switch first: off, nobody on the shift is marked. HR may also take either off one day.
    const removed = removals.get(`${user.userId}|${key}`);
    const over = punchIn && onDay.lateMarkingEnabled !== false && !removed?.late ? lateBy(punchIn, shift.startTime, onDay.lateGraceMinutes) : 0;
    // A single-punch shift has no punch-out to leave early on.
    const short = punchOut && !singlePunch && onDay.earlyMarkingEnabled !== false && !removed?.early ? earlyBy(punchOut, shift.startTime, shift.endTime, onDay.earlyOutGraceMinutes) : 0;
    const status: DayStatus = nothing
      ? 'absent'
      : missing
        ? 'missed_punch'
        : mark === 'Present'
          ? 'present'
          : mark === 'Half Day'
            ? 'half_day'
            : 'absent';

    const graded: ReportDay = [
      user.userId, key, status, over,
      punchIn ? punchIn.toISOString() : null,
      punchOut ? punchOut.toISOString() : null,
      null,
      record?.source ?? null,
      short,
    ];
    // A punch that is missing only because the shift is not over yet. Only a
    // day from yesterday on can still be under way (an overnight shift that
    // started yesterday); older days are settled and skip the check.
    if ((status === 'absent' || status === 'missed_punch') && key >= keyOf(new Date(now - 2 * DAY_MS))
      && shiftStillRunning(key, shift.startTime, shift.endTime, now)) graded.push(1);
    return { key, day: graded, halfDayLeave: false };
  };

  return { policyOn, gradeDay };
}

/**
 * Everyone in the org with a missed punch in the range, or a working day with
 * no punches (or too few hours) that HR did not mark: what Reports ›
 * Attendance shows, from the same grading, without building the report. A day
 * whose shift is still running is not counted: its punch can still come.
 */
export async function missedPunchPeople(
  org: string,
  from: string,
  to: string,
  /**
   * The setup's rows, already read by the caller. The range's punches only
   * need the roster, so they are read while the assignments still load.
   */
  preloaded?: Omit<AttendanceSetupRows, 'assignments'> & { assignments: Promise<AttendanceSetupRows['assignments']> },
): Promise<Set<string>> {
  if (!DATE.test(from) || !DATE.test(to)) throw new ReportError(400, 'from and to must be YYYY-MM-DD');
  const out = new Set<string>();
  if (from > to) return out;
  const [setup, data] = preloaded
    ? await Promise.all([
      preloaded.assignments.then((assignments) => setupOf({ ...preloaded, assignments })),
      rangeData(org, preloaded, from, to),
    ])
    : await orgSetup(org).then(async (s) => [s, await rangeData(org, s, from, to)] as const);
  const { gradeDay } = dayGrader(setup, data);
  const first = dayOf(from).getTime();
  const last = dayOf(to).getTime();
  const now = Date.now();
  for (const user of setup.roster) {
    for (let t = first; t <= last; t += DAY_MS) {
      const graded = gradeDay(user, new Date(t), now);
      if (!graded || 'off' in graded) continue;
      const [, , status, , , , , source, , running] = graded.day;
      if (running) continue;
      if (status === 'missed_punch' || (status === 'absent' && source !== 'hr')) {
        out.add(user.userId);
        break;
      }
    }
  }
  return out;
}

export async function attendanceReport(
  adminUserId: string,
  input: { from?: string; to?: string },
  opts: { refresh?: boolean } = {},
): Promise<AttendanceReport> {
  const report = await orgAttendanceReport(adminUserId, input, opts);
  // A manager on the dashboard sees their team's rows only (the cached report stays the company's).
  const team = await scopedUserIds(adminUserId);
  return team ? teamPartOf(report, team) : report;
}

/** The report cut to these people. */
function teamPartOf(report: AttendanceReport, team: Set<string>): AttendanceReport {
  return {
    ...report,
    people: Object.fromEntries(Object.entries(report.people).filter(([id]) => team.has(id))),
    days: report.days.filter((d) => team.has(d[0])),
    offDays: report.offDays.filter((d) => team.has(d[0])),
    halfDayLeave: report.halfDayLeave.filter((k) => team.has(k.split('|')[0] ?? '')),
    ...(report.markedOnOff ? { markedOnOff: report.markedOnOff.filter((k) => team.has(k.slice(0, k.lastIndexOf('|')))) } : {}),
  };
}

async function orgAttendanceReport(
  adminUserId: string,
  input: { from?: string; to?: string },
  opts: { refresh?: boolean } = {},
): Promise<AttendanceReport> {
  const from = input.from ?? '';
  const to = input.to ?? '';
  if (!DATE.test(from) || !DATE.test(to)) throw new ReportError(400, 'from and to must be YYYY-MM-DD');
  if (from > to) throw new ReportError(400, 'from must not be after to');
  // A year of days for a large org is already a big answer; beyond that the
  // report is the wrong tool and a cap is kinder than a timeout.
  const spanDays = Math.round((dayOf(to).getTime() - dayOf(from).getTime()) / DAY_MS) + 1;
  if (spanDays > 366) throw new ReportError(400, 'Pick a range of a year or less');

  const org = await adminOrg(adminUserId);

  const cacheKey = `${org}|${from}|${to}`;
  // A patch for a leave change under way: the report after it is the one to serve.
  const patching = reportPatches.get(cacheKey);
  if (patching) await patching;
  const cached = opts.refresh ? undefined : reportCache.get(cacheKey);
  if (cached && cached.expires > Date.now()) {
    console.log(`[attendance-report] ${org} ${from}..${to}: served from cache`);
    return cached.value;
  }
  // Past its two minutes but under fifteen: answer with it now and work it out again behind the
  // reader (the Company calendar and Punch log wait seconds otherwise on this database tier).
  if (cached && cached.expires + STALE_SERVE_MS > Date.now()) {
    if (!refreshingReports.has(cacheKey)) {
      refreshingReports.add(cacheKey);
      orgAttendanceReport(adminUserId, input, { refresh: true })
        .catch(() => undefined)
        .finally(() => refreshingReports.delete(cacheKey));
    }
    console.log(`[attendance-report] ${org} ${from}..${to}: served while refreshing`);
    return cached.value;
  }

  const started = Date.now();
  const generation = reportGeneration.get(org) ?? 0;
  const setup = await orgSetup(org);
  const { roster } = setup;
  const setupMs = Date.now() - started;
  const data = await rangeData(org, setup, from, to);

  console.log(`[attendance-report] ${org} ${from}..${to}: setup ${setupMs}ms, queries ${Date.now() - started - setupMs}ms, records ${data.records}`);

  const grader = graderFor(setup, data);
  const now = Date.now();
  const graded = roster.map((user) => gradePerson(grader, user, from, to, now));
  const report = assembleReport(from, to, roster, graded);
  // Not when the org's reports were dropped or patched while this was read: the next reader reads again.
  if ((reportGeneration.get(org) ?? 0) === generation) reportCache.set(cacheKey, { expires: Date.now() + REPORT_TTL_MS, value: report });
  return report;
}

/**
 * One person's rows of the report for a range, graded exactly as the whole report grades them (the
 * same setup, grader and gradePerson a patch uses), from their own punches, leave and marks alone:
 * a few KB, where the report reads the whole company's range (≈300 KB for a hundred people over a
 * pay period, a megabyte at Convrse). Null when they are not on the roster the report is built from,
 * or left before the range. For payroll's estimate of one person's pay (deduction.service).
 */
export async function reportDaysOfPerson(org: string, userId: string, from: string, to: string): Promise<Pick<AttendanceReport, 'days' | 'halfDayLeave' | 'offDays' | 'markedOnOff'> | null> {
  if (!DATE.test(from) || !DATE.test(to)) throw new ReportError(400, 'from and to must be YYYY-MM-DD');
  if (from > to) throw new ReportError(400, 'from must not be after to');
  const setup = await orgSetup(org);
  const user = setup.roster.find((u) => u.userId === userId);
  if (!user) return null;
  const grader = graderFor(setup, await rangeData(org, { roster: [user] }, from, to));
  const part = gradePerson(grader, user, from, to, Date.now());
  return part ? { days: part.days, halfDayLeave: part.halfDayLeave, offDays: part.offDays, markedOnOff: part.markedOnOff } : null;
}

/**
 * Overtime counted from punches (an overtime template that records it so): each day from `from` to `to` with both
 * punches, the time between them beyond the length of the shift worked that day ("12 hours shift, I did 15, I get
 * three hours"). The pair is read as the report reads it (a reversed pair swapped, an overnight one rolled over),
 * on the shift timing nearest the punch-in. Days before joining or after leaving, and a correction approved as
 * leave, count nothing. Hours, to the minute.
 */
export async function overtimeHoursFromPunches(org: string, userId: string, from: string, to: string, opts: { offDaysInFull?: boolean } = {}): Promise<number> {
  let minutes = 0;
  for (const day of await punchedDays(org, userId, from, to)) {
    // A week off or holiday worked, where the template counts it in full: the whole time between the punches.
    minutes += day.off && opts.offDaysInFull ? day.minutes : Math.max(0, day.minutes - day.shiftMinutes);
  }
  return Math.round((minutes / 60) * 100) / 100;
}

/** A week off or a holiday someone worked: the day, how long they were in and their shift's length that day. */
export type OffDayWorked = { date: string; minutes: number; shiftMinutes: number };

/**
 * The week offs and holidays someone worked from `from` to `to`, by their punches: a day their shift calls a
 * week off, a holiday they observe or a day HR marked as either, with both punches. Read by an overtime
 * template that counts such a day in full (a comp-off day for it, or its hours as overtime).
 */
export async function offDaysWorkedFromPunches(org: string, userId: string, from: string, to: string): Promise<OffDayWorked[]> {
  return (await punchedDays(org, userId, from, to)).filter((day) => day.off).map(({ date, minutes, shiftMinutes }) => ({ date, minutes, shiftMinutes }));
}

/** Each day of a range with both punches: the time between them, the length of the shift worked and whether the day was a week off or a holiday. */
async function punchedDays(org: string, userId: string, from: string, to: string): Promise<(OffDayWorked & { off: boolean })[]> {
  if (!DATE.test(from) || !DATE.test(to) || from > to) return [];
  const setup = await orgSetup(org);
  const user = setup.roster.find((u) => u.userId === userId);
  if (!user) return [];
  const { punchesBy, holidayRows, marks } = await rangeData(org, { roster: [user] }, from, to);
  const policyOn = dayPolicyResolver(setup);
  const holidays = new Set(holidayRows.filter((holiday) => holidayAppliesTo(holiday, user)).map((holiday) => keyOf(holiday.date)));
  const joined = joinedOn(user);
  const left = leftOn(user);
  const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
  const days: (OffDayWorked & { off: boolean })[] = [];
  for (let t = dayOf(from).getTime(); t <= dayOf(to).getTime(); t += DAY_MS) {
    const key = keyOf(new Date(t));
    if ((joined && key < joined) || (left && key > left)) continue;
    const record = punchesBy.get(`${user.userId}|${key}`) ?? punchesBy.get(`${user.employeeId ?? ''}|${key}`);
    if (!record?.punchIn || !record.punchOut || record.dayType === 'leave') continue;
    const policy = policyOn(user, key);
    const shift = shiftFor(policy, new Date(record.punchIn), user.location);
    const { punchIn, punchOut } = normalisePunches(shift, new Date(record.punchIn), new Date(record.punchOut));
    if (!punchIn || !punchOut) continue;
    const shiftMinutes = (minutesOf(shift.endTime) - minutesOf(shift.startTime) + 1440) % 1440 || 1440;
    const mark = marks.get(`${user.userId}|${key}`)?.status;
    const off = mark === 'week_off' || mark === 'holiday' || holidays.has(key) || isWeekOffDay(new Date(t), policy.weeklyOff);
    days.push({ date: key, minutes: Math.max(0, Math.round((punchOut.getTime() - punchIn.getTime()) / 60_000)), shiftMinutes, off });
  }
  return days;
}

/** One person's part of a report: their row, graded days, days off and half-day leave. Null when they left before the range. */
type PersonPart = { userId: string; person: ReportPerson; days: ReportDay[]; offDays: AttendanceReport['offDays']; halfDayLeave: string[]; markedOnOff: string[] } | null;

type Grader = ReturnType<typeof dayGrader> & { nameOf: Map<string, string> };
/** The day grader for this setup and range, and everyone's names (a row names its manager). Made once per report. */
function graderFor(setup: OrgSetup, data: RangeData): Grader {
  return { ...dayGrader(setup, data), nameOf: new Map(setup.roster.map((u) => [u.userId, u.name])) };
}

/**
 * Grades one person over the range: the one place the report's rows are made, for the whole report
 * and for a patch of a few people (patchAttendanceReport), so the two can never differ.
 */
function gradePerson({ policyOn, gradeDay, nameOf }: Grader, user: Person, from: string, to: string, now: number): PersonPart {
  // Left before this range began: not part of it at all.
  const leftDay = leftOn(user);
  if (leftDay && leftDay < from) return null;
  // The row that names the person describes where they stand at the end of
  // the range; each day below is graded on its own.
  const policy = policyOn(user, to);
  const manager = (user.managerUserId && nameOf.get(user.managerUserId)) || '';
  const person: ReportPerson = {
    name: user.name,
    employeeId: user.employeeId ?? '—',
    department: user.department || '—',
    location: user.location ?? user.branch ?? '—',
    template: policy.templateName,
    punchFormat: policy.correction.punchFormat,
    manager,
    shiftStart: policy.startTime,
    shiftEnd: policy.endTime,
    lateGraceMinutes: policy.lateMarkingEnabled === false ? null : policy.lateGraceMinutes,
  };
  const days: ReportDay[] = [];
  const offDays: AttendanceReport['offDays'] = [];
  const halfDayLeave: string[] = [];
  const markedOnOff: string[] = [];
  for (let t = dayOf(from).getTime(); t <= dayOf(to).getTime(); t += DAY_MS) {
    const graded = gradeDay(user, new Date(t), now);
    if (!graded) continue;
    if ('off' in graded) {
      offDays.push(graded.note ? [user.userId, graded.key, graded.off, graded.note] : [user.userId, graded.key, graded.off]);
      continue;
    }
    days.push(graded.day);
    if (graded.halfDayLeave) halfDayLeave.push(`${user.userId}|${graded.key}`);
    if (graded.onOff) markedOnOff.push(`${user.userId}|${graded.key}`);
  }
  return { userId: user.userId, person, days, offDays, halfDayLeave, markedOnOff };
}

/** The report from each person's part, in roster order, with the filter lists worked out from the rows. */
function assembleReport(from: string, to: string, roster: Person[], parts: PersonPart[]): AttendanceReport {
  const people: Record<string, ReportPerson> = {};
  const days: ReportDay[] = [];
  const offDays: AttendanceReport['offDays'] = [];
  const halfDayLeave: string[] = [];
  const markedOnOff: string[] = [];
  const departments = new Set<string>();
  const templateNames = new Set<string>();
  const leaveTypes = new Set<string>();
  const punchFormats = new Set<string>();
  const managers = new Set<string>();
  roster.forEach((_, i) => {
    const part = parts[i];
    if (!part) return;
    people[part.userId] = part.person;
    departments.add(part.person.department);
    punchFormats.add(part.person.punchFormat);
    if (part.person.template) templateNames.add(part.person.template);
    if (part.person.manager) managers.add(part.person.manager);
    // Every leave day names its type; no other day carries one.
    for (const d of part.days) { if (d[6]) leaveTypes.add(d[6]); days.push(d); }
    offDays.push(...part.offDays);
    halfDayLeave.push(...part.halfDayLeave);
    markedOnOff.push(...part.markedOnOff);
  });
  return {
    from,
    to,
    departments: [...departments].sort(),
    templates: [...templateNames].sort(),
    leaveTypes: [...leaveTypes].sort(),
    punchFormats: [...punchFormats].sort(),
    managers: [...managers].sort(),
    people,
    days,
    offDays,
    halfDayLeave,
    ...(markedOnOff.length ? { markedOnOff } : {}),
  };
}

/** A finished report split back into each person's part (the rows are kept in roster order, one person's together). */
function partsOf(report: AttendanceReport, roster: Person[]): PersonPart[] {
  const daysBy = new Map<string, ReportDay[]>();
  for (const d of report.days) { const list = daysBy.get(d[0]); if (list) list.push(d); else daysBy.set(d[0], [d]); }
  const offBy = new Map<string, AttendanceReport['offDays']>();
  for (const o of report.offDays) { const list = offBy.get(o[0]); if (list) list.push(o); else offBy.set(o[0], [o]); }
  const halfBy = new Map<string, string[]>();
  for (const h of report.halfDayLeave) { const uid = h.slice(0, h.lastIndexOf('|')); const list = halfBy.get(uid); if (list) list.push(h); else halfBy.set(uid, [h]); }
  const onOffBy = new Map<string, string[]>();
  for (const h of report.markedOnOff ?? []) { const uid = h.slice(0, h.lastIndexOf('|')); const list = onOffBy.get(uid); if (list) list.push(h); else onOffBy.set(uid, [h]); }
  return roster.map((u) => (report.people[u.userId]
    ? { userId: u.userId, person: report.people[u.userId], days: daysBy.get(u.userId) ?? [], offDays: offBy.get(u.userId) ?? [], halfDayLeave: halfBy.get(u.userId) ?? [], markedOnOff: onOffBy.get(u.userId) ?? [] }
    : null));
}

/**
 * A few people's leave changed (leave.service): each kept report of their company is re-graded for
 * them alone (their punches, leave and marks: a few KB) instead of being dropped, which made the next
 * reader (the calendar, Suwi's shift gaps) read the whole company's month again (≈800 KB at Convrse).
 * Registered at once, so a report asked for meanwhile waits for the patch; a full read already under
 * way is not kept when it lands (the generation). Keeps each report's expiry: the other people's rows
 * are exactly as fresh as they were. With no kept report, or anything unexpected, it drops instead.
 */
export function patchAttendanceReport(org: string, userIds: string[]): void {
  reportGeneration.set(org, (reportGeneration.get(org) ?? 0) + 1);
  const keys = [...reportCache.keys()].filter((key) => key.startsWith(`${org}|`));
  for (const key of keys) {
    const entry = reportCache.get(key);
    if (!entry || entry.expires + STALE_SERVE_MS <= Date.now()) { reportCache.delete(key); continue; }
    const [, from, to] = key.split('|');
    const before = reportPatches.get(key) ?? Promise.resolve();
    const patch = before.then(async () => {
      const kept = reportCache.get(key);
      if (!kept) return;
      const setup = await orgSetup(org);
      const changed = setup.roster.filter((u) => userIds.includes(u.userId));
      // Someone not on the roster the report is built from: read it whole next time.
      if (changed.length !== new Set(userIds).size) { reportCache.delete(key); return; }
      const grader = graderFor(setup, await rangeData(org, { roster: changed }, from, to));
      const now = Date.now();
      const fresh = new Map(changed.map((u) => [u.userId, gradePerson(grader, u, from, to, now)]));
      const parts = partsOf(kept.value, setup.roster).map((part, i) => (fresh.has(setup.roster[i].userId) ? fresh.get(setup.roster[i].userId)! : part));
      if (reportCache.get(key) === kept) reportCache.set(key, { expires: kept.expires, value: assembleReport(from, to, setup.roster, parts) });
    }).catch(() => { reportCache.delete(key); }).finally(() => { if (reportPatches.get(key) === patch) reportPatches.delete(key); });
    reportPatches.set(key, patch);
  }
}


/** The company whose report someone reads (their own): as `attendanceReport` finds it. */
export const reportOrgOf = (userId: string): Promise<string> => adminOrg(userId);

async function adminOrg(adminUserId: string): Promise<string> {
  const hit = adminOrgCache.get(adminUserId);
  if (hit && hit.expires > Date.now()) return hit.org;
  const admin = requestViewer(adminUserId) ?? (await users().findOne({ userId: adminUserId }, { projection: { _id: 0, org: 1 } }));
  if (!admin?.org) throw new ReportError(403, 'No organisation on this account');
  adminOrgCache.set(adminUserId, { expires: Date.now() + ADMIN_ORG_TTL_MS, org: admin.org });
  return admin.org;
}


// ------------------------------------------------------------- one person's month

export type CalendarDayStatus = DayStatus | 'week_off' | 'holiday' | 'upcoming' | 'before_joining';

export interface CalendarDay {
  date: string;
  status: CalendarDayStatus;
  /** The holiday's name, the leave type, or which punch is missing. */
  label: string | null;
  /** Set when HR marked the day: what it would have been, and who changed it. */
  hr?: { previousStatus: CalendarDayStatus; previousLabel: string | null; note?: string; setByName?: string; setAt: string; leaveType?: string; wfh?: true; /** Loaded from the company's own attendance register or salary sheet: the calendar shows it as the sheet's mark, not as a change by HR. */ register?: true };
  /** Loaded from the company's own attendance register or salary sheet (a plain day, not HR's change): the calendar shows the sheet's own mark. */
  register?: true;
  /** A register day written as worked from home. */
  wfh?: true;
  /** A missed punch: what the shift says that gap counts as, which is what payroll pays it as. */
  countsAs?: DayMark;
  /** Leave for half the day (paid, or without pay: half a day of loss of pay, not a whole one). */
  halfDay?: true;
  punchIn: string | null;
  punchOut: string | null;
  lateByMinutes: number;
  earlyByMinutes: number;
}

export interface EmployeeCalendar {
  month: string;
  shift: string;
  window: string;
  punchFormat: string;
  days: CalendarDay[];
  totals: Record<CalendarDayStatus, number>;
}

/**
 * One employee's days over a range, graded once, here, for everyone who shows
 * them: the dashboard calendar, the app and (through the same rules in the org
 * report) payroll. Week-offs and holidays are named rather than skipped, days
 * still to come are "upcoming", and HR's mark on a day outranks everything.
 */
async function gradeEmployeeDays(org: string, setup: OrgSetup, user: Person, from: string, to: string): Promise<CalendarDay[]> {
  const policyOn = dayPolicyResolver(setup);
  const [records, approvedLeaves, holidayRows, marks, removals] = await Promise.all([
    // Only what grading reads off a punch row (PUNCH_FIELDS), not its locations and face checks.
    attendanceRecords()
      .find({
        workDate: { $gte: from, $lte: to },
        $or: [{ userId: user.userId }, ...(user.employeeId ? [{ employeeId: user.employeeId }] : [])],
      }, { projection: PUNCH_FIELDS })
      .toArray() as Promise<PunchRow[]>,
    leaves()
      .find({ userId: user.userId, status: 'approved', startDate: { $lte: dayOf(to) }, endDate: { $gte: dayOf(from) } })
      .toArray(),
    // The roster row carries no org, and without one the lookup returns nothing.
    holidaysForUser({ ...user, org }, { from: dayOf(from), to: dayOf(to) }),
    hrMarks([user.userId], from, to),
    markRemovals([user.userId], from, to),
  ]);
  const punchByDate = new Map(records.map((r) => [r.workDate, r]));
  const holidayByDate = new Map(holidayRows.map((h) => [keyOf(h.date), h.name]));
  const today = keyOf(new Date());

  const days: CalendarDay[] = [];
  const add = (
    date: string, status: CalendarDayStatus, label: string | null = null,
    punchIn: Date | null = null, punchOut: Date | null = null, lateByMinutes = 0, earlyByMinutes = 0, countsAs?: DayMark,
    halfDay = false,
  ) => {
    // HR's mark replaces the graded day; the graded day is kept as "previous".
    // A day from the company's register is the day itself: shown plain, with its times.
    const found = marks.get(`${user.userId}|${date}`);
    if (found?.source === 'register' && found.status !== 'on_leave') {
      // Its own punches, also on a day the shift calls a week off or a holiday.
      const record = punchByDate.get(date);
      days.push({
        date, status: found.status, label: found.note ?? null,
        punchIn: record?.punchIn ? new Date(record.punchIn).toISOString() : null,
        punchOut: record?.punchOut ? new Date(record.punchOut).toISOString() : null,
        lateByMinutes: 0, earlyByMinutes: 0,
        register: true, ...(found.wfh ? { wfh: true as const } : {}),
      });
      return;
    }
    const mark = found;
    // HR's half-day leave: drawn like a half-day leave of their own, with the other half's punches.
    const halfMark = mark?.status === 'on_leave' && mark.halfDay === true;
    if (halfMark) {
      const record = punchByDate.get(date);
      punchIn = record?.punchIn ? new Date(record.punchIn) : null;
      punchOut = record?.punchOut ? new Date(record.punchOut) : null;
    }
    days.push({
      date,
      status: mark ? (mark.status === 'on_leave' && mark.unpaid ? 'unpaid_leave' : mark.status) : status,
      label: mark ? (mark.wfh ? HR_WFH_LABEL : mark.note || (mark.status === 'on_leave' && mark.leaveType ? mark.leaveType : HR_STATUS_LABEL[mark.status])) : label,
      punchIn: punchIn ? punchIn.toISOString() : null,
      punchOut: punchOut ? punchOut.toISOString() : null,
      lateByMinutes: mark ? 0 : lateByMinutes,
      earlyByMinutes: mark ? 0 : earlyByMinutes,
      ...(!mark && countsAs ? { countsAs } : {}),
      ...((!mark && halfDay) || halfMark ? { halfDay: true as const } : {}),
      ...(mark ? {
        hr: {
          previousStatus: status,
          previousLabel: label,
          ...(mark.note ? { note: mark.note } : {}),
          ...(mark.setByName ? { setByName: mark.setByName } : {}),
          ...(mark.leaveType ? { leaveType: mark.leaveType } : {}),
          ...(mark.wfh ? { wfh: true as const } : {}),
          ...(mark.source === 'register' ? { register: true as const } : {}),
          // Some marks hold the time as text (14 of Convrse's from 26–27 Oct 2026): read both, never crash the calendar.
          setAt: new Date(mark.setAt).toISOString(),
        },
      } : {}),
    });
  };

  const joined = joinedOn(user);
  const left = leftOn(user);
  for (let t = dayOf(from).getTime(); t <= dayOf(to).getTime(); t += DAY_MS) {
    const day = new Date(t);
    const key = keyOf(day);
    // Before they joined: an empty day, not an absence.
    if (joined && key < joined) {
      days.push({ date: key, status: 'before_joining', label: 'Before joining', punchIn: null, punchOut: null, lateByMinutes: 0, earlyByMinutes: 0 });
      continue;
    }
    // After their last working day: empty too (shown like the days before joining).
    if (left && key > left) {
      days.push({ date: key, status: 'before_joining', label: 'After leaving', punchIn: null, punchOut: null, lateByMinutes: 0, earlyByMinutes: 0 });
      continue;
    }
    const onDay = policyOn(user, key);
    const holiday = holidayByDate.get(key);
    if (holiday) { add(key, 'holiday', holiday); continue; }
    if (isWeekOffDay(day, onDay.weeklyOff)) { add(key, 'week_off', 'Week off'); continue; }
    const leave = approvedLeaves.find((l) => l.startDate <= day && l.endDate >= day);
    if (leave) {
      const status = leave.unpaid === true || isUnpaidLeaveType(onDay.leave?.types, leave.type) ? 'unpaid_leave' : 'on_leave';
      // A half-day leave: the other half's punches are shown with it (the day still grades as leave).
      const punch = leave.halfDay === true ? punchByDate.get(key) : undefined;
      add(key, status, leave.type, punch?.punchIn ? new Date(punch.punchIn) : null, punch?.punchOut ? new Date(punch.punchOut) : null, 0, 0, undefined, leave.halfDay === true);
      continue;
    }
    if (key > today) { add(key, 'upcoming'); continue; }
    if (onDay.correction.punchFormat === 'Present by default (Auto Punch)') { add(key, 'present', 'Auto punch'); continue; }

    const record = punchByDate.get(key);
    // A correction approved as leave carries no punches by design; it is a
    // leave day, not an absence.
    if (record?.dayType === 'leave') { add(key, 'on_leave', 'Leave (regularised)'); continue; }
    const shift = shiftFor(onDay, record?.punchIn ? new Date(record.punchIn) : null, user.location);
    const { punchIn, punchOut } = normalisePunches(
      shift,
      record?.punchIn ? new Date(record.punchIn) : null,
      record?.punchOut ? new Date(record.punchOut) : null,
    );
    const singlePunch = onDay.correction.punchMode === 'Single punch';
    const missing = singlePunch ? !punchIn : !punchIn || !punchOut;
    const nothing = !punchIn && !punchOut;
    const mark = markForDay(shift, punchIn, punchOut);
    const removed = removals.get(`${user.userId}|${key}`);
    const late = punchIn && onDay.lateMarkingEnabled !== false && !removed?.late ? Math.max(0, lateBy(punchIn, shift.startTime, onDay.lateGraceMinutes)) : 0;
    const short = punchOut && !singlePunch && onDay.earlyMarkingEnabled !== false && !removed?.early ? earlyBy(punchOut, shift.startTime, shift.endTime, onDay.earlyOutGraceMinutes) : 0;
    const status: DayStatus = nothing
      ? 'absent'
      : missing
        ? 'missed_punch'
        : mark === 'Present' ? 'present' : mark === 'Half Day' ? 'half_day' : 'absent';
    const label = nothing ? 'No punch' : missing ? (punchIn ? 'Missing punch-out' : 'Missing punch-in') : null;
    add(key, status, label, punchIn, punchOut, late, short, status === 'missed_punch' ? mark : undefined);
  }
  return days;
}

/** A month of one employee's days, for HR on the dashboard. */
export async function employeeCalendar(
  adminUserId: string,
  userId: string,
  monthInput: string,
): Promise<EmployeeCalendar> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthInput)) throw new ReportError(400, 'month must be YYYY-MM');
  const [year, month] = monthInput.split('-').map(Number);
  const from = `${monthInput}-01`;
  const to = `${monthInput}-${String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, '0')}`;

  const org = await adminOrg(adminUserId);
  const setup = await orgSetup(org);
  const user = setup.roster.find((u) => u.userId === userId);
  if (!user) throw new ReportError(404, 'Employee not found');

  const days = await gradeEmployeeDays(org, setup, user, from, to);
  const totals: Record<CalendarDayStatus, number> = {
    present: 0, half_day: 0, missed_punch: 0, absent: 0, on_leave: 0, unpaid_leave: 0, week_off: 0, holiday: 0, upcoming: 0, before_joining: 0,
  };
  for (const day of days) totals[day.status] += 1;
  const current = dayPolicyResolver(setup)(user, keyOf(new Date()));
  return {
    month: monthInput,
    shift: current.templateName ?? 'Org policy',
    window: `${current.startTime} – ${current.endTime}`,
    punchFormat: current.correction.punchFormat,
    days,
    totals,
  };
}

/** The final word on one of the employee's days, as the app shows it. */
export interface EmployeeDayStatus {
  date: string;
  status: CalendarDayStatus;
  label: string | null;
  /** Why, in words: "Late by 25 min", "Missing punch-out", "Marked by HR". */
  reason: string | null;
  /** A missed punch: what it counts as. */
  countsAs?: DayMark;
  /** Leave without pay for half the day. */
  halfDay?: true;
  /** Who decided: the punches and rules, or HR. */
  source: 'rules' | 'hr';
  /**
   * Whether this is settled. Today is not, until it is over (unless HR has
   * marked it); the app keeps its own live view for a day still under way.
   */
  final: boolean;
}

/**
 * The server's statuses for one employee's own days. These are the source of
 * truth: payroll, the dashboard and the app all show the same thing because
 * all three are graded here. Null when the person is not on their org's
 * roster (the app then falls back to grading on its own).
 */
export async function employeeDayStatuses(org: string | undefined, userId: string, from: string, to: string): Promise<EmployeeDayStatus[] | null> {
  if (!org) return null;
  const setup = await orgSetup(org);
  const user = setup.roster.find((u) => u.userId === userId);
  if (!user) return null;
  const today = keyOf(new Date());
  const days = await gradeEmployeeDays(org, setup, user, from, to);
  return days.map((day) => {
    const reason = day.hr
      ? (day.hr.note ? `Marked by HR: ${day.hr.note}` : 'Marked by HR')
      : day.status === 'half_day' && day.lateByMinutes > 0 ? `Late by ${day.lateByMinutes} min`
      : day.status === 'half_day' && day.earlyByMinutes > 0 ? `Left ${day.earlyByMinutes} min early`
      : day.status === 'missed_punch' && day.countsAs ? `${day.label ?? 'Missed punch'} · counts as ${day.countsAs}`
      : day.status === 'unpaid_leave' ? (day.halfDay ? 'Leave without pay · half day' : 'Leave without pay')
      : day.label;
    return {
      date: day.date,
      status: day.status,
      label: day.label,
      reason,
      ...(day.countsAs ? { countsAs: day.countsAs } : {}),
      ...(day.halfDay ? { halfDay: true as const } : {}),
      source: day.hr ? 'hr' : 'rules',
      final: Boolean(day.hr) || day.date < today,
    };
  });
}
