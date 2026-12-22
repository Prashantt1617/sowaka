/**
 * Payroll run checks (companies.features.payrollChecks; models/payrollRunCheck.model.ts).
 *
 * Before a draft run is submitted, 21 checks run over it in plain code (no model call):
 * the people on it, what changed since the last submitted run, attendance and overtime,
 * the pay amounts, and the statutory set-up. Every check is shown, passed or not. A row
 * that needs a look ("to review") can be accepted with a reason; a row "to fix" cannot,
 * and Submit is refused while one is open. Every figure changed by hand on the draft is
 * kept with what it was, what it became, the net pay before and after, who and why.
 *
 * Every limit is the company's own (companies.payrollCheckRules, set on the dashboard) or
 * comes from the payroll set-up in the DB; a check whose limit is not set says so.
 */
import { ObjectId } from 'mongodb';
import {
  companies, employeePaymentDetails, exitSettlements, payHeads, payrollRunChanges, payrollRunReviews, payrollRuns,
  payslips, salaryStructures, statutoryConfigs, statutoryRules, tdsConfigs, users,
} from '../config/db';
import type { Payslip, PayrollRun } from '../models/payrollRun.model';
import type { PayrollChangeField, PayrollCheckRules, PayrollRunChange } from '../models/payrollRunCheck.model';
import { requestViewer } from '../middleware/request-viewer';
import { decryptField } from './fieldCrypto';
import { payrollPeriodRange } from './payroll-inputs.service';
import { statutorySettingsFor, workStateOf } from './statutorySettings.service';
import { epfCeilingForPeriod, type StatutoryConfig } from '../shared/payroll/statutory-config';
import { fyOf } from '../shared/payroll/tds';
import { PayrollRunError, requireAdminOrg } from './payrollRun.service';
import { missingSalaryIn } from './salaryTemplatePeople.service';

type StoredRun = PayrollRun & { _id: ObjectId };
type Slip = Payslip & { _id?: ObjectId };

export type CheckStatus = 'pass' | 'review' | 'fix' | 'not_set_up';
export type RowTone = 'ok' | 'review' | 'fix' | 'mute';

export interface CheckRow {
  cells: string[];
  /** The row's id for a review: a userId, or a fixed key. Absent: the row cannot be reviewed. */
  key?: string;
  tone: RowTone;
  note: string;
  /** "It's correct" with a reason is offered (review rows only). */
  reviewable?: boolean;
  reviewed?: { reason: string; byName: string; at: string };
  /** Whose row it is, for the fix. */
  userId?: string;
  /**
   * Where the row is fixed, for the dashboard's button: their days on the run's calendar, their payslip on
   * the run, their salary / bank details / exit on their profile, the statutory figures, or a recalculation.
   */
  fix?: CheckFix;
}

export type CheckFix = 'calendar' | 'payslip' | 'salary' | 'profile' | 'exit' | 'statutory' | 'recalc';

export interface RunCheck {
  id: string;
  group: string;
  name: string;
  finding: string;
  status: CheckStatus;
  cols: string[];
  rows: CheckRow[];
  info?: string;
  /** The company limit this check uses, and where it is set (lop, net change). */
  rule?: { key: keyof PayrollCheckRules; label: string; value: number | null; unit: string };
}

export const CHECK_GROUPS: { id: string; title: string }[] = [
  { id: 'people', title: 'People in this pay run' },
  { id: 'changes', title: 'Changes since last month' },
  { id: 'attendance', title: 'Attendance and overtime' },
  { id: 'amounts', title: 'Pay amounts' },
  { id: 'statutory', title: 'Statutory set-up' },
];

const GONE = new Set(['offboarded', 'terminated']);

// ———————————————————————————————————————————————————————————— switch and rules

export async function payrollChecksOn(org: string): Promise<boolean> {
  const company = await companies().findOne({ id: org }, { projection: { _id: 0, 'features.payrollChecks': 1 } });
  return company?.features?.payrollChecks === true;
}

async function requireChecksOrg(adminUserId: string): Promise<string> {
  const org = await requireAdminOrg(adminUserId);
  if (!(await payrollChecksOn(org))) throw new PayrollRunError(403, 'Payroll run checks are not switched on for this company');
  return org;
}

async function rulesOf(org: string): Promise<PayrollCheckRules> {
  const company = await companies().findOne({ id: org }, { projection: { _id: 0, payrollCheckRules: 1 } });
  return company?.payrollCheckRules ?? {};
}

/** HR sets (or clears, with null) the limits the checks use. */
export async function setCheckRules(adminUserId: string, input: { lopAboveDays?: unknown; netChangePercent?: unknown }) {
  const org = await requireChecksOrg(adminUserId);
  const $set: Record<string, unknown> = { 'payrollCheckRules.updatedAt': new Date(), 'payrollCheckRules.updatedByUserId': adminUserId };
  const $unset: Record<string, ''> = {};
  const take = (key: 'lopAboveDays' | 'netChangePercent', raw: unknown, max: number) => {
    if (raw === undefined) return;
    if (raw === null || raw === '') { $unset[`payrollCheckRules.${key}`] = ''; return; }
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > max) throw new PayrollRunError(400, `${key} must be 0 to ${max}`);
    $set[`payrollCheckRules.${key}`] = Math.round(n * 2) / 2;
  };
  take('lopAboveDays', input.lopAboveDays, 31);
  take('netChangePercent', input.netChangePercent, 100);
  await companies().updateOne({ id: org }, { $set, ...(Object.keys($unset).length ? { $unset } : {}) });
  return rulesOf(org);
}

// ———————————————————————————————————————————————————————————— manual changes

type Typed = Map<string, { field: PayrollChangeField; code?: string; value: number }>;

