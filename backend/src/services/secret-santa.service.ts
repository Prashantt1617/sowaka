/**
 * Secret Santa (companies.features.secretSanta).
 *
 * One event a company at a time (`santa_events`, the current one `active`),
 * one row a person once they answer the invite (`santa_members`). Three
 * callers: the page in the app (the viewer's own state, by ticket), the
 * Games tab's poster (one small read) and HR's card on the dashboard.
 *
 * Names are drawn the first time anyone reads the event after the wishlist
 * closes: there is no job to miss. The draw is claimed with one write, so two
 * readers arriving together draw once.
 */
import { randomInt, randomUUID } from 'node:crypto';
import type { Filter } from 'mongodb';
import { companies, santaEvents, santaMembers, users } from '../config/db';
import type { SantaEvent, SantaMember } from '../models/secret-santa.model';
import type { User } from '../models/user.model';
import { logger } from '../utils/logger';
import { sendPlainEmail } from './email.service';
import { layout as lifecycleLayout, sendLifecycleEmail } from './lifecycle/emails';
import { orgEmailAllowedNow } from './email-orgs';
import { addDemoPeople, DEMO_PEOPLE } from './secret-santa-demo';
import { keptFaceUrlsFor } from './face-photos';
import {
  MIN_TO_DRAW,
  SANTA_GIFTS,
  cleanGroup,
  cleanWishlist,
  daysBetween,
  drawNamesInGroups,
  giftsForBudget,
  groupRings,
  indiaDay,
  parseBudget,
  parseDay,
  posterPhase,
  wishNames,
  type PosterPhase,
} from './secret-santa-rules';

export class SantaError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'SantaError';
  }
}

/** A draw left unfinished this long (a restart mid-write) is taken over by the next reader. */
const DRAW_STALE_MS = 30_000;
const FACES = 3;
/** Rows one upload may carry. */
export const MAX_UPLOAD_ROWS = 2000;

// ---------------------------------------------------------------- the switches

const switches = new Map<string, { at: number; on: boolean; people: boolean; demo: boolean; name: string }>();
const SWITCH_MS = 60_000;

/** The company's Secret Santa switches and its name, held a minute. */
async function switchesOf(org: string | undefined): Promise<{ on: boolean; people: boolean; demo: boolean; name: string }> {
  if (!org) return { on: false, people: false, demo: false, name: '' };
  const kept = switches.get(org);
  if (kept && Date.now() - kept.at < SWITCH_MS) return kept;
  const company = await companies().findOne({ id: org }, { projection: { _id: 0, name: 1, features: 1 } });
  const fresh = {
    at: Date.now(),
    on: company?.features?.secretSanta === true,
    people: company?.features?.secretSanta === true && company?.features?.secretSantaPeople === true,
    demo: company?.features?.secretSanta === true && company?.features?.secretSantaDemo === true,
    name: company?.name ?? '',
  };
  switches.set(org, fresh);
  return fresh;
}

/** For the checks: forget every kept switch. */
export function forgetSantaSwitches(): void {
  switches.clear();
}

export const santaOn = async (org: string | undefined): Promise<boolean> => (await switchesOf(org)).on;

async function requireOn(org: string | undefined): Promise<string> {
  if (!org) throw new SantaError(400, 'Your account is not linked to a company');
  if (!(await santaOn(org))) throw new SantaError(403, 'Secret Santa is not switched on for your company');
  return org;
}

// ---------------------------------------------------------------- people

/** Everyone at the company: not left, not a hidden support account. HR's list shows them all. */
const STAFF_FILTER: Filter<User> = { lifecycleStatus: { $nin: ['offboarded', 'terminated'] }, hiddenFromDirectory: { $ne: true } };
/** Those of them who can take part: not removed from Secret Santa by HR. */
const PEOPLE_FILTER: Filter<User> = { ...STAFF_FILTER, secretSantaRemoved: { $ne: true } };

type Person = Pick<User, 'userId' | 'name' | 'email' | 'department' | 'designation' | 'secretSantaRemoved' | 'secretSantaGroup'>;
const PERSON_FIELDS = { _id: 0, userId: 1, name: 1, email: 1, department: 1, designation: 1, secretSantaRemoved: 1, secretSantaGroup: 1 } as const;

const peopleOf = (org: string) => users().find<Person>({ org, ...PEOPLE_FILTER }, { projection: PERSON_FIELDS }).toArray();
/** Everyone at the company, those HR removed included. */
const staffOf = (org: string) => users().find<Person>({ org, ...STAFF_FILTER }, { projection: PERSON_FIELDS }).toArray();

/** HR took this person out of Secret Santa. */
const removedFromSanta = async (org: string, userId: string) =>
  !!(await users().findOne({ userId, org, secretSantaRemoved: true }, { projection: { _id: 0, userId: 1 } }));

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name.trim();

/** "Product design team", else their designation, else nothing. */
const teamLine = (person: Pick<User, 'department' | 'designation'> | null | undefined): string => {
  const department = person?.department?.trim();
  if (department) return /team$/i.test(department) ? department : `${department} team`;
  return person?.designation?.trim() ?? '';
};

// ---------------------------------------------------------------- the event and its draw

const currentEvent = (org: string) => santaEvents().findOne({ org, active: true }, { projection: { _id: 0 } });

/**
 * The company's event, with names drawn if its wishlist has closed and they
 * are not yet. Null when there is none.
 */
