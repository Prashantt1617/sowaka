import { cachedLifecycle, lifecycleReadCacheOn, refreshLifecycle } from './lifecycle/readCache';
import { peekSwr } from './swr-cache';
import {
  attendanceRecords,
  feedbackRecords,
  recognitionNominations,
  users,
  leaves,
  attendanceOverrides,
} from '../config/db';
import { getCompanyConfig } from './company-settings.service';
import { AVATAR_EDGE } from './image-fit';
import {
  FeedbackParameter,
  FeedbackRecordStatus,
} from '../models/feedback.model';
import { User } from '../models/user.model';
import { RecognitionNomination } from '../models/recognition.model';
import { notifyUsers } from './notification.service';
import { optional } from '../utils/optional';
import { assignedParametersFor, assignedParametersForMany } from './kpi.service';
import { currentPeriodFor, cycleInfoFor, previousPeriod } from './cycle';
import { policiesForPeople, policyForUser, shiftPolicyViewOf } from './shift.service';
import { overtimeTemplateFor, withOvertimeRules } from './overtimeTemplate.service';
import { sortLikeMongo } from './admin-scope';
import { markForDay, minutesAfterShiftStart, shiftFor, DEFAULT_AWAY_REASON } from './attendance.service';
import { presignReceiptDownload } from './s3-receipt.service';
import { holidaysForUser } from './holiday.service';
import {
  presignConnectMedia,
  resolveProfilePhoto,
  uploadConnectMedia,
  type ConnectMediaFile,
} from './s3-connect-media.service';

const recognitionCategories = new Set<RecognitionNomination['category']>([
  'artist',
  'mentor',
  'culture',
  'rising',
]);

export interface OrgChartNode {
  userId: string;
  name: string;
  designation: string;
  isSelf: boolean;
  /**
   * True for someone who reports to the person the chart is about. The chain
   * above them is a single line; their own reports hang below it, so a chart
   * still says something for someone at the top of the tree.
   */
  isReport?: boolean;
}

export interface TeamMemberDocumentView {
  name: string;
  url: string;
  type: string | null;
  uploadedAt: string | null;
}

export interface ManagerTeamMemberView {
  userId: string;
  name: string;
  department: string;
  designation: string;
  /** True for the viewer themselves, shown as "(You)" in the team list. */
  isSelf?: boolean;
  /**
   * True for someone who reports to the viewer. It separates the team they
   * lead from the team they belong to — the first is listed by department
   * under them, the second is the core team they sit in.
   */
  reportsToViewer?: boolean;
  /**
   * True for anyone whose reporting line passes through the viewer — a
   * direct report, or a report of a report. Their attendance is the viewer's
   * to see; a peer's or the manager's own is not.
   */
  inViewerChain?: boolean;
  /**
   * How many people report to them. A member who leads a team of their own is
   * offered an expander rather than read as an individual.
   */
  reportCount?: number;
  /** True for the viewer's own manager, shown as "(Manager)" in the team list. */
  isManager?: boolean;
  score: number;
  /** Overall score from the most recent *earlier* period, for the delta pill. */
  previousScore: number | null;
  nextDate: string;
  feedbackStatus: 'pending' | 'saved' | 'sent';
  missedMonths: number;
  parameters: FeedbackParameter[];
  extra: string;
  todayStatus: 'present' | 'not_punched_in';
  /**
   * How today reads on the team card: punched in on time, late, a half day,
   * working away (an approved WFH / client-visit day), on approved leave (or a
   * holiday or week-off HR marked), or not in yet. Graded against the member's
   * own shift, so a manager looking across two shifts sees each person by
   * their own rules.
   */
  todayMark: 'present' | 'late' | 'half_day' | 'wfh' | 'leave' | 'not_in';
  /**
   * Where they are working from today when it is not the office: the reason
   * they gave on an outside punch, or the kind of away day that was approved.
   * An outside punch with no reason reads as working from home. Null in the
   * office or not in.
   */
  todayAway: string | null;
  /** The recognition HR gave them — "Employee of the month" — when there is one. */
  recognitionLabel: string | null;
  birthday: string | null;
  photoUrl: string | null;
  punchIn: string | null;
  punchOut: string | null;
  // Profile detail shown on the manager's read-only view of a report.
  email: string;
  employeeId: string | null;
  joiningDate: string | null;
  employmentType: string | null;
  managerName: string | null;
  orgChart: OrgChartNode[];
  documents: TeamMemberDocumentView[];
  /**
   * The cycle before this one, which is still open to review: whatever the
   * viewer saved or sent for it, on that cycle's own parameters. Only on the
   * viewer's direct reports, the only people they review; null elsewhere.
   */
  previousCycle: {
    period: string;
    feedbackStatus: 'pending' | 'saved' | 'sent';
    score: number;
    parameters: FeedbackParameter[];
    extra: string;
  } | null;
  /** Every sent review for this report, oldest first, for the growth timeline. */
  history: {
    period: string;
    overallScore: number;
    parameters: FeedbackParameter[];
    sentAt: Date;
  }[];
}

/** How many someone may pick, as the onboarding screen says. */
const MAX_INTERESTS = 3;

/**
 * Saves what someone said they are into, from onboarding.
 *
 * The list on the screen may grow or be translated, so whatever is sent is
 * kept rather than checked against a fixed set — only the count and the
 * length of each are held to, since nothing reads these yet and a wrong
 * value here should never cost more than a wrong word in a profile.
 */
export async function updateInterests(userId: string, given: unknown) {
  const user = await users().findOne({ userId });
  if (!user) throw new ManagerError(404, 'User not found');
  const list = Array.isArray(given) ? given : [];
  const interests = [
    ...new Set(
      list
        .map((value) => String(value ?? '').trim())
        .filter(Boolean)
        .map((value) => value.slice(0, 40)),
    ),
  ];
  if (interests.length > MAX_INTERESTS) {
    throw new ManagerError(400, `Choose up to ${MAX_INTERESTS} interests`);
  }
  await users().updateOne({ userId }, { $set: { interests, updatedAt: new Date() } });
  return interests;
}

