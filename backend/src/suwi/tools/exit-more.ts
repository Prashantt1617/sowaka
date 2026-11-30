// More of People › Exits from Suwi (dashboard admins, companies with exits on):
//  - Withdraw an exit (Playbook: withdraw-exit): withdrawExit, DELETE /admin/employees/:userId/exit. They stay:
//    active again, no last day. Only before their access ended; a lifecycle exit (Offboarding board) is
//    withdrawn there. Undo records the same exit again (recordExit).
//  - Record the exit interview (Playbook: record-exit-interview): saveInterview, PUT …/exit/interview, as HR
//    after a conversation. Answers are HR's only (never shown to managers). Saving again replaces them.
// Closing an absconding case starts its final settlement, so it is not here (it waits for the owner's yes).
import { companies, users } from '../../config/db';
import { EXIT_INTERVIEW_REASONS, UserExit } from '../../models/user.model';
import { recordExit, saveInterview, withdrawExit } from '../../services/exit.service';
import { defineTools, num, str, SuwiContext } from '../tools';
import { defineExecutor, propose } from '../proposals';
import { findPerson, roster } from './people';
import { niceDate } from './team';

async function leaver(ctx: SuwiContext, ref: unknown) {
  if (ctx.user.dashboardAdmin !== true) throw new Error('Only a dashboard admin can change an exit');
  const company = await companies().findOne({ id: ctx.org }, { projection: { _id: 0, features: 1 } });
  if (company?.features?.exits !== true) throw new Error('Exits are not switched on for this company');
  const person = await findPerson(ctx, ref, await roster(ctx));
  const full = await users().findOne({ userId: person.userId, org: ctx.org }, { projection: { _id: 0, exit: 1 } });
  return { person, exit: (full?.exit ?? null) as UserExit | null };
}

const REASON_WORDS: [RegExp, (typeof EXIT_INTERVIEW_REASONS)[number]][] = [
  [/pay|salary|money|ctc/, 'pay'], [/growth|career|promotion|learn/, 'growth'], [/manager|boss|lead/, 'manager'], [/work ?life|balance|hours|burn/, 'work_life'],
  [/relocat|moving|city/, 'relocation'], [/stud|mba|course|degree/, 'studies'], [/the work|role|job itself|work itself/, 'the_work'], [/personal|family|health/, 'personal'],
];
const reasonOf = (v: unknown) => {
  const s = str(v).toLowerCase().replace(/[\s-]+/g, '_');
  if (!s) return undefined;
  if ((EXIT_INTERVIEW_REASONS as readonly string[]).includes(s)) return s;
  return REASON_WORDS.find(([re]) => re.test(str(v).toLowerCase()))?.[1] ?? 'other';
};

