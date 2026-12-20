/**
 * Dashboard › Engagement, worked out ahead of HR.
 *
 * Every four minutes, for each company with someone on the dashboard, the
 * views the Engagement pages open with are worked out again and kept in the
 * engagement cache (five minutes), so HR's first open is served from memory
 * instead of seconds of queries:
 *   - App usage: the summary, "when" and the trend by date, for the last 30
 *     days ending today (IST), no department or location chosen: the page's
 *     own defaults (AppUsage.tsx, usage/trend.tsx), asked with the same
 *     arguments the dashboard sends, so the cache key is the same;
 *   - Games, Contests and the Engagement plan, which take no arguments.
 *
 * One company at a time, a page at a time, a pause between companies, and a
 * round is skipped while the last one is still going, so the warm-up never
 * adds more than one page's queries to the cluster at once. Companies are
 * those with an active dashboard user who is not a hidden support account,
 * leaving out ENGAGEMENT_WARM_SKIP_ORGS (test and demo companies).
 */
import { users } from '../config/db';
import { logger } from '../utils/logger';
import { refreshEngagement } from './engagement-cache';
import { listContests } from './engagement-contests.service';
import { gamesOverview } from './engagement-games.service';
import { planFor } from './engagement-plan.service';
import { usageSummary, usageTrend, usageWhen } from './engagement-usage.service';
import { attendanceReport } from './attendance-report.service';
import { listOutOfLocationForAdmin } from './attendance.service';
import { payCycleForAdmin, warmPunchLog } from './punch-log.service';
import { refreshSwr } from './swr-cache';
import { warmLifecycle } from './lifecycle/warm';
import { warmTimeOfficeLists } from './timeOfficeLists';
import { takePaceStats, yieldToLive } from './background-pace';
import { warmErp } from './erp-warm';

const ROUND_MS = 4 * 60_000;
/** After the server starts, so boot is not slowed by it. */
const FIRST_ROUND_MS = 30_000;
/** Between one company and the next, at the least. */
const BETWEEN_ORGS_MS = 2_000;
/** And at the most: the companies are spread over this share of the round, not run back to back. */
const MAX_BETWEEN_ORGS_MS = 15_000;
const SPREAD_SHARE = 0.4;
const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

/** Companies not to warm (none by default: Sowaka and Sowaka Demo are opened in demos); `ENGAGEMENT_WARM_SKIP_ORGS` (comma-separated) sets the list. */
const DEFAULT_SKIP: string[] = [];
const skipOrgs = (): Set<string> => {
  const raw = process.env.ENGAGEMENT_WARM_SKIP_ORGS;
  const list = raw === undefined ? DEFAULT_SKIP : raw.split(',').map((s) => s.trim()).filter(Boolean);
  return new Set(list);
};

let timer: NodeJS.Timeout | undefined;
let running: Promise<void> | null = null;
let stopped = true;
/** Set by `stopEngagementWarmup`: a round under way stops after the page it is on. */
let stopping = false;

const istToday = () => new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const pause = (ms: number) => new Promise<void>((resolve) => {
  const t = setTimeout(resolve, ms);
  t.unref();
});

/** Companies with an active dashboard user who is not a hidden support account. */
export async function orgsToWarm(): Promise<string[]> {
  const orgs = await users().distinct('org', {
    dashboardAccess: true,
    lifecycleStatus: { $nin: ['offboarded', 'terminated'] },
    hiddenFromDirectory: { $ne: true },
  });
  const skip = skipOrgs();
  return (orgs as unknown[])
    .filter((o): o is string => typeof o === 'string' && o.length > 0 && !skip.has(o) && !/scratch|test/i.test(o))
    .sort();
}

/**
 * One company's default views, one after another, each through the page's own
 * function with the dashboard's own arguments. Returns how long each took.
 */
