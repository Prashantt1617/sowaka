/**
 * Feedback from everyone around a person (Grow › Received), behind companies.features.feedback360.
 *
 * Four groups give feedback: the manager (their monthly review, read from `feedback_records`),
 * the person's team (direct reports), stakeholders and collaborators. Everything the Received
 * screen shows comes from these collections and from `feedback_records`; nothing is assumed in
 * code. A company without settings sees "not set up".
 *
 *   feedback360_settings   one per company: which groups are on, how much each counts, whether
 *                          names show, the questions each group answers, the minimum replies
 *   feedback360_windows    when each period's feedback opens and closes; replies show once it closes
 *   feedback360_reviewers  who was asked to review a person in a period (the "of N" in "9 of 12")
 *   feedback360_replies    one reply: a giver's ratings and comments about one person
 *   feedback360_summaries  Suwi's summary of one group's replies about one person in one period
 */

export type Feedback360Group = 'manager' | 'team' | 'stakeholders' | 'collaborators';
export const FEEDBACK360_GROUPS: readonly Feedback360Group[] = ['manager', 'team', 'stakeholders', 'collaborators'];

export interface Feedback360Question {
  /** Stable id, so a question can be followed month to month even if its words change. */
  id: string;
  text: string;
}

export interface Feedback360GroupSettings {
  key: Feedback360Group;
  /** Off: the group is not asked, and leaves the Received wheel. */
  on: boolean;
  /** Its share of the overall score, in percent. Shares of the groups that count are re-split in proportion. */
  weight: number;
  /** Names shown with what people wrote. Off: anonymous, shown only once `minReplies` have replied. */
  named: boolean;
  /** What this group answers. The manager's questions are their monthly review's parameters, so none here. */
  questions?: Feedback360Question[];
}

export interface Feedback360Settings {
  org: string;
  groups: Feedback360GroupSettings[];
  /** Replies an anonymous group needs before anything it said shows (so no one can be singled out). */
  minReplies: number;
  /** Self-review in Give › Yourself: named, goes to the person's manager only, never counts in a score. */
  self?: { on: boolean; questions?: Feedback360Question[] };
  /**
   * Show each anonymous reply on its own card in Received (still without a name). Absent or false: an
   * anonymous group shows only its averages and Suwi's summaries (owner's call, 22 Dec 2026).
   */
  showAnonymousReplies?: boolean;
  /** The longest a spoken comment may run in Give, in seconds; absent: no limit shown. */
  voiceSeconds?: number;
  updatedAt: Date;
  updatedByUserId?: string;
}

export interface Feedback360Window {
  org: string;
  /** The month the feedback is about, YYYY-MM. */
  period: string;
  /** YYYY-MM-DD, India time. */
  opensOn: string;
  /** YYYY-MM-DD, India time. Replies for the period show in Received the day after. */
  closesOn: string;
  createdAt: Date;
}

export interface Feedback360Reviewers {
  org: string;
  period: string;
  subjectUserId: string;
  group: Exclude<Feedback360Group, 'manager'>;
  giverUserIds: string[];
  pickedByUserId?: string;
  pickedAt: Date;
}

export interface Feedback360Answer {
  questionId: string;
  /** The question's words when the reply was sent: a later rename must not rewrite what was answered. */
  question: string;
  /** 1 to 5. */
  score: number;
  comment?: string;
}

export interface Feedback360Reply {
  org: string;
  period: string;
  subjectUserId: string;
  /** Never sent to the app for an anonymous group. */
  giverUserId: string;
  /** 'self': a self-review (giver = subject), which only the person's manager sees and which never counts. */
  group: Feedback360ReplyGroup;
  answers: Feedback360Answer[];
  sentAt: Date;
}

/** A group a reply can belong to: every group but the manager's (that is the monthly review), and self-review. */
export type Feedback360ReplyGroup = Exclude<Feedback360Group, 'manager'> | 'self';

/**
 * The questions one person is asked about in one group, written by their manager or HR (the dashboard),
 * in place of HR's questions for that group. Absent: HR's questions for the group (settings).
 */
export interface Feedback360PersonQuestions {
  org: string;
  subjectUserId: string;
  group: Feedback360ReplyGroup;
  questions: Feedback360Question[];
  setByUserId: string;
  setAt: Date;
}

export interface Feedback360QuestionSummary {
  questionId: string;
  text: string;
  /** How many comments the summary was drawn from. */
  fromComments: number;
}

export interface Feedback360Summary {
  org: string;
  period: string;
  subjectUserId: string;
  /** 'self': Suwi's summary of a self-review, shown to the manager only. */
  group: Feedback360Group | 'self';
  /** What they value in the person. */
  strengths: string[];
  /** Where the person could grow. */
  grow: string[];
  questions: Feedback360QuestionSummary[];
  generatedAt: Date;
  /** What it was written from: a hash of the replies (or the review), so it is rewritten only when they change. */
  sourceHash?: string;
  /** How many replies it was written from. */
  sources?: number;
  /** The model that wrote it, its tokens and what it cost (US$), as Suwi's audit records them. */
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
}
