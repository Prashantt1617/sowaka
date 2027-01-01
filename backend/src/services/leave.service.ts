import { assertInTeam } from './manager-scope';
import { ObjectId } from 'mongodb';
import { attendanceOverrides, attendanceRecords, leaveBalanceAdjustments, leaves, leaveYearEnds, overtimeRequests, users } from '../config/db';
import { changeOf, changeRefusal } from './decisionChange.service';
import { Leave, LeaveCancelRequest, LeaveStatus } from '../models/leave.model';
import { User } from '../models/user.model';
import { orgUsersWithRows, sortLikeMongo } from './admin-scope';
import {
  notifyLeaveCancellationDecided, notifyLeaveCancellationRequested, notifyLeaveCancelled, notifyLeaveDecided, notifyLeaveSubmitted,
} from './request-notifications.service';
import { holidayDatesForUser } from './holiday.service';
import { presignReceiptDownload, uploadLeaveDocument } from './s3-receipt.service';
import { resolveProfilePhoto } from './s3-connect-media.service';
import {
  approvalRulesFor, fullDayHoursFor, hrMayDecide, isWeekOffDay, leaveRulesFor, leaveTypeRulesFor, withPolicyMemo,
  managerMayDecide, policiesForPeople, policyForUser, primePolicyMemo, weekOffGridFor,
} from './shift.service';
import { OvertimeRequest, compOffDaysOf } from '../models/overtime.model';
import { accruedLeaveDays } from './leave-accrual';
import { compOffFromOffDaysWorked, compOffFromOffDaysWorkedOf } from './off-day-comp-off';
import { LEAVE_KEY_PATTERN, LEAVE_TYPE_KEYS, LeaveTypeKey, LeaveTypeRule, creditedDays, creditsStartFrom, earnsByDaysPresent, creditsStarted, graceMonthsOf, inWaitingPeriod, isUnpaidLeaveType, leaveTypeLabel, leaveYearOf, leaveYearSpan, monthCredit, processYearEnd } from '../models/shift.model';
import { carriedFromRuns as carriedFromYearEndRuns } from './leave-year-end.service';
import { logActivity } from './employee-activity.service';
import { requestViewer, requestViewerWithPhoto } from '../middleware/request-viewer';
import { requestUserOrg } from './request-user';
import { patchAttendanceReport } from './attendance-report.service';
import { forgetSwrExcept } from './swr-cache';

const maxLeaveDays = 30;
const decisionStatuses = new Set<LeaveStatus>(['approved', 'declined']);

export interface LeaveView {
  id: string;
  userId: string;
  employee: {
    name: string;
    email: string;
    department?: string;
    designation?: string;
    /** Their own face on the request card, where they have set one. */
    photoUrl?: string;
  };
  type: Leave['type'];
  /** The type as the employee's template names it — "Emergency Leave". */
  typeName: string;
  startDate: string;
  endDate: string;
  days: number;
  halfDay: boolean;
  /** Leave without pay: its type is unpaid, or it was taken unpaid in a waiting period after joining. */
  unpaid?: true;
  reason: string;
  /** Present only when a document was attached. */
  documentName?: string;
  /** Short-lived link to that document. */
  documentUrl?: string;
  status: LeaveStatus;
  managerNote?: string;
  createdAt: string;
  decidedAt?: string;
  decidedByRole?: 'manager' | 'admin';
  /** Set once the employee cancelled it; the note is what they told their manager. */
  cancelledAt?: string;
  cancelNote?: string;
  /**
   * The employee's request to cancel this leave once it was approved, and what became of it.
   */
  cancelRequest?: {
    requestedAt: string;
    note?: string;
    status: 'pending' | 'approved' | 'declined';
    decidedAt?: string;
    decidedByRole?: 'manager' | 'admin';
    decisionNote?: string;
  };
  /**
   * On a cancelled leave, what it was when it was cancelled: 'pending' — withdrawn before anyone
   * decided ("Cancelled pending leave"); 'approved' — cancelled once approved, through a
   * cancellation request the approver agreed to ("Cancelled approved leave").
   */
  cancelledFrom?: 'pending' | 'approved';
}

export async function applyForLeave(
  userId: string,
  input: {
    type: string;
    startDate: string;
    endDate: string;
    reason: string;
    halfDay?: boolean;
    document?: { originalName: string; contentType: string; size: number; bytes: Buffer };
  },
): Promise<LeaveView> {
  const employee = await users().findOne({ userId });
  if (!employee) {
    throw new LeaveError(404, 'Employee not found');
  }
  // No manager, or one who has left: the leave still goes in and HR decides it (approver.ts).

  // Which types exist is the employee's template's business: checked against
  // its list below, so a type HR adds is applicable the moment it is saved.
  const type = input.type.trim().toLowerCase();
  if (!LEAVE_KEY_PATTERN.test(type)) {
    throw new LeaveError(400, 'Choose a leave type');
  }

  const startDate = parseDateOnly(input.startDate, 'startDate');
  const endDate = parseDateOnly(input.endDate, 'endDate');
  if (endDate < startDate) {
    throw new LeaveError(400, 'End date cannot be before start date');
  }

  const singleDay = startDate.getTime() === endDate.getTime();
  const halfDay = input.halfDay === true;
  if (halfDay && !singleDay) {
    throw new LeaveError(400, 'A half day can only be applied for a single date');
  }

  // The application window is per leave type: sick leave is usually applied for
  // after the fact, earned leave is planned well ahead.
  const rules = await leaveTypeRulesFor(employee.userId);
  const rule = rules.find((item) => item.key === type);
  // A type this org does not run at all.
  if (!rule) {
    throw new LeaveError(400, 'That leave type is not available in this organisation');
  }
  {
    const todayOnly = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
    const aheadDays = Math.floor((startDate.getTime() - todayOnly.getTime()) / 86_400_000);
    if (aheadDays > rule.advanceDays) {
      throw new LeaveError(
        400,
        `${rule.name} can be applied for at most ${rule.advanceDays} days ahead`,
      );
    }
    if (aheadDays < 0) {
      if (!rule.allowBackdated) {
        throw new LeaveError(400, `${rule.name} cannot be applied for a past date`);
      }
      if (-aheadDays > rule.backdatedDays) {
        throw new LeaveError(
          400,
          `${rule.name} can be backdated by at most ${rule.backdatedDays} days`,
        );
      }
    }
  }

  // A range may span week-offs and holidays, but neither is charged as leave.
  // Resolved through the shared helper so leave counts the same holidays the
  // employee's calendar shows: their work location's, plus all-locations days.
  const holidayDates = await holidayDatesForUser(employee, { from: startDate, to: endDate });
  // Week-offs come from the shift policy, the same grid the app greys out on
  // the calendar — so what is charged matches what the employee was shown.
  const weeklyOff = await weekOffGridFor(employee.userId);
  const days = halfDay
    ? 0.5
    : countLeaveDays(startDate, endDate, holidayDates, weeklyOff);
  if (days === 0) {
    throw new LeaveError(400, 'These dates are all week-offs or company holidays');
  }
  if (days > maxLeaveDays) {
    throw new LeaveError(400, `Leave cannot exceed ${maxLeaveDays} days`);
  }

  // Unlimited leave keeps no balance, so there is nothing here to overdraw:
  // the manager's decision is the whole control. Checking anyway would refuse
  // people against days their policy never gave them. Leave without pay is
  // unlimited the same way, type by type: its days are paid for in payroll.
  // A type that waits some months after joining (Rule based on joining date): before then, either
  // no leave of it at all, or leave with no balance that the manager decides.
  // Or, the third choice, leave they may apply for but that is unpaid: stamped so on the row, it takes
  // nothing from the balance and payroll docks it like leave without pay.
  const waiting = inWaitingPeriod(rule, startDate, employee.joiningDate);
  const eligibleFrom = waiting ? creditsStartFrom(rule, employee.joiningDate)! : null;
  const ddmmyyyy = (d: Date) => d.toISOString().slice(0, 10).split('-').reverse().join('-');
  if (waiting && rule.beforeEligible !== 'apply' && rule.beforeEligible !== 'apply_unpaid') {
    throw new LeaveError(400, `${rule.name} can be taken from ${ddmmyyyy(eligibleFrom!)}, ${rule.eligibleAfterMonths} months after joining`);
  }
  const unpaidInWaiting = waiting && rule.beforeEligible === 'apply_unpaid' && rule.unpaid !== true;
  if (unpaidInWaiting && endDate >= eligibleFrom!) {
    // One leave is either unpaid or from the balance, never half of each: ask for two.
    const lastUnpaid = new Date(eligibleFrom!.getTime() - 86_400_000);
    throw new LeaveError(400, `${rule.name} is unpaid until ${ddmmyyyy(lastUnpaid)} and paid from ${ddmmyyyy(eligibleFrom!)}: apply for the two parts separately`);
  }
  const tracksBalance = !waiting && rule.unpaid !== true && ((await leaveRulesFor(userId)).balanceTracked ?? true);

  // You cannot spend leave you do not have. Checked against the balance of
  // each period the leave touches — a year, or a month for a type processed
  // monthly — counting what is already approved *and* what is still pending,
  // so two pending requests that each fit the balance cannot overdraw it
  // together. A range that crosses a boundary is charged to both sides, each
  // checked against its own balance.
  const windows = tracksBalance ? balanceWindows(startDate, endDate, rule) : [];
  const pending = await leaves().find({ userId, type, status: 'pending', unpaid: { $ne: true } }).toArray();
  for (const window of windows) {
    // Leave is credited monthly, so a yearly window counts what will have been credited by the time the
    // leave starts (or by today, for a backdated one): a December day may use December's credit.
    const creditedBy = rule.resetOn === 'monthly' ? window.start : startDate > new Date() ? startDate : new Date();
    const balance = await getMyLeaveBalance(userId, window.year, creditedBy);
    const forType = balance.types.find((item) => item.key === type);
    if (!forType) continue;
    const daysInWindow = windows.length === 1
      ? days
      : halfDay
        ? 0.5
        : countLeaveDays(
            startDate < window.start ? window.start : startDate,
            endDate > window.end ? window.end : endDate,
            holidayDates,
            weeklyOff,
          );
    if (daysInWindow <= 0) continue;
    const held = pending
      .filter((row) => row.startDate <= window.end && row.endDate >= window.start)
      .reduce((total, row) => total + (row.days ?? 0), 0);
    const available = Math.max(0, forType.total - forType.used - held);
    if (daysInWindow > available) {
      throw new LeaveError(
        400,
        held > 0
          ? `Only ${available} day(s) of ${rule.name} left in ${window.label} — ${forType.total - forType.used} in balance, ${held} already requested`
          : `Only ${available} day(s) of ${rule.name} left in ${window.label}`,
      );
    }
  }

  const reason = input.reason.trim();
  if (reason.length > 500) {
    throw new LeaveError(400, 'Reason cannot exceed 500 characters');
  }

  const overlap = await leaves().findOne({
    userId,
    status: { $in: ['pending', 'approved'] },
    startDate: { $lte: endDate },
    endDate: { $gte: startDate },
  });
  if (overlap) {
    throw new LeaveError(409, 'A pending or approved leave already overlaps these dates');
  }

  // Uploaded before the insert so a storage failure fails the request rather
  // than leaving a leave row pointing at a document that was never stored.
  const stored = input.document
    ? await uploadLeaveDocument(userId, input.document)
    : undefined;

  const createdAt = Date.now();
  const result = await leaves().insertOne({
    userId,
    type,
    startDate,
    endDate,
    days,
    halfDay: halfDay || undefined,
    ...(unpaidInWaiting ? { unpaid: true } : {}),
    reason,
    documentKey: stored?.objectKey,
    documentName: stored ? input.document!.originalName : undefined,
    status: 'pending',
    createdAt,
    updatedAt: new Date(createdAt),
  });

  await notifyLeaveSubmitted({
    employeeUserId: employee.userId,
    requestId: String(result.insertedId),
    type,
    startDate,
    endDate,
    days,
    reason,
  });

  return await toLeaveView(
    {
      _id: result.insertedId,
      userId,
      type,
      startDate,
      endDate,
      days,
      halfDay,
      reason,
      status: 'pending',
      createdAt,
    },
    employee,
  );
}

