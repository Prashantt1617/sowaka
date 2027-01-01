/**
 * Scratch-database check of the profile tabs a person's app hides (1 Jan 2027): the company's list, the
 * person's own `hide` and `show`, and that the signed-in user carries the answer.
 * Drops and recreates its own database and refuses any other. Run with
 * MONGODB_URI=<a local mongod> npm run profile-tabs:check
 */
import { companies, connectDb, getDb, users } from '../config/db';
import { getCurrentAuthUser } from '../services/auth.service';
import { profileTabKeys, profileTabsHiddenFor } from '../services/profile-tabs';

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
  ] as never);
  const hiddenOf = async (id: string) => (await getCurrentAuthUser(id)).profileTabsHidden;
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
