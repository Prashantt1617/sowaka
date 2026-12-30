// Suwi actions that move pay (30 Nov 2026), built but switched OFF: each tool here is marked movesPay,
// so it is offered, and its card confirmed or undone, only for the companies SUWI_PAY_ACTIONS lists
// (tools.ts payActionsOn). The owner decides separately when a company gets them.
//
//  - prepare_decide_fbp_bills: approve, or reject with a reason, employees' FBP bills (Payroll › FBP
//    requests), one card for many, through the same decideFbpRequest the page's buttons call. An
//    approved bill makes that much of the FBP head already paid tax-free, so income tax on the coming
//    runs goes down: the card says by about how much (claims.ts taxLine, from the latest TDS figures).
//  - prepare_remove_day_marks: take HR's marks off one or many days (people + dates), so each day goes
//    back to what the punches say, through the same clearAttendanceOverride the calendar's "Remove
//    mark" calls. The card shows, per person and month, the paid days gained or lost (loss of pay).
//    Undo puts every mark back.
//
// Not for Suwi without a separate decision (not built on purpose): submitting, approving or marking a
// payroll run paid; paying out a final settlement; editing salary amounts (CTC, components, one-off
// amounts on a run). Claims are marked paid by the payroll run itself; the dashboard has no button for
// it, so Suwi has none either.
import { attendanceOverrides, paidDaysTemplates, salaryStructures, users } from '../../config/db';
import { HrDayStatus } from '../../models/attendance.model';
import { clearAttendanceOverride, setAttendanceOverride } from '../../services/attendance-override.service';
import { employeeCalendar } from '../../services/attendance-report.service';
import { decideFbpRequest, fbpRequestsForAdmin, FbpRequestRow } from '../../services/fbpAdmin.service';
import { defineTools, num, rupees, str } from '../tools';
import { defineExecutor, propose } from '../proposals';
import { taxLine } from './claims';
import { norm } from './people';
import { fyOfPeriod, monthLabel } from './payroll-common';
import { LABEL, lopOf, markableMonth } from './correct-day';
import { isDate, niceDate } from './team';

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

type Mark = { userId: string; name: string; date: string; status: HrDayStatus; note: string; leaveType?: string; lopNow: number; lopAfter: number; back: string };
const paidDays = (n: number) => `${n === 0.5 ? '½' : n} paid day${n === 1 || n === 0.5 ? '' : 's'}`;

