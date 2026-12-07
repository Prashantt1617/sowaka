/**
 * A light record of who used the app, and when, for the dashboard's App usage
 * page. The app is not changed: the server notes the requests it already
 * makes. One row per person per day (IST):
 *
 *   - `hours`: the IST hours they used the app in, so "opened the app" and
 *     "when people open it" can be counted;
 *   - `did`: screens whose request only goes out when the person opens them
 *     (payslips, payroll's salary & tax, the tax declaration);
 *   - `seconds`: about how long they were on the app, from the gaps between
 *     its requests (`noteAppTime`).
 *
 * Only requests from the app count (its HTTP client says `Dart/…`); the HR
 * dashboard's and the games' web pages do not. Each person, hour and screen is
 * written at most once a day per server process: after that a request costs a
 * lookup in memory and nothing else. Nothing here can fail a request.
 */
import type { Request } from 'express';
import type { Collection } from 'mongodb';
import { getDb } from '../config/db';
import { logger } from '../utils/logger';

export type AppActivityScreen = 'payslips' | 'payroll' | 'taxdeclaration';

export interface AppActivityDay {
  org: string;
  userId: string;
  /** YYYY-MM-DD, IST. */
  day: string;
  /** IST hours (0–23) with at least one request from the app. */
  hours: number[];
  /**
   * Seconds on the app that day, estimated from its requests (see
   * `noteAppTime`). Missing on days before this was kept, and on estimated rows.
   */
  seconds?: number;
  did: AppActivityScreen[];
  firstAt: Date;
  /**
   * A day before tracking began, estimated from what the person did in the
   * app (punches, requests, posts, games…) by scripts/app-opens-backfill.
   * Such a row has no screens (`did` is empty) and its `hours` are the hours
   * of those actions, not of every request.
   */
  inferred?: true;
  /** On an estimated row: the signals behind it. */
  sources?: string[];
}

/** Requests that only go out when the person opens that screen. */
const SCREENS: { method: string; path: RegExp; screen: AppActivityScreen }[] = [
  { method: 'GET', path: /^\/payslips\/mine$/, screen: 'payslips' },
  { method: 'GET', path: /^\/payroll\/home$/, screen: 'payroll' },
  { method: 'GET', path: /^\/payroll\/tax-declaration$/, screen: 'taxdeclaration' },
];

let indexed: Promise<unknown> | null = null;
export function appActivity(): Collection<AppActivityDay> {
  const col = getDb().collection<AppActivityDay>('appActivity');
  if (!indexed) {
    indexed = Promise.all([
      col.createIndex({ userId: 1, day: 1 }, { unique: true }),
      col.createIndex({ org: 1, day: 1 }),
      // Engagement › App usage: an org's days for a set of people (a department, a location).
      col.createIndex({ org: 1, day: 1, userId: 1 }),
      // The last estimated day and the first tracked one, per org (App usage marks estimated days).
      col.createIndex({ org: 1, inferred: 1, day: 1 }),
    ]).catch((error) => {
      indexed = null;
      logger.warn('appActivity indexes not created', { error: String(error) });
    });
  }
  return col;
}

const IST_OFFSET_MS = 330 * 60_000;
function istParts(now: Date): { day: string; hour: number } {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return { day: ist.toISOString().slice(0, 10), hour: ist.getUTCHours() };
}

/** What this process has already written today: `userId|day|h12`, `userId|day|payslips`. */
const written = new Set<string>();
let writtenDay = '';

/** Whether a request came from the Sowaka app rather than a browser. */
export function fromApp(req: Pick<Request, 'header'>): boolean {
  return /^Dart\//.test(req.header('user-agent') ?? '');
}

/** Note this request against its person, if it came from the app. Fire and forget. */
export function noteAppRequest(req: Request, user: { userId: string; org?: string }): void {
  try {
    if (!user.org || !fromApp(req)) return;
    const now = new Date();
    noteAppTime(user.userId, user.org, now.getTime());
    const { day, hour } = istParts(now);
    if (day !== writtenDay) {
      written.clear();
      writtenDay = day;
    }
    const path = (req.originalUrl || req.url).split('?')[0].replace(/^\/api(?=\/)/, '');
    const screen = SCREENS.find((s) => s.method === req.method && s.path.test(path))?.screen;
    const hourKey = `${user.userId}|${day}|h${hour}`;
    const screenKey = screen ? `${user.userId}|${day}|${screen}` : '';
    const newHour = !written.has(hourKey);
    const newScreen = Boolean(screenKey) && !written.has(screenKey);
    if (!newHour && !newScreen) return;
    written.add(hourKey);
    if (screenKey) written.add(screenKey);
    const add: Record<string, unknown> = { hours: hour };
    if (newScreen) add.did = screen;
    void appActivity()
      .updateOne(
        { userId: user.userId, day },
        { $addToSet: add, $setOnInsert: { org: user.org, firstAt: now } },
        { upsert: true },
      )
      .catch((error) => {
        // Let the next request try again.
        written.delete(hourKey);
        if (screenKey) written.delete(screenKey);
        logger.warn('appActivity not written', { error: String(error) });
      });
  } catch {
    // Never in a request's way.
  }
}

