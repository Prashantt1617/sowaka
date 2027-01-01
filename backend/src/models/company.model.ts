import type { CompanyFaceIdSettings } from './face.model';
import type { EmployeePayrollSettings } from './employeePayroll.model';
import type { PayrollCheckRules } from './payrollRunCheck.model';

/**
 * Pay Schedule (PRD §5.1 / ORG-3). The payroll run derives actual working days
 * from `weekoffDays` + holidays; this captures the org's declared cadence and,
 * optionally, locks it once the first run has happened (DEC-5).
 */
export interface PaySchedule {
  frequency: 'monthly';
  /** Day pay is released: a day-of-month (1–28) or the last day of the month. */
  payDay: 'last_day' | number;
  /** First period payroll runs for, as 'YYYY-MM'. */
  firstPayPeriod?: string;
  /** Optional declared working days per month (informational). */
  workingDaysPerMonth?: number;
  /** When true, the schedule can no longer be edited once a run exists. */
  lockedAfterFirstRun?: boolean;
}

export interface DeductorDetails {
  type?: string;
  name?: string;
  designation?: string;
}

/**
 * Statutory Registration (PRD §5.1 / ORG-2). Org-level tax identity required
 * before any statutory filing output can be generated.
 */
export interface StatutoryRegistration {
  pan?: string;
  tan?: string;
  tdsCircle?: string;
  aoCode?: string;
  taxPaymentFrequency?: 'monthly' | 'quarterly';
  deductor?: DeductorDetails;
}

/** A tab in the app's bottom bar, as the app names them. */
export type AppTab = 'connect' | 'team' | 'grow' | 'actions' | 'games' | 'care' | 'talk';

/** What a company gets when it has never been given a list. */
export const DEFAULT_APP_TABS: AppTab[] = ['connect', 'team', 'grow', 'actions'];

/**
 * The company's own details, from the dashboard's Organisation page: legal and
 * display names, filing address and contact emails. Every field optional; an
 * empty string means HR cleared it.
 */
export interface OrganisationProfile {
  registeredName?: string;
  displayName?: string;
  country?: string;
  industry?: string;
  /** YYYY-MM-DD, or empty. */
  incorporatedOn?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  pincode?: string;
  addressCountry?: string;
  primaryContactEmail?: string;
  senderEmail?: string;
  senderName?: string;
  replyToEmail?: string;
  updatedAt?: Date;
  updatedBy?: string;
}

