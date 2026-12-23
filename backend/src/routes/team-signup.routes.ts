import { Router, type NextFunction, type Request, type Response } from 'express';
import { verifyTicket } from '../services/scribble-ticket.service';
import { TeamError, join, kick, leave, peek, solo, start, stateFor, type TeamViewer } from '../services/team-signup.service';

/**
 * Team sign-up's page API, `/teams/api/*`: signed in by the ticket the page was served with
 * (`X-Team-Ticket`, see the catalog's play handler), never the session.
 */
export const teamSignupRouter = Router();

const calls = new Map<string, { start: number; count: number }>();
function withinRate(who: string, now = Date.now()): boolean {
  const seen = calls.get(who);
  if (!seen || now - seen.start >= 60_000) {
    if (calls.size > 10_000) calls.clear();
    calls.set(who, { start: now, count: 1 });
    return true;
  }
  seen.count += 1;
  return seen.count <= 60;
}

const page =
  (run: (viewer: TeamViewer, req: Request) => Promise<object>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' });
    const verdict = verifyTicket(req.get('x-team-ticket'), 'ticket');
    if (!verdict.ok) {
      res.status(401).json({ success: false, message: 'Open this page from the Games tab in the Sowaka app.' });
      return;
    }
    const viewer = { userId: verdict.ticket.userId, org: verdict.ticket.org };
    if (!withinRate(`${viewer.org}|${viewer.userId}`)) {
      res.status(429).json({ success: false, message: 'Too many taps. Try again in a minute.' });
      return;
    }
    try {
      res.json({ success: true, ...(await run(viewer, req)) });
    } catch (error) {
      if (error instanceof TeamError) {
        res.status(error.statusCode).json({ success: false, message: error.message });
        return;
      }
      next(error);
    }
  };

teamSignupRouter.get('/api/state', page((viewer) => stateFor(viewer)));
teamSignupRouter.get('/api/peek', page((viewer, req) => peek(viewer, req.query.code)));
teamSignupRouter.post('/api/start', page((viewer, req) => start(viewer, req.body ?? {})));
teamSignupRouter.post('/api/join', page((viewer, req) => join(viewer, req.body ?? {})));
teamSignupRouter.post('/api/solo', page((viewer) => solo(viewer)));
teamSignupRouter.post('/api/leave', page((viewer) => leave(viewer)));
teamSignupRouter.post('/api/kick', page((viewer, req) => kick(viewer, req.body ?? {})));
