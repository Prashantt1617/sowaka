import type { ObjectId } from 'mongodb';

/**
 * Manpower costing (companies.features.manpowerCosting, 29 Dec 2026).
 *
 * What a person costs in a month beyond salary: stay, travel, food and whatever
 * else the company names. HR types the amounts per person per month, or imports
 * a sheet; the Manpower Costing report adds them to the month's pay run, by
 * location (services/manpowerCost.service.ts).
 *
 * - manpower_expense_heads: the company's own list of expenses, made on the
 *   dashboard. Nothing is built in: with no heads the pages say "not set up".
 * - manpower_expenses: one row per person per month, an amount per head.
 */
export interface ManpowerExpenseHead {
  _id?: ObjectId;
  org: string;
  name: string;
  /** `name` folded: one head per name in a company. */
  nameKey: string;
  order: number;
  createdAt: Date;
  createdBy: string;
  /** Taken off the list: no new amounts, but months that hold its figures still show it. */
  removedAt?: Date;
}

export interface ManpowerExpense {
  _id?: ObjectId;
  org: string;
  /** The month, as a pay run names it: 2026-11. */
  period: string;
  userId: string;
  /** Head id (hex) to paise. A head with nothing is absent. */
  amounts: Record<string, number>;
  updatedAt: Date;
  updatedBy: string;
}
