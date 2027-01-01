// Reports › Monthly Costing, the sheet the way the company keeps it: a line to a row (machine,
// plant), the payroll columns in a blue wash, the bills in an orange one, and a total that adds
// itself. Only the lines and columns that hold a figure this month; a column shown but left out
// of the total (NEFT, already inside Salary) is greyed.
import { useState } from 'react';
import type { CSSProperties } from 'react';
import { cellName } from '../ds';
import type { CostingColumn, MonthlyCosting as Month } from '../../services/monthlyCosting';

const BLUE = 'color-mix(in srgb, var(--p-blue) 9%, transparent)';
const ORANGE = 'color-mix(in srgb, var(--p-orange) 11%, transparent)';
const num: CSSProperties = { textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', padding: '10px 12px' };
const head: CSSProperties = { fontSize: 11.5, fontWeight: 600, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--ink-3)', padding: '10px 12px', whiteSpace: 'normal', lineHeight: 1.25, verticalAlign: 'bottom' };
const plain = (paise: number) => (paise ? Math.round(paise / 100).toLocaleString('en-IN') : '–');
const chip = (bg: string): CSSProperties => ({ fontSize: 12.5, fontWeight: 500, padding: '5px 10px', borderRadius: 8, background: bg, color: 'var(--ink)' });

export function CostSheet({ data }: { data: Month }) {
  const t = data.totals;
  const held = (c: CostingColumn) => (t.amounts[c.id] ?? 0) > 0;
  // Expenses open as one folded column (their sum); the heading unfolds them into a column each.
  const [open, setOpen] = useState(false);
  const pay = data.columns.filter((c) => c.group === 'payroll' && held(c));
  const exp = data.columns.filter((c) => c.group === 'bill' && held(c));
  const all = [...pay, ...exp];
  const cols = open ? all : pay;
  const rows = data.rows.filter((r) => all.some((c) => (r.amounts[c.id] ?? 0) > 0));
  const fold = (
    <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} title={open ? 'Fold the expense columns' : 'Show each expense column'}
      style={{ border: '1px solid var(--line-2)', background: 'var(--surface)', color: 'var(--ink)', borderRadius: 99, padding: '3px 10px', font: 'inherit', fontSize: 11.5, fontWeight: 600, letterSpacing: '.04em', textTransform: 'uppercase', cursor: 'pointer', whiteSpace: 'nowrap' }}>
      {open ? '‹ Fold expenses' : `Expenses (${exp.length}) ›`}
    </button>
  );
  const wash = (c: CostingColumn) => (c.group === 'payroll' ? BLUE : ORANGE);
  const cell = (c: CostingColumn, paise: number, bold = false): CSSProperties => ({ ...num, background: wash(c), color: c.counts ? 'var(--ink)' : 'var(--ink-3)', ...(bold ? { fontWeight: 600 } : null) });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <span style={chip(BLUE)}>Blue = payroll</span>
        <span style={chip(ORANGE)}>Orange = expenses per plant</span>
        <span style={chip('var(--surface-2)')}>Total adds itself</span>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 380 + (cols.length + (open ? 0 : 1)) * 96, fontSize: 13.5 }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--line)' }}>
              <th style={{ ...head, textAlign: 'left' }}>Machine</th>
              <th style={{ ...head, textAlign: 'left' }}>Plant</th>
              <th style={{ ...head, textAlign: 'right', color: 'var(--ink)' }}>Total</th>
              {pay.map((c) => <th key={c.id} style={{ ...head, textAlign: 'right', ...(c.counts ? null : { fontStyle: 'italic' }) }}>{c.name}</th>)}
              {exp.length > 0 && !open && <th style={{ ...head, textAlign: 'right' }}>{fold}</th>}
              {open && exp.map((c, i) => <th key={c.id} style={{ ...head, textAlign: 'right', ...(c.counts ? null : { fontStyle: 'italic' }) }}>{i === 0 && <div style={{ marginBottom: 6 }}>{fold}</div>}{c.name}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.line.id} style={{ borderBottom: '1px solid var(--line)' }}>
                <td style={{ padding: '10px 12px', color: 'var(--ink-2)', whiteSpace: 'nowrap' }}>{r.line.machine || r.line.plant}</td>
                <td style={{ ...cellName, padding: '10px 12px', fontWeight: 600, whiteSpace: 'nowrap' }}>{r.line.plant}{r.line.removed ? ' (removed)' : ''}</td>
                <td style={{ ...num, fontWeight: 700 }}>{plain(r.totalPaise)}</td>
                {cols.map((c) => <td key={c.id} style={cell(c, r.amounts[c.id] ?? 0)}>{plain(r.amounts[c.id] ?? 0)}</td>)}
                {exp.length > 0 && !open && <td style={{ ...num, background: ORANGE }}>{plain(r.billsPaise)}</td>}
              </tr>
            ))}
            <tr style={{ borderTop: '2px solid var(--ink)' }}>
              <td style={{ padding: '12px', fontWeight: 700 }}>Total</td>
              <td />
              <td style={{ ...num, fontWeight: 700 }}>{plain(t.totalPaise)}</td>
              {cols.map((c) => <td key={c.id} style={{ ...num, fontWeight: 700, color: c.counts ? 'var(--ink)' : 'var(--ink-3)' }}>{plain(t.amounts[c.id] ?? 0)}</td>)}
              {exp.length > 0 && !open && <td style={{ ...num, fontWeight: 700 }}>{plain(t.billsPaise)}</td>}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
