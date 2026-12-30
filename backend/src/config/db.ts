import type { Feedback360PersonQuestions, Feedback360Reply, Feedback360Reviewers, Feedback360Settings, Feedback360Summary, Feedback360Window } from '../models/feedback360.model';
import type { GrowGoal, GrowGoalQuarter } from '../models/goals.model';
import type { EmployeeDetails } from '../models/employeeDetails.model';
import { webcrypto } from 'node:crypto';

// MongoDB's SCRAM auth relies on the Web Crypto global, which Node < 20 does not
// expose by default. Polyfill it before any driver connection runs. (Harmless on Node 20+.)
if (!globalThis.crypto) {
  (globalThis as typeof globalThis & { crypto: Crypto }).crypto = webcrypto as unknown as Crypto;
}

import { Collection, Db, MongoClient } from 'mongodb';
import { env } from './env';
import { tracked } from './writeTrack';
import { AuthSessionDocument, OtpChallenge } from '../models/auth.model';
import { User } from '../models/user.model';
import type { AppTourEvent } from '../models/app-tour.model';
import { Office } from '../models/office.model';
import { Leave } from '../models/leave.model';
import { Company } from '../models/company.model';
import { FeedbackRecord } from '../models/feedback.model';
import { Holiday } from '../models/holiday.model';
import { RecognitionNomination } from '../models/recognition.model';
import { OvertimeRequest } from '../models/overtime.model';
import type { ClaimProject, ClaimProjectWord } from '../models/claim-project.model';
import type { ManpowerExpense, ManpowerExpenseHead } from '../models/manpowerCost.model';
import type { CostingBill, CostingMonth, CostingSetup } from '../models/monthlyCosting.model';
import { ReimbursementClaim } from '../models/reimbursement.model';
import { ConnectPost } from '../models/connect.model';
import { AudienceList } from '../models/audience-list.model';
import { Game, GameScore } from '../models/game.model';
import { GameCatalogEntry } from '../models/game-catalog.model';
import { GameProgress } from '../models/game-progress.model';
import { SantaEvent, SantaMember } from '../models/secret-santa.model';
import { GameChallenge } from '../models/game-challenge.model';
import {
  RelayEvent,
  RelayPresence,
  RelayItem,
  RelayTeam,
  RelayTeamProgress,
} from '../models/relay.model';
import { AppNotification, DeviceToken } from '../models/notification.model';
import { AttendanceDeviceKey, AttendanceMarkRemoval, AttendanceOverride, AttendanceRecord, AttendanceRegularization } from '../models/attendance.model';
import type { IntegrationKey } from '../models/integration.model';
import { PayHead } from '../models/payHead.model';
import { StateStatutoryRule } from '../models/statutoryRule.model';
import { StatutoryConfigRow } from '../models/statutoryConfig.model';
import { StatutorySettings } from '../models/statutorySettings.model';
import { SalaryStructure } from '../models/salaryStructure.model';
import { SalaryTemplate } from '../models/salaryTemplate.model';
import { PaidDaysTemplate } from '../models/paidDaysTemplate.model';
import { OvertimeTemplate } from '../models/overtimeTemplate.model';
import { PayrollRun, Payslip } from '../models/payrollRun.model';
import type { PayrollRunChange, PayrollRunReview } from '../models/payrollRunCheck.model';
import { ExitSettlement } from '../models/exitSettlement.model';
import { PayrollPeriodSetting } from '../models/payrollPeriod.model';
import { EmployeePaymentDetails } from '../models/employeePayment.model';
import { TaxDeclarationRow, TdsConfigRow } from '../models/tds.model';
import { FlexibleSplit, InvestmentProof } from '../models/employeePayroll.model';
import { KpiAssignment, KpiParameter, KpiTemplate } from '../models/kpi.model';
import { LeaveBalanceAdjustment, LeaveYearEnd, OrgShiftPolicy, ShiftAssignment, ShiftTemplate } from '../models/shift.model';
import { ReimbursementType } from '../models/reimbursement-type.model';
import { ConnectBlock, ContentReport } from '../models/moderation.model';
import { TalkSession } from '../models/talk.model';
import { GardenNote } from '../models/garden.model';
import { CareWriting, JournalEntry, PairQuiz } from '../models/care.model';
import { SupportEvent, SupportMessage, SupportTicket, SupportTopicList } from '../models/support.model';
import { PolicyAcknowledgement, PolicyDocument } from '../models/policy-document.model';
import { AppPage } from '../models/app-page.model';
import { EmployeeActivity } from '../models/employee-activity.model';
import { SetupItem } from '../models/setupTracker.model';
import { FaceChallenge, FaceLivenessSession, FaceVerification } from '../models/face.model';
import type { WhatsappMessage } from '../models/whatsapp.model';
import { Placement, PlacementClient, PlacementCustomer } from '../models/placement.model';
import type {
  CandidateAccount, CandidateDocument, CheckinAnswers, DateChangeRequest, HandoverItem, Journey, JourneyTask, Letter, LetterTemplate,
  LifecycleFile, LifecycleTemplate, Meeting, MeetingNotes, Offer, OneOnOneNote, PeopleToMeet, ProbationMonth, Resignation, StarterTask, SurveyResponse,
} from '../models/lifecycle.model';

let client: MongoClient | null = null;
let db: Db | null = null;

export async function connectDb(): Promise<Db> {
  if (db) return db;
  if (!env.mongoUri) {
    throw new Error('MONGODB_URI is not configured');
  }

  // Compress the wire. Every result set crosses a link that has measured
  // anywhere from 300ms to 45s for the same 1,400 documents; sending fewer
  // bytes is the one lever that helps whatever the link is doing. zlib is
  // built into Node, so nothing native to install, and Atlas negotiates it.
  //
  // maxConnecting: the driver opens at most two connections at a time by
  // default, and each new one to Atlas is a TLS and auth handshake of about a
  // second from a slow link. A page that asks for twenty things at once then
  // waited for connections two by two. Ten at a time ramps the pool up in one
  // step; the pool's ceiling (maxPoolSize) is unchanged.
  //
  // The pool: the cluster is about 200 ms away, so every connection is held
  // that long per query, and a hundred of them (the driver's default) ran out
  // when the whole company opened the app at once. A request that cannot get
  // one waits at most mongoWaitQueueMs and fails, rather than queueing until
  // the proxy gives up and every later request queues behind it.
  client = new MongoClient(env.mongoUri, {
    // Checks count the bytes each command brings back (lifecycle:consistency); never on the server.
    ...(process.env.MONGODB_MONITOR_COMMANDS === '1' ? { monitorCommands: true } : {}),
    compressors: ['zlib'],
    maxConnecting: 10,
    maxPoolSize: env.mongoMaxPool,
    minPoolSize: env.mongoMinPool,
    waitQueueTimeoutMS: env.mongoWaitQueueMs,
  });
  await client.connect();
  db = client.db(env.mongoDbName);
  await ensureIndexes(db);
  return db;
}

/** The client (for checks that listen to its command events; see MONGODB_MONITOR_COMMANDS). */
export function dbClient(): MongoClient | null {
  return client;
}

