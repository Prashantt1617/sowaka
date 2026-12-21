/**
 * Payroll run checks (companies.features.payrollChecks): before a run is submitted the
 * server runs a fixed set of checks over the draft (services/payrollRunChecks.service.ts)
 * and shows every one, passed or not. Two records hold what HR did about them:
 *
 * - payroll_run_changes: every figure HR changed by hand on a draft run, with what it was,
 *   what it became, the net pay before and after, who, when and why.
 * - payroll_run_reviews: a check row HR looked at and accepted ("It's correct"), with the
 *   reason. A reviewed row counts as passed.
 *
 * The thresholds two checks use (loss of pay above N days; a change in net pay above N%)
 * are the company's own, set on the dashboard (companies.payrollCheckRules). Not set:
 * that check says "not set up"; nothing is assumed.
 */

/** A figure HR can type on a draft run. */
export type PayrollChangeField = 'lop_days' | 'overtime' | 'income_tax' | 'hr_lop_days' | 'component';

export interface PayrollRunChange {
  org: string;
  runId: string;
  period: string;
  userId: string;
  employeeName: string;
  field: PayrollChangeField;
  /** For field 'component': the pay head code. */
  code?: string;
  /** What the dashboard shows for the field ("Bonus", "Income tax", "Loss of pay days"). */
  label: string;
  /** Money in paise, days as days. null: nothing was typed (attendance or the engine decided). */
  before: number | null;
  after: number | null;
  unit: 'paise' | 'days';
  netBeforePaise: number;
  netAfterPaise: number;
  reason: string;
  byUserId: string;
  byName: string;
  at: Date;
  /** Set when a later change put it back (Undo, or the same field changed again). */
  undoneAt?: Date;
}

export interface PayrollRunReview {
  org: string;
  runId: string;
  checkId: string;
  /** The row reviewed: usually a userId; '*' for the whole check. */
  key: string;
  reason: string;
  byUserId: string;
  byName: string;
  at: Date;
}

/** The company's limits for the checks that need one (companies.payrollCheckRules). */
export interface PayrollCheckRules {
  /** Loss of pay above this many days in a month needs a look. */
  lopAboveDays?: number;
  /** A change in net pay against last month above this percent needs a reason. */
  netChangePercent?: number;
  updatedAt?: Date;
  updatedByUserId?: string;
}
