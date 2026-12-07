// Leave balances from a spreadsheet (Playbook: leave-balance-import), through the Leave balances page's own
// import (leaveBalanceImport.service): the same column matching, the same "Same" lines and skipped cells.
//  - leave_balance_import_plan: reads the attached sheet (planLeaveImport, nothing stored).
//  - prepare_leave_balance_import: stores the preview exactly as the page's upload does (previewLeaveImport,
//    POST /admin/leave-balances/import/preview) and puts it on a card; Confirm applies it (applyLeaveImport,
//    POST …/import/:importId/apply), leaving out rows HR excluded. The file's figures are the balance available
//    now; the total follows what is taken. Undo sets each changed person's total back (setLeaveTotal), as the
//    page's own balance edit would.
import { applyLeaveImport, cancelLeaveImport, planLeaveImport, previewLeaveImport, type LeaveImportPlan } from '../../services/leaveBalanceImport.service';
import { setLeaveTotal } from '../../services/leave.service';
import { defineTools, num, SuwiContext } from '../tools';
import { defineExecutor, propose } from '../proposals';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function sheetRows(ctx: SuwiContext) {
  const s = ctx.sheet;
  if (!s) throw new Error('Attach the spreadsheet first (the paperclip in the Suwi panel): one row per person, matched by Employee ID or work email, one column per leave type with the days available now.');
  if (!s.records?.length) throw new Error(`"${s.file}" has no rows Suwi can read`);
  return { file: s.file, rows: s.records };
}
const mappingOf = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, string> : undefined);
const rowsOf = (v: unknown) => (Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0) : []);

/** What the model reads: counts, the columns as matched, and the first changes. */
function facts(plan: LeaveImportPlan, skip: Set<number>) {
  const changes = plan.changes.filter((c) => !skip.has(c.row));
  return {
    year: plan.year,
    columns: plan.fileColumns.map((c) => ({ header: c.header, readAs: c.field ? plan.fieldChoices.find((f) => f.field === c.field)?.label ?? c.field : 'not used' })),
    changes: changes.length, people: new Set(changes.map((c) => c.userId)).size, same: plan.same.length, unchanged: plan.unchanged,
    notInFile: plan.notInFile.length, unmatched: plan.unmatched.slice(0, 10), errors: plan.errors.slice(0, 10),
    firstChanges: changes.slice(0, 8).map((c) => ({ row: c.row, name: c.name, type: c.typeName, availableNow: c.availableNow, availableNew: c.availableNew, totalNow: c.totalNow, totalNew: c.totalNew })),
  };
}
const changeTable = (plan: LeaveImportPlan, skip: Set<number>) => ({
  title: 'Leave balances that would change', columns: ['Row', 'Who', 'Type', 'Available now', 'Available after', 'Total after'],
  rows: plan.changes.filter((c) => !skip.has(c.row)).slice(0, 300).map((c) => [c.row, c.name, c.typeName, c.availableNow, c.availableNew, c.totalNew]),
});
const INPUT = {
  type: 'object',
  properties: {
    year: { type: 'number' },
    mapping: { type: 'object', description: 'header exactly as written → field ("employeeId", "email" or "type:<leave key>"). Pass it yourself when a column the result lists as "not used" clearly is the Employee ID, the work email or one of the leave types (another wording, a short form), and when HR corrects a column. Never ask HR to rename columns.' },
    skipRows: { type: 'array', items: { type: 'number' }, description: 'Sheet row numbers HR wants left out' },
  },
};