export function getDb(): Db {
  if (!db) {
    throw new Error('Database not connected. Call connectDb() first.');
  }
  return db;
}

/** Every Face ID check, pass or fail; a passed one carries its single-use punch token. */
export interface FacePhoneLog {
  org: string;
  userId: string;
  at: Date;
  summary: string;
}
/** Face ID tries as the phones saw them (face-id.service logPhoneTry); expire after 30 days. */
export function facePhoneLogs(): Collection<FacePhoneLog> {
  return getDb().collection<FacePhoneLog>('face_phone_logs');
}

/**
 * The face crops of a burst the server's screen detector refused (unsure or
 * a screen), with both sides' scores: kept 7 days so a real face refused can
 * be looked at and the detector tuned on it, then deleted by Mongo itself.
 */
export interface FaceRefusedBurst {
  org: string;
  userId: string;
  at: Date;
  expiresAt: Date;
  challengeId: string;
  verdict: 'uncertain' | 'spoof';
  spoofServer: number | null;
  scores: number[];
  spoofPhone?: number;
  crops: Buffer[];
}
export function faceRefusedBursts(): Collection<FaceRefusedBurst> {
  return getDb().collection<FaceRefusedBurst>('face_refused_bursts');
}

export function faceVerifications(): Collection<FaceVerification> {
  return getDb().collection<FaceVerification>('face_verifications');
}

export function faceLivenessSessions(): Collection<FaceLivenessSession> {
  return getDb().collection<FaceLivenessSession>('face_liveness_sessions');
}

/** Light checks the server set (face-id.service issueFaceChallenge); each used once, gone when it expires. */
export function faceChallenges(): Collection<FaceChallenge> {
  return getDb().collection<FaceChallenge>('face_challenges');
}

export function otpChallenges(): Collection<OtpChallenge> {
  return getDb().collection<OtpChallenge>('otp_challenges');
}

export function authSessions(): Collection<AuthSessionDocument> {
  return getDb().collection<AuthSessionDocument>('auth_sessions');
}

export function users(): Collection<User> {
  // Noted inside a write request, so the kept onboarding board can patch its names (writeTrack.ts).
  return tracked('users', getDb().collection<User>('users'));
}

export function leaves(): Collection<Leave> {
  return getDb().collection<Leave>('leaves');
}

export function companies(): Collection<Company> {
  return getDb().collection<Company>('companies');
}

export function holidays(): Collection<Holiday> {
  return getDb().collection<Holiday>('holidays');
}

export function feedbackRecords(): Collection<FeedbackRecord> {
  return getDb().collection<FeedbackRecord>('feedback_records');
}

// ─── Feedback from everyone around a person (models/feedback360.model.ts) ───
export function feedback360Settings(): Collection<Feedback360Settings> { return getDb().collection<Feedback360Settings>('feedback360_settings'); }
export function feedback360Windows(): Collection<Feedback360Window> { return getDb().collection<Feedback360Window>('feedback360_windows'); }
export function feedback360Reviewers(): Collection<Feedback360Reviewers> { return getDb().collection<Feedback360Reviewers>('feedback360_reviewers'); }
export function feedback360Replies(): Collection<Feedback360Reply> { return getDb().collection<Feedback360Reply>('feedback360_replies'); }
export function feedback360Summaries(): Collection<Feedback360Summary> { return getDb().collection<Feedback360Summary>('feedback360_summaries'); }
export function feedback360PersonQuestions(): Collection<Feedback360PersonQuestions> { return getDb().collection<Feedback360PersonQuestions>('feedback360_person_questions'); }
// ─── Grow › Goals (models/goals.model.ts) ───
export function growGoalQuarters(): Collection<GrowGoalQuarter> { return getDb().collection<GrowGoalQuarter>('grow_goal_quarters'); }
export function growGoals(): Collection<GrowGoal> { return getDb().collection<GrowGoal>('grow_goals'); }

export function recognitionNominations(): Collection<RecognitionNomination> {
  return getDb().collection<RecognitionNomination>('recognition_nominations');
}

export function overtimeRequests(): Collection<OvertimeRequest> {
  return getDb().collection<OvertimeRequest>('overtime_requests');
}

export function reimbursementClaims(): Collection<ReimbursementClaim> {
  return getDb().collection<ReimbursementClaim>('reimbursement_claims');
}

export function connectPosts(): Collection<ConnectPost> {
  return getDb().collection<ConnectPost>('connect_posts');
}

/** Runs of the app's Sowaka tour, as the phones report them (app-tour-events.service). */
export function appTourEvents(): Collection<AppTourEvent> {
  return getDb().collection<AppTourEvent>('app_tour_events');
}

export function connectMedia(): Collection<{
  objectKey: string;
  contentType: string;
  size: number;
  bytes: Buffer;
  createdAt: Date;
}> {
  return getDb().collection('connect_media');
}

/** Connect: each person's saved audience lists ("custom lists"); see AudienceList. */
export function audienceLists(): Collection<AudienceList> {
  return getDb().collection<AudienceList>('audience_lists');
}

export function contentReports(): Collection<ContentReport> {
  return getDb().collection<ContentReport>('content_reports');
}

export function connectBlocks(): Collection<ConnectBlock> {
  return getDb().collection<ConnectBlock>('connect_blocks');
}

export function games(): Collection<Game> {
  return getDb().collection<Game>('games');
}

export function gameScores(): Collection<GameScore> {
  return getDb().collection<GameScore>('game_scores');
}

/** How far each person has got in a levelled web game (Meow); see game-progress.service. */
export function gameProgress(): Collection<GameProgress> {
  return getDb().collection<GameProgress>('game_progress');
}

/** Secret Santa: a company's events (the current one is `active`), and each person's answer and wishlist. */
export function santaEvents(): Collection<SantaEvent> {
  return getDb().collection<SantaEvent>('santa_events');
}

export function santaMembers(): Collection<SantaMember> {
  return getDb().collection<SantaMember>('santa_members');
}

/** The Games tab's games, one document per game; see GameCatalogEntry. */
export function gameCatalog(): Collection<GameCatalogEntry> {
  return getDb().collection<GameCatalogEntry>('game_catalog');
}

/** Each company's policies as the app shows them, one document per policy; see PolicyDocument. */
export function policyDocuments(): Collection<PolicyDocument> {
  return getDb().collection<PolicyDocument>('policy_documents');
}

export function policyAcknowledgements(): Collection<PolicyAcknowledgement> {
  return getDb().collection<PolicyAcknowledgement>('policy_acknowledgements');
}

/** Colleagues challenging each other to a catalog game; see GameChallenge. */
export function gameChallenges(): Collection<GameChallenge> {
  return getDb().collection<GameChallenge>('game_challenges');
}

export function relayEvents(): Collection<RelayEvent> {
  return getDb().collection<RelayEvent>('relay_events');
}

export function relayTeams(): Collection<RelayTeam> {
  return getDb().collection<RelayTeam>('relay_teams');
}

export function relayItems(): Collection<RelayItem> {
  return getDb().collection<RelayItem>('relay_items');
}

export function relayProgress(): Collection<RelayTeamProgress> {
  return getDb().collection<RelayTeamProgress>('relay_progress');
}

