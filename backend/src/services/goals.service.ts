/**
 * Grow › Goals (features.feedback360; models/goals.model.ts). One goal a quarter, on HR's dates.
 *
 * The person: writes their goal (their own, or from one of Suwi's ideas, which come from Suwi's feedback
 * summaries: no extra model call), sends it to their manager, edits it while it waits, reads the manager's
 * suggested changes and sends it again, keeps private notes for the 1:1, and looks back at the end.
 * The manager: approves it or suggests changes (a note; the person rewrites it, the manager never
 * overwrites it), keeps their own notes, and after the person's look-back sends HR a review the person
 * never sees.
 */
import { randomUUID } from 'node:crypto';
import { feedback360Summaries, growGoalQuarters, growGoals, users } from '../config/db';
import { GOAL_RATINGS, type GoalRating, type GrowGoal, type GrowGoalQuarter } from '../models/goals.model';
import type { User } from '../models/user.model';
import { feedback360On } from './feedback360/received.service';
import { cardOf, GrowError, personForManager, todayIst, USER_FIELDS } from './feedback360/people';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthOf = (day: string) => MONTHS[Number(day.slice(5, 7)) - 1] ?? '';
/** "Jan – Mar 2027" */
export const quarterLabel = (q: Pick<GrowGoalQuarter, 'startsOn' | 'endsOn'>) => `${monthOf(q.startsOn)} – ${monthOf(q.endsOn)} ${q.endsOn.slice(0, 4)}`;
const istDay = (d: Date | string | undefined) => (d ? new Date(new Date(d).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10) : null);
const hasNumber = (text: string) => /\d/.test(text);

const GROUP_FROM: Record<string, string> = { manager: 'your manager', team: 'your team', stakeholders: 'stakeholders', collaborators: 'collaborators' };

async function enabled(org: string) {
  if (!(await feedback360On(org))) throw new GrowError(403, 'Goals aren’t switched on for your company');
}

/** The quarters HR has set up that have opened, newest first. */
async function openedQuarters(org: string, now: Date): Promise<GrowGoalQuarter[]> {
  return growGoalQuarters().find({ org, opensOn: { $lte: todayIst(now) } }, { projection: { _id: 0 } }).sort({ startsOn: -1 }).limit(8).toArray();
}

type QuarterView = {
  quarter: string;
  label: string;
  startsOn: string;
  endsOn: string;
  setBy: string;
  lookBackOpensOn: string;
  /** Today is on or after the look-back day. */
  lookBackOpen: boolean;
  ended: boolean;
};

const quarterView = (q: GrowGoalQuarter, today: string): QuarterView => ({
  quarter: q.quarter,
  label: quarterLabel(q),
  startsOn: q.startsOn,
  endsOn: q.endsOn,
  setBy: q.setBy,
  lookBackOpensOn: q.lookBackOpensOn,
  lookBackOpen: today >= q.lookBackOpensOn,
  ended: today > q.endsOn,
});

/** The goal as the person sees it: never the manager's notes or review. */
function forPerson(g: GrowGoal) {
  return {
    id: g.id,
    quarter: g.quarter,
    text: g.text,
    fromIdea: g.fromIdea ?? null,
    status: g.status,
    sentAt: istDay(g.sentAt),
    suggestion: g.status === 'changes' && g.suggestion ? { note: g.suggestion.note, at: istDay(g.suggestion.at) } : null,
    /** The version before the latest suggestion, for "See what you sent". */
    previousText: g.versions.length > 1 ? g.versions[g.versions.length - 2]!.text : null,
    approvedAt: istDay(g.approvedAt),
    myNotes: (g.myNotes ?? []).map((n) => ({ text: n.text, at: istDay(n.at) })).reverse(),
    lookBack: g.lookBack ? { rating: g.lookBack.rating, text: g.lookBack.text, sentAt: istDay(g.lookBack.sentAt) } : null,
  };
}

/** What the person sees of their own goal: the manager's review never shows, not even that it was sent. */
const forOwner = (g: GrowGoal) => ({ ...forPerson(g), status: g.status === 'reviewed' ? ('lookedBack' as const) : g.status });

/** Joined after the quarter started and has no goal for it: their first goal is for the next quarter. */
function joinedMidQuarter(joiningDate: Date | string | undefined, q: GrowGoalQuarter, hasGoal: boolean) {
  const joined = istDay(joiningDate);
  return { joiner: !!joined && joined > q.startsOn && !hasGoal, joinedOn: joined };
}

