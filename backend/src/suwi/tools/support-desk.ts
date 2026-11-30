// The Support desk (30 Nov, Suwi support pass): tickets employees raise from the app, worked by people
// with a Support role (head or staff) on the dashboard's Support page. The gate is the role, not a tab
// (routes/support.routes.ts), so every tool here first asks supportMe and answers plainly without one;
// the service checks the role again on every ticket (staffMay: staff see only their own, heads assign).
// Each change runs the same support.service function as the Support page, as the person asking, and the
// employee hears "HR", never the staff member's name. Attachments are not sent from Suwi.
import { users } from '../../config/db';
import { assignTicket, editTopics, getStaffTicket, listAssignees, listStaffTickets, listTopics, postStaffMessage, resolveTicket, sendBackTicket, supportMe } from '../../services/support.service';
import { defineExecutor, propose } from '../proposals';
import { defineTools, dmy, str, SuwiContext, ToolOutput, viewLink } from '../tools';
import { norm } from './people';

const SUPPORT_LINK = { label: 'Open Support', view: 'support' };
const STATUS_LABEL: Record<string, string> = { open: 'New (nobody has it)', assigned: 'Assigned', resolved: 'Resolved' };
const NO_ROLE: ToolOutput = { data: { available: false, message: 'The Support desk needs a Support role (head or staff), given in People › Accesses. You do not have one, so there are no tickets to show or answer.' }, links: [{ label: 'Open Accesses', view: 'usersroles' }] };

type Actor = Parameters<typeof supportMe>[0];
const roleOf = (ctx: SuwiContext) => supportMe(ctx.user as Actor).role;

/** The asker as the support service takes them, read again when a card is confirmed (their role may have changed). */
async function actorOf(userId: string): Promise<Actor> {
  const u = await users().findOne({ userId }, { projection: { _id: 0, profilePhotoUrl: 0 } });
  if (!u) throw new Error('Your account was not found');
  return u as Actor;
}

type TicketRow = Awaited<ReturnType<typeof listStaffTickets>>['tickets'][number];

