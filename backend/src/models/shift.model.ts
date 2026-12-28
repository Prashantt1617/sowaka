import { ObjectId } from 'mongodb';

/** How a day is marked when one or both punches never arrived. */
/**
 * How a day is marked when one or both punches never arrived.
 *
 * There is deliberately no "pending regularisation": whether the day can be
 * corrected is its own column now, so a mark that meant "awaiting a correction"
 * said the same thing twice and could contradict it.
 */
export type DayMark = 'Absent' | 'Half Day' | 'Present';

/**
 * The four ways a worked day can come out a half day, each switchable on its
 * own. Any rule that is on and trips makes the day a half day; with every rule
 * off, a day with its punches is a full day.
 */
export interface ShiftHalfDayRules {
  /** Fewer hours than `minHalfDayHours` is not even a half day — it is absent. */
  minHalfDayEnabled: boolean;
  /** Fewer hours than `minFullDayHours` is a half day. */
  minFullDayEnabled: boolean;
  /** In later than the start by more than this is a half day. */
  lateArrivalEnabled: boolean;
  lateArrivalMinutes: number;
  /** Out earlier than the end by more than this is a half day. */
  earlyLeaveEnabled: boolean;
  earlyLeaveMinutes: number;
}

export interface ShiftOvertimeRules {
  /** How far back an overtime claim can reach, in days. */
  backdateDays: number;
  /**
   * Whether the org offers overtime at all. HR can still switch it off for one
   * employee (`User.overtimeEligible`) or a whole team
   * (`Company.overtimeDisabledDepartments`); both gates have to pass.
   */
  eligible: boolean;
}

/**
 * Overtime is applied as a half day or a full day — nothing else, and not
 * configurable. Anything finer would have to be reconciled against the shift's
 * own hours, and comp-off is credited in half days regardless.
 */
export const OVERTIME_DURATIONS = ['half_day', 'full_day'] as const;
export type OvertimeDuration = (typeof OVERTIME_DURATIONS)[number];

/** Comp-off credited to the employee's balance per approved overtime. */
export const COMP_OFF_CREDIT: Record<OvertimeDuration, number> = {
  half_day: 0.5,
  full_day: 1,
};

/**
 * How many punches a day is built from.
 *
 * Asked before anything else, because it decides which days can even exist:
 * on a single-punch setup there is no punch-out to be missing, so the whole
 * missing-punch grid collapses to one case.
 */
export type PunchMode = 'Both punches' | 'Single punch';

export const PUNCH_MODES: PunchMode[] = ['Both punches', 'Single punch'];

/**
 * What an employee may ask a day to be changed to when they raise a
 * correction against it.
 *
 * Only an absent day is configurable. A half day can only be disputed as a
 * full day — there is nothing else it could become — so that outcome is fixed
 * in code and the dashboard shows it rather than offering it.
 */
export type CorrectionOutcome = 'Full day' | 'Half day' | 'Leave';

export const CORRECTION_OUTCOMES: CorrectionOutcome[] = ['Full day', 'Half day', 'Leave'];

/** The only thing a half day can be corrected to. */
export const HALF_DAY_CORRECTION_OUTCOMES: CorrectionOutcome[] = ['Full day'];

/**
 * What happens when someone on a geotagged shift punches from outside every
 * office. Not every company wants a hard fence: a field team is out of the
 * building most days, and HR would rather know than refuse.
 *
 * 'request' sends an out-of-location request to the manager and the day
 * stands as absent until they approve it. 'present' marks the day as worked
 * straight away, with the reason and the pin kept on the record so HR can see
 * who punched from where.
 */
export type OutsideLocationOutcome = 'request' | 'present';

export const OUTSIDE_LOCATION_OUTCOMES: OutsideLocationOutcome[] = ['request', 'present'];

export interface OutsideLocationRules {
  outcome: OutsideLocationOutcome;
  /**
   * Why someone might be away, as HR words it — "Working from home", "Client
   * visit". The employee picks one when the location check fails. Free text,
   * so a company can name the cases it actually has.
   */
  reasons: string[];
}

