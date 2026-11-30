/**
 * Suwi's lessons (the learning loop, "Suwi Upgrade Plan" phase 3). No model is trained: Suwi's
 * misses (misses.ts) are grouped each night, the small model drafts one lesson per group, a
 * dashboard admin approves it (Suwi › Lessons), and an approved lesson changes Suwi at once:
 *
 *   - the router (orchestrator.ts) is shown up to five approved lessons that fit the question,
 *     as "question → tool(args)" examples;
 *   - a "help" or "decline" lesson with a fixed reply answers a question that fits it closely,
 *     with no model at all (agent.ts, path 'lesson');
 *   - and every approved lesson is a case in the playbook exam (scripts/suwi-eval.ts).
 *
 * A lesson keeps the method only: which tool, its inputs as placeholders, the shape of the reply.
 * Never names, pay or counts: questions are masked (words.ts) before they are kept or sent to the
 * model, and the model sees only questions and the tool catalogue, never an answer. A lesson says
 * which roles must not get the answer (managers, HR without payroll, HR without the tool's page),
 * and is never used for them; it is also never used for anyone the tool itself isn't allowed for.
 */
import { ObjectId } from 'mongodb';
import { getDb, users } from '../config/db';
import { logger } from '../utils/logger';
import { hasAllDashboardTabs } from '../middleware/admin.middleware';
import { tabsForRequest } from '../models/dashboard-tabs';
import { callModel, costUsd } from './llm';
import { SUWI_SMALL_MODEL } from './digest';
import { allTools, isTeamTool, SuwiContext, SuwiTool, teamScoped, toolAllowed, toolByName } from './tools';
import { auditCol, settingsFor, spentThisMonthUsd } from './store';
import { detectMisses, ensureMissIndexes, MissReason, missesCol, SuwiMiss } from './misses';
import { maskQuestion, nameWordsOf, overlap, questionWords } from './words';

export type LessonRoute = 'tool' | 'help' | 'decline';
export type LessonStatus = 'draft' | 'approved' | 'rejected';
/** true: this role must not get the answer, and the lesson is never used for them. */
export interface LessonAccess { manager: boolean; hrNoPayroll: boolean; hrNoTab: boolean }

export interface SuwiLesson {
  _id?: ObjectId;
  org: string;
  status: LessonStatus;
  /** The question in general form, with placeholders: "leave balance of <person>". */
  questionPattern: string;
  /** Questions it was drafted from (masked), and any an admin added. */
  examples: string[];
  route: LessonRoute;
  /** The tool that answers it (route tool), or dashboard_help (route help). */
  tool?: string;
  /** The tool's inputs, with placeholders for what changes between questions. */
  args?: Record<string, unknown>;
  /** How the answer should look, in a line or two (no real values). */
  replyShape: string;
  /** For help and decline: the fixed reply, given with no model when a question fits closely. */
  reply?: string;
  notAllowed: LessonAccess;
  /** No tool can answer it yet: the one to build, and the dashboard API it would wrap. */
  needsNewTool?: { name: string; dashboardApi: string };
  missCount: number;
  reasons: Partial<Record<MissReason, number>>;
  /** The misses' activity rows (the newest 50). */
  missIds: string[];
  lastMissAt?: Date;
  model?: string;
  costUsd?: number;
  createdAt: Date;
  updatedAt: Date;
  decidedAt?: Date;
  decidedByUserId?: string;
  /** An admin changed what the model drafted. */
  edited?: boolean;
  /** Where it came from: Suwi's misses (the nightly drafter; the default) or the Playbook (scripts/suwi-seed-lessons.ts). */
  source?: 'misses' | 'playbook';
  /** The Playbook case it was seeded from (suwi/evals/playbook.json), one lesson per case and company. */
  caseId?: string;
}

export const lessonsCol = () => getDb().collection<SuwiLesson>('suwi_lessons');