/** One ticket from its number ("#42", "42"), id, or the requester's name (when they have one open ticket). */
async function pickTicket(ctx: SuwiContext, ref: unknown): Promise<TicketRow> {
  const r = str(ref, 120);
  if (!r) throw new Error('Say which ticket: its number or the employee\'s name');
  const { tickets } = await listStaffTickets(ctx.user as Actor, roleOf(ctx) === 'head' ? 'all' : 'mine');
  const no = r.replace(/^#/, '');
  const byNo = tickets.find((t) => String(t.ticketNo) === no || t.id === r);
  if (byNo) return byNo;
  const n = norm(r);
  const hits = tickets.filter((t) => t.status !== 'resolved' && (norm(t.requester.name) === n || norm(t.requester.name).split(' ').includes(n)));
  if (hits.length === 1) return hits[0];
  if (!hits.length) throw new Error(`No open ticket matches "${r}" on your desk`);
  throw new Error(`More than one open ticket matches "${r}": ${hits.slice(0, 6).map((t) => `#${t.ticketNo} ${t.requester.name} (${t.topicLabel})`).join(', ')}. Ask which one.`);
}

const rowOf = (t: TicketRow) => ({
  ticket: `#${t.ticketNo}`, from: t.requester.name, topic: t.topicLabel, status: STATUS_LABEL[t.status] ?? t.status,
  with: t.assignee?.name ?? null, raised: new Date(t.createdAt).toISOString().slice(0, 10), lastMessage: new Date(t.lastMessageAt).toISOString().slice(0, 10),
  preview: t.lastMessagePreview, unread: t.unread,
});

// ─── support_me ─────────────────────────────────────────────────────────────

defineTools({
  name: 'support_me',
  area: 'people',
  label: () => 'My Support desk role',
  description: 'Whether the asker works the Support desk (employee tickets from the app) and as what: head (sees the queue, assigns, everything) or staff (only tickets assigned to them), and whether they may edit the ticket types. For "Am I on the Support desk?", "Can I assign tickets?".',
  input_schema: { type: 'object', properties: {} },
  api: { method: 'GET', path: '/admin/support/me' },
  async run(ctx) {
    const me = supportMe(ctx.user as Actor);
    return { data: { role: me.role ?? 'none', canEditTicketTypes: me.canEditTopics, ...(me.role ? {} : { note: 'A Support role is given in People › Accesses.' }) }, links: [me.role ? SUPPORT_LINK : { label: 'Open Accesses', view: 'usersroles' }] };
  },
});

// ─── support_tickets ────────────────────────────────────────────────────────

defineTools({
  name: 'support_tickets',
  area: 'people',
  label: (i) => `Support tickets${i.view ? ` (${String(i.view)})` : ''}`,
  description: 'The Support desk\'s tickets (raised by employees from the app). view new: nobody has them yet (heads only; oldest first); assigned: with someone (heads only); mine: on the asker\'s desk; all (heads only). Default: new for a head, mine for staff. Each with number, who raised it, topic, status, who has it, dates and the last message\'s first words. Needs a Support role. For "Any new tickets?", "What is on my desk?". To read one use support_ticket.',
  input_schema: { type: 'object', properties: { view: { type: 'string', enum: ['new', 'assigned', 'mine', 'all'] } } },
  api: { method: 'GET', path: '/admin/support/tickets' },
  async run(ctx, i) {
    const role = roleOf(ctx);
    if (!role) return NO_ROLE;
    const view = str(i.view) || (role === 'head' ? 'new' : 'mine');
    if (role !== 'head' && view !== 'mine') return { data: { message: 'Support staff see only the tickets on their own desk (view mine).' }, links: [SUPPORT_LINK] };
    const { tickets, counts } = await listStaffTickets(ctx.user as Actor, view);
    const rows = tickets.map(rowOf);
    return {
      data: { view, role, counts: role === 'head' ? counts : { mine: counts.mine }, tickets: rows.slice(0, 50), ...(rows.length > 50 ? { more: rows.length - 50 } : {}) },
      tables: rows.length ? [{ title: `Support tickets · ${view}`, columns: ['Ticket', 'From', 'Topic', 'Status', 'With', 'Last message'], rows: rows.map((r) => [r.ticket, r.from, r.topic, r.status, r.with ?? '—', dmy(r.lastMessage)]), report: viewLink('Support tickets', 'support') }] : undefined,
      links: [SUPPORT_LINK],
    };
  },
});

// ─── support_ticket ─────────────────────────────────────────────────────────

defineTools({
  name: 'support_ticket',
  area: 'people',
  label: (i) => `Support ticket ${str(i.ticket)}`,
  description: 'One Support ticket in full: who raised it, topic, status, who has it, and the conversation (employee and staff messages, with attachment names) and its history (assigned, sent back, resolved). ticket = its number ("#42") or the employee\'s name. Needs a Support role; staff only their own tickets. Opening it marks it read for whoever holds it, as on the Support page.',
  input_schema: { type: 'object', properties: { ticket: { type: 'string' } }, required: ['ticket'] },
  api: { method: 'GET', path: '/admin/support/tickets/x' },
  async run(ctx, i) {
    if (!roleOf(ctx)) return NO_ROLE;
    const t = await pickTicket(ctx, i.ticket);
    const full = await getStaffTicket(ctx.user as Actor, t.id);
    return {
      data: {
        ...rowOf(full.ticket),
        messages: full.messages.slice(-30).map((m) => ({ from: m.side === 'employee' ? m.senderLabel : m.side === 'staff' ? `${m.senderLabel} (staff)` : 'Sowaka', on: new Date(m.createdAt).toISOString().slice(0, 16).replace('T', ' '), text: m.text, ...(m.attachments?.length ? { attachments: m.attachments.map((a: { name?: string }) => a.name ?? 'file') } : {}) })),
        ...(full.messages.length > 30 ? { earlierMessages: full.messages.length - 30 } : {}),
        history: full.events.map((e) => (e as { text?: string }).text ?? e.type),
      },
      links: [SUPPORT_LINK],
    };
  },
});

// ─── prepare_ticket_reply / assign / send back / close ──────────────────────

type TicketAction = 'reply' | 'assign' | 'send_back' | 'resolve';

defineTools({
  name: 'prepare_ticket_reply',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: reply on ticket ${str(i.ticket)}`,
  description: 'Prepare a REPLY on a Support ticket: text is the message the employee reads (it comes from "HR", not the staff member). A head replying to a ticket nobody holds takes it onto their own desk. Attachments are added on the Support page. Needs a Support role. Changes nothing until confirmed; cannot be unsent.',
  input_schema: { type: 'object', properties: { ticket: { type: 'string' }, text: { type: 'string', description: 'The reply, as the employee will read it' } }, required: ['ticket', 'text'] },
  api: { method: 'POST', path: '/admin/support/tickets/x/messages' },
  async run(ctx, i) {
    const role = roleOf(ctx);
    if (!role) return NO_ROLE;
    const t = await pickTicket(ctx, i.ticket);
    if (t.status === 'resolved') return { data: { prepared: false, message: `Ticket #${t.ticketNo} is resolved. The employee can reply to reopen it.` } };
    const text = str(i.text, 4000);
    if (!text) throw new Error('Write the reply');
    return card(ctx, t, 'reply', `Reply to ${t.requester.name} on #${t.ticketNo}`, [
      { text: `Sends: "${text}"` },
      { text: `${t.requester.name.split(' ')[0]} gets a notification "HR replied on your ${t.topicLabel} ticket"; they see it as from HR.`, tone: 'info' },
      ...(t.status === 'open' && role === 'head' ? [{ text: 'Nobody holds this ticket: replying puts it on your desk.', tone: 'info' as const }] : []),
      { text: 'Cannot be unsent.', tone: 'warn' },
    ], { text });
  },
});

defineTools({
  name: 'prepare_ticket_assign',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: assign ticket ${str(i.ticket)} to ${str(i.to)}`,
  description: 'Prepare ASSIGNING (or reassigning) a Support ticket to someone with a Support role (Support heads only): to = their name, or "me" to keep it. It cannot go to the person who raised it, nor (for a Manager ticket) anyone above them in their reporting line. The new holder is emailed. Changes nothing until confirmed.',
  input_schema: { type: 'object', properties: { ticket: { type: 'string' }, to: { type: 'string', description: 'Name of a Support head or staff, or "me"' } }, required: ['ticket', 'to'] },
  api: { method: 'POST', path: '/admin/support/tickets/x/assign' },
  async run(ctx, i) {
    const role = roleOf(ctx);
    if (!role) return NO_ROLE;
    if (role !== 'head') return { data: { prepared: false, message: 'Only a Support head can assign tickets. Staff can send a ticket back to the queue (prepare_ticket_send_back).' } };
    const t = await pickTicket(ctx, i.ticket);
    if (t.status === 'resolved') return { data: { prepared: false, message: `Ticket #${t.ticketNo} is resolved.` } };
    const { people } = await listAssignees(ctx.user as Actor);
    const ref = norm(i.to);
    const target = /^(me|myself)$/.test(ref) ? people.find((p) => p.userId === ctx.userId) : (() => {
      const exact = people.filter((p) => norm(p.name) === ref);
      const hits = exact.length ? exact : people.filter((p) => norm(p.name).split(' ').includes(ref) || norm(p.name).includes(ref));
      if (hits.length > 1) throw new Error(`More than one person matches "${str(i.to)}": ${hits.map((p) => p.name).join(', ')}`);
      return hits[0];
    })();
    if (!target) throw new Error(`"${str(i.to)}" does not work the Support desk. People with a Support role: ${people.map((p) => `${p.name} (${p.role})`).join(', ')}`);
    if (t.assignee?.userId === target.userId) return { data: { prepared: false, message: `#${t.ticketNo} is already with ${target.name}.` } };
    const mine = target.userId === ctx.userId;
    return card(ctx, t, 'assign', mine ? `Keep #${t.ticketNo} (${t.requester.name}) on your desk` : `Assign #${t.ticketNo} (${t.requester.name}) to ${target.name}`, [
      { text: t.assignee ? `Moves the ticket from ${t.assignee.name} to ${mine ? 'you' : target.name}.` : `Puts the ticket on ${mine ? 'your' : `${target.name}'s`} desk.` },
      ...(!mine ? [{ text: `${target.name.split(' ')[0]} is emailed that it was assigned to them.`, tone: 'info' as const }] : []),
      { text: 'Reassign it again any time.', tone: 'info' },
    ], { assigneeUserId: target.userId, version: t.version, toName: target.name });
  },
});

defineTools({
  name: 'prepare_ticket_send_back',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: send ticket ${str(i.ticket)} back`,
  description: 'Prepare SENDING a Support ticket on your desk BACK to the heads\' queue (not yours to answer, needs someone else): note = why, seen by the heads only. The heads are emailed. Needs a Support role. Changes nothing until confirmed.',
  input_schema: { type: 'object', properties: { ticket: { type: 'string' }, note: { type: 'string', description: 'Why, for the Support heads' } }, required: ['ticket'] },
  api: { method: 'POST', path: '/admin/support/tickets/x/send-back' },
  async run(ctx, i) {
    if (!roleOf(ctx)) return NO_ROLE;
    const t = await pickTicket(ctx, i.ticket);
    if (t.status !== 'assigned') return { data: { prepared: false, message: `#${t.ticketNo} is ${STATUS_LABEL[t.status] ?? t.status}: only an assigned ticket goes back to the queue.` } };
    const note = str(i.note, 500);
    return card(ctx, t, 'send_back', `Send #${t.ticketNo} (${t.requester.name}) back to the queue`, [
      { text: `Takes the ticket off ${t.assignee?.name ?? 'the holder'}'s desk; it waits in New for a head${note ? `, with your note "${note}"` : ''}.` },
      { text: 'The Support heads are emailed. The employee is not told.', tone: 'info' },
    ], { note });
  },
});

