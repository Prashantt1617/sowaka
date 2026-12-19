// Sowaka ERP (company feature `erp`): sales, purchases, inventory, manufacturing and accounts.
// Every record is one ErpDoc told apart by `kind`; see backend routes/erp.routes.ts and services/erp.service.ts.
import { api } from './http';

export type ErpKind =
  | 'settings' | 'customer' | 'vendor' | 'item' | 'warehouse' | 'bom'
  | 'quote' | 'salesorder' | 'challan' | 'invoice' | 'receipt'
  | 'request' | 'po' | 'grn' | 'bill' | 'vendorpayment'
  | 'workorder' | 'qc' | 'expense' | 'journal' | 'stockmove';

export type ErpLine = { itemId?: string; name: string; qty: number; unit?: string; rate: number; taxPct: number; amount: number };

export type ErpDoc = {
  id: string;
  kind: ErpKind;
  no: string;
  name?: string;
  date: string;
  status: string;
  partyId?: string;
  partyName?: string;
  lines?: ErpLine[];
  subtotal?: number;
  tax?: number;
  total?: number;
  paid?: number;
  due?: string;
  ref?: { id: string; kind: ErpKind; no: string };
  byUserId?: string;
  byName?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data?: Record<string, any>;
  createdAt: string;
  updatedAt: string;
};

export type ErpDetail = {
  doc: ErpDoc;
  chain: ErpDoc[];
  made: ErpDoc[];
  shortages?: { itemId: string; name: string; need: number; have: number }[];
  moves?: ErpDoc[];
  docs?: ErpDoc[];
};

export type ErpSummary = {
  today: string;
  salesThisMonth: number;
  salesLastMonth: number;
  salesLastMonthToDate: number;
  receivable: number;
  overdue: number;
  payable: number;
  payableThisWeek: number;
  stockValue: number;
  lowStock: number;
  production: { inProgress: number; planned: number; madeThisMonth: number };
  months: { month: string; income: number; spend: number }[];
  waiting: { kind: ErpKind; id: string; no: string; text: string; tone: 'warn' | 'bad' | 'info' }[];
  topCustomers: { name: string; amount: number }[];
};

export type ErpGst = { taxable: number; cgst: number; sgst: number; igst: number; total: number };
export type ErpAccounts = {
  month: string;
  months: string[];
  pl: { label: string; amount: number; from?: string }[];
  gross: number;
  people: { label: string; amount: number; from?: string }[];
  other: { label: string; amount: number; from?: string }[];
  net: number;
  gst: { output: ErpGst; input: ErpGst; payable: number };
  journals: { no: string; date: string; memo: string; from: string; lines: { account: string; dr: number; cr: number }[] }[];
  receivables: { label: string; amount: number }[];
  payables: { label: string; amount: number }[];
};

export type ErpPerson = { userId: string; name: string; department?: string; designation?: string; employeeId?: string; managerUserId?: string };

export const erpSummary = () => api<{ data: ErpSummary }>('/admin/erp/summary').then((r) => r.data);
export const erpAccounts = (month?: string) => api<{ data: ErpAccounts }>(`/admin/erp/accounts${month ? `?month=${month}` : ''}`).then((r) => r.data);
export const erpPeople = () => api<{ data: { people: ErpPerson[] } }>('/admin/erp/people').then((r) => r.data.people);
export const erpList = (kind: ErpKind | ErpKind[], opts: { q?: string; status?: string; limit?: number; itemId?: string } = {}) => {
  const p = new URLSearchParams({ kind: Array.isArray(kind) ? kind.join(',') : kind });
  if (opts.q) p.set('q', opts.q);
  if (opts.status) p.set('status', opts.status);
  if (opts.limit) p.set('limit', String(opts.limit));
  if (opts.itemId) p.set('itemId', opts.itemId);
  return api<{ data: { docs: ErpDoc[] } }>(`/admin/erp/docs?${p}`).then((r) => r.data.docs);
};
export const erpGet = (id: string) => api<{ data: ErpDetail }>(`/admin/erp/docs/${encodeURIComponent(id)}`).then((r) => r.data);
export const erpCreate = (body: Record<string, unknown>) => api<{ data: { doc: ErpDoc } }>('/admin/erp/docs', { method: 'POST', body }).then((r) => r.data.doc);
export const erpUpdate = (id: string, body: Record<string, unknown>) => api<{ data: { doc: ErpDoc } }>(`/admin/erp/docs/${encodeURIComponent(id)}`, { method: 'PUT', body }).then((r) => r.data.doc);
export const erpDelete = (id: string) => api<{ data: { removed: string } }>(`/admin/erp/docs/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const erpAction = (id: string, action: string, extra: Record<string, unknown> = {}) =>
  api<{ data: { doc: ErpDoc; made: ErpDoc[] } }>(`/admin/erp/docs/${encodeURIComponent(id)}/action`, { method: 'POST', body: { action, ...extra } }).then((r) => r.data);
