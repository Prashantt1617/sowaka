/**
 * Grow › Give (features.feedback360): who the signed-in person gives feedback to in the open window, one
 * person's page (only what the viewer gave them before), sending it, and Suwi tidying a spoken comment.
 *
 * Who is on the list, all from the DB:
 *   Yourself       a self-review, when HR has self-review on; goes to the person's manager only.
 *   Your manager   their manager, when they are among the manager's team givers (picked, or their reports).
 *   Your team      a manager: their direct reports (the monthly review, which the app opens as before);
 *                  anyone else: the people whose team group their manager picked them for.
 *   Stakeholders / Collaborators   the people they were picked to review in that group.
 */
import {
  feedback360Replies,
  feedback360Reviewers,
  feedback360Settings,
  feedback360Windows,
  feedbackRecords,
  growGoals,
  users,
} from '../../config/db';
import type { Feedback360Answer, Feedback360Group, Feedback360ReplyGroup, Feedback360Settings, Feedback360Window } from '../../models/feedback360.model';
import type { User } from '../../models/user.model';
import { callModel, costUsd } from '../../suwi/llm';
import { SUWI_SMALL_MODEL } from '../../suwi/digest';
import { auditCol, settingsFor, spentThisMonthUsd } from '../../suwi/store';
import { feedback360On, settingsReady } from './received.service';
import {
  activeReports,
  cardOf,
  currentManager,
  giversOf,
  GrowError,
  monthShort,
  openWindow,
  pickWindow,
  questionsFor,
  todayIst,
  listedIds,
  USER_FIELDS,
  usersById,
  type PersonCard,
} from './people';

type PickedGroup = Exclude<Feedback360Group, 'manager'>;

export interface GivePerson extends PersonCard {
  /** The group the viewer gives in for this person ('team' for their manager and peers). */
  group: Feedback360ReplyGroup | 'review';
  given: boolean;
  /** The last month the viewer gave this person feedback in this group ('Nov'), or null: first time. */
  last: string | null;
  /** A manager's own report: what's still to do ('goal' to review, 'feedback' to give, 'reviewers' to pick). */
  todo?: ('goal' | 'feedback' | 'reviewers')[];
}

type GiveLists = {
  given: number;
  total: number;
  self: { given: boolean; managerName: string } | null;
  manager: GivePerson | null;
  team: { kind: 'reports' | 'peers'; named: boolean; people: GivePerson[] };
  stakeholders: { named: boolean; people: GivePerson[] };
  collaborators: { named: boolean; people: GivePerson[] };
};

export type GiveView =
  | { enabled: false }
  | { enabled: true; setUp: false }
  | ({
      enabled: true;
      setUp: true;
      /** The open window, or null when none is open now (then nextOpensOn says when). */
      window: { period: string; opensOn: string; closesOn: string } | null;
      nextOpensOn: string | null;
      nextClosesOn: string | null;
      /** No window open: the last one that closed, and how much of the viewer's list went ungiven. */
      closed: { period: string; closesOn: string; given: number; total: number; missed: number } | null;
      voiceSeconds: number | null;
      minReplies: number;
    } & GiveLists);

async function setup(org: string) {
  if (!(await feedback360On(org))) return null;
  const settings = await feedback360Settings().findOne({ org }, { projection: { _id: 0 } });
  return settingsReady(settings) ? settings : undefined;
}

const groupOn = (settings: Feedback360Settings, key: Feedback360Group) => settings.groups.some((g) => g.key === key && g.on);
const namedOf = (settings: Feedback360Settings, key: Feedback360Group) => settings.groups.find((g) => g.key === key)?.named === true;

/** The last window that has closed, for the time between windows. */
async function lastClosedWindow(org: string, now: Date): Promise<Feedback360Window | null> {
  const list = await feedback360Windows().find({ org, closesOn: { $lt: todayIst(now) } }, { projection: { _id: 0 } }).sort({ closesOn: -1 }).limit(1).toArray();
  return list[0] ?? null;
}

/**
 * A manager's own reports with what's still to do for each: their goal to review, this window's monthly
 * review (when a window is open) and picking who reviews them in the next window.
 */
