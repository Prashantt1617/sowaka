// People: find anyone, one person's details, headcount and teams. Reads the
// roster directly, scoped to the asker's company; never returns bank, PAN,
// salary or contact secrets. Every answer says which fields are empty on the
// record and which are hidden on purpose, so "not shown" is never read as
// "not set".
import { shiftTemplates, users } from '../../config/db';
import { User } from '../../models/user.model';
import { defineTools, dmy, listTable, num, str, SuwiContext, teamScoped, viewLink } from '../tools';
import { subtreeOf } from '../../services/manager-scope';
import { peopleWith } from '../toolCache';
import { applyWhere, linkWhere, NO_WHERE, readWhere, WHERE_INPUT, WHERE_NOTE, whereChips } from '../filters';

/** A person's fields for `where` (search_people). */
const PERSON_FIELDS = (byId: Map<string, Person>): Record<string, (p: Person) => unknown> => ({
  name: (p) => p.name, employeeId: (p) => p.employeeId, department: (p) => p.department, designation: (p) => p.designation,
  location: (p) => p.location ?? p.branch, employeeType: (p) => p.employeeType, type: (p) => p.employeeType, email: (p) => p.email,
  joined: (p) => isoDay(p.joiningDate), date: (p) => isoDay(p.joiningDate), gender: (p) => p.gender,
  managerName: (p) => byId.get(p.managerUserId ?? '')?.name,
});

export const ACTIVE = { lifecycleStatus: { $nin: ['offboarded', 'terminated'] } } as const;
export const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** A gender as the profile shows it ("female" → Female); empty stays empty ("(not set)" in counts). */
export const genderLabel = (g: unknown) => { const v = String(g ?? '').trim(); return v ? v[0].toUpperCase() + v.slice(1).toLowerCase() : undefined; };
/** A stored date as its India day (a joining date saved as IST midnight is 18:30 UTC the day before), the same rule Connect's anniversaries use. */
export const isoDay = (d: unknown) => (d instanceof Date && !Number.isNaN(d.valueOf()) ? new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10) : typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : null);

export type Person = Pick<User, 'userId' | 'name' | 'employeeId' | 'email' | 'designation' | 'department' | 'location' | 'branch' | 'managerUserId' | 'employeeType' | 'joiningDate' | 'gender' | 'phone' | 'birthday' | 'lifecycleStatus' | 'isDirector'>;
const PROJECTION = { _id: 0, userId: 1, name: 1, employeeId: 1, email: 1, designation: 1, department: 1, location: 1, branch: 1, managerUserId: 1, employeeType: 1, joiningDate: 1, gender: 1, phone: 1, birthday: 1, lifecycleStatus: 1, isDirector: 1 };

/** Everyone on the active roll of the asker's company. */
export async function roster(ctx: SuwiContext): Promise<Person[]> {
  // The company's people bundle (toolCache.ts): read once per data version, not once per tool call.
  const all = await peopleWith<Person>(ctx.org, PEOPLE_FIELDS);
  // A manager's Suwi sees their own subtree only (them included), as their dashboard does.
  if (!teamScoped(ctx.user)) return all;
  const mine = await subtreeOf(ctx.org, ctx.userId);
  return all.filter((p) => mine.has(p.userId));
}
const PEOPLE_FIELDS = Object.keys(PROJECTION).filter((k) => k !== '_id');

/** The chain of managers above a person, nearest first, as names; stops at a loop. */
export function orgPathOf(userId: string, byId: Map<string, Person>): string[] {
  const path: string[] = [];
  const seen = new Set<string>([userId]);
  let cur = byId.get(userId)?.managerUserId;
  while (cur && !seen.has(cur) && byId.has(cur)) { seen.add(cur); path.push(byId.get(cur)!.name); cur = byId.get(cur)!.managerUserId; }
  return path;
}

