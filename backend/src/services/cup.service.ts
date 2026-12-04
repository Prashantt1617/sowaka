/**
 * The Diwali Cup: the event, the draw, the runner that moves it along, the
 * matches as the players play them, and what each person's page shows. The
 * rules themselves (seeding, free passes, how a match is decided) are in
 * `cup-rules.ts`; bets and points are `cup-bets.service.ts`, which plugs in
 * through `cupHooks`.
 *
 * Nobody signs up: everyone active at the company is in, bar the people the
 * event leaves out (`excludeUserIds`, the Support account). Until the draw the
 * list is read live; the draw (when the lobby opens) fixes it.
 *
 * The page reaches this API with a signed ticket (`X-Cup-Ticket`), never the
 * session: from the Games tab after its one reload to `/play/diwali-cup?ticket=`
 * (as Scribble does), and from the feed post through a link of its own per
 * viewer (`/cup/<event>?ticket=`). Either way the ticket names one person at
 * one company, and the event must be that company's.
 *
 * Nothing happens while an event's switch (`active`) is off: the page says the
 * Cup is not on, and the runner leaves it alone. The runner moves only the
 * orgs `CUP_RUNNER_ORGS` allows (see `env.cupRunnerOrgs`); every move it makes
 * is an update conditional on what it read, so two runners on one database
 * never move a match twice.
 *
 * Live scores come a few times a second from each player. They are kept in
 * this process and written to the match at most every few seconds; the
 * pages read them from here. Production runs one instance.
 */
import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { Collection } from 'mongodb';
import { env } from '../config/env';
import { companies, connectMedia, gameCatalog, gameScores, getDb, users } from '../config/db';
import { copyKey } from './image-fit';
import { isConnectMediaKey, readConnectMedia } from './s3-connect-media.service';
import type { CupDecision, CupEntrant, CupKnightsResult, CupEvent, CupMatch, CupRound, CupBet, CupRun } from '../models/cup.model';
import { catalogScoreId } from '../models/game-catalog.model';
import type { User } from '../models/user.model';
import { hasAllDashboardTabs } from '../middleware/admin.middleware';
import { InFlight } from '../utils/inflight';
import { logger } from '../utils/logger';
import knightsBank from '../content/knights-boards.json';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { publicPageFor } from './game-catalog.service';
import { loadWordTripGame, type WtGame } from './cup-wordtrip-game';
import {
  WORD_TRIP,

  WT_DEFAULT_RULES,
  WT_REPLAY_SEC,
  WT_GRACE_SEC,
  WT_SPAN,
  watchBoardsFor,
  type WtBoardView,
  pickFreshSeed,
  reachedOf,
  stopsSeen,
  WT_LAG_SEC,
  lobbyPresent,
  attemptCapAt,
  bracketRoundName,
  firstNameOf,
  launchBoardOf,
  mayJoinAttempt,
  qualBest,
  qualifierCut,
  rankQualifier,
  type QualEntry,
  type QualResult,
  type QualStage,
  mayPlayWord,
  newRun,
  nextWordTripStep,
  playRunSkip,
  playRunWord,
  replayRun,
  runEndsSec,
  wordTimeOf,
  type WtBoards,
  type WtRules,
  type WtRun,
  type WtStop,
  KNIGHTS,
  buildDraw,
  buildPyramidDraw,
  cryptoRng,
  gridFor,
  isSolved,
  knightsBoardFor,
  newKnightsSeed,
  parseKnights,
  resignStep,
  rightOf,
  type KnightsBank,
  type KnightsBoard,
  matchLabel,
  mayJoin,
  mayScore,
  mayStartSolo,
  nextStep,
  parseRef,
  parseLiveBoard,
  parseScore,
  seedOrderOf,
  betterSeed,
  buildSpeedRounds,
  nodeRef,
  shuffle,
  speedOrder,
  type LiveBoard,
  type MatchStep,
} from './cup-rules';
import { newSeed } from './game-challenge-rules';
import { notifyUsers } from './notification.service';
import { closeTournamentLaunch } from './game-launch.service';
import { mintTicket, verifyTicket } from './scribble-ticket.service';
import { createCupTable, peekRoom, setPoolCupReporter } from './pool-room.service';
import { ownLeft } from './pool-rooms-engine';
import type { PoolRoom } from '../models/pool.model';

export class CupError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'CupError';
  }
}

export function cupEvents(): Collection<CupEvent> {
  return getDb().collection<CupEvent>('cup_events');
}
export function cupMatches(): Collection<CupMatch> {
  return getDb().collection<CupMatch>('cup_matches');
}
export function cupBets(): Collection<CupBet> {
  return getDb().collection<CupBet>('cup_bets');
}

/**
 * The indexes the Cup's queries would like. NOT called: the cluster is shared
 * with production, so indexes go in by hand once approved. Each collection
 * stays small (one event, a few hundred matches, a few thousand bets), so the
 * Cup works without them.
 */
export async function proposedCupIndexes(): Promise<void> {
  await cupEvents().createIndex({ id: 1 }, { unique: true });
  await cupEvents().createIndex({ org: 1, active: 1, lobbyAt: -1 });
  await cupMatches().createIndex({ id: 1 }, { unique: true });
  await cupMatches().createIndex({ eventId: 1, status: 1 });
  await cupBets().createIndex({ matchId: 1 });
  await cupBets().createIndex({ eventId: 1, userId: 1 });
  await cupRuns().createIndex({ eventId: 1 });
}

// ---------------------------------------------------------------- hooks for bets

/**
 * Where `cup-bets.service.ts` plugs in, by setting these when it loads. The
 * engine calls them after it has moved a match; a failure is logged and
 * never undoes the move. `state` adds the bet parts of a person's state.
 */
export const cupHooks: {
  onMatchDecided?: (match: CupMatch, event: CupEvent) => Promise<void>;
  onMatchReplayed?: (match: CupMatch, event: CupEvent) => Promise<void>;
  onMatchVoided?: (match: CupMatch, event: CupEvent, byUserId: string) => Promise<void>;
  state?: (viewer: CupViewer, event: CupEvent, current: { matchId: string; kind: 'betting' | 'live' } | null) => Promise<Record<string, unknown>>;
  /** What the viewer has to bet with: in the event's own wallet when it has one (`walletStart`), else their points. */
  balance?: (viewer: CupViewer, event?: CupEvent) => Promise<number>;
  /** Settles whatever a lost hook call left behind; the runner calls it every so often while bets are taken. */
  reconcile?: (eventId: string) => Promise<number>;
} = {};

const RECONCILE_EVERY_MS = 15_000;
const lastReconcile = new Map<string, number>();

async function hook(name: string, run: (() => Promise<void> | undefined) | undefined) {
  if (!run) return;
  try {
    await run();
  } catch (error) {
    logger.error('Cup hook failed', { hook: name }, error);
  }
}

// ---------------------------------------------------------------- who is asking

const INACTIVE = ['offboarded', 'terminated'] as User['lifecycleStatus'][];

export interface CupViewer {
  userId: string;
  name: string;
  org: string;
  /** May void a result: HR with the whole dashboard. */
  hr: boolean;
}

type ViewerRow = Pick<User, 'userId' | 'name' | 'org' | 'lifecycleStatus' | 'dashboardAccess' | 'dashboardAdmin' | 'dashboardTabs'>;
const viewerCache = new Map<string, { row: ViewerRow | null; at: number }>();

async function viewerRow(userId: string): Promise<ViewerRow | null> {
  const kept = viewerCache.get(userId);
  if (kept && Date.now() - kept.at < 60_000) return kept.row;
  const row = await users().findOne(
    { userId },
    { projection: { _id: 0, userId: 1, name: 1, org: 1, lifecycleStatus: 1, dashboardAccess: 1, dashboardAdmin: 1, dashboardTabs: 1 } },
  );
  if (viewerCache.size > 5000) viewerCache.clear();
  viewerCache.set(userId, { row, at: Date.now() });
  return row;
}

/**
 * The person a page's ticket names, provided they are still at the company
 * it was signed for. A ticket from another company, or someone who has left,
 * is refused.
 */
export async function viewerFromTicket(raw: unknown): Promise<CupViewer> {
  const verdict = verifyTicket(raw, 'ticket');
  if (!verdict.ok) throw new CupError(401, 'Close and reopen the tournament.');
  const row = await viewerRow(verdict.ticket.userId);
  if (!row || INACTIVE.includes(row.lifecycleStatus) || row.org !== verdict.ticket.org) {
    throw new CupError(401, 'Close and reopen the tournament.');
  }
  return { userId: row.userId, name: row.name, org: row.org, hr: row.dashboardAccess === true && hasAllDashboardTabs(row) };
}

// ---------------------------------------------------------------- the event in memory

/**
 * One event as this process holds it: the event, every match (refreshed each
 * second for the ones not yet decided), the live scores reported here, and a
 * revision that goes up with any change a page would draw.
 */
interface Runtime {
  event: CupEvent;
  matches: Map<string, CupMatch>;
  /** Live scores by `${matchId}:${attempt}:${userId}`. */
  live: Map<string, { score: number; at: number }>;
  /** Where each player is in the match's boards (memory only), by the same key: for viewers to draw both boards. */
  boards: Map<string, LiveBoard & { at: number }>;
  /** Knights only: each player's latest board (cells with a knight), by the same key; `solved` sticks once it was right. */
  knights: Map<string, { knights: number[]; at: number; solved?: boolean }>;
  /** Word Trip only: each player's stops as the server scored them, by the same key (written to the match every few seconds). */
  words: Map<string, WtMem>;
  /** Word Trip only: how many stops of each match in play have been shown, so a new stop's letters reach the pages at once. */
  wtShown: Map<string, number>;
  persisted: Map<string, number>;
  rev: number;
  refreshedAt: number;
  refreshing: Promise<Runtime | null> | null;
  shared?: { rev: number; count: number; json: string; current: CurrentStage | null; qual?: ReturnType<typeof qualifierView>; qualJson?: string };
  /** The qualifier's view changes by the clock alone at this time (a run's clock out, a window closing): a new revision then. */
  qualNextAt?: number;
  /** The company's name, for the page's header. */
  orgName?: string;
  standings?: { rev: number; rows: Standing[] };
  /** Everyone's photo address (null for none), for whoever is in the draw (or would be, before it). */
  photos?: { at: number; key: string; map: Map<string, string | null> };
  /** Goes up when anyone's photo address changes: a Word Trip page holding this one gets no photo map with its state. */
  photosRev?: number;
}

const runtimes = new Map<string, Runtime>();
const REFRESH_MS = 1000;

/**
 * The event's runtime. A page's request never waits on the database when
 * there is one already: an old one is answered from, and refreshed behind
 * it (a slow moment on the link must not hold every player's score up).
 * The runner asks for a `fresh` one, and waits.
 */
async function runtime(eventId: string, fresh = false): Promise<Runtime | null> {
  const kept = runtimes.get(eventId);
  if (kept && !fresh) {
    if (Date.now() - kept.refreshedAt >= REFRESH_MS) void refresh(eventId).catch((error) => logger.error('Cup refresh failed', { eventId }, error));
    return kept;
  }
  return refresh(eventId);
}

/** Which draw an event is on: none yet, or the one made at `drawnAt`. */
const drawKey = (event: Pick<CupEvent, 'drawnAt'>) => (event.drawnAt ? new Date(event.drawnAt).getTime() : 0);

const STUCK_MS = 15_000;
const refreshStarted = new Map<string, number>();

async function refresh(eventId: string): Promise<Runtime | null> {
  const kept = runtimes.get(eventId);
  if (kept?.refreshing && Date.now() - (refreshStarted.get(eventId) ?? 0) < STUCK_MS) return kept.refreshing;
  refreshStarted.set(eventId, Date.now());
  const load = (async () => {
    // When this read began: a match written while it runs is newer than what it reads, so the next
    // refresh looks back from here, not from when this one ended (a slow read must not skip it).
    const began = Date.now();
    const event = await cupEvents().findOne({ id: eventId }, { projection: { _id: 0 } });
    if (!event) {
      runtimes.delete(eventId);
      return null;
    }
    let rt = runtimes.get(eventId);
    // A new draw (a test's `reset`, then the lobby again): what this process held of the old one is gone.
    if (rt && drawKey(rt.event) !== drawKey(event)) {
      runtimes.delete(eventId);
      rt = undefined;
    }
    // The first time, every match; after that the undecided ones and any written lately (decided or voided elsewhere).
    const query = !rt
      ? { eventId }
      : { eventId, $or: [{ status: { $ne: 'done' as const } }, { updatedAt: { $gte: new Date(rt.refreshedAt - 5000) } }] };
    const rows = await cupMatches().find(query, { projection: { _id: 0 } }).toArray();
    if (!rt) {
      rt = { event, matches: new Map(), live: new Map(), boards: new Map(), knights: new Map(), words: new Map(), wtShown: new Map(), persisted: new Map(), rev: Date.now(), refreshedAt: 0, refreshing: null };
      runtimes.set(eventId, rt);
    }
    if (rt.event.version !== event.version || rt.event.active !== event.active) rt.rev += 1;
    if (rt.orgName === undefined) {
      const company = await companies().findOne({ id: event.org }, { projection: { _id: 0, name: 1 } });
      rt.orgName = company?.name ?? '';
    }
    // Never back to an older copy: a write here (a lobby join, say) may have landed while the read ran.
    if ((event.version ?? 0) >= (rt.event.version ?? 0) || new Date(event.createdAt).getTime() !== new Date(rt.event.createdAt).getTime()) rt.event = event;
    notePin(rt.event);
    for (const row of rows) {
      const had = rt.matches.get(row.id);
      // Never back to an older copy: this process may have written the match (decided it, say) while the read ran.
      if (had && had.updatedAt.getTime() > row.updatedAt.getTime()) continue;
      if (!had || had.updatedAt.getTime() !== row.updatedAt.getTime()) rt.rev += 1;
      rt.matches.set(row.id, row);
    }
    await refreshPhotos(rt).catch((error) => logger.error('Cup photos failed', { eventId }, error));
    await refreshRuns(rt).catch((error) => logger.error('Cup runs failed', { eventId }, error));
    rt.refreshedAt = began;
    return rt;
  })();
  if (kept) kept.refreshing = load;
  try {
    return await load;
  } finally {
    const rt = runtimes.get(eventId);
    if (rt) rt.refreshing = null;
  }
}

/** Something changed that pages should see. */
export function touchCup(eventId: string): void {
  const rt = runtimes.get(eventId);
  if (rt) rt.rev += 1;
}

/** Puts a match as written back into the runtime. */
function keep(rt: Runtime, match: CupMatch) {
  rt.matches.set(match.id, match);
  rt.rev += 1;
}

async function reloadMatch(rt: Runtime, id: string): Promise<CupMatch | null> {
  const row = await cupMatches().findOne({ id }, { projection: { _id: 0 } });
  if (row) keep(rt, row);
  return row;
}

export async function loadEvent(id: string): Promise<CupEvent | null> {
  return (await runtime(id))?.event ?? null;
}

const orgEventCache = new Map<string, { id: string | null; at: number }>();

/**
 * The event a page is about: the one asked for, when it is the viewer's
 * company's and switched on; else the company's switched-on event, the
 * latest first. Null when there is none: the Cup is not on.
 */
async function runtimeFor(viewer: CupViewer, askedId?: unknown): Promise<Runtime | null> {
  let id: string | null = null;
  if (typeof askedId === 'string' && askedId) id = askedId;
  else {
    const kept = orgEventCache.get(viewer.org);
    if (kept && Date.now() - kept.at < 5000) id = kept.id;
    else {
      // The one still to finish, soonest first (two can be on in a day: Trails at 4, Odd One Out at 6); else the latest.
      const rows = await cupEvents()
        .find({ org: viewer.org, active: true }, { projection: { _id: 0, id: 1, phase: 1, startAt: 1, lobbyAt: 1 } })
        .toArray();
      const open = rows.filter((row) => row.phase !== 'done').sort((x, y) => x.startAt.getTime() - y.startAt.getTime());
      const row = open[0] ?? rows.sort((x, y) => y.lobbyAt.getTime() - x.lobbyAt.getTime())[0];
      id = row?.id ?? null;
      orgEventCache.set(viewer.org, { id, at: Date.now() });
    }
  }
  if (!id || !/^[A-Za-z0-9_-]{1,80}$/.test(id)) return null;
  const rt = await runtime(id);
  return rt && rt.event.org === viewer.org && rt.event.active ? rt : null;
}

// ---------------------------------------------------------------- photos

/**
 * Photos for the page, as addresses it can load under its policy (same
 * origin): a photo held as media is `/media/<key>`, as the app's feed shows
 * it; an old inline photo (a `data:` URI on the user) is served by
 * `/cup/api/photo/…`, signed so that only an address this API handed out
 * (to someone at the same company, in their state) opens it. No photo: null.
 * Read for the whole draw every few minutes, never per poll.
 */
const PHOTOS_EVERY_MS = 5 * 60_000;

let photoSigningKey: Buffer | null = null;
function photoSignature(eventId: string, userId: string, v: string): string {
  photoSigningKey ??= createHash('sha256').update(`cup-photo:${env.scribbleTicketSecret || env.mongoUri}`).digest();
  return createHmac('sha256', photoSigningKey).update(`${eventId}:${userId}:${v}`).digest('base64url').slice(0, 24);
}

async function refreshPhotos(rt: Runtime): Promise<void> {
  const event = rt.event;
  // Before the draw (a lobby still open too) everyone who could be in it, so a lobby's faces show as people join.
  const ids = event.phase === 'scheduled' || (event.phase === 'lobby' && !event.drawnAt) ? (await rosterPreview(event)).map((row) => row.userId) : [...event.entrants.map((e) => e.userId), ...Object.values(event.partners ?? {}), ...(event.reserveId ? [event.reserveId] : [])];
  const key = `${drawKey(event)}:${ids.length}`;
  if (rt.photos && rt.photos.key === key && Date.now() - rt.photos.at < PHOTOS_EVERY_MS) return;
  const rows = ids.length
    ? await users()
        .aggregate<{ userId: string; profilePhotoKey?: string; head: string; size: number; https: string }>([
          { $match: { org: event.org, userId: { $in: ids } } },
          {
            $project: {
              _id: 0,
              userId: 1,
              profilePhotoKey: 1,
              head: { $substrCP: [{ $ifNull: ['$profilePhotoUrl', ''] }, 0, 16] },
              size: { $strLenBytes: { $ifNull: ['$profilePhotoUrl', ''] } },
              https: {
                $cond: [{ $eq: [{ $substrCP: [{ $ifNull: ['$profilePhotoUrl', ''] }, 0, 8] }, 'https://'] }, '$profilePhotoUrl', ''],
              },
            },
          },
        ])
        .toArray()
    : [];
  const map = new Map<string, string | null>();
  const sources = new Map<string, ThumbSource>();
  for (const row of rows) {
    let url: string | null = null;
    // A stored photo (or an old inline one) as the small thumbnail only: never the upload itself, which is
    // megabytes (19 Nov 2026: 13,421 full-size photo loads moved 23 GB through CloudFront in 45 minutes).
    if (row.profilePhotoKey) {
      const v = `k${shortHash(row.profilePhotoKey)}`;
      url = thumbUrl(event.id, row.userId, v);
      sources.set(`${row.userId}:${v}`, { kind: 'key', key: row.profilePhotoKey });
    } else if (row.https && row.https.length <= 2048) url = row.https;
    else if (/^data:image\//.test(row.head)) {
      const v = `d${row.size}`;
      url = thumbUrl(event.id, row.userId, v);
      sources.set(`${row.userId}:${v}`, { kind: 'inline' });
    }
    map.set(row.userId, url);
  }
  const changed = !rt.photos || rt.photos.map.size !== map.size || [...map].some(([id, url]) => rt.photos!.map.get(id) !== url);
  rt.photos = { at: Date.now(), key, map };
  thumbSources.set(event.id, sources);
  if (changed) {
    rt.rev += 1;
    rt.photosRev = (rt.photosRev ?? 0) + 1;
  }
  // Made ahead, one at a time, so the lobby's first look at everyone's face is a cache hit.
  void warmThumbs(event, sources);
}

// ---------------------------------------------------------------- photo thumbnails

/** A thumbnail's edge: a face is drawn at most ~80 px across (×3 on a phone's screen would be 240; 160 is sharp enough for a circle). */
export const THUMB_EDGE = 160;
type ThumbSource = { kind: 'key'; key: string } | { kind: 'inline' };
/** By event: where each `${userId}:${v}` thumbnail comes from, as the last photo read found it. */
const thumbSources = new Map<string, Map<string, ThumbSource>>();
/** Made thumbnails, by `${userId}:${v}`: a few KB each. */
const thumbs = new Map<string, Buffer>();
const thumbMaking = new Map<string, Promise<Buffer | null>>();

const shortHash = (s: string) => createHash('sha256').update(s).digest('base64url').slice(0, 10);
/** A thumbnail's address: everything in the path (a cache in front that drops query strings still keys it right), stable per photo. */
const thumbUrl = (eventId: string, userId: string, v: string) =>
  `/cup/api/thumb/${encodeURIComponent(eventId)}/${encodeURIComponent(userId)}/${v}/${photoSignature(eventId, userId, `t${v}`)}.webp`;

