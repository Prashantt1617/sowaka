/**
 * The Games tab's home and its points leaderboard, each in one round trip.
 *
 * Read only: everything here is gathered from what other features already
 * write — engagement points on the user (`User.points`) and their ledger
 * (`point_events`), catalog scores (`game_scores`), colleague challenges, the
 * Connect contests in the viewer's feed, and the company's Hint Relay. The
 * rules (what counts as live, the week, who is next up) are in
 * `games-home-rules.ts`.
 */
import type { Filter } from 'mongodb';
import {
  companies,
  connectPosts,
  gameChallenges,
  gameScores,
  relayEvents,
  relayPresence,
  relayTeams,
  users,
} from '../config/db';
import type { ConnectPost, ConnectPostType } from '../models/connect.model';
import { catalogScoreId } from '../models/game-catalog.model';
import type { GameChallenge } from '../models/game-challenge.model';
import type { User } from '../models/user.model';
import { blockedUserIdsFor } from './connect-blocks.service';
import { feedAudienceFilter } from './audience-list-rules';
import { catalogFor, GameCatalogError, type PublicGame } from './game-catalog.service';
import { lifecycleReadCacheOn } from './lifecycle/readCache';
import {
  contestIsLive,
  firstNameOf,
  initialsOf,
  istWeekStart,
  istDay,
  mehfilFor,
  pickGame,
  withLive,
  type Mehfil,
  type MehfilLive,
  movementSince,
  nextUpFor,
  orderLiveContests,
  passedSince,
  playedRecently,
  pointsBefore,
  BANNER_WINDOW_MS,
  OPEN_ENDED_CONTEST_MS,
  PLAYING_NOW_WINDOW_MS,
} from './games-home-rules';
import { rankByPoints, type Contender, type RankedEntry } from './leaderboard';
import { pointEvents } from './points-ledger.service';
import { rosterFor } from './profile.service';
import { presignConnectMedia, resolveProfilePhoto } from './s3-connect-media.service';
import { openInvitesFor } from './scribble-room.service';
import { liveSquadFor, officeKey, officeOf, squadSchedules } from './secret-squad.service';
import { readSession } from './secret-squad-store';
import { cupEvents } from './cup.service';
import { eventFor as pokerEventFor } from './poker-room.service';
import { phaseOf as pokerPhaseOf } from './poker-floor';
import { optional } from '../utils/optional';
import { keptFaceUrlsFor } from './face-photos';
import { requestViewer } from '../middleware/request-viewer';
import { posterFor as santaPosterFor, type SantaPoster } from './secret-santa.service';
import { SANTA_GAME_KEY } from './secret-santa-rules';

const CONTEST_TYPES: ConnectPostType[] = ['caption_challenge', 'photo_story_challenge', 'most_likely'];
const CONTEST_KIND: Record<string, 'caption' | 'photo' | 'mostLikely'> = {
  caption_challenge: 'caption',
  photo_story_challenge: 'photo',
  most_likely: 'mostLikely',
};
const MAX_LIVE_CONTESTS = 10;
const MAX_CHALLENGES = 5;
const ENTRANT_FACES = 3;
/** Entries a live contest's picture cycles through. */
const PREVIEW_ENTRIES = 6;
const PLAYING_FACES = 3;

type PhotoFields = Pick<User, 'userId' | 'name' | 'profilePhotoKey' | 'profilePhotoUrl'>;

async function requireViewer(userId: string): Promise<User> {
  // The signed-in person as the auth check read them, when it is them: one
  // round trip fewer ahead of everything else.
  const known = requestViewer(userId);
  if (known) return known as User;
  const viewer = await users().findOne(
    { userId },
    // A legacy inline photo can be large, and nothing here draws the viewer's.
    { projection: { _id: 0, profilePhotoUrl: 0, documents: 0, helpIntake: 0, helpMatch: 0, counsellor: 0 } },
  );
  if (!viewer) throw new GameCatalogError(404, 'User not found');
  return viewer;
}

/** Same as the feed's: the org, else the email's domain. */
const feedOrgOf = (user: Pick<User, 'org' | 'email'>) => user.org ?? user.email.split('@').at(1) ?? 'default';

/** A photo as a whole URL, never a legacy inline one. */
/** Photos kept as links rather than uploads, by userId: only the rows that have one, and only that field. */
async function linkPhotosOf(userIds: string[]): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map();
  const rows = await users()
    .find(
      { userId: { $in: userIds }, profilePhotoUrl: { $regex: '^http' } },
      { projection: { _id: 0, userId: 1, profilePhotoUrl: 1 } },
    )
    .toArray();
  return new Map(rows.map((row) => [row.userId, row.profilePhotoUrl!]));
}

async function photoOf(row: Partial<PhotoFields> | null | undefined): Promise<string | null> {
  if (!row) return null;
  const url = await resolveProfilePhoto({
    profilePhotoKey: row.profilePhotoKey,
    profilePhotoUrl: row.profilePhotoUrl?.startsWith('http') ? row.profilePhotoUrl : undefined,
  });
  return url ?? null;
}

/**
 * Only a photo kept as a link, read straight from the record: `photoOf` never
 * shows an inline one, and on older accounts that is a base64 image of
 * hundreds of KB that would otherwise cross the link for nothing.
 */
