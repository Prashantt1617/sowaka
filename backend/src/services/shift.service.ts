import { AsyncLocalStorage } from 'node:async_hooks';
import { ObjectId } from 'mongodb';
import { companies, shiftAssignments, shiftPolicies, shiftTemplates, users } from '../config/db';
import { requestUserFor } from './request-user';
import {
  CORRECTION_TRIGGERS,
  DayMark,
  ShiftHalfDayRules,
  DEFAULT_LEAVE_TYPES,
  DEFAULT_ORG_SHIFT_POLICY,
  LEAVE_KEY_PATTERN,
  MAX_LEAVE_TYPES,
  DEFAULT_OUTSIDE_LOCATION,
  MAX_OUTSIDE_LOCATION_REASONS,
  MAX_OUTSIDE_LOCATION_REASON_LENGTH,
  OUTSIDE_LOCATION_OUTCOMES,
  OutsideLocationOutcome,
  OutsideLocationRules,
  LeaveTypeRule,
  DEFAULT_SHIFT_POLICY,
  OrgShiftPolicy,
  ShiftCorrectionRules,
  ShiftLeaveRules,
  ShiftOvertimeRules,
  ShiftPolicyRules,
  ShiftTemplate,
  ShiftAssignment,
  ASSIGNMENT_EPOCH,
  PunchFormat,
  PUNCH_FORMATS,
  PunchMode,
  PUNCH_MODES,
  CorrectionOutcome,
  CORRECTION_OUTCOMES,
  HALF_DAY_CORRECTION_OUTCOMES,
  usesLeaveCreditRules,
  ShiftWindow, DaysPresentCredit,
} from '../models/shift.model';
import { logActivity } from './employee-activity.service';
import { correctionWindowDays } from './correction-grant';

export class ShiftError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

const MAX_NAME = 60;
const DAY_MARKS: DayMark[] = ['Absent', 'Half Day', 'Present'];
/** Retired: it duplicated the correction-allowed column. Read as Absent. */
const RETIRED_MARKS: Record<string, DayMark> = { 'Pending Regularisation': 'Absent' };
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** The caller's org. Every read and write below is scoped to it. */
export async function requireOrg(callerId: string): Promise<string> {
  // The signed-in caller's org, when this request's auth check has read it.
  const caller = requestUserFor(callerId) ?? (await users().findOne({ userId: callerId }, { projection: { _id: 0, org: 1 } }));
  if (!caller) throw new ShiftError(404, 'User not found');
  if (!caller.org) throw new ShiftError(409, 'User is not attached to a company');
  return caller.org;
}

function text(value: unknown, field: string, max: number): string {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) throw new ShiftError(400, `${field} is required`);
  if (trimmed.length > max) throw new ShiftError(400, `${field} cannot exceed ${max} characters`);
  return trimmed;
}

function time(value: unknown, field: string): string {
  const trimmed = String(value ?? '').trim();
  if (!TIME_PATTERN.test(trimmed)) throw new ShiftError(400, `${field} must be a time like 09:30`);
  return trimmed;
}

/** Hours accept a half — a 4.5h half-day threshold is ordinary. */
function hours(value: unknown, field: string, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 24) {
    throw new ShiftError(400, `${field} must be between 0 and 24 hours`);
  }
  return Math.round(parsed * 2) / 2;
}

function minutes(value: unknown, field: string, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 720) {
    throw new ShiftError(400, `${field} must be a whole number of minutes, up to 720`);
  }
  return parsed;
}

function mark(value: unknown, field: string, fallback: DayMark): DayMark {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return fallback;
  // A policy saved before the mark was retired still round-trips.
  if (RETIRED_MARKS[trimmed]) return RETIRED_MARKS[trimmed];
  if (!DAY_MARKS.includes(trimmed as DayMark)) {
    throw new ShiftError(400, `${field} must be one of: ${DAY_MARKS.join(', ')}`);
  }
  return trimmed as DayMark;
}

/** A half-day cut-off in minutes: a whole number, up to twelve hours. */
function cutoffMinutes(value: unknown, field: string, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 720) {
    throw new ShiftError(400, `${field} must be a whole number of minutes, up to 720`);
  }
  return parsed;
}

/** The four half-day rules, each defaulting to what it was. */
function halfDayRules(value: unknown, fallback: ShiftHalfDayRules): ShiftHalfDayRules {
  const source = (value ?? {}) as Record<string, unknown>;
  return {
    minHalfDayEnabled: flag(source.minHalfDayEnabled, fallback.minHalfDayEnabled),
    minFullDayEnabled: flag(source.minFullDayEnabled, fallback.minFullDayEnabled),
    lateArrivalEnabled: flag(source.lateArrivalEnabled, fallback.lateArrivalEnabled),
    lateArrivalMinutes: cutoffMinutes(source.lateArrivalMinutes, 'Late check-in cut-off', fallback.lateArrivalMinutes),
    earlyLeaveEnabled: flag(source.earlyLeaveEnabled, fallback.earlyLeaveEnabled),
    earlyLeaveMinutes: cutoffMinutes(source.earlyLeaveMinutes, 'Early check-out cut-off', fallback.earlyLeaveMinutes),
  };
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function strings(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback;
  return [...new Set(value.map((item) => String(item ?? '').trim()).filter(Boolean))];
}

/** Week of month (1-5) -> weekday indexes (0 = Mon .. 6 = Sun) that are off. */
function weeklyOff(value: unknown): Record<string, number[]> {
  const source = (value ?? {}) as Record<string, unknown>;
  const grid: Record<string, number[]> = {};
  for (const week of ['1', '2', '3', '4', '5']) {
    const days = Array.isArray(source[week]) ? (source[week] as unknown[]) : [];
    grid[week] = [
      ...new Set(
        days
          .map((day) => Number(day))
          .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6),
      ),
    ].sort((a, b) => a - b);
  }
  return grid;
}

function overtimeRules(value: unknown): ShiftOvertimeRules {
  const source = (value ?? {}) as Record<string, unknown>;
  return {
    eligible: flag(source.eligible, true),
    backdateDays: days(source.backdateDays, 'Overtime backdating window', 7),
  };
}

function correctionRules(value: unknown, fallback?: ShiftCorrectionRules): ShiftCorrectionRules {
  const source = (value ?? {}) as Record<string, unknown>;
  const triggers = strings(source.triggers, [...CORRECTION_TRIGGERS])
    .filter((trigger) => CORRECTION_TRIGGERS.includes(trigger));
  const format = String(source.punchFormat ?? '').trim();
  if (format && !PUNCH_FORMATS.includes(format as PunchFormat)) {
    throw new ShiftError(400, `Punch format must be one of: ${PUNCH_FORMATS.join(', ')}`);
  }
  const punchMode = String(source.punchMode ?? '').trim();
  if (punchMode && !PUNCH_MODES.includes(punchMode as PunchMode)) {
    throw new ShiftError(400, `Punch mode must be one of: ${PUNCH_MODES.join(', ')}`);
  }
  const absentOutcomes = strings(source.absentOutcomes, [...CORRECTION_OUTCOMES]).filter(
    (outcome) => CORRECTION_OUTCOMES.includes(outcome as CorrectionOutcome),
  ) as CorrectionOutcome[];
  return {
    triggers,
    punchFormat: (format || 'Present by default (Auto Punch)') as PunchFormat,
    punchMode: (punchMode || 'Both punches') as PunchMode,
    absentOutcomes,
    // A save that says nothing about out-of-location keeps what the policy
    // had — a template that inherited the org's rule must not fall back to
    // the default on an unrelated edit.
    outsideLocation: source.outsideLocation === undefined && fallback?.outsideLocation
      ? fallback.outsideLocation
      : outsideLocationRules(source.outsideLocation),
    approver: String(source.approver ?? 'Reporting manager').trim() || 'Reporting manager',
    managerWithoutEmployee: flag(source.managerWithoutEmployee, true),
    hrOverride: flag(source.hrOverride, true),
    skipLevel: flag(source.skipLevel, false),
    backdateDays: days(source.backdateDays, 'Backdating window', 7),
  };
}

/**
 * One leave type, validated. A type HR added arrives with a key the dashboard
 * made from its name; one without a key gets it here, the same way.
 */
