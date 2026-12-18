import { Router, type NextFunction, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import { requireDashboardAccess, requireDashboardTabs } from '../middleware/admin.middleware';
import { verifyTicket } from '../services/scribble-ticket.service';
import {
  SantaError,
  addBackPerson,
  addPeople,
  adminOverview,
  drawNow,
  endEvent,
  invitePreview,
  join,
  leave,
  markOpened,
  matchesFor,
  removePerson,
  resetDemo,
  setPersonGroup,
  saveEvent,
  saveWishlist,
  sendInvites,
  stateFor,
  type SantaViewer,
} from '../services/secret-santa.service';

// Our own errors answer here, since the shared error handler does not know them.
function fail(res: Response, next: NextFunction, error: unknown) {
  if (error instanceof SantaError) {
    res.status(error.statusCode).json({ success: false, message: error.message });
    return;
  }
  next(error);
}

// ---------------------------------------------------------------- the page in the app

/**
 * Secret Santa's page, `/santa/api/*`: signed in by the ticket the page was
 * served with (`X-Santa-Ticket`, see playHandler), never the session. Every
 * answer is the viewer's own: who they are comes from the ticket alone.
 */
export const santaPageRouter = Router();

/** Calls one person may make a minute: a wishlist is saved as it is hearted. */
const CALLS_PER_MINUTE = 120;
const calls = new Map<string, { start: number; count: number }>();
function withinRate(who: string, now = Date.now()): boolean {
  const seen = calls.get(who);
  if (!seen || now - seen.start >= 60_000) {
    if (calls.size > 10_000) calls.clear();
    calls.set(who, { start: now, count: 1 });
    return true;
  }
  seen.count += 1;
  return seen.count <= CALLS_PER_MINUTE;
}

function viewerOf(req: Request, res: Response): SantaViewer | null {
  res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' });
  const verdict = verifyTicket(req.get('x-santa-ticket'), 'ticket');
  if (!verdict.ok) {
    res.status(401).json({ success: false, message: verdict.error });
    return null;
  }
  const viewer = { userId: verdict.ticket.userId, org: verdict.ticket.org };
  if (!withinRate(`${viewer.org}|${viewer.userId}`)) {
    res.status(429).json({ success: false, message: 'Too many requests; try again in a minute' });
    return null;
  }
  return viewer;
}

const page =
  (run: (viewer: SantaViewer, req: Request) => Promise<object>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    const viewer = viewerOf(req, res);
    if (!viewer) return;
    try {
      res.json({ success: true, ...(await run(viewer, req)) });
    } catch (error) {
      fail(res, next, error);
    }
  };

santaPageRouter.get('/api/state', page((viewer) => stateFor(viewer)));
santaPageRouter.post('/api/join', page((viewer) => join(viewer)));
santaPageRouter.post('/api/leave', page((viewer) => leave(viewer)));
santaPageRouter.post('/api/wishlist', page((viewer, req) => saveWishlist(viewer, req.body)));
santaPageRouter.post('/api/opened', page((viewer) => markOpened(viewer)));

// ---------------------------------------------------------------- HR's card

/**
 * Dashboard › Engagement › Games › Secret Santa, mounted at
 * /admin/engagement/games/santa (ahead of the Games routes' `/:key`), so the
 * Games tab's access rule covers it. Only where the company has the switch.
 */
export const santaAdminRouter = Router();
santaAdminRouter.use(requireAuth, requireDashboardAccess, requireDashboardTabs);

function adminOf(req: Request): { org: string; userId: string } {
  const org = req.auth?.user?.org;
  const userId = req.auth?.userId;
  if (!org || !userId) throw new SantaError(400, 'Your account is not linked to a company');
  return { org, userId };
}

const admin =
  (run: (who: { org: string; userId: string }, req: Request) => Promise<object>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ success: true, ...(await run(adminOf(req), req)) });
    } catch (error) {
      fail(res, next, error);
    }
  };

/** The event, and everyone at the company with where each stands. Never who gifts whom. */
santaAdminRouter.get('/', admin(({ org }) => adminOverview(org)));
/** Set it up, or change it: budget, when the wishlist closes, the gift day. */
santaAdminRouter.put('/event', admin(({ org, userId }, req) => saveEvent(org, userId, req.body ?? {})));
/** Close the wishlist now and draw the names. */
santaAdminRouter.post('/draw', admin(({ org, userId }) => drawNow(org, userId)));
/** End it: off the app, back to "Set up". */
santaAdminRouter.post('/end', admin(({ org, userId }) => endEvent(org, userId)));
/** Reset demo: open again, names not drawn, demo participants kept (features.secretSantaDemo only). */
santaAdminRouter.post('/demo-reset', admin(({ org, userId }) => resetDemo(org, userId)));
/** Who gifts whom. Asked for on purpose (the page confirms first), and logged. */
santaAdminRouter.get('/matches', admin(({ org, userId }) => matchesFor(org, userId)));
/** People from HR's sheet, each becoming an account (features.secretSantaPeople). */
santaAdminRouter.post('/people', admin(({ org, userId }, req) => addPeople(org, userId, req.body?.rows)));
/** Take one person out of Secret Santa (before names are drawn); their login stays. */
santaAdminRouter.post('/people/:userId/remove', admin(({ org, userId }, req) => removePerson(org, userId, req.params.userId)));
/** Put a removed person back. */
santaAdminRouter.post('/people/:userId/add-back', admin(({ org, userId }, req) => addBackPerson(org, userId, req.params.userId)));
/** Set someone's group (an office, a department); names are drawn within each group. */
santaAdminRouter.put('/people/:userId/group', admin(({ org, userId }, req) => setPersonGroup(org, userId, req.params.userId, req.body?.group)));
/** The invite as it would be sent, and to how many. */
santaAdminRouter.get('/invites', admin(({ org }) => invitePreview(org)));
/** Email the invite to everyone who has not answered yet, or to `userIds`. */
santaAdminRouter.post('/invites', admin(({ org, userId }, req) => sendInvites(org, userId, req.body?.userIds)));