export async function getMyLeaves(userId: string): Promise<LeaveView[]> {
  // The person and their leave in one round trip, not two; the signed-in
  // person's record is usually already in hand.
  const [employee, documents] = await Promise.all([
    requestViewerWithPhoto(userId) ?? users().findOne({ userId }, { projection: LEAVE_VIEW_EMPLOYEE }),
    leaves().find({ userId }).sort({ createdAt: -1 }).toArray(),
  ]);
  if (!employee) {
    throw new LeaveError(404, 'Employee not found');
  }
  // Their leave types name any leave HR added: looked up once for the list,
  // and only when there is such a leave, rather than once per row.
  const typeRules = documents.some((leave) => !LEAVE_TYPE_KEYS.includes(leave.type))
    ? await leaveTypeRulesFor(userId).catch((): LeaveTypeRule[] => [])
    : [];

  return Promise.all(documents.map((leave) => toLeaveView(leave, employee as User, typeRules)));
}

/**
 * A leave changed state: the attendance report (calendar, punch log, payroll)
 * and the Time office's kept answers for its company start over, so every page
 * shows what the database now says. Never fails the change it follows.
 */
function leaveChanged(userId: string): void {
  leaveChangedNow(userId).catch(() => undefined);
}
/** For HR's "On leave" day marks (attendance-override.service), which write and cancel leave rows. */
export const leaveRowChanged = leaveChanged;

/**
 * The work of `leaveChanged`. The company is the signed-in person's when known (no lookup), so the
 * report patch is registered before the response goes out and the next read waits for it.
 */
async function leaveChangedNow(userId: string): Promise<void> {
  const org = requestUserOrg() ?? (await users().findOne({ userId }, { projection: { _id: 0, org: 1 } }))?.org;
  if (!org) return;
  // The kept attendance reports re-graded for this person alone (their month, a few KB), not dropped.
  patchAttendanceReport(org, [userId]);
  // Not Suwi's company bundle: every leave change comes through a request route, whose write hook
  // patches it (lifecycle/readCache.ts); dropping it here, a moment later, would undo the patch.
  forgetSwrExcept(org, ['suwi-org-data']);
}
/** For checks: the same, awaited. */
export const __leaveChangedForCheck = leaveChangedNow;

/** The fields of a person a leave view shows. */
const LEAVE_VIEW_EMPLOYEE = {
  _id: 0, userId: 1, org: 1, name: 1, email: 1, department: 1, designation: 1, profilePhotoKey: 1, profilePhotoUrl: 1,
} as const;

/**
 * The balance of every leave type for `year`. A type processed yearly reads as
 * the year's entitlement against the year's usage; a type processed monthly
 * reads as the month `asOf` falls in (clamped into `year`): what carried in
 * plus this month's accrual, against this month's usage.
 */
export function getMyLeaveBalance(userId: string, year = new Date().getUTCFullYear(), asOf = new Date()) {
  // One balance asks for this person's shift policy several times; inside
  // the memo it is looked up once.
  return withPolicyMemo(() => leaveBalanceOf(userId, year, asOf));
}

/**
 * The balance the app shows (it asks without a year): for each type, the leave year its days are
 * being spent from today.
 *
 * A type shows what is left of the year still being spent until that year ends: 31 December, or
 * later where its days run into the next year (`graceMonths`: use by 31 January, say). Days that
 * lapse in a few days must stay on show while they can still be taken (Maxima, 28 Dec 2026: the
 * new year's 7 had replaced what was left of this year's). A type given all at once at the start
 * of the year moves to the new year's days earlier only for someone with none left, once that
 * start is within the type's apply window: they may then apply for it, and the app offers a type
 * only while it has days left. The apply check still charges each leave to the year its dates
 * fall in.
 */
export async function getAppLeaveBalance(userId: string, now = new Date()) {
  const year = now.getUTCFullYear();
  const today = new Date(Date.UTC(year, now.getUTCMonth(), now.getUTCDate()));
  const [balance, rules] = await Promise.all([getMyLeaveBalance(userId, year, now), leaveTypeRulesFor(userId)]);
  const yearly = rules.filter((rule) => rule.resetOn !== 'monthly' && !rule.unpaid);
  // The years other than this calendar one that some type shows, each read once.
  const others = new Map<number, ReturnType<typeof getMyLeaveBalance>>();
  const balanceOf = (other: number) => {
    if (other === year) return Promise.resolve(balance);
    // A year not begun is read as of its first day (a year's days given at its start are all there);
    // one already over, as of now.
    if (!others.has(other)) others.set(other, getMyLeaveBalance(userId, other, other > year ? new Date(Date.UTC(other, 0, 1)) : now));
    return others.get(other)!;
  };
  const itemOf = async (other: number, key: string) => (await balanceOf(other)).types.find((item) => item.key === key);
  const shown = new Map<string, { year: number; item: LeaveBalance['types'][number] }>();
  for (const rule of yearly) {
    const current = leaveYearOf(rule, today);
    const daysToNext = Math.round((leaveYearSpan(rule, current + 1).start.getTime() - today.getTime()) / 86_400_000);
    const nextOpen = rule.creditAt === 'year_start' && daysToNext <= rule.advanceDays;
    const mine = await itemOf(current, rule.key);
    // Days still to use stay on show until their year ends; with none left, the new year's.
    const spent = !mine || mine.remaining <= 0;
    const pick = nextOpen && spent ? current + 1 : current;
    if (pick === year) continue;
    const item = pick === current ? mine : await itemOf(pick, rule.key);
    if (item) shown.set(rule.key, { year: pick, item });
  }
  if (shown.size === 0) return balance;
  const swap = <T extends object>(key: string, item: T) => (shown.has(key) ? { ...shown.get(key)!.item, year: shown.get(key)!.year } : item);
  return {
    ...balance,
    types: balance.types.map((item) => swap(item.key, item)),
    ...Object.fromEntries(LEAVE_TYPE_KEYS.filter((key) => shown.has(key)).map((key) => [key, swap(key, balance[key as 'sick' | 'casual' | 'earned' | 'comp_off'])])),
  };
}

/** What a company-wide read (`leaveBalancesFor`) has already fetched for one person. */
type BalancePrefetch = { employee: User; reads: BalanceReads };