export async function eventFor(org: string, now = new Date()): Promise<SantaEvent | null> {
  const event = await currentEvent(org);
  if (!event) return null;
  const due = now.getTime() >= event.closesAt.getTime();
  const stale = event.status === 'drawing' && now.getTime() - (event.drawStartedAt?.getTime() ?? 0) > DRAW_STALE_MS;
  if (lateDue(event, now)) return (await lateDraw(event, now)) ?? (await currentEvent(org));
  if (!due || (event.status !== 'open' && !stale)) return event;
  return (await draw(event, now)) ?? (await currentEvent(org));
}

/** A late window after the draw that has closed and whose joiners are not drawn yet. */
const lateDue = (event: SantaEvent, now: Date) =>
  event.status === 'drawn' &&
  !!event.lateUntil &&
  !event.lateDrawnAt &&
  now.getTime() >= event.lateUntil.getTime() &&
  (!event.lateDrawStartedAt || now.getTime() - event.lateDrawStartedAt.getTime() > DRAW_STALE_MS);

/**
 * The event as one person sees it. In a late window, someone who was not drawn sees it open
 * until the late window closes; everyone drawn sees it as it is.
 */
function seenBy(event: SantaEvent, member: Pick<SantaMember, 'giftTo'> | null, now: Date): SantaEvent {
  if (event.status !== 'drawn' || !event.lateUntil || event.lateDrawnAt || member?.giftTo) return event;
  return { ...event, status: now.getTime() < event.lateUntil.getTime() ? 'open' : 'drawing', closesAt: event.lateUntil };
}

/**
 * Draws those who joined in the late window: among themselves when there are enough, else
 * each goes in after someone who has not unwrapped their name, so no name anyone has seen changes.
 */
async function lateDraw(event: SantaEvent, now: Date): Promise<SantaEvent | null> {
  const claimed = await santaEvents().findOneAndUpdate(
    {
      id: event.id,
      active: true,
      status: 'drawn',
      lateDrawnAt: { $exists: false },
      $or: [{ lateDrawStartedAt: { $exists: false } }, { lateDrawStartedAt: { $lt: new Date(now.getTime() - DRAW_STALE_MS) } }],
    },
    { $set: { lateDrawStartedAt: now, updatedAt: now } },
    { returnDocument: 'after', projection: { _id: 0 } },
  );
  if (!claimed) return null;
  const [members, people] = await Promise.all([
    santaMembers().find({ eventId: event.id, state: 'in' }, { projection: { _id: 0, userId: 1, giftTo: 1, openedAt: 1 } }).toArray(),
    peopleOf(event.org),
  ]);
  const here = new Map(people.map((person) => [person.userId, person]));
  const late = members.filter((member) => !member.giftTo && here.has(member.userId));
  const pairs = new Map<string, string>();
  if (late.length >= MIN_TO_DRAW) {
    const drawn = drawNamesInGroups(late.map((member) => {
      const person = here.get(member.userId);
      return { userId: member.userId, team: person?.department?.trim() || undefined, group: person?.secretSantaGroup };
    }));
    for (const [giver, receiver] of drawn) pairs.set(giver, receiver);
  } else if (late.length > 0) {
    const unopened = members.filter((member) => member.giftTo && !member.openedAt && here.has(member.userId));
    for (let i = unopened.length - 1; i > 0; i -= 1) {
      const j = randomInt(i + 1);
      [unopened[i], unopened[j]] = [unopened[j], unopened[i]];
    }
    late.forEach((member, i) => {
      const giver = unopened[i];
      if (!giver?.giftTo) return;
      pairs.set(giver.userId, member.userId);
      pairs.set(member.userId, giver.giftTo);
    });
  }
  if (pairs.size) {
    await santaMembers().bulkWrite(
      [...pairs].map(([giver, receiver]) => ({ updateOne: { filter: { eventId: event.id, userId: giver }, update: { $set: { giftTo: receiver } } } })),
    );
  }
  await santaEvents().updateOne({ id: event.id }, { $set: { lateDrawnAt: now, updatedAt: now }, $unset: { lateDrawStartedAt: '' } });
  logger.info('Secret Santa: late joiners drawn', { org: event.org, eventId: event.id, late: late.length, placed: late.filter((m) => pairs.has(m.userId)).length });
  return { ...claimed, lateDrawnAt: now };
}

/** Draws the names for an event whose wishlist has closed. Null when another reader holds the draw. */
async function draw(event: SantaEvent, now: Date): Promise<SantaEvent | null> {
  const claimed = await santaEvents().findOneAndUpdate(
    {
      id: event.id,
      active: true,
      $or: [{ status: 'open' }, { status: 'drawing', drawStartedAt: { $lt: new Date(now.getTime() - DRAW_STALE_MS) } }],
    },
    { $set: { status: 'drawing', drawStartedAt: now, updatedAt: now } },
    { returnDocument: 'after', projection: { _id: 0 } },
  );
  if (!claimed) return null;
  const [members, people] = await Promise.all([
    santaMembers().find({ eventId: event.id, state: 'in' }, { projection: { _id: 0, userId: 1 } }).toArray(),
    peopleOf(event.org),
  ]);
  // Someone who joined and has since left the company is not drawn.
  const here = new Map(people.map((person) => [person.userId, person]));
  const joined = members.filter((member) => here.has(member.userId));
  if (joined.length < MIN_TO_DRAW) {
    await santaEvents().updateOne({ id: event.id }, { $set: { status: 'short', updatedAt: now }, $unset: { drawStartedAt: '' } });
    logger.info('Secret Santa: too few people to draw', { org: event.org, eventId: event.id, joined: joined.length });
    return { ...claimed, status: 'short' };
  }
  // Within each group (an office, a department) where HR set them; teams kept apart inside each.
  const pairs = drawNamesInGroups(joined.map((member) => {
    const person = here.get(member.userId);
    return { userId: member.userId, team: person?.department?.trim() || undefined, group: person?.secretSantaGroup };
  }));
  await santaMembers().bulkWrite([
    { updateMany: { filter: { eventId: event.id }, update: { $unset: { giftTo: '', openedAt: '' } } } },
    ...[...pairs].map(([giver, receiver]) => ({
      updateOne: { filter: { eventId: event.id, userId: giver }, update: { $set: { giftTo: receiver } } },
    })),
  ]);
  await santaEvents().updateOne({ id: event.id }, { $set: { status: 'drawn', drawnAt: now, updatedAt: now }, $unset: { drawStartedAt: '' } });
  logger.info('Secret Santa: names drawn', { org: event.org, eventId: event.id, people: pairs.size });
  return { ...claimed, status: 'drawn', drawnAt: now };
}

