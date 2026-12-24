/**
 * Scratch-database check of Grow › Received (services/feedback360/received.service.ts).
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27133 npm run feedback360:check
 *
 * Riya reports to Meera and leads Arjun, Kabir and Zoya; Rohan, Anita and Vikram are her
 * stakeholders, Neha and Om her collaborators. Drops and recreates its own database and refuses
 * any other.
 */
import { closeDb, companies, connectDb, feedback360Replies, feedback360Reviewers, feedback360Settings, feedback360Summaries, feedback360Windows, feedbackRecords, getDb, users } from '../config/db';
import { overallOf, receivedFor, type ReceivedView } from '../services/feedback360/received.service';
import { demoReplies, demoSettings, demoSummaries, demoWindows, monthBefore } from './feedback360-demo-data';
import { estimateTokens, readSummary, summariseCompany, SUMMARY_SYSTEM, summaryPrompt, summarySources } from '../services/feedback360/summaries.service';
import { costUsd, type LlmReply } from '../suwi/llm';
import { giveFor, givePage, sendGive } from '../services/feedback360/give.service';
import { personView, reviewersFor, saveReviewers } from '../services/feedback360/manage.service';
import { approveGoal, goalsFor, personGoals, reviewGoal, sendGoal, sendLookBack, suggestGoalChanges, addGoalNote } from '../services/goals.service';
import { growGoalQuarters } from '../config/db';