const LINK_PHOTO_ONLY = {
  $cond: [
    { $regexMatch: { input: { $ifNull: ['$profilePhotoUrl', ''] }, regex: '^http' } },
    '$profilePhotoUrl',
    '$$REMOVE',
  ],
};

/** Name and photo for a handful of people, in one read. */
async function peopleById(userIds: string[]): Promise<Map<string, { name: string; photoUrl: string | null }>> {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length === 0) return new Map();
  const rows = await users()
    .find<PhotoFields>(
      { userId: { $in: ids } },
      { projection: { _id: 0, userId: 1, name: 1, profilePhotoKey: 1, profilePhotoUrl: LINK_PHOTO_ONLY } },
    )
    .toArray();
  return new Map(
    await Promise.all(
      rows.map(async (row) => [row.userId, { name: row.name, photoUrl: await photoOf(row) }] as const),
    ),
  );
}

// ---------------------------------------------------------------- the home

type ScoreRow = Awaited<ReturnType<typeof myScoresFor>>[number];

/** The viewer's own bests in the company's catalog games, read once for the banner and Your Games. */
function myScoresFor(viewer: User) {
  return viewer.org
    ? gameScores().find({ userId: viewer.userId, org: viewer.org, gameId: /^catalog:/ }).toArray()
    : Promise.resolve([]);
}

export interface ScoreBanner {
  gameKey: string;
  gameName: string;
  userId: string;
  name: string;
  firstName: string;
  photoUrl: string | null;
  /** Their new best, and the viewer's own that it passed. */
  score: number;
  yourBest: number;
  at: Date;
}

/**
 * The latest time in the last two days that a colleague's best in one of the
 * company's games went past the viewer's own. Null when nobody did.
 */
async function scoreBannerFor(
  viewer: User,
  games: PublicGame[],
  allMine: ScoreRow[],
  blocked: string[],
  now: Date,
): Promise<ScoreBanner | null> {
  const scored = games.filter((game) => game.scoring);
  const mine = allMine.filter((own) => scored.some((game) => catalogScoreId(game.key) === own.gameId));
  if (!viewer.org || mine.length === 0) return null;
  const since = new Date(now.getTime() - BANNER_WINDOW_MS);
  const found = await Promise.all(
    mine.map(async (own) => {
      const game = scored.find((g) => catalogScoreId(g.key) === own.gameId)!;
      const higherIsBetter = game.scoring!.higherIsBetter !== false;
      const [theirs] = await gameScores()
        .find({
          gameId: own.gameId,
          org: viewer.org,
          userId: { $nin: [viewer.userId, ...blocked] },
          score: higherIsBetter ? { $gt: own.score } : { $lt: own.score },
          achievedAt: { $gt: own.achievedAt > since ? own.achievedAt : since },
        })
        .sort({ achievedAt: -1 })
        .limit(1)
        .toArray();
      return theirs && passedSince(own, theirs, higherIsBetter, now) ? { game, own, theirs } : null;
    }),
  );
  const latest = found
    .filter((row): row is NonNullable<typeof row> => row !== null)
    .sort((a, b) => b.theirs.achievedAt.getTime() - a.theirs.achievedAt.getTime())[0];
  if (!latest) return null;
  const who = (await peopleById([latest.theirs.userId])).get(latest.theirs.userId);
  const name = who?.name ?? latest.theirs.playerName;
  return {
    gameKey: latest.game.key,
    gameName: latest.game.name,
    userId: latest.theirs.userId,
    name,
    firstName: firstNameOf(name),
    photoUrl: who?.photoUrl ?? null,
    score: latest.theirs.score,
    yourBest: latest.own.score,
    at: latest.theirs.achievedAt,
  };
}

export interface LiveContest {
  /** The Connect post. */
  id: string;
  type: 'caption' | 'photo' | 'mostLikely';
  postType: ConnectPostType;
  title: string;
  /** The brief: a caption or photo contest's task, a Most Likely question. */
  prompt: string;
  /** Null for one with no closing time. */
  closesAt: Date | null;
  publishedAt: Date;
  author: { userId: string | null; name: string; photoUrl: string | null };
  /**
   * Published by HR (a poster with dashboard access): the card says "Sowaka
   * created this contest" with the company's mark, as the feed's card does.
   */
  official: boolean;
  entries: number;
  /** The latest few to enter, for the faces under the card. */
  entrants: { name: string; initials: string; photoUrl: string | null }[];
  /** The viewer has an entry in already. */
  entered: boolean;
  /**
   * The latest few entries, newest first, for the card's picture to cycle
   * through in place of its illustration: a caption's words, a photo, or the
   * colleague a Most Likely entry named. Empty until the first entry.
   */
  previews: { name: string; text: string | null; imageUrl: string | null; photoUrl: string | null }[];
  /** A caption contest's picture, the one being captioned; null for the rest. */
  imageUrl: string | null;
}

/**
 * The contests in the viewer's feed that are still taking entries: the same
 * company, audience and blocks the feed applies, closing soonest first.
 */
