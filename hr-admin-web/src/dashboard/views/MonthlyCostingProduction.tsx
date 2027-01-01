// Payroll › Monthly Costing, its production part (features.monthlyCosting): the company's own
// production sheet for the month, imported from their Excel and shown column for column as they
// keep it (each plant that day and so far, targets, projection, the daily rate still needed,
// efficiency, the sheet's own totals), then the plants added up by location.
import { useCallback, useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { useStore } from '../store';
import { ApiError } from '../../services/http';
import { Card, EmptyRow, ListPending, Th } from '../ui';
import type { LoadState } from '../ui';
import { btn, btnClass, cardTitle, cellName, TH, toolbar, TR } from '../ds';
import { periodLabel } from '../period';
import { readProductionSheet } from './productionSheet';
import { getMonthlyCosting, saveCostingProduction, type CostingProduction } from '../../services/monthlyCosting';
import { monthFrom, monthInput } from './ManpowerCosting';

/** A header cell that wraps to two lines instead of cutting the sheet's long column names. */
const Head = ({ children, right }: { children: string; right?: boolean }) => <div style={{ textAlign: right ? 'right' : undefined, whiteSpace: 'normal', lineHeight: 1.25, minWidth: 0 }}>{children}</div>;
const num: CSSProperties = { textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const tonnes = (v: number | null) => (v === null ? '–' : Math.round(v).toLocaleString('en-IN'));
const pct = (v: number | null) => (v === null ? '–' : `${Math.round(v * 100)}%`);
const dayText = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : fallback);

export function ProductionCard({ period, production, onSaved }: { period: string; production: CostingProduction | null; onSaved: () => void }) {
  const { flash } = useStore();
  const [busy, setBusy] = useState(false);
  const [showIdle, setShowIdle] = useState(false);

  const upload = async (file: File) => {
    setBusy(true);
    try {
      const sheet = await readProductionSheet(file);
      if (sheet.asOf.slice(0, 7) !== period) throw new Error(`This sheet runs to ${dayText(sheet.asOf)}: open ${periodLabel(sheet.asOf.slice(0, 7))} to import it.`);
      if (production && !window.confirm(`Replace the production sheet to ${dayText(production.asOf)} with this one to ${dayText(sheet.asOf)}?`)) return;
      const done = await saveCostingProduction(period, sheet);
      flash(`Production imported: ${done.rows} rows to ${dayText(sheet.asOf)}`);
      onSaved();
    } catch (e) {
      flash(errorText(e, 'Could not import the production sheet'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const importButton = (
    <label className={btnClass()} style={{ ...btn(), opacity: busy ? 0.55 : 1, cursor: busy ? 'default' : 'pointer' }}>
      {busy ? 'Importing…' : production ? 'Import a newer sheet' : 'Import production (Excel)'}
      <input type="file" accept=".xlsx,.xls,.csv" disabled={busy} style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f); }} />
    </label>
  );

  const allRows = production?.rows ?? [];
  // A line that is closed or idle (nothing made, no target): folded away until asked for.
  const idle = (r: typeof allRows[number]) => !r.total && !(r.achieved ?? 0) && !(r.cumulative ?? 0) && !(r.dailyTarget ?? 0) && !(r.monthTarget ?? 0);
  const idleCount = allRows.filter(idle).length;
  const rows = showIdle ? allRows : allRows.filter((r) => !idle(r));
  // The sheet's own totals (its production, job work, the grand total, slitting), as the summary at the top.
  const totals = allRows.filter((r) => r.total);
  const days = production?.daysPast;
  const grid = 'minmax(84px,.8fr) minmax(140px,1.3fr) repeat(9, minmax(64px,1fr))';
  // The plants added up by location, as the sheet's own "Location Wise" block does.
  const byLocation = new Map<string, { achieved: number; target: number; cumulative: number }>();
  for (const r of rows) {
    if (r.total || !r.location) continue;
    const b = byLocation.get(r.location) ?? { achieved: 0, target: 0, cumulative: 0 };
    b.achieved += r.achieved ?? 0; b.target += r.dailyTarget ?? 0; b.cumulative += r.cumulative ?? 0;
    byLocation.set(r.location, b);
  }
  const places = [...byLocation];
  const all = places.reduce((s, [, b]) => ({ achieved: s.achieved + b.achieved, target: s.target + b.target, cumulative: s.cumulative + b.cumulative }), { achieved: 0, target: 0, cumulative: 0 });
  const locGrid = 'minmax(150px,1.4fr) repeat(4, minmax(110px,1fr))';

  return (
    <Card padded>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <h2 style={cardTitle}>Production (t)</h2>
          {production && (
            <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>
              To {dayText(production.asOf)}{days != null && production.workingDays != null ? ` · day ${days} of ${production.workingDays}` : ''} · imported {new Date(production.updatedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}{production.updatedByName ? ` by ${production.updatedByName}` : ''}
            </span>
          )}
          <div style={{ flex: 1 }} />
          {importButton}
        </div>
        {allRows.length === 0 ? <EmptyRow text="No production sheet for this month yet." /> : (
          <>
            {totals.length > 0 && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 12 }}>
                {totals.map((t) => (
                  <div key={t.name} style={{ padding: '14px 16px', borderRadius: 14, background: 'var(--surface-2)', display: 'grid', gap: 8 }}>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>{t.name.replace(/\s+total\s*$/i, '').trim() || t.name}</div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                      <span style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>Yesterday</span>
                      <span style={{ fontSize: 15, fontWeight: 500, fontVariantNumeric: 'tabular-nums' }}>{tonnes(t.achieved)} t{t.dayEfficiency != null ? <span style={{ fontSize: 12.5, color: 'var(--ink-3)', marginLeft: 6 }}>{pct(t.dayEfficiency)}</span> : null}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                      <span style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>Month so far</span>
                      <span style={{ fontSize: 15, fontWeight: 500, fontVariantNumeric: 'tabular-nums' }}>{tonnes(t.cumulative)} t{t.cumulativeEfficiency != null ? <span style={{ fontSize: 12.5, color: 'var(--ink-3)', marginLeft: 6 }}>{pct(t.cumulativeEfficiency)}</span> : null}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                      <span style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>Month target</span>
                      <span style={{ fontSize: 15, fontWeight: 500, fontVariantNumeric: 'tabular-nums' }}>{tonnes(t.monthTarget)} t</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                      <span style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>Projected for the month</span>
                      <span style={{ fontSize: 15, fontWeight: 500, fontVariantNumeric: 'tabular-nums' }}>{tonnes(t.projection)} t</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {idleCount > 0 && (
              <div>
                <button type="button" onClick={() => setShowIdle((v) => !v)} className={btnClass()} style={btn('ghost', 'sm')}>{showIdle ? `Hide the ${idleCount} idle ${idleCount === 1 ? 'line' : 'lines'}` : `Show ${idleCount} idle ${idleCount === 1 ? 'line' : 'lines'}`}</button>
              </div>
            )}
            <div style={{ overflowX: 'auto' }}>
              <div style={{ minWidth: 940 }}>
                <div style={{ ...TH(grid), alignItems: 'end' }}>
                  <Head>Location</Head><Head>Plant</Head>
                  <Head right>Prod achieved</Head><Head right>Cumulative prod</Head><Head right>Daily target</Head>
                  <Head right>Cumulative target</Head><Head right>Cumulative projection</Head><Head right>Required daily run rate</Head>
                  <Head right>{days ? `Avg of last ${days} days` : 'Daily average'}</Head><Head right>Yesterday efficiency</Head><Head right>Cumulative efficiency</Head>
                </div>
                {rows.map((r, i) => (
                  <div key={`${r.name}-${i}`} style={{ ...TR(grid, i === rows.length - 1), ...(r.total ? { fontWeight: 600, background: 'var(--surface-2)' } : null) }}>
                    <span style={{ color: 'var(--ink-2)', fontSize: 13.5 }}>{r.location ?? ''}</span>
                    <span style={r.total ? { fontSize: 14 } : cellName}>{r.name}</span>
                    <span style={num}>{tonnes(r.achieved)}</span>
                    <span style={{ ...num, fontWeight: 600 }}>{tonnes(r.cumulative)}</span>
                    <span style={num}>{tonnes(r.dailyTarget)}</span>
                    <span style={num}>{tonnes(r.monthTarget)}</span>
                    <span style={num}>{tonnes(r.projection)}</span>
                    <span style={num}>{tonnes(r.requiredDaily)}</span>
                    <span style={num}>{tonnes(r.average)}</span>
                    <span style={num}>{pct(r.dayEfficiency)}</span>
                    <span style={num}>{pct(r.cumulativeEfficiency)}</span>
                  </div>
                ))}
              </div>
            </div>
            {places.length > 0 && (
              <div style={{ overflowX: 'auto', marginTop: 8 }}>
                <div style={{ minWidth: 620 }}>
                  <div style={TH(locGrid)}>
                    <Th>LOCATION WISE</Th><Th align="right">YESTERDAY PRODUCTION</Th><Th align="right">DAILY TARGET</Th><Th align="right">YESTERDAY EFFICIENCY</Th><Th align="right">MONTHLY PRODUCTION</Th>
                  </div>
                  {places.map(([place, b]) => (
                    <div key={place} style={TR(locGrid)}>
                      <span style={cellName}>{place}</span>
                      <span style={num}>{tonnes(b.achieved)}</span>
                      <span style={num}>{tonnes(b.target)}</span>
                      <span style={num}>{b.target > 0 ? pct(b.achieved / b.target) : '–'}</span>
                      <span style={{ ...num, fontWeight: 600 }}>{tonnes(b.cumulative)}</span>
                    </div>
                  ))}
                  <div style={{ ...TR(locGrid, true), fontWeight: 600, background: 'var(--surface-2)' }}>
                    <span>Total</span>
                    <span style={num}>{tonnes(all.achieved)}</span>
                    <span style={num}>{tonnes(all.target)}</span>
                    <span style={num}>{all.target > 0 ? pct(all.achieved / all.target) : '–'}</span>
                    <span style={num}>{tonnes(all.cumulative)}</span>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </Card>
  );
}

/** Reports › Production: the month's production sheet on a page of its own. */
export function ProductionPage() {
  const { viewParam } = useStore();
  const [period, setPeriod] = useState(() => monthFrom(viewParam));
  const [production, setProduction] = useState<CostingProduction | null>(null);
  const [state, setState] = useState<LoadState>('loading');
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    let live = true;
    setState('loading');
    getMonthlyCosting(period)
      .then((d) => { if (live) { setProduction(d.production ?? null); setState('ready'); } })
      .catch(() => { if (live) setState('error'); });
    return () => { live = false; };
  }, [period, attempt]);
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <div style={toolbar}>
        <input type="month" aria-label="Month" value={period} onChange={(e) => { if (e.target.value) setPeriod(e.target.value); }} className="ds-inp" style={monthInput} />
      </div>
      {state === 'ready'
        ? <ProductionCard period={period} production={production} onSaved={reload} />
        : <Card padded><ListPending state={state} errorText="The production sheet could not be loaded." onRetry={reload} rows={8} cols={8} avatar={false} rowHeight={42} /></Card>}
    </div>
  );
}