export async function updateProfilePhoto(userId: string, file: ConnectMediaFile) {
  const user = await users().findOne({ userId });
  if (!user) throw new ManagerError(404, 'User not found');
  let photoUrl: string;
  let objectKey: string;
  try {
    // Stored as it came, with a 256 px copy that every face is drawn from.
    const uploaded = await uploadConnectMedia(userId, file, 'avatar');
    objectKey = uploaded.objectKey;
    photoUrl = await presignConnectMedia(objectKey, AVATAR_EDGE);
  } catch {
    throw new ManagerError(503, 'Photo storage is unavailable');
  }
  // Only the key is persisted. Storing the resolved value put a multi-hundred-KB
  // `data:` URI inside a document that every authenticated request reads.
  await users().updateOne(
    { userId },
    { $set: { profilePhotoKey: objectKey }, $unset: { profilePhotoUrl: '' } },
  );
  return photoUrl;
}

/**
 * The feedback the app has to re-read while it runs: the viewer's own growth
 * history, and where each of their reports stands this cycle.
 *
 * A review stays editable until the cycle closes, so what the app loaded at
 * sign-in goes stale the moment a manager revises one. Kept small and separate
 * from the workspace, which aggregates far more than this needs.
 */
export async function getFeedbackSnapshot(
  managerUserId: string,
  /** The viewer as the auth check already read them. */
  preloaded?: Pick<User, 'org' | 'managerUserId'>,
) {
  const viewer =
    preloaded ??
    (await users().findOne({ userId: managerUserId }, { projection: { _id: 0, org: 1, managerUserId: 1 } }));
  if (!viewer) throw new ManagerError(404, 'User not found');
  // Polled by every open app once a minute, so it is two round trips, not
  // five: everything that needs only the viewer goes out together, then the
  // reports' records for the cycle. Of the approver only the name is used.
  const [approver, cycle, reportRows, ownHistory] = await Promise.all([
    // Only a name, with "Your manager" standing in: not worth failing for.
    viewer.managerUserId
      ? optional(
          'Feedback snapshot approver',
          () => users().findOne({ userId: viewer.managerUserId }, { projection: { _id: 0, name: 1 } }),
          null,
          { userId: managerUserId },
        )
      : Promise.resolve(null),
    cycleInfoFor(viewer.org ?? ''),
    users()
      .find(
        {
          managerUserId,
          org: viewer.org ?? '',
          lifecycleStatus: { $nin: ['offboarded', 'terminated'] },
          hiddenFromDirectory: { $ne: true },
        },
        { projection: { _id: 0, userId: 1 } },
      )
      .toArray(),
    feedbackRecords()
      .find({ employeeUserId: managerUserId, status: 'sent' })
      .sort({ period: 1 })
      .toArray(),
  ]);
  const reportIds = reportRows.map((row) => row.userId);
  const reportRecords = reportIds.length
    ? await feedbackRecords()
        .find({ managerUserId, employeeUserId: { $in: reportIds }, period: cycle.period })
        .toArray()
    : [];

  return {
    period: cycle.period,
    cycleEndsOn: cycle.end,
    managerScore: Number((ownHistory.at(-1)?.overallScore ?? 0).toFixed(1)),
    growthHistory: ownHistory.map((record) => ({
      period: record.period,
      overallScore: Number(record.overallScore.toFixed(1)),
      parameters: record.parameters,
      sentAt: record.sentAt ?? record.updatedAt,
      managerName: approver?.name ?? 'Your manager',
    })),
    team: reportRecords.map((record) => ({
      userId: record.employeeUserId,
      feedbackStatus: record.status,
      score: Number(record.overallScore.toFixed(1)),
      parameters: record.parameters,
      extra: record.extra ?? '',
    })),
  };
}

/** A roster record as the workspace reads it: an inline photo left behind, and marked. */
type RosterUser = User & { hasInlinePhoto?: boolean };

/**
 * The whole company's roster as the workspace reads it: each record bar an inline photo and the
 * exit record. An older account keeps its photo as a base64 data URI of hundreds of KB, and the
 * whole company's of those made this the slowest call the app makes: a photo kept as a link stays,
 * an inline one is marked and read later only for the people shown. The exit record (clearance,
 * settlement notes) is the biggest field on a leaver and nothing here reads it.
 */
async function loadWorkspaceRoster(org: string): Promise<RosterUser[]> {
  return users()
    .aggregate<RosterUser>(
      [
        // Scoped to the company: `managerUserId` alone is not unique across orgs.
        { $match: { org } },
        { $unset: ['exit'] },
        {
          $set: {
            hasInlinePhoto: { $regexMatch: { input: { $ifNull: ['$profilePhotoUrl', ''] }, regex: '^data:' } },
            profilePhotoUrl: {
              $cond: [
                { $regexMatch: { input: { $ifNull: ['$profilePhotoUrl', ''] }, regex: '^data:' } },
                '$$REMOVE',
                '$profilePhotoUrl',
              ],
            },
          },
        },
      ],
      // Every batch at once: a roster past the default first batch of 101 went back for the rest.
      { batchSize: 100_000 },
    )
    .toArray();
}

/**
 * The roster changes slowly (people, managers, photos, shifts) and is most of what the workspace
 * reads, so it is kept per company in memory (lifecycle/readCache: dropped by every write that can
 * touch people, refreshed behind the reader after a minute, warmed with the boards). Today's
 * punches and marks are never kept: they are read fresh on every request. Each request gets its own
 * shallow copies, because the workspace fills in inline photos on the records it shows.
 */
export async function workspaceRoster(org: string, opts: { fresh?: boolean } = {}): Promise<RosterUser[]> {
  const kept = opts.fresh ? await loadWorkspaceRoster(org) : await cachedLifecycle(org, 'mgr-roster', null, () => loadWorkspaceRoster(org));
  return kept.map((user) => ({ ...user }));
}

/**
 * The inline photos (base64 in the record, an older account's) of these people: each kept per person
 * at the company on the API server (`mgr-photos`, dropped like the roster by every write that can touch
 * people). Three people with one were ~370 KB on every open of the workspace, the most it read once the
 * roster was kept.
 */
async function inlinePhotosOf(org: string, userIds: string[]): Promise<Pick<User, 'userId' | 'profilePhotoUrl'>[]> {
  const read = (ids: string[]) => users()
    .find({ userId: { $in: ids } }, { projection: { _id: 0, userId: 1, profilePhotoUrl: 1 } })
    .toArray() as Promise<Pick<User, 'userId' | 'profilePhotoUrl'>[]>;
  if (!lifecycleReadCacheOn() || !org) return read(userIds);
  const each = await Promise.all(userIds.map((userId) => cachedLifecycle(org, 'mgr-photos', { userId }, () => read([userId]).then((rows) => rows[0] ?? null))));
  return each.filter((row): row is Pick<User, 'userId' | 'profilePhotoUrl'> => row !== null);
}

