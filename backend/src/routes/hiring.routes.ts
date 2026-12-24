import { NextFunction, Request, Response, Router } from 'express';
import multer from 'multer';
import { requireAuth } from '../middleware/auth.middleware';
import { requireDashboardAccess, requireDashboardTabs } from '../middleware/admin.middleware';
import { isTeamScoped } from '../middleware/team-scope.middleware';
import { LifecycleOfferError, MULTER_FILE_LIMIT, UTF8_FILE_NAMES } from '../services/lifecycle/files';
import { rateLimit } from '../services/lifecycle/portalAuth';
import { clientIp } from './portal.routes';
import {
  HiringError, addCandidates, apply, applyForm, careersPage, fileLink, hiringCompany, interviewPage, patchCandidates, pickTime, readAll,
  removeCandidates, saveOpening, saveResume, saveSettings, sendTest, testPage,
} from '../services/hiring.service';

/**
 * Hiring (features.hiring). What each call does is in services/hiring.service.ts.
 *
 * - `/admin/hiring/*` (dashboard, with the Onboarding tab, HR only): everything in one read, the
 *   settings, openings, and candidates added, changed (a cleaned patch per candidate) or removed,
 *   plus resume files and links to the files candidates sent.
 * - `/careers/*` (public, no sign-in): the careers page and each opening's apply form, named by the
 *   company's slug; one interview's page and one test's page, named by a random token.
 */
export const hiringAdminRouter = Router();
export const careersPublicRouter = Router();

const fail = (res: Response, status: number, message: string, errors?: unknown) => res.status(status).json({ success: false, message, ...(errors ? { errors } : {}) });

const handle = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ success: true, data: await fn(req, res) });
  } catch (error) {
    if (error instanceof HiringError || error instanceof LifecycleOfferError) {
      const status = error instanceof HiringError ? error.status : error.statusCode;
      return void fail(res, status, error.message, (error as { errors?: unknown }).errors);
    }
    next(error);
  }
};

const oneFile = multer({ storage: multer.memoryStorage(), limits: { fileSize: MULTER_FILE_LIMIT, files: 1 }, ...UTF8_FILE_NAMES }).single('file');
const withFile = (req: Request, res: Response, next: NextFunction) => oneFile(req, res, (error) => {
  if (error) return void fail(res, 400, 'A file can be up to 10 MB');
  next();
});

// ─── The dashboard ──────────────────────────────────────────────────────────

async function requireHiring(req: Request, res: Response, next: NextFunction) {
  try {
    const company = await hiringCompany(req.auth?.user?.org);
    if (!company) return void fail(res, 403, 'Hiring is not switched on for your company');
    res.locals.hiringCompany = company;
    next();
  } catch (error) {
    next(error);
  }
}
/** Candidates are HR's: not for a manager's own dashboard. */
function hrOnly(req: Request, res: Response, next: NextFunction) {
  if (!isTeamScoped(req)) return next();
  fail(res, 403, 'Only HR can do this');
}

hiringAdminRouter.use(requireAuth, requireDashboardAccess, hrOnly, requireDashboardTabs, requireHiring);
const co = (res: Response) => res.locals.hiringCompany as NonNullable<Awaited<ReturnType<typeof hiringCompany>>>;
const body = (req: Request) => (req.body ?? {}) as Record<string, unknown>;

hiringAdminRouter.get('/', handle((_req, res) => readAll(co(res))));
hiringAdminRouter.put('/settings', handle((req, res) => saveSettings(co(res), body(req))));
hiringAdminRouter.post('/openings', handle((req, res) => saveOpening(co(res), null, body(req))));
hiringAdminRouter.put('/openings/:id', handle((req, res) => saveOpening(co(res), String(req.params.id), body(req))));
hiringAdminRouter.post('/candidates', handle((req, res) => addCandidates(co(res), body(req).candidates as unknown[])));
hiringAdminRouter.patch('/candidates', handle((req, res) => patchCandidates(co(res), body(req).candidates as unknown[])));
hiringAdminRouter.post('/candidates/remove', handle((req, res) => removeCandidates(co(res), body(req).ids)));
hiringAdminRouter.post('/candidates/:id/resume', withFile, handle((req, res) => saveResume(co(res), String(req.params.id), req.file)));
hiringAdminRouter.get('/candidates/:id/resume', handle((req, res) => fileLink(co(res), String(req.params.id), 'resume')));
hiringAdminRouter.get('/candidates/:id/test-file', handle((req, res) => fileLink(co(res), String(req.params.id), 'test')));

// ─── The candidates' pages ──────────────────────────────────────────────────

const open = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'private, no-store');
  return handle(fn)(req, res, next);
};
const reads = (req: Request) => rateLimit('careers-read', clientIp(req), 240, 10 * 60_000);
const writes = (req: Request) => rateLimit('careers-send', clientIp(req), 10, 10 * 60_000);

careersPublicRouter.get('/interview/:token', open(async (req) => { reads(req); return interviewPage(String(req.params.token)); }));
careersPublicRouter.post('/interview/:token', open(async (req) => { writes(req); return pickTime(String(req.params.token), body(req).t); }));
careersPublicRouter.get('/test/:token', open(async (req) => { reads(req); return testPage(String(req.params.token)); }));
careersPublicRouter.post('/test/:token', withFile, open(async (req) => { writes(req); return sendTest(String(req.params.token), body(req), req.file); }));
careersPublicRouter.get('/:company', open(async (req) => { reads(req); return careersPage(req.params.company); }));
careersPublicRouter.get('/:company/:opening', open(async (req) => { reads(req); return applyForm(req.params.company, String(req.params.opening)); }));
careersPublicRouter.post('/:company/:opening', withFile, open(async (req) => { writes(req); return apply(req.params.company, String(req.params.opening), body(req), req.file); }));
