/**
 * Only the tables the question asked about (30 Nov 2026, HR: "I asked only about on leave today; it should show
 * those names and that table, not everything. Apply this rule for every response"). A lookup often returns several
 * lists (a day's attendance: on leave, late, absent, not punched in…); when the question names one or more of
 * them, only those are drawn. A broad question ("attendance today") keeps them all. Hinglish words count too.
 */
import type { SuwiTable } from './tools';

const TOPICS: { ask: RegExp; title: RegExp }[] = [
  { ask: /\bleaves?\b|chh?utti|\boff (today|tomorrow)|\bon leave\b/i, title: /\bleave\b/i },
  { ask: /\blate\b|der se|late aay/i, title: /\blate\b/i },
  { ask: /\babsent|gair ?hazir|nahi? aay|didn'?t come|not come\b/i, title: /\babsent\b/i },
  { ask: /not punched|haven'?t punched|no punch|punch(ed)? in yet|abhi tak (nahi|nahin)/i, title: /not punched/i },
  { ask: /missed punch|missing punch|forgot to punch/i, title: /missed/i },
  { ask: /\bearly\b|jaldi/i, title: /\bearly\b/i },
  { ask: /overtime|\bot\b/i, title: /overtime/i },
  { ask: /claims?\b|reimburs|bills?\b/i, title: /claim|reimburs|bill/i },
  { ask: /correction|regulari[sz]/i, title: /correction/i },
  { ask: /out of location|geotag|outside (the )?office/i, title: /location|office/i },
];

export function tablesAsked(question: string, tables: SuwiTable[]): SuwiTable[] {
  if (tables.length <= 1) return tables;
  const asked = TOPICS.filter((t) => t.ask.test(question));
  if (!asked.length) return tables;
  const kept = tables.filter((tb) => asked.some((t) => t.title.test(tb.title)));
  return kept.length ? kept : tables;
}
