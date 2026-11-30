// Deleting a claim type (Playbook: claim-type-delete): Setup › Reimbursement Types' own delete
// (deleteReimbursementType, DELETE /admin/reimbursement-types/:typeId). The service refuses a type anyone has
// claimed against (switching it off keeps the history), so the card checks that first and offers the switch-off
// instead. Undo adds the type back with the same name, limit, window and bills component.
import { reimbursementClaims, users } from '../../config/db';
import { createReimbursementType, deleteReimbursementType, listReimbursementTypes } from '../../services/reimbursement-type.service';
import { defineTools, rupees, str } from '../tools';
import { defineExecutor, propose } from '../proposals';
import { norm } from './people';

type ClaimType = Awaited<ReturnType<typeof listReimbursementTypes>>[number];
const limitText = (t: Pick<ClaimType, 'maxLimit'>) => (t.maxLimit > 0 ? `${rupees(Math.round(t.maxLimit * 100))} a claim` : 'no limit');

defineTools({
  name: 'prepare_delete_claim_type',
  area: 'claims',
  payroll: true,
  acts: true,
  label: (i) => `Prepared: delete the ${i.type ?? ''} claim type`,
  description: "Prepare deleting ONE reimbursement claim type (Setup › Reimbursement Types › Delete). Give its name (claim_types lists them). A type anyone has already claimed against cannot be deleted: the answer then says so and offers switching it off (prepare_claim_type with on false), which keeps past claims. Changes nothing until HR confirms; Undo adds the type back as it was.",
  input_schema: { type: 'object', properties: { type: { type: 'string', description: 'The claim type name' } }, required: ['type'] },
  api: { method: 'DELETE', path: '/admin/reimbursement-types/x' },
  async run(ctx, i) {
    const given = str(i.type, 60);
    if (!given) throw new Error('Say which claim type');
    const types = await listReimbursementTypes(ctx.userId);
    const n = norm(given);
    const t = types.find((x) => norm(x.name) === n) ?? (types.filter((x) => norm(x.name).includes(n)).length === 1 ? types.find((x) => norm(x.name).includes(n)) : undefined);
    if (!t) throw new Error(`No claim type called "${given}". The types are: ${types.map((x) => x.name).join(', ') || 'none'}`);
    // The service's own rule, checked up front: any claim of this type, in any status.
    const people = (await users().find({ org: ctx.org }, { projection: { _id: 0, userId: 1 } }).toArray()).map((u) => u.userId);
    const claims = await reimbursementClaims().countDocuments({ userId: { $in: people }, category: t.name.toLowerCase() });
    if (claims > 0) {
      return { data: { prepared: false, refused: true, claims, message: `${claims} claim${claims === 1 ? '' : 's'} already use "${t.name}", so it cannot be deleted. Switching it off takes it out of the app's list and keeps those claims (prepare_claim_type with on false).` }, links: [{ label: 'Open reimbursement types', view: 'reimbursementtypes' }] };
    }
    const title = `Delete the ${t.name} claim type`;
    const proposalId = await propose(ctx, {
      kind: 'delete_claim_type', area: 'claims', title,
      summary: `${t.name} (${limitText(t)}, back-dated up to ${t.backdateDays} days) is removed from Setup › Reimbursement Types and the app's claim list. Nobody has claimed against it.`,
      lines: [
        { text: `Delete ${t.name}: ${limitText(t)}, back-dated up to ${t.backdateDays} days${t.active ? '' : ', already switched off'}${t.payHeadCode ? `, bills for ${t.payHeadCode}` : ''}.` },
        { text: 'No claim uses this type, so no past claim changes.', tone: 'info' },
        { text: 'Undo adds the type back as it was.', tone: 'info' },
      ],
      undoable: true,
      payload: { typeId: t.id, before: { name: t.name, description: t.description, maxLimit: t.maxLimit, backdateDays: t.backdateDays, active: t.active, payHeadCode: t.payHeadCode ?? null } },
    });
    return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open reimbursement types', view: 'reimbursementtypes' }] };
  },
});

defineExecutor('delete_claim_type', {
  async run(p) {
    const { typeId, before } = p.payload as { typeId: string; before: { name: string } };
    await deleteReimbursementType(p.userId, typeId);
    return { message: `Deleted the ${before.name} claim type.` };
  },
  async undo(p) {
    const { before } = p.payload as { before: Record<string, unknown> & { name: string } };
    await createReimbursementType(p.userId, before);
    return `Added the ${before.name} claim type back.`;
  },
});
