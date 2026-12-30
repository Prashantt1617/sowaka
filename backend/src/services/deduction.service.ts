/**
 * What a month of attendance costs under a salary template's deduction rules.
 *
 * The counts come from the same graded days the attendance report shows, so
 * anything a person is docked for can be checked and corrected there. The
 * current month runs only up to today: a day that has not happened is not an
 * absence.
 */
import { DEDUCTION_TRIGGER_LABELS, DeductionTrigger, EARLY_BY_TRIGGER, LATE_BY_TRIGGER, LateByRule, SalaryDeductionRule, TimeRules, daysDeducted, timeRuleLabel } from '../models/deduction.model';
import { users } from '../config/db';
import { DayMark } from '../models/shift.model';
import { attendanceReport, employeeDayStatuses, reportDaysOfPerson, reportOrgOf } from './attendance-report.service';
import { todayIso } from './shift.service';

/** Per trigger, as the calendar counts them: 'late_or_early' is no count of its own, but late + early. */
export type DeductionCounts = Record<Exclude<DeductionTrigger, 'late_or_early'>, number> & {
  /** Missed punches the shift counts as an absence or a half day, and the days they cost. */
  missedPunchLopCount: number;
  missedPunchLop: number;
  /** The days of leave without pay (`unpaid_leave` counts them), a half day as half. */
  unpaidLeaveLop: number;
  /** How late each late arrival on a day graded present was, in minutes: what a late-by rule reads. */
  lateMinutes?: number[];
  /** How early each early leave on a day graded present was, in minutes: what an early-by rule reads. */
  earlyMinutes?: number[];
  /**
   * Of `absent` and `half_day`, the marks HR or a register put on the person's own week offs and holidays.
   * Someone paid on working days does not have those days in their month, so they are not loss of pay.
   */
  absentOnOff?: number;
  halfDayOnOff?: number;
  /**
   * Sandwich leave: the week offs and holidays that fall between two absences (the working day before the off
   * days and the one after both absent, or leave without pay), and how many of those already carry an absent mark.
   */
  sandwichDays?: number;
  sandwichMarkedAbsent?: number;
};

export interface AttendanceDeductionLine {
  label: string;
  count: number;
  days: number;
  /** The rule behind the figure, so a slip can say why. */
  trigger: DeductionTrigger | typeof LATE_BY_TRIGGER | typeof EARLY_BY_TRIGGER;
  every: number;
  deductDays: number;
  /** The first this many in the month were free. */
  freePerMonth?: number;
  /** Late-by / early-by lines only: the minutes that count, up to the next rule's (absent = or more). */
  minutes?: number;
  upToMinutes?: number;
}

/** Day figures to the hundredth: a quarter day adds up without floating-point dust. */
const days2 = (n: number) => Math.round(n * 100) / 100;

const emptyCounts = (): DeductionCounts => ({ late: 0, early: 0, absent: 0, half_day: 0, leave: 0, missed_punch: 0, unpaid_leave: 0, missedPunchLopCount: 0, missedPunchLop: 0, unpaidLeaveLop: 0 });

/**
 * Everyone's counts for a YYYY-MM period, keyed by userId: the calendar month,
 * or the pay dates given (a company paying 26th to 25th). A future period counts nothing.
 *
 * `onlyUserId`: that one person's counts alone (an estimate of their pay), from their own rows graded
 * as the report grades them (reportDaysOfPerson), not the whole company's report: the same figures
 * for them, from a few KB instead of the company's whole pay period of punches.
 */
