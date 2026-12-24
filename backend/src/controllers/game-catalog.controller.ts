import { NextFunction, Request, Response } from 'express';
import {
  catalogFor,
  GameCatalogError,
  GameViewer,
  leaderboardFor,
  pageFor,
  publicPageFor,
  submitScore,
} from '../services/game-catalog.service';
import { gamesHomeFor, parsePeriod, pointsLeaderboardFor } from '../services/games-home.service';
import { loadEvent } from '../services/cup.service';
import { mintTicket, verifyTicket } from '../services/scribble-ticket.service';
import { PROGRESS_GAMES, parseLevel, raiseLevel, storedLevel, withinRate } from '../services/game-progress.service';
import { PIXEL, addGameTime, parseSeconds, readTimeTicket, withGameTime } from '../services/game-time.service';
import { logger } from '../utils/logger';

function viewerOf(req: Request): GameViewer {
  const user = req.auth?.user;
  if (!req.auth?.userId || !user) throw new GameCatalogError(401, 'Authentication required');
  return { userId: req.auth.userId, name: user.name, org: user.org };
}

const keyOf = (req: Request) => String(req.params.key ?? '');

/**
 * What a directly opened page may do. The app loads the page itself and
 * these never reach it there; they matter only to anyone fetching it as a
 * document, who gets a page that can run its own inline code and nothing else.
 */
const PAGE_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  'font-src https://fonts.gstatic.com data:',
  // 'self': photos come from this host's /media (the Cup's players), which is plain http on a local test.
  "img-src 'self' data: blob: https:",
  'media-src data: blob:',
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

export async function catalogHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.json({ success: true, games: await catalogFor(viewerOf(req)) });
  } catch (error) {
    next(error);
  }
}

export async function playHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const viewer = viewerOf(req);
    const key = keyOf(req);
    const { html, version } = await pageFor(viewer, key);
    const keepsLevel = PROGRESS_GAMES.has(key);
    const page = TICKETED[key] ? withGameTicket(key, html, viewer, true) : html;
    // Every page reports how long it was on screen (game-time.service).
    const timed = withGameTime(key, page, viewer);
    res
      .status(200)
      .set({
        'Content-Type': 'text/html; charset=utf-8',
        // Behind a session, and replaced whenever Sowaka updates the game.
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        // A levelled game reports its level to this server, and only there.
        'Content-Security-Policy': keepsLevel ? PAGE_CSP.replace("connect-src 'none'", "connect-src 'self'") : PAGE_CSP,
        'X-Game-Version': version,
      })
      .send(keepsLevel ? await withProgress(key, timed, viewer) : timed);
  } catch (error) {
    next(error);
  }
}

// ---------------------------------------------------------------- live games' tickets

const SCRIBBLE_KEY = 'scribble';
const TILE_UP_KEY = 'tile-up';
const SQUAD_KEY = 'secret-squad';
const CUP_KEY = 'diwali-cup';
const POKER_KEY = 'speed-poker';
const POOL_KEY = 'pool';
const SANTA_KEY = 'secret-santa';

/** The live games whose page carries a socket ticket: the marker it leaves, and the global it gets. */
const TICKETED: Record<string, { marker: string; global: string; name: string }> = {
  [SCRIBBLE_KEY]: { marker: '<!--SCRIBBLE-TICKET-->', global: '__SCRIBBLE', name: 'Scribble' },
  // Tile Up's rooms, built like Scribble's: the same ticket, its own `/tileup` namespace.
  [TILE_UP_KEY]: { marker: '<!--TILEUP-TICKET-->', global: '__TILEUP', name: 'Tile Up' },
  [SQUAD_KEY]: { marker: '<!--SQUAD-TICKET-->', global: '__SQUAD', name: 'Secret Squad' },
  // The Diwali Cup's page talks to `/cup/api` with its ticket, after the same reload.
  [CUP_KEY]: { marker: '<!--CUP-TICKET-->', global: '__CUP', name: 'the tournament' },
  // Speed Poker's tables and lobby: the same ticket, its own `/poker` namespace.
  [POKER_KEY]: { marker: '<!--POKER-TICKET-->', global: '__POKER', name: 'Speed Poker' },
  // Sowaka Pool's two-player rooms: the same ticket, its own `/pool` namespace.
  [POOL_KEY]: { marker: '<!--POOL-TICKET-->', global: '__POOL', name: 'Pool Table' },
  // Secret Santa's page talks to `/santa/api` with its ticket, after the same reload.
  [SANTA_KEY]: { marker: '<!--SANTA-TICKET-->', global: '__SANTA', name: 'Secret Santa' },
  // Team sign-up's page talks to `/teams/api` with its ticket, after the same reload.
  'team-signup': { marker: '<!--TEAMS-TICKET-->', global: '__TEAMS', name: 'Team sign-up' },
};