function leaveType(value: unknown): LeaveTypeRule {
  const source = (value ?? {}) as Record<string, unknown>;
  const key = String(source.key ?? '').trim() || leaveKeyFrom(String(source.name ?? ''));
  if (!LEAVE_KEY_PATTERN.test(key)) {
    throw new ShiftError(400, 'A leave type key is lower-case letters, digits and underscores');
  }
  const encashment = String(source.encashment ?? 'none').trim();
  if (!['none', 'all', 'limit'].includes(encashment)) {
    throw new ShiftError(400, 'Encashment must be none, all or limit');
  }
  const resetOn = String(source.resetOn ?? 'calendar_year').trim();
  if (!['calendar_year', 'financial_year', 'monthly'].includes(resetOn)) {
    throw new ShiftError(400, 'Balance must be processed monthly, on the calendar year or on the financial year');
  }
  return {
    key,
    name: text(source.name, 'Leave type name', 40),
    // Comp-off is earned by overtime, never accrued, so it has no monthly rate.
    perMonth: key === 'comp_off' ? 0 : hours(source.perMonth, 'Leaves earned per month', 0),
    resetOn: resetOn as LeaveTypeRule['resetOn'],
    carryForwardDays: days(source.carryForwardDays, 'Carry-forward limit', 0),
    encashment: encashment as LeaveTypeRule['encashment'],
    encashLimitDays: days(source.encashLimitDays, 'Encashment limit', 0),
    advanceDays: days(source.advanceDays, 'Advance window', 30),
    allowBackdated: flag(source.allowBackdated, true),
    backdatedDays: days(source.backdatedDays, 'Backdating window', 3),
    // Leave without pay. Comp-off is a balance earned by overtime, so it can
    // never be unpaid. Written only when on, so a paid type reads as before.
    ...(key !== 'comp_off' && flag(source.unpaid, false) ? { unpaid: true } : {}),
    ...(key !== 'comp_off' ? creditFields(source, resetOn as LeaveTypeRule['resetOn']) : {}),
    ...byDaysPresentField(key, source, resetOn),
  };
}

/**
 * The rules only the `leaveCreditRules` feature allows (checked by `assertLeaveCreditRules`): an
 * exact number of days a year, the year's days given at its start, and a wait after joining. Each
 * is written only when it says something, so a type without them reads as before.
 */
function creditFields(source: Record<string, unknown>, resetOn: LeaveTypeRule['resetOn']): Partial<LeaveTypeRule> {
  const out: Partial<LeaveTypeRule> = {};
  if (source.perYear !== undefined && source.perYear !== null && source.perYear !== '') {
    const perYear = Number(source.perYear);
    if (!Number.isFinite(perYear) || perYear < 0 || perYear > 366) throw new ShiftError(400, 'Days a year must be between 0 and 366');
    out.perYear = Math.round(perYear * 100) / 100;
    // The monthly figure, for reading: the credit itself is worked out from perYear.
    out.perMonth = Math.round((out.perYear / 12) * 100) / 100;
  }
  const creditAt = String(source.creditAt ?? 'monthly').trim();
  if (!['monthly', 'year_start'].includes(creditAt)) throw new ShiftError(400, 'Leave is given every month or at the start of the year');
  if (creditAt === 'year_start') {
    if (resetOn === 'monthly') throw new ShiftError(400, 'A balance that closes every month cannot be given at the start of the year');
    out.creditAt = 'year_start';
  }
  if (source.eligibleAfterMonths !== undefined && source.eligibleAfterMonths !== null && source.eligibleAfterMonths !== '') {
    const after = Number(source.eligibleAfterMonths);
    if (!Number.isInteger(after) || after < 0 || after > 120) throw new ShiftError(400, 'Months after joining must be a whole number up to 120');
    if (after > 0) out.eligibleAfterMonths = after;
  }
  if (source.graceMonths !== undefined && source.graceMonths !== null && source.graceMonths !== '') {
    const grace = Number(source.graceMonths);
    if (!Number.isInteger(grace) || grace < 0 || grace > 11) throw new ShiftError(400, 'A year\'s days can run up to 11 months into the next year');
    if (grace > 0) {
      if (resetOn !== 'calendar_year') throw new ShiftError(400, 'Only a balance processed on the calendar year can be used into the next year');
      out.graceMonths = grace;
    }
  }
  if (out.eligibleAfterMonths) {
    const before = String(source.beforeEligible ?? 'cannot_apply').trim();
    if (!['apply', 'apply_unpaid', 'cannot_apply'].includes(before)) throw new ShiftError(400, 'Until then they can still apply, can apply unpaid, or cannot apply');
    if (before === 'apply' || before === 'apply_unpaid') out.beforeEligible = before;
  }
  return out;
}

/** A company without the `leaveCreditRules` feature cannot save those rules (403, as the dashboard hides them). */
async function assertLeaveCreditRules(org: string, leave: ShiftLeaveRules | undefined) {
  if (!leave?.types?.some(usesLeaveCreditRules)) return;
  const company = await companies().findOne({ id: org }, { projection: { _id: 0, features: 1 } });
  if (company?.features?.leaveCreditRules !== true) {
    throw new ShiftError(403, 'Giving leave at the start of the year, a set number of days a year, only after some months of service, or usable into the next year is not switched on for your company');
  }
}

/** 'Emergency Leave' -> 'emergency'; the word "leave" adds nothing to a key. */
export function leaveKeyFrom(name: string): string {
  return name
    .toLowerCase()
    .replace(/\bleaves?\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, 'l_$1')
    .slice(0, 32);
}

function leaveRules(value: unknown): ShiftLeaveRules {
  const source = (value ?? {}) as Record<string, unknown>;
  const types = Array.isArray(source.types)
    ? source.types.map(leaveType)
    : DEFAULT_LEAVE_TYPES.map((type) => ({ ...type }));
  const seen = new Set(types.map((type) => type.key));
  if (seen.size !== types.length) throw new ShiftError(400, 'Each leave type may appear once');
  if (types.length > MAX_LEAVE_TYPES) {
    throw new ShiftError(400, `A shift can have at most ${MAX_LEAVE_TYPES} leave types`);
  }
  return {
    types,
    approver: String(source.approver ?? 'Reporting manager').trim() || 'Reporting manager',
    hrOverride: flag(source.hrOverride, true),
    balanceTracked: flag(source.balanceTracked, true),
  };
}

function days(value: unknown, field: string, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 365) {
    throw new ShiftError(400, `${field} must be a whole number of days, up to 365`);
  }
  return parsed;
}

type ShiftInput = Record<string, unknown>;

/**
 * What a geotagged shift does with a punch from outside every office: the
 * outcome HR chose, and the reasons an employee may give. Reasons are HR's
 * own words, trimmed, de-duplicated, and bounded so the punch screen stays a
 * short list rather than a form.
 */
function outsideLocationRules(value: unknown): OutsideLocationRules {
  const source = (value ?? {}) as Record<string, unknown>;
  const outcome = String(source.outcome ?? DEFAULT_OUTSIDE_LOCATION.outcome).trim();
  if (!OUTSIDE_LOCATION_OUTCOMES.includes(outcome as OutsideLocationOutcome)) {
    throw new ShiftError(400, 'Out of location must either send a request or mark the employee present');
  }
  const seen = new Set<string>();
  const reasons: string[] = [];
  for (const raw of Array.isArray(source.reasons) ? source.reasons : DEFAULT_OUTSIDE_LOCATION.reasons) {
    const reason = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (!reason) continue;
    if (reason.length > MAX_OUTSIDE_LOCATION_REASON_LENGTH) {
      throw new ShiftError(400, `An out-of-location reason can be at most ${MAX_OUTSIDE_LOCATION_REASON_LENGTH} characters`);
    }
    const key = reason.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    reasons.push(reason);
  }
  if (reasons.length === 0) {
    throw new ShiftError(400, 'Give at least one reason an employee can choose when out of location');
  }
  if (reasons.length > MAX_OUTSIDE_LOCATION_REASONS) {
    throw new ShiftError(400, `List at most ${MAX_OUTSIDE_LOCATION_REASONS} out-of-location reasons`);
  }
  return { outcome: outcome as OutsideLocationOutcome, reasons };
}

/**
 * The capture settings a template may carry, or undefined to inherit the org's.
 *
 * Only what was explicitly sent is stored: an empty value means "inherit",
 * which is different from every format the list offers.
 */
function punchOverrides(input: ShiftInput): {
  punchFormat?: PunchFormat;
  punchMode?: PunchMode;
  overtimeEligible?: boolean;
} {
  const format = String(input.punchFormat ?? '').trim();
  if (format && !PUNCH_FORMATS.includes(format as PunchFormat)) {
    throw new ShiftError(400, `Punch format must be one of: ${PUNCH_FORMATS.join(', ')}`);
  }
  const mode = String(input.punchMode ?? '').trim();
  if (mode && !PUNCH_MODES.includes(mode as PunchMode)) {
    throw new ShiftError(400, `Punch mode must be one of: ${PUNCH_MODES.join(', ')}`);
  }
  // Absent or '' inherits the org; only a real boolean is an override.
  const overtime = input.overtimeEligible;
  return {
    ...(format ? { punchFormat: format as PunchFormat } : {}),
    ...(mode ? { punchMode: mode as PunchMode } : {}),
    ...(typeof overtime === 'boolean' ? { overtimeEligible: overtime } : {}),
  };
}

