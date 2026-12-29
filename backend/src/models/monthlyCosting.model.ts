import type { ObjectId } from 'mongodb';

/**
 * Monthly costing (companies.features.monthlyCosting, 29 Dec 2026).
 *
 * What a month cost line by line, where a line is a machine at a plant (Roll forming, P-1)
 * and the columns are the company's own: what payroll cost there (salary, ESI & EPF…) and
 * the bills entered for the line (food, room rent, security…). Figures are per line, never
 * per person, and nothing is built in: the company makes its lines and columns on the
 * dashboard (services/monthlyCosting.service.ts).
 *
 * - monthly_costing_setups: one per company, its lines and columns in the order they show.
 * - monthly_costing_months: one per company per month, the figures of every line.
 */
export interface CostingLine {
  id: string;
  /** The machine or kind of work (Roll forming, Slitting); may be empty. */
  machine: string;
  plant: string;
  /** Taken off the list: months that hold its figures still show it. */
  removedAt?: Date;
}

export interface CostingColumn {
  id: string;
  name: string;
  /** Where the figure comes from: the month's payroll, or bills entered for the line. */
  group: 'payroll' | 'bill';
  /** False: shown beside the others but left out of the total (an amount already inside another column). */
  counts: boolean;
  removedAt?: Date;
}

export interface CostingSetup {
  _id?: ObjectId;
  org: string;
  lines: CostingLine[];
  columns: CostingColumn[];
  updatedAt: Date;
  updatedBy: string;
}

export interface CostingMonthLine {
  /** Column id to paise. A column with nothing is absent. */
  amounts?: Record<string, number>;
  /** What the line produced in the month, in tonnes: cost per kg is worked out from it. */
  productionTonnes?: number;
  /** Someone looked at the line's figures and passed them. Cleared when a figure changes. */
  checked?: { at: Date; by: string; name: string };
}

export interface CostingMonth {
  _id?: ObjectId;
  org: string;
  /** The month, as a pay run names it: 2026-11. */
  period: string;
  /** Line id to its figures. */
  lines: Record<string, CostingMonthLine>;
  updatedAt: Date;
  updatedBy: string;
}
