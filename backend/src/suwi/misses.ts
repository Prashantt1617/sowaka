/**
 * Suwi's misses (the learning loop, "Suwi Upgrade Plan" phase 3): questions it most likely got
 * wrong, found in the activity log (suwi_audit) without any model:
 *
 *   thumbs_down     the person pressed 👎 (POST /suwi/feedback; its reason is kept beside)
 *   failed          the answer failed (not: Suwi off, budget used up, a file refused)
 *   incomplete      cut short (too many steps)
 *   cant_answer     the answer says it can't ("can't", "cannot", "no tool", "I couldn't find"…)
 *   tool_failed     a lookup errored;  tool_timeout: a lookup didn't load in time
 *   rephrased       the same person asked something alike within 90 seconds
 *   card_cancelled  a "What will happen" card from the answer was cancelled
 *
 * Each miss is one row in suwi_misses, keyed by its activity row (a rescan adds reasons, never a
 * second row). The nightly job (lessons.ts) groups them and drafts lessons from the groups.
 */
import { ObjectId } from 'mongodb';
import { getDb } from '../config/db';
import { logger } from '../utils/logger';
import { auditCol, proposalsCol } from './store';
import { overlap, questionWords } from './words';

export type MissReason = 'thumbs_down' | 'failed' | 'incomplete' | 'cant_answer' | 'tool_failed' | 'tool_timeout' | 'rephrased' | 'card_cancelled';

export interface SuwiMiss {
  _id?: ObjectId;
  org: string;
  /** The question's row in suwi_audit. */
  auditId: string;
  userId: string;
  reasons: MissReason[];
  /** What was asked, as typed (kept inside the company, like the activity log). */
  question: string;
  page?: string;
  /** The tools the answer used, by name (no results). */
  tools?: string[];
  /** The 👎 reason, if one was given: wrong, incomplete, too_long, cant_do, other. */
  feedbackReason?: string;
  at: Date;
  flaggedAt: Date;
  /** The lesson this miss went into (lessons.ts), once grouped. */
  lessonId?: string;
}

export const missesCol = () => getDb().collection<SuwiMiss>('suwi_misses');

let indexed: Promise<void> | null = null;
export function ensureMissIndexes(): Promise<void> {
  indexed ??= Promise.all([
    missesCol().createIndex({ auditId: 1 }, { unique: true }),
    missesCol().createIndex({ org: 1, at: -1 }),
    // Misses are working material: gone after 90 days (their lessons stay).
    missesCol().createIndex({ flaggedAt: 1 }, { expireAfterSeconds: 90 * 86_400 }),
  ]).then(() => undefined).catch((e) => { indexed = null; logger.warn('suwi_misses indexes failed', { error: (e as Error).message }); });
  return indexed;
}

