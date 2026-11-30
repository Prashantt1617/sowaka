// Week 1's setup chosen before a joiner has an account (30 Nov 2026), as Suwi cards: the KPI and shift
// templates (prepare_pending_setup), and the salary template + CTC (prepare_pending_salary, which moves pay:
// behind SUWI_PAY_ACTIONS). Same service as PUT /admin/lifecycle/journeys/:id/pending-setup
// (lifecycle/pendingSetup.ts savePendingSetup): kept on the journey and applied when the account is made.
import { journeys, kpiTemplates, salaryTemplates, shiftTemplates, users } from '../../config/db';
import type { Journey, PendingSetup } from '../../models/lifecycle.model';
import { savePendingSetup } from '../../services/lifecycle/pendingSetup';
import { defineExecutor, propose } from '../proposals';
import { defineTools, num, str, SuwiContext } from '../tools';
import { dayText, inr, isDay, lifecycleOff, openJoiners, pickJoiner } from './lifecycle-common';
import { norm } from './people';

const ONBOARDING_LINK = { label: 'Open Onboarding', view: 'onboarding' };
type Kind = 'kpi' | 'shift' | 'salary';
type Body = Partial<Record<Kind, Record<string, unknown> | null>>;

async function joinerOf(ctx: SuwiContext, ref: unknown): Promise<Journey> {
  const row = pickJoiner(await openJoiners(ctx), ref, 'joiner');
  const j = await journeys().findOne({ id: row.id, org: ctx.org }, { projection: { _id: 0 } });
  if (!j) throw new Error('Joiner not found');
  if (j.userId || j.appAccess?.userId) throw new Error(`${row.name} has an account now: assign the template to them directly (prepare_assign_shift_template / the template pages)`);
  return { ...(j as Journey), candidate: { ...(j.candidate ?? {}), name: row.name } as Journey['candidate'] };
}
const pick = <T extends { name: string }>(all: T[], ref: unknown, what: string): T => {
  const r = norm(ref);
  const t = all.find((x) => norm(x.name) === r) ?? all.find((x) => norm(x.name).includes(r));
  if (!t) throw new Error(`No ${what} "${str(ref)}". There are: ${all.slice(0, 15).map((x) => x.name).join(', ')}`);
  return t;
};
/** What to put back on Undo: the earlier choice, or null to clear it. */
function before(p: PendingSetup | undefined, k: Kind): Record<string, unknown> | null {
  const c = p?.[k];
  if (!c) return null;
  if (k === 'kpi') return { templateId: (c as { templateId: string }).templateId };
  if (k === 'shift') return { templateId: (c as { shiftTemplateId: string }).shiftTemplateId };
  const s = c as { templateCode: string; annualCtcPaise: number; effectiveFrom: string };
  return { templateCode: s.templateCode, annualCtcPaise: s.annualCtcPaise, effectiveFrom: s.effectiveFrom };
}
const nameOfJ = (j: Journey) => j.candidate?.name ?? 'the joiner';

