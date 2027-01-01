/**
 * Which tabs a person's app shows on a profile (their own, a report's, a colleague's).
 *
 * The app has every tab built in and hides the ones the server names in the signed-in person's
 * `profileTabsHidden`. Two places decide that list, and both are data:
 *   - `companies.profileTabsHidden`: hidden for everyone at the company;
 *   - `users.profileTabs`: one person's own `hide` (added to the company's) and `show` (which outranks
 *     the company's list, so a tab can be hidden for the company and kept for a few people).
 * Absent everywhere means nothing is hidden. Set with src/scripts/profile-tabs.ts; there is no
 * dashboard control. An app from before 1.4.9 does not read the list and shows every tab.
 */

/** The tabs that can be hidden, by the app's own key (mobile-app ProfileTab). Settings, Onboarding and
 * Resignation are not here: signing out and the joining and leaving steps are never taken away. */
export const PROFILE_TAB_KEYS = [
  'workDetail',
  'request',
  'attendance',
  'orgChart',
  'grow',
  'rank',
  'posts',
  'counselor',
  'documentation',
  'help',
] as const;
export type ProfileTabKey = (typeof PROFILE_TAB_KEYS)[number];

export interface PersonProfileTabs {
  hide?: ProfileTabKey[];
  show?: ProfileTabKey[];
}

const known = new Set<string>(PROFILE_TAB_KEYS);

/** The keys in a stored value that are real tab keys, once each, in the app's order. */
export function profileTabKeys(value: unknown): ProfileTabKey[] {
  if (!Array.isArray(value)) return [];
  const asked = new Set(value.filter((key): key is string => typeof key === 'string' && known.has(key)));
  return PROFILE_TAB_KEYS.filter((key) => asked.has(key));
}

/** The profile tabs this person's app hides, from rows the caller already holds. */
export function profileTabsHiddenFor(
  user: { profileTabs?: { hide?: unknown; show?: unknown } | null },
  company: { profileTabsHidden?: unknown } | null | undefined,
): ProfileTabKey[] {
  const hidden = new Set<ProfileTabKey>([...profileTabKeys(company?.profileTabsHidden), ...profileTabKeys(user.profileTabs?.hide)]);
  for (const key of profileTabKeys(user.profileTabs?.show)) hidden.delete(key);
  return PROFILE_TAB_KEYS.filter((key) => hidden.has(key));
}
