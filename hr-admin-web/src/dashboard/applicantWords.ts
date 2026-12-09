// Words the Applied candidates page and the apply form share: where a job post was placed,
// and the four stages a candidate moves through.
import type { ApplicantStage } from '../services/applicants';

/** `?from=` on the apply link, and what HR reads for it. */
export const SOURCE_LABEL: Record<string, string> = {
  naukri: 'Naukri', linkedin: 'LinkedIn', indeed: 'Indeed', website: 'Company website', whatsapp: 'WhatsApp', referral: 'Referral',
};
/** The link used on its own, with no `?from=`. */
export const DIRECT = 'Direct link';
export const sourceName = (key: string) => SOURCE_LABEL[key] ?? DIRECT;

export const STAGES: { key: ApplicantStage; label: string; dot: string }[] = [
  { key: 'new', label: 'New', dot: 'var(--p-blue)' },
  { key: 'contacted', label: 'Contacted', dot: 'var(--p-yellow)' },
  { key: 'shortlisted', label: 'Shortlisted', dot: 'var(--p-green)' },
  { key: 'rejected', label: 'Not a fit', dot: 'var(--ink-4)' },
];