export const DEFAULT_OUTSIDE_LOCATION: OutsideLocationRules = {
  outcome: 'request',
  reasons: ['Working from home', 'Client visit', 'Out of office'],
};

/** How many reasons HR may list, and how long each may be. */
export const MAX_OUTSIDE_LOCATION_REASONS = 12;
export const MAX_OUTSIDE_LOCATION_REASON_LENGTH = 40;

export interface ShiftCorrectionRules {
  /**
   * Which missing-punch outcomes let an employee raise a correction. Only a
   * missing punch can be corrected — a short or late day is a fact about hours
   * worked, not a gap in the record.
   */
  triggers: string[];
  /** Where punch data comes from in the first place. */
  punchFormat: PunchFormat;
  /** Whether the day is built from one punch or two. */
  punchMode: PunchMode;
  /**
   * What an employee may ask an absent day to become. HR picks any number of
   * these; an empty list means an absent day cannot be corrected at all, which
   * is also what turning its trigger off means.
   */
  absentOutcomes: CorrectionOutcome[];
  /** Only read on a geotagged shift; kept on every policy so a switch to geotag has an answer. */
  outsideLocation: OutsideLocationRules;
  approver: string;
  managerWithoutEmployee: boolean;
  hrOverride: boolean;
  skipLevel: boolean;
  backdateDays: number;
}

/**
 * How an employee's punches are captured.
 *
 * Set per shift template rather than once for the org, so a factory floor on a
 * biometric device and a field team on geotagged punches can run side by side.
 * Only Biometric is wired end to end today; in-app punch-in is accepted here so
 * templates can be set up ahead of the screens being built.
 */
export type PunchFormat =
  | 'Biometric'
  | 'Geotag (powered by Sowaka)'
  | 'Present by default (Auto Punch)'
  | 'In-app punch in';

export const PUNCH_FORMATS: PunchFormat[] = [
  'Biometric',
  'Geotag (powered by Sowaka)',
  'Present by default (Auto Punch)',
  'In-app punch in',
];

/**
 * The four ways a day can come out, and what a correction may be raised
 * against. "Both punches present" is included because a complete day can still
 * be disputed — an employee who worked through and was graded a half day has
 * something to contest, even though no punch is missing.
 */
export const CORRECTION_TRIGGERS = [
  'Missing punch-in',
  'Missing punch-out',
  'Both punches missing',
  'Both punches present',
];

/**
 * A leave type's key. The four built in are below; HR adds its own from the
 * dashboard (an 'emergency' type, say), keyed by a slug of the name. 'sick' is
 * no longer offered by default — leave already taken against it still reads.
 */
export type LeaveTypeKey = string;

/** Lower-case letters, digits and underscores, starting with a letter. */
export const LEAVE_KEY_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;

/** At most this many types per template. */
export const MAX_LEAVE_TYPES = 12;

/**
 * One leave type's accrual and what happens to an unused balance at year end.
 *
 * The year-end order is fixed and is the flow HR was asked for: carry forward
 * up to a limit, then encash what is left (all of it, or up to a limit), and
 * anything still remaining lapses. Lapse is not a setting — it is the tail of
 * the other two, which is why the dashboard only displays it.
 */
