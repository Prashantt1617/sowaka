// Reports › Monthly Costing › Enter expenses (features.monthlyCosting): bills entered one at a
// time per plant and head (with who sent it and a copy), or a whole sheet at once; then a
// cross-check of each plant and head against the month before, where a bill is OK'd before it
// counts or a reason is asked; and the month's bills, plant by head.
import { useCallback, useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { useStore } from '../store';
import { useAuth } from '../auth/AuthContext';
import { ApiError } from '../../services/http';
import { Card, EmptyRow, ListPending } from '../ui';
import type { LoadState } from '../ui';
import { btn, btnClass, cardTitle, fieldLabel, inp } from '../ds';
import { periodLabel } from '../period';
import { keyOf } from './sheetRead';
import {
  addCostingBill, costingBillFile, decideCostingBills, getCostingSetup, importCostingBills, listCostingBills, saveCostingSetup,
  type CostingBillRow, type MonthlyCosting as Month,
} from '../../services/monthlyCosting';

const num: CSSProperties = { textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const th: CSSProperties = { fontSize: 11.5, fontWeight: 600, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--ink-3)', padding: '10px 10px', textAlign: 'left', whiteSpace: 'nowrap' };
const td: CSSProperties = { padding: '11px 10px', borderTop: '1px solid var(--line)', fontSize: 13.5, color: 'var(--ink)' };
const plain = (paise: number) => (paise ? Math.round(paise / 100).toLocaleString('en-IN') : '–');
const lineName = (l: { machine: string; plant: string }) => (l.machine && l.machine.toLowerCase() !== l.plant.toLowerCase() ? `${l.plant} · ${l.machine}` : l.plant);
const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : fallback);
const select: CSSProperties = { ...inp, height: 44, borderRadius: 12, appearance: 'auto' };
const field: CSSProperties = { ...inp, height: 44, borderRadius: 12 };
const step = (n: number) => (
  <span style={{ width: 26, height: 26, borderRadius: '50%', background: 'var(--ink)', color: 'var(--surface)', display: 'inline-grid', placeItems: 'center', fontSize: 13, fontWeight: 600, flexShrink: 0 }}>{n}</span>
);

function ChangePill({ pct }: { pct: number | null }) {
  if (pct === null) return <span style={{ fontSize: 12, color: 'var(--ink-4)' }}>new</span>;
  const tone = pct > 10 ? { bg: 'var(--bad-bg)', fg: 'var(--bad)' } : pct > 0 ? { bg: 'var(--warn-bg)', fg: 'var(--warn)' } : { bg: 'var(--ok-bg)', fg: 'var(--ok)' };
  return <span style={{ fontSize: 12, fontWeight: 600, padding: '3px 9px', borderRadius: 99, background: tone.bg, color: tone.fg }}>{pct === 0 ? 'same' : `${pct > 0 ? '+' : '−'}${Math.abs(pct)}%`}</span>;
}

/** Bills out of a sheet: a Plant column and either a column per head (amounts in the cells) or Head and Amount columns. */
async function billsFromSheet(file: File, heads: string[]) {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(await file.arrayBuffer());
  const known = new Map(heads.map((h) => [keyOf(h), h]));
  for (const name of wb.SheetNames) {
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: '', raw: true });
    const at = aoa.slice(0, 30).findIndex((r) => r.some((c) => keyOf(c) === 'plant' || keyOf(c) === 'plants'));
    if (at < 0) continue;
    const head = aoa[at].map((c) => keyOf(c));
    const plantCol = head.findIndex((h) => h === 'plant' || h === 'plants');
    const headCol = head.findIndex((h) => h === 'head' || h === 'expense head');
    const amountCol = head.findIndex((h) => h === 'amount' || h.startsWith('amount '));
    const vendorCol = head.findIndex((h) => h.startsWith('vendor') || h === 'bill no');
    const figure = (v: unknown) => { const n = typeof v === 'number' ? v : Number(String(v).replace(/[,₹\s]/g, '')); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0; };
    const rows: { plant: string; head: string; amountPaise: number; vendor?: string }[] = [];
    for (const r of aoa.slice(at + 1)) {
      const plant = String(r[plantCol] ?? '').trim();
      if (!plant || /total/i.test(plant)) continue;
      if (headCol >= 0 && amountCol >= 0) {
        const amountPaise = figure(r[amountCol]);
        if (amountPaise) rows.push({ plant, head: String(r[headCol] ?? '').trim(), amountPaise, ...(vendorCol >= 0 ? { vendor: String(r[vendorCol] ?? '').trim() } : {}) });
      } else {
        head.forEach((h, j) => { const named = known.get(h); const amountPaise = named ? figure(r[j]) : 0; if (named && amountPaise) rows.push({ plant, head: named, amountPaise }); });
      }
    }
    if (rows.length) return rows;
  }
  throw new Error('No sheet with a Plant column and bill amounts under heads named as on Sowaka.');
}

