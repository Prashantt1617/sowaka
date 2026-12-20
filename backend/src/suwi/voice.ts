/**
 * How Suwi sounds (the "Suwi Upgrade Plan", 30 Nov 2026): short, warm and
 * plain, like an HR colleague, not a report generator. The rules go into every
 * writer's instructions; `finish` strips the stock phrases a model still slips
 * in and reads the follow-up questions the writer offers on its last line
 * (NEXT: a | b | c), which the panel shows as buttons.
 *
 * On for the companies in SUWI_NEXT_ORGS (comma-separated; `*` for everyone).
 * Default: Sowaka Test and Convrse (30 Nov 2026, the owner: "rollout in convrse directly").
 */
import type { SuwiTable } from './tools';

export function voiceOn(org: string): boolean {
  const list = (process.env.SUWI_NEXT_ORGS ?? 'sowaka,convrse').split(',').map((s) => s.trim()).filter(Boolean);
  return list.includes('*') || list.includes(org);
}

/** Stock phrases Suwi never writes (the voice rules below; `finish` strips any a model still writes). */
export const BANNED_PHRASES = [
  'Based on the data', 'According to the records', 'Here is the list', 'Here are the details', 'I hope this helps',
  'Let me know if you need anything else', 'Feel free to ask', 'Please note that', 'As an AI', "I don't have the ability to",
];

export const VOICE_RULES = `Voice: a warm HR colleague. A personal or workplace concern (a difficult or toxic manager, a conflict, harassment, stress, feeling unsafe) gets care, not a lookup: in two or three short lines, acknowledge it, then the right place: raise it in confidence on the Support Desk (in the app: Profile › Help › Support Desk, or Actions › Support Desk) or talk to HR directly; for sexual harassment, the company's Internal Committee (POSH). Never take sides, judge or act against anyone, and never mention the page they are on. Answer exactly what was asked and nothing else: one thing asked = one thing answered (asked the amount? give the amount only). No extra figures in brackets, counts, facts, lists, tips, caveats ("can still change", "subject to", "please note") or heads-ups they didn't ask for. Answer first in 1–2 short lines, then stop; under 60 words unless a table or draft is needed. Use names, counts and dates. For a list of people, name the first 3 in the sentence, then "and N more" (the table under your answer has them all); never describe the table or your rows. Reply in the language and script of their latest message (not earlier ones): Hindi typed in English letters gets Hinglish in English letters, Devanagari gets Devanagari. No emoji unless they use one. Never write "Based on the data", "Here is the list", "I hope this helps", "Let me know if…", "Feel free to ask", "Please note", or repeat the question. Can't do it: one line plus the page to do it in; if Sowaka can't do it at all (it needs customisation), say so in one line and offer to raise a ticket with the Sowaka support team. Ask a question back only if the answer really depends on it; otherwise state your assumption briefly. Never talk about your data or rows ("the data provided", "first 10 rows", "the table shows only") or the page they asked from ("on the overview page"): just answer.`;