let indexed: Promise<void> | null = null;
function ensureLessonIndexes(): Promise<void> {
  indexed ??= lessonsCol().createIndex({ org: 1, status: 1, updatedAt: -1 }).then(() => undefined)
    .catch((e) => { indexed = null; logger.warn('suwi_lessons indexes failed', { error: (e as Error).message }); });
  return indexed;
}

const DAY_MS = 86_400_000;
/** Two questions this alike (shared words over all words) are one group of misses. */
const GROUP_OVERLAP = 0.5;
/** A new group this alike to an existing lesson adds to it instead of drafting another. */
const SAME_LESSON = 0.6;
/** A lesson shown to the router must fit the question at least this well; an instant reply, this well. */
const HINT_MIN = 0.25;
const INSTANT_MIN = 0.75;
const MAX_EXAMPLES = 12;
/** Drafting stops after this many lessons a night per company (biggest groups first). */
const MAX_DRAFTS_PER_NIGHT = Number(process.env.SUWI_LESSONS_PER_NIGHT ?? 15);
/** A miss on its own waits for others like it unless it is one of these (a clear sign). */
const STRONG: MissReason[] = ['thumbs_down', 'cant_answer', 'failed', 'card_cancelled'];

// —— Grouping ——

/** Groups questions by their words (single link: alike to any member). Questions with no words are left out. */
export function groupQuestions(questions: string[], threshold = GROUP_OVERLAP): number[][] {
  const groups: { idx: number[]; words: Set<string>[] }[] = [];
  questions.forEach((q, i) => {
    const w = questionWords(q);
    if (!w.size) return;
    let best: (typeof groups)[number] | null = null;
    let bestScore = 0;
    for (const g of groups) {
      const s = Math.max(...g.words.map((x) => overlap(w, x)));
      if (s > bestScore) { bestScore = s; best = g; }
    }
    if (best && bestScore >= threshold) { best.idx.push(i); best.words.push(w); } else groups.push({ idx: [i], words: [w] });
  });
  return groups.map((g) => g.idx);
}

/** How well a question's words fit a lesson: its best match among the pattern and the examples. */
function fitOf(words: Set<string>, lessonWords: Set<string>[]): number {
  let best = 0;
  for (const w of lessonWords) best = Math.max(best, overlap(words, w));
  return best;
}
const wordsOfLesson = (l: Pick<SuwiLesson, 'questionPattern' | 'examples'>) => [l.questionPattern, ...l.examples].map(questionWords).filter((w) => w.size);

// —— Drafting ——

function catalogueLine(t: SuwiTool): string {
  const one = t.description.replace(/\s+/g, ' ').split(/(?<=[.!?])\s/)[0] ?? t.description;
  const tags = [t.area, t.payroll ? 'payroll' : '', t.acts ? 'prepares a change' : '', isTeamTool(t.name) ? 'managers too' : ''].filter(Boolean).join(', ');
  return `${t.name} [${tags}] — ${one.length > 140 ? `${one.slice(0, 139)}…` : one}`;
}

function drafterSystem(): string {
  return `You turn questions that Suwi, the HR assistant in an HR dashboard, answered badly into ONE lesson that teaches it how to answer them next time. Reply with JSON only, no prose:
{"questionPattern":"...","examples":["..."],"route":"tool|help|decline","tool":"...","args":{},"replyShape":"...","reply":"...","notAllowed":{"manager":false,"hrNoPayroll":false,"hrNoTab":false},"needsNewTool":{"name":"...","dashboardApi":"..."}}
Rules:
- questionPattern: the question in general form, with placeholders for what changes: <person>, <team>, <month> (YYYY-MM), <date> (YYYY-MM-DD), <n>.
- route "tool": one read tool from the catalogue answers it. Give its exact name in "tool" and its inputs in "args", with placeholders for what changes ("<person>", "<month>").
- route "help": a how-to or where-is question, or nothing in the catalogue can answer it. tool "dashboard_help", args {"query":"..."}; "reply" says where to do it in the dashboard (Page › Tab) in one or two short sentences.
- route "decline": Suwi must not do it (judging a person, deleting many records at once, anything outside HR). "reply" says so in one line and offers the nearest thing Suwi can do.
- "reply" only for help and decline: plain, warm, at most 40 words, no placeholders. Leave it out for route "tool".
- replyShape: what a good answer looks like, in one or two lines (e.g. "One line with the count and the date, then the table").
- needsNewTool: only when no tool fits but one could be built: a snake_case name and the dashboard API it would wrap ("GET /admin/..."). Otherwise leave it out.
- notAllowed: true for each role that must NOT get this answer. manager = a manager who sees only their own team and may use only the tools marked "managers too"; hrNoPayroll = HR without payroll access (no tool marked payroll, nothing about pay, salary or tax); hrNoTab = HR who wasn't given the dashboard page this belongs to.
- Never write a real name, amount, count or id anywhere. Use placeholders.
Catalogue (name [area, flags] — what it does):
${allTools().map(catalogueLine).join('\n')}`;
}

