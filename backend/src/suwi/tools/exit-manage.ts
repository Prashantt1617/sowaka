// Exits after they are recorded (30 Nov, Suwi people pass): read one exit, withdraw it, turn off app
// access now, tick the clearance list, record the exit interview HR held, and close an absconding case.
// Each runs the same exit.service function as People › Employee › Exit on the dashboard, as the HR person,
// and that service keeps its own rules (dashboard admins only, features.exits on). A company with the
// employee lifecycle on keeps its leavers on the Offboarding board: withdrawing there means closing the
// journey, and clearance and closing go through prepare_offboarding_step, so those cards point there.
// The final settlement (amounts, approve, paid) moves money and is not here.
import { EXIT_INTERVIEW_REASONS } from '../../models/user.model';
import { closeCase, endAccessNow, exitDetail, listExits, saveInterview, setClearance, withdrawExit } from '../../services/exit.service';
import { lifecycleEnabled } from '../../services/lifecycle/emails';
import { defineExecutor, propose } from '../proposals';
import { defineTools, dmy, str, SuwiContext } from '../tools';
import { norm } from './people';
import { niceDate } from './team';

type ExitRow = Awaited<ReturnType<typeof listExits>>[number];

/** One person with a recorded exit (they may have left already, so the active roll is not enough). */
async function leaverFrom(ctx: SuwiContext, ref: unknown): Promise<ExitRow> {
  if (ctx.user.dashboardAdmin !== true) throw new Error('Only a dashboard admin can see or change an exit');
  const r = str(ref, 120);
  if (!r) throw new Error('Say whose exit: a name, employee ID or userId');
  const rows = await listExits(ctx.userId);
  const exact = rows.find((x) => x.userId === r || (x.employeeId && x.employeeId.toLowerCase() === r.toLowerCase()));
  if (exact) return exact;
  const n = norm(r);
  const full = rows.filter((x) => norm(x.name) === n);
  const hits = full.length ? full : rows.filter((x) => norm(x.name).split(' ').includes(n) || norm(x.name).includes(n));
  if (hits.length === 1) return hits[0];
  if (!hits.length) throw new Error(`No exit is recorded for "${r}". To record one use prepare_start_exit.`);
  throw new Error(`More than one exit matches "${r}": ${hits.slice(0, 6).map((x) => `${x.name} (last day ${x.lastWorkingDay})`).join(', ')}. Ask which one.`);
}

const profile = (x: { userId: string; name: string }) => ({ label: `Open ${x.name.split(' ')[0]}'s exit`, userId: x.userId, tab: 'exit' });
const OFFBOARDING = { label: 'Open Offboarding', view: 'offboarding' };
const STATE_LABEL: Record<string, string> = { notice: 'On notice', leaving: 'Past the last day (access ends within the hour)', left: 'Left (access ended)' };
const REASON_LABEL: Record<string, string> = { pay: 'Pay', growth: 'Growth', manager: 'Manager', work_life: 'Work-life balance', relocation: 'Relocation', studies: 'Studies', the_work: 'The work itself', personal: 'Personal', other: 'Other' };

// ─── exit_detail ────────────────────────────────────────────────────────────

