// Notes HR teaches Suwi (notes.ts): saved from a correction or a preference in chat as a card HR confirms, listed,
// and forgotten the same way. A new note can replace an older one. Undo takes a saved note back out (and puts back
// the one it replaced). The Suwi › Memory page reads and edits the same notes (routes.ts).
import { ObjectId } from 'mongodb';
import { defineTools, str } from '../tools';
import { defineExecutor, propose } from '../proposals';
import { isNoteKind, KIND_LABEL, MAX_NOTE_CHARS, mayEditNote, NoteKind, notesCol, notesFor, noteView, SuwiNote } from '../notes';

const forWhom = (company: boolean) => (company ? 'everyone who uses Suwi at this company' : 'you only');

defineTools(
  {
    name: 'suwi_notes',
    area: 'settings',
    label: () => 'What Suwi has been taught here',
    description: 'The notes HR has taught Suwi at this company (what words mean here, how things are done, corrections, and how answers should look), each with its id, kind, who saved it, when, and whether it is for everyone or only the asker. For "what have you been taught", "what do you remember", and before replacing or forgetting one.',
    input_schema: { type: 'object', properties: {}, required: [] },
    api: { method: 'GET', path: '/suwi/notes' },
    noCache: true,
    async run(ctx) {
      const notes = await notesFor(ctx);
      return { data: { count: notes.length, notes: notes.map((n) => noteView(n, ctx.user)) }, links: [{ label: 'Open Suwi memory', view: 'suwimemory' }] };
    },
  },
  {
    name: 'prepare_suwi_note',
    area: 'settings',
    acts: true,
    label: (i) => `Prepared: remember "${str(i.note, 60)}"`,
    description: `Prepare remembering something HR has just taught you, so it is followed from now on. Call it when HR corrects you or says "remember", "from now on", "always", "never", or says how they want answers; also put the answer itself right. note: one plain sentence, up to ${MAX_NOTE_CHARS} characters, that makes sense on its own months later. kind: term (what a word means here: "GM shift" means the General template), rule (how things are done here), correction (an answer you got wrong, put right), preference (how they want answers: "show a table when comparing teams"). forWhom: "me" for a personal preference, "everyone" for the company (only a dashboard admin's note can be for everyone). replaces: the id of an older note this one changes (from suwi_notes), so the two never conflict. Never a person's details, pay or other HR figures, and never a one-off fact about today: those are looked up. It is a card HR confirms.`,
    input_schema: {
      type: 'object',
      properties: {
        note: { type: 'string', description: 'The lesson, in one plain sentence' },
        kind: { type: 'string', enum: ['term', 'rule', 'correction', 'preference'] },
        forWhom: { type: 'string', enum: ['me', 'everyone'] },
        replaces: { type: 'string', description: 'The id of an older note this one replaces (from suwi_notes)' },
      },
      required: ['note'],
    },
    api: { method: 'POST', path: '/suwi/notes' },
    async run(ctx, i) {
      const note = str(i.note, MAX_NOTE_CHARS).replace(/\s+/g, ' ');
      if (note.length < 8) throw new Error('Say what to remember, in one plain sentence.');
      const kind: NoteKind = isNoteKind(i.kind) ? i.kind : 'rule';
      const existing = await notesFor(ctx);
      if (existing.some((n) => n.text.toLowerCase() === note.toLowerCase())) return { data: { prepared: false, message: 'That is already remembered.' } };
      const admin = ctx.user.dashboardAdmin === true;
      // A preference is personal unless an admin says it is for everyone; anything else an admin saves is for everyone.
      const company = admin && (i.forWhom === 'everyone' || (i.forWhom !== 'me' && kind !== 'preference'));
      const replacesId = str(i.replaces, 40);
      let replaced: SuwiNote | null = null;
      if (replacesId) {
        replaced = ObjectId.isValid(replacesId) ? await notesCol().findOne({ _id: new ObjectId(replacesId), org: ctx.org }) : null;
        if (!replaced) throw new Error('No note with that id here: look at suwi_notes for the ids.');
        if (!mayEditNote(replaced, ctx.user)) throw new Error(replaced.scope === 'company' ? 'Only a dashboard admin can replace a note that is for everyone.' : 'That note belongs to someone else.');
      }
      const proposalId = await propose(ctx, {
        kind: 'suwi_note', area: 'settings', title: `Remember: ${note.length > 70 ? `${note.slice(0, 69)}…` : note}`,
        summary: `Suwi will follow this from now on, for ${forWhom(company)}: "${note}"${replaced ? ` It replaces: "${replaced.text}"` : ''}`,
        lines: [
          { text: note },
          { text: `${KIND_LABEL[kind]}, for ${forWhom(company)}.`, tone: 'info' as const },
          ...(replaced ? [{ text: `Replaces: "${replaced.text}"`, tone: 'info' as const }] : []),
          { text: 'You can see, edit or delete it in Suwi › Memory. Undo takes it back out.', tone: 'info' as const },
        ],
        undoable: true,
        payload: { note, kind, scope: company ? 'company' : 'person', byUserId: ctx.userId, byName: ctx.user.name, ...(replaced ? { replacesId } : {}) },
      });
      return { data: { prepared: true, note, kind, for: forWhom(company), ...(replaced ? { replaces: replaced.text } : {}), note2: 'Nothing is remembered until HR presses Confirm on the card.' }, proposalId };
    },
  },
  {
    name: 'prepare_forget_suwi_note',
    area: 'settings',
    acts: true,
    label: () => 'Prepared: forget a note',
    description: 'Prepare forgetting a note Suwi was taught ("forget that", "that note is wrong", "stop doing that"). noteId from suwi_notes. A note for everyone can be forgotten by a dashboard admin; your own by you. It is a card HR confirms.',
    input_schema: { type: 'object', properties: { noteId: { type: 'string', description: 'The note\'s id, from suwi_notes' } }, required: ['noteId'] },
    api: { method: 'DELETE', path: '/suwi/notes/x' },
    async run(ctx, i) {
      const id = str(i.noteId, 40);
      if (!ObjectId.isValid(id)) throw new Error('Give the note\'s id from suwi_notes.');
      const n = await notesCol().findOne({ _id: new ObjectId(id), org: ctx.org });
      if (!n) throw new Error('No such note here. Look at suwi_notes for the ids.');
      if (!mayEditNote(n, ctx.user)) throw new Error(n.scope === 'company' ? 'Only a dashboard admin can forget a note that is for everyone.' : 'That note belongs to someone else.');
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
    const { note, kind, scope, byUserId, byName, replacesId } = p.payload as { note: string; kind?: NoteKind; scope: 'company' | 'person'; byUserId: string; byName: string; replacesId?: string };
    const replaced = replacesId && ObjectId.isValid(replacesId) ? await notesCol().findOneAndDelete({ _id: new ObjectId(replacesId), org: p.org }) : null;
    const r = await notesCol().insertOne({ org: p.org, text: note, kind: kind ?? 'rule', scope, userId: byUserId, byName, at: new Date(), source: 'chat' });
    return { message: replaced ? 'Remembered, in place of the older note.' : 'Remembered.', undo: { id: r.insertedId.toHexString(), ...(replaced ? { replaced } : {}) } };
  },
  async undo(p) {
    const u = (p.undo ?? {}) as { id?: string; replaced?: SuwiNote };
    if (u.id && ObjectId.isValid(u.id)) await notesCol().deleteOne({ _id: new ObjectId(u.id), org: p.org });
    if (u.replaced) { const { _id, ...rest } = u.replaced; await notesCol().insertOne({ ...rest, at: new Date(rest.at) } as SuwiNote); }
    return u.replaced ? 'Forgotten, and the older note is back.' : 'Forgotten.';
  },
});

defineExecutor('forget_suwi_note', {
  async run(p) {
    const { noteId } = p.payload as { noteId: string };
    const n = await notesCol().findOneAndDelete({ _id: new ObjectId(noteId), org: p.org });
    if (!n) throw new Error('That note is already gone.');
    const { _id, ...rest } = n;
    return { message: 'Forgotten.', undo: { note: rest } };
  },
  async undo(p) {
    const n = (p.undo as { note?: SuwiNote } | undefined)?.note;
    if (n) await notesCol().insertOne({ ...n, at: new Date(n.at) } as SuwiNote);
    return 'Put back.';
  },
});
