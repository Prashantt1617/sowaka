/**
 * Payroll from one sheet (features.payrollFromSheet, the free payroll offer of Dec 2026): HR attaches one
 * spreadsheet, one row per person with their details, their monthly salary (as on their last payslip) and this
 * month's paid days, and Suwi does the rest on ONE card:
 *
 *  1. the people are added (or updated) through People › Import, bank details included where the sheet has them;
 *  2. everyone without a salary gets one, from the salary register reader (components, templates, CTC);
 *  3. the month's DRAFT run is made with the sheet's paid days, overtime and income tax (where a cell has it),
 *     and each Reimbursement amount as an approved claim, so it is paid back untaxed;
 *  4. each person just added is emailed how to get the app and sign in.
 *
 * Nothing is paid: the draft is checked and submitted on Payroll Runs as for any company. The same sheet with
 * next month's paid days makes next month's draft (people already there keep their salary).
 */
import { companies, payrollRuns, reimbursementClaims, salaryStructures, taxDeclarations, users } from '../config/db';
import { logger } from '../utils/logger';
import { applyImport, previewImport, type ImportPlan } from './employeeImport.service';
import { orgEmailAllowedNow } from './email-orgs';
import { layout, sendLifecycleEmail } from './lifecycle/emails';
import { payrollPeriodRange } from './payroll-inputs.service';
import {
  applySalaryRegister, OVERTIME, planSalaryRegister, readRegister, registerRunInputs, REIMBURSEMENT, runFromRegister,
  salaryMatches, SalaryRegisterError, type PlanPerson, type RegisterRead, type SalaryRegisterPlan,
} from './salaryRegister.service';
import { statutorySettingsFor } from './statutorySettings.service';
import { fyOf } from '../shared/payroll/tds';

type Row = Record<string, string>;

export class PayrollFromSheetError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Reserved for tests and examples (RFC 2606): never mailed, so a demo sheet bounces nothing. */
const TEST_DOMAIN = /\.(test|example|invalid|localhost)$/i;
const idKey = (v: unknown) => String(v ?? '').trim().toLowerCase();

/** The switch, and the company's name for the emails. */
export async function payrollFromSheetOn(org: string): Promise<{ on: boolean; name: string }> {
  const c = await companies().findOne({ id: org }, { projection: { _id: 0, name: 1, features: 1 } });
  return { on: c?.features?.payrollFromSheet === true, name: c?.name ?? '' };
}

async function requireOn(org: string) {
  const s = await payrollFromSheetOn(org);
  if (!s.on) throw new PayrollFromSheetError(403, 'Payroll from a sheet is not switched on for this company');
  return s;
}

/** The sheet's month: its Month column, else the month of `today`. */
function monthOf(rows: Row[], today: string): string | undefined {
  try { return readRegister(rows).period; } catch (e) {
    if (e instanceof SalaryRegisterError && /Which month/.test(e.message)) return today.slice(0, 7);
    throw e;
  }
}

/** The columns the salary side reads (pay, days, month, tax): left out of the People import, which would misread "Paid Days" as a template. */
function payColumns(read: RegisterRead): Record<string, string> {
  const keep = new Set(['Employee ID', 'name', 'work state', 'not used']);
  return Object.fromEntries(read.columns.filter((c) => !keep.has(c.readAs)).map((c) => [c.header, '']));
}

/**
 * Everyone's salary from the sheet, worked out over the whole sheet (so the templates are the same month after
 * month and are reused, not copied), and who it changes: `set` have none yet (new people included), `changed`
 * have another one (a raise: a revision from the month's first day, earlier days stay on the old salary), `same`
 * already have this one.
 */
