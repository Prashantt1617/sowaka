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
export type ViewFilters = { from?: string; to?: string; month?: string; date?: string; dept?: string; status?: string; q?: string };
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
  return { from: day(out.from), to: day(out.to), date: day(out.date), month: month(out.month), dept: text(out.dept), status: text(out.status), q: text(out.q) };
}
