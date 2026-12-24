import { NextFunction, Request, Response, Router } from 'express';
import { cachedLifecycle } from '../services/lifecycle/readCache';
import { warmErp } from '../services/erp-warm';
import { requireAuth } from '../middleware/auth.middleware';
import { requireDashboardAccess, requireDashboardTabs } from '../middleware/admin.middleware';
import { act, board, ErpError, erpOn, resetFactory } from '../services/erp.service';

/**
 * Sowaka ERP (a demo for a manufacturing company; rebuilt 22 Dec 2026 as one board that follows each order
 * from material to payment). Only where `companies.features.erp` is true; every other company gets 403 and
 * the dashboard hides the ERP section. Mounted at `/admin/erp`.
 *
 *   GET  /board   everything the ERP pages show, worked out on the server (services/erp.service.ts board())
 *   POST /act     one step: { action, id?, ... } (what each button does); { action: 'undo' } takes back the last one
 *   POST /reset   starts the demo factory again from today
 *
 * The board is a kept answer, as the rest of the dashboard's slow reads are (lifecycle/readCache.ts over
 * swr-cache): any write by anyone drops it before its response goes out, so a punch, a leave decision or a
 * pay run shows on it at once.
 */
export const erpRouter = Router();

const fail = (res: Response, status: number, message: string) => res.status(status).json({ success: false, message });
const orgOf = (req: Request) => String(req.auth?.user?.org ?? '');

async function requireErp(req: Request, res: Response, next: NextFunction) {
  try {
    if (!(await erpOn(req.auth?.user?.org))) return void fail(res, 403, 'ERP is not switched on for your company');
    next();
  } catch (error) {
    next(error);
  }
}

erpRouter.use(requireAuth, requireDashboardAccess, requireDashboardTabs, requireErp);

// After an ERP change, once its response is out, work the board out again in the background.
erpRouter.use((req, res, next) => {
  if (req.method !== 'GET') {
    const org = orgOf(req);
    res.on('finish', () => { if (res.statusCode < 400) void warmErp(org, () => false).catch(() => undefined); });
  }
  next();
});

function handle(res: Response, next: NextFunction, error: unknown) {
  if (error instanceof ErpError) return void fail(res, error.status, error.message);
  next(error);
}

erpRouter.get('/board', async (req, res, next) => {
  try {
    const org = orgOf(req);
    res.json({ success: true, data: await cachedLifecycle(org, 'erp-summary', null, () => board(org)) });
  } catch (error) { handle(res, next, error); }
});

erpRouter.post('/act', async (req, res, next) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    res.json({ success: true, data: await act(orgOf(req), typeof b.action === 'string' ? b.action : '', b) });
  } catch (error) { handle(res, next, error); }
});

erpRouter.post('/reset', async (req, res, next) => {
  try {
    res.json({ success: true, data: await resetFactory(orgOf(req)) });
  } catch (error) { handle(res, next, error); }
});
