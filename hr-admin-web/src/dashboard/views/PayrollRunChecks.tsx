// Payroll run checks (features.payrollChecks): the Checks and Manual changes tabs of a pay run,
// the reason asked for every hand change, and the summary shown before Submit. The checks are
// worked out on the server (backend services/payrollRunChecks.service.ts); this only shows them.
import { useCallback, useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { ApiError } from '../../services/http';
import { getRunChecks, inr, reviewRunCheck, setPayrollCheckRules, unreviewRunCheck } from '../../services/payroll';
import type { CheckFix, CheckRowDTO, CheckStatus, RunChangeDTO, RunCheckDTO, RunChecksDTO, RunOverrides } from '../../services/payroll';
import { profileHref, viewHash } from '../viewLink';
import { useStore } from '../store';
import { Card, EmptyRow, Spinner } from '../ui';
import { CloseButton, DrawerShell } from '../drawers/shell';
import * as L from './look';

const STATUS: Record<CheckStatus, { tone: L.Tone; label: string; bar: string }> = {
  pass: { tone: 'ok', label: 'Passed', bar: 'var(--p-green)' },
  review: { tone: 'warn', label: 'To review', bar: 'var(--p-yellow)' },
  fix: { tone: 'bad', label: 'To fix', bar: 'var(--p-red)' },
  not_set_up: { tone: 'mute', label: 'Not set up', bar: 'var(--line-2)' },
};
const ROW_COLOR: Record<CheckRowDTO['tone'], string> = { ok: 'var(--ok)', review: 'var(--warn)', fix: 'var(--bad)', mute: 'var(--ink-3)' };

function StatusPill({ status }: { status: CheckStatus }) {
  const t = STATUS[status];
  return <span style={L.pill(t.tone)}><span aria-hidden style={L.pillDot} />{t.label}</span>;
}

const time = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** The run's checks, loaded again whenever `refreshKey` changes (a save, a recalculation). */
export function useRunChecks(runId: string, on: boolean, refreshKey: unknown) {
  const [checks, setChecks] = useState<RunChecksDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    if (!on) return;
    setLoading(true);
    try { setChecks(await getRunChecks(runId)); } finally { setLoading(false); }
  }, [runId, on]);
  useEffect(() => { void load().catch(() => undefined); }, [load, refreshKey]);
  return { checks, setChecks, loading, reload: load };
}

/** What a row's fix button says, and whether it opens a new browser tab (the run stays open here). */
const FIX: Record<CheckFix, { label: string; away?: (userId: string | undefined, period: string) => string }> = {
  // Their calendar for the run's month, where HR marks the days (22 Dec 2026, HR: "calendar should open in a new tab").
  calendar: { label: 'Open calendar', away: (u, period) => profileHref(u!, 'calendar', period) },
  payslip: { label: 'Open payslip' },
  recalc: { label: 'Recalculate' },
  salary: { label: 'Set up salary', away: (u) => profileHref(u!, 'salary', undefined, 'salary') },
  profile: { label: 'Open bank details', away: (u) => profileHref(u!, undefined, undefined, 'bank') },
  exit: { label: 'Open exit', away: (u) => profileHref(u!, 'exit') },
  statutory: { label: 'Open statutory settings', away: () => `${window.location.pathname}${window.location.search}#${viewHash('payrollconfig')}` },
};

