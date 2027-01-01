import { Router } from 'express';
import multer from 'multer';
import { MULTER_FILE_LIMIT, UTF8_FILE_NAMES } from '../services/lifecycle/files';
import {
  liabilitySummaryHandler,
  paymentDetailsHandler,
  saveBankFileSettingsHandler,
  payrollDashboardHandler,
  payrollSummaryHandler,
  ptAnnualReturnHandler,
  ptSummaryHandler,
  salaryRegisterHandler,
} from '../controllers/payrollReports.controller';
import {
  addExpenseHeadHandler,
  getMonthExpensesHandler,
  importMonthExpensesHandler,
  listExpenseHeadsHandler,
  manpowerCostReportHandler,
  removeExpenseHeadHandler,
  renameExpenseHeadHandler,
  saveMonthExpensesHandler,
} from '../controllers/manpowerCost.controller';
import {
  checkCostingLineHandler,
  getCostingSetupHandler,
  getMonthlyCostingHandler,
  saveCostingSetupHandler,
  saveMonthlyCostingHandler,
  saveCostingProductionHandler,
  addCostingBillHandler,
  importCostingBillsHandler,
  listCostingBillsHandler,
  decideCostingBillsHandler,
  costingBillFileHandler,
} from '../controllers/monthlyCosting.controller';
import {
  assignPaidDaysTemplateHandler,
  createPaidDaysTemplateHandler,
  deletePaidDaysTemplateHandler,
  listPaidDaysTemplatesHandler,
  makeDefaultPaidDaysTemplateHandler,
  updatePaidDaysTemplateHandler,
} from '../controllers/paidDaysTemplate.controller';
import {
  createPayHeadHandler,
  deletePayHeadHandler,
  getPayHeadHandler,
  listPayHeadsHandler,
  listStandardComponentsHandler,
  updatePayHeadHandler,
} from '../controllers/payHead.controller';
import {
  deleteStateRuleHandler,
  getStateRuleHandler,
  listStateRulesHandler,
  upsertStateRuleHandler,
} from '../controllers/statutory.controller';
import {
  getStatutorySettingsHandler,
  updateStatutorySettingsHandler,
} from '../controllers/statutorySettings.controller';
import {
  getSalaryStructureHandler,
  listSalaryStructuresHandler,
  previewSalaryStructureHandler,
  upsertSalaryStructureHandler,
} from '../controllers/salaryStructure.controller';
import {
  createSalaryTemplateHandler,
  deleteSalaryTemplateHandler,
  getSalaryTemplateHandler,
  listSalaryTemplatesHandler,
  previewSalaryTemplateHandler,
  updateSalaryTemplateHandler,
} from '../controllers/salaryTemplate.controller';
import {
  createRunHandler,
  decideRunHandler,
  getRunHandler,
  tdsWorksheetHandler,
  listRunsHandler,
  markRunPaidHandler,
  recallRunHandler,
  recomputeRunHandler,
  submitRunHandler,
  checkRulesHandler,
  demoResetHandler,
  demoResetPreviewHandler,
  clearReviewHandler,
  reviewCheckHandler,
  runChangesHandler,
  runChecksHandler,
  runExportedHandler,
} from '../controllers/payrollRun.controller';
import { getOrgSetupHandler, updateOrgSetupHandler } from '../controllers/orgSetup.controller';
import { assignTemplatePeopleHandler, peopleWithoutSalaryHandler } from '../controllers/salaryTemplatePeople.controller';
import {
  copyStatutoryConfigHandler,
  copyTdsConfigHandler,
  getStatutoryConfigHandler,
  getTdsConfigHandler,
  putStatutoryConfigHandler,
  putTdsConfigHandler,
} from '../controllers/payrollConfig.controller';
import { getPaymentDetailsHandler, setPaymentDetailsHandler } from '../controllers/employeePayment.controller';
import { getDeclarationHandler, setDeclarationHandler } from '../controllers/tds.controller';
import {
  hrDecideProofHandler, hrEpfBalanceHandler, hrFbpDecideHandler, hrFbpPendingCountHandler, hrFbpRequestsHandler, hrFbpSplitsHandler, hrGetAppSettingsHandler, hrSetEpfBalanceHandler, hrListProofsHandler, hrProofFileHandler, hrSetAppSettingsHandler, hrSplitHandler,
} from '../controllers/employeePayroll.controller';
import {
  hrBulkUploadForm16Handler, hrDeleteForm16Handler, hrForm16FileHandler, hrForm16Handler, hrUploadForm16Handler,
} from '../controllers/form16.controller';
import { uploadForm16File, uploadForm16Files } from '../middleware/form16-upload.middleware';
import { requireAuth } from '../middleware/auth.middleware';
import { requireDashboardAccess, requireDashboardTabs } from '../middleware/admin.middleware';

