// Payroll edits that move pay (30 Nov 2026), all movesPay + payroll: off unless SUWI_PAY_ACTIONS lists the
// company. Each runs the service the dashboard's own button calls:
//  - prepare_edit_paid_days_template: change a paid days template's rules, make one the Default, or delete
//    one (PUT, POST …/:code/default, DELETE /admin/payroll/paid-days-templates/:code; paidDaysTemplate.service).
import { paidDaysTemplates, salaryStructures } from '../../config/db';
import { DEDUCTION_TRIGGERS, LateByRule, SalaryDeductionRule, timeRulesOf } from '../../models/deduction.model';
import { createPaidDaysTemplate, deletePaidDaysTemplate, ensurePaidDaysTemplates, makeDefaultPaidDaysTemplate, updatePaidDaysTemplate } from '../../services/paidDaysTemplate.service';
import { parseDeductionRules } from '../../services/salaryTemplate.service';
import { defineExecutor, propose } from '../proposals';
import { defineTools, num, str, SuwiContext } from '../tools';
import { paidDaysWords, workedExample } from './paid-days';
import { monthLabel } from './payroll-common';
import { norm } from './people';

const PD_LINK = { label: 'Open paid days templates', view: 'paiddays' };
type Tpl = { code: string; name: string; description?: string; isDefault?: boolean; allDaysPaid: boolean; deductionRules: SalaryDeductionRule[]; monthlyPaidLeaveDays: number; overtimePay?: unknown; lateBy?: LateByRule | null; lateByRules?: LateByRule[]; earlyByRules?: LateByRule[] };

async function pdTemplate(ctx: SuwiContext, ref: unknown) {
  await ensurePaidDaysTemplates(ctx.org);
  const all = (await paidDaysTemplates().find({ org: ctx.org } as never, { projection: { _id: 0 } }).toArray()) as unknown as Tpl[];
  const r = norm(ref);
  const t = all.find((x) => x.code.toLowerCase() === str(ref).toLowerCase()) ?? all.find((x) => norm(x.name) === r) ?? all.find((x) => norm(x.name).includes(r));
  if (!t) throw new Error(`No paid days template "${str(ref)}". There are: ${all.map((x) => x.name).join(', ')}`);
  return { t, all };
}
/** How many people a template reaches: those on it by code, and for the Default those with none set. */
async function peopleOn(ctx: SuwiContext, t: Tpl) {
  const q = t.isDefault ? { org: ctx.org, $or: [{ paidDaysTemplateCode: t.code }, { paidDaysTemplateCode: { $exists: false } }, { paidDaysTemplateCode: null }] } : { org: ctx.org, paidDaysTemplateCode: t.code };
  return salaryStructures().countDocuments(q as never);
}

