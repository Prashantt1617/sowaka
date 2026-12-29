/**
 * Manpower costing: the current month's pay run draft, kept by itself.
 *
 * The cost report takes salary from the month's pay run. For the month under way nobody has
 * made that run yet, so where manpower costing is on, a draft is made for it and worked out
 * again every night (background-jobs.ts, 23:30 IST, once the day's punches are in): the report
 * shows the month so far without anyone pressing Create run.
 *
 * It is the same draft HR sees on Payroll Runs and works on later. What HR has typed on it is
 * kept (a refresh is Recalculate with nothing changed). Only a draft is touched: a run that was
 * submitted, approved, paid or rejected is left as it is, and so is every other month.
 */
import { companies, payrollRuns, users } from '../config/db';
import { logger } from '../utils/logger';
import { createRun, recomputeRun } from './payrollRun.service';

const IST_MS = 330 * 60_000;
/** The month it is in India at `at`, as 'YYYY-MM'. */
export const istMonth = (at: Date): string => new Date(at.getTime() + IST_MS).toISOString().slice(0, 7);

export type DraftOutcome = 'created' | 'refreshed' | 'left' | 'nobody' | 'failed';

/** Someone the run can be worked out as: an admin of the company who still works there. */
async function adminOf(org: string): Promise<string | null> {
  const admin = await users()
    .find({ org, dashboardAccess: true, dashboardAdmin: true, lifecycleStatus: { $nin: ['offboarded', 'terminated'] } } as never, { projection: { _id: 0, userId: 1 } })
    .sort({ hiddenFromDirectory: -1, createdAt: 1 })
    .limit(1)
    .next();
  return admin?.userId ?? null;
}

/** Makes the month's draft, or works an existing draft out again. Anything past draft is left alone. */
export async function refreshMonthDraft(org: string, period: string): Promise<DraftOutcome> {
  const admin = await adminOf(org);
  if (!admin) return 'nobody';
  const run = await payrollRuns().findOne({ org, period }, { projection: { status: 1 } });
  if (run && run.status !== 'draft') return 'left';
  if (run) {
    await recomputeRun(admin, run._id.toHexString(), { reason: 'Daily refresh' });
    return 'refreshed';
  }
  const made = await createRun(admin, { period });
  // Nobody pressed Create run: the run says so.
  await payrollRuns().updateOne({ org, period, status: 'draft' }, { $set: { createdAutomatically: true } });
  logger.info('Manpower costing: month draft made', { org, period, payslips: made.payslipCount });
  return 'created';
}

/** Every company with manpower costing on: this month's draft, made or refreshed. One company failing stops no other. */
export async function runManpowerCostDrafts(at: Date = new Date()): Promise<Record<string, DraftOutcome>> {
  const period = istMonth(at);
  const on = await companies().find({ 'features.manpowerCosting': true }, { projection: { _id: 0, id: 1 } }).toArray();
  const out: Record<string, DraftOutcome> = {};
  for (const { id: org } of on) {
    try {
      out[org] = await refreshMonthDraft(org, period);
    } catch (error) {
      // No salaries yet, a statutory row missing for the year…: payroll is not set up, so there is no draft to make.
      out[org] = 'failed';
      logger.warn('Manpower costing: month draft not made', { org, period, error: (error as Error).message });
    }
  }
  return out;
}
