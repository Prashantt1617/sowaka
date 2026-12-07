/**
 * Setup › Setup tracker (see setupTracker.model.ts): what still needs an answer
 * about a company's people, and how each part of its setup stands.
 *
 * The list is worked out from the company's data on every read, plus the
 * questions Sowaka stored. An answer is applied at once through the services
 * the employee profile uses (details, reporting manager, bank details,
 * documents), so it shows on the person's Activity like any other change.
 * Dashboard admins only.
 */
import {
  companies, employeePaymentDetails, holidays, kpiAssignments, kpiTemplates, leaveBalanceAdjustments, lifecycleTemplates,
  salaryStructures, salaryTemplates, setupItems, shiftTemplates, users,
} from '../config/db';
import type { SetupAnswer, SetupAreaState, SetupField, SetupGroup, SetupItemDef, SetupMode, SetupStatus } from '../models/setupTracker.model';
import type { User } from '../models/user.model';
import { AdminError, EMPLOYEE_DOCUMENT_TYPES, addEmployeeDocument, createEmployeeForAdmin, updateEmployeeDetailsForAdmin } from './admin.service';
import { currentPeriodFor } from './cycle';
import { logActivity, withActivityVia } from './employee-activity.service';
import { setPaymentDetails } from './employeePayment.service';
import { hasPayrollAccess } from './payrollAccess.service';
import { assignManager } from './reporting.service';

const GROUPS: { key: SetupGroup; name: string }[] = [
  { key: 'managers', name: 'Managers' },
  { key: 'details', name: 'Missing details' },
  { key: 'names', name: 'Names and spelling' },
  { key: 'departments', name: 'Departments' },
  { key: 'bank', name: 'Bank and PF' },
  { key: 'documents', name: 'Documents' },
  { key: 'other', name: 'Other' },
];
const MODES: SetupMode[] = ['confirm', 'suggest', 'choose', 'fill', 'manager', 'merge', 'upload', 'ask'];
const FIELD_LABEL: Record<SetupField, string> = {
  name: 'Name', email: 'Work email', personalEmail: 'Personal email', employeeId: 'Employee ID', phone: 'Mobile', gender: 'Gender',
  birthday: 'Date of birth', designation: 'Designation', department: 'Department', location: 'Work location', state: 'State',
  accountNumber: 'Account number', ifsc: 'IFSC', pan: 'PAN', uan: 'UAN',
};
const BANK_FIELDS = new Set<SetupField>(['accountNumber', 'ifsc', 'pan', 'uan']);
const KEY_RE = /^[a-zA-Z0-9._-]{1,120}$/;

type Admin = User & { org: string };

async function requireAdmin(adminUserId: string): Promise<Admin> {
  const admin = await users().findOne({ userId: adminUserId });
  if (!admin?.org) throw new AdminError(403, 'No organisation on this account');
  if (admin.dashboardAdmin !== true) throw new AdminError(403, 'Only a dashboard admin can open the setup tracker');
  // A company feature: off unless Sowaka switched it on for this company (companies.features.setupTracker).
  const company = await companies().findOne({ id: admin.org }, { projection: { _id: 0, features: 1 } });
  if (company?.features?.setupTracker !== true) throw new AdminError(403, 'The setup tracker is not switched on for this company');
  return admin as Admin;
}

const isActive = (p: User) => p.lifecycleStatus !== 'offboarded' && p.lifecycleStatus !== 'terminated';
const blank = (v: unknown) => v === undefined || v === null || String(v).trim() === '';
const dmy = (d?: Date | null) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const sub = (p: User) => [p.employeeId, p.designation].filter(Boolean).join(' · ');

// —— The checks: worked out from the data, never stored until answered ——

/** "ADITYA SINGH" as "Aditya Singh"; short all-capital words (HR, IT) are left alone. */
const titleCase = (s: string) => s.split(/\s+/).map((w) => (w.length <= 2 ? w : w[0].toUpperCase() + w.slice(1).toLowerCase())).join(' ');
const shouting = (name: string) => /[A-Z]/.test(name) && name === name.toUpperCase() && name.replace(/[^A-Za-z]/g, '').length > 4;
/** A name as compared: its words, lower case, singular, without "and", "of", "the". */
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !['and', 'of', 'the'].includes(w)).map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w));