/** Suwi's ideas: the "where you could grow" lines of the person's latest feedback summaries. */
async function ideasFor(org: string, userId: string) {
  const sums = await feedback360Summaries().find({ org, subjectUserId: userId, group: { $ne: 'self' } as never }, { projection: { _id: 0, period: 1, group: 1, grow: 1 } }).sort({ period: -1 }).limit(12).toArray();
  const latest = sums[0]?.period;
  const out: { title: string; from: string }[] = [];
  for (const s of sums.filter((x) => x.period === latest || x.period === sums[1]?.period)) {
    for (const g of s.grow) if (!out.some((o) => o.title.toLowerCase() === g.toLowerCase())) out.push({ title: g, from: GROUP_FROM[s.group] ?? s.group });
  }
  return out.slice(0, 3);
}

/** The person's Goals tab. */
export async function goalsFor(org: string, viewer: User, now = new Date()) {
  if (!(await feedback360On(org))) return { enabled: false as const };
  const today = todayIst(now);
  const quarters = await openedQuarters(org, now);
  if (!quarters.length) return { enabled: true as const, setUp: false as const };
  const goals = await growGoals().find({ org, userId: viewer.userId, quarter: { $in: quarters.map((q) => q.quarter) } }, { projection: { _id: 0 } }).toArray();
  const current = quarters[0]!;
  const { joiner, joinedOn } = joinedMidQuarter(viewer.joiningDate, current, goals.some((g) => g.quarter === current.quarter));
  const manager = viewer.managerUserId ? await users().findOne({ org, userId: viewer.managerUserId }, { projection: { _id: 0, name: 1 } }) : null;
  // An earlier quarter whose goal still needs the person's look-back.
  const due = quarters.slice(1).map((q) => ({ q, g: goals.find((g) => g.quarter === q.quarter) })).find(({ q, g }) => g && g.status === 'approved' && today >= q.lookBackOpensOn);
  const next = await growGoalQuarters().findOne({ org, opensOn: { $gt: today } }, { projection: { _id: 0 }, sort: { opensOn: 1 } });
  const mine = goals.find((g) => g.quarter === current.quarter);
  return {
    enabled: true as const,
    setUp: true as const,
    today,
    managerName: manager?.name ?? null,
    current: { ...quarterView(current, today), canWrite: !mine || mine.status === 'waiting' || mine.status === 'changes', joiner, joinedOn: joiner ? joinedOn : null, goal: mine ? forOwner(mine) : null },
    lookBackDue: due ? { ...quarterView(due.q, today), goal: forOwner(due.g!) } : null,
    next: next ? { label: quarterLabel(next), opensOn: next.opensOn } : null,
    ideas: !mine && !joiner ? await ideasFor(org, viewer.userId) : [],
    past: quarters.slice(1)
      .filter((q) => q.endsOn.slice(0, 4) >= String(Number(today.slice(0, 4)) - 1))
      .map((q) => ({ q, g: goals.find((g) => g.quarter === q.quarter) }))
      .filter(({ g }) => !!g && (!due || g.quarter !== due.g!.quarter))
      .map(({ q, g }) => ({ ...quarterView(q, today), goal: forOwner(g!) })),
  };
}

/** Writes (or rewrites, while it waits or after suggested changes) the person's goal for the open quarter. */
export async function sendGoal(org: string, viewer: User, body: { text?: unknown; fromIdea?: unknown }, now = new Date()) {
  await enabled(org);
  const text = typeof body.text === 'string' ? body.text.trim().slice(0, 1200) : '';
  if (text.length < 10) throw new GrowError(400, 'Write what you will achieve, with a number');
  if (!viewer.managerUserId) throw new GrowError(409, 'You need a manager to send a goal to');
  const quarter = (await openedQuarters(org, now))[0];
  if (!quarter) throw new GrowError(409, 'Goals aren’t open right now');
  const today = todayIst(now);
  if (today > quarter.endsOn) throw new GrowError(409, 'This quarter has ended');
  const joined = istDay(viewer.joiningDate);
  const existing = await growGoals().findOne({ org, userId: viewer.userId, quarter: quarter.quarter });
  if (!existing && joined && joined > quarter.startsOn) throw new GrowError(409, 'You joined partway through this quarter, so your first goal is for next quarter');
  const idea = body.fromIdea && typeof body.fromIdea === 'object' ? (body.fromIdea as Record<string, unknown>) : null;
  const fromIdea = idea && typeof idea.title === 'string' ? { title: idea.title.slice(0, 160), from: String(idea.from ?? '').slice(0, 60) } : null;
  if (existing) {
    if (existing.status !== 'waiting' && existing.status !== 'changes') throw new GrowError(409, 'Your manager has already approved this goal');
    await growGoals().updateOne(
      { id: existing.id },
      { $set: { text, status: 'waiting', sentAt: now, updatedAt: now, ...(fromIdea ? { fromIdea } : {}) }, $push: { versions: { text, sentAt: now } } },
    );
  } else {
    await growGoals().insertOne({ id: randomUUID(), org, userId: viewer.userId, quarter: quarter.quarter, text, fromIdea, status: 'waiting', versions: [{ text, sentAt: now }], sentAt: now, createdAt: now, updatedAt: now });
  }
  return goalsFor(org, viewer, now);
}

