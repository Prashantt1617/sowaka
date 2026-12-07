/**
 * How long each person had each game's page on screen, per day (IST), for the
 * dashboard's Engagement › Games.
 *
 * Nothing else the server keeps says this: a play is only the moment a game
 * finished (engagement-games.service), and a solo round that beat nothing
 * leaves no row at all. So every game page is served with a few lines that
 * count the seconds it is visible and report them about every half minute
 * (`withGameTime`, put in by `/play/<key>` and the tournament's link, never
 * stored in the catalog: no page is edited or uploaded for this).
 *
 * The report is an image's URL, `GET /games/time/<key>?s=<seconds>&ticket=`,
 * because inside the app a page may open no connection, only load images
 * (the same road Meow's level takes). The `time` ticket says who, and which
 * game: it does nothing else, so a copy in a proxy's log is worth nothing.
 *
 * What a page claims is bounded by the clock: one report adds at most
 * `MAX_REPORT_SECONDS`, and never more than the time since that person's last
 * report for that game. One row per person per game per day.
 */
import type { Collection } from 'mongodb';
import { getDb } from '../config/db';
import { logger } from '../utils/logger';
import { noteAppTime } from './app-activity.service';
import { mintTicket, verifyTicket } from './scribble-ticket.service';

export interface GameTimeDay {
  org: string;
  userId: string;
  /** The catalog key of the page: 'meowdoku', 'pool', 'diwali-cup' (a tournament's own page). */
  gameKey: string;
  /** YYYY-MM-DD, IST. */
  day: string;
  /** Seconds the page was on screen. */
  seconds: number;
  /** Times the page was opened. */
  opens: number;
  firstAt: Date;
  lastAt: Date;
}

/** The most one report may add: the page reports every 30 s, and a late one is still believed up to here. */
export const MAX_REPORT_SECONDS = 90;
/** Slack on "no more than the time since the last report": clocks and the network are not exact. */
export const SLACK_SECONDS = 5;

const IST_OFFSET_MS = 330 * 60_000;
const istDay = (at: Date) => new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

let indexed: Promise<unknown> | null = null;
export function gameTime(): Collection<GameTimeDay> {
  const col = getDb().collection<GameTimeDay>('game_time');
  if (!indexed) {
    indexed = Promise.all([
      col.createIndex({ userId: 1, day: 1, gameKey: 1 }, { unique: true }),
      // Engagement › Games reads a company's days.
      col.createIndex({ org: 1, day: 1 }),
    ]).catch((error) => {
      indexed = null;
      logger.warn('game_time indexes not created', { error: String(error) });
    });
  }
  return col;
}

// ---------------------------------------------------------------- the ticket

/** A `time` ticket for one person and one game: the game's key rides where other tickets carry a name. */
export function mintTimeTicket(viewer: { userId: string; org: string }, gameKey: string, now?: number): string {
  return mintTicket({ userId: viewer.userId, org: viewer.org, name: gameKey }, { kind: 'time', now });
}

/** Who a `time` ticket is for, provided it is for this game. */
export function readTimeTicket(raw: unknown, gameKey: string, now?: number): { userId: string; org: string } | null {
  const verdict = verifyTicket(raw, 'time', now);
  if (!verdict.ok || verdict.ticket.name !== gameKey) return null;
  return { userId: verdict.ticket.userId, org: verdict.ticket.org };
}

/** Seconds as reported: a whole number from 1 up, capped at MAX_REPORT_SECONDS; else null. */
export function parseSeconds(raw: unknown): number | null {
  const text = typeof raw === 'string' ? raw.trim() : typeof raw === 'number' ? String(raw) : '';
  if (!/^\d{1,5}$/.test(text)) return null;
  const n = Number(text);
  return n >= 1 ? Math.min(n, MAX_REPORT_SECONDS) : null;
}

// ---------------------------------------------------------------- writing

/**
 * Adds a report to the person's day in that game, in one write. The row's own
 * `lastAt` bounds it: `seconds` grows by what was reported, but never by more
 * than the time since the last report (plus a little slack), so reports sent
 * faster than the clock add nothing. The first report of a day has no last
 * one and is taken as it is (already capped by `parseSeconds`).
 */
