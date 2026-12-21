/**
 * Secret Santa for a company: the switch, and the game on its list. No deploy,
 * but a production change: the database is shared, and switching a company on
 * is a product decision (ask first).
 *
 *   # On: features.secretSanta, and `secret-santa` on the company's games.
 *   node --env-file=.env --import tsx src/scripts/secret-santa.ts on sowaka
 *   # A company that came for Secret Santa alone also adds its people from a sheet:
 *   node --env-file=.env --import tsx src/scripts/secret-santa.ts on acme --people
 *
 *   # Off: the card, the poster and the page go; the event and wishlists are kept.
 *   node --env-file=.env --import tsx src/scripts/secret-santa.ts off sowaka
 *
 *   node --env-file=.env --import tsx src/scripts/secret-santa.ts status
 *
 *   # A company that comes for Secret Santa alone: the company, its default shift
 *   # template, the games with Secret Santa on, email allowed, and one dashboard admin.
 *   node --env-file=.env --import tsx src/scripts/secret-santa.ts company acme "Acme Ltd" \
 *     --admin-name "Asha Rao" --admin-email asha@acme.com --admin-phone "98765 43210" --note "team of 40, in office"
 *   # Add --fixed-code to let every account there also sign in with 123456. For a company that exists:
 *   node --env-file=.env --import tsx src/scripts/secret-santa.ts fixed-code acme on     (or: off)
 *   # Sowaka Test's demo: N of its people joined with wishlists (kept by Reset demo), and the switch.
 *   node --env-file=.env --import tsx src/scripts/secret-santa.ts demo-seed sowaka --count 10 [--dry]
 *   # After the draw: those not drawn may join until <time>, then are drawn among themselves
 *   # (fewer than 3: each goes in after someone who has not unwrapped). Drawn people keep their names.
 *   node --env-file=.env --import tsx src/scripts/secret-santa.ts late-join aasaan --until 2026-12-21T21:00:00+05:30
 *   # Every company made that way (the record to end their access from):
 *   node --env-file=.env --import tsx src/scripts/secret-santa.ts companies
 *
 * The page itself goes up like any game's (docs/secret-santa.md):
 *   node --env-file=.env --import tsx src/scripts/game-catalog.ts upsert game-pages/secret-santa.html --key secret-santa --name "Secret Santa" ...
 * and the poster needs the Games tab's page (`app-pages.ts enable <org> games-home`).
 */
import { appPages, closeDb, companies, connectDb, gameCatalog, santaEvents } from '../config/db';
import { DEFAULT_ENABLED_GAMES } from '../models/game-catalog.model';
import { SANTA_GAME_KEY } from '../services/secret-santa-rules';
import { createSantaCompany, santaCompanies } from '../services/secret-santa-company';
import { seedDemo } from '../services/secret-santa-demo';
import { userInfo } from 'node:os';

const [command, org, ...flags] = process.argv.slice(2);

