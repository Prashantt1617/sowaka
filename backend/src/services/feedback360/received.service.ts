/**
 * Grow › Received: the feedback a person has received, by month and by who it came from
 * (companies.features.feedback360, models/feedback360.model.ts).
 *
 * Everything comes from the database. The groups, their shares of the overall score, whether
 * names show and the minimum replies are HR's settings (`feedback360_settings`); a company with
 * none is "not set up" and nothing is assumed. The manager's part is their monthly review
 * (`feedback_records`, once sent). The other groups' replies show once their period's window has
 * closed (`feedback360_windows`).
 *
 * Privacy, enforced here and never left to the app:
 *   - an anonymous group sends nothing it said (no score, no comment, no question) until at least
 *     `minReplies` people have replied, only the count;
 *   - an anonymous reply never carries who wrote it or when, and replies come in an order that
 *     does not follow when they were sent;
 *   - a person only ever reads their own feedback.
 */
import { createHash } from 'node:crypto';
import {
  companies,
  feedback360Replies,
  feedback360Reviewers,
  feedback360Settings,
  feedback360Summaries,
  feedback360Windows,
  feedbackRecords,
  users,
} from '../../config/db';
import {
  FEEDBACK360_GROUPS,
  type Feedback360Group,
  type Feedback360GroupSettings,
  type Feedback360Reply,
  type Feedback360Settings,
  type Feedback360Summary,
} from '../../models/feedback360.model';
import type { FeedbackRecord } from '../../models/feedback.model';
import { resolveProfilePhoto } from '../s3-connect-media.service';

/** How many released months Received shows (the month-by-month graph and the month pickers). */
export const RECEIVED_MONTHS = 6;

export type QuestionTag = 'strength' | 'well' | 'grow';
export type GroupStatus = 'ready' | 'waiting' | 'none';

export interface ReceivedQuestion {
  id: string;
  text: string;
  score: number;
  tag: QuestionTag;
  /** Suwi's summary of everyone's comments on this question; null when there is none. */
  summary: { text: string; fromComments: number } | null;
}

export interface ReceivedPerson {
  /** Null for an anonymous reply. */
  name: string | null;
  initials: string | null;
  photoUrl: string | null;
  /** Their designation or department, for a named reply; null for an anonymous one. */
  role: string | null;
  anonymous: boolean;
  /** 1-based place in this group's list, and the list's length ("Reply 3 of 9"). */
  index: number;
  of: number;
  answers: { question: string; score: number; comment: string | null }[];
}

export interface ReceivedGroupMonth {
  /** 'self': the person's self-review, only in their manager's view; it never counts. */
  key: Feedback360Group | 'self';
  status: GroupStatus;
  replies: number;
  /** How many were asked, when reviewers were picked; null when nobody recorded it. */
  asked: number | null;
  /** Replies needed before this group shows (1 for named groups and the manager). */
  needed: number;
  score: number | null;
  questions: ReceivedQuestion[];
  people: ReceivedPerson[];
  summary: { strengths: string[]; grow: string[] } | null;
}

export interface ReceivedMonth {
  period: string;
  overall: number | null;
  /** The share each counted group had this month, in percent, re-split over the groups that counted. */
  shares: { key: Feedback360Group; share: number; score: number }[];
  groups: ReceivedGroupMonth[];
}

export type ReceivedView =
  | { enabled: false }
  | {
      enabled: true;
      setUp: false;
    }
  | {
      enabled: true;
      setUp: true;
      /** The groups on this person's wheel, in order, with HR's settings for each. */
      groups: { key: Feedback360Group | 'self'; named: boolean; weight: number }[];
      /** Groups HR has switched off ("Your company isn't collecting feedback from collaborators"). */
      off: Feedback360Group[];
      /** Released months, oldest first; empty before the first one. */
      months: ReceivedMonth[];
      /** Before the first released month: when the next window closes (YYYY-MM-DD), or null if none is set. */
      firstClosesOn: string | null;
    };

const round1 = (n: number) => Math.round(n * 10) / 10;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const todayIst = (now: Date) => new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

/** An order for anonymous replies that the app cannot turn back into who sent what, or when. */
function shuffleKey(reply: Feedback360Reply): string {
  return createHash('sha256').update(`f360|${reply.org}|${reply.period}|${reply.subjectUserId}|${reply.group}|${reply.giverUserId}`).digest('hex');
}

