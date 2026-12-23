/**
 * Demo reset (companies.features.demoReset, 23 Dec 2026): puts a payroll demo company back to how
 * payroll-trial-company.ts made it, so the same demo can be given again. Kept: the company, its setup
 * (shift template, paid days template, TDS settings, Suwi settings) and the dashboard admins with their
 * sign-ins. Removed: everyone else and every record of the company (people, salaries, templates, runs,
 * payslips, claims, imports, Suwi cards and history…).
 *
 * Only for a company that is a payroll trial, accepts 123456 (a demo, not a client) and has the switch on.
 */
import { companies, getDb, users } from '../config/db';
import { logger } from '../utils/logger';
import { PayrollRunError as DemoResetError } from './payrollRun.service';

/** The company's setup, made when the company was: kept whole. */
const SETUP = new Set(['companies', 'shift_templates', 'paid_days_templates', 'statutory_settings', 'suwi_settings']);
/** Sign-ins: only the removed people's go. */
const SIGN_IN = new Set(['users', 'auth_sessions', 'otp_challenges', 'device_tokens']);

async function demoOrgOf(adminUserId: string) {
  const admin = await users().findOne({ userId: adminUserId }, { projection: { _id: 0, org: 1, dashboardAdmin: 1 } });
  if (!admin?.org) throw new DemoResetError(404, 'User not found');
  if (admin.dashboardAdmin !== true) throw new DemoResetError(403, 'Only a dashboard admin can reset the demo');
  const company = await companies().findOne({ id: admin.org }, { projection: { _id: 0, id: 1, features: 1, trial: 1, fixedSignInCode: 1 } });
  if (company?.features?.demoReset !== true || company.trial?.kind !== 'payroll' || company.fixedSignInCode !== true) {
    throw new DemoResetError(403, 'Demo reset is not switched on for this company');
  }
  return company.id;
}

/** What a reset would remove, for the confirm dialog. */
export async function demoResetPreview(adminUserId: string) {
  const org = await demoOrgOf(adminUserId);
  const [people, runs] = await Promise.all([
    users().countDocuments({ org, dashboardAdmin: { $ne: true } }),
    getDb().collection('payroll_runs').countDocuments({ org }),
  ]);
  return { people, runs };
}

export async function resetDemo(adminUserId: string) {
  const org = await demoOrgOf(adminUserId);
  const db = getDb();
  const gone = (await users().find({ org, dashboardAdmin: { $ne: true } }, { projection: { _id: 0, userId: 1 } }).toArray()).map((u) => u.userId);
  const removed: Record<string, number> = {};
  const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !n.startsWith('system.'));
  for (const name of names) {
    if (SETUP.has(name)) continue;
    const col = db.collection(name);
    const filter = SIGN_IN.has(name)
      ? { userId: { $in: gone } }
      : { $or: [{ org }, ...(gone.length ? [{ userId: { $in: gone } }] : [])] };
    if (SIGN_IN.has(name) && !gone.length) continue;
    // Never another company's rows: a row with a userId of ours but someone else's org stays.
    const { deletedCount } = await col.deleteMany({ $and: [filter, { $or: [{ org }, { org: { $exists: false } }] }] });
    if (deletedCount) removed[name] = deletedCount;
  }
  await db.collection('shift_templates').updateMany({ org }, { $set: { assignedUserIds: [], updatedAt: new Date() } });
  logger.info('Demo reset', { org, by: adminUserId, people: gone.length, removed });
  return { people: gone.length, removed };
}
