/**
 * One question to Suwi: build the instructions and the tools this person may
 * use, let Claude ask for data (tool calls run here, as the asker), and return
 * the answer with what was checked, buttons to open the records, and any
 * prepared action. Every question is written to the audit log.
 */
import { companies, users } from '../config/db';
import { asLlmTool, contextFor, defaultLinks, notifyActionsOn, payActionsOn, teamScoped, SUWI_AREAS, SuwiArea, SuwiContext, SuwiLink, SuwiTable, SuwiTool, str, toolByName, toolAllowed, toolsFor } from './tools';
import { instantAnswer, InstantAnswer } from './instant';
import { keepAttention, Plan, planFor, preparedAttention, runPlan } from './planner';
import { asksForChange, canAct, FirstRead, firstReadOn, readFirst, ReadyAnswer, routeAndWrite, saysCant } from './orchestrator';
import { GENERAL_TOOLS, guideByKey, guideIndex, renderGuide, toolsOfGuides } from './guides';
import { AskChoice, blockerOf, choicesOf, describeTask, dropTask, loadTask, OpenAsk, saveTask } from './openTask';
import { companyCard } from './companyCard';
import { screenNote } from './screen';
import { notesBlock } from './notes';
import { lessonHints } from './lessons';
import { hashOf, keptGet, keptSet, normalQuestion, suwiVersion } from './kept';
import { callModel, ContentBlock, costUsd, LlmMessage, SuwiLlmError, SUWI_MODEL } from './llm';
import { auditCol, LEVEL_LABEL, settingsFor, spentThisMonthUsd } from './store';
import { cancelProposal, getProposal } from './proposals';
import { User } from '../models/user.model';
import './registry';
import { describeSheet, lastSheet, parseSheet, rememberSheet } from './sheet';
import { reviewChat } from './reviewChat';
import { ObjectId } from 'mongodb';
import { FIXED_FOLLOW_UPS, finish, NEXT_RULE, pickTables, replyIn, replyLanguage, streamable, TABLES_RULE, takeTables, voiceOn, VOICE_RULES, withoutTypedTables, dayHint } from './voice';
import { describeMemory, peopleIn, recall, remember } from './memory';
import { lessonInstant } from './lessons';

/** The full loop (changes, files, sheets) gets this many model rounds; everything else takes at most two steps (orchestrator.ts). */
const MAX_ROUNDS = 5;
/**
 * With the first read on (orchestrator.ts firstReadOn) the loop works a request out step by step (open a guide,
 * read the thing, prepare the change), so it gets more rounds.
 */
const MAX_ROUNDS_WORKING = 12;
/** How many feature guides are given in full with the request; any other is opened with feature_guide. */
const GUIDES_GIVEN = 2;
/** HR said the change is for all of them: several cards of one kind are then what was asked for. */
const ALL_OF_THEM = /\b(all|every|each|both|everyone|everybody|whole|entire|sab|sabhi|sabko|saare|sare|sari|har)\b/i;
/** What a fanned-out change was aimed at, by the input that differed: for the question's wording. */
const WHICH: Record<string, string> = { template: 'template', shift: 'shift', person: 'person', userId: 'person', employee: 'person', name: 'one', department: 'department', location: 'location', type: 'type', leaveType: 'leave type', code: 'template' };

/**
 * The same change prepared for several things HR never named ("Change the grace period to 7 minutes" → a card for
 * each of the company's seven shift templates, 16 Dec 2026). Suwi must ask which, not pick all. Found here in code:
 * two or more calls of one change tool in a step, differing in one text input, none of whose values HR has said,
 * and no "all / every / both" in what HR said. Returns the question to ask in their place, or null.
 */
function fannedOut(calls: { id: string; name: string; input?: Record<string, unknown> }[], said: string): { ids: Set<string>; prompt: string; choices: AskChoice[] } | null {
  const text = said.toLowerCase();
  if (ALL_OF_THEM.test(text)) return null;
  const byTool = new Map<string, typeof calls>();
  for (const c of calls) { const t = toolByName(c.name); if (t?.acts) byTool.set(c.name, [...(byTool.get(c.name) ?? []), c]); }
  for (const group of byTool.values()) {
    if (group.length < 2) continue;
    const keys = Object.keys(group[0].input ?? {}).filter((k) => group.every((c) => typeof c.input?.[k] === 'string' && (c.input[k] as string).trim().length >= 2) && new Set(group.map((c) => (c.input![k] as string).trim().toLowerCase())).size === group.length);
    const key = keys.find((k) => WHICH[k]) ?? keys[0];
    if (!key) continue;
    const targets = group.map((c) => (c.input![key] as string).trim());
    if (targets.some((v) => text.includes(v.toLowerCase()))) continue;
    const noun = WHICH[key] ?? 'one';
    return {
      ids: new Set(group.map((c) => c.id)),
      prompt: `Which ${noun}? There are ${targets.length}.`,
      choices: [...targets.slice(0, 7).map((v, k) => ({ id: `choice-${k + 1}`, label: v.slice(0, 60) })), { id: 'all', label: `All ${targets.length}` }],
    };
  }
  return null;
}

/** The inputs that say WHAT a change is for: a template, a shift, a person. Ids are not here (a name resolves to them). */
const TARGET_KEYS = ['template', 'shift', 'fromTemplate', 'copyFrom', 'person', 'employee'];
const PLAIN_WORDS = new Set(['the', 'shift', 'shifts', 'template', 'templates', 'team', 'and', 'for', 'new']);

/**
 * A change aimed at something HR never named: the model chose the target itself ("Change the late grace period to
 * 15 minutes…" → a card for the Default template, 16 Dec 2026). Found in code: a target input whose value, and
 * every distinctive word of it, is absent from all that HR said, saw on screen, was taught or was offered as a
 * choice. The call is refused once, and the model must either ask, or call again saying in `_because` how HR
 * identified it ("the Default", "the only one", "they wrote 'genral'"). Returns the input and its value, or null.
 */
function unnamedTarget(input: Record<string, unknown>, known: string): { key: string; value: string } | null {
  if (typeof input._because === 'string' && input._because.trim().length >= 4) return null;
  const text = known.toLowerCase();
  for (const key of TARGET_KEYS) {
    const value = typeof input[key] === 'string' ? (input[key] as string).trim() : '';
    if (value.length < 2) continue;
    const v = value.toLowerCase();
    if (text.includes(v)) continue;
    const words = v.split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !PLAIN_WORDS.has(w));
    if (words.some((w) => text.includes(w))) continue;
    return { key, value };
  }
  return null;
}

/**
 * A question to HR that is not fit to ask as it stands (16 Dec 2026, Maxima: "Which shift template are the two people
 * on, and who are they?", two things at once and no templates to tap): two questions in one, or a "which…" with no
 * choices although lookups were made. The model is sent back once to ask it properly. Returns what is wrong, or null.
 */
function badAsk(question: string, choices: AskChoice[], lookedUp: boolean): string | null {
  if ((question.match(/\?/g)?.length ?? 0) > 1 || /,?\s+(and|aur)\s+(who|whom|which|what|when|where|how|kaun|kis|kya|kab)\b/i.test(question)) return 'Not asked: that is two questions in one. Ask only the first thing you need (what the change is for comes first); the next question comes after their answer.';
  if (!choices.length && lookedUp && /\b(which|kaun ?s[aie]|kis)\b/i.test(question)) return 'Not asked: a "which" question needs the real options as choices (id and label each), from what you looked up. Look them up first if you have not.';
  return null;
}

/**
 * Something new being created under a name HR never gave (16 Dec 2026, Maxima: "make a copy of general template…" →
 * "General - 8 Casual Leave per year", made up). Found in code: a create or copy whose `name` HR has not typed and
 * was not offered. HR is asked what to call it, with the made-up name as the one choice to tap.
 */
function unnamedNewName(calls: { id: string; name: string; input?: Record<string, unknown> }[], known: string): { id: string; prompt: string; suggestion: string } | null {
  const text = known.toLowerCase().replace(/\s+/g, ' ');
  for (const c of calls) {
    const t = toolByName(c.name);
    const input = c.input ?? {};
    const from = typeof input.copyFrom === 'string' ? input.copyFrom : typeof input.duplicateOf === 'string' ? input.duplicateOf : '';
    if (!t?.acts || !(c.name.includes('create') || from)) continue;
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (name.length < 2 || (typeof input._because === 'string' && input._because.trim().length >= 4)) continue;
    if (text.includes(name.toLowerCase().replace(/\s+/g, ' '))) continue;
    return { id: c.id, prompt: from ? `What should the copy of ${from.trim()} be called?` : 'What should it be called?', suggestion: name.slice(0, 60) };
  }
  return null;
}

/** The kinds of template the dashboard has, as people name them. */
const TEMPLATE_KINDS: [RegExp, string][] = [
  [/\bpaid days templates?\b/i, 'paid days templates'],
  [/\b(salary|payroll|pay|ctc) (templates?|structures?)\b/i, 'salary templates'],
  [/\bkpi templates?\b/i, 'KPI templates'],
  [/\bovertime templates?\b/i, 'overtime templates'],
  [/\b(offer|letter) templates?\b/i, 'letter templates'],
  [/\b(onboarding|offboarding|journey|lifecycle) templates?\b/i, 'lifecycle templates'],
  [/\bshift templates?\b/i, 'shift templates'],
];
/**
 * A follow-up that says only "template" ("shift the 4 employees on the second template to the first one" after
 * "which payroll template has most employees", 15 Dec 2026: read as shift templates) is told which kind the chat
 * has been about: the latest earlier message that names one. Nothing when the question names its own kind.
 */
export function templateKindHint(question: string, history: unknown[]): string {
  if (!/\btemplates?\b/i.test(question) || TEMPLATE_KINDS.some(([re]) => re.test(question))) return '';
  for (const h of history.slice(-6).reverse()) {
    const text = typeof (h as { content?: unknown })?.content === 'string' ? (h as { content: string }).content : '';
    const hit = TEMPLATE_KINDS.find(([re]) => re.test(text));
    if (hit) return `"template" here means the ${hit[1]} this chat has been about, not another kind`;
  }
  return '';
}
/** Words that point at something said before: "them", "those 4 people", "the 2nd template", "same", "above". */
const REFERS_BACK = /\b(them|those|these|they|their|it|that one|same|above|previous|earlier|other one|both|rest|\d+(st|nd|rd|th)|first|second|third|last one|the \d+ (people|employees|of them))\b|\b(unhe|unko|inhe|inko|wahi|wohi)\b/i;
const MAX_RESULT_CHARS = 14_000;