const REASON_WORDS: Record<MissReason, string> = {
  thumbs_down: 'thumbs down', failed: 'failed', incomplete: 'cut short', cant_answer: "said it couldn't",
  tool_failed: 'a lookup errored', tool_timeout: "a lookup didn't load in time", rephrased: 'asked again in other words', card_cancelled: 'a prepared change was cancelled',
};

function str(v: unknown, max: number): string { return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : ''; }

/** Takes names and amounts out of a lesson's inputs (they go to every later question). */
function maskArgs(v: unknown, names: Set<string>): Record<string, unknown> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const json = JSON.stringify(v);
  if (json.length > 1000) return undefined;
  const walk = (x: unknown): unknown => (typeof x === 'string' ? maskQuestion(x, names).slice(0, 200)
    : Array.isArray(x) ? x.slice(0, 10).map(walk)
      : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x as Record<string, unknown>).slice(0, 12).map(([k, y]) => [k.slice(0, 40), walk(y)])) : x);
  return walk(v) as Record<string, unknown>;
}

/** Who must not get an answer that uses this tool: worked out from the tool, whatever the model said. */
export function accessOfTool(name: string | undefined): LessonAccess {
  const t = name ? toolByName(name) : undefined;
  if (!t) return { manager: false, hrNoPayroll: false, hrNoTab: false };
  return { manager: !isTeamTool(t.name), hrNoPayroll: Boolean(t.payroll), hrNoTab: tabsForRequest(t.api.method, t.api.path) !== null };
}

type Drafted = Pick<SuwiLesson, 'questionPattern' | 'examples' | 'route' | 'tool' | 'args' | 'replyShape' | 'reply' | 'notAllowed' | 'needsNewTool'>;

/** The model's reply as a lesson, checked: known tools only, placeholders for names, access at least as strict as the tool's. */
export function cleanDraft(text: string, examples: string[], names: Set<string>): Drafted | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>; } catch { return null; }
  let route: LessonRoute = raw.route === 'tool' || raw.route === 'decline' ? raw.route : 'help';
  let tool = str(raw.tool, 60) || undefined;
  const asked = raw.needsNewTool as { name?: unknown; dashboardApi?: unknown } | undefined;
  let needsNewTool = asked && str(asked.name, 60) ? { name: str(asked.name, 60).replace(/[^a-z0-9_]/gi, '_').toLowerCase(), dashboardApi: str(asked.dashboardApi, 120) } : undefined;
  if (tool && !toolByName(tool)) {
    // A tool that doesn't exist is a tool to build: the lesson points to the help pages meanwhile.
    needsNewTool ??= { name: tool.replace(/[^a-z0-9_]/gi, '_').toLowerCase(), dashboardApi: '' };
    tool = undefined;
  }
  if (route === 'tool' && !tool) route = 'help';
  if (route === 'help' && !tool && toolByName('dashboard_help')) tool = 'dashboard_help';
  if (route === 'decline') tool = undefined;
  const flags = (raw.notAllowed ?? {}) as Record<string, unknown>;
  const fromTool = accessOfTool(tool);
  const reply = route === 'tool' ? '' : maskQuestion(str(raw.reply, 400), names);
  const pattern = maskQuestion(str(raw.questionPattern, 200), names) || examples[0] || '';
  if (!pattern) return null;
  return {
    questionPattern: pattern,
    examples: [...new Set([...examples, ...(Array.isArray(raw.examples) ? raw.examples : []).map((x) => maskQuestion(str(x, 200), names)).filter(Boolean)])].slice(0, MAX_EXAMPLES),
    route,
    ...(tool ? { tool } : {}),
    ...(tool && route !== 'decline' ? { args: maskArgs(raw.args, names) ?? {} } : {}),
    replyShape: maskQuestion(str(raw.replyShape, 300), names) || (route === 'tool' ? 'One or two lines with the answer and its date, then the table.' : 'One or two short lines.'),
    ...(reply ? { reply } : {}),
    notAllowed: {
      manager: flags.manager === true || fromTool.manager,
      hrNoPayroll: flags.hrNoPayroll === true || fromTool.hrNoPayroll,
      hrNoTab: flags.hrNoTab === true || fromTool.hrNoTab,
    },
    ...(needsNewTool ? { needsNewTool } : {}),
  };
}

