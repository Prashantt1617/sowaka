// Notes HR teaches Suwi (notes.ts): saved from a correction in chat as a card HR confirms, listed, and forgotten
// the same way. Undo takes a saved note back out.
import { ObjectId } from 'mongodb';
import { defineTools, str } from '../tools';
import { defineExecutor, propose } from '../proposals';
import { MAX_NOTE_CHARS, notesCol, notesFor } from '../notes';

const forWhom = (company: boolean) => (company ? 'everyone who uses Suwi at this company' : 'you only');

defineTools(
  {
    name: 'suwi_notes',
    area: 'settings',
    label: () => 'What Suwi has been taught here',
    description: 'The notes HR has taught Suwi at this company (how things are called and done here), each with its id, who saved it and for whom. For "what have you been taught", "what do you remember", and before forgetting one.',
    input_schema: { type: 'object', properties: {}, required: [] },
    api: { method: 'GET', path: '/suwi/notes' },
    noCache: true,
    async run(ctx) {
      const notes = await notesFor(ctx);
      return { data: { count: notes.length, notes: notes.map((n) => ({ id: n._id!.toHexString(), note: n.text, for: n.scope === 'company' ? 'everyone here' : 'you only', savedBy: n.byName })) } };
    },
  },
  {
    name: 'prepare_suwi_note',
    area: 'settings',
    acts: true,
    label: (i) => `Prepared: remember "${str(i.note, 60)}"`,
    description: `Prepare remembering something HR has just taught you, so it is followed from now on: what a word means here ("GM shift" means the General template), how they want something done or said, or a correction of an answer you got wrong ("that was wrong: here a half day is under 4.5 hours"). Call it when HR corrects you or says "remember", "from now on", "always", "never"; also fix the answer itself. note: one plain sentence, up to ${MAX_NOTE_CHARS} characters, that will make sense on its own months later. Never a person's details, pay or contact, and never a one-off fact about today: those are looked up. It is a card HR confirms; a dashboard admin's note is for everyone here, anyone else's for themselves.`,
    input_schema: { type: 'object', properties: { note: { type: 'string', description: 'The lesson, in one plain sentence' } }, required: ['note'] },
    api: { method: 'POST', path: '/suwi/notes' },
    async run(ctx, i) {
      const note = str(i.note, MAX_NOTE_CHARS).replace(/\s+/g, ' ');
      if (note.length < 8) throw new Error('Say what to remember, in one plain sentence.');
      const existing = await notesFor(ctx);
      if (existing.some((n) => n.text.toLowerCase() === note.toLowerCase())) return { data: { prepared: false, message: 'That is already remembered.' } };
      const company = ctx.user.dashboardAdmin === true;
      const proposalId = await propose(ctx, {
        kind: 'suwi_note', area: 'settings', title: `Remember: ${note.length > 70 ? `${note.slice(0, 69)}…` : note}`,
        summary: `Suwi will follow this from now on, for ${forWhom(company)}: "${note}"`,
        lines: [{ text: note }, { text: `For ${forWhom(company)}.`, tone: 'info' as const }, { text: 'Undo, or "forget that", takes it back out.', tone: 'info' as const }],
        undoable: true,
        payload: { note, scope: company ? 'company' : 'person', byUserId: ctx.userId, byName: ctx.user.name },
      });
      return { data: { prepared: true, note, for: forWhom(company), note2: 'Nothing is remembered until HR presses Confirm on the card.' }, proposalId };
    },
  },
  {
    name: 'prepare_forget_suwi_note',
    area: 'settings',
    acts: true,
    label: () => 'Prepared: forget a note',
    description: 'Prepare forgetting a note Suwi was taught ("forget that", "that note is wrong", "stop doing that"). noteId from suwi_notes. A company note can be forgotten by a dashboard admin; your own by you. It is a card HR confirms.',
    input_schema: { type: 'object', properties: { noteId: { type: 'string', description: 'The note\'s id, from suwi_notes' } }, required: ['noteId'] },
    api: { method: 'DELETE', path: '/suwi/notes/x' },
    async run(ctx, i) {
      const id = str(i.noteId, 40);
      if (!ObjectId.isValid(id)) throw new Error('Give the note\'s id from suwi_notes.');
      const n = await notesCol().findOne({ _id: new ObjectId(id), org: ctx.org });
      if (!n) throw new Error('No such note here. Look at suwi_notes for the ids.');
      if (n.scope === 'company' ? ctx.user.dashboardAdmin !== true : n.userId !== ctx.userId) throw new Error(n.scope === 'company' ? 'Only a dashboard admin can forget a note that is for everyone.' : 'That note belongs to someone else.');
      const proposalId = await propose(ctx, {
        kind: 'forget_suwi_note', area: 'settings', title: `Forget: ${n.text.length > 70 ? `${n.text.slice(0, 69)}…` : n.text}`,
        summary: `Suwi will stop following this: "${n.text}"`,
        lines: [{ text: n.text }, { text: 'Undo puts it back.', tone: 'info' as const }],
        undoable: true,
        payload: { noteId: id },
      });
      return { data: { prepared: true, forgetting: n.text }, proposalId };
    },
  },
);

defineExecutor('suwi_note', {
  async run(p) {
    const { note, scope, byUserId, byName } = p.payload as { note: string; scope: 'company' | 'person'; byUserId: string; byName: string };
    const r = await notesCol().insertOne({ org: p.org, text: note, scope, userId: byUserId, byName, at: new Date() });
    return { message: 'Remembered.', undo: { id: r.insertedId.toHexString() } };
  },
  async undo(p) {
    const id = (p.undo as { id?: string } | undefined)?.id;
    if (id && ObjectId.isValid(id)) await notesCol().deleteOne({ _id: new ObjectId(id), org: p.org });
    return 'Forgotten.';
  },
});

defineExecutor('forget_suwi_note', {
  async run(p) {
    const { noteId } = p.payload as { noteId: string };
    const n = await notesCol().findOneAndDelete({ _id: new ObjectId(noteId), org: p.org });
    if (!n) throw new Error('That note is already gone.');
    return { message: 'Forgotten.', undo: { note: { text: n.text, scope: n.scope, userId: n.userId, byName: n.byName, at: n.at } } };
  },
  async undo(p) {
    const n = (p.undo as { note?: { text: string; scope: 'company' | 'person'; userId: string; byName: string; at: Date } } | undefined)?.note;
    if (n) await notesCol().insertOne({ org: p.org, text: n.text, scope: n.scope, userId: n.userId, byName: n.byName, at: new Date(n.at) });
    return 'Put back.';
  },
});