export interface Company {
  id: string;
  name: string;
  /** The Organisation page's details; absent until HR first saves it. */
  profile?: OrganisationProfile;
  address?: string;
  // Weekly off days as JS weekday numbers (0 = Sunday .. 6 = Saturday).
  // Used to decide which days count as a "week-off" for full-day overtime.
  // Absent/empty is treated as the default [0] (Sunday) by consumers.
  weekoffDays?: number[];
  // Departments (User.department) for which the overtime feature is hidden/disabled.
  overtimeDisabledDepartments?: string[];
  // Departments and designations HR created on the dashboard, before anyone
  // holds them; the ones people hold come from their own records.
  departmentList?: string[];
  /**
   * Who heads each department (User.department → User.userId): the onboarding approver of a
   * joiner's confirmation (services/lifecycle/teamTasks.ts). No entry: the manager's manager.
   */
  departmentHeads?: Array<{ department: string; userId: string }>;
  designationList?: string[];
  /**
   * Day of the month review cycles open on (1-28). A value of 10 means the
   * cycle runs 10 Sep - 10 Oct and is keyed `2026-09`. Absent means the 1st,
   * i.e. plain calendar months, which is what existing records assume.
   */
  reviewCycleStartDay?: number;
  paySchedule?: PaySchedule;
  /** Deadlines on the app's Payroll screens (split, declaration, proofs). */
  payrollEmployee?: EmployeePayrollSettings;
  /** The bank's bulk-payment file (Payroll Runs › Bank file, 7 Dec 2026): the company's codes with its bank, typed by HR there. */
  payrollBankFile?: PayrollBankFile;
  statutoryRegistration?: StatutoryRegistration;
  /**
   * Which tabs this company's people see in the app, by key: connect, team,
   * grow, actions, games, care, talk. Absent means the four the app has always had,
   * so nothing changes for a company that predates this. Written by Sowaka,
   * not by the client's own HR dashboard; the control dashboard that sets it
   * comes later, a script does it until then.
   */
  enabledTabs?: AppTab[];
  /**
   * Profile tabs people here do not see on anyone else's profile, by the app's key
   * (services/profile-tabs.ts). One's own profile always has every tab. One person's
   * `users.profileTabs.show` outranks it. Absent: every tab. Set with src/scripts/profile-tabs.ts.
   */
  profileTabsHidden?: string[];
  /** Profile tabs people here see on their team's profiles (everyone below them) and nobody else's. */
  profileTabsTeamOnly?: string[];
  /**
   * Which games from `game_catalog` this company's Games tab shows, by key.
   * Absent means the tab's original game, Gratitude Garden, for a company
   * that shows the tab, and nothing for one that does not; see
   * DEFAULT_ENABLED_GAMES. Set by Sowaka with src/scripts/game-catalog.ts.
   */
  enabledGames?: string[];
  /**
   * Which app versions this company's people must, or are asked to, update
   * from; see AppUpdateRule. Absent means no prompt at all. Set by Sowaka with
   * src/scripts/app-update.ts, never by the client's HR dashboard.
   */
  appUpdate?: AppUpdateRule;
  /**
   * The most accounts this company may have (offboarded and terminated people
   * not counted). Absent means no limit. Set by Sowaka per agreement; the HR
   * dashboard cannot raise it, and adding an employee past it is refused.
   */
  maxUsers?: number;
  /** Face ID at punch-in, HR's to switch on; see CompanyFaceIdSettings. Absent is off. */
  faceId?: CompanyFaceIdSettings;
  /**
   * The pre-boarding portal's company content (features.lifecycle): the logo in
   * its header and the culture video on the Accepted and Meet us screens.
   * Absent: no logo (the company name shows) and no video item.
   */
  lifecyclePortal?: { logoUrl?: string; videoUrl?: string; videoTitle?: string };
  /**
   * This company may be emailed (sign-in codes, invites, every mail), as if it were on the
   * server's EMAIL_ORGS list. For a company made by a script, so that it needs no restart
   * (services/email-orgs.ts). Absent: only EMAIL_ORGS decides.
   */
  emailAllowed?: boolean;
  /**
   * Every account at this company may sign in with the fixed code 123456, beside the emailed
   * code (services/fixed-code-orgs.ts). Only for a company we set up ourselves for a trial:
   * it opens the accounts to anyone who knows a colleague's email. Each use is logged.
   */
  fixedSignInCode?: boolean;
  /**
   * A company we set up for a free trial of one thing (Secret Santa, Dec 2026): who asked
   * for it and when, so every such company can be listed and its access ended later.
   * Written by scripts/secret-santa.ts; nothing reads it to decide anything.
   */
  trial?: {
    /** secret-santa: the free Secret Santa offer; payroll: the free payroll-from-a-sheet offer (Dec 2026). */
    kind: 'secret-santa' | 'payroll';
    createdAt: Date;
    createdBy: string;
    contact: { name: string; email: string; phone?: string };
    /** Free text: where the request came from, team size, anything said. */
    note?: string;
    endedAt?: Date;
  };
  /** Features only some companies have; see CompanyFeatures. Absent is all off. */
  features?: CompanyFeatures;
  /** The limits payroll run checks use (features.payrollChecks), set on the dashboard; absent: "not set up". */
  payrollCheckRules?: PayrollCheckRules;
  /**
   * Applied candidates (features.appliedCandidates): the apply link's first label
   * (`<slug>.getsowaka.com/apply`; the company's id when absent) and the roles its form offers.
   */
  applyForm?: { slug?: string; roles?: string[] };
  /** Setup tracker: parts of the setup Sowaka marked as done with the company on the setup call (`call`), by area key. */
  setupStatus?: Record<string, 'call'>;
  createdAt?: number;
  updatedAt?: Date;
  /** Exit rules per kind of exit, as HR set them (Setup › Payroll › Exit settings); missing kinds use DEFAULT_EXIT_RULES. */
  exitRules?: Partial<Record<import('./user.model').ExitRuleKind, import('./user.model').ExitRules>>;
  /** The notice period an exit starts from, in days (Exit settings); each exit can change it. */
  exitNoticeDays?: number;
  /** How notice pay and notice shortfall are worked out, and when the team is told (Exit settings). */
  exitNotice?: Partial<import('./user.model').ExitNoticeSettings>;
}

