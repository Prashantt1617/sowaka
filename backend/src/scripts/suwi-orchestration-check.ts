/**
 * Suwi orchestration check, on a scratch database only, with a stand-in model.
 *
 *   npm run suwi-orch:check      (MONGODB_URI = a local mongod; REDIS_URL = a local Redis for the prepared checks)
 *
 * The stand-in answers like the live models take: the main model STUB_MAIN_MS per step (2.5 s), the small
 * one STUB_SMALL_MS (0.6 s). It plays the router (a JSON plan per question), the writer, and the full loop
 * (the old way: the main model asking for tools round after round, as prod's audit shows).
 *
 * Checks: at most two model steps for anything that isn't a change; the router's plan is checked against
 * what the person may use; drafts and analysis are written by the main model, lookups by the small one;
 * a "NEED:" from the writer tops the data up once and is never shown; a slow lookup becomes "not loaded in
 * time"; a change goes to the full loop; timings are recorded with each step's model; answers prepared
 * ahead are served with no model call, per person and per data version. Then before/after for 15 questions.
 */
process.env.SUWI_PROVIDER = 'claude';
// The first read (model reads every message first) is off for the checks written before it; its own section turns it on.
process.env.SUWI_FIRST_READ_ORGS = '';
process.env.ANTHROPIC_API_KEY = 'stub-key';
const REDIS = Boolean(process.env.REDIS_URL);
const STUB_MAIN_MS = Number(process.env.STUB_MAIN_MS ?? 2500);
const STUB_SMALL_MS = Number(process.env.STUB_SMALL_MS ?? 600);

type Call = { name: string; input: Record<string, unknown> };
type Step = { tools: Call[] } | { text: string };
interface Q { q: string; area: string; plan: { calls: { tool: string; args: Record<string, unknown> }[]; mode: string; features?: string[]; ready?: string | null; task?: string }; legacy: Step[] }

/** What the stand-in does per question: the router's plan, and the old loop's rounds. */
const QUESTIONS: Q[] = [];
let writerScript: string[] = [];
let routerOverride: string | null = null;
const calls: { kind: 'router' | 'writer' | 'loop'; model: string; tools: boolean; names?: string[]; asked?: string; system?: string; results?: string }[] = [];