defineTools({
  name: 'prepare_ticket_close',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: resolve ticket ${str(i.ticket)}`,
  description: 'Prepare RESOLVING (closing) a Support ticket: the employee is told it is resolved and sees the final reply. If they reply later it reopens. Send any last reply first (prepare_ticket_reply). Needs a Support role. Changes nothing until confirmed.',
  input_schema: { type: 'object', properties: { ticket: { type: 'string' } }, required: ['ticket'] },
  api: { method: 'POST', path: '/admin/support/tickets/x/resolve' },
  async run(ctx, i) {
    if (!roleOf(ctx)) return NO_ROLE;
    const t = await pickTicket(ctx, i.ticket);
    if (t.status === 'resolved') return { data: { prepared: false, message: `#${t.ticketNo} is already resolved.` } };
    return card(ctx, t, 'resolve', `Resolve #${t.ticketNo} (${t.requester.name}, ${t.topicLabel})`, [
      { text: `Marks the ticket resolved; ${t.requester.name.split(' ')[0]} gets a notification "Your ${t.topicLabel} ticket is resolved".` },
      { text: 'If they reply, it opens again.', tone: 'info' },
    ], {});
  },
});

async function card(ctx: SuwiContext, t: TicketRow, action: TicketAction, title: string, lines: { text: string; tone?: 'info' | 'warn' }[], extra: Record<string, unknown>): Promise<ToolOutput> {
  const proposalId = await propose(ctx, {
    kind: 'support_ticket_action', area: 'people', title,
    summary: `Ticket #${t.ticketNo} from ${t.requester.name} (${t.topicLabel}), ${STATUS_LABEL[t.status] ?? t.status}${t.assignee ? `, with ${t.assignee.name}` : ''}.`,
    lines, effectiveFrom: ctx.today, undoable: false,
    payload: { userId: ctx.userId, action, ticketId: t.id, ticketNo: t.ticketNo, requester: t.requester.name, ...extra },
  });
  return { data: { prepared: true, title, note: 'Nothing happens until you confirm.' }, proposalId, links: [SUPPORT_LINK] };
}