/** The kept roster if there is a usable one, without reading anything (shared: callers must not change it). */
export function keptWorkspaceRoster(org: string): RosterUser[] | undefined {
  return peekSwr<RosterUser[]>(org, 'mgr-roster', null);
}

/** The kept roster worked out again now (the warm-up). */
export function refreshWorkspaceRoster(org: string): Promise<RosterUser[]> {
  return refreshLifecycle(org, 'mgr-roster', null, () => loadWorkspaceRoster(org));
}

export async function getManagerWorkspace(
  managerUserId: string,
  /** The viewer as the auth check already read them, photo aside. */
  preloaded?: Omit<User, 'profilePhotoUrl'>,
) {
  const manager: User | null = preloaded ? { ...preloaded } : await users().findOne({ userId: managerUserId });
  if (!manager) throw new ManagerError(404, 'Manager not found');
  // Everything that depends only on who is asking goes out together: the
  // reads below used to run one after another, and each is a round trip.
  // The company's roster: kept in memory (workspaceRoster), each request on its own copies.
  const rosterFuture = workspaceRoster(manager.org ?? '');
  // Their own manager from that roster (whole records bar the exit and an inline photo, which is
  // filled in below like any shown person's): before, their whole record was read every time, an
  // older account's inline photo with it. Someone the roster does not hold is read as before.
  const approverFuture = manager.managerUserId
    ? rosterFuture.then((roster): User | Promise<User | null> => roster.find((user) => user.userId === manager.managerUserId) ?? users().findOne({ userId: manager.managerUserId! }))
    : Promise.resolve(null);

  // Scoped to the manager's own company: `managerUserId` alone is not unique
  // across orgs, and without this another company's employees can appear in
  // the team list. A user with no org is scoped to their own org — which is
  // no org — rather than falling back to an unscoped query that would hand
  // them every company's roster.
  const orgFilter = { org: manager.org ?? '' };

  // The whole org, so each report's own reporting line can be walked rather
  // than assumed to run through whoever is looking at it.
  const [approver, orgRoster, cycle, companyConfig, orgHolidays, ownPhoto] =
    await Promise.all([
      approverFuture,
      // Every batch at once: a roster past the default first batch of 101
      // went back to the cluster for the rest.
      //
      // Each record bar an inline photo: an older account keeps its photo as
      // a base64 data URI of hundreds of KB, and the whole company's of those
      // made this the slowest call the app makes. A photo kept as a link stays;
      // an inline one is marked, and read below only for the people shown.
      rosterFuture,
      cycleInfoFor(manager.org ?? ''),
      // Company config for the overtime apply flow: which weekdays are
      // week-offs, whether overtime is enabled for this user's department.
      getCompanyConfig(manager.org),
      // Only the holidays this employee observes: their own work location's,
      // plus the all-locations days. Another office's holiday is not a day
      // off here. The list is a side panel; the workspace opens without it.
      optional('Workspace holidays', () => holidaysForUser(manager), [] as Awaited<ReturnType<typeof holidaysForUser>>, { userId: managerUserId }),
      // The one field the auth check left behind, for the viewer's own row.
      preloaded
        ? optional(
            'Workspace own photo',
            () => users().findOne({ userId: managerUserId }, { projection: { _id: 0, profilePhotoUrl: 1, profilePhotoKey: 1 } }),
            null,
            { userId: managerUserId },
          )
        : Promise.resolve(null),
    ]);
  if (ownPhoto) {
    manager.profilePhotoUrl = ownPhoto.profilePhotoUrl;
    manager.profilePhotoKey = ownPhoto.profilePhotoKey;
  }
  const orgUsersById = new Map(orgRoster.map((user) => [user.userId, user]));
  // The viewer's active direct reports, by name: picked from the roster
  // already in hand rather than asked for again.
  const directReports = sortLikeMongo(
    orgRoster.filter(
      (user) =>
        user.managerUserId === managerUserId &&
        !user.hiddenFromDirectory &&
        !['offboarded', 'terminated'].includes(user.lifecycleStatus ?? ''),
    ),
    [['name', 1], ['userId', 1]],
  );

  // Your team is the people you actually work alongside: whoever reports to
  // your manager *and* works in your department, plus your manager heading it,
  // plus your own reports if you have any. Department matters because a large
  // manager's reports can span several of them, and a designer has no reason
  // to see the whole of engineering under the same head.
  const active = (user: User) =>
    !user.hiddenFromDirectory && !['offboarded', 'terminated'].includes(user.lifecycleStatus ?? '');
  const sameDepartment = (user: User) =>
    (user.department ?? '') === (manager.department ?? '');

  const peers = manager.managerUserId
    ? orgRoster.filter(
        (user) =>
          user.managerUserId === manager.managerUserId &&
          user.userId !== managerUserId &&
          active(user) &&
          sameDepartment(user),
      )
    : [];

  const byId = new Map<string, User>();
  // Order matters: the manager heads the list, then you, then the rest.
  if (approver) byId.set(approver.userId, approver);
  byId.set(manager.userId, manager);
  for (const user of [...directReports, ...peers].filter(active)) {
    byId.set(user.userId, user);
  }
  const reports = [...byId.values()];
  // Recognition is limited to the manager's own direct reports — never the
  // peer/manager fallback above.
  const recognitionCandidates = directReports;
  const period = cycle.period;
  const lastPeriod = previousPeriod(period);
  const reportIds = reports.map((report) => report.userId);
  const directReportIds = directReports.map((report) => report.userId);
  const reportEmployeeIds = reports
    .map((report) => report.employeeId)
    .filter((value): value is string => Boolean(value));
  const today = new Date().toISOString().slice(0, 10);
  // HR's marks on today, by Indian date, read alongside everything below.
  const istToday = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
  // The inline photos of the people shown, left out of the roster above.
  const inlinePhotoIds = reports
    .filter((report) => report.userId !== managerUserId && (report as RosterUser).hasInlinePhoto)
    .map((report) => report.userId);
  // Faces only: without them the rows show initials.
  const inlinePhotosPromise = inlinePhotoIds.length
    ? optional(
        'Workspace inline photos',
        () => inlinePhotosOf(manager.org ?? '', inlinePhotoIds),
        [] as Pick<User, 'userId' | 'profilePhotoUrl'>[],
        { userId: managerUserId },
      )
    : Promise.resolve([]);
  // Recognition is a tab of its own: this cycle's nominations, the history,
  // and the names of past nominees who have since left the org (read as soon
  // as the history is in, rather than after everything else). Should any of
  // it fail, the tab is empty and the rest of the workspace stands.
  const recognition = { userId: managerUserId };
  const nominationHistoryPromise = optional(
    'Workspace recognition history',
    () => recognitionNominations().find({ managerUserId }).sort({ period: -1, updatedAt: -1 }).limit(50).toArray(),
    [] as RecognitionNomination[],
    recognition,
  );
  const nomineeUsersPromise = nominationHistoryPromise.then((history) => {
    // The roster is already here; only someone who has since left the org
    // needs a read of their own.
    const missing = [...new Set(history.map((n) => n.employeeUserId))].filter((id) => !orgUsersById.has(id));
    return missing.length
      ? optional(
          'Workspace past nominees',
          () => users().find({ userId: { $in: missing } }).project<{ userId: string; name: string }>({ userId: 1, name: 1 }).toArray(),
          [] as { userId: string; name: string }[],
          recognition,
        )
      : [];
  });
  const todaysMarksPromise = reportIds.length
    ? attendanceOverrides().find({ userId: { $in: reportIds }, workDate: istToday }, { projection: { _id: 0, userId: 1, status: 1 } }).toArray()
    : Promise.resolve([]);
  const [
    currentFeedback,
    latestSent,
    previousSent,
    nominations,
    nominationHistory,
    ownFeedbackHistory,
    reportHistory,
    todaysAttendance,
    assignedByUser,
    policyByUser,
    onLeaveRows,
    myAssigned,
    previousFeedback,
    previousAssignedByUser,
  ] = await Promise.all([
      feedbackRecords().find({ managerUserId, employeeUserId: { $in: reportIds }, period }).toArray(),
      feedbackRecords()
        .aggregate([
          { $match: { managerUserId, employeeUserId: { $in: reportIds }, status: 'sent' } },
          { $sort: { period: -1 } },
          { $group: { _id: '$employeeUserId', record: { $first: '$$ROOT' } } },
        ])
        .toArray(),
      feedbackRecords()
        .aggregate([
          {
            $match: {
              managerUserId,
              employeeUserId: { $in: reportIds },
              status: 'sent',
              period: { $lt: period },
            },
          },
          { $sort: { period: -1 } },
          { $group: { _id: '$employeeUserId', record: { $first: '$$ROOT' } } },
        ])
        .toArray(),
      optional('Workspace nominations', () => recognitionNominations().find({ managerUserId, period }).toArray(), [] as RecognitionNomination[], recognition),
      nominationHistoryPromise,
      feedbackRecords()
        .find({ employeeUserId: managerUserId, status: 'sent' })
        .sort({ period: 1 })
        .toArray(),
      reportIds.length
        ? feedbackRecords()
            .find({ managerUserId, employeeUserId: { $in: reportIds }, status: 'sent' })
            .sort({ period: 1 })
            .toArray()
        : Promise.resolve([]),
      // Today's punches, read fresh every time (never kept): only what a row shows, on the
      // {userId, workDate} and {employeeId, workDate} indexes.
      reportIds.length
        ? attendanceRecords()
            .find({
              workDate: today,
              $or: [
                { userId: { $in: reportIds } },
                ...(reportEmployeeIds.length ? [{ employeeId: { $in: reportEmployeeIds } }] : []),
              ],
            }, { projection: { _id: 0, userId: 1, employeeId: 1, punchIn: 1, punchOut: 1, dayType: 1, 'outsideLocation.punchType': 1, 'outsideLocation.reason': 1 } })
            .toArray()
        : Promise.resolve([]),

      assignedParametersForMany(manager.org ?? '', reportIds, period),
      // The viewer's own shift rides along: it is what their day is graded by.
      // Everyone's org is on the records already in hand, so the policies
      // need not look the people up again first.
      policiesForPeople([manager, ...reports]),
      leaves()
        .find({ userId: { $in: reportIds }, status: 'approved', startDate: { $lte: todayStartUtc() }, endDate: { $gte: todayStartUtc() } })
        .project<{ userId: string }>({ userId: 1 })
        .toArray(),
      // The viewer's own KPIs for this cycle, worded as HR wrote them: a
      // card of their own, shown empty should the read fail.
      optional(
        'Workspace own KPIs',
        () => assignedParametersFor(manager.org ?? '', manager.userId, period, { fallbackToLatest: true }),
        [] as Awaited<ReturnType<typeof assignedParametersFor>>,
        { userId: managerUserId },
      ),
      // The cycle before this one stays open to review (HR, 1 Nov 2026), so
      // a manager who missed it can still write it: what they saved or sent
      // for it, and the parameters HR assigned for that cycle.
      directReportIds.length
        ? feedbackRecords().find({ managerUserId, employeeUserId: { $in: directReportIds }, period: lastPeriod }).toArray()
        : Promise.resolve([]),
      assignedParametersForMany(manager.org ?? '', directReportIds, lastPeriod),
    ]);
  // A report's punch record may be keyed by userId (self-service app punches)
  // or employeeId (SQL-imported punches) — check both, preferring employeeId
  // since every record has one but not every record has userId.
  // Each report is scored on their own assigned parameters, so the blank form
  // the app renders differs per person. Resolved once here rather than per row.

  const attendanceByEmployeeId = new Map(
    todaysAttendance.filter((record) => record.employeeId).map((record) => [record.employeeId, record]),
  );
  const attendanceByUserId = new Map(
    todaysAttendance.filter((record) => record.userId).map((record) => [record.userId, record]),
  );
  const todaysMarks = new Map((await todaysMarksPromise).map((mark) => [mark.userId, mark.status]));
  for (const row of await inlinePhotosPromise) {
    const report = byId.get(row.userId);
    if (report && !report.profilePhotoKey) report.profilePhotoUrl = row.profilePhotoUrl;
  }
  const todaysRecordFor = (report: (typeof reports)[number]) =>
    (report.employeeId && attendanceByEmployeeId.get(report.employeeId)) ||
    attendanceByUserId.get(report.userId);
  const awayLabelFor = (record: ReturnType<typeof todaysRecordFor>): string | null => {
    if (!record) return null;
    // Only the punch-in's note says where the day was worked. A punch-out
    // taken from outside closes a day that was worked wherever the punch-in
    // said, and must not relabel it.
    if (record.outsideLocation?.punchType === 'in') {
      return record.outsideLocation.reason || DEFAULT_AWAY_REASON;
    }
    return (
      { wfh: DEFAULT_AWAY_REASON, client_visit: 'Client visit', office_visit: 'Office visit' } as Record<string, string>
    )[record.dayType ?? ''] ?? null;
  };
  // Resolve nominee names for the current + historical nominations (a past
  // nominee may no longer be a direct report).
  const nomineeIds = [...new Set(nominationHistory.map((n) => n.employeeUserId))];
  const nomineeUsers = await nomineeUsersPromise;
  const nomineeName = new Map<string, string>([
    ...nomineeIds.flatMap((id) => (orgUsersById.has(id) ? [[id, orgUsersById.get(id)!.name] as const] : [])),
    ...nomineeUsers.map((u) => [u.userId, u.name] as const),
  ]);
  const ownFeedback = ownFeedbackHistory.at(-1);

  const currentByEmployee = new Map(
    currentFeedback.map((record) => [record.employeeUserId, record]),
  );
  const previousCycleByEmployee = new Map(
    previousFeedback.map((record) => [record.employeeUserId, record]),
  );
  const latestByEmployee = new Map(
    latestSent.map((value) => {
      const record = value.record as { employeeUserId: string; period: string; overallScore: number };
      return [record.employeeUserId, record] as const;
    }),
  );
  const historyByEmployee = new Map<string, typeof reportHistory>();
  for (const record of reportHistory) {
    const list = historyByEmployee.get(record.employeeUserId) ?? [];
    list.push(record);
    historyByEmployee.set(record.employeeUserId, list);
  }
  const previousByEmployee = new Map(
    previousSent.map((value) => {
      const record = value.record as { employeeUserId: string; overallScore: number };
      return [record.employeeUserId, record.overallScore] as const;
    }),
  );
  const nextDate = endOfCurrentMonth().toISOString().slice(0, 10);
  // Who is on approved leave today, read above with the rest of the team.
  const onLeaveToday = new Set(onLeaveRows.map((row) => row.userId));
  const todayMarkFor = async (
    report: (typeof reports)[number],
    record: ReturnType<typeof todaysRecordFor>,
  ): Promise<ManagerTeamMemberView['todayMark']> => {
    // HR's mark on today outranks the punches. A holiday or week-off HR gave
    // reads as leave: off today and owing nothing. The released app knows no
    // other way to say that, and "not in" would read as absent.
    const hr = todaysMarks.get(report.userId);
    if (hr) {
      if (hr === 'present' || hr === 'half_day') return hr;
      if (hr === 'on_leave' || hr === 'week_off' || hr === 'holiday') return 'leave';
      return 'not_in';
    }
    if (onLeaveToday.has(report.userId)) return 'leave';
    const away = record?.dayType === 'wfh' || record?.dayType === 'client_visit' || record?.dayType === 'office_visit';
    if (away) return 'wfh';
    if (!record?.punchIn) return 'not_in';
    const policy = shiftFor(policyByUser.get(report.userId) ?? (await policyForUser(report.userId)), record.punchIn, report.location);
    if (policy.lateMarkingEnabled !== false && minutesAfterShiftStart(record.punchIn, policy.startTime) > policy.lateGraceMinutes) {
      return 'late';
    }
    // Only a finished day can be short: with the punch-out still to come,
    // the missing-punch-out mark would call everyone mid-shift a half day.
    if (!record.punchOut) return 'present';
    return markForDay(policy, record.punchIn, record.punchOut) === 'Half Day' ? 'half_day' : 'present';
  };
  const rosterById = new Map(orgRoster.map((user) => [user.userId, user]));
  const team: ManagerTeamMemberView[] = await Promise.all(reports.map(async (report) => {
    const current = currentByEmployee.get(report.userId);
    const latest = latestByEmployee.get(report.userId);
    const todaysRecord = todaysRecordFor(report);
    return {
      todayMark: await todayMarkFor(report, todaysRecord),
      todayAway: awayLabelFor(todaysRecord),
      recognitionLabel: report.recognition?.label?.trim() || null,
      userId: report.userId,
      name: report.name,
      department: report.department ?? report.designation ?? 'Team',
      isManager: report.userId === manager.managerUserId,
      isSelf: report.userId === manager.userId,
      reportsToViewer: report.managerUserId === manager.userId,
      inViewerChain: reportsUpTo(report, manager.userId, rosterById),
      reportCount: orgRoster.filter(
        (user) =>
          user.managerUserId === report.userId &&
          user.userId !== report.userId &&
          !user.hiddenFromDirectory &&
          !['offboarded', 'terminated'].includes(user.lifecycleStatus ?? ''),
      ).length,
      designation: report.designation ?? '',
      score: current?.overallScore ?? latest?.overallScore ?? 0,
      previousScore: previousByEmployee.get(report.userId) ?? null,
      nextDate,
      feedbackStatus: current?.status ?? 'pending',
      missedMonths: current ? 0 : monthsSince(latest?.period, period),
      // Always the parameters HR has assigned for this cycle, with whatever
      // was already scored carried across. A draft saved before HR changed
      // the assignment used to be sent back as-is, and the form then posted a
      // set the server refuses — leaving that person unreviewable.
      parameters: reconcileParameters(
        assignedByUser.get(report.userId) ?? [],
        current?.parameters,
      ),
      extra: current?.extra ?? '',
      previousCycle: report.managerUserId === manager.userId && report.userId !== manager.userId
        ? (() => {
            const record = previousCycleByEmployee.get(report.userId);
            return {
              period: lastPeriod,
              feedbackStatus: record?.status ?? 'pending',
              score: Number((record?.overallScore ?? 0).toFixed(1)),
              parameters: reconcileParameters(
                previousAssignedByUser.get(report.userId) ?? [],
                record?.parameters,
              ),
              extra: record?.extra ?? '',
            };
          })()
        : null,
      todayStatus: todaysRecord?.punchIn ? 'present' : 'not_punched_in',
      birthday: report.birthday ? report.birthday.toISOString().slice(0, 10) : null,
      photoUrl: (await resolveProfilePhoto(report)) ?? null,
      punchIn: todaysRecord?.punchIn ? todaysRecord.punchIn.toISOString() : null,
      punchOut: todaysRecord?.punchOut ? todaysRecord.punchOut.toISOString() : null,
      email: report.email,
      employeeId: report.employeeId ?? null,
      joiningDate: report.joiningDate ? report.joiningDate.toISOString().slice(0, 10) : null,
      employmentType: report.employeeType ?? null,
      // Their own manager — not the viewer, who may be a peer, a report, or
      // two levels up.
      managerName: (report.managerUserId && orgUsersById.get(report.managerUserId)?.name) || null,
      // Reporting line from the top of the chain down to this report. The chain
      // is walked from `managerUserId` links already loaded above.
      orgChart: buildOrgChart(report, orgUsersById),
      history: (historyByEmployee.get(report.userId) ?? []).map((record) => ({
        period: record.period,
        overallScore: Number(record.overallScore.toFixed(1)),
        parameters: record.parameters,
        sentAt: record.sentAt ?? record.updatedAt,
      })),
      documents: await Promise.all((report.documents ?? []).map(async (document) => ({
        name: document.name,
        // Uploaded through the dashboard: a stored file, presigned per read.
        url: document.objectKey
          ? await presignReceiptDownload(document.objectKey, document.name).catch(() => '')
          : document.url ?? '',
        type: document.type ?? null,
        uploadedAt: document.uploadedAt ? document.uploadedAt.toISOString() : null,
      }))),
    };
  }));

  // The shift the app grades a day against: half-day and full-day hour
  // thresholds, plus the grace either side of the shift window. HR sets these
  // per shift in the dashboard; the app must not carry its own copy.
  // Whether they may claim overtime and how far back: their overtime template's answer (on the shift
  // template until 7 Dec 2026), sent in the same two fields the app has always read.
  const shift = withOvertimeRules(
    shiftPolicyViewOf(policyByUser.get(manager.userId) ?? (await policyForUser(manager.userId))),
    await overtimeTemplateFor(manager),
  );

  // Every gate applies, and the app hides the action rather than letting
  // someone fill a form the server will refuse: HR can switch off one person,
  // a whole team, or the shift they are on (its template's answer, or the
  // org's under Policies › Overtime).
  const overtimeEnabled =
    manager.overtimeEligible !== false &&
    !companyConfig.overtimeDisabledDepartments.includes((manager.department ?? '').trim()) &&
    shift.overtimeEligible;
  return {
    period,
    // The day the cycle closes, so the app can say how long a review it has
    // already shared stays open to edits.
    cycleEndsOn: cycle.end,
    approverName: approver?.name ?? 'Your manager',
    // Whether anyone reviews this person. `approverName` falls back to a
    // placeholder when nobody does, so the app cannot tell from the name alone
    // — and someone at the top of the tree has no "your feedback" to wait for.
    hasManager: Boolean(approver),
    // The viewer's own KPIs for this cycle, worded as HR wrote them. A month
    // nobody has reviewed yet shows these, so someone knows what they will be
    // measured on before the review arrives — once it does, the manager's
    // notes take their place.
    myParameters: myAssigned.map(
      (p) => ({
        parameterId: p.id,
        name: p.title,
        description: p.description,
        weight: p.weight,
        score: 0,
        note: '',
      }),
    ),
    // The viewer's own reporting line, so their profile shows the same chart
    // their team members' profiles do.
    myOrgChart: buildOrgChart(manager, orgUsersById),
    // How far up the tree they sit, which decides how their team reads:
    // 1 works alongside peers, 2 also leads people, 3 leads leaders and sees
    // the teams beneath them rather than individuals.
    teamLevel: directReports.some((report) =>
      orgRoster.some(
        (user) =>
          user.managerUserId === report.userId &&
          user.userId !== report.userId &&
          !user.hiddenFromDirectory &&
          !['offboarded', 'terminated'].includes(user.lifecycleStatus ?? ''),
      ),
    )
      ? 3
      : directReports.length > 0
        ? 2
        : 1,
    managerScore: Number((ownFeedback?.overallScore ?? 0).toFixed(1)),
    weekoffDays: companyConfig.weekoffDays,
    shift,
    overtimeEnabled,
    holidays: orgHolidays.map((holiday) => ({
      date: holiday.date.toISOString().slice(0, 10),
      name: holiday.name,
    })),
    growthHistory: ownFeedbackHistory.map((record) => ({
      period: record.period,
      overallScore: Number(record.overallScore.toFixed(1)),
      parameters: record.parameters,
      sentAt: record.sentAt ?? record.updatedAt,
      managerName: approver?.name ?? 'Your manager',
    })),
    team,
    recognitionCandidates: recognitionCandidates.map((employee) => ({
      userId: employee.userId,
      name: employee.name,
      department: employee.department ?? employee.designation ?? 'Team',
      score: 0,
      nextDate,
      feedbackStatus: 'pending' as const,
      missedMonths: 0,
      parameters: blankParameters(assignedByUser.get(employee.userId) ?? []),
      extra: '',
    })),
    nominations: nominations.map((nomination) => ({
      category: nomination.category,
      employeeUserId: nomination.employeeUserId,
      employeeName: nomineeName.get(nomination.employeeUserId) ?? 'Teammate',
      reason: nomination.reason ?? '',
    })),
    recognitionHistory: nominationHistory.map((nomination) => ({
      period: nomination.period,
      category: nomination.category,
      employeeUserId: nomination.employeeUserId,
      employeeName: nomineeName.get(nomination.employeeUserId) ?? 'Teammate',
      reason: nomination.reason ?? '',
      createdAt: (nomination.createdAt ?? nomination.updatedAt)?.toISOString?.() ?? undefined,
    })),
  };
}

