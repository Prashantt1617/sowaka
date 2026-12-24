import { ObjectId } from 'mongodb';
/**
 * /suwi: ask a question, confirm / cancel / undo a prepared action, and the
 * company's Suwi settings and activity. Dashboard users only; what each person
 * can reach is decided per tool by the same tab rules as the rest of the API.
 */
import { randomUUID } from 'node:crypto';
import { NextFunction, Request, Response, Router } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import { requireDashboardAccess } from '../middleware/admin.middleware';
import { refuseTeamScope } from '../middleware/team-scope.middleware';
import { users } from '../config/db';
import { logger } from '../utils/logger';
import { askSuwi } from './agent';
import { noteOnTask } from './openTask';
import { isNoteKind, KIND_LABEL, MAX_NOTE_CHARS, mayEditNote, NOTE_KINDS, notesCol, notesFor, noteView, SuwiNote } from './notes';
import { cancelProposal, confirmProposal, undoProposal } from './proposals';
import { openSuwiExport } from '../services/s3-receipt.service';
import { auditCol, proposalsCol, LEVEL_LABEL, saveSettings, settingsFor, spentThisMonthUsd } from './store';
import { llmConfigured, SUWI_MODEL, SUWI_PROVIDER } from './llm';
import { allTools, SUWI_AREAS } from './tools';
import { INSIGHT_KINDS, INSIGHT_ROUTE, InsightKind, insightFor, mayRead } from './insight';
import { feedbackStats, listLessons, reviewLesson } from './lessons';
import { flagThumbsDown } from './misses';
import { suwiAppOn } from '../services/suwi-app';

export const suwiRouter = Router();
// Managers (team scope) may ask and answer their own cards (25 Nov 2026, HR: "enable Suwi for the managers'
// dashboard"); their tools see their own team only (tools.ts TEAM_TOOLS). Settings, activity, timings and insights
// stay HR's.
const MANAGER_SUWI = /^\/(ask(\/[^/]+)?|feedback|actions\/[^/]+\/(confirm|cancel|undo))\/?$/;
suwiRouter.use(requireAuth, requireDashboardAccess, (req, res, next) => (MANAGER_SUWI.test(req.path) ? next() : refuseTeamScope(req, res, next)));

const me = (req: Request) => req.auth!.user!;
const fail = (res: Response, e: unknown, next: NextFunction) => {
  const code = (e as { statusCode?: number }).statusCode;
  if (code) { res.status(code).json({ success: false, message: (e as Error).message }); return; }
  next(e);
};

/**
 * A question that takes longer than FIRST_WAIT_MS is answered with a ticket
 * (202, `pending`), and the panel asks for the answer with GET /ask/:id until
 * it is ready. No proxy in between then holds one request open long enough to
 * cut it (CloudFront gives up on an answer after 60 s); a quick question is
 * answered in one go, as before. Tickets live in this process for 10 minutes.
 */
type AskJob = { userId: string; at: number; answer?: unknown; error?: unknown; checking?: string; partial?: string };
const askJobs = new Map<string, AskJob>();
/**
 * A few seconds, not twenty: a slower answer gets its ticket early so the panel can show what Suwi is
 * checking ("Attendance for 17 Nov") while it works, instead of a bare spinner. The model's reply is
 * not streamed (llm.ts makes one request per round), so progress is per tool, not per word.
 */
const FIRST_WAIT_MS = 1_200;
const JOB_TTL_MS = 10 * 60_000;
const failed = (e: unknown) => {
  const code = (e as { statusCode?: number }).statusCode;
  return code ? { status: code, message: (e as Error).message } : { status: 500, message: 'Suwi could not answer just now. Try again in a moment.' };
};

