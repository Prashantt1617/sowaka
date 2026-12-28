/**
 * Leave credit rules (company feature `leaveCreditRules`, Maxima first, 15 Dec 2026):
 *   - a year's days given at once at its start, joiners getting 7/12 for each month left (2 decimals);
 *   - an exact number of days a year (7 = 0.58 a month that still adds up to 7);
 *   - a rule based on joining date: nothing until N months after joining, and until then either
 *     "they can still apply" (no balance, the manager decides), "they can apply, but unpaid" (16 Dec 2026:
 *     no balance, every day leave without pay) or "they cannot apply";
 *   - days taken before the company moved to Sowaka, counted as taken (over-use shows as short);
 *   - Suwi asks first (all at once or monthly? which templates?) and offers a ticket where the switch is off.
 * On a scratch database:
 *
 *   MONGODB_DB=leave_credit_rules_scratch NOTIFY_ORGS=nobody-scratch EMAIL_ORGS=nobody-scratch AWS_S3_BUCKET= npm run leave-credit-rules:check
 */
import { companies, connectDb, getDb, leaveBalanceAdjustments, users } from '../config/db';
import { createShift, setDefaultShift, updateShift } from '../services/shift.service';
import { adminDecideLeave, applyForLeave, getAppLeaveBalance, getMyLeaveBalance, LeaveError, listAllLeavesForAdmin } from '../services/leave.service';
import { employeeDayStatuses, reportDaysOfPerson } from '../services/attendance-report.service';
import { leaves } from '../config/db';
import { closeYearForUser } from '../services/leave-year-end.service';
import { creditedDays, leaveYearOf, leaveYearSpan, LeaveTypeRule } from '../models/shift.model';
import type { User } from '../models/user.model';
import '../suwi/registry';
import { toolByName } from '../suwi/tools';

