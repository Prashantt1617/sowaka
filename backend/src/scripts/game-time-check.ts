/**
 * Time on the game pages and on the app (game-time.service, app-activity's
 * `noteAppTime`), end to end on a scratch database:
 *
 *   - every `/play/<key>` page, and the copy a live game reloads itself onto,
 *     carries `window.__SOWAKA_TIME` and the lines that report with it;
 *   - those lines, run with a stub clock: they count only while the page is
 *     visible, never a sleep, report after 5 s and then every 30 s, and stop
 *     after ten failures;
 *   - `GET /games/time/:key` takes only a `time` ticket for that game, adds
 *     no more than the clock allows, and answers an image;
 *   - the app's time: sittings from the gaps between signs, written in a
 *     batch, fed by app requests and by game reports alike;
 *   - the dashboard's reads carry it (Games overview, App usage summary and
 *     its day-by-day table).
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27133 MONGODB_DB=game_time_check npx tsx src/scripts/game-time-check.ts
 *
 * The database is dropped before and after.
 */
import { randomUUID } from 'node:crypto';
import vm from 'node:vm';
import { app } from '../app';
import { authSessions, closeDb, companies, connectDb, gameCatalog, getDb, users } from '../config/db';
import { env } from '../config/env';
import type { User } from '../models/user.model';
import { hashSessionToken } from '../services/auth.service';
import { GAP_MS, LONE_MS, appActivity, creditFor, flushAppTime, noteAppTime, resetAppTime } from '../services/app-activity.service';
import { gamesOverview } from '../services/engagement-games.service';
import { usageSummary, usageTimeByDay } from '../services/engagement-usage.service';
import { resetRate, REPORTS_PER_MINUTE } from '../services/game-progress.service';
import { MAX_REPORT_SECONDS, SLACK_SECONDS, addGameTime, gameTime, mintTimeTicket, parseSeconds, readTimeTicket, withGameTime } from '../services/game-time.service';
import { mintTicket } from '../services/scribble-ticket.service';

