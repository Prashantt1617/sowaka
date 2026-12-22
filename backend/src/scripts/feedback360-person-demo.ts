/**
 * Every Grow case on ONE person who is both someone's report and a manager (e.g. Varun Malhotra in Sowaka
 * Demo), so the whole flow can be walked from a single login. Demo companies only (sowaka, halcyon).
 *
 *   node --env-file=.env --import tsx src/scripts/feedback360-person-demo.ts --org halcyon --email a@x          (dry run)
 *   node --env-file=.env --import tsx src/scripts/feedback360-person-demo.ts --org halcyon --email a@x --apply
 *   node --env-file=.env --import tsx src/scripts/feedback360-person-demo.ts --org halcyon --undo
 *
 * What the person sees:
 *   Received   five closed months from their reports (team), four stakeholders (named) and collaborators
 *              (one short of HR's minimum, so hidden), their manager's monthly reviews, Suwi's summaries
 *              for the latest month; this month's window still open.
 *   Give       this month: Yourself (with past self-reviews), their manager (given before), their reports
 *              with every to-do (goal to review, final review, monthly review given or not, reviewers to
 *              pick), two stakeholders (one given before, one first time) and three collaborators (one
 *              already sent this month).
 *   Goals      past quarters reviewed, last quarter's look-back due, this quarter open with Suwi's ideas.
 *   Their team goals waiting, with suggested changes, looked back (final review), reviewed + approved with
 *              notes, approved and waiting on the look-back; a new joiner with none; self-reviews and
 *              feedback for four reports; next window's reviewers picked for three, the rest to pick;
 *              one report with their own stakeholder questions.
 *
 * Writes HR settings and windows only where the company has none. Every document carries
 * `seed: 'feedback360-person-demo'` (monthly reviews: `demoSeed`), which --undo removes. It never
 * switches features.feedback360.
 */
import { randomUUID } from 'node:crypto';
import {
  closeDb,
  companies,
  connectDb,
  feedback360PersonQuestions,
  feedback360Replies,
  feedback360Reviewers,
  feedback360Settings,
  feedback360Summaries,
  feedback360Windows,
  feedbackRecords,
  growGoalQuarters,
  growGoals,
  users,
} from '../config/db';
import type { Feedback360Answer, Feedback360Question, Feedback360ReplyGroup, Feedback360Settings, Feedback360Summary } from '../models/feedback360.model';
import type { GrowGoal } from '../models/goals.model';
import { DEMO_QUESTIONS, DEMO_SELF_QUESTIONS, demoReplies, demoSettings, demoSummaries, demoWindows, monthBefore } from './feedback360-demo-data';

const DEMO_ORGS = ['sowaka', 'halcyon'];
const TAG = 'feedback360-person-demo';
const tag = { seed: TAG };
const args = process.argv.slice(2);
const value = (name: string) => args.flatMap((a, i) => (a === name && args[i + 1] ? [args[i + 1]] : []))[0];
const apply = args.includes('--apply');
const ACTIVE = { lifecycleStatus: { $nin: ['offboarded', 'terminated'] } };

const COMMENTS: Record<string, string[]> = {
  team: ['Always makes time to talk a problem through.', 'Shares context early, which helps me plan.', 'Calls out good work in the team channel.', 'Could check in a little more in busy weeks.'],
  stakeholders: ['Delivered the pitch deck on the date we agreed.', 'Updates come before I need to ask.', 'Took time to understand what our clients need.', 'A short heads-up on slips would help us plan.'],
  collaborators: ['Easy to work with and quick to unblock.', 'Shared the client notes with everyone.', 'Follows through on what was agreed in reviews.', 'Sometimes hard to reach on chat.'],
  self: ['Closed two key renewals ahead of time.', 'I owned the client hand-off end to end this month.', 'I want to speak up earlier in reviews.', 'Coached two people on account planning.'],
};

function answers(questions: Feedback360Question[], group: string, seed: number): Feedback360Answer[] {
  return questions.map((q, i) => {
    const score = [4, 5, 3, 4, 5, 4][(seed + i) % 6]!;
    const comment = (seed + i) % 2 === 0 ? COMMENTS[group]![(seed + i) % COMMENTS[group]!.length] : undefined;
    return { questionId: q.id, question: q.text, score, ...(comment ? { comment } : {}) };
  });
}

