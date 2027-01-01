// Payroll Runs — create a monthly run, review and correct the payslips, then
// submit it: a submitted run is final (no second approval). Loss of pay comes
// from the attendance calendar; HR corrects the days there, not on the run.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useStore } from '../store';
import { viewFilters } from '../viewLink';
import { ApiError } from '../../services/http';
import {
  createRun,
  getRun,
  inr,
  listRuns,
  listPayHeads,
  recallRun,
  recomputeRun,
  rupeesToPaise,
  submitRun,
  markRunExported,
} from '../../services/payroll';
import type { PayHeadDTO, PayrollRunDTO, PayslipDTO, RunChangeDTO, RunOverrides, RunStatus } from '../../services/payroll';
import { useAuth } from '../auth/AuthContext';
import { DemoResetButton } from './DemoReset';
import { ChangesTab, ChecksTab, ReasonDialog, SheetState, SubmitSummary, undoOverrides, useRunChecks } from './PayrollRunChecks';

import { Card, EmptyRow, ListPending, SearchInput, SkeletonPage, Spinner, StatusTabs, SummaryCard } from '../ui';
import type { LoadState } from '../ui';
import { downloadPayslipPdf } from '../payslip';
import { downloadTdsSheetPdf } from '../tdsSheet';
import { LossOfPayExplainer } from '../LossOfPayExplainer';
import { arrearsItemText, employedDaysOf, isNotEmployedLine, lossOfPayDaysOf, notEmployedNote, notEmployedOf, salarySplitText } from '../payslipDays';
import { EmployeeCalendar } from './EmployeeProfile';
import { MissingSalaryNotice } from './MissingSalaryNotice';
import { exportStatutory, type StatutoryExport } from './PayrollReports';
import { BankFileDialog } from './BankFile';
import { RunSummaryDialog, runSummary } from './RunSummary';
import { DeductionStrip, RunDeductionsDialog, deductionHeads } from './RunDeductions';
import { EmployerShareStrip, RunEmployerShareDialog, employerShare } from './RunEmployerShare';
import { getSalaryRegister } from '../../services/payroll';
import * as L from './look';
import './look.css';

const STATUS_TONE: Record<RunStatus, { tone: L.Tone; label: string }> = {
  draft: { tone: 'mute', label: 'Draft' },
  pending_approval: { tone: 'warn', label: 'Pending approval' },
  approved: { tone: 'ok', label: 'Approved' },
  rejected: { tone: 'bad', label: 'Rejected' },
  paid: { tone: 'ok', label: 'Submitted' },
};

function StatusPill({ status }: { status: RunStatus }) {
  const t = STATUS_TONE[status];
  return <span style={L.pill(t.tone)}><span aria-hidden style={L.pillDot} />{t.label}</span>;
}

function thisMonth(): string {
  // Avoid new Date() month math issues by reading the ISO date string.
  return new Date().toISOString().slice(0, 7);
}

