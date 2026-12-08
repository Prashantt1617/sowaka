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
  /** Each day late by this many minutes or more costs these paid days (a decimal). Absent = no such rule. */
  lateBy?: LateByRule;
  /** Paid leave days a month that offset what the rules and calendar deduct (0 = none). */
  monthlyPaidLeaveDays: number;
  /** How approved overtime turns into pay for the people on this template. Absent = HR types the amount on the run. */
  overtimePay?: OvertimePayRule;
  /** The company's default: anyone without another is on it. Exactly one per org. */
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}
