/**
 * Sowaka ERP (companies.features.erp): a demo-grade ERP for a manufacturing company, beside the HRMS.
 *
 * Every business record is one row in `erp_docs`, told apart by `kind`: masters (customer, vendor, item,
 * warehouse, bom, settings), sales (quote → salesorder → challan → invoice → receipt), purchases
 * (request → po → grn → bill → vendorpayment), production (workorder, qc), and money (expense, journal).
 * `stockmove` rows log every change to an item's stock; the item keeps its running stock per warehouse.
 *
 * Kept light on purpose (a demo, 19 Dec 2026): no double-entry ledger, no stock costing method, no GST filing.
 * The accounts are worked out when read, from the documents plus the company's real payroll runs and claims,
 * which is what ties the ERP to the HRMS.
 */
import { ObjectId } from 'mongodb';
import { companies, getDb, payrollRuns, reimbursementClaims, users } from '../config/db';

export const ERP_KINDS = [
  'settings', 'customer', 'vendor', 'item', 'warehouse', 'bom',
  'quote', 'salesorder', 'challan', 'invoice', 'receipt',
  'request', 'po', 'grn', 'bill', 'vendorpayment',
  'workorder', 'qc', 'expense', 'journal', 'stockmove',
] as const;
export type ErpKind = (typeof ERP_KINDS)[number];

export interface ErpLine {
  itemId?: string;
  name: string;
  qty: number;
  unit?: string;
  rate: number;
  taxPct: number;
  amount: number;
}

export interface ErpDoc {
  id: string;
  org: string;
  kind: ErpKind;
  /** Document number (INV-1094) or a master's code. */
  no: string;
  /** A master's name; documents leave it empty. */
  name?: string;
  date: string; // YYYY-MM-DD
  status: string;
  partyId?: string;
  partyName?: string;
  lines?: ErpLine[];
  subtotal?: number;
  tax?: number;
  total?: number;
  /** Money received or paid against an invoice or bill. */
  paid?: number;
  /** Due date of an invoice or bill. */
  due?: string;
  /** The document this one was made from. */
  ref?: { id: string; kind: ErpKind; no: string };
  /** Who raised it: an employee of the company. */
  byUserId?: string;
  byName?: string;
  data?: Record<string, unknown>;
  demoSeed?: string;
  createdAt: Date;
  updatedAt: Date;
}

export const erpDocs = () => getDb().collection<ErpDoc>('erp_docs');

const SWITCH_TTL_MS = 30_000;
const switchKept = new Map<string, { at: number; on: boolean }>();
/** Whether the company has ERP switched on (companies.features.erp), remembered for half a minute. */
export async function erpOn(org: string | undefined): Promise<boolean> {
  if (!org) return false;
  const k = switchKept.get(org);
  if (k && Date.now() - k.at < SWITCH_TTL_MS) return k.on;
  const company = await companies().findOne({ id: org }, { projection: { _id: 0, features: 1 } });
  const on = (company?.features as { erp?: boolean } | undefined)?.erp === true;
  switchKept.set(org, { at: Date.now(), on });
  return on;
}
const counters = () => getDb().collection<{ org: string; kind: string; n: number }>('erp_counters');

export class ErpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const PREFIX: Partial<Record<ErpKind, string>> = {
  customer: 'CUS', vendor: 'VEN', warehouse: 'WH', bom: 'BOM',
  quote: 'QT', salesorder: 'SO', challan: 'DC', invoice: 'INV', receipt: 'RCPT',
  request: 'PR', po: 'PO', grn: 'GRN', bill: 'BILL', vendorpayment: 'PAY',
  workorder: 'WO', qc: 'QC', expense: 'EXP', journal: 'JV',
};

export const r2 = (n: number) => Math.round(n * 100) / 100;
export const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export async function nextNo(org: string, kind: ErpKind): Promise<string> {
  const p = PREFIX[kind];
  if (!p) return '';
  const r = await counters().findOneAndUpdate({ org, kind }, { $inc: { n: 1 } }, { upsert: true, returnDocument: 'after' });
  const n = r?.n ?? 1;
  return `${p}-${String(n).padStart(4, '0')}`;
}

