/**
 * What HR has taught Suwi at this company: short notes saved from a correction in chat ("GM shift means General",
 * "say CTC as a yearly figure", "that was wrong: a half day here is under 4.5 hours"). Each is saved as a card HR
 * confirms (tools/notes.ts), and from then on is given to Suwi with every message here, so the same mistake is
 * not made twice.
 *
 * A note saved by a dashboard admin is for everyone at the company; anyone else's is for themselves only. Notes
 * hold how things are called and done, never a person's details or pay (the tool says so, and they are short).
 */
import { ObjectId } from 'mongodb';
import { getDb } from '../config/db';
import type { SuwiContext } from './tools';

export interface SuwiNote {
  _id?: ObjectId;
  org: string;
  text: string;
  /** 'company': given to everyone here. 'person': only to `userId`, who saved it. */
  scope: 'company' | 'person';
  userId: string;
  byName: string;
  at: Date;
}

export const notesCol = () => getDb().collection<SuwiNote>('suwi_notes');
export const MAX_NOTE_CHARS = 240;
const SHOWN = 20;
let indexed = false;

/** The notes this person is helped by: the company's, and their own. Newest first. */
export async function notesFor(ctx: SuwiContext): Promise<SuwiNote[]> {
  if (!indexed) { indexed = true; void notesCol().createIndex({ org: 1, at: -1 }).catch(() => undefined); }
  return notesCol().find({ org: ctx.org, $or: [{ scope: 'company' }, { scope: 'person', userId: ctx.userId }] }).sort({ at: -1 }).limit(SHOWN).toArray();
}

/** The notes as the model reads them ('' when there are none). */
export async function notesBlock(ctx: SuwiContext): Promise<string> {
  const notes = await notesFor(ctx).catch(() => [] as SuwiNote[]);
  if (!notes.length) return '';
  return `What HR here has taught you (follow these; where one fits, it outranks your own reading):\n${notes.map((n) => `- ${n.text}`).join('\n')}`;
}
