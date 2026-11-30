// What happens to an offer after it is sent (30 Nov, Suwi lifecycle pass): the candidate said no
// (decline), HR takes a declined or expired offer back up (reopen), an accepted joiner is not coming
// after all (not_joining), and a joiner's request to move their joining date (approve / decline). Each
// runs the same lifecycle/offers.ts function as the Onboarding page's buttons, as the HR person. None
// touches pay: reopening a still-valid offer re-sends nothing; a lapsed one becomes a draft to revise.
import { dateChangeRequests, journeys } from '../../config/db';
import { declineOffer, decideDateRequest, markNotJoining, reopenOffer } from '../../services/lifecycle/offers';
import { defineExecutor, propose } from '../proposals';
import { defineTools, str, SuwiContext } from '../tools';
import { dayText, hrActorOf, isDay, lifecycleOff, openJoiners, pickJoiner, type JoinerRow } from './lifecycle-common';

const ONBOARDING_LINK = { label: 'Open Onboarding', view: 'onboarding' };
const ACTIONS = ['decline', 'reopen', 'not_joining'] as const;
type Action = (typeof ACTIONS)[number];
const OK_FROM: Record<Action, string[]> = {
  decline: ['offer_sent', 'accepted'],
  reopen: ['declined', 'expired'],
  not_joining: ['accepted', 'finalised', 'active', 'docs_approved'],
};

/** Offers closed as declined or expired (what reopen picks from), newest first, with the candidate's name. */
async function closedOffers(ctx: SuwiContext): Promise<JoinerRow[]> {
  const rows = await journeys().find(
    { org: ctx.org, kind: 'onboarding', status: { $in: ['declined', 'expired'] } } as never,
    { projection: { _id: 0, id: 1, userId: 1, candidate: 1, status: 1, tj: 1, designation: 1, department: 1, managerUserId: 1, employeeId: 1, probation: 1 }, sort: { closedAt: -1 }, limit: 300 },
  ).toArray();
  return rows.map((j) => ({ ...(j as unknown as JoinerRow), name: j.candidate?.name ?? '—' }));
}