export interface LeaveTypeRule {
  key: LeaveTypeKey;
  name: string;
  /** Days earned per month. Ignored for comp-off, which overtime credits. */
  perMonth: number;
  /**
   * When the balance is processed. Yearly cadences close once a year and
   * write a year-end row; 'monthly' closes at the end of every month — what is
   * left carries into the next month up to the limit, and the rest lapses.
   */
  resetOn: 'calendar_year' | 'financial_year' | 'monthly';
  /** Unused days carried into the next year, at most. */
  carryForwardDays: number;
  /** What happens to what is left after carry-forward. */
  encashment: 'none' | 'all' | 'limit';
  /** Days encashable when `encashment` is 'limit'. */
  encashLimitDays: number;
  /** How far ahead this type can be applied for. */
  advanceDays: number;
  /** Whether this type can be applied for after the fact. */
  allowBackdated: boolean;
  /** How far back, when backdating is allowed. */
  backdatedDays: number;
  /**
   * Leave without pay. Only HR sets it, on the template. Such a type keeps no
   * balance — it can always be applied for, and approval is the whole control
   * — and every approved day of it is loss of pay: a day of its own on the
   * calendar ('unpaid_leave'), not leave and not an absence. Absent means a
   * paid type, which is every type written before this existed.
   */
  unpaid?: boolean;
  /**
   * Days a year, exactly (company feature `leaveCreditRules`). When set, the year's credit is
   * perYear × the months credited / 12, kept to 2 decimals, so 7 a year is 0.58 a month and still
   * 7 by December; `perMonth` then holds the rounded monthly figure, for reading only.
   */
  perYear?: number;
  /**
   * When the days are given (company feature `leaveCreditRules`). 'monthly' (absent): on the 1st of
   * every month. 'year_start': the whole leave year's days at once on its first day; someone who
   * joins (or becomes eligible) during the year gets the months left, counting that month, at once
   * from that month. Never with resetOn 'monthly'.
   */
  creditAt?: 'monthly' | 'year_start';
  /**
   * Nothing is credited until this many months after joining (company feature `leaveCreditRules`):
   * 12 = "after one year". Credits then start in the month that anniversary falls in, the way a
   * joiner's start in their joining month. Absent or 0: from joining.
   */
  eligibleAfterMonths?: number;
  /**
   * Until `eligibleAfterMonths` have passed (the dashboard's "Rule based on joining date"): 'apply',
   * they can still apply with no balance and their manager approves or declines, kept like any other
   * leave; 'apply_unpaid', they can still apply and their manager decides, but every day of it is
   * leave without pay (the leave is stamped `unpaid` when applied for, takes nothing from the balance
   * and is loss of pay in payroll); 'cannot_apply' (absent), they cannot apply and the type has no
   * days for them.
   */
  beforeEligible?: 'apply' | 'apply_unpaid' | 'cannot_apply';
  /**
   * Months of the next year in which a year's days can still be taken (company feature
   * `leaveCreditRules`): 1 = "until 31 January". A day of leave in those months is charged to the
   * year before, which closes when they end; the new year's days are for leave after them. Credits
   * stay by calendar year. Absent or 0: the year's days end with December. Calendar-year types only.
   */
  graceMonths?: number;
  /**
   * Days earned by days present, month by month, for people at some locations (empty: everyone on
   * the template). Each month that is over gives the days of the highest step its days present reach
   * (a present day 1, a half day ½); a month still running gives nothing yet. Everyone else on the
   * template earns `perMonth`. Purshotam's Plant 06: under 10 → 0, 10 to 21 → 1, 22 or more → 1.5.
   */
  byDaysPresent?: DaysPresentCredit;
}

export interface DaysPresentCredit {
  locations: string[];
  /** Ascending by `fromDays`; the first starts at 0. */
  tiers: { fromDays: number; days: number }[];
}

/** Whether `rule` earns by days present for someone at `location`. */
export function earnsByDaysPresent(rule: Pick<LeaveTypeRule, 'byDaysPresent'>, location?: string | null): boolean {
  const by = rule.byDaysPresent;
  if (!by || by.tiers.length === 0) return false;
  return by.locations.length === 0 || (!!location && by.locations.includes(location));
}

/** The days one month earns with `present` days present. */
export function daysForPresence(by: DaysPresentCredit, present: number): number {
  let days = 0;
  for (const tier of by.tiers) if (present >= tier.fromDays) days = tier.days;
  return days;
}

/**
 * What `creditedDays` gives, for a type that earns by days present: the months from `start` (or from
 * when credits start for this person) to `end` that are over by `asOf`, each at its step.
 * `presentIn('YYYY-MM')` is that month's days present.
 */
