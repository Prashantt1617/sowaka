// Performance: where the review cycle stands (which managers still have
// reviews to send), a KPI by month for a person or a team with the feedback
// texts behind it, and everything a manager needs to draft one person's review.
// Suwi reads scores and the words managers wrote; it never grades anyone
// itself. The one action here reminds managers, through the same notification
// the app's own Friday reminder uses.
import { subtreeOf } from '../../services/manager-scope';
import { feedbackRecords, users } from '../../config/db';
import { User } from '../../models/user.model';
import { cycleInfoFor, cycleWindow, previousPeriod } from '../../services/cycle';
import { cycleName, feedbackProgress } from '../../services/feedback-notifications.service';
import { assignedParametersFor } from '../../services/kpi.service';
import { notifyUsers } from '../../services/notification.service';
import { defineTools, listTable, num, str, SuwiContext, viewLink, teamScoped } from '../tools';
import { defineExecutor, propose } from '../proposals';

const ACTIVE = { lifecycleStatus: { $nin: ['offboarded', 'terminated'] } } as const;
const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// A department filter. "all", "company", "every team" and the like mean no filter: the whole company (18 Dec 2026,
// Convrse: "team wise summary?" came in as department "all" and matched nobody).
const depOf = (s: unknown) => {
  const d = norm(s).replace(/^the /, '');
  return /^((all|every|each|whole|entire)( the)?( of)?( the)? ?(company|org|organisation|organization|departments?|teams?|one|everyone)?|everyone|company|org|organisation|organization|departments?|teams?)$/.test(d) ? '' : d;
};
const isPeriod = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const round1 = (n: number) => Math.round(n * 10) / 10;
/** "4 Nov 2026" from YYYY-MM-DD. */
const dmy = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));

type Person = Pick<User, 'userId' | 'name' | 'designation' | 'department' | 'managerUserId' | 'org' | 'email' | 'lifecycleStatus'>;

async function roster(ctx: SuwiContext): Promise<Person[]> {
  return users().find({ org: ctx.org, ...ACTIVE } as never, { projection: { _id: 0, userId: 1, name: 1, designation: 1, department: 1, managerUserId: 1, org: 1, email: 1, lifecycleStatus: 1 } }).toArray();
}

/** Everyone under a manager (direct and indirect), the manager found by name, ID or a misspelling (people.ts). */
async function teamUnder(ctx: SuwiContext, manager: unknown, all: Person[]): Promise<Person[] & { lead?: string }> {
  const { findPerson, teamOf } = await import('./people');
  const lead = await findPerson(ctx, manager, all as never);
  return Object.assign(teamOf(lead.userId, all as never, true) as unknown as Person[], { lead: lead.name });
}

/** The live cycle, or the one asked for, with its first and last day. */
async function cycleOf(ctx: SuwiContext, period: unknown) {
  const live = await cycleInfoFor(ctx.org);
  const p = isPeriod(period) ? period : live.period;
  const w = cycleWindow(p, live.startDay);
  const start = w.start.toISOString().slice(0, 10);
  const lastDay = addDays(w.end.toISOString().slice(0, 10), -1);
  const daysLeft = Math.max(0, Math.round((Date.parse(`${lastDay}T00:00:00Z`) - Date.parse(`${ctx.today}T00:00:00Z`)) / 86_400_000));
  return { period: p, name: cycleName(p), start, lastDay, isLive: p === live.period, next: live.next, daysLeft };
}

/** Everyone with at least one active direct report, with where each stands this cycle. */
async function managersProgress(ctx: SuwiContext, period: string, all: Person[]) {
  const hasReports = new Set(all.map((u) => u.managerUserId).filter(Boolean) as string[]);
  const managers = all.filter((u) => hasReports.has(u.userId)).sort((a, b) => a.name.localeCompare(b.name));
  return Promise.all(managers.map(async (m) => {
    const { reports, done, pending } = await feedbackProgress(m as User, period);
    return { userId: m.userId, name: m.name, department: m.department ?? null, reports: reports.length, done: done.length, pending: pending.length, pendingFor: pending.map((p) => ({ userId: p.userId, name: p.name })) };
  }));
}

/**
 * Reviews of some people (optionally in some cycles), newest first, in the shape listAllFeedbackForAdmin gives,
 * read through the employeeUserId + period index (30 Nov 2026: a question about one person read every review the
 * company ever wrote and ran past the 3 s limit). The people come from the asker's roster, so a manager's stay
 * inside their team.
 */
export async function reviewsFor(ctx: SuwiContext, userIds: string[], periods?: string[], sentOnly = false) {
  if (!userIds.length) return [];
  const q: Record<string, unknown> = { employeeUserId: { $in: userIds } };
  if (periods?.length) q.period = { $in: periods };
  if (sentOnly) q.status = 'sent';
  const rows = await feedbackRecords().find(q as never).sort({ period: -1, updatedAt: -1 }).toArray();
  const ids = [...new Set(rows.flatMap((r) => [r.employeeUserId, r.managerUserId]).filter(Boolean))];
  const people = await users().find({ org: ctx.org, userId: { $in: ids } } as never, { projection: { _id: 0, userId: 1, name: 1, department: 1, designation: 1 } }).toArray();
  const byId = new Map(people.map((p) => [p.userId, p]));
  return rows.filter((r) => byId.has(r.employeeUserId)).map((r) => ({
    id: r._id.toHexString(), employeeUserId: r.employeeUserId, employeeName: byId.get(r.employeeUserId)?.name ?? 'Unknown',
    department: byId.get(r.employeeUserId)?.department ?? byId.get(r.employeeUserId)?.designation, managerUserId: r.managerUserId,
    managerName: byId.get(r.managerUserId)?.name, period: r.period, status: r.status, overallScore: r.overallScore, parameters: r.parameters,
    extra: r.extra, updatedAt: r.updatedAt?.toISOString?.() ?? undefined, sentAt: r.sentAt?.toISOString?.() ?? undefined,
  }));
}