async function streamBytes(body: unknown, max: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > max) {
      (body as { destroy?: () => void }).destroy?.();
      return null;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** The photo's bytes: its small stored copy when there is one, else the upload (read here once, never sent on). */
async function photoBytes(org: string, userId: string, source: ThumbSource): Promise<Buffer | null> {
  const MAX = 15 * 1024 * 1024;
  if (source.kind === 'inline') {
    const row = await users().findOne({ userId, org }, { projection: { _id: 0, profilePhotoUrl: 1 } });
    const parsed = /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(row?.profilePhotoUrl ?? '');
    return parsed ? Buffer.from(parsed[1], 'base64') : null;
  }
  if (source.key.startsWith('mongo/')) {
    const doc = await connectMedia().findOne({ objectKey: source.key });
    if (!doc) return null;
    const bytes = doc.bytes as unknown as { buffer: ArrayBuffer } | Buffer;
    return Buffer.isBuffer(bytes) ? bytes : Buffer.from((bytes as { buffer: ArrayBuffer }).buffer);
  }
  if (!isConnectMediaKey(source.key)) return null;
  for (const key of [copyKey(source.key, 256), source.key]) {
    const object = await readConnectMedia(key).catch(() => null);
    if (object?.body) {
      const bytes = await streamBytes(object.body, MAX);
      if (bytes) return bytes;
    }
  }
  return null;
}

async function makeThumb(org: string, userId: string, v: string, source: ThumbSource): Promise<Buffer | null> {
  const id = `${userId}:${v}`;
  const hit = thumbs.get(id);
  if (hit) return hit;
  let making = thumbMaking.get(id);
  if (!making) {
    making = (async () => {
      const raw = await photoBytes(org, userId, source);
      if (!raw) return null;
      const { default: sharp } = await import('sharp');
      const out = await sharp(raw, { failOn: 'none' }).rotate().resize(THUMB_EDGE, THUMB_EDGE, { fit: 'cover' }).webp({ quality: 68 }).toBuffer();
      if (thumbs.size > 4000) thumbs.clear();
      thumbs.set(id, out);
      return out;
    })()
      .catch((error) => {
        logger.warn('Cup thumbnail not made', { userId, error: error instanceof Error ? error.message : String(error) });
        return null;
      })
      .finally(() => thumbMaking.delete(id));
    thumbMaking.set(id, making);
  }
  return making;
}

let warming = false;
async function warmThumbs(event: CupEvent, sources: Map<string, ThumbSource>) {
  if (warming) return;
  warming = true;
  try {
    for (const [id, source] of sources) {
      if (thumbs.has(id)) continue;
      const [userId, v] = [id.slice(0, id.lastIndexOf(':')), id.slice(id.lastIndexOf(':') + 1)];
      await makeThumb(event.org, userId, v, source);
    }
  } finally {
    warming = false;
  }
}

/**
 * `GET /cup/api/thumb/:eventId/:userId/:v/:sig.webp`: a face, small (THUMB_EDGE
 * square WebP, a few KB), only at the address this API signed, only for
 * someone this event shows. Kept a year by browsers and any cache in front: a
 * new photo has a new `v`, so a new address.
 */
export async function cupThumb(eventId: string, userId: string, v: string, sig: string): Promise<Buffer | null> {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(eventId) || !/^[kd][A-Za-z0-9_-]{1,20}$/.test(v)) return null;
  const expected = Buffer.from(photoSignature(eventId, userId, `t${v}`));
  const given = Buffer.from(String(sig).replace(/\.webp$/, ''));
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const hit = thumbs.get(`${userId}:${v}`);
  if (hit) return hit;
  const rt = await runtime(eventId);
  if (!rt) return null;
  let source = thumbSources.get(eventId)?.get(`${userId}:${v}`);
  if (!source) {
    await refreshPhotos(rt).catch(() => undefined);
    source = thumbSources.get(eventId)?.get(`${userId}:${v}`);
  }
  if (!source) return null;
  return makeThumb(rt.event.org, userId, v, source);
}

const photoOf = (rt: Runtime, userId: string | null | undefined): string | null => (userId ? rt.photos?.map.get(userId) ?? null : null);

/** A person's photo address in this event, for the bets' parts of the state (tipsters, the stage). Null for none. */
export function cupPhotoUrl(eventId: string, userId: string): string | null {
  const rt = runtimes.get(eventId);
  return rt ? photoOf(rt, userId) : null;
}

/**
 * An old inline photo, for `GET /cup/api/photo/:eventId/:userId?v=&s=`: only
 * with the signature this API put in the address, only for someone in that
 * event, at its company. Null when there is nothing to show.
 */
