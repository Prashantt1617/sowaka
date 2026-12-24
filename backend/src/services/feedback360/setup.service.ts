/**
 * Setup › Performance › 360 feedback (features.feedback360): what HR sets up on the dashboard for Grow.
 *
 *   settings   which groups give feedback, how much each counts, whether names show, their questions,
 *              the self-review, the fewest replies an anonymous group needs
 *   windows    when each month's feedback opens and closes
 *   quarters   each quarter's goal dates
 *   progress   for one window: who was asked about each person and who has replied (counts only,
 *              never who said what)
 *
 * Nothing here has a default: a company that has saved nothing is "not set up" in the app.
 */
import {
  feedback360Replies, feedback360Reviewers, feedback360Settings, feedback360Windows, feedbackRecords, growGoalQuarters, growGoals, users,
} from '../../config/db';
import {
  FEEDBACK360_GROUPS, type Feedback360Group, type Feedback360GroupSettings, type Feedback360Question, type Feedback360Settings,
} from '../../models/feedback360.model';
import type { GrowGoalQuarter } from '../../models/goals.model';
import { ACTIVE, GrowError, todayIst } from './people';
import { quarterLabel } from '../goals.service';

const MAX_QUESTIONS = 10;
const MAX_QUESTION_LENGTH = 140;
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const QUARTER = /^\d{4}-Q[1-4]$/;
const GROUP_NAME: Record<Feedback360Group | 'self', string> = { manager: 'Manager', team: 'Team', stakeholders: 'Stakeholders', collaborators: 'Collaborators', self: 'Self-review' };

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'question';

/** HR's questions for one group: their words trimmed, an id kept when it has one and made from the words when new. */
function questionsOf(raw: unknown, group: string): Feedback360Question[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw new GrowError(400, `${GROUP_NAME[group as Feedback360Group] ?? group}: questions must be a list`);
  if (raw.length > MAX_QUESTIONS) throw new GrowError(400, `${GROUP_NAME[group as Feedback360Group] ?? group}: at most ${MAX_QUESTIONS} questions`);
  const out: Feedback360Question[] = [];
  for (const item of raw) {
    const q = (item ?? {}) as { id?: unknown; text?: unknown };
    const text = String(q.text ?? '').trim().replace(/\s+/g, ' ');
    if (!text) continue;
    if (text.length > MAX_QUESTION_LENGTH) throw new GrowError(400, `A question can be up to ${MAX_QUESTION_LENGTH} characters`);
    let id = typeof q.id === 'string' && /^[a-z0-9-]{1,60}$/.test(q.id) ? q.id : `${group}-${slug(text)}`;
    for (let n = 2; out.some((x) => x.id === id); n++) id = `${group}-${slug(text)}-${n}`;
    if (out.some((x) => x.text.toLowerCase() === text.toLowerCase())) throw new GrowError(400, `“${text}” is there twice`);
    out.push({ id, text });
  }
  return out;
}

const view = (s: Feedback360Settings | null) => (s ? {
  groups: FEEDBACK360_GROUPS.map((key) => {
    const g = s.groups.find((x) => x.key === key);
    return { key, on: g?.on === true, weight: Number(g?.weight) || 0, named: g?.named === true, questions: g?.questions ?? [] };
  }),
  minReplies: Number(s.minReplies) >= 1 ? Number(s.minReplies) : null,
  self: { on: s.self?.on === true, questions: s.self?.questions ?? [] },
  showAnonymousReplies: s.showAnonymousReplies === true,
  voiceSeconds: Number(s.voiceSeconds) > 0 ? Number(s.voiceSeconds) : null,
} : null);