const QUARTERS = [
  { quarter: '2026-Q2', startsOn: '2026-04-01', endsOn: '2026-06-30', opensOn: '2026-03-20', setBy: '2026-04-10', lookBackOpensOn: '2026-06-23' },
  { quarter: '2026-Q3', startsOn: '2026-07-01', endsOn: '2026-09-30', opensOn: '2026-06-20', setBy: '2026-07-10', lookBackOpensOn: '2026-09-23' },
  { quarter: '2026-Q4', startsOn: '2026-10-01', endsOn: '2026-12-31', opensOn: '2026-09-20', setBy: '2026-10-10', lookBackOpensOn: '2026-12-20' },
  { quarter: '2027-Q1', startsOn: '2027-01-01', endsOn: '2027-03-31', opensOn: '2026-12-20', setBy: '2027-01-10', lookBackOpensOn: '2027-03-25' },
];

(async () => {
  const ORG = value('--org') ?? '';
  if (!DEMO_ORGS.includes(ORG)) throw new Error(`--org must be one of the demo companies: ${DEMO_ORGS.join(', ')}`);
  await connectDb();
  const company = await companies().findOne({ id: ORG }, { projection: { _id: 0, name: 1, 'features.feedback360': 1 } });
  if (!company) throw new Error(`company ${ORG} not found`);

  if (args.includes('--undo')) {
    const settings = await feedback360Settings().findOne({ org: ORG });
    const unset = (settings as { seededPersonDemo?: string[] } | null)?.seededPersonDemo ?? [];
    if (unset.length) await feedback360Settings().updateOne({ org: ORG }, { $unset: Object.fromEntries([...unset, 'seededPersonDemo'].map((k) => [k, ''])) as never });
    const q = { org: ORG, ...tag } as never;
    const out = await Promise.all([
      feedback360Settings().deleteMany(q),
      feedback360Windows().deleteMany(q),
      feedback360Reviewers().deleteMany(q),
      feedback360Replies().deleteMany(q),
      feedback360Summaries().deleteMany(q),
      feedback360PersonQuestions().deleteMany(q),
      growGoalQuarters().deleteMany(q),
      growGoals().deleteMany(q),
      feedbackRecords().deleteMany({ demoSeed: TAG } as never),
    ]);
    // Picks this seed added to someone else's list.
    const pulled = await feedback360Reviewers().updateMany({ org: ORG, seededGivers: { $exists: true } } as never, [
      { $set: { giverUserIds: { $setDifference: ['$giverUserIds', '$seededGivers'] } } },
      { $unset: 'seededGivers' },
    ] as never);
    console.log(`${company.name}: removed settings fields ${unset.join(', ') || 'none'}; ` +
      ['settings', 'windows', 'reviewers', 'replies', 'summaries', 'person questions', 'quarters', 'goals', 'monthly reviews'].map((n, i) => `${n} ${out[i]!.deletedCount}`).join(', ') +
      `; picks given back ${pulled.modifiedCount}`);
    await closeDb();
    return;
  }

  const email = value('--email')?.toLowerCase();
  if (!email) throw new Error('name the person with --email <email>');
  const now = new Date();
  const today = new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const current = today.slice(0, 7);
  const closed = [5, 4, 3, 2, 1].map((b) => monthBefore(current, b));
  const next = monthBefore(current, -1);
  const lastClosed = closed[closed.length - 1]!;

  const everyone = await users().find({ org: ORG, ...ACTIVE } as never, { projection: { _id: 0, userId: 1, name: 1, email: 1, managerUserId: 1, joiningDate: 1, department: 1 } }).sort({ name: 1 }).toArray();
  const me = everyone.find((u) => u.email?.toLowerCase() === email);
  if (!me) throw new Error(`${email} is not an active person in ${ORG}`);
  const manager = everyone.find((u) => u.userId === me.managerUserId);
  if (!manager) throw new Error(`${me.name} has no active manager`);
  const reports = everyone.filter((u) => u.managerUserId === me.userId);
  const joinedBefore = (u: (typeof everyone)[number], day: string) => !u.joiningDate || new Date(u.joiningDate).toISOString().slice(0, 10) < day;
  const settled = reports.filter((u) => joinedBefore(u, `${closed[0]}-01`));
  const joiner = reports.find((u) => !joinedBefore(u, `${lastClosed}-01`));
  const peers = everyone.filter((u) => u.managerUserId === manager.userId && u.userId !== me.userId);
  const others = [...peers, ...everyone.filter((u) => ![me.userId, manager.userId, ...reports.map((r) => r.userId), ...peers.map((p) => p.userId)].includes(u.userId))];
  if (settled.length < 6 || others.length < 12) throw new Error(`not enough people around ${me.name}: ${settled.length} settled reports, ${others.length} others`);
  const [r0, r1, r2, r3, r4, r5] = settled as [typeof me, typeof me, typeof me, typeof me, typeof me, typeof me];

  // HR settings and windows: only what the company doesn't have.
  const existing = await feedback360Settings().findOne({ org: ORG }, { projection: { _id: 0 } });
  const settings: Feedback360Settings = existing ?? demoSettings(ORG, now);
  const addSettings: Record<string, unknown> = {};
  if (existing && !existing.self) addSettings.self = { on: true, questions: DEMO_SELF_QUESTIONS };
  if (existing && !existing.voiceSeconds) addSettings.voiceSeconds = 120;
  const haveWindows = new Set((await feedback360Windows().find({ org: ORG }).toArray()).map((w) => w.period));
  const windows = demoWindows(ORG, [...closed, current, next], now).filter((w) => !haveWindows.has(w.period));
  const qs = (group: Feedback360ReplyGroup) => (group === 'self' ? settings.self?.questions ?? DEMO_SELF_QUESTIONS : settings.groups.find((g) => g.key === group)?.questions ?? DEMO_QUESTIONS[group]);

  const reviewers: Record<string, unknown>[] = [];
  const replies: Record<string, unknown>[] = [];
  const summaries: Feedback360Summary[] = [];
  const pick = (period: string, subjectUserId: string, group: 'team' | 'stakeholders' | 'collaborators', giverUserIds: string[], pickedBy: string) => {
    const doc = reviewers.find((r) => r.period === period && r.subjectUserId === subjectUserId && r.group === group) as { giverUserIds: string[] } | undefined;
    if (doc) doc.giverUserIds.push(...giverUserIds.filter((g) => !doc.giverUserIds.includes(g)));
    else reviewers.push({ org: ORG, period, subjectUserId, group, giverUserIds: [...giverUserIds], pickedByUserId: pickedBy, pickedAt: now, ...tag });
  };
  let seed = 1;
  const reply = (subjectUserId: string, giverUserId: string, group: Feedback360ReplyGroup, p: string) =>
    replies.push({ org: ORG, period: p, subjectUserId, giverUserId, group, answers: answers(qs(group), group, seed++), sentAt: new Date(`${p}-26T06:30:00Z`), ...tag });

  // ── Received: the person's own feedback.
  const mine = demoReplies(ORG, { subjectUserId: me.userId, team: settled.map((r) => r.userId), stakeholders: others.slice(0, 4).map((u) => u.userId), collaborators: others.slice(4, 7).map((u) => u.userId) }, closed, now);
  for (const r of mine.reviewers) pick(r.period, r.subjectUserId, r.group, r.giverUserIds, manager.userId);
  replies.push(...mine.replies.map((r) => ({ ...r, ...tag })));
  summaries.push(...demoSummaries(ORG, me.userId, lastClosed, ['manager', 'team', 'stakeholders', 'collaborators'], now));

  // ── Give: what the person gives this month, with what they gave before.
  for (const p of closed.slice(-2)) {
    reply(me.userId, me.userId, 'self', p);
    reply(manager.userId, me.userId, 'team', p);
  }
  const [s1, s2, c1, c2, c3] = others.slice(7, 12) as [typeof me, typeof me, typeof me, typeof me, typeof me];
  pick(current, s1.userId, 'stakeholders', [me.userId], s1.managerUserId ?? manager.userId);
  pick(current, s2.userId, 'stakeholders', [me.userId], s2.managerUserId ?? manager.userId);
  for (const c of [c1, c2, c3]) pick(current, c.userId, 'collaborators', [me.userId], c.managerUserId ?? manager.userId);
  for (const p of closed.slice(-2)) reply(s1.userId, me.userId, 'stakeholders', p);
  reply(c1.userId, me.userId, 'collaborators', lastClosed);
  replies.push({ org: ORG, period: current, subjectUserId: c1.userId, giverUserId: me.userId, group: 'collaborators', answers: answers(qs('collaborators'), 'collaborators', seed++), sentAt: new Date(`${today}T05:30:00Z`), ...tag });
  reply(c2.userId, me.userId, 'collaborators', lastClosed);

  // ── Their team: feedback and self-reviews for the manager's view of four reports.
  for (const [i, r] of [r0, r1, r2, r3].entries()) {
    const givers = others.slice(i, i + 7);
    const built = demoReplies(ORG, { subjectUserId: r.userId, team: [], stakeholders: givers.slice(0, 4).map((u) => u.userId), collaborators: givers.slice(4, 7).map((u) => u.userId) }, closed, now);
    for (const d of built.reviewers) pick(d.period, d.subjectUserId, d.group, d.giverUserIds, me.userId);
    replies.push(...built.replies.map((x) => ({ ...x, ...tag })));
    summaries.push(...demoSummaries(ORG, r.userId, lastClosed, ['manager', 'stakeholders'], now));
    for (const p of closed.slice(-2)) reply(r.userId, r.userId, 'self', p);
    if (i < 2) {
      summaries.push({ org: ORG, period: lastClosed, subjectUserId: r.userId, group: 'self', generatedAt: now,
        strengths: ['Owns client hand-offs end to end', 'Helps others with account planning'], grow: ['Raising risks earlier in reviews'], questions: [] });
    }
  }
  // Next window's reviewers: picked for three reports, the rest still to pick.
  for (const [i, r] of [r0, r1, r2].entries()) {
    pick(next, r.userId, 'stakeholders', others.slice(i + 1, i + 3).map((u) => u.userId), me.userId);
    pick(next, r.userId, 'collaborators', others.slice(i + 4, i + 7).map((u) => u.userId), me.userId);
  }
  const personQuestions = [{ org: ORG, subjectUserId: r1.userId, group: 'stakeholders' as const, setByUserId: me.userId, setAt: now, ...tag,
    questions: [{ id: 'pq-renewals', text: 'Keeps renewals on track' }, { id: 'pq-briefs', text: 'Turns client briefs into clear plans' }, { id: 'pq-loop', text: 'Keeps me in the loop' }] }];

  // ── Monthly reviews: two of this month's sent, so the team list shows given and to-do.
  const reviewsNow = await feedbackRecords().find({ managerUserId: me.userId, period: current }, { projection: { _id: 0, employeeUserId: 1 } }).toArray();
  const monthly: Record<string, unknown>[] = [];
  for (const r of [r4, r5]) {
    if (reviewsNow.some((x) => x.employeeUserId === r.userId)) continue;
    const before = await feedbackRecords().findOne({ managerUserId: me.userId, employeeUserId: r.userId, status: 'sent' }, { sort: { period: -1 }, projection: { _id: 0 } });
    if (!before) continue;
    const at = new Date(`${today}T05:00:00Z`);
    monthly.push({ ...before, period: current, status: 'sent', createdAt: at, updatedAt: at, sentAt: at, demoSeed: TAG });
  }
  // The person's own monthly review for the latest closed month, so Received has the manager's part.
  if (!(await feedbackRecords().findOne({ managerUserId: manager.userId, employeeUserId: me.userId, period: lastClosed }))) {
    const before = await feedbackRecords().findOne({ managerUserId: manager.userId, employeeUserId: me.userId, status: 'sent' }, { sort: { period: -1 }, projection: { _id: 0 } });
    if (before) {
      const at = new Date(`${current}-01T12:00:00Z`);
      monthly.push({ ...before, period: lastClosed, status: 'sent', createdAt: at, updatedAt: at, sentAt: at, demoSeed: TAG });
    }
  }

  // ── Goals.
  const haveQ = new Set((await growGoalQuarters().find({ org: ORG }).toArray()).map((q) => q.quarter));
  const quarters = QUARTERS.filter((q) => !haveQ.has(q.quarter)).map((q) => ({ ...q, org: ORG, createdAt: now, ...tag }));
  const at = (d: string) => new Date(`${d}T06:30:00Z`);
  const goal = (userId: string, quarter: string, g: Partial<GrowGoal> & { text: string; status: GrowGoal['status'] }, sent: string): GrowGoal & typeof tag => ({
    id: randomUUID(), org: ORG, userId, quarter, fromIdea: null, versions: [{ text: g.text, sentAt: at(sent) }], sentAt: at(sent), createdAt: at(sent), updatedAt: now, ...g, ...tag,
  });
  const goals = [
    goal(me.userId, '2026-Q2', { text: 'Renew 8 of our 10 key accounts before their contracts end, by 30 Jun.', status: 'reviewed', approvedAt: at('2026-04-05'), approvedByUserId: manager.userId,
      lookBack: { rating: 'met', text: 'Renewed 8 of 10. Two moved to next quarter at the client’s request.', sentAt: at('2026-06-27') },
      managerReview: { rating: 'met', comment: 'Steady work; the two slips were the client’s timing.', sentAt: at('2026-06-30'), byUserId: manager.userId } }, '2026-04-02'),
    goal(me.userId, '2026-Q3', { text: 'Grow upsell revenue from key accounts by 15% over last quarter, by 30 Sep.', status: 'reviewed', approvedAt: at('2026-07-04'), approvedByUserId: manager.userId,
      lookBack: { rating: 'exceeded', text: 'Upsell grew 21%. Two accounts added a second project.', sentAt: at('2026-09-26') },
      managerReview: { rating: 'exceeded', comment: 'Went past the goal and brought the team along.', sentAt: at('2026-09-30'), byUserId: manager.userId } }, '2026-07-02'),
    goal(me.userId, '2026-Q4', { text: 'Hold a quarterly review with each of my 10 key accounts, at least 9 by 31 Dec.', status: 'approved', approvedAt: at('2026-10-06'), approvedByUserId: manager.userId,
      myNotes: [{ text: '7 of 10 done. Two are booked for the first week of January.', at: at('2026-12-15') }, { text: 'Ask Siddharth about joining the two big ones.', at: at('2026-11-20') }],
      managerNotes: [{ text: 'On track. Ask how the busy month went.', at: at('2026-12-10') }] }, '2026-10-03'),
    goal(r0.userId, '2027-Q1', { text: 'Send a written project update to my stakeholders every Friday, in at least 11 of the 13 weeks.', status: 'waiting',
      fromIdea: { title: 'Keeping them in the loop', from: 'Stakeholders' } }, '2026-12-21'),
    goal(r1.userId, '2027-Q1', { text: 'Get better at planning my week this quarter.', status: 'changes',
      suggestion: { note: 'Add a number so we both know when it’s done, like how many weeks planned by Monday.', at: at(today), byUserId: me.userId },
      suggestions: [{ note: 'Add a number so we both know when it’s done, like how many weeks planned by Monday.', at: at(today), byUserId: me.userId }] }, '2026-12-20'),
    goal(r2.userId, '2026-Q4', { text: 'Answer client queries within 1 working day instead of 2, in 9 of the 13 weeks.', status: 'lookedBack', approvedAt: at('2026-10-05'), approvedByUserId: me.userId,
      myNotes: [{ text: '6 of 7 weeks on time so far; the month-end week was slow.', at: at('2026-11-18') }],
      lookBack: { rating: 'partly', text: 'On time in 8 of 13 weeks. Month-end weeks still slip; a shared inbox starts in January.', sentAt: at('2026-12-21') } }, '2026-10-02'),
    goal(r3.userId, '2026-Q4', { text: 'Write down 5 of our most common processes so a new joiner can follow them, by 31 Dec.', status: 'reviewed', approvedAt: at('2026-10-04'), approvedByUserId: me.userId,
      lookBack: { rating: 'met', text: 'All 5 written and tried by the two November joiners.', sentAt: at('2026-12-20') },
      managerReview: { rating: 'met', comment: 'Done on time with good adoption.', sentAt: at('2026-12-21'), byUserId: me.userId } }, '2026-10-01'),
    goal(r3.userId, '2027-Q1', { text: 'Mentor 2 newer teammates until each leads one piece of work on their own, by 31 Mar.', status: 'approved', approvedAt: at('2026-12-21'), approvedByUserId: me.userId,
      managerNotes: [{ text: 'Pair with the two November joiners.', at: at('2026-12-21') }] }, '2026-12-20'),
    goal(r4.userId, '2026-Q4', { text: 'Finish one certification course for my role by 31 Dec.', status: 'approved', approvedAt: at('2026-10-06'), approvedByUserId: me.userId }, '2026-10-03'),
  ];
  const haveGoal = new Set((await growGoals().find({ org: ORG, userId: { $in: goals.map((g) => g.userId) } }).toArray()).map((g) => `${g.userId}|${g.quarter}`));
  const newGoals = goals.filter((g) => !haveGoal.has(`${g.userId}|${g.quarter}`));

  const name = (id: string) => everyone.find((u) => u.userId === id)?.name ?? id;
  console.log(`${company.name} (${ORG}), feedback360 ${company.features?.feedback360 ? 'ON' : 'off'}; today ${today}, window ${current}, next ${next}`);
  console.log(`${me.name}: manager ${manager.name}; reports ${reports.length} (settled ${settled.length}, joiner ${joiner?.name ?? 'none'})`);
  console.log(`received from: stakeholders ${others.slice(0, 4).map((u) => u.name).join(', ')}; collaborators ${others.slice(4, 7).map((u) => u.name).join(', ')}`);
  console.log(`gives to: stakeholders ${s1.name} (before), ${s2.name}; collaborators ${c1.name} (sent this month), ${c2.name} (before), ${c3.name}`);
  console.log(`team views: ${[r0, r1, r2, r3].map((r) => r.name).join(', ')}; next window picked for ${[r0, r1, r2].map((r) => r.name).join(', ')}; own questions for ${r1.name}`);
  console.log(`goals: ${newGoals.map((g) => `${name(g.userId)} ${g.quarter} ${g.status}`).join('; ')}`);
  console.log(`monthly reviews to add: ${monthly.map((m) => `${name(m.managerUserId as string)} → ${name(m.employeeUserId as string)} ${m.period}`).join('; ') || 'none'}`);
  console.log(`settings: ${existing ? `kept${Object.keys(addSettings).length ? ` + ${Object.keys(addSettings).join(', ')}` : ''}` : 'demo settings added'}; windows to add ${windows.map((w) => w.period).join(', ') || 'none'}; quarters to add ${quarters.map((q) => q.quarter).join(', ') || 'none'}`);
  console.log(`reviewers ${reviewers.length}, replies ${replies.length}, summaries ${summaries.length}`);
  if (!apply) {
    console.log('\ndry run: nothing written (add --apply)');
    await closeDb();
    return;
  }

  if (!existing) await feedback360Settings().insertOne({ ...settings, ...tag } as never);
  else if (Object.keys(addSettings).length) await feedback360Settings().updateOne({ org: ORG }, { $set: { ...addSettings, seededPersonDemo: Object.keys(addSettings) } as never });
  if (windows.length) await feedback360Windows().insertMany(windows.map((w) => ({ ...w, ...tag })) as never[]);
  // A rerun replaces this seed's documents and leaves anything real alone.
  await Promise.all([
    feedback360Replies().deleteMany({ org: ORG, ...tag } as never),
    feedback360Summaries().deleteMany({ org: ORG, ...tag } as never),
    feedback360Reviewers().deleteMany({ org: ORG, ...tag } as never),
    feedback360PersonQuestions().deleteMany({ org: ORG, ...tag } as never),
  ]);
  for (const r of reviewers) {
    const found = await feedback360Reviewers().findOne({ org: ORG, period: r.period as string, subjectUserId: r.subjectUserId as string, group: r.group as never });
    if (!found) { await feedback360Reviewers().insertOne(r as never); continue; }
    const add = (r.giverUserIds as string[]).filter((g) => !found.giverUserIds.includes(g));
    if (add.length) await feedback360Reviewers().updateOne({ _id: found._id }, { $addToSet: { giverUserIds: { $each: add }, seededGivers: { $each: add } } } as never);
  }
  for (const r of replies) await feedback360Replies().updateOne({ org: ORG, period: r.period as string, subjectUserId: r.subjectUserId as string, giverUserId: r.giverUserId as string, group: r.group as never }, { $setOnInsert: r }, { upsert: true });
  for (const s of summaries) await feedback360Summaries().updateOne({ org: ORG, period: s.period, subjectUserId: s.subjectUserId, group: s.group }, { $setOnInsert: { ...s, ...tag } }, { upsert: true });
  for (const q of personQuestions) await feedback360PersonQuestions().updateOne({ org: ORG, subjectUserId: q.subjectUserId, group: q.group }, { $setOnInsert: q }, { upsert: true });
  if (quarters.length) await growGoalQuarters().insertMany(quarters as never[]);
  if (newGoals.length) await growGoals().insertMany(newGoals as never[]);
  if (monthly.length) await feedbackRecords().insertMany(monthly as never[]);
  console.log('\nwritten');
  await closeDb();
})().catch(async (error) => {
  console.error(error);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
