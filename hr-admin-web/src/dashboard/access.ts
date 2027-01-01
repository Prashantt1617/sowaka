// Which dashboard tabs a person may open. The server enforces the same rules
// on the APIs behind each tab; this only decides what the sidebar shows.
import type { AuthUser } from '../services/auth';
import type { View } from './theme';
import { BULK_VIEWS, SETUP_VIEWS } from './setupGroups';
import { lifecycleOn } from './lifecycleSwitch';

/** Not a sidebar tab: the Salary details tab on an employee's profile. */
export const SALARY_DETAILS = 'salarydetails';
export type AccessKey = View | typeof SALARY_DETAILS;

/** The Hiring section's pages and Setup › Hiring; they go with the Onboarding board. */
export const HIRING_VIEWS: AccessKey[] = ['hiringfunnel', 'hiringopenings', 'hiringcandidates', 'hiringinterviews', 'hiringsetup'];
/** The Placements section's pages; Clients and Candidates go with the placements tab. */
export const PLACEMENT_VIEWS: AccessKey[] = ['placements', 'placementclients', 'placementcustomers'];

/** Sowaka ERP's pages; all of them go with its one tab, `erp`. */
export const ERP_VIEWS: AccessKey[] = ['erp', 'erpsales', 'erpmfg', 'erpinventory', 'erppurchases', 'erpquality', 'erpmaint', 'erpaccounts'];

/**
 * Where the company has features.erpOnly: the only pages besides the ERP's. People as it is (and a profile's
 * salary tab), Payroll with the pages it opens, and Claims (reimbursements).
 */
export const ERP_ONLY_PEOPLE: AccessKey[] = [
  'employees', 'employeeimport', 'exits', 'peopletasks', 'orgchart', 'usersroles', 'departments', 'designations', 'preboarding', SALARY_DETAILS,
  'payroll', 'payrolldash', 'payruns', 'payrollreports', 'manpowercost', 'manpowerexpenses', 'monthlycosting', 'production', 'payschedule', 'taxdetails', 'payheads', 'statutorycomponents', 'payrollconfig', 'templates', 'paiddays', 'payrollbulk',
  'reimbursements', 'reimbursementtypes',
];

/** The employee lifecycle's pages. */
export const LIFECYCLE_VIEWS: AccessKey[] = ['onboarding', 'offboarding', 'exit_insights', 'lifecycle_documents', 'lifecycle_templates', 'lifecycle_letter_templates', 'preboarding'];

/** Pay figures (CTC, salary) show only to someone who may open payroll. */
export function canSeePay(user: AuthUser | null | undefined): boolean {
  return canOpen(user, 'payruns') || canOpen(user, SALARY_DETAILS);
}

/** Every tab, unless HR limited them. People › Accesses is an admin's alone; Support desk needs a Support role. */
/** A manager on the dashboard: only the manager tabs, over their own reporting subtree. */
export function isTeamScope(user: AuthUser | null | undefined): boolean {
  return user?.dashboardScope === 'team';
}

/** Pages a manager (team scope) may never open, whatever their tabs say. */
const TEAM_NEVER: AccessKey[] = [
  'setup', 'suwi', 'suwitimings', 'suwilessons', 'suwimemory', 'overview', 'cuptv', 'usersroles', 'employeeimport', 'setuptracker', 'exits', 'exitsettings',
  SALARY_DETAILS, 'lifecycle_documents', 'lifecycle_templates', 'lifecycle_letter_templates', 'support',
  'kpi', 'kpitemplates', 'perftemplates', 'cycle', 'appraisals', 'appraisalmonths', 'feedback360setup', 'notificationlook', 'investmentproofs', 'payrollconfig', 'fbprequests', 'fbpsplits', 'manpowercost', 'manpowerexpenses', 'monthlycosting', 'production',
  // Hidden from managers too (24 Nov 2026, HR): People › Tasks and the whole Employee lifecycle.
  'peopletasks', 'onboarding', 'offboarding', 'exit_insights', 'preboarding', 'applicants', ...HIRING_VIEWS,
];

/** Pages hidden for every company and every role (24 Nov 2026, HR: "hide the exit insights page completely"). */
const HIDDEN_EVERYWHERE: AccessKey[] = ['exit_insights'];