suwiRouter.post('/ask', async (req, res, next) => {
  const u = me(req);
  // Asked from the app (mobile-app/lib/features/suwi sends client: 'app'): only where Suwi in the app is on
  // for this company or this person. One small read, on the app's questions alone.
  if ((req.body as { client?: unknown } | undefined)?.client === 'app' && !(await suwiAppOn(u).catch(() => false))) {
    res.status(403).json({ success: false, message: 'Suwi is not switched on in the app for you yet.' });
    return;
  }
  const job: AskJob = { userId: u.userId, at: Date.now() };
  // The asker's own sign-in goes along: dashboard_api (tools/guides.ts) reads the dashboard's data with it, so the API's access rules apply unchanged.
  const run = askSuwi(u, req.body ?? {}, (checking) => { job.checking = checking; }, (partial) => { job.partial = partial; }, { apiAuth: req.header('authorization') ?? undefined }).then(
    (answer) => { job.answer = answer; },
    (e: unknown) => { job.error = e; },
  );
  let timer: NodeJS.Timeout | undefined;
  const done = await Promise.race([run.then(() => true), new Promise<boolean>((r) => { timer = setTimeout(() => r(false), FIRST_WAIT_MS); })]);
  clearTimeout(timer);
  if (done) {
    if (job.error !== undefined) { fail(res, job.error, next); return; }
    res.json({ success: true, answer: job.answer });
    return;
  }
  for (const [id, j] of askJobs) if (Date.now() - j.at > JOB_TTL_MS) askJobs.delete(id);
  const id = randomUUID();
  askJobs.set(id, job);
  // Logged here, since nobody may come back for it.
  void run.then(() => { if (job.error !== undefined && !(job.error as { statusCode?: number }).statusCode) logger.error('Suwi answer failed', { userId: u.userId }, job.error); });
  res.status(202).json({ success: true, pending: id, ...(job.checking ? { checking: job.checking } : {}), ...(job.partial ? { partial: job.partial } : {}) });
});

suwiRouter.get('/ask/:id', (req, res) => {
  const id = String(req.params.id);
  const job = askJobs.get(id);
  if (!job || job.userId !== me(req).userId) { res.status(404).json({ success: false, message: 'That answer is no longer here. Ask again.' }); return; }
  if (job.answer !== undefined) { askJobs.delete(id); res.json({ success: true, answer: job.answer }); return; }
  if (job.error !== undefined) { askJobs.delete(id); const f = failed(job.error); res.status(f.status).json({ success: false, message: f.message }); return; }
  res.json({ success: true, pending: id, ...(job.checking ? { checking: job.checking } : {}), ...(job.partial ? { partial: job.partial } : {}) });
});

/**
 * How long the last questions took (dashboard admins only): total, time to the first words, each
 * model round, each tool, and how it was answered (instant, model, or a kept answer).
 */
/**
 * How long each Suwi question took (dashboard admins, this company only): newest first, in pages of up
 * to 200 (`before` = the last row's `at`). Filters: `path` (instant, cache, prepared, planner, router,
 * model), `slowMs` (only answers that took at least this long), `userId`, `q` (words in the question).
 */
suwiRouter.get('/timings', async (req, res, next) => {
  try {
    const u = me(req);
    if (u.dashboardAdmin !== true) { res.status(403).json({ success: false, message: 'Only a dashboard admin can see Suwi timings' }); return; }
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const filter: Record<string, unknown> = { org: u.org, kind: 'question' };
    const before = typeof req.query.before === 'string' ? new Date(req.query.before) : null;
    if (before && !Number.isNaN(before.getTime())) filter.at = { $lt: before };
    const path = typeof req.query.path === 'string' ? req.query.path : '';
    if (path) filter['timing.path'] = path === 'old' ? { $exists: false } : path;
    const slowMs = Number(req.query.slowMs);
    if (Number.isFinite(slowMs) && slowMs > 0) filter['timing.totalMs'] = { $gte: slowMs };
    if (typeof req.query.userId === 'string' && req.query.userId) filter.userId = req.query.userId;
    if (typeof req.query.q === 'string' && req.query.q.trim()) filter.question = { $regex: req.query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 80), $options: 'i' };
    const rows = await auditCol().find(filter as never).sort({ at: -1 }).limit(limit + 1).toArray();
    const page = rows.slice(0, limit);
    const ids = [...new Set(page.map((r) => r.userId).filter(Boolean))];
    const names = new Map((await users().find({ org: u.org, userId: { $in: ids } } as never).project({ _id: 0, userId: 1, name: 1 }).toArray()).map((x) => [x.userId as string, x.name as string]));
    res.json({
      success: true,
      next: rows.length > limit ? page[page.length - 1].at.toISOString() : null,
      timings: page.map((r) => {
        const t = (r as { timing?: { path?: string; totalMs?: number; firstTextMs?: number; rounds?: unknown[]; writer?: string; mode?: string; live?: boolean } }).timing;
        return {
          at: r.at.toISOString(), userId: r.userId, user: names.get(r.userId) ?? null, page: (r as { page?: string }).page ?? null,
          question: String(r.question ?? '').slice(0, 200), status: r.status ?? null,
          path: t?.path ?? null, totalMs: t?.totalMs ?? null, firstTextMs: t?.firstTextMs ?? null, rounds: t?.rounds ?? null,
          writer: t?.writer ?? null, mode: t?.mode ?? null, live: t?.live ?? null,
          tools: (r.tools ?? []).map((x) => ({ name: x.name, label: x.label, ms: x.ms, ok: x.ok !== false, ...((x as { timedOut?: boolean }).timedOut ? { timedOut: true } : {}), ...((x as { memo?: boolean }).memo ? { memo: true } : {}) })),
          tokens: (r as { tokens?: unknown }).tokens ?? null, costUsd: (r as { costUsd?: number }).costUsd ?? null,
        };
      }),
    });
  } catch (e) { fail(res, e, next); }
});