export function BillsView({ period, data, onChanged }: { period: string; data: Month; onChanged: () => void }) {
  const { flash } = useStore();
  const lines = data.rows.map((r) => r.line).filter((l) => !l.removed);
  const heads = data.columns.filter((c) => c.group === 'bill' && !c.removed);
  const [lineId, setLineId] = useState('');
  const [columnId, setColumnId] = useState('');
  const [amount, setAmount] = useState('');
  const [vendor, setVendor] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  // The new expense category being typed, under the head picker.
  // Lines and heads, and the OK that makes an expense count, are a dashboard admin's.
  const approver = useAuth().user?.dashboardAdmin === true;
  const [addingHead, setAddingHead] = useState(false);
  const [newHead, setNewHead] = useState('');
  const [rows, setRows] = useState<CostingBillRow[]>([]);
  const [state, setState] = useState<LoadState>('loading');
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState('');
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    let live = true;
    listCostingBills(period).then((r) => { if (live) { setRows(r.rows); setState('ready'); } }).catch(() => { if (live) setState('error'); });
    return () => { live = false; };
  }, [period, attempt]);

  /** A new expense head, added to the company's list at once; it is then picked for the expense being typed. */
  const addHead = async () => {
    const name = newHead.replace(/\s+/g, ' ').trim();
    if (!name) return;
    setBusy(true);
    try {
      const setup = await getCostingSetup();
      const there = setup.columns.find((c) => c.name.toLowerCase() === name.toLowerCase() && c.group === 'bill');
      if (there) { flash(`${there.name} is already on the list`, 'error'); setColumnId(there.id); setAddingHead(false); setNewHead(''); return; }
      const saved = await saveCostingSetup({ lines: setup.lines.map((l) => ({ id: l.id, machine: l.machine, plant: l.plant })), columns: [...setup.columns.map((c) => ({ id: c.id, name: c.name, group: c.group, counts: c.counts })), { name, group: 'bill', counts: true }] });
      const made = saved.columns.find((c) => c.name.toLowerCase() === name.toLowerCase() && c.group === 'bill');
      flash(`${name} added`);
      onChanged();
      if (made) setColumnId(made.id);
      setAddingHead(false); setNewHead('');
    } catch (e) { flash(errorText(e, 'Could not add the category'), 'error'); } finally { setBusy(false); }
  };

  const paise = (() => { const t = amount.replace(/[,₹\s]/g, ''); return /^\d+(\.\d{1,2})?$/.test(t) && Number(t) > 0 ? Math.round(Number(t) * 100) : 0; })();
  const save = async () => {
    if (!lineId || !columnId || !paise) { flash('Pick the plant and head, and type the amount', 'error'); return; }
    setBusy(true);
    try {
      await addCostingBill({ period, lineId, columnId, amountPaise: paise, vendor }, file);
      flash('Expense saved: it counts once it is OK’d');
      setAmount(''); setVendor(''); setFile(null);
      reload();
    } catch (e) { flash(errorText(e, 'Could not save the expense'), 'error'); } finally { setBusy(false); }
  };
  const importSheet = async (f: File) => {
    setBusy(true);
    try {
      const bills = await billsFromSheet(f, heads.map((h) => h.name));
      const done = await importCostingBills(period, bills);
      flash(`${done.saved} expenses imported${done.skipped.length ? `, ${done.skipped.length} left out (${done.skipped.slice(0, 2).map((s) => s.reason).join('; ')})` : ''}`, done.skipped.length ? 'error' : undefined);
      reload();
    } catch (e) { flash(errorText(e, 'Could not import the sheet'), 'error'); } finally { setBusy(false); }
  };
  const decide = async (r: CostingBillRow, decision: 'ok' | 'ask') => {
    let question: string | undefined;
    if (decision === 'ask') {
      question = window.prompt(`What should ${r.plant} explain about ${r.head}?`, `${r.head} is ${r.changePct ?? 0}% above last month: why?`) ?? undefined;
      if (!question) return;
    }
    try {
      await decideCostingBills(period, r.lineId, r.columnId, decision, question);
      flash(decision === 'ok' ? `${r.plant} · ${r.head} OK’d: added to the costing` : 'Reason asked');
      reload();
      if (decision === 'ok') onChanged();
    } catch (e) { flash(errorText(e, 'Could not save that'), 'error'); }
  };
  const openCopy = async (id: string) => {
    try { window.open((await costingBillFile(id)).url, '_blank', 'noopener'); } catch (e) { flash(errorText(e, 'Could not open the copy'), 'error'); }
  };

  // Everything under a bill head this month: the bills entered here, and the figures already in the
  // costing (typed on the sheet or loaded from the company's own), each against the month before.
  const withBills = new Set(rows.map((r) => `${r.lineId}|${r.columnId}`));
  const counted: CostingBillRow[] = data.rows.flatMap((r) => heads.filter((c) => (r.amounts[c.id] ?? 0) > 0 && !withBills.has(`${r.line.id}|${c.id}`)).map((c) => {
    const now = r.amounts[c.id] ?? 0, was = r.previous?.amounts[c.id] ?? 0;
    return { lineId: r.line.id, columnId: c.id, machine: r.line.machine, plant: r.line.plant, head: c.name, thisMonthPaise: now, lastMonthPaise: was, waitingPaise: 0, changePct: was > 0 ? Math.round(((now - was) / was) * 1000) / 10 : null, status: 'ok' as const, question: null, bills: [] };
  })).sort((a, b) => (b.changePct ?? -Infinity) - (a.changePct ?? -Infinity) || b.thisMonthPaise - a.thisMonthPaise);
  const all = [...rows, ...counted];

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(300px, 380px) minmax(0, 1fr)', gap: 16, alignItems: 'start' }}>
      <Card padded>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <h2 style={{ ...cardTitle, display: 'flex', alignItems: 'center', gap: 10 }}>{step(1)} Add an expense</h2>
          <label style={fieldLabel}>MONTH<input readOnly value={periodLabel(period)} style={{ ...field, color: 'var(--ink-2)' }} /></label>
          <label style={fieldLabel}>PLANT
            <select value={lineId} onChange={(e) => setLineId(e.target.value)} style={select}>
              <option value="">Pick a plant</option>
              {lines.map((l) => <option key={l.id} value={l.id}>{lineName(l)}</option>)}
            </select>
          </label>
          <label style={fieldLabel}>EXPENSE HEAD
            <select value={columnId} onChange={(e) => setColumnId(e.target.value)} style={select}>
              <option value="">Pick a head</option>
              {heads.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          {!approver ? null : addingHead ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: -6 }}>
              <input autoFocus value={newHead} maxLength={60} onChange={(e) => setNewHead(e.target.value)} placeholder="New expense category" aria-label="New expense category"
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addHead(); } if (e.key === 'Escape') { setAddingHead(false); setNewHead(''); } }} style={{ ...field, flex: 1, minWidth: 0 }} />
              <button type="button" disabled={busy || !newHead.trim()} onClick={() => void addHead()} className={btnClass('primary')} style={{ ...btn('primary'), opacity: busy || !newHead.trim() ? 0.6 : 1 }}>Add</button>
              <button type="button" disabled={busy} onClick={() => { setAddingHead(false); setNewHead(''); }} className={btnClass()} style={btn()}>Cancel</button>
            </div>
          ) : (
            <button type="button" disabled={busy} onClick={() => setAddingHead(true)} style={{ alignSelf: 'flex-start', border: 0, background: 'none', padding: 0, marginTop: -6, font: 'inherit', fontSize: 13, fontWeight: 500, color: 'var(--accent)', cursor: busy ? 'default' : 'pointer' }}>+ Add new expense category</button>
          )}
          <label style={fieldLabel}>AMOUNT (₹)<input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="1,37,200" style={{ ...field, ...num, textAlign: 'left' }} /></label>
          <label style={fieldLabel}>VENDOR / BILL NO.<input value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="Landlord, Nov rent · R-1126" style={field} /></label>
          <label style={fieldLabel}>BILL COPY
            <span style={{ ...field, display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', color: file ? 'var(--ink)' : 'var(--ink-4)' }}>
              {file ? file.name : 'Attach a PDF or photo'}
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden><path d="m21 11-8.6 8.6a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9" /></svg>
              <input type="file" accept=".pdf,image/*" style={{ display: 'none' }} onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ''; }} />
            </span>
          </label>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" disabled={busy} onClick={() => void save()} className={btnClass('primary')} style={{ ...btn('primary'), opacity: busy ? 0.6 : 1 }}>Save expense</button>
            <label className={btnClass()} style={{ ...btn(), cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1 }}>
              Import all from Excel
              <input type="file" accept=".xlsx,.xls,.csv" disabled={busy} style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importSheet(f); }} />
            </label>
          </div>
        </div>
      </Card>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
        <Card padded>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h2 style={{ ...cardTitle, display: 'flex', alignItems: 'center', gap: 10 }}>{step(2)} Cross-check before it counts</h2>
            {state !== 'ready' ? <ListPending state={state} errorText="The expenses could not be loaded." onRetry={reload} rows={4} cols={6} avatar={false} rowHeight={44} />
              : all.length === 0 ? <EmptyRow text={`No expenses for ${periodLabel(period)} yet.`} />
              : (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 640 }}>
                    <thead><tr>
                      <th style={th}>Plant</th><th style={th}>Head</th><th style={{ ...th, textAlign: 'right' }}>This month</th><th style={{ ...th, textAlign: 'right' }}>Last month</th><th style={{ ...th, textAlign: 'center' }}>Change</th><th style={{ ...th, textAlign: 'right' }}>Decision</th>
                    </tr></thead>
                    <tbody>
                      {all.map((r) => {
                        const key = `${r.lineId}|${r.columnId}`;
                        return [
                          <tr key={key}>
                            <td style={{ ...td, fontWeight: 600 }}>
                              <button type="button" onClick={() => setOpen(open === key ? '' : key)} style={{ border: 0, background: 'none', padding: 0, font: 'inherit', fontWeight: 600, color: 'var(--ink)', cursor: 'pointer', textAlign: 'left' }}>
                                {r.plant}{r.bills.length > 0 && <span style={{ fontWeight: 400, fontSize: 12, color: 'var(--ink-3)', marginLeft: 6 }}>{r.bills.length} {r.bills.length === 1 ? 'expense' : 'expenses'}</span>}
                              </button>
                            </td>
                            <td style={td}>{r.head}</td>
                            <td style={{ ...td, ...num }}>{plain(r.thisMonthPaise)}</td>
                            <td style={{ ...td, ...num, color: 'var(--ink-3)' }}>{plain(r.lastMonthPaise)}</td>
                            <td style={{ ...td, textAlign: 'center' }}><ChangePill pct={r.changePct} /></td>
                            <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>
                              {r.status === 'ok'
                                ? <span style={{ fontSize: 12, fontWeight: 600, padding: '3px 9px', borderRadius: 99, background: 'var(--ok-bg)', color: 'var(--ok)' }}>{r.bills.length ? 'OK’d ✓' : 'In costing ✓'}</span>
                                : <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                                    {r.status === 'asked' && <span title={r.question ?? ''} style={{ fontSize: 12, color: 'var(--warn)' }}>Asked</span>}
                                    {approver && <button type="button" onClick={() => void decide(r, 'ok')} className={btnClass()} style={btn('secondary', 'sm')}>OK</button>}
                                    {approver && r.status === 'pending' && <button type="button" onClick={() => void decide(r, 'ask')} className={btnClass()} style={btn('secondary', 'sm')}>Ask reason</button>}
                                    {!approver && r.status === 'pending' && <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>Waiting for an admin’s OK</span>}
                                  </span>}
                            </td>
                          </tr>,
                          open === key && r.bills.length > 0 && (
                            <tr key={`${key}-bills`}><td colSpan={6} style={{ padding: '4px 10px 12px', background: 'var(--surface-2)' }}>
                              {r.question && <div style={{ fontSize: 12.5, color: 'var(--warn)', padding: '6px 0' }}>Asked: {r.question}</div>}
                              {r.bills.map((b) => (
                                <div key={b.id} style={{ display: 'flex', gap: 12, alignItems: 'center', fontSize: 13, padding: '6px 0' }}>
                                  <span style={{ ...num, minWidth: 90 }}>₹{plain(b.amountPaise)}</span>
                                  <span style={{ flex: 1, minWidth: 0, color: 'var(--ink-2)' }}>{b.vendor || (b.imported ? 'From a sheet' : '–')}</span>
                                  {b.file && <button type="button" onClick={() => void openCopy(b.id)} style={{ border: 0, background: 'none', color: 'var(--accent)', cursor: 'pointer', font: 'inherit' }}>{b.file.name}</button>}
                                  <span style={{ color: 'var(--ink-3)', fontSize: 12 }}>{b.createdByName}{b.status === 'ok' && b.decidedByName ? ` · OK’d by ${b.decidedByName}` : ''}</span>
                                </div>
                              ))}
                            </td></tr>
                          ),
                        ];
                      })}
                    </tbody>
                  </table>
                </div>
              )}
          </div>
        </Card>

      </div>
    </div>
  );
}