async function liveContestsFor(viewer: User, blockedList: Promise<string[]>, now: Date): Promise<LiveContest[]> {
  const filter: Filter<ConnectPost> = {
    org: feedOrgOf(viewer),
    type: { $in: CONTEST_TYPES },
    $and: [
      // The feed's own audience rule, custom lists included.
      feedAudienceFilter(viewer),
      // A closing time still ahead (ISO strings compare as times), or posted
      // recently enough to count when it has none; read exactly below.
      {
        $or: [
          { 'body.closesAt': { $gt: now.toISOString() } },
          { publishedAt: { $gte: new Date(now.getTime() - OPEN_ENDED_CONTEST_MS) } },
        ],
      },
    ],
  };
  // Blocks are applied after the read, so the two go together.
  const [found, blocked] = await Promise.all([
    connectPosts()
      .find(filter, {
        projection: { _id: 0, id: 1, type: 1, body: 1, author: 1, captionEntries: 1, publishedAt: 1 },
      })
      .sort({ publishedAt: -1 })
      .limit(60)
      .toArray(),
    blockedList,
  ]);
  // A blocked colleague's own posts drop out, as in the feed.
  const posts = found.filter((post) => !post.author.userId || !blocked.includes(post.author.userId));
  const live = orderLiveContests(
    posts
      .map((post) => ({ post, publishedAt: post.publishedAt, ...contestIsLive(post.body?.closesAt, post.publishedAt, now) }))
      .filter((row) => row.live),
  ).slice(0, MAX_LIVE_CONTESTS);
  if (live.length === 0) return [];

  const entriesOf = (post: ConnectPost) =>
    (post.captionEntries ?? []).filter((entry) => !blocked.includes(entry.userId));
  const faces = live.flatMap(({ post }) => [
    post.author.userId ?? '',
    ...entriesOf(post)
      .slice(-ENTRANT_FACES)
      .map((entry) => entry.userId),
    ...entriesOf(post)
      .slice(-PREVIEW_ENTRIES)
      .flatMap((entry) => [entry.userId, entry.taggedUserId ?? '']),
  ]);
  const people = await peopleById(faces);
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

  const previewsOf = async (post: ConnectPost) =>
    Promise.all(
      entriesOf(post)
        .slice(-PREVIEW_ENTRIES)
        .reverse()
        .map(async (entry) => {
          const tagged = entry.taggedUserId ? people.get(entry.taggedUserId) : undefined;
          return {
            // Most Likely shows who was named; the rest, who entered.
            name: entry.taggedUserId ? (tagged?.name ?? entry.taggedName ?? entry.name) : entry.name,
            text: entry.taggedUserId ? null : text(entry.text) || null,
            imageUrl: entry.photoObjectKey
              ? ((await presignConnectMedia(entry.photoObjectKey).catch(() => undefined)) ?? null)
              : null,
            photoUrl: entry.taggedUserId
              ? (tagged?.photoUrl ?? null)
              : (people.get(entry.userId)?.photoUrl ?? null),
          };
        }),
    );
  const previews = await Promise.all(live.map(({ post }) => previewsOf(post)));
  const pictures = await Promise.all(
    live.map(async ({ post }) => {
      if (post.type !== 'caption_challenge') return null;
      // The list is the source of truth; the single key is what older posts carry.
      const keys = post.body.mediaObjectKeys;
      const key = Array.isArray(keys) && typeof keys[0] === 'string' ? keys[0] : post.body.mediaObjectKey;
      if (typeof key !== 'string' || !key) return null;
      return (await presignConnectMedia(key).catch(() => undefined)) ?? null;
    }),
  );

  return live.map(({ post, closesAt }, index) => {
    const entries = entriesOf(post);
    const authorId = post.author.userId ?? null;
    return {
      id: post.id,
      type: CONTEST_KIND[post.type] ?? 'caption',
      postType: post.type,
      title: text(post.body.title),
      prompt: post.type === 'most_likely' ? text(post.body.question) : text(post.body.task),
      closesAt,
      publishedAt: post.publishedAt,
      author: {
        userId: authorId,
        name: (authorId && people.get(authorId)?.name) || post.author.name,
        photoUrl: (authorId && people.get(authorId)?.photoUrl) || post.author.photoUrl || null,
      },
      // As the feed reads it: only a contest marked as a colleague's is theirs.
      official: post.body.official !== false,
      entries: entries.length,
      entrants: entries
        .slice(-ENTRANT_FACES)
        .reverse()
        .map((entry) => ({
          name: entry.name,
          initials: entry.initials || initialsOf(entry.name),
          photoUrl: people.get(entry.userId)?.photoUrl ?? null,
        })),
      entered: entries.some((entry) => entry.userId === viewer.userId),
      previews: previews[index],
      imageUrl: pictures[index],
    };
  });
}

export interface LiveRelay {
  eventId: string;
  title: string;
  status: 'scheduled' | 'live';
  /** Playing now, its lobby open, or still to come. */
  phase: 'live' | 'lobby' | 'upcoming';
  startsAt: Date | null;
  lobbyOpensAt: Date | null;
  /** Its post in Connect, where the game is joined from. */
  postId: string | null;
  players: number;
  teams: number;
  /** The viewer's team, when they are on one. */
  teamName: string | null;
  /** A few of the players, the viewer's own team first, for the faces on the card. */
  faces: { name: string; initials: string; photoUrl: string | null }[];
}

type RelayEventRow = { id: string; name?: string; status: string; startsAt?: Date; lobbyOpensAt?: Date };

/** The company's Hint Relay event, while it is on or still to come. */
function liveRelayEventFor(viewer: User): Promise<RelayEventRow | null> {
  return relayEvents().findOne<RelayEventRow>(
    { org: feedOrgOf(viewer), status: { $in: ['scheduled', 'live'] } },
    { sort: { updatedAt: -1 }, projection: { _id: 0, id: 1, name: 1, status: 1, startsAt: 1, lobbyOpensAt: 1 } },
  );
}