/** Pairs of names that may be one thing: the same words, or (departments only) one's words all inside the other's. */
function lookAlikes(counts: Map<string, number>, allowInside: boolean): [string, string][] {
  const names = [...counts.keys()].sort((a, b) => a.localeCompare(b));
  const out: [string, string][] = [];
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const a = new Set(words(names[i])), b = new Set(words(names[j]));
      if (!a.size || !b.size) continue;
      const [small, big] = a.size <= b.size ? [a, b] : [b, a];
      const inside = [...small].every((w) => big.has(w));
      if (inside && (small.size === big.size || allowInside)) out.push([names[i], names[j]]);
    }
  }
  return out.slice(0, 12);
}

const FILL: { field: SetupField; ask: string; valueType?: 'date' | 'select'; options?: string[] }[] = [
  { field: 'employeeId', ask: 'Add their employee ID' },
  { field: 'phone', ask: 'Add their mobile number' },
  { field: 'gender', ask: 'Add their gender', valueType: 'select', options: ['Male', 'Female', 'Other'] },
  { field: 'birthday', ask: 'Add their date of birth', valueType: 'date' },
  { field: 'designation', ask: 'Add their designation' },
  { field: 'department', ask: 'Add their department' },
  { field: 'location', ask: 'Add their work location' },
];
const BANK_FILL: { field: SetupField; ask: string }[] = [
  { field: 'accountNumber', ask: 'Add their bank account number' },
  { field: 'ifsc', ask: 'Add their IFSC' },
  { field: 'pan', ask: 'Add their PAN' },
  { field: 'uan', ask: 'Add their UAN' },
];
const DOC_CHECKS = ['ID proof', 'Offer letter'];

async function checks(org: string, people: User[], payroll: boolean): Promise<SetupItemDef[]> {
  const out: SetupItemDef[] = [];
  for (const p of people) {
    if (!p.managerUserId) out.push({ key: `auto.manager.${p.userId}`, group: 'managers', userId: p.userId, who: p.name, ask: 'Who is their manager?', mode: 'manager' });
    for (const f of FILL) {
      if (blank((p as unknown as Record<string, unknown>)[f.field])) out.push({ key: `auto.${f.field}.${p.userId}`, group: 'details', userId: p.userId, who: p.name, ask: f.ask, mode: 'fill', field: f.field, valueType: f.valueType ?? 'text', options: f.options });
    }
    if (shouting(p.name)) out.push({ key: `auto.caps.${p.userId}`, group: 'names', userId: p.userId, who: p.name, ask: `Show the name as "${titleCase(p.name)}"?`, mode: 'suggest', field: 'name', suggest: titleCase(p.name) });
    for (const type of DOC_CHECKS) {
      if (!(p.documents ?? []).some((d) => d.type === type)) out.push({ key: `auto.doc.${type.toLowerCase().replace(/\s+/g, '-')}.${p.userId}`, group: 'documents', userId: p.userId, who: p.name, ask: `Add their ${type === 'ID proof' ? 'ID proof' : type.toLowerCase()}`, mode: 'upload', docType: type });
    }
  }
  for (const [field, label, allowInside] of [['department', 'department', true], ['designation', 'designation', false]] as const) {
    const counts = new Map<string, number>();
    for (const p of people) { const v = String(p[field] ?? '').trim(); if (v) counts.set(v, (counts.get(v) ?? 0) + 1); }
    for (const [a, b] of lookAlikes(counts, allowInside)) {
      out.push({
        key: `auto.same.${field}.${words(a).join('-')}.${words(b).join('-')}`.slice(0, 120), group: field === 'department' ? 'departments' : 'names',
        who: `${a} · ${b}`, ask: `Same ${label}?`, now: `${a}: ${counts.get(a)} · ${b}: ${counts.get(b)}`, mode: 'merge', field, options: [a, b],
      });
    }
  }
  if (payroll) {
    const rows = new Map((await employeePaymentDetails().find({ org }, { projection: { _id: 0, userId: 1, accountNumber: 1, ifsc: 1, pan: 1, uan: 1, payMode: 1 } }).toArray()).map((d) => [d.userId, d]));
    for (const p of people) {
      const d = rows.get(p.userId);
      // Paid by cheque or cash: no account to ask for.
      const noAccount = d?.payMode && d.payMode !== 'bank_transfer';
      for (const f of BANK_FILL) {
        if (noAccount && (f.field === 'accountNumber' || f.field === 'ifsc')) continue;
        if (!d?.[f.field as 'accountNumber' | 'ifsc' | 'pan' | 'uan']) out.push({ key: `auto.${f.field}.${p.userId}`, group: 'bank', userId: p.userId, who: p.name, ask: f.ask, mode: 'fill', field: f.field, valueType: 'text' });
      }
    }
  }
  return out;
}

