// More of the employee lifecycle's Onboarding page from Suwi (companies with features.lifecycle on):
//  - prepare_offer_status (Playbook: offer-declined, offer-reopen, not-joining): the offer's own buttons
//    (declineOffer, reopenOffer, markNotJoining; POST /admin/lifecycle/offers/:journeyId/decline | reopen |
//    not-joining). Nothing about pay changes: the offer's figures stay as HR made them. Undo: a decline is
//    reopened; a reopen or a not-joining has no undo on the page either.
//  - prepare_journey_task (Playbook: onboarding-tasks): tick an onboarding task done, skip it, reopen it, or
//    nudge whoever it waits on (actOnTaskByHr, nudgeTask; POST /admin/lifecycle/journeys/:id/tasks/:taskId[/nudge]).
//    The nudge's exact words are on the card, since it sends an email or app notification. Undo reopens a task
//    ticked or skipped; a sent nudge cannot be taken back.
import { journeys, journeyTasks } from '../../config/db';
import { hasAllDashboardTabs } from '../../middleware/admin.middleware';
import { declineOffer, markNotJoining, reopenOffer, type HrActor } from '../../services/lifecycle/offers';
import { actOnTaskByHr } from '../../services/lifecycle/board';
import { nudgeTask } from '../../services/lifecycle/nudges';
import { defineTools, str, SuwiContext } from '../tools';
import { defineExecutor, propose } from '../proposals';
import { dayText, hrActorOf, JoinerRow, lifecycleOff, openJoiners, pickJoiner } from './lifecycle-common';
import { norm } from './people';

const ONBOARDING_LINK = { label: 'Open Onboarding', view: 'onboarding' };
/** The offer routes' own tab guard (lifecycle-offer.routes.ts OFFER_TABS): the generic tab rules don't cover them. */
const OFFER_TABS = ['onboarding', 'lifecycle_documents'];
const hasOfferTab = (ctx: SuwiContext) => hasAllDashboardTabs(ctx.user) || (ctx.user.dashboardTabs ?? []).some((t) => OFFER_TABS.includes(t));

type OfferAction = 'decline' | 'reopen' | 'not_joining';
const OFFER_ACTIONS: OfferAction[] = ['decline', 'reopen', 'not_joining'];
const ALLOWED: Record<OfferAction, string[]> = { decline: ['offer_sent', 'accepted'], reopen: ['declined', 'expired'], not_joining: ['accepted', 'finalised', 'active', 'docs_approved'] };

/** Closed offers too (declined or expired), for reopen: openJoiners leaves closed journeys out. */
async function closedOffers(ctx: SuwiContext): Promise<JoinerRow[]> {
  const rows = await journeys().find({ org: ctx.org, kind: 'onboarding', status: { $in: ['declined', 'expired'] } } as never, { projection: { _id: 0, id: 1, userId: 1, candidate: 1, status: 1, tj: 1, designation: 1, department: 1, managerUserId: 1 } }).sort({ updatedAt: -1 }).limit(300).toArray();
  return rows.map((j) => ({ ...(j as unknown as JoinerRow), name: (j as { candidate?: { name?: string } }).candidate?.name ?? '—' }));
}

type TaskAction = 'done' | 'skip' | 'reopen' | 'nudge';
const TASK_ACTIONS: TaskAction[] = ['done', 'skip', 'reopen', 'nudge'];

