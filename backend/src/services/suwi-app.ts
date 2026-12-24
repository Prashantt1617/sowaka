/**
 * Suwi in the app: who gets the floating orb and its chat (mobile-app/lib/features/suwi).
 *
 * Two switches, either is enough: the company's `features.suwiApp` (everyone there who has Suwi on the
 * dashboard) or the person's own `users.suwiApp` (that person alone). Neither gives anyone more than the
 * dashboard already does: the app asks the same /suwi routes with the same sign-in, so someone without
 * dashboard access has no Suwi in the app either.
 */
import { companies } from '../config/db';

type Switches = { features?: { suwiApp?: boolean } } | null | undefined;

/** Whether this person's app shows Suwi, from rows the caller already holds. */
export function suwiAppFor(user: { suwiApp?: boolean }, company: Switches, dashboardAccess: boolean): boolean {
  return dashboardAccess && (company?.features?.suwiApp === true || user.suwiApp === true);
}

/** The same answer for a request that has only the user (the /suwi routes: dashboard access is already checked there). */
export async function suwiAppOn(user: { org?: string; suwiApp?: boolean }): Promise<boolean> {
  if (user.suwiApp === true) return true;
  if (!user.org) return false;
  const company = await companies().findOne({ id: user.org }, { projection: { _id: 0, 'features.suwiApp': 1 } });
  return company?.features?.suwiApp === true;
}
