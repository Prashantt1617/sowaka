// Design tokens, colour maps and helpers — mirrors the Sowaka HRMS design handoff.

export type Pill = { bg: string; fg: string };

export type View =
  | 'organisation'
  | 'overview'
  | 'setup'
  | 'bulkassign'
  | 'leave'
  | 'leavebalances'
  | 'overtime'
  | 'attendance'
  | 'feedback'
  | 'kpi'
  | 'kpitemplates'
  | 'perftemplates'
  // Appraisals (behind companies.features.appraisals): the cycle page, and its months under Setup.
  | 'appraisals'
  | 'appraisalmonths'
  | 'feedback360setup'
  | 'kpibulk'
  | 'shifttypes'
  | 'holidaybank'
  | 'offices'
  | 'oolcheckins'
  | 'faceid'
  | 'support'
  | 'roster'
  | 'shiftswaps'
  | 'reimbursements'
  | 'onboarding'
  // Applied candidates (behind companies.features.appliedCandidates): the apply link and whoever filled its form.
  | 'applicants'
  // Hiring (behind companies.features.hiring): funnel, openings, candidates, interviews, and Setup › Hiring.
  | 'hiringfunnel'
  | 'hiringopenings'
  | 'hiringcandidates'
  | 'hiringinterviews'
  | 'hiringsetup'
  // Employee lifecycle (behind companies.features.lifecycle): the board is `onboarding`.
  | 'lifecycle_documents'
  | 'lifecycle_templates'
  | 'lifecycle_letter_templates'
  // A candidate's Employee profile before joining (`#preboarding/<journeyId>`), from People › Employees › Pre-boarding.
  | 'preboarding'
  | 'exit'
  | 'payroll'
  | 'payschedule'
  | 'taxdetails'
  | 'payheads'
  | 'templates'
  | 'paiddays'
  | 'payrolldash'
  | 'payrollbulk'
  | 'payrollreports'
  | 'manpowercost'
  | 'manpowerexpenses'
  | 'monthlycosting'
  | 'production'
  | 'statutorycomponents'
  | 'payruns'
  | 'investmentproofs'
  | 'fbprequests'
  | 'fbpsplits'
  | 'payrollconfig'
  | 'departments'
  | 'designations'
  | 'employees'
  | 'employeeimport'
  | 'setuptracker'
  | 'exits'
  | 'exitsettings'
  | 'notificationlook'
  | 'offboarding'
  | 'exit_insights'
  | 'peopletasks'
  | 'orgchart'
  | 'attendancereport'
  | 'companycalendar'
  | 'attendancebylocation'
  | 'attendanceregister'
  | 'punchlog'
  | 'usersroles'
  | 'cycle'
  | 'reimbursementtypes'
  | 'policies'
  | 'overtimetemplates'
  | 'shiftbulk'
  | 'appusage'
  | 'feed'
  | 'engagementplan'
  | 'contests'
  | 'games'
  | 'cuptv'
  | 'placements'
  | 'placementclients'
  | 'placementcustomers'
  // Sowaka ERP (behind companies.features.erp): one tab, `erp`, gives the whole section.
  | 'erp'
  | 'erpsales'
  | 'erppurchases'
  | 'erpinventory'
  | 'erpmfg'
  | 'erpquality'
  | 'erpmaint'
  | 'erpaccounts'
  | 'suwi'
  | 'suwitimings'
  | 'suwilessons'
  | 'suwimemory';

/** A leave type as the lists show it: 'Casual', 'Comp-off', or a type HR added, 'Emergency'. */
export type LeaveType = string;
export type ReqStatus = 'Pending' | 'Approved' | 'Declined' | 'Paid' | 'Cancelled';
export type FeedbackStatus = 'Submitted' | 'Acknowledged' | 'Pending' | 'Draft';
export type EmpType = 'Full-time' | 'Contract' | 'Intern';
export type OtDuration = 'Full day' | 'Half day';

