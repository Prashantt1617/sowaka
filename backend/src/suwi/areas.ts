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
  ['payroll', /\bpay(roll|slip|run)?s?\b|salar|\bctc\b|\btax|\btds\b|\bpf\b|\besi\b|bonus|deduct|form ?16|gross|net pay|arrear|gratuity|settlement/],
  ['claims', /claim|reimburs|\bbills?\b|expense|receipt|\bzip\b/],
  ['performance', /\bkpi|review|apprais|performanc|rating|goal|feedback|review cycle|\bcycle (start|open|day)/],
  ['connect', /\bposts?\b|\bpoll|connect|engag|\bfeed\b|survey|relay|\bgames?\b|recogni|kudos|contest|tournament|report(ed)? content|announce|app usage|(logged|signed) in|log(ged)? ?in to the app|us(e|es|ed|ing) the app/],
  ['people', /\bpeople\b|employee|headcount|designation|department|profile|joined|joining|birthday|missing|document|reports? to|\bteam\b|\bwho is\b/],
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
export function relevantTools(tools: SuwiTool[], question: string, page: string): SuwiTool[] {
  const q = question.toLowerCase();
  const areas = new Set<SuwiArea>(AREA_WORDS.filter(([, re]) => re.test(q)).map(([a]) => a));
  if (!areas.size) return tools;
  for (const [re, a] of PAGE_AREAS) if (re.test(page)) areas.add(a);
  // Requests and attendance answer each other's questions (approved leave is attendance).
  if (areas.has('requests') || areas.has('attendance')) { areas.add('requests'); areas.add('attendance'); }
  const picked = tools.filter((t) => areas.has(t.area) || ALWAYS.has(t.name));
  return picked.length ? picked : tools;
}
