/**
 * Suwi's summaries for Grow › Received (features.feedback360): for one person, one month and one group,
 * what the people in that group value in them, where they could grow, and per question what everyone's
 * comments add up to. Written into `feedback360_summaries`, which the Received screen reads.
 *
 * When: every night at 03:00 IST (background-jobs.ts), for months whose feedback window closed in the
 * last five weeks, and on demand from scripts/feedback360-summaries.ts. A summary is written once and
 * rewritten only when what it was made from changes (a hash of the replies or the review).
 *
 * Privacy: a group is summarised only once it may be shown (an anonymous group from HR's minimum
 * replies), so a summary never says more than the screen may. The model gets scores and comments only:
 * never who wrote them, their names, ids or dates, and anonymous replies in an order that is not the
 * order they came in. It is told to leave out anything that could single out a writer.
 *
 * Cost: Suwi's small model (SUWI_SMALL_MODEL, DeepSeek Flash on production), within the company's
 * monthly Suwi budget (Settings › Suwi). Each summary keeps its model, tokens and cost, and each run's
 * total is logged in suwi_audit (kind 'feedback360'), so it counts towards that budget.
 */
import { createHash } from 'node:crypto';
import {
  companies,
  feedback360Replies,
  feedback360Settings,
  feedback360Summaries,
  feedback360Windows,
  feedbackRecords,
  users,
} from '../../config/db';
import type { Feedback360Group, Feedback360Reply, Feedback360Settings, Feedback360Summary } from '../../models/feedback360.model';
import { callModel, costUsd, type LlmReply } from '../../suwi/llm';
import { SUWI_SMALL_MODEL } from '../../suwi/digest';
import { auditCol, settingsFor, spentThisMonthUsd } from '../../suwi/store';
import { logger } from '../../utils/logger';
import { settingsReady } from './received.service';

const DAY_MS = 86_400_000;
/** Months whose window closed within this many days are (re)summarised each night. */
const LOOKBACK_DAYS = 35;
/** Model calls at once for one company. */
const PARALLEL = 4;
/** The most one company has written in one run, whatever its budget. */
const MAX_PER_RUN = 3000;

type Call = (input: Parameters<typeof callModel>[0]) => Promise<LlmReply>;

/** One thing to summarise: a group's replies (or the manager's review) about one person in one month. */
export interface SummarySource {
  org: string;
  period: string;
  subjectUserId: string;
  group: Feedback360Group | 'self';
  anonymous: boolean;
  questions: { id: string; text: string; scores: number[]; comments: string[] }[];
  /** Each reply's answers, in an order that does not follow who sent it or when. */
  replies: { score: number; comment: string | null; questionId: string }[][];
  hash: string;
}

const todayIst = (now: Date) => new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const hashOf = (parts: unknown) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);
const order = (r: Feedback360Reply) => hashOf(['f360-sum', r.org, r.period, r.subjectUserId, r.group, r.giverUserId]);

function sourceFrom(
  org: string,
  period: string,
  subjectUserId: string,
  group: Feedback360Group | 'self',
  anonymous: boolean,
  replies: { questionId: string; question: string; score: number; comment?: string | null }[][],
  hashParts: unknown,
): SummarySource {
  const questions: SummarySource['questions'] = [];
  for (const reply of replies) {
    for (const a of reply) {
      let q = questions.find((x) => x.id === a.questionId);
      if (!q) questions.push((q = { id: a.questionId, text: a.question, scores: [], comments: [] }));
      q.scores.push(a.score);
      const c = a.comment?.trim();
      if (c) q.comments.push(c);
    }
  }
  return {
    org, period, subjectUserId, group, anonymous, questions,
    replies: replies.map((r) => r.map((a) => ({ questionId: a.questionId, score: a.score, comment: a.comment?.trim() || null }))),
    hash: hashOf(hashParts),
  };
}

/**
 * Everything that may be summarised in one company's month: each group that has reached what the
 * Received screen needs to show it, and each sent manager review.
 */
