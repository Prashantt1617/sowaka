/**
 * Scratch-database check that a session in use is kept going (8 Dec 2026):
 * the first request on a new day runs it for the full lifetime again, short
 * sessions made by scripts keep their end, and an ended one is still refused.
 * Drops and recreates its own database and refuses any other. Run with
 * MONGODB_URI=<a local mongod> npm run session-renew:check
 */
import type { NextFunction, Request, Response } from 'express';
import { authSessions, connectDb, getDb, users } from '../config/db';
import { env } from '../config/env';
import { requireAuth } from '../middleware/auth.middleware';
import { forgetAuthToken } from '../services/auth-cache';
import { hashSessionToken, renewedSessionExpiry } from '../services/auth.service';

let failed = 0;
function check(name: string, ok: boolean, got?: unknown) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `  → ${JSON.stringify(got)}`}`);
  if (!ok) failed += 1;
}

const DAY = 86_400_000;
const LIFE = env.authSessionTtlDays * DAY;
const near = (a: Date | null | undefined, b: number) => Boolean(a) && Math.abs(a!.getTime() - b) < 60_000;

async function call(token: string): Promise<number> {
  forgetAuthToken(hashSessionToken(token));
  let status = 200;
  const req = { header: (n: string) => (n.toLowerCase() === 'authorization' ? `Bearer ${token}` : undefined), method: 'GET', originalUrl: '/auth/me', url: '/auth/me', headers: {}, requestId: 'check' } as unknown as Request;
  const res = { status(code: number) { status = code; return this; }, json() { return this; } } as unknown as Response;
  await new Promise<void>((resolve, reject) => {
    const next: NextFunction = (error?: unknown) => (error ? reject(error) : resolve());
    requireAuth(req, res, next).then(() => { if (status !== 200) resolve(); }, reject);
  });
  return status;
}

async function session(token: string, createdAgo: number, endsIn: number) {
  const now = Date.now();
  await authSessions().insertOne({ tokenHash: hashSessionToken(token), userId: 'u1', createdAt: new Date(now - createdAgo), expiresAt: new Date(now + endsIn) });
}
const ends = async (token: string) => (await authSessions().findOne({ tokenHash: hashSessionToken(token) }))?.expiresAt;
const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

(async () => {
  // --- the rule on its own
  const now = Date.now();
  check('a session signed in today is not renewed', renewedSessionExpiry({ createdAt: new Date(now), expiresAt: new Date(now + LIFE) }, now) === null);
  check('nor one renewed a few hours ago', renewedSessionExpiry({ createdAt: new Date(now - 20 * DAY), expiresAt: new Date(now + LIFE - 3 * 3600_000) }, now) === null);
  const due = renewedSessionExpiry({ createdAt: new Date(now - 28 * DAY), expiresAt: new Date(now + 2 * DAY) }, now);
  check('one two days from its end runs the full lifetime again', near(due, now + LIFE), due);
  const daily = renewedSessionExpiry({ createdAt: new Date(now - 3 * DAY), expiresAt: new Date(now + LIFE - DAY - 1000) }, now);
  check('one last renewed over a day ago is renewed', near(daily, now + LIFE), daily);
  check('a short script session keeps its end', renewedSessionExpiry({ createdAt: new Date(now - 3600_000), expiresAt: new Date(now + 5 * 3600_000) }, now) === null);

  // --- through requireAuth, on a scratch database
  await connectDb();
  const db = getDb();
  if (db.databaseName !== 'session_renew_scratch') throw new Error(`refusing to run against ${db.databaseName}`);
  await db.dropDatabase();
  await connectDb();
  await users().insertOne({ userId: 'u1', name: 'Una', email: 'u1@sowaka.test', org: 'sowaka', lifecycleStatus: 'active' } as never);

  const old = 'a'.repeat(64);
  await session(old, 28 * DAY, 2 * DAY);
  check('a session two days from its end is let in', (await call(old)) === 200);
  await settle();
  check('and now ends a full lifetime from today', near(await ends(old), Date.now() + LIFE), await ends(old));
  const renewed = (await ends(old))!.getTime();
  await call(old);
  await settle();
  check('used again the same day, it is not written again', (await ends(old))!.getTime() === renewed);

  const fresh = 'b'.repeat(64);
  await session(fresh, 0, LIFE);
  const before = (await ends(fresh))!.getTime();
  await call(fresh);
  await settle();
  check('a session signed in today is left as it is', (await ends(fresh))!.getTime() === before);

  const script = 'c'.repeat(64);
  await session(script, 3600_000, 5 * 3600_000);
  const scriptEnd = (await ends(script))!.getTime();
  check('a short script session is let in', (await call(script)) === 200);
  await settle();
  check('and keeps its end', (await ends(script))!.getTime() === scriptEnd);

  const gone = 'd'.repeat(64);
  await session(gone, 31 * DAY, -DAY);
  check('an ended session is still refused', (await call(gone)) === 401);
  await settle();
  check('and is not brought back', (await ends(gone))!.getTime() < Date.now());

  await db.dropDatabase();
  console.log(failed ? `\n${failed} FAILED` : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
