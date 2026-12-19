// Sowaka ERP's shared parts: money and date formats, status pills, the list table, the drawer that
// shows one document with its next steps, and the form that makes a new one. Every ERP page is built
// from these and the dashboard's own kit (ui.tsx, ds.ts), so the section looks like the rest of Sowaka.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useStore } from '../../store';
import type { Pill as PillT } from '../../theme';
import { Card, EmptyRow, ListPending, Pill, SearchInput, StatusTabs } from '../../ui';
import type { LoadState } from '../../ui';
import { btn, btnClass, cellName, cellSub, fieldLabel, inp, textareaStyle, TH, toolbar, TR } from '../../ds';
import { CloseButton, DrawerShell, InfoGrid } from '../../drawers/shell';
import {
  erpAction, erpCreate, erpDelete, erpGet, erpList, erpPeople, erpUpdate,
  type ErpDetail, type ErpDoc, type ErpKind, type ErpLine, type ErpPerson,
} from '../../../services/erp';

// ———————————————————————————————————————————— formats

export const inr = (n: number | undefined) => `₹${Math.round(n ?? 0).toLocaleString('en-IN')}`;
/** ₹48.6 L, ₹1.2 Cr: for tiles. */
export function inrShort(n: number): string {
  const a = Math.abs(n), s = n < 0 ? '−' : '';
  if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(1)} L`;
  return `${s}₹${Math.round(a).toLocaleString('en-IN')}`;
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const day = (d?: string) => (d ? `${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]}` : '—');
export const dayYear = (d?: string) => (d ? `${day(d)} ${d.slice(0, 4)}` : '—');
export const monthName = (m: string) => `${MON[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
export const todayIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
export const openAmount = (d: ErpDoc) => Math.max(0, (d.total ?? 0) - (d.paid ?? 0));

// ———————————————————————————————————————————— words and pills

export const KIND_LABEL: Record<ErpKind, string> = {
  settings: 'Settings', customer: 'Customer', vendor: 'Vendor', item: 'Item', warehouse: 'Warehouse', bom: 'Bill of materials',
  quote: 'Quote', salesorder: 'Sales order', challan: 'Delivery challan', invoice: 'Invoice', receipt: 'Payment received',
  request: 'Purchase request', po: 'Purchase order', grn: 'Goods received', bill: 'Bill', vendorpayment: 'Payment made',
  workorder: 'Work order', qc: 'Quality check', expense: 'Expense', journal: 'Journal', stockmove: 'Stock move',
};

const T = {
  ok: { bg: 'var(--p-green)', fg: 'var(--on-accent)' },
  warn: { bg: 'var(--p-yellow)', fg: 'var(--p-yellow-ink)' },
  bad: { bg: 'var(--p-red)', fg: 'var(--on-accent)' },
  info: { bg: 'var(--p-blue)', fg: 'var(--on-accent)' },
  mute: { bg: 'var(--mute-bg)', fg: 'var(--ink-2)' },
} satisfies Record<string, PillT>;

const STATUS: Record<string, [string, PillT]> = {
  draft: ['Draft', T.mute], sent: ['Sent', T.info], accepted: ['Accepted', T.ok], declined: ['Declined', T.bad], converted: ['Ordered', T.mute],
  confirmed: ['Confirmed', T.info], delivered: ['Delivered', T.ok], invoiced: ['Invoiced', T.mute],
  unpaid: ['Unpaid', T.warn], part_paid: ['Part paid', T.warn], paid: ['Paid', T.ok], overdue: ['Overdue', T.bad], received: ['Received', T.ok],
  pending: ['Waiting', T.warn], approved: ['Approved', T.info], rejected: ['Rejected', T.bad], ordered: ['Ordered', T.mute],
  awaiting_approval: ['Needs approval', T.warn], billed: ['Billed', T.mute],
  planned: ['Planned', T.mute], in_progress: ['In production', T.info], done: ['Done', T.ok],
  passed: ['Passed', T.ok], part_rejected: ['Some rejected', T.warn], posted: ['Posted', T.mute], active: ['Active', T.mute],
  in: ['In', T.ok], out: ['Out', T.mute],
};

/** The status as people say it: an unpaid invoice or bill past its due date is overdue. */
export function statusOf(d: ErpDoc): string {
  if ((d.kind === 'invoice' || d.kind === 'bill') && d.status !== 'paid' && d.due && d.due < todayIst()) return 'overdue';
  return d.status;
}
export function StatusPill({ doc, status }: { doc?: ErpDoc; status?: string }) {
  const s = status ?? (doc ? statusOf(doc) : '');
  const [label, tone] = STATUS[s] ?? [s.replace(/_/g, ' '), T.mute];
  return <Pill label={label} tone={tone} />;
}
export const toneOf = (t: 'ok' | 'warn' | 'bad' | 'info' | 'mute') => T[t];

// ———————————————————————————————————————————— data hooks

export function useErpList(kind: ErpKind | ErpKind[], q = '', bump = 0) {
  const [state, setState] = useState<LoadState>('loading');
  const [docs, setDocs] = useState<ErpDoc[]>([]);
  const key = Array.isArray(kind) ? kind.join(',') : kind;
  const load = useCallback(() => {
    setState((s) => (s === 'ready' ? s : 'loading'));
    erpList(key.split(',') as ErpKind[], { q: q || undefined, limit: 1000 })
      .then((d) => { setDocs(d); setState('ready'); })
      .catch(() => setState('error'));
  }, [key, q]);
  useEffect(() => { load(); }, [load, bump]);
  return { state, docs, reload: load };
}

let peopleKept: Promise<ErpPerson[]> | null = null;
export function usePeople(): ErpPerson[] {
  const [people, setPeople] = useState<ErpPerson[]>([]);
  useEffect(() => {
    peopleKept = peopleKept ?? erpPeople().catch(() => { peopleKept = null; return []; });
    void peopleKept.then(setPeople);
  }, []);
  return people;
}

// ———————————————————————————————————————————— list table

export type Col = { label: string; w: string; align?: 'right'; render: (d: ErpDoc) => ReactNode };

export function DocTable({ cols, docs, state, onOpen, onRetry, empty }: { cols: Col[]; docs: ErpDoc[]; state: LoadState; onOpen: (d: ErpDoc) => void; onRetry?: () => void; empty: string }) {
  const grid = cols.map((c) => c.w).join(' ');
  return (
    <Card padded>
      <div style={{ overflowX: 'auto' }}>
        <div style={{ minWidth: 760 }}>
          <div style={TH(grid)}>{cols.map((c) => <div key={c.label} style={{ textAlign: c.align }}>{c.label}</div>)}</div>
          {state !== 'ready' ? <ListPending state={state} onRetry={onRetry} cols={cols.length} avatar={false} rows={6} rowHeight={48} /> : docs.length === 0 ? <EmptyRow text={empty} /> : docs.map((d, i) => (
            <div key={d.id} role="button" tabIndex={0} onClick={() => onOpen(d)} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(d); }} className="ds-row" style={{ ...TR(grid, i === docs.length - 1), cursor: 'pointer' }}>
              {cols.map((c) => <div key={c.label} style={{ textAlign: c.align, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: c.align ? 'nowrap' : undefined, fontVariantNumeric: c.align ? 'tabular-nums' : undefined }}>{c.render(d)}</div>)}
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}

export const Two = ({ a, b }: { a: ReactNode; b?: ReactNode }) => (
  <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
    <span style={{ ...cellName, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a}</span>
    {b != null && b !== '' && <span style={{ ...cellSub, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b}</span>}
  </div>
);

/** Tabs across the top, a search box and a count: the frame each ERP page's list sits in. */
export function ListFrame<K extends string>({ tabs, tab, onTab, labels, q, onQ, count, children }: { tabs: K[]; tab: K; onTab: (k: K) => void; labels: Record<K, string>; q: string; onQ: (q: string) => void; count: number; children: ReactNode }) {
  return (
    <>
      <div style={toolbar}>
        <StatusTabs options={tabs} active={tab} onSelect={onTab} labels={labels} />
        <div style={{ flex: 1 }} />
        <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>{count} shown</span>
        <SearchInput value={q} onChange={onQ} placeholder="Search number, name or item" />
      </div>
      {children}
    </>
  );
}

// ———————————————————————————————————————————— one document

type Step = { action: string; label: string; kind?: 'primary' | 'secondary' | 'danger'; ask?: 'amount' | 'rejectPct' | 'rejected' | 'vendor' };

function stepsFor(d: ErpDoc): Step[] {
  switch (`${d.kind}:${d.status}`) {
    case 'quote:draft': return [{ action: 'send', label: 'Mark sent', kind: 'primary' }, { action: 'accept', label: 'Customer accepted' }, { action: 'decline', label: 'Declined', kind: 'danger' }];
    case 'quote:sent': return [{ action: 'to_order', label: 'Make sales order', kind: 'primary' }, { action: 'accept', label: 'Customer accepted' }, { action: 'decline', label: 'Declined', kind: 'danger' }];
    case 'quote:accepted': return [{ action: 'to_order', label: 'Make sales order', kind: 'primary' }];
    case 'salesorder:confirmed': return [{ action: 'deliver', label: 'Deliver from stock', kind: 'primary' }, { action: 'to_invoice', label: 'Invoice now' }];
    case 'salesorder:delivered': return [{ action: 'to_invoice', label: 'Make invoice', kind: 'primary' }];
    case 'invoice:unpaid': case 'invoice:part_paid': return [{ action: 'payment', label: 'Record payment', kind: 'primary', ask: 'amount' }];
    case 'request:pending': return [{ action: 'approve', label: 'Approve', kind: 'primary' }, { action: 'reject', label: 'Reject', kind: 'danger' }];
    case 'request:approved': return [{ action: 'to_po', label: 'Make purchase order', kind: 'primary', ask: 'vendor' }];
    case 'po:awaiting_approval': return [{ action: 'approve', label: 'Approve', kind: 'primary' }, { action: 'reject', label: 'Reject', kind: 'danger' }];
    case 'po:approved': return [{ action: 'receive', label: 'Receive goods', kind: 'primary', ask: 'rejectPct' }];
    case 'po:received': return [{ action: 'to_bill', label: 'Make bill', kind: 'primary' }];
    case 'bill:unpaid': case 'bill:part_paid': return [{ action: 'payment', label: 'Record payment', kind: 'primary', ask: 'amount' }];
    case 'workorder:planned': return [{ action: 'start', label: 'Start production', kind: 'primary' }];
    case 'workorder:in_progress': return [{ action: 'complete', label: 'Finish and check', kind: 'primary', ask: 'rejected' }];
    default: return [];
  }
}

const REMOVABLE: Record<string, string[]> = { quote: ['draft', 'sent'], request: ['pending'], po: ['awaiting_approval'], workorder: ['planned'], expense: ['paid'], journal: ['posted'] };
const MASTER: ErpKind[] = ['customer', 'vendor', 'item', 'warehouse', 'bom'];
const stockTotal = (d: ErpDoc) => Object.values((d.data?.stock ?? {}) as Record<string, number>).reduce((a, b) => a + Number(b || 0), 0);

function Lines({ lines, d }: { lines: ErpLine[]; d: ErpDoc }) {
  const grid = 'minmax(0,1fr) 64px 96px 110px';
  return (
    <div style={{ marginBottom: 20 }}>
      <div style={TH(grid)}><div>Item</div><div style={{ textAlign: 'right' }}>Qty</div><div style={{ textAlign: 'right' }}>Rate</div><div style={{ textAlign: 'right' }}>Amount</div></div>
      {lines.map((l, i) => (
        <div key={i} style={TR(grid, false)}>
          <div style={{ minWidth: 0 }}><div style={{ fontWeight: 500, overflowWrap: 'anywhere' }}>{l.name}</div>{l.taxPct ? <div style={cellSub}>GST {l.taxPct}%</div> : null}</div>
          <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{l.qty}{l.unit ? ` ${l.unit}` : ''}</div>
          <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{inr(l.rate)}</div>
          <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{inr(l.amount)}</div>
        </div>
      ))}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '4px 24px', padding: '10px 12px 0', fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
        <span style={{ color: 'var(--ink-3)' }}>Taxable</span><span style={{ textAlign: 'right' }}>{inr(d.subtotal)}</span>
        <span style={{ color: 'var(--ink-3)' }}>GST</span><span style={{ textAlign: 'right' }}>{inr(d.tax)}</span>
        <span style={{ fontWeight: 600 }}>Total</span><span style={{ textAlign: 'right', fontWeight: 600 }}>{inr(d.total)}</span>
        {d.paid != null && (d.kind === 'invoice' || d.kind === 'bill') && <><span style={{ color: 'var(--ink-3)' }}>{d.kind === 'invoice' ? 'Received' : 'Paid'}</span><span style={{ textAlign: 'right' }}>{inr(d.paid)}</span></>}
      </div>
    </div>
  );
}

const sectionTitle: CSSProperties = { fontSize: 13, fontWeight: 600, margin: '4px 0 10px', color: 'var(--ink)' };

/** The trail a document sits on: what it was made from, it, and what was made from it. */
function Trail({ chain, doc, made, onOpen }: { chain: ErpDoc[]; doc: ErpDoc; made: ErpDoc[]; onOpen: (id: string) => void }) {
  if (!chain.length && !made.length) return null;
  const chip = (d: ErpDoc, me: boolean) => (
    <button key={d.id} type="button" onClick={() => !me && onOpen(d.id)} disabled={me}
      style={{ border: '1px solid var(--line-2)', background: me ? 'var(--sel)' : 'var(--surface)', color: me ? 'var(--on-sel)' : 'var(--ink)', borderRadius: 999, padding: '4px 12px', fontSize: 12.5, cursor: me ? 'default' : 'pointer', font: 'inherit', whiteSpace: 'nowrap' }}>
      {KIND_LABEL[d.kind]} {d.no}
    </button>
  );
  return (
    <div style={{ marginBottom: 20 }}>
      <div style={sectionTitle}>Trail</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        {[...chain, doc].map((d, i) => <span key={d.id} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>{i > 0 && <span style={{ color: 'var(--ink-3)' }}>→</span>}{chip(d, d.id === doc.id)}</span>)}
        {made.map((d) => <span key={d.id} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><span style={{ color: 'var(--ink-3)' }}>→</span>{chip(d, false)}</span>)}
      </div>
    </div>
  );
}

export function DocDrawer({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { flash } = useStore();
  const people = usePeople();
  const [openId, setOpenId] = useState(id);
  const [detail, setDetail] = useState<ErpDetail | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<Step | null>(null);
  const [answer, setAnswer] = useState('');
  const [vendors, setVendors] = useState<ErpDoc[]>([]);
  const [editing, setEditing] = useState(false);
  useEffect(() => setOpenId(id), [id]);
  const load = useCallback(() => { setErr(''); erpGet(openId).then(setDetail).catch((e: Error) => setErr(e.message)); }, [openId]);
  useEffect(() => { setDetail(null); setAsking(null); load(); }, [load]);
  const d = detail?.doc;
  const nameOf = (uid?: string) => people.find((p) => p.userId === uid)?.name;

  const run = async (s: Step, extra: Record<string, unknown> = {}) => {
    setBusy(true);
    try {
      const r = await erpAction(openId, s.action, extra);
      flash(r.made.length ? `${KIND_LABEL[r.made[0].kind]} ${r.made[0].no} made` : `${KIND_LABEL[r.doc.kind]} ${r.doc.no}: ${(STATUS[r.doc.status]?.[0] ?? r.doc.status).toLowerCase()}`);
      setAsking(null); setAnswer('');
      load(); onChanged();
    } catch (e) {
      flash(e instanceof Error ? e.message : 'That did not work', 'error');
    } finally { setBusy(false); }
  };
  const begin = (s: Step) => {
    if (!s.ask) return void run(s);
    setAsking(s);
    if (s.ask === 'amount' && d) setAnswer(String(Math.round(openAmount(d))));
    else if (s.ask === 'vendor') { setAnswer(d?.partyId ?? ''); void erpList('vendor').then(setVendors); }
    else setAnswer('0');
  };
  const remove = async () => {
    if (!d) return;
    setBusy(true);
    try { await erpDelete(d.id); flash(`${KIND_LABEL[d.kind]} ${d.no || d.name} removed`); onChanged(); onClose(); } catch (e) { flash(e instanceof Error ? e.message : 'Not removed', 'error'); } finally { setBusy(false); }
  };

  if (editing && d) return <DocForm kind={d.kind} initial={d} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load(); onChanged(); }} />;

  const cells: { label: string; value: ReactNode; wide?: boolean }[] = [];
  if (d) {
    const x = d.data ?? {};
    if (d.partyName) cells.push({ label: d.kind === 'invoice' || d.kind === 'quote' || d.kind === 'salesorder' || d.kind === 'challan' || d.kind === 'receipt' ? 'Customer' : 'Vendor', value: d.partyName });
    if (!MASTER.includes(d.kind)) cells.push({ label: 'Date', value: dayYear(d.date) });
    if (d.due) cells.push({ label: 'Due', value: dayYear(d.due) });
    if (d.byName) cells.push({ label: d.kind === 'request' || d.kind === 'po' ? 'Raised by' : 'By', value: d.byName });
    if (x.approvedBy) cells.push({ label: 'Decided by', value: x.approvedBy });
    if (x.warehouse) cells.push({ label: 'Warehouse', value: x.warehouse });
    if (x.reason) cells.push({ label: 'Why', value: x.reason, wide: true });
    if (x.mode) cells.push({ label: 'Paid by', value: x.mode });
    if (d.kind === 'receipt' || d.kind === 'vendorpayment' || d.kind === 'expense') cells.push({ label: 'Amount', value: inr(d.total) });
    if (d.kind === 'expense') cells.push({ label: 'Account', value: x.account });
    if (d.kind === 'workorder') {
      cells.push({ label: 'Product', value: x.itemName }, { label: 'Quantity', value: x.qty }, { label: 'Due', value: dayYear(x.due) });
      if (x.startedOn) cells.push({ label: 'Started', value: dayYear(x.startedOn) });
      if (x.doneOn) cells.push({ label: 'Finished', value: `${dayYear(x.doneOn)} · ${x.good} good, ${x.rejected} rejected` });
      cells.push({ label: 'Operators', value: (x.operators as string[] | undefined)?.map((u) => nameOf(u) ?? '—').join(', ') || '—', wide: true });
    }
    if (d.kind === 'qc') cells.push({ label: 'Stage', value: x.stage }, { label: 'Checked', value: x.checked }, { label: 'Rejected', value: x.rejected }, { label: 'Inspector', value: d.byName ?? '—' });
    if (d.kind === 'customer' || d.kind === 'vendor') cells.push({ label: 'GSTIN', value: x.gstin || '—' }, { label: 'State', value: x.state || '—' }, { label: 'City', value: x.city || '—' }, { label: 'Contact', value: [x.contact, x.phone].filter(Boolean).join(' · ') || '—' }, { label: 'Credit', value: `${x.creditDays ?? 30} days` });
    if (d.kind === 'item') cells.push({ label: 'SKU', value: x.sku }, { label: 'Type', value: x.type === 'finished' ? 'Finished good' : x.type === 'consumable' ? 'Consumable' : 'Raw material' }, { label: 'HSN', value: x.hsn || '—' }, { label: 'GST', value: `${x.taxPct ?? 0}%` }, { label: 'Cost', value: inr(x.cost) }, { label: 'Selling price', value: x.price ? inr(x.price) : '—' }, { label: 'Reorder at', value: `${x.reorder ?? 0} ${x.unit ?? ''}` }, { label: 'In stock', value: Object.entries((x.stock ?? {}) as Record<string, number>).map(([w, q]) => `${w}: ${q}`).join(' · ') || '0', wide: true });
    if (d.kind === 'bom') cells.push({ label: 'Work centre', value: x.workCentre || '—' }, { label: 'Labour', value: `${x.labourHours ?? 0} h a unit at ${inr(x.labourRate)}/h` });
    if (d.kind === 'stockmove') cells.push({ label: 'Item', value: d.name }, { label: 'Change', value: x.qty }, { label: 'Warehouse', value: x.wh }, { label: 'Why', value: x.reason });
    if (x.note) cells.push({ label: 'Note', value: x.note, wide: true });
  }
  const steps = d ? stepsFor(d) : [];
  const removable = d && (MASTER.includes(d.kind) || (REMOVABLE[d.kind] ?? []).includes(d.status));

  return (
    <DrawerShell width={560} onClose={onClose} onEscape={onClose} label={d ? `${KIND_LABEL[d.kind]} ${d.no}` : 'Document'} resetKey={openId}>
      <div style={{ padding: '22px 24px 8px', display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{d ? KIND_LABEL[d.kind] : ' '}</div>
          <div style={{ fontSize: 22, fontWeight: 600, letterSpacing: '-.01em', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            {d ? (MASTER.includes(d.kind) ? d.name : d.no) : '…'}{d && !MASTER.includes(d.kind) && <StatusPill doc={d} />}
          </div>
        </div>
        <CloseButton onClose={onClose} />
      </div>
      <div style={{ padding: '8px 24px 24px', flex: 1 }}>
        {err && <div style={{ color: 'var(--bad)', fontSize: 13 }}>{err}</div>}
        {d && detail && (
          <>
            {cells.length > 0 && <InfoGrid cells={cells} />}
            {d.lines && d.lines.length > 0 && <Lines lines={d.lines} d={d} />}
            {d.kind === 'bom' && <BomParts bom={d} />}
            {detail.shortages && detail.shortages.length > 0 && (
              <div style={{ background: 'var(--bad-bg)', color: 'var(--bad)', borderRadius: 14, padding: '12px 14px', fontSize: 13, marginBottom: 20 }}>
                Short of {detail.shortages.map((s) => `${s.need - s.have} × ${s.name}`).join(', ')}. Raise a purchase request before starting.
              </div>
            )}
            <Trail chain={detail.chain} doc={d} made={detail.made} onOpen={setOpenId} />
            {detail.moves && detail.moves.length > 0 && (
              <div style={{ marginBottom: 20 }}>
                <div style={sectionTitle}>Stock moves</div>
                {detail.moves.map((m, i) => (
                  <div key={m.id} style={TR('70px minmax(0,1fr) 70px 70px', i === detail.moves!.length - 1)}>
                    <span style={{ color: 'var(--ink-3)' }}>{day(m.date)}</span><Two a={m.data?.reason} b={m.ref?.no} /><span>{m.data?.wh}</span>
                    <span style={{ textAlign: 'right', color: m.data?.qty > 0 ? 'var(--ok)' : 'var(--ink-2)', fontVariantNumeric: 'tabular-nums' }}>{m.data?.qty > 0 ? '+' : ''}{m.data?.qty}</span>
                  </div>
                ))}
              </div>
            )}
            {detail.docs && detail.docs.length > 0 && (
              <div style={{ marginBottom: 20 }}>
                <div style={sectionTitle}>Documents</div>
                {detail.docs.slice(0, 20).map((x, i) => (
                  <div key={x.id} role="button" tabIndex={0} onClick={() => setOpenId(x.id)} className="ds-row" style={{ ...TR('70px minmax(0,1fr) 110px 110px', i === Math.min(19, detail.docs!.length - 1)), cursor: 'pointer' }}>
                    <span style={{ color: 'var(--ink-3)' }}>{day(x.date)}</span><Two a={`${KIND_LABEL[x.kind]} ${x.no}`} />
                    <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{inr(x.total)}</span><span style={{ textAlign: 'right' }}><StatusPill doc={x} /></span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      {d && (steps.length > 0 || removable) && (
        <div style={{ position: 'sticky', bottom: 0, background: 'var(--surface)', borderTop: '1px solid var(--line)', padding: '14px 24px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {asking && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <label style={{ ...fieldLabel, flex: 1, minWidth: 180 }}>
                {asking.ask === 'amount' ? 'Amount (₹)' : asking.ask === 'rejectPct' ? 'Rejected at inspection (%)' : asking.ask === 'rejected' ? 'Units rejected at the final check' : 'Vendor'}
                {asking.ask === 'vendor' ? (
                  <select className="ds-inp" style={inp} value={answer} onChange={(e) => setAnswer(e.target.value)}>
                    <option value="">Pick a vendor</option>
                    {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                  </select>
                ) : <input className="ds-inp" style={inp} inputMode="decimal" value={answer} onChange={(e) => setAnswer(e.target.value)} />}
              </label>
              <button type="button" className={btnClass('primary')} style={btn('primary')} disabled={busy} onClick={() => run(asking, asking.ask === 'amount' ? { amount: Number(answer) } : asking.ask === 'rejectPct' ? { rejectPct: Number(answer) } : asking.ask === 'rejected' ? { rejected: Number(answer) } : { vendorId: answer })}>Confirm</button>
              <button type="button" className={btnClass('ghost')} style={btn('ghost')} onClick={() => setAsking(null)}>Cancel</button>
            </div>
          )}
          {!asking && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {steps.map((s) => <button key={s.action} type="button" disabled={busy} className={btnClass(s.kind ?? 'secondary')} style={btn(s.kind ?? 'secondary')} onClick={() => begin(s)}>{s.label}</button>)}
              <div style={{ flex: 1 }} />
              {MASTER.includes(d.kind) && d.kind !== 'bom' && <button type="button" className={btnClass('secondary')} style={btn('secondary')} onClick={() => setEditing(true)}>Edit</button>}
              {removable && <button type="button" disabled={busy} className={btnClass('ghost')} style={btn('ghost')} onClick={remove}>Remove</button>}
            </div>
          )}
        </div>
      )}
    </DrawerShell>
  );
}

function BomParts({ bom }: { bom: ErpDoc }) {
  const { docs } = useErpList('item');
  const comps = (bom.data?.components ?? []) as { itemId: string; qty: number }[];
  const grid = 'minmax(0,1fr) 80px 90px 100px';
  let cost = 0;
  return (
    <div style={{ marginBottom: 20 }}>
      <div style={sectionTitle}>Parts for one unit</div>
      <div style={TH(grid)}><div>Part</div><div style={{ textAlign: 'right' }}>Qty</div><div style={{ textAlign: 'right' }}>In stock</div><div style={{ textAlign: 'right' }}>Cost</div></div>
      {comps.map((c, i) => {
        const it = docs.find((x) => x.id === c.itemId);
        const line = (it?.data?.cost ?? 0) * c.qty; cost += line;
        return (
          <div key={c.itemId} style={TR(grid, i === comps.length - 1)}>
            <Two a={it?.name ?? '…'} b={it?.data?.sku} />
            <div style={{ textAlign: 'right' }}>{c.qty} {it?.data?.unit ?? ''}</div>
            <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{it ? stockTotal(it) : '—'}</div>
            <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{inr(line)}</div>
          </div>
        );
      })}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '4px 24px', padding: '10px 12px 0', fontSize: 13 }}>
        <span style={{ color: 'var(--ink-3)' }}>Materials a unit</span><span style={{ textAlign: 'right' }}>{inr(cost)}</span>
        <span style={{ color: 'var(--ink-3)' }}>Labour a unit</span><span style={{ textAlign: 'right' }}>{inr((bom.data?.labourHours ?? 0) * (bom.data?.labourRate ?? 0))}</span>
        <span style={{ fontWeight: 600 }}>Cost to make one</span><span style={{ textAlign: 'right', fontWeight: 600 }}>{inr(cost + (bom.data?.labourHours ?? 0) * (bom.data?.labourRate ?? 0))}</span>
      </div>
    </div>
  );
}

// ———————————————————————————————————————————— new / edit

const SALES: ErpKind[] = ['quote', 'salesorder', 'invoice'];
const BUYING: ErpKind[] = ['po', 'bill', 'request'];
type DraftLine = { itemId: string; name: string; qty: string; rate: string; taxPct: string; unit?: string };
const blankLine: DraftLine = { itemId: '', name: '', qty: '1', rate: '', taxPct: '18' };

export function DocForm({ kind, initial, onClose, onSaved }: { kind: ErpKind; initial?: ErpDoc; onClose: () => void; onSaved: (d: ErpDoc) => void }) {
  const { flash } = useStore();
  const people = usePeople();
  const parties = useErpList(SALES.includes(kind) ? 'customer' : 'vendor');
  const items = useErpList('item');
  const boms = useErpList('bom');
  const whs = useErpList('warehouse');
  const [busy, setBusy] = useState(false);
  const x = initial?.data ?? {};
  const [f, setF] = useState<Record<string, string>>({
    name: initial?.name ?? '', date: initial?.date ?? todayIst(), partyId: initial?.partyId ?? '', byUserId: initial?.byUserId ?? '',
    gstin: x.gstin ?? '', state: x.state ?? '', city: x.city ?? '', phone: x.phone ?? '', email: x.email ?? '', contact: x.contact ?? '', creditDays: String(x.creditDays ?? 30),
    sku: x.sku ?? '', type: x.type ?? 'raw', unit: x.unit ?? 'pcs', hsn: x.hsn ?? '', cost: String(x.cost ?? ''), price: String(x.price ?? ''), taxPct: String(x.taxPct ?? 18), reorder: String(x.reorder ?? 0),
    warehouse: x.warehouse ?? '', note: x.note ?? '', reason: x.reason ?? '', bomId: x.bomId ?? '', qty: String(x.qty ?? 10), due: x.due ?? '',
    account: x.account ?? 'Power and fuel', total: String(initial?.total ?? ''), partyName: initial?.partyName ?? '', mode: x.mode ?? 'Bank transfer', memo: x.memo ?? '',
  });
  const [lines, setLines] = useState<DraftLine[]>(initial?.lines?.map((l) => ({ itemId: l.itemId ?? '', name: l.name, qty: String(l.qty), rate: String(l.rate), taxPct: String(l.taxPct), unit: l.unit })) ?? [{ ...blankLine }]);
  const [operators, setOperators] = useState<string[]>((x.operators as string[] | undefined) ?? []);
  const set = (k: string) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const sell = SALES.includes(kind);
  const production = useMemo(() => people.filter((p) => /production|plant|shop|assembly|quality|store/i.test(`${p.department ?? ''} ${p.designation ?? ''}`)), [people]);
  const pickable = production.length ? production : people;

  const pickItem = (i: number, itemId: string) => {
    const it = items.docs.find((d) => d.id === itemId);
    setLines((L) => L.map((l, j) => (j !== i ? l : { ...l, itemId, name: it?.name ?? '', unit: it?.data?.unit, rate: String(sell ? it?.data?.price || it?.data?.cost || '' : it?.data?.cost ?? ''), taxPct: String(it?.data?.taxPct ?? 18) })));
  };
  const total = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.rate) || 0) * (1 + (Number(l.taxPct) || 0) / 100), 0);

  const save = async () => {
    setBusy(true);
    try {
      const body: Record<string, unknown> = { kind, date: f.date };
      if (MASTER.includes(kind)) {
        body.name = f.name;
        body.data = kind === 'item'
          ? { sku: f.sku, type: f.type, unit: f.unit, hsn: f.hsn, cost: Number(f.cost), price: Number(f.price), taxPct: Number(f.taxPct), reorder: Number(f.reorder) }
          : kind === 'warehouse' ? { city: f.city } : { gstin: f.gstin, state: f.state, city: f.city, phone: f.phone, email: f.email, contact: f.contact, creditDays: Number(f.creditDays) };
      } else if (kind === 'workorder') {
        body.data = { bomId: f.bomId, qty: Number(f.qty), due: f.due || undefined, warehouse: f.warehouse || undefined, operators };
      } else if (kind === 'expense') {
        Object.assign(body, { total: Number(f.total), partyId: f.partyId || undefined, partyName: f.partyName, data: { account: f.account, note: f.note, mode: f.mode } });
      } else {
        Object.assign(body, {
          partyId: f.partyId || undefined, byUserId: f.byUserId || undefined,
          lines: lines.map((l) => ({ itemId: l.itemId || undefined, name: l.name, qty: Number(l.qty), rate: Number(l.rate), taxPct: Number(l.taxPct), unit: l.unit })),
          data: { warehouse: f.warehouse || undefined, note: f.note, reason: f.reason },
        });
      }
      const saved = initial ? await erpUpdate(initial.id, body) : await erpCreate(body);
      flash(`${KIND_LABEL[kind]} ${saved.no || saved.name} saved`);
      onSaved(saved);
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Not saved', 'error');
    } finally { setBusy(false); }
  };

  const field = (label: string, k: string, extra: { type?: string; wide?: boolean; inputMode?: 'decimal' | 'numeric' } = {}) => (
    <label style={{ ...fieldLabel, gridColumn: extra.wide ? '1 / -1' : undefined }}>
      {label}
      <input className="ds-inp" style={inp} type={extra.type ?? 'text'} inputMode={extra.inputMode} value={f[k]} onChange={set(k)} />
    </label>
  );
  const select = (label: string, k: string, opts: { v: string; l: string }[], wide = false) => (
    <label style={{ ...fieldLabel, gridColumn: wide ? '1 / -1' : undefined }}>
      {label}
      <select className="ds-inp" style={inp} value={f[k]} onChange={set(k)}>{opts.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}</select>
    </label>
  );
  const grid: CSSProperties = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginBottom: 18 };
  const whOpts = [{ v: '', l: 'Main warehouse' }, ...whs.docs.map((w) => ({ v: w.no, l: `${w.name} (${w.no})` }))];

  return (
    <DrawerShell width={600} onClose={onClose} onEscape={onClose} label={`${initial ? 'Edit' : 'New'} ${KIND_LABEL[kind].toLowerCase()}`}>
      <div style={{ padding: '22px 24px 8px', display: 'flex', alignItems: 'center', gap: 12 }}>
        <div style={{ flex: 1, fontSize: 20, fontWeight: 600 }}>{initial ? 'Edit' : 'New'} {KIND_LABEL[kind].toLowerCase()}</div>
        <CloseButton onClose={onClose} />
      </div>
      <div style={{ padding: '12px 24px 24px', flex: 1 }}>
        {(kind === 'customer' || kind === 'vendor') && (
          <div style={grid}>
            {field('Name', 'name', { wide: true })}
            {field('GSTIN', 'gstin')}{field('State', 'state')}{field('City', 'city')}{field('Credit days', 'creditDays', { inputMode: 'numeric' })}
            {field('Contact person', 'contact')}{field('Phone', 'phone')}{field('Email', 'email', { wide: true })}
          </div>
        )}
        {kind === 'warehouse' && <div style={grid}>{field('Name', 'name', { wide: true })}{field('City', 'city')}</div>}
        {kind === 'item' && (
          <div style={grid}>
            {field('Name', 'name', { wide: true })}
            {field('SKU', 'sku')}
            {select('Type', 'type', [{ v: 'raw', l: 'Raw material' }, { v: 'finished', l: 'Finished good' }, { v: 'consumable', l: 'Consumable' }])}
            {field('Unit', 'unit')}{field('HSN', 'hsn')}
            {field('Cost (₹)', 'cost', { inputMode: 'decimal' })}{field('Selling price (₹)', 'price', { inputMode: 'decimal' })}
            {field('GST %', 'taxPct', { inputMode: 'decimal' })}{field('Reorder at', 'reorder', { inputMode: 'numeric' })}
          </div>
        )}
        {kind === 'workorder' && (
          <>
            <div style={grid}>
              {select('What to make', 'bomId', [{ v: '', l: 'Pick a product' }, ...boms.docs.map((b) => ({ v: b.id, l: b.name ?? b.no }))], true)}
              {field('Quantity', 'qty', { inputMode: 'numeric' })}{field('Due', 'due', { type: 'date' })}
              {select('Warehouse', 'warehouse', whOpts)}{field('Start date', 'date', { type: 'date' })}
            </div>
            <div style={{ ...fieldLabel, marginBottom: 8 }}>Operators</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 18 }}>
              {pickable.map((p) => {
                const on = operators.includes(p.userId);
                return <button key={p.userId} type="button" onClick={() => setOperators((o) => (on ? o.filter((u) => u !== p.userId) : [...o, p.userId]))} style={{ border: '1px solid var(--line-2)', borderRadius: 999, padding: '4px 11px', fontSize: 12.5, cursor: 'pointer', font: 'inherit', background: on ? 'var(--sel)' : 'var(--surface)', color: on ? 'var(--on-sel)' : 'var(--ink)' }}>{p.name}</button>;
              })}
            </div>
          </>
        )}
        {kind === 'expense' && (
          <div style={grid}>
            {select('Account', 'account', ['Power and fuel', 'Rent', 'Freight and transport', 'Repairs and maintenance', 'Office expenses', 'Professional fees', 'Other expenses'].map((v) => ({ v, l: v })))}
            {field('Amount (₹)', 'total', { inputMode: 'decimal' })}
            {field('Paid to', 'partyName')}{field('Date', 'date', { type: 'date' })}
            {field('Note', 'note', { wide: true })}
          </div>
        )}
        {[...SALES, ...BUYING].includes(kind) && (
          <>
            <div style={grid}>
              {select(sell ? 'Customer' : kind === 'request' ? 'Suggested vendor' : 'Vendor', 'partyId', [{ v: '', l: sell ? 'Pick a customer' : kind === 'request' ? 'Any vendor' : 'Pick a vendor' }, ...parties.docs.map((p) => ({ v: p.id, l: p.name ?? p.no }))], true)}
              {field('Date', 'date', { type: 'date' })}
              {(kind === 'request' || kind === 'po') ? select('Raised by', 'byUserId', [{ v: '', l: 'Me' }, ...people.map((p) => ({ v: p.userId, l: `${p.name}${p.department ? ` · ${p.department}` : ''}` }))]) : select('Warehouse', 'warehouse', whOpts)}
              {kind === 'request' && field('Why it is needed', 'reason', { wide: true })}
            </div>
            <div style={{ ...fieldLabel, marginBottom: 8 }}>Lines</div>
            {lines.map((l, i) => (
              <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 64px 96px 60px 28px', gap: 8, marginBottom: 8, alignItems: 'center' }}>
                <select className="ds-inp" style={inp} value={l.itemId} onChange={(e) => pickItem(i, e.target.value)} aria-label="Item">
                  <option value="">Pick an item</option>
                  {items.docs.filter((it) => (sell ? it.data?.type === 'finished' : it.data?.type !== 'finished')).map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}
                </select>
                <input className="ds-inp" style={inp} aria-label="Quantity" inputMode="decimal" value={l.qty} onChange={(e) => setLines((L) => L.map((y, j) => (j === i ? { ...y, qty: e.target.value } : y)))} />
                <input className="ds-inp" style={inp} aria-label="Rate" inputMode="decimal" value={l.rate} onChange={(e) => setLines((L) => L.map((y, j) => (j === i ? { ...y, rate: e.target.value } : y)))} />
                <input className="ds-inp" style={inp} aria-label="GST %" inputMode="decimal" value={l.taxPct} onChange={(e) => setLines((L) => L.map((y, j) => (j === i ? { ...y, taxPct: e.target.value } : y)))} />
                <button type="button" aria-label="Remove line" onClick={() => setLines((L) => (L.length > 1 ? L.filter((_, j) => j !== i) : L))} style={{ border: 'none', background: 'none', color: 'var(--ink-3)', cursor: 'pointer', fontSize: 18 }}>×</button>
              </div>
            ))}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '4px 0 18px' }}>
              <button type="button" className={btnClass('ghost')} style={btn('ghost', 'sm')} onClick={() => setLines((L) => [...L, { ...blankLine }])}>Add line</button>
              <span style={{ fontSize: 14, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{inr(total)} with GST</span>
            </div>
            <label style={fieldLabel}>Note<textarea className="ds-inp" style={textareaStyle} value={f.note} onChange={set('note')} /></label>
          </>
        )}
      </div>
      <div style={{ position: 'sticky', bottom: 0, background: 'var(--surface)', borderTop: '1px solid var(--line)', padding: '14px 24px', display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button type="button" className={btnClass('ghost')} style={btn('ghost')} onClick={onClose}>Cancel</button>
        <button type="button" className={btnClass('primary')} style={btn('primary')} disabled={busy} onClick={save}>{initial ? 'Save' : 'Create'}</button>
      </div>
    </DrawerShell>
  );
}