// ---------------------------------------------------------------- time on the app (an estimate)

/**
 * About how long each person was on the app each day, without the app saying
 * so: the server only sees the app's requests, so it reads the time between
 * them. Two signs of the app in use (a request from the app, or a game page's
 * time report) no more than `GAP_MS` apart are one sitting, and the time
 * between them counts. A sign with nothing before it within the gap starts a
 * sitting and counts `LONE_MS`, which stands for the time after a sitting's
 * last request that nothing can see.
 *
 * It undercounts someone reading a screen that asks the server nothing for
 * longer than the gap. The exact figure needs the app to report when it comes
 * to the front and when it leaves, which is an app release.
 *
 * Kept in memory and written once a minute in one batch (`$inc` on the day's
 * row), and once more at shutdown: a crash loses at most that minute.
 */
export const GAP_MS = 5 * 60_000;
export const LONE_MS = 30_000;
const FLUSH_MS = 60_000;

/** Each person's last sign of use, by this process. */
const lastSign = new Map<string, number>();
/** Milliseconds not yet written, by `userId|day`. */
const owed = new Map<string, { org: string; userId: string; day: string; ms: number; firstAt: Date }>();
let flusher: NodeJS.Timeout | null = null;

/** How much one sign adds, given the one before it (ms; undefined when there was none). */
export function creditFor(previous: number | undefined, now: number): number {
  if (previous === undefined) return LONE_MS;
  const gap = now - previous;
  if (gap <= 0) return 0;
  return gap <= GAP_MS ? gap : LONE_MS;
}

/** Notes one sign that `userId` is on the app at `now`. Fire and forget; nothing here can fail a request. */
export function noteAppTime(userId: string, org: string | undefined, now = Date.now()): void {
  try {
    if (!org || !userId) return;
    const add = creditFor(lastSign.get(userId), now);
    lastSign.set(userId, Math.max(now, lastSign.get(userId) ?? 0));
    if (add <= 0) return;
    const at = new Date(now);
    const { day } = istParts(at);
    const key = `${userId}|${day}`;
    const held = owed.get(key);
    if (held) held.ms += add;
    else owed.set(key, { org, userId, day, ms: add, firstAt: at });
    if (!flusher) {
      flusher = setInterval(() => void flushAppTime(), FLUSH_MS);
      flusher.unref();
    }
  } catch {
    // Never in a request's way.
  }
}

/**
 * Writes what is owed, whole seconds only (the rest waits for the next
 * round), and forgets people who have been away longer than the gap. Called
 * every minute and at shutdown.
 */
export async function flushAppTime(now = Date.now()): Promise<void> {
  for (const [userId, at] of lastSign) if (now - at > GAP_MS) lastSign.delete(userId);
  const batch: { key: string; org: string; userId: string; day: string; seconds: number; firstAt: Date }[] = [];
  for (const [key, row] of owed) {
    const seconds = Math.floor(row.ms / 1000);
    if (seconds < 1) continue;
    row.ms -= seconds * 1000;
    batch.push({ key, org: row.org, userId: row.userId, day: row.day, seconds, firstAt: row.firstAt });
  }
  const today = istParts(new Date(now)).day;
  for (const [key, row] of owed) if (row.day !== today && row.ms < 1000) owed.delete(key);
  if (!batch.length) return;
  try {
    await appActivity().bulkWrite(
      batch.map((b) => ({
        updateOne: {
          filter: { userId: b.userId, day: b.day },
          update: { $inc: { seconds: b.seconds }, $setOnInsert: { org: b.org, firstAt: b.firstAt, hours: [], did: [] } },
          upsert: true,
        },
      })),
      { ordered: false },
    );
  } catch (error) {
    // The seconds that were not written go back, for the next round. A day's row made at the same
    // moment by the request's own write (a duplicate key) is the ordinary case and needs no word.
    const errors = (error as { writeErrors?: { index: number; code?: number }[] })?.writeErrors ?? [];
    const failed = new Set(errors.map((e) => e.index));
    const none = errors.length === 0;
    batch.forEach((b, i) => {
      if (!none && !failed.has(i)) return;
      const held = owed.get(b.key);
      if (held) held.ms += b.seconds * 1000;
      else owed.set(b.key, { org: b.org, userId: b.userId, day: b.day, ms: b.seconds * 1000, firstAt: b.firstAt });
    });
    if (none || errors.some((e) => e.code !== 11000)) {
      logger.warn('appActivity time not written; kept for the next round', { error: String(error), rows: none ? batch.length : failed.size });
    }
  }
}

/** For checks: forgets everything held in memory. */
export function resetAppTime(): void {
  lastSign.clear();
  owed.clear();
  if (flusher) clearInterval(flusher);
  flusher = null;
}
