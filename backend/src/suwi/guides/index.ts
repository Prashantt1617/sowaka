/**
 * Suwi's feature guides: what Suwi knows about each part of Sowaka before it answers.
 *
 * One file per feature (guides/<feature>.ts) holds only what cannot be worked out from the code: what kind of
 * request belongs to the feature, the rules of how it works, and recipes for requests that have no tool of their
 * own ("duplicate a template" = read it, then create one with what was read). Everything else in a guide is
 * read from the code when the guide is shown, so it cannot go stale:
 *
 *   - where it is on the dashboard and in the employee app, and the how-tos (content/help.ts);
 *   - the Suwi tools that read and change it (the tool registry), only the ones the asker may use;
 *   - every dashboard API of the feature (the Express router itself): the reads Suwi can make with
 *     dashboard_api, and the changes the pages make, each with the Suwi tool that prepares it.
 *
 * The first read of every message (orchestrator.ts) sees the index (one line per feature) and names the
 * features a request is about; the full loop (agent.ts) is then given those guides and those features' tools,
 * and can open another with the feature_guide tool. `npm run suwi-guides:check` fails when a dashboard API,
 * a dashboard page, an app screen or a tool belongs to no guide.
 */
import { APP_SCREENS, HOW_TOS, VIEWS } from '../content/help';
import { allTools, SuwiArea, SuwiContext, SuwiTool, toolAllowed, toolByName } from '../tools';
import { attendance } from './attendance';
import { claims } from './claims';
import { engagement } from './engagement';
import { erp } from './erp';
import { exits } from './exits';
import { hiring } from './hiring';
import { leave } from './leave';
import { onboarding } from './onboarding';
import { overtime } from './overtime';
import { payroll } from './payroll';
import { people } from './people';
import { performance } from './performance';
import { placements } from './placements';
import { setup } from './setup';
import { shifts } from './shifts';
import { support } from './support';

export interface FeatureGuide {
  key: string;
  title: string;
  /** The Suwi area whose level (Answer only / Suggest / Act) and payroll rule apply to this feature's data. */
  area: SuwiArea;
  /** One line for the index: the requests that belong here, in the words people use. */
  covers: string;
  /** Dashboard pages and app screens of the feature: view keys from content/help.ts (app screens are app:<key>). */
  views: string[];
  /** The dashboard API paths that belong to the feature. The first guide in GUIDES that matches a path owns it. */
  apis: RegExp[];
  /** Tools that belong here although their API sits under another feature's path. */
  tools?: string[];
  /** How the feature works: rules the model must not guess. */
  how: string[];
  /** Requests with no tool of their own, and the steps that do them with the tools and reads there are. */
  recipes: { ask: string; do: string }[];
  /** What a read returns, where the path does not say it: 'GET /admin/shifts' → a line. */
  apiNotes?: Record<string, string>;
}

/** In matching order: a path is owned by the first guide whose `apis` match it, so the narrow ones come first. */
export const GUIDES: FeatureGuide[] = [exits, overtime, attendance, leave, shifts, payroll, claims, performance, hiring, onboarding, engagement, support, placements, erp, setup, people];

export const guideByKey = (key: string): FeatureGuide | undefined => GUIDES.find((g) => g.key === key);
export const guideForPath = (path: string): FeatureGuide | undefined => GUIDES.find((g) => g.apis.some((re) => re.test(path)));

/** Offered whatever the feature: finding people, help, explanations, and the two tools that open guides and read the dashboard. */
export const GENERAL_TOOLS = new Set(['search_people', 'person_details', 'dashboard_help', 'explain', 'feature_guide', 'dashboard_api', 'query_data', 'ask_user', 'suwi_notes', 'prepare_suwi_note', 'prepare_forget_suwi_note']);

/** Tool names written in a guide's rules and recipes ("one prepare_bulk_assign call…"). */
const namedIn = (g: FeatureGuide): Set<string> => new Set([...g.how, ...g.recipes.map((r) => r.do)].flatMap((line) => line.match(/\b[a-z]+(?:_[a-z0-9]+)+\b/g) ?? []));

/**
 * The tools of a feature: the ones whose API is on its paths, the ones its guide lists, and every tool its rules
 * or recipes name, so a recipe never points at a tool the loop was not given (16 Dec 2026: the shifts guide said
 * "one prepare_bulk_assign call", a tool filed under people, and the model had only prepare_assign_shift).
 */
export function guideTools(g: FeatureGuide): SuwiTool[] {
  const named = namedIn(g);
  return allTools().filter((t) => !GENERAL_TOOLS.has(t.name) && (g.tools?.includes(t.name) || named.has(t.name) || guideForPath(t.api.path) === g));
}

