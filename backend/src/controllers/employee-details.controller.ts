import type { NextFunction, Request, Response } from 'express';
import { isTeamScoped } from '../middleware/team-scope.middleware';
import { EmployeePaymentError } from '../services/employeePayment.service';
import { detailsForHr, EmployeeDetailsError, reviewDocument, reviewSection } from '../services/employeeDetails.service';
import { LifecycleOfferError } from '../services/lifecycle/files';

/** HR on an employee's profile: their documents and details (features.employeeDetails). Managers with a team-only dashboard don't see these. */
function hrOf(req: Request) {
  const user = req.auth?.user;
  if (!user?.org) throw new EmployeeDetailsError(409, 'Your account is not attached to a company');
  if (isTeamScoped(req)) throw new EmployeeDetailsError(403, 'Only HR sees employees’ documents and details');
  return { org: user.org, userId: user.userId, name: user.name };
}
const userIdOf = (req: Request) => String(req.params.userId ?? '');
const keyOf = (req: Request) => String(req.params.key ?? '');
const bodyOf = (req: Request) => (req.body ?? {}) as Record<string, unknown>;

const handle = (fn: (req: Request) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.status(200).json({ success: true, details: await fn(req) });
  } catch (error) {
    if (error instanceof EmployeeDetailsError || error instanceof LifecycleOfferError || error instanceof EmployeePaymentError) {
      res.status(error.statusCode).json({ success: false, message: error.message, requestId: req.requestId });
      return;
    }
    next(error);
  }
};

export const employeeDetailsForHrHandler = handle((req) => detailsForHr(hrOf(req), userIdOf(req)));
export const reviewEmployeeSectionHandler = handle((req) => reviewSection(hrOf(req), userIdOf(req), keyOf(req), bodyOf(req)));
export const reviewEmployeeDocumentHandler = handle((req) => reviewDocument(hrOf(req), userIdOf(req), keyOf(req), bodyOf(req)));
