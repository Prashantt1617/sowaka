/**
 * A company set up by us for Secret Santa alone (the free offer, Dec 2026):
 * the company, its default shift template, the Games tab with Secret Santa on,
 * and one dashboard admin. HR does the rest from the dashboard (budget, dates,
 * the sheet of people). Sowaka's own branding: such a company has no logo of
 * its own in the app. Each one is marked `trial`, so they can all be listed
 * and their access ended later.
 *
 * Called from scripts/secret-santa.ts. A production change: ask first.
 */
import { randomUUID } from 'node:crypto';
import { appPages, companies, gameCatalog, getDb, users } from '../config/db';
import type { Company } from '../models/company.model';
import type { User } from '../models/user.model';
import { SANTA_GAME_KEY } from './secret-santa-rules';

/** The company whose default shift template and app-update rule a new one starts from. */
const MODEL_ORG = 'sowakahq';
/** A tournament's own page, and trial copies of games: never on a new company's list. */
const NOT_FOR_A_NEW_COMPANY = (key: string) => key === 'diwali-cup' || key.endsWith('-test');

export interface SantaCompanyInput {
  id: string;
  name: string;
  admin: { name: string; email: string; phone?: string };
  note?: string;
  /** Every account there may also sign in with 123456 (companies.fixedSignInCode). */
  fixedCode?: boolean;
  by: string;
}

export async function createSantaCompany(input: SantaCompanyInput, now = new Date()) {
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
  const [model, modelTemplate, catalog] = await Promise.all([
    companies().findOne({ id: MODEL_ORG }, { projection: { _id: 0, appUpdate: 1 } }),
    templates.findOne({ org: MODEL_ORG, isDefault: true, active: true }),
    gameCatalog().find({ active: true, kind: 'web' }, { projection: { _id: 0, key: 1, order: 1 } }).sort({ order: 1 }).toArray(),
  ]);
  if (!modelTemplate) throw new Error(`${MODEL_ORG} has no default shift template to start from`);
  const games = [...new Set([...catalog.map((game) => game.key).filter((key) => !NOT_FOR_A_NEW_COMPANY(key)), SANTA_GAME_KEY])];

  const company = {
    id,
    name,
    createdAt: now,
    updatedAt: now,
    enabledTabs: ['connect', 'team', 'actions', 'games'],
    enabledGames: games,
    ...(model?.appUpdate ? { appUpdate: model.appUpdate } : {}),
    features: { secretSanta: true, secretSantaPeople: true, sowakaLogo: true },
    emailAllowed: true,
    ...(input.fixedCode ? { fixedSignInCode: true } : {}),
    trial: {
      kind: 'secret-santa' as const,
      createdAt: now,
      createdBy: input.by,
      contact: { name: adminName, email: adminEmail, ...(input.admin.phone ? { phone: input.admin.phone.trim() } : {}) },
      ...(input.note ? { note: input.note.trim() } : {}),
    },
  } as unknown as Company;
  const { _id: _unused, ...templateFields } = modelTemplate;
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

  // Nothing here is one transaction: whatever was written is taken back if a later step fails.
  const undo: (() => Promise<unknown>)[] = [];
  try {
    await companies().insertOne(company);
    undo.push(() => companies().deleteOne({ id }));
    await templates.insertOne({ ...templateFields, org: id, assignedUserIds: [], createdAt: now, updatedAt: now });
    undo.push(() => templates.deleteMany({ org: id }));
    await users().insertOne(admin);
    undo.push(() => users().deleteOne({ userId: admin.userId }));
    // The Games tab's page, where the poster is drawn.
    await appPages().updateOne({ key: 'games-home' }, { $addToSet: { enabledOrgs: id } });
  } catch (error) {
    for (const step of undo.reverse()) await step().catch(() => undefined);
    throw error;
  }
  return { id, name, admin: { userId: admin.userId, name: adminName, email: adminEmail }, games, template: String(templateFields.name ?? '') };
}

/** Every company set up this way, newest first: the record to end their access from. */
export async function santaCompanies() {
  const rows = await companies()
    .find({ 'trial.kind': 'secret-santa' }, { projection: { _id: 0, id: 1, name: 1, trial: 1, emailAllowed: 1, fixedSignInCode: 1, features: 1 } })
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
      on: row.features?.secretSanta === true,
      emailAllowed: row.emailAllowed === true,
      fixedCode: row.fixedSignInCode === true,
      accounts: await users().countDocuments({ org: row.id, lifecycleStatus: { $nin: ['offboarded', 'terminated'] } }),
    })),
  );
}
