import { Router } from 'express';
import {
  catalogHandler,
  gameTimeHandler,
  homeHandler,
  leaderboardHandler,
  playHandler,
  pokerTvHandler,
  pointsLeaderboardHandler,
  progressHandler,
  scribbleHopHandler,
  squadWebHandler,
  submitScoreHandler,
} from '../controllers/game-catalog.controller';
import {
  acceptHandler,
  colleaguesHandler,
  createHandler,
  declineHandler,
  finishHandler,
  getHandler,
  listHandler,
  liveHandler,
} from '../controllers/game-challenge.controller';
import { requireAuth } from '../middleware/auth.middleware';

/**
 * The Games tab, from the app: which games the person's company has, and the
 * scores of the ones that keep them. Every handler checks the game is on the
 * company's list (`companies.enabledGames`), so a game it does not have is
 * refused even with a session.
 */
export const gamesRouter = Router();
gamesRouter.use(requireAuth);
gamesRouter.get('/catalog', catalogHandler);
/**
 * The Games tab's home in one round trip (points and rank, a colleague's new
 * best, what is live, challenges waiting, the games played, the catalog, who
 * is playing now), and its leaderboard of individuals by engagement points,
 * `?period=week|all`. Read only. Before `/:key`, like the challenges.
 */
gamesRouter.get('/home', homeHandler);
gamesRouter.get('/leaderboard', pointsLeaderboardHandler);
/**
 * Colleague challenges: the same boards for two people at one company, and
 * their scores compared. Before the `/:key` routes, which they would
 * otherwise match. Only the two players can read or play one. The app's
 * bridge sends nothing but the id, so: reading an accepted one is a lobby
 * heartbeat, accepting an accepted one says ready (or not), and declining is
 * whichever fits (decline, withdraw, call off, or clear from your own list).
 */
gamesRouter.get('/challenges', listHandler);
gamesRouter.post('/challenges', createHandler);
gamesRouter.get('/challenges/colleagues', colleaguesHandler);
gamesRouter.get('/challenges/:id', getHandler);
gamesRouter.post('/challenges/:id/accept', acceptHandler);
gamesRouter.post('/challenges/:id/decline', declineHandler);
gamesRouter.post('/challenges/:id/live', liveHandler);
gamesRouter.post('/challenges/:id/finish', finishHandler);
gamesRouter.post('/:key/score', submitScoreHandler);
gamesRouter.get('/:key/leaderboard', leaderboardHandler);

/**
 * Meow's level, reported by its page with the `progress` ticket the page was
 * served with (no session; see progressHandler). Mounted at /games/progress,
 * ahead of the Games routes; a key that keeps no level falls through to them.
 */
export const gameProgressRouter = Router();
gameProgressRouter.post('/:key', progressHandler);
gameProgressRouter.get('/:key', progressHandler);

/**
 * How long a game's page was on screen, reported by the page itself with the
 * `time` ticket it was served with (no session; see gameTimeHandler).
 * Mounted at /games/time, ahead of the Games routes.
 */
export const gameTimeRouter = Router();
gameTimeRouter.get('/:key', gameTimeHandler);

/**
 * A web game's page, fetched by the app with the person's session and loaded
 * into its own screen. Not opened as a link: the session never travels in a
 * URL, so it never lands in a log or a history.
 */
export const playRouter = Router();
// Scribble's one exception: `?ticket=<hop>` carries its own credential (see
// scribbleHopHandler). Anything else falls through to the session.
playRouter.get('/:key', scribbleHopHandler);
playRouter.use(requireAuth);
playRouter.get('/:key', playHandler);

/** Speed Poker on an office screen: the link is the credential (see pokerTvHandler). */
export const pokerWebRouter = Router();
pokerWebRouter.get('/tv/:eventId', pokerTvHandler);

/** Secret Squad in a phone browser: the page signs in by itself (see squadWebHandler). */
export const squadWebRouter = Router();
squadWebRouter.get('/', squadWebHandler);