async function ownGoal(org: string, viewer: User, id: string) {
  const g = await growGoals().findOne({ org, id, userId: viewer.userId });
  if (!g) throw new GrowError(404, 'Goal not found');
  return g;
}

/** A private note for the 1:1: the person's on their own goal, or the manager's on a report's. */
export async function addGoalNote(org: string, viewer: User, id: string, body: { text?: unknown }, now = new Date()) {
  await enabled(org);
  const text = typeof body.text === 'string' ? body.text.trim().slice(0, 600) : '';
  if (!text) throw new GrowError(400, 'Write a note first');
  const g = await growGoals().findOne({ org, id });
  if (!g) throw new GrowError(404, 'Goal not found');
  if (g.userId === viewer.userId) {
    await growGoals().updateOne({ id }, { $push: { myNotes: { text, at: now } }, $set: { updatedAt: now } });
    return goalsFor(org, viewer, now);
  }
  const subject = await personForManager(org, viewer, g.userId);
  if (subject.managerUserId !== viewer.userId) throw new GrowError(403, 'Only their manager keeps notes on their goal');
  await growGoals().updateOne({ id }, { $push: { managerNotes: { text, at: now } }, $set: { updatedAt: now } });
  return personGoals(org, viewer, g.userId, now);
}

const rating = (v: unknown): GoalRating => {
  const r = GOAL_RATINGS.find((x) => x === v);
  if (!r) throw new GrowError(400, 'Pick how it went');
  return r;
};

/** The person's look-back: compulsory, the same 4-point scale as the manager's, to the manager and HR. */
export async function sendLookBack(org: string, viewer: User, id: string, body: { rating?: unknown; text?: unknown }, now = new Date()) {
  await enabled(org);
  const g = await ownGoal(org, viewer, id);
  const q = await growGoalQuarters().findOne({ org, quarter: g.quarter });
  if (!q || todayIst(now) < q.lookBackOpensOn) throw new GrowError(409, 'Your look-back isn’t open yet');
  if (g.status !== 'approved') throw new GrowError(409, g.lookBack ? 'You’ve already sent your look-back' : 'Your goal isn’t approved yet');
  const text = typeof body.text === 'string' ? body.text.trim().slice(0, 2000) : '';
  if (text.length < 10) throw new GrowError(400, 'Say what you did and what got in the way');
  await growGoals().updateOne({ id }, { $set: { status: 'lookedBack', lookBack: { rating: rating(body.rating), text, sentAt: now }, updatedAt: now } });
  return goalsFor(org, viewer, now);
}

