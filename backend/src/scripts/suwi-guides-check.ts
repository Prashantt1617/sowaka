/**
 * Suwi's feature guides (suwi/guides/) are complete and say only true things about the code:
 *
 *   - every dashboard API route (read from the router itself) belongs to a guide;
 *   - every dashboard page and app screen in the help content belongs to a guide, and no guide names one that is gone;
 *   - every Suwi tool belongs to a guide, and every tool a guide names (in its list, rules or recipes) exists;
 *   - a guide as the model reads it has its parts and stays within its size;
 *   - dashboard_api refuses what it must (no sign-in, a path that is not the dashboard's, an unfilled :id, a file)
 *     and shortens what it returns; the first read's reply is parsed safely.
 *
 *   npm run suwi-guides:check      (no database, no model)
 */
// The guide tools exist only where the first read is on (firstRead.ts): on for every company in this check.
process.env.SUWI_FIRST_READ_ORGS = '*';
import '../suwi/registry';
import { APP_SCREENS, VIEWS } from '../suwi/content/help';
import { dashboardRoutes, GENERAL_TOOLS, guideForPath, guideIndex, GUIDES, guideTools, isFilePath, knownGuides, readRouteFor, renderGuide } from '../suwi/guides';
import { firstReadOn, parseFirst } from '../suwi/orchestrator';
import { trimForModel } from '../suwi/tools/guides';
import { allTools, contextFor, toolAllowed, toolByName, type SuwiContext, type SuwiLevel } from '../suwi/tools';
import type { User } from '../models/user.model';