/** Line amounts, subtotal, tax and total, worked out from quantities and rates. */
export function priced(lines: unknown): Pick<ErpDoc, 'lines' | 'subtotal' | 'tax' | 'total'> {
  const list: ErpLine[] = (Array.isArray(lines) ? lines : []).slice(0, 60).map((l) => {
    const x = (l ?? {}) as Record<string, unknown>;
    const qty = Math.max(0, Number(x.qty) || 0);
    const rate = Math.max(0, Number(x.rate) || 0);
    const taxPct = Math.max(0, Math.min(28, Number(x.taxPct) || 0));
    return {
      itemId: typeof x.itemId === 'string' ? x.itemId.slice(0, 40) : undefined,
      name: String(x.name ?? '').slice(0, 160),
      qty,
      unit: typeof x.unit === 'string' ? x.unit.slice(0, 12) : undefined,
      rate,
      taxPct,
      amount: r2(qty * rate),
    };
  }).filter((l) => l.name && l.qty > 0);
  const subtotal = r2(list.reduce((s, l) => s + l.amount, 0));
  const tax = r2(list.reduce((s, l) => s + l.amount * l.taxPct / 100, 0));
  return { lines: list, subtotal, tax, total: r2(subtotal + tax) };
}

export async function getDoc(org: string, id: string, kind?: ErpKind): Promise<ErpDoc> {
  const d = await erpDocs().findOne({ org, id, ...(kind ? { kind } : {}) }, { projection: { _id: 0 } });
  if (!d) throw new ErpError(404, 'Not found');
  return d as ErpDoc;
}

export async function insertDoc(org: string, doc: Omit<ErpDoc, 'id' | 'org' | 'createdAt' | 'updatedAt' | 'no'> & { no?: string }): Promise<ErpDoc> {
  const now = new Date();
  const row: ErpDoc = { ...doc, id: new ObjectId().toHexString(), org, no: doc.no || (await nextNo(org, doc.kind)), createdAt: now, updatedAt: now } as ErpDoc;
  await erpDocs().insertOne({ ...row });
  return row;
}

const setDoc = (org: string, id: string, set: Partial<ErpDoc>) => erpDocs().updateOne({ org, id }, { $set: { ...set, updatedAt: new Date() } });

/** Change an item's stock in one warehouse and log why. */
export async function moveStock(org: string, itemId: string, wh: string, qty: number, reason: string, ref?: ErpDoc['ref'], date = today()): Promise<void> {
  if (!itemId || !qty) return;
  const item = await erpDocs().findOne({ org, id: itemId, kind: 'item' });
  if (!item) return;
  await erpDocs().updateOne({ org, id: itemId }, { $inc: { [`data.stock.${wh}`]: qty }, $set: { updatedAt: new Date() } });
  await insertDoc(org, { kind: 'stockmove', no: '', date, status: qty > 0 ? 'in' : 'out', name: item.name, data: { itemId, wh, qty, reason }, ref });
}

const settingsOf = async (org: string) => (await erpDocs().findOne({ org, kind: 'settings' }))?.data ?? {};
const whOf = (d: ErpDoc, fallback: string) => String(d.data?.warehouse ?? fallback);

/**
 * The next step on a document: what each button on the dashboard does.
 * Returns the documents made or changed, newest first.
 */
