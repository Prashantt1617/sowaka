/**
 * The Diwali Cup: a company-wide knockout of Odd One Out, played live in its
 * own page (`game-pages/diwali-cup.html`), with bets on the last eight.
 *
 * Three collections, none shared with anything else:
 *   - `cup_events`: one per tournament, with its switch (`active`), its
 *     times and rules, and once the draw is made, everyone in it by seed
 *     (`entrants`) and the seeded draw (`rounds`).
 *   - `cup_matches`: one per match actually played (a free pass is not one).
 *   - `cup_bets`: one per person per match and book, `_id`
 *     `${matchId}:${book}:${userId}` so a second bet on the same match is
 *     refused by the primary key, with no index of its own. The book is the
 *     match's `voids.length` when the bet was placed: a voided match is bet on
 *     afresh.
 *
 * See `services/cup-rules.ts` for the draw and the rules, and
 * `services/cup.service.ts` for the runner and the API.
 */

/** How the seeds are ordered: the company's Odd One Out leaderboard (default), or a lucky draw. */
export type CupSeeding = 'leaderboard' | 'lucky';

/** Where the event has got to. */
export type CupPhase = 'scheduled' | 'lobby' | 'running' | 'done';

/** Word Trip's qualifier, on the event while round 1 is a qualifier (the lobby phase): which attempt is open, since when. */
export interface CupQual {
  stage: 'a1' | 'a2' | 'extra';
  openedAt: Date;
  windowSec: number;
  a1At?: Date;
  /** The tie-break run: those tied across the cut, and how many places they share. */
  extraUserIds?: string[];
  spots?: number;
  cut?: number;
  /** The cut is made: everyone who played, in rank order. */
  done?: boolean;
  ranking?: string[];
  doneAt?: Date;
  /** Everyone's all-time Word Trip best in this company when attempt 1 opened (the last tie-break): fixed then. */
  bests?: Record<string, number>;
}

