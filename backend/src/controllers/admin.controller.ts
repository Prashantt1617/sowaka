import { listClaimProjects, mergeClaimProjects, moveClaimToProject, renameClaimProject } from '../services/claim-projects.service';
import { leaveRulesFor } from '../services/shift.service';
import { peopleTasks } from '../services/peopleTasks.service';
import { correctionsForAdmin, feedbackForAdmin, leavesForAdmin, overtimeForAdmin } from '../services/timeOfficeLists';
import { getMyLeaveBalance, setLeaveTotal } from '../services/leave.service';
import { applyLeaveImport, cancelLeaveImport, listLeaveBalances, previewLeaveImport } from '../services/leaveBalanceImport.service';
import { users } from '../config/db';
import { closeCase, endAccessNow, exitDetail, exitSettings, listExits, recordExit, saveInterview, setClearance, setExitSettings, settlementAction, withdrawExit } from '../services/exit.service';
import { NextFunction, Request, Response } from 'express';
import { applyImport, cancelImport, importTemplate, previewImport } from '../services/employeeImport.service';
import { attendanceReport, employeeCalendar } from '../services/attendance-report.service';
import { clearAttendanceOverride, markableDates, setAttendanceOverride, setMarkRemoved } from '../services/attendance-override.service';
import { listDashboardAccesses, setDashboardAccess } from '../services/dashboard-access.service';
import {
  AttendanceError,
  adminDecideRegularization,
  listOutOfLocationForAdmin,
} from '../services/attendance.service';
import { deleteOffice, listOffices, officeView, saveOffice } from '../services/geofence.service';
import { requireOrg, todayIso } from '../services/shift.service';
import { payCycleForAdmin, PunchLogError, punchLogForAdmin } from '../services/punch-log.service';
import { cachedSwr } from '../services/swr-cache';
import { PayrollInputsError } from '../services/payroll-inputs.service';
import { hasAllDashboardTabs } from '../middleware/admin.middleware';
import { adminCancelLeave, adminDecideLeave, decideLeaveCancellation } from '../services/leave.service';
import { adminDecideOvertime } from '../services/overtime.service';
import {
  adminDecideReimbursement,
  listAllReimbursementsForAdmin,
} from '../services/reimbursement.service';
import {
  AdminError,
  accountLimitForAdmin,
  checkEmployeeIdForAdmin,
  nextEmployeeIdForAdmin,
  addEmployeeDocument,
  createEmployeeForAdmin,
  removeEmployeeDocument,
  employeeDocumentsForAdmin,
  seesCandidateDocuments,
  listAllEmployeesForAdmin,
  setOvertimeEligibilityForAdmin,
  updateEmployeeDetailsForAdmin,
  deleteEmployeeForAdmin,
} from '../services/admin.service';
import { listEmployeeActivity } from '../services/employee-activity.service';
import { getCompanySettings, getOrganisationProfile, updateCompanySettings, updateOrganisationProfile } from '../services/company-settings.service';

function adminUserId(req: Request): string {
  // requireAuth + requireDashboardAccess guarantee this is present.
  return req.auth!.userId;
}

// ---- Org-wide lists (rule 5) ----
export async function listLeaves(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(200).json({ success: true, leaves: await leavesForAdmin(adminUserId(req)) });
  } catch (error) {
    next(error);
  }
}

export async function listOvertime(req: Request, res: Response, next: NextFunction) {
  try {
    res
      .status(200)
      .json({ success: true, overtime: await overtimeForAdmin(adminUserId(req)) });
  } catch (error) {
    next(error);
  }
}

export async function listReimbursements(req: Request, res: Response, next: NextFunction) {
  try {
    res
      .status(200)
      .json({ success: true, claims: await listAllReimbursementsForAdmin(adminUserId(req)) });
  } catch (error) {
    next(error);
  }
}

/** Punches taken away from every office, for the "OOL check-ins" view. */
export async function listOutOfLocation(req: Request, res: Response, next: NextFunction) {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const from = String(req.query.from ?? `${today.slice(0, 8)}01`);
    const to = String(req.query.to ?? today);
    const who = adminUserId(req);
    // Kept per org and range and refreshed behind the reader (swr-cache); a decision drops it.
    const org = await requireOrg(who);
    const checkIns = await cachedSwr(org, 'ool', { from, to }, () => listOutOfLocationForAdmin(who, from, to));
    res.status(200).json({ success: true, checkIns });
  } catch (error) {
    next(error);
  }
}

