// Filters a Suwi link opens a list page on, beyond the page's own (backend/src/suwi/filters.ts): a
// manager's team (mgr + mgrName: everyone below them) and any field as `f.<field>=<value>` (a list as
// a,b; a range as a..b). Each page says which of its row properties each field reads (a small map
// below); a field a page doesn't have is ignored. They sit in the store for the page the link opened,
// shown as removable chips, and narrow the page's base set so its tiles and counts follow.
import type { Correction, Emp, Leave, Overtime, Reimb } from './seed';

export type LinkTeam = { id: string; name: string };
export type LinkFilterState = { view: string; fields: Record<string, string>; team: LinkTeam | null };

type FieldMap<T> = Record<string, (r: T) => unknown>;

/** Leave requests. */
export const LEAVE_FIELDS: FieldMap<Leave> = {
  name: (r) => r.name, department: (r) => r.team, type: (r) => r.type, status: (r) => r.status, manager: (r) => r.manager, days: (r) => r.dayN,
};
/** Overtime requests. */
export const OT_FIELDS: FieldMap<Overtime> = {
  name: (r) => r.name, department: (r) => r.team, status: (r) => r.status, manager: (r) => r.manager, type: (r) => r.duration,
};
/** Attendance corrections. */
export const CORR_FIELDS: FieldMap<Correction> = {
  name: (r) => r.name, employeeId: (r) => r.employeeCode, department: (r) => r.team, status: (r) => r.status, manager: (r) => r.manager,
  type: (r) => [r.askedFor, r.dayType, r.kind],
};
/** Reimbursements. */
export const RB_FIELDS: FieldMap<Reimb> = {
  name: (r) => r.name, department: (r) => r.team, type: (r) => r.type, status: (r) => r.status, manager: (r) => r.manager, amount: (r) => r.amountN,
};
/** Employees. */
export const EMP_FIELDS: FieldMap<Emp> = {
  name: (r) => r.name, employeeId: (r) => r.employeeId, department: (r) => r.team, designation: (r) => r.role, location: (r) => [r.location, r.branch],
  employeeType: (r) => r.empType, type: (r) => r.empType, manager: (r) => r.manager, gender: (r) => r.gender,
};

const norm = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z0-9.]+/g, ' ').trim();

/** One row value against a link value: "a,b" is any of them, "a..b" a range (numbers or dates), else text that contains it. */
function fitsValue(v: unknown, want: string): boolean {
  if (Array.isArray(v)) return v.some((x) => fitsValue(x, want));
  if (want.includes(',')) return want.split(',').some((w) => w.trim() && fitsValue(v, w.trim()));
  const range = /^(.*)\.\.(.*)$/.exec(want);
  if (range) {
    const [lo, hi] = [range[1].trim(), range[2].trim()];
    const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[^\d.-]/g, ''));
    if ((lo === '' || !Number.isNaN(Number(lo))) && (hi === '' || !Number.isNaN(Number(hi))) && Number.isFinite(n) && String(v ?? '') !== '') {
      return (lo === '' || n >= Number(lo)) && (hi === '' || n <= Number(hi));
    }
    const s = String(v ?? '').slice(0, 10);
    return Boolean(s) && (lo === '' || s >= lo) && (hi === '' || s <= hi);
  }
  const w = norm(want); const h = norm(v);
  return Boolean(w) && (h === w || h.includes(w));
}

/**
 * The predicate a page adds to its base filter: the link's fields this page has, and the team (by the
 * row's userId). Always true when no link filters are on this page.
 */
export function linkFit<T>(lf: LinkFilterState | null, view: string, map: FieldMap<T>, teamIds: Set<string> | null, userIdOf: (r: T) => string | undefined): (r: T) => boolean {
  if (!lf || lf.view !== view) return () => true;
  const fields = Object.entries(lf.fields).filter(([k]) => map[k]);
  const team = lf.team ? teamIds : null;
  return (r) => (!team || team.has(userIdOf(r) ?? '')) && fields.every(([k, v]) => fitsValue(map[k](r), v));
}

/** The chips a page shows: the team first, then each field this page reads. */
export function linkChips(lf: LinkFilterState | null, view: string, map: Record<string, unknown>): { key: string; label: string }[] {
  if (!lf || lf.view !== view) return [];
  const word = (k: string) => `${k[0].toUpperCase()}${k.slice(1).replace(/([A-Z])/g, ' $1').toLowerCase()}`;
  const show = (v: string) => (/\.\./.test(v) ? v.replace('..', '–') : v.split(',').join(', '));
  return [
    ...(lf.team ? [{ key: 'mgr', label: `Team of ${lf.team.name}` }] : []),
    ...Object.entries(lf.fields).filter(([k]) => map[k]).map(([k, v]) => ({ key: k, label: `${word(k)}: ${show(v)}` })),
  ];
}

/** Everyone below a manager (direct and indirect, the manager left out), from the employees' manager chain. */
export function subtreeIds(emps: Emp[], managerId: string): Set<string> {
  const under = new Map<string, string[]>();
  for (const e of emps) if (e.managerId) under.set(e.managerId, [...(under.get(e.managerId) ?? []), e.id]);
  const out = new Set<string>();
  const queue = [managerId];
  while (queue.length) for (const id of under.get(queue.shift()!) ?? []) if (!out.has(id) && id !== managerId) { out.add(id); queue.push(id); }
  return out;
}