defineTools({
  name: 'exit_detail',
  area: 'people',
  label: (i) => `Exit of ${str(i.person) || 'someone'}`,
  description: 'ONE person\'s exit — use this, not lifecycle_offboarding_board, for one named leaver (People › Employee › Exit): kind, last working day, notice, state (on notice / left), who takes their team, the clearance list (what is done and by whom), the exit interview answers if filled (with the employee lifecycle on, only whether it is filled: answers are anonymised in Exit insights), and whether an absconding case is still open. Dashboard admins only. Use for "What did Meera say in her exit interview?", "Is Rohan\'s clearance done?", "When is Kabir\'s last day?". Never for managers. Settlement amounts are shown only with access to pay.',
  input_schema: { type: 'object', properties: { person: { type: 'string', description: 'Name, employee ID or userId' } }, required: ['person'] },
  api: { method: 'GET', path: '/admin/employees/x/exit' },
  async run(ctx, i) {
    const row = await leaverFrom(ctx, i.person);
    const { exit: e, settlement } = await exitDetail(ctx.userId, row.userId);
    // With the employee lifecycle on, exit interview answers are seen only anonymised, in Exit insights (offboarding.ts).
    const lifecycle = await lifecycleEnabled(ctx.org);
    const iv = lifecycle ? null : e.interview;
    return {
      data: {
        name: e.name, employeeId: e.employeeId || null, designation: e.designation || null, kind: e.kindLabel, lastWorkingDay: e.lastWorkingDay, noticeFrom: e.noticeFrom, noticeDays: e.noticeDays,
        state: STATE_LABEL[e.state] ?? e.state, accessEndedAt: e.accessEndedAt?.slice(0, 10) ?? null, recordedBy: e.recordedByName || null, note: e.note || null,
        team: e.team ? { to: e.team.newManagerName, moved: Boolean(e.team.movedAt), stillToMove: e.team.size } : null,
        clearance: e.clearance.map((c) => ({ key: c.key, item: c.label, team: c.team, done: c.done, by: c.doneByName || null, on: c.doneAt?.slice(0, 10) ?? null, ...(c.note ? { note: c.note } : {}) })),
        clearanceDone: e.clearanceDone,
        interview: iv ? {
          reason: iv.reason ? REASON_LABEL[iv.reason] ?? iv.reason : null, workRating: iv.workRating ?? null, managerRating: iv.managerRating ?? null,
          wouldComeBack: iv.comeBack ?? null, change: iv.change ?? null, filledBy: iv.filledBy === 'hr' ? `HR (${iv.filledByName ?? ''})` : 'the employee', on: String(iv.filledAt).slice(0, 10),
        } : lifecycle ? (e.interview ? 'filled; the answers are shown only anonymised, in Exit insights' : 'not filled yet') : 'not filled yet',
        absconding: e.kind === 'absconded' ? { caseOpen: e.caseOpen, closedAt: e.caseClosedAt?.slice(0, 10) ?? null } : undefined,
        settlement: settlement ? (ctx.payroll ? { status: e.settlement?.status ?? null, payable: e.settlement ? `₹${Math.round(e.settlement.payablePaise / 100).toLocaleString('en-IN')}` : null } : { status: e.settlement?.status ?? null }) : 'not started',
      },
      tables: [{ title: `${e.name}'s clearance`, columns: ['Item', 'Team', 'Done', 'By'], rows: e.clearance.map((c) => [c.label, c.team ?? '—', c.done ? `Yes${c.doneAt ? `, ${dmy(c.doneAt)}` : ''}` : 'No', c.doneByName || '—']), report: profile(e) }],
      links: [profile(e)],
    };
  },
});

// ─── prepare_withdraw_exit ──────────────────────────────────────────────────

defineTools({
  name: 'prepare_withdraw_exit',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: withdraw ${str(i.person) || 'someone'}'s exit`,
  description: 'Prepare WITHDRAWING a recorded exit (they are staying after all): the exit and end date are removed and they are active again. Only while they still have app access; someone who has already left is added again as a new joiner. Covers exits recorded on the dashboard as well as by Suwi. With the employee lifecycle on, a leaver\'s offboarding is closed on the Offboarding board instead, and the card says so. Changes nothing until HR confirms.',
  input_schema: { type: 'object', properties: { person: { type: 'string', description: 'Name, employee ID or userId' } }, required: ['person'] },
  api: { method: 'DELETE', path: '/admin/employees/x/exit' },
  async run(ctx, i) {
    const row = await leaverFrom(ctx, i.person);
    if (await lifecycleEnabled(ctx.org)) return { data: { prepared: false, message: `${row.name}'s exit is part of an offboarding journey (the employee lifecycle is on). Suwi cannot withdraw it: open ${row.name.split(' ')[0]} on the Offboarding board to change it.` }, links: [OFFBOARDING] };
    if (row.accessEndedAt) return { data: { prepared: false, message: `${row.name} has already left (access ended ${row.accessEndedAt.slice(0, 10)}). To bring them back, add them again as a new joiner.` }, links: [profile(row)] };
    const title = `Withdraw ${row.name}'s exit`;
    const proposalId = await propose(ctx, {
      kind: 'withdraw_exit', area: 'people', title,
      summary: `${row.name}'s ${row.kindLabel.toLowerCase()} exit (last working day ${niceDate(row.lastWorkingDay)}) is withdrawn: they are active again with no end date.`,
      lines: [
        { text: `Removes the exit and the end date; status goes back to active and notice to none.` },
        ...(row.team && !row.team.movedAt ? [{ text: `Their team stays with them (it was due to move to ${row.team.newManagerName || 'a new manager'}).`, tone: 'info' as const }] : []),
        ...(row.team?.movedAt ? [{ text: `Their team already moved to ${row.team.newManagerName}: it does not move back on its own. Use prepare_change_manager for that.`, tone: 'warn' as const }] : []),
        { text: 'The clearance ticks and exit interview on this exit go with it.', tone: 'warn' },
        { text: 'No Undo from Suwi: to record the exit again, use prepare_start_exit.', tone: 'warn' },
      ],
      effectiveFrom: ctx.today, undoable: false,
      payload: { byUserId: ctx.userId, userId: row.userId, name: row.name },
    });
    return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [profile(row)] };
  },
});