export async function inlinePhoto(eventId: string, userId: string, v: unknown, sig: unknown): Promise<{ type: string; bytes: Buffer } | null> {
  if (typeof v !== 'string' || typeof sig !== 'string' || !/^\d{1,9}$/.test(v)) return null;
  const expected = Buffer.from(photoSignature(eventId, userId, v));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(eventId)) return null;
  const rt = await runtime(eventId);
  if (!rt) return null;
  const event = rt.event;
  const inIt = event.phase === 'scheduled' ? (await rosterPreview(event)).some((row) => row.userId === userId) : event.entrants.some((e) => e.userId === userId);
  if (!inIt) return null;
  const row = await users().findOne({ userId, org: event.org }, { projection: { _id: 0, profilePhotoUrl: 1 } });
  const parsed = /^data:(image\/(?:png|jpeg|jpg|gif|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(row?.profilePhotoUrl ?? '');
  if (!parsed) return null;
  return { type: parsed[1], bytes: Buffer.from(parsed[2], 'base64') };
}

// ---------------------------------------------------------------- who is in

export interface RosterRow {
  userId: string;
  name: string;
  best: number | null;
  /** Their manager's userId, when one is set (kept on the server: it decides who may team up, and is never sent). */
  manager?: string;
}

/**
 * Teams mix people from different managers (owner, 3 Dec 2026): two people who report to the same manager cannot
 * pick each other. Someone with no manager set can pick, and be picked by, anyone.
 */
export const sameManager = (a?: { manager?: string }, b?: { manager?: string }): boolean => !!a?.manager && !!b?.manager && a.manager === b.manager;

/**
 * Everyone the event would enter now: active at the company, not a
 * counsellor, not left out; with only `includeUserIds` when a test names
 * them. With each one's best score on the game's leaderboard.
 */
export async function rosterOf(event: Pick<CupEvent, 'org' | 'gameKey' | 'excludeUserIds' | 'includeUserIds'>): Promise<RosterRow[]> {
  const people = await users()
    .find(
      {
        org: event.org,
        lifecycleStatus: { $nin: INACTIVE },
        isCounsellor: { $ne: true }, hiddenFromDirectory: { $ne: true },
        userId: event.includeUserIds.length ? { $in: event.includeUserIds, $nin: event.excludeUserIds } : { $nin: event.excludeUserIds },
      },
      { projection: { _id: 0, userId: 1, name: 1, managerUserId: 1 } },
    )
    .toArray();
  const scores = await gameScores()
    .find({ gameId: catalogScoreId(event.gameKey), org: event.org }, { projection: { _id: 0, userId: 1, score: 1 } })
    .toArray();
  const best = new Map(scores.map((row) => [row.userId, row.score]));
  return people.map((p) => ({ userId: p.userId, name: p.name || 'Colleague', best: best.get(p.userId) ?? null, ...(p.managerUserId ? { manager: String(p.managerUserId) } : {}) }));
}

/** Each person's place on the company's whole board (ties share a place), from all its scores. */
async function boardRanks(event: CupEvent): Promise<Map<string, number>> {
  const scores = await gameScores()
    .find({ gameId: catalogScoreId(event.gameKey), org: event.org }, { projection: { _id: 0, userId: 1, score: 1 } })
    .toArray();
  scores.sort((a, b) => b.score - a.score);
  const ranks = new Map<string, number>();
  scores.forEach((row, i) => ranks.set(row.userId, i > 0 && scores[i - 1].score === row.score ? ranks.get(scores[i - 1].userId)! : i + 1));
  return ranks;
}

const rosterCache = new Map<string, { rows: RosterRow[]; at: number }>();

/** The roster before the draw, kept half a minute: every page asks for it. */
async function rosterPreview(event: CupEvent): Promise<RosterRow[]> {
  const kept = rosterCache.get(event.id);
  if (kept && Date.now() - kept.at < 30_000) return kept.rows;
  const rows = await rosterOf(event);
  rows.sort((a, b) => (b.best ?? -1) - (a.best ?? -1) || a.name.localeCompare(b.name));
  rosterCache.set(event.id, { rows, at: Date.now() });
  return rows;
}

// ---------------------------------------------------------------- the draw

const matchId = (eventId: string, round: number, slot: number) => `${eventId}-r${round}-m${slot}`;

// ---------------------------------------------------------------- Pool, 2 v 2 (Dec 2026)

export const POOL_CUP = 'pool';
const isPoolEvent = (event: Pick<CupEvent, 'gameKey'>) => event.gameKey === POOL_CUP;

/** The team a player plays in, by its captain (themselves when they captain one, or when there are no teams). */
function captainOf(event: CupEvent, userId: string): string {
  if (!event.teams || !event.partners) return userId;
  for (const [captain, partner] of Object.entries(event.partners)) if (partner === userId) return captain;
  return userId;
}

/** A team's players, captain first. */
const membersOf = (event: CupEvent, captain: string): string[] => {
  const partner = event.partners?.[captain];
  return partner ? [captain, partner] : [captain];
};

/** A player's own name (an entrant's name is their team's). */
const personName = (event: CupEvent, userId: string): string =>
  event.memberNames?.[userId] ?? event.entrants.find((e) => e.userId === userId)?.name ?? 'Player';

/**
 * The teams from the lobby: the pairs agreed there (both still in), then everyone else shuffled and paired; an odd
 * one out is the reserve. The team's captain is the one who asked (or the first drawn); the order is a lucky draw.
 */
export function drawTeams(people: { userId: string; name: string; manager?: string }[], pairs: [string, string][]) {
  const byId = new Map(people.map((p) => [p.userId, p]));
  const same = (a: string, b: string) => sameManager(byId.get(a), byId.get(b));
  const present = new Set(people.map((p) => p.userId));
  const used = new Set<string>();
  const teams: [string, string][] = [];
  for (const [a, b] of pairs) {
    if (a === b || !present.has(a) || !present.has(b) || used.has(a) || used.has(b)) continue;
    teams.push([a, b]);
    used.add(a);
    used.add(b);
  }
  const solos = shuffle(people.filter((p) => !used.has(p.userId)).map((p) => p.userId), cryptoRng);
  const reserve = solos.length % 2 === 1 ? solos.pop() : undefined;
  // The rest, paired as drawn; then any pair under one manager trades a partner with another drawn pair when that
  // leaves both pairs mixed (the pairs people agreed themselves are never touched).
  const drawn: [string, string][] = [];
  for (let i = 0; i + 1 < solos.length; i += 2) drawn.push([solos[i], solos[i + 1]]);
  for (const pair of drawn) {
    if (!same(pair[0], pair[1])) continue;
    const other = drawn.find((o) => o !== pair && !same(pair[0], o[1]) && !same(o[0], pair[1]));
    if (other) [pair[1], other[1]] = [other[1], pair[1]];
  }
  teams.push(...drawn);
  const names = Object.fromEntries(people.map((p) => [p.userId, p.name]));
  const order = shuffle(teams, cryptoRng);
  const entrants: CupEntrant[] = order.map(([captain, partner], i) => ({
    userId: captain,
    name: `${firstNameOf(names[captain])} & ${firstNameOf(names[partner])}`,
    seed: i + 1,
    best: null,
    boardRank: null,
  }));
  return { entrants, partners: Object.fromEntries(order) as Record<string, string>, names, reserve };
}

/** Asking a colleague to be your teammate is open until the lobby closes. */
async function teamsOpen(viewer: CupViewer, askedId: unknown): Promise<Runtime> {
  const rt = await runtimeFor(viewer, askedId);
  if (!rt) throw new CupError(404, 'The tournament is not on');
  const event = rt.event;
  if (!event.teams) throw new CupError(409, 'This tournament has no partnerships');
  if (event.drawnAt || event.lobbyClosedAt || (event.phase !== 'scheduled' && event.phase !== 'lobby')) throw new CupError(409, 'Partnerships are fixed now');
  const roster = await rosterPreview(event);
  if (!roster.some((row) => row.userId === viewer.userId)) throw new CupError(403, "You're not in this tournament");
  return rt;
}

const pairOf = (event: CupEvent, userId: string) => (event.teamPairs ?? []).find((pair) => pair.includes(userId));

/** "Be my teammate": one open ask at a time (a new one replaces it), only between two people not yet in a team. */
export async function askTeammate(viewer: CupViewer, askedId: unknown, rawTo: unknown) {
  const rt = await teamsOpen(viewer, askedId);
  const event = rt.event;
  const to = String(rawTo ?? '');
  if (!to || to === viewer.userId) throw new CupError(400, 'Pick a colleague');
  const roster = await rosterPreview(event);
  const them = roster.find((row) => row.userId === to);
  if (!them) throw new CupError(404, "They're not in this tournament");
  if (sameManager(roster.find((row) => row.userId === viewer.userId), them)) throw new CupError(409, `You and ${firstNameOf(them.name)} have the same manager. Pick someone who reports to a different manager.`);
  if (pairOf(event, viewer.userId)) throw new CupError(409, 'You already have a partner');
  if (pairOf(event, to)) throw new CupError(409, 'They already have a partner');
  // They asked me already: this is a yes.
  if (event.teamAsks?.[to]?.to === viewer.userId) return answerTeammate(viewer, askedId, to, true);
  const now = new Date();
  const after = await cupEvents().findOneAndUpdate(
    { id: event.id, drawnAt: { $exists: false }, lobbyClosedAt: { $exists: false } },
    { $set: { [`teamAsks.${viewer.userId}`]: { to, at: now }, updatedAt: now }, $inc: { version: 1 } },
    { returnDocument: 'after', projection: { _id: 0 } },
  );
  if (!after) throw new CupError(409, 'Partnerships are fixed now');
  rt.event = after;
  rt.rev += 1;
  void pushCup(after, [to], 'cup_team_ask', `${firstNameOf(viewer.name)} wants you as a partner`, `${after.name}: open it to say yes.`);
  return { serverNow: new Date(), asked: to };
}

/** Yes or no to someone's ask. Yes makes the pair (the asker captains it) and clears every ask from or to either. */
export async function answerTeammate(viewer: CupViewer, askedId: unknown, rawFrom: unknown, accept: boolean) {
  const rt = await teamsOpen(viewer, askedId);
  const event = rt.event;
  const from = String(rawFrom ?? '');
  if (event.teamAsks?.[from]?.to !== viewer.userId) throw new CupError(404, 'That ask has gone');
  const now = new Date();
  if (!accept) {
    const after = await cupEvents().findOneAndUpdate(
      { id: event.id, [`teamAsks.${from}.to`]: viewer.userId },
      { $unset: { [`teamAsks.${from}`]: '' }, $set: { updatedAt: now }, $inc: { version: 1 } },
      { returnDocument: 'after', projection: { _id: 0 } },
    );
    if (after) {
      rt.event = after;
      rt.rev += 1;
    }
    return { serverNow: new Date(), declined: from };
  }
  if (pairOf(event, from) || pairOf(event, viewer.userId)) throw new CupError(409, 'One of you already has a partner');
  const people = await rosterPreview(event);
  if (sameManager(people.find((row) => row.userId === from), people.find((row) => row.userId === viewer.userId))) throw new CupError(409, 'You two have the same manager. Pick someone who reports to a different manager.');
  const clear: Record<string, ''> = {};
  for (const [asker, ask] of Object.entries(event.teamAsks ?? {})) {
    if (asker === from || asker === viewer.userId || ask.to === from || ask.to === viewer.userId) clear[`teamAsks.${asker}`] = '';
  }
  const after = await cupEvents().findOneAndUpdate(
    {
      id: event.id,
      drawnAt: { $exists: false },
      lobbyClosedAt: { $exists: false },
      [`teamAsks.${from}.to`]: viewer.userId,
      teamPairs: { $not: { $elemMatch: { $in: [from, viewer.userId] } } },
    },
    { $push: { teamPairs: [from, viewer.userId] as [string, string] }, $unset: clear, $set: { updatedAt: now }, $inc: { version: 1 } },
    { returnDocument: 'after', projection: { _id: 0 } },
  );
  if (!after) throw new CupError(409, 'That ask has gone');
  rt.event = after;
  rt.rev += 1;
  void pushCup(after, [from], 'cup_team_yes', `${firstNameOf(viewer.name)} is your partner`, `${after.name}: you're partners. Join the lobby when it opens.`);
  return { serverNow: new Date(), partner: from };
}

/** Takes back your open ask, or splits your pair (both are solo again), while teams are still open. */
export async function cancelTeammate(viewer: CupViewer, askedId: unknown) {
  const rt = await teamsOpen(viewer, askedId);
  const event = rt.event;
  const now = new Date();
  const pair = pairOf(event, viewer.userId);
  const update: Record<string, unknown> = { $set: { updatedAt: now }, $inc: { version: 1 } };
  if (pair) update.$pull = { teamPairs: pair };
  if (event.teamAsks?.[viewer.userId]) update.$unset = { [`teamAsks.${viewer.userId}`]: '' };
  if (!pair && !event.teamAsks?.[viewer.userId]) return { serverNow: new Date() };
  const after = await cupEvents().findOneAndUpdate({ id: event.id, drawnAt: { $exists: false }, lobbyClosedAt: { $exists: false } }, update, {
    returnDocument: 'after',
    projection: { _id: 0 },
  });
  if (!after) throw new CupError(409, 'Partnerships are fixed now');
  rt.event = after;
  rt.rev += 1;
  if (pair) {
    const other = pair[0] === viewer.userId ? pair[1] : pair[0];
    void pushCup(after, [other], 'cup_team_split', `${firstNameOf(viewer.name)} left your partnership`, `${after.name}: pick another partner, or you'll be paired at random.`);
  }
  return { serverNow: new Date() };
}

/** The viewer's team status before the draw: their pair, their open ask, and who has asked them. */
function teamLobbyOf(event: CupEvent, userId: string, names: Map<string, string>, roster: RosterRow[] = []) {
  if (!event.teams) return undefined;
  const me = roster.find((row) => row.userId === userId);
  const blocked = me?.manager ? roster.filter((row) => row.userId !== userId && sameManager(me, row)).map((row) => row.userId) : [];
  const pair = pairOf(event, userId);
  const partner = pair ? (pair[0] === userId ? pair[1] : pair[0]) : undefined;
  const mine = event.teamAsks?.[userId];
  const askedBy = Object.entries(event.teamAsks ?? {})
    .filter(([, ask]) => ask.to === userId)
    .map(([from]) => ({ userId: from, name: names.get(from) ?? 'Colleague' }));
  return {
    partner: partner ? { userId: partner, name: names.get(partner) ?? 'Colleague' } : undefined,
    asked: mine && !partner ? { userId: mine.to, name: names.get(mine.to) ?? 'Colleague' } : undefined,
    askedBy: partner ? [] : askedBy,
    ...(blocked.length && !partner ? { blocked } : {}),
  };
}

/** Each round its own table (owner, 3 Dec 2026): round 1 the classic one; from the end, the final royal, the semi-finals crimson, the quarter-finals teal; any other round emerald. */
function tableThemeFor(event: CupEvent, round: number): string {
  const fromEnd = event.rounds.length - round;
  if (fromEnd === 0) return 'royal';
  if (round === 1) return 'classic';
  if (fromEnd === 1) return 'crimson';
  if (fromEnd === 2) return 'teal';
  return round === 1 ? 'classic' : 'emerald';
}

/** A photo address the Pool table (in its own frame) can load: this server's, made absolute. */
const absolute = (event: CupEvent, url: string | null): string | null => (url && url.startsWith('/') ? `${event.linkBase.replace(/\/+$/, '')}${url}` : url);

/** The match's table: made once (claimed on the match first, so one instance makes it), the match live from then. */
async function advancePool(rt: Runtime, match: CupMatch, now: Date): Promise<void> {
  const event = rt.event;
  const lastRound = match.round >= event.rounds.length;
  const capMs = lastRound && event.poolFinalUncapped ? 0 : Math.max(0, event.poolCapSec ?? 600) * 1000;
  if (match.status === 'open' || (match.status === 'live' && match.pool && !match.pool.code && now.getTime() - new Date(match.updatedAt).getTime() > 20_000)) {
    if (match.pool?.code) return;
    const claimed = await cupMatches().findOneAndUpdate(
      { id: match.id, attempt: match.attempt, updatedAt: match.updatedAt, status: match.status },
      { $set: { status: 'live', startAt: now, pool: { code: '' }, updatedAt: now } },
      { returnDocument: 'after', projection: { _id: 0 } },
    );
    if (!claimed) return;
    keep(rt, claimed);
    const [a, b] = match.players;
    const seat = (userId: string) => ({ userId, name: personName(event, userId), photoUrl: absolute(event, photoOf(rt, userId)) });
    const partnerSeat = (captain: string) => {
      const partner = event.partners?.[captain];
      return partner ? seat(partner) : { userId: `none-${captain}`, name: 'No partner', photoUrl: null, gone: true };
    };
    const deadline = match.deadlineAt ? new Date(match.deadlineAt).getTime() : now.getTime() + event.startWindowSec * 1000;
    const teamName = (captain: string) => event.entrants.find((e) => e.userId === captain)?.name ?? 'Partners';
    try {
      const room = await createCupTable({
        org: event.org,
        seats: [seat(a), seat(b), partnerSeat(a), partnerSeat(b)],
        cup: { eventId: event.id, matchId: match.id, startBy: Math.max(deadline, now.getTime() + 15_000), capMs, label: match.label, theme: tableThemeFor(event, match.round), teams: [teamName(a), teamName(b)] },
        // The better seed's team breaks in round 1; after that a coin toss.
        breaker: match.round === 1 ? 0 : (randomInt(2) as 0 | 1),
      });
      const after = await cupMatches().findOneAndUpdate(
        { id: match.id },
        { $set: { 'pool.code': room.code, ...(capMs ? { 'pool.capAt': new Date(room.cup!.startBy + capMs) } : {}), updatedAt: new Date() } },
        { returnDocument: 'after', projection: { _id: 0 } },
      );
      if (after) keep(rt, after);
      logger.info('Cup pool table set', { matchId: match.id, code: room.code });
    } catch (error) {
      logger.error('Cup pool table not made: will try again', { matchId: match.id }, error);
    }
    return;
  }
  if (match.status !== 'live' || !match.pool?.code) return;
  // The table reports its result itself; this is the safety net for a word that never came.
  const since = new Date(match.startAt ?? match.updatedAt).getTime();
  const late = since + event.startWindowSec * 1000 + (capMs || 60 * 60_000) + 3 * 60_000;
  if (now.getTime() < late) return;
  const room = await peekRoom(event.org, match.pool.code);
  if (room?.cup?.outcome) {
    await reportPoolOutcome(room);
    return;
  }
  if (room && (room.status === 'playing' || room.status === 'lobby') && now.getTime() < late + 30 * 60_000) return;
  await decidePoolMatch(rt, match, null, { winner: null, reason: 'lost' }, now);
}

/**
 * Pool Table's own page, for the tournament page to play a match in (in a frame it writes itself, with this viewer's
 * ticket): the same game as the Games tab's, so the match is played exactly as practised. `have` is the version the
 * page holds already: then just that it is the same.
 */
export async function poolPageFor(viewer: CupViewer, have: unknown) {
  const rt = await runtimeFor(viewer, undefined);
  if (!rt || !isPoolEvent(rt.event)) throw new CupError(404, 'No Pool tournament is on');
  const page = await publicPageFor(POOL_CUP);
  if (!page) throw new CupError(404, 'Pool Table is not available');
  if (typeof have === 'string' && have === page.version) return { version: page.version, same: true };
  return { version: page.version, html: page.html };
}

/** A live Pool table as the watchers see it (the TV, a phone watching): seats, balls at rest, whose shot, balls left. */
async function poolTableView(rt: Runtime, match: CupMatch) {
  if (!match.pool?.code) return null;
  const room = await peekRoom(rt.event.org, match.pool.code);
  if (!room) return null;
  const st = room.state;
  const team = (captain: string) => rt.event.entrants.find((e) => e.userId === captain)?.name ?? 'Partners';
  return {
    matchId: match.id,
    label: match.label,
    theme: room.cup?.theme ?? 'classic',
    status: room.status,
    teams: [team(match.players[0]), team(match.players[1])],
    players: room.players.map((p, i) => ({ userId: p.userId, name: p.name, side: i % 2, here: p.online && !p.left, left: p.left })),
    shooter: st ? room.shooter : -1,
    groups: st ? st.groups : [null, null],
    balls: st ? st.balls.filter((b) => b.on).map((b) => [b.n, Math.round(b.x * 1000) / 1000, Math.round(b.y * 1000) / 1000]) : [],
    left: st ? ownLeft(room) : [7, 7],
    shotSeq: room.shotSeq,
    // The last shot as it was struck: a page that watches swings the cue to it and rolls the balls with the shared engine.
    shot: room.lastShot ? { seq: room.lastShot.seq, by: room.lastShot.by, aim: room.lastShot.aim, power: room.lastShot.power, spin: room.lastShot.spin, from: room.lastShot.from } : null,
    inHand: !!st && room.status === 'playing' && st.inHand,
    shotEndsAt: room.status === 'playing' && room.shotEndsAt > 0 ? room.shotEndsAt : null,
    startBy: room.cup?.startBy,
    capAt: room.cup && room.cup.capMs > 0 && room.cup.startedAt ? room.cup.startedAt + room.cup.capMs : null,
    message: room.message,
  };
}

/** Every live table of the event's round now, for the TV. */
export async function poolTablesOf(eventId: string) {
  const rt = runtimes.get(eventId);
  if (!rt || !isPoolEvent(rt.event)) return undefined;
  const live = [...rt.matches.values()].filter((m) => m.status === 'live' && m.pool?.code).sort((a, b) => a.round - b.round || a.slot - b.slot);
  const views = await Promise.all(live.slice(0, 40).map((m) => poolTableView(rt, m).catch(() => null)));
  return views.filter((v) => !!v);
}

/** A table is decided: the match goes to the winning side's captain (nobody came: the better seed, as absent). */
async function reportPoolOutcome(room: PoolRoom): Promise<void> {
  const cup = room.cup;
  if (!cup?.outcome) return;
  const rt = await runtime(cup.eventId, true);
  if (!rt) return;
  const match = await reloadMatch(rt, cup.matchId);
  if (!match || match.status === 'done') return;
  await decidePoolMatch(rt, match, room.code, cup.outcome, new Date());
}

async function decidePoolMatch(
  rt: Runtime,
  match: CupMatch,
  code: string | null,
  outcome: NonNullable<NonNullable<PoolRoom['cup']>['outcome']>,
  now: Date,
): Promise<void> {
  const [a, b] = match.players;
  const winnerId = outcome.winner === null ? betterSeed(match, seedLookup(rt.event)) : match.players[outcome.winner];
  const decidedBy: CupDecision = outcome.winner === null ? 'absent' : 'pool';
  const left = outcome.left ? { [a]: outcome.left[0], [b]: outcome.left[1] } : undefined;
  const after = await cupMatches().findOneAndUpdate(
    { id: match.id, status: { $ne: 'done' } },
    {
      $set: {
        status: 'done',
        winnerId,
        decidedBy,
        result: left ?? { [a]: 0, [b]: 0 },
        decidedAt: now,
        updatedAt: now,
        'pool.reason': outcome.reason,
        ...(outcome.ms !== undefined ? { 'pool.ms': outcome.ms } : {}),
        ...(outcome.shots !== undefined ? { 'pool.shots': outcome.shots } : {}),
        ...(left ? { 'pool.left': left } : {}),
      },
    },
    { returnDocument: 'after', projection: { _id: 0 } },
  );
  if (!after) return;
  keep(rt, after);
  logger.info('Cup pool match decided', { matchId: match.id, code, winnerId, reason: outcome.reason, ms: outcome.ms });
  await hook('onMatchDecided', () => cupHooks.onMatchDecided?.(after, rt.event));
  kick(rt);
}

/**
 * Round 1 is over: its winners in speed order, and every later round built from that (the fastest straight on, the
 * slowest through a play-off). Written once, before round 2 opens.
 */
async function reshapeAfterRound1(rt: Runtime, now: Date): Promise<boolean> {
  const event = rt.event;
  const r1 = event.rounds[0];
  if (!r1) return false;
  const rows = r1.nodes.map((node) => {
    const ref = nodeRef(1, node.slot);
    if (node.feeders.length === 1) return { ref, full: false, tie: randomInt(1_000_000) };
    const m = rt.matches.get(matchId(event.id, 1, node.slot));
    const reason = m?.pool?.reason;
    const full = reason === 'eight' || reason === 'foul' || reason === 'cap';
    return { ref, ms: full ? m?.pool?.ms : undefined, shots: full ? m?.pool?.shots : undefined, full, tie: randomInt(1_000_000) };
  });
  const ranked = speedOrder(rows);
  const later = buildSpeedRounds(ranked, event.topN, 2);
  const winners = ranked.map((ref) => holderOf(rt, ref)).filter((u): u is string => !!u);
  const claimed = await cupEvents().findOneAndUpdate(
    { id: event.id, round: 1, version: event.version, speedRank: { $exists: false } },
    { $set: { rounds: [r1, ...later], speedRank: winners, updatedAt: now }, $inc: { version: 1 } },
    { returnDocument: 'after', projection: { _id: 0 } },
  );
  if (!claimed) {
    await refresh(event.id);
    return false;
  }
  rt.event = claimed;
  rt.rev += 1;
  logger.info('Cup round 1 by speed', { eventId: event.id, winners: winners.length, rounds: claimed.rounds.length });
  return true;
}

/** Seeds by userId, for the rules. Someone not in the draw ranks below everyone. */
function seedLookup(event: CupEvent): (userId: string) => number {
  const seeds = new Map(event.entrants.map((e) => [e.userId, e.seed]));
  return (userId) => seeds.get(userId) ?? Number.MAX_SAFE_INTEGER;
}

/**
 * Makes the draw: everyone in, seeded, the whole bracket laid out, and round
 * 1's matches written (waiting for the start). Only one caller gets to make
 * it: the event moves from 'scheduled' to 'lobby' once.
 */
async function makeDraw(rt: Runtime, now: Date): Promise<void> {
  const event = rt.event;
  const roster = await rosterOf(event);
  const ranks = await boardRanks(event);
  const ordered = seedOrderOf(roster, event.seeding, cryptoRng);
  const entrants: CupEntrant[] = ordered.map((p, i) => ({
    userId: p.userId,
    name: p.name,
    seed: i + 1,
    best: p.best,
    boardRank: ranks.get(p.userId) ?? null,
  }));
  const rounds = buildDraw(entrants.length, event.topN);
  const single = entrants.length < 2;
  const claimed = await cupEvents().findOneAndUpdate(
    { id: event.id, phase: 'scheduled', active: true },
    {
      $set: {
        phase: single ? 'done' : 'lobby',
        entrants,
        rounds,
        drawnAt: now,
        round: 0,
        updatedAt: now,
        ...(single ? { championId: entrants[0]?.userId, finishedAt: now } : {}),
      },
      $inc: { version: 1 },
    },
    { returnDocument: 'after', projection: { _id: 0 } },
  );
  if (!claimed) return;
  rt.event = claimed;
  rt.rev += 1;
  rosterCache.delete(event.id);
  logger.info('Cup draw made', { eventId: event.id, entrants: entrants.length, rounds: rounds.length });
  if (single) return;
  await createRoundMatches(rt, 1, now, 'scheduled');
  if (event.pushAtLobby) void pushLobby(rt).catch((error) => logger.error('Cup lobby push failed', { eventId: event.id }, error));
}

/**
 * With `lobbyDraw`, the lobby opens with no draw: people join it until
 * `startAt`, and only they are drawn (`makeLobbyDraw`).
 */
async function openLobby(rt: Runtime, now: Date): Promise<void> {
  const event = rt.event;
  const claimed = await cupEvents().findOneAndUpdate(
    { id: event.id, phase: 'scheduled', active: true },
    { $set: { phase: 'lobby', entrants: [], rounds: [], lobbyJoined: [], round: 0, updatedAt: now }, $inc: { version: 1 } },
    { returnDocument: 'after', projection: { _id: 0 } },
  );
  if (!claimed) return;
  rt.event = claimed;
  rt.rev += 1;
  logger.info('Cup lobby open', { eventId: event.id });
  if (event.pushAtLobby) void pushLobbyOpen(rt).catch((error) => logger.error('Cup lobby push failed', { eventId: event.id }, error));
}

/**
 * The lobby has closed: everyone in it, in a random order, paired off round
 * by round (`buildPyramidDraw`). Someone who has left the company since they
 * joined is not drawn. Fewer than two: the tournament is over with no match.
 */
async function makeLobbyDraw(rt: Runtime, now: Date): Promise<void> {
  // First the lobby closes (once): no join lands after this, so the draw is made from the list exactly as it then
  // stood. (Drawing from a list read earlier dropped whoever joined in between, though their join had said yes.)
  let event = rt.event;
  if (!event.lobbyClosedAt) {
    const closed = await cupEvents().findOneAndUpdate(
      { id: event.id, phase: 'lobby', active: true, drawnAt: { $exists: false }, lobbyClosedAt: { $exists: false } },
      { $set: { lobbyClosedAt: now, updatedAt: now }, $inc: { version: 1 } },
      { returnDocument: 'after', projection: { _id: 0 } },
    );
    const fresh = closed ?? (await cupEvents().findOne({ id: event.id }, { projection: { _id: 0 } }));
    if (!fresh || fresh.drawnAt || fresh.phase !== 'lobby' || !fresh.active) return;
    rt.event = fresh;
    rt.rev += 1;
    event = fresh;
  }
  const roster = await rosterOf(event);
  // 2 v 2 (owner, 3 Dec 2026): once in the lobby you are in the draw, on the page at that moment or not; with no
  // partner picked you are paired at random. (A partner who then is not at the table has their turns skipped.)
  // The other games still leave out a lobby member whose page is not open at the draw: alone they would only be a no-show.
  const present = event.teams ? { kept: (event.lobbyJoined ?? []).slice(), dropped: [] as string[] } : lobbyPresent(event, now);
  const joined = new Set(present.kept);
  if (present.dropped.length) logger.info('Cup lobby draw: not connected, left out', { eventId: event.id, dropped: present.dropped.length, kept: present.kept.length });
  let entrants: CupEntrant[];
  let teamSet: Partial<CupEvent> = {};
  if (event.teams) {
    // 2 v 2: the pairs agreed in the lobby, the rest paired at random; the team is entered under its captain.
    const drawn = drawTeams(roster.filter((p) => joined.has(p.userId)), event.teamPairs ?? []);
    entrants = drawn.entrants;
    teamSet = { partners: drawn.partners, memberNames: drawn.names, ...(drawn.reserve ? { reserveId: drawn.reserve } : {}) };
  } else {
    const ordered = seedOrderOf(roster.filter((p) => joined.has(p.userId)), 'lucky', cryptoRng);
    entrants = ordered.map((p, i) => ({ userId: p.userId, name: p.name, seed: i + 1, best: p.best, boardRank: null }));
  }
  const rounds = buildPyramidDraw(entrants.length, event.topN, cryptoRng);
  const none = entrants.length < 2;
  const claimed = await cupEvents().findOneAndUpdate(
    { id: event.id, phase: 'lobby', active: true, drawnAt: { $exists: false }, lobbyClosedAt: event.lobbyClosedAt },
    {
      $set: {
        ...(none ? { phase: 'done' as const, finishedAt: now, ...(entrants[0] ? { championId: entrants[0].userId } : {}) } : {}),
        entrants,
        ...teamSet,
        rounds,
        drawnAt: now,
        round: 0,
        updatedAt: now,
      },
      $inc: { version: 1 },
    },
    { returnDocument: 'after', projection: { _id: 0 } },
  );
  if (!claimed) return;
  rt.event = claimed;
  rt.rev += 1;
  rosterCache.delete(event.id);
  logger.info('Cup lobby draw made', { eventId: event.id, entrants: entrants.length, rounds: rounds.length });
  if (none) return;
  await createRoundMatches(rt, 1, now, 'scheduled');
}

/**
 * Says the viewer is in the lobby. Only while it is open and before the draw,
 * and only someone the tournament would enter (active at the company, not
 * left out). Saying it twice is harmless.
 */
export async function joinLobby(viewer: CupViewer, askedId?: unknown) {
  const rt = await runtimeFor(viewer, askedId);
  if (!rt) throw new CupError(404, 'The tournament is not on');
  const event = rt.event;
  if (!event.lobbyDraw) throw new CupError(409, 'This tournament has no lobby to join');
  if (event.phase === 'scheduled') throw new CupError(409, 'The lobby is not open yet');
  if (event.phase !== 'lobby' || event.drawnAt || event.lobbyClosedAt) throw new CupError(409, 'The lobby has closed');
  if (event.qual && (event.qual.stage === 'extra' || (event.qual.stage === 'a2' && Date.now() >= new Date(event.qual.openedAt).getTime() + event.qual.windowSec * 1000))) {
    throw new CupError(409, 'The lobby has closed');
  }
  const roster = await rosterPreview(event);
  if (!roster.some((row) => row.userId === viewer.userId)) throw new CupError(403, "You're not in this tournament");
  const now = new Date();
  if (!(event.lobbyJoined ?? []).includes(viewer.userId)) {
    const after = await cupEvents().findOneAndUpdate(
      { id: event.id, phase: 'lobby', active: true, drawnAt: { $exists: false }, lobbyClosedAt: { $exists: false }, lobbyJoined: { $ne: viewer.userId } },
      { $push: { lobbyJoined: viewer.userId }, $set: { updatedAt: now, [`lobbySeen.${viewer.userId}`]: now, [`lobbyJoinedAt.${viewer.userId}`]: now }, $inc: { version: 1 } },
      { returnDocument: 'after', projection: { _id: 0 } },
    );
    if (after) {
      // Only forward: a refresh or another write may already hold a newer copy.
      if ((after.version ?? 0) > (rt.event.version ?? 0)) rt.event = after;
      rt.rev += 1;
    } else {
      const again = await refresh(event.id);
      if (!again || !(again.event.lobbyJoined ?? []).includes(viewer.userId)) throw new CupError(409, 'The lobby has closed');
    }
  }
  seenAt.set(`${event.id}:${viewer.userId}`, now.getTime());
  return { serverNow: new Date(), inLobby: true, lobbyCount: (rt.event.lobbyJoined ?? []).length };
}

/** Each lobby member's check-in is written at most this often (the draw wants one within LOBBY_FRESH_MS). */
const SEEN_WRITE_MS = 8000;
const seenAt = new Map<string, number>();

/** A lobby member's page polled: noted on the event every few seconds at most (no version bump: nothing to redraw). */
function noteSeen(rt: Runtime, userId: string) {
  const event = rt.event;
  if (!event.lobbyDraw || event.phase !== 'lobby' || event.drawnAt || event.lobbyClosedAt || !(event.lobbyJoined ?? []).includes(userId)) return;
  const key = `${event.id}:${userId}`;
  const now = Date.now();
  if (now - (seenAt.get(key) ?? 0) < SEEN_WRITE_MS) return;
  seenAt.set(key, now);
  if (seenAt.size > 20_000) seenAt.clear();
  void cupEvents()
    .updateOne({ id: event.id, phase: 'lobby', drawnAt: { $exists: false } }, { $max: { [`lobbySeen.${userId}`]: new Date(now) } })
    .catch((error) => logger.error('Cup lobby check-in failed', { eventId: event.id }, error));
}

/** The player a place in the draw holds, once known: an entrant, or the winner of an earlier place. */
function holderOf(rt: Runtime, ref: string): string | null {
  const parsed = parseRef(ref);
  if (!parsed) return null;
  const event = rt.event;
  if (parsed.kind === 'e') return event.entrants[parsed.seed - 1]?.userId ?? null;
  const round = event.rounds[parsed.round - 1];
  const node = round?.nodes.find((n) => n.slot === parsed.slot);
  if (!node) return null;
  if (node.feeders.length === 1) return holderOf(rt, node.feeders[0]);
  const match = rt.matches.get(matchId(event.id, parsed.round, parsed.slot));
  return match?.status === 'done' ? match.winnerId ?? null : null;
}

/**
 * Writes the matches of round `n` that do not exist yet, as `status`. Safe to
 * call again: a match that exists is left alone (its id is fixed by place).
 */
async function createRoundMatches(rt: Runtime, n: number, now: Date, status: 'scheduled' | 'open'): Promise<void> {
  const event = rt.event;
  const round = event.rounds[n - 1];
  if (!round) return;
  const seedOf = seedLookup(event);
  const docs: CupMatch[] = [];
  let number = 0;
  for (const node of round.nodes) {
    if (node.feeders.length < 2) continue;
    number += 1;
    const id = matchId(event.id, n, node.slot);
    if (rt.matches.has(id)) continue;
    const [p, q] = node.feeders.map((ref) => holderOf(rt, ref));
    if (!p || !q) continue;
    const players: [string, string] = seedOf(p) <= seedOf(q) ? [p, q] : [q, p];
    const seed = isWordTripEvent(event) ? freshWtSeed(rt, await wordTripGame().catch(() => null), players) : newSeed();
    docs.push({
      id,
      eventId: event.id,
      org: event.org,
      round: n,
      slot: node.slot,
      label: matchLabel(round, number),
      kind: round.kind,
      players,
      status,
      seed,
      attempt: 0,
      joined: {},
      live: {},
      finals: {},
      ...(status === 'open' ? { openedAt: now, deadlineAt: new Date(now.getTime() + event.startWindowSec * 1000) } : {}),
      createdAt: now,
      updatedAt: now,
    });
  }
  if (!docs.length) return;
  try {
    // `_id` is the match id: with no index on `id` (none may be made on the shared cluster), the primary key is what
    // stops two runners writing the same match twice.
    await cupMatches().insertMany(docs.map((d) => ({ _id: d.id, ...d }) as unknown as CupMatch), { ordered: false });
    for (const doc of docs) rt.matches.set(doc.id, doc);
  } catch (error) {
    // Another runner wrote some of them first: theirs stand (their boards, their times), so read them all back.
    const code = (error as { code?: number; writeErrors?: unknown }).code;
    if (code !== 11000 && !/E11000/.test(String((error as Error).message))) throw error;
    const rows = await cupMatches().find({ id: { $in: docs.map((d) => d.id) } }, { projection: { _id: 0 } }).toArray();
    for (const row of rows) rt.matches.set(row.id, row);
  }
  rt.rev += 1;
}

// ---------------------------------------------------------------- pushes

const nameOf = (event: CupEvent, userId: string) => event.entrants.find((e) => e.userId === userId)?.name ?? 'your opponent';

const catalogPictures = new Map<string, { at: number; url: string | null }>();

/**
 * The event's own picture for its pushes: its banner, else the game's catalog
 * picture when that is a link (a bundled `assets/...` or `data:` one is not).
 */
async function cupPicture(event: CupEvent): Promise<string | null> {
  if (event.imageKey) return event.imageKey;
  const hit = catalogPictures.get(event.catalogKey);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.url;
  const entry = await gameCatalog()
    .findOne({ key: event.catalogKey }, { projection: { _id: 0, thumbnail: 1 } })
    .catch(() => null);
  const thumbnail = String(entry?.thumbnail ?? '');
  const url = thumbnail.startsWith('https://') || thumbnail.startsWith('/media/') ? thumbnail : null;
  catalogPictures.set(event.catalogKey, { at: Date.now(), url });
  return url;
}

/** A push that opens the Cup in the Games tab. Never holds anything up. */
async function pushCup(event: CupEvent, userIds: string[], scenario: string, title: string, body: string) {
  // A team's push goes to both of its players.
  if (event.teams && event.partners) userIds = [...new Set(userIds.flatMap((id) => membersOf(event, id)))];
  try {
    await notifyUsers(userIds, {
      scenario,
      title,
      body,
      // The app opens the game named here, on no challenge in particular: the Cup page.
      data: { destination: 'game_challenge', gameKey: event.catalogKey, challengeId: '' },
      picture: await cupPicture(event),
    });
  } catch (error) {
    logger.error('Cup push failed', { eventId: event.id, scenario }, error);
  }
}

const hhmm = (date: Date) => date.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });

