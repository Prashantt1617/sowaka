/**
 * Overtime templates (7 Dec 2026): whether the people on one may claim overtime, how far back a claim may
 * reach, and who approves it — their manager, HR, or one named person. Every company has one Default;
 * anyone without a template of their own (`User.overtimeTemplateCode`) is on it.
 *
 * The two rules sat on the shift template until now. The first time a company's templates are read, they
 * are made from what each person's shift gives them today: the Default carries the rules most people have,
 * and anyone whose shift said otherwise is put on a template that says the same, so nobody's rules change
 * with the move. From then on the shift template's overtime fields are not read.
 */
import { overtimeRequests, overtimeTemplates, users } from '../config/db';
import { requestViewer } from '../middleware/request-viewer';
import {
  BUILT_IN_OVERTIME_RULES, compensationOffered, fromPunches, OVERTIME_COMPENSATION_OFFERS, OVERTIME_OFF_DAY_WORK, OVERTIME_RECORDINGS, OvertimeApproverChoice, OvertimeOffDayWork, OvertimeRecording,
  OvertimeCompensationOffer, OvertimeTemplate, OvertimeTemplateRules,
} from '../models/overtimeTemplate.model';
import type { User } from '../models/user.model';
import { orgUsers } from './admin-scope';
import { activeManagerId } from './approver';
import { logActivity } from './employee-activity.service';
import { getOrgShiftPolicy, policiesForPeople } from './shift.service';

export class OvertimeTemplateError extends Error {
  constructor(public readonly statusCode: number, message: string) {
    super(message);
    this.name = 'OvertimeTemplateError';
  }
}

export const DEFAULT_OVERTIME_CODE = 'DEFAULT';
const ACTIVE = { lifecycleStatus: { $nin: ['offboarded', 'terminated'] } } as const;
const GONE = ['offboarded', 'terminated'];

// —— Seed: the rules each person's shift gives them today ——

type Rules = Pick<OvertimeTemplate, 'eligible' | 'backdateDays'>;
const rulesKey = (r: Rules) => `${r.eligible ? 1 : 0}|${r.backdateDays}`;

export interface OvertimeSeedPlan {
  templates: Omit<OvertimeTemplate, 'org' | 'createdAt' | 'updatedAt'>[];
  /** Who goes on which template other than the Default. */
  moves: { code: string; userIds: string[] }[];
}

/** What the first read makes (pure, for the seed and its check): `people` with the rules their shift gives them. */
export function planOvertimeSeed(people: { userId: string; rules: Rules }[], orgRules: Rules): OvertimeSeedPlan {
  const groups = new Map<string, { rules: Rules; userIds: string[] }>();
  for (const p of people) {
    const key = rulesKey(p.rules);
    (groups.get(key) ?? groups.set(key, { rules: p.rules, userIds: [] }).get(key)!).userIds.push(p.userId);
  }
  // The Default carries what most people have now; the company's own answer where it has nobody yet.
  const ranked = [...groups.values()].sort((a, b) => b.userIds.length - a.userIds.length);
  const base = ranked[0]?.rules ?? orgRules;
  const plan: OvertimeSeedPlan = {
    templates: [{
      code: DEFAULT_OVERTIME_CODE, name: 'Default', description: 'For everyone not given another overtime template',
      eligible: base.eligible, backdateDays: base.backdateDays, approver: { kind: 'manager' }, isDefault: true,
    }],
    moves: [],
  };
  for (const group of ranked.slice(1)) {
    const name = group.rules.eligible
      ? `Overtime, ${group.rules.backdateDays} ${group.rules.backdateDays === 1 ? 'day' : 'days'} back`
      : base.eligible ? 'No overtime' : `No overtime (${group.rules.backdateDays} days back)`;
    const code = codeFor(name, new Set(plan.templates.map((t) => t.code)));
    plan.templates.push({
      code, name: plan.templates.some((t) => t.name === name) ? `${name} (${code})` : name,
      description: 'Moved from the shift templates these people are on',
      eligible: group.rules.eligible, backdateDays: group.rules.backdateDays, approver: { kind: 'manager' }, isDefault: false,
    });
    plan.moves.push({ code, userIds: group.userIds });
  }
  return plan;
}

