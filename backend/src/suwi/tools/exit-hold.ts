// Hold (or release) a leaver's salary for the final settlement (30 Nov 2026, Playbook: hold-salary). Each
// exit carries its own rules (models/user.model.ts ExitRules); holdPay holds pay from the day notice began
// and pays it with the settlement (payrollRun.service). The flag is changed the way the exit form saves it:
// the exit re-recorded with its own fields and rules.holdPay set, PUT /admin/employees/:userId/exit
// (exit.service recordExit), which keeps the clearance, interview and offboarding already on it. It moves
// pay, so it is a separate prepared action behind SUWI_PAY_ACTIONS (prepare_start_exit stays ungated and
// starts an exit on the company's rules for its kind).
import { users } from '../../config/db';
import { recordExit } from '../../services/exit.service';
import type { UserExit } from '../../models/user.model';
import { defineExecutor, propose } from '../proposals';
import { defineTools, str } from '../tools';
import { monthLabel } from './payroll-common';
import { findPerson, roster } from './people';
import { niceDate } from './team';

const bodyOf = (e: UserExit, holdPay: boolean) => ({
  kind: e.kind, lastWorkingDay: e.lastWorkingDay,
  ...(e.noticeFrom ? { noticeFrom: e.noticeFrom } : {}),
  ...(e.noticeDays !== undefined ? { noticeDays: e.noticeDays } : {}),
  ...(e.note ? { note: e.note } : {}),
  ...(e.newManagerUserId ? { newManagerUserId: e.newManagerUserId, ...(e.teamMove === 'now' ? { moveTeamNow: true } : {}) } : {}),
  rules: { ...(e.rules ?? {}), holdPay },
});

defineTools({
  name: 'prepare_hold_salary',
  area: 'payroll',
  payroll: true,
  acts: true,
  movesPay: true,
  label: (i) => `Prepared: ${i.hold === false ? 'release' : 'hold'} salary for ${str(i.person)}`,
  description: 'Prepare ONE card that holds a leaver\'s salary from the day their notice began, to be paid with the final settlement (hold true), or pays it in the monthly runs again (hold false). Only for someone with an exit recorded who has not left yet (start one with prepare_start_exit first). person = name.',
  input_schema: { type: 'object', properties: { person: { type: 'string' }, hold: { type: 'boolean', description: 'Default true' } }, required: ['person'] },
  api: { method: 'PUT', path: '/admin/employees/x/exit' },
  async run(ctx, i) {
    if (ctx.user.dashboardAdmin !== true) return { data: { prepared: false, message: 'Only a dashboard admin can change an exit.' } };
    const p = await findPerson(ctx, i.person, await roster(ctx));
    const u = await users().findOne({ userId: p.userId, org: ctx.org }, { projection: { _id: 0, exit: 1 } });
    const e = u?.exit as UserExit | undefined;
    if (!e) return { data: { prepared: false, message: `${p.name} has no exit recorded. Start one first (prepare_start_exit), then hold the salary.` } };
    if (e.accessEndedAt) return { data: { prepared: false, message: `${p.name} has already left: what is held or paid is settled in their final settlement now.` } };
    const hold = i.hold !== false;
    const now = e.rules?.holdPay !== false;
    if (now === hold) return { data: { prepared: false, message: `${p.name}'s salary is already ${hold ? 'held for the settlement' : 'paid in the monthly runs'}.` } };
    const recordedOn = new Date(e.recordedAt).toISOString().slice(0, 10);
    const from = e.noticeFrom ?? (recordedOn < e.lastWorkingDay ? recordedOn : e.lastWorkingDay);
    const title = `${hold ? 'Hold' : 'Release'} ${p.name}'s salary${hold ? ' for the final settlement' : ''}`;
    const proposalId = await propose(ctx, {
      kind: 'exit_hold_salary', area: 'payroll', title,
      summary: hold ? `Pay from ${niceDate(from)} is held and paid with the final settlement.` : 'Pay goes back into the monthly runs up to the last working day.',
      lines: [
        { text: hold
          ? `Holds ${p.name}'s pay from ${niceDate(from)} (when notice began) to the last working day, ${niceDate(e.lastWorkingDay)}; it is paid with the final settlement.`
          : `Pays ${p.name} in the monthly runs again up to the last working day, ${niceDate(e.lastWorkingDay)}.` },
        { text: `Money: the ${monthLabel(from.slice(0, 7) < ctx.today.slice(0, 7) ? ctx.today.slice(0, 7) : from.slice(0, 7))} run is the first to ${hold ? 'leave those days out' : 'pay those days'}; runs already submitted do not change.`, tone: 'warn' },
        { text: 'Everything else on the exit stays as it is (dates, team move, clearance, interview).', tone: 'info' },
        { text: 'Undo sets it back.', tone: 'info' },
      ],
      effectiveFrom: from, undoable: true,
      payload: { userId: p.userId, name: p.name, hold },
    });
    return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open Exits', view: 'exits' }] };
  },
});

async function setHold(adminUserId: string, userId: string, hold: boolean) {
  const u = await users().findOne({ userId }, { projection: { _id: 0, exit: 1 } });
  const e = u?.exit as UserExit | undefined;
  if (!e) throw new Error('The exit is no longer recorded');
  await recordExit(adminUserId, userId, bodyOf(e, hold));
}
defineExecutor('exit_hold_salary', {
  movesPay: true,
  async run(p) {
    const x = p.payload as { userId: string; name: string; hold: boolean };
    await setHold(p.userId, x.userId, x.hold);
    return { message: x.hold ? `${x.name}'s salary is held for the final settlement.` : `${x.name} is paid in the monthly runs again.` };
  },
  async undo(p) {
    const x = p.payload as { userId: string; name: string; hold: boolean };
    await setHold(p.userId, x.userId, !x.hold);
    return `${x.name}'s salary is back as it was.`;
  },
});
