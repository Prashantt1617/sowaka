// The steps inside a journey (30 Nov, Suwi lifecycle pass): a joiner's onboarding tasks (see them, tick
// one done, skip it, reopen it, remind whoever it waits on), a leaver's offboarding tasks (tick done,
// remind), and the board's Closed list (offers that ended before joining). Each runs the same service as
// the Onboarding / Offboarding pages (lifecycle/board.ts actOnTaskByHr, nudges.ts nudgeTask,
// offboarding.ts offboardingTaskDone / sendNudge) as the HR person. Steps with their own flow (the offer,
// documents, letters, mark joined, the confirmation) point to their tool; steps that move money (final
// settlement, gratuity, salary hold) are not ticked here.
import { actOnTaskByHr, closedJourneys, journeyPanel, lifecycleViewer } from '../../services/lifecycle/board';
import { nudgeTask } from '../../services/lifecycle/nudges';
import { offboardingDetail, offboardingTaskDone, sendNudge } from '../../services/lifecycle/offboarding';
import { defineExecutor, propose } from '../proposals';
import { defineTools, str, SuwiContext } from '../tools';
import { dayText, lifecycleOff, openJoiners, pickJoiner } from './lifecycle-common';
import { leavers, pickLeaver } from './lifecycle-offboarding';
import { norm } from './people';

const ONBOARDING_LINK = { label: 'Open Onboarding', view: 'onboarding' };
const OFFBOARDING_LINK = { label: 'Open Offboarding', view: 'offboarding' };
const STATUS_LABEL: Record<string, string> = { locked: 'Not open yet', todo: 'To do', in_review: 'In review', sent_back: 'Sent back', done: 'Done', skipped: 'Skipped', cancelled: 'Cancelled' };
const OWNER_LABEL: Record<string, string> = { hr: 'HR', manager: 'Manager', employee: 'Joiner', buddy: 'Buddy', it: 'IT', admin: 'Admin', finance: 'Finance', automatic: 'Automatic' };

/** Onboarding steps that are finished by their own flow, and the tool that does it. */
const OWN_FLOW: Record<string, string> = {
  send_offer: 'prepare_offer (action send)', accept_offer: 'prepare_joiner_step (action mark_accepted)', finalise_offer: 'prepare_joiner_step (action mark_accepted)',
  review_documents: 'prepare_joiner_step (action approve_documents)', sign_letters: 'prepare_joiner_step (action send_letters)', mark_joined: 'prepare_joiner_step (action mark_joined)',
  confirmation_discussion: 'prepare_probation', confirmation_letter: 'prepare_probation (the letter is sent from Documents)', confirmation_reveal: 'prepare_probation',
  new_joining_date: 'prepare_date_request',
};
/** Offboarding steps that move money: never ticked from Suwi. */
const MONEY_KEYS = new Set(['final_settlement', 'gratuity', 'salary_hold']);

type PanelTask = Awaited<ReturnType<typeof journeyPanel>>['tasks'][number];

function pickTask<T extends { id: string; title: string }>(tasks: T[], ref: unknown, whose: string): T {
  const r = str(ref, 200);
  if (!r) throw new Error('Say which step (its title)');
  const exact = tasks.filter((t) => t.id === r || norm(t.title) === norm(r));
  const hits = exact.length ? exact : tasks.filter((t) => norm(t.title).includes(norm(r)));
  if (hits.length === 1) return hits[0];
  if (!hits.length) throw new Error(`${whose} has no step like "${r}". Steps: ${tasks.slice(0, 25).map((t) => t.title).join('; ')}`);
  throw new Error(`More than one step matches "${r}": ${hits.slice(0, 6).map((t) => t.title).join('; ')}. Ask which one.`);
}

async function joinerPanel(ctx: SuwiContext, ref: unknown) {
  const j = pickJoiner(await openJoiners(ctx), ref);
  const panel = await journeyPanel(ctx.org, j.id, new Date(), lifecycleViewer(ctx.user));
  return { j, tasks: panel.tasks as PanelTask[] };
}

// ─── journey_tasks ──────────────────────────────────────────────────────────

