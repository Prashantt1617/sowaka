// Applied candidates (company feature `appliedCandidates`): HR's list behind the apply link, and
// the public form's own two calls (no sign-in). Backend: routes/applicants.routes.ts.
import { ApiError, BASE_URL, api } from './http';

export type ApplicantStage = 'new' | 'contacted' | 'shortlisted' | 'rejected';

export type Applicant = {
  id: string; name: string; phone: string; email: string; role: string;
  /** Where the job post was ('' for the link on its own). */
  source: string; stage: ApplicantStage; note: string;
  /** When they applied (ISO). */
  at: string;
  /** A made-up candidate added for the demo. */
  sample?: boolean;
};

export type ApplicantsData = {
  /** The link HR pastes into job posts, without `?from=`. */
  link: string; slug: string; roles: string[]; sources: string[]; applicants: Applicant[];
};

export const listApplicants = () => api<{ data: ApplicantsData }>('/admin/applicants').then((r) => r.data);

export const countNewApplicants = () => api<{ data: { new: number } }>('/admin/applicants/count').then((r) => r.data.new);

export const patchApplicant = (id: string, change: { stage?: ApplicantStage; note?: string }) =>
  api<{ data: { applicant: Applicant } }>(`/admin/applicants/${encodeURIComponent(id)}`, { method: 'PATCH', body: change }).then((r) => r.data.applicant);

// —— The public form: a candidate is nobody's signed-in user, so no token goes with these. ——

export type ApplyForm = { company: string; roles: string[] };
export type ApplyFieldErrors = Partial<Record<'name' | 'phone' | 'email', string>>;

export class ApplyError extends ApiError {
  errors?: ApplyFieldErrors;
}

async function open<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, init);
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const error = new ApplyError(res.status, (data.message as string) || 'Something went wrong. Please try again.');
    if (data.errors && typeof data.errors === 'object') error.errors = data.errors as ApplyFieldErrors;
    throw error;
  }
  return data as T;
}

export const getApplyForm = (company: string) =>
  open<{ data: ApplyForm }>(`/apply/form?company=${encodeURIComponent(company)}`).then((r) => r.data);

export const sendApplication = (body: { company: string; name: string; phone: string; email: string; role: string; source: string; website: string }) =>
  open<{ data: { received: boolean } }>('/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.data);