/** Everything the setup page shows. */
export async function getSetup(org: string, now = new Date()) {
  const today = todayIst(now);
  const [settings, windows, quarters] = await Promise.all([
    feedback360Settings().findOne({ org }, { projection: { _id: 0 } }),
    feedback360Windows().find({ org }, { projection: { _id: 0 } }).sort({ period: -1 }).limit(36).toArray(),
    growGoalQuarters().find({ org }, { projection: { _id: 0 } }).sort({ startsOn: -1 }).limit(16).toArray(),
  ]);
  const [replyCounts, goalCounts] = await Promise.all([
    windows.length ? feedback360Replies().aggregate<{ _id: string; n: number }>([{ $match: { org, period: { $in: windows.map((w) => w.period) } } }, { $group: { _id: '$period', n: { $sum: 1 } } }]).toArray() : [],
    quarters.length ? growGoals().aggregate<{ _id: string; n: number }>([{ $match: { org, quarter: { $in: quarters.map((q) => q.quarter) } } }, { $group: { _id: '$quarter', n: { $sum: 1 } } }]).toArray() : [],
  ]);
  const replies = new Map(replyCounts.map((r) => [r._id, r.n]));
  const goals = new Map(goalCounts.map((r) => [r._id, r.n]));
  return {
    today,
    settings: view(settings),
    windows: windows.map((w) => ({
      period: w.period, opensOn: w.opensOn, closesOn: w.closesOn,
      state: today < w.opensOn ? 'upcoming' as const : today > w.closesOn ? 'closed' as const : 'open' as const,
      replies: replies.get(w.period) ?? 0,
    })),
    quarters: quarters.map((q) => ({
      quarter: q.quarter, label: quarterLabel(q), startsOn: q.startsOn, endsOn: q.endsOn, opensOn: q.opensOn, setBy: q.setBy, lookBackOpensOn: q.lookBackOpensOn,
      state: today < q.opensOn ? 'upcoming' as const : today > q.endsOn ? 'ended' as const : 'running' as const,
      goals: goals.get(q.quarter) ?? 0,
    })),
  };
}

/** Saves the groups, their questions and the rules. Every part is HR's: nothing is filled in for them. */
export async function saveSettings(org: string, body: Record<string, unknown>, byUserId: string | undefined, now = new Date()) {
  const given = Array.isArray(body.groups) ? (body.groups as Record<string, unknown>[]) : null;
  if (!given) throw new GrowError(400, 'Say which groups give feedback');
  const groups: Feedback360GroupSettings[] = FEEDBACK360_GROUPS.map((key) => {
    const g = given.find((x) => x?.key === key) ?? {};
    const on = g.on === true;
    const weight = Number(g.weight);
    if (on && !(Number.isInteger(weight) && weight >= 1 && weight <= 100)) throw new GrowError(400, `${GROUP_NAME[key]}: its share is a whole number from 1 to 100`);
    // The manager's feedback is their monthly review: always named, its questions are that review's parameters.
    if (key === 'manager') return { key, on, weight: on ? weight : Number.isInteger(weight) && weight >= 0 ? weight : 0, named: true };
    const questions = questionsOf(g.questions, key);
    if (on && !questions.length) throw new GrowError(400, `${GROUP_NAME[key]}: add at least one question`);
    return { key, on, weight: on ? weight : Number.isInteger(weight) && weight >= 0 ? weight : 0, named: g.named === true, questions };
  });
  if (!groups.some((g) => g.on)) throw new GrowError(400, 'Switch on at least one group');
  const minReplies = Number(body.minReplies);
  if (groups.some((g) => g.on && !g.named) && !(Number.isInteger(minReplies) && minReplies >= 2 && minReplies <= 20)) {
    throw new GrowError(400, 'Fewest replies for an anonymous group: a whole number from 2 to 20');
  }
  const selfRaw = (body.self ?? {}) as { on?: unknown; questions?: unknown };
  const self = { on: selfRaw.on === true, questions: questionsOf(selfRaw.questions, 'self') };
  if (self.on && !self.questions.length) throw new GrowError(400, 'Self-review: add at least one question');
  const voice = body.voiceSeconds == null || body.voiceSeconds === '' ? null : Number(body.voiceSeconds);
  if (voice != null && !(Number.isInteger(voice) && voice >= 10 && voice <= 600)) throw new GrowError(400, 'Spoken comments: 10 to 600 seconds');

  const set: Partial<Feedback360Settings> = { groups, self, showAnonymousReplies: body.showAnonymousReplies === true, updatedAt: now, ...(byUserId ? { updatedByUserId: byUserId } : {}) };
  if (Number.isInteger(minReplies) && minReplies >= 2) set.minReplies = minReplies;
  if (voice != null) set.voiceSeconds = voice;
  await feedback360Settings().updateOne({ org }, { $set: set, $unset: { ...(voice == null ? { voiceSeconds: '' } : {}) }, $setOnInsert: { org } }, { upsert: true });
  return getSetup(org, now);
}

