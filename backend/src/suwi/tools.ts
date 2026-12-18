/**
 * Suwi's tools: the only way Claude reaches Sowaka's data. Each tool is a thin
 * wrapper over an existing service, run as the person asking, and declares the
 * dashboard API it stands for so the same People › Accesses rules apply: a
 * tool behind a tab this person wasn't given is not even offered to Claude.
 *
 * A tool returns small, plain data (never bank numbers, PAN or tokens), plus
 * optional links the panel turns into buttons. A tool in an area set to "Act
 * after you confirm" may return a proposal instead of changing anything; the
 * change only happens when HR presses Confirm (see proposals.ts).
 */
import { User } from '../models/user.model';
import { FIRST_READ_TOOLS, firstReadOn, NOTE_TOOLS } from './firstRead';
import { tabsForRequest } from '../models/dashboard-tabs';
import { hasAllDashboardTabs } from '../middleware/admin.middleware';
import { hasPayrollAccess } from '../services/payrollAccess.service';
import { LlmTool } from './llm';
import type { ParsedSheet } from './sheet';
import { cachedToolRun } from './toolCache';
import { readWhere, WHERE_AFTER_TOOLS, WHERE_INPUT, WHERE_NOTE, whereAfter } from './filters';

export type SuwiArea = 'requests' | 'attendance' | 'people' | 'payroll' | 'claims' | 'performance' | 'connect' | 'settings';
export const SUWI_AREAS: { key: SuwiArea; label: string; covers: string }[] = [
  { key: 'requests', label: 'Requests', covers: 'Leave, overtime, corrections, check-ins' },
  { key: 'attendance', label: 'Attendance', covers: 'Lates, missed punches, absences, leave balances, shifts' },
  { key: 'people', label: 'People and data', covers: 'Headcount, profiles, missing details, designations' },
  { key: 'payroll', label: 'Payroll', covers: 'Runs, pay changes, templates, tax' },
  { key: 'claims', label: 'Claims', covers: 'Reimbursements, bills, limits' },
  { key: 'performance', label: 'Performance', covers: 'KPIs, reviews, templates' },
  { key: 'connect', label: 'Connect', covers: 'Engagement, posts, polls, reported content' },
  { key: 'settings', label: 'Settings', covers: 'How Sowaka works and where things are' },
];
export type SuwiLevel = 'answer' | 'suggest' | 'act';

export interface SuwiContext {
  userId: string;
  org: string;
  user: Omit<User, 'profilePhotoUrl'>;
  payroll: boolean;
  levels: Record<SuwiArea, SuwiLevel>;
  /** Today in the company's calendar, YYYY-MM-DD. */
  today: string;
  /** The question as asked (agent.ts), for tools that must read past the router's short arguments. */
  question?: string;
  /** The spreadsheet HR attached to this question, or in the last half hour, read into rows. */
  sheet?: ParsedSheet;
  /** A line about that sheet for Suwi's instructions (its people are not employees yet: a list to add). */
  sheetNote?: string;
  /**
   * The asker's own sign-in, as their dashboard sent it with the question: dashboard_api reads the dashboard's data
   * with it, so every access rule of the API applies unchanged. Absent outside a dashboard request (checks, the exam,
   * answers made ahead): dashboard_api then refuses.
   */
  apiAuth?: string;
  /** The feature guides open in this question (guides/): the full loop offers their tools (agent.ts). */
  guides?: Set<string>;
}