async function leaveBalanceOf(userId: string, year: number, asOf: Date, pre?: BalancePrefetch) {
  // The signed-in person, as requireAuth read them, when it is them.
  const viewer = pre ? null : requestViewer(userId);
  // Not the old inline photo, the enrolled face or the document list: none is read here, and they can be megabytes.
  const employeeP: Promise<User | null> = pre ? Promise.resolve(pre.employee) : viewer ? Promise.resolve(viewer as User) : users().findOne({ userId }, { projection: { _id: 0, profilePhotoUrl: 0, faceId: 0, documents: 0 } }) as Promise<User | null>;
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    if (!(await employeeP)) throw new LeaveError(404, 'Employee not found');
    throw new LeaveError(400, 'Invalid balance year');
  }
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const yearEnd = new Date(Date.UTC(year, 11, 31));
  // Everything a balance can need, asked for at once rather than in the four
  // or five rounds it used to take (each ~200 ms to the cluster).
  const reads = pre?.reads ?? balanceReads(userId, year);
  // The person, their leave types, the year's approved leave and the comp-off
  // it earned depend only on who and which year, so they are read together
  // rather than one after another; a failure is still reported in the old order.
  const [employeeR, rulesR, approvedR, compOffR] = await Promise.allSettled([
    employeeP,
    // Entitlements come from the leave types on the employee's shift template,
    // never from a table in here.
    leaveTypeRulesFor(userId),
    reads.approved,
    // Comp-off is not accrued: the balance is what approved overtime earned.
    reads.overtime.then((credit) => credit.creditedIn(yearStart, yearEnd)),
  ]);
  const employee = settled(employeeR);
  if (!employee) throw new LeaveError(404, 'Employee not found');
  const allRules = settled(rulesR);
  // Leave without pay keeps no balance, so it has neither walk nor opening.
  const rules = allRules.filter((rule) => rule.resetOn !== 'monthly' && !rule.unpaid);
  const monthlyRules = allRules.filter((rule) => rule.resetOn === 'monthly' && !rule.unpaid);
  const approved = settled(approvedR);
  const used: Record<string, number> = {};
  // The days this year's balance of each type pays for: the calendar year, or moved on where the
  // type's days run into the next year (`graceMonths`).
  const spans = new Map(allRules.map((rule) => [rule.key, leaveYearSpan(rule, year)]));
  for (const leave of approved) {
    const { start: from, end: to } = spans.get(leave.type) ?? { start: yearStart, end: yearEnd };
    if (leave.startDate > to || leave.endDate < from) continue;
    const withinYear = leave.startDate >= from && leave.endDate <= to;
    if (leave.days != null && withinYear) {
      // The count agreed at apply time — holidays already excluded.
      used[leave.type] = (used[leave.type] ?? 0) + leave.days;
      continue;
    }
    // Legacy rows, and leaves straddling a year boundary, fall back to the
    // clamped calendar span.
    const start = leave.startDate < from ? from : leave.startDate;
    const end = leave.endDate > to ? to : leave.endDate;
    used[leave.type] = (used[leave.type] ?? 0) + inclusiveDays(start, end);
  }
  const compOffEarned = settled(compOffR);
  // Taken this year before the company moved to Sowaka (loaded with its history): taken like any other.
  for (const [k, days] of (await reads.adjustments).takenBefore ?? []) {
    const [y, type] = [Number(k.slice(0, 4)), k.slice(5)];
    if (y === year) used[type] = (used[type] ?? 0) + days;
  }
  const month = asOf.getUTCFullYear() === year ? asOf.getUTCMonth() + 1 : asOf.getUTCFullYear() > year ? 12 : 1;
  // What carried in and each monthly type's walk are independent reads.
  const [openingFor, monthlyRows, adjusted] = await Promise.all([
    openingBalances(year, rules, reads, employee),
    Promise.all(monthlyRules.map((rule) => monthlyBalance(employee, rule, year, month, reads))),
    reads.adjustments,
  ]);
  // A type that earns by days present for this person's location reads their attendance, once per type.
  const byPresence = new Map<string, number>(await Promise.all(
    rules.filter((rule) => rule.key !== 'comp_off' && earnsByDaysPresent(rule, employee.location))
      .map(async (rule) => [rule.key, await accruedLeaveDays(rule, yearStart, yearEnd, asOf, employee)] as [string, number]),
  ));
  const entitlement = (key: Leave['type']) => {
    const rule = rules.find((item) => item.key === key);
    // Credited month by month at the template's rate: the months of the year so far (from joining, if later).
    const accrued = key === 'comp_off' ? compOffEarned : rule ? byPresence.get(rule.key) ?? creditedDays(rule, yearStart, yearEnd, asOf, employee.joiningDate) : 0;
    // Plus HR's change to this year's total, if any (Employee › Requests › Leave balance).
    return round(accrued + (openingFor[key] ?? 0) + (adjusted.get(`${year}:${key}`) ?? 0));
  };

  const monthly: Partial<Record<Leave['type'], MonthlyBalance>> = {};
  monthlyRules.forEach((rule, i) => {
    monthly[rule.key as Leave['type']] = monthlyRows[i];
  });
  // A yearly type's total is HR-editable; a monthly one resets each month, so it is not.
  const item = (key: Leave['type']) => monthly[key] ?? { ...balanceItem(entitlement(key), used[key] ?? 0), editable: true as const };
  // Still in a type's waiting period, where they may apply anyway: no balance yet, the manager decides.
  const waitingOpen = (rule: LeaveTypeRule) => rule.beforeEligible === 'apply' && inWaitingPeriod(rule, asOf, employee.joiningDate);
  // Still waiting where they may apply but unpaid: like leave without pay for now (no balance, every
  // day loss of pay), which is also how app builds that predate `noBalanceYet` let them pick it.
  const waitingUnpaid = (rule: LeaveTypeRule) => rule.beforeEligible === 'apply_unpaid' && inWaitingPeriod(rule, asOf, employee.joiningDate);
  // Leave without pay has no balance: nothing accrues, nothing runs out, and
  // the app says "Unlimited · unpaid" instead of a count. What was taken this
  // year is still told.
  const unpaidItem = (key: Leave['type']) => ({ ...balanceItem(0, round(used[key] ?? 0)), unlimited: true as const, unpaid: true as const });

  return {
    year,
    // Every type on their template, in the template's order — what the app
    // shows. A type HR adds appears here without an app release.
    types: allRules.map((rule) => ({ key: rule.key, name: rule.name, ...(rule.unpaid ? unpaidItem(rule.key) : waitingUnpaid(rule) ? { ...balanceItem(0, 0), unlimited: true as const, unpaid: true as const, noBalanceYet: true as const } : waitingOpen(rule) ? { ...item(rule.key), noBalanceYet: true as const } : item(rule.key)) })),
    // The four original types by name, for app builds that predate `types`.
    ...(Object.fromEntries(LEAVE_TYPE_KEYS.map((key) => [key, item(key)])) as Record<'sick' | 'casual' | 'earned' | 'comp_off', ReturnType<typeof item>>),
  };
}

type MonthlyBalance = ReturnType<typeof balanceItem> & { cadence: 'monthly'; period: string };

/**
 * A monthly type is closed at the end of every month: what is left carries
 * into the next month up to the carry-forward limit, is encashed per the rule,
 * and the rest lapses — the same split a year-end applies, twelve times over.
 * Nothing is written down; the figure for a month is walked from the months
 * before it, starting where the system began holding the employee's records
 * (or their joining month, whichever is later), so a limit of zero means a
 * month always opens on its own accrual and nothing else.
 */
async function monthlyBalance(
  employee: User,
  rule: LeaveTypeRule,
  year: number,
  month: number,
  reads: BalanceReads,
): Promise<MonthlyBalance> {
  const monthStart = (y: number, m0: number) => new Date(Date.UTC(y, m0, 1));
  const monthEnd = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0));
  const target = monthStart(year, month - 1);

  // Where the walk begins: last January if that year was tracked, else this
  // one — never before the employee joined.
  const priorTracked = await reads.priorTracked;
  let cursor = monthStart(priorTracked ? year - 1 : year, 0);
  const joined = employee.joiningDate ? monthStart(employee.joiningDate.getUTCFullYear(), employee.joiningDate.getUTCMonth()) : null;
  if (joined && joined > cursor && joined <= target) cursor = joined;
  const walkEnd = monthEnd(year, month - 1);

  // The walk never starts before last January nor ends after this December,
  // so its leave is inside what `balanceReads` fetched.
  const walkStart = cursor;
  const approved = (await reads.approved).filter(
    (leave) => leave.type === rule.key && leave.startDate <= walkEnd && leave.endDate >= walkStart,
  );
  const usedIn = (start: Date, end: Date) => approved.reduce((total, leave) => {
    const inside = leave.startDate >= start && leave.endDate <= end;
    if (leave.days != null && inside) return total + leave.days;
    const from = leave.startDate < start ? start : leave.startDate;
    const to = leave.endDate > end ? end : leave.endDate;
    return from > to ? total : total + inclusiveDays(from, to);
  }, 0);
  // Comp-off accrues from approved overtime rather than at a monthly rate.
  const earnedIn = rule.key === 'comp_off'
    ? (await reads.overtime).byMonth(cursor, walkEnd)
    // Nothing before the month credits start (N months after joining, where the type says so).
    : (month: Date) => (creditsStarted(rule, month, employee.joiningDate) ? monthCredit(rule) : 0);

  let carried = 0;
  while (cursor < target) {
    const end = monthEnd(cursor.getUTCFullYear(), cursor.getUTCMonth());
    const closing = carried + earnedIn(cursor) - usedIn(cursor, end);
    carried = processYearEnd(closing, rule).carried;
    cursor = monthStart(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1);
  }
  const total = round(carried + earnedIn(target));
  const used = round(usedIn(target, walkEnd));
  return { ...balanceItem(total, used), cadence: 'monthly', period: `${year}-${String(month).padStart(2, '0')}` };
}

type BalanceReads = ReturnType<typeof balanceReads>;