/** Words only Hindi typed in English letters uses (never ordinary English words such as "to", "me", "par"). */
const HINGLISH = new Set(['hai', 'hain', 'kya', 'kaun', 'kitne', 'kitna', 'kitni', 'batao', 'bata', 'dikhao', 'dikha', 'karo', 'kardo', 'kar', 'chahiye', 'nahi', 'nahin', 'kyun', 'kyu', 'kaise', 'aaj', 'kal', 'mein', 'ka', 'ki', 'ke', 'ko', 'wale', 'wala', 'wali', 'kis', 'kab', 'kahan', 'liye', 'abhi', 'sabhi', 'sab', 'unka', 'uska', 'mera', 'meri', 'humare', 'hua', 'hui', 'raha', 'rahe', 'gaya', 'gaye', 'diya', 'aur', 'bhi', 'tha', 'the_', 'hoga', 'karna', 'dena', 'lena', 'jo', 'yeh', 'ye', 'woh', 'vo', 'ajj', 'aj', 'kon', 'koun', 'pr', 'pe', 'ek', 'sunao', 'bolo', 'btao', 'dikhado', 'karna', 'krna', 'kro', 'krdo', 'kitni', 'konsa', 'kaunsa', 'kisne', 'kiska', 'kiski', 'unke', 'iske', 'uske', 'humko', 'mujhe', 'muje', 'tum', 'aap', 'apna', 'hoga', 'hogi', 'gyi', 'gaya', 'thi', 'hu', 'hoon', 'hy', 'nhi', 'mai', 'mein', 'liye', 'wala', 'chahiye', 'chaiye',
  // 7 Dec 2026: "is excel se naye log add kar do" was answered in English (one known word).
  'se', 'naye', 'naya', 'nayi', 'logo', 'logon', 'isko', 'inko', 'unko', 'isme', 'usme', 'inhe', 'unhe', 'sabko', 'daalo', 'dalo', 'kardijiye', 'kijiye', 'dijiye', 'dedo', 'banao', 'bhejo', 'hatao', 'lagao', 'wapas', 'krke', 'karke', 'toh', 'phir', 'sirf']);

/**
 * The language Suwi answers in, decided from the latest message alone (30 Nov 2026: "who are on leave today under
 * inderjeet" got a Hinglish answer because earlier turns were Hinglish). Devanagari → Hindi in Devanagari; two or more
 * Hinglish words → Hinglish in English letters; anything else → English. Code decides, so the model can't drift.
 */
export function replyLanguage(question: string): 'english' | 'hinglish' | 'devanagari' {
  if (/[\u0900-\u097F]/.test(question)) return 'devanagari';
  const words: string[] = question.toLowerCase().match(/[a-z]+/g) ?? [];
  // Asked for Hindi outright ("hindi m ek joke sunao", "reply in hindi"): Hinglish in English letters.
  if (words.includes('hindi') && !/\b(english|angrezi)\b/.test(question.toLowerCase())) return 'hinglish';
  return words.filter((w) => HINGLISH.has(w)).length >= 2 ? 'hinglish' : 'english';
}

/**
 * Hinglish "kal" is yesterday or tomorrow, "parso" the day before or after: the verb decides (1 Dec 2026: "aur kal
 * kitne the?" was read as tomorrow twice). Worked out here and given to the model as a note, not left to it.
 */
export function dayHint(question: string, today: string): string {
  const q = ` ${question.toLowerCase()} `;
  const kal = /\bkal\b/.test(q), parso = /\bparso\b|\bparson\b/.test(q);
  if (!kal && !parso) return '';
  const past = /\b(tha|the|thi|thay|thhe|aaye|aaya|aayi|aye|aya|ayi|hua|hui|huye|hue|kiya|kiye|ki thi|gaye|gaya|gayi|gya|gyi|liya|li|rahe the|raha tha|rahi thi|absent the|late the|present the)\b/.test(q);
  const shift = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const n = (parso ? 2 : 1) * (past ? -1 : 1);
  return `"${parso ? 'parso' : 'kal'}" here means ${past ? (parso ? 'the day before yesterday' : 'yesterday') : (parso ? 'the day after tomorrow' : 'tomorrow')}: ${shift(n)}.`;
}

/** The line added under the question for the model that writes the answer. */
export function replyIn(question: string): string {
  const l = replyLanguage(question);
  const lang = l === 'devanagari' ? 'Hindi in Devanagari script' : l === 'hinglish' ? 'Hinglish (Hindi in English letters)' : 'plain English only, no Hindi or Hinglish words, even if earlier messages were in Hinglish';
  return `Reply in ${lang}. Use the words they used and the dashboard's names for things (e.g. "on leave", "reporting to", "Leave requests", "Payroll run").`;
}

