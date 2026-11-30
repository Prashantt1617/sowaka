// Any filter on a list tool's own rows (owner, 30 Nov 2026: "leave requests under Inderjeet … with that
// filter applied", then "not just manager, it should be able to handle ANY filter on its own from the
// API's response"). A list tool takes `where`: field → value | value[] | {from,to} | {min,max}, matched
// case-insensitively against the fields its rows carry. `manager` is a manager's team (everyone below
// them unless includeIndirect is false), found the way search_people finds people. Fields the rows don't
// carry are ignored and handed back (ignoredFilters) so Suwi can say so. The table's "See all in …" link
// carries the same filters (mgr/mgrName for the team, status, f.<field> for the rest), which the list
// pages read (hr-admin-web/src/dashboard/linkFilters.ts).
import type { SuwiContext, SuwiLink, ToolOutput } from './tools';

/** The one sentence every list tool's description ends with. */
export const WHERE_NOTE = " where: filter rows by any field shown (e.g. {department:'3D', manager:'Inderjeet', status:'Pending', from:'2026-11-01'}).";
export const WHERE_INPUT = { where: { type: 'object' } };

/** A field's name as the rows and the dashboard pages know it. */
const ALIAS: Record<string, string> = {
  who: 'name', employee: 'name', person: 'name', employeename: 'name', fullname: 'name',
  empid: 'employeeId', employeeid: 'employeeId', employeecode: 'employeeId', empcode: 'employeeId', code: 'employeeId',
  dept: 'department', department: 'department', team: 'department',
  designation: 'designation', role: 'designation', title: 'designation',
  location: 'location', office: 'location', branch: 'location', city: 'location',
  manager: 'manager', reportsto: 'manager', reportingmanager: 'manager', under: 'manager', managerid: 'manager', managername: 'manager', teamof: 'manager',
  type: 'type', kind: 'type', leavetype: 'type', category: 'type', claimtype: 'type',
  employeetype: 'employeeType', emptype: 'employeeType',
  status: 'status', state: 'status',
  date: 'date', dates: 'date', day: 'date', workdate: 'date', expensedate: 'date', startdate: 'date',
  from: 'from', to: 'to', since: 'from', until: 'to',
  includeindirect: 'includeIndirect', indirect: 'includeIndirect',
  amount: 'amount', rupees: 'amount', value: 'amount', total: 'amount',
  days: 'days', hours: 'hours', waiting: 'waiting', dayswaiting: 'waiting',
  decided: 'decided', decidedon: 'decided', decidedby: 'decidedBy',
  joined: 'joined', joiningdate: 'joined', joining: 'joined',
};
export const canonField = (k: string) => { const c = k.toLowerCase().replace(/[^a-z0-9]/g, ''); return ALIAS[c] ?? c; };
const norm = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z0-9₹.]+/g, ' ').trim();
const ISO = /^\d{4}-\d{2}-\d{2}/;

export type WhereTeam = { id: string; name: string; indirect: boolean; ids: Set<string>; names: Set<string> };
export interface Where { conds: { field: string; value: unknown }[]; team: WhereTeam | null; given: boolean }
export const NO_WHERE: Where = { conds: [], team: null, given: false };

/** The `where` input (and the older reportsTo/includeIndirect) read and the manager found. */
export async function readWhere(ctx: SuwiContext, i: Record<string, unknown>): Promise<Where> {
  const raw: Record<string, unknown> = i.where && typeof i.where === 'object' && !Array.isArray(i.where) ? { ...(i.where as Record<string, unknown>) } : {};
  if (typeof i.reportsTo === 'string' && i.reportsTo.trim() && raw.manager == null) raw.manager = i.reportsTo;
  if (i.includeIndirect === false && raw.includeIndirect == null) raw.includeIndirect = false;
  const conds: Where['conds'] = [];
  let manager: string | null = null; let indirect = true; let from: unknown; let to: unknown;
  for (const [k, v] of Object.entries(raw)) {
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue;
    const f = canonField(k);
    if (f === 'includeIndirect') indirect = v !== false && v !== 'false';
    else if (f === 'from') from = v;
    else if (f === 'to') to = v;
    else if (f === 'manager') manager = String(Array.isArray(v) ? v[0] : v);
    else conds.push({ field: f, value: v });
  }
  if (from != null || to != null) conds.push({ field: 'date', value: { from, to } });
  let team: WhereTeam | null = null;
  if (manager) {
    // Loaded when asked: people.ts reads the tools module, which reads this one.
    const { findPerson, roster, teamOf } = await import('./tools/people');
    const all = await roster(ctx);
    const lead = await findPerson(ctx, manager, all);
    const under = teamOf(lead.userId, all, indirect);
    team = { id: lead.userId, name: lead.name, indirect, ids: new Set(under.map((p) => p.userId)), names: new Set(under.map((p) => norm(p.name))) };
  }
  return { conds, team, given: conds.length > 0 || team != null };
}

