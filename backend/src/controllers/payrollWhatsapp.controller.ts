import { NextFunction, Request, Response } from 'express';
import { PayrollWhatsappError, payrollWhatsappSettings, sendRunBlockersNow, updatePayrollWhatsappSettings } from '../services/payrollWhatsapp.service';

const userIdOf = (req: Request) => String(req.auth?.userId ?? '');

function fail(res: Response, next: NextFunction, error: unknown) {
  if (error instanceof PayrollWhatsappError) return void res.status(error.statusCode).json({ success: false, message: error.message });
  next(error);
}

/** GET /admin/payroll/whatsapp-alerts: the Payroll Runs page's WhatsApp card. */
export async function getPayrollWhatsappHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(200).json({ success: true, settings: await payrollWhatsappSettings(userIdOf(req)) });
  } catch (error) {
    fail(res, next, error);
  }
}

/** PUT /admin/payroll/whatsapp-alerts: { subscribe?: boolean, daysBeforePayDay?: number | null }. */
export async function putPayrollWhatsappHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const body = (req.body ?? {}) as { subscribe?: unknown; daysBeforePayDay?: unknown };
    res.status(200).json({ success: true, settings: await updatePayrollWhatsappSettings(userIdOf(req), body) });
  } catch (error) {
    fail(res, next, error);
  }
}

/** POST /admin/payroll/runs/:runId/whatsapp-blockers: this run's blockers to everyone who asked, now. */
export async function sendRunBlockersHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(200).json({ success: true, result: await sendRunBlockersNow(userIdOf(req), String(req.params.runId ?? '')) });
  } catch (error) {
    fail(res, next, error);
  }
}
