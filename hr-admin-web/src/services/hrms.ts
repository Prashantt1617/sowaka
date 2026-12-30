// Typed calls against the org-wide HR-admin (dashboard) endpoints.
import { api, apiUpload } from './http';

// 'admin' = the request was overridden/decided from the HR dashboard (rules 6/7).
export type DecidedByRole = 'manager' | 'admin';

export type LeaveDTO = {
  id: string;
  userId: string;
  employee: { name: string; email?: string; department?: string; designation?: string };
  /** A leave type key — one of the built-in four, or one HR added. */
  type: string;
  /** The type as the employee's template names it ("Emergency Leave"). Older servers omit it. */
  typeName?: string;
  startDate: string;
  endDate: string;
  days: number;
  reason: string;
  status: 'pending' | 'approved' | 'declined' | 'cancelled';
  managerNote?: string;
  createdAt: string;
  decidedAt?: string;
  decidedByRole?: DecidedByRole;
  /** Set once cancelled; the note is what the employee told their manager. */
  cancelledAt?: string;
  cancelNote?: string;
  /** The employee asked to cancel this leave after it was approved, and what became of that. */
  cancelRequest?: {
    requestedAt: string;
    note?: string;
    status: 'pending' | 'approved' | 'declined';
    decidedAt?: string;
    decidedByRole?: DecidedByRole;
    decisionNote?: string;
  };
  /** On a cancelled leave: withdrawn while pending, or cancelled once approved. Older servers omit it. */
  cancelledFrom?: 'pending' | 'approved';
  /** The admin list only: the person's leave type is leave without pay (HR's unpaid flag). */
  unpaid?: boolean;
};

/** Overtime pay, or comp-off of a full (1) or half (0.5) day. */
export type OvertimeCompensation = { kind: 'pay' } | { kind: 'comp_off'; days: 1 | 0.5 };

export type OvertimeDTO = {
  id: string;
  userId: string;
  employee: { name: string; department?: string };
  workDate: string;
  /** Graded by the server against the requester's shift. */
  duration: 'half_day' | 'full_day';
  /**
   * Overtime pay or comp-off: the employee's preference while pending, the
   * approver's decision once approved (what payroll and the Comp-off balance
   * use). Null on a request from before the choice existed (and from older
   * app builds).
   */
  compensation?: OvertimeCompensation | null;
  /** What the employee asked for, whatever was decided; null when they chose nothing. */
  preferredCompensation?: OvertimeCompensation | null;
  /** Whether comp-off can be decided for this person (HR has a Comp-off leave type for them). */
  compOffAvailable?: boolean;
  /** Whether overtime pay can be decided: not where their overtime template offers comp-off only. */
  payAvailable?: boolean;
  hours: number;
  note?: string;
  managerNote?: string;
  status: 'pending' | 'approved' | 'declined';
  createdAt: string;
  decidedAt?: string;
  decidedByRole?: DecidedByRole;
  /** Who the request is with when their overtime template names someone other than their manager (a person's name, or "HR"). */
  approverName?: string;
  /** False when their overtime template sends it to someone else and the signed-in manager is not them. */
  canDecide?: boolean;
};

/** An attendance correction — what the employee says the day should have been. */
export type RegularizationDTO = {
  id: string;
  userId: string;
  employeeId: string;
  employeeCode?: string;
  managerUserId: string;
  manager?: string;
  employee: { name: string; department?: string };
  workDate: string;
  /**
   * A correction disputes the day's grade; out of location is a punch away from every office;
   * face check is a punch the face check refused, sent for a decision instead.
   */
  kind?: 'correction' | 'out_of_location' | 'face_check';
  /** Face check only: which punch the check refused (absent on the first rows: a punch-in). */
  faceCheck?: { punchType?: 'in' | 'out'; reason?: string; attempts?: number };
  /** Older corrections only: the punch times the employee asked for, from before day types. */
  requestedPunchIn?: string;
  requestedPunchOut?: string;
  /** The heading everyone sees — "Out of location request (Client visit)" or "Attendance correction". */
  title?: string;
  /** Out of location only: why, where, and how far from the nearest office. */
  outsideLocation?: OutsideLocationDTO;
  requestedDayType?: 'full_day' | 'half_day' | 'wfh' | 'client_visit' | 'office_visit' | 'leave';
  note?: string;
  status: 'pending' | 'approved' | 'declined';
  managerNote?: string;
  createdAt: string;
  decidedAt?: string;
  decidedByRole?: DecidedByRole;
  /** What the device actually recorded for the day, for comparison. */
  punchIn?: string;
  punchOut?: string;
};

export type ClaimDTO = {
  id: string;
  userId: string;
  employee: { name: string; department?: string };
  expenseDate: string;
  amount: number;
  category: 'travel' | 'meals' | 'internet' | 'other';
  receiptName?: string;
  hasReceipt?: boolean;
  /** Every file sent with the claim, each with a short-lived link (features.claimProjects: up to 10). */
  /** date / amount / vendor: the bill's own row (features.billAutofill). */
  receipts?: { name: string; contentType: string; url?: string; date?: string; amount?: number; vendor?: string }[];
  /** The project as the employee typed it, and the project Suwi (or HR) grouped it under. */
  project?: string;
  projectId?: string;
  projectName?: string;
  projectBy?: 'match' | 'suwi' | 'new' | 'hr' | 'none';
  /** Claims sent together from one set of bills, one per type (features.billAutofill). */
  batchId?: string;
  /** The bills' own total, when over the type's cap and the claim was cut to the cap. */
  billsTotal?: number;
  note?: string;
  managerNote?: string;
  status: 'pending' | 'approved' | 'declined' | 'paid';
  createdAt: string;
  decidedAt?: string;
  paidAt?: string;
  decidedByRole?: DecidedByRole;
};

export type TeamMember = {
  userId: string;
  name: string;
  department: string;
  score: number;
  nextDate: string;
  feedbackStatus: 'pending' | 'saved' | 'sent';
  missedMonths: number;
  parameters: { name: string; score: number; note: string }[];
  extra: string;
};

export type WorkspaceDTO = {
  period: string;
  approverName: string;
  managerScore: number;
  team: TeamMember[];
  recognitionCandidates: TeamMember[];
  nominations: { category: string; employeeUserId: string }[];
};

// ---- Leaves (org-wide) ----
export const getLeaveInbox = () =>
  api<{ leaves: LeaveDTO[] }>('/admin/leaves').then((r) => r.leaves);

// Dashboard override — records the decision as made by admin (rules 6/7).
export const decideLeave = (id: string, decision: 'approved' | 'declined', managerNote?: string) =>
  api<{ leave: LeaveDTO }>(`/admin/leaves/${id}/decision`, {
    method: 'PATCH',
    body: { decision, ...(managerNote ? { managerNote } : {}) },
  }).then((r) => r.leave);

// An employee's request to cancel an approved leave: approving cancels the leave, declining keeps it.
export const decideLeaveCancellation = (id: string, decision: 'approved' | 'declined', note?: string) =>
  api<{ leave: LeaveDTO }>(`/admin/leaves/${id}/cancellation`, {
    method: 'PATCH',
    body: { decision, ...(note ? { note } : {}) },
  }).then((r) => r.leave);

// HR cancels a leave (approved or pending) from the dashboard: its days go back on the balance.
export const adminCancelLeave = (id: string, note?: string) =>
  api<{ leave: LeaveDTO }>(`/admin/leaves/${id}/cancel`, { method: 'POST', body: note ? { note } : {} }).then((r) => r.leave);

// ---- Overtime (org-wide) ----
export const getOvertimeInbox = () =>
  api<{ overtime: OvertimeDTO[] }>('/admin/overtime').then((r) => r.overtime);

export const decideOvertime = (
  id: string,
  decision: 'approved' | 'declined',
  managerNote?: string,
  /** On approval, HR's final call; absent, the employee's preference stands. */
  compensation?: OvertimeCompensation,
) =>
  api<{ overtime: OvertimeDTO }>(`/admin/overtime/${id}/decision`, {
    method: 'PATCH',
    body: { decision, ...(managerNote ? { managerNote } : {}), ...(decision === 'approved' && compensation ? { compensation } : {}) },
  }).then((r) => r.overtime);

// ---- Reimbursements (org-wide, dashboard-only decisions) ----
export const getRegularizationInbox = () =>
  api<{ regularizations: RegularizationDTO[] }>('/admin/regularizations').then((r) => r.regularizations);

export const decideRegularization = (
  id: string,
  decision: 'approved' | 'declined',
  managerNote?: string,
) =>
  api<{ regularization: RegularizationDTO }>(`/admin/regularizations/${id}/decision`, {
    method: 'PATCH',
    body: { decision, ...(managerNote ? { managerNote } : {}) },
  }).then((r) => r.regularization);

export const getReimbInbox = () =>
  api<{ claims: ClaimDTO[] }>('/admin/reimbursements').then((r) => r.claims);

export const decideReimb = (
  id: string,
  decision: 'approved' | 'declined' | 'paid',
  managerNote?: string,
) =>
  api<{ claim: ClaimDTO }>(`/admin/reimbursements/${id}/decision`, {
    method: 'PATCH',
    body: { decision, ...(managerNote ? { managerNote } : {}) },
  }).then((r) => r.claim);

// ---- Claim projects (features.claimProjects): typed by employees, grouped by Suwi, corrected by HR ----
export type ClaimProjectDTO = { id: string; name: string; createdBy: 'new' | 'suwi' | 'hr' };
export const getClaimProjects = () =>
  api<{ projects: ClaimProjectDTO[] }>('/admin/claim-projects').then((r) => r.projects);
