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
  /**
   * The work location (users.location) whose people this line's payroll figures are about. With it set, the
   * month's payroll columns are checked against the pay run of that location (30 Dec 2026: "link it to payroll").
   */
  location?: string;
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

/**
 * One row of the company's production sheet (30 Dec 2026): a plant, or a total the sheet adds up,
 * with every column as the sheet has it. Tonnes; efficiencies are fractions (0.68 is 68%). A figure
 * the sheet leaves blank or shows as an error (#DIV/0!, NA) is null.
 */
export interface ProductionRow {
  /** As written: "A. GZB", "PPPL Production Total". */
  name: string;
  location?: string;
  /** A total row of the sheet (PPPL, job work, grand, slitting), shown as it is, not added up again. */
  total?: true;
  /** Produced on the sheet's date. */
  achieved: number | null;
  cumulative: number | null;
  dailyTarget: number | null;
  /** The month's target ("Cumulative Target"). */
  monthTarget: number | null;
  projection: number | null;
  requiredDaily: number | null;
  /** The average per day so far ("Avg of Last 28 Days"). */
  average: number | null;
  dayEfficiency: number | null;
  cumulativeEfficiency: number | null;
}

/** The month's production sheet as last imported: replaced whole by the next import. */
export interface CostingProduction {
  /** YYYY-MM-DD: the day the sheet runs to. */
  asOf: string;
  workingDays: number | null;
  daysPast: number | null;
  rows: ProductionRow[];
  fileName?: string;
  updatedAt: Date;
  updatedBy: string;
}

/**
 * One bill for a line under a bill column (30 Dec 2026): what it was, from whom, its copy, and
 * whether it was passed. A bill adds to the month's figure only once it is OK'd; one asked
 * about stays out until it is OK'd. monthly_costing_bills, one document per bill.
 */
export interface CostingBill {
  _id?: ObjectId;
  org: string;
  period: string;
  lineId: string;
  columnId: string;
  amountPaise: number;
  /** "Landlord, Nov rent · R-1126": who sent it and its number, as typed. */
  vendor?: string;
  file?: { key: string; name: string; contentType: string; size: number };
  status: 'pending' | 'asked' | 'ok';
  /** What was asked when the figure looked wrong. */
  question?: string;
  createdAt: Date;
  createdBy: string;
  createdByName: string;
  /** From an Excel import rather than typed. */
  imported?: true;
  decidedAt?: Date;
  decidedBy?: string;
  decidedByName?: string;
}

export interface CostingMonth {
  _id?: ObjectId;
  org: string;
  /** The month, as a pay run names it: 2026-11. */
  period: string;
  /** Line id to its figures. */
  lines: Record<string, CostingMonthLine>;
  production?: CostingProduction;
  updatedAt: Date;
  updatedBy: string;
}
