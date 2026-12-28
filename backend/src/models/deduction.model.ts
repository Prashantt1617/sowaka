/**
 * Attendance-based deductions, as a salary template defines them.
 *
 * Each rule counts one kind of graded day, or one flag on a graded day, from
 * the attendance report, and every `every` of them in a month cost
 * `deductDays` paid days. A partial bundle costs nothing: with every=3 and
 * deductDays=1, three lates cost a day, five still cost one, six cost two.
 */
export type DeductionTrigger = 'late' | 'early' | 'late_or_early' | 'absent' | 'half_day' | 'leave' | 'missed_punch' | 'unpaid_leave';

/**
 * What a template rule may count. Leave without pay is not among them: every
 * day of it is already loss of pay, docked by the calendar on any template, so
 * a rule on it could only take the same days twice. It is a trigger at all so
 * a payslip line can say why.
 */
export const DEDUCTION_TRIGGERS: DeductionTrigger[] = ['late', 'early', 'late_or_early', 'absent', 'half_day', 'leave', 'missed_punch'];

export const DEDUCTION_TRIGGER_LABELS: Record<DeductionTrigger, string> = {
  late: 'Late arrivals',
  early: 'Early leaves',
  late_or_early: 'Late arrivals or early leaves',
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
  /**
   * The first this many in a month cost nothing; bundles are counted from the one after (26 Dec 2026,
   * Purshotam: "late or early, the first 3 times a month are free, then each one is a half day").
   * Absent or 0: none free.
   */
  freePerMonth?: number;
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

/** The payslip lines these rules write: not rules a template counts in bundles, so not DeductionTriggers. */
export const LATE_BY_TRIGGER = 'late_by' as const;
export const EARLY_BY_TRIGGER = 'early_by' as const;

/**
 * Several late-by / early-by rules (9 Dec 2026): "late by 1 h → 0.25 day, late by 2 h → 0.5 day". Each day
 * takes the one rule with the most minutes it reaches, never two. Stored on the template as `lateByRules` and
 * `earlyByRules`; a template saved before then has a single `lateBy`, read as a list of one.
 */
export interface TimeRules {
  late: LateByRule[];
  early: LateByRule[];
}

const hoursAndMinutes = (minutes: number) =>
  minutes >= 60 ? `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}` : `${minutes} min`;

/** "Late by 30 min or more", "Late by 1 h 30 min or more". */
export const lateByLabel = (rule: Pick<LateByRule, 'minutes'>) => `Late by ${hoursAndMinutes(rule.minutes)} or more`;

/** A rule's line, bounded by the next rule up when there is one: "Late by 1 h to 2 h", "Left early by 30 min or more". */
export function timeRuleLabel(kind: 'late' | 'early', minutes: number, upToMinutes?: number): string {
  const head = kind === 'late' ? 'Late by' : 'Left early by';
  return upToMinutes ? `${head} ${hoursAndMinutes(minutes)} to ${hoursAndMinutes(upToMinutes)}` : `${head} ${hoursAndMinutes(minutes)} or more`;
}

/** The template's rules, lowest minutes first; an older template's single `lateBy` is a list of one. */
export function timeRulesOf(t: { lateBy?: LateByRule | null; lateByRules?: LateByRule[] | null; earlyByRules?: LateByRule[] | null } | null | undefined): TimeRules {
  const sort = (rules: LateByRule[]) => [...rules].sort((a, b) => a.minutes - b.minutes);
  return {
    late: sort(t?.lateByRules ?? (t?.lateBy ? [t.lateBy] : [])),
    early: sort(t?.earlyByRules ?? []),
  };
}

/** The rule a day this many minutes late (or early) falls under: the one with the most minutes it reaches. */
export function ruleFor(rules: LateByRule[], minutes: number): LateByRule | undefined {
  let hit: LateByRule | undefined;
  for (const rule of rules) if (minutes >= rule.minutes && (!hit || rule.minutes > hit.minutes)) hit = rule;
  return hit;
}

/** A list of rules as sent: each validated, empty ones dropped, lowest first; two with the same minutes refused. */
export function parseTimeRules(raw: unknown, what: 'Late by' | 'Left early by'): LateByRule[] {
  if (raw === undefined || raw === null || raw === '') return [];
  if (!Array.isArray(raw)) throw new Error(`${what}: the rules are invalid`);
  if (raw.length > 10) throw new Error(`${what}: at most 10 rules`);
  const rules = raw.map((r) => {
    try {
      return parseLateByRule(r);
    } catch (e) {
      throw new Error((e as Error).message.replace(/^Late by/, what).replace('for a late arrival', what === 'Late by' ? 'for a late arrival' : 'for an early leave'));
    }
  }).filter((r): r is LateByRule => !!r).sort((a, b) => a.minutes - b.minutes);
  for (let i = 1; i < rules.length; i++) if (rules[i].minutes === rules[i - 1].minutes) throw new Error(`${what}: two rules have ${hoursAndMinutes(rules[i].minutes)}`);
  return rules;
}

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
export function daysDeducted(rule: Pick<SalaryDeductionRule, 'every' | 'deductDays' | 'freePerMonth'>, count: number): number {
  const counted = count - (rule.freePerMonth ?? 0);
  if (rule.every <= 0 || counted <= 0) return 0;
  return Math.floor(counted / rule.every) * rule.deductDays;
}