defineExecutor('withdraw_exit', {
  async run(p) {
    const { byUserId, userId, name } = p.payload as { byUserId: string; userId: string; name: string };
    await withdrawExit(byUserId, userId);
    return { message: `${name}'s exit is withdrawn: they are active again.` };
  },
});

// ─── prepare_end_access_now ─────────────────────────────────────────────────

defineTools({
  name: 'prepare_end_access_now',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: turn off ${str(i.person) || 'someone'}'s app now`,
  description: 'Prepare TURNING OFF someone\'s app access NOW, before the day after their last working day (a termination, an absconding, or HR wants them off today). Needs an exit recorded first: if there is none, use prepare_start_exit (which also ends access at once for a last day in the past). They are signed out everywhere, device notifications stop and they show as Left. Changes nothing until HR confirms by typing the name. Cannot be undone.',
  input_schema: { type: 'object', properties: { person: { type: 'string', description: 'Name, employee ID or userId' } }, required: ['person'] },
  api: { method: 'POST', path: '/admin/employees/x/exit/end-access' },
  async run(ctx, i) {
    const row = await leaverFrom(ctx, i.person);
    if (row.accessEndedAt) return { data: { prepared: false, message: `${row.name}'s app access already ended on ${row.accessEndedAt.slice(0, 10)}.` }, links: [profile(row)] };
    const early = row.lastWorkingDay >= ctx.today;
    const title = `Turn off ${row.name}'s app now`;
    const proposalId = await propose(ctx, {
      kind: 'end_access_now', area: 'people', title,
      summary: `${row.name} (${row.kindLabel.toLowerCase()}, last working day ${niceDate(row.lastWorkingDay)}) loses app and dashboard access as soon as you confirm.`,
      lines: [
        { text: 'Signs them out on every device, stops device notifications and shows them as Left from now.' },
        ...(early ? [{ text: `This is before their last working day (${niceDate(row.lastWorkingDay)}): they can no longer punch in or apply for anything. The last working day itself does not change.`, tone: 'warn' as const }] : []),
        ...(row.team && !row.team.movedAt ? [{ text: `Their team moves to ${row.team.newManagerName || 'the new manager'} now, with their waiting requests.`, tone: 'info' as const }] : []),
        { text: 'Kept: their record, attendance, payslips and documents.', tone: 'info' },
        { text: 'Cannot be undone: once access ends they come back only as a new joiner.', tone: 'warn' },
      ],
      effectiveFrom: ctx.today, undoable: false, typeToConfirm: row.name,
      payload: { byUserId: ctx.userId, userId: row.userId, name: row.name },
    });
    return { data: { prepared: true, title, typeToConfirm: row.name, note: 'Nothing happens until HR types the name and presses Confirm.' }, proposalId, links: [profile(row)] };
  },
});