const dayOf = (v: unknown, what: string) => {
  const s = String(v ?? '');
  if (!DAY.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) throw new GrowError(400, `${what}: pick a date`);
  return s;
};

/** Adds a month's window or moves its dates. A window that has closed stays as it was: its replies are out. */
export async function saveWindow(org: string, periodRaw: string, body: Record<string, unknown>, now = new Date()) {
  const period = String(periodRaw);
  if (!PERIOD.test(period)) throw new GrowError(400, 'Pick the month the feedback is about');
  const opensOn = dayOf(body.opensOn, 'Opens on');
  const closesOn = dayOf(body.closesOn, 'Closes on');
  if (closesOn < opensOn) throw new GrowError(400, 'It closes before it opens');
  const today = todayIst(now);
  const existing = await feedback360Windows().findOne({ org, period }, { projection: { _id: 0 } });
  if (existing && existing.closesOn < today) throw new GrowError(409, 'This month’s feedback has closed and people can read it: its dates can’t change');
  if (closesOn < today) throw new GrowError(400, 'The closing date has passed');
  // Two windows open on the same day would leave people with two lists to answer.
  const clash = await feedback360Windows().findOne({ org, period: { $ne: period }, opensOn: { $lte: closesOn }, closesOn: { $gte: opensOn } }, { projection: { _id: 0, period: 1 } });
  if (clash) throw new GrowError(409, `These dates overlap ${clash.period}’s window`);
  await feedback360Windows().updateOne({ org, period }, { $set: { opensOn, closesOn }, $setOnInsert: { org, period, createdAt: now } }, { upsert: true });
  return getSetup(org, now);
}

/** Removes a window nobody has replied in. */
export async function deleteWindow(org: string, period: string, now = new Date()) {
  if (await feedback360Replies().countDocuments({ org, period }, { limit: 1 })) throw new GrowError(409, 'People have already replied for this month');
  await feedback360Windows().deleteOne({ org, period });
  await feedback360Reviewers().deleteMany({ org, period });
  return getSetup(org, now);
}

/** Adds a quarter's goal dates or moves them. */
export async function saveQuarter(org: string, quarterRaw: string, body: Record<string, unknown>, now = new Date()) {
  const quarter = String(quarterRaw);
  if (!QUARTER.test(quarter)) throw new GrowError(400, 'Pick the quarter');
  const startsOn = dayOf(body.startsOn, 'Starts on');
  const endsOn = dayOf(body.endsOn, 'Ends on');
  const opensOn = dayOf(body.opensOn, 'Goals open on');
  const setBy = dayOf(body.setBy, 'Goals set by');
  const lookBackOpensOn = dayOf(body.lookBackOpensOn, 'Look-back opens on');
  if (endsOn <= startsOn) throw new GrowError(400, 'The quarter ends before it starts');
  if (setBy < opensOn) throw new GrowError(400, 'Goals are due before they open');
  if (setBy > endsOn) throw new GrowError(400, 'Goals are due after the quarter ends');
  if (lookBackOpensOn <= setBy) throw new GrowError(400, 'The look-back opens before goals are due');
  const clash = await growGoalQuarters().findOne({ org, quarter: { $ne: quarter }, startsOn: { $lte: endsOn }, endsOn: { $gte: startsOn } }, { projection: { _id: 0, quarter: 1 } });
  if (clash) throw new GrowError(409, `These dates overlap ${clash.quarter}`);
  const set: Partial<GrowGoalQuarter> = { startsOn, endsOn, opensOn, setBy, lookBackOpensOn, updatedAt: now };
  await growGoalQuarters().updateOne({ org, quarter }, { $set: set, $setOnInsert: { org, quarter, createdAt: now } }, { upsert: true });
  return getSetup(org, now);
}

