// Sowaka ERP's shared parts: the board every page reads (one load, shared), formats, the step cells of the
// order board, collapsible table groups, tiles, and the side panel each action opens (an order's trail, or
// the small form a step needs). Built from the dashboard's own kit (ui.tsx, ds.ts, drawers/shell.tsx), so
// the section looks like the rest of Sowaka and dark mode works. People are never shown here twice: a
// person opens their own Sowaka profile.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { CSSProperties, FormEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../../store';
import { canOpen } from '../../access';
import type { View } from '../../theme';
import { Card, EmptyRow, ListPending, PageActions, Pill, StatusTabs, SummaryCard } from '../../ui';
import type { LoadState } from '../../ui';
import { btn, btnClass, cellSub, fieldLabel, inp, TH, TILES, TR } from '../../ds';
import { CloseButton, DrawerShell, InfoGrid } from '../../drawers/shell';
import { IconCheck } from '../../icons';
import { SuwiOrb } from '../../suwi/SuwiPanel';
import { erpAct, erpBoard, erpReset, STEP_NAMES, type ErpBoard, type ErpBoardAnswer, type ErpOrder, type Step } from '../../../services/erp';

// ———————————————————————————————————————————— formats

export const num = (n: number) => Math.round(n).toLocaleString('en-IN');
/** ₹48.6 L, ₹1.20 Cr, ₹8,250. */
export const inr = (n: number) => (n >= 1e7 ? `₹${(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(1)} L` : `₹${num(n)}`);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Today", or "3 Dec". */
export const fmt = (d: string, today: string) => (d === today ? 'Today' : `${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]}`);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
export const sum = <T,>(a: T[], f: (x: T) => number) => a.reduce((s, x) => s + f(x), 0);

/** Where each module lives in the dashboard. People is Sowaka's own: who is in today is the Punch log. */
export const MODULE_VIEW: Record<string, View> = {
  home: 'erp', sales: 'erpsales', production: 'erpmfg', inventory: 'erpinventory', purchase: 'erppurchases',
  quality: 'erpquality', maintenance: 'erpmaint', finance: 'erpaccounts', people: 'punchlog',
};
export const MODULE_NAME: Record<string, string> = {
  sales: 'Sales', production: 'Production', inventory: 'Inventory', purchase: 'Purchase', quality: 'Quality', maintenance: 'Maintenance', finance: 'Finance', people: 'People',
};

// ———————————————————————————————————————————— the board, loaded once and shared

let kept: ErpBoardAnswer | null = null;
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();
function loadBoard(): Promise<void> {
  pending = pending ?? erpBoard().then((b) => { kept = b; listeners.forEach((l) => l()); }).finally(() => { pending = null; });
  return pending;
}

function useBoardLoad(): { board: ErpBoardAnswer | null; state: LoadState; reload: () => Promise<void> } {
  const [, tick] = useState(0);
  const [state, setState] = useState<LoadState>(kept ? 'ready' : 'loading');
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    loadBoard().then(() => setState('ready')).catch(() => setState(kept ? 'ready' : 'error'));
    return () => { listeners.delete(l); };
  }, []);
  const reload = useCallback(() => loadBoard(), []);
  return { board: kept, state, reload };
}

// ———————————————————————————————————————————— the page frame: board, panel and toast

type Ctx = { b: ErpBoard; run: (act: string) => void; go: (module: string) => void; can: (view: string) => boolean };
const ErpCtx = createContext<Ctx | null>(null);
export const useErp = () => useContext(ErpCtx)!;