/** Moves one claim: into a project by id, into a new one by name, or out of every project. */
export const moveClaimProject = (claimId: string, to: { projectId: string } | { name: string } | { none: true }) =>
  api<{ project: ClaimProjectDTO | null }>(`/admin/reimbursements/${claimId}/project`, { method: 'PATCH', body: to }).then((r) => r.project);
export const renameClaimProject = (projectId: string, name: string) =>
  api<{ project: ClaimProjectDTO }>(`/admin/claim-projects/${projectId}`, { method: 'PATCH', body: { name } }).then((r) => r.project);
export const mergeClaimProjects = (projectId: string, intoId: string) =>
  api<{ into: ClaimProjectDTO; claimsMoved: number }>(`/admin/claim-projects/${projectId}/merge`, { method: 'POST', body: { intoId } });

// ---- Company settings (week-off days + per-team overtime) ----
export type CompanySettings = {
  weekoffDays: number[]; // 0 = Sunday .. 6 = Saturday
  overtimeDisabledDepartments: string[];
  departments: string[]; // all departments in the org, for building toggles
  /** Every designation: those people hold and those HR created. */
  designations: string[];
  /** The departments and designations HR created here, before anyone holds them. */
  departmentList: string[];
  designationList: string[];
  /** Day of month review cycles open on (1-28). */
  reviewCycleStartDay: number;
  /** Where that day currently puts the org — `YYYY-MM` plus its date bounds. */
  currentCycle: { period: string; start: string; end: string };
};

// —— Organisation page ——————————————————————————————————————————————
/** The company's names, filing address and contact emails; `saved` is false until HR first saves. */
export type OrganisationProfileDTO = {
  registeredName: string; displayName: string; country: string; industry: string; incorporatedOn: string;
  addressLine1: string; addressLine2: string; city: string; state: string; pincode: string; addressCountry: string;
  primaryContactEmail: string; senderEmail: string; senderName: string; replyToEmail: string;
  saved: boolean; companyName: string; updatedAt: string | null;
};
export const getOrganisationProfile = () =>
  api<{ profile: OrganisationProfileDTO }>('/admin/company/profile').then((r) => r.profile);
export const saveOrganisationProfile = (input: Partial<Omit<OrganisationProfileDTO, 'saved' | 'companyName' | 'updatedAt'>>) =>
  api<{ profile: OrganisationProfileDTO }>('/admin/company/profile', { method: 'PUT', body: input }).then((r) => r.profile);

export const getCompanySettings = () =>
  api<{ settings: CompanySettings }>('/admin/company/settings').then((r) => r.settings);

export const updateCompanySettings = (
  patch: Partial<
    Pick<
      CompanySettings,
      'weekoffDays' | 'overtimeDisabledDepartments' | 'reviewCycleStartDay' | 'departmentList' | 'designationList'
    >
  >,
) =>
  api<{ settings: CompanySettings }>('/admin/company/settings', {
    method: 'PATCH',
    body: patch,
  }).then((r) => r.settings);

// Presigned URL to view the uploaded bill for a claim.
export const getReimbReceiptUrl = (id: string) =>
  api<{ receipt: { url: string; receiptName: string } }>(`/reimbursements/${id}/receipt-url`).then(
    (r) => r.receipt,
  );

// ---- Feedback (org-wide) ----
export type FeedbackDTO = {
  id: string;
  employeeUserId: string;
  employeeName: string;
  department?: string;
  managerUserId: string;
  managerName?: string;
  period: string;
  status: 'saved' | 'sent';
  overallScore: number;
  // `subtitle` is snapshotted onto the record when the review is saved, so a
  // sent review keeps reading the way it did even if HR later renames the KPI.
  parameters: { name: string; subtitle?: string; score: number; note: string }[];
  extra: string;
  updatedAt?: string;
  sentAt?: string;
};

export const getAllFeedback = () =>
  api<{ feedback: FeedbackDTO[] }>('/admin/feedback').then((r) => r.feedback);

// ---- Employees (org-wide) ----
export type EmployeeDTO = {
  userId: string;
  name: string;
  email?: string;
  /** Absolute, or root-relative to the API when served from its fallback store. */
  profilePhotoUrl?: string;
  documents?: EmployeeDocumentDTO[];
  department?: string;
  designation?: string;
  role: 'manager' | 'employee';
  isLeadership: boolean;
  dashboardAccess: boolean;
  managerUserId?: string;
  managerName?: string;
  lifecycleStatus?: string;
  /** An exit HR recorded (companies with Exits on): on notice until lastWorkingDay, then left. */
  exit?: { lastWorkingDay: string; kind: string; left: boolean } | null;
  employeeId?: string;
  location?: string;
  branch?: string;
  /** `User.recognition.label`, when they hold one. */
  recognition?: string;
  employeeType?: string;
  /** The contractor (vendor) who supplies this person; set only for contractors' workers. */
  vendor?: string;
  /** YYYY-MM-DD */
  joiningDate?: string;
  /** YYYY-MM-DD */
  birthday?: string;
  gender?: string;
  /** Father's (or husband's) name, as on the joining form. */
  fatherName?: string;
  phone?: string;
  isDirector?: boolean;
};

export const getAllEmployees = () =>
  api<{ employees: EmployeeDTO[] }>('/admin/employees').then((r) => r.employees);

export type CreateEmployeeInput = {
  name: string; email: string; designation?: string; department?: string;
  location?: string; employeeType?: string; managerUserId?: string;
  birthday?: string; joiningDate?: string;
  employeeId?: string; gender?: string; mobile?: string; branch?: string; fatherName?: string;
  /** Their own email: the joining portal and app onboarding use it. */
  personalEmail?: string;
  /** The onboarding template for someone who joined within the last month. */
  onboardingTemplateId?: string;
};

/** One employee's month, every day named — including the ones nobody worked. */
export type CalendarDayStatus = ReportStatus | 'week_off' | 'holiday' | 'upcoming' | 'before_joining';
export type CalendarDayDTO = {
  date: string;
  status: CalendarDayStatus;
  label: string | null;
  punchIn: string | null;
  punchOut: string | null;
  lateByMinutes: number;
  earlyByMinutes?: number;
  /** Leave for half the day (paid, or without pay: half a day of loss of pay). */
  halfDay?: true;
  /** Set when HR marked the day: what it would have been, and who changed it. */
  hr?: { previousStatus: CalendarDayStatus; previousLabel: string | null; note?: string; setByName?: string; setAt: string; leaveType?: string; /** A Present mark set as worked from home. */ wfh?: true; /** From the company's attendance register or salary sheet: shown as the sheet's own mark. */ register?: true };
  /** Loaded from the company's own attendance register or salary sheet: shown as the sheet's own mark (P, OD, C/OFF…). */
  register?: true;
  /** A register day written as worked from home. */
  wfh?: true;
  /** Whether HR may mark this day now: the current month, or any day of the open pay period (26–31 of last month for a 26th–25th cycle) or of an open run. */
  canMark?: boolean;
};
/** What HR can mark a day as. */
export type HrDayStatus = 'present' | 'half_day' | 'absent' | 'on_leave' | 'week_off' | 'holiday';
export type EmployeeCalendarDTO = {
  month: string;
  shift: string;
  window: string;
  punchFormat: string;
  days: CalendarDayDTO[];
  totals: Record<CalendarDayStatus, number>;
};
/** One leave type's balance, as the employee's app shows it. Leave without pay is `unlimited` and `unpaid`. */
export type LeaveBalanceItemDTO = { key: string; name: string; total: number; used: number; remaining: number; /** Days taken beyond the total: shown as a negative balance, in red. */ short?: number; unlimited?: true; unpaid?: true; /** HR may change its total (a yearly, paid type). */ editable?: true };
/** An employee's real leave balance for the year (read only). */
export const getEmployeeLeaveBalance = (userId: string) =>
  api<{ balance: { year: number; types: LeaveBalanceItemDTO[]; unlimitedLeave?: true } }>(`/admin/employees/${userId}/leave-balance`).then((r) => r.balance);

/** HR sets a leave type's total for the year; taken days stay as they are. Answers the new balance. */
export const setEmployeeLeaveTotal = (userId: string, type: string, total: number) =>
  api<{ balance: { year: number; types: LeaveBalanceItemDTO[] } }>(`/admin/employees/${userId}/leave-balance/${encodeURIComponent(type)}`, { method: 'PUT', body: { total } }).then((r) => r.balance);

/** One leave type's balance in the Time office list; monthly types say which month. */
export type LeaveBalanceCellDTO = LeaveBalanceItemDTO & { cadence?: 'monthly'; period?: string };
/** Time office › Leave balances: one active employee and every type on their template. */
export type LeaveBalancePersonDTO = {
  userId: string; name: string; employeeId: string; email: string; department: string; designation: string; location: string; manager: string;
  /** Their shift template's name, where the leave types come from. */
  template: string;
  /** Whether the person asking may set this person's totals (as the profile's pencil). */
  canEdit: boolean;
  types: LeaveBalanceCellDTO[];
  /** Their template keeps no leave balance: leave is approved, never counted down. */
  unlimitedLeave?: true;
  error?: string;
};
export type LeaveBalanceTypeDTO = { key: string; name: string; editable: boolean; unpaid: boolean; monthly: boolean };
export type LeaveBalancesDTO = { year: number; types: LeaveBalanceTypeDTO[]; canImport: boolean; people: LeaveBalancePersonDTO[] };
/** Every active employee's leave balance for the year, in one read. */
export const getLeaveBalances = (year?: number) =>
  api<LeaveBalancesDTO & { success: boolean }>(`/admin/leave-balances${year ? `?year=${year}` : ''}`);