/** The shortest comment a sent review may carry on each parameter. */
export const FEEDBACK_NOTE_MIN = 75;

export async function upsertFeedback(
  managerUserId: string,
  employeeUserId: string,
  input: {
    status: string;
    parameters: unknown;
    extra?: string;
    /**
     * The cycle the review is for: this one (the default) or the one before
     * it, which stays open until this one closes. Nothing older.
     */
    period?: string;
  },
) {
  const employee = await requireDirectReport(managerUserId, employeeUserId);
  const status = input.status.trim().toLowerCase() as FeedbackRecordStatus;
  if (status !== 'saved' && status !== 'sent') {
    throw new ManagerError(400, 'Feedback status must be saved or sent');
  }

  // What this employee is scored on comes from HR's assignment for this cycle.
  // There is no default set, so an unassigned employee cannot be reviewed —
  // scoring someone against parameters nobody chose for them is worse than
  // blocking until HR decides.
  const org = employee.org ?? '';
  const period = await reviewablePeriod(org, input.period);
  // A review already sent this cycle stays sent: editing it until the cycle
  // closes is allowed, but a later Save must not quietly pull it back to a
  // draft the employee can no longer see.
  const previous = await feedbackRecords().findOne({ managerUserId, employeeUserId, period });
  const effectiveStatus: FeedbackRecordStatus = previous?.status === 'sent' ? 'sent' : status;
  const assigned = await assignedParametersFor(org, employeeUserId, period);
  if (!assigned.length) {
    throw new ManagerError(
      409,
      'No KPI parameters are assigned to this employee for this cycle. Ask HR to assign them.',
    );
  }
  if (!Array.isArray(input.parameters) || input.parameters.length !== assigned.length) {
    throw new ManagerError(400, 'All feedback parameters are required');
  }
  const parameters = input.parameters.map((value, index) => {
    const parameter = value as Partial<FeedbackParameter>;
    const expected = assigned[index];
    const score = Number(parameter.score);
    const note = String(parameter.note ?? '').trim();
    // The id has to be sent and has to match: a client that omitted it used to
    // skip this check entirely and be trusted positionally, which is exactly
    // how a stale form scores the wrong parameter.
    if (!parameter.parameterId) {
      throw new ManagerError(400, 'Each feedback parameter must carry its parameterId');
    }
    if (parameter.parameterId !== expected.id) {
      throw new ManagerError(409, 'These parameters have changed. Reload before saving.');
    }
    if (!Number.isFinite(score) || score < 0 || score > 5) {
      throw new ManagerError(400, 'Feedback scores must be between 0 and 5');
    }
    if (effectiveStatus === 'sent' && score === 0) {
      throw new ManagerError(400, 'A score is required for every parameter before sending');
    }
    // No practical cap on what a manager writes (24 Nov 2026); 5,000 characters only guards the record.
    if (note.length > 5000) throw new ManagerError(400, 'Feedback note is too long');
    // A sent review explains every score in words (HR asked for it on
    // 31 Oct 2026): a draft may still be half written. A review sent before
    // the rule keeps its shorter comments until one of them is rewritten.
    const previousNote = (previous?.parameters ?? []).find((p) => p.parameterId === expected.id)?.note ?? '';
    const sendingNow = status === 'sent' && previous?.status !== 'sent';
    if (effectiveStatus === 'sent' && note.length < FEEDBACK_NOTE_MIN && (sendingNow || note !== previousNote)) {
      throw new ManagerError(
        400,
        `Write at least ${FEEDBACK_NOTE_MIN} characters in each comment before sending. "${expected.title}" has ${note.length}.`,
      );
    }
    // Copy is snapshotted so the review still reads correctly if HR later
    // renames or archives the parameter.
    return {
      parameterId: expected.id,
      name: expected.title,
      // Snapshotted with the copy: re-weighting the template later must not
      // restate what this review meant.
      weight: expected.weight,
      score,
      note,
    } as FeedbackParameter;
  });
  const extra = String(input.extra ?? '').trim();
  if (extra.length > 2000) throw new ManagerError(400, 'Additional feedback is too long');
  // Weighted mean. Weights are percentages summing to 100, so the result stays
  // on the same 0-5 scale as each parameter: 0.5x5 + 0.3x5 + 0.2x5 = 5.
  const totalWeight = parameters.reduce((sum, p) => sum + (p.weight ?? 0), 0);
  const overallScore = totalWeight > 0
    ? parameters.reduce((sum, p) => sum + p.score * (p.weight ?? 0), 0) / totalWeight
    : parameters.reduce((sum, p) => sum + p.score, 0) / parameters.length;
  const now = new Date();
  const existing = previous;
  const record = await feedbackRecords().findOneAndUpdate(
    { managerUserId, employeeUserId, period },
    {
      $set: {
        status: effectiveStatus,
        parameters,
        extra,
        overallScore,
        updatedAt: now,
        // The first send stamps the time; a later edit keeps that stamp, so
        // the review reads as submitted when it was, not when it was tweaked.
        ...(effectiveStatus === 'sent' && !existing?.sentAt ? { sentAt: now } : {}),
      },
      $setOnInsert: { managerUserId, employeeUserId, period, createdAt: now },
    },
    { upsert: true, returnDocument: 'after' },
  );
  // The first send tells the employee their review is there to read (spec
  // row 27). An edit to a review already sent says nothing more.
  if (effectiveStatus === 'sent' && previous?.status !== 'sent') {
    const month = new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' })
      .format(new Date(`${period}-01T00:00:00.000Z`));
    void notifyUsers([employeeUserId], {
      scenario: 'feedback_shared',
      title: `Your manager shared your ${month} feedback`,
      body: 'Tap to read it',
      actorUserId: managerUserId,
      data: { destination: 'grow_feedback', view: 'mine', period, feedbackId: String(record?._id ?? '') },
    }).catch(() => undefined);
  }
  return record;
}

