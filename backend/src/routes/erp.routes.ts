import { NextFunction, Request, Response, Router } from 'express';
import { users } from '../config/db';
import { cachedLifecycle } from '../services/lifecycle/readCache';
import { warmErp } from '../services/erp-warm';
import { requireAuth } from '../middleware/auth.middleware';
import { requireDashboardAccess, requireDashboardTabs } from '../middleware/admin.middleware';
import {
  accounts, act, addDays, ERP_KINDS, ErpDoc, erpDocs, ErpError, ErpKind, erpOn, erpPeople, getDoc, insertDoc, lastClosedMonth, listDocs, priced, r2, shortages, summary, today,
  type ListAsk,
} from '../services/erp.service';

/**
 * Sowaka ERP (19 Dec 2026, a demo for a manufacturing company): sales, purchases, inventory,
 * manufacturing and accounts beside the HRMS. Only where `companies.features.erp` is true; every
 * other company gets 403 and the dashboard hides the ERP section. Mounted at `/admin/erp`.
 * The documents live in `erp_docs` (services/erp.service.ts).
 *
 * Reads are kept answers, as the rest of the dashboard's slow reads are (lifecycle/readCache.ts over
 * swr-cache): ERP home, a month's accounts, each list and the people are served from memory and brought
 * up to date behind the reader; any write by the company drops them before its response goes out (the
 * same middleware, and the cache bus for the other blue/green process); the background warm-up keeps the
 * pages each page opens on fresh (services/erp-warm.ts). Opening one document reads live.
 */
export const erpRouter = Router();

const fail = (res: Response, status: number, message: string) => res.status(status).json({ success: false, message });

async function requireErp(req: Request, res: Response, next: NextFunction) {
  try {
    if (!(await erpOn(req.auth?.user?.org))) return void fail(res, 403, 'ERP is not switched on for your company');
    next();
  } catch (error) {
    next(error);
  }
}

erpRouter.use(requireAuth, requireDashboardAccess, requireDashboardTabs, requireErp);

// After an ERP change, once its response is out (and the kept answers dropped with it), work the pages out
// again in the background, so the next page HR opens is served warm too.
erpRouter.use((req, res, next) => {
  if (req.method !== 'GET') {
    const org = orgOf(req);
    res.on('finish', () => { if (res.statusCode < 400) void warmErp(org, () => false).catch(() => undefined); });
  }
  next();
});

const orgOf = (req: Request) => String(req.auth?.user?.org ?? '');
const me = (req: Request) => ({ userId: String(req.auth?.user?.userId ?? ''), name: String(req.auth?.user?.name ?? '') });
const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isKind = (v: unknown): v is ErpKind => ERP_KINDS.includes(v as ErpKind);

function handle(res: Response, next: NextFunction, error: unknown) {
  if (error instanceof ErpError) return void fail(res, error.status, error.message);
  next(error);
}

const MASTERS: ErpKind[] = ['customer', 'vendor', 'item', 'warehouse', 'bom'];
/** Documents that can still be edited or removed while in these states. */
const EDITABLE: Record<string, string[]> = {
  quote: ['draft', 'sent'], request: ['pending'], po: ['awaiting_approval'], workorder: ['planned'], expense: ['paid'], journal: ['posted'],
};

/** The fields each master keeps in `data`, cleaned. */
function masterData(kind: ErpKind, raw: Record<string, unknown>, prev: Record<string, unknown> = {}): Record<string, unknown> {
  switch (kind) {
    case 'customer':
    case 'vendor':
      return { gstin: str(raw.gstin, 15).toUpperCase(), state: str(raw.state, 40), city: str(raw.city, 60), phone: str(raw.phone, 20), email: str(raw.email, 80), contact: str(raw.contact, 80), creditDays: Math.max(0, Math.min(180, Math.round(num(raw.creditDays ?? 30)))) };
    case 'item': {
      const type = ['raw', 'finished', 'consumable'].includes(String(raw.type)) ? String(raw.type) : 'raw';
      return { sku: str(raw.sku, 30).toUpperCase(), type, unit: str(raw.unit, 12) || 'pcs', hsn: str(raw.hsn, 10), cost: Math.max(0, num(raw.cost)), price: Math.max(0, num(raw.price)), taxPct: Math.max(0, Math.min(28, num(raw.taxPct))), reorder: Math.max(0, Math.round(num(raw.reorder))), stock: (prev.stock as Record<string, number> | undefined) ?? {} };
    }
    case 'warehouse':
      return { city: str(raw.city, 60), manager: str(raw.manager, 80) };
    case 'bom': {
      const components = (Array.isArray(raw.components) ? raw.components : []).slice(0, 40).map((c) => ({ itemId: str((c as Record<string, unknown>)?.itemId, 40), qty: Math.max(0, num((c as Record<string, unknown>)?.qty)) })).filter((c) => c.itemId && c.qty > 0);
      return { itemId: str(raw.itemId, 40), components, labourHours: Math.max(0, num(raw.labourHours)), labourRate: Math.max(0, num(raw.labourRate)), workCentre: str(raw.workCentre, 60) };
    }
    default:
      return {};
  }
}