/** One person and leave type in the balance import: Sowaka's figure now and the file's. */
export type LeaveImportLine = {
  row: number; userId: string; name: string; employeeId: string; department: string; type: string; typeName: string; column: string;
  taken: number; totalNow: number; availableNow: number; totalNew: number; availableNew: number; difference: number; note?: string;
};
export type LeaveImportPreview = {
  importId: string;
  year: number;
  mode: 'available' | 'total';
  fileColumns: { header: string; key: string; field: string; sample: string }[];
  fieldChoices: { field: string; label: string }[];
  changes: LeaveImportLine[];
  same: LeaveImportLine[];
  unchanged: number;
  notInFile: { userId: string; name: string; employeeId: string; department: string }[];
  unmatched: { row: number; value: string; message: string }[];
  errors: { row: number; name: string; employeeId: string; column: string; value: string; message: string }[];
  rows: { row: number; name: string; employeeId: string; status: 'changed' | 'unchanged' | 'not matched' | 'not imported'; detail: string }[];
};
export type LeaveImportResult = { people: number; values: number; unchanged: number; failed: { row: number; name: string; message: string }[] };
/** What a sheet of leave balances would change; nothing is saved. */
export const previewLeaveImport = (fileName: string, rows: Record<string, string>[], opts: { mapping?: Record<string, string>; mode?: 'available' | 'total' } = {}) =>
  api<{ preview: LeaveImportPreview }>('/admin/leave-balances/import/preview', { method: 'POST', body: { fileName, rows, ...opts } }).then((r) => r.preview);
export const applyLeaveImport = (importId: string, declined: { row: number; type: string }[] = []) =>
  api<{ result: LeaveImportResult }>(`/admin/leave-balances/import/${importId}/apply`, { method: 'POST', body: { declined } }).then((r) => r.result);
export const cancelLeaveImport = (importId: string) => api(`/admin/leave-balances/import/${importId}/cancel`, { method: 'POST' });

export const getEmployeeCalendar = (userId: string, month: string) =>
  api<{ calendar: EmployeeCalendarDTO }>(`/admin/employees/${userId}/calendar?month=${month}`).then((r) => r.calendar);

/** Mark one day of the current month; it overrides punches, leave and holidays everywhere. */
/** `leaveType` for "On leave": which leave the day comes out of (the server takes one day from that balance, or half a day with `halfDay`). */
/** `wfh` with "present": the day was worked from home (Present everywhere; the calendar says so). */
export const setCalendarDay = (userId: string, date: string, status: HrDayStatus, note?: string, leaveType?: string, halfDay?: boolean, wfh?: boolean) =>
  api(`/admin/employees/${userId}/calendar/${date}`, { method: 'PUT', body: { status, ...(note ? { note } : {}), ...(leaveType ? { leaveType } : {}), ...(halfDay && status === 'on_leave' ? { halfDay: true } : {}), ...(wfh && status === 'present' ? { wfh: true } : {}) } });

/** Take HR's mark off a day; it goes back to what the record says. */
export const clearCalendarDay = (userId: string, date: string) =>
  api(`/admin/employees/${userId}/calendar/${date}`, { method: 'DELETE' });

// HR takes the late or left-early mark off one day (or puts it back with removed: false); the day stays as punched.
export const setDayMarkRemoved = (userId: string, date: string, mark: 'late' | 'early', removed = true) =>
  api<{ removed: boolean }>(`/admin/employees/${userId}/calendar/${date}/marks`, { method: 'PUT', body: { mark, removed } });

/** What HR may file against an employee. Mirrors the server's list. */
export const EMPLOYEE_DOCUMENT_TYPES = ['Offer letter', 'ID proof', 'Address proof', 'Experience letter', 'Resume', 'Agreement', 'Joining form', 'Enrolment form', 'Form 11', 'Aadhaar card', 'PAN card', 'Bank detail', 'Photograph', 'Education certificate', 'Asset handover form', 'Other'] as const;

export type EmployeeDocumentDTO = {
  id: string;
  name: string;
  type: string | null;
  /** A link the browser can open; short-lived for stored files. */
  url?: string;
  uploadedAt: string | null;
  size: number | null;
  /** Uploaded by the candidate on the joining portal, or filed by HR (older records have none: filed). */
  source?: 'onboarding' | 'filed';
  /** What the document is ("PAN card"). */
  label?: string;
  /** An onboarding upload's review state (todo, in_review, approved, sent_back). */
  status?: string;
  /** Its files; `url` is a full link or an API path. Older records have only the `url` above. */
  files?: Array<{ id: string; name: string; contentType: string; size: number; url: string }>;
};

/** Uploads one document and returns the employee's whole list, as the server now has it. */
export const addEmployeeDocument = (userId: string, type: string, file: File) => {
  const form = new FormData();
  form.append('type', type);
  form.append('document', file);
  return apiUpload<{ documents: EmployeeDocumentDTO[] }>(`/admin/employees/${userId}/documents`, form)
    .then((r) => r.documents);
};

export const removeEmployeeDocument = (userId: string, documentId: string) =>
  api<{ documents: EmployeeDocumentDTO[] }>(`/admin/employees/${userId}/documents/${documentId}`, { method: 'DELETE' })
    .then((r) => r.documents);

/** The company's account limit (null for none) and the accounts already in use. */
export const getAccountLimit = () =>
  api<{ max: number | null; used: number }>('/admin/account-limit')
    .then((r) => ({ max: r.max ?? null, used: r.used ?? 0 }));

/** Profile details as the Edit details form sends them; fields left out stay as they are. */
export type EmployeeDetailsInput = {
  name?: string; email?: string; employeeId?: string; joiningDate?: string; birthday?: string;
  mobile?: string; gender?: string; designation?: string; department?: string; location?: string;
  employeeType?: 'full_time' | 'contract' | 'intern'; isDirector?: boolean; fatherName?: string;
};
/** Only for someone given the right, on themselves and the people below them; the server checks. */
export const updateEmployeeDetails = (userId: string, input: EmployeeDetailsInput) =>
  api<{ employee: { userId: string; changed: string[] } }>(`/admin/employees/${userId}`, { method: 'PATCH', body: input });

// —— People › Activity ——
export type EmployeeActivityDTO = {
  id: string; at: string; by: string; via: 'dashboard' | 'suwi' | 'import' | 'setup';
  kind: 'details' | 'manager' | 'shift' | 'kpi' | 'paid_days' | 'created';
  title: string; changes: { field: string; label: string; from: string; to: string }[];
  effectiveFrom: string | null; proposalTitle: string | null;
};
/** Who changed what on this person, newest first; `before` is the last id already shown. */
export const getEmployeeActivity = (userId: string, before?: string) =>
  api<{ items: EmployeeActivityDTO[]; more: boolean }>(`/admin/employees/${userId}/activity${before ? `?before=${before}` : ''}`);

// —— People › Import ——
export type EmployeeImportChange = { field: string; label: string; from: string; to: string; kind: 'changed' | 'added' | 'removed' };
export type EmployeeImportPreview = {
  importId: string;
  columns: { field: string; label: string; from: string }[];
  emptyRemoves: boolean;
  notes: string[];
  fileColumns: { header: string; key: string; field: string; sample: string }[];
  fieldChoices: { field: string; label: string }[];
  ignoredColumns: string[];
  newEmployees: { row: number; values: Record<string, string> }[];
  updates: { row: number; userId: string; name: string; employeeId: string; changes: EmployeeImportChange[] }[];
  unchanged: number;
  errors: { row: number; message: string }[];
  skippedCells: { row: number; name: string; label: string; value: string; message: string; field: string; column: string; suggested?: string[] }[];
  pickLists: Partial<Record<'manager' | 'salaryTemplate' | 'paidDaysTemplate' | 'shiftTemplate' | 'kpiTemplate', { value: string; label: string }[]>>;
  rows: { row: number; name: string; employeeId: string; status: 'new' | 'updated' | 'unchanged' | 'not imported'; detail: string }[];
  accountLimit: { max: number | null; used: number; afterImport: number };
};
export type EmployeeImportResult = { created: number; updated: number; failed: { row: number; message: string }[] };
export type EmployeeImportColumn = { field: string; header: string; aliases: string[]; hint: string };
export const getEmployeeImportTemplate = () => api<{ accepted: EmployeeImportColumn[]; headers: string[]; rows: string[][] }>('/admin/employees/import/template');
export const previewEmployeeImport = (fileName: string, rows: Record<string, string>[], opts: { emptyRemoves?: boolean; mapping?: Record<string, string> } = {}) =>
  api<{ preview: EmployeeImportPreview }>('/admin/employees/import/preview', { method: 'POST', body: { fileName, rows, ...opts } }).then((r) => r.preview);
/** Applies a previewed import, leaving out declined changes and skipped rows. */
export const applyEmployeeImport = (importId: string, choices: { declined: { row: number; field: string }[]; skipRows: number[] } = { declined: [], skipRows: [] }) =>
  api<{ result: EmployeeImportResult }>(`/admin/employees/import/${importId}/apply`, { method: 'POST', body: choices }).then((r) => r.result);
export const cancelEmployeeImport = (importId: string) => api(`/admin/employees/import/${importId}/cancel`, { method: 'POST' });

export type PeopleTaskKey = 'details' | 'shift' | 'kpi' | 'salary' | 'bank';
export type PeopleTasksDTO = {
  period: string;
  payroll: boolean;
  total: number;
  people: { userId: string; name: string; employeeId: string; designation: string; department: string; joiningDate: string; tasks: { key: PeopleTaskKey; label: string; detail: string }[] }[];
};
/** People › Tasks: everyone whose setup is incomplete, worked out fresh each time. */
export const getPeopleTasks = () => api<PeopleTasksDTO & { success: boolean }>('/admin/employees/tasks');