const countReasons = (misses: Pick<SuwiMiss, 'reasons'>[]) => {
  const out: Partial<Record<MissReason, number>> = {};
  for (const m of misses) for (const r of m.reasons) out[r] = (out[r] ?? 0) + 1;
  return out;
};

/** Everyone's name parts in a company, to mask questions with (words.ts). */
async function nameWordsFor(org: string): Promise<Set<string>> {
  const rows = await users().find({ org } as never, { projection: { _id: 0, name: 1 } }).limit(20_000).toArray();
  return nameWordsOf(rows.map((r) => String((r as { name?: string }).name ?? '')));
}

/**
 * Groups one company's misses not yet in a lesson (the last seven days) and, per group, adds to an
 * existing lesson it matches or drafts a new one with the small model. Within the company's Suwi
 * budget; the drafting's cost is logged like any question's (kind 'lessons').
 */
export async function draftLessonsFor(org: string, opts: { now?: Date; maxDrafts?: number } = {}): Promise<{ groups: number; drafted: number; merged: number; costUsd: number }> {
  const now = opts.now ?? new Date();
  const result = { groups: 0, drafted: 0, merged: 0, costUsd: 0 };
  const settings = await settingsFor(org);
  if (!settings.enabled) return result;
  await Promise.all([ensureMissIndexes(), ensureLessonIndexes()]);
  const misses = await missesCol().find({ org, lessonId: { $exists: false }, at: { $gte: new Date(now.getTime() - 7 * DAY_MS), $lt: now } } as never).sort({ at: 1 }).limit(3000).toArray();
  if (!misses.length) return result;
  const names = await nameWordsFor(org);
  const masked = misses.map((m) => maskQuestion(m.question, names));
  const groups = groupQuestions(masked).sort((a, b) => b.length - a.length);
  result.groups = groups.length;

  const existing = (await lessonsCol().find({ org }, { projection: { questionPattern: 1, examples: 1, status: 1 } }).toArray())
    .map((l) => ({ id: l._id!, examples: l.examples, words: wordsOfLesson(l) }));
  let budgetLeft = settings.monthlyBudgetUsd - await spentThisMonthUsd(org);
  const maxDrafts = opts.maxDrafts ?? MAX_DRAFTS_PER_NIGHT;
  const system = drafterSystem();

  for (const idx of groups) {
    const members = idx.map((i) => misses[i]);
    const questions = [...new Set(idx.map((i) => masked[i]))];
    const words = questions.map(questionWords);
    const auditIds = members.map((m) => m.auditId);
    const lastMissAt = members[members.length - 1].at;
    const reasons = countReasons(members);
    // Like a lesson already there (a draft, approved or rejected): count it there; a rejected one stays rejected.
    const match = existing.map((l) => ({ l, s: Math.max(...words.map((w) => fitOf(w, l.words))) })).sort((a, b) => b.s - a.s)[0];
    if (match && match.s >= SAME_LESSON) {
      const examples = [...new Set([...match.l.examples, ...questions])].slice(0, MAX_EXAMPLES);
      await lessonsCol().updateOne({ _id: match.l.id }, {
        $inc: { missCount: members.length, ...Object.fromEntries(Object.entries(reasons).map(([k, n]) => [`reasons.${k}`, n])) },
        $set: { examples, lastMissAt, updatedAt: new Date() },
        $push: { missIds: { $each: auditIds, $slice: -50 } },
      } as never);
      match.l.examples = examples;
      await missesCol().updateMany({ auditId: { $in: auditIds } }, { $set: { lessonId: String(match.l.id) } });
      result.merged += 1;
      continue;
    }
    const strong = members.some((m) => m.reasons.some((r) => STRONG.includes(r)));
    if (members.length < 2 && !strong) continue; // waits for another like it
    if (result.drafted >= maxDrafts || budgetLeft <= 0) continue;

    const why = Object.entries(reasons).map(([k, n]) => `${n} ${REASON_WORDS[k as MissReason]}`).join(', ');
    const feedback = [...new Set(members.map((m) => m.feedbackReason).filter(Boolean))].join(', ');
    const used = [...new Set(members.flatMap((m) => m.tools ?? []))].filter((t) => !t.startsWith('instant:') && !t.startsWith('lesson:'));
    const asked = `Questions (${members.length} in all; why they look like misses: ${why}${feedback ? `; thumbs-down reasons: ${feedback}` : ''}):\n${questions.slice(0, 10).map((q) => `- ${q}`).join('\n')}${used.length ? `\nTools the answers used: ${used.join(', ')}` : ''}`;
    try {
      const reply = await callModel({ model: SUWI_SMALL_MODEL, thinking: 'minimal', maxTokens: 700, system, messages: [{ role: 'user', content: asked }] });
      const cost = costUsd(reply.model || SUWI_SMALL_MODEL, reply.usage);
      result.costUsd += cost; budgetLeft -= cost;
      const text = reply.content.filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text').map((b) => b.text).join('');
      const draft = cleanDraft(text, questions.slice(0, 8), names);
      if (!draft) { logger.warn('Suwi lesson draft unreadable', { org, size: members.length }); continue; }
      const at = new Date();
      const { insertedId } = await lessonsCol().insertOne({
        org, status: 'draft', ...draft, missCount: members.length, reasons, missIds: auditIds.slice(-50), lastMissAt,
        model: reply.model || SUWI_SMALL_MODEL, costUsd: cost, createdAt: at, updatedAt: at,
      });
      existing.push({ id: insertedId, examples: draft.examples, words: wordsOfLesson(draft) });
      await missesCol().updateMany({ auditId: { $in: auditIds } }, { $set: { lessonId: String(insertedId) } });
      result.drafted += 1;
    } catch (e) {
      logger.warn('Suwi lesson draft failed', { org, error: (e as Error).message });
      if ((e as { statusCode?: number }).statusCode === 429) break;
    }
  }
  if (result.costUsd > 0) {
    await auditCol().insertOne({ org, userId: 'suwi', kind: 'lessons', at: new Date(), page: 'lessons', question: `Drafted ${result.drafted} lessons`, model: SUWI_SMALL_MODEL, costUsd: result.costUsd } as never).catch(() => undefined);
  }
  return result;
}

