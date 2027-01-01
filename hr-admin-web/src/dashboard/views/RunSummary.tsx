// Payroll run › Summary (30 Dec 2026, HR: "everything on one page, in one click: gross, what was deducted under
// each head, the employer's share and net pay, plant by plant"). One table: plants down; gross, every deduction
// head, net pay, the employer's share and cost to company across; a plant opens its people. Excel export.
// Worked out from the run's payslips already on the page: no extra request.
import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import type { PayslipDTO } from '../../services/payroll';
import { inr } from '../../services/payroll';
import { EmptyRow, SearchInput } from '../ui';
import * as L from './look';

/** How a head reads on this page: the statutory ones in plain words, the rest as the payslip names them. */
const HEAD_NAME: Record<string, string> = { income_tax: 'Income tax (TDS)', epf: 'Employee PF', esi: 'Employee ESI', pt: 'Professional tax', lwf: 'Labour welfare fund' };
const NO_PLANT = 'No plant set';
const monthLabel = (p: string) => new Date(`${p}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

type Figures = { grossPaise: number; deductions: Record<string, number>; deductionsPaise: number; netPaise: number; reimbursementsPaise: number; employerPaise: number; costPaise: number };
type Person = { userId: string; name: string; employeeId: string; department: string; figures: Figures };
type Plant = { plant: string; people: Person[]; figures: Figures };
export type RunSummaryData = { heads: { key: string; name: string }[]; plants: Plant[]; total: Figures; people: number; reimbursements: boolean };

const blank = (): Figures => ({ grossPaise: 0, deductions: {}, deductionsPaise: 0, netPaise: 0, reimbursementsPaise: 0, employerPaise: 0, costPaise: 0 });
function add(into: Figures, x: Figures) {
  into.grossPaise += x.grossPaise; into.deductionsPaise += x.deductionsPaise; into.netPaise += x.netPaise; into.reimbursementsPaise += x.reimbursementsPaise; into.employerPaise += x.employerPaise; into.costPaise += x.costPaise;
  for (const [k, v] of Object.entries(x.deductions)) into.deductions[k] = (into.deductions[k] ?? 0) + v;
}

/** The run on one page: plant by plant (largest gross first), with the deduction heads that have an amount. */
export function runSummary(payslips: PayslipDTO[], plantOf: (userId: string) => string): RunSummaryData {
  const by = new Map<string, Plant>(); const total = blank(); const names = new Map<string, string>();
  for (const p of payslips) {
    const deductions: Record<string, number> = {};
    for (const d of p.deductions) { if (d.amountPaise > 0) { deductions[d.key] = (deductions[d.key] ?? 0) + d.amountPaise; if (!names.has(d.key)) names.set(d.key, HEAD_NAME[d.key] ?? d.name); } }
    const figures: Figures = { grossPaise: p.grossPaise, deductions, deductionsPaise: p.employeeDeductionsPaise, netPaise: p.netPaise, reimbursementsPaise: p.reimbursementsPaise ?? 0, employerPaise: p.employer?.totalPaise ?? 0, costPaise: p.employerCostPaise };
    const plant = plantOf(p.userId) || NO_PLANT;
    const row = by.get(plant) ?? { plant, people: [], figures: blank() };
    row.people.push({ userId: p.userId, name: p.employeeName, employeeId: p.employeeId ?? '', department: p.department ?? '', figures });
    add(row.figures, figures); add(total, figures);
    by.set(plant, row);
  }
  const plants = [...by.values()].sort((a, b) => b.figures.grossPaise - a.figures.grossPaise);
  for (const pl of plants) pl.people.sort((a, b) => b.figures.grossPaise - a.figures.grossPaise || a.name.localeCompare(b.name));
  const heads = [...names.entries()].map(([key, name]) => ({ key, name })).sort((a, b) => (total.deductions[b.key] ?? 0) - (total.deductions[a.key] ?? 0));
  return { heads, plants, total, people: payslips.length, reimbursements: total.reimbursementsPaise > 0 };
}

const rupees = (paise: number) => Math.round(paise) / 100;
async function exportSummary(period: string, d: RunSummaryData) {
  // The spreadsheet library is large; it is fetched the first time someone exports.
  const XLSX = await import('xlsx');
  const cols = ['Gross pay', ...d.heads.map((h) => h.name), 'Total deductions', 'Net pay', ...(d.reimbursements ? ['Reimbursements'] : []), 'Employer share', 'Cost to company'];
  const line = (f: Figures) => [rupees(f.grossPaise), ...d.heads.map((h) => rupees(f.deductions[h.key] ?? 0)), rupees(f.deductionsPaise), rupees(f.netPaise), ...(d.reimbursements ? [rupees(f.reimbursementsPaise)] : []), rupees(f.employerPaise), rupees(f.costPaise)];
  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.aoa_to_sheet([['Payroll summary, plant wise'], [monthLabel(period)], [], ['Plant', 'People', ...cols], ...d.plants.map((pl) => [pl.plant, pl.people.length, ...line(pl.figures)]), ['Total', d.people, ...line(d.total)]]);
  ws1['!cols'] = [{ wch: 24 }, { wch: 9 }, ...cols.map(() => ({ wch: 17 }))];
  XLSX.utils.book_append_sheet(wb, ws1, 'Plant wise');
  const ws2 = XLSX.utils.aoa_to_sheet([['Payroll summary, person wise'], [monthLabel(period)], [], ['Plant', 'Employee Number', 'Employee Name', 'Department', ...cols],
    ...d.plants.flatMap((pl) => pl.people.map((x) => [pl.plant, x.employeeId, x.name, x.department, ...line(x.figures)]))]);
  ws2['!cols'] = [{ wch: 22 }, { wch: 18 }, { wch: 30 }, { wch: 22 }, ...cols.map(() => ({ wch: 17 }))];
  XLSX.utils.book_append_sheet(wb, ws2, 'Person wise');
  XLSX.writeFile(wb, `Payroll summary - ${period}.xlsx`);
}

const num: CSSProperties = { fontVariantNumeric: 'tabular-nums' };

/** The run on one page: figures at the top, then plants down and heads across; a plant opens its people. */
export function RunSummaryDialog({ period, status, data, onClose, onPerson }: {
  period: string; status: string; data: RunSummaryData; onClose: () => void;
  /** Opens that person's payslip on the run, behind this. */
  onPerson: (userId: string) => void;
}) {
  const [plant, setPlant] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const open = plant === null ? null : data.plants.find((pl) => pl.plant === plant) ?? null;
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = useMemo(() => (!open ? [] : words.length
    ? open.people.filter((x) => { const text = `${x.name} ${x.employeeId} ${x.department}`.toLowerCase(); return words.every((w) => text.includes(w)); })
    : open.people), [open, search]); // eslint-disable-line react-hooks/exhaustive-deps
  const sum = shown.reduce((t, x) => { add(t, x.figures); return t; }, blank());
  const first: CSSProperties = { position: 'sticky', left: 0, background: 'var(--surface)', zIndex: 1 };
  const th = (right?: boolean): CSSProperties => ({ ...L.th, textAlign: right ? 'right' : 'left', position: 'sticky', top: 0, background: 'var(--surface)', whiteSpace: 'nowrap', zIndex: 2 });
  const td = (right?: boolean): CSSProperties => ({ ...L.td, textAlign: right ? 'right' : 'left', ...(right ? num : null), whiteSpace: 'nowrap' });
  const strong: CSSProperties = { fontWeight: 600 };
  const money = (v: number, bold?: boolean, tone?: string) => <td style={{ ...td(true), ...(bold ? strong : null), color: v > 0 ? tone : 'var(--ink-4)' }}>{v > 0 ? inr(v) : '–'}</td>;
  const cells = (f: Figures, bold?: boolean) => (<>
    {money(f.grossPaise, bold)}
    {data.heads.map((h) => <td key={h.key} style={{ ...td(true), ...(bold ? strong : null), color: (f.deductions[h.key] ?? 0) > 0 ? undefined : 'var(--ink-4)' }}>{(f.deductions[h.key] ?? 0) > 0 ? inr(f.deductions[h.key]) : '–'}</td>)}
    {money(f.deductionsPaise, true, 'var(--bad)')}
    {money(f.netPaise, true, 'var(--ok)')}
    {data.reimbursements && money(f.reimbursementsPaise, bold)}
    {money(f.employerPaise, bold)}
    {money(f.costPaise, true)}
  </>);
  const t = data.total;
  const tile = (label: string, value: string, tone?: string) => (
    <div style={{ padding: '10px 14px', borderRadius: 12, background: 'var(--surface-2)', minWidth: 130 }}>
      <div style={{ fontSize: 12, color: 'var(--ink-2)' }}>{label}</div>
      <div style={{ fontSize: 17, fontWeight: 500, marginTop: 2, color: tone, ...num }}>{value}</div>
    </div>
  );
  return (
    <div role="dialog" aria-modal="true" aria-label="Payroll summary" onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(20,20,30,.35)', display: 'grid', placeItems: 'center', padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(1320px, 100%)', height: 'min(760px, 92vh)', background: 'var(--surface)', borderRadius: 18, boxShadow: 'var(--shadow-lg)', display: 'grid', gridTemplateRows: 'auto auto auto minmax(0, 1fr)', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '18px 22px', borderBottom: '1px solid var(--line)' }}>
          <div>
            <div style={{ fontSize: 17, fontWeight: 600 }}>Payroll summary · {monthLabel(period)}</div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2 }}>{data.people} {data.people === 1 ? 'person' : 'people'} at {data.plants.length} {data.plants.length === 1 ? 'plant' : 'plants'}{status === 'draft' ? ' · draft run' : ''}</div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="lk-btn" style={L.btnSm} onClick={() => void exportSummary(period, data)}>Export (Excel)</button>
            <button type="button" onClick={onClose} className="lk-btn" style={L.btnSm}>Close</button>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', padding: '14px 22px 4px' }}>
          {tile('Gross pay', inr(t.grossPaise))}
          {tile('Employee deductions', inr(t.deductionsPaise), 'var(--bad)')}
          {tile('Net pay', inr(t.netPaise), 'var(--ok)')}
          {data.reimbursements && tile('Reimbursements', inr(t.reimbursementsPaise))}
          {tile('Employer share', inr(t.employerPaise))}
          {tile('Cost to company', inr(t.costPaise))}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 22px', minHeight: 56 }}>
          {open ? (
            <>
              <button type="button" className="lk-ghost" style={{ ...L.btnGhost, marginLeft: -12 }} onClick={() => { setPlant(null); setSearch(''); }}>← All plants</button>
              <span style={{ fontSize: 14.5, fontWeight: 600 }}>{open.plant}</span>
              <span style={{ flex: 1 }} />
              <SearchInput value={search} onChange={setSearch} placeholder="Search name or ID…" width={260} />
            </>
          ) : <span style={{ fontSize: 13, color: 'var(--ink-2)' }}>Click a plant to see its people.</span>}
        </div>
        <div style={{ overflow: 'auto', padding: '0 22px 16px' }}>
          <table className="lk-t" style={L.table}>
            <thead>
              <tr>
                <th style={{ ...th(), left: 0, zIndex: 3 }}>{open ? 'Name' : 'Plant'}</th>
                {!open && <th style={th(true)}>People</th>}
                <th style={th(true)}>Gross pay</th>
                {data.heads.map((h) => <th key={h.key} style={th(true)}>{h.name}</th>)}
                <th style={th(true)}>Total deductions</th>
                <th style={th(true)}>Net pay</th>
                {data.reimbursements && <th style={th(true)}>Reimbursements</th>}
                <th style={th(true)}>Employer share</th>
                <th style={th(true)}>Cost to company</th>
              </tr>
            </thead>
            <tbody>
              {!open && data.plants.map((pl) => (
                <tr key={pl.plant} onClick={() => setPlant(pl.plant)} style={{ cursor: 'pointer' }} title={`See the people at ${pl.plant}`}>
                  <td style={{ ...td(), ...first }}><span style={L.cellName}>{pl.plant}</span></td>
                  <td style={td(true)}>{pl.people.length}</td>
                  {cells(pl.figures)}
                </tr>
              ))}
              {!open && <tr><td style={{ ...td(), ...first, ...strong }}>Total</td><td style={{ ...td(true), ...strong }}>{data.people}</td>{cells(t, true)}</tr>}
              {open && shown.length === 0 && <tr><td colSpan={data.heads.length + 7}><EmptyRow text="No one matches." /></td></tr>}
              {open && shown.map((x) => (
                <tr key={x.userId} onClick={() => onPerson(x.userId)} style={{ cursor: 'pointer' }} title="Open the payslip">
                  <td style={{ ...td(), ...first }}>
                    <div style={L.cellName}>{x.name}</div>
                    <div style={L.cellSub}>{[x.employeeId, x.department].filter(Boolean).join(' · ') || '—'}</div>
                  </td>
                  {cells(x.figures)}
                </tr>
              ))}
              {open && shown.length > 0 && <tr><td style={{ ...td(), ...first, ...strong }}>{words.length ? `${shown.length} of ${open.people.length} people` : `${open.people.length} ${open.people.length === 1 ? 'person' : 'people'}`}</td>{cells(sum, true)}</tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