/** An exit HR recorded (People › Exits). state: notice (still working), leaving (past the last day, access ends within the hour), left. */
export type ExitKind = 'resigned' | 'terminated' | 'absconded' | 'retired' | 'other';
export type ExitRuleKind = ExitKind | 'consultant';
/** What an exit does (Setup › Payroll › Exit settings, per kind; changeable on each exit). */
export type ExitRules = {
  holdPay: boolean;
  access: 'day_after' | 'at_once' | 'never';
  noticePay: 'none' | 'hr_chooses' | 'pay';
  noticeRecovery: 'none' | 'days_not_served' | 'whole_notice';
};
/** How the notice lines of a settlement are worked out, and when the team is told. */
export type ExitNoticeSettings = { recoveryBasis: 'basic_30' | 'gross_30' | 'basic_month'; noticePayBasis: 'gross_30' | 'basic_30' | 'gross_month'; leaveCoversShortfall: boolean; teamNoticeDays: number };
export type ExitSettingsDTO = { kinds: { kind: ExitRuleKind; rules: ExitRules; isDefault: boolean }[]; defaults: Record<ExitRuleKind, ExitRules>; noticeDays: number | null; notice: ExitNoticeSettings; noticeDefaults: ExitNoticeSettings };
export const getExitSettings = () => api<ExitSettingsDTO>('/admin/exit-settings');
export const saveExitSettings = (kinds: Partial<Record<ExitRuleKind, Partial<ExitRules> | null>>, noticeDays?: number | null, notice?: Partial<ExitNoticeSettings>) =>
  api<ExitSettingsDTO>('/admin/exit-settings', { method: 'PUT', body: { kinds, ...(noticeDays !== undefined ? { noticeDays } : {}), ...(notice ? { notice } : {}) } });
export type ExitClearanceItem = { key: string; label: string; done: boolean; doneAt: string | null; doneByName: string; team?: 'manager' | 'admin' | 'it' | 'finance' | null; amountPaise?: number; note?: string };
export type ExitInterviewReason = 'pay' | 'growth' | 'manager' | 'work_life' | 'relocation' | 'studies' | 'the_work' | 'personal' | 'other';
export type ExitInterview = { reason?: ExitInterviewReason; workRating?: number; managerRating?: number; comeBack?: 'yes' | 'maybe' | 'no'; change?: string; filledBy: 'employee' | 'hr'; filledByName?: string; filledAt: string };
export type ExitDTO = {
  userId: string; name: string; employeeId: string; department: string; designation: string; joiningDate: string | null;
  kind: ExitKind; kindLabel: string; noticeFrom: string | null; lastWorkingDay: string; noticeDays: number | null; note: string;
  recordedByName: string; recordedAt: string; accessEndedAt: string | null; state: 'notice' | 'leaving' | 'left'; status: string;
  /** notice: working their notice; settlement_due: gone, the settlement is not paid yet; left: settled. */
  stage: 'notice' | 'settlement_due' | 'left';
  rules: ExitRules;
  team: { newManagerUserId: string; newManagerName: string; move: 'day_after' | 'now'; movedAt: string | null; toldAt: string | null; size: number } | null;
  clearance: ExitClearanceItem[]; clearanceDone: boolean;
  interview: ExitInterview | null;
  /** An absconding whose case HR has not closed yet: its settlement has not started. */
  caseOpen: boolean; caseClosedAt: string | null;
  settlement: { status: SettlementStatus; payablePaise: number } | null;
};
export type SettlementStatus = 'draft' | 'approved' | 'paid';
export type SettlementLine = { key: string; side: 'earning' | 'deduction'; label: string; note?: string; computedPaise: number; amountPaise: number; changedReason?: string; changedByName?: string; period?: string; estimated?: boolean;
  /** A month the settlement works out itself: its days, for HR to change the loss of pay. */
  days?: { base: number; employed: number; lopDays: number; paidDays: number; typed?: boolean; typedByName?: string } };
export type SettlementTax = { engine: boolean; regime?: 'new' | 'old'; fy: string; paidTaxablePaise: number; settlementTaxablePaise: number; excessExemptPaise: number; taxableIncomePaise?: number; annualTaxPaise?: number; alreadyDeductedPaise: number; duePaise: number; refundViaReturnPaise?: number };
export type SettlementDTO = {
  status: SettlementStatus; lines: SettlementLine[]; earningsPaise: number; deductionsPaise: number; payablePaise: number; tax: SettlementTax | null;
  clearanceOverrideReason: string | null; approvedAt: string | null; approvedByName: string | null; paidAt: string | null; paidByName: string | null; updatedAt: string;
  /** Why there are no figures yet (no salary structure): the payroll rules come from Payroll only, so nothing is worked out and nothing can be approved. */
  notSetUp?: string | null;
};
export type ExitDetailDTO = { exit: ExitDTO; settlement: SettlementDTO | null; company: { name: string; address: string; org?: string } };
export type ExitInput = { kind: ExitKind; lastWorkingDay: string; noticeFrom?: string; noticeDays?: number | null; note?: string; newManagerUserId?: string; moveTeamNow?: boolean; endAccessNow?: boolean; rules?: Partial<ExitRules> };
export const getExitDetail = (userId: string) => api<ExitDetailDTO>(`/admin/employees/${userId}/exit`);
export const setExitClearance = (userId: string, key: string, done: boolean) => api<ExitDetailDTO>(`/admin/employees/${userId}/exit/clearance`, { method: 'PUT', body: { key, done } });
export const saveExitInterview = (userId: string, body: Partial<ExitInterview>) => api<ExitDetailDTO>(`/admin/employees/${userId}/exit/interview`, { method: 'PUT', body });
export const closeExitCase = (userId: string) => api<ExitDetailDTO>(`/admin/employees/${userId}/exit/close-case`, { method: 'POST' });
export const settlementAction = (userId: string, action: 'line' | 'days' | 'approve' | 'reopen' | 'paid', body: Record<string, unknown> = {}) =>
  api<ExitDetailDTO>(`/admin/employees/${userId}/exit/settlement/${action}`, { method: 'POST', body });
export const listExits = () => api<{ exits: ExitDTO[] }>('/admin/exits').then((r) => r.exits);
export const recordExit = (userId: string, input: ExitInput) =>
  api<{ exit: ExitDTO }>(`/admin/employees/${userId}/exit`, { method: 'PUT', body: input }).then((r) => r.exit);
export const withdrawExit = (userId: string) => api<{ withdrawn: boolean }>(`/admin/employees/${userId}/exit`, { method: 'DELETE' });
export const endExitAccessNow = (userId: string) =>
  api<{ exit: ExitDTO }>(`/admin/employees/${userId}/exit/end-access`, { method: 'POST' }).then((r) => r.exit);

/** Delete an employee for good (dashboard admins); `confirmName` is their name, typed. */
export const deleteEmployee = (userId: string, confirmName: string) =>
  api<{ deleted: boolean }>(`/admin/employees/${userId}`, { method: 'DELETE', body: { confirmName } });

/** The ID Add employee opens with: one after the company's highest ("" when there is none to follow). */
export const getNextEmployeeId = () =>
  api<{ employeeId: string | null }>('/admin/employee-id/next').then((r) => r.employeeId ?? '');
/** Whether a typed employee ID is taken, with the next free one when it is. */
export const checkEmployeeId = (employeeId: string) =>
  api<{ inUse: boolean; next: string | null }>(`/admin/employee-id/check?employeeId=${encodeURIComponent(employeeId)}`)
    .then((r) => ({ inUse: r.inUse === true, next: r.next ?? '' }));

export const createEmployee = (input: CreateEmployeeInput) =>
  api<{ employee: EmployeeDTO & { onboardingJourneyId?: string } }>('/admin/employees', { method: 'POST', body: input })
    .then((r) => r.employee);

export type LeaderboardEntryDTO = { rank: number; userId: string; playerName: string; score: number; achievedAt: string };
export type GameDTO = {
  id: string; name: string; description: string; hostedUrl: string;
  technology: 'vanilla_js' | 'react_js'; accentColor: string; instructions?: string;
  active: boolean; leaderboard?: LeaderboardEntryDTO[];
};
export type GameInput = Omit<GameDTO, 'id' | 'leaderboard'>;

export const getGames = () => api<{ games: GameDTO[] }>('/admin/games').then((r) => r.games);
export const createGame = (input: GameInput) => api<{ game: GameDTO }>('/admin/games', { method: 'POST', body: input }).then((r) => r.game);
export const updateGame = (id: string, input: GameInput) => api<{ game: GameDTO }>(`/admin/games/${id}`, { method: 'PATCH', body: input }).then((r) => r.game);
export const deleteGame = (id: string) => api(`/admin/games/${id}`, { method: 'DELETE' });
export const publishGame = (id: string) => api(`/admin/games/${id}/publish`, { method: 'POST' });

// ---- Manager workspace (the dashboard user's own feedback-giving context) ----
export const getWorkspace = () => api<WorkspaceDTO>('/manager/workspace');

// ---- Shift templates ----
// A shift carries the thresholds attendance is graded against, so these are
// live records: what HR saves here is what the app reads.
export type DayMark = 'Absent' | 'Half Day' | 'Present';

/** The built-in 'casual', 'earned', 'comp_off' and 'sick', or a slug HR made from a name ('emergency'). */
export type LeaveTypeKey = string;

/**
 * One leave type's accrual and what happens to an unused balance at year end.
 * Carry forward first, then encash what is left; anything still remaining
 * lapses, which is why lapse is shown rather than set.
 */