export async function nominateForRecognition(
  managerUserId: string,
  categoryInput: string,
  employeeUserId: string,
  reasonInput?: string,
) {
  const category = categoryInput.trim().toLowerCase() as RecognitionNomination['category'];
  if (!recognitionCategories.has(category)) {
    throw new ManagerError(400, 'Recognition category is invalid');
  }
  const reason = reasonInput?.trim();
  if (!reason) throw new ManagerError(400, 'Please add a reason for the nomination');
  if (reason.length > 500) throw new ManagerError(400, 'Nomination reason is too long');
  await requireRecognitionCandidate(managerUserId, employeeUserId);
  const now = new Date();
  const period = currentPeriod();
  await recognitionNominations().updateOne(
    { managerUserId, period, category },
    {
      $set: { employeeUserId, reason, updatedAt: now },
      $setOnInsert: { managerUserId, period, category, createdAt: now },
    },
    { upsert: true },
  );
  // No notification: nominations are outside the notification spec until
  // recognition ships (Rules sheet, "Recognition").
  return { period, category, employeeUserId, reason };
}

/**
 * The cycle a review may be written for: the live one, or the one before it
 * (HR asked on 1 Nov 2026 that a month missed can still be reviewed in the
 * next). Asked for nothing, the live one. Anything older, or in the future,
 * is refused rather than quietly moved.
 */