// Payroll configuration surface. Like the rest of the HR dashboard, every route
// requires an authenticated user who additionally has dashboardAccess.
export const payrollRouter = Router();
// Tabs too: someone given only some tabs in People › Accesses can't read what
// people earn through the payroll APIs.
payrollRouter.use(requireAuth, requireDashboardAccess, requireDashboardTabs);

// Organisation setup — Pay Schedule (ORG-3) + Statutory Registration (ORG-2).
payrollRouter.get('/org-setup', getOrgSetupHandler);
payrollRouter.put('/org-setup', updateOrgSetupHandler);

// Pay Head Master — the org's reusable component catalog (PRD §5.3).
payrollRouter.get('/pay-heads', listPayHeadsHandler);
payrollRouter.post('/pay-heads', createPayHeadHandler);
// The built-in standard components this org hasn't added yet (nothing saved).
payrollRouter.get('/pay-heads/standard', listStandardComponentsHandler);
payrollRouter.get('/pay-heads/:payHeadId', getPayHeadHandler);
payrollRouter.patch('/pay-heads/:payHeadId', updatePayHeadHandler);
payrollRouter.delete('/pay-heads/:payHeadId', deletePayHeadHandler);

// The national figures payroll is worked out on, one set per FY (?fy=2026-27):
// EPF, ESI, bonus, Meal Card, each state's PT / LWF, and the income tax rows.
// Anyone with payroll access reads; only a platform admin writes (they serve
// every company). See docs/payroll-config-api.md.
payrollRouter.get('/statutory-config', getStatutoryConfigHandler);
payrollRouter.put('/statutory-config', putStatutoryConfigHandler);
payrollRouter.post('/statutory-config', copyStatutoryConfigHandler);
payrollRouter.get('/tds-config', getTdsConfigHandler);
payrollRouter.put('/tds-config', putTdsConfigHandler);
payrollRouter.post('/tds-config', copyTdsConfigHandler);

// Statutory Calculation Engine — the org's statutory settings and its own
// per-state overrides (PRD §5.5, PT/LWF/Bonus) over the FY's national row.
payrollRouter.get('/statutory-settings', getStatutorySettingsHandler);
payrollRouter.put('/statutory-settings', updateStatutorySettingsHandler);
payrollRouter.get('/statutory-rules', listStateRulesHandler);
payrollRouter.get('/statutory-rules/:state', getStateRuleHandler);
payrollRouter.put('/statutory-rules/:state', upsertStateRuleHandler);
payrollRouter.delete('/statutory-rules/:state', deleteStateRuleHandler);

// Salary Templates (Pay Groups) — reusable structures assigned to employees.
payrollRouter.get('/salary-templates', listSalaryTemplatesHandler);
payrollRouter.post('/salary-templates', createSalaryTemplateHandler);
payrollRouter.post('/salary-templates/preview', previewSalaryTemplateHandler);
payrollRouter.get('/salary-templates/:code', getSalaryTemplateHandler);
payrollRouter.put('/salary-templates/:code', updateSalaryTemplateHandler);
payrollRouter.delete('/salary-templates/:code', deleteSalaryTemplateHandler);
// Put people on a template (each with an annual CTC and the day it applies from), from its Edit employees.
payrollRouter.post('/salary-templates/:code/people', assignTemplatePeopleHandler);
// Who a run for the period leaves out: still here, joined by its end, no live salary.
payrollRouter.get('/people-without-salary', peopleWithoutSalaryHandler);

