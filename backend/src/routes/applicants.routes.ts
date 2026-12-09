import { randomBytes } from 'crypto';
import { NextFunction, Request, Response, Router } from 'express';
import { companies, getDb } from '../config/db';
import type { Company } from '../models/company.model';
import { requireAuth } from '../middleware/auth.middleware';
import { requireDashboardAccess, requireDashboardTabs } from '../middleware/admin.middleware';
import { isTeamScoped } from '../middleware/team-scope.middleware';
import { companyDisplayName } from '../services/lifecycle/emails';
import { LifecycleOfferError } from '../services/lifecycle/files';
import { rateLimit } from '../services/lifecycle/portalAuth';
import { env } from '../config/env';
import { clientIp } from './portal.routes';

/**
 * Applied candidates (Employee lifecycle › Applied candidates), tried at one company first:
 * only where `companies.features.appliedCandidates` is true. HR puts one apply link in every
 * job post; whoever fills its short form (name, phone, email, role) lands in HR's list, which
 * HR moves through four stages and keeps notes on.
 *
 * - `/apply/*` (public, no sign-in): the form's company name and roles, and the submission.
 *   The link is `https://<slug>.<product domain>/apply?from=<site>`; the page sends the slug.
 * - `/admin/applicants/*` (dashboard, with the Onboarding tab): the list, the count of new
 *   candidates for the sidebar, and a candidate's stage and note.
 * - `applicants`: one row per submission. `companies.applyForm` holds the link's slug and the
 *   roles the form offers (set by scripts/applied-candidates-demo-seed.cjs). Nothing is sent
 *   to anyone from here: no email, no notification.
 */
export const applyPublicRouter = Router();
export const applicantsAdminRouter = Router();

export const APPLICANT_STAGES = ['new', 'contacted', 'shortlisted', 'rejected'] as const;
export type ApplicantStage = (typeof APPLICANT_STAGES)[number];
/** Where a job post was placed (`?from=` on the link). Anything else counts as the direct link. */
export const APPLICANT_SOURCES = ['naukri', 'linkedin', 'indeed', 'website', 'whatsapp', 'referral'] as const;

export interface Applicant {
  id: string;
  org: string;
  name: string;
  /** Ten digits, without the country code. */
  phone: string;
  email: string;
  role: string;
  /** One of APPLICANT_SOURCES, or '' for the link without `?from=`. */
  source: string;
  stage: ApplicantStage;
  note?: string;
  createdAt: Date;
  updatedAt?: Date;
  updatedByUserId?: string;
  /** A made-up candidate added for the demo (the list says so). */
  sample?: boolean;
}

const col = () => getDb().collection<Applicant>('applicants');
let indexed: Promise<unknown> | null = null;
const ensureIndex = () => (indexed ??= col().createIndex({ org: 1, createdAt: -1 }).catch(() => { indexed = null; }));

type FormCompany = Pick<Company, 'id' | 'name' | 'profile' | 'features' | 'applyForm'>;
const PROJECTION = { _id: 0, id: 1, name: 1, profile: 1, features: 1, applyForm: 1 } as const;
const TTL_MS = 30_000;
const kept = new Map<string, { at: number; company: FormCompany | null }>();
/** For the check script: a switch flipped in the database shows on the next call. */
export function forgetApplyCompanies(): void { kept.clear(); }

const isOn = (company: FormCompany | null): company is FormCompany => company?.features?.appliedCandidates === true;

async function companyById(org: string | undefined): Promise<FormCompany | null> {
  if (!org) return null;
  const k = kept.get(`id:${org}`);
  if (k && Date.now() - k.at < TTL_MS) return k.company;
  const company = await companies().findOne({ id: org }, { projection: PROJECTION });
  kept.set(`id:${org}`, { at: Date.now(), company });
  return company;
}

