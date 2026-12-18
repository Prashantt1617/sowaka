/**
 * Secret Santa's rules, with no database in them: the gifts a budget allows,
 * what a wishlist may hold, who gifts whom, and which step a person is on.
 */
import type { SantaCustomWish, SantaEvent, SantaMember } from '../models/secret-santa.model';

/** The catalog key of the page, and of the game on a company's list. */
export const SANTA_GAME_KEY = 'secret-santa';

export interface SantaGift {
  id: string;
  name: string;
  /** Rupees: what one usually costs. A budget below it leaves the gift out. */
  price: number;
}

/** The gifts people can heart, as the design lists them. The page has a picture for each id. */
export const SANTA_GIFTS: readonly SantaGift[] = [
  { id: 'food', name: 'Coffee mug', price: 349 },
  { id: 'house', name: 'Mini desk plant', price: 399 },
  { id: 'keyboard', name: 'Desk organiser', price: 599 },
  { id: 'travel', name: 'Tumbler', price: 699 },
  { id: 'heart', name: 'Self-care kit', price: 799 },
  { id: 'suitcase', name: 'Pouch', price: 449 },
  { id: 'lock', name: 'Keychain', price: 249 },
  { id: 'headphones', name: 'Wireless earbuds', price: 999 },
  { id: 'computer', name: 'Laptop stand', price: 799 },
  { id: 'dumbbell', name: 'Yoga mat', price: 699 },
  { id: 'palette', name: 'Journal and art kit', price: 599 },
  { id: 'gamepad', name: 'Card or board game', price: 899 },
  { id: 'voucher', name: 'Gift card', price: 500 },
];

export const MIN_BUDGET = 100;
export const MAX_BUDGET = 100_000;
/** Fewer people than this at closing time and no names are drawn. */
export const MIN_TO_DRAW = 3;
export const MAX_CUSTOM_WISHES = 10;
export const MAX_WISH_NAME = 60;
export const MAX_NOTE = 120;

/** The gifts that fit a budget, in the list's order. */
export const giftsForBudget = (budget: number): SantaGift[] => SANTA_GIFTS.filter((gift) => gift.price <= budget);

/** A budget as HR typed it: whole rupees within the limits, else null. */
export function parseBudget(raw: unknown): number | null {
  const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw.replace(/[₹,\s]/g, '')) : raw;
  return typeof n === 'number' && Number.isInteger(n) && n >= MIN_BUDGET && n <= MAX_BUDGET ? n : null;
}

// ---------------------------------------------------------------- India days

const IST_MS = 5.5 * 60 * 60 * 1000;

/** The India day (YYYY-MM-DD) a moment falls on. */
export const indiaDay = (at: Date): string => new Date(at.getTime() + IST_MS).toISOString().slice(0, 10);