export async function reviewablePeriod(org: string, asked?: string, now = new Date()): Promise<string> {
  const current = await currentPeriodFor(org, now);
  const wanted = String(asked ?? '').trim();
  if (!wanted || wanted === current) return current;
  if (wanted === previousPeriod(current)) return wanted;
  throw new ManagerError(
    400,
    'Feedback can be given for this cycle or the previous one only.',
  );
}

async function requireDirectReport(managerUserId: string, employeeUserId: string) {
  const employee = await users().findOne({ userId: employeeUserId });
  if (!employee) throw new ManagerError(404, 'Employee not found');
  if (employee.managerUserId !== managerUserId) {
    throw new ManagerError(403, 'Only a direct report can be selected');
  }
  return employee;
}

async function requireRecognitionCandidate(managerUserId: string, employeeUserId: string) {
  const [manager, employee] = await Promise.all([
    users().findOne({ userId: managerUserId }),
    users().findOne({ userId: employeeUserId }),
  ]);
  if (!manager) throw new ManagerError(404, 'Manager not found');
  if (!employee || ['offboarded', 'terminated'].includes(employee.lifecycleStatus)) {
    throw new ManagerError(404, 'Employee not found');
  }
  const sameCompany = manager.org && employee.org === manager.org;
  if (!sameCompany && employee.managerUserId !== managerUserId) {
    throw new ManagerError(403, 'Only an active employee in your company can be selected');
  }
}

