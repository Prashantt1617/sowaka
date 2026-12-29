/**
 * Manpower costing (companies.features.manpowerCosting; models/manpowerCost.model.ts).
 *
 * Two things:
 *   - each person's expenses for a month beyond salary, under the company's own heads
 *     (stay, travel, food…), typed on the dashboard or imported from a sheet;
 *   - the Manpower Costing report: what the month cost, location by location and in
 *     total, split into salary (the month's pay run), the employer's contributions
 *     and each expense head, down to the person.
 *
 * Salary is never estimated: it is the payslips of the month's pay run (the furthest
 * along, drafts included and named as such), and a month with no run says so.
 * Amounts are paise, as everywhere in payroll.
 */
import { ObjectId, type AnyBulkWriteOperation } from 'mongodb';
import { companies, manpowerExpenseHeads, manpowerExpenses, payrollRuns, payslips, users } from '../config/db';
import type { ManpowerExpense, ManpowerExpenseHead } from '../models/manpowerCost.model';
import type { PayrollRun, Payslip } from '../models/payrollRun.model';
import { PayrollRunError, requireAdminOrg } from './payrollRun.service';

type Body = Record<string, unknown>;
type StoredHead = ManpowerExpenseHead & { _id: ObjectId };
type StoredRun = PayrollRun & { _id: ObjectId };
export type HeadDTO = { id: string; name: string; removed?: true };

const RANK: Record<string, number> = { paid: 4, approved: 3, pending_approval: 2, draft: 1 };
/** One figure can't be more than this (₹1 crore): a slipped decimal point is refused, not saved. */
const MOST_PAISE = 1_00_00_000_00;
const MOST_ROWS = 5000;
const NO_LOCATION = 'No location';