export async function summarySources(org: string, settings: Feedback360Settings, period: string): Promise<SummarySource[]> {
  const on = settings.groups.filter((g) => g.on);
  const out: SummarySource[] = [];
  // Self-review too, where HR has it on: named, one reply is enough, and only the manager sees it.
  const replyGroups: { key: Feedback360Group | 'self'; named: boolean }[] = [
    ...on.filter((g) => g.key !== 'manager'),
    ...(settings.self?.on ? [{ key: 'self' as const, named: true }] : []),
  ];
  if (replyGroups.length) {
    const replies = await feedback360Replies().find({ org, period, group: { $in: replyGroups.map((g) => g.key) as never[] } }, { projection: { _id: 0 } }).toArray();
    const bySubject = new Map<string, Feedback360Reply[]>();
    for (const r of replies) bySubject.set(`${r.subjectUserId}|${r.group}`, [...(bySubject.get(`${r.subjectUserId}|${r.group}`) ?? []), r]);
    for (const [key, list] of bySubject) {
      const [subjectUserId, group] = key.split('|') as [string, Feedback360Group | 'self'];
      const g = replyGroups.find((x) => x.key === group)!;
      const needed = g.named ? 1 : Number(settings.minReplies) || Infinity;
      if (list.length < needed) continue; // not shown yet, so not summarised either
      const sorted = [...list].sort((a, b) => order(a).localeCompare(order(b)));
      out.push(sourceFrom(org, period, subjectUserId, group, !g.named, sorted.map((r) => r.answers),
        sorted.map((r) => [r.giverUserId, r.answers.map((a) => [a.questionId, a.score, a.comment ?? ''])])));
    }
  }
  if (on.some((g) => g.key === 'manager')) {
    const reviews = await feedbackRecords().find({ period, status: 'sent' }, { projection: { _id: 0, employeeUserId: 1, managerUserId: 1, parameters: 1, extra: 1, sentAt: 1 } }).toArray();
    const inOrg = new Set((await users().find({ org, userId: { $in: [...new Set(reviews.map((r) => r.employeeUserId))] } }, { projection: { _id: 0, userId: 1 } }).toArray()).map((u) => u.userId));
    const latest = new Map<string, (typeof reviews)[number]>();
    for (const r of reviews) {
      if (!inOrg.has(r.employeeUserId)) continue;
      const seen = latest.get(r.employeeUserId);
      if (!seen || +new Date(r.sentAt ?? 0) > +new Date(seen.sentAt ?? 0)) latest.set(r.employeeUserId, r);
    }
    for (const [subjectUserId, r] of latest) {
      const answers = (r.parameters ?? []).map((p) => ({ questionId: p.parameterId ?? p.name, question: p.name, score: p.score, comment: p.note }));
      if (r.extra?.trim()) answers.push({ questionId: '_overall', question: 'Overall comment', score: 0, comment: r.extra });
      out.push(sourceFrom(org, period, subjectUserId, 'manager', false, [answers], [r.managerUserId, answers]));
    }
  }
  return out;
}

const GROUP_WORDS: Record<Feedback360Group | 'self', string> = {
  self: 'the person themselves (a self-review their manager reads); write strengths and grow as what they rate highest and where they want to grow',
  manager: 'their manager (one monthly review)',
  team: 'people in their team, who report to them',
  stakeholders: 'stakeholders they work for',
  collaborators: 'collaborators they work alongside',
};

export const SUMMARY_SYSTEM = `You are Suwi. You sum up workplace feedback for the person it is about. They read it in their app.
Return JSON only, no other text: {"strengths":["…"],"grow":["…"],"questions":[{"id":"…","text":"…"}]}
- strengths: up to 2 short phrases, at most 9 words each, on what these people value in the person, e.g. "You notice and call out good work".
- grow: at most 1 short phrase, at most 9 words, on where they could grow, e.g. "Being there when someone is stuck". Empty if nothing points there.
- questions: for each question id that has comments, 1 or 2 plain sentences, at most 40 words, summing up what was said, e.g. "Most say priorities are clear. One person would like more notice when they change." Skip questions without comments.
- Only what the scores and comments support. Calm and kind. No scores or numbers in the text. Never judge ability or character.
- Never say or hint who wrote anything. No names, roles, dates, meetings, projects or other details that could single out a writer. Do not quote comments word for word.
- Write in the comments' language if they are all in one other language; otherwise plain English.`;