export async function act(org: string, id: string, action: string, body: Record<string, unknown>, by: { userId: string; name: string }): Promise<ErpDoc[]> {
  const d = await getDoc(org, id);
  const s = await settingsOf(org);
  const mainWh = String(s.mainWarehouse ?? 'WH-0001');
  const date = typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : today();
  const ref = { id: d.id, kind: d.kind, no: d.no };
  const made: ErpDoc[] = [];
  const want = (kind: ErpKind, ...statuses: string[]) => {
    if (d.kind !== kind) throw new ErpError(400, `That is not a ${kind}`);
    if (statuses.length && !statuses.includes(d.status)) throw new ErpError(400, `Not possible while it is ${d.status.replace(/_/g, ' ')}`);
  };
  const copyOf = (kind: ErpKind, status: string, extra: Partial<ErpDoc> = {}) => insertDoc(org, {
    kind, date, status, partyId: d.partyId, partyName: d.partyName, lines: d.lines, subtotal: d.subtotal, tax: d.tax, total: d.total,
    ref, byUserId: by.userId, byName: by.name, data: { ...(d.data ?? {}) }, ...extra,
  });

  switch (`${d.kind}:${action}`) {
    // ---- sales
    case 'quote:send': want('quote', 'draft'); await setDoc(org, id, { status: 'sent' }); break;
    case 'quote:accept': want('quote', 'sent', 'draft'); await setDoc(org, id, { status: 'accepted' }); break;
    case 'quote:decline': want('quote', 'sent', 'draft'); await setDoc(org, id, { status: 'declined' }); break;
    case 'quote:to_order': {
      want('quote', 'accepted', 'sent');
      made.push(await copyOf('salesorder', 'confirmed'));
      await setDoc(org, id, { status: 'converted' });
      break;
    }
    case 'salesorder:deliver': {
      want('salesorder', 'confirmed');
      const wh = whOf(d, mainWh);
      for (const l of d.lines ?? []) {
        const item = l.itemId ? await erpDocs().findOne({ org, id: l.itemId }) : null;
        const have = Number((item?.data?.stock as Record<string, number> | undefined)?.[wh] ?? 0);
        if (item && have < l.qty) throw new ErpError(400, `Only ${have} of ${l.name} in stock`);
      }
      const ch = await copyOf('challan', 'delivered', { data: { ...(d.data ?? {}), warehouse: wh } });
      for (const l of d.lines ?? []) if (l.itemId) await moveStock(org, l.itemId, wh, -l.qty, 'Delivered to customer', { id: ch.id, kind: 'challan', no: ch.no }, date);
      made.push(ch);
      await setDoc(org, id, { status: 'delivered' });
      break;
    }
    case 'salesorder:to_invoice': {
      want('salesorder', 'delivered', 'confirmed');
      const cust = d.partyId ? await erpDocs().findOne({ org, id: d.partyId }) : null;
      const days = Number(cust?.data?.creditDays ?? 30);
      made.push(await copyOf('invoice', 'unpaid', { paid: 0, due: addDays(date, days) }));
      await setDoc(org, id, { status: 'invoiced' });
      break;
    }
    case 'invoice:payment': {
      want('invoice', 'unpaid', 'part_paid');
      const open = r2((d.total ?? 0) - (d.paid ?? 0));
      const amount = Math.min(open, Math.max(0, Number(body.amount) || open));
      if (!amount) throw new ErpError(400, 'Enter an amount');
      made.push(await insertDoc(org, { kind: 'receipt', date, status: 'received', partyId: d.partyId, partyName: d.partyName, total: amount, ref, byUserId: by.userId, byName: by.name, data: { mode: String(body.mode ?? 'Bank transfer').slice(0, 40) } }));
      const paid = r2((d.paid ?? 0) + amount);
      await setDoc(org, id, { paid, status: paid >= (d.total ?? 0) ? 'paid' : 'part_paid' });
      break;
    }
    // ---- purchases
    case 'request:approve': want('request', 'pending'); await setDoc(org, id, { status: 'approved', data: { ...(d.data ?? {}), approvedBy: by.name } }); break;
    case 'request:reject': want('request', 'pending'); await setDoc(org, id, { status: 'rejected', data: { ...(d.data ?? {}), approvedBy: by.name } }); break;
    case 'request:to_po': {
      want('request', 'approved');
      const vendorId = String(body.vendorId ?? d.partyId ?? '');
      const vendor = vendorId ? await erpDocs().findOne({ org, id: vendorId, kind: 'vendor' }) : null;
      if (!vendor) throw new ErpError(400, 'Pick a vendor');
      made.push(await copyOf('po', 'approved', { partyId: vendor.id, partyName: vendor.name, byUserId: d.byUserId, byName: d.byName }));
      await setDoc(org, id, { status: 'ordered' });
      break;
    }
    case 'po:approve': want('po', 'awaiting_approval'); await setDoc(org, id, { status: 'approved', data: { ...(d.data ?? {}), approvedBy: by.name } }); break;
    case 'po:reject': want('po', 'awaiting_approval'); await setDoc(org, id, { status: 'rejected', data: { ...(d.data ?? {}), approvedBy: by.name } }); break;
    case 'po:receive': {
      want('po', 'approved');
      const wh = whOf(d, mainWh);
      const rejectPct = Math.max(0, Math.min(100, Number(body.rejectPct) || 0));
      const grn = await copyOf('grn', 'received', { data: { ...(d.data ?? {}), warehouse: wh } });
      let rejected = 0, checked = 0;
      for (const l of d.lines ?? []) {
        const bad = Math.floor(l.qty * rejectPct / 100);
        checked += l.qty; rejected += bad;
        if (l.itemId) await moveStock(org, l.itemId, wh, l.qty - bad, 'Received from vendor', { id: grn.id, kind: 'grn', no: grn.no }, date);
      }
      made.push(grn);
      made.push(await insertDoc(org, { kind: 'qc', date, status: rejected ? 'part_rejected' : 'passed', partyName: d.partyName, ref: { id: grn.id, kind: 'grn', no: grn.no }, byUserId: by.userId, byName: by.name, data: { stage: 'Incoming', checked, rejected, note: rejected ? 'Returned to vendor' : '' } }));
      await setDoc(org, id, { status: 'received' });
      break;
    }
    case 'po:to_bill': {
      want('po', 'received', 'approved');
      const ven = d.partyId ? await erpDocs().findOne({ org, id: d.partyId }) : null;
      made.push(await copyOf('bill', 'unpaid', { paid: 0, due: addDays(date, Number(ven?.data?.creditDays ?? 30)) }));
      await setDoc(org, id, { status: 'billed' });
      break;
    }
    case 'bill:payment': {
      want('bill', 'unpaid', 'part_paid');
      const open = r2((d.total ?? 0) - (d.paid ?? 0));
      const amount = Math.min(open, Math.max(0, Number(body.amount) || open));
      if (!amount) throw new ErpError(400, 'Enter an amount');
      made.push(await insertDoc(org, { kind: 'vendorpayment', date, status: 'paid', partyId: d.partyId, partyName: d.partyName, total: amount, ref, byUserId: by.userId, byName: by.name, data: { mode: String(body.mode ?? 'Bank transfer').slice(0, 40) } }));
      const paid = r2((d.paid ?? 0) + amount);
      await setDoc(org, id, { paid, status: paid >= (d.total ?? 0) ? 'paid' : 'part_paid' });
      break;
    }
    // ---- production
    case 'workorder:start': {
      want('workorder', 'planned');
      const short = await shortages(org, d);
      if (short.length) throw new ErpError(400, `Short of ${short.map((x) => `${x.need - x.have} ${x.name}`).join(', ')}`);
      const bom = await erpDocs().findOne({ org, id: String(d.data?.bomId ?? ''), kind: 'bom' });
      const wh = whOf(d, mainWh);
      const qty = Number(d.data?.qty ?? 0);
      for (const c of (bom?.data?.components as { itemId: string; qty: number }[] | undefined) ?? []) {
        await moveStock(org, c.itemId, wh, -c.qty * qty, 'Issued to production', ref, date);
      }
      await setDoc(org, id, { status: 'in_progress', data: { ...(d.data ?? {}), startedOn: date } });
      break;
    }
    case 'workorder:complete': {
      want('workorder', 'in_progress');
      const qty = Number(d.data?.qty ?? 0);
      const rejected = Math.max(0, Math.min(qty, Math.round(Number(body.rejected) || 0)));
      const wh = whOf(d, mainWh);
      const itemId = String(d.data?.itemId ?? '');
      await moveStock(org, itemId, wh, qty - rejected, 'Made in production', ref, date);
      made.push(await insertDoc(org, { kind: 'qc', date, status: rejected ? 'part_rejected' : 'passed', partyName: String(d.data?.itemName ?? ''), ref, byUserId: by.userId, byName: by.name, data: { stage: 'Final', checked: qty, rejected, note: rejected ? 'Sent for rework' : '' } }));
      await setDoc(org, id, { status: 'done', data: { ...(d.data ?? {}), doneOn: date, good: qty - rejected, rejected } });
      break;
    }
    default:
      throw new ErpError(400, 'That step is not available here');
  }
  return [await getDoc(org, id), ...made];
}