/** The cycles from `to` back `count` steps, oldest first. */
function periodsBack(to: string, count: number): string[] {
  const out = [to];
  while (out.length < count) out.unshift(previousPeriod(out[0]));
  return out;
}

defineTools(
  {
    name: 'review_progress',
    area: 'performance',
    label: (i) => `Review progress for the ${isPeriod(i.period) ? i.period : 'current'} cycle`,
    description: 'Where the performance review cycle stands company-wide (for ONE named person\'s reviews use review_material): the cycle dates, and for each manager how many of their reports have a sent review and who is still pending. Use for "reviews pending", "which managers still have reviews to do", "how far is the cycle". Default is the cycle in progress; give period YYYY-MM for an earlier one.',
    input_schema: { type: 'object', properties: { period: { type: 'string', description: 'YYYY-MM cycle key' }, manager: { type: 'string', description: "Only this manager (name)" }, onlyPending: { type: 'boolean' } } },
    api: { method: 'GET', path: '/admin/feedback' },
    async run(ctx, i) {
      const cycle = await cycleOf(ctx, i.period);
      let all = await roster(ctx);
      // A manager (team scope) sees their own subtree only: themselves and the managers under them.
      if (teamScoped(ctx.user)) {
        const mine = await subtreeOf(ctx.org, ctx.userId);
        all = all.filter((p) => mine.has(p.userId));
      }
      let rows = await managersProgress(ctx, cycle.period, all);
      const mgr = norm(i.manager);
      if (mgr) {
        // The manager found the same way as everywhere else (a misspelling included); the exact text as a fallback.
        const found = await (await import('./people')).findPerson(ctx, i.manager).catch(() => null);
        rows = rows.filter((r) => (found ? norm(r.name) === norm(found.name) : norm(r.name).includes(mgr)));
      }
      if (i.onlyPending) rows = rows.filter((r) => r.pending > 0);
      rows.sort((a, b) => b.pending - a.pending || a.name.localeCompare(b.name));
      const totals = rows.reduce((t, r) => ({ reviewsDue: t.reviewsDue + r.reports, done: t.done + r.done, pending: t.pending + r.pending }), { reviewsDue: 0, done: 0, pending: 0 });
      const table = listTable(`Reviews by manager · ${cycle.name}`, rows, [['Manager', (r) => r.name], ['Reports', (r) => r.reports], ['Sent', (r) => r.done], ['Pending', (r) => r.pending], ['Pending for', (r) => r.pendingFor.map((p) => p.name).join(', ')]], viewLink('Performance Reviews', 'feedback'));
      return {
        ...(table ? { tables: [table] } : {}),
        data: {
          ...(table ? { shownToHr: `HR sees all ${rows.length} managers in the table under your answer: give the totals and anything notable, do not list the managers.` } : {}),
          cycle: { period: cycle.period, name: cycle.name, start: cycle.start, lastDay: cycle.lastDay, daysLeft: cycle.isLive ? cycle.daysLeft : 0, isLive: cycle.isLive },
          totals: { managers: rows.length, managersWithPending: rows.filter((r) => r.pending > 0).length, ...totals },
          managers: rows.slice(0, 40).map((r) => ({ ...r, pendingFor: r.pendingFor.slice(0, 8).map((p) => p.name), morePending: Math.max(0, r.pendingFor.length - 8) })),
          note: rows.length > 40 ? `Showing 40 of ${rows.length} managers` : undefined,
        },
        links: [{ label: 'Open feedback', view: 'feedback' }, { label: 'Open review cycle', view: 'cycle' }],
      };
    },
  },
  {
    name: 'kpi_trend',
    area: 'performance',
    // Reads every sent review of the cycles asked: more than the usual 3 s at Convrse's size.
    timeoutMs: 8000,
    label: (i) => `${i.parameter ? `KPI "${i.parameter}"` : 'Overall review score'} by cycle${i.department ? ` for ${i.department}` : i.manager ? ` for ${i.manager}'s team` : ''}`,
    description: "One KPI parameter (or the overall score when no parameter is given) by review cycle for one person (userId or name), a department, a manager's team (manager name) or the whole company: the average score each cycle, how many reviews it rests on, the change between cycles, and the feedback texts managers wrote on it. Sent reviews only. Default: the last 6 cycles. Report the texts' themes without judging anyone.",
    input_schema: {
      type: 'object',
      properties: {
        parameter: { type: 'string', description: 'KPI parameter name, e.g. "Communication"; omit for the overall score' },
        userId: { type: 'string' }, department: { type: 'string' }, manager: { type: 'string', description: "Manager's name: everyone under them (direct and indirect reports)" },
        to: { type: 'string', description: 'Latest cycle YYYY-MM (default: the cycle in progress)' }, cycles: { type: 'number', description: 'How many cycles back, default 6, max 12' },
      },
    },
    api: { method: 'GET', path: '/admin/feedback' },
    async run(ctx, i) {
      const live = await cycleOf(ctx, undefined);
      const periods = periodsBack(isPeriod(i.to) ? i.to : live.period, num(i.cycles, 6, 1, 12));
      const all = await roster(ctx);
      const byId = new Map(all.map((p) => [p.userId, p]));
      const dep = depOf(i.department), mgr = norm(i.manager), uid = str(i.userId);
      const team = mgr ? await teamUnder(ctx, i.manager, all) : null;
      const managerIds = team ? new Set(team.map((p) => p.userId)) : null;
      const inScope = (p: Person | undefined) => {
        if (!p) return false;
        if (uid) return p.userId === uid;
        if (dep && !norm(p.department).includes(dep)) return false;
        if (managerIds && !managerIds.has(p.userId)) return false;
        return true;
      };
      const param = norm(i.parameter);
      // Only the people and cycles asked, through the index (not every review ever written).
      const reviews = await reviewsFor(ctx, all.filter((p) => inScope(p)).map((p) => p.userId), periods, true);
      const people = new Set(reviews.map((r) => r.employeeUserId));
      // One score and text per review: the parameter's line, or the overall score and closing note.
      const points = reviews.flatMap((r) => {
        if (!param) return [{ period: r.period, employee: r.employeeName, manager: r.managerName ?? null, score: r.overallScore, text: r.extra }];
        const line = r.parameters.find((p) => norm(p.name) === param) ?? r.parameters.find((p) => norm(p.name).includes(param));
        return line ? [{ period: r.period, employee: r.employeeName, manager: r.managerName ?? null, score: line.score, text: line.note }] : [];
      });
      const byPeriod = periods.map((period) => {
        const ps = points.filter((p) => p.period === period);
        return { period, name: cycleName(period), reviews: ps.length, average: ps.length ? round1(ps.reduce((s, p) => s + p.score, 0) / ps.length) : null };
      });
      const withData = byPeriod.filter((b) => b.average !== null);
      const last = withData.at(-1), prev = withData.at(-2), first = withData[0];
      const texts = points.filter((p) => p.text?.trim()).sort((a, b) => b.period.localeCompare(a.period)).slice(0, 40)
        .map((p) => ({ period: p.period, employee: p.employee, manager: p.manager, score: p.score, text: p.text.trim().slice(0, 300) }));
      const table = withData.length ? listTable(`${i.parameter ? str(i.parameter) : 'Overall score'} by cycle`, byPeriod, [['Cycle', (b) => b.name], ['Reviews', (b) => b.reviews], ['Average (0–5)', (b) => b.average ?? '—']], viewLink('Performance Reviews', 'feedback')) : undefined;
      return {
        ...(table ? { tables: [table] } : {}),
        data: {
          parameter: i.parameter ? str(i.parameter) : 'Overall score',
          scope: uid ? byId.get(uid)?.name ?? uid : dep ? `${str(i.department)} department` : mgr ? `${str(i.manager)}'s team` : 'whole company',
          people: people.size, cycles: periods, scale: '0–5',
          byCycle: byPeriod,
          change: last && prev ? { fromPrevious: round1(last.average! - prev.average!), previous: prev.period, latest: last.period } : null,
          changeOverRange: last && first && last !== first ? { from: first.period, to: last.period, change: round1(last.average! - first.average!) } : null,
          feedbackTexts: texts,
          note: points.length > 40 ? `Texts: the 40 most recent of ${points.length}` : points.length === 0 ? 'No sent reviews match' : undefined,
        },
        links: [{ label: 'Open feedback', view: 'feedback' }],
      };
    },
  },
  {
    name: 'review_material',
    area: 'performance',
    label: () => 'Review material: KPIs and feedback for one person',
    description: "ONE person's reviews and KPIs (their scores per cycle, the manager's notes, what they are reviewed on) — use this, not review_progress or performance_consistency, for one named person. Structured: who they are, the KPI parameters (with guidance and weights) they are reviewed on this cycle, any draft their manager has saved, and their sent reviews from earlier cycles with each parameter's score and the manager's note. Use it to draft a review for the manager to edit (the draft is text only; nothing is saved). Give their name, employee ID or userId.",
    input_schema: { type: 'object', properties: { userId: { type: 'string' }, period: { type: 'string', description: 'Cycle YYYY-MM, default the one in progress' }, cycles: { type: 'number', description: 'Earlier cycles to include, default 3, max 12' } }, required: ['userId'] },
    api: { method: 'GET', path: '/admin/feedback' },
    async run(ctx, i) {
      const uid = str(i.userId);
      const all = await roster(ctx);
      const person = all.find((p) => p.userId === uid);
      if (!person) throw new Error('No active employee with that userId in this company');
      const cycle = await cycleOf(ctx, i.period);
      const manager = all.find((p) => p.userId === person.managerUserId);
      const assigned = await assignedParametersFor(ctx.org, uid, cycle.period, { fallbackToLatest: true });
      const records = await reviewsFor(ctx, [uid]);
      const draft = records.find((r) => r.period === cycle.period && r.status === 'saved');
      const thisCycle = records.find((r) => r.period === cycle.period && r.status === 'sent');
      const earlier = periodsBack(previousPeriod(cycle.period), num(i.cycles, 3, 1, 12));
      const view = (r: (typeof records)[number]) => ({
        period: r.period, cycle: cycleName(r.period), manager: r.managerName ?? null, overallScore: r.overallScore,
        parameters: r.parameters.map((p) => ({ name: p.name, weight: p.weight ?? null, score: p.score, note: p.note?.trim().slice(0, 600) || '' })),
        closingNote: r.extra?.trim().slice(0, 600) || '', sentAt: r.sentAt?.slice(0, 10) ?? null,
      });
      return {
        data: {
          person: { userId: person.userId, name: person.name, designation: person.designation ?? null, department: person.department ?? null, manager: manager ? { userId: manager.userId, name: manager.name } : null },
          cycle: { period: cycle.period, name: cycle.name, start: cycle.start, lastDay: cycle.lastDay, isLive: cycle.isLive },
          reviewedOn: assigned.map((p) => ({ parameter: p.title, guidance: p.description, weight: p.weight })),
          assignedNote: assigned.length ? undefined : 'No KPI parameters assigned for this cycle or any earlier one, so a review cannot be given until HR assigns a set.',
          thisCycle: thisCycle ? { status: 'sent', ...view(thisCycle) } : draft ? { status: 'draft (saved, not sent)', ...view(draft) } : null,
          earlierReviews: records.filter((r) => r.status === 'sent' && earlier.includes(r.period)).sort((a, b) => b.period.localeCompare(a.period)).map(view),
          scale: '0–5 per parameter; the overall score is the weighted mean',
          note: 'Sowaka has no record of what they did this cycle: only the parameters and guidance, any saved draft, and earlier reviews. Draft only from those: earlier notes and scores, and the guidance. Wherever this cycle\'s work belongs, write [example from this cycle]; leave every score as [score]. Never make up work, results or scores. The draft is for the manager to edit and send in the app; Suwi does not save reviews.',
        },
        links: [{ label: 'Open feedback', view: 'feedback' }, { label: `Open ${person.name.split(' ')[0]}'s profile`, view: 'employees', userId: person.userId }],
      };
    },
  },
  {
    name: 'prepare_remind_review_managers',
    area: 'performance',
    acts: true,
    label: (i) => {
      const n = Array.isArray(i.managerUserIds) ? i.managerUserIds.length : 0;
      return `Prepared: remind ${n === 1 ? 'a manager' : n ? `${n} managers` : 'managers'} with reviews pending`;
    },
    description: 'Prepare a reminder to managers who still have reviews to send this cycle: an in-app notification (and phone push) like the app\'s own Friday reminder, saying how many are done and pending and the cycle\'s last day. Changes nothing until HR confirms. Default: every manager with something pending; or give managerUserIds from review_progress.',
    input_schema: { type: 'object', properties: { managerUserIds: { type: 'array', items: { type: 'string' } } } },
    api: { method: 'GET', path: '/admin/feedback' },
    async run(ctx, i) {
      // Only the cycle in progress: a reminder about a closed cycle is noise.
      const cycle = await cycleOf(ctx, undefined);
      const all = await roster(ctx);
      const rows = (await managersProgress(ctx, cycle.period, all)).filter((r) => r.pending > 0);
      return prepareReminder(ctx, cycle, rows, i);
    },
  },
);