function objectId(value: string): ObjectId {
  if (!ObjectId.isValid(value)) throw new ShiftError(400, 'Shift ID is invalid');
  return new ObjectId(value);
}

/** A template's other working windows (day and night, or one location's own hours). */
function moreShifts(value: unknown): ShiftWindow[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ShiftError(400, 'Other shift timings must be a list');
  if (value.length > 12) throw new ShiftError(400, 'A template can have at most 12 other shift timings');
  return value.map((item, i) => {
    const source = (item ?? {}) as Record<string, unknown>;
    const startTime = time(source.startTime, `Shift timing ${i + 2} start`);
    const endTime = time(source.endTime, `Shift timing ${i + 2} end`);
    const locations = Array.isArray(source.locations)
      ? [...new Set(source.locations.map((l) => String(l ?? '').trim()).filter(Boolean))].slice(0, 50)
      : [];
    return { startTime, endTime, ...(locations.length ? { locations } : {}) };
  });
}

function byDaysPresentField(key: string, source: Record<string, unknown>, resetOn: string): Partial<LeaveTypeRule> {
  if (key === 'comp_off' || flag(source.unpaid, false)) return {};
  const by = daysPresentCredit(source.byDaysPresent);
  if (!by) return {};
  if (resetOn === 'monthly') throw new ShiftError(400, 'Leave by days present needs a yearly balance, not one that closes every month');
  if (String(source.creditAt ?? 'monthly') === 'year_start') throw new ShiftError(400, 'Leave by days present is earned month by month, so it cannot be given at the start of the year');
  return { byDaysPresent: by };
}

/** Leave earned by days present, validated: steps from 0 days up, each giving 0 to 31 days. */
function daysPresentCredit(value: unknown): DaysPresentCredit | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const source = value as Record<string, unknown>;
  const raw = Array.isArray(source.tiers) ? source.tiers : [];
  if (raw.length === 0) return undefined;
  if (raw.length > 10) throw new ShiftError(400, 'Leave by days present can have at most 10 steps');
  const tiers = raw.map((t) => {
    const row = (t ?? {}) as Record<string, unknown>;
    const fromDays = Number(row.fromDays);
    const days = Number(row.days);
    if (!Number.isFinite(fromDays) || fromDays < 0 || fromDays > 31) throw new ShiftError(400, 'Days present for a step must be from 0 to 31');
    if (!Number.isFinite(days) || days < 0 || days > 31) throw new ShiftError(400, 'Leave for a step must be from 0 to 31 days');
    return { fromDays: Math.round(fromDays * 2) / 2, days: Math.round(days * 100) / 100 };
  }).sort((a, b) => a.fromDays - b.fromDays);
  if (tiers[0].fromDays !== 0) tiers.unshift({ fromDays: 0, days: 0 });
  if (new Set(tiers.map((t) => t.fromDays)).size !== tiers.length) throw new ShiftError(400, 'Two steps start at the same days present');
  const locations = Array.isArray(source.locations)
    ? [...new Set(source.locations.map((l) => String(l ?? '').trim()).filter(Boolean))].slice(0, 50)
    : [];
  return { locations, tiers };
}

/** Every rule a template can override, validated the same way the org policy is. */
function toPolicyRules(input: Record<string, unknown>, fallback: ShiftPolicyRules): ShiftPolicyRules {
  const has = (key: string) => Object.prototype.hasOwnProperty.call(input, key);
  const minHalfDayHours = has('minHalfDayHours')
    ? hours(input.minHalfDayHours, 'Min hours for half day', fallback.minHalfDayHours)
    : fallback.minHalfDayHours;
  const minFullDayHours = has('minFullDayHours')
    ? hours(input.minFullDayHours, 'Min hours for full day', fallback.minFullDayHours)
    : fallback.minFullDayHours;
  if (minFullDayHours < minHalfDayHours) {
    throw new ShiftError(400, 'Min hours for a full day cannot be less than for a half day');
  }
  return {
    startTime: has('startTime') ? time(input.startTime, 'Shift start time') : fallback.startTime,
    endTime: has('endTime') ? time(input.endTime, 'Shift end time') : fallback.endTime,
    moreShifts: has('moreShifts') ? moreShifts(input.moreShifts) : fallback.moreShifts ?? [],
    halfDay: has('halfDay') ? halfDayRules(input.halfDay, fallback.halfDay) : fallback.halfDay,
    minHalfDayHours,
    minFullDayHours,
    lateMarkingEnabled: has('lateMarkingEnabled') ? flag(input.lateMarkingEnabled, fallback.lateMarkingEnabled ?? true) : fallback.lateMarkingEnabled ?? true,
    lateGraceMinutes: has('lateGraceMinutes') ? minutes(input.lateGraceMinutes, 'Late grace', fallback.lateGraceMinutes) : fallback.lateGraceMinutes,
    earlyMarkingEnabled: has('earlyMarkingEnabled') ? flag(input.earlyMarkingEnabled, fallback.earlyMarkingEnabled ?? true) : fallback.earlyMarkingEnabled ?? true,
    earlyOutGraceMinutes: has('earlyOutGraceMinutes') ? minutes(input.earlyOutGraceMinutes, 'Early-out grace', fallback.earlyOutGraceMinutes) : fallback.earlyOutGraceMinutes,
    missingPunchIn: has('missingPunchIn') ? mark(input.missingPunchIn, 'Punch-in missing', fallback.missingPunchIn) : fallback.missingPunchIn,
    missingPunchOut: has('missingPunchOut') ? mark(input.missingPunchOut, 'Punch-out missing', fallback.missingPunchOut) : fallback.missingPunchOut,
    missingBoth: has('missingBoth') ? mark(input.missingBoth, 'Both punches missing', fallback.missingBoth) : fallback.missingBoth,
    weeklyOff: has('weeklyOff') ? weeklyOff(input.weeklyOff) : fallback.weeklyOff,
    overtime: has('overtime') ? overtimeRules(input.overtime) : fallback.overtime,
    correction: has('correction') ? correctionRules(input.correction, fallback.correction) : fallback.correction,
    leave: has('leave') ? leaveRules(input.leave) : fallback.leave,
  };
}

/**
 * `fallback` covers templates written before a template carried a policy of its
 * own: they read as the org policy rather than as an undefined one, which is
 * what a client would otherwise have to guess at.
 */
/** A template saved before the four half-day rules existed reads with the defaults filled in. */
function withHalfDayRules(policy: ShiftPolicyRules): ShiftPolicyRules {
  return { ...policy, halfDay: { ...DEFAULT_ORG_SHIFT_POLICY.halfDay, ...(policy.halfDay ?? {}) } };
}

function shiftView(doc: ShiftTemplate & { _id?: ObjectId }, fallback?: ShiftPolicyRules, defaultedCount = 0) {
  return {
    id: doc._id!.toHexString(),
    name: doc.name,
    active: doc.active,
    policy: withHalfDayRules(doc.policy ?? fallback ?? { ...DEFAULT_ORG_SHIFT_POLICY }),
    // Empty string rather than absent: the dashboard shows it as "inherit".
    punchFormat: doc.punchFormat ?? '',
    punchMode: doc.punchMode ?? '',
    // null rather than absent: the dashboard shows it as "same as the org".
    overtimeEligible: doc.overtimeEligible ?? null,
    isDefault: doc.isDefault === true,
    assignedUserIds: doc.assignedUserIds ?? [],
    assignedCount: (doc.assignedUserIds ?? []).length,
    // People who follow this template without being assigned to it: everyone
    // in the org who is on no template at all follows the default. Zero on
    // every other template, so the dashboard can add it to the count.
    defaultedCount: doc.isDefault === true ? defaultedCount : 0,
    createdAt: doc.createdAt?.toISOString(),
    updatedAt: doc.updatedAt?.toISOString(),
  };
}

// ------------------------------------------------------------------ HR admin

export async function listShifts(callerId: string) {
  const org = await requireOrg(callerId);
  // The roster for the default's headcount does not depend on the templates,
  // so all three are read together.
  const [docs, orgPolicy, people] = await Promise.all([
    shiftTemplates().find({ org, deletedAt: { $exists: false } }).sort({ name: 1 }).toArray(),
    getOrgShiftPolicy(org),
    workingPeople(org),
  ]);
  const unassigned = unassignedCount(docs, people);
  return docs.map((doc) => shiftView(doc, orgPolicy, unassigned));
}

/**
 * How many working people in the org are on no template — the ones the
 * default template covers. Offboarded and terminated staff are not counted:
 * they are not on any shift any more. Hidden accounts (support logins) are not
 * staff either, and the template's member list leaves them out, so the count
 * does too (15 Dec 2026: General said 18 while its list showed 17).
 */