/** What HR typed on one payslip, field by field ("component:BONUS", "income_tax"…). */
export function typedOn(slip: Pick<Payslip, 'inputs' | 'deductions'>): Typed {
  const out: Typed = new Map();
  const i = slip.inputs;
  if (i.lopEnteredByHr) out.set('lop_days', { field: 'lop_days', value: i.lopDays });
  if (i.overtimeEnteredByHr) out.set('overtime', { field: 'overtime', value: i.overtimePaise });
  if (i.incomeTaxEnteredByHr) out.set('income_tax', { field: 'income_tax', value: i.incomeTaxPaise ?? slip.deductions.find((d) => d.key === 'income_tax')?.amountPaise ?? 0 });
  if (i.hrLopDays) out.set('hr_lop_days', { field: 'hr_lop_days', value: i.hrLopDays });
  for (const [code, value] of Object.entries(i.componentAmounts ?? {})) out.set(`component:${code}`, { field: 'component', code, value });
  return out;
}

const FIELD_LABEL: Record<Exclude<PayrollChangeField, 'component'>, string> = {
  lop_days: 'Loss of pay days (typed)', overtime: 'Overtime pay', income_tax: 'Income tax', hr_lop_days: 'LOP days deduction',
};

export type SlipSnapshot = Pick<Payslip, 'userId' | 'employeeName' | 'inputs' | 'deductions' | 'netPayablePaise'>;

/**
 * After a save on a draft run: every typed figure that differs between the payslips before
 * and after it, kept with the reason. A figure changed again closes its earlier record.
 */
export async function recordRunChanges(a: {
  org: string; runId: string; period: string; byUserId: string; reason: string; before: SlipSnapshot[]; after: SlipSnapshot[];
}): Promise<number> {
  const before = new Map(a.before.map((s) => [s.userId, s]));
  const after = new Map(a.after.map((s) => [s.userId, s]));
  const heads = new Map((await payHeads().find({ org: a.org }, { projection: { _id: 0, code: 1, name: 1, payslipName: 1 } }).toArray()).map((h) => [h.code, h.payslipName || h.name]));
  const viewer = requestViewer(a.byUserId) ?? (await users().findOne({ userId: a.byUserId }, { projection: { _id: 0, name: 1 } }));
  const at = new Date();
  const out: PayrollRunChange[] = [];
  for (const userId of new Set([...before.keys(), ...after.keys()])) {
    const b = before.get(userId), n = after.get(userId);
    if (!b || !n) continue; // joined or left the run: not a typed change
    const tb = typedOn(b), tn = typedOn(n);
    for (const key of new Set([...tb.keys(), ...tn.keys()])) {
      const x = tb.get(key), y = tn.get(key);
      if ((x?.value ?? null) === (y?.value ?? null)) continue;
      const field = (x ?? y)!.field, code = (x ?? y)!.code;
      out.push({
        org: a.org, runId: a.runId, period: a.period, userId, employeeName: n.employeeName, field, ...(code ? { code } : {}),
        label: field === 'component' ? heads.get(code!) ?? code! : FIELD_LABEL[field],
        before: x?.value ?? null, after: y?.value ?? null, unit: field === 'lop_days' || field === 'hr_lop_days' ? 'days' : 'paise',
        netBeforePaise: b.netPayablePaise, netAfterPaise: n.netPayablePaise,
        reason: a.reason, byUserId: a.byUserId, byName: viewer?.name ?? a.byUserId, at,
      });
    }
  }
  if (!out.length) return 0;
  // The same figure changed again: the earlier record is closed, and the new one carries what it was
  // before all of them; put back to that (Undo), nothing is left open for it.
  const keep: PayrollRunChange[] = [];
  for (const c of out) {
    const same = { org: a.org, runId: a.runId, userId: c.userId, field: c.field, ...(c.code ? { code: c.code } : {}), undoneAt: { $exists: false } };
    const earlier = await payrollRunChanges().findOne(same, { sort: { at: 1 } });
    if (earlier) {
      c.before = earlier.before;
      c.netBeforePaise = earlier.netBeforePaise;
      await payrollRunChanges().updateMany(same, { $set: { undoneAt: at } });
    }
    if (c.before !== c.after) keep.push(c);
  }
  if (keep.length) await payrollRunChanges().insertMany(keep);
  return keep.length;
}

/** The run's manual changes still in force, newest first. */
export async function listRunChanges(adminUserId: string, runId: string) {
  const org = await requireChecksOrg(adminUserId);
  return openChanges(org, runId);
}

async function openChanges(org: string, runId: string) {
  const rows = await payrollRunChanges().find({ org, runId, undoneAt: { $exists: false } }).sort({ at: -1 }).toArray();
  // Put back to what it was before any typing (before null and after null): nothing to show.
  return rows.filter((r) => !(r.before === null && r.after === null)).map((r) => ({
    id: r._id!.toHexString(), userId: r.userId, employeeName: r.employeeName, field: r.field, code: r.code, label: r.label,
    before: r.before, after: r.after, unit: r.unit, netBeforePaise: r.netBeforePaise, netAfterPaise: r.netAfterPaise,
    reason: r.reason, byName: r.byName, at: r.at.toISOString(),
  }));
}

// ———————————————————————————————————————————————————————————— reviews

export async function reviewCheckRow(adminUserId: string, runId: string, input: { checkId?: unknown; key?: unknown; reason?: unknown }) {
  const org = await requireChecksOrg(adminUserId);
  const run = await ownedRun(org, runId);
  if (run.status !== 'draft') throw new PayrollRunError(409, 'Only a draft run is reviewed');
  const checkId = String(input.checkId ?? ''), key = String(input.key ?? ''), reason = String(input.reason ?? '').trim();
  if (!reason) throw new PayrollRunError(400, 'Say why it is correct');
  if (reason.length > 300) throw new PayrollRunError(400, 'The reason is too long');
  const checks = await computeChecks(org, run);
  const row = checks.find((c) => c.id === checkId)?.rows.find((r) => r.key === key);
  if (!row || !row.reviewable) throw new PayrollRunError(400, 'That row has nothing to review');
  const viewer = requestViewer(adminUserId) ?? (await users().findOne({ userId: adminUserId }, { projection: { _id: 0, name: 1 } }));
  await payrollRunReviews().updateOne(
    { org, runId: run._id.toHexString(), checkId, key },
    { $set: { reason, byUserId: adminUserId, byName: viewer?.name ?? adminUserId, at: new Date() } },
    { upsert: true },
  );
  return runChecksView(org, run);
}

