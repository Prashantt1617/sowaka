import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { AuthError } from '../services/auth.service';
import { LeaveError } from '../services/leave.service';
import { AttendanceError } from '../services/attendance.service';
import { AttendanceOverrideError } from '../services/attendance-override.service';
import { DashboardAccessError } from '../services/dashboard-access.service';
import { HolidayError } from '../services/holiday.service';
import { ReportingError } from '../services/reporting.service';
import { ManagerError } from '../services/manager.service';
import { OvertimeError } from '../services/overtime.service';
import { ReimbursementError } from '../services/reimbursement.service';
import { logger } from '../utils/logger';
import { AdminError } from '../services/admin.service';
import { ReportError } from '../services/attendance-report.service';
import { ConnectError } from '../services/connect.service';
import { ConnectBlockError } from '../services/connect-blocks.service';
import { GameError } from '../services/game.service';
import { GameCatalogError } from '../services/game-catalog.service';
import { GameChallengeError } from '../services/game-challenge.service';
import { PolicyDocumentError } from '../services/policy-document.service';
import { NotificationError } from '../services/notification.service';
import { PayHeadError } from '../services/payHead.service';
import { StatutoryError } from '../services/statutory.service';
import { StatutorySettingsError } from '../services/statutorySettings.service';
import { SalaryStructureError } from '../services/salaryStructure.service';
import { SalaryTemplateError } from '../services/salaryTemplate.service';
import { PayrollRunError } from '../services/payrollRun.service';
import { EmployeePaymentError } from '../services/employeePayment.service';
import { TdsError } from '../services/tds.service';
import { PayrollConfigError } from '../services/payrollConfig.service';
import { TdsConfigIncompleteError } from '../shared/payroll/tds';
import { EmployeePayrollError } from '../services/employeePayroll.common';
import { PaidDaysTemplateError } from '../services/paidDaysTemplate.service';
import { OvertimeTemplateError } from '../services/overtimeTemplate.service';
import { PayrollInputsError } from '../services/payroll-inputs.service';
import { OrgSetupError } from '../services/orgSetup.service';
import { KpiError } from '../services/kpi.service';
import { ShiftError } from '../services/shift.service';
import { ReimbursementTypeError } from '../services/reimbursement-type.service';
import { TalkError } from '../services/talk.service';
import { ZoomError } from '../services/zoom.service';
import { GardenError } from '../services/garden.service';
import { HelpError } from '../services/help.service';
import { CareError } from '../services/care.service';
import { SupportError } from '../services/support.service';
import { FaceIdError } from '../services/face-id.service';
import { PlacementsError } from '../services/placements.service';
import { redactTicket } from '../services/scribble-ticket.service';

export const notFoundHandler = (request: Request, response: Response) => {
  logger.warn('Route not found', requestLogContext(request, 404));
  response.status(404).json({
    success: false,
    message: `Route not found: ${request.method} ${request.originalUrl}`,
    requestId: request.requestId,
  });
};

export const errorHandler = (
  error: unknown,
  request: Request,
  response: Response,
  _next: NextFunction,
) => {
  void _next;

  const statusCode = getStatusCode(error);
  const expected = statusCode < 500;
  const context = requestLogContext(request, statusCode);
  if (expected) {
    logger.warn('Request rejected', context, error);
  } else {
    logger.error('Unhandled request error', context, error);
  }

  const internalMessage = error instanceof Error ? error.message : String(error);
  // Some refusals carry something the client needs to act on — a punch turned
  // away outside the office sends back which office it was measured against
  // and how far, so the screen can say where you are rather than only that you
  // are not there. Only ever on expected errors, never on a crash.
  const details =
    expected &&
    typeof error === 'object' &&
    error !== null &&
    'details' in error &&
    error.details
      ? (error.details as Record<string, unknown>)
      : undefined;
  // A 503 from sign-in is written for the person waiting on their code.
  const userFacing = expected || (error instanceof AuthError && statusCode === 503);
  response.status(statusCode).json({
    success: false,
    message: userFacing && error instanceof Error ? error.message : 'Internal server error',
    requestId: request.requestId,
    ...(details ? { details } : {}),
    // An ended account's sign-in or profile check: what the app's account-closed screen shows.
    ...(error instanceof AuthError && error.accountClosed ? { accountClosed: error.accountClosed } : {}),
    ...(env.nodeEnv === 'production' || expected ? {} : { error: internalMessage }),
  });
};

function getStatusCode(error: unknown): number {
  if (
    error instanceof AuthError ||
    error instanceof LeaveError ||
    error instanceof AttendanceError ||
    error instanceof AttendanceOverrideError ||
    error instanceof DashboardAccessError ||
    error instanceof HolidayError ||
    error instanceof ReportingError ||
    error instanceof ManagerError ||
    error instanceof OvertimeError ||
    error instanceof ReimbursementError
    || error instanceof AdminError
    || error instanceof ConnectError
    || error instanceof ConnectBlockError
    || error instanceof GameError
    || error instanceof GameCatalogError
    || error instanceof GameChallengeError
    || error instanceof PolicyDocumentError
    || error instanceof NotificationError
    || error instanceof PayHeadError
    || error instanceof StatutoryError
    || error instanceof StatutorySettingsError
    || error instanceof SalaryStructureError
    || error instanceof SalaryTemplateError
    || error instanceof PayrollRunError
    || error instanceof EmployeePaymentError
    || error instanceof TdsError
    || error instanceof PayrollConfigError
    || error instanceof TdsConfigIncompleteError
    || error instanceof EmployeePayrollError
    || error instanceof PaidDaysTemplateError
    || error instanceof OvertimeTemplateError
    || error instanceof PayrollInputsError
    || error instanceof OrgSetupError
    || error instanceof KpiError
    || error instanceof ShiftError
    || error instanceof TalkError
    || error instanceof ZoomError
    || error instanceof GardenError
    || error instanceof HelpError
    || error instanceof CareError
    || error instanceof SupportError
    || error instanceof ReimbursementTypeError
    || error instanceof ReportError
    || error instanceof FaceIdError
    || error instanceof PlacementsError
  ) {
    return error.statusCode;
  }
  return 500;
}

function requestLogContext(request: Request, statusCode: number) {
  return {
    requestId: request.requestId,
    method: request.method,
    path: redactTicket(request.originalUrl),
    statusCode,
    userId: request.auth?.userId,
    ip: request.ip,
  };
}
