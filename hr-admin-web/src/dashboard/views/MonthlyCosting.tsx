// Payroll › Monthly Costing (features.monthlyCosting): what a month cost line by line,
// where a line is a machine at a plant and the columns are the company's own (payroll
// figures and bills). The month's total and what stands out first, then the split, the
// lines as bars, and the sheet itself: every figure, the change on the month before,
// production and cost per kg, and who passed ("OK'd") each line. Figures are typed on
// the sheet; lines and columns are made in the set-up dialog. A company with many
// columns (a head per team, contractor and expense) reads the sheet the other way up:
// heads down the side, lines across.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useStore } from '../store';
import { ApiError } from '../../services/http';
import { Card, EmptyRow, ListPending, Pill, SelectBox, SummaryCard, Th } from '../ui';
import type { LoadState } from '../ui';
import { btn, btnClass, cardTitle, cellName, inp, TH, TILES, toolbar, TR } from '../ds';
import { IconDownload, IconPlus } from '../icons';
import { periodLabel } from '../period';
import { setLeaveGuard } from '../pageHead';
import * as L from './look';
import { PlantLink } from './plantRegister';
import { monthFrom, monthInput } from './ManpowerCosting';
import { CostSheet } from './MonthlyCostingSheet';
import { BillsView } from './MonthlyCostingBills';
import {
  checkCostingLine, getCostingSetup, getMonthlyCosting, saveCostingSetup, saveMonthlyCosting,
  type CostingColumn, type CostingRow, type CostingSetupInput, type MonthlyCosting as Month,
  type PayrollCheck,
} from '../../services/monthlyCosting';

const PAYROLL_COLOUR = 'var(--p-blue)';
const PAYROLL_COLOURS = [PAYROLL_COLOUR, 'var(--p-purple)', 'var(--hi)'];
const BILL_COLOURS = ['var(--p-orange)', 'var(--p-green)', 'var(--p-yellow)', 'var(--p-red)', 'var(--ink-3)', 'var(--p-yellow-ink)', 'var(--ink-2)'];
const BILLS_COLOUR = 'var(--p-orange)';
const PART_COLOURS = ['var(--p-blue)', 'var(--p-orange)', 'var(--p-purple)', 'var(--p-green)', 'var(--p-yellow)', 'var(--p-red)', 'var(--hi)', 'var(--ink-2)'];
const OK_TONE = { bg: 'var(--ok-bg)', fg: 'var(--ok)' };
const WARN_TONE = { bg: 'var(--warn-bg)', fg: 'var(--warn)' };

const rupees = (paise: number) => Math.round(paise / 100);
/** Whole rupees, grouped the Indian way; nothing is a dash. */
const money = (paise: number) => (paise ? `₹${rupees(paise).toLocaleString('en-IN')}` : '–');
/** The same without the rupee sign: the sheet's cells, where every figure is rupees. */
const plain = (paise: number) => (paise ? rupees(paise).toLocaleString('en-IN') : '–');
const perKgText = (v: number | null) => (v === null ? '–' : `₹${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const share = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 1000) / 10}%` : '0%');
/** "Roll forming · P-1"; a line whose machine and plant are the same word (Work Shop) says it once. */
const lineName = (l: { machine: string; plant: string }) => (l.machine && l.machine.toLowerCase() !== l.plant.toLowerCase() ? `${l.machine} · ${l.plant}` : l.plant);
const typed = (paise: number | undefined) => (paise ? String(paise / 100) : '');
/** What is in a box as paise: '' is nothing (0), null is not an amount. */
const paiseOf = (text: string): number | null => {
  const t = text.replace(/[,₹\s]/g, '');
  if (t === '') return 0;
  return /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : null;
};
/** Production as typed, tonnes: '' is none (0), null is not a figure. */
const tonnesOf = (text: string): number | null => {
  const t = text.replace(/[,\s]/g, '');
  if (t === '') return 0;
  return /^\d+(\.\d{1,3})?$/.test(t) ? Number(t) : null;
};
/** "+12%" on the month before; null when there is nothing to compare with. */
const change = (now: number, was: number) => (was > 0 ? Math.round(((now - was) / was) * 1000) / 10 : null);
const changeText = (pct: number) => `${pct > 0 ? '▲' : pct < 0 ? '▼' : ''} ${Math.abs(pct)}%`.trim();
const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
const num: CSSProperties = { textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const scrim: CSSProperties = { position: 'fixed', inset: 0, zIndex: 70, background: 'var(--scrim)', display: 'grid', placeItems: 'center', padding: 16 };
/** The sheet has many columns: they sit closer than the kit's tables, and the line's name stays put while the rest scrolls. */
const GAP = 14;
const pinned = (background: string): CSSProperties => ({ position: 'sticky', left: 0, zIndex: 1, background, alignSelf: 'stretch', display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, margin: '-10px 0 -10px -12px', padding: '10px 6px 10px 12px' });
const LEAVE = 'Leave without saving the figures you typed?';
/** Which way up this browser last read the sheet. */
const SHEET_KEY = 'sowaka.monthlyCosting.view';
/** The breakdown names this many columns; the rest are one "Other" part. */
const MOST_PARTS = 9;

export function MonthlyCosting() {
  const { viewParam } = useStore();
  const [period, setPeriod] = useState(() => monthFrom(viewParam));
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    setLeaveGuard(dirty ? () => window.confirm(LEAVE) : null);
    return () => setLeaveGuard(null);
  }, [dirty]);
  const pick = (month: string) => {
    if (!month || (dirty && !window.confirm(LEAVE))) return;
    setDirty(false);
    setPeriod(month);
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <div style={toolbar}>
        <input type="month" aria-label="Month" value={period} onChange={(e) => pick(e.target.value)} className="ds-inp" style={monthInput} />
      </div>
      <MonthView key={period} period={period} onDirty={setDirty} />
    </div>
  );
}

/** What stands out in the month, said in sentences: the biggest line, the biggest bill, the moves on last month, cost per kg, what is not passed. */
function standsOut(d: Month): string[] {
  const out: string[] = [];
  const t = d.totals;
  const rows = d.rows.filter((r) => r.totalPaise > 0);
  if (rows.length === 0) return out;
  if (d.previousPeriod && t.previousTotalPaise > 0) {
    const pct = change(t.totalPaise, t.previousTotalPaise)!;
    out.push(pct === 0 ? `The month cost the same as ${periodLabel(d.previousPeriod)}: ${money(t.totalPaise)}.` : `The month cost ${Math.abs(pct)}% ${pct > 0 ? 'more' : 'less'} than ${periodLabel(d.previousPeriod)}: ${money(t.previousTotalPaise)} then, ${money(t.totalPaise)} now.`);
  }
  const top = [...rows].sort((a, b) => b.totalPaise - a.totalPaise)[0];
  out.push(`${lineName(top.line)} cost the most: ${money(top.totalPaise)}, ${share(top.totalPaise, t.totalPaise)} of the month.`);
  const bills = d.columns.filter((c) => c.group === 'bill' && c.counts && (t.amounts[c.id] ?? 0) > 0).sort((a, b) => t.amounts[b.id] - t.amounts[a.id]);
  if (bills.length) {
    const b = bills[0];
    const most = [...d.rows].sort((x, y) => (y.amounts[b.id] ?? 0) - (x.amounts[b.id] ?? 0))[0];
    out.push(`${b.name} is the largest expense: ${money(t.amounts[b.id])}, ${share(t.amounts[b.id], t.billsPaise)} of all expenses. ${lineName(most.line)} has the most of it, ${money(most.amounts[b.id] ?? 0)}.`);
  }
  if (t.totalPaise > 0 && t.billsPaise > 0) out.push(`Expenses are ${share(t.billsPaise, t.totalPaise)} of the cost and payroll ${share(t.payrollPaise, t.totalPaise)}.`);
  // The figures that rose most on the month before, by amount.
  if (d.previousPeriod) {
    const rises = d.rows.flatMap((r) => d.columns.filter((c) => c.counts).map((c) => ({ r, c, now: r.amounts[c.id] ?? 0, was: r.previous?.amounts[c.id] ?? 0 })))
      .filter((x) => x.was > 0 && x.now > x.was)
      .sort((a, b) => (b.now - b.was) - (a.now - a.was))
      .slice(0, 3);
    for (const x of rises) out.push(`${x.c.name} at ${lineName(x.r.line)} is up ${change(x.now, x.was)}%: ${money(x.was)} to ${money(x.now)}.`);
  }
  const kg = d.rows.filter((r) => r.perKg !== null).sort((a, b) => b.perKg! - a.perKg!);
  if (kg.length >= 2) out.push(`Cost per kg is highest at ${lineName(kg[0].line)} (${perKgText(kg[0].perKg)}) and lowest at ${lineName(kg[kg.length - 1].line)} (${perKgText(kg[kg.length - 1].perKg)}).`);
  const open = rows.filter((r) => !r.checked).length;
  if (open > 0) out.push(`${open} of ${rows.length} ${rows.length === 1 ? 'line' : 'lines'} ${open === 1 ? 'is' : 'are'} not OK’d yet.`);
  return out;
}