export function creditedByPresence(
  rule: LeaveTypeRule, start: Date, end: Date, asOf: Date, joined: Date | null | undefined,
  presentIn: (month: string) => number,
): number {
  const by = rule.byDaysPresent!;
  const index = (d: Date) => d.getUTCFullYear() * 12 + d.getUTCMonth();
  const from = creditsStartFrom(rule, joined);
  const first = Math.max(index(start), from ? index(from) : -Infinity);
  // A month is over once its last day is on or before asOf.
  const asOfDay = Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), asOf.getUTCDate());
  let total = 0;
  for (let m = first; m <= index(end); m += 1) {
    const lastDay = Date.UTC(Math.floor(m / 12), (m % 12) + 1, 0);
    if (lastDay > asOfDay) break;
    total += daysForPresence(by, presentIn(`${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`));
  }
  return Math.round(total * 100) / 100;
}

/** The months `creditedByPresence` reads, as a 'YYYY-MM-DD' range; null when none is over yet. */
export function presenceRange(rule: LeaveTypeRule, start: Date, end: Date, asOf: Date, joined?: Date | null): { from: string; to: string } | null {
  const index = (d: Date) => d.getUTCFullYear() * 12 + d.getUTCMonth();
  const credFrom = creditsStartFrom(rule, joined);
  const first = Math.max(index(start), credFrom ? index(credFrom) : -Infinity);
  const asOfDay = Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), asOf.getUTCDate());
  let last = -1;
  for (let m = first; m <= index(end); m += 1) {
    if (Date.UTC(Math.floor(m / 12), (m % 12) + 1, 0) > asOfDay) break;
    last = m;
  }
  if (last < first) return null;
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
  return { from: iso(Date.UTC(Math.floor(first / 12), first % 12, 1)), to: iso(Date.UTC(Math.floor(last / 12), (last % 12) + 1, 0)) };
}

/** Whether a type uses any rule only the `leaveCreditRules` feature allows. */
export function usesLeaveCreditRules(rule: Pick<LeaveTypeRule, 'perYear' | 'creditAt' | 'eligibleAfterMonths' | 'graceMonths' | 'byDaysPresent'>): boolean {
  return rule.perYear != null || rule.creditAt === 'year_start' || (rule.eligibleAfterMonths ?? 0) > 0 || (rule.graceMonths ?? 0) > 0 || (rule.byDaysPresent?.tiers.length ?? 0) > 0;
}

/** The months of the next year a type's days run into: 0 when its year ends with December. */
export function graceMonthsOf(rule: Pick<LeaveTypeRule, 'graceMonths' | 'resetOn'>): number {
  return rule.resetOn === 'calendar_year' && rule.graceMonths && rule.graceMonths > 0 ? Math.min(11, Math.floor(rule.graceMonths)) : 0;
}

/** The leave year a day of this type is charged to: the year before, in the months its days run into. */
export function leaveYearOf(rule: Pick<LeaveTypeRule, 'graceMonths' | 'resetOn'>, day: Date): number {
  return day.getUTCMonth() < graceMonthsOf(rule) ? day.getUTCFullYear() - 1 : day.getUTCFullYear();
}

/**
 * The days a leave year's balance of this type pays for: January to December, or moved on by the
 * months its days run into the next year (February to the following January for one month).
 */
export function leaveYearSpan(rule: Pick<LeaveTypeRule, 'graceMonths' | 'resetOn'>, year: number): { start: Date; end: Date } {
  const grace = graceMonthsOf(rule);
  return { start: new Date(Date.UTC(year, grace, 1)), end: new Date(Date.UTC(year + 1, grace, 0)) };
}

/** The day credits for this type start for someone: their joining day, or N months after it. */
export function creditsStartFrom(rule: Pick<LeaveTypeRule, 'eligibleAfterMonths'>, joined?: Date | null): Date | null {
  const after = rule.eligibleAfterMonths ?? 0;
  if (!joined) return null;
  if (after <= 0) return joined;
  return new Date(Date.UTC(joined.getUTCFullYear(), joined.getUTCMonth() + after, joined.getUTCDate()));
}