function workingPeople(org: string) {
  return users()
    .find({ org, lifecycleStatus: { $nin: ['offboarded', 'terminated'] }, hiddenFromDirectory: { $ne: true } }, { projection: { userId: 1 } })
    .toArray();
}

/**
 * How many people each live template covers, as Shift Templates shows it: the
 * people assigned to it, plus, on the Default, everyone working on no active
 * template. Suwi reads the same numbers (15 Dec 2026: it counted only the
 * assigned, so the Default looked empty and was offered for deletion).
 */
export async function templateHeadcounts(org: string): Promise<Map<string, { assigned: number; following: number; total: number }>> {
  const [docs, people] = await Promise.all([
    shiftTemplates().find({ org, deletedAt: { $exists: false } }, { projection: { _id: 1, isDefault: 1, active: 1, assignedUserIds: 1 } }).toArray(),
    workingPeople(org),
  ]);
  const unassigned = unassignedCount(docs as ShiftTemplate[], people);
  return new Map(docs.map((doc) => {
    const assigned = (doc.assignedUserIds ?? []).length;
    const following = doc.isDefault === true ? unassigned : 0;
    return [String(doc._id), { assigned, following, total: assigned + following }];
  }));
}

function unassignedCount(docs: ShiftTemplate[], people: { userId: string }[]): number {
  // An inactive template holds nobody: its people follow the default, as
  // policyForUser resolves them.
  const assigned = new Set(docs.filter((doc) => doc.active).flatMap((doc) => doc.assignedUserIds ?? []));
  return people.filter((person) => !assigned.has(person.userId)).length;
}

/**
 * A new template starts as a copy of the org policy, so the form opens on
 * something real. Anything the caller sends overrides that copy; anything it
 * omits keeps the org's current value.
 */
// Anyone caching a template, an assignment or the default shift subscribes
// here and is told which org changed. The report keeps a five-minute setup
// cache, and an edit HR makes has to show on the very next refresh, not five
// minutes later. Listeners come from modules that import this one, so this
// is the only direction the dependency can run.
type SetupListener = (org: string) => void;
const setupListeners = new Set<SetupListener>();
export function onShiftSetupChanged(listener: SetupListener): void {
  setupListeners.add(listener);
}
function shiftSetupChanged(org: string): void {
  for (const listener of setupListeners) listener(org);
}

/**
 * Names are unique per org across deleted templates too (the index says so),
 * because a retired template still grades the days it covered. Said plainly
 * rather than surfacing as a duplicate-key 500.
 */
async function requireNameFree(org: string, name: string, exceptId?: ObjectId) {
  const clash = await shiftTemplates().findOne(
    exceptId ? { org, name, _id: { $ne: exceptId } } : { org, name },
  );
  if (!clash) return;
  throw new ShiftError(
    409,
    clash.deletedAt
      ? 'A deleted shift still holds that name. Choose a different name.'
      : 'A shift with that name already exists',
  );
}

export async function createShift(callerId: string, input: ShiftInput) {
  const org = await requireOrg(callerId);
  shiftSetupChanged(org);
  const name = text(input.name, 'Shift name', MAX_NAME);
  await requireNameFree(org, name);
  // A new template starts from the org's default template — the shift everyone
  // is on unless assigned elsewhere. The org policy document only answers when
  // an org has no default yet.
  const base = (await defaultTemplateFor(org))?.policy ?? (await getOrgShiftPolicy(org));
  const policy = toPolicyRules((input.policy ?? {}) as Record<string, unknown>, base);
  await assertLeaveCreditRules(org, policy.leave);
  const now = new Date();
  const document: Omit<ShiftTemplate, '_id'> = {
    org, name, active: flag(input.active, true), policy, assignedUserIds: [],
    ...punchOverrides(input),
    createdAt: now, updatedAt: now,
  };
  const result = await shiftTemplates().insertOne(document);
  shiftSetupChanged(org);
  return shiftView({ ...document, _id: result.insertedId });
}

/** Edits land on the template alone — the org policy is a different document. */
export async function updateShift(callerId: string, shiftId: string, input: ShiftInput) {
  const org = await requireOrg(callerId);
  shiftSetupChanged(org);
  const _id = objectId(shiftId);
  const current = await shiftTemplates().findOne({ _id, org, deletedAt: { $exists: false } });
  if (!current) throw new ShiftError(404, 'Shift not found');
  const name = text(input.name, 'Shift name', MAX_NAME);
  await requireNameFree(org, name, _id);
  // A template saved before templates carried a policy edits from the org's.
  const base = current.policy ?? (await getOrgShiftPolicy(org));
  const policy = toPolicyRules((input.policy ?? {}) as Record<string, unknown>, base);
  await assertLeaveCreditRules(org, policy.leave);
  const overrides = punchOverrides(input);
  // Whatever was not sent is cleared, which is how HR puts these people back
  // on the org's answer. Listed one by one rather than counted, so adding an
  // override later cannot silently stop the others being clearable.
  const cleared: Record<string, ''> = {};
  if (!overrides.punchFormat) cleared.punchFormat = '';
  if (!overrides.punchMode) cleared.punchMode = '';
  if (!('overtimeEligible' in overrides)) cleared.overtimeEligible = '';
  const updated = await shiftTemplates().findOneAndUpdate(
    { _id, org },
    {
      $set: { name, active: flag(input.active, current.active), policy, updatedAt: new Date(), ...overrides },
      ...(Object.keys(cleared).length ? { $unset: cleared as never } : {}),
    },
    { returnDocument: 'after' },
  );
  if (!updated) throw new ShiftError(404, 'Shift not found');
  shiftSetupChanged(org);
  return shiftView(updated);
}

export async function deleteShift(callerId: string, shiftId: string) {
  const org = await requireOrg(callerId);
  shiftSetupChanged(org);
  const _id = objectId(shiftId);
  const doc = await shiftTemplates().findOne({ _id, org, deletedAt: { $exists: false } });
  if (!doc) throw new ShiftError(404, 'Shift not found');
  // Deleting a template silently moves everyone on it back to the default,
  // which is a change to how their days are graded — so it has to be deliberate.
  if ((doc.assignedUserIds ?? []).length > 0) {
    throw new ShiftError(
      409,
      `${doc.assignedUserIds.length} employee(s) are on this shift. Unassign them before deleting it.`,
    );
  }
  // Retired, not removed: the days it covered stay graded by it. Deleting the
  // default used to hand all of history to whichever template took over.
  await shiftTemplates().updateOne(
    { _id, org },
    { $set: { active: false, isDefault: false, deletedAt: new Date(), updatedAt: new Date() } },
  );
  // The default is what everyone unassigned follows, so it cannot simply
  // vanish: the oldest remaining active template takes over. With nothing
  // left, the org's policy document is the floor until a template is made.
  if (!doc.isDefault) return { newDefault: null };
  const live = { org, deletedAt: { $exists: false } };
  const successor = await shiftTemplates().findOne({ ...live, active: true }, { sort: { createdAt: 1 } })
    ?? await shiftTemplates().findOne(live, { sort: { createdAt: 1 } });
  if (!successor) return { newDefault: null };
  await shiftTemplates().updateOne({ _id: successor._id }, { $set: { isDefault: true, updatedAt: new Date() } });
  shiftSetupChanged(org);
  return { newDefault: successor.name };
}

// ------------------------------------------------------------- assignment

const FACETS = ['locations', 'designations', 'departments', 'managerUserIds'] as const;

function facet(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => String(item ?? '').trim()).filter(Boolean))];
}

/**
 * Who a set of targeting rules selects, and which template each of them is on
 * today — so HR can see whose shift they are about to change before doing it.
 */
export async function resolveShiftAudience(callerId: string, input: Record<string, unknown>) {
  const org = await requireOrg(callerId);
  const rules = Object.fromEntries(FACETS.map((key) => [key, facet(input[key])]));
  // The roster (without profile photos) and the templates, read together.
  const [roster, templates] = await Promise.all([
    users().find({ org }, { projection: { profilePhotoUrl: 0 } }).sort({ name: 1 }).toArray(),
    shiftTemplates().find({ org }).toArray(),
  ]);
  const matched = roster.filter((u) => {
    if (rules.locations.length && !rules.locations.includes(u.location ?? '')) return false;
    if (rules.designations.length && !rules.designations.includes(u.designation ?? '')) return false;
    if (rules.departments.length && !rules.departments.includes(u.department ?? '')) return false;
    if (rules.managerUserIds.length && !rules.managerUserIds.includes(u.managerUserId ?? '')) return false;
    return true;
  });

  const currentByUser = new Map<string, { id: string; name: string }>();
  for (const template of templates) {
    for (const userId of template.assignedUserIds ?? []) {
      currentByUser.set(userId, { id: template._id!.toHexString(), name: template.name });
    }
  }
  const nameById = new Map(roster.map((u) => [u.userId, u.name]));

  return {
    rules,
    members: matched.map((u) => ({
      userId: u.userId,
      name: u.name,
      employeeId: u.employeeId ?? '',
      department: u.department ?? '',
      designation: u.designation ?? '',
      location: u.location ?? '',
      managerName: u.managerUserId ? nameById.get(u.managerUserId) ?? '' : '',
      // Present only when this person is already on a template — the ones whose
      // shift would actually be replaced.
      currentShift: currentByUser.get(u.userId) ?? null,
    })),
  };
}