function MonthView({ period, onDirty }: { period: string; onDirty: (dirty: boolean) => void }) {
  const { flash } = useStore();
  const [data, setData] = useState<Month | null>(null);
  const [state, setState] = useState<LoadState>('loading');
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  // What is typed and not yet saved: "lineId|columnId" (or "lineId|#t" for production) to the box's text.
  const [edits, setEdits] = useState<Map<string, string>>(new Map());
  const [saving, setSaving] = useState(false);
  const [busyLine, setBusyLine] = useState('');
  const [setup, setSetup] = useState(false);
  const [tab, setTab] = useState<'costing' | 'bills'>('costing');
  const [showCols, setShowCols] = useState(false);
  const [way, setWay] = useState<'sheet' | 'summary' | 'lines' | 'heads'>(() => {
    const kept = window.localStorage.getItem(SHEET_KEY);
    return kept === 'summary' || kept === 'lines' || kept === 'heads' ? kept : 'sheet';
  });

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    let live = true;
    getMonthlyCosting(period)
      .then((d) => { if (live) { setData(d); setEdits(new Map()); setState('ready'); } })
      .catch(() => { if (live) setState('error'); });
    return () => { live = false; };
  }, [period, attempt]);

  const changes = useMemo(() => {
    const rows = new Map((data?.rows ?? []).map((r) => [r.line.id, r]));
    return [...edits].map(([key, text]) => {
      const [lineId, columnId] = key.split('|');
      const row = rows.get(lineId);
      return columnId === '#t'
        ? { lineId, columnId, value: tonnesOf(text), was: row?.productionTonnes ?? 0 }
        : { lineId, columnId, value: paiseOf(text), was: row?.amounts[columnId] ?? 0 };
    }).filter((c) => c.value !== c.was);
  }, [edits, data]);
  const bad = changes.some((c) => c.value === null);
  const dirty = changes.length > 0;
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);

  const save = async () => {
    setSaving(true);
    try {
      const rows = new Map<string, { lineId: string; amounts: Record<string, number | null>; productionTonnes?: number | null }>();
      for (const c of changes) {
        const row = rows.get(c.lineId) ?? { lineId: c.lineId, amounts: {} };
        if (c.columnId === '#t') row.productionTonnes = c.value || null; else row.amounts[c.columnId] = c.value || null;
        rows.set(c.lineId, row);
      }
      const done = await saveMonthlyCosting(period, [...rows.values()]);
      flash(`Figures saved for ${done.saved} ${done.saved === 1 ? 'line' : 'lines'}`);
      setEditing(false);
      reload();
    } catch (e) {
      flash(errorText(e, 'Could not save the figures'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const pass = async (row: CostingRow, checked: boolean) => {
    if (!checked && !window.confirm(`Take back the OK on ${lineName(row.line)}?`)) return;
    setBusyLine(row.line.id);
    try {
      await checkCostingLine(period, row.line.id, checked);
      reload();
    } catch (e) {
      flash(errorText(e, 'Could not save that'), 'error');
    } finally {
      setBusyLine('');
    }
  };

  if (state !== 'ready' || !data) {
    return <Card padded><ListPending state={state} errorText="The costing could not be loaded." onRetry={reload} rows={6} cols={6} avatar={false} rowHeight={46} /></Card>;
  }

  const setupDialog = setup && <SetupDialog onClose={() => setSetup(false)} onSaved={() => { setSetup(false); reload(); }} />;
  if (!data.setUp && data.rows.length === 0) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Card padded>
        <EmptyRow text="Monthly costing is not set up yet. Add your lines (a machine at a plant) and the columns you cost them under." />
        <div style={{ display: 'flex', justifyContent: 'center', paddingBottom: 12 }}>
          <button type="button" onClick={() => setSetup(true)} className={btnClass('primary')} style={btn('primary')}><IconPlus /> Set up lines and columns</button>
        </div>
        {setupDialog}
      </Card>
      </div>
    );
  }

  const t = data.totals;
  const cols = data.columns;
  const counting = cols.filter((c) => c.counts);
  const hasLast = data.previousPeriod !== null;
  const anyFigures = t.totalPaise > 0 || cols.some((c) => (t.amounts[c.id] ?? 0) > 0);
  const withFigures = data.rows.filter((r) => r.totalPaise > 0).length;
  const notes = standsOut(data);
  // The breakdown names every column while they are few; past that, the largest, and the rest as one part.
  const sized = counting.map((c) => ({ c, paise: t.amounts[c.id] ?? 0 }));
  const named = sized.length <= MOST_PARTS ? sized : [...sized].sort((a, b) => b.paise - a.paise).slice(0, MOST_PARTS - 1).filter((x) => x.paise > 0);
  const rest = sized.filter((x) => !named.includes(x) && x.paise > 0);
  let pay = 0, bill = 0;
  const folded = sized.length > MOST_PARTS;
  // Few columns: payroll in the blues, bills in the warm colours. Folded to the largest: one colour each.
  const parts = named.map(({ c, paise }, i) => ({ key: c.id, name: c.name, paise, colour: folded ? PART_COLOURS[i % PART_COLOURS.length] : c.group === 'payroll' ? PAYROLL_COLOURS[pay++ % PAYROLL_COLOURS.length] : BILL_COLOURS[bill++ % BILL_COLOURS.length] }));
  if (rest.length) parts.push({ key: '#rest', name: `${rest.length} other ${rest.length === 1 ? 'column' : 'columns'}`, paise: rest.reduce((sum, x) => sum + x.paise, 0), colour: 'var(--ink-4)' });
  const most = Math.max(1, ...data.rows.map((r) => r.totalPaise));
  // Production and cost per kg take their columns once a line has production, or while figures are being typed.
  const showKg = editing || t.productionTonnes > 0;
  const box = editing ? 96 : 76;
  // The full sheet, read: only the lines and columns that hold a figure this month. Typing shows them all.
  const sheetCols = editing ? cols : cols.filter((c) => (t.amounts[c.id] ?? 0) > 0);
  const sheetRows = editing ? data.rows : data.rows.filter((r) => r.totalPaise > 0 || r.productionTonnes || sheetCols.some((c) => (r.amounts[c.id] ?? 0) > 0));
  // Plant wise opens on the totals alone; "View columns" (or typing figures) brings every column in.
  const linesCols = editing || showCols ? sheetCols : [];
  const grid = `170px minmax(92px,1fr) ${linesCols.map(() => `minmax(${box}px,1fr)`).join(' ')} ${hasLast ? '70px ' : ''}${showKg ? `minmax(${box}px,.9fr) 66px ` : ''}72px`;
  const minWidth = 170 + linesCols.length * box + 92 + (hasLast ? 70 : 0) + (showKg ? box + 66 : 0) + 72 + (linesCols.length + 2 + (hasLast ? 1 : 0) + (showKg ? 2 : 0)) * GAP + 24;
  const boxOf = (lineId: string, columnId: string, saved: string) => edits.get(`${lineId}|${columnId}`) ?? saved;
  const setBox = (lineId: string, columnId: string, text: string) => setEdits((was) => new Map(was).set(`${lineId}|${columnId}`, text));
  const boxStyle = (invalid: boolean, changed: boolean): CSSProperties => ({ ...inp, height: 34, padding: '0 8px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', ...(invalid ? { borderColor: 'var(--bad)', background: 'var(--bad-bg)' } : changed ? { borderColor: 'var(--accent)' } : null) });
  const stopEditing = () => { if (dirty && !window.confirm(LEAVE)) return; setEdits(new Map()); setEditing(false); };
  // More columns than lines reads better with the columns down the side, until someone picks.
  // The sheet opens as a summary: a line to a row, its columns behind a click. Figures are typed on the full
  // sheet, the way up that fits (more columns than lines: columns down the side).
  const view = editing && (way === 'summary' || way === 'sheet') ? (cols.length > data.rows.length ? 'heads' : 'lines') : way;
  const headsDown = view === 'heads';
  const turn = (to: 'sheet' | 'summary' | 'lines' | 'heads') => { window.localStorage.setItem(SHEET_KEY, to); setWay(to); };
  /** A line's sums as they stand, counting what is typed and not saved. */
  const sumsOf = (r: CostingRow) => {
    if (!editing) return { payroll: r.payrollPaise, bills: r.billsPaise, total: r.totalPaise };
    let payroll = 0, bills = 0;
    for (const c of counting) {
      const paise = paiseOf(boxOf(r.line.id, c.id, typed(r.amounts[c.id]))) ?? 0;
      if (c.group === 'payroll') payroll += paise; else bills += paise;
    }
    return { payroll, bills, total: payroll + bills };
  };
  const okCell = (r: CostingRow) => (r.checked
    ? <button type="button" disabled={editing || busyLine === r.line.id} title={`${r.checked.name || 'Checked'} · ${dayOf(r.checked.at)}`} onClick={() => void pass(r, false)} style={{ border: 0, padding: 0, background: 'none', cursor: editing ? 'default' : 'pointer' }}><Pill label="OK’d" tone={OK_TONE} dot={false} /></button>
    : r.totalPaise > 0 || r.productionTonnes
      ? <button type="button" disabled={editing || busyLine === r.line.id} onClick={() => void pass(r, true)} className={btnClass()} style={{ ...btn('secondary', 'sm'), opacity: editing ? 0.55 : 1 }}>OK</button>
      : <span style={{ color: 'var(--ink-4)' }}>–</span>);
  const amountCell = (r: CostingRow, c: CostingColumn) => {
    if (!editing || r.line.removed || c.removed) return <span key={`${r.line.id}|${c.id}`} style={{ ...num, color: c.counts ? 'var(--ink)' : 'var(--ink-3)' }}>{plain(r.amounts[c.id] ?? 0)}</span>;
    const text = boxOf(r.line.id, c.id, typed(r.amounts[c.id]));
    const now = paiseOf(text);
    return <input key={`${r.line.id}|${c.id}`} inputMode="decimal" aria-label={`${c.name} for ${lineName(r.line)}`} aria-invalid={now === null} value={text} placeholder="0" onChange={(e) => setBox(r.line.id, c.id, e.target.value)} className="ds-inp" style={boxStyle(now === null, now !== (r.amounts[c.id] ?? 0))} />;
  };
  const tonnesCell = (r: CostingRow) => {
    if (!editing || r.line.removed) return <span key={r.line.id} style={num}>{r.productionTonnes ? r.productionTonnes.toLocaleString('en-IN') : '–'}</span>;
    const text = boxOf(r.line.id, '#t', r.productionTonnes ? String(r.productionTonnes) : '');
    return <input key={r.line.id} inputMode="decimal" aria-label={`Production in tonnes for ${lineName(r.line)}`} aria-invalid={tonnesOf(text) === null} value={text} placeholder="0" onChange={(e) => setBox(r.line.id, '#t', e.target.value)} className="ds-inp" style={boxStyle(tonnesOf(text) === null, tonnesOf(text) !== (r.productionTonnes ?? 0))} />;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 20, fontWeight: 600, letterSpacing: '-.01em', color: 'var(--ink)' }}>{tab === 'bills' ? 'Entering the expenses' : 'Monthly costing for the month of'} {periodLabel(period)}</span>
        <div role="group" aria-label="Monthly costing" style={L.seg}>
          <button type="button" aria-pressed={tab === 'costing'} onClick={() => setTab('costing')} style={L.segBtn(tab === 'costing')}>Costing</button>
          <button type="button" aria-pressed={tab === 'bills'} disabled={dirty} onClick={() => setTab('bills')} style={L.segBtn(tab === 'bills')}>Enter expenses</button>
        </div>
        {withFigures > 0 && <Pill label={`${t.checked} of ${withFigures} lines OK’d`} tone={t.checked >= withFigures ? OK_TONE : WARN_TONE} />}
        <div style={{ flex: 1 }} />
        {tab === 'costing' && editing && <button type="button" disabled={dirty} onClick={() => setSetup(true)} className={btnClass()} style={{ ...btn(), opacity: dirty ? 0.55 : 1 }}>Lines and columns</button>}
        <button type="button" disabled={!anyFigures} onClick={() => { void exportMonth(data).catch(() => flash('Could not make the sheet', 'error')); }} className={btnClass()} style={{ ...btn(), opacity: anyFigures ? 1 : 0.55 }}><IconDownload stroke="currentColor" /> Export (Excel)</button>
        {editing
          ? <button type="button" onClick={stopEditing} className={btnClass()} style={btn()}>Stop editing</button>
          : <button type="button" onClick={() => setEditing(true)} className={btnClass('primary')} style={btn('primary')}>Enter figures</button>}
      </div>

      {tab === 'bills' && <BillsView period={period} data={data} onChanged={reload} />}
      {tab === 'costing' && !anyFigures && (
      <Card padded>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <h2 style={cardTitle}>Costing sheet (₹)</h2>
            <div style={{ flex: 1 }} />
            {view === 'lines' && !editing && <button type="button" aria-pressed={showCols} onClick={() => setShowCols(!showCols)} className={btnClass()} style={btn()}>{showCols ? 'Hide columns' : 'View columns'}</button>}
            <div role="group" aria-label="Sheet layout" style={L.seg}>
              {!editing && <button type="button" aria-pressed={view === 'sheet'} onClick={() => turn('sheet')} style={L.segBtn(view === 'sheet')}>Sheet</button>}
              {!editing && <button type="button" aria-pressed={view === 'summary'} onClick={() => turn('summary')} style={L.segBtn(view === 'summary')}>Summary</button>}
              <button type="button" aria-pressed={view === 'lines'} onClick={() => turn('lines')} style={L.segBtn(view === 'lines')}>Plant wise</button>
              <button type="button" aria-pressed={view === 'heads'} onClick={() => turn('heads')} style={L.segBtn(view === 'heads')}>Expense wise</button>
            </div>
          </div>
          {view === 'sheet' ? (
            <CostSheet data={data} />
          ) : view === 'summary' ? (
            <Summary data={data} hasLast={hasLast} okCell={okCell} />
          ) : headsDown ? (
            <HeadsDown data={data} editing={editing} showKg={showKg} hasLast={hasLast} box={box} sumsOf={sumsOf} amountCell={amountCell} tonnesCell={tonnesCell} okCell={okCell} boxOf={boxOf} />
          ) : (
          <div style={{ overflowX: 'auto' }}>
            <div style={{ minWidth }}>
              <div style={{ ...TH(grid), columnGap: GAP }}>
                <div style={{ ...pinned('var(--surface-2)'), borderRadius: '12px 0 0 12px' }}><Th>LINE</Th></div>
                <Th align="right">TOTAL</Th>
                {linesCols.map((c) => <div key={c.id} title={c.name} style={{ textAlign: 'right', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', ...(c.counts ? null : { fontStyle: 'italic' }) }}>{c.name}{c.removed ? ' (removed)' : ''}</div>)}
                {hasLast && <Th align="right">CHANGE</Th>}
                {showKg && <><Th align="right">TONNES</Th><Th align="right">PER KG</Th></>}
                <Th align="center">CHECKED</Th>
              </div>
              {sheetRows.map((r, i) => {
                const lineEditable = editing && !r.line.removed;
                const boxes = linesCols.map((c) => ({ c, text: boxOf(r.line.id, c.id, typed(r.amounts[c.id])) }));
                const total = editing ? boxes.reduce((s, b) => s + (b.c.counts ? paiseOf(b.text) ?? 0 : 0), 0) : r.totalPaise;
                const pct = r.previous ? change(r.totalPaise, r.previous.totalPaise) : null;
                const tonnesText = boxOf(r.line.id, '#t', r.productionTonnes ? String(r.productionTonnes) : '');
                return (
                  <div key={r.line.id} style={{ ...TR(grid, i === sheetRows.length - 1), columnGap: GAP }}>
                    <div style={pinned('var(--surface)')} title={lineName(r.line)}>
                      <span style={{ ...cellName, whiteSpace: 'nowrap' }}>{r.line.plant}</span>
                      {r.line.machine && r.line.machine.toLowerCase() !== r.line.plant.toLowerCase() && <span style={{ fontSize: 12.5, color: 'var(--ink-3)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.line.machine}</span>}
                      {r.line.removed && <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>(removed)</span>}
                    </div>
                    <span style={{ ...num, fontWeight: 600 }}>{plain(total)}</span>
                    {boxes.map(({ c, text }) => {
                      if (!lineEditable || c.removed) return <span key={c.id} style={{ ...num, color: c.counts ? 'var(--ink)' : 'var(--ink-3)' }}>{plain(r.amounts[c.id] ?? 0)}</span>;
                      const now = paiseOf(text);
                      return <input key={c.id} inputMode="decimal" aria-label={`${c.name} for ${lineName(r.line)}`} aria-invalid={now === null} value={text} placeholder="0" onChange={(e) => setBox(r.line.id, c.id, e.target.value)} className="ds-inp" style={boxStyle(now === null, now !== (r.amounts[c.id] ?? 0))} />;
                    })}
                    {hasLast && <span style={{ ...num, fontSize: 12.5, color: pct === null ? 'var(--ink-4)' : pct > 0 ? 'var(--warn)' : pct < 0 ? 'var(--ok)' : 'var(--ink-3)' }}>{pct === null ? (r.totalPaise > 0 ? 'New' : '–') : changeText(pct)}</span>}
                    {!showKg ? null : lineEditable
                      ? <input inputMode="decimal" aria-label={`Production in tonnes for ${lineName(r.line)}`} aria-invalid={tonnesOf(tonnesText) === null} value={tonnesText} placeholder="0" onChange={(e) => setBox(r.line.id, '#t', e.target.value)} className="ds-inp" style={boxStyle(tonnesOf(tonnesText) === null, tonnesOf(tonnesText) !== (r.productionTonnes ?? 0))} />
                      : <span style={num}>{r.productionTonnes ? r.productionTonnes.toLocaleString('en-IN') : '–'}</span>}
                    {showKg && <span style={num}>{perKgText(r.perKg)}</span>}
                    <span style={{ display: 'flex', justifyContent: 'center' }}>
                      {okCell(r)}
                    </span>
                  </div>
                );
              })}
              <div style={{ ...TR(grid, true), columnGap: GAP, fontWeight: 600, background: 'var(--surface-2)', borderRadius: 12, marginTop: 6 }}>
                <div style={{ ...pinned('var(--surface-2)'), borderRadius: '12px 0 0 12px' }}>Total</div>
                <span style={num}>{plain(t.totalPaise)}</span>
                {linesCols.map((c) => <span key={c.id} style={{ ...num, color: c.counts ? 'var(--ink)' : 'var(--ink-3)' }}>{plain(t.amounts[c.id] ?? 0)}</span>)}
                {hasLast && <span style={{ ...num, fontSize: 12.5 }}>{change(t.totalPaise, t.previousTotalPaise) === null ? '–' : changeText(change(t.totalPaise, t.previousTotalPaise)!)}</span>}
                {showKg && <><span style={num}>{t.productionTonnes ? t.productionTonnes.toLocaleString('en-IN') : '–'}</span><span style={num}>{perKgText(t.perKg)}</span></>}
                <span />
              </div>
            </div>
          </div>
          )}
        </div>
      </Card>
      )}
      {tab === 'costing' && anyFigures && (
        <>
          <div style={{ ...TILES, gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
            <SummaryCard label="Total cost" value={money(t.totalPaise)} sub={hasLast && change(t.totalPaise, t.previousTotalPaise) !== null ? `${changeText(change(t.totalPaise, t.previousTotalPaise)!)} on ${periodLabel(data.previousPeriod!)}` : `${withFigures} ${withFigures === 1 ? 'line' : 'lines'}`} />
            <SummaryCard label="Payroll" value={money(t.payrollPaise)} sub={share(t.payrollPaise, t.totalPaise)} />
            <SummaryCard label="Expenses" value={money(t.billsPaise)} sub={share(t.billsPaise, t.totalPaise)} />
            {t.perKg !== null && <SummaryCard label="Cost per kg" value={perKgText(t.perKg)} sub={`${t.productionTonnes.toLocaleString('en-IN')} t produced`} />}
          </div>

          {data.payrollCheck && <PayrollCheckCard check={data.payrollCheck} period={period} />}

          {notes.length > 0 && (
            <Card padded>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h2 style={cardTitle}>What stands out</h2>
                <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13.5, lineHeight: 1.5, color: 'var(--ink)' }}>
                  {notes.map((n) => <li key={n}>{n}</li>)}
                </ul>
              </div>
            </Card>
          )}

          <Card padded>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <h2 style={cardTitle}>Cost breakdown</h2>
              <div role="img" aria-label={parts.map((p) => `${p.name} ${share(p.paise, t.totalPaise)}`).join(', ')} style={{ display: 'flex', height: 12, borderRadius: 99, overflow: 'hidden', background: 'var(--surface-2)', gap: 2 }}>
                {parts.filter((p) => p.paise > 0).map((p) => <div key={p.key} style={{ width: `${(p.paise / t.totalPaise) * 100}%`, minWidth: 3, background: p.colour }} />)}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '12px 24px' }}>
                {parts.map((p) => (
                  <div key={p.key} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0 }}>
                    <span aria-hidden style={{ width: 10, height: 10, borderRadius: 3, background: p.colour, marginTop: 5, flexShrink: 0 }} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, color: 'var(--ink-2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name}</div>
                      <div style={{ fontSize: 15, fontWeight: 500, color: 'var(--ink)', fontVariantNumeric: 'tabular-nums' }}>{money(p.paise)} <span style={{ fontSize: 12, fontWeight: 400, color: 'var(--ink-3)' }}>{share(p.paise, t.totalPaise)}</span></div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </Card>

          <Card padded>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <h2 style={cardTitle}>Costing sheet (₹)</h2>
                <div style={{ flex: 1 }} />
                {view === 'lines' && !editing && <button type="button" aria-pressed={showCols} onClick={() => setShowCols(!showCols)} className={btnClass()} style={btn()}>{showCols ? 'Hide columns' : 'View columns'}</button>}
            <div role="group" aria-label="Sheet layout" style={L.seg}>
                  {!editing && <button type="button" aria-pressed={view === 'sheet'} onClick={() => turn('sheet')} style={L.segBtn(view === 'sheet')}>Sheet</button>}
                  {!editing && <button type="button" aria-pressed={view === 'summary'} onClick={() => turn('summary')} style={L.segBtn(view === 'summary')}>Summary</button>}
                  <button type="button" aria-pressed={view === 'lines'} onClick={() => turn('lines')} style={L.segBtn(view === 'lines')}>Plant wise</button>
                  <button type="button" aria-pressed={view === 'heads'} onClick={() => turn('heads')} style={L.segBtn(view === 'heads')}>Expense wise</button>
                </div>
              </div>
              {view === 'sheet' ? (
                <CostSheet data={data} />
              ) : view === 'summary' ? (
                <Summary data={data} hasLast={hasLast} okCell={okCell} />
              ) : headsDown ? (
                <HeadsDown data={data} editing={editing} showKg={showKg} hasLast={hasLast} box={box} sumsOf={sumsOf} amountCell={amountCell} tonnesCell={tonnesCell} okCell={okCell} boxOf={boxOf} />
              ) : (
              <div style={{ overflowX: 'auto' }}>
                <div style={{ minWidth }}>
                  <div style={{ ...TH(grid), columnGap: GAP }}>
                    <div style={{ ...pinned('var(--surface-2)'), borderRadius: '12px 0 0 12px' }}><Th>LINE</Th></div>
                    <Th align="right">TOTAL</Th>
                    {linesCols.map((c) => <div key={c.id} title={c.name} style={{ textAlign: 'right', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', ...(c.counts ? null : { fontStyle: 'italic' }) }}>{c.name}{c.removed ? ' (removed)' : ''}</div>)}
                    {hasLast && <Th align="right">CHANGE</Th>}
                    {showKg && <><Th align="right">TONNES</Th><Th align="right">PER KG</Th></>}
                    <Th align="center">CHECKED</Th>
                  </div>
                  {sheetRows.map((r, i) => {
                    const lineEditable = editing && !r.line.removed;
                    const boxes = linesCols.map((c) => ({ c, text: boxOf(r.line.id, c.id, typed(r.amounts[c.id])) }));
                    const total = editing ? boxes.reduce((s, b) => s + (b.c.counts ? paiseOf(b.text) ?? 0 : 0), 0) : r.totalPaise;
                    const pct = r.previous ? change(r.totalPaise, r.previous.totalPaise) : null;
                    const tonnesText = boxOf(r.line.id, '#t', r.productionTonnes ? String(r.productionTonnes) : '');
                    return (
                      <div key={r.line.id} style={{ ...TR(grid, i === sheetRows.length - 1), columnGap: GAP }}>
                        <div style={pinned('var(--surface)')} title={lineName(r.line)}>
                          <span style={{ ...cellName, whiteSpace: 'nowrap' }}>{r.line.plant}</span>
                          {r.line.machine && r.line.machine.toLowerCase() !== r.line.plant.toLowerCase() && <span style={{ fontSize: 12.5, color: 'var(--ink-3)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.line.machine}</span>}
                          {r.line.removed && <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>(removed)</span>}
                        </div>
                        <span style={{ ...num, fontWeight: 600 }}>{plain(total)}</span>
                        {boxes.map(({ c, text }) => {
                          if (!lineEditable || c.removed) return <span key={c.id} style={{ ...num, color: c.counts ? 'var(--ink)' : 'var(--ink-3)' }}>{plain(r.amounts[c.id] ?? 0)}</span>;
                          const now = paiseOf(text);
                          return <input key={c.id} inputMode="decimal" aria-label={`${c.name} for ${lineName(r.line)}`} aria-invalid={now === null} value={text} placeholder="0" onChange={(e) => setBox(r.line.id, c.id, e.target.value)} className="ds-inp" style={boxStyle(now === null, now !== (r.amounts[c.id] ?? 0))} />;
                        })}
                        {hasLast && <span style={{ ...num, fontSize: 12.5, color: pct === null ? 'var(--ink-4)' : pct > 0 ? 'var(--warn)' : pct < 0 ? 'var(--ok)' : 'var(--ink-3)' }}>{pct === null ? (r.totalPaise > 0 ? 'New' : '–') : changeText(pct)}</span>}
                        {!showKg ? null : lineEditable
                          ? <input inputMode="decimal" aria-label={`Production in tonnes for ${lineName(r.line)}`} aria-invalid={tonnesOf(tonnesText) === null} value={tonnesText} placeholder="0" onChange={(e) => setBox(r.line.id, '#t', e.target.value)} className="ds-inp" style={boxStyle(tonnesOf(tonnesText) === null, tonnesOf(tonnesText) !== (r.productionTonnes ?? 0))} />
                          : <span style={num}>{r.productionTonnes ? r.productionTonnes.toLocaleString('en-IN') : '–'}</span>}
                        {showKg && <span style={num}>{perKgText(r.perKg)}</span>}
                        <span style={{ display: 'flex', justifyContent: 'center' }}>
                          {okCell(r)}
                        </span>
                      </div>
                    );
                  })}
                  <div style={{ ...TR(grid, true), columnGap: GAP, fontWeight: 600, background: 'var(--surface-2)', borderRadius: 12, marginTop: 6 }}>
                    <div style={{ ...pinned('var(--surface-2)'), borderRadius: '12px 0 0 12px' }}>Total</div>
                    <span style={num}>{plain(t.totalPaise)}</span>
                    {linesCols.map((c) => <span key={c.id} style={{ ...num, color: c.counts ? 'var(--ink)' : 'var(--ink-3)' }}>{plain(t.amounts[c.id] ?? 0)}</span>)}
                    {hasLast && <span style={{ ...num, fontSize: 12.5 }}>{change(t.totalPaise, t.previousTotalPaise) === null ? '–' : changeText(change(t.totalPaise, t.previousTotalPaise)!)}</span>}
                    {showKg && <><span style={num}>{t.productionTonnes ? t.productionTonnes.toLocaleString('en-IN') : '–'}</span><span style={num}>{perKgText(t.perKg)}</span></>}
                    <span />
                  </div>
                </div>
              </div>
              )}
            </div>
          </Card>

          <Card padded>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
                <h2 style={cardTitle}>Cost by line</h2>
                <div style={{ flex: 1 }} />
                <Legend colour={PAYROLL_COLOUR} name="Payroll" />
                <Legend colour={BILLS_COLOUR} name="Expenses" />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(140px, 220px) 1fr auto', gap: '8px 14px', alignItems: 'center' }}>
                {data.rows.filter((r) => r.totalPaise > 0).sort((a, b) => b.totalPaise - a.totalPaise).map((r) => (
                  <BarRow key={r.line.id} name={lineName(r.line)} payroll={r.payrollPaise} bills={r.billsPaise} most={most} label={`${money(r.totalPaise)} · ${share(r.totalPaise, t.totalPaise)}`} />
                ))}
              </div>
            </div>
          </Card>
        </>
      )}

      {dirty && (
        <div role="status" style={{ position: 'fixed', right: 40, bottom: 28, zIndex: 40, display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px 10px 20px', borderRadius: 999, background: 'var(--sel)', color: 'var(--on-sel)', boxShadow: 'var(--shadow-lg)' }}>
          <span style={{ fontSize: 13.5, fontWeight: 500 }}>{bad ? 'One of the figures is not a number' : `${changes.length} unsaved ${changes.length === 1 ? 'figure' : 'figures'}`}</span>
          <span style={{ width: 12 }} />
          <button type="button" onClick={() => setEdits(new Map())} disabled={saving} className={btnClass()} style={btn('secondary', 'sm')}>Discard</button>
          <button type="button" onClick={() => void save()} disabled={saving || bad} className={btnClass('primary')} style={{ ...btn('primary', 'sm'), opacity: saving || bad ? 0.55 : 1 }}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      )}
      {setupDialog}
    </div>
  );
}

/** The sheet as a summary: a line to a row with its payroll, bills, total, production, cost per kg and OK. A line opens to its columns, largest first, only those with a figure: payroll, bills, and what is shown but not in the total. */
function Summary({ data, hasLast, okCell }: { data: Month; hasLast: boolean; okCell: (r: CostingRow) => ReactNode }) {
  const [open, setOpen] = useState('');
  const t = data.totals;
  const lines = data.rows.filter((r) => r.totalPaise > 0 || r.productionTonnes || data.columns.some((c) => (r.amounts[c.id] ?? 0) > 0));
  const showKg = t.productionTonnes > 0;
  const grid = `minmax(190px,2fr) repeat(3, minmax(104px,1fr)) ${hasLast ? '74px ' : ''}${showKg ? 'minmax(84px,.8fr) 78px ' : ''}76px`;
  if (lines.length === 0) return <EmptyRow text="No figures for this month yet." />;
  const list = (title: string, r: CostingRow, cols: CostingColumn[], sum: number | null) => {
    const held = cols.map((c) => ({ c, paise: r.amounts[c.id] ?? 0 })).filter((x) => x.paise > 0).sort((a, b) => b.paise - a.paise);
    if (held.length === 0) return null;
    return (
      <div style={{ minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, paddingBottom: 6, borderBottom: '1px solid var(--line)' }}>
          <span style={{ fontSize: 12.5, color: 'var(--ink-3)', flex: 1 }}>{title}</span>
          {sum !== null && <span style={{ ...num, fontSize: 13.5, fontWeight: 600, color: 'var(--ink)' }}>{money(sum)}</span>}
        </div>
        {held.map(({ c, paise }) => (
          <div key={c.id} style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '6px 0', fontSize: 13.5, color: sum === null ? 'var(--ink-3)' : 'var(--ink)' }}>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c.name}>{c.name}</span>
            <span style={num}>{plain(paise)}</span>
          </div>
        ))}
      </div>
    );
  };
  return (
    <div style={{ overflowX: 'auto' }}>
      <div style={{ minWidth: 860 }}>
        <div style={TH(grid)}>
          <Th>LINE</Th>
          <Th align="right">PAYROLL</Th>
          <Th align="right">EXPENSES</Th>
          <Th align="right">TOTAL</Th>
          {hasLast && <Th align="right">CHANGE</Th>}
          {showKg && <><Th align="right">TONNES</Th><Th align="right">PER KG</Th></>}
          <Th align="center">CHECKED</Th>
        </div>
        {lines.map((r, i) => {
          const isOpen = open === r.line.id;
          const pct = r.previous ? change(r.totalPaise, r.previous.totalPaise) : null;
          return (
            <div key={r.line.id}>
              <div style={TR(grid, i === lines.length - 1 && !isOpen)}>
                <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? '' : r.line.id)} style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, border: 0, padding: 0, background: 'none', font: 'inherit', textAlign: 'left', cursor: 'pointer', color: 'var(--ink)' }}>
                  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden style={{ flexShrink: 0, transform: isOpen ? 'rotate(90deg)' : undefined, transition: 'transform .15s' }}><path d="M4.5 2.5 8 6l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  <span style={{ ...cellName, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{lineName(r.line)}{r.line.removed ? ' (removed)' : ''}</span>
                </button>
                <span style={num}>{plain(r.payrollPaise)}</span>
                <span style={num}>{plain(r.billsPaise)}</span>
                <span style={{ ...num, fontWeight: 600 }}>{plain(r.totalPaise)}</span>
                {hasLast && <span style={{ ...num, fontSize: 12.5, color: pct === null ? 'var(--ink-4)' : pct > 0 ? 'var(--warn)' : pct < 0 ? 'var(--ok)' : 'var(--ink-3)' }}>{pct === null ? (r.totalPaise > 0 ? 'New' : '–') : changeText(pct)}</span>}
                {showKg && <><span style={num}>{r.productionTonnes ? r.productionTonnes.toLocaleString('en-IN') : '–'}</span><span style={num}>{perKgText(r.perKg)}</span></>}
                <span style={{ display: 'flex', justifyContent: 'center' }}>{okCell(r)}</span>
              </div>
              {isOpen && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '14px 32px', padding: '14px 18px 16px', margin: '0 0 8px', background: 'var(--surface-2)', borderRadius: 12 }}>
                  {list('Payroll', r, data.columns.filter((c) => c.group === 'payroll' && c.counts), r.payrollPaise)}
                  {list('Expenses', r, data.columns.filter((c) => c.group === 'bill' && c.counts), r.billsPaise)}
                  {list('Not in the total', r, data.columns.filter((c) => !c.counts), null)}
                </div>
              )}
            </div>
          );
        })}
        <div style={{ ...TR(grid, true), fontWeight: 600, background: 'var(--surface-2)', borderRadius: 12, marginTop: 6 }}>
          <span>Total</span>
          <span style={num}>{plain(t.payrollPaise)}</span>
          <span style={num}>{plain(t.billsPaise)}</span>
          <span style={num}>{plain(t.totalPaise)}</span>
          {hasLast && <span style={{ ...num, fontSize: 12.5 }}>{change(t.totalPaise, t.previousTotalPaise) === null ? '–' : changeText(change(t.totalPaise, t.previousTotalPaise)!)}</span>}
          {showKg && <><span style={num}>{t.productionTonnes ? t.productionTonnes.toLocaleString('en-IN') : '–'}</span><span style={num}>{perKgText(t.perKg)}</span></>}
          <span />
        </div>
      </div>
    </div>
  );
}

/** The sheet the other way up: a column ("head") to a row, a line to a column. Payroll heads, their sum, bills, their sum, the total, then production, cost per kg and the OK under each line. A head or a line with no figure shows only while figures are typed. */
function HeadsDown({ data, editing, showKg, hasLast, box, sumsOf, amountCell, tonnesCell, okCell, boxOf }: {
  data: Month; editing: boolean; showKg: boolean; hasLast: boolean; box: number;
  sumsOf: (r: CostingRow) => { payroll: number; bills: number; total: number };
  amountCell: (r: CostingRow, c: CostingColumn) => ReactNode; tonnesCell: (r: CostingRow) => ReactNode; okCell: (r: CostingRow) => ReactNode;
  boxOf: (lineId: string, columnId: string, saved: string) => string;
}) {
  const t = data.totals;
  const lines = data.rows.filter((r) => editing || r.totalPaise > 0 || r.productionTonnes || data.columns.some((c) => (r.amounts[c.id] ?? 0) > 0));
  const heads = data.columns.filter((c) => editing || (t.amounts[c.id] ?? 0) > 0);
  const sums = new Map(lines.map((r) => [r.line.id, sumsOf(r)]));
  const all = { payroll: 0, bills: 0, total: 0 };
  for (const r of data.rows) { const x = sums.get(r.line.id) ?? sumsOf(r); all.payroll += x.payroll; all.bills += x.bills; all.total += x.total; }
  /** A head's sum across the lines, counting what is typed. */
  const across = (c: CostingColumn) => (editing ? data.rows.reduce((sum, r) => sum + (paiseOf(boxOf(r.line.id, c.id, typed(r.amounts[c.id]))) ?? 0), 0) : t.amounts[c.id] ?? 0);
  const grid = `220px ${lines.map(() => `minmax(${box}px,1fr)`).join(' ')} minmax(96px,1fr)`;
  const minWidth = 220 + lines.length * box + 96 + (lines.length + 1) * GAP + 24;
  const sumRow = (name: string, pick: (x: { payroll: number; bills: number; total: number }) => number, strong = false) => (
    <div key={name} style={{ ...TR(grid, true), columnGap: GAP, fontWeight: 600, background: 'var(--surface-2)', borderRadius: 12, margin: strong ? '6px 0 0' : '2px 0 6px' }}>
      <div style={{ ...pinned('var(--surface-2)'), borderRadius: '12px 0 0 12px' }}>{name}</div>
      {lines.map((r) => <span key={r.line.id} style={num}>{plain(pick(sums.get(r.line.id)!))}</span>)}
      <span style={num}>{plain(pick(all))}</span>
    </div>
  );
  const headRows = (group: 'payroll' | 'bill') => heads.filter((c) => c.group === group).map((c) => (
    <div key={c.id} style={{ ...TR(grid), columnGap: GAP }}>
      <div style={pinned('var(--surface)')} title={c.name}>
        <span style={{ ...cellName, fontWeight: 400, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', ...(c.counts ? null : { fontStyle: 'italic', color: 'var(--ink-3)' }) }}>{c.name}{c.removed ? ' (removed)' : ''}</span>
      </div>
      {lines.map((r) => amountCell(r, c))}
      <span style={{ ...num, fontWeight: 600, color: c.counts ? 'var(--ink)' : 'var(--ink-3)' }}>{plain(across(c))}</span>
    </div>
  ));
  const payrollRows = headRows('payroll');
  const billRows = headRows('bill');
  const foot = (name: string, cell: (r: CostingRow) => ReactNode, last: ReactNode, lastRow = false) => (
    <div style={{ ...TR(grid, lastRow), columnGap: GAP }}>
      <div style={pinned('var(--surface)')}><span style={{ ...cellName, fontWeight: 400 }}>{name}</span></div>
      {lines.map((r) => cell(r))}
      {last}
    </div>
  );
  if (lines.length === 0) return <EmptyRow text="No figures for this month yet." />;
  return (
    <div style={{ overflowX: 'auto' }}>
      <div style={{ minWidth }}>
        <div style={{ ...TH(grid), columnGap: GAP }}>
          <div style={{ ...pinned('var(--surface-2)'), borderRadius: '12px 0 0 12px' }}><Th>COLUMN</Th></div>
          {lines.map((r) => (
            <div key={r.line.id} title={lineName(r.line)} style={{ textAlign: 'right', minWidth: 0 }}>
              <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--ink)' }}>{r.line.plant}{r.line.removed ? ' (removed)' : ''}</div>
              {r.line.machine && r.line.machine.toLowerCase() !== r.line.plant.toLowerCase() && <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 400 }}>{r.line.machine}</div>}
            </div>
          ))}
          <Th align="right">TOTAL</Th>
        </div>
        {payrollRows}
        {payrollRows.length > 0 && sumRow('Payroll', (x) => x.payroll)}
        {billRows}
        {billRows.length > 0 && sumRow('Bills', (x) => x.bills)}
        {sumRow('Total', (x) => x.total, true)}
        {hasLast && foot('Change', (r) => {
          const pct = r.previous ? change(r.totalPaise, r.previous.totalPaise) : null;
          return <span key={r.line.id} style={{ ...num, fontSize: 12.5, color: pct === null ? 'var(--ink-4)' : pct > 0 ? 'var(--warn)' : pct < 0 ? 'var(--ok)' : 'var(--ink-3)' }}>{pct === null ? (r.totalPaise > 0 ? 'New' : '–') : changeText(pct)}</span>;
        }, <span style={{ ...num, fontSize: 12.5 }}>{change(t.totalPaise, t.previousTotalPaise) === null ? '–' : changeText(change(t.totalPaise, t.previousTotalPaise)!)}</span>)}
        {showKg && foot('Production (t)', tonnesCell, <span style={{ ...num, fontWeight: 600 }}>{t.productionTonnes ? t.productionTonnes.toLocaleString('en-IN') : '–'}</span>)}
        {showKg && foot('Cost per kg', (r) => <span key={r.line.id} style={num}>{perKgText(r.perKg)}</span>, <span style={{ ...num, fontWeight: 600 }}>{perKgText(t.perKg)}</span>)}
        {foot('Checked', (r) => <span key={r.line.id} style={{ display: 'flex', justifyContent: 'flex-end' }}>{okCell(r)}</span>, <span />, true)}
      </div>
    </div>
  );
}

function Legend({ colour, name }: { colour: string; name: string }) {
  return <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: 'var(--ink-2)' }}><span aria-hidden style={{ width: 10, height: 10, borderRadius: 3, background: colour }} />{name}</span>;
}

function BarRow({ name, payroll, bills, most, label }: { name: string; payroll: number; bills: number; most: number; label: string }) {
  return (
    <>
      <span style={{ fontSize: 13, color: 'var(--ink)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</span>
      <span role="img" aria-label={`${name}: payroll ${money(payroll)}, bills ${money(bills)}`} style={{ display: 'flex', height: 14, gap: 2 }}>
        {payroll > 0 && <span style={{ width: `${(payroll / most) * 100}%`, minWidth: 2, background: PAYROLL_COLOUR, borderRadius: 4 }} />}
        {bills > 0 && <span style={{ width: `${(bills / most) * 100}%`, minWidth: 2, background: BILLS_COLOUR, borderRadius: 4 }} />}
      </span>
      <span style={{ ...num, fontSize: 12.5, color: 'var(--ink-2)' }}>{label}</span>
    </>
  );
}

function Dialog({ title, width, onClose, children, foot }: { title: string; width: number; onClose: () => void; children: ReactNode; foot: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={title} style={scrim}>
      <div style={{ ...L.modalSheet, width: `min(${width}px, 100%)`, maxHeight: 'calc(100vh - 32px)', display: 'flex', flexDirection: 'column' }}>
        <div style={L.modalHeadBar}><div style={L.modalTitle}>{title}</div></div>
        <div style={{ ...L.modalBody, overflowY: 'auto' }}>{children}</div>
        <div style={{ ...L.modalFootBar, justifyContent: 'flex-end' }}>{foot}</div>
      </div>
    </div>
  );
}

type LineDraft = { key: string; id?: string; machine: string; plant: string; location: string };
type ColumnDraft = { key: string; id?: string; name: string; group: 'payroll' | 'bill'; counts: boolean };
let draftKey = 0;
const nextKey = () => `new-${draftKey += 1}`;
const moved = <T,>(list: T[], i: number, by: number): T[] => {
  const j = i + by;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
};

/** The company's lines and columns, edited as two lists and saved together. */
/** The sheet's payroll columns beside the month's pay run, location by location: where the two differ, and by how much. */
function PayrollCheckCard({ check, period }: { check: PayrollCheck; period: string }) {
  const grid = 'minmax(140px,1.1fr) minmax(160px,1.6fr) repeat(4, minmax(110px,1fr))';
  const total = check.rows.reduce((t, r) => ({ sheet: t.sheet + r.sheetPaise, gross: t.gross + r.runGrossPaise, employer: t.employer + r.runEmployerPaise, diff: t.diff + r.differencePaise }), { sheet: 0, gross: 0, employer: 0, diff: 0 });
  const diffText = (paise: number) => (paise === 0 ? 'Same' : `${paise > 0 ? '+' : '−'}₹${rupees(Math.abs(paise)).toLocaleString('en-IN')}`);
  const tone = (paise: number): CSSProperties => ({ ...num, fontWeight: 500, color: paise === 0 ? 'var(--ok)' : 'var(--warn)' });
  return (
    <Card padded>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
          <h2 style={cardTitle}>Payroll on this sheet and the pay run</h2>
          <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>{check.run ? (check.run.status === 'draft' ? 'Draft pay run' : 'Pay run') : 'No pay run for this month yet'}</span>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <div style={{ minWidth: 820 }}>
            <div style={TH(grid)}>
              <Th>LOCATION</Th><Th>LINES</Th><Th align="right">ON THIS SHEET</Th><Th align="right">PAY RUN: GROSS</Th><Th align="right">PAY RUN: EMPLOYER SHARE</Th><Th align="right">DIFFERENCE</Th>
            </div>
            {check.rows.map((r) => (
              <div key={r.location} style={TR(grid)}>
                <span style={cellName}><PlantLink location={r.location} month={period} /><span style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 400, marginLeft: 8 }}>{r.people} paid</span></span>
                <span style={{ fontSize: 13, color: 'var(--ink-2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={r.lines.join(', ')}>{r.lines.join(', ')}</span>
                <span style={num}>{money(r.sheetPaise)}</span>
                <span style={num}>{money(r.runGrossPaise)}</span>
                <span style={num}>{money(r.runEmployerPaise)}</span>
                <span style={tone(r.differencePaise)}>{diffText(r.differencePaise)}</span>
              </div>
            ))}
            <div style={{ ...TR(grid, true), fontWeight: 600, background: 'var(--surface-2)' }}>
              <span>Total</span><span />
              <span style={num}>{money(total.sheet)}</span><span style={num}>{money(total.gross)}</span><span style={num}>{money(total.employer)}</span>
              <span style={tone(total.diff)}>{diffText(total.diff)}</span>
            </div>
          </div>
        </div>
        {(check.notOnSheet.length > 0 || check.unlinkedLines.length > 0) && (
          <div style={{ fontSize: 13, color: 'var(--ink-2)', display: 'grid', gap: 4 }}>
            {check.notOnSheet.length > 0 && <div>Paid on the run, with no line here: {check.notOnSheet.map((x) => `${x.location} (${money(x.runGrossPaise + x.runEmployerPaise)}, ${x.people} paid)`).join(' · ')}</div>}
            {check.unlinkedLines.length > 0 && <div>Lines not linked to a location: {check.unlinkedLines.join(' · ')}</div>}
          </div>
        )}
      </div>
    </Card>
  );
}

function SetupDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { flash, emps } = useStore();
  // Where the company's people work: a line can name one, and its payroll is then checked against that location's pay run.
  const places = useMemo(() => [...new Set(emps.map((e) => e.location).filter((x) => x && x !== '—'))].sort(), [emps]);
  const [lines, setLines] = useState<LineDraft[] | null>(null);
  const [columns, setColumns] = useState<ColumnDraft[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    getCostingSetup()
      .then((s) => { if (!live) return; setLines(s.lines.map((l) => ({ key: l.id, id: l.id, machine: l.machine, plant: l.plant, location: l.location ?? '' }))); setColumns(s.columns.map((c) => ({ key: c.id, id: c.id, name: c.name, group: c.group, counts: c.counts }))); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);

  const save = async () => {
    if (!lines) return;
    const input: CostingSetupInput = {
      lines: lines.filter((l) => l.plant.trim() || l.machine.trim()).map((l) => ({ ...(l.id ? { id: l.id } : {}), machine: l.machine, plant: l.plant, location: l.location })),
      columns: columns.filter((c) => c.name.trim()).map((c) => ({ ...(c.id ? { id: c.id } : {}), name: c.name, group: c.group, counts: c.counts })),
    };
    setBusy(true);
    try {
      await saveCostingSetup(input);
      flash('Lines and columns saved');
      onSaved();
    } catch (e) {
      flash(errorText(e, 'Could not save the lines and columns'), 'error');
      setBusy(false);
    }
  };

  const small = btn('ghost', 'sm');
  const heading: CSSProperties = { fontSize: 13, fontWeight: 600, color: 'var(--ink)', margin: 0 };
  return (
    <Dialog
      title="Lines and columns"
      width={760}
      onClose={onClose}
      foot={<>
        <button type="button" onClick={onClose} className={btnClass()} style={btn()}>Cancel</button>
        <button type="button" disabled={busy || !lines} onClick={() => void save()} className={btnClass('primary')} style={{ ...btn('primary'), opacity: busy || !lines ? 0.55 : 1 }}>{busy ? 'Saving…' : 'Save'}</button>
      </>}
    >
      {failed ? <EmptyRow text="The lines and columns could not be loaded." /> : !lines ? <EmptyRow text="Loading…" /> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
          <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h3 style={heading}>Lines</h3>
            {lines.map((l, i) => (
              <div key={l.key} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 170px auto auto auto', gap: 8, alignItems: 'center' }}>
                <input aria-label={`Machine of line ${i + 1}`} value={l.machine} maxLength={40} placeholder="Machine" onChange={(e) => setLines(lines.map((x) => (x.key === l.key ? { ...x, machine: e.target.value } : x)))} className="ds-inp" style={inp} />
                <input aria-label={`Plant of line ${i + 1}`} value={l.plant} maxLength={40} placeholder="Plant" onChange={(e) => setLines(lines.map((x) => (x.key === l.key ? { ...x, plant: e.target.value } : x)))} className="ds-inp" style={inp} />
                <SelectBox value={l.location} onChange={(v) => setLines(lines.map((x) => (x.key === l.key ? { ...x, location: v } : x)))}>
                  <option value="">People at: not linked</option>
                  {[...new Set([...places, l.location].filter(Boolean))].map((x) => <option key={x} value={x}>People at {x}</option>)}
                </SelectBox>
                <button type="button" aria-label={`Move line ${i + 1} up`} disabled={i === 0} onClick={() => setLines(moved(lines, i, -1))} className={btnClass('ghost')} style={{ ...small, opacity: i === 0 ? 0.4 : 1 }}>↑</button>
                <button type="button" aria-label={`Move line ${i + 1} down`} disabled={i === lines.length - 1} onClick={() => setLines(moved(lines, i, 1))} className={btnClass('ghost')} style={{ ...small, opacity: i === lines.length - 1 ? 0.4 : 1 }}>↓</button>
                <button type="button" onClick={() => setLines(lines.filter((x) => x.key !== l.key))} className={btnClass('no')} style={btn('no', 'sm')}>Remove</button>
              </div>
            ))}
            <div><button type="button" onClick={() => setLines([...lines, { key: nextKey(), machine: '', plant: '', location: '' }])} className={btnClass()} style={btn('secondary', 'sm')}><IconPlus /> Add a line</button></div>
          </section>
          <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h3 style={heading}>Columns</h3>
            {columns.map((c, i) => (
              <div key={c.key} style={{ display: 'grid', gridTemplateColumns: '1.4fr 130px auto auto auto auto', gap: 8, alignItems: 'center' }}>
                <input aria-label={`Name of column ${i + 1}`} value={c.name} maxLength={40} placeholder="Column" onChange={(e) => setColumns(columns.map((x) => (x.key === c.key ? { ...x, name: e.target.value } : x)))} className="ds-inp" style={inp} />
                <SelectBox value={c.group} onChange={(v) => setColumns(columns.map((x) => (x.key === c.key ? { ...x, group: v === 'payroll' ? 'payroll' : 'bill' } : x)))}>
                  <option value="payroll">Payroll</option>
                  <option value="bill">Bill</option>
                </SelectBox>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--ink-2)', whiteSpace: 'nowrap' }}>
                  <input type="checkbox" checked={c.counts} onChange={(e) => setColumns(columns.map((x) => (x.key === c.key ? { ...x, counts: e.target.checked } : x)))} />
                  In the total
                </label>
                <button type="button" aria-label={`Move column ${i + 1} up`} disabled={i === 0} onClick={() => setColumns(moved(columns, i, -1))} className={btnClass('ghost')} style={{ ...small, opacity: i === 0 ? 0.4 : 1 }}>↑</button>
                <button type="button" aria-label={`Move column ${i + 1} down`} disabled={i === columns.length - 1} onClick={() => setColumns(moved(columns, i, 1))} className={btnClass('ghost')} style={{ ...small, opacity: i === columns.length - 1 ? 0.4 : 1 }}>↓</button>
                <button type="button" onClick={() => setColumns(columns.filter((x) => x.key !== c.key))} className={btnClass('no')} style={btn('no', 'sm')}>Remove</button>
              </div>
            ))}
            <div><button type="button" onClick={() => setColumns([...columns, { key: nextKey(), name: '', group: 'bill', counts: true }])} className={btnClass()} style={btn('secondary', 'sm')}><IconPlus /> Add a column</button></div>
          </section>
        </div>
      )}
    </Dialog>
  );
}

/** The month as a sheet, laid out like the page: one row per line, the columns, total, production, cost per kg, who passed it. */
async function exportMonth(d: Month) {
  // The spreadsheet library is large; it is fetched the first time someone exports.
  const XLSX = await import('xlsx');
  const cols: CostingColumn[] = d.columns;
  const head = ['Machine', 'Plant', ...cols.map((c) => c.name), 'Total', 'Production (t)', 'Cost per kg', 'Checked by'];
  const rows = d.rows.map((r) => [r.line.machine, r.line.plant, ...cols.map((c) => rupees(r.amounts[c.id] ?? 0)), rupees(r.totalPaise), r.productionTonnes ?? '', r.perKg ?? '', r.checked ? r.checked.name || 'Yes' : '']);
  const total = ['Total', '', ...cols.map((c) => rupees(d.totals.amounts[c.id] ?? 0)), rupees(d.totals.totalPaise), d.totals.productionTonnes || '', d.totals.perKg ?? '', ''];
  const ws = XLSX.utils.aoa_to_sheet([[`Monthly costing for the month of ${periodLabel(d.period)}`], [], head, ...rows, total]);
  ws['!cols'] = head.map((h, i) => ({ wch: i < 2 ? 18 : Math.max(13, h.length + 2) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, `Costing ${d.period}`);
  XLSX.writeFile(wb, `Monthly costing - ${d.period}.xlsx`);
}
