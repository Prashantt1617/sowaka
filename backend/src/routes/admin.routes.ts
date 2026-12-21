import { employeeDetailsForHrHandler, reviewEmployeeDocumentHandler, reviewEmployeeSectionHandler } from '../controllers/employee-details.controller';
import { Router } from 'express';
import {
  assignOvertimeTemplateHandler, createOvertimeTemplateHandler, deleteOvertimeTemplateHandler, listOvertimeTemplatePeopleHandler,
  listOvertimeTemplatesHandler, makeDefaultOvertimeTemplateHandler, updateOvertimeTemplateHandler,
} from '../controllers/overtimeTemplate.controller';
import { employeePayslipsHandler } from '../controllers/payrollRun.controller';
import {
  addEmployeeDocumentHandler,
  attendanceReportHandler,
  employeeActivityHandler,
  accountLimit,
  checkEmployeeIdHandler,
  nextEmployeeIdHandler,
  createEmployee,
  decideLeave,
  decideLeaveCancellationHandler,
  adminCancelLeaveHandler,
  decideOvertime,
  decideRegularization,
  decideReimbursement,
  listClaimProjectsHandler,
  mergeClaimProjectsHandler,
  moveClaimProjectHandler,
  renameClaimProjectHandler,
  deleteOfficeHandler,
  listOfficesHandler,
  listOutOfLocation,
  payCycleHandler,
  punchLogHandler,
  saveOfficeHandler,
  employeeCalendarHandler,
  employeeLeaveBalanceHandler,
  setEmployeeLeaveTotalHandler,
  listLeaveBalancesHandler,
  previewLeaveImportHandler,
  applyLeaveImportHandler,
  cancelLeaveImportHandler,
  setCalendarDayHandler,
  setMarkRemovedHandler,
  clearCalendarDayHandler,
  listAccessesHandler,
  setAccessHandler,
  getCompanySettingsHandler,
  getOrganisationProfileHandler,
  listEmployees,
  listFeedback,
  listLeaves,
  listOvertime,
  listRegularizations,
  listReimbursements,
  removeEmployeeDocumentHandler,
  listEmployeeDocumentsHandler,
  updateCompanySettingsHandler,
  updateOrganisationProfileHandler,
  updateEmployeeDetails,
  deleteEmployee,
  employeeImportTemplate,
  employeeTasks,
  employeeImportPreview,
  employeeImportApply,
  employeeImportCancel,
  updateOvertimeEligibility, listExitsHandler, exitSettingsHandler, setExitSettingsHandler, recordExitHandler, withdrawExitHandler, endAccessNowHandler,
  exitDetailHandler, exitClearanceHandler, exitInterviewHandler, exitCloseCaseHandler, exitSettlementHandler } from '../controllers/admin.controller';
import { requireAuth } from '../middleware/auth.middleware';
import { requireTeamScope } from '../middleware/team-scope.middleware';
import { uploadEmployeeDocumentFile } from '../middleware/employee-document-upload.middleware';
import { requireDashboardAccess, requireDashboardAdmin, requireDashboardTabs } from '../middleware/admin.middleware';
import {
  createShiftHandler,
  assignShiftHandler,
  deleteShiftHandler,
  getShiftPolicyHandler,
  shiftAudienceHandler,
  unassignShiftHandler,
  listShiftsHandler,
  saveShiftPolicyHandler,
  setDefaultShiftHandler,
  updateShiftHandler,
} from '../controllers/shift.controller';
import {
  createReimbursementTypeHandler,
  deleteReimbursementTypeHandler,
  listReimbursementTypesHandler,
  updateReimbursementTypeHandler,
} from '../controllers/reimbursement-type.controller';
import { adminListReports, adminReviewReport } from '../controllers/moderation.controller';
import {
  adminPoliciesHandler, createPolicyHandler, deletePolicyHandler, reorderPoliciesHandler, updatePolicyHandler,
} from '../controllers/policy-document.controller';
import { adminFaceChecks, adminFaceOverview, adminFaceReset, adminFaceSettings } from '../controllers/face.controller';
import { answerSetupItemHandler, reopenSetupItemHandler, setupTrackerHandler, uploadSetupItemHandler } from '../controllers/setupTracker.controller';
import { adminCreateGame, adminDeleteGame, adminListGames, adminPublishGame, adminUpdateGame } from '../controllers/game.controller';