export function ChecksTab({ runId, period, checks, loading, isDraft, onChecks, onReload, onFix, onRecalc, recalculating }: {
  runId: string; period: string; checks: RunChecksDTO | null; loading: boolean; isDraft: boolean;
  onChecks: (c: RunChecksDTO) => void; onReload: () => Promise<void>;
  /** A fix done on this page: the person's payslip, or a recalculation. */
  onFix: (row: CheckRowDTO) => void;
  onRecalc: () => void;
  recalculating: boolean;
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [panel, setPanel] = useState<string | null>(null);
  // A fix opened in another browser tab: once back here, offer to recalculate so the run picks it up.
  const [away, setAway] = useState<'out' | 'back' | null>(null);
  useEffect(() => {
    if (away !== 'out') return;
    const back = () => { if (document.visibilityState === 'visible') setAway('back'); };
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => { window.removeEventListener('focus', back); document.removeEventListener('visibilitychange', back); };
  }, [away]);
  if (!checks) return <Card style={L.cardPad}>{loading ? <Spinner label="Running checks…" /> : <EmptyRow text="Checks could not be loaded." />}</Card>;
  const { counts } = checks;
  const needs = counts.review + counts.fix;
  const headline = counts.pass === counts.total ? `All ${counts.total} checks passed`
    : `${counts.pass} of ${counts.total} checks passed${needs ? `, ${needs} ${needs === 1 ? 'needs' : 'need'} you` : ''}${counts.notSetUp ? `, ${counts.notSetUp} not set up` : ''}`;
  const current = checks.checks.find((c) => c.id === panel) ?? null;
  const next = checks.checks.find((c) => c.status === 'fix') ?? checks.checks.find((c) => c.status === 'review') ?? checks.checks.find((c) => c.status === 'not_set_up');
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Card style={L.cardPad}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 240 }}>
            <div style={{ ...L.eyebrow, marginBottom: 4 }}>Suwi</div>
            <h3 style={{ margin: 0, fontSize: 20, fontWeight: 600, letterSpacing: '-.02em' }}>{headline}</h3>
          </div>
          <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>{loading ? <Spinner label="Checking…" /> : `Last run ${time(checks.ranAt)}`}</span>
          <button type="button" onClick={() => void onReload()} disabled={loading} className="lk-btn" style={L.btnSm}>Run again</button>
          {next && <button type="button" onClick={() => setPanel(next.id)} className="lk-btn-p" style={L.btnSmPrimary}>Review next</button>}
        </div>
        <div aria-hidden style={{ display: 'flex', gap: 3, marginTop: 16 }}>
          {checks.checks.map((c) => <span key={c.id} title={c.name} style={{ flex: 1, height: 8, borderRadius: 99, background: STATUS[c.status].bar }} />)}
        </div>
      </Card>

      {away === 'back' && isDraft && (
        <div style={{ ...L.note, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span style={{ flex: 1, minWidth: 220 }}>Made the change in the other tab? Recalculate to bring it into this run.</span>
          <button type="button" onClick={() => { setAway(null); onRecalc(); }} disabled={recalculating} className="lk-btn-p" style={L.btnSmPrimary}>{recalculating ? 'Recalculating…' : 'Recalculate'}</button>
          <button type="button" onClick={() => setAway(null)} className="lk-btn" style={L.btnSm}>Not now</button>
        </div>
      )}

      <Card style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', padding: '10px 20px', borderBottom: '1px solid var(--line)' }}>
          {(() => {
            const allOpen = checks.groups.every((g) => open[g.id]);
            return (
              <button type="button" onClick={() => setOpen(Object.fromEntries(checks.groups.map((g) => [g.id, !allOpen])))} className="lk-btn" style={L.btnSm}>
                {allOpen ? 'Collapse all' : 'Expand all'}
              </button>
            );
          })()}
        </div>
        {checks.groups.map((g, gi) => {
          const cs = checks.checks.filter((c) => c.group === g.id);
          const fix = cs.filter((c) => c.status === 'fix').length, rev = cs.filter((c) => c.status === 'review').length, nsu = cs.filter((c) => c.status === 'not_set_up').length;
          const groupStatus: CheckStatus = fix ? 'fix' : rev ? 'review' : nsu ? 'not_set_up' : 'pass';
          const summary = fix ? `${fix} to fix` : rev ? `${rev} to review` : nsu ? `${nsu} not set up` : `All ${cs.length} passed`;
          // Closed until opened (22 Dec 2026, HR): the summary on the right says where to look.
          const isOpen = open[g.id] ?? false;
          return (
            <div key={g.id} style={{ borderTop: gi ? '1px solid var(--line)' : undefined }}>
              <button type="button" aria-expanded={isOpen} onClick={() => setOpen((o) => ({ ...o, [g.id]: !isOpen }))}
                style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', padding: '14px 20px', border: 0, background: 'transparent', font: 'inherit', color: 'var(--ink)', cursor: 'pointer', textAlign: 'left' }}>
                <span aria-hidden style={{ display: 'inline-block', transform: `rotate(${isOpen ? 90 : 0}deg)`, transition: 'transform .15s', color: 'var(--ink-3)' }}>›</span>
                <span style={{ flex: 1, fontSize: 14, fontWeight: 600 }}>{g.title}</span>
                <span style={{ fontSize: 12.5, color: groupStatus === 'pass' ? 'var(--ok)' : 'var(--ink-2)' }}>{summary}</span>
              </button>
              {isOpen && cs.map((c) => (
                <button key={c.id} type="button" onClick={() => setPanel(c.id)} className="lk-click"
                  style={{ display: 'grid', gridTemplateColumns: 'minmax(200px, 1.2fr) 2fr auto', gap: 16, alignItems: 'center', width: '100%', padding: '11px 20px 11px 44px', border: 0, borderTop: '1px solid var(--line)', background: 'transparent', font: 'inherit', color: 'var(--ink)', cursor: 'pointer', textAlign: 'left' }}>
                  <span style={{ fontSize: 13.5, fontWeight: 500 }}>{c.name}</span>
                  <span style={{ fontSize: 13, color: 'var(--ink-2)' }}>{c.finding}</span>
                  <StatusPill status={c.status} />
                </button>
              ))}
            </div>
          );
        })}
      </Card>

      {current && <CheckPanel runId={runId} period={period} check={current} isDraft={isDraft} onClose={() => setPanel(null)} onChecks={onChecks} onReload={onReload}
        onFix={(row) => { if (row.fix && FIX[row.fix].away) setAway('out'); else { if (row.fix === 'payslip') setPanel(null); onFix(row); } }} />}
    </div>
  );
}

