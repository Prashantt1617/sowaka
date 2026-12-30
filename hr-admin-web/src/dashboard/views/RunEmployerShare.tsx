// Payroll run › employer share by head and by plant (30 Dec 2026, HR: "the employer's share should be visible
// plant-wise: this much PF and this much ESI going at each plant"). A strip under the run's cards with each
// head's total; a click opens the plants as rows and the heads as columns, and a plant opens its people.
// Worked out from the run's payslips already on the page: no extra request.
import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import type { PayslipDTO } from '../../services/payroll';
import { inr } from '../../services/payroll';
import { EmptyRow, SearchInput } from '../ui';
import * as L from './look';

type HeadKey = 'epfPaise' | 'epsPaise' | 'edliPaise' | 'adminPaise' | 'esiPaise' | 'lwfPaise' | 'benefitsPaise';
const HEADS: { key: HeadKey; name: string }[] = [
  { key: 'epfPaise', name: 'Employer PF' }, { key: 'epsPaise', name: 'Pension (EPS)' }, { key: 'edliPaise', name: 'EDLI' }, { key: 'adminPaise', name: 'PF admin' },
  { key: 'esiPaise', name: 'Employer ESI' }, { key: 'lwfPaise', name: 'Labour welfare fund' }, { key: 'benefitsPaise', name: 'Benefits' },
];
type Amounts = Record<HeadKey, number> & { totalPaise: number };
export type SharePerson = { userId: string; name: string; employeeId: string; department: string; plant: string; amounts: Amounts };
export type SharePlant = { plant: string; people: SharePerson[]; amounts: Amounts };
export type EmployerShare = { heads: { key: HeadKey; name: string }[]; plants: SharePlant[]; total: Amounts; people: number };

