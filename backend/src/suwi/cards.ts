// What became of the cards Suwi made for someone in the last half hour, so she never gets it wrong.
//
// 7 Dec 2026, a real chat: HR pressed Confirm, three employees were added, and to "have you added them?" Suwi
// said "No, the import still needs your confirmation". She only has the chat's words, and pressing Confirm is
// not a message. So: "is it done?" and "I confirm" are answered here from the cards themselves, with no model;
// and when the model does answer, it is told what happened to each card.
import { proposalsCol } from './store';

export interface CardNow { title: string; status: string; message?: string; at: Date }

/** This person's cards from the last half hour, the latest thing that happened first. */
export async function recentCards(org: string, userId: string): Promise<CardNow[]> {
  const rows = await proposalsCol().find({ org, userId, createdAt: { $gte: new Date(Date.now() - 30 * 60_000) } }, { projection: { title: 1, status: 1, message: 1, createdAt: 1, decidedAt: 1 } }).sort({ createdAt: -1 }).limit(8).toArray();
  return rows
    // A card replaced by a newer one for the same change is not a thing that happened.
    .filter((r) => !(r.status === 'cancelled' && /^Replaced by a newer card/.test(r.message ?? '')))
    .map((r) => ({ title: r.title, status: r.status, ...(r.message ? { message: r.message } : {}), at: r.decidedAt ?? r.createdAt }))
    .sort((a, b) => b.at.getTime() - a.at.getTime());
}

const STATUS = /\b(have|did|has|is|are|was|were)\b[^?]{0,40}\b(added|imported|created|saved|applied|done|updated|confirmed|gone through)\b|^(is it |all |it'?s )?done\s*\??$|\b(ho gaya|ho gya|ho gaye|kar diya|kr diya|hua kya)\b/i;
const ABOUT_IT = /\b(them|it|they|these|those|that|this|import|card|changes?|employees|people)\b|^(is it |all |it'?s )?done\s*\??$|\b(ho gaya|ho gya|ho gaye|kar diya|kr diya|hua kya)\b/i;
const CONFIRM = /^(i |yes,? |ok(ay)?,? |please |pls )?(confirm(ed)?|approve(d)?|go ahead|proceed|do it|add them|import them)\b[\s.!]*$/i;
/** The words that can only mean the button: "go ahead" or "add them" may as well answer a question, or be about a new sheet. */
const CONFIRM_WORD = /\b(confirm(ed)?|approve(d)?)\b/i;

/** Whether a message could be about a card (asked before the cards are read, so other questions cost nothing). */
export const asksAboutCard = (question: string) => { const q = question.trim(); return q.length <= 80 && (CONFIRM.test(q) || (STATUS.test(q) && ABOUT_IT.test(q))); };

/**
 * The answer to "have you added them?" or "I confirm", from the cards; null when the message is about neither, or
 * may be about something newer than the cards. `sheetInPlay`: a sheet is attached that no waiting card is for yet
 * (a sheet is forgotten once its import is confirmed), so with no card waiting the message is about that sheet,
 * and an older card's result would be the wrong answer: the model answers, told what became of the cards.
 */
export function cardAnswer(question: string, cards: CardNow[], sheetInPlay = false): string | null {
  const q = question.trim();
  if (!cards.length) return null;
  const waiting = cards.filter((c) => c.status === 'pending');
  const latest = cards[0];
  if (!waiting.length && sheetInPlay) return null;
  if (CONFIRM.test(q)) {
    if (waiting.length) return `Press Confirm on the card "${waiting[0].title}"${waiting.length > 1 ? ` (${waiting.length} cards are waiting)` : ''}: nothing is saved until you do.`;
    // With nothing waiting, only "confirm" itself is about the card just confirmed; "go ahead" answers whatever Suwi asked last.
    return latest.status === 'done' && CONFIRM_WORD.test(q) ? `Already done. ${latest.message ?? `"${latest.title}" was confirmed.`}` : null;
  }
  if (!(STATUS.test(q) && ABOUT_IT.test(q))) return null;
  switch (latest.status) {
    case 'done': return `Yes. ${latest.message ?? `"${latest.title}" is done.`}`;
    case 'pending': return `Not yet. The card "${latest.title}" is waiting: press Confirm on it.`;
    case 'failed': return `No. ${latest.message ?? `"${latest.title}" did not go through.`}`;
    case 'undone': return `It was done, then undone. ${latest.message ?? ''}`.trim();
    default: return `No: the card "${latest.title}" was ${latest.status}, so nothing was saved.`;
  }
}

const hhmm = (d: Date) => new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(11, 16);
const WORD: Record<string, string> = { done: 'CONFIRMED by them', pending: 'still waiting for them to press Confirm', failed: 'FAILED', cancelled: 'cancelled', undone: 'confirmed, then undone', expired: 'expired unconfirmed' };

/** A line for the model: what happened to each recent card. Empty when there are none. */
export function cardsNote(cards: CardNow[]): string {
  if (!cards.length) return '';
  const lines = cards.slice(0, 4).map((c) => `"${c.title}": ${WORD[c.status] ?? c.status} (${hhmm(c.at)} IST)${c.message ? `, result: ${c.message.slice(0, 200)}` : ''}`);
  return `Your cards for this person in the last half hour, latest first: ${lines.join(' | ')}. This is what happened, whatever the chat above says: never say a confirmed change was not made, and never prepare a card again for a change that is confirmed or still waiting.`;
}
