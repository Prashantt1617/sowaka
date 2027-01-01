/**
 * Monthly costing (companies.features.monthlyCosting; models/monthlyCosting.model.ts).
 *
 * A month's cost line by line (a machine at a plant), under the company's own columns:
 * payroll figures and the bills entered for the line. The page shows the month against
 * the one before, each line's cost per kg where its production is typed, and who passed
 * ("OK'd") each line. Nothing is per person. Amounts are paise.
 */
import { randomUUID } from 'node:crypto';
import { companies, monthlyCostingMonths, monthlyCostingSetups, payrollRuns, payslips, users } from '../config/db';
import type { CostingColumn, CostingLine, CostingMonth, CostingMonthLine, CostingProduction, CostingSetup, ProductionRow } from '../models/monthlyCosting.model';
import { PayrollRunError, requireAdminOrg } from './payrollRun.service';

type Body = Record<string, unknown>;

/** One figure can't be more than this (₹100 crore): a slipped decimal point is refused, not saved. */
const MOST_PAISE = 100_00_00_000_00;
const MOST_TONNES = 10_00_000;
const MOST_LINES = 200;
const MOST_COLUMNS = 120;

const isPeriod = (p: unknown): p is string => typeof p === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(p);
const fold = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const tidy = (s: unknown) => String(s ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
const lineKey = (l: { machine: string; plant: string }) => `${fold(l.machine)}|${fold(l.plant)}`;
export const lineName = (l: { machine: string; plant: string }) => [l.machine, l.plant].filter(Boolean).join(' · ');

export function monthBefore(period: string): string {
  const y = Number(period.slice(0, 4)), m = Number(period.slice(5, 7));
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

export async function monthlyCostingOn(org: string | undefined): Promise<boolean> {
  if (!org) return false;
  const company = await companies().findOne({ id: org }, { projection: { _id: 0, 'features.monthlyCosting': 1 } });
  return company?.features?.monthlyCosting === true;
}

export async function orgOf(viewer: string): Promise<string> {
  const org = await requireAdminOrg(viewer);
  if (!(await monthlyCostingOn(org))) throw new PayrollRunError(403, 'Monthly costing is not switched on for this company');
  return org;
}

export function periodOf(value: unknown): string {
  if (!isPeriod(value)) throw new PayrollRunError(400, 'period is a month like 2026-11');
  return value;
}

export async function setupOf(org: string): Promise<Pick<CostingSetup, 'lines' | 'columns'>> {
  const held = await monthlyCostingSetups().findOne({ org });
  return { lines: held?.lines ?? [], columns: held?.columns ?? [] };
}

async function monthOf(org: string, period: string): Promise<Record<string, CostingMonthLine>> {
  return (await monthlyCostingMonths().findOne({ org, period }, { projection: { lines: 1 } }))?.lines ?? {};
}

// ————————————————————————————————————————————————— Lines and columns

type LineDTO = { id: string; machine: string; plant: string; location?: string; removed?: true };
type ColumnDTO = { id: string; name: string; group: 'payroll' | 'bill'; counts: boolean; removed?: true };
const lineDto = (l: CostingLine): LineDTO => ({ id: l.id, machine: l.machine, plant: l.plant, ...(l.location ? { location: l.location } : {}), ...(l.removedAt ? { removed: true as const } : {}) });
const columnDto = (c: CostingColumn): ColumnDTO => ({ id: c.id, name: c.name, group: c.group, counts: c.counts, ...(c.removedAt ? { removed: true as const } : {}) });

export async function getCostingSetup(viewer: string) {
  const org = await orgOf(viewer);
  const { lines, columns } = await setupOf(org);
  return { lines: lines.filter((l) => !l.removedAt).map(lineDto), columns: columns.filter((c) => !c.removedAt).map(columnDto) };
}

/**
 * The lists as the dashboard now has them, in order: an entry with an id is that line or column
 * (renamed, moved), one without is new, and one left out is taken off. Something taken off that a
 * month holds figures for is kept for those months; with none it is gone. The same name added
 * again is the same line or column, its earlier months with it.
 */
/**
 * Who settles the costing (30 Dec 2026, HR: "a new head, or OK-ing an expense: who may do it?"): a dashboard admin.
 * Anyone with the page enters expenses and figures; the lines and heads, and the OK that makes an expense count,
 * are an admin's.
 */
export async function requireCostingApprover(viewer: string, what: string): Promise<void> {
  const user = await users().findOne({ userId: viewer }, { projection: { _id: 0, dashboardAdmin: 1 } });
  if (user?.dashboardAdmin !== true) throw new PayrollRunError(403, `Only a dashboard admin can ${what}`);
}

export async function saveCostingSetup(viewer: string, body: Body) {
  const org = await orgOf(viewer);
  await requireCostingApprover(viewer, 'change the costing lines and heads');
  const was = await setupOf(org);
  const linesIn = Array.isArray(body.lines) ? (body.lines as Body[]) : null;
  const columnsIn = Array.isArray(body.columns) ? (body.columns as Body[]) : null;
  if (!linesIn || !columnsIn) throw new PayrollRunError(400, 'Send the lines and the columns');
  if (linesIn.length > MOST_LINES) throw new PayrollRunError(400, `At most ${MOST_LINES} lines`);
  if (columnsIn.length > MOST_COLUMNS) throw new PayrollRunError(400, `At most ${MOST_COLUMNS} columns`);

  const lines: CostingLine[] = [];
  const seenLines = new Set<string>();
  for (const l of linesIn) {
    const machine = tidy(l.machine), plant = tidy(l.plant);
    if (!plant) throw new PayrollRunError(400, 'Give every line a plant');
    if (machine.length > 40 || plant.length > 40) throw new PayrollRunError(400, 'Keep machine and plant names within 40 characters');
    const key = lineKey({ machine, plant });
    if (seenLines.has(key)) throw new PayrollRunError(409, `${lineName({ machine, plant })} is on the list twice`);
    seenLines.add(key);
    const id = typeof l.id === 'string' ? l.id : '';
    const held = was.lines.find((x) => x.id === id) ?? was.lines.find((x) => x.removedAt && lineKey(x) === key);
    if (id && !held) throw new PayrollRunError(400, 'A line in this save is not on the list any more');
    // The people's location: kept when the save does not mention it (a form that only knows machine and plant), cleared when sent empty.
    const location = l.location === undefined ? held?.location : tidy(l.location).slice(0, 80);
    lines.push({ id: held?.id ?? randomUUID(), machine, plant, ...(location ? { location } : {}) });
  }
  if (new Set(lines.map((l) => l.id)).size !== lines.length) throw new PayrollRunError(409, 'A line is on the list twice');

  const columns: CostingColumn[] = [];
  const seenColumns = new Set<string>();
  for (const c of columnsIn) {
    const name = tidy(c.name);
    if (!name) throw new PayrollRunError(400, 'Give every column a name');
    if (name.length > 40) throw new PayrollRunError(400, 'Keep column names within 40 characters');
    if (c.group !== 'payroll' && c.group !== 'bill') throw new PayrollRunError(400, `Say whether ${name} comes from payroll or from bills`);
    if (typeof c.counts !== 'boolean') throw new PayrollRunError(400, `Say whether ${name} is added to the total`);
    if (seenColumns.has(fold(name))) throw new PayrollRunError(409, `${name} is on the list twice`);
    seenColumns.add(fold(name));
    const id = typeof c.id === 'string' ? c.id : '';
    const held = was.columns.find((x) => x.id === id) ?? was.columns.find((x) => x.removedAt && fold(x.name) === fold(name));
    if (id && !held) throw new PayrollRunError(400, 'A column in this save is not on the list any more');
    columns.push({ id: held?.id ?? randomUUID(), name, group: c.group, counts: c.counts });
  }
  if (new Set(columns.map((c) => c.id)).size !== columns.length) throw new PayrollRunError(409, 'A column is on the list twice');

  // Whatever is no longer on the lists: kept (marked removed) only where a month holds its figures.
  const months = await monthlyCostingMonths().find({ org }, { projection: { _id: 0, lines: 1 } }).toArray();
  const usedLines = new Set<string>(), usedColumns = new Set<string>();
  for (const m of months) {
    for (const [lineId, l] of Object.entries(m.lines ?? {})) {
      const filled = Object.keys(l.amounts ?? {});
      if (filled.length || l.productionTonnes) usedLines.add(lineId);
      for (const columnId of filled) usedColumns.add(columnId);
    }
  }
  const now = new Date();
  const keptLines = new Set(lines.map((l) => l.id)), keptColumns = new Set(columns.map((c) => c.id));
  for (const l of was.lines) if (!keptLines.has(l.id) && usedLines.has(l.id)) lines.push({ ...l, removedAt: l.removedAt ?? now });
  for (const c of was.columns) if (!keptColumns.has(c.id) && usedColumns.has(c.id)) columns.push({ ...c, removedAt: c.removedAt ?? now });

  await monthlyCostingSetups().updateOne({ org }, { $set: { lines, columns, updatedAt: now, updatedBy: viewer } }, { upsert: true });
  return { lines: lines.filter((l) => !l.removedAt).map(lineDto), columns: columns.filter((c) => !c.removedAt).map(columnDto) };
}

// ————————————————————————————————————————————————— A month

type Sums = { payrollPaise: number; billsPaise: number; totalPaise: number };
function sums(amounts: Record<string, number>, columns: CostingColumn[]): Sums {
  const s = { payrollPaise: 0, billsPaise: 0, totalPaise: 0 };
  for (const c of columns) {
    const paise = amounts[c.id] ?? 0;
    if (!c.counts || !paise) continue;
    if (c.group === 'payroll') s.payrollPaise += paise; else s.billsPaise += paise;
    s.totalPaise += paise;
  }
  return s;
}
/** Rupees per kg: the line's total over its production (tonnes × 1000). */
const perKg = (totalPaise: number, tonnes: number | undefined) => (tonnes && tonnes > 0 ? Math.round(totalPaise / (tonnes * 1000)) / 100 : null);
const filled = (l: CostingMonthLine | undefined) => !!l && (Object.keys(l.amounts ?? {}).length > 0 || !!l.productionTonnes);

/**
 * The month line by line: each line's figures, its sums (payroll, bills, total: only the columns
 * that count), production and cost per kg, who passed it, and the same line's figures the month
 * before. Lines and columns taken off the list show only where this month holds their figures.
 */
export async function getMonthlyCosting(viewer: string, periodIn: unknown) {
  const org = await orgOf(viewer);
  const period = periodOf(periodIn);
  const before = monthBefore(period);
  const [setup, month, last, production] = await Promise.all([setupOf(org), monthOf(org, period), monthOf(org, before), productionOf(org, period)]);
  const usedColumns = new Set(Object.values(month).flatMap((l) => Object.keys(l.amounts ?? {})));
  const columns = setup.columns.filter((c) => !c.removedAt || usedColumns.has(c.id));
  const lines = setup.lines.filter((l) => !l.removedAt || filled(month[l.id]));
  const hadLast = Object.values(last).some(filled);

  const totals = { amounts: {} as Record<string, number>, payrollPaise: 0, billsPaise: 0, totalPaise: 0, productionTonnes: 0, previousTotalPaise: 0, checked: 0 };
  const rows = lines.map((line) => {
    const held = month[line.id] ?? {};
    const amounts = held.amounts ?? {};
    const s = sums(amounts, columns);
    const was = last[line.id];
    const previous = hadLast ? { amounts: was?.amounts ?? {}, ...sums(was?.amounts ?? {}, setup.columns), productionTonnes: was?.productionTonnes ?? null } : null;
    for (const [k, v] of Object.entries(amounts)) totals.amounts[k] = (totals.amounts[k] ?? 0) + v;
    totals.payrollPaise += s.payrollPaise; totals.billsPaise += s.billsPaise; totals.totalPaise += s.totalPaise;
    totals.productionTonnes += held.productionTonnes ?? 0;
    totals.previousTotalPaise += previous?.totalPaise ?? 0;
    if (held.checked) totals.checked += 1;
    return {
      line: lineDto(line), amounts, ...s,
      productionTonnes: held.productionTonnes ?? null,
      perKg: perKg(s.totalPaise, held.productionTonnes),
      checked: held.checked ? { at: held.checked.at, name: held.checked.name } : null,
      previous,
    };
  });
  // The company's cost per kg is the whole month over everything produced: a head office or a line that made nothing is still a cost of what was made.
  return {
    period, previousPeriod: hadLast ? before : null,
    setUp: setup.lines.some((l) => !l.removedAt) && setup.columns.some((c) => !c.removedAt),
    columns: columns.map(columnDto),
    rows,
    totals: { ...totals, productionTonnes: Math.round(totals.productionTonnes * 1000) / 1000, perKg: perKg(totals.totalPaise, totals.productionTonnes), lines: rows.length },
    production,
    payrollCheck: await payrollCheckOf(org, period, rows.map((r) => ({ line: lines.find((l) => l.id === r.line.id)!, payrollPaise: r.payrollPaise }))),
  };
}

const RUN_RANK: Record<string, number> = { paid: 4, approved: 3, pending_approval: 2, draft: 1 };

/**
 * The month's payroll columns against the month's pay run, location by location (30 Dec 2026, HR: "this is a copy of
 * our sheet; link it to payroll"). A line that names its people's location is added up with the other lines of that
 * location and set beside what the run paid there: gross pay and what the company pays on top. Null until a line
 * names a location. The costing's own figures are never changed by this.
 */
async function payrollCheckOf(org: string, period: string, held: { line: CostingLine; payrollPaise: number }[]) {
  const linked = held.filter((h) => h.line.location && !h.line.removedAt);
  if (linked.length === 0) return null;
  const runs = await payrollRuns().find({ org, period } as never, { projection: { status: 1 } }).toArray();
  const run = runs.sort((a, b) => (RUN_RANK[b.status] ?? 0) - (RUN_RANK[a.status] ?? 0))[0] ?? null;
  const paid = new Map<string, { grossPaise: number; employerPaise: number; people: number }>();
  if (run) {
    // Only the figures come off the payslips: a whole payslip is twenty times the size.
    const slips = (await payslips().find({ org, runId: run._id.toHexString() }, { projection: { _id: 0, userId: 1, grossPaise: 1, 'employer.totalPaise': 1 } }).toArray()) as unknown as { userId: string; grossPaise?: number; employer?: { totalPaise?: number } }[];
    const where = new Map((await users().find({ org, userId: { $in: slips.map((s) => s.userId) } }, { projection: { _id: 0, userId: 1, location: 1 } }).toArray()).map((u) => [u.userId, u.location ?? '']));
    for (const s of slips) {
      if (!((s.grossPaise ?? 0) > 0)) continue;
      const at = where.get(s.userId) ?? '';
      const p = paid.get(at) ?? { grossPaise: 0, employerPaise: 0, people: 0 };
      p.grossPaise += s.grossPaise ?? 0; p.employerPaise += s.employer?.totalPaise ?? 0; p.people += 1;
      paid.set(at, p);
    }
  }
  const by = new Map<string, { lines: string[]; sheetPaise: number }>();
  for (const h of linked) {
    const b = by.get(h.line.location!) ?? { lines: [], sheetPaise: 0 };
    b.lines.push(lineName(h.line)); b.sheetPaise += h.payrollPaise;
    by.set(h.line.location!, b);
  }
  const rows = [...by].map(([location, b]) => {
    const p = paid.get(location) ?? { grossPaise: 0, employerPaise: 0, people: 0 };
    return { location, lines: b.lines, sheetPaise: b.sheetPaise, runGrossPaise: p.grossPaise, runEmployerPaise: p.employerPaise, people: p.people, differencePaise: b.sheetPaise - p.grossPaise - p.employerPaise };
  });
  return {
    run: run ? { status: run.status } : null,
    rows,
    unlinkedLines: held.filter((h) => !h.line.location && !h.line.removedAt).map((h) => lineName(h.line)),
    // Paid on the run at a location no line names.
    notOnSheet: [...paid].filter(([location]) => !by.has(location)).map(([location, p]) => ({ location: location || 'No location', runGrossPaise: p.grossPaise, runEmployerPaise: p.employerPaise, people: p.people })),
  };
}

function paiseOf(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return 0;
  const n = typeof value === 'number' ? value : NaN;
  if (!Number.isInteger(n) || n < 0 || n > MOST_PAISE) return null;
  return n;
}

/**
 * What was typed on the grid: `rows` of { lineId, amounts?: { columnId: paise | null }, productionTonnes?: number | null }.
 * An amount sets the figure, 0 or null clears it, a column not sent is left alone. A line whose figures
 * change is no longer passed: it has to be looked at again.
 */
export async function saveMonthlyCosting(viewer: string, body: Body) {
  const org = await orgOf(viewer);
  const period = periodOf(body.period);
  const rows = Array.isArray(body.rows) ? (body.rows as Body[]) : [];
  if (rows.length === 0) throw new PayrollRunError(400, 'Nothing to save');
  const [setup, month] = await Promise.all([setupOf(org), monthOf(org, period)]);
  const liveLines = new Set(setup.lines.filter((l) => !l.removedAt).map((l) => l.id));
  const anyLine = new Set(setup.lines.map((l) => l.id));
  const liveColumns = new Set(setup.columns.filter((c) => !c.removedAt).map((c) => c.id));
  const anyColumn = new Set(setup.columns.map((c) => c.id));

  const set: Record<string, unknown> = {};
  const unset: Record<string, ''> = {};
  const changed = new Set<string>();
  for (const r of rows) {
    const lineId = String(r.lineId ?? '');
    if (!anyLine.has(lineId)) throw new PayrollRunError(400, 'A line in this save is not on the list any more');
    const held = month[lineId] ?? {};
    for (const [columnId, value] of Object.entries((r.amounts ?? {}) as Body)) {
      const paise = paiseOf(value);
      if (paise === null) throw new PayrollRunError(400, 'An amount is not a figure between 0 and ₹100 crore');
      // Something taken off the list can be cleared, never filled.
      if (paise > 0 && !(liveLines.has(lineId) && liveColumns.has(columnId))) throw new PayrollRunError(400, 'A line or column in this save is not on the list any more');
      if (!anyColumn.has(columnId)) throw new PayrollRunError(400, 'A column in this save is not on the list any more');
      if ((held.amounts?.[columnId] ?? 0) === paise) continue;
      if (paise > 0) set[`lines.${lineId}.amounts.${columnId}`] = paise; else unset[`lines.${lineId}.amounts.${columnId}`] = '';
      changed.add(lineId);
    }
    if ('productionTonnes' in r) {
      const t = r.productionTonnes === null || r.productionTonnes === '' ? 0 : r.productionTonnes;
      if (typeof t !== 'number' || !Number.isFinite(t) || t < 0 || t > MOST_TONNES) throw new PayrollRunError(400, 'Production is tonnes: a figure of 0 or more');
      const tonnes = Math.round(t * 1000) / 1000;
      if (tonnes > 0 && !liveLines.has(lineId)) throw new PayrollRunError(400, 'A line in this save is not on the list any more');
      if ((held.productionTonnes ?? 0) !== tonnes) {
        if (tonnes > 0) set[`lines.${lineId}.productionTonnes`] = tonnes; else unset[`lines.${lineId}.productionTonnes`] = '';
        changed.add(lineId);
      }
    }
  }
  if (changed.size === 0) return { saved: 0 };
  for (const lineId of changed) if (month[lineId]?.checked) unset[`lines.${lineId}.checked`] = '';
  await monthlyCostingMonths().updateOne(
    { org, period },
    { $set: { ...set, updatedAt: new Date(), updatedBy: viewer }, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
    { upsert: true },
  );
  return { saved: changed.size };
}

/** Pass a line's figures for the month ("OK"), or take that back. Only a line with figures can be passed. */
export async function checkCostingLine(viewer: string, body: Body) {
  const org = await orgOf(viewer);
  const period = periodOf(body.period);
  const lineId = String(body.lineId ?? '');
  const month = await monthOf(org, period);
  if (!filled(month[lineId])) throw new PayrollRunError(400, 'This line has no figures for the month yet');
  if (body.checked === false) {
    await monthlyCostingMonths().updateOne({ org, period }, { $unset: { [`lines.${lineId}.checked`]: '' } });
    return { checked: null };
  }
  const who = await users().findOne({ userId: viewer }, { projection: { _id: 0, name: 1 } });
  const checked = { at: new Date(), by: viewer, name: who?.name ?? '' };
  await monthlyCostingMonths().updateOne({ org, period }, { $set: { [`lines.${lineId}.checked`]: checked } });
  return { checked: { at: checked.at, name: checked.name } };
}

// ————————————————————————————————————————————————— Production

const MOST_PRODUCTION_ROWS = 100;
/** A sheet figure: tonnes up to ten lakh, efficiency up to 100 (10,000%). */
const MOST_FIGURE = 10_00_000;
const FIGURES = ['achieved', 'cumulative', 'dailyTarget', 'monthTarget', 'projection', 'requiredDaily', 'average', 'dayEfficiency', 'cumulativeEfficiency'] as const;

async function productionOf(org: string, period: string) {
  const held = (await monthlyCostingMonths().findOne({ org, period }, { projection: { production: 1 } }))?.production;
  if (!held) return null;
  const who = held.updatedBy ? await users().findOne({ userId: held.updatedBy }, { projection: { _id: 0, name: 1 } }) : null;
  return { asOf: held.asOf, workingDays: held.workingDays, daysPast: held.daysPast, rows: held.rows, fileName: held.fileName ?? null, updatedAt: held.updatedAt, updatedByName: who?.name ?? '' };
}

function figureOf(value: unknown, label: string): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > MOST_FIGURE) throw new PayrollRunError(400, `${label} is not a figure`);
  return Math.round(value * 10_000) / 10_000;
}
function dayCount(value: unknown, label: string): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 31) throw new PayrollRunError(400, `${label} is a number of days`);
  return value as number;
}