/** Companies whose templates this server has seen made: no need to ask the database again. */
const seeded = new Set<string>();

/** Make the company's templates from its shift templates' overtime rules, once. */
export async function ensureOvertimeTemplates(org: string): Promise<void> {
  if (seeded.has(org)) return;
  // Seeded once the Default exists: it is written last, so an interrupted seed finishes next time.
  if (await overtimeTemplates().countDocuments({ org, isDefault: true }, { limit: 1 })) {
    seeded.add(org);
    return;
  }
  const [people, orgPolicy] = await Promise.all([
    users().find({ org, ...ACTIVE } as never, { projection: { _id: 0, userId: 1, org: 1 } }).toArray(),
    getOrgShiftPolicy(org),
  ]);
  const policies = await policiesForPeople(people);
  const orgRules: Rules = { eligible: orgPolicy.overtime.eligible !== false, backdateDays: orgPolicy.overtime.backdateDays };
  const plan = planOvertimeSeed(
    people.map((p) => {
      const overtime = policies.get(p.userId)?.overtime;
      return { userId: p.userId, rules: overtime ? { eligible: overtime.eligible !== false, backdateDays: overtime.backdateDays } : orgRules };
    }),
    orgRules,
  );
  const now = new Date();
  const seed = (t: OvertimeSeedPlan['templates'][number]) =>
    overtimeTemplates().updateOne({ org, code: t.code }, { $setOnInsert: { ...t, org, createdAt: now, updatedAt: now } }, { upsert: true });
  for (const t of plan.templates.filter((x) => !x.isDefault)) await seed(t);
  for (const move of plan.moves) {
    await users().updateMany(
      { org, userId: { $in: move.userIds }, overtimeTemplateCode: { $exists: false } },
      { $set: { overtimeTemplateCode: move.code } },
    );
  }
  for (const t of plan.templates.filter((x) => x.isDefault)) await seed(t);
  seeded.add(org);
  forget(org);
}

// —— Reading: a company's templates, kept a minute ——

const TTL_MS = 60_000;
const kept = new Map<string, { at: number; all: OvertimeTemplate[] }>();
/** Drop a company's kept templates (a change made outside this file, e.g. a script). */
export const forget = (org: string) => { kept.delete(org); };

async function templatesOf(org: string): Promise<OvertimeTemplate[]> {
  const have = kept.get(org);
  if (have && Date.now() - have.at < TTL_MS) return have.all;
  await ensureOvertimeTemplates(org);
  const all = await overtimeTemplates().find({ org }).toArray();
  kept.set(org, { at: Date.now(), all });
  return all;
}

/** A location as it is compared: "Gurgaon " and "gurgaon" are one office. */
export const locationKey = (location: string | undefined | null): string => String(location ?? '').trim().toLowerCase();

/** Who a template is worked out for: the one HR gave them, and where they are. */
type Placed = Pick<User, 'overtimeTemplateCode' | 'location'>;

/** The template a person is on with none of their own: the one that takes their location, else the Default. */
function automatic<T extends OvertimeTemplate>(all: T[], location: string | undefined | null): T | undefined {
  const key = locationKey(location);
  return (key ? all.find((t) => !t.isDefault && (t.locations ?? []).some((l) => locationKey(l) === key)) : undefined)
    ?? all.find((t) => t.isDefault) ?? all[0];
}

/** The one HR gave them; else the one that takes their location by default; else the company's Default. */
const pick = (all: OvertimeTemplate[], person: Placed): OvertimeTemplateRules =>
  (person.overtimeTemplateCode ? all.find((t) => t.code === person.overtimeTemplateCode) : undefined)
    ?? automatic(all, person.location) ?? BUILT_IN_OVERTIME_RULES;