/**
 * 👍 / 👎 on one answer (the learning loop, "Suwi Upgrade Plan" 30 Nov 2026): saved on the answer's own
 * activity row, by the person who asked only. A 👎 may say why: wrong, incomplete, too long, couldn't do it.
 */
const FEEDBACK_REASONS = new Set(['wrong', 'incomplete', 'too_long', 'cant_do', 'other']);
suwiRouter.post('/feedback', async (req, res, next) => {
  try {
    const u = me(req);
    const id = String(req.body?.id ?? '');
    const vote = req.body?.vote === 'up' ? 'up' : req.body?.vote === 'down' ? 'down' : null;
    if (!ObjectId.isValid(id) || !vote) { res.status(400).json({ success: false, message: 'Say which answer, and up or down' }); return; }
    const reason = typeof req.body?.reason === 'string' && FEEDBACK_REASONS.has(req.body.reason) ? req.body.reason : undefined;
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 500) : '';
    const r = await auditCol().updateOne(
      { _id: new ObjectId(id), org: u.org, userId: u.userId, kind: 'question' } as never,
      { $set: { feedback: { vote, ...(reason ? { reason } : {}), ...(note ? { note } : {}), at: new Date() } } } as never,
    );
    if (!r.matchedCount) { res.status(404).json({ success: false, message: 'That answer is no longer here' }); return; }
    // A 👎 is a miss straight away (misses.ts), so Suwi › Lessons counts it before the nightly scan.
    if (vote === 'down') void flagThumbsDown(u.org!, id, reason).catch((err: unknown) => logger.warn('Suwi miss not recorded', { error: (err as Error).message }));
    res.json({ success: true });
  } catch (e) { fail(res, e, next); }
});

/**
 * Suwi › Lessons (dashboard admins, this company only): what Suwi drafted from its misses each night,
 * waiting for approval (`status` draft, approved or rejected; all when left out), with the last 7 days'
 * 👍 / 👎 and misses, and the tool names an edit may pick from.
 */
/**
 * Suwi › Memory: the notes Suwi follows at this company (notes.ts). Everyone with the page sees the company's notes
 * and their own; a dashboard admin may add, change and remove the company's, anyone their own. Every change is
 * recorded in Suwi's activity as a settings row.
 */
