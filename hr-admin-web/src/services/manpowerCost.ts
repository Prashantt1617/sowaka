// Payroll › Manpower Costing (features.manpowerCosting): /admin/payroll/manpower-cost/*.
// All money crosses the wire as INTEGER PAISE.
import { api } from './http';

export type ExpenseHead = { id: string; name: string; removed?: true };
export type ExpensePerson = { userId: string; employeeId: string; name: string; location: string; department: string; designation: string; amounts: Record<string, number> };
export type MonthExpenses = { period: string; heads: ExpenseHead[]; people: ExpensePerson[] };

type Cost = { salaryPaise: number; employerPaise: number; expenses: Record<string, number>; expensesPaise: number; totalPaise: number };
export type CostPerson = Cost & { userId: string; employeeId: string; name: string; location: string; department: string; designation: string; onPayRun: boolean };
export type CostLocation = Cost & { name: string; people: number; rows: CostPerson[] };
export type ManpowerCostReport = {
  period: string;
  /** The month's pay run the salary comes from; `automatic` when the nightly job made it. */
  run: { id: string; status: string; updatedAt?: string; automatic?: boolean } | null;
  heads: ExpenseHead[];
  /** `people` is everyone who worked the month; `onPayRun` of them have a payslip on the run. */
  totals: Cost & { people: number; onPayRun: number };
  locations: CostLocation[];
};

export type ExpenseImportRow = { row: number; employeeId: string; amounts: Record<string, string> };
export type ExpenseImportResult = {
  period: string;
  applied: boolean;
  changes: { row: number; userId: string; employeeId: string; name: string; location: string; headId: string; headName: string; fromPaise: number; toPaise: number }[];
  same: number;
  unmatched: { row: number; value: string; message: string }[];
  errors: { row: number; employeeId: string; name: string; column: string; value: string; message: string }[];
};

const BASE = '/admin/payroll/manpower-cost';
const result = <T,>(p: Promise<{ result: T }>) => p.then((r) => r.result);

export const listExpenseHeads = () => result(api<{ result: { heads: ExpenseHead[] } }>(`${BASE}/heads`)).then((r) => r.heads);
export const addExpenseHead = (name: string) => result(api<{ result: { head: ExpenseHead } }>(`${BASE}/heads`, { method: 'POST', body: { name } }));
export const renameExpenseHead = (id: string, name: string) => result(api<{ result: { head: ExpenseHead } }>(`${BASE}/heads/${id}`, { method: 'PATCH', body: { name } }));
export const removeExpenseHead = (id: string) => result(api<{ result: { removed: boolean; keptForPastMonths: boolean } }>(`${BASE}/heads/${id}`, { method: 'DELETE' }));
export const getMonthExpenses = (period: string) => result(api<{ result: MonthExpenses }>(`${BASE}/expenses?period=${period}`));
export const saveMonthExpenses = (period: string, rows: { userId: string; amounts: Record<string, number | null> }[]) =>
  result(api<{ result: { saved: number } }>(`${BASE}/expenses`, { method: 'PUT', body: { period, rows } }));
export const importMonthExpenses = (period: string, rows: ExpenseImportRow[], apply: boolean) =>
  result(api<{ result: ExpenseImportResult }>(`${BASE}/expenses/import`, { method: 'POST', body: { period, rows, apply } }));
export const getManpowerCostReport = (period: string) => result(api<{ result: ManpowerCostReport }>(`${BASE}/report?period=${period}`));
