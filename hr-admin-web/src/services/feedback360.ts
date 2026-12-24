// Setup › Performance › 360 feedback (company feature `feedback360`): who gives feedback and on what,
// each month's window and each quarter's goal dates. See backend routes/feedback360Admin.routes.ts and
// services/feedback360/setup.service.ts.
import { api } from './http';

export type F360GroupKey = 'manager' | 'team' | 'stakeholders' | 'collaborators';
export type F360Question = { id?: string; text: string };
export type F360Group = { key: F360GroupKey; on: boolean; weight: number; named: boolean; questions: F360Question[] };
export type F360Settings = {
  groups: F360Group[];
  minReplies: number | null;
  self: { on: boolean; questions: F360Question[] };
  showAnonymousReplies: boolean;
  voiceSeconds: number | null;
};
export type F360Window = { period: string; opensOn: string; closesOn: string; state: 'upcoming' | 'open' | 'closed'; replies: number };
export type F360Quarter = {
  quarter: string; label: string; startsOn: string; endsOn: string; opensOn: string; setBy: string; lookBackOpensOn: string;
  state: 'upcoming' | 'running' | 'ended'; goals: number;
};
export type F360Setup = { today: string; settings: F360Settings | null; windows: F360Window[]; quarters: F360Quarter[] };

export type F360PickedGroup = Exclude<F360GroupKey, 'manager'>;
export type F360Tally = { asked: number; replied: number };
export type F360Progress = {
  period: string; opensOn: string; closesOn: string; groups: F360PickedGroup[]; selfOn: boolean; managerOn: boolean;
  people: {
    userId: string; name: string; employeeId: string | null; department: string | null; manager: string | null;
    groups: Partial<Record<F360PickedGroup, F360Tally>>; self: boolean | null; managerReview: boolean | null;
  }[];
};

type R<T> = { data: T };
const enc = encodeURIComponent;
const BASE = '/admin/feedback360';

export const getF360Setup = () => api<R<F360Setup>>(`${BASE}/setup`).then((r) => r.data);
export const saveF360Settings = (s: F360Settings) => api<R<F360Setup>>(`${BASE}/settings`, { method: 'PUT', body: s }).then((r) => r.data);
export const saveF360Window = (period: string, body: { opensOn: string; closesOn: string }) => api<R<F360Setup>>(`${BASE}/windows/${enc(period)}`, { method: 'PUT', body }).then((r) => r.data);
export const deleteF360Window = (period: string) => api<R<F360Setup>>(`${BASE}/windows/${enc(period)}`, { method: 'DELETE' }).then((r) => r.data);
export const getF360Progress = (period: string) => api<R<F360Progress>>(`${BASE}/windows/${enc(period)}/progress`).then((r) => r.data);
export const saveF360Quarter = (quarter: string, body: { startsOn: string; endsOn: string; opensOn: string; setBy: string; lookBackOpensOn: string }) =>
  api<R<F360Setup>>(`${BASE}/quarters/${enc(quarter)}`, { method: 'PUT', body }).then((r) => r.data);
export const deleteF360Quarter = (quarter: string) => api<R<F360Setup>>(`${BASE}/quarters/${enc(quarter)}`, { method: 'DELETE' }).then((r) => r.data);

export type F360Card = { userId: string; name: string; initials: string; photoUrl: string | null; role: string | null };
export type F360ReviewerGroup = { key: F360PickedGroup; named: boolean; needed: number; picked: F360Card[]; auto: boolean; suggested: (F360Card & { reason: string })[] };
export type F360Reviewers = { subject: F360Card; window: { period: string; opensOn: string; closesOn: string; pickBy: string } | null; groups: F360ReviewerGroup[] };

export const getF360Reviewers = (userId: string) => api<R<F360Reviewers>>(`${BASE}/reviewers/${enc(userId)}`).then((r) => r.data);
export const saveF360Reviewers = (userId: string, groups: Partial<Record<F360PickedGroup, string[]>>) => api<R<F360Reviewers>>(`${BASE}/reviewers/${enc(userId)}`, { method: 'PUT', body: { groups } }).then((r) => r.data);
export const searchF360People = (q: string) => api<R<{ people: F360Card[] }>>(`${BASE}/people?q=${enc(q)}`).then((r) => r.data.people);