/**
 * The month's production sheet, as the company keeps it (plants, totals, every column), from the
 * dashboard's import of their Excel. It replaces the month's sheet whole; no rows takes it away.
 * The figures are kept as the sheet has them: nothing is worked out again here.
 */
export async function saveCostingProduction(viewer: string, body: Body) {
  const org = await orgOf(viewer);
  const period = periodOf(body.period);
  const rowsIn = Array.isArray(body.rows) ? (body.rows as Body[]) : null;
  if (!rowsIn) throw new PayrollRunError(400, 'Send the production rows');
  if (rowsIn.length === 0) {
    await monthlyCostingMonths().updateOne({ org, period }, { $unset: { production: '' } });
    return { rows: 0 };
  }
  if (rowsIn.length > MOST_PRODUCTION_ROWS) throw new PayrollRunError(400, `At most ${MOST_PRODUCTION_ROWS} production rows`);
  const asOf = String(body.asOf ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf) || Number.isNaN(Date.parse(`${asOf}T00:00:00Z`))) throw new PayrollRunError(400, 'Say which day the production sheet runs to');
  if (asOf.slice(0, 7) !== period) throw new PayrollRunError(400, `The sheet runs to ${asOf}, which is not in ${period}`);
  const rows: ProductionRow[] = rowsIn.map((r, i) => {
    const name = tidy(r.name);
    if (!name || name.length > 60) throw new PayrollRunError(400, `Row ${i + 1} needs a name of up to 60 characters`);
    const location = tidy(r.location);
    if (location.length > 40) throw new PayrollRunError(400, `Keep ${name}'s location within 40 characters`);
    const row: ProductionRow = { name, ...(location ? { location } : {}), ...(r.total === true ? { total: true as const } : {}) } as ProductionRow;
    for (const k of FIGURES) row[k] = figureOf(r[k], `${name}: ${k}`);
    return row;
  });
  const production: CostingProduction = {
    asOf, workingDays: dayCount(body.workingDays, 'Working days'), daysPast: dayCount(body.daysPast, 'Days past'), rows,
    ...(typeof body.fileName === 'string' && body.fileName.trim() ? { fileName: body.fileName.trim().slice(0, 120) } : {}),
    updatedAt: new Date(), updatedBy: viewer,
  };
  await monthlyCostingMonths().updateOne(
    { org, period },
    { $set: { production }, $setOnInsert: { lines: {}, updatedAt: production.updatedAt, updatedBy: viewer } },
    { upsert: true },
  );
  return { rows: rows.length };
}

export type { CostingMonth };