export async function warmOrg(org: string): Promise<Record<string, number | string>> {
  const to = istToday();
  const from = addDays(to, -29);
  const steps: [string, () => Promise<unknown>][] = [
    // `userId` is not part of the summary's key; the dashboard's own caller has one.
    ['summary', () => usageSummary({ userId: '', org }, { from, to })],
    // URLSearchParams sends these exactly so: dept=All&loc=All, gran=date.
    ['when', () => usageWhen(org, { from, to, dept: 'All', loc: 'All' })],
    ['trend', () => usageTrend(org, { gran: 'date', from, to, dept: 'All', loc: 'All' })],
    ['games', () => gamesOverview(org)],
    ['contests', () => listContests(org)],
    ['plan', () => planFor(org)],
  ];
  const took: Record<string, number | string> = {};
  for (const [name, ask] of steps) {
    if (stopping) break;
    // Live requests first (background-pace.ts).
    await yieldToLive(() => stopping);
    const t0 = Date.now();
    try {
      await refreshEngagement(ask);
      took[name] = Date.now() - t0;
    } catch (error) {
      took[name] = `failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200);
    }
  }
  return took;
}

/**
 * The Time office pages an org's HR opens, worked out again so they answer at once:
 * Punch log (today, this month, this pay cycle), the attendance report behind it and
 * the Company calendar (the same ranges), and this month's out-of-location list.
 * Run as one of the org's dashboard users who sees everyone; skipped without one.
 */
export async function warmTimeOffice(org: string): Promise<Record<string, number | string>> {
  const viewer = await users().findOne(
    { org, dashboardAccess: true, lifecycleStatus: { $nin: ['offboarded', 'terminated'] }, $or: [{ dashboardAdmin: true }, { dashboardTabs: { $exists: false } }] },
    { projection: { _id: 0, userId: 1 } },
  );
  const took: Record<string, number | string> = {};
  if (!viewer) return took;
  const who = viewer.userId;
  const today = istToday();
  const month = { from: `${today.slice(0, 8)}01`, to: today };
  const ranges: Record<string, { from: string; to: string }> = { today: { from: today, to: today }, month };
  try {
    const cycle = (await payCycleForAdmin(who, today)).current;
    if (cycle && (cycle.from !== month.from || (cycle.to < today ? cycle.to : today) !== today)) {
      ranges.cycle = { from: cycle.from, to: cycle.to < today ? cycle.to : today };
    }
  } catch { /* no usable pay cycle: today and the month only */ }
  const steps: [string, () => Promise<unknown>][] = [];
  for (const [name, r] of Object.entries(ranges)) {
    steps.push([`punches-${name}`, () => warmPunchLog(who, org, r.from, r.to)]);
    steps.push([`report-${name}`, () => attendanceReport(who, r, { refresh: true })]);
  }
  steps.push(['ool-month', () => refreshSwr(org, 'ool', month, () => listOutOfLocationForAdmin(who, month.from, month.to))]);
  // Corrections, Leave requests, Overtime and Feedback (timeOfficeLists.ts), read as the same viewer.
  steps.push(['lists', () => warmTimeOfficeLists(org, who, () => stopping)]);
  for (const [name, ask] of steps) {
    if (stopping) break;
    await yieldToLive(() => stopping);
    const t0 = Date.now();
    try {
      await ask();
      took[name] = Date.now() - t0;
    } catch (error) {
      took[name] = `failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200);
    }
  }
  return took;
}

async function round(opts: { spread?: boolean } = {}): Promise<void> {
  const t0 = Date.now();
  const orgs = await orgsToWarm();
  const perOrg: Record<string, Record<string, number | string>> = {};
  // Spread over the round rather than one company straight after another: the cluster's bandwidth is
  // shared with every live request. The boot round (`warmEngagementNow`) is not: nothing is waiting on it
  // but the deploy, and the process is not taking traffic yet.
  const between = opts.spread === false
    ? BETWEEN_ORGS_MS
    : Math.min(MAX_BETWEEN_ORGS_MS, Math.max(BETWEEN_ORGS_MS, Math.floor((ROUND_MS * SPREAD_SHARE) / Math.max(1, orgs.length))));
  takePaceStats();
  for (const [i, org] of orgs.entries()) {
    if (stopping) break;
    if (i > 0) await pause(between);
    perOrg[org] = { ...(await warmOrg(org)), ...(await warmTimeOffice(org)), ...(await warmLifecycle(org, () => stopping)), ...(await warmErp(org, () => stopping)) };
  }
  // `waited`: how often and how long the steps held back for live requests.
  logger.info('Engagement warm-up', { orgs: orgs.length, ms: Date.now() - t0, waited: takePaceStats(), boot: opts.spread === false, perOrg });
}

/**
 * One round straight away, companies back to back: what a new process runs before it says it is
 * ready (server.ts, readiness.ts), so the first HR page after a blue/green switch is served warm.
 * Joins the round already running rather than starting a second.
 */
export async function warmEngagementNow(): Promise<void> {
  if (running) return running;
  stopping = false;
  running = round({ spread: false })
    .catch((error) => logger.error('Engagement warm-up failed', {}, error))
    .finally(() => {
      running = null;
    });
  return running;
}

function schedule(ms: number): void {
  timer = setTimeout(() => {
    if (stopped) return;
    if (running) {
      // The last round is still going (a slow cluster): skip this one.
      logger.info('Engagement warm-up skipped: the last round is still running');
    } else {
      running = round()
        .catch((error) => logger.error('Engagement warm-up failed', {}, error))
        .finally(() => {
          running = null;
        });
    }
    schedule(ROUND_MS);
  }, ms);
  timer.unref();
}

export function startEngagementWarmup(): void {
  if (!stopped) return;
  stopped = false;
  stopping = false;
  schedule(FIRST_ROUND_MS);
  logger.info('Engagement warm-up started', { everyMinutes: ROUND_MS / 60_000 });
}

/** Stops the timer; a round under way stops after the page it is on. Resolves once it has. */
export async function stopEngagementWarmup(): Promise<void> {
  stopped = true;
  stopping = true;
  if (timer) clearTimeout(timer);
  timer = undefined;
  await running;
}