/** A day as typed (YYYY-MM-DD) when it is a real one, else null. */
export function parseDay(raw: unknown): string | null {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const at = new Date(`${raw}T00:00:00.000Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === raw ? raw : null;
}

/** Whole days from one India day to another (negative when `to` is earlier). */
export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000);

// ---------------------------------------------------------------- a wishlist

export interface Wishlist {
  picks: string[];
  customs: SantaCustomWish[];
  note: string;
}

const CUSTOM_ID = /^c[0-9a-z]{1,24}$/;

/**
 * A wishlist as the page sent it, made safe to keep: only gifts the budget
 * allows and the person's own ideas, each once, an idea kept only while it is
 * hearted, names and the note cut to their limits. Never refuses: a stale
 * page sending a gift the budget no longer allows just loses that heart.
 */
export function cleanWishlist(raw: unknown, budget: number): Wishlist {
  const body = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const allowed = new Set(giftsForBudget(budget).map((gift) => gift.id));
  const customs: SantaCustomWish[] = [];
  const seenCustom = new Set<string>();
  for (const item of Array.isArray(body.customs) ? body.customs : []) {
    const id = typeof item?.id === 'string' ? item.id : '';
    const name = typeof item?.name === 'string' ? item.name.replace(/\s+/g, ' ').trim().slice(0, MAX_WISH_NAME) : '';
    if (!CUSTOM_ID.test(id) || !name || seenCustom.has(id) || customs.length >= MAX_CUSTOM_WISHES) continue;
    seenCustom.add(id);
    customs.push({ id, name });
  }
  const picks: string[] = [];
  for (const id of Array.isArray(body.picks) ? body.picks : []) {
    if (typeof id !== 'string' || picks.includes(id)) continue;
    if (allowed.has(id) || seenCustom.has(id)) picks.push(id);
  }
  const note = typeof body.note === 'string' ? body.note.replace(/\r/g, '').trim().slice(0, MAX_NOTE) : '';
  return { picks, customs: customs.filter((custom) => picks.includes(custom.id)), note };
}

/** A wishlist as names, for whoever gifts them: the gift list's own names and their ideas, in the order hearted. */
export function wishNames(member: Pick<SantaMember, 'picks' | 'customs'>): { id: string; name: string; custom: boolean }[] {
  const out: { id: string; name: string; custom: boolean }[] = [];
  for (const id of member.picks) {
    const gift = SANTA_GIFTS.find((g) => g.id === id);
    if (gift) {
      out.push({ id, name: gift.name, custom: false });
      continue;
    }
    const own = member.customs.find((c) => c.id === id);
    if (own) out.push({ id, name: own.name, custom: true });
  }
  return out;
}

// ---------------------------------------------------------------- the draw

export interface DrawPerson {
  userId: string;
  /** People in one team are kept apart where the numbers allow. */
  team?: string;
}

/**
 * Who gifts whom: everyone in one ring, each giving to the next, so nobody
 * draws themselves and (with three or more) no two people draw each other.
 * The ring is laid out team by team, the largest first, on every other seat,
 * so two people of one team sit together only when a team is more than half
 * of everyone. Who sits where within that is the shuffle's.
 * Returns giver -> receiver; empty for fewer than two people.
 */
export function drawNames(people: DrawPerson[], random: () => number = Math.random): Map<string, string> {
  const unique = [...new Map(people.map((p) => [p.userId, p])).values()];
  if (unique.length < 2) return new Map();
  const shuffled = <T>(list: T[]): T[] => {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  // Someone with no team is a team of one.
  const teams = new Map<string, DrawPerson[]>();
  for (const person of shuffled(unique)) {
    const key = person.team ? `team:${person.team}` : `solo:${person.userId}`;
    teams.set(key, [...(teams.get(key) ?? []), person]);
  }
  // Largest team first; teams of one size in the shuffle's order (the sort is stable).
  const queue = shuffled([...teams.values()]).sort((a, b) => b.length - a.length).flat();
  const n = queue.length;
  const seats = [...Array.from({ length: Math.ceil(n / 2) }, (_, i) => i * 2), ...Array.from({ length: Math.floor(n / 2) }, (_, i) => i * 2 + 1)];
  const ring: DrawPerson[] = new Array(n);
  queue.forEach((person, i) => {
    ring[seats[i]] = person;
  });
  // Either way round the ring, so the layout says nothing about who gives to whom.
  const order = random() < 0.5 ? ring : [...ring].reverse();
  return new Map(order.map((person, i) => [person.userId, order[(i + 1) % n].userId]));
}

// ---------------------------------------------------------------- groups (an office, a department)

/** A group's name as typed, tidied: one space between words, at most 60 characters. Empty is no group. */
export const cleanGroup = (raw: unknown): string =>
  typeof raw === 'string' || typeof raw === 'number' ? String(raw).replace(/\s+/g, ' ').trim().slice(0, 60) : '';

/** One key for "Noida office" and "noida  Office". */
const groupKey = (group: string | undefined) => cleanGroup(group).toLowerCase();

export interface GroupRing<P> {
  /** The groups drawn together in this ring, by the name first seen. '' is people with no group. */
  groups: string[];
  people: P[];
}

/**
 * Splits the people who joined into the rings names are drawn in: one a
 * group, so people are drawn with their own office or department. A group with
 * fewer than MIN_TO_DRAW people cannot be a ring of its own: the small groups
 * (and anyone with no group) are drawn together, and if even that is too few,
 * with the largest group.
 * With no groups at all it is one ring, as before.
 */
export function groupRings<P extends { group?: string }>(people: P[]): GroupRing<P>[] {
  const byKey = new Map<string, GroupRing<P>>();
  for (const person of people) {
    const key = groupKey(person.group);
    const ring = byKey.get(key) ?? { groups: [cleanGroup(person.group)], people: [] };
    ring.people.push(person);
    byKey.set(key, ring);
  }
  const rings = [...byKey.values()].sort((a, b) => b.people.length - a.people.length);
  // People with no group, where others have one, are drawn with the small groups: they belong to none of the rings.
  const loose = (ring: GroupRing<P>) => ring.groups[0] === '' && rings.length > 1;
  const big = rings.filter((ring) => ring.people.length >= MIN_TO_DRAW && !loose(ring));
  const small = rings.filter((ring) => ring.people.length < MIN_TO_DRAW || loose(ring));
  if (small.length === 0) return big;
  const pooled: GroupRing<P> = { groups: small.flatMap((ring) => ring.groups), people: small.flatMap((ring) => ring.people) };
  if (pooled.people.length >= MIN_TO_DRAW || big.length === 0) return [...big, pooled];
  const [largest, ...rest] = big;
  return [{ groups: [...largest.groups, ...pooled.groups], people: [...largest.people, ...pooled.people] }, ...rest];
}

/** The draw, ring by ring: everyone gives to someone of their own group where the groups allow. */
export function drawNamesInGroups(people: (DrawPerson & { group?: string })[], random: () => number = Math.random): Map<string, string> {
  const pairs = new Map<string, string>();
  for (const ring of groupRings(people)) for (const [giver, receiver] of drawNames(ring.people, random)) pairs.set(giver, receiver);
  return pairs;
}

// ---------------------------------------------------------------- the Games tab poster

export type PosterPhase = 'join' | 'wishlist' | 'drawn' | 'giftday';

/**
 * The poster at the top of the Games tab, or null when there is none for this
 * person: it always shows their next step, and is gone the day after gift day.
 * Someone who did not join sees nothing once names are drawn.
 */
export function posterPhase(
  event: Pick<SantaEvent, 'status' | 'closesAt' | 'giftDay'>,
  member: Pick<SantaMember, 'state' | 'giftTo'> | null,
  now: Date,
): PosterPhase | null {
  const today = indiaDay(now);
  if (today > event.giftDay) return null;
  const open = (event.status === 'open' || event.status === 'drawing') && now.getTime() < event.closesAt.getTime();
  if (open) return member?.state === 'in' ? 'wishlist' : 'join';
  if (event.status !== 'drawn' || member?.state !== 'in' || !member.giftTo) return null;
  return today === event.giftDay ? 'giftday' : 'drawn';
}
