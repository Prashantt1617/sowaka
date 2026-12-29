// Payroll › Manpower Costing (features.manpowerCosting): what a month cost. The total
// and its split first (salary from the month's pay run, employer contributions, each
// expense head), then one row per location; a location opens to its heads and its people.
// The expenses themselves are typed on their own page (ManpowerExpenses).
import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { useStore } from '../store';
import { Card, EmptyRow, ListPending, Pill, SearchInput, SummaryCard, Th } from '../ui';
import type { LoadState } from '../ui';
import { btn, btnClass, cardTitle, cellName, cellSub, note as noteBox, TH, TILES, toolbar, TR } from '../ds';
import { IconChevronDown, IconChevronRight, IconDownload } from '../icons';
import { periodLabel } from '../period';
import { Pager, usePaged } from './Pager';
import { InfoTip } from './InfoTip';
import { getManpowerCostReport, type CostLocation, type ExpenseHead, type ManpowerCostReport } from '../../services/manpowerCost';

const RUN: Record<string, { label: string; tone: { bg: string; fg: string } }> = {
  draft: { label: 'Draft pay run', tone: { bg: 'var(--warn-bg)', fg: 'var(--warn)' } },
  pending_approval: { label: 'Pay run awaiting approval', tone: { bg: 'var(--warn-bg)', fg: 'var(--warn)' } },
  approved: { label: 'Approved pay run', tone: { bg: 'var(--ok-bg)', fg: 'var(--ok)' } },
  paid: { label: 'Paid pay run', tone: { bg: 'var(--ok-bg)', fg: 'var(--ok)' } },
};
const HEAD_COLOURS = ['var(--p-green)', 'var(--p-orange)', 'var(--p-yellow)', 'var(--p-red)', 'var(--hi)', 'var(--ink-3)'];
const SALARY_COLOUR = 'var(--p-blue)';
const EMPLOYER_COLOUR = 'var(--p-purple)';

/** "29 Dec": the day a draft was last worked out, where the offices are. */
const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
/** A tile's label with its (i). */
const labelled = (label: string, text: string) => <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>{label}<InfoTip label={label} text={text} /></span>;

export const money = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const rupees = (paise: number) => Math.round(paise) / 100;
const share = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 1000) / 10}%` : '0%');
export const previousMonth = () => { const d = new Date(); return new Date(Date.UTC(d.getFullYear(), d.getMonth() - 1, 1)).toISOString().slice(0, 7); };
/** The month a page opens on: the one it was sent (`#view/2026-11`), else last month. */
export const monthFrom = (param: string) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(param) ? param : previousMonth());
const num: CSSProperties = { textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
export const monthInput: CSSProperties = { height: 40, borderRadius: 999, fontSize: 13, fontWeight: 500, padding: '0 14px', border: '1px solid var(--line-2)', background: 'var(--surface)', color: 'var(--ink)' };

export function ManpowerCosting() {
  const { viewParam, setView } = useStore();
  const [period, setPeriod] = useState(() => monthFrom(viewParam));

  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <div style={toolbar}>
        <input type="month" aria-label="Month" value={period} onChange={(e) => { if (e.target.value) setPeriod(e.target.value); }} className="ds-inp" style={monthInput} />
      </div>
      <Report period={period} onAddExpenses={() => setView('manpowerexpenses', period)} />
    </div>
  );
}