defineTools({
  name: 'prepare_remove_day_marks',
  area: 'attendance',
  acts: true,
  movesPay: true,
  label: (i) => `Prepared: remove HR marks${Array.isArray(i.names) && i.names.length ? ` for ${i.names.slice(0, 2).join(', ')}` : ''}`,
  description: "Prepare ONE card that removes HR's marks from one or MANY days (each day goes back to what the punches say), the same as Remove mark on a person's calendar. Pick by names (or employee IDs / userIds) and dates: date, or from/to (YYYY-MM-DD); all true with dates takes every HR mark in that range. Only the current month, or an earlier month whose payroll run is still open, can change: other marks are left out with the reason. The card shows each day's mark, what it goes back to, and the paid days each person gains or loses for the month (loss of pay). Changes nothing until HR confirms; Undo puts every mark back. Not for setting a mark (prepare_correct_day, prepare_bulk_mark_day).",
  input_schema: {
    type: 'object',
    properties: {
      names: { type: 'array', items: { type: 'string' }, description: 'Names, employee IDs or userIds' },
      date: { type: 'string', description: 'YYYY-MM-DD' }, from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string', description: 'YYYY-MM-DD' },
      all: { type: 'boolean', description: 'Every HR mark in the date range, whoever it is on' },
    },
  },
  api: { method: 'DELETE', path: '/admin/employees/x/calendar/x' },
  async run(ctx, i) {
    const from = isDate(i.date) ? i.date : isDate(i.from) ? i.from : '';
    const to = isDate(i.date) ? i.date : isDate(i.to) ? i.to : from;
    const who = list(i.names).map(norm).filter(Boolean);
    if (!who.length && !(i.all === true && from)) throw new Error('Say whose marks (names) and which days (date, or from/to), or all true with dates');
    if (from && to < from) throw new Error('to is before from');
    const people = await users().find({ org: ctx.org }, { projection: { _id: 0, userId: 1, name: 1, employeeId: 1 } }).toArray();
    const nameOf = new Map(people.map((u) => [u.userId, u.name ?? u.userId]));
    const scope = who.length
      ? people.filter((u) => who.some((n) => norm(u.name).includes(n) || norm(u.employeeId) === n || norm(u.userId) === n)).map((u) => u.userId)
      : [...nameOf.keys()];
    if (!scope.length) return { data: { prepared: false, message: 'Nobody in the company matches those names.' } };
    const q: Record<string, unknown> = { org: ctx.org, userId: { $in: scope } };
    if (from) q.workDate = { $gte: from, $lte: to };
    const found = await attendanceOverrides().find(q as never, { projection: { _id: 0 } }).sort({ workDate: 1 }).limit(200).toArray();
    const skipped: { who: string; reason: string }[] = [];
    const marks: Mark[] = [];
    const months = new Map<string, Awaited<ReturnType<typeof markableMonth>> | Error>();
    const calendars = new Map<string, Awaited<ReturnType<typeof employeeCalendar>>>();
    for (const o of found) {
      const name = nameOf.get(o.userId) ?? o.userId;
      if (o.userId === ctx.userId) { skipped.push({ who: `${name}, ${o.workDate}`, reason: 'Your own attendance: another admin has to' }); continue; }
      const month = o.workDate.slice(0, 7);
      if (!months.has(month)) months.set(month, await markableMonth(ctx.org, o.workDate, ctx.userId).catch((e: Error) => e));
      const ok = months.get(month)!;
      if (ok instanceof Error) { skipped.push({ who: `${name}, ${o.workDate}`, reason: ok.message }); continue; }
      const key = `${o.userId}|${month}`;
      if (!calendars.has(key)) calendars.set(key, await employeeCalendar(ctx.userId, o.userId, month));
      const day = calendars.get(key)!.days.find((d) => d.date === o.workDate);
      if (!day?.hr) { skipped.push({ who: `${name}, ${o.workDate}`, reason: 'No HR mark shows on that day' }); continue; }
      marks.push({
        userId: o.userId, name, date: o.workDate, status: o.status, note: o.note ?? '', ...(o.leaveType ? { leaveType: o.leaveType } : {}),
        lopNow: lopOf(day), lopAfter: lopOf({ status: day.hr.previousStatus, countsAs: day.countsAs }),
        back: `${LABEL[day.hr.previousStatus] ?? day.hr.previousStatus}${day.hr.previousLabel ? ` (${day.hr.previousLabel})` : ''}`,
      });
    }
    if (!marks.length) return { data: { prepared: false, message: 'No HR mark matches that can still be changed.', skipped: skipped.slice(0, 20) } };

    // The money effect, per person and month: paid days gained (+) or lost (-), unless their paid-days template pays every day.
    const uids = [...new Set(marks.map((m) => m.userId))];
    const [structures, templates] = await Promise.all([
      salaryStructures().find({ org: ctx.org, userId: { $in: uids } } as never, { projection: { _id: 0, userId: 1, paidDaysTemplateCode: 1 } }).toArray(),
      paidDaysTemplates().find({ org: ctx.org } as never, { projection: { _id: 0, code: 1, isDefault: 1, allDaysPaid: 1 } }).toArray(),
    ]);
    const allPaid = (uid: string) => {
      const s = structures.find((x) => x.userId === uid);
      const t = s ? templates.find((x) => (s.paidDaysTemplateCode ? x.code === s.paidDaysTemplateCode : x.isDefault)) : undefined;
      return t?.allDaysPaid === true;
    };
    const per = new Map<string, { name: string; month: string; delta: number; allPaid: boolean; unpaidLeave: boolean }>();
    for (const m of marks) {
      const k = `${m.userId}|${m.date.slice(0, 7)}`;
      const row = per.get(k) ?? { name: m.name, month: m.date.slice(0, 7), delta: 0, allPaid: allPaid(m.userId), unpaidLeave: false };
      row.delta += m.lopNow - m.lopAfter; // loss of pay taken off = paid days gained
      // Leave without pay is docked even on a template that pays every day.
      if (m.status === 'on_leave' && m.lopNow > 0) row.unpaidLeave = true;
      per.set(k, row);
    }
    const effects = [...per.values()].map((r) => ({ ...r, delta: r.allPaid && !r.unpaidLeave ? 0 : Math.round(r.delta * 2) / 2 }));
    const moved = effects.filter((r) => r.delta !== 0);
    const gained = moved.filter((r) => r.delta > 0).reduce((s, r) => s + r.delta, 0);
    const lost = moved.filter((r) => r.delta < 0).reduce((s, r) => s - r.delta, 0);
    const monthsHit = [...new Set(moved.map((r) => monthLabel(r.month)))];
    const money = moved.length
      ? `Money: ${plural(moved.length, 'payslip')} in the ${monthsHit.join(' and ')} run${monthsHit.length === 1 ? '' : 's'} change${moved.length === 1 ? 's' : ''}${gained ? `: +${paidDays(gained)} in all` : ''}${lost ? `${gained ? ',' : ':'} -${paidDays(lost)} in all (loss of pay)` : ''}. ${moved.slice(0, 6).map((r) => `${r.name.split(' ')[0]} ${r.delta > 0 ? '+' : ''}${r.delta} (${monthLabel(r.month)})`).join(', ')}${moved.length > 6 ? ', …' : ''}.`
      : 'Money: no paid days change (the marks and the punches cost the same, or the paid-days template pays every day).';
    const title = `Remove ${plural(marks.length, 'HR mark')}${uids.length === 1 ? ` from ${marks[0].name.split(' ')[0]}'s days` : ` for ${plural(uids.length, 'person', 'people')}`}`;
    const proposalId = await propose(ctx, {
      kind: 'attendance.remove_day_marks', area: 'attendance', title,
      summary: `${title}: each day goes back to what the punches say.`,
      lines: [
        { text: `Remove ${plural(marks.length, 'mark')} (each in the table, with what the day goes back to), by ${ctx.user.name}.` },
        { text: money, why: 'Loss of pay = calendar absences + ½ per half day (+ missed punches as the shift counts them), on top of the rules in the paid-days template; the base is the days in the month. A draft run picks the change up when it is recalculated.', tone: lost ? 'warn' : 'info' },
        ...(marks.some((m) => m.status === 'on_leave') ? [{ text: 'An "On leave" mark that took a day from a balance gives that day back.', tone: 'info' as const }] : []),
        { text: 'Their app shows each day as graded from the punches from the moment you confirm.' },
        { text: 'Undo puts every mark back as it was.', tone: 'info' },
        ...(skipped.length ? [{ text: `Left out: ${plural(skipped.length, 'mark')} (listed under the table).`, tone: 'warn' as const }] : []),
        ...(found.length === 200 ? [{ text: 'Only the first 200 marks were read: narrow the dates or names for the rest.', tone: 'warn' as const }] : []),
      ],
      effectiveFrom: marks[0].date, undoable: true,
      preview: { field: 'Goes back to', rows: marks.map((m) => ({ name: m.name, current: `${niceDate(m.date)}: ${LABEL[m.status] ?? m.status} (HR)`, next: m.back })), skipped: skipped.slice(0, 100) },
      payload: { byUserId: ctx.userId, marks },
    });
    return {
      data: { prepared: true, title, marks: marks.length, people: uids.length, money, leftOut: skipped.length, skippedSample: skipped.slice(0, 5), note: 'Nothing changes until HR presses Confirm. The card lists every day: do not repeat them.' },
      proposalId,
    };
  },
});