async function salaryGroups(adminUserId: string, org: string, rows: Row[], month: string, ids: Set<string>, extraRoll: { userId: string; name: string; employeeId: string }[]) {
  if (!ids.size) return { plan: null, set: [] as PlanPerson[], changed: [] as PlanPerson[], same: [] as PlanPerson[] };
  const plan = await planSalaryRegister(adminUserId, rows, { month, extraRoll, onlyIds: ids, reuseSame: true });
  const current = new Map((await salaryStructures().find({ org, status: 'active', userId: { $in: plan.people.map((p) => p.userId) } }).toArray()).map((x) => [x.userId, x]));
  const set: PlanPerson[] = [], changed: PlanPerson[] = [], same: PlanPerson[] = [];
  for (const p of plan.people) {
    const now = current.get(p.userId);
    if (!now?.salaryTemplateCode) set.push(p);
    else if (await salaryMatches(adminUserId, p, now)) same.push(p);
    else changed.push(p);
  }
  return { plan, set, changed, same };
}

/** The plan cut to some people: only the templates they are on. */
const planFor = (plan: SalaryRegisterPlan, people: PlanPerson[]) => ({ components: plan.components, templates: plan.templates.filter((t) => people.some((p) => p.templateCode === t.code)), people });

export interface SheetPlan {
  period: string;
  periodFrom: string;
  periodTo: string;
  /** The import's preview, stored: Confirm applies exactly this. */
  importId: string;
  import: Pick<ImportPlan, 'unchanged' | 'notes' | 'accountLimit'> & { newPeople: number; updated: number; notImported: { row: number; why: string }[]; skippedCells: { row: number; who: string; column: string; why: string }[] };
  salaries: Pick<SalaryRegisterPlan, 'rules' | 'templates' | 'components'> & { people: number; changed: number; keepTheirs: number };
  /** People whose salary and TDS so far this financial year come from the sheet (a company new to Sowaka mid-year). */
  yearSoFar: number;
  run: { status: string } | null;
  paidDays: { fullMonth: number; withLop: number };
  overtime: { people: number; rupees: number };
  reimbursement: { people: number; rupees: number };
  incomeTax: { typed: number; worked: number };
  /** New people with a work email: they are emailed their sign-in. */
  invites: number;
  emailAllowed: boolean;
  table: { row: number; employeeId: string; name: string; result: string; template: string; monthlyFixedPaise: number; paidDays: number; overtime: number; reimbursement: number }[];
}