/** The company an apply link belongs to: by the link's slug, or its own id. Only one with the feature on. */
async function companyBySlug(raw: unknown): Promise<FormCompany | null> {
  const slug = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!/^[a-z0-9-]{1,40}$/.test(slug)) return null;
  const k = kept.get(`slug:${slug}`);
  if (k && Date.now() - k.at < TTL_MS) return k.company;
  const found = await companies().findOne({ 'features.appliedCandidates': true, $or: [{ 'applyForm.slug': slug }, { id: slug }] }, { projection: PROJECTION });
  const company = isOn(found) ? found : null;
  if (kept.size > 500) kept.clear();
  kept.set(`slug:${slug}`, { at: Date.now(), company });
  return company;
}

const rolesOf = (company: FormCompany): string[] => (Array.isArray(company.applyForm?.roles) ? company.applyForm.roles.filter((r) => typeof r === 'string' && r.trim()).map((r) => r.trim()) : []);
const slugOf = (company: FormCompany): string => company.applyForm?.slug?.trim().toLowerCase() || company.id;
/** The link HR pastes into job posts. */
export const applyLinkOf = (company: FormCompany): string => `https://${slugOf(company)}.${env.dashboardDomain || 'getsowaka.com'}/apply`;

const fail = (res: Response, status: number, message: string) => res.status(status).json({ success: false, message });
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

// ─── The public form ────────────────────────────────────────────────────────

const NOT_OPEN = 'This page is not available. Please check the link in the job post.';
/** At most this many submissions from one address in ten minutes, and for one company in a day. */
const PER_IP = { max: 8, windowMs: 10 * 60_000 };
const PER_COMPANY_PER_DAY = 500;
/** The same details sent again within this long are one application (a double tap on Submit). */
const SAME_AGAIN_MS = 2 * 60_000;

const publicHandle = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.setHeader('Cache-Control', 'private, no-store');
    await fn(req, res);
  } catch (error) {
    if (error instanceof LifecycleOfferError) return void fail(res, error.statusCode, error.message);
    next(error);
  }
};

applyPublicRouter.get('/form', publicHandle(async (req, res) => {
  rateLimit('apply-form', clientIp(req), 120, 10 * 60_000);
  const company = await companyBySlug(req.query.company);
  if (!company) return void fail(res, 404, NOT_OPEN);
  res.json({ success: true, data: { company: companyDisplayName(company as Company, company.id), roles: rolesOf(company) } });
}));

export type ApplyErrors = Partial<Record<'name' | 'phone' | 'email', string>>;
/** The form's own checks, repeated here: a full name, an Indian mobile number, an email address. */
export function checkApplication(b: Record<string, unknown>): { name: string; phone: string; email: string; errors: ApplyErrors } {
  const name = str(b.name, 80), phone = str(b.phone, 20).replace(/\D/g, ''), email = str(b.email, 120).toLowerCase();
  const errors: ApplyErrors = {};
  if (name.length < 2) errors.name = 'Please enter your full name';
  if (!/^[6-9]\d{9}$/.test(phone)) errors.phone = 'Enter a 10-digit mobile number';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.email = 'Enter a valid email address';
  return { name, phone, email, errors };
}

applyPublicRouter.post('/', publicHandle(async (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const company = await companyBySlug(b.company);
  if (!company) return void fail(res, 404, NOT_OPEN);
  rateLimit('apply', clientIp(req), PER_IP.max, PER_IP.windowMs);
  const { name, phone, email, errors } = checkApplication(b);
  if (Object.keys(errors).length) return void res.status(400).json({ success: false, message: Object.values(errors)[0], errors });
  // A field people never see: only a script fills it. Thanked like anyone else, nothing kept.
  if (str(b.website, 200)) return void res.json({ success: true, data: { received: true } });
  const roles = rolesOf(company);
  const role = roles.find((r) => r === str(b.role, 80)) ?? '';
  const from = str(b.source, 20).toLowerCase();
  const source = (APPLICANT_SOURCES as readonly string[]).includes(from) ? from : '';
  await ensureIndex();
  const now = new Date();
  const again = await col().findOne({ org: company.id, phone, email, role, createdAt: { $gte: new Date(now.getTime() - SAME_AGAIN_MS) } }, { projection: { _id: 0, id: 1 } });
  if (again) return void res.json({ success: true, data: { received: true } });
  const today = await col().countDocuments({ org: company.id, createdAt: { $gte: new Date(now.getTime() - 24 * 3_600_000) } });
  if (today >= PER_COMPANY_PER_DAY) return void fail(res, 429, 'We are receiving a lot of applications right now. Please try again tomorrow.');
  await col().insertOne({ id: `ap_${randomBytes(9).toString('hex')}`, org: company.id, name, phone, email, role, source, stage: 'new', createdAt: now });
  res.json({ success: true, data: { received: true } });
}));