/** What a planned work order still needs: components it would use that the warehouse does not hold enough of. */
export async function shortages(org: string, wo: ErpDoc): Promise<{ itemId: string; name: string; need: number; have: number }[]> {
  const bom = await erpDocs().findOne({ org, id: String(wo.data?.bomId ?? ''), kind: 'bom' });
  if (!bom) return [];
  const s = await settingsOf(org);
  const wh = whOf(wo, String(s.mainWarehouse ?? 'WH-0001'));
  const qty = Number(wo.data?.qty ?? 0);
  const comps = (bom.data?.components as { itemId: string; qty: number }[] | undefined) ?? [];
  const items = await erpDocs().find({ org, kind: 'item', id: { $in: comps.map((c) => c.itemId) } }).toArray();
  return comps.map((c) => {
    const it = items.find((i) => i.id === c.itemId);
    return { itemId: c.itemId, name: it?.name ?? c.itemId, need: c.qty * qty, have: Number((it?.data?.stock as Record<string, number> | undefined)?.[wh] ?? 0) };
  }).filter((x) => x.have < x.need);
}

// ———————————————————————————————————————————— reading the books

const month = (d: string) => d.slice(0, 7);
const open = (d: ErpDoc) => r2((d.total ?? 0) - (d.paid ?? 0));
const stockQty = (i: ErpDoc) => Object.values((i.data?.stock as Record<string, number> | undefined) ?? {}).reduce((a, b) => a + Number(b || 0), 0);

