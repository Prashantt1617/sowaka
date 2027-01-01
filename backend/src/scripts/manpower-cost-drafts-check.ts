/**
 * Manpower costing: the current month's pay run draft made and refreshed by itself (29 Dec 2026, HR: "I don't
 * need to click on create a draft, it automatically triggers each day showing up till date").
 *
 * Where manpower costing is on, the nightly job makes this month's draft when there is none and works an
 * existing draft out again, keeping what HR typed on it. A run past draft, another month's draft and a
 * company without the switch are left alone. Invented people; scratch database only (payroll uses
 * transactions: a replica set):
 *   npm run manpower-cost-drafts:check
 */
import {
  companies, connectDb, getDb, paidDaysTemplates, payHeads, payrollRuns, payslips, salaryStructures,
  salaryTemplates, shiftTemplates, statutoryConfigs, tdsConfigs, users,
} from '../config/db';
import type { User } from '../models/user.model';
import { DEFAULT_ORG_SHIFT_POLICY } from '../models/shift.model';
import { createRun, recomputeRun } from '../services/payrollRun.service';
import { manpowerCostReport } from '../services/manpowerCost.service';
import { istMonth, refreshMonthDraft, runManpowerCostDrafts } from '../services/manpowerCostDrafts.service';
import { STATUTORY_SEED, TDS_SEED } from './payroll-config-seed-data';
import { ZOHO_CATALOG, ZOHO_TEMPLATES } from './payroll-zoho-check';

