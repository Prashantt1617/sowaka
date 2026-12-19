// Sowaka ERP's pages (company feature `erp`): ERP home, Sales, Purchases, Inventory, Manufacturing and
// Accounts. Lists open a document in DocDrawer; "New …" opens DocForm (both in ErpKit).
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Card, ListPending, PageActions, Pill, SelectBox, SummaryCard } from '../../ui';
import type { LoadState } from '../../ui';
import { btn, btnClass, TH, TILES, TR } from '../../ds';
import { IconPlus } from '../../icons';
import { erpAccounts, erpSummary, type ErpAccounts, type ErpDoc, type ErpKind, type ErpSummary } from '../../../services/erp';
import {
  day, DocDrawer, DocForm, DocTable, inr, inrShort, KIND_LABEL, ListFrame, monthName, openAmount, StatusPill, toneOf, Two, useErpList, usePeople,
  type Col,
} from './ErpKit';

// ———————————————————————————————————————————— shared bits

function NewButtons({ kinds, onNew }: { kinds: ErpKind[]; onNew: (k: ErpKind) => void }) {
  return (
    <PageActions>
      {kinds.map((k, i) => (
        <button key={k} type="button" className={btnClass(i === 0 ? 'primary' : 'secondary')} style={btn(i === 0 ? 'primary' : 'secondary')} onClick={() => onNew(k)}>
          {i === 0 && <IconPlus size={14} />} New {KIND_LABEL[k].toLowerCase()}
        </button>
      ))}
    </PageActions>
  );
}

/** A page of tabbed lists over the ERP documents, with the drawer and the form. */
function TabbedDocs<K extends string>({ tabs, labels, kindOf, cols, newKinds, top, filters }: {
  tabs: K[]; labels: Record<K, string>; kindOf: Record<K, ErpKind>; cols: Record<K, Col[]>; newKinds: ErpKind[]; top?: (bump: number, open: (id: string) => void) => ReactNode;
  /** Tabs that show only some of their kind (Inventory's raw materials and finished goods). */
  filters?: Partial<Record<K, (d: ErpDoc) => boolean>>;
}) {
  const [tab, setTab] = useState<K>(tabs[0]);
  const [q, setQ] = useState('');
  const [bump, setBump] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [making, setMaking] = useState<ErpKind | null>(null);
  const list = useErpList(kindOf[tab], q, bump);
  const { state, reload } = list;
  const docs = filters?.[tab] ? list.docs.filter(filters[tab]!) : list.docs;
  const changed = useCallback(() => setBump((b) => b + 1), []);
  return (
    <>
      <NewButtons kinds={newKinds} onNew={setMaking} />
      {top?.(bump, setOpen)}
      <ListFrame tabs={tabs} tab={tab} onTab={setTab} labels={labels} q={q} onQ={setQ} count={docs.length}>
        <DocTable cols={cols[tab]} docs={docs} state={state} onOpen={(d) => setOpen(d.id)} onRetry={reload} empty={`No ${labels[tab].toLowerCase()} yet`} />
      </ListFrame>
      {open && <DocDrawer id={open} onClose={() => setOpen(null)} onChanged={changed} />}
      {making && <DocForm kind={making} onClose={() => setMaking(null)} onSaved={(d) => { setMaking(null); changed(); setOpen(d.id); }} />}
    </>
  );
}

const C = {
  no: (label = 'Number'): Col => ({ label, w: '110px', render: (d) => <b style={{ fontWeight: 500 }}>{d.no}</b> }),
  date: (label = 'Date'): Col => ({ label, w: '80px', render: (d) => day(d.date) }),
  party: (label: string): Col => ({ label, w: 'minmax(160px,1.4fr)', render: (d) => <Two a={d.partyName ?? '—'} b={d.lines?.map((l) => l.name).slice(0, 2).join(', ')} /> }),
  by: (label = 'Raised by'): Col => ({ label, w: 'minmax(120px,1fr)', render: (d) => d.byName ?? '—' }),
  total: (label = 'Amount'): Col => ({ label, w: '120px', align: 'right', render: (d) => inr(d.total) }),
  open: (label = 'Open'): Col => ({ label, w: '110px', align: 'right', render: (d) => (openAmount(d) ? inr(openAmount(d)) : '—') }),
  due: (): Col => ({ label: 'Due', w: '80px', render: (d) => day(d.due) }),
  status: (): Col => ({ label: 'Status', w: '130px', render: (d) => <StatusPill doc={d} /> }),
  ref: (label = 'From'): Col => ({ label, w: '100px', render: (d) => d.ref?.no ?? '—' }),
};