/** The company's payroll cost per month (YYYY-MM → ₹), from its own pay runs. Rejected runs are left out. */
async function payrollByMonth(org: string): Promise<Record<string, { cost: number; net: number; gross: number; status: string; people: number }>> {
  const runs = await payrollRuns().find({ org, status: { $ne: 'rejected' } }, { projection: { period: 1, status: 1, totals: 1, employeeCount: 1 } }).toArray();
  const out: Record<string, { cost: number; net: number; gross: number; status: string; people: number }> = {};
  for (const r of runs) {
    out[r.period] = {
      cost: r2((r.totals?.employerCostPaise ?? 0) / 100),
      net: r2((r.totals?.netPaise ?? 0) / 100),
      gross: r2((r.totals?.grossPaise ?? 0) / 100),
      status: r.status,
      people: r.employeeCount ?? 0,
    };
  }
  return out;
}

/** Approved and paid claims per month of spend (YYYY-MM → ₹), from the company's own claims. */
async function claimsByMonth(org: string): Promise<Record<string, { amount: number; count: number }>> {
  const ids = (await users().find({ org }, { projection: { userId: 1 } }).toArray()).map((u) => u.userId);
  const rows = await reimbursementClaims().find({ userId: { $in: ids }, status: { $in: ['approved', 'paid'] } }, { projection: { expenseDate: 1, amount: 1 } }).toArray();
  const out: Record<string, { amount: number; count: number }> = {};
  for (const c of rows) {
    const m = new Date(c.expenseDate).toISOString().slice(0, 7);
    out[m] = out[m] ?? { amount: 0, count: 0 };
    out[m].amount = r2(out[m].amount + Number(c.amount || 0));
    out[m].count += 1;
  }
  return out;
}

const lastMonths = (n: number, end = month(today())) => {
  const [y, m] = end.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => { const d = new Date(Date.UTC(y, m - 1 - (n - 1 - i), 1)); return d.toISOString().slice(0, 7); });
};

/**
 * Every document but the stock log, for ERP home and the accounts: only the fields they add up, never the
 * lines beyond the first (the lines are most of a document's bytes, and the database tier hands rows back
 * at about 100 KB/s: all of them made ERP home take ten seconds).
 */
async function allDocs(org: string): Promise<ErpDoc[]> {
  return (await erpDocs().find({ org, kind: { $ne: 'stockmove' } }, {
    projection: { _id: 0, lines: { $slice: 1 }, byUserId: 0, ref: 0, createdAt: 0, updatedAt: 0, demoSeed: 0, 'data.note': 0, 'data.operators': 0, 'data.email': 0, 'data.phone': 0, 'data.contact': 0, 'data.gstin': 0 },
  }).toArray()) as ErpDoc[];
}

