// Requests already decided (Playbook: decided-requests-history, claims-history-export): leave, overtime,
// attendance corrections, out-of-location check-ins and claims, approved, declined, cancelled or paid, from
// the same lists the Requests pages show (the services' admin lists, which a manager's dashboard already
// limits to their team). pending_requests only reads what is waiting. Read only.
import { listAllLeavesForAdmin } from '../../services/leave.service';
import { listAllOvertimeForAdmin } from '../../services/overtime.service';
import { listAllRegularizationsForAdmin } from '../../services/attendance.service';
import { listAllReimbursementsForAdmin } from '../../services/reimbursement.service';
import { defineTools, dmy, num, str, SuwiContext, SuwiLink, SuwiTool, teamScoped, viewLink } from '../tools';
import { INSIGHT_ROUTE, mayRead } from '../insight';
import { REQUEST_LINKS } from './requests';
import { applyWhere, linkWhere, readWhere, WHERE_INPUT, WHERE_NOTE, whereChips } from '../filters';

/** A decided row's fields for `where` (type matches the kind or the leave/claim type, date the request's own days). */
const HISTORY_FIELDS: Record<string, (r: Row) => unknown> = {
  name: (r) => r.name, department: (r) => r.department, status: (r) => r.status, decidedBy: (r) => r.decidedBy || '',
  type: (r) => [r.type, LABEL[r.type], r.what.split(/[,:]/)[0]], what: (r) => r.what, date: (r) => [r.start, r.end], decided: (r) => r.decidedOn,
  amount: (r) => (r.type === 'claims' ? Number(/₹([\d,]+)/.exec(r.what)?.[1]?.replace(/,/g, '')) || 0 : undefined),
  days: (r) => (r.type === 'leave' ? Number(/, ([\d.]+) days?/.exec(r.what)?.[1]) || undefined : undefined),
};

type Kind = 'leave' | 'overtime' | 'corrections' | 'checkins' | 'claims';
type Row = { type: Kind; id: string; userId: string; name: string; department: string; what: string; dates: string; start: string; end: string; status: string; decidedBy: 'manager' | 'HR' | ''; decidedOn: string; note: string };

const KINDS: Kind[] = ['leave', 'overtime', 'corrections', 'checkins', 'claims'];
const ROUTE: Record<Kind, string> = { leave: INSIGHT_ROUTE.leave, overtime: INSIGHT_ROUTE.overtime, corrections: INSIGHT_ROUTE.correction, checkins: INSIGHT_ROUTE.ool, claims: INSIGHT_ROUTE.claim };
const LABEL: Record<Kind, string> = { leave: 'Leave', overtime: 'Overtime', corrections: 'Correction', checkins: 'Check-in', claims: 'Claim' };
const STATUSES = ['approved', 'declined', 'cancelled', 'paid', 'pending'];
/** Each kind's page and the status filter it reads ('all' shows every decided one). */
const PAGE: Record<Kind, [string, string]> = { leave: ['Leave requests', 'leave'], overtime: ['Overtime requests', 'overtime'], corrections: ['Attendance corrections', 'attendance'], checkins: ['OOL check-ins', 'oolcheckins'], claims: ['Reimbursements', 'reimbursements'] };
const historyPage = (k: Kind, status: string): SuwiLink => viewLink(PAGE[k][0], PAGE[k][1], k === 'checkins' ? {} : { status: status ? `${status[0].toUpperCase()}${status.slice(1)}` : 'all' });
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const day = (d: unknown) => (d == null || d === '' ? '' : new Date(d as string).toISOString().slice(0, 10));
const by = (role: unknown): Row['decidedBy'] => (role === 'manager' ? 'manager' : role === 'admin' ? 'HR' : '');

type Base = { id?: string; userId: string; employee: { name: string; department?: string }; status: string; decidedAt?: unknown; decidedByRole?: unknown; managerNote?: string };
const common = (x: Base) => ({ id: x.id ?? '', userId: x.userId, name: x.employee.name, department: x.employee.department ?? '', status: x.status, decidedBy: by(x.decidedByRole), decidedOn: day(x.decidedAt), note: (x.managerNote ?? '').slice(0, 120) });

