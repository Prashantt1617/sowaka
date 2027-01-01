export interface OtpChallenge {
  email: string;
  otpHash: string;
  expiresAt: number;
  attempts: number;
  createdAt: number;
  /** When a code for this person last went out on WhatsApp first: the next one waits a little (auth.service.ts). */
  whatsappAt?: number;
}

export interface AuthSessionDocument {
  tokenHash: string;
  userId: string;
  createdAt: Date;
  expiresAt: Date;
}

/** Shape returned to clients (mobile app) on successful auth. */
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: 'manager' | 'employee';
  dashboardAccess?: boolean;
  /** Manages dashboard accesses; sees every tab. */
  dashboardAdmin?: boolean;
  /** Dashboard tabs this person may open; null means every tab. */
  dashboardTabs?: string[] | null;
  /** A manager on the dashboard (manager-scope.ts): every list is their team. */
  dashboardScope?: 'team';
  /** With dashboardScope: the tabs HR gave them, which stay company-wide. */
  dashboardGivenTabs?: string[];
  /** Support desk role; null when they have none (no Support tab). */
  supportRole?: 'head' | 'staff' | null;
  /** May edit the profile details of themselves and everyone below them in the reporting line. */
  canEditEmployees?: boolean;
  isLeadership?: boolean;
  /** May start a contest in Connect; the app shows the contest options only then. */
  canCreateContests?: boolean;
  company: string;
  /** The company's id, which is what branding is chosen by. */
  org?: string;
  profilePhotoUrl?: string;
  /** What they said they are into, from onboarding. Captured, not yet used. */
  interests?: string[];
  location?: string;
  state?: string;
  designation?: string;
  employeeId?: string;
  employmentType?: string;
  department?: string;
  teamDescription?: string;
  managerName?: string;
  joiningDate?: string;
  birthday?: string;
  recognition?: {
    label: string;
    period: string;
  };
  /** The tabs this person's company shows in the app; see Company.enabledTabs. */
  enabledTabs?: string[];
  /** Tabs this person does not see on other people's profiles: on nobody's, or on their team's only (services/profile-tabs.ts). */
  othersProfileTabs?: { hidden: string[]; teamOnly: string[]; people: Record<string, { hide: string[]; show: string[] }> };
  /** The games switched on for this person's company; see Company.enabledGames. */
  enabledGames?: string[];
  /** Face ID: whether they have set it up, and whether their punches are checked. */
  faceId?: { enrolled: boolean; atPunch: boolean };
  /** Features this person's company has; see Company.features. */
  features?: { placements: boolean; payroll: boolean; exits: boolean; lifecycle?: boolean; payrollLock?: boolean; sowakaLogo?: boolean; homeActions?: boolean; setupTracker?: boolean; performanceV2?: boolean; lateByDeduction?: boolean; appliedCandidates?: boolean; leaveCreditRules?: boolean; claimProjects?: boolean; correctionTimes?: boolean; secretSanta?: boolean; secretSantaPeople?: boolean; erp?: boolean; erpOnly?: boolean; payrollChecks?: boolean; manpowerCosting?: boolean; monthlyCosting?: boolean; headcount?: boolean; appraisals?: boolean; hiring?: boolean; feedback360?: boolean; emailEdit?: boolean; demoReset?: boolean; suwiApp?: boolean; hrChangesDecisions?: boolean };
}
