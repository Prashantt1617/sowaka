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