/** Everyone their first match, as the lobby opens. */
async function pushLobby(rt: Runtime) {
  const event = rt.event;
  const at = hhmm(event.startAt);
  for (const match of [...rt.matches.values()].filter((m) => m.round === 1)) {
    for (const [me, them] of [match.players, [match.players[1], match.players[0]]]) {
      await pushCup(event, [me], 'cup_lobby', `${event.name}: you're in!`, `Round 1 at ${at}: you v ${nameOf(event, them)}. Be there to play.`);
    }
  }
  const round1 = event.rounds[0];
  for (const node of round1?.nodes ?? []) {
    if (node.feeders.length !== 1) continue;
    const who = holderOf(rt, node.feeders[0]);
    if (who) await pushCup(event, [who], 'cup_lobby', `${event.name}: you're in!`, 'You were the top seed, so you skip round 1.');
  }
}

/** With `lobbyDraw`: everyone the tournament would enter, as its lobby opens. */
async function pushLobbyOpen(rt: Runtime) {
  const event = rt.event;
  const roster = await rosterPreview(event);
  const body = `The lobby is open. Join it before ${hhmm(event.startAt)} to get a match.`;
  for (let i = 0; i < roster.length; i += 50) {
    await pushCup(event, roster.slice(i, i + 50).map((row) => row.userId), 'cup_lobby', `${event.name}: the lobby is open`, body);
  }
}

/** The two players, as their match opens. */
async function pushOpen(event: CupEvent, match: CupMatch) {
  const window = event.startWindowSec >= 60 ? `${Math.round(event.startWindowSec / 60)} minutes` : `${event.startWindowSec} seconds`;
  // Short and plain (27 Nov 2026): the same words for both players, one push.
  await pushCup(event, [...match.players], 'cup_match_open', event.name, `Your match is on. Join in ${window}.`);
}

// ---------------------------------------------------------------- the runner

let ticker: NodeJS.Timeout | undefined;
let ticking = false;
let activeIds: { ids: string[]; at: number } = { ids: [], at: 0 };

const runnerMoves = (org: string) => env.cupRunnerOrgs.length === 0 || env.cupRunnerOrgs.includes(org);

/** One pass over every switched-on event this process may move. */
export async function tickCups(): Promise<void> {
  if (Date.now() - activeIds.at > 5000) {
    const rows = await cupEvents().find({ active: true, phase: { $ne: 'done' } }, { projection: { _id: 0, id: 1, org: 1 } }).toArray();
    activeIds = { ids: rows.filter((r) => runnerMoves(r.org)).map((r) => r.id), at: Date.now() };
  }
  // Side by side: one event's slow pass (a 113-match round) must not hold another's clock up.
  await Promise.all(activeIds.ids.map((id) => tickOnce(id, false)));
}

/** Events being stepped now, each with whether it should go again straight after (something was decided meanwhile). */
const eventTicks = new Map<string, { again: boolean }>();

/** Steps one event, never twice at once in this process. */
async function tickOnce(id: string, again: boolean): Promise<void> {
  const running = eventTicks.get(id);
  if (running) {
    if (again) running.again = true;
    return;
  }
  const mine = { again: false };
  eventTicks.set(id, mine);
  try {
    do {
      mine.again = false;
      await tickEvent(id).catch((error) => logger.error('Cup tick failed', { eventId: id }, error));
    } while (mine.again);
  } finally {
    eventTicks.delete(id);
  }
}

/**
 * A match was just decided (or voided) here: step its event now rather than
 * on the next tick, so the next round, or the next top-N match's lobby, opens
 * at once. Only where the runner runs.
 */
function kick(rt: Runtime) {
  if (!ticker || !runnerMoves(rt.event.org) || !rt.event.active) return;
  void runnerPasses.track(tickOnce(rt.event.id, true));
}

/** The runner's passes and kicks still running, for `stopCupRunner` to wait on. */
const runnerPasses = new InFlight();

export function startCupRunner(intervalMs = 1000) {
  setPoolCupReporter(reportPoolOutcome);
  if (ticker || !env.cupRunner) return;
  ticker = setInterval(() => {
    if (ticking) return;
    ticking = true;
    void runnerPasses.track(tickCups()
      .catch((error) => logger.error('Cup runner failed', {}, error))
      .finally(() => {
        ticking = false;
      }));
  }, intervalMs);
  ticker.unref();
}

/** Stops the runner; resolves once the pass under way (and any kick) has finished, so the database can close. */
export async function stopCupRunner(): Promise<void> {
  if (ticker) clearInterval(ticker);
  ticker = undefined;
  await runnerPasses.settle();
  await flushCupWords();
}

/** Every Word Trip word this process holds and has not written yet, written now (a stop or restart loses none). */
export async function flushCupWords(): Promise<void> {
  const writes: Promise<unknown>[] = [];
  for (const rt of runtimes.values()) {
    for (const [key, mem] of rt.words) {
      if (mem.dirtyAt <= mem.savedAt) continue;
      if (key.startsWith('run:')) {
        const run = runsOf(rt).get(key.slice(4));
        if (run) writes.push(saveRun(run, mem));
        continue;
      }
      const [matchId, attempt, userId] = key.split(':');
      if (matchId && userId) writes.push(saveWords({ id: matchId, attempt: Number(attempt) }, userId, mem));
    }
  }
  const done = await Promise.allSettled(writes);
  const failed = done.filter((d) => d.status === 'rejected').length;
  if (writes.length) logger.info('Cup words flushed', { writes: writes.length, failed });
}

/**
 * One event's step. The time is read afresh for every move, never once per
 * pass: a pass over several events (or a round of 113 matches over a slow
 * link) takes seconds, and a stale clock would cut that much off every
 * window it opens (betting lobbies, start windows, a lone player's start).
 */
async function tickEvent(id: string): Promise<void> {
  const rt = await runtime(id, true);
  if (!rt || !rt.event.active || !runnerMoves(rt.event.org)) return;
  // Word Trip: the game's stops and rules in hand before any run is played back or decided; pinned once play begins.
  if (isWordTripEvent(rt.event)) {
    if (!rt.event.wtGameVersion && rt.event.phase !== 'scheduled' && rt.event.phase !== 'done' && Date.now() >= new Date(rt.event.startAt).getTime()) {
      await pinWtGame(rt).catch((error) => logger.error('Word Trip game not pinned', { eventId: id }, error));
    }
    await wordTripGame().catch((error) => logger.error('Word Trip game not loaded', { eventId: id }, error));
  }
  let now = new Date();
  const event = rt.event;
  if (event.phase === 'scheduled') {
    if (now >= event.lobbyAt) await (event.lobbyDraw ? openLobby(rt, now) : makeDraw(rt, now));
    return;
  }
  if (event.phase === 'lobby') {
    if (now < event.startAt) return;
    // Word Trip with a qualifier: two runs each, then the cut makes the draw.
    if (isQualifierEvent(event) && !event.drawnAt) {
      await tickQualifier(rt, now);
      if (!(rt.event.phase === 'lobby' && rt.event.drawnAt)) return;
    }
    // The lobby closes: the draw, of the people in it, before round 1 can open.
    if (event.lobbyDraw && !event.drawnAt && !isQualifierEvent(event)) await makeLobbyDraw(rt, now);
    if (rt.event.phase === 'lobby' && rt.event.drawnAt) await openRound(rt, 1, new Date());
    return;
  }
  if (event.phase !== 'running') return;
  const n = event.round;
  const round = event.rounds[n - 1];
  if (!round) return;
  // A crash between claiming the round and writing its matches: write them now.
  await createRoundMatches(rt, n, now, round.kind === 'sequential' ? 'scheduled' : 'open');
  const inRound = [...rt.matches.values()].filter((m) => m.round === n);
  // Round 1's start window closes on all its matches at once: a few at a time, not one by one.
  await inBatches(inRound, 16, (match) => advance(rt, match, new Date()));
  if (round.kind === 'sequential') {
    await stage(rt, n, new Date());
    if (cupHooks.reconcile && Date.now() - (lastReconcile.get(id) ?? 0) >= RECONCILE_EVERY_MS) {
      lastReconcile.set(id, Date.now());
      await hook('reconcile', async () => {
        await cupHooks.reconcile?.(id);
      });
    }
  }
  const wanted = round.nodes.filter((node) => node.feeders.length === 2).length;
  const decided = [...rt.matches.values()].filter((m) => m.round === n && m.status === 'done').length;
  if (decided >= wanted) {
    now = new Date();
    if (n === 1 && rt.event.speedRound1 && !rt.event.speedRank && event.rounds.length > 1) {
      if (!(await reshapeAfterRound1(rt, now))) return;
    }
    if (n >= rt.event.rounds.length) await finish(rt, now);
    else await openRound(rt, n + 1, now);
  }
}

async function inBatches<T>(items: T[], size: number, run: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map((item) => run(item).catch((error) => logger.error('Cup match step failed', {}, error))));
  }
}

/**
 * Opens round `n`: claims it on the event (once), notes its free passes,
 * and writes and opens its matches. A sequential round opens one match at a
 * time from `stage`.
 */
async function openRound(rt: Runtime, n: number, now: Date): Promise<void> {
  const event = rt.event;
  const round = event.rounds[n - 1];
  if (!round) return;
  const byes = round.nodes.filter((node) => node.feeders.length === 1).map((node) => holderOf(rt, node.feeders[0])).filter((u): u is string => !!u);
  // Conditional on the version the decided matches were read with: an HR void writes the match, then bumps the
  // version, so a round is never opened on a result that was voided meanwhile (see voidMatchResult).
  const claimed = await cupEvents().findOneAndUpdate(
    { id: event.id, round: n - 1, phase: n === 1 ? 'lobby' : 'running', active: true, ...(n > 1 ? { version: event.version } : {}) },
    {
      $set: {
        round: n,
        phase: 'running',
        [`rounds.${n - 1}.openedAt`]: now,
        [`rounds.${n - 1}.byes`]: byes,
        ...(n > 1 ? { [`rounds.${n - 2}.closedAt`]: now } : {}),
        updatedAt: now,
      },
      $inc: { version: 1 },
    },
    { returnDocument: 'after', projection: { _id: 0 } },
  );
  if (!claimed) return;
  rt.event = claimed;
  rt.rev += 1;
  logger.info('Cup round opened', { eventId: event.id, round: n, kind: round.kind });
  now = new Date();
  if (round.kind === 'sequential') {
    await createRoundMatches(rt, n, now, 'scheduled');
    await stage(rt, n, now);
    return;
  }
  if (n === 1) {
    // Round 1 was written at the draw, waiting: open it all at once.
    const deadlineAt = new Date(now.getTime() + event.startWindowSec * 1000);
    await cupMatches().updateMany(
      { eventId: event.id, round: 1, status: 'scheduled' },
      { $set: { status: 'open', openedAt: now, deadlineAt, updatedAt: now } },
    );
    for (const m of [...rt.matches.values()].filter((x) => x.round === 1 && x.status === 'scheduled')) {
      rt.matches.set(m.id, { ...m, status: 'open', openedAt: now, deadlineAt, updatedAt: now });
    }
    rt.rev += 1;
  } else {
    await createRoundMatches(rt, n, now, 'open');
  }
  const opened = [...rt.matches.values()].filter((m) => m.round === n && m.status === 'open');
  void (async () => {
    for (const m of opened) await pushOpen(rt.event, m);
  })();
}

/**
 * A sequential round's stage: one match at a time. When nothing is on, the
 * next one by place gets its betting lobby; when its lobby closes, it opens.
 */
async function stage(rt: Runtime, n: number, now: Date): Promise<void> {
  const event = rt.event;
  const inRound = [...rt.matches.values()].filter((m) => m.round === n).sort((a, b) => a.slot - b.slot);
  const on = inRound.find((m) => m.status === 'betting' || m.status === 'open' || m.status === 'live' || m.status === 'solo');
  if (on) {
    if (on.status === 'betting' && on.bettingEndsAt && now >= on.bettingEndsAt) {
      const deadlineAt = new Date(now.getTime() + event.startWindowSec * 1000);
      const moved = await cupMatches().findOneAndUpdate(
        { id: on.id, status: 'betting' },
        { $set: { status: 'open', openedAt: now, deadlineAt, updatedAt: now } },
        { returnDocument: 'after', projection: { _id: 0 } },
      );
      if (moved) {
        keep(rt, moved);
        void pushOpen(event, moved);
      }
    }
    return;
  }
  const next = inRound.find((m) => m.status === 'scheduled');
  if (!next) return;
  now = new Date();
  const bettingEndsAt = new Date(now.getTime() + event.bettingSec * 1000);
  const moved = await cupMatches().findOneAndUpdate(
    { id: next.id, status: 'scheduled' },
    { $set: { status: 'betting', bettingAt: now, bettingEndsAt, updatedAt: now } },
    { returnDocument: 'after', projection: { _id: 0 } },
  );
  if (!moved) return;
  keep(rt, moved);
  const secs = event.bettingSec >= 60 ? `${Math.round(event.bettingSec / 60)} minute${event.bettingSec >= 120 ? 's' : ''}` : `${event.bettingSec} seconds`;
  for (const [me, them] of [moved.players, [moved.players[1], moved.players[0]]]) {
    void pushCup(event, [me], 'cup_up_next', `You're up next in the ${event.name}`, `${moved.label}: you v ${nameOf(event, them)} starts in ${secs}. Everyone's watching.`);
  }
  void pushBetting(event, moved, secs);
}

/** Everyone else at the company, as a top-N match's betting lobby opens: a right pick pays double. */
async function pushBetting(event: CupEvent, match: CupMatch, secs: string) {
  try {
    // (the players on stage, both partners of each side, are told they are up next instead)
    const skip = new Set([...match.players.flatMap((id) => membersOf(event, id)), ...event.excludeUserIds]);
    const rows = await users()
      .find(
        { org: event.org, lifecycleStatus: { $nin: INACTIVE }, ...(event.includeUserIds.length ? { userId: { $in: event.includeUserIds } } : {}) },
        { projection: { _id: 0, userId: 1 } },
      )
      .toArray();
    const ids = rows.map((row) => row.userId).filter((id) => !skip.has(id));
    // A partnership is named whole ("Arjun & Rohan"), and it is a partnership that is backed (owner, 4 Dec 2026); a player by first name.
    const [a, b] = match.players.map((id) => (event.teams ? nameOf(event, id) : nameOf(event, id).split(/\s+/)[0]));
    await pushCup(event, ids, 'cup_betting_open', `💰 Bets are open: ${match.label}`, `${a} v ${b}. You have ${secs} to back a ${event.teams ? 'partnership' : 'player'}: a right pick pays 2×!`);
  } catch (error) {
    logger.error('Cup betting push failed', { eventId: event.id, matchId: match.id }, error);
  }
}

/** The match with this process's live scores in it, for deciding a round that ran out. */
function withLive(rt: Runtime, match: CupMatch): CupMatch {
  const live = { ...(match.live ?? {}) };
  if (isKnightsEvent(rt.event)) {
    // Knights: each player's latest board, not their best (a knight taken off counts as off).
    for (const p of match.players) {
      const mem = rt.knights.get(`${match.id}:${match.attempt}:${p}`);
      if (mem && (!live[p] || mem.solved || mem.at >= new Date(live[p].at).getTime())) live[p] = { score: 0, at: new Date(mem.at), knights: mem.knights };
    }
    return { ...match, live };
  }
  if (isWordTripEvent(rt.event)) {
    // Word Trip: each player's total as this server scored their words (never a score a page sent).
    for (const p of match.players) {
      const mem = wtPlayer(rt, match, p);
      if (mem) live[p] = { score: mem.run.score, at: new Date(mem.at), wtAdded: mem.run.added };
    }
    return { ...match, live };
  }
  for (const p of match.players) {
    const mem = rt.live.get(`${match.id}:${match.attempt}:${p}`);
    if (mem && (!live[p] || mem.score >= live[p].score)) live[p] = { score: mem.score, at: new Date(mem.at) };
  }
  return { ...match, live };
}

/** The step the rules give for this match now, whichever the game. */
function stepFor(rt: Runtime, match: CupMatch, now: Date): MatchStep {
  if (isWordTripEvent(rt.event)) return nextWordTripStep(withLive(rt, match), rt.event, now, seedLookup(rt.event), wtRules());
  return nextStep(withLive(rt, match), rt.event, now, seedLookup(rt.event), solutionOf(rt, match));
}

/** Moves one match on, if its time has come. */
async function advance(rt: Runtime, match: CupMatch, now: Date): Promise<void> {
  if (match.status !== 'open' && match.status !== 'live' && match.status !== 'solo') return;
  // Pool: the match is played at its own table, which decides it; never by scores or the start window here.
  if (isPoolEvent(rt.event)) {
    await advancePool(rt, match, now);
    return;
  }
  // Word Trip: every word is in the match before it is decided (a restart must not decide on less).
  if (isWordTripEvent(rt.event) && match.startAt && match.status !== 'open') {
    const step = stepFor(rt, match, now);
    if (step.kind === 'decide' || step.kind === 'replay') await flushWords(rt, match);
    await apply(rt, match, step, now);
    return;
  }
  await apply(rt, match, stepFor(rt, match, now), now);
}

async function apply(rt: Runtime, match: CupMatch, step: MatchStep, now: Date): Promise<void> {
  const event = rt.event;
  // As read: a final, a join or a void written since (here or by another instance) makes this a no-op until the next look.
  const where = { id: match.id, status: match.status, attempt: match.attempt, updatedAt: match.updatedAt };
  const write = async (update: Record<string, unknown>) => {
    const after = await cupMatches().findOneAndUpdate(where, update, { returnDocument: 'after', projection: { _id: 0 } });
    if (after) keep(rt, after);
    return after;
  };
  switch (step.kind) {
    case 'none':
      return;
    case 'start':
      await write({ $set: { status: 'live', startAt: step.startAt, updatedAt: now } });
      return;
    case 'solo':
      await write({ $set: { status: 'solo', soloUntil: step.soloUntil, ...(step.startAt ? { startAt: step.startAt } : {}), updatedAt: now } });
      return;
    case 'replay': {
      if (isWordTripEvent(event)) {
        // Word Trip: both are on the page already, so the replay starts by itself a few seconds on, on new letters.
        const after = await write({
          $set: {
            status: 'live',
            seed: freshWtSeed(rt, wtGame, match.players),
            live: {},
            finals: {},
            startAt: new Date(now.getTime() + WT_REPLAY_SEC * 1000),
            updatedAt: now,
          },
          $unset: { soloUntil: '' },
          $inc: { attempt: 1 },
          $push: { history: { attempt: match.attempt, scores: step.scores, seed: match.seed, reached: Object.fromEntries(match.players.map((p) => [p, wtReached(rt, match, p)])) } },
        });
        if (after) {
          logger.info('Cup match tied: replay', { matchId: match.id, attempt: after.attempt });
          await hook('onMatchReplayed', () => cupHooks.onMatchReplayed?.(after, event));
          void pushCup(event, [...after.players], 'cup_replay', "It's a tie!", `The replay starts in ${WT_REPLAY_SEC} seconds, on new letters.`);
        }
        return;
      }
      const after = await write({
        $set: {
          status: 'open',
          // Knights: a new board from the bank, never the tied one.
          seed: isKnightsEvent(event) ? newKnightsSeed(match.seed, boardsFor(rt, match).length, newSeed) : newSeed(),
          joined: {},
          live: {},
          finals: {},
          openedAt: now,
          deadlineAt: new Date(now.getTime() + event.startWindowSec * 1000),
          updatedAt: now,
        },
        $unset: { startAt: '', soloUntil: '' },
        $inc: { attempt: 1 },
        $push: { history: { attempt: match.attempt, scores: step.scores } },
      });
      if (after) {
        logger.info('Cup match tied: replay', { matchId: match.id, attempt: after.attempt });
        await hook('onMatchReplayed', () => cupHooks.onMatchReplayed?.(after, event));
        for (const [me, them] of [after.players, [after.players[1], after.players[0]]]) {
          void pushCup(event, [me], 'cup_replay', `It's a tie! Replay now`, `${after.label}: you and ${nameOf(event, them)} tied. Join the replay.`);
        }
      }
      return;
    }
    case 'decide':
      await decide(rt, match, step.winnerId, step.decidedBy, step.result, now, write);
      return;
  }
}