defineTools(
  {
    name: 'leave_balance_import_plan',
    area: 'attendance',
    label: () => 'Leave balance sheet: what it would change',
    description: "Read the ATTACHED spreadsheet of leave balances as the Leave balances page's Import does: matches each row by Employee ID or work email, each column to a leave type, and lists the balances that would change (available now → in the file), the ones already the same, rows matching nobody and cells left out. The file's figures are the days AVAILABLE NOW. Saves nothing. To apply it use prepare_leave_balance_import.",
    input_schema: INPUT,
    api: { method: 'POST', path: '/admin/leave-balances/import/preview' },
    async run(ctx, i) {
      const { file, rows } = sheetRows(ctx);
      const plan = (await planLeaveImport(ctx.userId, { rows, mapping: mappingOf(i.mapping), year: i.year === undefined ? undefined : num(i.year, Number(ctx.today.slice(0, 4)), 2000, 2100) })).plan;
      const skip = new Set(rowsOf(i.skipRows));
      return { data: { file, ...facts(plan, skip) }, tables: plan.changes.length ? [{ ...changeTable(plan, skip), report: { label: 'Leave balances', view: 'leavebalances' } }] : undefined, links: [{ label: 'Open leave balances', view: 'leavebalances' }] };
    },
  },
  {
    name: 'prepare_leave_balance_import',
    area: 'attendance',
    acts: true,
    label: () => 'Prepared: leave balances from the sheet',
    description: "Prepare applying the ATTACHED leave balance sheet (Leave balances › Import): stores the preview as the page's upload does and makes ONE card listing every balance that changes. Only differing figures are applied; rows in skipRows are left out. Changes nothing until HR confirms; Undo puts each changed total back.",
    input_schema: INPUT,
    api: { method: 'POST', path: '/admin/leave-balances/import/preview' },
    async run(ctx, i) {
      const { file, rows } = sheetRows(ctx);
      const preview = await previewLeaveImport(ctx.userId, { fileName: file, rows, mapping: mappingOf(i.mapping), year: i.year === undefined ? undefined : num(i.year, Number(ctx.today.slice(0, 4)), 2000, 2100) });
      const { importId, ...plan } = preview;
      const skip = new Set(rowsOf(i.skipRows));
      const changes = plan.changes.filter((c) => !skip.has(c.row));
      // Nothing to apply: the stored preview is cancelled at once, as the page's Cancel does.
      if (!changes.length) { await cancelLeaveImport(ctx.userId, importId); return { data: { prepared: false, message: 'Nothing in the sheet differs from Sowaka\'s balances.', ...facts(plan, skip) } }; }
      const people = new Set(changes.map((c) => c.userId)).size;
      const title = `Update ${plural(changes.length, 'leave balance')} for ${plural(people, 'person', 'people')} from ${file}`;
      const proposalId = await propose(ctx, {
        kind: 'leave_balance_import', area: 'attendance', title,
        summary: `${plural(changes.length, 'balance')} change (listed in the table); ${plan.same.length} already match; ${plan.notInFile.length} people not in the file stay as they are.`,
        lines: [
          { text: `Each figure in the file becomes that person's balance available now for ${plan.year}; the total follows what they have already taken.`, why: 'The same rule as the Leave balances page\'s import: leave approved since this preview still counts as taken.' },
          ...(plan.unmatched.length ? [{ text: `${plural(plan.unmatched.length, 'row matches', 'rows match')} nobody here and ${plan.unmatched.length === 1 ? 'is' : 'are'} left out.`, tone: 'warn' as const }] : []),
          ...(plan.errors.length ? [{ text: `${plural(plan.errors.length, 'cell')} could not be read and ${plan.errors.length === 1 ? 'is' : 'are'} left out.`, tone: 'warn' as const }] : []),
          ...(skip.size ? [{ text: `Rows left out as asked: ${[...skip].join(', ')}.`, tone: 'info' as const }] : []),
          { text: 'Undo sets each changed total back to what it is now.', tone: 'info' },
        ],
        effectiveFrom: ctx.today, undoable: true, typeToConfirm: people >= 10 ? String(people) : undefined,
        preview: { field: 'Available', rows: changes.slice(0, 300).map((c) => ({ name: `${c.name} · ${c.typeName}`, current: String(c.availableNow), next: String(c.availableNew) })), skipped: [] },
        payload: {
          byUserId: ctx.userId, importId, year: plan.year,
          declined: plan.changes.filter((c) => skip.has(c.row)).map((c) => ({ row: c.row, type: c.type })),
          before: changes.map((c) => ({ userId: c.userId, name: c.name, type: c.type, total: c.totalNow })),
        },
      });
      return { data: { prepared: true, title, ...facts(plan, skip), note: 'Nothing is saved until HR presses Confirm. HR sees every change in the card\'s table: do not list them.' }, proposalId, links: [{ label: 'Open leave balances', view: 'leavebalances' }] };
    },
  },
);

defineExecutor('leave_balance_import', {
  async run(p) {
    const { byUserId, importId, declined } = p.payload as { byUserId: string; importId: string; declined: { row: number; type: string }[] };
    const r = await applyLeaveImport(byUserId, importId, { declined });
    return { message: `Updated ${plural(r.values, 'balance')} for ${plural(r.people, 'person', 'people')}.${r.unchanged ? ` ${r.unchanged} already matched.` : ''}${r.failed.length ? ` Not done: ${r.failed.slice(0, 5).map((f) => `${f.name} (${f.message})`).join('; ')}.` : ''}` };
  },
  async undo(p) {
    const { byUserId, year, before } = p.payload as { byUserId: string; year: number; before: { userId: string; name: string; type: string; total: number }[] };
    const failed: string[] = [];
    for (const b of before) {
      try { await setLeaveTotal(byUserId, b.userId, b.type, b.total, year); } catch (e) { failed.push(`${b.name} (${(e as Error).message})`); }
    }
    return `Put ${plural(before.length - failed.length, 'total')} back.${failed.length ? ` Not undone: ${failed.slice(0, 5).join('; ')}.` : ''}`;
  },
});