defineTools(
  {
    name: 'prepare_withdraw_exit',
    area: 'people',
    acts: true,
    label: (i) => `Prepared: withdraw ${i.person}'s exit`,
    description: "Prepare withdrawing a recorded exit because the person is staying (People › Exits › Withdraw). Dashboard admins only. They become active again with no last working day. Only before their access ended; an exit started on the Offboarding board (employee lifecycle) is withdrawn there. Changes nothing until HR confirms; Undo records the same exit again.",
    input_schema: { type: 'object', properties: { person: { type: 'string', description: 'Name, employee ID or userId' } }, required: ['person'] },
    api: { method: 'DELETE', path: '/admin/employees/x/exit' },
    async run(ctx, i) {
      const { person, exit } = await leaver(ctx, i.person);
      const first = person.name.split(' ')[0];
      if (!exit) return { data: { nothingToDo: true, message: `No exit is recorded for ${person.name}.` } };
      if (exit.accessEndedAt) throw new Error(`${person.name} has already left. To bring them back, add them again as a new joiner.`);
      if (exit.offboarding) return { data: { prepared: false, refused: true, message: `${first}'s exit was started on the Offboarding board: change or close it there.` }, links: [{ label: 'Open Offboarding', view: 'offboarding' }] };
      const title = `Withdraw ${first}'s exit`;
      const proposalId = await propose(ctx, {
        kind: 'withdraw_exit', area: 'people', title,
        summary: `${person.name} stays: the exit (last working day ${niceDate(exit.lastWorkingDay)}) is withdrawn and they are active again.`,
        lines: [
          { text: `Now: leaving, last working day ${niceDate(exit.lastWorkingDay)} (${exit.kind}).` },
          { text: `After: active, no last day. Their app access is not ended, and no final settlement is made.` },
          ...(exit.teamMovedAt ? [{ text: 'Their team already moved to the new manager and stays there; move them back with prepare_change_manager if needed.', tone: 'warn' as const }] : []),
          { text: 'Undo records the same exit again.', tone: 'info' },
        ],
        effectiveFrom: ctx.today, undoable: true,
        payload: { userId: person.userId, name: person.name, byUserId: ctx.userId, exit: { kind: exit.kind, lastWorkingDay: exit.lastWorkingDay, noticeFrom: exit.noticeFrom, noticeDays: exit.noticeDays, note: exit.note, newManagerUserId: exit.newManagerUserId, moveTeamNow: exit.teamMove === 'now' } },
      });
      return { data: { prepared: true, title, lastWorkingDay: exit.lastWorkingDay, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: `Open ${first}'s profile`, userId: person.userId }] };
    },
  },
  {
    name: 'prepare_exit_interview',
    area: 'people',
    acts: true,
    label: (i) => `Prepared: ${i.person}'s exit interview`,
    description: `Prepare recording a leaver's exit interview after HR spoke with them (People › Exits › Exit interview). Dashboard admins only; answers are never shown to managers. Fields: reason (one of ${EXIT_INTERVIEW_REASONS.join(', ')}, or in words), workRating and managerRating (1 to 5), comeBack (yes, maybe, no), change (what they would change, in their words). Saving replaces any answers already there. Changes nothing until HR confirms.`,
    input_schema: { type: 'object', properties: { person: { type: 'string' }, reason: { type: 'string' }, workRating: { type: 'number' }, managerRating: { type: 'number' }, comeBack: { type: 'string', enum: ['yes', 'maybe', 'no'] }, change: { type: 'string' } }, required: ['person'] },
    api: { method: 'PUT', path: '/admin/employees/x/exit/interview' },
    async run(ctx, i) {
      const { person, exit } = await leaver(ctx, i.person);
      if (!exit) throw new Error(`No exit is recorded for ${person.name}: record the exit first`);
      const rating = (v: unknown, label: string) => {
        if (v === undefined || v === null || v === '') return undefined;
        const n = num(v, NaN);
        if (!Number.isInteger(n) || n < 1 || n > 5) throw new Error(`${label} is a whole number from 1 to 5`);
        return n;
      };
      const body = { reason: reasonOf(i.reason), workRating: rating(i.workRating, 'workRating'), managerRating: rating(i.managerRating, 'managerRating'), comeBack: str(i.comeBack) || undefined, change: str(i.change, 2000) || undefined };
      if (body.comeBack && !['yes', 'maybe', 'no'].includes(body.comeBack)) throw new Error('comeBack is yes, maybe or no');
      if (!Object.values(body).some((v) => v !== undefined)) throw new Error('Give at least one answer: reason, workRating, managerRating, comeBack or change');
      const first = person.name.split(' ')[0];
      const title = `Record ${first}'s exit interview`;
      const answers = [
        body.reason && `Main reason: ${body.reason.replace(/_/g, ' ')}`, body.workRating && `Working here: ${body.workRating}/5`, body.managerRating && `Their manager: ${body.managerRating}/5`,
        body.comeBack && `Would come back: ${body.comeBack}`, body.change && `Would change: "${body.change.slice(0, 200)}"`,
      ].filter(Boolean) as string[];
      const proposalId = await propose(ctx, {
        kind: 'exit_interview', area: 'people', title,
        summary: `${answers.join('; ')}. Filled by ${ctx.user.name} (HR).`,
        lines: [
          ...answers.map((text) => ({ text })),
          ...(exit.interview ? [{ text: `This replaces the answers ${exit.interview.filledBy === 'employee' ? `${first} gave in the app` : `${exit.interview.filledByName ?? 'HR'} recorded`}.`, tone: 'warn' as const }] : []),
          { text: 'Exit interview answers are seen by dashboard admins only, never by managers.', tone: 'info' },
        ],
        effectiveFrom: ctx.today, undoable: false,
        payload: { userId: person.userId, name: person.name, byUserId: ctx.userId, body },
      });
      return { data: { prepared: true, title, answers, note: 'Nothing is saved until HR confirms.' }, proposalId, links: [{ label: `Open ${first}'s exit`, userId: person.userId }] };
    },
  },
);

defineExecutor('withdraw_exit', {
  async run(p) {
    const { userId, name, byUserId } = p.payload as { userId: string; name: string; byUserId: string };
    await withdrawExit(byUserId, userId);
    return { message: `${name}'s exit is withdrawn: they are active again.` };
  },
  async undo(p) {
    const { userId, name, byUserId, exit } = p.payload as { userId: string; name: string; byUserId: string; exit: Record<string, unknown> };
    const body = Object.fromEntries(Object.entries(exit).filter(([, v]) => v !== undefined && v !== null));
    await recordExit(byUserId, userId, body);
    return `${name}'s exit is recorded again (last working day ${niceDate(String(exit.lastWorkingDay))}).`;
  },
});

defineExecutor('exit_interview', {
  async run(p) {
    const { userId, name, byUserId, body } = p.payload as { userId: string; name: string; byUserId: string; body: Record<string, unknown> };
    await saveInterview(byUserId, userId, body);
    return { message: `Saved ${name.split(' ')[0]}'s exit interview.` };
  },
});