/**
 * Whether someone is still in a type's waiting period on `day`: it waits some months after joining
 * and that anniversary has not come yet.
 */
export function inWaitingPeriod(rule: Pick<LeaveTypeRule, 'eligibleAfterMonths'>, day: Date, joined?: Date | null): boolean {
  if (!(rule.eligibleAfterMonths && rule.eligibleAfterMonths > 0)) return false;
  const from = creditsStartFrom(rule, joined);
  return !!from && day < from;
}

/** Whether `month` (any day in it) is on or after the month credits start for this person. */
export function creditsStarted(rule: Pick<LeaveTypeRule, 'eligibleAfterMonths'>, month: Date, joined?: Date | null): boolean {
  const from = creditsStartFrom(rule, joined);
  if (!from) return true;
  return month.getUTCFullYear() * 12 + month.getUTCMonth() >= from.getUTCFullYear() * 12 + from.getUTCMonth();
}

/** One month's credit of a type: its exact yearly figure / 12, else its monthly rate. */
export function monthCredit(rule: Pick<LeaveTypeRule, 'perMonth' | 'perYear'>): number {
  return rule.perYear != null ? rule.perYear / 12 : rule.perMonth;
}

/**
 * Days of a type credited in the leave year `start`..`end` by `asOf`, for someone who joined on
 * `joined`. Monthly: each month from the later of the year's start and the month credits start,
 * through `asOf`'s month. Given at the year's start: once that first month has come, every month
 * from it to the year's end at once. The only place a type's credit is worked out, so the balance,
 * the apply check, last year's carry-forward and the year-end close all agree.
 */
export function creditedDays(rule: LeaveTypeRule, start: Date, end: Date, asOf: Date, joined?: Date | null): number {
  const from = creditsStartFrom(rule, joined);
  const upFront = rule.creditAt === 'year_start' && rule.resetOn !== 'monthly';
  const months = upFront
    ? (monthsCredited(start, end, asOf, from) > 0 ? monthsCredited(start, end, end, from) : 0)
    : monthsCredited(start, end, asOf, from);
  if (rule.perYear != null) return Math.round(((rule.perYear * months) / 12) * 100) / 100;
  return rule.perMonth * months;
}

/** Whether `key` is a leave-without-pay type among `types`. */
export function isUnpaidLeaveType(types: LeaveTypeRule[] | undefined, key: string): boolean {
  return (types ?? []).some((type) => type.key === key && type.unpaid === true);
}

/**
 * What a year-end run decided for one employee's balance of one leave type.
 *
 * Written once, when the year is closed. The next year's opening balance reads
 * `carried` from here rather than re-deriving it, so a balance cannot change
 * retroactively because someone edited the policy afterwards.
 */
/**
 * HR's change to one person's total for one leave type and year (dashboard ›
 * Employee › Requests › Leave balance). Stored as a difference from the
 * worked-out total (monthly credits + what last year carried), so later credits
 * still add on top; leave taken is never touched. The balance, the apply check,
 * the app and the year-end close all add it.
 */
export interface LeaveBalanceAdjustment {
  org: string;
  userId: string;
  year: number;
  type: string;
  days: number;
  /**
   * Days of this type taken that year outside Sowaka (the company's earlier system, before it moved):
   * counted as taken, beside the leave approved in Sowaka, so the total stays what the rules give and
   * an over-use shows as short. Written when a company's history is loaded (Maxima, 15 Dec 2026).
   */
  takenBefore?: number;
  updatedAt: Date;
  updatedByUserId: string;
}

export interface LeaveYearEnd {
  _id?: ObjectId;
  org: string;
  userId: string;
  /** The year that closed. */
  year: number;
  type: LeaveTypeKey;
  closing: number;
  carried: number;
  encashed: number;
  lapsed: number;
  processedAt: Date;
  /**
   * A one-off top-up recorded on a balance matched to another system mid-year
   * (Convrse's Zoho figures, 8 Oct 2026), from before leave was credited
   * monthly: November 2026's credit, added by hand.
   */
  monthlyCredits?: { month: string; days: number; at: Date; note?: string }[];
  /** Set when `carried` was moved to monthly crediting (the full year it was worked back against, less the months then credited). */
  accrualConverted?: { at: Date; months: number; added: number };
}