export interface SuwiLink {
  label: string; view?: string; userId?: string; tab?: string;
  /**
   * What the page opens on, passed to the dashboard's setView(view, param): filters as
   * `key=value&key=value` (viewFilter below), read by the pages that take them (from, to, month,
   * date, dept, status, q; the request pages also mgr + mgrName: a manager's team). A page that reads no filters just opens.
   */
  param?: string;
  /** A file to download (a signed link Suwi made, e.g. the bills zip): the panel opens it as a download. */
  url?: string;
  /** The same file through the API (GET path, with the person's sign-in), for the panel to download in the chat with progress. */
  file?: { path: string; name: string; size: number };
  /** Opens the review page for this person and cycle with these scores and comments filled in (reviewChat.ts). */
  review?: { userId: string; period: string; parameters: { parameterId: string; score: number; note: string }[] };
}
/** A list the panel draws as a table from the data itself, so the model never has to write it out. */
export interface SuwiTable {
  title: string; columns: string[]; rows: (string | number)[][];
  /**
   * The dashboard page this list comes from, on the same filters (owner's note, 30 Nov 2026: "show the answer
   * in tables and give an option to see more on the report"): the panel shows "N more · See all in <label> →".
   * Its label is the page's name ("Attendance report"); build it with viewLink.
   */
  report?: SuwiLink;
}
export interface ToolOutput {
  /** What Claude reads: small, plain JSON. */
  data: unknown;
  /** Buttons for the panel ("Open attendance report"). */
  links?: SuwiLink[];
  /** Rows to show as tables under the answer (the model is told not to repeat them). */
  tables?: SuwiTable[];
  /** Read from today's attendance, which punches change without a write hook: answers using it are kept a minute only. */
  live?: boolean;
  /** A prepared change, shown as a "What will happen" card; nothing is saved yet. */
  proposalId?: string;
  /** Several cards at once (a sheet with a different value per row: one card per value). */
  proposalIds?: string[];
  /**
   * The reply itself, word for word, when the tool knows exactly what to say (a question it needs answered, "the card
   * is ready"): Suwi says this and nothing more, with no further model round.
   */
  say?: string;
  /** The choices under that reply, as buttons; pressing one sends its words as the next message. */
  followUps?: string[];
}

export interface SuwiTool {
  name: string;
  area: SuwiArea;
  /** One line for the "What I checked" list, e.g. "Attendance for October". */
  label: (input: Record<string, unknown>) => string;
  description: string;
  input_schema: Record<string, unknown>;
  /** The dashboard API this stands for: its tab rule decides who may use it. */
  api: { method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path: string };
  /** Needs payroll access (salary, bank, tax). */
  payroll?: boolean;
  /** Prepares a change: offered only where the area is set to "Act after you confirm". */
  acts?: boolean;
  /**
   * Its change moves money (what a payslip pays or the tax on it). Switched off for every company
   * unless SUWI_PAY_ACTIONS lists it (payActionsOn): the owner turns these on separately.
   */
  movesPay?: boolean;
  /**
   * Its change sends a notification (a push, an email, an announcement in the app) to people other than the
   * asker. Switched off for every company unless SUWI_NOTIFY_ACTIONS lists it (notifyActionsOn). The card shows
   * the exact title, text, audience count and when, word for word, before Confirm.
   */
  sendsNotice?: boolean;
  /** A tool that needs longer than the usual lookup limit (orchestrator.ts), in ms: e.g. building a zip of bills. */
  timeoutMs?: number;
  /** Never answered from the tool cache (it writes something of its own, e.g. Suwi's own feedback log). */
  noCache?: boolean;
  run: (ctx: SuwiContext, input: Record<string, unknown>) => Promise<ToolOutput>;
}

