// Manpower costing (features.manpowerCosting; 403 elsewhere): services/manpowerCost.service.ts.
import type { NextFunction, Request, Response } from 'express';
import { PayrollRunError } from '../services/payrollRun.service';
import {
  addExpenseHead, getMonthExpenses, importMonthExpenses, listExpenseHeads, manpowerCostReport, removeExpenseHead, renameExpenseHead, saveMonthExpenses,
} from '../services/manpowerCost.service';

function requireUserId(req: Request): string {
  if (!req.auth?.userId) throw new PayrollRunError(401, 'Authentication required');
  return req.auth.userId;
}

const handle = (work: (userId: string, req: Request) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.status(200).json({ success: true, result: await work(requireUserId(req), req) });
  } catch (error) {
    next(error);
  }
};
const body = (req: Request) => (req.body ?? {}) as Record<string, unknown>;
const headId = (req: Request) => String(req.params.headId ?? '');

export const listExpenseHeadsHandler = handle((u) => listExpenseHeads(u));
export const addExpenseHeadHandler = handle((u, req) => addExpenseHead(u, body(req)));
export const renameExpenseHeadHandler = handle((u, req) => renameExpenseHead(u, headId(req), body(req)));
export const removeExpenseHeadHandler = handle((u, req) => removeExpenseHead(u, headId(req)));
export const getMonthExpensesHandler = handle((u, req) => getMonthExpenses(u, req.query.period));
export const saveMonthExpensesHandler = handle((u, req) => saveMonthExpenses(u, body(req)));
export const importMonthExpensesHandler = handle((u, req) => importMonthExpenses(u, body(req)));
export const manpowerCostReportHandler = handle((u, req) => manpowerCostReport(u, req.query.period));