export async function reportsWithTodo(org: string, viewer: User, settings: Feedback360Settings, reports: Awaited<ReturnType<typeof activeReports>>, period: string | null, now: Date): Promise<GivePerson[]> {
  const reportIds = reports.map((r) => r.userId);
  // Reviewers are picked for the next window, before it opens.
  const pickFor = await pickWindow(org, now);
  const [reviews, goals, reviewerDocs] = await Promise.all([
    period ? feedbackRecords().find({ managerUserId: viewer.userId, employeeUserId: { $in: reportIds }, period, status: 'sent' }, { projection: { _id: 0, employeeUserId: 1 } }).toArray() : Promise.resolve([]),
    growGoals().find({ org, userId: { $in: reportIds }, status: { $in: ['waiting', 'lookedBack'] } }, { projection: { _id: 0, userId: 1 } }).toArray(),
    pickFor ? feedback360Reviewers().find({ org, period: pickFor.period, subjectUserId: { $in: reportIds } }, { projection: { _id: 0, subjectUserId: 1, group: 1 } }).toArray() : Promise.resolve([]),
  ]);
  const pickable = pickFor ? (['stakeholders', 'collaborators'] as const).filter((g) => groupOn(settings, g)) : [];
  return Promise.all(reports.map(async (r) => {
    const given = reviews.some((x) => x.employeeUserId === r.userId);
    const todo: ('goal' | 'feedback' | 'reviewers')[] = [];
    if (goals.some((g) => g.userId === r.userId)) todo.push('goal');
    if (period && !given) todo.push('feedback');
    if (pickable.some((g) => !reviewerDocs.some((d) => d.subjectUserId === r.userId && d.group === g))) todo.push('reviewers');
    return { ...(await cardOf(r)), group: 'review' as const, given, last: null, todo };
  }));
}

/** Everyone the viewer is asked to give feedback to in one period's window. */
async function listsFor(org: string, viewer: User, settings: Feedback360Settings, period: string, now: Date): Promise<GiveLists> {
  const [mine, picks, reports, boss] = await Promise.all([
    feedback360Replies().find({ org, giverUserId: viewer.userId }, { projection: { _id: 0, subjectUserId: 1, group: 1, period: 1 } }).toArray(),
    feedback360Reviewers().find({ org, period, giverUserIds: viewer.userId }, { projection: { _id: 0, subjectUserId: 1, group: 1 } }).toArray(),
    activeReports(org, viewer.userId),
    currentManager(org, viewer),
  ]);
  const givenNow = (subject: string, group: string) => mine.some((r) => r.subjectUserId === subject && r.group === group && r.period === period);
  const lastOf = (subject: string, group: string) => {
    const ps = mine.filter((r) => r.subjectUserId === subject && r.group === group && r.period < period).map((r) => r.period).sort();
    return ps.length ? monthShort(ps[ps.length - 1]!) : null;
  };

  const ids = [...new Set([...picks.map((p) => p.subjectUserId), ...(boss ? [boss.userId] : [])])];
  const [people, listed] = await Promise.all([usersById(org, ids), listedIds(org, ids)]);
  const person = async (userId: string, group: PickedGroup): Promise<GivePerson | null> => {
    const u = people.get(userId);
    if (!u || !listed.has(userId) || userId === viewer.userId) return null;
    return { ...(await cardOf(u)), group, given: givenNow(userId, group), last: lastOf(userId, group) };
  };

  // Your manager: when the viewer is one of the manager's team givers (upward feedback).
  let manager: GivePerson | null = null;
  if (boss && groupOn(settings, 'team')) {
    const givers = await giversOf(org, boss.userId, period, 'team');
    if (givers.ids.includes(viewer.userId)) manager = await person(boss.userId, 'team');
  }

  // Everyone the viewer was picked for in a group. Their manager's team pick is the manager slot above.
  const picked = async (group: PickedGroup) =>
    (await Promise.all(picks.filter((p) => p.group === group && !(group === 'team' && p.subjectUserId === boss?.userId)).map((p) => person(p.subjectUserId, group)))).filter((p): p is GivePerson => !!p);
  const peers = groupOn(settings, 'team') ? await picked('team') : [];

  // Your team: a manager reviews their reports (the monthly review), then any peers they were picked for;
  // anyone else, the peers they were picked for.
  let team: GiveLists['team'];
  if (reports.length) {
    const own = await reportsWithTodo(org, viewer, settings, reports, period, now);
    team = { kind: 'reports', named: namedOf(settings, 'team'), people: [...own, ...peers] };
  } else {
    team = { kind: 'peers', named: namedOf(settings, 'team'), people: peers };
  }

  const stakeholders = { named: namedOf(settings, 'stakeholders'), people: groupOn(settings, 'stakeholders') ? await picked('stakeholders') : [] };
  const collaborators = { named: namedOf(settings, 'collaborators'), people: groupOn(settings, 'collaborators') ? await picked('collaborators') : [] };

  // Self-review: goes to the viewer's manager, so only while they have one.
  const self = settings.self?.on && boss ? { given: givenNow(viewer.userId, 'self'), managerName: boss.name } : null;

  const all = [...(manager ? [manager] : []), ...team.people, ...stakeholders.people, ...collaborators.people];
  const total = all.length + (self ? 1 : 0);
  const given = all.filter((p) => p.given).length + (self?.given ? 1 : 0);
  return { given, total, self, manager, team, stakeholders, collaborators };
}