defineTools({
  name: 'prepare_pending_setup',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: Week 1 setup for ${str(i.joiner) || 'a joiner'}`,
  description: 'Prepare ONE card that chooses a joiner\'s KPI template and/or shift template BEFORE they have an account (onboarding Week 1 setup): applied when their account is made. joiner = name; kpiTemplate, shiftTemplate = names; "none" clears a choice. Not for the salary (prepare_pending_salary), or for people who already have an account (assign directly).',
  input_schema: {
    type: 'object',
    properties: { joiner: { type: 'string' }, kpiTemplate: { type: 'string' }, shiftTemplate: { type: 'string' } },
    required: ['joiner'],
  },
  api: { method: 'PUT', path: '/admin/lifecycle/journeys/x/pending-setup' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    if (!str(i.kpiTemplate) && !str(i.shiftTemplate)) throw new Error('Say the KPI template, the shift template, or both');
    const j = await joinerOf(ctx, i.joiner);
    const body: Body = {};
    const rows: { name: string; current: string; next: string }[] = [];
    const none = (v: unknown) => /^(none|no|clear|remove)$/i.test(str(v));
    if (str(i.kpiTemplate)) {
      const all = (await kpiTemplates().find({ org: ctx.org } as never, { projection: { _id: 1, name: 1 } }).toArray()).map((t) => ({ id: String(t._id), name: String(t.name) }));
      const t = none(i.kpiTemplate) ? null : pick(all, i.kpiTemplate, 'KPI template');
      body.kpi = t ? { templateId: t.id } : null;
      rows.push({ name: 'KPI template', current: j.pendingSetup?.kpi?.name ?? '—', next: t?.name ?? 'None' });
    }
    if (str(i.shiftTemplate)) {
      const all = (await shiftTemplates().find({ org: ctx.org, deletedAt: { $exists: false } } as never, { projection: { _id: 1, name: 1 } }).toArray()).map((t) => ({ id: String(t._id), name: String(t.name) }));
      const t = none(i.shiftTemplate) ? null : pick(all, i.shiftTemplate, 'shift template');
      body.shift = t ? { templateId: t.id } : null;
      rows.push({ name: 'Shift template', current: j.pendingSetup?.shift?.name ?? '—', next: t?.name ?? 'None' });
    }
    const name = nameOfJ(j);
    const title = `Week 1 setup for ${name}`;
    const proposalId = await propose(ctx, {
      kind: 'lifecycle_pending_setup', area: 'people', title,
      summary: rows.map((r) => `${r.name}: ${r.current} → ${r.next}`).join('; '),
      lines: [
        { text: `Keeps on ${name}'s onboarding: ${rows.map((r) => `${r.name} ${r.next}`).join(', ')}. Applied when their account is made (Generate app access or Mark joined)${j.tj ? `; joining ${dayText(j.tj)}` : ''}.` },
        { text: 'A KPI template starts in the review cycle in progress; a shift starts the day after it is applied.', tone: 'info' },
        { text: 'Undo puts the earlier choice back.', tone: 'info' },
      ],
      effectiveFrom: ctx.today, undoable: true,
      preview: { field: 'Week 1 setup', rows, skipped: [] },
      payload: { journeyId: j.id, name, body, before: Object.fromEntries((Object.keys(body) as Kind[]).map((k) => [k, before(j.pendingSetup, k)])) },
    });
    return { data: { prepared: true, title, changes: rows, note: 'Nothing changes until HR confirms.' }, proposalId, links: [ONBOARDING_LINK] };
  },
}, {
  name: 'prepare_pending_salary',
  area: 'payroll',
  payroll: true,
  acts: true,
  movesPay: true,
  label: (i) => `Prepared: salary before joining for ${str(i.joiner) || 'a joiner'}`,
  description: 'Prepare ONE card that sets a joiner\'s salary template and yearly CTC BEFORE they have an account (onboarding Week 1 setup): their salary structure is made from it when the account is made. joiner = name; template = salary template name or code; ctc in RUPEES a year; from = YYYY-MM-DD (default the joining date). Not for people who already have an account (prepare_person_salary).',
  input_schema: {
    type: 'object',
    properties: { joiner: { type: 'string' }, template: { type: 'string' }, ctc: { type: 'number', description: 'Yearly CTC in rupees' }, from: { type: 'string', description: 'YYYY-MM-DD' } },
    required: ['joiner', 'template', 'ctc'],
  },
  api: { method: 'POST', path: '/admin/payroll/salary-templates/CODE/people' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    const j = await joinerOf(ctx, i.joiner);
    const ctc = num(i.ctc, NaN);
    if (!Number.isFinite(ctc) || ctc < 10_000) throw new Error('ctc is the yearly CTC in rupees (₹7.2L = 720000)');
    const all = (await salaryTemplates().find({ org: ctx.org }, { projection: { _id: 0, code: 1, name: 1, active: 1 } }).toArray()).map((t) => ({ code: t.code, name: t.name, active: t.active }));
    const t = all.find((x) => x.code.toLowerCase() === str(i.template).toLowerCase()) ?? pick(all, i.template, 'salary template');
    if (!t.active) throw new Error(`${t.name} is inactive: make it active first`);
    const from = isDay(i.from) ? str(i.from) : j.tj && isDay(j.tj) ? j.tj : '';
    if (!from) throw new Error('Say the day the salary applies from (from, YYYY-MM-DD): the joiner has no joining date');
    const name = nameOfJ(j);
    const was = j.pendingSetup?.salary;
    const monthly = Math.round(ctc / 12);
    const title = `Salary for ${name} before joining`;
    const proposalId = await propose(ctx, {
      kind: 'lifecycle_pending_salary', area: 'payroll', title,
      summary: `${t.name} at ${inr(ctc)} a year (about ${inr(monthly)} a month gross CTC) from ${dayText(from)}.`,
      lines: [
        { text: `When ${name}'s account is made, their salary structure is made on ${t.name} at ${inr(ctc)} a year from ${dayText(from)}.` },
        { text: `Money: about ${inr(monthly)} a month of CTC; the first run that pays it is ${from.slice(0, 7)}'s (pro-rated from ${dayText(from)}). Components follow the template.`, tone: 'warn' },
        ...(was ? [{ text: `Replaces the earlier choice: ${was.name} at ${inr(was.annualCtcPaise / 100)} a year from ${dayText(was.effectiveFrom)}.`, tone: 'info' as const }] : []),
        { text: 'Undo puts the earlier choice back.', tone: 'info' },
      ],
      effectiveFrom: from, undoable: true,
      preview: { field: 'Salary', rows: [{ name, current: was ? `${was.name}, ${inr(was.annualCtcPaise / 100)}` : '—', next: `${t.name}, ${inr(ctc)}` }], skipped: [] },
      payload: { journeyId: j.id, name, body: { salary: { templateCode: t.code, annualCtcPaise: Math.round(ctc * 100), effectiveFrom: from } }, before: { salary: before(j.pendingSetup, 'salary') } },
    });
    return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [ONBOARDING_LINK] };
  },
});

type SetupPayload = { journeyId: string; name: string; body: Body; before: Body };
async function apply(p: { org: string; userId: string; payload: unknown }, which: 'body' | 'before') {
  const x = p.payload as SetupPayload;
  const j = await journeys().findOne({ id: x.journeyId, org: p.org }, { projection: { _id: 0 } });
  if (!j) throw new Error('Joiner not found');
  const u = await users().findOne({ userId: p.userId }, { projection: { _id: 0, userId: 1, name: 1, dashboardAdmin: 1, dashboardTabs: 1 } });
  if (!u) throw new Error('Your account was not found');
  await savePendingSetup({ userId: u.userId, name: u.name ?? '', dashboardAdmin: (u as { dashboardAdmin?: boolean }).dashboardAdmin, dashboardTabs: u.dashboardTabs }, j as Journey, x[which]);
  return x.name;
}
for (const kind of ['lifecycle_pending_setup', 'lifecycle_pending_salary']) {
  defineExecutor(kind, {
    ...(kind === 'lifecycle_pending_salary' ? { movesPay: true } : {}),
    async run(p) { const name = await apply(p, 'body'); return { message: `Saved on ${name}'s onboarding: applied when their account is made.` }; },
    async undo(p) { const name = await apply(p, 'before'); return `${name}'s Week 1 setup is back as it was.`; },
  });
}