export type LeaveTypeRule = {
  key: LeaveTypeKey;
  name: string;
  /** Days earned per month. Always 0 for comp-off, which overtime credits. */
  perMonth: number;
  /** 'monthly' closes the balance at the end of every month instead of once a year. */
  resetOn: 'calendar_year' | 'financial_year' | 'monthly';
  carryForwardDays: number;
  encashment: 'none' | 'all' | 'limit';
  encashLimitDays: number;
  /** How far ahead this type can be applied for. */
  advanceDays: number;
  allowBackdated: boolean;
  backdatedDays: number;
  /**
   * Leave without pay: no balance (it can always be applied for) and every
   * approved day is loss of pay. Only HR sets it, here. Never on comp-off.
   */
  unpaid?: boolean;
  /** Days a year, exactly (company feature leaveCreditRules); perMonth then is its rounded twelfth. */
  perYear?: number;
  /** 'year_start': the whole year's days at once on its first day (joiners: the months left). */
  creditAt?: 'monthly' | 'year_start';
  /** Rule based on joining date: nothing until this many months after joining. */
  eligibleAfterMonths?: number;
  /** Until then: 'apply' they can still apply (manager decides), 'apply_unpaid' they can apply but it is loss of pay, else they cannot. */
  beforeEligible?: 'apply' | 'apply_unpaid' | 'cannot_apply';
  /** Months of the next year in which a year's days can still be taken (1 = until 31 January); the new year's days are for leave after them. Calendar-year types. */
  graceMonths?: number;
  /** Earned by days present, for people at these locations (none: everyone): each month that is over gives the highest step reached. */
  byDaysPresent?: { locations: string[]; tiers: { fromDays: number; days: number }[] };
  /** Off means nobody can apply for it; leave already taken keeps reading. */
  active: boolean;
};

/** Year-end split for one balance — mirrors processYearEnd on the server. */
export function processYearEnd(closing: number, rule: LeaveTypeRule) {
  const balance = Math.max(0, closing);
  const carried = Math.min(balance, Math.max(0, rule.carryForwardDays));
  const remainder = balance - carried;
  const encashed =
    rule.encashment === 'all'
      ? remainder
      : rule.encashment === 'limit'
        ? Math.min(remainder, Math.max(0, rule.encashLimitDays))
        : 0;
  return { carried, encashed, lapsed: remainder - encashed };
}

/**
 * How an employee's punches are captured. Set per shift template, so teams on
 * different hardware can run side by side. Only Biometric is wired end to end
 * today; in-app punch-in can be configured ahead of its screens.
 */
export type PunchFormat =
  | 'Biometric'
  | 'Geotag (powered by Sowaka)'
  | 'Present by default (Auto Punch)'
  | 'In-app punch in';

/** Whether a day is built from one punch or two. */
export type PunchMode = 'Both punches' | 'Single punch';

/** What an employee may ask an absent day to be changed to. */
export type CorrectionOutcome = 'Full day' | 'Half day' | 'Leave';

// A template is a named override of the org policy plus the people it covers.
// It starts as a copy of the org policy and every field is editable; anyone it
// is not assigned to stays on the org policy.
export type ShiftDTO = {
  id: string;
  name: string;
  active: boolean;
  policy: ShiftPolicyDTO;
  /** How this template's people punch. Empty means the org's setting applies. */
  punchFormat: PunchFormat | '';
  punchMode: PunchMode | '';
  /** Whether this shift may claim overtime; null takes the org's answer. */
  overtimeEligible: boolean | null;
  /** The template everyone not assigned elsewhere follows. One per org. */
  isDefault: boolean;
  createdAt?: string;
  assignedUserIds: string[];
  assignedCount: number;
  /** On the default template: people on it only because they are on no other. Zero elsewhere. */
  defaultedCount: number;
};

/** Everyone a template covers: assigned to it, plus — on the default — everyone assigned nowhere. */
export const shiftHeadcount = (shift: Pick<ShiftDTO, 'assignedCount' | 'defaultedCount'>) =>
  shift.assignedCount + (shift.defaultedCount ?? 0);

export type ShiftInput = {
  name: string;
  active?: boolean;
  /** Only the fields being changed; the rest keep the template's current values. */
  policy?: Partial<ShiftPolicyDTO>;
  /** How this template's people punch. Empty inherits the org's setting. */
  punchFormat?: PunchFormat | '';
  punchMode?: PunchMode | '';
  /** Sent only when this shift overrides the org's overtime answer. */
  overtimeEligible?: boolean;
};

/** One person a rule set selected, and the shift they are on today. */
export type ShiftAudienceMember = {
  userId: string;
  name: string;
  employeeId: string;
  department: string;
  designation: string;
  location: string;
  managerName: string;
  currentShift: { id: string; name: string } | null;
};

export type ShiftRules = {
  locations?: string[];
  designations?: string[];
  departments?: string[];
  managerUserIds?: string[];
};

export const resolveShiftAudience = (rules: ShiftRules) =>
  api<{ rules: Required<ShiftRules>; members: ShiftAudienceMember[] }>('/admin/shifts/audience', {
    method: 'POST', body: rules,
  });

// A move takes effect the day after it is made — the day already under way was
// worked under the old shift — and the server says which day that is.
export const assignShift = (id: string, userIds: string[]) =>
  api<{ shift: ShiftDTO & { effectiveFrom?: string } }>(`/admin/shifts/${id}/assign`, { method: 'POST', body: { userIds } })
    .then((r) => r.shift);

export const unassignShift = (id: string, userIds: string[]) =>
  api<{ shift: ShiftDTO & { effectiveFrom?: string } }>(`/admin/shifts/${id}/unassign`, { method: 'POST', body: { userIds } })
    .then((r) => r.shift);

// The org-wide policy behind Shifts › Policies. This is the setup: what HR
// saves here is what the app grades every attendance day against. Each tab
// patches only the fields it owns.
export type ShiftHalfDayRulesDTO = {
  /** Fewer hours than the half-day minimum is absent, not a half day. */
  minHalfDayEnabled: boolean;
  /** Fewer hours than the full-day minimum is a half day. */
  minFullDayEnabled: boolean;
  lateArrivalEnabled: boolean;
  lateArrivalMinutes: number;
  earlyLeaveEnabled: boolean;
  earlyLeaveMinutes: number;
};

/** A punch taken away from every office: the reason, the pin and a readable place. */
export type OutsideLocationDTO = {
  reason: string;
  punchType: 'in' | 'out';
  at: string;
  latitude: number;
  longitude: number;
  officeName?: string;
  distanceMeters?: number;
  /** "1.2 km from Sowaka Office". */
  place: string;
};

export type OutsideLocationOutcome = 'request' | 'present';

/** What a geotagged shift does with a punch from outside every office. */
export type OutsideLocationRules = {
  outcome: OutsideLocationOutcome;
  /** HR's own wording — "Working from home", "Client visit". */
  reasons: string[];
};

export const DEFAULT_OUTSIDE_LOCATION: OutsideLocationRules = {
  outcome: 'request',
  reasons: ['Working from home', 'Client visit', 'Out of office'],
};

export type ShiftWindowDTO = { startTime: string; endTime: string; locations?: string[] };

export type ShiftPolicyDTO = {
  /** "HH:MM". An end at or before the start means the shift runs overnight. */
  startTime: string;
  endTime: string;
  /** More timings on the same template; a day is graded on the one starting nearest its punch-in. Ones naming locations are for those people only. */
  moreShifts?: ShiftWindowDTO[];
  missingPunchIn: DayMark;
  missingPunchOut: DayMark;
  missingBoth: DayMark;
  /** Week of month ("1".."5") -> weekday indexes off, 0 = Mon .. 6 = Sun. */
  weeklyOff: Record<string, number[]>;
  /** The four half-day rules, each on or off. */
  halfDay: ShiftHalfDayRulesDTO;
  minHalfDayHours: number;
  minFullDayHours: number;
  /** Whether anyone is categorised late (or early) at all; off keeps the minutes but marks nobody. */
  lateMarkingEnabled: boolean;
  lateGraceMinutes: number;
  earlyMarkingEnabled: boolean;
  earlyOutGraceMinutes: number;
  overtime: {
    /** Whether the org offers overtime at all — the per-employee and per-team
     *  switches still apply on top. */
    eligible: boolean;
    /** How far back an overtime claim can reach, in days. */
    backdateDays: number;
  };
  correction: {
    /** Which missing-punch outcomes an employee may correct. */
    triggers: string[];
    /** Where punch data comes from. */
    punchFormat: PunchFormat;
    /** Whether the day is built from one punch or two. */
    punchMode: PunchMode;
    /** What an absent day may be corrected to. A half day is fixed to a full day. */
    absentOutcomes: CorrectionOutcome[];
    /** Read on a geotagged shift: what an out-of-location punch leads to. */
    outsideLocation?: OutsideLocationRules;
    approver: string;
    managerWithoutEmployee: boolean; hrOverride: boolean; skipLevel: boolean;
    /** How far back a correction may reach, in days. */
    backdateDays: number;
  };
  leave: {
    approver: string;
    hrOverride: boolean;
    /**
     * Whether these employees have a leave balance. Off means unlimited leave:
     * nothing is counted down, and the accrual below describes nothing.
     */
    balanceTracked: boolean;
    /** Accrual, year-end handling and the application window, per leave type. */
    types: LeaveTypeRule[];
  };
  updatedAt?: string;
};

// ---- Offices: where a geotagged punch may be taken from ----
export type OfficeDTO = {
  id: string;
  name: string;
  city: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
};
export type OfficeInput = Omit<OfficeDTO, 'id'>;

export const getOffices = () => api<{ offices: OfficeDTO[] }>('/admin/offices').then((r) => r.offices);
export const createOffice = (input: OfficeInput) =>
  api<{ office: OfficeDTO }>('/admin/offices', { method: 'POST', body: input }).then((r) => r.office);
export const updateOffice = (id: string, input: OfficeInput) =>
  api<{ office: OfficeDTO }>(`/admin/offices/${id}`, { method: 'PATCH', body: input }).then((r) => r.office);
export const deleteOffice = (id: string) =>
  api<{ success: boolean }>(`/admin/offices/${id}`, { method: 'DELETE' });