/** The viewer's Give list for the open window. */
export async function giveFor(org: string, viewer: User, now = new Date()): Promise<GiveView> {
  const settings = await setup(org);
  if (settings === null) return { enabled: false };
  if (!settings) return { enabled: true, setUp: false };
  const window = await openWindow(org, now);
  const [next, last] = window ? [null, null] : await Promise.all([pickWindow(org, now), lastClosedWindow(org, now)]);
  const base = {
    enabled: true as const,
    setUp: true as const,
    window: window ? { period: window.period, opensOn: window.opensOn, closesOn: window.closesOn } : null,
    nextOpensOn: next?.opensOn ?? null,
    nextClosesOn: next?.closesOn ?? null,
    voiceSeconds: Number(settings.voiceSeconds) > 0 ? Number(settings.voiceSeconds) : null,
    minReplies: Number(settings.minReplies) || 1,
  };
  if (window) return { ...base, closed: null, ...(await listsFor(org, viewer, settings, window.period, now)) };
  const empty: GiveLists = { given: 0, total: 0, self: null, manager: null, team: { kind: 'peers', named: namedOf(settings, 'team'), people: [] }, stakeholders: { named: namedOf(settings, 'stakeholders'), people: [] }, collaborators: { named: namedOf(settings, 'collaborators'), people: [] } };
  let closed: Extract<GiveView, { setUp: true }>['closed'] = null;
  if (last) {
    // Between windows nothing can be given; say what the last one left ungiven.
    const lists = await listsFor(org, viewer, settings, last.period, now);
    if (lists.total) closed = { period: last.period, closesOn: last.closesOn, given: lists.given, total: lists.total, missed: lists.total - lists.given };
  }
  // Between windows there's nothing to give, but a manager still sees every report: goals and reviewer
  // picks don't wait for the feedback window.
  const reports = await activeReports(org, viewer.userId);
  if (!reports.length) return { ...base, closed, ...empty };
  return { ...base, closed, ...empty, team: { kind: 'reports', named: namedOf(settings, 'team'), people: await reportsWithTodo(org, viewer, settings, reports, null, now) } };
}

export interface GivePage {
  subject: PersonCard;
  group: Feedback360ReplyGroup;
  /** Whether the subject sees the viewer's name (a named group, or a self-review). */
  named: boolean;
  /** Replies an anonymous group needs before anything shows. */
  minReplies: number;
  /** For a self-review: the manager it goes to. */
  managerName: string | null;
  questions: { id: string; text: string }[];
  window: { period: string; opensOn: string; closesOn: string } | null;
  voiceSeconds: number | null;
  /** The viewer may send now (window open, on the list, not sent yet). */
  canGive: boolean;
  sentAt: string | null;
  /** What the viewer gave this person in this group before, newest month first. */
  history: { period: string; sentAt: string; answers: { question: string; score: number; comment: string | null }[] }[];
  /** Nothing given to this person in this group before. */
  firstTime: boolean;
  /** Who the subject is to the viewer: their manager, themselves, or the group they give in. */
  relation: 'manager' | Feedback360ReplyGroup;
  /** YYYY-MM-DD, when the subject joined after the previous window opened (a new joiner); else null. */
  joinedOn: string | null;
}

