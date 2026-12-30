// Payroll › Monthly Costing (features.monthlyCosting): /admin/payroll/monthly-costing/*.
// All money crosses the wire as INTEGER PAISE; production is tonnes; cost per kg is rupees.
import { api } from './http';

export type CostingLine = { id: string; machine: string; plant: string; removed?: true };
export type CostingColumn = { id: string; name: string; group: 'payroll' | 'bill'; counts: boolean; removed?: true };
export type CostingSetup = { lines: CostingLine[]; columns: CostingColumn[] };
/** What the set-up dialog sends: an entry with an id is that line or column, one without is new. */
export type CostingSetupInput = { lines: { id?: string; machine: string; plant: string }[]; columns: { id?: string; name: string; group: 'payroll' | 'bill'; counts: boolean }[] };

type Sums = { payrollPaise: number; billsPaise: number; totalPaise: number };
export type CostingRow = Sums & {
  line: CostingLine;
  amounts: Record<string, number>;
  productionTonnes: number | null;
  perKg: number | null;
  checked: { at: string; name: string } | null;
  /** The same line the month before; null when that month has no figures at all. */
  previous: (Sums & { amounts: Record<string, number>; productionTonnes: number | null }) | null;
};
/** A row of the company's production sheet as imported: tonnes, efficiencies as fractions, null where the sheet has none. */
export type ProductionRow = {
  name: string; location?: string; total?: true;
  achieved: number | null; cumulative: number | null; dailyTarget: number | null; monthTarget: number | null;
  projection: number | null; requiredDaily: number | null; average: number | null; dayEfficiency: number | null; cumulativeEfficiency: number | null;
};
export type CostingProduction = { asOf: string; workingDays: number | null; daysPast: number | null; rows: ProductionRow[]; fileName: string | null; updatedAt: string; updatedByName: string };
export type ProductionInput = { asOf: string; workingDays: number | null; daysPast: number | null; rows: ProductionRow[]; fileName?: string };

export type MonthlyCosting = {
  period: string;
  previousPeriod: string | null;
  setUp: boolean;
  columns: CostingColumn[];
  rows: CostingRow[];
  totals: Sums & { amounts: Record<string, number>; productionTonnes: number; previousTotalPaise: number; checked: number; perKg: number | null; lines: number };
  /** The month's production sheet as last imported; null when none was. */
  production: CostingProduction | null;
};

const BASE = '/admin/payroll/monthly-costing';
const result = <T,>(p: Promise<{ result: T }>) => p.then((r) => r.result);

export const getCostingSetup = () => result(api<{ result: CostingSetup }>(`${BASE}/setup`));
export const saveCostingSetup = (setup: CostingSetupInput) => result(api<{ result: CostingSetup }>(`${BASE}/setup`, { method: 'PUT', body: setup }));
export const getMonthlyCosting = (period: string) => result(api<{ result: MonthlyCosting }>(`${BASE}/month?period=${period}`));
export const saveMonthlyCosting = (period: string, rows: { lineId: string; amounts?: Record<string, number | null>; productionTonnes?: number | null }[]) =>
  result(api<{ result: { saved: number } }>(`${BASE}/month`, { method: 'PUT', body: { period, rows } }));
export const checkCostingLine = (period: string, lineId: string, checked: boolean) =>
  result(api<{ result: { checked: { at: string; name: string } | null } }>(`${BASE}/check`, { method: 'POST', body: { period, lineId, checked } }));
export const saveCostingProduction = (period: string, sheet: ProductionInput) =>
  result(api<{ result: { rows: number } }>(`${BASE}/production`, { method: 'PUT', body: { period, ...sheet } }));