/** For a list of people in one company: each one's template, from one read. */
export async function overtimeTemplateResolver(org: string | undefined) {
  const all = org ? await templatesOf(org) : [];
  return (person: Placed): OvertimeTemplateRules => pick(all, person);
}

/** One person's overtime rules and approver: their own template, else their location's, else the Default. */
export async function overtimeTemplateFor(person: Pick<User, 'org'> & Placed): Promise<OvertimeTemplateRules> {
  return (await overtimeTemplateResolver(person.org))(person);
}

/** The same, by id: the signed-in person of this request needs no lookup of their own record. */
export async function overtimeTemplateForUserId(userId: string): Promise<OvertimeTemplateRules> {
  // The request's own record is the whole user (bar an inline photo), so their template code is on it.
  const person = (requestViewer(userId) as (Pick<User, 'org'> & Placed) | undefined)
    ?? await users().findOne({ userId }, { projection: { _id: 0, org: 1, overtimeTemplateCode: 1, location: 1 } });
  return person ? overtimeTemplateFor(person) : BUILT_IN_OVERTIME_RULES;
}

// —— Who a request goes to ——

/** Who an overtime request is with, and why when that is not the reporting manager. */
export type OvertimeApprover = { approverUserId?: string; rule?: 'person' | 'hr' };

/**
 * Who decides this person's overtime, by their overtime template: their manager (HR when there is none,
 * approver.ts), HR alone, or the person the template names.
 *
 * A named approver does not decide their own overtime: theirs goes to their manager. One who has left, or
 * is no longer in the company, counts as none, so requests fall back to the manager rather than wait on
 * nobody.
 */
export async function overtimeApproverFor(
  employee: Pick<User, 'userId' | 'org' | 'managerUserId' | 'overtimeTemplateCode' | 'location'>,
  /** Their template, when already read. */
  known?: OvertimeTemplateRules,
): Promise<OvertimeApprover> {
  const { approver } = known ?? (await overtimeTemplateFor(employee));
  if (approver.kind === 'hr') return { rule: 'hr' };
  if (approver.kind === 'person' && approver.userId !== employee.userId) {
    const named = await users().findOne(
      { userId: approver.userId, org: employee.org },
      { projection: { _id: 0, lifecycleStatus: 1 } },
    );
    if (named && !GONE.includes(String(named.lifecycleStatus ?? ''))) return { approverUserId: approver.userId, rule: 'person' };
  }
  return { approverUserId: await activeManagerId(employee) };
}

// —— API ——

async function orgOf(adminUserId: string): Promise<string> {
  const admin = requestViewer(adminUserId) ?? (await users().findOne({ userId: adminUserId }, { projection: { _id: 0, org: 1 } }));
  if (!admin?.org) throw new OvertimeTemplateError(409, 'User is not attached to a company');
  return admin.org;
}

function view(t: OvertimeTemplate, people: number, names: Map<string, string>) {
  return {
    code: t.code,
    name: t.name,
    description: t.description ?? '',
    eligible: t.eligible,
    backdateDays: t.backdateDays,
    compensation: compensationOffered(t),
    recording: t.recording === 'punches' ? 'punches' as const : 'request' as const,
    offDayWork: t.offDayWork === 'whole_day' ? 'whole_day' as const : 'past_shift' as const,
    approver: t.approver.kind === 'person'
      ? { kind: 'person' as const, userId: t.approver.userId, name: names.get(t.approver.userId) ?? '' }
      : { kind: t.approver.kind },
    // Offices it takes by default (never the Default's own: it takes everyone else).
    locations: t.isDefault ? [] : t.locations ?? [],
    isDefault: t.isDefault,
    people,
    updatedAt: t.updatedAt.toISOString(),
  };
}

