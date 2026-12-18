/**
 * Companies whose every account may sign in with the fixed code 123456,
 * beside the code that is emailed (`companies.fixedSignInCode: true`).
 *
 * For a company we set up ourselves for a trial (a Secret Santa company),
 * where people must get in even when the mailed code is slow or lost, and
 * whose people are added later by its own HR, so their addresses cannot be
 * listed in OTP_TEST_EMAILS ahead of time. It opens those accounts to anyone
 * who knows a colleague's email: the owner's decision, for those companies
 * only, and every such sign-in is logged. Read at most once a minute.
 */
import { companies, users } from '../config/db';
import { logger } from '../utils/logger';

const REFRESH_MS = 60_000;
let orgs = new Set<string>();
let readAt = 0;

async function refresh(): Promise<void> {
  if (Date.now() - readAt < REFRESH_MS) return;
  try {
    const rows = await companies().find({ fixedSignInCode: true }, { projection: { _id: 0, id: 1 } }).toArray();
    orgs = new Set(rows.map((row) => row.id));
    readAt = Date.now();
  } catch (error) {
    logger.warn('The companies that take the fixed sign-in code could not be read; keeping the last list', { error: String(error) });
  }
}

/** For the checks: read again on the next ask. */
export function forgetFixedCodeOrgs(): void {
  readAt = 0;
}

/** Whether the account with this email belongs to a company that takes the fixed code. */
export async function companyTakesFixedCode(email: string): Promise<boolean> {
  await refresh();
  if (orgs.size === 0) return false;
  const user = await users().findOne({ email }, { projection: { _id: 0, org: 1 } });
  return !!user?.org && orgs.has(user.org);
}