async function mayGive(org: string, viewer: User, subjectUserId: string, group: Feedback360ReplyGroup, period: string, settings: Feedback360Settings): Promise<boolean> {
  if (group === 'self') return subjectUserId === viewer.userId && settings.self?.on === true && !!(await currentManager(org, viewer));
  if (!groupOn(settings, group) || subjectUserId === viewer.userId) return false;
  return (await giversOf(org, subjectUserId, period, group)).ids.includes(viewer.userId);
}

const GROUPS: Feedback360ReplyGroup[] = ['team', 'stakeholders', 'collaborators', 'self'];

/** One person's page in Give: only what the viewer gave them, and the form for the open month. */
export async function givePage(org: string, viewer: User, subjectUserId: string, groupIn: unknown, now = new Date()): Promise<GivePage> {
  const settings = await setup(org);
  if (!settings) throw new GrowError(409, 'Feedback isn’t set up yet');
  const group = GROUPS.find((g) => g === groupIn);
  if (!group) throw new GrowError(400, 'Pick a group');
  const subject = await users().findOne({ org, userId: subjectUserId }, { projection: USER_FIELDS });
  if (!subject) throw new GrowError(404, 'This person isn’t in your company');
  const window = await openWindow(org, now);
  const history = await feedback360Replies().find({ org, subjectUserId, giverUserId: viewer.userId, group }, { projection: { _id: 0 } }).sort({ period: -1 }).toArray();
  const allowed = window ? await mayGive(org, viewer, subjectUserId, group, window.period, settings) : false;
  if (!allowed && !history.length) throw new GrowError(403, 'You aren’t asked to give this person feedback');
  const sentNow = window ? history.find((h) => h.period === window.period) : undefined;
  const manager = group === 'self' && viewer.managerUserId ? await users().findOne({ org, userId: viewer.managerUserId }, { projection: { _id: 0, name: 1 } }) : null;
  // A new joiner: joined after the window before this one opened, so there was no earlier chance to give.
  const before = await feedback360Windows().find({ org, period: { $lt: window?.period ?? todayIst(now).slice(0, 7) } }, { projection: { _id: 0, opensOn: 1 } }).sort({ period: -1 }).limit(1).toArray();
  const joined = subject.joiningDate ? new Date(subject.joiningDate).toISOString().slice(0, 10) : null;
  const joinedOn = joined && before[0] && joined >= before[0].opensOn ? joined : null;
  return {
    subject: await cardOf(subject as never),
    group,
    named: group === 'self' || namedOf(settings, group),
    minReplies: Number(settings.minReplies) || 1,
    managerName: manager?.name ?? null,
    questions: (await questionsFor(org, settings, subjectUserId, group)).map((q) => ({ id: q.id, text: q.text })),
    window: window ? { period: window.period, opensOn: window.opensOn, closesOn: window.closesOn } : null,
    voiceSeconds: Number(settings.voiceSeconds) > 0 ? Number(settings.voiceSeconds) : null,
    canGive: allowed && !sentNow,
    sentAt: sentNow ? new Date(sentNow.sentAt).toISOString() : null,
    history: history.map((h) => ({ period: h.period, sentAt: new Date(h.sentAt).toISOString(), answers: h.answers.map((a) => ({ question: a.question, score: a.score, comment: a.comment?.trim() || null })) })),
    firstTime: !history.length,
    relation: group !== 'self' && subjectUserId === viewer.managerUserId ? 'manager' : group,
    joinedOn,
  };
}

