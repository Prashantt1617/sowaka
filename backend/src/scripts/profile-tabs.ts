/**
 * Which tabs people see on OTHER people's profiles in the app (services/profile-tabs.ts); one's own
 * profile always has every tab. `--hide`: on nobody else's profile. `--team-only`: only on the profiles
 * of one's team (everyone below). `--show` (a person only): on every profile, whatever the company's
 * lists say. A company's lists apply to everyone there; a person's add to them. No dashboard control.
 *
 * Dry run by default: prints what is stored and what it would store. Only `--apply` writes, and the
 * database may be the shared production one. Hiding a tab for a company is a product decision: ask first.
 *
 *   npm run profile-tabs -- --list                                            # every company and person with a list
 *   npm run profile-tabs -- --org sowaka --hide orgChart,rank                 # the whole company (dry run)
 *   npm run profile-tabs -- --org sowaka --hide none --apply                  # nothing hidden again
 *   npm run profile-tabs -- --org sowaka --employee SW001 --show orgChart --apply      # one person keeps it
 *   npm run profile-tabs -- --org sowaka --reports-of SW001 --show orgChart --apply    # each direct report keeps it
 *   npm run profile-tabs -- --email someone@sowaka.test --hide rank --apply
 *   npm run profile-tabs -- --email someone@sowaka.test --team-only orgChart --apply   # only on their team's profiles
 *   npm run profile-tabs -- --org sowaka --team-only orgChart --apply                  # the same for everyone there
 *   npm run profile-tabs -- --org sowaka --employee SW001 --for SW002,SW003 --show orgChart --hide attendance --apply
 *                                                            # SW001, on SW002's and SW003's profiles only
 *   npm run profile-tabs -- --org sowaka --employee SW001 --for SW002 --clear --apply   # drop the rule for SW002
 *   npm run profile-tabs -- --org sowaka --employee SW001 --show-rules                  # everything stored for SW001
 *   npm run profile-tabs -- --org sowaka --employee SW001 --clear --apply              # back to the company's list
 *
 * `--hide`, `--show` and `--team-only` each replace the stored list (`none` empties it). Tab keys: see PROFILE_TAB_KEYS.
 * `npm run profile-tabs` runs the compiled dist/scripts/profile-tabs.js; from source:
 * npx tsx src/scripts/profile-tabs.ts …  A person's app picks the change up the next time it opens.
 */
import { closeDb, companies, connectDb, users } from '../config/db';
import { env } from '../config/env';
import { PROFILE_TAB_KEYS, othersProfileTabsFor, profileTabKeys, profileTabsPeople } from '../services/profile-tabs';

const args = process.argv.slice(2);
const FLAGS = ['list', 'apply', 'clear', 'show-rules'];
const VALUES = ['org', 'email', 'employee', 'reports-of', 'hide', 'show', 'team-only', 'for'];
const has = (name: string) => args.includes(`--${name}`);
const valueOf = (name: string) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : undefined;
};

function usage(message?: string): never {
  if (message) console.error(message);
  console.error('Usage: profile-tabs --list | --org <id> [--employee <code> | --reports-of <code>] | --email <sign-in email>, with --hide / --show / --team-only <keys|none>, or --clear; add --apply to write');
  console.error(`Tab keys: ${PROFILE_TAB_KEYS.join(', ')}`);
  process.exit(1);
}

/** `a,b` → the keys; `none` → []; not given → undefined. */
function keysOf(name: string): string[] | undefined {
  const raw = valueOf(name);
  if (raw === undefined) return undefined;
  if (raw.startsWith('--') || raw === '') usage(`A value is missing after --${name}.`);
  if (raw === 'none') return [];
  const asked = raw.split(',').map((key) => key.trim()).filter(Boolean);
  const unknown = asked.filter((key) => !(PROFILE_TAB_KEYS as readonly string[]).includes(key));
  if (unknown.length) usage(`Not a profile tab: ${unknown.join(', ')}.`);
  return profileTabKeys(asked);
}

const shown = (keys: unknown) => {
  const list = profileTabKeys(keys);
  return list.length ? list.join(', ') : 'none';
};