const REGISTRY = new Map<string, SuwiTool>();
export function defineTools(...tools: SuwiTool[]) {
  for (const t of tools) {
    if (REGISTRY.has(t.name)) throw new Error(`Suwi tool ${t.name} defined twice`);
    if (t.movesPay && !t.acts) throw new Error(`Suwi tool ${t.name}: movesPay is for prepared actions (acts) only`);
    if (t.sendsNotice && !t.acts) throw new Error(`Suwi tool ${t.name}: sendsNotice is for prepared actions (acts) only`);
    // A list tool that doesn't read `where` itself takes it here: read with the largest limit, then narrowed (filters.ts).
    if (WHERE_AFTER_TOOLS.has(t.name) && !t.acts) {
      const schema = t.input_schema as { properties?: Record<string, unknown> };
      t.input_schema = { ...t.input_schema, properties: { ...(schema.properties ?? {}), ...WHERE_INPUT } };
      t.description = `${t.description}${WHERE_NOTE}`;
      const inner = t.run.bind(t);
      t.run = async (ctx, input) => {
        if (!input.where || typeof input.where !== 'object') return inner(ctx, input);
        const w = await readWhere(ctx, input);
        const { where: _where, ...rest } = input;
        return whereAfter(await inner(ctx, { ...rest, limit: 200 }), w, num(input.limit, 20, 1, 200));
      };
    }
    // A `userId` / `userIds` input also takes a name or employee ID (30 Nov 2026: simulate_pay refused "Vikrant"
    // because it took a userId only). Resolved before the tool runs, so every tool's own checks (inTeam) still apply.
    const props = (t.input_schema as { properties?: Record<string, { type?: string; description?: string }> }).properties ?? {};
    const takesId = props.userId?.type === 'string';
    const takesIds = (props.userIds as { type?: string } | undefined)?.type === 'array';
    if (takesId || takesIds) {
      const NAME_OK = 'A userId, or the person\'s name or employee ID';
      t.input_schema = {
        ...t.input_schema,
        properties: {
          ...props,
          ...(takesId ? { userId: { ...props.userId, description: props.userId?.description ? `${props.userId.description} (${NAME_OK.toLowerCase()})` : NAME_OK } } : {}),
          ...(takesIds ? { userIds: { ...props.userIds, description: `${(props.userIds as { description?: string }).description ?? 'People'} (userIds, names or employee IDs)` } } : {}),
        },
      };
      const named = t.run.bind(t);
      t.run = async (ctx, input) => {
        const next = { ...input };
        if (takesId && typeof input.userId === 'string' && input.userId.trim()) next.userId = await resolveUserId(ctx, input.userId);
        if (takesIds && Array.isArray(input.userIds)) next.userIds = await Promise.all(input.userIds.map((v) => (typeof v === 'string' && v.trim() ? resolveUserId(ctx, v) : v)));
        return named(ctx, next);
      };
    }
    // Read-only tools answer from what was kept on unchanged data (toolCache.ts); changes never are.
    if (!t.acts && !t.noCache) {
      const body = t.run.bind(t);
      t.run = (ctx, input) => cachedToolRun(t, ctx, input, () => body(ctx, input));
    }
    REGISTRY.set(t.name, t);
  }
}
export const toolByName = (name: string) => REGISTRY.get(name);
/** Every tool, in a fixed order (the lesson drafter's catalogue, lessons.ts). */
export const allTools = (): SuwiTool[] => [...REGISTRY.values()].sort((a, b) => a.name.localeCompare(b.name));

/** A manager on the dashboard (team scope): sees and acts on their own subtree only. */
export const teamScoped = (u: Omit<User, 'profilePhotoUrl'>) => (u as { dashboardScope?: string }).dashboardScope === 'team';

/**
 * What a manager's Suwi may use (25 Nov 2026, HR: "enable Suwi for the managers' dashboard"): only tools whose
 * data is limited to their team. People lookups read a roster cut to their subtree (people.ts), attendance reads
 * the report the server already scopes, and review drafting saves only for their own direct reports. Every other
 * tool reads the whole company, so it is not offered, whatever their tabs say. Explanations (explain) read
 * no one's data, and give a manager no company settings.
 */
