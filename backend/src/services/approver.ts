/**
 * Who a request goes to (30 Nov 2026, HR: "if a request requires manager approval, the fallback is HR"): the
 * employee's reporting manager while they are still with the company; nobody (HR decides, from the dashboard,
 * which lists every request in the company) when there is no manager or the manager has left. Leave, overtime,
 * attendance corrections, out-of-location punches and reimbursement claims all go through this, so a person
 * without a manager can still apply from the app.
 */
import { users } from '../config/db';
import { User } from '../models/user.model';

const GONE = ['offboarded', 'terminated'];

/** The employee's manager's userId if that manager is still here; otherwise undefined (HR decides). */
export async function activeManagerId(employee: Pick<User, 'managerUserId'>): Promise<string | undefined> {
  if (!employee.managerUserId) return undefined;
  const manager = await users().findOne({ userId: employee.managerUserId }, { projection: { _id: 0, lifecycleStatus: 1 } });
  return manager && !GONE.includes(String(manager.lifecycleStatus ?? '')) ? employee.managerUserId : undefined;
}