/** What the card would do. Stores the import preview (as the Import page's upload does); saves nothing else. */
export async function planPayrollFromSheet(adminUserId: string, input: { rows: Row[]; fileName: string; today: string }): Promise<SheetPlan> {
  const admin = await users().findOne({ userId: adminUserId }, { projection: { _id: 0, org: 1 } });
  const org = admin?.org;
  if (!org) throw new PayrollFromSheetError(403, 'No company');
  await requireOn(org);
  const rows = input.rows;
  const month = monthOf(rows, input.today);
  if (!month) throw new PayrollFromSheetError(400, 'Which month is this sheet for? Add a Month column (e.g. Dec-2026).');
  const read = readRegister(rows, { month });
  const range = await payrollPeriodRange(org, month);
  const days = Math.round((range.end.getTime() - range.start.getTime()) / 86_400_000) + 1;
  const reg = days === read.monthDays ? read : readRegister(rows, { month, monthDays: days });

  // 1. People, as People › Import reads the sheet (pay columns left to the salary side).
  const preview = await previewImport(adminUserId, { fileName: input.fileName, rows, mapping: payColumns(reg) });
  const newRows = new Set(preview.rows.filter((r) => r.status === 'new').map((r) => r.row));
  const roll = await users().find({ org, lifecycleStatus: { $nin: ['offboarded', 'terminated'] } }, { projection: { _id: 0, userId: 1, employeeId: 1 } }).toArray();
  const onRoll = new Map(roll.filter((u) => u.employeeId).map((u) => [idKey(u.employeeId), u.userId]));

  // 2. Salaries: new people count as on the roll already.
  const ids = new Set(reg.people.filter((p) => onRoll.has(idKey(p.employeeId)) || newRows.has(p.row)).map((p) => idKey(p.employeeId)));
  const extraRoll = reg.people.filter((p) => newRows.has(p.row) && !onRoll.has(idKey(p.employeeId))).map((p) => ({ userId: `new:${idKey(p.employeeId)}`, name: p.name, employeeId: p.employeeId }));
  const groups = await salaryGroups(adminUserId, org, rows, month, ids, extraRoll);
  const salaryPlan = groups.plan;
  const touched = [...groups.set, ...groups.changed];
  const tplName = (code: string) => salaryPlan?.templates.find((t) => t.code === code)?.name ?? '';
  const tplOf = new Map<string, string>([
    ...groups.set.map((p) => [idKey(p.employeeId), tplName(p.templateCode)] as [string, string]),
    ...groups.changed.map((p) => [idKey(p.employeeId), `${tplName(p.templateCode)} (new salary)`] as [string, string]),
    ...groups.same.map((p) => [idKey(p.employeeId), 'keeps their salary'] as [string, string]),
  ]);

  const oneTime = (p: RegisterRead['people'][number], re: RegExp) => Object.entries(p.oneTime).filter(([l]) => re.test(l.toLowerCase())).reduce((t, [, v]) => t + v, 0);
  const statusOf = new Map(preview.rows.map((r) => [r.row, r.status]));
  const run = await payrollRuns().findOne({ org, period: month, status: { $ne: 'rejected' } }, { projection: { status: 1 } });
  const emailCol = Object.keys(rows[0] ?? {}).find((h) => preview.columns.some((c) => c.field === 'email' && c.from === h.trim()));
  // Addresses reserved for tests and examples are never mailed (TEST_DOMAIN), so they are not counted either.
  const invites = emailCol ? rows.filter((r) => newRows.has(Number(r.__row)) && /^\S+@\S+\.\S+$/.test(String(r[emailCol] ?? '').trim()) && !TEST_DOMAIN.test(String(r[emailCol]).trim())).length : 0;
  const STATUS: Record<string, string> = { new: 'New employee', updated: 'Updated', unchanged: 'Already here', 'not imported': 'Not added' };
  return {
    period: month,
    periodFrom: range.start.toISOString().slice(0, 10),
    periodTo: range.end.toISOString().slice(0, 10),
    importId: preview.importId,
    import: {
      newPeople: newRows.size, updated: preview.rows.filter((r) => r.status === 'updated').length, unchanged: preview.unchanged,
      notImported: preview.errors.filter((e) => e.row > 0).map((e) => ({ row: e.row, why: e.message })),
      skippedCells: preview.skippedCells.map((c) => ({ row: c.row, who: c.name, column: c.column || c.label, why: c.message })),
      notes: preview.notes, accountLimit: preview.accountLimit,
    },
    salaries: {
      rules: touched.length ? salaryPlan?.rules ?? [] : [], templates: salaryPlan ? planFor(salaryPlan, touched).templates : [],
      components: touched.length ? salaryPlan?.components ?? [] : [], people: groups.set.length, changed: groups.changed.length, keepTheirs: groups.same.length,
    },
    yearSoFar: reg.people.filter((p) => p.ytdGross !== undefined || p.ytdTds !== undefined).length,
    run: run ? { status: run.status } : null,
    paidDays: { fullMonth: reg.people.filter((p) => p.paidDays >= reg.monthDays).length, withLop: reg.people.filter((p) => p.paidDays < reg.monthDays).length },
    overtime: { people: reg.people.filter((p) => oneTime(p, OVERTIME) > 0).length, rupees: reg.people.reduce((t, p) => t + oneTime(p, OVERTIME), 0) },
    reimbursement: { people: reg.people.filter((p) => oneTime(p, REIMBURSEMENT) > 0).length, rupees: reg.people.reduce((t, p) => t + oneTime(p, REIMBURSEMENT), 0) },
    incomeTax: { typed: reg.people.filter((p) => p.incomeTaxGiven).length, worked: reg.people.filter((p) => !p.incomeTaxGiven).length },
    invites,
    emailAllowed: await orgEmailAllowedNow(org),
    table: reg.people.map((p) => ({
      row: p.row, employeeId: p.employeeId, name: p.name, result: STATUS[statusOf.get(p.row) ?? ''] ?? '',
      template: tplOf.get(idKey(p.employeeId)) ?? '',
      monthlyFixedPaise: Math.round(Object.values(p.rates).reduce((a, b) => a + b, 0) * 100), paidDays: p.paidDays,
      overtime: oneTime(p, OVERTIME), reimbursement: oneTime(p, REIMBURSEMENT),
    })),
  };
}