/** Punch log: every day someone punched in a range, with where each punch was taken. */
export async function punchLogHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const today = todayIso();
    const from = String(req.query.from ?? `${today.slice(0, 8)}01`);
    const to = String(req.query.to ?? today);
    // Face check results are biometric records: only for someone who can open Face ID.
    const user = req.auth?.user;
    const faceChecks = hasAllDashboardTabs(user) || (user?.dashboardTabs ?? []).includes('faceid');
    res.status(200).json({ success: true, punches: await punchLogForAdmin(adminUserId(req), from, to, { faceChecks }) });
  } catch (error) {
    if (error instanceof PunchLogError) { res.status(error.status).json({ success: false, message: error.message }); return; }
    next(error);
  }
}

/** This pay cycle and the last, for the pages that count against payroll; `current: null` when none is set. */
export async function payCycleHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(200).json({ success: true, cycle: await payCycleForAdmin(adminUserId(req), todayIso()) });
  } catch (error) {
    // A pay cycle setting that makes no sense is HR's to fix, not a server fault.
    if (error instanceof PayrollInputsError) { res.status(error.statusCode).json({ success: false, message: error.message }); return; }
    next(error);
  }
}

// ---- Offices: where a geotagged punch may be taken from ----
export async function listOfficesHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const org = await requireOrg(adminUserId(req));
    res.status(200).json({ success: true, offices: (await listOffices(org)).map(officeView) });
  } catch (error) {
    next(error);
  }
}

export async function saveOfficeHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const org = await requireOrg(adminUserId(req));
    const body = (req.body ?? {}) as Record<string, unknown>;
    const id = typeof req.params.officeId === 'string' ? req.params.officeId : undefined;
    const office = await saveOffice(org, {
      id,
      name: String(body.name ?? ''),
      city: typeof body.city === 'string' ? body.city : undefined,
      latitude: Number(body.latitude),
      longitude: Number(body.longitude),
      radiusMeters: body.radiusMeters === undefined ? undefined : Number(body.radiusMeters),
      active: body.active === undefined ? undefined : body.active === true,
    }).catch((error: Error) => { throw new AttendanceError(400, error.message); });
    res.status(id ? 200 : 201).json({ success: true, office: officeView(office) });
  } catch (error) {
    next(error);
  }
}

export async function deleteOfficeHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const org = await requireOrg(adminUserId(req));
    await deleteOffice(org, String(req.params.officeId ?? ''))
      .catch((error: Error) => { throw new AttendanceError(404, error.message); });
    res.status(200).json({ success: true });
  } catch (error) {
    next(error);
  }
}

export async function listRegularizations(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(200).json({
      success: true,
      regularizations: await correctionsForAdmin(adminUserId(req)),
    });
  } catch (error) {
    next(error);
  }
}

export async function listFeedback(req: Request, res: Response, next: NextFunction) {
  try {
    res
      .status(200)
      .json({ success: true, feedback: await feedbackForAdmin(adminUserId(req)) });
  } catch (error) {
    next(error);
  }
}

/** Reports › Attendance — a graded date range, grouped by capture format. */
export async function attendanceReportHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const str = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
    res.status(200).json({
      success: true,
      report: await attendanceReport(adminUserId(req), { from: str(req.query.from), to: str(req.query.to) }),
    });
  } catch (error) {
    next(error);
  }
}

/** The profile's Activity list: who changed what on this person, newest first. */
export async function employeeActivityHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const before = typeof req.query.before === 'string' ? req.query.before : undefined;
    res.status(200).json({ success: true, ...(await listEmployeeActivity(adminUserId(req), String(req.params.userId ?? ''), { before, limit: Number(req.query.limit) || undefined })) });
  } catch (error) {
    next(error);
  }
}

export async function listEmployees(req: Request, res: Response, next: NextFunction) {
  try {
    res
      .status(200)
      .json({ success: true, employees: await listAllEmployeesForAdmin(adminUserId(req), { seesDocuments: seesCandidateDocuments(req.auth?.user), org: req.auth?.user?.org }) });
  } catch (error) {
    next(error);
  }
}

// ---- Company settings (week-off + per-team overtime) ----
export async function getCompanySettingsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(200).json({ success: true, settings: await getCompanySettings(adminUserId(req)) });
  } catch (error) {
    next(error);
  }
}