defineExecutor('end_access_now', {
  async run(p) {
    const { byUserId, userId, name } = p.payload as { byUserId: string; userId: string; name: string };
    await endAccessNow(byUserId, userId);
    return { message: `${name}'s app access has ended: they are signed out and show as Left.` };
  },
});

// ─── prepare_exit_clearance ─────────────────────────────────────────────────

defineTools({
  name: 'prepare_exit_clearance',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: clearance for ${str(i.person) || 'someone'}`,
  description: 'Prepare ticking (or unticking) items on a leaver\'s clearance list (People › Employee › Exit › Clearance), e.g. "Laptop returned for Rohan", "mark all of Meera\'s clearance done". items: the item keys or labels from exit_detail, or "all". done false unticks. With the employee lifecycle on, use prepare_offboarding_step action tick_clearance instead. Changes nothing until HR confirms; Undo puts the ticks back.',
  input_schema: {
    type: 'object',
    properties: {
      person: { type: 'string', description: 'Name, employee ID or userId' },
      items: { type: 'array', items: { type: 'string' }, description: 'Clearance item keys or labels, or ["all"]' },
      done: { type: 'boolean', description: 'true ticks (default), false unticks' },
    },
    required: ['person', 'items'],
  },
  api: { method: 'PUT', path: '/admin/employees/x/exit/clearance' },
  async run(ctx, i) {
    const row = await leaverFrom(ctx, i.person);
    if (await lifecycleEnabled(ctx.org)) return { data: { prepared: false, message: 'The employee lifecycle is on: clearance is ticked on the Offboarding board. Use prepare_offboarding_step with action tick_clearance.' }, links: [OFFBOARDING] };
    const done = i.done !== false;
    const asked = (Array.isArray(i.items) ? i.items : [i.items]).map((x) => norm(x)).filter(Boolean);
    if (!asked.length) throw new Error('Say which clearance items (or "all")');
    const all = asked.includes('all');
    const picked = row.clearance.filter((c) => all || asked.some((a) => a === norm(c.key) || a === norm(c.label) || norm(c.label).includes(a)));
    const unknown = all ? [] : asked.filter((a) => !row.clearance.some((c) => a === norm(c.key) || a === norm(c.label) || norm(c.label).includes(a)));
    if (unknown.length) throw new Error(`Not on ${row.name}'s clearance list: ${unknown.join(', ')}. The items are: ${row.clearance.map((c) => c.label).join(', ')}`);
    const change = picked.filter((c) => c.done !== done);
    if (!change.length) return { data: { prepared: false, message: `Nothing to change: ${picked.map((c) => c.label).join(', ')} ${picked.length === 1 ? 'is' : 'are'} already ${done ? 'done' : 'open'}.` } };
    const title = `${done ? 'Tick' : 'Untick'} ${change.length} clearance item${change.length === 1 ? '' : 's'} for ${row.name}`;
    const left = row.clearance.filter((c) => !c.done && !(done && change.includes(c)));
    const proposalId = await propose(ctx, {
      kind: 'exit_clearance', area: 'people', title,
      summary: `${change.map((c) => c.label).join(', ')}: ${done ? 'done' : 'open again'}.`,
      lines: [
        { text: `Marks ${change.map((c) => `"${c.label}"`).join(', ')} as ${done ? `done by ${ctx.user.name}, today` : 'not done'}.` },
        { text: left.length ? `Still open after this: ${left.map((c) => c.label).join(', ')}.` : 'Clearance is complete after this.', tone: 'info' },
        { text: 'Undo puts these items back as they were.', tone: 'info' },
      ],
      effectiveFrom: ctx.today, undoable: true,
      preview: { field: 'Clearance', rows: change.map((c) => ({ name: c.label, current: c.done ? 'Done' : 'Open', next: done ? 'Done' : 'Open' })), skipped: [] },
      payload: { byUserId: ctx.userId, userId: row.userId, name: row.name, keys: change.map((c) => c.key), done },
    });
    return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [profile(row)] };
  },
});

