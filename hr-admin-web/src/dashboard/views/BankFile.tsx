// Bank file (7 Dec 2026, Convrse HR): the run's net pay as the bank's bulk-payment upload, in the layout of
// Convrse's "Consultant Payment Sheet TDS" (Kotak VPAY): no header row, one row per person from row 2,
// A client code · B product code · C IFT (Kotak to Kotak) or NEFT · E payment date (dd/mm/yyyy) ·
// G account paid from · H amount · I "M" · J department · K name · M account number · N IFSC · X and Y narration.
// Every cell is text, so account numbers keep their leading zeros. Sheet "Active Employees" holds people who
// still work here; "Terminated Employees" those who have left (people on notice are held: not in the file).
// Opened from Payroll Runs (Bank file) and Payroll Reports › Employee Payment Details.
import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { useStore } from '../store';
import { ApiError } from '../../services/http';
import { getRunPaymentDetails, saveBankFileSettings, type BankFileSettings, type PaymentDetailsReport } from '../../services/payroll';
import * as L from './look';
import { bankRow, cleanName, digits, fillNarration, hasAccount, monthLabel, monthName } from '../bankFileRows';

type Who = 'tds' | 'pf' | 'all';

const WHO: { key: Who; title: string; sub: string }[] = [
  { key: 'tds', title: 'TDS', sub: 'TDS and no PF (consultants)' },
  { key: 'pf', title: 'PF', sub: 'Everyone with PF' },
  { key: 'all', title: 'Everyone', sub: 'The whole run' },
];
const money = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const todayIso = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

async function writeBankFile(filename: string, sheets: { name: string; rows: string[][] }[]) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  for (const sh of sheets) {
    // Row 1 is empty, as in the bank's sheet; unused columns stay blank; every value is text.
    const ws = XLSX.utils.aoa_to_sheet([[], ...sh.rows.map((r) => r.map((v) => (v === '' ? null : v)))]);
    for (const k of Object.keys(ws)) { if (!k.startsWith('!')) (ws[k] as { z?: string }).z = '@'; }
    ws['!cols'] = Array.from({ length: 25 }, (_, i) => ({ wch: i === 10 ? 24 : i === 12 || i === 13 ? 18 : i >= 23 ? 46 : 10 }));
    XLSX.utils.book_append_sheet(wb, ws, sh.name);
  }
  XLSX.writeFile(wb, `${filename}.xlsx`);
}