/** The nightly job (02:30 IST, background-jobs.ts): the last day's misses, then lessons for every company that has some. */
export async function runSuwiLessonsNightly(slotStart: Date): Promise<void> {
  if (process.env.SUWI_LESSONS === '0') return;
  await import('./registry'); // the tool catalogue
  const until = slotStart;
  const found = await detectMisses({ since: new Date(until.getTime() - DAY_MS), until });
  const orgs = await missesCol().distinct('org', { lessonId: { $exists: false }, at: { $gte: new Date(until.getTime() - 7 * DAY_MS) } } as never) as string[];
  const done: Record<string, unknown> = {};
  for (const org of orgs) {
    try { done[org] = await draftLessonsFor(org, { now: until }); } catch (e) { logger.error('Suwi lessons failed for a company', { org }, e); }
  }
  logger.info('Suwi lessons: nightly pass', { scanned: found.scanned, flagged: found.flagged, orgs: done });
}

// —— Review (Suwi › Lessons) ——

export function lessonView(l: SuwiLesson) {
  return {
    id: String(l._id), status: l.status, questionPattern: l.questionPattern, examples: l.examples, route: l.route,
    tool: l.tool ?? null, args: l.args ?? null, replyShape: l.replyShape, reply: l.reply ?? null, notAllowed: l.notAllowed,
    needsNewTool: l.needsNewTool ?? null, missCount: l.missCount, reasons: l.reasons ?? {}, edited: l.edited === true,
    createdAt: l.createdAt.toISOString(), updatedAt: l.updatedAt.toISOString(), lastMissAt: l.lastMissAt?.toISOString() ?? null,
    decidedAt: l.decidedAt?.toISOString() ?? null,
  };
}

