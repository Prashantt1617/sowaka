// Suwi actions that move pay (30 Nov 2026), built but switched OFF: each tool here is marked movesPay,
// so it is offered, and its card confirmed or undone, only for the companies SUWI_PAY_ACTIONS lists
// (tools.ts payActionsOn). The owner decides separately when a company gets them.
//
//  - prepare_decide_fbp_bills: approve, or reject with a reason, employees' FBP bills (Payroll › FBP
//    requests), one card for many, through the same decideFbpRequest the page's buttons call. An
//    approved bill makes that much of the FBP head already paid tax-free, so income tax on the coming
//    runs goes down: the card says by about how much (claims.ts taxLine, from the latest TDS figures).
//
// Not for Suwi without a separate decision (not built on purpose): submitting, approving or marking a
// payroll run paid; paying out a final settlement; editing salary amounts (CTC, components, one-off
// amounts on a run). Claims are marked paid by the payroll run itself; the dashboard has no button for
// it, so Suwi has none either.
import { decideFbpRequest, fbpRequestsForAdmin, FbpRequestRow } from '../../services/fbpAdmin.service';
import { defineTools, num, rupees, str } from '../tools';
import { defineExecutor, propose } from '../proposals';
import { taxLine } from './claims';
import { norm } from './people';
import { fyOfPeriod, monthLabel } from './payroll-common';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (v: unknown, max = 80) => (Array.isArray(v) ? v.map((x) => str(x, max)).filter(Boolean) : str(v, max) ? [str(v, max)] : []);
const daysSince = (iso: string, today: string) => Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${iso.slice(0, 10)}T00:00:00Z`)) / 86_400_000));
type Item = { id: string; name: string; what: string; amountPaise: number };

defineTools({
  name: 'prepare_decide_fbp_bills',
  area: 'payroll',
  payroll: true,
  acts: true,
  movesPay: true,
  label: (i) => `Prepared: ${i.decision === 'reject' ? 'reject' : 'approve'} FBP bills`,
  description: "Prepare ONE card that approves, or rejects with a reason, one or MANY pending FBP bills (Payroll › FBP requests: bills employees upload against their flexible pay heads such as Fuel or Internet), never one card per bill. Pick them by billIds, names, heads (head or bill type names, e.g. Fuel), olderThanDays (since upload), or all true; fy like 2026-27 (default this financial year). reason is required to reject (the employee sees it in the app). The card shows each bill (person, head, month, amount), the total, and the effect on income tax: an approved bill makes that much of the FBP pay already paid tax-free, so TDS on the coming runs goes down. Changes nothing until HR types the count and confirms; cannot be undone. Own bills are left out. Not for reimbursement claims (prepare_approve_claims, prepare_decline_claims).",
  input_schema: {
    type: 'object',
    properties: {
      decision: { type: 'string', enum: ['approve', 'reject'] },
      billIds: { type: 'array', items: { type: 'string' } },
      names: { type: 'array', items: { type: 'string' }, description: "People's names: only their pending bills" },
      heads: { type: 'array', items: { type: 'string' }, description: 'FBP head or bill type names, e.g. Fuel, Internet' },
      olderThanDays: { type: 'number', description: 'Only bills uploaded more than this many days ago' },
      all: { type: 'boolean', description: 'Every pending FBP bill of the year (names/heads/olderThanDays still narrow it)' },
      fy: { type: 'string', description: 'Financial year like 2026-27; default this one' },
      reason: { type: 'string', description: 'Why the bills are rejected (3 to 500 characters); required to reject' },
    },
    required: ['decision'],
  },
  api: { method: 'POST', path: '/admin/payroll/fbp/requests/x/decision' },
  async run(ctx, i) {
    const decision = str(i.decision) === 'reject' ? 'reject' : str(i.decision) === 'approve' ? 'approve' : '';
    if (!decision) throw new Error('decision must be approve or reject');
    const reason = str(i.reason, 500);
    if (decision === 'reject' && reason.length < 3) throw new Error('Say why the bills are rejected (reason): the employee sees it in the app');
    const fy = typeof i.fy === 'string' && /^\d{4}-\d{2}$/.test(i.fy) ? i.fy : fyOfPeriod(ctx.today.slice(0, 7));
    const ids = list(i.billIds, 40);
    const who = list(i.names).map(norm).filter(Boolean);
    const heads = list(i.heads).map(norm).filter(Boolean);
    const older = num(i.olderThanDays, 0, 0, 3650);
    if (!ids.length && !who.length && !heads.length && !older && i.all !== true) throw new Error('Say which bills: billIds, names, heads, olderThanDays, or all true for every pending one');

    const book = await fbpRequestsForAdmin(ctx.userId, fy);
    const waiting = book.requests.filter((r) => r.status === 'pending');
    const skipped: { who: string; reason: string }[] = [];
    let chosen: FbpRequestRow[] = waiting;
    if (ids.length) {
      chosen = chosen.filter((r) => ids.includes(r.id));
      for (const id of ids) if (!waiting.some((r) => r.id === id)) skipped.push({ who: id, reason: `Not an FBP bill waiting for a decision in FY ${fy}` });
    }
    if (who.length) chosen = chosen.filter((r) => who.some((n) => norm(r.employee.name).includes(n)));
    if (heads.length) chosen = chosen.filter((r) => heads.some((h) => norm(r.headName).includes(h) || norm(r.billType).includes(h) || norm(r.headCode) === h));
    if (older) chosen = chosen.filter((r) => daysSince(r.uploadedAt, ctx.today) > older);
    for (const r of chosen.filter((x) => x.userId === ctx.userId)) skipped.push({ who: r.employee.name, reason: 'Your own bill: another payroll person has to decide it' });
    chosen = chosen.filter((r) => r.userId !== ctx.userId).slice(0, 300);
    if (!chosen.length) {
      return { data: { prepared: false, fy, waiting: waiting.length, pendingOtherYears: book.pendingOtherYears, message: 'No pending FBP bill matches.', skipped: skipped.slice(0, 20) } };
    }

    const totalPaise = chosen.reduce((s, r) => s + r.amountPaise, 0);
    const people = new Set(chosen.map((r) => r.userId)).size;
    const verb = decision === 'approve' ? 'Approve' : 'Reject';
    const title = `${verb} ${plural(chosen.length, 'FBP bill')} (${rupees(totalPaise)})`;
    const items: Item[] = chosen.map((r) => ({ id: r.id, name: r.employee.name, what: `${r.headName || r.billType}, ${monthLabel(r.period)}`, amountPaise: r.amountPaise }));
    // The money effect: approved bills lower taxable income by what was paid under the head and not yet covered.
    const tax = decision === 'approve'
      ? await taxLine(ctx, chosen.map((r) => ({ userId: r.userId, name: r.employee.name, type: r.billType, amount: r.amountPaise / 100 })))
      : { text: 'Nothing changes on any payslip: the FBP pay itself is paid as before and stays taxable until a bill for it is approved.', tone: 'info' as const };
    const nextRun = monthLabel(ctx.today.slice(0, 7));
    const proposalId = await propose(ctx, {
      kind: 'payroll.decide_fbp_bills', area: 'payroll', title,
      summary: `${verb} ${plural(chosen.length, 'FBP bill')} from ${plural(people, 'person', 'people')}, ${rupees(totalPaise)} in all (FY ${fy}).`,
      lines: [
        { text: `${verb} ${plural(chosen.length, 'bill')} from ${plural(people, 'person', 'people')} (each in the table)${decision === 'reject' ? ` with the reason "${reason}"` : ''}, decided by ${ctx.user.name}.` },
        { ...tax, text: decision === 'approve' ? `Money: ${tax.text} The ${nextRun} run is the first to use it.` : `Money: ${tax.text}` },
        { text: 'No bill is paid out by this: FBP is paid with the salary at each person\'s split; a bill only decides how much of it is tax-free.', tone: 'info' },
        { text: 'Each person sees the decision on the app\'s FBP page and gets a notification.' },
        { text: 'This cannot be undone from Suwi: a decided bill stays decided.', tone: 'warn' },
        ...(skipped.length ? [{ text: `Left out: ${plural(skipped.length, 'bill')} (listed under the table).`, tone: 'warn' as const }] : []),
        ...(book.pendingOtherYears ? [{ text: `${plural(book.pendingOtherYears, 'more pending bill')} dated in another financial year ${book.pendingOtherYears === 1 ? 'is' : 'are'} not on this card.`, tone: 'info' as const }] : []),
      ],
      effectiveFrom: ctx.today, undoable: false, typeToConfirm: String(chosen.length),
      preview: { field: decision === 'approve' ? 'Approved' : 'Rejected', rows: items.map((x) => ({ name: x.name, current: `${x.what}, ${rupees(x.amountPaise)}`, next: decision === 'approve' ? 'Approved' : 'Rejected' })), skipped: skipped.slice(0, 100) },
      payload: { decision, reason, fy, totalPaise, items },
    });
    return {
      data: { prepared: true, fy, title, bills: chosen.length, people, total: rupees(totalPaise), money: tax.text, leftOut: skipped.length, skippedSample: skipped.slice(0, 5), note: `Nothing is decided until HR types ${chosen.length} and presses Confirm. The card lists every bill: do not repeat them.` },
      proposalId,
      links: [{ label: 'Open FBP requests', view: 'fbprequests' }],
    };
  },
});

defineExecutor('payroll.decide_fbp_bills', {
  movesPay: true,
  async run(p) {
    const { decision, reason, items } = p.payload as { decision: 'approve' | 'reject'; reason: string; items: Item[] };
    const failed: string[] = [];
    let donePaise = 0;
    for (const x of items) {
      try { await decideFbpRequest(p.userId, x.id, { decision, reason: reason || undefined }); donePaise += x.amountPaise; } catch (e) { failed.push(`${x.name}, ${x.what} (${(e as Error).message})`); }
    }
    const done = items.length - failed.length;
    if (!done) throw new Error(`No bill could be ${decision === 'approve' ? 'approved' : 'rejected'}: ${failed[0] ?? 'unknown error'}`);
    return { message: `${decision === 'approve' ? 'Approved' : 'Rejected'} ${plural(done, 'FBP bill')} (${rupees(donePaise)}).${failed.length ? ` Not done: ${failed.slice(0, 5).join('; ')}${failed.length > 5 ? ` and ${failed.length - 5} more` : ''}.` : ''}` };
  },
});