defineExecutor('attendance.remove_day_marks', {
  movesPay: true,
  async run(p) {
    const { byUserId, marks } = p.payload as { byUserId: string; marks: Mark[] };
    const failed: string[] = [];
    const done: Mark[] = [];
    for (const m of marks) {
      try { await clearAttendanceOverride(byUserId, m.userId, m.date); done.push(m); } catch (e) { failed.push(`${m.name}, ${niceDate(m.date)} (${(e as Error).message})`); }
    }
    if (!done.length) throw new Error(`No mark could be removed: ${failed[0] ?? 'unknown error'}`);
    return {
      message: `Removed ${plural(done.length, 'HR mark')}.${failed.length ? ` Not done: ${failed.slice(0, 5).join('; ')}${failed.length > 5 ? ` and ${failed.length - 5} more` : ''}.` : ''}`,
      undo: { done: done.map((m) => `${m.userId}|${m.date}`) },
    };
  },
  async undo(p) {
    const { byUserId, marks } = p.payload as { byUserId: string; marks: Mark[] };
    const removed = new Set((p.undo?.done as string[] | undefined) ?? marks.map((m) => `${m.userId}|${m.date}`));
    const failed: string[] = [];
    let back = 0;
    for (const m of marks.filter((x) => removed.has(`${x.userId}|${x.date}`))) {
      try { await setAttendanceOverride(byUserId, m.userId, m.date, { status: m.status, note: m.note, ...(m.leaveType ? { leaveType: m.leaveType } : {}) }); back++; } catch (e) { failed.push(`${m.name}, ${niceDate(m.date)} (${(e as Error).message})`); }
    }
    return `Put back ${plural(back, 'HR mark')}.${failed.length ? ` Not put back: ${failed.slice(0, 5).join('; ')}.` : ''}`;
  },
});
