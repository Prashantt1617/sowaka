/**
 * HR changes a decision already made (features.hrChangesDecisions), end to end on a scratch database: a decided
 * leave, attendance correction, out-of-location punch and overtime request each stay decided without the switch,
 * and with it HR (not a manager on a team-only dashboard, not on their own request, not without a note) turns
 * approved into declined and declined into approved. A correction's approval is taken back to the day as it was.
 *
 *   npm run hr-changes-decisions:check
 */
import { ObjectId } from 'mongodb';
import { attendanceRecords, attendanceRegularizations, companies, connectDb, getDb, leaves, overtimeRequests, users } from '../config/db';
import type { User } from '../models/user.model';
import { adminDecideRegularization } from '../services/attendance.service';
import { adminDecideLeave, applyForLeave, decideLeave, getMyLeaveBalance } from '../services/leave.service';
import { adminDecideOvertime } from '../services/overtime.service';
import { mayChangeDecisions } from '../services/decisionChange.service';
import { createShift, setDefaultShift } from '../services/shift.service';

let passed = 0;
let failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`); }
}
async function refused(run: () => Promise<unknown>): Promise<{ status: number; message: string }> {
  try { await run(); return { status: 0, message: '' }; }
  catch (error) { const e = error as { statusCode?: number; message?: string }; return { status: e.statusCode ?? -1, message: String(e.message ?? error) }; }
}

const ORG = 'changecheck';
const person = (userId: string, extra: Partial<User> = {}): User => ({
  userId, name: userId, email: `${userId}@x.test`, org: ORG, lifecycleStatus: 'active',
  role: 'employee', joiningDate: new Date('2025-01-01T00:00:00Z'), ...extra,
} as User);
const day = (offset: number) => { const d = new Date(Date.now() + offset * 86_400_000); while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
/** The nth working day before today (1 = the last one), each a different date. */
const past = (n: number) => { const d = new Date(); let left = n; while (left > 0) { d.setUTCDate(d.getUTCDate() - 1); if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) left -= 1; } return d.toISOString().slice(0, 10); };

(async () => {
  await connectDb();
  const db = getDb();
  if (!/scratch/.test(db.databaseName)) throw new Error(`refusing to run against ${db.databaseName}`);
  await db.dropDatabase();
  await connectDb();

  await companies().insertOne({ id: ORG, name: 'Change Co', features: { managerDashboard: true } } as never);
  await users().insertMany([
    person('hr', { dashboardAccess: true, dashboardAdmin: true, employeeId: 'H1' }),
    person('hr2', { dashboardAccess: true, dashboardAdmin: true, employeeId: 'H2', managerUserId: 'mgr' }),
    // A manager: on the dashboard only through the manager dashboard, for their own team.
    person('mgr', { employeeId: 'M1' }),
    person('emp', { managerUserId: 'mgr', employeeId: 'E1' }),
  ]);
  const shift = await createShift('hr', {
    name: 'General', punchFormat: 'In-app punch in',
    policy: { leave: { approver: 'Reporting manager', hrOverride: true, balanceTracked: true, types: [{ key: 'casual', name: 'Casual Leave', perMonth: 1, resetOn: 'calendar_year', carryForwardDays: 0, encashment: 'none', encashLimitDays: 0, advanceDays: 60, allowBackdated: true, backdatedDays: 120 }] } },
  });
  await setDefaultShift('hr', shift.id);
  const switchOn = (on: boolean) => companies().updateOne({ id: ORG }, on ? { $set: { 'features.hrChangesDecisions': true } } : { $unset: { 'features.hrChangesDecisions': '' } });
  const year = new Date(`${day(10)}T00:00:00Z`).getUTCFullYear();
  const used = async () => (await getMyLeaveBalance('emp', year)).types.find((t) => t.key === 'casual')?.used ?? -1;

  console.log('leave');
  const lv = await applyForLeave('emp', { type: 'casual', startDate: day(10), endDate: day(10), reason: 'Trip' });
  await decideLeave('mgr', lv.id, { decision: 'approved' });
  ok('approved by the manager: a day used', (await used()) === 1);
  ok('without the switch a decided leave stays decided (409)', (await refused(() => adminDecideLeave('hr', lv.id, { decision: 'declined', managerNote: 'Not needed' }))).status === 409);
  ok('…and nobody may change decisions', (await mayChangeDecisions('hr')) === false);
  await switchOn(true);
  ok('with the switch HR may; a manager on a team-only dashboard may not', (await mayChangeDecisions('hr')) === true && (await mayChangeDecisions('mgr')) === false);
  const noNote = await refused(() => adminDecideLeave('hr', lv.id, { decision: 'declined' }));
  ok('a change needs a note (400)', noNote.status === 400 && /note/.test(noNote.message), noNote);
  const same = await refused(() => adminDecideLeave('hr', lv.id, { decision: 'approved', managerNote: 'Again' }));
  ok('changing it to what it already is is refused (409)', same.status === 409 && /already approved/.test(same.message), same);
  const changed = await adminDecideLeave('hr', lv.id, { decision: 'declined', managerNote: 'Project week' });
  const lvRow = await leaves().findOne({ _id: new ObjectId(lv.id) });
  ok('approved → declined, decided by HR, with the note', changed.status === 'declined' && lvRow?.decidedByRole === 'admin' && lvRow.decidedByUserId === 'hr' && lvRow.managerNote === 'Project week', lvRow);
  ok('the earlier decision is kept on the record', lvRow?.decisionChanges?.length === 1 && lvRow.decisionChanges[0].from === 'approved' && lvRow.decisionChanges[0].to === 'declined' && lvRow.decisionChanges[0].previous.decidedByUserId === 'mgr' && lvRow.decisionChanges[0].note === 'Project week', lvRow?.decisionChanges);
  ok('the day goes back to the balance', (await used()) === 0);
  await adminDecideLeave('hr', lv.id, { decision: 'approved', managerNote: 'Cleared after all' });
  ok('declined → approved: the day is used again, two changes kept', (await used()) === 1 && (await leaves().findOne({ _id: new ObjectId(lv.id) }))?.decisionChanges?.length === 2);
  const own = await applyForLeave('hr2', { type: 'casual', startDate: day(12), endDate: day(12), reason: 'Mine' });
  await decideLeave('mgr', own.id, { decision: 'approved' });
  ok('nobody changes the decision on their own leave (403)', (await refused(() => adminDecideLeave('hr2', own.id, { decision: 'declined', managerNote: 'x' }))).status === 403);
  ok('a manager on a team-only dashboard cannot change a decision (409)', (await refused(() => adminDecideLeave('mgr', lv.id, { decision: 'declined', managerNote: 'x' }))).status === 409);

  console.log('attendance correction');
  const now = new Date();
  const reg = (id: ObjectId, workDate: string, extra: Record<string, unknown> = {}) => ({ _id: id, userId: 'emp', employeeId: 'E1', managerUserId: 'mgr', workDate, requestedDayType: 'full_day', note: 'Forgot to punch', status: 'pending', createdAt: now, ...extra });
  const c1 = new ObjectId(); const d1 = past(2);
  await attendanceRegularizations().insertOne(reg(c1, d1) as never);
  await adminDecideRegularization('hr', c1.toHexString(), { decision: 'approved', managerNote: 'ok' });
  const made = await attendanceRecords().findOne({ employeeId: 'E1', workDate: d1 });
  ok('approved: the day gets its punches, and the request keeps that there was nothing before', Boolean(made?.punchIn && made.punchOut) && (await attendanceRegularizations().findOne({ _id: c1 }))?.dayBefore?.exists === false, made);
  await switchOn(false);
  ok('without the switch it stays decided (409)', (await refused(() => adminDecideRegularization('hr', c1.toHexString(), { decision: 'declined', managerNote: 'no' }))).status === 409);
  await switchOn(true);
  ok('a change needs a note (400)', (await refused(() => adminDecideRegularization('hr', c1.toHexString(), { decision: 'declined' }))).status === 400);
  const c1d = await adminDecideRegularization('hr', c1.toHexString(), { decision: 'declined', managerNote: 'Was not in' });
  ok('approved → declined: the day is as it was before (no punches)', c1d.status === 'declined' && !(await attendanceRecords().findOne({ employeeId: 'E1', workDate: d1 })), await attendanceRecords().findOne({ employeeId: 'E1', workDate: d1 }));
  ok('the earlier decision is kept', (await attendanceRegularizations().findOne({ _id: c1 }))?.decisionChanges?.[0]?.from === 'approved');
  await adminDecideRegularization('hr', c1.toHexString(), { decision: 'approved', managerNote: 'Checked the gate log' });
  ok('declined → approved: the punches are written again', Boolean((await attendanceRecords().findOne({ employeeId: 'E1', workDate: d1 }))?.punchIn));
  // A day that already had a punch-in: the approval completes it, and the change puts the punch-in back alone.
  const c2 = new ObjectId(); const d2 = past(3); const cameIn = new Date(`${d2}T04:10:00Z`);
  await attendanceRecords().insertOne({ employeeId: 'E1', userId: 'emp', workDate: d2, punchIn: cameIn, source: 'manual', sourceKey: `punch|E1|${d2}`, importedAt: now, updatedAt: now } as never);
  await attendanceRegularizations().insertOne(reg(c2, d2, { punchOut: new Date(`${d2}T12:30:00Z`) }) as never);
  await adminDecideRegularization('hr', c2.toHexString(), { decision: 'approved', managerNote: 'ok' });
  ok('approved on a day with a punch-in: the punch-out is there', Boolean((await attendanceRecords().findOne({ employeeId: 'E1', workDate: d2 }))?.punchOut));
  await adminDecideRegularization('hr', c2.toHexString(), { decision: 'declined', managerNote: 'Left early' });
  const back = await attendanceRecords().findOne({ employeeId: 'E1', workDate: d2 });
  ok('changed to declined: the day has its own punch-in again and no punch-out', +new Date(back?.punchIn ?? 0) === +cameIn && !back?.punchOut && back?.sourceKey === `punch|E1|${d2}`, back);
  // Approved before the day was kept, on a record the approval did not make: it cannot be put back from here.
  const c3 = new ObjectId(); const d3 = past(4);
  await attendanceRecords().insertOne({ employeeId: 'E1', userId: 'emp', workDate: d3, punchIn: new Date(`${d3}T04:00:00Z`), punchOut: new Date(`${d3}T12:00:00Z`), source: 'manual', sourceKey: `punch|E1|${d3}`, importedAt: now, updatedAt: now } as never);
  await attendanceRegularizations().insertOne(reg(c3, d3, { status: 'approved', decidedAt: now, decidedByUserId: 'mgr', decidedByRole: 'manager' }) as never);
  const old = await refused(() => adminDecideRegularization('hr', c3.toHexString(), { decision: 'declined', managerNote: 'no' }));
  ok('an older approval on a day with its own punches is refused, pointing at the calendar', old.status === 409 && /calendar/.test(old.message) && (await attendanceRegularizations().findOne({ _id: c3 }))?.status === 'approved', old);

  console.log('out-of-location punch');
  const c4 = new ObjectId(); const d4 = past(5); const at = new Date(`${d4}T04:20:00Z`);
  await attendanceRegularizations().insertOne(reg(c4, d4, { kind: 'out_of_location', outsideLocation: { reason: 'Client visit', latitude: 12.9, longitude: 77.6, at }, note: undefined }) as never);
  await adminDecideRegularization('hr', c4.toHexString(), { decision: 'declined', managerNote: 'Not agreed' });
  ok('declined: nothing on the day', !(await attendanceRecords().findOne({ employeeId: 'E1', workDate: d4 })));
  await adminDecideRegularization('hr', c4.toHexString(), { decision: 'approved', managerNote: 'Manager confirmed the visit' });
  const ool = await attendanceRecords().findOne({ employeeId: 'E1', workDate: d4 });
  ok('changed to approved: the punch-in they took is on the day, with where', +new Date(ool?.punchIn ?? 0) === +at && Boolean(ool?.outsideLocation), ool);
  await adminDecideRegularization('hr', c4.toHexString(), { decision: 'declined', managerNote: 'Visit did not happen' });
  ok('changed back to declined: the day is empty again', !(await attendanceRecords().findOne({ employeeId: 'E1', workDate: d4 })));

  console.log('overtime');
  const o1 = new ObjectId(); const start = new Date(`${past(1)}T13:00:00Z`);
  await overtimeRequests().insertOne({ _id: o1, userId: 'emp', managerUserId: 'mgr', workDate: new Date(`${past(1)}T00:00:00Z`), startTime: start, endTime: new Date(start.getTime() + 3 * 3_600_000), hours: 3, duration: 'half_day', status: 'pending', compensation: { kind: 'pay' }, createdAt: now, updatedAt: now } as never);
  await adminDecideOvertime('hr', o1.toHexString(), { decision: 'approved', managerNote: 'ok' });
  await switchOn(false);
  ok('without the switch it stays decided (409)', (await refused(() => adminDecideOvertime('hr', o1.toHexString(), { decision: 'declined', managerNote: 'no' }))).status === 409);
  await switchOn(true);
  ok('a change needs a note (400)', (await refused(() => adminDecideOvertime('hr', o1.toHexString(), { decision: 'declined' }))).status === 400);
  const od = await adminDecideOvertime('hr', o1.toHexString(), { decision: 'declined', managerNote: 'Not asked for' });
  const oRow = await overtimeRequests().findOne({ _id: o1 });
  ok('approved → declined, with the earlier decision kept', od.status === 'declined' && oRow?.decisionChanges?.[0]?.from === 'approved' && oRow.decidedByUserId === 'hr', oRow);
  const oa = await adminDecideOvertime('hr', o1.toHexString(), { decision: 'approved', managerNote: 'Plant head confirmed' });
  ok('declined → approved, as overtime pay', oa.status === 'approved' && (await overtimeRequests().findOne({ _id: o1 }))?.compensation?.kind === 'pay');

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