/**
 * Reporting line shown on a report's profile, ordered top-down:
 * the manager's own manager (when there is one), the manager, then the report.
 */
/**
 * This employee's own reporting line, top of the chain down to them.
 *
 * It used to be assembled from the *viewer's* line — [viewer's manager, viewer,
 * employee] — which was right only when the viewer happened to be that person's
 * manager. Anyone else looking at the profile saw their own chain with a
 * stranger pinned on the end, so two people under different managers appeared
 * to share one, and a viewer could show up twice in their own chart.
 *
 * Walked from `managerUserId`, with each id visited once: a reporting loop in
 * the data stops the walk instead of looping forever.
 */
export function buildOrgChart(report: User, byUserId: Map<string, User>): OrgChartNode[] {
  const node = (user: User, isSelf: boolean): OrgChartNode => ({
    userId: user.userId,
    name: user.name,
    designation: user.designation ?? user.department ?? '',
    isSelf,
  });

  const chain: User[] = [];
  const seen = new Set<string>([report.userId]);
  let current: User | undefined = report.managerUserId
    ? byUserId.get(report.managerUserId)
    : undefined;
  while (current && !seen.has(current.userId)) {
    seen.add(current.userId);
    chain.unshift(current);
    current = current.managerUserId ? byUserId.get(current.managerUserId) : undefined;
  }

  // Whoever reports to them, so the head of the tree — who has no chain above
  // them at all — still gets a chart worth showing.
  const directReports = [...byUserId.values()]
    .filter((user) => user.managerUserId === report.userId && user.userId !== report.userId)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((user) => ({ ...node(user, false), isReport: true }));

  return [
    ...chain.map((user) => node(user, false)),
    node(report, true),
    ...directReports,
  ];
}

