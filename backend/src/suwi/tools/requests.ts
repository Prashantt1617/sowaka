// Requests: the waiting pile (leave, overtime, attendance corrections,
// out-of-location check-ins, claims), oldest first, from the same lists the
// Requests pages show. Each type is only included when this person has that
// page. Suwi never approves or rejects here.
import { listAllLeavesForAdmin } from '../../services/leave.service';
import { listAllOvertimeForAdmin } from '../../services/overtime.service';
import { compensationLabel } from '../../models/overtime.model';
import { listAllRegularizationsForAdmin } from '../../services/attendance.service';
import { listAllReimbursementsForAdmin } from '../../services/reimbursement.service';
import { defineTools, num, str, SuwiLink, SuwiTable, teamScoped, viewLink } from '../tools';
import { applyWhere, linkWhere, NO_WHERE, readWhere, Where, WHERE_INPUT, WHERE_NOTE, whereChips } from '../filters';
import { daysWaiting, INSIGHT_ROUTE, mayRead } from '../insight';

export type PendingRow = { type: 'leave' | 'overtime' | 'correction' | 'checkin' | 'claim'; id: string; userId: string; name: string; department?: string; what: string; dates: string; submitted: string; daysWaiting: number; manager?: string };

/**
 * The org-wide lists `pendingRows` reads, for a caller that reads the same
 * list more than once in one answer (the notices read the leave and the
 * claims twice each) and hands each one over to be read only once.
 */
export interface AdminLists {
  leave: typeof listAllLeavesForAdmin;
  claims: typeof listAllReimbursementsForAdmin;
}

/** `AdminLists` that each read at most once, whoever asks first. */
/** Only waiting requests: Suwi's lists never need the decided ones. */
const PENDING = { status: 'pending' } as const;

export function sharedAdminLists(): AdminLists {
  const once = <T>(read: (userId: string) => Promise<T>) => {
    const kept = new Map<string, Promise<T>>();
    return (userId: string) => {
      if (!kept.has(userId)) kept.set(userId, read(userId));
      return kept.get(userId)!;
    };
  };
  // Pending only, filtered in the database: the whole history was most of a cold read (≈400 KB at Convrse).
  return { leave: once((id) => listAllLeavesForAdmin(id, PENDING)), claims: once((id) => listAllReimbursementsForAdmin(id, PENDING)) };
}

/** Every pending request this person may see, newest last. */
export async function pendingRows(
  ctx: { userId: string; today: string; user: { dashboardAdmin?: boolean; dashboardTabs?: string[] } },
  type: string,
  lists: AdminLists = { leave: (id) => listAllLeavesForAdmin(id, PENDING), claims: (id) => listAllReimbursementsForAdmin(id, PENDING) },
): Promise<PendingRow[]> {
  const out: PendingRow[] = [];
  const day = (d: Date | string | number | undefined) => (d == null ? '' : new Date(d).toISOString().slice(0, 10));
  const want = (t: string, route: string) => (!type || type === t) && mayRead(ctx.user, route);
  const wantRegs = want('corrections', INSIGHT_ROUTE.correction) || want('checkins', INSIGHT_ROUTE.ool);
  // The four lists are independent; fetch them side by side.
  const [leaveList, otList, regList, claimList] = await Promise.all([
    want('leave', INSIGHT_ROUTE.leave) ? lists.leave(ctx.userId) : null,
    want('overtime', INSIGHT_ROUTE.overtime) ? listAllOvertimeForAdmin(ctx.userId, PENDING) : null,
    wantRegs ? listAllRegularizationsForAdmin(ctx.userId, PENDING) : null,
    want('claims', INSIGHT_ROUTE.claim) ? lists.claims(ctx.userId) : null,
  ]);
  if (leaveList) {
    for (const l of leaveList.filter((x) => x.status === 'pending')) {
      out.push({ type: 'leave', id: l.id, userId: l.userId, name: l.employee.name, department: l.employee.department, what: `${l.typeName}${l.halfDay ? ' (half day)' : ''}, ${l.days} day${l.days === 1 ? '' : 's'}`, dates: l.startDate === l.endDate ? l.startDate : `${l.startDate} to ${l.endDate}`, submitted: day(l.createdAt), daysWaiting: daysWaiting(l.createdAt, ctx.today) });
    }
  }
  if (otList) {
    for (const o of otList.filter((x) => x.status === 'pending')) {
      out.push({ type: 'overtime', id: o.id, userId: o.userId, name: o.employee.name, department: o.employee.department, what: `${o.hours} h overtime (${o.duration === 'full_day' ? 'full day' : 'half day'})${o.preferredCompensation ? `, preferring ${compensationLabel(o.preferredCompensation)}` : ''}`, dates: o.workDate, submitted: day(o.createdAt), daysWaiting: daysWaiting(o.createdAt, ctx.today) });
    }
  }
  if (regList) {
    const DAY_TYPE: Record<string, string> = { full_day: 'full day', half_day: 'half day', wfh: 'work from home', client_visit: 'client visit', office_visit: 'client visit', leave: 'leave' };
    for (const r of regList.filter((x) => x.status === 'pending')) {
      const ool = r.kind === 'out_of_location';
      if (ool ? !want('checkins', INSIGHT_ROUTE.ool) : !want('corrections', INSIGHT_ROUTE.correction)) continue;
      out.push({
        type: ool ? 'checkin' : 'correction', id: r.id ?? '', userId: r.userId, name: r.employee.name, department: r.employee.department, manager: r.manager || undefined,
        what: ool ? `Out-of-location check-in: ${r.outsideLocation?.reason ?? 'away'}${r.outsideLocation?.place ? `, ${r.outsideLocation.place}` : ''}` : `Attendance correction: mark as ${DAY_TYPE[r.requestedDayType ?? ''] ?? 'corrected'}`,
        dates: r.workDate, submitted: day(r.createdAt), daysWaiting: daysWaiting(r.createdAt, ctx.today),
      });
    }
  }
  if (claimList) {
    for (const c of claimList.filter((x) => x.status === 'pending')) {
      out.push({ type: 'claim', id: c.id, userId: c.userId, name: c.employee.name, department: c.employee.department, what: `${c.category} claim, ₹${Math.round(c.amount).toLocaleString('en-IN')}`, dates: c.expenseDate, submitted: day(c.createdAt), daysWaiting: daysWaiting(c.createdAt, ctx.today) });
    }
  }
  return out;
}

