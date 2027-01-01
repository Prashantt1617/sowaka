import { ObjectId } from 'mongodb';
import { PunchLocation } from './office.model';

export type AttendanceSource = 'sql_import' | 'manual';
export type RegularizationStatus = 'pending' | 'approved' | 'declined';

/**
 * What a request is about. A correction disputes how a day was graded; an
 * out-of-location request is a punch taken away from every office, which the
 * manager settles because HR chose that over marking the day present outright.
 */
export type RegularizationKind = 'correction' | 'out_of_location' | 'face_check';

/**
 * A punch-in the face check would not let through — it failed every try, or
 * the face service could not be reached — sent to the manager instead, so the
 * person is not stuck at the door. Approved, the day takes this punch time.
 */
export interface FaceCheckNote {
  at: Date;
  /** Which punch the check was for. Absent on the first rows: a punch-in. */
  punchType?: 'in' | 'out';
  /** The last check's reason, e.g. not_a_match or unavailable. */
  reason: string;
  attempts: number;
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  officeName?: string;
  distanceMeters?: number;
  inside?: boolean;
}

/** The face check a punch went through on, kept with the punch. */
export interface PunchFaceCheck {
  similarity?: number;
  liveness: 'aws' | 'device' | 'server_flash' | 'server_spoof' | 'none';
  at: Date;
}

/**
 * A punch taken outside every office, kept with the day so it reads as the
 * exception it is: why the employee said they were away, where they were, and
 * how far from the nearest office.
 */
export interface OutsideLocationNote {
  /** The reason label the employee chose, as HR worded it. */
  reason: string;
  punchType: 'in' | 'out';
  at: Date;
  latitude: number;
  longitude: number;
  accuracy?: number;
  officeId?: string;
  officeName?: string;
  distanceMeters?: number;
}

/**
 * What the employee says the day should have been.
 *
 * A correction used to submit the punch times someone believed they worked,
 * which asked a manager to vouch for a clock reading nobody witnessed. Asking
 * for the day's classification instead is the judgement a manager can actually
 * make, and it is what payroll consumes.
 */
/**
 * 'wfh' and 'client_visit' are about *where* the day was worked rather than
 * what it counts as, and both are claims only the manager can settle — nobody
 * marks their own day present from outside the office. They are raised from the
 * punch screen when the location check refuses, and the day becomes a worked
 * day when, and only when, the manager approves.
 */
export type RegularizationDayType =
  | 'full_day'
  | 'half_day'
  | 'wfh'
  | 'client_visit'
  /** Retired name for a client visit; kept so older requests still read. */
  | 'office_visit'
  | 'leave';

export const REGULARIZATION_DAY_TYPES: RegularizationDayType[] = [
  'full_day',
  'half_day',
  'wfh',
  'client_visit',
  'leave',
];

export interface AttendanceRecord {
  employeeId: string;
  userId?: string;
  workDate: string;
  punchIn?: Date;
  punchOut?: Date;
  /**
   * Set when an approved correction reclassified the day. It outranks whatever
   * the punches grade to, because a manager has explicitly said what the day
   * was.
   */
  dayType?: RegularizationDayType;
  /**
   * Where each punch was taken, when the app supplied it. Kept as the device
   * reported it — coordinates, the fix's accuracy, which office it matched and
   * how far away — so a disputed day can be looked into rather than argued
   * over a yes/no that nobody can check.
   */
  punchInLocation?: PunchLocation;
  punchOutLocation?: PunchLocation;
  /**
   * Set when a punch was taken out of location and the policy marks the day
   * present anyway, or when a manager approved the out-of-location request.
   * The remark HR reads under "OOL check-ins".
   */
  outsideLocation?: OutsideLocationNote;
  /** Set when the punch-in passed a Face ID check. */
  punchInFace?: PunchFaceCheck;
  /**
   * Every swipe the attendance machine sent for this day, in order
   * (device-punch.service.ts). The punch in is the first punch of the day's
   * window and the punch out the last, so the swipes in between live only here.
   */
  machinePunches?: Date[];
  /**
   * The day's window is still open: the machine has sent swipes, and the last
   * one becomes the punch out when the window closes (`settleMachineDays`).
   * Absent on every other day, so the index over it stays tiny.
   */
  machineOutPending?: true;
  source: AttendanceSource;
  sourceKey: string;
  importedAt: Date;
  updatedAt: Date;
}

