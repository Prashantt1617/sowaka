// Suwi about itself (30 Nov 2026, Playbook: suwi-activity, suwi-timings, suwi-was-wrong). Dashboard admins
// only, their own company, from the same activity rows the Suwi › Activity and Response times pages read
// (GET /suwi/activity, GET /suwi/timings in suwi/routes.ts). suwi_feedback is the panel's 👎, POST
// /suwi/feedback: it marks the asker's previous answer (their own row only) and records it as a miss.
import { ObjectId } from 'mongodb';
import { users } from '../../config/db';
import { auditCol, proposalsCol } from '../store';
import { flagThumbsDown } from '../misses';
import { defineTools, num, str, SuwiContext, ToolOutput } from '../tools';

const adminOnly = (ctx: SuwiContext): ToolOutput | null =>
  ctx.user.dashboardAdmin === true ? null : { data: { available: false, message: 'Only a dashboard admin can see Suwi\'s activity and timings. Your own questions are on the panel.' } };
const since = (days: number) => new Date(Date.now() - days * 86_400_000);
const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const pct = (sorted: number[], p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0);

defineTools({
  name: 'suwi_activity',
  area: 'settings',
  label: (i) => `Suwi activity, last ${num(i.days, 7, 1, 90)} days`,
  description: 'What Suwi was asked in this company and what it did (dashboard admins): questions, failures, cards prepared, confirmed and undone, by person, and the latest changes made through Suwi. days (default 7).',
  input_schema: { type: 'object', properties: { days: { type: 'number' } } },
  api: { method: 'GET', path: '/suwi/activity' },
  async run(ctx, i) {
    const no = adminOnly(ctx);
    if (no) return no;
    const days = num(i.days, 7, 1, 90);
    const rows = await auditCol().find({ org: ctx.org, kind: 'question', page: { $nin: ['digest'] }, question: { $ne: 'Import risk summary' }, at: { $gte: since(days) } } as never, { projection: { userId: 1, at: 1, status: 1, answer: 1, question: 1, proposalIds: 1 } }).sort({ at: -1 }).limit(5000).toArray();
    const ids = rows.flatMap((r) => r.proposalIds ?? []).filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
    const props = ids.length ? await proposalsCol().find({ _id: { $in: ids } }, { projection: { title: 1, status: 1, decidedAt: 1, userId: 1 } }).toArray() : [];
    const names = new Map((await users().find({ userId: { $in: [...new Set([...rows.map((r) => r.userId), ...props.map((p) => p.userId)])] } }, { projection: { _id: 0, userId: 1, name: 1 } }).toArray()).map((x) => [x.userId, x.name]));
    const byWho = new Map<string, number>();
    for (const r of rows) byWho.set(r.userId, (byWho.get(r.userId) ?? 0) + 1);
    const count = (s: string) => props.filter((p) => p.status === s).length;
    const changes = props.filter((p) => p.status === 'done' || p.status === 'undone').sort((a, b) => +(b.decidedAt ?? 0) - +(a.decidedAt ?? 0));
    return {
      data: {
        days, questions: rows.length, failed: rows.filter((r) => (r.status ?? (r.answer ? 'answered' : 'failed')) === 'failed').length,
        cards: props.length, confirmed: count('done') + count('undone'), undone: count('undone'), cancelled: count('cancelled'), expired: count('expired'), stillWaiting: count('pending'),
        byPerson: [...byWho.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([u, n]) => ({ who: names.get(u) ?? 'Someone', questions: n })),
        lastChange: changes[0] ? { title: changes[0].title, by: names.get(changes[0].userId) ?? 'Someone', status: changes[0].status } : null,
      },
      tables: changes.length ? [{ title: 'Changes made through Suwi', columns: ['When', 'Who', 'What', 'Now'], rows: changes.slice(0, 25).map((p) => [p.decidedAt ? new Date(p.decidedAt).toISOString().slice(0, 16).replace('T', ' ') : '', names.get(p.userId) ?? 'Someone', p.title, p.status === 'undone' ? 'Undone' : 'Done']) }] : [],
      links: [{ label: 'Open Suwi activity', view: 'suwi' }],
    };
  },
}, {
  name: 'suwi_timings',
  area: 'settings',
  label: (i) => `Suwi response times, last ${num(i.days, 7, 1, 30)} days`,
  description: 'How fast Suwi answers in this company (dashboard admins): typical and slow answer times, how many went over slowSeconds (default 30), by answer path, the slowest questions and the slowest lookups. days (default 7).',
  input_schema: { type: 'object', properties: { days: { type: 'number' }, slowSeconds: { type: 'number' } } },
  api: { method: 'GET', path: '/suwi/timings' },
  async run(ctx, i) {
    const no = adminOnly(ctx);
    if (no) return no;
    const days = num(i.days, 7, 1, 30);
    const slowMs = num(i.slowSeconds, 30, 1, 600) * 1000;
    const rows = await auditCol().find({ org: ctx.org, kind: 'question', at: { $gte: since(days) }, 'timing.totalMs': { $exists: true } } as never, { projection: { question: 1, at: 1, timing: 1, tools: 1 } }).sort({ at: -1 }).limit(5000).toArray();
    const t = (r: (typeof rows)[number]) => (r as { timing?: { totalMs?: number; path?: string } }).timing ?? {};
    const all = rows.map((r) => t(r).totalMs ?? 0).sort((a, b) => a - b);
    if (!all.length) return { data: { days, answers: 0, message: 'No timed answers in that period.' } };
    const paths = new Map<string, number[]>();
    for (const r of rows) { const k = t(r).path ?? 'other'; paths.set(k, [...(paths.get(k) ?? []), t(r).totalMs ?? 0]); }
    const toolMs = new Map<string, number[]>();
    for (const r of rows) for (const x of r.tools ?? []) if (typeof x.ms === 'number') toolMs.set(x.name, [...(toolMs.get(x.name) ?? []), x.ms]);
    const slow = rows.filter((r) => (t(r).totalMs ?? 0) >= slowMs).sort((a, b) => (t(b).totalMs ?? 0) - (t(a).totalMs ?? 0));
    return {
      data: {
        days, answers: all.length, typical: secs(pct(all, 0.5)), p90: secs(pct(all, 0.9)), slowest: secs(all[all.length - 1]),
        overLimit: slow.length, limit: secs(slowMs),
        byPath: [...paths.entries()].map(([path, ms]) => { const s = ms.sort((a, b) => a - b); return { path, answers: s.length, typical: secs(pct(s, 0.5)) }; }).sort((a, b) => b.answers - a.answers),
        slowLookups: [...toolMs.entries()].map(([name, ms]) => { const s = ms.sort((a, b) => a - b); return { tool: name, runs: s.length, typical: secs(pct(s, 0.5)), p90: secs(pct(s, 0.9)) }; }).sort((a, b) => parseFloat(b.p90) - parseFloat(a.p90)).slice(0, 8),
      },
      tables: slow.length ? [{ title: `Answers over ${secs(slowMs)}`, columns: ['When', 'Question', 'Took', 'Path'], rows: slow.slice(0, 20).map((r) => [r.at.toISOString().slice(0, 16).replace('T', ' '), String(r.question ?? '').slice(0, 80), secs(t(r).totalMs ?? 0), t(r).path ?? '']) }] : [],
      links: [{ label: 'Open response times', view: 'suwitimings' }],
    };
  },
}, {
  name: 'suwi_feedback',
  noCache: true,
  area: 'settings',
  label: () => 'Noted: the last answer was wrong',
  description: 'When the person says Suwi\'s PREVIOUS answer was wrong, incomplete, too long or could not do it: marks that answer 👎 with the reason and their words, for the Sowaka team (Suwi › Lessons). reason: wrong, incomplete, too_long, cant_do, other; note: what was wrong, in their words. Then answer the question again properly if you can.',
  input_schema: { type: 'object', properties: { reason: { type: 'string', enum: ['wrong', 'incomplete', 'too_long', 'cant_do', 'other'] }, note: { type: 'string' } }, required: ['reason'] },
  api: { method: 'POST', path: '/suwi/feedback' },
  async run(ctx, i) {
    const last = await auditCol().find({ org: ctx.org, userId: ctx.userId, kind: 'question' } as never, { projection: { _id: 1, question: 1, feedback: 1 } }).sort({ at: -1 }).limit(1).next();
    if (!last?._id) return { data: { noted: false, message: 'There is no earlier answer of yours to mark.' } };
    const reason = ['wrong', 'incomplete', 'too_long', 'cant_do', 'other'].includes(str(i.reason)) ? str(i.reason) : 'other';
    const note = str(i.note, 500);
    await auditCol().updateOne({ _id: last._id, org: ctx.org, userId: ctx.userId } as never, { $set: { feedback: { vote: 'down', reason, ...(note ? { note } : {}), at: new Date() } } } as never);
    await flagThumbsDown(ctx.org, String(last._id), reason).catch(() => undefined);
    return { data: { noted: true, about: String(last.question ?? '').slice(0, 120), reason, message: 'Noted for the Sowaka team with that question and answer.' } };
  },
});