async function main() {
  await connectDb();
  if (command === 'status') {
    const rows = await companies()
      .find({ 'features.secretSanta': true }, { projection: { _id: 0, id: 1, name: 1, features: 1, enabledGames: 1, enabledTabs: 1 } })
      .toArray();
    const page = await gameCatalog().findOne({ key: SANTA_GAME_KEY }, { projection: { _id: 0, active: 1, updatedAt: 1 } });
    const home = await appPages().findOne({ key: 'games-home' }, { projection: { _id: 0, enabledOrgs: 1 } });
    console.log(`page in the catalog: ${page ? `${page.active ? 'active' : 'INACTIVE'}, updated ${new Date(page.updatedAt).toISOString()}` : 'NOT UPLOADED'}`);
    if (rows.length === 0) console.log('on for no company');
    for (const row of rows) {
      const event = await santaEvents().findOne({ org: row.id, active: true }, { projection: { _id: 0, status: 1, closesAt: 1, giftDay: 1 } });
      const problems = [
        row.enabledTabs?.includes('games') ? '' : 'no Games tab',
        Array.isArray(row.enabledGames) && row.enabledGames.includes(SANTA_GAME_KEY) ? '' : 'game not on its list',
        home?.enabledOrgs?.includes(row.id) ? '' : 'Games tab page (games-home) not enabled: no poster',
      ].filter(Boolean);
      console.log(
        `${row.id} (${row.name})${row.features?.secretSantaPeople ? ', adds people from a sheet' : ''}: ` +
          (event ? `${event.status}, wishlist closes ${event.closesAt.toISOString()}, gift day ${event.giftDay}` : 'no event set up') +
          (problems.length ? `  !! ${problems.join('; ')}` : ''),
      );
    }
    return;
  }
  if (command === 'companies') {
    const rows = await santaCompanies();
    if (rows.length === 0) console.log('no company has been set up for Secret Santa alone');
    for (const row of rows) {
      console.log(
        `${row.id} (${row.name}): made ${new Date(row.createdAt).toISOString().slice(0, 10)} for ${row.contact.name} <${row.contact.email}>${row.contact.phone ? ` ${row.contact.phone}` : ''}; ` +
          `${row.accounts} account${row.accounts === 1 ? '' : 's'}; Secret Santa ${row.on ? 'on' : 'OFF'}; email ${row.emailAllowed ? 'allowed' : 'NOT allowed'}; 123456 ${row.fixedCode ? 'accepted' : 'not accepted'}` +
          (row.endedAt ? `; ENDED ${new Date(row.endedAt).toISOString().slice(0, 10)}` : '') +
          (row.note ? `; ${row.note}` : ''),
      );
    }
    return;
  }
  if (command === 'demo-seed') {
    const at = flags.indexOf('--count');
    const count = at >= 0 ? Number(flags[at + 1]) : 10;
    const done = await seedDemo(org, Number.isInteger(count) && count > 2 && count <= 40 ? count : 10, flags.includes('--dry'));
    console.log(done);
    return;
  }
  if (command === 'fixed-code') {
    const on = flags[0] === 'on';
    if (!org || (flags[0] !== 'on' && flags[0] !== 'off')) {
      console.error('Usage: secret-santa.ts fixed-code <org> on|off');
      process.exitCode = 1;
      return;
    }
    const done = await companies().updateOne({ id: org }, on ? { $set: { fixedSignInCode: true } } : { $unset: { fixedSignInCode: '' } });
    console.log(done.matchedCount ? `123456 is ${on ? 'ACCEPTED' : 'no longer accepted'} for every account at ${org} (within a minute).` : `No company "${org}"`);
    return;
  }
  if (command === 'late-join') {
    const at = flags.indexOf('--until');
    const until = at >= 0 ? new Date(flags[at + 1]) : null;
    if (!org || !until || Number.isNaN(until.getTime()) || until.getTime() <= Date.now()) {
      console.error('Usage: secret-santa.ts late-join <org> --until <ISO time, later than now>');
      process.exitCode = 1;
      return;
    }
    const event = await santaEvents().findOne({ org, active: true }, { projection: { _id: 0, id: 1, status: 1 } });
    if (!event || event.status !== 'drawn') {
      console.error(`${org}: no event with names drawn (${event ? event.status : 'none'})`);
      process.exitCode = 1;
      return;
    }
    await santaEvents().updateOne(
      { id: event.id },
      { $set: { lateUntil: until, updatedAt: new Date() }, $unset: { lateDrawnAt: '', lateDrawStartedAt: '' } },
    );
    console.log(`${org}: those not drawn may join until ${until.toISOString()}; event ${event.id}`);
    return;
  }
  if (command === 'company') {
    const value = (name: string) => {
      const at = flags.indexOf(`--${name}`);
      return at >= 0 && flags[at + 1] && !flags[at + 1].startsWith('--') ? flags[at + 1] : '';
    };
    const [name, ...rest] = flags;
    if (!org || !name || name.startsWith('--') || !value('admin-name') || !value('admin-email')) {
      console.error('Usage: secret-santa.ts company <id> "<Name>" --admin-name "<name>" --admin-email <email> [--admin-phone "<phone>"] [--note "<text>"]');
      process.exitCode = 1;
      return;
    }
    void rest;
    let by = 'script';
    try {
      by = userInfo().username;
    } catch {
      /* no user name here */
    }
    const made = await createSantaCompany({
      id: org,
      name,
      admin: { name: value('admin-name'), email: value('admin-email'), ...(value('admin-phone') ? { phone: value('admin-phone') } : {}) },
      ...(value('note') ? { note: value('note') } : {}),
      fixedCode: flags.includes('--fixed-code'),
      by,
    });
    console.log(`Made ${made.name} (${made.id}): default shift template "${made.template}", ${made.games.length} games with Secret Santa, email allowed.`);
    console.log(`Dashboard admin: ${made.admin.name} <${made.admin.email}> (signs in with an emailed code).`);
    return;
  }
  if ((command !== 'on' && command !== 'off') || !org) {
    console.error('Usage: secret-santa.ts on <org> [--people] | off <org> | status | company <id> "<Name>" … | companies');
    process.exitCode = 1;
    return;
  }
  const company = await companies().findOne({ id: org }, { projection: { _id: 0, id: 1, name: 1, features: 1, enabledGames: 1, enabledTabs: 1 } });
  if (!company) {
    console.error(`No company "${org}"`);
    process.exitCode = 1;
    return;
  }
  console.log(`before: ${JSON.stringify({ features: { secretSanta: company.features?.secretSanta, secretSantaPeople: company.features?.secretSantaPeople }, enabledGames: company.enabledGames })}`);
  if (command === 'off') {
    await companies().updateOne({ id: org }, { $set: { 'features.secretSanta': false, 'features.secretSantaPeople': false }, $pull: { enabledGames: SANTA_GAME_KEY } });
    console.log(`Secret Santa is OFF for ${company.name} (${org}). Its event and wishlists are kept.`);
    return;
  }
  const people = flags.includes('--people');
  // A company with no list of its own has the default games: keep those, and add this one.
  const games = Array.isArray(company.enabledGames) ? company.enabledGames : [...DEFAULT_ENABLED_GAMES];
  await companies().updateOne(
    { id: org },
    { $set: { 'features.secretSanta': true, 'features.secretSantaPeople': people, enabledGames: [...new Set([...games, SANTA_GAME_KEY])] } },
  );
  console.log(`Secret Santa is ON for ${company.name} (${org})${people ? ', with people from a sheet' : ''}.`);
  if (!company.enabledTabs?.includes('games')) console.log('!! The company has no Games tab: the page cannot be opened until it does.');
  const home = await appPages().findOne({ key: 'games-home' }, { projection: { _id: 0, enabledOrgs: 1 } });
  if (!home?.enabledOrgs?.includes(org)) console.log('!! The Games tab page is not enabled for it (app-pages.ts enable ' + org + ' games-home): no poster until it is.');
  if (!(await gameCatalog().findOne({ key: SANTA_GAME_KEY, active: true }, { projection: { _id: 0, key: 1 } }))) console.log('!! The page is not in the catalog yet: upload game-pages/secret-santa.html.');
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  // The app's modules keep the process alive (timers, the cache's connection): leave once the work is written.
  .finally(() => closeDb().finally(() => process.exit(process.exitCode ?? 0)));