// HR dashboard surface: org-wide reads + request overrides. Every route requires
// an authenticated user (requireAuth) who additionally has dashboardAccess.
export const adminRouter = Router();
adminRouter.use(requireAuth, requireDashboardAccess, requireDashboardTabs, requireTeamScope);

// People › Accesses: who sees which tabs. A dashboard admin's alone.
adminRouter.get('/accesses', requireDashboardAdmin, listAccessesHandler);
adminRouter.put('/accesses/:userId', requireDashboardAdmin, setAccessHandler);

// Org-wide lists (rule 5)
adminRouter.get('/leaves', listLeaves);
adminRouter.get('/overtime', listOvertime);
adminRouter.get('/reimbursements', listReimbursements);
// Attendance corrections across the org — the manager inbox only shows a
// manager their own; HR reviews every one of them.
adminRouter.get('/regularizations', listRegularizations);
// Punches taken away from every office — what HR reads as "OOL check-ins".
adminRouter.get('/out-of-location', listOutOfLocation);
adminRouter.get('/punch-log', punchLogHandler);
adminRouter.get('/pay-cycle', payCycleHandler);
// Face ID: the company's switches, who has set it up, resets and the check log.
adminRouter.get('/face-id', adminFaceOverview);
adminRouter.patch('/face-id/settings', adminFaceSettings);
adminRouter.delete('/face-id/people/:userId', adminFaceReset);
adminRouter.get('/face-id/checks', adminFaceChecks);
// The offices a geotagged punch is checked against.
adminRouter.get('/offices', listOfficesHandler);
adminRouter.post('/offices', saveOfficeHandler);
adminRouter.patch('/offices/:officeId', saveOfficeHandler);
adminRouter.delete('/offices/:officeId', deleteOfficeHandler);
adminRouter.get('/feedback', listFeedback);
// People › Import: preview a sheet of employee details, then apply it once HR approves (dashboard admins).
// Setup › Setup tracker: questions about the company's people, answered one at a time (dashboard admins; the service checks).
adminRouter.get('/setup-tracker', setupTrackerHandler);
adminRouter.post('/setup-tracker/items/:itemId/answer', answerSetupItemHandler);
adminRouter.post('/setup-tracker/items/:itemId/upload', uploadEmployeeDocumentFile, uploadSetupItemHandler);
adminRouter.post('/setup-tracker/items/:itemId/reopen', reopenSetupItemHandler);