/**
 * Everything a balance for `year` may read, all started at once: approved
 * leave and approved overtime from last January to this December (every
 * window below — this year, last year, a monthly walk — is cut from these in
 * memory, and none reaches outside them), whether last year was tracked, and
 * the year-end rows last year's close wrote. Each is awaited only where it is
 * used, so a failed read fails the balance only where it did before.
 */
function balanceReads(userId: string, year: number) {
  const priorStart = new Date(Date.UTC(year - 1, 0, 1));
  const priorEnd = new Date(Date.UTC(year - 1, 11, 31));
  const yearEnd = new Date(Date.UTC(year, 11, 31));
  const reads = {
    approved: leaves()
      // A leave taken unpaid (in a waiting period after joining) took nothing from any balance.
      .find({ userId, status: 'approved', unpaid: { $ne: true }, startDate: { $lte: spendEnd(year) }, endDate: { $gte: priorStart } })
      .toArray(),
    overtime: Promise.all([
      overtimeRequests().find({ userId, status: 'approved', workDate: { $gte: priorStart, $lte: yearEnd } }).toArray(),
      fullDayHoursFor(userId),
      // A week off or holiday worked, where their overtime template gives a comp-off day for it by itself.
      compOffFromOffDaysWorkedOf(userId, priorStart, yearEnd),
    ]).then(([approved, fullDayHours, worked]) => compOffCredit([...approved, ...worked], fullDayHours)),
    priorTracked: yearWasTracked(userId, priorStart, priorEnd),
    // What last year's close carried, by type; a type it never closed is absent.
    yearEnds: carriedFromYearEndRuns(userId, year),
    // HR's changes to the totals, this year and last, as "year:type" -> days (and days taken before Sowaka).
    adjustments: leaveBalanceAdjustments()
      .find({ userId, year: { $in: [year - 1, year] } }, { projection: { _id: 0, year: 1, type: 1, days: 1, takenBefore: 1 } })
      .toArray()
      .then(adjustmentMaps),
  };
  for (const read of Object.values(reads)) (read as Promise<unknown>).catch(() => undefined);
  return reads;
}

/**
 * The last day a balance for `year` can be charged with: a type's days may run up to eleven months
 * into the next year (`graceMonths`), so approved leave is read that far. Every window cut from
 * the rows has its own ends, so the extra months change nothing for a type that ends in December.
 */
const spendEnd = (year: number) => new Date(Date.UTC(year + 1, 11, 0));

/**
 * The adjustment rows as "year:type" -> HR's change to the total (a Map, as every reader takes it), with
 * the days taken before Sowaka beside it as `.takenBefore`, the same keys.
 */
function adjustmentMaps(rows: { year: number; type: string; days: number; takenBefore?: number }[]) {
  const totals = new Map(rows.map((row) => [`${row.year}:${row.type}`, row.days])) as Map<string, number> & { takenBefore: Map<string, number> };
  totals.takenBefore = new Map(rows.filter((row) => row.takenBefore).map((row) => [`${row.year}:${row.type}`, row.takenBefore!]));
  return totals;
}

/** One person's balance, as `getMyLeaveBalance` answers it. */
export type LeaveBalance = Awaited<ReturnType<typeof leaveBalanceOf>>;

/**
 * Many people's balances for `year` at once (Time office › Leave balances, the
 * balance import): exactly what `getMyLeaveBalance` gives each of them, but
 * read as a company. Their policies come from one batched lookup, and their
 * approved leave, overtime, last year's close and HR's changes from one query
 * each by `$in`, cut per person in memory; only "was last year tracked" for
 * someone with no leave last year is still asked per person (one indexed
 * count). Someone whose balance cannot be worked out is in `failed`.
 */
export function leaveBalancesFor(people: User[], year = new Date().getUTCFullYear(), asOf = new Date()) {
  return withPolicyMemo(async () => {
    const out = new Map<string, LeaveBalance>();
    const failed = new Map<string, string>();
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new LeaveError(400, 'Invalid balance year');
    const ids = people.map((p) => p.userId);
    if (ids.length === 0) return { balances: out, failed, policies: new Map<string, Awaited<ReturnType<typeof policyForUser>>>() };
    const priorStart = new Date(Date.UTC(year - 1, 0, 1));
    const priorEnd = new Date(Date.UTC(year - 1, 11, 31));
    const yearEnd = new Date(Date.UTC(year, 11, 31));
    const [, approved, overtime, leftLeaveLastYear, yearEndRows, adjustmentRows] = await Promise.all([
      primePolicyMemo(people),
      leaves().find({ userId: { $in: ids }, status: 'approved', unpaid: { $ne: true }, startDate: { $lte: spendEnd(year) }, endDate: { $gte: priorStart } }).toArray(),
      overtimeRequests().find({ userId: { $in: ids }, status: 'approved', workDate: { $gte: priorStart, $lte: yearEnd } }).toArray(),
      // A leave taken back is no sign the year was tracked (as `yearWasTracked`).
      leaves().distinct('userId', { userId: { $in: ids }, status: { $ne: 'cancelled' }, startDate: { $lte: priorEnd }, endDate: { $gte: priorStart } }),
      leaveYearEnds().find({ userId: { $in: ids }, year: year - 1 }, { projection: { _id: 0, userId: 1, type: 1, carried: 1 } }).toArray(),
      leaveBalanceAdjustments().find({ userId: { $in: ids }, year: { $in: [year - 1, year] } }, { projection: { _id: 0, userId: 1, year: 1, type: 1, days: 1, takenBefore: 1 } }).toArray(),
    ]);
    const group = <T extends { userId: string }>(rows: T[]) => {
      const by = new Map<string, T[]>();
      for (const row of rows) by.set(row.userId, [...(by.get(row.userId) ?? []), row]);
      return by;
    };
    const approvedBy = group(approved);
    const overtimeBy = group(overtime);
    const yearEndsBy = group(yearEndRows as { userId: string; type: LeaveTypeKey; carried: number }[]);
    const adjustmentsBy = group(adjustmentRows);
    const trackedByLeave = new Set(leftLeaveLastYear as string[]);
    const policies = new Map<string, Awaited<ReturnType<typeof policyForUser>>>();
    const one = async (employee: User) => {
      const userId = employee.userId;
      const carried = new Map<LeaveTypeKey, number>();
      // The first row per type, as `carriedFromRuns` picks it.
      for (const row of yearEndsBy.get(userId) ?? []) if (!carried.has(row.type)) carried.set(row.type, row.carried);
      const reads: BalanceReads = {
        approved: Promise.resolve(approvedBy.get(userId) ?? []),
        overtime: Promise.all([fullDayHoursFor(userId), compOffFromOffDaysWorked(employee, priorStart, yearEnd)])
          .then(([hours, worked]) => compOffCredit([...(overtimeBy.get(userId) ?? []), ...worked], hours)),
        priorTracked: trackedByLeave.has(userId)
          ? Promise.resolve(true)
          : attendanceRecords()
            .countDocuments({ userId, workDate: { $gte: priorStart.toISOString().slice(0, 10), $lte: priorEnd.toISOString().slice(0, 10) } }, { limit: 1 })
            .then((n) => n > 0),
        yearEnds: Promise.resolve(carried),
        adjustments: Promise.resolve(adjustmentMaps(adjustmentsBy.get(userId) ?? [])),
      };
      for (const read of Object.values(reads)) (read as Promise<unknown>).catch(() => undefined);
      try {
        const [balance, policy] = await Promise.all([leaveBalanceOf(userId, year, asOf, { employee, reads }), policyForUser(userId)]);
        out.set(userId, balance);
        policies.set(userId, policy);
      } catch (error) {
        failed.set(userId, error instanceof Error ? error.message : 'Could not work out the balance');
      }
    };
    // A few at a time: the per-person count above is the only read left, and the pool stays free for others.
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(16, people.length) }, async () => {
      while (next < people.length) await one(people[next++]);
    }));
    return { balances: out, failed, policies };
  });
}

/**
 * Comp-off earned by approved overtime, for any window inside the requests
 * given.
 *
 * A request taken as comp-off credits the days chosen (1 or 0.5); one taken
 * as overtime pay credits nothing, payroll pays it. A request from before the
 * choice credits the half or full day claimed, as it always did — a record
 * older still is graded by its hours against the shift's full-day threshold.
 * Only approved requests are read, so a declined one (or an approval later
 * undone) credits nothing.
 */
function compOffCredit(approved: OvertimeRequest[], fullDayHours: number) {
  const inWindow = (from: Date, to: Date) => approved.filter((request) => request.workDate >= from && request.workDate <= to);
  const credit = (request: OvertimeRequest) => compOffDaysOf(request, fullDayHours);
  return {
    /** Days credited in a window. */
    creditedIn: (from: Date, to: Date) => round(inWindow(from, to).reduce((total, request) => total + credit(request), 0)),
    /** Credited per month in a window, as a lookup by the month's first day. */
    byMonth: (from: Date, to: Date): ((monthStart: Date) => number) => {
      const byMonth = new Map<string, number>();
      for (const request of inWindow(from, to)) {
        const key = `${request.workDate.getUTCFullYear()}-${request.workDate.getUTCMonth()}`;
        byMonth.set(key, (byMonth.get(key) ?? 0) + credit(request));
      }
      return (monthStart) => round(byMonth.get(`${monthStart.getUTCFullYear()}-${monthStart.getUTCMonth()}`) ?? 0);
    },
  };
}