export function BankFileDialog({ runId, period, onClose }: { runId: string; period: string; onClose: () => void }) {
  const { flash } = useStore();
  const [data, setData] = useState<PaymentDetailsReport | null>(null);
  const [failed, setFailed] = useState(false);
  const [who, setWho] = useState<Who>('tds');
  const [payDate, setPayDate] = useState(todayIso());
  const [codes, setCodes] = useState<BankFileSettings>({ clientCode: '', productCode: '', debitAccount: '', narration: '' });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    getRunPaymentDetails(runId)
      .then((d) => {
        if (!live) return;
        setData(d);
        if (d.bankFile) setCodes(d.bankFile);
        // Start where the people are: TDS when the run has any, else everyone.
        if (!d.rows.some((r) => r.group === 'tds')) setWho('all');
      })
      .catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [runId]);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const picked = useMemo(() => (data?.rows ?? []).filter((r) => who === 'all' || r.group === who), [data, who]);
  const paid = picked.filter((r) => r.netPayPaise > 0);
  const inFile = paid.filter(hasAccount);
  const noAccount = paid.filter((r) => !hasAccount(r));
  const active = inFile.filter((r) => !r.exited);
  const left = inFile.filter((r) => r.exited);
  const total = inFile.reduce((t, r) => t + r.netPayPaise, 0);
  const codesReady = codes.clientCode.trim() && codes.productCode.trim() && digits(codes.debitAccount).length >= 6 && codes.narration.trim();
  const masked = data !== null && data.accountsInFull === false;

  const download = async () => {
    if (!data || !codesReady || inFile.length === 0) return;
    setBusy(true);
    try {
      const saved = data.bankFile;
      const changed = !saved || saved.clientCode !== codes.clientCode.trim().toUpperCase() || saved.productCode !== codes.productCode.trim().toUpperCase()
        || saved.debitAccount !== digits(codes.debitAccount) || saved.narration !== codes.narration.trim();
      const s = changed || !saved ? await saveBankFileSettings(codes) : saved;
      const sheets = [{ name: 'Active Employees', rows: active.map((r) => bankRow(r, s, payDate, data.period)) }];
      sheets.push({ name: 'Terminated Employees', rows: left.map((r) => bankRow(r, s, payDate, data.period)) });
      const label = who === 'tds' ? 'TDS' : who === 'pf' ? 'PF' : 'All';
      await writeBankFile(`Bank file - ${label} - ${monthLabel(data.period)}`, sheets);
      onClose();
    } catch (e) {
      flash(e instanceof ApiError ? e.message : 'Could not make the bank file', 'error');
    } finally {
      setBusy(false);
    }
  };

  const field = (label: string, key: keyof BankFileSettings, hint: string, wide = false) => (
    <label style={{ display: 'grid', gap: 4, gridColumn: wide ? '1 / -1' : undefined }}>
      <span style={L.label}>{label}</span>
      <input value={codes[key]} onChange={(e) => setCodes((c) => ({ ...c, [key]: e.target.value }))} placeholder={hint} style={L.input} />
    </label>
  );

  return (
    <div role="dialog" aria-modal="true" aria-label="Bank file" onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(20,20,30,.35)', display: 'grid', placeItems: 'center', padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(560px, 100%)', maxHeight: 'calc(100vh - 32px)', overflowY: 'auto', background: 'var(--surface)', borderRadius: 18, boxShadow: 'var(--shadow-lg)', padding: 22, display: 'grid', gap: 16 }}>
        <div>
          <div style={{ fontSize: 17, fontWeight: 600 }}>Bank file · {monthLabel(period)}</div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2 }}>Net pay in the bank's bulk-payment layout (Kotak VPAY): IFT for Kotak accounts, NEFT for others.</div>
        </div>
        {failed ? <div style={L.note}>The run could not be loaded. Close and try again.</div> : !data ? <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>Loading…</div> : masked ? (
          <div style={L.note}>Only people with payroll access see account numbers in full, and the bank file needs them. Ask someone with payroll access to download it.</div>
        ) : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
              {WHO.map((o) => (
                <button key={o.key} type="button" onClick={() => setWho(o.key)} style={choice(who === o.key)}>
                  <span style={{ fontSize: 14, fontWeight: 600 }}>{o.title}</span>
                  <span style={{ fontSize: 11.5, color: who === o.key ? 'inherit' : 'var(--ink-3)' }}>{o.sub}</span>
                </button>
              ))}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <label style={{ display: 'grid', gap: 4 }}>
                <span style={L.label}>Payment date</span>
                <input type="date" value={payDate} onChange={(e) => e.target.value && setPayDate(e.target.value)} style={L.input} />
              </label>
              {field('Account paid from', 'debitAccount', 'The company account number')}
              {field('Client code', 'clientCode', 'From the bank, e.g. ABCD')}
              {field('Product code', 'productCode', 'e.g. VPAY')}
              {field('Narration', 'narration', 'OPE-TDS Emp-{name},-{month} Salary-{yy}', true)}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: -8 }}>
              {'{name}'}, {'{month}'} and {'{yy}'} become the person, “{monthName(period).toLowerCase()}” and “{period.slice(2, 4)}”. These codes are saved for next month.
              {codes.narration.trim() && inFile[0] ? <> First row: <b style={{ color: 'var(--ink-2)', fontWeight: 500 }}>{fillNarration(codes.narration.trim(), cleanName(inFile[0].name), period)}</b></> : null}
            </div>
            <div style={{ ...L.note, display: 'grid', gap: 4 }}>
              <div><b>{active.length}</b> {active.length === 1 ? 'person' : 'people'} in Active Employees{left.length ? <>, <b>{left.length}</b> in Terminated Employees</> : null} · total <b>{money(total)}</b> · {inFile.filter((r) => r.ifsc.trim().toUpperCase().startsWith('KKBK')).length} IFT, {inFile.filter((r) => !r.ifsc.trim().toUpperCase().startsWith('KKBK')).length} NEFT</div>
              {noAccount.length > 0 && <div style={{ color: 'var(--bad)' }}>Not in the file, no bank account or IFSC: {noAccount.map((r) => `${cleanName(r.name)} ${r.employeeId} (${money(r.netPayPaise)})`).join(', ')}. Add it on their profile (Bank &amp; PAN).</div>}
              {(data.held ?? []).length > 0 && <div style={{ color: 'var(--ink-3)' }}>Held, not in the file (on notice; paid with their final settlement): {(data.held ?? []).map((h) => `${cleanName(h.name)} ${h.employeeId}`).join(', ')}.</div>}
            </div>
          </>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} className="lk-btn" style={L.btn}>Cancel</button>
          <button type="button" onClick={() => void download()} disabled={!data || masked || !codesReady || inFile.length === 0 || busy} className="lk-btn-p"
            title={!codesReady ? 'Fill in the account paid from, the codes and the narration' : undefined}
            style={{ ...L.btnPrimary, opacity: !data || masked || !codesReady || inFile.length === 0 || busy ? 0.55 : 1 }}>{busy ? 'Making…' : 'Download bank file'}</button>
        </div>
      </div>
    </div>
  );
}

const choice = (on: boolean): CSSProperties => ({
  textAlign: 'left', display: 'grid', gap: 2, padding: '10px 12px', borderRadius: 12, font: 'inherit', cursor: 'pointer',
  border: `1px solid ${on ? 'transparent' : 'var(--line)'}`, background: on ? 'var(--sel)' : 'var(--surface)', color: on ? 'var(--on-sel)' : 'var(--ink)',
});