type Progress = Awaited<ReturnType<typeof managersProgress>>[number];
async function prepareReminder(ctx: SuwiContext, cycle: Awaited<ReturnType<typeof cycleOf>>, rows: Progress[], i: Record<string, unknown>) {
  const only = Array.isArray(i.managerUserIds) ? new Set(i.managerUserIds.map(String)) : null;
  const chosen = only ? rows.filter((r) => only.has(r.userId)) : rows;
  if (!chosen.length) return { data: { nothingToDo: true, message: only ? 'None of those managers has a review pending this cycle.' : `Every manager has sent all their reviews for the ${cycle.name} cycle.` } };
  const who = chosen.length === 1 ? chosen[0].name : `${chosen.length} managers`;
  const title = `Remind ${who} about ${cycle.name} reviews`;
  const proposalId = await propose(ctx, {
    kind: 'remind_review_managers', area: 'performance', title,
    summary: `Sends ${who} an in-app notification (and a phone push) saying how many of their team's ${cycle.name} reviews are done and pending, and that the cycle's last day is ${dmy(cycle.lastDay)}. No email.`,
    lines: [
      { text: `${chosen.reduce((s, r) => s + r.pending, 0)} reviews pending across ${who}; each manager gets one message.`, why: 'The same wording and route as the app\'s own Friday reminder, so managers see nothing unfamiliar. Only managers with at least one report without a sent review this cycle are included; the counts are worked out again at the moment you confirm, from the reporting line and the sent reviews.' },
      ...chosen.slice(0, 8).map((r) => ({ text: `${r.name}: ${r.done} of ${r.reports} done, ${r.pending} pending (${r.pendingFor.slice(0, 5).map((p) => p.name).join(', ')}${r.pendingFor.length > 5 ? ` and ${r.pendingFor.length - 5} more` : ''}).` })),
      ...(chosen.length > 8 ? [{ text: `And ${chosen.length - 8} more managers.` }] : []),
      { text: `The ${cycle.name} cycle closes on ${dmy(cycle.lastDay)} (${cycle.daysLeft} days left).` },
      { text: 'A sent notification cannot be taken back, so there is no Undo.', tone: 'warn' as const },
    ],
    effectiveFrom: ctx.today, undoable: false, typeToConfirm: chosen.length >= 10 ? String(chosen.length) : undefined,
    payload: { period: cycle.period, lastDay: cycle.lastDay, managerUserIds: chosen.map((r) => r.userId), byUserId: ctx.userId },
  });
  return { data: { prepared: true, title, managers: chosen.map((r) => ({ name: r.name, pending: r.pending })), note: 'Nothing is sent until HR presses Confirm on the card.' }, proposalId };
}

