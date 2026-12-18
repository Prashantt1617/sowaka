// The two tools that let Suwi work a request out instead of needing a tool made for it:
//   feature_guide   opens one feature's guide (guides/): its rules, where it is, its tools, the dashboard data
//                   behind it and recipes for requests with no tool of their own;
//   dashboard_api   reads any of the dashboard's own data, exactly as the dashboard would for this person.
// Reads only. Every change still goes through a prepare_ tool and its Confirm card.
import { env } from '../../config/env';
import { defineTools, num, str, SuwiContext } from '../tools';
import { dashboardRoutes, guideByKey, guideForPath, GUIDES, isDashboardPath, isFilePath, readRouteFor, renderGuide } from '../guides';

/** Where the dashboard's API answers: this same server. A check points it at its own listener. */
let base: string | null = null;
export function setDashboardApiBase(url: string | null): void { base = url; }
const apiBase = () => base ?? `http://127.0.0.1:${env.port}`;

const READ_TIMEOUT_MS = 8_000;
const MAX_BODY_CHARS = 4_000_000;
/** Never passed on: pictures, sign-in secrets and face data say nothing an answer needs. */
const DROP_KEY = /photo|avatar|base64|password|passcode|otp|token|secret|descriptor|embedding|signatureimage/i;

interface Trim { find: string; pick: Set<string>; limit: number }

/** The answer cut to what a model can read: long lists shortened (with a count), empty and heavy fields dropped. */
export function trimForModel(v: unknown, o: Trim, depth = 0, inRow = false): unknown {
  if (Array.isArray(v)) {
    const objects = v.length > 0 && v.every((x) => x && typeof x === 'object' && !Array.isArray(x));
    const rows = o.find && objects && depth <= 2 ? v.filter((r) => JSON.stringify(r).toLowerCase().includes(o.find)) : v;
    const cut = rows.slice(0, o.limit).map((x) => trimForModel(x, o, depth + 1, objects));
    if (rows.length > o.limit) cut.push(`…and ${rows.length - o.limit} more (${rows.length} in all). Narrow with find or query, or raise limit (up to 100).`);
    else if (o.find && objects && depth <= 2 && rows.length !== v.length) cut.push(`(${rows.length} of ${v.length} rows contain "${o.find}")`);
    return cut;
  }
  if (v && typeof v === 'object') {
    if (depth > 7) return '…';
    let entries = Object.entries(v as Record<string, unknown>).filter(([k, x]) => !DROP_KEY.test(k) && x !== null && x !== undefined && x !== '' && !(Array.isArray(x) && !x.length));
    if (inRow && o.pick.size && entries.some(([k]) => o.pick.has(k))) entries = entries.filter(([k]) => o.pick.has(k));
    return Object.fromEntries(entries.map(([k, x]) => [k, trimForModel(x, o, depth + 1)]));
  }
  if (typeof v === 'string') return v.startsWith('data:') ? '(a file)' : v.length > 600 ? `${v.slice(0, 600)}…` : v;
  return v;
}

/** Paths of the same feature, to put a wrong guess right. */
async function nearby(path: string): Promise<string> {
  const g = guideForPath(path);
  const routes = (await dashboardRoutes()).filter((r) => r.method === 'GET' && !isFilePath(r.path) && (g ? guideForPath(r.path) === g : r.path.startsWith(path.split('/').slice(0, 3).join('/'))));
  return routes.length ? ` Paths${g ? ` of ${g.title}` : ''}: ${routes.slice(0, 40).map((r) => r.path).join(', ')}.` : ' Open the feature\'s guide (feature_guide) for its paths.';
}