// ---- Out-of-location check-ins ----
/** One punch taken away from every office, whichever way HR's policy handled it. */
export type OutOfLocationDTO = OutsideLocationDTO & {
  id: string;
  userId: string;
  name: string;
  employeeCode: string;
  department: string;
  manager: string;
  workDate: string;
  /** 'present' marked the day straight away; 'request' went to the manager. */
  outcome: 'present' | 'request';
  status: 'pending' | 'approved' | 'declined';
  decidedByRole?: DecidedByRole;
  managerNote: string;
};

/** Where one punch was taken, as the device reported it. */
export type PunchPlaceDTO = {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  officeName: string | null;
  distanceMeters: number | null;
  inOffice: boolean;
  mocked: boolean;
  place: string;
};
/** One person's one day in the punch log. */
export type PunchDayDTO = {
  userId: string;
  name: string;
  employeeCode: string;
  department: string;
  manager: string;
  workDate: string;
  punchIn: string | null;
  punchOut: string | null;
  inLocation: PunchPlaceDTO | null;
  outLocation: PunchPlaceDTO | null;
  outside: OutsideLocationDTO | null;
  /** The punch-in's face check, only for a viewer with Face ID access; null otherwise. */
  face: 'passed' | 'failed' | null;
  dayType: string | null;
  /** An out-of-location punch still waiting on the manager (no record yet). */
  waiting: boolean;
};
export const getPunchLog = (from: string, to: string) =>
  api<{ punches: PunchDayDTO[] }>(`/admin/punch-log?from=${from}&to=${to}`).then((r) => r.punches);

export type PayCycleDTO = { current: { from: string; to: string } | null; previous: { from: string; to: string } | null };
/** This pay cycle and the last, as payroll reads them. */
export const getPayCycle = () => api<{ cycle: PayCycleDTO }>('/admin/pay-cycle').then((r) => r.cycle);

export const getOutOfLocation = (from: string, to: string) =>
  api<{ checkIns: OutOfLocationDTO[] }>(`/admin/out-of-location?from=${from}&to=${to}`).then((r) => r.checkIns);

export const setDefaultShift = (id: string) =>
  api<{ shift: ShiftDTO }>(`/admin/shifts/${id}/default`, { method: 'POST', body: {} }).then((r) => r.shift);

/**
 * What a template starts from when an org has no default template yet — the
 * same figures the server falls back to. Once an org has a default, a new
 * template copies that instead.
 */
export const DEFAULT_SHIFT_POLICY: ShiftPolicyDTO = {
  startTime: '09:00',
  endTime: '18:00',
  missingPunchIn: 'Absent',
  missingPunchOut: 'Absent',
  missingBoth: 'Absent',
  weeklyOff: { '1': [6], '2': [6], '3': [6], '4': [6], '5': [6] },
  halfDay: { minHalfDayEnabled: false, minFullDayEnabled: true, lateArrivalEnabled: false, lateArrivalMinutes: 120, earlyLeaveEnabled: false, earlyLeaveMinutes: 60 },
  minHalfDayHours: 4,
  minFullDayHours: 8,
  lateMarkingEnabled: true,
  lateGraceMinutes: 10,
  earlyMarkingEnabled: true,
  earlyOutGraceMinutes: 10,
  overtime: { eligible: true, backdateDays: 7 },
  correction: {
    triggers: ['Missing punch-in', 'Missing punch-out', 'Both punches missing'],
    punchFormat: 'Present by default (Auto Punch)',
    punchMode: 'Both punches',
    absentOutcomes: ['Full day', 'Half day', 'Leave'],
    outsideLocation: { ...DEFAULT_OUTSIDE_LOCATION, reasons: [...DEFAULT_OUTSIDE_LOCATION.reasons] },
    approver: 'Reporting manager',
    managerWithoutEmployee: true, hrOverride: true, skipLevel: false,
    backdateDays: 7,
  },
  leave: {
    approver: 'Reporting manager',
    hrOverride: true,
    balanceTracked: true,
    types: [
      { key: 'casual', name: 'Casual Leave', perMonth: 1, resetOn: 'calendar_year', carryForwardDays: 15, encashment: 'none', encashLimitDays: 0, advanceDays: 30, allowBackdated: true, backdatedDays: 3, active: true },
      { key: 'earned', name: 'Earned Leave', perMonth: 1.5, resetOn: 'financial_year', carryForwardDays: 15, encashment: 'all', encashLimitDays: 0, advanceDays: 90, allowBackdated: false, backdatedDays: 0, active: true },
      { key: 'comp_off', name: 'Comp-off', perMonth: 0, resetOn: 'calendar_year', carryForwardDays: 5, encashment: 'none', encashLimitDays: 0, advanceDays: 30, allowBackdated: false, backdatedDays: 0, active: true },
    ],
  },
};

export const getShifts = () => api<{ shifts: ShiftDTO[] }>('/admin/shifts').then((r) => r.shifts);

export const createShift = (input: ShiftInput) =>
  api<{ shift: ShiftDTO }>('/admin/shifts', { method: 'POST', body: input }).then((r) => r.shift);

export const updateShift = (id: string, input: ShiftInput) =>
  api<{ shift: ShiftDTO }>(`/admin/shifts/${id}`, { method: 'PATCH', body: input }).then((r) => r.shift);

export const deleteShift = (id: string) => api<{ newDefault: string | null }>(`/admin/shifts/${id}`, { method: 'DELETE' });

// ---- Holiday bank ----
// A holiday is assigned to employees by their work location; `*` is everyone.
export type HolidayType = 'Public' | 'Restricted' | 'Optional';
export const ALL_LOCATIONS = '*';

export type HolidayDTO = {
  id: string;
  /** Work location, or `*` for every location. */
  state: string;
  type: HolidayType;
  /** YYYY-MM-DD */
  date: string;
  name: string;
};

/** The whole org's master list, across every location. */
export const getHolidays = () =>
  api<{ holidays: HolidayDTO[] }>('/holidays?state=*').then((r) => r.holidays);

export const createHoliday = (input: { date: string; name: string; state: string; type: HolidayType }) =>
  api<{ holiday: HolidayDTO }>('/holidays', { method: 'POST', body: input }).then((r) => r.holiday);

export const deleteHoliday = (id: string) => api(`/holidays/${id}`, { method: 'DELETE' });

// ---- Claims › reimbursement types ----
// The expense types an org lets people claim against. Each carries its own cap,
// which the app checks before submitting and the server enforces on save.
export type ReimbursementTypeDTO = {
  id: string;
  name: string;
  description: string;
  /** Rupees. Zero means uncapped. */
  maxLimit: number;
  /** How far back a claim may be dated, in days. Zero means today only. */
  backdateDays: number;
  /**
   * The salary reimbursement component these claims are the bills for (e.g.
   * FUEL). Such claims are not paid again: they make that component tax-free.
   * null: an ordinary expense claim, paid on the next run.
   */
  payHeadCode?: string | null;
  active: boolean;
};

export type ReimbursementTypeInput = Omit<ReimbursementTypeDTO, 'id'>;

export const getReimbursementTypes = () =>
  api<{ types: ReimbursementTypeDTO[] }>('/admin/reimbursement-types').then((r) => r.types);

export const createReimbursementType = (input: ReimbursementTypeInput) =>
  api<{ type: ReimbursementTypeDTO }>('/admin/reimbursement-types', { method: 'POST', body: input })
    .then((r) => r.type);

export const updateReimbursementType = (id: string, input: ReimbursementTypeInput) =>
  api<{ type: ReimbursementTypeDTO }>(`/admin/reimbursement-types/${id}`, { method: 'PATCH', body: input })
    .then((r) => r.type);

export const deleteReimbursementType = (id: string) =>
  api(`/admin/reimbursement-types/${id}`, { method: 'DELETE' });

// ---- Setup › Policies (what the app shows under Actions › Policies) ----

export type PolicyDTO = {
  key: string;
  title: string;
  /** One line under the name in the app's list; may be empty. */
  summary: string;
  /** Plain text: "- " bullets, "## " headings, a blank line between cards. */
  body: string;
  order: number;
  /** False keeps it off the app without deleting it. */
  active: boolean;
  updatedAt: string;
  updatedBy: string;
  /** The text's version, 1 up: a new text is a new version, which everyone acknowledges again. */
  version: number;
  /** False: read only in the app ("Read"), nothing to acknowledge. */
  ackRequired: boolean;
  /** What changed in this version: the app shows it with "Updated". */
  changeNote: string;
};

export type PolicyInput = Partial<Pick<PolicyDTO, 'title' | 'summary' | 'body' | 'active' | 'ackRequired' | 'changeNote'>>;

export const getPolicies = () =>
  api<{ policies: PolicyDTO[] }>('/admin/policies').then((r) => r.policies);

export const createPolicy = (input: PolicyInput) =>
  api<{ policy: PolicyDTO }>('/admin/policies', { method: 'POST', body: input }).then((r) => r.policy);

export const updatePolicy = (key: string, input: PolicyInput) =>
  api<{ policy: PolicyDTO }>(`/admin/policies/${encodeURIComponent(key)}`, { method: 'PATCH', body: input }).then((r) => r.policy);

export const reorderPolicies = (keys: string[]) =>
  api<{ policies: PolicyDTO[] }>('/admin/policies/order', { method: 'PUT', body: { keys } }).then((r) => r.policies);

export const deletePolicy = (key: string) =>
  api(`/admin/policies/${encodeURIComponent(key)}`, { method: 'DELETE' });

