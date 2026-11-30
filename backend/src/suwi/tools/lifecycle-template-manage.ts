// Onboarding and offboarding templates as a whole (30 Nov, Suwi lifecycle pass): make a new one (blank
// or a copy), rename it, make it the default, switch it off or on, delete an unused one. The steps inside
// a template are prepare_lifecycle_template's. Same services as Employee lifecycle › Templates
// (lifecycle/templates.ts createTemplate, updateTemplate, deleteTemplate), as the HR person; the service
// keeps its rules (the default can't be switched off or deleted, nor a template someone follows).
import type { LifecycleKind } from '../../models/lifecycle.model';
import { createTemplate, deleteTemplate, listTemplates, updateTemplate } from '../../services/lifecycle/templates';
import { defineExecutor, propose } from '../proposals';
import { defineTools, str, SuwiContext } from '../tools';
import { lifecycleOff, plural } from './lifecycle-common';
import { norm } from './people';

const LINK = { label: 'Open Templates', view: 'lifecycle_templates' };
const ACTIONS = ['create', 'rename', 'make_default', 'switch_off', 'switch_on', 'delete'] as const;
type Action = (typeof ACTIONS)[number];
type T = { id: string; name: string; kind: LifecycleKind; isDefault?: boolean; active?: boolean; journeysUsing?: number };

async function templatesOf(ctx: SuwiContext, kind?: LifecycleKind) {
  return (await listTemplates(ctx.org, kind)) as unknown as T[];
}
function pick(all: T[], ref: unknown): T {
  const r = norm(ref);
  if (!r) throw new Error('Say which template');
  const exact = all.filter((t) => norm(t.name) === r || t.id === str(ref));
  const hits = exact.length ? exact : all.filter((t) => norm(t.name).includes(r));
  if (hits.length === 1) return hits[0];
  if (!hits.length) throw new Error(`No template "${str(ref)}". Templates: ${all.map((t) => `${t.name} (${t.kind})`).join(', ')}`);
  throw new Error(`More than one template matches: ${hits.map((t) => `${t.name} (${t.kind})`).join(', ')}. Say which (kind).`);
}