const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  if (!String(url).includes('api.anthropic.com')) return realFetch(url as string, init);
  const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string; system?: { text: string }[] | string; tools?: unknown[]; messages: { role: string; content: unknown }[] };
  const system = Array.isArray(body.system) ? body.system.map((s) => s.text).join('') : String(body.system ?? '');
  const model = String(body.model ?? '');
  const small = /haiku|lite/.test(model);
  await new Promise((r) => setTimeout(r, small ? STUB_SMALL_MS : STUB_MAIN_MS));
  const lastUser = [...body.messages].reverse().find((m) => m.role === 'user');
  const firstUser = body.messages.find((m) => m.role === 'user');
  const asText = (c: unknown) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b as { text?: string }).text ?? '').join('') : '');
  let content: unknown[]; let stop = 'end_turn';
  if (system.startsWith('You choose the data lookups')) {
    const asked = asText(lastUser?.content);
    calls.push({ kind: 'router', model, tools: Boolean(body.tools?.length), asked, system });
    const q = QUESTIONS.find((x) => asked.includes(`Question: ${x.q}`));
    const also = /Also needed: (.+)/.exec(asked)?.[1];
    const plan = routerOverride ?? JSON.stringify(also ? { calls: [{ tool: 'headcount', args: { by: 'department' } }], mode: 'lookup' } : q?.plan ?? { calls: [], mode: 'lookup' });
    content = [{ type: 'text', text: plan }];
  } else if (system.startsWith('You are Suwi, the HR assistant in Sowaka\'s HR dashboard. Answer from the data')) {
    calls.push({ kind: 'writer', model, tools: Boolean(body.tools?.length), system, asked: asText(lastUser?.content) });
    content = [{ type: 'text', text: writerScript.shift() ?? 'Here is the answer.' }];
  } else {
    const asked = asText(firstUser?.content);
    const results = Array.isArray(lastUser?.content) ? (lastUser!.content as { type?: string; content?: unknown }[]).filter((b) => b.type === 'tool_result').map((b) => String(b.content)).join('\n') : '';
    calls.push({ kind: 'loop', model, tools: Boolean(body.tools?.length), names: ((body.tools ?? []) as { name: string }[]).map((t) => t.name), asked, system, results });
    const q = QUESTIONS.find((x) => asked.startsWith(x.q));
    const round = body.messages.filter((m) => m.role === 'assistant').length;
    const steps = q?.legacy ?? [{ text: 'done' }];
    const step = steps[Math.min(round, steps.length - 1)];
    content = 'tools' in step ? step.tools.map((t, i) => ({ type: 'tool_use', id: `${t.name}-${round}-${i}`, name: t.name, input: t.input })) : [{ type: 'text', text: step.text }];
    stop = 'tools' in step ? 'tool_use' : 'end_turn';
  }
  return new Response(JSON.stringify({ content, stop_reason: stop, usage: { input_tokens: 1000, output_tokens: 100 }, model }), { status: 200, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

let failures = 0;
function ok(label: string, pass: boolean, detail = ''): void {
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${!pass && detail ? `\n      ${detail}` : ''}`);
}
const IST = 330 * 60_000;
const istToday = () => new Date(Date.now() + IST).toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function main() {
  const db = await import('../config/db');
  const seed = await import('./engagement-speed-check');
  const { askSuwi } = await import('../suwi/agent');
  const { SUWI_SMALL_MODEL } = await import('../suwi/digest');
  const { SUWI_MODEL } = await import('../suwi/llm');
  const { prepareFrequent } = await import('../suwi/prepared');
  const kept = await import('../suwi/kept');
  const readCache = await import('../services/lifecycle/readCache');

  await seed.seedSpeedOrg(50, 30);
  const raw = db.getDb();
  if (!/scratch/.test(raw.databaseName)) throw new Error(`refusing to run against ${raw.databaseName}`);
  const ORG = seed.ORG;
  const today = istToday();
  await raw.collection('suwi_settings').updateOne({ org: ORG }, { $set: { org: ORG, enabled: true, monthlyBudgetUsd: 1000, levels: { requests: 'act', attendance: 'suggest', people: 'suggest', payroll: 'suggest', claims: 'suggest', performance: 'suggest', connect: 'suggest', settings: 'suggest' } } }, { upsert: true });
  await db.users().updateOne({ userId: seed.HR }, { $set: { dashboardAccess: true, dashboardAdmin: true } });
  await db.users().insertOne({ userId: 'orch-hr2', name: 'Second HR', email: 'hr2@orch.test', org: ORG, lifecycleStatus: 'active', role: 'employee', dashboardAccess: true, dashboardAdmin: true, joiningDate: new Date('2025-01-01') } as never);
  readCache.enableLifecycleReadCache(true);
  if (REDIS) {
    const { redisClient } = await import('../config/redis');
    const r = redisClient()!;
    if (r.status !== 'ready') await new Promise((res) => r.once('ready', res));
    await r.flushdb();
  }
  const hr = (await db.users().findOne({ userId: seed.HR }))!;
  const hr2 = (await db.users().findOne({ userId: 'orch-hr2' }))!;
  const audit = () => raw.collection('suwi_audit');
  const lastAudit = async () => (await audit().find({ kind: 'question' }).sort({ at: -1 }).limit(1).toArray())[0] as Record<string, unknown> & { timing?: { path?: string; rounds?: { step?: string; model?: string }[]; writer?: string } };

  const P = (tool: string, args: Record<string, unknown> = {}) => ({ tool, args });
  const T = (name: string, input: Record<string, unknown> = {}): Call => ({ name, input });
  const mon = addDays(today, 7 - ((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  QUESTIONS.push(
    { q: 'Who has no manager?', area: 'people', plan: { calls: [P('search_people', { limit: 200 })], mode: 'lookup' }, legacy: [{ tools: [T('search_people', { limit: 200 })] }, { text: 'x' }] },
    { q: 'Who reports to whom in Engineering?', area: 'people', plan: { calls: [P('headcount', { by: 'manager' }), P('search_people', { limit: 200 })], mode: 'lookup' }, legacy: [{ tools: [T('search_people')] }, { tools: [T('headcount', { by: 'manager' })] }, { tools: [T('search_people', { limit: 200 })] }, { text: 'x' }] },
    { q: 'How many people are in each department?', area: 'people', plan: { calls: [P('headcount', { by: 'department' })], mode: 'lookup' }, legacy: [{ tools: [T('headcount', { by: 'department' })] }, { text: 'x' }] },
    { q: 'Show me the profile of Speed Person 3', area: 'people', plan: { calls: [P('person_details', { person: 'Speed Person 3' })], mode: 'lookup' }, legacy: [{ tools: [T('search_people')] }, { tools: [T('person_details', { person: 'Speed Person 3' })] }, { text: 'x' }] },
    { q: 'Who is on leave next week?', area: 'attendance', plan: { calls: [P('attendance_summary', { from: mon, to: addDays(mon, 4) })], mode: 'lookup' }, legacy: [{ tools: [T('attendance_summary', { from: mon, to: addDays(mon, 4) })] }, { tools: [T('pending_requests')] }, { text: 'x' }] },
    { q: 'Which teams had the most late arrivals in the last two weeks?', area: 'attendance', plan: { calls: [P('attendance_summary', { from: addDays(today, -14), to: today })], mode: 'lookup' }, legacy: [{ tools: [T('attendance_summary', { from: addDays(today, -14), to: today })] }, { tools: [T('headcount', { by: 'department' })] }, { text: 'x' }] },
    { q: 'Which leave requests have been waiting more than 3 days?', area: 'leave', plan: { calls: [P('pending_requests', { type: 'leave', minDaysWaiting: 3 })], mode: 'lookup' }, legacy: [{ tools: [T('pending_requests', { type: 'leave', minDaysWaiting: 3 })] }, { text: 'x' }] },
    { q: 'Which claims need a closer look?', area: 'claims', plan: { calls: [P('claims_to_check', { bills: 'none' })], mode: 'lookup' }, legacy: [{ tools: [T('claims_to_check', { bills: 'none' })] }, { text: 'x' }] },
    { q: 'Which managers still have reviews pending?', area: 'reviews', plan: { calls: [P('review_progress', { onlyPending: true })], mode: 'lookup' }, legacy: [{ tools: [T('review_progress', { onlyPending: true })] }, { text: 'x' }] },
    { q: 'Who is missing basic details?', area: 'people', plan: { calls: [P('missing_details')], mode: 'lookup' }, legacy: [{ tools: [T('missing_details')] }, { text: 'x' }] },
    { q: 'How active were teams on Connect this month?', area: 'engagement', plan: { calls: [P('engagement_summary', { by: 'team' })], mode: 'lookup' }, legacy: [{ tools: [T('engagement_summary', { by: 'team' })] }, { text: 'x' }] },
    { q: 'How do I add a holiday?', area: 'help', plan: { calls: [P('dashboard_help', { question: 'add a holiday' })], mode: 'lookup' }, legacy: [{ tools: [T('dashboard_help', { question: 'add a holiday' })] }, { text: 'x' }] },
    { q: 'Draft a welcome post for this month\'s new joiners', area: 'drafting', plan: { calls: [P('search_people', { limit: 50 })], mode: 'draft' }, legacy: [{ tools: [T('search_people', { limit: 50 })] }, { text: 'x' }] },
    { q: 'Write a reminder to managers about pending reviews', area: 'drafting', plan: { calls: [P('review_progress', { onlyPending: true })], mode: 'draft' }, legacy: [{ tools: [T('review_progress', { onlyPending: true })] }, { text: 'x' }] },
    { q: 'Why are more people late this month than last month?', area: 'analysis', plan: { calls: [P('attendance_summary', { from: `${today.slice(0, 7)}-01`, to: today })], mode: 'analysis' }, legacy: [{ tools: [T('attendance_summary', {})] }, { tools: [T('attendance_summary', { from: addDays(today, -60), to: addDays(today, -30) })] }, { text: 'x' }] },
  );
  const ask = (u: typeof hr, q: string, page = 'overview', partials?: string[]) => askSuwi(u, { question: q, page }, undefined, partials ? (t) => partials.push(t) : undefined);
  const flush = async () => { if (REDIS) { const { redisClient } = await import('../config/redis'); await redisClient()!.flushdb(); } };

  // —— Behaviour ——
  calls.length = 0;
  const a1 = await ask(hr, 'Who has no manager?');
  const r1 = await lastAudit();
  ok('a lookup takes two model steps: the small router, then the small writer, no tools offered to either', a1.path === 'router' && calls.length === 2 && calls[0].kind === 'router' && calls[1].kind === 'writer' && calls.every((c) => c.model === SUWI_SMALL_MODEL && !c.tools), JSON.stringify(calls));
  ok('its timing is recorded: path router, each step with its model, the lookup with its time', r1.timing?.path === 'router' && r1.timing.rounds?.map((x) => `${x.step}:${x.model}`).join() === `router:${SUWI_SMALL_MODEL},writer:${SUWI_SMALL_MODEL}` && Array.isArray(r1.tools) && (r1.tools as { name: string; ms: number }[]).some((t) => t.name === 'search_people' && typeof t.ms === 'number'), JSON.stringify(r1.timing));

  await flush(); calls.length = 0;
  const a2 = await ask(hr, 'Draft a welcome post for this month\'s new joiners');
  ok('a draft is written by the main model (router still small): two steps', a2.path === 'router' && calls.length === 2 && calls[0].model === SUWI_SMALL_MODEL && calls[1].kind === 'writer' && calls[1].model === SUWI_MODEL, JSON.stringify(calls));
  await flush(); calls.length = 0;
  await ask(hr, 'Why are more people late this month than last month?');
  ok('an analysis question is written by the main model', calls.length === 2 && calls[1].model === SUWI_MODEL, JSON.stringify(calls));

  await flush(); calls.length = 0; writerScript = ['NEED: headcount by department', 'Done with everything.'];
  const partials: string[] = [];
  const a3 = await ask(hr, 'How many people are in each department?', 'overview', partials);
  ok('a writer that says NEED gets one top-up (router again, then the writer): four steps, the final answer, NEED never shown', a3.text === 'Done with everything.' && calls.map((c) => c.kind).join() === 'router,writer,router,writer' && !partials.some((p) => /NEED/.test(p)), `${JSON.stringify(calls.map((c) => c.kind))} ${a3.text} ${JSON.stringify(partials)}`);
  writerScript = [];

  await flush(); calls.length = 0; process.env.SUWI_TOOL_TIMEOUT_MS = '1';
  const a4 = await ask(hr, 'Which teams had the most late arrivals in the last two weeks?');
  const r4 = await lastAudit();
  ok('a lookup slower than its time limit is reported as not loaded in time, and the answer still comes', a4.path === 'router' && (r4.tools as { timedOut?: boolean }[]).some((t) => t.timedOut), JSON.stringify(r4.tools));
  delete process.env.SUWI_TOOL_TIMEOUT_MS;

  await flush(); calls.length = 0; routerOverride = JSON.stringify({ calls: [{ tool: 'no_such_tool', args: {} }, { tool: 'prepare_change_manager', args: {} }, { tool: 'headcount', args: { by: 'department' } }], mode: 'lookup' });
  await ask(hr, 'How many people are in each department?');
  const r5 = await lastAudit();
  ok('the router\'s plan is checked: unknown tools and prepare_ (change) tools are dropped, the rest run', JSON.stringify((r5.tools as { name: string }[]).map((t) => t.name)) === '["headcount"]', JSON.stringify(r5.tools));
  await flush(); calls.length = 0; routerOverride = 'not json at all';
  const a6 = await ask(hr, 'How many people are in each department?');
  ok('an unreadable router reply falls back to the full loop', a6.path === 'model' && calls.some((c) => c.kind === 'loop'), `${a6.path} ${JSON.stringify(calls.map((c) => c.kind))}`);
  routerOverride = null;

  await flush(); calls.length = 0;
  QUESTIONS.push({ q: 'Approve all pending leave requests', area: 'act', plan: { calls: [], mode: 'act' }, legacy: [{ tools: [T('pending_requests', { type: 'leave' })] }, { text: 'Ready for you to confirm.' }] });
  const a7 = await ask(hr, 'Approve all pending leave requests');
  ok('a change goes to the full loop (which can prepare confirm cards), not the router', a7.path === 'model' && !calls.some((c) => c.kind === 'router'), `${a7.path} ${JSON.stringify(calls.map((c) => c.kind))}`);

  // 15 Dec 2026 (Maxima): "can you dupliacte the general shift template" (a typo no verb list catches) went to the
  // router, whose writer said "I can't". For someone Suwi may prepare changes for, the full loop answers instead.
  await flush(); calls.length = 0; writerScript = ["I can’t duplicate it here. Go to Setup › Attendance › Shift templates."];
  QUESTIONS.push({ q: 'can you dupliacte the general shift template', area: 'act', plan: { calls: [], mode: 'lookup' }, legacy: [{ text: 'What should the copy of General be called?' }] });
  const a8 = await ask(hr, 'can you dupliacte the general shift template');
  ok('a router answer that says "I can\'t" is not given: the full loop answers', a8.path === 'model' && a8.text === 'What should the copy of General be called?' && calls.map((c) => c.kind).join() === 'router,writer,loop', `${a8.path} ${a8.text} ${JSON.stringify(calls.map((c) => c.kind))}`);
  ok('…and it is recorded once, as the full loop\'s answer', (await lastAudit()).answer === 'What should the copy of General be called?');
  writerScript = [];


  // —— The first read (SUWI_FIRST_READ_ORGS): the model reads every message before anything answers it ——
  console.log('\nThe first read');
  const LATE = 'Who is late today?';
  await flush(); calls.length = 0;
  const f0 = await ask(hr, LATE);
  ok('first read off: the instant answer is given with no model at all', f0.path === 'instant' && calls.length === 0, `${f0.path} ${calls.length}`);

  process.env.SUWI_FIRST_READ_ORGS = ORG;
  await flush(); calls.length = 0;
  QUESTIONS.push({ q: LATE, area: 'act', plan: { calls: [], mode: 'lookup', features: ['attendance'], ready: 'instant' }, legacy: [{ text: 'x' }] });
  const f1 = await ask(hr, LATE);
  const fr1 = await lastAudit() as Record<string, unknown> & { read?: { ready?: string; features?: string[] }; timing?: { path?: string; rounds?: { step?: string }[] } };
  ok('first read on: the model reads the message, is offered the instant answer, and takes it (one small call)', f1.path === 'instant' && f1.text === f0.text && calls.length === 1 && calls[0].kind === 'router' && /Ready answers:\n- instant: /.test(calls[0].asked ?? ''), `${f1.path} ${JSON.stringify(calls.map((c) => c.kind))} ${calls[0]?.asked?.slice(-300)}`);
  ok('…and the row records the decision and the read\'s own step', fr1.read?.ready === 'instant' && fr1.read.features?.[0] === 'attendance' && fr1.timing?.rounds?.[0]?.step === 'router', JSON.stringify([fr1.read, fr1.timing]));
  ok('the first read is shown the features, every lookup and what a change is', /Features:\n- exits: /.test(calls[0].system ?? '') && /mode "act": they want something changed/.test(calls[0].system ?? '') && /\nattendance_summary\(/.test(calls[0].system ?? ''));

  // The same words, but the model says the ready answer does not fit (a follow-up that means more): its own plan runs.
  await flush(); calls.length = 0;
  QUESTIONS[QUESTIONS.length - 1].plan = { calls: [P('attendance_summary', { from: today, to: today })], mode: 'lookup', features: ['attendance'], ready: null };
  const f2 = await ask(hr, LATE);
  ok('a ready answer the model does not pick is not given: its plan runs (one read, one writer)', f2.path === 'router' && calls.map((c) => c.kind).join() === 'router,writer', `${f2.path} ${JSON.stringify(calls.map((c) => c.kind))}`);

  // A change in words no list knows: the model says act and names the feature; the loop gets that feature's guide and tools.
  // (Attendance is "Act after you confirm" for this part: change tools are only offered where the company lets Suwi act.)
  await raw.collection('suwi_settings').updateOne({ org: ORG }, { $set: { 'levels.attendance': 'act' } });
  await flush(); calls.length = 0;
  const COPY = 'pls make one more like the general shift, call it Evening';
  QUESTIONS.push({ q: COPY, area: 'act', plan: { calls: [], mode: 'act', features: ['shifts'] }, legacy: [{ tools: [T('shift_templates', {})] }, { text: 'The copy is ready for you to confirm.' }] });
  const f3 = await ask(hr, COPY);
  const loop3 = calls.filter((c) => c.kind === 'loop');
  const fr3 = await lastAudit() as Record<string, unknown> & { read?: { mode?: string }; guides?: string[]; timing?: { rounds?: { step?: string }[] } };
  ok('a change said in words no list knows goes to the full loop on the model\'s say', f3.path === 'model' && calls[0].kind === 'router' && loop3.length === 2 && fr3.read?.mode === 'act', `${f3.path} ${JSON.stringify(calls.map((c) => c.kind))}`);
  ok('the loop is given the feature\'s guide with the request', /\[Guides for this request\]\n# Shifts and shift templates/.test(loop3[0]?.asked ?? '') && /duplicate \/ copy \/ clone a shift template/.test(loop3[0]?.asked ?? ''), loop3[0]?.asked?.slice(0, 300));
  const names3 = loop3[0]?.names ?? [];
  ok('…and that feature\'s tools plus the general ones, not the whole list', names3.includes('prepare_create_shift_template') && names3.includes('shift_templates') && names3.includes('feature_guide') && names3.includes('dashboard_api') && names3.includes('search_people') && !names3.includes('payroll_run_check') && names3.length < 40, `${names3.length} ${names3.join(',')}`);
  ok('its instructions say how Sowaka is laid out and to work a request out', /one guide per feature/.test(loop3[0]?.system ?? '') && /"Duplicate X" is read X, then create/.test(loop3[0]?.system ?? ''));
  ok('the row records the guides that were open and the read\'s step first', fr3.guides?.join() === 'shifts' && fr3.timing?.rounds?.map((r) => r.step).join() === 'router,model,model', JSON.stringify([fr3.guides, fr3.timing?.rounds]));

  // A change asked for in the same step as a lookup waits for the lookup's result: it is prepared one step later.
  await flush(); calls.length = 0;
  const BOTH = 'copy General as Late Shift after checking what is on it';
  QUESTIONS.push({ q: BOTH, area: 'act', plan: { calls: [], mode: 'act', features: ['shifts'] }, legacy: [{ tools: [T('shift_templates', {}), T('prepare_create_shift_template', { name: 'Late Shift', copyFrom: 'General' })] }, { tools: [T('prepare_create_shift_template', { name: 'Late Shift', copyFrom: 'General' })] }, { text: 'Late Shift is ready for you to confirm.' }] });
  const f4 = await ask(hr, BOTH);
  const loopB = calls.filter((c) => c.kind === 'loop');
  ok('a change asked for in the same step as a lookup is held until the lookup is read, then prepared once', /Not prepared yet/.test(loopB[1]?.results ?? '') && f4.proposals.length === 1 && /Late Shift/.test(f4.proposals[0]?.title ?? ''), `${loopB[1]?.results?.slice(0, 200)} cards ${f4.proposals.length} ${f4.proposals[0]?.title}`);
  ok('the first read is not offered the guide tools as lookups', !/\nfeature_guide\(|\ndashboard_api\(/.test(calls[0].system ?? ''));

  // A one-shot lookup that fails outright is not written up as an answer: the loop takes the question.
  await flush(); calls.length = 0;
  const WRONG = 'show every setting of the Nightt shift';
  QUESTIONS.push({ q: WRONG, area: 'act', plan: { calls: [P('explain_shift_template', { template: 'Nightt shift' })], mode: 'lookup', features: ['shifts'] }, legacy: [{ tools: [T('shift_templates', {})] }, { text: 'Here are the settings of General.' }] });
  const f4b = await ask(hr, WRONG);
  ok('a lookup that failed outright hands the question to the full loop (no writer, no "there is no such thing")', f4b.path === 'model' && f4b.text === 'Here are the settings of General.' && calls.map((c) => c.kind).join() === 'router,loop,loop', `${f4b.path} ${f4b.text} ${JSON.stringify(calls.map((c) => c.kind))}`);

  // —— The open task: Suwi stops to ask, and carries on from the same place when HR answers ——
  const openTask = await import('../suwi/openTask');
  openTask.__clearTasksForCheck();
  const GRACE = 'Change the grace period to 15 minutes';
  const said1 = { role: 'assistant' as const, text: 'Which shift template?' };
  const turn = (q: string, history: { role: 'user' | 'assistant'; text: string }[], choice?: { askId: string; id: string }) => askSuwi(hr, { question: q, page: 'overview', history, ...(choice ? { choice } : {}) });
  await flush(); calls.length = 0;
  QUESTIONS.push({ q: GRACE, area: 'act', plan: { calls: [], mode: 'act', features: ['shifts'] }, legacy: [
    { tools: [T('shift_templates', {}), T('ask_user', { question: 'Which shift template?', choices: [{ id: 't-general', label: 'General' }, { id: 't-auto', label: 'Auto' }] })] },
    { tools: [T('prepare_edit_shift_template', { template: 'General', lateGraceMinutes: 15 })] },
    { text: 'General is ready at 15 minutes.' },
  ] });
  const o1 = await ask(hr, GRACE);
  const or1 = await lastAudit() as Record<string, unknown> & { turn?: { kind?: string; resumed?: boolean } };
  ok('a missing value: Suwi stops with one question and its choices, and prepares nothing', o1.kind === 'question' && o1.text === 'Which shift template?' && o1.ask?.choices.map((c) => c.label).join() === 'General,Auto' && o1.followUps?.join() === 'General,Auto' && o1.proposals.length === 0 && !o1.tables?.length && calls.filter((c) => c.kind === 'loop').length === 1 && or1.turn?.kind === 'question', `${o1.kind} ${o1.text} ${JSON.stringify(o1.ask)} loops ${calls.filter((c) => c.kind === 'loop').length}`);

  // HR taps a choice: the first read sees the open task and says "reply"; the loop carries on from where it stopped.
  calls.length = 0;
  QUESTIONS.push({ q: 'General', area: 'act', plan: { calls: [], mode: 'lookup', features: ['shifts'], task: 'reply' }, legacy: [{ text: 'x' }] });
  const o2 = await turn('General', [{ role: 'user', text: GRACE }, said1], { askId: o1.ask!.id, id: 't-general' });
  const or2 = await lastAudit() as Record<string, unknown> & { turn?: { kind?: string; resumed?: boolean } };
  const loops2 = calls.filter((c) => c.kind === 'loop');
  ok('the first read is shown the open task and its question', /Open task in this chat:\n- It began with: "Change the grace period to 15 minutes"\n- Suwi then asked: "Which shift template\?" \(choices: General \| Auto\)/.test(calls[0]?.asked ?? ''), calls[0]?.asked?.slice(-400));
  ok('the answer goes back into the same loop: the request, the lookup already made and the tapped choice are all there', loops2[0]?.asked?.startsWith(GRACE) === true && /HR answered: "General" \(they tapped "General", id t-general\)/.test(loops2[0]?.results ?? '') && /"templates"/.test(loops2[0]?.results ?? ''), `${loops2[0]?.asked?.slice(0, 60)} | ${loops2[0]?.results?.slice(0, 300)}`);
  ok('…and the change is prepared with the value given before the question (15 minutes)', o2.kind === 'preview' && o2.proposals.length === 1 && /15/.test(`${o2.proposals[0]?.title} ${o2.proposals[0]?.summary}`) && or2.turn?.resumed === true && or2.turn.kind === 'preview', `${o2.kind} ${o2.proposals[0]?.title} ${JSON.stringify(or2.turn)}`);
  ok('a reply to an open task is never answered by the lookups alone', !calls.some((c) => c.kind === 'writer'), JSON.stringify(calls.map((c) => c.kind)));

  // A correction after the card: the same task carries on, with its transcript.
  calls.length = 0;
  QUESTIONS.push({ q: 'make it 20 instead', area: 'act', plan: { calls: [], mode: 'act', features: ['shifts'], task: 'reply' }, legacy: [{ text: 'x' }] });
  await turn('make it 20 instead', [{ role: 'user', text: GRACE }, said1, { role: 'user', text: 'General' }, { role: 'assistant', text: o2.text }]);
  const or3 = await lastAudit() as Record<string, unknown> & { turn?: { resumed?: boolean } };
  ok('a correction after the card carries on the same task (its transcript, not a fresh start)', calls.filter((c) => c.kind === 'loop')[0]?.asked?.startsWith(GRACE) === true && /A card is waiting for Confirm/.test(calls[0]?.asked ?? '') && or3.turn?.resumed === true, `${calls.filter((c) => c.kind === 'loop')[0]?.asked?.slice(0, 60)} ${calls[0]?.asked?.slice(-200)}`);

  // HR moves on while a question is waiting: the task is dropped, and a later "General" is not taken as its answer.
  calls.length = 0;
  const EARLY = 'Set the early exit grace to 5 minutes';
  QUESTIONS.push({ q: EARLY, area: 'act', plan: { calls: [], mode: 'act', features: ['shifts'] }, legacy: [{ tools: [T('ask_user', { question: 'Which shift template?' }), T('prepare_create_shift_template', { name: 'Stray', copyFrom: 'General' })] }, { text: 'x' }] });
  const o4 = await ask(hr, EARLY);
  ok('a change asked for beside a question is not prepared', o4.kind === 'question' && o4.proposals.length === 0 && o4.ask?.choices.length === 0, `${o4.kind} cards ${o4.proposals.length}`);
  calls.length = 0;
  const o5 = await turn('Who has no manager?', [{ role: 'user', text: EARLY }, said1]);
  ok('something else asked while a question waits is answered as usual', o5.path === 'router' && /Suwi then asked/.test(calls[0]?.asked ?? ''), `${o5.path}`);
  calls.length = 0;
  const o6 = await turn('General', [{ role: 'user', text: EARLY }, said1, { role: 'user', text: 'Who has no manager?' }, { role: 'assistant', text: o5.text }]);
  ok('…and the dropped task is gone: a later "General" is not taken as its answer', !/Open task in this chat/.test(calls[0]?.asked ?? '') && o6.path === 'router', `${o6.path} ${calls[0]?.asked?.slice(-160)}`);

  // A required input left empty is never run.
  await flush(); calls.length = 0;
  const EMPTY = 'rename that template';
  QUESTIONS.push({ q: EMPTY, area: 'act', plan: { calls: [], mode: 'act', features: ['shifts'] }, legacy: [{ tools: [T('feature_guide', {})] }, { text: 'Which template, and what should it be called?' }] });
  await ask(hr, EMPTY);
  ok('a tool call with a required input missing is not run, and says to look it up or ask', /Not run: feature is missing\. .*ask_user/.test(calls.filter((c) => c.kind === 'loop')[1]?.results ?? ''), calls.filter((c) => c.kind === 'loop')[1]?.results?.slice(0, 200));
  ok('the loop\'s instructions ask for short replies and one question at a time', /one or two short lines/.test(calls.filter((c) => c.kind === 'loop')[0]?.system ?? '') && /call ask_user with ONE short question/.test(calls.filter((c) => c.kind === 'loop')[0]?.system ?? ''));
  openTask.__clearTasksForCheck();

  // —— The pack: what is on screen, the company's kept facts, and what HR has taught Suwi ——
  const proposalsMod = await import('../suwi/proposals');
  const { toolByName: toolNamed, contextFor: ctxFor } = await import('../suwi/tools');
  const someone = (await db.users().findOne({ org: ORG, userId: { $ne: seed.HR }, dashboardAccess: { $ne: true } } as never))!;
  const outsider = await db.users().findOne({ org: { $ne: ORG } } as never);
  const withScreen = (q: string, screen: unknown) => askSuwi(hr, { question: q, page: 'employees', screen });
  await flush(); calls.length = 0;
  const HIS = 'change his shift to Auto';
  QUESTIONS.push({ q: HIS, area: 'act', plan: { calls: [], mode: 'act', features: ['shifts'] }, legacy: [{ text: 'Which shift?' }] });
  await withScreen(HIS, { view: 'employees', param: 'dept=Design&bogus=1', person: { userId: someone.userId, tab: 'calendar' } });
  const readAsked = calls[0]?.asked ?? '';
  ok('the first read is told the page, the open profile and the filters on screen', new RegExp(`On their screen: the .* page \\(.*\\), with the profile of ${someone.name} open \\(userId ${someone.userId}`).test(readAsked) && /on its calendar tab/.test(readAsked) && /filtered to department Design/.test(readAsked) && !/bogus/.test(readAsked), readAsked.slice(-900));
  ok('…and the facts kept about the company: people, the shift templates and which is the Default', /About .*\n- People: \d+ on the roll\./.test(readAsked) && /- Shift templates, most people first: .*General \(the Default, \d+\)/.test(readAsked), readAsked.slice(-900));
  ok('the loop is given the same with the request', /\[On their screen: /.test(calls.find((c) => c.kind === 'loop')?.asked ?? '') && /About .*\n- People: /.test(calls.find((c) => c.kind === 'loop')?.asked ?? ''), calls.find((c) => c.kind === 'loop')?.asked?.slice(0, 500));
  if (outsider) {
    await flush(); calls.length = 0;
    await withScreen(`${HIS} `, { view: 'employees', person: { userId: outsider.userId } });
    ok('a profile id from another company is not taken as on screen', !/with the profile of/.test(calls[0]?.asked ?? '') && !(calls[0]?.asked ?? '').includes(outsider.name), (calls[0]?.asked ?? '').slice(-300));
  }

  // A correction becomes a note on a card; once confirmed, every later message is given it.
  await flush(); calls.length = 0;
  const TEACH = 'no, GM shift means the General template here';
  QUESTIONS.push({ q: TEACH, area: 'act', plan: { calls: [], mode: 'act', features: ['shifts'] }, legacy: [{ tools: [T('prepare_suwi_note', { note: '"GM shift" means the General shift template.' })] }, { text: 'Noted for next time.' }] });
  const n1 = await ask(hr, TEACH);
  ok('a correction is prepared as a note to remember, on a card (Settings is not "Act" here: a note is Suwi\'s own memory)', n1.proposals.length === 1 && n1.proposals[0].kind === 'suwi_note' && /GM shift/.test(n1.proposals[0].title) && /everyone who uses Suwi/.test(n1.proposals[0].summary), JSON.stringify(n1.proposals.map((p) => [p.kind, p.title])));
  await flush(); calls.length = 0;
  await ask(hr, LATE);
  ok('nothing is remembered before Confirm', !/What HR here has taught you/.test(calls[0]?.asked ?? ''));
  const savedNote = await proposalsMod.confirmProposal(hr.userId, ORG, n1.proposals[0].id);
  await flush(); calls.length = 0;
  await ask(hr, LATE);
  ok('once confirmed, the note is given with every message', savedNote.status === 'done' && /What HR here has taught you[^\n]*\n[^\n]*:\n- "GM shift" means the General shift template\./.test(calls[0]?.asked ?? ''), `${savedNote.status} ${(calls[0]?.asked ?? '').slice(-300)}`);
  await flush(); calls.length = 0;
  await ask(hr2, LATE);
  ok('an admin\'s note is for everyone at the company', /"GM shift" means the General shift template\./.test(calls[0]?.asked ?? ''));
  const hrCtx = ctxFor(hr, { requests: 'act', attendance: 'act', people: 'suggest', payroll: 'suggest', claims: 'suggest', performance: 'suggest', connect: 'suggest', settings: 'suggest' } as never, today);
  const listed = (await toolNamed('suwi_notes')!.run(hrCtx, {})).data as { notes: { id: string }[] };
  const forget = await toolNamed('prepare_forget_suwi_note')!.run(hrCtx, { noteId: listed.notes[0].id });
  await proposalsMod.confirmProposal(hr.userId, ORG, forget.proposalId!);
  await flush(); calls.length = 0;
  await ask(hr, LATE);
  ok('a forgotten note is gone from the next message', listed.notes.length === 1 && !/What HR here has taught you/.test(calls[0]?.asked ?? ''), (calls[0]?.asked ?? '').slice(-200));
  openTask.__clearTasksForCheck();

  // The same change prepared for several things HR never named is not made: the question is asked instead.
  openTask.__clearTasksForCheck();
  await flush(); calls.length = 0;
  const SEVEN = 'Change the late grace period to 7 minutes';
  const both = [T('prepare_edit_shift_template', { template: 'General', lateGraceMinutes: 7 }), T('prepare_edit_shift_template', { template: 'Auto', lateGraceMinutes: 7 })];
  QUESTIONS.push({ q: SEVEN, area: 'act', plan: { calls: [], mode: 'act', features: ['shifts'] }, legacy: [{ tools: [T('shift_templates', {})] }, { tools: both }, { tools: both }, { text: 'Both are ready.' }] });
  const s1 = await ask(hr, SEVEN);
  ok('a change fanned out to templates HR never named is not prepared: Suwi asks which', s1.kind === 'question' && s1.proposals.length === 0 && s1.text === 'Which template? There are 2.' && s1.ask?.choices.map((c) => c.label).join() === 'General,Auto,All 2', `${s1.kind} ${s1.text} ${JSON.stringify(s1.ask?.choices)} cards ${s1.proposals.length}`);
  calls.length = 0;
  QUESTIONS.push({ q: 'All 2', area: 'act', plan: { calls: [], mode: 'act', features: ['shifts'], task: 'reply' }, legacy: [{ text: 'x' }] });
  const s2 = await turn('All 2', [{ role: 'user', text: SEVEN }, { role: 'assistant', text: s1.text }], { askId: s1.ask!.id, id: 'all' });
  ok('…and when HR says all of them, each is prepared', s2.kind === 'preview' && s2.proposals.length === 2 && /Not prepared: HR did not say which one/.test(calls.filter((c) => c.kind === 'loop')[0]?.results ?? ''), `${s2.kind} cards ${s2.proposals.length} ${calls.filter((c) => c.kind === 'loop')[0]?.results?.slice(0, 200)}`);
  for (const p of s2.proposals) await proposalsMod.cancelProposal(hr.userId, ORG, p.id).catch(() => undefined);
  openTask.__clearTasksForCheck();
  await flush(); calls.length = 0;
  const NAMED = 'set the late grace to 9 minutes on General and Auto';
  QUESTIONS.push({ q: NAMED, area: 'act', plan: { calls: [], mode: 'act', features: ['shifts'] }, legacy: [{ tools: [T('prepare_edit_shift_template', { template: 'General', lateGraceMinutes: 9 }), T('prepare_edit_shift_template', { template: 'Auto', lateGraceMinutes: 9 })] }, { text: 'Both are ready.' }] });
  const s3 = await ask(hr, NAMED);
  ok('the same change for templates HR did name is prepared without a question', s3.kind === 'preview' && s3.proposals.length === 2, `${s3.kind} cards ${s3.proposals.length}`);
  for (const p of s3.proposals) await proposalsMod.cancelProposal(hr.userId, ORG, p.id).catch(() => undefined);
  openTask.__clearTasksForCheck();

  // A change the tool itself could not prepare (an unknown value, with the real options) becomes the question, in code.
  openTask.__clearTasksForCheck();
  await raw.collection('suwi_settings').updateOne({ org: ORG }, { $set: { 'levels.people': 'act' } });
  ok('a tool\'s own blocker is read as a question with its options', JSON.stringify(openTask.blockerOf({ needs: ['value'], options: ['General', 'Auto'], message: 'No shift template called "Gen".' })) === '{"prompt":"No shift template called \\"Gen\\". Which one?","choices":[{"id":"choice-1","label":"General"},{"id":"choice-2","label":"Auto"}]}' && openTask.blockerOf({ ambiguous: true, candidates: [{ userId: 'u1', name: 'Asha Rao', department: 'Design' }, { userId: 'u2', name: 'Asha Rao', department: 'Sales' }] })?.choices.map((c) => `${c.id}:${c.label}`).join() === 'u1:Asha Rao (Design),u2:Asha Rao (Sales)' && openTask.blockerOf({ prepared: true }) === null && openTask.blockerOf({ needs: ['x'], options: ['only one'] }) === null);
  await flush(); calls.length = 0;
  const MOVE2 = 'put everyone in Design on the Zebra shift';
  QUESTIONS.push({ q: MOVE2, area: 'act', plan: { calls: [], mode: 'act', features: ['shifts'] }, legacy: [{ tools: [T('prepare_bulk_assign', { field: 'shift', value: 'Zebra', department: 'Design' })] }, { tools: [T('prepare_bulk_assign', { field: 'shift', value: 'Auto', department: 'Design' })] }, { text: 'Design is ready to move to Auto.' }] });
  const b1 = await ask(hr, MOVE2);
  ok('a change blocked on an unknown value stops with the tool\'s real options as choices', b1.kind === 'question' && b1.proposals.length === 0 && /No shift template called "Zebra"\. Which one\?/.test(b1.text) && (b1.ask?.choices.length ?? 0) >= 2 && b1.ask!.choices.some((c) => c.label === 'Auto') && calls.filter((c) => c.kind === 'loop').length === 1, `${b1.kind} ${b1.text} ${JSON.stringify(b1.ask?.choices)}`);
  calls.length = 0;
  QUESTIONS.push({ q: 'the second one', area: 'act', plan: { calls: [], mode: 'act', features: ['shifts'], task: 'reply' }, legacy: [{ text: 'x' }] });
  const b2 = await turn('the second one', [{ role: 'user', text: MOVE2 }, { role: 'assistant', text: b1.text }]);
  const back = calls.filter((c) => c.kind === 'loop')[0]?.results ?? '';
  ok('"the second one" goes back with the numbered choices and what the tool said', /with the choices 1\) .*, 2\) .*\[id choice-2\]/.test(back) && /HR answered: "the second one"/.test(back) && /prepare_bulk_assign could not prepare the change yet/.test(back) && b2.kind === 'preview' && b2.proposals.length >= 1, `${back.slice(0, 500)} | ${b2.kind} ${b2.proposals.length}`);
  for (const p of b2.proposals) await proposalsMod.cancelProposal(hr.userId, ORG, p.id).catch(() => undefined);
  await raw.collection('suwi_settings').updateOne({ org: ORG }, { $set: { 'levels.people': 'suggest' } });
  openTask.__clearTasksForCheck();

  // A change aimed at a template HR never named is refused once: the model must ask, or say how HR identified it.
  openTask.__clearTasksForCheck();
  await flush(); calls.length = 0;
  const UNNAMED = 'Change the late grace period to 11 minutes and check payroll';
  QUESTIONS.push({ q: UNNAMED, area: 'act', plan: { calls: [], mode: 'act', features: ['shifts'] }, legacy: [
    { tools: [T('prepare_edit_shift_template', { template: 'General', lateGraceMinutes: 11 })] },
    { tools: [T('prepare_edit_shift_template', { template: 'General', lateGraceMinutes: 11, _because: 'the Default template' })] },
    { text: 'General is ready.' },
  ] });
  const u1 = await ask(hr, UNNAMED);
  const loopsU = calls.filter((c) => c.kind === 'loop');
  ok('a change for a template HR never named is refused the first time, with the way out', /Not prepared: HR did not name "General" \(template\); you chose it\..*ask_user.*_because/.test(loopsU[1]?.results ?? ''), loopsU[1]?.results?.slice(0, 300));
  ok('…and goes through once the model says how HR identified it', u1.kind === 'preview' && u1.proposals.length === 1 && /11/.test(u1.proposals[0].title), `${u1.kind} ${u1.proposals.length} ${u1.proposals[0]?.title}`);
  for (const p of u1.proposals) await proposalsMod.cancelProposal(hr.userId, ORG, p.id).catch(() => undefined);
  openTask.__clearTasksForCheck();

  // A copy is not made under a name HR never gave: HR is asked what to call it, with the made-up name to tap.
  openTask.__clearTasksForCheck();
  await flush(); calls.length = 0;
  const DUP = 'make a copy of the general shift with a 20 minute grace';
  const dupCall = T('prepare_create_shift_template', { name: 'General - 20 min grace', copyFrom: 'General', lateGraceMinutes: 20 });
  QUESTIONS.push({ q: DUP, area: 'act', plan: { calls: [], mode: 'act', features: ['shifts'] }, legacy: [{ tools: [dupCall] }, { tools: [dupCall] }, { text: 'The copy is ready.' }] });
  const d1 = await ask(hr, DUP);
  ok('a copy under a made-up name is not prepared: Suwi asks what to call it, offering that name', d1.kind === 'question' && d1.proposals.length === 0 && d1.text === 'What should the copy of General be called?' && d1.ask?.choices.map((c) => c.label).join() === 'General - 20 min grace', `${d1.kind} ${d1.text} ${JSON.stringify(d1.ask?.choices)} cards ${d1.proposals.length}`);
  calls.length = 0;
  QUESTIONS.push({ q: 'General - 20 min grace', area: 'act', plan: { calls: [], mode: 'act', features: ['shifts'], task: 'reply' }, legacy: [{ text: 'x' }] });
  const d2 = await turn('General - 20 min grace', [{ role: 'user', text: DUP }, { role: 'assistant', text: d1.text }], { askId: d1.ask!.id, id: 'suggested' });
  ok('…and once HR taps or types the name, the copy is prepared under it', d2.kind === 'preview' && d2.proposals.length === 1 && /General - 20 min grace/.test(d2.proposals[0].title), `${d2.kind} ${d2.proposals[0]?.title}`);
  for (const p of d2.proposals) await proposalsMod.cancelProposal(hr.userId, ORG, p.id).catch(() => undefined);

  // A question that asks two things, or a "which" with nothing to tap, is sent back once.
  openTask.__clearTasksForCheck();
  await flush(); calls.length = 0;
  const TWO = 'move two people on the shift template to the general one';
  QUESTIONS.push({ q: TWO, area: 'act', plan: { calls: [], mode: 'act', features: ['shifts'] }, legacy: [
    { tools: [T('shift_templates', {})] },
    { tools: [T('ask_user', { question: 'Which shift template are the two people on, and who are they?' })] },
    { tools: [T('ask_user', { question: 'Which shift template are they on?' })] },
    { tools: [T('ask_user', { question: 'Which shift template are they on?', choices: [{ id: 'a', label: 'Auto' }, { id: 'g', label: 'General' }] })] },
    { text: 'x' },
  ] });
  const q1 = await ask(hr, TWO);
  const loopsQ = calls.filter((c) => c.kind === 'loop');
  ok('two questions in one are sent back', /Not asked: that is two questions in one/.test(loopsQ[2]?.results ?? ''), loopsQ[2]?.results?.slice(0, 200));
  ok('…once only: the next question is asked as it is (here still without choices)', q1.kind === 'question' && q1.text === 'Which shift template are they on?' && loopsQ.length === 3, `${q1.kind} ${q1.text} loops ${loopsQ.length}`);
  openTask.__clearTasksForCheck();
  await flush(); calls.length = 0;
  const WHICH = 'move the two of them to the general one';
  QUESTIONS.push({ q: WHICH, area: 'act', plan: { calls: [], mode: 'act', features: ['shifts'] }, legacy: [
    { tools: [T('shift_templates', {})] },
    { tools: [T('ask_user', { question: 'Which shift template are they on?' })] },
    { tools: [T('ask_user', { question: 'Which shift template are they on?', choices: [{ id: 'a', label: 'Auto' }, { id: 'g', label: 'General' }] })] },
    { text: 'x' },
  ] });
  const q2 = await ask(hr, WHICH);
  ok('a "which" with nothing to tap is sent back, and comes back with the real choices', /a "which" question needs the real options/.test(calls.filter((c) => c.kind === 'loop')[2]?.results ?? '') && q2.kind === 'question' && q2.ask?.choices.map((c) => c.label).join() === 'Auto,General', `${q2.kind} ${JSON.stringify(q2.ask?.choices)}`);
  ok('up to eight choices are kept', openTask.choicesOf(['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7', 'h8', 'i9']).length === 8);
  openTask.__clearTasksForCheck();

  // The model chooses the format: a lookup's table is offered (T1…), shown only when the reply names it on a TABLES line.
  openTask.__clearTasksForCheck();
  const LIST = 'list everyone who has no manager';
  QUESTIONS.push({ q: LIST, area: 'people', plan: { calls: [P('search_people', { limit: 200 })], mode: 'lookup', features: ['people'], ready: null }, legacy: [{ text: 'x' }] });
  await flush(); calls.length = 0; writerScript = ['Five people have no manager.\nTABLES: T1'];
  const t1 = await ask(hr, LIST);
  const wr = calls.find((c) => c.kind === 'writer');
  ok('the writer is told the format is its choice, and which tables are offered', /Format is yours to choose/.test(wr?.system ?? '') && !/Lists already shown as tables under your answer/.test(wr?.system ?? '') && /Tables the lookups offer[^\n]*\nT1: "/.test(wr?.asked ?? '') , `${wr?.system?.slice(0, 200)} | ${(wr?.asked ?? '').slice(-300)}`);
  ok('a table the writer chose is shown, and the TABLES line never reaches HR', (t1.tables?.length ?? 0) === 1 && t1.text === 'Five people have no manager.', `${t1.tables?.length} ${JSON.stringify(t1.text)}`);
  await flush(); calls.length = 0; writerScript = ['Five people have no manager: A, B, C and 2 more.\nTABLES: none'];
  const t2 = await ask(hr, `${LIST} `);
  ok('TABLES: none shows no table', !(t2.tables?.length) && !/TABLES/.test(t2.text), `${t2.tables?.length} ${t2.text}`);
  await flush(); calls.length = 0; writerScript = ['Five people have no manager.'];
  const t3 = await ask(hr, `${LIST}  `);
  ok('no TABLES line shows no table', !(t3.tables?.length), `${t3.tables?.length}`);
  writerScript = [];
  // In the full loop: the tool's result names the table it offers; the model's last line picks it.
  await flush(); calls.length = 0;
  const LOOPLIST = 'who is in the company without a manager, then tell me what to do about it';
  QUESTIONS.push({ q: LOOPLIST, area: 'act', plan: { calls: [], mode: 'work', features: ['people'] }, legacy: [{ tools: [T('search_people', { limit: 200 })] }, { text: 'Five people have no manager; add one on each profile.\nTABLES: T1' }] });
  const t4 = await ask(hr, LOOPLIST);
  const loopT = calls.filter((c) => c.kind === 'loop');
  ok('in the loop, the tool result says which tables it offers', /\[Tables offered: T1 "/.test(loopT[1]?.results ?? '') && /Format is yours to choose/.test(loopT[0]?.system ?? ''), loopT[1]?.results?.slice(-200));
  ok('…and the one the model picks is shown, its line removed', (t4.tables?.length ?? 0) === 1 && !/TABLES/.test(t4.text), `${t4.tables?.length} ${t4.text}`);
  ok('in the loop, the offer names the table\'s columns', /\[Tables offered: T1 "[^"]*", \d+ rows \([^)]+\)/.test(loopT[1]?.results ?? ''), loopT[1]?.results?.slice(-200));
  // The model shapes a table: it names the columns the question is about (20 Dec 2026, Convrse: missed punches drew
  // the late and early-exit columns too). The rows still come from the lookup.
  const { takeTables, withColumns } = await import('../suwi/voice');
  const tt = takeTables('Three people missed a punch.\nTABLES: T1 [Who, missed punches], T2');
  ok('a TABLES line may name columns per table', tt.chosen?.join() === 'T1,T2' && tt.columns.T1?.join('|') === 'Who|missed punches' && !tt.columns.T2 && tt.text === 'Three people missed a punch.', JSON.stringify(tt));
  const wide = { title: 'Attendance · 1–20 Dec (2)', columns: ['Who', 'Department', 'Late', 'Early exits', 'Missed punches', 'Absent'], rows: [['A', 'Ops', 4, 2, 1, 0], ['B', 'Art', 0, 1, 3, 1]] };
  const narrow = withColumns(wide, ['Who', 'missed punches', 'Dept']);
  ok('only the named columns are kept, in the table\'s order; an unknown name is ignored', narrow.columns.join() === 'Who,Missed punches' && JSON.stringify(narrow.rows) === '[["A",1],["B",3]]', JSON.stringify(narrow));
  ok('no named column matching keeps the whole table', withColumns(wide, ['Salary']) === wide);
  const firstCol = t1.tables?.[0]?.columns[0] ?? 'Name';
  await flush(); calls.length = 0; writerScript = [`Five people have no manager.\nTABLES: T1 [${firstCol}]`];
  const t5 = await ask(hr, `${LIST}   `);
  ok('the writer\'s chosen columns are the only ones shown', t5.tables?.[0]?.columns.join() === firstCol && !/TABLES/.test(t5.text), `${t5.tables?.[0]?.columns} ${t5.text}`);
  writerScript = [];
  openTask.__clearTasksForCheck();

  // Opening another guide mid-way adds that feature's tools from the next round.
  await flush(); calls.length = 0;
  const MOVE = 'shift everyone on the second one to the first';
  QUESTIONS.push({ q: MOVE, area: 'act', plan: { calls: [], mode: 'act', features: ['shifts'] }, legacy: [{ tools: [T('feature_guide', { feature: 'payroll' })] }, { text: 'Which templates do you mean?' }] });
  await ask(hr, MOVE);
  const loop4 = calls.filter((c) => c.kind === 'loop');
  ok('a guide opened mid-way brings its feature\'s tools in the next round', !loop4[0]?.names?.includes('salary_templates') && Boolean(loop4[1]?.names?.includes('salary_templates')) && /# Payroll \(feature: payroll\)/.test(loop4[1]?.results ?? ''), `${loop4[0]?.names?.length} → ${loop4[1]?.names?.length} ${loop4[1]?.results?.slice(0, 120)}`);

  // "work": a question no lookup answers. The loop reads the dashboard's own data, through the real API and its sign-in check.
  const { app } = await import('../app');
  const { hashSessionToken } = await import('../services/auth.service');
  const { setDashboardApiBase } = await import('../suwi/tools/guides');
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  setDashboardApiBase(`http://127.0.0.1:${(server.address() as { port: number }).port}`);
  await db.authSessions().deleteMany({ userId: seed.HR });
  await db.authSessions().insertOne({ tokenHash: hashSessionToken('orch-check-token'), userId: seed.HR, createdAt: new Date(), expiresAt: new Date(Date.now() + 3600_000) } as never);
  const askAs = (q: string, auth?: string) => askSuwi(hr, { question: q, page: 'overview' }, undefined, undefined, auth ? { apiAuth: auth } : {});
  await flush(); calls.length = 0;
  const DIG = 'what exactly is set on every shift template, field by field';
  QUESTIONS.push({ q: DIG, area: 'act', plan: { calls: [], mode: 'work', features: ['shifts'] }, legacy: [{ tools: [T('dashboard_api', { path: '/admin/shifts' })] }, { text: 'Here is every setting.' }] });
  const f5 = await askAs(DIG, 'Bearer orch-check-token');
  const loop5 = calls.filter((c) => c.kind === 'loop');
  ok('a question no lookup answers ("work") goes to the loop, which reads the dashboard\'s own data', f5.path === 'model' && /"from":"GET \/admin\/shifts"/.test(loop5[1]?.results ?? '') && !/Error:/.test(loop5[1]?.results ?? ''), loop5[1]?.results?.slice(0, 300));
  await flush(); calls.length = 0;
  await askAs(`${DIG} `, 'Bearer not-a-session');
  ok('with a sign-in the API does not know, the read is refused by the API itself', /status 401|Authentication/.test(calls.filter((c) => c.kind === 'loop')[1]?.results ?? ''), calls.filter((c) => c.kind === 'loop')[1]?.results?.slice(0, 200));
  await flush(); calls.length = 0;
  await askAs(`${DIG}  `);
  ok('with no sign-in at all (a check, the exam), dashboard_api says so and nothing is read', /not a signed-in dashboard session/.test(calls.filter((c) => c.kind === 'loop')[1]?.results ?? ''), calls.filter((c) => c.kind === 'loop')[1]?.results?.slice(0, 200));
  await new Promise((r) => server.close(r));
  setDashboardApiBase(null);

  // The reader's reply can't be read: the full loop reads the message itself; no shortcut answers on its own.
  await flush(); calls.length = 0; routerOverride = 'not json at all';
  const f6 = await ask(hr, LATE);
  ok('an unreadable first read: the full loop answers, never a shortcut on its own', f6.path === 'model' && calls[0].kind === 'router' && calls.some((c) => c.kind === 'loop'), `${f6.path} ${JSON.stringify(calls.map((c) => c.kind))}`);
  routerOverride = null;
  process.env.SUWI_FIRST_READ_ORGS = '';
  await raw.collection('suwi_settings').updateOne({ org: ORG }, { $set: { 'levels.attendance': 'suggest' } });

  // —— Prepared ahead (needs Redis: the answer cache lives there) ——
  if (REDIS) {
    await flush();
    const Q2 = 'Which managers still have reviews pending?';
    await ask(hr, Q2); await ask(hr, `${Q2} `);
    await audit().updateMany({ question: { $regex: '^Which managers' } }, { $set: { 'timing.path': 'router' } });
    await flush();
    calls.length = 0;
    const made = await prepareFrequent(ORG);
    const preparedCalls = calls.length;
    calls.length = 0;
    const t0 = Date.now();
    const a8 = await ask(hr, Q2);
    const preparedMs = Date.now() - t0;
    ok('a question asked twice this week is prepared ahead, and served with no model call', made >= 1 && preparedCalls >= 2 && a8.path === 'prepared' && calls.length === 0 && preparedMs < 200, `made ${made}, prep calls ${preparedCalls}, ${a8.path}, ${preparedMs} ms, ${calls.length} calls`);
    calls.length = 0;
    const a9 = await ask(hr2, Q2);
    ok('another person asking the same is not served the first person\'s prepared answer', a9.path !== 'prepared' && a9.path !== 'cache' && calls.length >= 1, `${a9.path}`);
    await kept.bumpSuwiVersion(ORG);
    calls.length = 0;
    const a10 = await ask(hr, Q2);
    ok('after a change (new data version) the prepared answer is not used', a10.path === 'router' && calls.length === 2, `${a10.path} ${calls.length}`);
  } else console.log('SKIP  prepared-answer checks (no REDIS_URL)');

  // —— Before / after, 15 questions ——
  console.log('\nBefore (the old loop: main model each round) vs after (instant / planner / router + writer), stand-in model main ' + STUB_MAIN_MS + ' ms, small ' + STUB_SMALL_MS + ' ms:');
  console.log('| Question | Area | Before | After | How | Steps before → after |');
  console.log('|---|---|---|---|---|---|');
  let beforeSum = 0; let afterSum = 0;
  for (const x of QUESTIONS.filter((q) => q.area !== 'act')) {
    await flush();
    process.env.SUWI_ROUTER = '0'; process.env.SUWI_INSTANT = '0'; process.env.SUWI_PLANNER = '0';
    calls.length = 0;
    let t = Date.now(); await ask(hr, x.q); const before = Date.now() - t; const stepsBefore = calls.length;
    delete process.env.SUWI_ROUTER; delete process.env.SUWI_INSTANT; delete process.env.SUWI_PLANNER;
    await flush(); calls.length = 0;
    t = Date.now(); const a = await ask(hr, x.q); const after = Date.now() - t;
    beforeSum += before; afterSum += after;
    console.log(`| ${x.q} | ${x.area} | ${(before / 1000).toFixed(1)} s | ${(after / 1000).toFixed(1)} s | ${a.path} | ${stepsBefore} → ${calls.length} |`);
  }
  console.log(`| **All ${QUESTIONS.filter((q) => q.area !== 'act').length}** | | **${(beforeSum / 1000).toFixed(1)} s** | **${(afterSum / 1000).toFixed(1)} s** | | |`);

  console.log(failures ? `\n${failures} orchestration check(s) failed` : '\nall orchestration checks passed');
  await db.closeDb?.();
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

export {};
