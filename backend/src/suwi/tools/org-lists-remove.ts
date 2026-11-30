// Removing names from the company's saved Departments / Designations lists (Playbook:
// remove-department-designation): the same settings update People › Departments / Designations use
// (updateCompanySettings, PATCH /admin/company/settings). Nobody is moved: people who hold the name keep it
// (and while anyone does, the pages still show it as held). Undo adds the names back.
import { getCompanySettings, updateCompanySettings } from '../../services/company-settings.service';
import { defineExecutor, propose } from '../proposals';
import { defineTools, str } from '../tools';
import { roster } from './people';

type Which = 'department' | 'designation';
const LIST: Record<Which, 'departmentList' | 'designationList'> = { department: 'departmentList', designation: 'designationList' };
const clean = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

defineTools({
  name: 'prepare_remove_department_or_designation',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: remove ${Array.isArray(i.names) ? i.names.join(', ') : 'names'} from ${i.kind === 'designation' ? 'designations' : 'departments'}`,
  description: "Prepare removing one or more names from the company's saved Departments or Designations list (People › Departments / Designations). Nobody is moved: anyone who holds the name keeps it (the card says how many), so to empty a department first move people with prepare_bulk_assign. kind: department or designation. Changes nothing until HR confirms; Undo adds the names back.",
  input_schema: { type: 'object', properties: { kind: { type: 'string', enum: ['department', 'designation'] }, names: { type: 'array', items: { type: 'string' } } }, required: ['kind', 'names'] },
  api: { method: 'PATCH', path: '/admin/company/settings' },
  async run(ctx, i) {
    const kind: Which = str(i.kind) === 'designation' ? 'designation' : 'department';
    const wanted = (Array.isArray(i.names) ? i.names : [i.names]).map((n) => clean(str(n, 80))).filter(Boolean);
    if (!wanted.length) throw new Error(`Give the ${kind} names to remove`);
    const saved = (await getCompanySettings(ctx.userId))[LIST[kind]];
    const people = await roster(ctx);
    const removing: string[] = [];
    const skipped: { who: string; reason: string }[] = [];
    for (const w of wanted) {
      const hit = saved.find((n) => n.toLowerCase() === w);
      if (!hit) skipped.push({ who: w, reason: `Not on the saved ${kind} list` });
      else if (!removing.includes(hit)) removing.push(hit);
    }
    if (!removing.length) return { data: { nothingToDo: true, skipped, message: `None of these is on the saved ${kind} list.`, saved } };
    const holders = removing.map((n) => ({ name: n, count: people.filter((p) => (kind === 'department' ? p.department : p.designation)?.toLowerCase() === n.toLowerCase()).length }));
    const held = holders.filter((h) => h.count);
    const plural = kind === 'department' ? 'Departments' : 'Designations';
    const title = `Remove ${removing.length === 1 ? removing[0] : `${removing.length} names`} from ${plural}`;
    const proposalId = await propose(ctx, {
      kind: 'remove_org_list_names', area: 'people', title,
      summary: `${removing.join(', ')} ${removing.length === 1 ? 'is' : 'are'} taken off the saved ${kind} list. Nobody is moved.`,
      lines: [
        { text: `Removes from People › ${plural}: ${removing.join(', ')}. They stop being offered on profiles, imports and bulk assign.` },
        ...(held.length ? [{ text: `Still held by people, who keep it: ${held.map((h) => `${h.name} (${h.count})`).join(', ')}. While anyone holds a name the page still lists it as held.`, tone: 'warn' as const }] : [{ text: `Nobody holds ${removing.length === 1 ? 'it' : 'these'} now.`, tone: 'info' as const }]),
        ...(skipped.length ? [{ text: `Left out: ${skipped.map((s) => `${s.who} (${s.reason})`).join('; ')}.`, tone: 'info' as const }] : []),
        { text: 'Undo adds the names back.', tone: 'info' as const },
      ],
      effectiveFrom: ctx.today, undoable: true,
      payload: { byUserId: ctx.userId, which: kind, removing },
    });
    return { data: { prepared: true, title, removing, stillHeld: held, skipped, note: 'Nothing is saved until HR presses Confirm on the card.' }, proposalId, links: [{ label: `Open ${plural}`, view: kind === 'department' ? 'departments' : 'designations' }] };
  },
});

defineExecutor('remove_org_list_names', {
  async run(p) {
    const { byUserId, which, removing } = p.payload as { byUserId: string; which: Which; removing: string[] };
    const current = (await getCompanySettings(byUserId))[LIST[which]];
    const drop = new Set(removing.map((n) => n.toLowerCase()));
    const removed = current.filter((n) => drop.has(n.toLowerCase()));
    if (removed.length) await updateCompanySettings(byUserId, { [LIST[which]]: current.filter((n) => !drop.has(n.toLowerCase())) });
    return { message: removed.length ? `Removed ${removed.join(', ')} from the ${which} list.` : `Nothing to remove: not on the ${which} list any more.`, undo: { removed } };
  },
  async undo(p) {
    const { byUserId, which } = p.payload as { byUserId: string; which: Which };
    const removed = ((p.undo as { removed?: string[] } | undefined)?.removed) ?? [];
    const current = (await getCompanySettings(byUserId))[LIST[which]];
    const lower = new Set(current.map((n) => n.toLowerCase()));
    await updateCompanySettings(byUserId, { [LIST[which]]: [...current, ...removed.filter((n) => !lower.has(n.toLowerCase()))] });
    return `Added ${removed.join(', ') || 'nothing'} back to the ${which} list.`;
  },
});