/**
 * Puts people on a template. An employee follows at most one, so this removes
 * them from any other first — assigning is a move, not an addition.
 */
export async function assignShiftToUsers(callerId: string, shiftId: string, userIds: unknown) {
  const org = await requireOrg(callerId);
  shiftSetupChanged(org);
  const _id = objectId(shiftId);
  const template = await shiftTemplates().findOne({ _id, org, deletedAt: { $exists: false } });
  if (!template) throw new ShiftError(404, 'Shift not found');
  const ids = facet(userIds);
  if (!ids.length) throw new ShiftError(400, 'Select at least one employee');
  const known = await users().find({ org, userId: { $in: ids } }).project<{ userId: string }>({ userId: 1 }).toArray();
  const valid = known.map((u) => u.userId);
  if (valid.length !== ids.length) {
    throw new ShiftError(400, 'Some of those employees are not in this organisation');
  }
  // What each of them is on right now, captured before the move so their
  // history keeps it.
  const before = await shiftTemplates()
    .find({ org, assignedUserIds: { $in: valid } })
    .project<{ _id: ObjectId; name: string; assignedUserIds: string[] }>({ assignedUserIds: 1, name: 1 })
    .toArray();
  const currentOf = new Map<string, ObjectId>();
  const currentName = new Map<string, string>();
  for (const row of before) {
    for (const userId of row.assignedUserIds ?? []) {
      currentOf.set(userId, row._id);
      currentName.set(userId, row.name);
    }
  }

  await shiftTemplates().updateMany(
    { org, _id: { $ne: _id } },
    { $pull: { assignedUserIds: { $in: valid } } } as never,
  );
  const updated = await shiftTemplates().findOneAndUpdate(
    { _id, org },
    { $addToSet: { assignedUserIds: { $each: valid } }, $set: { updatedAt: new Date() } } as never,
    { returnDocument: 'after' },
  );
  // The move itself starts tomorrow; today was worked under the old shift.
  let effectiveFrom = '';
  const moved: string[] = [];
  for (const userId of valid) {
    if (currentOf.get(userId)?.equals(_id)) continue; // already on it
    effectiveFrom = await recordAssignmentChange(
      org, userId, _id, callerId, currentOf.get(userId) ?? null,
    );
    moved.push(userId);
  }
  shiftSetupChanged(org);
  if (moved.length) {
    const fallback = moved.some((id) => !currentName.has(id)) ? (await defaultTemplateFor(org))?.name ?? 'the Default' : '';
    void logActivity(...moved.map((userId) => ({
      org, userId, byUserId: callerId, kind: 'shift' as const, title: `Moved to ${template.name}`, effectiveFrom,
      changes: [{ field: 'shift', label: 'Shift', from: currentName.get(userId) ?? fallback, to: template.name }],
    })));
  }
  return { ...shiftView(updated!), effectiveFrom: effectiveFrom || undefined };
}

/** Takes people off a template, returning them to the org policy. */
export async function unassignShiftUsers(callerId: string, shiftId: string, userIds: unknown) {
  const org = await requireOrg(callerId);
  shiftSetupChanged(org);
  const _id = objectId(shiftId);
  const ids = facet(userIds);
  const before = await shiftTemplates().findOne({ _id, org, deletedAt: { $exists: false } });
  if (!before) throw new ShiftError(404, 'Shift not found');
  const updated = await shiftTemplates().findOneAndUpdate(
    { _id, org },
    { $pull: { assignedUserIds: { $in: ids } }, $set: { updatedAt: new Date() } } as never,
    { returnDocument: 'after' },
  );
  if (!updated) throw new ShiftError(404, 'Shift not found');
  // Back to the org policy, from tomorrow.
  let effectiveFrom = '';
  const moved: string[] = [];
  for (const userId of ids) {
    if (!(before.assignedUserIds ?? []).includes(userId)) continue;
    effectiveFrom = await recordAssignmentChange(org, userId, null, callerId, _id);
    moved.push(userId);
  }
  shiftSetupChanged(org);
  if (moved.length) {
    const back = (await defaultTemplateFor(org))?.name ?? 'the Default';
    void logActivity(...moved.map((userId) => ({
      org, userId, byUserId: callerId, kind: 'shift' as const, title: `Moved back to ${back}`, effectiveFrom,
      changes: [{ field: 'shift', label: 'Shift', from: before.name, to: back }],
    })));
  }
  return { ...shiftView(updated), effectiveFrom: effectiveFrom || undefined };
}

/** The template everyone not assigned elsewhere follows. */
export async function defaultTemplateFor(org: string) {
  return shiftTemplates().findOne({ org, active: true, isDefault: true, deletedAt: { $exists: false } });
}

/** Makes one template the org's default, and no other. */
export async function setDefaultShift(callerId: string, shiftId: string) {
  const org = await requireOrg(callerId);
  shiftSetupChanged(org);
  const _id = objectId(shiftId);
  const doc = await shiftTemplates().findOne({ _id, org, deletedAt: { $exists: false } });
  if (!doc) throw new ShiftError(404, 'Shift not found');
  if (!doc.active) throw new ShiftError(409, 'An inactive template cannot be the default');
  await shiftTemplates().updateMany({ org, _id: { $ne: _id }, isDefault: true }, { $set: { isDefault: false, updatedAt: new Date() } });
  const updated = await shiftTemplates().findOneAndUpdate({ _id, org }, { $set: { isDefault: true, updatedAt: new Date() } }, { returnDocument: 'after' });
  shiftSetupChanged(org);
  const docs = await shiftTemplates().find({ org, deletedAt: { $exists: false } }).toArray();
  return shiftView(updated!, undefined, unassignedCount(docs, await workingPeople(org)));
}

// -------------------------------------------------- the org-wide shift policy

/**
 * The org's policy, or the documented defaults if it has never been saved.
 * Every tab under Shifts › Policies reads and writes this one document.
 */
export async function getOrgShiftPolicy(org: string): Promise<Omit<OrgShiftPolicy, 'org' | '_id'>> {
  const doc = await shiftPolicies().findOne({ org });
  if (!doc) return { ...DEFAULT_ORG_SHIFT_POLICY, updatedAt: new Date(0) };
  // Merged over the defaults so a policy saved before a field existed still
  // answers for it, rather than handing the app an undefined threshold.
  const asMark = (value: unknown, fallback: DayMark): DayMark => {
    const trimmed = String(value ?? '').trim();
    if (RETIRED_MARKS[trimmed]) return RETIRED_MARKS[trimmed];
    return DAY_MARKS.includes(trimmed as DayMark) ? (trimmed as DayMark) : fallback;
  };
  return {
    ...DEFAULT_ORG_SHIFT_POLICY,
    ...doc,
    missingPunchIn: asMark(doc.missingPunchIn, DEFAULT_ORG_SHIFT_POLICY.missingPunchIn),
    missingPunchOut: asMark(doc.missingPunchOut, DEFAULT_ORG_SHIFT_POLICY.missingPunchOut),
    missingBoth: asMark(doc.missingBoth, DEFAULT_ORG_SHIFT_POLICY.missingBoth),
    overtime: { ...DEFAULT_ORG_SHIFT_POLICY.overtime, ...(doc.overtime ?? {}) },
    correction: {
      ...DEFAULT_ORG_SHIFT_POLICY.correction,
      ...(doc.correction ?? {}),
      outsideLocation: doc.correction?.outsideLocation ?? DEFAULT_ORG_SHIFT_POLICY.correction.outsideLocation,
    },
    halfDay: { ...DEFAULT_ORG_SHIFT_POLICY.halfDay, ...(doc.halfDay ?? {}) },
    leave: {
      ...DEFAULT_ORG_SHIFT_POLICY.leave,
      ...(doc.leave ?? {}),
      types: doc.leave?.types ?? DEFAULT_ORG_SHIFT_POLICY.leave.types,
    },
  };
}

export async function readOrgShiftPolicy(callerId: string) {
  return getOrgShiftPolicy(await requireOrg(callerId));
}

/**
 * Saves one tab's worth of the policy.
 *
 * Each policy tab has its own Save button, so a patch carries only the fields
 * that tab owns; anything absent keeps the value it already had. Validation
 * runs over what was actually sent.
 */