defineTools({
  name: 'journey_tasks',
  area: 'people',
  label: (i) => `Onboarding steps for ${str(i.joiner) || 'a joiner'}`,
  description: 'ONE joiner\'s onboarding journey — use this, not lifecycle_onboarding_board, for one named joiner. Their steps (employee lifecycle: pre-boarding, first week, probation): each step\'s owner, status, due date, whether it is late and whether its owner can be reminded. For "What is pending for Tanya?", "Has Kabir\'s laptop been set up?". openOnly true leaves out finished steps. To tick, skip, reopen or remind use prepare_journey_task.',
  input_schema: { type: 'object', properties: { joiner: { type: 'string', description: 'Joiner\'s name or journey id' }, openOnly: { type: 'boolean' } }, required: ['joiner'] },
  api: { method: 'GET', path: '/admin/lifecycle/journeys/x' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    const { j, tasks } = await joinerPanel(ctx, i.joiner);
    const list = tasks.filter((t) => !i.openOnly || !['done', 'skipped', 'cancelled'].includes(t.status)).map((t) => ({
      step: t.title, phase: t.phase, owner: t.ownerName ? `${OWNER_LABEL[t.ownerRole] ?? t.ownerRole} (${t.ownerName})` : OWNER_LABEL[t.ownerRole] ?? t.ownerRole,
      status: STATUS_LABEL[t.status] ?? t.status, due: t.dueAt?.slice(0, 10) ?? null, late: t.late, canRemind: t.canNudge && !t.nudgedToday,
      ...(t.doneByName ? { doneBy: t.doneByName } : {}), ...(t.note ? { note: t.note } : {}),
    }));
    return {
      data: { joiner: j.name, joining: j.tj ?? null, count: list.length, steps: list },
      tables: list.length ? [{ title: `${j.name}: onboarding steps`, columns: ['Step', 'Owner', 'Status', 'Due'], rows: list.map((t) => [t.step, t.owner, `${t.status}${t.late ? ' (late)' : ''}`, dayText(t.due)]), report: ONBOARDING_LINK }] : undefined,
      links: [ONBOARDING_LINK],
    };
  },
});

// ─── prepare_journey_task ───────────────────────────────────────────────────

const TASK_ACTIONS = ['done', 'skip', 'reopen', 'remind'] as const;
type TaskAction = (typeof TASK_ACTIONS)[number];