/** A planned work order's missing parts, from documents already read (no queries). */
function shortagesIn(wo: ErpDoc, byId: Map<string, ErpDoc>, mainWh: string): { itemId: string; name: string; need: number; have: number }[] {
  const bom = byId.get(String(wo.data?.bomId ?? ''));
  if (!bom) return [];
  const wh = whOf(wo, mainWh);
  const qty = Number(wo.data?.qty ?? 0);
  return ((bom.data?.components as { itemId: string; qty: number }[] | undefined) ?? []).map((c) => {
    const it = byId.get(c.itemId);
    return { itemId: c.itemId, name: it?.name ?? c.itemId, need: c.qty * qty, have: Number((it?.data?.stock as Record<string, number> | undefined)?.[wh] ?? 0) };
  }).filter((x) => x.have < x.need);
}

/** ERP home: the tiles, six months of income and spend, and what is waiting. */
export async function summary(org: string) {
  const docs = await allDocs(org);
  const t = today(), thisM = month(t), lastM = lastMonths(2)[0];
  const of = (k: ErpKind) => docs.filter((d) => d.kind === k);
  const invoices = of('invoice'), bills = of('bill'), items = of('item'), expenses = of('expense');
  const pay = await payrollByMonth(org), claims = await claimsByMonth(org);
  const sales = (m: string, upToDay = 31) => r2(invoices.filter((d) => month(d.date) === m && Number(d.date.slice(8, 10)) <= upToDay).reduce((s, d) => s + (d.subtotal ?? 0), 0));
  const openInv = invoices.filter((d) => d.status !== 'paid');
  const openBills = bills.filter((d) => d.status !== 'paid');
  const months = lastMonths(6).map((m) => {
    const materials = bills.filter((d) => month(d.date) === m).reduce((s, d) => s + (d.subtotal ?? 0), 0);
    const other = expenses.filter((d) => month(d.date) === m).reduce((s, d) => s + (d.total ?? 0), 0);
    const spend = materials + other + (pay[m]?.cost ?? 0) + (claims[m]?.amount ?? 0);
    return { month: m, income: sales(m), spend: r2(spend) };
  });
  const low = items.filter((i) => Number(i.data?.reorder ?? 0) > 0 && stockQty(i) < Number(i.data?.reorder));
  const wos = of('workorder');
  const waiting: { kind: ErpKind; id: string; no: string; text: string; tone: 'warn' | 'bad' | 'info' }[] = [];
  of('po').filter((d) => d.status === 'awaiting_approval').forEach((d) => waiting.push({ kind: 'po', id: d.id, no: d.no, text: `${d.no} · ${d.partyName} needs approval`, tone: 'warn' }));
  of('request').filter((d) => d.status === 'pending').forEach((d) => waiting.push({ kind: 'request', id: d.id, no: d.no, text: `${d.no} · ${d.byName ?? 'Someone'} asked for ${d.lines?.[0]?.name ?? 'items'}`, tone: 'warn' }));
  const byId = new Map(docs.map((d) => [d.id, d]));
  const mainWh = String(docs.find((d) => d.kind === 'settings')?.data?.mainWarehouse ?? 'WH-0001');
  for (const w of wos.filter((d) => d.status === 'planned')) if (shortagesIn(w, byId, mainWh).length) waiting.push({ kind: 'workorder', id: w.id, no: w.no, text: `${w.no} · short of parts for ${w.data?.itemName}`, tone: 'bad' });
  openInv.filter((d) => d.due && d.due < t).sort((a, b) => (a.due! < b.due! ? -1 : 1)).slice(0, 4).forEach((d) => waiting.push({ kind: 'invoice', id: d.id, no: d.no, text: `${d.no} · ${d.partyName} overdue ${daysBetween(d.due!, t)} days`, tone: 'bad' }));
  const byCustomer: Record<string, number> = {};
  invoices.filter((d) => d.date >= lastMonths(6)[0]).forEach((d) => { byCustomer[d.partyName ?? '—'] = r2((byCustomer[d.partyName ?? '—'] ?? 0) + (d.subtotal ?? 0)); });
  return {
    today: t,
    salesThisMonth: sales(thisM),
    salesLastMonth: sales(lastM),
    /** Last month up to the same day of the month, so a month in progress is compared fairly. */
    salesLastMonthToDate: sales(lastM, Number(t.slice(8, 10))),
    receivable: r2(openInv.reduce((s, d) => s + open(d), 0)),
    overdue: r2(openInv.filter((d) => d.due && d.due < t).reduce((s, d) => s + open(d), 0)),
    payable: r2(openBills.reduce((s, d) => s + open(d), 0)),
    payableThisWeek: r2(openBills.filter((d) => d.due && d.due <= addDays(t, 7)).reduce((s, d) => s + open(d), 0)),
    stockValue: r2(items.reduce((s, i) => s + stockQty(i) * Number(i.data?.cost ?? 0), 0)),
    lowStock: low.length,
    production: {
      inProgress: wos.filter((d) => d.status === 'in_progress').length,
      planned: wos.filter((d) => d.status === 'planned').length,
      madeThisMonth: wos.filter((d) => d.status === 'done' && month(String(d.data?.doneOn ?? d.date)) === thisM).reduce((s, d) => s + Number(d.data?.good ?? 0), 0),
    },
    months,
    waiting: waiting.slice(0, 10),
    topCustomers: Object.entries(byCustomer).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, amount]) => ({ name, amount })),
  };
}