// Avatar palette — colour is derived deterministically from the name. The
// avatar shows a soft tint of it with the initials in the full colour.
const AV = [
  '#B0506A',
  '#5E57D6',
  '#0A6AD1',
  'var(--t-olive-i)',
  '#23806A',
  '#C2562A',
  '#A85C84',
  '#3E8E63',
  '#8A6A12',
  '#4E4E56',
];

/** The dot colour for a type; a type HR added uses the neutral one. */
export const typeColor = (type: string): string => TYPE[type] ?? 'var(--ink-3)';

export const TYPE: Record<LeaveType, string> = {
  Sick: '#BF494B',
  Casual: '#857FEB',
  Earned: '#49B195',
  WFH: '#E9C04F',
  Unpaid: '#8A8A93',
};

// Status pills are solid: green done, yellow waiting, red refused, blue paid.
const SOLID = {
  ok: { bg: 'var(--p-green)', fg: 'var(--on-accent)' },
  warn: { bg: 'var(--p-yellow)', fg: 'var(--p-yellow-ink)' },
  bad: { bg: 'var(--p-red)', fg: 'var(--on-accent)' },
  info: { bg: 'var(--p-blue)', fg: 'var(--on-accent)' },
  mute: { bg: 'var(--mute-bg)', fg: 'var(--ink-2)' },
} satisfies Record<string, Pill>;

export const STAT: Record<ReqStatus, Pill> = {
  Pending: SOLID.warn,
  Approved: SOLID.ok,
  Declined: SOLID.bad,
  Paid: SOLID.info,
  // A leave the employee took back before it began: settled, nothing to decide.
  Cancelled: SOLID.mute,
};

/** Time office's "waiting on a decision": a calm blue tint, not the yellow pill. */
export const ATTN_PILL: Pill = { bg: 'var(--attn-bg)', fg: 'var(--attn)' };
/** STAT as the Time office pages show it: Pending in the attention blue, the rest as everywhere. */
// Pending is the live dashboard's yellow on the Time office pages too, as on the Company calendar.
export const TO_STAT: Record<ReqStatus, Pill> = { ...STAT };

export const FSTAT: Record<FeedbackStatus, Pill> = {
  Acknowledged: SOLID.ok,
  Submitted: SOLID.info,
  Pending: SOLID.warn,
  Draft: SOLID.mute,
};

export const ETYPE: Record<EmpType, Pill> = {
  'Full-time': SOLID.ok,
  Contract: SOLID.warn,
  Intern: SOLID.info,
};

export const OTDUR: Record<OtDuration, Pill> = {
  'Full day': { bg: 'var(--t-sky)', fg: 'var(--t-sky-i)' },
  'Half day': { bg: 'var(--t-lilac)', fg: 'var(--t-lilac-i)' },
};

export function avColor(name: string): string {
  let s = 0;
  for (let i = 0; i < name.length; i++) s += name.charCodeAt(i);
  return AV[s % AV.length];
}

export function initials(name: string): string {
  const p = name.trim().split(/\s+/);
  return (p[0][0] + (p[1] ? p[1][0] : '')).toUpperCase();
}

