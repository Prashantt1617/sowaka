// Removing someone's reporting manager (Playbook: remove-manager): the profile's and org chart's own
// "Remove manager" (removeManager, DELETE /admin/reporting/employees/:employeeUserId/manager). The card warns
// that without a manager the person cannot raise leave, overtime, claims or corrections (every request needs
// an active reporting manager), and what is still waiting. Undo puts the manager back (assignManager).
import { assignManager, removeManager } from '../../services/reporting.service';
import { defineExecutor, propose } from '../proposals';
import { defineTools } from '../tools';
import { findPerson, roster, teamOf } from './people';
import { waitingOn } from './manager';

defineTools({
  name: 'prepare_remove_manager',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: remove ${i.person}'s reporting manager`,
  description: "Prepare removing a person's reporting manager, so they report to nobody (top of the org chart). Give the person (name, employee ID or userId). The card warns that without a manager they cannot raise leave, overtime, claims or corrections. Changes nothing until HR confirms; Undo puts the manager back. To move someone to another manager use prepare_change_manager.",
  input_schema: { type: 'object', properties: { person: { type: 'string', description: 'Name, employee ID or userId' } }, required: ['person'] },
  api: { method: 'DELETE', path: '/admin/reporting/employees/x/manager' },
  async run(ctx, i) {
    const all = await roster(ctx);
    const person = await findPerson(ctx, i.person, all);
    const old = person.managerUserId ? all.find((p) => p.userId === person.managerUserId) : undefined;
    if (!person.managerUserId) return { data: { nothingToDo: true, message: `${person.name} has no reporting manager.` } };
    const first = person.name.split(' ')[0];
    const oldName = old?.name ?? 'their manager';
    const waiting = await waitingOn(person.userId);
    const oldOthers = old ? teamOf(old.userId, all, false).filter((p) => p.userId !== person.userId).length : 1;
    const title = `Remove ${first}'s reporting manager`;
    const proposalId = await propose(ctx, {
      kind: 'remove_manager', area: 'people', title,
      summary: `${person.name} stops reporting to ${oldName} and reports to nobody, from today.`,
      lines: [
        { text: `Org chart: ${person.name} moves to the top, with no manager above.` },
        { text: `Until HR gives ${first} a manager again, ${first} cannot raise leave, overtime, claims or attendance corrections in the app: every request needs an active reporting manager.`, tone: 'warn' },
        ...(waiting.total ? [{ text: `${waiting.total} request${waiting.total === 1 ? '' : 's'} still waiting (${[waiting.leave && `${waiting.leave} leave`, waiting.overtime && `${waiting.overtime} overtime`, waiting.claims && `${waiting.claims} claim${waiting.claims === 1 ? '' : 's'}`, waiting.corrections && `${waiting.corrections} correction${waiting.corrections === 1 ? '' : 's'}`].filter(Boolean).join(', ')}): HR can still decide them from the dashboard.`, tone: 'info' as const }] : []),
        ...(old && !oldOthers ? [{ text: `${old.name} has no other reports and stops being marked as a manager.`, tone: 'warn' as const }] : []),
        { text: `Undo makes ${first} report to ${oldName} again.`, tone: 'info' },
      ],
      effectiveFrom: ctx.today, undoable: true,
      payload: { userId: person.userId, personName: person.name, oldManagerId: person.managerUserId, oldManagerName: oldName, byUserId: ctx.userId },
    });
    return { data: { prepared: true, title, from: oldName, waiting: waiting.total, note: 'Nothing is saved until HR presses Confirm on the card.' }, proposalId, links: [{ label: `Open ${first}'s org chart`, userId: person.userId, tab: 'orgchart' }] };
  },
});

defineExecutor('remove_manager', {
  async run(p) {
    const { userId, personName, byUserId } = p.payload as { userId: string; personName: string; byUserId: string };
    await removeManager(byUserId, userId);
    return { message: `${personName} now has no reporting manager.` };
  },
  async undo(p) {
    const { userId, personName, oldManagerId, oldManagerName, byUserId } = p.payload as { userId: string; personName: string; oldManagerId: string; oldManagerName: string; byUserId: string };
    await assignManager(byUserId, userId, oldManagerId);
    return `${personName} reports to ${oldManagerName} again.`;
  },
});
