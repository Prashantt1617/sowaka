/**
 * What Give, the reviewer picker, the manager's view of a person and Goals share: the window that is open,
 * who gives in each group, which questions are asked, and who may act for whom. Everything from the DB.
 */
import {
  feedback360PersonQuestions,
  feedback360Reviewers,
  feedback360Windows,
  users,
} from '../../config/db';
import type {
  Feedback360Group,
  Feedback360Question,
  Feedback360ReplyGroup,
  Feedback360Settings,
  Feedback360Window,
} from '../../models/feedback360.model';
import type { User } from '../../models/user.model';
import { resolveProfilePhoto } from '../s3-connect-media.service';

export class GrowError extends Error {
  constructor(public readonly statusCode: number, message: string) {
    super(message);
    this.name = 'GrowError';
  }
}

export const ACTIVE = { lifecycleStatus: { $nin: ['offboarded', 'terminated'] } } as const;
/** Someone who may be on a Grow list: still here, and not a hidden support login or a counsellor. */
export const LISTED = { ...ACTIVE, hiddenFromDirectory: { $ne: true }, isCounsellor: { $ne: true } } as const;
export const todayIst = (now: Date) => new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);

/** The window people give feedback in now: open today, the one closing first. */
export async function openWindow(org: string, now: Date): Promise<Feedback360Window | null> {
  const today = todayIst(now);
  const list = await feedback360Windows().find({ org, opensOn: { $lte: today }, closesOn: { $gte: today } }, { projection: { _id: 0 } }).sort({ closesOn: 1 }).limit(1).toArray();
  return list[0] ?? null;
}

/** The window a manager picks reviewers for: the open one, else the next to open. */
export async function pickWindow(org: string, now: Date): Promise<Feedback360Window | null> {
  // The next window that hasn't opened: picks are set before people get their lists, never mid-window.
  const list = await feedback360Windows().find({ org, opensOn: { $gt: todayIst(now) } }, { projection: { _id: 0 } }).sort({ opensOn: 1 }).limit(1).toArray();
  return list[0] ?? null;
}

export type PersonCard = { userId: string; name: string; initials: string; photoUrl: string | null; role: string | null };
type UserLite = Pick<User, 'userId' | 'name' | 'designation' | 'department' | 'managerUserId' | 'profilePhotoKey' | 'joiningDate'> & { profilePhotoUrl?: string };
export const USER_FIELDS = { _id: 0, userId: 1, name: 1, designation: 1, department: 1, managerUserId: 1, profilePhotoKey: 1, profilePhotoUrl: 1, joiningDate: 1 } as const;

export function initialsOf(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
}

export async function cardOf(u: UserLite): Promise<PersonCard> {
  return { userId: u.userId, name: u.name, initials: initialsOf(u.name), photoUrl: (await resolveProfilePhoto(u)) ?? null, role: u.designation || u.department || null };
}

export async function usersById(org: string, ids: string[]): Promise<Map<string, UserLite>> {
  if (!ids.length) return new Map();
  const list = await users().find({ org, userId: { $in: [...new Set(ids)] } }, { projection: USER_FIELDS }).toArray();
  return new Map(list.map((u) => [u.userId, u as UserLite]));
}

/** A manager's current direct reports, by name: the people the manager dashboard lists. */
export async function activeReports(org: string, managerUserId: string): Promise<UserLite[]> {
  return (await users().find({ org, managerUserId, ...LISTED } as never, { projection: USER_FIELDS }).sort({ name: 1 }).toArray()) as UserLite[];
}

/** Which of these people may be on a Grow list now. */
export async function listedIds(org: string, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const list = await users().find({ org, userId: { $in: [...new Set(ids)] }, ...LISTED } as never, { projection: { _id: 0, userId: 1 } }).toArray();
  return new Set(list.map((u) => u.userId));
}

/** The viewer's manager, while they are still here; null for someone at the top or whose manager has left. */
export async function currentManager(org: string, viewer: Pick<User, 'managerUserId'>): Promise<UserLite | null> {
  if (!viewer.managerUserId) return null;
  return (await users().findOne({ org, userId: viewer.managerUserId, ...ACTIVE } as never, { projection: USER_FIELDS })) as UserLite | null;
}

/** HR: someone with the dashboard. */
export function isHr(user: Pick<User, 'dashboardAdmin'> & { dashboardAccess?: boolean } | null | undefined): boolean {
  return user?.dashboardAdmin === true || user?.dashboardAccess === true;
}

/** The person, if the viewer is their manager or HR; refuses anyone else. */
export async function personForManager(org: string, viewer: User, subjectUserId: string): Promise<UserLite> {
  const subject = await users().findOne({ org, userId: subjectUserId, ...LISTED } as never, { projection: USER_FIELDS });
  if (!subject) throw new GrowError(404, 'This person isn’t in your company');
  if (subject.managerUserId !== viewer.userId && !isHr(viewer as never)) throw new GrowError(403, 'Only their manager or HR can do this');
  return subject as UserLite;
}

/**
 * Who gives feedback about a person in a group for a period. Team: the people their manager picked, or,
 * when nobody picked, their own direct reports. Stakeholders and collaborators: only those picked.
 */
export async function giversOf(org: string, subjectUserId: string, period: string, group: Exclude<Feedback360Group, 'manager'>): Promise<{ ids: string[]; picked: boolean }> {
  const doc = await feedback360Reviewers().findOne({ org, subjectUserId, period, group }, { projection: { _id: 0, giverUserIds: 1 } });
  if (doc) return { ids: doc.giverUserIds, picked: true };
  if (group === 'team') return { ids: (await activeReports(org, subjectUserId)).map((u) => u.userId), picked: false };
  return { ids: [], picked: false };
}

/** The questions a person is asked about in a group: their own (manager or HR), else HR's for the group. */
export async function questionsFor(org: string, settings: Feedback360Settings, subjectUserId: string, group: Feedback360ReplyGroup): Promise<Feedback360Question[]> {
  const own = await feedback360PersonQuestions().findOne({ org, subjectUserId, group }, { projection: { _id: 0, questions: 1 } });
  if (own?.questions?.length) return own.questions;
  if (group === 'self') return settings.self?.questions ?? [];
  return settings.groups.find((g) => g.key === group)?.questions ?? [];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthShort = (period: string) => MONTHS[Number(period.slice(5, 7)) - 1] ?? period;