adminRouter.get('/employees/tasks', employeeTasks);
adminRouter.get('/employees/import/template', employeeImportTemplate);
adminRouter.post('/employees/import/preview', employeeImportPreview);
adminRouter.post('/employees/import/:importId/apply', employeeImportApply);
adminRouter.post('/employees/import/:importId/cancel', employeeImportCancel);
adminRouter.get('/employees', listEmployees);
adminRouter.post('/employees', createEmployee);
adminRouter.get('/account-limit', accountLimit);
// Add employee: the next employee ID after the company's highest, and whether a typed one is taken.
adminRouter.get('/employee-id/next', nextEmployeeIdHandler);
adminRouter.get('/employee-id/check', checkEmployeeIdHandler);
// Per-employee overtime eligibility (HR-controlled)
adminRouter.patch('/employees/:userId/overtime-eligibility', updateOvertimeEligibility);
// Setup › Attendance › Overtime templates: the rules, who approves, and who is on each.
adminRouter.get('/overtime-templates', listOvertimeTemplatesHandler);
adminRouter.get('/overtime-templates/people', listOvertimeTemplatePeopleHandler);
adminRouter.post('/overtime-templates', createOvertimeTemplateHandler);
adminRouter.put('/overtime-templates/:code', updateOvertimeTemplateHandler);
adminRouter.delete('/overtime-templates/:code', deleteOvertimeTemplateHandler);
adminRouter.post('/overtime-templates/:code/default', makeDefaultOvertimeTemplateHandler);
adminRouter.put('/overtime-templates/:code/people', assignOvertimeTemplateHandler);
// Profile details, by someone given the right (User.canEditEmployeeDetails): their own and their reports'.
// Documents and details on the employee's profile (features.employeeDetails).
adminRouter.get('/employees/:userId/details', employeeDetailsForHrHandler);
adminRouter.post('/employees/:userId/details/sections/:key/review', reviewEmployeeSectionHandler);
adminRouter.post('/employees/:userId/details/documents/:key/review', reviewEmployeeDocumentHandler);
adminRouter.patch('/employees/:userId', updateEmployeeDetails);
// Exits: record (or change) one, withdraw it before it takes effect, end access at once; the company's list.
adminRouter.get('/exits', listExitsHandler);
adminRouter.get('/exit-settings', exitSettingsHandler);
adminRouter.put('/exit-settings', setExitSettingsHandler);
adminRouter.put('/employees/:userId/exit', recordExitHandler);
adminRouter.delete('/employees/:userId/exit', withdrawExitHandler);
adminRouter.post('/employees/:userId/exit/end-access', endAccessNowHandler);
adminRouter.get('/employees/:userId/exit', exitDetailHandler);
adminRouter.put('/employees/:userId/exit/clearance', exitClearanceHandler);
adminRouter.put('/employees/:userId/exit/interview', exitInterviewHandler);
adminRouter.post('/employees/:userId/exit/close-case', exitCloseCaseHandler);
adminRouter.post('/employees/:userId/exit/settlement/:action', exitSettlementHandler);
// Delete an employee for good (dashboard admins; their name typed to confirm).
adminRouter.delete('/employees/:userId', deleteEmployee);
// Who changed what on them: details, manager, shift and templates.
adminRouter.get('/employees/:userId/activity', employeeActivityHandler);
// One person's month, graded the way the report grades it.
adminRouter.get('/employees/:userId/calendar', employeeCalendarHandler);
// One employee's leave balance, as their app shows it (read only).
adminRouter.get('/employees/:userId/leave-balance', employeeLeaveBalanceHandler);
// HR sets a leave type's total for the year (taken days are not touched).
adminRouter.put('/employees/:userId/leave-balance/:type', setEmployeeLeaveTotalHandler);
// Time office › Leave balances: everyone's balance, and the Excel import that sets them (approved before it saves).
adminRouter.get('/leave-balances', listLeaveBalancesHandler);
adminRouter.post('/leave-balances/import/preview', previewLeaveImportHandler);
adminRouter.post('/leave-balances/import/:importId/apply', applyLeaveImportHandler);
adminRouter.post('/leave-balances/import/:importId/cancel', cancelLeaveImportHandler);
// HR marks a day of the current month; it outranks punches, leave and holidays everywhere.
adminRouter.put('/employees/:userId/calendar/:date', setCalendarDayHandler);
adminRouter.delete('/employees/:userId/calendar/:date', clearCalendarDayHandler);
adminRouter.put('/employees/:userId/calendar/:date/marks', setMarkRemovedHandler);
// Every payslip a payroll run has produced for them.
adminRouter.get('/employees/:userId/payslips', employeePayslipsHandler);
// Documents filed against an employee — offer letter, ID proof and the like. The list (and each
// change's answer) also carries their onboarding uploads, marked `source: 'onboarding'`.
adminRouter.get('/employees/:userId/documents', listEmployeeDocumentsHandler);
adminRouter.post('/employees/:userId/documents', uploadEmployeeDocumentFile, addEmployeeDocumentHandler);
adminRouter.delete('/employees/:userId/documents/:documentId', removeEmployeeDocumentHandler);
adminRouter.get('/games', adminListGames);
adminRouter.post('/games', adminCreateGame);
adminRouter.patch('/games/:gameId', adminUpdateGame);
adminRouter.delete('/games/:gameId', adminDeleteGame);
adminRouter.post('/games/:gameId/publish', adminPublishGame);

