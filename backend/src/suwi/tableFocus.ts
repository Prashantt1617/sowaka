/**
 * Only the tables the question asked about (30 Nov 2026, HR: "I asked only about on leave today; it should show
 * those names and that table, not everything. Apply this rule for every response"). A lookup often returns several
 * lists (a day's attendance: on leave, late, absent, not punched in…); when the question names one or more of
 * them, only those are drawn. A broad question ("attendance today") keeps them all. Hinglish words count too.
 */
import type { SuwiTable } from './tools';

const TOPICS: { ask: RegExp; title: RegExp }[] = [
  { ask: /\bleaves?\b|chh?utti|\boff (today|tomorrow)|\bon leave\b|\bwho'?s off\b/i, title: /\bleave\b/i },
  { ask: /\blate\b|der se|late aay/i, title: /\blate\b/i },
  { ask: /\babsent|gair ?hazir|nahi? aay|didn'?t come|not come\b/i, title: /\babsent\b/i },
  { ask: /not punched|haven'?t punched|no punch|punch(ed)? in yet|abhi tak (nahi|nahin)/i, title: /not punched/i },
  { ask: /missed punch|missing punch|forgot to punch/i, title: /missed/i },
  { ask: /\bearly\b|jaldi/i, title: /\bearly\b/i },
  { ask: /overtime|\bot\b/i, title: /overtime/i },
  { ask: /claims?\b|reimburs|bills?\b/i, title: /claim|reimburs|bill/i },
  { ask: /correction|regulari[sz]/i, title: /correction/i },
  { ask: /out of location|geotag|outside (the )?office/i, title: /location|office/i },
  { ask: /\bjoin|new hire|joiner|onboard/i, title: /join|onboard/i },
  { ask: /leaving|resign|\bexit|left the company|notice period|offboard/i, title: /exit|leav|offboard|notice/i },
  { ask: /missing|without (a |an )?(pan|bank|uan|salary|manager|shift)|no (pan|bank|uan|salary|manager|shift)/i, title: /missing|without|no /i },
  { ask: /birthday|anniversar/i, title: /birthday|anniversar/i },
  { ask: /review|kpi|appraisal|feedback/i, title: /review|kpi|feedback/i },
];

const STOP = new Set(['the', 'a', 'an', 'of', 'in', 'on', 'for', 'and', 'or', 'to', 'who', 'what', 'which', 'how', 'many', 'is', 'are', 'was', 'were', 'show', 'me', 'list', 'all', 'my', 'our', 'today', 'this', 'last', 'next', 'week', 'month', 'kon', 'kaun', 'hai', 'hain', 'ka', 'ki', 'ke', 'aaj', 'ajj', 'suwi', 'please', 'with', 'by', 'from', 'than', 'more', 'less']);
const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.replace(/(ies|es|s)$/, '')));

/**
 * The tables to draw for this question: by the named topics above, else by shared words between the question and
 * the table titles (any area: claims, KPIs, joiners, exits…). A table nothing in the question points to is dropped
 * when another one is pointed to; a broad question that names none keeps them all.
 */
export function tablesAsked(question: string, tables: SuwiTable[]): SuwiTable[] {
  if (!tables.length) return tables;
  const asked = TOPICS.filter((t) => t.ask.test(question));
  if (asked.length) {
    const kept = tables.filter((tb) => asked.some((t) => t.title.test(tb.title)));
    if (kept.length) return kept;
    // A question about one thing never gets another thing's table (30 Nov 2026: "who's on leave today" with nobody on
    // leave drew the not-punched-in list), even when that is the only table; a table no topic names (e.g. "Waiting on a
    // decision" for claims) stays.
    const others = TOPICS.filter((t) => !asked.includes(t));
    return tables.filter((tb) => !others.some((t) => t.title.test(tb.title)));
  }
  if (tables.length === 1) return tables;
  const q = words(question);
  const scored = tables.map((tb) => ({ tb, n: [...words(tb.title.split(' · ')[0])].filter((w) => q.has(w)).length }));
  const best = Math.max(...scored.map((s) => s.n));
  return best > 0 ? scored.filter((s) => s.n === best).map((s) => s.tb) : tables;
}
