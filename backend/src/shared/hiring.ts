/**
 * Hiring (features.hiring): the words, lists and record shapes the server and the dashboard share.
 * Openings are roles a company is hiring for; candidates are people who applied to one. Every date
 * is a day in India (YYYY-MM-DD) and every time is HH:MM, as HR reads them.
 */

export const STAGES = [['new', 'New'], ['short', 'Shortlisted'], ['test', 'Test'], ['iv', 'Interview'], ['offer', 'Offer'], ['hired', 'Hired'], ['no', 'Not a fit']] as const;
export type Stage = (typeof STAGES)[number][0];
export const STAGE_NAME: Record<Stage, string> = Object.fromEntries(STAGES) as Record<Stage, string>;
export const isStage = (v: unknown): v is Stage => STAGES.some((s) => s[0] === v);

/** Where an application came from. `?from=` on an apply link names one of the first six. */
export const SOURCES = [['naukri', 'Naukri'], ['linkedin', 'LinkedIn'], ['indeed', 'Indeed'], ['website', 'Company website'], ['whatsapp', 'WhatsApp'], ['referral', 'Referral'], ['walkin', 'Walk-in'], ['upload', 'Uploaded by HR']] as const;
export const LINK_SOURCES = SOURCES.slice(0, 6).map((s) => s[0]) as string[];
export const sourceName = (k: string): string => SOURCES.find((s) => s[0] === k)?.[1] ?? 'Apply link';

export const NOTICE = ['Immediate', '15 days', '30 days', '60 days', '90 days'] as const;
export const noticeDays = (t: string): number => (t === 'Immediate' ? 0 : parseInt(t, 10) || 0);

/** What the apply form asks for, besides name, phone and email. */
export const ASK = [['resume', 'Resume'], ['exp', 'Experience'], ['cur', 'Current CTC'], ['want', 'Expected CTC'], ['notice', 'Notice period'], ['city', 'City']] as const;
export const WHY = ['Skills do not match', 'Experience is too low', 'Salary expectation', 'Notice period too long', 'Could not be reached', 'Candidate said no'] as const;
export const VERDICTS = ['Strong yes', 'Yes', 'No', 'Strong no'] as const;
export const OPENING_STATUS = ['open', 'hold', 'closed'] as const;
export type OpeningStatus = (typeof OPENING_STATUS)[number];
export const JOB_TYPES = ['Full time', 'Part time', 'Contract', 'Internship'] as const;
export const MODES = ['Google Meet', 'Microsoft Teams', 'Phone call', 'In office'] as const;
export const TALK_WAYS = ['Phone call', 'In person', 'WhatsApp', 'Email'] as const;

/** What the ATS score counts, and how much (0 not counted … 3 counts a lot). */
export const FACTS = [['sk', 'Key skills'], ['exp', 'Experience'], ['ans', 'Must-have questions'], ['want', 'Expected CTC'], ['notice', 'Notice period']] as const;
export type Fact = (typeof FACTS)[number][0];

/** The messages HR sends at each step; words in curly brackets are filled in per candidate. */
export const MESSAGES = [['short', 'Shortlisted'], ['test', 'Test'], ['iv', 'Interview booked'], ['slot', 'Pick a time'], ['offer', 'Offer'], ['no', 'Not a fit']] as const;
export type MessageKind = (typeof MESSAGES)[number][0];

/** Skills a resume is searched for: each opening's own key skills, and these. */
export const KNOWN_SKILLS = ['Blender', 'Maya', 'Texturing', 'Lighting', 'Unreal Engine', 'Arnold', 'Compositing', 'B2B sales', 'Cold calling', 'CRM', 'Negotiation', 'React', 'TypeScript', 'CSS', 'Testing', 'REST APIs', 'Nuke', 'After Effects', 'Rotoscoping', 'Colour matching', 'Planning', 'Client handling', 'Jira', 'Budgeting', 'Recruitment', 'Onboarding', 'Payroll', 'Excel', 'JavaScript', 'SQL', 'Photoshop', 'Figma', 'Tally', 'GST', 'Houdini', 'ZBrush', 'Substance Painter', 'Python', 'Java', 'HTML', 'Node', 'AWS', 'Illustrator', 'Premiere Pro', 'Agile', 'Reporting', 'Copywriting', 'SEO'];

export interface Settings {
  /** How much each part counts in the ATS score. */
  w: Record<Fact, number>;
  /** Unsuccessful applications are deleted this many months after they were marked not a fit. */
  months: number;
  /** Shown above the apply form. */
  notice: string;
  tpl: Record<MessageKind, string>;
}

