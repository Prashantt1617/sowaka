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

export function voiceOn(org: string): boolean {
  const list = (process.env.SUWI_NEXT_ORGS ?? 'sowaka,convrse').split(',').map((s) => s.trim()).filter(Boolean);
  return list.includes('*') || list.includes(org);
}

/** Stock phrases Suwi never writes (the voice rules below; the playbook exam checks every answer for them). */
export const BANNED_PHRASES = [
  'Based on the data', 'According to the records', 'Here is the list', 'Here are the details', 'I hope this helps',
  'Let me know if you need anything else', 'Feel free to ask', 'Please note that', 'As an AI', "I don't have the ability to",
];

export const VOICE_RULES = `How you sound:
- Talk like a helpful HR colleague sitting next to them: warm, plain, short. Lead with the answer in one or two lines, then stop.
- Use people's names, not "employees" or "records". Say how many, who and when: "12 people are off today, 30 Nov."
- Under 60 words unless a table or a draft is needed. One idea per sentence.
- Reply in the language they write in; if they write Hinglish, reply in simple Hinglish.
- Never write: ${BANNED_PHRASES.map((p) => `"${p}"`).join(', ')}. Don't repeat their question back, and don't sign off.
- If you can't do something, say so in one line and give the fastest way to do it, with the page name: "I can't approve overtime yet. It's one click in Overtime › Pending."
- Ask a clarifying question only when the answer really depends on it (two people with the same name, no date for a change). Otherwise go with the obvious reading and mention what you assumed in a few words.
- At most one heads-up per answer, only when it matters ("3 of them have no leave left").`;

export const NEXT_RULE = `- End with ONE last line, exactly: NEXT: <question> | <question> | <question>
  Two or three short questions (at most 7 words each) this person would likely ask next, which you could answer with their access, written as they would type them ("Only Design?", "Who's off tomorrow?", "Approve all of them"). When you asked a clarifying question, list the choices instead ("Rahul Verma, Sales | Rahul Jain, Design"). Nothing after it.`;

/** Lines a model adds that say nothing; removed from the start or end of an answer. */
const STOCK_OPENERS = /^(?:based on (?:the )?(?:data|records|information)(?: (?:available|provided|i have))?,?\s*|according to (?:the )?(?:data|records),?\s*|sure[,!]\s*|certainly[,!]\s*|great question[,!]\s*)/i;
const STOCK_CLOSERS = /\n*(?:(?:please )?(?:let me know|feel free to (?:ask|reach out))[^\n]*|i hope (?:this|that) helps[^\n]*|is there anything else[^\n]*|happy to help[^\n]*)\s*$/i;

export interface Finished { text: string; followUps: string[] }

/** The answer without its NEXT line, stock phrases removed, and the follow-ups it offered. */
export function finish(raw: string): Finished {
  let text = raw.trim();
  let followUps: string[] = [];
  // Usually its own last line, but models sometimes put it after the last sentence on the same line.
  const m = /(?:^|\s)(?:\*\*)?NEXT(?:\*\*)?:\s*([^\n]+?)\s*$/.exec(text);
  if (m) {
    followUps = m[1].split('|').map((s) => s.trim().replace(/^["“]|["”]$/g, '')).filter((s) => s.length > 1 && s.length <= 60).slice(0, 3);
    text = text.slice(0, m.index).trim();
  }
  for (let i = 0; i < 2; i++) text = text.replace(STOCK_CLOSERS, '').trim();
  text = text.replace(STOCK_OPENERS, '');
  if (text) text = text[0].toUpperCase() + text.slice(1);
  return { text, followUps };
}

/** While streaming: hide a NEXT line that has started, so it never flashes up as text. */
export function streamable(soFar: string): string {
  // Anything from "NEXT:" on (own line or mid-line), or a trailing start of it ("NE", "NEX").
  const at = soFar.search(/(?:^|\s)(?:\*\*)?NEXT(?:\*\*)?:/);
  if (at >= 0) return soFar.slice(0, at).trimEnd();
  const tail = /(?:^|\s)(?:\*\*)?(N|NE|NEX|NEXT)$/.exec(soFar);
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
