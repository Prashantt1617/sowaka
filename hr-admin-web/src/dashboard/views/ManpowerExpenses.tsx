// Payroll › Manpower Expenses (features.manpowerCosting): each person's
// expenses for the month under the company's own heads. Typed straight into the
// grid, or imported from a sheet (the same columns as "Download sheet"): the
// import shows what would change before anything is saved.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useStore } from '../store';
import { ApiError } from '../../services/http';
import { Card, EmptyRow, ListPending, SearchInput, SelectBox, StatusTabs, Th } from '../ui';
import type { LoadState } from '../ui';
import { btn, btnClass, cellName, cellSub, inp, TH, toolbar, TR } from '../ds';
import { IconDownload, IconPlus } from '../icons';
import { periodLabel } from '../period';
import { setLeaveGuard } from '../pageHead';
import * as L from './look';
import { monthFrom, monthInput } from './ManpowerCosting';
import { Pager, usePaged } from './Pager';
import { keyOf, readWorkbook } from './sheetRead';
import {
  addExpenseHead, getMonthExpenses, importMonthExpenses, removeExpenseHead, renameExpenseHead, saveMonthExpenses,
  type ExpenseHead, type ExpenseImportResult, type ExpenseImportRow, type MonthExpenses,
} from '../../services/manpowerCost';

const PAGE = 25;
/** The headers that say who a row is. */
const WHO = ['employee id', 'emp id', 'emp code', 'employee code', 'employee no', 'employee number', 'emp no', 'staff id', 'code'];
const money = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const typed = (paise: number | undefined) => (paise ? String(paise / 100) : '');
/** What is in a box as paise: '' is nothing (0), null is not an amount. */
const paiseOf = (text: string): number | null => {
  const t = text.replace(/[,₹\s]/g, '');
  if (t === '') return 0;
  return /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : null;
};
const num: CSSProperties = { textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const scrim: CSSProperties = { position: 'fixed', inset: 0, zIndex: 70, background: 'var(--scrim)', display: 'grid', placeItems: 'center', padding: 16 };
const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

export function ManpowerExpensesPage() {
  const { viewParam } = useStore();
  const [period, setPeriod] = useState(() => monthFrom(viewParam));
  // Typed amounts not yet saved: changing the month or leaving the page asks first.
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    setLeaveGuard(dirty ? () => window.confirm('Leave without saving the amounts you typed?') : null);
    return () => setLeaveGuard(null);
  }, [dirty]);
  const pick = (month: string) => {
    if (!month || (dirty && !window.confirm('Leave without saving the amounts you typed?'))) return;
    setDirty(false);
    setPeriod(month);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <div style={toolbar}>
        <input type="month" aria-label="Month" value={period} onChange={(e) => pick(e.target.value)} className="ds-inp" style={monthInput} />
      </div>
      <ManpowerExpenses period={period} onDirty={setDirty} />
    </div>
  );
}

