/**
 * Scratch-database check of what a person sees on other people's profiles in the app (1 Jan 2027): the
 * company's lists, the person's own `hide`, `teamOnly` and `show`, and that the signed-in user carries
 * the answer.
 * Drops and recreates its own database and refuses any other. Run with
 * MONGODB_URI=<a local mongod> npm run profile-tabs:check
 */
import { companies, connectDb, getDb, users } from '../config/db';
import { getCurrentAuthUser } from '../services/auth.service';
import { othersProfileTabsFor, profileTabKeys, profileTabsHiddenFor, profileTabsTeamOnlyFor } from '../services/profile-tabs';

let failed = 0;
function check(name: string, ok: boolean, got?: unknown) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `  → ${JSON.stringify(got)}`}`);
  if (!ok) failed += 1;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

(async () => {
  // --- the rule on its own
  const hides = { profileTabsHidden: ['orgChart', 'rank'] };
  check('nothing set anywhere: nothing hidden', same(profileTabsHiddenFor({}, null), []) && same(profileTabsHiddenFor({}, {}), []));
  check("the company's list", same(profileTabsHiddenFor({}, hides), ['orgChart', 'rank']));
  check("a person's show outranks the company", same(profileTabsHiddenFor({ profileTabs: { show: ['orgChart'] } }, hides), ['rank']));
  check("a person's hide adds to it, in the app's order", same(profileTabsHiddenFor({ profileTabs: { hide: ['attendance'] } }, hides), ['attendance', 'orgChart', 'rank']));
  check('show outranks their own hide too', same(profileTabsHiddenFor({ profileTabs: { hide: ['rank'], show: ['rank'] } }, {}), []));
  check('Settings, Onboarding and Resignation cannot be hidden', same(profileTabKeys(['settings', 'onboarding', 'resignation', 'help']), ['help']));
  check('junk is ignored', same(profileTabsHiddenFor({ profileTabs: { hide: 'rank' as never } }, { profileTabsHidden: [1, null, 'nope', 'rank', 'rank'] }), ['rank']));

  // --- tabs seen only on one's team's profiles
  check('team only: nothing set', same(profileTabsTeamOnlyFor({}, null), []));
  check("team only: the company's list", same(profileTabsTeamOnlyFor({}, { profileTabsTeamOnly: ['orgChart'] }), ['orgChart']));
  check("team only: one person's own, in the app's order", same(profileTabsTeamOnlyFor({ profileTabs: { teamOnly: ['orgChart', 'attendance'] } }, {}), ['attendance', 'orgChart']));
  check('team only: show gives the tab back on every profile', same(profileTabsTeamOnlyFor({ profileTabs: { show: ['orgChart'] } }, { profileTabsTeamOnly: ['orgChart'] }), []));
  check('hidden outright is not also team only', same(othersProfileTabsFor({ profileTabs: { hide: ['orgChart'], teamOnly: ['orgChart', 'rank'] } }, {}), { hidden: ['orgChart'], teamOnly: ['rank'], people: {} }));

  // --- named colleagues
  const named = othersProfileTabsFor(
    { profileTabs: { hide: ['orgChart'], people: [{ userIds: ['x', 'y'], show: ['orgChart'] }, { userIds: ['y'], hide: ['attendance', 'orgChart'] }, { userIds: [], hide: ['rank'] }, { userIds: ['z'] }] } },
    {},
  );
  check('a tab kept for named colleagues, hidden for the rest', same(named.hidden, ['orgChart']) && same(named.people.x, { hide: [], show: ['orgChart'] }), named);
  check('a later rule for the same colleague outranks an earlier one', same(named.people.y, { hide: ['attendance', 'orgChart'], show: [] }), named.people.y);
  check('a rule with nobody, or with nothing to say, is dropped', Object.keys(named.people).length === 2, named.people);
  check('no rules: an empty map', same(othersProfileTabsFor({}, {}).people, {}));

  // --- as the app reads it
  await connectDb();
  const db = getDb();
  if (db.databaseName !== 'profile_tabs_scratch') throw new Error(`refusing to run against ${db.databaseName}`);
  await db.dropDatabase();
  await connectDb();
  await companies().insertMany([
    { id: 'sowaka', name: 'Sowaka Test', profileTabsHidden: ['orgChart'] },
    { id: 'quiet', name: 'Quiet Co' },
  ] as never);
  await users().insertMany([
    { userId: 'a', name: 'Employee A', email: 'a@sowaka.test', org: 'sowaka' },
    { userId: 'b', name: 'Employee B', email: 'b@sowaka.test', org: 'sowaka', managerUserId: 'a', profileTabs: { show: ['orgChart'] } },
    { userId: 'c', name: 'Employee C', email: 'c@quiet.test', org: 'quiet' },
    { userId: 'd', name: 'Employee D', email: 'd@quiet.test', org: 'quiet', profileTabs: { hide: ['rank', 'posts'] } },
    { userId: 'e', name: 'Employee E', email: 'e@quiet.test', org: 'quiet', profileTabs: { teamOnly: ['orgChart'] } },
  ] as never);
  const hiddenOf = async (id: string) => (await getCurrentAuthUser(id)).othersProfileTabs?.hidden;
  const e = (await getCurrentAuthUser('e')).othersProfileTabs;
  check('a manager with Org chart for the team only', same(e, { hidden: [], teamOnly: ['orgChart'], people: {} }), e);
  check('everyone else: empty lists, not missing ones', same((await getCurrentAuthUser('c')).othersProfileTabs, { hidden: [], teamOnly: [], people: {} }));
  check('the old field is no longer sent (build 122 read it for the own profile too)', !('profileTabsHidden' in (await getCurrentAuthUser('a'))));
  check('someone at a company that hides Org chart', same(await hiddenOf('a'), ['orgChart']), await hiddenOf('a'));
  check('the one person there who keeps it', same(await hiddenOf('b'), []), await hiddenOf('b'));
  check('someone at a company with no list: an empty list, not a missing one', same(await hiddenOf('c'), []), await hiddenOf('c'));
  check("one person's own hidden tabs", same(await hiddenOf('d'), ['rank', 'posts']), await hiddenOf('d'));
  await companies().updateOne({ id: 'sowaka' }, { $unset: { profileTabsHidden: '' } });
  check('the company list removed: shown again on the next read', same(await hiddenOf('a'), []), await hiddenOf('a'));

  await db.dropDatabase();
  console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