/** Accounts for one month: profit and loss, GST, journals, and what is owed both ways by age. */
export async function accounts(org: string, m: string) {
  const docs = await allDocs(org);
  const s = await settingsOf(org);
  const home = String(s.state ?? '');
  const inM = (k: ErpKind) => docs.filter((d) => d.kind === k && month(d.date) === m);
  const pay = (await payrollByMonth(org))[m];
  const claims = (await claimsByMonth(org))[m];
  const sales = inM('invoice').reduce((a, d) => a + (d.subtotal ?? 0), 0);
  const materials = inM('bill').reduce((a, d) => a + (d.subtotal ?? 0), 0);
  const byHead: Record<string, number> = {};
  inM('expense').forEach((d) => { const h = String(d.data?.account ?? 'Other expenses'); byHead[h] = r2((byHead[h] ?? 0) + (d.total ?? 0)); });
  const pl: { label: string; amount: number; from?: string }[] = [
    { label: 'Sales', amount: r2(sales), from: `${inM('invoice').length} invoices` },
    { label: 'Raw materials bought', amount: -r2(materials), from: `${inM('bill').length} bills` },
  ];
  const gross = r2(sales - materials);
  const people: typeof pl = [
    { label: 'Salaries and wages', amount: -(pay?.cost ?? 0), from: pay ? `Payroll · ${pay.people} people · ${pay.status.replace(/_/g, ' ')}` : 'No pay run this month' },
    { label: 'Claims and reimbursements', amount: -(claims?.amount ?? 0), from: claims ? `Claims · ${claims.count} approved` : 'No approved claims' },
  ];
  const other = Object.entries(byHead).map(([label, amount]) => ({ label, amount: -amount, from: 'Expenses' }));
  const net = r2(gross + people.reduce((a, x) => a + x.amount, 0) + other.reduce((a, x) => a + x.amount, 0));

  const gstOf = (list: ErpDoc[]) => list.reduce((acc, d) => {
    const party = docs.find((p) => p.id === d.partyId);
    const inter = home && party?.data?.state && party.data.state !== home;
    if (inter) acc.igst += d.tax ?? 0; else { acc.cgst += (d.tax ?? 0) / 2; acc.sgst += (d.tax ?? 0) / 2; }
    acc.taxable += d.subtotal ?? 0;
    return acc;
  }, { taxable: 0, cgst: 0, sgst: 0, igst: 0 });
  const round = (g: { taxable: number; cgst: number; sgst: number; igst: number }) => ({ taxable: r2(g.taxable), cgst: r2(g.cgst), sgst: r2(g.sgst), igst: r2(g.igst), total: r2(g.cgst + g.sgst + g.igst) });
  const output = round(gstOf(inM('invoice')));
  const input = round(gstOf(inM('bill')));

  const journals: { no: string; date: string; memo: string; from: string; lines: { account: string; dr: number; cr: number }[] }[] = [];
  if (pay) journals.push({ no: `JV-PAY-${m}`, date: `${m}-28`, memo: `Salaries for ${m}`, from: 'Payroll', lines: [
    { account: 'Salaries and wages', dr: pay.cost, cr: 0 },
    { account: 'Salaries payable (bank)', dr: 0, cr: pay.net },
    { account: 'PF, ESI, PT and TDS payable', dr: 0, cr: r2(pay.cost - pay.net) },
  ] });
  if (claims) journals.push({ no: `JV-CLM-${m}`, date: `${m}-28`, memo: `Approved claims for ${m}`, from: 'Claims', lines: [
    { account: 'Travel and staff expenses', dr: claims.amount, cr: 0 },
    { account: 'Claims payable to employees', dr: 0, cr: claims.amount },
  ] });
  if (sales) journals.push({ no: `JV-SAL-${m}`, date: `${m}-28`, memo: `Sales invoices for ${m}`, from: 'Sales', lines: [
    { account: 'Trade receivables', dr: r2(sales + output.total), cr: 0 },
    { account: 'Sales', dr: 0, cr: r2(sales) },
    { account: 'GST output', dr: 0, cr: output.total },
  ] });
  if (materials) journals.push({ no: `JV-PUR-${m}`, date: `${m}-28`, memo: `Purchase bills for ${m}`, from: 'Purchases', lines: [
    { account: 'Raw materials', dr: r2(materials), cr: 0 },
    { account: 'GST input credit', dr: input.total, cr: 0 },
    { account: 'Trade payables', dr: 0, cr: r2(materials + input.total) },
  ] });
  inM('journal').forEach((j) => journals.push({ no: j.no, date: j.date, memo: String(j.data?.memo ?? ''), from: 'Manual', lines: (j.data?.lines as { account: string; dr: number; cr: number }[] | undefined) ?? [] }));

  const t = today();
  const ageing = (list: ErpDoc[]) => {
    const b = [{ label: 'Not due', amount: 0 }, { label: '1–30 days', amount: 0 }, { label: '31–60 days', amount: 0 }, { label: '61–90 days', amount: 0 }, { label: 'Over 90 days', amount: 0 }];
    list.filter((d) => d.status !== 'paid').forEach((d) => {
      const late = d.due ? daysBetween(d.due, t) : 0;
      const i = late <= 0 ? 0 : late <= 30 ? 1 : late <= 60 ? 2 : late <= 90 ? 3 : 4;
      b[i].amount = r2(b[i].amount + open(d));
    });
    return b;
  };
  return {
    month: m,
    months: [...new Set([...docs.filter((d) => d.kind === 'invoice').map((d) => month(d.date)), month(t)])].sort().reverse(),
    pl, gross, people, other, net,
    gst: { output, input, payable: r2(output.total - input.total) },
    journals,
    receivables: ageing(docs.filter((d) => d.kind === 'invoice')),
    payables: ageing(docs.filter((d) => d.kind === 'bill')),
  };
}