export function canOpen(user: AuthUser | null | undefined, view: AccessKey): boolean {
  if (!user?.dashboardAccess) return false;
  if (HIDDEN_EVERYWHERE.includes(view)) return false;
  // A company on Sowaka as its ERP sees the ERP and People only (features.erpOnly).
  if (user.features?.erpOnly === true && !ERP_VIEWS.includes(view) && !ERP_ONLY_PEOPLE.includes(view)) return false;
  // Attendance by location: a company feature (the Headcount switch), for whoever has the Company calendar.
  if (view === 'attendancebylocation') return user.features?.headcount === true && canOpen(user, 'companycalendar');
  // The attendance register (each location's people, day by day): the same switch and the same people.
  if (view === 'attendanceregister') return user.features?.headcount === true && canOpen(user, 'companycalendar');
  if (isTeamScope(user)) {
    // Tabs HR gave this manager (Claims, say) open exactly as they would for HR with those tabs.
    const given = user.dashboardGivenTabs ?? [];
    if (given.length && canOpen({ ...user, dashboardScope: undefined, dashboardGivenTabs: undefined, dashboardTabs: given }, view)) return true;
    if (TEAM_NEVER.includes(view) || PLACEMENT_VIEWS.includes(view) || ERP_VIEWS.includes(view)) return false;
    // No Setup page or its pages; of Bulk assign, only KPI templates (reached from Performance).
    if (SETUP_VIEWS.includes(view as View)) return false;
    if (view === 'bulkassign') return false;
    if (BULK_VIEWS.includes(view as View) && view !== 'kpibulk') return false;
    if (LIFECYCLE_VIEWS.includes(view) && lifecycleOn() === false) return false;
    if (view === 'preboarding') return canOpen(user, 'onboarding') || canOpen(user, 'employees');
    if (view === 'companycalendar') return canOpen(user, 'attendancereport') || (canOpen(user, 'attendance') && canOpen(user, 'leave'));
    if (view === 'punchlog') return canOpen(user, 'attendancereport') || canOpen(user, 'attendance') || canOpen(user, 'oolcheckins');
    if (view === 'leavebalances') return canOpen(user, 'leave');
    if (view === 'peopletasks') return canOpen(user, 'employees');
    // Only the tabs the server gave; payroll, tax, claims, engagement and the rest are never among them.
    return Array.isArray(user.dashboardTabs) && user.dashboardTabs.includes(view);
  }
  if (view === 'usersroles' || view === 'employeeimport') return user.dashboardAdmin === true;
  // Setup tracker is a company feature (on at Sowaka Test first); its answers change people's records for the
  // whole company, so it is a dashboard admin's, as the server decides it.
  if (view === 'setuptracker') return user.features?.setupTracker === true && user.dashboardAdmin === true;
  // Employee lifecycle › Applied candidates: a company feature, then whoever has the Onboarding board (as the server decides it).
  if (view === 'applicants') return user.features?.appliedCandidates === true && canOpen(user, 'onboarding');
  // Hiring: a company feature, then whoever has the Onboarding board (as the server decides it).
  if (HIRING_VIEWS.includes(view)) return user.features?.hiring === true && canOpen(user, 'onboarding');
  // Setup › Performance › Templates (the new review templates): a company feature, then whoever has KPI templates.
  if (view === 'perftemplates') return user.features?.performanceV2 === true && canOpen(user, 'kpitemplates');
  // Manpower costing: a company feature. It shows what each person is paid, so it needs pay access, as the server decides it.
  if (view === 'manpowercost' || view === 'manpowerexpenses') return user.features?.manpowerCosting === true && canSeePay(user);
  // Monthly costing: a company feature. It shows what payroll cost plant by plant, so it needs pay access, as the server decides it.
  if (view === 'monthlycosting') return user.features?.monthlyCosting === true && canSeePay(user);
  // Production goes with Monthly Costing (the same reports, the same switch).
  if (view === 'production') return canOpen(user, 'monthlycosting');
  // Appraisals: a company feature. A cycle shows everyone's CTC, so it needs pay access too, as the server decides it;
  // its months go with Review cycle or KPI templates.
  if (view === 'appraisals') return user.features?.appraisals === true && canOpen(user, 'feedback') && canSeePay(user);
  if (view === 'appraisalmonths') return user.features?.appraisals === true && (canOpen(user, 'cycle') || canOpen(user, 'kpitemplates'));
  // 360 feedback set-up: a company feature, then whoever has Review cycle or KPI templates (as the server decides it).
  if (view === 'feedback360setup') return user.features?.feedback360 === true && (canOpen(user, 'cycle') || canOpen(user, 'kpitemplates'));
  // How every push sounds and looks, for the whole company: an admin's, as the server decides it.
  // Hidden from every dashboard (17 Nov 2026): Sowaka sets each company's sounds and pictures directly.
  if (view === 'notificationlook') return false;
  // Exits is a company feature (on at sowaka only for now), then a dashboard admin's.
  if (view === 'exits' || view === 'exitsettings') return user.features?.exits === true && user.dashboardAdmin === true;
  // The employee lifecycle is a company feature (GET /admin/lifecycle/settings) before it is a tab;
  // while that is still being asked, a page already open stays open. Document templates go with Documents.
  if (LIFECYCLE_VIEWS.includes(view)) {
    if (lifecycleOn() === false) return false;
    if (view === 'lifecycle_letter_templates') return canOpen(user, 'lifecycle_documents');
    // A candidate's pre-boarding profile is no tab of its own: it goes with the onboarding board or Employees.
    if (view === 'preboarding') return canOpen(user, 'onboarding') || canOpen(user, 'employees');
  }
  // Setup › Policies goes with Organisation settings, as the server decides it.
  if (view === 'policies') return canOpen(user, 'organisation');
  // Setup › Attendance › Overtime templates goes with Shift templates, where its rules were until 7 Dec 2026 (as the server decides it).
  if (view === 'overtimetemplates') return canOpen(user, 'shifttypes');
  // Setup is a page of links: open to whoever may open any of the pages on it.
  if (view === 'setup') return SETUP_VIEWS.some((v) => canOpen(user, v));
  if (view === 'bulkassign') return BULK_VIEWS.some((v) => canOpen(user, v));
  // FBP bill types: the same reimbursement types API, for whoever had it on FBP splits or has Reimbursement Types.
  // Suwi is for everyone with dashboard access; what it can reach is decided per question.
  // Response times read every question in the company: dashboard admins only (as GET /suwi/timings).
  if (view === 'suwitimings') return user.dashboardAdmin === true;
  // Lessons read every company question Suwi missed, and change how it answers: dashboard admins only (as GET /suwi/lessons).
  if (view === 'suwilessons') return user.dashboardAdmin === true;
  // Memory: everyone with Suwi sees the company's notes and their own; only admins change the company's (as /suwi/notes).
  if (view === 'suwimemory') return true;
  if (view === 'suwi') return true;
  // Investment proofs and Statutory & tax settings go with payroll access, as the server decides it: Payroll Runs or Salary details.
  if (view === 'investmentproofs' || view === 'payrollconfig') return canOpen(user, 'payruns') || canOpen(user, SALARY_DETAILS);
  // FBP requests and FBP splits come with the same payroll access, or can be given on their own.
  if ((view === 'fbprequests' || view === 'fbpsplits') && (canOpen(user, 'payruns') || canOpen(user, SALARY_DETAILS))) return true;
  // Time office › Company calendar reads the attendance report and the leave list: it opens
  // for whoever may read both (Attendance and Leave requests, as Requests gives) or the
  // attendance report as before.
  if (view === 'companycalendar') {
    return canOpen(user, 'attendancereport') || (canOpen(user, 'attendance') && canOpen(user, 'leave'));
  }
  // Time office › Punch log goes with any of the attendance pages, as the server allows it.
  if (view === 'punchlog') return canOpen(user, 'attendancereport') || canOpen(user, 'attendance') || canOpen(user, 'oolcheckins');
  // Time office › Leave balances goes with Leave requests, as the server allows it (its edits need Employees too).
  if (view === 'leavebalances') return canOpen(user, 'leave');
  // People › Tasks goes with Employees.
  if (view === 'peopletasks') return canOpen(user, 'employees');
  // The Diwali Cup TV (and its void) is HR's: an admin, or someone never limited to some tabs.
  if (view === 'cuptv') return user.dashboardAdmin === true || !Array.isArray(user.dashboardTabs);
  // Support desk is a role, never a tab: full access and Admin don't include it.
  if (view === 'support') return user.supportRole === 'head' || user.supportRole === 'staff';
  // Placements is a company feature first, then the one placements tab for all three pages.
  // Sowaka ERP is a company feature first, then the one ERP tab for all its pages.
  if (ERP_VIEWS.includes(view)) {
    if (user.features?.erp !== true) return false;
    if (view !== 'erp') return canOpen(user, 'erp');
  }
  if (PLACEMENT_VIEWS.includes(view)) {
    if (user.features?.placements !== true) return false;
    if (view !== 'placements') return canOpen(user, 'placements');
  }
  if (user.dashboardAdmin === true || !Array.isArray(user.dashboardTabs)) return true;
  return user.dashboardTabs.includes(view);
}

/**
 * Which of the shared request lists this person may load, by the same tabs the server checks
 * (Overview opens all five). Asking for one they can't open is a refused request on every load.
 */
export function inboxAccess(user: AuthUser | null | undefined): { leaves: boolean; overtime: boolean; claims: boolean; corrections: boolean; feedback: boolean } {
  const any = (...views: AccessKey[]) => views.some((v) => canOpen(user, v));
  return {
    leaves: any('leave', 'overview'),
    overtime: any('overtime', 'overview'),
    claims: any('reimbursements', 'overview'),
    corrections: any('attendance', 'overview'),
    feedback: any('feedback', 'overview'),
  };
}