// Connect moderation: what employees have reported, and closing those reports.
// Removing the content itself goes through the existing Connect delete route,
// which dashboard access already allows.
adminRouter.get('/connect/reports', adminListReports);
adminRouter.patch('/connect/reports/:reportId', adminReviewReport);

// Shifts › Policies — the org-wide setup. The half-day and full-day hour
// thresholds and the late / early-out grace live here, and the app grades every
// attendance day against them. Each tab PATCHes only the fields it owns.
adminRouter.get('/shift-policy', getShiftPolicyHandler);
adminRouter.patch('/shift-policy', saveShiftPolicyHandler);

// Shift templates — the working window a shift opens and closes on, and the
// vehicle a policy gets assigned to people by.
adminRouter.get('/shifts', listShiftsHandler);
adminRouter.post('/shifts', createShiftHandler);
adminRouter.patch('/shifts/:shiftId', updateShiftHandler);
adminRouter.delete('/shifts/:shiftId', deleteShiftHandler);
// Bulk assignment: resolve a rule set to people, then move the chosen ones onto
// the template. Everyone not on a template follows the org policy.
adminRouter.post('/shifts/audience', shiftAudienceHandler);
adminRouter.post('/shifts/:shiftId/assign', assignShiftHandler);
adminRouter.post('/shifts/:shiftId/unassign', unassignShiftHandler);
// The template everyone not assigned elsewhere follows.
adminRouter.post('/shifts/:shiftId/default', setDefaultShiftHandler);


// Claims — the expense types an org lets people claim against, and what each
// is capped at. The cap is enforced when a claim is created, not just shown.
adminRouter.get('/reimbursement-types', listReimbursementTypesHandler);
adminRouter.post('/reimbursement-types', createReimbursementTypeHandler);
adminRouter.patch('/reimbursement-types/:typeId', updateReimbursementTypeHandler);
adminRouter.delete('/reimbursement-types/:typeId', deleteReimbursementTypeHandler);
// Setup › Policies: the company's policies as the app shows them under Actions › View Policies.
adminRouter.get('/policies', adminPoliciesHandler);
adminRouter.post('/policies', createPolicyHandler);
adminRouter.put('/policies/order', reorderPoliciesHandler);
adminRouter.patch('/policies/:key', updatePolicyHandler);
adminRouter.delete('/policies/:key', deletePolicyHandler);

// Company settings: week-off days + per-team overtime toggle
adminRouter.get('/company/settings', getCompanySettingsHandler);
adminRouter.patch('/company/settings', updateCompanySettingsHandler);
// The Organisation page: names, filing address and contact emails.
adminRouter.get('/company/profile', getOrganisationProfileHandler);
adminRouter.put('/company/profile', updateOrganisationProfileHandler);

// Reports — attendance for a date range, graded per employee against their own
// template and grouped by how that team's punches are captured.
adminRouter.get('/reports/attendance', attendanceReportHandler);

// Overrides / dashboard-only decisions (rules 3, 6, 7, 8)
adminRouter.patch('/leaves/:leaveId/decision', decideLeave);
adminRouter.patch('/leaves/:leaveId/cancellation', decideLeaveCancellationHandler);
adminRouter.post('/leaves/:leaveId/cancel', adminCancelLeaveHandler);
adminRouter.patch('/overtime/:overtimeId/decision', decideOvertime);
adminRouter.patch('/reimbursements/:claimId/decision', decideReimbursement);
// Claim projects (features.claimProjects; 403 elsewhere): Suwi groups typed names, HR corrects.
adminRouter.get('/claim-projects', listClaimProjectsHandler);
adminRouter.patch('/reimbursements/:claimId/project', moveClaimProjectHandler);
adminRouter.patch('/claim-projects/:projectId', renameClaimProjectHandler);
adminRouter.post('/claim-projects/:projectId/merge', mergeClaimProjectsHandler);
adminRouter.patch('/regularizations/:regularizationId/decision', decideRegularization);
