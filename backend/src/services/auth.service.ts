import crypto from 'crypto';
import { suwiAppFor } from './suwi-app';
import { othersProfileTabsFor } from './profile-tabs';
import { forgetAuthToken, rememberAuth } from './auth-cache';
import type { Filter } from 'mongodb';
import { env } from '../config/env';
import { authSessions, companies, otpChallenges, users } from '../config/db';
import { AuthSessionDocument, AuthUser } from '../models/auth.model';
import { User } from '../models/user.model';
import { generateOtp, hashOtp, isValidEmail } from '../utils/otp.util';
import { OtpDeliveryError, sendOtpEmail } from './email.service';
import { peopleBySignInPhone, sendSignInCode, whatsappPhone, whatsappSignInMode } from './whatsapp.service';
import { logger } from '../utils/logger';
import { resolveProfilePhoto } from './s3-connect-media.service';
import { Company, DEFAULT_APP_TABS } from '../models/company.model';
import { faceIdSettingsOf } from '../models/face.model';
import { supportRoleOf } from '../models/support.model';
import { enabledGamesOf } from './game-catalog.service';
import { placementsFeatureOf } from './placements.service';
import { payrollAppEnabledFrom } from './employeePayroll.common';
import { mayEditEmployees } from '../middleware/admin.middleware';
import { companyTakesFixedCode } from './fixed-code-orgs';

const defaultCompany = 'Sowaka';

const maxAttempts = 5;

/** How long after one code on WhatsApp the next may be asked for: each one costs, and lands on a real phone. */
const WHATSAPP_CODE_GAP_MS = 30_000;

/**
 * Sends a sign-in code to the person behind `identifier`: their work email, or
 * (in a company with WhatsApp sign-in on) their mobile number.
 *
 * The code goes where they typed: an email gets the mail, a mobile number gets
 * WhatsApp. A company with `whatsappSignInOnly` gets every code on WhatsApp.
 * Resolves to where the person should look, with the end of the mobile number
 * when that is WhatsApp.
 */
export async function requestLoginOtp(identifier: string): Promise<{ channel: 'email' | 'whatsapp'; mobileEnding?: string }> {
  // Only whether they may sign in, their org for the mail gate and what the
  // WhatsApp copy needs: the whole record carries the profile photo.
  const { user, email, byPhone } = await signInPerson(identifier, {
    _id: 0, email: 1, lifecycleStatus: 1, org: 1, userId: 1, name: 1, phone: 1, whatsappOptIn: 1, whatsappOptOut: 1,
  });
  // Nothing is read here for a company that does not use WhatsApp.
  const mode = await whatsappSignInMode(user.org);
  const whatsappFirst = byPhone || mode === 'only';
  if (whatsappFirst) {
    const last = await otpChallenges().findOne({ email }, { projection: { _id: 0, whatsappAt: 1 } });
    if (last?.whatsappAt && Date.now() - last.whatsappAt < WHATSAPP_CODE_GAP_MS) {
      throw new AuthError(429, 'A code was just sent. Please wait a few seconds before asking again.');
    }
  }

  const otp = generateOtp();
  const now = Date.now();
  const onWhatsapp = (): Promise<boolean> =>
    sendSignInCode(user, otp, mode)
      .then((result) => result?.status === 'sent')
      .catch((error: unknown) => {
        logger.warn('WhatsApp sign-in code failed', { org: user.org, error: error instanceof Error ? error.message : String(error) });
        return false;
      });
  // A mail that fails ends in the 503, unless the company signs in on WhatsApp
  // too and the code reaches the person there; a code kept but never delivered
  // is replaced by the next request.
  const byMail = (whatsappTried: boolean): Promise<'email' | 'whatsapp'> =>
    sendOtpEmail(email, otp, user).then(
      () => 'email' as const,
      async (error: unknown) => {
        if (!(error instanceof OtpDeliveryError)) throw error;
        if (!whatsappTried && (await onWhatsapp())) return 'whatsapp' as const;
        throw new AuthError(503, "We couldn't send your sign-in code just now. Please try again in a minute.");
      },
    );
  let delivery: Promise<'email' | 'whatsapp'>;
  if (byPhone) {
    // They typed their mobile: the code goes there, or nowhere.
    delivery = onWhatsapp().then((sent) => {
      if (sent) return 'whatsapp' as const;
      throw new AuthError(503, "We couldn't send your code on WhatsApp just now. Try again in a minute, or sign in with your work email.");
    });
  } else if (mode === 'only') {
    delivery = onWhatsapp().then((sent) => (sent ? ('whatsapp' as const) : byMail(true)));
  } else {
    // The code is kept and mailed at the same time, not one after the other:
    // the cluster is a round trip away and the mail is a second or so, and the
    // person is watching a spinner.
    delivery = byMail(false);
  }
  const [, channel] = await Promise.all([
    otpChallenges().updateOne(
      { email },
      {
        $set: {
          email,
          otpHash: hashOtp(email, otp),
          expiresAt: now + env.otpTtlMinutes * 60 * 1000,
          attempts: 0,
          createdAt: now,
          ...(whatsappFirst ? { whatsappAt: now } : {}),
        },
      },
      { upsert: true },
    ),
    delivery,
  ]);
  // Two digits, as banks show it: enough to know which phone, no more.
  const mobile = channel === 'whatsapp' ? whatsappPhone(user.phone) : null;
  return { channel, ...(mobile ? { mobileEnding: mobile.slice(-2) } : {}) };
}

