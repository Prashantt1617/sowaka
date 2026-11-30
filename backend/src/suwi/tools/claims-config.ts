// Claims history and claim-type clean-up: every claim (any status) filtered
// by status, month, type or person, as the Reimbursements page lists them, and
// deleting a claim type nobody has claimed against, through the same service
// as Setup › Reimbursement Types' Delete. A type with claims is refused by
// that service; the card offers switching it off instead (prepare_claim_type).
import { createReimbursementType, deleteReimbursementType, listReimbursementTypes } from '../../services/reimbursement-type.service';
import { listAllReimbursementsForAdmin } from '../../services/reimbursement.service';
import { defineTools, num, rupees, str, viewLink } from '../tools';
import { defineExecutor, propose } from '../proposals';

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const title = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());
const inr = (r: number) => `₹${r.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const STATUSES = ['pending', 'approved', 'paid', 'declined'] as const;

defineTools(
  {
    name: 'claims_list',
    area: 'claims',
    label: (i) => `Claims${i.status ? ` (${i.status})` : ''}${i.month ? `, ${i.month}` : ''}${i.type ? `, ${i.type}` : ''}`,
    description: 'Every reimbursement claim, any status, as Reimbursements lists them: filter by status (pending, approved, paid, declined), expense month (YYYY-MM), type (a claim type name), and/or person (userId, or a name or employee ID: for one named person, pass it here). Returns one row per claim (person, type, amount, expense date, filed, status, decided date, HR\'s note) as a table, with totals by status. Use for "show me last month\'s approved claims", "all declined travel claims", "claims history for X", "list of paid claims to export". For per-person totals use claims_by_person; for checks on pending ones use claims_to_check.',
    input_schema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: [...STATUSES] },
        month: { type: 'string', description: 'Expense month, YYYY-MM' },
        type: { type: 'string', description: 'Claim type name' },
        userId: { type: 'string' },
        limit: { type: 'number', description: 'Rows in the table, default 100' },
      },
    },
    api: { method: 'GET', path: '/admin/reimbursements' },
    async run(ctx, i) {
      const status = STATUSES.find((s) => s === i.status);
      const month = typeof i.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(i.month) ? i.month : '';
      const type = norm(i.type);
      const uid = str(i.userId);
      // The person and month are filtered in the database (not every claim ever made); the rest as before.
      const monthRange = month ? { expenseFrom: new Date(Date.parse(`${month}-01T00:00:00Z`) - 86_400_000), expenseTo: new Date(Date.parse(`${month}-01T00:00:00Z`) + 33 * 86_400_000) } : {};
      const all = (await listAllReimbursementsForAdmin(ctx.userId, { ...(status ? { status } : {}), ...(uid ? { userId: uid } : {}), ...monthRange })).filter((c) =>
        (!month || c.expenseDate.slice(0, 7) === month) && (!type || norm(c.category) === type || norm(c.category).includes(type)) && (!uid || c.userId === uid));
      const totals = Object.fromEntries(STATUSES.map((s) => {
        const xs = all.filter((c) => c.status === s);
        return [s, { count: xs.length, amount: xs.reduce((t, c) => t + c.amount, 0) }];
      }));
      const limit = num(i.limit, 100, 1, 500);
      const rows = all.slice(0, limit);
      return {
        data: {
          claims: all.length, totals, shown: rows.length,
          filters: { status: status ?? 'any', month: month || 'any', type: type ? title(type) : 'any', person: uid || 'anyone' },
          note: all.length > rows.length ? `The table shows the first ${rows.length}; ask with a narrower filter or a bigger limit for the rest.` : undefined,
        },
        tables: rows.length ? [{
          report: viewLink('Reimbursements', 'reimbursements', { status: status ? title(status) : 'all', q: uid ? rows[0].employee.name : undefined }),
          title: 'Claims',
          columns: ['Person', 'Department', 'Type', 'Amount', 'Expense date', 'Filed', 'Status', 'Decided', 'HR note'],
          rows: rows.map((c) => [c.employee.name, c.employee.department, title(c.category), inr(c.amount), c.expenseDate, c.createdAt.slice(0, 10), title(c.status), c.decidedAt?.slice(0, 10) ?? '', c.managerNote ?? '']),
        }] : undefined,
        links: [{ label: 'Open reimbursements', view: 'reimbursements' }],
      };
    },
  },
  {
    name: 'prepare_delete_claim_type',
    area: 'claims',
    payroll: true,
    acts: true,
    label: (i) => `Prepared: delete claim type ${i.type ?? ''}`,
    description: "Prepare deleting a reimbursement claim type through Setup › Reimbursement Types' own Delete: type (its name). Only a type nobody has ever claimed against can be deleted (the same rule as the dashboard); for one with claims, say so and offer prepare_claim_type with on=false to switch it off instead (past claims stay readable). Changes nothing until HR confirms; Undo adds the type back with the same name, limit and back-dating.",
    input_schema: { type: 'object', properties: { type: { type: 'string', description: 'Claim type name' } }, required: ['type'] },
    api: { method: 'DELETE', path: '/admin/reimbursement-types/x' },
    async run(ctx, i) {
      const types = await listReimbursementTypes(ctx.userId);
      const n = norm(i.type);
      const exact = types.find((t) => norm(t.name) === n);
      const near = types.filter((t) => norm(t.name).includes(n) || n.includes(norm(t.name)));
      const t = exact ?? (near.length === 1 ? near[0] : undefined);
      if (!t) throw new Error(`No claim type called "${str(i.type, 60)}". The types are: ${types.map((x) => x.name).join(', ') || 'none'}.`);
      if (t.payHeadCode) throw new Error(`${t.name} takes bills for the salary component ${t.payHeadCode}: change it on Setup › Reimbursement Types, not from Suwi.`);
      const used = (await listAllReimbursementsForAdmin(ctx.userId)).filter((c) => norm(c.category) === norm(t.name)).length;
      if (used) {
        return { data: { prepared: false, type: t.name, claims: used, message: `${used} claim${used === 1 ? '' : 's'} already use ${t.name}, so it cannot be deleted. Switching it off (prepare_claim_type with on=false) takes it off the app's list and keeps those claims readable.` } };
      }
      const limit = t.maxLimit > 0 ? `${rupees(Math.round(t.maxLimit * 100))} a claim` : 'no limit';
      const proposalId = await propose(ctx, {
        kind: 'claims.delete_type', area: 'claims', title: `Delete the ${t.name} claim type`,
        summary: `${t.name} (${limit}, back-dated up to ${t.backdateDays} days) leaves the app's claim list for good.`,
        lines: [
          { text: `Delete ${t.name}: ${limit}, back-dated up to ${t.backdateDays} days${t.active ? '' : ', already switched off'}.` },
          { text: 'Nobody has claimed against it, so no claim is affected.', tone: 'info' },
          { text: 'Undo adds it back with the same name, limit and back-dating.', tone: 'info' },
        ],
        undoable: true,
        payload: { typeId: t.id, before: { name: t.name, description: t.description, maxLimit: t.maxLimit, backdateDays: t.backdateDays, active: t.active } },
      });
      return { data: { prepared: true, type: t.name, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open reimbursement types', view: 'reimbursementtypes' }] };
    },
  },
);

defineExecutor('claims.delete_type', {
  async run(p) {
    const before = p.payload.before as { name: string };
    await deleteReimbursementType(p.userId, p.payload.typeId as string);
    return { message: `Deleted the ${before.name} claim type.`, undo: { before } };
  },
  async undo(p) {
    const before = (p.undo?.before ?? p.payload.before) as { name: string; description: string; maxLimit: number; backdateDays: number; active: boolean };
    const t = await createReimbursementType(p.userId, before);
    return `Added ${t.name} back.`;
  },
});