// ─── The dashboard ──────────────────────────────────────────────────────────

async function requireAppliedCandidates(req: Request, res: Response, next: NextFunction) {
  try {
    const company = await companyById(req.auth?.user?.org);
    if (!isOn(company)) return void fail(res, 403, 'Applied candidates is not switched on for your company');
    res.locals.applyCompany = company;
    next();
  } catch (error) {
    next(error);
  }
}

/** Candidates are HR's: not for a manager's own dashboard (one HR gave the Onboarding tab passes as HR). */
function hrOnly(req: Request, res: Response, next: NextFunction) {
  if (!isTeamScoped(req)) return next();
  fail(res, 403, 'Only HR can do this');
}

applicantsAdminRouter.use(requireAuth, requireDashboardAccess, hrOnly, requireDashboardTabs, requireAppliedCandidates);

const companyOf = (res: Response) => res.locals.applyCompany as FormCompany;
const view = (a: Applicant) => ({
  id: a.id, name: a.name, phone: a.phone, email: a.email, role: a.role, source: a.source, stage: a.stage, note: a.note ?? '',
  at: a.createdAt instanceof Date ? a.createdAt.toISOString() : String(a.createdAt), ...(a.sample ? { sample: true } : {}),
});
/** The newest this many; a company past it needs the list paged before it needs more rows on one page. */
const LIST_LIMIT = 2000;

applicantsAdminRouter.get('/', async (_req, res, next) => {
  try {
    const company = companyOf(res);
    const rows = await col().find({ org: company.id }, { projection: { _id: 0 } }).sort({ createdAt: -1 }).limit(LIST_LIMIT).toArray();
    res.json({ success: true, data: { link: applyLinkOf(company), slug: slugOf(company), roles: rolesOf(company), sources: APPLICANT_SOURCES, applicants: rows.map(view) } });
  } catch (error) {
    next(error);
  }
});

applicantsAdminRouter.get('/count', async (_req, res, next) => {
  try {
    res.json({ success: true, data: { new: await col().countDocuments({ org: companyOf(res).id, stage: 'new' }) } });
  } catch (error) {
    next(error);
  }
});

applicantsAdminRouter.patch('/:id', async (req, res, next) => {
  try {
    const org = companyOf(res).id, id = String(req.params.id ?? '');
    const b = (req.body ?? {}) as Record<string, unknown>;
    const set: Partial<Applicant> = {};
    if (b.stage !== undefined) {
      if (!(APPLICANT_STAGES as readonly string[]).includes(String(b.stage))) return void fail(res, 400, 'No such stage');
      set.stage = b.stage as ApplicantStage;
    }
    if (b.note !== undefined) set.note = typeof b.note === 'string' ? b.note.trim().slice(0, 2000) : '';
    if (!Object.keys(set).length) return void fail(res, 400, 'Nothing to change');
    const row = await col().findOneAndUpdate({ org, id }, { $set: { ...set, updatedAt: new Date(), updatedByUserId: req.auth?.user?.userId } }, { returnDocument: 'after', projection: { _id: 0 } });
    if (!row) return void fail(res, 404, 'No such candidate');
    res.json({ success: true, data: { applicant: view(row) } });
  } catch (error) {
    next(error);
  }
});
