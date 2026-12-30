// Payroll run › deductions by head (30 Dec 2026, HR: "advance, TDS: how much was cut and from whom, on the
// run itself, without going to a report"). A strip of heads under the run's summary cards, each with its
// total and the number of people; a click opens who it was cut from and how much, with search and an Excel
// export. Worked out from the run's payslips already on the page: no extra request.
import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import type { PayslipDTO } from '../../services/payroll';
import { inr } from '../../services/payroll';
import { EmptyRow, SearchInput } from '../ui';
import * as L from './look';

export type DeductionPerson = { userId: string; name: string; employeeId: string; department: string; plant: string; amountPaise: number };
export type DeductionHead = { key: string; name: string; totalPaise: number; people: DeductionPerson[] };

/** How a head reads on this page: the statutory ones in plain words, the rest as the payslip names them. */
const HEAD_NAME: Record<string, string> = { income_tax: 'Income tax (TDS)', epf: 'Employee PF', esi: 'Employee ESI', pt: 'Professional tax', lwf: 'Labour welfare fund' };
const monthLabel = (p: string) => new Date(`${p}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Every deduction on the run's payslips, by head, largest first; people within a head, largest first. */
export function deductionHeads(payslips: PayslipDTO[], plantOf: (userId: string) => string): DeductionHead[] {
  const by = new Map<string, DeductionHead>();
  for (const p of payslips) {
    for (const d of p.deductions) {
      if (!(d.amountPaise > 0)) continue;
      const head = by.get(d.key) ?? { key: d.key, name: HEAD_NAME[d.key] ?? d.name, totalPaise: 0, people: [] };
      head.totalPaise += d.amountPaise;
      head.people.push({ userId: p.userId, name: p.employeeName, employeeId: p.employeeId ?? '', department: p.department ?? '', plant: plantOf(p.userId), amountPaise: d.amountPaise });
      by.set(d.key, head);
    }
  }
  const heads = [...by.values()].sort((a, b) => b.totalPaise - a.totalPaise);
  for (const h of heads) h.people.sort((a, b) => b.amountPaise - a.amountPaise || a.name.localeCompare(b.name));
  return heads;
}

const chip: CSSProperties = {
  display: 'inline-flex', alignItems: 'baseline', gap: 8, padding: '8px 14px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)',
  font: 'inherit', fontSize: 13, color: 'var(--ink)', cursor: 'pointer', whiteSpace: 'nowrap',
};
const num: CSSProperties = { fontVariantNumeric: 'tabular-nums' };

/** The strip under the run's summary cards: one button per head. */
export function DeductionStrip({ heads, onOpen }: { heads: DeductionHead[]; onOpen: (key: string) => void }) {
  if (heads.length === 0) return null;
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '-6px 0 20px' }}>
      <span style={{ fontSize: 12.5, color: 'var(--ink-2)', marginRight: 2 }}>Deductions</span>
      {heads.map((h) => (
        <button key={h.key} type="button" className="lk-btn" style={chip} onClick={() => onOpen(h.key)} title={`See who ${h.name} was deducted from`}>
          <span style={{ fontWeight: 500 }}>{h.name}</span>
          <span style={num}>{inr(h.totalPaise)}</span>
          <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>{h.people.length} {h.people.length === 1 ? 'person' : 'people'}</span>
        </button>
      ))}
    </div>
  );
}

async function exportHead(period: string, head: DeductionHead) {
  // The spreadsheet library is large; it is fetched the first time someone exports.
  const XLSX = await import('xlsx');
  const title = `${head.name} - ${period}`;
  const aoa: (string | number)[][] = [[head.name], [monthLabel(period)], [], ['Employee Number', 'Employee Name', 'Department', 'Plant', 'Amount'],
    ...head.people.map((x) => [x.employeeId, x.name, x.department, x.plant, Math.round(x.amountPaise) / 100]), ['', 'Total', '', '', Math.round(head.totalPaise) / 100]];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{ wch: 18 }, { wch: 30 }, { wch: 22 }, { wch: 20 }, { wch: 14 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, head.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
  XLSX.writeFile(wb, `${title}.xlsx`);
}

/** Who a head was deducted from, and how much: heads on the left, the people of the chosen one on the right. */
export function RunDeductionsDialog({ period, heads, start, onClose, onPerson }: {
  period: string; heads: DeductionHead[]; start: string; onClose: () => void;
  /** Opens that person's payslip on the run, behind this. */
  onPerson: (userId: string) => void;
}) {
  const [key, setKey] = useState(start);
  const [search, setSearch] = useState('');
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const head = heads.find((h) => h.key === key) ?? heads[0];
  const total = heads.reduce((t, h) => t + h.totalPaise, 0);
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = useMemo(() => (!head ? [] : words.length
    ? head.people.filter((x) => { const text = `${x.name} ${x.employeeId} ${x.department} ${x.plant}`.toLowerCase(); return words.every((w) => text.includes(w)); })
    : head.people), [head, search]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!head) return null;
  return (
    <div role="dialog" aria-modal="true" aria-label="Deductions by head" onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(20,20,30,.35)', display: 'grid', placeItems: 'center', padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(980px, 100%)', height: 'min(680px, 90vh)', background: 'var(--surface)', borderRadius: 18, boxShadow: 'var(--shadow-lg)', display: 'grid', gridTemplateRows: 'auto minmax(0, 1fr)', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '18px 22px', borderBottom: '1px solid var(--line)' }}>
          <div>
            <div style={{ fontSize: 17, fontWeight: 600 }}>Deductions · {monthLabel(period)}</div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2 }}>{inr(total)} across {heads.length} {heads.length === 1 ? 'head' : 'heads'}</div>
          </div>
          <button type="button" onClick={onClose} className="lk-btn" style={L.btnSm}>Close</button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 280px) minmax(0, 1fr)', minHeight: 0 }}>
          <div style={{ borderRight: '1px solid var(--line)', overflowY: 'auto', padding: 10, display: 'grid', gap: 4, alignContent: 'start' }}>
            {heads.map((h) => {
              const on = h.key === head.key;
              return (
                <button key={h.key} type="button" aria-pressed={on} onClick={() => { setKey(h.key); setSearch(''); }}
                  style={{ textAlign: 'left', display: 'grid', gap: 2, padding: '10px 12px', borderRadius: 12, border: `1px solid ${on ? 'var(--sel)' : 'transparent'}`, background: on ? 'var(--surface-2)' : 'none', font: 'inherit', color: 'var(--ink)', cursor: 'pointer' }}>
                  <span style={{ fontSize: 13.5, fontWeight: 500 }}>{h.name}</span>
                  <span style={{ fontSize: 12.5, color: 'var(--ink-2)', ...num }}>{inr(h.totalPaise)} · {h.people.length} {h.people.length === 1 ? 'person' : 'people'}</span>
                </button>
              );
            })}
          </div>
          <div style={{ display: 'grid', gridTemplateRows: 'auto minmax(0, 1fr) auto', minHeight: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 18px', flexWrap: 'wrap' }}>
              <SearchInput value={search} onChange={setSearch} placeholder="Search name, ID or plant…" width={300} />
              <span style={{ flex: 1 }} />
              <button type="button" className="lk-btn" style={L.btnSm} onClick={() => void exportHead(period, head)}>Export (Excel)</button>
            </div>
            <div style={{ overflowY: 'auto', padding: '0 18px' }}>
              <table className="lk-t" style={L.table}>
                <thead>
                  <tr>
                    <th style={{ ...L.th, textAlign: 'left', position: 'sticky', top: 0, background: 'var(--surface)' }}>Name</th>
                    <th style={{ ...L.th, textAlign: 'left', position: 'sticky', top: 0, background: 'var(--surface)' }}>Plant</th>
                    <th style={{ ...L.th, textAlign: 'right', position: 'sticky', top: 0, background: 'var(--surface)' }}>{head.name}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.length === 0 && <tr><td colSpan={3}><EmptyRow text="No one matches." /></td></tr>}
                  {shown.map((x) => (
                    <tr key={x.userId} onClick={() => onPerson(x.userId)} style={{ cursor: 'pointer' }} title="Open the payslip">
                      <td style={L.td}>
                        <div style={L.cellName}>{x.name}</div>
                        <div style={L.cellSub}>{[x.employeeId, x.department].filter(Boolean).join(' · ') || '—'}</div>
                      </td>
                      <td style={{ ...L.td, color: 'var(--ink-2)' }}>{x.plant || '—'}</td>
                      <td style={{ ...L.td, textAlign: 'right', ...num }}>{inr(x.amountPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 18px', borderTop: '1px solid var(--line)', fontSize: 13.5 }}>
              <span style={{ color: 'var(--ink-2)' }}>{words.length ? `${shown.length} of ${head.people.length} people` : `${head.people.length} ${head.people.length === 1 ? 'person' : 'people'}`}</span>
              <span style={{ fontWeight: 600, ...num }}>Total {inr(shown.reduce((t, x) => t + x.amountPaise, 0))}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