/** The tools to offer for these features, for this person (general tools are added by the caller). */
export function toolsOfGuides(ctx: SuwiContext, keys: Iterable<string>): SuwiTool[] {
  const out = new Map<string, SuwiTool>();
  for (const key of keys) {
    const g = guideByKey(key);
    if (g) for (const t of guideTools(g)) if (toolAllowed(ctx, t)) out.set(t.name, t);
  }
  return [...out.values()];
}

/** One line per feature, for the first read and the full loop's instructions. The same for everyone (it caches). */
export function guideIndex(): string {
  return GUIDES.map((g) => `- ${g.key}: ${g.covers}`).join('\n');
}

/** The feature keys in a model's reply that exist, in the order given, at most `max`. */
export function knownGuides(keys: unknown, max = 3): string[] {
  const out: string[] = [];
  for (const k of Array.isArray(keys) ? keys : []) {
    const key = typeof k === 'string' ? k.trim().toLowerCase() : '';
    if (guideByKey(key) && !out.includes(key)) out.push(key);
    if (out.length >= max) break;
  }
  return out;
}

// —— Every dashboard API, read from the router itself ——

export interface ApiRoute { method: string; path: string; test: RegExp }

/** The dashboard's own API: what its pages call. The employee app's routes (own data only) are not part of it. */
export const isDashboardPath = (path: string): boolean => /^\/(admin|manager)\/|^\/holidays(\/|$)/.test(path);
/** A route that answers with a file (a PDF, a sheet, an image), not data. */
export const isFilePath = (path: string): boolean => /\/(file|files|media|template|pass\.ics|download|export|zip|pdf)(\/|$)/.test(path);

type Layer = { route?: { path: string | string[]; methods: Record<string, boolean> }; handle?: { stack?: Layer[] }; regexp: RegExp & { fast_slash?: boolean } };