/** Every request of these kinds this person may see, decided or not, one shape. */
async function historyRows(userId: string, kinds: Kind[], status?: string): Promise<Row[]> {
  const opts = status ? { status } : {};
  const regs = kinds.includes('corrections') || kinds.includes('checkins');
  const [lv, ot, rg, cl] = await Promise.all([
    kinds.includes('leave') ? listAllLeavesForAdmin(userId, opts) : null,
    kinds.includes('overtime') ? listAllOvertimeForAdmin(userId, opts) : null,
    regs ? listAllRegularizationsForAdmin(userId, opts) : null,
    kinds.includes('claims') ? listAllReimbursementsForAdmin(userId, opts) : null,
  ]);
  const out: Row[] = [];
  for (const l of lv ?? []) out.push({ ...common(l as unknown as Base), type: 'leave', what: `${l.typeName}${l.halfDay ? ' (half day)' : ''}, ${l.days} day${l.days === 1 ? '' : 's'}`, start: l.startDate, end: l.endDate, dates: l.startDate === l.endDate ? l.startDate : `${l.startDate} to ${l.endDate}` });
  for (const o of ot ?? []) out.push({ ...common(o as unknown as Base), type: 'overtime', what: `${o.hours} h overtime`, start: o.workDate, end: o.workDate, dates: o.workDate });
  for (const r of rg ?? []) {
    const ool = r.kind === 'out_of_location';
    if (!kinds.includes(ool ? 'checkins' : 'corrections')) continue;
    out.push({ ...common(r as unknown as Base), type: ool ? 'checkins' : 'corrections', what: ool ? `Out-of-location check-in: ${r.outsideLocation?.reason ?? 'away'}` : `Correction: ${String(r.requestedDayType ?? 'corrected').replace(/_/g, ' ')}`, start: r.workDate, end: r.workDate, dates: r.workDate });
  }
  for (const c of cl ?? []) out.push({ ...common(c as unknown as Base), type: 'claims', what: `${c.category} claim, ₹${Math.round(c.amount).toLocaleString('en-IN')}`, start: c.expenseDate, end: c.expenseDate, dates: c.expenseDate });
  return out;
}