/** The manager's view of a report's goals: the current one with Suwi's check, their notes and the review. */
export async function personGoals(org: string, viewer: User, subjectUserId: string, now = new Date()) {
  await enabled(org);
  const subject = await personForManager(org, viewer, subjectUserId);
  const first = subject.name.trim().split(/\s+/)[0] ?? subject.name;
  const canAct = subject.managerUserId === viewer.userId;
  const today = todayIst(now);
  const quarters = await openedQuarters(org, now);
  const goals = await growGoals().find({ org, userId: subjectUserId, quarter: { $in: quarters.map((q) => q.quarter) } }, { projection: { _id: 0 } }).toArray();
  const byQ = new Map<string, GrowGoal>(goals.map((g) => [g.quarter, g as GrowGoal]));
  const view = (g: GrowGoal) => {
    const q = quarters.find((x) => x.quarter === g.quarter)!;
    return {
      ...forPerson(g),
      quarter: quarterView(q, today),
      myNotes: undefined,
      // The manager's own notes for the 1:1: never shown to anyone else, HR included.
      managerNotes: canAct ? (g.managerNotes ?? []).map((n) => ({ text: n.text, at: istDay(n.at) })).reverse() : [],
      managerReview: g.managerReview ? { rating: g.managerReview.rating, comment: g.managerReview.comment, sentAt: istDay(g.managerReview.sentAt) } : null,
      suggestion: g.suggestion ? { note: g.suggestion.note, at: istDay(g.suggestion.at) } : null,
      check: {
        hasNumber: hasNumber(g.text),
        fromFeedback: g.fromIdea ? `Matches ${first}’s feedback: “${g.fromIdea.title}” is room to grow` : null,
      },
    };
  };
  // What needs the manager first: a goal to review, then a look-back to answer, then the newest.
  const order = quarters.map((q) => byQ.get(q.quarter)).filter((g): g is GrowGoal => !!g);
  const focus = order.find((g) => g.status === 'waiting') ?? order.find((g) => g.status === 'lookedBack') ?? order[0] ?? null;
  const current = quarters[0];
  const mid = current ? joinedMidQuarter(subject.joiningDate, current, byQ.has(current.quarter)) : null;
  return {
    person: await cardOf(subject),
    /** Only their manager approves, suggests changes and reviews; HR can look. */
    canAct,
    today,
    current: current ? { ...quarterView(current, today), joiner: mid!.joiner, joinedOn: mid!.joiner ? mid!.joinedOn : null } : null,
    goal: focus ? view(focus) : null,
    others: order.filter((g) => g !== focus).map(view),
  };
}

/** Approve the report's goal as it is. */
export async function approveGoal(org: string, viewer: User, id: string, now = new Date()) {
  await enabled(org);
  const g = await growGoals().findOne({ org, id });
  if (!g) throw new GrowError(404, 'Goal not found');
  const subject = await personForManager(org, viewer, g.userId);
  if (subject.managerUserId !== viewer.userId) throw new GrowError(403, 'Only their manager can approve their goal');
  if (g.status !== 'waiting') throw new GrowError(409, g.status === 'changes' ? 'Waiting for them to send it again' : 'This goal is already approved');
  await growGoals().updateOne({ id }, { $set: { status: 'approved', approvedAt: now, approvedByUserId: viewer.userId, suggestion: null, updatedAt: now } });
  return personGoals(org, viewer, g.userId, now);
}

/** Suggest changes: a note the person reads; they rewrite the goal and send it again. */
export async function suggestGoalChanges(org: string, viewer: User, id: string, body: { note?: unknown }, now = new Date()) {
  await enabled(org);
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 800) : '';
  if (note.length < 5) throw new GrowError(400, 'Say what you’d like changed');
  const g = await growGoals().findOne({ org, id });
  if (!g) throw new GrowError(404, 'Goal not found');
  const subject = await personForManager(org, viewer, g.userId);
  if (subject.managerUserId !== viewer.userId) throw new GrowError(403, 'Only their manager can suggest changes');
  if (g.status !== 'waiting') throw new GrowError(409, g.status === 'changes' ? 'You’ve already suggested changes' : 'This goal is already approved');
  const suggestion = { note, at: now, byUserId: viewer.userId };
  await growGoals().updateOne({ id }, { $set: { status: 'changes', suggestion, updatedAt: now }, $push: { suggestions: suggestion } });
  return personGoals(org, viewer, g.userId, now);
}

/** The manager's end review: HR only. Opens once the person has sent their look-back. */
export async function reviewGoal(org: string, viewer: User, id: string, body: { rating?: unknown; comment?: unknown }, now = new Date()) {
  await enabled(org);
  const g = await growGoals().findOne({ org, id });
  if (!g) throw new GrowError(404, 'Goal not found');
  const subject = await personForManager(org, viewer, g.userId);
  if (subject.managerUserId !== viewer.userId) throw new GrowError(403, 'Only their manager can review their goal');
  if (g.status !== 'lookedBack') throw new GrowError(409, g.status === 'reviewed' ? 'You’ve already sent your review' : 'Their look-back comes first');
  const comment = typeof body.comment === 'string' ? body.comment.trim().slice(0, 2000) : '';
  if (comment.length < 10) throw new GrowError(400, 'Tell HR how it went');
  await growGoals().updateOne({ id }, { $set: { status: 'reviewed', managerReview: { rating: rating(body.rating), comment, sentAt: now, byUserId: viewer.userId }, updatedAt: now } });
  return personGoals(org, viewer, g.userId, now);
}

export const _goalUsers = USER_FIELDS;