defineTools({
  name: 'prepare_journey_task',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: ${str(i.action) || 'update'} "${str(i.task) || 'a step'}" for ${str(i.joiner) || 'a joiner'}`,
  description: 'Prepare ONE change to a joiner\'s onboarding step (employee lifecycle): action done ("Laptop is set up for Kabir"), skip (not needed for them), reopen (undo a done or skipped step), remind (push or email whoever it waits on, once a day: "Remind Tanya\'s manager about the Day-1 setup"). task = the step\'s title (journey_tasks lists them). note: optional. Steps with their own flow (offer, documents, letters, mark joined, confirmation, joining date) point to their tool instead. Changes nothing until HR confirms.',
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: [...TASK_ACTIONS] },
      joiner: { type: 'string', description: 'Joiner\'s name or journey id' },
      task: { type: 'string', description: 'The step\'s title' },
      note: { type: 'string', description: 'Optional note kept on the step (max 1000 characters)' },
    },
    required: ['action', 'joiner', 'task'],
  },
  api: { method: 'POST', path: '/admin/lifecycle/journeys/x/tasks/x' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    const action = str(i.action) as TaskAction;
    if (!TASK_ACTIONS.includes(action)) throw new Error(`action is one of ${TASK_ACTIONS.join(', ')}`);
    const { j, tasks } = await joinerPanel(ctx, i.joiner);
    const t = pickTask(tasks, i.task, j.name);
    const first = j.name.split(' ')[0];
    if (action !== 'remind' && t.systemKey && OWN_FLOW[t.systemKey]) return { data: { prepared: false, message: `"${t.title}" is finished by its own flow, not a tick: use ${OWN_FLOW[t.systemKey]}.` }, links: [ONBOARDING_LINK] };
    const finished = ['done', 'skipped', 'cancelled'].includes(t.status);
    if ((action === 'done' || action === 'skip') && finished) return { data: { prepared: false, message: `"${t.title}" is already ${STATUS_LABEL[t.status].toLowerCase()}.` } };
    if (action === 'reopen' && !['done', 'skipped'].includes(t.status)) return { data: { prepared: false, message: `"${t.title}" is ${STATUS_LABEL[t.status].toLowerCase()}, not done or skipped: nothing to reopen.` } };
    if (action === 'remind') {
      if (finished) return { data: { prepared: false, message: `"${t.title}" is already ${STATUS_LABEL[t.status].toLowerCase()}: nobody to remind.` } };
      if (!t.canNudge) return { data: { prepared: false, message: `Nobody can be reminded about "${t.title}" (it is HR's own step, automatic, or not open yet).` } };
      if (t.nudgedToday) return { data: { prepared: false, message: `"${t.title}" was already reminded today. You can remind again tomorrow.` } };
    }
    const owner = t.ownerName ?? OWNER_LABEL[t.ownerRole] ?? t.ownerRole;
    const note = str(i.note, 1000);
    const title = { done: `Mark "${t.title}" done for ${j.name}`, skip: `Skip "${t.title}" for ${j.name}`, reopen: `Reopen "${t.title}" for ${j.name}`, remind: `Remind ${owner} about "${t.title}" (${j.name})` }[action];
    const lines = {
      done: [{ text: `Ticks "${t.title}" (owner: ${owner}) as done by ${ctx.user.name}, today${note ? `, note "${note}"` : ''}. Steps that wait on it open as usual.` }, { text: 'Undo reopens it.', tone: 'info' as const }],
      skip: [{ text: `Marks "${t.title}" as skipped for ${first}${note ? ` ("${note}")` : ''}: it no longer counts as pending or late.` }, { text: 'Undo reopens it.', tone: 'info' as const }],
      reopen: [{ text: `Opens "${t.title}" again (it was ${STATUS_LABEL[t.status].toLowerCase()}${t.doneByName ? ` by ${t.doneByName}` : ''}): ${owner} sees it as to do.` }],
      remind: [{ text: `Sends ${owner} a reminder${t.ownerRole === 'employee' && !j.userId ? ' by email' : ' in the app'}: "${t.title}"${t.dueAt ? `, due ${dayText(t.dueAt.slice(0, 10))}` : ''}.` }, { text: 'One reminder per step a day. Cannot be undone once sent.', tone: 'warn' as const }],
    }[action];
    const proposalId = await propose(ctx, {
      kind: 'lifecycle_journey_task', area: 'people', title,
      summary: `${j.name}${j.designation ? ` (${j.designation})` : ''}: ${t.title}.`,
      lines, effectiveFrom: ctx.today, undoable: action === 'done' || action === 'skip',
      payload: { org: ctx.org, hr: { userId: ctx.userId, name: ctx.user.name }, journeyId: j.id, taskId: t.id, taskTitle: t.title, name: j.name, action, note },
    });
    return { data: { prepared: true, title, note: 'Nothing happens until HR confirms.' }, proposalId, links: [ONBOARDING_LINK] };
  },
});

type JTPayload = { org: string; hr: { userId: string; name: string }; journeyId: string; taskId: string; taskTitle: string; name: string; action: TaskAction; note: string };
defineExecutor('lifecycle_journey_task', {
  async run(p) {
    const { org, hr, journeyId, taskId, taskTitle, name, action, note } = p.payload as JTPayload;
    if (action === 'remind') {
      const r = await nudgeTask(org, journeyId, taskId, hr);
      return { message: `${r.nudged.to} was reminded about "${taskTitle}".` };
    }
    await actOnTaskByHr(org, journeyId, taskId, { action: action === 'skip' ? 'skip' : action, ...(note ? { note } : {}) }, hr);
    return { message: `"${taskTitle}" for ${name} is ${action === 'done' ? 'done' : action === 'skip' ? 'skipped' : 'open again'}.` };
  },
  async undo(p) {
    const { org, hr, journeyId, taskId, taskTitle, name } = p.payload as JTPayload;
    await actOnTaskByHr(org, journeyId, taskId, { action: 'reopen' }, hr);
    return `"${taskTitle}" for ${name} is open again.`;
  },
});

// ─── prepare_offboarding_task ───────────────────────────────────────────────