/** The company's Hint Relay, while it is on or still to come. */
async function liveRelayFor(viewer: User, eventP: Promise<RelayEventRow | null>, now: Date): Promise<LiveRelay | null> {
  const org = feedOrgOf(viewer);
  const event = await eventP;
  if (!event) return null;
  const [post, teams] = await Promise.all([
    connectPosts().findOne(
      { org, type: 'relay_game', 'body.eventId': event.id },
      { sort: { publishedAt: -1 }, projection: { _id: 0, id: 1 } },
    ),
    relayTeams()
      .find({ eventId: event.id }, { projection: { _id: 0, name: 1, members: 1 } })
      .toArray(),
  ]);
  const mine = teams.find((team) => team.members.some((member) => member.userId === viewer.userId));
  const shown = [...(mine ? [mine] : []), ...teams.filter((team) => team !== mine)]
    .flatMap((team) => team.members)
    .slice(0, ENTRANT_FACES);
  const people = await peopleById(shown.map((member) => member.userId));
  const lobbyOpen = !event.lobbyOpensAt || event.lobbyOpensAt.getTime() <= now.getTime();
  return {
    eventId: event.id,
    title: event.name || 'Hint Relay',
    status: event.status === 'live' ? 'live' : 'scheduled',
    phase: event.status === 'live' ? 'live' : lobbyOpen ? 'lobby' : 'upcoming',
    startsAt: event.startsAt ?? null,
    lobbyOpensAt: event.lobbyOpensAt ?? null,
    postId: post?.id ?? null,
    players: teams.reduce((sum, team) => sum + team.members.length, 0),
    teams: teams.length,
    teamName: mine?.name ?? null,
    faces: shown.map((member) => ({
      name: people.get(member.userId)?.name ?? member.name,
      initials: initialsOf(member.name),
      photoUrl: people.get(member.userId)?.photoUrl ?? null,
    })),
  };
}

export interface HomeChallenge {
  id: string;
  gameKey: string;
  gameName: string;
  /** Waiting on the viewer's answer, or accepted and waiting on their round. */
  kind: 'incoming' | 'your_turn';
  /** The viewer sent it: "You challenged Ananya" rather than "Aarav challenged you". */
  sentByMe: boolean;
  from: { userId: string; name: string; firstName: string; photoUrl: string | null };
  /** What to beat: their round in this challenge once played, else their best in the game. */
  beat: number | null;
  expiresAt: Date;
}

/**
 * Colleague challenges waiting on the viewer: new ones to accept, and ones
 * accepted that the viewer has not played yet (whoever sent them). Only in
 * games the company still has.
 */
async function challengesFor(viewer: User, catalog: Promise<PublicGame[]>, now: Date): Promise<HomeChallenge[]> {
  if (!viewer.org) return [];
  const me = viewer.userId;
  const rowsP = gameChallenges()
    .find(
      {
        org: viewer.org,
        expiresAt: { $gt: now },
        // Not the ones they cleared from their list.
        hiddenBy: { $ne: me },
        $or: [
          { opponentUserId: me, status: 'pending' },
          {
            status: 'accepted',
            $and: [
              { $or: [{ challengerUserId: me }, { opponentUserId: me }] },
              { [`scores.${me}`]: { $exists: false } },
            ],
          },
        ],
      } as Filter<GameChallenge>,
      { projection: { _id: 0 } },
    )
    .sort({ createdAt: -1 })
    .limit(20)
    .toArray();
  const [rows, games] = await Promise.all([rowsP, catalog]);
  const playable = rows.filter((row) => games.some((game) => game.key === row.gameKey)).slice(0, MAX_CHALLENGES);
  if (playable.length === 0) return [];
  const other = (c: GameChallenge) => (c.challengerUserId === me ? c.opponentUserId : c.challengerUserId);
  const [people, bests] = await Promise.all([
    peopleById(playable.map(other)),
    gameScores()
      .find({
        org: viewer.org,
        $or: playable.map((c) => ({ gameId: catalogScoreId(c.gameKey), userId: other(c) })),
      })
      .toArray(),
  ]);
  return playable.map((c) => {
    const them = other(c);
    const name = people.get(them)?.name ?? (them === c.challengerUserId ? c.challengerName : c.opponentName);
    const best = bests.find((row) => row.userId === them && row.gameId === catalogScoreId(c.gameKey));
    return {
      id: c.id,
      gameKey: c.gameKey,
      gameName: games.find((game) => game.key === c.gameKey)!.name,
      kind: c.status === 'pending' ? 'incoming' : 'your_turn',
      sentByMe: c.challengerUserId === me,
      from: { userId: them, name, firstName: firstNameOf(name), photoUrl: people.get(them)?.photoUrl ?? null },
      beat: c.scores?.[them]?.score ?? best?.score ?? null,
      expiresAt: c.expiresAt,
    };
  });
}

export interface HomeInvite {
  gameKey: 'scribble';
  /** The room's code; the page joins with it (`startChallengeId` is `room:<code>`). */
  code: string;
  from: { userId: string; name: string; photoUrl: string | null };
  /** In the room now. */
  players: number;
  expiresAt: Date;
}

