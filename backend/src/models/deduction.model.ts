/**
 * Attendance-based deductions, as a salary template defines them.
 *
 * Each rule counts one kind of graded day, or one flag on a graded day, from
 * the attendance report, and every `every` of them in a month cost
 * `deductDays` paid days. A partial bundle costs nothing: with every=3 and
 * deductDays=1, three lates cost a day, five still cost one, six cost two.
 */
export type DeductionTrigger = 'late' | 'early' | 'absent' | 'half_day' | 'leave' | 'missed_punch' | 'unpaid_leave';

/**
 * What a template rule may count. Leave without pay is not among them: every
 * day of it is already loss of pay, docked by the calendar on any template, so
 * a rule on it could only take the same days twice. It is a trigger at all so
 * a payslip line can say why.
 */
export const DEDUCTION_TRIGGERS: DeductionTrigger[] = ['late', 'early', 'absent', 'half_day', 'leave', 'missed_punch'];

export const DEDUCTION_TRIGGER_LABELS: Record<DeductionTrigger, string> = {
  late: 'Late arrivals',
  early: 'Early leaves',
  absent: 'Absent days',
  half_day: 'Half days',
  leave: 'Leave days',
  missed_punch: 'Missed punches',
  unpaid_leave: 'Leave without pay',
};

export interface SalaryDeductionRule {
  trigger: DeductionTrigger;
  /** Occurrences per bundle. */
  every: number;
  /** Paid days deducted per bundle. */
  deductDays: number;
  active: boolean;
}

/**
 * Late by a set time (8 Dec 2026, Sowaka Demo first; company feature `lateByDeduction`): each day someone
 * arrives late by `minutes` or more costs `days` paid days, a decimal (0.25 = a quarter day). The minutes
 * are the attendance calendar's own "late by", counted once the shift's grace is spent. Only a day graded
 * present is docked: the calendar already docks an absent day, a half day and a missed punch. A day docked
 * here is not counted again under a "Late arrivals" rule.
 */
export interface LateByRule {
  minutes: number;
  days: number;
}

/** The payslip line the late-by rule writes: not a rule a template counts in bundles, so not a DeductionTrigger. */
export const LATE_BY_TRIGGER = 'late_by' as const;

const hoursAndMinutes = (minutes: number) =>
  minutes >= 60 ? `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}` : `${minutes} min`;

/** "Late by 30 min or more", "Late by 1 h 30 min or more". */
export const lateByLabel = (rule: Pick<LateByRule, 'minutes'>) => `Late by ${hoursAndMinutes(rule.minutes)} or more`;

/** The rule as sent, validated; nothing, null or a zero means off. */
export function parseLateByRule(raw: unknown): LateByRule | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw !== 'object') throw new Error('The late-by rule is invalid');
  const rule = raw as Record<string, unknown>;
  const minutes = Number(rule.minutes ?? 0);
  const days = Math.round(Number(rule.days ?? 0) * 100) / 100;
  if (minutes === 0 && days === 0) return undefined;
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 720) throw new Error('Late by must be a whole number of minutes, 1 to 720');
  if (!Number.isFinite(days) || days <= 0 || days > 31) throw new Error('Paid days deducted for a late arrival must be more than 0 and at most 31');
  return { minutes, days };
}

/** Days deducted for `count` occurrences under a rule. */
export function daysDeducted(rule: Pick<SalaryDeductionRule, 'every' | 'deductDays'>, count: number): number {
  if (rule.every <= 0 || count <= 0) return 0;
  return Math.floor(count / rule.every) * rule.deductDays;
}
