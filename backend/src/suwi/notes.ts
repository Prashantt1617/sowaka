/**
 * Suwi's memory at a company: short notes HR has taught it, given with every message there so the same mistake is
 * not made twice. Saved from chat as a card HR confirms (tools/notes.ts), or written on the Suwi › Memory page.
 *
 * Each note has a kind, a scope, who saved it and when:
 *   term        what a word means here ("GM shift" is the General template)
 *   rule        how things are done here ("a half day here is under 4.5 hours")
 *   correction  an answer Suwi got wrong, put right
 *   preference  how someone wants answers ("show a table when comparing")
 * A company note (saved by a dashboard admin) is for everyone; a personal one only for whoever saved it. A note can
 * replace an older one: the older is removed when the newer is confirmed (Undo puts it back).
 *
 * Notes hold how things are called and done, never a person's details, pay or other HR figures: those are looked
 * up live. They are a projection of what HR taught, not a record: the company's data stays the source of truth.
 */
import { ObjectId } from 'mongodb';
import { getDb } from '../config/db';
import type { SuwiContext } from './tools';

export type NoteKind = 'term' | 'rule' | 'correction' | 'preference';
export const NOTE_KINDS: NoteKind[] = ['term', 'rule', 'correction', 'preference'];
export const KIND_LABEL: Record<NoteKind, string> = { term: 'What a word means here', rule: 'How things are done here', correction: 'A correction', preference: 'How answers should look' };

export interface SuwiNote {
  _id?: ObjectId;
  org: string;
  text: string;
  /** Older notes have none: read as 'rule'. */
  kind?: NoteKind;
  /** 'company': given to everyone here. 'person': only to `userId`, who saved it. */
  scope: 'company' | 'person';
  userId: string;
  byName: string;
  at: Date;
  /** Where it was saved: a card in chat, or the Suwi › Memory page. */
  source?: 'chat' | 'page';
  /** Last changed or checked on the Memory page. */
  reviewedAt?: Date;
  reviewedByName?: string;
}

export const notesCol = () => getDb().collection<SuwiNote>('suwi_notes');
export const MAX_NOTE_CHARS = 240;
const SHOWN = 24;
let indexed = false;
export const kindOf = (n: Pick<SuwiNote, 'kind'>): NoteKind => (n.kind && NOTE_KINDS.includes(n.kind) ? n.kind : 'rule');
export const isNoteKind = (v: unknown): v is NoteKind => typeof v === 'string' && NOTE_KINDS.includes(v as NoteKind);

/** The notes this person is helped by: the company's, and their own. Newest first. */
export async function notesFor(ctx: Pick<SuwiContext, 'org' | 'userId'>): Promise<SuwiNote[]> {
  if (!indexed) { indexed = true; void notesCol().createIndex({ org: 1, at: -1 }).catch(() => undefined); }
  return notesCol().find({ org: ctx.org, $or: [{ scope: 'company' }, { scope: 'person', userId: ctx.userId }] }).sort({ at: -1 }).limit(SHOWN).toArray();
}

/** May this person change or remove this note? A company note: a dashboard admin. A personal one: its owner. */
export const mayEditNote = (n: SuwiNote, user: { userId: string; dashboardAdmin?: boolean }) => (n.scope === 'company' ? user.dashboardAdmin === true : n.userId === user.userId);

/** The notes as the model reads them, grouped by kind ('' when there are none). */
export async function notesBlock(ctx: SuwiContext): Promise<string> {
  const notes = await notesFor(ctx).catch(() => [] as SuwiNote[]);
  if (!notes.length) return '';
  const group = (title: string, list: SuwiNote[]) => (list.length ? `${title}:\n${list.map((n) => `- ${n.text}`).join('\n')}` : '');
  const company = notes.filter((n) => n.scope === 'company');
  const mine = notes.filter((n) => n.scope === 'person');
  return [
    'What HR here has taught you (follow these; where one fits, it outranks your own reading; a newer note outranks an older one):',
    group('What words mean here', company.filter((n) => kindOf(n) === 'term')),
    group('How things are done here', company.filter((n) => kindOf(n) === 'rule')),
    group('Corrections to earlier answers', company.filter((n) => kindOf(n) === 'correction')),
    group('How answers should look here', company.filter((n) => kindOf(n) === 'preference')),
    group(`${ctx.user.name}'s own preferences (for this person only)`, mine),
  ].filter(Boolean).join('\n');
}

/** A note as the page and the suwi_notes tool show it. */
export function noteView(n: SuwiNote, user: { userId: string; dashboardAdmin?: boolean }) {
  return {
    id: n._id!.toHexString(), text: n.text, kind: kindOf(n), kindLabel: KIND_LABEL[kindOf(n)],
    for: n.scope === 'company' ? 'everyone' : 'me', savedBy: n.byName, savedAt: n.at.toISOString(),
    source: n.source ?? 'chat', ...(n.reviewedAt ? { reviewedAt: n.reviewedAt.toISOString(), reviewedBy: n.reviewedByName } : {}),
    canEdit: mayEditNote(n, user),
  };
}
