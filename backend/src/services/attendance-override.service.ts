/**
 * HR marks on an employee's calendar: tap a day on the dashboard, say what it
 * was. One mark per person per day, in the current month or in a month whose
 * payroll run is still open (a draft run being checked). A company with
 * `features.correctPastDays` lets HR mark any earlier day as well. Every place that
 * grades a day reads these first (see `overridesFor`), and the org report's
 * cache is dropped on every write so payroll and the report see it at once.
 */
import { ObjectId } from 'mongodb';
import { attendanceMarkRemovals, attendanceOverrides, companies, leaves, payrollRuns, users } from '../config/db';
import { AttendanceOverride, HR_DAY_STATUSES, HrDayStatus } from '../models/attendance.model';
import { leaveYearOf } from '../models/shift.model';
import { invalidateAttendanceReport, joinedOn } from './attendance-report.service';
import { scopedUserIds } from './manager-scope';
import { payrollPeriodHolding } from './payroll-inputs.service';
import { leaveTypeRulesFor, todayIso } from './shift.service';

export class AttendanceOverrideError extends Error {
  constructor(public readonly statusCode: number, message: string) {
    super(message);
    this.name = 'AttendanceOverrideError';
  }
}

/** The pay month HR is working in, by Indian time. */
export function currentMonthIst(now = new Date()): string {
  return new Date(now.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 7);
}

/** Marks for these people across a date range, keyed `userId|YYYY-MM-DD`. */
export async function overridesFor(userIds: string[], from: string, to: string): Promise<Map<string, AttendanceOverride>> {
  if (userIds.length === 0) return new Map();
  const rows = await attendanceOverrides()
    .find({ userId: { $in: userIds }, workDate: { $gte: from, $lte: to } }, { projection: { _id: 0 } })
    .toArray();
  return new Map(rows.map((row) => [`${row.userId}|${row.workDate}`, row]));
}

async function adminAndEmployee(adminUserId: string, userId: string) {
  // A mark moves pay, so HR never settles their own day; another admin does,
  // the same way nobody approves their own correction request.
  if (userId === adminUserId) {
    throw new AttendanceOverrideError(403, 'You cannot mark your own attendance');
  }
  const [admin, employee] = await Promise.all([
    users().findOne({ userId: adminUserId }, { projection: { _id: 0, org: 1, name: 1 } }),
    users().findOne({ userId }, { projection: { _id: 0, org: 1, userId: 1, joiningDate: 1 } }),
  ]);
  if (!admin?.org) throw new AttendanceOverrideError(403, 'No organisation on this account');
  if (!employee) throw new AttendanceOverrideError(404, 'Employee not found');
  if (employee.org !== admin.org) throw new AttendanceOverrideError(403, 'This employee belongs to another organisation');
  return { org: admin.org, adminName: admin.name, joined: joinedOn(employee) };
}

/**
 * The current month or pay period, or an earlier one whose payroll run is
 * still open (a draft, or one submitted before runs were final), so HR can
 * settle the days a run pays from. Once that run is submitted, its days stay
 * as paid. A run pays the dates kept on it (a company paying 26th to 25th);
 * a run made before runs kept them paid its calendar month.
 */
type RunWindow = { period: string; periodFrom?: string; periodTo?: string; status: string };
interface DateContext {
  runs: RunWindow[]; current: { from: string; to: string } | null; today: string; month: string;
  /** Any day up to today is open, whatever its month (`features.correctPastDays`, for HR). */
  pastDays: boolean;
}

/**
 * `byUserId` is who is marking. In a company with `features.correctPastDays` (Maxima, 30 Dec 2026:
 * "allow HR to correct the calendar for all the data that is present") HR may mark any day up to
 * today, so attendance loaded from before the company's first payroll run can be settled. A manager
 * on the dashboard (their team only) keeps the open month or pay period.
 */
async function dateContext(org: string, byUserId: string): Promise<DateContext> {
  const today = todayIso();
  const [runs, current, company] = await Promise.all([
    payrollRuns().find({ org, status: { $in: ['approved', 'paid', 'draft', 'pending_approval'] } }, { projection: { _id: 0, period: 1, periodFrom: 1, periodTo: 1, status: 1 } }).toArray() as Promise<RunWindow[]>,
    payrollPeriodHolding(org, today),
    companies().findOne({ id: org }, { projection: { _id: 0, 'features.correctPastDays': 1 } }),
  ]);
  const pastDays = company?.features?.correctPastDays === true && (await scopedUserIds(byUserId)) === null;
  return { runs, current: current ? { from: current.from, to: current.to } : null, today, month: currentMonthIst(), pastDays };
}