export async function addGameTime(
  who: { org: string; userId: string },
  gameKey: string,
  seconds: number,
  opened: boolean,
  now = new Date(),
): Promise<void> {
  const day = istDay(now);
  const sinceLast = { $add: [{ $divide: [{ $subtract: [now, '$lastAt'] }, 1000] }, SLACK_SECONDS] };
  const allowed = {
    $cond: [{ $eq: [{ $type: '$lastAt' }, 'date'] }, { $max: [0, { $min: [seconds, { $floor: sinceLast }] }] }, seconds],
  };
  const write = () =>
    gameTime().updateOne(
      { userId: who.userId, day, gameKey },
      [
        {
          $set: {
            org: who.org,
            seconds: { $add: [{ $ifNull: ['$seconds', 0] }, allowed] },
            opens: { $add: [{ $ifNull: ['$opens', 0] }, opened ? 1 : 0] },
            firstAt: { $ifNull: ['$firstAt', now] },
            lastAt: now,
          },
        },
      ],
      { upsert: true },
    );
  try {
    await write();
  } catch (error) {
    // Two first reports of a day racing to make the row: the loser finds it there.
    if ((error as { code?: number })?.code !== 11000) throw error;
    await write();
  }
  // A game on screen is the app in use, and the app itself asks the server nothing meanwhile.
  noteAppTime(who.userId, who.org, now.getTime());
}

// ---------------------------------------------------------------- the page's part

/** A JavaScript literal safe inside a `<script>` element (`<` can never close it). */
const scriptJson = (value: unknown) =>
  JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/**
 * What the page runs. Every 5 s it adds the time since its last look, while
 * the page is visible, and never more than 6 s for one look: a phone that
 * slept, or an app sent to the background, adds nothing for the gap. It
 * reports after the first 5 s on screen (so a short visit counts, with `o=1`
 * for "opened"), then every 30 s, and once more as the page is hidden. A
 * report that fails is kept for the next, 30 s on; after ten failures in a
 * row (the ticket has expired, the phone has been offline five minutes) it
 * stops for that visit.
 */
const PAGE_SCRIPT = `(function(){var T=window.__SOWAKA_TIME;if(!T||!T.url||!T.ticket)return;
var acc=0,last=Date.now(),first=true,fails=0,busyAt=0,wait=0;
function look(){var n=Date.now(),d=n-last;last=n;if(!document.hidden&&d>0)acc=Math.min(acc+Math.min(d,6000),${MAX_REPORT_SECONDS}000);}
function send(){var n=Date.now();if(fails>=10||(busyAt&&n-busyAt<20000))return;var s=Math.floor(acc/1000);if(s<1)return;busyAt=n;var o=first;
try{var i=new Image();i.onload=function(){busyAt=0;fails=0;first=false;acc=Math.max(0,acc-s*1000);};i.onerror=function(){busyAt=0;fails++;wait=Date.now()+30000;};
i.src=T.url+'?s='+s+(o?'&o=1':'')+'&ticket='+encodeURIComponent(T.ticket)+'&_='+n;}catch(e){busyAt=0;fails++;}}
setInterval(function(){look();if(Date.now()>=wait&&acc>=(first?5000:30000))send();},5000);
document.addEventListener('visibilitychange',function(){look();if(document.hidden)send();});
window.addEventListener('pagehide',function(){look();send();});})();`;

/**
 * The page with its time report in it, just before `</head>`: the ticket for
 * this person and game, where to report, and the few lines that do. A viewer
 * with no company gets the page as it is.
 */
export function withGameTime(gameKey: string, html: string, viewer: { userId: string; org?: string }): string {
  if (!viewer.org || !viewer.userId) return html;
  const payload = { ticket: mintTimeTicket({ userId: viewer.userId, org: viewer.org }, gameKey), url: `/games/time/${encodeURIComponent(gameKey)}` };
  const script = `<script>window.__SOWAKA_TIME=${scriptJson(payload)};${PAGE_SCRIPT}</script>`;
  const head = html.search(/<\/head>/i);
  return head >= 0 ? html.slice(0, head) + script + html.slice(head) : script + html;
}

/** A 1×1 transparent GIF: what a report is answered with, so the page's image loads and it knows the report landed. */
export const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

// ---------------------------------------------------------------- reading

/** How far back the Games page reads time: a little over a year of days. */
export const TIME_DAYS = 400;

/** A company's game time, one row per person per game per day, for the last `TIME_DAYS` days. */
export function gameTimeRows(org: string, now = new Date()): Promise<Pick<GameTimeDay, 'userId' | 'gameKey' | 'day' | 'seconds'>[]> {
  const from = istDay(new Date(now.getTime() - TIME_DAYS * 86_400_000));
  return gameTime()
    .find({ org, day: { $gte: from }, seconds: { $gt: 0 } }, { projection: { _id: 0, userId: 1, gameKey: 1, day: 1, seconds: 1 } })
    .batchSize(10_000)
    .toArray();
}