export async function saveOrgShiftPolicy(callerId: string, input: ShiftInput) {
  const org = await requireOrg(callerId);
  const current = await getOrgShiftPolicy(org);
  const has = (key: string) => Object.prototype.hasOwnProperty.call(input, key);

  const minHalfDayHours = has('minHalfDayHours')
    ? hours(input.minHalfDayHours, 'Min hours for half day', current.minHalfDayHours)
    : current.minHalfDayHours;
  const minFullDayHours = has('minFullDayHours')
    ? hours(input.minFullDayHours, 'Min hours for full day', current.minFullDayHours)
    : current.minFullDayHours;
  if (minFullDayHours < minHalfDayHours) {
    throw new ShiftError(400, 'Min hours for a full day cannot be less than for a half day');
  }

  const next: Omit<OrgShiftPolicy, '_id' | 'org'> = {
    startTime: has('startTime') ? time(input.startTime, 'Shift start time') : current.startTime,
    endTime: has('endTime') ? time(input.endTime, 'Shift end time') : current.endTime,
    missingPunchIn: has('missingPunchIn') ? mark(input.missingPunchIn, 'Punch-in missing', current.missingPunchIn) : current.missingPunchIn,
    missingPunchOut: has('missingPunchOut') ? mark(input.missingPunchOut, 'Punch-out missing', current.missingPunchOut) : current.missingPunchOut,
    missingBoth: has('missingBoth') ? mark(input.missingBoth, 'Both punches missing', current.missingBoth) : current.missingBoth,
    weeklyOff: has('weeklyOff') ? weeklyOff(input.weeklyOff) : current.weeklyOff,
    halfDay: has('halfDay') ? halfDayRules(input.halfDay, current.halfDay) : current.halfDay,
    minHalfDayHours,
    minFullDayHours,
    lateMarkingEnabled: has('lateMarkingEnabled') ? flag(input.lateMarkingEnabled, current.lateMarkingEnabled ?? true) : current.lateMarkingEnabled ?? true,
    lateGraceMinutes: has('lateGraceMinutes') ? minutes(input.lateGraceMinutes, 'Late grace', current.lateGraceMinutes) : current.lateGraceMinutes,
    earlyMarkingEnabled: has('earlyMarkingEnabled') ? flag(input.earlyMarkingEnabled, current.earlyMarkingEnabled ?? true) : current.earlyMarkingEnabled ?? true,
    earlyOutGraceMinutes: has('earlyOutGraceMinutes') ? minutes(input.earlyOutGraceMinutes, 'Early-out grace', current.earlyOutGraceMinutes) : current.earlyOutGraceMinutes,
    overtime: has('overtime') ? overtimeRules(input.overtime) : current.overtime,
    correction: has('correction') ? correctionRules(input.correction, current.correction) : current.correction,
    leave: has('leave') ? leaveRules(input.leave) : current.leave,
    updatedAt: new Date(),
    updatedByUserId: callerId,
  };

  await assertLeaveCreditRules(org, next.leave);
  await shiftPolicies().updateOne({ org }, { $set: { org, ...next } }, { upsert: true });
  return next;
}

// ------------------------------------------------------------- what the app reads

export type ShiftPolicyView = {
  name: string;
  startTime: string;
  endTime: string;
  /** Week of the month ("1".."5") -> weekday indexes off, 0 = Mon .. 6 = Sun. */
  weeklyOff: Record<string, number[]>;
  /** The half-day rules in force, each on or off. */
  halfDay: ShiftHalfDayRules;
  minHalfDayHours: number;
  minFullDayHours: number;
  /** Whether anyone on this shift is marked late or early at all. */
  lateMarkingEnabled: boolean;
  lateGraceMinutes: number;
  earlyMarkingEnabled: boolean;
  earlyOutGraceMinutes: number;
  /**
   * What a day with a punch missing is recorded as. HR sets these under
   * Shifts › Attendance correction, and the app grades against them rather
   * than treating every incomplete day as needing a correction.
   */
  missingPunchIn: DayMark;
  missingPunchOut: DayMark;
  missingBoth: DayMark;
  /** How far back an overtime claim may reach, in days. */
  overtimeBackdateDays: number;
  /** Whether these people may claim overtime at all. */
  overtimeEligible: boolean;
  /**
   * The application window for each leave type, so the app can bound its date
   * picker instead of letting someone fill a form the server will refuse.
   */
  leaveTypes: {
    key: string;
    name: string;
    advanceDays: number;
    allowBackdated: boolean;
    backdatedDays: number;
    /** Leave without pay: no balance to show or check, and every day of it is loss of pay. */
    unpaid: boolean;
  }[];
  /**
   * Whether this employee has a leave balance. With it off they are on
   * unlimited leave: no type to choose, no days to count down.
   */
  leaveBalanceTracked: boolean;
  /**
   * What a regularisation may be raised against, so the app can grey out the
   * button on a day HR does not allow one for, rather than letting someone
   * fill a form the server will refuse.
   */
  correction: {
    /** Which of the four day outcomes can be corrected. */
    triggers: string[];
    /** How far back a correction may reach, in days. */
    backdateDays: number;
    punchFormat: string;
    /** Whether this employee's day is built from one punch or two. */
    punchMode: string;
    /** What an absent day may be corrected to, as HR configured it. */
    absentOutcomes: string[];
    /** Fixed: a half day can only be disputed as a full day. */
    halfDayOutcomes: string[];
    /**
     * On a geotagged shift: what a punch from outside every office leads to,
     * and the reasons the employee is offered. The app shows these as HR
     * wrote them, so a change here needs no release.
     */
    outsideLocation: OutsideLocationRules;
  };
};

/**
 * What the app grades this employee's day against — their template's policy if
 * they are on one, otherwise the org policy.
 */
export async function shiftPolicyFor(userId: string): Promise<ShiftPolicyView> {
  const [policy, person] = await Promise.all([
    policyForUser(userId),
    users().findOne({ userId }, { projection: { _id: 0, correctionGrant: 1 } }),
  ]);
  const view = shiftPolicyViewOf(policy);
  // A temporary grant reaches further back than the shift does: the app reads its window from here.
  if (person?.correctionGrant) {
    view.correction.backdateDays = correctionWindowDays(view.correction.backdateDays, person.correctionGrant, todayIso());
  }
  return view;
}

/** The app's view of a policy already resolved — by `policyForUser` or in a batch. */
export function shiftPolicyViewOf(policy: ResolvedShiftPolicy): ShiftPolicyView {
  return {
    name: policy.shiftName ?? DEFAULT_SHIFT_POLICY.name,
    startTime: policy.startTime,
    endTime: policy.endTime,
    halfDay: policy.halfDay,
    minHalfDayHours: policy.minHalfDayHours,
    minFullDayHours: policy.minFullDayHours,
    lateMarkingEnabled: policy.lateMarkingEnabled ?? true,
    lateGraceMinutes: policy.lateGraceMinutes,
    earlyMarkingEnabled: policy.earlyMarkingEnabled ?? true,
    earlyOutGraceMinutes: policy.earlyOutGraceMinutes,
    weeklyOff: policy.weeklyOff,
    missingPunchIn: policy.missingPunchIn,
    missingPunchOut: policy.missingPunchOut,
    missingBoth: policy.missingBoth,
    overtimeBackdateDays: policy.overtime.backdateDays,
    // Whether this shift may claim at all — their template's answer, or the org's.
    overtimeEligible: policy.overtime.eligible ?? true,
    // The types this employee may apply for, as HR has them configured.
    leaveTypes: policy.leave.types
      .map((type) => ({
        key: type.key,
        name: type.name,
        advanceDays: type.advanceDays,
        allowBackdated: type.allowBackdated,
        backdatedDays: type.backdatedDays,
        unpaid: type.unpaid === true,
      })),
    leaveBalanceTracked: policy.leave.balanceTracked ?? true,
    correction: {
      triggers: policy.correction.triggers,
      backdateDays: policy.correction.backdateDays,
      punchFormat: policy.correction.punchFormat,
      punchMode: policy.correction.punchMode ?? 'Both punches',
      // What the employee may ask for on each kind of day. A half day has one
      // possible outcome and it is not HR's to change, so the app is told it
      // here rather than deriving it.
      absentOutcomes: policy.correction.absentOutcomes ?? [...CORRECTION_OUTCOMES],
      halfDayOutcomes: [...HALF_DAY_CORRECTION_OUTCOMES],
      outsideLocation: policy.correction.outsideLocation ?? DEFAULT_OUTSIDE_LOCATION,
    },
  };
}

/**
 * Whether a date is a weekly off, per the grid HR set under Shifts › Policies.
 *
 * The grid is per week of the month, so the 2nd Saturday can be off while the
 * 1st is not. Weeks are counted from the 1st in blocks of seven; a 5th block
 * covers the tail of a long month. Weekday indexes are 0 = Mon .. 6 = Sun,
 * which is the order the dashboard's grid is drawn in.
 */