defineTools({
  name: 'prepare_offer_status',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: ${String(i.action ?? 'offer').replace('_', ' ')} for ${str(i.candidate) || 'a candidate'}`,
  description: 'Prepare ONE card that changes where an offer stands (employee lifecycle). action decline: the candidate said no to a sent (or accepted) offer ("Ishaan declined the offer"): the offer closes and their manager is told. action reopen: take a declined or expired offer back up ("Reopen Ishaan\'s offer"): the same version goes back to Offer sent while its reply-by date holds, else it becomes a draft to revise and send. action not_joining: an accepted joiner is not coming after all ("Tanya is not joining"): their tasks stop, the joining portal locks and the manager is told. note: why (kept on the journey). Not for making, changing or sending an offer (prepare_offer) or recording a yes (prepare_joiner_step mark_accepted). Changes nothing until HR confirms.',
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: [...ACTIONS] },
      candidate: { type: 'string', description: 'The candidate\'s name, personal email or journey id' },
      note: { type: 'string', description: 'Why (max 1000 characters)' },
    },
    required: ['action', 'candidate'],
  },
  api: { method: 'POST', path: '/admin/lifecycle/offers/x/decline' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    const action = str(i.action) as Action;
    if (!ACTIONS.includes(action)) throw new Error(`action is one of ${ACTIONS.join(', ')}`);
    const pool = action === 'reopen' ? await closedOffers(ctx) : (await openJoiners(ctx)).filter((j) => !j.userId);
    const j = pickJoiner(pool, i.candidate, action === 'reopen' ? 'declined or expired offer' : 'joiner');
    const status = String(j.status);
    if (!OK_FROM[action].includes(status)) {
      const why: Record<Action, string> = {
        decline: 'Only a sent or accepted offer can be marked declined; a draft can simply be left unsent.',
        reopen: 'Only a declined or expired offer can be reopened.',
        not_joining: 'Only an accepted offer can be marked not joining. If they never accepted, mark it declined.',
      };
      return { data: { prepared: false, message: `${j.name}'s offer is ${status.replace(/_/g, ' ')}. ${why[action]}` }, links: [ONBOARDING_LINK] };
    }
    const first = j.name.split(' ')[0];
    const note = str(i.note, 1000);
    const role = j.designation ? ` as ${j.designation}` : '';
    const card = {
      decline: {
        title: `Mark ${j.name}'s offer declined`,
        summary: `${j.name}'s offer${role} is closed as declined.`,
        lines: [
          { text: `Closes ${first}'s journey as declined (reason: "${note || 'Declined by email'}"). They drop off the Onboarding board.` },
          { text: 'Their reporting manager gets a notification that the offer was declined.', tone: 'info' as const },
          { text: 'No Undo from Suwi, but the offer can be reopened (prepare_offer_status action reopen).', tone: 'warn' as const },
        ],
      },
      reopen: {
        title: `Reopen ${j.name}'s offer`,
        summary: `${j.name}'s ${status} offer${role} goes back on the Onboarding board.`,
        lines: [
          { text: 'If the last version was declined and its reply-by date has not passed, it goes back to Offer sent and their link works again. Otherwise it becomes a draft: revise it (a new reply-by date) and send it.' },
          { text: 'Nothing is emailed by reopening.', tone: 'info' as const },
          { text: 'No Undo from Suwi: mark it declined again if needed.', tone: 'warn' as const },
        ],
      },
      not_joining: {
        title: `Mark ${j.name} as not joining`,
        summary: `${j.name}${role}${j.tj ? `, due to join ${dayText(j.tj)}` : ''}, is not joining. Their onboarding closes.`,
        lines: [
          { text: `Closes ${first}'s journey as not joining (reason: "${note || 'Not joining'}"): open tasks are cancelled and the joining portal locks.` },
          { text: 'Their reporting manager gets a notification.', tone: 'info' as const },
          { text: 'Cannot be undone from Suwi: if they come back, make a new offer.', tone: 'warn' as const },
        ],
      },
    }[action];
    const proposalId = await propose(ctx, {
      kind: 'lifecycle_offer_status', area: 'people', title: card.title, summary: card.summary, lines: card.lines,
      effectiveFrom: ctx.today, undoable: false, ...(action === 'not_joining' ? { typeToConfirm: j.name } : {}),
      payload: { hr: hrActorOf(ctx), action, journeyId: j.id, name: j.name, note },
    });
    return { data: { prepared: true, title: card.title, ...(action === 'not_joining' ? { typeToConfirm: j.name } : {}), note: 'Nothing changes until HR confirms.' }, proposalId, links: [ONBOARDING_LINK] };
  },
});

defineExecutor('lifecycle_offer_status', {
  async run(p) {
    const { hr, action, journeyId, name, note } = p.payload as { hr: ReturnType<typeof hrActorOf>; action: Action; journeyId: string; name: string; note: string };
    if (action === 'decline') { await declineOffer(hr, journeyId, note || undefined); return { message: `${name}'s offer is marked declined. Their manager was told.` }; }
    if (action === 'not_joining') { await markNotJoining(hr, journeyId, note || undefined); return { message: `${name} is marked not joining. Their onboarding is closed and their manager was told.` }; }
    const j = await reopenOffer(hr, journeyId);
    return { message: String(j.status) === 'offer_sent' ? `${name}'s offer is open again (Offer sent).` : `${name}'s offer is open again as a draft: revise it and send it.` };
  },
});

// ─── prepare_date_request ───────────────────────────────────────────────────