export async function listLessons(org: string, status?: string) {
  await ensureLessonIndexes();
  const filter: Record<string, unknown> = { org };
  if (status === 'draft' || status === 'approved' || status === 'rejected') filter.status = status;
  const rows = await lessonsCol().find(filter as never).sort({ missCount: -1, updatedAt: -1 }).limit(200).toArray();
  return rows.map(lessonView);
}

const bad = (message: string) => Object.assign(new Error(message), { statusCode: 400 });

/** Approve, reject or edit a lesson (dashboard admins; routes.ts checks). Edits are masked like drafts. */
export async function reviewLesson(org: string, userId: string, id: string, body: { status?: unknown; edits?: unknown }) {
  if (!ObjectId.isValid(id)) throw bad('Unknown lesson');
  const cur = await lessonsCol().findOne({ _id: new ObjectId(id), org });
  if (!cur) throw Object.assign(new Error('That lesson is no longer here'), { statusCode: 404 });
  const names = await nameWordsFor(org);
  const e = (body.edits && typeof body.edits === 'object' ? body.edits : {}) as Record<string, unknown>;
  const set: Partial<SuwiLesson> = {};
  const unset: Record<string, ''> = {};
  if (e.questionPattern !== undefined) { const v = maskQuestion(str(e.questionPattern, 200), names); if (!v) throw bad('Say what the question looks like'); set.questionPattern = v; }
  if (e.examples !== undefined) {
    if (!Array.isArray(e.examples)) throw bad('Examples are a list of questions');
    set.examples = [...new Set(e.examples.map((x) => maskQuestion(str(x, 200), names)).filter(Boolean))].slice(0, MAX_EXAMPLES);
  }
  if (e.route !== undefined) { if (e.route !== 'tool' && e.route !== 'help' && e.route !== 'decline') throw bad('Route is tool, help or decline'); set.route = e.route; }
  if (e.tool !== undefined) {
    const name = str(e.tool, 60);
    if (!name) unset.tool = '';
    else if (!toolByName(name)) throw bad(`Suwi has no tool called ${name}`);
    else set.tool = name;
  }
  if (e.args !== undefined) {
    let v: unknown = e.args;
    if (typeof v === 'string') { if (!v.trim()) v = {}; else { try { v = JSON.parse(v); } catch { throw bad('The inputs must be JSON, e.g. {"name":"<person>"}'); } } }
    if (v === null) unset.args = '';
    else { const a = maskArgs(v, names); if (!a) throw bad('The inputs must be a small JSON object'); set.args = a; }
  }
  if (e.replyShape !== undefined) set.replyShape = maskQuestion(str(e.replyShape, 300), names);
  if (e.reply !== undefined) { const v = maskQuestion(str(e.reply, 600), names); if (v) set.reply = v; else unset.reply = ''; }
  if (e.notAllowed !== undefined) {
    const n = (e.notAllowed ?? {}) as Record<string, unknown>;
    set.notAllowed = { manager: n.manager === true, hrNoPayroll: n.hrNoPayroll === true, hrNoTab: n.hrNoTab === true };
  }
  if (e.needsNewTool !== undefined) {
    const n = e.needsNewTool as { name?: unknown; dashboardApi?: unknown } | null;
    if (!n || !str(n.name, 60)) unset.needsNewTool = '';
    else set.needsNewTool = { name: str(n.name, 60), dashboardApi: str(n.dashboardApi, 120) };
  }
  const next = { ...cur, ...set } as SuwiLesson;
  for (const k of Object.keys(unset)) delete (next as unknown as Record<string, unknown>)[k];
  if (next.route === 'decline' && next.tool) { delete next.tool; unset.tool = ''; delete set.tool; }
  // The tool decides who may never get it: an edit can make a lesson stricter, not looser than its tool.
  const fromTool = accessOfTool(next.tool);
  const access = next.notAllowed ?? { manager: false, hrNoPayroll: false, hrNoTab: false };
  const strict = { manager: access.manager || fromTool.manager, hrNoPayroll: access.hrNoPayroll || fromTool.hrNoPayroll, hrNoTab: access.hrNoTab || fromTool.hrNoTab };
  if (e.notAllowed !== undefined || JSON.stringify(strict) !== JSON.stringify(cur.notAllowed)) set.notAllowed = strict;

  const status = body.status === 'approved' || body.status === 'rejected' || body.status === 'draft' ? body.status : undefined;
  if (status === 'approved' && next.route === 'tool' && !next.tool) throw bad('Pick the tool that answers it before approving');
  const at = new Date();
  const edited = Object.keys(e).length > 0;
  await lessonsCol().updateOne({ _id: cur._id }, {
    $set: { ...set, updatedAt: at, ...(edited ? { edited: true } : {}), ...(status ? { status, decidedAt: at, decidedByUserId: userId } : {}) },
    ...(Object.keys(unset).length ? { $unset: unset } : {}),
  } as never);
  if (status && status !== cur.status) {
    await auditCol().insertOne({ org, userId, kind: 'settings', at, answer: `Suwi lesson ${status === 'approved' ? 'approved' : status === 'rejected' ? 'rejected' : 'moved back to drafts'}: ${next.questionPattern}` }).catch(() => undefined);
  }
  forgetLessons(org);
  const saved = await lessonsCol().findOne({ _id: cur._id });
  return lessonView(saved!);
}