/**
 * How a type reads where only its key is at hand — an email, an old row:
 * 'casual' is "Casual Leave", 'comp_off' "Comp-off", and a type HR added,
 * 'emergency', "Emergency Leave".
 */
export function leaveTypeLabel(key: string): string {
  if (key === 'comp_off') return 'Comp-off';
  const words = key.split('_').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1));
  return words.length ? `${words.join(' ')} Leave` : 'Leave';
}

/** The types every org started with; the balance API still names these individually for older apps. */
export const LEAVE_TYPE_KEYS: LeaveTypeKey[] = ['sick', 'casual', 'earned', 'comp_off'];

export const DEFAULT_LEAVE_TYPES: LeaveTypeRule[] = [
  // Sick leave was dropped — the org runs these three.
  { key: 'casual', name: 'Casual Leave', perMonth: 1, resetOn: 'calendar_year', carryForwardDays: 15, encashment: 'none', encashLimitDays: 0, advanceDays: 30, allowBackdated: true, backdatedDays: 3 },
  { key: 'earned', name: 'Earned Leave', perMonth: 1.5, resetOn: 'financial_year', carryForwardDays: 15, encashment: 'all', encashLimitDays: 0, advanceDays: 90, allowBackdated: false, backdatedDays: 0 },
  { key: 'comp_off', name: 'Comp-off', perMonth: 0, resetOn: 'calendar_year', carryForwardDays: 5, encashment: 'none', encashLimitDays: 0, advanceDays: 30, allowBackdated: false, backdatedDays: 0 },
];

/**
 * Year-end processing for one balance, in the order HR configured it.
 *
 * Carry forward first, then encash what is left, then whatever still remains
 * lapses. With "carry up to 15, encash everything above that": a closing
 * balance of 8 carries 8 and encashes 0; a closing balance of 20 carries 15
 * and encashes 5.
 */
/**
 * How many months of a leave year have been credited by `asOf`.
 *
 * Leave is credited monthly, at the rate on the person's template, on the 1st
 * of each month: from the year's first month, or the month they joined if that
 * is later, through the month `asOf` falls in. A year that has ended counts
 * all its months; one not yet begun (or before joining), none.
 */
export function monthsCredited(start: Date, end: Date, asOf: Date, joined?: Date | null): number {
  const index = (d: Date) => d.getUTCFullYear() * 12 + d.getUTCMonth();
  const first = Math.max(index(start), joined ? index(joined) : -Infinity);
  const last = Math.min(index(end), index(asOf));
  return Math.max(0, last - first + 1);
}

export function processYearEnd(closing: number, rule: LeaveTypeRule) {
  const balance = Math.max(0, closing);
  const carried = Math.min(balance, Math.max(0, rule.carryForwardDays));
  const remainder = balance - carried;
  const encashed =
    rule.encashment === 'all'
      ? remainder
      : rule.encashment === 'limit'
        ? Math.min(remainder, Math.max(0, rule.encashLimitDays))
        : 0;
  return { carried, encashed, lapsed: remainder - encashed };
}

export interface ShiftLeaveRules {
  approver: string;
  hrOverride: boolean;
  /**
   * Whether these people have a leave balance at all.
   *
   * Some teams are on unlimited leave: they apply, a manager approves, and
   * nothing is counted down. Accrual, carry-forward and encashment describe a
   * balance, so with this off none of them mean anything — the app stops asking
   * for a leave type and shows what has been applied for instead of what is
   * left, and the server stops checking a balance nobody keeps.
   */
  balanceTracked: boolean;
  /** Accrual, year-end handling and the application window, per leave type. */
  types: LeaveTypeRule[];
}

