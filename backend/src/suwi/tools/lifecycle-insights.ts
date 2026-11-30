// Two lifecycle reads (30 Nov, Suwi lifecycle pass): a leaver's handover items (what they uploaded, what
// is done), and how joiners feel from the Day 7 / month 3 / month 6 surveys. Handover reads the
// Offboarding drawer's service (offboardingDetail, HR only); files open from the Offboarding page.
// Surveys read the same service as GET /admin/lifecycle/surveys but Suwi only ever gives group answers,
// and only when at least 10 people answered: never one person's answers, never names.
import { surveyAnswers } from '../../services/lifecycle/board';
import { offboardingDetail } from '../../services/lifecycle/offboarding';
import { defineTools, listTable, str, viewLink } from '../tools';
import { lifecycleOff } from './lifecycle-common';
import { leavers, pickLeaver } from './lifecycle-offboarding';

const OFFBOARDING_LINK = { label: 'Open Offboarding', view: 'offboarding' };
const MIN_GROUP = 10;

defineTools({
  name: 'handover_files',
  area: 'people',
  label: (i) => `Handover of ${str(i.person) || 'a leaver'}`,
  description: 'A leaver\'s handover (employee lifecycle, Offboarding): each handover item their manager listed, whether they uploaded a file or link for it, and whether it is marked done, plus the handover note. For "Has Rohan uploaded his handover?". Files open from the Offboarding page. HR only.',
  input_schema: { type: 'object', properties: { person: { type: 'string' } }, required: ['person'] },
  api: { method: 'GET', path: '/admin/lifecycle/offboarding/x' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    const { people } = await leavers(ctx);
    const person = pickLeaver(people, i.person);
    const d = await offboardingDetail(ctx.userId, person.userId);
    const items = d.handover.items.map((h) => ({
      item: h.title, uploaded: h.upload ? `${h.upload.kind === 'link' ? 'link' : `file ${h.upload.name ?? ''}`.trim()} on ${h.upload.at.slice(0, 10)}` : null, done: h.done,
    }));
    return {
      data: { leaver: person.name, count: items.length, uploaded: items.filter((x) => x.uploaded).length, done: items.filter((x) => x.done).length, items, note: d.handover.note || null, ...(items.length ? {} : { message: 'No handover checklist yet: their manager shares it from the app (prepare_offboarding_task remind can nudge them).' }) },
      tables: items.length ? [{ title: `${person.name}: handover`, columns: ['Item', 'Uploaded', 'Done'], rows: items.map((x) => [x.item, x.uploaded ?? '—', x.done ? 'Yes' : 'No']), report: viewLink('Offboarding', 'offboarding') }] : undefined,
      links: [OFFBOARDING_LINK],
    };
  },
});

const KIND_LABEL: Record<string, string> = { day7: 'Day 7', m3: 'Month 3', m6: 'Month 6' };

defineTools({
  name: 'joiner_surveys',
  area: 'people',
  label: (i) => `Joiner surveys${i.kind ? ` (${KIND_LABEL[String(i.kind)] ?? i.kind})` : ''}`,
  description: 'How joiners feel, from the onboarding surveys (Day 7, month 3, month 6): per question, the average score and how answers spread, for the whole group. Only when at least 10 people answered that survey; never one person\'s answers or names. kind day7, m3 or m6 (default all three, each on its own).',
  input_schema: { type: 'object', properties: { kind: { type: 'string', enum: ['day7', 'm3', 'm6'] } } },
  api: { method: 'GET', path: '/admin/lifecycle/surveys' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    const kinds = str(i.kind) ? [str(i.kind)] : ['day7', 'm3', 'm6'];
    const out = [];
    for (const kind of kinds) {
      const { responses } = await surveyAnswers(ctx.org, kind);
      if (responses.length < MIN_GROUP) { out.push({ survey: KIND_LABEL[kind] ?? kind, answered: responses.length, note: `Fewer than ${MIN_GROUP} answers: not shown, so nobody can be picked out.` }); continue; }
      const questions = new Map<string, (string | number)[]>();
      for (const r of responses) for (const [q, a] of Object.entries(r.answers ?? {})) if (a !== null && a !== '') (questions.get(q) ?? questions.set(q, []).get(q)!).push(a);
      const perQuestion = [...questions.entries()].map(([q, as]) => {
        const nums = as.filter((a): a is number => typeof a === 'number');
        if (nums.length >= as.length / 2 && nums.length) {
          const spread: Record<string, number> = {};
          for (const n of nums) spread[String(n)] = (spread[String(n)] ?? 0) + 1;
          return { question: q, answers: nums.length, average: Math.round((nums.reduce((s, n) => s + n, 0) / nums.length) * 10) / 10, spread };
        }
        // Choices (few distinct values) are counted; free text is only counted, never quoted.
        const distinct = new Set(as.map(String));
        if (distinct.size <= 6) {
          const counts: Record<string, number> = {};
          for (const a of as) counts[String(a)] = (counts[String(a)] ?? 0) + 1;
          return { question: q, answers: as.length, counts: Object.fromEntries(Object.entries(counts).filter(([, c]) => c >= 3)), note: 'Choices picked by fewer than 3 people are left out.' };
        }
        return { question: q, answers: as.length, note: 'Written answers: not quoted here (open them on the Onboarding page).' };
      });
      const months = responses.map((r) => String(r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt).slice(0, 7)).sort();
      out.push({ survey: KIND_LABEL[kind] ?? kind, answered: responses.length, from: months[0], to: months[months.length - 1], perQuestion });
    }
    // Group averages only (the same ≥ 10 answers rule): never a person's answers.
    const scored = out.flatMap((s) => ('perQuestion' in s && s.perQuestion ? s.perQuestion : []).flatMap((q) => ('average' in q ? [{ survey: s.survey, question: q.question, answers: q.answers, average: q.average }] : [])));
    const table = listTable('Joiner surveys: average scores', scored, [['Survey', (q) => q.survey], ['Question', (q) => q.question], ['Answers', (q) => q.answers], ['Average', (q) => q.average]], viewLink('Onboarding', 'onboarding'));
    return { data: { surveys: out }, ...(table ? { tables: [table] } : {}), links: [{ label: 'Open Onboarding', view: 'onboarding' }] };
  },
});
