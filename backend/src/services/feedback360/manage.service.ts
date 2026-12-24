/**
 * A manager (or HR) acting for one person in Grow: picking who reviews them, the questions they are asked
 * about, and the manager's view of their feedback (Received plus their self-review) with what's still to do.
 */
import {
  feedback360PersonQuestions,
  feedback360Reviewers,
  feedback360Settings,
  growGoals,
  users,
} from '../../config/db';
import type { Feedback360Group, Feedback360ReplyGroup, Feedback360Settings } from '../../models/feedback360.model';
import type { User } from '../../models/user.model';
import { feedback360On, RECEIVED_MONTHS, receivedFor, settingsReady } from './received.service';
import { reportsWithTodo, type GivePerson } from './give.service';
import {
  activeReports,
  cardOf,
  GrowError,
  LISTED,
  listedIds,
  openWindow,
  personForManager,
  pickWindow,
  questionsFor,
  USER_FIELDS,
  usersById,
  type PersonCard,
} from './people';

type PickedGroup = Exclude<Feedback360Group, 'manager'>;
const PICKED: PickedGroup[] = ['team', 'stakeholders', 'collaborators'];

async function readySettings(org: string): Promise<Feedback360Settings> {
  if (!(await feedback360On(org))) throw new GrowError(403, 'Feedback isn’t switched on for your company');
  const settings = await feedback360Settings().findOne({ org }, { projection: { _id: 0 } });
  if (!settingsReady(settings)) throw new GrowError(409, 'Feedback isn’t set up yet');
  return settings;
}

export interface ReviewerGroup {
  key: PickedGroup;
  named: boolean;
  /** People needed: 1 for a named group, HR's minimum for an anonymous one. */
  needed: number;
  /** Nobody picked yet: the team group then falls back to the person's own reports (auto). */
  picked: PersonCard[];
  auto: boolean;
  suggested: (PersonCard & { reason: string })[];
}

