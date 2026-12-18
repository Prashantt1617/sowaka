/**
 * Which companies may be emailed.
 *
 * `EMAIL_ORGS` on the server is the list (see env.emailOrgs): a company off it
 * gets no mail at all, sign-in codes included. That list only loads at a
 * restart, so a company made by a script (a Secret Santa company) would need
 * one for each new name. Such a company carries `companies.emailAllowed: true`
 * instead: the same permission, kept on its own record, read here.
 *
 * The record's answer is kept in memory and read again once a minute, so a
 * company switched on is reached within a minute and one switched off stops
 * within a minute. A failed read keeps the last answer.
 */
import { companies } from '../config/db';
import { env } from '../config/env';
import { logger } from '../utils/logger';

const REFRESH_MS = 60_000;
let fromRecords = new Set<string>();
let readAt = 0;
let reading: Promise<void> | null = null;

async function read(): Promise<void> {
  try {
    const rows = await companies().find({ emailAllowed: true }, { projection: { _id: 0, id: 1 } }).toArray();
    fromRecords = new Set(rows.map((row) => row.id));
    readAt = Date.now();
  } catch (error) {
    logger.warn('The companies allowed email by their own record could not be read; keeping the last list', { error: String(error) });
  }
}

/** Reads the records again when the last read is over a minute old. Never throws. */
export function refreshEmailOrgs(force = false): Promise<void> {
  if (!force && Date.now() - readAt < REFRESH_MS) return Promise.resolve();
  reading ??= read().finally(() => {
    reading = null;
  });
  return reading;
}

/** The rule itself, from what is in memory: unrestricted (`*`), on EMAIL_ORGS, or allowed by its own record. */
export function orgEmailAllowed(org: string | undefined | null): boolean {
  if (env.emailOrgs.length === 0) return true;
  return !!org && (env.emailOrgs.includes(org) || fromRecords.has(org));
}

/** The same, after making sure the records were read in the last minute. */
export async function orgEmailAllowedNow(org: string | undefined | null): Promise<boolean> {
  if (env.emailOrgs.length === 0) return true;
  if (org && env.emailOrgs.includes(org)) return true;
  await refreshEmailOrgs();
  return !!org && fromRecords.has(org);
}

/** On the server: read now and every minute, so the checks that cannot wait (`orgEmailAllowed`) stay current. */
export function keepEmailOrgsFresh(): void {
  void refreshEmailOrgs(true);
  setInterval(() => void refreshEmailOrgs(true), REFRESH_MS).unref();
}