/** Every ERP page sits in this: it loads the board, opens the panel an action asks for, and shows what changed. */
export function ErpPage({ children, actions }: { children: (b: ErpBoard) => ReactNode; actions?: (b: ErpBoard) => ReactNode }) {
  const { setView, openProfile, user } = useStore();
  /** Whether this person may open a page (a company on Sowaka as its ERP sees only the ERP and People). */
  const can = useCallback((v: string) => canOpen(user, v as View), [user]);
  const { board, state, reload } = useBoardLoad();
  const [panel, setPanel] = useState<string | null>(null);
  /** The order a panel was opened from: after a step on it, the order opens again. */
  const ret = useRef<string | null>(null);
  const [toast, setToast] = useState<{ text: string; undo: boolean; bad?: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const say = (text: string, undo = false, bad = false) => {
    setToast({ text, undo, bad });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), 6000);
  };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  // People opens who is in today (the Punch log), or People › Employees where that page is not shown.
  const go = useCallback((module: string) => {
    setPanel(null);
    const v = MODULE_VIEW[module] ?? 'erp';
    setView(can(v) ? v : module === 'people' && can('employees') ? 'employees' : 'erp');
  }, [setView, can]);
  const run = useCallback((act: string) => {
    const [a, b] = [act.slice(0, act.indexOf(':') < 0 ? act.length : act.indexOf(':')), act.includes(':') ? act.slice(act.indexOf(':') + 1) : ''];
    if (a === 'nav') return go(b);
    if (a === 'view') { if (!can(b)) return; setPanel(null); return setView(b as View); }
    if (a === 'person') { setPanel(null); return openProfile(b); }
    if (a === 'order') ret.current = b;
    setPanel(act);
  }, [go, setView, openProfile, can]);

  const submit = useCallback(async (action: string, body: Record<string, unknown>) => {
    const r = await erpAct(action, body);
    await reload();
    const back = r.order ?? ret.current;
    setPanel(back ? `order:${back}` : null);
    say(r.message, true);
  }, [reload]);
  const undo = async () => {
    setToast(null);
    try { await erpAct('undo'); await reload(); say('Undone'); } catch (e) { say(e instanceof Error ? e.message : 'Not undone', false, true); }
  };

  if (!board) return <ListPending state={state} onRetry={() => void reload()} rows={6} />;
  if (!board.setUp) return <NotSetUp />;
  const ctx: Ctx = { b: board, run, go, can };
  return (
    <ErpCtx.Provider value={ctx}>
      {actions && <PageActions>{actions(board)}</PageActions>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>{children(board)}</div>
      {panel && <Panel act={panel} onClose={() => { ret.current = null; setPanel(null); }} submit={submit} />}
      {toast && createPortal(
        <div role="status" style={{ position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)', zIndex: 95, background: 'var(--ink)', color: 'var(--surface)', borderRadius: 14, padding: '6px 8px 6px 18px', fontSize: 13.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 10, boxShadow: 'var(--shadow-lg)', maxWidth: 'calc(100% - 32px)', animation: 'tst .24s ease both' }}>
          {toast.bad ? <span aria-hidden style={{ width: 18, height: 18, borderRadius: 99, background: 'var(--p-red)', color: 'var(--on-accent)', fontSize: 12, fontWeight: 700, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>!</span> : <IconCheck size={17} stroke="var(--p-green)" />}
          <span style={{ padding: '6px 0' }}>{toast.text}</span>
          {toast.undo ? <button type="button" onClick={undo} style={{ background: 'none', border: 0, color: 'var(--accent-soft)', font: 'inherit', cursor: 'pointer', padding: '6px 10px' }}>Undo</button> : <span style={{ width: 8 }} />}
        </div>,
        document.body,
      )}
    </ErpCtx.Provider>
  );
}

function NotSetUp() {
  return <Card padded><EmptyRow text="ERP is not set up for this company yet." /></Card>;
}

/** The page's main button, in the page head. */
export function HeadButton({ label, act }: { label: string; act: string }) {
  const { run } = useErp();
  return <button type="button" className={btnClass('primary')} style={btn('primary')} onClick={() => run(act)}>{label}</button>;
}

/** Demo settings: start the demo factory again from today. */
export function ResetButton() {
  const { flash } = useStore();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!asking) return <button type="button" className={btnClass('ghost')} style={btn('ghost')} onClick={() => setAsking(true)}>Reset demo data</button>;
  return (
    <>
      <button type="button" disabled={busy} className={btnClass('danger')} style={btn('danger')} onClick={async () => {
        setBusy(true);
        try { const r = await erpReset(); await loadBoard(); flash(r.message); } catch (e) { flash(e instanceof Error ? e.message : 'Not reset', 'error'); } finally { setBusy(false); setAsking(false); }
      }}>Reset everything to today</button>
      <button type="button" className={btnClass('ghost')} style={btn('ghost')} onClick={() => setAsking(false)}>Keep</button>
    </>
  );
}

// ———————————————————————————————————————————— tiles, tabs, pills

export type Tile = { label: string; value: ReactNode; act?: string; sub?: ReactNode };
export function Tiles({ tiles }: { tiles: Tile[] }) {
  const { run, can } = useErp();
  return (
    <div style={{ ...TILES, gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
      {tiles.map((t) => <SummaryCard key={t.label} label={t.label} value={t.value} sub={t.sub} onClick={t.act && !(t.act.startsWith('view:') && !can(t.act.slice(5))) ? () => run(t.act!) : undefined} />)}
    </div>
  );
}

export function useTabs<K extends string>(tabs: K[]) {
  const [tab, setTab] = useState<K>(tabs[0]);
  const node = <div><StatusTabs options={tabs} active={tab} onSelect={setTab} /></div>;
  return [tab, node] as const;
}

const TONE = {
  good: { bg: 'var(--p-green)', fg: 'var(--on-accent)' },
  warn: { bg: 'var(--p-yellow)', fg: 'var(--p-yellow-ink)' },
  bad: { bg: 'var(--p-red)', fg: 'var(--on-accent)' },
  '': { bg: 'var(--mute-bg)', fg: 'var(--ink-2)' },
};
export const P = ({ label, tone = '' }: { label: string; tone?: keyof typeof TONE }) => <Pill label={label} tone={TONE[tone]} />;
export const statusPill = (s: string) => <P label={s} tone={s === 'In' ? 'good' : s === 'Absent' ? 'bad' : 'warn'} />;

// ———————————————————————————————————————————— a step on the order board

const tick = <svg viewBox="0 0 24 24" width={11} height={11} fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
function Dot({ s }: { s: Step }) {
  const [st, text] = s;
  const base: CSSProperties = { flex: 'none', width: 18, height: 18, borderRadius: '50%', display: 'grid', placeItems: 'center', border: '1.5px solid var(--line-2)' };
  if (st === 'done') return <i style={{ ...base, background: 'var(--ok-solid)', borderColor: 'var(--ok-solid)', color: 'var(--on-accent)' }}>{tick}</i>;
  if (st === 'bad') return <i style={{ ...base, border: 0, background: 'var(--bad)', color: 'var(--surface)', fontStyle: 'normal', fontWeight: 600, fontSize: 12 }}>!</i>;
  if (st === 'now') return <i style={{ ...base, borderColor: 'var(--accent)', background: `conic-gradient(var(--accent) ${/%$/.test(text) ? text : '0%'}, transparent 0)` }} />;
  return <i style={base} />;
}
export function StepCell({ s }: { s: Step }) {
  const { run } = useErp();
  const [st, text, , act] = s;
  const style: CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 7, maxWidth: '100%', minHeight: 30, borderRadius: 15, font: 'inherit', fontSize: 13, lineHeight: 1.25, textAlign: 'left',
    color: st === 'done' ? 'var(--ink-2)' : st === 'now' ? 'var(--accent-ink)' : st === 'bad' ? 'var(--bad)' : 'var(--ink-3)',
    fontWeight: st === 'now' || st === 'bad' ? 500 : 400,
    background: st === 'bad' ? 'var(--bad-bg)' : 'none', padding: st === 'bad' ? '4px 12px 4px 6px' : 0, border: 0,
  };
  const inner = <><Dot s={s} /><span>{text}</span></>;
  if (!act) return <span style={style}>{inner}</span>;
  return <button type="button" className="erp-step" style={{ ...style, cursor: 'pointer' }} onClick={(e) => { e.stopPropagation(); run(act); }}>{inner}</button>;
}

/** The order board: one row per order, one column per step. */
export function OrderBoard({ orders }: { orders: ErpOrder[] }) {
  const { b, run } = useErp();
  const grid = 'minmax(140px,1.2fr) 62px repeat(6, minmax(112px,1fr))';
  return (
    <Card padded>
      <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 14 }}>Open orders</div>
      <div style={{ overflowX: 'auto' }}>
        <div style={{ minWidth: 940 }}>
          <div style={{ ...TH(grid), gap: 12 }}><div>Order</div><div>Due</div>{STEP_NAMES.map((n) => <div key={n}>{n}</div>)}</div>
          {orders.length === 0 ? <EmptyRow text="No open orders" /> : orders.map((o, i) => (
            <div key={o.id} role="button" tabIndex={0} className="ds-row" onClick={() => run(`order:${o.id}`)} onKeyDown={(e) => { if (e.key === 'Enter') run(`order:${o.id}`); }}
              style={{ ...TR(grid, i === orders.length - 1), gap: 12, cursor: 'pointer', minHeight: 60 }}>
              <div style={{ minWidth: 0 }}><div style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.cust}</div><div style={cellSub}>{o.id}</div></div>
              <div style={{ whiteSpace: 'nowrap' }}>{fmt(o.due, b.today)}</div>
              {STEP_NAMES.map((n) => <div key={n}><StepCell s={o.steps[n]} /></div>)}
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}

// ———————————————————————————————————————————— collapsible groups of rows

export type Row = { act?: string; cells: ReactNode[] };
export type Group = { name: string; cols: string[]; rows: Row[]; meta?: ReactNode; widths?: string };
const openGroups = new Set<string>();

function GroupBlock({ g: raw, k, last }: { g: Group; k: string; last: boolean }) {
  const { run, can } = useErp();
  const g = { ...raw, rows: raw.rows.map((r) => (r.act?.startsWith('view:') && !can(r.act.slice(5)) ? { ...r, act: undefined } : r)) };
  const [open, setOpen] = useState(openGroups.has(k));
  const toggle = () => { setOpen((x) => { if (x) openGroups.delete(k); else openGroups.add(k); return !x; }); };
  const grid = g.widths ?? `minmax(120px,1.2fr) ${g.cols.slice(1).map(() => 'minmax(90px,1fr)').join(' ')}`;
  return (
    <div style={{ borderBottom: last ? 0 : '1px solid var(--line)' }}>
      <button type="button" onClick={toggle} aria-expanded={open} className="ds-row"
        style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', minHeight: 52, padding: '6px 8px', border: 0, background: 'none', font: 'inherit', color: 'var(--ink)', fontWeight: 500, cursor: 'pointer', borderRadius: 12, textAlign: 'left' }}>
        <svg viewBox="0 0 24 24" width={15} height={15} fill="none" stroke="var(--ink-3)" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ flex: 'none', transition: 'transform .15s', transform: open ? 'rotate(90deg)' : undefined }}><path d="M9 5l7 7-7 7" /></svg>
        {g.name}<span style={{ color: 'var(--ink-3)', fontWeight: 400, fontVariantNumeric: 'tabular-nums' }}>{g.rows.length}</span>
        <span style={{ marginLeft: 'auto', color: 'var(--ink-2)', fontWeight: 400, textAlign: 'right' }}>{g.meta}</span>
      </button>
      {open && (
        <div style={{ overflowX: 'auto', paddingBottom: 12 }}>
          <div style={{ minWidth: 120 * g.cols.length }}>
            <div style={TH(grid)}>{g.cols.map((c) => <div key={c}>{c}</div>)}</div>
            {g.rows.map((r, i) => (
              <div key={i} {...(r.act ? { role: 'button', tabIndex: 0, onClick: () => run(r.act!), onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter') run(r.act!); } } : {})}
                className={r.act ? 'ds-row' : undefined} style={{ ...TR(grid, i === g.rows.length - 1), cursor: r.act ? 'pointer' : undefined, fontVariantNumeric: 'tabular-nums' }}>
                {r.cells.map((c, j) => <div key={j} style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: j === 0 ? 500 : 400 }}>{c}</div>)}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** A card of groups that open and close (empty groups are left out); open groups stay open across pages. */
export function Groups({ id, title, groups }: { id: string; title?: string; groups: Group[] }) {
  const shown = groups.filter((g) => g.rows.length);
  return (
    <Card padded>
      {title && <div style={{ fontSize: 16, fontWeight: 600, padding: '0 2px 10px' }}>{title}</div>}
      {shown.length ? shown.map((g, i) => <GroupBlock key={g.name} g={g} k={`${id}:${g.name}`} last={i === shown.length - 1} />) : <EmptyRow text="Nothing here right now" />}
    </Card>
  );
}
export const by = <T,>(a: T[], f: (x: T) => string, order: string[]) => order.map((k) => [k, a.filter((x) => f(x) === k)] as const);

/** The lines today: what each runs, how far along, and whether it can run. */
export function LinesToday() {
  const { b, run } = useErp();
  const grid = '70px minmax(0,1.3fr) minmax(0,2fr) 100px 150px';
  return (
    <Card padded>
      <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 10 }}>Lines today</div>
      {b.lines.map((l, i) => {
        const a = l.active;
        return (
          <div key={l.name} role="button" tabIndex={0} className="ds-row" onClick={() => run(a ? `order:${a.order}` : 'nav:production')} onKeyDown={(e) => { if (e.key === 'Enter') run(a ? `order:${a.order}` : 'nav:production'); }}
            style={{ display: 'grid', gridTemplateColumns: grid, gap: 16, alignItems: 'center', padding: '13px 8px', borderBottom: i === b.lines.length - 1 ? 0 : '1px solid var(--line)', cursor: 'pointer', borderRadius: 10 }}>
            <b style={{ fontWeight: 500 }}>{l.name}</b>
            <span>{a ? a.prodName : 'No work order'}</span>
            <span role="img" aria-label={a ? `${Math.floor((a.made / a.qty) * 100)}% made` : 'idle'} style={{ height: 8, borderRadius: 4, background: 'var(--surface-2)', overflow: 'hidden' }}>
              <i style={{ display: 'block', height: '100%', borderRadius: 4, background: 'var(--accent)', width: `${a ? (a.made / a.qty) * 100 : 0}%` }} />
            </span>
            <span style={{ fontVariantNumeric: 'tabular-nums' }}>{a ? `${num(a.made)} / ${num(a.qty)}` : ''}</span>
            <span>{l.down ? <P label="Machine down" tone="bad" /> : l.gap ? <P label={`${l.gap} ${l.gap > 1 ? 'people' : 'person'} short`} tone="bad" /> : a ? <P label="Running" tone="good" /> : <P label="Free" />}</span>
          </div>
        );
      })}
    </Card>
  );
}

/** Suwi's suggestion strip. */
export function SuwiSays({ children }: { children: ReactNode }) {
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', borderRadius: 16, padding: '12px 14px', margin: '0 0 16px', background: 'var(--surface-2)', border: '1px solid var(--line)', fontSize: 13.5 }}>
      <SuwiOrb size={26} /><div><b style={{ fontWeight: 600 }}>Suwi</b> {children}</div>
    </div>
  );
}

// ———————————————————————————————————————————— the side panel

const LABEL: Record<string, string> = {
  newwo: 'Create work order', buy: 'Order material', receive: 'Receive delivery', crew: 'Fill the crew', job: 'Get machine fixed',
  output: 'Log output', inspect: 'Record inspection', dispatch: 'Dispatch order', invoice: 'Create invoice', paid: 'Record payment',
};
const kv = (rows: [string, ReactNode][]) => <InfoGrid cells={rows.map(([label, value]) => ({ label, value }))} />;
const Field = ({ label, children }: { label: string; children: ReactNode }) => <label style={{ ...fieldLabel, marginBottom: 14 }}>{label}{children}</label>;

function Panel({ act, onClose, submit }: { act: string; onClose: () => void; submit: (action: string, body: Record<string, unknown>) => Promise<void> }) {
  const { b, run, go } = useErp();
  const i = act.indexOf(':');
  const a = i < 0 ? act : act.slice(0, i), id = i < 0 ? '' : act.slice(i + 1);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [who, setWho] = useState<string[] | null>(null);
  useEffect(() => { setErr(''); setForm({}); setWho(null); }, [act]);
  const val = (k: string, d = '') => form[k] ?? d;
  const set = (k: string) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const send = async (action: string, body: Record<string, unknown>) => {
    setBusy(true); setErr('');
    try { await submit(action, body); } catch (e) { setErr(e instanceof Error ? e.message : 'That did not work'); } finally { setBusy(false); }
  };
  const Submit = ({ label, onGo }: { label: string; onGo: () => void }) => (
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); onGo(); }}>
      {err && <div style={{ color: 'var(--bad)', fontSize: 13, fontWeight: 500, marginBottom: 12 }}>{err}</div>}
      <button type="submit" disabled={busy} className={btnClass('primary')} style={{ ...btn('primary'), width: '100%', justifyContent: 'center' }}>{label}</button>
    </form>
  );
  const select = (k: string, opts: [string, string][], d?: string) => (
    <select className="ds-inp" style={inp} value={val(k, d ?? opts[0]?.[0] ?? '')} onChange={set(k)}>{opts.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
  );
  const number = (k: string, d: string, extra: Record<string, unknown> = {}) => <input className="ds-inp" style={inp} type="number" inputMode="numeric" step={1} value={val(k, d)} onChange={set(k)} {...extra} />;

  let title = '', sub = '', body: ReactNode = null;
  const order = (oid: string) => b.orders.find((o) => o.id === oid);
  const mat = (k: string) => b.materials.find((m) => m.key === k);
  switch (a) {
    case 'order': {
      const o = order(id);
      if (!o) break;
      title = o.cust; sub = `${o.id}${o.wo ? `, ${o.wo.id} on ${o.wo.line}` : ''}`;
      const n = o.next, na = n.split(':')[0];
      const nextLabel = na === 'output' && o.wo && n !== `output:${o.wo.id}` ? `Log output on ${n.slice(7)}` : na === 'job' && b.jobs.find((j) => j.id === n.slice(4))?.by ? 'Mark machine as fixed' : LABEL[na];
      body = (
        <>
          {kv([['Product', o.prodName], ['Units', num(o.qty)], ['Value', inr(o.value)], ['Due', fmt(o.due, b.today)]])}
          <ol style={{ listStyle: 'none', margin: 0, padding: '4px 0 0' }}>
            {STEP_NAMES.map((k, j) => {
              const s = o.steps[k];
              return (
                <li key={k} style={{ display: 'grid', gridTemplateColumns: '22px minmax(0,1fr) auto', gap: 12, paddingBottom: 20, position: 'relative' }}>
                  {j < STEP_NAMES.length - 1 && <span aria-hidden style={{ position: 'absolute', left: 8, top: 23, bottom: 1, width: 2, background: 'var(--line)' }} />}
                  <Dot s={s} />
                  <span>{s[2] ? <button type="button" onClick={() => go(s[2])} style={{ border: 0, background: 'none', font: 'inherit', fontWeight: 500, color: 'var(--ink)', cursor: 'pointer', padding: 0 }}>{k}</button> : k}</span>
                  <em style={{ fontStyle: 'normal', textAlign: 'right', color: s[0] === 'bad' ? 'var(--bad)' : s[0] === 'now' ? 'var(--accent-ink)' : 'var(--ink-2)', fontWeight: s[0] === 'bad' ? 500 : 400 }}>{s[1]}</em>
                </li>
              );
            })}
          </ol>
          {n && <button type="button" className={btnClass('primary')} style={{ ...btn('primary'), width: '100%', justifyContent: 'center' }} onClick={() => run(n)}>{nextLabel}</button>}
        </>
      );
      break;
    }
    case 'crew': {
      const l = b.lines.find((x) => x.name === id);
      if (!l) break;
      title = `Fill ${id} crew`; sub = `${l.crewIn} of ${b.need} operators are in today`;
      const line = (t: string) => b.lines.find((x) => x.name === t);
      const cands = b.people.filter((p) => p.status === 'In' && !p.movedTo && p.team !== id && p.skills.includes('lam') && !/lead/i.test(p.role) && (!b.lineNames.includes(p.team) || (line(p.team)?.crewIn ?? 0) > b.need))
        .sort((x, y) => Number(b.lineNames.includes(y.team)) - Number(b.lineNames.includes(x.team)));
      const pre = cands.slice(0, l.gap).map((p) => p.userId);
      const chosen = who ?? pre;
      const names = cands.filter((p) => pre.includes(p.userId)).map((p) => p.name);
      if (!l.gap) { body = <p>{id} has a full crew today.</p>; break; }
      body = (
        <>
          {cands.length ? <SuwiSays>{names.join(' and ')} {names.length > 1 ? 'are' : 'is'} certified for press operation and can be spared today. Would you like to move {names.length > 1 ? 'them' : 'this person'} to {id}?</SuwiSays> : <p style={{ marginBottom: 16 }}>No one certified can be spared today.</p>}
          {cands.map((p) => (
            <label key={p.userId} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 50, borderTop: '1px solid var(--line)' }}>
              <input type="checkbox" checked={chosen.includes(p.userId)} onChange={(e) => setWho(e.target.checked ? [...chosen, p.userId] : chosen.filter((x) => x !== p.userId))} style={{ width: 18, height: 18, accentColor: 'var(--accent)' }} />
              {p.name}<span style={{ marginLeft: 'auto', color: 'var(--ink-3)' }}>{p.team}</span>
            </label>
          ))}
          <div style={{ height: 16 }} />
          {cands.length > 0 && <Submit label={`Move to ${id}`} onGo={() => send('crew', { id, who: chosen })} />}
        </>
      );
      break;
    }
    case 'job': {
      const j = b.jobs.find((x) => x.id === id);
      if (!j) break;
      const techs = b.people.filter((p) => p.status === 'In' && p.skills.includes('fix'));
      title = j.mach; sub = j.id;
      body = (
        <>
          {kv([['Work', j.what], ['Type', j.kind], ['Due', fmt(j.due, b.today)], ...(j.by ? [['Technician', j.by] as [string, string]] : [])])}
          {!j.by && <Field label="Technician, in today and certified">{select('tech', techs.map((p) => [p.userId, p.name]))}</Field>}
          <Submit label={j.by ? (j.kind === 'Breakdown' ? 'Mark as fixed' : 'Mark as done') : 'Assign technician'} onGo={() => (j.by ? send('fixed', { id }) : send('assign', { id, tech: val('tech', techs[0]?.userId ?? '') }))} />
        </>
      );
      break;
    }
    case 'buy': {
      title = 'New purchase order';
      const k = val('mat', id || b.materials.find((m) => m.status === 'Short')?.key || b.materials[0].key), m = mat(k)!;
      const q = form.qty ?? String(m.suggest);
      body = (
        <>
          <Field label="Material">{<select className="ds-inp" style={inp} value={k} onChange={(e) => setForm({ mat: e.target.value })}>{b.materials.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}</select>}</Field>
          <Field label={`Quantity (${m.unit})`}>{number('qty', String(m.suggest), { min: 1 })}</Field>
          {kv([['Supplier', m.sup], ['In stock', `${num(m.stock)} ${m.unit}`], ['Needed for open orders', `${num(m.need)} ${m.unit}`], ['Order value', inr(Number(q) * m.cost || 0)]])}
          <Submit label="Send purchase order" onGo={() => send('buy', { mat: k, qty: Number(q) })} />
        </>
      );
      break;
    }
    case 'receive': {
      const p = b.pos.find((x) => x.id === id);
      if (!p) break;
      title = 'Receive delivery'; sub = p.id;
      body = <>{kv([['Material', p.matName], ['Quantity', `${num(p.qty)} ${p.unit}`], ['Supplier', p.sup], ['Due', fmt(p.due, b.today)], ['Value', inr(p.value)]])}<Submit label="Add to stock" onGo={() => send('receive', { id })} /></>;
      break;
    }
    case 'output': {
      const w = b.wos.find((x) => x.id === id);
      if (!w) break;
      const o = order(w.so)!, prod = b.products.find((p) => p.key === o.prod)!;
      const mx = Math.min(w.left, ...prod.bom.map((x) => Math.floor((mat(x.mat)?.stock ?? 0) / x.qty)));
      const l = b.lines.find((x) => x.name === w.line)!;
      title = 'Log output'; sub = `${w.id} on ${w.line}`;
      body = (
        <>
          {kv([['Product', w.prodName], ['Made so far', `${num(w.made)} of ${num(w.qty)}`], ['Crew in today', `${l.crewIn} of ${b.need}`]])}
          <Field label="Units made">{number('n', String(Math.max(0, mx)), { min: 1, max: mx })}</Field>
          <Submit label="Log output" onGo={() => send('output', { id, n: Number(val('n', String(mx))) })} />
        </>
      );
      break;
    }
    case 'inspect': {
      const x = b.insp.find((y) => y.id === id);
      if (!x) break;
      const ins = b.people.filter((p) => p.status === 'In' && p.skills.includes('el'));
      title = 'Record inspection'; sub = `${x.id}, ${x.cust}`;
      body = (
        <>
          {kv([['Product', x.prodName], ['Units', num(x.units)]])}
          <Field label="Inspector, in today and certified">{select('insp', ins.map((p) => [p.userId, p.name]))}</Field>
          <Field label="Units rejected">{number('rej', '0', { min: 0, max: x.units })}</Field>
          {Number(val('rej', '0')) > 0 && <Field label="Reason">{select('why', [['Casing leak', 'Casing leak'], ['Paint scratch', 'Paint scratch'], ['High vibration', 'High vibration']])}</Field>}
          <Submit label="Save result" onGo={() => send('inspect', { id, insp: val('insp', ins[0]?.userId ?? ''), rej: Number(val('rej', '0')), why: val('why', 'Casing leak') })} />
        </>
      );
      break;
    }
    case 'dispatch': case 'invoice': case 'paid': {
      const o = order(id);
      if (!o) break;
      const dispatchIn = b.people.filter((p) => p.status === 'In' && (p.movedTo || p.team) === 'Dispatch').length;
      const prod = b.products.find((p) => p.key === o.prod);
      title = a === 'dispatch' ? 'Dispatch order' : a === 'invoice' ? 'Create invoice' : 'Record payment';
      sub = `${a === 'paid' && o.inv ? o.inv.id : o.id}, ${o.cust}`;
      const rows: [string, ReactNode][] = a === 'dispatch' ? [['Units', num(o.qty)], ['Due', fmt(o.due, b.today)], ['Dispatch team in today', dispatchIn]]
        : a === 'invoice' ? [['Product', o.prodName], ['Units', num(o.qty)], ['Price per unit', inr(prod?.price ?? 0)], ['Total before GST', inr(o.value)]]
          : [['Amount', inr(o.value)], ['Invoiced', o.inv ? fmt(o.inv.date, b.today) : '—']];
      body = <>{kv(rows)}<Submit label={a === 'dispatch' ? 'Mark as dispatched' : a === 'invoice' ? 'Create invoice' : 'Mark as paid'} onGo={() => send(a, { id })} /></>;
      break;
    }
    case 'paybill': {
      const p = b.pos.find((x) => x.id === id);
      if (!p) break;
      title = 'Pay supplier'; sub = p.id;
      body = <>{kv([['Pay to', p.sup], ['Amount', inr(p.value)]])}<Submit label="Mark as paid" onGo={() => send('paybill', { id })} /></>;
      break;
    }
    case 'neworder': {
      title = 'New order';
      const custs = [...new Set(b.orders.map((o) => o.cust))];
      const due = (() => { const d = new Date(`${b.today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 21); return d.toISOString().slice(0, 10); })();
      body = (
        <>
          <Field label="Customer"><input className="ds-inp" style={inp} list="erp-custs" maxLength={50} autoComplete="off" value={val('cust')} onChange={set('cust')} /><datalist id="erp-custs">{custs.map((c) => <option key={c} value={c} />)}</datalist></Field>
          <Field label="Product">{select('prod', b.products.map((p) => [p.key, p.name]))}</Field>
          <Field label="Units">{number('qty', '', { min: 1, max: 20000 })}</Field>
          <Field label="Due date"><input className="ds-inp" style={inp} type="date" min={b.today} value={val('due', due)} onChange={set('due')} /></Field>
          <Submit label="Create order" onGo={() => send('neworder', { cust: val('cust'), prod: val('prod', b.products[0].key), qty: Number(val('qty')), due: val('due', due) })} />
        </>
      );
      break;
    }
    case 'newwo': {
      title = 'New work order';
      const free = b.orders.filter((o) => !o.wo && !o.sent);
      body = (
        <>
          <Field label="Order">{select('so', free.map((o) => [o.id, `${o.id}, ${o.cust}, ${num(o.qty)} units`]), id || free[0]?.id)}</Field>
          <Field label="Line">{select('line', b.lines.map((l) => [l.name, `${l.name}: ${num(l.unitsAhead)} units ahead, ${l.gap ? `${l.gap} short on crew` : 'full crew'}`]))}</Field>
          <Submit label="Create work order" onGo={() => send('newwo', { so: val('so', id || free[0]?.id || ''), line: val('line', b.lines[0].name) })} />
        </>
      );
      break;
    }
    default: break;
  }

  return (
    <DrawerShell width={480} onClose={onClose} onEscape={onClose} label={title || 'Details'} resetKey={act}>
      <div style={{ padding: '22px 24px 8px', display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 18, fontWeight: 600, letterSpacing: '-.01em' }}>{title || 'Not found'}</div>
          {sub && <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2 }}>{sub}</div>}
        </div>
        <CloseButton onClose={onClose} />
      </div>
      <div style={{ padding: '12px 24px 32px' }}>{body ?? <p style={{ color: 'var(--ink-3)' }}>This is no longer open.</p>}</div>
    </DrawerShell>
  );
}