/**
 * Whether a lookup's table is shown is the model's choice (owner, 17 Dec 2026: "let the model itself decide in what
 * format it wants to answer" instead of a rule per kind of question). Lookups offer their tables as T1, T2…; the
 * model names the ones to show on a TABLES line, and none is shown unless it does.
 */
export const TABLES_RULE = `- Format is yours to choose. Lookups may offer tables (T1, T2…); none is shown unless you choose it, and the answer is normally TABLES: none. Choose a table only when the question itself asks for the list ("list", "who all", "show everyone", "which people", a download) or to compare several things side by side. A figure, a count, a summary ("how did X do", "summarise"), an explanation, a question back or a change on a card is sentences only, even when a table is offered. Follow what HR here has taught you about tables. On its own line at the end (before NEXT, if you write one), exactly: TABLES: T1 (several: TABLES: T1, T2; none: TABLES: none). Show only the columns the question is about, named as offered: TABLES: T1 [Who, Department, Missed punches]. If you show a table, don't repeat its rows in your text; if you don't, name the first 3 and say how many more. A lookup's note that HR "sees them all in the table" holds only for a table you show.`;

/**
 * The tables the model chose, and its answer without the TABLES line. null: it wrote no TABLES line. A choice may name
 * the columns to keep ("T1 [Who, Missed punches]"; 20 Dec 2026, Convrse: "I'm asking about missed punches, why is it
 * giving late and early exits also"): the model shapes the table, the rows still come from the lookup.
 */
export function takeTables(raw: string): { text: string; chosen: string[] | null; columns: Record<string, string[]> } {
  const m = /(?:^|\n)\s*(?:\*\*)?TABLES(?:\*\*)?:\s*([^\n]*)/i.exec(raw);
  if (!m) return { text: raw, chosen: null, columns: {} };
  const columns: Record<string, string[]> = {};
  const chosen: string[] = [];
  if (!/^\s*none\b/i.test(m[1])) {
    for (const c of m[1].matchAll(/\bT(\d{1,2})\b(?:\s*\[([^\]]*)\])?/gi)) {
      const id = `T${c[1]}`;
      if (!chosen.includes(id)) chosen.push(id);
      const cols = (c[2] ?? '').split(',').map((x) => x.trim()).filter(Boolean);
      if (cols.length) columns[id] = cols;
    }
  }
  return { text: (raw.slice(0, m.index) + raw.slice(m.index + m[0].length)).replace(/\n{3,}/g, '\n\n').trim(), chosen, columns };
}

/** A table with only the columns named (in the table's own order, case ignored); all of them when none named matches. */
export function withColumns(tb: SuwiTable, names: string[] | undefined): SuwiTable {
  if (!names?.length) return tb;
  const want = new Set(names.map((n) => n.toLowerCase()));
  const keep = tb.columns.map((c, k) => (want.has(c.toLowerCase()) ? k : -1)).filter((k) => k >= 0);
  if (!keep.length || keep.length === tb.columns.length) return tb;
  return { ...tb, columns: keep.map((k) => tb.columns[k]), rows: tb.rows.map((r) => keep.map((k) => r[k])) };
}

/** The chosen tables, each cut to the columns the model named. */
export function pickTables(chosen: string[] | null, columns: Record<string, string[]>, offered: SuwiTable[]): SuwiTable[] {
  return (chosen ?? []).map((id) => { const tb = offered[Number(id.slice(1)) - 1]; return tb ? withColumns(tb, columns[id]) : undefined; }).filter((tb): tb is SuwiTable => Boolean(tb));
}

export const NEXT_RULE = `- Last line, exactly: NEXT: <q> | <q> | <q> (2–3 likely next questions, ≤7 words, as they'd type them; after a clarifying question, the choices instead).`;