// ———————————————————————————————————————————— reads

erpRouter.get('/summary', async (req, res, next) => {
  try {
    const org = orgOf(req);
    res.json({ success: true, data: await cachedLifecycle(org, 'erp-summary', null, () => summary(org)) });
  } catch (error) { handle(res, next, error); }
});

erpRouter.get('/accounts', async (req, res, next) => {
  try {
    const org = orgOf(req);
    const m = typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : lastClosedMonth();
    res.json({ success: true, data: await cachedLifecycle(org, 'erp-accounts', { m }, () => accounts(org, m)) });
  } catch (error) { handle(res, next, error); }
});

/** The company's people, for "raised by" and work order operators. */
erpRouter.get('/people', async (req, res, next) => {
  try {
    const org = orgOf(req);
    res.json({ success: true, data: { people: await cachedLifecycle(org, 'erp-list', { people: true }, () => erpPeople(org)) } });
  } catch (error) { handle(res, next, error); }
});

/** A list as a page asks for it, in one shape, so the page's ask and the warm-up's are the same kept answer. */
export function listAskOf(query: Record<string, unknown>): ListAsk | null {
  const kinds = String(query.kind ?? '').split(',').filter(isKind).sort();
  if (!kinds.length) return null;
  return {
    kinds,
    q: str(query.q, 80),
    status: typeof query.status === 'string' ? query.status.slice(0, 200) : '',
    itemId: typeof query.itemId === 'string' ? query.itemId.slice(0, 40) : '',
    limit: Math.min(2000, Math.max(1, Math.round(num(query.limit) || 500))),
  };
}

erpRouter.get('/docs', async (req, res, next) => {
  try {
    const org = orgOf(req);
    const ask = listAskOf(req.query as Record<string, unknown>);
    if (!ask) return void fail(res, 400, 'Say which kind');
    // A search is typed letter by letter: read live, not kept.
    const docs = ask.q ? await listDocs(org, ask) : await cachedLifecycle(org, 'erp-list', ask, () => listDocs(org, ask));
    res.json({ success: true, data: { docs } });
  } catch (error) { handle(res, next, error); }
});

erpRouter.get('/docs/:id', async (req, res, next) => {
  try {
    const org = orgOf(req);
    const doc = await getDoc(org, String(req.params.id));
    // The chain: what it was made from (and that one's source), and what was made from it.
    const chain: ErpDoc[] = [];
    let up = doc.ref;
    for (let i = 0; up && i < 4; i++) {
      const p = await erpDocs().findOne({ org, id: up.id }, { projection: { _id: 0 } });
      if (!p) break;
      chain.unshift(p as ErpDoc);
      up = p.ref;
    }
    const made = await erpDocs().find({ org, 'ref.id': doc.id, kind: { $ne: 'stockmove' } }, { projection: { _id: 0 } }).sort({ date: 1 }).toArray();
    const extra: Record<string, unknown> = {};
    if (doc.kind === 'workorder' && doc.status === 'planned') extra.shortages = await shortages(org, doc);
    if (doc.kind === 'item') extra.moves = await erpDocs().find({ org, kind: 'stockmove', 'data.itemId': doc.id }, { projection: { _id: 0 } }).sort({ date: -1, createdAt: -1 }).limit(40).toArray();
    if (doc.kind === 'customer' || doc.kind === 'vendor') extra.docs = await erpDocs().find({ org, partyId: doc.id }, { projection: { _id: 0 } }).sort({ date: -1 }).limit(60).toArray();
    res.json({ success: true, data: { doc, chain, made, ...extra } });
  } catch (error) { handle(res, next, error); }
});