// Paid Days Templates — how attendance becomes paid days, per person; one Default per company.
payrollRouter.get('/paid-days-templates', listPaidDaysTemplatesHandler);
payrollRouter.post('/paid-days-templates', createPaidDaysTemplateHandler);
payrollRouter.put('/paid-days-templates/:code', updatePaidDaysTemplateHandler);
payrollRouter.delete('/paid-days-templates/:code', deletePaidDaysTemplateHandler);
payrollRouter.post('/paid-days-templates/:code/default', makeDefaultPaidDaysTemplateHandler);
payrollRouter.put('/salary-structures/:userId/paid-days-template', assignPaidDaysTemplateHandler);

// Salary Structure — per-employee assignment of a template (PRD §5.6). `preview`
// computes without saving, powering the live editor.
payrollRouter.get('/salary-structures', listSalaryStructuresHandler);
payrollRouter.get('/salary-structures/:userId', getSalaryStructureHandler);
payrollRouter.put('/salary-structures/:userId', upsertSalaryStructureHandler);
payrollRouter.post('/salary-structures/:userId/preview', previewSalaryStructureHandler);

// Payroll Run & Payslip (PRD §6) — a run is an object with a lifecycle:
// draft -> submit -> approve/reject -> paid, with recall back to draft.
payrollRouter.get('/runs', listRunsHandler);
payrollRouter.post('/runs', createRunHandler);
payrollRouter.get('/runs/:runId', getRunHandler);
payrollRouter.post('/runs/:runId/recompute', recomputeRunHandler);
payrollRouter.post('/runs/:runId/submit', submitRunHandler);
payrollRouter.post('/runs/:runId/decision', decideRunHandler);
payrollRouter.post('/runs/:runId/recall', recallRunHandler);
payrollRouter.post('/runs/:runId/mark-paid', markRunPaidHandler);
// Payroll run checks (features.payrollChecks; 403 elsewhere): the checks, the manual changes,
// a row accepted with a reason, the sheet downloaded, and the company's limits.
payrollRouter.get('/runs/:runId/checks', runChecksHandler);
payrollRouter.get('/runs/:runId/changes', runChangesHandler);
payrollRouter.post('/runs/:runId/checks/review', reviewCheckHandler);
payrollRouter.post('/runs/:runId/checks/unreview', clearReviewHandler);
payrollRouter.post('/runs/:runId/exported', runExportedHandler);
payrollRouter.put('/check-rules', checkRulesHandler);
// Demo reset (features.demoReset: the payroll demo company only; 403 elsewhere): what it removes, and the reset.
payrollRouter.get('/demo-reset', demoResetPreviewHandler);
payrollRouter.post('/demo-reset', demoResetHandler);
// Payroll reports and the payroll dashboard (finished runs; ?includeDrafts=true previews the rest).
payrollRouter.get('/reports/dashboard', payrollDashboardHandler);
payrollRouter.get('/reports/payroll-summary', payrollSummaryHandler);
payrollRouter.get('/reports/salary-register', salaryRegisterHandler);
payrollRouter.get('/reports/liability-summary', liabilitySummaryHandler);
payrollRouter.get('/reports/pt-summary', ptSummaryHandler);
payrollRouter.get('/reports/pt-annual', ptAnnualReturnHandler);
payrollRouter.get('/runs/:runId/payment-details', paymentDetailsHandler);
// Manpower costing (features.manpowerCosting; 403 elsewhere): the company's expense heads, each person's
// expenses for a month (typed, or a sheet: without `apply` the import only says what would change), and
// the month's cost by location.
payrollRouter.get('/manpower-cost/heads', listExpenseHeadsHandler);
payrollRouter.post('/manpower-cost/heads', addExpenseHeadHandler);
payrollRouter.patch('/manpower-cost/heads/:headId', renameExpenseHeadHandler);
payrollRouter.delete('/manpower-cost/heads/:headId', removeExpenseHeadHandler);
payrollRouter.get('/manpower-cost/expenses', getMonthExpensesHandler);
payrollRouter.put('/manpower-cost/expenses', saveMonthExpensesHandler);
payrollRouter.post('/manpower-cost/expenses/import', importMonthExpensesHandler);
payrollRouter.get('/manpower-cost/report', manpowerCostReportHandler);
// Monthly costing (features.monthlyCosting; 403 elsewhere): the company's lines (a machine at a plant) and
// columns, a month's figures line by line, and passing a line's figures ("OK").
payrollRouter.get('/monthly-costing/setup', getCostingSetupHandler);
payrollRouter.put('/monthly-costing/setup', saveCostingSetupHandler);
payrollRouter.get('/monthly-costing/month', getMonthlyCostingHandler);
payrollRouter.put('/monthly-costing/month', saveMonthlyCostingHandler);
payrollRouter.post('/monthly-costing/check', checkCostingLineHandler);
payrollRouter.put('/monthly-costing/production', saveCostingProductionHandler);
// Bills per line and head, with a copy, OK'd before they count.
const billCopy = multer({ storage: multer.memoryStorage(), limits: { fileSize: MULTER_FILE_LIMIT, files: 1 }, ...UTF8_FILE_NAMES }).single('file');
payrollRouter.get('/monthly-costing/bills', listCostingBillsHandler);
payrollRouter.post('/monthly-costing/bills', billCopy, addCostingBillHandler);
payrollRouter.post('/monthly-costing/bills/import', importCostingBillsHandler);
payrollRouter.post('/monthly-costing/bills/decide', decideCostingBillsHandler);
payrollRouter.get('/monthly-costing/bills/:id/file', costingBillFileHandler);
// The company's codes for the bank's bulk-payment file (Payroll Runs › Bank file).
payrollRouter.put('/bank-file-settings', saveBankFileSettingsHandler);
// A payslip's TDS work sheet, as Zoho lays it out.
payrollRouter.get('/payslips/:payslipId/tds-sheet', tdsWorksheetHandler);