/** A JavaScript literal safe inside a `<script>` element (`<` can never close it). */
const scriptJson = (value: unknown) =>
  JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/** Puts `payload` into the page where it left its marker, as the game's global. */
function withGlobal(key: string, html: string, payload: Record<string, unknown>): string {
  const spec = TICKETED[key];
  if (!spec || !html.includes(spec.marker)) return html;
  // A function replacer: a `$&` in the ticket is text, not a replacement pattern.
  const script = `<script>window.${spec.global}=${scriptJson(payload)}</script>`;
  return html.replace(spec.marker, () => script);
}

/**
 * The ticket the page's socket presents and, on the copy the app loads as a
 * string, a short-lived hop token for the reload that escapes the app's
 * policy (Scribble's PROTOCOL.md §1–2). A page without the marker is unchanged.
 */
function withGameTicket(key: string, html: string, viewer: GameViewer, withHop: boolean): string {
  if (!viewer.org) return html;
  const subject = { userId: viewer.userId, org: viewer.org, name: viewer.name };
  const payload: Record<string, string> = { ticket: mintTicket(subject) };
  if (withHop) payload.hopTicket = mintTicket(subject, { kind: 'hop' });
  if (key === CUP_KEY) payload.from = 'games';
  return withGlobal(key, html, payload);
}

/** The host the request was made to, as the browser sees it, for the policy. */
function requestHost(req: Request): string {
  const forwarded = req.get('x-forwarded-host');
  const host = (forwarded ?? req.get('host') ?? '').split(',')[0].trim();
  return /^[A-Za-z0-9.\-[\]:]+$/.test(host) ? host : '';
}

/**
 * The copy of Scribble the page reloads itself onto, `GET /play/scribble?ticket=<hop>`,
 * with no session: the hop token is the credential. The same page, with a
 * fresh ticket in it, under a policy that lets it reach this server's socket
 * and nothing else. A bad or stale token gets a plain 401; the page cannot
 * recover from one and the person closes and reopens Scribble.
 */
export async function scribbleHopHandler(req: Request, res: Response, next: NextFunction) {
  const key = keyOf(req);
  const spec = TICKETED[key];
  if (!spec || typeof req.query.ticket !== 'string') {
    next();
    return;
  }
  try {
    const verdict = verifyTicket(req.query.ticket, 'hop');
    if (!verdict.ok) {
      res
        .status(401)
        .set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' })
        .type('text/plain')
        .send(verdict.error === 'ticket_expired' ? `This ${spec.name} link has expired. Close and reopen ${spec.name}.` : `Close and reopen ${spec.name}.`);
      return;
    }
    const viewer: GameViewer = { userId: verdict.ticket.userId, org: verdict.ticket.org, name: verdict.ticket.name };
    const { html, version } = await pageFor(viewer, key);
    const host = requestHost(req);
    const sockets = host ? ` https://${host} wss://${host} http://${host} ws://${host}` : '';
    res
      .status(200)
      .set({
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        // The token is in this page's URL: it must not travel on to fonts or images.
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': PAGE_CSP.replace("connect-src 'none'", `connect-src 'self'${sockets}`),
        'X-Game-Version': version,
      })
      .send(withGameTime(key, withGameTicket(key, html, viewer, false), viewer));
  } catch (error) {
    next(error);
  }
}

/**
 * The Diwali Cup from its feed post, `GET /cup/<event>?ticket=<cup-link>`: the
 * app opens the post's link as an ordinary page (no session, no bridge), and
 * the link is the viewer's own (see `cupLinkFor`). The page comes with a
 * ticket for `/cup/api` and the event it is about, under a policy that lets
 * it reach this server and nothing else. A bad or stale link gets a plain 401.
 */
