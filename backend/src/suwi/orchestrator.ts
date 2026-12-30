/**
 * Suwi's two-step way to answer any question the instant answers and the planner don't know:
 *
 *   1. Router  — the small model, thinking off, reads the question and a compact catalogue of the
 *                read tools this person may use, and replies with JSON: which tools to call, with
 *                what inputs, and what kind of answer it is (lookup, draft, analysis, act).
 *   2. Tools   — every chosen tool runs at once, as the asker, each with a time limit (a slow one
 *                becomes "couldn't load X in time" instead of holding the answer up).
 *   3. Writer  — one call that sees only the question and the compact results (no tool catalogue),
 *                streamed from its first token. The small model with thinking at its least writes
 *                lookups; the main model writes drafts and open-ended analysis.
 *
 * If the writer finds something essential missing it replies "NEED: …"; the router then tops the
 * data up once and the writer answers with what it has. A request to change something ("act") goes
 * back to the full tool loop in agent.ts, which can prepare confirm cards.
 */
import { callModel, costUsd, LlmMessage, SUWI_MODEL } from './llm';
import { SUWI_SMALL_MODEL } from './digest';
import { defaultLinks, SuwiContext, SuwiLink, SuwiTable, SuwiTool, teamScoped, toolAllowed, toolByName, toolsFor, userFacingText } from './tools';
import { LEVEL_LABEL } from './store';
import { SUWI_AREAS } from './tools';
import { dayHint, finish, NEXT_RULE, pickTables, replyIn, streamable, TABLES_RULE, takeTables, VOICE_RULES, withoutTypedTables } from './voice';
import { relevantTools } from './areas';
import { tablesAsked } from './tableFocus';
import { lessonHints } from './lessons';
import { guideIndex, knownGuides } from './guides';
import { FIRST_READ_TOOLS, firstReadOn } from './firstRead';

export { firstReadOn };