/** Why this day can't be marked now, or null when it can (one rule for saving and for the calendar). */
function refusal(workDate: string, ctx: DateContext): AttendanceOverrideError | null {
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(workDate)) {
    return new AttendanceOverrideError(400, 'The day must be YYYY-MM-DD');
  }
  const month = workDate.slice(0, 7);
  const pays = (r: RunWindow) => (r.periodFrom ? r.periodFrom <= workDate && workDate <= (r.periodTo ?? r.periodFrom) : r.period === month);
  const finished = ctx.runs.find((r) => (r.status === 'approved' || r.status === 'paid') && pays(r));
  if (finished) return new AttendanceOverrideError(409, `Payroll for ${finished.period} is submitted: its days can no longer be changed`);
  if (month === ctx.month) return null;
  if (ctx.pastDays && workDate <= ctx.today) return null;
  if (ctx.current && ctx.current.from <= workDate && workDate <= ctx.current.to) return null;
  const open = workDate < ctx.today && ctx.runs.some((r) => (r.status === 'draft' || r.status === 'pending_approval') && pays(r));
  if (!open) return new AttendanceOverrideError(400, 'Only the current month or pay period, or one whose payroll run is still open, can be corrected');
  return null;
}

/** For each day, why HR can't mark it now (the calendar's own rule, pay cycles included), or nothing: Suwi checks a card's days up front. */
export async function markRefusals(org: string, days: string[], byUserId: string): Promise<Map<string, string>> {
  return (await markRules(org, days, byUserId)).refused;
}

/** The same, and whether earlier days are open to this person as such (`features.correctPastDays`), for the card's wording. */
export async function markRules(org: string, days: string[], byUserId: string): Promise<{ refused: Map<string, string>; pastDays: boolean }> {
  const c = await dateContext(org, byUserId);
  const refused = new Map<string, string>();
  for (const d of days) { const e = refusal(d, c); if (e) refused.set(d, e.message); }
  return { refused, pastDays: c.pastDays };
}

async function checkDate(workDate: string, org: string, byUserId: string) {
  const error = refusal(workDate, await dateContext(org, byUserId));
  if (error) throw error;
}

/**
 * Which of these days HR may mark for this person now, by the same rule a save
 * checks (`checkDate` and the joining date): the dashboard calendar opens
 * exactly these, so a company paying 26th to 25th can settle 26–31 of last
 * month while that pay period is open. Nothing for HR's own calendar.
 */
export async function markableDates(adminUserId: string, userId: string, dates: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  let who: Awaited<ReturnType<typeof adminAndEmployee>>;
  try {
    who = await adminAndEmployee(adminUserId, userId);
  } catch {
    return out;
  }
  const ctx = await dateContext(who.org, adminUserId);
  for (const date of dates) {
    if (who.joined && date < who.joined) continue;
    if (!refusal(date, ctx)) out.add(date);
  }
  return out;
}

/** UTC midnight of a YYYY-MM-DD day, as leave rows keep their dates. */
const dayDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** The approved leave row an "On leave" mark wrote, cancelled when the mark changes or goes (its day goes back to the balance). */
async function releaseMarkLeave(prev: AttendanceOverride | null, adminUserId: string, keepId?: string) {
  if (!prev?.leaveId || prev.leaveId === keepId || !ObjectId.isValid(prev.leaveId)) return;
  const now = new Date();
  await leaves().updateOne(
    { _id: new ObjectId(prev.leaveId), status: 'approved' },
    { $set: { status: 'cancelled', cancelledAt: now, cancelledByUserId: adminUserId, cancelledByRole: 'admin', cancelNote: "HR changed the day's mark", updatedAt: now } },
  );
}

/**
 * What an "On leave" mark takes (24 Nov 2026, HR: "when I mark someone on leave their leave balance
 * should be deducted, and it should ask which leave"). A day an approved leave already covers needs
 * nothing more. Otherwise HR names the leave type: a paid type needs a day left in this year's balance;
 * the mark then writes an approved one-day leave of that type (HR's own, decided by them), which every
 * balance, the leave history and payroll read like any other leave.
 */