/** Does one value match one condition? Arrays on either side: any; {from,to}/{min,max}: a range (a [start,end] value overlaps it). */
export function fits(v: unknown, c: unknown): boolean {
  if (Array.isArray(c)) return c.some((x) => fits(v, x));
  const span = Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'string' && ISO.test(x)) ? [String(v[0]).slice(0, 10), String(v[1]).slice(0, 10)] : null;
  if (c && typeof c === 'object') {
    const r = c as { from?: unknown; to?: unknown; min?: unknown; max?: unknown };
    const lo = r.from ?? r.min; const hi = r.to ?? r.max;
    if (span) return (lo == null || span[1] >= String(lo)) && (hi == null || span[0] <= String(hi));
    if (Array.isArray(v)) return v.some((x) => fits(x, c));
    if (v == null || v === '') return false;
    if (typeof lo === 'number' || typeof hi === 'number') {
      const n = typeof v === 'number' ? v : Number(String(v).replace(/[^\d.-]/g, ''));
      return Number.isFinite(n) && (lo == null || n >= Number(lo)) && (hi == null || n <= Number(hi));
    }
    const s = String(v).slice(0, 10);
    return (lo == null || s >= String(lo)) && (hi == null || s <= String(hi));
  }
  if (span) return typeof c === 'string' && ISO.test(c) ? span[0] <= c.slice(0, 10) && span[1] >= c.slice(0, 10) : false;
  if (Array.isArray(v)) return v.some((x) => fits(x, c));
  if (typeof c === 'number') { const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[^\d.-]/g, '')); return n === c; }
  if (typeof c === 'boolean') return (v === true || /^(yes|true)$/i.test(String(v))) === c;
  const want = norm(c); const have = norm(v);
  return Boolean(want) && (have === want || have.includes(want));
}

/** Rows narrowed by `where`, reading each field through `fields`; the fields it could not read come back as ignored. */
export function applyWhere<T>(rows: T[], w: Where, fields: Record<string, (r: T) => unknown>, userIdOf?: (r: T) => string | undefined): { rows: T[]; ignored: string[]; where: Where } {
  const known = w.conds.filter((c) => fields[c.field]);
  const ignored = w.conds.filter((c) => !fields[c.field]).map((c) => c.field);
  const out = rows.filter((r) => {
    if (w.team) {
      const id = userIdOf?.(r);
      if (id ? !w.team.ids.has(id) : fields.name ? !w.team.names.has(norm(fields.name(r))) : false) return false;
    }
    return known.every((c) => fits(fields[c.field](r), c.value));
  });
  // The where as applied (fields it could not read left out), for the links and chips.
  return { rows: out, ignored, where: { ...w, conds: known, given: known.length > 0 || w.team != null } };
}

/** What a where shows as chips and labels: "Team of Inderjeet Singh", "Department: 3D". */
const show = (v: unknown): string => (Array.isArray(v) ? v.map(show).join(', ') : v && typeof v === 'object'
  ? (() => { const r = v as Record<string, unknown>; return `${r.from ?? r.min ?? ''}–${r.to ?? r.max ?? ''}`; })() : String(v));
const fieldLabel = (f: string) => `${f[0].toUpperCase()}${f.slice(1).replace(/([A-Z])/g, ' $1').toLowerCase()}`;
export function whereChips(w: Where, skip: string[] = []): string[] {
  return [...(w.team ? [`Team of ${w.team.name}`] : []), ...w.conds.filter((c) => !skip.includes(c.field)).map((c) => `${fieldLabel(c.field)}: ${show(c.value)}`)];
}

/** The list pages that read link filters (the rest open as before). */
const FILTER_PAGES = new Set(['leave', 'overtime', 'attendance', 'reimbursements', 'employees']);
/** A link's value for one condition: a list as a,b; a range as a..b. */
const linkValue = (v: unknown): string => (Array.isArray(v) ? v.map(linkValue).join(',') : v && typeof v === 'object'
  ? (() => { const r = v as Record<string, unknown>; return `${r.from ?? r.min ?? ''}..${r.to ?? r.max ?? ''}`; })() : String(v));

/**
 * A page link carrying the where: mgr + mgrName for the team, status where it is one value (the pages'
 * own status filter), f.<field> for the rest; dates stay with the page's own period. The label says it.
 */