suwiRouter.get('/notes', async (req, res, next) => {
  try {
    const u = me(req);
    const notes = await notesFor({ org: u.org!, userId: u.userId });
    res.json({ success: true, notes: notes.map((n) => noteView(n, u)), canAddForEveryone: u.dashboardAdmin === true, kinds: NOTE_KINDS.map((k) => ({ key: k, label: KIND_LABEL[k] })) });
  } catch (e) { fail(res, e, next); }
});
const noteText = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, MAX_NOTE_CHARS) : '');
suwiRouter.post('/notes', async (req, res, next) => {
  try {
    const u = me(req);
    const text = noteText(req.body?.text);
    if (text.length < 8) { res.status(400).json({ success: false, message: 'Write the note in one plain sentence.' }); return; }
    const forEveryone = req.body?.for === 'everyone';
    if (forEveryone && u.dashboardAdmin !== true) { res.status(403).json({ success: false, message: 'Only a dashboard admin can add a note for everyone.' }); return; }
    const note: SuwiNote = { org: u.org!, text, kind: isNoteKind(req.body?.kind) ? req.body.kind : 'rule', scope: forEveryone ? 'company' : 'person', userId: u.userId, byName: u.name, at: new Date(), source: 'page' };
    const r = await notesCol().insertOne(note);
    await auditCol().insertOne({ org: u.org!, userId: u.userId, kind: 'settings', at: new Date(), answer: `Suwi memory: added "${text}"${forEveryone ? ' for everyone' : ' for themselves'}` });
    res.json({ success: true, note: noteView({ ...note, _id: r.insertedId }, u) });
  } catch (e) { fail(res, e, next); }
});
suwiRouter.patch('/notes/:id', async (req, res, next) => {
  try {
    const u = me(req);
    const id = String(req.params.id);
    const n = ObjectId.isValid(id) ? await notesCol().findOne({ _id: new ObjectId(id), org: u.org! }) : null;
    if (!n) { res.status(404).json({ success: false, message: 'That note is gone.' }); return; }
    if (!mayEditNote(n, u)) { res.status(403).json({ success: false, message: n.scope === 'company' ? 'Only a dashboard admin can change a note that is for everyone.' : 'That note belongs to someone else.' }); return; }
    const text = req.body?.text === undefined ? n.text : noteText(req.body.text);
    if (text.length < 8) { res.status(400).json({ success: false, message: 'Write the note in one plain sentence.' }); return; }
    const kind = isNoteKind(req.body?.kind) ? req.body.kind : n.kind;
    const set = { text, ...(kind ? { kind } : {}), reviewedAt: new Date(), reviewedByName: u.name };
    await notesCol().updateOne({ _id: n._id }, { $set: set });
    if (text !== n.text) await auditCol().insertOne({ org: u.org!, userId: u.userId, kind: 'settings', at: new Date(), answer: `Suwi memory: changed "${n.text}" to "${text}"` });
    res.json({ success: true, note: noteView({ ...n, ...set }, u) });
  } catch (e) { fail(res, e, next); }
});
suwiRouter.delete('/notes/:id', async (req, res, next) => {
  try {
    const u = me(req);
    const id = String(req.params.id);
    const n = ObjectId.isValid(id) ? await notesCol().findOne({ _id: new ObjectId(id), org: u.org! }) : null;
    if (!n) { res.status(404).json({ success: false, message: 'That note is gone.' }); return; }
    if (!mayEditNote(n, u)) { res.status(403).json({ success: false, message: n.scope === 'company' ? 'Only a dashboard admin can remove a note that is for everyone.' : 'That note belongs to someone else.' }); return; }
    await notesCol().deleteOne({ _id: n._id });
    await auditCol().insertOne({ org: u.org!, userId: u.userId, kind: 'settings', at: new Date(), answer: `Suwi memory: removed "${n.text}"` });
    res.json({ success: true });
  } catch (e) { fail(res, e, next); }
});

suwiRouter.get('/lessons', async (req, res, next) => {
  try {
    const u = me(req);
    if (u.dashboardAdmin !== true) { res.status(403).json({ success: false, message: 'Only a dashboard admin can see Suwi lessons' }); return; }
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const [lessons, stats] = await Promise.all([listLessons(u.org!, status), feedbackStats(u.org!, 7)]);
    res.json({ success: true, lessons, stats, tools: allTools().map((t) => ({ name: t.name, area: t.area })) });
  } catch (e) { fail(res, e, next); }
});

/** Approve, reject or edit one lesson: `{ status?: 'approved' | 'rejected' | 'draft', edits?: {...} }`. Takes effect within a minute. */
suwiRouter.patch('/lessons/:id', async (req, res, next) => {
  try {
    const u = me(req);
    if (u.dashboardAdmin !== true) { res.status(403).json({ success: false, message: 'Only a dashboard admin can change Suwi lessons' }); return; }
    res.json({ success: true, lesson: await reviewLesson(u.org!, u.userId, String(req.params.id), req.body ?? {}) });
  } catch (e) { fail(res, e, next); }
});