/**
 * What last year's closing balance carries into this one, per the carry-forward
 * limit HR set.
 *
 * Only from a year the system actually tracked. Without that guard an org
 * adopting Sowaka mid-life hands every employee the full carry-forward on day
 * one: with no records for last year, "accrued minus used" reads as a whole
 * year accrued and nothing taken. A year counts as tracked for an employee once
 * there is any leave or attendance record of theirs inside it.
 *
 * Looks back exactly one year: going further would need every prior year's
 * usage, and an opening balance older than that cannot be reconstructed.
 */
/**
 * The opening balance for each type.
 *
 * If a year-end run has closed last year, that run's `carried` is the answer —
 * a recorded fact that cannot move because someone edited the policy since.
 * Only when no run exists does this fall back to deriving it.
 */
async function openingBalances(
  year: number,
  rules: LeaveTypeRule[],
  reads: BalanceReads,
  employee: Pick<User, 'userId' | 'org' | 'location' | 'joiningDate'>,
): Promise<Partial<Record<Leave['type'], number>>> {
  const recorded: Partial<Record<Leave['type'], number>> = {};
  const missing: LeaveTypeRule[] = [];
  // Last year's figures are read alongside the year-end rows rather than
  // after them; they are only used for the types no year-end recorded.
  const lastYear = priorYearReads(year, reads);
  lastYear.catch(() => undefined);
  // Every type's row in the one read.
  const carriedByType = await reads.yearEnds;
  rules.forEach((rule) => {
    const carried = carriedByType.get(rule.key as LeaveTypeKey);
    if (carried != null) recorded[rule.key as Leave['type']] = carried;
    else missing.push(rule);
  });
  if (missing.length === 0) return recorded;
  // Per type, not all-or-nothing: a type whose year-end has been recorded uses
  // that figure, and one that has not is still derived. Short-circuiting on
  // the first recorded type left every other type opening at zero — a
  // financial-year type looked emptied the moment a calendar-year one closed.
  const derived = await carriedForwardInto(year, missing, lastYear, employee);
  return { ...derived, ...recorded };
}

/**
 * What `carriedForwardInto` reads about last year: whether it was tracked,
 * its approved leave and its comp-off. The last two only count when the year
 * was tracked, so their failures only count then too.
 */
async function priorYearReads(year: number, reads: BalanceReads) {
  const priorStart = new Date(Date.UTC(year - 1, 0, 1));
  const priorEnd = new Date(Date.UTC(year - 1, 11, 31));
  const [tracked, prior, priorCompOff] = await Promise.allSettled([
    reads.priorTracked,
    // Every row: each type's last year is cut from them by its own span (`carriedForwardInto`).
    reads.approved,
    reads.overtime.then((credit) => credit.creditedIn(priorStart, priorEnd)),
  ]);
  if (!settled(tracked)) return null;
  return { prior: settled(prior), priorCompOff: settled(priorCompOff), adjusted: await reads.adjustments };
}

async function carriedForwardInto(
  year: number,
  rules: LeaveTypeRule[],
  reads: ReturnType<typeof priorYearReads>,
  employee: Pick<User, 'userId' | 'org' | 'location' | 'joiningDate'>,
): Promise<Partial<Record<Leave['type'], number>>> {
  const priorStart = new Date(Date.UTC(year - 1, 0, 1));
  const priorEnd = new Date(Date.UTC(year - 1, 11, 31));
  const lastYear = await reads;
  if (!lastYear) return {};
  const { prior, priorCompOff, adjusted } = lastYear;
  // What last year's balance of a type paid for: the days of its own span (the calendar year, or
  // moved on where the type's days run into the next year).
  const usedLastYear = (rule: LeaveTypeRule) => {
    const { start: from, end: to } = leaveYearSpan(rule, year - 1);
    let total = 0;
    for (const leave of prior) {
      if (leave.type !== rule.key || leave.startDate > to || leave.endDate < from) continue;
      const start = leave.startDate < from ? from : leave.startDate;
      const end = leave.endDate > to ? to : leave.endDate;
      total += leave.days != null && leave.startDate >= from && leave.endDate <= to ? leave.days : inclusiveDays(start, end);
    }
    return total;
  };

  const opening: Partial<Record<Leave['type'], number>> = {};
  for (const rule of rules) {
    // Last year is over: every month of it from joining was credited.
    const accrued = rule.key === 'comp_off' ? priorCompOff : await accruedLeaveDays(rule, priorStart, priorEnd, priorEnd, employee);
    const closing = accrued + (adjusted.get(`${year - 1}:${rule.key}`) ?? 0) - usedLastYear(rule) - (adjusted.takenBefore?.get(`${year - 1}:${rule.key}`) ?? 0);
    opening[rule.key as Leave['type']] = round(processYearEnd(closing, rule).carried);
  }
  return opening;
}

/**
 * Whether the system holds anything for this employee in a given year. A year
 * with no leave and no attendance was not being tracked, so nothing can be
 * carried out of it.
 */