// One employee's bank account, PAN and UAN: encrypted at rest, shown in full
// only to people with payroll access, masked to everyone else.
payrollRouter.get('/employees/:userId/payment-details', getPaymentDetailsHandler);
payrollRouter.put('/employees/:userId/payment-details', setPaymentDetailsHandler);

// One employee's income tax regime and declarations for a FY (?fy=2026-27).
payrollRouter.get('/employees/:userId/tax-declaration', getDeclarationHandler);
payrollRouter.put('/employees/:userId/tax-declaration', setDeclarationHandler);

// The proofs employees upload for their investment declarations: list, open, approve or reject.
payrollRouter.get('/investment-proofs', hrListProofsHandler);
payrollRouter.get('/investment-proofs/:proofId/file', hrProofFileHandler);
payrollRouter.post('/investment-proofs/:proofId/decision', hrDecideProofHandler);

// Form 16 (HR uploads it; Sowaka does not generate it): who has one for a FY (?fy=2025-26),
// one person's file, a batch named by PAN or employee ID, open and remove.
payrollRouter.get('/form16', hrForm16Handler);
payrollRouter.post('/form16/bulk', uploadForm16Files, hrBulkUploadForm16Handler);
payrollRouter.post('/form16/employees/:userId', uploadForm16File, hrUploadForm16Handler);
payrollRouter.get('/form16/:documentId/file', hrForm16FileHandler);
payrollRouter.delete('/form16/:documentId', hrDeleteForm16Handler);

// FBP (Payroll › FBP requests, FBP splits): the FBP bills to approve or reject (?fy=2026-27),
// the pending count for the sidebar, a decision, and every employee's split for a FY.
payrollRouter.get('/fbp/requests', hrFbpRequestsHandler);
payrollRouter.get('/fbp/requests/pending-count', hrFbpPendingCountHandler);
payrollRouter.post('/fbp/requests/:billId/decision', hrFbpDecideHandler);
payrollRouter.get('/fbp/splits', hrFbpSplitsHandler);

// One employee's flexible split for a FY (?fy=2026-27): the one in force and every version.
payrollRouter.get('/employees/:userId/flexible-split', hrSplitHandler);

// One employee's PF balance as read off their EPFO passbook (Sowaka cannot read EPFO); the newest entry wins.
payrollRouter.get('/employees/:userId/epf-balance', hrEpfBalanceHandler);
payrollRouter.put('/employees/:userId/epf-balance', hrSetEpfBalanceHandler);

// The app's Payroll for this company: on/off, and the deadlines its screens use.
payrollRouter.get('/employee-app-settings', hrGetAppSettingsHandler);
payrollRouter.put('/employee-app-settings', hrSetAppSettingsHandler);