/** The rule half of a policy — everything a template can override. */
export type ShiftPolicyRules = Omit<OrgShiftPolicy, '_id' | 'org' | 'updatedAt' | 'updatedByUserId'>;

/**
 * A named override of the org policy, plus the people it applies to.
 *
 * A template is created by copying the org policy as it stands, so it opens
 * pre-filled and HR edits from a working starting point. Editing a template
 * never touches the org policy: the two are separate documents, and an
 * employee follows whichever one reaches them.
 *
 * Everyone the template is *not* assigned to stays on the org policy. An
 * employee belongs to at most one template — assigning them to a second moves
 * them, so there is never a question of which override wins.
 */
export interface ShiftTemplate {
  _id?: ObjectId;
  org: string;
  name: string;
  active: boolean;
  /**
   * Set when HR deletes the template. It leaves every list and can never be
   * assigned again, but it still grades the days it covered — history is
   * pinned to it — so the document itself stays.
   */
  deletedAt?: Date;
  /** The full policy this template applies to the people it covers. */
  policy: ShiftPolicyRules;
  /**
   * How the people on this template have their punches captured, and how many
   * punches their day is built from.
   *
   * Absent means inherit the org's setting, which is what every template
   * written before this existed does — so a factory floor on a biometric
   * device and a field team on geotagged punches can run side by side without
   * changing anyone who was never given a format of their own.
   */
  punchFormat?: PunchFormat;
  punchMode?: PunchMode;
  /**
   * Whether the people on this shift may claim overtime.
   *
   * Absent means inherit the org's answer, the same way the capture fields do,
   * so a template written before this existed does not quietly switch anyone
   * on or off. A night shift can be paid for overtime while a desk team is not,
   * without HR having to set it person by person.
   */
  overtimeEligible?: boolean;
  /**
   * The template everyone not assigned to another one follows. Exactly one per
   * org. Templates are the only place a shift is configured; this is what
   * "the org's shift" means.
   */
  isDefault?: boolean;
  /** Employees this template overrides the org policy for. */
  assignedUserIds: string[];
  createdAt: Date;
  updatedAt: Date;
}

/**
 * When an employee started following a template — one row per change.
 *
 * A template assignment used to be nothing but the employee's id sitting in an
 * array, which meant the policy that graded a day was always the policy that
 * happens to be assigned *now*. Moving someone onto a different shift silently
 * re-marked every day they had already worked.
 *
 * So each change is written down with the date it takes effect, and grading a
 * day looks up the assignment that covers that day. History is then a fact
 * about what was true at the time, not a consequence of today's setup.
 *
 * `templateId` is null when the change puts them back on the org policy.
 */
export interface ShiftAssignment {
  _id?: ObjectId;
  org: string;
  userId: string;
  templateId: ObjectId | null;
  /** Local date, 'YYYY-MM-DD', this assignment starts covering. */
  effectiveFrom: string;
  createdAt: Date;
  createdByUserId: string;
}

/**
 * The date the first, backfilled row carries.
 *
 * When someone is reassigned for the first time we also write down what they
 * were on before, dated far enough back to cover all of their history — so
 * nothing they have already worked changes mark on the day this shipped.
 */
export const ASSIGNMENT_EPOCH = '1970-01-01';

/**
 * The org-wide shift policy — the one HR fills in under Shifts › Policies.
 *
 * This is the setup: every figure the app grades a day against lives here, once
 * for the whole org. A shift template carries only the working window it opens
 * and closes on; it inherits everything below rather than restating it.
 */
export interface ShiftWindow {
  startTime: string;
  endTime: string;
  locations?: string[];
}

