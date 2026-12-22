/**
 * Grow › Goals (features.feedback360): one goal a quarter. The person writes it (from scratch or from one of
 * Suwi's ideas), their manager approves it or suggests changes (a note the person reads before sending it
 * again), the person keeps private notes for the 1:1, and at the end both look back on the same 4-point
 * scale: the person's look-back goes to the manager and HR, the manager's review to HR only.
 *
 * Dates come from HR (grow_goal_quarters, set on the dashboard). A quarter with no row is "not set up".
 */

/** The 4-point scale both sides use, so HR can compare. */
export type GoalRating = 'exceeded' | 'met' | 'partly' | 'not_met';
export const GOAL_RATINGS: readonly GoalRating[] = ['exceeded', 'met', 'partly', 'not_met'];

/** HR's dates for one quarter of one company. Days are YYYY-MM-DD in IST. */
export interface GrowGoalQuarter {
  org: string;
  /** e.g. 2027-Q1 */
  quarter: string;
  /** The goal runs from startsOn to endsOn. */
  startsOn: string;
  endsOn: string;
  /** People can write and send their goal from opensOn; they're asked to by setBy. */
  opensOn: string;
  setBy: string;
  /** The look-back (person, then manager) opens on this day. */
  lookBackOpensOn: string;
  createdAt: Date;
  updatedAt?: Date;
}

/**
 * waiting: sent, the manager hasn't answered (the person can still edit).
 * changes: the manager suggested changes; the person edits and sends again.
 * approved: the goal runs. lookedBack: the person sent their look-back. reviewed: the manager sent theirs.
 */
export type GrowGoalStatus = 'waiting' | 'changes' | 'approved' | 'lookedBack' | 'reviewed';

export interface GrowGoalNote {
  text: string;
  at: Date;
}

export interface GrowGoal {
  id: string;
  org: string;
  userId: string;
  quarter: string;
  /** What the person will achieve, with a number. The latest version. */
  text: string;
  /** When it came from one of Suwi's ideas: the idea and the feedback it was drawn from. */
  fromIdea?: { title: string; from: string } | null;
  status: GrowGoalStatus;
  /** Every version the person sent, oldest first. */
  versions: { text: string; sentAt: Date }[];
  sentAt: Date;
  /** The manager's latest suggestion, shown to the person until they send again. */
  suggestion?: { note: string; at: Date; byUserId: string } | null;
  /** Every suggestion so far, oldest first. */
  suggestions?: { note: string; at: Date; byUserId: string }[];
  approvedAt?: Date;
  approvedByUserId?: string;
  /** The person's own notes for the 1:1: only they see them. */
  myNotes?: GrowGoalNote[];
  /** The manager's own notes for the 1:1: only the manager sees them. */
  managerNotes?: GrowGoalNote[];
  /** The person's end-of-quarter look-back: goes to the manager and HR. */
  lookBack?: { rating: GoalRating; text: string; sentAt: Date } | null;
  /** The manager's review: HR only, never the person. */
  managerReview?: { rating: GoalRating; comment: string; sentAt: Date; byUserId: string } | null;
  createdAt: Date;
  updatedAt: Date;
}