/** 'work' (first read only): a question the lookups can't answer in one go; the full loop works it out. */
export type RouteMode = 'lookup' | 'draft' | 'analysis' | 'act' | 'work';
export interface RoutedCall { tool: string; args: Record<string, unknown> }
export interface RouterPlan { calls: RoutedCall[]; mode: RouteMode }
export interface Round { step: 'router' | 'writer' | 'model'; model: string; ms: number; input: number; output: number }
/** An answer worked out with no model, held until the first read says it answers the message. */
export interface ReadyAnswer { id: 'instant' | 'kept' | 'lesson' | 'plan'; what: string; preview?: string }
export interface FirstRead {
  plan: RouterPlan;
  /** The features the message is about (guides/), most relevant first. */
  features: string[];
  /** The ready answer to give as it is, if one fits. */
  ready: ReadyAnswer['id'] | null;
  /** 'reply': the message answers, corrects or carries on the chat's open task (openTask.ts), which the loop then resumes. */
  task: 'reply' | 'new';
  rounds: Round[];
  costUsd: number;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

export interface ToolRun { name: string; label: string; ms: number; ok: boolean; memo?: true; timedOut?: true }

export interface OrchestratedAnswer {
  text: string;
  checked: string[];
  links: SuwiLink[];
  tables: SuwiTable[];
  live: boolean;
  tools: ToolRun[];
  rounds: Round[];
  costUsd: number;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  firstTextMs?: number;
  mode: RouteMode;
  writer: string;
  /** Questions to offer as buttons next (voice on). */
  followUps: string[];
  /** The lookups made, for the chat memory (memory.ts). */
  lookups: RoutedCall[];
}

/** A tool that takes longer than this is reported as not loaded in time (SUWI_TOOL_TIMEOUT_MS). */
const toolTimeoutMs = () => Number(process.env.SUWI_TOOL_TIMEOUT_MS ?? 3000);
const MAX_CALLS = 5;
const MAX_RESULT_CHARS = 8_000;

/** Words that ask Suwi to write something, or to reason beyond a lookup: the main model writes those. */
const DRAFT = /\b(draft|write|compose|letter|policy|announce|announcement|post (a|an|about)|email|message to|appraisal|review (comment|text|summary)|feedback for|job description|offer letter|caption|poll)\b/i;
const ANALYSIS = /\b(why|compare|comparison|trend|pattern|insight|analy[sz]e|analysis|recommend|suggest|should (i|we)|plan|forecast|risk|explain why|what if|root cause|improve)\b/i;
/** Asking for a change: the full loop (agent.ts) prepares confirm cards. */
// 15 Dec 2026 (Maxima): "duplicate the general shift template" had no verb from this list, went to the lookups-only
// router and was answered "I can't". Copying, renaming, editing, cancelling and the like are changes too.
const ACT = /\b(approve|reject|decline|assign|unassign|create|add|make|set up|move|delete|remove|remind|nudge|send|publish|post it|correct|fix (the|his|her|their)|mark|enable|disable|turn (on|off)|run payroll|bulk|change (?!requests?\b|in\b|log\b|history\b)|update (?!on\b|about\b|from\b)|set (?!of\b)|duplicate|copy|clone|replicate|rename|edit|modify|cancel|withdraw|reset|undo|restore|archive|activate|deactivate|swap|replace|transfer|reschedule|recalculate|increase|decrease|reduce|extend|promote|terminate|submit|unlock|pause|resume|allot|allocate|credit|adjust|deduct|waive|regulari[sz]e|apply|upload)\b/i;
/** People changes said other ways: access, exits, imports, company details. */
const ACT_PEOPLE = /\b(give|grant|revoke|take away|start an? exit|record an? exit|offboard|import|change (our|my)|update (our|my))\b/i;

/** A question about something, not a request to do it ("how do I add a holiday?", "who should approve…"). */
const ASKING = /^\s*(how|where|what|which|who|whom|whose|when|why|is|are|was|were|do|does|did|has|have|should|list|show|tell me|explain)\b/i;
/** …unless it's phrased as a request: "can you approve…", "please add…". */
const REQUESTING = /^\s*(can you|could you|would you|will you|please|pls|kindly|go ahead)\b/i;

/** May this person have Suwi prepare changes anywhere? */
export const canAct = (ctx: SuwiContext): boolean => Object.values(ctx.levels).some((l) => l === 'act');

/**
 * An answer that says Suwi can't do the thing ("I can't duplicate it here…"), as against not finding or not being
 * shown something. From the router it means the lookups had no way to do it: the full loop, which can prepare
 * changes, gets the question before the person hears "can't" (15 Dec 2026: "can you dupliacte the general shift
 * template", a typo no verb list catches). Such an answer is never kept for replay either.
 */
const CANT = /\bI\s*(?:can[’']?t|cannot|(?:am|[’']m) (?:not able|unable) to)\s+(?!find|see|tell|locate|access|show|view|say|confirm|determine|share|give you)|\b(?:isn[’']?t|not) (?:something I can do|possible (?:here|from here))\b/i;
export const saysCant = (text: string): boolean => CANT.test(text.slice(0, 400));

/** Would a change request go to the full loop? Only where some area lets Suwi prepare changes. */
export function asksForChange(ctx: SuwiContext, question: string): boolean {
  if (!canAct(ctx)) return false;
  if (ASKING.test(question) && !REQUESTING.test(question)) return false;
  return ACT.test(question) || ACT_PEOPLE.test(question);
}

function firstSentence(s: string, max = 120): string {
  const one = s.replace(/\s+/g, ' ').split(/(?<=[.!?])\s/)[0] ?? s;
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/** `name(a*:string, b:month YYYY-MM, c:late|absent) — purpose`: one line per read tool, required inputs starred. */
function catalogueLine(t: SuwiTool): string {
  const schema = t.input_schema as { properties?: Record<string, { type?: string; enum?: unknown[]; description?: string }>; required?: string[] };
  const req = new Set(schema.required ?? []);
  const params = Object.entries(schema.properties ?? {}).map(([k, p]) => {
    const kind = p.enum?.length ? p.enum.slice(0, 6).join('|') : (p.type ?? 'any');
    return `${k}${req.has(k) ? '*' : ''}:${kind}`;
  }).join(', ');
  return `${t.name}(${params}) — ${firstSentence(t.description)}`;
}

/** The read tools this person may use, in a fixed order (so the router's prompt caches). */
export function routerTools(ctx: SuwiContext): SuwiTool[] {
  // Opening a guide and reading the dashboard's own data are steps of the full loop, never a one-shot lookup: the
  // loop has the guide that says which path holds what (16 Dec 2026: picked here, feature_guide's general text was
  // written up as the answer to "what are our overtime rules").
  return toolsFor(ctx).filter((t) => !t.acts && !FIRST_READ_TOOLS.has(t.name)).sort((a, b) => a.name.localeCompare(b.name));
}

/** What the first read adds to the router's rules: it decides what the message is, names its features, and may pick a ready answer. */
const FIRST_READ_RULES = `
- You are the first to read this message: nothing has answered it yet. Read it with the chat so far and decide what it is, in whatever wording, language or spelling it comes.
- mode "act": they want something changed, made, copied, duplicated, renamed, moved, sent, decided, cancelled or undone, also when asked as a question ("can you duplicate General?") or misspelt ("dupliacte"). Asking HOW to do it, or what something is, is not act. A reply to something Suwi just asked them keeps the mode of the task under way. For act: calls = [].
- A correction of Suwi, or something to remember ("that was wrong", "no, GM shift means General", "from now on…", "remember that…", "forget that"): act, so it is fixed and remembered.
- Under the question you may be told what is on their screen, facts kept about this company, and what HR here has taught Suwi. Use them: a person on screen is who "he", "she" or "this employee" means; a taught note outranks your own reading; a kept fact needs no lookup when the question asks only for it (then calls = [] and the writer answers from it).
- mode "work": a question the tools below cannot answer in one go. Either it asks for this company's own settings, rules or records and no tool below returns them (dashboard_help and explain only say where a page is and how a thing works in general: they never hold this company's own values, so "what are OUR overtime rules" is work, "how does overtime work" is a lookup), or it needs several steps where one result decides the next ("which template has more people? move the rest into it"). The full loop then works it out with the feature guides and the dashboard's own data. Never when a tool below returns the answer. For work: calls = [].
- "features": the features the message is about (keys from the Features list), most relevant first, at most 3; [] for small talk. A "template" with no kind said and none clear from the chat could be several kinds: name shifts and payroll, never setup. Always name them for act and work. A follow-up keeps the feature of what came before.
- "task": when an open task is shown under the question: "reply" if this message answers the question Suwi asked, corrects or changes that task ("Gurgaon, but make it 10", "no, the other one", "also do it for Night"), or carries it on; "new" if it is about something else. No open task shown: "new". With "reply" the mode is act or work and ready is null.
- "ready": under the question there may be ready answers, worked out without you. Give the id of one ONLY when it fully answers this exact message as it stands in this chat: same subject, people, dates and filters. If the message asks for more, for something else or for a change, or you are not sure: null. Never with act or work.`;

function routerSystem(ctx: SuwiContext, tools: SuwiTool[], examples: string[] = [], first = false): string {
  // Fixed part first (cacheable), per-person part last, then the lessons that fit this question (lessons.ts).
  return `You choose the data lookups for Suwi, an HR assistant. Reply with JSON only, no prose:
${first ? '{"calls":[{"tool":"<name>","args":{...}}],"mode":"lookup|draft|analysis|act|work","features":["<key>"],"ready":null,"task":"new"}' : '{"calls":[{"tool":"<name>","args":{...}}],"mode":"lookup|draft|analysis|act"}'}
Rules:
- Pick every lookup needed in one go, at most ${MAX_CALLS}. Prefer one broad lookup over several narrow ones. Use only tools from the list, with their parameters (* = required). Dates are YYYY-MM-DD, months YYYY-MM.
- A person named in the question: use their name as the query/name argument the tool takes (search_people finds people by name).
- The page they asked from only breaks a tie. A question that names what it is about (performance, reviews, KPIs, leave, attendance, payroll, claims, games…) is about that, whatever the page: "summarise the 3D team's performance" asked on the Games page is reviews (review_scores, review_progress), not games.
- mode: "act" when they ask to change something (approve, assign, create, delete, remind, move, post…); "draft" when they ask you to write something (a letter, policy, post, review text); "analysis" for why/compare/trends/recommendations, and for any breakdown, grouping or ranking across people (by department, by manager, per month, most/least, top N) that one lookup below does not already give as such; otherwise "lookup".
- No data needed (a greeting, "what can you do", how-to questions answered by dashboard_help): use dashboard_help for how-to and where-is-it, explain for what a term means (add payroll_term when they ask for this company's rate or rule), else calls = [].
- "Why did <name>'s net pay / salary drop (or go up)": payslip_explain with their name (it finds them); add the month if they gave one.
- Download / export / excel of a list (claims or reimbursements, attendance, leave, people, pending): export_list with that list. "Download it" right after an answer with a table: the same lookup again (every table has Download Excel).
- "Feedback" means a performance review: "pending feedbacks", "kiska review baaki hai" → review_progress (a manager's own team already).
- A quality or skill asked about (learning, growing, skills, communication, ownership, quality of work, attitude…) is the KPI that measures it: use the company's KPI names (in the facts kept about this company, or kpi_setup) as the parameter of review_scores, performance_summary or kpi_trend. Never say reviews do not record it when a KPI fits. Report the scores ("lowest on Learning"), never a judgement of the person ("not growing").
- How a team, department or the company did, "summarise the performance of…", "best and weakest in…" → performance_summary (it works out the average, best, weakest, coverage and change). review_scores only ranks people: use it for "who scored lowest / top 5".
- What a company policy says ("what is our notice period", "dress code", "is X allowed as per policy") → policy_search with their question.
- Who has / pays a deduction (PT, LWF, ESI, PF, TDS, food coupon…), also "which consultants have PT", "any consultant still paying LWF" → deduction_status (template for consultants). Not on PF or TDS → pf_tds_status.
- When is PF / ESI / TDS / PT / LWF due, deposit or filing deadlines, "won't that delay the deadlines" → payroll_term with term "<that thing> due date" (the pay schedule card, worked out from today).
- What to ask, check or survey a new joiner at a point ("after 30 days", "first week", "end of probation") → template_design with stage = that point.
- Draft run / this month's payroll amount → payroll_run_check. Cost by department, location or salary template → payroll_report report register with groupBy. A register narrowed to consultants (or any salary template) → payroll_report register with template, never department.
- A follow-up keeps the last question's topic: "how many pending under Rhea" after reviews is reviews; "aur kal?" repeats the last lookup for that day.
- Hinglish "kal": yesterday with a past verb (tha, the, thi, aaye, aaya, hua, kiya, gaye), tomorrow otherwise. "Parso" likewise two days.${first ? `${FIRST_READ_RULES}
Features:
${guideIndex()}` : ''}
Tools:
${tools.map(catalogueLine).join('\n')}
Today: ${ctx.today} (India time). Asking: ${ctx.user.name}. "Me", "my team", "my reports" mean ${ctx.user.name}: their team is search_people with reportsTo = "${ctx.user.name}" (includeIndirect true for everyone below them).${teamScoped(ctx.user) ? ` ${ctx.user.name} is a manager: every tool already returns only their own team.` : ''}${examples.length ? `
Examples (approved by this company's HR from past questions; when the question is like one, do the same, filling in its placeholders):
${examples.map((e) => `- ${e}`).join('\n')}` : ''}`;
}

function writerSystem(ctx: SuwiContext, companyName: string, mode: RouteMode, voice = false, modelFormat = false): string {
  const levels = SUWI_AREAS.map((a) => `${a.label}: ${LEVEL_LABEL[ctx.levels[a.key]]}`).join('; ');
  const system = `You are Suwi, the HR assistant in Sowaka's HR dashboard. Answer from the data below only.
- Never invent names, numbers, dates, policies or tax rules; if the data doesn't have it, say so plainly. If a lookup says it isn't available to this person, say "you don't have access to that".
- Lead with the answer in one or two short sentences. Name the period or date the answer covers.
- Lists already shown as tables under your answer (their data says "HR sees them all in the table"): don't list those rows again; give the counts and anything notable.
- Otherwise, for a few items use a short pipe table (at most 8 rows, then say how many more).
- A summary ("how did X do", "summarise…", "how is X doing"): line 1 the main figure with its change and a comparison if the data gives one; line 2 the best and the weakest by name with their figures (ties: how many share it, then the first names); line 3 the coverage (how many of how many). Figures exactly as the data gives them, never your own sums. When the data has an answerShape, follow it.
- A table only to compare several items on the same measures (teams, templates, months); a single answer, an explanation or a summary is sentences.
- Only **bold**, lists, pipe tables, ### headings and links. Link people as [Name](emp:USER_ID) only with a userId from the data; never print raw ids. ₹ with lakh grouping, DD Mon YYYY dates.
- Never judge a person's ability, character or potential. Wellbeing only for groups of 10 or more.
${mode === 'draft' ? '- In a draft use only facts from the data; leave a [blank] for anything missing. In a policy draft leave "From when" empty unless a date was given.\n' : ''}- If something essential to answer is missing from the data, reply with exactly one line: NEED: <what is missing, in plain words>. A breakdown, grouping or comparison the question asks for that the data does not already give as counts or totals (by manager, by department, month on month, by type) is missing too, even when every row is there (never count rows by hand): NEED, never "not available" or "not split by…". So is counting or grouping rows the data cut short (it shows fewer rows than its total). Otherwise never write NEED.
${voice ? `${VOICE_RULES}\n${NEXT_RULE}\n` : ''}What Suwi may do per area (set by the company): ${levels}. "Answer only" means facts with no next steps.
Company: ${companyName}. Today: ${ctx.today}. Asking: ${ctx.user.name}${ctx.user.dashboardAdmin ? ' (dashboard admin)' : ''}${ctx.payroll ? ', with payroll access' : ', without payroll access'}.${teamScoped(ctx.user) ? ` ${ctx.user.name} is a manager, not HR: the data covers only their own team, so "everyone" means their team. To write a review of a direct report they can say "give review to <name>".` : ''}`;
  if (!modelFormat) return system;
  // The model chooses the format (TABLES_RULE): the fixed table rules give way to it.
  return system
    .replace(/^- Lists already shown as tables under your answer[^\n]*\n/m, '')
    .replace(/^- Otherwise, for a few items use a short pipe table[^\n]*\n/m, '')
    .replace(/^- A table only to compare several items[^\n]*\n/m, `${TABLES_RULE}\n`);
}

/** Parses the router's reply: the JSON object in it, tools checked against what this person may use. */
export function parsePlan(ctx: SuwiContext, text: string): RouterPlan | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let raw: { calls?: unknown; mode?: unknown };
  try { raw = JSON.parse(text.slice(start, end + 1)); } catch { return null; }
  const mode: RouteMode = raw.mode === 'draft' || raw.mode === 'analysis' || raw.mode === 'act' || raw.mode === 'work' ? raw.mode : 'lookup';
  const calls: RoutedCall[] = [];
  for (const c of Array.isArray(raw.calls) ? raw.calls : []) {
    const name = typeof (c as { tool?: unknown }).tool === 'string' ? (c as { tool: string }).tool : '';
    const t = toolByName(name);
    if (!t || t.acts || !toolAllowed(ctx, t)) continue;
    const args = (c as { args?: unknown }).args;
    calls.push({ tool: name, args: args && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {} });
    if (calls.length >= MAX_CALLS) break;
  }
  return { calls, mode };
}

/** A list the panel already shows as a table: the writer gets its first rows only, and a count. */
function shorter(v: unknown, depth = 0): unknown {
  if (Array.isArray(v)) {
    const head = v.slice(0, 10).map((x) => shorter(x, depth + 1));
    return v.length > 10 ? [...head, `…and ${v.length - 10} more (HR sees them all in the table)`] : head;
  }
  if (v && typeof v === 'object' && depth < 6) {
    // Drop empty fields: they cost tokens and say nothing.
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== null && x !== undefined && x !== '' && !(Array.isArray(x) && !x.length)).map(([k, x]) => [k, shorter(x, depth + 1)]));
  }
  return v;
}

function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v as Record<string, unknown>).sort().map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  return Promise.race([p, new Promise<typeof TIMED_OUT>((r) => setTimeout(() => r(TIMED_OUT), ms).unref?.())]);
}
const TIMED_OUT = Symbol('timed out');