defineExecutor('exit_clearance', {
  async run(p) {
    const { byUserId, userId, name, keys, done } = p.payload as { byUserId: string; userId: string; name: string; keys: string[]; done: boolean };
    for (const key of keys) await setClearance(byUserId, userId, { key, done });
    return { message: `${keys.length} clearance item${keys.length === 1 ? '' : 's'} for ${name} ${done ? 'ticked' : 'unticked'}.`, undo: { keys, done: !done } };
  },
  async undo(p) {
    const { byUserId, userId, name } = p.payload as { byUserId: string; userId: string; name: string };
    const u = p.undo as { keys: string[]; done: boolean };
    for (const key of u.keys) await setClearance(byUserId, userId, { key, done: u.done });
    return `${name}'s clearance items are back as they were.`;
  },
});

// ─── prepare_exit_interview ─────────────────────────────────────────────────

defineTools({
  name: 'prepare_exit_interview',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: exit interview for ${str(i.person) || 'someone'}`,
  description: `Prepare RECORDING the exit interview HR held with a leaver (People › Employee › Exit › Exit interview), e.g. "Meera left for growth, rated us 4, manager 3, would come back maybe". reason is one of ${EXIT_INTERVIEW_REASONS.join(', ')}; workRating and managerRating 1 to 5; comeBack yes, maybe or no; change = what they would change (free text). Replaces any answers already there (the card shows them). Changes nothing until HR confirms.`,
  input_schema: {
    type: 'object',
    properties: {
      person: { type: 'string', description: 'Name, employee ID or userId' },
      reason: { type: 'string', enum: [...EXIT_INTERVIEW_REASONS] },
      workRating: { type: 'number', description: 'Working here, 1 to 5' },
      managerRating: { type: 'number', description: 'Their manager, 1 to 5' },
      comeBack: { type: 'string', enum: ['yes', 'maybe', 'no'] },
      change: { type: 'string', description: 'What they would change (max 2000 characters)' },
    },
    required: ['person'],
  },
  api: { method: 'PUT', path: '/admin/employees/x/exit/interview' },
  async run(ctx, i) {
    const row = await leaverFrom(ctx, i.person);
    const body: Record<string, unknown> = {};
    if (str(i.reason)) {
      if (!(EXIT_INTERVIEW_REASONS as readonly string[]).includes(str(i.reason))) throw new Error(`reason is one of ${EXIT_INTERVIEW_REASONS.join(', ')}`);
      body.reason = str(i.reason);
    }
    for (const k of ['workRating', 'managerRating'] as const) {
      if (i[k] === undefined || i[k] === null || i[k] === '') continue;
      const n = Number(i[k]);
      if (!Number.isInteger(n) || n < 1 || n > 5) throw new Error(`${k} is a whole number from 1 to 5`);
      body[k] = n;
    }
    if (str(i.comeBack)) {
      if (!['yes', 'maybe', 'no'].includes(str(i.comeBack))) throw new Error('comeBack is yes, maybe or no');
      body.comeBack = str(i.comeBack);
    }
    if (str(i.change, 2000)) body.change = str(i.change, 2000);
    if (!Object.keys(body).length) throw new Error('Give at least one answer: reason, workRating, managerRating, comeBack or change');
    // With the employee lifecycle on, earlier answers stay anonymised (Exit insights): the card does not show them.
    const hidden = await lifecycleEnabled(ctx.org);
    const was = hidden ? null : row.interview;
    const shown = (k: string, v: unknown) => (v === undefined || v === null || v === '' ? '—' : k === 'reason' ? REASON_LABEL[String(v)] ?? String(v) : String(v));
    const FIELDS: [string, string][] = [['reason', 'Main reason'], ['workRating', 'Working here (1–5)'], ['managerRating', 'Their manager (1–5)'], ['comeBack', 'Would come back'], ['change', 'What they would change']];
    const rows = FIELDS.map(([k, label]) => ({ name: label, current: shown(k, (was as Record<string, unknown> | null)?.[k]), next: shown(k, body[k]) })).filter((r) => r.current !== r.next);
    const title = `Record ${row.name}'s exit interview`;
    const proposalId = await propose(ctx, {
      kind: 'exit_interview', area: 'people', title,
      summary: `Saves ${row.name}'s exit interview as filled by HR (${ctx.user.name}).`,
      lines: [
        { text: `Saves: ${FIELDS.filter(([k]) => body[k] !== undefined).map(([k, label]) => `${label} ${shown(k, body[k])}`).join('; ')}.` },
        ...(hidden && row.interview ? [{ text: 'Replaces the answers already there (not shown here: they are anonymised in Exit insights).', tone: 'warn' as const }] : []),
        ...(was ? [{ text: `Replaces the answers already there (filled by ${was.filledBy === 'hr' ? `HR, ${was.filledByName ?? ''}` : 'the employee'} on ${String(was.filledAt).slice(0, 10)}); answers not given here are left blank.`, tone: 'warn' as const }] : []),
        { text: 'Seen only by dashboard admins, never by their manager.', tone: 'info' },
        { text: 'No Undo from Suwi: change it again here or on their exit.', tone: 'warn' },
      ],
      effectiveFrom: ctx.today, undoable: false,
      preview: { field: 'Exit interview', rows, skipped: [] },
      payload: { byUserId: ctx.userId, userId: row.userId, name: row.name, body },
    });
    return { data: { prepared: true, title, note: 'Nothing is saved until HR confirms.' }, proposalId, links: [profile(row)] };
  },
});