export interface AttendanceRegularization {
  _id?: ObjectId;
  userId: string;
  employeeId: string;
  /** Their manager when the request was made; empty when HR decides (no manager, or the manager had left). */
  managerUserId?: string;
  workDate: string;
  /** Absent on rows written before out-of-location requests existed: a correction. */
  kind?: RegularizationKind;
  /** Out of location only: why, and where the punch was taken. */
  outsideLocation?: OutsideLocationNote;
  /** Face check only: why the check refused, and where the punch was tried from. */
  faceCheck?: FaceCheckNote;
  /** A punch-out whose face check failed too, riding on a pending request. */
  faceCheckOut?: FaceCheckNote;
  /** Out of location: the face check the punch-in passed, carried to the day on approval. */
  punchInFace?: PunchFaceCheck;
  /** What the day should be recorded as. */
  requestedDayType?: RegularizationDayType;
  /**
   * Punch times: from corrections raised before day types, or given beside the day
   * type where the company takes them (features.correctionTimes, 18 Dec 2026).
   */
  punchIn?: Date;
  punchOut?: Date;
  note?: string;
  status: RegularizationStatus;
  managerNote?: string;
  createdAt: Date;
  decidedAt?: Date;
  decidedByUserId?: string;
  /** Whether the reporting manager or an HR admin settled it. */
  decidedByRole?: 'manager' | 'admin';
  /** Each time HR changed a decision already made (features.hrChangesDecisions), oldest first. */
  decisionChanges?: import('../services/decisionChange.service').DecisionChange[];
  /** The day's punch record just before an approval wrote to it (`exists: false` = there was none), so a changed decision can put it back. */
  dayBefore?: { exists: boolean; record?: Record<string, unknown> };
}

/** What HR can mark a day as from the employee's calendar. */
export type HrDayStatus = 'present' | 'half_day' | 'absent' | 'on_leave' | 'week_off' | 'holiday';
export const HR_DAY_STATUSES: HrDayStatus[] = ['present', 'half_day', 'absent', 'on_leave', 'week_off', 'holiday'];

/**
 * HR's word on one person's day, set from their calendar on the dashboard.
 * It outranks everything else that grades the day (punches, leave, holidays,
 * week-offs, corrections), in the org report, the employee calendar, payroll,
 * the manager's team card and the app. Removing it puts the day back to what
 * the record says.
 */
export interface AttendanceOverride {
  org: string;
  userId: string;
  /** YYYY-MM-DD, the employee's local working day. */
  workDate: string;
  status: HrDayStatus;
  note?: string;
  setByUserId: string;
  setByName?: string;
  setAt: Date;
  /**
   * An "On leave" mark (24 Nov 2026): the leave type the day comes out of, and the approved leave row
   * the mark wrote for it (so the balance drops by a day and the leave shows in their history). Absent
   * when an approved leave already covered the day. `unpaid` when the type is leave without pay: the
   * day then grades as unpaid leave, which payroll docks.
   */
  leaveType?: string;
  leaveId?: string;
  unpaid?: boolean;
  /**
   * An "On leave" mark for half the day (28 Dec 2026, HR): half a day comes out of the balance (or half a
   * day of loss of pay when the type is unpaid) and the other half's punches show with the day.
   */
  halfDay?: true;
  /**
   * A "Work from home" mark (28 Dec 2026, HR): the day is Present in every count and in payroll, and
   * the calendar says it was worked from home. Only ever with status 'present'.
   */
  wfh?: true;
  /**
   * 'register': the day as the company's own attendance register has it, loaded
   * from the register (Purshotam's plant registers, 23 Dec 2026). It is the day's
   * attendance, not a correction: pages show it as an ordinary day with its times,
   * without the HR badge. HR marking the day over it replaces the row, so the
   * field goes and the day becomes an HR mark like any other.
   */
  source?: 'register';
}

/**
 * HR taking a late or left-early mark off one day, keeping everything else the
 * punches say (present, the times). Every page reads the day through the same
 * grading (calendar, punch log, reports, payroll), so the mark goes everywhere.
 */
export interface AttendanceMarkRemoval {
  org: string;
  userId: string;
  /** YYYY-MM-DD, the employee's local working day. */
  workDate: string;
  late?: true;
  early?: true;
  setByUserId: string;
  setByName?: string;
  setAt: Date;
}

/** How long after punching in a punch-out is accepted (app punches and the face-check fallback alike). The app hides the slider until then. */
export const PUNCH_OUT_MIN_GAP_MINUTES = 30;

/**
 * A key a company's own computer sends its attendance machine's punches with
 * (services/device-punch.service.ts). It can do one thing: add punches for
 * people of its company. Only the key's SHA-256 is kept.
 */
export interface AttendanceDeviceKey {
  org: string;
  /** SHA-256 (hex) of the key; the key itself is shown once, when it is made. */
  keyHash: string;
  /** Which computer or site it is on, for whoever reads the list. */
  label: string;
  /** The machines' wall clock as an offset from UTC, e.g. "+05:30": their punches carry no zone. */
  timezone: string;
  createdAt: Date;
  revokedAt?: Date;
  /** The last call made with it: when, how many punches, how many belonged to someone here. */
  lastSeenAt?: Date;
  lastReceived?: number;
  lastMatched?: number;
  /** Machine IDs in the last call that are nobody's employee ID here (first 50). */
  lastUnknownIds?: string[];
  /** The newest punch it has ever sent. */
  lastPunchAt?: Date;
}