let passed = 0;
let failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`); }
}

const CODE = 'BELOW_TAXABLE';
const NOW = new Date();
const THIS = istMonth(NOW);
const LAST = istMonth(new Date(Date.UTC(Number(THIS.slice(0, 4)), Number(THIS.slice(5, 7)) - 2, 15)));
const person = (org: string, userId: string, extra: Partial<User> = {}): User => ({
  userId, name: userId, email: `${userId}@sowaka.test`, org, lifecycleStatus: 'active', employeeId: userId.toUpperCase(),
  role: 'employee', joiningDate: new Date('2025-01-01T00:00:00Z'), location: 'Plant 01', ...extra,
} as User);

/** A company with a default shift, a paid days template where every day is paid, and salaries for `paid`. */
async function company(org: string, on: boolean, people: User[], paid: string[]) {
  const now = new Date();
  await companies().insertOne({ id: org, name: org, features: on ? { manpowerCosting: true } : {} } as never);
  await users().insertMany(people);
  await shiftTemplates().insertOne({ org, name: 'General', active: true, isDefault: true, assignedUserIds: [], createdAt: now, updatedAt: now, policy: structuredClone(DEFAULT_ORG_SHIFT_POLICY) } as never);
  await payHeads().insertMany(ZOHO_CATALOG.map((h) => ({ ...h, org })));
  await salaryTemplates().insertOne({ ...ZOHO_TEMPLATES[CODE], org });
  await paidDaysTemplates().insertOne({ org, code: 'DEFAULT', name: 'Default', allDaysPaid: true, deductionRules: [], monthlyPaidLeaveDays: 0, isDefault: true, createdAt: now, updatedAt: now } as never);
  if (paid.length) await salaryStructures().insertMany(paid.map((userId) => ({ org, userId, salaryTemplateCode: CODE, annualCtcPaise: 4_32_000_00, status: 'active' as const, createdAt: now, updatedAt: now })));
}

(async () => {
  await connectDb();
  const db = getDb();
  if (!/_scratch$/.test(db.databaseName)) throw new Error(`refusing to run against ${db.databaseName}: set MONGODB_DB=manpower_cost_drafts_scratch`);
  await db.dropDatabase();
  await connectDb();

  const now = new Date();
  await statutoryConfigs().insertMany(STATUTORY_SEED.map((c) => ({ ...structuredClone(c), createdAt: now, updatedAt: now, updatedByUserId: null })));
  await tdsConfigs().insertMany(TDS_SEED.map((c) => ({ ...c, createdAt: now, updatedAt: now })));
  const admin = { dashboardAccess: true, dashboardAdmin: true };
  await company('sowaka', true, [person('sowaka', 'hr', admin), person('sowaka', 'ravi'), person('sowaka', 'sita'), person('sowaka', 'nosalary')], ['ravi', 'sita']);
  await company('off', false, [person('off', 'off-hr', admin), person('off', 'off-a')], ['off-a']);
  await company('paid', true, [person('paid', 'paid-hr', admin), person('paid', 'paid-a')], ['paid-a']);
  await company('empty', true, [person('empty', 'empty-hr', admin)], []);
  await company('headless', true, [person('headless', 'headless-a')], ['headless-a']);

  // Last month's draft, as HR left it; and a company whose run for this month is already paid.
  const last = (await createRun('hr', { period: LAST })).run;
  const lastBefore = await payrollRuns().findOne({ org: 'sowaka', period: LAST });
  const paidRun = (await createRun('paid-hr', { period: THIS })).run;
  await payrollRuns().updateOne({ org: 'paid', period: THIS }, { $set: { status: 'paid' } });
  const paidBefore = await payrollRuns().findOne({ org: 'paid', period: THIS });

  console.log('The first night');
  const before = await manpowerCostReport('hr', THIS);
  ok('before: no run this month, so no salary; everyone is still listed', before.run === null && before.totals.salaryPaise === 0 && before.totals.people === 4, before.totals);
  const first = await runManpowerCostDrafts(NOW);
  ok('each company gets its answer; one failing stops no other', JSON.stringify(first) === JSON.stringify({ sowaka: 'created', paid: 'left', empty: 'failed', headless: 'nobody' }), first);
  const made = await payrollRuns().findOne({ org: 'sowaka', period: THIS });
  ok('this month has a draft nobody pressed for, marked as such', made?.status === 'draft' && made.createdAutomatically === true && made.employeeCount === 2, made);
  ok('a payslip for everyone with a salary', (await payslips().countDocuments({ org: 'sowaka', runId: made!._id.toHexString() })) === 2);
  const after = await manpowerCostReport('hr', THIS);
  ok('the report now has the month so far: a draft, made automatically, with salary', after.run?.status === 'draft' && after.run.automatic === true && after.totals.salaryPaise > 0 && after.totals.onPayRun === 2 && after.totals.people === 4, after.totals);
  ok('the switch off: no draft is made', (await payrollRuns().countDocuments({ org: 'off' })) === 0);
  ok('no salaries set up: no draft, no run left behind', (await payrollRuns().countDocuments({ org: 'empty' })) === 0);
  ok('no admin to work it out as: no draft', (await payrollRuns().countDocuments({ org: 'headless' })) === 0);

  console.log('The next night');
  // HR types on the draft in between; a new joiner gets a salary.
  await recomputeRun('hr', made!._id.toHexString(), { lopDays: { ravi: 3 } });
  await users().insertOne(person('sowaka', 'mohan'));
  await salaryStructures().insertOne({ org: 'sowaka', userId: 'mohan', salaryTemplateCode: CODE, annualCtcPaise: 4_32_000_00, status: 'active', createdAt: now, updatedAt: now } as never);
  const typedAt = (await payrollRuns().findOne({ _id: made!._id }))!.updatedAt;
  await new Promise((r) => setTimeout(r, 20));
  const second = await runManpowerCostDrafts(NOW);
  ok('the draft is worked out again, not made twice', second.sowaka === 'refreshed' && (await payrollRuns().countDocuments({ org: 'sowaka', period: THIS })) === 1, second);
  const again = await payrollRuns().findOne({ org: 'sowaka', period: THIS });
  ok('the same run, moved on', again!._id.equals(made!._id) && again!.updatedAt > typedAt && again!.createdAutomatically === true && again!.status === 'draft');
  const ravi = await payslips().findOne({ org: 'sowaka', runId: made!._id.toHexString(), userId: 'ravi' });
  ok('what HR typed is kept', ravi?.inputs.lopEnteredByHr === true && ravi.inputs.lopDays === 3, ravi?.inputs);
  ok('someone given a salary since is on it now', (await payslips().countDocuments({ org: 'sowaka', runId: made!._id.toHexString(), userId: 'mohan' })) === 1 && again!.employeeCount === 3);

  console.log('What is left alone');
  const lastAfter = await payrollRuns().findOne({ org: 'sowaka', period: LAST });
  ok('last month\'s draft is not touched', lastAfter!._id.toHexString() === last.id && lastAfter!.updatedAt.getTime() === lastBefore!.updatedAt.getTime() && lastAfter!.createdAutomatically === undefined);
  const paidAfter = await payrollRuns().findOne({ org: 'paid', period: THIS });
  ok('a paid run is not touched', paidAfter!._id.toHexString() === paidRun.id && paidAfter!.status === 'paid' && paidAfter!.updatedAt.getTime() === paidBefore!.updatedAt.getTime());
  await payrollRuns().updateOne({ _id: made!._id }, { $set: { status: 'rejected' } });
  ok('a rejected run is not replaced', (await refreshMonthDraft('sowaka', THIS)) === 'left' && (await payrollRuns().findOne({ org: 'sowaka', period: THIS }))!._id.equals(made!._id));
  await payrollRuns().updateOne({ _id: made!._id }, { $set: { status: 'pending_approval' } });
  ok('a run awaiting approval is not touched', (await refreshMonthDraft('sowaka', THIS)) === 'left');
  ok('the month is India\'s: 31 Dec 19:00 UTC is already January there', istMonth(new Date('2026-12-31T19:00:00Z')) === '2027-01' && istMonth(new Date('2026-12-31T18:00:00Z')) === '2026-12');

  console.log(`\n${passed} passed, ${failed} failed`);
  await db.dropDatabase();
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
