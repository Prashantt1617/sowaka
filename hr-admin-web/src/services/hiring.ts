// Hiring (company feature `hiring`): HR's calls and the candidates' public pages.
// Backend: routes/hiring.routes.ts; record shapes: backend/src/shared/hiring.ts.
import { ApiError, BASE_URL, api, apiUpload, invalidateApiCache } from './http';
import type { Candidate as StoredCandidate, Opening as StoredOpening, Settings, Test } from '../../../backend/src/shared/hiring';

export type Opening = Omit<StoredOpening, 'org' | 'createdAt' | 'updatedAt'>;
export type Candidate = Omit<StoredCandidate, 'org' | 'createdAt' | 'updatedAt' | 'resumeKey' | 'test'> & {
  hasResume?: boolean;
  test?: (Omit<Test, 'fileKey'> & { hasFile?: boolean }) | null;
};
export type { Settings };
export type Person = { id: string; name: string };
export type HiringData = { company: string; careers: string; settings: Settings; people: Person[]; openings: Opening[]; candidates: Candidate[] };

export const readHiring = () => { invalidateApiCache(); return api<{ data: HiringData }>('/admin/hiring').then((r) => r.data); };
export const saveHiringSettings = (s: Partial<Settings>) => api<{ data: Settings }>('/admin/hiring/settings', { method: 'PUT', body: s }).then((r) => r.data);
export const saveOpening = (id: string | null, o: Partial<Opening>) =>
  api<{ data: Opening }>(id ? `/admin/hiring/openings/${encodeURIComponent(id)}` : '/admin/hiring/openings', { method: id ? 'PUT' : 'POST', body: o }).then((r) => r.data);
export const addCandidates = (candidates: Partial<Candidate>[]) =>
  api<{ data: { added: Candidate[] } }>('/admin/hiring/candidates', { method: 'POST', body: { candidates } }).then((r) => r.data.added);
export type CandidateChange = Partial<Candidate> & { id: string; addLog?: string[] };
export const patchCandidates = (candidates: CandidateChange[]) =>
  api<{ data: { candidates: Candidate[] } }>('/admin/hiring/candidates', { method: 'PATCH', body: { candidates } }).then((r) => r.data.candidates);
export const removeCandidates = (ids: string[]) => api<{ data: { removed: number } }>('/admin/hiring/candidates/remove', { method: 'POST', body: { ids } }).then((r) => r.data.removed);
export function uploadResume(id: string, file: File) {
  const form = new FormData();
  form.append('file', file, file.name);
  return apiUpload<{ data: { resume: string } }>(`/admin/hiring/candidates/${encodeURIComponent(id)}/resume`, form).then((r) => r.data);
}
export const fileUrl = (id: string, which: 'resume' | 'test-file') =>
  api<{ data: { url: string } }>(`/admin/hiring/candidates/${encodeURIComponent(id)}/${which}`).then((r) => r.data.url);

// —— The candidates' pages: no sign-in, so no token goes with these. ——

export class PublicError extends ApiError {
  errors?: Record<string, string>;
}
async function open<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, init);
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const error = new PublicError(res.status, (data.message as string) || 'Something went wrong. Please try again.');
    if (data.errors && typeof data.errors === 'object') error.errors = data.errors as Record<string, string>;
    throw error;
  }
  return (data as { data: T }).data;
}
const enc = encodeURIComponent;
export type CareersPage = { company: string; openings: Pick<Opening, 'id' | 'title' | 'dept' | 'loc' | 'type'>[] };
export type ApplyPage = { company: string; closed?: boolean; notice?: string; months?: number; opening?: Pick<Opening, 'id' | 'title' | 'loc' | 'type' | 'sum' | 'minx' | 'need' | 'jd' | 'ask' | 'qs'> };
export type InterviewPage = { company: string; name: string; role: string; r: string; mode: string; d: string; t: string; wait: boolean; slots: string[] };
export type TestPage = { company: string; name: string; role: string; n: string; b: string; by: string; got: string };

export const getCareers = (company: string) => open<CareersPage>(`/careers/${enc(company)}`);
export const getApplyPage = (company: string, opening: string) => open<ApplyPage>(`/careers/${enc(company)}/${enc(opening)}`);
export const sendApplication = (company: string, opening: string, form: FormData) => open<{ received: boolean; name: string }>(`/careers/${enc(company)}/${enc(opening)}`, { method: 'POST', body: form });
export const getInterviewPage = (token: string) => open<InterviewPage>(`/careers/interview/${enc(token)}`);
export const pickInterviewTime = (token: string, t: string) => open<InterviewPage>(`/careers/interview/${enc(token)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t }) });
export const getTestPage = (token: string) => open<TestPage>(`/careers/test/${enc(token)}`);
export const sendTestWork = (token: string, form: FormData) => open<TestPage>(`/careers/test/${enc(token)}`, { method: 'POST', body: form });