defineTools({
  name: 'prepare_offboarding_task',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: ${str(i.action) || 'update'} ${str(i.task) || 'a step'} for ${str(i.person) || 'a leaver'}`,
  description: 'Prepare ONE change to a leaver\'s offboarding (employee lifecycle). action done: tick an offboarding step done (relieving letter sent, EPFO exit, KT session, thank-you note, documents saved, face data deleted, …): task = its title. action remind: remind whoever holds an open item (the manager\'s handover checklist, the leaver\'s handover uploads, an open clearance item\'s team, the exit interview), once a day: task = what it is about. With no task, lists the steps and reminders open. The final settlement, gratuity and salary hold move money and are not ticked here. Clearance items go through prepare_offboarding_step tick_clearance. Changes nothing until HR confirms.',
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['done', 'remind'] },
      person: { type: 'string', description: 'The leaver\'s name, employee ID or userId' },
      task: { type: 'string', description: 'The step\'s title (done) or what the reminder is about (remind)' },
      note: { type: 'string', description: 'done: optional note (max 300 characters)' },
    },
    required: ['action', 'person'],
  },
  api: { method: 'POST', path: '/admin/lifecycle/offboarding/x/tasks/x' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    const { people } = await leavers(ctx);
    const person = pickLeaver(people, i.person);
    const detail = await offboardingDetail(ctx.userId, person.userId);
    const tasks = (detail.tasks as { id: string; systemKey?: string; title: string; status: string; ownerRole: string; ownerName?: string; dueAt?: string | null }[]);
    const tickable = tasks.filter((t) => t.systemKey && !MONEY_KEYS.has(t.systemKey) && !['done', 'skipped', 'cancelled'].includes(t.status));
    const nudges = detail.nudges as { item: string; label: string; to: string; what: string; late: boolean; sentToday: boolean }[];
    const action = str(i.action);
    if (action !== 'done' && action !== 'remind') throw new Error('action is done or remind');
    if (!str(i.task)) {
      return {
        data: { leaver: person.name, stepsOpen: tickable.map((t) => ({ step: t.title, owner: t.ownerName ?? OWNER_LABEL[t.ownerRole] ?? t.ownerRole, due: t.dueAt?.slice(0, 10) ?? null })), reminders: nudges.map((n) => ({ about: n.what, to: n.to, late: n.late, sentToday: n.sentToday })), note: 'Say which one.' },
        links: [OFFBOARDING_LINK],
      };
    }
    const first = person.name.split(' ')[0];
    if (action === 'done') {
      const any = tasks.filter((t) => t.systemKey);
      const t = pickTask(any.map((x) => ({ ...x, id: x.id })), i.task, person.name);
      if (t.systemKey && MONEY_KEYS.has(t.systemKey)) return { data: { prepared: false, message: `"${t.title}" moves money: it is done on the Offboarding page by someone with payroll access, not from Suwi.` }, links: [OFFBOARDING_LINK] };
      if (['done', 'skipped', 'cancelled'].includes(t.status)) return { data: { prepared: false, message: `"${t.title}" is already ${STATUS_LABEL[t.status]?.toLowerCase() ?? t.status}.` } };
      const note = str(i.note, 300);
      const title = `Mark "${t.title}" done for ${person.name}`;
      const proposalId = await propose(ctx, {
        kind: 'lifecycle_offboarding_task', area: 'people', title,
        summary: `${person.name}'s offboarding: ${t.title} is done.`,
        lines: [
          { text: `Ticks "${t.title}" (owner: ${t.ownerName ?? OWNER_LABEL[t.ownerRole] ?? t.ownerRole}) as done by ${ctx.user.name}, today${note ? `, note "${note}"` : ''}.` },
          { text: 'No Undo from Suwi: an offboarding step ticked done stays done.', tone: 'warn' },
        ],
        effectiveFrom: ctx.today, undoable: false,
        payload: { hrUserId: ctx.userId, action: 'done', userId: person.userId, name: person.name, systemKey: t.systemKey, taskTitle: t.title, note },
      });
      return { data: { prepared: true, title, note: 'Nothing happens until HR confirms.' }, proposalId, links: [OFFBOARDING_LINK] };
    }
    if (!nudges.length) return { data: { prepared: false, message: `Nothing on ${first}'s offboarding can be reminded about now (reminders stop after the last working day).` } };
    const n = norm(i.task);
    const hits = nudges.filter((x) => norm(x.what).includes(n) || norm(x.to).includes(n) || norm(x.item).includes(n.replace(/ /g, '_')));
    if (hits.length !== 1) throw new Error(hits.length ? `More than one reminder matches: ${hits.map((x) => `${x.what} (${x.to})`).join('; ')}. Ask which one.` : `No open reminder like "${str(i.task)}". Open: ${nudges.map((x) => `${x.what} (${x.to})`).join('; ')}`);
    const nudge = hits[0];
    if (nudge.sentToday) return { data: { prepared: false, message: `${nudge.to} was already reminded about "${nudge.what}" today. You can remind again tomorrow.` } };
    const title = `Remind ${nudge.to}: ${nudge.what} (${person.name})`;
    const proposalId = await propose(ctx, {
      kind: 'lifecycle_offboarding_task', area: 'people', title,
      summary: `${nudge.to} is reminded about "${nudge.what}" for ${person.name}'s exit${nudge.late ? ' (it is late)' : ''}.`,
      lines: [
        { text: `Sends ${nudge.to} a reminder in the app (IT, Admin and Finance staff also get an email): "${nudge.what}".` },
        { text: 'One reminder per item a day. Cannot be undone once sent.', tone: 'warn' },
      ],
      effectiveFrom: ctx.today, undoable: false,
      payload: { hrUserId: ctx.userId, action: 'remind', userId: person.userId, name: person.name, item: nudge.item, what: nudge.what, to: nudge.to },
    });
    return { data: { prepared: true, title, note: 'Nothing is sent until HR confirms.' }, proposalId, links: [OFFBOARDING_LINK] };
  },
});