export async function feedback360On(org: string | undefined): Promise<boolean> {
  if (!org) return false;
  const company = await companies().findOne({ id: org }, { projection: { _id: 0, 'features.feedback360': 1 } });
  return company?.features?.feedback360 === true;
}

/** Settings complete enough to show anything: a group on, shares that add to more than 0, and a minimum for anonymous groups. */
export function settingsReady(settings: Feedback360Settings | null): settings is Feedback360Settings {
  if (!settings || !Array.isArray(settings.groups)) return false;
  const on = settings.groups.filter((g) => g.on && FEEDBACK360_GROUPS.includes(g.key));
  if (!on.length || on.reduce((sum, g) => sum + (Number(g.weight) || 0), 0) <= 0) return false;
  if (on.some((g) => !g.named) && !(Number(settings.minReplies) >= 1)) return false;
  return true;
}

/** Questions in HR's order first, then any a reply answered that HR has since removed. */
function questionsOf(answers: { id: string; text: string; score: number }[][], order: { id: string; text: string }[]): ReceivedQuestion[] {
  const byId = new Map<string, { text: string; scores: number[] }>();
  for (const reply of answers) {
    for (const a of reply) {
      const row = byId.get(a.id) ?? { text: a.text, scores: [] };
      row.scores.push(a.score);
      byId.set(a.id, row);
    }
  }
  const ids = [...order.map((q) => q.id).filter((id) => byId.has(id)), ...[...byId.keys()].filter((id) => !order.some((q) => q.id === id))];
  const rows = ids.map((id) => ({ id, text: order.find((q) => q.id === id)?.text ?? byId.get(id)!.text, score: round1(mean(byId.get(id)!.scores)) }));
  const scores = rows.map((r) => r.score);
  const hi = Math.max(...scores);
  const lo = Math.min(...scores);
  const tagged = rows.length > 1 && hi !== lo;
  return rows.map((r) => ({ ...r, tag: tagged && r.score === hi ? 'strength' : tagged && r.score === lo ? 'grow' : 'well', summary: null }));
}

function withSummary(month: ReceivedGroupMonth, summary: Feedback360Summary | undefined): ReceivedGroupMonth {
  if (!summary || month.status !== 'ready') return month;
  return {
    ...month,
    summary: summary.strengths.length || summary.grow.length ? { strengths: summary.strengths, grow: summary.grow } : null,
    questions: month.questions.map((q) => {
      const s = summary.questions.find((x) => x.questionId === q.id);
      return s ? { ...q, summary: { text: s.text, fromComments: s.fromComments } } : q;
    }),
  };
}

type Giver = { userId: string; name: string; designation?: string; department?: string; profilePhotoKey?: string; profilePhotoUrl?: string };

async function managerMonth(review: FeedbackRecord | undefined, manager: Giver | undefined): Promise<ReceivedGroupMonth> {
  const empty: ReceivedGroupMonth = { key: 'manager', status: 'none', replies: 0, asked: null, needed: 1, score: null, questions: [], people: [], summary: null };
  if (!review) return empty;
  const params = review.parameters ?? [];
  const questions = questionsOf([params.map((p) => ({ id: p.parameterId ?? p.name, text: p.name, score: p.score }))], []);
  const name = manager?.name ?? 'Your manager';
  return {
    ...empty,
    status: 'ready',
    replies: 1,
    asked: 1,
    score: round1(Number(review.overallScore) || mean(params.map((p) => p.score))),
    questions,
    people: [{
      name,
      initials: initialsOf(name),
      photoUrl: (await resolveProfilePhoto(manager)) ?? null,
      role: 'Your manager',
      anonymous: false,
      index: 1,
      of: 1,
      answers: params.map((p) => ({ question: p.name, score: p.score, comment: p.note?.trim() || null })),
    }],
  };
}