/** Picks can change until the day before the window opens. */
function dayBefore(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** The reviewer picker for one person: the window it's for and each group's picks and suggestions. */
export async function reviewersFor(org: string, viewer: User, subjectUserId: string, now = new Date()) {
  const settings = await readySettings(org);
  const subject = await personForManager(org, viewer, subjectUserId);
  const window = await pickWindow(org, now);
  if (!window) return { subject: await cardOf(subject), window: null, groups: [] as ReviewerGroup[] };
  const groups = PICKED.filter((g) => settings.groups.some((s) => s.key === g && s.on));
  const [docs, previous, reports, teammates, sameDept] = await Promise.all([
    feedback360Reviewers().find({ org, subjectUserId, period: window.period }, { projection: { _id: 0 } }).toArray(),
    feedback360Reviewers().find({ org, subjectUserId, period: { $lt: window.period } }, { projection: { _id: 0 } }).sort({ period: -1 }).limit(6).toArray(),
    activeReports(org, subjectUserId),
    subject.managerUserId ? activeReports(org, subject.managerUserId) : Promise.resolve([]),
    subject.department ? users().find({ org, department: subject.department, ...LISTED } as never, { projection: USER_FIELDS }).sort({ name: 1 }).limit(40).toArray() : Promise.resolve([]),
  ]);
  const ids = [...docs.flatMap((d) => d.giverUserIds), ...previous.flatMap((d) => d.giverUserIds)];
  // Someone picked before who has since left, or a hidden login, is neither shown nor suggested.
  const [found, listed] = await Promise.all([usersById(org, ids), listedIds(org, ids)]);
  const people = new Map([...found].filter(([id]) => listed.has(id)));
  for (const u of [...reports, ...teammates, ...sameDept]) people.set(u.userId, u as never);
  const out: ReviewerGroup[] = [];
  for (const key of groups) {
    const s = settings.groups.find((g) => g.key === key)!;
    const doc = docs.find((d) => d.group === key);
    const auto = !doc && key === 'team';
    const pickedIds = doc ? doc.giverUserIds : auto ? reports.map((r) => r.userId) : [];
    const last = previous.find((d) => d.group === key)?.giverUserIds ?? [];
    const pool: [string, string][] = [
      ...last.map((id) => [id, 'Picked last time'] as [string, string]),
      ...(key === 'team' ? [...reports.map((u) => [u.userId, 'Reports to them'] as [string, string]), ...teammates.map((u) => [u.userId, 'Same team'] as [string, string])] : []),
      ...(key !== 'team' ? sameDept.map((u) => [u.userId, 'Same department'] as [string, string]) : []),
    ];
    // Never suggest the person or their manager (whose voice is the monthly review).
    const seen = new Set<string>([subjectUserId, ...(subject.managerUserId ? [subject.managerUserId] : []), ...pickedIds]);
    const suggested: (PersonCard & { reason: string })[] = [];
    for (const [id, reason] of pool) {
      if (seen.has(id) || suggested.length >= 6) continue;
      seen.add(id);
      const u = people.get(id);
      if (u) suggested.push({ ...(await cardOf(u)), reason });
    }
    out.push({
      key,
      named: s.named,
      needed: s.named ? 1 : Number(settings.minReplies) || 1,
      picked: (await Promise.all(pickedIds.map((id) => people.get(id)).filter((u) => !!u).map((u) => cardOf(u!)))),
      auto,
      suggested,
    });
  }
  return {
    subject: await cardOf(subject),
    window: { period: window.period, opensOn: window.opensOn, closesOn: window.closesOn, pickBy: dayBefore(window.opensOn) },
    groups: out,
  };
}

/** Saves the picks for the window. A group with someone picked needs at least what it needs to show. */
export async function saveReviewers(org: string, viewer: User, subjectUserId: string, body: { groups?: unknown }, now = new Date()) {
  const settings = await readySettings(org);
  await personForManager(org, viewer, subjectUserId);
  const window = await pickWindow(org, now);
  if (!window) throw new GrowError(409, 'No feedback window is set up yet');
  const given = (body.groups && typeof body.groups === 'object' ? body.groups : {}) as Record<string, unknown>;
  const writes: { group: PickedGroup; ids: string[] }[] = [];
  for (const key of PICKED) {
    if (!(key in given)) continue;
    const s = settings.groups.find((g) => g.key === key);
    if (!s?.on) throw new GrowError(400, `Your company isn’t collecting feedback from ${key} right now`);
    const ids = [...new Set((Array.isArray(given[key]) ? given[key] : []).filter((x): x is string => typeof x === 'string' && x !== subjectUserId))].slice(0, 30);
    const needed = s.named ? 1 : Number(settings.minReplies) || 1;
    if (ids.length && ids.length < needed) throw new GrowError(400, `Pick at least ${needed} people so no one can be singled out`);
    const found = await users().countDocuments({ org, userId: { $in: ids }, ...LISTED } as never);
    if (found !== ids.length) throw new GrowError(400, 'Someone you picked isn’t an active person in your company');
    writes.push({ group: key, ids });
  }
  for (const w of writes) {
    await feedback360Reviewers().updateOne(
      { org, subjectUserId, period: window.period, group: w.group },
      { $set: { giverUserIds: w.ids, pickedByUserId: viewer.userId, pickedAt: now } },
      { upsert: true },
    );
  }
  return reviewersFor(org, viewer, subjectUserId, now);
}

const SEARCH_LIMIT = 50;

/** People to pick from: anyone in the company, in any department, whose name, employee id, role or department matches. */
export async function searchPeople(org: string, viewer: User, q: unknown) {
  const text = typeof q === 'string' ? q.trim().slice(0, 60) : '';
  const filter: Record<string, unknown> = { org, ...LISTED };
  if (text) {
    const like = { $regex: text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    filter.$or = [{ name: like }, { employeeId: like }, { designation: like }, { department: like }];
  }
  const list = await users().find(filter as never, { projection: USER_FIELDS }).sort({ name: 1 }).limit(SEARCH_LIMIT).toArray();
  return { people: await Promise.all(list.map((u) => cardOf(u as never))) };
}

const QGROUPS: Feedback360ReplyGroup[] = ['team', 'stakeholders', 'collaborators', 'self'];

/** The questions one person is asked about, per group, and whether they are the person's own or HR's. */
export async function personQuestions(org: string, viewer: User, subjectUserId: string) {
  const settings = await readySettings(org);
  await personForManager(org, viewer, subjectUserId);
  const own = await feedback360PersonQuestions().find({ org, subjectUserId }, { projection: { _id: 0 } }).toArray();
  return {
    groups: await Promise.all(QGROUPS.map(async (group) => ({
      group,
      source: own.some((o) => o.group === group && o.questions.length) ? 'person' : 'hr',
      questions: await questionsFor(org, settings, subjectUserId, group),
    }))),
  };
}

/** Writes (or, with an empty list, removes) one person's own questions for a group: their manager or HR. */
export async function savePersonQuestions(org: string, viewer: User, subjectUserId: string, body: { group?: unknown; questions?: unknown }, now = new Date()) {
  await readySettings(org);
  await personForManager(org, viewer, subjectUserId);
  const group = QGROUPS.find((g) => g === body.group);
  if (!group) throw new GrowError(400, 'Pick a group');
  const list = (Array.isArray(body.questions) ? body.questions : [])
    .map((q, i) => (typeof q === 'string' ? { text: q } : (q as Record<string, unknown>)))
    .map((q, i) => ({ id: typeof q.id === 'string' && q.id.trim() ? q.id.trim().slice(0, 60) : `q${i + 1}-${Date.now().toString(36)}`, text: String(q.text ?? '').trim().slice(0, 160) }))
    .filter((q) => q.text)
    .slice(0, 8);
  if (!list.length) await feedback360PersonQuestions().deleteOne({ org, subjectUserId, group });
  else await feedback360PersonQuestions().updateOne({ org, subjectUserId, group }, { $set: { questions: list, setByUserId: viewer.userId, setAt: now } }, { upsert: true });
  return personQuestions(org, viewer, subjectUserId);
}

/** The manager's view of one person: their Received (with self-review) and what's still to do for them. */
export async function personView(org: string, viewer: User, subjectUserId: string, now = new Date()) {
  const settings = await readySettings(org);
  const subject = await personForManager(org, viewer, subjectUserId);
  const [received, window, goal] = await Promise.all([
    receivedFor(org, subjectUserId, now, { forManager: true }),
    pickWindow(org, now),
    growGoals().findOne({ org, userId: subjectUserId, status: { $in: ['waiting', 'lookedBack'] } }, { projection: { _id: 0, status: 1, quarter: 1 } }),
  ]);
  const pickable = PICKED.filter((g) => g !== 'team' && settings.groups.some((s) => s.key === g && s.on));
  const picked = window ? await feedback360Reviewers().find({ org, subjectUserId, period: window.period }, { projection: { _id: 0, group: 1 } }).toArray() : [];
  return {
    person: { ...(await cardOf(subject)), reportsToViewer: subject.managerUserId === viewer.userId },
    todo: {
      goal: goal ? { quarter: goal.quarter, kind: goal.status === 'waiting' ? 'review' : 'final' } : null,
      reviewers: window && pickable.some((g) => !picked.some((p) => p.group === g)) ? { period: window.period, pickBy: dayBefore(window.opensOn) } : null,
    },
    received,
  };
}

export interface TeamPerson extends GivePerson {
  /** Their overall in the newest released month, or null when not enough has come in yet. */
  score: number | null;
  /** Their newest self-review score, or null when they haven't sent one. */
  self: number | null;
}

/**
 * Give › Your team for a manager: every current direct report with what's still to do, their overall and
 * self-review scores, and the team's overall month by month (the mean of its people's overalls).
 */
export async function teamView(org: string, viewer: User, now = new Date()) {
  const settings = await readySettings(org);
  const [reports, window] = await Promise.all([activeReports(org, viewer.userId), openWindow(org, now)]);
  const todo = reports.length ? await reportsWithTodo(org, viewer, settings, reports, window?.period ?? null, now) : [];
  const received = await Promise.all(reports.map((r) => receivedFor(org, r.userId, now, { forManager: true })));
  const byPeriod = new Map<string, number[]>();
  const people: TeamPerson[] = todo.map((p, i) => {
    const view = received[i];
    const months = view && view.enabled && view.setUp ? view.months : [];
    for (const m of months) if (m.overall !== null) byPeriod.set(m.period, [...(byPeriod.get(m.period) ?? []), m.overall]);
    const newestSelf = [...months].reverse().map((m) => m.groups.find((g) => g.key === 'self')).find((g) => g?.status === 'ready' && g.score !== null);
    return { ...p, score: months.at(-1)?.overall ?? null, self: newestSelf?.score ?? null };
  });
  const months = [...byPeriod.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-RECEIVED_MONTHS)
    .map(([period, xs]) => ({ period, score: Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 }));
  return {
    window: window ? { period: window.period, opensOn: window.opensOn, closesOn: window.closesOn } : null,
    people,
    months,
  };
}