const historyTool = (name: string, area: 'requests' | 'claims', only: Kind[], path: string, description: string): SuwiTool => ({
  name,
  area,
  label: (i) => `${i.status ? `${String(i.status)[0].toUpperCase()}${String(i.status).slice(1)}` : 'Decided'} ${i.type ?? 'requests'}${i.from ? ` from ${i.from}` : ''}${i.to ? ` to ${i.to}` : ''}`,
  description: `${description}${WHERE_NOTE}`,
  input_schema: {
    type: 'object',
    properties: {
      ...(only.length > 1 ? { type: { type: 'string', enum: only } } : {}),
      status: { type: 'string', enum: STATUSES },
      from: { type: 'string' }, to: { type: 'string' },
      dateOf: { type: 'string', enum: ['request', 'decided'] },
      names: { type: 'array', items: { type: 'string' } },
      limit: { type: 'number' },
      ...WHERE_INPUT,
    },
  },
  api: { method: 'GET' as const, path },
  async run(ctx: SuwiContext, i: Record<string, unknown>) {
    const type = str(i.type) as Kind;
    if (type && !only.includes(type)) throw new Error(`type must be one of ${only.join(', ')}`);
    const status = str(i.status);
    if (status && !STATUSES.includes(status)) throw new Error(`status must be one of ${STATUSES.join(', ')}`);
    const from = isDay(i.from) ? i.from : `${ctx.today.slice(0, 7)}-01`;
    const to = isDay(i.to) ? i.to : ctx.today;
    if (from > to) throw new Error('from is after to');
    // Each type only where this person has its page, as pending_requests does.
    const kinds = (type ? [type] : only).filter((k) => mayRead(ctx.user, ROUTE[k]));
    if (!kinds.length) return { data: { total: 0, message: "You don't have the page for these requests. A dashboard admin can add it in People › Accesses." } };
    const who = (Array.isArray(i.names) ? i.names : []).map((n) => str(n, 80).toLowerCase()).filter(Boolean);
    const decided = i.dateOf === 'decided';
    let w = await readWhere(ctx, i);
    const all = await historyRows(ctx.userId, kinds, status || undefined);
    const narrowed = applyWhere(all, w, HISTORY_FIELDS, (r) => r.userId);
    w = narrowed.where;
    const rows = narrowed.rows
      .filter((r) => (status ? r.status === status : r.status !== 'pending'))
      .filter((r) => (decided ? r.decidedOn >= from && r.decidedOn <= to : r.start <= to && r.end >= from))
      .filter((r) => !who.length || who.some((n) => r.name.toLowerCase().includes(n)))
      // A manager's own requests are not part of their team's history.
      .filter((r) => !teamScoped(ctx.user) || r.userId !== ctx.userId)
      .sort((a, b) => (b.decidedOn || b.start).localeCompare(a.decidedOn || a.start));
    const count = (f: (r: Row) => boolean) => rows.filter(f).length;
    const byStatus = rows.reduce<Record<string, number>>((m, r) => ({ ...m, [r.status]: (m[r.status] ?? 0) + 1 }), {});
    const claimTotal = rows.filter((r) => r.type === 'claims').reduce((t, r) => t + (Number(/₹([\d,]+)/.exec(r.what)?.[1]?.replace(/,/g, '')) || 0), 0);
    return {
      data: {
        from, to, dateOf: decided ? 'decided' : 'request', total: rows.length, byStatus,
        ...(w.given ? { where: whereChips(w) } : {}), ...(narrowed.ignored.length ? { ignoredFilters: narrowed.ignored } : {}),
        byManager: count((r) => r.decidedBy === 'manager'), byHr: count((r) => r.decidedBy === 'HR'),
        ...(kinds.includes('claims') ? { claimsTotalRupees: claimTotal } : {}),
        rows: rows.slice(0, num(i.limit, 20, 1, 200)).map(({ start: _s, end: _e, ...r }) => r),
        note: 'The table under the answer lists them all; the page\'s Export downloads the list.',
      },
      tables: rows.length ? [{
        title: 'Decided requests', columns: ['Who', 'Type', 'What', 'Dates', 'Status', 'Decided by', 'On'],
        rows: rows.slice(0, 300).map((r) => [r.name, LABEL[r.type], r.what, r.dates, r.status, r.decidedBy || '—', dmy(r.decidedOn) || '—']),
        // One kind in the list: its page on the same status. A mix has a button per page below.
        ...(new Set(rows.map((r) => r.type)).size === 1 ? { report: linkWhere(historyPage(rows[0].type, status), w) } : {}),
      }] : undefined,
      links: kinds.map((k) => historyPage(k, status)).concat(kinds.map((k) => REQUEST_LINKS[k]).filter(Boolean)).filter((l, n, ls) => ls.findIndex((x) => x.label === l.label) === n).slice(0, 4).map((l) => linkWhere(l, w)),
    };
  },
});

defineTools(
  historyTool('request_history', 'requests', ['leave', 'overtime', 'corrections', 'checkins'], '/admin/leaves',
    "Requests ALREADY DECIDED (or any status), company-wide, under one manager (where.manager: 'approved leave under Inderjeet') or for ONE named person (names: 'Riya's leave history'): leave, overtime, attendance corrections and out-of-location check-ins (checkins), from the Requests pages' own lists. Filters: type, status (approved, declined, cancelled; default every decided one), from/to (YYYY-MM-DD, default this month; matched against the request's own dates, or the decision date with dateOf 'decided'), names. Says who decided each (manager or HR). Use for 'declined leaves last month', 'whose overtime was approved in November'. For what is still waiting use pending_requests; for claims use claims_history."),
  historyTool('claims_history', 'claims', ['claims'], '/admin/reimbursements',
    "Reimbursement claims ALREADY DECIDED (or any status), company-wide or under one manager (where.manager), from the Reimbursement requests page's own list: approved, declined, paid. Filters: status, from/to (YYYY-MM-DD expense dates, default this month; the decision date with dateOf 'decided'), names. Gives the count, total ₹ and who decided each. Use for 'declined claims list', 'export all claims for October' (the page's Export downloads the list). For pending claims use claims_to_check or pending_requests."),
);