/**
 * Features a company has only when Sowaka switches them on, by setting the
 * field in the database: there is no dashboard control. Absent or false is
 * off, and the server refuses the feature's routes.
 */
export interface CompanyFeatures {
  /** Placements: clients, candidates and placements, for an HR placement agency. */
  placements?: boolean;
  /** Exits: recording exits, Exit settings and People › Exits. Tried at sowaka first; off everywhere else. */
  exits?: boolean;
  /** Setup tracker (Setup › Setup tracker): questions about the company's people and the setup status. Tried at sowaka first; off everywhere else. */
  setupTracker?: boolean;
  /**
   * Employee lifecycle: offers and the pre-boarding portal, the onboarding board,
   * templates and letters, the joiner's and manager's onboarding in the app,
   * resigning in the app and the offboarding board (replaces People › Exits
   * where it is on). Off everywhere until switched on.
   */
  lifecycle?: boolean;
  /** The app's Payroll opens behind the phone's own lock (Face ID, fingerprint or passcode). Off: it opens as before. */
  payrollLock?: boolean;
  /** For a company the app has no logo for, the app header shows Sowaka's logo. Off: the header's old default. */
  sowakaLogo?: boolean;
  /** The app opens on Quick Actions (the Actions tab) instead of Connect, and back returns there (1 Dec 2026, CDE). */
  homeActions?: boolean;
  /**
   * Speed Poker's big tables: eight seats, a 1,000 buy-in, table chat, watching
   * a full table, sounds and the newer table. Off: six seats and 1,500, as before.
   */
  speedPokerBigTables?: boolean;
  /** Speed Poker's next look (quick-chat tray, the keyboard for chat, the newer cards and win moments), tried at one company first. */
  speedPokerNextUi?: boolean;
  /**
   * The Diwali Mehfil on the Games tab: the evening's line-up of games with a
   * countdown to each (DIWALI_MEHFIL in services/games-home-rules.ts). Off:
   * the Games tab as before.
   */
  diwaliMehfil?: boolean;
  /**
   * Walkie-talkie voice at a game's table (services/game-voice.service.ts):
   * hold the mic, let go and the others hear it. Pool Table first.
   */
  gameVoice?: boolean;
  /**
   * Form 16 in the app (Payroll › Downloads › Form 16, the Tax page's
   * "Download Form 16"). Off: the app hides it and GET /payroll/form16 lists
   * nothing; HR can still upload on Payroll Runs › Form 16 ahead of turning it
   * on. Set with `npm run form16:switch` (src/scripts/form16-switch.ts).
   */
  form16?: boolean;
  /**
   * The new Performance pages: Setup › Performance › Templates (review templates with
   * feedback methods) and Performance › Performance reviews (progress, monthly check-ins,
   * results, 9-box, upward feedback). Off: the old Performance pages. Sowaka Demo first (8 Dec 2026).
   */
  performanceV2?: boolean;
  /**
   * Applied candidates (Employee lifecycle › Applied candidates): one apply link for every job
   * post, its public form, and the list of whoever filled it (routes/applicants.routes.ts).
   * Off: no page, and the form and its routes answer as if they did not exist. Sowaka Demo first (9 Dec 2026).
   */
  appliedCandidates?: boolean;
  /**
   * Claims by project and by person (15 Dec 2026, Sowaka Test first): the app's claim
   * form takes a typed project name and up to 10 receipts; Suwi groups the typed names
   * into projects (services/claim-projects.service.ts); Reimbursement requests shows one
   * row per person and per project. Off: one receipt, no project, the old list.
   */
  claimProjects?: boolean;
  /**
   * Bills fill the claim form (20 Dec 2026): in the app the person picks the bills
   * first and the form opens with the total, the latest bill date, the claim type and
   * the shops read from them (services/bill-autofill.service.ts). Off: the form as before.
   */
  billAutofill?: boolean;
  /**
   * Documents and details on every employee's profile (21 Dec 2026): the app shows them under
   * My Profile › Work detail with a pending count; HR approves or asks again on the employee's
   * profile (services/employeeDetails.service.ts). Off: neither shows.
   */
  employeeDetails?: boolean;
  /**
   * HR may change a decision already made (1 Jan 2027): on the dashboard, an approved leave, attendance
   * correction, out-of-location punch or overtime request can be turned into declined, and a declined one into
   * approved, with a note (services/decisionChange.service.ts). Off: a decided request stays as decided.
   */
  hrChangesDecisions?: boolean;
  /**
   * Attendance corrections may carry the punch-in and punch-out times the person worked
   * (18 Dec 2026, Maxima's ask), beside the day type. Approved, the times are written to
   * the day. Off: the app shows no time fields and the server refuses times with a day type.
   */
  correctionTimes?: boolean;
  /**
   * Secret Santa (16 Dec 2026, Sowaka Test first): HR's card on Engagement › Games, the
   * page in the app and its poster on the Games tab (services/secret-santa.service.ts).
   * The game `secret-santa` must also be on the company's `enabledGames`. Off: no card,
   * no poster, and the routes answer 403.
   */
  secretSanta?: boolean;
  /**
   * Sowaka ERP (19 Dec 2026, a demo for a manufacturing company): the dashboard's ERP section with
   * sales, purchases, inventory, manufacturing and accounts (routes/erp.routes.ts, services/erp.service.ts).
   * Off: no ERP section and its routes answer 403.
   */
  erp?: boolean;
  /**
   * With `erp` (22 Dec 2026, sowakaerp): the dashboard's sidebar shows only the ERP pages, People, Payroll and Claims;
   * every other section is hidden. The ERP's links to hidden pages are left out. Off: the sidebar as usual.
   */
  erpOnly?: boolean;
  /**
   * Appraisals (21 Dec 2026, Sowaka Demo first): Setup › Performance › Appraisal months and
   * Performance › Appraisals, running a cycle from budget to release (routes/appraisals.routes.ts).
   * Off: neither page shows and the routes answer 403.
   */
  appraisals?: boolean;
  /**
   * Hiring (24 Dec 2026, Sowaka Test first): the Hiring section (Funnel, Openings, Candidates, Interviews),
   * Setup › Hiring, and the careers page with each opening's apply form (routes/hiring.routes.ts).
   * Off: none of it shows, the dashboard routes answer 403 and the public pages say not available.
   */
  hiring?: boolean;
  /**
   * Suwi in the app (24 Dec 2026): a floating orb on every app screen that opens the dashboard's Suwi
   * chat full screen, for everyone at the company who has Suwi on the dashboard (HR, and managers where
   * the manager dashboard is on). The same /suwi routes, the same access. One person alone gets it with
   * `users.suwiApp` (services/suwi-app.ts). Off: no orb, and a question sent from the app answers 403.
   */
  suwiApp?: boolean;
  /**
   * Feedback from everyone around a person (22 Dec 2026): the app's Grow › Received screen with the
   * manager's review, the team's, stakeholders' and collaborators' feedback, an overall score and
   * Suwi's summaries (models/feedback360.model.ts, services/feedback360/received.service.ts).
   * Off: Grow stays as it was, and GET /grow/received answers `{ enabled: false }`.
   */
  feedback360?: boolean;
  /**
   * Work email editable on the dashboard (31 Dec 2026, Purshotam): HR (dashboard admins) can change
   * an employee's existing work email in Edit basic details. It is the sign-in address, so the next
   * sign-in code goes to the new one. Off: the field stays locked and the API refuses a change
   * (filling in a missing email, as Setup tracker does, still works).
   */
  emailEdit?: boolean;
  /**
   * Payroll run checks (21 Dec 2026): a draft run is checked before it is submitted (people,
   * changes since last month, attendance, pay amounts, statutory set-up), every figure changed by
   * hand is kept with its reason, and Submit is refused while a check is "to fix"
   * (services/payrollRunChecks.service.ts). Off: none of it, and its routes answer 403.
   */
  payrollChecks?: boolean;
  /**
   * Manpower costing (29 Dec 2026): HR keeps each person's monthly expenses beyond salary (stay, travel,
   * food: the company's own heads), typed or imported from a sheet, and the Manpower Costing report adds
   * them to the month's pay run by location (services/manpowerCost.service.ts). Off: its routes answer 403.
   */
  manpowerCosting?: boolean;
  /**
   * Monthly costing (29 Dec 2026): a month's cost line by line (a machine at a plant) under the company's
   * own columns, payroll figures and the bills entered per line, with production and cost per kg, the month
   * before beside it, and who passed each line (services/monthlyCosting.service.ts). Off: its routes answer 403.
   */
  monthlyCosting?: boolean;
  /**
   * Headcount today (29 Dec 2026): a card on the dashboard's Company calendar and Payroll dashboard with people on roll,
   * in today, working now, on leave and not in, by location, each figure opening the names. Read from the attendance
   * report the pages already use; the switch only shows the card.
   */
  headcount?: boolean;
  /**
   * Payroll from one sheet (23 Dec 2026, the free payroll offer): HR attaches a sheet of people, their monthly
   * salary and this month's paid days, and Suwi adds the people, sets the salaries, makes the month's draft run
   * and emails each new person their sign-in, on one card (services/payrollFromSheet.service.ts). Off: Suwi's
   * prepare_payroll_from_sheet refuses.
   */
  payrollFromSheet?: boolean;
  /**
   * Demo reset (23 Dec 2026, for the payroll demo company only): a dashboard admin can wipe the company back to
   * how it was made (services/demo-reset.service.ts): every person but the dashboard admins, and everything
   * they and the sheet added. Only for a payroll trial company that accepts 123456. Off: the route answers 403.
   */
  demoReset?: boolean;
  /**
   * With Secret Santa: HR may add people from a sheet (name, work email, phone), each
   * becoming an account. For a company that came for Secret Santa alone; a company
   * already on Sowaka adds its people the usual way and keeps this off.
   */
  secretSantaPeople?: boolean;
  /**
   * Secret Santa as a demo (Sowaka Test only, 17 Dec 2026): HR's page has Reset demo, which puts the
   * event back to open with names not drawn, keeps the demo participants (santa_members.demo) and
   * their wishlists, and clears everyone else's answer. Never for a real company.
   */
  secretSantaDemo?: boolean;
  /**
   * Paid days templates may dock a set part of a day for each arrival late by a set time
   * (PaidDaysTemplate.lateBy). Off: the setting is not shown and the server refuses it.
   * Sowaka Demo first (8 Dec 2026).
   */
  lateByDeduction?: boolean;
  /**
   * Leave types may give a year's days at once on the first day of the leave year (joiners: the
   * months left, from their joining month), give an exact number of days a year, and start only
   * N months after joining (LeaveTypeRule.creditAt / perYear / eligibleAfterMonths). Off: the
   * settings are not shown and the server refuses them. Maxima first (15 Dec 2026).
   */
  leaveCreditRules?: boolean;
  /**
   * WhatsApp messages to this company's people from Sowaka's number
   * (services/whatsapp.service.ts). Off: nothing is sent. The server's
   * WHATSAPP_ORGS must also name the company. Sowaka Test first (9 Dec 2026).
   */
  whatsapp?: boolean;
  /**
   * Signing in with a mobile number: a person of this company may type their
   * mobile in place of their email, and that code goes on WhatsApp
   * (auth.service.ts `requestLoginOtp`). A typed email still gets the mail; a
   * mail that fails is sent on WhatsApp instead. Needs `whatsapp` on as well.
   * Off: codes go by email only.
   */
  whatsappSignIn?: boolean;
  /**
   * With `whatsappSignIn`: every code goes on WhatsApp, whichever they typed.
   * The mail is sent only when they typed their email and WhatsApp could not
   * take it (no mobile on record, a STOP, a failed send). For a company whose
   * inboxes our mail does not reach.
   */
  whatsappSignInOnly?: boolean;
}

/** Versions by store: the App Store and Play Store builds ship separately. */
export interface AppVersionByPlatform {
  ios?: string;
  android?: string;
}

/**
 * An app older than `force` gets the full-screen update it cannot close; one
 * older than `optional` (and not forced) gets the closable one. Versions are
 * "1.3.8", or "1.3.8+41" to name a build.
 */
export interface AppUpdateRule {
  force?: AppVersionByPlatform;
  optional?: AppVersionByPlatform;
  updatedAt?: Date;
  updatedBy?: string;
}

/**
 * The company's codes for the bank's bulk-payment upload (Kotak "VPAY" layout, 7 Dec 2026, Convrse HR's sheet):
 * client code (column A), product code (B), the account salaries are paid from (G), and the narration
 * (X and Y), where {name}, {month} and {yy} become the person, the run's month ("november") and year ("26").
 */
export type PayrollBankFile = {
  clientCode: string;
  productCode: string;
  debitAccount: string;
  narration: string;
  updatedAt?: Date;
  updatedBy?: string;
};