async function yearWasTracked(userId: string, from: Date, to: Date): Promise<boolean> {
  const [leaveCount, attendanceCount] = await Promise.all([
    // A leave taken back is no sign the year was tracked.
    leaves().countDocuments({ userId, status: { $ne: 'cancelled' }, startDate: { $lte: to }, endDate: { $gte: from } }, { limit: 1 }),
    attendanceRecords().countDocuments(
      { userId, workDate: { $gte: from.toISOString().slice(0, 10), $lte: to.toISOString().slice(0, 10) } },
      { limit: 1 },
    ),
  ]);
  return leaveCount > 0 || attendanceCount > 0;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** A settled result as `await` would have given it: the value, or the error thrown. */
function settled<T>(result: PromiseSettledResult<T>): T {
  if (result.status === 'rejected') throw result.reason;
  return result.value;
}

export async function getManagerLeaveInbox(managerUserId: string): Promise<LeaveView[]> {
  const reports = await users()
    .find({ managerUserId })
    .project<
      Pick<
        User,
        | 'userId'
        | 'org'
        | 'name'
        | 'email'
        | 'department'
        | 'designation'
        | 'profilePhotoKey'
        | 'profilePhotoUrl'
      >
    >({
      userId: 1,
      // For the batch policy lookup that names a custom leave type.
      org: 1,
      name: 1,
      email: 1,
      department: 1,
      designation: 1,
      // Their face on the request card; without these the row comes back
      // without a photo however well the view resolves one.
      profilePhotoKey: 1,
      profilePhotoUrl: 1,
    })
    .toArray();

  if (reports.length === 0) {
    return [];
  }

  const employeeById = new Map(reports.map((employee) => [employee.userId, employee]));
  const documents = await leaves()
    .find({ userId: { $in: reports.map((employee) => employee.userId) } })
    .sort({ status: -1, createdAt: -1 })
    .toArray();

  // A leave type HR added is named from its owner's template: every such
  // owner's policy in one batch, rather than two trips per row.
  const customOwners = reports.filter((employee) =>
    documents.some((leave) => leave.userId === employee.userId && !LEAVE_TYPE_KEYS.includes(leave.type)));
  const policies = customOwners.length
    ? await policiesForPeople(customOwners).catch(() => null)
    : null;

  return Promise.all(
    documents.map((leave) => {
      const employee = employeeById.get(leave.userId);
      if (!employee) {
        throw new LeaveError(409, 'Leave has an invalid employee reference');
      }
      return toLeaveView(leave, employee as User, policies?.get(leave.userId)?.leave.types);
    }),
  );
}

export async function decideLeave(
  managerUserId: string,
  leaveIdInput: string,
  input: { decision: string; managerNote?: string },
): Promise<LeaveView> {
  if (!ObjectId.isValid(leaveIdInput)) {
    throw new LeaveError(400, 'Invalid leave ID');
  }

  const decision = input.decision.trim().toLowerCase() as LeaveStatus;
  if (!decisionStatuses.has(decision)) {
    throw new LeaveError(400, 'Decision must be approved or declined');
  }

  const leaveId = new ObjectId(leaveIdInput);
  const leave = await leaves().findOne({ _id: leaveId });
  if (!leave) {
    throw new LeaveError(404, 'Leave request not found');
  }

  const employee = await users().findOne({ userId: leave.userId });
  // Who signs off is the org's call, from Policies › Leaves.
  const rules = await approvalRulesFor(leave.userId, 'leave');
  if (!managerMayDecide(rules.approver)) {
    throw new LeaveError(403, `Leave is approved by ${rules.approver}, not by the reporting manager`);
  }
  if (!employee || employee.managerUserId !== managerUserId) {
    throw new LeaveError(403, 'Only the employee’s current manager can decide this leave');
  }
  if (leave.status === 'cancelled') {
    throw new LeaveError(409, 'The employee cancelled this leave');
  }
  if (leave.status !== 'pending') {
    throw new LeaveError(409, 'Leave request has already been decided');
  }

  const managerNote = input.managerNote?.trim();
  if (decision === 'declined' && !managerNote) {
    throw new LeaveError(400, 'A decline reason is required');
  }
  if (managerNote && managerNote.length > 500) {
    throw new LeaveError(400, 'Manager note cannot exceed 500 characters');
  }

  const decidedAt = new Date();
  const updateFields: Partial<Leave> = {
    status: decision,
    decidedByUserId: managerUserId,
    decidedByRole: 'manager',
    decidedAt,
    updatedAt: decidedAt,
  };
  if (managerNote) updateFields.managerNote = managerNote;
  const updated = await leaves().findOneAndUpdate(
    { _id: leaveId, status: 'pending' },
    {
      $set: updateFields,
    },
    { returnDocument: 'after' },
  );
  if (!updated) {
    throw new LeaveError(409, 'Leave request has already been decided');
  }
  leaveChanged(updated.userId);

  await notifyLeaveDecided({
    employeeUserId: employee.userId,
    requestId: String(leaveId),
    type: leave.type,
    startDate: leave.startDate,
    endDate: leave.endDate,
    days: leave.days,
    approved: decision === 'approved',
    comment: input.managerNote?.trim() ?? '',
    decidedByUserId: managerUserId,
  });

  return await toLeaveView(updated, employee);
}

/**
 * The employee takes back a leave. One still with the manager is withdrawn at once; one already
 * approved becomes a cancellation request and stays approved (counting in the balance, the
 * calendar and payroll) until its approver agrees (see `decideLeaveCancellation`). Either way the
 * row stays, so the history keeps it; the balance, the calendar, payroll and the reminders all ask
 * for pending or approved rows by name, so once cancelled it counts nowhere. How far back is the
 * leave type's to say (see `assertCancellableNow`). The approvers hear about it, with whatever
 * note the employee left them.
 */
export async function cancelLeave(userId: string, leaveIdInput: string, input: { note?: string } = {}): Promise<LeaveView> {
  if (!ObjectId.isValid(leaveIdInput)) {
    throw new LeaveError(400, 'Invalid leave ID');
  }
  const leaveId = new ObjectId(leaveIdInput);
  const leave = await leaves().findOne({ _id: leaveId });
  if (!leave || leave.userId !== userId) {
    throw new LeaveError(404, 'Leave request not found');
  }
  if (leave.status === 'cancelled') {
    throw new LeaveError(409, 'This leave has already been cancelled');
  }
  if (leave.status === 'declined') {
    throw new LeaveError(409, 'A declined leave has nothing to cancel');
  }
  if (leave.status === 'approved' && leave.cancelRequest?.status === 'pending') {
    throw new LeaveError(409, 'Your cancellation request is already with your manager');
  }
  await assertCancellableNow(leave);
  const note = input.note?.trim() ?? '';
  if (note.length > 500) {
    throw new LeaveError(400, 'Note cannot exceed 500 characters');
  }
  const employee = await users().findOne({ userId });
  if (!employee) {
    throw new LeaveError(404, 'Employee not found');
  }
  const now = new Date();
  const days = leave.days ?? inclusiveDays(leave.startDate, leave.endDate);

  if (leave.status === 'approved') {
    // Approved: the approver signs off on taking it back. A request declined before may be asked
    // again; one still waiting may not.
    const cancelRequest: LeaveCancelRequest = { requestedAt: now, status: 'pending', ...(note ? { note } : {}) };
    const updated = await leaves().findOneAndUpdate(
      { _id: leaveId, status: 'approved', 'cancelRequest.status': { $ne: 'pending' } },
      { $set: { cancelRequest, updatedAt: now } },
      { returnDocument: 'after' },
    );
    if (!updated) {
      throw new LeaveError(409, 'This leave has changed. Refresh and try again.');
    }
    leaveChanged(updated.userId);
    await notifyLeaveCancellationRequested({
      employeeUserId: userId,
      requestId: String(leaveId),
      type: leave.type,
      startDate: leave.startDate,
      endDate: leave.endDate,
      days,
      note,
    });
    return await toLeaveView(updated, employee);
  }

  // Still pending: withdrawn, there is nothing to approve.
  const updated = await leaves().findOneAndUpdate(
    { _id: leaveId, status: 'pending' },
    { $set: { status: 'cancelled', cancelledAt: now, updatedAt: now, ...(note ? { cancelNote: note } : {}) } },
    { returnDocument: 'after' },
  );
  if (!updated) {
    throw new LeaveError(409, 'This leave has already been decided');
  }
  leaveChanged(updated.userId);

  await notifyLeaveCancelled({
    employeeUserId: userId,
    requestId: String(leaveId),
    type: leave.type,
    startDate: leave.startDate,
    endDate: leave.endDate,
    days,
    wasApproved: false,
    note,
  });

  return await toLeaveView(updated, employee);
}

/**
 * Whether a leave can be taken back today. A leave can be cancelled as far back as its type lets
 * it be applied for: today and later always (its own first day too: plans change in the
 * morning), an earlier start only within the type's backdating window (allowBackdated +
 * backdatedDays, the window applyLeave uses), and never under a payroll already run for the month
 * it started in. Checked when the employee asks, and again when an approver agrees to a
 * cancellation request, since days may have passed in between.
 */
async function assertCancellableNow(leave: Leave): Promise<void> {
  // Dates are stored as UTC midnight of the calendar day; today is the day it is in India, where
  // every org works, so at 02:00 IST a leave starting that day has begun, as the app sees it.
  const istDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const today = new Date(`${istDay}T00:00:00.000Z`);
  const daysAgo = Math.round((today.getTime() - leave.startDate.getTime()) / 86_400_000);
  if (daysAgo <= 0) return;
  const rule = (await leaveTypeRulesFor(leave.userId)).find((item) => item.key === leave.type);
  if (!rule?.allowBackdated || daysAgo > rule.backdatedDays) {
    throw new LeaveError(
      409,
      rule?.allowBackdated
        ? `${rule.name} can be cancelled up to ${rule.backdatedDays} days back. Ask HR.`
        : `${rule?.name ?? 'This leave'} can't be cancelled once it has started. Ask HR.`,
    );
  }
  const { lockedPeriods } = await import('./employeePayroll.common');
  const period = leave.startDate.toISOString().slice(0, 7);
  const org = (await users().findOne({ userId: leave.userId }, { projection: { _id: 0, org: 1 } }))?.org ?? '';
  if ((await lockedPeriods(org, period, period)).has(period)) {
    throw new LeaveError(409, 'Payroll for that month has already been run, so this leave can\'t be cancelled here. Ask HR.');
  }
}

/**
 * The approver answers an employee's request to cancel an approved leave. Approved, the leave is
 * cancelled (its days come back, it leaves the calendar and payroll) with the employee's note
 * kept; declined, it stays approved and the employee hears why. Whoever decides the leave decides
 * this: `as: 'manager'` is the reporting manager when the policy names them; `as: 'admin'` is HR
 * from the dashboard, as an override where the policy allows one. The cancellation window and the
 * payroll lock are checked again before approving.
 */
export async function decideLeaveCancellation(
  deciderUserId: string,
  leaveIdInput: string,
  input: { decision: string; note?: string },
  as: 'manager' | 'admin',
): Promise<LeaveView> {
  if (!ObjectId.isValid(leaveIdInput)) {
    throw new LeaveError(400, 'Invalid leave ID');
  }
  const decision = input.decision.trim().toLowerCase();
  if (decision !== 'approved' && decision !== 'declined') {
    throw new LeaveError(400, 'Decision must be approved or declined');
  }
  const leaveId = new ObjectId(leaveIdInput);
  const leave = await leaves().findOne({ _id: leaveId });
  // A manager on the dashboard decides for their own team only.
  if (as === 'admin' && leave) await assertInTeam(deciderUserId, leave.userId);
  if (!leave) {
    throw new LeaveError(404, 'Leave request not found');
  }
  const employee = await users().findOne({ userId: leave.userId });
  if (!employee) {
    throw new LeaveError(409, 'Leave has an invalid employee reference');
  }
  const rules = await approvalRulesFor(leave.userId, 'leave');
  if (as === 'manager') {
    if (!managerMayDecide(rules.approver)) {
      throw new LeaveError(403, `Leave is approved by ${rules.approver}, not by the reporting manager`);
    }
    if (employee.managerUserId !== deciderUserId) {
      throw new LeaveError(403, 'Only the employee’s current manager can decide this cancellation');
    }
  } else {
    if (leave.userId === deciderUserId) {
      throw new LeaveError(403, 'You cannot override your own request');
    }
    const admin = await users().findOne({ userId: deciderUserId }, { projection: { _id: 0, org: 1 } });
    if (!admin?.org || admin.org !== employee.org) {
      throw new LeaveError(404, 'Leave request not found');
    }
    if (!hrMayDecide(rules.approver, rules.hrOverride)) {
      throw new LeaveError(403, 'HR override is switched off for leave in this organisation');
    }
  }
  if (leave.status !== 'approved' || leave.cancelRequest?.status !== 'pending') {
    throw new LeaveError(
      409,
      leave.status === 'cancelled' ? 'This leave has already been cancelled' : 'There is no cancellation request waiting on this leave',
    );
  }
  const note = input.note?.trim() ?? '';
  if (note.length > 500) {
    throw new LeaveError(400, 'Note cannot exceed 500 characters');
  }
  if (decision === 'approved') {
    await assertCancellableNow(leave);
  }

  const now = new Date();
  const decided: Record<string, unknown> = {
    'cancelRequest.status': decision,
    'cancelRequest.decidedAt': now,
    'cancelRequest.decidedByUserId': deciderUserId,
    'cancelRequest.decidedByRole': as,
    updatedAt: now,
  };
  if (note) decided['cancelRequest.decisionNote'] = note;
  if (decision === 'approved') {
    decided.status = 'cancelled';
    decided.cancelledAt = now;
    const requestNote = leave.cancelRequest.note?.trim() ?? '';
    if (requestNote) decided.cancelNote = requestNote;
  }
  const updated = await leaves().findOneAndUpdate(
    { _id: leaveId, status: 'approved', 'cancelRequest.status': 'pending' },
    { $set: decided },
    { returnDocument: 'after' },
  );
  if (!updated) {
    throw new LeaveError(409, 'This cancellation request has already been decided');
  }
  leaveChanged(updated.userId);

  await notifyLeaveCancellationDecided({
    employeeUserId: employee.userId,
    requestId: String(leaveId),
    type: leave.type,
    startDate: leave.startDate,
    endDate: leave.endDate,
    days: leave.days ?? inclusiveDays(leave.startDate, leave.endDate),
    approved: decision === 'approved',
    comment: note,
    decidedByUserId: deciderUserId,
  });

  return await toLeaveView(updated, employee);
}

/**
 * HR cancels a leave from the dashboard: an approved one (its days go back on
 * the balance and it leaves the calendar and payroll) or a pending one. An
 * override, so the employee's cancellation window does not apply, but a month
 * whose payroll has run cannot change, and HR never cancels their own.
 */
export async function adminCancelLeave(adminUserId: string, leaveIdInput: string, input: { note?: string } = {}): Promise<LeaveView> {
  if (!ObjectId.isValid(leaveIdInput)) throw new LeaveError(400, 'Invalid leave ID');
  const leaveId = new ObjectId(leaveIdInput);
  const leave = await leaves().findOne({ _id: leaveId });
  if (!leave) throw new LeaveError(404, 'Leave request not found');
  if (leave.userId === adminUserId) throw new LeaveError(403, 'You cannot override your own request');
  await assertInTeam(adminUserId, leave.userId);
  const [admin, employee] = await Promise.all([
    users().findOne({ userId: adminUserId }, { projection: { _id: 0, org: 1 } }),
    users().findOne({ userId: leave.userId }),
  ]);
  if (!employee || !admin?.org || admin.org !== employee.org) throw new LeaveError(404, 'Leave request not found');
  const rules = await approvalRulesFor(leave.userId, 'leave');
  if (!hrMayDecide(rules.approver, rules.hrOverride)) throw new LeaveError(403, 'HR override is switched off for leave in this organisation');
  if (leave.status !== 'approved' && leave.status !== 'pending') {
    throw new LeaveError(409, leave.status === 'cancelled' ? 'This leave has already been cancelled' : 'A declined leave has nothing to cancel');
  }
  const { lockedPeriods } = await import('./employeePayroll.common');
  const period = leave.startDate.toISOString().slice(0, 7);
  if ((await lockedPeriods(employee.org ?? '', period, period)).has(period)) {
    throw new LeaveError(409, 'Payroll for that month has already been run, so this leave can no longer be cancelled');
  }
  const note = input.note?.trim() ?? '';
  if (note.length > 500) throw new LeaveError(400, 'Note cannot exceed 500 characters');
  const now = new Date();
  const updated = await leaves().findOneAndUpdate(
    { _id: leaveId, status: leave.status },
    { $set: { status: 'cancelled', cancelledAt: now, cancelledByUserId: adminUserId, cancelledByRole: 'admin', updatedAt: now, ...(note ? { cancelNote: note } : {}) } },
    { returnDocument: 'after' },
  );
  if (!updated) throw new LeaveError(409, 'This leave has changed. Refresh and try again.');
  leaveChanged(updated.userId);
  await notifyLeaveCancelled({
    employeeUserId: employee.userId,
    requestId: String(leaveId),
    type: leave.type,
    startDate: leave.startDate,
    endDate: leave.endDate,
    days: leave.days ?? inclusiveDays(leave.startDate, leave.endDate),
    wasApproved: leave.status === 'approved',
    note,
  });
  return await toLeaveView(updated, employee);
}

/** Org-wide list of every leave, for the HR dashboard. */
export async function listAllLeavesForAdmin(adminUserId: string, opts: { status?: string } = {}): Promise<(LeaveView & { unpaid?: true })[]> {
  // The roster and its leaves in one round trip, each person trimmed to what
  // the card shows.
  const { employees, rows } = await orgUsersWithRows(adminUserId, leaves(), {
    onlyWithRows: true,
    userFields: ['userId', 'org', 'name', 'email', 'department', 'designation', 'profilePhotoKey', 'profilePhotoUrl'],
    // Only these statuses, filtered in the database (Suwi's pending lists), when asked.
    ...(opts.status ? { rowMatch: { status: opts.status } } : {}),
  });
  if (employees.length === 0) return [];
  const employeeById = new Map(employees.map((e) => [e.userId, e]));
  const documents = sortLikeMongo(rows, [['status', -1], ['createdAt', -1]]);
  // Each person's leave types, read for all of them at once rather than a
  // policy read per leave: they name a type HR added, and say whether a type
  // is leave without pay (any type can be, built-in ones included).
  const policies = documents.length ? await policiesForPeople(employees).catch(() => null) : null;
  return Promise.all(
    documents.flatMap((leave) => {
      const employee = employeeById.get(leave.userId);
      const types = policies?.get(leave.userId)?.leave.types;
      if (!employee) return [];
      return [toLeaveView(leave, employee, types).then((view) => (leave.unpaid === true || isUnpaidLeaveType(types, leave.type) ? { ...view, unpaid: true as const } : view))];
    }),
  );
}

/**
 * Dashboard override: a dashboard user decides any pending leave, regardless of
 * reporting line. Records the decision as made by 'admin'. A user cannot override
 * their own request (rule 8).
 */
export async function adminDecideLeave(
  adminUserId: string,
  leaveIdInput: string,
  input: { decision: string; managerNote?: string },
): Promise<LeaveView> {
  if (!ObjectId.isValid(leaveIdInput)) throw new LeaveError(400, 'Invalid leave ID');
  const decision = input.decision.trim().toLowerCase() as LeaveStatus;
  if (!decisionStatuses.has(decision)) {
    throw new LeaveError(400, 'Decision must be approved or declined');
  }
  const leaveId = new ObjectId(leaveIdInput);
  const leave = await leaves().findOne({ _id: leaveId });
  if (!leave) throw new LeaveError(404, 'Leave request not found');
  if (leave.userId === adminUserId) {
    throw new LeaveError(403, 'You cannot override your own request');
  }
  // A manager on the dashboard decides only for their team.
  await assertInTeam(adminUserId, leave.userId);
  if (leave.status === 'cancelled') {
    throw new LeaveError(409, 'The employee cancelled this leave');
  }
  // A decided leave stays decided, unless the company lets HR change decisions (features.hrChangesDecisions).
  const changing = leave.status !== 'pending';
  if (changing) {
    const refusal = await changeRefusal(adminUserId, leave.status, decision, input.managerNote);
    if (refusal) throw new LeaveError(refusal.startsWith('needs') ? 400 : 409, `Leave request ${refusal === 'already been decided' ? 'has already been decided' : refusal}`);
    if (leave.cancelRequest?.status === 'pending') throw new LeaveError(409, 'The employee has asked to cancel this leave: decide that request first');
    // A leave HR put on the calendar is the day's mark: it is changed there, where the day is re-marked with it.
    if (await attendanceOverrides().findOne({ leaveId: leaveId.toHexString() }, { projection: { _id: 1 } })) {
      throw new LeaveError(409, "HR put this leave on the calendar: change the day's mark on the employee's calendar");
    }
  }
  const employee = await users().findOne({ userId: leave.userId });
  if (!employee) throw new LeaveError(409, 'Leave has an invalid employee reference');
  // HR deciding is only an override when someone else is the named approver.
  const rules = await approvalRulesFor(leave.userId, 'leave');
  if (!hrMayDecide(rules.approver, rules.hrOverride)) {
    throw new LeaveError(403, 'HR override is switched off for leave in this organisation');
  }

  const managerNote = input.managerNote?.trim();
  if (managerNote && managerNote.length > 500) {
    throw new LeaveError(400, 'Note cannot exceed 500 characters');
  }
  const decidedAt = new Date();
  const updateFields: Partial<Leave> = {
    status: decision,
    decidedByUserId: adminUserId,
    decidedByRole: 'admin',
    decidedAt,
    updatedAt: decidedAt,
  };
  if (managerNote) updateFields.managerNote = managerNote;
  const updated = await leaves().findOneAndUpdate(
    { _id: leaveId, status: leave.status },
    {
      $set: updateFields,
      ...(changing
        ? { $push: { decisionChanges: changeOf(leave.status, decision, adminUserId, decidedAt, managerNote ?? '', { decidedByUserId: leave.decidedByUserId, decidedByRole: leave.decidedByRole, decidedAt: leave.decidedAt, note: leave.managerNote }) } }
        : {}),
    },
    { returnDocument: 'after' },
  );
  if (!updated) throw new LeaveError(409, 'Leave request has already been decided');
  leaveChanged(updated.userId);
  await notifyLeaveDecided({
    employeeUserId: employee.userId,
    requestId: String(leaveId),
    type: leave.type,
    startDate: leave.startDate,
    endDate: leave.endDate,
    days: leave.days,
    approved: decision === 'approved',
    comment: input.managerNote?.trim() ?? '',
    decidedByUserId: adminUserId,
  });
  return toLeaveView(updated, employee);
}

/** Shared by the manager and HR decision paths, which send identical copy. */

function parseDateOnly(value: string, field: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new LeaveError(400, `${field} must use YYYY-MM-DD format`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new LeaveError(400, `${field} is not a valid date`);
  }
  return date;
}

/** The balance periods a leave range touches: calendar years, or months for a monthly type. */
function balanceWindows(startDate: Date, endDate: Date, rule: LeaveTypeRule): { year: number; start: Date; end: Date; label: string }[] {
  const windows: { year: number; start: Date; end: Date; label: string }[] = [];
  if (rule.resetOn === 'monthly') {
    let cursor = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), 1));
    while (cursor <= endDate) {
      const end = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0));
      windows.push({ year: cursor.getUTCFullYear(), start: cursor, end, label: cursor.toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }) });
      cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
    }
    return windows;
  }
  // The leave year each day is charged to: where a year's days run into the next one, January's
  // leave (say) still comes out of last year's balance.
  for (let year = leaveYearOf(rule, startDate); year <= leaveYearOf(rule, endDate); year += 1) {
    const span = leaveYearSpan(rule, year);
    const useBy = span.end.toLocaleString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    windows.push({ year, ...span, label: graceMonthsOf(rule) > 0 ? `${year} (to use by ${useBy})` : String(year) });
  }
  return windows;
}

