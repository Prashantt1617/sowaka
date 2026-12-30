/**
 * What a company's own server may read from Sowaka with a key (docs/integration-api.md).
 * A key reaches one company, only the APIs in its scopes, and changes nothing. No sign-in:
 * the caller is a server, so the key is the whole credential and only its hash is kept.
 *
 * The employees API gives the company's people as the dashboard's Employees page counts
 * them (no support logins, no contractors' workers), with those who have left as well.
 * It carries no pay, bank, ID-proof, phone or personal details: the fields are named one
 * by one below, so a field added to the user record later is not sent by accident.
 */
import { createHash, randomBytes } from 'node:crypto';
import { integrationKeys, users } from '../config/db';
import { INTEGRATION_SCOPES, type IntegrationEmployee, type IntegrationKey, type IntegrationScope } from '../models/integration.model';
import type { User } from '../models/user.model';
import { companyTimeZone, todayKey } from './lifecycle/dueRules';
import { logger } from '../utils/logger';

export class IntegrationError extends Error {
  constructor(public readonly statusCode: number, message: string, public readonly retryAfterSeconds?: number) {
    super(message);
  }
}

const KEY_SHAPE = /^swk_api_[A-Za-z0-9_-]{43}$/;
/** Calls one key may make in a minute: an hourly job needs one, a retry loop gone wrong is stopped. */
export const MAX_CALLS_PER_MINUTE = 30;

export const hashIntegrationKey = (key: string): string => createHash('sha256').update(key).digest('hex');
export const newIntegrationKey = (): string => `swk_api_${randomBytes(32).toString('base64url')}`;

/** Makes a key for a company. It is returned here and never again: only its hash is stored. */
export async function addIntegrationKey(input: { org: string; label: string; scopes: string[] }): Promise<{ key: string; keyHash: string }> {
  const org = input.org.trim();
  const label = input.label.trim();
  if (!org || !label) throw new IntegrationError(400, 'A company and a label are required');
  const scopes = [...new Set(input.scopes)] as IntegrationScope[];
  if (!scopes.length || scopes.some((s) => !INTEGRATION_SCOPES.includes(s))) {
    throw new IntegrationError(400, `Scopes must be from: ${INTEGRATION_SCOPES.join(', ')}`);
  }
  const key = newIntegrationKey();
  const keyHash = hashIntegrationKey(key);
  await integrationKeys().insertOne({ org, keyHash, label, scopes, createdAt: new Date() });
  return { key, keyHash };
}

const calls = new Map<string, { from: number; n: number }>();
/** Whether this key is within its calls for the minute; counts the call. Kept in memory: one process answers. */
function withinLimit(keyHash: string, now: number): number {
  const window = calls.get(keyHash);
  if (!window || now - window.from >= 60_000) { calls.set(keyHash, { from: now, n: 1 }); return 0; }
  window.n += 1;
  return window.n > MAX_CALLS_PER_MINUTE ? Math.max(1, Math.ceil((window.from + 60_000 - now) / 1000)) : 0;
}

/** The key a call carries (`Authorization: Bearer <key>` or `x-api-key`), if it is live and holds `scope`. */
export async function integrationKeyFor(raw: string, scope: IntegrationScope, now = new Date()): Promise<IntegrationKey> {
  const key = raw.trim().replace(/^Bearer\s+/i, '');
  if (!KEY_SHAPE.test(key)) throw new IntegrationError(401, 'API key missing or not valid');
  const found = await integrationKeys().findOne({ keyHash: hashIntegrationKey(key) });
  if (!found || found.revokedAt) throw new IntegrationError(401, 'API key missing or not valid');
  if (!found.scopes.includes(scope)) throw new IntegrationError(403, 'This key cannot read this API');
  const wait = withinLimit(found.keyHash, now.getTime());
  if (wait) throw new IntegrationError(429, `Too many calls: at most ${MAX_CALLS_PER_MINUTE} a minute`, wait);
  return found;
}

/** Notes the call on the key, for `integration-key list`. A failure here never fails the call. */
export async function noteIntegrationCall(key: IntegrationKey, scope: IntegrationScope, count: number): Promise<void> {
  try {
    await integrationKeys().updateOne({ keyHash: key.keyHash }, { $set: { lastSeenAt: new Date(), lastScope: scope, lastCount: count }, $inc: { calls: 1 } });
  } catch (error) {
    logger.warn(`integration key ${key.keyHash.slice(0, 12)}: call not noted (${error instanceof Error ? error.message : error})`);
  }
}

const LEFT: User['lifecycleStatus'][] = ['offboarded', 'terminated'];
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

/**
 * A stored date as the calendar day it means. Dates are kept as UTC midnight of the day (so the
 * day is read as written); one saved as the company's local midnight is read in its time zone.
 */
function dayOf(value: unknown, timeZone: string): string | null {
  if (typeof value === 'string') return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) return null;
  const iso = value.toISOString();
  return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : todayKey(value, timeZone);
}

type Row = Pick<User, 'userId' | 'employeeId' | 'name' | 'email' | 'department' | 'designation' | 'managerUserId' | 'lifecycleStatus' | 'joiningDate' | 'endDate'> & { exit?: { lastWorkingDay?: string } };

/** Everyone of the company with an employee ID, people who have left included, in employee-ID order. */
export async function integrationEmployees(org: string): Promise<IntegrationEmployee[]> {
  const rows = (await users()
    .find(
      // Not the service accounts (support logins, counsellors), nor a contractor's workers: the dashboard's Employees page leaves them out too.
      { org, hiddenFromDirectory: { $ne: true }, isCounsellor: { $ne: true }, vendor: { $in: [null, ''] } } as never,
      { projection: { _id: 0, userId: 1, employeeId: 1, name: 1, email: 1, department: 1, designation: 1, managerUserId: 1, lifecycleStatus: 1, joiningDate: 1, endDate: 1, 'exit.lastWorkingDay': 1 } },
    )
    .toArray()) as unknown as Row[];
  const timeZone = companyTimeZone(org);
  const idOf = new Map(rows.map((r) => [r.userId, text(r.employeeId)]));
  const people: IntegrationEmployee[] = [];
  for (const r of rows) {
    const employeeId = text(r.employeeId);
    // Without an employee ID there is nothing to know them by on the other side.
    if (!employeeId) continue;
    const left = LEFT.includes(r.lifecycleStatus);
    people.push({
      employeeId,
      name: text(r.name) ?? '',
      workEmail: text(r.email)?.toLowerCase() ?? null,
      department: text(r.department),
      designation: text(r.designation),
      managerEmployeeId: r.managerUserId && r.managerUserId !== r.userId ? idOf.get(r.managerUserId) ?? null : null,
      status: left ? 'left' : 'active',
      joiningDate: dayOf(r.joiningDate, timeZone),
      // Only once they have left: a last working day HR has recorded for someone on notice is not sent ahead of it.
      leavingDate: left ? dayOf(r.exit?.lastWorkingDay ?? r.endDate, timeZone) : null,
    });
  }
  return people.sort((a, b) => a.employeeId.localeCompare(b.employeeId, 'en', { numeric: true, sensitivity: 'base' }) || (a.employeeId < b.employeeId ? -1 : 1));
}