defineExecutor('exit_interview', {
  async run(p) {
    const { byUserId, userId, name, body } = p.payload as { byUserId: string; userId: string; name: string; body: Record<string, unknown> };
    await saveInterview(byUserId, userId, body);
    return { message: `${name}'s exit interview is saved.` };
  },
});

// ─── prepare_close_exit_case ────────────────────────────────────────────────

defineTools({
  name: 'prepare_close_exit_case',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: close ${str(i.person) || 'someone'}'s absconding case`,
  description: 'Prepare CLOSING an absconding case (letters sent, no reply): this lets their final settlement start. Only for an exit of kind absconded whose app access has already ended (prepare_end_access_now first). With the employee lifecycle on, use prepare_offboarding_step action close_exit instead. Changes nothing until HR confirms. Cannot be undone.',
  input_schema: { type: 'object', properties: { person: { type: 'string', description: 'Name, employee ID or userId' } }, required: ['person'] },
  api: { method: 'POST', path: '/admin/employees/x/exit/close-case' },
  async run(ctx, i) {
    const row = await leaverFrom(ctx, i.person);
    if (await lifecycleEnabled(ctx.org)) return { data: { prepared: false, message: 'The employee lifecycle is on: close it on the Offboarding board (prepare_offboarding_step, action close_exit).' }, links: [OFFBOARDING] };
    if (row.kind !== 'absconded') return { data: { prepared: false, message: `${row.name}'s exit is ${row.kindLabel.toLowerCase()}, not an absconding: there is no case to close.` } };
    if (!row.accessEndedAt) return { data: { prepared: false, message: `${row.name}'s app is still on. Turn it off first (prepare_end_access_now), then close the case.` } };
    if (row.caseClosedAt) return { data: { prepared: false, message: `${row.name}'s case was already closed on ${row.caseClosedAt.slice(0, 10)}.` } };
    const title = `Close ${row.name}'s absconding case`;
    const proposalId = await propose(ctx, {
      kind: 'close_exit_case', area: 'people', title,
      summary: `Records that ${row.name}'s absconding case is closed by ${ctx.user.name} today, so the final settlement can start.`,
      lines: [
        { text: 'Closes the case; the final settlement opens on their exit for HR to prepare and approve (Suwi does not set any amounts).' },
        { text: 'Cannot be undone from Suwi.', tone: 'warn' },
      ],
      effectiveFrom: ctx.today, undoable: false,
      payload: { byUserId: ctx.userId, userId: row.userId, name: row.name },
    });
    return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [profile(row)] };
  },
});

defineExecutor('close_exit_case', {
  async run(p) {
    const { byUserId, userId, name } = p.payload as { byUserId: string; userId: string; name: string };
    await closeCase(byUserId, userId);
    return { message: `${name}'s absconding case is closed. Their final settlement can start.` };
  },
});