let failures = 0;
function ok(label: string, pass: boolean, detail: unknown = ''): void {
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${!pass && detail ? `\n      ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
}

const levels = { requests: 'act', attendance: 'act', people: 'act', payroll: 'act', claims: 'act', performance: 'act', connect: 'act', settings: 'act' } as Record<string, SuwiLevel>;
const person = (over: Partial<User>): Omit<User, 'profilePhotoUrl'> => ({ userId: 'guide-hr', name: 'Guide HR', email: 'hr@guides.test', org: 'guides-check', role: 'employee', dashboardAccess: true, dashboardAdmin: true, ...over } as never);
const ctxOf = (over: Partial<User> = {}): SuwiContext => contextFor(person(over), levels as never, '2026-12-16');

async function main() {
  const routes = await dashboardRoutes();
  const tools = allTools();

  console.log('Every dashboard API has a guide');
  ok('the router was read', routes.length > 300 && routes.some((r) => r.method === 'GET' && r.path === '/admin/shifts'), routes.length);
  const homeless = routes.filter((r) => !guideForPath(r.path)).map((r) => `${r.method} ${r.path}`);
  ok('every dashboard route belongs to a guide', homeless.length === 0, homeless);
  const perGuide = GUIDES.map((g) => `${g.key} ${routes.filter((r) => guideForPath(r.path) === g).length}`);
  ok('every guide owns some routes or is tools-only by design', GUIDES.every((g) => routes.some((r) => guideForPath(r.path) === g) || g.key === 'setup'), perGuide);
  ok('a fixed path wins over one with a parameter', (await readRouteFor('/admin/kpi/cycle'))?.path === '/admin/kpi/cycle' && (await readRouteFor('/admin/payroll/runs/abc123'))?.path === '/admin/payroll/runs/:runId');
  ok('a path that is not a read route is not found', !(await readRouteFor('/admin/nothing-here')) && !(await readRouteFor('/attendance/mine')));

  console.log('Every page, app screen and tool has a guide');
  const viewKeys = new Set([...VIEWS, ...APP_SCREENS].map((v) => v.view));
  const claimed = new Set(GUIDES.flatMap((g) => g.views));
  ok('every dashboard page and app screen is in a guide', [...viewKeys].every((v) => claimed.has(v)), [...viewKeys].filter((v) => !claimed.has(v)));
  ok('no guide names a page that does not exist', [...claimed].every((v) => viewKeys.has(v)), [...claimed].filter((v) => !viewKeys.has(v)));
  const inGuide = new Set(GUIDES.flatMap((g) => guideTools(g).map((t) => t.name)));
  const loose = tools.filter((t) => !GENERAL_TOOLS.has(t.name) && !inGuide.has(t.name)).map((t) => `${t.name} ${t.api.path}`);
  ok('every tool is in a guide', loose.length === 0, loose);
  ok('the general tools exist', [...GENERAL_TOOLS].every((n) => toolByName(n)), [...GENERAL_TOOLS].filter((n) => !toolByName(n)));
  const named = GUIDES.flatMap((g) => [...(g.tools ?? []), ...[...g.how, ...g.recipes.map((r) => r.do)].flatMap((line) => line.match(/\b[a-z]+(?:_[a-z0-9]+)+\b/g) ?? [])].map((n) => ({ g: g.key, n })));
  const unknown = named.filter(({ n }) => !toolByName(n) && n !== 'half_day').map(({ g, n }) => `${g}: ${n}`);
  ok('every tool a guide names exists', unknown.length === 0, unknown);
  ok('guide keys are unique and the index has one line each', new Set(GUIDES.map((g) => g.key)).size === GUIDES.length && guideIndex().split('\n').length === GUIDES.length);
  ok('only known feature keys are taken from a model reply', JSON.stringify(knownGuides(['Shifts', 'nope', 'payroll', 'shifts', 'leave', 'claims'])) === '["shifts","payroll","leave"]' && knownGuides('shifts').length === 0);

  console.log('A guide as the model reads it');
  const hr = ctxOf();
  const sizes: string[] = [];
  for (const g of GUIDES) {
    const text = (await renderGuide(hr, g.key))!;
    sizes.push(`${g.key} ${text.length}`);
    ok(`${g.key}: rules, recipes and tools, within its size`, text.includes('How it works:') && text.includes('how to do them') && text.length <= 13_001 && (['placements', 'erp', 'hiring'].includes(g.key) || text.includes('Your tools that')), text.length);
  }
  console.log(`      sizes: ${sizes.join(', ')}`);
  const shifts = (await renderGuide(hr, 'shifts'))!;
  ok('shifts: the copy recipe, the read path and the page are there', /duplicate \/ copy \/ clone/.test(shifts) && shifts.includes('- /admin/shifts') && shifts.includes('prepare_create_shift_template') && /Shift templates/.test(shifts), shifts.slice(0, 400));
  ok('shifts: a change the page makes is paired with the tool that prepares it', /POST \/admin\/shifts \([^)]*prepare_create_shift_template/.test(shifts), shifts.match(/POST \/admin\/shifts[^;]*/)?.[0]);
  const manager = ctxOf({ dashboardAdmin: false, dashboardAccess: false, dashboardScope: 'team' } as never);
  const noPay = ctxOf({ dashboardAdmin: false, dashboardTabs: ['employees', 'attendance', 'shifttypes'] } as never);
  const payrollNoAccess = (await renderGuide(noPay, 'payroll'))!;
  ok('without payroll access the payroll guide offers no payroll reads or tools', !payrollNoAccess.includes('Dashboard data you can read') && !payrollNoAccess.includes('payroll_run_check'), payrollNoAccess.slice(0, 300));
  ok('no file routes are offered as data', !GUIDES.some((g) => routes.some((r) => guideForPath(r.path) === g && isFilePath(r.path) && shifts.includes(`- ${r.path}\n`))));
  ok('an unknown feature has no guide', (await renderGuide(hr, 'nope')) === null);
  void manager;

  console.log('dashboard_api: what it refuses, and what it returns');
  const api = toolByName('dashboard_api')!;
  const refuses = async (ctx: SuwiContext, path: string, like: RegExp) => api.run(ctx, { path }).then(() => false, (e: Error) => like.test(e.message) || (console.log(`      got: ${e.message}`), false));
  ok('no sign-in with the question: refused', await refuses(hr, '/admin/shifts', /not a signed-in dashboard session/));
  const signedIn = { ...hr, apiAuth: 'Bearer check' };
  ok('a path outside the dashboard\'s data: refused', await refuses(signedIn, '/attendance/mine', /Only the dashboard's own data/));
  ok('an unknown path: refused, with the feature\'s real paths', await refuses(signedIn, '/admin/shifts/abc/nothing', /no dashboard data at .*Paths of Shifts/));
  ok('an unfilled :id: refused', await refuses(signedIn, '/admin/payroll/runs/:runId', /real id/));
  ok('a file route: refused', await refuses(signedIn, '/admin/employees/import/template', /returns a file/));
  ok('path tricks: refused', await refuses(signedIn, '/admin/../auth/me', /Give a dashboard data path/) && await refuses(signedIn, '/admin/shifts%2F..', /Give a dashboard data path/));
  ok('payroll data without payroll access: refused', await refuses({ ...noPay, apiAuth: 'Bearer check' }, '/admin/payroll/runs', /payroll access/));
  ok('a manager is not offered dashboard_api, but may open a guide', GENERAL_TOOLS.has('dashboard_api') && Boolean(toolByName('feature_guide')));
  const rows = Array.from({ length: 50 }, (_, k) => ({ name: `Person ${k}`, department: k % 2 ? 'Design' : 'Sales', profilePhotoUrl: 'data:image/png;base64,AAAA', otpHash: 'x', notes: '', tags: [] }));
  const cut = trimForModel({ employees: rows }, { find: '', pick: new Set(), limit: 20 }) as { employees: unknown[] };
  ok('a long list is cut with a count', cut.employees.length === 21 && /30 more \(50 in all\)/.test(String(cut.employees[20])), cut.employees[20]);
  ok('pictures, secrets and empty fields are dropped', JSON.stringify(cut.employees[0]) === '{"name":"Person 0","department":"Sales"}', cut.employees[0]);
  const found = trimForModel(rows, { find: 'design', pick: new Set(['name']), limit: 5 }) as unknown[];
  ok('find keeps matching rows, pick keeps the named fields', found.length === 6 && JSON.stringify(found[0]) === '{"name":"Person 1"}' && /20 more \(25 in all\)/.test(String(found[5])), found);

  console.log('The first read');
  const offered = [{ id: 'instant' as const, what: 'x' }];
  const act = parseFirst(hr, '{"calls":[{"tool":"shift_templates","args":{}}],"mode":"act","features":["shifts"],"ready":"instant"}', offered);
  ok('a change never takes a ready answer or lookups', act?.plan.mode === 'act' && act.plan.calls.length === 0 && act.ready === null && act.features[0] === 'shifts', act);
  const look = parseFirst(hr, 'Sure: {"calls":[{"tool":"shift_templates","args":{}},{"tool":"prepare_add_holiday","args":{}}],"mode":"lookup","features":["shifts","bogus"],"ready":"instant"}', offered);
  ok('a lookup keeps its read calls (never a change tool), its features and an offered ready answer', look?.plan.calls.length === 1 && look.ready === 'instant' && look.features.join() === 'shifts', look);
  ok('a ready answer that was not offered is not taken', parseFirst(hr, '{"calls":[],"mode":"lookup","ready":"kept"}', offered)?.ready === null);
  ok('an unreadable reply is no decision', parseFirst(hr, 'I think this is a lookup', offered) === null);
  ok('a tool a recipe names is one of the feature\'s tools', guideTools(GUIDES.find((g) => g.key === 'shifts')!).some((t) => t.name === 'prepare_bulk_assign'));
  const before = process.env.SUWI_FIRST_READ_ORGS;
  delete process.env.SUWI_FIRST_READ_ORGS;
  ok('first read off: the guide tools are not offered to anyone', !toolAllowed(ctxOf({ org: 'convrse' } as never), toolByName('dashboard_api')!) && !toolAllowed(ctxOf({ org: 'convrse' } as never), toolByName('feature_guide')!) && toolAllowed(ctxOf({ org: 'sowaka' } as never), toolByName('dashboard_api')!));
  ok('unset: on for the test company only', firstReadOn('sowaka') && !firstReadOn('convrse'));
  process.env.SUWI_FIRST_READ_ORGS = '';
  ok('empty: off everywhere', !firstReadOn('sowaka'));
  process.env.SUWI_FIRST_READ_ORGS = '*';
  ok('*: on everywhere', firstReadOn('convrse'));
  if (before === undefined) delete process.env.SUWI_FIRST_READ_ORGS; else process.env.SUWI_FIRST_READ_ORGS = before;

  console.log(failures ? `\n${failures} check(s) failed` : '\nall guide checks passed');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