let passed = 0;
let failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`); }
}
const ORG = 'creditrules';
const OFF = 'norules';
const person = (userId: string, joined: string, extra: Partial<User> = {}): User => ({
  userId, name: userId, email: `${userId}@x.test`, org: ORG, lifecycleStatus: 'active', role: 'employee', joiningDate: new Date(`${joined}T00:00:00Z`), ...extra,
} as User);
const d = (iso: string) => new Date(`${iso}T06:00:00Z`);
const base = { resetOn: 'calendar_year', carryForwardDays: 0, encashment: 'none', encashLimitDays: 0, advanceDays: 365, allowBackdated: true, backdatedDays: 365 } as const;
const refusedFor = async (run: () => Promise<unknown>) => { try { await run(); return ''; } catch (e) { return e instanceof Error ? e.message : String(e); } };

(async () => {
  await connectDb();
  const db = getDb();
  if (!/scratch/.test(db.databaseName)) throw new Error(`refusing to run against ${db.databaseName}`);
  await db.dropDatabase();
  await connectDb();

  console.log('the credit, worked out');
  const y0 = new Date(Date.UTC(2026, 0, 1)), y1 = new Date(Date.UTC(2026, 11, 31));
  const casual: LeaveTypeRule = { key: 'casual', name: 'Casual Leave', perMonth: 0.58, perYear: 7, creditAt: 'year_start', ...base };
  ok('all 7 on 1 January for someone here all year', creditedDays(casual, y0, y1, d('2026-01-01'), d('2024-05-01')) === 7);
  ok('joined 15 April: 9 months × 7/12 = 5.25, at once in April', creditedDays(casual, y0, y1, d('2026-04-20'), d('2026-04-15')) === 5.25);
  ok('…nothing before they join', creditedDays(casual, y0, y1, d('2026-03-20'), d('2026-04-15')) === 0);
  ok('joined 4 June: 7 months = 4.08', creditedDays(casual, y0, y1, d('2026-12-01'), d('2026-06-04')) === 4.08);
  const monthly7: LeaveTypeRule = { ...casual, creditAt: 'monthly' };
  ok('7 a year monthly: 0.58 in January', creditedDays(monthly7, y0, y1, d('2026-01-10'), null) === 0.58);
  ok('…and exactly 7 by December', creditedDays(monthly7, y0, y1, d('2026-12-10'), null) === 7);
  const earned: LeaveTypeRule = { key: 'earned', name: 'Earned Leave', perMonth: 1.5, eligibleAfterMonths: 12, ...base, carryForwardDays: 365 };
  ok('earned, joined 2021: 1.5 × 12 = 18 by December', creditedDays(earned, y0, y1, d('2026-12-01'), d('2021-06-22')) === 18);
  ok('earned, joined 15 Apr 2025: from April 2026, 9 × 1.5 = 13.5', creditedDays(earned, y0, y1, d('2026-12-01'), d('2025-04-15')) === 13.5);
  ok('earned, joined in 2026: nothing this year', creditedDays(earned, y0, y1, d('2026-12-01'), d('2026-02-01')) === 0);
  const plain: LeaveTypeRule = { key: 'casual', name: 'Casual Leave', perMonth: 1, ...base };
  ok('a type without the rules is unchanged: 1 a month, 11 by November', creditedDays(plain, y0, y1, d('2026-11-13'), d('2025-02-10')) === 11);

  console.log('saving templates');
  await companies().insertMany([{ id: ORG, name: 'Rules Co', features: { leaveCreditRules: true } }, { id: OFF, name: 'Plain Co' }] as never);
  await users().insertMany([
    person('hr', '2020-01-01', { dashboardAccess: true, dashboardAdmin: true } as never),
    person('veteran', '2021-06-22'), person('recent', '2025-09-29'), person('april', '2026-04-15'),
    person('offhr', '2020-01-01', { org: OFF, dashboardAccess: true, dashboardAdmin: true } as never),
  ]);
  const leave = (types: unknown[]) => ({ leave: { approver: 'Reporting manager', hrOverride: true, balanceTracked: true, types } });
  const types = [
    { key: 'casual', name: 'Casual Leave', perYear: 7, creditAt: 'year_start', ...base },
    { key: 'medical', name: 'Medical Leave', perYear: 7, creditAt: 'year_start', ...base },
    { key: 'earned', name: 'Earned Leave', perMonth: 1.5, eligibleAfterMonths: 12, beforeEligible: 'cannot_apply', ...base, carryForwardDays: 365 },
  ];
  const shift = await createShift('hr', { name: 'General', punchFormat: 'In-app punch in', policy: leave(types) } as never) as { id: string };
  await setDefaultShift('hr', shift.id);
  const saved = (await db.collection('shift_templates').findOne({ org: ORG }))!.policy.leave.types as LeaveTypeRule[];
  ok('7 a year kept exactly, 0.58 shown a month', saved[0].perYear === 7 && saved[0].perMonth === 0.58, saved[0]);
  ok('given at the start of the year', saved[0].creditAt === 'year_start');
  ok('earned waits 12 months; cannot_apply is the default and not written', saved[2].eligibleAfterMonths === 12 && saved[2].beforeEligible === undefined, saved[2]);
  ok('a company without the switch is refused (403)', /not switched on/.test(await refusedFor(() => createShift('offhr', { name: 'X', policy: leave(types) } as never))));
  ok('…but saves plain types as before', !(await refusedFor(() => createShift('offhr', { name: 'Y', policy: leave([{ key: 'casual', name: 'Casual Leave', perMonth: 1, ...base }]) } as never))));
  ok('given at the year start with a monthly close is refused', /every month cannot/.test(await refusedFor(() => updateShift('hr', shift.id, { name: 'General', policy: leave([{ ...types[0], resetOn: 'monthly' }]) } as never))));

  console.log('balances');
  const bal = async (u: string, key: string, at: string) => (await getMyLeaveBalance(u, 2026, d(at))).types.find((t) => t.key === key) as { total: number; used: number; remaining: number; short?: number; noBalanceYet?: boolean } | undefined;
  ok('veteran: casual 7 from January', (await bal('veteran', 'casual', '2026-01-05'))?.total === 7);
  ok('veteran: earned 18 by December', (await bal('veteran', 'earned', '2026-12-05'))?.total === 18);
  ok('joined 29 Sep 2025: earned from September 2026, 4 × 1.5 = 6', (await bal('recent', 'earned', '2026-12-05'))?.total === 6);
  ok('joined 15 Apr 2026: casual 5.25, earned 0', (await bal('april', 'casual', '2026-12-05'))?.total === 5.25 && (await bal('april', 'earned', '2026-12-05'))?.total === 0);

  console.log('taken before Sowaka');
  await leaveBalanceAdjustments().insertMany([
    { org: ORG, userId: 'veteran', year: 2026, type: 'casual', days: 0, takenBefore: 9, updatedAt: new Date(), updatedByUserId: 'check' },
    { org: ORG, userId: 'veteran', year: 2026, type: 'earned', days: 0, takenBefore: 4.5, updatedAt: new Date(), updatedByUserId: 'check' },
  ] as never);
  const c = await bal('veteran', 'casual', '2026-12-05');
  ok('casual: total stays 7, taken 9, nothing left, short 2', c?.total === 7 && c.used === 9 && c.remaining === 0 && c.short === 2, c);
  const e = await bal('veteran', 'earned', '2026-12-05');
  ok('earned: 18 − 4.5 = 13.5 left', e?.remaining === 13.5, e);
  const app = async (at: string, key: string) => (await getAppLeaveBalance('veteran', d(at))).types.find((t) => t.key === key) as { total: number; remaining: number; year?: number } | undefined;
  const dec23 = await app('2026-12-23', 'casual');
  ok('app on 23 Dec: casual shows January\'s 7 (1 Jan within its apply window)', dec23?.total === 7 && dec23.remaining === 7 && dec23.year === 2027, dec23);
  await updateShift('hr', shift.id, { name: 'General', policy: leave([{ ...types[0], advanceDays: 30 }, types[1], types[2]]) } as never);
  const nov15 = await app('2026-11-15', 'casual');
  ok('app on 15 Nov, 30 days ahead at most: casual still shows this year (nothing left)', nov15?.remaining === 0 && nov15.year === undefined, nov15);
  const dec2 = await app('2026-12-02', 'casual');
  ok('…and from 2 Dec (1 Jan 30 days away) shows January\'s 7', dec2?.remaining === 7 && dec2.year === 2027, dec2);
  await updateShift('hr', shift.id, { name: 'General', policy: leave(types) } as never);
  const jan = new Date(Date.UTC(new Date().getUTCFullYear() + 1, 0, 4));
  while (jan.getUTCDay() === 0 || jan.getUTCDay() === 6) jan.setUTCDate(jan.getUTCDate() + 1);
  const janIso = jan.toISOString().slice(0, 10);
  const janApplied = await refusedFor(() => applyForLeave('veteran', { type: 'casual', startDate: janIso, endDate: janIso, reason: 'x' } as never));
  ok('nothing left this year, a January casual leave still goes in (charged to next year)', janApplied === '', janApplied);
  await leaves().deleteMany({ userId: 'veteran', startDate: jan });
  const earnedDec = await app('2026-12-23', 'earned');
  ok('app on 23 Dec: earned (monthly credit) stays on this year', earnedDec?.remaining === 13.5 && earnedDec.year === undefined, earnedDec);
  const closed = await closeYearForUser('veteran', 2026, d('2027-01-01'), true);
  ok('year end: casual lapses (carries 0), earned carries 13.5', closed.rows.find((r) => r.type === 'casual')?.carried === 0 && closed.rows.find((r) => r.type === 'earned')?.carried === 13.5, closed.rows);
  const next = (await getMyLeaveBalance('veteran', 2027, d('2027-01-02'))).types;
  ok('1 Jan 2027: casual 7 again, earned 13.5 + 1.5', next.find((t) => t.key === 'casual')?.total === 7 && next.find((t) => t.key === 'earned')?.total === 15, next);

  console.log('rule based on joining date');
  const now = new Date();
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 7));
  while (day.getUTCDay() === 0 || day.getUTCDay() === 6) day.setUTCDate(day.getUTCDate() + 1);
  const iso = day.toISOString().slice(0, 10);
  await users().updateOne({ userId: 'april' }, { $set: { joiningDate: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1)) } });
  ok('in the waiting period, "cannot apply" refuses earned leave', /can be taken from/.test(await refusedFor(() => applyForLeave('april', { type: 'earned', startDate: iso, endDate: iso, reason: 'x' } as never))));
  await updateShift('hr', shift.id, { name: 'General', policy: leave([types[0], types[1], { ...types[2], beforeEligible: 'apply' }]) } as never);
  const open = (await getMyLeaveBalance('april', now.getUTCFullYear())).types.find((t) => t.key === 'earned') as { noBalanceYet?: boolean } | undefined;
  ok('"they can still apply": the balance says no balance yet', open?.noBalanceYet === true, open);
  const applied = await refusedFor(() => applyForLeave('april', { type: 'earned', startDate: iso, endDate: iso, reason: 'x' } as never));
  ok('…and the leave goes in for the manager to decide', applied === '' || !/left in|can be taken from/.test(applied), applied);

  console.log('rule based on joining date: they can apply, but unpaid');
  await updateShift('hr', shift.id, { name: 'General', policy: leave([types[0], types[1], { ...types[2], beforeEligible: 'apply_unpaid' }]) } as never);
  const savedU = (await db.collection('shift_templates').findOne({ _id: new (await import('mongodb')).ObjectId(shift.id) }))!.policy.leave.types[2] as LeaveTypeRule;
  ok('"apply, but unpaid" is saved', savedU.beforeEligible === 'apply_unpaid', savedU);
  const unpaidBal = (await getMyLeaveBalance('april', now.getUTCFullYear())).types.find((t) => t.key === 'earned') as { unpaid?: boolean; unlimited?: boolean; noBalanceYet?: boolean } | undefined;
  ok('the balance reads like leave without pay for now (today\'s app lets them pick it)', unpaidBal?.unpaid === true && unpaidBal.unlimited === true && unpaidBal.noBalanceYet === true, unpaidBal);
  const later = new Date(day); later.setUTCDate(later.getUTCDate() + 7);
  while (later.getUTCDay() === 0 || later.getUTCDay() === 6) later.setUTCDate(later.getUTCDate() + 1);
  const laterIso = later.toISOString().slice(0, 10);
  const appliedU = await refusedFor(() => applyForLeave('april', { type: 'earned', startDate: laterIso, endDate: laterIso, reason: 'x' } as never));
  ok('the leave goes in', appliedU === '', appliedU);
  const rowU = await leaves().findOne({ userId: 'april', startDate: new Date(`${laterIso}T00:00:00.000Z`) });
  ok('…stamped unpaid', rowU?.unpaid === true, rowU);
  const aprilJoined = (await users().findOne({ userId: 'april' }))!.joiningDate!;
  const eligible = new Date(Date.UTC(aprilJoined.getUTCFullYear(), aprilJoined.getUTCMonth() + 12, aprilJoined.getUTCDate()));
  const crossFrom = new Date(eligible.getTime() - 2 * 86_400_000).toISOString().slice(0, 10);
  const crossTo = new Date(eligible.getTime() + 2 * 86_400_000).toISOString().slice(0, 10);
  ok('a leave that runs past the waiting period is asked for in two parts', /apply for the two parts separately/.test(await refusedFor(() => applyForLeave('april', { type: 'earned', startDate: crossFrom, endDate: crossTo, reason: 'x' } as never))));
  await adminDecideLeave('hr', String(rowU!._id), { decision: 'approved' });
  const statuses = await employeeDayStatuses(ORG, 'april', laterIso, laterIso);
  ok('approved, the day is leave without pay on the calendar', statuses?.[0]?.status === 'unpaid_leave', statuses);
  const view = (await listAllLeavesForAdmin('hr')).find((l) => l.id === String(rowU!._id));
  ok('HR\'s list says unpaid', view?.unpaid === true, view);
  // A past day, graded the way payroll counts loss of pay.
  const past = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 3));
  while (past.getUTCDay() === 0 || past.getUTCDay() === 6) past.setUTCDate(past.getUTCDate() - 1);
  const pastIso = past.toISOString().slice(0, 10);
  if (past >= aprilJoined) {
    await refusedFor(() => applyForLeave('april', { type: 'earned', startDate: pastIso, endDate: pastIso, reason: 'x' } as never));
    const pastRow = await leaves().findOne({ userId: 'april', startDate: new Date(`${pastIso}T00:00:00.000Z`) });
    if (pastRow) await adminDecideLeave('hr', String(pastRow._id), { decision: 'approved' });
    const graded = await reportDaysOfPerson(ORG, 'april', pastIso, pastIso);
    ok('payroll\'s report grades the past day unpaid_leave', graded?.days.some((r) => r[1] === pastIso && r[2] === 'unpaid_leave') === true, graded?.days);
  }
  // An unpaid-stamped leave takes nothing from a balance, and a pending one holds nothing back.
  const before = await bal('veteran', 'casual', '2026-12-05');
  await leaves().insertOne({ userId: 'veteran', type: 'casual', startDate: new Date('2026-03-02T00:00:00Z'), endDate: new Date('2026-03-03T00:00:00Z'), days: 2, unpaid: true, reason: 'x', status: 'approved', createdAt: Date.now() } as never);
  const after = await bal('veteran', 'casual', '2026-12-05');
  ok('an unpaid leave leaves the balance as it was', after?.used === before?.used && after?.remaining === before?.remaining, { before, after });
  await db.collection('leave_year_ends').deleteMany({ userId: 'veteran', year: 2026 });
  const yearEndAfter = await closeYearForUser('veteran', 2026, d('2027-01-01'), true);
  ok('…and the year end too', yearEndAfter.rows.find((r) => r.type === 'casual')?.carried === 0 && yearEndAfter.rows.find((r) => r.type === 'earned')?.carried === 13.5, yearEndAfter.rows);
  const q3u = await toolByName('prepare_leave_type_change')!.run({ userId: 'hr', org: ORG, user: (await users().findOne({ userId: 'hr' }))!, payroll: true, levels: {} as never, today: now.toISOString().slice(0, 10) } as never, { action: 'edit', name: 'earned', eligibleAfterMonths: 3, allTemplates: true }) as { followUps?: string[] };
  ok('Suwi offers the three choices', q3u.followUps?.includes('They can apply, unpaid') === true, q3u);

  console.log('Suwi asks first');
  const hr = (await users().findOne({ userId: 'hr' }))!;
  const ctx = { userId: 'hr', org: ORG, user: hr, payroll: true, levels: {} as never, today: now.toISOString().slice(0, 10) };
  const prep = toolByName('prepare_leave_type_change')!;
  await createShift('hr', { name: 'Night', policy: leave(types) } as never);
  const q1 = await prep.run(ctx as never, { action: 'edit', name: 'casual', daysPerYear: 7 }) as { say?: string; followUps?: string[] };
  ok('a yearly figure: asks all at once or monthly', /start of the year, or 0\.58 every month/.test(q1.say ?? '') && q1.followUps?.length === 2, q1);
  const q2 = await prep.run(ctx as never, { action: 'edit', name: 'casual', daysPerYear: 7, creditAt: 'year_start' }) as { say?: string; followUps?: string[] };
  ok('then which templates (two exist)', /Which shift templates/.test(q2.say ?? '') && q2.followUps?.[0] === 'All templates', q2);
  const q3 = await prep.run(ctx as never, { action: 'edit', name: 'earned', eligibleAfterMonths: 12, allTemplates: true }) as { say?: string };
  ok('a joining-date rule: asks what happens until then', /can they still apply/.test(q3.say ?? ''), q3);
  const card = await prep.run(ctx as never, { action: 'edit', name: 'casual', daysPerYear: 7, creditAt: 'year_start', allTemplates: true }) as { proposalId?: string };
  ok('all answered: one card', !!card.proposalId, card);
  const offHr = (await users().findOne({ userId: 'offhr' }))!;
  const offCtx = { ...ctx, userId: 'offhr', org: OFF, user: offHr };
  const custom = await prep.run(offCtx as never, { action: 'edit', name: 'earned', eligibleAfterMonths: 12 }) as { say?: string; followUps?: string[] };
  ok('switch off: says it needs customisation and offers a ticket', /needs customisation/.test(custom.say ?? '') && /Raise a ticket/.test(custom.followUps?.[0] ?? ''), custom);
  const ticket = await toolByName('raise_sowaka_support_ticket')!.run(offCtx as never, { request: 'Earned leave only after 1 year of joining', why: 'joining-date rule not switched on' }) as { say?: string };
  ok('the ticket is raised for the Sowaka support team', /ticket #1/.test(ticket.say ?? '') && (await db.collection('sowaka_support_requests').countDocuments({ org: OFF })) === 1, ticket);

  console.log('Suwi creates a template with the rules');
  const create = toolByName('prepare_create_shift_template')!;
  const c1 = await create.run(ctx as never, { name: 'Evening', startTime: '14:00', endTime: '23:00', leaveTypes: [{ name: 'Earned Leave', perMonth: 1.5, eligibleAfterMonths: 12 }] }) as { say?: string };
  ok('a wait after joining: asks what happens until then', /until 1 year after joining/.test(c1.say ?? ''), c1);
  const c2 = await create.run(ctx as never, { name: 'Evening', startTime: '14:00', endTime: '23:00', leaveTypes: [{ name: 'Casual Leave', daysPerYear: 7 }] }) as { say?: string };
  ok('days a year: asks all at once or monthly', /all 7 days at the start of the year/.test(c2.say ?? ''), c2);
  const c3 = await create.run(ctx as never, { name: 'Evening', startTime: '14:00', endTime: '23:00', leaveTypes: [{ name: 'Casual Leave', daysPerYear: 7, creditAt: 'year_start' }, { name: 'Earned Leave', perMonth: 1.5, eligibleAfterMonths: 12, beforeEligible: 'cannot_apply' }] }) as { proposalId?: string };
  const { ObjectId } = await import('mongodb');
  const cardOf = (id?: string) => (id ? db.collection('suwi_proposals').findOne({ _id: new ObjectId(id) }) : null) as Promise<{ lines?: { text: string }[]; payload?: { input?: { policy?: { leave?: { types?: LeaveTypeRule[] } } } } } | null>;
  const card3 = await cardOf(c3.proposalId);
  const lt = card3?.payload?.input?.policy?.leave?.types ?? [];
  ok('all said: one card with both rules', lt.find((t) => t.key === 'casual')?.creditAt === 'year_start' && lt.find((t) => t.key === 'casual')?.perYear === 7 && lt.find((t) => t.key === 'earned')?.eligibleAfterMonths === 12, lt);
  ok('the card says them in words', (card3?.lines ?? []).some((l) => /all given on 1 January/.test(l.text)) && (card3?.lines ?? []).some((l) => /only after 1 year from joining/.test(l.text)), card3?.lines);
  const c4 = await create.run(ctx as never, { name: 'Late', startTime: '12:00', endTime: '21:00', leaveTypes: [{ name: 'Casual Leave', perMonth: 1 }] }) as { proposalId?: string };
  const card4 = await cardOf(c4.proposalId);
  const cas4 = card4?.payload?.input?.policy?.leave?.types?.find((t) => t.key === 'casual');
  ok('a monthly rate said replaces the copied 7 a year', cas4?.perMonth === 1 && cas4.perYear === undefined && cas4.creditAt === undefined, cas4);
  const c5 = await create.run(ctx as never, { name: 'Copy', startTime: '09:00', endTime: '18:00' }) as { proposalId?: string };
  const card5 = (await cardOf(c5.proposalId)) ?? {};
  ok('nothing said: the Default template\'s rules are copied and shown', (card5.lines ?? []).some((l) => /Earned Leave: 1.5 a month .*only after 1 year/.test(l.text)), card5.lines);
  const c6 = await create.run(offCtx as never, { name: 'Night', startTime: '20:00', endTime: '05:00', leaveTypes: [{ name: 'Earned Leave', perMonth: 1.5, eligibleAfterMonths: 12 }] }) as { say?: string };
  ok('switch off: needs customisation + ticket offer', /needs customisation/.test(c6.say ?? ''), c6);

  console.log('a year\'s days usable into the next year (use by 31 January)');
  const GRACE = 'graceco';
  await companies().insertOne({ id: GRACE, name: 'Grace Co', features: { leaveCreditRules: true } } as never);
  await users().insertMany([
    person('ghr', '2020-01-01', { org: GRACE, dashboardAccess: true, dashboardAdmin: true } as never),
    person('gv', '2019-03-01', { org: GRACE }), person('gw', '2019-03-01', { org: GRACE }),
  ]);
  const graceTypes = [
    { key: 'casual', name: 'Casual Leave', perYear: 7, creditAt: 'year_start', graceMonths: 1, ...base },
    { key: 'medical', name: 'Medical Leave', perYear: 7, creditAt: 'year_start', ...base },
  ];
  const gShift = await createShift('ghr', { name: 'General', punchFormat: 'In-app punch in', policy: leave(graceTypes) } as never) as { id: string };
  await setDefaultShift('ghr', gShift.id);
  const gSaved = (await db.collection('shift_templates').findOne({ org: GRACE }))!.policy.leave.types as LeaveTypeRule[];
  ok('"use by the end of January" is saved on the type', gSaved[0].graceMonths === 1 && gSaved[1].graceMonths === undefined, gSaved);
  ok('…only on a calendar-year balance', /calendar year/.test(await refusedFor(() => updateShift('ghr', gShift.id, { name: 'General', policy: leave([{ ...graceTypes[0], resetOn: 'financial_year' }]) } as never))));
  ok('…and only where the switch is on', /not switched on/.test(await refusedFor(() => createShift('offhr', { name: 'Z', policy: leave([{ key: 'casual', name: 'Casual Leave', perMonth: 1, graceMonths: 1, ...base }]) } as never))));
  const gRule = gSaved[0];
  ok('a January day is charged to the year before, a February day to its own', leaveYearOf(gRule, d('2027-01-15')) === 2026 && leaveYearOf(gRule, d('2027-02-01')) === 2027 && leaveYearOf(gSaved[1], d('2027-01-15')) === 2027);
  const span = leaveYearSpan(gRule, 2026);
  ok('the year\'s days pay for 1 February to 31 January', span.start.toISOString().slice(0, 10) === '2026-02-01' && span.end.toISOString().slice(0, 10) === '2027-01-31', span);
  // This year's casual: 7, with 5 taken before Sowaka, so 2 left to use by 31 January.
  // The year whose January and February (of the year after) are within a year of today, either way.
  const Y = new Date().getUTCMonth() >= 2 ? new Date().getUTCFullYear() : new Date().getUTCFullYear() - 1;
  await leaveBalanceAdjustments().insertMany([
    { org: GRACE, userId: 'gv', year: Y, type: 'casual', days: 0, takenBefore: 5, updatedAt: new Date(), updatedByUserId: 'check' },
    { org: GRACE, userId: 'gw', year: Y, type: 'casual', days: 0, takenBefore: 3, updatedAt: new Date(), updatedByUserId: 'check' },
  ] as never);
  const tuesday = (month0: number, from: number) => { const t = new Date(Date.UTC(Y + 1, month0, from)); while (t.getUTCDay() !== 2) t.setUTCDate(t.getUTCDate() + 1); return t; };
  const plus = (t: Date, n: number) => new Date(t.getTime() + n * 86_400_000);
  const isoOf = (t: Date) => t.toISOString().slice(0, 10);
  const janTue = tuesday(0, 10), febTue = tuesday(1, 8);
  const gBal = async (u: string, year: number, at: Date, key = 'casual') => (await getMyLeaveBalance(u, year, at)).types.find((t) => t.key === key) as { total: number; used: number; remaining: number } | undefined;
  const gApp = async (u: string, at: Date, key = 'casual') => (await getAppLeaveBalance(u, at)).types.find((t) => t.key === key) as { total: number; remaining: number; year?: number } | undefined;
  ok('mid-January: last year\'s casual still reads 7 with 2 left', (await gBal('gv', Y, janTue))?.remaining === 2, await gBal('gv', Y, janTue));
  const three = await refusedFor(() => applyForLeave('gv', { type: 'casual', startDate: isoOf(janTue), endDate: isoOf(plus(janTue, 2)), reason: 'x' } as never));
  ok('3 days in January are refused against the 2 left of last year', new RegExp(`Only 2 day\\(s\\) of Casual Leave left in ${Y} \\(to use by 31 January ${Y + 1}\\)`).test(three), three);
  const two = await refusedFor(() => applyForLeave('gv', { type: 'casual', startDate: isoOf(janTue), endDate: isoOf(plus(janTue, 1)), reason: 'x' } as never));
  ok('2 days in January go in', two === '', two);
  const janRow = await leaves().findOne({ userId: 'gv', startDate: new Date(`${isoOf(janTue)}T00:00:00.000Z`) });
  await adminDecideLeave('ghr', String(janRow!._id), { decision: 'approved' });
  const lastYear = await gBal('gv', Y, plus(janTue, 5));
  ok('approved, they come out of last year: 7 taken, none left', lastYear?.used === 7 && lastYear.remaining === 0, lastYear);
  const newYear = await gBal('gv', Y + 1, febTue);
  ok('…and the new year\'s 7 are untouched', newYear?.total === 7 && newYear.used === 0 && newYear.remaining === 7, newYear);
  const feb = await refusedFor(() => applyForLeave('gv', { type: 'casual', startDate: isoOf(febTue), endDate: isoOf(plus(febTue, 2)), reason: 'x' } as never));
  ok('3 days in February go in, from the new year\'s 7', feb === '', feb);
  const across = await refusedFor(() => applyForLeave('gv', { type: 'casual', startDate: `${Y + 1}-01-29`, endDate: `${Y + 1}-02-02`, reason: 'x' } as never));
  ok('a leave across 31 January is checked against both years: none left of the old one', new RegExp(`left in ${Y} \\(to use by`).test(across), across);
  const med = await refusedFor(() => applyForLeave('gw', { type: 'medical', startDate: isoOf(janTue), endDate: isoOf(janTue), reason: 'x' } as never));
  ok('a type without the rule still charges January to the new year', med === '', med);
  // What the app shows, with the usual 30 days ahead.
  await updateShift('ghr', gShift.id, { name: 'General', policy: leave(graceTypes.map((t) => ({ ...t, advanceDays: 30 }))) } as never);
  const utc = (iso: string) => new Date(`${iso}T06:00:00Z`);
  const dec = await gApp('gw', utc(`${Y}-12-24`));
  ok('app on 24 Dec: casual shows what is left of this year (4), not January\'s 7', dec?.remaining === 4 && dec.year === undefined, dec);
  const decMed = await gApp('gw', utc(`${Y}-12-24`), 'medical');
  ok('…and a type without the rule, with days left, shows this year\'s too (they lapse on 31 December)', decMed?.remaining === 7 && decMed.year === undefined, decMed);
  const jan1Med = await gApp('gw', utc(`${Y + 1}-01-01`), 'medical');
  ok('…and on 1 January the new year\'s 7', jan1Med?.total === 7 && jan1Med.remaining === 7 && jan1Med.year === undefined, jan1Med);
  const janLeft = await gApp('gw', utc(`${Y + 1}-01-20`));
  ok('app on 20 Jan: still last year\'s 4, to use by 31 January', janLeft?.remaining === 4 && janLeft.year === Y, janLeft);
  const janSpent = await gApp('gv', utc(`${Y + 1}-01-20`));
  ok('…and for someone with none left, the new year\'s days (February is within the apply window)', janSpent?.total === 7 && janSpent.year === undefined, janSpent);
  const febApp = await gApp('gw', utc(`${Y + 1}-02-01`));
  ok('app on 1 Feb: the new year\'s 7', febApp?.total === 7 && febApp.remaining === 7 && febApp.year === undefined, febApp);
  // The close: on 1 February, not 1 January.
  const early = await closeYearForUser('gw', Y, utc(`${Y + 1}-01-01`));
  ok('1 January closes the type without the rule, not the one with it', early.rows.some((r) => r.type === 'medical') && !early.rows.some((r) => r.type === 'casual'), early.rows);
  await leaves().insertOne({ userId: 'gw', type: 'casual', startDate: new Date(`${isoOf(janTue)}T00:00:00.000Z`), endDate: new Date(`${isoOf(janTue)}T00:00:00.000Z`), days: 1, reason: 'x', status: 'approved', createdAt: Date.now() } as never);
  const late = await closeYearForUser('gw', Y, utc(`${Y + 1}-02-01`));
  const closedCasual = late.rows.find((r) => r.type === 'casual');
  ok('1 February closes it: 7 − 3 before − 1 in January = 3, which lapse', closedCasual?.closing === 3 && closedCasual.lapsed === 3 && closedCasual.carried === 0, late.rows);
  const afterClose = await gBal('gw', Y + 1, utc(`${Y + 1}-02-02`));
  ok('…and February opens on the new 7', afterClose?.total === 7 && afterClose.used === 0, afterClose);

  console.log(failed ? `\n${failed} failed, ${passed} passed` : `\nall ${passed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