const TYPE_LABEL: Record<PendingRow['type'], string> = { leave: 'Leave', overtime: 'Overtime', correction: 'Correction', checkin: 'Check-in', claim: 'Claim' };

/** Each type's page, opened on its pending requests (the table's "See all in …"), on the same filters (filters.ts). */
const PENDING_PAGE: Record<PendingRow['type'], SuwiLink> = {
  leave: viewLink('Leave requests', 'leave', { status: 'Pending' }),
  overtime: viewLink('Overtime requests', 'overtime', { status: 'Pending' }),
  correction: viewLink('Attendance corrections', 'attendance', { status: 'Pending' }),
  checkin: viewLink('OOL check-ins', 'oolcheckins'),
  claim: viewLink('Reimbursements', 'reimbursements', { status: 'Pending' }),
};

/** The waiting pile as the panel's table, oldest first (at most 50 rows); one type's pile links to its page (a mix has the buttons). */
export function pendingTable(rows: PendingRow[], w: Where = NO_WHERE): SuwiTable {
  const types = [...new Set(rows.map((r) => r.type))];
  const chips = whereChips(w);
  return { title: `Waiting on a decision${chips.length ? ` · ${chips.join(', ')}` : ''}`, columns: ['Who', 'Type', 'What', 'Dates', 'Waiting'], rows: rows.slice(0, 50).map((r) => [r.name, TYPE_LABEL[r.type], r.what, r.dates, `${r.daysWaiting} d`]), ...(types.length === 1 ? { report: linkWhere(PENDING_PAGE[types[0]], w) } : {}) };
}

/** A pending row's fields for `where`: type matches the kind or the leave/claim type ("Casual"), date the request's own days. */
export const PENDING_FIELDS: Record<string, (r: PendingRow) => unknown> = {
  name: (r) => r.name, department: (r) => r.department, manager: (r) => r.manager, status: () => 'pending',
  type: (r) => [r.type, TYPE_LABEL[r.type], r.what.split(/[,:]/)[0]], what: (r) => r.what,
  date: (r) => { const [a, b] = r.dates.split(' to '); return [a, b ?? a]; },
  waiting: (r) => r.daysWaiting, submitted: (r) => r.submitted,
};

/** The tool's type names to the rows' own. */
const TYPE_OF: Record<string, PendingRow['type']> = { leave: 'leave', overtime: 'overtime', corrections: 'correction', checkins: 'checkin', claims: 'claim' };