export interface OrgShiftPolicy {
  _id?: ObjectId;
  org: string;
  // Policies › Shift — the working window, local wall-clock "HH:MM". An end at
  // or before the start means the shift runs overnight.
  startTime: string;
  endTime: string;
  /**
   * More working windows on the same template (a plant's day and night shifts, or one plant's own
   * hours). A day is graded against the window whose start is nearest its punch-in (`shiftFor`).
   * A window naming locations is only for people there, and they use only such windows; everyone
   * else uses the main window and the windows that name none. Absent or empty: one window.
   */
  moreShifts?: ShiftWindow[];
  missingPunchIn: DayMark;
  missingPunchOut: DayMark;
  missingBoth: DayMark;
  /** Week of the month (1-5) -> weekday indexes off, 0 = Mon .. 6 = Sun. */
  weeklyOff: Record<string, number[]>;
  // Policies › Half day
  halfDay: ShiftHalfDayRules;
  minHalfDayHours: number;
  minFullDayHours: number;
  // Policies › Late. Each mark is a question first — whether anyone is
  // categorised late (or early) at all — and only then a number of minutes.
  // Off means the minutes are kept but nobody is marked.
  lateMarkingEnabled: boolean;
  lateGraceMinutes: number;
  earlyMarkingEnabled: boolean;
  earlyOutGraceMinutes: number;
  // Policies › Overtime / Attendance correction / Leaves
  overtime: ShiftOvertimeRules;
  correction: ShiftCorrectionRules;
  leave: ShiftLeaveRules;
  updatedAt: Date;
  updatedByUserId?: string;
}

/** What an org sees on a policy tab it has never saved. */
export const DEFAULT_ORG_SHIFT_POLICY: Omit<OrgShiftPolicy, 'org' | 'updatedAt'> = {
  startTime: '09:00',
  endTime: '18:00',
  moreShifts: [],
  missingPunchIn: 'Absent',
  missingPunchOut: 'Absent',
  missingBoth: 'Absent',
  weeklyOff: { '1': [6], '2': [6], '3': [6], '4': [6], '5': [6] },
  // Only the full-day threshold on: the grading every org had before the
  // other three rules existed.
  halfDay: {
    minHalfDayEnabled: false,
    minFullDayEnabled: true,
    lateArrivalEnabled: false,
    lateArrivalMinutes: 120,
    earlyLeaveEnabled: false,
    earlyLeaveMinutes: 60,
  },
  minHalfDayHours: 4,
  minFullDayHours: 8,
  lateMarkingEnabled: true,
  lateGraceMinutes: 10,
  earlyMarkingEnabled: true,
  earlyOutGraceMinutes: 10,
  overtime: { eligible: true, backdateDays: 7 },
  correction: {
    // A complete day is correct by default, so it is not up for correction
    // unless HR turns it on.
    triggers: CORRECTION_TRIGGERS.filter((trigger) => trigger !== 'Both punches present'),
    punchFormat: 'Present by default (Auto Punch)',
    punchMode: 'Both punches',
    absentOutcomes: [...CORRECTION_OUTCOMES],
    outsideLocation: { ...DEFAULT_OUTSIDE_LOCATION, reasons: [...DEFAULT_OUTSIDE_LOCATION.reasons] },
    approver: 'Reporting manager',
    managerWithoutEmployee: true, hrOverride: true, skipLevel: false,
    backdateDays: 7,
  },
  leave: {
    approver: 'Reporting manager',
    hrOverride: true,
    balanceTracked: true,
    types: DEFAULT_LEAVE_TYPES.map((type) => ({ ...type })),
  },
};

/**
 * What the app grades against before HR has saved a single shift. These are the
 * numbers the shift form itself opens with, so an org that never visits the
 * page behaves the way the page says it would.
 */
export const DEFAULT_SHIFT_POLICY = {
  name: 'General',
  startTime: '09:00',
  endTime: '18:00',
  // Only the full-day threshold on: the grading every org had before the
  // other three rules existed.
  halfDay: {
    minHalfDayEnabled: false,
    minFullDayEnabled: true,
    lateArrivalEnabled: false,
    lateArrivalMinutes: 120,
    earlyLeaveEnabled: false,
    earlyLeaveMinutes: 60,
  },
  minHalfDayHours: 4,
  minFullDayHours: 8,
  lateMarkingEnabled: true,
  lateGraceMinutes: 10,
  earlyMarkingEnabled: true,
  earlyOutGraceMinutes: 10,
} as const;