function ManpowerExpenses({ period, onDirty }: { period: string; onDirty: (dirty: boolean) => void }) {
  const { flash } = useStore();
  const [data, setData] = useState<MonthExpenses | null>(null);
  const [state, setState] = useState<LoadState>('loading');
  const [attempt, setAttempt] = useState(0);
  // What is typed and not yet saved: "userId|headId" to the box's text.
  const [edits, setEdits] = useState<Map<string, string>>(new Map());
  const [search, setSearch] = useState('');
  const [place, setPlace] = useState('');
  const [saving, setSaving] = useState(false);
  const [dialog, setDialog] = useState<'heads' | 'import' | null>(null);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    let live = true;
    setState('loading');
    getMonthExpenses(period)
      .then((d) => { if (live) { setData(d); setEdits(new Map()); setState('ready'); } })
      .catch(() => { if (live) setState('error'); });
    return () => { live = false; };
  }, [period, attempt]);

  const heads = useMemo(() => data?.heads ?? [], [data]);
  const liveHeads = useMemo(() => heads.filter((h) => !h.removed), [heads]);
  const places = useMemo(() => [...new Set((data?.people ?? []).map((p) => p.location))], [data]);
  const q = search.trim().toLowerCase();
  const people = useMemo(() => (data?.people ?? []).filter((p) => (!place || p.location === place) && (!q || p.name.toLowerCase().includes(q) || p.employeeId.toLowerCase().includes(q))), [data, place, q]);
  const paged = usePaged(people, `${period}|${place}|${q}`, PAGE);

  // Only boxes that differ from what is saved count as changes.
  const changes = useMemo(() => {
    const saved = new Map((data?.people ?? []).map((p) => [p.userId, p.amounts]));
    return [...edits].map(([key, text]) => {
      const [userId, headId] = key.split('|');
      return { key, userId, headId, paise: paiseOf(text), was: saved.get(userId)?.[headId] ?? 0 };
    }).filter((c) => c.paise !== c.was);
  }, [edits, data]);
  const bad = changes.some((c) => c.paise === null);
  const dirty = changes.length > 0;
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);

  const save = async () => {
    setSaving(true);
    try {
      const rows = new Map<string, Record<string, number | null>>();
      for (const c of changes) rows.set(c.userId, { ...(rows.get(c.userId) ?? {}), [c.headId]: c.paise || null });
      const done = await saveMonthExpenses(period, [...rows].map(([userId, amounts]) => ({ userId, amounts })));
      flash(`Expenses saved for ${done.saved} ${done.saved === 1 ? 'person' : 'people'}`);
      reload();
    } catch (e) {
      flash(errorText(e, 'Could not save the expenses'), 'error');
    } finally {
      setSaving(false);
    }
  };

  /** The month as it is saved, in the import's own columns: fill it in and import it back. */
  const downloadSheet = async () => {
    try {
      const XLSX = await import('xlsx');
      const headers = ['Employee ID', 'Name', 'Location', ...liveHeads.map((h) => h.name)];
      const rows = (data?.people ?? []).map((p) => [p.employeeId, p.name, p.location, ...liveHeads.map((h) => (p.amounts[h.id] ? p.amounts[h.id] / 100 : ''))]);
      const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
      ws['!cols'] = headers.map((h, i) => ({ wch: i === 1 ? 28 : i === 2 ? 20 : Math.max(14, h.length + 2) }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, `Expenses ${period}`);
      XLSX.writeFile(wb, `Expenses - ${period}.xlsx`);
    } catch {
      flash('Could not make the sheet', 'error');
    }
  };

  if (state !== 'ready' || !data) {
    return <Card padded><ListPending state={state} errorText="The expenses could not be loaded." onRetry={reload} rows={6} cols={5} avatar={false} rowHeight={52} /></Card>;
  }

  const headsDialog = dialog === 'heads' && <HeadsDialog heads={liveHeads} onClose={() => setDialog(null)} onChanged={reload} />;
  if (liveHeads.length === 0 && heads.length === 0) {
    return (
      <Card padded>
        <EmptyRow text="Expenses are not set up yet. Add the heads you track, such as Stay, Travel and Food." />
        <div style={{ display: 'flex', justifyContent: 'center', paddingBottom: 12 }}>
          <button type="button" onClick={() => setDialog('heads')} className={btnClass('primary')} style={btn('primary')}><IconPlus /> Add expense heads</button>
        </div>
        {headsDialog}
      </Card>
    );
  }

  const cols = `minmax(220px,1.6fr) ${heads.map(() => 'minmax(110px,1fr)').join(' ')} minmax(100px,.8fr)`;
  const valueOf = (userId: string, headId: string, saved: number | undefined) => edits.get(`${userId}|${headId}`) ?? typed(saved);
  const setBox = (userId: string, headId: string, text: string) => setEdits((was) => new Map(was).set(`${userId}|${headId}`, text));

  return (
    <Card padded>
      <div style={toolbar}>
        <SearchInput value={search} onChange={setSearch} placeholder="Search employee or ID…" />
        {places.length > 1 && (
          <SelectBox value={place} onChange={setPlace}>
            <option value="">All locations</option>
            {places.map((p) => <option key={p} value={p}>{p}</option>)}
          </SelectBox>
        )}
        <div style={{ flex: 1 }} />
        <button type="button" onClick={() => setDialog('heads')} className={btnClass()} style={btn()}>Expense heads</button>
        <button type="button" onClick={() => void downloadSheet()} className={btnClass()} style={btn()}><IconDownload stroke="currentColor" /> Download sheet</button>
        <button type="button" disabled={dirty || liveHeads.length === 0} title={dirty ? 'Save or discard what you typed first' : undefined} onClick={() => setDialog('import')} className={btnClass('primary')} style={{ ...btn('primary'), opacity: dirty || liveHeads.length === 0 ? 0.55 : 1 }}>Import from Excel</button>
      </div>

      <div style={{ overflowX: 'auto' }}>
        <div style={{ minWidth: 340 + heads.length * 134 }}>
          <div style={TH(cols)}>
            <Th>EMPLOYEE</Th>
            {heads.map((h) => <div key={h.id} style={{ textAlign: 'right', overflow: 'hidden', textOverflow: 'ellipsis' }}>{h.name}{h.removed ? ' (removed)' : ''}</div>)}
            <Th align="right">TOTAL</Th>
          </div>
          {paged.rows.map((p, i) => {
            const boxes = heads.map((h) => ({ h, text: valueOf(p.userId, h.id, p.amounts[h.id]) }));
            const total = boxes.reduce((t, b) => t + (paiseOf(b.text) ?? 0), 0);
            return (
              <div key={p.userId} style={TR(cols, i === paged.rows.length - 1)}>
                <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span style={{ ...cellName, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name || '—'}</span>
                  <span style={{ ...cellSub, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{[p.employeeId, p.location].filter(Boolean).join(' · ')}</span>
                </div>
                {boxes.map(({ h, text }) => {
                  const now = paiseOf(text);
                  const changed = now !== (p.amounts[h.id] ?? 0);
                  return h.removed ? (
                    <span key={h.id} style={{ ...num, color: 'var(--ink-3)' }}>{p.amounts[h.id] ? money(p.amounts[h.id]) : '—'}</span>
                  ) : (
                    <input
                      key={h.id}
                      inputMode="decimal"
                      aria-label={`${h.name} for ${p.name}`}
                      aria-invalid={now === null}
                      value={text}
                      placeholder="0"
                      onChange={(e) => setBox(p.userId, h.id, e.target.value)}
                      className="ds-inp"
                      style={{ ...inp, height: 36, textAlign: 'right', fontVariantNumeric: 'tabular-nums', ...(now === null ? { borderColor: 'var(--bad)', background: 'var(--bad-bg)' } : changed ? { borderColor: 'var(--accent)' } : null) }}
                    />
                  );
                })}
                <span style={{ ...num, fontWeight: total ? 600 : 400, color: total ? 'var(--ink)' : 'var(--ink-4)' }}>{total ? money(total) : '—'}</span>
              </div>
            );
          })}
          {people.length === 0 && <EmptyRow text="Nobody matches." />}
        </div>
      </div>
      <Pager p={paged} />

      {dirty && (
        <div role="status" style={{ position: 'fixed', right: 40, bottom: 28, zIndex: 40, display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px 10px 20px', borderRadius: 999, background: 'var(--sel)', color: 'var(--on-sel)', boxShadow: 'var(--shadow-lg)' }}>
          <span style={{ fontSize: 13.5, fontWeight: 500 }}>{bad ? 'One of the amounts is not a number' : `${changes.length} unsaved ${changes.length === 1 ? 'amount' : 'amounts'}`}</span>
          <span style={{ width: 12 }} />
          <button type="button" onClick={() => setEdits(new Map())} disabled={saving} className={btnClass()} style={btn('secondary', 'sm')}>Discard</button>
          <button type="button" onClick={() => void save()} disabled={saving || bad} className={btnClass('primary')} style={{ ...btn('primary', 'sm'), opacity: saving || bad ? 0.55 : 1 }}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      )}

      {headsDialog}
      {dialog === 'import' && <ImportDialog period={period} heads={liveHeads} onClose={() => setDialog(null)} onImported={() => { setDialog(null); reload(); }} />}
    </Card>
  );
}

function Dialog({ title, width, onClose, children, foot }: { title: string; width: number; onClose: () => void; children: ReactNode; foot: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={title} onClick={onClose} style={scrim}>
      <div onClick={(e) => e.stopPropagation()} style={{ ...L.modalSheet, width: `min(${width}px, 100%)` }}>
        <div style={L.modalHeadBar}><div style={L.modalTitle}>{title}</div></div>
        <div style={{ ...L.modalBody, overflowY: 'auto' }}>{children}</div>
        <div style={{ ...L.modalFootBar, justifyContent: 'flex-end' }}>{foot}</div>
      </div>
    </div>
  );
}

/** The company's own list of expenses: add, rename, take off. */
function HeadsDialog({ heads, onClose, onChanged }: { heads: ExpenseHead[]; onClose: () => void; onChanged: () => void }) {
  const { flash } = useStore();
  const [list, setList] = useState(heads);
  const [names, setNames] = useState<Record<string, string>>({});
  const [fresh, setFresh] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<void>, fallback: string) => {
    setBusy(true);
    try { await work(); onChanged(); } catch (e) { flash(errorText(e, fallback), 'error'); } finally { setBusy(false); }
  };
  const add = () => run(async () => {
    const { head } = await addExpenseHead(fresh.trim());
    setList((l) => [...l.filter((h) => h.id !== head.id), head]);
    setFresh('');
  }, 'Could not add the expense');
  const rename = (h: ExpenseHead) => {
    const name = (names[h.id] ?? h.name).trim();
    if (!name || name === h.name) { setNames((n) => ({ ...n, [h.id]: h.name })); return; }
    void run(async () => {
      const { head } = await renameExpenseHead(h.id, name);
      setList((l) => l.map((x) => (x.id === h.id ? { ...x, name: head.name } : x)));
      setNames((n) => ({ ...n, [h.id]: head.name }));
    }, 'Could not rename the expense');
  };
  const remove = (h: ExpenseHead) => {
    if (!window.confirm(`Remove ${h.name}? Months that already have ${h.name} amounts keep them.`)) return;
    void run(async () => { await removeExpenseHead(h.id); setList((l) => l.filter((x) => x.id !== h.id)); }, 'Could not remove the expense');
  };
  return (
    <Dialog title="Expense heads" width={460} onClose={onClose} foot={<button type="button" onClick={onClose} className={btnClass('primary')} style={btn('primary')}>Done</button>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {list.map((h) => (
          <div key={h.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input aria-label={`Name of ${h.name}`} value={names[h.id] ?? h.name} maxLength={40} disabled={busy} onChange={(e) => setNames((n) => ({ ...n, [h.id]: e.target.value }))} onBlur={() => rename(h)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} className="ds-inp" style={inp} />
            <button type="button" onClick={() => remove(h)} disabled={busy} className={btnClass('no')} style={btn('no', 'sm')}>Remove</button>
          </div>
        ))}
        <form onSubmit={(e) => { e.preventDefault(); if (fresh.trim()) void add(); }} style={{ display: 'flex', gap: 8, alignItems: 'center', paddingTop: list.length ? 10 : 0, borderTop: list.length ? '1px solid var(--line)' : 'none' }}>
          <input aria-label="New expense head" autoFocus value={fresh} maxLength={40} placeholder="Stay, Travel, Food…" onChange={(e) => setFresh(e.target.value)} className="ds-inp" style={inp} />
          <button type="submit" disabled={busy || !fresh.trim()} className={btnClass()} style={{ ...btn('secondary', 'sm'), opacity: busy || !fresh.trim() ? 0.55 : 1 }}>Add</button>
        </form>
      </div>
    </Dialog>
  );
}

type Sheet = { name: string; sheet: string; headerRow: number; rows: ExpenseImportRow[]; idColumn: string; columns: { head: ExpenseHead; column: string | null }[] };
type Show = 'changes' | 'unmatched' | 'errors';

/** A sheet for the month: read here, compared on the server, saved only on Import. */
function ImportDialog({ period, heads, onClose, onImported }: { period: string; heads: ExpenseHead[]; onClose: () => void; onImported: () => void }) {
  const { flash } = useStore();
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [problem, setProblem] = useState('');
  const [preview, setPreview] = useState<ExpenseImportResult | null>(null);
  const [show, setShow] = useState<Show>('changes');

  // The spreadsheet library is large and only imports read files with it: fetch it while HR picks one.
  useEffect(() => { import('xlsx').catch(() => undefined); }, []);

  const pick = async (file: File) => {
    setBusy(true); setSheet(null); setPreview(null); setProblem('');
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true });
      const got = readWorkbook(XLSX, wb, [...WHO, ...heads.map((h) => keyOf(h.name))]);
      const headers = got.rows.length ? Object.keys(got.rows[0]).filter((k) => k !== '__row') : [];
      const idColumn = WHO.map((w) => headers.find((h) => keyOf(h) === w)).find(Boolean);
      const columns = heads.map((head) => ({ head, column: headers.find((h) => keyOf(h) === keyOf(head.name)) ?? null }));
      if (got.rows.length === 0) { setProblem(`${file.name} has no rows under its header.`); return; }
      if (!idColumn) { setProblem(`${file.name} has no Employee ID column.`); return; }
      if (columns.every((c) => !c.column)) { setProblem(`No column in ${file.name} is named after an expense head (${heads.map((h) => h.name).join(', ')}).`); return; }
      const rows = got.rows.map((r): ExpenseImportRow => ({
        row: Number(r.__row), employeeId: (r as Record<string, string>)[idColumn] ?? '',
        amounts: Object.fromEntries(columns.filter((c) => c.column).map((c) => [c.head.id, (r as Record<string, string>)[c.column!] ?? ''])),
      }));
      const p = await importMonthExpenses(period, rows, false);
      setSheet({ name: file.name, sheet: got.sheet, headerRow: got.headerRow, rows, idColumn, columns });
      setPreview(p);
      setShow(p.changes.length ? 'changes' : p.unmatched.length ? 'unmatched' : p.errors.length ? 'errors' : 'changes');
    } catch (e) {
      setProblem(errorText(e, `Could not read ${file.name}.`));
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (!sheet) return;
    setBusy(true);
    try {
      const done = await importMonthExpenses(period, sheet.rows, true);
      flash(`${done.changes.length} ${done.changes.length === 1 ? 'amount' : 'amounts'} imported for ${periodLabel(period)}`);
      onImported();
    } catch (e) {
      flash(errorText(e, 'Could not import the sheet'), 'error');
      setBusy(false);
    }
  };

  const n = preview?.changes.length ?? 0;
  const changeCols = 'minmax(180px,1.5fr) minmax(100px,1fr) 1fr 1fr';
  return (
    <Dialog
      title={`Import expenses for ${periodLabel(period)}`}
      width={760}
      onClose={onClose}
      foot={<>
        <button type="button" onClick={onClose} className={btnClass()} style={btn()}>Cancel</button>
        <button type="button" disabled={busy || n === 0} onClick={() => void apply()} className={btnClass('primary')} style={{ ...btn('primary'), opacity: busy || n === 0 ? 0.55 : 1 }}>{busy && preview ? 'Importing…' : n ? `Import ${n} ${n === 1 ? 'amount' : 'amounts'}` : 'Import'}</button>
      </>}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <label className={btnClass()} style={{ ...btn(), cursor: busy ? 'default' : 'pointer' }}>
            {sheet ? 'Choose another file' : 'Choose a file'}
            <input type="file" accept=".xlsx,.xls,.csv" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void pick(f); }} style={{ display: 'none' }} />
          </label>
          <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>
            {busy && !preview ? 'Reading…' : sheet ? `${sheet.name} · header on row ${sheet.headerRow} · ${sheet.rows.length} rows` : `Columns: Employee ID, ${heads.map((h) => h.name).join(', ')}`}
          </span>
        </div>
        {problem && <div role="alert" style={{ padding: '10px 14px', borderRadius: 12, background: 'var(--bad-bg)', color: 'var(--bad)', fontSize: 13.5 }}>{problem}</div>}

        {sheet && preview && (
          <>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {sheet.columns.map((c) => (
                <span key={c.head.id} style={{ ...L.pill(c.column ? 'ok' : 'mute') }}>{c.head.name}{c.column ? '' : ': not in the file'}</span>
              ))}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <StatusTabs<Show> options={['changes', 'unmatched', 'errors']} active={show} onSelect={setShow} labels={{ changes: 'Changes', unmatched: 'Not matched', errors: 'Errors' }} counts={{ changes: preview.changes.length, unmatched: preview.unmatched.length, errors: preview.errors.length }} />
              {preview.same > 0 && <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>{preview.same} already the same</span>}
            </div>
            <div style={{ maxHeight: 320, overflow: 'auto' }}>
              {show === 'changes' && (
                <div style={{ minWidth: 560 }}>
                  <div style={TH(changeCols)}><Th>EMPLOYEE</Th><Th>EXPENSE</Th><Th align="right">NOW</Th><Th align="right">IN THE FILE</Th></div>
                  {preview.changes.map((c, i) => (
                    <div key={`${c.row}:${c.headId}`} style={TR(changeCols, i === preview.changes.length - 1)}>
                      <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <span style={{ ...cellName, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.name}</span>
                        <span style={cellSub}>{[c.employeeId, c.location].filter(Boolean).join(' · ')}</span>
                      </div>
                      <span>{c.headName}</span>
                      <span style={{ ...num, color: 'var(--ink-3)' }}>{c.fromPaise ? money(c.fromPaise) : '—'}</span>
                      <span style={{ ...num, fontWeight: 600 }}>{c.toPaise ? money(c.toPaise) : 'Cleared'}</span>
                    </div>
                  ))}
                  {preview.changes.length === 0 && <EmptyRow text="Nothing to change: the file says what is already saved." />}
                </div>
              )}
              {show === 'unmatched' && <Lines cols="70px minmax(120px,1fr) minmax(220px,2fr)" head={['ROW', 'IN THE FILE', 'WHY']} empty="Every row matched someone." rows={preview.unmatched.map((u) => [String(u.row), u.value || '—', u.message])} />}
              {show === 'errors' && <Lines cols="60px minmax(150px,1.3fr) minmax(90px,.8fr) minmax(80px,.7fr) minmax(200px,1.8fr)" head={['ROW', 'EMPLOYEE', 'COLUMN', 'IN THE FILE', 'PROBLEM']} empty="Every amount could be used." rows={preview.errors.map((e) => [String(e.row), [e.name, e.employeeId].filter(Boolean).join(' · ') || '—', e.column || 'Whole row', e.value || '—', e.message])} />}
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

function Lines({ cols, head, rows, empty }: { cols: string; head: string[]; rows: string[][]; empty: string }) {
  return (
    <div style={{ minWidth: 560 }}>
      <div style={TH(cols)}>{head.map((h) => <Th key={h}>{h}</Th>)}</div>
      {rows.map((r, i) => <div key={i} style={TR(cols, i === rows.length - 1)}>{r.map((c, j) => <span key={j} style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{c}</span>)}</div>)}
      {rows.length === 0 && <EmptyRow text={empty} />}
    </div>
  );
}