export async function listOvertimeTemplates(adminUserId: string) {
  const org = await orgOf(adminUserId);
  await ensureOvertimeTemplates(org);
  const [all, staff] = await Promise.all([
    overtimeTemplates().find({ org }).sort({ isDefault: -1, name: 1 }).toArray(),
    users().find({ org, ...ACTIVE, hiddenFromDirectory: { $ne: true } } as never, { projection: { _id: 0, userId: 1, name: 1, overtimeTemplateCode: 1, location: 1 } }).toArray(),
  ]);
  // How many people each applies to: those given it, those at a location it takes by default, and for
  // the Default everyone else.
  const counts = new Map<string, number>();
  for (const person of staff) {
    const code = pick(all, person).code;
    counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  const names = new Map(staff.map((p) => [p.userId, p.name ?? '']));
  return all.map((t) => view(t, counts.get(t.code) ?? 0, names));
}

/** The offices a template takes by default, as sent: names, once each; none on another template already. */
async function parseLocations(org: string, raw: unknown, exceptCode?: string): Promise<string[]> {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || !raw.every((l) => typeof l === 'string')) throw new OvertimeTemplateError(400, 'Locations must be a list of names');
  const seen = new Set<string>();
  const locations = (raw as string[]).map((l) => l.trim()).filter((l) => l && !seen.has(locationKey(l)) && seen.add(locationKey(l)));
  if (locations.length > 100) throw new OvertimeTemplateError(400, 'At most 100 locations');
  if (locations.some((l) => l.length > 120)) throw new OvertimeTemplateError(400, 'A location name is at most 120 characters');
  const others = await overtimeTemplates().find({ org, ...(exceptCode ? { code: { $ne: exceptCode } } : {}) }, { projection: { name: 1, locations: 1, isDefault: 1 } }).toArray();
  for (const other of others) {
    const clash = other.isDefault ? undefined : locations.find((l) => (other.locations ?? []).some((o) => locationKey(o) === locationKey(l)));
    if (clash) throw new OvertimeTemplateError(409, `"${clash}" is already automatic on "${other.name}"`);
  }
  return locations;
}

async function parse(org: string, input: Record<string, unknown>): Promise<Pick<OvertimeTemplate, 'name' | 'description' | 'eligible' | 'backdateDays' | 'approver' | 'compensation' | 'recording' | 'offDayWork'>> {
  const name = String(input.name ?? '').trim();
  if (!name) throw new OvertimeTemplateError(400, 'Enter a name');
  if (name.length > 80) throw new OvertimeTemplateError(400, 'The name is at most 80 characters');
  const description = String(input.description ?? '').trim();
  if (description.length > 500) throw new OvertimeTemplateError(400, 'The description is at most 500 characters');
  const backdateDays = Number(input.backdateDays ?? 7);
  if (!Number.isInteger(backdateDays) || backdateDays < 1 || backdateDays > 365) {
    throw new OvertimeTemplateError(400, 'How far back overtime can be claimed must be 1 to 365 days');
  }
  // Comp-off, overtime pay or both; a caller that leaves it out (an older dashboard tab) keeps what is saved.
  const compensation = parseCompensationOffer(input.compensation);
  // Marked in the app or counted from punches, the same way: kept unless sent.
  const recording = parseRecording(input.recording);
  // What a week off or holiday worked gives: kept unless sent.
  const offDayWork = parseOffDayWork(input.offDayWork);
  return {
    name, description, eligible: input.eligible !== false, backdateDays, approver: await parseApprover(org, input.approver),
    ...(compensation ? { compensation } : {}),
    ...(recording ? { recording } : {}),
    ...(offDayWork ? { offDayWork } : {}),
  };
}

