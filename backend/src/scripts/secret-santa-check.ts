/**
 * Secret Santa (services/secret-santa.service.ts), end to end on a scratch
 * database: the rules (budget, wishlist, the draw), the page as the app is
 * served it and its `/santa/api` by ticket, the Games tab's poster in
 * `/games/home`, and HR's card under `/admin/engagement/games/santa`.
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27133 MONGODB_DB=santa_scratch npx tsx src/scripts/secret-santa-check.ts
 *
 * The database is dropped before and after.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { app } from '../app';
import { appPages, authSessions, closeDb, companies, connectDb, gameCatalog, getDb, otpChallenges, santaEvents, santaMembers, users } from '../config/db';
import { env } from '../config/env';
import type { User } from '../models/user.model';
import { hashSessionToken } from '../services/auth.service';
import { mintTicket } from '../services/scribble-ticket.service';
import { forgetSantaSwitches, inviteEmail, welcomeEmail } from '../services/secret-santa.service';
import { createSantaCompany, santaCompanies } from '../services/secret-santa-company';
import { forgetFixedCodeOrgs } from '../services/fixed-code-orgs';
import { orgEmailAllowed, orgEmailAllowedNow, refreshEmailOrgs } from '../services/email-orgs';
import { isAllowedRecipient } from '../services/email.service';
import { clearLifecycleOutbox, lifecycleOutbox } from '../services/lifecycle/emails';
import {
  SANTA_GAME_KEY,
  cleanWishlist,
  daysBetween,
  drawNames,
  drawNamesInGroups,
  groupRings,
  giftsForBudget,
  indiaDay,
  parseBudget,
  parseDay,
  posterPhase,
} from '../services/secret-santa-rules';

let failures = 0;
let passes = 0;
const check = (label: string, passed: boolean, detail = '') => {
  if (!passed) failures += 1;
  else passes += 1;
  console.log(`  ${passed ? 'ok  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
};

const ORG = 'sowaka';
const OFF = 'elsewhere';
const PORT = Number(process.env.CHECK_PORT ?? 4388);
const BASE = `http://127.0.0.1:${PORT}`;
const PAGE = readFileSync(join(__dirname, '..', '..', 'game-pages', 'secret-santa.html'), 'utf8');

const person = (id: string, name: string, department: string, org = ORG, more: Partial<User> = {}): User =>
  ({ userId: id, name, email: `${id}@${org}.local`, employeeId: id.toUpperCase(), org, department, lifecycleStatus: 'active', ...more }) as User;

function rulesChecks() {
  console.log('the rules');
  check('a budget is whole rupees from ₹100', parseBudget('1,000') === 1000 && parseBudget(500) === 500 && parseBudget(99) === null && parseBudget('abc') === null && parseBudget(10.5) === null);
  check('₹1,000 allows all 13 gifts; ₹300 only the keychain; ₹100 none', giftsForBudget(1000).length === 13 && giftsForBudget(300).map((g) => g.id).join() === 'lock' && giftsForBudget(100).length === 0);
  check('a day is a real YYYY-MM-DD', parseDay('2026-12-23') === '2026-12-23' && parseDay('2026-02-30') === null && parseDay('23 Dec') === null);
  check('India days', indiaDay(new Date('2026-12-16T19:00:00.000Z')) === '2026-12-17' && daysBetween('2026-12-16', '2026-12-23') === 7);
  const wl = cleanWishlist({ picks: ['food', 'food', 'headphones', 'c1', 'c9', 'nope'], customs: [{ id: 'c1', name: '  Scented   candle ' }, { id: 'c2', name: 'Unhearted' }, { id: 'bad id', name: 'x' }], note: ' Size M '.padEnd(200, '!') }, 500);
  check('a wishlist keeps gifts in budget and hearted ideas, once each', wl.picks.join() === 'food,c1' && wl.customs.length === 1 && wl.customs[0].name === 'Scented candle' && wl.note.length === 120);
  check('junk is an empty wishlist, never an error', cleanWishlist(null, 1000).picks.length === 0 && cleanWishlist('x', 1000).note === '');

  const people = Array.from({ length: 12 }, (_, i) => ({ userId: `p${i}`, team: i < 6 ? 'A' : 'B' }));
  let ok = true;
  let mixed = 0;
  for (let run = 0; run < 50; run++) {
    const pairs = drawNames(people);
    const receivers = new Set(pairs.values());
    if (pairs.size !== 12 || receivers.size !== 12) ok = false;
    for (const [giver, receiver] of pairs) {
      if (giver === receiver || pairs.get(receiver) === giver) ok = false;
      if (Number(giver.slice(1)) < 6 !== Number(receiver.slice(1)) < 6) mixed += 1;
    }
  }
  check('the draw: everyone gives once and gets once, nobody themselves, no two swap', ok);
  check('the draw keeps teams apart where it can (two teams of 6: every pair crosses)', mixed === 50 * 12, `${mixed} of 600`);
  check('two people swap; one or none draw nothing', drawNames([{ userId: 'a' }, { userId: 'b' }]).get('a') === 'b' && drawNames([{ userId: 'a' }]).size === 0);
  // Groups: an office each; small ones drawn together, or with the largest when still too few.
  const office = (n: number, group: string, from = 0) => Array.from({ length: n }, (_, i) => ({ userId: `${group || 'none'}${from + i}`, group }));
  const ggn = office(6, 'Gurgaon office'), noida = office(4, 'noida  Office'), kol = office(2, 'Kolkata'), pune = office(1, 'Pune');
  let inGroup = true;
  for (let run = 0; run < 30; run++) {
    const pairs = drawNamesInGroups([...ggn, ...noida, ...office(2, 'Noida office', 10)]);
    for (const [giver, receiver] of pairs) if (giver.slice(0, 3).toLowerCase() !== receiver.slice(0, 3).toLowerCase()) inGroup = false;
    if (pairs.size !== 12) inGroup = false;
  }
  check('groups: everyone gives within their own office ("Noida office" and "noida  Office" are one)', inGroup);
  const rings = groupRings([...ggn, ...noida, ...kol, ...pune]);
  check('groups: two small offices (2 + 1) are drawn together', rings.length === 3 && rings[2].groups.join() === 'Kolkata,Pune' && rings[2].people.length === 3);
  const lone = groupRings([...ggn, ...kol]);
  check('groups: one small office that is still too few joins the largest', lone.length === 1 && lone[0].people.length === 8 && lone[0].groups.join() === 'Gurgaon office,Kolkata');
  const noGroup = groupRings([...ggn, ...noida, ...office(3, '')]);
  check('groups: people with no group are drawn with the small groups, not as a ring of their own', noGroup.length === 3 && noGroup[2].groups.join() === '' && noGroup[2].people.length === 3 && groupRings([...ggn, ...office(2, '')]).length === 1);
  check('groups: nobody in a group is one ring, as before', groupRings(office(5, '')).length === 1 && drawNamesInGroups(office(5, '')).size === 5);

  const now = new Date('2026-12-16T10:00:00.000Z');
  const open = { status: 'open' as const, closesAt: new Date('2026-12-17T10:30:00.000Z'), giftDay: '2026-12-23' };
  const drawn = { ...open, status: 'drawn' as const };
  check('poster: join, then wishlist once in', posterPhase(open, null, now) === 'join' && posterPhase(open, { state: 'out' }, now) === 'join' && posterPhase(open, { state: 'in' }, now) === 'wishlist');
  check('poster: drawn for those in, nothing for those not', posterPhase(drawn, { state: 'in', giftTo: 'x' }, new Date('2026-12-18T10:00:00.000Z')) === 'drawn' && posterPhase(drawn, null, new Date('2026-12-18T10:00:00.000Z')) === null);
  check('poster: gift day on the day, gone the day after', posterPhase(drawn, { state: 'in', giftTo: 'x' }, new Date('2026-12-23T05:00:00.000Z')) === 'giftday' && posterPhase(drawn, { state: 'in', giftTo: 'x' }, new Date('2026-12-23T19:00:00.000Z')) === null);
  const mail = inviteEmail('Acme', { name: 'Asha Rao', email: 'asha@acme.test' }, { budget: 1000, closesAt: new Date('2026-12-17T10:30:00.000Z'), giftDay: '2026-12-23' });
  const hello = welcomeEmail('Acme', { name: 'Asha Rao', email: 'asha@acme.test' }, { budget: 1000, closesAt: new Date('2026-12-17T10:30:00.000Z'), giftDay: '2026-12-23' });
  const helloEarly = welcomeEmail('A <b>& Co', { name: 'Asha Rao', email: 'asha@acme.test' }, null);
  check('the welcome mail: company, how to join, their sign-in email, the app button; never a fixed code', hello.subject === "You're invited to Acme's Secret Santa" && hello.html.includes('Hi Asha,') && hello.html.includes('asha@acme.test') && hello.html.includes('https://go.getsowaka.com/open') && hello.html.includes('Get the Sowaka app') && hello.html.includes('Games tab') && !/123456/.test(hello.html));
  check('with the event it carries budget and dates; before it, it leaves them out', hello.html.includes('₹1,000') && hello.html.includes('Thu, 17 Dec at 4:00 PM') && hello.html.includes('Wed, 23 Dec') && !helloEarly.html.includes('Gifts are up to'));
  check('a company name is text, never markup', helloEarly.html.includes('A &lt;b&gt;&amp; Co') && !helloEarly.html.includes('<b>&'));
  check('the invite names the company, budget, dates and their sign-in email', mail.subject === "You're invited to Acme's Secret Santa" && mail.body.includes('Hi Asha,') && mail.body.includes('₹1,000') && mail.body.includes('Wed, 23 Dec') && mail.body.includes('Thu, 17 Dec, 4:00 PM') && mail.body.includes('asha@acme.test'), mail.body.split('\n')[2]);
}

async function main() {
  if (!/scratch/i.test(env.mongoDbName)) {
    console.error(`Refusing to run against database "${env.mongoDbName}". Use MONGODB_DB=santa_scratch.`);
    process.exit(1);
  }
  if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(env.mongoUri)) {
    console.error('Refusing to run against a database that is not on this machine. Use MONGODB_URI=mongodb://127.0.0.1:27133.');
    process.exit(1);
  }
  rulesChecks();
  let server: ReturnType<typeof app.listen> | undefined;
  try {
    await connectDb();
    await getDb().dropDatabase();
    await connectDb();
    await santaEvents().createIndex({ org: 1 }, { unique: true, partialFilterExpression: { active: true } });
    await santaMembers().createIndex({ eventId: 1, userId: 1 }, { unique: true });
    const team = [
      person('hr', 'Hema Rao', 'People', ORG, { dashboardAccess: true, dashboardAdmin: true } as Partial<User>),
      person('u1', 'Asha Verma', 'Design'),
      person('u2', 'Bala Iyer', 'Design'),
      person('u3', 'Chitra Nair', 'Sales'),
      person('u4', 'Dev Malhotra', 'Sales'),
      person('u5', 'Esha Kapoor', 'Tech'),
      person('gone', 'Farid Left', 'Tech', ORG, { lifecycleStatus: 'offboarded' } as Partial<User>),
      person('x1', 'Xavier Else', 'Ops', OFF, { dashboardAccess: true, dashboardAdmin: true } as Partial<User>),
    ];
    await users().insertMany(team);
    await companies().insertMany([
      { id: ORG, name: 'Sowaka Test', enabledTabs: ['games'], enabledGames: [SANTA_GAME_KEY, 'odd-one-out'], features: { secretSanta: true, secretSantaPeople: true } },
      { id: OFF, name: 'Elsewhere', enabledTabs: ['games'], enabledGames: ['odd-one-out'], features: {} },
    ] as never[]);
    const created = new Date();
    await gameCatalog().insertMany([
      { key: SANTA_GAME_KEY, name: 'Secret Santa', kind: 'web', order: -1000, active: true, html: PAGE, createdAt: created, updatedAt: created },
      { key: 'odd-one-out', name: 'Odd One Out', kind: 'web', order: 10, active: true, html: '<!doctype html><html><head></head><body>x</body></html>', createdAt: created, updatedAt: created },
    ] as never[]);
    forgetSantaSwitches();
    const session = async (userId: string) => {
      const token = `tok-${randomUUID()}`;
      await authSessions().insertOne({ tokenHash: hashSessionToken(token), userId, createdAt: created, expiresAt: new Date(Date.now() + 3_600_000) } as never);
      return token;
    };
    const tokens: Record<string, string> = {};
    for (const p of team) tokens[p.userId] = await session(p.userId);
    const ticketOf = (userId: string, org = ORG) => mintTicket({ userId, org, name: userId });

    server = app.listen(PORT, '127.0.0.1');
    await new Promise<void>((resolve) => server!.once('listening', () => resolve()));
    const asJson = async (res: Response) => ({ status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> });
    const hr = (method: string, path: string, body?: unknown, who = 'hr') =>
      fetch(`${BASE}/admin/engagement/games/santa${path}`, { method, headers: { authorization: `Bearer ${tokens[who]}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(asJson);
    const page = (method: string, path: string, who: string, body?: unknown, ticket = ticketOf(who)) =>
      fetch(`${BASE}/santa/api/${path}`, { method, headers: { 'x-santa-ticket': ticket, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(asJson);
    const home = (who: string) => fetch(`${BASE}/games/home`, { headers: { authorization: `Bearer ${tokens[who]}` } }).then(asJson);

    // ------------------------------------------------------------ the page as served
    console.log('\nthe page');
    const served = await fetch(`${BASE}/play/${SANTA_GAME_KEY}`, { headers: { authorization: `Bearer ${tokens.u1}` } });
    const html = await served.text();
    const g = html.match(/<script>window\.__SANTA=(\{.*?\})<\/script>/);
    const globals = g ? (JSON.parse(g[1]) as { ticket: string; hopTicket: string }) : null;
    check('served with window.__SANTA {ticket, hopTicket} where it left its marker', served.status === 200 && !!globals && /^s1\./.test(globals.ticket) && /^s1\./.test(globals.hopTicket) && !html.includes('<!--SANTA-TICKET-->'));
    const hop = await fetch(`${BASE}/play/${SANTA_GAME_KEY}?ticket=${encodeURIComponent(globals?.hopTicket ?? '')}`);
    const hopHtml = await hop.text();
    check('the reload with the hop token gets the page under a policy that reaches this server', hop.status === 200 && (hop.headers.get('content-security-policy') ?? '').includes("connect-src 'self'") && /window\.__SANTA=\{"ticket":"s1\.[^"]+"\}</.test(hopHtml));
    check('a company without the game is refused the page', (await fetch(`${BASE}/play/${SANTA_GAME_KEY}`, { headers: { authorization: `Bearer ${tokens.x1}` } })).status === 403);
    check('the page carries no canvas upload address, no prototype button, no outside request', !/\/_blob\//.test(PAGE) && !PAGE.includes('Prototype only') && !/https?:\/\/(?!www\.w3\.org)/.test(PAGE.replace(/claude\.ai\/artifact\/\w+/g, '')));

    // ------------------------------------------------------------ before there is an event
    console.log('\nno event yet');
    check('the page API needs a ticket', (await fetch(`${BASE}/santa/api/state`).then(asJson)).status === 401 && (await page('GET', 'state', 'u1', undefined, mintTicket({ userId: 'u1', org: ORG, name: '' }, { kind: 'hop' }))).status === 401);
    check('a company without the switch gets 403 on the page API and the card', (await page('GET', 'state', 'x1', undefined, ticketOf('x1', OFF))).status === 403 && (await hr('GET', '', undefined, 'x1')).body.on === false && (await hr('PUT', '/event', { budget: 500 }, 'x1')).status === 403);
    check('someone without the dashboard cannot reach the card', (await hr('GET', '', undefined, 'u1')).status === 403);
    const empty = await page('GET', 'state', 'u1');
    check('state says there is no event', empty.status === 200 && empty.body.event === null);
    check('no poster on the Games tab', (await home('u1')).body.santa === null);
    const card0 = await hr('GET', '');
    check('the card: on, no event, the 6 people here (not the one who left), may add people', card0.body.on === true && card0.body.event === null && card0.body.people.length === 6 && card0.body.canAddPeople === true && !card0.body.people.some((p: any) => p.userId === 'gone'));

    // ------------------------------------------------------------ set up
    console.log('\nset up');
    const closesAt = new Date(Date.now() + 2 * 86_400_000);
    const giftDay = indiaDay(new Date(Date.now() + 7 * 86_400_000));
    check('a budget under ₹100 is refused', (await hr('PUT', '/event', { budget: 50, closesAt, giftDay })).status === 400);
    check('a closing time in the past is refused', (await hr('PUT', '/event', { budget: 1000, closesAt: new Date(Date.now() - 1000), giftDay })).status === 400);
    check('a gift day before the wishlist closes is refused', (await hr('PUT', '/event', { budget: 1000, closesAt, giftDay: indiaDay(new Date()) })).status === 400);
    const made = await hr('PUT', '/event', { budget: 1000, closesAt, giftDay });
    check('set up: open, ₹1,000, the dates', made.status === 200 && made.body.event.status === 'open' && made.body.event.budget === 1000 && made.body.event.giftDay === giftDay && made.body.event.wishlistOpen === true);
    await hr('PUT', '/event', { budget: 1000, closesAt, giftDay });
    check('saving again changes it; still one event', (await santaEvents().countDocuments({ org: ORG })) === 1);

    // ------------------------------------------------------------ joining and the wishlist
    console.log('\njoining and the wishlist');
    const s1 = await page('GET', 'state', 'u1');
    check('state: open, not answered, 13 gifts, nobody in', s1.body.event.status === 'open' && s1.body.me.state === 'none' && s1.body.gifts.length === 13 && s1.body.joined === 0 && s1.body.match === null);
    check('poster: join', (await home('u1')).body.santa?.phase === 'join');
    check('the home marks Secret Santa as not for the games list', (await home('u1')).body.games.find((x: any) => x.key === SANTA_GAME_KEY)?.liveOnly === true);
    check('a wishlist before joining is refused', (await page('POST', 'wishlist', 'u1', { picks: ['food'] })).status === 409);
    const j1 = await page('POST', 'join', 'u1');
    check('join: in, counted', j1.body.me.state === 'in' && j1.body.joined === 1);
    check('poster: wishlist, with the closing time', (await home('u1')).body.santa?.phase === 'wishlist' && (await home('u1')).body.santa?.closesAt === closesAt.toISOString());
    const w1 = await page('POST', 'wishlist', 'u1', { picks: ['food', 'palette', 'c1'], customs: [{ id: 'c1', name: 'Scented candle' }], note: 'Size M. No chocolates, please!' });
    check('the wishlist is saved as sent', w1.status === 200 && w1.body.picks.join() === 'food,palette,c1' && w1.body.note === 'Size M. No chocolates, please!');
    check('and read back', (await page('GET', 'state', 'u1')).body.me.picks.length === 3);
    const l2 = await page('POST', 'leave', 'u2');
    check('"Not this year": out, not counted; poster still says join', l2.body.me.state === 'out' && l2.body.joined === 1 && (await home('u2')).body.santa?.phase === 'join');
    await page('POST', 'join', 'u2');
    await page('POST', 'wishlist', 'u2', { picks: ['headphones'], note: '' });
    check('they can change their mind', (await page('GET', 'state', 'u2')).body.me.state === 'in');
    check('others see who is in, never themselves', (await page('GET', 'state', 'u3')).body.faces.length === 2 && (await page('GET', 'state', 'u1')).body.faces.length === 1);
    check('someone from another company cannot join with a ticket for this one', (await page('POST', 'join', 'x1')).status === 403);

    // ------------------------------------------------------------ HR while it is open
    console.log('\nHR while it is open');
    const card1 = await hr('GET', '');
    const row = (id: string) => card1.body.people.find((p: any) => p.userId === id);
    check('the card: who is in with how many wishes; never a match', row('u1').state === 'in' && row('u1').wishes === 3 && row('u1').note === true && row('u3').state === 'none' && !JSON.stringify(card1.body).includes('giftTo'));
    check('matches are refused before the draw', (await hr('GET', '/matches')).status === 409);
    check('drawing with two people is refused', (await hr('POST', '/draw')).status === 409);
    const lower = await hr('PUT', '/event', { budget: 400, closesAt, giftDay });
    check('a lower budget drops the hearts it no longer allows', lower.status === 200 && (await page('GET', 'state', 'u2')).body.me.picks.length === 0 && (await page('GET', 'state', 'u1')).body.me.picks.join() === 'food,c1');
    await hr('PUT', '/event', { budget: 1000, closesAt, giftDay });
    const preview = await hr('GET', '/invites');
    check('the invite preview: 3 people have not answered', preview.status === 200 && preview.body.count === 4 && /Secret Santa/.test(preview.body.subject), `count ${preview.body.count}`);
    const sent = await hr('POST', '/invites');
    check('send invites: asked 4, none sent on a scratch run (email is switched off here)', sent.status === 200 && sent.body.asked === 4 && sent.body.sent === 0);
    const up = await hr('POST', '/people', { rows: [{ name: 'Gita Sen', email: 'gita@sowaka.local', phone: '9000000001' }, { name: 'Asha Verma', email: 'u1@sowaka.local' }, { name: '', email: 'x@y.z' }, { name: 'No Mail', email: 'nomail' }, { name: 'Gita Again', email: 'GITA@sowaka.local' }, { name: 'Other Co', email: 'x1@elsewhere.local' }] });
    const outcomes = (up.body.results ?? []).map((r: any) => r.outcome).join();
    check('a sheet: added, already here, two invalid, twice in the sheet, in use elsewhere', up.status === 200 && up.body.added === 1 && outcomes === 'added,already,invalid,invalid,duplicate,elsewhere', outcomes);
    check('the answer says nobody is emailed here (this run allows no company email)', up.body.emailing === false);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const mails = lifecycleOutbox().filter((mail) => mail.org === ORG);
    check('one welcome mail was written, to the one person added, and held back by the allowlist', mails.length === 1 && mails[0].to === 'gita@sowaka.local' && mails[0].subject === "You're invited to Sowaka Test's Secret Santa" && mails[0].suppressed === true && mails[0].html.includes('Hi Gita,') && mails[0].html.includes('₹1,000'));
    const gita = await users().findOne({ email: 'gita@sowaka.local' });
    check('the new person is an account at the company, with the phone', gita?.org === ORG && gita?.phone === '9000000001' && gita?.role === 'employee');

    // ------------------------------------------------------------ HR removes someone
    console.log('\nremoving someone');
    const rowIn = (body: any, id: string) => body.people?.find((p: any) => p.userId === id);
    const invitable = (await hr('GET', '/invites')).body.count;
    const r3 = await hr('POST', '/people/u3/remove');
    check('HR removes someone who had not answered: listed as removed', r3.status === 200 && rowIn(r3.body, 'u3')?.state === 'removed');
    check('removed: no poster, no Secret Santa on the page, cannot join', (await home('u3')).body.santa === null && (await page('GET', 'state', 'u3')).body.event === null && (await page('POST', 'join', 'u3')).status === 403);
    check('removed: left out of the invites', (await hr('GET', '/invites')).body.count === invitable - 1);
    const r2 = await hr('POST', '/people/u2/remove');
    check('removing someone who joined: removed, no longer counted as in', rowIn(r2.body, 'u2')?.state === 'removed' && (await santaMembers().findOne({ userId: 'u2' }))?.state === 'out' && (await page('GET', 'state', 'u1')).body.joined === 1);
    const b2 = await hr('POST', '/people/u2/add-back');
    check('add back: not joining, and they can join again', rowIn(b2.body, 'u2')?.state === 'out' && (await page('POST', 'join', 'u2')).body.me?.state === 'in');
    check('someone at another company cannot be removed', (await hr('POST', '/people/x1/remove')).status === 404 && (await users().findOne({ userId: 'x1' }))?.secretSantaRemoved === undefined);
    const again3 = await hr('POST', '/people', { rows: [{ name: 'Back Again', email: 'u3@sowaka.local' }] });
    check('in a sheet again: added back', again3.body.results?.[0]?.outcome === 'already' && again3.body.results?.[0]?.message === 'Added back' && rowIn(await hr('GET', '').then((r) => r.body), 'u3')?.state === 'none');

    // ------------------------------------------------------------ groups
    console.log('\ngroups');
    const g1 = await hr('PUT', '/people/u1/group', { group: '  Gurgaon   office ' });
    check('HR sets a group: tidied, on the row', g1.status === 200 && rowIn(g1.body, 'u1')?.group === 'Gurgaon office');
    check('with a group set, the card shows the rings of who joined', Array.isArray(g1.body.rings) && g1.body.rings.length > 0);
    const g2 = await hr('POST', '/people', { rows: [{ name: 'Bala', email: 'u2@sowaka.local', group: 'Noida office' }, { name: 'Hari', email: 'hari@sowaka.local', group: 'Noida office' }] });
    const hari = await users().findOne({ email: 'hari@sowaka.local' });
    check('a sheet with a Group column: sets it on someone already here, and on someone new', g2.body.results?.[0]?.message === 'Group set' && rowIn(await hr('GET', '').then((r) => r.body), 'u2')?.group === 'Noida office' && hari?.secretSantaGroup === 'Noida office');
    const cleared = await hr('PUT', '/people/u1/group', { group: '' });
    check('an empty group takes it away', rowIn(cleared.body, 'u1')?.group === '' && (await users().findOne({ userId: 'u1' }))?.secretSantaGroup === undefined);
    check('someone at another company cannot be given a group', (await hr('PUT', '/people/x1/group', { group: 'X' })).status === 404);
    await hr('PUT', '/people/u2/group', { group: '' });
    await users().deleteOne({ email: 'hari@sowaka.local' });
    await companies().updateOne({ id: ORG }, { $set: { 'features.secretSantaPeople': false } });
    forgetSantaSwitches();
    check('without the people switch a sheet is refused', (await hr('POST', '/people', { rows: [{ name: 'A', email: 'a@b.co' }] })).status === 403 && (await hr('GET', '')).body.canAddPeople === false);

    // ------------------------------------------------------------ email by the company's own record
    console.log('\nemail allowed by the company record');
    check('off the server list and with no record: not allowed', !(await orgEmailAllowedNow(ORG)) && !orgEmailAllowed(ORG) && !(await isAllowedRecipient('u1@sowaka.local')));
    await companies().updateOne({ id: ORG }, { $set: { emailAllowed: true } });
    await refreshEmailOrgs(true);
    check('with emailAllowed on its record: allowed, for that company only', orgEmailAllowed(ORG) && (await isAllowedRecipient('u1@sowaka.local')) && !orgEmailAllowed(OFF) && !(await isAllowedRecipient('x1@elsewhere.local')) && !(await isAllowedRecipient('nobody@nowhere.test')));
    await companies().updateOne({ id: ORG }, { $unset: { emailAllowed: '' } });
    await refreshEmailOrgs(true);
    check('taken off the record: not allowed again', !orgEmailAllowed(ORG) && !(await isAllowedRecipient('u1@sowaka.local')));

    // ------------------------------------------------------------ a company made for Secret Santa alone
    console.log('\na company made for Secret Santa alone');
    let refused = '';
    await createSantaCompany({ id: 'acme', name: 'Acme Ltd', admin: { name: 'Asha Rao', email: 'asha@acme.test' }, by: 'check' }).catch((error) => { refused = String(error.message); });
    check('refused while there is no default shift template to start from', /no default shift template/.test(refused) && (await companies().countDocuments({ id: 'acme' })) === 0);
    await companies().insertOne({ id: 'sowakahq', name: 'SOWAKA', appUpdate: { optional: { ios: '1.4.0', android: '1.4.0' } } } as never);
    await getDb().collection('shift_templates').insertOne({ org: 'sowakahq', name: 'General', active: true, isDefault: true, assignedUserIds: ['someone'], punchFormat: 'In-app punch in', policy: { startTime: '09:00', endTime: '18:00' } });
    await appPages().insertOne({ key: 'games-home', version: 1, html: '<html></html>', enabledOrgs: [ORG] } as never);
    const madeCo = await createSantaCompany({ id: 'acme', name: 'Acme Ltd', admin: { name: 'Asha Rao', email: 'Asha@Acme.test', phone: '98765 43210' }, note: 'team of 40', by: 'check' });
    const acme = await companies().findOne({ id: 'acme' });
    check('the company: Secret Santa with people from a sheet, Sowaka branding, email allowed, the games, marked as a trial', acme?.name === 'Acme Ltd' && acme.features?.secretSanta === true && acme.features?.secretSantaPeople === true && acme.features?.sowakaLogo === true && acme.emailAllowed === true && acme.enabledTabs?.includes('games') === true && acme.enabledGames?.includes(SANTA_GAME_KEY) === true && acme.enabledGames?.includes('odd-one-out') === true && acme.trial?.kind === 'secret-santa' && acme.trial.contact.email === 'asha@acme.test' && acme.trial.note === 'team of 40');
    const acmeAdmin = await users().findOne({ email: 'asha@acme.test' });
    check('its admin: a dashboard admin at that company, active', madeCo.admin.email === 'asha@acme.test' && acmeAdmin?.org === 'acme' && acmeAdmin.dashboardAccess === true && acmeAdmin.dashboardAdmin === true && acmeAdmin.lifecycleStatus === 'active' && acmeAdmin.phone === '98765 43210');
    const acmeTemplates = await getDb().collection('shift_templates').find({ org: 'acme' }).toArray();
    check('its own default shift template, copied with nobody assigned', acmeTemplates.length === 1 && acmeTemplates[0].isDefault === true && acmeTemplates[0].name === 'General' && acmeTemplates[0].assignedUserIds.length === 0 && acmeTemplates[0].policy.startTime === '09:00');
    check('the Games tab page is on for it', (await appPages().findOne({ key: 'games-home' }))?.enabledOrgs.includes('acme') === true);
    refused = '';
    await createSantaCompany({ id: 'acme', name: 'Again', admin: { name: 'B', email: 'b@acme.test' }, by: 'check' }).catch((error) => { refused = String(error.message); });
    const taken = await createSantaCompany({ id: 'acme2', name: 'Acme Two', admin: { name: 'Asha', email: 'asha@acme.test' }, by: 'check' }).then(() => '', (error) => String(error.message));
    check('the same id, or an admin email already in use, is refused and nothing is left behind', /already exists/.test(refused) && /already has an account/.test(taken) && (await companies().countDocuments({ id: 'acme2' })) === 0);
    await refreshEmailOrgs(true);
    forgetSantaSwitches();
    tokens.asha = await session(acmeAdmin!.userId);
    const acmeCard = await hr('GET', '', undefined, 'asha');
    check('its admin opens the card: on, may add people, herself the only person', acmeCard.status === 200 && acmeCard.body.on === true && acmeCard.body.canAddPeople === true && acmeCard.body.people.length === 1);
    clearLifecycleOutbox();
    const acmeUp = await hr('POST', '/people', { rows: [{ name: 'Rahul Mehta', email: 'rahul@acme.test' }] }, 'asha');
    await new Promise((resolve) => setTimeout(resolve, 300));
    const acmeMails = lifecycleOutbox().filter((mail) => mail.org === 'acme');
    check('a person she adds is emailed (the company is allowed email), before any budget or date is set', acmeUp.body.added === 1 && acmeUp.body.emailing === true && acmeMails.length === 1 && acmeMails[0].to === 'rahul@acme.test' && acmeMails[0].suppressed === false && acmeMails[0].subject === "You're invited to Acme Ltd's Secret Santa" && !acmeMails[0].html.includes('Gifts are up to'));
    check('sign-in codes may be mailed to that company', await isAllowedRecipient('rahul@acme.test'));
    // The fixed sign-in code, by the company's own record.
    const signIn = async (email: string, otp: string) => {
      await fetch(`${BASE}/auth/request-otp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) });
      return (await fetch(`${BASE}/auth/verify-otp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, otp }) })).status;
    };
    check('123456 is refused at a company without the flag', (await signIn('rahul@acme.test', '123456')) === 401);
    await companies().updateOne({ id: 'acme' }, { $set: { fixedSignInCode: true } });
    forgetFixedCodeOrgs();
    check('with fixedSignInCode: 123456 signs in anyone at that company, a person HR added included', (await signIn('rahul@acme.test', '123456')) === 200 && (await signIn('asha@acme.test', '123456')) === 200);
    check('a wrong code is still refused there, and 123456 is still refused elsewhere', (await signIn('rahul@acme.test', '654321')) === 401 && (await signIn('u1@sowaka.local', '123456')) === 401);
    // One account shared at a demo: a 123456 sign-in must not spend the code someone else is typing from their email.
    const verifyOnly = (email: string, otp: string) =>
      fetch(`${BASE}/auth/verify-otp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, otp }) }).then((r) => r.status);
    await otpChallenges().deleteMany({ email: 'rahul@acme.test' });
    check('123456 signs in with no code requested at all', (await verifyOnly('rahul@acme.test', '123456')) === 200);
    await fetch(`${BASE}/auth/request-otp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'rahul@acme.test' }) });
    const mailed = await otpChallenges().findOne({ email: 'rahul@acme.test' });
    check('a 123456 sign-in leaves the mailed code in place', (await verifyOnly('rahul@acme.test', '123456')) === 200 && (await otpChallenges().countDocuments({ email: 'rahul@acme.test', otpHash: mailed?.otpHash })) === 1);
    await companies().updateOne({ id: 'acme' }, { $unset: { fixedSignInCode: '' } });
    forgetFixedCodeOrgs();
    check('taken off: refused again', (await signIn('rahul@acme.test', '123456')) === 401);
    await otpChallenges().deleteMany({ email: 'rahul@acme.test' });
    check('and with no code requested, the old answer', (await verifyOnly('rahul@acme.test', '123456')) === 400);
    const listed = await santaCompanies();
    check('the record lists it with its contact and accounts', listed.length === 1 && listed[0].id === 'acme' && listed[0].contact.name === 'Asha Rao' && listed[0].accounts === 2 && listed[0].on === true && listed[0].emailAllowed === true);

    // ------------------------------------------------------------ too few at closing time
    console.log('\nclosing with too few');
    await santaEvents().updateOne({ org: ORG, active: true }, { $set: { closesAt: new Date(Date.now() - 1000) } });
    const short = await page('GET', 'state', 'u1');
    check('two people at closing time: no draw, the page is told', short.body.event.status === 'short' && short.body.match === null);
    check('joining after the close is refused', (await page('POST', 'join', 'u3')).status === 409);
    check('no poster while it is closed without a draw', (await home('u1')).body.santa === null);
    const reopened = await hr('PUT', '/event', { budget: 1000, closesAt, giftDay });
    check('HR moves the closing time: open again, wishlists kept', reopened.body.event.status === 'open' && (await page('GET', 'state', 'u1')).body.me.picks.length === 2);

    // ------------------------------------------------------------ the draw
    console.log('\nthe draw');
    await page('POST', 'join', 'u3');
    await page('POST', 'join', 'u4');
    await page('POST', 'wishlist', 'u4', { picks: ['voucher'], customs: [], note: 'Anything green' });
    await page('POST', 'leave', 'u5');
    const drawn = await hr('POST', '/draw');
    check('HR draws now: names drawn', drawn.status === 200 && drawn.body.event.status === 'drawn' && drawn.body.event.wishlistOpen === false);
    check('after the draw nobody can be removed', (await hr('POST', '/people/u5/remove')).status === 409);
    check('after the draw groups cannot change', (await hr('PUT', '/people/u5/group', { group: 'Late' })).status === 409);
    const members = await santaMembers().find({ state: 'in' }).toArray();
    const gives = new Map(members.map((mb) => [mb.userId, mb.giftTo]));
    check('all 4 who joined give to one of the 4, nobody to themselves, everyone gets one', gives.size === 4 && [...gives].every(([giver, to]) => !!to && to !== giver && gives.has(to)) && new Set(gives.values()).size === 4);
    check('whoever said no has no match', !(await santaMembers().findOne({ userId: 'u5' }))?.giftTo);
    const mine = await page('GET', 'state', 'u1');
    const to = gives.get('u1')!;
    const toUser = team.find((p) => p.userId === to)!;
    check('the page gets their colleague: name, team, wishes and note', mine.body.event.status === 'drawn' && mine.body.match?.name === toUser.name && mine.body.match?.team === `${toUser.department} team` && Array.isArray(mine.body.match?.wishes));
    const giverOfU4 = [...gives].find(([, receiver]) => receiver === 'u4')![0];
    const forU4 = (await page('GET', 'state', giverOfU4)).body.match;
    check('wishes arrive as names (Gift card) with the note', forU4.wishes.length === 1 && forU4.wishes[0].name === 'Gift card' && forU4.note === 'Anything green');
    check('poster: drawn, not yet opened', (await home('u1')).body.santa?.phase === 'drawn' && (await home('u1')).body.santa?.opened === false);
    check('poster: nothing for those who did not join', (await home('u5')).body.santa === null && (await home('hr')).body.santa === null);
    check('the page tells someone who did not join nothing about matches', (await page('GET', 'state', 'u5')).body.match === null);
    check('the wishlist is locked', (await page('POST', 'wishlist', 'u1', { picks: ['food'] })).status === 409 && (await page('POST', 'leave', 'u1')).status === 409);
    check('unwrapping is recorded once', (await page('POST', 'opened', 'u1')).status === 200 && (await page('GET', 'state', 'u1')).body.me.opened === true && (await home('u1')).body.santa?.opened === true);
    check('drawing twice is refused', (await hr('POST', '/draw')).status === 409);
    const matches = await hr('GET', '/matches');
    check('HR can open the matches: 4 pairs by name', matches.status === 200 && matches.body.matches.length === 4 && matches.body.matches.every((mt: any) => mt.giver !== mt.receiver));
    const later = indiaDay(new Date(Date.now() + 9 * 86_400_000));
    const moved = await hr('PUT', '/event', { budget: 300, closesAt: new Date(Date.now() + 86_400_000), giftDay: later });
    check('after the draw only the gift day moves', moved.body.event.giftDay === later && moved.body.event.budget === 1000 && moved.body.event.status === 'drawn');

    // ------------------------------------------------------------ the demo reset
    console.log('\nthe demo reset');
    check('Reset demo is refused without the switch, and not offered', (await hr('POST', '/demo-reset')).status === 403 && (await hr('GET', '')).body.demo === false);
    await santaMembers().updateMany({ userId: { $in: ['u2', 'u3'] } }, { $set: { demo: true } });
    await companies().updateOne({ id: ORG }, { $set: { 'features.secretSantaDemo': true } });
    forgetSantaSwitches();
    check('with the switch it is offered', (await hr('GET', '')).body.demo === true);
    const before = await santaEvents().findOne({ org: ORG, active: true });
    const wishesU2 = (await santaMembers().findOne({ userId: 'u2' }))?.picks.length ?? 0;
    const reset = await hr('POST', '/demo-reset');
    const st = (id: string) => reset.body.people.find((p: any) => p.userId === id)?.state;
    check('reset: open again, names not drawn, wishlist closes in two days', reset.status === 200 && reset.body.event.status === 'open' && reset.body.event.wishlistOpen === true && reset.body.event.drawnAt === null && Math.abs(Date.parse(reset.body.event.closesAt) - Date.now() - 2 * 86_400_000) < 60_000 && reset.body.event.id === before?.id);
    check('the demo people stay joined with their wishlists; their match and opened marks are gone', st('u2') === 'in' && st('u3') === 'in' && (await santaMembers().findOne({ userId: 'u2' }))?.picks.length === wishesU2 && (await santaMembers().countDocuments({ demo: true, $or: [{ giftTo: { $exists: true } }, { openedAt: { $exists: true } }] })) === 0);
    check('everyone else is back to not answered, their wishlist gone', st('u1') === 'none' && st('u4') === 'none' && (await santaMembers().countDocuments({ userId: { $in: ['u1', 'u4', 'u5'] } })) === 0);
    check('the gift day is kept when it is still after the new closing day', reset.body.event.giftDay === before?.giftDay || reset.body.event.giftDay > indiaDay(new Date(Date.now() + 2 * 86_400_000)));
    await page('POST', 'join', 'u1');
    check('after a reset someone can join and draw again with the demo people', (await hr('POST', '/draw')).status === 200 && (await santaMembers().countDocuments({ giftTo: { $exists: true } })) === 3);
    await companies().updateOne({ id: ORG }, { $unset: { 'features.secretSantaDemo': '' } });
    forgetSantaSwitches();

    // ------------------------------------------------------------ gift day and after
    console.log('\ngift day and after');
    await santaEvents().updateOne({ org: ORG, active: true }, { $set: { giftDay: indiaDay(new Date()) } });
    check('poster on gift day', (await home('u1')).body.santa?.phase === 'giftday');
    await santaEvents().updateOne({ org: ORG, active: true }, { $set: { giftDay: indiaDay(new Date(Date.now() - 86_400_000)) } });
    check('the poster is gone the day after; the page still shows the match', (await home('u1')).body.santa === null && !!(await page('GET', 'state', 'u1')).body.match);
    const ended = await hr('POST', '/end');
    check('HR ends it: back to no event, on the page too', ended.body.event === null && (await page('GET', 'state', 'u1')).body.event === null);
    check('its rows are kept', (await santaEvents().countDocuments({ org: ORG })) === 1 && (await santaMembers().countDocuments({})) === 3);  // 5 before the demo reset cleared u1, u4, u5; u1 joined again
    const again = await hr('PUT', '/event', { budget: 500, closesAt, giftDay });
    check('a new one can be set up after', again.status === 200 && again.body.event.status === 'open' && again.body.people.every((p: any) => p.state === 'none'));

    // ------------------------------------------------------------ the demo company: a new event starts with its demo colleagues
    console.log('\na new demo event');
    await users().insertMany([person('d1', 'Priya Shah', 'Design'), person('d2', 'Karan Joshi', 'Sales'), person('d3', 'Leela Iyer', 'Tech'), person('d4', 'Load Test 9', 'Tech')].map((u) => ({ ...u, email: `${u.userId}@sowaka.test` })) as User[]);
    await hr('POST', '/end');
    await companies().updateOne({ id: ORG }, { $set: { 'features.secretSantaDemo': true } });
    forgetSantaSwitches();
    const demoEvent = await hr('PUT', '/event', { budget: 500, closesAt, giftDay });
    const joinedDemo = demoEvent.body.people.filter((p: any) => p.state === 'in');
    check('a new event at the demo company starts with its demo colleagues joined, each with a wishlist in budget', demoEvent.status === 200 && joinedDemo.map((p: any) => p.name).sort().join() === 'Karan Joshi,Leela Iyer,Priya Shah' && joinedDemo.every((p: any) => p.wishes >= 3 && p.note));
    const demoGifts = (await santaMembers().find({ demo: true, eventId: demoEvent.body.event.id }).toArray()).flatMap((m) => m.picks);
    check('their gifts fit the budget; test fixtures and dashboard users are left out', demoGifts.length > 0 && demoGifts.every((id) => giftsForBudget(500).some((g) => g.id === id)) && !joinedDemo.some((p: any) => /Load Test|Hema/.test(p.name)));
    check('so names can be drawn straight away', (await hr('POST', '/draw')).status === 200);
    await companies().updateOne({ id: ORG }, { $unset: { 'features.secretSantaDemo': '' } });
    forgetSantaSwitches();

    // ------------------------------------------------------------ a late window after the draw
    console.log('\na late window after the draw');
    const ringOk = async (eventId: string) => {
      const rows = await santaMembers().find({ eventId, state: 'in' }).toArray();
      const givers = rows.map((m) => m.userId).sort().join();
      const receivers = rows.map((m) => m.giftTo ?? '').sort().join();
      return rows.every((m) => m.giftTo && m.giftTo !== m.userId) && givers === receivers;
    };
    const lateRound = async (late: string[], openFirst: string[]) => {
      await hr('POST', '/end');
      await hr('PUT', '/event', { budget: 500, closesAt, giftDay });
      for (const who of ['u1', 'u2', 'u3']) await page('POST', 'join', who);
      await hr('POST', '/draw');
      for (const who of openFirst) await page('POST', 'opened', who);
      const ev = (await santaEvents().findOne({ org: ORG, active: true }))!;
      await santaEvents().updateOne({ id: ev.id }, { $set: { lateUntil: new Date(Date.now() + 3_600_000) } });
      const before = new Map((await santaMembers().find({ eventId: ev.id }).toArray()).map((m) => [m.userId, m.giftTo]));
      for (const who of late) await page('POST', 'join', who);
      return { ev, before };
    };
    const { ev: lateEv, before: firstGifts } = await lateRound([], ['u1']);
    const notDrawn = await page('GET', 'state', 'u4');
    check('someone not drawn sees it open until the late window closes', notDrawn.body.event.status === 'open' && Date.parse(notDrawn.body.event.closesAt) > Date.now() && notDrawn.body.match === null);
    check('their poster says join', (await home('u4')).body.santa?.phase === 'join');
    check('they can join and save a wishlist', (await page('POST', 'join', 'u4')).status === 200 && (await page('POST', 'wishlist', 'u4', { picks: ['food'] })).status === 200);
    const drawnView = await page('GET', 'state', 'u1');
    check('someone drawn still sees their match, and their wishlist stays locked', drawnView.body.event.status === 'drawn' && !!drawnView.body.match && (await page('POST', 'wishlist', 'u1', { picks: ['food'] })).status === 409 && (await page('POST', 'leave', 'u2')).status === 409);
    await page('POST', 'join', 'u5');
    await page('POST', 'join', 'd1');
    await santaEvents().updateOne({ id: lateEv.id }, { $set: { lateUntil: new Date(Date.now() - 1000) } });
    const afterLate = await page('GET', 'state', 'u4');
    const rows = await santaMembers().find({ eventId: lateEv.id, state: 'in' }).toArray();
    const lateSet = new Set(['u4', 'u5', 'd1']);
    check('when it closes the late joiners are drawn among themselves', afterLate.body.event.status === 'drawn' && !!afterLate.body.match && rows.filter((m) => lateSet.has(m.userId)).every((m) => lateSet.has(m.giftTo!)));
    check('nobody drawn first changes, and everyone gives once and gets once', ['u1', 'u2', 'u3'].every((u) => rows.find((m) => m.userId === u)?.giftTo === firstGifts.get(u)) && (await ringOk(lateEv.id)));
    check('after it nobody new can join', (await page('POST', 'join', 'd2')).status === 409 && (await page('GET', 'state', 'd2')).body.event.status === 'drawn');

    const { ev: smallEv, before: smallGifts } = await lateRound(['u4'], ['u1', 'u2']);
    await santaEvents().updateOne({ id: smallEv.id }, { $set: { lateUntil: new Date(Date.now() - 1000) } });
    await page('GET', 'state', 'u4');
    const small = await santaMembers().find({ eventId: smallEv.id, state: 'in' }).toArray();
    const giftOf = (u: string) => small.find((m) => m.userId === u)?.giftTo;
    check('one late joiner goes in after the one who has not unwrapped', giftOf('u3') === 'u4' && giftOf('u4') === smallGifts.get('u3') && giftOf('u1') === smallGifts.get('u1') && giftOf('u2') === smallGifts.get('u2') && (await ringOk(smallEv.id)));
  } finally {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    try {
      await getDb().dropDatabase();
    } catch {
      /* not connected */
    }
    await closeDb();
  }
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