async function decide(
  rt: Runtime,
  match: CupMatch,
  winnerId: string,
  decidedBy: CupDecision,
  result: Record<string, number> | CupKnightsResult,
  now: Date,
  write: (update: Record<string, unknown>) => Promise<CupMatch | null>,
) {
  const after = await write({ $set: { status: 'done', winnerId, decidedBy, result, decidedAt: now, updatedAt: now } });
  if (!after) return;
  logger.info('Cup match decided', { matchId: match.id, winnerId, decidedBy });
  await hook('onMatchDecided', () => cupHooks.onMatchDecided?.(after, rt.event));
}

/** The last match is decided: the champion, and the event is over. */
async function finish(rt: Runtime, now: Date): Promise<void> {
  const event = rt.event;
  const last = event.rounds[event.rounds.length - 1];
  const champion = last ? holderOf(rt, nodeRefOfLast(last)) : null;
  const claimed = await cupEvents().findOneAndUpdate(
    { id: event.id, phase: 'running', round: event.rounds.length, active: true, version: event.version },
    {
      $set: { phase: 'done', championId: champion ?? undefined, finishedAt: now, [`rounds.${event.rounds.length - 1}.closedAt`]: now, updatedAt: now },
      $inc: { version: 1 },
    },
    { returnDocument: 'after', projection: { _id: 0 } },
  );
  if (!claimed) return;
  rt.event = claimed;
  rt.rev += 1;
  await hook('reconcile', async () => {
    await cupHooks.reconcile?.(event.id);
  });
  logger.info('Cup finished', { eventId: event.id, championId: champion });
  // Its launch card on the feed: the timer ends and the board is the standings, matches won beside each name.
  const wins = new Map<string, number>();
  for (const match of rt.matches.values()) if (match.status === 'done' && match.winnerId && match.decidedBy !== 'absent') wins.set(match.winnerId, (wins.get(match.winnerId) ?? 0) + 1);
  // With teams, a team's line names both teammates.
  void closeTournamentLaunch(claimed.org, claimed.id, launchBoardOf(standingsOf(rt), wins, claimed.teams ? claimed.partners : undefined, claimed.memberNames));
  if (champion) void pushCup(claimed, claimed.entrants.map((e) => e.userId), 'cup_champion', `${nameOf(claimed, champion)} wins the ${claimed.name}!`, 'See the final standings and the top tipsters.');
}

const nodeRefOfLast = (round: CupRound) => `n:${round.n}:${round.nodes[0]?.slot ?? 1}`;

// ---------------------------------------------------------------- playing a match

/** The match, provided it is this viewer's and in their company's switched-on event. */
async function playersMatch(viewer: CupViewer, id: string): Promise<{ rt: Runtime; match: CupMatch }> {
  const eventId = /^(.+)-r\d+-m\d+$/.exec(id)?.[1];
  const rt = eventId ? await runtime(eventId) : null;
  if (!rt || rt.event.org !== viewer.org || !rt.event.active) throw new CupError(404, 'Match not found');
  const match = rt.matches.get(id);
  if (!match) throw new CupError(404, 'Match not found');
  if (!match.players.includes(captainOf(rt.event, viewer.userId))) throw new CupError(403, 'This is not your match');
  return { rt, match };
}

function refuse(verdict: { ok: true } | { ok: false; status: number; message: string }) {
  if (!verdict.ok) throw new CupError(verdict.status, verdict.message);
}

/** "I'm here": joins the match; the second to join starts it for both, after the countdown. */
export async function joinMatch(viewer: CupViewer, id: string) {
  const { rt, match } = await playersMatch(viewer, id);
  const now = new Date();
  refuse(mayJoin(match, viewer.userId, now));
  let current = match;
  if (!match.joined?.[viewer.userId]) {
    const after = await cupMatches().findOneAndUpdate(
      { id, status: 'open', attempt: match.attempt, deadlineAt: { $gt: now }, [`joined.${viewer.userId}`]: { $exists: false } },
      { $set: { [`joined.${viewer.userId}`]: now, updatedAt: now } },
      { returnDocument: 'after', projection: { _id: 0 } },
    );
    current = after ?? (await reloadMatch(rt, id)) ?? match;
    if (after) keep(rt, after);
  }
  if (current.status === 'open' && current.players.every((p) => current.joined?.[p])) {
    const startAt = new Date(now.getTime() + rt.event.countdownSec * 1000);
    const started = await cupMatches().findOneAndUpdate(
      { id, status: 'open', attempt: current.attempt, startAt: { $exists: false } },
      { $set: { status: 'live', startAt, updatedAt: now } },
      { returnDocument: 'after', projection: { _id: 0 } },
    );
    current = started ?? (await reloadMatch(rt, id)) ?? current;
    if (started) keep(rt, started);
  }
  return { serverNow: new Date(), match: myMatchView(rt, current, viewer.userId) };
}

/** A lone player, after the window: starts their round now. */
export async function startSolo(viewer: CupViewer, id: string) {
  const { rt, match } = await playersMatch(viewer, id);
  const now = new Date();
  refuse(mayStartSolo(match, viewer.userId, now));
  let current = match;
  if (!match.startAt) {
    const startAt = new Date(now.getTime() + rt.event.countdownSec * 1000);
    const after = await cupMatches().findOneAndUpdate(
      { id, status: 'solo', attempt: match.attempt, startAt: { $exists: false }, soloUntil: { $gt: now } },
      { $set: { startAt, updatedAt: now } },
      { returnDocument: 'after', projection: { _id: 0 } },
    );
    current = after ?? (await reloadMatch(rt, id)) ?? match;
    if (after) keep(rt, after);
  }
  // Knights: a lone player goes through as soon as they start (nobody to play; a sequential round must not wait 5 minutes).
  if (isKnightsEvent(rt.event) && current.status === 'solo' && current.startAt && runnerMoves(rt.event.org)) {
    // A later write time than the start's, so a refresh that read in between cannot put the solo copy back.
    await apply(rt, current, nextStep(withLive(rt, current), rt.event, now, seedLookup(rt.event), solutionOf(rt, current)), new Date(now.getTime() + 1));
    current = rt.matches.get(id) ?? current;
    if (current.status === 'done') kick(rt);
  }
  return { serverNow: new Date(), match: myMatchView(rt, current, viewer.userId) };
}

const PERSIST_EVERY_MS = 3000;

/**
 * A score mid-round: kept here for both pages, written to the match every few seconds.
 * `progress` (the request body's `board`, `tap`, `ok`; optional) is where the player is in the boards, kept in memory only.
 */
export async function reportLive(viewer: CupViewer, id: string, raw: unknown, progress?: unknown): Promise<void> {
  const { rt, match } = await playersMatch(viewer, id);
  const now = new Date();
  refuse(mayScore(match, viewer.userId, rt.event, now, false));
  if (isKnightsEvent(rt.event)) return reportKnights(rt, match, viewer, (progress as { knights?: unknown } | undefined)?.knights, now);
  // Word Trip: a score from a page counts for nothing; the words do (`playWordIn`).
  if (isWordTripEvent(rt.event)) return;
  const score = parseScore(raw, rt.event.maxScore);
  if (score === null) throw new CupError(400, 'Score is invalid');
  const key = `${match.id}:${match.attempt}:${viewer.userId}`;
  const board = parseLiveBoard(progress);
  if (board) {
    const was = rt.boards.get(key);
    if (!was || was.board !== board.board || was.tap !== board.tap || was.ok !== board.ok) {
      rt.boards.set(key, { ...board, at: now.getTime() });
      rt.rev += 1;
    }
  }
  const had = rt.live.get(key);
  if (had && score <= had.score) return;
  rt.live.set(key, { score, at: now.getTime() });
  rt.rev += 1;
  if (now.getTime() - (rt.persisted.get(key) ?? 0) < PERSIST_EVERY_MS) return;
  rt.persisted.set(key, now.getTime());
  await cupMatches().updateOne(
    { id, attempt: match.attempt, status: { $in: ['live', 'solo'] }, [`finals.${viewer.userId}`]: { $exists: false } },
    { $max: { [`live.${viewer.userId}.score`]: score }, $set: { [`live.${viewer.userId}.at`]: now } },
  );
}

/** The round's final score. With both in, the match is decided at once. */
export async function reportFinal(viewer: CupViewer, id: string, raw: unknown) {
  const { rt, match: held } = await playersMatch(viewer, id);
  // Knights has no final: the board decides (a right one at once, else the cap). Taken and ignored.
  if (isKnightsEvent(rt.event)) return { serverNow: new Date(), match: myMatchView(rt, held, viewer.userId) };
  // Word Trip: the server scores every word; a page's final score is never taken.
  if (isWordTripEvent(rt.event)) throw new CupError(409, 'Word Trip has no final score to send: the server scores every word');
  const match = (await reloadMatch(rt, id))!;
  const now = new Date();
  if (match.finals?.[viewer.userId]) return { serverNow: now, match: myMatchView(rt, match, viewer.userId) };
  refuse(mayScore(match, viewer.userId, rt.event, now, true));
  const score = parseScore(raw, rt.event.maxScore);
  if (score === null) throw new CupError(400, 'Score is invalid');
  const after = await cupMatches().findOneAndUpdate(
    { id, attempt: match.attempt, status: match.status, [`finals.${viewer.userId}`]: { $exists: false } },
    // The live score keeps its best: a page reopened mid-round restarted from 0.
    { $set: { [`finals.${viewer.userId}`]: { score, at: now }, [`live.${viewer.userId}.at`]: now, updatedAt: now }, $max: { [`live.${viewer.userId}.score`]: score } },
    { returnDocument: 'after', projection: { _id: 0 } },
  );
  let current = after ?? (await reloadMatch(rt, id)) ?? match;
  if (after) {
    keep(rt, after);
    const key = `${id}:${after.attempt}:${viewer.userId}`;
    rt.live.set(key, { score: Math.max(score, rt.live.get(key)?.score ?? 0), at: now.getTime() });
    if (runnerMoves(rt.event.org)) {
      await apply(rt, after, nextStep(withLive(rt, after), rt.event, now, seedLookup(rt.event), solutionOf(rt, after)), now);
      current = rt.matches.get(id) ?? current;
      if (current.status === 'done') kick(rt);
    }
  }
  return { serverNow: new Date(), match: myMatchView(rt, current, viewer.userId) };
}

// ---------------------------------------------------------------- knights

const isKnightsEvent = (event: Pick<CupEvent, 'gameKey'>) => event.gameKey === KNIGHTS;
const KNIGHTS_BANK = knightsBank as unknown as KnightsBank;

/** The grid of a match's round: 6, 8 or 9 (`gridFor`). */
const gridOf = (rt: Runtime, match: Pick<CupMatch, 'round'>) => gridFor(match.round, rt.event.rounds.length);
const boardsFor = (rt: Runtime, match: Pick<CupMatch, 'round'>) => KNIGHTS_BANK[String(gridOf(rt, match))] ?? [];

/** The match's board (both players', this attempt's), or null when the event is not knights. */
function knightsBoardOf(rt: Runtime, match: Pick<CupMatch, 'round' | 'seed'>): (KnightsBoard & { n: number }) | null {
  if (!isKnightsEvent(rt.event)) return null;
  const n = gridOf(rt, match);
  return { n, ...knightsBoardFor(KNIGHTS_BANK, n, match.seed) };
}

/** The solution, for the rules only (never a page's until decided). Undefined when not knights. */
const solutionOf = (rt: Runtime, match: CupMatch) => knightsBoardOf(rt, match)?.s;

/** A player's latest knights in this attempt: this process's, else as last written. */
function knightsOfPlayer(rt: Runtime, match: CupMatch, userId: string): number[] | undefined {
  return rt.knights.get(`${match.id}:${match.attempt}:${userId}`)?.knights ?? match.live?.[userId]?.knights;
}

/**
 * A knights board mid-round: kept here, written to the match every few
 * seconds. The moment it is the answer, the match is decided (`finished`).
 */
async function reportKnights(rt: Runtime, match: CupMatch, viewer: CupViewer, raw: unknown, now: Date): Promise<void> {
  const board = knightsBoardOf(rt, match)!;
  const knights = parseKnights(raw, board.n);
  if (!knights) throw new CupError(400, 'Board is invalid');
  const key = `${match.id}:${match.attempt}:${viewer.userId}`;
  const had = rt.knights.get(key);
  if (had?.solved) return;
  // The page re-sends an unchanged board every few seconds: written once after its last change, then nothing.
  const same = !!had && had.knights.length === knights.length && knights.every((cell) => had.knights.includes(cell));
  if (same && (rt.persisted.get(key) ?? 0) >= had.at) return;
  if (same) {
    rt.persisted.set(key, now.getTime());
    await cupMatches().updateOne(
      { id: match.id, attempt: match.attempt },
      { $set: { [`live.${viewer.userId}`]: { score: rightOf(knights, board.s), at: new Date(had.at), knights } } },
    );
    return;
  }
  const solved = isSolved(knights, board.s);
  if (!had || had.knights.length !== knights.length) rt.rev += 1;
  rt.knights.set(key, { knights, at: now.getTime(), ...(solved ? { solved: true } : {}) });
  if (solved && runnerMoves(rt.event.org)) {
    const current = rt.matches.get(match.id) ?? match;
    await apply(rt, current, nextStep(withLive(rt, current), rt.event, now, seedLookup(rt.event), board.s), now);
    if (rt.matches.get(match.id)?.status === 'done') kick(rt);
  }
  if (!solved && now.getTime() - (rt.persisted.get(key) ?? 0) < PERSIST_EVERY_MS) return;
  rt.persisted.set(key, now.getTime());
  await cupMatches().updateOne(
    { id: match.id, attempt: match.attempt },
    { $set: { [`live.${viewer.userId}`]: { score: rightOf(knights, board.s), at: now, knights } } },
  );
}

/** Resigns the viewer's knights match: the opponent wins at once. */
export async function resignMatch(viewer: CupViewer, id: string) {
  const { rt } = await playersMatch(viewer, id);
  if (!isKnightsEvent(rt.event)) throw new CupError(409, 'This game has no resign');
  const match = (await reloadMatch(rt, id))!;
  const now = new Date();
  const step = resignStep(withLive(rt, match), viewer.userId, solutionOf(rt, match) ?? []);
  if ('ok' in step) refuse(step);
  await apply(rt, match, step as MatchStep, now);
  const current = rt.matches.get(id) ?? match;
  if (current.status !== 'done') throw new CupError(409, 'The match changed: try again');
  kick(rt);
  return { serverNow: new Date(), match: myMatchView(rt, current, viewer.userId) };
}

/**
 * What a knights match adds to a view: the board (regions only) while it is
 * live, solo or done; each player's knights placed; once decided, each
 * player's right ones and the solution. Nothing for any other game.
 */
function knightsView(rt: Runtime, match: CupMatch, own = false): {
  knights?: { n: number; g: number[]; f?: number; solution?: number[] };
  placed?: Record<string, number>;
  right?: Record<string, number>;
} {
  if (!isKnightsEvent(rt.event)) return {};
  if (match.status !== 'live' && match.status !== 'solo' && match.status !== 'done') return {};
  const board = knightsBoardOf(rt, match)!;
  const placed: Record<string, number> = {};
  for (const p of match.players) placed[p] = knightsOfPlayer(rt, match, p)?.length ?? 0;
  // The starting knight (one of the answer's, the same for both players), placed and locked as Meow's starting cat.
  const f = board.s[Math.floor(board.n / 2)];
  if (match.status !== 'done') return { knights: { n: board.n, g: board.g, f }, placed };
  const result = match.result as { right?: Record<string, number> } | undefined;
  const right: Record<string, number> = {};
  for (const p of match.players) right[p] = result?.right?.[p] ?? rightOf(knightsOfPlayer(rt, match, p), board.s);
  const roundOver = rt.event.phase === 'done' || match.round < rt.event.round;
  return { knights: own || roundOver ? { n: board.n, g: board.g, f, solution: board.s } : { n: board.n, g: board.g, f }, placed, right };
}

// ---------------------------------------------------------------- word trip

/** A player's run in one attempt of a match, as this server played it. */
interface WtMem {
  run: WtRun;
  /** Their last word taken here (ms). */
  at: number;
  /** Changed since it was last written to the match. */
  dirtyAt: number;
  savedAt: number;
  timer?: NodeJS.Timeout;
}

const isWordTripEvent = (event: Pick<CupEvent, 'gameKey'>) => event.gameKey === WORD_TRIP;

let wtGame: WtGame | null = null;
let wtGameAt = 0;
let wtLoading: Promise<WtGame> | null = null;
const WT_GAME_FILE = path.resolve(__dirname, '../../game-pages/word-trip.html');

/** The game, read once and again every ten minutes (a page uploaded meanwhile is picked up; the same version is kept as it is). */
/** The game's version pinned by an event in play (set by `refresh`): no catalog reload while it is on. */
let wtPinVersion: string | null = null;
const wtPinned = new Map<string, WtGame>();
export function cupWtGames(): Collection<{ _id: string; html: string; createdAt: Date }> {
  return getDb().collection<{ _id: string; html: string; createdAt: Date }>('cup_wt_games');
}
/** Pins the game this event plays from now on: kept (by version) so a restart, or a republished catalog, plays the same. */
async function pinWtGame(rt: Runtime) {
  const game = await wordTripGame();
  await cupWtGames().updateOne({ _id: game.version }, { $setOnInsert: { html: game.html, createdAt: new Date() } }, { upsert: true });
  const after = await cupEvents().findOneAndUpdate(
    { id: rt.event.id, wtGameVersion: { $exists: false } },
    { $set: { wtGameVersion: game.version }, $inc: { version: 1 } },
    { returnDocument: 'after', projection: { _id: 0 } },
  );
  if (after && (after.version ?? 0) > (rt.event.version ?? 0)) rt.event = after;
  wtPinned.set(game.version, game);
  wtPinVersion = game.version;
  logger.info('Word Trip game pinned', { eventId: rt.event.id, version: game.version });
}
/** The event's pin, noted on every refresh (another process pinned it, or this one restarted). */
function notePin(event: CupEvent) {
  if (!isWordTripEvent(event)) return;
  if (event.wtGameVersion && event.phase !== 'done' && event.active) wtPinVersion = event.wtGameVersion;
  else if (wtPinVersion && wtPinVersion === event.wtGameVersion) wtPinVersion = null;
}

export async function wordTripGame(): Promise<WtGame> {
  if (wtPinVersion) {
    const pinned = wtPinned.get(wtPinVersion) ?? (await (async () => {
      const row = await cupWtGames().findOne({ _id: wtPinVersion! });
      if (!row) return null;
      const g = wtGame?.version === row._id && wtGame.html === row.html ? wtGame : loadWordTripGame(row.html, row._id);
      wtPinned.set(row._id, g);
      return g;
    })());
    if (pinned) {
      wtGame = pinned;
      return pinned;
    }
  }
  if (wtGame && Date.now() - wtGameAt < 10 * 60_000) return wtGame;
  if (wtLoading) return wtLoading;
  wtLoading = (async () => {
    const page = (await publicPageFor(WORD_TRIP).catch(() => null)) ?? { html: await readFile(WT_GAME_FILE, 'utf8'), version: 'repo' };
    if (!wtGame || wtGame.version !== page.version || wtGame.html !== page.html) wtGame = loadWordTripGame(page.html, page.version);
    wtGameAt = Date.now();
    return wtGame;
  })().finally(() => {
    wtLoading = null;
  });
  return wtLoading;
}
const wtRules = () => wtGame?.rules ?? WT_DEFAULT_RULES;

/**
 * `GET /cup/api/wordtrip-game?v=`: the normal game's page, for the tournament
 * page to play it in; with the version the page already holds, just that.
 */
export async function wordTripGameFor(viewer: CupViewer, have: unknown) {
  void viewer;
  const game = await wordTripGame();
  return have === game.version ? { version: game.version, same: true } : { version: game.version, html: game.html };
}

/** A match's attempts so far (its tied ones and the current one), for `wtSeen` before they are cleared. */
function wtSeenOf(rt: Runtime, match: CupMatch): { seed: number; reached: Record<string, number> }[] {
  const out = (match.history ?? []).filter((h) => typeof h.seed === 'number').map((h) => ({ seed: h.seed!, reached: h.reached ?? {} }));
  if (match.startAt) out.push({ seed: match.seed, reached: Object.fromEntries(match.players.map((p) => [p, wtReached(rt, match, p)])) });
  return out;
}

/** A fresh seed for a match restarted from outside the runner (`cup-event.ts on` after a pause). */
export async function wtFreshSeedFor(eventId: string, players: string[]): Promise<number> {
  const rt = await runtime(eventId, true);
  return rt ? freshWtSeed(rt, await wordTripGame().catch(() => null), players) : newSeed();
}

/** How far a player got in a match's current attempt (the furthest stop; -1 none played). */
function wtReached(rt: Runtime, match: CupMatch, userId: string): number {
  const mem = wtPlayer(rt, match, userId);
  return Math.max(mem?.run.gi ?? -1, reachedOf(match.live?.[userId]?.wtr));
}

/**
 * Every stop these players have been shown in this event: their qualifier runs,
 * their matches and each tied attempt before (to the furthest stop each got,
 * and the one after); a run still in play keeps its first `WT_SPAN` stops.
 */
