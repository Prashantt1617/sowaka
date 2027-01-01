/**
 * HR changes a decision that was already made (1 Jan 2027, behind features.hrChangesDecisions; a company's HR:
 * "HR should be able to override all the decisions on the dashboard").
 *
 * Without the switch a decided leave, attendance correction, out-of-location punch or overtime request stays as
 * decided ("already been decided"). With it, someone on the dashboard who sees the whole company (HR, not a
 * manager on a team-only dashboard) may turn an approved one into declined or a declined one into approved, with
 * a note saying why. Each service undoes what the first decision did and does what the new one does; the earlier
 * decision is kept on the record (`decisionChanges`). Nobody changes a decision on their own request.
 */
import { companies, users } from '../config/db';
import { scopedUserIds } from './manager-scope';

/** One change of a decision: what it was, who had decided it, and why HR changed it. */
export interface DecisionChange {
  from: 'approved' | 'declined';
  to: 'approved' | 'declined';
  byUserId: string;
  at: Date;
  note: string;
  previous: { decidedByUserId?: string; decidedByRole?: 'manager' | 'admin'; decidedAt?: Date; note?: string };
}

/** Whether this dashboard person may change decisions already made in their company. */
export async function mayChangeDecisions(adminUserId: string): Promise<boolean> {
  const admin = await users().findOne({ userId: adminUserId }, { projection: { _id: 0, org: 1, dashboardAccess: 1 } });
  if (!admin?.org || admin.dashboardAccess !== true) return false;
  const company = await companies().findOne({ id: admin.org }, { projection: { _id: 0, 'features.hrChangesDecisions': 1 } });
  if (company?.features?.hrChangesDecisions !== true) return false;
  return (await scopedUserIds(adminUserId)) === null;
}

/**
 * What a change needs before anything is written, or the reason it is refused. `status` is the request's now,
 * `decision` what HR picked, `note` the reason typed.
 */
export async function changeRefusal(adminUserId: string, status: string, decision: string, note: string | undefined): Promise<string | null> {
  if (status !== 'approved' && status !== 'declined') return 'already been decided';
  if (!(await mayChangeDecisions(adminUserId))) return 'already been decided';
  if (status === decision) return `is already ${decision}`;
  if (!note?.trim()) return 'needs a note saying why the decision is changed';
  return null;
}

export function changeOf(from: string, to: string, adminUserId: string, at: Date, note: string, previous: DecisionChange['previous']): DecisionChange {
  return { from: from as DecisionChange['from'], to: to as DecisionChange['to'], byUserId: adminUserId, at, note: note.trim(), previous };
}