export async function cupLinkPageHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const verdict = verifyTicket(req.query.ticket, 'cup-link');
    const eventId = String(req.params.eventId ?? '');
    const event = verdict.ok && /^[A-Za-z0-9_-]{1,80}$/.test(eventId) ? await loadEvent(eventId) : null;
    if (!verdict.ok || !event || event.org !== verdict.ticket.org) {
      res
        .status(401)
        .set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' })
        .type('text/plain')
        .send(`This link has expired. Go back and open ${event?.name ?? 'the tournament'} again.`);
      return;
    }
    const page = await publicPageFor(event.catalogKey);
    if (!page) {
      res.status(404).type('text/plain').send(`${event.name} is not available here yet.`);
      return;
    }
    const subject = { userId: verdict.ticket.userId, org: verdict.ticket.org, name: '' };
    res
      .status(200)
      .set({
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': PAGE_CSP.replace("connect-src 'none'", "connect-src 'self'"),
        'X-Game-Version': page.version,
      })
      .send(withGameTime(event.catalogKey, withGlobal(CUP_KEY, page.html, { ticket: mintTicket(subject), eventId: event.id, from: 'feed' }), subject));
  } catch (error) {
    next(error);
  }
}

/**
 * Speed Poker on an office screen, `GET /poker/tv/<event>?ticket=<poker-tv>`:
 * the game page in its screen mode, which shows the lobby and plays the
 * semifinals and the final as they happen, read only. The link is made by
 * the host's script (`poker-event.ts tv-link`) and good until it expires.
 */
export async function pokerTvHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const verdict = verifyTicket(req.query.ticket, 'poker-tv');
    const eventId = String(req.params.eventId ?? '');
    if (!verdict.ok || !/^[A-Za-z0-9_-]{1,80}$/.test(eventId) || verdict.ticket.userId !== eventId) {
      res.status(401).set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).type('text/plain').send('This screen link has expired. Ask the host for a new one.');
      return;
    }
    const page = await publicPageFor(POKER_KEY);
    if (!page) {
      res.status(404).type('text/plain').send('Speed Poker is not available here yet.');
      return;
    }
    const host = requestHost(req);
    const sockets = host ? ` https://${host} wss://${host} http://${host} ws://${host}` : '';
    res
      .status(200)
      .set({
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': PAGE_CSP.replace("connect-src 'none'", `connect-src 'self'${sockets}`),
        'X-Game-Version': page.version,
      })
      .send(withGlobal(POKER_KEY, page.html, { tv: req.query.ticket, eventId }));
  } catch (error) {
    next(error);
  }
}

/**
 * Secret Squad in a phone browser, `GET /squad`: the same page with no
 * session, which signs itself in by email code (same origin, so no CORS) and
 * connects with the token it gets. Its policy lets it reach this server only.
 */
export async function squadWebHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const page = await publicPageFor(SQUAD_KEY);
    if (!page) {
      res.status(404).type('text/plain').send('Secret Squad is not available here yet.');
      return;
    }
    const host = requestHost(req);
    const sockets = host ? ` https://${host} wss://${host} http://${host} ws://${host}` : '';
    res
      .status(200)
      .set({
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': PAGE_CSP
          .replace("connect-src 'none'", `connect-src 'self'${sockets}`)
          .replace("form-action 'none'", "form-action 'self'"),
        'X-Game-Version': page.version,
      })
      .send(withGlobal(SQUAD_KEY, page.html, { web: true }));
  } catch (error) {
    next(error);
  }
}

// ---------------------------------------------------------------- Meow's level (game-progress.service)

/**
 * The page with `window.__SOWAKA_PROGRESS = {level, ticket, url}` just
 * before `</head>`: the stored level (0 when there is none), a `progress`
 * ticket, and where to report a new level. Should the read fail, the page
 * gets level 0 and keeps its own; it reports that, and nothing is lost.
 */
