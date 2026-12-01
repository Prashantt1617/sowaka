// An onboarding template's design (Employee lifecycle › Templates › the editor), read only (30 Nov, Suwi
// lifecycle pass): what a joiner meets, by stage (before joining, Day 1, Week 1, probation): meetings,
// tasks, check-ins, videos and trainings, accesses, and the team's tasks. Same service as GET
// /admin/lifecycle/templates/:id/design (lifecycle/design.ts templateDesign). Changing the design (videos,
// media, the whole editor) stays in the editor; single steps change with prepare_lifecycle_template.
import { templateDesign } from '../../services/lifecycle/design';
import { listTemplates } from '../../services/lifecycle/templates';
import { defineTools, listTable, str } from '../tools';
import { lifecycleOff } from './lifecycle-common';
import { norm } from './people';
import { CHECKIN_SUGGESTIONS, stageOf } from '../content/checkinSuggestions';

const STAGE_LABEL: Record<string, string> = { pre: 'Before joining', d1: 'Day 1', w1: 'Week 1', m1: 'Month 1', mid: 'Mid probation', fin: 'End of probation' };
const stage = (s: string) => STAGE_LABEL[s] ?? s;

defineTools({
  name: 'template_design',
  area: 'people',
  label: (i) => `Onboarding design${str(i.template) ? ` of ${str(i.template)}` : ''}`,
  description: 'What an ONBOARDING template gives a joiner, by stage (before joining, Day 1, Week 1, probation): the meetings (with whom), joiner tasks, check-in questions, videos and trainings, devices and accesses, the team\'s tasks (HR, IT, manager) and probation length. For "What does a new joiner do on Day 1?", "Which videos do joiners watch?". template = its name (default: the default onboarding template). stage = the point asked about ("30 days", "first month", "day 1", "week 1", "mid probation", "end of probation"): pass it whenever the question names one, including "What should I check / ask / survey after 30 days?", which this answers with recommended check-in questions and which of them the template already asks. Read only: the design is changed in the template editor.',
  input_schema: { type: 'object', properties: { template: { type: 'string' }, stage: { type: 'string' } } },
  api: { method: 'GET', path: '/admin/lifecycle/templates/x/design' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    const all = (await listTemplates(ctx.org, 'onboarding')) as unknown as { id: string; name: string; isDefault?: boolean }[];
    const r = norm(i.template);
    const t = r ? all.find((x) => norm(x.name) === r) ?? all.find((x) => norm(x.name).includes(r)) : all.find((x) => x.isDefault) ?? all[0];
    if (!t) throw new Error(r ? `No onboarding template "${str(i.template)}". Templates: ${all.map((x) => x.name).join(', ')}` : 'No onboarding template yet');
    const d = await templateDesign(ctx.org, t.id);
    const byStage: Record<string, string[]> = {};
    const add = (s: string, line: string) => (byStage[stage(s)] ??= []).push(line);
    for (const m of d.meetings) add(m.stage, `Meeting: ${m.title} (with ${String(m.meetWith).replace(/_/g, ' ')})${m.everyMonth ? ', every month' : ''}`);
    for (const k of d.tasks) add(k.stage, `Task: ${k.title}`);
    for (const c of d.checkins) add(c.stage, `Check-in: ${c.title} (${c.questions.length} question${c.questions.length === 1 ? '' : 's'})`);
    for (const k of d.team.tasks) add(k.stage, `${String(k.role).toUpperCase()}: ${k.title}${k.everyMonth ? ', every month' : ''}`);
    const link = { label: 'Open Templates', view: 'lifecycle_templates' };
    const at = str(i.stage) ? stageOf(str(i.stage)) : null;
    if (at) {
      // One stage asked about: that stage only, its check-in questions in full, and what is worth asking then.
      const checkins = d.checkins.filter((c) => c.stage === at);
      const asked = checkins.flatMap((c) => c.questions.map((q) => q.text));
      const lower = asked.map((q) => q.toLowerCase());
      const recommended = (CHECKIN_SUGGESTIONS[at] ?? []).map((q) => ({ question: q.text, alreadyAsked: q.keys.some((k) => lower.some((t) => t.includes(k))) }));
      const table = recommended.length
        ? listTable(`Worth asking at ${stage(at)}`, recommended, [['Question', (x) => x.question], ['In your check-in?', (x) => (x.alreadyAsked ? 'Yes' : 'No')]], link)
        : null;
      return {
        ...(table ? { tables: [table] } : {}),
        data: {
          template: d.name, stage: stage(at),
          recommended,
          yourCheckin: checkins.map((c) => ({ title: c.title, questions: c.questions.map((q) => q.text) })),
          alsoAtThisStage: (byStage[stage(at)] ?? []).filter((l) => !l.startsWith('Check-in:')),
          answerScope: recommended.length
            ? `They want to know what to ask a joiner at ${stage(at)}. Lead with the recommended questions as a short numbered list (the table under the answer marks which ones the template already asks). Then one line: how many questions ${d.name}'s ${stage(at)} check-in has and which recommended ones it is missing${checkins.length ? '' : ' (it has no check-in at this stage)'}, and that they can be added in Templates. Nothing about other stages, no meetings or tasks unless asked.`
            : `Say what ${d.name} has at ${stage(at)}. Nothing about other stages.`,
        },
        links: [link],
      };
    }
    const table = listTable(`${d.name}: by stage`, Object.entries(byStage).flatMap(([s, lines]) => lines.map((line) => ({ s, line }))), [['Stage', (x) => x.s], ['What', (x) => x.line]], link);
    return {
      ...(table ? { tables: [table] } : {}),
      data: {
        template: d.name, default: d.isDefault, updated: d.updatedAt?.slice(0, 10) ?? null, byStage,
        videos: d.watch.map((w) => (w as { title?: string }).title ?? 'video'), trainings: d.trainings.map((w) => (w as { title?: string }).title ?? 'training'), trainingsCalled: d.labels.trainings,
        accesses: d.accesses.map((a) => `${a.title} (${a.role.toUpperCase()})`), appTour: d.tour, probationMonths: d.probation.months,
        beforeJoining: d.preboarding.rows,
      },
      links: [{ label: 'Open Templates', view: 'lifecycle_templates' }],
    };
  },
});
