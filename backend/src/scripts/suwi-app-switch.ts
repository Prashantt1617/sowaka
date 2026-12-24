/**
 * Suwi in the app's switch: whose app shows Suwi (the floating mascot and its chat). Either
 * `companies.features.suwiApp` (everyone at the company who has Suwi on the dashboard) or one person's
 * `users.suwiApp`. Absent or false = no Suwi in the app; there is no dashboard control. Nobody gets more
 * than the dashboard already gives them: without dashboard access the switch shows nothing.
 *
 * Dry run by default: prints the current value and what it would set. Only `--apply` writes, and the
 * database may be the shared production one. Turning it on for a company is a product decision: ask first.
 *
 *   npm run suwi-app:switch -- --list                                  # every company and person that has it
 *   npm run suwi-app:switch -- --org sowaka --on                       # dry run, the whole company
 *   npm run suwi-app:switch -- --org sowaka --on --apply
 *   npm run suwi-app:switch -- --email someone@sowaka.test --on --apply   # one person
 *   npm run suwi-app:switch -- --email someone@sowaka.test --off --apply
 *
 * `npm run suwi-app:switch` runs the compiled dist/scripts/suwi-app-switch.js (`npm run build` first);
 * from source: npx tsx src/scripts/suwi-app-switch.ts …
 * The database is MONGODB_URI / MONGODB_DB from the environment (.env). A person's app picks the change
 * up the next time it reads their session (opening the app); a company's applies the same way.
 */
import { closeDb, companies, connectDb, users } from '../config/db';
import { env } from '../config/env';

const args = process.argv.slice(2);
const has = (name: string) => args.includes(`--${name}`);
const valueOf = (name: string) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : undefined;
};
const shown = (value: unknown) => (value === true ? 'on' : value === false ? 'off' : 'off (not set)');

function usage(message?: string): never {
  if (message) console.error(message);
  console.error('Usage: suwi-app-switch --list | (--org <company id> | --email <sign-in email>) --on|--off [--apply]');
  process.exit(1);
}

async function main() {
  const known = new Set(['--list', '--org', '--email', '--on', '--off', '--apply']);
  const org = valueOf('org');
  const email = valueOf('email')?.toLowerCase();
  for (const a of args) if (!known.has(a) && a !== org && a.toLowerCase() !== email) usage(`Unknown argument "${a}".`);

  await connectDb();
  console.log(`database: ${env.mongoDbName}`);

  if (has('list')) {
    if (org || email || has('on') || has('off') || has('apply')) usage('--list takes nothing else.');
    const rows = await companies().find({ 'features.suwiApp': true }, { projection: { _id: 0, id: 1, name: 1 } }).sort({ id: 1 }).toArray();
    console.log(`companies with Suwi in the app: ${rows.length}`);
    for (const row of rows) console.log(`  ${row.id.padEnd(16)} ${row.name ?? ''}`);
    const people = await users().find({ suwiApp: true } as never, { projection: { _id: 0, email: 1, org: 1, dashboardAccess: 1 } }).sort({ org: 1, email: 1 }).toArray();
    console.log(`people given it on their own: ${people.length}`);
    for (const p of people) console.log(`  ${(p.org ?? '').padEnd(16)} ${p.email}${p.dashboardAccess === true ? '' : '   (no HR dashboard access: shows only if they are a manager with the manager dashboard)'}`);
    return;
  }

  if (Boolean(org) === Boolean(email)) usage('Name one: --org <company id> or --email <sign-in email>.');
  if ((org ?? email)!.startsWith('--')) usage('A value is missing after --org or --email.');
  if (has('on') === has('off')) usage('Say --on or --off.');
  const next = has('on');

  if (org) {
    const company = await companies().findOne({ id: org }, { projection: { _id: 0, id: 1, name: 1, 'features.suwiApp': 1 } });
    if (!company) usage(`No company "${org}".`);
    const current = company.features?.suwiApp;
    console.log(`company: ${company.id} (${company.name ?? ''})`);
    console.log(`features.suwiApp now: ${shown(current)}`);
    if ((current === true) === next) return console.log(`already ${shown(next)}: nothing to change`);
    if (!has('apply')) {
      console.log(`would set features.suwiApp = ${next} (${next ? 'Suwi shown in the app to everyone there with Suwi on the dashboard' : 'Suwi hidden in the app, except people given it on their own'})`);
      return console.log('dry run: nothing written. Add --apply to write it.');
    }
    await companies().updateOne({ id: org }, { $set: { 'features.suwiApp': next } });
    return console.log(`features.suwiApp = ${next} written for ${company.id}`);
  }

  const person = await users().findOne({ email } as never, { projection: { _id: 0, userId: 1, email: 1, org: 1, suwiApp: 1, dashboardAccess: 1 } });
  if (!person) usage(`No one signs in as "${email}".`);
  const current = (person as { suwiApp?: boolean }).suwiApp;
  console.log(`person: ${person.email} (${person.org ?? 'no company'})`);
  console.log(`suwiApp now: ${shown(current)}`);
  if (next && person.dashboardAccess !== true) console.log('note: no HR dashboard access; Suwi shows in their app only if they are a manager where the manager dashboard is on');
  if ((current === true) === next) return console.log(`already ${shown(next)}: nothing to change`);
  if (!has('apply')) {
    console.log(`would set suwiApp = ${next} for this person`);
    return console.log('dry run: nothing written. Add --apply to write it.');
  }
  await users().updateOne({ userId: person.userId }, next ? { $set: { suwiApp: true } } : ({ $unset: { suwiApp: '' } } as never));
  console.log(`suwiApp ${next ? '= true written' : 'removed'} for ${person.email}`);
}

main()
  .then(() => closeDb())
  .then(() => process.exit(0))
  .catch(async (error) => {
    console.error(error);
    await closeDb().catch(() => undefined);
    process.exit(1);
  });