// ———————————————————————————————————————————— changes

async function buildDoc(org: string, kind: ErpKind, b: Record<string, unknown>, by: { userId: string; name: string }, prev?: ErpDoc): Promise<Partial<ErpDoc>> {
  if (kind === 'settings' || kind === 'stockmove' || kind === 'qc' || kind === 'challan' || kind === 'grn' || kind === 'receipt' || kind === 'vendorpayment') {
    throw new ErpError(400, 'These are made by the steps on other documents');
  }
  const date = isDay(b.date) ? b.date : prev?.date ?? today();
  if (MASTERS.includes(kind)) {
    const name = str(b.name, 120);
    if (!name) throw new ErpError(400, 'Give it a name');
    return { name, date, status: 'active', data: masterData(kind, (b.data ?? {}) as Record<string, unknown>, prev?.data) };
  }
  const party = typeof b.partyId === 'string' && b.partyId ? await erpDocs().findOne({ org, id: b.partyId }) : null;
  const byUser = typeof b.byUserId === 'string' && b.byUserId ? await users().findOne({ org, userId: b.byUserId }, { projection: { userId: 1, name: 1 } }) : null;
  const raisedBy = byUser ? { byUserId: byUser.userId, byName: byUser.name } : prev ? {} : { byUserId: by.userId, byName: by.name };
  const data = (b.data ?? {}) as Record<string, unknown>;
  switch (kind) {
    case 'quote':
    case 'salesorder':
    case 'invoice': {
      if (party?.kind !== 'customer') throw new ErpError(400, 'Pick a customer');
      const p = priced(b.lines);
      if (!p.lines?.length) throw new ErpError(400, 'Add at least one line');
      const base = { date, partyId: party.id, partyName: party.name, ...p, ...raisedBy, data: { warehouse: str(data.warehouse, 40) || undefined, note: str(data.note, 400) } };
      if (kind === 'quote') return { ...base, status: prev?.status ?? 'draft', data: { ...base.data, validTill: isDay(data.validTill) ? data.validTill : addDays(date, 15) } };
      if (kind === 'salesorder') return { ...base, status: 'confirmed' };
      return { ...base, status: 'unpaid', paid: 0, due: addDays(date, Number(party.data?.creditDays ?? 30)) };
    }
    case 'request': {
      const p = priced(b.lines);
      if (!p.lines?.length) throw new ErpError(400, 'Add at least one line');
      return { date, ...p, ...raisedBy, partyId: party?.kind === 'vendor' ? party.id : undefined, partyName: party?.kind === 'vendor' ? party.name : undefined, status: prev?.status ?? 'pending', data: { reason: str(data.reason, 400), neededBy: isDay(data.neededBy) ? data.neededBy : undefined } };
    }
    case 'po':
    case 'bill': {
      if (party?.kind !== 'vendor') throw new ErpError(400, 'Pick a vendor');
      const p = priced(b.lines);
      if (!p.lines?.length) throw new ErpError(400, 'Add at least one line');
      const base = { date, partyId: party.id, partyName: party.name, ...p, ...raisedBy, data: { warehouse: str(data.warehouse, 40) || undefined, expected: isDay(data.expected) ? data.expected : undefined, note: str(data.note, 400) } };
      if (kind === 'bill') return { ...base, status: 'unpaid', paid: 0, due: addDays(date, Number(party.data?.creditDays ?? 30)) };
      const settings = await erpDocs().findOne({ org, kind: 'settings' });
      const limit = Number(settings?.data?.poApprovalAbove ?? 0);
      return { ...base, status: limit > 0 && (p.total ?? 0) <= limit ? 'approved' : 'awaiting_approval' };
    }
    case 'workorder': {
      const bom = await erpDocs().findOne({ org, id: str(data.bomId, 40), kind: 'bom' });
      if (!bom) throw new ErpError(400, 'Pick what to make');
      const item = await erpDocs().findOne({ org, id: String(bom.data?.itemId ?? ''), kind: 'item' });
      const qty = Math.max(1, Math.round(num(data.qty)));
      const operators = (Array.isArray(data.operators) ? data.operators : []).filter((x) => typeof x === 'string').slice(0, 30) as string[];
      return { date, status: 'planned', ...raisedBy, data: { bomId: bom.id, itemId: item?.id, itemName: item?.name ?? bom.name, qty, warehouse: str(data.warehouse, 40) || undefined, due: isDay(data.due) ? data.due : addDays(date, 7), operators, salesOrder: str(data.salesOrder, 30) } };
    }
    case 'expense': {
      const amount = r2(Math.max(0, num(b.total)));
      if (!amount) throw new ErpError(400, 'Enter the amount');
      return { date, status: 'paid', total: amount, partyId: party?.id, partyName: party?.name ?? str(b.partyName, 120), ...raisedBy, data: { account: str(data.account, 60) || 'Other expenses', note: str(data.note, 400), mode: str(data.mode, 40) || 'Bank transfer' } };
    }
    case 'journal': {
      const lines = (Array.isArray(data.lines) ? data.lines : []).slice(0, 20).map((l) => ({ account: str((l as Record<string, unknown>)?.account, 80), dr: r2(Math.max(0, num((l as Record<string, unknown>)?.dr))), cr: r2(Math.max(0, num((l as Record<string, unknown>)?.cr))) })).filter((l) => l.account && (l.dr || l.cr));
      const dr = r2(lines.reduce((s, l) => s + l.dr, 0)), cr = r2(lines.reduce((s, l) => s + l.cr, 0));
      if (lines.length < 2 || dr !== cr) throw new ErpError(400, 'Debits and credits need to match');
      return { date, status: 'posted', total: dr, ...raisedBy, data: { memo: str(data.memo, 200), lines } };
    }
    default:
      throw new ErpError(400, 'Unknown kind');
  }
}