// ---- Connect moderation (what employees reported from the app's feed) ----
export type ContentReportDTO = {
  id: string;
  postId: string;
  commentId?: string;
  target: 'post' | 'comment';
  reason: string;
  reasonLabel: string;
  note?: string;
  reporterUserId: string;
  reporterName: string;
  authorUserId?: string;
  authorName: string;
  excerpt: string;
  currentText: string;
  postTag: string;
  postType: string;
  /** False once the post or comment has been deleted. */
  stillPresent: boolean;
  status: 'open' | 'actioned' | 'dismissed';
  createdAt: string;
  reviewedAt?: string;
  reviewedByName?: string;
  reviewNote?: string;
};

export const getContentReports = (status?: string) =>
  api<{ reports: ContentReportDTO[] }>(
    `/admin/connect/reports${status && status !== 'all' ? `?status=${status}` : ''}`,
  ).then((r) => r.reports);

export const reviewContentReport = (id: string, input: { status: string; note?: string }) =>
  api(`/admin/connect/reports/${id}`, { method: 'PATCH', body: input });

/** Takes the reported post down. Comments are removed by editing the post. */
export const removeReportedPost = (postId: string) =>
  api(`/connect/posts/${postId}`, { method: 'DELETE' });

// ---------------------------------------------------------- engagement posts

/**
 * The engagement formats HR can publish into Connect. One today; the list is
 * what the composer offers, so a new template becomes a new entry here plus a
 * field set below rather than a new screen.
 */
export type EngagementPostType =
  | 'caption_challenge'
  | 'photo_story_challenge'
  | 'most_likely';

export type EngagementPostDTO = {
  id: string;
  type: string;
  tag: string;
  tagIcon: string;
  author: { name: string };
  body: Record<string, unknown>;
  publishedAt: string;
};

export type CaptionChallengeInput = {
  type: EngagementPostType;
  /** The name on the card (for Best Photo, the server's default if empty). */
  title: string;
  /** Best Photo's heading; Caption this carries it too, as the app does. */
  task: string;
  /** HR's to set (the app always posts 10); the server clamps it to 1–100. */
  pointsPerVote: number;
  /** When entries close, as an ISO instant. Empty leaves it open. */
  closesAt: string;
  photo: File | null;
};

/**
 * Publishes a contest to the feed, with the same body the app's contest
 * composer posts (ContestDraft.body): title and closesAt, task on every
 * format but Most Likely, plus the points per vote HR chose.
 *
 * Sent as multipart because a caption contest's picture is the post.
 */
export function publishCaptionChallenge(input: CaptionChallengeInput) {
  const form = new FormData();
  form.append('type', input.type);
  form.append('removeMedia', 'false');
  form.append(
    'body',
    JSON.stringify({
      title: input.title,
      closesAt: input.closesAt,
      ...(input.type === 'most_likely' ? {} : { task: input.task }),
      pointsPerVote: input.pointsPerVote,
    }),
  );
  if (input.photo) form.append('media', input.photo);
  return apiUpload<{ post: EngagementPostDTO }>('/connect/posts', form);
}

/**
 * Engagement posts already in the feed, newest first.
 *
 * The server does the narrowing. Asking for the whole feed and filtering here
 * meant the page of 50 was spent on ordinary posts, so older challenges
 * dropped off the list entirely once enough of them piled up — and every
 * photo on those posts was signed just to be discarded.
 */
export async function getEngagementPosts(): Promise<EngagementPostDTO[]> {
  const types = 'caption_challenge,photo_story_challenge,most_likely';
  const data = await api<{ posts: EngagementPostDTO[] }>(
    `/connect/feed?types=${encodeURIComponent(types)}`,
  );
  return data.posts ?? [];
}

export function deleteEngagementPost(postId: string) {
  return api<void>(`/connect/posts/${postId}`, { method: 'DELETE' });
}

// ---- Reports › Attendance ----

/** 'unpaid_leave' is an approved day of a leave-without-pay type: not leave (paid), not absent. */
export type ReportStatus = 'present' | 'half_day' | 'missed_punch' | 'on_leave' | 'unpaid_leave' | 'absent';

export type ReportPersonDTO = {
  name: string;
  employeeId: string;
  department: string;
  location: string;
  /** Null when they follow the org policy rather than a template. */
  template: string | null;
  punchFormat: string;
  /** Who they report to, by name; empty at the top of the tree. */
  manager: string;
  /** Their shift, HH:MM; absent from an older server. */
  shiftStart?: string;
  shiftEnd?: string;
  /** Null when nobody on their shift is marked late. */
  lateGraceMinutes?: number | null;
};

/** [userId, date, status, lateByMinutes, punchIn, punchOut, leaveType, source, earlyByMinutes, shiftRunning] */
export type ReportDayDTO = [string, string, ReportStatus, number, string | null, string | null, string | null, string | null, number?, 1?];

export type AttendanceReportDTO = {
  from: string;
  to: string;
  departments: string[];
  templates: string[];
  leaveTypes: string[];
  punchFormats: string[];
  managers: string[];
  people: Record<string, ReportPersonDTO>;
  days: ReportDayDTO[];
  /** Days each person did not owe (left out of `days`); absent from an older server. */
  /** [userId, date, kind, note?]: the note is what a company's register wrote for the day ("Comp-off"). */
  offDays?: ([string, string, 'week_off' | 'holiday'] | [string, string, 'week_off' | 'holiday', string])[];
  /** `userId|date` of the leave days (paid or unpaid) that were half a day off. */
  halfDayLeave?: string[];
};

/** One employee's one day, with who they are folded back in. */
export type ReportRow = ReportPersonDTO & {
  userId: string;
  date: string;
  status: ReportStatus;
  /** An overlay on a day that has a punch-in, not a status of its own. */
  late: boolean;
  lateByMinutes: number;
  /** Minutes before the shift's end they punched out; 0 when not early. */
  earlyByMinutes: number;
  punchIn: string | null;
  punchOut: string | null;
  leaveType: string | null;
  source: string | null;
  /**
   * The shift is still under way and a punch has not come yet: the punch is
   * pending, not missed. Only ever set on today (or last night's overnight).
   */
  shiftRunning: boolean;
};

/** The wire shape is tuples pointing at people; the page wants rows. */
export function expandReport(report: AttendanceReportDTO): ReportRow[] {
  return report.days.map(([userId, date, status, lateBy, punchIn, punchOut, leaveType, source, earlyBy, running]) => ({
    ...(report.people[userId] ?? { name: '—', employeeId: '—', department: '—', location: '—', template: null, punchFormat: '—', manager: '' }),
    userId, date, status, late: lateBy > 0, lateByMinutes: lateBy, earlyByMinutes: earlyBy ?? 0, punchIn, punchOut, leaveType, source,
    shiftRunning: running === 1,
  }));
}

/** Every working day in a range, graded per employee against their own policy. */
export const getAttendanceReport = (input: { from: string; to: string }) =>
  api<{ report: AttendanceReportDTO }>(
    `/admin/reports/attendance?${new URLSearchParams({ from: input.from, to: input.to })}`,
  ).then((r) => r.report);

// —— People › Accesses ————————————————————————————————————————————————
/** One person with dashboard access. `tabs: null` means every tab. */
export type DashboardAccessDTO = {
  userId: string;
  name: string;
  email: string;
  employeeId?: string;
  designation?: string;
  department?: string;
  admin: boolean;
  tabs: string[] | null;
  active: boolean;
  /** Support desk role; absent or null means none. Never implied by admin or full access. */
  supportRole?: 'head' | 'staff' | null;
};
export const listDashboardAccesses = () =>
  api<{ users: DashboardAccessDTO[]; tabs: string[] }>('/admin/accesses');
/**
 * Give or change access (`access` true) or take it away (`access` false, which
 * also takes away any Support role). `supportRole` null removes the role;
 * left out, it is unchanged.
 */
export const setDashboardAccess = (userId: string, input: { access: boolean; admin?: boolean; tabs?: string[] | null; supportRole?: 'head' | 'staff' | null }) =>
  api<{ user: DashboardAccessDTO | null }>(`/admin/accesses/${userId}`, { method: 'PUT', body: input });

// —— Reporting manager ————————————————————————————————————————————————
/** Moves someone to a new manager; their pending requests move with them. */
export const setReportingManager = (employeeUserId: string, managerUserId: string) =>
  api<{ movedRequests: number }>(`/admin/reporting/employees/${employeeUserId}/manager`, { method: 'PUT', body: { managerUserId } });
export const clearReportingManager = (employeeUserId: string) =>
  api<unknown>(`/admin/reporting/employees/${employeeUserId}/manager`, { method: 'DELETE' });

// ------------------------------------------------------------------ Face check

export type FaceIdSettingsDTO = { checkAtPunch: boolean };

export type FaceIdPersonDTO = {
  userId: string;
  name: string;
  employeeId: string | null;
  department: string | null;
  designation: string | null;
  enrolled: boolean;
  enrolledAt: string | null;
  lastCheckAt: string | null;
  lastCheckPassed: boolean | null;
  failedLast30Days: number;
};

export type FaceIdOverviewDTO = {
  settings: FaceIdSettingsDTO;
  liveness: 'aws' | 'server' | 'device';
  matchThreshold: number;
  enrolledCount: number;
  people: FaceIdPersonDTO[];
};

export type FaceCheckDTO = {
  at: string;
  userId: string;
  name: string;
  employeeId: string | null;
  kind: 'enrol' | 'verify';
  passed: boolean;
  reason: string;
  message: string;
  similarity: number | null;
  /** Set when the face matched a colleague's: someone punching in for someone else. */
  matchedName: string | null;
  liveness: 'aws' | 'device' | 'server_spoof' | 'server_flash' | 'none';
  livenessConfidence: number | null;
  /** The photo-or-screen detector's median, 0–1 real: the server's (decides) and the phone's. */
  spoofServer?: number | null;
  spoofPhone?: number | null;
  /** How much the face moved over the burst, px at the 160 px crop. */
  motionMean?: number | null;
  deviceCheckPassed: boolean | null;
  usedForPunch: boolean;
};