async function leaveForMark(org: string, adminUserId: string, userId: string, workDate: string, typeInput: unknown, note: string, prev: AttendanceOverride | null, half: boolean) {
  const day = dayDate(workDate);
  // What the mark takes: a day, or half a day (28 Dec 2026, HR: a half-day leave from the calendar).
  const need = half ? 0.5 : 1;
  const isHalf = (row: { halfDay?: boolean } | null) => row?.halfDay === true;
  const covering = await leaves().findOne({ userId, status: 'approved', startDate: { $lte: day }, endDate: { $gte: day } });
  const rules = await leaveTypeRulesFor(userId);
  const key = String(typeInput ?? '').trim();
  const asked = key ? rules.find((r) => r.key === key || r.name.toLowerCase() === key.toLowerCase()) : undefined;
  // A leave of their own (applied in the app, approved) already covers the day.
  let replaced: typeof covering = null;
  if (covering && String(covering._id) !== prev?.leaveId) {
    const rule = rules.find((r) => r.key === covering.type);
    // HR named no type, or the same one for the same length: the leave that is there is the day's leave.
    if (!asked || (asked.key === covering.type && isHalf(covering) === half)) return { leaveType: rule?.name ?? covering.type, unpaid: Boolean(rule?.unpaid), halfDay: isHalf(covering) };
    // HR picked another type (25 Nov 2026: an approved leave without pay could not be made casual leave from the
    // calendar; the pick was ignored) or another length (a full day made a half day, or back). A leave for that
    // one day is swapped: cancelled here and the pick booked below. A longer leave is not cut up from the calendar.
    const oneDay = covering.startDate.getTime() === day.getTime() && covering.endDate.getTime() === day.getTime();
    if (!oneDay) throw new AttendanceOverrideError(409, `This day is part of an approved ${rule?.name ?? covering.type} request. Cancel that request in Leave requests first, then mark the day.`);
    replaced = covering;
  }
  if (!key) throw new AttendanceOverrideError(400, 'Pick which leave this day comes out of');
  const rule = asked;
  if (!rule) throw new AttendanceOverrideError(400, `Their leave types are: ${rules.map((r) => r.name).join(', ')}`);
  // The same leave as the mark already took, for the same length: nothing new to take.
  if (covering && String(covering._id) === prev?.leaveId && covering.type === rule.key && isHalf(covering) === half) {
    return { leaveType: rule.name, unpaid: Boolean(rule.unpaid), leaveId: prev.leaveId, halfDay: half };
  }
  if (!rule.unpaid) {
    const { getMyLeaveBalance } = await import('./leave.service');
    // The leave year the day is charged to: last year's, in the months that type's days run into.
    const balance = await getMyLeaveBalance(userId, leaveYearOf(rule, day), day);
    const item = balance.types.find((t) => t.key === rule.key) as { remaining?: number } | undefined;
    // What this mark (or the leave being swapped) took before is given back first, when it was the same type.
    const earlier = covering && String(covering._id) === prev?.leaveId ? covering : replaced;
    const back = earlier && earlier.type === rule.key ? earlier.days ?? 1 : 0;
    const available = (item?.remaining ?? 0) + back;
    if (available < need) {
      throw new AttendanceOverrideError(409, `Only ${Math.max(0, available)} day${available === 1 ? '' : 's'} of ${rule.name} left. Pick another leave type or leave without pay.`);
    }
  }
  const now = new Date();
  // The swap: their own leave is cancelled only now, after the picked type passed its balance check.
  if (replaced) {
    await leaves().updateOne(
      { _id: replaced._id, status: 'approved' },
      { $set: { status: 'cancelled', cancelledAt: now, cancelledByUserId: adminUserId, cancelledByRole: 'admin', cancelNote: `HR changed the leave to ${rule.name}${half ? ' (half day)' : ''} on the calendar`, updatedAt: now } },
    );
  }
  const { insertedId } = await leaves().insertOne({
    userId, type: rule.key, startDate: day, endDate: day, days: need, ...(half ? { halfDay: true } : {}),
    reason: note || 'Marked on leave by HR on the calendar',
    status: 'approved', decidedByUserId: adminUserId, decidedByRole: 'admin', decidedAt: now,
    createdAt: now.getTime(), updatedAt: now,
  });
  void org;
  return { leaveType: rule.name, unpaid: Boolean(rule.unpaid), leaveId: String(insertedId), halfDay: half };
}