async function readDashboard(ctx: SuwiContext, i: Record<string, unknown>) {
  const raw = str(i.path, 400);
  const [rawPath, rawQuery = ''] = raw.split('?');
  const path = `/${rawPath.replace(/^\/+/, '').replace(/\/+$/, '')}`;
  if (!rawPath || /\.\.|\/\/|%|\\|\s/.test(path)) throw new Error('Give a dashboard data path such as /admin/shifts.');
  if (path.includes(':')) throw new Error(`Fill the :id in ${path} with a real id from an earlier read (the list at the path above it has them).`);
  if (!isDashboardPath(path)) throw new Error(`Only the dashboard's own data can be read here (paths under /admin).${await nearby(path)}`);
  const route = await readRouteFor(path);
  if (!route) throw new Error(`There is no dashboard data at ${path}.${await nearby(path)}`);
  if (isFilePath(route.path)) throw new Error(`${route.path} returns a file, not data that can be read here.`);
  // Secret Santa's matches are a secret: HR opens them on purpose on the Games page, never through Suwi.
  if (/\/santa\/matches$/.test(route.path)) throw new Error('Who gifts whom in Secret Santa is opened only by HR, on the Games page (Secret Santa › Show matches).');
  if (guideForPath(route.path)?.area === 'payroll' && !ctx.payroll) throw new Error('This person does not have payroll access.');
  if (!ctx.apiAuth) throw new Error('Dashboard data cannot be read in this run (it is not a signed-in dashboard session). Use your other tools.');

  const query = new URLSearchParams(rawQuery);
  if (i.query && typeof i.query === 'object' && !Array.isArray(i.query)) {
    for (const [k, v] of Object.entries(i.query as Record<string, unknown>)) if (['string', 'number', 'boolean'].includes(typeof v) && String(v) !== '') query.set(k.slice(0, 60), String(v).slice(0, 200));
  }
  const qs = query.toString();
  const res = await fetch(`${apiBase()}${path}${qs ? `?${qs}` : ''}`, { method: 'GET', headers: { authorization: ctx.apiAuth, accept: 'application/json', 'x-suwi-read': '1' }, signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('json')) {
    if (res.ok) throw new Error(`${route.path} returns a file, not data that can be read here.`);
    throw new Error(`The dashboard could not answer ${path} (status ${res.status}).`);
  }
  const text = await res.text();
  if (text.length > MAX_BODY_CHARS) throw new Error(`${path} returns too much to read at once. Narrow it with query (dates, a person, a status).`);
  let body: unknown;
  try { body = JSON.parse(text); } catch { throw new Error(`The dashboard's answer for ${path} could not be read.`); }
  const message = typeof (body as { message?: unknown })?.message === 'string' ? (body as { message: string }).message : '';
  if (res.status === 403) throw new Error(`This is not available to this person${message ? `: ${message}` : ''}. (When it says a feature is off, the feature is not switched on for this company.)`);
  if (res.status === 404) throw new Error(`Nothing found at ${path}${message ? `: ${message}` : ''}. Check the id against the list it came from.`);
  if (!res.ok) throw new Error(`The dashboard refused ${path} (status ${res.status})${message ? `: ${message}` : ''}.`);

  const { success: _s, requestId: _r, ...rest } = (body && typeof body === 'object' && !Array.isArray(body) ? body : { data: body }) as Record<string, unknown>;
  const keys = Object.keys(rest);
  const payload = keys.length === 1 && keys[0] === 'data' ? rest.data : rest;
  const pick = new Set((Array.isArray(i.pick) ? i.pick : []).filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()));
  const result = trimForModel(payload, { find: str(i.find, 80).toLowerCase(), pick, limit: num(i.limit, 20, 1, 100) });
  return { data: { from: `GET ${route.path}`, result } };
}

defineTools({
  name: 'feature_guide',
  area: 'settings',
  label: (i) => `How ${guideByKey(str(i.feature, 40))?.title ?? 'this feature'} works`,
  description: `Opens the guide to one feature of Sowaka: its rules, where it is on the dashboard and in the employee app, your tools for it, the dashboard data you can read, and how to do requests that have no tool of their own (duplicate, copy, move, "same as"). Open it when a request is about a feature whose guide you were not given, and always before saying something cannot be done. The feature's tools are yours to call from your next step. Features: ${GUIDES.map((g) => g.key).join(', ')}.`,
  input_schema: { type: 'object', properties: { feature: { type: 'string', enum: GUIDES.map((g) => g.key), description: 'The feature\'s key' } }, required: ['feature'] },
  api: { method: 'POST', path: '/suwi/ask' },
  noCache: true,
  async run(ctx, i) {
    const key = str(i.feature, 40).toLowerCase();
    const guide = await renderGuide(ctx, key);
    if (!guide) throw new Error(`No feature called "${key}". Features: ${GUIDES.map((g) => g.key).join(', ')}.`);
    // The full loop offers this feature's tools from the next round (agent.ts reads ctx.guides).
    (ctx.guides ??= new Set()).add(key);
    return { data: { guide } };
  },
}, {
  name: 'dashboard_api',
  area: 'settings',
  label: (i) => `Dashboard data: ${str(i.path, 80).split('?')[0]}`,
  description: 'Reads any of the dashboard\'s own data (GET only; it never changes anything), exactly as the dashboard would show it to this person, so their access rules apply. Use it when no other tool returns what you need: every setting of a template before copying it, a record a named tool only summarises, a list a tool does not have. The paths are in each feature\'s guide (feature_guide). path: e.g. "/admin/shifts"; a path with an :id needs a real id from an earlier read. query: the filters the page itself sends (dates as YYYY-MM-DD, month as YYYY-MM). Long lists come back cut short with a count: narrow with find (keeps rows containing that text, e.g. a name), pick (only these fields of each row) or a higher limit. Prefer a named tool when one fits.',
  input_schema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'The data path, from a feature guide, e.g. /admin/shifts or /admin/overtime-templates' },
      query: { type: 'object', description: 'Query filters, e.g. {"month":"2026-11"} or {"from":"2026-11-01","to":"2026-11-30"}' },
      find: { type: 'string', description: 'Keep only rows that contain this text (a name, a code, a status)' },
      pick: { type: 'array', items: { type: 'string' }, description: 'Keep only these fields of each row' },
      limit: { type: 'number', description: 'Rows per list, 1–100 (default 20)' },
    },
    required: ['path'],
  },
  api: { method: 'POST', path: '/suwi/ask' },
  noCache: true,
  timeoutMs: READ_TIMEOUT_MS + 500,
  run: readDashboard,
});