// ———————————————————————————————————————————— ERP home

function Bars({ months }: { months: ErpSummary['months'] }) {
  const max = Math.max(1, ...months.flatMap((m) => [m.income, m.spend]));
  const raw = max / 5, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw) ?? 10 * mag;
  const top = Math.ceil(max / step) * step;
  const W = 560, H = 220, L = 48, B = 26, T = 8, ch = H - B - T, gw = (W - L) / months.length;
  const y = (v: number) => T + ch - (v / top) * ch;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }} role="img" aria-label="Income and spend by month">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W} y1={y(t)} y2={y(t)} stroke="var(--line)" />
          <text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="10.5" fill="var(--ink-3)">{t ? (t >= 1e7 ? `${t / 1e7}Cr` : `${t / 1e5}L`) : '0'}</text>
        </g>
      ))}
      {months.map((m, i) => {
        const x = L + i * gw + gw * 0.2, bw = gw * 0.28;
        return (
          <g key={m.month}>
            <rect x={x} y={y(m.income)} width={bw} height={ch - (y(m.income) - T)} rx={4} fill="var(--accent)"><title>{`${monthName(m.month)} income ${inr(m.income)}`}</title></rect>
            <rect x={x + bw + 4} y={y(m.spend)} width={bw} height={ch - (y(m.spend) - T)} rx={4} fill="var(--line-2)"><title>{`${monthName(m.month)} spend ${inr(m.spend)}`}</title></rect>
            <text x={L + i * gw + gw / 2} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--ink-3)">{monthName(m.month).slice(0, 3)}</text>
          </g>
        );
      })}
    </svg>
  );
}

const legendDot = (c: string) => <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: c, marginRight: 6, verticalAlign: 'middle' }} />;

export function ErpHome() {
  const [s, setS] = useState<ErpSummary | null>(null);
  const [state, setState] = useState<LoadState>('loading');
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(() => { erpSummary().then((x) => { setS(x); setState('ready'); }).catch(() => setState('error')); }, []);
  useEffect(() => { load(); }, [load]);
  if (!s) return <ListPending state={state} onRetry={load} rows={4} />;
  const change = s.salesLastMonthToDate ? Math.round(((s.salesThisMonth - s.salesLastMonthToDate) / s.salesLastMonthToDate) * 100) : 0;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ ...TILES, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
        <SummaryCard label="Sales this month" value={inrShort(s.salesThisMonth)} sub={`${change >= 0 ? '+' : ''}${change}% on the same days last month`} />
        <SummaryCard label="Customers owe" value={inrShort(s.receivable)} sub={`${inrShort(s.overdue)} overdue`} />
        <SummaryCard label="We owe vendors" value={inrShort(s.payable)} sub={`${inrShort(s.payableThisWeek)} due within a week`} />
        <SummaryCard label="Stock value" value={inrShort(s.stockValue)} sub={`${s.lowStock} items below reorder level`} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
        <Card padded>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 10 }}>
            <div style={{ fontSize: 16, fontWeight: 600 }}>Income and spend</div>
            <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{legendDot('var(--accent)')}Sales {legendDot('var(--line-2)')}Materials, salaries, claims, expenses</div>
          </div>
          <Bars months={s.months} />
        </Card>
        <Card padded>
          <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 10 }}>Waiting on you</div>
          {s.waiting.length === 0 ? <div style={{ color: 'var(--ink-3)', fontSize: 13 }}>Nothing waiting.</div> : s.waiting.map((w, i) => (
            <div key={w.id} role="button" tabIndex={0} onClick={() => setOpen(w.id)} className="ds-row" style={{ ...TR('minmax(0,1fr) auto', i === s.waiting.length - 1), cursor: 'pointer' }}>
              <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{w.text}</span>
              <Pill label={w.kind === 'invoice' ? 'Chase' : w.kind === 'workorder' ? 'Short' : 'Decide'} tone={toneOf(w.tone)} />
            </div>
          ))}
        </Card>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
        <Card padded>
          <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 12 }}>Production</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
            {[['In production', s.production.inProgress], ['Planned', s.production.planned], ['Units made this month', s.production.madeThisMonth]].map(([l, v]) => (
              <div key={l as string}><div style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>{l}</div><div style={{ fontSize: 24, letterSpacing: '-.02em', fontVariantNumeric: 'tabular-nums' }}>{v}</div></div>
            ))}
          </div>
        </Card>
        <Card padded>
          <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 10 }}>Top customers, last 6 months</div>
          {s.topCustomers.map((c, i) => {
            const pct = s.topCustomers[0]?.amount ? (c.amount / s.topCustomers[0].amount) * 100 : 0;
            return (
              <div key={c.name} style={{ ...TR('minmax(0,1fr) 120px 110px', i === s.topCustomers.length - 1) }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>
                <span style={{ height: 6, borderRadius: 6, background: 'var(--surface-2)', overflow: 'hidden' }}><span style={{ display: 'block', height: '100%', width: `${pct}%`, background: 'var(--accent)', borderRadius: 6 }} /></span>
                <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{inrShort(c.amount)}</span>
              </div>
            );
          })}
        </Card>
      </div>
      {open && <DocDrawer id={open} onClose={() => setOpen(null)} onChanged={load} />}
    </div>
  );
}

