// A dashboard page's own address: its name in the #fragment, then what it is
// about (`#preboarding/<journeyId>`), so a page about one thing opens directly,
// in a new tab too.
import type { View } from './theme';

/** The #fragment for a page and what it is about. */
export const viewHash = (v: View, param = '') => (param ? `${v}/${encodeURIComponent(param)}` : v);

/**
 * Filters a link opens a page on (Suwi's "Attendance report, 1–30 Nov" button): the param as
 * `key=value&key=value`. A page reads the keys it understands and ignores the rest; a param
 * with no `=` (a journey id) is not filters at all, so it reads as none.
 */
export type ViewFilters = {
  from?: string; to?: string; month?: string; date?: string; dept?: string; status?: string; q?: string;
  /** A manager's team (their userId and name): the request pages and Employees show everyone below them. */
  mgr?: string; mgrName?: string;
  /** Employees only: open this person's profile, on this tab (`#employees/profile=<userId>&tab=salary`); its calendar on `month`. */
  profile?: string; tab?: string;
  /** The profile section to scroll to and light up (`focus=bank`). */
  focus?: string;
  /** Any other field as `f.<field>=<value>` (linkFilters.ts); each page reads the ones it has. */
  extra?: Record<string, string>;
};
export function viewFilters(param: string): ViewFilters {
  if (!param || !param.includes('=')) return {};
  const out: Record<string, string> = {};
  for (const part of param.split('&')) {
    const at = part.indexOf('=');
    if (at <= 0) continue;
    try { out[part.slice(0, at)] = decodeURIComponent(part.slice(at + 1)); } catch { /* a broken value is left out */ }
  }
  const day = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
  const month = (v?: string) => (v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? v : undefined);
  const text = (v?: string) => (v && v.trim() ? v.trim().slice(0, 120) : undefined);
  const extra: Record<string, string> = {};
  for (const [k, v] of Object.entries(out)) if (k.startsWith('f.') && k.length > 2 && text(v)) extra[k.slice(2)] = text(v)!;
  return {
    from: day(out.from), to: day(out.to), date: day(out.date), month: month(out.month), dept: text(out.dept), status: text(out.status), q: text(out.q),
    mgr: text(out.mgr), mgrName: text(out.mgrName), profile: text(out.profile), tab: text(out.tab), focus: text(out.focus), extra: Object.keys(extra).length ? extra : undefined,
  };
}

/** The address of one person's profile on a tab, to open in a new browser tab (a payroll check's fix). */
export const profileHref = (userId: string, tab?: string, month?: string, focus?: string) =>
  `${window.location.pathname}${window.location.search}#${viewHash('employees', `profile=${encodeURIComponent(userId)}${tab ? `&tab=${encodeURIComponent(tab)}` : ''}${month ? `&month=${month}` : ''}${focus ? `&focus=${encodeURIComponent(focus)}` : ''}`)}`;