/** Whether the event still takes joiners and wishlist changes. */
const isOpen = (event: SantaEvent, now: Date) => event.status === 'open' && now.getTime() < event.closesAt.getTime();

interface Face {
  name: string;
  photoUrl: string | null;
}

/** How many joined, and a few of their faces (never the viewer's own). */
async function joinedOf(event: SantaEvent, exceptUserId: string): Promise<{ joined: number; faces: Face[] }> {
  const [joined, sample] = await Promise.all([
    santaMembers().countDocuments({ eventId: event.id, state: 'in' }),
    santaMembers()
      .find({ eventId: event.id, state: 'in', userId: { $ne: exceptUserId } }, { projection: { _id: 0, userId: 1 } })
      .sort({ joinedAt: -1 })
      .limit(FACES)
      .toArray(),
  ]);
  if (sample.length === 0) return { joined, faces: [] };
  const ids = sample.map((member) => member.userId);
  const [names, photos] = await Promise.all([
    users().find({ userId: { $in: ids } }, { projection: { _id: 0, userId: 1, name: 1 } }).toArray(),
    keptFaceUrlsFor(ids),
  ]);
  const nameOf = new Map(names.map((row) => [row.userId, row.name]));
  return { joined, faces: ids.filter((id) => nameOf.has(id)).map((id) => ({ name: firstName(nameOf.get(id)!), photoUrl: photos.get(id) ?? null })) };
}

// ---------------------------------------------------------------- the page (by ticket)

export interface SantaViewer {
  userId: string;
  org: string;
}

/** Everything the page draws for one person. */
export async function stateFor(viewer: SantaViewer, now = new Date()) {
  const org = await requireOn(viewer.org);
  const event = await eventFor(org, now);
  // Someone HR removed sees no Secret Santa, as if there were none.
  if (!event || (await removedFromSanta(org, viewer.userId))) return { now: now.toISOString(), event: null };
  const [member, crowd] = await Promise.all([
    santaMembers().findOne({ eventId: event.id, userId: viewer.userId }, { projection: { _id: 0 } }),
    joinedOf(event, viewer.userId),
  ]);
  const seen = seenBy(event, member, now);
  const drawn = seen.status === 'drawn';
  let match: { name: string; firstName: string; team: string; photoUrl: string | null; wishes: { id: string; name: string; custom: boolean }[]; note: string } | null = null;
  if (drawn && member?.state === 'in' && member.giftTo) {
    const [person, theirs, photos] = await Promise.all([
      users().findOne({ userId: member.giftTo, org }, { projection: { _id: 0, name: 1, department: 1, designation: 1 } }),
      santaMembers().findOne({ eventId: event.id, userId: member.giftTo }, { projection: { _id: 0, picks: 1, customs: 1, note: 1 } }),
      keptFaceUrlsFor([member.giftTo]),
    ]);
    if (person) {
      match = {
        name: person.name,
        firstName: firstName(person.name),
        team: teamLine(person),
        photoUrl: photos.get(member.giftTo) ?? null,
        wishes: theirs ? wishNames(theirs) : [],
        note: theirs?.note ?? '',
      };
    }
  }
  return {
    now: now.toISOString(),
    event: {
      budget: event.budget,
      startedAt: event.createdAt.toISOString(),
      closesAt: seen.closesAt.toISOString(),
      giftDay: event.giftDay,
      daysToGo: Math.max(0, daysBetween(indiaDay(now), event.giftDay)),
      // The page's own steps: open, names drawn, or closed with too few to draw.
      status: drawn ? 'drawn' : isOpen(seen, now) ? 'open' : seen.status === 'short' ? 'short' : 'drawing',
    },
    gifts: giftsForBudget(event.budget).map(({ id, name }) => ({ id, name })),
    me: {
      state: member?.state ?? 'none',
      picks: member?.picks ?? [],
      customs: member?.customs ?? [],
      note: member?.note ?? '',
      opened: !!member?.openedAt,
    },
    joined: crowd.joined,
    faces: crowd.faces,
    match,
  };
}

async function openEventFor(viewer: SantaViewer, now: Date): Promise<SantaEvent> {
  const org = await requireOn(viewer.org);
  const event = await eventFor(org, now);
  if (!event) throw new SantaError(404, 'Secret Santa has not been set up yet');
  const member = await santaMembers().findOne({ eventId: event.id, userId: viewer.userId }, { projection: { _id: 0, giftTo: 1 } });
  if (!isOpen(seenBy(event, member, now), now)) throw new SantaError(409, 'The wishlist has closed');
  const person = await users().findOne({ userId: viewer.userId, org, ...STAFF_FILTER }, { projection: { _id: 0, userId: 1, secretSantaRemoved: 1 } });
  if (!person) throw new SantaError(403, 'Secret Santa is for people at the company');
  if (person.secretSantaRemoved) throw new SantaError(403, 'You are not in this Secret Santa');
  return event;
}