export interface SuwiAnswer {
  text: string;
  checked: string[];
  links: SuwiLink[];
  proposals: Awaited<ReturnType<typeof getProposal>>[];
  costUsd: number;
  /** Lists the panel draws as tables under the text (from the tools' data, never written by the model). */
  tables?: SuwiTable[];
  /** How it was answered: from the kept data with no model, the model, a kept answer to the same question, the planner (its checks + one short write), or an answer prepared ahead. */
  path?: SuwiPath;
  /** Questions the panel offers as buttons next (the new voice, voice.ts). */
  followUps?: string[];
  /** This answer's row in Suwi's activity, for 👍 / 👎 (POST /suwi/feedback). */
  id?: string;
  /**
   * With the first read on, what kind of message this is: a question Suwi stopped to ask (`ask` has its choices), a
   * preview (cards waiting for Confirm), or an answer. The panel draws each its own way.
   */
  kind?: 'question' | 'preview' | 'answer';
  /** The question asked: tapping a choice sends its id back with the reply ({ choice: { askId, id } }). */
  ask?: { id: string; prompt: string; choices: AskChoice[] };
}

/** 'lesson': a fixed reply from a lesson HR approved (lessons.ts), no model. */
export type SuwiPath = 'instant' | 'model' | 'cache' | 'planner' | 'prepared' | 'router' | 'lesson';

/** How a question is asked: `prepare` makes an answer ahead (prepared.ts). */
export interface AskOpts {
  prepare?: boolean;
  /** The asker's own sign-in header, from their dashboard request: dashboard_api reads the dashboard's data with it. */
  apiAuth?: string;
}

/** What the audit row records about how long a question took. */
interface Timing { path: SuwiPath; totalMs: number; firstTextMs?: number; rounds?: { ms: number; input: number; output: number; model?: string; step?: string }[]; live?: boolean; writer?: string; mode?: string }
/** What the first read made of a message, kept on its activity row so a wrong answer can be traced to the decision behind it. */
const readNote = (r: FirstRead | null) => (r ? { read: { mode: r.plan.mode, features: r.features, ready: r.ready } } : {});

/** A kept answer lives this long; one that read today's attendance (punches change it with no write hook) a minute. */
const ANSWER_TTL_S = 10 * 60;
const LIVE_ANSWER_TTL_S = 60;

import { MAX_TOOLS, relevantTools } from './areas';
import { tablesAsked } from './tableFocus';

/** A list the panel already shows as a table: the model gets its first rows only, and a count. */
function shorterForModel(v: unknown, depth = 0): unknown {
  if (Array.isArray(v)) {
    const head = v.slice(0, 10).map((x) => shorterForModel(x, depth + 1));
    return v.length > 10 ? [...head, `…and ${v.length - 10} more (HR sees them all in the table)`] : head;
  }
  if (v && typeof v === 'object' && depth < 6) return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, shorterForModel(x, depth + 1)]));
  return v;
}

/** JSON with keys in a fixed order, so the same inputs make the same memo key. */
function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v as Record<string, unknown>).sort().map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

function istToday(): string {
  return new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
}

/**
 * Changes switched off for this company (30 Nov 2026: "can you do it for me?" about revising a salary ran out of steps
 * hunting for a tool that is off). Told up front so the answer is one line: it's off for Suwi here, and where to do it.
 */
function switchedOff(ctx: SuwiContext): string {
  const off: string[] = [];
  if (ctx.payroll && !payActionsOn(ctx.org)) off.push('anything that changes one person\'s pay (a salary or CTC revision, salary template, bank/PAN/UAN details, salary holds, HR loss-of-pay days); payroll runs themselves are NOT off: create, calculate and submit a run with prepare_payroll_run / prepare_run_step, as a card HR confirms');
  if (!notifyActionsOn(ctx.org)) off.push('sending notifications, emails or announcements');
  if (!off.length) return '';
  return `\n- Switched off for Suwi at this company, so you cannot prepare them: ${off.join('; ')}. When asked to do one, don't search for a way: say in one line that Suwi can't make that change here yet, then give the exact place to do it (dashboard_help) with its link, and offer what you can do (e.g. show the current numbers).`;
}

/** The last round's nudge: no more lookups, answer with what was found (30 Nov 2026: answers ran out of rounds empty). */
function lastWithNote(m: LlmMessage): LlmMessage {
  const note = 'No more lookups now: answer with what you have found so far. If the request can\'t be done, say so in one line and where to do it.';
  if (typeof m.content === 'string') return { ...m, content: `${m.content}\n\n[${note}]` };
  return { ...m, content: [...m.content, { type: 'text', text: note }] as typeof m.content };
}

/**
 * With the first read on: how Sowaka is laid out, and that a request is worked out from the tools there are. Fixed
 * text (it caches); the guides a request needs come with the request itself.
 */
const WORKING_RULES = `
How Sowaka is laid out, one guide per feature (the guides this request most likely needs come with it; open any other with feature_guide):
${guideIndex()}
- Work a request out from what you have. Few requests have a tool made for them: most are two or three steps with tools you do have. "Duplicate X" is read X, then create a new one from what you read. "Move these people" is find them, then one bulk change. "Same as Y" is read Y, then apply it. A guide's recipes show the steps.
- Before you say something can't be done, read the guide of the feature it belongs to and look for a recipe, a tool or dashboard data that gets there. Say you can't only when the guide shows no way, and then say where on the dashboard it is done.
- dashboard_api reads any of the dashboard's own data (each guide lists its paths) when no other tool returns what you need. It never changes anything. Prefer a named tool when one fits.
- query_data works a figure out from the company's data itself: any grouping, average, count, comparison or list across any of its fields (by manager, by department, month on month, who and how many). When the answer needs a figure or a breakdown no tool gives, work it out with query_data: look at the rows, query again to check or go deeper, then answer. Never say a figure or a breakdown is "not available" or "not split by…" before you have tried query_data.
- You may take several steps: use each result to decide the next. Don't ask HR for something you can look up, and don't stop to ask before a step that only reads.
- Read first, then change: never call a prepare_ tool in the same step as a lookup whose result it needs. Look up, read the result, then prepare the change with the values you read. A value you have not read is never guessed.
- Settle what a change is for before anything else: when HR has not said which template, person or record, and there is more than one it could be, that is the first question, before any other.
- When a value a change needs was not given and you cannot look it up, when a lookup returns several matches, or when the request could mean two things: call ask_user with ONE short question and the real choices. Never pick for HR. Everything they already said is kept while you wait; when they answer, carry on with it, and if the answer changes something they said earlier, the new value wins.
- A message with several jobs: do them in order, one card per change. If one of them needs an answer from HR, finish the jobs before it, ask, and carry on with the rest after the answer. A job that needs an earlier card confirmed first (it uses what that card creates, like moving people to a template not made yet) waits: end with one short line saying what comes next, exactly like "After you confirm, I'll move the 3 people on Auto to Field.", with no reason why, and when HR comes back after confirming, do it. Never drop a job without saying so. Don't try a step you know must wait.
- "Template" with no kind said, and nothing in this chat that settles it (shift, salary, paid days, overtime, KPI, onboarding, letter): ask which kind with ask_user, the kinds as choices. Never assume one.
- When nothing needs changing (it is already so), say that in one line and stop; don't ask what else to change.
- With the request you may be given what is on HR's screen, facts kept about this company, and what HR here has taught you. A person on screen is who "he", "she" or "this employee" means. A kept fact needs no lookup. What HR taught you outranks your own reading.
- When HR corrects you, or tells you what a word means here, how things are done or how they want answers ("no, GM shift means General", "that was wrong", "from now on…", "remember…", "always show…"): put the answer right, and prepare prepare_suwi_note with the lesson in one plain sentence and its kind (term, rule, correction, preference) so it is kept. A preference about how they like answers is for them only unless they say everyone. When it changes something already taught, pass replaces with the older note's id (suwi_notes). "Forget that": suwi_notes for its id, then prepare_forget_suwi_note. Never note a person's details, pay or HR figures.
- Write like a colleague on chat: one or two short lines. After a card: one line naming what is ready, like "Evening is ready as a copy of General." Never describe what is on the card, never say nothing is saved until Confirm (the card says both), never repeat the request back, never offer more help. A fact they asked for: the fact, in one line.
`;