erpRouter.post('/docs', async (req, res, next) => {
  try {
    const org = orgOf(req), b = (req.body ?? {}) as Record<string, unknown>;
    if (!isKind(b.kind)) return void fail(res, 400, 'Unknown kind');
    const fields = await buildDoc(org, b.kind, b, me(req));
    const no = b.kind === 'item' ? String((fields.data as Record<string, unknown>)?.sku ?? '') : undefined;
    const row = await insertDoc(org, { ...(fields as ErpDoc), kind: b.kind, no });
    res.status(201).json({ success: true, data: { doc: row } });
  } catch (error) { handle(res, next, error); }
});

erpRouter.put('/docs/:id', async (req, res, next) => {
  try {
    const org = orgOf(req);
    const prev = await getDoc(org, String(req.params.id));
    if (!MASTERS.includes(prev.kind) && !(EDITABLE[prev.kind] ?? []).includes(prev.status)) return void fail(res, 400, 'This can no longer be edited');
    const fields = await buildDoc(org, prev.kind, (req.body ?? {}) as Record<string, unknown>, me(req), prev);
    if (prev.kind === 'item') fields.no = String((fields.data as Record<string, unknown>)?.sku ?? prev.no);
    await erpDocs().updateOne({ org, id: prev.id }, { $set: { ...fields, updatedAt: new Date() } });
    res.json({ success: true, data: { doc: await getDoc(org, prev.id) } });
  } catch (error) { handle(res, next, error); }
});

erpRouter.delete('/docs/:id', async (req, res, next) => {
  try {
    const org = orgOf(req);
    const prev = await getDoc(org, String(req.params.id));
    if (MASTERS.includes(prev.kind)) {
      const used = await erpDocs().countDocuments({ org, $or: [{ partyId: prev.id }, { 'lines.itemId': prev.id }, { 'data.itemId': prev.id }, { 'data.bomId': prev.id }, { 'data.components.itemId': prev.id }] });
      if (used) return void fail(res, 400, `Used on ${used} documents, so it stays`);
    } else if (!(EDITABLE[prev.kind] ?? []).includes(prev.status)) return void fail(res, 400, 'This can no longer be removed');
    await erpDocs().deleteOne({ org, id: prev.id });
    res.json({ success: true, data: { removed: prev.id } });
  } catch (error) { handle(res, next, error); }
});

erpRouter.post('/docs/:id/action', async (req, res, next) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const docs = await act(orgOf(req), String(req.params.id), str(b.action, 30), b, me(req));
    res.json({ success: true, data: { doc: docs[0], made: docs.slice(1) } });
  } catch (error) { handle(res, next, error); }
});
