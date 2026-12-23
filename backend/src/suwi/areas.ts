/**
 * Which tools a question needs, by area: its words and the page it was asked on pick the areas, and only
 * those areas' tools are offered (plus finding people and help). Used by the full loop (agent.ts) and the
 * router (orchestrator.ts), so the model reads a fraction of the list and answers faster ("speed first",
 * 30 Nov 2026). Nothing recognised: every tool.
 */
import type { SuwiArea, SuwiTool } from './tools';

/**
 * Which areas a question is about, from its words and the page it was asked on: only those areas'
 * tools are offered, so the model reads a fraction of the tool list. Nothing recognised: every tool.
 */
const AREA_WORDS: [SuwiArea, RegExp][] = [
  ['payroll', /\bpay(roll|slip|run)?s?\b|salar|\bctc\b|\btax|\btds\b|\bpf\b|\besi\b|\bpt\b|\blwf\b|labour welfare|statutory|consultant|\blop\b|loss of pay|pay ?days|paid days|bonus|deduct|form ?16|gross|net pay|arrear|gratuity|settlement/],
  ['claims', /claim|\breimb|reimburs|\bbills?\b|expense|receipt|invoice|\bzip\b/],
  ['performance', /\bkpi|review|apprais|performanc|rating|goal|feedback|review cycle|\bcycle (start|open|day)/],
  ['connect', /\bposts?\b|\bpoll|connect|engag|\bfeed\b|survey|relay|\bgames?\b|recogni|kudos|contest|tournament|report(ed)? content|announce|app usage|(logged|signed) in|log(ged)? ?in to the app|us(e|es|ed|ing) the app/],
  ['people', /\bpeople\b|employee|headcount|designation|department|profile|joined|joining|birthday|anniversar|celebrat|gender|\bratio\b|missing|no salary|without (a )?salary|not (been )?set up|document|reports? to|\bteam\b|\bwho is\b/],
  ['settings', /setting|polic|how do i|where (do|can)|\bshift|template|holiday|week ?off|\bhelp\b/],
  ['requests', /\bleave|overtime|correction|check-?in|pending|waiting|approv|request|decid|remind/],
  ['attendance', /\blate\b|absent|attend|punch|\bleave|present|missed|half day|\bwfh\b|work from home|\bin today\b|\bcalendar|geotag|location|face (check|id)|\bface\b|\bmark\b|history|decided|declined|balances?|\bshift/],
  ['people', /access|admin|exit|leaving|resign|offboard|import|joiner|new hire|export|download|spreadsheet|excel|csv/],
  ['people', /\boffers?\b|candidate|onboard|clearance|handover|abscond|relieving|\bletters?\b|buddy|joining form|ticket|support desk|placement|account limit|who changed|activity/],
  ['settings', /organi[sz]ation|company (details|profile|address|name)|sender|reply-?to|registered (name|address)/],
];
const PAGE_AREAS: [RegExp, SuwiArea][] = [
  [/pay|salary|tax|fbp|form16|statutory/, 'payroll'], [/reimburs|claim|bill/, 'claims'], [/kpi|feedback|cycle|review/, 'performance'],
  [/connect|engage|game|post|poll|contest/, 'connect'], [/employee|people|access|designation|import|bulk|onboarding|offboarding|exit|support|placement|lifecycle/, 'people'],
  [/leave|overtime|attendance|regulari|oolcheck|request/, 'requests'], [/punch|calendar|attendance|shift|report/, 'attendance'], [/setting|setup|template|polic/, 'settings'],
];
/** Always offered: finding people, the help pages and the explanation cards, which most answers lean on. */
const ALWAYS = new Set(['search_people', 'person_details', 'dashboard_help', 'explain']);
/**
 * The model API takes at most 128 tools per request. With Suwi's 200+ tools, a question whose area isn't
 * recognised (or that spans several) would send more and fail outright (seen in the Playbook exam, 30 Nov
 * 2026: "array too long"). So the list is capped: the always-useful tools first, then tools whose area the
 * question names, then tools whose name or description shares the question's words. Fewer tools also means
 * a shorter prompt and a faster answer.
 */
export const MAX_TOOLS = 120;
const STOP = new Set(['the', 'a', 'an', 'for', 'of', 'to', 'in', 'on', 'and', 'or', 'is', 'are', 'my', 'me', 'all', 'who', 'what', 'how', 'can', 'you', 'please', 'with', 'from', 'this', 'that', 'it', 'do', 'does', 'i', 'we', 'our', 'be', 'by', 'at', 'as']);
const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.replace(/(ies|es|s)$/, '')));

function capped(tools: SuwiTool[], question: string, areas: Set<SuwiArea>): SuwiTool[] {
  if (tools.length <= MAX_TOOLS) return tools;
  const q = words(question);
  const score = (t: SuwiTool) => {
    if (ALWAYS.has(t.name)) return 1e6;
    const name = words(t.name.replace(/_/g, ' '));
    const desc = words(t.description.slice(0, 400));
    let n = 0;
    for (const w of q) { if (name.has(w)) n += 10; else if (desc.has(w)) n += 2; }
    return (areas.has(t.area) ? 1000 : 0) + n * 10 + (t.acts ? 0 : 1);
  };
  return tools.map((t) => ({ t, s: score(t) })).sort((a, b) => b.s - a.s).slice(0, MAX_TOOLS).map((x) => x.t);
}

/** The tools that read an attached sheet: offered whenever one is loaded, whatever the message says ("add these", "upload this"). */
const SHEET_TOOLS = new Set(['prepare_bulk_assign', 'people_import_plan', 'prepare_people_import', 'leave_balance_import_plan', 'prepare_leave_balance_import']);
const REGISTER_TOOLS = new Set(['salary_register_plan', 'prepare_salary_register_setup', 'prepare_register_run', 'payroll_register_check', 'prepare_payroll_from_sheet']);

export function relevantTools(tools: SuwiTool[], question: string, page: string, sheet?: { salaryRegister?: boolean }): SuwiTool[] {
  if (sheet) {
    const forSheet = (t: SuwiTool) => SHEET_TOOLS.has(t.name) || (sheet.salaryRegister === true && REGISTER_TOOLS.has(t.name));
    const rest = relevantTools(tools.filter((t) => !forSheet(t)), question, page);
    const mine = tools.filter(forSheet);
    return [...mine, ...rest.slice(0, Math.max(0, MAX_TOOLS - mine.length))];
  }
  const q = question.toLowerCase();
  const areas = new Set<SuwiArea>(AREA_WORDS.filter(([, re]) => re.test(q)).map(([a]) => a));
  if (!areas.size) return capped(tools, question, areas);
  for (const [re, a] of PAGE_AREAS) if (re.test(page)) areas.add(a);
  // Requests and attendance answer each other's questions (approved leave is attendance).
  if (areas.has('requests') || areas.has('attendance')) { areas.add('requests'); areas.add('attendance'); }
  const picked = tools.filter((t) => areas.has(t.area) || ALWAYS.has(t.name));
  return capped(picked.length ? picked : tools, question, areas);
}