function CheckPanel({ runId, period, check, isDraft, onClose, onChecks, onReload, onFix }: {
  runId: string; period: string; check: RunCheckDTO; isDraft: boolean; onClose: () => void; onChecks: (c: RunChecksDTO) => void; onReload: () => Promise<void>;
  onFix: (row: CheckRowDTO) => void;
}) {
  const { flash } = useStore();
  const [asking, setAsking] = useState<string | null>(null);
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState(false);
  const [limit, setLimit] = useState(check.rule?.value == null ? '' : String(check.rule.value));
  useEffect(() => { setAsking(null); setWhy(''); setInfo(false); setLimit(check.rule?.value == null ? '' : String(check.rule.value)); }, [check.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (work: () => Promise<RunChecksDTO | void>, done: string) => {
    setBusy(true);
    try { const r = await work(); if (r) onChecks(r); flash(done); setAsking(null); setWhy(''); }
    catch (e) { flash(e instanceof ApiError ? e.message : 'Could not save', 'error'); }
    finally { setBusy(false); }
  };
  const saveLimit = () => run(async () => { await setPayrollCheckRules({ [check.rule!.key]: limit === '' ? null : Number(limit) }); await onReload(); }, 'Limit saved. Suwi checked again');
  return (
    <DrawerShell width={640} onClose={onClose} onEscape={onClose} label={check.name} resetKey={check.id}>
      <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 600 }}>{check.name}</div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2 }}>{check.finding}</div>
        </div>
        <StatusPill status={check.status} />
        {check.info && <button type="button" onClick={() => setInfo((v) => !v)} aria-expanded={info} className="lk-btn" style={L.btnSm}>How it works</button>}
        <CloseButton onClose={onClose} />
      </div>
      <div style={{ padding: 20, display: 'grid', gap: 16 }}>
        {info && check.info && <div style={L.note}>{check.info}</div>}
        {check.rule && (
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
            <div>
              <label style={L.label} htmlFor={`rule-${check.id}`}>{check.rule.label} ({check.rule.unit})</label>
              <input id={`rule-${check.id}`} type="number" min={0} step={0.5} value={limit} onChange={(e) => setLimit(e.target.value)} className="lk-in" style={{ ...L.input, width: 120 }} />
            </div>
            <button type="button" onClick={() => void saveLimit()} disabled={busy} className="lk-btn-p" style={L.btnPrimary}>Save limit</button>
          </div>
        )}
        {check.rows.length === 0 ? (
          check.status !== 'not_set_up' && <EmptyRow text="Nothing to show." />
        ) : (
          <table className="lk-t" style={L.table}>
            <thead><tr>{check.cols.map((c, i) => <th key={i} scope="col" style={{ ...L.th, textAlign: 'left' }}>{c}</th>)}</tr></thead>
            <tbody>
              {check.rows.map((r, i) => {
                const result = check.cols.length > r.cells.length;
                return (
                  <tr key={r.key ?? i}>
                    {r.cells.map((v, j) => <td key={j} style={{ ...L.td, fontWeight: j ? 400 : 500 }}>{v}{!result && j === r.cells.length - 1 && <FixButton row={r} period={period} isDraft={isDraft} onFix={onFix} />}</td>)}
                    {result && (
                      <td style={{ ...L.td, minWidth: 180 }}>
                        <div style={{ color: ROW_COLOR[r.tone], fontSize: 13 }}>{r.reviewed ? `Checked: ${r.reviewed.reason}` : r.note}</div>
                        <FixButton row={r} period={period} isDraft={isDraft} onFix={onFix} />
                        {r.reviewed && <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 2 }}>{r.reviewed.byName}, {time(r.reviewed.at)}{isDraft && <> · <button type="button" onClick={() => void run(() => unreviewRunCheck(runId, check.id, r.key!), 'Put back to review')} style={linkBtn}>undo</button></>}</div>}
                        {isDraft && r.reviewable && !r.reviewed && r.key && (asking === r.key ? (
                          <form onSubmit={(e) => { e.preventDefault(); if (why.trim()) void run(() => reviewRunCheck(runId, check.id, r.key!, why.trim()), 'Saved with your reason'); }} style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                            <input autoFocus value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Why it is correct" aria-label={`Why it is correct, ${r.cells[0]}`} maxLength={300} className="lk-in" style={{ ...L.input, height: 32, fontSize: 12.5, flex: 1 }} />
                            <button type="submit" disabled={busy || !why.trim()} className="lk-btn-p" style={{ ...L.btnSmPrimary, opacity: why.trim() ? 1 : 0.55 }}>Save</button>
                          </form>
                        ) : (
                          <button type="button" onClick={() => { setAsking(r.key!); setWhy(''); }} className="lk-btn" style={{ ...L.btnSm, marginTop: 6 }}>It’s correct</button>
                        ))}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </DrawerShell>
  );
}

/**
 * Where a row is fixed: on this page (their payslip, a recalculation) or in a new browser tab (their calendar for
 * the run's month, their salary, bank details or exit, the statutory figures), so the run stays where it was.
 */
function FixButton({ row, period, isDraft, onFix }: { row: CheckRowDTO; period: string; isDraft: boolean; onFix: (row: CheckRowDTO) => void }) {
  if (!row.fix) return null;
  const f = FIX[row.fix];
  // On a run that is not a draft only the other pages help; the run itself can't change.
  if (!f.away && !isDraft && row.fix !== 'payslip') return null;
  // Every fix but these two is about one person.
  if (row.fix !== 'statutory' && row.fix !== 'recalc' && !row.userId) return null;
  const style: CSSProperties = { ...L.btnSm, marginTop: 6, display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none' };
  if (f.away) {
    return (
      <div><a href={f.away(row.userId, period)} target="_blank" rel="noopener" onClick={() => onFix(row)} className="lk-btn" style={style}
        title="Opens in a new tab: come back here to recalculate">{f.label} <span aria-hidden>↗</span></a></div>
    );
  }
  return <div><button type="button" onClick={() => onFix(row)} className="lk-btn" style={style}>{f.label}</button></div>;
}

const shown = (c: RunChangeDTO, v: number | null) => (v === null ? 'Not typed' : c.unit === 'days' ? `${v} ${v === 1 ? 'day' : 'days'}` : inr(v));
const diff = (paise: number) => (Math.round(paise / 100) === 0 ? 'No change' : `${paise > 0 ? '+' : '−'}${inr(Math.abs(paise))}`);

/** What putting a change back sends to the run's Save & recalculate. */
export function undoOverrides(c: RunChangeDTO): RunOverrides {
  const v = c.before;
  if (c.field === 'lop_days') return { lopDays: { [c.userId]: v } };
  if (c.field === 'overtime') return { overtimePaise: { [c.userId]: v } };
  if (c.field === 'income_tax') return { incomeTaxPaise: { [c.userId]: v } };
  if (c.field === 'hr_lop_days') return { hrLopDays: { [c.userId]: v } };
  return { componentAmounts: { [c.userId]: { [c.code!]: v } } };
}

export function ChangesTab({ changes, isDraft, onUndo }: { changes: RunChangeDTO[]; isDraft: boolean; onUndo: (c: RunChangeDTO) => void }) {
  return (
    <Card style={L.cardPad}>
      {changes.length === 0 ? <EmptyRow text="Nothing on this run was changed by hand." /> : (
        <table className="lk-t" style={L.table}>
          <thead>
            <tr>{['Employee', 'Changed', 'Was', 'Now', 'Net pay', 'Why', 'Who', ''].map((h, i) => <th key={i} scope="col" style={{ ...L.th, textAlign: i >= 2 && i <= 4 ? 'right' : 'left' }}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {changes.map((c) => (
              <tr key={c.id}>
                <td style={L.td}><div style={L.cellName}>{c.employeeName}</div></td>
                <td style={L.td}>{c.label}</td>
                <td style={{ ...num, color: 'var(--ink-2)' }}>{shown(c, c.before)}</td>
                <td style={{ ...num, color: 'var(--accent-ink)' }}>{shown(c, c.after)}</td>
                <td style={num}>{diff(c.netAfterPaise - c.netBeforePaise)}</td>
                <td style={L.td}>{c.reason}</td>
                <td style={L.td}><div style={{ fontSize: 13 }}>{c.byName}</div><div style={L.cellSub}>{time(c.at)}</div></td>
                <td style={{ ...L.td, textAlign: 'right' }}>{isDraft && <button type="button" onClick={() => onUndo(c)} aria-label={`Undo change for ${c.employeeName}`} className="lk-btn" style={L.btnSm}>Undo</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

/** Asked before a save that changes typed figures: one reason for the save, kept with each change. */
export function ReasonDialog({ people, onSave, onCancel }: { people: number; onSave: (reason: string) => void; onCancel: () => void }) {
  const [why, setWhy] = useState('');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);
  return (
    <div role="dialog" aria-modal="true" aria-label="Why the change" onClick={onCancel} style={scrim}>
      <form onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); if (why.trim()) onSave(why.trim()); }} style={{ ...L.modalSheet, width: 'min(460px, 100%)' }}>
        <div style={L.modalHeadBar}><div style={L.modalTitle}>Why the change{people > 1 ? ` for ${people} people` : ''}?</div></div>
        <div style={L.modalBody}>
          <label style={L.label} htmlFor="change-why">Reason</label>
          <textarea id="change-why" autoFocus value={why} onChange={(e) => setWhy(e.target.value)} maxLength={300} className="lk-in" style={{ ...L.textarea, width: '100%', boxSizing: 'border-box' }} />
        </div>
        <div style={{ ...L.modalFootBar, justifyContent: 'flex-end' }}>
          <button type="button" onClick={onCancel} className="lk-btn" style={L.btn}>Cancel</button>
          <button type="submit" disabled={!why.trim()} className="lk-btn-p" style={{ ...L.btnPrimary, opacity: why.trim() ? 1 : 0.55 }}>Save &amp; recalculate</button>
        </div>
      </form>
    </div>
  );
}

/** Before Submit: this month beside the last, the checks, the manual changes, the sheet. */
export function SubmitSummary({ checks, busy, onSubmit, onClose }: { checks: RunChecksDTO; busy: boolean; onSubmit: () => void; onClose: () => void }) {
  const { compare, counts } = checks;
  const p = compare.previous;
  const blocked = counts.fix > 0;
  const rows: [string, string, string, string][] = [
    ['Employees', String(compare.employees), p ? String(p.employees) : '—', p ? `${compare.employees - p.employees >= 0 ? '+' : ''}${compare.employees - p.employees}` : '—'],
    ['Net payout', inr(compare.netPaise), p ? inr(p.netPaise) : '—', p ? diff(compare.netPaise - p.netPaise) : '—'],
    ['Checks passed', `${counts.pass} of ${counts.total}`, '', counts.fix ? `${counts.fix} to fix` : counts.review ? `${counts.review} to review` : ''],
    ['Manual changes', String(checks.changes.length), '', ''],
  ];
  return (
    <div role="dialog" aria-modal="true" aria-label="Submit the run" onClick={onClose} style={scrim}>
      <div onClick={(e) => e.stopPropagation()} style={{ ...L.modalSheet, width: 'min(560px, 100%)' }}>
        <div style={L.modalHeadBar}><div style={L.modalTitle}>Submit {compare.period}</div><CloseButton onClose={onClose} /></div>
        <div style={L.modalBody}>
          <table className="lk-t" style={L.table}>
            <thead><tr>{['', compare.period, p?.period ?? 'Last run', 'Difference'].map((h, i) => <th key={i} scope="col" style={{ ...L.th, textAlign: i ? 'right' : 'left' }}>{h}</th>)}</tr></thead>
            <tbody>{rows.map((r) => <tr key={r[0]}>{r.map((v, i) => <td key={i} style={{ ...L.td, textAlign: i ? 'right' : 'left', fontWeight: i ? 400 : 500, fontVariantNumeric: 'tabular-nums' }}>{v}</td>)}</tr>)}</tbody>
          </table>
          {checks.sheet && !checks.sheet.upToDate && <div style={{ ...L.note, marginTop: 14 }}>The sheet downloaded {time(checks.sheet.exportedAt)} is out of date: export it again before you share it.</div>}
          {blocked && <div style={{ ...L.note, marginTop: 14, color: 'var(--bad)' }}>{counts.fix} {counts.fix === 1 ? 'check is' : 'checks are'} still to fix.</div>}
        </div>
        <div style={{ ...L.modalFootBar, justifyContent: 'flex-end' }}>
          <button type="button" onClick={onClose} className="lk-btn" style={L.btn}>Cancel</button>
          <button type="button" onClick={onSubmit} disabled={busy || blocked} className="lk-btn-p" style={{ ...L.btnPrimary, background: 'var(--ok-solid)', opacity: busy || blocked ? 0.55 : 1 }}>Submit: final</button>
        </div>
      </div>
    </div>
  );
}

export function SheetState({ checks }: { checks: RunChecksDTO | null }) {
  if (!checks?.sheet) return null;
  const s = checks.sheet;
  return <span style={L.pill(s.upToDate ? 'mute' : 'warn')} title={`Downloaded ${time(s.exportedAt)}`}><span aria-hidden style={L.pillDot} />{s.upToDate ? 'Sheet up to date' : 'Sheet out of date'}</span>;
}

const num: CSSProperties = { ...L.td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const linkBtn: CSSProperties = { background: 'none', border: 'none', color: 'var(--accent-ink)', cursor: 'pointer', fontSize: 11.5, fontWeight: 500, padding: 0, font: 'inherit' };
const scrim: CSSProperties = { position: 'fixed', inset: 0, zIndex: 70, background: 'var(--scrim)', display: 'grid', placeItems: 'center', padding: 16 };