export function linkWhere(link: SuwiLink, w: Where): SuwiLink {
  if (!w.given || !link.view || !FILTER_PAGES.has(link.view) || link.url || link.file) return link;
  const params = new URLSearchParams(link.param && link.param.includes('=') ? link.param : '');
  const shown: string[] = [];
  if (w.team) { params.set('mgr', w.team.id); params.set('mgrName', w.team.name); shown.push(`Team of ${w.team.name}`); }
  for (const c of w.conds) {
    if (c.field === 'date') continue;
    if (c.field === 'status' && typeof c.value === 'string') { const s = c.value.trim().toLowerCase(); params.set('status', `${s[0]?.toUpperCase() ?? ''}${s.slice(1)}`); shown.push(`${fieldLabel('status')}: ${c.value}`); continue; }
    params.set(`f.${c.field}`, linkValue(c.value)); shown.push(`${fieldLabel(c.field)}: ${show(c.value)}`);
  }
  if (!shown.length) return link;
  const param = [...params.entries()].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return { ...link, label: `${link.label} · ${shown.join(', ')}`, param };
}

/** Every page link in an answer carrying the where (the table's report and the buttons). */
export function outputLinksWhere(out: ToolOutput, w: Where): ToolOutput {
  if (!w.given) return out;
  return {
    ...out,
    links: out.links?.map((l) => linkWhere(l, w)),
    tables: out.tables?.map((t) => (t.report ? { ...t, report: linkWhere(t.report, w) } : t)),
  };
}

/** A plain row object's field, by its own key names (employeeName → name, dept → department …). */
function objectField(row: Record<string, unknown>, field: string): unknown {
  for (const [k, v] of Object.entries(row)) if (canonField(k) === field) return v;
  if (field === 'name' && row.employee && typeof row.employee === 'object') return (row.employee as Record<string, unknown>).name;
  return undefined;
}

/**
 * For a list tool that does not read `where` itself: its answer (read with the largest limit) narrowed
 * afterwards. data.rows (objects) and each table (by column name) keep only the matching rows; total
 * follows; other counts in data are from before the filter, which the note says.
 */
export function whereAfter(out: ToolOutput, w: Where, limit: number): ToolOutput {
  if (!w.given) return out;
  const matched = new Set<string>();
  const data = (out.data && typeof out.data === 'object' && !Array.isArray(out.data) ? { ...(out.data as Record<string, unknown>) } : null);
  if (data && Array.isArray(data.rows) && data.rows.every((r) => r && typeof r === 'object')) {
    const rows = data.rows as Record<string, unknown>[];
    const sample = rows[0] ?? {};
    const fields: Record<string, (r: Record<string, unknown>) => unknown> = {};
    for (const c of w.conds) if (objectField(sample, c.field) !== undefined || rows.some((r) => objectField(r, c.field) !== undefined)) { fields[c.field] = (r) => objectField(r, c.field); matched.add(c.field); }
    if (!fields.name) fields.name = (r) => objectField(r, 'name');
    const { rows: kept } = applyWhere(rows, w, fields, (r) => (typeof r.userId === 'string' ? r.userId : undefined));
    if (typeof data.total === 'number') data.total = kept.length;
    data.rows = kept.slice(0, limit);
  }
  const tables = out.tables?.map((t) => {
    const at: Record<string, number> = {};
    t.columns.forEach((c, n) => { at[canonField(c)] = n; });
    const fields: Record<string, (r: (string | number)[]) => unknown> = {};
    for (const c of w.conds) if (at[c.field] != null) { fields[c.field] = (r) => r[at[c.field]]; matched.add(c.field); }
    if (at.name != null) fields.name = (r) => r[at.name];
    const { rows } = applyWhere(t.rows, w, fields);
    return { ...t, rows };
  });
  const ignored = w.conds.map((c) => c.field).filter((f) => !matched.has(f));
  const used: Where = { ...w, conds: w.conds.filter((c) => matched.has(c.field)), given: matched.size > 0 || w.team != null };
  return {
    ...out,
    data: { ...(data ?? { result: out.data }), where: { applied: whereChips(w, ignored), note: 'Narrowed after reading: counts other than total are from before the filter.' }, ...(ignored.length ? { ignoredFilters: ignored } : {}) },
    tables: tables?.map((t) => (t.report ? { ...t, report: linkWhere(t.report, used) } : t)),
    links: out.links?.map((l) => linkWhere(l, used)),
  };
}

/** The list tools that take `where` through whereAfter (the request tools and search_people read it themselves). */
export const WHERE_AFTER_TOOLS = new Set([
  'leave_balances_list', 'attendance_summary', 'ool_checkins', 'claims_to_check', 'claims_by_person', 'review_requests',
  'team_attendance_patterns', 'shift_gaps', 'missing_details', 'lifecycle_offboarding_board', 'review_progress',
  'face_check_status', 'payroll_report', 'journey_tasks', 'closed_journeys', 'employee_activity', 'placements_summary',
]);
