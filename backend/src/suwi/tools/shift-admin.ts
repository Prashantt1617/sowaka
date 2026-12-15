// Shift Templates' own buttons (Playbook: set-default-shift, unassign-shift, delete-shift-template):
//  - Make default (setDefaultShift, POST /admin/shifts/:shiftId/default): everyone not on another template
//    follows it from then on. Undo makes the old default the default again.
//  - Unassign (unassignShiftUsers, POST /admin/shifts/:shiftId/unassign): people go back to the Default from
//    tomorrow. Undo puts them back on the template (assignShiftToUsers).
//  - Delete (deleteShift, DELETE /admin/shifts/:shiftId): only an empty template (the service refuses one with
//    people on it); it is retired, and the days it covered stay graded by it. No Undo (the page has none).
import { shiftTemplates } from '../../config/db';
import { assignShiftToUsers, defaultTemplateFor, deleteShift, setDefaultShift, templateHeadcounts, unassignShiftUsers } from '../../services/shift.service';
import { defineTools, str, SuwiContext } from '../tools';
import { defineExecutor, propose } from '../proposals';
import { templateNamed } from './shifts';
import { addDays, niceDate, resolveTeam } from './team';
import { roster } from './people';

/** A template's hours, from its policy ("09:30–18:30"). */
const hours = (t: { policy?: { startTime?: string; endTime?: string } }) => `${t.policy?.startTime ?? '?'}–${t.policy?.endTime ?? '?'}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

async function templateOrThrow(ctx: SuwiContext, name: string) {
  if (!name) throw new Error('Say which shift template');
  const tpl = await templateNamed(ctx, name);
  if (!tpl) {
    const names = (await shiftTemplates().find({ org: ctx.org, deletedAt: { $exists: false } } as never, { projection: { _id: 0, name: 1 } }).toArray()).map((t) => t.name);
    throw new Error(`No shift template called "${name}". The templates are: ${names.join(', ') || 'none'}`);
  }
  return tpl;
}

defineTools(
  {
    name: 'prepare_default_shift',
    area: 'attendance',
    acts: true,
    label: (i) => `Prepared: make ${i.template ?? 'a template'} the Default shift`,
    description: "Prepare making ONE shift template the company's Default (Shift Templates › Make default): everyone not assigned to another template follows it. Give the template name (shift_templates lists them). The card names the current Default and how many people follow it. Changes nothing until HR confirms; Undo makes the old Default the Default again.",
    input_schema: { type: 'object', properties: { template: { type: 'string' } }, required: ['template'] },
    api: { method: 'POST', path: '/admin/shifts/x/default' },
    async run(ctx, i) {
      const tpl = await templateOrThrow(ctx, str(i.template));
      if (!tpl.active) throw new Error(`${tpl.name} is inactive: an inactive template cannot be the Default. Make it active on Shift Templates first.`);
      const current = await defaultTemplateFor(ctx.org);
      if (current && String(current._id) === String(tpl._id)) return { data: { nothingToDo: true, message: `${tpl.name} is already the Default.` } };
      // Who follows the Default: everyone active not on another live template.
      const live = await shiftTemplates().find({ org: ctx.org, deletedAt: { $exists: false }, active: true } as never, { projection: { _id: 1, assignedUserIds: 1 } }).toArray();
      const assigned = new Set(live.flatMap((t) => (String(t._id) === String(current?._id) ? [] : t.assignedUserIds ?? [])));
      const followers = (await roster(ctx)).filter((p) => !assigned.has(p.userId)).length;
      const onTpl = (tpl.assignedUserIds ?? []).length;
      const title = `Make ${tpl.name} the Default shift`;
      const proposalId = await propose(ctx, {
        kind: 'default_shift', area: 'attendance', title,
        summary: `${tpl.name} (${hours(tpl)}) becomes the Default instead of ${current?.name ?? 'none'}.`,
        lines: [
          { text: `Default now: ${current ? `${current.name} (${hours(current)})` : 'none'}; after: ${tpl.name} (${hours(tpl)}).` },
          { text: `About ${plural(followers, 'person', 'people')} not assigned to another template follow the Default, so their days are graded by ${tpl.name}'s rules (timings, week offs, leave types, late marks) from now on.`, tone: 'warn', why: 'Templates are the only source of truth: the Default is what everyone unassigned follows.' },
          ...(onTpl ? [{ text: `${plural(onTpl, 'person', 'people')} already on ${tpl.name} stay on it.`, tone: 'info' as const }] : []),
          { text: `Undo makes ${current?.name ?? 'the old template'} the Default again.`, tone: 'info' },
        ],
        effectiveFrom: ctx.today, undoable: Boolean(current),
        payload: { templateId: String(tpl._id), templateName: tpl.name, previousId: current ? String(current._id) : null, previousName: current?.name ?? null, byUserId: ctx.userId },
      });
      return { data: { prepared: true, title, from: current?.name ?? null, to: tpl.name, followers, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open shift templates', view: 'shifttypes' }] };
    },
  },
  {
    name: 'prepare_unassign_shift',
    area: 'attendance',
    acts: true,
    label: (i) => `Prepared: take ${Array.isArray(i.names) ? i.names.join(', ') : i.all ? 'everyone' : 'people'} off ${i.template ?? 'a shift template'}`,
    description: "Prepare taking people OFF a shift template (Shift Templates › Unassign), so they follow the Default from tomorrow. Give the template and who: userIds, names, a department, a manager (their direct reports), or all true for everyone on it. Only people on that template are taken off. Changes nothing until HR confirms; Undo puts them back on the template.",
    input_schema: { type: 'object', properties: { template: { type: 'string' }, userIds: { type: 'array', items: { type: 'string' } }, names: { type: 'array', items: { type: 'string' } }, department: { type: 'string' }, manager: { type: 'string' }, all: { type: 'boolean' } }, required: ['template'] },
    api: { method: 'POST', path: '/admin/shifts/x/unassign' },
    async run(ctx, i) {
      const tpl = await templateOrThrow(ctx, str(i.template));
      const on = new Set(tpl.assignedUserIds ?? []);
      if (!on.size) return { data: { nothingToDo: true, message: `Nobody is assigned to ${tpl.name}.` } };
      const def = await defaultTemplateFor(ctx.org);
      if (def && String(def._id) === String(tpl._id)) throw new Error(`${tpl.name} is the Default: people taken off it would still follow it. Move them to another template with prepare_assign_shift instead.`);
      let people: { userId: string; name: string }[];
      if (i.all === true) people = (await roster(ctx)).filter((p) => on.has(p.userId));
      else {
        if (!(Array.isArray(i.userIds) && i.userIds.length) && !(Array.isArray(i.names) && i.names.length) && !str(i.department) && !str(i.manager)) throw new Error('Say who: userIds, names, a department, a manager, or all true');
        people = (await resolveTeam(ctx, i)).people;
      }
      const chosen = people.filter((p) => on.has(p.userId));
      const notOn = people.filter((p) => !on.has(p.userId)).map((p) => p.name);
      if (!chosen.length) return { data: { nothingToDo: true, message: `None of them is on ${tpl.name}.`, notOnIt: notOn.slice(0, 10) } };
      const from = addDays(ctx.today, 1);
      const title = `Take ${chosen.length === 1 ? chosen[0].name.split(' ')[0] : plural(chosen.length, 'person', 'people')} off ${tpl.name}`;
      const proposalId = await propose(ctx, {
        kind: 'unassign_shift', area: 'attendance', title,
        summary: `${plural(chosen.length, 'person', 'people')} leave ${tpl.name} and follow ${def?.name ?? 'the Default'} from ${niceDate(from)}.`,
        lines: [
          { text: `From ${niceDate(from)} their days are graded by ${def ? `${def.name} (${hours(def)})` : 'the Default'} instead of ${tpl.name} (${hours(tpl)}): timings, week offs, leave types and late marks follow it.`, tone: 'warn' },
          { text: 'Days up to today stay graded by the template they were on.', tone: 'info' },
          ...(notOn.length ? [{ text: `Left out (not on ${tpl.name}): ${notOn.slice(0, 8).join(', ')}${notOn.length > 8 ? ` and ${notOn.length - 8} more` : ''}.`, tone: 'info' as const }] : []),
          { text: `Undo puts them back on ${tpl.name}.`, tone: 'info' },
        ],
        effectiveFrom: from, undoable: true, typeToConfirm: chosen.length >= 10 ? String(chosen.length) : undefined,
        preview: { field: 'Shift', rows: chosen.slice(0, 300).map((p) => ({ name: p.name, current: tpl.name, next: def?.name ?? 'Default' })), skipped: [] },
        payload: { templateId: String(tpl._id), templateName: tpl.name, defaultName: def?.name ?? 'the Default', userIds: chosen.map((p) => p.userId), byUserId: ctx.userId },
      });
      return { data: { prepared: true, title, people: chosen.length, from: niceDate(from), note: 'Nothing changes until HR confirms. The card lists everyone.' }, proposalId, links: [{ label: 'Open shift templates', view: 'shifttypes' }] };
    },
  },
  {
    name: 'prepare_delete_shift_template',
    area: 'attendance',
    acts: true,
    label: (i) => `Prepared: delete the ${i.template ?? ''} shift template`,
    description: "Prepare deleting ONE shift template (Shift Templates › Delete). Only a template nobody is on can be deleted (the Default counts everyone on no other template): otherwise the answer says how many are on it (take them off with prepare_unassign_shift or move them with prepare_assign_shift first). The template is retired: the days it covered stay graded by it. If it is the Default, the oldest other active template becomes the Default. Changes nothing until HR confirms; there is no Undo.",
    input_schema: { type: 'object', properties: { template: { type: 'string' } }, required: ['template'] },
    api: { method: 'DELETE', path: '/admin/shifts/x' },
    async run(ctx, i) {
      const tpl = await templateOrThrow(ctx, str(i.template));
      const on = (tpl.assignedUserIds ?? []).length;
      if (on) return { data: { prepared: false, refused: true, message: `${plural(on, 'person is', 'people are')} on ${tpl.name}. Take them off it (prepare_unassign_shift) or move them (prepare_assign_shift) before deleting it.` }, links: [{ label: 'Open shift templates', view: 'shifttypes' }] };
      // The Default also covers everyone on no other template (15 Dec 2026: a card to delete Maxima's General, with 17
      // people on it, said "Nobody is assigned"). Suwi never hands them to another template's rules by a delete.
      const following = tpl.isDefault ? (await templateHeadcounts(ctx.org)).get(String(tpl._id))?.following ?? 0 : 0;
      if (following) return { data: { prepared: false, refused: true, message: `${tpl.name} is the Default and ${plural(following, 'person follows', 'people follow')} it. Make another template the Default first (prepare_default_shift); then it can be deleted.` }, links: [{ label: 'Open shift templates', view: 'shifttypes' }] };
      const successor = tpl.isDefault ? await shiftTemplates().findOne({ org: ctx.org, deletedAt: { $exists: false }, active: true, _id: { $ne: tpl._id } } as never, { sort: { createdAt: 1 } }) : null;
      const title = `Delete the ${tpl.name} shift template`;
      const proposalId = await propose(ctx, {
        kind: 'delete_shift_template', area: 'attendance', title,
        summary: `${tpl.name} (${hours(tpl)}) is retired. Nobody is assigned to it.`,
        lines: [
          { text: `Retire ${tpl.name}: it leaves Shift Templates and can no longer be assigned.` },
          { text: 'Days it already graded stay graded by it (history keeps its rules).', tone: 'info' },
          ...(tpl.isDefault ? [{ text: successor ? `It is the Default: ${successor.name} becomes the Default, and everyone not on another template follows it from then on.` : 'It is the Default and no other template is left: the company policy applies until a template is made.', tone: 'warn' as const }] : []),
          { text: 'This cannot be undone from Suwi (the page has no restore either).', tone: 'warn' },
        ],
        effectiveFrom: ctx.today, undoable: false, typeToConfirm: tpl.isDefault ? tpl.name : undefined,
        payload: { templateId: String(tpl._id), templateName: tpl.name, byUserId: ctx.userId },
      });
      return { data: { prepared: true, title, wasDefault: Boolean(tpl.isDefault), newDefault: successor?.name ?? null, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open shift templates', view: 'shifttypes' }] };
    },
  },
);

defineExecutor('default_shift', {
  async run(p) {
    const { templateId, templateName, byUserId } = p.payload as { templateId: string; templateName: string; byUserId: string };
    await setDefaultShift(byUserId, templateId);
    return { message: `${templateName} is now the Default shift.` };
  },
  async undo(p) {
    const { previousId, previousName, byUserId } = p.payload as { previousId: string | null; previousName: string | null; byUserId: string };
    if (!previousId) throw new Error('There was no Default before');
    await setDefaultShift(byUserId, previousId);
    return `${previousName} is the Default shift again.`;
  },
});

defineExecutor('unassign_shift', {
  async run(p) {
    const { templateId, templateName, defaultName, userIds, byUserId } = p.payload as { templateId: string; templateName: string; defaultName: string; userIds: string[]; byUserId: string };
    const r = await unassignShiftUsers(byUserId, templateId, userIds);
    return { message: `Took ${plural(userIds.length, 'person', 'people')} off ${templateName}; they follow ${defaultName}${r.effectiveFrom ? ` from ${niceDate(r.effectiveFrom)}` : ''}.` };
  },
  async undo(p) {
    const { templateId, templateName, userIds, byUserId } = p.payload as { templateId: string; templateName: string; userIds: string[]; byUserId: string };
    await assignShiftToUsers(byUserId, templateId, userIds);
    return `Put ${plural(userIds.length, 'person', 'people')} back on ${templateName}.`;
  },
});

defineExecutor('delete_shift_template', {
  async run(p) {
    const { templateId, templateName, byUserId } = p.payload as { templateId: string; templateName: string; byUserId: string };
    // Checked again at Confirm: a card made before people followed it (or by the 15 Dec 2026 bug) never retires a Default in use.
    const following = (await templateHeadcounts(p.org)).get(templateId)?.following ?? 0;
    if (following) throw new Error(`${templateName} is the Default and ${plural(following, 'person follows', 'people follow')} it. Make another template the Default first.`);
    const r = await deleteShift(byUserId, templateId);
    return { message: `Deleted the ${templateName} shift template.${r.newDefault ? ` ${r.newDefault} is now the Default.` : ''}` };
  },
});