async function main() {
  for (let i = 0; i < args.length; i += 1) {
    const name = args[i].replace(/^--/, '');
    if (args[i].startsWith('--') && VALUES.includes(name)) i += 1;
    else if (!args[i].startsWith('--') || !FLAGS.includes(name)) usage(`Unknown argument "${args[i]}".`);
  }
  const org = valueOf('org');
  const email = valueOf('email')?.toLowerCase();
  const employee = valueOf('employee');
  const reportsOf = valueOf('reports-of');
  const hide = keysOf('hide');
  const show = keysOf('show');
  const teamOnly = keysOf('team-only');
  const forCodes = valueOf('for')?.split(',').map((code) => code.trim()).filter(Boolean);
  const apply = has('apply');

  await connectDb();
  console.log(`database: ${env.mongoDbName}`);

  if (has('list')) {
    const rows = await companies()
      .find(
        { ...(org ? { id: org } : {}), $or: [{ 'profileTabsHidden.0': { $exists: true } }, { 'profileTabsTeamOnly.0': { $exists: true } }] } as never,
        { projection: { _id: 0, id: 1, name: 1, profileTabsHidden: 1, profileTabsTeamOnly: 1 } },
      )
      .sort({ id: 1 })
      .toArray();
    console.log(`companies with a list: ${rows.length}`);
    for (const row of rows) console.log(`  ${row.id.padEnd(16)} hidden ${shown(row.profileTabsHidden)}; team only ${shown(row.profileTabsTeamOnly)}`);
    const people = await users()
      .find({ ...(org ? { org } : {}), profileTabs: { $exists: true } } as never, { projection: { _id: 0, org: 1, employeeId: 1, profileTabs: 1 } })
      .sort({ org: 1, employeeId: 1 })
      .toArray();
    console.log(`people with their own list: ${people.length}`);
    for (const p of people) console.log(`  ${(p.org ?? '').padEnd(16)} ${(p.employeeId ?? '').padEnd(14)} hide ${shown(p.profileTabs?.hide)}; show ${shown(p.profileTabs?.show)}; team only ${shown(p.profileTabs?.teamOnly)}`);
    return;
  }

  if (!org && !email) usage('Name a company (--org) or a person (--email).');
  if ([email, employee, reportsOf].filter(Boolean).length > 1) usage('Name one: --email, --employee or --reports-of.');
  if ((employee || reportsOf) && !org) usage('--employee and --reports-of need --org.');
  const forPeople = Boolean(email || employee || reportsOf);
  const none = hide === undefined && show === undefined && teamOnly === undefined;
  if (forCodes && (!forPeople || reportsOf || teamOnly !== undefined)) usage('--for goes with one person (--employee or --email) and --hide / --show, or --clear.');
  if (has('show-rules') && !forPeople) usage('--show-rules needs a person.');
  if (has('show-rules') ? false : has('clear') ? !none || !forPeople : none) {
    usage(forPeople ? 'Say --hide, --show and/or --team-only, or --clear.' : 'Say --hide <keys|none> and/or --team-only <keys|none>.');
  }

  if (!forPeople) {
    if (show !== undefined) usage('A company has no show list: use --hide and --team-only.');
    const company = await companies().findOne({ id: org }, { projection: { _id: 0, id: 1, name: 1, profileTabsHidden: 1, profileTabsTeamOnly: 1 } });
    if (!company) usage(`No company "${org}".`);
    console.log(`company: ${company.id} (${company.name ?? ''})`);
    console.log(`now: hidden ${shown(company.profileTabsHidden)}; team only ${shown(company.profileTabsTeamOnly)}`);
    const nextHide = hide ?? profileTabKeys(company.profileTabsHidden);
    const nextTeam = teamOnly ?? profileTabKeys(company.profileTabsTeamOnly);
    console.log(`${apply ? 'set to' : 'would be'}: hidden ${shown(nextHide)}; team only ${shown(nextTeam)}`);
    if (!apply) return console.log('dry run: nothing written. Add --apply to write it.');
    const set: Record<string, unknown> = {};
    const unset: Record<string, ''> = {};
    if (nextHide.length) set.profileTabsHidden = nextHide;
    else unset.profileTabsHidden = '';
    if (nextTeam.length) set.profileTabsTeamOnly = nextTeam;
    else unset.profileTabsTeamOnly = '';
    await companies().updateOne({ id: org }, { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) } as never);
    return console.log('written');
  }

  let filter: Record<string, unknown>;
  if (email) filter = { email, ...(org ? { org } : {}) };
  else if (employee) filter = { org, employeeId: employee };
  else {
    const manager = await users().findOne({ org, employeeId: reportsOf } as never, { projection: { _id: 0, userId: 1 } });
    if (!manager) usage(`No one at "${org}" has the employee code "${reportsOf}".`);
    filter = { org, managerUserId: manager.userId };
  }
  const people = await users()
    .find(filter as never, { projection: { _id: 0, userId: 1, org: 1, employeeId: 1, profileTabs: 1 } })
    .sort({ employeeId: 1 })
    .toArray();
  if (!people.length) usage('No one matches.');
  const orgs = [...new Set(people.map((p) => p.org))];
  const hiddenByCompany = new Map<string | undefined, unknown>();
  for (const id of orgs) hiddenByCompany.set(id, id ? await companies().findOne({ id }, { projection: { _id: 0, profileTabsHidden: 1, profileTabsTeamOnly: 1 } }) : undefined);

  // The colleagues a per-profile rule is about, by employee code or sign-in email, in the same company.
  let forIds: string[] | undefined;
  if (forCodes) {
    if (people.length !== 1) usage('--for needs exactly one person.');
    const rows = await users()
      .find({ org: people[0].org, $or: [{ employeeId: { $in: forCodes } }, { email: { $in: forCodes.map((code) => code.toLowerCase()) } }] } as never, { projection: { _id: 0, userId: 1, employeeId: 1, email: 1 } })
      .toArray();
    const missing = forCodes.filter((code) => !rows.some((row) => row.employeeId === code || row.email === code.toLowerCase()));
    if (missing.length) usage(`No one at "${people[0].org}" is ${missing.join(', ')}.`);
    forIds = rows.map((row) => row.userId).filter((id) => id !== people[0].userId);
    if (!forIds.length) usage('A rule is about other people: their own profile always has every tab.');
  }
  const codes = new Map<string, string>();
  const ruleIds = [...new Set(people.flatMap((p) => profileTabsPeople(p.profileTabs?.people).flatMap((rule) => rule.userIds)).concat(forIds ?? []))];
  if (ruleIds.length) {
    for (const row of await users().find({ userId: { $in: ruleIds } } as never, { projection: { _id: 0, userId: 1, employeeId: 1 } }).toArray()) codes.set(row.userId, row.employeeId ?? row.userId);
  }
  const perPerson = (rules: unknown) => {
    const tabs = othersProfileTabsFor({ profileTabs: { people: rules } }, null).people;
    const lines = Object.entries(tabs).map(([id, rule]) => `${codes.get(id) ?? id}: hide ${shown(rule.hide)}, show ${shown(rule.show)}`);
    return lines.length ? lines.join(' | ') : 'none';
  };

  console.log(`people: ${people.length}`);
  for (const person of people) {
    if (has('show-rules')) {
      const tabs = othersProfileTabsFor(person, hiddenByCompany.get(person.org) as never);
      console.log(`  ${person.employeeId ?? person.userId}: on others' profiles hidden ${shown(tabs.hidden)}; team only ${shown(tabs.teamOnly)}; stored show ${shown(person.profileTabs?.show)}`);
      console.log(`    for named people: ${perPerson(person.profileTabs?.people)}`);
      continue;
    }
    if (forIds) {
      // One rule for these colleagues replaces what was stored for them; the rest is kept.
      const kept = profileTabsPeople(person.profileTabs?.people)
        .map((rule) => ({ ...rule, userIds: rule.userIds.filter((id) => !forIds!.includes(id)) }))
        .filter((rule) => rule.userIds.length);
      const added = has('clear') ? [] : profileTabsPeople([{ userIds: forIds, hide: hide ?? [], show: show ?? [] }]);
      if (!has('clear') && !added.length) usage('Say what to --hide or --show for them (a real tab), or --clear.');
      const nextPeople = [...kept, ...added];
      console.log(`  ${person.employeeId ?? person.userId} for named people now: ${perPerson(person.profileTabs?.people)}`);
      console.log(`  ${apply ? 'set to' : 'would be'}: ${perPerson(nextPeople)}`);
      if (apply) {
        const rest = { hide: profileTabKeys(person.profileTabs?.hide), show: profileTabKeys(person.profileTabs?.show), teamOnly: profileTabKeys(person.profileTabs?.teamOnly) };
        const whole = { ...rest, ...(nextPeople.length ? { people: nextPeople } : {}) };
        const empty = !rest.hide.length && !rest.show.length && !rest.teamOnly.length && !nextPeople.length;
        await users().updateOne({ userId: person.userId }, empty ? ({ $unset: { profileTabs: '' } } as never) : { $set: { profileTabs: whole } });
      }
      continue;
    }
    const keptPeople = profileTabsPeople(person.profileTabs?.people);
    const next = has('clear')
      ? undefined
      : {
          hide: hide ?? profileTabKeys(person.profileTabs?.hide),
          show: show ?? profileTabKeys(person.profileTabs?.show),
          teamOnly: teamOnly ?? profileTabKeys(person.profileTabs?.teamOnly),
          ...(keptPeople.length ? { people: keptPeople } : {}),
        };
    const stored = next && (next.hide.length || next.show.length || next.teamOnly.length || keptPeople.length) ? next : undefined;
    const company = hiddenByCompany.get(person.org) as { profileTabsHidden?: unknown; profileTabsTeamOnly?: unknown } | null | undefined;
    const reads = (p: { profileTabs?: { hide?: unknown; show?: unknown; teamOnly?: unknown } }) => {
      const tabs = othersProfileTabsFor(p, company);
      return `hidden ${shown(tabs.hidden)}; team only ${shown(tabs.teamOnly)}`;
    };
    console.log(`  ${(person.employeeId ?? person.userId).padEnd(14)} on others' profiles now: ${reads(person)} | ${apply ? 'set to' : 'would be'}: ${reads({ profileTabs: stored })}`);
    if (apply) {
      await users().updateOne({ userId: person.userId }, stored ? { $set: { profileTabs: stored } } : ({ $unset: { profileTabs: '' } } as never));
    }
  }
  if (has('show-rules')) return;
  console.log(apply ? 'written' : 'dry run: nothing written. Add --apply to write it.');
}

main()
  .then(() => closeDb())
  .then(() => process.exit(0))
  .catch(async (error) => {
    console.error(error);
    await closeDb().catch(() => undefined);
    process.exit(1);
  });