// ———————————————————————————————————————————— lists, as the pages ask for them

export type ListAsk = { kinds: ErpKind[]; q: string; status: string; itemId: string; limit: number };

/** The documents a list shows, newest first. The stock log is long, so it shows its latest 300 unless asked for more. */
export async function listDocs(org: string, ask: ListAsk): Promise<ErpDoc[]> {
  const filter: Record<string, unknown> = { org, kind: { $in: ask.kinds } };
  if (ask.status) filter.status = { $in: ask.status.split(',').map((s) => s.slice(0, 30)) };
  if (ask.itemId) filter['data.itemId'] = ask.itemId;
  if (ask.q) {
    const re = new RegExp(ask.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ no: re }, { name: re }, { partyName: re }, { byName: re }, { 'lines.name': re }, { 'data.sku': re }];
  }
  const limit = ask.kinds.length === 1 && ask.kinds[0] === 'stockmove' ? Math.min(ask.limit, 300) : ask.limit;
  return (await erpDocs().find(filter, { projection: { _id: 0, createdAt: 0, updatedAt: 0, demoSeed: 0 } }).sort({ date: -1, no: -1 }).limit(limit).toArray()) as ErpDoc[];
}

/** The month the Accounts page opens on: the last one that has closed, so its salaries and claims are in. */
export function lastClosedMonth(): string {
  const d = new Date(`${today().slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
}

/** The company's people, for "raised by" and work order operators. */
export async function erpPeople(org: string) {
  return users().find({ org, status: { $ne: 'exited' }, hiddenFromDirectory: { $ne: true } } as never, { projection: { _id: 0, userId: 1, name: 1, department: 1, designation: 1, employeeId: 1, managerUserId: 1 } }).sort({ name: 1 }).limit(2000).toArray();
}