defineTools(
  {
    name: 'prepare_offer_status',
    area: 'people',
    acts: true,
    label: (i) => `Prepared: ${String(i.action ?? 'offer').replace('_', ' ')} for ${i.joiner ?? 'a candidate'}`,
    description: "Prepare ONE change to an offer's status on the Onboarding page (employee lifecycle): action decline (the candidate said no to a sent or accepted offer; the journey closes and the manager is told), reopen (a declined or expired offer is open again: the same offer if still valid, else a draft to revise and send), or not_joining (an accepted candidate won't join after all: their tasks are cancelled, the portal is locked, the manager is told). Name the candidate. note: why, in a few words. The offer's pay is not touched. Changes nothing until HR confirms; Undo reopens a decline.",
    input_schema: { type: 'object', properties: { action: { type: 'string', enum: OFFER_ACTIONS }, joiner: { type: 'string', description: "Candidate's name or journey id" }, note: { type: 'string' } }, required: ['action', 'joiner'] },
    api: { method: 'POST', path: '/admin/lifecycle/offers/x/decline' },
    async run(ctx, i) {
      const off = await lifecycleOff(ctx);
      if (off) return off;
      if (!hasOfferTab(ctx)) return { data: { prepared: false, message: "You don't have the Onboarding page. A dashboard admin can add it in People › Accesses." } };
      const action = str(i.action) as OfferAction;
      if (!OFFER_ACTIONS.includes(action)) throw new Error(`action is one of ${OFFER_ACTIONS.join(', ')}`);
      const pool = action === 'reopen' ? await closedOffers(ctx) : (await openJoiners(ctx)).filter((j) => !j.userId);
      const j = pickJoiner(pool, i.joiner, action === 'reopen' ? 'declined or expired offer' : 'candidate');
      if (!ALLOWED[action].includes(String(j.status))) throw new Error(`${j.name}'s offer is ${String(j.status).replace(/_/g, ' ')}: ${action === 'decline' ? 'only a sent or accepted offer can be marked declined' : action === 'reopen' ? 'only a declined or expired offer can be reopened' : 'only an accepted offer can be marked not joining'}`);
      const note = str(i.note, 1000);
      const first = j.name.split(' ')[0];
      const title = action === 'decline' ? `Mark ${first}'s offer declined` : action === 'reopen' ? `Reopen ${first}'s offer` : `Mark ${first} as not joining`;
      const lines = action === 'decline'
        ? [{ text: `${j.name}'s offer${j.designation ? ` (${j.designation})` : ''} is marked declined and the onboarding closes.` }, { text: 'Their manager is told in the app.', tone: 'info' as const }, { text: 'Undo reopens the offer.', tone: 'info' as const }]
        : action === 'reopen'
          ? [{ text: `${j.name}'s offer opens again: the same offer if it is still valid, otherwise a draft HR revises and sends from Onboarding.` }, { text: 'Nobody is emailed by this step.', tone: 'info' as const }, { text: 'There is no Undo here: mark it declined again if needed.', tone: 'warn' as const }]
          : [{ text: `${j.name} is not joining${j.tj ? ` on ${dayText(j.tj)}` : ''}: their onboarding tasks are cancelled and the joining portal is locked.` }, { text: 'Their manager is told in the app.', tone: 'info' as const }, { text: 'There is no Undo: a new offer would be needed.', tone: 'warn' as const }];
      const proposalId = await propose(ctx, {
        kind: 'offer_status', area: 'people', title, summary: `${lines[0].text}${note ? ` Note: "${note}".` : ''}`,
        lines: [...lines, ...(note ? [{ text: `Note on the record: "${note}".`, tone: 'info' as const }] : [])],
        effectiveFrom: ctx.today, undoable: action === 'decline',
        payload: { action, journeyId: j.id, name: j.name, note, hr: hrActorOf(ctx) },
      });
      return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [ONBOARDING_LINK] };
    },
  },
  {
    name: 'prepare_journey_task',
    area: 'people',
    acts: true,
    label: (i) => `Prepared: ${i.action ?? 'task'} "${i.task ?? ''}" for ${i.joiner ?? 'a joiner'}`,
    description: "Prepare ONE onboarding task change for one joiner (employee lifecycle, the joiner's task list on Onboarding): action done (tick it), skip, reopen, or nudge (remind whoever it waits on: the candidate by email, the joiner or manager in the app; once a day per task). Name the joiner and the task by its title. The letter task is done only by sending the letter from Documents. Changes nothing until HR confirms; Undo reopens a task ticked or skipped; a nudge cannot be taken back.",
    input_schema: { type: 'object', properties: { action: { type: 'string', enum: TASK_ACTIONS }, joiner: { type: 'string' }, task: { type: 'string', description: 'The task title, e.g. "Laptop ready"' }, note: { type: 'string' } }, required: ['action', 'joiner', 'task'] },
    api: { method: 'POST', path: '/admin/lifecycle/journeys/x/tasks/x' },
    async run(ctx, i) {
      const off = await lifecycleOff(ctx);
      if (off) return off;
      if (!hasOfferTab(ctx)) return { data: { prepared: false, message: "You don't have the Onboarding page. A dashboard admin can add it in People › Accesses." } };
      const action = str(i.action) as TaskAction;
      if (!TASK_ACTIONS.includes(action)) throw new Error(`action is one of ${TASK_ACTIONS.join(', ')}`);
      const j = pickJoiner(await openJoiners(ctx), i.joiner);
      const tasks = await journeyTasks().find({ journeyId: j.id }, { projection: { _id: 0, id: 1, title: 1, status: 1, ownerRole: 1, systemKey: 1, dueAt: 1 } }).sort({ order: 1 }).toArray();
      const n = norm(i.task);
      if (!n) throw new Error('Say which task, by its title');
      const hits = tasks.filter((t) => norm(t.title) === n);
      const loose = hits.length ? hits : tasks.filter((t) => norm(t.title).includes(n));
      if (loose.length !== 1) throw new Error(loose.length ? `More than one task matches "${str(i.task)}": ${loose.slice(0, 6).map((t) => t.title).join(', ')}` : `${j.name} has no task called "${str(i.task)}". Their tasks: ${tasks.slice(0, 15).map((t) => t.title).join(', ')}`);
      const t = loose[0];
      if ((action === 'done' || action === 'skip') && t.status === 'done') return { data: { nothingToDo: true, message: `"${t.title}" is already done.` } };
      if (action === 'reopen' && t.status !== 'done' && t.status !== 'skipped') return { data: { nothingToDo: true, message: `"${t.title}" is not done or skipped (it is ${t.status}).` } };
      if (action === 'nudge' && (t.status === 'done' || t.status === 'skipped')) return { data: { nothingToDo: true, message: `"${t.title}" is already ${t.status}: there is nothing to remind about.` } };
      if (action === 'done' && t.systemKey === 'confirmation_letter') throw new Error('The letter task is done by sending the letter from Documents: the joiner\'s reveal opens with it');
      const note = str(i.note, 1000);
      const first = j.name.split(' ')[0];
      const owner = String(t.ownerRole ?? '').replace(/_/g, ' ');
      const due = t.dueAt ? dayText(new Date(t.dueAt).toISOString().slice(0, 10)) : '';
      const title = action === 'nudge' ? `Remind about "${t.title}" for ${first}` : `${action === 'done' ? 'Tick' : action === 'skip' ? 'Skip' : 'Reopen'} "${t.title}" for ${first}`;
      const lines = action === 'nudge'
        ? [
          { text: `Sends a reminder to whoever "${t.title}" waits on (${owner || 'its owner'}): "Reminder: ${t.title}". ${ctx.user.name} from HR is waiting on this${due ? `, due ${due}` : ''}.` },
          { text: 'A candidate gets it by email; a joiner or manager in the app. Once a day per task.', tone: 'info' as const },
          { text: 'A sent reminder cannot be taken back.', tone: 'warn' as const },
        ]
        : [
          { text: `"${t.title}" (${owner || 'task'}${due ? `, due ${due}` : ''}) is ${action === 'done' ? 'marked done' : action === 'skip' ? 'skipped' : 'opened again'} by ${ctx.user.name}${note ? ` with the note "${note}"` : ''}.` },
          { text: action === 'reopen' ? 'Its owner sees it as open again.' : 'Tasks that wait on it may open next.', tone: 'info' as const },
          ...(action !== 'reopen' ? [{ text: 'Undo opens the task again.', tone: 'info' as const }] : []),
        ];
      const proposalId = await propose(ctx, {
        kind: 'journey_task', area: 'people', title, summary: lines[0].text, lines,
        effectiveFrom: ctx.today, undoable: action === 'done' || action === 'skip',
        payload: { action, journeyId: j.id, taskId: t.id, task: t.title, name: j.name, note, by: { userId: ctx.userId, name: ctx.user.name } },
      });
      return { data: { prepared: true, title, task: t.title, status: t.status, note: 'Nothing changes until HR confirms.' }, proposalId, links: [ONBOARDING_LINK] };
    },
  },
);

