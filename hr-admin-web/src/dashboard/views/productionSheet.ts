// Reading a company's production sheet out of their workbook (Payroll › Monthly Costing):
// the sheet with "Plant Name" and "Cumulative Production" headers, its day and working days,
// and every plant and total row with its columns as the sheet has them.
import { cellText, keyOf } from './sheetRead';
import type { ProductionInput, ProductionRow } from '../../services/monthlyCosting';

/** The sheet's headers, as compared (keyOf), to the row's fields. */
const HEADS: [string, keyof ProductionRow][] = [
  ['location', 'location'], ['plant name', 'name'], ['prod achived', 'achieved'], ['prod achieved', 'achieved'],
  ['cumulative production', 'cumulative'], ['daily target', 'dailyTarget'], ['cumulative target', 'monthTarget'],
  ['cumulative projection', 'projection'], ['required daily runrate', 'requiredDaily'], ['required daily run rate', 'requiredDaily'],
  ['avg of last', 'average'], ['yesterday efficiency', 'dayEfficiency'], ['cumulative efficiency', 'cumulativeEfficiency'],
];
const figure = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = String(v ?? '').replace(/[,\s]/g, '');
  if (t.endsWith('%') && t !== '%' && Number.isFinite(Number(t.slice(0, -1)))) return Number(t.slice(0, -1)) / 100;
  return t !== '' && Number.isFinite(Number(t)) ? Number(t) : null;
};

/** The production sheet out of the company's workbook: the sheet with a "Plant Name" and "Cumulative Production" header. */
export async function readProductionSheet(file: File): Promise<ProductionInput> {
  const XLSX = await import('xlsx');
  // Dates stay the sheet's day numbers: read as JS dates they can land on the day before (the old-timezone offset).
  return productionFromWorkbook(XLSX, XLSX.read(await file.arrayBuffer()), file.name);
}

export function productionFromWorkbook(XLSX: typeof import('xlsx'), wb: import('xlsx').WorkBook, fileName: string): ProductionInput {
  for (const name of [...wb.SheetNames].sort((a, b) => Number(/production/i.test(b)) - Number(/production/i.test(a)))) {
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: '', raw: true, blankrows: true });
    const at = aoa.slice(0, 30).findIndex((r) => r.some((c) => keyOf(c) === 'plant name') && r.some((c) => keyOf(c).startsWith('cumulative production')));
    if (at < 0) continue;
    const cols = new Map<number, keyof ProductionRow>();
    aoa[at].forEach((c, j) => { const k = keyOf(c); const hit = HEADS.find(([h]) => k === h || k.startsWith(`${h} `)); if (hit && ![...cols.values()].includes(hit[1])) cols.set(j, hit[1]); });
    // Above the header: "Date", "Net Working Days" and "No Of Days Past", each with its value in the next filled cell.
    const after = (label: string): unknown => {
      for (const r of aoa.slice(0, at)) {
        const j = r.findIndex((c) => keyOf(c) === label);
        if (j >= 0) { const v = r.slice(j + 1).find((c) => c !== '' && c !== null); if (v !== undefined) return v; }
      }
      return undefined;
    };
    const d = after('date');
    const ymd = (y: number, m: number, day: number) => `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const asOf = typeof d === 'number' ? (() => { const p = XLSX.SSF.parse_date_code(d); return ymd(p.y, p.m, p.d); })()
      : d instanceof Date ? cellText(new Date(d.getTime() + 12 * 3600_000))
      : (() => {
        const t = String(d ?? '').trim();
        const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t); if (iso) return ymd(+iso[1], +iso[2], +iso[3]);
        const dmy = /^(\d{1,2})[-/ ]([A-Za-z]{3})[A-Za-z]*[-/ ](\d{4})$/.exec(t); if (dmy && MONTHS.includes(dmy[2].toLowerCase())) return ymd(+dmy[3], MONTHS.indexOf(dmy[2].toLowerCase()) + 1, +dmy[1]);
        const num = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t); if (num) return ymd(+num[3], +num[2], +num[1]);
        return '';
      })();
    if (!asOf) throw new Error('The production sheet has no date: put the day it runs to beside "Date".');
    const whole = (v: unknown) => { const n = figure(v); return n !== null && Number.isInteger(n) ? n : null; };
    const nameCol = [...cols].find(([, f]) => f === 'name')?.[0] ?? -1;
    const rows: ProductionRow[] = [];
    for (const r of aoa.slice(at + 1)) {
      const rowName = cellText(r[nameCol]);
      if (!rowName) break; // the sheet's table ends at its first row without a plant
      if (!rowName.replace(/^[A-Z]{1,2}\.\s*/, '')) continue; // a lettered row with nothing written ("P.", "Q.")
      const row = { name: rowName, achieved: null, cumulative: null, dailyTarget: null, monthTarget: null, projection: null, requiredDaily: null, average: null, dayEfficiency: null, cumulativeEfficiency: null } as ProductionRow;
      for (const [j, f] of cols) {
        if (f === 'name') continue;
        if (f === 'location') { const l = cellText(r[j]); if (l) row.location = l; continue; }
        (row as Record<string, unknown>)[f] = figure(r[j]);
      }
      if (/total/i.test(rowName)) row.total = true;
      rows.push(row);
    }
    if (rows.length === 0) throw new Error('The production sheet has no plants under its header.');
    return { asOf, workingDays: whole(after('net working days')), daysPast: whole(after('no of days past')), rows, fileName };
  }
  throw new Error('No sheet in this file has the "Plant Name" and "Cumulative Production" columns.');
}

