/**
 * What stops a payroll run from being submitted (or an approved one marked paid), worked out
 * once and read by everyone who says so: Suwi's run steps (suwi/tools/payroll-run-steps.ts,
 * which word them as sentences) and the WhatsApp message to HR (payrollWhatsapp.service.ts,
 * which counts them).
 */
import { ObjectId } from 'mongodb';
import { employeePaymentDetails, reimbursementClaims, salaryStructures, users } from '../config/db';
import type { PayrollRun, Payslip } from '../models/payrollRun.model';
import type { PaySchedule } from '../models/company.model';
import { statutorySettingsFor } from './statutorySettings.service';
import { tdsConfigsFor } from './tds.service';

type Run = PayrollRun & { _id: ObjectId };
type Slip = Payslip & { _id?: ObjectId };

const GONE = new Set(['offboarded', 'terminated']);
const daysInMonth = (p: string) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)), 0)).getUTCDate();
const lastDayOf = (p: string) => `${p}-${String(daysInMonth(p)).padStart(2, '0')}`;
const nextMonth = (p: string) => {
  const d = new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)), 1));
  return d.toISOString().slice(0, 7);
};

/** The financial year a month belongs to, as "2026-27". */
export const fyOfPeriod = (p: string) => {
  const [y, m] = p.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
};

/**
 * The day a month's pay goes out under the company's pay schedule, as YYYY-MM-DD: the last day
 * of that month, or the set day of the month after. Null when the company has no pay schedule.
 */
export function payDateOf(schedule: Pick<PaySchedule, 'payDay'> | null | undefined, period: string): string | null {
  if (!schedule || schedule.payDay === undefined || schedule.payDay === null) return null;
  if (schedule.payDay === 'last_day') return lastDayOf(period);
  const day = Number(schedule.payDay);
  if (!Number.isInteger(day) || day < 1 || day > 28) return null;
  return `${nextMonth(period)}-${String(day).padStart(2, '0')}`;
}

export interface RunBlockers {
  /** The run's pay period has days still to come, so attendance and loss of pay can change. */
  periodOpen?: { from: string; to: string };
  /** People with an active salary, due on this run, and no payslip on it. */
  noPayslip: string[];
  /** Claims on the run paid or changed since it was calculated. */
  staleClaims: number;
  /** People being paid with no bank account. */
  noBank: string[];
  /** People being paid with no PAN. */
  noPan: string[];
  /** People with PF deducted and no UAN. */
  noUan: string[];
  /** The financial year whose income tax rates are missing while income tax is on. */
  noTaxRatesFy?: string;
}

/** How many things HR has to fix, leaving out a pay period still running (nobody can fix that). */
export function fixableCount(b: RunBlockers): number {
  return b.noPayslip.length + b.staleClaims + b.noBank.length + b.noPan.length + b.noUan.length + (b.noTaxRatesFy ? 1 : 0);
}

/** The run's blockers, as `today` (YYYY-MM-DD, IST) sees them. */
export async function blockersOfRun(org: string, today: string, run: Run, slips: Slip[]): Promise<RunBlockers> {
  const out: RunBlockers = { noPayslip: [], staleClaims: 0, noBank: [], noPan: [], noUan: [] };
  const from = run.periodFrom ?? `${run.period}-01`;
  const to = run.periodTo ?? lastDayOf(run.period);
  if (run.status === 'draft' || run.status === 'pending_approval') {
    if (today <= to) out.periodOpen = { from, to };
    const onRun = new Set(slips.map((s) => s.userId));
    const live = await salaryStructures().find({ org, status: 'active' }, { projection: { _id: 0, userId: 1 } }).toArray();
    const missing = live.filter((s) => !onRun.has(s.userId));
    if (missing.length) {
      const people = await users().find({ org, userId: { $in: missing.map((s) => s.userId) } }, { projection: { _id: 0, userId: 1, name: 1, joiningDate: 1, endDate: 1, lifecycleStatus: 1 } }).toArray();
      out.noPayslip = people
        .filter((u) => !GONE.has(u.lifecycleStatus ?? '') && (!u.joiningDate || new Date(u.joiningDate).toISOString().slice(0, 10) <= to) && (!u.endDate || new Date(u.endDate).toISOString().slice(0, 10) >= from))
        .map((u) => u.name);
    }
  }
  const claimIds = slips.flatMap((s) => s.inputs?.reimbursementClaimIds ?? []).filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
  if (claimIds.length) out.staleClaims = await reimbursementClaims().countDocuments({ _id: { $in: claimIds }, status: { $ne: 'approved' } });
  const paying = slips.filter((s) => !s.held && s.netPayablePaise > 0);
  const details = await employeePaymentDetails().find({ org, userId: { $in: paying.map((s) => s.userId) } } as never).toArray() as unknown as { userId: string; accountNumber?: string; pan?: string; uan?: string }[];
  const byUser = new Map(details.map((d) => [d.userId, d]));
  out.noBank = paying.filter((s) => !byUser.get(s.userId)?.accountNumber).map((s) => s.employeeName);
  out.noPan = paying.filter((s) => !byUser.get(s.userId)?.pan).map((s) => s.employeeName);
  const settings = await statutorySettingsFor(org);
  if (settings.epf.enabled) {
    const uanOf = new Map((await salaryStructures().find({ org, userId: { $in: slips.map((s) => s.userId) } }, { projection: { _id: 0, userId: 1, statutory: 1 } }).toArray()).map((s) => [s.userId, s.statutory?.uan]));
    out.noUan = slips.filter((s) => s.deductions.some((d) => d.key === 'epf' && d.amountPaise > 0) && !uanOf.get(s.userId) && !byUser.get(s.userId)?.uan).map((s) => s.employeeName);
  }
  if (settings.tds?.enabled && (await tdsConfigsFor(fyOfPeriod(run.period))).size === 0) out.noTaxRatesFy = fyOfPeriod(run.period);
  return out;
}