async function repliesMonth(
  group: Omit<Feedback360GroupSettings, 'key'> & { key: Feedback360Group | 'self' },
  replies: Feedback360Reply[],
  asked: number | null,
  minReplies: number,
  givers: Map<string, Giver>,
  showAnonymous = false,
): Promise<ReceivedGroupMonth> {
  const needed = group.named ? 1 : minReplies;
  const base: ReceivedGroupMonth = { key: group.key, status: 'none', replies: replies.length, asked, needed, score: null, questions: [], people: [], summary: null };
  if (replies.length < needed) return { ...base, status: replies.length || asked ? 'waiting' : 'none' };
  const ordered = group.named
    ? [...replies].sort((a, b) => +new Date(a.sentAt) - +new Date(b.sentAt))
    : [...replies].sort((a, b) => shuffleKey(a).localeCompare(shuffleKey(b)));
  // An anonymous group shows only its averages and Suwi's summaries unless HR turns single replies on.
  const shown = group.named || showAnonymous ? ordered : [];
  const people: ReceivedPerson[] = await Promise.all(shown.map(async (reply, i) => {
    const giver = group.named ? givers.get(reply.giverUserId) : undefined;
    const name = group.named ? giver?.name ?? 'A colleague' : null;
    return {
      name,
      initials: name ? initialsOf(name) : null,
      photoUrl: group.named ? (await resolveProfilePhoto(giver)) ?? null : null,
      role: group.named ? giver?.designation || giver?.department || null : null,
      anonymous: !group.named,
      index: i + 1,
      of: ordered.length,
      answers: reply.answers.map((a) => ({ question: a.question, score: a.score, comment: a.comment?.trim() || null })),
    };
  }));
  return {
    ...base,
    status: 'ready',
    score: round1(mean(replies.flatMap((r) => r.answers.map((a) => a.score)))),
    questions: questionsOf(replies.map((r) => r.answers.map((a) => ({ id: a.questionId, text: a.question, score: a.score }))), group.questions ?? []),
    people,
  };
}

/** The overall score: each counted group's score times its share, the shares re-split over the groups that counted. */
export function overallOf(groups: ReceivedGroupMonth[], settings: Feedback360GroupSettings[]): Pick<ReceivedMonth, 'overall' | 'shares'> {
  const counted = groups
    .filter((g) => g.status === 'ready' && g.score !== null)
    .filter((g): g is ReceivedGroupMonth & { key: Feedback360Group } => g.key !== 'self')
    .map((g) => ({ key: g.key, score: g.score!, weight: Number(settings.find((s) => s.key === g.key)?.weight) || 0 }))
    .filter((g) => g.weight > 0);
  const total = counted.reduce((sum, g) => sum + g.weight, 0);
  if (!total) return { overall: null, shares: [] };
  return {
    overall: round1(counted.reduce((sum, g) => sum + g.score * g.weight, 0) / total),
    shares: counted.map((g) => ({ key: g.key, share: Math.round((g.weight / total) * 100), score: g.score })),
  };
}