const TEAM_TOOLS = new Set([
  'search_people', 'person_details', 'dashboard_help', 'explain', 'attendance_summary', 'review_draft', 'prepare_save_review_draft',
  // A feature's guide lists only the tools the reader may use (guides/), so a manager's guide shows a manager's tools.
  // dashboard_api is not here: a manager reads through the team-scoped tools only.
  'feature_guide', 'ask_user', 'suwi_notes', 'prepare_suwi_note', 'prepare_forget_suwi_note',
  // Requests (26 Nov 2026, HR: "for the requests and anything a manager gets, the list based on his scope, the ones
  // he's allowed to respond to or see, only those"): the admin lists and decisions these use are limited to the
  // manager's team by the services themselves (orgUsersWithRows, assertInTeam); the manager's own requests are left
  // out. Overtime decisions are not here: they move pay, and wait for the owner's yes.
  'pending_requests', 'request_history', 'prepare_decide_leave', 'prepare_decide_correction', 'prepare_decide_checkins', 'prepare_cancel_leave',
  // One person's balance, calendar and punches, and the team's balances: found through the roster, which is cut
  // to the manager's team (and checked again with inTeam before reading).
  'leave_balance', 'leave_balances_list', 'leave_on_dates', 'person_attendance', 'punch_attempts', 'ool_checkins',
  // Review progress (1 Dec 2026: a manager's "which feedbacks are pending" had no tool): it reads the asker's roster,
  // which for a manager is their own subtree, so it shows only their team's managers and reviews.
  'review_progress',
  // A summary of the team's scores (17 Dec 2026): read from the same roster, so a manager's covers their own team only.
  'performance_summary',
  // What the company's policies say: the same documents everyone sees in the app.
  'policy_search',
]);
/**
 * A userId from what the model passed as one: a userId of this company is kept as it is (leavers too, whose
 * payslips and exits are still read), anything else (a name, an employee ID, an email, "me") is found with
 * findPerson, on the asker's roster (a manager's is their team). Throws findPerson's "which one?" when ambiguous.
 */
export async function resolveUserId(ctx: SuwiContext, ref: unknown): Promise<string> {
  const r = str(ref);
  if (!r) throw new Error('Say who: a name, employee ID or userId');
  const { users } = await import('../config/db');
  if (await users().countDocuments({ org: ctx.org, userId: r } as never, { limit: 1 })) return r;
  const { findPerson } = await import('./tools/people');
  return (await findPerson(ctx, r)).userId;
}

/** May a manager (team scope) use this tool at all? */
export const isTeamTool = (name: string) => TEAM_TOOLS.has(name);

/**
 * Refuses when a manager (team scope) names someone outside their subtree; HR passes. For tools whose service
 * reads one person without its own team check (the dashboard route has requireTeamScope in front of it).
 */
export async function inTeam(ctx: SuwiContext, userId: string): Promise<void> {
  if (!teamScoped(ctx.user)) return;
  const { subtreeOf } = await import('../services/manager-scope');
  if (!(await subtreeOf(ctx.org, ctx.userId)).has(userId)) throw new Error('That person is not in your team');
}

/**
 * Pay-moving actions (30 Nov 2026): built but off. On only for the companies the env var
 * SUWI_PAY_ACTIONS lists, comma-separated org ids (`*` for every company); unset or empty = off for everyone. Read on
 * every call, so a restart with a new value is all it takes. Also checked on Confirm (proposals.ts).
 */