/**
 * Scribble rooms the viewer has been invited to and not yet joined, while
 * they are still in their lobby. Read straight from Scribble's own store
 * (nothing about a room is kept in Mongo); the other games' challenges are
 * `challengesFor`. Only in companies that have Scribble.
 */
async function invitesFor(viewer: User, catalog: Promise<PublicGame[]>): Promise<HomeInvite[]> {
  if (!viewer.org) return [];
  const games = await catalog;
  if (!games.some((game) => game.key === 'scribble')) return [];
  const open = await openInvitesFor(viewer.org, viewer.userId);
  return open.map((invite) => ({
    gameKey: 'scribble',
    code: invite.code,
    from: invite.from,
    players: invite.players,
    expiresAt: new Date(invite.expiresAt),
  }));
}

export interface PlayedGame {
  key: string;
  best: number;
  achievedAt: Date;
  /** Where the best ranks on the company's board for the game. */
  rank: number;
  /** Everyone at the company with a score in it. */
  players: number;
}

/** The company's games the viewer has a score in, with their best and where it stands. */
async function playedGamesFor(viewer: User, games: PublicGame[], allMine: ScoreRow[]): Promise<PlayedGame[]> {
  const scored = games.filter((game) => game.scoring);
  const mine = allMine.filter((own) => scored.some((game) => catalogScoreId(game.key) === own.gameId));
  if (!viewer.org || mine.length === 0) return [];
  const played = await Promise.all(
    mine.map(async (own) => {
      const game = scored.find((g) => catalogScoreId(g.key) === own.gameId)!;
      const higherIsBetter = game.scoring!.higherIsBetter !== false;
      const [ahead, players] = await Promise.all([
        gameScores().countDocuments({
          gameId: own.gameId,
          org: viewer.org,
          $or: [
            { score: higherIsBetter ? { $gt: own.score } : { $lt: own.score } },
            { score: own.score, achievedAt: { $lt: own.achievedAt } },
          ],
        }),
        gameScores().countDocuments({ gameId: own.gameId, org: viewer.org }),
      ]);
      return { key: game.key, best: own.score, achievedAt: own.achievedAt, rank: ahead + 1, players };
    }),
  );
  // In the catalog's order.
  return games.flatMap((game) => played.filter((row) => row.key === game.key));
}

export interface PlayingNow {
  count: number;
  /** The first few, each with their userId so the page can open their profile. */
  people: { userId: string; name: string; initials: string; photoUrl: string | null }[];
}

/**
 * Colleagues with game activity in the last few minutes: a catalog score, a
 * challenge round reported or finished, game points paid, or a heartbeat in
 * the company's live relay. The viewer is not counted.
 */
async function playingNowFor(
  viewer: User,
  rosterP: Promise<Contender[]>,
  /** The relay's event as it is read for the card; only its id and status are used. */
  relayP: Promise<Pick<RelayEventRow, 'id' | 'status'> | null>,
  now: Date,
): Promise<PlayingNow> {
  if (!viewer.org) return { count: 0, people: [] };
  const cutoff = new Date(now.getTime() - PLAYING_NOW_WINDOW_MS);
  // The heartbeats wait only on the event, not on the rest of its card.
  const presentP = relayP.then((relay) =>
    relay?.status === 'live'
      ? relayPresence().distinct('userId', { eventId: relay.id, lastSeenAt: { $gte: cutoff } })
      : ([] as string[]),
  );
  const [scorers, challenges, paid, present, roster] = await Promise.all([
    gameScores().distinct('userId', { org: viewer.org, updatedAt: { $gte: cutoff } }),
    gameChallenges()
      .find(
        {
          org: viewer.org,
          $or: [{ status: 'accepted', expiresAt: { $gt: cutoff } }, { updatedAt: { $gte: cutoff } }],
        },
        { projection: { _id: 0, live: 1, scores: 1 } },
      )
      .limit(200)
      .toArray(),
    pointEvents().distinct('userId', {
      org: viewer.org,
      createdAt: { $gte: cutoff },
      source: { $in: ['game_challenge', 'hint_relay'] },
    }),
    presentP,
    rosterP,
  ]);
  const active = new Set<string>([...scorers, ...paid, ...present]);
  for (const c of challenges) {
    for (const [userId, live] of Object.entries(c.live ?? {})) if (playedRecently(live?.at, now)) active.add(userId);
    for (const [userId, score] of Object.entries(c.scores ?? {})) {
      if (playedRecently(score?.finishedAt, now)) active.add(userId);
    }
  }
  active.delete(viewer.userId);
  const colleagues = roster.filter((person) => active.has(person.userId));
  const shown = colleagues.slice(0, PLAYING_FACES);
  const faces = await keptFaceUrlsFor(shown.map((person) => person.userId)).catch(() => new Map<string, string | null>());
  return {
    count: colleagues.length,
    people: shown.map((person) => ({
      userId: person.userId,
      name: person.name,
      initials: initialsOf(person.name),
      photoUrl: faces.get(person.userId) ?? null,
    })),
  };
}

/**
 * Everything the Games home draws, in one round trip: the viewer's points and
 * rank, a colleague's new best over theirs, what is live, challenges and
 * Scribble invites waiting on them, the games they have played, the catalog,
 * and who is playing now.
 */