const NO_PLANT = 'No plant set';
const blank = (): Amounts => ({ epfPaise: 0, epsPaise: 0, edliPaise: 0, adminPaise: 0, esiPaise: 0, lwfPaise: 0, benefitsPaise: 0, totalPaise: 0 });
const add = (into: Amounts, x: Amounts) => { for (const h of HEADS) into[h.key] += x[h.key]; into.totalPaise += x.totalPaise; };
const monthLabel = (p: string) => new Date(`${p}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** What the company pays on top of gross on this run: by plant (largest first), with only the heads that have an amount. */
export function employerShare(payslips: PayslipDTO[], plantOf: (userId: string) => string): EmployerShare {
  const by = new Map<string, SharePlant>(); const total = blank(); let people = 0;
  for (const p of payslips) {
    const e = p.employer;
    if (!e || !(e.totalPaise > 0)) continue;
    const amounts: Amounts = { epfPaise: e.epfPaise ?? 0, epsPaise: e.epsPaise ?? 0, edliPaise: e.edliPaise ?? 0, adminPaise: e.adminPaise ?? 0, esiPaise: e.esiPaise ?? 0, lwfPaise: e.lwfPaise ?? 0, benefitsPaise: e.benefitsPaise ?? 0, totalPaise: e.totalPaise };
    const plant = plantOf(p.userId) || NO_PLANT;
    const row = by.get(plant) ?? { plant, people: [], amounts: blank() };
    row.people.push({ userId: p.userId, name: p.employeeName, employeeId: p.employeeId ?? '', department: p.department ?? '', plant, amounts });
    add(row.amounts, amounts); add(total, amounts); people += 1;
    by.set(plant, row);
  }
  const plants = [...by.values()].sort((a, b) => b.amounts.totalPaise - a.amounts.totalPaise);
  for (const pl of plants) pl.people.sort((a, b) => b.amounts.totalPaise - a.amounts.totalPaise || a.name.localeCompare(b.name));
  return { heads: HEADS.filter((h) => total[h.key] > 0), plants, total, people };
}

const chip: CSSProperties = {
  display: 'inline-flex', alignItems: 'baseline', gap: 8, padding: '8px 14px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)',
  font: 'inherit', fontSize: 13, color: 'var(--ink)', cursor: 'pointer', whiteSpace: 'nowrap',
};
const num: CSSProperties = { fontVariantNumeric: 'tabular-nums' };

/** The strip under the run's cards: the employer's total, then each head. Any of them opens the plants. */
export function EmployerShareStrip({ share, onOpen }: { share: EmployerShare; onOpen: () => void }) {
  if (share.people === 0) return null;
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '-8px 0 20px' }}>
      <span style={{ fontSize: 12.5, color: 'var(--ink-2)', marginRight: 2 }}>Employer share</span>
      <button type="button" className="lk-btn" style={chip} onClick={onOpen} title="See the employer's share plant by plant">
        <span style={{ fontWeight: 500 }}>Total</span><span style={num}>{inr(share.total.totalPaise)}</span>
        <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>{share.plants.length} {share.plants.length === 1 ? 'plant' : 'plants'}</span>
      </button>
      {share.heads.map((h) => (
        <button key={h.key} type="button" className="lk-btn" style={chip} onClick={onOpen} title="See it plant by plant">
          <span style={{ fontWeight: 500 }}>{h.name}</span><span style={num}>{inr(share.total[h.key])}</span>
        </button>
      ))}
    </div>
  );
}

const rupees = (paise: number) => Math.round(paise) / 100;
async function exportShare(period: string, share: EmployerShare) {
  // The spreadsheet library is large; it is fetched the first time someone exports.
  const XLSX = await import('xlsx');
  const heads = share.heads;
  const wb = XLSX.utils.book_new();
  const byPlant: (string | number)[][] = [['Employer share, plant wise'], [monthLabel(period)], [], ['Plant', 'People', ...heads.map((h) => h.name), 'Total'],
    ...share.plants.map((pl) => [pl.plant, pl.people.length, ...heads.map((h) => rupees(pl.amounts[h.key])), rupees(pl.amounts.totalPaise)]),
    ['Total', share.people, ...heads.map((h) => rupees(share.total[h.key])), rupees(share.total.totalPaise)]];
  const ws1 = XLSX.utils.aoa_to_sheet(byPlant); ws1['!cols'] = [{ wch: 24 }, { wch: 9 }, ...heads.map(() => ({ wch: 16 })), { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, ws1, 'Plant wise');
  const byPerson: (string | number)[][] = [['Employer share, person wise'], [monthLabel(period)], [], ['Plant', 'Employee Number', 'Employee Name', 'Department', ...heads.map((h) => h.name), 'Total'],
    ...share.plants.flatMap((pl) => pl.people.map((x) => [pl.plant, x.employeeId, x.name, x.department, ...heads.map((h) => rupees(x.amounts[h.key])), rupees(x.amounts.totalPaise)]))];
  const ws2 = XLSX.utils.aoa_to_sheet(byPerson); ws2['!cols'] = [{ wch: 22 }, { wch: 18 }, { wch: 30 }, { wch: 22 }, ...heads.map(() => ({ wch: 16 })), { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, ws2, 'Person wise');
  XLSX.writeFile(wb, `Employer share - ${period}.xlsx`);
}

/** The employer's share on the run: plants down, heads across; a plant opens its people. */
export function RunEmployerShareDialog({ period, share, onClose, onPerson }: {
  period: string; share: EmployerShare; onClose: () => void;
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
  const open = plant === null ? null : share.plants.find((pl) => pl.plant === plant) ?? null;
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = useMemo(() => (!open ? [] : words.length
    ? open.people.filter((x) => { const text = `${x.name} ${x.employeeId} ${x.department}`.toLowerCase(); return words.every((w) => text.includes(w)); })
    : open.people), [open, search]); // eslint-disable-line react-hooks/exhaustive-deps
  const th = (right?: boolean): CSSProperties => ({ ...L.th, textAlign: right ? 'right' : 'left', position: 'sticky', top: 0, background: 'var(--surface)', whiteSpace: 'nowrap' });
  const td = (right?: boolean): CSSProperties => ({ ...L.td, textAlign: right ? 'right' : 'left', ...(right ? num : null), whiteSpace: 'nowrap' });
  const strong: CSSProperties = { fontWeight: 600 };
  const cells = (a: Amounts, bold?: boolean) => (<>{share.heads.map((h) => <td key={h.key} style={{ ...td(true), ...(bold ? strong : null), color: a[h.key] > 0 ? undefined : 'var(--ink-4)' }}>{a[h.key] > 0 ? inr(a[h.key]) : '–'}</td>)}<td style={{ ...td(true), ...strong }}>{inr(a.totalPaise)}</td></>);
  const sum = shown.reduce((t, x) => { add(t, x.amounts); return t; }, blank());
  return (
    <div role="dialog" aria-modal="true" aria-label="Employer share" onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(20,20,30,.35)', display: 'grid', placeItems: 'center', padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(1080px, 100%)', height: 'min(680px, 90vh)', background: 'var(--surface)', borderRadius: 18, boxShadow: 'var(--shadow-lg)', display: 'grid', gridTemplateRows: 'auto auto minmax(0, 1fr)', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '18px 22px', borderBottom: '1px solid var(--line)' }}>
          <div>
            <div style={{ fontSize: 17, fontWeight: 600 }}>Employer share · {monthLabel(period)}</div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2 }}>{inr(share.total.totalPaise)} for {share.people} {share.people === 1 ? 'person' : 'people'} at {share.plants.length} {share.plants.length === 1 ? 'plant' : 'plants'}</div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="lk-btn" style={L.btnSm} onClick={() => void exportShare(period, share)}>Export (Excel)</button>
            <button type="button" onClick={onClose} className="lk-btn" style={L.btnSm}>Close</button>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 22px', minHeight: 60 }}>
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
                <th style={th()}>{open ? 'Name' : 'Plant'}</th>
                {!open && <th style={th(true)}>People</th>}
                {share.heads.map((h) => <th key={h.key} style={th(true)}>{h.name}</th>)}
                <th style={th(true)}>Total</th>
              </tr>
            </thead>
            <tbody>
              {!open && share.plants.map((pl) => (
                <tr key={pl.plant} onClick={() => setPlant(pl.plant)} style={{ cursor: 'pointer' }} title={`See the people at ${pl.plant}`}>
                  <td style={td()}><span style={L.cellName}>{pl.plant}</span></td>
                  <td style={td(true)}>{pl.people.length}</td>
                  {cells(pl.amounts)}
                </tr>
              ))}
              {!open && <tr><td style={{ ...td(), ...strong }}>Total</td><td style={{ ...td(true), ...strong }}>{share.people}</td>{cells(share.total, true)}</tr>}
              {open && shown.length === 0 && <tr><td colSpan={share.heads.length + 2}><EmptyRow text="No one matches." /></td></tr>}
              {open && shown.map((x) => (
                <tr key={x.userId} onClick={() => onPerson(x.userId)} style={{ cursor: 'pointer' }} title="Open the payslip">
                  <td style={td()}>
                    <div style={L.cellName}>{x.name}</div>
                    <div style={L.cellSub}>{[x.employeeId, x.department].filter(Boolean).join(' · ') || '—'}</div>
                  </td>
                  {cells(x.amounts)}
                </tr>
              ))}
              {open && shown.length > 0 && <tr><td style={{ ...td(), ...strong }}>{words.length ? `${shown.length} of ${open.people.length} people` : `${open.people.length} ${open.people.length === 1 ? 'person' : 'people'}`}</td>{cells(sum, true)}</tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