/** The Organisation page: the company's names, address and contact emails. */
export async function getOrganisationProfileHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(200).json({ success: true, profile: await getOrganisationProfile(adminUserId(req)) });
  } catch (error) { next(error); }
}

export async function updateOrganisationProfileHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(200).json({ success: true, profile: await updateOrganisationProfile(adminUserId(req), (req.body ?? {}) as Record<string, unknown>) });
  } catch (error) { next(error); }
}

export async function updateCompanySettingsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const settings = await updateCompanySettings(adminUserId(req), {
      weekoffDays: req.body.weekoffDays,
      overtimeDisabledDepartments: req.body.overtimeDisabledDepartments,
      departmentList: req.body.departmentList,
      designationList: req.body.designationList,
    });
    res.status(200).json({ success: true, settings });
  } catch (error) {
    next(error);
  }
}

/** The company's account limit (null for none) and the accounts in use, for the Add user button. */
export async function accountLimit(req: Request, res: Response, next: NextFunction) {
  try {
    res.json({ success: true, ...(await accountLimitForAdmin(adminUserId(req))) });
  } catch (error) { next(error); }
}

/** Add employee: the ID the form opens with. */
export async function nextEmployeeIdHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.json({ success: true, ...(await nextEmployeeIdForAdmin(adminUserId(req))) });
  } catch (error) { next(error); }
}

/** Add employee: whether the ID HR typed is taken (`?employeeId=`), before the account is made. */
export async function checkEmployeeIdHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.json({ success: true, ...(await checkEmployeeIdForAdmin(adminUserId(req), req.query.employeeId)) });
  } catch (error) { next(error); }
}

export async function createEmployee(req: Request, res: Response, next: NextFunction) {
  try {
    const employee = await createEmployeeForAdmin(adminUserId(req), req.body ?? {});
    res.status(201).json({ success: true, employee });
  } catch (error) { next(error); }
}

/** One employee's month, day by day, as the app's calendar shows it. */
export async function employeeCalendarHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const calendar = await employeeCalendar(
      adminUserId(req),
      String(req.params.userId ?? ''),
      String(req.query.month ?? ''),
    );
    // Each day says whether HR may mark it now (the current pay period reaches back into last month).
    const markable = await markableDates(adminUserId(req), String(req.params.userId ?? ''), calendar.days.map((d) => d.date));
    res.status(200).json({ success: true, calendar: { ...calendar, days: calendar.days.map((d) => ({ ...d, canMark: markable.has(d.date) })) } });
  } catch (error) { next(error); }
}

/**
 * One employee's leave balance, as their app shows it: every type on their
 * template, entitled, used and left (read only: working it out writes nothing).
 * Someone in another company is not found.
 */
export async function employeeLeaveBalanceHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const [admin, employee] = await Promise.all([
      users().findOne({ userId: adminUserId(req) }, { projection: { _id: 0, org: 1 } }),
      users().findOne({ userId: String(req.params.userId ?? '') }, { projection: { _id: 0, userId: 1, org: 1 } }),
    ]);
    if (!admin?.org || !employee || employee.org !== admin.org) {
      res.status(404).json({ success: false, message: 'Employee not found' });
      return;
    }
    const year = req.query.year ? Number(req.query.year) : new Date().getUTCFullYear();
    const [balance, rules] = await Promise.all([getMyLeaveBalance(employee.userId, year), leaveRulesFor(employee.userId)]);
    // Unlimited leave (the template keeps no balance): every paid type reads "Unlimited", days taken told, nothing to edit.
    const shown = rules.balanceTracked === false
      ? { ...balance, unlimitedLeave: true, types: balance.types.map((t) => ('unpaid' in t && t.unpaid ? t : { key: t.key, name: t.name, total: 0, used: t.used, remaining: 0, unlimited: true as const })) }
      : balance;
    res.status(200).json({ success: true, balance: shown });
  } catch (error) { next(error); }
}

/** HR sets one leave type's total for the year; taken days stay as they are. */
export async function setEmployeeLeaveTotalHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const balance = await setLeaveTotal(adminUserId(req), String(req.params.userId ?? ''), req.params.type, req.body?.total, req.body?.year);
    res.status(200).json({ success: true, balance });
  } catch (error) { next(error); }
}