export function isWeekOffDay(date: Date, weeklyOff: Record<string, number[]>): boolean {
  const week = Math.min(5, Math.floor((date.getUTCDate() - 1) / 7) + 1);
  const weekday = (date.getUTCDay() + 6) % 7;
  return (weeklyOff?.[String(week)] ?? []).includes(weekday);
}

/** Today where the offices are, as 'YYYY-MM-DD'. */
export function todayIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

/** The day after a given local date. Assignments start here, never today. */
export function nextDayIso(date: string): string {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

/**
 * Which template covered an employee on a given date.
 *
 * Returns the template id, null when the org policy covered them, or
 * 'no-history' for someone who has never been reassigned — those predate the
 * timeline, so the caller falls back to the template they are on now, which is
 * exactly how they have always been graded.
 */
async function assignedTemplateOn(userId: string, date: string): Promise<ObjectId | null | 'no-history'> {
  const row = await shiftAssignments()
    .find({ userId, effectiveFrom: { $lte: date } })
    .sort({ effectiveFrom: -1, createdAt: -1 })
    .limit(1)
    .next();
  if (!row) return 'no-history';
  return row.templateId ?? null;
}

/**
 * Writes down a move, so the days already worked keep the policy they were
 * worked under.
 *
 * Two rows may go in: the first time someone is moved we also record what they
 * were on beforehand, dated back far enough to cover all their history. The
 * move itself starts tomorrow — a day that is already underway was worked under
 * the old shift, and re-marking it retroactively is the thing this prevents.
 */
export async function recordAssignmentChange(
  org: string,
  userId: string,
  templateId: ObjectId | null,
  callerId: string,
  currentTemplateId: ObjectId | null,
) {
  const now = new Date();
  const existing = await shiftAssignments().countDocuments({ userId }, { limit: 1 });
  if (existing === 0) {
    // Pinned to the template that covered them, which for someone never
    // assigned is the default as it stands today — so a later change of
    // default, or its deletion, cannot re-read their past.
    const before = currentTemplateId ?? (await defaultTemplateFor(org))?._id ?? null;
    await shiftAssignments().insertOne({
      org, userId, templateId: before, effectiveFrom: ASSIGNMENT_EPOCH,
      createdAt: now, createdByUserId: callerId,
    });
  }
  const effectiveFrom = nextDayIso(todayIso());
  // Moved twice before it starts? The last word wins rather than stacking two
  // rows that both claim the same day.
  await shiftAssignments().updateOne(
    { userId, effectiveFrom },
    { $set: { org, templateId, createdAt: now, createdByUserId: callerId } },
    { upsert: true },
  );
  return effectiveFrom;
}

/**
 * The policy that actually governs one employee.
 *
 * A template assigned to them overrides the org policy wholesale; everyone else
 * follows the org policy. This is the only place that decision is made, so the
 * app, leave counting, overtime and approvals cannot disagree about it.
 */
export async function policyForUser(
  userId: string,
  /** Grade as of this local date. Defaults to today. */
  asOf: string = todayIso(),
): Promise<ShiftPolicyRules & { shiftName: string | null }> {
  const memo = policyMemo.getStore();
  if (!memo) return resolvePolicyForUser(userId, asOf);
  return memoOnce(memo, `${userId}|${asOf}`, () => resolvePolicyForUser(userId, asOf));
}

/** Inside a memo scope: `read()` once per key, shared by everyone in the scope (a failure is not kept). */
function memoOnce<T>(memo: Map<string, Promise<unknown>>, key: string, read: () => Promise<T>): Promise<T> {
  let found = memo.get(key) as Promise<T> | undefined;
  if (!found) {
    found = read();
    memo.set(key, found);
    found.catch(() => memo.delete(key));
  }
  return found;
}

/**
 * One read-only computation in which a person's policy is looked up once and
 * shared. A leave balance asks for the same person's policy three or four
 * times (their leave types, the full-day hours for comp-off this year and
 * last); inside this scope those are one lookup. Nothing is held beyond the
 * call, and the shared object must only be read, never changed, by code run
 * inside it.
 */
const policyMemo = new AsyncLocalStorage<Map<string, Promise<unknown>>>();
export function withPolicyMemo<T>(work: () => Promise<T>): Promise<T> {
  return policyMemo.getStore() ? work() : policyMemo.run(new Map(), work);
}

/**
 * Inside a memo scope: these people's policies as of `asOf`, resolved in one
 * batched read (`policiesForPeople`, the same merge `policyForUser` makes) and
 * kept in the scope, so a company's worth of balances asks for none of them
 * one by one. Outside a scope it does nothing.
 */
export async function primePolicyMemo(people: { userId: string; org?: string }[], asOf: string = todayIso()): Promise<void> {
  const memo = policyMemo.getStore();
  if (!memo || people.length === 0) return;
  const resolved = await policiesForPeople(people, asOf);
  for (const person of people) {
    const policy = resolved.get(person.userId);
    const key = `${person.userId}|${asOf}`;
    if (policy && !memo.has(key)) memo.set(key, Promise.resolve(policy));
  }
}

async function resolvePolicyForUser(userId: string, asOf: string): Promise<ResolvedShiftPolicy> {
  // Asked in two trips rather than four or five: leave balances, overtime and
  // punches all come through here, often several times for one answer. The
  // person and their history go together; then the org policy, the template
  // and the default (in case the template has no policy) go together.
  // Which template covered them on that date, not which one they are on now.
  //
  // For the signed-in person of this request the org is already known, so
  // everything goes in one trip: their history, the org policy and the org's
  // templates (a handful), picked from in memory exactly as the queries below
  // pick them. Every self-service screen comes through here.
  //
  // Inside a memo scope (Suwi's leave checks over a company's waiting pile, a balance) the same goes
  // for anyone: their org is looked up once, and the org's policy and templates once per scope, not
  // once per person and date (the default template, whole, per check was most of those reads).
  const memo = policyMemo.getStore();
  const knownOrg = requestUserFor(userId)?.org
    ?? (memo ? (await memoOnce(memo, `org-of|${userId}`, () => users().findOne({ userId }, { projection: { _id: 0, org: 1 } })))?.org : undefined);
  if (knownOrg) {
    const [history, orgPolicy, templates] = await Promise.all([
      assignedTemplateOn(userId, asOf),
      memo ? memoOnce(memo, `org-policy|${knownOrg}`, () => getOrgShiftPolicy(knownOrg)) : getOrgShiftPolicy(knownOrg),
      memo ? memoOnce(memo, `org-templates|${knownOrg}`, () => shiftTemplates().find({ org: knownOrg }).toArray()) : shiftTemplates().find({ org: knownOrg }).toArray(),
    ]);
    const live = (t: ShiftTemplate) => t.active === true && t.deletedAt === undefined;
    const lists = (t: ShiftTemplate) =>
      Array.isArray(t.assignedUserIds) ? t.assignedUserIds.includes(userId) : (t.assignedUserIds as unknown) === userId;
    const found = history === 'no-history'
      ? templates.find((t) => live(t) && lists(t))
      : history === null
        ? null
        : templates.find((t) => t._id != null && t._id.equals(history));
    const fallback = templates.find((t) => live(t) && t.isDefault === true);
    const template = found?.policy ? found : fallback;
    return mergeTemplatePolicy(orgPolicy, template);
  }
  const [user, assigned] = await Promise.all([
    users().findOne({ userId }, { projection: { _id: 0, org: 1 } }),
    assignedTemplateOn(userId, asOf),
  ]);
  if (!user?.org) return { ...DEFAULT_ORG_SHIFT_POLICY, shiftName: null };
  const org = user.org;
  const [orgPolicy, found, fallback] = await Promise.all([
    getOrgShiftPolicy(org),
    assigned === 'no-history'
      ? shiftTemplates().findOne({ org, active: true, deletedAt: { $exists: false }, assignedUserIds: userId })
      : assigned === null
        ? null
        : shiftTemplates().findOne({ _id: assigned, org }),
    defaultTemplateFor(org),
  ]);
  // Nobody is on "no shift": whoever is not assigned elsewhere follows the
  // org's default template. The org policy document answers only for an org
  // that has no default yet, so nothing changes for one until it does.
  const template = found?.policy ? found : fallback;
  return mergeTemplatePolicy(orgPolicy, template);
}

/** What `policyForUser` and `policiesForUsers` both answer with. */
export type ResolvedShiftPolicy = ShiftPolicyRules & { shiftName: string | null };

type OrgPolicy = Awaited<ReturnType<typeof getOrgShiftPolicy>>;

/**
 * The org's policy with one template laid over it — the one merge both the
 * single and the batched lookup use, so they can never grade a day two ways.
 */
export function mergeTemplatePolicy(
  orgPolicy: OrgPolicy,
  template: ShiftTemplate | null | undefined,
): ResolvedShiftPolicy {
  if (!template?.policy) return { ...orgPolicy, shiftName: null };
  // A template overrides everything it carries. It is a full policy for the
  // people on it — the working day, what an incomplete day is marked as, what
  // may be corrected and what it may be corrected to — so HR can run one team
  // differently from the rest without asking for an exception each time.
  //
  // Anything a template has never been given an opinion about is still the
  // org's: the capture fields sit outside the policy block and fall back, and
  // every template's policy was normalised to the org's when this changed, so
  // nothing started grading differently on the day it shipped.
  const marks = {
    // A mark retired since the template was written still reads, rather than
    // reaching the app as a value it has no case for.
    missingPunchIn: RETIRED_MARKS[template.policy.missingPunchIn] ?? template.policy.missingPunchIn,
    missingPunchOut: RETIRED_MARKS[template.policy.missingPunchOut] ?? template.policy.missingPunchOut,
    missingBoth: RETIRED_MARKS[template.policy.missingBoth] ?? template.policy.missingBoth,
  };
  return {
    ...orgPolicy,
    ...template.policy,
    ...marks,
    halfDay: { ...orgPolicy.halfDay, ...(template.policy.halfDay ?? {}) },
    overtime: {
      ...orgPolicy.overtime,
      ...template.policy.overtime,
      // Both are the template's: whether this shift can claim, and how far
      // back a claim may reach.
      backdateDays: template.policy.overtime?.backdateDays ?? orgPolicy.overtime.backdateDays,
      eligible:
        template.overtimeEligible ??
        template.policy.overtime?.eligible ??
        orgPolicy.overtime.eligible,
    },
    correction: {
      ...orgPolicy.correction,
      ...template.policy.correction,
      // How this team's punches are captured is a property of the team: a
      // field team on geotagged punches and a factory floor on a device are
      // both right at the same time. Set outside the policy block, so a
      // template that was never given one follows the org.
      punchFormat:
        template.punchFormat ??
        template.policy.correction?.punchFormat ??
        orgPolicy.correction.punchFormat,
      punchMode:
        template.punchMode ??
        template.policy.correction?.punchMode ??
        orgPolicy.correction.punchMode,
      // A template saved before this existed has no opinion; the org's answer
      // stands until HR opens the template and chooses.
      outsideLocation:
        template.policy.correction?.outsideLocation ?? orgPolicy.correction.outsideLocation,
    },
    shiftName: template.name,
  };
}

/**
 * The policy of many people at once — the team tab's whole roster in five
 * queries rather than five per person. Same answer as `policyForUser`, the
 * org's policy, every template and every assignment loaded once and resolved
 * in memory.
 */
export async function policiesForUsers(
  userIds: string[],
  asOf: string = todayIso(),
): Promise<Map<string, ResolvedShiftPolicy>> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return new Map<string, ResolvedShiftPolicy>();
  const people = await users()
    .find({ userId: { $in: ids } })
    .project<{ userId: string; org?: string }>({ _id: 0, userId: 1, org: 1 })
    .toArray();
  return policiesForPeople(people, asOf);
}

