// Letter templates (Employee lifecycle › Documents › Templates), 30 Nov, Suwi lifecycle pass: which
// templates the company has per letter kind and which is the default, one template's text, and small
// changes: copy one under a new name, rename, make it the default, or replace a phrase in its text.
// Same services as that page (lifecycle/letters.ts listLetterTemplates, createLetterTemplate,
// updateLetterTemplate), as the HR person. Merge fields ({{…}}) are shown as they are, never filled in.
import { createLetterTemplate, listLetterTemplates, updateLetterTemplate } from '../../services/lifecycle/letters';
import { defineExecutor, propose } from '../proposals';
import { defineTools, str, SuwiContext } from '../tools';
import { lifecycleOff } from './lifecycle-common';
import { norm } from './people';

const LINK = { label: 'Open Letter templates', view: 'lifecycle_letter_templates' };
const KINDS = ['offer', 'appointment', 'nda', 'confirmation', 'extension', 'relieving'] as const;
const KIND_LABEL: Record<string, string> = { offer: 'Offer letter', appointment: 'Appointment letter', nda: 'NDA', confirmation: 'Confirmation letter', extension: 'Probation extension', relieving: 'Relieving letter' };
const plain = (html: string) => html.replace(/<(br|\/p|\/div|\/li|\/h\d)[^>]*>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim();
const fieldsOf = (html: string) => [...new Set([...html.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1]))];

type Tpl = Awaited<ReturnType<typeof listLetterTemplates>>[number];
async function pickTemplate(ctx: SuwiContext, ref: unknown, kind?: string): Promise<Tpl> {
  const all = await listLetterTemplates(ctx.org, kind);
  const r = norm(ref);
  if (!r) {
    const def = all.find((t) => t.isDefault);
    if (kind && def) return def;
    throw new Error('Say which template (its name), or the letter kind for its default');
  }
  const exact = all.filter((t) => norm(t.name) === r);
  const hits = exact.length ? exact : all.filter((t) => norm(t.name).includes(r));
  if (hits.length === 1) return hits[0];
  if (!hits.length) throw new Error(`No letter template "${str(ref)}". Templates: ${all.map((t) => `${t.name} (${KIND_LABEL[t.kind]})`).join(', ')}`);
  throw new Error(`More than one template matches: ${hits.map((t) => `${t.name} (${KIND_LABEL[t.kind]})`).join(', ')}. Ask which one.`);
}

defineTools({
  name: 'letter_templates',
  area: 'people',
  label: (i) => (str(i.template) ? `Letter template ${str(i.template)}` : 'Letter templates'),
  description: 'The company\'s letter templates (Employee lifecycle › Documents › Templates): per kind (offer, appointment, NDA, confirmation, probation extension, relieving) each template\'s name, whether it is the default, and the merge fields it uses. With template (its name, or "default" with a kind): that template\'s text as plain words with its {{merge fields}}. For "What does our NDA say about notice?", "Which offer letter template is the default?". To change one use prepare_letter_template.',
  input_schema: { type: 'object', properties: { kind: { type: 'string', enum: [...KINDS] }, template: { type: 'string' } } },
  api: { method: 'GET', path: '/admin/lifecycle/letter-templates' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    if (str(i.template)) {
      const t = await pickTemplate(ctx, /^default$/i.test(str(i.template)) ? '' : i.template, str(i.kind) || undefined);
      const text = plain(t.body);
      return { data: { name: t.name, kind: KIND_LABEL[t.kind], default: t.isDefault, mergeFields: fieldsOf(t.body), text: text.slice(0, 6000), ...(text.length > 6000 ? { cut: true } : {}), updated: t.updatedAt.toISOString().slice(0, 10) }, links: [LINK] };
    }
    const all = await listLetterTemplates(ctx.org, str(i.kind) || undefined);
    const rows = all.map((t) => ({ name: t.name, kind: KIND_LABEL[t.kind] ?? t.kind, default: t.isDefault, mergeFields: fieldsOf(t.body).length, updated: t.updatedAt.toISOString().slice(0, 10) }));
    return {
      data: { count: rows.length, templates: rows },
      tables: rows.length ? [{ title: 'Letter templates', columns: ['Template', 'Kind', 'Default', 'Updated'], rows: rows.map((r) => [r.name, r.kind, r.default ? 'Yes' : '—', r.updated]), report: LINK }] : undefined,
      links: [LINK],
    };
  },
});

const ACTIONS = ['copy', 'rename', 'make_default', 'replace_text'] as const;
type Action = (typeof ACTIONS)[number];

