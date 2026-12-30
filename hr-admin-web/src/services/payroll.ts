// Typed calls against the payroll admin endpoints (/admin/payroll/*).
// All money crosses the wire as INTEGER PAISE.
import { api } from './http';
import { standardNotAdded } from '../../../backend/src/shared/payroll/standard-components';
import type { DeclarationItemKey } from '../../../backend/src/shared/payroll/declaration';

// ————————————————————————————————————————————————————————————————
// Money helpers
// ————————————————————————————————————————————————————————————————

/** Format integer paise as an INR string, e.g. 150000 -> "₹1,500". */
export function inr(paise: number): string {
  return '₹' + Math.round(paise / 100).toLocaleString('en-IN');
}

/** Convert a rupee input (number or string) to integer paise. */
export function rupeesToPaise(rupees: number | string): number {
  const n = typeof rupees === 'string' ? parseFloat(rupees) : rupees;
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

// ————————————————————————————————————————————————————————————————
// Pay Head Master
// ————————————————————————————————————————————————————————————————

export type PayHeadCategory = 'earning' | 'deduction' | 'benefit' | 'reimbursement';
export type CalculationMode = 'flat_amount' | 'percentage' | 'flat_per_month';
export type PercentageBase = 'ctc' | 'basic' | 'component';

export type CalculationBasis = {
  mode: CalculationMode;
  amountPaise?: number;
  percent?: number;
  base?: PercentageBase;
  baseComponentCode?: string;
};

// `if_pf_wage_below_15000` is the old name for the ceiling condition (now ₹25,000).
export type StatutoryConsideration = { consider: boolean; condition?: 'always' | 'if_pf_wage_below_ceiling' | 'if_pf_wage_below_15000' };

export type PayHeadDTO = {
  id: string;
  name: string;
  code: string;
  category: PayHeadCategory;
  componentType: string;
  calculation: CalculationBasis;
  considerForEpf?: StatutoryConsideration;
  considerForEsi?: StatutoryConsideration;
  considerForPt?: boolean;
  considerForLwf?: boolean;
  fbp?: boolean;
  recurrence?: 'recurring' | 'one_time';
  prorate?: boolean;
  arrears?: boolean;
  maxClaimablePaise?: number;
  unclaimedHandling?: 'carry_forward' | 'encash_monthly';
  payslipName?: string;
  taxable?: boolean;
  partOfStructure?: boolean;
  showInPayslip?: boolean;
  active: boolean;
  /** A built-in standard component this org hasn't added yet (not saved; id is empty). */
  standard?: boolean;
};

export type PayHeadInput = {
  name: string;
  code: string;
  category: PayHeadCategory;
  componentType: string;
  calculation: CalculationBasis;
  considerForEpf?: StatutoryConsideration | boolean;
  considerForEsi?: StatutoryConsideration | boolean;
  fbp?: boolean;
  prorate?: boolean;
  recurrence?: 'recurring' | 'one_time';
  /** A one-time earning the run pays salary arrears with. */
  arrears?: boolean;
  maxClaimablePaise?: number;
  unclaimedHandling?: 'carry_forward' | 'encash_monthly';
  payslipName?: string;
  taxable?: boolean;
  partOfStructure?: boolean;
  showInPayslip?: boolean;
  active?: boolean;
};

export const listPayHeads = () =>
  api<{ payHeads: PayHeadDTO[] }>('/admin/payroll/pay-heads').then((r) => r.payHeads);

/**
 * The built-in standard components (shared with the server), as catalog rows
 * for the ones this org hasn't added yet. Saved as its pay head on first use.
 */
export function standardPayHeads(own: PayHeadDTO[]): PayHeadDTO[] {
  return standardNotAdded(own).map((s) => {
    const row = { ...s, id: '', active: true, standard: true } as PayHeadDTO & { uniqueType?: boolean };
    delete row.uniqueType;
    return row;
  });
}

export const createPayHead = (input: PayHeadInput) =>
  api<{ payHead: PayHeadDTO }>('/admin/payroll/pay-heads', { method: 'POST', body: input }).then(
    (r) => r.payHead,
  );

export const updatePayHead = (id: string, input: PayHeadInput) =>
  api<{ payHead: PayHeadDTO }>(`/admin/payroll/pay-heads/${id}`, { method: 'PATCH', body: input }).then(
    (r) => r.payHead,
  );

export const deletePayHead = (id: string) =>
  api(`/admin/payroll/pay-heads/${id}`, { method: 'DELETE' });

// ————————————————————————————————————————————————————————————————
// Organisation setup — Pay Schedule (ORG-3) + Statutory Registration (ORG-2)
// ————————————————————————————————————————————————————————————————

export type PaySchedule = {
  frequency: 'monthly';
  payDay: 'last_day' | number;
  firstPayPeriod?: string;
  workingDaysPerMonth?: number;
  lockedAfterFirstRun?: boolean;
};
export type StatutoryRegistration = {
  pan?: string;
  tan?: string;
  tdsCircle?: string;
  aoCode?: string;
  taxPaymentFrequency?: 'monthly' | 'quarterly';
  deductor?: { type?: string; name?: string; designation?: string };
};
export type OrgSetupDTO = {
  paySchedule: PaySchedule;
  statutoryRegistration: StatutoryRegistration;
  payScheduleLocked: boolean;
  hasRuns: boolean;
};
export type OrgSetupInput = { paySchedule?: PaySchedule; statutoryRegistration?: StatutoryRegistration };

export const getOrgSetup = () =>
  api<{ setup: OrgSetupDTO }>('/admin/payroll/org-setup').then((r) => r.setup);

export const updateOrgSetup = (input: OrgSetupInput) =>
  api<{ setup: OrgSetupDTO }>('/admin/payroll/org-setup', { method: 'PUT', body: input }).then((r) => r.setup);

// ————————————————————————————————————————————————————————————————
// Statutory rules (per state: PT / LWF / Bonus). EPF & ESI are national.
// ————————————————————————————————————————————————————————————————

export type PtSlab = {
  upToPaise: number | null;
  amountPaise: number;
  monthOverride?: { month: number; amountPaise: number };
};
export type PtRule = { slabs: PtSlab[] };

export type LwfEmployeeBasis =
  | { mode: 'flat'; amountPaise: number }
  | { mode: 'percentage'; percent: number; capPaise?: number };
export type LwfEmployerBasis =
  | { mode: 'flat'; amountPaise: number }
  | { mode: 'percentage'; percent: number; capPaise?: number }
  | { mode: 'multiple_of_employee'; factor: number };
export type LwfRule = {
  cycle: 'monthly' | 'half_yearly';
  deductionMonths: number[];
  employee: LwfEmployeeBasis;
  employer: LwfEmployerBasis;
};

export type BonusRule = { ratePercent: number; minWageByCategoryPaise: Record<string, number> };

export type StatutoryRuleDTO = {
  state: string;
  pt?: PtRule;
  lwf?: LwfRule;
  bonus?: BonusRule;
  createdAt?: string;
  updatedAt?: string;
};

export type StatutoryRuleInput = { pt?: PtRule; lwf?: LwfRule; bonus?: BonusRule };

export const listStatutoryRules = () =>
  api<{ rules: StatutoryRuleDTO[] }>('/admin/payroll/statutory-rules').then((r) => r.rules);

export const getStatutoryRule = (state: string) =>
  api<{ rule: StatutoryRuleDTO }>(`/admin/payroll/statutory-rules/${encodeURIComponent(state)}`).then(
    (r) => r.rule,
  );

export const upsertStatutoryRule = (state: string, input: StatutoryRuleInput) =>
  api<{ rule: StatutoryRuleDTO }>(`/admin/payroll/statutory-rules/${encodeURIComponent(state)}`, {
    method: 'PUT',
    body: input,
  }).then((r) => r.rule);

export const deleteStatutoryRule = (state: string) =>
  api(`/admin/payroll/statutory-rules/${encodeURIComponent(state)}`, { method: 'DELETE' });

// ————————————————————————————————————————————————————————————————
// Statutory settings — org-wide, what Payroll › Statutory Components edits.
// ————————————————————————————————————————————————————————————————

export type PfRateMode = 'restricted' | 'actual';
export type EpfSettings = {
  enabled: boolean;
  epfNumber?: string;
  employeeRate: PfRateMode;
  employerRate: PfRateMode;
  includeEmployer: boolean;
  includeEDLI: boolean;
  includeAdmin: boolean;
  overrideAtEmployee: boolean;
  proRateRestricted: boolean;
  considerLOP: boolean;
};
export type EsiSettings = { enabled: boolean; esiNumber?: string; includeEmployer: boolean };
export type MinWageRow = { category: string; minWagePaise: number; effectiveFrom: string };
export type BonusSettings = { enabled: boolean; frequency: 'monthly' | 'yearly'; ratePercent: number; minWages: Record<string, MinWageRow[]> };
export type TdsSettings = { enabled: boolean; defaultRegime: 'new' | 'old' };
export type StatutorySettingsDTO = { epf: EpfSettings; esi: EsiSettings; bonus: BonusSettings; lwfDisabledStates: string[]; tds?: TdsSettings };
export type StatutoryOverview = {
  settings: StatutorySettingsDTO;
  ceilingPaise: number;
  /** Work locations on the roster, with the Professional Tax rule of their state. */
  pt: { location: string; state: string; pt: PtRule | null }[];
  /** Work states on the roster, with their Labour Welfare Fund rule and whether it is switched on. */
  lwf: { state: string; rule: LwfRule | null; enabled: boolean }[];
  states: string[];
};
export type StatutorySettingsInput = {
  epf?: Partial<EpfSettings>;
  esi?: Partial<EsiSettings>;
  bonus?: Partial<BonusSettings>;
  lwf?: { state: string; enabled: boolean };
  tds?: Partial<TdsSettings>;
};

export const getStatutorySettings = () =>
  api<StatutoryOverview>('/admin/payroll/statutory-settings');

export const updateStatutorySettings = (input: StatutorySettingsInput) =>
  api<StatutoryOverview>('/admin/payroll/statutory-settings', { method: 'PUT', body: input });

// ————————————————————————————————————————————————————————————————
// Salary Structure
// ————————————————————————————————————————————————————————————————

export type ComponentLine = {
  code: string;
  name: string;
  /** How the line reads on the payslip. */
  payslipName?: string;
  /** Listed on the payslip; hidden lines still count in every total. */
  showInPayslip?: boolean;
  category: PayHeadCategory;
  componentType: string;
  calcLabel: string;
  monthlyPaise: number;
  annualPaise: number;
  prorate: boolean;
  considerForEpf: boolean;
};

export type EpfBreakdown = {
  contributionWagePaise: number;
  employeePaise: number;
  employerTotalPaise: number;
  employerEpsPaise: number;
  employerEpfPaise: number;
  edliPaise?: number;
  adminPaise?: number;
};

export type ComputedStructure = {
  monthlyCtcPaise: number;
  annualCtcPaise: number;
  earnings: ComponentLine[];
  /** Paid every month at their amount, inside CTC, outside gross pay. */
  reimbursements?: ComponentLine[];
  /** Employer-paid benefits (gratuity…), inside CTC. */
  benefits?: ComponentLine[];
  deductions: ComponentLine[];
  pfWagePaise: number;
  /** Employer contributions the org's statutory settings place inside CTC. */
  includedInCtcPaise?: number;
  statutory: {
    epf: EpfBreakdown;
    esi: { applicable: boolean; employeePaise: number; employerPaise: number };
    pt: { amountPaise: number };
    lwf: { applicable: boolean; employeePaise: number; employerPaise: number };
  };
  grossMonthlyPaise: number;
  employeeDeductionsMonthlyPaise: number;
  netMonthlyPaise: number;
  benefitsMonthlyPaise: number;
  employerCostMonthlyPaise: number;
  overBudget: boolean;
};

export type EmployeeStatutory = {
  epf?: boolean;
  esi?: boolean;
  lwf?: boolean;
  /** false: no Professional Tax for this person. */
  pt?: boolean;
  pfActualWage?: boolean;
  /** false: the employer's 12% all goes to PF, nothing to the pension scheme. */
  contributeEps?: boolean;
  pfAccountNumber?: string;
  uan?: string;
  esiNumber?: string;
  /** This person's restricted PF wage in paise, when it differs from the ceiling. */
  pfRestrictedWagePaise?: number;
};

/** A person's own changes on top of the assigned template. */
export type StructureOverrides = {
  add?: { payHeadCode: string; calculation: CalculationBasis }[];
  remove?: string[];
  edit?: Record<string, CalculationBasis>;
};
export type SalaryRevision = { previousCtcPaise: number; annualCtcPaise: number; effectiveFrom: string; at: string; kind?: 'correction' };
/** One line of a person's resolved structure, with where it came from. */
export type StructureComponent = { payHeadCode: string; calculation: CalculationBasis; source: 'template' | 'edited' | 'added' };

export type SalaryStructureDTO = {
  userId: string;
  salaryTemplateCode?: string;
  templateName?: string;
  /** The person's Paid Days Template; absent = the company's Default. */
  paidDaysTemplateCode?: string;
  annualCtcPaise: number;
  componentValues: Record<string, number>;
  overrides: StructureOverrides;
  revisions: SalaryRevision[];
  /** What payroll pays today (a revision dated later is not in force yet). */
  ctcInForcePaise?: number;
  /** Revisions saved with a later effective date: paid from that day. */
  upcomingRevisions?: { effectiveFrom: string; annualCtcPaise: number }[];
  statutory: EmployeeStatutory;
  bonusCategory?: string;
  /** Paid by the day: this × the days present (week offs and holidays only when worked). */
  dailyRatePaise?: number;
  status: 'draft' | 'active';
  updatedAt: string;
};

export type SalaryStructureInput = {
  salaryTemplateCode?: string;
  annualCtcPaise?: number;
  componentValues?: Record<string, number>;
  overrides?: StructureOverrides;
  /** "YYYY-MM-DD": when a CTC change applies from. */
  effectiveFrom?: string;
  statutory?: EmployeeStatutory;
  bonusCategory?: string;
  /** 0 or null: a monthly salary again. */
  dailyRatePaise?: number | null;
  status?: 'draft' | 'active';
};

export type StructureListRow = {
  userId: string;
  employeeName?: string;
  salaryTemplateCode?: string;
  /** Absent = the company's Default paid days template. */
  paidDaysTemplateCode?: string;
  annualCtcPaise: number;
  status: 'draft' | 'active';
  updatedAt: string;
};

// —— Attendance deductions, as a salary template defines them ——
/** 'unpaid_leave' is only ever a payslip line: the calendar docks it on every template, so no rule counts it. */
export type DeductionTrigger = 'late' | 'early' | 'late_or_early' | 'absent' | 'half_day' | 'leave' | 'missed_punch' | 'unpaid_leave';
export const DEDUCTION_TRIGGER_LABELS: Record<DeductionTrigger, string> = {
  late: 'Late arrivals',
  early: 'Early leaves',
  late_or_early: 'Late arrivals or early leaves',
  absent: 'Absent days',
  half_day: 'Half days',
  leave: 'Leave days',
  missed_punch: 'Missed punches',
  unpaid_leave: 'Leave without pay',
};
/**
 * Late by a set time (company feature `lateByDeduction`): each day someone arrives late by `minutes` or
 * more costs `days` paid days, a decimal. On the payslip it is a line of its own, trigger 'late_by'.
 */
export type LateByRule = { minutes: number; days: number };
const hoursAndMinutes = (minutes: number) =>
  minutes >= 60 ? `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}` : `${minutes} min`;
/** "Late by 30 min or more", "Late by 1 h 30 min or more". */
export const lateByLabel = (rule: Pick<LateByRule, 'minutes'>) => `Late by ${hoursAndMinutes(rule.minutes)} or more`;
/** A rule bounded by the next one up: "Late by 1 h to 2 h", "Left early by 30 min or more". Each day takes the highest rule it reaches. */
export const timeRuleLabel = (kind: 'late' | 'early', minutes: number, upToMinutes?: number) =>
  `${kind === 'late' ? 'Late by' : 'Left early by'} ${hoursAndMinutes(minutes)}${upToMinutes ? ` to ${hoursAndMinutes(upToMinutes)}` : ' or more'}`;
/** Every `every` occurrences in a month cost `deductDays` paid days, after the first `freePerMonth` (none when absent). */
export type SalaryDeductionRule = { trigger: DeductionTrigger; every: number; deductDays: number; freePerMonth?: number; active: boolean };

// —— Salary Templates (Pay Groups) ——
export type SalaryTemplateComponent = {
  payHeadCode: string;
  calculation: CalculationBasis;
  /** This template's payslip label for the component; falls back to the component's. */
  payslipName?: string;
  /** Whether this template lists the component on the payslip; falls back to the component's. */
  showInPayslip?: boolean;
};
/**
 * Which components make up the PF and ESI wage for a template, and how PF is
 * applied. Every field absent = the defaults: each component's own "Consider
 * for EPF", the org's PF setting, and ESI on gross pay.
 */
export type TemplateStatutoryWages = {
  pfComponents?: string[];
  pfWageMode?: 'org' | 'actual' | 'ceiling';
  esiComponents?: string[];
};
export type SalaryTemplateDTO = {
  id: string;
  name: string;
  code: string;
  /** People on it, in the list only. */
  employeeCount?: number;
  /** In the list only: no salary of anyone, past or present, is on it, so it can be deleted. */
  deletable?: boolean;
  description?: string;
  components: SalaryTemplateComponent[];
  /** The monthly pool people on this template split among its flexible heads on the app; null: not set (required once it has flexible heads). */
  flexiblePoolPaise?: number | null;
  balancingComponentCode?: string;
  epfApplyCeiling: boolean;
  /** Whether the run reads attendance for the people on this template. */
  paidDaysEnabled?: boolean;
  statutoryWages?: TemplateStatutoryWages | null;
  deductionRules: SalaryDeductionRule[];
  monthlyPaidLeaveDays: number;
  active: boolean;
  updatedAt: string;
};
/** How approved overtime becomes pay (by the full or half day claimed, or by the hour), set on the paid days template; null = no rule yet, so it pays nothing unless HR types an amount on the run. */
export type OvertimePayRule = {
  mode: 'hourly_multiple' | 'flat_per_hour' | 'per_day';
  base?: 'basic' | 'gross';
  multiplier?: number;
  hoursPerDay?: number;
  flatPerHourPaise?: number;
  /** 'month': the hourly rate's days are the month's days even where the pay is on working days. */
  days?: 'month';
};
export type SalaryTemplateInput = {
  name: string;
  code: string;
  description?: string;
  components: SalaryTemplateComponent[];
  /** Whole rupees in paise; null removes it, absent keeps it. */
  flexiblePoolPaise?: number | null;
  balancingComponentCode?: string | null;
  epfApplyCeiling?: boolean;
  paidDaysEnabled?: boolean;
  /** null clears it back to the defaults. */
  statutoryWages?: TemplateStatutoryWages | null;
  deductionRules?: SalaryDeductionRule[];
  monthlyPaidLeaveDays?: number;
  active?: boolean;
};

export const listSalaryTemplates = () =>
  api<{ templates: SalaryTemplateDTO[] }>('/admin/payroll/salary-templates').then((r) => r.templates);

export const getSalaryTemplate = (code: string) =>
  api<{ template: SalaryTemplateDTO }>(`/admin/payroll/salary-templates/${code}`).then((r) => r.template);

export const createSalaryTemplate = (input: SalaryTemplateInput) =>
  api<{ template: SalaryTemplateDTO }>('/admin/payroll/salary-templates', { method: 'POST', body: input }).then((r) => r.template);

export const updateSalaryTemplate = (code: string, input: SalaryTemplateInput) =>
  api<{ template: SalaryTemplateDTO }>(`/admin/payroll/salary-templates/${code}`, { method: 'PUT', body: input }).then((r) => r.template);

export const deleteSalaryTemplate = (code: string) =>
  api(`/admin/payroll/salary-templates/${code}`, { method: 'DELETE' });

export const previewSalaryTemplate = (input: SalaryTemplateInput & { sampleAnnualCtcPaise: number }) =>
  api<{ computed: ComputedStructure }>('/admin/payroll/salary-templates/preview', { method: 'POST', body: input }).then((r) => r.computed);

export const listSalaryStructures = () =>
  api<{ structures: StructureListRow[] }>('/admin/payroll/salary-structures').then((r) => r.structures);

/** `computed` is null while the structure has no salary template yet (it was saved piece by piece). */
export type StructureResponse = { structure: SalaryStructureDTO; computed: ComputedStructure | null; components: StructureComponent[] };

/** How attendance becomes paid days, per person; one Default per company. */
export type PaidDaysTemplateDTO = {
  code: string;
  name: string;
  description: string;
  /** Every day of the month is paid: the attendance calendar is not read. */
  allDaysPaid: boolean;
  deductionRules: SalaryDeductionRule[];
  monthlyPaidLeaveDays: number;
  /** How approved overtime is paid for the people on it. */
  overtimePay: OvertimePayRule | null;
  /** The month is each person's working days (their shift's week offs and their holidays left out), not all its days. */
  payOnWorkingDays: boolean;
  /** A day's pay is the monthly salary ÷ these days every month; the month pays the working days at it. null = none. */
  fixedMonthDays: number | null;
  /** Sandwich leave: a week off or holiday with an absence on the working day before and after counts as a day of the month, absent. */
  sandwichLeave?: boolean;
  /** Each day late by a rule's minutes or more costs its paid days; a day takes the highest rule it reaches. Lowest first. */
  lateByRules: LateByRule[];
  /** The same for leaving early. */
  earlyByRules: LateByRule[];
  isDefault: boolean;
  /** People it applies to (for the Default: everyone with a salary not given another). */
  people: number;
  updatedAt: string;
};
export type PaidDaysTemplateInput = Pick<PaidDaysTemplateDTO, 'name' | 'description' | 'allDaysPaid' | 'deductionRules' | 'monthlyPaidLeaveDays'> & { overtimePay?: OvertimePayRule | null; payOnWorkingDays?: boolean; fixedMonthDays?: number | null; sandwichLeave?: boolean; /** Sent only by a company with the feature; left out, the saved rules stay. */ lateByRules?: LateByRule[]; earlyByRules?: LateByRule[] };

export const listPaidDaysTemplates = () =>
  api<{ templates: PaidDaysTemplateDTO[] }>('/admin/payroll/paid-days-templates').then((r) => r.templates);
export const createPaidDaysTemplate = (input: PaidDaysTemplateInput) =>
  api<{ template: PaidDaysTemplateDTO }>('/admin/payroll/paid-days-templates', { method: 'POST', body: input }).then((r) => r.template);
export const updatePaidDaysTemplate = (code: string, input: PaidDaysTemplateInput) =>
  api<{ template: PaidDaysTemplateDTO }>(`/admin/payroll/paid-days-templates/${encodeURIComponent(code)}`, { method: 'PUT', body: input }).then((r) => r.template);
export const deletePaidDaysTemplate = (code: string) =>
  api<{ deleted: boolean }>(`/admin/payroll/paid-days-templates/${encodeURIComponent(code)}`, { method: 'DELETE' });
export const makeDefaultPaidDaysTemplate = (code: string) =>
  api<{ templates: PaidDaysTemplateDTO[] }>(`/admin/payroll/paid-days-templates/${encodeURIComponent(code)}/default`, { method: 'POST' }).then((r) => r.templates);
/** null puts the person back on the Default. */
export const assignPaidDaysTemplate = (userId: string, code: string | null) =>
  api<{ paidDaysTemplateCode: string | null }>(`/admin/payroll/salary-structures/${userId}/paid-days-template`, { method: 'PUT', body: { code } });

export const getSalaryStructure = (userId: string) =>
  api<StructureResponse>(`/admin/payroll/salary-structures/${userId}`);

export const previewSalaryStructure = (userId: string, input: SalaryStructureInput) =>
  api<{ computed: ComputedStructure; components: StructureComponent[] }>(`/admin/payroll/salary-structures/${userId}/preview`, {
    method: 'POST',
    body: input,
  });

export const saveSalaryStructure = (userId: string, input: SalaryStructureInput) =>
  api<StructureResponse>(`/admin/payroll/salary-structures/${userId}`, { method: 'PUT', body: input });

// ————————————————————————————————————————————————————————————————
// Payroll Runs
// ————————————————————————————————————————————————————————————————

export type RunStatus = 'draft' | 'pending_approval' | 'approved' | 'rejected' | 'paid';

export type RunTotals = {
  grossPaise: number;
  employeeDeductionsPaise: number;
  netPaise: number;
  reimbursementsPaise: number;
  employerCostPaise: number;
  /** Net pay held for people on notice (paid with their final settlement), and how many. */
  heldPaise?: number;
  heldCount?: number;
};

export type PayrollRunDTO = {
  id: string;
  period: string;
  /** The days the run pays for, when the company's pay cycle is not the calendar month, and the base days salaries are spread over. */
  periodFrom?: string;
  periodTo?: string;
  baseDays?: number;
  runType: string;
  status: RunStatus;
  employeeCount: number;
  totals: RunTotals;
  note?: string;
  createdByUserId: string;
  /** The run's creator may approve it: nobody else in the company can. */
  creatorMayApprove?: boolean;
  createdAt: string;
  updatedAt: string;
};

export type PayslipDTO = {
  id?: string;
  /** On notice: held, paid with the final settlement rather than with this run. */
  held?: { reason: 'notice'; since: string };
  /** This financial year up to and including this month, per earning code / deduction key. */
  ytd?: { earnings: Record<string, number>; deductions: Record<string, number>; reimbursementsPaise: number };
  /** Bank account the salary goes to (in full for payroll people). */
  bankAccountNo?: string;
  userId: string;
  employeeName: string;
  department?: string;
  employeeId?: string;
  designation?: string;
  joiningDate?: string;
  period: string;
  monthlyCtcPaise: number;
  /** `name` is the payslip label; `hidden` lines are not listed but count in every total. */
  earnings: { code: string; name: string; calcLabel: string; fullPaise: number; paidPaise: number; hidden?: boolean }[];
  deductions: { key: string; name: string; amountPaise: number; hidden?: boolean }[];
  pfWagePaise: number;
  grossPaise: number;
  employeeDeductionsPaise: number;
  netPaise: number;
  reimbursementsPaise: number;
  netPayablePaise: number;
  employerCostPaise: number;
  epf: EpfBreakdown;
  annualCtcPaise?: number;
  /** What the employer pays on top of gross, line by line. */
  employer?: { epfPaise: number; epsPaise: number; edliPaise: number; adminPaise: number; esiPaise: number; lwfPaise: number; benefitsPaise: number; totalPaise: number };
  esiApplicable?: boolean;
  /** The structure's reimbursements paid this month. */
  reimbursementLines?: { code: string; name: string; amountPaise: number; hidden?: boolean }[];
  inputs: {
    workingDays: number;
    lopDays: number;
    /** What attendance and the template's rules made the loss of pay. */
    attendanceLopDays?: number;
    lopEnteredByHr?: boolean;
    /** HR's own loss-of-pay days (a deduction line 'hr_lop'; paid days unchanged). */
    hrLopDays?: number;
    /** Of lopDays, the days before joining / after leaving: not loss of pay (newer runs; payslipDays reads older ones from attendanceDeductions). */
    notEmployedDays?: number;
    /** Left during the period (newer runs): the last working day. */
    leftOn?: string;
    incomeTaxPaise?: number;
    incomeTaxEnteredByHr?: boolean;
    overtimeEnteredByHr?: boolean;
    componentAmounts?: Record<string, number>;
    /** How the TDS engine reached the income tax, when HR didn't type it. */
    tds?: TdsResultDTO & { proofs?: string };
    attendanceDeductions?: { label: string; count: number; days: number; trigger?: DeductionTrigger | 'late_by' | 'early_by'; every?: number; deductDays?: number; freePerMonth?: number; /** Late-by / early-by lines: the minutes that count, up to the next rule's. */ minutes?: number; upToMinutes?: number }[];
    paidLeaveDaysApplied?: number;
    payableDays: number;
    /** The period paid on more than one salary (a CTC revision took effect inside it). */
    salarySegments?: SalarySegmentDTO[];
    /** Arrears for earlier, submitted periods from a back-dated revision. */
    arrears?: PayslipArrearsDTO;
    approvedLeaveDays: number;
    approvedOtHours: number;
    /** The approved, paid overtime as claimed: a full day 1, a half day ½. */
    approvedOtDays?: number;
    /** The template's rule paid it by the day, not the hour. */
    overtimeByDay?: true;
    overtimePaise: number;
    reimbursementsPaise: number;
    reimbursementClaimIds: string[];
  };
};

export type SalarySegmentDTO = { from: string; to: string; days: number; lopDays: number; paidDays: number; annualCtcPaise: number; salaryTemplateCode?: string };
export type PayslipArrearsDTO = {
  payHeadCode?: string;
  status: 'paid' | 'entered_by_hr' | 'not_set_up' | 'negative';
  workedOutPaise: number;
  paidPaise: number;
  items: {
    revisionKey: string; effectiveFrom: string; period: string; from: string; to: string;
    days: number; lopDays: number; paidDays: number; baseDays: number;
    previousCtcPaise: number; annualCtcPaise: number; amountPaise: number; notInSowaka?: true;
    lines: { code: string; name: string; oldMonthlyPaise: number; newMonthlyPaise: number; amountPaise: number }[];
  }[];
};

export const listRuns = () =>
  api<{ runs: PayrollRunDTO[] }>('/admin/payroll/runs').then((r) => r.runs);

export const getRun = (runId: string) =>
  api<{ run: PayrollRunDTO; payslips: PayslipDTO[]; company: { name: string; address: string } }>(`/admin/payroll/runs/${runId}`);

/** A payslip's TDS work sheet, as Zoho lays it out (amounts in paise). */
export type TdsSheetDTO = {
  company: { name: string; address: string; org?: string };
  period: string;
  monthName: string;
  year: number;
  fy: string;
  regime: 'new' | 'old';
  configStatus: string;
  employee: { name: string; employeeId?: string; designation?: string; pan?: string };
  earnings: { name: string; actualPaise: number; projectionPaise: number; totalPaise: number }[];
  grossPaise: number;
  exemptions: { name: string; paise: number }[];
  exemptPaise: number;
  afterExemptionPaise: number;
  previousEmployment: { incomePaise: number; professionalTaxPaise: number };
  grossTotalPaise: number;
  section19: { entertainmentPaise: number; taxOnEmploymentPaise: number; standardDeductionPaise: number; totalPaise: number };
  chargeablePaise: number;
  otherIncomePaise: number;
  grossTotalIncomePaise: number;
  chapterVIII: { name: string; qualifyingPaise: number; deductiblePaise: number }[];
  chapterVIIIPaise: number;
  totalIncomePaise: number;
  tax: {
    slabRows: { fromPaise: number; toPaise: number | null; ratePercent: number; onPaise: number; taxPaise: number }[];
    slabTaxPaise: number;
    rebatePaise: number;
    marginalReliefPaise: number;
    taxAfterRebatePaise: number;
    surchargePaise: number;
    cessPaise: number;
    cessPercent: number;
    cessOnPaise: number;
    relief157Paise: number;
    annualTaxPaise: number;
  };
  rebateRule: { incomeLimitPaise: number; maxRebatePaise: number };
  tds: { tillLastMonthPaise: number; thisMonthPaise: number; previousEmployerPaise: number; totalPaise: number; payablePaise: number; monthsAfter: number; perMonthNextPaise: number };
  /** Months this FY paid before Sowaka, filled in from the salary. */
  estimatedPeriods: string[];
};

export const getTdsSheet = (payslipId: string) =>
  api<{ sheet: TdsSheetDTO }>(`/admin/payroll/payslips/${payslipId}/tds-sheet`).then((r) => r.sheet);

// —— Payroll reports and dashboard (finished runs; includeDrafts previews the rest) ——
export type ReportLine = { name: string; paise: number };
export type PayrollSummaryReport = {
  from: string; to: string; employees: number;
  runs: { period: string; status: RunStatus }[];
  sections: { title: string; rows: ReportLine[]; totalLabel: string; totalPaise: number }[];
  netPayPaise: number; costToCompanyPaise: number; balancesPaise: number;
};
export type SalaryRegisterRow = {
  employeeId: string; name: string; department: string; designation: string; workLocation: string; joiningDate: string;
  paymentMode: string; bankName: string; accountNumber: string; ifsc: string; annualCtcPaise: number;
  /** For the PF and TDS exports (older servers leave these out). */
  uan?: string; pan?: string; pfWagePaise?: number; taxablePaise?: number;
  /** Left the company (last working day passed or offboarded); the PF/TDS/Both exports leave them out. */
  exited?: boolean;
  baseDays: number; lopDays: number; paidDays: number;
  /** How the loss of pay came about (older servers leave these out). */
  lopSource?: string; attendanceLopDays?: number; lopBreakdown?: string; paidLeaveCoveredDays?: number; fullGrossPaise?: number; lopAmountPaise?: number;
  /** The days before joining / after leaving: not paid, not loss of pay (lopDays leaves them out). employedDays = baseDays less them. */
  employedDays?: number; notEmployedDays?: number; beforeJoiningDays?: number; afterLeavingDays?: number; notEmployedAmountPaise?: number; notEmployedNote?: string;
  earnings: Record<string, number>; grossPaise: number; reimbursements: Record<string, number>; reimbursementsPaise: number;
  deductions: Record<string, number>; taxOnIncomePaise: number; surchargePaise: number; cessPaise: number; incomeTaxPaise: number;
  totalDeductionsPaise: number; employer: Record<string, number>; employerTotalPaise: number; netPayPaise: number;
};
export type SalaryRegisterReport = {
  period: string; run: { id: string; status: RunStatus } | null;
  columns: { earnings: { code: string; name: string }[]; reimbursements: { code: string; name: string }[]; deductions: { key: string; name: string }[]; employer: { key: string; name: string }[] };
  rows: SalaryRegisterRow[];
};
export type LiabilityReport = { from: string; to: string; runs: { period: string; status: RunStatus }[]; rows: { key: string; name: string; employeePaise: number; employerPaise: number; totalPaise: number }[]; totalPaise: number };
export type PtSummaryReport = { period: string; run: { status: RunStatus } | null; rows: { employeeId: string; name: string; workLocation: string; status: string; employeeType: string; ptPaise: number }[]; totalPaise: number };
export type PtAnnualReport = { fy: string; rows: { period: string; periodEnd: string; status: RunStatus; employees: number; ptPaise: number }[]; totalPaise: number };
export type PaymentDetailsReport = {
  period: string; status: RunStatus;
  /** department, group (PF = has PF; TDS = TDS and no PF) and exited (left the company) are for the bank file (7 Dec 2026). */
  rows: { employeeId: string; name: string; paymentMode: string; bankName: string; accountNumber: string; ifsc: string; netPayPaise: number; department?: string; group?: 'pf' | 'tds' | 'none'; exited?: boolean }[];
  /** On notice: held for the final settlement, so not in this bank list. */ held?: { employeeId: string; name: string; netPayPaise: number }[];
  /** False when the viewer sees only the last 4 digits of accounts: no bank file then. */
  accountsInFull?: boolean;
  bankFile?: BankFileSettings | null;
};
/** The company's codes for the bank's bulk-payment file (Kotak VPAY layout). {name}, {month}, {yy} fill the narration. */
export type BankFileSettings = { clientCode: string; productCode: string; debitAccount: string; narration: string };
export const saveBankFileSettings = (input: BankFileSettings) =>
  api<{ report: { bankFile: BankFileSettings } }>('/admin/payroll/bank-file-settings', { method: 'PUT', body: input }).then((r) => r.report.bankFile);
export type CostRange = 'this_year' | 'this_quarter' | 'previous_year' | 'previous_quarter';
export type PayrollDashboardReport = {
  currentRun: { id: string | null; period: string; status: RunStatus | 'not_started'; employees: number; netPayPaise: number; payDate: string };
  dues: { period: string; status: RunStatus; epfPaise: number; esiPaise: number; tdsPaise: number; ptPaise: number; lwfPaise: number } | null;
  people: { active: number; withSalary: number; noSalary: number; noBankAccount: number; noPan: number };
  cost: { range: CostRange; label: string; months: { period: string; status: RunStatus | null; netPayPaise: number; taxesPaise: number; deductionsPaise: number; employerPaise: number }[] };
  /** Reimbursement requests and FBP bills are counted apart: they are two pages. */
  todo: { pendingClaims: number; pendingFbpBills?: number; runsAwaitingApproval: number };
};
const reportQs = (q: Record<string, string | boolean | undefined>) =>
  Object.entries(q).filter(([, v]) => v !== undefined && v !== false).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
const report = <T,>(path: string, q: Record<string, string | boolean | undefined>) =>
  api<{ report: T }>(`/admin/payroll/${path}?${reportQs(q)}`).then((r) => r.report);
export const getPayrollDashboard = (range: CostRange, includeDrafts: boolean) => report<PayrollDashboardReport>('reports/dashboard', { range, includeDrafts });
export const getPayrollSummary = (from: string, to: string, includeDrafts: boolean) => report<PayrollSummaryReport>('reports/payroll-summary', { from, to, includeDrafts });
export const getSalaryRegister = (period: string, includeDrafts: boolean) => report<SalaryRegisterReport>('reports/salary-register', { period, includeDrafts });
export const getLiabilitySummary = (from: string, to: string, includeDrafts: boolean) => report<LiabilityReport>('reports/liability-summary', { from, to, includeDrafts });
export const getPtSummary = (period: string, includeDrafts: boolean) => report<PtSummaryReport>('reports/pt-summary', { period, includeDrafts });
export const getPtAnnual = (fy: string, includeDrafts: boolean) => report<PtAnnualReport>('reports/pt-annual', { fy, includeDrafts });
export const getRunPaymentDetails = (runId: string) => report<PaymentDetailsReport>(`runs/${runId}/payment-details`, {});

export const createRun = (input: { period: string; lopDays?: Record<string, number>; overtimePaise?: Record<string, number> }) =>
  api<{ run: PayrollRunDTO; payslipCount: number }>('/admin/payroll/runs', { method: 'POST', body: input });

/** Per-person figures HR types on a draft run. A null clears one back to attendance / none; people left out keep what was typed before. */
export type RunOverrides = {
  lopDays?: Record<string, number | null>;
  overtimePaise?: Record<string, number | null>;
  incomeTaxPaise?: Record<string, number | null>;
  /** This month only: one-time earnings and deductions per person, paise by component code. */
  componentAmounts?: Record<string, Record<string, number | null> | null>;
  /** HR's own loss-of-pay days per person: deducted at the monthly rate, the calendar untouched. null clears. */
  hrLopDays?: Record<string, number | null>;
  /** Work these people out again with nothing typed changed (their calendar days changed). */
  people?: string[];
  /** Why the typed figures changed: required where payroll run checks are on (features.payrollChecks). */
  reason?: string;
};
export const recomputeRun = (
  runId: string,
  overrides: RunOverrides,
) =>
  api<{ run: PayrollRunDTO }>(`/admin/payroll/runs/${runId}/recompute`, {
    method: 'POST',
    body: overrides,
  }).then((r) => r.run);

// ——— Payroll run checks (features.payrollChecks; backend services/payrollRunChecks.service.ts)

export type CheckStatus = 'pass' | 'review' | 'fix' | 'not_set_up';
export type CheckRowTone = 'ok' | 'review' | 'fix' | 'mute';
export type CheckRowDTO = {
  cells: string[];
  key?: string;
  tone: CheckRowTone;
  note: string;
  reviewable?: boolean;
  reviewed?: { reason: string; byName: string; at: string };
  /** Whose row it is, and where it is fixed (the server's choice). */
  userId?: string;
  fix?: CheckFix;
};
export type CheckFix = 'calendar' | 'payslip' | 'salary' | 'profile' | 'exit' | 'statutory' | 'recalc';
export type CheckRuleKey = 'lopAboveDays' | 'netChangePercent';
export type RunCheckDTO = {
  id: string;
  group: string;
  name: string;
  finding: string;
  status: CheckStatus;
  cols: string[];
  rows: CheckRowDTO[];
  info?: string;
  rule?: { key: CheckRuleKey; label: string; value: number | null; unit: string };
};
export type RunChangeDTO = {
  id: string;
  userId: string;
  employeeName: string;
  field: 'lop_days' | 'overtime' | 'income_tax' | 'hr_lop_days' | 'component';
  code?: string;
  label: string;
  before: number | null;
  after: number | null;
  unit: 'paise' | 'days';
  netBeforePaise: number;
  netAfterPaise: number;
  reason: string;
  byName: string;
  at: string;
};
export type RunChecksDTO = {
  ranAt: string;
  groups: { id: string; title: string }[];
  checks: RunCheckDTO[];
  counts: { total: number; pass: number; review: number; fix: number; notSetUp: number };
  changes: RunChangeDTO[];
  sheet: { exportedAt: string; upToDate: boolean } | null;
  compare: { period: string; employees: number; netPaise: number; previous: { period: string; employees: number; netPaise: number } | null };
};

export const getRunChecks = (runId: string) =>
  api<{ result: RunChecksDTO }>(`/admin/payroll/runs/${runId}/checks`).then((r) => r.result);
export const reviewRunCheck = (runId: string, checkId: string, key: string, reason: string) =>
  api<{ result: RunChecksDTO }>(`/admin/payroll/runs/${runId}/checks/review`, { method: 'POST', body: { checkId, key, reason } }).then((r) => r.result);
export const unreviewRunCheck = (runId: string, checkId: string, key: string) =>
  api<{ result: RunChecksDTO }>(`/admin/payroll/runs/${runId}/checks/unreview`, { method: 'POST', body: { checkId, key } }).then((r) => r.result);
export const markRunExported = (runId: string) =>
  api<{ result: { exportedAt: string } }>(`/admin/payroll/runs/${runId}/exported`, { method: 'POST' }).then((r) => r.result);
export const setPayrollCheckRules = (rules: Partial<Record<CheckRuleKey, number | null>>) =>
  api<{ result: Partial<Record<CheckRuleKey, number>> }>('/admin/payroll/check-rules', { method: 'PUT', body: rules }).then((r) => r.result);

export const submitRun = (runId: string) =>
  api<{ run: PayrollRunDTO }>(`/admin/payroll/runs/${runId}/submit`, { method: 'POST' }).then((r) => r.run);

export const decideRun = (runId: string, decision: 'approved' | 'rejected', note?: string) =>
  api<{ run: PayrollRunDTO }>(`/admin/payroll/runs/${runId}/decision`, {
    method: 'POST',
    body: { decision, ...(note ? { note } : {}) },
  }).then((r) => r.run);

export const recallRun = (runId: string) =>
  api<{ run: PayrollRunDTO }>(`/admin/payroll/runs/${runId}/recall`, { method: 'POST' }).then((r) => r.run);

export const markRunPaid = (runId: string) =>
  api<{ run: PayrollRunDTO }>(`/admin/payroll/runs/${runId}/mark-paid`, { method: 'POST' }).then((r) => r.run);

/** One employee's payslips across runs, newest first, with the company for the printed slip. */
export const getEmployeePayslips = (userId: string) =>
  api<{ company: { name: string; address: string }; payslips: { run: PayrollRunDTO; payslip: PayslipDTO }[] }>(`/admin/employees/${userId}/payslips`);

// ————————————————————————————————————————————————————————————————
// Bank account, PAN and UAN — encrypted at rest; in full only with payroll access.
// ————————————————————————————————————————————————————————————————

export type PaymentDetailsDTO = {
  payMode?: 'bank_transfer' | 'cheque' | 'cash';
  bankName?: string;
  accountHolder?: string;
  accountType?: 'savings' | 'current';
  ifsc?: string;
  /** In full with payroll access, else "•••• 1234". */
  accountNumber?: string;
  pan?: string;
  uan?: string;
  unmasked: boolean;
  canEdit: boolean;
  updatedAt?: string;
};
export type PaymentDetailsInput = Partial<Omit<PaymentDetailsDTO, 'unmasked' | 'canEdit' | 'updatedAt'>>;

export const getPaymentDetails = (userId: string) =>
  api<{ details: PaymentDetailsDTO }>(`/admin/payroll/employees/${userId}/payment-details`).then((r) => r.details);

export const savePaymentDetails = (userId: string, input: PaymentDetailsInput) =>
  api<{ details: PaymentDetailsDTO }>(`/admin/payroll/employees/${userId}/payment-details`, { method: 'PUT', body: input }).then((r) => r.details);

/** A PF balance read off the employee's EPFO passbook (Sowaka cannot read EPFO); the newest entry, by HR or the employee, wins. */
export type EpfBalanceDTO = { balancePaise: number; asOn: string; source: 'hr' | 'employee'; updatedAt: string };

export const getEpfBalance = (userId: string) =>
  api<{ balance: EpfBalanceDTO | null }>(`/admin/payroll/employees/${userId}/epf-balance`).then((r) => r.balance);

export const saveEpfBalance = (userId: string, input: { balancePaise: number; asOn: string }) =>
  api<{ balance: EpfBalanceDTO | null }>(`/admin/payroll/employees/${userId}/epf-balance`, { method: 'PUT', body: input }).then((r) => r.balance);

// ————————————————————————————————————————————————————————————————
// Income tax: the TDS engine's working, and each person's declaration.
// ————————————————————————————————————————————————————————————————

export type TdsResultDTO = {
  regime: 'new' | 'old';
  fy: string;
  configStatus: 'to_confirm' | 'confirmed';
  grossSalaryPaise: number;
  standardDeductionPaise: number;
  hraExemptPaise: number;
  ptDeductionPaise: number;
  chapterVIAPaise: number;
  homeLoanPaise: number;
  taxableIncomePaise: number;
  slabTaxPaise: number;
  rebatePaise: number;
  surchargePaise: number;
  cessPaise: number;
  annualTaxPaise: number;
  alreadyDeductedPaise: number;
  monthsLeft: number;
  monthlyTdsPaise: number;
};
export type TaxDeclarations = {
  sec80C?: number;
  sec80CCD1B?: number;
  sec80DSelf?: number;
  sec80DParents?: number;
  selfSenior?: boolean;
  parentsSenior?: boolean;
  homeLoanInterest?: number;
  sec80TTA?: number;
  rentPaidPaise?: number;
  metro?: boolean;
  otherIncomePaise?: number;
  previousEmployerSalaryPaise?: number;
  previousEmployerTdsPaise?: number;
};
/** What the employee declared on the app, item by item (PPF, ELSS, rent a month…), in paise. */
export type DeclarationItems = Partial<Record<DeclarationItemKey, number>>;
export type TaxDeclarationDTO = {
  regime: 'new' | 'old';
  declarations: TaxDeclarations;
  proofs: 'none' | 'submitted' | 'verified';
  updatedAt?: string;
  /** Who saved it last: the employee on the app, else HR. */
  updatedByUserId?: string;
  userId?: string;
  /** The employee's items from the app; absent when only HR has entered totals. */
  items?: DeclarationItems;
  /** The employee saved it or submitted it on the app; absent: entered by HR. */
  status?: 'saved' | 'submitted';
  submittedAt?: string;
};
export type TaxDeclarationResponse = { fy: string; declaration: TaxDeclarationDTO | null; configs: { regime: 'new' | 'old'; status: string; source?: string }[] };

export const getTaxDeclaration = (userId: string, fy?: string) =>
  api<TaxDeclarationResponse>(`/admin/payroll/employees/${userId}/tax-declaration${fy ? `?fy=${fy}` : ''}`);

export const saveTaxDeclaration = (userId: string, input: Pick<TaxDeclarationDTO, 'regime' | 'declarations' | 'proofs'>, fy?: string) =>
  api<TaxDeclarationResponse>(`/admin/payroll/employees/${userId}/tax-declaration${fy ? `?fy=${fy}` : ''}`, { method: 'PUT', body: input });

// ————————————————————————————————————————————————————————————————
// The employee app's payroll: investment proofs, flexible splits, settings
// ————————————————————————————————————————————————————————————————

export type { DeclarationItemKey };

export type InvestmentProofStatus = 'uploaded' | 'approved' | 'rejected';
/** One proof an employee uploaded for a declared item (PPF, rent, …). */
export type InvestmentProofDTO = {
  id: string;
  userId: string;
  employeeName: string;
  employeeId?: string;
  fy: string;
  item: DeclarationItemKey;
  label: string;
  section: string;
  declaredPaise: number;
  /** The amount on the proof, as the employee typed it. */
  amountPaise: number;
  status: InvestmentProofStatus;
  fileName: string;
  contentType: string;
  size: number;
  uploadedAt: string;
  decidedAt: string | null;
  decidedByUserId: string | null;
  reason: string | null;
};

export const listInvestmentProofs = (q: { fy?: string; status?: InvestmentProofStatus; userId?: string } = {}) => {
  const qs = new URLSearchParams();
  if (q.fy) qs.set('fy', q.fy);
  if (q.status) qs.set('status', q.status);
  if (q.userId) qs.set('userId', q.userId);
  const tail = qs.toString();
  return api<{ fy: string; proofs: InvestmentProofDTO[] }>(`/admin/payroll/investment-proofs${tail ? `?${tail}` : ''}`);
};

/** A short-lived link to the uploaded file. */
export const investmentProofFileUrl = (proofId: string) =>
  api<{ url: string }>(`/admin/payroll/investment-proofs/${proofId}/file`).then((r) => r.url);

export const decideInvestmentProof = (proofId: string, decision: 'approved' | 'rejected', reason?: string) =>
  api<{ proof: InvestmentProofDTO }>(`/admin/payroll/investment-proofs/${proofId}/decision`, {
    method: 'POST',
    body: { decision, ...(reason ? { reason } : {}) },
  }).then((r) => r.proof);

/** One flexible head in a split, with its monthly limit (null when not known). */
export type SplitComponentDTO = { code: string; name: string; amountPaise: number; limitPaise: number | null };
/** One version of a person's split: from `effectiveFrom` to `effectiveTo` of the FY. */
export type SplitVersionDTO = {
  effectiveFrom: string;
  effectiveTo: string;
  submittedAt: string;
  inForce: boolean;
  poolPaise: number | null;
  /** "saved": the pool it was saved against; "current_template": an older split, read against today's pool. */
  poolSource: 'saved' | 'current_template' | null;
  assignedPaise: number;
  unassignedPaise: number | null;
  components: SplitComponentDTO[];
};
export type EmployeeSplitDTO = {
  fy: string;
  employee: { userId: string; name: string; employeeId?: string };
  hasSalaryStructure: boolean;
  /** The template has flexible components today. */
  available: boolean;
  template: { code: string; name: string } | null;
  /** The template's flexiblePoolPaise; null when it has none (or no structure). */
  poolPaise: number | null;
  /** HR has not set something the split needs (the pool, the cutoff day, the bills date, the − / + step). */
  notConfigured?: boolean;
  missing?: ('flexiblePoolPaise' | 'splitCutoffDay' | 'splitDue' | 'billsDue' | 'splitStepPaise')[];
  /** The month "in force now" means; null for a future FY. */
  asOf: string | null;
  /** What applies with no split: the structure's own amounts. */
  baseline: SplitComponentDTO[];
  current: SplitVersionDTO | null;
  /** Oldest first. */
  versions: SplitVersionDTO[];
  /**
   * Without a cutoff day or close date: open false, reason "payroll_not_configured". Past the FY's close date: open false,
   * reason "locked_for_fy", closesOn the day it closed. While open, closesOn is the FY's close date.
   */
  window: { open: boolean; effectiveFrom: string | null; effectiveTo: string | null; closesOn: string | null; reason: 'locked_for_fy' | 'payroll_not_configured' | null; missing?: string[] };
  billsDueOn: string | null;
};

/** One employee's flexible split for a FY: the one in force and every version. */
export const getEmployeeSplit = (userId: string, fy?: string) =>
  api<{ split: EmployeeSplitDTO }>(`/admin/payroll/employees/${userId}/flexible-split${fy ? `?fy=${fy}` : ''}`).then((r) => r.split);

/** The app's Payroll for the company: the switch and the deadlines its screens use. As stored: null is not set (there are no defaults). */
export type EmployeeAppSettings = {
  appEnabled: boolean;
  /** 1 to 28. */
  splitCutoffDay: number | null;
  /** "MM-DD", April to December. */
  declarationDue: string | null;
  /** "MM-DD", January to March. */
  proofsDue: string | null;
  /** "MM-DD", January to March. */
  billsDue: string | null;
  /** Paise, whole rupees: how much each − / + on the app's My split moves a head. Not a deadline: without it the split says not set up. */
  splitStepPaise: number | null;
  /** "MM-DD", any day of the FY: the FY's one window to change the split closes on it, then the split is locked for the FY. Not a deadline: without it the split says not set up. */
  splitDue: string | null;
  /** 1 to 28: each month's FBP bills are due by this day of the month. Without it the app shows no monthly date. */
  fbpBillsDueDay: number | null;
};
export type EmployeeAppDeadline = Exclude<keyof EmployeeAppSettings, 'appEnabled' | 'splitStepPaise' | 'splitDue' | 'fbpBillsDueDay'>;
export type EmployeeAppSettingsResponse = {
  fy: string;
  settings: EmployeeAppSettings;
  /** Deadlines still to set; Payroll can be switched on only when empty. */
  missing: EmployeeAppDeadline[];
  ready: boolean;
  /** The deadlines as days of `fy`, this month's split cutoff and FBP bills due date; null where not set. */
  dates: {
    /** The FY's split window closes on it (from splitDue). */
    splitClosesOn: string | null;
    /** This month's split cutoff (from splitCutoffDay). */
    splitCutoffOn?: string | null;
    /** This month's FBP bills due date (from fbpBillsDueDay). */
    fbpBillsDueOn?: string | null;
    declarationDueOn: string | null;
    proofsDueOn: string | null;
    billsDueOn: string | null;
  };
  updatedAt: string | null;
  updatedBy: string | null;
};

export const getEmployeeAppSettings = (fy?: string) =>
  api<EmployeeAppSettingsResponse>(`/admin/payroll/employee-app-settings${fy ? `?fy=${fy}` : ''}`);

/** A field left out stays; null clears it (it is then missing). Switching on is refused (409) while a deadline is missing. */
export const saveEmployeeAppSettings = (input: { [K in keyof EmployeeAppSettings]?: EmployeeAppSettings[K] | null }, fy?: string) =>
  api<EmployeeAppSettingsResponse>(`/admin/payroll/employee-app-settings${fy ? `?fy=${fy}` : ''}`, { method: 'PUT', body: input });

// ————————————————————————————————————————————————————————————————
// Statutory & tax settings: every statutory and income-tax figure, per FY,
// in the database (docs/payroll-config-api.md). National rows: everyone with
// payroll access reads them; only a platform org's admin writes them.
// ————————————————————————————————————————————————————————————————

export type ConfigStatus = 'to_confirm' | 'confirmed';
/** A state's Professional Tax slabs and Labour Welfare Fund, as on the per-state rules (PtSlab, LwfRule above). */
export type StateRule = { state: string; pt?: { slabs: PtSlab[] }; lwf?: LwfRule };
export type StatutoryConfig = {
  fy: string;
  status: ConfigStatus;
  source: string | null;
  /** Rates are fractions 0–1. */
  epf: { employeeRate: number; employerRate: number; epsRate: number; edliRate: number; adminRate: number; wageCeilings: { from: string; ceilingPaise: number }[] };
  esi: { employeeRate: number; employerRate: number; grossCeilingPaise: number };
  bonus: { minRate: number; maxRate: number; wageFloorPaise: number; eligibilityCeilingPaise: number };
  mealCard: { exemptMonthlyPaise: number };
  states: StateRule[];
  updatedAt?: string;
  updatedByUserId?: string | null;
};
export type ConfigYears<T> = { canEdit: boolean; years: T[]; currentFy: string };

export const listStatutoryConfigYears = () =>
  api<ConfigYears<{ fy: string; status: ConfigStatus; updatedAt: string }>>('/admin/payroll/statutory-config');
export const getStatutoryConfig = (fy: string) =>
  api<{ canEdit: boolean; config: StatutoryConfig }>(`/admin/payroll/statutory-config?fy=${fy}`);
export const saveStatutoryConfig = (fy: string, config: Omit<StatutoryConfig, 'fy' | 'updatedAt' | 'updatedByUserId'>) =>
  api<{ canEdit: boolean; config: StatutoryConfig }>(`/admin/payroll/statutory-config?fy=${fy}`, { method: 'PUT', body: config });
export const copyStatutoryConfig = (fy: string, copyFrom: string) =>
  api<{ canEdit: boolean; config: StatutoryConfig }>(`/admin/payroll/statutory-config?fy=${fy}&copyFrom=${copyFrom}`, { method: 'POST' });

export type TaxRegime = 'new' | 'old';
/** Percentages here are 0–100, as tds_configs rows store them. */
export type TdsConfig = {
  fy: string;
  regime: TaxRegime;
  status: ConfigStatus;
  source: string | null;
  standardDeductionPaise: number;
  slabs: { upToPaise: number | null; ratePercent: number }[];
  rebate: { incomeLimitPaise: number; maxRebatePaise: number; marginalRelief: boolean };
  surcharge: { abovePaise: number; ratePercent: number }[];
  cessPercent: number;
  limits: {
    sec80C: number; sec80CCD1B: number; sec80DSelf: number; sec80DSelfSenior: number;
    sec80DParents: number; sec80DParentsSenior: number; sec24bHomeLoan: number; sec80TTA: number;
  };
  ptDeductible: boolean;
  hraExemption: boolean;
  hra: { metroPercentOfBasic: number; nonMetroPercentOfBasic: number; rentOverPercentOfBasic: number };
  updatedAt?: string;
  updatedByUserId?: string | null;
};
export type TdsConfigYear = { canEdit: boolean; fy: string; configs: Record<TaxRegime, TdsConfig | null> };

export const listTdsConfigYears = () =>
  api<ConfigYears<{ fy: string; regimes: TaxRegime[]; status: ConfigStatus }>>('/admin/payroll/tds-config');
export const getTdsConfig = (fy: string) => api<TdsConfigYear>(`/admin/payroll/tds-config?fy=${fy}`);
export const saveTdsConfig = (fy: string, regime: TaxRegime, config: Omit<TdsConfig, 'fy' | 'regime' | 'updatedAt' | 'updatedByUserId'>) =>
  api<TdsConfigYear>(`/admin/payroll/tds-config?fy=${fy}&regime=${regime}`, { method: 'PUT', body: config });
export const copyTdsConfig = (fy: string, copyFrom: string) =>
  api<TdsConfigYear>(`/admin/payroll/tds-config?fy=${fy}&copyFrom=${copyFrom}`, { method: 'POST' });

// —— FBP (Payroll › FBP requests, FBP splits) ——

export type FbpRequestStatus = 'pending' | 'approved' | 'rejected';
/** One FBP bill: a month's bill for one FBP head. Approving it makes that much of the head tax-free; it is never paid out. */
export type FbpRequestDTO = {
  id: string;
  userId: string;
  employee: { name: string; employeeId: string | null; department: string | null; photoUrl?: string };
  headCode: string;
  headName: string;
  billType: string;
  /** "YYYY-MM": the month the bill is for. */
  period: string;
  amountPaise: number;
  uploadedAt: string;
  fileName: string | null;
  hasFile: boolean;
  fileUrl?: string;
  fileType: string | null;
  note: string | null;
  status: FbpRequestStatus;
  /** HR's reason on a rejection, as the app shows it. */
  reason: string | null;
  decidedAt: string | null;
};
export type FbpRequestsDTO = { fy: string; requests: FbpRequestDTO[]; counts: Record<FbpRequestStatus, number>; pendingOtherYears: number };

export const listFbpRequests = (fy: string) => api<FbpRequestsDTO>(`/admin/payroll/fbp/requests?fy=${encodeURIComponent(fy)}`);
export const fbpPendingCount = () => api<{ pending: number }>('/admin/payroll/fbp/requests/pending-count').then((r) => r.pending);
export const decideFbpRequest = (billId: string, decision: 'approve' | 'reject', reason?: string) =>
  api<{ request: FbpRequestDTO }>(`/admin/payroll/fbp/requests/${billId}/decision`, {
    method: 'POST',
    body: { decision, ...(reason ? { reason } : {}) },
  }).then((r) => r.request);

export type FbpSplitHeadDTO = {
  code: string;
  name: string;
  limitPaise: number;
  /** The head's monthly amount now: the split's, else the salary structure's. */
  amountPaise: number;
  billType: string | null;
  /** Months this FY so far that the head paid something, and where each month's bill stands. */
  bills: { due: number; approved: number; inReview: number; rejected: number; missing: number };
};
export type FbpSplitRowDTO = {
  userId: string;
  name: string;
  employeeId: string | null;
  department: string | null;
  designation: string | null;
  template: { code: string; name: string };
  poolPaise: number | null;
  assignedPaise: number;
  unassignedPaise: number | null;
  heads: FbpSplitHeadDTO[];
  declared: { firstAt: string; changedAt: string | null; versions: number; effectiveFrom: string; billsAcknowledgedAt: string } | null;
};
export type FbpSplitsDTO = {
  fy: string;
  asOf: string | null;
  rows: FbpSplitRowDTO[];
  departments: string[];
  setup: {
    headsWithoutBillType: { code: string; name: string }[];
    templatesWithoutPool: { code: string; name: string }[];
    templates: { code: string; name: string; heads: { code: string; name: string; limitPaise: number }[]; poolPaise: number | null }[];
    billTypes: { name: string; headCode: string; headName: string; active: boolean }[];
    rules: { splitStepPaise: number | null; splitCutoffDay: number | null; splitClosesOn: string | null; fbpBillsDueDay: number | null; billsDueOn: string | null };
  };
};
export const listFbpSplits = (fy: string) => api<FbpSplitsDTO>(`/admin/payroll/fbp/splits?fy=${encodeURIComponent(fy)}`);

/** Demo reset (features.demoReset, the payroll demo company only): what it removes, and the reset. */
export const getDemoReset = () => api<{ people: number; runs: number }>('/admin/payroll/demo-reset');
export const resetDemo = () =>
  api<{ people: number; removed: Record<string, number> }>('/admin/payroll/demo-reset', { method: 'POST', body: { confirm: 'RESET' } });
