import { NextFunction, Request, Response, Router } from 'express';
import { companies } from '../config/db';
import { requireAuth } from '../middleware/auth.middleware';
import { requireDashboardAccess, requireDashboardTabs } from '../middleware/admin.middleware';
import {
  AppraisalError, approveTeam, fillForHead, getSettings, listCycles, moveToRelease, readCycle, remindHeads, saveBudget,
  saveMethod, saveRelease, saveSettings, scheduleRelease, sendBack, sendToHeads, setFinal, suggestBudgetSplit,
} from '../services/appraisals.service';

/**
 * Appraisals (Setup › Performance › Appraisal months and Performance › Appraisals): only where
 * `companies.features.appraisals` is true; every other company gets 403. Mounted at `/admin/appraisals`.
 * What each call does is in services/appraisals.service.ts. Which tabs may read and change them is in
 * models/dashboard-tabs.ts (the months go with Review cycle; a cycle shows pay, so it goes with payroll).
 */
export const appraisalsRouter = Router();

const TTL_MS = 30_000;
const kept = new Map<string, { at: number; on: boolean }>();

export async function appraisalsOn(org: string | undefined): Promise<boolean> {
  if (!org) return false;
  const k = kept.get(org);
  if (k && Date.now() - k.at < TTL_MS) return k.on;
  const company = await companies().findOne({ id: org }, { projection: { _id: 0, features: 1 } });
  const on = (company?.features as { appraisals?: boolean } | undefined)?.appraisals === true;
  kept.set(org, { at: Date.now(), on });
  return on;
}

async function requireAppraisals(req: Request, res: Response, next: NextFunction) {
  try {
    if (!(await appraisalsOn(req.auth?.user?.org))) return void res.status(403).json({ success: false, message: 'Appraisals are not switched on for your company' });
    next();
  } catch (error) {
    next(error);
  }
}

appraisalsRouter.use(requireAuth, requireDashboardAccess, requireDashboardTabs, requireAppraisals);

const orgOf = (req: Request) => String(req.auth?.user?.org ?? '');
const body = (req: Request) => (req.body ?? {}) as Record<string, unknown>;

/** Each route answers `{ success, data }`, or the service's own refusal with its status. */
const handle = (fn: (req: Request) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ success: true, data: await fn(req) });
  } catch (error) {
    if (error instanceof AppraisalError) return void res.status(error.status).json({ success: false, message: error.message });
    next(error);
  }
};

appraisalsRouter.get('/settings', handle((req) => getSettings(orgOf(req))));
appraisalsRouter.put('/settings', handle((req) => saveSettings(orgOf(req), body(req), req.auth?.user?.userId)));

appraisalsRouter.get('/cycles', handle((req) => listCycles(orgOf(req))));
appraisalsRouter.get('/cycles/:id', handle((req) => readCycle(orgOf(req), String(req.params.id))));
appraisalsRouter.put('/cycles/:id/budget', handle((req) => saveBudget(orgOf(req), String(req.params.id), body(req))));
appraisalsRouter.post('/cycles/:id/suggest-split', handle((req) => suggestBudgetSplit(orgOf(req), String(req.params.id))));
appraisalsRouter.put('/cycles/:id/teams/:team/method', handle((req) => saveMethod(orgOf(req), String(req.params.id), String(req.params.team), body(req))));
appraisalsRouter.post('/cycles/:id/send', handle((req) => sendToHeads(orgOf(req), String(req.params.id))));
appraisalsRouter.post('/cycles/:id/remind', handle((req) => remindHeads(orgOf(req), String(req.params.id), Array.isArray(body(req).teams) ? (body(req).teams as unknown[]).map(String) : [], req.auth?.user?.userId)));
appraisalsRouter.post('/cycles/:id/teams/:team/fill', handle((req) => fillForHead(orgOf(req), String(req.params.id), String(req.params.team))));
appraisalsRouter.put('/cycles/:id/teams/:team/final', handle((req) => setFinal(orgOf(req), String(req.params.id), String(req.params.team), body(req))));
appraisalsRouter.post('/cycles/:id/teams/:team/approve', handle((req) => approveTeam(orgOf(req), String(req.params.id), String(req.params.team))));
appraisalsRouter.post('/cycles/:id/teams/:team/send-back', handle((req) => sendBack(orgOf(req), String(req.params.id), String(req.params.team), String(body(req).note ?? ''))));
appraisalsRouter.post('/cycles/:id/to-release', handle((req) => moveToRelease(orgOf(req), String(req.params.id))));
appraisalsRouter.put('/cycles/:id/release', handle((req) => saveRelease(orgOf(req), String(req.params.id), body(req))));
appraisalsRouter.post('/cycles/:id/schedule', handle((req) => scheduleRelease(orgOf(req), String(req.params.id), true)));
appraisalsRouter.post('/cycles/:id/unschedule', handle((req) => scheduleRelease(orgOf(req), String(req.params.id), false)));
