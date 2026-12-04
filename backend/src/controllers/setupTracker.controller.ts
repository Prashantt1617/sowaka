import { NextFunction, Request, Response } from 'express';
import { answerSetupItem, reopenSetupItem, setupTracker, uploadForSetupItem } from '../services/setupTracker.service';

// requireAuth + requireDashboardAccess run before these; the service checks for a dashboard admin.
const me = (req: Request) => req.auth!.userId;
const id = (req: Request) => String(req.params.itemId ?? '');

/** Setup › Setup tracker: what still needs an answer, and how each part of the setup stands. */
export async function setupTrackerHandler(req: Request, res: Response, next: NextFunction) {
  try { res.json({ success: true, tracker: await setupTracker(me(req)) }); } catch (error) { next(error); }
}

/** `{ action, value?, person? }`: applied at once; answers the whole list again. */
export async function answerSetupItemHandler(req: Request, res: Response, next: NextFunction) {
  try { res.json({ success: true, tracker: await answerSetupItem(me(req), id(req), req.body ?? {}) }); } catch (error) { next(error); }
}

/** The file for an "add their document" item (multipart `document`). */
export async function uploadSetupItemHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const file = req.file ? { originalName: req.file.originalname, contentType: req.file.mimetype, size: req.file.size, bytes: req.file.buffer } : undefined;
    res.status(201).json({ success: true, tracker: await uploadForSetupItem(me(req), id(req), file) });
  } catch (error) { next(error); }
}

/** Opens an answered or skipped item again. */
export async function reopenSetupItemHandler(req: Request, res: Response, next: NextFunction) {
  try { res.json({ success: true, tracker: await reopenSetupItem(me(req), id(req)) }); } catch (error) { next(error); }
}