async function withProgress(key: string, html: string, viewer: GameViewer): Promise<string> {
  if (!viewer.org) return html;
  let level = 0;
  try {
    level = await storedLevel(viewer.org, viewer.userId, key);
  } catch (error) {
    logger.warn('Game progress could not be read; the page keeps its own level', { key, error: String(error) });
  }
  const ticket = mintTicket({ userId: viewer.userId, org: viewer.org, name: viewer.name }, { kind: 'progress' });
  const script = `<script>window.__SOWAKA_PROGRESS=${scriptJson({ level, ticket, url: `/games/progress/${key}` })}</script>`;
  const head = html.search(/<\/head>/i);
  return head >= 0 ? html.slice(0, head) + script + html.slice(head) : script + html;
}

/**
 * `POST /games/progress/:key` with `X-Game-Ticket` and `{level}`, or, from
 * inside the app (whose page policy allows no connection, only images),
 * `GET /games/progress/:key?level=&ticket=` as an image. No session: the
 * ticket says who. Keeps the higher level and answers 204; a key that keeps
 * no level falls through to the Games routes.
 */
export async function progressHandler(req: Request, res: Response, next: NextFunction) {
  const key = keyOf(req);
  if (!PROGRESS_GAMES.has(key)) {
    next();
    return;
  }
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  try {
    const raw = req.method === 'GET' ? req.query.ticket : req.get('x-game-ticket');
    const verdict = verifyTicket(raw, 'progress');
    if (!verdict.ok) {
      res.status(401).json({ success: false, message: verdict.error });
      return;
    }
    const level = parseLevel(req.method === 'GET' ? req.query.level : req.body?.level);
    if (level === null) {
      res.status(400).json({ success: false, message: 'level must be a whole number from 1 to 999' });
      return;
    }
    const { org, userId } = verdict.ticket;
    if (!withinRate(`${org}|${userId}`)) {
      res.status(429).json({ success: false, message: 'Too many reports; try again in a minute' });
      return;
    }
    await raiseLevel(org, userId, key, level);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
}

// ---------------------------------------------------------------- time on a game's page (game-time.service)

/**
 * `GET /games/time/:key?s=<seconds>&o=1&ticket=<time>`, asked for as an image
 * by the lines every game page is served with: `s` seconds on screen since
 * its last report, `o=1` on the first of a visit. No session: the ticket says
 * who and which game. Answers a 1×1 GIF, so the page knows it landed; a bad
 * ticket or count gets no image and the page keeps the seconds for its next try.
 */
export async function gameTimeHandler(req: Request, res: Response, next: NextFunction) {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
  try {
    const key = keyOf(req);
    const who = /^[a-z0-9-]{1,64}$/.test(key) ? readTimeTicket(req.query.ticket, key) : null;
    if (!who) {
      res.status(401).json({ success: false, message: 'ticket_invalid' });
      return;
    }
    const seconds = parseSeconds(req.query.s);
    if (seconds === null) {
      res.status(400).json({ success: false, message: 's must be a whole number of seconds, 1 or more' });
      return;
    }
    if (!withinRate(`time|${who.userId}|${key}`)) {
      res.status(429).json({ success: false, message: 'Too many reports; try again in a minute' });
      return;
    }
    await addGameTime(who, key, seconds, req.query.o === '1');
    res.status(200).type('image/gif').send(PIXEL);
  } catch (error) {
    next(error);
  }
}

export async function submitScoreHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.json({ success: true, ...(await submitScore(viewerOf(req), keyOf(req), req.body?.score)) });
  } catch (error) {
    next(error);
  }
}

export async function leaderboardHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.json({ success: true, ...(await leaderboardFor(viewerOf(req), keyOf(req))) });
  } catch (error) {
    next(error);
  }
}

/** The Games home in one round trip; see `gamesHomeFor`. */
export async function homeHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.json({ success: true, ...(await gamesHomeFor(viewerOf(req).userId)) });
  } catch (error) {
    next(error);
  }
}

/** The company's individuals by engagement points, `?period=week|all`. */
export async function pointsLeaderboardHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const period = parsePeriod(req.query.period);
    res.json({ success: true, ...(await pointsLeaderboardFor(viewerOf(req).userId, period)) });
  } catch (error) {
    next(error);
  }
}