// —— The list ——

export interface SetupItemView extends SetupItemDef {
  id: string;
  sub: string;
  source: 'auto' | 'sowaka';
  status: SetupStatus;
  answer?: { text: string; at: string; by: string };
}

async function build(admin: Admin) {
  const org = admin.org;
  const payroll = hasPayrollAccess(admin);
  const [everyone, stored] = await Promise.all([
    users().find({ org }, { projection: { profilePhotoUrl: 0, faceId: 0 } }).toArray(),
    setupItems().find({ org }).toArray(),
  ]);
  // A service account (hiddenFromDirectory, e.g. Sowaka's own support login) is nobody's colleague: never asked about, never counted.
  const people = everyone.filter((p) => isActive(p) && p.hiddenFromDirectory !== true);
  const byId = new Map(people.map((p) => [p.userId, p]));
  const auto = await checks(org, people, payroll);
  const storedByKey = new Map(stored.map((s) => [s.key, s]));
  const items: SetupItemView[] = [];
  // Only the question's own fields: a stored row also carries the company and its database id.
  const view = (d: SetupItemDef, source: 'auto' | 'sowaka', status: SetupStatus, answer?: SetupAnswer): SetupItemView => ({
    key: d.key, group: d.group, who: d.who, ask: d.ask, mode: d.mode,
    ...(d.userId ? { userId: d.userId } : {}), ...(d.now ? { now: d.now } : {}), ...(d.hint ? { hint: d.hint } : {}), ...(d.field ? { field: d.field } : {}),
    ...(d.valueType ? { valueType: d.valueType } : {}), ...(d.options ? { options: d.options } : {}), ...(d.suggest ? { suggest: d.suggest } : {}), ...(d.docType ? { docType: d.docType } : {}),
    id: d.key, sub: d.userId && byId.has(d.userId) ? sub(byId.get(d.userId)!) : '', source, status,
    ...(answer ? { answer: { text: answer.text, at: new Date(answer.at).toISOString(), by: answer.byName } } : {}),
  });
  // What one of Sowaka's questions already asks about a person (their manager, a field, a document) is not asked twice.
  const about = (d: SetupItemDef) => `${d.userId}:${d.mode === 'manager' ? 'manager' : d.mode === 'upload' ? `doc:${d.docType}` : d.field ?? ''}`;
  const asked = new Set(stored.filter((s) => s.source === 'sowaka' && s.userId).map(about));
  const autoKeys = new Set<string>();
  for (const def of auto) {
    if (def.userId && asked.has(about(def))) continue;
    autoKeys.add(def.key);
    const s = storedByKey.get(def.key);
    // Fixed once and missing again (a manager removed since): it is asked again.
    const again = s?.status === 'done' && s.answer?.applied === true;
    items.push(view(def, 'auto', !s || again ? 'open' : s.status, !s || again ? undefined : s.answer));
  }
  for (const s of stored) {
    if (autoKeys.has(s.key)) continue;
    // An automatic one answered earlier, now covered by one of Sowaka's questions about the same thing: only Sowaka's shows.
    if (s.source === 'auto' && s.userId && asked.has(about(s))) continue;
    // A check that no longer fails shows only as done (what was answered); never as an open or skipped line.
    if (s.source === 'auto' && s.status !== 'done') continue;
    if (BANK_FIELDS.has(s.field as SetupField) && !payroll) continue;
    if (s.userId && !byId.has(s.userId)) continue;
    items.push(view(s, s.source, s.status, s.answer));
  }
  const order = new Map(GROUPS.map((g, i) => [g.key, i]));
  items.sort((a, b) => (order.get(a.group)! - order.get(b.group)!) || a.who.localeCompare(b.who) || a.ask.localeCompare(b.ask));
  return { org, payroll, people, items, storedByKey };
}