function stopsServed(rt: Runtime, game: WtGame, userIds: string[]): Set<string> {
  const want = new Set(userIds);
  const used = new Set<string>();
  const add = (seed: unknown, reached: number) => {
    if (typeof seed === 'number') for (const k of stopsSeen(game.keyAt, seed, reached)) used.add(k);
  };
  const now = Date.now();
  for (const run of runsOf(rt).values()) {
    if (!want.has(run.userId)) continue;
    const playing = run.status === 'live' && now < runOverAt(rt, run);
    add(run.seed, playing ? WT_SPAN : run.reached ?? Math.max(runMem(rt, run)?.run.gi ?? -1, reachedOf(run.live?.wtr)));
  }
  for (const match of rt.matches.values()) {
    for (const p of match.players ?? []) {
      if (!p || !want.has(p)) continue;
      for (const h of match.history ?? []) add(h.seed, h.reached?.[p] ?? WT_SPAN);
      for (const h of match.wtSeen ?? []) add(h.seed, h.reached?.[p] ?? WT_SPAN);
      if (!match.startAt || match.status === 'scheduled' || match.status === 'betting' || match.status === 'open') continue;
      const playing = match.status === 'live' || match.status === 'solo';
      add(match.seed, playing ? WT_SPAN : wtReached(rt, match, p));
    }
  }
  return used;
}

/** A seed for a run of these players: the normal game's run, on stops none of them has been shown in this event. */
function freshWtSeed(rt: Runtime, game: WtGame | null, players: (string | null | undefined)[]): number {
  if (!game) return newSeed();
  const ids = players.filter((p): p is string => !!p);
  const used = stopsServed(rt, game, ids);
  const pick = pickFreshSeed(game.keyAt, used, newSeed());
  if (pick.clash !== null) logger.warn('Word Trip: no seed with every stop new; the first repeat comes late', { eventId: rt.event.id, players: ids, clashAt: pick.clash, used: used.size });
  return pick.seed;
}

/** A player's run in this attempt: this process's, else played again from what was last written to the match (after a restart). */
function wtPlayer(rt: Runtime, match: CupMatch, userId: string): WtMem | undefined {
  const key = `${match.id}:${match.attempt}:${userId}`;
  const mem = rt.words.get(key);
  if (mem) return mem;
  const db = match.live?.[userId];
  if (!db?.wtr || !wtGame) return undefined;
  const back: WtMem = { run: replayRun(db.wtr, wtGame.boards, match.seed, wtGame.rules), at: new Date(db.at).getTime(), dirtyAt: 0, savedAt: Date.now() };
  rt.words.set(key, back);
  return back;
}
/** A player's score and clock now: the run, else what the match holds. */
function wtScoreOf(rt: Runtime, match: CupMatch, userId: string): { score: number; added: number; words: number; gi: number } {
  const mem = wtPlayer(rt, match, userId);
  if (mem) return { score: mem.run.score, added: mem.run.added, words: mem.run.total, gi: mem.run.gi };
  const db = match.live?.[userId];
  return { score: db?.score ?? 0, added: db?.wtAdded ?? 0, words: (db?.wtr ?? []).filter((e) => e[0] === 'w').length, gi: 0 };
}

async function saveWords(match: Pick<CupMatch, 'id' | 'attempt'>, userId: string, mem: WtMem) {
  if (mem.timer) clearTimeout(mem.timer);
  mem.timer = undefined;
  if (mem.dirtyAt <= mem.savedAt) return;
  mem.savedAt = Date.now();
  // No `updatedAt`: the runner's moves are conditional on it, and a player's words are not a move.
  await cupMatches().updateOne(
    { id: match.id, attempt: match.attempt },
    { $set: { [`live.${userId}`]: { score: mem.run.score, at: new Date(mem.at), wtr: mem.run.events, wtAdded: mem.run.added } } },
  );
}

/** Word Trip words are written within this long of being taken (a restart loses at most this much). */
const WT_PERSIST_MS = 500;

/** Written to the match within WT_PERSIST_MS of a word, and once more after their last word. */
function saveSoon(match: CupMatch, userId: string, mem: WtMem) {
  const wait = WT_PERSIST_MS - (Date.now() - mem.savedAt);
  const save = () => void saveWords(match, userId, mem).catch((error) => logger.error('Cup words save failed', { matchId: match.id }, error));
  if (wait <= 0) return save();
  if (!mem.timer) {
    mem.timer = setTimeout(() => {
      mem.timer = undefined;
      save();
    }, wait);
    mem.timer.unref?.();
  }
}

/**
 * Words change only scores and counts on everyone else's screen: the state's revision goes up for them at most
 * every WT_BUMP_MS, so a hundred players finding words do not make every poll a full read (the player's own run
 * comes back with each word's answer).
 */
const WT_BUMP_MS = 3000;
const bumpTimers = new WeakMap<Runtime, NodeJS.Timeout>();
function bumpSoon(rt: Runtime) {
  if (bumpTimers.has(rt)) return;
  const timer = setTimeout(() => {
    bumpTimers.delete(rt);
    rt.rev += 1;
  }, WT_BUMP_MS);
  timer.unref?.();
  bumpTimers.set(rt, timer);
}

/** Every word of the match in the database, before it is decided. */
async function flushWords(rt: Runtime, match: CupMatch) {
  for (const p of match.players) {
    const mem = rt.words.get(`${match.id}:${match.attempt}:${p}`);
    if (mem) await saveWords(match, p, mem).catch((error) => logger.error('Cup words save failed', { matchId: match.id }, error));
  }
}

/**
 * One word (or a skip) from a player's page, `POST /cup/api/matches/:id/word`
 * `{ stop, word, t }` or `{ skip: true, stop, t }`: `t` is the time on the run's
 * clock (seconds) when the page took it. Played here against the same stop and
 * rules (`playRunWord`); the answer says whether it counted, and the run as the
 * server has it (score, stop, seconds earned).
 */
export async function playWordIn(viewer: CupViewer, id: string, body: { stop?: unknown; word?: unknown; t?: unknown; skip?: unknown } | undefined) {
  const { rt, match } = await playersMatch(viewer, id);
  if (!isWordTripEvent(rt.event)) throw new CupError(409, 'This game has no words');
  const game = await wordTripGame();
  const now = new Date();
  let mem = wtPlayer(rt, match, viewer.userId);
  const may = mayPlayWord(match, viewer.userId, mem?.run, now, game.rules);
  if (may.ok !== true) throw new CupError(may.status, may.message);
  if (!mem) {
    mem = { run: newRun(), at: now.getTime(), dirtyAt: 0, savedAt: 0 };
    rt.words.set(`${match.id}:${match.attempt}:${viewer.userId}`, mem);
  }
  const run = mem.run;
  const { t, clamped } = wordTimeOf(body?.t, may.arrived);
  const changed = () => {
    mem!.at = now.getTime();
    mem!.dirtyAt = now.getTime();
    bumpSoon(rt);
    saveSoon(match, viewer.userId, mem!);
  };
  if (body?.skip === true) {
    const skipped = playRunSkip(run, body.stop, t, game.rules);
    if (skipped.ok) changed();
    return { serverNow: new Date(), skip: skipped, score: run.score, gi: run.gi, added: run.added };
  }
  const verdict = playRunWord(run, game.boards(match.seed, run.gi), body?.stop, body?.word, t, game.rules, clamped);
  if (verdict.ok) changed();
  return { serverNow: new Date(), verdict, score: run.score, gi: run.gi, added: run.added };
}

/** When each player's clock runs out (ms), as the server has their run. */
function wtEndsOf(rt: Runtime, match: CupMatch): Record<string, number> {
  const out: Record<string, number> = {};
  if (!match.startAt) return out;
  for (const p of match.players) out[p] = new Date(match.startAt).getTime() + runEndsSec({ added: wtScoreOf(rt, match, p).added }, wtRules()) * 1000;
  return out;
}

/** What a Word Trip match adds to a view: each player's words found (a count) and when their clock runs out. Never their words or letters. */
function wordTripView(rt: Runtime, match: CupMatch) {
  if (!isWordTripEvent(rt.event) || (match.status !== 'live' && match.status !== 'solo' && match.status !== 'done')) return {};
  const wtWords: Record<string, number> = {};
  for (const p of match.players) wtWords[p] = wtScoreOf(rt, match, p).words;
  return { wtWords, wtEnds: wtEndsOf(rt, match), wtRound: wtRules().ROUND };
}

/** The viewer's own run and the opponent's, for their match screen. */
function wordTripMine(rt: Runtime, match: CupMatch, userId: string) {
  if (!isWordTripEvent(rt.event)) return {};
  const them = match.players[0] === userId ? match.players[1] : match.players[0];
  const ends = wtEndsOf(rt, match);
  const me = wtScoreOf(rt, match, userId);
  const opp = wtScoreOf(rt, match, them);
  const best = (wtPlayer(rt, match, userId)?.run.events ?? []).reduce((b, e) => (e[0] === 'w' && e[2].length > b.length ? e[2] : b), '');
  return {
    ...wordTripView(rt, match),
    wtMe: { score: me.score, words: me.words, endsAt: ends[userId], best },
    wtOpp: { score: opp.score, words: opp.words, endsAt: ends[them] },
  };
}

/**
 * The TV's live boards (dashboard only): for every match of the round being
 * played that is on or decided, each player's stop (its letters, as dealt),
 * their words on it, their score, words in all, and when their clock runs out.
 */
export function wordTripTvOf(eventId: string) {
  const rt = runtimes.get(eventId);
  if (!rt || !isWordTripEvent(rt.event)) return undefined;
  const out: Record<string, Record<string, WtBoardView>> = {};
  for (const m of rt.matches.values()) {
    if (m.round !== rt.event.round && !(m.status === 'live' || m.status === 'solo')) continue;
    if (m.status !== 'live' && m.status !== 'solo' && m.status !== 'done') continue;
    out[m.id] = wtBoardsOf(rt, m);
  }
  return out;
}

/** Both players' boards in one match, as the TV shows them (built from what this process holds: no reads). */
function wtBoardsOf(rt: Runtime, m: CupMatch): Record<string, WtBoardView> {
  const ends = wtEndsOf(rt, m);
  const row: Record<string, WtBoardView> = {};
  for (const p of m.players) {
    const mem = wtPlayer(rt, m, p);
    const s = wtScoreOf(rt, m, p);
    row[p] = { score: s.score, words: s.words, gi: s.gi, letters: wtGame && m.startAt ? wtGame.boards(m.seed, s.gi).letters : '', found: mem?.run.found[s.gi] ?? [], endsAt: ends[p] };
  }
  return row;
}

// ---------------------------------------------------------------- the qualifier (Word Trip)

/**
 * Round 1 of a Word Trip Tournament with `qualifier`: two normal runs each,
 * on letters of their own, best counts; the top power of two go on, ranked,
 * into the bracket (`cup-rules.ts` rankQualifier). Each run is a `cup_runs`
 * document (one per player per attempt, `_id` its id), played and checked
 * exactly as a match's run. The event stays in its lobby phase until the cut
 * is made; the lobby stays open to the end of attempt 2's start window.
 */
export function cupRuns(): Collection<CupRun> {
  return getDb().collection<CupRun>('cup_runs');
}
const isQualifierEvent = (event: Pick<CupEvent, 'gameKey' | 'qualifier'>) => event.gameKey === WORD_TRIP && event.qualifier === true;
const qualRunId = (eventId: string, attempt: number, userId: string) => `${eventId}-q${attempt}-${userId}`;
const stageAttempt = (stage: QualStage) => (stage === 'a1' ? 1 : stage === 'a2' ? 2 : 3);

/** The qualifier's runs, kept with the runtime (read with each refresh while the qualifier is on). */
const qualRuns = new Map<string, Map<string, CupRun>>();
const runsOf = (rt: Runtime) => qualRuns.get(rt.event.id) ?? new Map<string, CupRun>();
/** Events whose runs are all closed and loaded: after the cut they never change, so they are not read again. */
const runsFinal = new Set<string>();
async function refreshRuns(rt: Runtime) {
  if (!isQualifierEvent(rt.event) || !rt.event.qual) return;
  if (rt.event.qual.done && runsFinal.has(rt.event.id)) return;
  // Without each run's word list: this process has the words of the runs it served; the others' (after a restart) once below.
  const rows = await cupRuns().find({ eventId: rt.event.id }, { projection: { _id: 0, 'live.wtr': 0 } }).toArray();
  const map = runsOf(rt);
  const need: string[] = [];
  for (const row of rows) {
    const had = map.get(row.id);
    if (had && had.updatedAt.getTime() > row.updatedAt.getTime()) continue;
    if (!had || had.updatedAt.getTime() !== row.updatedAt.getTime()) rt.rev += 1;
    if (row.live && had?.live?.wtr) row.live.wtr = had.live.wtr;
    map.set(row.id, row);
    if (row.live && !row.live.wtr && !rt.words.has(`run:${row.id}`) && row.reached == null) need.push(row.id);
  }
  if (need.length) {
    const words = await cupRuns().find({ _id: { $in: need } as never }, { projection: { _id: 0, id: 1, 'live.wtr': 1 } }).toArray();
    for (const w of words) {
      const row = map.get(w.id);
      if (row?.live && w.live?.wtr) row.live.wtr = w.live.wtr;
    }
  }
  qualRuns.set(rt.event.id, map);
  if (rt.event.qual.done) runsFinal.add(rt.event.id);
}
const keepRun = (rt: Runtime, run: CupRun) => {
  const map = runsOf(rt);
  map.set(run.id, run);
  qualRuns.set(rt.event.id, map);
  rt.rev += 1;
};

/** A run's player state: this process's, else played again from the run as last written. */
function runMem(rt: Runtime, run: CupRun): WtMem | undefined {
  const key = `run:${run.id}`;
  const mem = rt.words.get(key);
  if (mem) return mem;
  if (!run.live?.wtr || !wtGame) return undefined;
  const back: WtMem = { run: replayRun(run.live.wtr, wtGame.boards, run.seed, wtGame.rules), at: new Date(run.live.at).getTime(), dirtyAt: 0, savedAt: Date.now() };
  rt.words.set(key, back);
  return back;
}
function runScore(rt: Runtime, run: CupRun): { score: number; added: number; words: number } {
  if (run.status === 'done' && run.score != null) return { score: run.score, added: run.live?.wtAdded ?? 0, words: (run.live?.wtr ?? []).filter((e) => e[0] === 'w').length };
  const mem = runMem(rt, run);
  if (mem) return { score: mem.run.score, added: mem.run.added, words: mem.run.total };
  return { score: run.live?.score ?? 0, added: run.live?.wtAdded ?? 0, words: (run.live?.wtr ?? []).filter((e) => e[0] === 'w').length };
}
/** When a run's clock runs out (ms), and when its last words stop being taken. */
const runEndsAt = (rt: Runtime, run: CupRun) => new Date(run.startAt).getTime() + runEndsSec({ added: runScore(rt, run).added }, wtRules()) * 1000;
const runOverAt = (rt: Runtime, run: CupRun) => runEndsAt(rt, run) + WT_GRACE_SEC * 1000;

async function saveRun(run: CupRun, mem: WtMem) {
  if (mem.timer) clearTimeout(mem.timer);
  mem.timer = undefined;
  if (mem.dirtyAt <= mem.savedAt) return;
  mem.savedAt = Date.now();
  await cupRuns().updateOne({ _id: run.id as never, status: 'live' }, { $set: { live: { score: mem.run.score, at: new Date(mem.at), wtr: mem.run.events, wtAdded: mem.run.added } } });
}
function saveRunSoon(run: CupRun, mem: WtMem) {
  const wait = PERSIST_EVERY_MS - (Date.now() - mem.savedAt);
  const save = () => void saveRun(run, mem).catch((error) => logger.error('Cup run save failed', { runId: run.id }, error));
  if (wait <= 0) return save();
  if (!mem.timer) {
    mem.timer = setTimeout(() => {
      mem.timer = undefined;
      save();
    }, wait);
    mem.timer.unref?.();
  }
}

/** `POST /cup/api/qualifier/join`: the viewer's run of the attempt open now (made once; asking again returns it). */
export async function joinQualifier(viewer: CupViewer, askedId?: unknown) {
  const rt = await runtimeFor(viewer, askedId);
  if (!rt) throw new CupError(404, 'The tournament is not on');
  const event = rt.event;
  const q = event.qual;
  if (!isQualifierEvent(event) || !q || event.drawnAt || event.phase !== 'lobby') throw new CupError(409, 'The qualifier is not on');
  const attempt = stageAttempt(q.stage);
  const id = qualRunId(event.id, attempt, viewer.userId);
  const had = runsOf(rt).get(id);
  const now = new Date();
  let inLobby = (event.lobbyJoined ?? []).includes(viewer.userId);
  let joinedAt = event.lobbyJoinedAt?.[viewer.userId];
  if (!inLobby) {
    // Just joined: a refresh that read the event before the join may have put back an older copy here.
    const fresh = await cupEvents().findOne({ id: event.id }, { projection: { lobbyJoined: 1, lobbyJoinedAt: 1 } });
    inLobby = (fresh?.lobbyJoined ?? []).includes(viewer.userId);
    joinedAt = fresh?.lobbyJoinedAt?.[viewer.userId];
  }
  const verdict = mayJoinAttempt(q, viewer.userId, inLobby ? new Date(joinedAt ?? q.openedAt) : null, !!had, now);
  if (!verdict.ok) throw new CupError(verdict.status, verdict.message);
  if (had) return { serverNow: now, run: runView(rt, had) };
  const doc: CupRun = {
    id,
    eventId: event.id,
    org: event.org,
    userId: viewer.userId,
    attempt,
    seed: freshWtSeed(rt, await wordTripGame().catch(() => null), [viewer.userId]),
    status: 'live',
    joinedAt: now,
    startAt: new Date(now.getTime() + event.countdownSec * 1000),
    createdAt: now,
    updatedAt: now,
  };
  try {
    await cupRuns().insertOne({ _id: id, ...doc } as unknown as CupRun);
    keepRun(rt, doc);
    return { serverNow: new Date(), run: runView(rt, doc) };
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const row = await cupRuns().findOne({ _id: id as never }, { projection: { _id: 0 } });
    if (row) keepRun(rt, row);
    return { serverNow: new Date(), run: row ? runView(rt, row) : null };
  }
}

/** `POST /cup/api/runs/:id/word`: one word (or a skip) of the viewer's own qualifier run, played again here as a match's. */
export async function playRunWordIn(viewer: CupViewer, id: string, body: { stop?: unknown; word?: unknown; t?: unknown; skip?: unknown } | undefined) {
  const eventId = /^(.+)-q\d-.+$/.exec(id)?.[1];
  const rt = eventId ? await runtime(eventId) : null;
  if (!rt || rt.event.org !== viewer.org || !rt.event.active) throw new CupError(404, 'Run not found');
  const run = runsOf(rt).get(id);
  if (!run || run.userId !== viewer.userId) throw new CupError(404, 'Run not found');
  if (run.status !== 'live') throw new CupError(409, 'This run is over');
  const game = await wordTripGame();
  const now = new Date();
  let mem = runMem(rt, run);
  const arrived = (now.getTime() - new Date(run.startAt).getTime()) / 1000;
  if (arrived < -2) throw new CupError(409, 'Your run has not started');
  // The same rule as a match's: by the run's clock out + WT_GRACE_SEC (runOverAt), when the attempt closes.
  if (now.getTime() > runOverAt(rt, run)) throw new CupError(409, 'Your time is up');
  if (!mem) {
    mem = { run: newRun(), at: now.getTime(), dirtyAt: 0, savedAt: 0 };
    rt.words.set(`run:${run.id}`, mem);
  }
  const { t, clamped } = wordTimeOf(body?.t, arrived);
  const changed = () => {
    mem!.at = now.getTime();
    mem!.dirtyAt = now.getTime();
    bumpSoon(rt);
    saveRunSoon(run, mem!);
  };
  if (body?.skip === true) {
    const skipped = playRunSkip(mem.run, body.stop, t, game.rules);
    if (skipped.ok) changed();
    return { serverNow: new Date(), skip: skipped, score: mem.run.score, gi: mem.run.gi, added: mem.run.added };
  }
  const verdict = playRunWord(mem.run, game.boards(run.seed, mem.run.gi), body?.stop, body?.word, t, game.rules, clamped);
  if (verdict.ok) changed();
  return { serverNow: new Date(), verdict, score: mem.run.score, gi: mem.run.gi, added: mem.run.added };
}

function runView(rt: Runtime, run: CupRun) {
  const s = runScore(rt, run);
  return { id: run.id, attempt: run.attempt, status: run.status, seed: run.seed, startAt: run.startAt, endsAt: runEndsAt(rt, run), score: s.score, words: s.words };
}

/** Everyone's qualifier so far, for the ranking: attempts, the extra run, all-time best, lobby order. */
async function qualEntries(rt: Runtime, allTime: Map<string, number> | null): Promise<QualEntry[]> {
  const byUser = new Map<string, QualEntry>();
  const order = new Map((rt.event.lobbyJoined ?? []).map((u, i) => [u, i]));
  for (const run of runsOf(rt).values()) {
    const e = byUser.get(run.userId) ?? { userId: run.userId, attempts: [null, null] as [number | null, number | null], extra: null, allTimeBest: allTime?.get(run.userId) ?? null, order: order.get(run.userId) ?? 1e6 };
    const s = runScore(rt, run).score;
    if (run.attempt === 1) e.attempts[0] = s;
    else if (run.attempt === 2) e.attempts[1] = s;
    else e.extra = s;
    byUser.set(run.userId, e);
  }
  return [...byUser.values()];
}
async function allTimeBests(event: CupEvent): Promise<Map<string, number>> {
  const rows = await gameScores().find({ gameId: catalogScoreId(WORD_TRIP), org: event.org }, { projection: { _id: 0, userId: 1, score: 1 } }).toArray();
  return new Map(rows.map((r) => [r.userId, r.score]));
}