export function payActionsOn(org: string): boolean {
  const list = (process.env.SUWI_PAY_ACTIONS ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  // `*`: every company (the owner's decision of 16 Dec 2026); each change is still a card HR confirms.
  return Boolean(org) && (list.includes('*') || list.includes(org));
}

/**
 * Actions that send a notification (30 Nov 2026): built but off, exactly like pay actions. On only for the
 * companies SUWI_NOTIFY_ACTIONS lists, comma-separated org ids; unset or empty = off for everyone. Read on every
 * call; also checked on propose, Confirm and Undo (proposals.ts).
 */
export function notifyActionsOn(org: string): boolean {
  const list = (process.env.SUWI_NOTIFY_ACTIONS ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  return Boolean(org) && list.includes(org);
}

/** May this person use this tool? The same checks as the API it stands for. */
export function toolAllowed(ctx: SuwiContext, t: SuwiTool): boolean {
  // Opening guides and reading the dashboard's own data belong to the first read (firstRead.ts): off, they don't exist.
  if (FIRST_READ_TOOLS.has(t.name) && !firstReadOn(ctx.org)) return false;
  if (t.movesPay && !payActionsOn(ctx.org)) return false;
  if (t.sendsNotice && !notifyActionsOn(ctx.org)) return false;
  if (teamScoped(ctx.user) && !TEAM_TOOLS.has(t.name)) return false;
  if (t.payroll && !ctx.payroll) return false;
  if (t.acts && !NOTE_TOOLS.has(t.name) && ctx.levels[t.area] !== 'act') return false;
  if (hasAllDashboardTabs(ctx.user)) return true;
  const needed = tabsForRequest(t.api.method, t.api.path);
  if (needed === null) return true;
  const mine = new Set(ctx.user.dashboardTabs ?? []);
  return needed.some((tab) => mine.has(tab));
}

export function toolsFor(ctx: SuwiContext): SuwiTool[] {
  return [...REGISTRY.values()].filter((t) => toolAllowed(ctx, t));
}

export const asLlmTool = (t: SuwiTool): LlmTool => ({ name: t.name, description: t.description, input_schema: t.input_schema });

export function contextFor(user: Omit<User, 'profilePhotoUrl'>, levels: Record<SuwiArea, SuwiLevel>, today: string): SuwiContext {
  return { userId: user.userId, org: user.org!, user, payroll: hasPayrollAccess(user), levels, today };
}

/** The filter keys the dashboard's pages read from a link (hr-admin-web/src/dashboard/viewLink.ts). */
export type ViewFilter = { from?: string; to?: string; month?: string; date?: string; dept?: string; status?: string; q?: string; mgr?: string; mgrName?: string };

/** A link's `param` from filters, empty ones left out; '' when there are none. */
export function viewFilter(f: ViewFilter): string {
  return Object.entries(f).filter(([, v]) => typeof v === 'string' && v.trim()).map(([k, v]) => `${k}=${encodeURIComponent(String(v).trim())}`).join('&');
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "5 Nov" or "1–30 Nov" or "28 Oct – 3 Nov", for a link's label (two links to one page on other dates keep both). */
export function shortRange(from: string, to: string): string {
  const d = (iso: string) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1] ?? ''}`;
  if (from === to) return d(from);
  return from.slice(0, 7) === to.slice(0, 7) ? `${Number(from.slice(8, 10))}–${d(to)}` : `${d(from)} – ${d(to)}`;
}

/** A link to a page opened on these filters (the param is left off when there are none). */
export function viewLink(label: string, view: string, f: ViewFilter = {}): SuwiLink {
  const param = viewFilter(f);
  return { label, view, ...(param ? { param } : {}) };
}

/**
 * The report each area's answers come from, for an answer that read data but brought no button
 * back (a tool that returns only figures): "See in <report>" so HR can check the numbers there.
 */
const AREA_REPORT: Partial<Record<SuwiArea, { view: string; title: string }>> = {
  attendance: { view: 'attendancereport', title: 'Attendance report' },
  requests: { view: 'leave', title: 'Leave requests' },
  people: { view: 'employees', title: 'Employees' },
  payroll: { view: 'payruns', title: 'Payroll Runs' },
  claims: { view: 'reimbursements', title: 'Reimbursements' },
  performance: { view: 'feedback', title: 'Performance Reviews' },
  connect: { view: 'feed', title: 'Feed' },
};
/** Tools that read help text, not data: they never earn a "See in" link. */
const NOT_DATA = new Set(['dashboard_help', 'explain', 'payroll_term']);
/** Does this tool read help text only (no one's data)? Fine for any role, whatever the question. */
export const isHelpTool = (name: string) => NOT_DATA.has(name);

/** "See in <report>" for the first data tool that ran, when the answer has no links; [] otherwise. */
export function defaultLinks(ctx: SuwiContext, ran: string[], links: SuwiLink[]): SuwiLink[] {
  if (links.length) return [];
  for (const name of ran) {
    const t = REGISTRY.get(name);
    if (!t || t.acts || NOT_DATA.has(name)) continue;
    const r = AREA_REPORT[t.area];
    if (!r || (t.area === 'payroll' && !ctx.payroll)) continue;
    return [{ label: `See in ${r.title}`, view: r.view }];
  }
  return [];
}

// —— Notes meant for the model, never for HR (30 Nov 2026: "Lists show the first 60; counts are complete" reached an
// instant answer). Tools put such notes in their data (`cut`, `shownToHr`, or a `note` like "HR sees them all in the
// table: do not list them"); the model reads them, but text shown to HR is scrubbed of them here. ——
/** Keys in a tool's data that only steer the model. */
export const MODEL_ONLY_KEYS = new Set(['cut', 'shownToHr']);
const INTERNAL_NOTE = /[^.;\n]*(\bdo not (?:list|repeat|name)\b[^.;\n]*|in the table under your answer|\bLists show the first \d+|\b[Tt]he table shows the first \d+|\bcounts are complete|ask with a narrower filter or a bigger limit[^.;\n]*|\bHR sees (?:them all|everyone|all \d+|each row|every change)[^.;\n]*)[.;]?/g;
/** Text for HR with the model-only notes taken out. */
export function userFacingText(text: string, keepIfEmpty = true): string {
  if (!text) return text;
  const out = text.replace(INTERNAL_NOTE, '').replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([.,:;])/g, '$1').replace(/\n{3,}/g, '\n\n').trim();
  return out || (keepIfEmpty ? text : out);
}
/** A tool's data for a writer whose words go straight to HR: model-only keys dropped and notes scrubbed. */
export function forReader(v: unknown, depth = 0): unknown {
  if (typeof v === 'string') return userFacingText(v, false);
  if (Array.isArray(v)) return v.map((x) => forReader(x, depth + 1));
  if (v && typeof v === 'object' && !(v instanceof Date) && depth < 8) return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([k]) => !MODEL_ONLY_KEYS.has(k)).map(([k, x]) => [k, forReader(x, depth + 1)]));
  return v;
}

// —— Small helpers for tool code ——
export const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export const num = (v: unknown, dflt: number, min = -Infinity, max = Infinity) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
};
/** A YYYY-MM month from input, else this month. */
export const monthOf = (v: unknown, today: string) => (typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? v : today.slice(0, 7));
export const rupees = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

// —— Tables from a tool's own data (owner's note, 30 Nov 2026: answers as tables, with "See all in <report>") ——
/** "5 Nov 2026" from YYYY-MM-DD (or an ISO timestamp, or a Date); '' when there is none. */
export function dmy(v: unknown): string {
  const iso = v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : '';
  if (!/^\d{4}-\d{2}-\d{2}/.test(iso)) return '';
  return `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1] ?? ''} ${iso.slice(0, 4)}`;
}
/** ₹ with lakh grouping from whole rupees (rupees() above takes paise). */
export const inr = (r: unknown) => (typeof r === 'number' && Number.isFinite(r) ? `₹${Math.round(r).toLocaleString('en-IN')}` : '');
/** A cell: text, a number, Yes/No, or '' (never null, undefined or objects). */
export const cell = (v: unknown): string | number => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' ? v : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : '');
/**
 * A table for the panel from rows the tool already has (no extra reads): `report` is the page with the
 * same list (viewLink). Undefined when there are no rows, so `...(t ? { tables: [t] } : {})` is the usual use.
 */
export function listTable<T>(title: string, items: T[], columns: [string, (x: T) => unknown][], report?: SuwiLink): SuwiTable | undefined {
  if (!items.length) return undefined;
  return { title, columns: columns.map(([c]) => c), rows: items.map((x) => columns.map(([, f]) => cell(f(x)))), ...(report ? { report } : {}) };
}
