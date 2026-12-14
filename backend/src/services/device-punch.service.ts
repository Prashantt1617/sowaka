/**
 * Punches sent by a company's own computer from its attendance machine's
 * database (eSSL eTimeTrackLite and the like), with a key that can do nothing
 * else. The sender is a small script on that computer (deploy/essl-sync); it
 * needs no database login of ours and can only add punches for its company.
 *
 * A machine swipe has no reliable direction (most are set to alternate in and
 * out, and people miss swipes), so a day is its first swipe and its last: the
 * first is the arrival, the last the exit once it is more than a couple of
 * minutes after the first. A day is the app's day (the UTC date of the swipe),
 * so an exit after midnight belongs to the shift that began the evening before. The day's one record is shared with the app's punch
 * (attendance.service reads a day by employee ID and date), so a swipe earlier
 * than an app punch-in moves the arrival earlier and a later one moves the exit
 * later; nothing else on the record is touched. Sending the same punches again
 * changes nothing.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { AnyBulkWriteOperation } from 'mongodb';
import { attendanceDeviceKeys, attendanceRecords, users } from '../config/db';
import type { AttendanceDeviceKey, AttendanceRecord } from '../models/attendance.model';
import { logger } from '../utils/logger';

export class DevicePunchError extends Error {
  constructor(public readonly statusCode: number, message: string) {
    super(message);
  }
}

export const MAX_PUNCHES_PER_CALL = 1000;
/** Two swipes closer than this are one arrival: a finger read twice at the door. */
const SAME_SWIPE_MS = 2 * 60_000;
const KEY_SHAPE = /^swk_dev_[A-Za-z0-9_-]{43}$/;
const KEY_HASH_SHAPE = /^[0-9a-f]{64}$/;
const TIMEZONE_SHAPE = /^[+-](?:0\d|1\d|2[0-3]):[0-5]\d$/;
/** The machine's wall clock, to the second; a fraction of a second is dropped. */
const AT_SHAPE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.\d+)?$/;

export const hashDeviceKey = (key: string): string => createHash('sha256').update(key).digest('hex');
export const newDeviceKey = (): string => `swk_dev_${randomBytes(32).toString('base64url')}`;

/**
 * Register a key for a company. Pass `keyHash` to register a key made
 * elsewhere (only its hash travels); otherwise a new key is made and returned,
 * the only time it can be read.
 */
export async function addDeviceKey(input: { org: string; label: string; timezone: string; keyHash?: string }): Promise<{ key?: string; keyHash: string }> {
  const org = input.org.trim();
  const label = input.label.trim();
  if (!org || !label) throw new DevicePunchError(400, 'A company and a label are required');
  if (!TIMEZONE_SHAPE.test(input.timezone)) throw new DevicePunchError(400, 'Timezone must look like +05:30');
  if (input.keyHash !== undefined && !KEY_HASH_SHAPE.test(input.keyHash)) throw new DevicePunchError(400, 'Key hash must be 64 hex characters');
  const key = input.keyHash ? undefined : newDeviceKey();
  const keyHash = input.keyHash ?? hashDeviceKey(key!);
  await attendanceDeviceKeys().insertOne({ org, keyHash, label, timezone: input.timezone, createdAt: new Date() });
  return { key, keyHash };
}

async function keyFor(raw: string): Promise<AttendanceDeviceKey> {
  const key = raw.trim().replace(/^Bearer\s+/i, '');
  if (!KEY_SHAPE.test(key)) throw new DevicePunchError(401, 'Device key missing or not valid');
  const found = await attendanceDeviceKeys().findOne({ keyHash: hashDeviceKey(key) });
  if (!found || found.revokedAt) throw new DevicePunchError(401, 'Device key missing or not valid');
  return found;
}

export interface DevicePunchResult {
  /** Punches in the call. */
  received: number;
  /** Those that belonged to someone of the company and carried a readable time. */
  matched: number;
  /** Person-days those punches fell on, and how many of them changed. */
  days: number;
  changed: number;
  /** Punches left out: no ID, or a time that cannot be read or is in the future. */
  skipped: number;
  /** Machine IDs that are nobody's employee ID here (first 50). */
  unknownIds: string[];
}

