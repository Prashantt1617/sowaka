// Add user › Confirm new user as a Suwi card (30 Nov 2026): someone who accepted an offer outside the app
// starts onboarding at once, finalised, with their portal account made. Same service as POST
// /admin/lifecycle/offers/confirm (lifecycle/offers.ts confirmOffer). It records the offer's CTC as a term
// only (no salary structure: that is prepare_pending_setup), so it does not move pay. Suwi never emails the
// portal sign-in (emailPortal stays off): HR sends it from the Onboarding page.
import { listTemplates } from '../../services/lifecycle/templates';
import { confirmOffer } from '../../services/lifecycle/offers';
import type { OfferFields } from '../../models/lifecycle.model';
import { defineExecutor, propose } from '../proposals';
import { defineTools, str } from '../tools';
import { dayText, hrActorOf, inr, lifecycleOff, openJoiners } from './lifecycle-common';
import { FIELD_LABEL, fieldsFrom, PRE_JOIN, show } from './lifecycle-offers';
import { norm } from './people';

const ONBOARDING_LINK = { label: 'Open Onboarding', view: 'onboarding' };

defineTools({
  name: 'prepare_confirm_joiner',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: start onboarding for ${str(i.candidate) || 'a confirmed hire'}`,
  description: 'Prepare ONE card that starts onboarding for a CONFIRMED hire whose offer was given outside the app (Add user › Confirm new user; needs access to pay): the joiner goes straight to finalised with their joining portal account. candidate = full name, personalEmail, designation, ctc in RUPEES a year, joiningDate YYYY-MM-DD after today, manager (required), optional department, location, probationMonths, noticeDays, employeeType, template (onboarding template name; default the default one). No email is sent. Not for making an offer to send (prepare_offer).',
  input_schema: {
    type: 'object',
    properties: {
      candidate: { type: 'string', description: 'Full name' },
      personalEmail: { type: 'string' }, phone: { type: 'string' },
      designation: { type: 'string' }, department: { type: 'string' }, location: { type: 'string' },
      ctc: { type: 'number', description: 'Yearly CTC in rupees' },
      joiningDate: { type: 'string', description: 'YYYY-MM-DD' },
      manager: { type: 'string', description: 'Reporting manager: name, employee ID or userId' },
      probationMonths: { type: 'number' }, noticeDays: { type: 'number' },
      employeeType: { type: 'string', enum: ['full_time', 'intern', 'contract'] },
      template: { type: 'string', description: 'Onboarding template name' },
      allowNonWorkingDay: { type: 'boolean', description: 'Only when HR confirms the joining day really is a holiday or week-off' },
    },
    required: ['candidate'],
  },
  api: { method: 'POST', path: '/admin/lifecycle/offers/confirm' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    const hr = hrActorOf(ctx);
    if (!hr.seesPay) return { data: { prepared: false, message: 'Confirming a new user needs access to pay (an admin, Payroll runs or Salary details). Ask someone with it.' } };
    const name = str(i.candidate, 120);
    const personalEmail = str(i.personalEmail, 200).toLowerCase();
    if (!name) throw new Error('Give the new joiner\'s full name');
    if (!/^\S+@\S+\.\S+$/.test(personalEmail)) throw new Error(`Ask for ${name.split(' ')[0]}'s personal email: their joining portal signs in with it`);
    const f = await fieldsFrom(ctx, i);
    delete f.validTill;
    const missing = [!f.designation && 'role (designation)', !f.ctc && 'yearly CTC', !f.tj && 'joining date', !f.managerUserId && 'reporting manager'].filter(Boolean);
    if (missing.length) throw new Error(`To confirm the joiner, ask for: ${missing.join(', ')}`);
    const open = (await openJoiners(ctx)).find((j) => (j.candidate?.personalEmail ?? '').toLowerCase() === personalEmail && PRE_JOIN.has(String(j.status)));
    if (open) return { data: { prepared: false, message: `${open.name} is already on the Onboarding board (${open.status}).` }, links: [ONBOARDING_LINK] };
    const all = (await listTemplates(ctx.org, 'onboarding')) as unknown as { id: string; name: string; isDefault?: boolean }[];
    const r = norm(i.template);
    const t = r ? all.find((x) => norm(x.name) === r) ?? all.find((x) => norm(x.name).includes(r)) : all.find((x) => x.isDefault) ?? all[0];
    if (r && !t) throw new Error(`No onboarding template "${str(i.template)}". Templates: ${all.map((x) => x.name).join(', ')}`);
    const terms: string[] = [];
    for (const k of ['designation', 'department', 'location', 'ctc', 'tj', 'managerUserId', 'employeeType', 'probationMonths', 'noticeDays'] as (keyof OfferFields)[]) {
      if (f[k] !== undefined) terms.push(`${FIELD_LABEL[k]}: ${await show(ctx, k, f[k])}`);
    }
    const title = `Start onboarding for ${name}`;
    const proposalId = await propose(ctx, {
      kind: 'lifecycle_confirm_joiner', area: 'people', title,
      summary: `${name} (${personalEmail}) joins as ${f.designation}, ${inr(f.ctc!)} a year, on ${dayText(f.tj)}${t ? `, on the ${t.name} template` : ''}.`,
      lines: [
        { text: `Adds ${name} to Onboarding as confirmed (offer given and accepted outside the app, confirmed by ${ctx.user.name}), with: ${terms.join('; ')}.` },
        { text: `Their joining portal account is made for ${personalEmail}; documents, pre-boarding and the Day 1 steps follow ${t ? `the ${t.name}` : 'the default onboarding'} template.`, tone: 'info' },
        { text: 'No email goes out: send the portal sign-in from Onboarding when you are ready.', tone: 'info' },
        { text: 'The CTC is recorded on the offer only; the salary is set with the salary template (ask me to set it before joining).', tone: 'info' },
        { text: 'No Undo from Suwi: mark them not joining on the Onboarding page if this was a mistake.', tone: 'warn' },
      ],
      effectiveFrom: ctx.today, undoable: false,
      payload: { hr, candidate: { name, personalEmail, ...(str(i.phone) ? { phone: str(i.phone, 20) } : {}) }, fields: f, templateId: t?.id },
    });
    return { data: { prepared: true, title, template: t?.name ?? null, note: 'Nothing happens until HR confirms.' }, proposalId, links: [ONBOARDING_LINK] };
  },
});

defineExecutor('lifecycle_confirm_joiner', {
  async run(p) {
    const { hr, candidate, fields, templateId } = p.payload as { hr: ReturnType<typeof hrActorOf>; candidate: { name: string; personalEmail: string; phone?: string }; fields: Record<string, unknown>; templateId?: string };
    await confirmOffer(hr, { candidate, fields, templateId, emailPortal: false });
    return { message: `${candidate.name} is on Onboarding as a confirmed joiner, with a joining portal account. Send the portal sign-in from the Onboarding page when ready.` };
  },
});