/** Time office › Leave balances: every active employee's balance for the year. */
export async function listLeaveBalancesHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(200).json({ success: true, ...(await listLeaveBalances(adminUserId(req), req.query.year)) });
  } catch (error) { next(error); }
}

/** The balance import: what a sheet would change (nothing is saved). */
export async function previewLeaveImportHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(200).json({ success: true, preview: await previewLeaveImport(adminUserId(req), req.body ?? {}) });
  } catch (error) { next(error); }
}

export async function applyLeaveImportHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(200).json({ success: true, result: await applyLeaveImport(adminUserId(req), String(req.params.importId ?? ''), req.body ?? {}) });
  } catch (error) { next(error); }
}

export async function cancelLeaveImportHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(200).json({ success: true, ...(await cancelLeaveImport(adminUserId(req), String(req.params.importId ?? ''))) });
  } catch (error) { next(error); }
}

/** People › Accesses: everyone with dashboard access and their tabs. */
export async function listAccessesHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(200).json({ success: true, ...(await listDashboardAccesses(adminUserId(req))) });
  } catch (error) { next(error); }
}

/** Give, change or remove one person's dashboard access and tabs. */
export async function setAccessHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const body = (req.body ?? {}) as { access?: unknown; admin?: unknown; tabs?: unknown; supportRole?: unknown };
    res.status(200).json({ success: true, ...(await setDashboardAccess(adminUserId(req), String(req.params.userId ?? ''), body)) });
  } catch (error) { next(error); }
}

/** HR marks one day on an employee's calendar (current month only). */
export async function setCalendarDayHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const mark = await setAttendanceOverride(
      adminUserId(req),
      String(req.params.userId ?? ''),
      String(req.params.date ?? ''),
      (req.body ?? {}) as { status?: unknown; note?: unknown; leaveType?: unknown; halfDay?: unknown; wfh?: unknown },
    );
    res.status(200).json({ success: true, mark: { ...mark, setAt: mark.setAt.toISOString() } });
  } catch (error) { next(error); }
}

/** HR takes a late or left-early mark off one day ({ mark: 'late' | 'early', removed: false } puts it back). */
export async function setMarkRemovedHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(200).json({ success: true, ...(await setMarkRemoved(adminUserId(req), String(req.params.userId ?? ''), String(req.params.date ?? ''), (req.body ?? {}) as { mark?: unknown; removed?: unknown })) });
  } catch (error) { next(error); }
}

/** HR takes their mark off a day; the day goes back to what the record says. */
export async function clearCalendarDayHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await clearAttendanceOverride(adminUserId(req), String(req.params.userId ?? ''), String(req.params.date ?? ''));
    res.status(200).json({ success: true, ...result });
  } catch (error) { next(error); }
}

/** HR files a document against an employee: one type, one file, appended. */
export async function addEmployeeDocumentHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const documents = await addEmployeeDocument(
      adminUserId(req),
      String(req.params.userId ?? ''),
      req.body?.type,
      req.file
        ? {
            originalName: req.file.originalname,
            contentType: req.file.mimetype,
            size: req.file.size,
            bytes: req.file.buffer,
          }
        : undefined,
      { seesDocuments: seesCandidateDocuments(req.auth?.user) },
    );
    res.status(201).json({ success: true, documents });
  } catch (error) { next(error); }
}

export async function removeEmployeeDocumentHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const documents = await removeEmployeeDocument(
      adminUserId(req),
      String(req.params.userId ?? ''),
      String(req.params.documentId ?? ''),
      { seesDocuments: seesCandidateDocuments(req.auth?.user) },
    );
    res.status(200).json({ success: true, documents });
  } catch (error) { next(error); }
}

/** An employee's documents: those HR filed (`source: 'filed'`), then their onboarding uploads (`source: 'onboarding'`). */
export async function listEmployeeDocumentsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const documents = await employeeDocumentsForAdmin(adminUserId(req), String(req.params.userId ?? ''), { seesDocuments: seesCandidateDocuments(req.auth?.user) });
    res.status(200).json({ success: true, documents });
  } catch (error) { next(error); }
}