/**
 * Who is signing in, from what they typed. An email is looked up as before. A
 * mobile number signs in only a person of a company whose codes go on
 * WhatsApp, and only when it is on exactly one such person's record.
 */
async function signInPerson(
  identifier: string,
  projection?: Record<string, 0 | 1>,
): Promise<{ user: User; email: string; byPhone: boolean }> {
  const typed = normalizeEmail(identifier);
  const phone = typed.includes('@') ? null : whatsappPhone(typed);
  if (!phone) {
    if (!isValidEmail(typed)) throw new AuthError(400, 'Please enter a valid work email');
    return { user: await requireEligibleUser(typed, projection), email: typed, byPhone: false };
  }
  const people = (await peopleBySignInPhone(phone, { _id: 0, email: 1, lifecycleStatus: 1 })).filter((u) => u.email);
  const open = people.filter((u) => u.lifecycleStatus !== 'offboarded' && u.lifecycleStatus !== 'terminated');
  if (open.length > 1) {
    throw new AuthError(409, 'This mobile number is on more than one account. Please sign in with your work email');
  }
  const match = open[0] ?? people[0];
  if (!match) throw new AuthError(403, 'This mobile number is not registered. Contact HR for access');
  // The same read and the same refusals as an email sign-in (a closed account included).
  const email = normalizeEmail(match.email);
  return { user: await requireEligibleUser(email, projection), email, byPhone: true };
}