defineTools({
  name: 'prepare_edit_paid_days_template',
  area: 'payroll',
  payroll: true,
  acts: true,
  movesPay: true,
  label: (i) => `Prepared: ${str(i.action) || 'change'} paid days template ${str(i.template)}`,
  description: `Prepare ONE card to change a paid days template (action update: only the fields given: name, allDaysPaid, deductionRules [{trigger: ${DEDUCTION_TRIGGERS.join('/')}, every, deductDays}] replacing all rules, monthlyPaidLeaveDays), make it the Default (action default), or delete it (action delete: not the Default, nobody on it). template = name or code. The card shows old → new rules, a worked example and how many people it reaches from which run. Not for creating (prepare_create_paid_days_template) or assigning (prepare_assign_paid_days_template).`,
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['update', 'default', 'delete'] },
      template: { type: 'string' },
      name: { type: 'string' }, allDaysPaid: { type: 'boolean' },
      deductionRules: { type: 'array', items: { type: 'object', properties: { trigger: { type: 'string', enum: DEDUCTION_TRIGGERS }, every: { type: 'number' }, deductDays: { type: 'number' } }, required: ['trigger', 'every', 'deductDays'] } },
      monthlyPaidLeaveDays: { type: 'number' },
    },
    required: ['action', 'template'],
  },
  api: { method: 'PUT', path: '/admin/payroll/paid-days-templates/x' },
  async run(ctx, i) {
    const action = str(i.action);
    const { t, all } = await pdTemplate(ctx, i.template);
    const month = ctx.today.slice(0, 7);
    const people = await peopleOn(ctx, t);
    if (action === 'delete') {
      if (t.isDefault) return { data: { prepared: false, message: `${t.name} is the Default and cannot be deleted: make another template the Default first.` } };
      const on = await salaryStructures().countDocuments({ org: ctx.org, paidDaysTemplateCode: t.code } as never);
      if (on) return { data: { prepared: false, message: `${on} ${on === 1 ? 'person is' : 'people are'} on ${t.name}. Move them to another template first (prepare_assign_paid_days_template).` } };
      const title = `Delete the ${t.name} paid days template`;
      const proposalId = await propose(ctx, {
        kind: 'paid_days_delete', area: 'payroll', title, summary: 'Nobody is on it, so no pay changes.',
        lines: [{ text: `Deletes ${t.name} (${t.code}). Nobody is on it, so no payslip changes.` }, { text: 'Undo makes it again with the same rules (under a new code).', tone: 'info' }],
        effectiveFrom: ctx.today, undoable: true, payload: { code: t.code, name: t.name, before: t },
      });
      return { data: { prepared: true, title }, proposalId, links: [PD_LINK] };
    }
    if (action === 'default') {
      if (t.isDefault) return { data: { prepared: false, message: `${t.name} is already the Default.` } };
      const old = all.find((x) => x.isDefault);
      const noneSet = await salaryStructures().countDocuments({ org: ctx.org, $or: [{ paidDaysTemplateCode: { $exists: false } }, { paidDaysTemplateCode: null }] } as never);
      const title = `Make ${t.name} the Default paid days template`;
      const proposalId = await propose(ctx, {
        kind: 'paid_days_default', area: 'payroll', title,
        summary: `${old ? `${old.name} → ` : ''}${t.name} as the Default.`,
        lines: [
          { text: `${t.name} becomes the Default${old ? ` in place of ${old.name}` : ''}: everyone without a template of their own is paid on it.` },
          { text: `Money: ${noneSet} ${noneSet === 1 ? 'person' : 'people'} with no template of their own move${noneSet === 1 ? 's' : ''} to ${t.name}'s rules from the ${monthLabel(month)} run (a draft run picks it up when recalculated).`, tone: 'warn' },
          ...paidDaysWords(t).map((text) => ({ text: `${t.name}: ${text}`, tone: 'info' as const })),
          { text: 'Undo makes the earlier one the Default again.', tone: 'info' },
        ],
        effectiveFrom: ctx.today, undoable: Boolean(old), payload: { code: t.code, name: t.name, oldCode: old?.code ?? null },
      });
      return { data: { prepared: true, title, reaches: noneSet }, proposalId, links: [PD_LINK] };
    }
    if (action !== 'update') throw new Error('action is update, default or delete');
    const next: Tpl = { ...t };
    if (str(i.name)) next.name = str(i.name, 80);
    if (typeof i.allDaysPaid === 'boolean') next.allDaysPaid = i.allDaysPaid;
    if (i.deductionRules !== undefined) { try { next.deductionRules = parseDeductionRules(i.deductionRules); } catch (e) { throw new Error((e as Error).message); } }
    if (i.monthlyPaidLeaveDays !== undefined) next.monthlyPaidLeaveDays = Math.round(num(i.monthlyPaidLeaveDays, 0, 0, 31) * 2) / 2;
    const was = paidDaysWords(t).join(' ');
    const now = paidDaysWords(next).join(' ');
    if (was === now && next.name === t.name) return { data: { prepared: false, message: 'Nothing would change.' } };
    const exBefore = workedExample(t, month);
    const exAfter = workedExample(next, month);
    const title = `Change the ${t.name} paid days template`;
    const proposalId = await propose(ctx, {
      kind: 'paid_days_update', area: 'payroll', title,
      summary: `It reaches ${people} ${people === 1 ? 'person' : 'people'} from the ${monthLabel(month)} run.`,
      lines: [
        ...(next.name !== t.name ? [{ text: `Name: ${t.name} → ${next.name}.` }] : []),
        { text: `Now: ${was}` },
        { text: `After: ${now}` },
        { text: `Money: on a sample month, paid days ${exBefore.paidDays} → ${exAfter.paidDays} of ${exAfter.daysInMonth}. ${exAfter.text}`, tone: 'warn', why: 'Worked with the same calculation a payroll run uses.' },
        { text: `It reaches ${people} ${people === 1 ? 'person' : 'people'}${t.isDefault ? ' (it is the Default)' : ''} from the ${monthLabel(month)} run; runs already submitted do not change.`, tone: 'info' },
        { text: 'Undo puts the earlier rules back.', tone: 'info' },
      ],
      effectiveFrom: ctx.today, undoable: true,
      payload: { code: t.code, name: next.name, input: { name: next.name, description: t.description ?? '', allDaysPaid: next.allDaysPaid, deductionRules: next.deductionRules, monthlyPaidLeaveDays: next.monthlyPaidLeaveDays }, before: { name: t.name, description: t.description ?? '', allDaysPaid: t.allDaysPaid, deductionRules: t.deductionRules, monthlyPaidLeaveDays: t.monthlyPaidLeaveDays } },
    });
    return { data: { prepared: true, title, reaches: people, example: exAfter.text }, proposalId, links: [PD_LINK] };
  },
});

defineExecutor('paid_days_update', {
  movesPay: true,
  async run(p) { const x = p.payload as { code: string; name: string; input: Record<string, unknown> }; await updatePaidDaysTemplate(p.userId, x.code, x.input); return { message: `Saved ${x.name}.` }; },
  async undo(p) { const x = p.payload as { code: string; before: Record<string, unknown> }; await updatePaidDaysTemplate(p.userId, x.code, x.before); return 'The template has its earlier rules back.'; },
});
defineExecutor('paid_days_default', {
  movesPay: true,
  async run(p) { const x = p.payload as { code: string; name: string }; await makeDefaultPaidDaysTemplate(p.userId, x.code); return { message: `${x.name} is now the Default paid days template.` }; },
  async undo(p) { const x = p.payload as { oldCode: string | null }; if (!x.oldCode) throw new Error('There was no Default before'); await makeDefaultPaidDaysTemplate(p.userId, x.oldCode); return 'The earlier Default is back.'; },
});
defineExecutor('paid_days_delete', {
  movesPay: true,
  async run(p) { const x = p.payload as { code: string; name: string }; await deletePaidDaysTemplate(p.userId, x.code); return { message: `Deleted ${x.name}.` }; },
  async undo(p) {
    const x = p.payload as { before: Tpl };
    const made = await createPaidDaysTemplate(p.userId, { name: x.before.name, description: x.before.description ?? '', allDaysPaid: x.before.allDaysPaid, deductionRules: x.before.deductionRules, monthlyPaidLeaveDays: x.before.monthlyPaidLeaveDays, overtimePay: x.before.overtimePay ?? null, lateByRules: timeRulesOf(x.before).late, earlyByRules: timeRulesOf(x.before).early });
    return `${made.name} is back (code ${made.code}).`;
  },
});
