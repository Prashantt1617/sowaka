// Engagement games as Suwi cards (30 Nov 2026, Playbook: game-session, relay-game-setup, tournament-tv):
//  - prepare_game: create (as a draft: nothing is posted), change, or delete a hosted game, the Games page's
//    POST /admin/games, PATCH and DELETE /admin/games/:gameId (game.service). No notification.
//  - prepare_publish_game: post a game to the feed, POST /admin/games/:gameId/publish (publishGame). It sends
//    the "live game" push to the whole company, so it is sendsNotice: the card shows the push word for word.
//  - prepare_relay: create a relay event (a draft) or rename it, POST /admin/relay/events and PUT …/:eventId
//    (relay-import.service). Teams and questions come from files uploaded on the Relay page, and publishing
//    takes its intro video there too.
//  - prepare_void_match: Tournament TV's Void on a played match, POST /admin/cup/matches/:id/void
//    (cup-bets.service voidMatch). A parallel match opens again at once and both players get a push, so it is
//    sendsNotice. Only HR with every dashboard tab (the TV's own rule).
import { games } from '../../config/db';
import { cupEvents, cupMatches } from '../../services/cup.service';
import type { ConnectPost } from '../../models/connect.model';
import type { CupMatch } from '../../models/cup.model';
import { hasAllDashboardTabs } from '../../middleware/admin.middleware';
import { createGame, deleteGame, publishGame, updateGame } from '../../services/game.service';
import { createEvent, listEvents, updateEventConfig } from '../../services/relay-import.service';
import { voidMatch } from '../../services/cup-bets.service';
import { postAudience } from '../../services/connect-notifications.service';
import { companyDisplayName } from '../../services/company-settings.service';
import { defineExecutor, propose, SuwiActionError } from '../proposals';
import { defineTools, str, SuwiContext } from '../tools';
import { norm } from './people';

const GAMES_LINK = { label: 'Open Games', view: 'games' };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

async function gameOf(ctx: SuwiContext, ref: unknown) {
  const all = await games().find({ org: ctx.org }, { projection: { _id: 0 } }).sort({ updatedAt: -1 }).toArray();
  const r = norm(ref);
  const g = all.find((x) => x.id === str(ref)) ?? all.find((x) => norm(x.name) === r) ?? all.find((x) => norm(x.name).includes(r));
  if (!g) throw new Error(`No game "${str(ref)}". Games: ${all.slice(0, 12).map((x) => x.name).join(', ') || 'none yet'}`);
  return g;
}

/** The live-game push as connect-notifications.service notifyLiveGameStarted words it. */
const liveGameCopy = (gameName: string, host: string) => ({ title: `🎮 Live ${gameName} starting now`, body: `${host || 'Your company'} is hosting. Join in!` });