export function PayrollRuns() {
  const { flash, viewParam } = useStore();
  // With the checks on, Suwi lists who has no salary on the run itself: no box here.
  const checksOn = useAuth().user?.features?.payrollChecks === true;
  const demoReset = useAuth().user?.features?.demoReset === true;
  const [runs, setRuns] = useState<PayrollRunDTO[]>([]);
  // Skeleton until the first load; a refresh after an action keeps the list up.
  const [state, setState] = useState<LoadState>('loading');
  const [period, setPeriod] = useState(thisMonth());
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [explain, setExplain] = useState<PayslipDTO | null>(null);
  const [detail, setDetail] = useState<{ run: PayrollRunDTO; payslips: PayslipDTO[]; company: { name: string; address: string } } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadRuns = async () => {
    try {
      setRuns(await listRuns());
      setState('ready');
    } catch (e) {
      setState((st) => (st === 'ready' ? st : 'error'));
      flash(e instanceof ApiError ? e.message : 'Could not load runs', 'error');
    }
  };
  useEffect(() => {
    void loadRuns();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Opened from a link on a month (Suwi's "Open the November 2026 run"): that month, and its run once the list is in.
  // Once per link, so closing the run (or the list refreshing) does not open it again.
  const wantMonth = viewFilters(viewParam).month;
  const openedFor = useRef('');
  useEffect(() => {
    if (!wantMonth || openedFor.current === viewParam) return;
    setPeriod(wantMonth);
    const run = runs.find((r) => r.period === wantMonth);
    if (run) { setOpenId(run.id); openedFor.current = viewParam; }
  }, [wantMonth, runs]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadDetail = async (id: string) => {
    const d = await getRun(id);
    setDetail(d);
  };

  useEffect(() => {
    if (!openId) {
      setDetail(null);
      return;
    }
    loadDetail(openId).catch((e) => {
      flash(e instanceof ApiError ? e.message : 'Could not load run', 'error');
      setOpenId(null);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId]);

  const create = async () => {
    setCreating(true);
    try {
      const { run, payslipCount } = await createRun({ period });
      flash(`Draft run created — ${payslipCount} payslip${payslipCount === 1 ? '' : 's'}`);
      await loadRuns();
      setOpenId(run.id);
    } catch (e) {
      flash(e instanceof ApiError ? e.message : 'Could not create run', 'error');
    } finally {
      setCreating(false);
    }
  };

  const act = async (fn: () => Promise<PayrollRunDTO>, msg: string) => {
    setBusy(true);
    try {
      const run = await fn();
      flash(msg);
      setDetail((d) => (d ? { ...d, run } : d));
      await loadRuns();
    } catch (e) {
      flash(e instanceof ApiError ? e.message : 'Action failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  // —— Run detail ——
  if (detail) {
    return (
      <RunDetail
        detail={detail}
        busy={busy}
        onBack={() => setOpenId(null)}
        onAct={act}
        onExplain={setExplain}
        explain={explain}
        onReload={async () => { await loadDetail(detail.run.id); await loadRuns(); }}
      />
    );
  }

  // Opening: the detail is on its way. Say so at once — on a slow link the
  // list sitting unchanged for ten seconds reads as a dead button.
  if (openId) {
    return (
      <div>
        <button onClick={() => setOpenId(null)} className="lk-ghost" style={{ ...L.btnGhost, fontSize: 13, marginBottom: 12, marginLeft: -12 }}>← All runs</button>
        <div style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 12 }}>
          <Spinner label={`Opening ${runs.find((r) => r.id === openId)?.period ?? 'run'}…`} />
        </div>
        <SkeletonPage cards={4} rows={6} cols={8} />
      </div>
    );
  }

  // —— Run list ——
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', marginBottom: 20 }}>
        <div>
          <label style={labelStyle}>Pay period</label>
          <input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} className="lk-in" style={inputStyle} />
        </div>
        <button onClick={create} disabled={creating} className="lk-btn-p" style={primaryBtn}>{creating ? 'Creating…' : '+ Create run'}</button>
        {demoReset && <DemoResetButton onDone={() => { setOpenId(null); void loadRuns(); }} />}
      </div>
      {!checksOn && <MissingSalaryNotice period={period} refreshKey={runs} note="Once they have a salary, create the run (or recalculate its draft) to include them." />}

      <Card style={L.cardPad}>
        {state !== 'ready' ? (
          <ListPending state={state} onRetry={() => { setState('loading'); void loadRuns(); }} rows={4} cols={5} avatar={false} rowHeight={54} />
        ) : runs.length === 0 ? (
          <EmptyRow text="No payroll runs yet — create one for the current period." />
        ) : (
          <table className="lk-t" style={tableStyle}>
            <thead>
              <tr>
                <Th>Period</Th>
                <Th>Status</Th>
                <Th right>Employees</Th>
                <Th right>Net payout</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id} className="lk-click" onClick={() => setOpenId(r.id)} style={{ cursor: 'pointer' }}>
                  <Td><strong style={L.cellName}>{r.period}</strong>{payDates(r) && <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 2 }}>{payDates(r)}</div>}</Td>
                  <Td><StatusPill status={r.status} /></Td>
                  <Td right mono>{r.employeeCount}</Td>
                  <Td right mono>{inr(r.totals.netPaise + r.totals.reimbursementsPaise)}</Td>
                  <Td right><span style={{ color: 'var(--accent-ink)', fontWeight: 500, fontSize: 13, whiteSpace: 'nowrap' }}>Open →</span></Td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

const RUN_TABS: ('checks' | 'payslips' | 'changes')[] = ['checks', 'payslips', 'changes'];
type Detail = { run: PayrollRunDTO; payslips: PayslipDTO[]; company: { name: string; address: string } };
type Edit = { paidDays?: string; tax?: string; overtime?: string; amounts?: Record<string, string>; hrLop?: string };

const money2 = (paise: number) => '₹' + (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 });

// One run: every person's paid days (prefilled from attendance, editable),
// income tax, and the whole payslip, then submit (final).
function RunDetail({ detail, busy, onBack, onAct, onExplain, explain, onReload }: {
  detail: Detail;
  busy: boolean;
  onBack: () => void;
  onAct: (fn: () => Promise<PayrollRunDTO>, msg: string) => Promise<void>;
  onExplain: (p: PayslipDTO | null) => void;
  explain: PayslipDTO | null;
  onReload: () => Promise<void>;
}) {
  const { flash, emps } = useStore();
  const { run, payslips } = detail;
  const isDraft = run.status === 'draft';
  // One-time earnings (Bonus…) and deductions (Hold Amount, Salary Advance…)
  // that can be entered for this month only.
  const [oneTime, setOneTime] = useState<PayHeadDTO[]>([]);
  useEffect(() => {
    listPayHeads()
      .then((heads) => setOneTime(heads.filter((h) => h.active && ((h.category === 'earning' && h.recurrence === 'one_time') || h.category === 'deduction'))))
      .catch(() => setOneTime([]));
  }, []);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  // Payroll run checks (features.payrollChecks): the Checks and Manual changes tabs, a reason for every
  // hand change, and a summary before Submit.
  const checksOn = useAuth().user?.features?.payrollChecks === true;
  const [tab, setTab] = useState<'checks' | 'payslips' | 'changes'>(checksOn && isDraft ? 'checks' : 'payslips');
  const { checks, setChecks, loading: checking, reload: reloadChecks } = useRunChecks(run.id, checksOn, detail);
  const [askWhy, setAskWhy] = useState<{ overrides: RunOverrides; people: number } | null>(null);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const undo = (c: RunChangeDTO) => void send(undoOverrides(c), 'Undo');
  // The reason HR gave with each typed figure still in force (28 Dec 2026, HR: shown with the figure on the
  // Payslips tab, not only under Manual changes), by person.
  const whyBy = useMemo(() => {
    const by = new Map<string, RunChangeDTO[]>();
    for (const c of checks?.changes ?? []) {
      if (c.after === null || !c.reason || c.reason === 'No reason given') continue;
      by.set(c.userId, [...(by.get(c.userId) ?? []), c]);
    }
    return by;
  }, [checks]);
  const [open, setOpen] = useState<string | null>(null);
  // Find people in the run by name, employee ID or department. Edits stay with each person while they're hidden.
  const [search, setSearch] = useState('');
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shownSlips = words.length
    ? payslips.filter((p) => { const text = [p.employeeName, p.employeeId, p.department].filter(Boolean).join(' ').toLowerCase(); return words.every((w) => text.includes(w)); })
    : payslips;
  const [saving, setSaving] = useState(false);
  // The run on one page (plants down; gross, each deduction, net pay and the employer's share across).
  const [summaryOpen, setSummaryOpen] = useState(false);
  const { emps: summaryPeople } = useStore();
  const summary = useMemo(() => { if (!summaryOpen) return null; const by = new Map(summaryPeople.map((e) => [e.id, e.location === '—' ? '' : e.location])); return runSummary(payslips, (userId) => by.get(userId) ?? ''); }, [summaryOpen, payslips, summaryPeople]);
  // Deductions by head (PF, ESI, TDS, advance…): the strip under the cards, and who each was cut from.
  const plantOf = useMemo(() => { const by = new Map(emps.map((e) => [e.id, e.location === '—' ? '' : e.location])); return (userId: string) => by.get(userId) ?? ''; }, [emps]);
  const heads = useMemo(() => deductionHeads(payslips, plantOf), [payslips, plantOf]);
  const [headOpen, setHeadOpen] = useState<string | null>(null);
  // What the company pays on top (PF, pension, EDLI, admin, ESI), by head and plant by plant.
  const share = useMemo(() => { const by = new Map(emps.map((e) => [e.id, e.location === '—' ? '' : e.location])); return employerShare(payslips, (userId) => by.get(userId) ?? ''); }, [payslips, emps]);
  const [shareOpen, setShareOpen] = useState(false);
  useEffect(() => setEdits({}), [detail]);
  const dirty = Object.keys(edits).length > 0;

  const setEdit = (userId: string, patch: Edit) => setEdits((e) => ({ ...e, [userId]: { ...e[userId], ...patch } }));
  const recalc = async (reset?: { userId: string; what: 'lop' | 'tax' }) => {
    const lopDays: Record<string, number | null> = {};
    const incomeTaxPaise: Record<string, number | null> = {};
    const overtimePaise: Record<string, number | null> = {};
    const componentAmounts: Record<string, Record<string, number | null>> = {};
    const hrLopDays: Record<string, number | null> = {};
    for (const p of payslips) {
      const e = edits[p.userId];
      if (e?.hrLop !== undefined) {
        const d = Number(e.hrLop);
        if (e.hrLop === '' || d === 0) hrLopDays[p.userId] = null;
        else if (!Number.isFinite(d) || d < 0 || d > p.inputs.workingDays) return flash(`${p.employeeName}: LOP days must be 0 to ${p.inputs.workingDays}`, 'error');
        else hrLopDays[p.userId] = Math.round(d * 2) / 2;
      }
      if (e?.overtime !== undefined) {
        if (e.overtime === '') overtimePaise[p.userId] = null;
        else if (!(Number(e.overtime) >= 0)) return flash(`${p.employeeName}: overtime must be 0 or more`, 'error');
        else overtimePaise[p.userId] = rupeesToPaise(e.overtime);
      }
      for (const [code, v] of Object.entries(e?.amounts ?? {})) {
        if (v !== '' && !(Number(v) >= 0)) return flash(`${p.employeeName}: amounts must be 0 or more`, 'error');
        (componentAmounts[p.userId] ??= {})[code] = v === '' ? null : rupeesToPaise(v);
      }
      if (e?.paidDays !== undefined && e.paidDays !== '') {
        const paid = Number(e.paidDays);
        if (!Number.isFinite(paid) || paid < 0 || paid > p.inputs.workingDays) return flash(`${p.employeeName}: paid days must be 0 to ${p.inputs.workingDays}`, 'error');
        lopDays[p.userId] = Math.round((p.inputs.workingDays - paid) * 2) / 2;
      }
      if (e?.tax !== undefined) {
        const tax = Number(e.tax);
        if (!Number.isFinite(tax) || tax < 0) return flash(`${p.employeeName}: income tax must be 0 or more`, 'error');
        incomeTaxPaise[p.userId] = rupeesToPaise(e.tax);
      }
    }
    if (reset?.what === 'lop') lopDays[reset.userId] = null;
    if (reset?.what === 'tax') incomeTaxPaise[reset.userId] = null;
    const overrides = { lopDays, incomeTaxPaise, overtimePaise, componentAmounts, hrLopDays };
    // Payroll run checks: a change to a typed figure is saved with a reason.
    const typed = new Set(Object.values(overrides).flatMap((m) => Object.keys(m)));
    if (checksOn && typed.size > 0) return setAskWhy({ overrides, people: typed.size });
    await send(overrides);
  };
  const send = async (overrides: RunOverrides, reason?: string) => {
    setSaving(true);
    try {
      await recomputeRun(run.id, { ...overrides, ...(reason ? { reason } : {}) });
      flash('Payslips recalculated');
      await onReload();
    } catch (e) {
      flash(e instanceof ApiError ? e.message : 'Could not recalculate', 'error');
    } finally {
      setSaving(false);
    }
  };

  // The whole run in Excel, every column (the month's Salary Register).
  const [exporting, setExporting] = useState(false);
  // Export asks what to export first (30 Nov 2026, HR): PF, TDS, or both (one sheet each).
  const [exportAsk, setExportAsk] = useState(false);
  // Bank file (7 Dec 2026, HR): the run's net pay in the bank's bulk-payment layout.
  const [bankFileOpen, setBankFileOpen] = useState(false);
  const exportRun = async (choice: StatutoryExport) => {
    setExportAsk(false);
    setExporting(true);
    try {
      await exportStatutory(choice, await getSalaryRegister(run.period, true));
      if (checksOn) await markRunExported(run.id).then(() => reloadChecks()).catch(() => undefined);
    } catch (e) {
      flash(e instanceof ApiError ? e.message : 'Could not export', 'error');
    } finally {
      setExporting(false);
    }
  };
  // Whose loss-of-pay days are open in the calendar, and whether a day was changed there.
  const [lopFor, setLopFor] = useState<PayslipDTO | null>(null);
  const [lopChanged, setLopChanged] = useState(false);
  const closeLop = async () => {
    const changedFor = lopFor?.userId;
    setLopFor(null);
    if (!lopChanged) return;
    setLopChanged(false);
    if (!isDraft) return flash('Days saved. This run is not a draft: reopen it to apply them.');
    setSaving(true);
    try {
      // Only that person's payslip is worked out again (seconds, not the whole run's half a minute).
      await recomputeRun(run.id, changedFor ? { people: [changedFor] } : {});
      flash('Days saved and payslips recalculated');
      await onReload();
    } catch (e) {
      flash(e instanceof ApiError ? e.message : 'Could not recalculate', 'error');
    } finally {
      setSaving(false);
    }
  };

  const t = run.totals;
  return (
    <div>
      <button onClick={onBack} className="lk-ghost" style={{ ...L.btnGhost, fontSize: 13, marginBottom: 12, marginLeft: -12 }}>← All runs</button>

      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 6 }}>
        <h2 style={{ fontSize: 22, fontWeight: 600, letterSpacing: '-.02em', lineHeight: 1.2, margin: 0 }}>{run.period}</h2>
        <StatusPill status={run.status} />
        <span style={{ color: 'var(--ink-3)', fontSize: 13 }}>{run.employeeCount} employee{run.employeeCount === 1 ? '' : 's'}</span>
      </div>
      {payDates(run) && <p style={{ color: 'var(--ink-3)', fontSize: 13, margin: '0 0 12px' }}>Pays {payDates(run)}</p>}
      {run.note && <p style={{ color: 'var(--bad)', fontSize: 13, margin: '0 0 12px' }}>Note: {run.note}</p>}
      {/* With the checks on, "Everyone working has a salary" says this and links to each person's salary. */}
      {!checksOn && <MissingSalaryNotice period={run.period} refreshKey={detail} note={isDraft ? 'Once they have a salary, press Recalculate to add them to this run.' : 'This run is not a draft: reopen it and recalculate to add them.'} />}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16, margin: '16px 0 20px' }}>
        <SummaryCard label="Gross pay" value={inr(t.grossPaise)} />
        <SummaryCard label="Employee deductions" value={inr(t.employeeDeductionsPaise)} color="var(--bad)" onClick={heads.length ? () => setHeadOpen(heads[0].key) : undefined} />
        {/* Held pay (people on notice) goes with their final settlement, not this payout. */}
        <SummaryCard label="Net payout" value={inr(t.netPaise + t.reimbursementsPaise - (t.heldPaise ?? 0))} color="var(--ok)" />
        {(t.heldCount ?? 0) > 0 && <SummaryCard label={`Held · ${t.heldCount} on notice`} value={inr(t.heldPaise ?? 0)} color="var(--warn)" />}
        <SummaryCard label="Cost to company" value={inr(t.employerCostPaise)} onClick={share.people ? () => setShareOpen(true) : undefined} />
      </div>
      <DeductionStrip heads={heads} onOpen={setHeadOpen} />
      <EmployerShareStrip share={share} onOpen={() => setShareOpen(true)} />
      {shareOpen && <RunEmployerShareDialog period={run.period} share={share} onClose={() => setShareOpen(false)}
        onPerson={(userId) => { const slip = payslips.find((x) => x.userId === userId); setShareOpen(false); if (slip) { setSearch(slip.employeeName); setOpen(userId); setTab('payslips'); } }} />}
      {headOpen && <RunDeductionsDialog period={run.period} heads={heads} start={headOpen} onClose={() => setHeadOpen(null)}
        onPerson={(userId) => { const slip = payslips.find((x) => x.userId === userId); setHeadOpen(null); if (slip) { setSearch(slip.employeeName); setOpen(userId); setTab('payslips'); } }} />}

      <div style={{ display: 'flex', gap: 8, marginBottom: 20, flexWrap: 'wrap', alignItems: 'center' }}>
        {isDraft && (
          <>
            <button onClick={() => void recalc()} disabled={saving} title="Recalculate from the latest attendance, claims and salaries, with what you typed" className="lk-btn-p" style={{ ...primaryBtn, opacity: saving ? 0.55 : 1 }}>{saving ? 'Recalculating…' : dirty ? 'Save & recalculate' : 'Recalculate'}</button>
            {dirty && <button onClick={() => setEdits({})} disabled={saving} className="lk-btn" style={ghostBtn}>Discard changes</button>}
          </>
        )}
        {run.status !== 'paid' && run.status !== 'rejected' && (
          <button onClick={() => (checksOn && checks ? setConfirmSubmit(true) : void onAct(() => submitRun(run.id), 'Run submitted: payslips are out'))} disabled={busy || dirty || saving} title={dirty ? 'Save your changes first' : 'Final: payslips go to employees and the month is locked'} className="lk-btn-p" style={{ ...approveBtn, opacity: busy || dirty ? 0.55 : 1 }}>Submit</button>
        )}
        <button onClick={() => setSummaryOpen(true)} disabled={payslips.length === 0} className="lk-btn" style={ghostBtn} title="Gross, every deduction, net pay and the employer's share, plant by plant">Summary</button>
        {summary && <RunSummaryDialog period={run.period} status={run.status} data={summary} onClose={() => setSummaryOpen(false)}
          onPerson={(userId) => { const slip = payslips.find((x) => x.userId === userId); setSummaryOpen(false); if (slip) { setSearch(slip.employeeName); setOpen(userId); setTab('payslips'); } }} />}
        <button onClick={() => setExportAsk(true)} disabled={exporting} className="lk-btn" style={ghostBtn}>{exporting ? 'Exporting…' : 'Export (Excel)'}</button>
        {checksOn && <SheetState checks={checks} />}
        {exportAsk && <ExportChoice period={run.period} onPick={(c) => void exportRun(c)} onClose={() => setExportAsk(false)} />}
        <button onClick={() => setBankFileOpen(true)} className="lk-btn" style={ghostBtn}>Bank file</button>
        {bankFileOpen && <BankFileDialog runId={run.id} period={run.period} onClose={() => setBankFileOpen(false)} />}
        {run.status !== 'draft' && (
          <button onClick={() => void onAct(() => recallRun(run.id), 'Reopened as a draft')} disabled={busy} className="lk-btn" style={{ ...ghostBtn, color: 'var(--ink-2)' }}>Reopen for changes</button>
        )}
        <span style={{ color: 'var(--ink-3)', fontSize: 12, lineHeight: 1.5 }}>
          {run.status === 'paid' ? '✓ Submitted: payslips are with employees.' : 'LOP comes from attendance: click a person’s LOP days to see or change the days, or type the days to pay under Days. Submit is final.'}
        </span>
      </div>

      {checksOn && (
        <div style={{ marginBottom: 16 }}>
          <StatusTabs options={RUN_TABS} active={tab} onSelect={setTab}
            labels={{ checks: 'Checks', payslips: 'Payslips', changes: 'Manual changes' }}
            counts={{ checks: checks ? checks.counts.review + checks.counts.fix : undefined, payslips: payslips.length, changes: checks?.changes.length }} />
        </div>
      )}
      {checksOn && tab === 'checks' && <ChecksTab runId={run.id} period={run.period} checks={checks} loading={checking} isDraft={isDraft} onChecks={setChecks} onReload={reloadChecks}
        onRecalc={() => void recalc()} recalculating={saving}
        onFix={(row) => {
          const slip = row.userId ? payslips.find((p) => p.userId === row.userId) : undefined;
          if (row.fix === 'recalc') return void recalc();
          // Their payslip, opened and found on the Payslips tab.
          if (row.fix === 'payslip' && slip) { setSearch(slip.employeeName); setOpen(slip.userId); setTab('payslips'); }
        }} />}
      {checksOn && tab === 'changes' && <ChangesTab changes={checks?.changes ?? []} isDraft={isDraft && !saving} onUndo={undo} />}
      {askWhy && <ReasonDialog people={askWhy.people} onCancel={() => setAskWhy(null)} onSave={(reason) => { const o = askWhy.overrides; setAskWhy(null); void send(o, reason); }} />}
      {confirmSubmit && checks && (
        <SubmitSummary checks={checks} busy={busy} onClose={() => setConfirmSubmit(false)}
          onSubmit={() => { setConfirmSubmit(false); void onAct(() => submitRun(run.id), 'Run submitted: payslips are out'); }} />
      )}
      {(!checksOn || tab === 'payslips') && payslips.length > 0 && (
        <div style={{ display: 'flex', marginBottom: 12 }}>
          <SearchInput value={search} onChange={setSearch} placeholder="Search by name, employee ID or department…" width={360} />
        </div>
      )}
      {(!checksOn || tab === 'payslips') && <Card style={{ ...L.cardPad, overflowX: 'auto' }}>
        <table className="lk-t" style={tableStyle}>
          <thead>
            <tr>
              <Th>Name</Th>
              <Th right>Days</Th>
              <Th right>LOP days</Th>
              <Th right>Gross</Th>
              <Th right>Income tax</Th>
              <Th right>Deductions</Th>
              <Th right>Net pay</Th>
              <Th right> </Th>
            </tr>
          </thead>
          <tbody>
            {payslips.length === 0 && <tr><td colSpan={8}><EmptyRow text="No payslips in this run." /></td></tr>}
            {payslips.length > 0 && shownSlips.length === 0 && <tr><td colSpan={8}><EmptyRow text="No one in this run matches." /></td></tr>}
            {shownSlips.map((p) => {
              const e = edits[p.userId] ?? {};
              const taxPaise = p.deductions.find((d) => d.key === 'income_tax')?.amountPaise ?? 0;
              const tax = e.tax ?? String(taxPaise / 100);
              const fromAttendance = p.inputs.workingDays - (p.inputs.attendanceLopDays ?? p.inputs.lopDays);
              // The days employed (16 for a 16 Oct joiner, never the whole month) and real loss of pay;
              // "Joined 16 Oct" / "Left …" is noted under it, not counted as LOP.
              const employed = employedDaysOf(p.inputs);
              const lopDays = lossOfPayDaysOf(p.inputs);
              const notEmployed = notEmployedNote(p);
              // Days to pay typed in the Days box and not saved yet: what loss of pay becomes.
              const typedPaid = e.paidDays !== undefined && e.paidDays !== '' ? Number(e.paidDays) : NaN;
              const typedLop = Number.isFinite(typedPaid) && typedPaid >= 0 && typedPaid <= p.inputs.workingDays ? Math.max(0, Math.round((employed - typedPaid) * 2) / 2) : undefined;
              const expanded = open === p.userId;
              // Why each typed figure: pay items under the column they change, the typed days and tax under theirs.
              const why = whyBy.get(p.userId) ?? [];
              const isDeduction = (c: RunChangeDTO) => c.field === 'hr_lop_days' || (c.field === 'component' && (p.deductions.some((d) => d.key === c.code) || oneTime.some((h) => h.code === c.code && h.category === 'deduction')));
              const whyTax = why.find((c) => c.field === 'income_tax')?.reason;
              return (
                <FragmentRows key={p.userId}>
                  <tr onClick={(ev) => { if ((ev.target as HTMLElement).closest('button, input, select, a, textarea, label')) return; setOpen(expanded ? null : p.userId); }}
                    style={{ cursor: 'pointer', background: expanded ? 'var(--surface-2)' : undefined }} title={expanded ? undefined : 'Open the payslip'}>
                    <Td>
                      <div style={{ ...L.cellName, minWidth: 160 }}>{p.employeeName}</div>
                      <div style={L.cellSub}>{[p.employeeId, p.department].filter(Boolean).join(' · ') || '—'}</div>
                    </Td>
                    <Td right mono>
                      {/* The days to pay, typed over (7 Dec 2026, HR: "if I type 15 there, 16 becomes LOP"): whatever the calendar or the
                          paid-days template says, the rest of the days employed become loss of pay once saved. */}
                      {isDraft ? (
                        <input type="number" min={0} max={p.inputs.workingDays} step={0.5} value={e.paidDays ?? String(p.inputs.lopEnteredByHr ? p.inputs.payableDays : employed)}
                          onChange={(ev) => setEdit(p.userId, { paidDays: ev.target.value })} title="Type the days to pay: the rest become loss of pay" aria-label={`Days to pay, ${p.employeeName}`}
                          className="lk-in" style={{ ...cellInput, width: 64, borderColor: e.paidDays !== undefined ? 'var(--accent)' : 'var(--line-2)' }} />
                      ) : employed}
                    </Td>
                    <Td right>
                      <button type="button" onClick={() => { setLopChanged(false); setLopFor(p); }} title="See the days in the calendar, and change them" style={{ ...lopLink, fontSize: 14, fontWeight: 500, color: (typedLop ?? lopDays) > 0 ? 'var(--bad)' : 'var(--ok)' }}>{typedLop ?? lopDays}</button>
                      <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 2 }}>
                        {typedLop !== undefined ? `of ${employed} · ${e.paidDays} paid once saved` : p.inputs.lopEnteredByHr ? (
                          <>Typed earlier · calendar {p.inputs.workingDays - fromAttendance}{isDraft && <button type="button" onClick={() => void recalc({ userId: p.userId, what: 'lop' })} style={linkBtn}>use calendar</button>}</>
                        ) : `of ${employed} · ${p.inputs.payableDays} paid`}
                      </div>
                      {notEmployed && <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 2 }}>{notEmployed}</div>}
                      <Why rows={why.filter((c) => c.field === 'lop_days')} bare />
                    </Td>
                    <Td right mono>
                      {money2(p.grossPaise)}
                      <Why rows={why.filter((c) => c.field === 'overtime' || (c.field === 'component' && !isDeduction(c)))} />
                    </Td>
                    <Td right>
                      {isDraft ? (
                        <input type="number" min={0} value={tax} onChange={(ev) => setEdit(p.userId, { tax: ev.target.value })} className="lk-in" style={{ ...cellInput, width: 110, borderColor: e.tax !== undefined ? 'var(--accent)' : 'var(--line-2)' }} />
                      ) : (
                        <span>{money2(taxPaise)}</span>
                      )}
                      <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 2 }}>
                        {p.inputs.incomeTaxEnteredByHr ? (
                          <><span title={whyTax}>Entered</span>{isDraft && <button type="button" onClick={() => void recalc({ userId: p.userId, what: 'tax' })} style={linkBtn}>clear</button>}</>
                        ) : p.inputs.tds ? `TDS engine · ${p.inputs.tds.regime} regime${p.inputs.tds.configStatus === 'to_confirm' ? ' · slabs to confirm' : ''}` : 'None'}
                      </div>
                    </Td>
                    <Td right mono>
                      <span style={{ color: 'var(--bad)' }}>{money2(p.employeeDeductionsPaise)}</span>
                      <Why rows={why.filter(isDeduction)} />
                    </Td>
                    <Td right mono>
                      <strong style={{ fontWeight: 500 }}>{money2(p.netPayablePaise)}</strong>
                      {p.held && <div title="On notice: paid with their final settlement, not with this run" style={{ fontSize: 11.5, color: 'var(--warn)', marginTop: 2, fontFamily: 'inherit' }}>Held · on notice</div>}
                    </Td>
                    <Td right>
                      <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                        <button type="button" onClick={() => void downloadPayslipPdf(p, detail.company, detail.run).catch((e) => alert(e instanceof Error ? e.message : String(e)))} className="lk-btn" style={slipBtn}>Payslip</button>
                        {p.id && <button type="button" onClick={() => void downloadTdsSheetPdf(p.id!).catch((e) => alert(e instanceof Error ? e.message : String(e)))} className="lk-btn" style={slipBtn}>TDS sheet</button>}
                      </div>
                    </Td>
                  </tr>
                  {expanded && (
                    <tr>
                      <td colSpan={8} style={{ background: 'var(--surface-2)', padding: '16px 20px', borderBottom: '1px solid var(--line)', borderRadius: '0 0 14px 14px' }}>
                        {isDraft && (
                          <ThisMonthOnly
                            p={p}
                            items={oneTime}
                            edit={e}
                            onChange={(patch) => setEdit(p.userId, patch)}
                            saving={saving}
                            onSave={() => void recalc()}
                            pending={Object.keys(edits).length}
                            why={why}
                          />
                        )}
                        <SlipNumbers p={p} />
                      </td>
                    </tr>
                  )}
                </FragmentRows>
              );
            })}
          </tbody>
        </table>
      </Card>}
      {explain && <LossOfPayExplainer userId={explain.userId} payslip={explain} window={{ from: run.periodFrom, to: run.periodTo }} onClose={() => onExplain(null)} />}
      {lopFor && (
        <LopCalendar
          slip={lopFor}
          period={run.period}
          editable={isDraft || run.status === 'pending_approval'}
          onMarked={() => setLopChanged(true)}
          onExplain={() => onExplain(lopFor)}
          onClose={() => void closeLop()}
        />
      )}
    </div>
  );
}

