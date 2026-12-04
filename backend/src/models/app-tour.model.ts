/** What the app tells the server about one run of the Sowaka tour. */
export type AppTourEventKind = 'started' | 'finished' | 'skipped';

/** Where the tour was opened from: the feed's tour post, Profile › Help, or a joiner's onboarding tile. */
export type AppTourSource = 'post' | 'help' | 'onboarding';

export const APP_TOUR_EVENT_KINDS: readonly AppTourEventKind[] = ['started', 'finished', 'skipped'];
export const APP_TOUR_SOURCES: readonly AppTourSource[] = ['post', 'help', 'onboarding'];

/**
 * One line per thing that happened in a run of the tour (`app_tour_events`,
 * only ever added to): the first stop showing, Finish on the last stop, or
 * Skip. Apps from before this was built report nothing, so counts start
 * with the first build that carries it.
 */
export interface AppTourEvent {
  id: string;
  org: string;
  userId: string;
  event: AppTourEventKind;
  source: AppTourSource;
  /** The feed post it was opened from (source `post`), while that post is in the feed. */
  postId?: string;
  /** Skipped: the stop they were on, counted from 1. */
  stop?: number;
  at: Date;
}
