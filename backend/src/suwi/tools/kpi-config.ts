// KPI configuration not covered by kpi-templates.ts / kpi-parameters.ts: the
// review cycle (its opening day, on Organisation settings), renaming or
// retargeting a template, deleting an unused one, dropping a parameter's
// staged wording change, and one person's own KPI set for a cycle. Each goes
// through the same kpi.service / company-settings.service call the dashboard
// makes; the service's own rules (cycle in progress, templates in use) stand.
import { cycleInfoFor, cycleWindow, nextPeriod, periodFor } from '../../services/cycle';
import { getCompanySettings, updateCompanySettings } from '../../services/company-settings.service';
import { cycleName } from '../../services/feedback-notifications.service';
import {
  assignKpis, cancelKpiParameterEdit, createKpiTemplate, deleteKpiTemplate, listKpiAssignments, listKpiParameters, listKpiTemplates,
  removeKpiAssignment, updateKpiParameter, updateKpiTemplate,
} from '../../services/kpi.service';
import { users } from '../../config/db';
import { normaliseName } from '../content/kpiSuggestions';
import { defineTools, num, str, SuwiContext } from '../tools';
import { defineExecutor, propose } from '../proposals';
import { currentAssignments, cycles } from './kpi-templates';

const dmy = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const list = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map((x) => str(x, 80)).filter(Boolean))] : undefined);
const MAX_PARAMETERS = 10;

type Template = Awaited<ReturnType<typeof listKpiTemplates>>[number];
async function templateByName(ctx: SuwiContext, given: unknown): Promise<{ t: Template; all: Template[] }> {
  const all = await listKpiTemplates(ctx.userId);
  const n = normaliseName(given);
  const near = all.filter((x) => normaliseName(x.name).includes(n) || n.includes(normaliseName(x.name)));
  const t = all.find((x) => normaliseName(x.name) === n) ?? (near.length === 1 ? near[0] : undefined);
  if (!n || !t) throw new Error(`No KPI template called "${str(given, 80)}". The templates are: ${all.map((x) => x.name).join(', ') || 'none'}.`);
  return { t, all };
}
const templateFields = (t: Template) => ({ name: t.name, description: t.description ?? '', departments: t.departments, designations: t.designations });

/** What a cycle-opening day would make of today. */
function cycleOn(day: number, today: string) {
  const period = periodFor(new Date(`${today}T00:00:00Z`), day);
  const { start, end } = cycleWindow(period, day);
  const last = new Date(end.getTime() - 86_400_000);
  return { period, name: cycleName(period), start: ymd(start), lastDay: ymd(last), next: nextPeriod(period), nextStart: ymd(end) };
}