function parseOffDayWork(raw: unknown): OvertimeOffDayWork | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!OVERTIME_OFF_DAY_WORK.includes(raw as OvertimeOffDayWork)) throw new OvertimeTemplateError(400, 'A week off or holiday worked counts the time past the shift or the whole day');
  return raw as OvertimeOffDayWork;
}

function parseRecording(raw: unknown): OvertimeRecording | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!OVERTIME_RECORDINGS.includes(raw as OvertimeRecording)) throw new OvertimeTemplateError(400, 'Overtime is either marked in the app or counted from punches');
  return raw as OvertimeRecording;
}

function parseCompensationOffer(raw: unknown): OvertimeCompensationOffer | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!OVERTIME_COMPENSATION_OFFERS.includes(raw as OvertimeCompensationOffer)) {
    throw new OvertimeTemplateError(400, 'Overtime must be taken as comp-off, overtime pay or both');
  }
  return raw as OvertimeCompensationOffer;
}

async function parseApprover(org: string, raw: unknown): Promise<OvertimeApproverChoice> {
  const { kind, userId } = (raw && typeof raw === 'object' ? raw : {}) as { kind?: unknown; userId?: unknown };
  if (kind === undefined || kind === 'manager') return { kind: 'manager' };
  if (kind === 'hr') return { kind: 'hr' };
  if (kind !== 'person') throw new OvertimeTemplateError(400, 'Who approves must be the manager, HR or a person');
  if (typeof userId !== 'string' || !userId) throw new OvertimeTemplateError(400, 'Choose who approves');
  const person = await users().findOne({ userId, org, ...ACTIVE } as never, { projection: { _id: 0, userId: 1 } });
  if (!person) throw new OvertimeTemplateError(400, 'The approver must be someone working in the company');
  return { kind: 'person', userId };
}

export function codeFor(name: string, taken: Set<string>): string {
  const base = name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'OVERTIME';
  let code = base;
  for (let i = 2; taken.has(code); i++) code = `${base}_${i}`;
  return code;
}