export async function attendanceCountsForPeriod(adminUserId: string, period: string, dates?: { from: string; to: string }, asOf?: string, onlyUserId?: string): Promise<Map<string, DeductionCounts>> {
  const [year, month] = period.split('-').map(Number);
  const from = dates?.from ?? `${period}-01`;
  // Counted to today (or the day given, for an estimate worked out as of then).
  const today = asOf ?? todayIso();
  const counts = new Map<string, DeductionCounts>();
  if (from > today) return counts;
  const periodEnd = dates?.to ?? new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  const to = periodEnd < today ? periodEnd : today;
  const report = onlyUserId
    ? (await reportDaysOfPerson(await reportOrgOf(adminUserId), onlyUserId, from, to)) ?? { days: [], halfDayLeave: [], offDays: [] as Awaited<ReturnType<typeof attendanceReport>>['offDays'], markedOnOff: [] as string[] }
    : await attendanceReport(adminUserId, { from, to });
  const missedPunchMarks = await missedPunchMarksFor(adminUserId, report.days, from, to);
  const halfDayLeave = new Set(report.halfDayLeave);
  // Only graded working days are in the report: week offs and holidays are
  // not, and an approved leave is on_leave, so all of those stay paid. Leave
  // without pay is its own status, and is the one leave that is not.
  for (const [userId, date, status, lateBy, , , , , earlyBy] of report.days) {
    const c = counts.get(userId) ?? emptyCounts();
    const missedPunchMark = missedPunchMarks.get(`${userId}|${date}`);
    if (status === 'absent') c.absent += 1;
    else if (status === 'half_day') c.half_day += 1;
    else if (status === 'on_leave') c.leave += 1;
    else if (status === 'unpaid_leave') {
      // Half a day of it is half a day unpaid; the other half was worked.
      c.unpaid_leave += 1;
      c.unpaidLeaveLop += halfDayLeave.has(`${userId}|${date}`) ? 0.5 : 1;
    }
    else if (status === 'missed_punch') {
      // Paid as whatever the shift says that gap counts as.
      const lop = missedPunchMark === 'Absent' ? 1 : missedPunchMark === 'Present' ? 0 : 0.5;
      c.missed_punch += 1;
      if (lop > 0) { c.missedPunchLopCount += 1; c.missedPunchLop += lop; }
    }
    // A single-punch day is already a missed punch; it is not also late or early.
    if (status !== 'missed_punch' && lateBy > 0) c.late += 1;
    // For a late-by rule: only a day the calendar pays in full (it docks the others itself).
    if (status === 'present' && lateBy > 0) (c.lateMinutes ??= []).push(lateBy);
    if (status !== 'missed_punch' && (earlyBy ?? 0) > 0) c.early += 1;
    if (status === 'present' && (earlyBy ?? 0) > 0) (c.earlyMinutes ??= []).push(earlyBy!);
    counts.set(userId, c);
  }
  // What each person's off days add: marks on them, and the ones caught between two absences.
  const offBy = new Map<string, string[]>();
  for (const off of report.offDays ?? []) offBy.set(off[0], [...(offBy.get(off[0]) ?? []), off[1]]);
  const markedBy = new Map<string, string[]>();
  for (const key of report.markedOnOff ?? []) { const at = key.lastIndexOf('|'); markedBy.set(key.slice(0, at), [...(markedBy.get(key.slice(0, at)) ?? []), key.slice(at + 1)]); }
  const statusBy = new Map<string, Map<string, string>>();
  for (const [userId, date, status] of report.days) { const of = statusBy.get(userId) ?? new Map<string, string>(); of.set(date, status); statusBy.set(userId, of); }
  for (const userId of new Set([...offBy.keys(), ...markedBy.keys()])) {
    const facts = offDayCounts(statusBy.get(userId) ?? new Map(), offBy.get(userId) ?? [], markedBy.get(userId) ?? [], from, to);
    if (!facts.absentOnOff && !facts.halfDayOnOff && !facts.sandwichDays) continue;
    counts.set(userId, { ...(counts.get(userId) ?? emptyCounts()), ...facts });
  }
  return counts;
}

const nextDay = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * A person's off days in a range, for payroll: the absent and half-day marks sitting on them, and the sandwich
 * days. `status` is each graded day's status by date, `offDays` the week offs and holidays the report left out,
 * `markedOnOff` the dates in `status` whose absent or half-day mark is on a week off or holiday. An off day with an
 * absent mark is still an off day; one worked (present, half day) is a day worked, and ends the run. A run of off
 * days that touches either end of the range is not counted: the day beyond it is not known.
 */
