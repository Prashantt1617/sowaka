// Payroll › Reports — what the finished runs add up to, as Zoho's payroll
// reports lay it out: Payroll Summary, Salary Register (one month), Payroll
// Liability Summary, Professional Tax (month and year) and each run's payment
// list. Every report can include draft runs to preview a month, and exports
// to Excel.
import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useStore } from '../store';
import { ApiError } from '../../services/http';
import { Card, EmptyRow, ListPending } from '../ui';
import type { LoadState } from '../ui';
import { BankFileDialog } from './BankFile';
import * as Lk from './look';
import './look.css';
import {
  getLiabilitySummary, getRunPaymentDetails, getPayrollSummary, getPtAnnual, getPtSummary, getSalaryRegister, listRuns,
  type LiabilityReport, type PaymentDetailsReport, type PayrollRunDTO, type PayrollSummaryReport, type PtAnnualReport, type PtSummaryReport, type SalaryRegisterReport,
} from '../../services/payroll';

export type ReportKey = 'summary' | 'register' | 'liability' | 'pt' | 'ptannual' | 'payments';
const GROUPS: { title: string; items: { key: ReportKey; label: string; hint: string }[] }[] = [
  { title: 'Payroll overview', items: [
    { key: 'summary', label: 'Payroll Summary', hint: 'Every component paid over a period, and net pay' },
    { key: 'register', label: 'Salary Register – Monthly', hint: 'One row per person for a month, every column' },
    { key: 'liability', label: 'Payroll Liability Summary', hint: 'What is owed to EPFO, ESIC, the tax department and states' },
  ] },
  { title: 'Statutory', items: [
    { key: 'pt', label: 'Professional Tax Summary', hint: 'PT per person for a month' },
    { key: 'ptannual', label: 'PT Annual Return Statement', hint: 'PT per month for a financial year' },
  ] },
  { title: 'Payments', items: [
    { key: 'payments', label: 'Employee Payment Details', hint: 'Who is paid how much, and how, for a run; Bank file makes the bank upload' },
  ] },
];
/** Where the dashboard's "View details" lands. */
export const OPEN_REPORT_KEY = 'sowaka.payrollReports.open';