function instructions(ctx: SuwiContext, companyName: string, page: string, budget: { spentUsd: number; monthlyUsd: number }, voice = false, working = false): string {
  const levels = SUWI_AREAS.map((a) => `- ${a.label} (${a.covers}): ${LEVEL_LABEL[ctx.levels[a.key]]}`).join('\n');
  // The fixed part first and identical for everyone, so the provider's prompt cache hits; what changes per question goes last.
  const system = `You are Suwi, the HR assistant inside Sowaka's HR dashboard. You help HR and managers understand and act on their people data.

How you work:
- Be quick: ask for everything you need in ONE turn (several tools at once run side by side), and never call a tool twice with the same inputs in one question. For one day's attendance (who is on leave, absent, late or not in today) one attendance_summary call with from = to = that day is enough.
- You can only see Sowaka's data through your tools, and only what this person is allowed to see. Never guess or invent names, numbers, dates, policies or tax rules. If a tool returns nothing, say so plainly. If something is outside this person's access, say "you don't have access to that" without hinting at what it contains.
- Numbers come from the tools; don't do your own arithmetic on pay or tax beyond simple counts. A count of people or items is the tool's own total/count field, never your count of the rows you were shown (rows are capped). Narrow with the tool's filters (dates, department, status) instead of reading a whole list and picking from it.
- The person may attach a file to a message: an image (a screenshot, say of an error) or a spreadsheet, given to you as CSV. Read it as part of their request, e.g. a list of employees to act on; match its people to Sowaka's through your tools by employee ID or name, and say which rows you couldn't match and why. A file is not a source of truth about Sowaka's data: check what it claims with your tools.
- In drafts (reviews, letters, posts, policies) use only facts a tool gave you. Where a fact is missing, leave a [blank] in square brackets for HR to fill; never make up work, events, results or scores.
- In a policy draft, leave "From when" empty unless HR gave a date.
- To approve or decline pending requests use ONE card for all of them: prepare_decide_leave (leave), prepare_decide_correction (attendance corrections, checkins true for out-of-location check-ins), prepare_cancel_leave (HR cancels a leave, or answers an employee's cancellation request). Take ids from pending_requests or pick by names, olderThanDays or all.
- Name the period or date range every answer covers.
- Never judge a person's ability, character or potential, and don't make decisions about people. Wellbeing or sentiment only for groups of 10 or more.
- Never hide or remove reported content; moderation is a human decision.
- Answer in short, plain sentences. Lead with the answer in one or two sentences. If listing people or items, use a short markdown table (at most 8 rows, then say how many more). End with the next step, if there is one.
- A summary ("how did X do", "summarise…", "how is X doing"): line 1 the main figure with its change and a comparison if the data gives one; line 2 the best and the weakest by name with their figures (ties: how many share it, then the first names); line 3 the coverage (how many of how many). Figures exactly as the data gives them, never your own sums. When the data has an answerShape, follow it.
- A table only to compare several items on the same measures (teams, templates, months); a single answer, an explanation or a summary is sentences.
- Some tools come with their lists already shown to HR as tables under your answer (their data says "HR sees them all in the table"). Then do NOT list those people or rows again: write one or two sentences with the counts and anything notable, and stop.
- Formatting: only **bold**, bullet or numbered lists, pipe tables, ### headings and links. No LaTeX or math notation, no --- lines, no *italics*. Write sums in words ("₹30,000 basic plus ₹12,000 HRA").
- Link people as [Name](emp:USER_ID) only when a tool gave that person's userId; otherwise write the name as plain text. Never make up an id. Don't print raw ids.
- Indian formats: ₹ with lakh grouping, DD Mon YYYY dates.

${working ? WORKING_RULES : ''}
What you may do in each area (set by the company in Settings → Suwi):
${levels}
- "Answer only": give facts, no next steps.
- "Suggest": you may also point to the next step and where to do it.
- "Act after you confirm": when asked to change something, use the matching prepare_ tool. It does NOT change anything; it shows HR a "What will happen" card with Confirm. Never say a change is done: say it's ready for them to confirm. If no prepare_ tool fits, explain where they can do it in the dashboard.
- A holiday for everyone (or a location) is prepare_add_holiday (Holiday Bank; prepare_remove_holiday, holiday_bank to list), not day marks; a leave type's yearly total for one person is prepare_set_leave_total; new department or designation names are prepare_add_department_or_designation.
- The same change for two or more people is ONE call to a bulk tool, never one prepare_ call per person: prepare_bulk_mark_day for attendance marks (it can pick people by what their day was on another date, e.g. everyone present on 10 Nov), prepare_bulk_assign for assigning shifts, managers, departments and templates.
- Call a prepare_ tool once per change, with your best reading of the request. Never prepare alternatives; if the request could mean something else, prepare your best reading and mention the other reading in your answer.
- A short follow-up ("use default then", "make it Anshul", "same for Sales", "only 27th then") redoes the last request in this chat with just that changed: same tool, same kind of thing (a shift stays a shift), same people. Attendance over several days is one prepare_bulk_mark_day call with date + to; "except X" is exceptDepartment or exceptNames.
- Never say a month, run or record is closed, locked or missing unless a tool you called in this chat said so.
- A template, leave type, department or person they named that does not exist: ask which one, giving the real names; never act on a different one.

If asked what you can do, describe your areas briefly with two or three example questions.
${voice ? `\n${VOICE_RULES}\n${NEXT_RULE}\n` : ''}
This question:
- Company: ${companyName}
- Today: ${ctx.today} (India time)
- Asking: ${ctx.user.name}${ctx.user.dashboardAdmin ? ', a dashboard admin' : ''}${ctx.payroll ? ', with payroll access' : ', without payroll access'}${teamScoped(ctx.user) ? `\n- ${ctx.user.name} is a MANAGER, not HR: they see only their own team (everyone below them in the reporting line), and your tools return only those people. Never answer about anyone else. To write a review of one of their direct reports, tell them to say "give review to <name>" (or just "fill feedback") and Suwi will take them through each KPI; they can also paste every score and comment in one message. They may see and decide their team's leave, attendance corrections and out-of-location check-ins, and cancel their team's leave (never their own requests); overtime is decided on the Overtime page, not through you.` : ''}
- Page: ${page || 'overview'}${switchedOff(ctx)}${ctx.sheet ? `\n- Sheet loaded: ${describeSheet(ctx.sheet)}. To assign to the people in it, call prepare_bulk_assign with fromSheet: true; never copy IDs out of it. When the sheet has a column for what is being assigned, leave value empty and each row's own value is used (one card per value). Rows that can't be matched come back as skipped with their row number: tell HR each one. To ADD or UPDATE the employees in it ("add these", "upload this", "import"): prepare_people_import; leave balances: prepare_leave_balance_import. The sheet may be in any layout or wording: the tools convert it, and you pass mapping for a column they left unread that clearly holds a field. Never ask HR to rename columns, reformat the file or use a template. When a tool result has "say", your reply is exactly that text.${ctx.sheetNote ?? ''}` : ''}${ctx.sheet?.salaryRegister ? `\n- The sheet is a SALARY REGISTER. Salary templates or salaries from it: salary_register_plan, then prepare_salary_register_setup (one card for the components, templates and everyone's salary; never one card per person or per template). Running its month: prepare_register_run. Whether a run matches it: payroll_register_check. Never read out anyone's pay.` : ''}${page.startsWith('bulk') ? `
- HR opened Bulk assign: use prepare_bulk_assign for any "assign X to Y" request, one card per thing assigned. If they attached a sheet, pass every Employee ID in it. If they haven't said what or who, ask in one short question.` : ''}${ctx.user.dashboardAdmin ? `
- Suwi budget this month: $${budget.spentUsd.toFixed(2)} of $${budget.monthlyUsd} used (only dashboard admins are told this)` : ''}`;
  if (!working) return system;
  // With the first read on, the model chooses the format (TABLES_RULE): the fixed table rules give way to it.
  return system
    .replace(' If listing people or items, use a short markdown table (at most 8 rows, then say how many more).', '')
    .replace(/^- Some tools come with their lists already shown to HR as tables[^\n]*\n/m, '')
    .replace(/^- A table only to compare several items[^\n]*\n/m, `${TABLES_RULE}\n`);
}

/** The most one image may be once decoded, and the most text a spreadsheet may bring (read in the browser). */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_TABLE_CHARS = 150_000;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg']);

/**
 * The file sent with a question, if any: an image (PNG or JPEG, base64) for the
 * model to look at, or a spreadsheet the dashboard has already read into CSV
 * text. One per message. Anything else is refused, and the question with it.
 */
function attachmentOf(raw: unknown): { name: string; image?: { mimeType: string; data: string }; table?: string } | null {
  const list = Array.isArray(raw) ? raw : [];
  if (list.length === 0) return null;
  if (list.length > 1) throw new SuwiLlmError(400, 'Attach one file at a time.');
  const a = list[0] as { kind?: unknown; name?: unknown; mimeType?: unknown; data?: unknown; text?: unknown };
  const name = typeof a?.name === 'string' && a.name.trim() ? a.name.trim().slice(0, 120) : 'attachment';
  if (a?.kind === 'image') {
    const mimeType = String(a.mimeType ?? '');
    const data = typeof a.data === 'string' ? a.data : '';
    if (!IMAGE_TYPES.has(mimeType) || !/^[A-Za-z0-9+/=]+$/.test(data.slice(0, 200))) throw new SuwiLlmError(400, 'Only images and Excel files can be attached.');
    if (Math.floor((data.length * 3) / 4) > MAX_IMAGE_BYTES) throw new SuwiLlmError(400, 'That file is too large. Attach one under 5 MB.');
    return { name, image: { mimeType, data } };
  }
  if (a?.kind === 'table') {
    const text = typeof a.text === 'string' ? a.text : '';
    if (!text.trim()) throw new SuwiLlmError(400, 'That spreadsheet looks empty.');
    if (text.length > MAX_TABLE_CHARS) throw new SuwiLlmError(400, 'That spreadsheet is too large. Attach one with fewer rows.');
    return { name, table: text };
  }
  throw new SuwiLlmError(400, 'Only images and Excel files can be attached.');
}

export async function askSuwi(
  user: Omit<User, 'profilePhotoUrl'>,
  input: { question?: unknown; page?: unknown; history?: unknown; attachments?: unknown; choice?: unknown; screen?: unknown },
  onProgress?: (checking: string) => void,
  onPartial?: (textSoFar: string) => void,
  opts: AskOpts = {},
): Promise<SuwiAnswer> {
  const started = Date.now();
  const attachment = attachmentOf(input.attachments);
  const typed = typeof input.question === 'string' ? input.question.trim().slice(0, 2000) : '';
  // A file alone is a question too: Suwi is asked to look at it.
  const question = typed || (attachment?.image ? 'Have a look at the attached image.' : attachment ? 'Have a look at the attached spreadsheet.' : '');
  if (!question) throw new SuwiLlmError(400, 'Ask Suwi a question');
  const page = typeof input.page === 'string' ? input.page.slice(0, 40) : '';
  // A review written with Suwi (reviewChat.ts): under way, or being started. A question about something else
  // mid-review is answered as usual below, with a line saying the review is still open (it waits, nothing lost).
  if (!attachment && !opts.prepare) {
    const chat = await reviewChat(user, typed);
    if (chat && 'answer' in chat) return chat.answer;
    if (chat) {
      const done = await askOnward(user, input, question, page, attachment, started, onProgress, onPartial, opts);
      return { ...done, text: `${done.text}\n\n${chat.aside}` };
    }
  }
  return askOnward(user, input, question, page, attachment, started, onProgress, onPartial, opts);
}

/** Everything after the review conversation: a kept answer, or a new one (and the audit row either way). */
async function askOnward(
  user: Omit<User, 'profilePhotoUrl'>,
  input: { question?: unknown; page?: unknown; history?: unknown; attachments?: unknown; choice?: unknown; screen?: unknown },
  question: string, page: string, attachment: ReturnType<typeof attachmentOf>, started: number,
  onProgress: ((checking: string) => void) | undefined, onPartial: ((textSoFar: string) => void) | undefined, opts: AskOpts,
): Promise<SuwiAnswer> {
  // A kept answer to the same question, by the same person, on the same data (suwi/kept.ts): the data
  // version changes with every write Suwi reads from, so a change always misses. Never for a file or a
  // follow-up (the history changes what the question means), and only while Suwi is on.
  const history = Array.isArray(input.history) ? input.history : [];
  const askId = new ObjectId();
  // (Nor while a sheet is in play: "yes" or "skip" then answers Suwi's question about that sheet.)
  const cacheable = !attachment && history.length === 0 && !lastSheet(user.userId);
  const version = cacheable ? await suwiVersion(user.org!) : null;
  const today = istToday();
  const cacheKey = version ? `ans:${user.org}:${version}:${hashOf(user.userId, normalQuestion(question), page, today)}` : '';
  let held: (SuwiAnswer & { prepared?: boolean }) | null = null;
  if (cacheKey) {
    // A kept "I can't" is not replayed (15 Dec 2026: a refusal came back in 21 ms after the fix was live): asked again.
    const found = await keptGet<SuwiAnswer & { prepared?: boolean }>(cacheKey);
    const kept = found && !saysCant(found.text ?? '') ? found : null;
    if (kept && opts.prepare) return { ...kept, proposals: [] };
    // With the first read on, the kept answer is not given yet: the model reads the message first and says whether
    // it answers it (answer() below).
    if (kept && firstReadOn(user.org!)) held = kept;
    else if (kept && (await settingsFor(user.org!)).enabled) {
      // Made ahead by the warm-up (prepared.ts) or kept from an earlier ask: either way no model call now.
      const path: SuwiPath = kept.prepared ? 'prepared' : 'cache';
      await auditCol().insertOne({ _id: askId, org: user.org!, userId: user.userId, kind: 'question', at: new Date(), page, question, answer: kept.text.slice(0, 50_000), status: 'answered', tools: [], model: SUWI_MODEL, costUsd: 0, timing: { path, totalMs: Date.now() - started } } as never).catch(() => undefined);
      const { prepared: _p, ...answerOnly } = kept;
      return { ...answerOnly, path, proposals: [], id: askId.toHexString() };
    }
  }
  // Every question is kept, with what Suwi answered and whether it worked; a failure too.
  try {
    const { answer: done, live, fromKept } = await answer(user, question, page, attachment, input, started, onProgress, onPartial, Boolean(opts.prepare), askId, { kept: held, apiAuth: opts.apiAuth });
    if (cacheKey && !fromKept && !done.proposals.length && done.kind !== 'question' && !saysCant(done.text ?? '')) { const { id: _id, ...keep } = done; await keptSet(cacheKey, opts.prepare ? { ...keep, prepared: true } : keep, live ? LIVE_ANSWER_TTL_S : ANSWER_TTL_S); }
    return opts.prepare ? done : { ...done, id: askId.toHexString() };
  } catch (e) {
    if (opts.prepare) throw e;
    await auditCol().insertOne({
      _id: askId, org: user.org!, userId: user.userId, kind: 'question', at: new Date(), page, question, status: 'failed',
      error: (e as Error).message?.slice(0, 1000) || 'Something went wrong',
      ...(attachment ? { attachment: { name: attachment.name, kind: attachment.image ? 'image' : 'spreadsheet' } } : {}),
    }).catch(() => undefined);
    throw e;
  }
}

async function answer(
  user: Omit<User, 'profilePhotoUrl'>, question: string, page: string,
  attachment: ReturnType<typeof attachmentOf>, input: { history?: unknown; choice?: unknown; screen?: unknown },
  started: number,
  onProgress?: (checking: string) => void,
  onPartial?: (textSoFar: string) => void,
  prepare = false,
  askId: ObjectId = new ObjectId(),
  mode: { kept?: (SuwiAnswer & { prepared?: boolean }) | null; apiAuth?: string } = {},
): Promise<{ answer: SuwiAnswer; live: boolean; fromKept?: boolean }> {
  // An answer made ahead (prepared.ts) isn't a question anyone asked: only its cost is recorded, as 'prepared'.
  const record = (row: Record<string, unknown>) => {
    return prepare
      ? (Number(row.costUsd) > 0 ? auditCol().insertOne({ org: user.org!, userId: user.userId, kind: 'prepared', at: new Date(), page: 'prepared', question: `Prepared: ${question}`, model: row.model, costUsd: row.costUsd } as never) : Promise.resolve())
      : auditCol().insertOne({ ...row, _id: askId } as never);
  };
  const settings = await settingsFor(user.org!);
  if (!settings.enabled) throw new SuwiLlmError(403, 'Suwi is turned off for this company. An admin can turn it on in Settings → Suwi.');
  const spent = await spentThisMonthUsd(user.org!);
  if (spent >= settings.monthlyBudgetUsd) throw new SuwiLlmError(429, `Suwi has used this month's budget ($${settings.monthlyBudgetUsd}). An admin can raise it in Settings → Suwi.`);

  const ctx = contextFor(user, settings.levels, istToday());
  ctx.question = question;
  if (mode.apiAuth) ctx.apiAuth = mode.apiAuth;
  const voice = voiceOn(ctx.org);
  const newChat = !(Array.isArray(input.history) && input.history.length > 0);
  const mem = voice ? await recall(ctx.org, ctx.userId, newChat) : null;
  // A sheet that names people is read here, so Bulk assign uses its rows exactly; it stays for follow-ups.
  const parsedSheet = attachment?.table ? parseSheet(attachment.name, attachment.table) : null;
  if (parsedSheet) rememberSheet(ctx.userId, parsedSheet);
  const sheet = parsedSheet ?? (attachment ? undefined : lastSheet(ctx.userId));
  if (sheet) ctx.sheet = sheet;
  // Suwi asked HR something about the sheet being imported ("Use their personal emails?", "Skip employee IDs?"): the
  // reply goes straight to the import tool, which reads it against that question. No model call; if it is not an
  // answer to it (HR asked something else), the question is answered as usual below.
  if (!attachment && ctx.sheet?.importState?.asked && !prepare && (!voice || replyLanguage(question) === 'english')) {
    const t = toolByName('prepare_people_import');
    const t0 = Date.now();
    const out = t && toolAllowed(ctx, t) ? await t.run(ctx, { answer: question }).catch(() => null) : null;
    if (t && out?.say) {
      const proposals = out.proposalId ? [await getProposal(ctx.userId, ctx.org, out.proposalId)] : [];
      const label = t.label({});
      await record({
        org: ctx.org, userId: ctx.userId, kind: 'question', at: new Date(), page, question, answer: out.say, status: 'answered',
        ...(proposals.length ? { proposalIds: proposals.map((p) => p.id) } : {}),
        tools: [{ name: t.name, label, ms: Date.now() - t0, ok: true }], model: 'none', costUsd: 0, timing: { path: 'instant', totalMs: Date.now() - started } satisfies Timing,
      });
      return { answer: { text: out.say, checked: [label], links: (out.links ?? []).slice(0, 6), proposals, costUsd: 0, ...(out.tables?.length ? { tables: out.tables } : {}), path: 'instant', followUps: out.followUps ?? [] }, live: false };
    }
  }
  // Whether the sheet's people are employees already: a sheet of people who are not is a list to ADD, not to assign to.
  if (ctx.sheet?.rows.length) {
    const ids = ctx.sheet.rows.map((r) => r.employeeId).filter((x): x is string => Boolean(x)).slice(0, 500);
    const emails = ctx.sheet.rows.map((r) => r.email).filter((x): x is string => Boolean(x)).slice(0, 500);
    const names = ctx.sheet.rows.map((r) => r.name).filter((x): x is string => Boolean(x)).slice(0, 500);
    const here = await users().countDocuments({ org: ctx.org, $or: [{ employeeId: { $in: ids } }, { email: { $in: emails } }, { name: { $in: names } }] } as never).catch(() => -1);
    if (here === 0) ctx.sheetNote = `\n- None of the ${ctx.sheet.rows.length} people in the sheet are employees here yet: it is a list of NEW people. Adding them is prepare_people_import (also when the message only says to look at the sheet); never prepare_bulk_assign for them.`;
  }
  const company = await companies().findOne({ id: ctx.org });
  // Payroll from a sheet: people, salaries, the month's draft and sign-in emails on one card, so not three cards.
  if (ctx.sheet?.salaryRegister && company?.features?.payrollFromSheet === true) ctx.sheetNote = `\n- This company runs payroll from a sheet: for this sheet (people with their pay and paid days, new or already here) the one card is prepare_payroll_from_sheet: it adds the people, sets salaries, makes the month's draft run and emails sign-ins. Not prepare_people_import or the salary register tools one by one.`;
  // Earlier turns of this chat, text only (the panel keeps them).
  const history: LlmMessage[] = Array.isArray(input.history)
    ? (input.history as { role?: unknown; text?: unknown }[]).slice(-8)
        .filter((h) => (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string' && h.text.trim())
        .map((h) => ({ role: h.role as 'user' | 'assistant', content: String(h.text).slice(0, 4000) }))
    : [];
  while (history.length && history[0].role !== 'user') history.shift();
  const followUp = Array.isArray(input.history) && input.history.length > 0;
  const sheetWork = Boolean(ctx.sheet) || page.startsWith('bulk');
  // The first read (orchestrator.ts firstReadOn): a model reads every message before anything answers it. The
  // shortcuts below (an instant answer, a lesson's fixed reply, the planner, a kept answer) no longer answer on
  // their own: each is worked out and offered to the model, and given only when the model says it answers this
  // exact message. A file, a sheet or Bulk assign goes straight to the full loop, which reads the message itself.
  const modelFirst = firstReadOn(ctx.org) && !prepare;
  const useReader = modelFirst && !attachment && !sheetWork && process.env.SUWI_ROUTER !== '0';

  // The ways an answer is given without the full loop: the same code whether a shortcut answers on its own (first
  // read off) or the first read picked it (`r`: its round, cost and decision go on the activity row).
  const serveInstant = async (quick: InstantAnswer, r: FirstRead | null = null) => {
    const timing: Timing = { path: 'instant', totalMs: Date.now() - started, live: quick.live, ...(r ? { rounds: r.rounds } : {}) };
    await record({
      org: ctx.org, userId: ctx.userId, kind: 'question', at: new Date(), page, question, answer: quick.text, status: 'answered',
      tools: quick.checked.map((label) => ({ name: `instant:${quick.kind}`, label, ms: timing.totalMs, ok: true })), model: r?.rounds[0]?.model ?? 'none', costUsd: r?.costUsd ?? 0, ...(r ? { tokens: r.tokens } : {}), timing, ...readNote(r),
    } as never);
    return { answer: { text: quick.text, checked: quick.checked, links: quick.links.slice(0, 6), proposals: [], costUsd: r?.costUsd ?? 0, tables: tablesAsked(question, quick.tables ?? []), path: 'instant' as const, ...(voice ? { followUps: FIXED_FOLLOW_UPS[quick.kind] ?? [] } : {}) }, live: quick.live };
  };
  const serveLesson = async (learned: NonNullable<Awaited<ReturnType<typeof lessonInstant>>>, r: FirstRead | null = null) => {
    const timing: Timing = { path: 'lesson', totalMs: Date.now() - started, ...(r ? { rounds: r.rounds } : {}) };
    await record({
      org: ctx.org, userId: ctx.userId, kind: 'question', at: new Date(), page, question, answer: learned.text, status: 'answered',
      lessonId: String(learned.lesson._id), tools: [{ name: `lesson:${learned.lesson.route}`, label: 'A lesson HR approved', ms: timing.totalMs, ok: true }], model: r?.rounds[0]?.model ?? 'none', costUsd: r?.costUsd ?? 0, ...(r ? { tokens: r.tokens } : {}), timing, ...readNote(r),
    });
    return { answer: { text: learned.text, checked: [], links: [], proposals: [], costUsd: r?.costUsd ?? 0, path: 'lesson' as const, ...(voice ? { followUps: [] } : {}) }, live: false };
  };
  const servePlan = async (plan: Plan, r: FirstRead | null = null) => {
    const prepared = plan.intent === 'attention' ? await preparedAttention(ctx) : null;
    let firstTextMs: number | undefined;
    const done = prepared ?? await runPlan(ctx, plan, onProgress, (soFar) => { if (firstTextMs === undefined && soFar.trim()) firstTextMs = Date.now() - started; onPartial?.(soFar); }, { spentUsd: spent, budgetUsd: settings.monthlyBudgetUsd });
    if (!prepared && plan.intent === 'attention') await keepAttention(ctx, done);
    const path = prepared ? 'prepared' : 'planner';
    const writerRound = !prepared && done.writer ? [{ ms: done.writer.ms, input: done.writer.input, output: done.writer.output, model: done.writer.model, step: 'writer' }] : [];
    const rounds = [...(r?.rounds ?? []), ...writerRound];
    const cost = (prepared ? 0 : done.costUsd) + (r?.costUsd ?? 0);
    const timing: Timing = {
      path, totalMs: Date.now() - started, live: done.live,
      ...(firstTextMs !== undefined ? { firstTextMs } : {}),
      ...(rounds.length ? { rounds } : {}),
      ...(!prepared && done.writer ? { writer: done.writer.model } : {}),
    };
    await record({
      org: ctx.org, userId: ctx.userId, kind: 'question', at: new Date(), page, question, answer: done.text.slice(0, 50_000), status: 'answered',
      tools: prepared ? [] : done.tools, model: done.writer?.model ?? r?.rounds[0]?.model ?? 'none', costUsd: cost, timing, ...readNote(r),
    });
    return { answer: { text: voice ? finish(done.text).text : done.text, checked: done.checked, links: done.links, proposals: [], costUsd: cost, ...(done.tables.length ? { tables: done.tables } : {}), path: path as SuwiPath, ...(voice ? { followUps: FIXED_FOLLOW_UPS[plan.intent] ?? [] } : {}) }, live: done.live };
  };

  // The chat's open task (openTask.ts): what Suwi stopped in the middle of. The first read says whether this message
  // answers or carries it on ("reply": the loop resumes where it stopped) or is something else (it is dropped).
  const task = modelFirst ? await loadTask(ctx.org, ctx.userId, newChat) : null;
  // What Suwi is told before it reads the message, beyond the message itself: what is on HR's screen (screen.ts),
  // the facts kept about this company (companyCard.ts, never waited for past its limit) and what HR here has
  // taught it (notes.ts). All three are read from what is already kept: no model call, and no lookup of its own.
  const [onScreen, facts, taught] = modelFirst
    ? await Promise.all([screenNote(ctx, input.screen).catch(() => ''), companyCard(ctx, company?.name ?? ctx.org).catch(() => ''), notesBlock(ctx).catch(() => '')])
    : ['', '', ''];
  const pack = [onScreen, facts, taught].filter(Boolean).join('\n\n');
  let resumed = false;
  let first: FirstRead | null = null;
  if (task && !useReader) await dropTask(ctx.org, ctx.userId);
  if (useReader) {
    // Everything a shortcut could answer with, worked out now (a few milliseconds each) and held.
    const [quick, learned] = await Promise.all([
      process.env.SUWI_INSTANT !== '0' ? instantAnswer(ctx, question).catch(() => null) : null,
      !followUp && process.env.SUWI_LESSON_ANSWERS !== '0' ? lessonInstant(ctx, question).catch(() => null) : null,
    ]);
    const plan = !followUp && process.env.SUWI_PLANNER !== '0' ? planFor(ctx, question) : null;
    const kept = mode.kept ?? null;
    const ready: ReadyAnswer[] = [];
    if (kept) ready.push({ id: 'kept', what: 'the answer Suwi gave to these exact words earlier, with nothing changed in the data since', preview: kept.text.slice(0, 240) });
    if (quick) ready.push({ id: 'instant', what: `read straight from today's records (${quick.checked.join(', ') || quick.kind})`, preview: quick.text.slice(0, 240) });
    if (learned) ready.push({ id: 'lesson', what: `the fixed reply HR approved for "${learned.lesson.questionPattern}"`, preview: learned.text.slice(0, 240) });
    if (plan) ready.push({ id: 'plan', what: plan.intent === 'attention' ? 'the round-up of everything that needs this person\'s attention today' : `the report of who was ${plan.period?.noun ?? 'late or absent'} ${plan.period?.label ?? 'in that period'}` });
    first = await readFirst(ctx, { question, page, history, memory: describeMemory(mem), ready, openTask: describeTask(task), screen: onScreen, facts, notes: taught }).catch(() => null);
    // No readable first read while a question is waiting: the message is taken as its answer.
    resumed = Boolean(task && (first ? first.task === 'reply' : task.status === 'question'));
    if (task && !resumed) await dropTask(ctx.org, ctx.userId);
    if (first?.ready === 'kept' && kept) {
      const path: SuwiPath = kept.prepared ? 'prepared' : 'cache';
      await record({ org: ctx.org, userId: ctx.userId, kind: 'question', at: new Date(), page, question, answer: kept.text.slice(0, 50_000), status: 'answered', tools: [], model: first.rounds[0]?.model ?? SUWI_MODEL, costUsd: first.costUsd, tokens: first.tokens, timing: { path, totalMs: Date.now() - started, rounds: first.rounds } satisfies Timing, ...readNote(first) });
      const { prepared: _p, id: _id, ...answerOnly } = kept;
      return { answer: { ...answerOnly, path, proposals: [], costUsd: first.costUsd }, live: false, fromKept: true };
    }
    if (first?.ready === 'instant' && quick) return serveInstant(quick, first);
    if (first?.ready === 'lesson' && learned) return serveLesson(learned, first);
    if (first?.ready === 'plan' && plan) return servePlan(plan, first);
  }
  // First read off: the shortcuts answer on their own, in this order, before any model.
  // The common lookups straight from the kept data, no model (instant.ts); anything else goes on below.
  if (!modelFirst && !attachment && process.env.SUWI_INSTANT !== '0') {
    const quick = await instantAnswer(ctx, question).catch(() => null);
    if (quick) return serveInstant(quick);
  }
  // A "how to" or "Suwi doesn't do that" question HR taught Suwi (Suwi › Lessons): its fixed reply, no model.
  // Only on a new chat (a follow-up's meaning depends on what came before), and only for roles the lesson allows.
  if (!modelFirst && !attachment && !followUp && process.env.SUWI_LESSON_ANSWERS !== '0') {
    const learned = await lessonInstant(ctx, question).catch(() => null);
    if (learned) return serveLesson(learned);
  }
  // Questions the planner knows (planner.ts): no "which tools?" round. "What needs my attention" is usually
  // prepared already for this person; else its checks run side by side and the small model writes once.
  if (!modelFirst && !attachment && !followUp && process.env.SUWI_PLANNER !== '0') {
    const plan = planFor(ctx, question);
    if (plan) return servePlan(plan);
  }
  // Everything else that isn't a change, a file or a sheet: two steps (orchestrator.ts): the small model picks
  // the lookups, they run side by side, one writer answers, streamed. A change goes on to the full loop below.
  // Carrying on a task (30 Nov 2026, testing: "can you do it for me?" → Suwi asked who → "vikrant's" was answered as a new
  // question): when Suwi's last reply asked something, or the person's last message asked for a change, the reply
  // goes to the full loop, which has the whole chat and can prepare the card.
  const lastSuwi = [...history].reverse().find((h) => h.role === 'assistant');
  let routedCostUsd = 0;
  const recentAsks = history.filter((h) => h.role === 'user').slice(-3).map((h) => (typeof h.content === 'string' ? h.content : ''));
  // "do it for me", "can you do that", "why can't you…": the person wants Suwi to act, in this message or the last few.
  const DO_IT = /\b(do it|do that|for me|you do|can'?t you|cannot you|why (can'?t|don'?t|won'?t) you|go ahead|karo|kar do|kardo)\b/i;
  const continuing = (typeof lastSuwi?.content === 'string' && /\?\s*$/.test(lastSuwi.content.trim()))
    || DO_IT.test(question)
    || recentAsks.some((t) => asksForChange(ctx, t) || DO_IT.test(t));
  // With the first read on, the model has already said what the message is: a lookup, a draft or an analysis takes
  // the two steps with its plan; a change ("act") or a question the lookups can't answer ("work") goes to the full
  // loop. No word list decides. When its reply could not be read, the full loop reads the message itself.
  const viaRouter = modelFirst
    // An analysis (why, compare, trends, a breakdown) is the full loop's too (18 Dec 2026, the owner: "give suwi the same
    // loop you have"): it works the figures out with query_data, looks, and queries again.
    ? Boolean(first && first.plan.mode !== 'act' && first.plan.mode !== 'work' && first.plan.mode !== 'analysis')
    : !attachment && !sheetWork && process.env.SUWI_ROUTER !== '0' && !asksForChange(ctx, question) && !continuing;
  if (first && !viaRouter) routedCostUsd = first.costUsd;
  if (viaRouter) {
    const routed = await routeAndWrite(ctx, { question, page, companyName: company?.name ?? ctx.org, history, started, onProgress, onPartial, voice, memory: describeMemory(mem), ...(first ? { first } : {}), ...(pack ? { context: pack } : {}) }).catch(() => null);
    if (!routed && first) routedCostUsd = first.costUsd;
    // The lookups ended in "I can't" for someone Suwi may prepare changes for: the full loop below answers instead,
    // with the tools that change things (a request the verb list missed: a typo, another word for it).
    // Also for anyone with the full loop's data tool: it may well work the answer out (18 Dec 2026: "not split by manager").
    if (routed && (canAct(ctx) || toolsFor(ctx).some((t) => t.name === 'query_data')) && saysCant(routed.text)) routedCostUsd = routed.costUsd;
    else if (routed) {
      if (voice && !prepare) await remember(ctx.org, ctx.userId, mem, routed.lookups, peopleIn(routed.text, routed.links));
      const timing: Timing = { path: 'router', totalMs: Date.now() - started, ...(routed.firstTextMs !== undefined ? { firstTextMs: routed.firstTextMs } : {}), rounds: routed.rounds, live: routed.live, writer: routed.writer, mode: routed.mode };
      await record({
        org: ctx.org, userId: ctx.userId, kind: 'question', at: new Date(), page, question, answer: routed.text.slice(0, 50_000), status: 'answered',
        tools: routed.tools, model: routed.writer, costUsd: routed.costUsd, tokens: routed.tokens, timing, ...readNote(first),
      });
      return { answer: { text: routed.text, checked: routed.checked, links: routed.links, proposals: [], costUsd: routed.costUsd, ...(routed.tables.length ? { tables: routed.tables } : {}), path: 'router', ...(voice ? { followUps: routed.followUps } : {}) }, live: routed.live };
    }
  }
  // A stable order keeps the tool list identical between questions, so it caches; only the areas the
  // question is about are offered (relevantTools), so the model reads a fraction of the list.
  // A follow-up is about what came before ("use default then" after a shift, "how many pending under Rhea" after
  // reviews: 1 Dec 2026, both lost their tools): the areas come from the last two messages too.
  // A question that points back ("move the 4 people from 2nd template to 1st" after "which payroll template has most
  // employees", 15 Dec 2026 Maxima: no payroll word, so the payroll tools were not offered and Suwi said it can't) also
  // takes its areas from the last asks.
  const topic = continuing || question.split(/\s+/).length <= 6 || REFERS_BACK.test(question) ? [...recentAsks.slice(-2), question].join(' \n ') : question;
  // With the first read on, the features the model named decide the tools instead (guides/): each feature's own
  // tools, plus the general ones (finding people, help, opening a guide, reading the dashboard's data). A guide
  // opened mid-way (feature_guide) adds its feature's tools from the next round. No features named (the reply
  // could not be read, or a file or sheet came with the message): the areas as before, plus the general tools.
  // Carrying on an open task: the transcript it stopped with (every lookup and its result) is the start of this one.
  const carried = resumed && task !== null && task.messages.length > 0;
  if (modelFirst) ctx.guides = new Set([...(resumed && task ? task.guides : []), ...(first?.features ?? [])]);
  const pickTools = (): SuwiTool[] => {
    const byArea = () => relevantTools(toolsFor(ctx), topic, page, ctx.sheet);
    if (!modelFirst) return byArea().sort((a, b) => a.name.localeCompare(b.name));
    const general = toolsFor(ctx).filter((t) => GENERAL_TOOLS.has(t.name));
    const rest = (ctx.guides!.size ? toolsOfGuides(ctx, ctx.guides!) : byArea()).filter((t) => !GENERAL_TOOLS.has(t.name));
    return [...general, ...rest.slice(0, MAX_TOOLS - general.length)].sort((a, b) => a.name.localeCompare(b.name));
  };
  let tools = pickTools();
  let guidesOpen = ctx.guides?.size ?? 0;
  // The guides of the first features named go with the request in full; a third is named for feature_guide to open.
  // (A carried-on task already has its guides in the transcript; any other is opened with feature_guide.)
  const given = carried ? [] : [...(ctx.guides ?? [])].slice(0, GUIDES_GIVEN);
  const guideText = (await Promise.all(given.map((k) => renderGuide(ctx, k).catch(() => null)))).filter(Boolean).join('\n\n');
  const others = [...(ctx.guides ?? [])].slice(GUIDES_GIVEN).map((k) => guideByKey(k)?.key).filter(Boolean);
  const guideNote = guideText ? `\n\n[Guides for this request]\n${guideText}${others.length ? `\n\n(Also likely relevant, open with feature_guide: ${others.join(', ')})` : ''}` : '';
  // The file goes with this message only: an image for the model to see, a spreadsheet as its rows.
  // A people sheet is read on the server, so the model sees its first rows only; Bulk assign reads them all.
  const tableLines = attachment?.table?.split('\n') ?? [];
  const tableShown = parsedSheet && tableLines.length > 41 ? `${tableLines.slice(0, 41).join('\n')}\n… ${tableLines.length - 41} more rows, not shown here; the sheet tools read every row.` : attachment?.table;
  const asked = attachment?.table
    ? `${question}\n\n[Attached spreadsheet "${attachment.name}", as CSV, one block per sheet]\n${tableShown}`
    : attachment?.image ? `${question}\n\n[Attached image "${attachment.name}"]` : question;
  const memNote = describeMemory(mem);
  const day = dayHint(question, ctx.today);
  const kind = templateKindHint(question, history);
  const askedIn = `${asked}${day ? `\n\n[${day}]` : ''}${kind ? `\n\n[${kind}]` : ''}${voice ? `\n\n[${replyIn(question)}]` : ''}`;
  // The pack goes with the request (it changes with the screen and the data, so it stays out of the cached
  // instructions), and so do the examples this company's HR approved for questions like this one (Suwi › Lessons).
  const examples = modelFirst ? await lessonHints(ctx, question, tools).catch(() => [] as string[]) : [];
  const packNote = `${pack ? `\n\n[${pack}]` : ''}${examples.length ? `\n\n[Approved by this company's HR for questions like this: ${examples.join(' ; ')}]` : ''}`;
  const since = resumed && task?.notes.length ? `\n\n[Since then: ${task.notes.join('; ')}]` : '';
  // A tapped choice comes with its id (the panel sends { choice: { askId, id } }); a typed reply is read as it is.
  const tapped = input.choice && typeof input.choice === 'object' ? input.choice as { askId?: unknown; id?: unknown } : null;
  const chosen = task?.ask && tapped && tapped.askId === task.ask.id ? task.ask.choices.find((c) => c.id === tapped.id) : undefined;
  const messages: LlmMessage[] = carried && task!.status === 'question' && task!.ask
    // The answer to the question Suwi asked: it goes back as that call's result, beside the results held from the same step.
    ? [...task!.messages, { role: 'user', content: [...task!.ask.held, { type: 'tool_result', tool_use_id: task!.ask.toolUseId, content: `${task!.ask.context ? `${task!.ask.context}\n` : ''}HR was asked "${task!.ask.prompt}"${task!.ask.choices.length ? `, with the choices ${task!.ask.choices.map((c, k) => `${k + 1}) ${c.label} [id ${c.id}]`).join(', ')}` : ''}. HR answered: "${question}"${chosen ? ` (they tapped "${chosen.label}", id ${chosen.id})` : ''}. Carry on with the request from where you stopped, keeping everything they said before unless this answer changes it.${day ? ` [${day}]` : ''}${voice ? ` [${replyIn(question)}]` : ''}${onScreen ? ` [${onScreen}]` : ''}${since}` }] }]
    : carried
      ? [...task!.messages, { role: 'user', content: `${askedIn}${onScreen ? `\n\n[${onScreen}]` : ''}${since}` }]
      : [...history, { role: 'user', content: `${memNote ? `${askedIn}\n\n[${memNote}]` : askedIn}${packNote}${since}${guideNote}`, ...(attachment?.image ? { images: [attachment.image] } : {}) }];

  const checked: string[] = [];
  const links: SuwiLink[] = [];
  const proposalIds: string[] = [];
  const toolLog: { name: string; label: string; ms: number; ok: boolean; memo?: true }[] = [];
  // A read already made in this question is answered from here: models sometimes ask again with the
  // same inputs. Prepared changes (`acts`) always run, so each one makes its own card.
  const memo = new Map<string, string>();
  // A change that failed is not tried again with the same inputs in the same turn: the error is given back at once.
  const failedChanges = new Map<string, string>();
  let total = routedCostUsd;
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let text = '';
  let incomplete = false;
  const tables: SuwiTable[] = [];
  const lookupTables = new Set<string>();
  let live = false;
  const rounds: { ms: number; input: number; output: number; model?: string; step?: string }[] = first ? [...first.rounds] : [];
  if (first) { tokens.input += first.tokens.input; tokens.output += first.tokens.output; tokens.cacheRead += first.tokens.cacheRead; tokens.cacheWrite += first.tokens.cacheWrite; }
  // A tool that knows exactly what to say (a question it needs answered, "the card is ready"): its words are the reply.
  let said: { text: string; followUps: string[] } | null = null;
  // The question Suwi stopped to ask (ask_user), kept with the open task until HR answers.
  let pendingAsk: OpenAsk | null = null;
  // How many times a badly put question has been sent back this turn (once at most: then it is asked as it is).
  let askFixes = 0;
  let firstTextMs: number | undefined;
  const onText = (soFar: string) => {
    if (firstTextMs === undefined && soFar.trim()) firstTextMs = Date.now() - started;
    onPartial?.(voice ? streamable(soFar) : soFar);
  };
  const lookups: { tool: string; args: Record<string, unknown> }[] = [];

  // Everything a target could have been named in: what HR typed in this chat, what is on their screen, what they
  // taught Suwi, and the choices Suwi offered them (unnamedTarget and fannedOut read it).
  const knownToHr = [task?.request ?? '', ...history.filter((h) => h.role === 'user').map((h) => (typeof h.content === 'string' ? h.content : '')), question, onScreen, taught, ...(task?.ask?.choices.map((c) => c.label) ?? []), chosen?.label ?? ''].join(' \n ');
  const maxRounds = modelFirst ? MAX_ROUNDS_WORKING : MAX_ROUNDS;
  for (let round = 0; round < maxRounds; round++) {
    const roundStarted = Date.now();
    // A guide opened in the last round: its feature's tools are offered from this one.
    if (ctx.guides && ctx.guides.size !== guidesOpen) { tools = pickTools(); guidesOpen = ctx.guides.size; }
    // Once the lists are on screen as tables, the answer is a sentence or two: no room to write them out.
    const last = round === maxRounds - 1;
    const reply = await callModel({ system: instructions(ctx, company?.name ?? ctx.org, page, { spentUsd: spent, monthlyUsd: settings.monthlyBudgetUsd }, voice, modelFirst), tools: tools.map(asLlmTool), noTools: last, ...(modelFirst && process.env.SUWI_LOOP_THINKING !== '0' ? { thinking: 'deep' } : {}), messages: last ? [...messages.slice(0, -1), lastWithNote(messages[messages.length - 1])] : messages, onText, ...(tables.length ? { maxTokens: 400 } : {}) });
    rounds.push({ ms: Date.now() - roundStarted, input: reply.usage.input_tokens ?? 0, output: reply.usage.output_tokens ?? 0, model: reply.model || SUWI_MODEL, step: 'model' });
    total += costUsd(reply.model || SUWI_MODEL, reply.usage);
    tokens.input += reply.usage.input_tokens ?? 0; tokens.output += reply.usage.output_tokens ?? 0;
    tokens.cacheRead += reply.usage.cache_read_input_tokens ?? 0; tokens.cacheWrite += reply.usage.cache_creation_input_tokens ?? 0;
    messages.push({ role: 'assistant', content: reply.content, raw: reply.raw });
    const calls = reply.content.filter((b): b is Extract<ContentBlock, { type: 'tool_use' }> => b.type === 'tool_use');
    text = reply.content.filter((b): b is Extract<ContentBlock, { type: 'text' }> => b.type === 'text').map((b) => b.text).join('\n').trim();
    if (!calls.length || reply.stop_reason !== 'tool_use') break;
    // A change asked for in the same step as lookups was written before their results were known (16 Dec 2026: "what is
    // the late grace on Night, and make General the same" read Night and, in the same step, prepared General at 0).
    // With the first read on, the lookups run and the change waits one step, to be called again with what was read.
    const readsToo = modelFirst && calls.some((c) => { const t = toolByName(c.name); return Boolean(t && !t.acts && t.name !== 'ask_user'); });
    // ask_user: Suwi stops here and asks HR. One question at a time, and no change is prepared beside it: the answer
    // may alter it. The other lookups of this step still run, and their results wait with the open task.
    const askRaw = modelFirst ? calls.find((c) => c.name === 'ask_user' && str(c.input?.question, 300)) : undefined;
    // A question that asks two things, or a "which" with nothing to tap, is sent back once to be asked properly.
    const askFault = askRaw && askFixes < 1 ? badAsk(str(askRaw.input?.question, 300), choicesOf(askRaw.input?.choices), resumed || toolLog.some((u) => u.name !== 'ask_user') || calls.some((c) => { const o = toolByName(c.name); return Boolean(o && !o.acts && c.name !== 'ask_user'); })) : null;
    if (askFault) askFixes += 1;
    const askCall = askFault ? undefined : askRaw;
    // …and when it did not ask but prepared the same change for several things HR never named, the question is
    // asked for it (fannedOut above): none of those cards is made.
    const spread = modelFirst && !askRaw ? fannedOut(calls, knownToHr) : null;
    // …and something new under a name HR never gave is not made: HR is asked what to call it.
    const naming = modelFirst && !askRaw && !spread ? unnamedNewName(calls, knownToHr) : null;
    // A change the tool itself could not prepare because something specific is missing (several matches, or a value
    // with its real options): the first such blocker of the step becomes the question for HR (openTask.ts blockerOf).
    let blocked: { callId: string; prompt: string; choices: AskChoice[]; context: string } | null = null;
    const results = await Promise.all(calls.map(async (c): Promise<ContentBlock> => {
      const t = toolByName(c.name);
      const started = Date.now();
      if (!t || !toolAllowed(ctx, t)) return { type: 'tool_result', tool_use_id: c.id, content: 'Not available to this person.', is_error: true };
      if (askFault && askRaw && c.id === askRaw.id) return { type: 'tool_result', tool_use_id: c.id, content: askFault, is_error: true };
      if (askFault && t.acts) return { type: 'tool_result', tool_use_id: c.id, content: 'Not prepared: you were asking HR a question in the same step. Ask it properly first; prepare the change after their answer.', is_error: true };
      if (naming && c.id === naming.id) return { type: 'tool_result', tool_use_id: c.id, content: 'Not prepared: HR has not said what to call it, and is being asked. When they answer, prepare it under that name.', is_error: true };
      if (askCall && c.id === askCall.id) return { type: 'tool_result', tool_use_id: c.id, content: '' };
      if (spread?.ids.has(c.id)) return { type: 'tool_result', tool_use_id: c.id, content: 'Not prepared: HR did not say which one, and did not say all of them. They are being asked. When they answer, prepare the change only for what they choose.', is_error: true };
      if (askCall && c.name === 'ask_user') return { type: 'tool_result', tool_use_id: c.id, content: 'Not asked: one question at a time. Ask this after HR answers the first, if it is still needed.', is_error: true };
      if (askCall && t.acts) return { type: 'tool_result', tool_use_id: c.id, content: 'Not prepared: you asked HR a question in the same step. Wait for their answer, then prepare the change with it.', is_error: true };
      // A change aimed at something HR never named is refused once: ask which, or say how HR identified it.
      const guessed = modelFirst && t.acts ? unnamedTarget((c.input ?? {}) as Record<string, unknown>, knownToHr) : null;
      if (guessed) return { type: 'tool_result', tool_use_id: c.id, content: `Not prepared: HR did not name "${guessed.value}" (${guessed.key}); you chose it. If there is more than one it could be, ask which with ask_user, giving the real choices. Only if HR did identify it another way (the Default, the only one there is, the one on their screen, a misspelling of it) call this again with "_because": how they identified it.`, is_error: true };
      // A required input left empty is never run and never guessed: looked up, or asked for.
      const absent = modelFirst ? ((t.input_schema as { required?: string[] }).required ?? []).filter((k) => { const v = (c.input ?? {})[k]; return v === undefined || v === null || v === ''; }) : [];
      if (absent.length) return { type: 'tool_result', tool_use_id: c.id, content: `Not run: ${absent.join(', ')} ${absent.length > 1 ? 'are' : 'is'} missing. Look it up if you can; if only HR can say, ask with ask_user. Never guess.`, is_error: true };
      if (readsToo && t.acts) return { type: 'tool_result', tool_use_id: c.id, content: 'Not prepared yet: you asked for this change in the same step as lookups, before you had their results. Read the results in this step, then call this again with the values they give (or say what is missing).', is_error: true };
      const label = t.label(c.input ?? {});
      const changeKey = t.acts ? `${t.name}|${stableJson(c.input ?? {})}` : '';
      const failedBefore = modelFirst && changeKey ? failedChanges.get(changeKey) : undefined;
      if (failedBefore !== undefined) return { type: 'tool_result', tool_use_id: c.id, content: `${failedBefore} You already tried this with the same inputs in this turn: do not try it again. Say in one line what is ready and what will follow.`, is_error: true };
      const memoKey = t.acts ? '' : `${t.name}|${stableJson(c.input ?? {})}`;
      const seen = memoKey ? memo.get(memoKey) : undefined;
      if (seen !== undefined) { toolLog.push({ name: t.name, label, ms: 0, ok: true, memo: true }); return { type: 'tool_result', tool_use_id: c.id, content: seen }; }
      onProgress?.(label);
      try {
        const { _because: _why, ...args } = (c.input ?? {}) as Record<string, unknown>;
        const out = await t.run(ctx, args);
        if (out.say) said = { text: out.say, followUps: out.followUps ?? [] };
        if (!t.acts) lookups.unshift({ tool: t.name, args: (c.input ?? {}) as Record<string, unknown> });
        toolLog.push({ name: t.name, label, ms: Date.now() - started, ok: true });
        if (!checked.includes(label)) checked.push(label);
        for (const l of out.links ?? []) if (!links.some((x) => x.label === l.label)) links.push(l);
        if (out.proposalId) proposalIds.push(out.proposalId);
        for (const id of out.proposalIds ?? []) if (!proposalIds.includes(id)) proposalIds.push(id);
        if (out.live) live = true;
        for (const tb of out.tables ?? []) if (!tables.some((x) => x.title === tb.title)) { tables.push(tb); if (!t.acts) lookupTables.add(tb.title); }
        const json = JSON.stringify((out.tables?.length ? shorterForModel(out.data) : out.data) ?? null);
        // With the first read on, a lookup's tables are offered to the model (T1, T2…), shown only if it chooses them.
        const offerIds = modelFirst ? (out.tables ?? []).map((tb) => `T${tables.findIndex((x) => x.title === tb.title) + 1}`) : [];
        const offer = offerIds.length ? ` [Tables offered: ${(out.tables ?? []).map((tb, k) => `${offerIds[k]} "${tb.title}", ${tb.rows.length} rows (${tb.columns.join(', ')})`).join('; ')}. Shown under your answer only if you choose them on the TABLES line.]` : '';
        const content = `${json.length > MAX_RESULT_CHARS ? `${json.slice(0, MAX_RESULT_CHARS)}… (cut; ask a narrower question for the rest)` : json}${offer}`;
        const blocker = modelFirst && t.acts && !out.proposalId && !out.proposalIds?.length && !out.say ? blockerOf(out.data) : null;
        // …unless another change of this turn is on a card: what is missing is then most likely what that card creates
        // (16 Dec 2026: "create Field … and move the people on Auto to it" asked "No shift template called Field. Which
        // one?" beside the card that creates Field). The model is told to say it follows after Confirm instead.
        const afterCard = proposalIds.length > 0 || calls.some((o) => o.id !== c.id && toolByName(o.name)?.acts === true);
        if (blocker && afterCard) return { type: 'tool_result', tool_use_id: c.id, content: `${content} (Another change of this turn is on a card waiting for Confirm. If this step needs what that card creates, do not ask HR to pick something else: end with one short line saying you will do it after they confirm, like "After you confirm, I'll move the 3 people on Auto to Field.")` };
        if (blocker && !blocked) blocked = { callId: c.id, ...blocker, context: `${t.name} could not prepare the change yet: ${json.slice(0, 3000)}` };
        if (memoKey) memo.set(memoKey, content);
        return { type: 'tool_result', tool_use_id: c.id, content };
      } catch (e) {
        toolLog.push({ name: t.name, label, ms: Date.now() - started, ok: false });
        // A change that fails while another card of this turn waits for Confirm usually needs what that card creates
        // (16 Dec 2026: "create Field … and move the people on Auto to it": the move failed, Field not existing yet,
        // and HR was asked which other template to use). The model is told so at the moment it fails.
        const waits = modelFirst && t.acts && (proposalIds.length > 0 || calls.some((o) => o.id !== c.id && toolByName(o.name)?.acts === true));
        if (changeKey) failedChanges.set(changeKey, `Error: ${(e as Error).message}`);
        return { type: 'tool_result', tool_use_id: c.id, content: `Error: ${(e as Error).message}${waits ? ' (Another change of this turn is on a card waiting for Confirm. If this step needs what that card creates, do not retry it and do not ask HR to pick something else: end with one short line saying you will do it after they confirm, like "After you confirm, I\'ll move the 3 people on Auto to Field.")' : ''}`, is_error: true };
      }
    }));
    if (askCall) {
      pendingAsk = { id: new ObjectId().toHexString(), toolUseId: askCall.id, held: results.filter((r) => r.type === 'tool_result' && r.tool_use_id !== askCall.id), prompt: str(askCall.input?.question, 300), choices: choicesOf(askCall.input?.choices) };
      toolLog.push({ name: 'ask_user', label: 'A question for you', ms: 0, ok: true });
      text = pendingAsk.prompt; onText(text);
      break;
    }
    if (naming) {
      pendingAsk = { id: new ObjectId().toHexString(), toolUseId: naming.id, held: results.filter((r) => r.type === 'tool_result' && r.tool_use_id !== naming.id), prompt: naming.prompt, choices: [{ id: 'suggested', label: naming.suggestion }] };
      toolLog.push({ name: 'ask_user', label: 'A question for you', ms: 0, ok: true });
      text = pendingAsk.prompt; onText(text);
      break;
    }
    const stuck = blocked as { callId: string; prompt: string; choices: AskChoice[]; context: string } | null;
    if (stuck && !askCall && !spread) {
      pendingAsk = { id: new ObjectId().toHexString(), toolUseId: stuck.callId, held: results.filter((r) => r.type === 'tool_result' && r.tool_use_id !== stuck.callId), prompt: stuck.prompt, choices: stuck.choices, context: stuck.context };
      toolLog.push({ name: 'ask_user', label: 'A question for you', ms: 0, ok: true });
      text = pendingAsk.prompt; onText(text);
      break;
    }
    if (spread) {
      // The question stands in for the first of those calls: HR's answer comes back as its result, the rest stay refused.
      const firstId = [...spread.ids][0];
      pendingAsk = { id: new ObjectId().toHexString(), toolUseId: firstId, held: results.filter((r) => r.type === 'tool_result' && r.tool_use_id !== firstId), prompt: spread.prompt, choices: spread.choices };
      toolLog.push({ name: 'ask_user', label: 'A question for you', ms: 0, ok: true });
      text = pendingAsk.prompt; onText(text);
      break;
    }
    // Said as it is when the reply is in English; in another language the model says it in that language, next round.
    if (said && (!voice || replyLanguage(question) === 'english')) { text = (said as { text: string }).text; onText(text); break; }
    messages.push({ role: 'user', content: results });
    if (round === maxRounds - 2) incomplete = true;
  }

  if (!text) text = 'That needed more steps than I can take at once. Try a narrower question.';
  // The tables the model chose to show (TABLES line), with the first read on; a tool that spoke for itself keeps its own.
  const fixed = said as { text: string; followUps: string[] } | null;
  let chosenTables: string[] | null = null;
  let chosenColumns: Record<string, string[]> = {};
  if (modelFirst && !fixed) ({ text, chosen: chosenTables, columns: chosenColumns } = takeTables(text));
  let followUps: string[] = [];
  if (voice) ({ text, followUps } = finish(text));
  if (fixed) followUps = fixed.followUps;
  // A question stands alone: its choices are the buttons, and the lookups behind it are not drawn as tables.
  const asking = pendingAsk as OpenAsk | null;
  if (asking) { text = asking.prompt; followUps = asking.choices.map((c) => c.label); tables.length = 0; }
  // A change asked for and nothing prepared (switched off, or not possible): the lookups behind the "can't" are not shown
  // as tables (30 Nov 2026: "make his basic 50lpa" drew his salary, the template's components and everyone on it).
  // Only when the answer says it can't (1 Dec 2026: "summary … to send to the CEO" lost its department table on "send").
  if (modelFirst && !fixed) {
    // The model's choice decides (none when it chose none or said nothing); the rules below are for when it doesn't choose.
    const keep = pickTables(chosenTables, chosenColumns, tables);
    tables.splice(0, tables.length, ...(asking ? [] : keep));
    lookupTables.clear();
  }
  if (!modelFirst && !fixed && !proposalIds.length && (asksForChange(ctx, question) || DO_IT.test(question)) && /\b(can[’']?t|cannot|not able|switched off|isn[’']?t possible)\b/i.test(text)) tables.length = 0;
  // A card was prepared: the card shows the change, so the lookups behind it are not drawn as tables (15 Dec 2026:
  // "delete the template nobody is on" drew every shift template; HR: "no need to show me the rest of the templates").
  // Tables an acting tool returns itself (a missing-details table) stay.
  if (proposalIds.length && lookupTables.size) for (let k = tables.length - 1; k >= 0; k--) if (lookupTables.has(tables[k].title)) tables.splice(k, 1);
  if (voice && tables.length) text = withoutTypedTables(text);
  // Data read but no button back (and nothing prepared): point at the report the numbers came from.
  if (!proposalIds.length) links.push(...defaultLinks(ctx, toolLog.filter((t) => t.ok).map((t) => t.name), links));
  if (voice && !prepare) await remember(ctx.org, ctx.userId, mem, lookups, peopleIn(text, links));
  // One card per change: if the model prepared the same change more than once, only the last one stays; the others are cancelled.
  const prepared = await Promise.all(proposalIds.map((id) => getProposal(ctx.userId, ctx.org, id)));
  const lastOf = new Map(prepared.map((p) => [`${p.kind}|${p.title}`, p.id]));
  const proposals = prepared.filter((p) => lastOf.get(`${p.kind}|${p.title}`) === p.id);
  await Promise.all(prepared.filter((p) => !proposals.includes(p)).map((p) => cancelProposal(ctx.userId, ctx.org, p.id)));
  // The open task is kept for the next message: the request, where it stopped, and the transcript to carry on from.
  // A turn that ended in the middle of a step (a tool spoke for itself) has no transcript worth keeping.
  const turnKind: 'question' | 'preview' | 'answer' = asking ? 'question' : proposals.length ? 'preview' : 'answer';
  if (modelFirst && !prepare) {
    const lastMessage = messages[messages.length - 1];
    const midStep = !asking && (lastMessage?.role !== 'assistant' || (Array.isArray(lastMessage.content) && lastMessage.content.some((b) => b.type === 'tool_use')));
    await saveTask(ctx.org, ctx.userId, {
      request: resumed && task ? task.request : question, status: turnKind, ...(asking ? { ask: asking } : {}),
      cards: proposals.map((p) => ({ id: p.id, title: p.title })), messages: midStep ? [] : messages, guides: [...(ctx.guides ?? [])], notes: [],
    });
  }
  await record({
    org: ctx.org, userId: ctx.userId, kind: 'question', at: new Date(), page, question,
    answer: (text || "I couldn't find an answer to that.").slice(0, 50_000),
    status: incomplete && !asking ? 'incomplete' : 'answered',
    ...(proposals.length ? { proposalIds: proposals.map((p) => p.id) } : {}),
    ...(attachment ? { attachment: { name: attachment.name, kind: attachment.image ? 'image' : 'spreadsheet' } } : {}),
    tools: toolLog, model: SUWI_MODEL, costUsd: total, tokens,
    timing: { path: 'model', totalMs: Date.now() - started, ...(firstTextMs !== undefined ? { firstTextMs } : {}), rounds, live } satisfies Timing,
    ...readNote(first),
    ...(modelFirst && ctx.guides?.size ? { guides: [...ctx.guides] } : {}),
    ...(modelFirst ? { turn: { kind: turnKind, ...(resumed ? { resumed: true } : {}) } } : {}),
  });
  return { answer: { text: text || "I couldn't find an answer to that.", checked, links: links.slice(0, 6), proposals, costUsd: total, ...(tables.length ? { tables: modelFirst && !(said as unknown) ? tables : tablesAsked(question, tables) } : {}), path: 'model', ...(voice || fixed || asking ? { followUps } : {}), ...(modelFirst ? { kind: turnKind } : {}), ...(asking ? { ask: { id: asking.id, prompt: asking.prompt, choices: asking.choices } } : {}) }, live };
}