export function offDayCounts(status: Map<string, string>, offDays: string[], markedOnOff: string[], from: string, to: string): Required<Pick<DeductionCounts, 'absentOnOff' | 'halfDayOnOff' | 'sandwichDays' | 'sandwichMarkedAbsent'>> {
  const marked = new Set(markedOnOff);
  const absentMarks = new Set([...marked].filter((date) => status.get(date) === 'absent'));
  const off = new Set([...offDays, ...absentMarks]);
  const absentOn = (date: string) => !off.has(date) && (status.get(date) === 'absent' || status.get(date) === 'unpaid_leave');
  let sandwichDays = 0;
  let sandwichMarkedAbsent = 0;
  for (let date = from; date <= to; date = nextDay(date)) {
    if (!off.has(date)) continue;
    const run: string[] = [];
    let end = date;
    for (; end <= to && off.has(end); end = nextDay(end)) run.push(end);
    const before = new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    if (before >= from && end <= to && absentOn(before) && absentOn(end)) {
      sandwichDays += run.length;
      sandwichMarkedAbsent += run.filter((d) => absentMarks.has(d)).length;
    }
    date = run[run.length - 1];
  }
  return {
    absentOnOff: absentMarks.size,
    halfDayOnOff: [...marked].filter((date) => status.get(date) === 'half_day').length,
    sandwichDays,
    sandwichMarkedAbsent,
  };
}

/**
 * What the shift says each missed punch in the report counts as, keyed
 * `userId|YYYY-MM-DD`. The org report's rows do not carry it, so it is read from
 * the same per-person grading the calendar and the app use (employeeDayStatuses),
 * and only for the people who have a missed punch in the period.
 */
async function missedPunchMarksFor(
  adminUserId: string,
  days: Awaited<ReturnType<typeof attendanceReport>>['days'],
  from: string,
  to: string,
): Promise<Map<string, DayMark>> {
  const marks = new Map<string, DayMark>();
  const people = [...new Set(days.filter((day) => day[2] === 'missed_punch').map((day) => day[0]))];
  if (people.length === 0) return marks;
  const admin = await users().findOne({ userId: adminUserId }, { projection: { _id: 0, org: 1 } });
  const org = admin?.org;
  if (!org) return marks;
  await Promise.all(people.map(async (userId) => {
    const statuses = await employeeDayStatuses(org, userId, from, to);
    for (const day of statuses ?? []) {
      if (day.status === 'missed_punch' && day.countsAs) marks.set(`${userId}|${day.date}`, day.countsAs);
    }
  }));
  return marks;
}

/**
 * The month's loss of pay from the calendar: every absent day, half of every
 * half day, and a missed punch as the shift counts it. Present days, approved
 * leave, week offs and holidays are paid. A template's own rules add to that
 * for what the calendar does not take out by itself (late, early, leave,
 * missed punches); its absent and half-day rules would count those days a
 * second time, so they are not applied.
 *
 * A late-by rule docks each present day late by its minutes or more; those
 * days then leave the "Late arrivals" count, so no day is docked twice.
 */
