/**
 * Words in a question, for Suwi's learning loop (misses.ts, lessons.ts): which questions are
 * alike (a rephrase, a group of misses, a lesson that fits), and how to take names and amounts
 * out of a question before it is kept in a lesson or shown to the drafting model.
 *
 * Deliberately simple: lower-case words, filler words dropped, a light plural/-ing trim, and
 * the overlap of the two word sets (Jaccard). No model, no embeddings.
 */
import { normalQuestion } from './kept';

/** Words that say nothing about what is asked: English and the Hinglish Suwi hears most. */
const FILLER = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'am', 'of', 'for', 'to', 'in', 'on', 'at', 'by', 'from', 'with', 'about',
  'me', 'my', 'mine', 'i', 'we', 'our', 'us', 'you', 'your', 'it', 'its', 'this', 'that', 'these', 'those', 'there', 'here',
  'what', 'whats', 'which', 'who', 'whom', 'whose', 'how', 'when', 'where', 'why', 'do', 'does', 'did', 'can', 'could', 'would', 'will', 'should',
  'please', 'pls', 'kindly', 'show', 'tell', 'give', 'list', 'get', 'let', 'know', 'want', 'need', 'and', 'or', 'any', 'all', 'some', 'so', 'just', 'now',
  'hai', 'hain', 'kya', 'ka', 'ki', 'ke', 'ko', 'se', 'me', 'mein', 'karo', 'kar', 'do', 'de', 'batao', 'bata', 'dikhao', 'hua', 'ho', 'aur', 'ya', 'kaun', 'kitne', 'kitna',
]);

/** "<person>", "<n>" and the like: placeholders, never a word to match on. */
const PLACEHOLDER = /^<[^>]+>$/;

function stem(w: string): string {
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

/** The question's words that carry meaning, as a set. */
export function questionWords(q: string): Set<string> {
  const out = new Set<string>();
  for (const raw of normalQuestion(q).replace(/<[^>\s]+>/g, ' ').split(/[^\p{L}\p{N}']+/u)) {
    const w = raw.replace(/'s$/, '').replace(/'/g, '');
    if (!w || w.length < 2 || FILLER.has(w) || PLACEHOLDER.test(w)) continue;
    out.add(stem(w));
  }
  return out;
}

/** How alike two word sets are: shared words over all words (0 to 1). */
export function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const w of a) if (b.has(w)) shared += 1;
  return shared / (a.size + b.size - shared);
}

export const similarity = (a: string, b: string) => overlap(questionWords(a), questionWords(b));

/**
 * The question with what could identify someone or reveal pay taken out: the company's people's
 * names (any part of a name, from `nameWords`) become <person>, amounts become <amount>, long
 * numbers (ids, phone numbers) <n>. Used before a question goes into a lesson or to the model.
 */
export function maskQuestion(q: string, nameWords: Set<string>): string {
  let s = q
    .replace(/(?:₹|rs\.?|inr)\s*[\d,]+(?:\.\d+)?(?:\s*(?:lakh|lakhs|lac|crore|cr|k))?/gi, '<amount>')
    .replace(/\b\d[\d,]*(?:\.\d+)?\s*(?:lakh|lakhs|lac|crore|cr)\b/gi, '<amount>')
    .replace(/\b(?!20\d\d\b)\d{4,}\b/g, '<n>')
    .replace(/\S+@\S+\.\S+/g, '<email>');
  if (nameWords.size) {
    s = s.replace(/[\p{L}][\p{L}'’.-]*/gu, (w) => {
      const bare = w.toLowerCase().replace(/['’]s$/, '').replace(/[.'’-]+$/, '');
      if (!nameWords.has(bare)) return w;
      return /['’]s$/i.test(w) ? '<person>\'s' : '<person>';
    });
    // "Riya Sen" became "<person> <person>": one placeholder is enough.
    s = s.replace(/<person>(?:\s+<person>)+/g, '<person>');
  }
  return s;
}

/**
 * Parts of people's names worth masking: three letters or more, and not an everyday word a
 * question uses (a person called "Sales" or "Leave" must not hide the question's meaning).
 */
export function nameWordsOf(names: string[]): Set<string> {
  const common = new Set(['leave', 'sales', 'design', 'team', 'payroll', 'admin', 'office', 'today', 'month', 'week', 'late', 'pending', 'shift', 'claim', 'claims', 'review', 'support', 'test', 'user', 'manager', 'employee', 'people']);
  const out = new Set<string>();
  for (const n of names) {
    for (const part of String(n ?? '').toLowerCase().split(/[^\p{L}]+/u)) {
      if (part.length >= 3 && !common.has(part) && !FILLER.has(part)) out.add(part);
    }
  }
  return out;
}