// [title, meta] per section.
export const TITLES: Record<View, [string, string]> = {
  organisation: ['Organisation', 'Company profile, identity & contact details'],
  overview: ['HR control room', ''], // the date is filled in by Topbar
  setup: ['Setup', ''],
  bulkassign: ['Bulk assign', ''],
  leave: ['Leave requests', 'Time office'],
  leavebalances: ['Leave balances', 'Time office'],
  overtime: ['Overtime', 'Time office'],
  attendance: ['Attendance corrections', 'Time office'],
  feedback: ['Performance Reviews', 'Performance · manager reviews & recognition'],
  kpi: ['KPI Parameters', 'Performance · define measurable KPIs'],
  kpitemplates: ['Templates', 'Performance · weighted sets of KPI parameters'],
  perftemplates: ['Templates', 'Performance · review templates and feedback methods'],
  appraisals: ['Appraisals', 'Performance · appraisals'],
  appraisalmonths: ['Appraisal months', 'Setup · Performance'],
  feedback360setup: ['360 feedback', 'Setup · Performance'],
  kpibulk: ['Bulk Assign', 'Performance · through Suwi'],
  shifttypes: ['Templates', 'Shifts · timings, breaks, segmentation & grace rules'],
  holidaybank: ['Holiday Bank', 'Shifts · master list of holidays, applied by location'],
  offices: ['Offices', 'Shifts · where a geotagged punch may be taken from'],
  oolcheckins: ['OOL check-ins', 'Time office'],
  faceid: ['Face check', 'Shifts · the selfie that confirms who is punching in'],
  support: ['Support desk', 'Support · tickets employees raised from the app'],
  roster: ['Roster', 'Shifts · schedule employees onto shifts'],
  shiftswaps: ['Swap Requests', 'Shifts · shift swap & change approvals'],
  reimbursements: ['Reimbursements', 'People'],
  onboarding: ['Onboarding', 'Employee lifecycle'],
  applicants: ['Applied candidates', 'Employee lifecycle'],
  hiringfunnel: ['Funnel', 'Hiring'],
  hiringopenings: ['Openings', 'Hiring'],
  hiringcandidates: ['Candidates', 'Hiring'],
  hiringinterviews: ['Interviews', 'Hiring'],
  hiringsetup: ['Hiring', 'Setup'],
  lifecycle_documents: ['Documents', 'Employee lifecycle'],
  lifecycle_templates: ['Templates', 'Employee lifecycle · the tasks every joiner and leaver gets'],
  lifecycle_letter_templates: ['Document templates', 'Employee lifecycle · the wording of every letter'],
  preboarding: ['Pre-boarding profile', 'People · Employees · before joining'],
  exit: ['Exit', 'People'],
  payroll: ['Payroll', 'People'],
  payschedule: ['Pay Schedule', 'Payroll · how often and when payroll runs'],
  taxdetails: ['Tax Details', 'Payroll · org-level tax identity for filings'],
  payheads: ['Salary Components', 'Payroll · reusable component catalog'],
  templates: ['Salary Templates', 'Payroll · reusable pay groups'],
  paiddays: ['Paid Days Templates', 'Payroll · how attendance becomes paid days'],
  payrolldash: ['Payroll Dashboard', 'Payroll · the month at a glance'],
  payrollbulk: ['Bulk Assign', 'Payroll · through Suwi'],
  payrollreports: ['Payroll Reports', 'Payroll · summaries, registers and statutory reports'],
  manpowercost: ['Manpower Costing', 'Reports · a month’s cost by location: salary and expenses'],
  manpowerexpenses: ['Manpower Expenses', 'Reports · each person’s expenses for a month'],
  monthlycosting: ['Monthly Costing', 'Reports · a month’s cost line by line: payroll, bills and cost per kg'],
  production: ['Production', 'Reports · each plant’s production, targets and efficiency'],
  statutorycomponents: ['Statutory & tax', 'Setup · the company’s choices and the law’s figures'],
  payruns: ['Payroll Runs', 'Payroll · monthly runs and payslips'],
  payrollconfig: ['Statutory & tax', 'Setup · the company’s choices and the law’s figures'],
  investmentproofs: ['Investment proofs', 'Payroll · the proofs employees upload for their tax declaration'],
  fbprequests: ['FBP requests', 'Payroll · the FBP bills employees upload: approved bills make that much of the head tax-free'],
  fbpsplits: ['FBP splits', 'Payroll · how each employee splits their flexible benefit pool this FY'],
  departments: ['Departments', 'People'],
  designations: ['Designations', 'People'],
  employees: ['Employees', 'People'],
  exits: ['Exits', 'People · who is leaving, and who has left'],
  exitsettings: ['Exit settings', 'Setup'],
  notificationlook: ['Notification sounds and pictures', 'Setup · how each kind of notification sounds and looks on phones'],
  offboarding: ['Offboarding', 'Employee lifecycle · everyone leaving, from resignation to final settlement'],
  exit_insights: ['Exit insights', 'Employee lifecycle · why people leave, anonymised'],
  employeeimport: ['Import employees', 'People · update details from a sheet, approved before it saves'],
  setuptracker: ['Setup tracker', 'Setup · what still needs your answer'],
  peopletasks: ['Tasks', 'People · who still needs a template, salary, bank details or basic details'],
  orgchart: ['Org chart', 'People'],
  attendancereport: ['Attendance report', 'Reports'],
  companycalendar: ['Company calendar', 'Time office'],
  attendancebylocation: ['Attendance by location', 'Time office'],
  attendanceregister: ['Attendance register', 'Time office'],
  punchlog: ['Punch log', 'Time office'],
  usersroles: ['Accesses', 'People · users, roles and permissions'],
  cycle: ['Cycle', 'Performance · the monthly review cycle'],
  reimbursementtypes: ['Reimbursement Types', 'Claims · what can be claimed, and the cap on each'],
  policies: ['Policies', 'What people read in the app under Policies'],
  overtimetemplates: ['Overtime Templates', 'Attendance · who may claim overtime, how far back, and who approves it'],
  shiftbulk: ['Bulk Assign', 'Shifts · through Suwi'],
  appusage: ['App usage', 'Engagement · who uses the app, and for what'],
  feed: ['Feed', 'Engagement · the feed as employees see it, and reported posts'],
  engagementplan: ['Engagement plan', 'Engagement · what has happened and what is coming up'],
  contests: ['Contests', 'Engagement · contests, their results, and starting a new one'],
  games: ['Games', 'Engagement · the games on the app, tournaments and teams'],
  cuptv: ['Tournament TV', 'Engagement · the tournament live, for the office screen'],
  placements: ['Placements', 'Placements · candidates put forward to clients, from shortlist to joining'],
  placementclients: ['Clients', 'Placements · the companies hiring'],
  placementcustomers: ['Candidates', 'Placements · the candidates being placed'],
  erp: ['Home', 'ERP · every open order, step by step, and what needs someone today'],
  erpsales: ['Sales', 'ERP · customer orders from booking to payment'],
  erpmfg: ['Production', 'ERP · lines, crews, work orders and product recipes'],
  erpinventory: ['Inventory', 'ERP · materials against what open orders need, and finished goods'],
  erppurchases: ['Purchase', 'ERP · purchase orders and suppliers'],
  erpquality: ['Quality', 'ERP · inspections and rejections'],
  erpmaint: ['Maintenance', 'ERP · breakdowns, planned service and machines'],
  erpaccounts: ['Finance', 'ERP · what customers owe, what we pay, and product margins'],
  suwi: ['Suwi', 'Your HR assistant · what it may do, and what it did'],
  suwitimings: ['Suwi response times', 'How long each question took, and where the time went'],
  suwilessons: ['Suwi lessons', 'What Suwi got wrong, and how it should answer next time: approve, edit or reject'],
  suwimemory: ['Suwi memory', 'What Suwi has been taught here: words, rules, corrections and how you like answers'],
};

export type Placeholder = {
  title: string;
  soon: boolean;
  desc: string;
  fields: string[];
};

export const PH: Partial<Record<View, Placeholder>> = {
  onboarding: {
    title: 'Onboarding',
    soon: true,
    desc: 'New-hire checklists, document collection and welcome flows are on the way.',
    fields: [],
  },
  exit: {
    title: 'Exit',
    soon: true,
    desc: 'Resignations, clearance approvals and full-and-final settlements will live here.',
    fields: [],
  },
  payroll: {
    title: 'Payroll',
    soon: true,
    desc: 'Salary runs, payslips and tax declarations are coming soon.',
    fields: [],
  },
  attendancereport: {
    title: 'Attendance report',
    soon: false,
    desc: 'Attendance for a date range, grouped by how each team\'s punches are captured.',
    fields: [],
  },
  orgchart: {
    title: 'Org chart',
    soon: false,
    desc: 'Reporting structure as a top-down tree and an indented expandable view.',
    fields: [],
  },
};