export async function gamesHomeFor(viewerUserId: string, now = new Date()) {
  const viewer = await requireViewer(viewerUserId);
  // Every section starts as soon as what it needs is in, rather than in
  // rounds: the home is one request, and its slowest chain is what it costs.
  const rosterP = rosterFor(viewer);
  const gamesP = homeCatalogFor(viewer);
  const blockedP = blockedUserIdsFor(viewer.userId);
  const mineP = myScoresFor(viewer);
  const relayEventP = liveRelayEventFor(viewer);
  // Each section is one card or row of the home. A fault in one shows the
  // home without it, logged, rather than no home at all; only the viewer,
  // the roster their points are ranked in and the games themselves must be
  // there.
  const context = { userId: viewer.userId };
  const relayP = optional('Games home relay', () => liveRelayFor(viewer, relayEventP, now), null, context);
  // An office's Secret Squad, while it is on.
  const squadP = gamesP.then((games) =>
    games.some((game) => game.key === LIVE_ONLY_GAME)
      ? optional('Games home Secret Squad', () => liveSquadFor(viewer), null, context)
      : null,
  );
  // The Diwali Mehfil's line-up, at a company that has it.
  const mehfilP = optional('Games home Mehfil', () => mehfilOn(viewer.org).then((on) => mehfilFor(on, now)).then((m) => withLiveGames(m, viewer)), null, context);
  // Secret Santa's poster, at a company that has the game: the viewer's next step in it.
  const santaP = gamesP.then((games) =>
    games.some((game) => game.key === SANTA_GAME_KEY)
      ? optional('Games home Secret Santa', () => santaPosterFor(viewer, now), null as SantaPoster | null, context)
      : null,
  );
  const [roster, games, banner, liveContests, liveRelay, challenges, invites, yourGames, playingNow, liveSquad, mehfil, santa] = await Promise.all([
    rosterP,
    gamesP,
    optional(
      'Games home banner',
      () => Promise.all([gamesP, mineP, blockedP]).then(([games, mine, blocked]) => scoreBannerFor(viewer, games, mine, blocked, now)),
      null,
      context,
    ),
    optional('Games home contests', () => liveContestsFor(viewer, blockedP, now), [] as LiveContest[], context),
    relayP,
    optional('Games home challenges', () => challengesFor(viewer, gamesP, now), [] as HomeChallenge[], context),
    // A fault in the live store must not take the whole home down with it.
    optional('Games home invites', () => invitesFor(viewer, gamesP), [] as HomeInvite[], context),
    optional(
      'Games home your games',
      () => Promise.all([gamesP, mineP]).then(([games, mine]) => playedGamesFor(viewer, games, mine)),
      [] as PlayedGame[],
      context,
    ),
    optional(
      'Games home playing now',
      () => playingNowFor(viewer, rosterP, relayEventP.catch(() => null), now),
      { count: 0, people: [] } as PlayingNow,
      context,
    ),
    squadP,
    mehfilP,
    santaP,
  ]);
  const ranked = rankByPoints(roster);
  const own = ranked.find((entry) => entry.userId === viewer.userId);
  return {
    points: own?.points ?? 0,
    // Nobody is ranked for zero points: they would all share the last place.
    rank: own && own.points > 0 ? own.rank : null,
    total: ranked.length,
    banner,
    liveContests,
    liveRelay,
    liveSquad,
    challenges,
    invites,
    yourGames,
    // Secret Squad is played only when an office's game is on: it shows under
    // Live then (liveSquad), never in the list of games to play any time.
    // Secret Santa is opened from its poster alone, and only while there is one.
    games: games.map((game) =>
      game.key === LIVE_ONLY_GAME || game.key === TOURNAMENT_GAME || game.key === SANTA_GAME_KEY ? { ...game, liveOnly: true } : game,
    ),
    playingNow,
    mehfil,
    santa,
  };
}

/**
 * Each Mehfil row with its actual game, when one is set up for the evening
 * (its India day): the tournaments, the Shootout, the office's Secret Squad,
 * the company's Hint Relay. The row then follows that game: its times, its
 * state, and its standings once it is closed. A row with none keeps the
 * line-up's time and counts down to it.
 */