/** Lines a model adds that say nothing; removed from the start or end of an answer. */
const STOCK_OPENERS = /^(?:based on (?:the )?(?:data|records|information)(?: (?:available|provided|i have))?,?\s*|according to (?:the )?(?:data|records),?\s*|sure[,!]\s*|certainly[,!]\s*|great question[,!]\s*)/i;
const CAVEATS = /\s*(?:(?:these |the )?(?:figures|numbers|amounts|totals)[^.]{0,40}(?:can|may|might) (?:still )?change[^.]*\.|(?:this|these) (?:is|are) subject to change[^.]*\.|please note[^.]*\.|(?:some |a few )?punches (?:may|might|can) still[^.]*\.|this covers working days only[^.]*\.)\s*$/i;
const STOCK_CLOSERS = /\n*(?:(?:please )?(?:let me know|feel free to (?:ask|reach out))[^\n]*|i hope (?:this|that) helps[^\n]*|is there anything else[^\n]*|happy to help[^\n]*)\s*$/i;

export interface Finished { text: string; followUps: string[] }

/** The answer without its NEXT line, stock phrases removed, and the follow-ups it offered. */
/** Web links the model wrote itself (30 Nov 2026: "[Revise it in the dashboard](https://dashboard.sowaka.com)", a made-up
 * address). Suwi's own buttons come from the tools; any http(s) link in the text is dropped and its words kept. */
export function withoutWebLinks(text: string): string {
  return text.replace(/\[([^\]]+)\]\((?:https?:)?\/\/[^)\s]+\)/g, '$1').replace(/(?:^|\s)https?:\/\/\S+/g, '');
}

export function finish(raw: string): Finished {
  let text = withoutWebLinks(raw.trim());
  let followUps: string[] = [];
  // Usually its own last line, but models sometimes put it after the last sentence on the same line.
  const m = /(?:^|\s)(?:\*\*)?NEXT(?:\*\*)?:\s*([^\n]+?)\s*$/.exec(text);
  if (m) {
    followUps = m[1].split('|').map((s) => s.trim().replace(/^["“]|["”]$/g, '')).filter((s) => s.length > 1 && s.length <= 60).slice(0, 3);
    text = text.slice(0, m.index).trim();
  }
  for (let i = 0; i < 2; i++) text = text.replace(STOCK_CLOSERS, '').replace(CAVEATS, '').trim();
  text = text.replace(STOCK_OPENERS, '');
  if (text) text = text[0].toUpperCase() + text.slice(1);
  return { text, followUps };
}

/**
 * When the panel already draws the lists as tables under the answer, a pipe table the model typed anyway is
 * the same rows twice: it's taken out (the sentence around it stays).
 */
export function withoutTypedTables(text: string): string {
  const out = text.split('\n').filter((l) => !/^\s*\|.*\|\s*$/.test(l));
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** While streaming: hide a NEXT or TABLES line that has started, so it never flashes up as text. */
export function streamable(soFar: string): string {
  // Anything from "NEXT:" or "TABLES:" on (own line or mid-line), or a trailing start of either ("NE", "TAB").
  const at = soFar.search(/(?:^|\s)(?:\*\*)?(?:NEXT|TABLES)(?:\*\*)?:/);
  if (at >= 0) return soFar.slice(0, at).trimEnd();
  const tail = /(?:^|\s)(?:\*\*)?(N|NE|NEX|NEXT|TA|TAB|TABL|TABLE|TABLES)$/.exec(soFar);
  return tail ? soFar.slice(0, tail.index).trimEnd() : soFar;
}

/** Follow-ups for answers made without a writer (instant answers and the planner), by what was answered. */
export const FIXED_FOLLOW_UPS: Record<string, string[]> = {
  attendance: ["Who's off tomorrow?", 'Who was late this week?', 'Any pending leave requests?'],
  pending: ['Which are older than 3 days?', 'Who is on leave this week?', 'What needs my attention today?'],
  balance: ['Who has no leave left?', 'Leave taken this month', 'Pending leave requests'],
  period: ['Same for last month', 'Who was absent most?', 'Which department is worst?'],
  attention: ['Which requests are oldest?', 'Who is absent today?', 'Pending claims to check'],
};