/**
 * `policiesForUsers` for people whose user records are already in hand, so
 * the lookup of their orgs is not made a second time. Someone without a user
 * record is left out, and reads as `policyForUser` would: the default policy.
 */
export async function policiesForPeople(
  people: { userId: string; org?: string }[],
  asOf: string = todayIso(),
): Promise<Map<string, ResolvedShiftPolicy>> {
  const ids = [...new Set(people.map((p) => p.userId))];
  if (ids.length === 0) return new Map<string, ResolvedShiftPolicy>();
  const orgs = [...new Set(people.map((p) => p.org).filter((o): o is string => Boolean(o)))];
  const [setup, assignments] = await Promise.all([
    orgPolicySetup(orgs),
    shiftAssignments()
      .find({ userId: { $in: ids }, effectiveFrom: { $lte: asOf } })
      .sort({ effectiveFrom: -1, createdAt: -1 })
      .toArray(),
  ]);
  return resolvePolicies(people, setup, assignments);
}

/** What `resolvePolicies` needs of each org: its policy and every template. */
export type OrgPolicySetup = { policyByOrg: Map<string, OrgPolicy>; templates: ShiftTemplate[] };

/**
 * The org half of `policiesForPeople`, for a caller that reads it alongside
 * its own queries rather than after them.
 */
export async function orgPolicySetup(orgs: string[]): Promise<OrgPolicySetup> {
  const [orgPolicies, templates] = await Promise.all([
    Promise.all(orgs.map(async (org) => [org, await getOrgShiftPolicy(org)] as const)),
    orgs.length ? shiftTemplates().find({ org: { $in: orgs } }).toArray() : Promise.resolve([]),
  ]);
  return { policyByOrg: new Map(orgPolicies), templates };
}

/**
 * `policiesForPeople` from inputs already loaded, in memory. `assignments`
 * are everyone's rows in force by the date asked about, newest first
 * (`effectiveFrom` then `createdAt`, both descending).
 */
export function resolvePolicies(
  people: { userId: string; org?: string }[],
  { policyByOrg, templates }: OrgPolicySetup,
  assignments: ShiftAssignment[],
): Map<string, ResolvedShiftPolicy> {
  const out = new Map<string, ResolvedShiftPolicy>();
  const templateById = new Map(templates.map((t) => [t._id!.toHexString(), t]));
  const defaultByOrg = new Map<string, ShiftTemplate>();
  for (const t of templates) {
    if (t.active && t.isDefault && !t.deletedAt && !defaultByOrg.has(t.org)) defaultByOrg.set(t.org, t);
  }
  // Sorted newest first, so the first row seen per person is the one in force.
  const latestAssignment = new Map<string, (typeof assignments)[number]>();
  for (const row of assignments) {
    if (!latestAssignment.has(row.userId)) latestAssignment.set(row.userId, row);
  }
  for (const person of people) {
    const org = person.org;
    const orgPolicy = org ? policyByOrg.get(org) : undefined;
    if (!org || !orgPolicy) {
      out.set(person.userId, { ...DEFAULT_ORG_SHIFT_POLICY, shiftName: null });
      continue;
    }
    const assigned = latestAssignment.get(person.userId);
    let template: ShiftTemplate | null | undefined;
    if (!assigned) {
      // No history: the template that lists them, as `policyForUser` reads it.
      template = templates.find(
        (t) => t.org === org && t.active && !t.deletedAt && (t.assignedUserIds ?? []).includes(person.userId),
      );
    } else if (assigned.templateId) {
      const found = templateById.get(assigned.templateId.toHexString());
      template = found && found.org === org ? found : null;
    } else {
      template = null;
    }
    if (!template?.policy) template = defaultByOrg.get(org);
    out.set(person.userId, mergeTemplatePolicy(orgPolicy, template));
  }
  return out;
}

/**
 * Who may decide a request, per the approval flow HR configured.
 *
 * `approver` names who signs off. A reporting manager cannot decide something
 * HR has taken ownership of, and HR cannot override a manager's call unless the
 * org allows it — HR deciding is not an override when HR is the named approver,
 * so that case stays open regardless of the switch.
 */
export type DecisionKind = 'leave' | 'correction';

export async function approvalRulesFor(userId: string, kind: DecisionKind) {
  const policy = await policyForUser(userId);
  return kind === 'leave'
    ? { approver: policy.leave.approver, hrOverride: policy.leave.hrOverride }
    : { approver: policy.correction.approver, hrOverride: policy.correction.hrOverride };
}

/** A manager signs off unless HR alone is the named approver. */
export function managerMayDecide(approver: string): boolean {
  return approver.trim() !== 'HR';
}

/** HR signs off when it is named as an approver, or when override is allowed. */
export function hrMayDecide(approver: string, hrOverride: boolean): boolean {
  const named = approver.trim();
  return named === 'HR' || named.toLowerCase().includes('then hr') || hrOverride;
}

/** The hours that make a full day for this employee. */
export async function fullDayHoursFor(userId: string): Promise<number> {
  return (await policyForUser(userId)).minFullDayHours;
}

/** The leave types this employee accrues, for the balance and the apply flow. */
/** This employee's leave rules — their template's, or the org's. */
export async function leaveRulesFor(userId: string): Promise<ShiftLeaveRules> {
  return (await policyForUser(userId)).leave;
}

export async function leaveTypeRulesFor(userId: string): Promise<LeaveTypeRule[]> {
  return (await policyForUser(userId)).leave.types;
}

/** The week-off grid this employee works to. */
export async function weekOffGridFor(userId: string): Promise<Record<string, number[]>> {
  return (await policyForUser(userId)).weeklyOff;
}