function inclusiveDays(startDate: Date, endDate: Date): number {
  return Math.floor((endDate.getTime() - startDate.getTime()) / 86_400_000) + 1;
}

/**
 * Leave days consumed by a range: every calendar day in it, less the company's
 * week-offs — from the grid HR set under Shifts › Policies, so the 2nd Saturday
 * can be off while the 1st is not — and any company holiday. Both may sit
 * inside a range without being charged as leave.
 */
function countLeaveDays(
  startDate: Date,
  endDate: Date,
  holidayDates: Set<string>,
  weeklyOff: Record<string, number[]>,
): number {
  let days = 0;
  for (let cursor = startDate; cursor <= endDate; cursor = addUtcDays(cursor, 1)) {
    if (isWeekOffDay(cursor, weeklyOff)) continue;
    if (holidayDates.has(cursor.toISOString().slice(0, 10))) continue;
    days += 1;
  }
  return days;
}

function addUtcDays(date: Date, days: number): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + days));
}

function balanceItem(total: number, used: number) {
  // `remaining` never goes below 0 (payroll, the final settlement and the year-end use it). More taken than
  // the total (an over-use HR chose to keep): `short` says by how much, for the screens to show it in red.
  return { total, used, remaining: Math.max(0, total - used), ...(used > total ? { short: Math.round((used - total) * 1000) / 1000 } : {}) };
}