defineTools({
  name: 'prepare_letter_template',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: ${String(i.action ?? 'change').replace('_', ' ')} letter template ${str(i.template)}`,
  description: 'Prepare ONE change to a letter template: action copy (a new template from this one, name = the new name), rename (name), make_default (letters of its kind start from it), replace_text (find → replace in its text, e.g. "60 days" → "30 days"; every occurrence; find must be in the text as written; merge fields like {{name}} are kept). template = its name (or kind alone for the default). Bigger edits are done in the template editor on Documents. Changes nothing until HR confirms; Undo reverses it.',
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: [...ACTIONS] },
      template: { type: 'string' }, kind: { type: 'string', enum: [...KINDS] },
      name: { type: 'string' }, find: { type: 'string' }, replace: { type: 'string' },
    },
    required: ['action'],
  },
  api: { method: 'PUT', path: '/admin/lifecycle/letter-templates/x' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    const action = str(i.action) as Action;
    if (!ACTIONS.includes(action)) throw new Error(`action is one of ${ACTIONS.join(', ')}`);
    const t = await pickTemplate(ctx, i.template, str(i.kind) || undefined);
    const all = await listLetterTemplates(ctx.org, t.kind);
    let title: string; let lines: { text: string; tone?: 'info' | 'warn' }[]; const payload: Record<string, unknown> = { org: ctx.org, action, id: t.id, templateName: t.name };
    if (action === 'copy' || action === 'rename') {
      const name = str(i.name, 120);
      if (!name) throw new Error('Give the name');
      if (all.some((x) => norm(x.name) === norm(name))) throw new Error(`There is already a ${KIND_LABEL[t.kind]} template called "${name}"`);
      title = action === 'copy' ? `Copy letter template "${t.name}" as "${name}"` : `Rename letter template "${t.name}" to "${name}"`;
      lines = [{ text: action === 'copy' ? `A new ${KIND_LABEL[t.kind]} template "${name}" with the same text; "${t.name}" stays as it is and stays ${t.isDefault ? 'the default' : 'as it is'}.` : 'Only the name changes; letters already made keep their text.' }, { text: action === 'copy' ? 'Undo is not offered for a copy: delete it on Documents if needed.' : 'Undo puts the old name back.', tone: 'info' }];
      payload.name = name; payload.kind = t.kind; payload.body = action === 'copy' ? t.body : undefined; payload.before = t.name;
    } else if (action === 'make_default') {
      if (t.isDefault) return { data: { prepared: false, message: `"${t.name}" is already the default ${KIND_LABEL[t.kind]} template.` } };
      const old = all.find((x) => x.isDefault);
      title = `Make "${t.name}" the default ${KIND_LABEL[t.kind]} template`;
      lines = [{ text: `New ${KIND_LABEL[t.kind].toLowerCase()}s start from "${t.name}"${old ? ` instead of "${old.name}"` : ''}. Letters already made keep their text.` }, { text: 'Undo makes the old one the default again.', tone: 'info' }];
      payload.before = old?.id ?? null; payload.beforeName = old?.name ?? null;
    } else {
      const find = str(i.find, 500);
      if (!find) throw new Error('Say what text to find');
      const replace = typeof i.replace === 'string' ? i.replace.slice(0, 2000) : '';
      if (/[<>{}]/.test(find + replace)) throw new Error('Plain words only: merge fields and formatting are changed in the template editor');
      const count = t.body.split(find).length - 1;
      if (!count) {
        const hint = plain(t.body).toLowerCase().includes(find.toLowerCase()) ? ' (it is there in different capitals or split by formatting: use the exact words, or the template editor)' : '';
        return { data: { prepared: false, message: `"${find}" is not in "${t.name}"${hint}.` }, links: [LINK] };
      }
      title = `In "${t.name}": "${find}" → "${replace}"`;
      lines = [{ text: `Replaces "${find}" with "${replace}" (${count} place${count === 1 ? '' : 's'}). Letters already made or sent keep their text.` }, { text: 'Undo puts the old text back.', tone: 'info' }];
      payload.body = t.body.split(find).join(replace); payload.beforeBody = t.body;
    }
    const proposalId = await propose(ctx, {
      kind: 'lifecycle_letter_template', area: 'people', title, summary: `${KIND_LABEL[t.kind]} template "${t.name}"${t.isDefault ? ' (the default)' : ''}.`,
      lines, effectiveFrom: ctx.today, undoable: action !== 'copy', payload,
    });
    return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [LINK] };
  },
});

type LtPayload = { org: string; action: Action; id: string; templateName: string; name?: string; kind?: string; body?: string; before?: string | null; beforeName?: string | null; beforeBody?: string };
defineExecutor('lifecycle_letter_template', {
  async run(p) {
    const x = p.payload as LtPayload;
    if (x.action === 'copy') { const t = await createLetterTemplate(x.org, { kind: x.kind, name: x.name, body: x.body }); return { message: `Letter template "${t.name}" is made.` }; }
    if (x.action === 'rename') { await updateLetterTemplate(x.org, x.id, { name: x.name }); return { message: `Renamed to "${x.name}".` }; }
    if (x.action === 'make_default') { await updateLetterTemplate(x.org, x.id, { isDefault: true }); return { message: `"${x.templateName}" is now the default.` }; }
    await updateLetterTemplate(x.org, x.id, { body: x.body });
    return { message: `"${x.templateName}" is updated.` };
  },
  async undo(p) {
    const x = p.payload as LtPayload;
    if (x.action === 'rename') { await updateLetterTemplate(x.org, x.id, { name: x.before }); return `The template is called "${x.before}" again.`; }
    if (x.action === 'make_default') {
      if (!x.before) throw new Error('There was no earlier default to put back');
      await updateLetterTemplate(x.org, x.before, { isDefault: true });
      return `"${x.beforeName}" is the default again.`;
    }
    if (x.action === 'replace_text') { await updateLetterTemplate(x.org, x.id, { body: x.beforeBody }); return `"${x.templateName}" has its old text back.`; }
    throw new Error('A copy is removed on the Documents page');
  },
});