/** One qualifier run: a player's attempt (1, 2, or 3 for the tie-break), a normal Word Trip run on its own seed. */
export interface CupRun {
  /** `${eventId}-q${attempt}-${userId}`. */
  id: string;
  eventId: string;
  org: string;
  userId: string;
  attempt: 1 | 2 | 3;
  seed: number;
  status: 'live' | 'done';
  joinedAt: Date;
  startAt: Date;
  /** The run as the server played it (as a match player's live). */
  live?: CupScore;
  score?: number;
  /** How far the run got (the furthest stop), written when it closes: no stop shown to a player twice. */
  reached?: number;
  endedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

/** A place in the draw: an entrant by seed (`e:12`), or the winner of a node (`n:3:7`, round 3 slot 7). */
export type CupRef = string;

/** One place in a round of the draw: a match between two feeders, or a free pass when there is one. */
export interface CupNode {
  slot: number;
  feeders: CupRef[];
}

export interface CupRound {
  /** 1-based. */
  n: number;
  /** "Round 1", "Quarter-finals", … */
  label: string;
  /** Short form for match labels: "R1", "QF", "SF", "F". */
  short: string;
  /** All matches at once ('parallel'), or one at a time with a betting lobby each ('sequential': the last `topN`). */
  kind: 'parallel' | 'sequential';
  nodes: CupNode[];
  /** Who had a free pass through this round, once it opened. */
  byes?: string[];
  openedAt?: Date;
  closedAt?: Date;
}

export interface CupEventConfig {
  /** The catalog key the page lives under in the Games tab. */
  catalogKey: string;
  /** The game played, for the leaderboard the seeds come from: `game_scores` gameId `catalog:<gameKey>`. */
  gameKey: string;
  /** People never entered: the company's Support account(s). */
  excludeUserIds: string[];
  /** For a test: only these people are entered. Empty: everyone active at the company. */
  includeUserIds: string[];
  seeding: CupSeeding;
  /** From this many players left, matches go one at a time with bets. */
  topN: number;
  /** A match's start window: both should join within it; after it the absent player scores 0. */
  startWindowSec: number;
  /** After the window, how long a lone player has to start their round before both count as absent. */
  soloStartSec: number;
  /** Each top-N match's betting lobby. */
  bettingSec: number;
  /** The shared countdown once both have joined. */
  countdownSec: number;
  /** The round's length on the page (Odd One Out: 45 s). */
  roundSec: number;
  /** A final is taken up to this long after the round should have ended. */
  finishGraceSec: number;
  /** A final sooner than this after the start is refused. */
  minPlaySec: number;
  /** The highest score a round can post. */
  maxScore: number;
  /** Ties replayed at most this many times; after that the better seed goes through. */
  maxReplays: number;
  /** Most a single bet may stake (0: up to the person's balance). */
  maxStake: number;
  /** Push everyone their first match when the lobby opens. */
  pushAtLobby: boolean;
  /**
   * The draw from the lobby (3 Nov 2026): only the people who join the lobby
   * are in, paired at random when it closes at `startAt`, and each round's
   * winners paired again, a free pass only when a round has an odd number
   * (`buildPyramidDraw`). Absent or false: the seeded draw of everyone at the
   * company when the lobby opens, as the first tournaments ran.
   */
  lobbyDraw?: boolean;
  /**
   * Points everyone starts the top-N betting with, the same for all, kept for
   * this tournament only: bets never touch the person's own points or the
   * leaderboard. Absent or 0: bets are staked from their own points.
   */
  walletStart?: number;
  /** Word Trip: round 1 is a qualifier (two runs each on letters of their own, best counts; the top power of two go on). */
  qualifier?: boolean;
  /**
   * Pool (Dec 2026): 2 v 2. People pair up in the lobby (one asks, the other accepts); at the draw the rest are paired at
   * random, and an odd one out is the reserve. A team is entered under its captain (the one who asked, or the first
   * drawn), whose partner is in `partners`. Every round is played at a four-seat Pool Table.
   */
  teams?: boolean;
  /** Pool: a match is decided at this many seconds if the 8 has not gone down (fewer of your own balls left wins). 0: no cap. */
  poolCapSec?: number;
  /** Pool: the final has no cap. */
  poolFinalUncapped?: boolean;
  /** Pool: round 1's winners go on fastest first; the slowest play off for the places over a power of two (owner, 2 Dec 2026). */
  speedRound1?: boolean;
}

export interface CupEvent extends CupEventConfig {
  /** Letters, digits, - and _. */
  id: string;
  org: string;
  name: string;
  /** The switch: nothing happens, and the page shows nothing of it, while this is false. */
  active: boolean;
  /** The lobby opens; without `lobbyDraw` the draw is made then too. */
  lobbyAt: Date;
  /** Round 1 opens; with `lobbyDraw` the lobby closes and the draw is made then. */
  startAt: Date;
  /** Feed links (the post's per-viewer URL) are good until then. */
  linkUntil: Date;
  /** The public base of this API, for the feed post's link (e.g. https://d3lwup4rvo6csf.cloudfront.net). */
  linkBase: string;
  /**
   * The tournament's own banner (a Connect media key or an https link), put on
   * its pushes when the kind's look takes the event's own picture. Absent: the
   * game's catalog picture, when that is a link.
   */
  imageKey?: string;
  phase: CupPhase;
  /** The round being played (0 before round 1 opens). */
  round: number;
  /** Everyone in it, in seed order (seed 1 first), fixed when the draw is made. */
  entrants: CupEntrant[];
  rounds: CupRound[];
  drawnAt?: Date;
  /** With `lobbyDraw`: who has joined the lobby, in the order they joined. */
  lobbyJoined?: string[];
  /**
   * With `lobbyDraw`: when each lobby member's page last checked in (its poll), written every few seconds at most.
   * The draw leaves out anyone not seen lately (closed the app, lost the connection): they would only be no-shows.
   */
  lobbySeen?: Record<string, Date>;
  /** With `lobbyDraw`: the lobby closed (no more joins) at this time; the draw is made from `lobbyJoined` as it stood then. */
  lobbyClosedAt?: Date;
  /** Word Trip: when each person joined the lobby. */
  lobbyJoinedAt?: Record<string, Date>;
  /** Teams: requests not yet answered, asker → asked (one open request each way at a time). */
  teamAsks?: Record<string, { to: string; at: Date }>;
  /** Teams: pairs agreed in the lobby, [asker, accepter]. */
  teamPairs?: [string, string][];
  /** Teams, from the draw: each captain's partner (a captain alone has none: their partner never came). */
  partners?: Record<string, string>;
  /** Teams, from the draw: every player's own name (an entrant's `name` is the team's, "Rhea & Arjun"). */
  memberNames?: Record<string, string>;
  /** Teams: the odd one out at the draw, who steps in for a no-show. */
  reserveId?: string;
  /** Speed round 1: the winners of round 1 fastest first, fixed when round 1 closes. */
  speedRank?: string[];
  qual?: CupQual;
  /** Word Trip: the game's version pinned when play began (kept in cup_wt_games), so a republished catalog can't change it mid-event. */
  wtGameVersion?: string;
  championId?: string;
  finishedAt?: Date;
  /** Switched off mid-tournament at this time (`cup-event.ts off`); switching back on moves every match's clock on by the pause. */
  pausedAt?: Date;
  /** Bumped on every change a page would draw differently. */
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CupEntrant {
  userId: string;
  name: string;
  /** 1 is the top seed. */
  seed: number;
  /** Their best Odd One Out score when the draw was made; null for none. */
  best: number | null;
  /** Their place on the company's Odd One Out leaderboard then; null for no score. */
  boardRank: number | null;
}

/**
 *   scheduled: a top-N match waiting its turn
 *   betting:   its betting lobby is open
 *   open:      the start window: players join
 *   live:      both joined: the shared countdown, then the round
 *   solo:      only one came: they play alone against 0
 *   done:      decided
 */
export type CupMatchStatus = 'scheduled' | 'betting' | 'open' | 'live' | 'solo' | 'done';

export interface CupScore {
  score: number;
  at: Date;
  /** Knights only: the cells with a knight on this player's board, as last reported (`score` is then the right ones). */
  knights?: number[];
  /**
   * Word Trip only: the run's events as the server took them (['w', stop, word, t, points] or ['s', stop, t], t in
   * seconds on the run's clock), so a restart plays them again; `score` is the run's score, `wtAdded` the seconds its
   * clock earned (the run ends at 60 + wtAdded).
   */
  wtr?: (['w', number, string, number, number] | ['w', number, string, number, number, 1] | ['s', number, number])[];
  wtAdded?: number;
}

/** How a match was decided. Knights adds `finished` (a right board first), `resigned` and `cap` (more right at the cap); a tie after the last replay is `replays`. */
export type CupDecision = 'played' | 'solo' | 'absent' | 'replays' | 'finished' | 'resigned' | 'cap' | 'pool';

/** A knights match's result: who won, how, and each player's knights in the right place. */
export interface CupKnightsResult {
  winnerId: string;
  decidedBy: CupDecision;
  right: Record<string, number>;
  /** For `finished`: how long the winner took from the start, in ms. */
  finishedMs?: number;
}

export interface CupMatch {
  id: string;
  eventId: string;
  org: string;
  round: number;
  slot: number;
  /** "R1 · 12", "QF1", "Final". */
  label: string;
  kind: 'parallel' | 'sequential';
  /** The two players: [a, b], a the better seed. */
  players: [string, string];
  status: CupMatchStatus;
  /** The board sequence both play. A replay takes a new one. */
  seed: number;
  /** Replays after a tie (0 for the first game). */
  attempt: number;
  bettingAt?: Date;
  bettingEndsAt?: Date;
  openedAt?: Date;
  /** The start window ends. */
  deadlineAt?: Date;
  joined: Record<string, Date>;
  /** When the round starts, after the shared countdown. */
  startAt?: Date;
  /** For a lone player: by when they must start. */
  soloUntil?: Date;
  live: Record<string, CupScore>;
  finals: Record<string, CupScore>;
  /** Earlier games of this match that were tied. */
  /** Word Trip also keeps each tied attempt's seed and how far each player got on it (no stop shown to a player twice). */
  history?: { attempt: number; scores: Record<string, number>; seed?: number; reached?: Record<string, number> }[];
  /** Word Trip: every attempt played before a void or a restart (never cleared): their stops are never dealt to these players again. */
  wtSeen?: { seed: number; reached: Record<string, number> }[];
  winnerId?: string;
  decidedBy?: CupDecision;
  decidedAt?: Date;
  /** Final scores as the result stands (an absent player's 0 included); for knights a `CupKnightsResult`. */
  result?: Record<string, number> | CupKnightsResult;
  /** HR voided it (the match was replayed). */
  voids?: { by: string; at: Date }[];
  /** Pool: the table this match is played at, and how the game went (for the round-1 speed order and the TV). */
  pool?: {
    code: string;
    /** Break to the deciding shot, in ms (no-show and walkover wins have none: they count as slowest). */
    ms?: number;
    shots?: number;
    /** 'eight' | 'foul' | 'away' | 'cap' | 'noshow' | 'walkover'. */
    reason?: string;
    /** Each side's own balls still on the table at the end, by captain. */
    left?: Record<string, number>;
    capAt?: Date;
  };
  createdAt: Date;
  updatedAt: Date;
}

export type CupBetStatus = 'held' | 'won' | 'lost' | 'refunded';

export interface CupBet {
  /** `${matchId}:${book}:${userId}`: one bet per person per match and book. */
  _id: string;
  /** The match's `voids.length` when placed. */
  book: number;
  eventId: string;
  org: string;
  matchId: string;
  userId: string;
  name: string;
  /** The player backed. */
  pick: string;
  stake: number;
  status: CupBetStatus;
  /** What came back: 2 × stake on a win, the stake on a refund, 0 on a loss. */
  payout: number;
  placedAt: Date;
  settledAt?: Date;
}