async function withLiveGames(mehfil: Mehfil | null, viewer: User): Promise<Mehfil | null> {
  if (!mehfil || !viewer.org) return mehfil;
  const org = viewer.org;
  const day = istDay(mehfil.date);
  const inDay = (at: Date) => at.getTime() >= day.from.getTime() && at.getTime() < day.to.getTime();
  const now = Date.now();
  const has = (format: string) => mehfil.events.some((event) => event.format === format);
  const cupGames = mehfil.events.filter((event) => event.format === 'cup').map((event) => event.gameKey);
  const [cups, poker, relay, squad] = await Promise.all([
    cupGames.length
      ? cupEvents()
          .find({ org, active: true, gameKey: { $in: cupGames } }, { projection: { _id: 0, id: 1, gameKey: 1, phase: 1, startAt: 1, lobbyAt: 1 } })
          .toArray()
      : Promise.resolve([]),
    has('shootout') ? pokerEventFor(org).catch(() => null) : Promise.resolve(null),
    has('relay') ? relayLive(viewer, inDay, now).catch(() => null) : Promise.resolve(null),
    mehfil.events.some((event) => event.gameKey === 'secret-squad') ? squadLive(viewer, day, now).catch(() => null) : Promise.resolve(null),
  ]);
  const cupFor = (gameKey: string) =>
    pickGame(cups.filter((row) => row.gameKey === gameKey && inDay(row.startAt)).map((row) => ({ ...row, startsAt: row.startAt, closed: row.phase === 'done' })));
  let pokerLive: MehfilLive | null = null;
  let pokerPhase: string | null = null;
  const so = poker?.config.shootout;
  if (poker && so && poker.status !== 'draft' && inDay(new Date(so.startAt))) {
    pokerPhase = pokerPhaseOf(poker, now);
    pokerLive = {
      state: pokerPhase === 'over' ? 'closed' : pokerPhase === 'shootout' ? 'live' : pokerPhase === 'lobby' ? 'lobby' : 'scheduled',
      startsAt: new Date(so.startAt).toISOString(),
      lobbyAt: new Date(so.lobbyFrom).toISOString(),
      open: 'poker',
    };
  }
  return {
    ...mehfil,
    events: mehfil.events.map((event) => {
      if (event.format === 'shootout') return pokerLive && pokerPhase ? withLive({ ...event, pokerPhase }, pokerLive) : event;
      if (event.format === 'relay') return withLive(event, relay);
      if (event.gameKey === 'secret-squad') return withLive(event, squad);
      const cup = event.format === 'cup' ? cupFor(event.gameKey) : null;
      if (!cup) return event;
      const live: MehfilLive = {
        state: cup.phase === 'done' ? 'closed' : cup.phase === 'running' ? 'live' : cup.phase === 'lobby' ? 'lobby' : 'scheduled',
        startsAt: cup.startAt.toISOString(),
        lobbyAt: cup.lobbyAt.toISOString(),
        open: 'cup',
      };
      return withLive({ ...event, cupEventId: cup.id, cupPhase: cup.phase }, live);
    }),
  };
}

/** The company's Hint Relay of the evening: the one on or still to come, else the last to finish; with its post. */
async function relayLive(viewer: User, inDay: (at: Date) => boolean, now: number): Promise<MehfilLive | null> {
  const org = feedOrgOf(viewer);
  const rows = (
    await relayEvents()
      .find<RelayEventRow>(
        { org, status: { $in: ['scheduled', 'live', 'finished'] } },
        { sort: { updatedAt: -1 }, limit: 20, projection: { _id: 0, id: 1, status: 1, startsAt: 1, lobbyOpensAt: 1 } },
      )
      .toArray()
  ).filter((row) => row.startsAt && inDay(row.startsAt));
  const event = pickGame(rows.map((row) => ({ ...row, startsAt: row.startsAt as Date, closed: row.status === 'finished' })));
  if (!event) return null;
  const post = await connectPosts().findOne(
    { org, type: 'relay_game', 'body.eventId': event.id },
    { sort: { publishedAt: -1 }, projection: { _id: 0, id: 1 } },
  );
  const lobbyAt = event.lobbyOpensAt ?? event.startsAt;
  return {
    state:
      event.status === 'finished' ? 'closed' : event.status === 'live' ? 'live' : lobbyAt.getTime() <= now ? 'lobby' : 'scheduled',
    startsAt: event.startsAt.toISOString(),
    lobbyAt: lobbyAt.toISOString(),
    open: 'relay',
    ...(post ? { postId: post.id } : {}),
  };
}

/** The viewer's office's Secret Squad of the evening, as the row follows it. */
async function squadLive(viewer: User, day: { from: Date; to: Date }, now: number): Promise<MehfilLive | null> {
  const org = viewer.org as string;
  const [office, schedules] = await Promise.all([
    officeOf(viewer),
    squadSchedules()
      .find({ org, status: { $in: ['scheduled', 'opened'] }, startsAt: { $gte: day.from, $lt: day.to } }, { projection: { _id: 0 } })
      .toArray(),
  ]);
  const mine = office ? schedules.filter((row) => officeKey(row.office) === officeKey(office)) : [];
  const rows = await Promise.all(
    (mine.length ? mine : schedules).map(async (row) => {
      const session = await readSession(org, row.id).catch(() => null);
      const lobbyAt = row.startsAt.getTime() - row.lobbyMs;
      const state: MehfilLive['state'] = session
        ? session.status === 'over' || session.status === 'cancelled'
          ? 'closed'
          : session.status === 'lobby'
            ? 'lobby'
            : 'live'
        : row.status === 'opened'
          ? 'closed'
          : now >= lobbyAt
            ? 'lobby'
            : 'scheduled';
      return { id: row.id, startsAt: row.startsAt, lobbyAt, state, closed: state === 'closed' };
    }),
  );
  const pick = pickGame(rows);
  if (!pick) return null;
  return { state: pick.state, startsAt: pick.startsAt.toISOString(), lobbyAt: new Date(pick.lobbyAt).toISOString(), open: 'squad', id: pick.id };
}

/** Whether the company has the Diwali Mehfil (companies.features.diwaliMehfil), held a minute. */
const mehfilCache = new Map<string, { on: boolean; at: number }>();
async function mehfilOn(org: string | undefined, at = Date.now()): Promise<boolean> {
  if (!org) return false;
  const held = mehfilCache.get(org);
  if (held && at - held.at < HOME_CATALOG_MS) return held.on;
  const company = await companies().findOne({ id: org }, { projection: { _id: 0, features: 1 } });
  const on = company?.features?.diwaliMehfil === true;
  mehfilCache.set(org, { on, at });
  return on;
}

