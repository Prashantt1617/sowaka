// Deleting a KPI template (Playbook: edit-delete-kpi-template, the delete half): KPI Templates' own delete
// (deleteKpiTemplate, DELETE /admin/kpi/templates/:templateId). The service refuses a template any assignment
// was made from, in any cycle (history points at it), so the card checks that first. Undo makes it again with
// the same parameters, weights and targeting. Changing weights is not offered: the template save
// (updateKpiTemplate) does not take weights, so Suwi would promise what the page cannot do.
import { kpiAssignments } from '../../config/db';
import { createKpiTemplate, deleteKpiTemplate, listKpiTemplates } from '../../services/kpi.service';
import { normaliseName } from '../content/kpiSuggestions';
import { defineTools, str } from '../tools';
import { defineExecutor, propose } from '../proposals';

defineTools({
  name: 'prepare_delete_kpi_template',
  area: 'performance',
  acts: true,
  label: (i) => `Prepared: delete KPI template "${i.template ?? ''}"`,
  description: "Prepare deleting ONE KPI template (KPI Templates › Delete). Give its name (kpi_setup lists them). A template anyone was ever assigned from cannot be deleted (past and current reviews point at it); the answer then says how many. Parameters are not deleted. Changes nothing until HR confirms; Undo makes the template again as it was.",
  input_schema: { type: 'object', properties: { template: { type: 'string' } }, required: ['template'] },
  api: { method: 'DELETE', path: '/admin/kpi/templates/x' },
  async run(ctx, i) {
    const given = str(i.template, 80);
    if (!given) throw new Error('Say which KPI template');
    const all = await listKpiTemplates(ctx.userId);
    const n = normaliseName(given);
    const t = all.find((x) => normaliseName(x.name) === n) ?? (all.filter((x) => normaliseName(x.name).includes(n)).length === 1 ? all.find((x) => normaliseName(x.name).includes(n)) : undefined);
    if (!t) throw new Error(`No KPI template called "${given}". The templates are: ${all.map((x) => x.name).join(', ') || 'none'}`);
    const used = await kpiAssignments().countDocuments({ org: ctx.org, templateId: t.id });
    if (used) return { data: { prepared: false, refused: true, message: `"${t.name}" has ${used} assignment${used === 1 ? '' : 's'} made from it (this cycle or earlier), so it cannot be deleted: reviews point at it. Assign those people another template from the next cycle instead.` }, links: [{ label: 'Open KPI templates', view: 'kpitemplates' }] };
    const title = `Delete KPI template "${t.name}"`;
    const proposalId = await propose(ctx, {
      kind: 'delete_kpi_template', area: 'performance', title,
      summary: `"${t.name}" (${t.parameterIds.length} parameter${t.parameterIds.length === 1 ? '' : 's'}) is removed from KPI Templates. Nobody was assigned from it.`,
      lines: [
        { text: `Delete "${t.name}" with its ${t.parameterIds.length} parameter${t.parameterIds.length === 1 ? '' : 's'} and weights.` },
        { text: 'The parameters themselves stay (they may be on other templates).', tone: 'info' },
        { text: 'Undo makes the template again as it was.', tone: 'info' },
      ],
      undoable: true,
      payload: { templateId: t.id, name: t.name, before: { name: t.name, description: t.description, parameterIds: t.parameterIds, weights: t.weights, locations: t.locations, designations: t.designations, departments: t.departments, managerUserIds: t.managerUserIds } },
    });
    return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open KPI templates', view: 'kpitemplates' }] };
  },
});

defineExecutor('delete_kpi_template', {
  async run(p) {
    const { templateId, name } = p.payload as { templateId: string; name: string };
    await deleteKpiTemplate(p.userId, templateId);
    return { message: `Deleted the KPI template "${name}".` };
  },
  async undo(p) {
    const { name, before } = p.payload as { name: string; before: Record<string, unknown> };
    await createKpiTemplate(p.userId, before);
    return `Made the KPI template "${name}" again.`;
  },
});
