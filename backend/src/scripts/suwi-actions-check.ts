/**
 * Quick check of Suwi's Phase 4 actions (the tools that do what the HR dashboard does), against the `sowaka`
 * org only (the dummy company) on the configured database. It PREPARES each new card (never confirms one on
 * real data) and checks that:
 *  - bad inputs are refused with a plain reason, and nothing-to-do cases say so;
 *  - a manager (team scope) is offered only the team tools, and those tools never show or act on anyone
 *    outside their subtree (nor their own requests);
 *  - HR without a tool's dashboard tab is not offered the tool.
 * The one card it confirms is on a row it made itself (a claim type it adds, then deletes and puts back with
 * Undo), and everything it made is removed at the end: the claim type, the prepared cards and their audit rows.
 *
 *   cd backend && NOTIFY_ORGS=nobody EMAIL_ORGS=nobody npx tsx src/scripts/suwi-actions-check.ts
 */
import { ObjectId } from 'mongodb';
import { closeDb, connectDb, journeys, reimbursementTypes, shiftTemplates, users } from '../config/db';
import type { User } from '../models/user.model';
import { tabsForRequest } from '../models/dashboard-tabs';
import { MANAGER_TABS, subtreeOf } from '../services/manager-scope';
import { runAsRequestUser } from '../services/request-user';
import { createReimbursementType, deleteReimbursementType } from '../services/reimbursement-type.service';
import { confirmProposal, undoProposal } from '../suwi/proposals';
import { auditCol, proposalsCol } from '../suwi/store';
import '../suwi/registry';
import { contextFor, SUWI_AREAS, toolAllowed, toolByName, toolsFor, type SuwiArea, type SuwiContext, type SuwiLevel } from '../suwi/tools';

const ORG = 'sowaka';
/** The tools this phase added (or widened), by name. */
const NEW_TOOLS = [
  'request_history', 'claims_history', 'leave_balances_list', 'prepare_clear_day_mark', 'prepare_delete_claim_type', 'prepare_remove_manager',
  'prepare_default_shift', 'prepare_unassign_shift', 'prepare_delete_shift_template', 'prepare_withdraw_exit', 'prepare_exit_interview',
  'face_check_status', 'prepare_reset_face', 'prepare_delete_kpi_template', 'prepare_remove_department_or_designation', 'app_policies',
  'prepare_policy_change', 'account_limit', 'prepare_offer_status', 'prepare_journey_task', 'app_usage', 'prepare_usage_reminder',
];
const TEAM = ['attendance_summary', 'dashboard_help', 'person_details', 'prepare_save_review_draft', 'review_draft', 'search_people',
  'pending_requests', 'request_history', 'prepare_decide_leave', 'prepare_decide_correction', 'prepare_decide_checkins', 'prepare_cancel_leave',
  'leave_balance', 'leave_balances_list', 'person_attendance', 'punch_attempts'];

let passed = 0;
let failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail).slice(0, 400)}`}`); }
}
const made: string[] = [];
type Out = { data: Record<string, unknown>; proposalId?: string };
async function run(ctx: SuwiContext, name: string, input: Record<string, unknown>): Promise<Out> {
  const out = await toolByName(name)!.run(ctx, input) as Out;
  if (out.proposalId) made.push(out.proposalId);
  return out;
}
const refused = async (fn: () => Promise<unknown>) => { try { await fn(); return ''; } catch (e) { return (e as Error).message || 'refused'; } };