/** The message for one source. No names, ids or dates: scores and comments only. */
export function summaryPrompt(s: SummarySource): string {
  const qs = s.questions.filter((q) => q.id !== '_overall');
  const lines = [
    `Feedback from ${GROUP_WORDS[s.group]}${s.anonymous ? ', names hidden' : ''}. ${s.replies.length} ${s.replies.length === 1 ? 'reply' : 'replies'}, scores out of 5.`,
    'Questions:',
    ...qs.map((q) => `- ${q.id}: ${q.text} (average ${(q.scores.reduce((a, b) => a + b, 0) / Math.max(1, q.scores.length)).toFixed(1)})`),
    'Replies:',
    ...s.replies.map((r, i) => `${i + 1}. ${r.map((a) => (a.questionId === '_overall' ? `overall: "${a.comment}"` : `${a.questionId} ${a.score}${a.comment ? ` "${a.comment}"` : ''}`)).join('; ')}`),
  ];
  return lines.join('\n');
}

/** The model's JSON, checked: only known question ids, short texts, nothing else kept. */
export function readSummary(text: string, s: SummarySource): Pick<Feedback360Summary, 'strengths' | 'grow' | 'questions'> | null {
  const m = text.replace(/```(?:json)?/gi, '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  let raw: unknown;
  try { raw = JSON.parse(m[0]); } catch { return null; }
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const phrases = (v: unknown, max: number) => (Array.isArray(v) ? v : [])
    .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    .map((x) => x.trim().replace(/\s+/g, ' ').slice(0, 120)).slice(0, max);
  const withComments = new Map(s.questions.filter((q) => q.id !== '_overall' && q.comments.length).map((q) => [q.id, q.comments.length]));
  const questions = (Array.isArray(o.questions) ? o.questions : [])
    .map((q) => (q && typeof q === 'object' ? (q as Record<string, unknown>) : {}))
    .filter((q) => typeof q.id === 'string' && withComments.has(q.id) && typeof q.text === 'string' && q.text.trim())
    .map((q) => ({ questionId: q.id as string, text: (q.text as string).trim().replace(/\s+/g, ' ').slice(0, 400), fromComments: withComments.get(q.id as string)! }));
  const out = { strengths: phrases(o.strengths, 2), grow: phrases(o.grow, 1), questions: [...new Map(questions.map((q) => [q.questionId, q])).values()] };
  return out.strengths.length || out.grow.length || out.questions.length ? out : null;
}

/** Writes one summary with the model; the cost in US$, or null when the reply could not be used. */
export async function writeSummary(s: SummarySource, call: Call = callModel, now = new Date()): Promise<{ ok: boolean; costUsd: number }> {
  const reply = await call({ model: SUWI_SMALL_MODEL, system: SUMMARY_SYSTEM, maxTokens: 700, thinking: 'minimal', messages: [{ role: 'user', content: summaryPrompt(s) }] });
  const model = reply.model || SUWI_SMALL_MODEL;
  const cost = costUsd(model, reply.usage);
  const text = reply.content.filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text').map((b) => b.text).join('');
  const read = readSummary(text, s);
  if (!read) return { ok: false, costUsd: cost };
  const doc: Feedback360Summary = {
    org: s.org, period: s.period, subjectUserId: s.subjectUserId, group: s.group, ...read, generatedAt: now,
    sourceHash: s.hash, sources: s.replies.length, model,
    inputTokens: reply.usage.input_tokens ?? 0, outputTokens: reply.usage.output_tokens ?? 0, costUsd: cost,
  };
  await feedback360Summaries().updateOne({ org: s.org, subjectUserId: s.subjectUserId, period: s.period, group: s.group }, { $set: doc }, { upsert: true });
  return { ok: true, costUsd: cost };
}

/** Rough tokens for a dry run's estimate: about 4 characters a token. */
export function estimateTokens(s: SummarySource): { input: number; output: number } {
  const input = Math.ceil((SUMMARY_SYSTEM.length + summaryPrompt(s).length) / 4);
  const output = 60 + 3 * 22 + s.questions.filter((q) => q.id !== '_overall' && q.comments.length).length * 55;
  return { input, output };
}

export interface SummaryRun {
  org: string;
  periods: string[];
  /** Summaries that may be written (groups shown, reviews sent). */
  sources: number;
  /** Already written from the same replies. */
  same: number;
  written: number;
  failed: number;
  /** Left for another night: the budget ran out, or the run's cap was reached. */
  left: number;
  costUsd: number;
  /** A dry run: what writing them would cost, at the small model's price. */
  estimate?: { inputTokens: number; outputTokens: number; costUsd: number };
}

/** One company's run. `periods` defaults to months whose window closed within the last five weeks. */
export async function summariseCompany(
  org: string,
  opts: { now?: Date; periods?: string[]; dryRun?: boolean; call?: Call; force?: boolean } = {},
): Promise<SummaryRun> {
  const now = opts.now ?? new Date();
  const run: SummaryRun = { org, periods: [], sources: 0, same: 0, written: 0, failed: 0, left: 0, costUsd: 0 };
  const settings = await feedback360Settings().findOne({ org }, { projection: { _id: 0 } });
  if (!settingsReady(settings)) return run;
  const suwi = await settingsFor(org);
  if (!suwi.enabled) return run; // Suwi switched off at this company: no "Suwi's summary"

  const today = todayIst(now);
  const from = todayIst(new Date(now.getTime() - LOOKBACK_DAYS * DAY_MS));
  run.periods = opts.periods ?? (await feedback360Windows().find({ org, closesOn: { $lt: today, $gte: from } }, { projection: { _id: 0, period: 1 } }).toArray()).map((w) => w.period);
  if (!run.periods.length) return run;

  const sources = (await Promise.all(run.periods.map((p) => summarySources(org, settings, p)))).flat();
  run.sources = sources.length;
  const existing = new Map((await feedback360Summaries().find({ org, period: { $in: run.periods } }, { projection: { _id: 0, subjectUserId: 1, period: 1, group: 1, sourceHash: 1 } }).toArray())
    .map((s) => [`${s.subjectUserId}|${s.period}|${s.group}`, s.sourceHash]));
  const todo = sources.filter((s) => opts.force || existing.get(`${s.subjectUserId}|${s.period}|${s.group}`) !== s.hash);
  run.same = sources.length - todo.length;

  if (opts.dryRun) {
    const t = todo.reduce((a, s) => { const e = estimateTokens(s); return { input: a.input + e.input, output: a.output + e.output }; }, { input: 0, output: 0 });
    run.left = todo.length;
    run.estimate = { inputTokens: t.input, outputTokens: t.output, costUsd: costUsd(SUWI_SMALL_MODEL, { input_tokens: t.input, output_tokens: t.output }) };
    return run;
  }

  let budgetLeft = suwi.monthlyBudgetUsd - await spentThisMonthUsd(org);
  const queue = todo.slice(0, MAX_PER_RUN);
  run.left = todo.length - queue.length;
  let stop = false;
  const worker = async () => {
    while (queue.length && !stop) {
      if (budgetLeft <= 0) { run.left += queue.length; queue.length = 0; break; }
      const s = queue.shift()!;
      try {
        const r = await writeSummary(s, opts.call ?? callModel, now);
        run.costUsd += r.costUsd; budgetLeft -= r.costUsd;
        if (r.ok) run.written += 1; else { run.failed += 1; logger.warn('Feedback summary unreadable', { org, period: s.period, group: s.group }); }
      } catch (e) {
        run.failed += 1;
        logger.warn('Feedback summary failed', { org, period: s.period, group: s.group, error: (e as Error).message });
        // Out of credit or over the provider's limit: try again another night.
        if ((e as { statusCode?: number }).statusCode === 429 || (e as { statusCode?: number }).statusCode === 503) { stop = true; run.left += queue.length; }
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  if (run.costUsd > 0) {
    await auditCol().insertOne({ org, userId: 'suwi', kind: 'feedback360', at: new Date(), page: 'grow-received', question: `Wrote ${run.written} feedback summaries (${run.periods.join(', ')})`, model: SUWI_SMALL_MODEL, costUsd: run.costUsd } as never).catch(() => undefined);
  }
  return run;
}

/** The nightly job (03:00 IST, background-jobs.ts): every company with feedback from everyone switched on. */
export async function runFeedback360Summaries(_slotStart: Date): Promise<void> {
  if (process.env.FEEDBACK360_SUMMARIES === '0') return;
  const orgs = (await companies().find({ 'features.feedback360': true }, { projection: { _id: 0, id: 1 } }).toArray()).map((c) => c.id);
  for (const org of orgs) {
    try {
      const run = await summariseCompany(org);
      if (run.sources) logger.info('Feedback summaries', run as never);
    } catch (e) {
      logger.warn('Feedback summaries failed', { org, error: (e as Error).message });
    }
  }
}
