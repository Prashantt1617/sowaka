/**
 * Suwi's summaries, memory and policy search, on a scratch database with a made-up company:
 *
 *   - performance_summary works out the average, best, weakest (with ties), coverage, spread, the change from the
 *     cycle before, the company average and the strongest and weakest KPI, for a department and the company;
 *   - notes: kinds, personal preferences, an admin's note for everyone, a note that replaces another (and Undo
 *     putting it back), and the block the model reads, grouped by kind;
 *   - policy search: sections cut at headings, and the right section found (by words here: no embedding key).
 *
 *   npm run suwi-intelligence:check
 */
import '../suwi/registry';
import { connectDb, feedbackRecords, getDb, leaves, policyDocuments, users } from '../config/db';
import { cycleInfoFor, previousPeriod } from '../services/cycle';
import { contextFor, toolByName, type SuwiContext, type SuwiLevel } from '../suwi/tools';
import { confirmProposal, undoProposal } from '../suwi/proposals';
import { notesBlock, notesCol } from '../suwi/notes';
import { searchPolicies, sectionsOf } from '../suwi/policySearch';

let failures = 0;
function ok(label: string, pass: boolean, detail: unknown = ''): void {
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${!pass && detail ? `\n      ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
}

const ORG = 'intelcheck';
const levels = { requests: 'act', attendance: 'act', people: 'act', payroll: 'act', claims: 'act', performance: 'act', connect: 'act', settings: 'act' } as Record<string, SuwiLevel>;

async function main() {
  await connectDb();
  const db = getDb();
  if (!/scratch/.test(db.databaseName)) throw new Error(`refusing to run against ${db.databaseName}`);
  await db.dropDatabase();
  await connectDb();
  const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  const person = (userId: string, name: string, department: string, managerUserId?: string, extra: Record<string, unknown> = {}) => ({ userId, name, email: `${userId}@intel.test`, org: ORG, role: 'employee', lifecycleStatus: 'active', department, ...(managerUserId ? { managerUserId } : {}), ...extra });
  await users().insertMany([
    person('hr', 'Asha HR', 'HR', undefined, { dashboardAccess: true, dashboardAdmin: true }),
    person('lead3d', 'Ravi Lead', '3D'),
    person('d1', 'Employee A', '3D', 'lead3d'), person('d2', 'Employee B', '3D', 'lead3d'), person('d3', 'Employee C', '3D', 'lead3d'),
    person('d4', 'Employee D', '3D', 'lead3d'), person('d5', 'Employee E', '3D', 'lead3d'),
    person('s1', 'Employee F', 'Sales', 'lead3d'), person('s2', 'Employee G', 'Sales', 'lead3d'), person('s3', 'Employee H', 'Sales', 'lead3d'),
    person('hr2', 'Neha HR', 'HR', undefined, { dashboardAccess: true }),
  ] as never);
  const live = await cycleInfoFor(ORG);
  const last = previousPeriod(live.period);
  const before = previousPeriod(last);
  const review = (employeeUserId: string, period: string, overallScore: number, quality: number, speed: number) => ({
    managerUserId: 'lead3d', employeeUserId, period, status: 'sent', overallScore, extra: '', createdAt: new Date(), updatedAt: new Date(), sentAt: new Date(),
    parameters: [{ name: 'Quality', score: quality, note: '' }, { name: 'Speed', score: speed, note: '' }],
  });
  // Last cycle: 3D has 4 of 5 reviewed (A 4.5, B 2, C 2, D 3.5 → average 3.0; two tied at the bottom); Sales 3 of 3.
  // The cycle before: 3D average 2.5. Nothing sent yet in the live cycle, so the summary falls back to the last one.
  await feedbackRecords().insertMany([
    review('d1', last, 4.5, 5, 4), review('d2', last, 2, 2, 2), review('d3', last, 2, 3, 1), review('d4', last, 3.5, 4, 3),
    review('s1', last, 4, 4, 4), review('s2', last, 5, 5, 5), review('s3', last, 4.5, 5, 4),
    review('d1', before, 3, 3, 3), review('d2', before, 2, 2, 2),
  ] as never);

  const hr = (await users().findOne({ userId: 'hr' }))!;
  const hr2 = (await users().findOne({ userId: 'hr2' }))!;
  const ctx: SuwiContext = contextFor(hr as never, levels as never, today);
  const ctx2: SuwiContext = contextFor(hr2 as never, levels as never, today);
  const run = (c: SuwiContext, name: string, input: Record<string, unknown> = {}) => toolByName(name)!.run(c, input);

  console.log('Performance summary');
  const sum = (await run(ctx, 'performance_summary', { department: '3d' })).data as Record<string, any>;
  ok('a department: the average, reviewed of in scope (its lead too), and the cycle it fell back to', sum.average === 3 && sum.reviewed === 4 && sum.inScope === 6 && sum.notReviewed === 2 && sum.note === undefined, sum);
  const liveAsked = (await run(ctx, 'performance_summary', { department: '3d', period: live.period })).data as Record<string, any>;
  ok('no period: the last finished cycle; the cycle in progress when asked (falling back when nothing is sent in it)', sum.cycle === liveAsked.cycle && /latest cycle with sent reviews/.test(liveAsked.note ?? ''), [sum.cycle, liveAsked.cycle, liveAsked.note]);
  ok('the best by name and score, and nobody below the average among them', sum.best.score === 4.5 && sum.best.tiedAtIt === 1 && sum.best.people.map((p: { name: string }) => p.name).join() === 'Employee A,Employee D', sum.best);
  ok('the weakest list holds nobody above the average', sum.weakest.people.every((p: { score: number }) => p.score < 3), sum.weakest);
  ok('the weakest, with how many share it', sum.weakest.score === 2 && sum.weakest.tiedAtIt === 2 && ['Employee B', 'Employee C'].every((n) => sum.weakest.people.some((p: { name: string }) => p.name === n)), sum.weakest);
  ok('the change from the cycle before, and the company average', sum.previousCycle.average === 2.5 && sum.previousCycle.change === 0.5 && sum.companyAverage === 3.6, [sum.previousCycle, sum.companyAverage]);
  ok('the spread and the strongest and weakest KPI', sum.spread.fourAndAbove === 1 && sum.spread.threeToFour === 1 && sum.spread.belowThree === 2 && sum.strongestKpi.name === 'Quality' && sum.weakestKpi.name === 'Speed', [sum.spread, sum.strongestKpi, sum.weakestKpi]);
  ok('it carries the leadership-report guide', /What stands out/.test(sum.answerShape ?? '') && /A guide, not a form/.test(sum.answerShape ?? ''));
  ok('shares, completion and managers with reviews to finish', sum.reviewedPct === 67 && sum.spread.fourAndAbovePct === 25 && sum.spread.belowThreePct === 50 && sum.managersWithReviewsPending === 1, [sum.reviewedPct, sum.spread, sum.managersWithReviewsPending]);
  ok('inside a department, team by team is by manager', sum.teamsBy === 'manager' && sum.teams.some((t: { team: string; reviewed: number }) => t.team === 'Ravi Lead' && t.reviewed === 4), sum.teams);
  ok('the cycles side by side, oldest first', Array.isArray(sum.trend) && sum.trend.length === 2 && sum.trend[1].average === 3 && sum.trend[0].average === 2.5, sum.trend);
  ok('the biggest movers between the two cycles', sum.movers?.mostImproved?.[0]?.name === 'Employee A' && sum.movers.mostImproved[0].change === 1.5, sum.movers);
  const offered = await run(ctx, 'performance_summary', { department: '3d' });
  ok('the summary offers everyone\'s scores as a table (the model decides whether to show it)', offered.tables?.length === 2 && offered.tables.some((t: { rows: unknown[] }) => t.rows.length === 4), offered.tables?.length);
  const whole = (await run(ctx, 'performance_summary', {})).data as Record<string, any>;
  ok('the whole company: team by team is by department, and both tables are offered', whole.teamsBy === 'department' && whole.teams.map((t: { team: string }) => t.team).includes('Sales') && (await run(ctx, 'performance_summary', {})).tables?.length === 2, whole.teams);
  const asAll = (await run(ctx, 'performance_summary', { department: 'all' })).data as Record<string, any>;
  ok('department "all" means the whole company', asAll.teamsBy === 'department' && asAll.inScope === whole.inScope && asAll.reviewed === whole.reviewed, [asAll.scope, asAll.inScope, asAll.reviewed]);
  const low = (await run(ctx, 'performance_summary', { department: '3D' })).data as Record<string, any>;
  ok('below 2 two cycles running comes with ids, to link the names', !low.belowTwoTwoCyclesRunning || low.belowTwoTwoCyclesRunning.first.every((x: { userId?: string }) => typeof x.userId === 'string'), low.belowTwoTwoCyclesRunning);

  console.log('query_data: Suwi works figures out itself, read-only and inside the company');
  await users().insertOne({ userId: 'other1', name: 'Outsider', email: 'o@x.test', org: 'someoneelse', role: 'employee', lifecycleStatus: 'active', department: '3D', phone: '999' } as never);
  await users().updateOne({ userId: 'd1' }, { $set: { phone: '+91 98' } });
  await feedbackRecords().insertOne(review('other1', last, 1, 1, 1) as never);
  const q = (input: Record<string, unknown>, c: SuwiContext = ctx) => run(c, 'query_data', { purpose: 'check', ...input });
  const byManager = (await q({ dataset: 'reviews', pipeline: [{ $match: { period: last, status: 'sent' } }, { $lookup: { from: 'people', localField: 'managerUserId', foreignField: 'userId', as: 'm' } }, { $group: { _id: { $first: '$m.name' }, avg: { $avg: '$overallScore' }, n: { $sum: 1 } } }] })).data as Record<string, any>;
  ok('a breakdown by manager, joined to people by name, other companies left out', byManager.rows.length === 1 && byManager.rows[0]._id === 'Ravi Lead' && byManager.rows[0].n === 7, byManager.rows);
  const fields = (await q({ dataset: 'people', pipeline: [{ $match: { userId: 'd1' } }] })).data as Record<string, any>;
  ok('only the listed fields: no phone', fields.rows.length === 1 && fields.rows[0].name === 'Employee A' && !('phone' in fields.rows[0]), fields.rows);
  const outsiders = (await q({ dataset: 'people', pipeline: [{ $match: { org: 'someoneelse' } }] })).data as Record<string, any>;
  ok('another company is never read, even when asked for', outsiders.rows.length === 0, outsiders.rows);
  const refuses = async (input: Record<string, unknown>, c?: SuwiContext) => { try { await q(input, c); return false; } catch { return true; } };
  ok('writing stages and code are refused', await refuses({ dataset: 'people', pipeline: [{ $out: 'x' }] }) && await refuses({ dataset: 'people', pipeline: [{ $merge: { into: 'x' } }] }) && await refuses({ dataset: 'people', pipeline: [{ $match: { $where: 'true' } }] }) && await refuses({ dataset: 'people', pipeline: [{ $addFields: { x: { $function: { body: 'function(){}', args: [], lang: 'js' } } } }] }));
  ok('a $lookup only into a dataset by its name, never a raw collection', await refuses({ dataset: 'people', pipeline: [{ $lookup: { from: 'users', localField: 'userId', foreignField: 'userId', as: 'u' } }] }) && await refuses({ dataset: 'people', pipeline: [{ $lookup: { from: 'otp_challenges', pipeline: [], as: 'o' } }] }));
  const leaveOnly = contextFor({ ...hr2, dashboardTabs: ['leave'] } as never, levels as never, today);
  ok('payroll data needs payroll access, and a page this person can\'t open is refused', await refuses({ dataset: 'payslips', pipeline: [] }, leaveOnly) && await refuses({ dataset: 'reviews', pipeline: [] }, leaveOnly) && !(await refuses({ dataset: 'leave', pipeline: [] }, leaveOnly)));
  const looked = (await q({ dataset: 'reviews', pipeline: [{ $match: { employeeUserId: 'other1' } }] })).data as Record<string, any>;
  ok('reviews of someone in another company are not read', looked.rows.length === 0, looked.rows);
  await users().deleteOne({ userId: 'other1' });

  console.log('Who is on leave over some dates');
  const dayAfter = (n: number) => new Date(Date.parse(`${today}T00:00:00.000Z`) + n * 86_400_000);
  const leave = (userId: string, a: number, b: number, status: string) => ({ userId, type: 'casual', startDate: dayAfter(a), endDate: dayAfter(b), days: b - a + 1, reason: 'x', status, createdAt: new Date(), updatedAt: new Date() });
  await leaves().insertMany([leave('d1', 5, 6, 'approved'), leave('d2', 3, 8, 'pending'), leave('s1', 4, 5, 'rejected'), leave('d3', 20, 21, 'approved')] as never);
  const ymd = (n: number) => dayAfter(n).toISOString().slice(0, 10);
  const off = await run(ctx, 'leave_on_dates', { from: ymd(4), to: ymd(7) });
  const od = off.data as Record<string, any>;
  ok('days still to come: approved and pending, rejected left out, and the people counted', od.peopleOnLeave === 2 && od.approvedPeople === 1 && od.pendingPeople === 1 && od.rows.every((r: { name: string }) => r.name !== 'Employee F'), od);
  ok('the busiest day, the days in range and a table', od.busiestDays?.[0]?.people === 2 && od.rows.find((r: { name: string }) => r.name === 'Employee B')?.daysInRange === 4 && off.tables?.[0]?.rows.length === 2, [od.busiestDays, od.rows, off.tables?.length]);
  const onlyApproved = (await run(ctx, 'leave_on_dates', { from: ymd(4), to: ymd(7), status: 'approved' })).data as Record<string, any>;
  const sales = (await run(ctx, 'leave_on_dates', { from: ymd(4), to: ymd(7), department: 'Sales' })).data as Record<string, any>;
  ok('approved only, and one department', onlyApproved.peopleOnLeave === 1 && sales.peopleOnLeave === 0, [onlyApproved.peopleOnLeave, sales.peopleOnLeave]);
  ok('the whole company: no company comparison, but the best and weakest departments', whole.reviewed === 7 && whole.companyAverage === undefined && whole.bestDepartment?.name === 'Sales' && whole.weakestDepartment?.name === '3D', [whole.bestDepartment, whole.weakestDepartment]);
  const kpi = (await run(ctx, 'performance_summary', { department: '3D', parameter: 'speed' })).data as Record<string, any>;
  ok('one KPI parameter: its own average', kpi.average === 2.5 && /"speed" score/.test(kpi.scoring), kpi);
  const none = (await run(ctx, 'performance_summary', { department: 'HR' })).data as Record<string, any>;
  ok('a team with no sent reviews says so', none.reviewed === 0 && /No sent reviews/.test(none.note), none);

  console.log('Memory');
  const pref = await run(ctx2, 'prepare_suwi_note', { note: 'Show a table when comparing teams.', kind: 'preference', forWhom: 'everyone' });
  await confirmProposal('hr2', ORG, pref.proposalId!);
  const term = await run(ctx, 'prepare_suwi_note', { note: '"GM shift" means the General shift template.', kind: 'term' });
  await confirmProposal('hr', ORG, term.proposalId!);
  const mine = await run(ctx, 'prepare_suwi_note', { note: 'Answer me in Hinglish when I write in Hinglish.', kind: 'preference' });
  await confirmProposal('hr', ORG, mine.proposalId!);
  const all = await notesCol().find({ org: ORG }).toArray();
  ok('a non-admin\'s note is for themselves even when they ask for everyone', all.find((n) => /table/.test(n.text))?.scope === 'person');
  ok('an admin\'s term is for everyone, an admin\'s preference only for them', all.find((n) => /GM shift/.test(n.text))?.scope === 'company' && all.find((n) => /Hinglish/.test(n.text))?.scope === 'person');
  const block = await notesBlock(ctx);
  ok('the model reads them grouped by kind, with personal preferences apart', /What words mean here:\n- "GM shift" means the General shift template\./.test(block) && /Asha HR's own preferences \(for this person only\):\n- Answer me in Hinglish/.test(block) && !/table when comparing/.test(block), block);
  const old = all.find((n) => /GM shift/.test(n.text))!;
  const repl = await run(ctx, 'prepare_suwi_note', { note: '"GM shift" means the General (no location approval) template.', kind: 'term', replaces: old._id!.toHexString() });
  ok('a note that replaces another says so on the card', /replaces/i.test(JSON.stringify(repl.data)));
  await confirmProposal('hr', ORG, repl.proposalId!);
  const afterRepl = (await notesCol().find({ org: ORG, kind: 'term' }).toArray()).map((n) => n.text);
  ok('…and on Confirm the older note is gone', afterRepl.length === 1 && /no location approval/.test(afterRepl[0]), afterRepl);
  await undoProposal('hr', ORG, repl.proposalId!);
  const afterUndo = (await notesCol().find({ org: ORG, kind: 'term' }).toArray()).map((n) => n.text);
  ok('…and Undo puts the older one back', afterUndo.length === 1 && afterUndo[0] === '"GM shift" means the General shift template.', afterUndo);
  const theirs = all.find((n) => /table/.test(n.text))!;
  const refused = await run(ctx, 'prepare_forget_suwi_note', { noteId: theirs._id!.toHexString() }).then(() => '', (e: Error) => e.message);
  ok('nobody may forget someone else\'s personal note', /belongs to someone else/.test(refused), refused);

  console.log('Policy search');
  const body = 'Everyone works five days a week.\n\n## Leaving the company\nYou give 60 days of notice in writing to your manager and HR. During probation it is 15 days.\n\n## Dress code\nBusiness casual from Monday to Thursday; casual on Fridays.';
  ok('a policy is cut into its sections', JSON.stringify(sectionsOf('Handbook', body).map((s) => s.section)) === '["Handbook","Leaving the company","Dress code"]');
  await policyDocuments().insertMany([
    { org: ORG, key: 'handbook', title: 'Employee handbook', body, order: 1, active: true, createdAt: new Date(), updatedAt: new Date() },
    { org: ORG, key: 'leave', title: 'Leave', body: '## Casual leave\nTwelve casual leaves a year, credited monthly.', order: 2, active: true, createdAt: new Date(), updatedAt: new Date() },
    { org: ORG, key: 'old', title: 'Old travel', body: '## Travel\nBook trains in sleeper class.', order: 3, active: false, createdAt: new Date(), updatedAt: new Date() },
  ] as never);
  const saved = process.env.OPENAI_API_KEY; delete process.env.OPENAI_API_KEY;
  const notice = await searchPolicies(ORG, 'how many days of notice do I need to give?');
  ok('the section that answers it comes first', notice.hits[0]?.section === 'Leaving the company' && notice.hits[0].policy === 'Employee handbook' && notice.policies === 2, notice.hits.map((h) => h.section));
  const travel = await searchPolicies(ORG, 'what class can we book trains in?');
  ok('a hidden policy is not searched', !travel.hits.some((h) => h.key === 'old'), travel.hits);
  const tool = (await run(ctx, 'policy_search', { question: 'what is the dress code on Fridays' })).data as Record<string, any>;
  ok('the lookup returns the section with its policy, and how to answer', tool.found === true && tool.sections[0].section === 'Dress code' && /Answer from these words only/.test(tool.note), tool);
  if (saved !== undefined) process.env.OPENAI_API_KEY = saved;

  await db.dropDatabase();
  console.log(failures ? `\n${failures} check(s) failed` : '\nall intelligence checks passed');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
