// Who is on leave over some dates (18 Dec 2026, Convrse: "how many people are on leave this year end holidays" was
// answered from the pending pile alone, 10 of its 17 rows, because attendance has nothing for days still to come).
// Approved and pending leave overlapping the dates, past or future, for the company, a department or a manager's
// team: how many people, who, which days, and the busiest days. A manager's answer covers their own team only.
import { leaves, users } from '../../config/db';
import { policiesForPeople } from '../../services/shift.service';
import { subtreeOf } from '../../services/manager-scope';
import { defineTools, listTable, num, str, teamScoped, viewLink } from '../tools';
import { ACTIVE, isDate, niceDate, norm } from './team';

const DAY_MS = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const at = (s: string) => new Date(`${s}T00:00:00.000Z`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
type Person = { userId: string; name: string; department?: string; managerUserId?: string; org?: string };

defineTools({
  name: 'leave_on_dates',
  area: 'requests',
  label: (i) => `Who is on leave${isDate(i.from) ? ` ${niceDate(String(i.from))}${isDate(i.to) && i.to !== i.from ? ` to ${niceDate(String(i.to))}` : ''}` : ''}${i.department ? `, ${str(i.department, 40)}` : i.manager ? `, under ${str(i.manager, 40)}` : ''}`,
  description: 'Who is on leave over some dates, past or FUTURE ("who is on leave next week", "how many are off over Christmas / the year-end holidays", "anyone on leave on 31 Dec?"): approved and pending leave that overlaps the dates, for the company, a department or everyone under a manager. How many people, each person with their leave type, dates, days and whether it is approved or still pending, and the busiest days with how many are off. Use this, not attendance_summary, for any day still to come; for a range that is over, attendance_summary also has absences. Default: today only.',
  input_schema: {
    type: 'object',
    properties: {
      from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string', description: 'YYYY-MM-DD (the same as from for one day)' },
      status: { type: 'string', enum: ['both', 'approved', 'pending'], description: 'Default both' },
      department: { type: 'string' }, manager: { type: 'string', description: "Manager's name: everyone under them" },
      limit: { type: 'number' },
    },
  },
  api: { method: 'GET', path: '/admin/leaves' },
  async run(ctx, i) {
    let from = isDate(i.from) ? String(i.from) : ctx.today;
    let to = isDate(i.to) ? String(i.to) : from;
    if (to < from) [from, to] = [to, from];
    // At most a year: the busiest-day count walks every day of the range.
    if ((at(to).getTime() - at(from).getTime()) / DAY_MS > 366) to = iso(new Date(at(from).getTime() + 366 * DAY_MS));
    const status = str(i.status) === 'approved' || str(i.status) === 'pending' ? [str(i.status)] : ['approved', 'pending'];
    let people = await users().find({ org: ctx.org, ...ACTIVE } as never, { projection: { _id: 0, userId: 1, name: 1, department: 1, managerUserId: 1, org: 1 } }).toArray() as Person[];
    // A manager sees their own team only, as on their dashboard.
    if (teamScoped(ctx.user)) { const team = await subtreeOf(ctx.org, ctx.userId); people = people.filter((p) => team.has(p.userId)); }
    const dep = norm(i.department);
    if (dep) people = people.filter((p) => norm(p.department).includes(dep));
    let scope = dep ? `${str(i.department, 60)} department` : 'the whole company';
    if (str(i.manager)) {
      const team = await (await import('./people')).teamFilter(ctx, i.manager);
      if (team) { people = people.filter((p) => team.ids.has(p.userId) && p.userId !== ctx.userId); scope = `everyone under ${team.lead}`; }
    }
    if (teamScoped(ctx.user) && !str(i.manager) && !dep) scope = 'your team';
    const byId = new Map(people.map((p) => [p.userId, p]));
    const rows = byId.size ? await leaves().find(
      { userId: { $in: [...byId.keys()] }, status: { $in: status }, startDate: { $lte: at(to) }, endDate: { $gte: at(from) } } as never,
      { projection: { _id: 1, userId: 1, type: 1, startDate: 1, endDate: 1, days: 1, halfDay: 1, unpaid: 1, status: 1 } },
    ).sort({ startDate: 1 }).toArray() : [];
    // Each leave type's own name, from the people's templates (a type HR added has only a key on the leave).
    const policies = rows.length ? await policiesForPeople([...new Set(rows.map((r) => r.userId))].map((id) => byId.get(id)!)).catch(() => null) : null;
    const typeName = (userId: string, key: string) => policies?.get(userId)?.leave.types.find((t) => t.key === key)?.name ?? key.replace(/_/g, ' ');
    const list = rows.map((l) => {
      const p = byId.get(l.userId)!;
      const start = iso(l.startDate), end = iso(l.endDate);
      const a = start > from ? start : from, b = end < to ? end : to;
      const inRange = l.halfDay ? 0.5 : Math.round((at(b).getTime() - at(a).getTime()) / DAY_MS) + 1;
      return {
        userId: l.userId, name: p.name, department: p.department ?? '', type: `${typeName(l.userId, l.type)}${l.unpaid ? ' (unpaid)' : ''}${l.halfDay ? ' (half day)' : ''}`,
        dates: start === end ? niceDate(start) : `${niceDate(start)} to ${niceDate(end)}`, start, end, days: l.days ?? null, daysInRange: inRange, status: l.status as string,
      };
    });
    // How many are off each day, and the busiest days.
    const perDay = new Map<string, Set<string>>();
    for (let d = at(from); d <= at(to); d = new Date(d.getTime() + DAY_MS)) perDay.set(iso(d), new Set());
    for (const r of list) for (const [d, who] of perDay) if (d >= r.start && d <= r.end) who.add(r.userId);
    const busiest = [...perDay.entries()].filter(([, w]) => w.size).sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0])).slice(0, 3).map(([d, w]) => ({ date: niceDate(d), people: w.size }));
    const peopleOff = new Set(list.map((r) => r.userId));
    const approvedPeople = new Set(list.filter((r) => r.status === 'approved').map((r) => r.userId));
    const pendingPeople = new Set(list.filter((r) => r.status === 'pending').map((r) => r.userId));
    const limit = num(i.limit, 30, 1, 300);
    const range = from === to ? niceDate(from) : `${niceDate(from)} to ${niceDate(to)}`;
    const table = listTable(`On leave · ${range} · ${scope} (${plural(peopleOff.size, 'person', 'people')})`, list.slice(0, 300), [
      ['Who', (r) => r.name], ['Department', (r) => r.department || '—'], ['Leave', (r) => r.type], ['Dates', (r) => r.dates], ['Days in range', (r) => r.daysInRange], ['Status', (r) => (r.status === 'approved' ? 'Approved' : 'Pending')],
    ], viewLink('Leave requests', 'leave'));
    return {
      data: {
        from, to, scope, inScope: people.length, statuses: status,
        peopleOnLeave: peopleOff.size, approvedPeople: approvedPeople.size, pendingPeople: pendingPeople.size, leaves: list.length,
        ...(busiest.length ? { busiestDays: busiest } : {}),
        ...(perDay.size <= 16 ? { perDay: [...perDay.entries()].map(([d, w]) => ({ date: niceDate(d), people: w.size })) } : {}),
        rows: list.slice(0, limit).map(({ start, end, ...r }) => r),
        ...(list.length > limit ? { moreRows: list.length - limit } : {}),
        note: 'Leave counts calendar days in the range (a leave\'s own day count leaves out holidays). Pending leave is applied for and not decided yet. Week offs and holidays are not leave: for the holidays themselves see holiday_bank.',
      },
      ...(table ? { tables: [table] } : {}),
      links: [viewLink('Open leave requests', 'leave')],
    };
  },
});