/** 👍 / 👎 and misses for the last `days` days, for the Lessons page. */
export async function feedbackStats(org: string, days = 7) {
  const since = new Date(Date.now() - days * DAY_MS);
  const [votes, questions, missReasons] = await Promise.all([
    auditCol().aggregate<{ _id: { v: string; r?: string }; n: number }>([
      { $match: { org, kind: 'question', at: { $gte: since }, 'feedback.vote': { $in: ['up', 'down'] } } },
      { $group: { _id: { v: '$feedback.vote', r: '$feedback.reason' }, n: { $sum: 1 } } },
    ]).toArray(),
    auditCol().countDocuments({ org, kind: 'question', at: { $gte: since } }),
    missesCol().aggregate<{ _id: string; n: number }>([
      { $match: { org, at: { $gte: since } } }, { $unwind: '$reasons' }, { $group: { _id: '$reasons', n: { $sum: 1 } } }, { $sort: { n: -1 } },
    ]).toArray(),
  ]);
  const up = votes.filter((v) => v._id.v === 'up').reduce((s, v) => s + v.n, 0);
  const down = votes.filter((v) => v._id.v === 'down').reduce((s, v) => s + v.n, 0);
  const downReasons = votes.filter((v) => v._id.v === 'down').map((v) => ({ reason: v._id.r ?? 'none', count: v.n })).sort((a, b) => b.count - a.count);
  const misses = await missesCol().countDocuments({ org, at: { $gte: since } });
  return { days, questions, up, down, downReasons, misses, missReasons: missReasons.map((m) => ({ reason: m._id, count: m.n })) };
}

// —— Using approved lessons ——