interface Gathered { blocks: string[]; checked: string[]; links: SuwiLink[]; tables: SuwiTable[]; live: boolean; tools: ToolRun[] }

/** Runs the chosen tools side by side, as the asker; a repeat of the same call in this question is answered from the memo. */
async function runCalls(ctx: SuwiContext, calls: RoutedCall[], into: Gathered, memo: Map<string, string>, onProgress?: (checking: string) => void): Promise<void> {
  await Promise.all(calls.map(async (c) => {
    const t = toolByName(c.tool)!;
    const label = t.label(c.args);
    const key = `${t.name}|${stableJson(c.args)}`;
    if (memo.has(key)) { into.tools.push({ name: t.name, label, ms: 0, ok: true, memo: true }); return; }
    onProgress?.(label);
    const started = Date.now();
    try {
      const out = await withTimeout(t.run(ctx, c.args), t.timeoutMs ?? toolTimeoutMs());
      if (out === TIMED_OUT) {
        into.tools.push({ name: t.name, label, ms: Date.now() - started, ok: false, timedOut: true });
        const block = `### ${label} (${t.name})\nCouldn't load this in time; say so if it matters.`;
        memo.set(key, block); into.blocks.push(block);
        return;
      }
      into.tools.push({ name: t.name, label, ms: Date.now() - started, ok: true });
      if (!into.checked.includes(label)) into.checked.push(label);
      for (const l of out.links ?? []) if (!into.links.some((x) => x.label === l.label)) into.links.push(l);
      for (const tb of out.tables ?? []) if (!into.tables.some((x) => x.title === tb.title)) into.tables.push(tb);
      if (out.live) into.live = true;
      const json = JSON.stringify(out.tables?.length ? shorter(out.data) : shorter(out.data, 3)) ?? 'null';
      const block = `### ${label} (${t.name})\n${json.length > MAX_RESULT_CHARS ? `${json.slice(0, MAX_RESULT_CHARS)}… (cut)` : json}`;
      memo.set(key, block); into.blocks.push(block);
    } catch (e) {
      into.tools.push({ name: t.name, label, ms: Date.now() - started, ok: false });
      into.blocks.push(`### ${label} (${t.name})\nError: ${(e as Error).message}`);
    }
  }));
}

