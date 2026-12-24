import { NextFunction, Request, Response, Router } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import { requireDashboardAccess, requireDashboardTabs } from '../middleware/admin.middleware';
import { GrowError } from '../services/feedback360/people';
import { feedback360On } from '../services/feedback360/received.service';
import { deleteQuarter, deleteWindow, getSetup, saveQuarter, saveSettings, saveWindow, windowProgress } from '../services/feedback360/setup.service';
import { reviewersFor, saveReviewers, searchPeople } from '../services/feedback360/manage.service';
import type { User } from '../models/user.model';

/**
 * Setup › Performance › 360 feedback: only where `companies.features.feedback360` is true; every other
 * company gets 403. Mounted at `/admin/feedback360`. What each call does is in
 * services/feedback360/setup.service.ts; which tabs may read and change it is in models/dashboard-tabs.ts
 * (it goes with Review cycle).
 */
export const feedback360AdminRouter = Router();

async function requireFeedback360(req: Request, res: Response, next: NextFunction) {
  try {
    if (!(await feedback360On(req.auth?.user?.org))) return void res.status(403).json({ success: false, message: '360 feedback is not switched on for your company' });
    next();
  } catch (error) {
    next(error);
  }
}

feedback360AdminRouter.use(requireAuth, requireDashboardAccess, requireDashboardTabs, requireFeedback360);

const orgOf = (req: Request) => String(req.auth?.user?.org ?? '');
const body = (req: Request) => (req.body ?? {}) as Record<string, unknown>;

const handle = (fn: (req: Request) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ success: true, data: await fn(req) });
  } catch (error) {
    if (error instanceof GrowError) return void res.status(error.statusCode).json({ success: false, message: error.message });
    next(error);
  }
};

feedback360AdminRouter.get('/setup', handle((req) => getSetup(orgOf(req))));
feedback360AdminRouter.put('/settings', handle((req) => saveSettings(orgOf(req), body(req), req.auth?.user?.userId)));
feedback360AdminRouter.put('/windows/:period', handle((req) => saveWindow(orgOf(req), String(req.params.period), body(req))));
feedback360AdminRouter.delete('/windows/:period', handle((req) => deleteWindow(orgOf(req), String(req.params.period))));
feedback360AdminRouter.get('/windows/:period/progress', handle((req) => windowProgress(orgOf(req), String(req.params.period))));
// Reviewers for the next window: the same picker a manager has in the app, here for HR.
const viewer = (req: Request) => req.auth?.user as User;
feedback360AdminRouter.get('/people', handle((req) => searchPeople(orgOf(req), viewer(req), req.query.q)));
feedback360AdminRouter.get('/reviewers/:userId', handle((req) => reviewersFor(orgOf(req), viewer(req), String(req.params.userId))));
feedback360AdminRouter.put('/reviewers/:userId', handle((req) => saveReviewers(orgOf(req), viewer(req), String(req.params.userId), body(req))));
feedback360AdminRouter.put('/quarters/:quarter', handle((req) => saveQuarter(orgOf(req), String(req.params.quarter), body(req))));
feedback360AdminRouter.delete('/quarters/:quarter', handle((req) => deleteQuarter(orgOf(req), String(req.params.quarter))));