defineTools(
  {
    name: 'review_cycle',
    area: 'performance',
    label: () => 'The review cycle',
    description: 'The company\'s monthly review cycle: the day of the month it opens on (1–28), the cycle in progress (its key, first and last day) and the next one. Use for "when does our review cycle start", "which cycle are we in", before prepare_review_cycle.',
    input_schema: { type: 'object', properties: {} },
    api: { method: 'GET', path: '/admin/kpi/cycle' },
    async run(ctx) {
      // What GET /admin/kpi/cycle answers: the company's opening day, read the same way.
      const { startDay } = await cycleInfoFor(ctx.org);
      const c = cycleOn(startDay, ctx.today);
      return {
        data: {
          opensOnDay: startDay,
          inProgress: { cycle: c.period, name: c.name, from: c.start, to: c.lastDay },
          next: { cycle: c.next, name: cycleName(c.next), from: c.nextStart },
          note: 'A cycle is named after the month it opens in. Day 1 is plain calendar months. The day is set on Organisation › Settings.',
        },
        links: [{ label: 'Open review cycle settings', view: 'cycle' }],
      };
    },
  },
  {
    name: 'prepare_review_cycle',
    area: 'performance',
    acts: true,
    label: (i) => `Prepared: review cycle opens on day ${i.day ?? ''}`,
    description: 'Prepare changing the day of the month review cycles open on (day, 1–28; 29–31 are not allowed so every month has the day), through the same settings save as the dashboard\'s Review cycle page. The card shows the cycle today falls in before and after, and warns when the change moves today into a different cycle. Changes nothing until HR confirms; Undo puts the old day back.',
    input_schema: { type: 'object', properties: { day: { type: 'number', description: '1–28' } }, required: ['day'] },
    api: { method: 'PATCH', path: '/admin/company/settings' },
    async run(ctx, i) {
      const day = num(i.day, NaN);
      if (!Number.isInteger(day) || day < 1 || day > 28) throw new Error('The cycle can open on a day from 1 to 28 (so every month has it). For "the last day of the month", 28 is the closest; or use 1 for calendar months.');
      const s = await getCompanySettings(ctx.userId);
      if (s.reviewCycleStartDay === day) return { data: { prepared: false, message: `Cycles already open on day ${day}.` } };
      const was = cycleOn(s.reviewCycleStartDay, ctx.today), will = cycleOn(day, ctx.today);
      const moved = was.period !== will.period;
      const proposalId = await propose(ctx, {
        kind: 'performance.review_cycle_day', area: 'performance', title: `Review cycles open on day ${day}`,
        summary: `Review cycles open on day ${day} of each month instead of day ${s.reviewCycleStartDay}.`,
        lines: [
          { text: `Now: the ${was.name} cycle, ${dmy(was.start)} to ${dmy(was.lastDay)}.` },
          { text: `After: the ${will.name} cycle, ${dmy(will.start)} to ${dmy(will.lastDay)}; the next opens ${dmy(will.nextStart)}.` },
          ...(moved
            ? [{ text: `Today moves from the ${was.name} cycle into the ${will.name} cycle. Reviews, KPI assignments and reminders follow the new cycle from now; anything saved for ${was.name} stays under ${was.name}.`, tone: 'warn' as const, why: 'Every review and KPI assignment is keyed by the month its cycle opens in, so changing the opening day can change which cycle today belongs to.' }]
            : [{ text: `Today stays in the ${will.name} cycle; only its dates change.`, tone: 'info' as const }]),
          { text: `Undo puts it back to day ${s.reviewCycleStartDay}.`, tone: 'info' },
        ],
        undoable: true,
        payload: { day, before: s.reviewCycleStartDay },
      });
      return { data: { prepared: true, from: s.reviewCycleStartDay, to: day, cycleNow: was, cycleAfter: will, changesCurrentCycle: moved, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open review cycle settings', view: 'cycle' }] };
    },
  },
  {
    name: 'prepare_edit_kpi_template',
    area: 'performance',
    acts: true,
    label: (i) => `Prepared: edit KPI template ${i.template ?? ''}`,
    description: 'Prepare renaming a KPI template, rewording its description, or changing who it is meant for (departments, designations: the full new lists), through KPI templates\' own save. Its parameters and weights are not changed here: for a different set, build a new template with prepare_kpi_template. Assignments people already hold do not change (they keep the set they were given). Changes nothing until HR confirms; Undo puts the old name, description and targeting back.',
    input_schema: {
      type: 'object',
      properties: {
        template: { type: 'string', description: 'The template\'s current name' },
        name: { type: 'string', description: 'New name' }, description: { type: 'string' },
        departments: { type: 'array', items: { type: 'string' } }, designations: { type: 'array', items: { type: 'string' } },
      },
      required: ['template'],
    },
    api: { method: 'PUT', path: '/admin/kpi/templates/x' },
    async run(ctx, i) {
      const { t, all } = await templateByName(ctx, i.template);
      const before = templateFields(t);
      const after = { ...before };
      if (str(i.name, 80)) after.name = str(i.name, 80);
      if (typeof i.description === 'string') after.description = str(i.description, 160);
      const deps = list(i.departments), desig = list(i.designations);
      if (deps) after.departments = deps;
      if (desig) after.designations = desig;
      if (after.name !== before.name && all.some((x) => x.id !== t.id && normaliseName(x.name) === normaliseName(after.name))) throw new Error(`A template called "${after.name}" already exists`);
      const lines: { text: string; tone?: 'info' | 'warn' }[] = [];
      if (after.name !== before.name) lines.push({ text: `Name: ${before.name} → ${after.name}` });
      if (after.description !== before.description) lines.push({ text: `Description: ${after.description ? `"${after.description}"` : 'removed'}` });
      const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
      if (!same(after.departments, before.departments)) lines.push({ text: `Meant for departments: ${after.departments.join(', ') || 'any'} (was ${before.departments.join(', ') || 'any'})` });
      if (!same(after.designations, before.designations)) lines.push({ text: `Meant for designations: ${after.designations.join(', ') || 'any'} (was ${before.designations.join(', ') || 'any'})` });
      if (!lines.length) return { data: { prepared: false, message: `${t.name} is already like that.` } };
      lines.push({ text: `${t.employeeCount} on it this cycle and ${t.upcomingCount} next cycle keep the parameters they were given; targeting only changes whom Bulk assign offers it to.`, tone: 'info' });
      lines.push({ text: 'Undo puts the old name, description and targeting back.', tone: 'info' });
      const proposalId = await propose(ctx, {
        kind: 'performance.edit_kpi_template', area: 'performance', title: `Edit the KPI template "${t.name}"`,
        summary: lines.slice(0, -2).map((l) => l.text).join('. '), lines, undoable: true,
        payload: { templateId: t.id, before, after },
      });
      return { data: { prepared: true, template: t.name, changes: lines.slice(0, -2).map((l) => l.text), note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open KPI templates', view: 'kpitemplates' }] };
    },
  },
  {
    name: 'prepare_delete_kpi_template',
    area: 'performance',
    acts: true,
    label: (i) => `Prepared: delete KPI template ${i.template ?? ''}`,
    description: 'Prepare deleting a KPI template through KPI templates\' own Delete. Only a template no assignment was ever made from can go (the dashboard\'s rule, which keeps past cycles readable); otherwise say how many it was assigned to and that they must be moved to another template first. Changes nothing until HR confirms; Undo makes the template again with the same parameters, weights and targeting.',
    input_schema: { type: 'object', properties: { template: { type: 'string' } }, required: ['template'] },
    api: { method: 'DELETE', path: '/admin/kpi/templates/x' },
    async run(ctx, i) {
      const { t } = await templateByName(ctx, i.template);
      if (t.assignmentCount > 0) {
        return { data: { prepared: false, template: t.name, assignments: t.assignmentCount, onItThisCycle: t.employeeCount, message: `"${t.name}" has been assigned ${t.assignmentCount} time${t.assignmentCount === 1 ? '' : 's'}, so it cannot be deleted (past reviews point at it). Move those people to another template first, or simply stop assigning it.` } };
      }
      const params = await listKpiParameters(ctx.userId, true);
      const names = t.parameterIds.map((id) => params.find((p) => p.id === id)?.title ?? 'a removed parameter');
      const proposalId = await propose(ctx, {
        kind: 'performance.delete_kpi_template', area: 'performance', title: `Delete the KPI template "${t.name}"`,
        summary: `"${t.name}" (${names.join(', ')}) is deleted. Nobody was ever assigned it.`,
        lines: [
          { text: `Delete "${t.name}": ${names.map((n, k) => `${n} ${t.weights[t.parameterIds[k]] ?? ''}%`).join(', ')}.` },
          { text: 'Its parameters stay; only the template goes.', tone: 'info' },
          { text: 'Undo makes it again with the same parameters, weights and targeting.', tone: 'info' },
        ],
        undoable: true,
        payload: { templateId: t.id, before: { ...templateFields(t), parameterIds: t.parameterIds, weights: t.weights, locations: t.locations, managerUserIds: t.managerUserIds } },
      });
      return { data: { prepared: true, template: t.name, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open KPI templates', view: 'kpitemplates' }] };
    },
  },
  {
    name: 'prepare_cancel_kpi_change',
    area: 'performance',
    acts: true,
    label: (i) => `Prepared: keep ${i.parameter ?? 'the parameter'} as it is`,
    description: 'Prepare dropping a KPI parameter\'s staged wording change (a new guidance line waiting for the next cycle), through KPI parameters\' own "Cancel change". The live wording stays. Use for "don\'t change the Quality guidance after all", "cancel the pending KPI edit". Changes nothing until HR confirms; Undo stages the same change again.',
    input_schema: { type: 'object', properties: { parameter: { type: 'string', description: 'Parameter title' } }, required: ['parameter'] },
    api: { method: 'DELETE', path: '/admin/kpi/parameters/x/pending' },
    async run(ctx, i) {
      const params = await listKpiParameters(ctx.userId, true);
      const n = normaliseName(i.parameter);
      const staged = params.filter((p) => p.pendingEdit);
      const p = params.find((x) => normaliseName(x.title) === n) ?? (staged.filter((x) => normaliseName(x.title).includes(n)).length === 1 ? staged.find((x) => normaliseName(x.title).includes(n)) : undefined);
      if (!p) throw new Error(`No KPI parameter called "${str(i.parameter, 80)}".${staged.length ? ` Parameters with a staged change: ${staged.map((x) => x.title).join(', ')}.` : ' No parameter has a staged change.'}`);
      if (!p.pendingEdit) return { data: { prepared: false, message: `${p.title} has no staged change.${staged.length ? ` These do: ${staged.map((x) => x.title).join(', ')}.` : ''}` } };
      const proposalId = await propose(ctx, {
        kind: 'performance.cancel_kpi_change', area: 'performance', title: `Keep ${p.title}'s wording as it is`,
        summary: `The new guidance for ${p.title}, due from the ${cycleName(p.pendingEdit.effectiveFrom)} cycle, is dropped.`,
        lines: [
          { text: `Stays: "${p.description || '(no guidance)'}"` },
          { text: `Dropped: "${p.pendingEdit.description || '(no guidance)'}", which was due from the ${cycleName(p.pendingEdit.effectiveFrom)} cycle.` },
          { text: 'Undo stages the same change again for the next cycle.', tone: 'info' },
        ],
        undoable: true,
        payload: { parameterId: p.id, title: p.title, staged: p.pendingEdit.description },
      });
      return { data: { prepared: true, parameter: p.title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open KPI parameters', view: 'kpi' }] };
    },
  },
  {
    name: 'prepare_person_kpis',
    area: 'performance',
    acts: true,
    label: (i) => `Prepared: own KPIs for ${i.name ?? 'one person'}`,
    description: 'Prepare one person\'s own KPI set for a cycle, through the same save as the KPI assignment page: userId (from search_people), parameters (existing parameter titles with whole-number weights adding to 100), and cycle "next" (default) or "current" (the cycle in progress: allowed for one person, the card warns their manager may already be scoring). Or remove=true to take away their assignment for that cycle. Parameters must already exist (create new ones with prepare_kpi_parameters first). Changes nothing until HR confirms; Undo puts back what they had.',
    input_schema: {
      type: 'object',
      properties: {
        userId: { type: 'string' }, name: { type: 'string', description: 'Their name, for the card label' },
        parameters: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, weight: { type: 'number' } }, required: ['title', 'weight'] } },
        cycle: { type: 'string', enum: ['next', 'current'] },
        remove: { type: 'boolean' },
      },
      required: ['userId'],
    },
    api: { method: 'POST', path: '/admin/kpi/assignments' },
    async run(ctx, i) {
      const uid = str(i.userId, 80);
      const person = await users().findOne({ org: ctx.org, userId: uid } as never, { projection: { _id: 0, userId: 1, name: 1 } });
      if (!person) throw new Error('That person is not in this company');
      const c = await cycles(ctx);
      const current = i.cycle === 'current';
      const period = current ? c.live : c.next;
      const periodName = current ? c.liveName : c.nextName;
      const params = await listKpiParameters(ctx.userId, true);
      const nameOf = (id: string) => params.find((p) => p.id === id)?.title ?? 'a removed parameter';
      const before = (await currentAssignments(ctx, period, [uid]))[uid];
      const beforeText = before ? before.parameterIds.map((id) => `${nameOf(id)} ${before.weights[id] ?? ''}%`).join(', ') : 'nothing assigned';
      if (i.remove === true) {
        if (!before) return { data: { prepared: false, message: `${person.name} has nothing assigned for the ${periodName} cycle.` } };
        const proposalId = await propose(ctx, {
          kind: 'performance.person_kpis', area: 'performance', title: `Remove ${person.name}'s KPIs for ${periodName}`,
          summary: `${person.name} has no KPI set for the ${periodName} cycle, so their manager cannot score them until one is assigned.`,
          lines: [
            { text: `Removed: ${beforeText}.` },
            ...(current ? [{ text: 'This is the cycle in progress: any scores their manager has drafted against it no longer have a form.', tone: 'warn' as const }] : []),
            { text: 'Undo assigns the same set again.', tone: 'info' },
          ],
          undoable: true,
          payload: { userId: uid, name: person.name, period, remove: true, before },
        });
        return { data: { prepared: true, removing: beforeText, cycle: period, note: 'Nothing changes until HR confirms.' }, proposalId };
      }
      const wanted = (Array.isArray(i.parameters) ? (i.parameters as Record<string, unknown>[]) : []).map((p) => ({ title: str(p.title, 80), weight: num(p.weight, NaN) }));
      if (!wanted.length || wanted.length > MAX_PARAMETERS) throw new Error(`Give between 1 and ${MAX_PARAMETERS} parameters with weights`);
      if (wanted.some((p) => !Number.isInteger(p.weight) || p.weight < 1 || p.weight > 100)) throw new Error('Each weight must be a whole number from 1 to 100');
      const total = wanted.reduce((s, p) => s + p.weight, 0);
      if (total !== 100) throw new Error(`Weights must add up to 100; these add up to ${total}.`);
      const resolved = wanted.map((w) => ({ ...w, p: params.find((p) => normaliseName(p.title) === normaliseName(w.title)) }));
      const missing = resolved.filter((r) => !r.p).map((r) => r.title);
      if (missing.length) throw new Error(`No KPI parameter called ${missing.join(', ')}. Create ${missing.length === 1 ? 'it' : 'them'} first (prepare_kpi_parameters), or use an existing one: ${params.filter((p) => !p.archived).map((p) => p.title).join(', ')}.`);
      const archived = resolved.filter((r) => r.p!.archived).map((r) => r.p!.title);
      if (archived.length) throw new Error(`${archived.join(', ')} ${archived.length === 1 ? 'is' : 'are'} archived; restore under KPI parameters first.`);
      if (new Set(resolved.map((r) => r.p!.id)).size !== resolved.length) throw new Error('Each parameter can be listed once');
      const parameterIds = resolved.map((r) => r.p!.id);
      const weights = Object.fromEntries(resolved.map((r) => [r.p!.id, r.weight]));
      const afterText = resolved.map((r) => `${r.p!.title} ${r.weight}%`).join(', ');
      const proposalId = await propose(ctx, {
        kind: 'performance.person_kpis', area: 'performance', title: `${person.name}'s own KPIs for ${periodName}`,
        summary: `${person.name} is reviewed on ${afterText} in the ${periodName} cycle.`,
        lines: [
          { text: `Now: ${beforeText}.` },
          { text: `After: ${afterText}.`, why: 'A person\'s own set is copied onto their assignment for that cycle only; the template it may have come from does not change.' },
          ...(current ? [{ text: `This is the cycle in progress (${c.liveName}): if their manager has started scoring, the form changes under them.`, tone: 'warn' as const }] : [{ text: `From the ${c.nextName} cycle (opens ${dmy(c.nextStart)}); the cycle in progress is unchanged.`, tone: 'info' as const }]),
          { text: before ? 'Undo puts back what they had.' : 'Undo removes this assignment.', tone: 'info' },
        ],
        effectiveFrom: current ? ctx.today : c.nextStart,
        undoable: true,
        payload: { userId: uid, name: person.name, period, parameterIds, weights, before },
      });
      return { data: { prepared: true, person: person.name, cycle: period, now: beforeText, after: afterText, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open KPI assignments', view: 'kpi' }] };
    },
  },
);

// ———————————————————————————————————————————— executors

defineExecutor('performance.review_cycle_day', {
  async run(p) {
    await updateCompanySettings(p.userId, { reviewCycleStartDay: p.payload.day });
    return { message: `Review cycles now open on day ${p.payload.day}.` };
  },
  async undo(p) {
    await updateCompanySettings(p.userId, { reviewCycleStartDay: p.payload.before });
    return `Review cycles open on day ${p.payload.before} again.`;
  },
});

defineExecutor('performance.edit_kpi_template', {
  async run(p) {
    const t = await updateKpiTemplate(p.userId, p.payload.templateId as string, p.payload.after as Record<string, unknown>);
    return { message: `Saved the KPI template "${t.name}".` };
  },
  async undo(p) {
    const t = await updateKpiTemplate(p.userId, p.payload.templateId as string, p.payload.before as Record<string, unknown>);
    return `"${t.name}" is back as it was.`;
  },
});

defineExecutor('performance.delete_kpi_template', {
  async run(p) {
    await deleteKpiTemplate(p.userId, p.payload.templateId as string);
    return { message: `Deleted the KPI template "${(p.payload.before as { name: string }).name}".` };
  },
  async undo(p) {
    const t = await createKpiTemplate(p.userId, p.payload.before as Record<string, unknown>);
    return `Made "${t.name}" again.`;
  },
});

defineExecutor('performance.cancel_kpi_change', {
  async run(p) {
    await cancelKpiParameterEdit(p.userId, p.payload.parameterId as string);
    return { message: `${p.payload.title} keeps its current wording.` };
  },
  async undo(p) {
    await updateKpiParameter(p.userId, p.payload.parameterId as string, { description: p.payload.staged });
    return `${p.payload.title}'s new wording is staged for the next cycle again.`;
  },
});

type Held = { parameterIds: string[]; weights: Record<string, number>; templateId: string | null } | null;
defineExecutor('performance.person_kpis', {
  async run(p) {
    const { userId, name, period } = p.payload as { userId: string; name: string; period: string };
    if (p.payload.remove) {
      await removeKpiAssignment(p.userId, userId, period);
      return { message: `Removed ${name}'s KPIs for ${cycleName(period)}.` };
    }
    await assignKpis(p.userId, { userId, period, parameterIds: p.payload.parameterIds, weights: p.payload.weights });
    return { message: `${name} has their own KPIs for ${cycleName(period)}.` };
  },
  async undo(p) {
    const { userId, name, period } = p.payload as { userId: string; name: string; period: string };
    const before = p.payload.before as Held;
    if (before) {
      await assignKpis(p.userId, { userId, period, parameterIds: before.parameterIds, weights: before.weights, ...(before.templateId ? { templateId: before.templateId } : {}) });
      return `${name}'s KPIs for ${cycleName(period)} are back as they were.`;
    }
    const still = (await listKpiAssignments(p.userId, period)).some((a) => a.userId === userId);
    if (still) await removeKpiAssignment(p.userId, userId, period);
    return `${name} has no KPIs assigned for ${cycleName(period)} again.`;
  },
});