// ———————————————————————————————————————————— Sales

type SalesTab = 'invoice' | 'quote' | 'salesorder' | 'challan' | 'receipt' | 'customer';
export function ErpSales() {
  const party = C.party('Customer');
  return (
    <TabbedDocs<SalesTab>
      tabs={['invoice', 'quote', 'salesorder', 'challan', 'receipt', 'customer']}
      labels={{ invoice: 'Invoices', quote: 'Quotes', salesorder: 'Sales orders', challan: 'Delivery challans', receipt: 'Payments received', customer: 'Customers' }}
      kindOf={{ invoice: 'invoice', quote: 'quote', salesorder: 'salesorder', challan: 'challan', receipt: 'receipt', customer: 'customer' }}
      newKinds={['invoice', 'quote', 'customer']}
      cols={{
        invoice: [C.no('Invoice'), party, C.date(), C.due(), C.total(), C.open('To receive'), C.status()],
        quote: [C.no('Quote'), party, C.date(), C.by('Prepared by'), C.total(), C.status()],
        salesorder: [C.no('Order'), party, C.date(), C.ref(), C.total(), C.status()],
        challan: [C.no('Challan'), party, C.date(), C.ref('Order'), { label: 'Warehouse', w: '90px', render: (d) => d.data?.warehouse ?? '—' }, C.status()],
        receipt: [C.no('Receipt'), party, C.date(), C.ref('Invoice'), { label: 'Mode', w: '120px', render: (d) => d.data?.mode ?? '—' }, C.total()],
        customer: [
          { label: 'Customer', w: 'minmax(180px,1.5fr)', render: (d) => <Two a={d.name} b={d.data?.contact} /> },
          { label: 'City', w: '120px', render: (d) => d.data?.city || '—' },
          { label: 'State', w: '120px', render: (d) => d.data?.state || '—' },
          { label: 'GSTIN', w: '150px', render: (d) => d.data?.gstin || '—' },
          { label: 'Credit', w: '80px', render: (d) => `${d.data?.creditDays ?? 30} days` },
        ],
      }}
    />
  );
}

// ———————————————————————————————————————————— Purchases