defineExecutor('support_ticket_action', {
  async run(p) {
    const x = p.payload as { userId: string; action: TicketAction; ticketId: string; ticketNo: number; requester: string; text?: string; assigneeUserId?: string; version?: number; toName?: string; note?: string };
    const actor = await actorOf(x.userId);
    if (x.action === 'reply') { await postStaffMessage(actor, x.ticketId, { text: x.text }, []); return { message: `Your reply on #${x.ticketNo} was sent to ${x.requester}.` }; }
    if (x.action === 'assign') { await assignTicket(actor, x.ticketId, { assigneeUserId: x.assigneeUserId, version: x.version }); return { message: `#${x.ticketNo} is now with ${x.assigneeUserId === x.userId ? 'you' : x.toName}.` }; }
    if (x.action === 'send_back') { await sendBackTicket(actor, x.ticketId, { note: x.note }); return { message: `#${x.ticketNo} is back in the queue.` }; }
    await resolveTicket(actor, x.ticketId);
    return { message: `#${x.ticketNo} is resolved; ${x.requester} was told.` };
  },
});

// ─── prepare_ticket_types ───────────────────────────────────────────────────

defineTools({
  name: 'prepare_ticket_types',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: ${str(i.action) || 'change'} ticket types`,
  description: 'Prepare changing the TYPES of Support ticket employees choose from in the app (Payroll, Leave, IT, …): action list (just show them), add (names), rename (from → to; tickets already raised keep their type), remove (names; at least one must stay). Only a Support head or a dashboard admin. Changes nothing until confirmed; Undo puts the old list back.',
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', 'add', 'rename', 'remove'] },
      names: { type: 'array', items: { type: 'string' }, description: 'add / remove: the type names' },
      from: { type: 'string' }, to: { type: 'string' },
    },
    required: ['action'],
  },
  api: { method: 'PUT', path: '/support/topics' },
  async run(ctx, i) {
    const { topics } = await listTopics(ctx.user as Actor);
    const action = str(i.action);
    if (action === 'list') return { data: { ticketTypes: topics.map((t) => t.label), canEdit: supportMe(ctx.user as Actor).canEditTopics } };
    if (!supportMe(ctx.user as Actor).canEditTopics) return { data: { prepared: false, message: 'Only a Support head or a dashboard admin can change the ticket types.' } };
    const names = (Array.isArray(i.names) ? i.names : [i.names]).map((n) => str(n, 40)).filter(Boolean);
    const has = (n: string) => topics.find((t) => norm(t.label) === norm(n));
    let next = topics.map((t) => ({ key: t.key, label: t.label }));
    let line: string;
    if (action === 'add') {
      const adding = names.filter((n) => !has(n));
      if (!adding.length) return { data: { prepared: false, message: names.length ? 'Those types are already there.' : 'Give the names to add.' } };
      next = [...next, ...adding.map((label) => ({ key: '', label }))];
      line = `Adds: ${adding.join(', ')}.`;
    } else if (action === 'rename') {
      const from = has(str(i.from, 40));
      if (!from) throw new Error(`No ticket type "${str(i.from)}". Types: ${topics.map((t) => t.label).join(', ')}`);
      const to = str(i.to, 40);
      if (!to) throw new Error('Give the new name (to)');
      next = next.map((t) => (t.key === from.key ? { ...t, label: to } : t));
      line = `Renames "${from.label}" to "${to}". Tickets already raised under it show the new name.`;
    } else if (action === 'remove') {
      const gone = names.map((n) => has(n)).filter((t): t is NonNullable<typeof t> => !!t);
      if (!gone.length) throw new Error(`None of those is a ticket type. Types: ${topics.map((t) => t.label).join(', ')}`);
      next = next.filter((t) => !gone.some((g) => g.key === t.key));
      if (!next.length) throw new Error('Keep at least one type of ticket');
      line = `Removes: ${gone.map((g) => g.label).join(', ')}. Tickets already raised under ${gone.length === 1 ? 'it' : 'them'} keep it.`;
    } else throw new Error('action is list, add, rename or remove');
    const title = `Change Support ticket types`;
    const proposalId = await propose(ctx, {
      kind: 'support_ticket_types', area: 'people', title,
      summary: `Ticket types: ${topics.map((t) => t.label).join(', ')} → ${next.map((t) => t.label).join(', ')}.`,
      lines: [{ text: line }, { text: 'Employees see the new list next time they raise a ticket. Undo puts the old list back.', tone: 'info' }],
      effectiveFrom: ctx.today, undoable: true,
      payload: { userId: ctx.userId, next, before: topics.map((t) => ({ key: t.key, label: t.label })) },
    });
    return { data: { prepared: true, title, note: 'Nothing changes until you confirm.' }, proposalId, links: [SUPPORT_LINK] };
  },
});

defineExecutor('support_ticket_types', {
  async run(p) {
    const { userId, next } = p.payload as { userId: string; next: { key: string; label: string }[] };
    const { topics } = await editTopics(await actorOf(userId), { topics: next.map((t) => (t.key ? t : { label: t.label })) });
    return { message: `Ticket types are now: ${topics.map((t) => t.label).join(', ')}.` };
  },
  async undo(p) {
    const { userId, before } = p.payload as { userId: string; before: { key: string; label: string }[] };
    await editTopics(await actorOf(userId), { topics: before });
    return 'The ticket types are back as they were.';
  },
});