export async function setAttendanceOverride(
  adminUserId: string,
  userId: string,
  workDate: string,
  input: { status?: unknown; note?: unknown; leaveType?: unknown; halfDay?: unknown; wfh?: unknown },
) {
  const status = String(input.status ?? '') as HrDayStatus;
  if (!HR_DAY_STATUSES.includes(status)) {
    throw new AttendanceOverrideError(400, `Mark the day as one of: ${HR_DAY_STATUSES.join(', ')}`);
  }
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, 200) : '';
  const { org, adminName, joined } = await adminAndEmployee(adminUserId, userId);
  await checkDate(workDate, org, adminUserId);
  // Not theirs to mark: payroll counts the days before joining on its own.
  if (joined && workDate < joined) throw new AttendanceOverrideError(400, `They joined on ${joined}: days before that cannot be marked`);
  const prev = await attendanceOverrides().findOne({ org, userId, workDate }, { projection: { _id: 0 } }) as AttendanceOverride | null;
  const leave = status === 'on_leave' ? await leaveForMark(org, adminUserId, userId, workDate, input.leaveType, note, prev, input.halfDay === true) : null;
  const doc: AttendanceOverride = {
    org, userId, workDate, status,
    ...(note ? { note } : {}),
    setByUserId: adminUserId,
    ...(adminName ? { setByName: adminName } : {}),
    setAt: new Date(),
    // Worked from home: a Present day that says so.
    ...(status === 'present' && input.wfh === true ? { wfh: true as const } : {}),
    ...(leave ? { leaveType: leave.leaveType, ...(leave.unpaid ? { unpaid: true } : {}), ...(leave.leaveId ? { leaveId: leave.leaveId } : {}), ...(leave.halfDay ? { halfDay: true as const } : {}) } : {}),
  };
  await attendanceOverrides().replaceOne({ org, userId, workDate }, doc, { upsert: true });
  await releaseMarkLeave(prev, adminUserId, leave?.leaveId);
  if (leave?.leaveId || prev?.leaveId) (await import('./leave.service')).leaveRowChanged(userId);
  invalidateAttendanceReport(org);
  return doc;
}

export async function clearAttendanceOverride(adminUserId: string, userId: string, workDate: string) {
  const { org } = await adminAndEmployee(adminUserId, userId);
  await checkDate(workDate, org, adminUserId);
  const prev = await attendanceOverrides().findOne({ org, userId, workDate }, { projection: { _id: 0 } }) as AttendanceOverride | null;
  const result = await attendanceOverrides().deleteOne({ org, userId, workDate });
  // An "On leave" mark's own leave goes with it: the day returns to their balance.
  await releaseMarkLeave(prev, adminUserId);
  if (prev?.leaveId) (await import('./leave.service')).leaveRowChanged(userId);
  invalidateAttendanceReport(org);
  return { removed: result.deletedCount === 1 };
}

/**
 * HR takes the late or left-early mark off one day (or puts it back), keeping
 * the day as the punches grade it. Same rules as a day mark: another admin,
 * same company, an open month or pay period, not before joining.
 */
export async function setMarkRemoved(adminUserId: string, userId: string, workDate: string, input: { mark?: unknown; removed?: unknown }) {
  const mark = input.mark === 'late' || input.mark === 'early' ? input.mark : null;
  if (!mark) throw new AttendanceOverrideError(400, 'Say which mark: late or early');
  const removed = input.removed !== false;
  const { org, adminName, joined } = await adminAndEmployee(adminUserId, userId);
  await checkDate(workDate, org, adminUserId);
  if (joined && workDate < joined) throw new AttendanceOverrideError(400, `They joined on ${joined}: days before that cannot be changed`);
  if (removed) {
    await attendanceMarkRemovals().updateOne(
      { org, userId, workDate },
      { $set: { [mark]: true, setByUserId: adminUserId, ...(adminName ? { setByName: adminName } : {}), setAt: new Date() } },
      { upsert: true },
    );
  } else {
    await attendanceMarkRemovals().updateOne({ org, userId, workDate }, { $unset: { [mark]: '' } });
    await attendanceMarkRemovals().deleteOne({ org, userId, workDate, late: { $exists: false }, early: { $exists: false } });
  }
  invalidateAttendanceReport(org);
  return { userId, workDate, mark, removed };
}