/**
 * A file Suwi made (the bills zip), streamed through the API so the panel can show progress and save it
 * in the chat. Only from the asker's own company folder, and only for the person who asked for it.
 */
suwiRouter.get('/exports/:id/:name', async (req, res, next) => {
  try {
    const u = me(req);
    const id = String(req.params.id);
    const name = String(req.params.name);
    if (!/^[0-9a-f-]{36}$/.test(id) || !/^[\w.\- ]{1,120}$/.test(name)) { res.status(400).json({ success: false, message: 'That file name is not valid' }); return; }
    const key = `suwi-exports/${String(u.org).replace(/[^\w-]/g, '_')}/${id}/${name}`;
    const file = await openSuwiExport(key).catch(() => null);
    if (!file?.body) { res.status(404).json({ success: false, message: 'That download has expired. Ask Suwi again for a fresh one.' }); return; }
    if (file.madeBy && file.madeBy !== u.userId) { res.status(403).json({ success: false, message: 'This download was made for someone else' }); return; }
    res.setHeader('Content-Type', file.contentType || 'application/zip');
    if (file.size) res.setHeader('Content-Length', String(file.size));
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    file.body.on('error', (e) => { res.destroy(e as Error); });
    file.body.pipe(res);
  } catch (e) { fail(res, e, next); }
});

suwiRouter.post('/actions/:id/confirm', async (req, res, next) => {
  try {
    const action = await confirmProposal(me(req).userId, me(req).org!, String(req.params.id), req.body?.typed);
    // Deciding claims changes only the waiting requests: the write hook patches Suwi's company bundle instead of reading it all again.
    if (action.kind === 'approve_claims') res.locals.suwiRequestsOnly = true;
    // What the save amounts to, from the record itself: in force now, or saved to start on a later day.
    const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    const from = typeof action.effectiveFrom === 'string' ? action.effectiveFrom.slice(0, 10) : '';
    const outcome: 'applied' | 'scheduled' = /^\d{4}-\d{2}-\d{2}$/.test(from) && from > today ? 'scheduled' : 'applied';
    // The chat's open task hears what became of its card, so the next message carries on knowing it.
    await noteOnTask(me(req).org!, me(req).userId, `HR confirmed "${action.title}": ${outcome}${outcome === 'scheduled' ? ` from ${from}` : ''}${action.message ? ` (${String(action.message).slice(0, 200)})` : ''}`).catch(() => undefined);
    res.json({ success: true, action: { ...action, outcome } });
  } catch (e) {
    // A save the service refused: the open task hears that too ("needs attention"), with the reason.
    await noteOnTask(me(req).org!, me(req).userId, `HR pressed Confirm on a card and it was not saved: ${(e as Error).message?.slice(0, 200)}`).catch(() => undefined);
    fail(res, e, next);
  }
});
suwiRouter.post('/actions/:id/cancel', async (req, res, next) => {
  try {
    const out = await cancelProposal(me(req).userId, me(req).org!, String(req.params.id));
    await noteOnTask(me(req).org!, me(req).userId, 'HR cancelled a card instead of confirming it').catch(() => undefined);
    res.json({ success: true, ...out });
  } catch (e) { fail(res, e, next); }
});
suwiRouter.post('/actions/:id/undo', async (req, res, next) => {
  try {
    const action = await undoProposal(me(req).userId, me(req).org!, String(req.params.id));
    await noteOnTask(me(req).org!, me(req).userId, `HR undid "${(action as { title?: string }).title ?? 'a change'}"`).catch(() => undefined);
    res.json({ success: true, action });
  } catch (e) { fail(res, e, next); }
});

/**
 * The checks on one pending request or claim, for the box at the top of its
 * drawer. Null when the area is set to "Answer only", the request isn't this
 * company's, or this person can't see that page: the box then hides itself.
 */
suwiRouter.get('/insight/:kind/:id', async (req, res, next) => {
  try {
    const u = me(req);
    const kind = String(req.params.kind) as InsightKind;
    if (!INSIGHT_KINDS.includes(kind)) { res.status(404).json({ success: false, message: 'Unknown request kind' }); return; }
    const s = await settingsFor(u.org!);
    const level = s.levels[kind === 'claim' ? 'claims' : 'requests'];
    if (!s.enabled || level === 'answer' || !mayRead(u, INSIGHT_ROUTE[kind])) { res.json({ success: true, insight: null }); return; }
    const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    res.json({ success: true, insight: await insightFor(u.org!, today, kind, String(req.params.id), u.userId) });
  } catch (e) { fail(res, e, next); }
});