export function relayPresence(): Collection<RelayPresence> {
  return getDb().collection<RelayPresence>('relay_presence');
}

export function deviceTokens(): Collection<DeviceToken> {
  return getDb().collection<DeviceToken>('device_tokens');
}

export function notifications(): Collection<AppNotification> {
  return getDb().collection<AppNotification>('notifications');
}

export function attendanceRecords(): Collection<AttendanceRecord> {
  return getDb().collection<AttendanceRecord>('attendance_records');
}

/** Keys a company's own computer sends its attendance machine's punches with (device-punch.service.ts). */
export function attendanceDeviceKeys(): Collection<AttendanceDeviceKey> {
  return getDb().collection<AttendanceDeviceKey>('attendance_device_keys');
}

/** Keys a company's own server reads its data with (integration.service.ts). */
export function integrationKeys(): Collection<IntegrationKey> {
  return getDb().collection<IntegrationKey>('integration_keys');
}

export function attendanceRegularizations(): Collection<AttendanceRegularization> {
  return getDb().collection<AttendanceRegularization>('attendance_regularizations');
}

export function shiftTemplates(): Collection<ShiftTemplate> {
  return getDb().collection<ShiftTemplate>('shift_templates');
}

export function shiftAssignments(): Collection<ShiftAssignment> {
  return getDb().collection<ShiftAssignment>('shift_assignments');
}

export function offices(): Collection<Office> {
  return getDb().collection<Office>('offices');
}

export function shiftPolicies(): Collection<OrgShiftPolicy> {
  return getDb().collection<OrgShiftPolicy>('shift_policies');
}

export function leaveBalanceAdjustments(): Collection<LeaveBalanceAdjustment> {
  return getDb().collection<LeaveBalanceAdjustment>('leave_balance_adjustments');
}

export function leaveYearEnds(): Collection<LeaveYearEnd> {
  return getDb().collection<LeaveYearEnd>('leave_year_ends');
}

export function claimProjects(): Collection<ClaimProject> {
  return getDb().collection<ClaimProject>('claim_projects');
}

export function claimProjectWords(): Collection<ClaimProjectWord> {
  return getDb().collection<ClaimProjectWord>('claim_project_words');
}

export function reimbursementTypes(): Collection<ReimbursementType> {
  return getDb().collection<ReimbursementType>('reimbursement_types');
}

export function payHeads(): Collection<PayHead> {
  return getDb().collection<PayHead>('pay_heads');
}

export function attendanceOverrides(): Collection<AttendanceOverride> {
  return getDb().collection<AttendanceOverride>('attendance_overrides');
}

/** Late or left-early marks HR took off a day. */
export function attendanceMarkRemovals(): Collection<AttendanceMarkRemoval> {
  return getDb().collection<AttendanceMarkRemoval>('attendance_mark_removals');
}

export function statutoryRules(): Collection<StateStatutoryRule> {
  return getDb().collection<StateStatutoryRule>('statutory_rules');
}

export function statutorySettings(): Collection<StatutorySettings> {
  return getDb().collection<StatutorySettings>('statutory_settings');
}

export function salaryStructures(): Collection<SalaryStructure> {
  return getDb().collection<SalaryStructure>('salary_structures');
}

export function salaryTemplates(): Collection<SalaryTemplate> {
  return getDb().collection<SalaryTemplate>('salary_templates');
}

export function paidDaysTemplates(): Collection<PaidDaysTemplate> {
  return getDb().collection<PaidDaysTemplate>('paid_days_templates');
}

export function overtimeTemplates(): Collection<OvertimeTemplate> {
  return getDb().collection<OvertimeTemplate>('overtime_templates');
}

export function payrollRuns(): Collection<PayrollRun> {
  return getDb().collection<PayrollRun>('payroll_runs');
}

/** Figures HR changed by hand on a draft run, with the reason (features.payrollChecks). */
export function payrollRunChanges(): Collection<PayrollRunChange> {
  return getDb().collection<PayrollRunChange>('payroll_run_changes');
}

/** Check rows HR accepted on a run, with the reason (features.payrollChecks). */
export function payrollRunReviews(): Collection<PayrollRunReview> {
  return getDb().collection<PayrollRunReview>('payroll_run_reviews');
}

/** A company's lines and columns for monthly costing (features.monthlyCosting). */
export function monthlyCostingSetups(): Collection<CostingSetup> {
  return getDb().collection<CostingSetup>('monthly_costing_setups');
}

/** A month's figures line by line (features.monthlyCosting). */
/** Bills entered per line and column, OK'd before they count (features.monthlyCosting). */
export function monthlyCostingBills(): Collection<CostingBill> {
  return getDb().collection<CostingBill>('monthly_costing_bills');
}

export function monthlyCostingMonths(): Collection<CostingMonth> {
  return getDb().collection<CostingMonth>('monthly_costing_months');
}

/** The company's own expense heads for manpower costing (features.manpowerCosting). */
export function manpowerExpenseHeads(): Collection<ManpowerExpenseHead> {
  return getDb().collection<ManpowerExpenseHead>('manpower_expense_heads');
}

/** One person's expenses for one month, an amount per head (features.manpowerCosting). */
export function manpowerExpenses(): Collection<ManpowerExpense> {
  return getDb().collection<ManpowerExpense>('manpower_expenses');
}

export function payrollPeriods(): Collection<PayrollPeriodSetting> {
  return getDb().collection<PayrollPeriodSetting>('payroll_periods');
}

export function employeePaymentDetails(): Collection<EmployeePaymentDetails> {
  return getDb().collection<EmployeePaymentDetails>('employee_payment_details');
}

/** The national statutory figures, one row per FY (payroll_statutory_configs). */
export function statutoryConfigs(): Collection<StatutoryConfigRow> {
  return getDb().collection<StatutoryConfigRow>('payroll_statutory_configs');
}

export function tdsConfigs(): Collection<TdsConfigRow> {
  return getDb().collection<TdsConfigRow>('tds_configs');
}

export function taxDeclarations(): Collection<TaxDeclarationRow> {
  return getDb().collection<TaxDeclarationRow>('tax_declarations');
}

/** Employees' flexible splits (app › Payroll › Change my split). */
export function flexibleSplits(): Collection<FlexibleSplit> {
  return getDb().collection<FlexibleSplit>('flexible_splits');
}

/** The proofs behind employees' investment declarations. */
export function investmentProofs(): Collection<InvestmentProof> {
  return getDb().collection<InvestmentProof>('investment_proofs');
}

export function payslips(): Collection<Payslip> {
  return getDb().collection<Payslip>('payslips');
}

/** Final settlements of people who have left, one per person (exitSettlement.service). */
export function exitSettlements(): Collection<ExitSettlement> {
  return getDb().collection<ExitSettlement>('exit_settlements');
}