defineTools({
  name: 'prepare_game',
  area: 'connect',
  acts: true,
  label: (i) => `Prepared: ${str(i.action) || 'change'} game ${str(i.game) || str(i.name)}`,
  description: 'Prepare ONE card to create (as a draft, not posted), change, or delete a hosted game on the Games page. action create: name, description, hostedUrl (https), optional instructions, technology vanilla_js/react_js, accentColor #RRGGBB. action update: game = its name, then only the fields to change (active false hides it). action delete: game (its scores go too). Posting it to the feed is prepare_publish_game. No notification.',
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['create', 'update', 'delete'] },
      game: { type: 'string', description: 'Existing game name or id (update, delete)' },
      name: { type: 'string' }, description: { type: 'string' }, hostedUrl: { type: 'string' }, instructions: { type: 'string' },
      technology: { type: 'string', enum: ['vanilla_js', 'react_js'] }, accentColor: { type: 'string' }, active: { type: 'boolean' },
    },
    required: ['action'],
  },
  api: { method: 'POST', path: '/admin/games' },
  async run(ctx, i) {
    const action = str(i.action);
    const input: Record<string, unknown> = {};
    for (const k of ['name', 'description', 'hostedUrl', 'instructions', 'technology', 'accentColor']) if (str(i[k])) input[k] = str(i[k], 1000);
    if (typeof i.active === 'boolean') input.active = i.active;
    if (action === 'create') {
      const miss = ['name', 'description', 'hostedUrl'].filter((k) => !input[k]);
      if (miss.length) throw new Error(`To create the game, ask for: ${miss.join(', ')}`);
      if (!/^https:\/\//i.test(String(input.hostedUrl))) throw new Error('hostedUrl must be an https link');
      const title = `New game "${input.name}" (draft)`;
      const proposalId = await propose(ctx, {
        kind: 'game_create', area: 'connect', title, summary: `${input.description}`,
        lines: [
          { text: `Adds the game "${input.name}" on the Games page, hosted at ${input.hostedUrl}. It is not posted: nobody sees it or gets a push until it is published.` },
          { text: 'Undo deletes it again.', tone: 'info' },
        ],
        effectiveFrom: ctx.today, undoable: true, payload: { input },
      });
      return { data: { prepared: true, title, note: 'Nothing happens until HR confirms.' }, proposalId, links: [GAMES_LINK] };
    }
    const g = await gameOf(ctx, i.game ?? i.name);
    if (action === 'delete') {
      const title = `Delete the game "${g.name}"`;
      const proposalId = await propose(ctx, {
        kind: 'game_delete', area: 'connect', title, summary: `${g.name} and its scores are deleted.`,
        lines: [{ text: `Deletes "${g.name}" and every score on its leaderboard. A feed post already made for it stays.` }, { text: 'Cannot be undone.', tone: 'warn' }],
        effectiveFrom: ctx.today, undoable: false, payload: { id: g.id, name: g.name },
      });
      return { data: { prepared: true, title, note: 'Nothing happens until HR confirms.' }, proposalId, links: [GAMES_LINK] };
    }
    if (action !== 'update') throw new Error('action is create, update or delete');
    if (i.game === undefined) delete input.name;
    const keys = Object.keys(input).filter((k) => JSON.stringify((g as unknown as Record<string, unknown>)[k] ?? null) !== JSON.stringify(input[k]));
    if (!keys.length) return { data: { prepared: false, message: 'Nothing would change.' } };
    const rows = keys.map((k) => ({ name: k, current: String((g as unknown as Record<string, unknown>)[k] ?? '—'), next: String(input[k]) }));
    const title = `Change the game "${g.name}"`;
    const proposalId = await propose(ctx, {
      kind: 'game_update', area: 'connect', title, summary: rows.map((r) => `${r.name}: ${r.current} → ${r.next}`).join('; '),
      lines: [{ text: `Changes ${rows.map((r) => r.name).join(', ')} on "${g.name}". No notification.` }, { text: 'Undo puts the earlier values back.', tone: 'info' }],
      effectiveFrom: ctx.today, undoable: true, preview: { field: 'Game', rows, skipped: [] },
      payload: { id: g.id, input: Object.fromEntries(keys.map((k) => [k, input[k]])), before: Object.fromEntries(keys.map((k) => [k, (g as unknown as Record<string, unknown>)[k] ?? ''])) },
    });
    return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [GAMES_LINK] };
  },
}, {
  name: 'prepare_publish_game',
  area: 'connect',
  acts: true,
  sendsNotice: true,
  label: (i) => `Prepared: publish game ${str(i.game)}`,
  description: 'Prepare posting a game to the Connect feed (Games page, Publish): it is playable at once and the whole company gets a "live game" push; the card shows it word for word. game = its name. Cannot be undone.',
  input_schema: { type: 'object', properties: { game: { type: 'string' } }, required: ['game'] },
  api: { method: 'POST', path: '/admin/games/x/publish' },
  async run(ctx, i) {
    const g = await gameOf(ctx, i.game);
    if (!g.active) throw new Error(`"${g.name}" is switched off: turn it on first (prepare_game update active true)`);
    const host = await companyDisplayName(ctx.org, 'Your company');
    const copy = liveGameCopy(g.name, ctx.user.name || host);
    const fake = { org: ctx.org, audience: { label: 'Company', org: ctx.org } } as unknown as ConnectPost;
    const to = (await postAudience(fake)).length;
    const title = `Publish "${g.name}" to the feed`;
    const lines = [
      { text: `Posts "${g.name}" to the Connect feed for the whole company, as ${host}; it is playable at once with a leaderboard.` },
      { text: `Push title: "${copy.title}"` },
      { text: `Push text: "${copy.body}"` },
      { text: `To: ${plural(to, 'person', 'people')}. When: the moment you confirm.`, tone: 'info' as const },
      { text: 'Cannot be undone: the post can be removed from Connect, but the push stays sent.', tone: 'warn' as const },
    ];
    const proposalId = await propose(ctx, { kind: 'game_publish', area: 'connect', title, summary: lines[0].text, lines, effectiveFrom: ctx.today, undoable: false, payload: { id: g.id, copy, to } });
    return { data: { prepared: true, title, audience: to, note: 'Nothing is posted or sent until HR confirms.' }, proposalId, links: [GAMES_LINK] };
  },
}, {
  name: 'prepare_relay',
  area: 'connect',
  acts: true,
  label: (i) => `Prepared: relay event ${str(i.name) || str(i.event)}`,
  description: 'Prepare ONE card to create a relay game event as a draft (name), or rename a draft one (event = its current name, name = the new one). Teams and questions are uploaded as sheets on the Relay page, and publishing (with its intro video) is done there. No notification.',
  input_schema: { type: 'object', properties: { event: { type: 'string', description: 'Existing event (rename)' }, name: { type: 'string' } }, required: ['name'] },
  api: { method: 'POST', path: '/admin/relay/events' },
  async run(ctx, i) {
    const name = str(i.name, 120);
    if (!name) throw new Error('Give the event name');
    const link = { label: 'Open Relay', view: 'relay' };
    if (!str(i.event)) {
      const title = `New relay event "${name}" (draft)`;
      const proposalId = await propose(ctx, {
        kind: 'relay_create', area: 'connect', title, summary: 'A draft relay event, with the default rounds and timings.',
        lines: [{ text: `Creates the relay event "${name}" as a draft. Next, on the Relay page: upload the teams sheet and the questions sheet, then publish.` }, { text: 'No Undo from Suwi; a draft can be left unused.', tone: 'info' }],
        effectiveFrom: ctx.today, undoable: false, payload: { name },
      });
      return { data: { prepared: true, title }, proposalId, links: [link] };
    }
    const all = await listEvents(ctx.userId);
    const r = norm(i.event);
    const e = all.find((x) => x.id === str(i.event)) ?? all.find((x) => norm(x.name) === r) ?? all.find((x) => norm(x.name).includes(r));
    if (!e) throw new Error(`No relay event "${str(i.event)}". Events: ${all.slice(0, 10).map((x) => x.name).join(', ') || 'none'}`);
    if (e.status === 'live') throw new Error('That event is live: it cannot be changed');
    const title = `Rename the relay event "${e.name}"`;
    const proposalId = await propose(ctx, {
      kind: 'relay_rename', area: 'connect', title, summary: `${e.name} → ${name}`,
      lines: [{ text: `Renames "${e.name}" to "${name}" (${e.teamCount} teams, ${e.itemCount} questions so far).` }, { text: 'Undo puts the old name back.', tone: 'info' }],
      effectiveFrom: ctx.today, undoable: true, payload: { id: e.id, name, before: e.name },
    });
    return { data: { prepared: true, title }, proposalId, links: [link] };
  },
}, {
  name: 'prepare_void_match',
  area: 'connect',
  acts: true,
  sendsNotice: true,
  label: (i) => `Prepared: void match ${str(i.match) || 'last'}`,
  description: 'Prepare voiding a played match\'s result on Tournament TV (the current tournament): the match is played again. match = a player\'s name, the match label (e.g. QF1), or "last" for the latest decided one. A parallel match reopens at once and both players get a push (shown word for word). Only before the winner has moved on. Cannot be undone.',
  input_schema: { type: 'object', properties: { match: { type: 'string' } }, required: ['match'] },
  api: { method: 'POST', path: '/admin/cup/matches/x/void' },
  async run(ctx, i) {
    if (!hasAllDashboardTabs(ctx.user)) return { data: { prepared: false, message: 'Tournament TV and its Void are for HR with the whole dashboard.' } };
    const event = await cupEvents().find({ org: ctx.org, active: true }, { projection: { _id: 0 } }).sort({ lobbyAt: -1 }).limit(1).next();
    if (!event) return { data: { prepared: false, message: 'No tournament is on right now.' } };
    const played = (await cupMatches().find({ eventId: event.id, status: { $nin: ['scheduled', 'betting'] } } as never, { projection: { _id: 0 } }).toArray()) as CupMatch[];
    const nameOf = (u: string) => event.entrants.find((e) => e.userId === u)?.name ?? 'Colleague';
    const ref = norm(i.match);
    let m: CupMatch | undefined;
    if (!ref || ref === 'last' || ref === 'latest') m = played.filter((x) => x.decidedAt).sort((a, b) => +new Date(b.decidedAt!) - +new Date(a.decidedAt!))[0];
    else {
      const hits = played.filter((x) => norm(x.label) === ref || x.id === str(i.match) || x.players.some((p) => norm(nameOf(p)).includes(ref)));
      if (hits.length > 1) {
        const latest = hits.filter((x) => x.round === Math.max(...hits.map((h) => h.round)));
        if (latest.length === 1) m = latest[0];
        else throw new Error(`More than one match matches: ${hits.slice(0, 6).map((x) => `${x.label} (${x.players.map(nameOf).join(' v ')})`).join(', ')}`);
      } else m = hits[0];
    }
    if (!m) throw new Error(`No played match matches "${str(i.match)}" in ${event.name}`);
    const players = m.players.map(nameOf);
    const winner = m.winnerId ? nameOf(m.winnerId) : null;
    const window = event.startWindowSec >= 60 ? `${Math.round(event.startWindowSec / 60)} minutes` : `${event.startWindowSec} seconds`;
    const pushes = m.kind !== 'sequential';
    const title = `Void ${m.label}: ${players.join(' v ')}`;
    const lines = [
      { text: `Voids the result of ${m.label} in ${event.name} (${players.join(' v ')}${winner ? `, won by ${winner}` : ''}). The match is played again from the start; bets on it are returned.` },
      ...(pushes
        ? [
          { text: `Push title: "${event.name}"` },
          { text: 'Push text: "Your match is on. Join in ' + window + '."' },
          { text: `To: the 2 players (${players.join(', ')}). When: the moment you confirm; they have ${window} to join.`, tone: 'info' as const },
        ]
        : [{ text: 'It goes back on the TV\'s queue; no push is sent now.', tone: 'info' as const }]),
      { text: 'Cannot be undone: the old result is gone.', tone: 'warn' as const },
    ];
    const proposalId = await propose(ctx, { kind: 'cup_void_match', area: 'connect', title, summary: lines[0].text, lines, effectiveFrom: ctx.today, undoable: false, payload: { matchId: m.id, attempt: m.attempt, label: m.label } });
    return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open Tournament TV', view: 'cuptv' }] };
  },
});