/** Settings → Suwi: everyone with dashboard access can read; only an admin changes it. */
suwiRouter.get('/settings', async (req, res, next) => {
  try {
    const org = me(req).org!;
    const [s, spent] = await Promise.all([settingsFor(org), spentThisMonthUsd(org)]);
    res.json({
      success: true,
      settings: { enabled: s.enabled, monthlyBudgetUsd: s.monthlyBudgetUsd, levels: s.levels, spentThisMonthUsd: Math.round(spent * 100) / 100 },
      areas: SUWI_AREAS, levelLabels: LEVEL_LABEL,
      service: { provider: SUWI_PROVIDER, model: SUWI_MODEL, ready: llmConfigured() },
      canEdit: me(req).dashboardAdmin === true,
    });
  } catch (e) { fail(res, e, next); }
});
suwiRouter.put('/settings', async (req, res, next) => {
  try {
    if (me(req).dashboardAdmin !== true) { res.status(403).json({ success: false, message: 'Only a dashboard admin can change Suwi settings' }); return; }
    const s = await saveSettings(me(req).org!, me(req).userId, req.body ?? {});
    res.json({ success: true, settings: { enabled: s.enabled, monthlyBudgetUsd: s.monthlyBudgetUsd, levels: s.levels } });
  } catch (e) { fail(res, e, next); }
});

/**
 * Suwi's prompt history: every question someone asked (not the morning digest or the import
 * summary, which nobody typed), newest first, with the full answer, whether it worked, the
 * checks it ran and what became of each action it prepared. Admins see everyone's, others
 * their own. Paged: `before` (an ISO time from the last row) and `limit` (up to 100).
 */
suwiRouter.get('/activity', async (req, res, next) => {
  try {
    const u = me(req);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const before = typeof req.query.before === 'string' && !Number.isNaN(Date.parse(req.query.before)) ? new Date(req.query.before) : null;
    const filter: Record<string, unknown> = {
      org: u.org, kind: 'question', page: { $nin: ['digest'] }, question: { $ne: 'Import risk summary' },
      ...(u.dashboardAdmin === true ? {} : { userId: u.userId }),
      ...(before ? { at: { $lt: before } } : {}),
    };
    const rows = await auditCol().find(filter as never).sort({ at: -1 }).limit(limit + 1).toArray();
    const page = rows.slice(0, limit);
    const names = new Map((await users().find({ userId: { $in: [...new Set(page.map((r) => r.userId))] } }, { projection: { _id: 0, userId: 1, name: 1 } }).toArray()).map((x) => [x.userId, x.name]));
    const ids = page.flatMap((r) => r.proposalIds ?? []).filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
    const props = new Map((ids.length ? await proposalsCol().find({ _id: { $in: ids } }, { projection: { title: 1, status: 1, message: 1 } }).toArray() : [])
      .map((p) => [String(p._id), { title: p.title, status: p.status, message: p.message ?? null }]));
    res.json({
      success: true,
      activity: page.map((r) => ({
        id: String(r._id), at: r.at.toISOString(), who: names.get(r.userId) ?? 'Someone', kind: r.kind, page: r.page ?? null,
        // Answers were kept to their first 4,000 characters before 12 Nov 2026.
        prompt: r.question ?? '', response: r.answer ?? null,
        // Rows from before statuses were kept were all answered (failures were not recorded then).
        status: r.status ?? (r.answer ? 'answered' : 'failed'), error: r.error ?? null,
        attachment: r.attachment?.name ?? null,
        checks: (r.tools ?? []).map((t) => ({ label: t.label, ok: t.ok })),
        actions: (r.proposalIds ?? []).map((id) => props.get(id)).filter(Boolean),
        costUsd: r.costUsd ?? null,
      })),
      nextBefore: rows.length > limit ? page[page.length - 1].at.toISOString() : null,
    });
  } catch (e) { fail(res, e, next); }
});
