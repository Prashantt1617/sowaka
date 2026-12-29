/**
 * The HR dashboard's tabs, by the view key the dashboard uses, and the API
 * paths each one needs. An admin (or anyone with no tab list) can open all of
 * them; everyone else only the tabs People › Accesses gives them, and the
 * server refuses the APIs behind the rest.
 */
export const DASHBOARD_TABS = [
  'organisation', 'overview',
  'leave', 'overtime', 'attendance', 'oolcheckins',
  'departments', 'designations', 'employees', 'orgchart', 'usersroles',
  // Not a sidebar tab: the Salary details tab on an employee's profile, given
  // on its own because opening Employees should not show what people earn.
  'salarydetails',
  'holidaybank', 'shifttypes', 'shiftbulk', 'offices', 'faceid',
  'kpi', 'kpitemplates', 'kpibulk', 'feedback', 'cycle',
  'attendancereport',
  'payschedule', 'taxdetails', 'payheads', 'statutorycomponents', 'templates', 'paiddays', 'payruns', 'payrolldash', 'payrollreports', 'payrollbulk',
  // FBP requests and FBP splits come with payroll access (Payroll Runs or Salary details); they can be given on their own too.
  'fbprequests', 'fbpsplits',
  'reimbursements', 'reimbursementtypes',
  // Engagement. Replaced Connect's engagementposts, relaygame and contentreports
  // (scripts/engagement-tabs-migrate.ts moved stored lists over).
  'appusage', 'feed', 'engagementplan', 'contests', 'games',
  // Only for a company with features.placements; its routes check that too.
  'placements',
  // Only for a company with features.erp; its routes check that too. One tab for the whole ERP section.
  'erp',
  // Employee lifecycle: only for a company with features.lifecycle; its routes check that too.
  'onboarding', 'offboarding', 'exit_insights', 'lifecycle_documents', 'lifecycle_templates',
] as const;
export type DashboardTab = (typeof DASHBOARD_TABS)[number];

/** The Employee lifecycle group's tabs (GET /admin/lifecycle/settings lists the ones a person has). */
export const LIFECYCLE_TABS = ['onboarding', 'offboarding', 'exit_insights', 'lifecycle_documents', 'lifecycle_templates'] as const satisfies readonly DashboardTab[];

type Rule = { path: RegExp; read?: DashboardTab[]; write?: DashboardTab[] };

/**
 * First match wins. `read` gates GET, `write` everything else; a side left out
 * is open to anyone with dashboard access (shared lookups like the employee
 * list, offices or shift templates that many tabs read). Paths not listed are
 * open: the rules guard what is sensitive, not every lookup.
 */
