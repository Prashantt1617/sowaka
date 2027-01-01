// Monthly costing (features.monthlyCosting; 403 elsewhere): services/monthlyCosting.service.ts.
import type { NextFunction, Request, Response } from 'express';
import { PayrollRunError } from '../services/payrollRun.service';
import { addCostingBill, costingBillFile, decideCostingBills, importCostingBills, listCostingBills } from '../services/monthlyCostingBills.service';
import { checkCostingLine, getCostingSetup, getMonthlyCosting, saveCostingProduction, saveCostingSetup, saveMonthlyCosting } from '../services/monthlyCosting.service';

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

export const getCostingSetupHandler = handle((u) => getCostingSetup(u));
export const saveCostingSetupHandler = handle((u, req) => saveCostingSetup(u, body(req)));
export const getMonthlyCostingHandler = handle((u, req) => getMonthlyCosting(u, req.query.period));
export const saveMonthlyCostingHandler = handle((u, req) => saveMonthlyCosting(u, body(req)));
export const checkCostingLineHandler = handle((u, req) => checkCostingLine(u, body(req)));
const fileOf = (req: Request) => (req.file ? { originalName: req.file.originalname, contentType: req.file.mimetype, size: req.file.size, bytes: req.file.buffer } : undefined);
export const addCostingBillHandler = handle((u, req) => addCostingBill(u, body(req), fileOf(req)));
export const importCostingBillsHandler = handle((u, req) => importCostingBills(u, body(req)));
export const listCostingBillsHandler = handle((u, req) => listCostingBills(u, req.query.period));
export const decideCostingBillsHandler = handle((u, req) => decideCostingBills(u, body(req)));
export const costingBillFileHandler = handle((u, req) => costingBillFile(u, req.params.id));
export const saveCostingProductionHandler = handle((u, req) => saveCostingProduction(u, body(req)));