/** The game the tab lists only while it is live. */
const LIVE_ONLY_GAME = 'secret-squad';
/** The knockout tournament's page: never a game of its own in the list, only opened from a Mehfil row (or the feed). */
const TOURNAMENT_GAME = 'diwali-cup';

/**
 * How long the home keeps a company's catalog. It changes when Sowaka edits a
 * game or a company's list, a few times a year, and reading it was two round
 * trips (the company, then its games) at the head of most of the home's
 * chains. A change shows on the home within this; the Games list itself
 * (GET /games) still reads fresh.
 */
export const HOME_CATALOG_MS = 60_000;
const homeCatalogs = new Map<string, { at: number; games: Promise<PublicGame[]> }>();

/** `catalogFor`, kept per company for `HOME_CATALOG_MS`. A failed read is not kept. */
export function homeCatalogFor(viewer: Pick<User, 'userId' | 'name' | 'org'>, at = Date.now()): Promise<PublicGame[]> {
  // On the API server the catalog is kept per company, served at once and checked behind the reader
  // (catalogFor): before, once a minute a home waited seconds for the company's games to be read again.
  if (lifecycleReadCacheOn()) return catalogFor(viewer);
  const key = viewer.org ?? '';
  const kept = homeCatalogs.get(key);
  if (kept && at - kept.at < HOME_CATALOG_MS) return kept.games;
  const games = catalogFor(viewer);
  homeCatalogs.set(key, { at, games });
  games.catch(() => {
    if (homeCatalogs.get(key)?.games === games) homeCatalogs.delete(key);
  });
  if (homeCatalogs.size > 1000) homeCatalogs.delete(homeCatalogs.keys().next().value!);
  return games;
}

/** For the checks: forget every kept catalog. */
export function forgetHomeCatalogs(): void {
  homeCatalogs.clear();
}

// ---------------------------------------------------------------- leaderboard

export type LeaderboardPeriod = 'week' | 'all';

export function parsePeriod(value: unknown): LeaderboardPeriod {
  if (value === undefined || value === '' || value === 'all') return 'all';
  if (value === 'week') return 'week';
  throw new GameCatalogError(400, 'Period must be week or all');
}

export interface PointsLeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  photoUrl: string | null;
  points: number;
  department: string;
  /** Places climbed this week (all-time board only); negative is down. */
  moved?: number;
}

/**
 * The company's individuals ranked by engagement points: all time is
 * `User.points`; this week is what the points ledger recorded since Monday
 * 00:00 India time. Everyone still at the company is on it, top first, with
 * where the viewer stands and who they would pass next.
 */
export async function pointsLeaderboardFor(viewerUserId: string, period: LeaderboardPeriod, now = new Date()) {
  const viewer = await requireViewer(viewerUserId);
  const since = istWeekStart(now);
  const [roster, weekly] = await Promise.all([
    // Not `profilePhotoUrl`: on older accounts it is a whole image inline, and
    // the board only uses links (`linkPhotosOf`).
    rosterFor(viewer, { department: 1, profilePhotoKey: 1 }),
    viewer.org
      ? pointEvents()
          .aggregate<{ _id: string; delta: number }>([
            { $match: { org: viewer.org, createdAt: { $gte: since } } },
            { $group: { _id: '$userId', delta: { $sum: '$delta' } } },
          ])
          .toArray()
      : Promise.resolve([]),
  ]);
  const earned = new Map(weekly.map((row) => [row._id, row.delta]));
  const allTime = rankByPoints(roster);
  const thisWeek = rankByPoints(roster.map((person) => ({ ...person, points: earned.get(person.userId) ?? 0 })));
  const ranked: RankedEntry[] = period === 'week' ? thisWeek : allTime;
  const moved =
    period === 'all'
      ? movementSince(
          allTime,
          rankByPoints(roster.map((person) => ({ ...person, points: pointsBefore(person.points, earned.get(person.userId)) }))),
          roster.length,
        )
      : null;

  const byId = new Map(roster.map((person) => [person.userId, person]));
  const links = await linkPhotosOf(roster.map((person) => person.userId));
  const photos = new Map(
    await Promise.all(
      roster.map(async (person) => [person.userId, await photoOf({ ...person, profilePhotoUrl: links.get(person.userId) })] as const),
    ),
  );
  const entries: PointsLeaderboardEntry[] = ranked.map((entry) => ({
    rank: entry.rank,
    userId: entry.userId,
    name: entry.name,
    photoUrl: photos.get(entry.userId) ?? null,
    points: entry.points,
    department: byId.get(entry.userId)?.department ?? '',
    ...(moved ? { moved: moved.get(entry.userId) ?? 0 } : {}),
  }));

  const mine = ranked.find((entry) => entry.userId === viewer.userId);
  const next = nextUpFor(ranked, viewer.userId);
  const weekPoints = thisWeek.find((entry) => entry.userId === viewer.userId)?.points ?? 0;
  return {
    period,
    since: period === 'week' ? since : null,
    entries,
    me: mine
      ? {
          rank: mine.rank,
          points: mine.points,
          weekPoints,
          allTimePoints: allTime.find((entry) => entry.userId === viewer.userId)?.points ?? 0,
          nextUp: next ? { userId: next.userId, name: next.name, firstName: firstNameOf(next.name), rank: next.rank, gap: next.gap } : null,
        }
      : null,
  };
}