export async function verifyLoginOtp(
  identifier: string,
  otpInput: string,
): Promise<{ token: string; user: AuthUser }> {
  const typed = normalizeEmail(identifier);
  const otp = otpInput.trim();
  // A mobile number stands for the email of the one person it belongs to.
  const byPhone = !typed.includes('@') && whatsappPhone(typed) !== null;

  if ((!byPhone && !isValidEmail(typed)) || !/^\d{6}$/.test(otp)) {
    throw new AuthError(400, 'Invalid email or code');
  }
  const person = byPhone ? await signInPerson(typed) : null;
  const email = person?.email ?? typed;

  // The person and their code in one round trip rather than two.
  const [existingUser, challenge] = await Promise.all([
    person?.user ?? requireEligibleUser(email),
    otpChallenges().findOne({ email }),
  ]);

  // A store reviewer cannot receive a mailed code, so a named few accounts may
  // use a fixed one. Scoped to the allowlist and logged every time; the older
  // blanket dev bypass stays for local work only.
  // A shared desk may have its own fixed code instead (OTP_FIXED_CODES).
  const fixedCode = env.otpFixedCodes.get(email);
  // A company we set up for a trial may take the same fixed code for every account (fixed-code-orgs.ts).
  // Asked only when that code was typed, so an ordinary sign-in reads nothing more.
  const testAccount = (otp === '123456' && env.otpTestEmails.includes(email))
    || (fixedCode !== undefined && otp === fixedCode)
    || (otp === '123456' && (await companyTakesFixedCode(email)));

  // A fixed code needs no mailed one, and leaves alone any that was mailed: one
  // account is often shared at a demo, and someone signing in with the fixed
  // code must not spend the code another person is typing from their email.
  if (!testAccount) {
    if (!challenge) {
      throw new AuthError(400, 'Code expired or not requested');
    }

    if (challenge.expiresAt < Date.now()) {
      await otpChallenges().deleteOne({ email });
      throw new AuthError(400, 'Code expired');
    }

    if (challenge.attempts >= maxAttempts) {
      await otpChallenges().deleteOne({ email });
      throw new AuthError(429, 'Too many attempts. Request a new code');
    }
  } else {
    logger.warn('Login with a fixed code', {
      email: `${email.slice(0, 2)}***@${email.split('@')[1] ?? ''}`,
    });
  }
  const valid = testAccount
    || (challenge !== null && (env.otpDevBypass && otp === '123456' ? true : timingSafeEqualHex(challenge.otpHash, hashOtp(email, otp))));

  if (!valid) {
    await otpChallenges().updateOne({ email }, { $inc: { attempts: 1 } });
    throw new AuthError(401, 'Incorrect code');
  }

  // Everything signing in writes and reads goes in one round trip: the code
  // spent, the session kept, and the person brought up to date. One after
  // another they were six trips, well over a second before "You're in".
  const token = crypto.randomBytes(32).toString('hex');
  const session: AuthSessionDocument = {
    tokenHash: hashSessionToken(token),
    userId: existingUser.userId,
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + env.authSessionTtlDays * 24 * 60 * 60 * 1000),
  };
  const [, signedIn] = await Promise.all([
    // The mailed code is spent; a fixed-code sign-in leaves it for whoever has it.
    testAccount ? Promise.resolve() : otpChallenges().deleteOne({ email }),
    completeLogin(existingUser),
    authSessions().insertOne({ ...session }),
  ]);

  // The app's first calls with the new token (its profile, the welcome
  // screen's team, the home screen) then skip the session lookup.
  const { profilePhotoUrl: _photo, ...withoutPhoto } = signedIn.record;
  rememberAuth(session.tokenHash, session, withoutPhoto);
  return { token, user: signedIn.user };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A session in use is kept going: the first time it is used on a new day it
 * runs for the full lifetime again from then. Until 8 Dec 2026 every session
 * ended 30 days after sign-in however much it was used, and the app (1.4.4)
 * then kept showing its last screen with "Session expired or invalid" on
 * every action instead of going back to sign-in. Renewing here keeps anyone
 * who uses the app signed in with no app release; a session left unused for
 * the whole lifetime still ends, and sign-out and offboarding still end one
 * at once.
 *
 * Only sessions made with the full lifetime are renewed: the short ones
 * check scripts and bots make keep their end. Null when nothing is due.
 */
export function renewedSessionExpiry(
  session: Pick<AuthSessionDocument, 'createdAt' | 'expiresAt'>,
  now = Date.now(),
): Date | null {
  const lifetime = env.authSessionTtlDays * DAY_MS;
  const expires = new Date(session.expiresAt).getTime();
  const created = new Date(session.createdAt).getTime();
  if (!Number.isFinite(expires) || !Number.isFinite(created)) return null;
  if (expires - created < lifetime - DAY_MS) return null;
  if (expires - now > lifetime - DAY_MS) return null;
  return new Date(now + lifetime);
}

