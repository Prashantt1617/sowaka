/**
 * Checks overtime templates (7 Dec 2026): the rules and who approves live on a person's overtime template,
 * not their shift template. The first read makes a company's templates from its shift templates, so nobody's
 * rules change; "who approves" is the manager, HR, or one named person, in the app and on the dashboard;
 * a template can take whole offices by default, so new joiners there need no assigning; a template offers
 * comp-off, overtime pay or both (15 Dec 2026), on the app's form and to the approver.
 * On a scratch database only:
 *   npm run overtime-templates:check
 * People: HR; Boss -> M -> R1 (Kolkata), R2 (Noida, on a shift with overtime off); Boss -> A (Kolkata, the
 * approver) -> A1 (Noida); Boss -> O (Kolkata), X (Noida).
 */
import { companies, connectDb, getDb, overtimeRequests, overtimeTemplates, shiftTemplates, users } from '../config/db';
import { DEFAULT_ORG_SHIFT_POLICY } from '../models/shift.model';
import type { User } from '../models/user.model';
import { runAsRequestUser } from '../services/request-user';
import { adminDecideOvertime, createOvertimeRequest, decideOvertime, getManagerOvertimeInbox, listAllOvertimeForAdmin } from '../services/overtime.service';
import {
  assignOvertimeTemplate, createOvertimeTemplate, deleteOvertimeTemplate, listOvertimeTemplatePeople, listOvertimeTemplates,
  makeDefaultOvertimeTemplate, movePendingOvertime, overtimeApproverFor, overtimeTemplateFor, planOvertimeSeed, updateOvertimeTemplate, withOvertimeRules,
} from '../services/overtimeTemplate.service';
import { approversFor, pendingFor } from '../services/request-notifications.service';
import { shiftPolicyFor } from '../services/shift.service';