const isPeriod = (p: unknown): p is string => typeof p === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(p);
const fold = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const tidy = (s: unknown) => String(s ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
const dto = (h: StoredHead): HeadDTO => ({ id: h._id.toHexString(), name: h.name, ...(h.removedAt ? { removed: true as const } : {}) });
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
/** Locations in name order, people with none last. */
const byPlace = (a: string, b: string) => (a === NO_LOCATION ? 1 : 0) - (b === NO_LOCATION ? 1 : 0) || byName(a, b);
const sum = (amounts: Record<string, number>) => Object.values(amounts).reduce((t, n) => t + n, 0);

export async function manpowerCostingOn(org: string | undefined): Promise<boolean> {
  if (!org) return false;
  const company = await companies().findOne({ id: org }, { projection: { _id: 0, 'features.manpowerCosting': 1 } });
  return company?.features?.manpowerCosting === true;
}

async function orgOf(viewer: string): Promise<string> {
  const org = await requireAdminOrg(viewer);
  if (!(await manpowerCostingOn(org))) throw new PayrollRunError(403, 'Manpower costing is not switched on for this company');
  return org;
}

function periodOf(value: unknown): string {
  if (!isPeriod(value)) throw new PayrollRunError(400, 'period is a month like 2026-11');
  return value;
}

// ————————————————————————————————————————————————— Expense heads

async function headsOf(org: string): Promise<StoredHead[]> {
  return (await manpowerExpenseHeads().find({ org }).sort({ order: 1, createdAt: 1 }).toArray()) as StoredHead[];
}

export async function listExpenseHeads(viewer: string) {
  const org = await orgOf(viewer);
  return { heads: (await headsOf(org)).filter((h) => !h.removedAt).map(dto) };
}

function headName(body: Body): string {
  const name = tidy(body.name);
  if (!name) throw new PayrollRunError(400, 'Give the expense a name');
  if (name.length > 40) throw new PayrollRunError(400, 'Keep the name within 40 characters');
  return name;
}

export async function addExpenseHead(viewer: string, body: Body) {
  const org = await orgOf(viewer);
  const name = headName(body);
  const all = await headsOf(org);
  const held = all.find((h) => h.nameKey === fold(name));
  if (held && !held.removedAt) throw new PayrollRunError(409, `There is already an expense called ${held.name}`);
  const order = all.reduce((m, h) => Math.max(m, h.order), 0) + 1;
  if (held) {
    // The same name back on the list: its earlier months come back with it.
    await manpowerExpenseHeads().updateOne({ _id: held._id }, { $set: { name, order }, $unset: { removedAt: '' } });
    return { head: { id: held._id.toHexString(), name } };
  }
  const { insertedId } = await manpowerExpenseHeads().insertOne({ org, name, nameKey: fold(name), order, createdAt: new Date(), createdBy: viewer });
  return { head: { id: insertedId.toHexString(), name } };
}

async function headById(org: string, id: string): Promise<StoredHead> {
  const head = ObjectId.isValid(id) ? ((await manpowerExpenseHeads().findOne({ _id: new ObjectId(id), org })) as StoredHead | null) : null;
  if (!head || head.removedAt) throw new PayrollRunError(404, 'That expense is not on the list');
  return head;
}

export async function renameExpenseHead(viewer: string, id: string, body: Body) {
  const org = await orgOf(viewer);
  const head = await headById(org, id);
  const name = headName(body);
  const clash = await manpowerExpenseHeads().findOne({ org, nameKey: fold(name), _id: { $ne: head._id } });
  if (clash) throw new PayrollRunError(409, clash.removedAt ? `${clash.name} was removed earlier: add it again instead` : `There is already an expense called ${clash.name}`);
  await manpowerExpenseHeads().updateOne({ _id: head._id }, { $set: { name, nameKey: fold(name) } });
  return { head: { id, name } };
}

/** Off the list. Months that hold its figures keep them and still show it; with none it is gone. */
export async function removeExpenseHead(viewer: string, id: string) {
  const org = await orgOf(viewer);
  const head = await headById(org, id);
  const used = await manpowerExpenses().countDocuments({ org, [`amounts.${id}`]: { $exists: true } }, { limit: 1 });
  if (used) await manpowerExpenseHeads().updateOne({ _id: head._id }, { $set: { removedAt: new Date() } });
  else await manpowerExpenseHeads().deleteOne({ _id: head._id });
  return { removed: true, keptForPastMonths: used > 0 };
}

// ————————————————————————————————————————————————— A month's expenses

type Person = { userId: string; employeeId: string; name: string; location: string; department: string; designation: string };

const PERSON_FIELDS = { _id: 0, userId: 1, employeeId: 1, name: 1, location: 1, department: 1, designation: 1, lifecycleStatus: 1, joiningDate: 1, endDate: 1, hiddenFromDirectory: 1 } as const;
type RawPerson = { userId: string; employeeId?: string; name?: string; location?: string; department?: string; designation?: string; lifecycleStatus?: string; joiningDate?: Date | null; endDate?: Date | null; hiddenFromDirectory?: boolean };
const person = (u: RawPerson): Person => ({
  userId: u.userId, employeeId: u.employeeId ?? '', name: u.name ?? '', location: tidy(u.location) || NO_LOCATION, department: u.department ?? '', designation: u.designation ?? '',
});
const day = (d: Date | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : '');

/**
 * The company's people are the heaviest read on these pages and the same for every month, so the
 * pages share one copy for a minute. Anything that writes reads them afresh.
 */
const PEOPLE_TTL_MS = 60_000;
const peopleKept = new Map<string, { at: number; all: Promise<RawPerson[]> }>();

function peopleOf(org: string, fresh = false): Promise<RawPerson[]> {
  const kept = peopleKept.get(org);
  if (!fresh && kept && Date.now() - kept.at < PEOPLE_TTL_MS) return kept.all;
  const all = users().find({ org } as never, { projection: PERSON_FIELDS }).toArray() as unknown as Promise<RawPerson[]>;
  peopleKept.set(org, { at: Date.now(), all });
  all.catch(() => { if (peopleKept.get(org)?.all === all) peopleKept.delete(org); });
  return all;
}

/** Everyone in the company, service accounts left out. */
async function everyone(org: string, fresh = false): Promise<RawPerson[]> {
  return (await peopleOf(org, fresh)).filter((u) => u.hiddenFromDirectory !== true);
}

/**
 * Who worked here in the month: joined by its end and not gone before it began. The joining date decides,
 * not the stage: a person HR added stays "onboarding" until they finish it in the app, and still works here.
 */
function workedIn(u: RawPerson, period: string): boolean {
  const first = `${period}-01`, last = `${period}-31`;
  const joined = day(u.joiningDate), left = day(u.endDate);
  if (joined && joined > last) return false;
  if (left && left < first) return false;
  if ((u.lifecycleStatus === 'offboarded' || u.lifecycleStatus === 'terminated') && !left) return false;
  return true;
}

async function expensesOf(org: string, period: string): Promise<ManpowerExpense[]> {
  return manpowerExpenses().find({ org, period }).toArray();
}

/** The heads a month shows: the list as it is, and any removed head the month still holds figures for. */
function headsFor(all: StoredHead[], rows: ManpowerExpense[]): HeadDTO[] {
  const used = new Set(rows.flatMap((r) => Object.keys(r.amounts)));
  return all.filter((h) => !h.removedAt || used.has(h._id.toHexString())).map(dto);
}

export async function getMonthExpenses(viewer: string, periodIn: unknown) {
  const org = await orgOf(viewer);
  const period = periodOf(periodIn);
  const [all, rows, people] = await Promise.all([headsOf(org), expensesOf(org, period), everyone(org)]);
  const held = new Map(rows.map((r) => [r.userId, r.amounts]));
  const list = people
    .filter((u) => held.has(u.userId) || workedIn(u, period))
    .map((u) => ({ ...person(u), amounts: held.get(u.userId) ?? {} }))
    .sort((a, b) => byPlace(a.location, b.location) || byName(a.employeeId || '~', b.employeeId || '~') || byName(a.name, b.name));
  return { period, heads: headsFor(all, rows), people: list };
}

type Change = { userId: string; headId: string; paise: number };

/** Writes figures: an amount sets the head for that person and month, 0 clears it. Other heads are left alone. */
async function write(org: string, period: string, viewer: string, changes: Change[]): Promise<void> {
  if (changes.length === 0) return;
  const now = new Date();
  const per = new Map<string, Change[]>();
  for (const c of changes) per.set(c.userId, [...(per.get(c.userId) ?? []), c]);
  const ops = [...per].map(([userId, list]): AnyBulkWriteOperation<ManpowerExpense> => {
    const set = Object.fromEntries(list.filter((c) => c.paise > 0).map((c) => [`amounts.${c.headId}`, c.paise]));
    const unset = Object.fromEntries(list.filter((c) => c.paise === 0).map((c) => [`amounts.${c.headId}`, '' as const]));
    const stamp = { updatedAt: now, updatedBy: viewer };
    const clear = Object.keys(unset).length ? { $unset: unset } : {};
    // Clearing a figure never makes a row; setting one does.
    return { updateOne: { filter: { org, period, userId }, update: { $set: { ...set, ...stamp }, ...clear }, upsert: Object.keys(set).length > 0 } };
  });
  await manpowerExpenses().bulkWrite(ops, { ordered: false });
  await manpowerExpenses().deleteMany({ org, period, amounts: {} });
}

function paiseOf(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return 0;
  const n = typeof value === 'number' ? value : NaN;
  if (!Number.isInteger(n) || n < 0 || n > MOST_PAISE) return null;
  return n;
}

/** What HR typed on the grid: `rows` of { userId, amounts: { headId: paise | null } }. */
export async function saveMonthExpenses(viewer: string, body: Body) {
  const org = await orgOf(viewer);
  const period = periodOf(body.period);
  const rows = Array.isArray(body.rows) ? (body.rows as Body[]) : [];
  if (rows.length === 0) throw new PayrollRunError(400, 'Nothing to save');
  if (rows.length > MOST_ROWS) throw new PayrollRunError(400, `At most ${MOST_ROWS} people in one save`);
  const asked = [...new Set(rows.map((r) => String(r.userId ?? '')))];
  const [all, people] = await Promise.all([
    headsOf(org),
    users().find({ org, userId: { $in: asked }, hiddenFromDirectory: { $ne: true } } as never, { projection: { _id: 0, userId: 1 } }).toArray(),
  ]);
  const live = new Set(all.filter((h) => !h.removedAt).map((h) => h._id.toHexString()));
  const anyHead = new Set(all.map((h) => h._id.toHexString()));
  const here = new Set(people.map((u) => u.userId));
  const changes: Change[] = [];
  for (const r of rows) {
    const userId = String(r.userId ?? '');
    if (!here.has(userId)) throw new PayrollRunError(400, 'Someone in this save is not in the company');
    for (const [headId, value] of Object.entries((r.amounts ?? {}) as Body)) {
      const paise = paiseOf(value);
      if (paise === null) throw new PayrollRunError(400, 'An amount is not a figure between 0 and ₹1 crore');
      // A removed head can be cleared, never filled.
      if (!(paise > 0 ? live : anyHead).has(headId)) throw new PayrollRunError(400, 'An expense in this save is not on the list any more');
      changes.push({ userId, headId, paise });
    }
  }
  await write(org, period, viewer, changes);
  return { saved: new Set(changes.map((c) => c.userId)).size };
}

// ————————————————————————————————————————————————— Import from a sheet

/** "1,250.50", "₹ 1250", "Rs. 1,250/-" → paise; '' or '-' → nothing typed; anything else → null. */
function sheetPaise(text: string): number | '' | null {
  const t = text.replace(/₹|rs\.?|inr|\/-|,|\s/gi, '');
  if (t === '' || t === '-') return '';
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const paise = Math.round(Number(t) * 100);
  return paise > MOST_PAISE ? null : paise;
}

/**
 * A sheet's rows against the month: `rows` of { row, employeeId, amounts: { headId: cell text } },
 * the dashboard having matched each column to a head. A blank cell leaves the figure as it is; 0 clears it.
 * Without `apply` nothing is saved: the answer is what would change. With it, only the changes are written.
 */
export async function importMonthExpenses(viewer: string, body: Body) {
  const org = await orgOf(viewer);
  const period = periodOf(body.period);
  const rows = Array.isArray(body.rows) ? (body.rows as Body[]) : [];
  if (rows.length === 0) throw new PayrollRunError(400, 'The sheet has no rows');
  if (rows.length > MOST_ROWS) throw new PayrollRunError(400, `At most ${MOST_ROWS} rows in one sheet`);
  const [all, people, held] = await Promise.all([headsOf(org), everyone(org, true), expensesOf(org, period)]);
  const heads = new Map(all.filter((h) => !h.removedAt).map((h) => [h._id.toHexString(), h.name]));
  const byCode = new Map<string, RawPerson | null>();
  // Two people on one employee ID: the sheet can't say which, so neither is matched.
  for (const u of people) { const k = fold(u.employeeId ?? ''); if (k) byCode.set(k, byCode.has(k) ? null : u); }
  const now = new Map(held.map((r) => [r.userId, r.amounts]));

  const changes: { row: number; userId: string; employeeId: string; name: string; location: string; headId: string; headName: string; fromPaise: number; toPaise: number }[] = [];
  const unmatched: { row: number; value: string; message: string }[] = [];
  const errors: { row: number; employeeId: string; name: string; column: string; value: string; message: string }[] = [];
  const seen = new Map<string, number>();
  let same = 0;
  for (const r of rows) {
    const row = Number(r.row) || 0;
    const typed = tidy(r.employeeId);
    const found = byCode.get(fold(typed));
    if (!typed) { unmatched.push({ row, value: '', message: 'No employee ID on this row' }); continue; }
    if (found === null) { unmatched.push({ row, value: typed, message: 'More than one person has this employee ID' }); continue; }
    if (!found) { unmatched.push({ row, value: typed, message: 'Nobody here has this employee ID' }); continue; }
    const who = person(found);
    const first = seen.get(who.userId);
    if (first !== undefined) { errors.push({ row, employeeId: who.employeeId, name: who.name, column: '', value: typed, message: `The same person as row ${first}: this row is not used` }); continue; }
    seen.set(who.userId, row);
    for (const [headId, cell] of Object.entries((r.amounts ?? {}) as Body)) {
      const name = heads.get(headId);
      if (!name) continue;
      const text = tidy(cell);
      const paise = sheetPaise(text);
      if (paise === '') continue;
      if (paise === null) { errors.push({ row, employeeId: who.employeeId, name: who.name, column: name, value: text, message: 'Not an amount between 0 and ₹1 crore' }); continue; }
      const fromPaise = now.get(who.userId)?.[headId] ?? 0;
      if (fromPaise === paise) { same += 1; continue; }
      changes.push({ row, userId: who.userId, employeeId: who.employeeId, name: who.name, location: who.location, headId, headName: name, fromPaise, toPaise: paise });
    }
  }
  const apply = body.apply === true;
  if (apply) await write(org, period, viewer, changes.map((c) => ({ userId: c.userId, headId: c.headId, paise: c.toPaise })));
  return { period, applied: apply, changes, same, unmatched, errors };
}

// ————————————————————————————————————————————————— The report

const SLIP_FIGURES = { _id: 0, userId: 1, grossPaise: 1, 'employer.totalPaise': 1 } as const;
type SlipFigures = { userId: string; grossPaise?: number; employer?: { totalPaise?: number } };
const SLIP_NAMES = { _id: 0, userId: 1, employeeId: 1, employeeName: 1, department: 1, designation: 1 } as const;
type SlipNames = { userId: string; employeeId?: string; employeeName?: string; department?: string; designation?: string };

type Cost = { salaryPaise: number; employerPaise: number; expenses: Record<string, number>; expensesPaise: number; totalPaise: number };
const blank = (): Cost => ({ salaryPaise: 0, employerPaise: 0, expenses: {}, expensesPaise: 0, totalPaise: 0 });
function add(into: Cost, c: Cost): void {
  into.salaryPaise += c.salaryPaise;
  into.employerPaise += c.employerPaise;
  for (const [k, v] of Object.entries(c.expenses)) into.expenses[k] = (into.expenses[k] ?? 0) + v;
  into.expensesPaise += c.expensesPaise;
  into.totalPaise += c.totalPaise;
}

/**
 * What a month cost, by location and in total. Salary is gross pay on the month's payslips, employer
 * contributions are what the company pays on top (PF, ESI…), and the expenses are HR's figures. Everyone
 * who worked that month is listed, as on the expenses page, under the location on their record today:
 * someone with no payslip on the run (no salary set up yet) is there with no salary, and counted as such.
 */
export async function manpowerCostReport(viewer: string, periodIn: unknown) {
  const org = await orgOf(viewer);
  const period = periodOf(periodIn);
  const runs = (await payrollRuns().find({ org, period } as never, { projection: { status: 1, updatedAt: 1, createdAutomatically: 1 } }).toArray()) as Pick<StoredRun, '_id' | 'status' | 'updatedAt' | 'createdAutomatically'>[];
  const run = runs.sort((a, b) => (RANK[b.status] ?? 0) - (RANK[a.status] ?? 0))[0] ?? null;
  // Only the figures come off the payslips: a whole payslip is twenty times the size.
  const [all, rows, slips, people] = await Promise.all([
    headsOf(org),
    expensesOf(org, period),
    run ? (payslips().find({ org, runId: run._id.toHexString() }, { projection: SLIP_FIGURES }).toArray() as unknown as Promise<SlipFigures[]>) : Promise.resolve([] as SlipFigures[]),
    peopleOf(org),
  ]);
  const here = people.filter((u) => u.hiddenFromDirectory !== true && workedIn(u, period)).map((u) => u.userId);
  const ids = [...new Set([...slips.map((s) => s.userId), ...rows.map((r) => r.userId), ...here])];
  const who = new Map(people.map((u) => [u.userId, person(u)]));
  const slipOf = new Map(slips.map((s) => [s.userId, s]));
  const spent = new Map(rows.map((r) => [r.userId, r.amounts]));
  // Someone on the run who has since been removed from the company still cost what the payslip says.
  const gone = run ? slips.filter((s) => !who.has(s.userId)).map((s) => s.userId) : [];
  const named = gone.length
    ? ((await payslips().find({ org, runId: run!._id.toHexString(), userId: { $in: gone } }, { projection: SLIP_NAMES }).toArray()) as unknown as SlipNames[])
    : [];
  const nameOf = new Map(named.map((s) => [s.userId, s]));

  const places = new Map<string, Cost & { name: string; rows: (Person & Cost & { onPayRun: boolean })[] }>();
  const totals = blank();
  for (const userId of ids) {
    const slip = slipOf.get(userId);
    const was = nameOf.get(userId);
    const p = who.get(userId) ?? { userId, employeeId: was?.employeeId ?? '', name: was?.employeeName ?? '', location: NO_LOCATION, department: was?.department ?? '', designation: was?.designation ?? '' };
    const expenses = { ...(spent.get(userId) ?? {}) };
    const cost: Cost = { salaryPaise: slip?.grossPaise ?? 0, employerPaise: slip?.employer?.totalPaise ?? 0, expenses, expensesPaise: sum(expenses), totalPaise: 0 };
    cost.totalPaise = cost.salaryPaise + cost.employerPaise + cost.expensesPaise;
    const place = places.get(p.location) ?? { ...blank(), name: p.location, rows: [] };
    place.rows.push({ ...p, ...cost, onPayRun: !!slip });
    add(place, cost);
    add(totals, cost);
    places.set(p.location, place);
  }
  const locations = [...places.values()]
    .sort((a, b) => byPlace(a.name, b.name))
    .map((l) => ({ ...l, people: l.rows.length, rows: l.rows.sort((a, b) => byName(a.employeeId || '~', b.employeeId || '~') || byName(a.name, b.name)) }));
  return {
    period,
    run: run ? { id: run._id.toHexString(), status: run.status, updatedAt: run.updatedAt, automatic: run.createdAutomatically === true } : null,
    heads: headsFor(all, rows),
    totals: { ...totals, people: ids.length, onPayRun: slips.length },
    locations,
  };
}