const RULES: Rule[] = [
  // Who sees what is the admin's alone (enforced separately as well).
  { path: /^\/admin\/accesses/, read: [], write: [] },
  // Payroll
  { path: /^\/admin\/payroll\/org-setup/, read: ['payschedule', 'taxdetails', 'payruns'], write: ['payschedule', 'taxdetails'] },
  { path: /^\/admin\/payroll\/pay-heads/, read: ['payheads', 'templates', 'salarydetails', 'payruns', 'statutorycomponents'], write: ['payheads'] },
  // The national statutory / income tax rows: read by anyone with payroll access or Statutory & tax (the services
  // check that too); written only by a platform admin, which the service enforces.
  { path: /^\/admin\/payroll\/(statutory-config|tds-config)/, read: ['payruns', 'salarydetails', 'statutorycomponents'], write: ['payruns', 'salarydetails'] },
  { path: /^\/admin\/payroll\/statutory-/, read: ['statutorycomponents', 'templates', 'salarydetails', 'payruns'], write: ['statutorycomponents'] },
  { path: /^\/admin\/payroll\/salary-templates\/preview/, read: ['templates', 'salarydetails'], write: ['templates', 'salarydetails'] },
  { path: /^\/admin\/payroll\/salary-templates/, read: ['templates', 'salarydetails', 'payruns'], write: ['templates'] },
  { path: /^\/admin\/payroll\/paid-days-templates/, read: ['paiddays', 'templates', 'salarydetails', 'payruns'], write: ['paiddays'] },
  // What one person earns: their Salary details tab, or the template page
  // that assigns people to a template.
  { path: /^\/admin\/payroll\/salary-structures/, read: ['salarydetails', 'templates', 'payruns'], write: ['salarydetails', 'templates'] },
  // Per-person pay, PAN and bank details: payroll access only (Payroll Runs or Salary details).
  // Manpower costing shows what each person is paid: payroll access only (the service checks the company's switch).
  { path: /^\/admin\/payroll\/manpower-cost/, read: ['payruns', 'salarydetails'], write: ['payruns', 'salarydetails'] },
  // Monthly costing shows what payroll cost plant by plant: payroll access only (the service checks the company's switch).
  { path: /^\/admin\/payroll\/monthly-costing/, read: ['payruns', 'salarydetails'], write: ['payruns', 'salarydetails'] },
  { path: /^\/admin\/payroll\/reports\/salary-register/, read: ['payruns', 'salarydetails'] },
  { path: /^\/admin\/payroll\/runs\/[^/]+\/payment-details/, read: ['payruns', 'salarydetails'] },
  { path: /^\/admin\/payroll\/payslips\//, read: ['payruns', 'salarydetails'] },
  { path: /^\/admin\/payroll\/reports/, read: ['payrolldash', 'payrollreports', 'payruns'] },
  { path: /^\/admin\/payroll\/runs/, read: ['payruns'], write: ['payruns'] },
  { path: /^\/admin\/payroll\/employees\/[^/]+\/tax-declaration/, read: ['salarydetails', 'payruns'], write: ['salarydetails', 'payruns'] },
  // Employees' investment proofs: payroll access only.
  { path: /^\/admin\/payroll\/investment-proofs/, read: ['salarydetails', 'payruns'], write: ['salarydetails', 'payruns'] },
  // Form 16 files: payroll access only.
  { path: /^\/admin\/payroll\/form16/, read: ['salarydetails', 'payruns'], write: ['salarydetails', 'payruns'] },
  // One person's flexible split, and the app's payroll switch and deadlines: payroll access only.
  { path: /^\/admin\/payroll\/employees\/[^/]+\/flexible-split/, read: ['salarydetails', 'payruns'] },
  // FBP bills and everyone's splits: payroll access, or the page itself.
  { path: /^\/admin\/payroll\/fbp\/requests/, read: ['fbprequests', 'salarydetails', 'payruns'], write: ['fbprequests', 'salarydetails', 'payruns'] },
  { path: /^\/admin\/payroll\/fbp\/splits/, read: ['fbpsplits', 'salarydetails', 'payruns'] },
  { path: /^\/admin\/payroll\/employee-app-settings/, read: ['salarydetails', 'payruns'], write: ['salarydetails', 'payruns'] },
  // An employee's EPF passbook balance: payroll access only.
  { path: /^\/admin\/payroll\/employees\/[^/]+\/epf-balance/, read: ['salarydetails', 'payruns'], write: ['salarydetails', 'payruns'] },
  // Bank, PAN, UAN: anyone who can open the profile sees them masked; payroll access sees and edits them.
  { path: /^\/admin\/payroll\/employees\/[^/]+\/payment-details/, read: ['employees', 'salarydetails', 'payruns'], write: ['salarydetails', 'payruns'] },
  { path: /^\/admin\/payroll/, read: ['payschedule', 'taxdetails', 'payheads', 'statutorycomponents', 'templates', 'payruns', 'salarydetails'], write: ['payruns'] },
  // An employee's pay and calendar
  // Employee lifecycle › Offboarding and Exit insights (the services also check who is HR).
  { path: /^\/admin\/lifecycle\/exit-insights/, read: ['exit_insights'], write: ['exit_insights'] },
  { path: /^\/admin\/lifecycle\/(offboarding|resignations)/, read: ['offboarding'], write: ['offboarding'] },
  // Exits: People (the service also requires a dashboard admin).
  { path: /^\/admin\/(exits|exit-settings)/, read: ['employees'], write: ['employees'] },
  { path: /^\/admin\/employees\/[^/]+\/payslips/, read: ['salarydetails', 'payruns'] },
  { path: /^\/admin\/employees\/[^/]+\/calendar/, read: ['employees', 'attendancereport'], write: ['employees'] },
  { path: /^\/admin\/employees\/[^/]+\/details/, read: ['employees'], write: ['employees'] },
  { path: /^\/admin\/employees/, write: ['employees'] },
  { path: /^\/admin\/reporting/, write: ['employees', 'orgchart'] },
  // Time office › Leave balances goes with Leave requests (or Employees, whose profile shows one balance);
  // the import writes totals as the profile's pencil does, so it needs what that needs.
  { path: /^\/admin\/leave-balances/, read: ['leave', 'employees'], write: ['employees'] },
  // Requests
  { path: /^\/admin\/leaves/, read: ['leave', 'overview'], write: ['leave', 'overview'] },
  // Setup › Attendance › Overtime templates goes with Shift templates, where these rules were until
  // 7 Dec 2026. Listed before the overtime requests' rule, which its path would otherwise match.
  { path: /^\/admin\/overtime-templates/, read: ['shifttypes', 'shiftbulk'], write: ['shifttypes', 'shiftbulk'] },
  { path: /^\/admin\/overtime/, read: ['overtime', 'overview'], write: ['overtime', 'overview'] },
  { path: /^\/admin\/reimbursements/, read: ['reimbursements', 'overview'], write: ['reimbursements', 'overview'] },
  // Claim projects: the Reimbursement requests page's project view.
  { path: /^\/admin\/claim-projects/, read: ['reimbursements'], write: ['reimbursements'] },
  { path: /^\/admin\/regularizations/, read: ['attendance', 'overview'], write: ['attendance', 'overview'] },
  { path: /^\/admin\/out-of-location/, read: ['oolcheckins'] },
  // The punch log goes with the attendance pages; the pay cycle with any page that counts against payroll.
  { path: /^\/admin\/punch-log/, read: ['attendancereport', 'attendance', 'oolcheckins'] },
  { path: /^\/admin\/pay-cycle/, read: ['attendance', 'attendancereport', 'oolcheckins', 'payruns'] },
  { path: /^\/admin\/reports\/attendance/, read: ['attendancereport', 'overview', 'employees', 'payruns'] },
  // Set-up
  // Face ID: who has enrolled and the check log are biometric records, so even reading needs the tab.
  { path: /^\/admin\/face-id/, read: ['faceid'], write: ['faceid'] },
  { path: /^\/admin\/offices/, write: ['offices'] },
  { path: /^\/admin\/(shifts|shift-policy)/, write: ['shifttypes', 'shiftbulk'] },
  // Claim types from Reimbursement Types; FBP bill types from Payroll › FBP splits (payroll access).
  { path: /^\/admin\/reimbursement-types/, write: ['reimbursementtypes', 'fbpsplits', 'salarydetails', 'payruns'] },
  // Setup › Policies (what the app shows under Actions › Policies) goes with Organisation settings.
  { path: /^\/admin\/policies/, read: ['organisation'], write: ['organisation'] },
  { path: /^\/admin\/company\/profile/, read: ['organisation'], write: ['organisation'] },
  { path: /^\/admin\/company\/settings/, write: ['organisation', 'departments', 'designations', 'cycle'] },
  { path: /^\/admin\/feedback/, read: ['feedback', 'overview'] },
  { path: /^\/admin\/kpi/, write: ['kpi', 'kpitemplates', 'kpibulk', 'feedback', 'cycle'] },
  // The new Performance pages (features.performanceV2): reviews with Performance Reviews, templates with KPI templates.
  { path: /^\/admin\/perf2\/templates/, read: ['feedback', 'kpitemplates', 'kpi'], write: ['kpitemplates', 'kpi'] },
  { path: /^\/admin\/perf2/, read: ['feedback', 'overview'], write: ['feedback'] },
  // Engagement
  { path: /^\/admin\/engagement\/usage/, read: ['appusage'], write: ['appusage'] },
  { path: /^\/admin\/engagement\/feed/, read: ['feed'], write: ['feed'] },
  { path: /^\/admin\/connect\/reports/, read: ['feed'], write: ['feed'] },
  // The plan lists contests and games too, so reading it goes with any of them.
  { path: /^\/admin\/engagement\/plan/, read: ['engagementplan', 'contests', 'games'], write: ['engagementplan'] },
  { path: /^\/admin\/engagement\/contests/, read: ['contests', 'engagementplan'], write: ['contests'] },
  { path: /^\/admin\/engagement\/games/, read: ['games', 'engagementplan'], write: ['games'] },
  { path: /^\/admin\/(games|relay|cup)/, read: ['games'], write: ['games'] },
  // Placements: a placement agency's clients, candidates and placements, reading included.
  { path: /^\/admin\/placements/, read: ['placements'], write: ['placements'] },
  // Sowaka ERP (features.erp): the one ERP tab, reading included.
  { path: /^\/admin\/erp/, read: ['erp'], write: ['erp'] },
  // Appraisals (features.appraisals): the months go with Review cycle; a cycle shows everyone's CTC, so it goes with payroll.
  // 360 feedback set-up (features.feedback360): goes with Review cycle, like the appraisal months.
  { path: /^\/admin\/feedback360/, read: ['cycle', 'kpitemplates', 'feedback'], write: ['cycle', 'kpitemplates'] },
  { path: /^\/admin\/appraisals\/settings/, read: ['cycle', 'kpitemplates', 'feedback'], write: ['cycle', 'kpitemplates'] },
  { path: /^\/admin\/appraisals/, read: ['payruns', 'salarydetails'], write: ['payruns', 'salarydetails'] },
  // Hiring (features.hiring) goes with the Onboarding board, as Applied candidates does.
  { path: /^\/admin\/hiring/, read: ['onboarding'], write: ['onboarding'] },
  // Applied candidates (features.appliedCandidates) goes with the Onboarding board.
  { path: /^\/admin\/applicants/, read: ['onboarding'], write: ['onboarding'] },
  // Employee lifecycle. /settings is open to every dashboard user (it says which of these tabs they have).
  { path: /^\/admin\/lifecycle\/settings/ },
  { path: /^\/admin\/lifecycle\/templates/, read: ['lifecycle_templates', 'onboarding', 'offboarding'], write: ['lifecycle_templates'] },
  { path: /^\/admin\/lifecycle\/(letter-templates|letters)/, read: ['lifecycle_documents', 'onboarding', 'offboarding'], write: ['lifecycle_documents', 'onboarding', 'offboarding'] },
  // People › Employees (HR) opens a joined employee's onboarding documents too (the route allows it only those files).
  { path: /^\/admin\/lifecycle\/files/, read: ['onboarding', 'offboarding', 'lifecycle_documents', 'employees'] },
  // The pre-boarding profile (its app access too, and Week 1's setup chosen before joining, which also needs the
  // template page's own tabs) and the Employees page's "In pre-boarding" list: Onboarding or People › Employees.
  { path: /^\/admin\/lifecycle\/journeys\/[^/]+\/(profile|app-access|pending-setup)/, read: ['onboarding', 'employees'], write: ['onboarding', 'employees'] },
  { path: /^\/admin\/lifecycle\/preboarding/, read: ['onboarding', 'employees'] },
  // The Documents page's joiner picker (light: no cards, tasks or pay).
  { path: /^\/admin\/lifecycle\/joiners/, read: ['lifecycle_documents', 'onboarding'] },
  { path: /^\/admin\/lifecycle\/exit-insights/, read: ['exit_insights'], write: ['exit_insights'] },
  { path: /^\/admin\/lifecycle\/(offboarding|resignations)/, read: ['offboarding'], write: ['offboarding'] },
  // The onboarding board, journeys, offers, candidate documents, date requests, surveys.
  { path: /^\/admin\/lifecycle/, read: ['onboarding'], write: ['onboarding'] },
  { path: /^\/holidays/, write: ['holidaybank'] },
];

/** The tabs that open this request, or null when it is open to every dashboard user. */
export function tabsForRequest(method: string, path: string): DashboardTab[] | null {
  for (const rule of RULES) {
    if (!rule.path.test(path)) continue;
    const tabs = method === 'GET' || method === 'HEAD' ? rule.read : rule.write;
    return tabs ?? null;
  }
  return null;
}
