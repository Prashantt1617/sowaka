import { NextFunction, Request, Response } from 'express';
import { tdsWorksheet } from '../services/tdsWorksheet.service';
import { demoResetPreview, resetDemo } from '../services/demo-reset.service';
import {
  employeePayslips,
  createRun,
  decideRun,
  getRun,
  listRuns,
  markRunPaid,
  PayrollRunError,
  recallRun,
  recomputeRun,
  submitRun,
  requireAdminOrg,
} from '../services/payrollRun.service';
import {
  clearReview,
  getRunChecks,
  listRunChanges,
  payrollChecksOn,
  recordRunExport,
  reviewCheckRow,
  setCheckRules,
} from '../services/payrollRunChecks.service';

export async function listRunsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(200).json({ success: true, runs: await listRuns(requireUserId(req)) });
  } catch (error) {
    next(error);
  }
}

export async function getRunHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await getRun(requireUserId(req), String(req.params.runId ?? ''));
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
}

export async function createRunHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const result = await createRun(requireUserId(req), {
      period: String(body.period ?? ''),
      lopDays: body.lopDays as Record<string, number> | undefined,
      overtimePaise: body.overtimePaise as Record<string, number> | undefined,
      incomeTaxPaise: body.incomeTaxPaise as Record<string, number> | undefined,
      componentAmounts: body.componentAmounts as Record<string, Record<string, number>> | undefined,
    });
    res.status(201).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
}

export async function recomputeRunHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '';
    // Payroll run checks: a typed figure changed from the dashboard comes with a reason.
    const typed = ['lopDays', 'overtimePaise', 'incomeTaxPaise', 'componentAmounts', 'hrLopDays'].some((k) => body[k] && typeof body[k] === 'object' && Object.keys(body[k] as object).length > 0);
    if (typed && !reason && (await payrollChecksOn(await requireAdminOrg(requireUserId(req))))) {
      throw new PayrollRunError(400, 'Say why you changed it');
    }
    const run = await recomputeRun(requireUserId(req), String(req.params.runId ?? ''), {
      reason: reason || undefined,
      lopDays: body.lopDays as Record<string, number | null> | undefined,
      overtimePaise: body.overtimePaise as Record<string, number | null> | undefined,
      incomeTaxPaise: body.incomeTaxPaise as Record<string, number | null> | undefined,
      componentAmounts: body.componentAmounts as Record<string, Record<string, number | null> | null> | undefined,
      hrLopDays: body.hrLopDays as Record<string, number | null> | undefined,
      people: Array.isArray(body.people) ? body.people.filter((id): id is string => typeof id === 'string') : undefined,
    });
    res.status(200).json({ success: true, run });
  } catch (error) {
    next(error);
  }
}

export async function submitRunHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const run = await submitRun(requireUserId(req), String(req.params.runId ?? ''));
    res.status(200).json({ success: true, run });
  } catch (error) {
    next(error);
  }
}

export async function decideRunHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const run = await decideRun(
      requireUserId(req),
      String(req.params.runId ?? ''),
      String(body.decision ?? ''),
      body.note == null ? undefined : String(body.note),
    );
    res.status(200).json({ success: true, run });
  } catch (error) {
    next(error);
  }
}

export async function recallRunHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const run = await recallRun(requireUserId(req), String(req.params.runId ?? ''));
    res.status(200).json({ success: true, run });
  } catch (error) {
    next(error);
  }
}

export async function markRunPaidHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const run = await markRunPaid(requireUserId(req), String(req.params.runId ?? ''));
    res.status(200).json({ success: true, run });
  } catch (error) {
    next(error);
  }
}

function requireUserId(req: Request): string {
  if (!req.auth?.userId) throw new PayrollRunError(401, 'Authentication required');
  return req.auth.userId;
}

export async function employeePayslipsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await employeePayslips(requireUserId(req), String(req.params.userId ?? ''));
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
}

export async function tdsWorksheetHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const sheet = await tdsWorksheet(requireUserId(req), String(req.params.payslipId ?? ''));
    res.status(200).json({ success: true, sheet });
  } catch (error) {
    next(error);
  }
}

// Payroll run checks (features.payrollChecks; 403 elsewhere).
const handle = (work: (userId: string, req: Request) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.status(200).json({ success: true, result: await work(requireUserId(req), req) });
  } catch (error) {
    next(error);
  }
};
const runIdOf = (req: Request) => String(req.params.runId ?? '');
export const runChecksHandler = handle((u, req) => getRunChecks(u, runIdOf(req)));
export const runChangesHandler = handle((u, req) => listRunChanges(u, runIdOf(req)));
export const reviewCheckHandler = handle((u, req) => reviewCheckRow(u, runIdOf(req), (req.body ?? {}) as Record<string, unknown>));
export const clearReviewHandler = handle((u, req) => clearReview(u, runIdOf(req), (req.body ?? {}) as Record<string, unknown>));
export const runExportedHandler = handle((u, req) => recordRunExport(u, runIdOf(req)));
export const checkRulesHandler = handle((u, req) => setCheckRules(u, (req.body ?? {}) as Record<string, unknown>));

/** Demo reset (features.demoReset, the payroll demo company only; 403 elsewhere). */
export async function demoResetPreviewHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(200).json({ success: true, ...(await demoResetPreview(requireUserId(req))) });
  } catch (error) {
    next(error);
  }
}

export async function demoResetHandler(req: Request, res: Response, next: NextFunction) {
  try {
    if (req.body?.confirm !== 'RESET') throw new PayrollRunError(400, 'Type RESET to reset the demo');
    res.status(200).json({ success: true, ...(await resetDemo(requireUserId(req))) });
  } catch (error) {
    next(error);
  }
}
