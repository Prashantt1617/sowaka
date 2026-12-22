// Appraisals (company feature `appraisals`): appraisal months and running a cycle. See backend
// routes/appraisals.routes.ts and services/appraisals.service.ts.
import { api } from './http';
import type { AppraisalMethod, CycleStage, TeamMethod, TeamStatus } from '../../../backend/src/shared/appraisals';

export type AppraisalSettings = { sameEveryYear: boolean; months: string[]; byFy: Record<string, string[]>; teams: { team: string; months: string[] }[] };

export type CyclePerson = {
  userId: string; name: string; designation: string; score: number; ctcPaise: number;
  /** What the team's method gives. */
  suggested: number | null;
  /** The head's recommendation. */
  rec: number | null;
  /** HR's final % (the head's, unless HR changed it). */
  final: number | null;
  edited: { pct: number; reason: string; from: number | null } | null;
};

export type CycleTeamView = {
  team: string; head: { userId: string; name: string }; budgetPaise: number; ctcPaise: number;
  method: TeamMethod; bellAllowed: boolean; status: TeamStatus; recsBy: 'head' | 'hr' | null; sentBackNote: string | null; reminded: boolean;
  people: CyclePerson[]; recommendedPaise: number | null; finalPaise: number | null;
};

export type CycleView = {
  id: string; label: string; stage: CycleStage; sentAt: string | null;
  dates: { effectiveFrom: string; effectiveLabel: string; effectiveShort: string; budgetBy: string; recommend: string; review: string; reviewBy: string; seeAt: string; joinedBefore: string };
  companyBudgetPaise: number; givenPaise: number; teams: CycleTeamView[];
  release: { letter: string; seeAt: string; headsSee: boolean; scheduledAt?: string };
};

type R<T> = { data: T };
const enc = encodeURIComponent;
const base = (id: string) => `/admin/appraisals/cycles/${enc(id)}`;

export const getAppraisalSettings = () => api<R<{ settings: AppraisalSettings | null; teams: string[] }>>('/admin/appraisals/settings').then((r) => r.data);
export const saveAppraisalSettings = (s: AppraisalSettings) => api<R<AppraisalSettings>>('/admin/appraisals/settings', { method: 'PUT', body: s }).then((r) => r.data);

export const listCycles = () => api<R<{ id: string; label: string; stage: CycleStage }[]>>('/admin/appraisals/cycles').then((r) => r.data);
export const getCycle = (id: string) => api<R<CycleView>>(base(id)).then((r) => r.data);
export const saveBudget = (id: string, body: { companyBudgetPaise?: number; teams?: { team: string; budgetPaise: number }[] }) =>
  api<R<CycleView>>(`${base(id)}/budget`, { method: 'PUT', body }).then((r) => r.data);
export const suggestSplit = (id: string) => api<R<CycleView>>(`${base(id)}/suggest-split`, { method: 'POST' }).then((r) => r.data);
export const saveMethod = (id: string, team: string, m: TeamMethod) => api<R<CycleView>>(`${base(id)}/teams/${enc(team)}/method`, { method: 'PUT', body: m }).then((r) => r.data);
export const sendToHeads = (id: string) => api<R<CycleView>>(`${base(id)}/send`, { method: 'POST' }).then((r) => r.data);
export const remindHeads = (id: string, teams: string[]) => api<R<CycleView>>(`${base(id)}/remind`, { method: 'POST', body: { teams } }).then((r) => r.data);
export const fillForHead = (id: string, team: string) => api<R<CycleView>>(`${base(id)}/teams/${enc(team)}/fill`, { method: 'POST' }).then((r) => r.data);
export const setFinal = (id: string, team: string, userId: string, pct: number, reason: string) =>
  api<R<CycleView>>(`${base(id)}/teams/${enc(team)}/final`, { method: 'PUT', body: { userId, pct, reason } }).then((r) => r.data);
export const approveTeam = (id: string, team: string) => api<R<CycleView>>(`${base(id)}/teams/${enc(team)}/approve`, { method: 'POST' }).then((r) => r.data);
export const sendBack = (id: string, team: string, note: string) => api<R<CycleView>>(`${base(id)}/teams/${enc(team)}/send-back`, { method: 'POST', body: { note } }).then((r) => r.data);
export const moveToRelease = (id: string) => api<R<CycleView>>(`${base(id)}/to-release`, { method: 'POST' }).then((r) => r.data);
export const saveRelease = (id: string, body: { letter?: string; seeAt?: string; headsSee?: boolean }) => api<R<CycleView>>(`${base(id)}/release`, { method: 'PUT', body }).then((r) => r.data);
export const scheduleRelease = (id: string, on: boolean) => api<R<CycleView>>(`${base(id)}/${on ? 'schedule' : 'unschedule'}`, { method: 'POST' }).then((r) => r.data);

export type { AppraisalMethod, CycleStage, TeamMethod, TeamStatus };