const actor = async (userId: string) => {
  const { users } = await import('../../config/db');
  const u = await users().findOne({ userId }, { projection: { _id: 0, userId: 1, name: 1, org: 1 } });
  if (!u?.org) throw new SuwiActionError(401, 'Your account was not found');
  return u;
};

defineExecutor('game_create', {
  async run(p) { const g = await createGame(p.userId, (p.payload as { input: Record<string, never> }).input); return { message: `"${g.name}" is on the Games page as a draft.`, undo: { id: g.id } }; },
  async undo(p) { await deleteGame(p.userId, String((p.undo as { id: string }).id)); return 'The game is deleted again.'; },
});
defineExecutor('game_update', {
  async run(p) { const x = p.payload as { id: string; input: Record<string, never> }; const g = await updateGame(p.userId, x.id, x.input); return { message: `"${g.name}" is updated.` }; },
  async undo(p) { const x = p.payload as { id: string; before: Record<string, never> }; await updateGame(p.userId, x.id, x.before); return 'The game is back as it was.'; },
});
defineExecutor('game_delete', {
  async run(p) { const x = p.payload as { id: string; name: string }; await deleteGame(p.userId, x.id); return { message: `"${x.name}" is deleted.` }; },
});
defineExecutor('game_publish', {
  sendsNotice: true,
  async run(p) {
    const x = p.payload as { id: string; copy: { title: string; body: string }; to: number };
    const g = await games().findOne({ id: x.id, org: p.org });
    const me = await actor(p.userId);
    if (!g || liveGameCopy(g.name, me.name ?? '').title !== x.copy.title) throw new SuwiActionError(409, 'The game changed since this was prepared. Ask Suwi again so the card shows the push that will go.');
    await publishGame(p.userId, x.id);
    return { message: `"${g.name}" is on the feed; the live-game push is going to ${x.to} people.` };
  },
});
defineExecutor('relay_create', {
  async run(p) { const e = await createEvent(p.userId, (p.payload as { name: string }).name); return { message: `The relay event "${e.name}" is saved as a draft. Upload its teams and questions on the Relay page.` }; },
});
defineExecutor('relay_rename', {
  async run(p) { const x = p.payload as { id: string; name: string }; await updateEventConfig(p.userId, x.id, { name: x.name }); return { message: `Renamed to "${x.name}".` }; },
  async undo(p) { const x = p.payload as { id: string; before: string }; await updateEventConfig(p.userId, x.id, { name: x.before }); return `The name is "${x.before}" again.`; },
});
defineExecutor('cup_void_match', {
  sendsNotice: true,
  async run(p) {
    const x = p.payload as { matchId: string; attempt: number; label: string };
    const now = await cupMatches().findOne({ id: x.matchId, org: p.org } as never, { projection: { _id: 0, attempt: 1 } });
    if (!now || now.attempt !== x.attempt) throw new SuwiActionError(409, 'The match changed since this was prepared. Ask Suwi again.');
    const me = await actor(p.userId);
    const { users } = await import('../../config/db');
    const full = await users().findOne({ userId: p.userId });
    if (!full || !hasAllDashboardTabs(full)) throw new SuwiActionError(403, 'Tournament TV is for HR with the whole dashboard');
    await voidMatch({ userId: me.userId, name: me.name ?? 'HR', org: me.org!, hr: true }, x.matchId);
    return { message: `${x.label}'s result is void; the match is played again.` };
  },
});
