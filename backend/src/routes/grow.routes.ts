import { Router, type NextFunction, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import type { User } from '../models/user.model';
import { receivedFor } from '../services/feedback360/received.service';
import { giveFor, givePage, refineGive, sendGive } from '../services/feedback360/give.service';
import { personQuestions, personView, reviewersFor, savePersonQuestions, saveReviewers, searchPeople, teamView } from '../services/feedback360/manage.service';
import { GrowError } from '../services/feedback360/people';
import {
  addGoalNote,
  approveGoal,
  goalsFor,
  personGoals,
  reviewGoal,
  sendGoal,
  sendLookBack,
  suggestGoalChanges,
} from '../services/goals.service';

/**
 * The app's Grow tab, mounted at `/grow` (features.feedback360). Every answer is the signed-in person's
 * own, or, under /people/:userId, a report's for their manager (or HR). Reads answer `{ enabled: false }`
 * while the company's switch is off; actions answer 403.
 *
 *   GET  /received                       the person's own feedback
 *   GET  /give                           who they give feedback to in the open window
 *   GET  /give/:userId?group=            one person's page (what the viewer gave them before)
 *   POST /give/:userId                   send it { group, answers: [{ questionId, score, comment? }] }
 *   POST /refine                         Suwi's version of a spoken comment { text, question, anonymous }
 *   GET  /team                           a manager's direct reports: to-dos, overall and self scores, team trend
 *   GET  /goals                          the person's goals
 *   POST /goals                          write or rewrite the open quarter's goal { text, fromIdea? }
 *   POST /goals/:id/notes                a private note for the 1:1 (the person's, or their manager's)
 *   POST /goals/:id/look-back            { rating, text }
 *   GET  /people/search?q=               people to pick as reviewers (name, employee id, role or department)
 *   GET  /people/:userId                 the manager's view: Received with self-review, and what's to do
 *   GET  /people/:userId/reviewers       the reviewer picker;  PUT { groups: { team?, stakeholders?, collaborators? } }
 *   GET  /people/:userId/questions       their questions per group;  PUT { group, questions } (manager or HR)
 *   GET  /people/:userId/goals           their goals for the manager
 *   POST /people/:userId/goals/:id/approve | /suggest { note } | /review { rating, comment }
 */
export const growRouter = Router();
growRouter.use(requireAuth);

type Handler = (org: string, user: User, req: Request) => Promise<unknown>;

function route(handler: Handler) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = req.auth?.user as User | undefined;
      if (!user?.org) {
        res.status(409).json({ error: 'Your account is not attached to a company' });
        return;
      }
      res.setHeader('Cache-Control', 'private, no-store');
      res.json(await handler(user.org, user, req));
    } catch (error) {
      if (error instanceof GrowError) {
        res.status(error.statusCode).json({ success: false, error: error.message, message: error.message });
        return;
      }
      next(error);
    }
  };
}

const param = (req: Request, name: string) => String(req.params[name] ?? '');

growRouter.get('/received', route((org, user) => receivedFor(org, user.userId)));

growRouter.get('/give', route((org, user) => giveFor(org, user)));
/** 'me' names the viewer: the self-review. */
const giveTo = (user: User, req: Request) => (param(req, 'userId') === 'me' ? user.userId : param(req, 'userId'));
growRouter.get('/give/:userId', route((org, user, req) => givePage(org, user, giveTo(user, req), req.query.group)));
growRouter.post('/give/:userId', route((org, user, req) => sendGive(org, user, giveTo(user, req), req.body ?? {})));
growRouter.get('/team', route((org, user) => teamView(org, user)));
growRouter.post('/refine', route((org, user, req) => refineGive(org, user, req.body ?? {})));

growRouter.get('/goals', route((org, user) => goalsFor(org, user)));
growRouter.post('/goals', route((org, user, req) => sendGoal(org, user, req.body ?? {})));
growRouter.post('/goals/:id/notes', route((org, user, req) => addGoalNote(org, user, param(req, 'id'), req.body ?? {})));
growRouter.post('/goals/:id/look-back', route((org, user, req) => sendLookBack(org, user, param(req, 'id'), req.body ?? {})));

growRouter.get('/people/search', route((org, user, req) => searchPeople(org, user, req.query.q)));
growRouter.get('/people/:userId', route((org, user, req) => personView(org, user, param(req, 'userId'))));
growRouter.get('/people/:userId/reviewers', route((org, user, req) => reviewersFor(org, user, param(req, 'userId'))));
growRouter.put('/people/:userId/reviewers', route((org, user, req) => saveReviewers(org, user, param(req, 'userId'), req.body ?? {})));
growRouter.get('/people/:userId/questions', route((org, user, req) => personQuestions(org, user, param(req, 'userId'))));
growRouter.put('/people/:userId/questions', route((org, user, req) => savePersonQuestions(org, user, param(req, 'userId'), req.body ?? {})));
growRouter.get('/people/:userId/goals', route((org, user, req) => personGoals(org, user, param(req, 'userId'))));
growRouter.post('/people/:userId/goals/:id/approve', route((org, user, req) => approveGoal(org, user, param(req, 'id'))));
growRouter.post('/people/:userId/goals/:id/suggest', route((org, user, req) => suggestGoalChanges(org, user, param(req, 'id'), req.body ?? {})));
growRouter.post('/people/:userId/goals/:id/review', route((org, user, req) => reviewGoal(org, user, param(req, 'id'), req.body ?? {})));
