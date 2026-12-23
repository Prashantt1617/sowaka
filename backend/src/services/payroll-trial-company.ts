/**
 * A company set up by us for the free payroll offer (Dec 2026, like the Secret Santa one): the company with
 * payroll from a sheet on, one dashboard admin, and what a run needs that a new company has no page step for
 * yet: the default shift template, a Default paid days template that pays every day (paid days come from the
 * sheet, not attendance), the TDS engine on (new regime), payroll in the app, and Suwi on with every area Act.
 * HR does the rest by attaching one sheet to Suwi. Each is marked `trial: { kind: 'payroll' }`, so they can be
 * listed and their access ended later.
 *
 * Called from scripts/payroll-trial.ts. A production change: ask first.
 */
import { randomUUID } from 'node:crypto';
import { companies, getDb, paidDaysTemplates, statutorySettings, users } from '../config/db';
import type { Company } from '../models/company.model';
import type { PaidDaysTemplate } from '../models/paidDaysTemplate.model';
import type { User } from '../models/user.model';
import { DEFAULT_PAID_DAYS_CODE } from './paidDaysTemplate.service';

/** The company whose default shift template and app-update rule a new one starts from. */
const MODEL_ORG = 'sowakahq';
/** The company whose app payroll dates (split, declaration, proofs, bills) a new one starts from. */
const PAYROLL_MODEL_ORG = 'sowaka';

export interface PayrollTrialInput {
  id: string;
  name: string;
  admin: { name: string; email: string; phone?: string };
  note?: string;
  /** Every account there may also sign in with 123456 (companies.fixedSignInCode). */
  fixedCode?: boolean;
  by: string;
}

export async function createPayrollTrialCompany(input: PayrollTrialInput, now = new Date()) {
  const id = input.id.trim().toLowerCase();
  const name = input.name.trim();
  const adminName = input.admin.name.trim();
  const adminEmail = input.admin.email.trim().toLowerCase();
  if (!/^[a-z][a-z0-9-]{1,30}$/.test(id)) throw new Error('The company id is lower-case letters, digits and dashes, starting with a letter');
  if (!name) throw new Error('The company needs a name');
  if (!adminName || !/^\S+@\S+\.\S+$/.test(adminEmail)) throw new Error('The admin needs a name and a valid work email');
  if (await companies().findOne({ id }, { projection: { _id: 0, id: 1 } })) throw new Error(`A company "${id}" already exists`);
  const taken = await users().findOne({ email: adminEmail }, { projection: { _id: 0, org: 1 } });
  if (taken) throw new Error(`${adminEmail} already has an account (at ${taken.org ?? 'no company'})`);

  const templates = getDb().collection('shift_templates');
  const [model, payrollModel, modelTemplate] = await Promise.all([
    companies().findOne({ id: MODEL_ORG }, { projection: { _id: 0, appUpdate: 1 } }),
    companies().findOne({ id: PAYROLL_MODEL_ORG }, { projection: { _id: 0, payrollEmployee: 1 } }),
    templates.findOne({ org: MODEL_ORG, isDefault: true, active: true }),
  ]);
  if (!modelTemplate) throw new Error(`${MODEL_ORG} has no default shift template to start from`);

  const company = {
    id,
    name,
    createdAt: now,
    updatedAt: now,
    enabledTabs: ['connect', 'team', 'actions', 'games'],
    ...(model?.appUpdate ? { appUpdate: model.appUpdate } : {}),
    features: { payrollFromSheet: true, payrollChecks: true, sowakaLogo: true },
    payrollEmployee: { ...(payrollModel?.payrollEmployee ?? {}), appEnabled: true },
    emailAllowed: true,
    ...(input.fixedCode ? { fixedSignInCode: true } : {}),
    trial: {
      kind: 'payroll' as const,
      createdAt: now,
      createdBy: input.by,
      contact: { name: adminName, email: adminEmail, ...(input.admin.phone ? { phone: input.admin.phone.trim() } : {}) },
      ...(input.note ? { note: input.note.trim() } : {}),
    },
  } as unknown as Company;
  const { _id: _unused, ...templateFields } = modelTemplate;
  const paidDays: PaidDaysTemplate = {
    org: id, code: DEFAULT_PAID_DAYS_CODE, name: 'Default', description: 'Every day is paid: paid days come from the payroll sheet',
    allDaysPaid: true, deductionRules: [], monthlyPaidLeaveDays: 0, isDefault: true, createdAt: now, updatedAt: now,
  };
  const admin = {
    userId: randomUUID(),
    name: adminName,
    email: adminEmail,
    org: id,
    ...(input.admin.phone ? { phone: input.admin.phone.trim() } : {}),
    designation: 'HR',
    role: 'manager',
    dashboardAccess: true,
    dashboardAdmin: true,
    canEditEmployeeDetails: true,
    lifecycleStatus: 'active',
    onboardingStatus: 'completed',
    noticeStatus: 'none',
    employeeType: 'full_time',
    overtimeEligible: true,
    isLeadership: false,
    joiningDate: now,
    createdAt: now.getTime(),
    updatedAt: now,
  } as unknown as User;
  const suwi = getDb().collection('suwi_settings');

  // Nothing here is one transaction: whatever was written is taken back if a later step fails.
  const undo: (() => Promise<unknown>)[] = [];
  try {
    await companies().insertOne(company);
    undo.push(() => companies().deleteOne({ id }));
    await templates.insertOne({ ...templateFields, org: id, assignedUserIds: [], createdAt: now, updatedAt: now });
    undo.push(() => templates.deleteMany({ org: id }));
    await paidDaysTemplates().insertOne(paidDays);
    undo.push(() => paidDaysTemplates().deleteMany({ org: id }));
    await statutorySettings().insertOne({ org: id, tds: { enabled: true, defaultRegime: 'new' }, updatedAt: now } as never);
    undo.push(() => statutorySettings().deleteMany({ org: id }));
    await suwi.insertOne({
      org: id, enabled: true, monthlyBudgetUsd: 25, updatedAt: now, updatedByUserId: input.by,
      levels: { requests: 'act', attendance: 'act', people: 'act', payroll: 'act', claims: 'act', performance: 'act', connect: 'act', settings: 'act' },
    });
    undo.push(() => suwi.deleteMany({ org: id }));
    await users().insertOne(admin);
    undo.push(() => users().deleteOne({ userId: admin.userId }));
  } catch (error) {
    for (const step of undo.reverse()) await step().catch(() => undefined);
    throw error;
  }
  return { id, name, admin: { userId: admin.userId, name: adminName, email: adminEmail }, template: String(templateFields.name ?? '') };
}

/** Every company set up this way, newest first: the record to end their access from. */
export async function payrollTrialCompanies() {
  const rows = await companies()
    .find({ 'trial.kind': 'payroll' }, { projection: { _id: 0, id: 1, name: 1, trial: 1, emailAllowed: 1, fixedSignInCode: 1, features: 1 } })
    .sort({ 'trial.createdAt': -1 })
    .toArray();
  return Promise.all(
    rows.map(async (row) => ({
      id: row.id,
      name: row.name,
      contact: row.trial!.contact,
      createdAt: row.trial!.createdAt,
      endedAt: row.trial!.endedAt ?? null,
      note: row.trial!.note ?? '',
      on: row.features?.payrollFromSheet === true,
      emailAllowed: row.emailAllowed === true,
      fixedCode: row.fixedSignInCode === true,
      accounts: await users().countDocuments({ org: row.id, lifecycleStatus: { $nin: ['offboarded', 'terminated'] } }),
    })),
  );
}
