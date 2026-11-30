// Out-of-location punches in a period (Playbook: ool-checkins-list): the OOL check-ins page's own list
// (listOutOfLocationForAdmin, GET /admin/out-of-location?from&to), which a manager's dashboard already limits
// to their team. Each punch taken away from every office: who, day, how far and from which office, the reason
// given, and whether it was accepted, is waiting or was declined. Never the map position itself. Read only;
// deciding the waiting ones is prepare_decide_checkins.
import { listOutOfLocationForAdmin } from '../../services/attendance.service';
import { defineTools, dmy, num, str, teamScoped } from '../tools';
import { norm } from './people';

const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const ist = (iso: string) => new Date(Date.parse(iso) + 5.5 * 3_600_000).toISOString().slice(11, 16);
const STATUS = ['approved', 'pending', 'declined'];

defineTools({
  name: 'ool_checkins',
  area: 'attendance',
  label: (i) => `Out-of-location punches${i.from ? ` from ${i.from}` : ''}${i.to ? ` to ${i.to}` : ''}`,
  description: "Punches taken outside every office (the OOL check-ins page) in a date range (default this month): who, the day and time, how far from which office, the reason they gave, and the status (approved = counted, pending = waiting on a decision, declined). Filters: status, names, department. Use for 'who punched from outside this week', 'how many out-of-location punches did Riya have'. To decide the waiting ones use prepare_decide_checkins.",
  input_schema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, status: { type: 'string', enum: STATUS }, names: { type: 'array', items: { type: 'string' } }, department: { type: 'string' }, limit: { type: 'number' } } },
  api: { method: 'GET', path: '/admin/out-of-location' },
  async run(ctx, i) {
    const from = isDay(i.from) ? i.from : `${ctx.today.slice(0, 7)}-01`;
    const to = isDay(i.to) ? i.to : ctx.today;
    const status = str(i.status);
    if (status && !STATUS.includes(status)) throw new Error(`status is one of ${STATUS.join(', ')}`);
    const who = (Array.isArray(i.names) ? i.names : []).map((n) => norm(n)).filter(Boolean);
    const all = await listOutOfLocationForAdmin(ctx.userId, from, to);
    const rows = all
      .filter((r) => !status || r.status === status)
      .filter((r) => !who.length || who.some((n) => norm(r.name).includes(n)))
      .filter((r) => !norm(i.department) || norm(r.department).includes(norm(i.department)))
      .filter((r) => !teamScoped(ctx.user) || r.userId !== ctx.userId);
    const byPerson = rows.reduce<Record<string, number>>((m, r) => ({ ...m, [r.name]: (m[r.name] ?? 0) + 1 }), {});
    const byStatus = rows.reduce<Record<string, number>>((m, r) => ({ ...m, [r.status]: (m[r.status] ?? 0) + 1 }), {});
    const view = rows.map((r) => ({ name: r.name, department: r.department, day: r.workDate, time: ist(r.at), punch: r.punchType, place: r.place, reason: r.reason, status: r.status }));
    return {
      data: { from, to, total: rows.length, byStatus, byPerson, rows: view.slice(0, num(i.limit, 20, 1, 200)) },
      tables: rows.length ? [{ title: 'Out-of-location punches', columns: ['Who', 'Day', 'Time', 'Where', 'Reason', 'Status'], rows: view.slice(0, 300).map((r) => [r.name, dmy(r.day), r.time, r.place, r.reason, r.status]), report: { label: 'OOL check-ins', view: 'oolcheckins' } }] : undefined,
      links: [{ label: 'Open OOL check-ins', view: 'oolcheckins' }],
    };
  },
});