export async function revokeSession(token: string): Promise<void> {
  if (token) {
    forgetAuthToken(hashSessionToken(token));
    await authSessions().deleteOne({ tokenHash: hashSessionToken(token) });
  }
}

export async function getCurrentAuthUser(
  userId: string,
  /** The user as the auth check read them moments ago, photo aside. */
  preloaded?: Pick<User, 'org' | 'managerUserId'>,
): Promise<AuthUser> {
  // Whether anyone reports to them needs only their id, so both reads go
  // together. The record itself is read fresh (an edit made a second ago
  // must show), but its company and manager are asked for alongside it from
  // what the auth check saw, and only asked again if those have since moved.
  const [user, reports, company, manager] = await Promise.all([
    users().findOne({ userId }),
    users().countDocuments({ managerUserId: userId }, { limit: 1 }),
    preloaded ? companyFor(preloaded.org) : undefined,
    preloaded ? managerNameFor(preloaded.managerUserId) : undefined,
  ]);
  if (!user || user.lifecycleStatus === 'offboarded' || user.lifecycleStatus === 'terminated') {
    throw new AuthError(401, 'User is not active', { accountClosed: await accountClosedFor(user) });
  }

  const role = reports || user.canPostAnnouncements === true ? 'manager' : 'employee';
  return toAuthUser(
    { ...user, role },
    preloaded && preloaded.org === user.org && preloaded.managerUserId === user.managerUserId
      ? { company: company ?? null, manager: manager ?? null }
      : undefined,
  );
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

async function requireEligibleUser(email: string, projection?: Record<string, 0 | 1>): Promise<User> {
  const user = await users().findOne({ email }, projection ? { projection } : undefined);
  if (!user) {
    throw new AuthError(403, 'This email is not registered. Contact HR for access');
  }
  if (user.lifecycleStatus === 'offboarded' || user.lifecycleStatus === 'terminated') {
    const ended = projection ? await users().findOne({ email }, { projection: ACCOUNT_CLOSED_FIELDS }) : user;
    throw new AuthError(403, 'This employee account is not active', { accountClosed: await accountClosedFor(ended) });
  }
  return user;
}

/** What the app's account-closed screen (R6) needs; nothing else about the person. */
export interface AccountClosed { company: string; lastWorkingDay: string; hrEmail: string }

const ACCOUNT_CLOSED_FIELDS = { _id: 0, org: 1, lifecycleStatus: 1, exit: 1, hrPrimaryUserId: 1 } as const;

/**
 * R6: an ended employee of a company with the lifecycle on is told the company, their last
 * working day and where to write for documents. Anyone else (no exit recorded, the lifecycle
 * off, an account that is still active) gets nothing, so a refusal says no more than before.
 */
/**
 * Who a person whose account has closed can write to when the company has no
 * reply-to or contact email: their HR contact, then the HR who recorded the
 * exit, then a dashboard admin of the company (never a hidden support account).
 */
async function hrContactEmail(user: Pick<User, 'org' | 'exit' | 'hrPrimaryUserId'>): Promise<string> {
  for (const userId of [user.hrPrimaryUserId, user.exit?.recordedByUserId]) {
    if (!userId) continue;
    const hr = await users().findOne({ userId, org: user.org, hiddenFromDirectory: { $ne: true } }, { projection: { _id: 0, email: 1 } });
    if (hr?.email?.trim()) return hr.email.trim();
  }
  const admin = await users().find(
    { org: user.org, dashboardAdmin: true, hiddenFromDirectory: { $ne: true }, lifecycleStatus: { $nin: ['offboarded', 'terminated'] }, email: { $ne: '', $not: /^support@/i } },
    { projection: { _id: 0, email: 1 } },
  ).sort({ createdAt: 1 }).limit(1).next();
  return admin?.email?.trim() ?? '';
}

export async function accountClosedFor(
  user: Pick<User, 'org' | 'lifecycleStatus' | 'exit' | 'hrPrimaryUserId'> | null | undefined,
): Promise<AccountClosed | undefined> {
  try {
    if (!user?.org || !user.exit?.lastWorkingDay) return undefined;
    if (user.lifecycleStatus !== 'offboarded' && user.lifecycleStatus !== 'terminated') return undefined;
    const company = await companies().findOne({ id: user.org }, { projection: { _id: 0, name: 1, features: 1, profile: 1 } });
    if (company?.features?.lifecycle !== true) return undefined;
    const companyEmail = company.profile?.replyToEmail?.trim() || company.profile?.primaryContactEmail?.trim() || '';
    return {
      company: company.profile?.displayName?.trim() || company.name?.trim() || user.org,
      lastWorkingDay: user.exit.lastWorkingDay,
      hrEmail: companyEmail || (await hrContactEmail(user)),
    };
  } catch (error) {
    // The refusal stands without it.
    logger.warn('Account closed: the details could not be read', { error: error instanceof Error ? error.message : String(error) });
    return undefined;
  }
}

async function completeLogin(user: User): Promise<{ user: AuthUser; record: User }> {
  // Whether anyone reports to them, the sign-in stamp, and their company and
  // manager are all independent: asked together. The role is written apart,
  // and only on the rare sign-in where it has changed.
  //
  // Only the role is needed to sign in. The stamp, the company's name and the
  // manager's are extras: one that fails is logged and the sign-in goes on
  // (the company falls back to the org, the manager to none).
  const now = new Date();
  const extra = <T>(what: string, work: Promise<T>) =>
    work.catch((error: unknown) => {
      logger.warn('Sign-in went on without one of its extras', {
        what,
        userId: user.userId,
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    });
  const [reports, , company, manager] = await Promise.all([
    users().countDocuments({ managerUserId: user.userId }, { limit: 1 }),
    extra('lastLoginAt', users().updateOne({ userId: user.userId }, { $set: { lastLoginAt: now, updatedAt: now } })),
    extra('company', Promise.resolve(companyFor(user.org))),
    extra('manager', Promise.resolve(managerNameFor(user.managerUserId))),
  ]);
  // The app offers the Announcement post type to "managers" only, and that used to mean "has a report".
  // HR people with no reports could not post one from the app (25 Nov 2026), so the per-person
  // `canPostAnnouncements` grant counts too, until the app reads the grant itself.
  const role = reports || user.canPostAnnouncements === true ? 'manager' : 'employee';
  if (role !== user.role) {
    // Not waited for: the answer already carries the new role.
    void extra('role', users().updateOne({ userId: user.userId }, { $set: { role, updatedAt: now } }));
  }

  const record: User = { ...user, role, lastLoginAt: now, updatedAt: now };
  return {
    user: await toAuthUser(record, { company: company ?? null, manager: manager ?? null }),
    record,
  };
}

/**
 * The people a teammate list shows, with only what it draws: name, role and
 * the photo. A photo held as a link comes back as the link; one an older
 * account keeps inline (a base64 data URI of hundreds of KB) stays behind
 * unless asked for, since a company-sized list of those would be megabytes
 * long. One round trip.
 */
type TeammateRow = Pick<
  User,
  'userId' | 'name' | 'designation' | 'department' | 'role' | 'profilePhotoKey' | 'profilePhotoUrl' | 'managerUserId'
>;
function teammateRows(match: Filter<User>, { inlinePhotos = false } = {}): Promise<TeammateRow[]> {
  return users()
    .aggregate<TeammateRow>([
      { $match: match },
      { $sort: { name: 1 } },
      {
        $project: {
          _id: 0, userId: 1, name: 1, designation: 1, department: 1, role: 1, profilePhotoKey: 1, managerUserId: 1,
          profilePhotoUrl: inlinePhotos
            ? 1
            : {
                $cond: [
                  { $regexMatch: { input: { $ifNull: ['$profilePhotoUrl', ''] }, regex: '^http' } },
                  '$profilePhotoUrl',
                  '$$REMOVE',
                ],
              },
        },
      },
    ])
    .toArray();
}

/**
 * Everyone at the company: their org, or (older accounts with no org) an
 * address at its domain. The org half is what the index serves; the address
 * half only ever looks at the few records with no org.
 */
function inOrgFilter(viewerUserId: string, org: string): Filter<User> {
  return {
    userId: { $ne: viewerUserId },
    lifecycleStatus: { $nin: ['offboarded', 'terminated'] },
    $or: [{ org }, { org: { $exists: false }, email: { $regex: `@${org.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$` } }],
  };
}

async function toTeammates(rows: TeammateRow[]) {
  return Promise.all(
    rows.map(async (row) => ({
      userId: row.userId,
      name: row.name,
      designation: row.designation ?? row.role ?? 'Teammate',
      department: row.department ?? '',
      photoUrl: await resolveProfilePhoto(row),
    })),
  );
}

/**
 * Everyone the viewer can tag in a post or a comment: the whole company, by
 * name, bar themselves, counsellors (a pool shared across companies) and
 * anyone who has left.
 */
async function companyForTagging(viewerUserId: string, org: string, limit: number) {
  const rows = await teammateRows({ ...inOrgFilter(viewerUserId, org), isCounsellor: { $ne: true }, hiddenFromDirectory: { $ne: true } });
  return { teammates: await toTeammates(rows.slice(0, limit)), total: rows.length };
}

/**
 * The viewer's team, for the welcome screen: their manager, the people under
 * the same manager in their department, and their own reports. Someone with
 * none of those sees their department instead, and with no department either
 * the screen simply has no team section. With `scope: 'company'` (the tag
 * picker), everyone at the company instead.
 *
 * The viewer is the record the auth check already read, when there is one.
 */
export async function getTeammates(
  viewerUserId: string,
  limit = 12,
  scope: 'team' | 'company' = 'team',
  preloaded?: Pick<User, 'org' | 'email' | 'managerUserId' | 'department'>,
) {
  const viewer =
    preloaded ??
    (await users().findOne(
      { userId: viewerUserId },
      { projection: { _id: 0, org: 1, email: 1, managerUserId: 1, department: 1 } },
    ));
  if (!viewer) return { teammates: [], total: 0 };
  const org = viewer.org ?? viewer.email.split('@').at(1) ?? 'default';
  if (scope === 'company') return companyForTagging(viewerUserId, org, limit);
  const inOrg = inOrgFilter(viewerUserId, org);
  const department = viewer.department ?? '';

  // A team is a handful of people, and the welcome screen has always shown
  // an older account's inline photo too.
  const related = await teammateRows({
    ...inOrg,
    $and: [
      {
        $or: [
          ...(viewer.managerUserId
            ? [{ userId: viewer.managerUserId }, { managerUserId: viewer.managerUserId }]
            : []),
          { managerUserId: viewerUserId },
        ],
      },
    ],
  }, { inlinePhotos: true });
  const manager = related.find((row) => row.userId === viewer.managerUserId);
  const team = [
    ...(manager ? [manager] : []),
    ...related.filter(
      (row) =>
        row.userId !== viewer.managerUserId &&
        (row.managerUserId === viewerUserId || (row.department ?? '') === department),
    ),
  ];

  let rows = team;
  if (rows.length === 0 && department.length > 0) {
    rows = await teammateRows({ ...inOrg, department }, { inlinePhotos: true });
  }
  return { teammates: await toTeammates(rows.slice(0, limit)), total: rows.length };
}

function companyFor(org: string | undefined) {
  return org ? companies().findOne({ id: org }) : null;
}

function managerNameFor(managerUserId: string | undefined) {
  // Only the name is used, and a full user document carries the profile
  // photo with it.
  return managerUserId
    ? users().findOne({ userId: managerUserId }, { projection: { _id: 0, name: 1 } })
    : null;
}

async function toAuthUser(
  user: User,
  /** The company and manager when already read for this user's org and manager. */
  prefetched?: { company: Company | null; manager: { name?: string } | null },
): Promise<AuthUser> {
  const [company, manager, profilePhotoUrl] = await Promise.all([
    prefetched ? prefetched.company : companyFor(user.org),
    prefetched ? prefetched.manager : managerNameFor(user.managerUserId),
    resolveProfilePhoto(user),
  ]);
  // HR's dashboard grant, or a manager's where the company switched the manager dashboard on.
  const grant = await (await import('./manager-scope')).dashboardGrantOf(user as never);

  return {
    id: user.userId,
    email: user.email,
    name: user.name,
    role: user.role ?? 'employee',
    company: company?.name ?? user.org ?? defaultCompany,
    org: user.org,
    profilePhotoUrl,
    interests: user.interests ?? [],
    location: user.location ?? user.branch,
    state: user.state,
    designation: user.designation,
    employeeId: user.employeeId,
    employmentType: user.employeeType,
    department: user.department,
    teamDescription: user.teamDescription,
    managerName: manager?.name,
    joiningDate: toIsoDate(user.joiningDate),
    birthday: toIsoDate(user.birthday),
    recognition: user.recognition,
    // The app draws only the tabs it is told about. A company that has never
    // been given a list gets the four the app has always had.
    enabledTabs: company?.enabledTabs?.length ? company.enabledTabs : DEFAULT_APP_TABS,
    // Which games, so the app shows only what is on — the garden's tree
    // included, which used to follow the Games tab alone.
    enabledGames: enabledGamesOf(company),
    // What they see on other people's profiles: tabs hidden there, and tabs for their team only.
    othersProfileTabs: othersProfileTabsFor(user, company),
    dashboardAccess: grant.access,
    dashboardAdmin: user.dashboardAdmin === true,
    // The dashboard tabs this person may open; null means every tab. A manager's are the manager tabs.
    dashboardTabs: grant.tabs,
    // A manager on the dashboard: every list is their team (manager-scope.ts).
    ...(grant.teamScope ? { dashboardScope: 'team' as const } : {}),
    // A manager HR also gave some tabs: those tabs work as HR's, company-wide (manager-scope.ts).
    ...(grant.givenTabs?.length ? { dashboardGivenTabs: grant.givenTabs } : {}),
    // Whether the dashboard shows the Support desk, and which desk.
    supportRole: supportRoleOf(user),
    // Whether the profile offers Edit details (own and their reports'); the server checks it again.
    canEditEmployees: mayEditEmployees(user),
    isLeadership: user.isLeadership === true,
    // Whether the composer offers contests; the server refuses one without it.
    canCreateContests: user.canCreateContests === true,
    // Whether their punches are face-checked and whether they have set up
    // Face ID, so the punch screen knows which to open: no extra call.
    faceId: {
      enrolled: Boolean(user.faceId?.faceId),
      atPunch: faceIdSettingsOf(company).checkAtPunch,
    },
    // Features only some companies have, so the app and the dashboard show
    // their screens only there; the server refuses their routes elsewhere.
    features: {
      placements: placementsFeatureOf(company),
      // Exits (People › Exits, Exit settings, Record exit): only where Sowaka switched it on.
      exits: company?.features?.exits === true,
      // Setup tracker (Setup › Setup tracker): only where Sowaka switched it on.
      setupTracker: company?.features?.setupTracker === true,
      // Employee lifecycle (onboarding and offboarding boards, resigning in the app).
      lifecycle: company?.features?.lifecycle === true,
      // Payroll in the app, once HR switches it on (PUT /admin/payroll/employee-app-settings).
      payroll: payrollAppEnabledFrom(company?.payrollEmployee),
      // Payroll behind the phone's own lock (Face ID, fingerprint or passcode): only where switched on.
      payrollLock: company?.features?.payrollLock === true,
      // A company the app has no logo for shows Sowaka's (else the header's old default): only where switched on.
      sowakaLogo: company?.features?.sowakaLogo === true,
      // The app opens on the Actions tab instead of Connect: only where switched on.
      homeActions: company?.features?.homeActions === true,
      // The new Performance pages (Setup › Performance › Templates, Performance reviews): only where switched on.
      performanceV2: company?.features?.performanceV2 === true,
      // Paid days templates: the "late by a set time" rule, only where switched on.
      lateByDeduction: company?.features?.lateByDeduction === true,
      // Leave types: a year's days at once, an exact yearly figure, a start N months after joining: only where switched on.
      leaveCreditRules: company?.features?.leaveCreditRules === true,
      // Applied candidates (the apply link and its list, under Employee lifecycle): only where switched on.
      appliedCandidates: company?.features?.appliedCandidates === true,
      // Claims by project and by person, several receipts a claim: only where switched on.
      claimProjects: company?.features?.claimProjects === true,
      // Punch times beside the day type on an attendance correction: only where switched on.
      correctionTimes: company?.features?.correctionTimes === true,
      // Secret Santa on Engagement › Games, and adding people from a sheet with it: only where switched on.
      secretSanta: company?.features?.secretSanta === true,
      secretSantaPeople: company?.features?.secretSanta === true && company?.features?.secretSantaPeople === true,
      // Sowaka ERP (the dashboard's ERP section): only where switched on.
      erp: company?.features?.erp === true,
      // The dashboard shows only the ERP and People (a company that uses Sowaka as its ERP): only where switched on.
      erpOnly: company?.features?.erp === true && company?.features?.erpOnly === true,
      // Appraisals (appraisal months and running a cycle): only where switched on.
      appraisals: company?.features?.appraisals === true,
      // Hiring (openings, candidates, interviews and the careers page): only where switched on.
      hiring: company?.features?.hiring === true,
      demoReset: company?.features?.demoReset === true,
      // Payroll run checks (the Checks and Manual changes tabs of a pay run): only where switched on.
      payrollChecks: company?.features?.payrollChecks === true,
      // Manpower costing (monthly expenses per person and the report by location): only where switched on.
      manpowerCosting: company?.features?.manpowerCosting === true,
      // Monthly costing (a month's cost line by line, payroll figures and bills): only where switched on.
      monthlyCosting: company?.features?.monthlyCosting === true,
      // Headcount today (a card on Company calendar and the Payroll dashboard): only where switched on.
      headcount: company?.features?.headcount === true,
      // HR may change a decision already made (leave, corrections, overtime): only where Sowaka switched it on.
      hrChangesDecisions: company?.features?.hrChangesDecisions === true,
      // Grow › Received in the app (feedback from the manager, team, stakeholders and collaborators): only where switched on.
      feedback360: company?.features?.feedback360 === true,
      // Work email editable in Edit basic details, by HR only: only where switched on.
      emailEdit: company?.features?.emailEdit === true,
      // Suwi in the app (the floating orb and its chat): the company's switch or this person's own, and only
      // for someone who has Suwi on the dashboard.
      suwiApp: suwiAppFor(user, company, grant.access),
    },
  };
}

function toIsoDate(value: Date | undefined): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function timingSafeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export class AuthError extends Error {
  /** An ended account's R6 details (lifecycle companies only); sent beside the message. */
  public readonly accountClosed?: AccountClosed;

  constructor(
    public readonly statusCode: number,
    message: string,
    extra?: { accountClosed?: AccountClosed },
  ) {
    super(message);
    if (extra?.accountClosed) this.accountClosed = extra.accountClosed;
  }
}