/** The mount path of a nested router, from the pattern Express 4 compiles it to ("/admin/payroll"). */
function mountOf(re: RegExp & { fast_slash?: boolean }): string | null {
  if (re.fast_slash) return '';
  const m = /^\/\^((?:\\\/[^\\?(]+)+)\\\/\?\(\?=\\\/\|\$\)\/i$/.exec(String(re));
  return m ? m[1].replace(/\\\//g, '/') : null;
}

const pathTest = (path: string): RegExp => new RegExp(`^${path
  .replace(/[.+^${}()|[\]\\]/g, '\\$&')
  .replace(/\/:[A-Za-z0-9_]+\?/g, '(?:/[^/]+)?')
  .replace(/:[A-Za-z0-9_]+/g, '[^/]+')
  .replace(/\*/g, '.*')}/?$`);

export function routesOf(stack: Layer[], base = '', into: ApiRoute[] = []): ApiRoute[] {
  for (const l of stack) {
    if (l.route) {
      for (const p of [l.route.path].flat()) {
        if (typeof p !== 'string') continue;
        const path = `${base}${p === '/' ? '' : p}` || '/';
        for (const m of Object.keys(l.route.methods)) {
          const method = m.toUpperCase();
          if (method !== '_ALL' && !into.some((r) => r.method === method && r.path === path)) into.push({ method, path, test: pathTest(path) });
        }
      }
    } else if (l.handle?.stack) {
      const mount = mountOf(l.regexp);
      if (mount !== null) routesOf(l.handle.stack, base + mount, into);
    }
  }
  return into;
}

let ROUTES: ApiRoute[] | null = null;
/** Every dashboard API route, read once from the mounted router (loaded here, not at the top: the router loads Suwi). */
export async function dashboardRoutes(): Promise<ApiRoute[]> {
  if (ROUTES) return ROUTES;
  const { router } = await import('../../routes');
  ROUTES = routesOf((router as unknown as { stack: Layer[] }).stack).filter((r) => isDashboardPath(r.path)).sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
  return ROUTES;
}

/** The read route a concrete path belongs to ("/admin/shifts/abc" → GET /admin/shifts/:id), if there is one. */
export async function readRouteFor(path: string): Promise<ApiRoute | undefined> {
  const routes = (await dashboardRoutes()).filter((r) => r.method === 'GET' && r.test.test(path));
  // A fixed path beats one with a parameter in the same place ("/admin/kpi/cycle" over "/admin/kpi/:id").
  return routes.sort((a, b) => (a.path.match(/:/g)?.length ?? 0) - (b.path.match(/:/g)?.length ?? 0))[0];
}

// —— A guide as the model reads it ——

const firstSentence = (s: string, max = 150): string => {
  const one = s.replace(/\s+/g, ' ').split(/(?<!\b(?:e\.g|i\.e|etc|vs))(?<=[.!?])\s/)[0] ?? s;
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};

/** A tool in a guide: its name and what it is for. Its inputs are in the tool's own definition, which the loop is given. */
const toolLine = (t: SuwiTool, width = 110): string => `- ${t.name}: ${firstSentence(t.description, width)}`;

/** A tool's API with its ids as the tools write them ("/admin/shifts/x/assign") against a route ("/admin/shifts/:id/assign"). */
const toolIsFor = (t: SuwiTool, r: ApiRoute): boolean => t.api.method === r.method && r.test.test(t.api.path.replace(/\/CODE(\/|$)/g, '/x$1'));

/** Longest first: the parts trimmed when a guide runs over its size. */
const MAX_GUIDE_CHARS = 13_000;

/**
 * The whole guide for one feature, for this person: rules, where it is, how-tos, their tools, the reads
 * dashboard_api can make, the changes the pages make, and the recipes.
 */
export async function renderGuide(ctx: SuwiContext, key: string): Promise<string | null> {
  const g = guideByKey(key);
  if (!g) return null;
  const pages = [...VIEWS, ...APP_SCREENS].filter((v) => g.views.includes(v.view));
  const dash = pages.filter((v) => !v.app).map((v) => `- ${v.path}: ${firstSentence(v.what, 170)}${v.parts?.length ? ` (inside: ${v.parts.map((p) => p.name).join(', ')})` : ''}${v.feature ? ` [only where ${v.feature} is switched on]` : ''}`);
  const app = pages.filter((v) => v.app).map((v) => `- ${v.path}: ${firstSentence(v.what, 150)}`);
  const howTos = HOW_TOS.filter((h) => g.views.includes(h.view)).map((h) => `- ${h.title}: ${h.steps.join(' → ')}`);
  const mine = guideTools(g).filter((t) => toolAllowed(ctx, t));
  // A feature with very many tools (payroll) gets shorter lines, so its pages and how-tos still fit.
  const width = mine.length > 30 ? 80 : 110;
  const reads = mine.filter((t) => !t.acts).map((t) => toolLine(t, width));
  const changes = mine.filter((t) => t.acts).map((t) => toolLine(t, width));
  const routes = (await dashboardRoutes()).filter((r) => guideForPath(r.path) === g);
  // Only for someone who may read the dashboard's data directly (not a manager: their tools are team-scoped).
  const reader = toolByName('dashboard_api');
  const canRead = Boolean(reader && toolAllowed(ctx, reader)) && (g.area !== 'payroll' || ctx.payroll);
  const getLines = !canRead ? [] : routes.filter((r) => r.method === 'GET' && !isFilePath(r.path)).map((r) => `- ${r.path}${g.apiNotes?.[`GET ${r.path}`] ? `: ${g.apiNotes[`GET ${r.path}`]}` : ''}`);
  const all = guideTools(g);
  const writeLines = routes.filter((r) => r.method !== 'GET').map((r) => {
    const tools = all.filter((t) => t.acts && toolIsFor(t, r)).map((t) => t.name);
    return `${r.method} ${r.path}${tools.length ? ` (${tools.join(', ')})` : ''}`;
  });
  const part = (title: string, lines: string[]) => (lines.length ? `${title}\n${lines.join('\n')}` : '');
  const build = (writes: string[], apps: string[]) => [
    `# ${g.title} (feature: ${g.key})`,
    part('How it works:', g.how.map((h) => `- ${h}`)),
    part('Requests with no tool of their own, and how to do them:', g.recipes.map((r) => `- "${r.ask}": ${r.do}`)),
    part('Your tools that read it:', reads),
    part('Your tools that change it (each prepares a card HR confirms; nothing is saved before that):', changes),
    part('Dashboard data you can read with dashboard_api (GET; fill :ids with real ids from an earlier read):', getLines),
    writes.length ? `Changes the dashboard's pages make here (the Suwi tool that prepares each is in brackets; with none, look through your tools above before saying it can't be done, and if there really is none say where on the dashboard to do it):\n${writes.join('; ')}` : '',
    part('Where it is on the dashboard:', dash),
    part('How-tos:', howTos),
    part('In the employee app:', apps),
  ].filter(Boolean).join('\n\n');
  let text = build(writeLines, app);
  if (text.length > MAX_GUIDE_CHARS) text = build(writeLines, []);
  if (text.length > MAX_GUIDE_CHARS) text = build(writeLines.filter((w) => w.includes('(')), []);
  return text.length > MAX_GUIDE_CHARS ? `${text.slice(0, MAX_GUIDE_CHARS)}…` : text;
}