// ─── Employee lifecycle (models/lifecycle.model.ts, docs/lifecycle/CONTRACT.md) ───
export function lifecycleTemplates(): Collection<LifecycleTemplate> { return getDb().collection<LifecycleTemplate>('lifecycle_templates'); }
// The onboarding board is built from these: a write request notes what it wrote (writeTrack.ts), so the
// kept board is patched for those journeys rather than read again whole.
export function journeys(): Collection<Journey> { return tracked('journeys', getDb().collection<Journey>('lifecycle_journeys')); }
export function journeyTasks(): Collection<JourneyTask> { return tracked('tasks', getDb().collection<JourneyTask>('lifecycle_journey_tasks')); }
export function offers(): Collection<Offer> { return tracked('offers', getDb().collection<Offer>('lifecycle_offers')); }
export function candidateAccounts(): Collection<CandidateAccount> { return getDb().collection<CandidateAccount>('lifecycle_candidate_accounts'); }
export function candidateDocuments(): Collection<CandidateDocument> { return getDb().collection<CandidateDocument>('lifecycle_candidate_documents'); }
export function lifecycleFiles(): Collection<LifecycleFile> { return getDb().collection<LifecycleFile>('lifecycle_files'); }
/** Documents and details on each employee's profile (services/employeeDetails.service.ts); _id is `${org}:${userId}`. */
export function employeeDetails(): Collection<EmployeeDetails> { return getDb().collection<EmployeeDetails>('employee_details'); }
export function letterTemplates(): Collection<LetterTemplate> { return getDb().collection<LetterTemplate>('lifecycle_letter_templates'); }
export function letters(): Collection<Letter> { return getDb().collection<Letter>('lifecycle_letters'); }
export function dateChangeRequests(): Collection<DateChangeRequest> { return getDb().collection<DateChangeRequest>('lifecycle_date_requests'); }
export function peopleToMeet(): Collection<PeopleToMeet> { return getDb().collection<PeopleToMeet>('lifecycle_people_to_meet'); }
export function starterTasks(): Collection<StarterTask> { return getDb().collection<StarterTask>('lifecycle_starter_tasks'); }
export function oneOnOneNotes(): Collection<OneOnOneNote> { return getDb().collection<OneOnOneNote>('lifecycle_one_on_one_notes'); }
export function lifecycleMeetings(): Collection<Meeting> { return getDb().collection<Meeting>('lifecycle_meetings'); }
export function meetingNotes(): Collection<MeetingNotes> { return getDb().collection<MeetingNotes>('lifecycle_meeting_notes'); }
export function probationMonths(): Collection<ProbationMonth> { return getDb().collection<ProbationMonth>('lifecycle_probation_months'); }
/** Final designs: the joiner's check-in answers (FINAL-DESIGNS.md). */
export function checkinAnswers(): Collection<CheckinAnswers> { return getDb().collection<CheckinAnswers>('lifecycle_checkin_answers'); }
export function surveyResponses(): Collection<SurveyResponse> { return getDb().collection<SurveyResponse>('lifecycle_survey_responses'); }
export function resignations(): Collection<Resignation> { return getDb().collection<Resignation>('lifecycle_resignations'); }
export function handoverItems(): Collection<HandoverItem> { return getDb().collection<HandoverItem>('lifecycle_handover_items'); }

/** WhatsApp messages both ways, with Meta's delivery updates (models/whatsapp.model.ts). */
export function whatsappMessages(): Collection<WhatsappMessage> { return getDb().collection<WhatsappMessage>('whatsapp_messages'); }

export function kpiParameters(): Collection<KpiParameter> {
  return getDb().collection<KpiParameter>('kpi_parameters');
}

export function kpiTemplates(): Collection<KpiTemplate> {
  return getDb().collection<KpiTemplate>('kpi_templates');
}

export function kpiAssignments(): Collection<KpiAssignment> {
  return getDb().collection<KpiAssignment>('kpi_assignments');
}

export function talkSessions(): Collection<TalkSession> {
  return getDb().collection<TalkSession>('talk_sessions');
}

export function gardenNotes(): Collection<GardenNote> {
  return getDb().collection<GardenNote>('gratitude_notes');
}

export function journalEntries(): Collection<JournalEntry> {
  return getDb().collection<JournalEntry>('care_journal_entries');
}

/** One document per catalogue: `{ id: 'catalog', ...CareCatalog }`. */
export function careContent(): Collection<{ id: string } & Record<string, unknown>> {
  return getDb().collection('care_content');
}

export function pairQuizzes(): Collection<PairQuiz> {
  return getDb().collection<PairQuiz>('care_pair_quizzes');
}

export function careWritings(): Collection<CareWriting> {
  return getDb().collection<CareWriting>('care_writings');
}

/** Support desk: one row per ticket an employee raises. */
export function supportTickets(): Collection<SupportTicket> {
  return getDb().collection<SupportTicket>('support_tickets');
}

/** Support desk: the thread of each ticket. */
export function supportMessages(): Collection<SupportMessage> {
  return getDb().collection<SupportMessage>('support_messages');
}

/** Support desk: append-only audit trail of each ticket. */
export function supportEvents(): Collection<SupportEvent> {
  return getDb().collection<SupportEvent>('support_events');
}

/** Support desk: one running ticket number per org. */
export function supportCounters(): Collection<{ org: string; seq: number }> {
  return getDb().collection<{ org: string; seq: number }>('support_counters');
}

/** Support desk: a company's own ticket types; none means the defaults. */
export function supportTopics(): Collection<SupportTopicList> {
  return getDb().collection<SupportTopicList>('support_topics');
}

/** Pages the app shows inside its own tabs (the Games tab's home), one per key; see AppPage. */
export function appPages(): Collection<AppPage> {
  return getDb().collection<AppPage>('app_pages');
}

/** Setup › Setup tracker: Sowaka's questions and HR's answers; see SetupItem. */
export function setupItems(): Collection<SetupItem> {
  return getDb().collection<SetupItem>('setup_items');
}

/** Each employee's change history, newest first on their profile; see EmployeeActivity. */
export function employeeActivity(): Collection<EmployeeActivity> {
  return getDb().collection<EmployeeActivity>('employee_activity');
}

/** Placements (see models/placement.model.ts): a placement agency's clients, candidates and placements. */
export function placementClients(): Collection<PlacementClient> {
  return getDb().collection<PlacementClient>('placement_clients');
}

export function placementCustomers(): Collection<PlacementCustomer> {
  return getDb().collection<PlacementCustomer>('placement_customers');
}

export function placements(): Collection<Placement> {
  return getDb().collection<Placement>('placements');
}