export async function ingestDevicePunches(rawKey: string, body: unknown): Promise<DevicePunchResult> {
  const key = await keyFor(rawKey);
  const list = (body as { punches?: unknown } | null)?.punches;
  if (!Array.isArray(list)) throw new DevicePunchError(400, 'Send { punches: [{ id, at }] }');
  if (list.length > MAX_PUNCHES_PER_CALL) throw new DevicePunchError(400, `At most ${MAX_PUNCHES_PER_CALL} punches in one call`);

  const now = new Date();
  const latest = now.getTime() + 24 * 3_600_000;
  let skipped = 0;
  let newest = 0;
  const days = new Map<string, { employeeId: string; workDate: string; times: number[] }>();
  for (const item of list as { id?: unknown; at?: unknown }[]) {
    const employeeId = typeof item?.id === 'string' || typeof item?.id === 'number' ? String(item.id).trim() : '';
    const at = AT_SHAPE.exec(typeof item?.at === 'string' ? item.at.trim() : '');
    const time = at ? Date.parse(`${at[1]}T${at[2]}${key.timezone}`) : NaN;
    if (!employeeId || employeeId.length > 40 || !at || Number.isNaN(time) || time > latest || at[1] < '2000-01-01') { skipped += 1; continue; }
    // The day a swipe belongs to is the one the app's punch would put it on (attendance.service
    // recordPunch: the UTC date), since both share the day's record. In India that day runs 05:30
    // to 05:30, so a night shift's exit after midnight stays on the day the shift began.
    const workDate = new Date(time).toISOString().slice(0, 10);
    const dayKey = `${employeeId}|${workDate}`;
    const day = days.get(dayKey) ?? { employeeId, workDate, times: [] };
    day.times.push(time);
    days.set(dayKey, day);
    if (time > newest) newest = time;
  }

  // Only this company's people: the same employee ID in another company is somebody else.
  const ids = [...new Set([...days.values()].map((d) => d.employeeId))];
  const people = ids.length
    ? await users().find({ org: key.org, employeeId: { $in: ids } }, { projection: { _id: 0, userId: 1, employeeId: 1 } }).toArray()
    : [];
  const userOf = new Map(people.map((p) => [p.employeeId as string, p.userId]));
  const unknownIds = ids.filter((id) => !userOf.has(id));
  const mine = [...days.values()].filter((d) => userOf.has(d.employeeId));

  const existing = mine.length
    ? await attendanceRecords()
      .find({ employeeId: { $in: [...new Set(mine.map((d) => d.employeeId))] }, workDate: { $in: [...new Set(mine.map((d) => d.workDate))] } },
        { projection: { _id: 1, employeeId: 1, userId: 1, workDate: 1, punchIn: 1, punchOut: 1 } })
      .toArray()
    : [];
  const recordOf = new Map<string, (typeof existing)[number]>();
  for (const record of existing) {
    const dayKey = `${record.employeeId}|${record.workDate}`;
    // A record of the same employee ID under another account is not this person's day.
    if (record.userId && record.userId !== userOf.get(record.employeeId)) continue;
    if (!recordOf.has(dayKey)) recordOf.set(dayKey, record);
  }

  let matched = 0;
  const writes: AnyBulkWriteOperation<AttendanceRecord>[] = [];
  for (const day of mine) {
    matched += day.times.length;
    const userId = userOf.get(day.employeeId)!;
    const record = recordOf.get(`${day.employeeId}|${day.workDate}`);
    const stamps = [...day.times, ...(record?.punchIn ? [record.punchIn.getTime()] : []), ...(record?.punchOut ? [record.punchOut.getTime()] : [])];
    const first = Math.min(...stamps);
    const last = Math.max(...stamps);
    const exit = last - first >= SAME_SWIPE_MS ? last : undefined;
    if (record && record.punchIn?.getTime() === first && (exit === undefined || record.punchOut?.getTime() === exit)) continue;
    const set = { userId, punchIn: new Date(first), ...(exit === undefined ? {} : { punchOut: new Date(exit) }), updatedAt: now };
    writes.push(record
      ? { updateOne: { filter: { _id: record._id }, update: { $set: set } } }
      : {
        updateOne: {
          filter: { employeeId: day.employeeId, workDate: day.workDate },
          update: { $set: set, $setOnInsert: { source: 'sql_import', sourceKey: `device|${key.org}|${day.employeeId}|${day.workDate}`, importedAt: now } },
          upsert: true,
        },
      });
  }
  if (writes.length) await attendanceRecords().bulkWrite(writes, { ordered: false });

  await attendanceDeviceKeys().updateOne(
    { keyHash: key.keyHash },
    {
      $set: { lastSeenAt: now, lastReceived: list.length, lastMatched: matched, lastUnknownIds: unknownIds.slice(0, 50) },
      ...(newest ? { $max: { lastPunchAt: new Date(newest) } } : {}),
    },
  );
  logger.info('Device punches received', { org: key.org, label: key.label, received: list.length, matched, days: mine.length, changed: writes.length, skipped, unknownIds: unknownIds.length });
  return { received: list.length, matched, days: mine.length, changed: writes.length, skipped, unknownIds: unknownIds.slice(0, 50) };
}