export async function setupTracker(adminUserId: string) {
  const admin = await requireAdmin(adminUserId);
  const { org, payroll, people, items } = await build(admin);
  const uniq = (f: 'department' | 'designation') => [...new Set(people.map((p) => String(p[f] ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  return {
    totals: { open: items.filter((i) => i.status === 'open').length, done: items.filter((i) => i.status === 'done').length, skipped: items.filter((i) => i.status === 'skipped').length },
    groups: GROUPS.map((g) => ({ ...g, open: items.filter((i) => i.group === g.key && i.status === 'open').length, total: items.filter((i) => i.group === g.key).length })).filter((g) => g.total > 0),
    items,
    people: people.map((p) => ({ userId: p.userId, name: p.name, employeeId: p.employeeId ?? '' })).sort((a, b) => a.name.localeCompare(b.name)),
    lists: { department: uniq('department'), designation: uniq('designation') },
    documentTypes: [...EMPLOYEE_DOCUMENT_TYPES],
    status: await setupStatus(org, people, payroll),
  };
}

// —— Answers ——

export interface SetupAnswerInput { action?: unknown; value?: unknown; person?: unknown }

const clean = (v: unknown, max = 160) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Writes one value on one person, the way their profile would. */
async function applyField(admin: Admin, userId: string, field: SetupField, raw: string): Promise<string> {
  const value = clean(raw);
  if (!value) throw new AdminError(400, 'Type a value first');
  if (field === 'birthday' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new AdminError(400, 'Pick a date');
  if ((field === 'email' || field === 'personalEmail') && !/^\S+@\S+\.\S+$/.test(value)) throw new AdminError(400, 'That email does not look right');
  if (BANK_FIELDS.has(field)) {
    await setPaymentDetails(admin.userId, userId, { [field]: value });
    return `${FIELD_LABEL[field]} added`;
  }
  if (field === 'state' || field === 'personalEmail') {
    const person = await users().findOne({ userId, org: admin.org });
    if (!person) throw new AdminError(404, 'Employee not found');
    const to = field === 'personalEmail' ? value.toLowerCase() : value;
    await users().updateOne({ userId, org: admin.org }, { $set: { [field]: to, updatedAt: new Date() } });
    void logActivity({ org: admin.org, userId, byUserId: admin.userId, kind: 'details', title: `${FIELD_LABEL[field]} changed`, changes: [{ field, label: FIELD_LABEL[field], from: String(person[field] ?? ''), to }] });
    return `${FIELD_LABEL[field]}: ${to}`;
  }
  await updateEmployeeDetailsForAdmin(admin.userId, userId, { [field === 'phone' ? 'mobile' : field]: value });
  return `${FIELD_LABEL[field]}: ${field === 'birthday' ? dmy(new Date(`${value}T00:00:00Z`)) : value}`;
}

async function apply(admin: Admin, def: SetupItemDef, input: SetupAnswerInput, people: User[]): Promise<{ text: string; applied: boolean; value?: string }> {
  const action = clean(input.action, 20);
  const value = clean(input.value);
  const needUser = () => { if (!def.userId) throw new AdminError(400, 'This question is not about one person'); return def.userId; };
  const set = async () => ({ text: await applyField(admin, needUser(), def.field!, value), applied: true, value });
  switch (def.mode) {
    case 'confirm':
      if (action === 'yes') return { text: 'Yes', applied: false };
      if (action === 'set' && def.field) return set();
      break;
    case 'suggest':
      if (action === 'yes' && def.field && def.suggest) return { text: await applyField(admin, needUser(), def.field, def.suggest), applied: true, value: def.suggest };
      if (action === 'no') return { text: 'Kept as it is', applied: false };
      if (action === 'set' && def.field) return set();
      break;
    case 'choose':
      if (action === 'set' && def.field) return set();
      if (action === 'set' && value) return { text: value, applied: false, value };
      break;
    case 'fill':
      if (action === 'set' && def.field) return set();
      if (action === 'none') return { text: 'Not available', applied: false };
      break;
    case 'ask':
      if (action === 'yes' || action === 'no') return { text: (action === 'yes' ? 'Yes' : 'No') + (value ? `: ${value}` : ''), applied: false, value };
      break;
    case 'upload':
      if (action === 'none') return { text: 'Not available', applied: false };
      break;
    case 'manager': {
      const userId = needUser();
      if (action === 'none') return { text: 'No manager', applied: false };
      if (action === 'set') {
        const manager = people.find((p) => p.userId === value);
        if (!manager) throw new AdminError(400, 'Pick someone from the list');
        await assignManager(admin.userId, userId, manager.userId);
        return { text: `Manager: ${manager.name}`, applied: true, value: manager.userId };
      }
      if (action === 'new') {
        const person = (input.person && typeof input.person === 'object' ? input.person : {}) as { name?: unknown; email?: unknown };
        const name = clean(person.name, 120), email = clean(person.email, 160).toLowerCase();
        if (!name || !/^\S+@\S+\.\S+$/.test(email)) throw new AdminError(400, 'Add their name and work email');
        const created = await createEmployeeForAdmin(admin.userId, { name, email });
        await assignManager(admin.userId, userId, created.userId);
        return { text: `Added ${name} as manager`, applied: true, value: created.userId };
      }
      break;
    }
    case 'merge': {
      if (action === 'keep') return { text: 'Kept both', applied: false };
      const [a, b] = def.options ?? [];
      const field = def.field === 'designation' ? 'designation' : 'department';
      if (action === 'set' && (value === a || value === b)) {
        const from = value === a ? b : a;
        const moving = people.filter((p) => String(p[field] ?? '').trim() === from);
        for (const p of moving) await updateEmployeeDetailsForAdmin(admin.userId, p.userId, { [field]: value });
        return { text: `All in ${value}`, applied: true, value };
      }
      break;
    }
  }
  throw new AdminError(400, 'That answer does not fit this question');
}

async function find(admin: Admin, id: string) {
  if (!KEY_RE.test(id)) throw new AdminError(400, 'Invalid item');
  const built = await build(admin);
  const item = built.items.find((i) => i.id === id);
  if (!item) throw new AdminError(404, 'This is no longer on the list');
  return { ...built, item };
}

async function record(admin: Admin, item: SetupItemView, status: SetupStatus, answer: Omit<SetupAnswer, 'at' | 'byUserId' | 'byName'>) {
  const now = new Date();
  const { id: _id, sub: _sub, status: _status, answer: _answer, source, ...def } = item;
  void _id; void _sub; void _status; void _answer;
  await setupItems().updateOne(
    { org: admin.org, key: item.id },
    { $set: { ...def, source, status, answer: { ...answer, at: now, byUserId: admin.userId, byName: admin.name }, updatedAt: now }, $setOnInsert: { org: admin.org, createdAt: now } },
    { upsert: true },
  );
}

/** Yes, no, a value, or skip: applied at once, then the whole list again. */
export function answerSetupItem(adminUserId: string, id: string, input: SetupAnswerInput) {
  return withActivityVia({ via: 'setup' }, async () => {
    const admin = await requireAdmin(adminUserId);
    const { item, people } = await find(admin, id);
    if (clean(input.action, 20) === 'skip') await record(admin, item, 'skipped', { action: 'skip', text: 'Skipped', applied: false });
    else {
      const done = await apply(admin, item, input, people);
      await record(admin, item, 'done', { action: clean(input.action, 20), ...(done.value ? { value: done.value } : {}), text: done.text, applied: done.applied });
    }
    return setupTracker(adminUserId);
  });
}

/** The document for an `upload` item: filed on the person, then the whole list again. */
export function uploadForSetupItem(adminUserId: string, id: string, file: { originalName: string; contentType: string; size: number; bytes: Buffer } | undefined) {
  return withActivityVia({ via: 'setup' }, async () => {
    const admin = await requireAdmin(adminUserId);
    const { item } = await find(admin, id);
    if (item.mode !== 'upload' || !item.userId || !item.docType) throw new AdminError(400, 'This question does not take a file');
    await addEmployeeDocument(adminUserId, item.userId, item.docType, file);
    await record(admin, item, 'done', { action: 'upload', text: `Added ${file?.originalName ?? 'the file'}`.slice(0, 120), applied: true });
    return setupTracker(adminUserId);
  });
}

/** Opens an answered or skipped item again. What an answer changed stays changed. */
export async function reopenSetupItem(adminUserId: string, id: string) {
  const admin = await requireAdmin(adminUserId);
  if (!KEY_RE.test(id)) throw new AdminError(400, 'Invalid item');
  const row = await setupItems().findOne({ org: admin.org, key: id });
  if (!row) throw new AdminError(404, 'This is no longer on the list');
  if (row.source === 'auto') await setupItems().deleteOne({ org: admin.org, key: id });
  else await setupItems().updateOne({ org: admin.org, key: id }, { $set: { status: 'open', updatedAt: new Date() }, $unset: { answer: '' } });
  return setupTracker(adminUserId);
}

// —— Sowaka's questions ——

/** Adds (or rewrites, while still unanswered) the questions Sowaka raised for a company. Used by the setup-tracker-items script. */
export async function saveSetupQuestions(org: string, defs: SetupItemDef[], opts: { apply: boolean }) {
  const people = new Set((await users().find({ org }, { projection: { _id: 0, userId: 1 } }).toArray()).map((p) => p.userId));
  const existing = new Map((await setupItems().find({ org }).toArray()).map((s) => [s.key, s]));
  const out = { added: 0, updated: 0, answeredKept: 0, problems: [] as string[] };
  const seen = new Set<string>();
  for (const d of defs) {
    const bad = !KEY_RE.test(d.key ?? '') || d.key.startsWith('auto.') ? 'key' : seen.has(d.key) ? 'key twice' : !GROUPS.some((g) => g.key === d.group) ? 'group' : !MODES.includes(d.mode) ? 'mode'
      : !d.who || !d.ask ? 'who/ask' : d.userId && !people.has(d.userId) ? 'userId not in this company' : d.field && !(d.field in FIELD_LABEL) ? 'field'
        : (d.mode === 'manager' || d.mode === 'upload' || d.field) && d.mode !== 'merge' && !d.userId ? 'needs a userId' : d.mode === 'upload' && !(EMPLOYEE_DOCUMENT_TYPES as readonly string[]).includes(d.docType ?? '') ? 'docType'
          : d.mode === 'merge' && d.options?.length !== 2 ? 'merge needs two options' : d.mode === 'suggest' && (!d.suggest || !d.field) ? 'suggest needs a field and a value' : '';
    if (bad) { out.problems.push(`${d.key ?? '(no key)'}: ${bad}`); continue; }
    seen.add(d.key);
    const was = existing.get(d.key);
    if (was && was.status !== 'open') { out.answeredKept++; continue; }
    if (was) out.updated++; else out.added++;
    if (!opts.apply) continue;
    const now = new Date();
    await setupItems().updateOne({ org, key: d.key }, { $set: { ...d, source: 'sowaka', status: 'open', updatedAt: now }, $setOnInsert: { org, createdAt: now } }, { upsert: true });
  }
  return out;
}

// —— How each part of the setup stands ——

export interface SetupArea { key: string; name: string; state: SetupAreaState; line: string }

async function setupStatus(org: string, people: User[], payroll: boolean): Promise<SetupArea[]> {
  const ids = new Set(people.map((p) => p.userId));
  const n = people.length;
  const today = new Date(new Date().toISOString().slice(0, 10));
  const [company, shifts, upcoming, balances, kpiT, period, onboarding, offboarding] = await Promise.all([
    companies().findOne({ id: org }, { projection: { _id: 0, features: 1, exitRules: 1, exitNoticeDays: 1, setupStatus: 1 } }),
    shiftTemplates().find({ org, deletedAt: { $exists: false } } as never, { projection: { createdAt: 1, updatedAt: 1 } }).toArray(),
    holidays().countDocuments({ org, date: { $gte: today } }),
    leaveBalanceAdjustments().countDocuments({ org }),
    kpiTemplates().countDocuments({ org }),
    currentPeriodFor(org),
    lifecycleTemplates().countDocuments({ org, kind: 'onboarding' } as never),
    lifecycleTemplates().countDocuments({ org, kind: 'offboarding' } as never),
  ]);
  const kpiPeople = new Set((await kpiAssignments().find({ org, period: { $gte: period } }).project<{ userId: string }>({ userId: 1 }).toArray()).map((a) => a.userId).filter((id) => ids.has(id))).size;
  // A new company starts with one shift copied in; until someone changes it, shifts and leave are not set up.
  const untouched = shifts.length <= 1 && shifts.every((s) => Math.abs(new Date(s.updatedAt ?? 0).getTime() - new Date(s.createdAt ?? 0).getTime()) < 60_000);
  const of = (k: number) => `${k} of ${n}`;
  const part = (k: number): SetupAreaState => (k >= n && n > 0 ? 'done' : k > 0 ? 'progress' : 'todo');
  const withManager = people.filter((p) => p.managerUserId).length;
  const withId = people.filter((p) => (p.documents ?? []).some((d) => d.type === 'ID proof')).length;
  const areas: SetupArea[] = [
    { key: 'people', name: 'Employees', state: n ? 'done' : 'todo', line: n ? `${n} added` : 'Nobody added yet' },
    { key: 'managers', name: 'Reporting managers', state: part(withManager), line: of(withManager) },
    { key: 'documents', name: 'ID proofs', state: part(withId), line: of(withId) },
    { key: 'shifts', name: 'Shifts', state: untouched ? 'todo' : 'done', line: untouched ? 'Default shift only' : `${shifts.length} shift${shifts.length === 1 ? '' : 's'}` },
    { key: 'leave', name: 'Leave', state: untouched ? 'todo' : balances ? 'done' : 'progress', line: untouched ? 'Default leave types' : balances ? 'Types and balances set' : 'Opening balances to add' },
    { key: 'holidays', name: 'Holidays', state: upcoming ? 'done' : 'todo', line: upcoming ? `${upcoming} coming up` : 'None added' },
  ];
  if (payroll) {
    const [templates, structures, bank] = await Promise.all([
      salaryTemplates().countDocuments({ org }),
      salaryStructures().find({ org, status: 'active' }, { projection: { _id: 0, userId: 1 } }).toArray(),
      employeePaymentDetails().find({ org }, { projection: { _id: 0, userId: 1, accountNumber: 1, ifsc: 1, pan: 1, payMode: 1 } }).toArray(),
    ]);
    const paid = structures.filter((s) => ids.has(s.userId)).length;
    const banked = bank.filter((d) => ids.has(d.userId) && d.pan && ((d.payMode && d.payMode !== 'bank_transfer') || (d.accountNumber && d.ifsc))).length;
    areas.push({ key: 'bank', name: 'Bank and PAN', state: part(banked), line: of(banked) });
    areas.push({ key: 'payroll', name: 'Payroll', state: !templates ? 'todo' : part(paid) === 'done' ? 'done' : 'progress', line: !templates ? 'No salary template yet' : `Salary set for ${of(paid)}` });
  }
  areas.push({ key: 'performance', name: 'Performance', state: !kpiT ? 'todo' : part(kpiPeople) === 'done' ? 'done' : 'progress', line: !kpiT ? 'No KPIs yet' : `KPIs set for ${of(kpiPeople)}` });
  const lifecycleOn = company?.features?.lifecycle === true;
  areas.push({ key: 'onboarding', name: 'Onboarding', state: lifecycleOn && onboarding ? 'done' : 'todo', line: lifecycleOn && onboarding ? 'Template ready' : 'Not set up' });
  const exitsOn = company?.features?.exits === true;
  const exitSet = Boolean(company?.exitRules) || typeof company?.exitNoticeDays === 'number' || offboarding > 0;
  areas.push({ key: 'exit', name: 'Exit', state: exitsOn && exitSet ? 'done' : exitsOn ? 'progress' : 'todo', line: exitsOn && exitSet ? 'Rules set' : exitsOn ? 'Rules to set' : 'Not set up' });
  // What Sowaka marked as booked for the setup call shows as that, until it is actually done.
  for (const a of areas) if (company?.setupStatus?.[a.key] === 'call' && a.state !== 'done') { a.state = 'call'; a.line = 'On the setup call'; }
  return areas;
}
