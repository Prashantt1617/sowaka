/**
 * Demo data for Grow › Give and Grow › Goals in the Sowaka Test company (`sowaka`) only, so every flow can
 * be tried from two logins: a manager and one of their reports.
 *
 *   node --env-file=.env --import tsx src/scripts/feedback360-give-demo.ts --manager a@x --employee b@y          (dry run)
 *   node --env-file=.env --import tsx src/scripts/feedback360-give-demo.ts --manager a@x --employee b@y --apply
 *   node --env-file=.env --import tsx src/scripts/feedback360-give-demo.ts --undo
 *
 * Needs the open feedback window and HR settings (feedback360-seed.ts writes those). It adds:
 *   - self-review questions and the voice limit to the settings, if they have none (undone with --undo);
 *   - for the open month: the employee picked to review three teammates, two stakeholders and three
 *     collaborators, and the manager picked as a stakeholder and collaborator for others, with what each
 *     gave those people in the two months before and one of this month's already sent;
 *   - last month's self-reviews from the employee and from three more of the manager's reports;
 *   - next month's feedback window (if there's none), so the manager can pick reviewers for it;
 *   - goal quarters Apr–Jun 2026 to Jan–Mar 2027 (the next quarter open for goals, this one's look-back
 *     open) and goals in every state: the employee's past quarters and this quarter's look-back due,
 *     a report's goal waiting for the manager, one with suggested changes, one with a look-back to answer.
 * Every document carries `seed: 'feedback360-give-demo'`. It never switches features.feedback360.
 */
import { randomUUID } from 'node:crypto';
import {
  closeDb,
  companies,
  connectDb,
  feedback360Replies,
  feedback360Reviewers,
  feedback360Settings,
  feedback360Windows,
  growGoalQuarters,
  growGoals,
  users,
} from '../config/db';
import type { Feedback360Answer, Feedback360Question, Feedback360ReplyGroup } from '../models/feedback360.model';
import type { GrowGoal, GrowGoalQuarter } from '../models/goals.model';
import { DEMO_SELF_QUESTIONS, demoWindows, monthBefore } from './feedback360-demo-data';

const ORG = 'sowaka';
const TAG = 'feedback360-give-demo';
const tag = { seed: TAG };
const args = process.argv.slice(2);
const value = (name: string) => args.flatMap((a, i) => (a === name && args[i + 1] ? [args[i + 1].toLowerCase()] : []))[0];
const apply = args.includes('--apply');
const ACTIVE = { lifecycleStatus: { $nin: ['offboarded', 'terminated'] } };

const COMMENTS: Record<string, string[]> = {
  team: ['Always makes time to talk a problem through.', 'Shares context early, which helps me plan.', 'Calls out good work in the team channel.', 'Could check in a little more in busy weeks.'],
  stakeholders: ['Delivered the release on the date we agreed.', 'Updates come before I need to ask.', 'Took time to understand what our customers need.', 'A short heads-up on slips would help us plan.'],
  collaborators: ['Easy to pair with and quick to unblock.', 'Wrote up the setup notes for everyone.', 'Follows through on what was agreed in reviews.', 'Sometimes hard to reach on chat.'],
  self: ['I shipped the release with no open defects.', 'I owned the hand-off end to end this month.', 'I want to speak up earlier in reviews.', 'Picked up the new testing tool and used it twice.'],
};

/** A reply that reads like a person: scores mostly 3–5, a comment on some questions. */
function answers(questions: Feedback360Question[], group: string, seed: number): Feedback360Answer[] {
  return questions.map((q, i) => {
    const score = [4, 5, 3, 4, 5, 4][(seed + i) % 6]!;
    const comment = (seed + i) % 2 === 0 ? COMMENTS[group]![(seed + i) % COMMENTS[group]!.length] : undefined;
    return { questionId: q.id, question: q.text, score, ...(comment ? { comment } : {}) };
  });
}

const QUARTERS = (now: Date): Omit<GrowGoalQuarter, 'org' | 'createdAt'>[] => {
  void now;
  return [
    { quarter: '2026-Q2', startsOn: '2026-04-01', endsOn: '2026-06-30', opensOn: '2026-03-20', setBy: '2026-04-10', lookBackOpensOn: '2026-06-23' },
    { quarter: '2026-Q3', startsOn: '2026-07-01', endsOn: '2026-09-30', opensOn: '2026-06-20', setBy: '2026-07-10', lookBackOpensOn: '2026-09-23' },
    { quarter: '2026-Q4', startsOn: '2026-10-01', endsOn: '2026-12-31', opensOn: '2026-09-20', setBy: '2026-10-10', lookBackOpensOn: '2026-12-20' },
    { quarter: '2027-Q1', startsOn: '2027-01-01', endsOn: '2027-03-31', opensOn: '2026-12-20', setBy: '2027-01-10', lookBackOpensOn: '2027-03-25' },
  ];
};

