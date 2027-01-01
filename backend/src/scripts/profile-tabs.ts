/**
 * Which profile tabs a company's or a person's app shows (services/profile-tabs.ts). The company's
 * `profileTabsHidden` hides tabs for everyone there; a person's `profileTabs.hide` adds to it and their
 * `profileTabs.show` outranks it. There is no dashboard control.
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
 *   npm run profile-tabs -- --org sowaka --employee SW001 --clear --apply              # back to the company's list
 *
 * `--hide` and `--show` each replace the stored list (`none` empties it). Tab keys: see PROFILE_TAB_KEYS.
 * `npm run profile-tabs` runs the compiled dist/scripts/profile-tabs.js; from source:
 * npx tsx src/scripts/profile-tabs.ts …  A person's app picks the change up the next time it opens.
 */
import { closeDb, companies, connectDb, users } from '../config/db';
import { env } from '../config/env';
import { PROFILE_TAB_KEYS, profileTabKeys, profileTabsHiddenFor } from '../services/profile-tabs';

const args = process.argv.slice(2);
const FLAGS = ['list', 'apply', 'clear'];
const VALUES = ['org', 'email', 'employee', 'reports-of', 'hide', 'show'];
const has = (name: string) => args.includes(`--${name}`);
const valueOf = (name: string) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : undefined;
};

function usage(message?: string): never {
  if (message) console.error(message);
  console.error('Usage: profile-tabs --list | --org <id> [--employee <code> | --reports-of <code>] | --email <sign-in email>, with --hide <keys|none> and/or --show <keys|none>, or --clear; add --apply to write');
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
  const apply = has('apply');

  await connectDb();
  console.log(`database: ${env.mongoDbName}`);

  if (has('list')) {
    const rows = await companies()
      .find({ ...(org ? { id: org } : {}), 'profileTabsHidden.0': { $exists: true } } as never, { projection: { _id: 0, id: 1, name: 1, profileTabsHidden: 1 } })
      .sort({ id: 1 })
      .toArray();
    console.log(`companies that hide profile tabs: ${rows.length}`);
    for (const row of rows) console.log(`  ${row.id.padEnd(16)} hides ${shown(row.profileTabsHidden)}`);
    const people = await users()
      .find({ ...(org ? { org } : {}), profileTabs: { $exists: true } } as never, { projection: { _id: 0, org: 1, employeeId: 1, profileTabs: 1 } })
      .sort({ org: 1, employeeId: 1 })
      .toArray();
    console.log(`people with their own list: ${people.length}`);
    for (const p of people) console.log(`  ${(p.org ?? '').padEnd(16)} ${(p.employeeId ?? '').padEnd(14)} hide ${shown(p.profileTabs?.hide)}; show ${shown(p.profileTabs?.show)}`);
    return;
  }

  if (!org && !email) usage('Name a company (--org) or a person (--email).');
  if ([email, employee, reportsOf].filter(Boolean).length > 1) usage('Name one: --email, --employee or --reports-of.');
  if ((employee || reportsOf) && !org) usage('--employee and --reports-of need --org.');
  const forPeople = Boolean(email || employee || reportsOf);
  if (has('clear') ? hide !== undefined || show !== undefined || !forPeople : hide === undefined && show === undefined) {
    usage(forPeople ? 'Say --hide and/or --show, or --clear.' : 'Say --hide <keys|none>.');
  }

  if (!forPeople) {
    if (show !== undefined) usage('A company has only a hidden list: use --hide.');
    const company = await companies().findOne({ id: org }, { projection: { _id: 0, id: 1, name: 1, profileTabsHidden: 1 } });
    if (!company) usage(`No company "${org}".`);
    console.log(`company: ${company.id} (${company.name ?? ''})`);
    console.log(`hidden now: ${shown(company.profileTabsHidden)}`);
    console.log(`${apply ? 'hidden set to' : 'would hide'}: ${shown(hide)}`);
    if (!apply) return console.log('dry run: nothing written. Add --apply to write it.');
    await companies().updateOne({ id: org }, hide!.length ? { $set: { profileTabsHidden: hide } } : ({ $unset: { profileTabsHidden: '' } } as never));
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
  for (const id of orgs) hiddenByCompany.set(id, id ? (await companies().findOne({ id }, { projection: { _id: 0, profileTabsHidden: 1 } }))?.profileTabsHidden : undefined);

  console.log(`people: ${people.length}`);
  for (const person of people) {
    const next = has('clear')
      ? undefined
      : { hide: hide ?? profileTabKeys(person.profileTabs?.hide), show: show ?? profileTabKeys(person.profileTabs?.show) };
    const stored = next && (next.hide.length || next.show.length) ? next : undefined;
    const company = { profileTabsHidden: hiddenByCompany.get(person.org) };
    console.log(
      `  ${(person.employeeId ?? person.userId).padEnd(14)} app hides now: ${shown(profileTabsHiddenFor(person, company))}; ${apply ? 'now' : 'would hide'}: ${shown(profileTabsHiddenFor({ profileTabs: stored }, company))}`,
    );
    if (apply) {
      await users().updateOne({ userId: person.userId }, stored ? { $set: { profileTabs: stored } } : ({ $unset: { profileTabs: '' } } as never));
    }
  }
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