/** HR toggles whether one employee may raise overtime requests. */
export async function updateOvertimeEligibility(req: Request, res: Response, next: NextFunction) {
  try {
    const eligible = req.body?.overtimeEligible;
    if (typeof eligible !== 'boolean') {
      throw new AdminError(400, 'overtimeEligible must be true or false');
    }
    const employee = await setOvertimeEligibilityForAdmin(
      adminUserId(req),
      String(req.params.userId ?? ''),
      eligible,
    );
    res.status(200).json({ success: true, employee });
  } catch (error) { next(error); }
}

/** Edits an employee's profile details: someone given the right, for themselves and their reports. */
export async function employeeTasks(req: Request, res: Response, next: NextFunction) {
  try { res.status(200).json({ success: true, ...(await peopleTasks(adminUserId(req))) }); } catch (error) { next(error); }
}
export async function employeeImportTemplate(req: Request, res: Response, next: NextFunction) {
  try { res.status(200).json({ success: true, ...(await importTemplate(adminUserId(req))) }); } catch (error) { next(error); }
}
export async function employeeImportPreview(req: Request, res: Response, next: NextFunction) {
  try { res.status(200).json({ success: true, preview: await previewImport(adminUserId(req), req.body ?? {}) }); } catch (error) { next(error); }
}
export async function employeeImportApply(req: Request, res: Response, next: NextFunction) {
  try { res.status(200).json({ success: true, result: await applyImport(adminUserId(req), String(req.params.importId ?? ''), req.body ?? {}) }); } catch (error) { next(error); }
}
export async function employeeImportCancel(req: Request, res: Response, next: NextFunction) {
  try { res.status(200).json({ success: true, ...(await cancelImport(adminUserId(req), String(req.params.importId ?? ''))) }); } catch (error) { next(error); }
}

export async function deleteEmployee(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await deleteEmployeeForAdmin(adminUserId(req), String(req.params.userId ?? ''), (req.body ?? {}).confirmName);
    res.status(200).json({ success: true, ...result });
  } catch (error) { next(error); }
}

// ---- Exits ----
const exitUser = (req: Request) => String(req.params.userId ?? '');
export async function exitDetailHandler(req: Request, res: Response, next: NextFunction) {
  try { res.status(200).json({ success: true, ...(await exitDetail(adminUserId(req), exitUser(req))) }); } catch (error) { next(error); }
}
export async function exitClearanceHandler(req: Request, res: Response, next: NextFunction) {
  try { res.status(200).json({ success: true, ...(await setClearance(adminUserId(req), exitUser(req), req.body ?? {})) }); } catch (error) { next(error); }
}
export async function exitInterviewHandler(req: Request, res: Response, next: NextFunction) {
  try { res.status(200).json({ success: true, ...(await saveInterview(adminUserId(req), exitUser(req), req.body ?? {})) }); } catch (error) { next(error); }
}
export async function exitCloseCaseHandler(req: Request, res: Response, next: NextFunction) {
  try { res.status(200).json({ success: true, ...(await closeCase(adminUserId(req), exitUser(req))) }); } catch (error) { next(error); }
}
/** POST …/exit/settlement/:action — line (change a line), days (a month's loss of pay days), approve, reopen, paid. */
export async function exitSettlementHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const action = String(req.params.action ?? '');
    if (!['line', 'days', 'approve', 'reopen', 'paid'].includes(action)) { res.status(404).json({ success: false, message: 'Unknown settlement action' }); return; }
    res.status(200).json({ success: true, ...(await settlementAction(adminUserId(req), exitUser(req), action as 'line' | 'days' | 'approve' | 'reopen' | 'paid', req.body ?? {})) });
  } catch (error) { next(error); }
}
export async function listExitsHandler(req: Request, res: Response, next: NextFunction) {
  try { res.status(200).json({ success: true, exits: await listExits(adminUserId(req)) }); } catch (error) { next(error); }
}
export async function exitSettingsHandler(req: Request, res: Response, next: NextFunction) {
  try { res.status(200).json({ success: true, ...(await exitSettings(adminUserId(req))) }); } catch (error) { next(error); }
}
export async function setExitSettingsHandler(req: Request, res: Response, next: NextFunction) {
  try { res.status(200).json({ success: true, ...(await setExitSettings(adminUserId(req), req.body ?? {})) }); } catch (error) { next(error); }
}
export async function recordExitHandler(req: Request, res: Response, next: NextFunction) {
  try { res.status(200).json({ success: true, exit: await recordExit(adminUserId(req), String(req.params.userId ?? ''), req.body ?? {}) }); } catch (error) { next(error); }
}
export async function withdrawExitHandler(req: Request, res: Response, next: NextFunction) {
  try { res.status(200).json({ success: true, ...(await withdrawExit(adminUserId(req), String(req.params.userId ?? ''))) }); } catch (error) { next(error); }
}
export async function endAccessNowHandler(req: Request, res: Response, next: NextFunction) {
  try { res.status(200).json({ success: true, exit: await endAccessNow(adminUserId(req), String(req.params.userId ?? '')) }); } catch (error) { next(error); }
}

