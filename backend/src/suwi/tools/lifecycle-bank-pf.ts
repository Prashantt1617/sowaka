// A joiner's bank / PF change request (Playbook: bank-pf-request), through the Onboarding page's own service:
// POST /admin/lifecycle/journeys/:id/bank-pf-request (lifecycle/board.ts decideBankPfRequest).
// Approving writes the new bank account / UAN / PF nominees to payroll (where their pay goes), so it moves pay
// (SUWI_PAY_ACTIONS); either decision pushes the joiner a notification, so it also sends a notice
// (SUWI_NOTIFY_ACTIONS). Both gates must be on. Account numbers and UANs are shown by their last four only.
import { loadJourney } from '../../services/lifecycle/engine';
import { decideBankPfRequest, FULL_VIEW } from '../../services/lifecycle/board';
import { defineTools, str } from '../tools';
import { defineExecutor, propose } from '../proposals';
import { hrActorOf, lifecycleOff, openJoiners, pickJoiner } from './lifecycle-common';

defineTools({
  name: 'prepare_bank_pf_request',
  area: 'people',
  acts: true,
  payroll: true,
  movesPay: true,
  sendsNotice: true,
  label: (i) => `Prepared: ${i.decision ?? 'decide'} bank/PF change of ${str(i.joiner) || 'a joiner'}`,
  description: "Prepare approving or declining a joiner's bank and PF change request (Onboarding › joiner › Payroll details): decision approve (writes the new bank account, UAN and PF nominees to payroll) or decline (note says why). The joiner gets a push either way; the card shows it word for word. Changes nothing until HR confirms; no Undo.",
  input_schema: { type: 'object', properties: { joiner: { type: 'string' }, decision: { type: 'string', enum: ['approve', 'decline'] }, note: { type: 'string' } }, required: ['joiner', 'decision'] },
  api: { method: 'POST', path: '/admin/lifecycle/journeys/x/bank-pf-request' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    const decision = str(i.decision);
    if (decision !== 'approve' && decision !== 'decline') throw new Error('decision is approve or decline');
    const row = pickJoiner(await openJoiners(ctx), i.joiner);
    const j = await loadJourney(row.id);
    const r = j.bankPfRequest;
    if (!r || r.status !== 'pending') return { data: { prepared: false, message: `${row.name} has no bank or PF change waiting.` } };
    if (!j.userId) return { data: { prepared: false, message: `${row.name} has not joined yet.` } };
    const note = str(i.note, 500);
    const c = r.changes;
    const what = [c.bankName && `bank ${c.bankName}`, c.ifsc && `IFSC ${c.ifsc}`, c.accountLast4 && `account ending ${c.accountLast4}`, c.accountHolder && `holder ${c.accountHolder}`, c.uanLast4 && `UAN ending ${c.uanLast4}`, r.nominees?.length && `${r.nominees.length} PF nominee${r.nominees.length === 1 ? '' : 's'}`].filter(Boolean).join(', ');
    // The push the service sends, word for word (board.ts decideBankPfRequest).
    const pushTitle = decision === 'approve' ? 'Bank and PF details updated' : 'Bank and PF change declined';
    const pushBody = decision === 'approve' ? 'HR approved the change you asked for.' : `HR did not make the change${note ? `: ${note}` : ''}.`;
    const title = `${decision === 'approve' ? 'Approve' : 'Decline'} ${row.name}'s bank/PF change`;
    const lines = [
      { text: decision === 'approve' ? `Write to payroll: ${what || 'the requested details'}. Pay goes to the new account from the next payment.` : `Decline the change (${what || 'requested details'}); payroll stays as it is.` },
      { text: `Push title: "${pushTitle}"` },
      { text: `Push text: "${pushBody}"` },
      { text: `To: ${row.name} (1 person). When: right away, as soon as you confirm.`, tone: 'info' as const },
      { text: 'No Undo: the decision and the push stay.', tone: 'warn' as const },
    ];
    const proposalId = await propose(ctx, { kind: 'lifecycle_bank_pf', area: 'people', title, summary: lines[0].text, lines, effectiveFrom: ctx.today, undoable: false, payload: { hr: hrActorOf(ctx), journeyId: row.id, name: row.name, decision, note, requestedAt: new Date(r.requestedAt).toISOString() } });
    return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open Onboarding', view: 'onboarding' }] };
  },
});

defineExecutor('lifecycle_bank_pf', {
  movesPay: true,
  sendsNotice: true,
  async run(p) {
    const { hr, journeyId, name, decision, note, requestedAt } = p.payload as { hr: { userId: string; name: string; org: string; seesPay: boolean }; journeyId: string; name: string; decision: string; note: string; requestedAt: string };
    const j = await loadJourney(journeyId);
    if (!j.bankPfRequest || j.bankPfRequest.status !== 'pending' || new Date(j.bankPfRequest.requestedAt).toISOString() !== requestedAt) throw new Error(`${name}'s request changed since this was prepared. Ask Suwi again.`);
    // Only someone who sees pay could prepare it (payroll: true, and the service checks it on the route): refuse if that changed.
    if (!hr.seesPay) throw new Error('Only someone with payroll access can decide a bank or PF change');
    await decideBankPfRequest(p.org, journeyId, { decision, ...(note ? { note } : {}) }, { userId: hr.userId, name: hr.name }, FULL_VIEW);
    return { message: `${decision === 'approve' ? 'Approved' : 'Declined'} ${name}'s bank/PF change; ${name} was told.` };
  },
});