export async function receivedFor(org: string, userId: string, now = new Date(), opts: { forManager?: boolean } = {}): Promise<ReceivedView> {
  if (!(await feedback360On(org))) return { enabled: false };
  const settings = await feedback360Settings().findOne({ org }, { projection: { _id: 0 } });
  if (!settingsReady(settings)) return { enabled: true, setUp: false };

  const today = todayIst(now);
  const onGroups = FEEDBACK360_GROUPS
    .map((key) => settings.groups.find((g) => g.key === key))
    .filter((g): g is Feedback360GroupSettings => !!g?.on);
  const isOn = (key: Feedback360Group) => onGroups.some((g) => g.key === key);
  const replyGroups = onGroups.filter((g) => g.key !== 'manager').map((g) => g.key);

  const [me, windows, reviews, reportCount] = await Promise.all([
    users().findOne({ org, userId }, { projection: { _id: 0, managerUserId: 1 } }),
    feedback360Windows().find({ org }, { projection: { _id: 0, period: 1, closesOn: 1 } }).toArray(),
    isOn('manager')
      ? feedbackRecords().find({ employeeUserId: userId, status: 'sent' }, { projection: { _id: 0 } }).sort({ period: -1, sentAt: -1 }).limit(RECEIVED_MONTHS * 2).toArray()
      : Promise.resolve([] as FeedbackRecord[]),
    users().countDocuments({ org, managerUserId: userId, lifecycleStatus: { $nin: ['offboarded', 'terminated'] } }),
  ]);
  if (!me) return { enabled: true, setUp: true, groups: [], off: [], months: [], firstClosesOn: null };

  // A period's replies show the day after its window closes.
  const closed = new Set(windows.filter((w) => w.closesOn < today).map((w) => w.period));
  const reviewByPeriod = new Map<string, FeedbackRecord>();
  for (const review of reviews) if (!reviewByPeriod.has(review.period)) reviewByPeriod.set(review.period, review);

  // Self-review: only in the manager's view, and only where HR has it on.
  const withSelf = opts.forManager === true && settings.self?.on === true;
  const queried = [...replyGroups, ...(withSelf ? ['self'] : [])];
  const replies = closed.size && queried.length
    ? await feedback360Replies().find({ org, subjectUserId: userId, period: { $in: [...closed] }, group: { $in: queried as never[] } }, { projection: { _id: 0 } }).toArray()
    : [];
  const periods = [...new Set([...reviewByPeriod.keys(), ...replies.map((r) => r.period)])].sort().slice(-RECEIVED_MONTHS);

  const [reviewers, summaries] = periods.length
    ? await Promise.all([
        feedback360Reviewers().find({ org, subjectUserId: userId, period: { $in: periods } }, { projection: { _id: 0 } }).toArray(),
        feedback360Summaries().find({ org, subjectUserId: userId, period: { $in: periods } }, { projection: { _id: 0 } }).toArray(),
      ])
    : [[], []];

  // Who wrote each named reply, and each manager review.
  const named = new Set(onGroups.filter((g) => g.named).map((g) => g.key));
  const giverIds = [
    ...new Set([
      ...replies.filter((r) => named.has(r.group as Feedback360Group)).map((r) => r.giverUserId),
      ...periods.map((p) => reviewByPeriod.get(p)?.managerUserId).filter((id): id is string => !!id),
    ]),
  ];
  const givers = new Map<string, Giver>(
    (giverIds.length
      ? await users().find({ org, userId: { $in: giverIds } }, { projection: { _id: 0, userId: 1, name: 1, designation: 1, department: 1, profilePhotoKey: 1, profilePhotoUrl: 1 } }).toArray()
      : []
    ).map((u) => [u.userId, u as Giver]),
  );

  // The wheel: a group this person really has, or one that said something about them.
  const wheel = onGroups.filter((g) => {
    if (g.key === 'manager') return !!me.managerUserId || reviewByPeriod.size > 0;
    if (g.key === 'team' && reportCount > 0) return true;
    return replies.some((r) => r.group === g.key) || reviewers.some((r) => r.group === g.key && r.giverUserIds.length);
  });

  const months: ReceivedMonth[] = await Promise.all(periods.map(async (period) => {
    const groups = await Promise.all(wheel.map(async (g) => {
      const summary = summaries.find((s) => s.period === period && s.group === g.key);
      if (g.key === 'manager') {
        const review = reviewByPeriod.get(period);
        return withSummary(await managerMonth(review, review ? givers.get(review.managerUserId) : undefined), summary);
      }
      const picked = reviewers.find((r) => r.period === period && r.group === g.key);
      const own = replies.filter((r) => r.period === period && r.group === g.key);
      return withSummary(await repliesMonth(g, own, picked ? picked.giverUserIds.length : null, Number(settings.minReplies) || 1, givers, settings.showAnonymousReplies === true), summary);
    }));
    if (withSelf) {
      const own = replies.filter((r) => r.period === period && r.group === 'self');
      const selfGroup = { key: 'self' as const, on: true, weight: 0, named: true, questions: settings.self?.questions ?? [] };
      const mine = await repliesMonth(selfGroup, own, null, 1, new Map([[userId, (await users().findOne({ org, userId }, { projection: { _id: 0, userId: 1, name: 1, designation: 1, department: 1, profilePhotoKey: 1, profilePhotoUrl: 1 } })) as Giver]]));
      groups.unshift(withSummary(mine, summaries.find((s) => s.period === period && s.group === 'self')));
    }
    return { period, ...overallOf(groups, settings.groups), groups };
  }));

  const upcoming = windows.filter((w) => w.closesOn >= today).sort((a, b) => a.closesOn.localeCompare(b.closesOn))[0];
  return {
    enabled: true,
    setUp: true,
    groups: [
      ...(withSelf ? [{ key: 'self' as const, named: true, weight: 0 }] : []),
      ...wheel.map((g) => ({ key: g.key, named: g.key === 'manager' ? true : g.named, weight: Number(g.weight) || 0 })),
    ],
    off: FEEDBACK360_GROUPS.filter((key) => settings.groups.some((g) => g.key === key && !g.on)),
    months,
    firstClosesOn: months.length ? null : upcoming?.closesOn ?? null,
  };
}