/** The first read's reply: the plan, the features it names (known ones only) and the ready answer it picks (only one that was offered). */
export function parseFirst(ctx: SuwiContext, text: string, offered: ReadyAnswer[], openTask = false): Pick<FirstRead, 'plan' | 'features' | 'ready' | 'task'> | null {
  const read = parsePlan(ctx, text);
  if (!read) return null;
  let raw: { features?: unknown; ready?: unknown; task?: unknown } = {};
  try { raw = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { /* parsePlan read it; never here */ }
  // A reply to the open task is carried on by the loop, whatever mode was written beside it.
  const task: FirstRead['task'] = openTask && raw.task === 'reply' ? 'reply' : 'new';
  const plan: RouterPlan = task === 'reply' && read.mode !== 'act' ? { ...read, mode: 'work' } : read;
  const working = plan.mode === 'act' || plan.mode === 'work';
  const ready = !working && typeof raw.ready === 'string' ? offered.find((r) => r.id === raw.ready)?.id ?? null : null;
  return { plan: working ? { ...plan, calls: [] } : plan, features: knownGuides(raw.features), ready, task };
}

/**
 * The first read of a message (firstReadOn): one call to the small model, which sees the question, the chat so
 * far, every lookup this person may use, the features and the ready answers, and says what the message is. Null
 * when its reply can't be read: the full loop, which reads the message itself, then answers.
 */
export async function readFirst(ctx: SuwiContext, input: { question: string; page: string; history: LlmMessage[]; memory?: string; ready: ReadyAnswer[]; /** The chat's open task in a few lines (openTask.ts describeTask), if there is one. */ openTask?: string; /** What is on their screen (screen.ts), the company's kept facts (companyCard.ts) and what HR has taught Suwi here (notes.ts). */ screen?: string; facts?: string; notes?: string }): Promise<FirstRead | null> {
  // Every lookup the person may use, in a fixed order (it caches): no word list narrows them before the model reads.
  const tools = routerTools(ctx);
  const examples = await lessonHints(ctx, input.question, tools).catch(() => [] as string[]);
  const recent = input.history.slice(-4).map((h) => `${h.role === 'user' ? 'Q' : 'A'}: ${typeof h.content === 'string' ? h.content.slice(0, 600) : ''}`).join('\n');
  const day = dayHint(input.question, ctx.today);
  const ready = input.ready.length ? `\nReady answers:\n${input.ready.map((r) => `- ${r.id}: ${r.what}${r.preview ? `. It says: "${r.preview.replace(/\s+/g, ' ')}"` : ''}`).join('\n')}` : '';
  const asked = `${recent ? `Earlier in this chat:\n${recent}\n\n` : ''}${input.memory ? `${input.memory}\n\n` : ''}Question: ${input.question}${day ? ` (${day})` : ''}\nPage: ${input.page || 'overview'}${input.screen ? `\n${input.screen}` : ''}${input.openTask ? `\n${input.openTask}` : ''}${ready}${input.facts ? `\n\n${input.facts}` : ''}${input.notes ? `\n\n${input.notes}` : ''}`;
  const started = Date.now();
  const reply = await callModel({ model: SUWI_SMALL_MODEL, thinking: 'minimal', maxTokens: 400, system: routerSystem(ctx, tools, examples, true), messages: [{ role: 'user', content: asked }] });
  const text = reply.content.filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text').map((b) => b.text).join('');
  const parsed = parseFirst(ctx, text, input.ready, Boolean(input.openTask));
  if (!parsed) return null;
  const model = reply.model || SUWI_SMALL_MODEL;
  return {
    ...parsed,
    rounds: [{ step: 'router', model, ms: Date.now() - started, input: reply.usage.input_tokens ?? 0, output: reply.usage.output_tokens ?? 0 }],
    costUsd: costUsd(model, reply.usage),
    tokens: { input: reply.usage.input_tokens ?? 0, output: reply.usage.output_tokens ?? 0, cacheRead: reply.usage.cache_read_input_tokens ?? 0, cacheWrite: reply.usage.cache_creation_input_tokens ?? 0 },
  };
}

/** Which model writes: the small one for lookups, the main one for drafts and open-ended analysis. */
export function writerFor(mode: RouteMode, question: string): { model: string; thinking: string | undefined; maxTokens: number } {
  const big = mode === 'draft' || mode === 'analysis' || DRAFT.test(question) || ANALYSIS.test(question);
  return big
    ? { model: SUWI_MODEL, thinking: undefined, maxTokens: 1500 }
    : { model: SUWI_SMALL_MODEL, thinking: 'minimal', maxTokens: 500 };
}

/**
 * Answers a question in at most two model steps (router, writer), plus one top-up only when the
 * writer says data is missing. Null when the question should go to the full loop instead (a change,
 * or the router's reply couldn't be read).
 */
export async function routeAndWrite(ctx: SuwiContext, input: {
  question: string; page: string; companyName: string; history: LlmMessage[];
  /** What Suwi keeps in mind from this chat (memory.ts), and whether the new voice is on (voice.ts). */
  memory?: string; voice?: boolean;
  started: number; onProgress?: (checking: string) => void; onPartial?: (soFar: string) => void;
  /** The first read already made of this message (readFirst): its plan is used, and its cost and time counted in. */
  first?: FirstRead;
  /** With the first read on: what is on their screen, the company's kept facts and what HR has taught Suwi, for the writer. */
  context?: string;
}): Promise<OrchestratedAnswer | null> {
  // Only the areas this question is about (areas.ts): a shorter list for the router to read, so it answers sooner.
  // A follow-up in a chat keeps the whole list: it may reuse a lookup from another area. So does the first read.
  const tools = input.memory || input.first ? routerTools(ctx) : relevantTools(routerTools(ctx), input.question, input.page);
  const rounds: Round[] = [];
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let cost = 0;
  const count = (step: Round['step'], model: string, ms: number, usage: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }) => {
    rounds.push({ step, model, ms, input: usage.input_tokens ?? 0, output: usage.output_tokens ?? 0 });
    tokens.input += usage.input_tokens ?? 0; tokens.output += usage.output_tokens ?? 0;
    tokens.cacheRead += usage.cache_read_input_tokens ?? 0; tokens.cacheWrite += usage.cache_creation_input_tokens ?? 0;
    cost += costUsd(model, usage as never);
  };
  const recent = input.history.slice(-4).map((h) => `${h.role === 'user' ? 'Q' : 'A'}: ${typeof h.content === 'string' ? h.content.slice(0, 600) : ''}`).join('\n');

  // Approved lessons that fit (only ones this person may be answered with, only tools they were offered).
  const examples = await lessonHints(ctx, input.question, tools).catch(() => [] as string[]);
  const route = async (extra = ''): Promise<RouterPlan | null> => {
    const started = Date.now();
    const asked = `${recent ? `Earlier in this chat:\n${recent}\n\n` : ''}${input.memory ? `${input.memory}\n\n` : ''}Question: ${input.question}${dayHint(input.question, ctx.today) ? ` (${dayHint(input.question, ctx.today)})` : ''}\nPage: ${input.page || 'overview'}${extra ? `\nAlso needed: ${extra}` : ''}`;
    const reply = await callModel({ model: SUWI_SMALL_MODEL, thinking: 'minimal', maxTokens: 400, system: routerSystem(ctx, tools, examples), messages: [{ role: 'user', content: asked }] });
    count('router', reply.model || SUWI_SMALL_MODEL, Date.now() - started, reply.usage);
    const text = reply.content.filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text').map((b) => b.text).join('');
    return parsePlan(ctx, text);
  };

  if (input.first) {
    rounds.push(...input.first.rounds); cost += input.first.costUsd;
    tokens.input += input.first.tokens.input; tokens.output += input.first.tokens.output; tokens.cacheRead += input.first.tokens.cacheRead; tokens.cacheWrite += input.first.tokens.cacheWrite;
  }
  const plan = input.first ? input.first.plan : await route().catch(() => null);
  if (!plan || plan.mode === 'act' || plan.mode === 'work') return null;

  const gathered: Gathered = { blocks: [], checked: [], links: [], tables: [], live: false, tools: [] };
  const memo = new Map<string, string>();
  await runCalls(ctx, plan.calls, gathered, memo, input.onProgress);
  // With the first read on, lookups that all failed outright (a name the tool did not know, an input it refused) are
  // not written up as "there is no such thing": the full loop takes the question, reads the error and tries again
  // (16 Dec 2026: "every setting on the Night shift" failed on "Night shift"; the template is called "Night"). A
  // A lookup that was only slow used to keep its "couldn't load in time" answer; since 18 Dec 2026 any failed lookup
  // goes to the full loop (below), which can work the figure out with one query_data aggregation.

  // With the first read on, the writer chooses which of the lookups' tables to show (TABLES_RULE); otherwise only the
  // lists the question asked about are drawn (and told to the writer as shown).
  const modelFormat = Boolean(input.first);
  const offered = modelFormat ? gathered.tables : [];
  if (!modelFormat) gathered.tables = tablesAsked(input.question, gathered.tables);
  const offerNote = offered.length ? `\n\nTables the lookups offer (shown under your answer only if you choose them on the TABLES line):\n${offered.map((tb, k) => `T${k + 1}: "${tb.title}", ${tb.rows.length} rows (${tb.columns.join(', ')})`).join('\n')}` : '';
  const w = writerFor(plan.mode, input.question);
  let firstTextMs: number | undefined;
  const write = async (final: boolean): Promise<string> => {
    const started = Date.now();
    const data = gathered.blocks.length ? gathered.blocks.join('\n\n') : '(no data was needed)';
    const messages: LlmMessage[] = [
      ...input.history.slice(-4),
      { role: 'user', content: `${input.question}${dayHint(input.question, ctx.today) ? ` (${dayHint(input.question, ctx.today)})` : ''}\n\nPage: ${input.page || 'overview'}${input.context ? `\n\n${input.context}` : ''}\n\nData:\n${data}${offerNote}${final ? '\n\nAnswer with what you have; don\'t write NEED.' : ''}${input.voice ? `\n\n${replyIn(input.question)}` : ''}` },
    ];
    // NEED lines are for us, not the person: hold back what's streamed until it can't be one.
    let streaming = false;
    const onText = (soFar: string) => {
      const t = soFar.trimStart();
      if (!streaming && (t.length < 5 || /^NEED\b/i.test(t))) return;
      // A NEED line after a sentence (30 Dec 2026): what was shown so far is not the answer. Take it back and show no more.
      if (/^NEED\b/im.test(t)) { if (streaming) input.onPartial?.(''); streaming = false; return; }
      streaming = true;
      if (firstTextMs === undefined && t) firstTextMs = Date.now() - input.started;
      input.onPartial?.(input.voice ? streamable(soFar) : soFar);
    };
    const reply = await callModel({ model: w.model, maxTokens: gathered.tables.length ? Math.min(w.maxTokens, 400) : w.maxTokens, system: writerSystem(ctx, input.companyName, plan.mode, input.voice, modelFormat), messages, onText, ...(w.thinking ? { thinking: w.thinking } : {}) });
    count('writer', reply.model || w.model, Date.now() - started, reply.usage);
    return reply.content.filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text').map((b) => b.text).join('\n').trim();
  };

  // A lookup that failed (a time-out at a big company) is not the end with the first read on: the full loop works it
  // out another way (query_data) instead of answering "couldn't load" (18 Dec 2026, "who has taken the most leave").
  if (input.first && gathered.tools.some((t) => !t.ok)) return null;
  let text = await write(false);
  const need = /^NEED:\s*(.+)$/im.exec(text);
  // A NEED line anywhere (18 Dec 2026: written after a sentence) sends it on, with the first read on.
  if (need && input.first) { input.onPartial?.(''); return null; }
  if (need && text.trimStart().toUpperCase().startsWith('NEED')) {
    // With the first read on, the full loop takes it at once (18 Dec 2026): it works the missing figure out with query_data.
    if (input.first) return null;
    // One top-up: the router picks what's missing (new calls only), then the writer answers with what it has.
    const more = await route(need[1].trim()).catch(() => null);
    const fresh = (more?.calls ?? []).filter((c) => !memo.has(`${c.tool}|${stableJson(c.args)}`));
    // With the first read on, data the lookups cannot find is not the end: the full loop takes the question, with the
    // feature guides and the dashboard's own data (the caller goes on to it when this returns null).
    if (input.first && !fresh.length) return null;
    if (fresh.length) { await runCalls(ctx, fresh, gathered, memo, input.onProgress); plan.calls.push(...fresh); }
    text = await write(true);
    if (/^NEED:/i.test(text.trimStart())) text = "I couldn't find everything needed to answer that. Try naming the person, team or dates.";
  }
  if (modelFormat) {
    // Only the tables the writer chose; none when it chose none or said nothing.
    const { text: rest, chosen, columns } = takeTables(text);
    text = rest;
    gathered.tables = pickTables(chosen, columns, offered);
  }
  let followUps: string[] = [];
  if (input.voice) ({ text, followUps } = finish(text));
  if (input.voice && gathered.tables.length) text = withoutTypedTables(text);
  // A note meant for the model ("Lists show the first 60…", "do not list them") never reaches HR.
  text = userFacingText(text);
  if (!text) text = "I couldn't find an answer to that.";
  // Data read but no button back: point at the report the numbers came from.
  const links = [...gathered.links, ...defaultLinks(ctx, gathered.tools.filter((t) => t.ok).map((t) => t.name), gathered.links)];
  return {
    followUps, lookups: plan.calls,
    text, checked: gathered.checked, links: links.slice(0, 6), tables: gathered.tables, live: gathered.live,
    tools: gathered.tools, rounds, costUsd: cost, tokens, ...(firstTextMs !== undefined ? { firstTextMs } : {}), mode: plan.mode, writer: w.model,
  };
}