function Report({ period, onAddExpenses }: { period: string; onAddExpenses: () => void }) {
  const { flash } = useStore();
  const [report, setReport] = useState<ManpowerCostReport | null>(null);
  const [state, setState] = useState<LoadState>('loading');
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState<Set<string>>(new Set());

  useEffect(() => {
    let live = true;
    setState('loading');
    getManpowerCostReport(period)
      .then((r) => { if (live) { setReport(r); setOpen(new Set()); setState('ready'); } })
      .catch(() => { if (live) setState('error'); });
    return () => { live = false; };
  }, [period, attempt]);

  if (state !== 'ready' || !report) {
    return <Card padded><ListPending state={state} errorText="The report could not be loaded." onRetry={() => setAttempt((n) => n + 1)} rows={5} cols={5} avatar={false} rowHeight={46} /></Card>;
  }

  const t = report.totals;
  const employer = t.employerPaise > 0;
  const parts = [
    { key: 'salary', name: 'Salary', paise: t.salaryPaise, colour: SALARY_COLOUR },
    ...(employer ? [{ key: 'employer', name: 'Employer contributions', paise: t.employerPaise, colour: EMPLOYER_COLOUR }] : []),
    ...report.heads.map((h, i) => ({ key: h.id, name: h.name, paise: t.expenses[h.id] ?? 0, colour: HEAD_COLOURS[i % HEAD_COLOURS.length] })),
  ];
  const cols = `28px minmax(150px,1.4fr) 64px 1fr ${employer ? 'minmax(168px,1.1fr) ' : ''}1fr 1fr minmax(130px,1fr)`;
  const toggle = (name: string) => setOpen((was) => { const next = new Set(was); if (next.has(name)) next.delete(name); else next.add(name); return next; });
  const exportIt = () => { void exportReport(report).catch(() => flash('Could not make the sheet', 'error')); };
  const run = report.run;
  // A draft moves with attendance: it says the day it was last worked out.
  const runLabel = run ? `${RUN[run.status]?.label ?? run.status}${run.status === 'draft' && run.updatedAt ? ` · as of ${dayOf(run.updatedAt)}` : ''}` : '';
  const notOnRun = run ? t.people - t.onPayRun : 0;
  const nothing = !run && t.expensesPaise === 0;
  const headNames = report.heads.map((h) => h.name).join(', ');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 16, fontWeight: 500, color: 'var(--ink)' }}>{periodLabel(period)}</span>
        {run && <Pill label={runLabel} tone={RUN[run.status]?.tone ?? { bg: 'var(--mute-bg)', fg: 'var(--ink-2)' }} />}
        <div style={{ flex: 1 }} />
        <button type="button" disabled={nothing} onClick={exportIt} className={btnClass()} style={{ ...btn(), opacity: nothing ? 0.55 : 1 }}><IconDownload stroke="currentColor" /> Export (Excel)</button>
      </div>
      {!report.run && <div style={noteBox}>No pay run for {periodLabel(period)} yet, so salary is not counted.</div>}

      {nothing ? (
        <Card padded>
          <EmptyRow text={`No pay run and no expenses for ${periodLabel(period)}.`} />
          <div style={{ display: 'flex', justifyContent: 'center', paddingBottom: 12 }}>
            <button type="button" onClick={onAddExpenses} className={btnClass('primary')} style={btn('primary')}>Add expenses</button>
          </div>
        </Card>
      ) : (
        <>
          <div style={{ ...TILES, gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
            <SummaryCard label={labelled('Total cost', 'Salary, employer contributions and expenses for the month, added up.')} value={money(t.totalPaise)} sub={`${t.people} ${t.people === 1 ? 'person' : 'people'}${notOnRun > 0 ? ` · ${notOnRun} not on the pay run` : ''}`} />
            <SummaryCard label={labelled('Salary', 'Gross pay on the month’s pay run: everything each person earned (basic, HRA, allowances, overtime, one-time earnings) before PF, ESI, tax and other deductions. Someone not on the pay run has no salary here.')} value={money(t.salaryPaise)} sub={share(t.salaryPaise, t.totalPaise)} />
            {employer && <SummaryCard label={labelled('Employer contributions', 'What the company pays on top of salary: its share of PF, ESI, labour welfare fund and benefits.')} value={money(t.employerPaise)} sub={share(t.employerPaise, t.totalPaise)} />}
            <SummaryCard label={labelled('Expenses', `What was entered on Manpower Expenses for the month${headNames ? `: ${headNames}` : ''}. Claims paid through payroll are not counted.`)} value={money(t.expensesPaise)} sub={share(t.expensesPaise, t.totalPaise)} />
          </div>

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
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <h2 style={cardTitle}>By location</h2>
                <div style={{ flex: 1 }} />
                <button type="button" onClick={() => setOpen(open.size === report.locations.length ? new Set() : new Set(report.locations.map((l) => l.name)))} className={btnClass('ghost')} style={btn('ghost', 'sm')}>
                  {open.size === report.locations.length ? 'Collapse all' : 'Expand all'}
                </button>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <div style={{ minWidth: employer ? 1000 : 820 }}>
                  <div style={TH(cols)}>
                    <span />
                    <Th>LOCATION</Th><Th align="right">PEOPLE</Th><Th align="right">SALARY</Th>
                    {employer && <Th align="right">EMPLOYER CONTRIBUTIONS</Th>}
                    <Th align="right">EXPENSES</Th><Th align="right">TOTAL COST</Th><Th>SHARE OF COST</Th>
                  </div>
                  {report.locations.map((l) => {
                    const on = open.has(l.name);
                    return (
                      <div key={l.name}>
                        <div role="button" tabIndex={0} aria-expanded={on} onClick={() => toggle(l.name)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(l.name); } }} className="dc-row" style={{ ...TR(cols, on), cursor: 'pointer' }}>
                          <span style={{ display: 'inline-flex' }}>{on ? <IconChevronDown size={15} stroke="var(--ink-2)" /> : <IconChevronRight size={15} stroke="var(--ink-2)" />}</span>
                          <span style={{ ...cellName, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{l.name}</span>
                          <span style={num}>{l.people}</span>
                          <span style={num}>{money(l.salaryPaise)}</span>
                          {employer && <span style={num}>{money(l.employerPaise)}</span>}
                          <span style={num}>{money(l.expensesPaise)}</span>
                          <span style={{ ...num, fontWeight: 600 }}>{money(l.totalPaise)}</span>
                          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span style={{ flex: 1, height: 8, borderRadius: 99, background: 'var(--surface-2)', overflow: 'hidden' }}>
                              <span style={{ display: 'block', height: '100%', width: `${t.totalPaise > 0 ? (l.totalPaise / t.totalPaise) * 100 : 0}%`, background: SALARY_COLOUR, borderRadius: 99 }} />
                            </span>
                            <span style={{ fontSize: 12, color: 'var(--ink-3)', width: 44, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{share(l.totalPaise, t.totalPaise)}</span>
                          </span>
                        </div>
                        {on && <LocationDetail location={l} heads={report.heads} employer={employer} />}
                      </div>
                    );
                  })}
                  <div style={{ ...TR(cols, true), fontWeight: 600, background: 'var(--surface-2)', borderRadius: 12, marginTop: 6 }}>
                    <span />
                    <span>Total</span>
                    <span style={num}>{t.people}</span>
                    <span style={num}>{money(t.salaryPaise)}</span>
                    {employer && <span style={num}>{money(t.employerPaise)}</span>}
                    <span style={num}>{money(t.expensesPaise)}</span>
                    <span style={num}>{money(t.totalPaise)}</span>
                    <span />
                  </div>
                </div>
              </div>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

/** A location opened: its expenses head by head, then its people. */
function LocationDetail({ location, heads, employer }: { location: CostLocation; heads: ExpenseHead[]; employer: boolean }) {
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const rows = useMemo(() => location.rows.filter((r) => !q || r.name.toLowerCase().includes(q) || r.employeeId.toLowerCase().includes(q)), [location.rows, q]);
  const paged = usePaged(rows, `${location.name}|${q}`);
  const cols = `minmax(200px,1.7fr) 1fr ${employer ? 'minmax(168px,1.1fr) ' : ''}${heads.map(() => '1fr').join(' ')} 1fr`;
  return (
    <div style={{ background: 'var(--surface-2)', borderRadius: 16, padding: 16, margin: '4px 0 12px', display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        {heads.map((h, i) => (
          <span key={h.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, height: 34, padding: '0 12px', borderRadius: 999, background: 'var(--surface)', border: '1px solid var(--line)', fontSize: 12.5, color: 'var(--ink-2)' }}>
            <span aria-hidden style={{ width: 8, height: 8, borderRadius: 3, background: HEAD_COLOURS[i % HEAD_COLOURS.length] }} />
            {h.name} <b style={{ fontWeight: 600, color: 'var(--ink)', fontVariantNumeric: 'tabular-nums' }}>{money(location.expenses[h.id] ?? 0)}</b>
          </span>
        ))}
        <div style={{ flex: 1 }} />
        {location.rows.length > 10 && <SearchInput value={search} onChange={setSearch} placeholder="Search employee or ID…" width={240} />}
      </div>
      <div style={{ overflowX: 'auto', background: 'var(--surface)', borderRadius: 14, padding: 8 }}>
        <div style={{ minWidth: 420 + heads.length * 110 + (employer ? 190 : 0) }}>
          <div style={TH(cols)}>
            <Th>EMPLOYEE</Th><Th align="right">SALARY</Th>
            {employer && <Th align="right">EMPLOYER CONTRIBUTIONS</Th>}
            {heads.map((h) => <div key={h.id} style={{ textAlign: 'right', overflow: 'hidden', textOverflow: 'ellipsis' }}>{h.name}</div>)}
            <Th align="right">TOTAL COST</Th>
          </div>
          {paged.rows.map((r, i) => (
            <div key={r.userId} style={TR(cols, i === paged.rows.length - 1)}>
              <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ ...cellName, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.name || '—'}</span>
                <span style={{ ...cellSub, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{[r.employeeId, r.designation || r.department].filter(Boolean).join(' · ')}</span>
              </div>
              <span style={{ ...num, color: r.onPayRun ? undefined : 'var(--ink-3)' }}>{r.onPayRun ? money(r.salaryPaise) : '—'}</span>
              {employer && <span style={num}>{r.onPayRun ? money(r.employerPaise) : '—'}</span>}
              {heads.map((h) => <span key={h.id} style={{ ...num, color: r.expenses[h.id] ? undefined : 'var(--ink-4)' }}>{r.expenses[h.id] ? money(r.expenses[h.id]) : '—'}</span>)}
              <span style={{ ...num, fontWeight: 600 }}>{money(r.totalPaise)}</span>
            </div>
          ))}
          {rows.length === 0 && <EmptyRow text="Nobody matches." />}
        </div>
        <Pager p={paged} />
      </div>
    </div>
  );
}

/** Two sheets: the locations with the total, and every person. */
async function exportReport(d: ManpowerCostReport) {
  // The spreadsheet library is large; it is fetched the first time someone exports.
  const XLSX = await import('xlsx');
  const employer = d.totals.employerPaise > 0;
  const costCols = (c: { salaryPaise: number; employerPaise: number; expenses: Record<string, number>; expensesPaise: number; totalPaise: number }) => [
    rupees(c.salaryPaise), ...(employer ? [rupees(c.employerPaise)] : []), ...d.heads.map((h) => rupees(c.expenses[h.id] ?? 0)), rupees(c.expensesPaise), rupees(c.totalPaise),
  ];
  const costHead = ['Salary', ...(employer ? ['Employer contributions'] : []), ...d.heads.map((h) => h.name), 'Total expenses', 'Total cost'];
  const title = [[`Manpower Costing - ${periodLabel(d.period)}`], [d.run ? RUN[d.run.status]?.label ?? d.run.status : 'No pay run: salary not counted'], []];
  const summary = [...title, ['Location', 'People', ...costHead], ...d.locations.map((l) => [l.name, l.people, ...costCols(l)]), ['Total', d.totals.people, ...costCols(d.totals)]];
  const people = [...title, ['Location', 'Employee ID', 'Name', 'Department', 'Designation', 'On the pay run', ...costHead],
    ...d.locations.flatMap((l) => l.rows.map((r) => [l.name, r.employeeId, r.name, r.department, r.designation, r.onPayRun ? 'Yes' : 'No', ...costCols(r)]))];
  const wb = XLSX.utils.book_new();
  const sheet = (rows: (string | number)[][], name: string, wide: number) => {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = rows[3].map((_, i) => ({ wch: i < wide ? 24 : 16 }));
    XLSX.utils.book_append_sheet(wb, ws, name);
  };
  sheet(summary, 'By location', 1);
  sheet(people, 'People', 6);
  XLSX.writeFile(wb, `Manpower Costing - ${d.period}.xlsx`);
}
