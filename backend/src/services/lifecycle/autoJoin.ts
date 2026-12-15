/**
 * Joining without HR's click (15 Dec 2026, Convrse: a joiner added on his joining day had app access by
 * mid-morning, yet stayed in pre-boarding until HR pressed Mark joined the next afternoon).
 *
 * A joiner whose app account exists (HR's "Generate app access") is joined on their joining day by
 * whichever comes first on or after it: app access made that day, the hourly lifecycle job, or the joiner
 * opening the portal or the app. Same steps as Mark joined (`markJoined`), with the account's work email,
 * recorded as done by "Automatic"; the welcome mail is not sent again when app access already sent it.
 *
 * Nothing happens before Tj, without an app account, or before the latest offer is accepted and finalised:
 * Mark joined stays HR's then. Two callers at once join once (`autoJoiningAt` claim); a failure frees the
 * claim so the next call tries again.
 */
import { journeys, offers } from '../../config/db';
import type { Journey, OfferVersion } from '../../models/lifecycle.model';
import { logger } from '../../utils/logger';
import { istDate } from './emails';
import { existingAppAccount } from './joinerBasics';
import { markJoined } from './offers';

/** The statuses Mark joined accepts. */
const JOINABLE = ['finalised', 'active', 'docs_approved'];
/** A claim older than this is a run that died: taken again. */
const CLAIM_MS = 5 * 60_000;

const ACTOR = { userId: 'system', name: 'Automatic', seesPay: false };

type Candidate = Pick<Journey, 'id' | 'org' | 'kind' | 'status' | 'tj' | 'closedAt' | 'appAccess'>;

/** Whether this journey is one to join now (cheap: no reads). */
export function autoJoinDue(j: Candidate, now = new Date()): boolean {
  return j.kind === 'onboarding' && !j.closedAt && JOINABLE.includes(String(j.status))
    && Boolean(j.appAccess?.userId) && typeof j.tj === 'string' && istDate(now) >= j.tj;
}

function finalisedOffer(versions: OfferVersion[] | undefined): boolean {
  const sent = (versions ?? []).filter((v) => v.status !== 'draft');
  const v = sent.at(-1);
  return Boolean(v && v.status === 'accepted' && v.finalisedAt);
}

/**
 * Joins the joiner when it is due (see above). True when this call joined them. Never throws: a joiner
 * who can't be joined automatically is left for HR's Mark joined, with the reason logged.
 */
export async function autoJoinIfDue(journey: Candidate, now = new Date()): Promise<boolean> {
  if (!autoJoinDue(journey, now)) return false;
  try {
    if (!(await existingAppAccount(journey))) return false;
    const offer = await offers().findOne({ journeyId: journey.id }, { projection: { _id: 0, versions: 1 } });
    if (!finalisedOffer(offer?.versions)) return false;
    const claimed = await journeys().updateOne(
      { id: journey.id, status: { $in: JOINABLE }, $or: [{ autoJoiningAt: { $exists: false } }, { autoJoiningAt: { $lt: new Date(now.getTime() - CLAIM_MS) } }] } as never,
      { $set: { autoJoiningAt: now } } as never,
    );
    if (!claimed.modifiedCount) return false;
    try {
      await markJoined({ ...ACTOR, org: journey.org }, journey.id, {}, now, { automatic: true });
      await journeys().updateOne({ id: journey.id }, { $set: { autoJoinedAt: now }, $unset: { autoJoiningAt: '' } } as never);
      logger.info('Lifecycle: joined automatically on the joining day', { org: journey.org, journeyId: journey.id });
      return true;
    } catch (error) {
      await journeys().updateOne({ id: journey.id }, { $unset: { autoJoiningAt: '' } } as never);
      throw error;
    }
  } catch (error) {
    logger.warn('Lifecycle: could not join automatically; Mark joined stays with HR', { org: journey.org, journeyId: journey.id, reason: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

/** The same for a journey id (the portal and the app hold a journey; the job and app access hold ids). */
export async function autoJoinByIdIfDue(journeyId: string, now = new Date()): Promise<boolean> {
  const j = await journeys().findOne({ id: journeyId }, { projection: { _id: 0, id: 1, org: 1, kind: 1, status: 1, tj: 1, closedAt: 1, appAccess: 1 } });
  return j ? autoJoinIfDue(j as Candidate, now) : false;
}