export interface Opening {
  id: string; org: string; title: string; dept: string;
  /** The hiring manager's name. */
  mgr: string;
  seats: number; opened: string; by: string; status: OpeningStatus;
  /** CTC range in lakh a year (0 = not set) and the least experience in years. */
  min: number; max: number; minx: number;
  loc: string; type: string;
  ask: string[];
  rounds: { n: string; who: string }[];
  /** What interviewers rate, 1 to 5. */
  skills: string[];
  /** Yes or no questions on the form, with the answer the role needs. */
  qs: { q: string; a: 'Yes' | 'No' }[];
  /** The key skills the job description asks for (the score looks for these in a resume). */
  need: string[];
  sum: string; jd: string;
  test: { n: string; b: string; days: number } | null;
  /** On the careers page. */
  site: boolean;
  createdAt: Date; updatedAt?: Date; sample?: boolean;
}

export interface Interview {
  id: string; r: string; who: string; d: string;
  /** '' while the candidate picks from `slots`. */
  t: string;
  mode: string;
  wait?: boolean; slots?: string[];
  fb?: { v: string; note: string; s?: Record<string, string> } | null;
  /** The candidate's own page for this interview (pick a time, or see the booking). */
  token: string;
}

export interface Test {
  n: string; b: string; d: string; by: string;
  got?: string; file?: string; fileKey?: string; link?: string;
  mark?: number; note?: string;
  token: string;
}

export interface Offer { ctc: number; doj: string; mgr: string; prob: string; d: string; sent?: boolean; ok?: string }
export interface Message { k: string; ch: string; t: string; d: string; in?: boolean }
export interface Talk { ch: string; d: string; t: string }
export interface LogLine { t: string; d: string }

export interface Candidate {
  id: string; org: string; op: string; name: string; phone: string; email: string; source: string;
  /** The day they applied. */
  at: string;
  stage: Stage;
  /** Not a fit: the stage they were at, why, and the day. */
  was?: Stage; why?: string; noAt?: string;
  /** Experience in years and CTC in lakh, or null when not given. */
  exp: number | null; cur: number | null; want: number | null;
  notice: string; city: string;
  /** Key skills found in the resume; null when there is no resume to read. */
  sk: string[] | null;
  ans: Record<string, string>;
  ref?: string;
  resume: string; resumeKey?: string;
  /** Which import added them (Undo, and the "Just added" filter). */
  batch?: string;
  notes: { t: string; d: string }[];
  log: LogLine[];
  iv: Interview[];
  test?: Test | null;
  offer?: Offer | null;
  msgs: Message[];
  talks: Talk[];
  createdAt: Date; updatedAt?: Date; sample?: boolean;
}

/** The fields a candidate's PATCH may set; the server cleans each one (sanitize.ts). */
export const CANDIDATE_FIELDS = ['op', 'name', 'phone', 'email', 'source', 'stage', 'was', 'why', 'noAt', 'exp', 'cur', 'want', 'notice', 'city', 'sk', 'ans', 'ref', 'notes', 'log', 'iv', 'test', 'offer', 'msgs', 'talks', 'batch'] as const;
export type CandidatePatch = Partial<Pick<Candidate, (typeof CANDIDATE_FIELDS)[number]>>;

const pad = (n: number) => String(n).padStart(2, '0');
/** Today, or `n` days from it, as a day in India. */
export function istDay(n = 0, now = new Date()): string {
  const d = new Date(now.getTime() + 5.5 * 3_600_000 + n * 86_400_000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
/** That day plus `n` months, kept inside the month (31 Jan + 1 month is 28 Feb). */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(Math.min(d, last))}`;
}
/** The day an unsuccessful application is deleted. */
export const deleteOn = (c: Pick<Candidate, 'noAt'>, months: number): string => addMonths(c.noAt || istDay(), months);

/** Fills {name}, {role}… in a message; a word with nothing to fill stays as it is. */
export function fillWords(t: string, words: Record<string, string>): string {
  return t.replace(/\{(\w+)\}/g, (x, k: string) => words[k] ?? x);
}

/** What a company starts with; it is saved with its settings on first use and edited under Setup › Hiring. */
export const STARTING_TEMPLATES: Record<MessageKind, string> = {
  short: 'Hi {name}, thank you for applying for the {role} role at {company}. We liked your profile and would like to take it forward. We will share your interview details soon.',
  test: 'Hi {name}, thank you for your interest in the {role} role. The next step is a short test, called {test}. Please send it in by {by}. You can open it here: {link}',
  iv: 'Hi {name}, your {round} for the {role} role is on {date} at {time} ({where}). You can see the details here: {link}',
  slot: 'Hi {name}, we would like to set up your {round} for the {role} role. Please pick a time that suits you: {link}',
  offer: 'Hi {name}, we are happy to offer you the {role} role at {company}. Your offer details are below. Please reply to this message to accept it, or if you have any questions.',
  no: 'Hi {name}, thank you for your interest in the {role} role and for the time you gave us. We will not be taking your application forward this time. We wish you the very best.',
};
