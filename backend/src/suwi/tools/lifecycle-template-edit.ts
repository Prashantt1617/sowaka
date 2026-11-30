// Small edits to an onboarding template's design (30 Nov 2026), as one Suwi card: rename, remove, move to
// another stage or position, or add a step (meeting, device/access, team task), probation 3 or 6 months, the
// trainings section's name. The editor's own save: GET the design, change one thing, PUT it back through
// PUT /admin/lifecycle/templates/:id/design (lifecycle/design.ts saveTemplateDesign); every row keeps its id,
// so running journeys keep their ticks. Videos, media, task types with forms or documents stay in the editor.
import { saveTemplateDesign, templateDesign, type TemplateDesign } from '../../services/lifecycle/design';
import { listTemplates } from '../../services/lifecycle/templates';
import { MEET_WITH, TEAM_ROLES } from '../../services/lifecycle/designClean';
import { DESIGN_STAGES } from '../../models/lifecycle.model';
import { defineExecutor, propose } from '../proposals';
import { defineTools, num, str } from '../tools';
import { lifecycleOff } from './lifecycle-common';
import { norm } from './people';

const STAGE_LABEL: Record<string, string> = { pre: 'Before joining', d1: 'Day 1', w1: 'Week 1', m1: 'Month 1', mid: 'Mid probation', fin: 'End of probation' };
const SECTIONS = { meeting: 'meetings', task: 'tasks', checkin: 'checkins', access: 'accesses', team: 'team', video: 'watch', training: 'trainings' } as const;
type Section = keyof typeof SECTIONS;
type Row = { id: string; title: string; stage?: string } & Record<string, unknown>;
const LINK = { label: 'Open Lifecycle templates', view: 'lifecycletemplates' };

function rowsOf(d: TemplateDesign, s: Section): Row[] {
  if (s === 'team') return d.team.tasks as unknown as Row[];
  return d[SECTIONS[s] as 'meetings'] as unknown as Row[];
}
function setRows(d: TemplateDesign, s: Section, rows: Row[]) {
  if (s === 'team') d.team.tasks = rows as never;
  else (d as unknown as Record<string, unknown>)[SECTIONS[s]] = rows;
}
const stageIn = (v: unknown, allowPre = false) => {
  const s = str(v).toLowerCase();
  const hit = DESIGN_STAGES.find((x) => x === s) ?? DESIGN_STAGES.find((x) => norm(STAGE_LABEL[x]) === norm(s));
  if (!hit || (!allowPre && hit === 'pre')) throw new Error(`stage is one of ${DESIGN_STAGES.filter((x) => allowPre || x !== 'pre').map((x) => `${x} (${STAGE_LABEL[x]})`).join(', ')}`);
  return hit;
};

