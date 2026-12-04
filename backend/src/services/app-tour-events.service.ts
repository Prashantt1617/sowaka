import { randomUUID } from 'node:crypto';
import { appTourEvents, connectPosts, users } from '../config/db';
import { requestViewer } from '../middleware/request-viewer';
import { APP_TOUR_EVENT_KINDS, APP_TOUR_SOURCES, type AppTourEventKind, type AppTourSource } from '../models/app-tour.model';
import { ConnectError, orgForUser } from './connect.service';

/**
 * Who took the Sowaka tour. The tour runs on the phone; the app reports the
 * first stop showing (`started`), Finish on the last stop (`finished`) and
 * Skip (`skipped`, with the stop they were on), each with where the tour was
 * opened from. Nothing here changes what the app shows: a report that fails
 * is dropped by the app.
 *
 * Counts are of people, not runs: someone who replays the tour counts once.
 */

/** The most lines one person can add in an hour; past it reports are dropped quietly (a stuck phone, a script). */
const HOURLY_LIMIT = 40;

export type AppTourEventInput = { event?: unknown; source?: unknown; postId?: unknown; stop?: unknown };

export type AppTourTaken = { started: number; finished: number };

export async function recordAppTourEvent(userId: string, input: AppTourEventInput): Promise<{ recorded: boolean }> {
  const event = APP_TOUR_EVENT_KINDS.find((k) => k === input?.event);
  if (!event) throw new ConnectError(400, `event is one of ${APP_TOUR_EVENT_KINDS.join(', ')}`);
  const source = APP_TOUR_SOURCES.find((k) => k === input?.source);
  if (!source) throw new ConnectError(400, `source is one of ${APP_TOUR_SOURCES.join(', ')}`);

  const user =
    requestViewer(userId) ?? (await users().findOne({ userId }, { projection: { _id: 0, userId: 1, org: 1, email: 1 } }));
  if (!user) throw new ConnectError(401, 'Authentication required');
  const org = orgForUser(user);

  const now = new Date();
  const recent = await appTourEvents().countDocuments(
    { org, userId, at: { $gte: new Date(now.getTime() - 3600_000) } },
    { limit: HOURLY_LIMIT },
  );
  if (recent >= HOURLY_LIMIT) return { recorded: false };

  // A post id counts only for a tour post of their own company that is still in the feed.
  let postId: string | undefined;
  if (source === 'post' && typeof input.postId === 'string' && input.postId && input.postId.length <= 80) {
    const post = await connectPosts().findOne({ id: input.postId, org, type: 'app_tour' }, { projection: { _id: 0, id: 1 } });
    if (post) postId = post.id;
  }
  const stop = Number(input.stop);

  await appTourEvents().insertOne({
    id: randomUUID(),
    org,
    userId,
    event,
    source,
    ...(postId ? { postId } : {}),
    ...(event === 'skipped' && Number.isInteger(stop) && stop >= 1 && stop <= 99 ? { stop } : {}),
    at: now,
  });
  return { recorded: true };
}

/** For each of these posts: how many people started the tour from it, and how many of them finished it. */
export async function appTourTakenByPost(org: string, postIds: string[]): Promise<Map<string, AppTourTaken>> {
  const out = new Map<string, AppTourTaken>(postIds.map((id) => [id, { started: 0, finished: 0 }]));
  if (!postIds.length) return out;
  const rows = await appTourEvents()
    .aggregate<{ _id: { postId: string; event: AppTourEventKind }; people: number }>([
      { $match: { org, postId: { $in: postIds }, event: { $in: ['started', 'finished'] } } },
      { $group: { _id: { postId: '$postId', event: '$event', userId: '$userId' } } },
      { $group: { _id: { postId: '$_id.postId', event: '$_id.event' }, people: { $sum: 1 } } },
    ])
    .toArray();
  for (const row of rows) {
    const taken = out.get(row._id.postId);
    if (taken && (row._id.event === 'started' || row._id.event === 'finished')) taken[row._id.event] = row.people;
  }
  return out;
}

/** The whole company, from anywhere in the app: people who started the tour, people who finished it, and by where they opened it. */
export async function appTourTaken(org: string): Promise<AppTourTaken & { bySource: Record<AppTourSource, AppTourTaken> }> {
  const rows = await appTourEvents()
    .aggregate<{ _id: { userId: string; event: AppTourEventKind }; sources: AppTourSource[] }>([
      { $match: { org, event: { $in: ['started', 'finished'] } } },
      { $group: { _id: { userId: '$userId', event: '$event' }, sources: { $addToSet: '$source' } } },
    ])
    .toArray();
  const total = { started: 0, finished: 0 };
  const bySource = Object.fromEntries(APP_TOUR_SOURCES.map((s) => [s, { started: 0, finished: 0 }])) as Record<AppTourSource, AppTourTaken>;
  for (const row of rows) {
    if (row._id.event !== 'started' && row._id.event !== 'finished') continue;
    total[row._id.event] += 1;
    for (const source of row.sources) if (bySource[source]) bySource[source][row._id.event] += 1;
  }
  return { ...total, bySource };
}