(async () => {
  await connectDb();
  const company = await companies().findOne({ id: ORG }, { projection: { _id: 0, name: 1 } });
  if (!company) throw new Error(`company ${ORG} not found`);

  if (args.includes('--undo')) {
    const settings = await feedback360Settings().findOne({ org: ORG });
    const unset = (settings as { seededGive?: string[] } | null)?.seededGive ?? [];
    if (unset.length) await feedback360Settings().updateOne({ org: ORG }, { $unset: Object.fromEntries([...unset, 'seededGive'].map((k) => [k, ''])) as never });
    const out = await Promise.all([
      feedback360Reviewers().deleteMany({ org: ORG, ...tag } as never),
      feedback360Replies().deleteMany({ org: ORG, ...tag } as never),
      growGoalQuarters().deleteMany({ org: ORG, ...tag } as never),
      growGoals().deleteMany({ org: ORG, ...tag } as never),
      feedback360Windows().deleteMany({ org: ORG, ...tag } as never),
    ]);
    console.log(`removed: settings fields ${unset.join(', ') || 'none'}; reviewers ${out[0].deletedCount}, replies ${out[1].deletedCount}, quarters ${out[2].deletedCount}, goals ${out[3].deletedCount}, windows ${out[4].deletedCount}`);
    await closeDb();
    return;
  }

  const managerEmail = value('--manager');
  const employeeEmail = value('--employee');
  if (!managerEmail || !employeeEmail) throw new Error('name --manager <email> and --employee <email>');
  const now = new Date();
  const today = new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const settings = await feedback360Settings().findOne({ org: ORG }, { projection: { _id: 0 } });
  if (!settings) throw new Error('no feedback settings in sowaka: run feedback360-seed.ts first');
  const window = await feedback360Windows().findOne({ org: ORG, opensOn: { $lte: today }, closesOn: { $gte: today } });
  if (!window) throw new Error('no feedback window is open today in sowaka');
  const period = window.period;

  const everyone = await users().find({ org: ORG, ...ACTIVE } as never, { projection: { _id: 0, userId: 1, name: 1, email: 1, managerUserId: 1, department: 1 } }).sort({ name: 1 }).toArray();
  const byEmail = (e: string) => everyone.find((u) => u.email?.toLowerCase() === e);
  const manager = byEmail(managerEmail);
  const employee = byEmail(employeeEmail);
  if (!manager || !employee) throw new Error('both people must be active in sowaka');
  if (employee.managerUserId !== manager.userId) throw new Error(`${employee.name} doesn’t report to ${manager.name}`);
  const reports = everyone.filter((u) => u.managerUserId === manager.userId && u.userId !== employee.userId);
  const testReports = reports.filter((u) => /@sowaka\.test$/i.test(u.email ?? ''));
  const outside = everyone.filter((u) => u.userId !== manager.userId && u.managerUserId !== manager.userId && u.userId !== employee.userId);
  const teammates = reports.filter((u) => !/@sowaka\.test$/i.test(u.email ?? '')).slice(0, 3);
  const stake = outside.slice(0, 2);
  const collab = [...outside.slice(2, 4), ...testReports.slice(3, 4)];
  const forManager = { stakeholders: outside.slice(4, 6), collaborators: outside.slice(6, 9) };
  const goalPeople = testReports.slice(0, 3);
  if (teammates.length < 3 || stake.length < 2 || collab.length < 3 || goalPeople.length < 3) throw new Error('not enough people in sowaka for the demo');

  const qs = (group: Feedback360ReplyGroup) => (group === 'self' ? settings.self?.questions ?? DEMO_SELF_QUESTIONS : settings.groups.find((g) => g.key === group)?.questions ?? []);
  const reviewers: Record<string, unknown>[] = [];
  const replies: Record<string, unknown>[] = [];
  const pick = (subjectUserId: string, group: 'team' | 'stakeholders' | 'collaborators', giverUserId: string, pickedBy: string) => {
    const doc = reviewers.find((r) => r.subjectUserId === subjectUserId && r.group === group) as { giverUserIds: string[] } | undefined;
    if (doc) doc.giverUserIds.push(giverUserId);
    else reviewers.push({ org: ORG, period, subjectUserId, group, giverUserIds: [giverUserId], pickedByUserId: pickedBy, pickedAt: now, ...tag });
  };
  const reply = (subjectUserId: string, giverUserId: string, group: Feedback360ReplyGroup, p: string, seed: number) =>
    replies.push({ org: ORG, period: p, subjectUserId, giverUserId, group, answers: answers(qs(group), group, seed), sentAt: new Date(`${p}-26T06:30:00Z`), ...tag });

  // The employee's list this month, with what they gave before.
  const prev = [monthBefore(period, 2), monthBefore(period, 1)];
  const lists: [typeof teammates, 'team' | 'stakeholders' | 'collaborators'][] = [[teammates, 'team'], [stake, 'stakeholders'], [collab, 'collaborators']];
  let seed = 1;
  for (const [people, group] of lists) {
    for (const [i, p] of people.entries()) {
      pick(p.userId, group, employee.userId, p.managerUserId ?? manager.userId);
      if (i === 0) for (const m of prev) reply(p.userId, employee.userId, group, m, seed++);
      if (i === 1 && group !== 'team') reply(p.userId, employee.userId, group, prev[1]!, seed++);
    }
  }
  // One of this month's already sent.
  reply(collab[0]!.userId, employee.userId, 'collaborators', period, seed++);
  // The manager reviews others too.
  for (const g of ['stakeholders', 'collaborators'] as const) {
    for (const [i, p] of forManager[g].entries()) {
      pick(p.userId, g, manager.userId, p.managerUserId ?? manager.userId);
      if (i === 0) reply(p.userId, manager.userId, g, prev[1]!, seed++);
    }
  }
  // Last month's self-reviews, for the manager's view of each person.
  const lastClosed = monthBefore(period, 1);
  for (const p of [employee, ...goalPeople]) reply(p.userId, p.userId, 'self', lastClosed, seed++);

  // Goal quarters and goals.
  const haveQ = new Set((await growGoalQuarters().find({ org: ORG }).toArray()).map((q) => q.quarter));
  const quarters = QUARTERS(now).filter((q) => !haveQ.has(q.quarter)).map((q) => ({ ...q, org: ORG, createdAt: now, ...tag }));
  const at = (d: string) => new Date(`${d}T06:30:00Z`);
  const goal = (userId: string, quarter: string, g: Partial<GrowGoal> & { text: string; status: GrowGoal['status'] }, sent: string): GrowGoal & typeof tag => ({
    id: randomUUID(), org: ORG, userId, quarter, fromIdea: null, versions: [{ text: g.text, sentAt: at(sent) }], sentAt: at(sent), createdAt: at(sent), updatedAt: now, ...g, ...tag,
  });
  const goals = [
    goal(employee.userId, '2026-Q2', { text: 'Write tests for every bug fix I ship, at least 20 tests by 30 Jun.', status: 'reviewed', approvedAt: at('2026-04-05'), approvedByUserId: manager.userId,
      lookBack: { rating: 'met', text: 'Wrote 23 tests. Two flaky ones are still open with QA.', sentAt: at('2026-06-28') },
      managerReview: { rating: 'met', comment: 'Steady progress; the flaky tests were outside his control.', sentAt: at('2026-06-30'), byUserId: manager.userId } }, '2026-04-02'),
    goal(employee.userId, '2026-Q3', { text: 'Run 3 knowledge-sharing sessions for the team by 30 Sep.', status: 'reviewed', approvedAt: at('2026-07-04'), approvedByUserId: manager.userId,
      lookBack: { rating: 'exceeded', text: 'Ran 4 sessions; two teammates now run their own.', sentAt: at('2026-09-27') },
      managerReview: { rating: 'exceeded', comment: 'Went beyond the goal and lifted the team.', sentAt: at('2026-09-30'), byUserId: manager.userId } }, '2026-07-02'),
    goal(employee.userId, '2026-Q4', { text: 'Reply to code review requests within 1 working day, in at least 10 of the 13 weeks.', status: 'approved', approvedAt: at('2026-10-06'), approvedByUserId: manager.userId,
      myNotes: [{ text: '9 of 11 weeks on time so far. Release week was the hard one.', at: at('2026-12-15') }],
      managerNotes: [{ text: 'Mostly on time. Ask how release weeks felt.', at: at('2026-12-10') }] }, '2026-10-03'),
    goal(goalPeople[0]!.userId, '2027-Q1', { text: 'Cut the build time of the app from 12 to 8 minutes by 31 Mar.', status: 'waiting' }, '2026-12-21'),
    goal(goalPeople[1]!.userId, '2027-Q1', { text: 'Improve the onboarding docs this quarter.', status: 'changes',
      suggestion: { note: 'Add a number so we both know when it’s done, like how many docs or by when.', at: at('2026-12-22'), byUserId: manager.userId },
      suggestions: [{ note: 'Add a number so we both know when it’s done, like how many docs or by when.', at: at('2026-12-22'), byUserId: manager.userId }] }, '2026-12-21'),
    goal(goalPeople[2]!.userId, '2026-Q4', { text: 'Close 15 customer escalations within 2 days each by 31 Dec.', status: 'lookedBack', approvedAt: at('2026-10-05'), approvedByUserId: manager.userId,
      lookBack: { rating: 'partly', text: 'Closed 12 of 15 within 2 days. Three needed another team and took longer.', sentAt: at('2026-12-21') } }, '2026-10-02'),
  ];
  const haveGoal = new Set((await growGoals().find({ org: ORG, userId: { $in: goals.map((g) => g.userId) } }).toArray()).map((g) => `${g.userId}|${g.quarter}`));
  const newGoals = goals.filter((g) => !haveGoal.has(`${g.userId}|${g.quarter}`));

  const addSettings: Record<string, unknown> = {};
  if (!settings.self) addSettings.self = { on: true, questions: DEMO_SELF_QUESTIONS };
  if (!settings.voiceSeconds) addSettings.voiceSeconds = 120;

  console.log(`${company.name}: window ${period} (${window.opensOn} – ${window.closesOn}); manager ${manager.name}, employee ${employee.name}`);
  console.log(`employee reviews: team ${teammates.map((u) => u.name).join(', ')}; stakeholders ${stake.map((u) => u.name).join(', ')}; collaborators ${collab.map((u) => u.name).join(', ')}`);
  console.log(`manager reviews: stakeholders ${forManager.stakeholders.map((u) => u.name).join(', ')}; collaborators ${forManager.collaborators.map((u) => u.name).join(', ')}`);
  console.log(`goals: ${newGoals.map((g) => `${everyone.find((u) => u.userId === g.userId)?.name} ${g.quarter} ${g.status}`).join('; ')}`);
  console.log(`settings fields to add: ${Object.keys(addSettings).join(', ') || 'none'}; quarters to add: ${quarters.map((q) => q.quarter).join(', ') || 'none'}; reviewers ${reviewers.length}, replies ${replies.length}`);
  if (!apply) {
    console.log('\ndry run: nothing written (add --apply)');
    await closeDb();
    return;
  }
  if (Object.keys(addSettings).length) await feedback360Settings().updateOne({ org: ORG }, { $set: { ...addSettings, seededGive: Object.keys(addSettings) } as never });
  // A rerun replaces this seed's picks and replies and leaves anything real alone.
  await feedback360Reviewers().deleteMany({ org: ORG, ...tag } as never);
  await feedback360Replies().deleteMany({ org: ORG, ...tag } as never);
  for (const r of reviewers) {
    const existing = await feedback360Reviewers().findOne({ org: ORG, period, subjectUserId: r.subjectUserId as string, group: r.group as never });
    if (existing) await feedback360Reviewers().updateOne({ _id: existing._id }, { $addToSet: { giverUserIds: { $each: r.giverUserIds as string[] } } });
    else await feedback360Reviewers().insertOne(r as never);
  }
  for (const r of replies) await feedback360Replies().updateOne({ org: ORG, period: r.period as string, subjectUserId: r.subjectUserId as string, giverUserId: r.giverUserId as string, group: r.group as never }, { $setOnInsert: r }, { upsert: true });
  if (quarters.length) await growGoalQuarters().insertMany(quarters as never[]);
  // Next month's window, so the manager can pick who reviews whom before it opens.
  const nextPeriod = monthBefore(period, -1);
  if (!(await feedback360Windows().findOne({ org: ORG, period: nextPeriod }))) {
    await feedback360Windows().insertOne({ ...demoWindows(ORG, [nextPeriod], now)[0]!, ...tag } as never);
  }
  if (newGoals.length) await growGoals().insertMany(newGoals as never[]);
  console.log('\nwritten');
  await closeDb();
})().catch(async (error) => {
  console.error(error);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