export interface SheetApplied {
  created: number;
  updated: number;
  salaries: number;
  /** People whose salary changed in the sheet: a revision from the month's first day. */
  revised: number;
  /** People whose salary and TDS so far this year were put on their tax declaration. */
  yearSoFar: number;
  templatesCreated: string[];
  claims: number;
  payslips: number;
  runMade: boolean;
  invited: number;
  notInvited: number;
  failed: string[];
}


/** Confirm: the import, the salaries, the claims, the draft run and the sign-in emails, in that order. */
export async function applyPayrollFromSheet(adminUserId: string, input: { rows: Row[]; importId: string; period: string; fileName: string }): Promise<SheetApplied> {
  const admin = await users().findOne({ userId: adminUserId }, { projection: { _id: 0, org: 1 } });
  const org = admin?.org;
  if (!org) throw new PayrollFromSheetError(403, 'No company');
  const { name: company } = await requireOn(org);
  const { rows, period } = input;
  const run = await payrollRuns().findOne({ org, period, status: { $ne: 'rejected' } }, { projection: { status: 1 } });
  if (run && run.status !== 'draft') throw new PayrollFromSheetError(409, `${period}'s run is already ${run.status}: only a draft can be made from the sheet`);
  const failed: string[] = [];
  const before = new Set((await users().find({ org }, { projection: { _id: 0, userId: 1 } }).toArray()).map((u) => u.userId));

  // 1. People.
  const imported = await applyImport(adminUserId, input.importId);
  for (const f of imported.failed) failed.push(`${f.row ? `row ${f.row}: ` : ''}${f.message}`);
  const added = await users().find({ org, userId: { $nin: [...before] } }, { projection: { _id: 0, userId: 1, name: 1, email: 1 } }).toArray();

  // 2. Salaries, for everyone in the sheet who has none.
  const read = readRegister(rows, { month: period });
  const ids = read.people.map((p) => idKey(p.employeeId)).filter(Boolean);
  const roll = await users().find({ org, lifecycleStatus: { $nin: ['offboarded', 'terminated'] } }, { projection: { _id: 0, userId: 1, employeeId: 1 } }).toArray();
  const userOf = new Map(roll.filter((u) => u.employeeId && ids.includes(idKey(u.employeeId))).map((u) => [idKey(u.employeeId), u.userId]));
  let salaries = 0, revised = 0;
  const templatesCreated: string[] = [];
  const groups = await salaryGroups(adminUserId, org, rows, period, new Set(userOf.keys()), []);
  if (groups.plan && (groups.set.length || groups.changed.length)) {
    const from = groups.plan.periodStart;
    for (const [list, revision] of [[groups.set, false], [groups.changed, true]] as [PlanPerson[], boolean][]) {
      if (!list.length) continue;
      const r = await applySalaryRegister(adminUserId, planFor(groups.plan, list), from, { revision });
      if (revision) revised += r.saved; else salaries += r.saved;
      templatesCreated.push(...r.templatesCreated);
      for (const f of r.failed) failed.push(`${f.name}: ${f.message}`);
    }
  }

  // 2b. This financial year before the month, where the sheet has it: on the person's tax declaration as earlier
  // salary and TDS, which the TDS engine adds to the year's income and takes off the tax still to deduct.
  let yearSoFar = 0;
  const { fy } = fyOf(period);
  const regime = (await statutorySettingsFor(org)).tds?.defaultRegime ?? 'new';
  for (const p of read.people) {
    const userId = userOf.get(idKey(p.employeeId));
    if (!userId || (p.ytdGross === undefined && p.ytdTds === undefined)) continue;
    await taxDeclarations().updateOne({ org, userId, fy }, {
      $set: {
        ...(p.ytdGross !== undefined ? { 'declarations.previousEmployerSalaryPaise': Math.round(p.ytdGross * 100) } : {}),
        ...(p.ytdTds !== undefined ? { 'declarations.previousEmployerTdsPaise': Math.round(p.ytdTds * 100) } : {}),
        updatedAt: new Date(), updatedByUserId: adminUserId,
      },
      $setOnInsert: { org, userId, fy, regime, proofs: 'none' },
    } as never, { upsert: true });
    yearSoFar += 1;
  }

  // 3. Reimbursements as approved claims in the month (one per person and month, kept in step with the sheet).
  const range = await payrollPeriodRange(org, period);
  const now = new Date();
  let claims = 0;
  for (const p of read.people) {
    const userId = userOf.get(idKey(p.employeeId));
    if (!userId) continue;
    const amount = Object.entries(p.oneTime).filter(([l]) => REIMBURSEMENT.test(l.toLowerCase())).reduce((t, [, v]) => t + v, 0);
    const mine = { userId, 'fromSheet.period': period, status: 'approved' } as never;
    if (amount > 0) {
      await reimbursementClaims().updateOne(mine, {
        $set: { amount, updatedAt: now, note: `From the payroll sheet (${input.fileName})` },
        $setOnInsert: { userId, expenseDate: range.start, category: 'reimbursement', status: 'approved', decidedByUserId: adminUserId, decidedByRole: 'admin', decidedAt: now, createdAt: now, fromSheet: { period } },
      } as never, { upsert: true });
      claims += 1;
    } else await reimbursementClaims().deleteOne(mine);
  }

  // 4. The draft run: paid days as loss of pay, overtime, and income tax where the sheet has it.
  const inputs = await registerRunInputs(adminUserId, rows, { month: period, withOvertime: true, blankTaxUntyped: true });
  let payslips = 0, runMade = false;
  if (inputs.people) {
    const r = await runFromRegister(adminUserId, { period, lopDays: inputs.lopDays, incomeTaxPaise: inputs.incomeTaxPaise, overtimePaise: inputs.overtimePaise });
    payslips = r.payslips; runMade = r.made;
  } else failed.push('No one in the sheet has a salary, so no draft run was made');

  // 5. Sign-in emails to the people just added.
  let invited = 0, notInvited = 0;
  if (await orgEmailAllowedNow(org)) {
    for (const person of added) {
      if (!person.email || TEST_DOMAIN.test(person.email)) { notInvited += 1; continue; }
      const mail = signInEmail(company, { name: person.name ?? '', email: person.email });
      if (await sendLifecycleEmail(org, person.email, mail.subject, mail.html)) invited += 1; else notInvited += 1;
    }
  } else notInvited = added.length;
  logger.info('Payroll from a sheet', { org, period, created: imported.created, salaries, revised, yearSoFar, claims, payslips, invited, notInvited });
  return { created: imported.created, updated: imported.updated, salaries, revised, yearSoFar, templatesCreated, claims, payslips, runMade, invited, notInvited, failed };
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || 'there';

/** The email each new person gets: their company runs payroll on Sowaka, how to get the app and sign in. */
export function signInEmail(company: string, person: { name: string; email: string }) {
  const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const para = (html: string) => `<p style="margin:0 0 14px">${html}</p>`;
  const name = company || 'Your company';
  return {
    subject: `Your payslips from ${name} are on Sowaka`,
    html: layout(
      name,
      para(`Hi ${esc(firstName(person.name))},`)
        + para(`${esc(name)} now runs payroll on Sowaka. Your payslips, salary details and tax are in the Sowaka app.`)
        + para(
          '<b>To sign in:</b><br />'
            + '1. Get the Sowaka app with the button below.<br />'
            + `2. Sign in with your work email: <b>${esc(person.email)}</b>. We'll email you a sign-in code each time; there's no password to remember.<br />`
            + '3. Open Payroll to see your pay.',
        ),
      { label: 'Get the Sowaka app', url: 'https://go.getsowaka.com/open' },
    ),
  };
}

export const payrollSheetPlural = plural;