/** "Count me in" (and "Join Secret Santa" after a no): what they had hearted before is kept. */
export async function join(viewer: SantaViewer, now = new Date()) {
  const event = await openEventFor(viewer, now);
  await santaMembers().updateOne(
    { eventId: event.id, userId: viewer.userId },
    {
      $set: { state: 'in', joinedAt: now, updatedAt: now },
      $setOnInsert: { org: event.org, picks: [], customs: [], note: '' },
    },
    { upsert: true },
  );
  return stateFor(viewer, now);
}

/** "Not this year". */
export async function leave(viewer: SantaViewer, now = new Date()) {
  const event = await openEventFor(viewer, now);
  await santaMembers().updateOne(
    { eventId: event.id, userId: viewer.userId },
    {
      $set: { state: 'out', updatedAt: now },
      $unset: { joinedAt: '' },
      $setOnInsert: { org: event.org, picks: [], customs: [], note: '' },
    },
    { upsert: true },
  );
  return stateFor(viewer, now);
}

/** The wishlist as it stands, saved whole each time it changes. Only for someone who has joined. */
export async function saveWishlist(viewer: SantaViewer, raw: unknown, now = new Date()) {
  const event = await openEventFor(viewer, now);
  const wishlist = cleanWishlist(raw, event.budget);
  const saved = await santaMembers().updateOne(
    { eventId: event.id, userId: viewer.userId, state: 'in' },
    { $set: { ...wishlist, updatedAt: now } },
  );
  if (saved.matchedCount === 0) throw new SantaError(409, 'Join Secret Santa first');
  return { saved: true, ...wishlist };
}

/** They unwrapped the name: the gift stops shaking on the Games tab. */
export async function markOpened(viewer: SantaViewer, now = new Date()) {
  const org = await requireOn(viewer.org);
  const event = await eventFor(org, now);
  if (!event || event.status !== 'drawn') throw new SantaError(409, 'Names are not drawn yet');
  await santaMembers().updateOne(
    { eventId: event.id, userId: viewer.userId, state: 'in', giftTo: { $exists: true }, openedAt: { $exists: false } },
    { $set: { openedAt: now } },
  );
  return { opened: true };
}

// ---------------------------------------------------------------- the Games tab poster

export interface SantaPoster {
  phase: PosterPhase;
  /** They have unwrapped the name already. */
  opened: boolean;
  closesAt: string;
  giftDay: string;
  joined: number;
  faces: Face[];
}

/** The poster for one person, or null: no switch, no event, or nothing for them to do. */
export async function posterFor(viewer: Pick<User, 'userId' | 'org'>, now = new Date()): Promise<SantaPoster | null> {
  if (!viewer.org || !(await santaOn(viewer.org))) return null;
  const event = await eventFor(viewer.org, now);
  if (!event || (await removedFromSanta(viewer.org, viewer.userId))) return null;
  const member = await santaMembers().findOne(
    { eventId: event.id, userId: viewer.userId },
    { projection: { _id: 0, state: 1, giftTo: 1, openedAt: 1 } },
  );
  const phase = posterPhase(seenBy(event, member, now), member, now);
  if (!phase) return null;
  const crowd = phase === 'join' ? await joinedOf(event, viewer.userId) : { joined: 0, faces: [] };
  return { phase, opened: !!member?.openedAt, closesAt: event.closesAt.toISOString(), giftDay: event.giftDay, ...crowd };
}

// ---------------------------------------------------------------- HR's card

function eventView(event: SantaEvent, now: Date) {
  return {
    id: event.id,
    budget: event.budget,
    closesAt: event.closesAt.toISOString(),
    giftDay: event.giftDay,
    status: event.status === 'drawing' ? 'open' : event.status,
    wishlistOpen: isOpen(event, now),
    drawnAt: event.drawnAt?.toISOString() ?? null,
    createdAt: event.createdAt.toISOString(),
  };
}