/** Everyone under a manager: direct reports, or the whole tree below them. */
export function teamOf(managerId: string, all: Person[], indirect: boolean): Person[] {
  const direct = (id: string) => all.filter((p) => p.managerUserId === id);
  if (!indirect) return direct(managerId);
  const out: Person[] = [];
  const seen = new Set<string>([managerId]);
  const queue = [managerId];
  while (queue.length) for (const p of direct(queue.shift()!)) if (!seen.has(p.userId)) { seen.add(p.userId); out.push(p); queue.push(p.userId); }
  return out;
}

/** "Under X": X found by name, ID or a misspelling, and everyone below them (direct and indirect). Null when nobody matches. */
export async function teamFilter(ctx: SuwiContext, manager: unknown): Promise<{ lead: string; ids: Set<string> } | null> {
  if (!str(manager)) return null;
  const all = await roster(ctx);
  const lead = await findPerson(ctx, manager, all).catch(() => null);
  return lead ? { lead: lead.name, ids: new Set(teamOf(lead.userId, all, true).map((p) => p.userId)) } : null;
}

/** Letters to change, add or remove to turn one word into the other. */
export function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]; row[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return row[b.length];
}

/**
 * Whether a typed name is a close spelling of a person's name: every word typed is a word of the name, its
 * start (3+ letters), or within one typo of one (two for long words). "neel kapor" → Neel Kapoor, "rohn desai" → Rohan Desai.
 */
export function nameClose(typed: string, name: string | undefined): boolean {
  const words = norm(typed).split(' ').filter(Boolean);
  const parts = norm(name).split(' ').filter(Boolean);
  if (!words.length || !parts.length) return false;
  return words.every((w) => parts.some((x) => x === w || (w.length >= 3 && x.startsWith(w)) || (w.length >= 4 && x.length >= 4 && editDistance(w, x) <= (Math.max(w.length, x.length) >= 8 ? 2 : 1))));
}

/**
 * One person from a userId, employee ID, email or name. A first name is enough
 * when only one person has it; otherwise the error names the candidates so
 * Claude can ask which one.
 */
export async function findPerson(ctx: SuwiContext, ref: unknown, all?: Person[]): Promise<Person> {
  const r = str(ref);
  if (!r) throw new Error('Say who: a name, employee ID or userId');
  const people = all ?? await roster(ctx);
  // "me", "my team" (25 Nov 2026: a manager's "who is in my team?" matched Arjun Mehra and Meera on "me").
  if (/^(me|my|myself|i|mine|my ?self|my team|the asker|yourself)$/i.test(r)) {
    const self = people.find((p) => p.userId === ctx.userId) ?? (await peopleWith<Person>(ctx.org, PEOPLE_FIELDS)).find((p) => p.userId === ctx.userId);
    if (self) return self;
  }
  const exact = people.find((p) => p.userId === r || (p.employeeId && p.employeeId.toLowerCase() === r.toLowerCase()) || (p.email && p.email.toLowerCase() === r.toLowerCase()));
  if (exact) return exact;
  const n = norm(r);
  const full = people.filter((p) => norm(p.name) === n);
  if (full.length === 1) return full[0];
  const partial = full.length ? full : people.filter((p) => norm(p.name).split(' ').some((w) => w === n) || norm(p.name).includes(n));
  if (partial.length === 1) return partial[0];
  if (!partial.length) {
    // A misspelt name (30 Nov 2026: "under inderjet" found nobody, so the team's reviews read as empty): each word of
    // the asked name within one typo (two for long words) of a word in the person's name, when that leaves one person.
    const words = n.split(' ').filter((w) => w.length >= 4);
    const close = words.length ? people.filter((p) => words.every((w) => norm(p.name).split(' ').some((x) => x.length >= 4 && editDistance(w, x) <= (Math.max(w.length, x.length) >= 8 ? 2 : 1)))) : [];
    if (close.length === 1) return close[0];
    if (close.length > 1) throw new Error(`More than one person matches "${r}": ${close.slice(0, 6).map((p) => `${p.name}${p.designation ? ` (${p.designation})` : ''}`).join(', ')}. Ask which one.`);
    throw new Error(`Nobody called "${r}" on the active roll`);
  }
  throw new Error(`More than one person matches "${r}": ${partial.slice(0, 6).map((p) => `${p.name}${p.designation ? ` (${p.designation})` : ''}`).join(', ')}. Ask which one.`);
}

