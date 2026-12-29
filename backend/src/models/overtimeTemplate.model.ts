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
 * How the people on a template get their overtime (27 Dec 2026, Purshotam: "add an option in the OT template as
 * marked from the app or auto completed; auto completed will be for these plant people"):
 * - request: they mark it in the app and their approver decides (as before);
 * - punches: it is counted from their punches, no request: each day, the time between punch-in and punch-out
 *   beyond their shift's length ("12 hours shift, I did 15, I get three hours"). It is overtime pay, never comp-off.
 */
export type OvertimeRecording = 'request' | 'punches';
export const OVERTIME_RECORDINGS: OvertimeRecording[] = ['request', 'punches'];

/**
 * What a week off or a holiday someone worked gives them, on a template that counts overtime from punches
 * (29 Dec 2026, Purshotam: "if someone is present on a Sunday or a holiday it should go into comp-off or into
 * OT by itself, nobody applies"; their salary sheets enter such a day as OT hours for some people and as a
 * comp-off for others):
 * - past_shift (as before, and when absent): only the time past the shift's length, like any other day;
 * - whole_day: the whole time between the day's punches. A template that pays overtime pays it as overtime
 *   hours. A comp-off template gives a comp-off day for it instead (half a day for less than half the shift)
 *   and pays no overtime at all: its people's time past the shift on a working day earns nothing.
 */
export type OvertimeOffDayWork = 'past_shift' | 'whole_day';
export const OVERTIME_OFF_DAY_WORK: OvertimeOffDayWork[] = ['past_shift', 'whole_day'];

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
  /** How their overtime is recorded. Absent = request (every template before 27 Dec 2026). */
  recording?: OvertimeRecording;
  /** What a week off or holiday worked gives (counted from punches only). Absent = past_shift. */
  offDayWork?: OvertimeOffDayWork;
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
export type OvertimeTemplateRules = Pick<OvertimeTemplate, 'code' | 'name' | 'eligible' | 'backdateDays' | 'approver' | 'compensation' | 'recording' | 'offDayWork'>;

/** What a template offers: both where nothing was chosen (a template from before the choice). */
/** Counted from punches: no requests, and the time is paid. */
export const fromPunches = (rules: Pick<OvertimeTemplate, 'eligible' | 'recording'> | undefined): boolean => rules?.eligible !== false && rules?.recording === 'punches';
/** A week off or holiday worked counts in full (counted from punches only). */
export const offDaysInFull = (rules: Pick<OvertimeTemplate, 'eligible' | 'recording' | 'offDayWork'> | undefined): boolean =>
  fromPunches(rules) && rules?.offDayWork === 'whole_day';
/** A worked week off or holiday earns a comp-off day by itself: counted in full, on a comp-off template. Nothing of theirs is paid as overtime. */
export const compOffFromOffDays = (rules: Pick<OvertimeTemplate, 'eligible' | 'recording' | 'offDayWork' | 'compensation'> | undefined): boolean =>
  offDaysInFull(rules) && rules?.compensation === 'comp_off';
export const compensationOffered = (rules: Pick<OvertimeTemplate, 'compensation'> | undefined): OvertimeCompensationOffer =>
  rules?.compensation === 'pay' || rules?.compensation === 'comp_off' ? rules.compensation : 'both';

/** For a person with no company, or a company not yet read: overtime on, a week back, to the manager. */
export const BUILT_IN_OVERTIME_RULES: OvertimeTemplateRules = {
  code: 'DEFAULT', name: 'Default', eligible: true, backdateDays: 7, approver: { kind: 'manager' },
};