/** Each list opened on its pending requests (the pages read `status`; OOL check-ins has no filter). */
export const REQUEST_LINKS: Record<string, SuwiLink> = {
  leave: viewLink('Open pending leave', 'leave', { status: 'Pending' }),
  overtime: viewLink('Open pending overtime', 'overtime', { status: 'Pending' }),
  corrections: viewLink('Open pending corrections', 'attendance', { status: 'Pending' }),
  checkins: { label: 'Open OOL check-ins', view: 'oolcheckins' },
  claims: viewLink('Open pending claims', 'reimbursements', { status: 'Pending' }),
};

defineTools({
  name: 'pending_requests',
  area: 'requests',
  label: (i) => `${i.type ? `Pending ${i.type === 'checkins' ? 'out-of-location check-ins' : i.type === 'corrections' ? 'attendance corrections' : String(i.type)}` : 'Everything waiting on a decision'}${i.where && typeof i.where === 'object' && Object.keys(i.where).length ? `, ${Object.entries(i.where as Record<string, unknown>).map(([k, v]) => `${k} ${Array.isArray(v) ? v.join('/') : typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(', ')}` : ''}`,
  description: `Pending requests waiting for a decision, company-wide, for one named person (where.name) or under one manager ("leave requests under Inderjeet", "pending leave of Inderjeet's team": where.manager, everyone below them unless where.includeIndirect is false): leave, overtime, attendance corrections, out-of-location check-ins (checkins) and reimbursement claims. For each: who, what, dates, days waiting. Optionally one type, or only those waiting at least N days. The table's link opens the page on the same filters. Use review_requests for what is overdue or safe to approve.${WHERE_NOTE}`,
  input_schema: { type: 'object', properties: { type: { type: 'string', enum: ['leave', 'overtime', 'corrections', 'checkins', 'claims'] }, minDaysWaiting: { type: 'number' }, limit: { type: 'number' }, ...WHERE_INPUT } },
  api: { method: 'GET', path: '/admin/leaves' },
  async run(ctx, i) {
    const type = str(i.type);
    const minWait = num(i.minDaysWaiting, 0, 0);
    // The company's waiting pile is read once and shared (orgData.ts: kept in memory, dropped on every
    // write that decides or makes a request), then narrowed to what this person's tabs allow.
    // When no copy is kept (just after a write), its own narrower read answers and the bundle refreshes behind it.
    const { keptOrgSuwiDataAsync, pendingFor } = await import('../orgData');
    const kind = type ? TYPE_OF[type] : null;
    let w = await readWhere(ctx, i);
    // A manager never reads the company-wide copy (it is narrowed by tabs, not by team): their own read is
    // limited to their team by the services, and their own requests are not theirs to decide.
    const all = teamScoped(ctx.user)
      ? (await pendingRows(ctx, type)).filter((x) => x.userId !== ctx.userId)
      : (await keptOrgSuwiDataAsync(ctx.org, ctx.today, ctx.userId))?.pending ?? (await pendingRows(ctx, type));
    const narrowed = applyWhere(pendingFor(ctx.user, all), w, PENDING_FIELDS, (x) => x.userId);
    w = narrowed.where;
    const rows = narrowed.rows.filter((x) => (!kind || x.type === kind) && x.daysWaiting >= minWait).sort((a, b) => b.daysWaiting - a.daysWaiting);
    const counts = rows.reduce<Record<string, number>>((m, x) => ({ ...m, [x.type]: (m[x.type] ?? 0) + 1 }), {});
    return {
      data: {
        ...(w.team ? { team: { of: w.team.name, userId: w.team.id, people: w.team.ids.size, showing: w.team.indirect ? 'everyone below them' : 'direct reports' } } : {}),
        ...(w.given ? { where: whereChips(w) } : {}), ...(narrowed.ignored.length ? { ignoredFilters: narrowed.ignored } : {}),
        total: rows.length, counts, oldest: rows[0] ?? null, rows: rows.slice(0, num(i.limit, 20, 1, 200)),
      },
      tables: rows.length ? [pendingTable(rows, w)] : undefined,
      // Filtered: OOL check-ins reads no filters, so its button is left out.
      links: Object.entries(REQUEST_LINKS).filter(([k]) => (!type || type === k) && !(w.given && k === 'checkins')).map(([, l]) => linkWhere(l, w)),
    };
  },
});