export async function clearReview(adminUserId: string, runId: string, input: { checkId?: unknown; key?: unknown }) {
  const org = await requireChecksOrg(adminUserId);
  const run = await ownedRun(org, runId);
  await payrollRunReviews().deleteOne({ org, runId: run._id.toHexString(), checkId: String(input.checkId ?? ''), key: String(input.key ?? '') });
  return runChecksView(org, run);
}

// ———————————————————————————————————————————————————————————— the sheet

/** The run's sheet was downloaded: kept with the run's version, so an older sheet shows as out of date. */
export async function recordRunExport(adminUserId: string, runId: string) {
  const org = await requireChecksOrg(adminUserId);
  const run = await ownedRun(org, runId);
  await payrollRuns().updateOne({ _id: run._id }, { $set: { exportedAt: new Date(), exportedVersion: run.inputsVersion ?? 0 } });
  return { exportedAt: new Date().toISOString() };
}

// ———————————————————————————————————————————————————————————— the checks

export async function getRunChecks(adminUserId: string, runId: string) {
  const org = await requireChecksOrg(adminUserId);
  return runChecksView(org, await ownedRun(org, runId));
}

/** Submit is refused while a check is "to fix" (features.payrollChecks only). */
export async function assertNothingToFix(org: string, runId: ObjectId) {
  if (!(await payrollChecksOn(org))) return;
  const run = await payrollRuns().findOne({ _id: runId, org });
  if (!run || run.status !== 'draft') return;
  const fix = (await computeChecks(org, run as StoredRun)).filter((c) => c.status === 'fix');
  if (fix.length) throw new PayrollRunError(409, `${fix.length} ${fix.length === 1 ? 'check is' : 'checks are'} still to fix: ${fix.map((c) => c.name.toLowerCase()).join('; ')}. Fix ${fix.length === 1 ? 'it' : 'them'}, then submit.`);
}

async function ownedRun(org: string, runId: string): Promise<StoredRun> {
  if (!ObjectId.isValid(runId)) throw new PayrollRunError(400, 'Invalid run ID');
  const run = await payrollRuns().findOne({ _id: new ObjectId(runId), org });
  if (!run) throw new PayrollRunError(404, 'Payroll run not found');
  return run as StoredRun;
}

async function runChecksView(org: string, run: StoredRun) {
  const runHex = run._id.toHexString();
  const [checks, changes, prev] = await Promise.all([computeChecks(org, run), openChanges(org, runHex), previousRun(org, run)]);
  const count = (s: CheckStatus) => checks.filter((c) => c.status === s).length;
  const version = run.inputsVersion ?? 0;
  return {
    ranAt: new Date().toISOString(),
    groups: CHECK_GROUPS,
    checks,
    counts: { total: checks.length, pass: count('pass'), review: count('review'), fix: count('fix'), notSetUp: count('not_set_up') },
    changes,
    sheet: run.exportedAt ? { exportedAt: run.exportedAt.toISOString(), upToDate: (run.exportedVersion ?? 0) === version } : null,
    compare: {
      period: run.period,
      employees: run.employeeCount,
      netPaise: run.totals.netPaise + run.totals.reimbursementsPaise,
      previous: prev ? { period: prev.run.period, employees: prev.run.employeeCount, netPaise: prev.run.totals.netPaise + prev.run.totals.reimbursementsPaise } : null,
    },
  };
}

async function previousRun(org: string, run: StoredRun) {
  const prev = await payrollRuns().findOne({ org, period: { $lt: run.period }, status: { $in: ['paid', 'approved'] } }, { sort: { period: -1 } });
  if (!prev) return null;
  return { run: prev as StoredRun };
}