const sameName = (name: string) => ({ $regex: `^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' });

export async function createOvertimeTemplate(adminUserId: string, input: Record<string, unknown>) {
  const org = await orgOf(adminUserId);
  await ensureOvertimeTemplates(org);
  const doc = await parse(org, input);
  const all = await overtimeTemplates().find({ org }, { projection: { code: 1, name: 1 } }).toArray();
  if (all.some((t) => t.name.toLowerCase() === doc.name.toLowerCase())) throw new OvertimeTemplateError(409, `An overtime template called "${doc.name}" already exists`);
  const code = codeFor(doc.name, new Set(all.map((t) => t.code)));
  const locations = await parseLocations(org, input.locations);
  const now = new Date();
  await overtimeTemplates().insertOne({ ...doc, ...(locations.length ? { locations } : {}), org, code, isDefault: false, createdAt: now, updatedAt: now });
  forget(org);
  return (await listOvertimeTemplates(adminUserId)).find((t) => t.code === code)!;
}

export async function updateOvertimeTemplate(adminUserId: string, code: string, input: Record<string, unknown>) {
  const org = await orgOf(adminUserId);
  const doc = await parse(org, input);
  if (await overtimeTemplates().findOne({ org, code: { $ne: code }, name: sameName(doc.name) })) {
    throw new OvertimeTemplateError(409, `An overtime template called "${doc.name}" already exists`);
  }
  // The locations change only when they are sent: a caller that leaves them out keeps what is saved.
  const sendsLocations = Object.prototype.hasOwnProperty.call(input, 'locations') && input.locations !== undefined;
  const locations = sendsLocations ? await parseLocations(org, input.locations, code) : undefined;
  const result = await overtimeTemplates().updateOne({ org, code }, {
    $set: { ...doc, ...(locations?.length ? { locations } : {}), updatedAt: new Date() },
    ...(sendsLocations && !locations?.length ? { $unset: { locations: '' } } : {}),
  });
  if (result.matchedCount === 0) throw new OvertimeTemplateError(404, 'Overtime template not found');
  forget(org);
  return (await listOvertimeTemplates(adminUserId)).find((t) => t.code === code)!;
}

export async function makeDefaultOvertimeTemplate(adminUserId: string, code: string) {
  const org = await orgOf(adminUserId);
  if (!(await overtimeTemplates().findOne({ org, code }))) throw new OvertimeTemplateError(404, 'Overtime template not found');
  await overtimeTemplates().updateMany({ org, code: { $ne: code } }, { $set: { isDefault: false } });
  await overtimeTemplates().updateOne({ org, code }, { $set: { isDefault: true, updatedAt: new Date() } });
  forget(org);
  return listOvertimeTemplates(adminUserId);
}

export async function deleteOvertimeTemplate(adminUserId: string, code: string) {
  const org = await orgOf(adminUserId);
  const target = await overtimeTemplates().findOne({ org, code });
  if (!target) throw new OvertimeTemplateError(404, 'Overtime template not found');
  if (target.isDefault) throw new OvertimeTemplateError(409, 'The Default cannot be deleted: make another template the Default first');
  const people = await users().countDocuments({ org, overtimeTemplateCode: code, ...ACTIVE } as never);
  if (people > 0) throw new OvertimeTemplateError(409, `${people} ${people === 1 ? 'person is' : 'people are'} on this template. Move them to another one first.`);
  await overtimeTemplates().deleteOne({ org, code });
  // Whoever has left the company while on it reads as the Default from here.
  await users().updateMany({ org, overtimeTemplateCode: code }, { $unset: { overtimeTemplateCode: '' } });
  forget(org);
  return { code, deleted: true };
}

/** Everyone the caller may see, with the template each is on: the page's people picker. */
export async function listOvertimeTemplatePeople(adminUserId: string) {
  const org = await orgOf(adminUserId);
  const [staff, resolve] = await Promise.all([
    orgUsers(adminUserId, ['userId', 'name', 'employeeId', 'department', 'designation', 'location', 'lifecycleStatus', 'overtimeTemplateCode']),
    overtimeTemplateResolver(org),
  ]);
  return staff
    .filter((p) => !GONE.includes(String(p.lifecycleStatus ?? '')))
    .map((p) => ({
      userId: p.userId, name: p.name ?? '', employeeId: p.employeeId ?? '', department: p.department ?? '',
      designation: p.designation ?? '', location: p.location ?? '', templateCode: resolve(p).code,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Put these people on a template. Kept on the person only where it differs from what they would be on
 * anyway (their location's template, else the Default): someone given that one has none of their own, and
 * goes on following their location.
 */
export async function assignOvertimeTemplate(adminUserId: string, code: string, userIds: unknown) {
  const org = await orgOf(adminUserId);
  await ensureOvertimeTemplates(org);
  if (!Array.isArray(userIds) || !userIds.every((id) => typeof id === 'string') || userIds.length === 0) {
    throw new OvertimeTemplateError(400, 'Choose at least one person');
  }
  if (userIds.length > 5000) throw new OvertimeTemplateError(400, 'At most 5000 people at a time');
  const all = await overtimeTemplates().find({ org }).toArray();
  const target = all.find((t) => t.code === code);
  if (!target) throw new OvertimeTemplateError(404, 'Overtime template not found');
  const people = await users().find(
    { org, userId: { $in: [...new Set(userIds as string[])] }, ...ACTIVE } as never,
    { projection: { _id: 0, userId: 1, overtimeTemplateCode: 1, location: 1 } },
  ).toArray();
  if (people.length === 0) throw new OvertimeTemplateError(404, 'Nobody found to move');
  const moving = people.filter((p) => pick(all, p).code !== target.code);
  if (moving.length) {
    const anyway = moving.filter((p) => automatic(all, p.location)?.code === target.code).map((p) => p.userId);
    const given = moving.filter((p) => !anyway.includes(p.userId)).map((p) => p.userId);
    if (anyway.length) await users().updateMany({ org, userId: { $in: anyway } }, { $unset: { overtimeTemplateCode: '' } });
    if (given.length) await users().updateMany({ org, userId: { $in: given } }, { $set: { overtimeTemplateCode: target.code } });
    void logActivity(...moving.map((p) => {
      const from = pick(all, p).name;
      return {
        org, userId: p.userId, byUserId: adminUserId, kind: 'details' as const, title: `Overtime template set to ${target.name}`,
        changes: [{ field: 'overtimeTemplate', label: 'Overtime template', from, to: target.name }],
      };
    }));
  }
  return { code: target.code, moved: moving.length, templates: await listOvertimeTemplates(adminUserId) };
}

/**
 * Pending requests of the people on a template follow its approver from now (a template's approver was
 * changed, or people were moved onto it): each goes to whoever a new request of theirs would. Returns what
 * moved; `apply: false` only reports.
 */
export async function movePendingOvertime(org: string, opts: { apply: boolean; userIds?: string[] }) {
  const staff = await users().find(
    { org, ...ACTIVE, ...(opts.userIds ? { userId: { $in: opts.userIds } } : {}) } as never,
    { projection: { _id: 0, userId: 1, org: 1, name: 1, employeeId: 1, location: 1, managerUserId: 1, overtimeTemplateCode: 1 } },
  ).toArray();
  const byId = new Map(staff.map((p) => [p.userId, p]));
  const resolve = await overtimeTemplateResolver(org);
  const pending = await overtimeRequests().find({ userId: { $in: [...byId.keys()] }, status: 'pending' }).sort({ createdAt: 1 }).toArray();
  const moved: { requestId: string; userId: string; workDate: string; from: string | null; to: string | null }[] = [];
  for (const request of pending) {
    const person = byId.get(request.userId)!;
    const approver = await overtimeApproverFor(person, resolve(person));
    if ((request.managerUserId ?? undefined) === approver.approverUserId && request.approverRule === approver.rule) continue;
    moved.push({ requestId: String(request._id), userId: request.userId, workDate: request.workDate.toISOString().slice(0, 10), from: request.managerUserId ?? null, to: approver.approverUserId ?? null });
    if (!opts.apply) continue;
    await overtimeRequests().updateOne({ _id: request._id, status: 'pending' }, {
      $set: {
        ...(approver.approverUserId ? { managerUserId: approver.approverUserId } : {}),
        ...(approver.rule ? { approverRule: approver.rule } : {}),
        // Kept from the first move only, so moving twice still knows who first had it.
        ...(request.approverMovedFrom === undefined ? { approverMovedFrom: request.managerUserId ?? null } : {}),
        updatedAt: new Date(),
      },
      $unset: {
        ...(approver.approverUserId ? {} : { managerUserId: '' }),
        ...(approver.rule ? {} : { approverRule: '' }),
      },
    });
  }
  return { pending: pending.length, moved };
}

/**
 * A shift policy as the app reads it, with the two overtime fields answered by the person's overtime
 * template: the app has always read them from there, so no app change moves the rules.
 */
export function withOvertimeRules<T extends { overtimeEligible: boolean; overtimeBackdateDays: number }>(
  shift: T,
  rules: Pick<OvertimeTemplateRules, 'eligible' | 'backdateDays' | 'compensation' | 'recording'>,
): T & { overtimeCompensation: OvertimeCompensationOffer } {
  return {
    // Counted from punches: nothing to mark, so the app offers no overtime form.
    ...shift, overtimeEligible: rules.eligible && !fromPunches(rules), overtimeBackdateDays: rules.backdateDays,
    // Comp-off, overtime pay or both: the choices the app's overtime form offers (none asked with pay only).
    overtimeCompensation: compensationOffered(rules),
  };
}
