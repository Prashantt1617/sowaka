/**
 * Demo feedback for Grow › Received, used by the seed (feedback360-seed.ts) and the check
 * (feedback360-check.ts). It builds documents only and writes nothing itself.
 *
 * The words and scores here are demo content that goes INTO the database, the same way HR's
 * settings and people's replies would. The app and the server read them from there.
 */
import type {
  Feedback360Group,
  Feedback360Question,
  Feedback360Reply,
  Feedback360Reviewers,
  Feedback360Settings,
  Feedback360Summary,
  Feedback360Window,
} from '../models/feedback360.model';

export const DEMO_TAG = 'feedback360-demo';

export const DEMO_QUESTIONS: Record<Exclude<Feedback360Group, 'manager'>, Feedback360Question[]> = {
  team: [
    { id: 'team-direction', text: 'Gives clear direction' },
    { id: 'team-recognition', text: 'Recognises good work' },
    { id: 'team-help', text: 'Is there when I need help' },
    { id: 'team-growth', text: 'Helps me grow' },
  ],
  stakeholders: [
    { id: 'stake-delivers', text: 'Delivers what was agreed' },
    { id: 'stake-loop', text: 'Keeps me in the loop' },
    { id: 'stake-needs', text: 'Understands what I need' },
  ],
  collaborators: [
    { id: 'collab-easy', text: 'Easy to work with' },
    { id: 'collab-shares', text: 'Shares what they know' },
    { id: 'collab-follows', text: 'Follows through' },
  ],
};

/** Self-review: the same four areas a manager looks at. */
export const DEMO_SELF_QUESTIONS: Feedback360Question[] = [
  { id: 'self-quality', text: 'Quality of my work' },
  { id: 'self-ownership', text: 'Owning my work end to end' },
  { id: 'self-together', text: 'Working with others' },
  { id: 'self-growth', text: 'Learning and growing' },
];

/** HR's settings as the design draws them: manager 35%, team 35%, stakeholders 30%, collaborators once 3 reply. */
export function demoSettings(org: string, now: Date): Feedback360Settings {
  return {
    org,
    minReplies: 3,
    updatedAt: now,
    groups: [
      { key: 'manager', on: true, weight: 35, named: true },
      { key: 'team', on: true, weight: 35, named: false, questions: DEMO_QUESTIONS.team },
      { key: 'stakeholders', on: true, weight: 30, named: true, questions: DEMO_QUESTIONS.stakeholders },
      { key: 'collaborators', on: true, weight: 20, named: false, questions: DEMO_QUESTIONS.collaborators },
    ],
    self: { on: true, questions: DEMO_SELF_QUESTIONS },
    showAnonymousReplies: false,
    voiceSeconds: 120,
  };
}

/** YYYY-MM, `back` months before `period`. */
export function monthBefore(period: string, back: number): string {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 - back, 1));
  return d.toISOString().slice(0, 7);
}

