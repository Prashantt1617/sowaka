// Payroll › Monthly Costing (features.monthlyCosting): /admin/payroll/monthly-costing/*.
// All money crosses the wire as INTEGER PAISE; production is tonnes; cost per kg is rupees.
import { api, apiUpload } from './http';

/** `location`: the work location whose people this line's payroll figures are about (lets the month be checked against the pay run). */
export type CostingLine = { id: string; machine: string; plant: string; location?: string; removed?: true };
export type CostingColumn = { id: string; name: string; group: 'payroll' | 'bill'; counts: boolean; removed?: true };
export type CostingSetup = { lines: CostingLine[]; columns: CostingColumn[] };
/** What the set-up dialog sends: an entry with an id is that line or column, one without is new. */
export type CostingSetupInput = { lines: { id?: string; machine: string; plant: string; location?: string }[]; columns: { id?: string; name: string; group: 'payroll' | 'bill'; counts: boolean }[] };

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
  /** The payroll columns against the month's pay run, location by location; null until a line names its people's location. */
  payrollCheck?: PayrollCheck | null;
};
export type PayrollCheck = {
  run: { status: string } | null;
  rows: { location: string; lines: string[]; sheetPaise: number; runGrossPaise: number; runEmployerPaise: number; people: number; differencePaise: number }[];
  unlinkedLines: string[];
  notOnSheet: { location: string; runGrossPaise: number; runEmployerPaise: number; people: number }[];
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

// ── Bills: entered per line and head, OK'd before they count ──
export type CostingBillRow = {
  lineId: string; columnId: string; machine: string; plant: string; head: string;
  thisMonthPaise: number; lastMonthPaise: number; waitingPaise: number; changePct: number | null;
  status: 'pending' | 'asked' | 'ok'; question: string | null;
  bills: { id: string; amountPaise: number; vendor: string; status: 'pending' | 'asked' | 'ok'; imported: boolean; file: { name: string } | null; createdAt: string; createdByName: string; decidedByName: string | null }[];
};
export const listCostingBills = (period: string) => result(api<{ result: { period: string; rows: CostingBillRow[] } }>(`${BASE}/bills?period=${period}`));
export const addCostingBill = (bill: { period: string; lineId: string; columnId: string; amountPaise: number; vendor: string }, file?: File | null) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(bill)) form.append(k, String(v));
  if (file) form.append('file', file);
  return apiUpload<{ result: { id: string } }>(`${BASE}/bills`, form).then((r) => r.result);
};
export const importCostingBills = (period: string, rows: { plant: string; head: string; amountPaise: number; vendor?: string }[]) =>
  result(api<{ result: { saved: number; skipped: { row: number; reason: string }[] } }>(`${BASE}/bills/import`, { method: 'POST', body: { period, rows } }));
export const decideCostingBills = (period: string, lineId: string, columnId: string, decision: 'ok' | 'ask', question?: string) =>
  result(api<{ result: { status: string } }>(`${BASE}/bills/decide`, { method: 'POST', body: { period, lineId, columnId, decision, question } }));
export const costingBillFile = (id: string) => result(api<{ result: { url: string } }>(`${BASE}/bills/${id}/file`));