/** Fields that are blank on the record (so Claude can say "not set", not "not shown"). */
export const EMPTY_LABELS: [keyof Person, string][] = [
  ['employeeId', 'employee ID'], ['designation', 'designation'], ['department', 'department'], ['location', 'location'], ['managerUserId', 'reporting manager'],
  ['employeeType', 'employee type'], ['joiningDate', 'joining date'], ['email', 'email'], ['phone', 'mobile'], ['gender', 'gender'], ['birthday', 'date of birth'],
];
export const emptyFields = (p: Person, except: (keyof Person)[] = []) =>
  EMPTY_LABELS.filter(([k]) => !except.includes(k)).filter(([k]) => { const v = k === 'location' ? (p.location ?? p.branch) : p[k]; return v === undefined || v === null || String(v).trim() === ''; }).map(([, l]) => l);

/** What a people tool never includes, whatever the record holds. */
export const HIDDEN_NOTE = 'Not shown here (hidden on purpose, not necessarily empty): mobile, date of birth, bank account, PAN, UAN and pay. Pay and bank details come only through payroll tools, for people with payroll access.';

const view = (p: Person, byId: Map<string, Person>) => ({
  userId: p.userId, name: p.name, employeeId: p.employeeId || null, designation: p.designation || null, department: p.department || null,
  location: p.location || p.branch || null, manager: byId.get(p.managerUserId ?? '')?.name ?? null, type: p.employeeType ?? null,
  joined: isoDay(p.joiningDate), orgPath: orgPathOf(p.userId, byId).join(' › ') || null,
  empty: emptyFields(p, ['phone', 'birthday', 'gender', 'email']),
});

/** Employees opened on the same search, and on the department when the rows are all in one (its filter takes the exact name). */
function employeesLink(text: string, departments: (string | undefined)[]) {
  const named = [...new Set(departments.filter((d): d is string => Boolean(d)))];
  return viewLink(text ? `Find "${text}" in Employees` : named.length === 1 ? `${named[0]} in Employees` : 'Open employees', 'employees', { q: text, dept: named.length === 1 ? named[0] : undefined });
}

