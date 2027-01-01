/**
 * Which tabs a person's app shows on OTHER people's profiles (a report's, a colleague's). One's own
 * profile always has every tab; nothing here touches it.
 *
 * The app has every tab built in. The signed-in person carries `othersProfileTabs`:
 *   - `hidden`: tabs they see on nobody else's profile;
 *   - `teamOnly`: tabs they see only on the profiles of people below them in the reporting line, at
 *     any depth (an Org chart a manager can open for their team and for nobody else).
 * Both are data, decided the same way:
 *   - the company's `profileTabsHidden` / `profileTabsTeamOnly`, for everyone there;
 *   - one person's `users.profileTabs`: `hide` and `teamOnly` add to the company's lists, and `show`
 *     outranks all of it (the tab on every profile, whatever the company says);
 *   - that person's `profileTabs.people`: named colleagues with their own `hide` and `show`, which
 *     outrank everything above for those colleagues' profiles alone ("Org chart for these five, no
 *     Attendance for those two"). The app gets them as `people`, keyed by the colleague's user id.
 * Absent everywhere means every tab on every profile. Set with src/scripts/profile-tabs.ts; there is
 * no dashboard control. The app reads it from 1.4.9 (123); older apps show every tab.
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

/** What one person sees on the profiles of the colleagues in `userIds`, whatever their other lists say. */
export interface ProfileTabsForPeople {
  userIds: string[];
  hide?: ProfileTabKey[];
  show?: ProfileTabKey[];
}

export interface PersonProfileTabs {
  hide?: ProfileTabKey[];
  show?: ProfileTabKey[];
  teamOnly?: ProfileTabKey[];
  people?: ProfileTabsForPeople[];
}

export interface OthersProfileTabs {
  hidden: ProfileTabKey[];
  teamOnly: ProfileTabKey[];
  /** Per colleague (user id): tabs hidden on, and tabs kept on, that one profile. */
  people: Record<string, { hide: ProfileTabKey[]; show: ProfileTabKey[] }>;
}

const known = new Set<string>(PROFILE_TAB_KEYS);

/** The keys in a stored value that are real tab keys, once each, in the app's order. */
export function profileTabKeys(value: unknown): ProfileTabKey[] {
  if (!Array.isArray(value)) return [];
  const asked = new Set(value.filter((key): key is string => typeof key === 'string' && known.has(key)));
  return PROFILE_TAB_KEYS.filter((key) => asked.has(key));
}

/** The tabs this person sees on nobody else's profile, from rows the caller already holds. */
export function profileTabsHiddenFor(
  user: { profileTabs?: { hide?: unknown; show?: unknown } | null },
  company: { profileTabsHidden?: unknown } | null | undefined,
): ProfileTabKey[] {
  const hidden = new Set<ProfileTabKey>([...profileTabKeys(company?.profileTabsHidden), ...profileTabKeys(user.profileTabs?.hide)]);
  for (const key of profileTabKeys(user.profileTabs?.show)) hidden.delete(key);
  return PROFILE_TAB_KEYS.filter((key) => hidden.has(key));
}

/** The tabs this person sees on their team's profiles and nobody else's. */
export function profileTabsTeamOnlyFor(
  user: { profileTabs?: { show?: unknown; teamOnly?: unknown } | null },
  company: { profileTabsTeamOnly?: unknown } | null | undefined,
): ProfileTabKey[] {
  const teamOnly = new Set<ProfileTabKey>([...profileTabKeys(company?.profileTabsTeamOnly), ...profileTabKeys(user.profileTabs?.teamOnly)]);
  for (const key of profileTabKeys(user.profileTabs?.show)) teamOnly.delete(key);
  return PROFILE_TAB_KEYS.filter((key) => teamOnly.has(key));
}

/** The stored per-colleague rules, cleaned: real user ids, real keys, rules that say nothing dropped. */
export function profileTabsPeople(value: unknown): ProfileTabsForPeople[] {
  if (!Array.isArray(value)) return [];
  const rules: ProfileTabsForPeople[] = [];
  for (const rule of value) {
    if (!rule || typeof rule !== 'object') continue;
    const { userIds, hide, show } = rule as { userIds?: unknown; hide?: unknown; show?: unknown };
    const ids = Array.isArray(userIds) ? [...new Set(userIds.filter((id): id is string => typeof id === 'string' && id.length > 0))] : [];
    const clean = { userIds: ids, hide: profileTabKeys(hide), show: profileTabKeys(show) };
    if (ids.length && (clean.hide.length || clean.show.length)) rules.push(clean);
  }
  return rules;
}

/** What the signed-in person's app is told about other people's profiles. */
export function othersProfileTabsFor(
  user: { profileTabs?: { hide?: unknown; show?: unknown; teamOnly?: unknown; people?: unknown } | null },
  company: { profileTabsHidden?: unknown; profileTabsTeamOnly?: unknown } | null | undefined,
): OthersProfileTabs {
  const hidden = profileTabsHiddenFor(user, company);
  const people: OthersProfileTabs['people'] = {};
  // A later rule for the same colleague and tab outranks an earlier one.
  for (const rule of profileTabsPeople(user.profileTabs?.people)) {
    for (const id of rule.userIds) {
      const entry = (people[id] ??= { hide: [], show: [] });
      const hide = new Set<ProfileTabKey>(entry.hide);
      const show = new Set<ProfileTabKey>(entry.show);
      for (const key of rule.hide ?? []) (hide.add(key), show.delete(key));
      for (const key of rule.show ?? []) (show.add(key), hide.delete(key));
      entry.hide = PROFILE_TAB_KEYS.filter((key) => hide.has(key));
      entry.show = PROFILE_TAB_KEYS.filter((key) => show.has(key));
    }
  }
  // A tab hidden outright is not also "team only".
  return { hidden, teamOnly: profileTabsTeamOnlyFor(user, company).filter((key) => !hidden.includes(key)), people };
}