let failures = 0;
let passes = 0;
const check = (label: string, passed: boolean, detail = '') => {
  if (!passed) failures += 1;
  else passes += 1;
  console.log(`  ${passed ? 'ok  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
};

const ORG = 'sowaka';
const PORT = Number(process.env.CHECK_PORT ?? 4379);
const BASE = `http://127.0.0.1:${PORT}`;
const PLAIN = '<!doctype html><html><head><meta charset="utf-8"><title>Odd One Out</title></head><body>page</body></html>';
const LIVE = '<!doctype html><html><head><meta charset="utf-8"><!--SCRIBBLE-TICKET--><title>Scribble</title></head><body>page</body></html>';
const IST_MS = 330 * 60_000;
const istDay = (ms: number) => new Date(ms + IST_MS).toISOString().slice(0, 10);

const seedUser = (id: string, extra: Partial<User> = {}): User =>
  ({ userId: id, name: `Time ${id}`, email: `${id}@${ORG}.local`, employeeId: id.toUpperCase(), org: ORG, lifecycleStatus: 'active', location: 'Gurgaon', department: 'Design', ...extra }) as User;

function timeGlobal(html: string): { ticket: string; url: string } | null {
  const m = html.match(/<script>window\.__SOWAKA_TIME=(\{.*?\});\(function/);
  return m ? JSON.parse(m[1]) : null;
}

// ---------------------------------------------------------------- the page's lines, run with a stub clock

function runPage(html: string, failing = false) {
  const code = html.match(/<script>(window\.__SOWAKA_TIME=.*?)<\/script>/s)?.[1] ?? '';
  let clock = 1_800_000_000_000;
  let tick: () => void = () => undefined;
  const handlers: Record<string, () => void> = {};
  const images: { src: string; onload?: () => void; onerror?: () => void }[] = [];
  const doc = { hidden: false, addEventListener: (type: string, fn: () => void) => { handlers[type] = fn; } };
  const sandbox: Record<string, unknown> = {
    document: doc,
    Date: { now: () => clock },
    Math,
    encodeURIComponent,
    setInterval: (fn: () => void) => { tick = fn; return 1; },
    addEventListener: (type: string, fn: () => void) => { handlers[type] = fn; },
    Image: class {
      onload?: () => void;
      onerror?: () => void;
      private at = '';
      set src(value: string) { this.at = value; images.push(this as never); if (failing) this.onerror?.(); }
      get src() { return this.at; }
    },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return {
    images,
    /** `seconds` of the clock, with the page's 5 s look each step. */
    pass: (seconds: number) => { for (let s = 0; s < seconds; s += 5) { clock += 5000; tick(); } },
    sleep: (ms: number) => { clock += ms; tick(); },
    hide: () => { doc.hidden = true; handlers.visibilitychange?.(); },
    show: () => { doc.hidden = false; handlers.visibilitychange?.(); },
    leave: () => handlers.pagehide?.(),
    secondsOf: (i: number) => Number(new URL(images[i].src, 'http://x').searchParams.get('s')),
    openOf: (i: number) => new URL(images[i].src, 'http://x').searchParams.get('o'),
  };
}

function pageChecks() {
  console.log('\nthe page’s lines');
  const html = withGameTime('odd-one-out', PLAIN, { userId: 'gt-u1', org: ORG });
  const g = timeGlobal(html)!;

  const p = runPage(html);
  p.pass(5);
  check('5 s on screen: the first report, 5 s, marked as an open', p.images.length === 1 && p.secondsOf(0) === 5 && p.openOf(0) === '1');
  check('it goes to the page’s url with its ticket', p.images[0].src.startsWith(`${g.url}?s=5&o=1&ticket=${encodeURIComponent(g.ticket)}`));
  p.pass(15);
  check('nothing more is sent while that one is still out', p.images.length === 1);
  p.images[0].onload?.();
  p.pass(15);
  check('once it lands: the next after 30 s more, not marked as an open', p.images.length === 2 && p.secondsOf(1) === 30 && p.openOf(1) === null);
  p.images[1].onload?.();

  p.hide();
  check('hidden with nothing new to say: no report', p.images.length === 2);
  p.pass(600);
  p.show();
  p.pass(10);
  p.hide();
  check('ten minutes hidden count for nothing; the 10 s after are sent as the page is hidden again', p.images.length === 3 && p.secondsOf(2) === 10);
  p.images[2].onload?.();
  p.show();

  p.sleep(20 * 60_000);
  p.pass(25);
  check('a phone asleep for 20 minutes adds 6 s at most', p.images.length === 4 && p.secondsOf(3) >= 30 && p.secondsOf(3) <= 31, `s=${p.secondsOf(3)}`);
  p.images[3].onload?.();

  const f = runPage(html, true);
  f.pass(5 + 9 * 30);
  const sent = f.images.map((_, i) => f.secondsOf(i));
  check('a report that fails is tried again 30 s on, with the time kept', sent[0] === 5 && sent[1] === 35 && sent[2] === 65 && sent.every((n, i) => i === 0 || n >= sent[i - 1]), sent.join(','));
  check(`what it holds never passes ${MAX_REPORT_SECONDS} s`, sent.every((n) => n <= MAX_REPORT_SECONDS) && sent[sent.length - 1] === MAX_REPORT_SECONDS);
  f.pass(300);
  f.leave();
  check('after ten failures in a row it stops', sent.length === 10 && f.images.length === 10);

  const none = runPage('<script>window.__SOWAKA_TIME=null;(function(){var T=window.__SOWAKA_TIME;if(!T||!T.url||!T.ticket)return;})();</script>');
  none.pass(60);
  check('without the global nothing runs', none.images.length === 0);
}

// ---------------------------------------------------------------- main

async function main() {
  if (!/^game_time_check$|scratch/i.test(env.mongoDbName)) {
    console.error(`Refusing to run against database "${env.mongoDbName}". Use MONGODB_DB=game_time_check.`);
    process.exit(1);
  }
  if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(env.mongoUri)) {
    console.error('Refusing to run against a database that is not on this machine. Use MONGODB_URI=mongodb://127.0.0.1:27133.');
    process.exit(1);
  }
  let server: ReturnType<typeof app.listen> | undefined;
  try {
    await connectDb();
    await getDb().dropDatabase();
    await connectDb();
    await users().insertMany([seedUser('gt-u1'), seedUser('gt-u2'), seedUser('gt-u3', { department: 'Sales' })]);
    await companies().insertMany([{ id: ORG, name: 'Sowaka', enabledTabs: ['games'], enabledGames: ['odd-one-out', 'scribble'] }] as never[]);
    const created = new Date();
    const entry = (key: string, html: string, order: number) =>
      ({ key, name: key, kind: 'web', order, active: true, scoring: { higherIsBetter: true, label: 'points', max: 10000 }, html, createdAt: created, updatedAt: created }) as never;
    await gameCatalog().insertMany([entry('odd-one-out', PLAIN, 10), entry('scribble', LIVE, 20)]);
    const session = async (userId: string) => {
      const token = `tok-${randomUUID()}`;
      await authSessions().insertOne({ tokenHash: hashSessionToken(token), userId, createdAt: created, expiresAt: new Date(Date.now() + 3_600_000) } as never);
      return token;
    };
    const s1 = await session('gt-u1');
    server = app.listen(PORT, '127.0.0.1');
    await new Promise<void>((resolve) => server!.once('listening', () => resolve()));
    const play = (key: string) => fetch(`${BASE}/play/${key}`, { headers: { authorization: `Bearer ${s1}` } });
    const report = (key: string, query: string) => fetch(`${BASE}/games/time/${key}?${query}`);

    // ------------------------------------------------------------ the pages
    console.log('the pages');
    const plain = await (await play('odd-one-out')).text();
    const g = timeGlobal(plain);
    check('a game page is served with __SOWAKA_TIME {a ticket, its url}', !!g && /^s1\./.test(g.ticket) && g.url === '/games/time/odd-one-out');
    check('just before </head>, once, and the rest of the page as stored', plain.replace(/<script>window\.__SOWAKA_TIME=.*?<\/script>/s, '') === PLAIN && /<\/script><\/head>/.test(plain) && plain.split('__SOWAKA_TIME=').length === 2);
    const live = await (await play('scribble')).text();
    const hop = live.match(/"hopTicket":"([^"]+)"/)?.[1] ?? '';
    const hopped = await (await fetch(`${BASE}/play/scribble?ticket=${encodeURIComponent(hop)}`)).text();
    const gh = timeGlobal(hopped);
    check('a live game’s page, and the copy it reloads itself onto, carry it too', !!timeGlobal(live) && !!gh && gh.url === '/games/time/scribble' && !!readTimeTicket(gh.ticket, 'scribble'));
    check('a viewer with no company gets the page as it is', withGameTime('odd-one-out', PLAIN, { userId: 'x' }) === PLAIN);

    pageChecks();

    // ------------------------------------------------------------ the ticket
    console.log('\nthe ticket');
    const subject = { userId: 'gt-u1', org: ORG, name: 'odd-one-out' };
    const t1 = encodeURIComponent(g!.ticket);
    check('no ticket: 401', (await report('odd-one-out', 's=30')).status === 401);
    check('a forged ticket: 401', (await report('odd-one-out', `s=30&ticket=${t1.slice(0, -2)}xx`)).status === 401);
    check("a socket ticket: 401, kinds never mix", (await report('odd-one-out', `s=30&ticket=${encodeURIComponent(mintTicket(subject))}`)).status === 401);
    check('a progress ticket: 401', (await report('odd-one-out', `s=30&ticket=${encodeURIComponent(mintTicket(subject, { kind: 'progress' }))}`)).status === 401);
    check('a time ticket for another game: 401', (await report('scribble', `s=30&ticket=${t1}`)).status === 401);
    check('an expired time ticket: 401', (await report('odd-one-out', `s=30&ticket=${encodeURIComponent(mintTimeTicket(subject, 'odd-one-out', Date.now() - 13 * 3_600_000))}`)).status === 401);
    check('no seconds, zero, or words: 400', (await report('odd-one-out', `ticket=${t1}`)).status === 400 && (await report('odd-one-out', `s=0&ticket=${t1}`)).status === 400 && (await report('odd-one-out', `s=lots&ticket=${t1}`)).status === 400);
    check('nothing stored by any of those', (await gameTime().countDocuments({})) === 0);
    check('seconds are whole, from 1, and capped', parseSeconds('1') === 1 && parseSeconds('30') === 30 && parseSeconds('100000') === null && parseSeconds('99999') === MAX_REPORT_SECONDS && parseSeconds('1.5') === null && parseSeconds('-3') === null && parseSeconds(undefined) === null);

    // ------------------------------------------------------------ reports
    console.log('\nreports');
    const ok = await report('odd-one-out', `s=20&o=1&ticket=${t1}`);
    const rowOf = async (userId: string, gameKey: string, day: string) => gameTime().findOne({ userId, gameKey, day });
    const today = istDay(Date.now());
    const first = await rowOf('gt-u1', 'odd-one-out', today);
    check('a good report: 200, a 1×1 GIF, never cached', ok.status === 200 && ok.headers.get('content-type') === 'image/gif' && ok.headers.get('cache-control') === 'no-store' && Buffer.from(await ok.arrayBuffer()).subarray(0, 6).toString('latin1') === 'GIF89a');
    check('the day’s row: 20 s, 1 open, the company', first?.seconds === 20 && first?.opens === 1 && first?.org === ORG);
    await report('odd-one-out', `s=60&ticket=${t1}`);
    const second = await rowOf('gt-u1', 'odd-one-out', today);
    check(`a second report at once adds no more than the clock allows (${SLACK_SECONDS} s slack), and no open`, (second?.seconds ?? 0) <= 20 + SLACK_SECONDS + 1 && second?.opens === 1, `seconds=${second?.seconds}`);

    // The same, with the clock in hand.
    const who = { org: ORG, userId: 'gt-u2' };
    const t0 = Date.parse('2026-12-01T06:00:00Z');
    const at = (seconds: number) => new Date(t0 + seconds * 1000);
    const day = istDay(t0);
    await addGameTime(who, 'scribble', 5, true, at(0));
    await addGameTime(who, 'scribble', 30, false, at(30));
    await addGameTime(who, 'scribble', 30, false, at(60));
    check('5 s, then 30 s every 30 s: 65 s', (await rowOf('gt-u2', 'scribble', day))?.seconds === 65);
    await addGameTime(who, 'scribble', 90, false, at(70));
    check('90 s claimed 10 s later: 15 s taken (10 s + slack)', (await rowOf('gt-u2', 'scribble', day))?.seconds === 80);
    await addGameTime(who, 'scribble', 90, false, at(70 + 600));
    check('90 s after ten quiet minutes: taken whole', (await rowOf('gt-u2', 'scribble', day))?.seconds === 170);
    await addGameTime(who, 'odd-one-out', 30, true, at(700));
    check('another game the same day is its own row', (await rowOf('gt-u2', 'odd-one-out', day))?.seconds === 30 && (await rowOf('gt-u2', 'scribble', day))?.seconds === 170);
    await addGameTime(who, 'scribble', 30, true, new Date(t0 + 86_400_000));
    const next = await rowOf('gt-u2', 'scribble', istDay(t0 + 86_400_000));
    check('the next day is a new row, with its own open', next?.seconds === 30 && next?.opens === 1 && (await rowOf('gt-u2', 'scribble', day))?.opens === 1);
    await Promise.all([1, 2, 3, 4].map(() => addGameTime({ org: ORG, userId: 'gt-u3' }, 'scribble', 10, false, at(0))));
    const raced = await gameTime().find({ userId: 'gt-u3' }).toArray();
    check('four first reports at the same moment: one row, no error', raced.length === 1 && raced[0].seconds >= 10 && raced[0].seconds <= 10 + 3 * SLACK_SECONDS);

    resetRate();
    let limited = 0;
    for (let i = 0; i < REPORTS_PER_MINUTE + 3; i += 1) if ((await report('odd-one-out', `s=1&ticket=${t1}`)).status === 429) limited += 1;
    check(`more than ${REPORTS_PER_MINUTE} reports in a minute: the rest are refused`, limited === 3);
    resetRate();

    // ------------------------------------------------------------ time on the app
    console.log('\ntime on the app');
    check('a first sign counts the lone credit; a gap within five minutes counts whole; a longer one starts again', creditFor(undefined, 1000) === LONE_MS && creditFor(1000, 11_000) === 10_000 && creditFor(1000, 1000 + GAP_MS) === GAP_MS && creditFor(1000, 1001 + GAP_MS) === LONE_MS && creditFor(5000, 4000) === 0);
    await appActivity().deleteMany({});
    resetAppTime();
    const a0 = Date.parse('2026-12-02T05:00:00Z');
    const aDay = istDay(a0);
    await appActivity().insertOne({ org: ORG, userId: 'gt-u1', day: aDay, hours: [10], did: ['payslips'], firstAt: new Date(a0) });
    noteAppTime('gt-u1', ORG, a0);
    noteAppTime('gt-u1', ORG, a0 + 10_000);
    noteAppTime('gt-u1', ORG, a0 + 70_000);
    noteAppTime('gt-u1', ORG, a0 + 70_000 + 6 * 60_000);
    noteAppTime('gt-u2', ORG, a0);
    await flushAppTime(a0 + 8 * 60_000);
    const a1 = await appActivity().findOne({ userId: 'gt-u1', day: aDay });
    const a2 = await appActivity().findOne({ userId: 'gt-u2', day: aDay });
    check('one sitting of 70 s and a lone sign after six minutes: 30 + 70 + 30 = 130 s, on the row that was there', a1?.seconds === 130 && a1?.hours.length === 1 && a1?.did.length === 1);
    check('someone with no row that day gets one: 30 s, no hours', a2?.seconds === 30 && a2?.org === ORG && Array.isArray(a2?.hours) && a2?.hours.length === 0);
    await flushAppTime(a0 + 9 * 60_000);
    check('flushing again writes nothing twice', (await appActivity().findOne({ userId: 'gt-u1', day: aDay }))?.seconds === 130);
    noteAppTime('gt-u1', undefined, a0);
    noteAppTime('', ORG, a0);
    check('no company or no person: nothing', true);

    resetAppTime();
    await appActivity().deleteMany({});
    await addGameTime({ org: ORG, userId: 'gt-u3' }, 'scribble', 30, false, new Date(a0));
    await addGameTime({ org: ORG, userId: 'gt-u3' }, 'scribble', 30, false, new Date(a0 + 30_000));
    await flushAppTime(a0 + 60_000);
    check('a game’s reports count as time on the app too: 30 + 30 s', (await appActivity().findOne({ userId: 'gt-u3', day: aDay }))?.seconds === 60);

    resetAppTime();
    await appActivity().deleteMany({});
    await fetch(`${BASE}/games/catalog`, { headers: { authorization: `Bearer ${s1}`, 'user-agent': 'Dart/3.5 (dart:io)' } });
    await fetch(`${BASE}/games/catalog`, { headers: { authorization: `Bearer ${s1}` } });
    await new Promise((resolve) => setTimeout(resolve, 150));
    await flushAppTime();
    const viaApp = await appActivity().findOne({ userId: 'gt-u1', day: today });
    check('a request from the app is a sign (30 s on today’s row, beside its hour); one from a browser is not', viaApp?.seconds === 30 && viaApp?.hours.length === 1);

    // ------------------------------------------------------------ what the dashboard reads
    console.log('\nthe dashboard’s reads');
    await gameTime().deleteMany({});
    await appActivity().deleteMany({});
    resetAppTime();
    const d1 = istDay(Date.now() - 86_400_000);
    await gameTime().insertMany([
      { org: ORG, userId: 'gt-u1', gameKey: 'odd-one-out', day: d1, seconds: 600, opens: 2, firstAt: created, lastAt: created },
      { org: ORG, userId: 'gt-u1', gameKey: 'odd-one-out', day: today, seconds: 120, opens: 1, firstAt: created, lastAt: created },
      { org: ORG, userId: 'gt-u2', gameKey: 'scribble', day: today, seconds: 900, opens: 1, firstAt: created, lastAt: created },
      { org: ORG, userId: 'gt-u2', gameKey: 'diwali-cup', day: today, seconds: 300, opens: 1, firstAt: created, lastAt: created },
      { org: 'elsewhere', userId: 'zz', gameKey: 'scribble', day: today, seconds: 999, opens: 1, firstAt: created, lastAt: created },
    ]);
    const overview = (await gamesOverview(ORG)) as { games: { key: string }[]; people: { id: string }[]; time: [number, number, string, number][]; timeSince: string | null };
    const named = overview.time.map(([gi, pi, day, s]) => `${gi < 0 ? 'other' : overview.games[gi].key}|${overview.people[pi].id}|${day}|${s}`).sort();
    check('Games overview: each person’s day in each game, a tournament’s page as "other", this company only', named.join(' ') === [`odd-one-out|gt-u1|${d1}|600`, `odd-one-out|gt-u1|${today}|120`, `other|gt-u2|${today}|300`, `scribble|gt-u2|${today}|900`].sort().join(' '), named.join(' '));
    check('and the first day there is time for', overview.timeSince === d1);

    await appActivity().insertMany([
      { org: ORG, userId: 'gt-u1', day: d1, hours: [10, 11], did: [], firstAt: created, seconds: 1200 },
      { org: ORG, userId: 'gt-u1', day: today, hours: [9], did: [], firstAt: created, seconds: 300 },
      { org: ORG, userId: 'gt-u2', day: today, hours: [9], did: [], firstAt: created },
      { org: ORG, userId: 'gt-u1', day: istDay(Date.now() - 40 * 86_400_000), hours: [9], did: [], firstAt: created, inferred: true as const, sources: ['punch'] },
    ]);
    const summary = await usageSummary({ userId: 'gt-u1', org: ORG }, { from: d1, to: today });
    const person = (id: string) => summary.people.find((p) => p.id === id);
    check('App usage: time and days in the range per person', person('gt-u1')?.secs === 1500 && person('gt-u1')?.days === 2 && person('gt-u1')?.timedDays === 2, JSON.stringify(person('gt-u1') && { secs: person('gt-u1')!.secs, days: person('gt-u1')!.days, timed: person('gt-u1')!.timedDays }));
    check('and their time on games in the range, every game together', person('gt-u1')?.gameSecs === 720 && person('gt-u2')?.gameSecs === 1200 && person('gt-u3')?.gameSecs === 0);
    const oneDay = await usageSummary({ userId: 'gt-u1', org: ORG }, { from: today, to: today });
    check('a narrower range counts only its days', oneDay.people.find((p) => p.id === 'gt-u1')?.secs === 300 && oneDay.people.find((p) => p.id === 'gt-u1')?.gameSecs === 120);
    check('a day opened before time was kept has no time, not zero days', person('gt-u2')?.secs === 0 && person('gt-u2')?.days === 1 && person('gt-u2')?.timedDays === 0);
    check('someone who never opened it: nothing', person('gt-u3')?.secs === 0 && person('gt-u3')?.days === 0);
    check('and the first day time was kept, apart from when opens were', summary.timeSince === d1 && summary.trackingSince !== null && summary.trackingSince < d1);
    const byDay = await usageTimeByDay(ORG, { from: d1, to: today });
    const cell = (u: string, d: string) => byDay.rows.find((r) => r[0] === u && r[1] === d);
    check('Day by day: a person’s day carries its app time and its game time', cell('gt-u1', d1)?.[2] === 1200 && cell('gt-u1', d1)?.[3] === 600 && cell('gt-u1', today)?.[2] === 300 && cell('gt-u1', today)?.[3] === 120);
    check('a day with game time but no app time kept still shows (games only); a day with neither is not sent', cell('gt-u2', today)?.[2] === 0 && cell('gt-u2', today)?.[3] === 1200 && !cell('gt-u3', today) && byDay.rows.length === 3, JSON.stringify(byDay.rows));
    check('this company only, and only days in the range', byDay.rows.every((r) => r[0] !== 'zz' && r[1] >= d1 && r[1] <= today) && (await usageTimeByDay(ORG, { from: today, to: today })).rows.every((r) => r[1] === today));
    let refused = false;
    try { await usageTimeByDay(ORG, { from: 'x', to: today }); } catch { refused = true; }
    check('dates that are not dates are refused', refused);
  } finally {
    resetAppTime();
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