const DB = 'feedback360_scratch';
const ORG = 'f360-scratch';
let failed = 0;
function check(name: string, ok: boolean, got?: unknown) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `  → ${JSON.stringify(got)?.slice(0, 600)}`}`);
  if (!ok) failed += 1;
}
const person = (userId: string, name: string, managerUserId?: string, designation?: string) => ({
  userId, name, email: `${userId}@sowaka.test`, org: ORG, lifecycleStatus: 'active', managerUserId, designation,
});
type On = Extract<ReceivedView, { setUp: true }>;
const on = (v: ReceivedView) => v as On;

(async () => {
  await connectDb();
  const db = getDb();
  if (db.databaseName !== DB) throw new Error(`refusing to run against ${db.databaseName}`);
  await db.dropDatabase();
  await connectDb();

  // 22 Dec 2026: December's window is still open, July to November have closed.
  const now = new Date('2026-12-22T06:00:00.000Z');
  const current = '2026-12';
  const closed = [5, 4, 3, 2, 1].map((b) => monthBefore(current, b));

  await companies().insertOne({ id: ORG, name: 'Scratch', features: {} } as never);
  await users().insertMany([
    person('meera', 'Meera Iyer', undefined, 'Design lead'),
    person('riya', 'Riya Menon', 'meera', 'Product designer'),
    person('arjun', 'Arjun', 'riya'), person('kabir', 'Kabir', 'riya'), person('zoya', 'Zoya', 'riya'),
    person('rohan', 'Rohan Gupta', 'meera', 'Sales'), person('anita', 'Anita Das', 'meera', 'Client success'), person('vikram', 'Vikram Shah', 'meera'),
    person('neha', 'Neha Joshi', 'meera'), person('om', 'Om', 'meera'),
    person('solo', 'Solo', 'meera'),
  ] as never[]);

  check('switch off: Received is off', (await receivedFor(ORG, 'riya', now)).enabled === false);
  await companies().updateOne({ id: ORG }, { $set: { 'features.feedback360': true } });
  const notSetUp = await receivedFor(ORG, 'riya', now);
  check('no settings: not set up, nothing assumed', notSetUp.enabled && !notSetUp.setUp, notSetUp);

  await feedback360Settings().insertOne(demoSettings(ORG, now));
  await feedback360Windows().insertMany(demoWindows(ORG, [...closed, current], now));
  const first = on(await receivedFor(ORG, 'riya', now));
  check('set up, nothing received yet: no months, and when the open window closes', first.setUp && first.months.length === 0 && first.firstClosesOn === '2026-12-31', first);

  // Meera's reviews of Riya for the closed months, and replies for every month (December's must not show yet).
  await feedbackRecords().insertMany(closed.map((period, i) => ({
    managerUserId: 'meera', employeeUserId: 'riya', period, status: 'sent', extra: '', overallScore: 3.4 + i * 0.1, createdAt: now, updatedAt: now, sentAt: now,
    parameters: [
      { parameterId: 'p-quality', name: 'Output quality', score: 4, note: 'The onboarding revamp was clean and well tested.' },
      { parameterId: 'p-learning', name: 'Learning', score: 5, note: '' },
      { parameterId: 'p-ownership', name: 'Ownership', score: 3, note: 'Take the lead on follow-ups.' },
    ],
  })) as never[]);
  const { reviewers, replies } = demoReplies(ORG, { subjectUserId: 'riya', team: ['arjun', 'kabir', 'zoya'], stakeholders: ['rohan', 'anita', 'vikram'], collaborators: ['neha', 'om', 'solo'] }, [...closed, current], now);
  await feedback360Reviewers().insertMany(reviewers);
  await feedback360Replies().insertMany(replies);
  // Somebody else's feedback, which Riya must never see.
  await feedback360Replies().insertOne({ org: ORG, period: closed[4], subjectUserId: 'solo', giverUserId: 'riya', group: 'stakeholders', sentAt: now, answers: [{ questionId: 'stake-loop', question: 'Keeps me in the loop', score: 1, comment: 'NOT RIYA' }] });
  await feedback360Summaries().insertMany(demoSummaries(ORG, 'riya', closed[4], ['manager', 'team', 'stakeholders', 'collaborators'], now));

  const view = on(await receivedFor(ORG, 'riya', now));
  const json = JSON.stringify(view);
  const nov = view.months[view.months.length - 1];
  const g = (key: string) => nov.groups.find((x) => x.key === key)!;
  check('months: the five closed ones, oldest first; December (still open) is not there', view.months.map((m) => m.period).join() === closed.join(), view.months.map((m) => m.period));
  check('wheel: manager, team, stakeholders, collaborators', view.groups.map((x) => x.key).join() === 'manager,team,stakeholders,collaborators', view.groups);
  check('manager: named, the review\'s overall, its parameters as questions', g('manager').status === 'ready' && g('manager').score === 3.8 && g('manager').people[0].name === 'Meera Iyer' && g('manager').questions.length === 3, g('manager'));
  check('manager questions: highest is a strength, lowest is room to grow', g('manager').questions.find((q) => q.text === 'Learning')?.tag === 'strength' && g('manager').questions.find((q) => q.text === 'Ownership')?.tag === 'grow');
  check('team: anonymous replies carry no name, photo or role', g('team').status === 'ready' && g('team').people.every((p) => p.anonymous && p.name === null && p.photoUrl === null && p.role === null), g('team').people);
  check('the app never receives a giver id or a sent date', !/"giverUserId"|"sentAt"|"(arjun|kabir|zoya|neha|om|solo)"/.test(json), json.match(/"giverUserId"|"sentAt"|"(arjun|kabir|zoya|neha|om|solo)"/));
  check('stakeholders: named, with their role', g('stakeholders').status === 'ready' && g('stakeholders').people.some((p) => p.name === 'Rohan Gupta' && p.role === 'Sales'), g('stakeholders').people);
  check('collaborators: 2 of 3 replied, so only the count shows', g('collaborators').status === 'waiting' && g('collaborators').replies === 2 && g('collaborators').needed === 3 && g('collaborators').score === null && g('collaborators').people.length === 0 && g('collaborators').questions.length === 0, g('collaborators'));
  check('collaborators who have not reached 3 do not count towards the overall', !nov.shares.some((s) => s.key === 'collaborators') && nov.shares.reduce((a, s) => a + s.share, 0) === 100, nov.shares);
  check('Suwi\'s summary and per-question summaries come from the database', g('team').summary?.strengths.length === 2 && !!g('team').questions.find((q) => q.id === 'team-help')?.summary?.text, g('team'));
  check('no summary stored for an earlier month: none shown', view.months[0].groups.every((x) => x.summary === null));
  check('someone else\'s feedback never shows', !json.includes('NOT RIYA'));

  // The overall: 35/35/30 over the groups that counted.
  const o = overallOf([
    { key: 'manager', status: 'ready', score: 3.8 }, { key: 'team', status: 'ready', score: 4.3 },
    { key: 'stakeholders', status: 'ready', score: 4.1 }, { key: 'collaborators', status: 'waiting', score: null },
  ] as never, demoSettings(ORG, now).groups);
  check('overall 3.8×35% + 4.3×35% + 4.1×30% = 4.1', o.overall === 4.1 && o.shares.map((s) => s.share).join() === '35,35,30', o);
  const noTeam = overallOf([{ key: 'manager', status: 'ready', score: 3.8 }, { key: 'stakeholders', status: 'ready', score: 4.1 }] as never, demoSettings(ORG, now).groups);
  check('a missing group\'s share is split over the rest in proportion (54/46)', noTeam.shares.map((s) => s.share).join() === '54,46' && noTeam.overall === 3.9, noTeam);

  // ── Suwi's summaries ──
  // A stand-in for the model: it answers for the question ids it was given, and records every prompt.
  const prompts: string[] = [];
  let reply = (prompt: string) => JSON.stringify({
    strengths: ['You notice and call out good work', 'Your team knows the week’s priorities', 'a third one is dropped'],
    grow: ['Being there when someone is stuck'],
    questions: [...prompt.matchAll(/^- ([a-z0-9_-]+):/gim)].map((m) => ({ id: m[1], text: `Summary of ${m[1]}.` })).concat([{ id: 'made-up', text: 'never kept' }]),
  });
  const fake = async (input: { system: string; messages: { content: unknown }[] }): Promise<LlmReply> => {
    const prompt = String(input.messages[0].content);
    prompts.push(prompt);
    return { content: [{ type: 'text', text: '```json\n' + reply(prompt) + '\n```' }], stop_reason: 'end_turn', model: 'deepseek-flash', usage: { input_tokens: Math.ceil((input.system.length + prompt.length) / 4), output_tokens: 220 } } as LlmReply;
  };
  await db.collection('suwi_settings').insertOne({ org: ORG, enabled: true, monthlyBudgetUsd: 25 });
  await feedback360Summaries().deleteMany({ org: ORG });
  await feedback360Replies().deleteMany({ org: ORG, subjectUserId: 'solo' }); // the earlier check's other person
  const nov2 = closed[4];
  const dry = await summariseCompany(ORG, { now, periods: [nov2], dryRun: true, call: fake as never });
  check('dry run: counts and an estimate, no model call, nothing written', dry.sources === 3 && dry.left === 3 && !!dry.estimate && prompts.length === 0 && (await feedback360Summaries().countDocuments({ org: ORG })) === 0, dry);
  const firstRun = await summariseCompany(ORG, { now, periods: [nov2], call: fake as never });
  check('summaries: manager, team and stakeholders written; collaborators (2 of 3) never sent to the model', firstRun.written === 3 && firstRun.failed === 0 && prompts.length === 3, firstRun);
  const all = prompts.join('\n');
  check('the model never gets a name, id or date', !/Meera|Rohan|Anita|Vikram|Arjun|Kabir|Zoya|riya|arjun|meera|rohan|202\d-/i.test(all), all.match(/Meera|Rohan|Anita|Vikram|Arjun|Kabir|Zoya|riya|arjun|meera|rohan|202\d-/i));
  check('collaborators\' comments never reach the model', !/Easy to work with across teams|Shares notes/.test(all));
  const saved = await feedback360Summaries().findOne({ org: ORG, subjectUserId: 'riya', period: nov2, group: 'team' });
  check('kept: two strengths, one grow, only real question ids, with comment counts, model and cost', saved?.strengths.length === 2 && saved.grow.length === 1 && saved.questions.length > 0 && saved.questions.every((q) => q.questionId.startsWith('team-') && q.fromComments > 0) && saved.model === 'deepseek-flash' && (saved.costUsd ?? 0) > 0, saved);
  const audit = await db.collection('suwi_audit').findOne({ org: ORG, kind: 'feedback360' });
  check('the run\'s cost is logged in suwi_audit, so it counts towards the Suwi budget', (audit?.costUsd ?? 0) > 0 && Math.abs(audit!.costUsd - firstRun.costUsd) < 1e-9, audit);
  const shown = on(await receivedFor(ORG, 'riya', now)).months.find((m) => m.period === nov2)!.groups.find((x) => x.key === 'team')!;
  check('Received shows what Suwi wrote', shown.summary?.strengths[0] === 'You notice and call out good work' && shown.questions.some((q) => q.summary?.text.startsWith('Summary of')), shown.summary);
  prompts.length = 0;
  const again = await summariseCompany(ORG, { now, periods: [nov2], call: fake as never });
  check('same replies the next night: nothing rewritten, no model call', again.same === 3 && again.written === 0 && prompts.length === 0, again);
  await feedback360Replies().updateOne({ org: ORG, period: nov2, subjectUserId: 'riya', group: 'stakeholders', giverUserId: 'rohan' }, { $set: { 'answers.0.comment': 'Changed after HR reopened it.' } });
  const changed = await summariseCompany(ORG, { now, periods: [nov2], call: fake as never });
  check('a changed reply: only that group is written again', changed.written === 1 && prompts.length === 1, changed);
  reply = () => 'Sorry, I cannot help with that.';
  const bad = await summariseCompany(ORG, { now, periods: [nov2], call: fake as never, force: true });
  check('an unreadable reply writes nothing and keeps the old summary', bad.failed === 3 && bad.written === 0 && (await feedback360Summaries().countDocuments({ org: ORG, period: nov2 })) === 3, bad);
  await db.collection('suwi_audit').insertOne({ org: ORG, kind: 'question', at: new Date(), costUsd: 25 });
  prompts.length = 0;
  const broke = await summariseCompany(ORG, { now, periods: [nov2], call: fake as never, force: true });
  check('budget used up: no model call, all left for later', prompts.length === 0 && broke.left === 3 && broke.written === 0, broke);
  await db.collection('suwi_settings').updateOne({ org: ORG }, { $set: { enabled: false } });
  const off360 = await summariseCompany(ORG, { now, periods: [nov2], call: fake as never, force: true });
  check('Suwi switched off at the company: no summaries', off360.sources === 0 && off360.written === 0, off360);
  check('a reply the model pads is trimmed to the rules', readSummary('{"strengths":["a","b","c"],"grow":["x","y"],"questions":[{"id":"nope","text":"t"}]}', (await summarySources(ORG, demoSettings(ORG, now), nov2))[0])?.strengths.length === 2);

  // What one summary costs, from the real prompts (about 4 characters a token).
  const srcs = await summarySources(ORG, demoSettings(ORG, now), nov2);
  for (const src of srcs) {
    const t = estimateTokens(src);
    console.log(`      size ${src.group}: ${src.replies.length} replies, prompt ${SUMMARY_SYSTEM.length + summaryPrompt(src).length} chars ≈ ${t.input} tokens in, ~${t.output} out, ≈ $${costUsd('deepseek-flash', { input_tokens: t.input, output_tokens: t.output }).toFixed(5)} on DeepSeek Flash`);
  }

  // ── Give, picking reviewers, self-review, goals ──
  const U = async (id: string) => (await users().findOne({ userId: id }))! as never;
  const fails = async (p: Promise<unknown>, status: number) => { try { await p; return false; } catch (e) { return (e as { statusCode?: number }).statusCode === status; } };
  type GV = Extract<Awaited<ReturnType<typeof giveFor>>, { setUp: true }>;
  const soloGive = (await giveFor(ORG, await U('solo'), now)) as GV;
  check('give: Solo is asked about Riya as a collaborator, still pending', soloGive.window?.period === '2026-12' && soloGive.collaborators.people.some((p) => p.userId === 'riya' && !p.given), soloGive.collaborators);
  const page = await givePage(ORG, await U('solo'), 'riya', 'collaborators', now);
  check('give page: collaborators’ questions, anonymous, can give', page.canGive && !page.named && page.questions.length === 3 && page.minReplies === 3, page);
  check('give: a missing star is refused', await fails(sendGive(ORG, await U('solo'), 'riya', { group: 'collaborators', answers: [{ questionId: 'collab-easy', score: 4 }] }, now), 400));
  const all3 = page.questions.map((q, i) => ({ questionId: q.id, score: 3 + (i % 2), comment: i === 0 ? 'Shares notes early.' : '' }));
  const sent = await sendGive(ORG, await U('solo'), 'riya', { group: 'collaborators', answers: all3 }, now);
  check('give: sent for December', sent.sent && sent.period === '2026-12');
  check('give: a second send is refused', await fails(sendGive(ORG, await U('solo'), 'riya', { group: 'collaborators', answers: all3 }, now), 409));
  check('give: someone not on the list can’t give', await fails(sendGive(ORG, await U('vikram'), 'riya', { group: 'collaborators', answers: all3 }, now), 403));
  const arjunGive = (await giveFor(ORG, await U('arjun'), now)) as GV;
  check('give: Arjun reviews his manager Riya in her team group', arjunGive.manager?.userId === 'riya' && arjunGive.manager.group === 'team', arjunGive.manager);
  const meeraGive = (await giveFor(ORG, await U('meera'), now)) as GV;
  check('give: a manager’s team is their reports (the monthly review), with what’s to do', meeraGive.team.kind === 'reports' && meeraGive.team.people.some((p) => p.userId === 'riya' && p.todo?.includes('feedback')), meeraGive.team.people.find((p) => p.userId === 'riya'));
  // Self-review: Riya's own, for her manager only.
  check('self-review: on, goes to her manager', ((await giveFor(ORG, await U('riya'), now)) as GV).self?.managerName === 'Meera Iyer');
  const selfPage = await givePage(ORG, await U('riya'), 'riya', 'self', now);
  await sendGive(ORG, await U('riya'), 'riya', { group: 'self', answers: selfPage.questions.map((q) => ({ questionId: q.id, score: 4 })) }, now);
  await feedback360Replies().insertOne({ org: ORG, period: closed[4], subjectUserId: 'riya', giverUserId: 'riya', group: 'self', sentAt: now, answers: selfPage.questions.map((q) => ({ questionId: q.id, question: q.text, score: 5, comment: 'Proud of the onboarding work.' })) });
  // Suwi summarises self-reviews too (on again, budget cleared, a good reply).
  await db.collection('suwi_settings').updateOne({ org: ORG }, { $set: { enabled: true } });
  await db.collection('suwi_audit').deleteMany({ org: ORG, kind: 'question' });
  reply = (prompt: string) => JSON.stringify({ strengths: ['Proud of the onboarding work'], grow: ['Wants to lead a project'], questions: [...prompt.matchAll(/^- ([a-z0-9_-]+):/gim)].map((m) => ({ id: m[1], text: `Self ${m[1]}.` })) });
  prompts.length = 0;
  const selfRun = await summariseCompany(ORG, { now, periods: [closed[4]], call: fake as never });
  const selfSum = await feedback360Summaries().findOne({ org: ORG, subjectUserId: 'riya', period: closed[4], group: 'self' as never });
  check('Suwi summarises the self-review, with no name in the prompt', selfRun.written >= 1 && selfSum?.strengths[0] === 'Proud of the onboarding work' && prompts.some((p) => /Proud of the onboarding/.test(p)) && !prompts.some((p) => /Riya|riya/.test(p)), { selfRun, selfSum });
  const ownView = on(await receivedFor(ORG, 'riya', now));
  check('self-review never shows in her own Received', !JSON.stringify(ownView).includes('Proud of the onboarding') && !ownView.groups.some((x) => x.key === 'self'));
  const mView = await personView(ORG, await U('meera'), 'riya', now);
  const mv = on(mView.received);
  const selfNov = mv.months[mv.months.length - 1]!.groups.find((x) => x.key === 'self');
  check('manager’s view: Suwi’s summary of the self-review', selfNov?.summary?.strengths[0] === 'Proud of the onboarding work', selfNov?.summary);
  check('manager’s view: self-review first, named, never counted', mv.groups[0]?.key === 'self' && selfNov?.status === 'ready' && selfNov.people[0]?.name === 'Riya Menon' && !mv.months[mv.months.length - 1]!.shares.some((x) => (x.key as string) === 'self'), { groups: mv.groups, selfNov });
  check('manager’s view: only her manager (or HR)', await fails(personView(ORG, await U('arjun'), 'riya', now), 403));
  check('anonymous replies stay hidden in the manager’s view too', mv.months[mv.months.length - 1]!.groups.find((x) => x.key === 'team')!.people.length === 0);
  await feedback360Settings().updateOne({ org: ORG }, { $set: { showAnonymousReplies: true } });
  const shownAnon = on(await receivedFor(ORG, 'riya', now)).months.at(-1)!.groups.find((x) => x.key === 'team')!;
  check('HR turns single anonymous replies on: shown, still without names', shownAnon.people.length > 0 && shownAnon.people.every((p) => p.name === null), shownAnon.people.length);
  await feedback360Settings().updateOne({ org: ORG }, { $unset: { showAnonymousReplies: '' } });
  // Picking reviewers: Meera for Riya, for the next window (never the open one).
  check('picker: no window after the open one, nothing to pick', (await reviewersFor(ORG, await U('meera'), 'riya', now)).window === null);
  await feedback360Windows().insertOne({ org: ORG, period: '2027-01', opensOn: '2027-01-20', closesOn: '2027-01-31', createdAt: now });
  const pick0 = await reviewersFor(ORG, await U('meera'), 'riya', now);
  check('picker: January, three groups, collaborators need 3', pick0.window?.period === '2027-01' && pick0.groups.map((x) => x.key).join() === 'team,stakeholders,collaborators' && pick0.groups.find((x) => x.key === 'collaborators')!.needed === 3, pick0.groups.map((x) => [x.key, x.needed, x.picked.length]));
  check('picker: never suggests her or her manager', pick0.groups.every((x) => !x.suggested.some((p) => p.userId === 'riya' || p.userId === 'meera')), pick0.groups.map((x) => x.suggested.map((p) => p.userId)));
  check('picker: two collaborators is refused (anonymous needs 3)', await fails(saveReviewers(ORG, await U('meera'), 'riya', { groups: { collaborators: ['neha', 'om'] } }, now), 400));
  check('picker: only her manager or HR', await fails(saveReviewers(ORG, await U('arjun'), 'riya', { groups: { stakeholders: ['rohan'] } }, now), 403));
  const pick1 = await saveReviewers(ORG, await U('meera'), 'riya', { groups: { stakeholders: ['rohan', 'anita'] } }, now);
  check('picker: saved', pick1.groups.find((x) => x.key === 'stakeholders')!.picked.map((p) => p.userId).join() === 'rohan,anita');
  // Goals.
  await growGoalQuarters().insertMany([
    { org: ORG, quarter: '2026-Q4', startsOn: '2026-10-01', endsOn: '2026-12-31', opensOn: '2026-09-20', setBy: '2026-10-10', lookBackOpensOn: '2026-12-28', createdAt: now },
    { org: ORG, quarter: '2027-Q1', startsOn: '2027-01-01', endsOn: '2027-03-31', opensOn: '2026-12-20', setBy: '2027-01-10', lookBackOpensOn: '2027-03-25', createdAt: now },
  ]);
  type GL = Extract<Awaited<ReturnType<typeof goalsFor>>, { setUp: true }>;
  const g0 = (await goalsFor(ORG, await U('riya'), now)) as GL;
  check('goals: Jan – Mar 2027 open, no goal yet, set by 10 Jan', g0.current.label === 'Jan – Mar 2027' && !g0.current.goal && g0.current.setBy === '2027-01-10' && g0.current.canWrite, g0.current);
  check('goals: Suwi’s ideas come from her feedback summaries', g0.ideas.length > 0, g0.ideas);
  check('goals: too short is refused', await fails(sendGoal(ORG, await U('riya'), { text: 'Do more' }, now), 400));
  const g1 = (await sendGoal(ORG, await U('riya'), { text: 'Reply to design reviews within 1 working day in 10 of 12 weeks.', fromIdea: g0.ideas[0] }, now)) as GL;
  const goalId = g1.current.goal!.id;
  check('goals: sent, waiting for Meera', g1.current.goal?.status === 'waiting' && g1.managerName === 'Meera Iyer');
  check('goals: only her manager approves', await fails(approveGoal(ORG, await U('arjun'), goalId, now), 403));
  const mg = await personGoals(ORG, await U('meera'), 'riya', now);
  check('goals: Meera sees Suwi’s check (has a number, from her feedback)', mg.goal?.check.hasNumber === true && !!mg.goal.check.fromFeedback, mg.goal?.check);
  await suggestGoalChanges(ORG, await U('meera'), goalId, { note: 'Add the Thursday review hour.' }, now);
  const g2 = (await goalsFor(ORG, await U('riya'), now)) as GL;
  check('goals: suggested changes reach Riya, who can rewrite it', g2.current.goal?.status === 'changes' && g2.current.goal.suggestion?.note === 'Add the Thursday review hour.' && g2.current.canWrite, g2.current.goal);
  check('goals: Meera can’t approve while it’s back with Riya', await fails(approveGoal(ORG, await U('meera'), goalId, now), 409));
  await sendGoal(ORG, await U('riya'), { text: 'Reply to design reviews within 1 working day in 10 of 12 weeks, and hold a review hour every Thursday.' }, now);
  await approveGoal(ORG, await U('meera'), goalId, now);
  await addGoalNote(ORG, await U('meera'), goalId, { text: 'MEERA PRIVATE' }, now);
  await addGoalNote(ORG, await U('riya'), goalId, { text: 'RIYA PRIVATE' }, now);
  const g3 = (await goalsFor(ORG, await U('riya'), now)) as GL;
  const m3 = await personGoals(ORG, await U('meera'), 'riya', now);
  check('goals: approved; each side’s notes stay their own', g3.current.goal?.status === 'approved' && !JSON.stringify(g3).includes('MEERA PRIVATE') && !JSON.stringify(m3).includes('RIYA PRIVATE') && JSON.stringify(m3).includes('MEERA PRIVATE'));
  check('goals: no rewriting once approved', await fails(sendGoal(ORG, await U('riya'), { text: 'Something else with 3 numbers.' }, now), 409));
  check('goals: look-back before it opens is refused', await fails(sendLookBack(ORG, await U('riya'), goalId, { rating: 'met', text: 'Done in 11 of 12 weeks.' }, now), 409));
  const late = new Date('2027-03-26T06:00:00.000Z');
  await sendLookBack(ORG, await U('riya'), goalId, { rating: 'partly', text: 'On time in 9 of 12 weeks; launches slipped.' }, late);
  await reviewGoal(ORG, await U('meera'), goalId, { rating: 'met', comment: 'MANAGER REVIEW FOR HR ONLY' }, late);
  const g4 = await goalsFor(ORG, await U('riya'), late);
  check('goals: the manager’s review never reaches Riya', !JSON.stringify(g4).includes('MANAGER REVIEW FOR HR ONLY') && JSON.stringify(await personGoals(ORG, await U('meera'), 'riya', late)).includes('MANAGER REVIEW FOR HR ONLY'));
  await users().updateOne({ userId: 'zoya' }, { $set: { joiningDate: new Date('2027-01-15T00:00:00Z') } });
  const zoyaG = (await goalsFor(ORG, await U('zoya'), late)) as GL;
  check('goals: joined mid-quarter, no goal this quarter', zoyaG.current.joiner && (await fails(sendGoal(ORG, await U('zoya'), { text: 'Ship 3 features by 31 Mar.' }, late), 409)), zoyaG.current);
  check('goals: the joiner is told the day they joined', zoyaG.current.joinedOn === '2027-01-15', zoyaG.current);
  const zoyaM = await personGoals(ORG, await U('riya'), 'zoya', late);
  check('goals: her manager sees she joined mid-quarter, not a missing goal', zoyaM.current?.joiner === true && zoyaM.current.joinedOn === '2027-01-15' && !zoyaM.goal, zoyaM.current);
  check('goals: once Meera has sent HR her review, Riya still sees only her own look-back sent', (g4 as GL).current.goal?.status === 'lookedBack', (g4 as GL).current.goal?.status);
  check('goals: Suwi’s check speaks to the manager about Riya’s feedback', mg.goal?.check.fromFeedback?.startsWith('Matches Riya’s feedback: “') === true && !/\byour\b/i.test(mg.goal.check.fromFeedback), mg.goal?.check.fromFeedback);
  // HR can open a person's goals but only their manager acts on them.
  await users().insertOne({ ...person('hr', 'Hari HR'), dashboardAccess: true } as never);
  check('goals: her manager can act on them', (await personGoals(ORG, await U('meera'), 'riya', late)).canAct === true);
  check('goals: HR can look but not approve', (await personGoals(ORG, await U('hr'), 'riya', late)).canAct === false);
  check('goals: the manager’s private notes stay theirs, even from HR', !JSON.stringify(await personGoals(ORG, await U('hr'), 'riya', late)).includes('MEERA PRIVATE'));
  check('goals: HR can’t write into the manager’s notes', await fails(addGoalNote(ORG, await U('hr'), goalId, { text: 'HR NOTE' }, late), 403));
  check('goals: the manager’s view carries the server’s day', (await personGoals(ORG, await U('meera'), 'riya', late)).today === '2027-03-26');
  // Between feedback windows the manager still sees every report, with a goal to review.
  await sendGoal(ORG, await U('rohan'), { text: 'Close 12 renewals by 31 Mar.' }, late);
  await sendGoal(ORG, await U('vikram'), { text: 'Ship 4 client reports by 31 Mar.' }, late);
  await users().updateOne({ userId: 'vikram' }, { $set: { lifecycleStatus: 'offboarded' } });
  await users().insertOne({ ...person('ghost', 'Support login', 'meera'), hiddenFromDirectory: true } as never);
  const between = (await giveFor(ORG, await U('meera'), late)) as GV;
  const listed = between.team.people.map((p) => p.userId).sort().join();
  check('give, no window open: the manager’s team still lists every current report', between.window === null && between.team.kind === 'reports' && listed === 'anita,neha,om,riya,rohan,solo', listed);
  check('give, no window open: Rohan’s goal is a to-do, no feedback to-do', between.team.people.find((p) => p.userId === 'rohan')?.todo?.join() === 'goal', between.team.people.find((p) => p.userId === 'rohan'));
  check('give, no window open: nothing to give, so nothing counted', between.total === 0 && between.given === 0, { total: between.total, given: between.given });

  // HR turns collaborators off: the group leaves the wheel and is listed as off.
  await feedback360Settings().updateOne({ org: ORG, 'groups.key': 'collaborators' }, { $set: { 'groups.$.on': false } });
  const off = on(await receivedFor(ORG, 'riya', now));
  check('collaborators off: not on the wheel, listed as off', !off.groups.some((x) => x.key === 'collaborators') && off.off.join() === 'collaborators', { groups: off.groups, off: off.off });

  // Solo has a manager but no team, and no reviews: no team on the wheel.
  const solo = on(await receivedFor(ORG, 'solo', now));
  check('no direct reports: no team group', !solo.groups.some((x) => x.key === 'team'), solo.groups);

  // HR settings missing a minimum for anonymous groups: not set up rather than a guessed minimum.
  await feedback360Settings().updateOne({ org: ORG }, { $unset: { minReplies: '' } });
  const noMin = await receivedFor(ORG, 'riya', now);
  check('no minimum replies set: not set up', noMin.enabled && !noMin.setUp, noMin);

  await db.dropDatabase();
  await closeDb();
  console.log(failed ? `\n${failed} FAILED` : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch(async (error) => {
  console.error(error);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