type Kept = { lesson: SuwiLesson; words: Set<string>[] };
const kept = new Map<string, { until: number; lessons: Kept[] }>();
const CACHE_MS = 60_000;

/** A company's approved lessons, kept a minute in this process (an edit here forgets them at once). */
export async function approvedLessons(org: string): Promise<Kept[]> {
  const hit = kept.get(org);
  if (hit && hit.until > Date.now()) return hit.lessons;
  const rows = await lessonsCol().find({ org, status: 'approved' }).sort({ missCount: -1 }).limit(300).toArray();
  const lessons = rows.map((lesson) => ({ lesson, words: wordsOfLesson(lesson) }));
  kept.set(org, { until: Date.now() + CACHE_MS, lessons });
  return lessons;
}
export function forgetLessons(org: string): void { kept.delete(org); }

/**
 * May this person be answered with this lesson? Never for a role it excludes (manager = team scope,
 * HR without payroll, HR without the tool's page), and never when its tool isn't theirs to use.
 */
export function lessonUsableFor(ctx: SuwiContext, l: Pick<SuwiLesson, 'notAllowed' | 'tool' | 'route'>): boolean {
  if (l.notAllowed?.manager && teamScoped(ctx.user)) return false;
  if (l.notAllowed?.hrNoPayroll && !ctx.payroll) return false;
  if (l.tool) {
    const t = toolByName(l.tool);
    if (!t || !toolAllowed(ctx, t)) return false;
  } else if (l.route === 'tool') return false;
  else if (l.notAllowed?.hrNoTab && !hasAllDashboardTabs(ctx.user)) return false;
  return true;
}

/** The approved lessons this person may be helped by, best fit first, with how well each fits. */
export async function lessonsFitting(ctx: SuwiContext, question: string, min: number): Promise<{ lesson: SuwiLesson; fit: number; example: string }[]> {
  const words = questionWords(question);
  if (!words.size) return [];
  const all = await approvedLessons(ctx.org).catch(() => [] as Kept[]);
  const out: { lesson: SuwiLesson; fit: number; example: string }[] = [];
  for (const k of all) {
    if (!lessonUsableFor(ctx, k.lesson)) continue;
    let fit = 0; let at = 0;
    k.words.forEach((w, i) => { const s = overlap(words, w); if (s > fit) { fit = s; at = i; } });
    if (fit >= min) out.push({ lesson: k.lesson, fit, example: [k.lesson.questionPattern, ...k.lesson.examples][at] ?? k.lesson.questionPattern });
  }
  return out.sort((a, b) => b.fit - a.fit);
}

/** Up to five "question → tool(args)" lines for the router, from lessons that fit; only tools it was offered. */
export async function lessonHints(ctx: SuwiContext, question: string, offered: SuwiTool[], limit = 5): Promise<string[]> {
  const names = new Set(offered.map((t) => t.name));
  const lines: string[] = [];
  for (const { lesson: l, example } of await lessonsFitting(ctx, question, HINT_MIN)) {
    const q = JSON.stringify(example);
    if (l.route === 'decline') lines.push(`${q} → calls [] (Suwi doesn't do this; say so and offer the nearest thing)`);
    else if (l.tool && names.has(l.tool)) lines.push(`${q} → ${l.tool}(${JSON.stringify(l.args ?? {})})`);
    if (lines.length >= limit) break;
  }
  return lines;
}

/** A fixed reply is plain text: no placeholders left to fill. */
const FILLED = (s: string) => !/[{<][a-z_ ]{2,30}[}>]/i.test(s);

/** A help or decline lesson that fits this question closely, with its fixed reply: answered with no model. */
export async function lessonInstant(ctx: SuwiContext, question: string): Promise<{ lesson: SuwiLesson; text: string } | null> {
  if (questionWords(question).size < 2) return null;
  const best = (await lessonsFitting(ctx, question, INSTANT_MIN)).find(({ lesson: l }) => (l.route === 'help' || l.route === 'decline') && l.reply && FILLED(l.reply));
  return best ? { lesson: best.lesson, text: best.lesson.reply! } : null;
}