defineTools({
  name: 'prepare_template_design',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: ${str(i.change) || 'edit'} on ${str(i.template) || 'the onboarding template'}`,
  description: 'Prepare ONE card for ONE small edit to an onboarding template\'s design. change: rename (item → newTitle), remove (item), move (item → stage and/or position, 1 = first in its section), add (section meeting with meetWith hr/manager/buddy/it/head_of_department; access with role it/hr; team with role manager/buddy/hr/it/senior/head_of_department; title, stage d1/w1/m1/mid/fin), probation (months 3 or 6), trainings_label (newTitle). section: meeting, task, checkin, access, team, video, training (helps find item). template = name (default the default onboarding template). Running joiners follow the change. Videos, files and forms stay in the editor.',
  input_schema: {
    type: 'object',
    properties: {
      template: { type: 'string' },
      change: { type: 'string', enum: ['rename', 'remove', 'move', 'add', 'probation', 'trainings_label'] },
      section: { type: 'string', enum: Object.keys(SECTIONS) },
      item: { type: 'string', description: 'The step\'s current title' },
      newTitle: { type: 'string' }, title: { type: 'string' },
      stage: { type: 'string', description: 'd1, w1, m1, mid, fin' },
      position: { type: 'number' },
      meetWith: { type: 'string' }, role: { type: 'string' },
      months: { type: 'number' },
    },
    required: ['change'],
  },
  api: { method: 'PUT', path: '/admin/lifecycle/templates/x/design' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    const all = (await listTemplates(ctx.org, 'onboarding')) as unknown as { id: string; name: string; isDefault?: boolean }[];
    const r = norm(i.template);
    const t = r ? all.find((x) => norm(x.name) === r) ?? all.find((x) => norm(x.name).includes(r)) : all.find((x) => x.isDefault) ?? all[0];
    if (!t) throw new Error(r ? `No onboarding template "${str(i.template)}". Templates: ${all.map((x) => x.name).join(', ')}` : 'No onboarding template yet');
    const before = await templateDesign(ctx.org, t.id);
    const d = JSON.parse(JSON.stringify(before)) as TemplateDesign;
    const change = str(i.change);
    let what = '';
    const find = (): { s: Section; idx: number; row: Row } => {
      const want = norm(i.item);
      if (!want) throw new Error('Say which step (item = its title)');
      const secs = (str(i.section) && str(i.section) in SECTIONS ? [str(i.section) as Section] : (Object.keys(SECTIONS) as Section[]));
      const hits: { s: Section; idx: number; row: Row }[] = [];
      for (const s of secs) rowsOf(d, s).forEach((row, idx) => { if (norm(row.title) === want) hits.push({ s, idx, row }); });
      if (!hits.length) for (const s of secs) rowsOf(d, s).forEach((row, idx) => { if (norm(row.title).includes(want)) hits.push({ s, idx, row }); });
      if (!hits.length) throw new Error(`No step "${str(i.item)}" on ${d.name}`);
      if (hits.length > 1) throw new Error(`More than one step matches "${str(i.item)}": ${hits.slice(0, 6).map((h) => `${h.row.title} (${h.s})`).join(', ')}. Say the section or the full title.`);
      return hits[0];
    };
    if (change === 'rename') {
      const h = find();
      const nt = str(i.newTitle, 120);
      if (!nt) throw new Error('Give the new title (newTitle)');
      what = `Rename "${h.row.title}" to "${nt}"`;
      h.row.title = nt;
    } else if (change === 'remove') {
      const h = find();
      const rows = rowsOf(d, h.s);
      rows.splice(h.idx, 1);
      setRows(d, h.s, rows);
      what = `Remove the ${h.s} "${h.row.title}"${h.row.stage ? ` (${STAGE_LABEL[String(h.row.stage)] ?? h.row.stage})` : ''}`;
    } else if (change === 'move') {
      const h = find();
      const rows = rowsOf(d, h.s);
      const parts: string[] = [];
      if (str(i.stage)) { const st = stageIn(i.stage, h.s === 'video'); parts.push(`to ${STAGE_LABEL[st]}`); h.row.stage = st; }
      if (i.position !== undefined) {
        const pos = num(i.position, 1, 1, rows.length) - 1;
        rows.splice(h.idx, 1);
        rows.splice(pos, 0, h.row);
        setRows(d, h.s, rows);
        parts.push(`to place ${pos + 1} of ${rows.length}`);
      }
      if (!parts.length) throw new Error('Say the new stage or position');
      what = `Move the ${h.s} "${h.row.title}" ${parts.join(' and ')}`;
    } else if (change === 'add') {
      const s = str(i.section) as Section;
      const ttl = str(i.title || i.newTitle, 120);
      if (!ttl) throw new Error('Give the new step\'s title');
      const stage = s === 'access' ? undefined : stageIn(i.stage);
      if (s === 'meeting') {
        const mw = str(i.meetWith).toLowerCase().replace(/\s+/g, '_');
        if (!MEET_WITH.includes(mw as never)) throw new Error(`meetWith is one of ${MEET_WITH.join(', ')}`);
        d.meetings.push({ id: '', title: ttl, meetWith: mw as never, stage: stage!, agenda: [] });
        what = `Add a meeting "${ttl}" with ${mw.replace(/_/g, ' ')} in ${STAGE_LABEL[stage!]}`;
      } else if (s === 'access') {
        const role = str(i.role).toLowerCase() === 'hr' ? 'hr' : 'it';
        d.accesses.push({ id: '', title: ttl, role });
        what = `Add the device or access "${ttl}" (set up by ${role.toUpperCase()})`;
      } else if (s === 'team') {
        const role = str(i.role).toLowerCase().replace(/\s+/g, '_');
        if (!TEAM_ROLES.includes(role as never)) throw new Error(`role is one of ${TEAM_ROLES.join(', ')}`);
        d.team.tasks.push({ id: '', key: '', title: ttl, role: role as never, stage: stage! });
        what = `Add the team task "${ttl}" for ${role.replace(/_/g, ' ')} in ${STAGE_LABEL[stage!]}`;
      } else throw new Error('Suwi adds meetings, devices/accesses and team tasks; joiner tasks, check-ins, videos and trainings are added in the template editor');
    } else if (change === 'probation') {
      const m = num(i.months, 0);
      if (m !== 3 && m !== 6) throw new Error('Probation is 3 or 6 months');
      if (d.probation.months === m) return { data: { prepared: false, message: `${d.name} already has ${m} months of probation.` } };
      what = `Probation ${d.probation.months} → ${m} months`;
      d.probation.months = m;
    } else if (change === 'trainings_label') {
      const nt = str(i.newTitle || i.title, 40);
      if (!nt) throw new Error('Give the section\'s new name (up to 40 characters)');
      what = `Rename the trainings section "${d.labels.trainings}" to "${nt}"`;
      d.labels.trainings = nt;
    } else throw new Error('change is rename, remove, move, add, probation or trainings_label');

    // New rows carry no id (the service gives one).
    const strip = (rows: Row[]) => rows.map((x) => (x.id ? x : (({ id: _i, key: _k, ...rest }) => rest)(x as Row & { key?: string })));
    for (const s of Object.keys(SECTIONS) as Section[]) setRows(d, s, strip(rowsOf(d, s)) as Row[]);
    const title = `${d.name}: ${what}`;
    const proposalId = await propose(ctx, {
      kind: 'lifecycle_template_design', area: 'people', title,
      summary: `${what} on the onboarding template ${d.name}.`,
      lines: [
        { text: `${what}, on ${d.name}${d.isDefault ? ' (the default onboarding template)' : ''}.` },
        { text: 'Everyone on this template follows it from now: joiners see the change at their next stage; ticks already made stay.', tone: 'info' },
        { text: 'Undo saves the design as it was before.', tone: 'info' },
      ],
      effectiveFrom: ctx.today, undoable: true,
      payload: { templateId: t.id, name: d.name, design: d, before, by: ctx.user.name },
    });
    return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [LINK] };
  },
});

defineExecutor('lifecycle_template_design', {
  async run(p) {
    const { templateId, name, design, by } = p.payload as { templateId: string; name: string; design: Record<string, unknown>; by?: string };
    await saveTemplateDesign(p.org, templateId, design, by);
    return { message: `${name} is saved; joiners on it follow the change.` };
  },
  async undo(p) {
    const { templateId, name, before, by } = p.payload as { templateId: string; name: string; before: Record<string, unknown>; by?: string };
    await saveTemplateDesign(p.org, templateId, before, by);
    return `${name}'s design is back as it was.`;
  },
});