type BuyTab = 'po' | 'request' | 'grn' | 'bill' | 'vendorpayment' | 'expense' | 'vendor';
export function ErpPurchases() {
  const people = usePeople();
  const managerOf = (uid?: string) => {
    const m = people.find((p) => p.userId === uid)?.managerUserId;
    return people.find((p) => p.userId === m)?.name;
  };
  const party = C.party('Vendor');
  return (
    <TabbedDocs<BuyTab>
      tabs={['po', 'request', 'grn', 'bill', 'vendorpayment', 'expense', 'vendor']}
      labels={{ po: 'Purchase orders', request: 'Purchase requests', grn: 'Goods received', bill: 'Bills', vendorpayment: 'Payments made', expense: 'Expenses', vendor: 'Vendors' }}
      kindOf={{ po: 'po', request: 'request', grn: 'grn', bill: 'bill', vendorpayment: 'vendorpayment', expense: 'expense', vendor: 'vendor' }}
      newKinds={['po', 'request', 'vendor']}
      cols={{
        po: [C.no('PO'), party, C.by(), { label: 'Approver', w: 'minmax(110px,1fr)', render: (d) => d.data?.approvedBy ?? (d.status === 'awaiting_approval' ? managerOf(d.byUserId) ?? 'Admin' : '—') }, C.date(), C.total(), C.status()],
        request: [C.no('Request'), { label: 'Items', w: 'minmax(160px,1.4fr)', render: (d) => <Two a={d.lines?.map((l) => `${l.qty} ${l.name}`).join(', ')} b={d.data?.reason} /> }, C.by(), C.date(), C.total('Estimate'), C.status()],
        grn: [C.no('GRN'), party, C.date(), C.ref('PO'), { label: 'Warehouse', w: '90px', render: (d) => d.data?.warehouse ?? '—' }, C.status()],
        bill: [C.no('Bill'), party, C.date(), C.due(), C.total(), C.open('To pay'), C.status()],
        vendorpayment: [C.no('Payment'), party, C.date(), C.ref('Bill'), { label: 'Mode', w: '120px', render: (d) => d.data?.mode ?? '—' }, C.total()],
        expense: [C.no('Expense'), { label: 'Account', w: 'minmax(150px,1fr)', render: (d) => <Two a={d.data?.account} b={d.data?.note} /> }, { label: 'Paid to', w: 'minmax(120px,1fr)', render: (d) => d.partyName || '—' }, C.date(), C.total()],
        vendor: [
          { label: 'Vendor', w: 'minmax(180px,1.5fr)', render: (d) => <Two a={d.name} b={d.data?.contact} /> },
          { label: 'City', w: '120px', render: (d) => d.data?.city || '—' },
          { label: 'State', w: '120px', render: (d) => d.data?.state || '—' },
          { label: 'GSTIN', w: '150px', render: (d) => d.data?.gstin || '—' },
          { label: 'Credit', w: '80px', render: (d) => `${d.data?.creditDays ?? 30} days` },
        ],
      }}
    />
  );
}

// ———————————————————————————————————————————— Inventory

const stockOf = (d: ErpDoc) => Object.values((d.data?.stock ?? {}) as Record<string, number>).reduce((a, b) => a + Number(b || 0), 0);
function ReorderBar({ d }: { d: ErpDoc }) {
  const r = Number(d.data?.reorder ?? 0), q = stockOf(d);
  if (!r) return <span style={{ color: 'var(--ink-3)' }}>—</span>;
  const pct = Math.min(100, (q / (r * 3)) * 100), low = q < r;
  return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <span style={{ flex: 1, height: 6, borderRadius: 6, background: 'var(--surface-2)', overflow: 'hidden' }}><span style={{ display: 'block', height: '100%', width: `${pct}%`, background: low ? 'var(--p-red)' : 'var(--accent)', borderRadius: 6 }} /></span>
      {low && <Pill label="Low" tone={toneOf('bad')} />}
    </span>
  );
}

