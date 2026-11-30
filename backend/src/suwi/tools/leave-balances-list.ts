// Everyone's leave balances (Playbook: leave-used-up): the Leave balances page's own list (listLeaveBalances,
// GET /admin/leave-balances), which a manager's dashboard already limits to their team. Filters by leave type,
// department, location, template, and "used up" (nothing left) or "at most N left". Read only; one person's
// own balance with pending days is leave_balance, a change is prepare_set_leave_total.
import { listLeaveBalances } from '../../services/leaveBalanceImport.service';
import { defineTools, num, str } from '../tools';
import { norm } from './people';

defineTools({
  name: 'leave_balances_list',
  area: 'attendance',
  label: (i) => `Leave balances${i.type ? ` for ${i.type}` : ''}${i.usedUp ? ', used up' : ''}`,
  description: "Everyone's leave balance for a year from the Leave balances page (for ONE named person use leave_balance): per person and leave type, total, used and left. Filters: type (leave type key or name), usedUp true (nothing left), atMostLeft N, department, location, template (shift template), names. Use for 'who has no casual leave left', 'people with zero earned leave', 'who has less than 2 sick leaves'. Leave without pay and unlimited types have no balance and are left out of used-up lists. For one person's balance with pending days use leave_balance.",
  input_schema: {
    type: 'object',
    properties: {
      year: { type: 'number' }, type: { type: 'string' }, usedUp: { type: 'boolean' }, atMostLeft: { type: 'number' },
      department: { type: 'string' }, location: { type: 'string' }, template: { type: 'string' }, names: { type: 'array', items: { type: 'string' } },
      limit: { type: 'number' },
    },
  },
  api: { method: 'GET', path: '/admin/leave-balances' },
  async run(ctx, i) {
    const year = num(i.year, Number(ctx.today.slice(0, 4)), 2000, 2100);
    const list = await listLeaveBalances(ctx.userId, year);
    const want = norm(i.type);
    const type = want ? list.types.find((t: { key: string; name: string }) => norm(t.key) === want || norm(t.name) === want) ?? list.types.find((t: { name: string }) => norm(t.name).includes(want)) : null;
    if (want && !type) throw new Error(`No leave type called "${str(i.type)}". The types are: ${list.types.map((t: { name: string }) => t.name).join(', ') || 'none'}`);
    const max = i.usedUp === true ? 0 : i.atMostLeft !== undefined ? num(i.atMostLeft, NaN, 0, 366) : null;
    if (max !== null && !Number.isFinite(max)) throw new Error('atMostLeft must be a number');
    const has = (v: string, f: unknown) => !norm(f) || norm(v).includes(norm(f));
    const who = (Array.isArray(i.names) ? i.names : []).map((n) => norm(n)).filter(Boolean);
    const rows: { userId: string; name: string; department: string; template: string; type: string; total: number; used: number; left: number }[] = [];
    for (const p of list.people) {
      if (!has(p.department, i.department) || !has(p.location, i.location) || !has(p.template, i.template)) continue;
      if (who.length && !who.some((n) => norm(p.name).includes(n))) continue;
      for (const t of p.types as { key: string; name: string; total: number; used: number; remaining: number; unlimited?: true }[]) {
        if (type && t.key !== type.key) continue;
        // No balance to run out of: leave without pay, unlimited templates.
        if (max !== null && t.unlimited) continue;
        if (max !== null && t.remaining > max) continue;
        rows.push({ userId: p.userId, name: p.name, department: p.department, template: p.template, type: t.name, total: t.total, used: t.used, left: t.remaining });
      }
    }
    rows.sort((a, b) => a.left - b.left || a.name.localeCompare(b.name));
    const people = new Set(rows.map((r) => r.userId)).size;
    return {
      data: {
        year, type: type?.name ?? null, filter: max === 0 ? 'used up (nothing left)' : max !== null ? `at most ${max} left` : 'all',
        people, rows: rows.slice(0, num(i.limit, 25, 1, 300)),
        note: 'Used counts approved leave only (pending is not taken off). Monthly types show this month\'s figure.',
      },
      tables: rows.length ? [{ title: `Leave balances ${year}`, columns: ['Who', 'Department', 'Type', 'Total', 'Used', 'Left'], rows: rows.slice(0, 300).map((r) => [r.name, r.department || '—', r.type, r.total, r.used, r.left]), report: { label: 'Leave balances', view: 'leavebalances', ...(new Set(rows.map((r) => r.userId)).size === 1 ? { param: `q=${encodeURIComponent(rows[0].name)}` } : {}) } }] : undefined,
      links: [{ label: 'Open leave balances', view: 'leavebalances' }],
    };
  },
});