(async () => {
  await connectDb();
  const ACT = Object.fromEntries(SUWI_AREAS.map((a) => [a.key, 'act'])) as Record<SuwiArea, SuwiLevel>;
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const active = { org: ORG, lifecycleStatus: { $nin: ['offboarded', 'terminated'] }, hiddenFromDirectory: { $ne: true } };
  const people = await users().find(active as never, { projection: { _id: 0, profilePhotoUrl: 0, faceId: 0 } }).toArray() as User[];
  if (!people.length || people.some((p) => p.org !== ORG)) throw new Error('No sowaka people found');
  const hr = people.find((p) => p.dashboardAdmin === true);
  if (!hr) throw new Error('No dashboard admin in sowaka');
  const reports = new Map<string, number>();
  for (const p of people) if (p.managerUserId) reports.set(p.managerUserId, (reports.get(p.managerUserId) ?? 0) + 1);
  // A manager with a team, not HR's own line, so someone in the company is outside their subtree.
  const managerIds = [...reports.keys()].filter((id) => id !== hr.userId && people.some((p) => p.userId === id));
  let mgr: User | undefined; let team = new Set<string>();
  for (const id of managerIds) {
    const t = await subtreeOf(ORG, id);
    if (t.size > 1 && t.size < people.length - 1) { mgr = people.find((p) => p.userId === id); team = t; break; }
  }
  if (!mgr) throw new Error('No manager with a team in sowaka');
  const outsider = people.find((p) => !team.has(p.userId) && p.userId !== hr.userId)!;
  const member = people.find((p) => team.has(p.userId) && p.userId !== mgr!.userId)!;
  console.log(`sowaka: HR ${hr.name}; manager ${mgr.name} (team of ${team.size}); outsider ${outsider.name}; member ${member.name}`);

  const hrCtx = contextFor(hr, ACT, today);
  const mgrUser = { ...mgr, dashboardAccess: true, dashboardAdmin: false, dashboardTabs: [...MANAGER_TABS], dashboardScope: 'team' } as unknown as User;
  const mgrCtx = contextFor(mgrUser, ACT, today);
  const asMgr = <T>(fn: () => Promise<T>) => runAsRequestUser({ userId: mgr!.userId, org: ORG, teamScope: true }, fn);

  try {
    console.log('\nEvery new tool is registered');
    for (const n of NEW_TOOLS) ok(n, Boolean(toolByName(n)));

    console.log('\nHR without the tab is not offered the tool');
    const noTabs = contextFor({ ...hr, dashboardAdmin: false, dashboardTabs: [] } as User, ACT, today);
    for (const n of NEW_TOOLS) {
      const t = toolByName(n)!;
      const needed = tabsForRequest(t.api.method, t.api.path);
      if (needed === null) { ok(`${n}: no tab rule on ${t.api.path} (its own check applies)`, true); continue; }
      ok(`${n}: refused without ${needed.join(' / ')}`, !toolAllowed(noTabs, t));
      const withTab = contextFor({ ...hr, dashboardAdmin: false, dashboardTabs: [needed[0]] } as User, ACT, today);
      ok(`${n}: offered with ${needed[0]}${t.payroll ? ' (and payroll)' : ''}`, toolAllowed({ ...withTab, payroll: true }, t));
    }
    const answerOnly = contextFor(hr, Object.fromEntries(SUWI_AREAS.map((a) => [a.key, 'answer'])) as Record<SuwiArea, SuwiLevel>, today);
    ok('a prepare_ tool is not offered where the area is set to answer only', !toolAllowed(answerOnly, toolByName('prepare_default_shift')!));

    console.log('\nA manager gets the team tools only');
    const names = toolsFor(mgrCtx).map((t) => t.name);
    ok('only team tools', names.every((n) => TEAM.includes(n)), names.filter((n) => !TEAM.includes(n)));
    ok('the request tools are there', ['pending_requests', 'request_history', 'prepare_decide_leave', 'leave_balances_list'].every((n) => names.includes(n)), names);
    ok('no overtime decisions (they move pay)', !names.includes('prepare_decide_overtime'));
    ok('none of the HR-only new tools', NEW_TOOLS.filter((n) => !TEAM.includes(n)).every((n) => !names.includes(n)));

    console.log('\nA manager sees and acts on their team only');
    // What HR sees for the same team: the manager's lists must match it exactly (not merely be empty).
    const hrPend = ((await run(hrCtx, 'pending_requests', { limit: 200 })).data.rows as { id: string; userId: string; type: string }[] ?? [])
      .filter((r) => team.has(r.userId) && r.userId !== mgr!.userId && r.type !== 'overtime' && r.type !== 'claim');
    const hrHist = ((await run(hrCtx, 'request_history', { from: `${today.slice(0, 4)}-01-01`, to: today, limit: 200 })).data.rows as { id: string; userId: string }[] ?? [])
      .filter((r) => team.has(r.userId) && r.userId !== mgr!.userId);
    await asMgr(async () => {
      const pend = await run(mgrCtx, 'pending_requests', { limit: 200 });
      const rows = (pend.data.rows as { userId: string }[]) ?? [];
      ok(`pending requests: ${rows.length} rows, all in the team, none their own`, rows.every((r) => team.has(r.userId) && r.userId !== mgr!.userId), rows.filter((r) => !team.has(r.userId)).slice(0, 3));
      const hist = await run(mgrCtx, 'request_history', { from: `${today.slice(0, 4)}-01-01`, to: today, limit: 200 });
      const hrows = (hist.data.rows as { userId: string }[]) ?? [];
      ok(`request history: ${hrows.length} rows, all in the team`, hrows.every((r) => team.has(r.userId) && r.userId !== mgr!.userId));
      const mine = new Set(rows.filter((r) => (r as { type?: string }).type !== 'overtime').map((r) => (r as { id?: string }).id));
      ok(`pending requests: the same ${hrPend.length} of the team's that HR sees (leave, corrections, check-ins)`, hrPend.every((r) => mine.has(r.id)), hrPend.filter((r) => !mine.has(r.id)).slice(0, 3));
      const mineH = new Set(hrows.map((r) => (r as { id?: string }).id));
      ok(`request history: the same ${hrHist.length} of the team's that HR sees`, hrHist.every((r) => mineH.has(r.id)), hrHist.filter((r) => !mineH.has(r.id)).slice(0, 3));
      const bal = await run(mgrCtx, 'leave_balances_list', { limit: 300 });
      const brows = (bal.data.rows as { userId: string }[]) ?? [];
      ok(`leave balances: ${brows.length} rows, all in the team`, brows.length > 0 && brows.every((r) => team.has(r.userId)));
      ok("one outsider's balance is not found", Boolean(await refused(() => run(mgrCtx, 'leave_balance', { userId: outsider.userId }))));
      ok("one outsider's balance by name is not found", Boolean(await refused(() => run(mgrCtx, 'leave_balance', { name: outsider.name }))) || (await run(mgrCtx, 'leave_balance', { name: outsider.name })).data.ambiguous === true);
      ok("a team member's balance is found", (await run(mgrCtx, 'leave_balance', { userId: member.userId })).data.userId === member.userId);
      ok("an outsider's calendar is refused", /not in your team/.test(await refused(() => run(mgrCtx, 'person_attendance', { userId: outsider.userId }))));
      ok("an outsider's punches are refused", Boolean(await refused(() => run(mgrCtx, 'punch_attempts', { person: outsider.userId }))));
      const dec = await run(mgrCtx, 'prepare_decide_leave', { decision: 'approved', names: [outsider.name] });
      ok("deciding an outsider's leave finds nothing", dec.data.prepared === false, dec.data);
      const can = await run(mgrCtx, 'prepare_cancel_leave', { action: 'cancel', names: [outsider.name], from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` });
      ok("cancelling an outsider's leave finds nothing", can.data.prepared === false, can.data);
    });

    console.log('\nRead tools answer for HR');
    for (const [n, input] of [['request_history', { status: 'declined' }], ['claims_history', {}], ['leave_balances_list', { usedUp: true }], ['face_check_status', {}], ['app_policies', {}], ['account_limit', {}], ['app_usage', { show: 'never_signed_in' }]] as const) {
      const msg = await refused(() => run(hrCtx, n, input));
      ok(`${n} answers`, !msg, msg);
    }
    ok('request_history refuses a bad status', Boolean(await refused(() => run(hrCtx, 'request_history', { status: 'maybe' }))));
    ok('request_history refuses from after to', Boolean(await refused(() => run(hrCtx, 'request_history', { from: '2026-12-01', to: '2026-11-01' }))));
    ok('leave_balances_list refuses an unknown type', Boolean(await refused(() => run(hrCtx, 'leave_balances_list', { type: 'moon leave' }))));

    console.log('\nCards validate their inputs');
    ok('clear day mark: bad date', Boolean(await refused(() => run(hrCtx, 'prepare_clear_day_mark', { userId: member.userId, date: '4 Nov' }))));
    ok('clear day mark: own day', Boolean(await refused(() => run(hrCtx, 'prepare_clear_day_mark', { userId: hr.userId, date: today }))));
    const noMark = await run(hrCtx, 'prepare_clear_day_mark', { userId: member.userId, date: '2026-01-01' });
    ok('clear day mark: a day with no HR mark says so', noMark.data.nothingToDo === true || noMark.data.prepared === true, noMark.data);

    ok('delete claim type: unknown type', Boolean(await refused(() => run(hrCtx, 'prepare_delete_claim_type', { type: 'Moon travel' }))));
    ok('remove manager: nobody by that name', Boolean(await refused(() => run(hrCtx, 'prepare_remove_manager', { person: 'Zz Nobody Qq' }))));
    const rm = await run(hrCtx, 'prepare_remove_manager', { person: member.userId });
    ok('remove manager: prepares a card for someone with a manager', rm.data.prepared === true && Boolean(rm.proposalId), rm.data);

    const templates = await shiftTemplates().find({ org: ORG, deletedAt: { $exists: false } } as never).toArray();
    ok('default shift: unknown template', Boolean(await refused(() => run(hrCtx, 'prepare_default_shift', { template: 'Moon shift' }))));
    const def = templates.find((t) => t.isDefault && t.active);
    if (def) ok('default shift: the Default already is', (await run(hrCtx, 'prepare_default_shift', { template: def.name })).data.nothingToDo === true);
    const other = templates.find((t) => !t.isDefault && t.active);
    if (other) {
      const d = await run(hrCtx, 'prepare_default_shift', { template: other.name });
      ok(`default shift: prepares making ${other.name} the Default`, d.data.prepared === true, d.data);
    }
    const busy = templates.find((t) => (t.assignedUserIds ?? []).length > 0 && !t.isDefault);
    if (busy) {
      ok('unassign: needs who', Boolean(await refused(() => run(hrCtx, 'prepare_unassign_shift', { template: busy.name }))));
      const un = await run(hrCtx, 'prepare_unassign_shift', { template: busy.name, all: true });
      ok(`unassign: prepares taking everyone off ${busy.name}`, un.data.prepared === true, un.data);
      const del = await run(hrCtx, 'prepare_delete_shift_template', { template: busy.name });
      ok('delete shift template: refused while people are on it', del.data.refused === true, del.data);
    }

    const nonAdmin = contextFor({ ...hr, dashboardAdmin: false, dashboardTabs: ['employees'] } as User, ACT, today);
    ok('withdraw exit: dashboard admins only', /dashboard admin/.test(await refused(() => run(nonAdmin, 'prepare_withdraw_exit', { person: member.userId }))));
    const wd = await refused(() => run(hrCtx, 'prepare_withdraw_exit', { person: member.userId }));
    ok('withdraw exit: no exit says so (or exits are off)', !wd || /not switched on/.test(wd), wd);
    ok('exit interview: a rating out of range', Boolean(await refused(() => run(hrCtx, 'prepare_exit_interview', { person: member.userId, workRating: 7 }))));

    const face = await run(hrCtx, 'prepare_reset_face', { person: member.userId });
    ok('reset face: prepares, or says they have none', face.data.prepared === true || face.data.nothingToDo === true, face.data);
    ok('delete KPI template: unknown template', Boolean(await refused(() => run(hrCtx, 'prepare_delete_kpi_template', { template: 'Moon template' }))));
    const kp = await run(hrCtx, 'prepare_kpi_parameters', { changes: [{ action: 'cancel_pending', title: 'Zz no such parameter' }] });
    ok('KPI cancel_pending: an unknown parameter is left out', kp.data.prepared === false, kp.data);
    const dr = await run(hrCtx, 'prepare_remove_department_or_designation', { kind: 'department', names: ['Zz Moon Dept'] });
    ok('remove department: a name not on the list says so', dr.data.nothingToDo === true, dr.data);
    ok('policy change: bad action', Boolean(await refused(() => run(hrCtx, 'prepare_policy_change', { action: 'burn', policy: 'Leave' }))));
    ok('policy change: unknown policy', Boolean(await refused(() => run(hrCtx, 'prepare_policy_change', { action: 'hide', policy: 'Zz Moon policy' }))));
    const offer = await refused(() => run(hrCtx, 'prepare_offer_status', { action: 'shred', joiner: 'x' }));
    const lifecycleOn = Boolean(await journeys().findOne({ org: ORG }, { projection: { _id: 1 } }));
    ok('offer status: bad action refused (or lifecycle off answers plainly)', Boolean(offer) || !lifecycleOn, offer);
    ok('journey task: unknown joiner refused (or lifecycle off answers plainly)', Boolean(await refused(() => run(hrCtx, 'prepare_journey_task', { action: 'done', joiner: 'Zz Nobody', task: 'x' }))) || !lifecycleOn);
    ok('usage reminder: needs who', Boolean(await refused(() => run(hrCtx, 'prepare_usage_reminder', {}))));

    console.log('\nConfirm and Undo on a row this check made (a claim type)');
    const name = `Suwi check ${Date.now().toString(36)}`;
    const t = await createReimbursementType(hr.userId, { name, maxLimit: 123, backdateDays: 9 });
    const card = await run({ ...hrCtx, payroll: true }, 'prepare_delete_claim_type', { type: name });
    ok('delete claim type: prepares for an unused type', card.data.prepared === true && Boolean(card.proposalId), card.data);
    if (card.proposalId) {
      await confirmProposal(hr.userId, ORG, card.proposalId);
      ok('confirm deletes it', !(await reimbursementTypes().findOne({ org: ORG, name })));
      await undoProposal(hr.userId, ORG, card.proposalId);
      const back = await reimbursementTypes().findOne({ org: ORG, name });
      ok('undo puts it back as it was', back?.maxLimit === 123 && back.backdateDays === 9, back);
    }
    void t;
  } finally {
    // The test claim type, through the page's own delete.
    for (const row of await reimbursementTypes().find({ org: ORG, name: { $regex: '^Suwi check ' } }).toArray()) await deleteReimbursementType(hr.userId, row._id.toHexString()).catch((e) => console.log(`  could not remove ${row.name}: ${(e as Error).message}`));
    // Everything this check made: its cards, their audit rows, and the test claim type (above).
    if (made.length) {
      await proposalsCol().deleteMany({ _id: { $in: made.map((id) => new ObjectId(id)) }, org: ORG });
      await auditCol().deleteMany({ org: ORG, 'action.proposalId': { $in: made } } as never);
    }
    console.log(`\n${passed} passed, ${failed} failed; removed ${made.length} prepared card${made.length === 1 ? '' : 's'}.`);
    await closeDb();
    process.exit(failed ? 1 : 0);
  }
})().catch(async (e) => { console.error(e); await closeDb().catch(() => undefined); process.exit(1); });
