/**
 * Who decides the overtime of the people on a template: their reporting manager (HR when they have none),
 * HR alone, or one named person in the company.
 */
export type OvertimeApproverChoice =
  | { kind: 'manager' }
  | { kind: 'hr' }
  | { kind: 'person'; userId: string };

/**
 * How the people on a template are compensated for overtime: comp-off only, overtime pay only, or either
 * (15 Dec 2026, HR: "if selected yes ask here in dropdown comp-off, OT pay and both"). It sets the choices
 * the app's form and the approver offer; with pay only the form asks nothing and the request is paid.
 */
export type OvertimeCompensationOffer = 'both' | 'pay' | 'comp_off';
export const OVERTIME_COMPENSATION_OFFERS: OvertimeCompensationOffer[] = ['both', 'pay', 'comp_off'];

/**
 * A company's overtime rules for the people on it (7 Dec 2026, HR: "make it configurable as overtime
 * template under attendance, take the OT rules out of shift templates … who approves: manager, HR and
 * other"). Each company has one Default, used for anyone not given another (`User.overtimeTemplateCode`)
 * and not at a location another template takes by default ([OvertimeTemplate.locations]).
 * Until this existed the two rules sat on the shift template; the first read makes a company's templates
 * from what each person's shift gave them, so nobody's rules change with the move
 * (services/overtimeTemplate.service.ts).
 */
export interface OvertimeTemplate {
  org: string;
  /** Unique per org, e.g. "DEFAULT". */
  code: string;
  name: string;
  description?: string;
  /** Whether the people on it may claim overtime at all. */
  eligible: boolean;
  /** How far back a claim may reach, in days. */
  backdateDays: number;
  /** Who their requests go to. */
  approver: OvertimeApproverChoice;
  /** Comp-off, overtime pay, or both. Absent on templates saved before 15 Dec 2026: both, as then. */
  compensation?: OvertimeCompensationOffer;
  /**
   * Offices this template takes by default (`User.location`, compared without case or outer spaces):
   * anyone there who has not been given a template of their own is on it, so a new joiner needs no
   * assigning (7 Dec 2026, HR: "make them automatic by default"). A location is on one template at most.
   */
  locations?: string[];
  /** The company's default: anyone without another is on it. Exactly one per org. */
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** The rules a request is checked against and routed by. */
export type OvertimeTemplateRules = Pick<OvertimeTemplate, 'code' | 'name' | 'eligible' | 'backdateDays' | 'approver' | 'compensation'>;

/** What a template offers: both where nothing was chosen (a template from before the choice). */
export const compensationOffered = (rules: Pick<OvertimeTemplate, 'compensation'> | undefined): OvertimeCompensationOffer =>
  rules?.compensation === 'pay' || rules?.compensation === 'comp_off' ? rules.compensation : 'both';

/** For a person with no company, or a company not yet read: overtime on, a week back, to the manager. */
export const BUILT_IN_OVERTIME_RULES: OvertimeTemplateRules = {
  code: 'DEFAULT', name: 'Default', eligible: true, backdateDays: 7, approver: { kind: 'manager' },
};