export async function updateEmployeeDetails(req: Request, res: Response, next: NextFunction) {
  try {
    const employee = await updateEmployeeDetailsForAdmin(adminUserId(req), String(req.params.userId ?? ''), req.body ?? {});
    res.status(200).json({ success: true, employee });
  } catch (error) { next(error); }
}

// ---- Overrides (rules 6, 7, 8) ----
export async function decideLeave(req: Request, res: Response, next: NextFunction) {
  try {
    const leave = await adminDecideLeave(adminUserId(req), String(req.params.leaveId ?? ''), {
      decision: String(req.body.decision ?? ''),
      managerNote: req.body.managerNote == null ? undefined : String(req.body.managerNote),
    });
    res.status(200).json({ success: true, leave });
  } catch (error) {
    next(error);
  }
}

/** HR answers an employee's request to cancel an approved leave, as an override where the policy allows. */
/** HR cancels a leave (approved or pending) from the dashboard. */
export async function adminCancelLeaveHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const leave = await adminCancelLeave(adminUserId(req), String(req.params.leaveId ?? ''), { note: req.body?.note == null ? undefined : String(req.body.note) });
    res.status(200).json({ success: true, leave });
  } catch (error) {
    next(error);
  }
}

export async function decideLeaveCancellationHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const leave = await decideLeaveCancellation(adminUserId(req), String(req.params.leaveId ?? ''), {
      decision: String(req.body?.decision ?? ''),
      note: req.body?.note == null ? undefined : String(req.body.note),
    }, 'admin');
    res.status(200).json({ success: true, leave });
  } catch (error) {
    next(error);
  }
}

export async function decideRegularization(req: Request, res: Response, next: NextFunction) {
  try {
    const regularization = await adminDecideRegularization(
      adminUserId(req),
      String(req.params.regularizationId ?? ''),
      {
        decision: String(req.body.decision ?? ''),
        managerNote: req.body.managerNote == null ? undefined : String(req.body.managerNote),
      },
    );
    res.status(200).json({ success: true, regularization });
  } catch (error) {
    next(error);
  }
}

export async function decideOvertime(req: Request, res: Response, next: NextFunction) {
  try {
    const overtime = await adminDecideOvertime(
      adminUserId(req),
      String(req.params.overtimeId ?? ''),
      {
        decision: String(req.body.decision ?? ''),
        managerNote: req.body.managerNote == null ? undefined : String(req.body.managerNote),
        compensation: req.body.compensation,
      },
    );
    res.status(200).json({ success: true, overtime });
  } catch (error) {
    next(error);
  }
}

// ---- Claim projects (features.claimProjects): grouped by Suwi, corrected by HR ----
export async function listClaimProjectsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(200).json({ success: true, projects: await listClaimProjects(adminUserId(req)) });
  } catch (error) {
    next(error);
  }
}

export async function moveClaimProjectHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await moveClaimToProject(adminUserId(req), String(req.params.claimId ?? ''), req.body ?? {});
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
}

export async function renameClaimProjectHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const project = await renameClaimProject(adminUserId(req), String(req.params.projectId ?? ''), req.body?.name);
    res.status(200).json({ success: true, project });
  } catch (error) {
    next(error);
  }
}

export async function mergeClaimProjectsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await mergeClaimProjects(adminUserId(req), String(req.params.projectId ?? ''), req.body?.intoId);
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
}

export async function decideReimbursement(req: Request, res: Response, next: NextFunction) {
  try {
    const claim = await adminDecideReimbursement(
      adminUserId(req),
      String(req.params.claimId ?? ''),
      String(req.body.decision ?? ''),
      req.body.managerNote == null ? undefined : String(req.body.managerNote),
    );
    res.status(200).json({ success: true, claim });
  } catch (error) {
    next(error);
  }
}