/** Sends the viewer's feedback for the open month. Every question needs 1–5 stars; comments are optional. */
export async function sendGive(org: string, viewer: User, subjectUserId: string, body: { group?: unknown; answers?: unknown }, now = new Date()) {
  const settings = await setup(org);
  if (!settings) throw new GrowError(409, 'Feedback isn’t set up yet');
  const group = GROUPS.find((g) => g === body.group);
  if (!group) throw new GrowError(400, 'Pick a group');
  const window = await openWindow(org, now);
  if (!window) throw new GrowError(409, 'Feedback isn’t open right now');
  if (!(await mayGive(org, viewer, subjectUserId, group, window.period, settings))) throw new GrowError(403, 'You aren’t asked to give this person feedback');
  const questions = await questionsFor(org, settings, subjectUserId, group);
  if (!questions.length) throw new GrowError(409, 'No questions are set up for this group yet');
  const given = Array.isArray(body.answers) ? (body.answers as Record<string, unknown>[]) : [];
  const answers: Feedback360Answer[] = questions.map((q) => {
    const a = given.find((x) => x && x.questionId === q.id);
    const score = Number(a?.score);
    if (!Number.isInteger(score) || score < 1 || score > 5) throw new GrowError(400, `Rate “${q.text}” from 1 to 5`);
    const comment = typeof a?.comment === 'string' ? a.comment.trim().slice(0, 1500) : '';
    return { questionId: q.id, question: q.text, score, ...(comment ? { comment } : {}) };
  });
  if (await feedback360Replies().findOne({ org, period: window.period, subjectUserId, giverUserId: viewer.userId, group }, { projection: { _id: 1 } })) {
    throw new GrowError(409, 'You’ve already sent this month’s feedback');
  }
  try {
    await feedback360Replies().insertOne({ org, period: window.period, subjectUserId, giverUserId: viewer.userId, group, answers, sentAt: now });
  } catch (e) {
    if ((e as { code?: number }).code === 11000) throw new GrowError(409, 'You’ve already sent this month’s feedback');
    throw e;
  }
  return { sent: true, period: window.period, closesOn: window.closesOn };
}

const REFINE_SYSTEM = `You tidy a spoken workplace feedback comment before it is sent. Return JSON only: {"text":"…","changes":["…"]}
- text: the same point in 1 to 3 plain, kind sentences. Remove fillers ("um", "like", "so"), repetition and false starts. Keep the speaker's meaning, examples and tone; never add praise, criticism or facts.
- When the comment is anonymous, remove anything that could identify the speaker: dates and days ("last Tuesday"), meetings, clients, projects, places, their own role or names. Say it generally instead.
- changes: up to 4 short lines saying what you changed, e.g. "Removed “last Tuesday’s client review”: it could identify you", "Took out fillers". Empty if nothing changed.
- Write in the comment's language.`;

/** Suwi's version of a spoken comment: tidied, and for an anonymous group nothing that could identify the speaker. */
export async function refineGive(org: string, viewer: User, body: { text?: unknown; question?: unknown; anonymous?: unknown }) {
  const text = typeof body.text === 'string' ? body.text.trim().slice(0, 3000) : '';
  if (!text) throw new GrowError(400, 'Say or write something first');
  const suwi = await settingsFor(org);
  if (!suwi.enabled || (await spentThisMonthUsd(org)) >= suwi.monthlyBudgetUsd) return { text, changes: [], refined: false };
  const anonymous = body.anonymous === true;
  const question = typeof body.question === 'string' ? body.question.slice(0, 160) : '';
  const reply = await callModel({
    model: SUWI_SMALL_MODEL,
    system: REFINE_SYSTEM,
    maxTokens: 500,
    thinking: 'minimal',
    messages: [{ role: 'user', content: `Question: ${question || 'not named'}\nAnonymous: ${anonymous ? 'yes' : 'no'}\nWhat they said:\n${text}` }],
  });
  const cost = costUsd(reply.model || SUWI_SMALL_MODEL, reply.usage);
  await auditCol().insertOne({ org, userId: viewer.userId, kind: 'feedback360-refine', at: new Date(), page: 'grow-give', question: 'Refine a feedback comment', model: reply.model || SUWI_SMALL_MODEL, costUsd: cost } as never).catch(() => undefined);
  const raw = reply.content.filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text').map((b) => b.text).join('');
  try {
    const m = raw.replace(/```(?:json)?/gi, '').match(/\{[\s\S]*\}/);
    const o = m ? (JSON.parse(m[0]) as { text?: unknown; changes?: unknown }) : {};
    const out = typeof o.text === 'string' && o.text.trim() ? o.text.trim().slice(0, 1500) : text;
    const changes = Array.isArray(o.changes) ? o.changes.filter((c): c is string => typeof c === 'string' && !!c.trim()).map((c) => c.trim().slice(0, 160)).slice(0, 4) : [];
    return { text: out, changes, refined: out !== text };
  } catch {
    return { text, changes: [], refined: false };
  }
}

export const _test = { todayIst };