const STATUS: Record<string, string> = { draft: 'Draft', pending_approval: 'Awaiting approval', approved: 'Approved', paid: 'Paid' };
const money = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const rupees = (paise: number) => Math.round(paise) / 100;
const monthLabel = (p: string) => new Date(`${p}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const thisMonth = () => new Date().toISOString().slice(0, 7);
const fyOf = (p: string) => { const [y, m] = p.split('-').map(Number); const s = m >= 4 ? y : y - 1; return `${s}-${String((s + 1) % 100).padStart(2, '0')}`; };
const fyStart = (fy: string) => `${fy.slice(0, 4)}-04`;
const prevMonth = (p: string) => { const [y, m] = p.split('-').map(Number); const d = new Date(Date.UTC(y, m - 2, 1)); return d.toISOString().slice(0, 7); };

async function exportXlsx(filename: string, title: string[], header: string[], rows: (string | number)[][], footer?: (string | number)[]) {
  // The spreadsheet library is large; it is fetched the first time someone exports.
  const XLSX = await import('xlsx');
  const aoa: (string | number)[][] = [...title.map((t) => [t]), [], header, ...rows, ...(footer ? [footer] : [])];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = header.map((h) => ({ wch: Math.max(12, Math.min(32, h.length + 2)) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, filename.slice(0, 31));
  XLSX.writeFile(wb, `${filename}.xlsx`);
}

/**
 * The run's Salary Register for PF or TDS (30 Nov 2026, HR): PF = everyone with PF (with or without TDS), every register column,
 * with UAN and the TDS columns (1 Dec 2026); TDS = people with TDS and no PF, every column but the PF ones, plus PAN; Both = everyone,
 * every column, plus UAN and PAN. ESI, PT and LWF stay in all three. One sheet. People who have left the company
 * (last working day passed, or offboarded) are left out of all three; people on notice stay.
 */
export type StatutoryExport = 'pf' | 'tds' | 'both';
type Tag = 'pf' | 'tds' | '';
export async function exportStatutory(choice: StatutoryExport, d: SalaryRegisterReport): Promise<void> {
  type Row = SalaryRegisterReport['rows'][number];
  const c = d.columns;
  const PF_DED = new Set(['epf']);
  const PF_ER = new Set(['epf', 'eps', 'edli', 'admin']);
  // Every column of the Salary Register export, each tagged PF, TDS or neither.
  const cols: { h: string; tag: Tag; v: (r: Row) => string | number }[] = [
    { h: 'Employee Number', tag: '', v: (r) => r.employeeId }, { h: 'Employee Name', tag: '', v: (r) => r.name },
    { h: 'Department', tag: '', v: (r) => r.department }, { h: 'Designation', tag: '', v: (r) => r.designation },
    { h: 'Work Location', tag: '', v: (r) => r.workLocation }, { h: 'Date of Joining', tag: '', v: (r) => r.joiningDate },
    { h: 'Payment Mode', tag: '', v: (r) => r.paymentMode }, { h: 'Bank Name', tag: '', v: (r) => r.bankName },
    { h: 'Account Number', tag: '', v: (r) => r.accountNumber }, { h: 'IFSC', tag: '', v: (r) => r.ifsc },
    { h: 'UAN', tag: 'pf', v: (r) => r.uan ?? '' }, { h: 'PAN', tag: 'tds', v: (r) => r.pan ?? '' },
    { h: 'CTC (per annum)', tag: '', v: (r) => rupees(r.annualCtcPaise) }, { h: 'Base Days', tag: '', v: (r) => r.baseDays },
    { h: 'Days Employed', tag: '', v: (r) => r.employedDays ?? r.baseDays }, { h: 'Loss Of Pay', tag: '', v: (r) => r.lopDays },
    { h: 'Paid Days', tag: '', v: (r) => r.paidDays }, { h: 'LOP From', tag: '', v: (r) => r.lopSource ?? '' },
    { h: 'LOP Breakdown', tag: '', v: (r) => r.lopBreakdown ?? '' }, { h: 'Paid Leave Covered (days)', tag: '', v: (r) => r.paidLeaveCoveredDays ?? 0 },
    { h: 'Gross (full month)', tag: '', v: (r) => rupees(r.fullGrossPaise ?? 0) }, { h: 'LOP Amount', tag: '', v: (r) => rupees(r.lopAmountPaise ?? 0) },
    { h: 'Not Employed Days', tag: '', v: (r) => r.notEmployedDays ?? 0 }, { h: 'Not Employed Amount', tag: '', v: (r) => rupees(r.notEmployedAmountPaise ?? 0) },
    ...c.earnings.map((x) => ({ h: x.name, tag: '' as Tag, v: (r: Row) => rupees(r.earnings[x.code] ?? 0) })),
    { h: 'Gross Pay', tag: '', v: (r) => rupees(r.grossPaise) },
    ...c.reimbursements.map((x) => ({ h: x.name, tag: '' as Tag, v: (r: Row) => rupees(r.reimbursements[x.code] ?? 0) })),
    { h: 'Total Reimbursements', tag: '', v: (r) => rupees(r.reimbursementsPaise) },
    { h: 'PF Wage', tag: 'pf', v: (r) => rupees(r.pfWagePaise ?? 0) },
    ...c.deductions.map((x) => ({ h: x.name, tag: (PF_DED.has(x.key) ? 'pf' : '') as Tag, v: (r: Row) => rupees(r.deductions[x.key] ?? 0) })),
    { h: 'Taxable Pay', tag: 'tds', v: (r) => rupees(r.taxablePaise ?? 0) },
    { h: 'Tax on Income', tag: 'tds', v: (r) => rupees(r.taxOnIncomePaise) }, { h: 'Surcharge', tag: 'tds', v: (r) => rupees(r.surchargePaise) },
    { h: 'Cess', tag: 'tds', v: (r) => rupees(r.cessPaise) }, { h: 'Total Income Tax', tag: 'tds', v: (r) => rupees(r.incomeTaxPaise) },
    { h: 'Total Deductions', tag: '', v: (r) => rupees(r.totalDeductionsPaise) },
    ...c.employer.map((x) => ({ h: `${x.name} (Employer)`, tag: (PF_ER.has(x.key) ? 'pf' : '') as Tag, v: (r: Row) => rupees(r.employer[x.key] ?? 0) })),
    { h: 'Total Employer Contributions', tag: '', v: (r) => rupees(r.employerTotalPaise) },
    { h: 'Net Pay', tag: '', v: (r) => rupees(r.netPayPaise) },
  ];
  // Columns (1 Dec 2026, HR): the PF file holds people with PF and TDS too, so it keeps the TDS columns (tax for those,
  // ₹0 for PF-only people) as well as the PF ones; the TDS file (nobody in it has PF) leaves the PF columns out.
  const keep = cols.filter((x) => choice === 'both' || choice === 'pf' || x.tag === '' || x.tag === choice);
  // Only people who still work here (30 Nov 2026, HR): leavers stay on the run, not in these files.
  // Who goes in (30 Nov 2026, HR): PF = everyone with PF (PF only, and PF with TDS); TDS = TDS and no PF; Both =
  // everyone (both, one, or neither). By this month's payslip. People who have left stay out of all three.
  const hasPf = (r: Row) => (r.deductions.epf ?? 0) > 0 || (r.employer.epf ?? 0) > 0;
  const hasTds = (r: Row) => r.incomeTaxPaise > 0;
  const rows = d.rows.filter((r) => !r.exited).filter((r) => choice === 'both'
    || (choice === 'pf' ? hasPf(r) : hasTds(r) && !hasPf(r)));
  const title = choice === 'pf' ? 'Salary Register - PF' : choice === 'tds' ? 'Salary Register - TDS' : 'Salary Register - PF and TDS';
  return exportXlsx(`${title} - ${d.period}`, [title, monthLabel(d.period)], keep.map((x) => x.h), rows.map((r) => keep.map((x) => x.v(r))));
}

export function PayrollReports() {
  const { flash } = useStore();
  const [active, setActive] = useState<ReportKey>(() => {
    try { const k = localStorage.getItem(OPEN_REPORT_KEY) as ReportKey | null; if (k) { localStorage.removeItem(OPEN_REPORT_KEY); return k; } } catch { /* storage blocked */ }
    return 'summary';
  });
  const [includeDrafts, setIncludeDrafts] = useState(false);
  const [period, setPeriod] = useState(prevMonth(thisMonth()));
  const [from, setFrom] = useState(fyStart(fyOf(thisMonth())));
  const [to, setTo] = useState(thisMonth());
  const [fy, setFy] = useState(fyOf(thisMonth()));
  const [runs, setRuns] = useState<PayrollRunDTO[]>([]);
  const [runId, setRunId] = useState('');
  // Paired with the report it belongs to: switching reports never draws one report with another's data.
  const [loaded, setLoaded] = useState<{ kind: ReportKey; data: unknown } | null>(null);
  const data = loaded?.kind === active ? loaded.data : null;
  const [loading, setLoading] = useState(true);
  // A failed report says so, with Retry, rather than "Nothing to show".
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Payment details needs the run list first: until then it is loading, not "No payroll runs yet".
  const [runsState, setRunsState] = useState<LoadState>('loading');
  // Bank file (7 Dec 2026, HR): the chosen run's net pay in the bank's bulk-payment layout.
  const [bankFileOpen, setBankFileOpen] = useState(false);

  useEffect(() => {
    setRunsState('loading');
    void listRuns()
      .then((rs) => { setRuns(rs); setRunsState('ready'); if (!runId && rs[0]) setRunId(rs[0].id); })
      .catch(() => { setRuns([]); setRunsState('error'); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  useEffect(() => {
    if (active === 'payments' && runsState !== 'ready') return;
    let live = true;
    setLoading(true);
    setFailed(false);
    setLoaded(null);
    const load = (): Promise<unknown> => {
      switch (active) {
        case 'summary': return getPayrollSummary(from, to, includeDrafts);
        case 'register': return getSalaryRegister(period, includeDrafts);
        case 'liability': return getLiabilitySummary(from, to, includeDrafts);
        case 'pt': return getPtSummary(period, includeDrafts);
        case 'ptannual': return getPtAnnual(fy, includeDrafts);
        case 'payments': return runId ? getRunPaymentDetails(runId) : Promise.resolve(null);
      }
    };
    void load()
      .then((d) => { if (live) setLoaded({ kind: active, data: d }); })
      .catch((e) => { if (live) { setFailed(true); flash(e instanceof ApiError ? e.message : 'Could not load the report', 'error'); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, includeDrafts, period, from, to, fy, runId, attempt, runsState]);
  const reportState: LoadState = active === 'payments' && runsState !== 'ready' ? runsState
    : failed ? 'error' : loading || loaded?.kind !== active ? 'loading' : 'ready';

  const meta = GROUPS.flatMap((g) => g.items).find((i) => i.key === active)!;
  const fyOptions = useMemo(() => { const now = fyOf(thisMonth()); const s = Number(now.slice(0, 4)); return [now, `${s - 1}-${String(s % 100).padStart(2, '0')}`]; }, []);

  const filters: ReactNode = (() => {
    if (active === 'summary' || active === 'liability') return (
      <><label style={filterLabel}>From <input type="month" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} style={inputS} /></label>
        <label style={filterLabel}>To <input type="month" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} style={inputS} /></label></>
    );
    if (active === 'register' || active === 'pt') return <label style={filterLabel}>Month <input type="month" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} style={inputS} /></label>;
    if (active === 'ptannual') return <label style={filterLabel}>Financial year <select value={fy} onChange={(e) => setFy(e.target.value)} style={inputS}>{fyOptions.map((f) => <option key={f} value={f}>FY {f}</option>)}</select></label>;
    return <label style={filterLabel}>Run <select value={runId} onChange={(e) => setRunId(e.target.value)} style={inputS}>{runs.map((r) => <option key={r.id} value={r.id}>{monthLabel(r.period)} · {STATUS[r.status] ?? r.status}</option>)}</select></label>;
  })();

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '260px minmax(0, 1fr)', gap: 20, alignItems: 'start' }}>
      <Card style={{ padding: 12 }}>
        {GROUPS.map((g) => (
          <div key={g.title} style={{ padding: '4px 0 8px' }}>
            <div style={{ ...Lk.eyebrow, padding: '8px 12px 6px' }}>{g.title}</div>
            {g.items.map((i) => (
              <button key={i.key} onClick={() => setActive(i.key)} style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', borderRadius: 12, background: active === i.key ? 'var(--sel)' : 'none', color: active === i.key ? 'var(--on-sel)' : 'var(--ink)', fontWeight: active === i.key ? 500 : 400, fontSize: 13.5, padding: '9px 12px', cursor: 'pointer', fontFamily: 'inherit' }}>{i.label}</button>
            ))}
          </div>
        ))}
      </Card>
      <div style={{ minWidth: 0 }}>
        <Card style={{ padding: 20, marginBottom: 20 }}>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 220, alignSelf: 'center' }}>
              <div style={Lk.cardTitle}>{meta.label}</div>
              <div style={{ ...Lk.cardNote, marginTop: 2 }}>{meta.hint}</div>
            </div>
            {filters}
            {active !== 'payments' && (
              <label style={{ ...filterLabel, flexDirection: 'row', alignItems: 'center', gap: 8, height: 40, fontSize: 13, color: 'var(--ink-2)' }}>
                <input type="checkbox" checked={includeDrafts} onChange={(e) => setIncludeDrafts(e.target.checked)} /> Include draft runs
              </label>
            )}
            {active === 'payments' && runId && <button disabled={!data || loading} onClick={() => setBankFileOpen(true)} className="lk-btn" style={{ ...exportBtn, background: 'var(--surface)', color: 'var(--ink)', border: '1px solid var(--line-2)' }}>Bank file</button>}
            <button disabled={!data || loading} onClick={() => void exportReport(active, data)} className="lk-btn-p" style={exportBtn}>Export (Excel)</button>
            {bankFileOpen && active === 'payments' && runId && <BankFileDialog runId={runId} period={runs.find((r) => r.id === runId)?.period ?? ''} onClose={() => setBankFileOpen(false)} />}
          </div>
        </Card>
        <Card style={{ padding: 20 }}>
          {reportState !== 'ready' ? <ListPending state={reportState} errorText="The report could not be loaded." onRetry={() => setAttempt((n) => n + 1)} rows={6} cols={5} avatar={false} rowHeight={46} /> : !data ? <EmptyRow text={active === 'payments' ? 'No payroll runs yet.' : 'Nothing to show.'} /> : <ReportBody kind={active} data={data} />}
        </Card>
      </div>
    </div>
  );
}

function RunsNote({ runs }: { runs: { period: string; status: string }[] }) {
  if (runs.length === 0) return <div style={note}>No finished runs in this period. Tick “Include draft runs” to preview one.</div>;
  return <div style={note}>From {runs.map((r) => `${monthLabel(r.period)} (${STATUS[r.status] ?? r.status})`).join(', ')}.</div>;
}

function ReportBody({ kind, data }: { kind: ReportKey; data: unknown }) {
  if (kind === 'summary') {
    const d = data as PayrollSummaryReport;
    return (
      <div>
        <RunsNote runs={d.runs} />
        <table className="lk-t" style={table}>
          <thead><tr><th style={th}>Pay components</th><th style={{ ...th, textAlign: 'right' }}>Amount</th></tr></thead>
          <tbody>
            {d.sections.filter((s) => s.rows.length).map((s) => (
              <SectionRows key={s.title} title={s.title} rows={s.rows} totalLabel={s.totalLabel} totalPaise={s.totalPaise} />
            ))}
            <tr><td style={{ ...td, ...grand }}>Net Pay</td><td style={{ ...num, ...grand }}>{money(d.netPayPaise)}</td></tr>
            <tr><td style={{ ...td, color: 'var(--ink-3)' }}>Cost to company (gross + reimbursements + employer contributions)</td><td style={{ ...num, color: 'var(--ink-3)' }}>{money(d.costToCompanyPaise)}</td></tr>
          </tbody>
        </table>
        {d.balancesPaise !== 0 && <div style={{ ...note, color: 'var(--bad)' }}>Gross + reimbursements − deductions differs from net pay by {money(d.balancesPaise)}: a payslip does not add up.</div>}
      </div>
    );
  }
  if (kind === 'register') {
    const d = data as SalaryRegisterReport;
    if (!d.rows.length) return <EmptyRow text={`No run for ${monthLabel(d.period)}${d.run ? '' : ' (tick “Include draft runs” to see a draft)'}.`} />;
    const c = d.columns;
    const tot = (f: (r: SalaryRegisterReport['rows'][number]) => number) => d.rows.reduce((t, r) => t + f(r), 0);
    return (
      <div style={{ overflowX: 'auto' }}>
        <div style={note}>{monthLabel(d.period)} · {STATUS[d.run?.status ?? ''] ?? ''} · {d.rows.length} people</div>
        <table className="lk-t" style={{ ...table, minWidth: 1100 }}>
          <thead><tr>
            <th style={th}>Employee</th>
            <th style={th}>Loss of pay</th>
            {c.earnings.map((x) => <th key={x.code} style={{ ...th, textAlign: 'right' }}>{x.name}</th>)}
            <th style={{ ...th, textAlign: 'right' }}>Gross Pay</th>
            {c.deductions.map((x) => <th key={x.key} style={{ ...th, textAlign: 'right' }}>{x.name}</th>)}
            <th style={{ ...th, textAlign: 'right' }}>Income Tax</th>
            <th style={{ ...th, textAlign: 'right' }}>Reimbursements</th>
            <th style={{ ...th, textAlign: 'right' }}>Net Pay</th>
          </tr></thead>
          <tbody>
            {d.rows.map((r) => (
              <tr key={r.employeeId + r.name}>
                <td style={td}><strong>{r.employeeId}</strong> {r.name}</td>
                <td style={{ ...td, minWidth: 180 }}>
                  {r.lopDays > 0 ? <><strong>{r.lopDays} of {r.employedDays ?? r.baseDays} days</strong>{r.lopAmountPaise ? <> · {money(r.lopAmountPaise)}</> : null}
                    <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{r.lopBreakdown || r.lopSource}</div></>
                    : <span style={{ color: 'var(--ink-3)' }}>None</span>}
                  {/* Before joining / after leaving: not paid, not loss of pay. */}
                  {(r.notEmployedDays ?? 0) > 0 && <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>Paid {r.paidDays} of {r.employedDays ?? r.baseDays} days employed · not employed {r.notEmployedNote || `${r.notEmployedDays} days`}</div>}
                </td>
                {c.earnings.map((x) => <td key={x.code} style={num}>{money(r.earnings[x.code] ?? 0)}</td>)}
                <td style={{ ...num, fontWeight: 500 }}>{money(r.grossPaise)}</td>
                {c.deductions.map((x) => <td key={x.key} style={num}>{money(r.deductions[x.key] ?? 0)}</td>)}
                <td style={num}>{money(r.incomeTaxPaise)}</td>
                <td style={num}>{money(r.reimbursementsPaise)}</td>
                <td style={{ ...num, fontWeight: 500 }}>{money(r.netPayPaise)}</td>
              </tr>
            ))}
            <tr>
              <td style={{ ...td, ...grand }}>Total</td>
              <td style={{ ...td, ...grand }}>{money(tot((r) => r.lopAmountPaise ?? 0))}</td>
              {c.earnings.map((x) => <td key={x.code} style={{ ...num, ...grand }}>{money(tot((r) => r.earnings[x.code] ?? 0))}</td>)}
              <td style={{ ...num, ...grand }}>{money(tot((r) => r.grossPaise))}</td>
              {c.deductions.map((x) => <td key={x.key} style={{ ...num, ...grand }}>{money(tot((r) => r.deductions[x.key] ?? 0))}</td>)}
              <td style={{ ...num, ...grand }}>{money(tot((r) => r.incomeTaxPaise))}</td>
              <td style={{ ...num, ...grand }}>{money(tot((r) => r.reimbursementsPaise))}</td>
              <td style={{ ...num, ...grand }}>{money(tot((r) => r.netPayPaise))}</td>
            </tr>
          </tbody>
        </table>
        <div style={note}>The Excel export has every column: bank, days, how the loss of pay was worked out and what it cost, the income tax split (tax, surcharge, cess), employer contributions.</div>
      </div>
    );
  }
  if (kind === 'liability') {
    const d = data as LiabilityReport;
    return (
      <div>
        <RunsNote runs={d.runs} />
        <table className="lk-t" style={table}>
          <thead><tr><th style={th}>Liability</th><th style={{ ...th, textAlign: 'right' }}>Employee contribution</th><th style={{ ...th, textAlign: 'right' }}>Employer contribution</th><th style={{ ...th, textAlign: 'right' }}>Total</th></tr></thead>
          <tbody>
            {d.rows.map((r) => <tr key={r.key}><td style={td}>{r.name}</td><td style={num}>{money(r.employeePaise)}</td><td style={num}>{money(r.employerPaise)}</td><td style={{ ...num, fontWeight: 500 }}>{money(r.totalPaise)}</td></tr>)}
            <tr><td style={{ ...td, ...grand }}>Total</td><td style={{ ...num, ...grand }}>{money(d.rows.reduce((t, r) => t + r.employeePaise, 0))}</td><td style={{ ...num, ...grand }}>{money(d.rows.reduce((t, r) => t + r.employerPaise, 0))}</td><td style={{ ...num, ...grand }}>{money(d.totalPaise)}</td></tr>
          </tbody>
        </table>
      </div>
    );
  }
  if (kind === 'pt') {
    const d = data as PtSummaryReport;
    if (!d.rows.length) return <EmptyRow text={`No PT deducted in ${monthLabel(d.period)}.`} />;
    return (
      <table className="lk-t" style={table}>
        <thead><tr><th style={th}>Employee number</th><th style={th}>Employee name</th><th style={th}>Work location</th><th style={th}>Status</th><th style={th}>Type</th><th style={{ ...th, textAlign: 'right' }}>PT amount</th></tr></thead>
        <tbody>
          {d.rows.map((r) => <tr key={r.employeeId + r.name}><td style={td}>{r.employeeId}</td><td style={td}>{r.name}</td><td style={td}>{r.workLocation}</td><td style={td}>{r.status}</td><td style={td}>{r.employeeType.replace('_', '-')}</td><td style={num}>{money(r.ptPaise)}</td></tr>)}
          <tr><td style={{ ...td, ...grand }} colSpan={5}>Total</td><td style={{ ...num, ...grand }}>{money(d.totalPaise)}</td></tr>
        </tbody>
      </table>
    );
  }
  if (kind === 'ptannual') {
    const d = data as PtAnnualReport;
    if (!d.rows.length) return <EmptyRow text={`No PT deductions in FY ${d.fy}.`} />;
    return (
      <table className="lk-t" style={table}>
        <thead><tr><th style={th}>Period end</th><th style={th}>Run</th><th style={{ ...th, textAlign: 'right' }}>No. of employees</th><th style={{ ...th, textAlign: 'right' }}>PT amount</th></tr></thead>
        <tbody>
          {d.rows.map((r) => <tr key={r.period}><td style={td}>{r.periodEnd.split('-').reverse().join('/')}</td><td style={td}>{STATUS[r.status] ?? r.status}</td><td style={num}>{r.employees}</td><td style={num}>{money(r.ptPaise)}</td></tr>)}
          <tr><td style={{ ...td, ...grand }} colSpan={3}>Total</td><td style={{ ...num, ...grand }}>{money(d.totalPaise)}</td></tr>
        </tbody>
      </table>
    );
  }
  const d = data as PaymentDetailsReport;
  return (
    <table className="lk-t" style={table}>
      <thead><tr><th style={th}>Employee no</th><th style={th}>Employee name</th><th style={th}>Payment mode</th><th style={th}>Bank</th><th style={th}>Account number</th><th style={th}>IFSC</th><th style={{ ...th, textAlign: 'right' }}>Net pay</th></tr></thead>
      <tbody>
        {d.rows.map((r) => <tr key={r.employeeId + r.name}><td style={td}>{r.employeeId}</td><td style={td}>{r.name}</td><td style={{ ...td, color: r.paymentMode === 'Not set' ? 'var(--bad)' : undefined }}>{r.paymentMode}</td><td style={td}>{r.bankName}</td><td style={td}>{r.accountNumber}</td><td style={td}>{r.ifsc}</td><td style={num}>{money(r.netPayPaise)}</td></tr>)}
        <tr><td style={{ ...td, ...grand }} colSpan={6}>Total</td><td style={{ ...num, ...grand }}>{money(d.rows.reduce((t, r) => t + r.netPayPaise, 0))}</td></tr>
        {(d.held ?? []).length > 0 && (
          <tr><td style={{ ...td, color: 'var(--warn)' }} colSpan={7}>
            Held, not in this list (on notice; paid with their final settlement): {(d.held ?? []).map((h) => `${h.name} ${h.employeeId} · ${money(h.netPayPaise)}`).join(', ')}
          </td></tr>
        )}
      </tbody>
    </table>
  );
}

function SectionRows({ title, rows, totalLabel, totalPaise }: { title: string; rows: { name: string; paise: number }[]; totalLabel: string; totalPaise: number }) {
  return (
    <>
      <tr><td style={{ ...td, ...Lk.eyebrow, padding: '16px 12px 6px' }} colSpan={2}>{title}</td></tr>
      {rows.map((r) => <tr key={r.name}><td style={{ ...td, paddingLeft: 24 }}>{r.name}</td><td style={num}>{money(r.paise)}</td></tr>)}
      <tr><td style={{ ...td, fontWeight: 500, textAlign: 'right' }}>{totalLabel}</td><td style={{ ...num, fontWeight: 500 }}>{money(totalPaise)}</td></tr>
    </>
  );
}

export function exportReport(kind: ReportKey, data: unknown): Promise<void> {
  if (kind === 'summary') {
    const d = data as PayrollSummaryReport;
    const rows: (string | number)[][] = [];
    for (const s of d.sections.filter((x) => x.rows.length)) {
      rows.push([s.title, '', '']);
      s.rows.forEach((r) => rows.push([r.name, '', rupees(r.paise)]));
      rows.push(['', s.totalLabel, rupees(s.totalPaise)]);
    }
    rows.push(['', 'Net Pay', rupees(d.netPayPaise)]);
    return exportXlsx('Payroll Summary', ['Payroll Summary', `From ${d.from} to ${d.to}`], ['Pay Components', '', 'Amount'], rows);
  } else if (kind === 'register') {
    const d = data as SalaryRegisterReport;
    const c = d.columns;
    const header = ['Employee Number', 'Employee Name', 'Department', 'Designation', 'Work Location', 'Date of Joining', 'Payment Mode', 'Bank Name', 'Account Number', 'IFSC', 'CTC (per annum)', 'Base Days', 'Days Employed', 'Loss Of Pay', 'Paid Days', 'LOP From', 'LOP Breakdown', 'Paid Leave Covered (days)', 'Gross (full month)', 'LOP Amount', 'Not Employed Days', 'Not Employed Amount',
      ...c.earnings.map((x) => x.name), 'Gross Pay', ...c.reimbursements.map((x) => x.name), 'Total Reimbursements',
      ...c.deductions.map((x) => x.name), 'Tax on Income', 'Surcharge', 'Cess', 'Total Income Tax', 'Total Deductions',
      ...c.employer.map((x) => `${x.name} (Employer)`), 'Total Employer Contributions', 'Net Pay'];
    const rows = d.rows.map((r) => [r.employeeId, r.name, r.department, r.designation, r.workLocation, r.joiningDate, r.paymentMode, r.bankName, r.accountNumber, r.ifsc, rupees(r.annualCtcPaise), r.baseDays, r.employedDays ?? r.baseDays, r.lopDays, r.paidDays, r.lopSource ?? '', r.lopBreakdown ?? '', r.paidLeaveCoveredDays ?? 0, rupees(r.fullGrossPaise ?? 0), rupees(r.lopAmountPaise ?? 0), r.notEmployedDays ?? 0, rupees(r.notEmployedAmountPaise ?? 0),
      ...c.earnings.map((x) => rupees(r.earnings[x.code] ?? 0)), rupees(r.grossPaise), ...c.reimbursements.map((x) => rupees(r.reimbursements[x.code] ?? 0)), rupees(r.reimbursementsPaise),
      ...c.deductions.map((x) => rupees(r.deductions[x.key] ?? 0)), rupees(r.taxOnIncomePaise), rupees(r.surchargePaise), rupees(r.cessPaise), rupees(r.incomeTaxPaise), rupees(r.totalDeductionsPaise),
      ...c.employer.map((x) => rupees(r.employer[x.key] ?? 0)), rupees(r.employerTotalPaise), rupees(r.netPayPaise)]);
    return exportXlsx(`Salary Register - ${d.period}`, ['Salary Register - Monthly', monthLabel(d.period)], header, rows);
  } else if (kind === 'liability') {
    const d = data as LiabilityReport;
    return exportXlsx('Payroll Liability Summary', ['Payroll Liability Summary', `From ${d.from} to ${d.to}`], ['Liability Name', 'Employee Contribution', 'Employer Contribution', 'Total Contribution'],
      d.rows.map((r) => [r.name, rupees(r.employeePaise), rupees(r.employerPaise), rupees(r.totalPaise)]));
  } else if (kind === 'pt') {
    const d = data as PtSummaryReport;
    return exportXlsx(`Professional Tax Summary - ${d.period}`, ['Professional Tax Summary', monthLabel(d.period)], ['Employee Number', 'Employee Name', 'Work Location', 'Employee Status', 'Employee Type', 'PT Amount'],
      d.rows.map((r) => [r.employeeId, r.name, r.workLocation, r.status, r.employeeType, rupees(r.ptPaise)]));
  } else if (kind === 'ptannual') {
    const d = data as PtAnnualReport;
    return exportXlsx(`PT Annual Return ${d.fy}`, ['PT Annual Return Statement', `FY ${d.fy}`], ['Period End', 'No. of Employees', 'PT Amount'], d.rows.map((r) => [r.periodEnd, r.employees, rupees(r.ptPaise)]));
  } else {
    const d = data as PaymentDetailsReport;
    return exportXlsx(`Payrun_Employee_Payment_Details ${d.period}`, ['Employee Payment Details', monthLabel(d.period)], ['Employee No', 'Employee Name', 'Payment Mode', 'Bank Name', 'Account Number', 'IFSC', 'Net Pay'],
      d.rows.map((r) => [r.employeeId, r.name, r.paymentMode, r.bankName, r.accountNumber, r.ifsc, rupees(r.netPayPaise)]));
  }
}

const table: CSSProperties = { ...Lk.table };
const th: CSSProperties = { ...Lk.th };
const td: CSSProperties = { ...Lk.td };
const num: CSSProperties = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const grand: CSSProperties = { fontWeight: 600, borderTop: '2px solid var(--line-2)', borderBottom: 0 };
const note: CSSProperties = { padding: '0 0 12px', fontSize: 12, color: 'var(--ink-3)' };
const filterLabel: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 11.5, color: 'var(--ink-2)', fontWeight: 400 };
const inputS: CSSProperties = { height: 40, padding: '0 12px', border: '1px solid var(--line-2)', borderRadius: 12, fontSize: 13, fontFamily: 'inherit', background: 'var(--surface)', color: 'var(--ink)' };
const exportBtn: CSSProperties = { ...Lk.btnPrimary };