defineExecutor('offer_status', {
  async run(p) {
    const { action, journeyId, name, note, hr } = p.payload as { action: OfferAction; journeyId: string; name: string; note: string; hr: HrActor };
    if (action === 'decline') await declineOffer(hr, journeyId, note || undefined);
    else if (action === 'reopen') await reopenOffer(hr, journeyId);
    else await markNotJoining(hr, journeyId, note || undefined);
    return { message: action === 'decline' ? `${name}'s offer is marked declined.` : action === 'reopen' ? `${name}'s offer is open again.` : `${name} is marked as not joining.` };
  },
  async undo(p) {
    const { action, journeyId, name, hr } = p.payload as { action: OfferAction; journeyId: string; name: string; hr: HrActor };
    if (action !== 'decline') throw new Error('Only a decline can be undone here');
    await reopenOffer(hr, journeyId);
    return `${name}'s offer is open again.`;
  },
});

defineExecutor('journey_task', {
  async run(p) {
    const { action, journeyId, taskId, task, name, note, by } = p.payload as { action: TaskAction; journeyId: string; taskId: string; task: string; name: string; note: string; by: { userId: string; name: string } };
    if (action === 'nudge') {
      const r = await nudgeTask(p.org, journeyId, taskId, by);
      return { message: `Reminded ${r.nudged.to} about "${task}".` };
    }
    await actOnTaskByHr(p.org, journeyId, taskId, { action, ...(note ? { note } : {}) }, by);
    return { message: `"${task}" for ${name.split(' ')[0]} is ${action === 'done' ? 'done' : action === 'skip' ? 'skipped' : 'open again'}.` };
  },
  async undo(p) {
    const { action, journeyId, taskId, task, by } = p.payload as { action: TaskAction; journeyId: string; taskId: string; task: string; by: { userId: string; name: string } };
    if (action !== 'done' && action !== 'skip') throw new Error('This cannot be undone');
    await actOnTaskByHr(p.org, journeyId, taskId, { action: 'reopen' }, by);
    return `"${task}" is open again.`;
  },
});

