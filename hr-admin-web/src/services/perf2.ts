// The new Performance pages (company feature `performanceV2`): review templates and the reviews report.
import { api } from './http';

/** One review template, as the template editor holds it. */
export type Perf2Template = {
  key: string; n: string; c: string; desc: string; mods: string[]; fq: Record<string, string>; scale: string;
  kpis: [string, string, number][]; mgrEdit: boolean; gN: string; gW: string; selfWhat: string; ci?: string;
  potQ: string[]; potWho: string; upQ: string[]; upMin: string; r360: string[]; x360?: boolean;
};

/** What the reviews page shows (built per company by the seed; see backend routes/perf2.routes.ts). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Perf2Report = Record<string, any>;

export const listPerf2Templates = () =>
  api<{ data: { templates: Perf2Template[] } }>('/admin/perf2/templates').then((r) => r.data.templates);

export const savePerf2Template = (t: Perf2Template) =>
  api<{ data: Perf2Template }>(`/admin/perf2/templates/${encodeURIComponent(t.key)}`, { method: 'PUT', body: t }).then((r) => r.data);

export const getPerf2Report = () =>
  api<{ data: { report: Perf2Report | null; reminded: Record<string, string> } }>('/admin/perf2/report').then((r) => r.data);

/** Records that these people were reminded today (nothing is sent from the server). */
export const remindPerf2 = (names: string[], label: string, what: string) =>
  api<{ data: { reminded: number } }>('/admin/perf2/remind', { method: 'POST', body: { names, label, what } }).then((r) => r.data);