/**
 * One person's loss of pay for the run's month on their attendance calendar:
 * the days that cost pay ringed, and any day can be marked from here (while the
 * run is open). The run recalculates from the calendar when this closes.
 */
/** "26 Sep – 25 Oct 2026 · 31 base days" for a run whose dates are not its calendar month; else nothing. */
function payDates(run: PayrollRunDTO): string | undefined {
  if (!run.periodFrom || !run.periodTo) return undefined;
  const day = (iso: string, year: boolean) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
  const days = Math.round((Date.parse(run.periodTo) - Date.parse(run.periodFrom)) / 86_400_000) + 1;
  const calendar = run.periodFrom === `${run.period}-01` && run.periodTo.slice(0, 7) === run.period && days === new Date(Date.UTC(Number(run.period.slice(0, 4)), Number(run.period.slice(5, 7)), 0)).getUTCDate();
  if (calendar && run.baseDays === days) return undefined;
  return `${day(run.periodFrom, false)} – ${day(run.periodTo, true)}${run.baseDays && run.baseDays !== days ? ` · ${run.baseDays} base days` : ''}`;
}

function LopCalendar({ slip, period, editable, onMarked, onExplain, onClose }: {
  slip: PayslipDTO; period: string; editable: boolean; onMarked: () => void; onExplain: () => void; onClose: () => void;
}) {
  const month = new Date(`${period}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const rules = (slip.inputs.attendanceDeductions ?? []).filter((l) => l.days > 0 && !isNotEmployedLine(slip.inputs, l));
  const lopDays = lossOfPayDaysOf(slip.inputs);
  const notEmployed = notEmployedNote(slip);
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex: 60, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '40px 16px', overflowY: 'auto' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'var(--surface)', borderRadius: 'var(--r-lg)', width: 'min(1040px, 100%)', boxShadow: 'var(--shadow-lg)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '16px 20px', borderBottom: '1px solid var(--line)' }}>
          <div style={{ flex: 1 }}>
            <div style={L.modalTitle}>{slip.employeeName} · loss of pay, {month}</div>
            <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 2 }}>
              <strong style={{ color: 'var(--bad)', fontWeight: 500 }}>{lopDays} LOP {lopDays === 1 ? 'day' : 'days'}</strong> of {employedDaysOf(slip.inputs)}
              {rules.length > 0 && <> · {rules.map((l) => `${l.label} ${l.count} → ${l.days}`).join(' · ')}</>}
              {notEmployed && <> · {notEmployed}</>}
              {' · '}<button type="button" onClick={onExplain} style={{ ...linkBtn, marginLeft: 0 }}>how it adds up</button>
            </div>
          </div>
          <button type="button" onClick={onClose} className="lk-btn" style={ghostBtn}>Done</button>
        </div>
        <div style={{ padding: 20 }}>
          <EmployeeCalendar
            userId={slip.userId}
            initial={null}
            onChanged={() => undefined}
            startMonth={period}
            editableMonth={editable ? period : undefined}
            highlight={(d) => (d.status === 'absent' ? 'LOP' : d.status === 'half_day' ? 'LOP ½' : d.status === 'unpaid_leave' ? (d.halfDay ? 'LOP ½' : 'LOP') : null)}
            onMarked={onMarked}
          />
          {!editable && <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 12 }}>This run is submitted, so its days are locked. Reopen it to change them.</div>}
        </div>
      </div>
    </div>
  );
}

// This month only, for one person (24 Nov 2026, HR): the pay items given this month are listed, more are
// added from a dropdown (overtime pay, the company's one-time earnings and deductions: arrears, bonus, extra
// days, an advance recovered…), and Save recalculates the run at once so gross, deductions and net pay show
// the change. Kept on the run until changed; the × clears one.
function ThisMonthOnly({ p, items, edit, onChange, saving, onSave, pending, why }: { p: PayslipDTO; items: PayHeadDTO[]; edit: Edit; onChange: (patch: Edit) => void; saving: boolean; onSave: () => void; pending: number; why: RunChangeDTO[] }) {
  const saved = p.inputs.componentAmounts ?? {};
  const value = (code: string) => edit.amounts?.[code] ?? (saved[code] !== undefined ? String(saved[code] / 100) : '');
  const ot = edit.overtime ?? (p.inputs.overtimePaise ? String(p.inputs.overtimePaise / 100) : '');
  const OT = '__overtime';
  // Approved overtime as the rule read it: days when the template pays by the day, hours otherwise.
  const otApproved = p.inputs.overtimeByDay ? `${p.inputs.approvedOtDays ?? 0} ${p.inputs.approvedOtDays === 1 ? 'day' : 'days'} approved` : `${p.inputs.approvedOtHours} h approved`;
  const otHint = p.inputs.approvedOtHours ? `${otApproved}${!p.inputs.overtimeEnteredByHr && p.inputs.overtimePaise > 0 ? ' · paid by the template’s rule' : ''}` : 'earning';
  // LOP days (30 Nov 2026, HR): HR types days; the run deducts that many days' pay at the monthly rate as a line
  // of its own, without touching the calendar or paid days.
  const LOP = '__lop_days';
  const lop = edit.hrLop ?? (p.inputs.hrLopDays ? String(p.inputs.hrLopDays) : '');
  const oneTimeEarned = Object.entries(saved).filter(([c]) => items.some((h) => h.code === c && h.category !== 'deduction')).reduce((t, [, v]) => t + v, 0);
  const perDay = p.inputs.workingDays > 0 ? Math.max(0, p.earnings.reduce((t, l) => t + l.fullPaise, 0) - oneTimeEarned) / p.inputs.workingDays : 0;
  const lopSaved = p.deductions.find((d) => d.key === 'hr_lop')?.amountPaise;
  const lopHint = Number(lop) > 0
    ? `${edit.hrLop !== undefined ? 'about ' : ''}${money2(edit.hrLop !== undefined || lopSaved === undefined ? Math.round((perDay * Number(lop)) / 100) * 100 : lopSaved)} deducted · ${money2(Math.round(perDay))} a day`
    : `days · ${money2(Math.round(perDay))} a day`;
  const all = [
    { code: OT, label: 'Overtime pay', hint: otHint, kind: 'earning' as const },
    ...items.map((h) => ({ code: h.code, label: h.payslipName ?? h.name, hint: h.category === 'deduction' ? 'deduction' : 'one-time earning', kind: h.category === 'deduction' ? 'deduction' as const : 'earning' as const })),
    { code: LOP, label: 'LOP days', hint: lopHint, kind: 'deduction' as const },
  ];
  const get = (code: string) => (code === OT ? ot : code === LOP ? lop : value(code));
  const put = (code: string, v: string) => (code === OT ? onChange({ overtime: v }) : code === LOP ? onChange({ hrLop: v }) : onChange({ amounts: { ...(edit.amounts ?? {}), [code]: v } }));
  const touched = (code: string) => (code === OT ? edit.overtime !== undefined : code === LOP ? edit.hrLop !== undefined : edit.amounts?.[code] !== undefined);
  // The reason saved with the figure, until it is typed over.
  const whyOf = (code: string) => (touched(code) ? undefined : why.find((c) => (code === OT ? c.field === 'overtime' : code === LOP ? c.field === 'hr_lop_days' : c.field === 'component' && c.code === code))?.reason);
  // Shown: anything with an amount, saved or typed, and anything just added from the menu.
  const [added, setAdded] = useState<string[]>([]);
  const [menu, setMenu] = useState(false);
  const shown = all.filter((x) => added.includes(x.code) || (get(x.code) !== '' && Number(get(x.code)) !== 0) || (touched(x.code) && get(x.code) !== ''));
  const left = all.filter((x) => !shown.some((y) => y.code === x.code));
  const groups = [
    { title: 'Earnings', rows: left.filter((x) => x.kind === 'earning') },
    { title: 'Deductions', rows: left.filter((x) => x.kind === 'deduction') },
  ].filter((g) => g.rows.length);
  return (
    <div style={{ marginBottom: 16, paddingBottom: 16, borderBottom: '1px dashed var(--line-2)' }} onClick={(ev) => ev.stopPropagation()}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
        <div style={{ ...L.eyebrow, margin: 0 }}>This month only</div>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10 }}>
          {pending > 0 && <span style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{pending} {pending === 1 ? 'person' : 'people'} changed, not saved yet</span>}
          <button type="button" onClick={onSave} disabled={saving || pending === 0} className="lk-btn-p" style={{ ...primaryBtn, opacity: saving || pending === 0 ? 0.55 : 1 }}
            title="Saves every change in this run, for everyone, and recalculates once">
            {saving ? 'Recalculating…' : 'Save & recalculate'}
          </button>
        </div>
      </div>
      {p.inputs.arrears && p.inputs.arrears.payHeadCode && p.inputs.arrears.workedOutPaise > 0 && (() => {
        // Worked out from a back-dated revision; HR can leave it, not pay it (0), or type another figure on its line.
        const a = p.inputs.arrears!;
        const code = a.payHeadCode!;
        const typed = touched(code) ? get(code) : a.status === 'entered_by_hr' ? String(a.paidPaise / 100) : undefined;
        return (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12.5, marginBottom: 12, color: 'var(--ink-2)' }}>
            <span>Salary arrears worked out: <strong style={{ fontWeight: 500 }}>{money2(a.workedOutPaise)}</strong>{typed !== undefined && typed !== '' ? ` · paying ${money2(Math.round(Number(typed) * 100))} as typed` : ''}</span>
            {typed === undefined || typed === ''
              ? <button type="button" onClick={() => put(code, '0')} style={linkBtn}>Don't pay this month</button>
              : <button type="button" onClick={() => put(code, '')} style={linkBtn}>Pay the worked-out figure</button>}
          </div>
        );
      })()}
      {shown.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 10, marginBottom: 12 }}>
          {shown.map((x) => (
            <div key={x.code} style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: '10px 12px', background: 'var(--surface)', border: `1px solid ${touched(x.code) ? 'var(--accent)' : 'var(--line)'}`, borderRadius: 12 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{x.label}</div>
                <div style={{ fontSize: 11.5, color: x.kind === 'deduction' ? 'var(--bad)' : 'var(--ink-3)' }}>{x.hint}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', border: '1px solid var(--line-2)', borderRadius: 8, padding: '0 8px', background: 'var(--surface)' }}>
                {x.code !== LOP && <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>₹</span>}
                <input type="number" min={0} step={x.code === LOP ? 0.5 : undefined} max={x.code === LOP ? p.inputs.workingDays : undefined} autoFocus={added[added.length - 1] === x.code} value={get(x.code)} placeholder="0" onChange={(ev) => put(x.code, ev.target.value)}
                  aria-label={x.code === LOP ? 'Loss of pay days' : `${x.label} amount`}
                  style={{ width: x.code === LOP ? 64 : 96, border: 0, outline: 'none', background: 'transparent', font: 'inherit', fontSize: 13.5, padding: '7px 4px', color: 'var(--ink)', textAlign: 'right' }} />
                {x.code === LOP && <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>days</span>}
              </div>
              <button type="button" title="Remove for this month" aria-label={`Remove ${x.label}`} onClick={() => { put(x.code, ''); setAdded((a) => a.filter((c) => c !== x.code)); }}
                style={{ border: 0, background: 'none', color: 'var(--ink-3)', cursor: 'pointer', fontSize: 18, lineHeight: 1, padding: '0 2px' }}>×</button>
              {whyOf(x.code) && <div style={{ flexBasis: '100%', fontSize: 11.5, lineHeight: 1.35, color: 'var(--ink-2)', overflowWrap: 'anywhere' }}>{whyOf(x.code)}</div>}
            </div>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        {left.length > 0 && (
          <div style={{ position: 'relative' }}>
            <button type="button" onClick={() => setMenu((m) => !m)} aria-expanded={menu} className="lk-btn"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 36, padding: '0 14px', borderRadius: 999, border: '1px dashed var(--line-2)', background: 'var(--surface)', color: 'var(--accent-ink, var(--ink))', font: 'inherit', fontSize: 13, fontWeight: 500, cursor: 'pointer' }}>
              <span aria-hidden style={{ fontSize: 16, lineHeight: 1 }}>+</span> Add pay item
            </button>
            {menu && (
              <>
                <div onClick={() => setMenu(false)} style={{ position: 'fixed', inset: 0, zIndex: 20 }} />
                <div role="menu" style={{ position: 'absolute', top: 42, left: 0, zIndex: 21, width: 300, maxHeight: 320, overflowY: 'auto', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 14, boxShadow: 'var(--shadow-lg)', padding: 6 }}>
                  {groups.map((g) => (
                    <div key={g.title}>
                      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink-3)', padding: '8px 10px 4px' }}>{g.title}</div>
                      {g.rows.map((x) => (
                        <button key={x.code} type="button" role="menuitem" onClick={() => { setAdded((a) => [...a, x.code]); setMenu(false); }}
                          className="lk-menu-item"
                          style={{ display: 'flex', width: '100%', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, padding: '8px 10px', border: 0, borderRadius: 10, background: 'transparent', font: 'inherit', fontSize: 13, color: 'var(--ink)', cursor: 'pointer', textAlign: 'left' }}
                          onMouseEnter={(ev) => { ev.currentTarget.style.background = 'var(--surface-2)'; }}
                          onMouseLeave={(ev) => { ev.currentTarget.style.background = 'transparent'; }}>
                          <span>{x.label}</span>
                          {x.code === OT && p.inputs.approvedOtHours ? <span style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{otApproved}</span> : null}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
        <span style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{shown.length === 0 ? 'Nothing extra this month. ' : ''}Change as many people as you need, then Save &amp; recalculate once. One-time earnings are paid on top of the monthly CTC.</span>
      </div>
    </div>
  );
}

// Export (Excel) asks what to export (30 Nov 2026, HR): PF, TDS, or both in one file (a sheet each).
function ExportChoice({ period, onPick, onClose }: { period: string; onPick: (c: StatutoryExport) => void; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const opts: { c: StatutoryExport; title: string; sub: string }[] = [
    { c: 'pf', title: 'PF', sub: 'Everyone with PF (with or without TDS) · every register column, with UAN and the TDS columns' },
    { c: 'tds', title: 'TDS', sub: 'People with TDS and no PF · every register column except PF, plus PAN' },
    { c: 'both', title: 'Both', sub: 'Everyone (PF and TDS, either or neither) · every column, plus UAN and PAN' },
  ];
  return (
    <div role="dialog" aria-modal="true" aria-label="Export" onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(20,20,30,.35)', display: 'grid', placeItems: 'center', padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(440px, 100%)', background: 'var(--surface)', borderRadius: 18, boxShadow: 'var(--shadow-lg)', padding: 22, display: 'grid', gap: 14 }}>
        <div>
          <div style={{ fontSize: 17, fontWeight: 600 }}>Export {period}</div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2 }}>Choose what goes in the Excel file.</div>
        </div>
        <div style={{ display: 'grid', gap: 8 }}>
          {opts.map((o, i) => (
            <button key={o.c} type="button" autoFocus={i === 0} onClick={() => onPick(o.c)} className="lk-btn"
              style={{ textAlign: 'left', display: 'grid', gap: 2, padding: '12px 14px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)', font: 'inherit', cursor: 'pointer', color: 'var(--ink)' }}>
              <span style={{ fontSize: 14, fontWeight: 600 }}>{o.title}</span>
              <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>{o.sub}</span>
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>The full Salary Register is in Payroll › Reports.</span>
          <button type="button" onClick={onClose} className="lk-ghost" style={{ border: 0, background: 'none', font: 'inherit', fontSize: 13, color: 'var(--ink-2)', cursor: 'pointer' }}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

function FragmentRows({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

// Every number on one payslip: earnings at the monthly rate and as paid,
// reimbursements, deductions, and what the employer pays on top.
function SlipNumbers({ p }: { p: PayslipDTO }) {
  const reimbLines = p.reimbursementLines ?? [];
  const claims = p.reimbursementsPaise - reimbLines.reduce((t, r) => t + r.amountPaise, 0);
  const e = p.employer;
  const row = (label: string, value: number, opts: { strong?: boolean; muted?: boolean; sub?: string } = {}) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', fontSize: 13, fontWeight: opts.strong ? 500 : 400, color: opts.muted ? 'var(--ink-3)' : 'var(--ink)' }}>
      <span>{label}{opts.sub && <span style={{ color: 'var(--ink-3)', fontWeight: 400 }}> · {opts.sub}</span>}</span>
      <span style={{ fontVariantNumeric: 'tabular-nums' }}>{money2(value)}</span>
    </div>
  );
  const head = (t: string) => <div style={{ ...L.eyebrow, margin: '0 0 6px' }}>{t}</div>;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 28 }}>
      <div>
        {head('Earnings')}
        {salarySplitText(p.inputs) && <div style={{ fontSize: 11.5, color: 'var(--ink-3)', margin: '-2px 0 6px', lineHeight: 1.45 }}>Paid by date: {salarySplitText(p.inputs)}</div>}
        {/* A one-time item not given this month (₹0 at ₹0) is left out: "This month only" above is where it is added. */}
        {p.earnings.filter((l) => l.paidPaise !== 0 || l.fullPaise !== 0).map((l) => (
          <div key={l.code}>{row(l.name, l.paidPaise, { muted: l.hidden, sub: [l.fullPaise !== l.paidPaise ? `rate ${money2(l.fullPaise)}` : '', l.hidden ? 'not on payslip' : ''].filter(Boolean).join(' · ') || undefined })}</div>
        ))}
        {p.inputs.overtimePaise > 0 && row('Overtime', p.inputs.overtimePaise)}
        {row('Gross pay', p.grossPaise, { strong: true })}
        {(reimbLines.length > 0 || claims > 0) && <div style={{ height: 10 }} />}
        {reimbLines.map((r) => <div key={r.code}>{row(r.name, r.amountPaise, { muted: r.hidden })}</div>)}
        {claims > 0 && row('Expense claims', claims)}
        {p.reimbursementsPaise > 0 && row('Total reimbursements', p.reimbursementsPaise, { strong: true })}
      </div>
      <div>
        {head('Deductions')}
        {p.deductions.length === 0 && <div style={{ color: 'var(--ink-3)', fontSize: 13 }}>None</div>}
        {p.deductions.map((d) => <div key={d.key}>{row(d.name, d.amountPaise, { muted: d.hidden })}</div>)}
        {row('Total deductions', p.employeeDeductionsPaise, { strong: true })}
        <div style={{ height: 10 }} />
        {row('Net pay', p.netPayablePaise, { strong: true })}
        {p.held && <div style={{ fontSize: 12, color: 'var(--warn)', marginTop: 4 }}>Held since notice began ({p.held.since}): paid with their final settlement, not with this run.</div>}
        <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 6 }}>
          {employedDaysOf(p.inputs)} days · {p.inputs.payableDays} paid · {lossOfPayDaysOf(p.inputs)} loss of pay{notEmployedOf(p.inputs).days > 0 && ` · ${notEmployedNote(p)}`} · PF wage {money2(p.pfWagePaise)}
        </div>
      </div>
      <div>
        {head('Employer contributions')}
        {e ? (
          <>
            {row('EPF employer', e.epfPaise)}
            {row('EPS employer', e.epsPaise)}
            {row('EDLI employer', e.edliPaise)}
            {row('EPF admin charges', e.adminPaise)}
            {row('ESI employer', e.esiPaise)}
            {row('LWF employer', e.lwfPaise)}
            {row('Benefits (gratuity…)', e.benefitsPaise)}
            {row('Total employer contributions', e.totalPaise, { strong: true })}
          </>
        ) : (
          row('EPF + EPS employer', p.epf.employerEpfPaise + p.epf.employerEpsPaise)
        )}
        <div style={{ height: 10 }} />
        {row('Cost to company this month', p.employerCostPaise, { strong: true })}
        {p.monthlyCtcPaise ? row('Monthly CTC', p.monthlyCtcPaise, { muted: true }) : null}
      </div>
      {p.inputs.tds && !p.inputs.incomeTaxEnteredByHr && (
        <div style={{ gridColumn: '1 / -1', borderTop: '1px dashed var(--line-2)', paddingTop: 12 }}>
          {head(`Income tax · FY ${p.inputs.tds.fy} · ${p.inputs.tds.regime} regime${p.inputs.tds.configStatus === 'to_confirm' ? ' · slabs to confirm' : ''}`)}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0 28px' }}>
            {row('Projected salary for the year', p.inputs.tds.grossSalaryPaise)}
            {row('Standard deduction', p.inputs.tds.standardDeductionPaise)}
            {p.inputs.tds.hraExemptPaise > 0 && row('HRA exemption', p.inputs.tds.hraExemptPaise)}
            {p.inputs.tds.chapterVIAPaise > 0 && row('Chapter VI-A (80C, 80D…)', p.inputs.tds.chapterVIAPaise)}
            {p.inputs.tds.homeLoanPaise > 0 && row('Home loan interest', p.inputs.tds.homeLoanPaise)}
            {row('Taxable income', p.inputs.tds.taxableIncomePaise, { strong: true })}
            {row('Tax on slabs', p.inputs.tds.slabTaxPaise)}
            {p.inputs.tds.rebatePaise > 0 && row('Rebate 87A', p.inputs.tds.rebatePaise)}
            {p.inputs.tds.surchargePaise > 0 && row('Surcharge', p.inputs.tds.surchargePaise)}
            {row('Cess 4%', p.inputs.tds.cessPaise)}
            {row('Tax for the year', p.inputs.tds.annualTaxPaise, { strong: true })}
            {row('Already withheld', p.inputs.tds.alreadyDeductedPaise)}
            {row(`This month (÷ ${p.inputs.tds.monthsLeft} months left)`, p.inputs.tds.monthlyTdsPaise, { strong: true })}
          </div>
        </div>
      )}
      {p.inputs.arrears && (
        <div style={{ gridColumn: '1 / -1', borderTop: '1px dashed var(--line-2)', paddingTop: 12 }}>
          {head(`Salary arrears · ${ARREARS_STATUS[p.inputs.arrears.status]}`)}
          {p.inputs.arrears.items.map((i) => (
            <div key={`${i.revisionKey}|${i.from}`} style={{ marginBottom: 6 }}>
              <div style={{ fontSize: 12.5, color: i.notInSowaka ? 'var(--warn)' : 'var(--ink-2)' }}>{arrearsItemText(i)}</div>
              {i.lines.map((l) => (
                <div key={l.code}>{row(l.name, l.amountPaise, { muted: true, sub: `${money2(l.oldMonthlyPaise)} → ${money2(l.newMonthlyPaise)} a month` })}</div>
              ))}
            </div>
          ))}
          {row('Paid with this run', p.inputs.arrears.paidPaise, { strong: true })}
        </div>
      )}
    </div>
  );
}

const ARREARS_STATUS: Record<NonNullable<PayslipDTO['inputs']['arrears']>['status'], string> = {
  paid: 'worked out and paid',
  entered_by_hr: 'amount typed on this run',
  not_set_up: 'not paid: mark a one-time earning as Arrears on Salary Components, then recalculate',
  negative: 'the revision lowered pay: nothing is recovered automatically',
};

const cellInput: CSSProperties = { width: 76, height: 34, padding: '0 10px', border: '1px solid var(--line-2)', borderRadius: 10, fontSize: 13, fontFamily: 'inherit', textAlign: 'right', background: 'var(--surface)', color: 'var(--ink)' };
const linkBtn: CSSProperties = { background: 'none', border: 'none', color: 'var(--accent-ink)', cursor: 'pointer', fontSize: 11.5, fontWeight: 500, marginLeft: 6, padding: 0 };

/** Under a figure on the Payslips tab: what HR typed and the reason given for it (bare: the reason alone). */
function Why({ rows, bare }: { rows: RunChangeDTO[]; bare?: boolean }) {
  return (
    <>
      {rows.map((c) => (
        <div key={c.id} style={whyLine}>
          {!bare && <span style={{ color: 'var(--ink-2)' }}>{c.label} {c.unit === 'days' ? `${c.after} ${c.after === 1 ? 'day' : 'days'}` : money2(c.after ?? 0)} · </span>}{c.reason}
        </div>
      ))}
    </>
  );
}
const whyLine: CSSProperties = { fontSize: 11.5, lineHeight: 1.35, color: 'var(--ink-3)', marginTop: 3, marginLeft: 'auto', width: 'max-content', maxWidth: 160, whiteSpace: 'normal', overflowWrap: 'anywhere', fontVariantNumeric: 'normal' };

function Th({ children, right }: { children?: ReactNode; right?: boolean }) {
  return <th style={{ ...L.th, textAlign: right ? 'right' : 'left' }}>{children}</th>;
}
function Td({ children, right, mono }: { children: ReactNode; right?: boolean; mono?: boolean }) {
  return <td style={{ ...L.td, textAlign: right ? 'right' : 'left', fontVariantNumeric: mono ? 'tabular-nums' : undefined }}>{children}</td>;
}

const labelStyle: CSSProperties = { ...L.label };
const inputStyle: CSSProperties = { ...L.input, width: undefined };
const tableStyle: CSSProperties = { ...L.table };
const primaryBtn: CSSProperties = { ...L.btnPrimary };
const approveBtn: CSSProperties = { ...L.btnPrimary, background: 'var(--ok-solid)', boxShadow: '0 8px 18px -10px var(--ok-solid)' };
const ghostBtn: CSSProperties = { ...L.btn };

const slipBtn: CSSProperties = { ...L.btnSm };

const lopLink: CSSProperties = { background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'var(--bad)', fontWeight: 500, fontSize: 14, fontFamily: 'inherit', textDecoration: 'underline', textDecorationStyle: 'dotted', textUnderlineOffset: 3 };
