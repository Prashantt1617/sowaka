/**
 * Setup › Setup tracker: the things about a company's people that still need a
 * yes, a no or a value from its HR, one at a time.
 *
 * Two kinds of item share one shape:
 *  - a check worked out from the company's own data each time the page opens
 *    (nobody set as manager, no mobile number, no ID proof…): nothing is
 *    stored for it until HR answers, and it is gone once the data is there;
 *  - a question Sowaka raised during setup (two sheets disagree on a date of
 *    birth…): stored here from the start.
 *
 * An answer changes the employee's record at once, through the same services
 * the profile uses. Policies and templates (attendance, leave, payroll, KPIs)
 * are never items: those are set up with the company on a call.
 */
export type SetupGroup = 'managers' | 'details' | 'names' | 'departments' | 'bank' | 'documents' | 'other';

/**
 * What HR can do with an item:
 *  - confirm: "is this right?" Yes keeps it; No needs the right value, which is saved.
 *  - suggest: "change it to X?" Yes saves X; No keeps it.
 *  - choose:  pick one of `options` (or another value); it is saved.
 *  - fill:    it is missing: type it, or say it is not available.
 *  - manager: pick an employee, add someone new (name and work email), or say they have none.
 *  - merge:   two names for what may be one department or designation: keep both, or move everyone to one.
 *  - upload:  attach the document, or say it is not available.
 *  - ask:     a yes or no we only need to know; nothing is changed.
 */
export type SetupMode = 'confirm' | 'suggest' | 'choose' | 'fill' | 'manager' | 'merge' | 'upload' | 'ask';

/** The value an answer writes. Bank fields need payroll access, as on the profile. */
export type SetupField =
  | 'name' | 'email' | 'personalEmail' | 'employeeId' | 'phone' | 'gender' | 'birthday'
  | 'designation' | 'department' | 'location' | 'state'
  | 'accountNumber' | 'ifsc' | 'pan' | 'uan';

export type SetupValueType = 'text' | 'date' | 'email' | 'select';

export interface SetupItemDef {
  /** Unique in the company; letters, digits, dot, dash and underscore. Checks start with `auto.`. */
  key: string;
  group: SetupGroup;
  /** The employee it is about, when it is about one. */
  userId?: string;
  /** The heading: a person's name, or two department names. */
  who: string;
  /** The question, in a few words. */
  ask: string;
  /** What Sowaka holds now, in a few words. */
  now?: string;
  /** One more short line, e.g. what the company's sheet said. */
  hint?: string;
  mode: SetupMode;
  field?: SetupField;
  valueType?: SetupValueType;
  options?: string[];
  /** `suggest`: the value Yes saves. `manager`: the name to start a new person with. */
  suggest?: string;
  /** `upload`: the type the document is filed under. */
  docType?: string;
}

export type SetupStatus = 'open' | 'done' | 'skipped';

export interface SetupAnswer {
  action: string;
  value?: string;
  /** What the list shows: "Yes", "Changed to Operations", "No manager". */
  text: string;
  /** The answer changed a record (a check that fails again after this is open again). */
  applied: boolean;
  at: Date;
  byUserId: string;
  byName: string;
}

export interface SetupItem extends SetupItemDef {
  org: string;
  source: 'auto' | 'sowaka';
  status: SetupStatus;
  answer?: SetupAnswer;
  createdAt: Date;
  updatedAt: Date;
}

/** How one part of the setup stands. `call`: Sowaka marked it as done with the company on the setup call. */
export type SetupAreaState = 'done' | 'progress' | 'todo' | 'call';