/**
 * @deprecated Calendar-month fallback. Prefer `currentPeriodFor(org)`, which
 * honours the org's configured cycle start day; this remains only for callers
 * that have no org to hand.
 */
/** Midnight UTC today, the day leave ranges are compared against. */
function todayStartUtc(): Date {
  return new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
}

function currentPeriod(date = new Date()): string {
  return date.toISOString().slice(0, 7);
}

function endOfCurrentMonth(date = new Date()): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
}

function monthsSince(previous: string | undefined, current: string): number {
  if (!previous) return 0;
  const [currentYear, currentMonth] = current.split('-').map(Number);
  const [previousYear, previousMonth] = previous.split('-').map(Number);
  return Math.max(0, currentYear * 12 + currentMonth - (previousYear * 12 + previousMonth) - 1);
}

/**
 * A blank form for an employee's assigned parameters. Empty when HR has not
 * assigned any — the app shows the "no KPIs assigned" state rather than an
 * arbitrary default set.
 */
/**
 * The current assignment, carrying over scores and notes from a draft written
 * against an older one. Matched on the parameter id, falling back to the name
 * for drafts written before ids were stored.
 */
function reconcileParameters(
  assigned: Array<{
    id: string;
    title: string;
    description?: string;
    weight: number;
  }>,
  saved: FeedbackParameter[] | undefined,
): FeedbackParameter[] {
  const blanks = blankParameters(assigned);
  if (!saved?.length) return blanks;
  const byId = new Map(saved.map((p) => [p.parameterId, p]));
  const byName = new Map(saved.map((p) => [p.name, p]));
  return blanks.map((blank) => {
    const previous = byId.get(blank.parameterId) ?? byName.get(blank.name);
    return previous
      ? { ...blank, score: previous.score, note: previous.note }
      : blank;
  });
}

function blankParameters(
  assigned: Array<{
    id: string;
    title: string;
    description?: string;
    weight: number;
  }>,
): FeedbackParameter[] {
  return assigned.map((p) => ({
    parameterId: p.id,
    name: p.title,
    // HR's guidance for this parameter. The app's hint line reads it; without
    // it every hint fell back to copy hard-coded in the app.
    description: p.description,
    // Carried onto the blank form so the app can show what each parameter is
    // worth before anything is scored.
    weight: p.weight,
    score: 0,
    note: '',
  }));
}

export class ManagerError extends Error {
  constructor(public readonly statusCode: number, message: string) {
    super(message);
  }
}

/** Whether the viewer sits anywhere above this person's reporting line. */
export function reportsUpTo(person: User, viewerId: string, byId: Map<string, User>): boolean {
  const seen = new Set<string>();
  let current: User | undefined = person;
  while (current?.managerUserId && !seen.has(current.managerUserId)) {
    if (current.managerUserId === viewerId) return true;
    seen.add(current.managerUserId);
    current = byId.get(current.managerUserId);
  }
  return false;
}