defineTools({
  name: 'prepare_date_request',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: ${str(i.decision) || 'decide'} ${str(i.candidate) || 'a'} joining date request`,
  description: 'Prepare approving or declining a joiner\'s request to MOVE THEIR JOINING DATE (employee lifecycle; they ask from the joining portal, e.g. for their notice period). decision approve: the offer and journey move to the date they asked for and their manager is told; decline: the date stays. Either way the candidate is emailed. note: shown to them. With no candidate given, lists the pending requests. Changes nothing until HR confirms.',
  input_schema: {
    type: 'object',
    properties: {
      candidate: { type: 'string', description: 'The joiner\'s name or journey id' },
      decision: { type: 'string', enum: ['approve', 'decline'] },
      note: { type: 'string', description: 'A note to the candidate (max 1000 characters)' },
    },
  },
  api: { method: 'POST', path: '/admin/lifecycle/date-requests/x' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    const pending = await dateChangeRequests().find({ org: ctx.org, status: 'pending' }, { projection: { _id: 0 } }).toArray();
    const joiners = await openJoiners(ctx);
    const byId = new Map(joiners.map((j) => [j.id, j]));
    const rows = pending.map((r) => ({ r, j: byId.get(r.journeyId) })).filter((x): x is { r: typeof pending[number]; j: JoinerRow } => !!x.j);
    if (!str(i.candidate) || !str(i.decision)) {
      return {
        data: { pending: rows.map(({ r, j }) => ({ name: j.name, current: j.tj ?? null, asked: r.requestedTj, reason: r.reason, note: r.note ?? null, askedOn: r.createdAt.toISOString().slice(0, 10) })), note: rows.length ? 'Say approve or decline for one of them.' : 'No joining date requests are waiting.' },
        tables: rows.length ? [{ title: 'Joining date requests', columns: ['Name', 'Joining now', 'Asked for', 'Reason'], rows: rows.map(({ r, j }) => [j.name, dayText(j.tj), dayText(r.requestedTj), r.reason]) }] : undefined,
        links: [ONBOARDING_LINK],
      };
    }
    const decision = str(i.decision);
    if (decision !== 'approve' && decision !== 'decline') throw new Error('decision is approve or decline');
    const j = pickJoiner(rows.map((x) => x.j), i.candidate, 'joiner with a date request');
    const r = rows.find((x) => x.j.id === j.id)!.r;
    if (!isDay(r.requestedTj)) throw new Error('That request has no valid date');
    const note = str(i.note, 1000);
    const approve = decision === 'approve';
    const title = `${approve ? 'Approve' : 'Decline'} ${j.name}'s new joining date (${dayText(r.requestedTj)})`;
    const proposalId = await propose(ctx, {
      kind: 'lifecycle_date_request', area: 'people', title,
      summary: approve ? `${j.name} joins ${dayText(r.requestedTj)} instead of ${dayText(j.tj)}.` : `${j.name} keeps the joining date ${dayText(j.tj)}.`,
      lines: [
        ...(approve
          ? [{ text: `Moves the offer's and the journey's joining date from ${dayText(j.tj)} to ${dayText(r.requestedTj)} (their reason: ${r.reason}${r.note ? `, "${r.note}"` : ''}); their manager is told.` }]
          : [{ text: `Declines the request; the joining date stays ${dayText(j.tj)}.` }]),
        { text: `${j.name.split(' ')[0]} is emailed the answer${note ? ` with your note: "${note}"` : ''}.`, tone: 'info' as const },
        { text: 'Cannot be undone from Suwi: the email goes on Confirm.', tone: 'warn' as const },
      ],
      effectiveFrom: ctx.today, undoable: false,
      ...(approve ? { preview: { field: 'Joining date', rows: [{ name: j.name, current: dayText(j.tj), next: dayText(r.requestedTj) }], skipped: [] } } : {}),
      payload: { hr: hrActorOf(ctx), requestId: r.id, name: j.name, decision, note, day: r.requestedTj },
    });
    return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [ONBOARDING_LINK] };
  },
});

defineExecutor('lifecycle_date_request', {
  async run(p) {
    const { hr, requestId, name, decision, note, day } = p.payload as { hr: ReturnType<typeof hrActorOf>; requestId: string; name: string; decision: string; note: string; day: string };
    await decideDateRequest(hr, requestId, { decision, ...(note ? { note } : {}) });
    return { message: decision === 'approve' ? `${name} now joins ${dayText(day)}. They and their manager were told.` : `${name}'s request is declined; they were emailed.` };
  },
});