export async function ensureIndexes(database: Db): Promise<void> {
  // Secret Squad: an office's sessions and who plays where, read on every Games home and inbox.
  await database.collection('secret_squad_sessions').createIndex({ id: 1 });
  await database.collection('secret_squad_offices').createIndex({ org: 1, userId: 1 });
  // One HR mark per person per day; the calendars read them by person and range.
  await database.collection('attendance_overrides').createIndex({ org: 1, userId: 1, workDate: 1 }, { unique: true });
  await database.collection('attendance_mark_removals').createIndex({ org: 1, userId: 1, workDate: 1 }, { unique: true });
  await database.collection('attendance_mark_removals').createIndex({ userId: 1, workDate: 1 });
  await database.collection('paid_days_templates').createIndex({ org: 1, code: 1 }, { unique: true });
  // Feedback from everyone around a person: Grow › Received reads one person's periods at a time.
  await database.collection('feedback360_settings').createIndex({ org: 1 }, { unique: true });
  await database.collection('feedback360_windows').createIndex({ org: 1, period: 1 }, { unique: true });
  await database.collection('feedback360_reviewers').createIndex({ org: 1, subjectUserId: 1, period: 1, group: 1 }, { unique: true });
  await database.collection('feedback360_replies').createIndex({ org: 1, subjectUserId: 1, period: 1 });
  await database.collection('feedback360_replies').createIndex({ org: 1, period: 1, subjectUserId: 1, giverUserId: 1, group: 1 }, { unique: true });
  await database.collection('feedback360_summaries').createIndex({ org: 1, subjectUserId: 1, period: 1, group: 1 }, { unique: true });
  await database.collection('feedback360_replies').createIndex({ org: 1, giverUserId: 1, period: 1 });
  await database.collection('feedback360_reviewers').createIndex({ org: 1, period: 1, giverUserIds: 1 });
  await database.collection('feedback360_person_questions').createIndex({ org: 1, subjectUserId: 1, group: 1 }, { unique: true });
  await database.collection('grow_goal_quarters').createIndex({ org: 1, quarter: 1 }, { unique: true });
  await database.collection('grow_goals').createIndex({ org: 1, userId: 1, quarter: 1 }, { unique: true });
  await database.collection('grow_goals').createIndex({ id: 1 }, { unique: true });
  await database.collection('overtime_templates').createIndex({ org: 1, code: 1 }, { unique: true });
  await database.collection('setup_items').createIndex({ org: 1, key: 1 }, { unique: true });
  // Payroll run checks: a run's manual changes and reviewed rows, read whenever the run's checks are.
  await database.collection('payroll_run_changes').createIndex({ org: 1, runId: 1, at: 1 });
  await database.collection('payroll_run_reviews').createIndex({ org: 1, runId: 1, checkId: 1, key: 1 }, { unique: true });
  // Manpower costing: one head per name in a company, one row of expenses per person per month.
  await database.collection('manpower_expense_heads').createIndex({ org: 1, nameKey: 1 }, { unique: true });
  await database.collection('manpower_expenses').createIndex({ org: 1, period: 1, userId: 1 }, { unique: true });
  // Monthly costing: one set-up per company, one document per company per month.
  await database.collection('monthly_costing_setups').createIndex({ org: 1 }, { unique: true });
  await database.collection('monthly_costing_months').createIndex({ org: 1, period: 1 }, { unique: true });
  await database.collection('monthly_costing_bills').createIndex({ org: 1, period: 1, lineId: 1, columnId: 1 });
  // One national statutory row per financial year.
  await database.collection('payroll_statutory_configs').createIndex({ fy: 1 }, { unique: true });
  // The app's Payroll screens: one split per person per starting month, one proof per declared item.
  await database.collection('flexible_splits').createIndex({ org: 1, userId: 1, effectiveFrom: 1 }, { unique: true });
  await database.collection('investment_proofs').createIndex({ org: 1, userId: 1, fy: 1, item: 1 }, { unique: true });
  await database.collection('investment_proofs').createIndex({ org: 1, fy: 1, status: 1 });
  // The reads name people and days but not the org, which the unique key leads with.
  await database.collection('attendance_overrides').createIndex({ userId: 1, workDate: 1 });
  // The phones' Face ID try records: read by person and time, gone after 30 days.
  await database.collection('face_phone_logs').createIndex({ org: 1, userId: 1, at: -1 });
  await database.collection('face_phone_logs').createIndex({ at: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });
  await database.collection('face_challenges').createIndex({ id: 1 }, { unique: true });
  await database.collection('face_challenges').createIndex({ userId: 1, createdAt: -1 });
  await database.collection('face_challenges').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  // Refused bursts' crops: read by person and time, gone 7 days after (expiresAt).
  await database.collection('face_refused_bursts').createIndex({ org: 1, userId: 1, at: -1 });
  await database.collection('face_refused_bursts').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await database
    .collection<OtpChallenge>('otp_challenges')
    .createIndex({ email: 1 }, { unique: true });

  const sessionsCollection = database.collection<AuthSessionDocument>('auth_sessions');
  await sessionsCollection.createIndex({ tokenHash: 1 }, { unique: true });
  await sessionsCollection.createIndex({ userId: 1 });
  await sessionsCollection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });

  const talk = database.collection<TalkSession>('talk_sessions');
  await talk.createIndex({ id: 1 }, { unique: true });
  // A counsellor's slot is taken once: the same start twice is refused at the
  // index, not only by the check that runs before it.
  await talk.createIndex(
    { counsellorUserId: 1, startsAt: 1 },
    { unique: true, partialFilterExpression: { status: 'booked' } },
  );
  await talk.createIndex({ clientUserId: 1, startsAt: -1 });

  const garden = database.collection<GardenNote>('gratitude_notes');
  await garden.createIndex({ id: 1 }, { unique: true });
  // The garden and the timeline are one read per company per season; a tree
  // is one read per person.
  await garden.createIndex({ org: 1, season: 1, createdAt: -1 });
  await garden.createIndex({ toUserId: 1, season: 1 });
  await garden.createIndex({ fromUserId: 1, createdAt: -1 });

  const writings = database.collection<CareWriting>('care_writings');
  await writings.createIndex({ id: 1 }, { unique: true });
  // One piece of writing per person per key; a letter has its own key.
  await writings.createIndex({ userId: 1, key: 1 }, { unique: true });
  await database.collection('care_content').createIndex({ id: 1 }, { unique: true });
  await database.collection('app_pages').createIndex({ key: 1 }, { unique: true });
  // One group per recipient, kind and post: two first events can't make two.
  await database.collection('notification_groups').createIndex({ key: 1 }, { unique: true });
  // One quiz of each kind per person; a partner finds it by its link.
  const pairs = database.collection<PairQuiz>('care_pair_quizzes');
  await pairs.createIndex({ userId: 1, kind: 1 }, { unique: true });
  await pairs.createIndex({ code: 1 }, { unique: true });

  const journal = database.collection<JournalEntry>('care_journal_entries');
  await journal.createIndex({ id: 1 }, { unique: true });
  // A person's week, oldest first; the digest walks every person the same way.
  await journal.createIndex({ userId: 1, createdAt: 1 });

  const supportTicketsCollection = database.collection<SupportTicket>('support_tickets');
  await supportTicketsCollection.createIndex({ id: 1 }, { unique: true });
  await supportTicketsCollection.createIndex({ org: 1, ticketNo: 1 }, { unique: true });
  await database.collection('support_counters').createIndex({ org: 1 }, { unique: true });
  await database.collection('support_topics').createIndex({ org: 1 }, { unique: true });
  // A head's New / Assigned / All lists.
  await supportTicketsCollection.createIndex({ org: 1, status: 1, lastMessageAt: -1 });
  // Each desk, and the sweep that returns a departed assignee's tickets.
  await supportTicketsCollection.createIndex({ org: 1, assigneeUserId: 1, status: 1 });
  // The app's list of one's own tickets.
  await supportTicketsCollection.createIndex({ requesterUserId: 1, lastMessageAt: -1 });
  const supportMessagesCollection = database.collection<SupportMessage>('support_messages');
  await supportMessagesCollection.createIndex({ id: 1 }, { unique: true });
  await supportMessagesCollection.createIndex({ ticketId: 1, createdAt: 1 });
  const supportEventsCollection = database.collection<SupportEvent>('support_events');
  await supportEventsCollection.createIndex({ id: 1 }, { unique: true });
  await supportEventsCollection.createIndex({ ticketId: 1, createdAt: 1 });

  const usersCollection = database.collection<User>('users');
  // Legacy index from the earlier auth-only schema (keyed on `id`); replaced by `userId`.
  await usersCollection.dropIndex('id_1').catch(() => undefined);
  await usersCollection.createIndex({ email: 1 }, { unique: true });
  await usersCollection.createIndex({ userId: 1 }, { unique: true });
  await usersCollection.createIndex({ employeeId: 1 }, { unique: true, sparse: true });
  await usersCollection.createIndex({ managerUserId: 1 });
  await usersCollection.createIndex({ org: 1 });
  await usersCollection.createIndex({ department: 1 });

  const leavesCollection = database.collection<Leave>('leaves');
  await leavesCollection.createIndex({ userId: 1 });
  await leavesCollection.createIndex({ status: 1 });
  await leavesCollection.createIndex({ userId: 1, startDate: -1 });
  await leavesCollection.createIndex({ userId: 1, status: 1, startDate: 1, endDate: 1 });

  const feedbackCollection = database.collection<FeedbackRecord>('feedback_records');
  await feedbackCollection.createIndex(
    { managerUserId: 1, employeeUserId: 1, period: 1 },
    { unique: true },
  );
  await feedbackCollection.createIndex({ employeeUserId: 1, period: -1 });

  const nominationsCollection =
    database.collection<RecognitionNomination>('recognition_nominations');
  await nominationsCollection.createIndex(
    { managerUserId: 1, period: 1, category: 1 },
    { unique: true },
  );

  const overtimeCollection = database.collection<OvertimeRequest>('overtime_requests');
  await overtimeCollection.createIndex({ userId: 1, createdAt: -1 });
  // The waiting requests only (Suwi's lists look each person's up with a status filter).
  await overtimeCollection.createIndex({ userId: 1, status: 1 });
  await overtimeCollection.createIndex({ managerUserId: 1, status: 1, createdAt: -1 });

  const reimbursementCollection =
    database.collection<ReimbursementClaim>('reimbursement_claims');
  await reimbursementCollection.createIndex({ userId: 1, createdAt: -1 });
  // The waiting requests only (Suwi's lists look each person's up with a status filter).
  await reimbursementCollection.createIndex({ userId: 1, status: 1 });
  await reimbursementCollection.createIndex({ managerUserId: 1, status: 1, createdAt: -1 });
  // A project's claims (merge and move), only on claims that have one.
  await reimbursementCollection.createIndex({ projectId: 1 }, { sparse: true });
  // Claim projects: one per name in a company, one decision per typed wording.
  await database.collection<ClaimProject>('claim_projects').createIndex({ org: 1, nameKey: 1 }, { unique: true });
  await database.collection<ClaimProjectWord>('claim_project_words').createIndex({ org: 1, key: 1 }, { unique: true });

  await database.collection<Company>('companies').createIndex({ id: 1 }, { unique: true });

  const holidaysCollection = database.collection<Holiday>('holidays');
  await holidaysCollection.dropIndex('org_1_date_1').catch(() => undefined);
  await holidaysCollection.createIndex({ org: 1, state: 1, date: 1 }, { unique: true });
  await holidaysCollection.createIndex({ org: 1, state: 1, date: -1 });

  // Tour runs: counted per post (people who started / finished), and one person's recent lines.
  await database.collection('app_tour_events').createIndex({ org: 1, postId: 1, event: 1 });
  await database.collection('app_tour_events').createIndex({ org: 1, userId: 1, at: -1 });

  const connectCollection = database.collection<ConnectPost>('connect_posts');
  await connectCollection.createIndex({ id: 1 }, { unique: true });
  await connectCollection.createIndex({ systemKey: 1 }, { unique: true, sparse: true });
  await connectCollection.createIndex({ org: 1, publishedAt: -1 });
  await connectCollection.createIndex({ org: 1, 'audience.department': 1, publishedAt: -1 });
  // A list post is read by the people snapshotted onto it.
  await connectCollection.createIndex({ org: 1, 'audience.userIds': 1, publishedAt: -1 });

  // One owner's lists by id, and one name per owner whatever its case.
  const audienceListsCollection = database.collection<AudienceList>('audience_lists');
  await audienceListsCollection.createIndex({ id: 1 }, { unique: true });
  await audienceListsCollection.createIndex({ ownerUserId: 1, nameKey: 1 }, { unique: true });

  const reportsCollection = database.collection<ContentReport>('content_reports');
  await reportsCollection.createIndex({ id: 1 }, { unique: true });
  await reportsCollection.createIndex({ org: 1, status: 1, createdAt: -1 });
  // One open report per person per piece of content: reporting twice should
  // not put the same complaint in HR's queue twice. `commentId` is absent on
  // post reports, and a sparse-free compound index treats that as null, which
  // is exactly the distinction wanted.
  await reportsCollection.createIndex({ reporterUserId: 1, postId: 1, commentId: 1 });

  const blocksCollection = database.collection<ConnectBlock>('connect_blocks');
  await blocksCollection.createIndex({ userId: 1, blockedUserId: 1 }, { unique: true });
  await blocksCollection.createIndex({ userId: 1, createdAt: -1 });

  const gamesCollection = database.collection<Game>('games');
  await gamesCollection.createIndex({ id: 1 }, { unique: true });
  await gamesCollection.createIndex({ org: 1, active: 1, updatedAt: -1 });
  const scoresCollection = database.collection<GameScore>('game_scores');
  await scoresCollection.createIndex({ gameId: 1, userId: 1 }, { unique: true });
  await scoresCollection.createIndex({ gameId: 1, score: -1, achievedAt: 1 });
  // One row per person per company per game. A new collection, so the build costs nothing.
  await database.collection<GameProgress>('game_progress').createIndex({ org: 1, userId: 1, gameKey: 1 }, { unique: true });
  // Secret Santa: one current event a company, one row a person an event.
  await database.collection<SantaEvent>('santa_events').createIndex({ org: 1 }, { unique: true, partialFilterExpression: { active: true }, name: 'santa_one_active_per_org' });
  await database.collection<SantaMember>('santa_members').createIndex({ eventId: 1, userId: 1 }, { unique: true });
  await database.collection<GameCatalogEntry>('game_catalog').createIndex({ key: 1 }, { unique: true });
  // Which version each game is at, read from the index alone (keptReads.ts): a game's document carries its
  // whole page, and the Games list only needs to know whether one changed.
  await database.collection<GameCatalogEntry>('game_catalog').createIndex({ key: 1, active: 1, updatedAt: 1 });
  // One document per policy per company, and how a company's are found.
  await database.collection<PolicyDocument>('policy_documents').createIndex({ org: 1, key: 1 }, { unique: true });
  await database.collection<PolicyAcknowledgement>('policy_acknowledgements').createIndex({ org: 1, userId: 1, key: 1 }, { unique: true });
  const challengesCollection = database.collection<GameChallenge>('game_challenges');
  await challengesCollection.createIndex({ id: 1 }, { unique: true });
  // Each player's list, newest first, and the counts that cap open challenges.
  await challengesCollection.createIndex({ challengerUserId: 1, status: 1, createdAt: -1 });
  await challengesCollection.createIndex({ opponentUserId: 1, status: 1, createdAt: -1 });
  // The sweep that expires what nobody finished in time.
  await challengesCollection.createIndex({ status: 1, expiresAt: 1 });
  // What each player has already been paid today, for the daily and same-pair caps.
  await challengesCollection.createIndex({ 'awards.userId': 1, gameKey: 1, closedAt: -1 });

  const tokensCollection = database.collection<DeviceToken>('device_tokens');
  await tokensCollection.createIndex({ token: 1 }, { unique: true });
  await tokensCollection.createIndex({ userId: 1 });
  const notificationsCollection = database.collection<AppNotification>('notifications');
  await notificationsCollection.createIndex({ id: 1 }, { unique: true });
  await notificationsCollection.createIndex({ userId: 1, createdAt: -1 });
  await notificationsCollection.createIndex({ userId: 1, readAt: 1, createdAt: -1 });
  // Deleting a post takes its notifications with it. Only those about a post
  // are indexed, which leaves out every reminder and request.
  await notificationsCollection.createIndex(
    { 'data.postId': 1 },
    { partialFilterExpression: { 'data.postId': { $exists: true } } },
  );

  const attendanceCollection = database.collection<AttendanceRecord>('attendance_records');
  await attendanceCollection.createIndex({ sourceKey: 1 }, { unique: true });
  await attendanceCollection.createIndex({ userId: 1, workDate: 1 });
  await attendanceCollection.createIndex({ employeeId: 1, workDate: 1 });
  // Machine days still waiting for their window to close (device-punch.service settleMachineDays): a handful at most.
  await attendanceCollection.createIndex({ machineOutPending: 1, workDate: 1 }, { partialFilterExpression: { machineOutPending: true } });
  // A sender's key is looked up by its hash on every call.
  await database.collection('attendance_device_keys').createIndex({ keyHash: 1 }, { unique: true });
  // An integration key is looked up by its hash on every call.
  await database.collection('integration_keys').createIndex({ keyHash: 1 }, { unique: true });
  const regularizationsCollection =
    database.collection<AttendanceRegularization>('attendance_regularizations');
  await regularizationsCollection.createIndex({ userId: 1, workDate: 1, status: 1 });
  await regularizationsCollection.createIndex({ managerUserId: 1, status: 1, createdAt: -1 });

  const payHeadsCollection = database.collection<PayHead>('pay_heads');
  // Codes are the stable reference used by Salary Structures, unique per org.
  await payHeadsCollection.createIndex({ org: 1, code: 1 }, { unique: true });
  await payHeadsCollection.createIndex({ org: 1, category: 1, name: 1 });

  const statutoryRulesCollection = database.collection<StateStatutoryRule>('statutory_rules');
  // One rule set per org per state; the payroll run resolves by (org, state).
  await statutoryRulesCollection.createIndex({ org: 1, state: 1 }, { unique: true });

  const salaryStructuresCollection = database.collection<SalaryStructure>('salary_structures');
  // One salary structure per employee in v1 (Salary Revision history comes later).
  await salaryStructuresCollection.createIndex({ org: 1, userId: 1 }, { unique: true });

  const salaryTemplatesCollection = database.collection<SalaryTemplate>('salary_templates');
  // Template codes are the stable reference used by Salary Structures, unique per org.
  await salaryTemplatesCollection.createIndex({ org: 1, code: 1 }, { unique: true });

  const payrollRunsCollection = database.collection<PayrollRun>('payroll_runs');
  // One run per org per period (a rejected run is replaced on recreate).
  await payrollRunsCollection.createIndex({ org: 1, period: 1 }, { unique: true });
  await payrollRunsCollection.createIndex({ org: 1, status: 1, period: -1 });
  await database.collection<PayrollPeriodSetting>('payroll_periods').createIndex({ org: 1, period: 1 }, { unique: true });

  const kpiParametersCollection = database.collection<KpiParameter>('kpi_parameters');
  await kpiParametersCollection.createIndex({ org: 1, archived: 1, title: 1 });

  const kpiTemplatesCollection = database.collection<KpiTemplate>('kpi_templates');
  await kpiTemplatesCollection.createIndex({ org: 1, name: 1 }, { unique: true });

  const shiftTemplatesCollection = database.collection<ShiftTemplate>('shift_templates');
  await shiftTemplatesCollection.createIndex({ org: 1, name: 1 }, { unique: true });
  await shiftTemplatesCollection.createIndex({ org: 1, active: 1, isDefault: -1 });

  // Assignment history: "which template covered this employee on this date".
  const shiftAssignmentsCollection = database.collection<ShiftAssignment>('shift_assignments');
  await shiftAssignmentsCollection.createIndex({ userId: 1, effectiveFrom: -1 });
  await shiftAssignmentsCollection.createIndex({ org: 1, effectiveFrom: -1 });

  // One policy document per org — the Shifts › Policies setup.
  const shiftPoliciesCollection = database.collection<OrgShiftPolicy>('shift_policies');
  await shiftPoliciesCollection.createIndex({ org: 1 }, { unique: true });

  const reimbursementTypesCollection = database.collection<ReimbursementType>('reimbursement_types');
  await reimbursementTypesCollection.createIndex({ org: 1, name: 1 }, { unique: true });

  // One row per employee, per leave type, per closed year.
  const leaveYearEndsCollection = database.collection<LeaveYearEnd>('leave_year_ends');
  await leaveYearEndsCollection.createIndex({ org: 1, userId: 1, year: 1, type: 1 }, { unique: true });

  const kpiAssignmentsCollection = database.collection<KpiAssignment>('kpi_assignments');
  // One assignment per employee per cycle; re-assigning replaces it.
  await kpiAssignmentsCollection.createIndex({ org: 1, userId: 1, period: 1 }, { unique: true });
  await kpiAssignmentsCollection.createIndex({ org: 1, period: 1 });

  const payslipsCollection = database.collection<Payslip>('payslips');
  await payslipsCollection.createIndex({ org: 1, runId: 1 });
  await payslipsCollection.createIndex({ userId: 1, period: -1 });
  await getDb().collection('exit_settlements').createIndex({ org: 1, userId: 1 }, { unique: true });
  await getDb().collection('lifecycle_templates').createIndex({ org: 1, kind: 1 });
  // One Default template per company and kind, held by the database: two first visits at once used to
  // insert two "Standard" Defaults. Existing duplicates block the index: then it is logged, not fatal.
  try {
    await getDb().collection('lifecycle_templates').createIndex({ org: 1, kind: 1 }, { unique: true, partialFilterExpression: { isDefault: true }, name: 'one_default_per_org_kind' });
  } catch (error) {
    console.warn('lifecycle_templates: the one-Default index could not be made (a company has two Defaults; remove the extra one)', error instanceof Error ? error.message : String(error));
  }
  await getDb().collection('lifecycle_journeys').createIndex({ org: 1, kind: 1, status: 1 });
  await getDb().collection('lifecycle_journeys').createIndex({ userId: 1, kind: 1 });
  // App access made before joining (joinerBasics.ts): the app finds the joiner's portal by it on every /lifecycle/me.
  await getDb().collection('lifecycle_journeys').createIndex({ 'appAccess.userId': 1 }, { sparse: true });
  await getDb().collection('lifecycle_journey_tasks').createIndex({ journeyId: 1, order: 1 });
  await getDb().collection('lifecycle_journey_tasks').createIndex({ org: 1, status: 1, dueAt: 1 });
  await getDb().collection('lifecycle_offers').createIndex({ journeyId: 1 }, { unique: true });
  await getDb().collection('lifecycle_offers').createIndex({ 'versions.linkTokenHash': 1 });
  await getDb().collection('lifecycle_candidate_accounts').createIndex({ email: 1 }, { unique: true });
  await getDb().collection('lifecycle_candidate_accounts').createIndex({ journeyId: 1 }, { unique: true });
  await getDb().collection('lifecycle_candidate_documents').createIndex({ journeyId: 1 });
  await getDb().collection('employee_details').createIndex({ org: 1, 'documents.fileIds': 1 });
  await getDb().collection('lifecycle_letters').createIndex({ org: 1, journeyId: 1 });
  await getDb().collection('lifecycle_resignations').createIndex({ org: 1, userId: 1, status: 1 });
  await getDb().collection('lifecycle_survey_responses').createIndex({ org: 1, kind: 1, createdAt: -1 });
  await getDb().collection('lifecycle_meeting_notes').createIndex({ journeyId: 1, userId: 1 });
  await getDb().collection('lifecycle_checkin_answers').createIndex({ journeyId: 1, checkinId: 1 }, { unique: true });

  const relayEventsCollection = database.collection<RelayEvent>('relay_events');
  await relayEventsCollection.createIndex({ id: 1 }, { unique: true });
  await relayEventsCollection.createIndex({ org: 1, updatedAt: -1 });
  const relayTeamsCollection = database.collection<RelayTeam>('relay_teams');
  await relayTeamsCollection.createIndex({ id: 1 }, { unique: true });
  // One team per key per event: re-importing a roster replaces it rather than doubling it.
  await relayTeamsCollection.createIndex({ eventId: 1, teamKey: 1 }, { unique: true });
  await relayTeamsCollection.createIndex({ eventId: 1, 'members.userId': 1 });
  const relayItemsCollection = database.collection<RelayItem>('relay_items');
  await relayItemsCollection.createIndex({ id: 1 }, { unique: true });
  // Items belong to the event and are shared across teams, read a round at a time.
  await relayItemsCollection.createIndex({ eventId: 1, round: 1 });
  const relayProgressCollection = database.collection<RelayTeamProgress>('relay_progress');
  await relayProgressCollection.createIndex({ eventId: 1, teamId: 1 }, { unique: true });
  await relayProgressCollection.createIndex({ eventId: 1, totalPoints: -1, totalSecondsUsed: 1 });
  const relayPresenceCollection = database.collection<RelayPresence>('relay_presence');
  await relayPresenceCollection.createIndex({ eventId: 1, userId: 1 }, { unique: true });
  await relayPresenceCollection.createIndex({ eventId: 1, teamId: 1 });
  // WhatsApp: Meta's delivery updates and replies find their row by Meta's id; HR lists a company's newest first.
  const whatsappCollection = database.collection('whatsapp_messages');
  await whatsappCollection.createIndex({ waMessageId: 1 }, { sparse: true });
  await whatsappCollection.createIndex({ org: 1, createdAt: -1 });
}