defineTools(
  {
    name: 'search_people',
    area: 'people',
    label: (i) => (i.reportsTo ? `${i.reportsTo}'s team` : i.text ? `People matching "${i.text}"` : 'The employee list'),
    description: "Find employees in this company. Filter by free text (name, employee ID, email, designation, department, location), by department, designation, location, a manager's team (reportsTo = manager's name; includeIndirect for everyone below them), employee type, joined after/before (YYYY-MM-DD, both days included), or people missing a detail. For \"who joined in the last N days / this month / since X\" ALWAYS pass joinedAfter (and joinedBefore when there is an end) instead of reading the whole list, and give `total` as the number: rows are capped by limit, so never count or filter the rows yourself. Each row has userId, name, employeeId, designation, department, location, manager, type, joining date, the org path (managers up to the top) and `empty`: the fields blank on the record. Fields not in the result are hidden, not empty." + WHERE_NOTE,
    input_schema: {
      type: 'object',
      properties: {
        text: { type: 'string' }, department: { type: 'string' }, designation: { type: 'string' }, location: { type: 'string' },
        reportsTo: { type: 'string', description: "Manager's name, employee ID or userId: their team" }, includeIndirect: { type: 'boolean', description: 'With reportsTo: everyone below them, not only direct reports' },
        manager: { type: 'string', description: "Manager's name (same as reportsTo, direct reports only)" }, employeeType: { type: 'string', enum: ['full_time', 'contract', 'intern'] },
        joinedAfter: { type: 'string' }, joinedBefore: { type: 'string' },
        missing: { type: 'string', enum: ['manager', 'designation', 'department', 'location', 'employeeId', 'phone', 'birthday', 'gender', 'joiningDate', 'email'] },
        limit: { type: 'number', description: 'Default 25, max 200' },
        ...WHERE_INPUT,
      },
    },
    api: { method: 'GET', path: '/admin/employees' },
    async run(ctx, i) {
      const all = await roster(ctx);
      const byId = new Map(all.map((p) => [p.userId, p]));
      let pool = all;
      let lead: Person | null = null;
      if (str(i.reportsTo) || str(i.manager)) {
        lead = await findPerson(ctx, str(i.reportsTo) || str(i.manager), all);
        pool = teamOf(lead.userId, all, i.includeIndirect === true);
      }
      const t = norm(i.text), dep = norm(i.department), des = norm(i.designation), loc = norm(i.location);
      // `where` (filters.ts) only: reportsTo above keeps its own default of direct reports.
      const narrowed = applyWhere(pool, i.where && typeof i.where === 'object' ? await readWhere(ctx, { where: i.where }) : NO_WHERE, PERSON_FIELDS(byId), (p) => p.userId);
      const w = narrowed.where;
      const rows = narrowed.rows.filter((p) => {
        const hay = norm([p.name, p.employeeId, p.email, p.designation, p.department, p.location ?? p.branch].join(' '));
        if (t && !t.split(' ').every((w) => hay.includes(w))) return false;
        if (dep && !norm(p.department).includes(dep)) return false;
        if (des && !norm(p.designation).includes(des)) return false;
        if (loc && !norm(p.location ?? p.branch).includes(loc)) return false;
        if (i.employeeType && p.employeeType !== i.employeeType) return false;
        const j = isoDay(p.joiningDate) ?? '';
        if (typeof i.joinedAfter === 'string' && (!j || j < i.joinedAfter)) return false;
        if (typeof i.joinedBefore === 'string' && (!j || j > i.joinedBefore)) return false;
        // "Joined since X" means joined: a joining date still to come is not counted (24 Nov).
        if (typeof i.joinedAfter === 'string' && typeof i.joinedBefore !== 'string' && j > ctx.today) return false;
        if (typeof i.missing === 'string') {
          const v = i.missing === 'manager' ? p.managerUserId : i.missing === 'location' ? (p.location ?? p.branch) : (p as Record<string, unknown>)[i.missing];
          if (v !== undefined && v !== null && String(v).trim() !== '') return false;
        }
        return true;
      });
      // A misspelt name ("check: neel kapor") finds the closest names instead of nobody (1 Dec 2026).
      let spelled = false;
      const onlyText = t && !dep && !des && !loc && !i.employeeType && typeof i.joinedAfter !== 'string' && typeof i.joinedBefore !== 'string' && typeof i.missing !== 'string' && !w.given;
      if (!rows.length && onlyText) {
        const close = narrowed.rows.filter((p) => nameClose(t, p.name));
        if (close.length) { rows.push(...close); spelled = true; }
      }
      const limit = num(i.limit, 25, 1, 200);
      // Joining filters list the newest joiner first (24 Nov: a miscount came from reading the roster in name order).
      if (typeof i.joinedAfter === 'string' || typeof i.joinedBefore === 'string') rows.sort((a, b) => (isoDay(b.joiningDate) ?? '').localeCompare(isoDay(a.joiningDate) ?? ''));
      // A joining list, or any list too long to retype, is drawn by the panel from the data itself: the model
      // dropped a row when it wrote ten joiners out by hand, so it now gets the count and HR gets every row.
      const byJoining = typeof i.joinedAfter === 'string' || typeof i.joinedBefore === 'string';
      const shown = rows.slice(0, limit);
      const tables = byJoining || shown.length > 8 ? [{
        title: `${byJoining ? `Joined ${typeof i.joinedAfter === 'string' ? `from ${i.joinedAfter}` : ''}${typeof i.joinedBefore === 'string' ? ` to ${i.joinedBefore}` : typeof i.joinedAfter === 'string' ? ` to ${ctx.today}` : ''}`.replace(/\s+/g, ' ').trim() : lead ? `${lead.name}'s team` : 'People'} (${rows.length})`,
        columns: ['Who', 'Joined', 'Designation', 'Department'],
        rows: shown.map((p) => [p.name, dmy(isoDay(p.joiningDate)) || '—', p.designation || '—', p.department || '—']),
        report: w.given ? linkWhere({ ...employeesLink(str(i.text), dep ? rows.map((p) => p.department) : []), label: 'Employees' }, w) : lead ? { label: `${lead.name.split(' ')[0]}'s org chart`, userId: lead.userId, tab: 'orgchart' } : { ...employeesLink(str(i.text), dep ? rows.map((p) => p.department) : []), label: 'Employees' },
      }] : undefined;
      return {
        ...(tables && shown.length ? { tables } : {}),
        data: {
          total: rows.length,
          ...(spelled ? { closestNames: `Nobody is spelt exactly "${str(i.text)}"; these are the closest names. With one, answer about that person by their real name; with several, ask which one.` } : {}),
          ...(w.given ? { where: whereChips(w) } : {}), ...(narrowed.ignored.length ? { ignoredFilters: narrowed.ignored } : {}),
          ...(tables && shown.length ? { shownToHr: `HR sees all ${shown.length} in the table under your answer: give the total (${rows.length}) and anything notable in one or two sentences, and do not list the people.` } : {}),
          ...(lead ? { team: { of: lead.name, userId: lead.userId, designation: lead.designation || null, direct: teamOf(lead.userId, all, false).length, total: teamOf(lead.userId, all, true).length, showing: i.includeIndirect === true ? 'everyone below them' : 'direct reports' } } : {}),
          people: shown.map((p) => view(p, byId)),
          note: rows.length > limit ? `Showing ${limit} of ${rows.length}` : undefined,
          hidden: HIDDEN_NOTE,
        },
        links: [w.given ? linkWhere(employeesLink(str(i.text), dep ? rows.map((p) => p.department) : []), w) : lead ? { label: `Open ${lead.name.split(' ')[0]}'s org chart`, userId: lead.userId, tab: 'orgchart' } : employeesLink(str(i.text), dep ? rows.map((p) => p.department) : [])],
      };
    },
  },
  {
    name: 'person_details',
    area: 'people',
    label: (i) => `${str(i.person) || 'A person'}'s record`,
    description: "ONE person's profile — use this, not search_people, for one named person. Their record: employee ID, email, designation, department, location, type, joining date, manager, org path, direct reports, shift template, and exactly which fields are empty on the record versus hidden from this tool. Use for \"is X's joining date set?\", \"who does X report to?\", \"what's X's org path?\".",
    input_schema: { type: 'object', properties: { person: { type: 'string', description: 'Name, employee ID or userId' } }, required: ['person'] },
    api: { method: 'GET', path: '/admin/employees' },
    async run(ctx, i) {
      const all = await roster(ctx);
      const byId = new Map(all.map((p) => [p.userId, p]));
      const p = await findPerson(ctx, i.person, all);
      const reports = teamOf(p.userId, all, false);
      const shift = await shiftTemplates().findOne({ org: ctx.org, assignedUserIds: p.userId, deletedAt: { $exists: false } } as never, { projection: { name: 1 } });
      const manager = byId.get(p.managerUserId ?? '');
      return {
        data: {
          ...view(p, byId), email: p.email || null, status: p.lifecycleStatus, director: p.isDirector === true,
          manager: manager ? { userId: manager.userId, name: manager.name, designation: manager.designation || null } : null,
          directReports: { count: reports.length, people: reports.slice(0, 12).map((r) => ({ userId: r.userId, name: r.name, designation: r.designation || null })) },
          everyoneBelow: teamOf(p.userId, all, true).length,
          shiftTemplate: shift?.name ?? null,
          empty: emptyFields(p, ['phone', 'birthday', 'gender']),
          emptyNote: 'Empty means the record has no value for it; HR can fill it on the profile.',
          hidden: HIDDEN_NOTE,
        },
        links: [{ label: `Open ${p.name.split(' ')[0]}'s profile`, userId: p.userId }, { label: 'Org chart', userId: p.userId, tab: 'orgchart' }],
      };
    },
  },
  {
    name: 'headcount',
    area: 'people',
    label: (i) => (i.under ? `Team size under ${i.under}` : 'Headcount on the active roll'),
    description: "How many active employees there are, split by department, location, designation, employee type, manager or gender (gender ratio). With `under`, a manager's team size (direct and everyone below) and its split.",
    input_schema: { type: 'object', properties: { by: { type: 'string', enum: ['department', 'location', 'designation', 'employeeType', 'manager', 'gender'] }, under: { type: 'string', description: "Manager's name: count their team instead of the company" } } },
    api: { method: 'GET', path: '/admin/employees' },
    async run(ctx, i) {
      const all = await roster(ctx);
      const byId = new Map(all.map((p) => [p.userId, p]));
      let pool = all;
      let lead: Person | null = null;
      if (str(i.under)) { lead = await findPerson(ctx, i.under, all); pool = teamOf(lead.userId, all, true); }
      const count = (key: (p: Person) => string | undefined) => {
        const m: Record<string, number> = {};
        for (const p of pool) { const k = key(p)?.trim() || '(not set)'; m[k] = (m[k] ?? 0) + 1; }
        return Object.fromEntries(Object.entries(m).sort((a, b) => b[1] - a[1]));
      };
      const by = str(i.by);
      // The split asked for (department by default) as a table, from the counts above.
      const splitBy = (by || 'department') as 'department' | 'location' | 'designation' | 'employeeType' | 'manager' | 'gender';
      const SPLIT: Record<typeof splitBy, [string, (p: Person) => string | undefined]> = {
        department: ['Department', (p) => p.department], location: ['Location', (p) => p.location ?? p.branch], designation: ['Designation', (p) => p.designation],
        employeeType: ['Type', (p) => p.employeeType], manager: ['Manager', (p) => byId.get(p.managerUserId ?? '')?.name],
        gender: ['Gender', (p) => genderLabel(p.gender)],
      };
      const [splitName, splitKey] = SPLIT[splitBy] ?? SPLIT.department;
      const split = listTable(`Headcount by ${splitName.toLowerCase()}${lead ? ` under ${lead.name}` : ''} (${pool.length})`, Object.entries(count(splitKey)), [[splitName, ([k]) => k], ['People', ([, n]) => n]],
        lead ? { label: `${lead.name.split(' ')[0]}'s org chart`, userId: lead.userId, tab: 'orgchart' } : viewLink('Employees', 'employees'));
      return {
        ...(split ? { tables: [split] } : {}),
        data: {
          total: pool.length,
          byStatus: count((p) => p.lifecycleStatus ?? 'active'),
          ...(lead ? { under: lead.name, direct: teamOf(lead.userId, all, false).length, everyoneBelow: pool.length } : {}),
          ...(by === '' || by === 'department' ? { byDepartment: count((p) => p.department) } : {}),
          ...(by === '' || by === 'location' ? { byLocation: count((p) => p.location ?? p.branch) } : {}),
          ...(by === 'designation' ? { byDesignation: count((p) => p.designation) } : {}),
          ...(by === 'manager' ? { byManager: count((p) => byId.get(p.managerUserId ?? '')?.name) } : {}),
          ...(by === 'gender' ? { byGender: count((p) => genderLabel(p.gender)) } : {}),
          ...(by === '' || by === 'employeeType' ? { byType: count((p) => p.employeeType) } : {}),
          note: '"(not set)" means the field is empty on those records.',
        },
        links: [lead ? { label: `Open ${lead.name.split(' ')[0]}'s org chart`, userId: lead.userId, tab: 'orgchart' } : { label: 'Open employees', view: 'employees' }],
      };
    },
  },
  {
    name: 'celebrations',
    area: 'people',
    label: (i) => `${i.kind === 'anniversary' ? 'Work anniversaries' : i.kind === 'birthday' ? 'Birthdays' : 'Birthdays and work anniversaries'} ${str(i.from) || 'this week'}`,
    description: "Birthdays and work anniversaries in a date range (default: today and the next 6 days): who, the day, and for anniversaries the years completed. \"Birthdays this week\", \"whose work anniversary is this month\". Day and month only: never a birth year or age. Team-scoped viewers see their team.",
    input_schema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'YYYY-MM-DD, default today' }, to: { type: 'string', description: 'YYYY-MM-DD, default from + 6 days' },
        kind: { type: 'string', enum: ['birthday', 'anniversary', 'both'] }, under: { type: 'string', description: "Manager's name: only their team" },
      },
    },
    api: { method: 'GET', path: '/admin/employees' },
    async run(ctx, i) {
      const all = await roster(ctx);
      let pool = all;
      let lead: Person | null = null;
      if (str(i.under)) { lead = await findPerson(ctx, i.under, all); pool = teamOf(lead.userId, all, true); }
      const day = (s: unknown) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
      const from = day(i.from) ?? ctx.today;
      const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
      const to = day(i.to) ?? plus(from, 6);
      const days: string[] = [];
      for (let d = from; d <= to && days.length < 92; d = plus(d, 1)) days.push(d);
      const onDay = new Map<string, string[]>();
      for (const d of days) onDay.set(d.slice(5), [...(onDay.get(d.slice(5)) ?? []), d]);
      const kind = i.kind === 'birthday' || i.kind === 'anniversary' ? i.kind : 'both';
      type Row = { name: string; userId: string; date: string; what: string };
      const rows: Row[] = [];
      for (const p of pool) {
        const b = isoDay(p.birthday);
        if (kind !== 'anniversary' && b) for (const d of onDay.get(b.slice(5)) ?? []) rows.push({ name: p.name, userId: p.userId, date: d, what: 'Birthday' });
        const j = isoDay(p.joiningDate);
        if (kind !== 'birthday' && j) for (const d of onDay.get(j.slice(5)) ?? []) {
          const years = Number(d.slice(0, 4)) - Number(j.slice(0, 4));
          if (years >= 1) rows.push({ name: p.name, userId: p.userId, date: d, what: `${years}-year work anniversary` });
        }
      }
      rows.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
      const dm = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' });
      const table = listTable(`${kind === 'anniversary' ? 'Work anniversaries' : kind === 'birthday' ? 'Birthdays' : 'Birthdays and work anniversaries'}, ${dm(from)} – ${dm(to)}${lead ? ` under ${lead.name}` : ''}`, rows, [['Who', (r) => r.name], ['Day', (r) => dm(r.date)], ['What', (r) => r.what]], viewLink('Employees', 'employees'));
      return {
        ...(table ? { tables: [table] } : {}),
        data: {
          from, to, total: rows.length,
          people: rows.slice(0, 40).map((r) => ({ name: r.name, userId: r.userId, day: dm(r.date), what: r.what })),
          noDateOfBirth: kind !== 'anniversary' ? pool.filter((p) => !p.birthday).length : undefined,
          note: 'Day and month only. noDateOfBirth = people whose profile has no date of birth (they cannot show up); mention it only if asked.',
        },
        links: [{ label: 'Open employees', view: 'employees' }],
      };
    },
  },
);