/**
 * HR sets one person's total for a leave type this year (dashboard › Employee ›
 * Requests › Leave balance). Leave already taken is untouched and the total
 * cannot go below it; what is available follows. Stored as a difference from
 * the worked-out total, so the months still to be credited add on top, and the
 * app, the apply check, exit settlement and the year-end close all read it.
 */
export async function setLeaveTotal(adminUserId: string, userId: string, typeInput: unknown, totalInput: unknown, yearInput?: unknown) {
  const [admin, employee] = await Promise.all([
    users().findOne({ userId: adminUserId }, { projection: { _id: 0, org: 1 } }),
    users().findOne({ userId }, { projection: { _id: 0, userId: 1, org: 1, name: 1 } }),
  ]);
  if (!admin?.org || !employee || employee.org !== admin.org) throw new LeaveError(404, 'Employee not found');
  const year = yearInput == null || yearInput === '' ? new Date().getUTCFullYear() : Number(yearInput);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new LeaveError(400, 'Invalid balance year');
  const type = String(typeInput ?? '').trim();
  const total = Number(totalInput);
  if (!Number.isFinite(total) || total < 0 || total > 366) throw new LeaveError(400, 'Enter a total between 0 and 366 days');
  if (Math.round(total * 2) !== total * 2) throw new LeaveError(400, 'Use whole or half days');
  const balance = await getMyLeaveBalance(userId, year);
  const now = editableBalanceItem(balance, type);
  if (total < now.used) throw new LeaveError(400, `${now.used} days are already taken, so the total cannot be less than that`);
  await writeLeaveTotals(adminUserId, employee.org!, userId, year, [{ type, name: now.name, from: now.total, to: total }]);
  return getMyLeaveBalance(userId, year);
}

/** One leave type's balance item; the refusal when it is not on the template, or has no total HR can set. */
export function editableBalanceItem(balance: LeaveBalance, type: string) {
  const now = balance.types.find((item) => item.key === type) as (ReturnType<typeof balanceItem> & { name: string; editable?: true; unpaid?: true }) | undefined;
  if (!now) throw new LeaveError(404, 'That leave type is not on this person\'s shift template');
  if (!now.editable) throw new LeaveError(400, now.unpaid ? 'Leave without pay has no total' : 'This type resets every month, so its total cannot be set');
  return now;
}

/**
 * Sets one person's totals for the year, each from the total it reads as now
 * (`from`) to the one wanted (`to`): stored as the difference on top of HR's
 * earlier change, so later credits still add and taken days are not touched.
 * The one write behind the profile's pencil and the balance import; logged on
 * the person's Activity as one entry.
 */
export async function writeLeaveTotals(
  adminUserId: string,
  org: string,
  userId: string,
  year: number,
  changes: { type: string; name: string; from: number; to: number }[],
) {
  if (changes.length === 0) return;
  const before = new Map((await leaveBalanceAdjustments().find({ userId, year, type: { $in: changes.map((c) => c.type) } }).toArray()).map((row) => [row.type, row.days]));
  const now = new Date();
  await leaveBalanceAdjustments().bulkWrite(changes.map((change) => ({
    updateOne: {
      filter: { userId, year, type: change.type },
      update: { $set: { org, userId, year, type: change.type, days: round((before.get(change.type) ?? 0) + (change.to - change.from)), updatedAt: now, updatedByUserId: adminUserId } },
      upsert: true,
    },
  })), { ordered: false });
  forgetSwrExcept(org, ['suwi-org-data']);
  void logActivity({
    org, userId, byUserId: adminUserId, kind: 'details',
    title: changes.length === 1 ? `${changes[0].name} total for ${year}` : `Leave totals for ${year}`,
    changes: changes.map((change) => ({ field: `leaveTotal.${change.type}`, label: `${change.name} total (${year})`, from: String(change.from), to: String(change.to) })),
  });
}

/**
 * The name a request's type is shown under. The four original types read the
 * same everywhere; one HR added is looked up on the employee's template, so it
 * shows as HR named it, and falls back to its key if the type was since removed.
 */
async function leaveTypeName(key: string, userId: string, typeRules?: LeaveTypeRule[]): Promise<string> {
  if (LEAVE_TYPE_KEYS.includes(key)) return leaveTypeLabel(key);
  const rules = typeRules ?? (await leaveTypeRulesFor(userId).catch(() => []));
  const rule = rules.find((item) => item.key === key);
  return rule?.name ?? leaveTypeLabel(key);
}

/**
 * One leave as the app shows it. `typeRules` are the employee's leave types
 * when the caller already has them (a list), so they are not read per row.
 */
async function toLeaveView(leave: Leave & { _id: ObjectId }, employee: User, typeRules?: LeaveTypeRule[]): Promise<LeaveView> {
  const createdAt = leave.createdAt ? new Date(leave.createdAt) : (leave.updatedAt ?? new Date());
  // Side by side: each is a round trip to the cluster or to S3, ~200 ms apiece.
  const [photoUrl, typeName, documentUrl] = await Promise.all([
    resolveProfilePhoto(employee),
    leaveTypeName(leave.type, employee.userId, typeRules),
    leave.documentKey
      ? presignReceiptDownload(leave.documentKey, leave.documentName).catch(() => undefined)
      : Promise.resolve(undefined),
  ]);
  return {
    id: leave._id.toHexString(),
    userId: leave.userId,
    employee: {
      name: employee.name,
      email: employee.email,
      department: employee.department,
      designation: employee.designation,
      photoUrl,
    },
    type: leave.type,
    typeName,
    startDate: leave.startDate.toISOString().slice(0, 10),
    endDate: leave.endDate.toISOString().slice(0, 10),
    // Rows written before `days` existed fall back to the raw calendar span.
    days: leave.days ?? inclusiveDays(leave.startDate, leave.endDate),
    halfDay: leave.halfDay === true,
    // Taken unpaid in a waiting period after joining (a leave-without-pay type is flagged by its readers).
    ...(leave.unpaid === true ? { unpaid: true as const } : {}),
    reason: leave.reason,
    documentName: leave.documentName,
    documentUrl,
    status: leave.status,
    managerNote: leave.managerNote,
    createdAt: createdAt.toISOString(),
    decidedAt: leave.decidedAt?.toISOString(),
    decidedByRole: leave.decidedByRole,
    cancelledAt: leave.cancelledAt?.toISOString(),
    cancelNote: leave.cancelNote,
    cancelRequest: leave.cancelRequest && {
      requestedAt: new Date(leave.cancelRequest.requestedAt).toISOString(),
      note: leave.cancelRequest.note,
      status: leave.cancelRequest.status,
      decidedAt: leave.cancelRequest.decidedAt?.toISOString(),
      decidedByRole: leave.cancelRequest.decidedByRole,
      decisionNote: leave.cancelRequest.decisionNote,
    },
    cancelledFrom: leave.status === 'cancelled' ? cancelledFrom(leave) : undefined,
  };
}

/**
 * What a cancelled leave had been. One cancelled through an approved cancellation request was
 * approved. Rows cancelled before requests existed have none: a decision is only ever recorded on
 * a pending leave (approved or declined) and a declined one cannot be cancelled, so `decidedAt`
 * there means it had been approved; without it, it was withdrawn while pending.
 */
function cancelledFrom(leave: Leave): 'pending' | 'approved' {
  if (leave.cancelRequest) return leave.cancelRequest.status === 'approved' ? 'approved' : 'pending';
  return leave.decidedAt ? 'approved' : 'pending';
}

export class LeaveError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}