export const getFaceIdOverview = () => api<FaceIdOverviewDTO>('/admin/face-id');
export const updateFaceIdSettings = (input: FaceIdSettingsDTO) =>
  api<{ settings: FaceIdSettingsDTO }>('/admin/face-id/settings', { method: 'PATCH', body: input }).then((r) => r.settings);
export const resetFaceId = (userId: string) =>
  api<{ removed: boolean }>(`/admin/face-id/people/${encodeURIComponent(userId)}`, { method: 'DELETE' });
export const getFaceChecks = (from: string, to: string, all = false) =>
  api<{ checks: FaceCheckDTO[] }>(`/admin/face-id/checks?from=${from}&to=${to}${all ? '&all=true' : ''}`).then((r) => r.checks);

/** Filters Suwi read from a people search in plain words (only values this company has). */
export type PeopleSearchFilterDTO = {
  departments: string[]; designations: string[]; locations: string[]; managerIds: string[];
  types: string[]; genders: string[]; ids: string[]; joinedFrom?: string; joinedTo?: string; on?: 'yes' | 'no';
};
export const smartPeopleSearch = (q: string) => api<{ filter: PeopleSearchFilterDTO }>('/suwi/people-search', { method: 'POST', body: { q } }).then((r) => r.filter);

// —— Setup › Setup tracker ——

export type SetupGroupKey = 'managers' | 'details' | 'names' | 'departments' | 'bank' | 'documents' | 'other';
export type SetupMode = 'confirm' | 'suggest' | 'choose' | 'fill' | 'manager' | 'merge' | 'upload' | 'ask';
export type SetupItemDTO = {
  id: string; group: SetupGroupKey; userId?: string; who: string; sub: string; ask: string; now?: string; hint?: string;
  mode: SetupMode; field?: string; valueType?: 'text' | 'date' | 'email' | 'select'; options?: string[]; suggest?: string; docType?: string;
  source: 'auto' | 'sowaka'; status: 'open' | 'done' | 'skipped';
  answer?: { text: string; at: string; by: string };
};
export type SetupAreaDTO = { key: string; name: string; state: 'done' | 'progress' | 'todo' | 'call'; line: string };
export type SetupTrackerDTO = {
  totals: { open: number; done: number; skipped: number };
  groups: { key: SetupGroupKey; name: string; open: number; total: number }[];
  items: SetupItemDTO[];
  people: { userId: string; name: string; employeeId: string }[];
  lists: { department: string[]; designation: string[] };
  status: SetupAreaDTO[];
};
export type SetupAnswerBody = { action: 'yes' | 'no' | 'skip' | 'set' | 'none' | 'new' | 'keep'; value?: string; person?: { name: string; email: string } };

export const getSetupTracker = () => api<{ tracker: SetupTrackerDTO }>('/admin/setup-tracker').then((r) => r.tracker);
/** Applied at once; answers the whole list again. */
export const answerSetupItem = (id: string, body: SetupAnswerBody) =>
  api<{ tracker: SetupTrackerDTO }>(`/admin/setup-tracker/items/${encodeURIComponent(id)}/answer`, { method: 'POST', body }).then((r) => r.tracker);
export const reopenSetupItem = (id: string) =>
  api<{ tracker: SetupTrackerDTO }>(`/admin/setup-tracker/items/${encodeURIComponent(id)}/reopen`, { method: 'POST' }).then((r) => r.tracker);
export const uploadSetupItem = (id: string, file: File) => {
  const form = new FormData();
  form.append('document', file);
  return apiUpload<{ tracker: SetupTrackerDTO }>(`/admin/setup-tracker/items/${encodeURIComponent(id)}/upload`, form).then((r) => r.tracker);
};

// —— Setup › Attendance › Overtime templates ——

/** Who decides the overtime of the people on a template. */
export type OvertimeApproverDTO = { kind: 'manager' } | { kind: 'hr' } | { kind: 'person'; userId: string; name?: string };

export type OvertimeTemplateDTO = {
  code: string;
  name: string;
  description: string;
  /** Whether the people on it may claim overtime at all. */
  eligible: boolean;
  /** How far back a claim may reach, in days. */
  backdateDays: number;
  /** How their overtime is compensated: comp-off only, overtime pay only, or either (the app's choices). */
  compensation: OvertimeCompensationOffer;
  /** Marked in the app (and approved), or counted from punches: time beyond the shift's length, paid. */
  recording: 'request' | 'punches';
  /** Counted from punches only: a week off or holiday worked counts the time past the shift, or the whole day (paid as overtime, or a comp-off day on a comp-off template). */
  offDayWork: 'past_shift' | 'whole_day';
  approver: OvertimeApproverDTO;
  /** Locations it takes by default: anyone there with no template of their own is on it (new joiners included). */
  locations: string[];
  isDefault: boolean;
  /** Everyone it applies to: those given it and those at its locations. */
  people: number;
  updatedAt: string;
};
/** Comp-off only, overtime pay only, or either. */
export type OvertimeCompensationOffer = 'both' | 'pay' | 'comp_off';
export type OvertimeTemplateInput = Pick<OvertimeTemplateDTO, 'name' | 'description' | 'eligible' | 'backdateDays' | 'compensation' | 'recording' | 'locations'> & Partial<Pick<OvertimeTemplateDTO, 'offDayWork'>> & {
  approver: { kind: 'manager' } | { kind: 'hr' } | { kind: 'person'; userId: string };
};
/** Someone the page can put on a template, with the template they are on now. */
export type OvertimeTemplatePersonDTO = {
  userId: string; name: string; employeeId: string; department: string; designation: string; location: string; templateCode: string;
};

export const listOvertimeTemplates = () =>
  api<{ templates: OvertimeTemplateDTO[] }>('/admin/overtime-templates').then((r) => r.templates);
export const listOvertimeTemplatePeople = () =>
  api<{ people: OvertimeTemplatePersonDTO[] }>('/admin/overtime-templates/people').then((r) => r.people);
export const createOvertimeTemplate = (input: OvertimeTemplateInput) =>
  api<{ template: OvertimeTemplateDTO }>('/admin/overtime-templates', { method: 'POST', body: input }).then((r) => r.template);
export const updateOvertimeTemplate = (code: string, input: OvertimeTemplateInput) =>
  api<{ template: OvertimeTemplateDTO }>(`/admin/overtime-templates/${encodeURIComponent(code)}`, { method: 'PUT', body: input }).then((r) => r.template);
export const deleteOvertimeTemplate = (code: string) =>
  api<{ deleted: boolean }>(`/admin/overtime-templates/${encodeURIComponent(code)}`, { method: 'DELETE' });
export const makeDefaultOvertimeTemplate = (code: string) =>
  api<{ templates: OvertimeTemplateDTO[] }>(`/admin/overtime-templates/${encodeURIComponent(code)}/default`, { method: 'POST' }).then((r) => r.templates);
/** Puts these people on the template, whatever their location's template is. */
export const assignOvertimeTemplate = (code: string, userIds: string[]) =>
  api<{ moved: number; templates: OvertimeTemplateDTO[] }>(`/admin/overtime-templates/${encodeURIComponent(code)}/people`, { method: 'PUT', body: { userIds } });

// ─── Documents and details on an employee's profile (features.employeeDetails) ───

export type DetailsStatus = 'todo' | 'in_review' | 'approved' | 'sent_back';
export type DetailsSectionKey = 'personal' | 'contact' | 'emergency' | 'education' | 'ids' | 'bank';
type Address = { line: string; city: string; state: string; pin: string };
export interface EmployeeDetailsDTO {
  enabled: boolean;
  pending?: number;
  sections?: Array<{ key: DetailsSectionKey; title: string; status: DetailsStatus; editable: boolean; summary?: string; hrNote?: string; sentAt?: string; reviewedAt?: string; reviewedByName?: string }>;
  documents?: Array<{ key: string; label: string; required: boolean; status: DetailsStatus; files: Array<{ id: string; name: string; contentType: string; size: number }>; hrNote?: string; uploadedAt?: string; reviewedAt?: string; reviewedByName?: string }>;
  values?: {
    personal?: { fullName: string; preferredName?: string; dob: string; gender: string; maritalStatus?: string; nationality?: string; bloodGroup?: string };
    contact?: { mobile: string; current: Address; permanentSame: boolean; permanent?: Address };
    education?: { qualification: string; institution: string; year: string };
    experience?: { firstJob: boolean; jobs: Array<{ company: string; role: string; from: string; to?: string }> };
    ids?: { aadhaarLast4?: string; panLast4?: string };
    emergencyContact?: { name: string; relation: string; phone: string };
    bank?: { holderName: string; bankName: string; ifsc: string; accountLast4: string; firstJob: boolean; uanLast4?: string; nominees: Array<{ name: string; relation: string; share: number }> };
  };
}
export const getEmployeeProfileDetails = (userId: string) =>
  api<{ details: EmployeeDetailsDTO }>(`/admin/employees/${encodeURIComponent(userId)}/details`).then((r) => r.details);
export const reviewEmployeeDetailsSection = (userId: string, key: DetailsSectionKey, decision: 'approve' | 'send_back', note?: string) =>
  api<{ details: EmployeeDetailsDTO }>(`/admin/employees/${encodeURIComponent(userId)}/details/sections/${key}/review`, { method: 'POST', body: { decision, ...(note ? { note } : {}) } }).then((r) => r.details);
export const reviewEmployeeDetailsDocument = (userId: string, key: string, decision: 'approve' | 'send_back', note?: string) =>
  api<{ details: EmployeeDetailsDTO }>(`/admin/employees/${encodeURIComponent(userId)}/details/documents/${encodeURIComponent(key)}/review`, { method: 'POST', body: { decision, ...(note ? { note } : {}) } }).then((r) => r.details);