defineExecutor('remind_review_managers', {
  async run(p) {
    const { period, lastDay, managerUserIds } = p.payload as { period: string; lastDay: string; managerUserIds: string[] };
    const month = cycleName(period).split(' ')[0];
    const due = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${lastDay}T00:00:00Z`));
    const managers = await users().find({ userId: { $in: managerUserIds }, org: p.org, ...ACTIVE } as never).toArray();
    let sent = 0;
    for (const m of managers) {
      // Fresh counts: a manager who finished since the card was prepared hears nothing.
      const { reports, done, pending } = await feedbackProgress(m, period);
      if (!pending.length) continue;
      await notifyUsers([m.userId], {
        scenario: 'feedback_reminder',
        title: `${month} feedback: ${pending.length} still to go`,
        body: `${done.length} of ${reports.length} done. Due ${due}.`,
        data: { destination: 'grow_feedback', period, via: 'suwi' },
      });
      sent += 1;
    }
    const skipped = managerUserIds.length - sent;
    return { message: `Reminded ${sent} manager${sent === 1 ? '' : 's'} about ${cycleName(period)} reviews.${skipped ? ` ${skipped} had nothing pending any more and got no message.` : ''}` };
  },
});

// Who scored lowest (or highest) in a review cycle (30 Nov 2026: "whose performance is worst under Inderjeet this
// month" and "who has the lowest score overall" got company averages; nothing ranked people). Sent reviews only,
// through the employeeUserId + period index. Numbers only: it never judges anyone.
defineTools({
  name: 'review_scores',
  area: 'performance',
  timeoutMs: 8000,
  label: (i) => `${str(i.order) === 'highest' ? 'Highest' : 'Lowest'} review scores${i.manager ? ` under ${i.manager}` : i.department ? ` in ${i.department}` : ''}`,
  description: 'People ranked by their review score in one cycle: lowest first by default (order "highest" for the top), the overall score or one KPI parameter, for the whole company, a department, or everyone under a manager (name; misspellings are fine). Use for "whose performance is worst/best", "lowest score", "top performers this month", "who scored below 3". Sent reviews only; if the cycle asked has none sent yet, it uses the latest cycle that has and says so. Report the numbers; never judge anyone.',
  input_schema: {
    type: 'object',
    properties: {
      order: { type: 'string', enum: ['lowest', 'highest'] },
      period: { type: 'string', description: 'Only when they name a month: cycle YYYY-MM. Left out: the last finished cycle' },
      parameter: { type: 'string', description: 'KPI parameter name (one of the company\'s KPIs: a quality they ask about, like learning or communication, is the KPI that measures it); omit for the overall score' },
      manager: { type: 'string', description: "Manager's name: everyone under them" },
      department: { type: 'string' },
      below: { type: 'number', description: 'Only scores below this (0–5)' },
      limit: { type: 'number' },
    },
  },
  api: { method: 'GET', path: '/admin/feedback' },
  async run(ctx, i) {
    const all = await roster(ctx);
    const dep = depOf(i.department);
    const team = i.manager ? await teamUnder(ctx, i.manager, all) : null;
    let scope: Person[] = team ?? all;
    if (dep) scope = scope.filter((p) => norm(p.department).includes(dep));
    const live = await cycleOf(ctx, undefined);
    // Not asked for a cycle: the last finished one (17 Dec 2026, Convrse: the cycle in progress had 16 of 237 in).
    const asked = isPeriod(i.period) ? i.period : previousPeriod(live.period);
    const param = norm(i.parameter);
    const ids = scope.map((p) => p.userId);
    let period = asked;
    let reviews = await reviewsFor(ctx, ids, [asked], true);
    let fellBack = false;
    if (!reviews.length) {
      const back = periodsBack(asked, 4).slice(0, -1).reverse();
      for (const p of back) { const r = await reviewsFor(ctx, ids, [p], true); if (r.length) { reviews = r; period = p; fellBack = true; break; } }
    }
    const rows = reviews.flatMap((r) => {
      const line = param ? (r.parameters.find((x) => norm(x.name) === param) ?? r.parameters.find((x) => norm(x.name).includes(param))) : null;
      const score = param ? line?.score : r.overallScore;
      return typeof score === 'number' ? [{ userId: r.employeeUserId, name: r.employeeName, department: r.department ?? '', manager: r.managerName ?? '', score }] : [];
    }).filter((r) => typeof i.below !== 'number' || r.score < Number(i.below));
    const high = str(i.order) === 'highest';
    rows.sort((a, b) => (high ? b.score - a.score : a.score - b.score) || a.name.localeCompare(b.name));
    const limit = num(i.limit, 10, 1, 200);
    const what = i.parameter ? `"${str(i.parameter)}" score` : 'overall score';
    const report = viewLink('Performance reviews', 'feedback');
    return {
      data: {
        cycle: cycleName(period), askedCycle: cycleName(asked), scale: '0–5', scoring: what,
        scope: team ? `everyone under ${team.lead}` : dep ? `${str(i.department)} department` : 'whole company',
        reviewed: rows.length, inScope: scope.length, order: high ? 'highest first' : 'lowest first',
        // Ties (30 Nov 2026: six people shared the lowest score and the answer named one): how many share the first score.
        ...(rows.length > 1 && rows[1].score === rows[0].score ? { sharedFirstScore: { score: rows[0].score, people: rows.filter((r) => r.score === rows[0].score).length, say: 'Several people share this score: say how many, then name the first 3 and "N more"; never name just one as THE lowest/highest.' } } : {}),
        rows: rows.slice(0, limit),
        note: fellBack ? `No reviews sent yet for ${cycleName(asked)}; these are from ${cycleName(period)}, the latest cycle with sent reviews.` : rows.length ? undefined : `No sent reviews for these people in ${cycleName(asked)} or the 3 cycles before it.`,
      },
      tables: rows.length ? [listTable(`${high ? 'Highest' : 'Lowest'} ${what} · ${cycleName(period)}`, rows.slice(0, 200), [['Who', (r) => r.name], ['Department', (r) => r.department], ['Manager', (r) => r.manager], ['Score (0–5)', (r) => r.score]], report)!] : [],
      links: [report],
    };
  },
});


// —— How a team did in one cycle, worked out here (17 Dec 2026: "summarise last month's performance of the 3D team"
// was answered from a lowest-first ranking, so the average, the best and the change were never in the answer). ——

type Scored = { userId: string; name: string; department: string; manager: string; score: number };

/**
 * How a leadership summary reads (the owner, 18 Dec 2026: "I expect such responses", given as an example, "loose ones,
 * do not restrict Suwi"). A guide to the kind of answer, not a form to fill: the model keeps to what was asked.
 */
const LEADERSHIP_SHAPE = `A guide, not a form: follow it when they ask for a summary, an overview or how things went; for a narrower question answer just that. Shape it like a short leadership report:
1) A bold headline line: scope and cycle, the average out of 5 with its change, how many were reviewed of how many (and the share), the share at 4 and above and below 3.
2) "What stands out": 2 to 4 numbered points drawn from the figures, each one sentence: the team that moves the company number (teams), the strongest and weakest KPI, how complete the reviews are (managersWithReviewsPending), a trend over the cycles (trend) or the biggest movers.
3) "Needs attention": the lowest scores (how many share it) and anyone below 2 two cycles running, when the data has them.
4) "Suggested next step": one line that follows from the figures (finish the pending reviews before drawing conclusions, look at the weakest KPI…). Never invent a date or a figure.
For "team wise" lead with the teams; for "last N months" or a trend, lead with the cycles side by side (trend). For improvement areas by manager or by team, give each team its weakest KPI (teams[].weakestKpi) and the gist of what its managers wrote where scores were low (teams[].lowScoreNotes), in your own words; say plainly which teams have no KPI scores or nothing written. Numbers exactly as given; name people only from the data; never judge anyone. Example of the tone (figures illustrative): "**Performance, November 2026 · Average 2.5 / 5** (down 0.2 from October) · 92 of 237 reviewed (39%) · 18% scored 4+, 41% below 3. **What stands out** 1. 3D (171 people) sets the company number: 2.4, down 0.3. 2. Upward Communication is the weakest KPI (2.1); Ownership the strongest (3.2). 3. Only 39% of reviews are in: 29 managers haven't finished. **Needs attention:** 7 people at 1/5. **Suggested next step:** close the pending reviews before drawing conclusions."`;
const avgOf = (xs: number[]) => (xs.length ? round1(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
const medianOf = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return round1(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
};
/**
 * The people at one end of the scores: everyone tied at the top (or bottom) score, then the next few on the same
 * side of the average (so with few reviews the best never lists someone below average, nor the weakest above it).
 */
function ends(rows: Scored[], high: boolean, average: number, take = 3) {
  const sorted = [...rows].sort((a, b) => (high ? b.score - a.score : a.score - b.score) || a.name.localeCompare(b.name));
  const first = sorted[0]?.score;
  const tied = sorted.filter((r) => r.score === first);
  const sameSide = sorted.filter((r) => r.score === first || (high ? r.score > average : r.score < average));
  return {
    score: first ?? null,
    tiedAtIt: tied.length,
    people: sameSide.slice(0, Math.max(take, Math.min(tied.length, take))).map((r) => ({ name: r.name, userId: r.userId, score: r.score, department: r.department || undefined })),
  };
}
const scoreRows = (reviews: Awaited<ReturnType<typeof reviewsFor>>, param: string): Scored[] => reviews.flatMap((r) => {
  const line = param ? (r.parameters.find((x) => norm(x.name) === param) ?? r.parameters.find((x) => norm(x.name).includes(param))) : null;
  const score = param ? line?.score : r.overallScore;
  return typeof score === 'number' ? [{ userId: r.employeeUserId, name: r.employeeName, department: r.department ?? '', manager: r.managerName ?? '', score }] : [];
});

defineTools({
  name: 'performance_summary',
  area: 'performance',
  timeoutMs: 12_000,
  label: (i) => `Performance summary${i.manager ? ` for ${str(i.manager, 60)}'s team` : i.department ? ` for ${str(i.department, 60)}` : ''}${isPeriod(i.period) ? `, ${cycleName(i.period)}` : ''}`,
  description: 'How a team did in one review cycle, worked out from the sent reviews: the average score (overall, or one KPI parameter), the best and the weakest with their scores (and how many share each), how many were reviewed out of how many, the spread (4 and above, 3 to 4, below 3), the change from the cycle before, the company average to compare with, and the strongest and weakest KPI. For a department, everyone under a manager, or the whole company. Also team by team (departments for the company, each manager\'s team inside a department; groupBy "manager" for "manager wise" across the company), each team with its weakest and strongest KPI and what managers wrote where scores were low ("improvement areas by manager / team"), the cycles before it side by side (trend), who has been below 2 two cycles running, the biggest movers, and how many managers still have reviews to finish. Use it for "how did X do", "summarise the performance of…", "leadership summary", "team wise", "last 2 months", "how is the 3D team doing", "best and worst in…". review_scores only ranks people; this is the summary. Default cycle: the last finished one (the one in progress only when asked). Report the numbers; never judge anyone.',
  input_schema: {
    type: 'object',
    properties: {
      department: { type: 'string', description: 'A department (misspellings are fine); omit for the whole company' },
      manager: { type: 'string', description: "Manager's name: everyone under them" },
      period: { type: 'string', description: 'Only when they name a month: cycle YYYY-MM ("last month" = the previous cycle, "this month" = the one in progress). Leave it out otherwise: the last finished cycle is used' },
      parameter: { type: 'string', description: 'One KPI parameter; omit for the overall score' },
      groupBy: { type: 'string', enum: ['department', 'manager'], description: 'Team by team: "manager" for manager wise (each manager\'s direct reports); default departments for the company, managers inside a department' },
    },
  },
  api: { method: 'GET', path: '/admin/feedback' },
  async run(ctx, i) {
    const all = await roster(ctx);
    const dep = depOf(i.department);
    const team = i.manager ? await teamUnder(ctx, i.manager, all) : null;
    let scope: Person[] = team ?? all;
    if (dep) scope = scope.filter((p) => norm(p.department).includes(dep));
    const whole = !team && !dep;
    const scopeName = team ? `everyone under ${team.lead}` : dep ? `${str(i.department, 60)} department` : 'the whole company';
    const ids = scope.map((p) => p.userId);
    const param = norm(i.parameter);
    const what = i.parameter ? `"${str(i.parameter, 60)}" score` : 'overall score';
    const live = await cycleOf(ctx, undefined);
    // Not asked for a cycle: the last finished one (the live cycle is still being written: 17 Dec 2026, Convrse's
    // December had 13 of 171 reviews in). Asked for one: that one.
    const asked = isPeriod(i.period) ? i.period : previousPeriod(live.period);
    // Everything in one read each, side by side (17 Dec 2026: one read per cycle, one after another, ran past the time
    // limit at Convrse's size): the cycle asked, the four before it (a fallback, and the one to compare with), and the
    // company's for the same cycles.
    const window = periodsBack(asked, 6);
    const compare = !whole && !teamScoped(ctx.user);
    const [scopeReviews, companyReviews] = await Promise.all([
      reviewsFor(ctx, ids, window, true),
      compare ? reviewsFor(ctx, all.map((p) => p.userId), window, true) : Promise.resolve([] as Awaited<ReturnType<typeof reviewsFor>>),
    ]);
    const inCycle = (list: typeof scopeReviews, p: string) => list.filter((r) => r.period === p);
    // The cycle asked for, or (nothing sent in it yet) the latest of the ones before it that has sent reviews.
    const period = [...window].reverse().find((p) => inCycle(scopeReviews, p).length) ?? asked;
    const reviews = inCycle(scopeReviews, period);
    const report = viewLink('Performance reviews', 'feedback');
    const rows = scoreRows(reviews, param);
    if (!rows.length) {
      return { data: { scope: scopeName, inScope: scope.length, cycle: cycleName(asked), reviewed: 0, note: `No sent reviews with a ${what} for ${scopeName} in ${cycleName(asked)} or the five cycles before it.` }, links: [report] };
    }
    const scores = rows.map((r) => r.score);
    const prevPeriod = previousPeriod(period);
    const prevRows = scoreRows(inCycle(scopeReviews, prevPeriod), param);
    const prevAvg = avgOf(prevRows.map((r) => r.score));
    const avg = avgOf(scores)!;
    // The company to compare with: not for a manager (their "company" is their own team) and not when it is the company.
    const companyAvg = compare ? avgOf(scoreRows(inCycle(companyReviews, period), param).map((r) => r.score)) : null;
    // KPI parameters (overall summary only): each one's average, the strongest and the weakest with at least 3 scores.
    const byParam = new Map<string, number[]>();
    if (!param) for (const r of reviews) for (const p of r.parameters ?? []) if (typeof p.score === 'number' && p.name) byParam.set(p.name, [...(byParam.get(p.name) ?? []), p.score]);
    const params = [...byParam.entries()].filter(([, xs]) => xs.length >= 3).map(([name, xs]) => ({ name, average: avgOf(xs)!, reviews: xs.length })).sort((a, b) => b.average - a.average);
    // Departments (whole company only): the best and the weakest by average, with at least 3 reviewed.
    const byDep = new Map<string, number[]>();
    if (whole) for (const r of rows) if (r.department) byDep.set(r.department, [...(byDep.get(r.department) ?? []), r.score]);
    const deps = [...byDep.entries()].filter(([, xs]) => xs.length >= 3).map(([name, xs]) => ({ name, average: avgOf(xs)!, reviewed: xs.length })).sort((a, b) => b.average - a.average);
    const fellBack = period !== asked;
    const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);
    const nameOf = new Map(all.map((p) => [p.userId, p.name]));
    // Team by team (18 Dec 2026, Convrse: "team wise summary?" was answered "not split by team"): departments for the
    // company, the managers' teams inside a department or under a manager. Each with its people, reviews in, average,
    // and the change from the cycle before.
    // 18 Dec 2026, Convrse: "manager wise improvement areas" for the company was answered "not by manager".
    const byManager = !whole || str(i.groupBy) === 'manager';
    const groupOf = (p: Person) => (!byManager ? (p.department || '(no department)') : (p.managerUserId ? nameOf.get(p.managerUserId) ?? '(manager not found)' : '(no manager)'));
    // Each team's KPIs and what its managers wrote where a score was low (below 3), lowest first.
    const reviewOf = new Map(reviews.map((r) => [r.employeeUserId, r]));
    const kpisOf = (people: Person[]) => {
      const by = new Map<string, number[]>();
      const notes: { kpi: string; score: number; note: string }[] = [];
      for (const p of people) {
        const r = reviewOf.get(p.userId);
        for (const x of r?.parameters ?? []) {
          if (typeof x.score !== 'number' || !x.name) continue;
          by.set(x.name, [...(by.get(x.name) ?? []), x.score]);
          const note = String(x.note ?? '').replace(/\s+/g, ' ').trim();
          if (x.score < 3 && note.length > 3) notes.push({ kpi: x.name, score: x.score, note: note.length > 160 ? `${note.slice(0, 159)}…` : note });
        }
      }
      // A KPI scored at least 3 times when the team has such (18 Dec: one review made "AI & Automation" 3D's weakest).
      const all3 = [...by.entries()].map(([name, xs]) => ({ name, average: avgOf(xs)!, reviews: xs.length }));
      const ks = (all3.some((k) => k.reviews >= 3) ? all3.filter((k) => k.reviews >= 3) : all3).sort((a, b) => a.average - b.average);
      return { ...(ks.length ? { weakestKpi: ks[0], ...(ks.length > 1 ? { strongestKpi: ks[ks.length - 1] } : {}) } : {}), ...(notes.length ? { lowScoreNotes: notes.sort((a, b) => a.score - b.score).slice(0, 3) } : {}) };
    };
    const scoreOf = new Map(rows.map((r) => [r.userId, r.score]));
    const prevScoreOf = new Map(prevRows.map((r) => [r.userId, r.score]));
    const groups = new Map<string, Person[]>();
    for (const p of scope) groups.set(groupOf(p), [...(groups.get(groupOf(p)) ?? []), p]);
    const teams = [...groups.entries()].map(([name, people]) => {
      const now = people.map((p) => scoreOf.get(p.userId)).filter((x): x is number => typeof x === 'number');
      const before = people.map((p) => prevScoreOf.get(p.userId)).filter((x): x is number => typeof x === 'number');
      const a = avgOf(now); const b = avgOf(before);
      return { team: name, people: people.length, reviewed: now.length, reviewedPct: pct(now.length, people.length), average: a, ...(a !== null && b !== null ? { change: round1(a - b) } : {}), fourAndAbove: now.filter((x) => x >= 4).length, belowThree: now.filter((x) => x < 3).length, ...(param ? {} : kpisOf(people)) };
    }).sort((a, b) => (byManager ? b.reviewed - a.reviewed : 0) || b.people - a.people);
    // Who has not been reviewed, and how many managers that leaves with reviews to finish.
    const pendingPeople = scope.filter((p) => !scoreOf.has(p.userId));
    const managersPending = new Set(pendingPeople.map((p) => p.managerUserId).filter(Boolean)).size;
    // Low two cycles running, and who moved most between the two cycles.
    const lowTwice = rows.filter((r) => r.score < 2 && (prevScoreOf.get(r.userId) ?? 5) < 2);
    const moves = rows.filter((r) => prevScoreOf.has(r.userId)).map((r) => ({ name: r.name, userId: r.userId, from: prevScoreOf.get(r.userId)!, to: r.score, change: round1(r.score - prevScoreOf.get(r.userId)!) }));
    const improved = moves.filter((m) => m.change > 0).sort((a, b) => b.change - a.change).slice(0, 3);
    const declined = moves.filter((m) => m.change < 0).sort((a, b) => a.change - b.change).slice(0, 3);
    // Month by month over the cycles read (for "last 2 months", "trend", "since September").
    const trend = window.filter((p) => p <= period).map((p) => {
      const xs = scoreRows(inCycle(scopeReviews, p), param).map((r) => r.score);
      return xs.length ? { cycle: cycleName(p), average: avgOf(xs), reviewed: xs.length, reviewedPct: pct(xs.length, scope.length), fourAndAbovePct: pct(xs.filter((x) => x >= 4).length, xs.length), belowThreePct: pct(xs.filter((x) => x < 3).length, xs.length) } : null;
    }).filter(Boolean);
    const teamTable = teams.length > 1 ? listTable(`${!byManager ? 'Departments' : 'Teams by manager'} · ${scopeName} · ${cycleName(period)}`, teams.slice(0, 40), [[!byManager ? 'Department' : 'Manager\'s team', (t) => t.team], ['People', (t) => t.people], ['Reviewed', (t) => `${t.reviewed} (${t.reviewedPct}%)`], ['Average', (t) => t.average ?? '—'], [`vs ${cycleName(prevPeriod)}`, (t) => (t.change === undefined ? '—' : t.change > 0 ? `+${t.change}` : String(t.change))], ['4 and above', (t) => t.fourAndAbove], ['Below 3', (t) => t.belowThree], ...(param ? [] : [['Weakest KPI', (t: typeof teams[number]) => ('weakestKpi' in t && t.weakestKpi ? `${t.weakestKpi.name} (${t.weakestKpi.average})` : '—')] as [string, (t: typeof teams[number]) => unknown]])]) : undefined;
    // Everyone's scores, offered as a table: the model shows it only when the answer is the list (voice.ts TABLES_RULE).
    const table = listTable(`${what[0].toUpperCase()}${what.slice(1)} · ${scopeName} · ${cycleName(period)}`, [...rows].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, 200), [['Who', (r) => r.name], ['Department', (r) => r.department], ['Manager', (r) => r.manager], ['Score (0–5)', (r) => r.score]]);
    return {
      data: {
        scope: scopeName, cycle: cycleName(period), scale: '0–5', scoring: what,
        average: avg, median: medianOf(scores),
        reviewed: rows.length, inScope: scope.length, reviewedPct: pct(rows.length, scope.length), notReviewed: pendingPeople.length, managersWithReviewsPending: managersPending,
        best: ends(rows, true, avg), weakest: ends(rows, false, avg),
        spread: { fourAndAbove: scores.filter((s) => s >= 4).length, threeToFour: scores.filter((s) => s >= 3 && s < 4).length, belowThree: scores.filter((s) => s < 3).length, fourAndAbovePct: pct(scores.filter((s) => s >= 4).length, scores.length), belowThreePct: pct(scores.filter((s) => s < 3).length, scores.length) },
        teams: teams.slice(0, byManager ? 20 : 15), teamsBy: byManager ? 'manager' : 'department', ...(teams.length > (byManager ? 20 : 15) ? { moreTeams: teams.length - (byManager ? 20 : 15) } : {}),
        trend,
        ...(lowTwice.length ? { belowTwoTwoCyclesRunning: { count: lowTwice.length, first: lowTwice.slice(0, 3).map((r) => ({ name: r.name, userId: r.userId, score: r.score, before: prevScoreOf.get(r.userId) })) } } : {}),
        ...(improved.length || declined.length ? { movers: { mostImproved: improved, mostDeclined: declined } } : {}),
        previousCycle: prevAvg !== null ? { cycle: cycleName(prevPeriod), average: prevAvg, reviewed: prevRows.length, change: round1(avg - prevAvg) } : { cycle: cycleName(prevPeriod), note: 'No sent reviews in the cycle before to compare with.' },
        ...(companyAvg !== null ? { companyAverage: companyAvg } : {}),
        ...(params.length >= 2 ? { strongestKpi: params[0], weakestKpi: params[params.length - 1] } : {}),
        ...(deps.length >= 2 ? { bestDepartment: deps[0], weakestDepartment: deps[deps.length - 1], departments: deps.length } : {}),
        ...(fellBack ? { note: `No reviews sent yet for ${cycleName(asked)}; this is ${cycleName(period)}, the latest cycle with sent reviews.` } : {}),
        answerShape: LEADERSHIP_SHAPE,
        everyone: 'Each person\'s score is in the table offered with this lookup.',
      },
      ...(table || teamTable ? { tables: [teamTable, table].filter((x): x is NonNullable<typeof x> => Boolean(x)) } : {}),
      links: [report],
    };
  },
});