type StockTab = 'items' | 'raw' | 'finished' | 'moves' | 'warehouse';
export function ErpInventory() {
  const items = useErpList('item');
  const total = useMemo(() => items.docs.reduce((s, d) => s + stockOf(d) * Number(d.data?.cost ?? 0), 0), [items.docs]);
  const low = items.docs.filter((d) => Number(d.data?.reorder ?? 0) > 0 && stockOf(d) < Number(d.data?.reorder)).length;
  const itemCols: Col[] = [
    { label: 'Item', w: 'minmax(180px,1.6fr)', render: (d) => <Two a={d.name} b={d.data?.sku} /> },
    { label: 'Type', w: '110px', render: (d) => (d.data?.type === 'finished' ? 'Finished' : d.data?.type === 'consumable' ? 'Consumable' : 'Raw material') },
    { label: 'By warehouse', w: 'minmax(130px,1fr)', render: (d) => Object.entries((d.data?.stock ?? {}) as Record<string, number>).filter(([, q]) => q).map(([w, q]) => `${w}: ${q}`).join(' · ') || '—' },
    { label: 'In stock', w: '90px', align: 'right', render: (d) => `${stockOf(d)} ${d.data?.unit ?? ''}` },
    { label: 'Against reorder level', w: '170px', render: (d) => <ReorderBar d={d} /> },
    { label: 'Value', w: '110px', align: 'right', render: (d) => inr(stockOf(d) * Number(d.data?.cost ?? 0)) },
  ];
  return (
    <>
      <div style={{ ...TILES, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', marginBottom: 16 }}>
        <SummaryCard label="Stock value" value={inrShort(total)} sub="At cost" />
        <SummaryCard label="Items" value={items.docs.length} sub={`${items.docs.filter((d) => d.data?.type === 'finished').length} finished goods`} />
        <SummaryCard label="Below reorder level" value={low} sub="Raise a purchase request" />
      </div>
      <TabbedDocs<StockTab>
        tabs={['items', 'raw', 'finished', 'moves', 'warehouse']}
        labels={{ items: 'All items', raw: 'Raw materials', finished: 'Finished goods', moves: 'Stock moves', warehouse: 'Warehouses' }}
        kindOf={{ items: 'item', raw: 'item', finished: 'item', moves: 'stockmove', warehouse: 'warehouse' }}
        newKinds={['item', 'warehouse']}
        filters={{ raw: (d) => d.data?.type !== 'finished', finished: (d) => d.data?.type === 'finished' }}
        cols={{
          items: itemCols,
          raw: itemCols,
          finished: itemCols,
          moves: [
            C.date(),
            { label: 'Item', w: 'minmax(180px,1.5fr)', render: (d) => <Two a={d.name} b={d.data?.reason} /> },
            { label: 'Warehouse', w: '90px', render: (d) => d.data?.wh },
            C.ref('Document'),
            { label: 'Change', w: '90px', align: 'right', render: (d) => <span style={{ color: d.data?.qty > 0 ? 'var(--ok)' : 'var(--ink-2)' }}>{d.data?.qty > 0 ? '+' : ''}{d.data?.qty}</span> },
          ],
          warehouse: [
            { label: 'Warehouse', w: 'minmax(180px,1.5fr)', render: (d) => <Two a={d.name} b={d.no} /> },
            { label: 'City', w: '160px', render: (d) => d.data?.city || '—' },
          ],
        }}
      />
    </>
  );
}

// ———————————————————————————————————————————— Manufacturing

type MfgTab = 'workorder' | 'bom' | 'qc';
export function ErpManufacturing() {
  const people = usePeople();
  const names = (ids?: string[]) => (ids ?? []).map((u) => people.find((p) => p.userId === u)?.name?.split(' ')[0]).filter(Boolean).join(', ');
  return (
    <TabbedDocs<MfgTab>
      tabs={['workorder', 'bom', 'qc']}
      labels={{ workorder: 'Work orders', bom: 'Bills of materials', qc: 'Quality checks' }}
      kindOf={{ workorder: 'workorder', bom: 'bom', qc: 'qc' }}
      newKinds={['workorder']}
      top={(bump) => <ProductionTiles bump={bump} />}
      cols={{
        workorder: [
          C.no('Work order'),
          { label: 'Product', w: 'minmax(160px,1.3fr)', render: (d) => <Two a={d.data?.itemName} b={`${d.data?.qty} units${d.data?.salesOrder ? ` · for ${d.data.salesOrder}` : ''}`} /> },
          { label: 'Operators', w: 'minmax(140px,1.2fr)', render: (d) => names(d.data?.operators) || '—' },
          C.date('Start'),
          { label: 'Due', w: '80px', render: (d) => day(d.data?.due) },
          C.status(),
        ],
        bom: [
          { label: 'Product', w: 'minmax(180px,1.5fr)', render: (d) => <Two a={d.name} b={d.no} /> },
          { label: 'Parts', w: '80px', align: 'right', render: (d) => (d.data?.components ?? []).length },
          { label: 'Labour a unit', w: '110px', align: 'right', render: (d) => `${d.data?.labourHours ?? 0} h` },
          { label: 'Work centre', w: 'minmax(120px,1fr)', render: (d) => d.data?.workCentre || '—' },
        ],
        qc: [
          C.no('Check'), C.date(),
          { label: 'Stage', w: '90px', render: (d) => d.data?.stage },
          { label: 'Of', w: 'minmax(150px,1.3fr)', render: (d) => <Two a={d.partyName || '—'} b={d.ref?.no} /> },
          { label: 'Checked', w: '80px', align: 'right', render: (d) => d.data?.checked },
          { label: 'Rejected', w: '80px', align: 'right', render: (d) => d.data?.rejected },
          { label: 'Inspector', w: 'minmax(110px,1fr)', render: (d) => d.byName ?? '—' },
          C.status(),
        ],
      }}
    />
  );
}

function ProductionTiles({ bump }: { bump: number }) {
  const { docs } = useErpList(['workorder', 'qc'], '', bump);
  const wos = docs.filter((d) => d.kind === 'workorder'), qcs = docs.filter((d) => d.kind === 'qc' && d.data?.stage === 'Final');
  const checked = qcs.reduce((s, d) => s + Number(d.data?.checked ?? 0), 0), rejected = qcs.reduce((s, d) => s + Number(d.data?.rejected ?? 0), 0);
  const late = wos.filter((d) => d.status !== 'done' && d.data?.due && d.data.due < new Date().toISOString().slice(0, 10)).length;
  return (
    <div style={{ ...TILES, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', marginBottom: 16 }}>
      <SummaryCard label="In production" value={wos.filter((d) => d.status === 'in_progress').length} sub={`${wos.filter((d) => d.status === 'planned').length} planned`} />
      <SummaryCard label="Running late" value={late} sub="Past their due date" />
      <SummaryCard label="Units made" value={wos.filter((d) => d.status === 'done').reduce((s, d) => s + Number(d.data?.good ?? 0), 0)} sub="All finished work orders" />
      <SummaryCard label="First-pass yield" value={checked ? `${(((checked - rejected) / checked) * 100).toFixed(1)}%` : '—'} sub={`${rejected} of ${checked} rejected at the final check`} />
    </div>
  );
}

// ———————————————————————————————————————————— Accounts

function Rows({ rows, total, totalLabel }: { rows: { label: string; amount: number; from?: string }[]; total?: number; totalLabel?: string }) {
  return (
    <>
      {rows.map((r) => (
        <div key={r.label} style={TR('minmax(0,1fr) 130px', false)}>
          <Two a={r.label} b={r.from} />
          <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{r.amount < 0 ? `−${inr(-r.amount)}` : inr(r.amount)}</span>
        </div>
      ))}
      {total != null && (
        <div style={{ ...TR('minmax(0,1fr) 130px', true), fontWeight: 600 }}>
          <span>{totalLabel}</span><span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: total < 0 ? 'var(--bad)' : undefined }}>{total < 0 ? `−${inr(-total)}` : inr(total)}</span>
        </div>
      )}
    </>
  );
}

const cardHead = (t: string, sub?: string) => (
  <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 10, gap: 12 }}>
    <div style={{ fontSize: 16, fontWeight: 600 }}>{t}</div>{sub && <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{sub}</div>}
  </div>
);