defineTools({
  name: 'prepare_lifecycle_template_manage',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: ${String(i.action ?? 'change').replace('_', ' ')} template ${str(i.template) || str(i.name)}`,
  description: 'Prepare ONE change to an onboarding or offboarding TEMPLATE as a whole (Employee lifecycle › Templates). action create: a new template (kind, name; copyFrom = an existing template\'s name to start from its steps and settings, else the standard steps). rename (template, name). make_default: new joiners (or leavers) follow it unless HR picks another. switch_off / switch_on: a switched-off template is not offered for new journeys (the default cannot be switched off). delete: only a template nobody follows and not the default. To add, rename, move or remove STEPS inside a template use prepare_lifecycle_template. Changes nothing until HR confirms.',
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: [...ACTIONS] },
      kind: { type: 'string', enum: ['onboarding', 'offboarding'] },
      template: { type: 'string', description: 'The template\'s name (all but create)' },
      name: { type: 'string', description: 'create / rename: the new name' },
      copyFrom: { type: 'string', description: 'create: a template to copy' },
    },
    required: ['action'],
  },
  api: { method: 'PUT', path: '/admin/lifecycle/templates/x' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    const action = str(i.action) as Action;
    if (!ACTIONS.includes(action)) throw new Error(`action is one of ${ACTIONS.join(', ')}`);
    const kind = (['onboarding', 'offboarding'].includes(str(i.kind)) ? str(i.kind) : undefined) as LifecycleKind | undefined;
    const all = await templatesOf(ctx, kind);
    const base = { effectiveFrom: ctx.today, kind: 'lifecycle_template_manage' as const, area: 'people' as const };
    if (action === 'create') {
      if (!kind) throw new Error('Say the kind: onboarding or offboarding');
      const name = str(i.name, 80);
      if (!name) throw new Error('Give the new template a name');
      if (all.some((t) => norm(t.name) === norm(name))) throw new Error(`There is already a ${kind} template called "${name}"`);
      const from = str(i.copyFrom) ? pick(all, i.copyFrom) : null;
      const title = `New ${kind} template "${name}"`;
      const proposalId = await propose(ctx, {
        ...base, title,
        summary: from ? `A copy of "${from.name}": the same steps and settings, under a new name.` : `Starts from the standard ${kind} steps.`,
        lines: [
          { text: `Adds "${name}" to Templates (${kind}). Nobody follows it until it is picked for someone or made the default.` },
          { text: 'Undo deletes it again while nobody follows it.', tone: 'info' },
        ],
        undoable: true, payload: { org: ctx.org, byName: ctx.user.name, action, kind, name, copyFromId: from?.id ?? null },
      });
      return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [LINK] };
    }
    const t = pick(all, i.template);
    const users = t.journeysUsing ?? 0;
    let title: string; let lines: { text: string; tone?: 'info' | 'warn' }[]; let undoable = true; const extra: Record<string, unknown> = {};
    if (action === 'rename') {
      const name = str(i.name, 80);
      if (!name) throw new Error('Give the new name');
      if (norm(name) === norm(t.name)) return { data: { prepared: false, message: 'That is already its name.' } };
      title = `Rename template "${t.name}" to "${name}"`;
      lines = [{ text: `Renames the ${t.kind} template. ${users ? `${plural(users, 'person')} following it keep their own copy of its steps.` : ''}`.trim() }, { text: 'Undo puts the old name back.', tone: 'info' }];
      extra.name = name; extra.before = t.name;
    } else if (action === 'make_default') {
      if (t.isDefault) return { data: { prepared: false, message: `"${t.name}" is already the default ${t.kind} template.` } };
      if (t.active === false) return { data: { prepared: false, message: `"${t.name}" is switched off: switch it on first (switch_on).` } };
      const old = all.find((x) => x.kind === t.kind && x.isDefault);
      title = `Make "${t.name}" the default ${t.kind} template`;
      lines = [{ text: `New ${t.kind === 'onboarding' ? 'joiners' : 'leavers'} follow "${t.name}" unless HR picks another${old ? ` (instead of "${old.name}")` : ''}. People already on a template stay on theirs.` }, { text: 'Undo makes the old one the default again.', tone: 'info' }];
      extra.before = old?.id ?? null; extra.beforeName = old?.name ?? null;
    } else if (action === 'switch_off' || action === 'switch_on') {
      const on = action === 'switch_on';
      if ((t.active !== false) === on) return { data: { prepared: false, message: `"${t.name}" is already ${on ? 'on' : 'off'}.` } };
      if (!on && t.isDefault) return { data: { prepared: false, message: `"${t.name}" is the default: make another template the default first.` } };
      title = `Switch ${on ? 'on' : 'off'} template "${t.name}"`;
      lines = [{ text: on ? `"${t.name}" can be picked for new ${t.kind === 'onboarding' ? 'joiners' : 'leavers'} again.` : `"${t.name}" is no longer offered for new journeys.${users ? ` ${plural(users, 'person')} already following it carry on.` : ''}` }, { text: 'Undo switches it back.', tone: 'info' }];
    } else {
      if (t.isDefault) return { data: { prepared: false, message: `"${t.name}" is the default ${t.kind} template and cannot be deleted. Make another the default first.` } };
      if (users) return { data: { prepared: false, message: `${plural(users, 'person')} ${users === 1 ? 'is' : 'are'} following "${t.name}". Move them to another template first (prepare_move_journeys), or switch it off instead.` } };
      title = `Delete template "${t.name}"`;
      lines = [{ text: `Removes the ${t.kind} template "${t.name}" and its steps. Nobody follows it.` }, { text: 'Cannot be undone: switch it off instead to keep it.', tone: 'warn' }];
      undoable = false;
    }
    const proposalId = await propose(ctx, {
      ...base, title, summary: `${t.kind === 'onboarding' ? 'Onboarding' : 'Offboarding'} template "${t.name}"${t.isDefault ? ' (the default)' : ''}${users ? `, followed by ${plural(users, 'person')}` : ''}.`,
      lines, undoable, ...(action === 'delete' ? { typeToConfirm: t.name } : {}),
      payload: { org: ctx.org, byName: ctx.user.name, action, id: t.id, templateName: t.name, ...extra },
    });
    return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [LINK] };
  },
});

type TPayload = { org: string; byName: string; action: Action; id?: string; templateName?: string; kind?: LifecycleKind; name?: string; copyFromId?: string | null; before?: string | null; beforeName?: string | null };
defineExecutor('lifecycle_template_manage', {
  async run(p) {
    const x = p.payload as TPayload;
    if (x.action === 'create') {
      const t = await createTemplate(x.org, { kind: x.kind, name: x.name, ...(x.copyFromId ? { copyFromId: x.copyFromId } : {}) }, x.byName);
      return { message: `Template "${t.name}" is made.`, undo: { id: t.id } };
    }
    if (x.action === 'delete') { await deleteTemplate(x.org, x.id!); return { message: `Template "${x.templateName}" is deleted.` }; }
    if (x.action === 'rename') { await updateTemplate(x.org, x.id!, { name: x.name }, x.byName); return { message: `Template renamed to "${x.name}".` }; }
    if (x.action === 'make_default') { await updateTemplate(x.org, x.id!, { isDefault: true }, x.byName); return { message: `"${x.templateName}" is now the default.` }; }
    await updateTemplate(x.org, x.id!, { active: x.action === 'switch_on' }, x.byName);
    return { message: `"${x.templateName}" is switched ${x.action === 'switch_on' ? 'on' : 'off'}.` };
  },
  async undo(p) {
    const x = p.payload as TPayload;
    if (x.action === 'create') { await deleteTemplate(x.org, (p.undo as { id: string }).id); return `Template "${x.name}" is deleted again.`; }
    if (x.action === 'rename') { await updateTemplate(x.org, x.id!, { name: x.before }, x.byName); return `The template is called "${x.before}" again.`; }
    if (x.action === 'make_default') {
      if (!x.before) throw new Error('There was no earlier default to put back');
      await updateTemplate(x.org, x.before, { isDefault: true }, x.byName);
      return `"${x.beforeName}" is the default again.`;
    }
    if (x.action === 'switch_on' || x.action === 'switch_off') { await updateTemplate(x.org, x.id!, { active: x.action === 'switch_off' }, x.byName); return `"${x.templateName}" is switched ${x.action === 'switch_off' ? 'on' : 'off'} again.`; }
    throw new Error('A deleted template cannot be brought back');
  },
});
