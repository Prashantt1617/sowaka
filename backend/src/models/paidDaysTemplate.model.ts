import { LateByRule, SalaryDeductionRule } from './deduction.model';

/**
 * Overtime pay from approved overtime (7 Dec 2026: set on the paid days template, with the other rules for days;
 * it was on the salary template until then).
 * - hourly_multiple: (monthly Basic or Gross ÷ (working days × hours a day)) × multiplier per hour
 *   (the Factories Act pays twice the ordinary rate: multiplier 2).
 * - flat_per_hour: a fixed amount per hour.
 * - per_day: by the day claimed, not the hours (7 Dec 2026, Convrse: every request is a full or a half day and
 *   carries the same hours either way): a full-day request pays (monthly Basic or Gross ÷ the period's days)
 *   × multiplier, a half-day request half of that.
 */
export interface OvertimePayRule {
  mode: 'hourly_multiple' | 'flat_per_hour' | 'per_day';
  base?: 'basic' | 'gross';
  multiplier?: number;
  hoursPerDay?: number;
  flatPerHourPaise?: number;
  /**
   * 'month': the hourly rate's days are the period's days even where the template pays on working days (27 Dec 2026,
   * Purshotam: "hourly rate … number of hours 12 and days as month days"). Absent = the days the pay is worked on.
   */
  days?: 'month';
}

/**
 * How attendance turns into paid days for the people on it, kept apart from
 * what they are paid (the salary template). Each company has one Default,
 * used for anyone not given another; a payroll run reads it per person.
 */
export interface PaidDaysTemplate {
  org: string;
  /** Unique per org, e.g. "DEFAULT". */
  code: string;
  name: string;
  description?: string;
  /** Every day of the month is paid: the attendance calendar is not read. */
  allDaysPaid: boolean;
  /** Every N late arrivals / early leaves… cost M paid days, on top of the calendar's absences and half days. */
  deductionRules: SalaryDeductionRule[];
  /** Before 9 Dec 2026 the one late-by rule; read as `lateByRules` of one (timeRulesOf). A save of the lists removes it. */
  lateBy?: LateByRule;
  /** Each day late by a rule's minutes or more costs its paid days (a decimal); the highest rule reached applies. */
  lateByRules?: LateByRule[];
  /** The same for leaving before the shift's end (after its early-out grace). */
  earlyByRules?: LateByRule[];
  /** Paid leave days a month that offset what the rules and calendar deduct (0 = none). */
  monthlyPaidLeaveDays: number;
  /** How approved overtime turns into pay for the people on this template. Absent = HR types the amount on the run. */
  overtimePay?: OvertimePayRule;
  /**
   * true: the month is the person's working days, not all its days (24 Dec 2026, Purshotam's Ghaziabad plant:
   * salary × days paid ÷ working days). Working days are the period's days less the week offs on the person's
   * shift template and their location's holidays; loss of pay, overtime by the hour and HR's loss-of-pay days are
   * all worked on them. Absent = the period's base days (the month's 28 to 31, or what the company set).
   */
  payOnWorkingDays?: boolean;
  /**
   * A day's pay is the monthly salary ÷ this many days, every month (27 Dec 2026, Purshotam's Ghaziabad plant: its
   * sheet has paid salary ÷ 24 × days present, and overtime at salary ÷ 24 ÷ 8 an hour, since 2023). The month
   * pays the person's working days, less what attendance docks, plus any week off or holiday worked, at that
   * day's pay, so a month with more working days than this pays more than the salary. Absent = no fixed days.
   * Not read when every day is paid.
   */
  fixedMonthDays?: number;
  /**
   * Sandwich leave (30 Dec 2026, Purshotam: "absent on Saturday and on Monday, the Sunday is counted too"): a week
   * off or holiday whose working day before and working day after are both absent counts as a day of the month.
   * On fixed days the day's pay becomes the salary ÷ (the fixed days + those days); on working days they join the
   * month and are lost; otherwise they are lost like an absence. Absent = off days are never counted.
   */
  sandwichLeave?: boolean;
  /** The company's default: anyone without another is on it. Exactly one per org. */
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}
