import type { User } from '../models/user.model';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * How many days back a correction may reach for this person today: their shift's
 * window, or their temporary grant's (User.correctionGrant) while it runs and reaches
 * further. `today` is 'YYYY-MM-DD', the same day the caller measures against.
 */
export function correctionWindowDays(
  shiftDays: number,
  grant: User['correctionGrant'] | null | undefined,
  today: string,
): number {
  if (!grant || !DATE.test(grant.backTo ?? '') || !DATE.test(grant.until ?? '')) return shiftDays;
  if (today > grant.until || grant.backTo > today) return shiftDays;
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${grant.backTo}T00:00:00Z`)) / 86_400_000);
  return Math.max(shiftDays, days);
}
