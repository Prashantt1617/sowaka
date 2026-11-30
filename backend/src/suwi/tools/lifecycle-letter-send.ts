// Sending a letter that is ready (30 Nov, Suwi lifecycle pass): an appointment letter, NDA, confirmation,
// probation extension or relieving letter whose PDF the Documents page already generated. Same service
// as Documents › Send (lifecycle/letters.ts sendLetter), as the HR person. The PDF itself is made on the
// page from the company's template (the dashboard renders it), so a letter without one is pointed there.
// An offer letter is sent with prepare_offer (action send); letters stating pay need access to pay.
import { journeys, users } from '../../config/db';
import { listLetters, sendLetter } from '../../services/lifecycle/letters';
import { defineExecutor, propose } from '../proposals';
import { defineTools, str } from '../tools';
import { hrActorOf, lifecycleOff, openJoiners } from './lifecycle-common';
import { findPerson, norm } from './people';

const DOCS_LINK = { label: 'Open Documents', view: 'lifecycle_documents' };
const KIND_LABEL: Record<string, string> = { appointment: 'appointment letter', nda: 'NDA', confirmation: 'confirmation letter', extension: 'probation extension letter', relieving: 'relieving letter' };
const PAY_LETTERS = new Set(['offer', 'appointment']);

defineTools({
  name: 'prepare_send_letter',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: send ${str(i.person) || 'someone'}'s ${str(i.kind) || 'letter'}`,
  description: 'Prepare EMAILING a letter whose PDF is ready on Employee lifecycle › Documents (appointment letter, NDA, confirmation, probation extension, relieving letter): person (joiner or employee), kind, optional to (default: a joiner\'s personal email, an employee\'s work email), subject and message (a short default is used). A letter with no PDF yet or missing details is pointed to the Documents page. Offer letters go with prepare_offer action send. Changes nothing until HR confirms; the email cannot be unsent.',
  input_schema: {
    type: 'object',
    properties: {
      person: { type: 'string' }, kind: { type: 'string', enum: Object.keys(KIND_LABEL) },
      to: { type: 'string' }, subject: { type: 'string' }, message: { type: 'string', description: 'The email\'s text' },
    },
    required: ['person', 'kind'],
  },
  api: { method: 'POST', path: '/admin/lifecycle/letters/x/send' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    const kind = str(i.kind);
    if (!KIND_LABEL[kind]) throw new Error(`kind is one of ${Object.keys(KIND_LABEL).join(', ')}`);
    const hr = hrActorOf(ctx);
    if (PAY_LETTERS.has(kind) && !hr.seesPay) return { data: { prepared: false, message: 'An appointment letter states pay: sending it needs access to pay.' } };
    // A joiner not yet on the roll is found by their journey; anyone else by their record.
    const joiner = (await openJoiners(ctx)).find((j) => !j.userId && (norm(j.name) === norm(i.person) || norm(j.name).split(' ').includes(norm(i.person))));
    let who: { name: string; q: Record<string, unknown>; email: string };
    if (joiner) who = { name: joiner.name, q: { journeyId: joiner.id }, email: joiner.candidate?.personalEmail ?? '' };
    else {
      const p = await findPerson(ctx, i.person);
      const u = await users().findOne({ userId: p.userId }, { projection: { _id: 0, email: 1 } });
      const j = await journeys().findOne({ org: ctx.org, userId: p.userId }, { projection: { _id: 0, id: 1 }, sort: { createdAt: -1 } });
      who = { name: p.name, q: j ? { journeyId: j.id } : { userId: p.userId }, email: u?.email ?? '' };
    }
    let rows = await listLetters(ctx.org, { ...who.q, kind });
    if (!rows.length && 'journeyId' in who.q && !joiner) rows = await listLetters(ctx.org, { userId: (await findPerson(ctx, i.person)).userId, kind });
    const letter = rows.filter((l) => !l.outdatedAt)[0];
    const first = who.name.split(' ')[0];
    if (!letter) return { data: { prepared: false, message: `${who.name} has no ${KIND_LABEL[kind]} yet. Make it on Documents (it is filled from their record), generate its PDF, then ask me to send it.` }, links: [DOCS_LINK] };
    if (letter.missing.length) return { data: { prepared: false, message: `${first}'s ${KIND_LABEL[kind]} is missing details: ${letter.missing.join(', ')}. Fill them on Documents first.` }, links: [DOCS_LINK] };
    if (!letter.pdfFileId) return { data: { prepared: false, message: `${first}'s ${KIND_LABEL[kind]} has no PDF yet. Generate it on Documents, then ask me again.` }, links: [DOCS_LINK] };
    const to = (str(i.to, 200) || who.email).toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(to)) throw new Error(`Ask which email to send it to: ${who.name} has none on record`);
    const subject = str(i.subject, 200) || `Your ${KIND_LABEL[kind]}`;
    const message = str(i.message, 5000) || `Dear ${first},\n\nPlease find your ${KIND_LABEL[kind]} attached.\n\nRegards,\n${ctx.user.name}`;
    const again = Boolean(letter.email?.sentAt);
    const title = `Email ${who.name}'s ${KIND_LABEL[kind]}`;
    const proposalId = await propose(ctx, {
      kind: 'lifecycle_send_letter', area: 'people', title,
      summary: `${letter.refNo}: the PDF goes to ${to}, subject "${subject}".`,
      lines: [
        { text: `Email text: "${message.replace(/\n+/g, ' ').slice(0, 300)}${message.length > 300 ? '…' : ''}"` },
        ...(again ? [{ text: `It was emailed before (${letter.email!.sentAt!.toISOString().slice(0, 10)} to ${letter.email!.to}): this sends it again.`, tone: 'info' as const }] : []),
        ...(['appointment', 'nda'].includes(kind) ? [{ text: `${first} signs it on the joining portal.`, tone: 'info' as const }] : []),
        { text: 'Cannot be unsent.', tone: 'warn' },
      ],
      effectiveFrom: ctx.today, undoable: false,
      payload: { hr, letterId: letter.id, name: who.name, kindLabel: KIND_LABEL[kind], to, subject, message },
    });
    return { data: { prepared: true, title, note: 'Nothing is emailed until HR confirms.' }, proposalId, links: [DOCS_LINK] };
  },
});

defineExecutor('lifecycle_send_letter', {
  async run(p) {
    const { hr, letterId, name, kindLabel, to, subject, message } = p.payload as { hr: ReturnType<typeof hrActorOf>; letterId: string; name: string; kindLabel: string; to: string; subject: string; message: string };
    await sendLetter(hr, letterId, { to, subject, body: message });
    return { message: `${name}'s ${kindLabel} was emailed to ${to}.` };
  },
});