/** An answer that says Suwi couldn't (the plan's words, with curly apostrophes too). */
export const CANT_ANSWER = /\bcan[’']?t\b|\bcannot\b|\bdon[’']t have a tool\b|\bnot able to\b|\bno tool\b|\bI couldn[’']t find\b/i;
/** Failures that aren't Suwi misunderstanding anything: turned off, budget, a file refused, nothing asked. */
const NOT_A_MISS = /turned off|budget|attach one|only images|too large|looks empty|ask suwi a question|run out of quota/i;
export const REPHRASE_WINDOW_MS = 90_000;
/** Two questions this alike (shared words over all words), asked back to back, are one question asked again. */
const REPHRASE_OVERLAP = 0.3;

type Row = {
  _id: ObjectId; org: string; userId: string; at: Date; question?: string; answer?: string; status?: string; error?: string; page?: string;
  tools?: { name: string; ok: boolean; timedOut?: boolean }[]; proposalIds?: string[]; feedback?: { vote?: string; reason?: string };
  timing?: { path?: string };
};

/** Why this one row is a miss, on its own (rephrases and cancelled cards are worked out across rows). */
export function rowReasons(r: Pick<Row, 'answer' | 'status' | 'error' | 'tools' | 'feedback' | 'timing'>): MissReason[] {
  const out: MissReason[] = [];
  if (r.feedback?.vote === 'down') out.push('thumbs_down');
  if (r.status === 'failed' && !NOT_A_MISS.test(r.error ?? '')) out.push('failed');
  if (r.status === 'incomplete') out.push('incomplete');
  // A lesson's fixed reply saying Suwi doesn't do something is the answer HR approved, not a miss.
  if (r.answer && r.timing?.path !== 'lesson' && CANT_ANSWER.test(r.answer)) out.push('cant_answer');
  if ((r.tools ?? []).some((t) => t.timedOut)) out.push('tool_timeout');
  if ((r.tools ?? []).some((t) => t.ok === false && !t.timedOut)) out.push('tool_failed');
  return out;
}

/**
 * Scans the questions asked from `since` to `until` (every company, or one) and records the misses.
 * Idempotent: a rescan of the same hours only adds reasons. Returns how many rows were read and flagged.
 */
export async function detectMisses(opts: { since: Date; until?: Date; org?: string }): Promise<{ scanned: number; flagged: number; byOrg: Record<string, number> }> {
  const until = opts.until ?? new Date();
  await ensureMissIndexes();
  // A little past `until`, so a question asked again just after the window still marks the one before it.
  const rows = await auditCol().find({
    kind: 'question', at: { $gte: opts.since, $lt: new Date(until.getTime() + REPHRASE_WINDOW_MS) },
    page: { $nin: ['digest', 'prepared'] }, question: { $exists: true, $nin: ['Import risk summary', ''] },
    ...(opts.org ? { org: opts.org } : {}),
  } as never, { projection: { org: 1, userId: 1, at: 1, question: 1, answer: 1, status: 1, error: 1, page: 1, tools: 1, proposalIds: 1, feedback: 1, 'timing.path': 1 } })
    .limit(50_000).toArray() as unknown as Row[];

  const reasons = new Map<string, Set<MissReason>>();
  const add = (r: Row, why: MissReason) => { if (r.at < until) (reasons.get(String(r._id)) ?? reasons.set(String(r._id), new Set()).get(String(r._id))!).add(why); };
  for (const r of rows) for (const why of rowReasons(r)) add(r, why);

  // Asked again, in other words, by the same person within 90 seconds: the first answer missed.
  const byPerson = new Map<string, Row[]>();
  for (const r of rows) (byPerson.get(`${r.org}|${r.userId}`) ?? byPerson.set(`${r.org}|${r.userId}`, []).get(`${r.org}|${r.userId}`)!).push(r);
  for (const list of byPerson.values()) {
    list.sort((a, b) => a.at.getTime() - b.at.getTime());
    for (let i = 0; i + 1 < list.length; i++) {
      const a = list[i]; const b = list[i + 1];
      if (b.at.getTime() - a.at.getTime() > REPHRASE_WINDOW_MS) continue;
      if (overlap(questionWords(a.question ?? ''), questionWords(b.question ?? '')) >= REPHRASE_OVERLAP) add(a, 'rephrased');
    }
  }

  // A card from the answer, cancelled by the person (cards the loop replaced itself are not on the row).
  const withCards = rows.filter((r) => r.at < until && r.proposalIds?.length);
  const ids = withCards.flatMap((r) => r.proposalIds!).filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
  if (ids.length) {
    const cancelled = new Set((await proposalsCol().find({ _id: { $in: ids }, status: 'cancelled' }, { projection: { _id: 1 } }).toArray()).map((p) => String(p._id)));
    for (const r of withCards) if (r.proposalIds!.some((id) => cancelled.has(id))) add(r, 'card_cancelled');
  }

  const byId = new Map(rows.map((r) => [String(r._id), r]));
  const byOrg: Record<string, number> = {};
  const ops = [...reasons].filter(([, why]) => why.size).map(([id, why]) => {
    const r = byId.get(id)!;
    byOrg[r.org] = (byOrg[r.org] ?? 0) + 1;
    return {
      updateOne: {
        filter: { auditId: id },
        update: {
          $set: {
            org: r.org, userId: r.userId, question: String(r.question ?? '').slice(0, 500), at: r.at,
            ...(r.page ? { page: r.page } : {}), tools: [...new Set((r.tools ?? []).map((t) => t.name))].slice(0, 12),
            ...(r.feedback?.reason ? { feedbackReason: r.feedback.reason } : {}),
          },
          $addToSet: { reasons: { $each: [...why] } },
          $setOnInsert: { flaggedAt: new Date() },
        },
        upsert: true,
      },
    };
  });
  for (let i = 0; i < ops.length; i += 500) await missesCol().bulkWrite(ops.slice(i, i + 500) as never, { ordered: false });
  return { scanned: rows.filter((r) => r.at < until).length, flagged: ops.length, byOrg };
}

/** A 👎 is a miss at once (the nightly scan would find it too; this keeps the Lessons page current). */
export async function flagThumbsDown(org: string, auditId: string, reason?: string): Promise<void> {
  if (!ObjectId.isValid(auditId)) return;
  const r = await auditCol().findOne({ _id: new ObjectId(auditId), org } as never, { projection: { userId: 1, at: 1, question: 1, page: 1, tools: 1 } }) as unknown as Row | null;
  if (!r) return;
  await ensureMissIndexes();
  await missesCol().updateOne({ auditId }, {
    $set: { org, userId: r.userId, question: String(r.question ?? '').slice(0, 500), at: r.at, ...(r.page ? { page: r.page } : {}), tools: [...new Set((r.tools ?? []).map((t) => t.name))].slice(0, 12), ...(reason ? { feedbackReason: reason } : {}) },
    $addToSet: { reasons: 'thumbs_down' },
    $setOnInsert: { flaggedAt: new Date() },
  }, { upsert: true });
}
