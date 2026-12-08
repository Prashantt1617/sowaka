/**
 * Employee IDs for someone new (8 Dec, HR): Add employee opens with the ID after the company's highest
 * one (CS100 → CS101, 0042 → 0043), which HR can change, and no ID is ever given twice.
 *
 * One ID belongs to one person across every company: attendance is keyed by it and the unique index on
 * `users.employeeId` is not per company. So an ID is taken when anyone in any company has exactly it,
 * when anyone in this company has it in other capitals (cs101 and CS101 are one ID), or when a joiner
 * of this company who is still to join has been given it.
 */
import { journeys, users } from '../config/db';

/** Journeys that no longer hold an employee ID (the offer ended before joining). */
export const ENDED_JOURNEYS = ['declined', 'expired', 'not_joining'];

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Letters or anything else, then the running number at the end: "CS" + "100", "" + "0042". */
const SHAPE = /^(.*?)(\d{1,15})$/;

const liveJoiners = (org: string) => ({ org, kind: 'onboarding', status: { $nin: ENDED_JOURNEYS } });

/**
 * Whether `employeeId` is taken. `except` leaves out the person being edited, and the joiner whose own
 * account is being made with the ID their journey already holds.
 */
export async function employeeIdTaken(
  org: string | undefined, employeeId: string, except: { userId?: string; journeyId?: string } = {},
): Promise<boolean> {
  const notThem = except.userId ? { userId: { $ne: except.userId } } : {};
  if (await users().findOne({ employeeId, ...notThem }, { projection: { _id: 1 } })) return true;
  if (!org) return false;
  const anyCapitals = { $regex: `^${escapeRegex(employeeId)}$`, $options: 'i' };
  if (await users().findOne({ org, employeeId: anyCapitals, ...notThem }, { projection: { _id: 1 } })) return true;
  const joiner = await journeys().findOne(
    { ...liveJoiners(org), employeeId: anyCapitals, ...(except.journeyId ? { id: { $ne: except.journeyId } } : {}) } as never,
    { projection: { _id: 1 } },
  );
  return Boolean(joiner);
}

/** A unique-index refusal on the employee ID: two people saved the same ID in the same moment. */
export const isEmployeeIdClash = (error: unknown) => {
  const e = error as { code?: number; keyPattern?: Record<string, unknown>; message?: string } | null;
  return e?.code === 11000 && (e.keyPattern ? 'employeeId' in e.keyPattern : String(e.message).includes('employeeId'));
};

type Parsed = { prefix: string; digits: string; n: number };
const parse = (id: string): Parsed | null => {
  const m = SHAPE.exec(id.trim());
  return m ? { prefix: m[1], digits: m[2], n: Number(m[2]) } : null;
};
const write = (prefix: string, n: number, width: number) => `${prefix}${String(n).padStart(width, '0')}`;

/**
 * The series a company's IDs run in and its highest one: the prefix most of the IDs share (a few odd ones,
 * like a support login brought in from another company, do not move it), with the highest number in it.
 * Null when no ID ends in a number.
 */
export function highestInSeries(ids: string[]): { prefix: string; n: number; width: number } | null {
  const series = new Map<string, { count: number; top: Parsed }>();
  for (const id of ids) {
    const p = parse(id);
    if (!p) continue;
    const key = p.prefix.toLowerCase();
    const s = series.get(key);
    if (!s) series.set(key, { count: 1, top: p });
    else { s.count += 1; if (p.n > s.top.n) s.top = p; }
  }
  let best: { count: number; top: Parsed } | null = null;
  for (const s of series.values()) {
    if (!best || s.count > best.count || (s.count === best.count && s.top.n > best.top.n)) best = s;
  }
  // The highest one's own width: 0042 → 0043, CS99 → CS100, CS378 → CS379.
  return best ? { prefix: best.top.prefix, n: best.top.n, width: best.top.digits.length } : null;
}

/**
 * The ID a new person in `org` would get: one more than the highest in the company's series, moved on past
 * any ID that is taken (another company's too). Null when the company has no numbered IDs to follow.
 */
export async function nextEmployeeId(org: string | undefined): Promise<string | null> {
  if (!org) return null;
  const [people, joiners] = await Promise.all([
    users().find({ org, employeeId: { $type: 'string' } }, { projection: { _id: 0, employeeId: 1 } }).toArray(),
    journeys().find({ ...liveJoiners(org), employeeId: { $type: 'string' } } as never, { projection: { _id: 0, employeeId: 1 } }).toArray(),
  ]);
  const own = [...people, ...joiners].map((r) => String(r.employeeId ?? '').trim()).filter(Boolean);
  const top = highestInSeries(own);
  if (!top) return null;
  // Everyone anywhere whose ID is in the same series: the unique index refuses those as well.
  const elsewhere = await users()
    .find({ employeeId: { $regex: `^${escapeRegex(top.prefix)}[0-9]+$` } }, { projection: { _id: 0, employeeId: 1 } })
    .toArray();
  // By number, whatever the width or capitals: CS7, cs7 and CS007 would read as one ID to HR.
  const series = top.prefix.toLowerCase();
  const takenNumbers = new Set<number>();
  for (const id of [...own, ...elsewhere.map((u) => u.employeeId ?? '')]) {
    const p = parse(id);
    if (p && p.prefix.toLowerCase() === series) takenNumbers.add(p.n);
  }
  let n = top.n + 1;
  while (takenNumbers.has(n)) n += 1;
  return write(top.prefix, n, top.width);
}