export function payrollDeductions(
  rules: SalaryDeductionRule[] | undefined,
  counts: DeductionCounts | undefined,
  timeRules?: TimeRules | LateByRule,
): { lines: AttendanceDeductionLine[]; days: number } {
  const tiers: TimeRules = !timeRules ? { late: [], early: [] } : 'minutes' in timeRules ? { late: [timeRules], early: [] } : timeRules;
  const lateLines = tierLines('late', tiers.late, counts?.lateMinutes ?? []);
  const earlyLines = tierLines('early', tiers.early, counts?.earlyMinutes ?? []);
  const lateDocked = lateLines.reduce((t, l) => t + l.count, 0);
  const earlyDocked = earlyLines.reduce((t, l) => t + l.count, 0);
  if (counts && (lateDocked || earlyDocked)) counts = { ...counts, late: Math.max(0, counts.late - lateDocked), early: Math.max(0, counts.early - earlyDocked) };
  const calendar: AttendanceDeductionLine[] = [
    { label: DEDUCTION_TRIGGER_LABELS.absent, count: counts?.absent ?? 0, days: counts?.absent ?? 0, trigger: 'absent', every: 1, deductDays: 1 },
    { label: DEDUCTION_TRIGGER_LABELS.half_day, count: counts?.half_day ?? 0, days: (counts?.half_day ?? 0) / 2, trigger: 'half_day', every: 2, deductDays: 1 },
  ];
  if ((counts?.missedPunchLopCount ?? 0) > 0) {
    calendar.push({ label: DEDUCTION_TRIGGER_LABELS.missed_punch, count: counts!.missedPunchLopCount, days: counts!.missedPunchLop, trigger: 'missed_punch', every: 1, deductDays: counts!.missedPunchLop / counts!.missedPunchLopCount });
  }
  // The calendar already docks absences, half days and (where the policy says) missed punches;
  // a template rule on the same days would dock them twice.
  const calendarDocksMissed = (counts?.missedPunchLopCount ?? 0) > 0;
  const extra = deductionsUnder((rules ?? []).filter((rule) => rule.trigger !== 'absent' && rule.trigger !== 'half_day' && !(calendarDocksMissed && rule.trigger === 'missed_punch')), counts);
  const lines = [...calendar, ...extra.lines];
  lines.push(...lateLines, ...earlyLines);
  return { lines, days: days2(lines.reduce((total, line) => total + line.days, 0)) };
}

/**
 * One line per late-by (or early-by) rule: the days that fall under it, each day under the one rule with the
 * most minutes it reaches ("late by 1 h → 0.25", "late by 2 h → 0.5": 2 h 10 min late costs 0.5, not 0.75).
 */
function tierLines(kind: 'late' | 'early', rules: LateByRule[], minutesByDay: number[]): AttendanceDeductionLine[] {
  const sorted = [...rules].sort((a, b) => a.minutes - b.minutes);
  return sorted.map((rule, i) => {
    const upTo = sorted[i + 1]?.minutes;
    const count = minutesByDay.filter((m) => m >= rule.minutes && (upTo === undefined || m < upTo)).length;
    return {
      label: timeRuleLabel(kind, rule.minutes, upTo), count, days: days2(count * rule.days),
      trigger: kind === 'late' ? LATE_BY_TRIGGER : EARLY_BY_TRIGGER, every: 1, deductDays: rule.days, minutes: rule.minutes,
      ...(upTo !== undefined ? { upToMinutes: upTo } : {}),
    };
  });
}

/**
 * Leave without pay, as a line of its own: every approved day of it is loss of
 * pay, half a day for half a day. Docked on every paid days template — one
 * that pays all days included — and never offset by its paid-leave allowance,
 * because the employee asked for these days unpaid. Empty when there is none.
 */
export function unpaidLeaveDeduction(counts: DeductionCounts | undefined): { lines: AttendanceDeductionLine[]; days: number } {
  const count = counts?.unpaid_leave ?? 0;
  if (count <= 0) return { lines: [], days: 0 };
  const days = counts!.unpaidLeaveLop;
  return { lines: [{ label: DEDUCTION_TRIGGER_LABELS.unpaid_leave, count, days, trigger: 'unpaid_leave', every: 1, deductDays: days / count }], days };
}

/** One line per active rule, and the paid days they cost together. */
export function deductionsUnder(
  rules: SalaryDeductionRule[] | undefined,
  counts: DeductionCounts | undefined,
): { lines: AttendanceDeductionLine[]; days: number } {
  const lines = (rules ?? [])
    .filter((rule) => rule.active)
    .map((rule) => {
      // Late arrivals or early leaves: one count of both, a day late and early counting twice.
      const count = rule.trigger === 'late_or_early' ? (counts?.late ?? 0) + (counts?.early ?? 0) : counts?.[rule.trigger as Exclude<DeductionTrigger, 'late_or_early'>] ?? 0;
      return {
        label: DEDUCTION_TRIGGER_LABELS[rule.trigger], count, days: daysDeducted(rule, count), trigger: rule.trigger, every: rule.every, deductDays: rule.deductDays,
        ...(rule.freePerMonth ? { freePerMonth: rule.freePerMonth } : {}),
      };
    });
  return { lines, days: lines.reduce((total, line) => total + line.days, 0) };
}