/** The card and its page: the event, everyone at the company and where each stands. Never who gifts whom. */
export async function adminOverview(org: string, now = new Date()) {
  const { on, people: canAddPeople, demo } = await switchesOf(org);
  if (!on) return { on: false as const };
  const [event, people] = await Promise.all([eventFor(org, now), staffOf(org)]);
  const members = event
    ? await santaMembers().find({ eventId: event.id }, { projection: { _id: 0, userId: 1, state: 1, picks: 1, note: 1, openedAt: 1, giftTo: 1 } }).toArray()
    : [];
  const memberOf = new Map(members.map((member) => [member.userId, member]));
  const rows = people
    .map((person) => {
      const member = person.secretSantaRemoved ? undefined : memberOf.get(person.userId);
      return {
        userId: person.userId,
        name: person.name,
        email: person.email,
        department: person.department ?? '',
        group: person.secretSantaGroup ?? '',
        state: (person.secretSantaRemoved ? 'removed' : (member?.state ?? 'none')) as 'in' | 'out' | 'none' | 'removed',
        wishes: member?.state === 'in' ? member.picks.length : 0,
        note: member?.state === 'in' && !!member.note,
        drawn: !!member?.giftTo,
        opened: !!member?.openedAt,
        invitedAt: event?.invitedAt?.[person.userId] ? new Date(event.invitedAt[person.userId]).toISOString() : null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  // How names will be drawn (or were): the rings of those who joined, by group. Only when anyone has a group.
  const joined = rows.filter((row) => row.state === 'in');
  const grouped = rows.some((row) => row.state !== 'removed' && row.group);
  const rings = grouped ? groupRings(joined).map((ring) => ({ groups: ring.groups, joined: ring.people.length })) : [];
  return {
    on: true as const,
    /** The groups people are drawn within; empty when nobody has a group. */
    rings,
    canAddPeople,
    /** Reset demo is offered (features.secretSantaDemo). */
    demo,
    event: event ? eventView(event, now) : null,
    minToDraw: MIN_TO_DRAW,
    gifts: SANTA_GIFTS.map((gift) => ({ ...gift })),
    people: rows,
  };
}

export interface EventInput {
  budget?: unknown;
  closesAt?: unknown;
  giftDay?: unknown;
}

/**
 * Sets up the event, or changes it. While the wishlist is open everything
 * can change. Once names are drawn only the gift day can. After a close with
 * too few people, a later closing time reopens it.
 */
export async function saveEvent(org: string, byUserId: string, input: EventInput, now = new Date()) {
  await requireOn(org);
  const budget = parseBudget(input.budget);
  if (budget === null) throw new SantaError(400, 'Enter a budget in whole rupees, ₹100 or more');
  const giftDay = parseDay(input.giftDay);
  if (!giftDay) throw new SantaError(400, 'Pick the gift day');
  const closesAt = typeof input.closesAt === 'string' ? new Date(input.closesAt) : null;
  if (!closesAt || Number.isNaN(closesAt.getTime())) throw new SantaError(400, 'Pick when the wishlist closes');
  const existing = await eventFor(org, now);
  if (existing?.status === 'drawn') {
    if (giftDay < indiaDay(existing.drawnAt ?? now)) throw new SantaError(400, 'The gift day cannot be before names were drawn');
    await santaEvents().updateOne({ id: existing.id }, { $set: { giftDay, updatedAt: now } });
    return adminOverview(org, now);
  }
  if (closesAt.getTime() <= now.getTime()) throw new SantaError(400, 'The wishlist must close at a later time than now');
  if (giftDay < indiaDay(closesAt)) throw new SantaError(400, 'The gift day must be on or after the day the wishlist closes');
  if (existing) {
    await santaEvents().updateOne(
      { id: existing.id },
      { $set: { budget, closesAt, giftDay, status: 'open', updatedAt: now }, $unset: { drawStartedAt: '' } },
    );
    // A lower budget drops the hearts it no longer allows.
    if (budget < existing.budget) {
      const allowed = new Set(giftsForBudget(budget).map((gift) => gift.id));
      const gone = SANTA_GIFTS.filter((gift) => !allowed.has(gift.id)).map((gift) => gift.id);
      if (gone.length) await santaMembers().updateMany({ eventId: existing.id }, { $pull: { picks: { $in: gone } } });
    }
    return adminOverview(org, now);
  }
  const id = randomUUID();
  try {
    await santaEvents().insertOne({
      id, org, active: true, budget, closesAt, giftDay, status: 'open', createdBy: byUserId, createdAt: now, updatedAt: now,
    });
    // The demo company starts each new event with its demo colleagues joined, so names can be drawn at once.
    if ((await switchesOf(org)).demo) await addDemoPeople(org, { id, budget }, DEMO_PEOPLE);
  } catch (error) {
    // Two admins pressed Start together: the unique index let one through, and that one is the event.
    if ((error as { code?: number })?.code !== 11000) throw error;
  }
  return adminOverview(org, now);
}

/** HR closes the wishlist now and draws: the same draw as the timer's. */
export async function drawNow(org: string, byUserId: string, now = new Date()) {
  await requireOn(org);
  const event = await eventFor(org, now);
  if (!event) throw new SantaError(404, 'Secret Santa has not been set up yet');
  if (event.status === 'drawn') throw new SantaError(409, 'Names are already drawn');
  const joined = await santaMembers().countDocuments({ eventId: event.id, state: 'in' });
  if (joined < MIN_TO_DRAW) throw new SantaError(409, `At least ${MIN_TO_DRAW} people must join before names can be drawn`);
  await santaEvents().updateOne({ id: event.id }, { $set: { closesAt: now, status: 'open', updatedAt: now } });
  logger.info('Secret Santa: HR drew names early', { org, eventId: event.id, byUserId });
  await eventFor(org, new Date(now.getTime() + 1));
  return adminOverview(org, now);
}

/** Ends the event: it leaves the app and the card goes back to "Set up". Its rows are kept. */
export async function endEvent(org: string, byUserId: string, now = new Date()) {
  await requireOn(org);
  const ended = await santaEvents().updateOne(
    { org, active: true },
    { $set: { endedAt: now, endedBy: byUserId, updatedAt: now }, $unset: { active: '' } },
  );
  if (ended.matchedCount === 0) throw new SantaError(404, 'There is no Secret Santa to end');
  logger.info('Secret Santa: ended by HR', { org, byUserId });
  return adminOverview(org, now);
}

/**
 * Reset demo (features.secretSantaDemo only): the event open again with names not drawn and the
 * wishlist closing in two days; the demo participants stay joined with their wishlists; everyone
 * else is back to not answered, their wishlist gone. Sends nothing to anyone.
 */
export async function resetDemo(org: string, byUserId: string, now = new Date()) {
  await requireOn(org);
  if (!(await switchesOf(org)).demo) throw new SantaError(403, 'Reset is only for the demo company');
  const event = await currentEvent(org);
  if (!event) throw new SantaError(404, 'Set up Secret Santa before resetting it');
  const closesAt = new Date(now.getTime() + DEMO_WINDOW_MS);
  const giftDay = event.giftDay >= indiaDay(closesAt) ? event.giftDay : indiaDay(new Date(closesAt.getTime() + 86_400_000));
  const [cleared] = await Promise.all([
    santaMembers().deleteMany({ eventId: event.id, demo: { $ne: true } }),
    santaMembers().updateMany({ eventId: event.id, demo: true }, { $set: { state: 'in', updatedAt: now }, $unset: { giftTo: '', openedAt: '' } }),
  ]);
  await santaEvents().updateOne(
    { id: event.id },
    { $set: { status: 'open', closesAt, giftDay, updatedAt: now }, $unset: { drawnAt: '', drawStartedAt: '', invitedAt: '', lateUntil: '', lateDrawStartedAt: '', lateDrawnAt: '' } },
  );
  logger.info('Secret Santa: demo reset', { org, eventId: event.id, byUserId, cleared: cleared.deletedCount });
  return adminOverview(org, now);
}

/** Someone at the company, by userId, for HR's actions on one person. */
async function personAt(org: string, userId: unknown): Promise<Person> {
  if (typeof userId !== 'string' || !userId) throw new SantaError(400, 'Pick a person');
  const person = await users().findOne<Person>({ userId, org, ...STAFF_FILTER }, { projection: PERSON_FIELDS });
  if (!person) throw new SantaError(404, 'This person is not at your company');
  return person;
}

/**
 * Takes someone out of Secret Santa: not drawn, not invited, nothing of it in their app. Their
 * login stays. Before names are drawn only: after, they hold a place in the ring. Whatever they
 * had hearted is kept, in case they are added back.
 */
export async function removePerson(org: string, byUserId: string, userId: unknown, now = new Date()) {
  await requireOn(org);
  const person = await personAt(org, userId);
  const event = await eventFor(org, now);
  if (event?.status === 'drawn') throw new SantaError(409, 'Names are already drawn, so nobody can be removed now');
  await users().updateOne({ userId: person.userId, org }, { $set: { secretSantaRemoved: true, updatedAt: now } });
  if (event) {
    await santaMembers().updateOne({ eventId: event.id, userId: person.userId, state: 'in' }, { $set: { state: 'out', updatedAt: now }, $unset: { joinedAt: '' } });
  }
  logger.info('Secret Santa: HR removed a person', { org, userId: person.userId, byUserId });
  return adminOverview(org, now);
}

/** Puts someone HR removed back: they are "Not answered" again and can join while the wishlist is open. */
export async function addBackPerson(org: string, byUserId: string, userId: unknown, now = new Date()) {
  await requireOn(org);
  const person = await personAt(org, userId);
  await users().updateOne({ userId: person.userId, org }, { $unset: { secretSantaRemoved: '' }, $set: { updatedAt: now } });
  logger.info('Secret Santa: HR added a person back', { org, userId: person.userId, byUserId });
  return adminOverview(org, now);
}

/** Sets someone's Secret Santa group (an office, a department); empty takes it away. Before names are drawn. */
export async function setPersonGroup(org: string, byUserId: string, userId: unknown, raw: unknown, now = new Date()) {
  await requireOn(org);
  const person = await personAt(org, userId);
  const event = await eventFor(org, now);
  if (event?.status === 'drawn') throw new SantaError(409, 'Names are already drawn, so groups cannot change now');
  const group = cleanGroup(raw);
  await users().updateOne(
    { userId: person.userId, org },
    group ? { $set: { secretSantaGroup: group, updatedAt: now } } : { $unset: { secretSantaGroup: '' }, $set: { updatedAt: now } },
  );
  logger.info('Secret Santa: HR set a group', { org, userId: person.userId, byUserId, group });
  return adminOverview(org, now);
}

/** How long the wishlist stays open after a demo reset. */
const DEMO_WINDOW_MS = 2 * 86_400_000;

/** Who gifts whom, for HR to sort out a problem. Asked for on purpose, and logged. */
export async function matchesFor(org: string, byUserId: string, now = new Date()) {
  await requireOn(org);
  const event = await eventFor(org, now);
  if (!event || event.status !== 'drawn') throw new SantaError(409, 'Names are not drawn yet');
  const [members, people] = await Promise.all([
    santaMembers().find({ eventId: event.id, giftTo: { $exists: true } }, { projection: { _id: 0, userId: 1, giftTo: 1 } }).toArray(),
    users().find({ org }, { projection: { _id: 0, userId: 1, name: 1 } }).toArray(),
  ]);
  const nameOf = new Map(people.map((person) => [person.userId, person.name]));
  logger.info('Secret Santa: HR opened the matches', { org, eventId: event.id, byUserId });
  return {
    matches: members
      .map((member) => ({ giver: nameOf.get(member.userId) ?? 'Someone who left', receiver: nameOf.get(member.giftTo!) ?? 'Someone who left' }))
      .sort((a, b) => a.giver.localeCompare(b.giver)),
  };
}

// ---------------------------------------------------------------- people from a sheet

export interface UploadRow {
  name?: unknown;
  email?: unknown;
  phone?: unknown;
  /** Optional: their group (an office, a department). Names are drawn within each group. */
  group?: unknown;
}

export type UploadOutcome = 'added' | 'already' | 'elsewhere' | 'invalid' | 'duplicate' | 'limit' | 'failed';

/**
 * Adds people from HR's sheet (name, work email, optional phone) as accounts
 * at the company, so they can sign in to the app. Only where the company has
 * `features.secretSantaPeople`: a company already on Sowaka adds its people
 * the usual way. Each row is answered on its own; one bad row stops nothing.
 * Everyone added is emailed how to get the app and join (`welcomeEmail`),
 * behind the answer: a sheet of hundreds must not keep HR waiting on the mail server.
 */
export async function addPeople(org: string, adminUserId: string, rows: unknown) {
  const { people: allowed } = await switchesOf(org);
  if (!allowed) throw new SantaError(403, 'People are added from the People page for your company');
  if (!Array.isArray(rows) || rows.length === 0) throw new SantaError(400, 'The sheet has no rows');
  if (rows.length > MAX_UPLOAD_ROWS) throw new SantaError(400, `A sheet can hold up to ${MAX_UPLOAD_ROWS} people`);
  const { createEmployeeForAdmin } = await import('./admin.service');
  // After the draw a sheet still adds people, but no longer moves anyone between groups.
  const drawn = (await currentEvent(org))?.status === 'drawn';
  const seen = new Set<string>();
  const results: { row: number; name: string; email: string; outcome: UploadOutcome; message?: string }[] = [];
  const added: { userId: string; name: string; email: string }[] = [];
  for (const [index, raw] of (rows as UploadRow[]).entries()) {
    const name = typeof raw?.name === 'string' ? raw.name.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    const email = typeof raw?.email === 'string' ? raw.email.trim().toLowerCase() : '';
    const phone = typeof raw?.phone === 'string' || typeof raw?.phone === 'number' ? String(raw.phone).trim().slice(0, 20) : '';
    const group = cleanGroup(raw?.group);
    const line = { row: index + 1, name, email };
    if (!name || !/^\S+@\S+\.\S+$/.test(email)) {
      results.push({ ...line, outcome: 'invalid', message: !name ? 'No name' : 'Not an email address' });
      continue;
    }
    if (seen.has(email)) {
      results.push({ ...line, outcome: 'duplicate', message: 'Twice in the sheet' });
      continue;
    }
    seen.add(email);
    const existing = await users().findOne({ email }, { projection: { _id: 0, org: 1, userId: 1, secretSantaRemoved: 1, secretSantaGroup: 1 } });
    if (existing) {
      if (existing.org === org) {
        // In the sheet again: a group given is set (that is how groups are added after the first upload),
        // and someone HR removed earlier is back in Secret Santa.
        const back = !!existing.secretSantaRemoved;
        const regroup = !!group && group !== existing.secretSantaGroup && !drawn;
        if (back || regroup) {
          await users().updateOne(
            { userId: existing.userId, org },
            { ...(back ? { $unset: { secretSantaRemoved: '' } } : {}), ...(regroup ? { $set: { secretSantaGroup: group } } : {}) },
          );
        }
        results.push({ ...line, outcome: 'already', ...(back ? { message: 'Added back' } : regroup ? { message: 'Group set' } : {}) });
        continue;
      }
      results.push(existing.org === org ? { ...line, outcome: 'already' } : { ...line, outcome: 'elsewhere', message: 'This email is in use at another company' });
      continue;
    }
    try {
      const person = await createEmployeeForAdmin(adminUserId, { name, email, ...(phone ? { mobile: phone } : {}) }, { noOnboarding: true });
      if (group) await users().updateOne({ userId: person.userId, org }, { $set: { secretSantaGroup: group } });
      added.push({ userId: person.userId, name, email });
      results.push({ ...line, outcome: 'added' });
    } catch (error) {
      const status = (error as { statusCode?: number })?.statusCode;
      const message = error instanceof Error ? error.message : 'Could not be added';
      if (status === 409 && /accounts/.test(message)) {
        results.push({ ...line, outcome: 'limit', message });
        // The plan's limit is reached: every later row would get the same answer.
        for (const [later, rest] of (rows as UploadRow[]).slice(index + 1).entries()) {
          results.push({
            row: index + later + 2,
            name: typeof rest?.name === 'string' ? rest.name.trim() : '',
            email: typeof rest?.email === 'string' ? rest.email.trim().toLowerCase() : '',
            outcome: 'limit',
            message,
          });
        }
        break;
      }
      if (!status || status >= 500) logger.error('Secret Santa: a person could not be added', { org }, error);
      results.push({ ...line, outcome: 'failed', message: status && status < 500 ? message : 'Could not be added' });
    }
  }
  // Whether the mails will really go: the company must be allowed email on this server.
  const emailing = added.length > 0 && (await orgEmailAllowedNow(org));
  if (added.length > 0) void emailNewPeople(org, added).catch((error) => logger.error('Secret Santa: the welcome mails stopped', { org }, error));
  return { added: added.length, emailing, results };
}

/**
 * The welcome mail to each person just added, one after another. Where the
 * event is open, each mail handed to the mail server is noted on it like an
 * invite, so HR's list shows who was emailed.
 */
async function emailNewPeople(org: string, people: { userId: string; name: string; email: string }[], now = new Date()): Promise<void> {
  const [{ name: company }, event] = await Promise.all([switchesOf(org), currentEvent(org)]);
  const open = event && isOpen(event, now) ? event : null;
  let sent = 0;
  const stamp: Record<string, Date> = {};
  for (const person of people) {
    const mail = welcomeEmail(company, person, open);
    if (await sendLifecycleEmail(org, person.email, mail.subject, mail.html)) {
      sent += 1;
      stamp[`invitedAt.${person.userId}`] = now;
    }
  }
  if (open && sent > 0) await santaEvents().updateOne({ id: open.id }, { $set: stamp });
  logger.info('Secret Santa: welcome mails', { org, added: people.length, sent });
}

// ---------------------------------------------------------------- the invite email

const DAY_FORMAT = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const TIME_FORMAT = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
const dayText = (at: Date) => DAY_FORMAT.format(at);
const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;

/** The invite as it is sent. Shown to HR before they send it. */
export function inviteEmail(company: string, person: { name: string; email: string }, event: Pick<SantaEvent, 'budget' | 'closesAt' | 'giftDay'>) {
  const closes = `${dayText(event.closesAt)}, ${TIME_FORMAT.format(event.closesAt).toUpperCase()}`;
  const giftDay = dayText(new Date(`${event.giftDay}T06:30:00.000Z`));
  return {
    subject: `You're invited to ${company ? `${company}'s ` : ''}Secret Santa`,
    body: [
      `Hi ${firstName(person.name)},`,
      `${company || 'Your company'} is playing Secret Santa this year, and you're invited. Gifts are up to ${rupees(event.budget)}, and gift day is ${giftDay}.`,
      `To join, open the Sowaka app and tap Secret Santa at the top of the Games tab. Heart the gifts you'd love before ${closes}. After that, you'll get the name of the colleague you're gifting.`,
      `Sign in with this email address: ${person.email}\nWe'll email you a sign-in code each time. There's no password to remember.`,
      `Get the app, or open it if you have it:\nhttps://go.getsowaka.com/open`,
    ].join('\n\n'),
  };
}

/**
 * The mail a person gets the moment HR adds them from a sheet: what is happening, how to get the
 * app and sign in, and where Secret Santa is. With the event set up it carries the budget and
 * dates; before that, it leaves them out. In the product's own mail layout, as HTML.
 */
export function welcomeEmail(company: string, person: { name: string; email: string }, event: Pick<SantaEvent, 'budget' | 'closesAt' | 'giftDay'> | null) {
  const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const para = (html: string) => `<p style="margin:0 0 14px">${html}</p>`;
  const name = company || 'Your company';
  const dates = event
    ? para(`Gifts are up to <b>${rupees(event.budget)}</b>. The wishlist closes on <b>${dayText(event.closesAt)} at ${TIME_FORMAT.format(event.closesAt).toUpperCase()}</b>, and gift day is <b>${dayText(new Date(`${event.giftDay}T06:30:00.000Z`))}</b>.`)
    : '';
  return {
    subject: `You're invited to ${company ? `${company}'s ` : ''}Secret Santa`,
    html: lifecycleLayout(
      name,
      para(`Hi ${esc(firstName(person.name))},`)
        + para(`${esc(name)} is playing Secret Santa this year, and you're invited. It runs on the Sowaka app: you add a wishlist, get the name of the colleague you'll gift, and see what they'd love.`)
        + dates
        + para(
          '<b>To join:</b><br />'
            + '1. Get the Sowaka app with the button below.<br />'
            + `2. Sign in with your work email: <b>${esc(person.email)}</b>. We'll email you a sign-in code each time; there's no password to remember.<br />`
            + '3. Open the Games tab and tap Secret Santa at the top.',
        )
        + para('The Games tab also has games to play with your colleagues while you wait for gift day.'),
      { label: 'Get the Sowaka app', url: 'https://go.getsowaka.com/open' },
    ),
  };
}

/**
 * Emails the invite to everyone who has not answered it yet (or to the people
 * named). One at a time: a few hundred mails through one SMTP login. Returns
 * how many were handed to the mail server.
 */
export async function sendInvites(org: string, byUserId: string, onlyUserIds: unknown, now = new Date()) {
  await requireOn(org);
  const event = await eventFor(org, now);
  if (!event) throw new SantaError(404, 'Set up Secret Santa before inviting people');
  if (!isOpen(event, now)) throw new SantaError(409, 'The wishlist has closed, so nobody new can join');
  const only = Array.isArray(onlyUserIds) ? new Set(onlyUserIds.filter((id): id is string => typeof id === 'string')) : null;
  const [{ name: company }, people, members] = await Promise.all([
    switchesOf(org),
    peopleOf(org),
    santaMembers().find({ eventId: event.id }, { projection: { _id: 0, userId: 1 } }).toArray(),
  ]);
  const answered = new Set(members.map((member) => member.userId));
  const to = people.filter((person) => (only ? only.has(person.userId) : !answered.has(person.userId)) && person.email);
  let sent = 0;
  const stamp: Record<string, Date> = {};
  for (const person of to) {
    const mail = inviteEmail(company, person, event);
    if (await sendPlainEmail(person.email, mail.subject, mail.body)) {
      sent += 1;
      stamp[`invitedAt.${person.userId}`] = now;
    }
  }
  if (sent > 0) await santaEvents().updateOne({ id: event.id }, { $set: stamp });
  logger.info('Secret Santa: invites sent', { org, eventId: event.id, byUserId, asked: to.length, sent });
  return { asked: to.length, sent };
}

/** What Send invites would send and to how many, for the dialog. */
export async function invitePreview(org: string, now = new Date()) {
  await requireOn(org);
  const event = await eventFor(org, now);
  if (!event) throw new SantaError(404, 'Set up Secret Santa before inviting people');
  const [{ name: company }, people, members] = await Promise.all([
    switchesOf(org),
    peopleOf(org),
    santaMembers().find({ eventId: event.id }, { projection: { _id: 0, userId: 1 } }).toArray(),
  ]);
  const answered = new Set(members.map((member) => member.userId));
  const to = people.filter((person) => !answered.has(person.userId) && person.email);
  const sample = to[0] ?? { name: 'Asha Rao', email: 'asha@example.com' };
  return { count: to.length, ...inviteEmail(company, sample, event) };
}