/** The runner's step for a qualifier: open attempt 1 at the start, attempt 2 when 1 is over, the tie-break if needed, then the cut. */
async function tickQualifier(rt: Runtime, now: Date) {
  const event = rt.event;
  await refreshRuns(rt);
  const q = event.qual;
  if (!q) {
    const claimed = await cupEvents().findOneAndUpdate(
      { id: event.id, phase: 'lobby', active: true, qual: { $exists: false }, drawnAt: { $exists: false } },
      { $set: { qual: { stage: 'a1', openedAt: now, windowSec: event.startWindowSec, bests: Object.fromEntries(await allTimeBests(event)) }, updatedAt: now }, $inc: { version: 1 } },
      { returnDocument: 'after', projection: { _id: 0 } },
    );
    if (claimed) {
      rt.event = claimed;
      rt.rev += 1;
      logger.info('Cup qualifier: attempt 1 open', { eventId: event.id });
      void pushCup(claimed, [...(claimed.lobbyJoined ?? [])], 'cup_match_open', claimed.name, `The qualifier is on. Play attempt 1 within ${claimed.startWindowSec} seconds.`);
    }
    return;
  }
  const attempt = stageAttempt(q.stage);
  const runs = [...runsOf(rt).values()].filter((r) => r.attempt === attempt);
  const windowClosed = now.getTime() >= new Date(q.openedAt).getTime() + q.windowSec * 1000;
  const cap = attemptCapAt(q.openedAt, q.windowSec, event.countdownSec, wtRules());
  if (!windowClosed || !(runs.every((r) => now.getTime() >= runOverAt(rt, r)) || now.getTime() >= cap)) return;
  // The attempt is over: every run's words in, its score fixed.
  for (const run of runs.filter((r) => r.status === 'live')) {
    const mem = rt.words.get(`run:${run.id}`);
    if (mem) await saveRun(run, mem).catch(() => undefined);
    const s = runScore(rt, run);
    const reached = Math.max(runMem(rt, run)?.run.gi ?? -1, reachedOf(run.live?.wtr));
    const after = await cupRuns().findOneAndUpdate({ _id: run.id as never, status: 'live' }, { $set: { status: 'done', score: s.score, reached, endedAt: now, updatedAt: now } }, { returnDocument: 'after', projection: { _id: 0 } });
    if (after) keepRun(rt, after);
  }
  const at = new Date();
  if (q.stage === 'a1') {
    const claimed = await cupEvents().findOneAndUpdate(
      { id: event.id, 'qual.stage': 'a1', drawnAt: { $exists: false } },
      { $set: { qual: { stage: 'a2', openedAt: at, windowSec: q.windowSec, a1At: q.openedAt }, updatedAt: at }, $inc: { version: 1 } },
      { returnDocument: 'after', projection: { _id: 0 } },
    );
    if (claimed) {
      rt.event = claimed;
      rt.rev += 1;
      logger.info('Cup qualifier: attempt 2 open', { eventId: event.id });
      void pushCup(claimed, [...(claimed.lobbyJoined ?? [])], 'cup_match_open', claimed.name, `Attempt 2 is on. Play it within ${q.windowSec} seconds: your best counts.`);
    }
    return;
  }
  // The last tie-break: the all-time bests as they were when attempt 1 opened (a run played meanwhile can't change them).
  const result = rankQualifier(await qualEntries(rt, q.bests ? new Map(Object.entries(q.bests)) : await allTimeBests(event)), q.stage === 'extra');
  if (q.stage === 'a2' && result.needExtra.length) {
    const claimed = await cupEvents().findOneAndUpdate(
      { id: event.id, 'qual.stage': 'a2', drawnAt: { $exists: false } },
      { $set: { qual: { ...q, stage: 'extra', openedAt: at, extraUserIds: result.needExtra, spots: result.spots, cut: result.cut }, lobbyClosedAt: at, updatedAt: at }, $inc: { version: 1 } },
      { returnDocument: 'after', projection: { _id: 0 } },
    );
    if (claimed) {
      rt.event = claimed;
      rt.rev += 1;
      logger.info('Cup qualifier: tie at the cut, an extra run', { eventId: event.id, tied: result.needExtra.length, spots: result.spots });
      void pushCup(claimed, result.needExtra, 'cup_match_open', claimed.name, `A tie at the cut! Play one extra run within ${q.windowSec} seconds.`);
    }
    return;
  }
  await finishQualifier(rt, result, at);
}

/** The cut: the top P, ranked, become the bracket's entrants (rank = seed), and round 1 is written. */
async function finishQualifier(rt: Runtime, result: QualResult, now: Date) {
  const event = rt.event;
  const roster = await rosterOf(event);
  const names = new Map(roster.map((r) => [r.userId, r.name]));
  const entries = new Map((await qualEntries(rt, null)).map((e) => [e.userId, e]));
  const top = result.ranked.slice(0, result.cut);
  const entrants: CupEntrant[] = top.map((userId, i) => ({ userId, name: names.get(userId) ?? 'Colleague', seed: i + 1, best: qualBest(entries.get(userId) ?? { attempts: [null, null] }), boardRank: null }));
  const rounds = buildDraw(entrants.length, event.topN).map((r, _, all) => ({ ...r, ...bracketRoundName(r.n, all.length, r.nodes.length) }));
  const none = entrants.length < 2;
  const claimed = await cupEvents().findOneAndUpdate(
    { id: event.id, phase: 'lobby', drawnAt: { $exists: false } },
    {
      $set: {
        ...(none ? { phase: 'done' as const, finishedAt: now, ...(entrants[0] ? { championId: entrants[0].userId } : {}) } : {}),
        entrants,
        rounds,
        drawnAt: now,
        round: 0,
        lobbyClosedAt: event.lobbyClosedAt ?? now,
        qual: { ...event.qual!, done: true, cut: result.cut, ranking: result.ranked, doneAt: now },
        updatedAt: now,
      },
      $inc: { version: 1 },
    },
    { returnDocument: 'after', projection: { _id: 0 } },
  );
  if (!claimed) return;
  rt.event = claimed;
  rt.rev += 1;
  logger.info('Cup qualifier: cut made', { eventId: event.id, played: result.ranked.length, cut: result.cut });
  if (none) return;
  await createRoundMatches(rt, 1, now, 'scheduled');
  const out = result.ranked.slice(result.cut);
  void pushCup(claimed, top, 'cup_match_open', claimed.name, `You're in the top ${result.cut}! Your first match is opening.`);
  if (out.length) void pushCup(claimed, out, 'cup_lobby', claimed.name, `You didn't make the top ${result.cut} this time. Watch and bet on the last rounds.`);
}

/** The qualifier as pages and the TV draw it (the contract): stage, cut, every player's best, rank and status. */
function qualifierView(rt: Runtime) {
  const event = rt.event;
  const q = event.qual;
  if (!isQualifierEvent(event) || !q) return undefined;
  const runs = [...runsOf(rt).values()];
  const now = Date.now();
  const entries: QualEntry[] = [];
  const byUser = new Map<string, { attempts: [number | null, number | null]; extra: number | null; playing: boolean }>();
  for (const run of runs) {
    const row = byUser.get(run.userId) ?? { attempts: [null, null] as [number | null, number | null], extra: null, playing: false };
    const s = runScore(rt, run).score;
    if (run.attempt === 1) row.attempts[0] = s;
    else if (run.attempt === 2) row.attempts[1] = s;
    else row.extra = s;
    if (run.status === 'live' && now < runOverAt(rt, run)) row.playing = true;
    byUser.set(run.userId, row);
  }
  const order = new Map((event.lobbyJoined ?? []).map((u, i) => [u, i]));
  for (const [userId, row] of byUser) entries.push({ userId, attempts: row.attempts, extra: row.extra, order: order.get(userId) ?? 1e6 });
  // When this view next changes by the clock alone: a playing run's clock out, the window closing.
  const changes = [...runs.filter((r) => r.status === 'live').map((r) => runOverAt(rt, r)), new Date(q.openedAt).getTime() + q.windowSec * 1000].filter((t) => t > now);
  rt.qualNextAt = q.done || !changes.length ? undefined : Math.min(...changes) + 50;
  const ranked = q.done && q.ranking ? q.ranking : rankQualifier(entries, q.stage === 'extra').ranked;
  const cut = q.done ? q.cut ?? 0 : q.stage === 'extra' ? q.cut ?? qualifierCut(ranked.length) : qualifierCut(ranked.length);
  const names = new Map((rosterCache.get(event.id)?.rows ?? []).map((r) => [r.userId, r.name] as const));
  for (const e of event.entrants ?? []) names.set(e.userId, e.name);
  const tied = new Set(q.stage === 'extra' && !q.done ? q.extraUserIds ?? [] : []);
  const rows = ranked.map((userId, i) => {
    const row = byUser.get(userId) ?? { attempts: [null, null] as [number | null, number | null], extra: null, playing: false };
    const photo = photoOf(rt, userId);
    return {
      userId,
      firstName: firstNameOf(names.get(userId)),
      ...(photo ? { faceVer: /\/(k[^/]+|d\d+)\//.exec(photo)?.[1] ?? photo } : {}),
      best: Math.max(row.attempts[0] ?? 0, row.attempts[1] ?? 0),
      combined: (row.attempts[0] ?? 0) + (row.attempts[1] ?? 0),
      attempts: (row.attempts[0] != null ? 1 : 0) + (row.attempts[1] != null ? 1 : 0),
      playing: row.playing,
      // Joined late: their first attempt is attempt 2.
      ...(row.attempts[0] == null && row.attempts[1] != null ? { late: true } : {}),
      ...(row.extra != null ? { extraScore: row.extra } : {}),
      rank: i + 1,
      status: (q.done ? (i < cut ? 'in' : 'out') : tied.has(userId) ? 'tied' : 'pending') as 'in' | 'out' | 'tied' | 'pending',
    };
  });
  const attempt = q.stage === 'a1' ? 1 : 2;
  const live = runs.filter((r) => r.attempt === stageAttempt(q.stage));
  const windowEnd = new Date(q.openedAt).getTime() + q.windowSec * 1000;
  // The attempt's real end: while its window is open, a run started at the last moment (its countdown, the base clock, the grace);
  // every run's own end (with the seconds it earned) once started; never past the cap. Every row still playing ends by then.
  const lastStart = now < windowEnd ? windowEnd + (event.countdownSec + runEndsSec(newRun(), wtRules()) + WT_GRACE_SEC) * 1000 : windowEnd;
  const attemptEndsAt = q.done ? undefined : Math.min(attemptCapAt(q.openedAt, q.windowSec, event.countdownSec, wtRules()), Math.max(lastStart, ...live.map((r) => runOverAt(rt, r))));
  return {
    attempt,
    stage: q.stage,
    done: !!q.done,
    windowEndsAt: windowEnd,
    ...(attemptEndsAt ? { attemptEndsAt } : {}),
    cut,
    played: ranked.length,
    rows,
    ...(q.stage === 'extra' ? { tiebreak: { spots: q.spots ?? 0, userIds: q.extraUserIds ?? [] } } : {}),
  };
}

/** The phase as the contract names it: lobby, qualifier, qualifier_tiebreak, bracket, done. */
function contractPhase(event: CupEvent): 'lobby' | 'qualifier' | 'qualifier_tiebreak' | 'bracket' | 'done' {
  if (event.phase === 'done') return 'done';
  if (event.phase === 'running' || event.drawnAt) return 'bracket';
  if (event.qual) return event.qual.stage === 'extra' ? 'qualifier_tiebreak' : 'qualifier';
  return 'lobby';
}

/** The viewer's qualifier: their runs, best, rank, and whether they may play the attempt open now. */
function qualMe(rt: Runtime, userId: string, view: ReturnType<typeof qualifierView>) {
  const event = rt.event;
  const q = event.qual;
  if (!q || !view) return undefined;
  const runs = [...runsOf(rt).values()].filter((r) => r.userId === userId).sort((a, b) => a.attempt - b.attempt);
  const row = view.rows.find((r) => r.userId === userId);
  const inLobby = (event.lobbyJoined ?? []).includes(userId);
  const attempt = stageAttempt(q.stage);
  const mine = runs.find((r) => r.attempt === attempt);
  const canJoin = !q.done && !mine && inLobby && Date.now() < view.windowEndsAt && (q.stage !== 'extra' || (q.extraUserIds ?? []).includes(userId));
  return {
    stage: q.stage,
    done: !!q.done,
    inLobby,
    runs: runs.map((r) => runView(rt, r)),
    best: row?.best ?? null,
    combined: row?.combined ?? null,
    rank: row?.rank ?? null,
    status: row?.status ?? null,
    cut: view.cut,
    played: view.played,
    canJoin,
    tied: (q.extraUserIds ?? []).includes(userId) && q.stage === 'extra',
  };
}

// ---------------------------------------------------------------- void (for HR, through cup-bets)

/**
 * Voids a match's result, or a match in play: it is played again from the
 * start (a top-N match gets a new betting lobby, in its turn). Refused once
 * its winner has been drawn into a later round. Bets are refunded by the
 * `onMatchVoided` hook.
 */
export async function voidMatchResult(viewer: CupViewer, id: string) {
  if (!viewer.hr) throw new CupError(403, 'Only HR can void a result');
  const eventId = /^(.+)-r\d+-m\d+$/.exec(id)?.[1];
  const rt = eventId ? await runtime(eventId, true) : null;
  if (!rt || rt.event.org !== viewer.org) throw new CupError(404, 'Match not found');
  const match = rt.matches.get(id);
  if (!match) throw new CupError(404, 'Match not found');
  if (match.status === 'scheduled' || match.status === 'betting') throw new CupError(409, 'This match has not been played yet');
  const event = rt.event;
  const tooLate = () => new CupError(409, `Too late: ${match.winnerId ? nameOf(event, match.winnerId) : 'the winner'} is already in the next round`);
  // Once the next round is open, every winner of this one is in it (a match or a free pass).
  if (match.round < event.round) throw tooLate();
  if (match.status === 'done' && match.winnerId) {
    const later = [...rt.matches.values()].some((m) => m.round > match.round && m.players.includes(match.winnerId!));
    const passed = event.rounds.slice(match.round).some((r) => r.byes?.includes(match.winnerId!));
    if (later || passed) throw tooLate();
  }
  const now = new Date();
  const sequential = match.kind === 'sequential';
  const after = await cupMatches().findOneAndUpdate(
    { id, status: match.status, attempt: match.attempt },
    {
      $set: {
        status: sequential ? 'scheduled' : 'open',
        seed: isWordTripEvent(event) ? freshWtSeed(rt, await wordTripGame().catch(() => null), match.players) : newSeed(),
        joined: {},
        live: {},
        finals: {},
        updatedAt: now,
        ...(sequential ? {} : { openedAt: now, deadlineAt: new Date(now.getTime() + event.startWindowSec * 1000) }),
      },
      $unset: {
        startAt: '',
        soloUntil: '',
        winnerId: '',
        decidedBy: '',
        decidedAt: '',
        result: '',
        bettingAt: '',
        bettingEndsAt: '',
        // A fresh play: earlier ties no longer count towards the replay limit.
        history: '',
        ...(sequential ? { openedAt: '', deadlineAt: '' } : {}),
      },
      $inc: { attempt: 1 },
      $push: {
        voids: { by: viewer.userId, at: now },
        // Word Trip: what was played stays seen (the history is cleared just above): its stops are never dealt to them again.
        ...(isWordTripEvent(event) ? { wtSeen: { $each: wtSeenOf(rt, match) } } : {}),
      },
    },
    { returnDocument: 'after', projection: { _id: 0 } },
  );
  if (!after) throw new CupError(409, 'The match changed: try again');
  // Then the event, on the version read above: if a runner opened the next round (or finished the Cup) on the
  // result in the meantime, this fails and the void is undone. A runner that reads after this sees the match again.
  const final = event.phase === 'done' && match.round === event.rounds.length;
  const moved = await cupEvents().findOneAndUpdate(
    { id: event.id, version: event.version, round: event.round, phase: event.phase },
    final
      ? { $set: { phase: 'running', updatedAt: now }, $unset: { championId: '', finishedAt: '', [`rounds.${match.round - 1}.closedAt`]: '' }, $inc: { version: 1 } }
      : { $set: { updatedAt: now }, $inc: { version: 1 } },
    { returnDocument: 'after', projection: { _id: 0 } },
  );
  if (!moved) {
    const back = await cupMatches().findOneAndReplace(
      { id, attempt: after.attempt, status: after.status, updatedAt: after.updatedAt },
      { ...match },
      { returnDocument: 'after', projection: { _id: 0 } },
    );
    if (back) keep(rt, back);
    else logger.error('Cup void could not be undone', { matchId: id });
    throw new CupError(409, 'The tournament moved on meanwhile: look again and try again');
  }
  keep(rt, after);
  rt.event = moved;
  activeIds.at = 0;
  logger.info('Cup match voided', { matchId: id, by: viewer.userId });
  kick(rt);
  await hook('onMatchVoided', () => cupHooks.onMatchVoided?.(after, rt.event, viewer.userId));
  if (!sequential) void pushOpen(rt.event, after);
  return { match: matchView(rt, after) };
}

// ---------------------------------------------------------------- what a page shows

type CurrentStage = { matchId: string; kind: 'betting' | 'live' };

const person = (rt: Runtime, userId: string | null) => {
  if (!userId) return null;
  const e = rt.event.entrants.find((x) => x.userId === userId);
  // Word Trip: faces go once, in the state's `photos` map (asked for by version), not in every match of every poll.
  return isWordTripEvent(rt.event) ? { userId, name: e?.name ?? 'Colleague', seed: e?.seed ?? null, rank: e?.seed ?? null } : { userId, name: e?.name ?? 'Colleague', seed: e?.seed ?? null, photoUrl: photoOf(rt, userId) };
};

function liveOf(rt: Runtime, match: CupMatch): Record<string, number> | undefined {
  if (match.status !== 'live' && match.status !== 'solo') return undefined;
  // Knights: no correctness count during play (`placed` is in the knights view).
  if (isKnightsEvent(rt.event)) return undefined;
  const out: Record<string, number> = {};
  if (isWordTripEvent(rt.event)) {
    // The server's own totals, from the words it took.
    for (const p of match.players) out[p] = wtScoreOf(rt, match, p).score;
    return out;
  }
  for (const p of match.players) {
    const mem = rt.live.get(`${match.id}:${match.attempt}:${p}`)?.score;
    const db = match.finals?.[p]?.score ?? match.live?.[p]?.score;
    const best = Math.max(mem ?? -1, db ?? -1);
    if (best >= 0) out[p] = best;
  }
  return out;
}

/**
 * Each player's board, for a match in play: `{}` until their page reports one (an old page never does, and viewers show scores only).
 * Memory only: after a restart it fills again with the next tap.
 */
function liveBoardOf(rt: Runtime, match: CupMatch): Record<string, LiveBoard & { at: string }> | undefined {
  if (match.status !== 'live' && match.status !== 'solo') return undefined;
  const out: Record<string, LiveBoard & { at: string }> = {};
  for (const p of match.players) {
    const b = p ? rt.boards.get(`${match.id}:${match.attempt}:${p}`) : undefined;
    if (b) out[p] = { board: b.board, ...(b.tap !== undefined ? { tap: b.tap, ok: b.ok } : {}), at: new Date(b.at).toISOString() };
  }
  return out;
}

/** One match as the bracket and the watch list show it. */
function matchView(rt: Runtime, match: CupMatch) {
  const event = rt.event;
  const liveBoard = liveBoardOf(rt, match);
  const kv = knightsView(rt, match);
  const withPlaced = (p: ReturnType<typeof person>) => (p && kv.placed ? { ...p, placed: kv.placed[p.userId] ?? 0 } : p);
  return {
    ...kv,
    ...wordTripView(rt, match),
    id: match.id,
    slot: match.slot,
    label: match.label,
    status: match.status,
    a: withPlaced(person(rt, match.players[0])),
    b: withPlaced(person(rt, match.players[1])),
    live: liveOf(rt, match),
    boardSeed: liveBoard ? match.seed : undefined,
    liveBoard,
    result: match.result,
    winnerId: match.winnerId,
    decidedBy: match.decidedBy,
    bettingEndsAt: match.bettingEndsAt,
    deadlineAt: match.deadlineAt,
    startAt: match.startAt,
    soloUntil: match.soloUntil,
    joined: match.players.filter((p) => match.joined?.[p]),
    attempt: match.attempt,
    history: match.history,
  };
}

/** The whole draw: every round, its matches (played, in play, or still waiting for its players) and free passes. */
function roundsView(rt: Runtime) {
  const event = rt.event;
  return event.rounds.map((round) => {
    let number = 0;
    const matches = round.nodes
      .filter((node) => node.feeders.length === 2)
      .map((node) => {
        number += 1;
        const real = rt.matches.get(matchId(event.id, round.n, node.slot));
        if (real) return matchView(rt, real);
        const [p, q] = node.feeders.map((ref) => holderOf(rt, ref));
        return {
          slot: node.slot,
          label: matchLabel(round, number),
          status: 'pending' as const,
          a: person(rt, p),
          b: person(rt, q),
          feedsFrom: { a: p ? undefined : feederName(rt, node.feeders[0]), b: q ? undefined : feederName(rt, node.feeders[1]) },
          attempt: 0,
        };
      });
    const byes =
      round.byes ??
      round.nodes.filter((node) => node.feeders.length === 1).map((node) => holderOf(rt, node.feeders[0])).filter((u): u is string => !!u);
    return { n: round.n, label: round.label, short: round.short, kind: round.kind, openedAt: round.openedAt, closedAt: round.closedAt, byes, freePasses: round.nodes.filter((node) => node.feeders.length === 1).length, matches };
  });
}

/** "Winner of QF2": where a place's player will come from, past any free pass. */
function feederName(rt: Runtime, ref: string): string | undefined {
  const parsed = parseRef(ref);
  if (!parsed || parsed.kind !== 'n') return undefined;
  const round = rt.event.rounds[parsed.round - 1];
  const node = round?.nodes.find((x) => x.slot === parsed.slot);
  if (!round || !node) return undefined;
  if (node.feeders.length === 1) return feederName(rt, node.feeders[0]);
  const number = round.nodes.filter((x) => x.feeders.length === 2 && x.slot <= node.slot).length;
  return `Winner of ${matchLabel(round, number)}`;
}

/** The top-N match on stage, if any. */
function currentStage(rt: Runtime): CurrentStage | null {
  const n = rt.event.round;
  const round = rt.event.rounds[n - 1];
  if (!round || round.kind !== 'sequential' || rt.event.phase !== 'running') return null;
  const on = [...rt.matches.values()].find((m) => m.round === n && ['betting', 'open', 'live', 'solo'].includes(m.status));
  if (!on) return null;
  return { matchId: on.id, kind: on.status === 'betting' ? 'betting' : 'live' };
}

/** The part of the state everyone shares, serialised once per revision. */
function shared(rt: Runtime, rosterCount: number) {
  if (rt.shared && rt.shared.rev === rt.rev && rt.shared.count === rosterCount) return rt.shared;
  const event = rt.event;
  const view = {
    id: event.id,
    name: event.name,
    phase: event.phase,
    round: event.round,
    lobbyAt: event.lobbyAt,
    startAt: event.startAt,
    topN: event.topN,
    orgName: rt.orgName || undefined,
    // Before the draw, everyone who would be in now; in a lobby still open, everyone in it so far.
    entrantCount: event.phase === 'scheduled' ? rosterCount : event.lobbyDraw && !event.drawnAt ? (event.lobbyJoined ?? []).length : event.entrants.length,
    lobbyDraw: event.lobbyDraw === true || undefined,
    // Open to joins: before the draw, and with a qualifier until attempt 2's start window closes.
    lobbyOpen: (event.lobbyDraw && event.phase === 'lobby' && !event.drawnAt && !event.lobbyClosedAt && !(event.qual && (event.qual.stage === 'extra' || (event.qual.stage === 'a2' && Date.now() >= new Date(event.qual.openedAt).getTime() + event.qual.windowSec * 1000)))) || undefined,
    qualifier: isQualifierEvent(event) || undefined,
    gameKey: event.gameKey,
    wallet: event.walletStart && event.walletStart > 0 ? event.walletStart : undefined,
    seeding: event.seeding,
    startWindowSec: event.startWindowSec,
    soloStartSec: event.soloStartSec,
    bettingSec: event.bettingSec,
    countdownSec: event.countdownSec,
    roundSec: event.roundSec,
    finishGraceSec: event.finishGraceSec,
    minPlaySec: event.minPlaySec,
    maxScore: event.maxScore,
    championId: event.championId,
    rounds: roundsView(rt),
    lobbyPeople: lobbyPeopleOf(rt),
    ...(event.teams
      ? {
          teams: true,
          poolCapSec: event.poolCapSec ?? 600,
          poolFinalUncapped: event.poolFinalUncapped || undefined,
          speedRound1: event.speedRound1 || undefined,
          // Before the draw: the pairs made so far (for the lobby). After: every team's two players.
          teamPairs: event.drawnAt ? undefined : (event.teamPairs ?? []),
          partners: event.drawnAt ? event.partners : undefined,
          memberNames: event.drawnAt ? event.memberNames : undefined,
          reserveId: event.reserveId,
        }
      : {}),
  };
  const qual = qualifierView(rt);
  rt.shared = { rev: rt.rev, count: rosterCount, json: JSON.stringify(view), current: currentStage(rt), qual, qualJson: JSON.stringify({ phase: contractPhase(event), ...(qual ? { qualifier: qual } : {}) }) };
  return rt.shared;
}

/** A lobby still open: its latest members first (up to 30), each with a name and a face, for the "who's playing" grid. */
function lobbyPeopleOf(rt: Runtime, limit = 30) {
  const event = rt.event;
  if (!event.lobbyDraw || event.phase !== 'lobby' || event.drawnAt) return undefined;
  const names = new Map((rosterCache.get(event.id)?.rows ?? []).map((row) => [row.userId, row.name]));
  return (event.lobbyJoined ?? [])
    .slice(-limit)
    .reverse()
    .map((userId) => ({ userId, name: names.get(userId) ?? 'Colleague' }));
}

/**
 * The TV's wall: everyone in an open lobby, latest first (owner, 4 Dec 2026: the TV's list could not be scrolled, so
 * it scrolls by itself through them all). A player's page keeps the 30 and asks for the rest when "and N more" is tapped.
 */
export function lobbyWallOf(eventId: string) {
  const rt = runtimes.get(eventId);
  return rt ? lobbyPeopleOf(rt, 400) : undefined;
}

/** How far each person got, best first: the champion, the runner-up, then by the round they went out in. */
export interface Standing {
  userId: string;
  name: string;
  photoUrl: string | null;
  seed: number;
  reached: string;
  place: number;
  alive: boolean;
}

function reachedName(round: CupRound | undefined): string {
  if (!round) return 'Round 1';
  if (round.short === 'F') return 'Final';
  if (round.short === 'SF') return 'Semi-final';
  if (round.short === 'QF') return 'Quarter-final';
  const players = round.nodes.reduce((sum, node) => sum + node.feeders.length, 0);
  return (players & (players - 1)) === 0 && players >= 16 ? `Round of ${players}` : round.label;
}

/** Where each entrant went out: the round, by userId. Absent for anyone still in. */
function eliminations(rt: Runtime): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of rt.matches.values()) {
    if (m.status !== 'done' || !m.winnerId) continue;
    const loser = m.players[0] === m.winnerId ? m.players[1] : m.players[0];
    out.set(loser, m.round);
  }
  return out;
}

