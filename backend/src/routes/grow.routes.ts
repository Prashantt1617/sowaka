import { Router, type NextFunction, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import { receivedFor } from '../services/feedback360/received.service';

/**
 * The app's Grow tab, mounted at `/grow` (features.feedback360).
 * `GET /received` is the signed-in person's own feedback; it answers `{ enabled: false }`
 * while the company's switch is off.
 */
export const growRouter = Router();
growRouter.use(requireAuth);

growRouter.get('/received', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.auth?.user;
    if (!user?.org) {
      res.status(409).json({ error: 'Your account is not attached to a company' });
      return;
    }
    res.setHeader('Cache-Control', 'private, no-store');
    res.json(await receivedFor(user.org, user.userId));
  } catch (error) {
    next(error);
  }
});