let passed = 0;
let failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`); }
}
const ORG = 'otco';
const person = (userId: string, extra: Partial<User> = {}): User => ({
  userId, name: userId, email: `${userId.toLowerCase()}@x.test`, org: ORG, lifecycleStatus: 'active',
  role: 'employee', joiningDate: new Date('2025-01-01T00:00:00Z'), ...extra,
} as User);
const as = <T>(userId: string, teamScope: boolean, fn: () => Promise<T>) => runAsRequestUser({ userId, org: ORG, ...(teamScope ? { teamScope: true } : {}) }, fn);
const hr = <T>(fn: () => Promise<T>) => as('HR', false, fn);
async function statusOf(fn: () => Promise<unknown>): Promise<number | undefined | 'ok'> {
  try { await fn(); return 'ok'; } catch (e) { return (e as { statusCode?: number }).statusCode; }
}
/** A half-day claim `daysAgo` days back, 18:00–22:30 IST. */
const claim = (userId: string, daysAgo: number) => {
  const day = new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
  return createOvertimeRequest(userId, {
    workDate: day, startTime: `${day}T12:30:00.000Z`, endTime: `${day}T17:00:00.000Z`, duration: 'half_day', compensation: { kind: 'pay' }, note: 'release',
  });
};
const stored = async (id: string) => (await overtimeRequests().find({}).toArray()).find((r) => String(r._id) === id)!;
const user = async (userId: string) => (await users().findOne({ userId }))!;
type Row = { id: string; userId: string; canDecide?: boolean; approverName?: string };
const dashboard = (userId: string, teamScope: boolean) => as(userId, teamScope, () => listAllOvertimeForAdmin(userId)) as Promise<Row[]>;
const mine = (rows: Row[], id: string) => rows.find((row) => row.id === id);

(async () => {
  await connectDb();
  const db = getDb();
  if (!/scratch/.test(db.databaseName)) throw new Error(`refusing to run against ${db.databaseName}`);
  await db.dropDatabase();
  await connectDb();
  await companies().insertOne({ id: ORG, name: 'OT Co', features: { managerDashboard: true } } as never);
  await users().insertMany([
    person('HR', { dashboardAccess: true, dashboardAdmin: true }),
    person('Boss', { location: 'Gurgaon' }),
    person('M', { managerUserId: 'Boss', location: 'Gurgaon' }),
    person('R1', { managerUserId: 'M', location: 'Kolkata' }), person('R2', { managerUserId: 'M', location: 'Noida' }),
    person('A', { managerUserId: 'Boss', location: 'Kolkata' }), person('A1', { managerUserId: 'A', location: 'Noida' }),
    person('O', { managerUserId: 'Boss', location: 'kolkata ' }), person('X', { managerUserId: 'Boss', location: 'Noida' }),
  ]);
  // R2's shift says no overtime; everyone else follows the company's policy (on, 7 days back).
  const now = new Date();
  await shiftTemplates().insertOne({
    org: ORG, name: 'Desk', active: true, isDefault: false, policy: { ...DEFAULT_ORG_SHIFT_POLICY }, overtimeEligible: false,
    assignedUserIds: ['R2'], createdAt: now, updatedAt: now,
  } as never);

  console.log('The seed plan (pure)');
  const plan = planOvertimeSeed(
    [{ userId: 'a', rules: { eligible: true, backdateDays: 7 } }, { userId: 'b', rules: { eligible: true, backdateDays: 7 } }, { userId: 'c', rules: { eligible: false, backdateDays: 7 } }, { userId: 'd', rules: { eligible: true, backdateDays: 30 } }],
    { eligible: true, backdateDays: 7 },
  );
  ok('the Default carries what most people have', plan.templates[0].isDefault && plan.templates[0].eligible && plan.templates[0].backdateDays === 7, plan.templates[0]);
  ok('one template per other set of rules, with its people', plan.templates.length === 3 && plan.moves.length === 2 && plan.moves.every((m) => m.userIds.length === 1), plan);
  ok('a company with nobody gets a Default from its own policy', planOvertimeSeed([], { eligible: false, backdateDays: 3 }).templates[0].backdateDays === 3);

  console.log('First read: made from the shift templates');
  const first = await hr(() => listOvertimeTemplates('HR'));
  const def = first.find((t) => t.isDefault)!;
  const none = first.find((t) => !t.isDefault)!;
  ok('a Default (on, 7 days back, manager) for 8 people', first.length === 2 && def.eligible && def.backdateDays === 7 && def.approver.kind === 'manager' && def.people === 8, first);
  ok('"No overtime" for R2, whose shift said so', none?.eligible === false && none.people === 1 && (await user('R2')).overtimeTemplateCode === none.code, none);
  ok('R2 still cannot claim', (await statusOf(() => claim('R2', 3))) === 403);
  ok('the app is told R2 may not claim, R1 may (7 days back)', withOvertimeRules(await shiftPolicyFor('R2'), await overtimeTemplateFor(await user('R2'))).overtimeEligible === false
    && withOvertimeRules(await shiftPolicyFor('R1'), await overtimeTemplateFor(await user('R1'))).overtimeBackdateDays === 7);
  ok('reading again makes nothing new', (await hr(() => listOvertimeTemplates('HR'))).length === 2);

  console.log('Manager (the Default): as before');
  const before = await claim('R1', 5);
  const beforeRow = await stored(before.id);
  ok('R1\'s request is with M, by no special rule', beforeRow.managerUserId === 'M' && beforeRow.approverRule === undefined, beforeRow);

  console.log('Templates: create, edit, people');
  ok('a name is needed', (await statusOf(() => hr(() => createOvertimeTemplate('HR', { name: ' ' })))) === 400);
  ok('"Other" needs someone from the company', (await statusOf(() => hr(() => createOvertimeTemplate('HR', { name: 'K', approver: { kind: 'person', userId: 'nobody' } })))) === 400);
  const kolkata = await hr(() => createOvertimeTemplate('HR', { name: 'Kolkata', eligible: true, backdateDays: 7, approver: { kind: 'person', userId: 'A' } }));
  ok('Kolkata is made with A as the approver', kolkata.approver.kind === 'person' && kolkata.approver.name === 'A' && kolkata.people === 0, kolkata);
  ok('no two templates with one name', (await statusOf(() => hr(() => createOvertimeTemplate('HR', { name: 'kolkata' })))) === 409);
  const people = await hr(() => listOvertimeTemplatePeople('HR'));
  ok('the people picker lists everyone with their location and template', people.length === 9 && people.find((p) => p.userId === 'R2')?.templateCode === none.code && people.find((p) => p.userId === 'R1')?.location === 'Kolkata', people.length);
  const moved = await hr(() => assignOvertimeTemplate('HR', kolkata.code, ['R1', 'A', 'O']));
  ok('R1, A and O move onto it', moved.moved === 3 && moved.templates.find((t) => t.code === kolkata.code)?.people === 3, moved.moved);
  ok('moving them again moves nobody', (await hr(() => assignOvertimeTemplate('HR', kolkata.code, ['R1', 'A', 'O']))).moved === 0);
  ok('it cannot be deleted with people on it', (await statusOf(() => hr(() => deleteOvertimeTemplate('HR', kolkata.code)))) === 409);
  ok('the Default cannot be deleted', (await statusOf(() => hr(() => deleteOvertimeTemplate('HR', def.code)))) === 409);
  ok('a manager on the dashboard gets only their team in the picker', (await as('M', true, () => listOvertimeTemplatePeople('M'))).map((p) => p.userId).sort().join() === 'M,R1,R2');

  console.log('Other (a named person): Kolkata -> A');
  const r1 = await claim('R1', 4);
  const r1Row = await stored(r1.id);
  ok('R1 goes to A, marked as the template\'s approver', r1Row.managerUserId === 'A' && r1Row.approverRule === 'person', r1Row);
  const o = await claim('O', 4);
  ok('O goes to A too', (await stored(o.id)).managerUserId === 'A');
  const own = await claim('A', 4);
  const ownRow = await stored(own.id);
  ok('A\'s own overtime goes to A\'s manager', ownRow.managerUserId === 'Boss' && ownRow.approverRule === undefined, ownRow);
  const x = await claim('X', 4);
  ok('X (on the Default) stays with Boss', (await stored(x.id)).managerUserId === 'Boss');

  console.log('App inbox and decision');
  const inboxA = (await getManagerOvertimeInbox('A')).map((v) => v.id);
  ok('A\'s app inbox has R1\'s and O\'s', inboxA.includes(r1.id) && inboxA.includes(o.id) && !inboxA.includes(x.id), inboxA);
  const inboxM = (await getManagerOvertimeInbox('M')).map((v) => v.id);
  ok('M\'s app inbox has the earlier one, not R1\'s new one', inboxM.includes(before.id) && !inboxM.includes(r1.id), inboxM);
  ok('M cannot decide R1\'s in the app', (await statusOf(() => decideOvertime('M', r1.id, { decision: 'approved' }))) === 403);

  console.log('Who is told, and who is reminded');
  ok('R1\'s request notifies A', (await approversFor(await user('R1'), 'overtime')).map((u) => u.userId).join() === 'A');
  ok('X\'s request notifies Boss', (await approversFor(await user('X'), 'overtime')).map((u) => u.userId).join() === 'Boss');
  ok('A has 2 overtime requests waiting', (await pendingFor(await user('A'), new Date())).overtime === 2);
  ok('M has 1 waiting (the earlier one), not R1\'s new one', (await pendingFor(await user('M'), new Date())).overtime === 1);
  ok('HR has none waiting on them', (await pendingFor(await user('HR'), new Date())).overtime === 0);

  console.log('Dashboard');
  const dashA = await dashboard('A', true);
  ok('A sees R1\'s and O\'s (outside A\'s team), and may decide them', mine(dashA, r1.id)?.canDecide === true && mine(dashA, o.id)?.canDecide === true, dashA);
  ok('A does not see R1\'s earlier request (M\'s) or X\'s', !mine(dashA, before.id) && !mine(dashA, x.id), dashA.map((r) => r.userId));
  ok('A sees their own request, as before', Boolean(mine(dashA, own.id)));
  const dashM = await dashboard('M', true);
  ok('M sees R1\'s new request, named as A\'s, and may not decide it', mine(dashM, r1.id)?.canDecide === false && mine(dashM, r1.id)?.approverName === 'A', mine(dashM, r1.id));
  ok('M may decide R1\'s earlier one', mine(dashM, before.id)?.canDecide === true);
  ok('M does not see O\'s', !mine(dashM, o.id));
  const dashHR = await dashboard('HR', false);
  ok('HR sees all five and may decide each', dashHR.length === 5 && dashHR.every((row) => row.canDecide === true), dashHR.map((r) => [r.userId, r.canDecide]));
  ok('M cannot decide R1\'s from the dashboard', (await statusOf(() => as('M', true, () => adminDecideOvertime('M', r1.id, { decision: 'approved' })))) === 403);
  ok('M cannot decide O\'s from the dashboard', (await statusOf(() => as('M', true, () => adminDecideOvertime('M', o.id, { decision: 'approved' })))) === 403);
  ok('A cannot decide X\'s from the dashboard', (await statusOf(() => as('A', true, () => adminDecideOvertime('A', x.id, { decision: 'approved' })))) === 403);

  console.log('Decisions');
  const approved = await decideOvertime('A', r1.id, { decision: 'approved', compensation: { kind: 'pay' } });
  ok('A approves R1\'s in the app, as overtime pay', approved.status === 'approved' && approved.compensation?.kind === 'pay', approved);
  const fromDash = await as('A', true, () => adminDecideOvertime('A', o.id, { decision: 'declined', managerNote: 'not planned' }));
  ok('A declines O\'s from the dashboard', fromDash.status === 'declined');
  ok('M still decides R1\'s earlier one from the dashboard', (await as('M', true, () => adminDecideOvertime('M', before.id, { decision: 'approved' }))).status === 'approved');

  console.log('HR alone');
  const hrOnly = await hr(() => createOvertimeTemplate('HR', { name: 'HR decides', backdateDays: 3, approver: { kind: 'hr' } }));
  await hr(() => assignOvertimeTemplate('HR', hrOnly.code, ['A1']));
  ok('a claim further back than the template allows is refused', (await statusOf(() => claim('A1', 5))) === 400);
  const a1 = await claim('A1', 2);
  const a1Row = await stored(a1.id);
  ok('A1\'s request is with nobody, marked for HR', a1Row.managerUserId == null && a1Row.approverRule === 'hr', a1Row);
  ok('it is not in A\'s (their manager\'s) app inbox', !(await getManagerOvertimeInbox('A')).some((v) => v.id === a1.id));
  ok('HR is told', (await approversFor(await user('A1'), 'overtime')).map((u) => u.userId).join() === 'HR');
  ok('HR has it waiting', (await pendingFor(await user('HR'), new Date())).overtime === 1);
  const dashA2 = await dashboard('A', true);
  ok('A sees it (their team) as HR\'s and may not decide it', mine(dashA2, a1.id)?.canDecide === false && mine(dashA2, a1.id)?.approverName === 'HR', mine(dashA2, a1.id));
  ok('A cannot decide it from the dashboard', (await statusOf(() => as('A', true, () => adminDecideOvertime('A', a1.id, { decision: 'approved' })))) === 403);
  ok('HR decides it', (await hr(() => adminDecideOvertime('HR', a1.id, { decision: 'approved' }))).status === 'approved');

  console.log('Requests already waiting follow a changed template');
  const x2 = await claim('X', 3);
  await hr(() => assignOvertimeTemplate('HR', kolkata.code, ['X']));
  const dry = await movePendingOvertime(ORG, { apply: false });
  ok('a dry run names X\'s two requests and writes nothing', dry.moved.length === 2 && dry.moved.every((m) => m.from === 'Boss' && m.to === 'A') && (await stored(x2.id)).managerUserId === 'Boss', dry);
  await movePendingOvertime(ORG, { apply: true });
  const x2Row = await stored(x2.id);
  ok('they move to A, and remember Boss had them', x2Row.managerUserId === 'A' && x2Row.approverRule === 'person' && x2Row.approverMovedFrom === 'Boss', x2Row);
  ok('moving again moves nothing', (await movePendingOvertime(ORG, { apply: true })).moved.length === 0);

  console.log('Locations a template takes by default');
  const auto = await hr(() => updateOvertimeTemplate('HR', kolkata.code, { name: 'Kolkata', eligible: true, backdateDays: 7, approver: { kind: 'person', userId: 'A' }, locations: ['Kolkata', ' kolkata '] }));
  ok('Kolkata takes the Kolkata office by default (one spelling kept)', auto.locations.join() === 'Kolkata', auto.locations);
  await users().insertMany([person('N', { managerUserId: 'M', location: ' kolkata' }), person('P', { managerUserId: 'M', location: 'Pune' })]);
  ok('a new joiner at Kolkata is on it with nothing assigned', (await overtimeTemplateFor(await user('N'))).code === kolkata.code && (await user('N')).overtimeTemplateCode === undefined);
  const n = await claim('N', 2);
  ok('and their overtime goes to A', (await stored(n.id)).managerUserId === 'A' && (await stored(n.id)).approverRule === 'person');
  ok('a new joiner at another office is on the Default', (await overtimeTemplateFor(await user('P'))).code === def.code);
  ok('the list counts them', (await hr(() => listOvertimeTemplates('HR'))).find((t) => t.code === kolkata.code)?.people === 5);
  ok('the picker shows N on Kolkata', (await hr(() => listOvertimeTemplatePeople('HR'))).find((p) => p.userId === 'N')?.templateCode === kolkata.code);
  await hr(() => assignOvertimeTemplate('HR', none.code, ['N']));
  ok('someone there given another template keeps it', (await overtimeTemplateFor(await user('N'))).code === none.code);
  await hr(() => assignOvertimeTemplate('HR', def.code, ['N']));
  ok('given the Default, they stay on the Default though their office has a template', (await overtimeTemplateFor(await user('N'))).code === def.code && (await user('N')).overtimeTemplateCode === def.code);
  ok('moving them to their office\'s template leaves nothing written on them', (await hr(() => assignOvertimeTemplate('HR', kolkata.code, ['N']))).moved === 1 && (await user('N')).overtimeTemplateCode === undefined);
  ok('a location is on one template only', (await statusOf(() => hr(() => createOvertimeTemplate('HR', { name: 'Kolkata 2', locations: ['KOLKATA'] })))) === 409);
  await hr(() => updateOvertimeTemplate('HR', kolkata.code, { name: 'Kolkata', eligible: true, backdateDays: 7, approver: { kind: 'person', userId: 'A' } }));
  ok('a save that sends no locations keeps them', (await hr(() => listOvertimeTemplates('HR'))).find((t) => t.code === kolkata.code)?.locations.join() === 'Kolkata');
  await hr(() => updateOvertimeTemplate('HR', none.code, { name: none.name, eligible: false, backdateDays: 7, approver: { kind: 'manager' }, locations: ['Pune'] }));
  ok('P (Pune) cannot claim once "No overtime" takes Pune', (await statusOf(() => claim('P', 2))) === 403);
  await hr(() => updateOvertimeTemplate('HR', none.code, { name: none.name, eligible: false, backdateDays: 7, approver: { kind: 'manager' }, locations: [] }));
  ok('and can again once it no longer does', (await overtimeTemplateFor(await user('P'))).code === def.code);

  console.log('Edit, default, delete');
  const edited = await hr(() => updateOvertimeTemplate('HR', kolkata.code, { name: 'Kolkata', eligible: true, backdateDays: 10, approver: { kind: 'manager' } }));
  ok('Kolkata now says the manager, 10 days back', edited.approver.kind === 'manager' && edited.backdateDays === 10);
  ok('R1\'s next request goes to M again', (await overtimeApproverFor(await user('R1'))).approverUserId === 'M');
  await hr(() => updateOvertimeTemplate('HR', kolkata.code, { name: 'Kolkata', eligible: true, backdateDays: 10, approver: { kind: 'person', userId: 'A' } }));
  await hr(() => assignOvertimeTemplate('HR', def.code, ['A1']));
  ok('back on the Default is no template of one\'s own', (await user('A1')).overtimeTemplateCode === undefined);
  ok('an empty template is deleted', (await hr(() => deleteOvertimeTemplate('HR', hrOnly.code))).deleted === true);
  const afterDefault = await hr(() => makeDefaultOvertimeTemplate('HR', kolkata.code));
  ok('Kolkata as the Default takes everyone without their own', afterDefault.find((t) => t.code === kolkata.code)?.isDefault === true && afterDefault.find((t) => t.code === kolkata.code)?.people === 10, afterDefault.map((t) => [t.code, t.isDefault, t.people]));
  await hr(() => makeDefaultOvertimeTemplate('HR', def.code));

  console.log('Comp-off, overtime pay or both');
  await users().insertOne(person('Q', { managerUserId: 'Boss', location: 'Delhi' }));
  const dayBack = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
  const claimAs = (userId: string, n: number, compensation?: unknown) => createOvertimeRequest(userId, {
    workDate: dayBack(n), startTime: `${dayBack(n)}T12:30:00.000Z`, endTime: `${dayBack(n)}T17:00:00.000Z`, duration: 'half_day',
    ...(compensation ? { compensation } : {}), note: 'stock count',
  });
  ok('a template from before the choice reads as both', (await hr(() => listOvertimeTemplates('HR'))).find((t) => t.code === def.code)?.compensation === 'both');
  ok('an unknown choice is refused', (await statusOf(() => hr(() => createOvertimeTemplate('HR', { name: 'Bad', compensation: 'cash' })))) === 400);
  const paid = await hr(() => createOvertimeTemplate('HR', { name: 'Paid only', compensation: 'pay' }));
  ok('saved as OT pay only', paid.compensation === 'pay');
  await hr(() => assignOvertimeTemplate('HR', paid.code, ['Q']));
  ok('the app is told OT pay only', withOvertimeRules(await shiftPolicyFor('Q'), await overtimeTemplateFor(await user('Q'))).overtimeCompensation === 'pay');
  ok('comp-off is refused on the form', (await statusOf(() => claimAs('Q', 1, { kind: 'comp_off', days: 0.5 }))) === 409);
  const q1 = await claimAs('Q', 1);
  ok('nothing chosen is stored as overtime pay', (await stored(q1.id)).compensation?.kind === 'pay' && q1.compOffAvailable === false && q1.payAvailable === true, q1);
  ok('the approver cannot make it comp-off', (await statusOf(() => decideOvertime('Boss', q1.id, { decision: 'approved', compensation: { kind: 'comp_off', days: 0.5 } }))) === 409);
  const kept = await hr(() => updateOvertimeTemplate('HR', paid.code, { name: 'Paid only', eligible: true, backdateDays: 7, approver: { kind: 'manager' } }));
  ok('a save that sends no choice keeps it', kept.compensation === 'pay');
  await hr(() => updateOvertimeTemplate('HR', paid.code, { name: 'Comp-off only', eligible: true, backdateDays: 7, approver: { kind: 'manager' }, compensation: 'comp_off' }));
  ok('comp-off only: OT pay is refused on the form', (await statusOf(() => claimAs('Q', 2, { kind: 'pay' }))) === 409);
  ok('and the approver cannot pay it', (await statusOf(() => decideOvertime('Boss', q1.id, { decision: 'approved', compensation: { kind: 'pay' } }))) === 409);
  const q2 = await claimAs('Q', 2, { kind: 'comp_off', days: 0.5 });
  ok('comp-off goes through', q2.compensation?.kind === 'comp_off' && q2.payAvailable === false && q2.compOffAvailable === true, q2);
  ok('the app inbox says pay cannot be chosen', (await getManagerOvertimeInbox('Boss')).find((r) => r.id === q2.id)?.payAvailable === false);
  ok('as does the dashboard', ((await dashboard('HR', false)) as (Row & { payAvailable?: boolean })[]).find((r) => r.id === q2.id)?.payAvailable === false);
  ok('approving as comp-off works', (await decideOvertime('Boss', q2.id, { decision: 'approved', compensation: { kind: 'comp_off', days: 0.5 } })).status === 'approved');
  await hr(() => assignOvertimeTemplate('HR', def.code, ['Q']));
  await hr(() => deleteOvertimeTemplate('HR', paid.code));

  console.log('The approver has left');
  await users().updateOne({ userId: 'A' }, { $set: { lifecycleStatus: 'offboarded' } });
  const after = await overtimeApproverFor(await user('R1'));
  ok('R1\'s overtime falls back to M', after.approverUserId === 'M' && after.rule === undefined, after);
  ok('one Default, always', (await overtimeTemplates().countDocuments({ org: ORG, isDefault: true })) === 1);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