export function standingsOf(rt: Runtime): Standing[] {
  if (rt.standings && rt.standings.rev === rt.rev) return rt.standings.rows;
  const event = rt.event;
  const out = eliminations(rt);
  const total = event.rounds.length;
  const rows = event.entrants.map((e) => {
    const round = out.get(e.userId);
    const champion = event.championId === e.userId;
    const reached = champion ? 'Champion' : round ? reachedName(event.rounds[round - 1]) : `In ${event.rounds[Math.max(0, event.round - 1)]?.label ?? 'Round 1'}`;
    return { userId: e.userId, name: e.name, seed: e.seed, reached, alive: !round, depth: champion ? total + 2 : round ?? total + 1, place: 0 };
  });
  rows.sort((a, b) => b.depth - a.depth || a.seed - b.seed);
  rows.forEach((row, i) => {
    row.place = i > 0 && rows[i - 1].depth === row.depth ? rows[i - 1].place : i + 1;
  });
  const result: Standing[] = rows.map((row) => ({ userId: row.userId, name: row.name, photoUrl: isWordTripEvent(event) ? null : photoOf(rt, row.userId), seed: row.seed, reached: row.reached, place: row.place, alive: row.alive }));
  rt.standings = { rev: rt.rev, rows: result };
  return result;
}

/** The viewer's own match, as their card and their round need it. */
function myMatchView(rt: Runtime, match: CupMatch, userId: string) {
  const event = rt.event;
  const them = match.players[0] === userId ? match.players[1] : match.players[0];
  const entrant = event.entrants.find((e) => e.userId === them);
  const live = liveOf(rt, match) ?? {};
  const playing = match.status === 'live' || match.status === 'solo';
  const kv = knightsView(rt, match, true);
  const knightsMine = kv.placed
    ? { myPlaced: kv.placed[userId] ?? 0, opponentPlaced: kv.placed[them] ?? 0, myKnights: knightsOfPlayer(rt, match, userId) ?? [] }
    : {};
  const wtMine = wordTripMine(rt, match, userId);
  return {
    ...kv,
    ...knightsMine,
    ...wtMine,
    id: match.id,
    label: match.label,
    round: match.round,
    kind: match.kind,
    status: match.status,
    opponent: entrant ? { userId: them, name: entrant.name, seed: entrant.seed, best: entrant.best, photoUrl: photoOf(rt, them) } : null,
    bettingEndsAt: match.bettingEndsAt,
    deadlineAt: match.deadlineAt,
    startAt: match.startAt,
    soloUntil: match.soloUntil,
    boardSeed: playing && match.startAt ? match.seed : undefined,
    attempt: match.attempt,
    joined: !!match.joined?.[userId],
    opponentJoined: !!match.joined?.[them],
    myLive: live[userId],
    opponentLive: live[them],
    liveBoard: playing ? liveBoardOf(rt, match) : undefined,
    myFinal: match.finals?.[userId]?.score,
    result: match.result,
    winnerId: match.winnerId,
    decidedBy: match.decidedBy,
    history: match.history,
    lastTie: match.history?.length ? match.history[match.history.length - 1].scores : undefined,
    roundSec: event.roundSec,
    countdownSec: event.countdownSec,
    ...(match.pool
      ? {
          pool: { code: match.pool.code || null, reason: match.pool.reason, ms: match.pool.ms, shots: match.pool.shots, left: match.pool.left, capAt: match.pool.capAt },
          opponentPlayers: membersOf(event, them).map((id) => ({ userId: id, name: personName(event, id), photoUrl: photoOf(rt, id) })),
        }
      : {}),
  };
}

/** The viewer's free pass through round `round` or later, once it is known to be theirs. */
function freePassOf(rt: Runtime, userId: string) {
  const event = rt.event;
  const from = Math.max(1, event.round);
  for (const round of event.rounds.slice(from - 1)) {
    for (const node of round.nodes) {
      if (node.feeders.length !== 1) continue;
      if (holderOf(rt, node.feeders[0]) !== userId) continue;
      const e = event.entrants.find((x) => x.userId === userId)!;
      return { round: round.n, roundLabel: round.label, boardRank: e.boardRank, seed: e.seed, seeding: event.seeding };
    }
  }
  return null;
}

const balanceCache = new Map<string, { value: number; at: number }>();

async function balanceOf(viewer: CupViewer, event?: CupEvent): Promise<number> {
  if (cupHooks.balance) return cupHooks.balance(viewer, event);
  if (event?.walletStart && event.walletStart > 0) return event.walletStart;
  const kept = balanceCache.get(viewer.userId);
  if (kept && Date.now() - kept.at < 3000) return kept.value;
  const row = await users().findOne({ userId: viewer.userId }, { projection: { _id: 0, points: 1 } });
  const value = Math.max(0, Math.floor(row?.points ?? 0));
  if (balanceCache.size > 5000) balanceCache.clear();
  balanceCache.set(viewer.userId, { value, at: Date.now() });
  return value;
}

/** The viewer's part of the state. */
async function meOf(rt: Runtime, viewer: CupViewer) {
  const event = rt.event;
  // Read from the runtime first, with no wait in between, so the viewer's part matches the event part; the balance last.
  const base = { userId: viewer.userId, name: viewer.name, photoUrl: photoOf(rt, viewer.userId), hr: viewer.hr };
  if (event.phase === 'scheduled') {
    const roster = await rosterPreview(event);
    const mine = roster.find((row) => row.userId === viewer.userId);
    const team = teamLobbyOf(event, viewer.userId, new Map(roster.map((row) => [row.userId, row.name])), roster);
    return { ...base, entered: !!mine, alive: !!mine, best: mine?.best ?? null, ...(team ? { team } : {}), balance: await balanceOf(viewer, event) };
  }
  if (event.lobbyDraw && event.phase === 'lobby' && !event.drawnAt) {
    const roster = await rosterPreview(event);
    const mine = roster.find((row) => row.userId === viewer.userId);
    const inLobby = (event.lobbyJoined ?? []).includes(viewer.userId);
    const qual = qualMe(rt, viewer.userId, rt.shared?.qual ?? qualifierView(rt));
    const team = teamLobbyOf(event, viewer.userId, new Map(roster.map((row) => [row.userId, row.name])), roster);
    return { ...base, entered: !!mine, alive: !!mine, inLobby, best: mine?.best ?? null, ...(qual ? { qual } : {}), ...(team ? { team } : {}), balance: await balanceOf(viewer, event) };
  }
  // 2 v 2: a partner sees their team's place in it, under the captain.
  const me = captainOf(event, viewer.userId);
  const entrant = event.entrants.find((e) => e.userId === me);
  const qualDone = event.qual?.done ? qualMe(rt, viewer.userId, rt.shared?.qual ?? qualifierView(rt)) : undefined;
  if (!entrant) {
    const reserve = event.reserveId === viewer.userId || undefined;
    return { ...base, entered: false, alive: false, ...(reserve ? { reserve } : {}), ...(qualDone ? { qual: qualDone } : {}), balance: await balanceOf(viewer, event) };
  }
  const outIn = eliminations(rt).get(me);
  const mine = [...rt.matches.values()]
    .filter((m) => m.players.includes(me))
    .sort((a, b) => b.round - a.round)[0];
  // Their latest match: this round's (round 1's in the lobby), else the last one they played.
  const showing = mine;
  const partnerId = event.teams ? membersOf(event, me).find((id) => id !== viewer.userId) : undefined;
  const view = {
    ...base,
    entered: true,
    ...(event.teams
      ? { team: { captainId: me, name: entrant.name, partner: partnerId ? { userId: partnerId, name: personName(event, partnerId), photoUrl: photoOf(rt, partnerId) } : null } }
      : {}),
    seed: entrant.seed,
    boardRank: entrant.boardRank,
    best: entrant.best,
    alive: !outIn,
    eliminatedIn: outIn ? { round: outIn, label: event.rounds[outIn - 1]?.label } : undefined,
    champion: event.championId === me || undefined,
    freePass: outIn ? undefined : freePassOf(rt, me) ?? undefined,
    match: showing ? myMatchView(rt, showing, me) : undefined,
  };
  return { ...view, balance: await balanceOf(viewer, event) };
}

/**
 * Everything one person's page draws, in one round trip. With `since` equal
 * to the current version, just that nothing changed.
 */
export async function stateFor(viewer: CupViewer, askedId: unknown, since: unknown, photosHeld?: unknown, watching?: unknown): Promise<string> {
  const now = new Date();
  const rt = await runtimeFor(viewer, askedId);
  if (!rt) {
    return JSON.stringify({ success: true, serverNow: now, version: 0, event: null, me: { userId: viewer.userId, name: viewer.name, photoUrl: null, hr: viewer.hr, entered: false, alive: false, balance: await balanceOf(viewer) } });
  }
  // A lobby member's page is here now: the draw counts them as connected.
  noteSeen(rt, viewer.userId);
  // The qualifier's rows change by the clock (a run over, a window closed): a new revision when one has.
  if (rt.qualNextAt && now.getTime() >= rt.qualNextAt) {
    rt.qualNextAt = undefined;
    rt.rev += 1;
  }
  // Word Trip: everyone's face address in one map, only when the page doesn't hold this version of it (`pv`).
  const sendPhotos = (isWordTripEvent(rt.event) || isPoolEvent(rt.event)) && String(photosHeld ?? '') !== String(rt.photosRev ?? 0);
  // Pool: a phone watching a table gets it on every poll (a shot moves the balls, not the tournament).
  const watchingTable = typeof watching === 'string' && !!watching && isPoolEvent(rt.event);
  if (since !== undefined && String(since) === String(rt.rev) && !sendPhotos && !watchingTable) {
    return JSON.stringify({ success: true, unchanged: true, version: rt.rev, serverNow: now });
  }
  const rosterCount = rt.event.phase === 'scheduled' ? (await rosterPreview(rt.event)).length : 0;
  if (rt.event.phase === 'lobby' && !rt.event.drawnAt) await rosterPreview(rt.event);
  // The version and the event part read together, with no wait between: the page never holds a version newer than what it drew.
  const version = rt.rev;
  const common = shared(rt, rosterCount);
  const me = await meOf(rt, viewer);
  const extra: Record<string, unknown> = { current: common.current ?? undefined };
  if (rt.event.phase === 'done') extra.standings = standingsOf(rt);
  // Word Trip: the match this phone is watching, both boards as the TV has them; only for someone not playing in it.
  if (typeof watching === 'string' && watching && isPoolEvent(rt.event)) {
    const wm = rt.matches.get(watching);
    const table = wm && wm.status === 'live' ? await poolTableView(rt, wm).catch(() => null) : null;
    if (table) extra.watchTable = table;
  }
  if (typeof watching === 'string' && watching && isWordTripEvent(rt.event)) {
    const wm = rt.matches.get(watching);
    const watch = wm ? watchBoardsFor(viewer.userId, wm, wtBoardsOf(rt, wm)) : undefined;
    if (watch) extra.watch = watch;
  }
  if (sendPhotos) {
    extra.photos = Object.fromEntries(rt.photos?.map ?? []);
    extra.photosV = rt.photosRev ?? 0;
  }
  if (cupHooks.state) {
    try {
      Object.assign(extra, await cupHooks.state(viewer, rt.event, common.current));
    } catch (error) {
      logger.error('Cup bets state failed', { eventId: rt.event.id }, error);
    }
  }
  const head = JSON.stringify({ success: true, serverNow: now, version });
  const tail = JSON.stringify({ me, ...extra });
  // The event part is the same for everyone, so it is serialised once per revision (the qualifier's too).
  return `${head.slice(0, -1)},"event":${common.json},${(common.qualJson ?? '{}').slice(1, -1)}${common.qualJson && common.qualJson.length > 2 ? ',' : ''}${tail.slice(1)}`;
}

/** Who is in, for the list on the page: before the draw by best score, after it by seed. */
export async function entrantsFor(viewer: CupViewer, askedId?: unknown) {
  const rt = await runtimeFor(viewer, askedId);
  if (!rt) throw new CupError(404, 'The tournament is not on');
  // Before the draw (a lobby still open too): everyone who could be in it; in a lobby, each marked whether they are in it.
  if (rt.event.phase === 'scheduled' || (rt.event.phase === 'lobby' && !rt.event.drawnAt)) {
    const roster = await rosterPreview(rt.event);
    const inLobby = new Set(rt.event.lobbyJoined ?? []);
    return {
      entrants: roster.map((row) => ({ userId: row.userId, name: row.name, photoUrl: photoOf(rt, row.userId), best: row.best, seed: null, ...(rt.event.phase === 'lobby' ? { inLobby: inLobby.has(row.userId) } : {}) })),
    };
  }
  return { entrants: rt.event.entrants.map((e) => ({ userId: e.userId, name: e.name, photoUrl: photoOf(rt, e.userId), best: e.best, seed: e.seed, boardRank: e.boardRank })) };
}

/**
 * The Cup's standings for the feed post's leaderboard button
 * (`/connect/games/<eventId>`): how far each person got, as rank, name and
 * "score" (the round reached). Null when `gameId` is not a Cup at this company.
 */
export async function cupBoardFor(org: string, gameId: string) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(gameId)) return null;
  const rt = await runtime(gameId);
  if (!rt || rt.event.org !== org) return null;
  const event = rt.event;
  const rows = event.phase === 'scheduled' || event.phase === 'lobby'
    ? event.entrants.slice(0, 20).map((e) => ({ rank: e.seed, userId: e.userId, playerName: e.name, score: `Seed ${e.seed}` }))
    : standingsOf(rt).slice(0, 20).map((s) => ({ rank: s.place, userId: s.userId, playerName: s.name, score: s.reached }));
  return {
    game: { id: event.id, name: event.name, description: event.gameKey === 'trails' ? 'Trails knockout' : event.gameKey === KNIGHTS ? 'Knights knockout' : event.gameKey === WORD_TRIP ? 'Word Trip knockout' : 'Odd One Out knockout', hostedUrl: '', active: event.active },
    leaderboard: rows,
  };
}

// ---------------------------------------------------------------- links

/** An https address, or a local one for a test on this machine. */
const LINK_BASE = /^(https:\/\/[^/]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;

/** The address the app opens for a Cup feed post, signed for this viewer. Null when the post has no event. */
export function cupLinkFor(body: Record<string, unknown>, viewer: { userId: string; org: string }, now = Date.now()): string | null {
  const eventId = typeof body.cupEventId === 'string' ? body.cupEventId : '';
  const base = typeof body.cupLinkBase === 'string' ? body.cupLinkBase.replace(/\/+$/, '') : '';
  const until = body.cupLinkUntil ? new Date(body.cupLinkUntil as string).getTime() : Number.NaN;
  if (!eventId || !LINK_BASE.test(base) || !Number.isFinite(until) || until <= now || !viewer.org) return null;
  const ticket = mintTicket({ userId: viewer.userId, org: viewer.org, name: '' }, { kind: 'cup-link', ttlMs: until - now, now });
  return `${base}/cup/${encodeURIComponent(eventId)}?ticket=${encodeURIComponent(ticket)}`;
}