export function ErpAccounts() {
  const [m, setM] = useState('');
  const [a, setA] = useState<ErpAccounts | null>(null);
  const [state, setState] = useState<LoadState>('loading');
  const [making, setMaking] = useState(false);
  const load = useCallback(() => { erpAccounts(m || undefined).then((x) => { setA(x); setState('ready'); }).catch(() => setState('error')); }, [m]);
  useEffect(() => { load(); }, [load]);
  return (
    <>
      <PageActions>
        <button type="button" className={btnClass('primary')} style={btn('primary')} onClick={() => setMaking(true)}><IconPlus size={14} /> New expense</button>
      </PageActions>
      {!a ? <ListPending state={state} onRetry={load} rows={6} /> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <SelectBox value={a.month} onChange={setM}>{a.months.map((x) => <option key={x} value={x}>{monthName(x)}</option>)}</SelectBox>
            <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>Salaries come from this month's pay run and claims from approved claims, so payroll and the books always agree.</span>
          </div>
          <div style={{ ...TILES, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
            <SummaryCard label="Sales" value={inrShort(a.pl[0]?.amount ?? 0)} sub={a.pl[0]?.from} />
            <SummaryCard label="Gross profit" value={inrShort(a.gross)} sub="Sales less raw materials" />
            <SummaryCard label="Net profit" value={inrShort(a.net)} sub="After salaries, claims and expenses" />
            <SummaryCard label="GST to pay" value={inrShort(a.gst.payable)} sub={`${inrShort(a.gst.output.total)} collected, ${inrShort(a.gst.input.total)} input credit`} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 16 }}>
            <Card padded>
              {cardHead('Profit and loss', monthName(a.month))}
              <Rows rows={a.pl} total={a.gross} totalLabel="Gross profit" />
              <div style={{ height: 8 }} />
              <Rows rows={[...a.people, ...a.other]} total={a.net} totalLabel="Net profit" />
            </Card>
            <Card padded>
              {cardHead('GST summary', monthName(a.month))}
              <div style={TH('minmax(0,1fr) 100px 100px')}><div /><div style={{ textAlign: 'right' }}>Output</div><div style={{ textAlign: 'right' }}>Input</div></div>
              {(['taxable', 'cgst', 'sgst', 'igst', 'total'] as const).map((k, i) => (
                <div key={k} style={{ ...TR('minmax(0,1fr) 100px 100px', i === 4), fontWeight: k === 'total' ? 600 : 400 }}>
                  <span>{{ taxable: 'Taxable value', cgst: 'CGST', sgst: 'SGST', igst: 'IGST', total: 'Total GST' }[k]}</span>
                  <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{inr(a.gst.output[k])}</span>
                  <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{inr(a.gst.input[k])}</span>
                </div>
              ))}
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 12px 0', fontWeight: 600 }}><span>Net GST payable</span><span style={{ fontVariantNumeric: 'tabular-nums' }}>{inr(a.gst.payable)}</span></div>
            </Card>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 16 }}>
            <Card padded>{cardHead('Customers owe, by age', 'Today')}<Rows rows={a.receivables} total={a.receivables.reduce((s, r) => s + r.amount, 0)} totalLabel="Total receivable" /></Card>
            <Card padded>{cardHead('We owe vendors, by age', 'Today')}<Rows rows={a.payables} total={a.payables.reduce((s, r) => s + r.amount, 0)} totalLabel="Total payable" /></Card>
          </div>
          <Card padded>
            {cardHead('Journals', monthName(a.month))}
            {a.journals.length === 0 ? <div style={{ color: 'var(--ink-3)', fontSize: 13 }}>No journals this month.</div> : a.journals.map((j) => (
              <div key={j.no} style={{ borderBottom: '1px solid var(--line)', padding: '12px 0' }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' }}>
                  <b style={{ fontWeight: 600 }}>{j.no}</b><span style={{ color: 'var(--ink-3)', fontSize: 13 }}>{day(j.date)} · {j.memo}</span>
                  <Pill label={`From ${j.from.toLowerCase()}`} tone={toneOf(j.from === 'Payroll' || j.from === 'Claims' ? 'ok' : 'mute')} />
                </div>
                {j.lines.map((l, i) => (
                  <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 120px 120px', gap: 12, fontSize: 13, padding: '2px 0', fontVariantNumeric: 'tabular-nums' }}>
                    <span style={{ paddingLeft: l.cr ? 24 : 0 }}>{l.account}</span><span style={{ textAlign: 'right' }}>{l.dr ? `Dr ${inr(l.dr)}` : ''}</span><span style={{ textAlign: 'right' }}>{l.cr ? `Cr ${inr(l.cr)}` : ''}</span>
                  </div>
                ))}
              </div>
            ))}
          </Card>
        </div>
      )}
      {making && <DocForm kind="expense" onClose={() => setMaking(false)} onSaved={() => { setMaking(false); load(); }} />}
    </>
  );
}