const lastDay = (period: string) => {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

export function demoWindows(org: string, periods: string[], now: Date): Feedback360Window[] {
  return periods.map((period) => ({ org, period, opensOn: `${period}-20`, closesOn: lastDay(period), createdAt: now }));
}

/** A steady number from a string, so the same person gets the same demo scores on every run. */
function seeded(text: string): number {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

const COMMENTS: Record<string, string[]> = {
  'team-direction': ['Priorities are always clear at the start of the week.', 'I always know what matters most this week.', 'Sprint goals are written down and easy to find.', 'I’d love a bit more notice before priorities change.', 'Clear on what done looks like.'],
  'team-recognition': ['Calls out small wins too, not just launches.', 'Shared my work with the whole team.', 'Great at calling out good work in stand-ups.', 'Thanks people by name in reviews.'],
  'team-help': ['Hard to reach in busy weeks. A set time would help.', 'Unblocked me twice this month.', 'Replies can take a day when things are busy.', 'Easy to raise a problem with, even a small one.', 'Jumped in when the release was at risk.'],
  'team-growth': ['Gave me a project to lead, which stretched me.', 'Always makes time in our 1:1s to talk about growth.', 'Pointed me to a good course.'],
  'stake-delivers': ['Work landed on the dates we agreed.', 'The handover deck was really clear.'],
  'stake-loop': ['A short weekly update would help us plan.', 'Clear handovers.', 'Always open to a quick call before a launch.'],
  'stake-needs': ['Asked the right questions about our customers.', 'Took the time to understand our month-end rush.', 'Gets what our campaigns need.'],
  'collab-easy': ['Easy to work with across teams.'],
  'collab-shares': ['Shares notes after every meeting.'],
  'collab-follows': ['Does what they say they will.'],
};

/** Scores drift up a little each month, around a base for each group. */
function score(subject: string, giver: string, question: string, monthIndex: number, base: number): number {
  const wobble = seeded(`${subject}|${giver}|${question}|${monthIndex}`);
  return Math.max(1, Math.min(5, Math.round(base + monthIndex * 0.08 + (wobble - 0.45) * 1.6)));
}

export interface DemoPeople {
  subjectUserId: string;
  team: string[];
  stakeholders: string[];
  collaborators: string[];
}

/** Reviewers and replies for each period; collaborators stay one short of the minimum, as the design shows. */
export function demoReplies(org: string, people: DemoPeople, periods: string[], now: Date): { reviewers: Feedback360Reviewers[]; replies: Feedback360Reply[] } {
  const reviewers: Feedback360Reviewers[] = [];
  const replies: Feedback360Reply[] = [];
  const bases: Record<Exclude<Feedback360Group, 'manager'>, number> = { team: 3.9, stakeholders: 3.7, collaborators: 3.8 };
  periods.forEach((period, mi) => {
    // Comments on the last two months; earlier months are ratings only.
    const latest = mi >= periods.length - 2;
    for (const group of ['team', 'stakeholders', 'collaborators'] as const) {
      const asked = people[group];
      if (!asked.length) continue;
      reviewers.push({ org, period, subjectUserId: people.subjectUserId, group, giverUserIds: asked, pickedAt: now });
      const replying = group === 'collaborators' ? asked.slice(0, Math.max(0, Math.min(asked.length, 3) - 1)) : asked.filter((g, i) => asked.length <= 4 || i < 3 || seeded(`${period}|${g}`) > 0.2);
      replying.forEach((giverUserId, gi) => {
        replies.push({
          org, period, subjectUserId: people.subjectUserId, giverUserId, group,
          sentAt: new Date(`${period}-2${Math.min(8, gi + 1)}T10:00:00.000Z`),
          answers: DEMO_QUESTIONS[group].map((q, qi) => {
            const pool = COMMENTS[q.id] ?? [];
            const comment = latest && pool.length && seeded(`${giverUserId}|${q.id}`) > 0.4 ? pool[(gi + qi) % pool.length] : undefined;
            return { questionId: q.id, question: q.text, score: score(people.subjectUserId, giverUserId, q.id, mi, bases[group]), ...(comment ? { comment } : {}) };
          }),
        });
      });
    }
  });
  return { reviewers, replies };
}

/** Suwi's summaries for the latest period, written as Suwi would from the comments above. */
export function demoSummaries(org: string, subjectUserId: string, period: string, groups: Feedback360Group[], now: Date): Feedback360Summary[] {
  const all: Record<Feedback360Group, Omit<Feedback360Summary, 'org' | 'subjectUserId' | 'period' | 'group' | 'generatedAt'>> = {
    manager: {
      strengths: ['You pick up new tools and ideas fast', 'Your research makes the work stronger'],
      grow: ['Owning follow-ups without waiting to be asked'],
      questions: [],
    },
    team: {
      strengths: ['You notice and call out good work', 'Your team always knows the week’s priorities'],
      grow: ['Being there when someone is stuck'],
      questions: [
        { questionId: 'team-direction', text: 'Most say priorities are clear at the start of each week and they know what “done” looks like. One person would like more notice when priorities change.', fromComments: 5 },
        { questionId: 'team-recognition', text: 'People feel seen. You call out small wins in stand-ups and thank people by name.', fromComments: 4 },
        { questionId: 'team-help', text: 'You step in when things are at risk and people find it easy to raise problems with you. In busy weeks you can be hard to reach, and two people suggested a set time.', fromComments: 5 },
        { questionId: 'team-growth', text: 'You make room for growth in 1:1s and hand out stretch work.', fromComments: 3 },
      ],
    },
    stakeholders: {
      strengths: ['You deliver what you agreed', 'Your handovers are clear'],
      grow: ['Keeping them in the loop'],
      questions: [
        { questionId: 'stake-delivers', text: 'Work lands on the dates you agree, and the handover deck went down well.', fromComments: 2 },
        { questionId: 'stake-loop', text: 'Handovers are clear and you’re open to a quick call before a launch. A short weekly update would help them plan.', fromComments: 3 },
        { questionId: 'stake-needs', text: 'They feel you understand their world, from customers to month-end and campaigns.', fromComments: 3 },
      ],
    },
    collaborators: { strengths: [], grow: [], questions: [] },
  };
  return groups.filter((g) => g !== 'collaborators').map((group) => ({ org, subjectUserId, period, group, generatedAt: now, ...all[group] }));
}