defineExecutor('lifecycle_offboarding_task', {
  async run(p) {
    const x = p.payload as { hrUserId: string; action: 'done' | 'remind'; userId: string; name: string; systemKey?: string; taskTitle?: string; note?: string; item?: string; what?: string; to?: string };
    if (x.action === 'remind') {
      await sendNudge(x.hrUserId, x.userId, { item: x.item });
      return { message: `${x.to} was reminded: ${x.what}.` };
    }
    await offboardingTaskDone(x.hrUserId, x.userId, x.systemKey!, { action: 'done', ...(x.note ? { note: x.note } : {}) });
    return { message: `"${x.taskTitle}" for ${x.name} is done.` };
  },
});

// ─── closed_journeys ────────────────────────────────────────────────────────

const CLOSED_LABEL: Record<string, string> = { declined: 'Declined', expired: 'Expired', not_joining: 'Not joining' };

defineTools({
  name: 'closed_journeys',
  area: 'people',
  label: (i) => `Closed offers${str(i.name) ? ` (${str(i.name)})` : ''}`,
  description: 'The Onboarding board\'s Closed view: offers that ended before joining (declined, expired, not joining), newest first, with the role, joining date, when it closed and why. For "Who declined our offers this month?", "Did Ishaan\'s offer expire?". name filters by candidate, role or team. To take one back up use prepare_offer_status action reopen.',
  input_schema: { type: 'object', properties: { name: { type: 'string' }, status: { type: 'string', enum: ['declined', 'expired', 'not_joining'] } } },
  api: { method: 'GET', path: '/admin/lifecycle/closed' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    const { journeys } = await closedJourneys(ctx.org, str(i.name) ? { q: str(i.name, 80) } : {});
    const rows = journeys.filter((j) => !str(i.status) || j.status === str(i.status)).map((j) => ({
      name: j.name, role: j.designation ?? null, team: j.department ?? null, status: CLOSED_LABEL[j.status] ?? j.status,
      joining: j.tj ?? null, offerSent: j.offerSentAt?.slice(0, 10) ?? null, closed: j.closedAt?.slice(0, 10) ?? null, reason: j.closedReason ?? null,
    }));
    return {
      data: { count: rows.length, closed: rows.slice(0, 80), ...(rows.length > 80 ? { more: rows.length - 80 } : {}) },
      tables: rows.length ? [{ title: 'Closed offers', columns: ['Name', 'Role', 'Status', 'Closed', 'Reason'], rows: rows.slice(0, 200).map((r) => [r.name, r.role ?? '—', r.status, dayText(r.closed), r.reason ?? '—']), report: ONBOARDING_LINK }] : undefined,
      links: [ONBOARDING_LINK],
    };
  },
});