/**
 * Indexes proposed for the heavy dashboard pages (leave balances behind Suwi's
 * notices, the Salary tab, the TDS sheet, the morning digest). NOT CALLED
 * anywhere: the cluster is shared with production and `ensureIndexes` runs on
 * every start, so these wait for someone to approve them and add them there
 * (or run this once by hand). Each one replaces a collection scan seen in
 * explain("executionStats") on 23 Oct 2026:
 *
 * - leave_year_ends {userId, type, year}: `carriedFromRun` asks by person,
 *   type and year with no org, so the {org, userId, year, type} index cannot
 *   serve it; every lookup scanned all 583 rows, three per leave balance and
 *   about thirty per notices check. It grows with people x types x years.
 * - employee_payment_details {org, userId}: read per person (payslips, Salary
 *   tab, TDS sheet) and per org (dashboard, People › Tasks, registers), with
 *   no index but _id. Not unique here, so it cannot fail on existing rows.
 * - tax_declarations {org, fy, userId}: the TDS sheet and payroll runs read
 *   declarations by org, year and people; no index but _id.
 * - suwi_digests {org, userId, date}: read on every Overview load; a row is
 *   added per HR person per day, so the scan grows daily.
 */
export async function proposedHeavyPageIndexes(database: Db): Promise<void> {
  await database.collection('leave_year_ends').createIndex({ userId: 1, type: 1, year: 1 });
  await database.collection('leave_balance_adjustments').createIndex({ userId: 1, year: 1, type: 1 }, { unique: true });
  await database.collection('employee_payment_details').createIndex({ org: 1, userId: 1 });
  await database.collection('tax_declarations').createIndex({ org: 1, fy: 1, userId: 1 });
  await database.collection('suwi_digests').createIndex({ org: 1, userId: 1, date: 1 });
  // Suwi's prompt history, newest first, per company (and per person for non-admins).
  await database.collection('suwi_audit').createIndex({ org: 1, kind: 1, at: -1 });
}

/**
 * Indexes proposed for Dashboard › Engagement › Games. NOT CALLED, for the
 * same reason as `proposedHeavyPageIndexes`: they wait for approval. Each
 * replaces a collection scan seen in explain("executionStats") of the Games
 * overview's per-org reads on 12 Nov 2026 (game_scores scans every org's
 * catalog scores by gameId prefix; the rest have no index starting with org).
 */
export async function proposedEngagementIndexes(database: Db): Promise<void> {
  await database.collection('game_scores').createIndex({ org: 1, gameId: 1 });
  await database.collection('game_launch_scores').createIndex({ org: 1 });
  await database.collection('game_challenges').createIndex({ org: 1, createdAt: -1 });
  await database.collection('cup_matches').createIndex({ org: 1, eventId: 1 });
  await database.collection('poker_results').createIndex({ org: 1, eventId: 1 });
  await database.collection('secret_squad_payouts').createIndex({ org: 1, sessionId: 1 });
  await database.collection('secret_squad_sessions').createIndex({ org: 1, startsAt: -1 });
}

export async function closeDb(): Promise<void> {
  if (client) {
    await client.close();
    client = null;
    db = null;
  }
}