const rupees = (paise: number) => `${paise < 0 ? '−' : ''}₹${Math.round(Math.abs(paise) / 100).toLocaleString('en-IN')}`;
const day = (d: Date | string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const ymd = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const lopOf = (s: Slip) => Math.max(0, (s.inputs.lopDays ?? 0) - (s.inputs.notEmployedDays ?? 0)) + (s.inputs.hrLopDays ?? 0);

/** Every check over one run, with HR's reviews applied. */
export async function computeChecks(org: string, run: StoredRun): Promise<RunCheck[]> {
  const runHex = run._id.toHexString();
  const range = await payrollPeriodRange(org, run.period);
  const prev = await previousRun(org, run);
  const [slips, prevSlips, people, structures, reviews, rules, heads, settings, config, tds, ownStates] = await Promise.all([
    payslips().find({ org, runId: runHex }).toArray() as Promise<Slip[]>,
    prev ? payslips().find({ org, runId: prev.run._id.toHexString() }, { projection: { userId: 1, employeeName: 1, department: 1, designation: 1, annualCtcPaise: 1, netPayablePaise: 1, inputs: 1, held: 1 } }).toArray() as Promise<Slip[]> : Promise.resolve([] as Slip[]),
    users().find({ org }, { projection: { _id: 0, userId: 1, name: 1, employeeId: 1, department: 1, joiningDate: 1, endDate: 1, lifecycleStatus: 1, state: 1, location: 1, hiddenFromDirectory: 1 } }).toArray(),
    salaryStructures().find({ org, status: 'active' }, { projection: { _id: 0, userId: 1, statutory: 1 } }).toArray(),
    payrollRunReviews().find({ org, runId: runHex }).toArray(),
    rulesOf(org),
    payHeads().find({ org }, { projection: { _id: 0, code: 1, name: 1, payslipName: 1, category: 1 } }).toArray(),
    statutorySettingsFor(org),
    statutoryConfigs().findOne({ fy: fyOf(run.period).fy }, { projection: { _id: 0 } }) as Promise<StatutoryConfig | null>,
    tdsConfigs().find({ fy: fyOf(run.period).fy }, { projection: { _id: 0, regime: 1, status: 1 } }).toArray(),
    statutoryRules().find({ org }, { projection: { _id: 0, state: 1, pt: 1 } }).toArray(),
  ]);
  const onRun = new Map(slips.map((s) => [s.userId, s]));
  const before = new Map(prevSlips.map((s) => [s.userId, s]));
  const userOf = new Map(people.map((u) => [u.userId, u]));
  const structureOf = new Map(structures.map((s) => [s.userId, s]));
  const headOf = new Map(heads.map((h) => [h.code, h]));
  const review = new Map(reviews.map((r) => [`${r.checkId}|${r.key}`, r]));
  const name = (s: { employeeName?: string; userId: string }) => s.employeeName || userOf.get(s.userId)?.name || s.userId;
  const details = await employeePaymentDetails().find({ org, userId: { $in: slips.map((s) => s.userId) } } as never).toArray();
  const detailOf = new Map(details.map((d) => [d.userId, d]));
  const prevAt = prev ? (prev.run.paidAt ?? prev.run.decidedAt ?? prev.run.updatedAt) : null;
  const noPrev = 'No earlier submitted run to compare with';

  const C = (id: string, group: string, n: string, cols: string[], rows: CheckRow[], finding: (s: CheckStatus, rows: CheckRow[]) => string, extra: Partial<RunCheck> = {}): RunCheck => {
    for (const r of rows) {
      const got = r.key ? review.get(`${id}|${r.key}`) : undefined;
      if (got && r.reviewable) { r.reviewed = { reason: got.reason, byName: got.byName, at: got.at.toISOString() }; r.tone = 'ok'; }
    }
    const status: CheckStatus = extra.status ?? (rows.some((r) => r.tone === 'fix') ? 'fix' : rows.some((r) => r.tone === 'review') ? 'review' : 'pass');
    return { id, group, name: n, cols, rows, finding: finding(status, rows), status, ...extra };
  };
  const ok = (cells: string[], note: string, key?: string): CheckRow => ({ cells, note, tone: 'ok', ...(key ? { key } : {}) });
  const mute = (cells: string[], note: string): CheckRow => ({ cells, note, tone: 'mute' });
  const fix = (cells: string[], note: string, key?: string): CheckRow => ({ cells, note, tone: 'fix', ...(key ? { key } : {}) });
  const rev = (cells: string[], note: string, key: string): CheckRow => ({ cells, note, tone: 'review', key, reviewable: true });
  const open = (rows: CheckRow[], tone: RowTone) => rows.filter((r) => r.tone === tone).length;
  /** The row, with where it is fixed. */
  const at = (row: CheckRow, fixWith: CheckFix, userId?: string): CheckRow => ({ ...row, fix: fixWith, ...(userId ? { userId } : {}) });

  const checks: RunCheck[] = [];

  // ——— People in this pay run
  {
    const today = ymd(new Date());
    const ended = today > range.to;
    const left = ended ? 0 : Math.round((Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) + 1;
    const cells = [`${day(range.from)} to ${day(range.to)}`, day(range.to)];
    checks.push(C('period', 'people', 'Whole pay period counted', ['Pay period', 'Ends', 'Result'],
      [ended ? ok(cells, 'Ended: every day is in this run') : at(rev(cells, `${plural(left, 'day')} still to come: attendance on ${left === 1 ? 'it' : 'them'} can change pay. Recalculate after ${day(range.to)}`, 'period'), 'recalc')],
      (s) => (ended ? `Ended ${day(range.to)}` : s === 'pass' ? `Paying before ${day(range.to)}: confirmed` : `${plural(left, 'day')} left, ends ${day(range.to)}`),
      { info: 'A run made before its period ends counts the days still to come as worked. Once the period ends, Recalculate picks up any absences, leave or overtime on them and this check passes by itself. To pay early anyway, mark it correct.' }));
  }
  {
    const rows: CheckRow[] = [];
    if (prev) {
      for (const p of prevSlips) {
        if (onRun.has(p.userId)) continue;
        const u = userOf.get(p.userId);
        const left = u && (GONE.has(u.lifecycleStatus ?? '') || (u.endDate && ymd(u.endDate) < range.from));
        rows.push(left ? mute([name(p), u?.department ?? '—'], `Left ${u?.endDate ? day(u.endDate) : ''}`.trim()) : at(fix([name(p), u?.department ?? '—'], `On ${prev.run.period}, not on this run`, p.userId), structureOf.has(p.userId) ? 'recalc' : 'salary', p.userId));
      }
    }
    const missing = open(rows, 'fix');
    const continuing = prevSlips.filter((p) => onRun.has(p.userId)).length;
    checks.push(C('continuing', 'people', 'Everyone from last month is here', ['Employee', 'Department', 'Result'], rows,
      () => (!prev ? noPrev : missing ? `${plural(missing, 'person')} missing` : `${continuing} of ${continuing} continuing`),
      { info: 'Everyone paid on the last submitted run should be on this one, unless they have left. Someone missing usually has no active salary: give them one, then recalculate.' }));
  }
  {
    const joiners = people.filter((u) => u.joiningDate && ymd(u.joiningDate) >= range.from && ymd(u.joiningDate) <= range.to && !GONE.has(u.lifecycleStatus ?? '') && !u.hiddenFromDirectory);
    const rows = joiners.map((u) => {
      const s = onRun.get(u.userId);
      const cells = [u.name ?? u.userId, day(u.joiningDate!)];
      if (s) return ok([...cells, String(s.inputs.payableDays), 'Nothing'], 'Added');
      const what = structureOf.has(u.userId) ? 'Recalculate the run' : 'Salary';
      return at(fix([...cells, '—', what], 'Not on this run', u.userId), structureOf.has(u.userId) ? 'recalc' : 'salary', u.userId);
    });
    const left = open(rows, 'fix');
    checks.push(C('joiners', 'people', 'New joiners added', ['Employee', 'Joined', 'Paid days', 'Missing', 'Result'], rows,
      () => (!rows.length ? 'Nobody joined in this period' : left ? `${left} of ${rows.length} not added` : `All ${rows.length} added`),
      { info: 'A joiner is left out of the run until they have an active salary. Give them one, then recalculate.' }));
  }
  {
    const fromPrev = prevAt ? ymd(prevAt) : range.from;
    const leavers = people.filter((u) => u.endDate && ymd(u.endDate) <= range.to && (ymd(u.endDate) >= range.from || ymd(u.endDate) >= fromPrev || onRun.has(u.userId)));
    const settlements = new Map((await exitSettlements().find({ org, userId: { $in: leavers.map((u) => u.userId) } }, { projection: { _id: 0, userId: 1, status: 1, paidAt: 1 } }).toArray()).map((s) => [s.userId, s]));
    const rows = leavers.map((u) => {
      const s = onRun.get(u.userId), st = settlements.get(u.userId);
      const last = ymd(u.endDate);
      const settle = !st ? 'Not started' : st.status === 'paid' ? `Paid${st.paidAt ? ` ${day(st.paidAt)}` : ''}` : st.status === 'approved' ? 'Approved, not paid' : 'In progress';
      const cells = [u.name ?? u.userId, day(u.endDate!), s ? `Yes, ${s.inputs.payableDays} days` : 'No', settle];
      if (s && last < range.from) return at(fix(cells, 'On this run after leaving', u.userId), 'exit', u.userId);
      return at(ok(cells, s ? 'Paid up to the last day' : 'Not on this run'), 'exit', u.userId);
    });
    checks.push(C('exits', 'people', 'Exits paid up to their last day', ['Employee', 'Last day', 'On this run', 'Final settlement', 'Result'], rows,
      (st) => (!rows.length ? 'Nobody left in this period' : st === 'fix' ? `${open(rows, 'fix')} paid after leaving` : `${plural(rows.length, 'person', 'people')} left`),
      { info: 'Someone who left in the period is paid up to their last day. Someone who left before it should not be on the run: their dues go in the final settlement.' }));
  }
  {
    const paying = slips.filter((s) => !s.held && s.netPayablePaise > 0);
    const rows: CheckRow[] = [];
    const missBank = paying.filter((s) => !detailOf.get(s.userId)?.accountNumber);
    const missPan = paying.filter((s) => !detailOf.get(s.userId)?.pan);
    const missUan = settings.epf.enabled ? slips.filter((s) => s.deductions.some((d) => d.key === 'epf' && d.amountPaise > 0) && !structureOf.get(s.userId)?.statutory?.uan && !detailOf.get(s.userId)?.uan) : [];
    for (const s of missBank) rows.push(at(fix([name(s), 'Bank account'], 'Missing: the bank file has no account to pay into', `bank:${s.userId}`), 'profile', s.userId));
    for (const s of missPan) rows.push(at(fix([name(s), 'PAN'], 'Missing: their TDS cannot be credited to them', `pan:${s.userId}`), 'profile', s.userId));
    for (const s of missUan) rows.push(at(fix([name(s), 'UAN'], 'Missing: PF is deducted but cannot be filed', `uan:${s.userId}`), 'profile', s.userId));
    if (!rows.length) for (const d of ['Bank account', 'PAN', ...(settings.epf.enabled ? ['UAN'] : [])]) rows.push(ok([`Everyone paid`, d], 'Complete'));
    const n = new Set([...missBank, ...missPan, ...missUan].map((s) => s.userId)).size;
    checks.push(C('details', 'people', 'Bank, PAN and UAN details', ['Employee', 'Detail', 'Result'], rows,
      () => (n ? `${plural(n, 'person', 'people')} missing a detail` : `${paying.length} of ${paying.length} complete`),
      { info: 'Add them on the person’s profile (Bank & PAN).' }));
  }

  {
    // Working in the period with no salary a run can use (the list Salary templates shows), apart from those
    // the two checks above already name. Some are meant to be off payroll (a consultant): "It's correct".
    const named = new Set(checks.filter((c) => c.id === 'continuing' || c.id === 'joiners').flatMap((c) => c.rows.map((r) => r.userId).filter(Boolean) as string[]));
    const WHY: Record<string, string> = { none: 'No salary', no_template: 'No salary template', template_gone: 'Template deleted', no_ctc: 'No annual CTC', draft: 'Salary not active' };
    const rows = (await missingSalaryIn(org, range)).filter((p) => !onRun.has(p.userId) && !named.has(p.userId)).map((p) =>
      at(rev([p.name, p.employeeId ?? '—', WHY[p.reason] ?? 'No salary'], 'Not on this run', `nosalary:${p.userId}`), 'salary', p.userId));
    checks.push(C('no_salary', 'people', 'Everyone working has a salary', ['Employee', 'Employee ID', 'Missing', 'Result'], rows,
      (st) => (!rows.length ? 'Everyone working has one' : st === 'review' ? `${plural(open(rows, 'review'), 'person', 'people')} with no salary` : `${plural(rows.length, 'person', 'people')}, all reviewed`),
      { info: 'A run pays only people with a salary template and an annual CTC. Give them one on their profile, then recalculate; or say why they are not paid here.' }));
  }

  // ——— Changes since last month
  const noCompare = (id: string, n: string, cols: string[], info: string) => C(id, 'changes', n, cols, [], () => noPrev, { info });
  if (!prev) {
    checks.push(noCompare('revised', 'Salary revised', ['Employee', 'Before', 'Now', 'Change'], 'Salaries that changed since the last submitted run.'));
  } else {
    const rows = slips.filter((s) => before.has(s.userId) && before.get(s.userId)!.annualCtcPaise !== s.annualCtcPaise).map((s) => {
      const b = before.get(s.userId)!;
      const pct = b.annualCtcPaise ? ((s.annualCtcPaise - b.annualCtcPaise) / b.annualCtcPaise) * 100 : 0;
      return ok([name(s), `${rupees(b.annualCtcPaise)} a year`, `${rupees(s.annualCtcPaise)} a year`, `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`], s.inputs.salarySegments?.length ? 'Revised inside the period: paid by date' : 'Revised');
    });
    checks.push(C('revised', 'changes', 'Salary revised', ['Employee', 'Before', 'Now', 'Change', 'Result'], rows,
      () => (rows.length ? `${plural(rows.length, 'person', 'people')} on a new salary` : 'No salary changed'),
      { info: `Salaries that changed since ${prev.run.period}. A revision dated inside the period pays each day on the salary in force then.` }));
  }
  {
    const rows: CheckRow[] = [];
    for (const s of slips) {
      for (const [code, paise] of Object.entries(s.inputs.componentAmounts ?? {})) {
        const h = headOf.get(code);
        if (!h || h.category === 'deduction' || !paise) continue;
        const last = before.get(s.userId)?.inputs.componentAmounts?.[code];
        const cells = [name(s), h.payslipName || h.name, rupees(paise), last ? rupees(last) : 'No'];
        rows.push(at(last ? rev(cells, `Also paid in ${prev!.run.period}`, `${s.userId}:${code}`) : ok(cells, 'This month only'), 'payslip', s.userId));
      }
    }
    checks.push(C('one_time', 'changes', 'One-time earnings', ['Employee', 'Item', 'Amount', 'Last month', 'Result'], rows,
      (st) => (!rows.length ? 'None this month' : st === 'review' ? `${plural(open(rows, 'review'), 'item')} also paid last month` : `${plural(rows.length, 'item')}, none repeated`),
      { info: 'Bonus, arrears and other one-time earnings typed on this run. One also paid on the last run is brought here, so it is not paid twice by mistake.' }));
  }
  {
    const rows: CheckRow[] = [];
    for (const s of slips) {
      for (const [code, paise] of Object.entries(s.inputs.componentAmounts ?? {})) {
        const h = headOf.get(code);
        if (!h || h.category !== 'deduction' || !paise) continue;
        const last = before.get(s.userId)?.inputs.componentAmounts?.[code];
        rows.push(at(ok([name(s), h.payslipName || h.name, rupees(paise), last ? rupees(last) : 'No'], 'Typed on this run'), 'payslip', s.userId));
      }
    }
    checks.push(C('deductions', 'changes', 'One-time deductions', ['Employee', 'Item', 'Amount', 'Last month', 'Result'], rows,
      () => (rows.length ? `${plural(rows.length, 'item')}` : 'None this month'),
      { info: 'Advance recoveries, holds and other deductions typed on this run.' }));
  }
  {
    const rows = slips.filter((s) => s.held).map((s) => at(ok([name(s), s.held!.since ? day(s.held!.since) : '—', 'On notice', 'No'], 'Kept out of the bank file'), 'exit', s.userId));
    checks.push(C('held', 'changes', 'Salary on hold', ['Employee', 'Held since', 'Reason', 'In bank file', 'Result'], rows,
      () => (rows.length ? `${plural(rows.length, 'person', 'people')}, kept out of the bank file` : 'Nobody on hold')));
  }
  if (!prev) {
    checks.push(noCompare('other', 'Bank or tax details changed', ['Employee', 'Changed', 'Before', 'Now'], 'Bank and tax detail changes since the last submitted run.'));
  } else {
    const rows: CheckRow[] = [];
    for (const s of slips) {
      // Only what moves money: a department or designation change pays the same (22 Dec 2026, HR).
      const b = before.get(s.userId);
      const d = detailOf.get(s.userId);
      if (b && d?.updatedAt && prevAt && d.updatedAt > prevAt) rows.push(at(rev([name(s), 'Bank or tax details', '—', `Changed ${day(d.updatedAt)}`], 'Changed since the last run: confirm it with the person', `bank:${s.userId}`), 'profile', s.userId));
    }
    checks.push(C('other', 'changes', 'Bank or tax details changed', ['Employee', 'Changed', 'Before', 'Now', 'Result'], rows,
      (st) => (!rows.length ? 'No bank or tax detail changed' : st === 'review' ? `${plural(rows.length, 'change')}, ${open(rows, 'review')} to confirm` : `${plural(rows.length, 'change')}, all confirmed`),
      { info: 'A new bank account just before pay day is the change most worth a call to the person.' }));
  }

  // ——— Attendance and overtime
  {
    const limit = rules.lopAboveDays;
    const rule = { key: 'lopAboveDays' as const, label: 'Loss of pay above', value: limit ?? null, unit: 'days' };
    if (limit === undefined) {
      checks.push(C('lop', 'attendance', 'Loss of pay above a limit', ['Employee', 'Days', 'From', 'Result'], [], () => 'Not set up: set the number of days', { status: 'not_set_up', rule, info: 'Set how many days of loss of pay in a month need a look.' }));
    } else {
      const rows = slips.filter((s) => lopOf(s) > limit).sort((a, b) => lopOf(b) - lopOf(a)).map((s) =>
        at(rev([name(s), String(lopOf(s)), s.inputs.lopEnteredByHr ? 'Typed on the run' : s.inputs.hrLopDays ? 'LOP days deduction' : 'Attendance'], 'Above the limit', s.userId), 'calendar', s.userId));
      checks.push(C('lop', 'attendance', `Loss of pay above ${limit} days`, ['Employee', 'Days', 'From', 'Result'], rows,
        (st) => (!rows.length ? `Nobody above ${limit} days` : st === 'review' ? `${plural(rows.length, 'person', 'people')}, ${open(rows, 'review')} to review` : `${plural(rows.length, 'person', 'people')}, all reviewed`),
        { rule, info: 'Check each against their leave and attendance before pay goes out. The limit is the company’s own.' }));
    }
  }
  {
    const rows = slips.filter((s) => s.inputs.overtimePaise > 0).map((s) => {
      const approved = s.inputs.overtimeByDay ? `${s.inputs.approvedOtDays ?? 0} d` : `${s.inputs.approvedOtHours} h`;
      const cells = [name(s), approved, rupees(s.inputs.overtimePaise), s.inputs.overtimeEnteredByHr ? 'Typed on the run' : 'Template rule'];
      const none = !s.inputs.approvedOtHours && !s.inputs.approvedOtDays;
      return at(s.inputs.overtimeEnteredByHr && none ? rev(cells, 'Paid with no approved overtime', s.userId) : ok(cells, 'Approved'), 'payslip', s.userId);
    });
    checks.push(C('overtime', 'attendance', 'Overtime', ['Employee', 'Approved', 'Overtime pay', 'From', 'Result'], rows,
      (st) => (!rows.length ? 'No overtime paid' : st === 'review' ? `${open(rows, 'review')} paid without approval` : `${plural(rows.length, 'person', 'people')}, all approved`)));
  }
  {
    const rows = slips.filter((s) => s.inputs.lopEnteredByHr && s.inputs.attendanceLopDays !== undefined && s.inputs.lopDays !== s.inputs.attendanceLopDays).map((s) =>
      at(rev([name(s), String(s.inputs.workingDays - s.inputs.attendanceLopDays!), String(s.inputs.payableDays)], 'Paid days typed over attendance', s.userId), 'calendar', s.userId));
    checks.push(C('paid_days', 'attendance', 'Paid days match attendance', ['Employee', 'Attendance', 'Paid', 'Result'], rows,
      (st) => (st === 'review' ? `${open(rows, 'review')} typed over attendance` : rows.length ? `${plural(rows.length, 'person', 'people')} typed, all reviewed` : `${slips.length} of ${slips.length} people`)));
  }

  // ——— Pay amounts
  {
    const pct = rules.netChangePercent;
    const rule = { key: 'netChangePercent' as const, label: 'Change in net pay above', value: pct ?? null, unit: '%' };
    if (pct === undefined) {
      checks.push(C('net_change', 'amounts', 'Unusual change in pay', ['Employee', 'Last month', 'This month', 'Change'], [], () => 'Not set up: set the percent', { status: 'not_set_up', rule, info: 'Set how big a change in net pay against last month needs a reason.' }));
    } else if (!prev) {
      checks.push(C('net_change', 'amounts', 'Unusual change in pay', ['Employee', 'Last month', 'This month', 'Change'], [], () => noPrev, { rule }));
    } else {
      const rows: CheckRow[] = [];
      for (const s of slips) {
        const b = before.get(s.userId);
        if (!b || !b.netPayablePaise) continue;
        const change = ((s.netPayablePaise - b.netPayablePaise) / b.netPayablePaise) * 100;
        if (Math.abs(change) <= pct) continue;
        const why = [
          b.annualCtcPaise !== s.annualCtcPaise && 'salary revised',
          lopOf(b) !== lopOf(s) && `loss of pay ${lopOf(b)} → ${lopOf(s)} days`,
          Object.values(s.inputs.componentAmounts ?? {}).some((v) => v) && 'one-time items',
          (s.inputs.arrears?.paidPaise ?? 0) > 0 && 'arrears',
          b.inputs.overtimePaise !== s.inputs.overtimePaise && 'overtime',
          !!s.held !== !!b.held && 'hold',
          s.inputs.leftOn && 'left in the period',
        ].filter(Boolean) as string[];
        const cells = [name(s), rupees(b.netPayablePaise), rupees(s.netPayablePaise), `${change > 0 ? '+' : ''}${change.toFixed(1)}%`];
        rows.push(at(why.length ? ok(cells, why.join(', ').replace(/^./, (c) => c.toUpperCase())) : rev(cells, 'No reason found', s.userId), 'payslip', s.userId));
      }
      checks.push(C('net_change', 'amounts', 'Unusual change in pay', ['Employee', 'Last month', 'This month', 'Change', 'Reason'], rows,
        (st) => (!rows.length ? `Nobody changed more than ${pct}%` : st === 'review' ? `${plural(rows.length, 'person', 'people')}, ${open(rows, 'review')} without a reason` : `${plural(rows.length, 'person', 'people')}, all explained`),
        { rule, info: `Net pay against ${prev.run.period}. A change Suwi can explain (salary, loss of pay, one-time items, arrears, overtime, a hold) passes; any other needs a reason.` }));
    }
  }
  {
    const bad = slips.filter((s) => !s.held && s.netPayablePaise <= 0);
    const rows = bad.length
      ? bad.map((s) => at(fix([name(s), s.department ?? '—', rupees(s.netPayablePaise)], s.netPayablePaise < 0 ? 'Negative' : 'Zero', s.userId), 'payslip', s.userId))
      : slips.slice().sort((a, b) => a.netPayablePaise - b.netPayablePaise).slice(0, 3).map((s) => at(ok([name(s), s.department ?? '—', rupees(s.netPayablePaise)], 'Fine'), 'payslip', s.userId));
    const low = slips.length ? Math.min(...slips.map((s) => s.netPayablePaise)) : 0;
    checks.push(C('zero', 'amounts', 'No zero or negative pay', ['Employee', 'Department', 'Net pay', 'Result'], rows,
      () => (bad.length ? `${plural(bad.length, 'person', 'people')} at zero or below` : slips.length ? `Lowest net pay is ${rupees(low)}` : 'No payslips'),
      { info: 'Someone with zero pay and no loss of pay usually has a deduction typed too high.' }));
  }
  {
    const rows: CheckRow[] = [];
    const byAccount = new Map<string, string[]>();
    let unreadable = 0;
    for (const s of slips) {
      const stored = detailOf.get(s.userId)?.accountNumber;
      if (!stored) continue;
      let account = '';
      try { account = decryptField(stored).replace(/\s+/g, ''); } catch { unreadable++; continue; }
      if (!account) continue;
      byAccount.set(account, [...(byAccount.get(account) ?? []), s.userId]);
    }
    for (const [account, ids] of byAccount) {
      if (ids.length < 2) continue;
      rows.push(at(fix([ids.map((id) => name(onRun.get(id)!)).join(', '), `Bank account ending ${account.slice(-4)}`], `${ids.length} people, one account`, `acct:${account.slice(-4)}:${ids.sort().join(',')}`), 'profile', ids[ids.length - 1]));
    }
    const claimOwners = new Map<string, string[]>();
    for (const s of slips) for (const id of s.inputs.reimbursementClaimIds ?? []) claimOwners.set(id, [...(claimOwners.get(id) ?? []), s.userId]);
    for (const [id, ids] of claimOwners) if (ids.length > 1) rows.push(at(fix([ids.map((u) => name(onRun.get(u)!)).join(', '), 'Expense claim'], 'One claim on two payslips', `claim:${id}`), 'recalc'));
    if (!rows.length) {
      rows.push(ok(['Bank accounts', String(byAccount.size)], unreadable ? `${unreadable} could not be read` : 'None shared'));
      rows.push(ok(['Expense claims', String(claimOwners.size)], 'None paid twice'));
    }
    checks.push(C('duplicates', 'amounts', 'No duplicate accounts or claims', ['Compared', 'Checked', 'Result'], rows,
      (st) => (st === 'fix' ? `${plural(open(rows, 'fix'), 'duplicate')}` : 'No duplicates')));
  }
  {
    const sum = slips.reduce((t, s) => ({ g: t.g + s.grossPaise, d: t.d + s.employeeDeductionsPaise, n: t.n + s.netPaise }), { g: 0, d: 0, n: 0 });
    const t = run.totals;
    const lines: [string, number, number][] = [['Employees', slips.length, run.employeeCount], ['Gross pay', sum.g, t.grossPaise], ['Deductions', sum.d, t.employeeDeductionsPaise], ['Net pay', sum.n, t.netPaise]];
    const rows = lines.map(([l, a, b]) => {
      const cells = [l, l === 'Employees' ? String(a) : rupees(a), l === 'Employees' ? String(b) : rupees(b)];
      return a === b ? ok(cells, 'Same') : at(fix(cells, 'Different: recalculate the run', `total:${l}`), 'recalc');
    });
    checks.push(C('totals', 'amounts', 'Totals add up', ['Total', 'Sum of payslips', 'Run total', 'Result'], rows,
      (st) => (st === 'fix' ? 'Totals differ: recalculate' : 'Gross, deductions and net agree')));
  }

  // ——— Statutory set-up
  const confirmNote = (status: string | undefined) => (status === 'confirmed' ? 'Confirmed' : 'To confirm against the notification');
  const fy = fyOf(run.period).fy;
  {
    let rows: CheckRow[];
    if (!settings.epf.enabled) rows = [mute(['Provident fund', 'Off for this company', '—'], 'Off')];
    else if (!config) rows = [fix(['PF wage ceiling', 'Not set up', `FY ${fy}`], 'Not set up', 'pf')];
    else {
      const ceiling = epfCeilingForPeriod(config, run.period);
      rows = [config.status === 'confirmed' ? ok(['PF wage ceiling', `${rupees(ceiling)} a month`, `FY ${fy}`], confirmNote(config.status)) : rev(['PF wage ceiling', `${rupees(ceiling)} a month`, `FY ${fy}`], confirmNote(config.status), 'pf')];
    }
    checks.push(C('pf', 'statutory', 'Provident fund', ['Rule', 'Used in this run', 'For', 'Result'], rows,
      (st) => (!settings.epf.enabled ? 'Off for this company' : !config ? 'Not set up' : `${rupees(epfCeilingForPeriod(config, run.period))} ceiling used${st === 'review' ? ', to confirm' : ''}`),
      { info: 'The figures come from Payroll › Statutory Components. "To confirm" means nobody has checked them against the latest notification yet.' }));
  }
  {
    let rows: CheckRow[];
    if (!settings.esi.enabled) rows = [mute(['ESI', 'Off for this company', '—'], 'Off')];
    else if (!config) rows = [fix(['ESI wage limit', 'Not set up', `FY ${fy}`], 'Not set up', 'esi')];
    else rows = [config.status === 'confirmed' ? ok(['ESI wage limit', `${rupees(config.esi.grossCeilingPaise)} a month`, `FY ${fy}`], confirmNote(config.status)) : rev(['ESI wage limit', `${rupees(config.esi.grossCeilingPaise)} a month`, `FY ${fy}`], confirmNote(config.status), 'esi')];
    checks.push(C('esi', 'statutory', 'ESI', ['Rule', 'Used in this run', 'For', 'Result'], rows,
      (st) => (!settings.esi.enabled ? 'Off for this company' : !config ? 'Not set up' : `${rupees(config.esi.grossCeilingPaise)} limit used${st === 'review' ? ', to confirm' : ''}`)));
  }
  {
    let rows: CheckRow[];
    const on = settings.tds?.enabled === true;
    if (!on) rows = [mute(['Income tax', 'Typed by HR only', '—'], 'Engine off')];
    else rows = (['new', 'old'] as const).map((regime) => {
      const row = tds.find((r) => r.regime === regime);
      const cells = [`${regime === 'new' ? 'New' : 'Old'} regime slabs`, row ? 'Set up' : 'Not set up', `FY ${fy}`];
      return !row ? fix(cells, 'Not set up', `tds:${regime}`) : row.status === 'confirmed' ? ok(cells, 'Confirmed') : rev(cells, confirmNote(row.status), `tds:${regime}`);
    });
    checks.push(C('tds', 'statutory', 'Income tax', ['Rule', 'In this run', 'For', 'Result'], rows,
      (st) => (!on ? 'Tax only as typed' : st === 'fix' ? `Slabs for FY ${fy} not set up` : st === 'review' ? 'Slabs to confirm' : `FY ${fy} slabs confirmed`)));
  }
  {
    const states = new Map<string, number>();
    for (const s of slips) {
      const u = userOf.get(s.userId);
      const st = u ? workStateOf(u as never)?.toLowerCase() : undefined;
      states.set(st ?? '', (states.get(st ?? '') ?? 0) + 1);
    }
    // A company's own state rule wins over the national one, as in the payslip engine. A state that is set up
    // (its welfare fund, say) with no professional tax in it is a state without professional tax: nothing to ask.
    const own = new Map(ownStates.map((r) => [String(r.state).toLowerCase(), r]));
    const rows = [...states].map(([st, n]) => {
      if (!st) return rev(['No state recorded', String(n)], 'Professional tax cannot be worked out', 'pt:none');
      const cells = [st.replace(/\b\w/g, (c) => c.toUpperCase()), String(n)];
      const mine = own.get(st), national = config?.states.find((x) => x.state === st);
      const pt = mine?.pt ?? national?.pt;
      if (pt?.slabs?.length) return ok(cells, mine?.pt ? 'Company rule set up' : 'Rule set up');
      if (mine || national) return ok(cells, 'No professional tax in this state');
      return rev(cells, 'State not set up: professional tax unknown', `pt:${st}`);
    });
    checks.push(C('pt', 'statutory', 'Professional tax by state', ['State', 'People', 'Result'], rows,
      (st) => (st === 'review' ? `${plural(open(rows, 'review'), 'state')} to look at` : `${plural(rows.length, 'state')} set up`),
      { info: 'From Payroll › Statutory Components. A state set up there without professional tax pays none.' }));
  }
  // The statutory figures are fixed in one place, for every row of those checks.
  for (const c of checks) if (c.group === 'statutory') for (const r of c.rows) if (r.tone === 'review' || r.tone === 'fix') r.fix = 'statutory';
  return checks;
}