/** Removes a quarter nobody has written a goal for. */
export async function deleteQuarter(org: string, quarter: string, now = new Date()) {
  if (await growGoals().countDocuments({ org, quarter }, { limit: 1 })) throw new GrowError(409, 'People have already written goals for this quarter');
  await growGoalQuarters().deleteOne({ org, quarter });
  return getSetup(org, now);
}

type Tally = { asked: number; replied: number };

/**
 * One window, person by person: how many were asked in each group and how many have replied, whether the
 * self-review and the manager's monthly review are in. Counts only: who replied is never sent.
 */
export async function windowProgress(org: string, periodRaw: string) {
  const period = String(periodRaw);
  const [window, settings] = await Promise.all([
    feedback360Windows().findOne({ org, period }, { projection: { _id: 0 } }),
    feedback360Settings().findOne({ org }, { projection: { _id: 0 } }),
  ]);
  if (!window) throw new GrowError(404, 'No window for this month');
  const on = (key: Feedback360Group) => settings?.groups.some((g) => g.key === key && g.on) === true;
  const groups = (['team', 'stakeholders', 'collaborators'] as const).filter(on);
  const people = await users().find({ org, ...ACTIVE, hiddenFromDirectory: { $ne: true } } as never, { projection: { _id: 0, userId: 1, name: 1, employeeId: 1, department: 1, managerUserId: 1 } }).sort({ name: 1 }).toArray();
  const [reviewers, replies, reviews] = await Promise.all([
    feedback360Reviewers().find({ org, period }, { projection: { _id: 0, subjectUserId: 1, group: 1, giverUserIds: 1 } }).toArray(),
    feedback360Replies().find({ org, period }, { projection: { _id: 0, subjectUserId: 1, group: 1 } }).toArray(),
    on('manager') ? feedbackRecords().find({ employeeUserId: { $in: people.map((p) => p.userId) }, period, status: 'sent' } as never, { projection: { _id: 0, employeeUserId: 1 } }).toArray() : Promise.resolve([]),
  ]);
  const reports = new Map<string, number>();
  for (const p of people) if (p.managerUserId) reports.set(p.managerUserId, (reports.get(p.managerUserId) ?? 0) + 1);
  const nameOf = new Map(people.map((p) => [p.userId, p.name]));
  const reviewed = new Set(reviews.map((r) => r.employeeUserId));
  const rows = people.map((p) => {
    const tally = Object.fromEntries(groups.map((g) => {
      const picked = reviewers.find((r) => r.subjectUserId === p.userId && r.group === g);
      // The team group falls back to the person's own reports when nobody was picked.
      const asked = picked ? picked.giverUserIds.length : g === 'team' ? reports.get(p.userId) ?? 0 : 0;
      return [g, { asked, replied: replies.filter((r) => r.subjectUserId === p.userId && r.group === g).length } satisfies Tally];
    })) as Partial<Record<'team' | 'stakeholders' | 'collaborators', Tally>>;
    return {
      userId: p.userId, name: p.name, employeeId: p.employeeId ?? null, department: p.department ?? null,
      manager: p.managerUserId ? nameOf.get(p.managerUserId) ?? null : null,
      groups: tally,
      self: settings?.self?.on === true ? replies.some((r) => r.subjectUserId === p.userId && r.group === 'self') : null,
      managerReview: on('manager') ? (p.managerUserId ? reviewed.has(p.userId) : null) : null,
    };
  });
  return { period, opensOn: window.opensOn, closesOn: window.closesOn, groups, selfOn: settings?.self?.on === true, managerOn: on('manager'), people: rows };
}
