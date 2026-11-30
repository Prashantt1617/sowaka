// Engagement reads and authoring that connect.ts and connect-contests.ts do
// not cover: app usage (who signed in, who opens the app, what they use, by
// department and office), the contests list with a contest's results, and
// editing a post the asker published (an announcement, an event or a plain
// post) through Connect's own edit. Moderation (taking content down or
// hiding it) stays with people: Suwi never removes or edits someone else's
// post. Reminding quiet people is a push, so Suwi only names them here.
import { connectPosts } from '../../config/db';
import { ConnectPost } from '../../models/connect.model';
import { updateConnectPost } from '../../services/connect.service';
import { contestDetail, listContests } from '../../services/engagement-contests.service';
import { gameDetail, gamesOverview } from '../../services/engagement-games.service';
import { usageSummary, usageTrend } from '../../services/engagement-usage.service';
import { defineTools, dmy, listTable, num, str, viewLink } from '../tools';
import { defineExecutor, propose } from '../proposals';

const USAGE = viewLink('App usage', 'appusage');
const GAMES = viewLink('Games', 'games');
import { MIN_GROUP } from './connect';

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const words = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 2);

/** Kinds of post Suwi may edit, and the body fields each one may change. */
const EDITABLE: Partial<Record<ConnectPost['type'], { label: string; fields: string[] }>> = {
  hr_announcement: { label: 'announcement', fields: ['title', 'text'] },
  event: { label: 'event', fields: ['title', 'subtitle', 'date', 'time', 'location', 'prize'] },
  new_post: { label: 'post', fields: ['text'] },
};
const postText = (p: Pick<ConnectPost, 'body'>) => String(p.body.title ?? p.body.text ?? p.body.question ?? '').slice(0, 120);

defineTools(
  {
    name: 'app_usage',
    area: 'connect',
    label: (i) => `App usage${i.from ? ` ${i.from} to ${i.to ?? ''}` : ', last 30 days'}`,
    description: 'How people use the Sowaka app over a date range (default the last 30 days; at most a year): how many have signed in at least once and who never has, who opened the app in the range, who has gone quiet (signed in before but not opened it in the range), what they used (app punch, leave, overtime, claims, posts, games, contests, payslips), by department and office, with the active-people trend by week. Optionally one department or office. Rates are given only for groups of 10 or more. Use for "how many people use the app", "who hasn\'t logged in", "which office uses the app least". Suwi does not send reminders: HR does that from Engagement › App usage.',
    input_schema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string', description: 'YYYY-MM-DD' },
        department: { type: 'string' }, office: { type: 'string' },
        listPeople: { type: 'boolean', description: 'List who never signed in and who has gone quiet (default true)' },
      },
    },
    api: { method: 'GET', path: '/admin/engagement/usage/summary' },
    async run(ctx, i) {
      const to = typeof i.to === 'string' && DATE.test(i.to) ? i.to : ctx.today;
      const from = typeof i.from === 'string' && DATE.test(i.from) ? i.from : addDays(to, -29);
      const caller = { userId: ctx.userId, org: ctx.org };
      const [s, trend] = await Promise.all([usageSummary(caller, { from, to }), usageTrend(ctx.org, { from, to, gran: 'week' } as never).catch(() => null)]);
      const dep = str(i.department, 80).toLowerCase(), office = str(i.office, 80).toLowerCase();
      const people = s.people.filter((p) => (!dep || p.dept.toLowerCase().includes(dep)) && (!office || p.loc.toLowerCase().includes(office)));
      const n = people.length;
      const count = (f: (p: (typeof people)[number]) => boolean) => people.filter(f).length;
      const uses = (['appPunch', 'leave', 'ot', 'reimb', 'post', 'game', 'contest', 'payslips', 'review'] as const)
        .map((k) => ({ what: { appPunch: 'punched in on the app', leave: 'asked for leave', ot: 'claimed overtime', reimb: 'filed a claim', post: 'posted on Connect', game: 'played a game', contest: 'took part in a contest', payslips: 'opened payslips', review: 'sent a review (managers)' }[k], people: count((p) => p[k]) }));
      const groupBy = (key: 'dept' | 'loc') => {
        const g = new Map<string, { group: string; people: number; signedIn: number; opened: number }>();
        for (const p of people) {
          const k = p[key] || 'Not set';
          const row = g.get(k) ?? { group: k, people: 0, signedIn: 0, opened: 0 };
          row.people++; if (p.loggedIn) row.signedIn++; if (p.opened) row.opened++;
          g.set(k, row);
        }
        return [...g.values()].map((r) => (r.people >= MIN_GROUP ? { ...r, openedRate: `${pct(r.opened, r.people)}%` } : r)).sort((a, b) => b.people - a.people);
      };
      const never = people.filter((p) => !p.loggedIn);
      const quiet = people.filter((p) => p.loggedIn && !p.opened);
      const list = i.listPeople !== false;
      const tables = list ? [
        ...(never.length ? [{ title: 'Never signed in', columns: ['Name', 'Department', 'Office'], rows: never.slice(0, 200).map((p) => [p.name, p.dept, p.loc]), report: USAGE }] : []),
        ...(quiet.length ? [{ title: 'Signed in before, not opened in this range', columns: ['Name', 'Department', 'Office', 'Last opened'], rows: quiet.slice(0, 200).map((p) => [p.name, p.dept, p.loc, p.lastOpen ?? 'not since tracking began']), report: USAGE }] : []),
      ] : [];
      return {
        data: {
          range: { from: s.from, to: s.to }, trackingSince: s.trackingSince, estimatedUntil: s.estimatedUntil ?? undefined,
          filter: dep || office ? { department: dep || undefined, office: office || undefined } : undefined,
          people: n, signedInEver: count((p) => p.loggedIn), neverSignedIn: never.length, openedInRange: count((p) => p.opened), goneQuiet: quiet.length,
          ...(n >= MIN_GROUP ? { openedRate: `${pct(count((p) => p.opened), n)}%` } : {}),
          used: uses,
          byDepartment: groupBy('dept').slice(0, 30), byOffice: groupBy('loc').slice(0, 30),
          weeklyActive: trend?.buckets.filter((b) => !b.untracked).map((b) => ({ from: b.from, active: b.app + b.bio + b.present, ...(b.estimated ? { estimated: true } : {}) })),
          note: 'Opened = had the app open on at least one day in the range. A reminder to quiet people is a notification: HR sends it from Engagement › App usage.',
        },
        tables: tables.length ? tables : undefined,
        links: [{ label: 'Open app usage', view: 'appusage' }],
      };
    },
  },
  {
    name: 'contests',
    area: 'connect',
    label: (i) => (i.contest ? `Contest: ${i.contest}` : 'Contests'),
    description: 'Connect contests (Most Likely, Best Photo, Caption This), newest first: each one\'s status (live or closed), when it closes, entries, votes, people taking part and the leader so far; and who took part in the last 30 days. With contest (an id or words from its title/task), that one contest\'s results: ranked entries, nominations, who has not taken part yet, and taking part by department and office. Use for "who won the photo contest", "how is the Most Likely contest going". Closing a contest early sends its results notification, so Suwi does not close contests: HR does that on the Contests page.',
    input_schema: { type: 'object', properties: { contest: { type: 'string', description: 'Contest id or words from it' }, status: { type: 'string', enum: ['live', 'closed', 'any'] }, limit: { type: 'number' } } },
    api: { method: 'GET', path: '/admin/engagement/contests' },
    async run(ctx, i) {
      const all = await listContests(ctx.org);
      const want = str(i.contest, 120);
      if (want) {
        const ws = words(want);
        const hit = all.contests.find((c) => c.id === want) ?? all.contests.find((c) => ws.length && ws.every((w) => `${c.name} ${c.title} ${c.task} ${c.question}`.toLowerCase().includes(w)));
        if (!hit) throw new Error(`No contest matches "${want}". Recent ones: ${all.contests.slice(0, 6).map((c) => `${c.name}: ${c.title || c.task || c.question}`).join('; ') || 'none'}.`);
        const d = await contestDetail(ctx.org, hit.id);
        if (!d) throw new Error('That contest is gone');
        const ranked = listTable(`${d.contest.title || d.contest.name}: entries`, d.entries, [['Place', (e) => d.entries.indexOf(e) + 1], ['By', (e) => e.by.name], ['Entry', (e) => e.text || (e.photoUrl ? 'Photo' : '')], ['Votes', (e) => e.votes], ['Points', (e) => e.points]], viewLink('Contests', 'contests'));
        return {
          ...(ranked ? { tables: [ranked] } : {}),
          data: {
            contest: { id: d.contest.id, name: d.contest.name, title: d.contest.title || d.contest.task || d.contest.question, status: d.contest.status, closesAt: d.contest.closesAt, audienceSize: d.contest.audienceSize, entries: d.contest.entries, votes: d.contest.votes, participants: d.contest.participants, leader: d.contest.leader, pointsPerVote: d.contest.pointsPerVote },
            // Names and counts only: no photo links (signed URLs) reach the model.
            ranked: d.entries.slice(0, 10).map((e, k) => ({ place: k + 1, by: e.by.name, text: e.text || undefined, votes: e.votes, points: e.points, hasPhoto: Boolean(e.photoUrl) || undefined })),
            mostTagged: d.tagged.slice(0, 10).map((r) => ({ name: r.person.name, tags: r.tags, points: r.points })),
            notYetCount: d.notYet.length,
            byDepartment: d.byDepartment.slice(0, 20), byOffice: d.byLocation.slice(0, 20),
          },
          links: [{ label: 'Open contests', view: 'contests' }],
        };
      }
      const status = i.status === 'live' || i.status === 'closed' ? i.status : 'any';
      const rows = all.contests.filter((c) => status === 'any' || c.status === status).slice(0, num(i.limit, 20, 1, 100));
      const table = listTable('Contests', rows, [['Contest', (c) => c.title || c.task || c.question || c.name], ['Status', (c) => c.status], ['Closes', (c) => dmy(c.closesAt)], ['Entries', (c) => c.entries], ['Votes', (c) => c.votes], ['Leader', (c) => c.leader]], viewLink('Contests', 'contests'));
      return {
        ...(table ? { tables: [table] } : {}),
        data: {
          contests: rows.map((c) => ({ id: c.id, name: c.name, title: c.title || c.task || c.question, status: c.status, closesAt: c.closesAt, publishedAt: c.publishedAt, entries: c.entries, votes: c.votes, participants: c.participants, leader: c.leader, pinned: c.pinned || undefined })),
          last30Days: all.last30,
        },
        links: [{ label: 'Open contests', view: 'contests' }],
      };
    },
  },
  {
    name: 'games_overview',
    area: 'connect',
    label: (i) => (i.game ? `Game: ${i.game}` : 'Games'),
    description: 'The games on the company\'s app, as Engagement › Games shows them: each game (solo challenge, group game or live event) with how many people played it in a range (default the last 30 days) and ever, plays, tournaments run and open, and who has never played any game; the company\'s top players by engagement points from games. With game (its name or key), that game\'s board (best scores or points, plays, last played) and its tournaments with state, winner and top standings. Use for "which game is most played", "who won the poker tournament", "who hasn\'t played any game".',
    input_schema: { type: 'object', properties: { game: { type: 'string', description: 'Game name or key' }, days: { type: 'number', description: 'Range for "recent" counts, default 30' } } },
    api: { method: 'GET', path: '/admin/engagement/games' },
    async run(ctx, i) {
      const o = await gamesOverview(ctx.org);
      const want = str(i.game, 80).toLowerCase();
      if (want) {
        const g = o.games.find((x) => x.key === want || x.name.toLowerCase() === want) ?? o.games.find((x) => x.name.toLowerCase().includes(want) || want.includes(x.name.toLowerCase()));
        if (!g) throw new Error(`No game called "${want}" on the company's app. Games: ${o.games.map((x) => x.name).join(', ') || 'none'}.`);
        const d = await gameDetail(ctx.org, g.key);
        const board = listTable(`${g.name}: board`, d.board.rows.slice(0, 200), [['Rank', (r) => r.rank], ['Name', (r) => r.name], ['Department', (r) => r.department], [d.board.label || 'Best', (r) => r.best ?? r.points], ['Plays', (r) => r.plays], ['Last played', (r) => dmy(r.lastAt)]], GAMES);
        return {
          ...(board ? { tables: [board] } : {}),
          data: {
            game: { key: g.key, name: g.name, kind: g.kind, tagline: g.tagline },
            board: { by: d.board.by, label: d.board.label, higherIsBetter: d.board.higherIsBetter, top: d.board.rows.slice(0, 15).map((r) => ({ rank: r.rank, name: r.name, department: r.department, best: r.best, points: r.points, plays: r.plays, lastAt: r.lastAt?.slice(0, 10) })), players: d.board.rows.length },
            tournaments: d.tournaments.slice(0, 10).map((t) => ({ name: t.name, type: t.type, state: t.state, phase: t.phase, startsAt: t.startsAt, players: t.players, winner: t.winner, top: t.standings.slice(0, 5).map((s) => `${s.place}. ${s.name} (${s.detail})`) })),
          },
          links: [{ label: 'Open games', view: 'games' }],
        };
      }
      const days = num(i.days, 30, 1, 365);
      const since = Date.now() / 1000 - days * 86_400;
      const per = o.games.map((g, k) => {
        const rows = o.plays.filter(([gi]) => gi === k);
        const recent = rows.filter(([, , at]) => at >= since);
        return { name: g.name, kind: g.kind, liveOnly: g.liveOnly || undefined, playersRecent: new Set(recent.map(([, w]) => w)).size, playsRecent: recent.length, playersEver: new Set(rows.map(([, w]) => w)).size, tournaments: g.tournaments, tournamentsOpen: g.tournamentsOpen || undefined };
      }).sort((a, b) => b.playersRecent - a.playersRecent || b.playersEver - a.playersEver);
      const active = o.people.filter((p) => !p.left);
      const played = new Set(o.plays.map(([, w]) => w));
      const never = o.people.filter((p, k) => !p.left && !played.has(k));
      const top = [...o.board].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([w, n]) => ({ name: o.people[w]?.name, department: o.people[w]?.department, points: n }));
      return {
        data: { recentDays: days, games: per, peopleAtCompany: active.length, neverPlayedAny: never.length, topByGamePoints: top, note: 'Points are engagement points that games paid; a ranking is for HR to read, not to post.' },
        tables: [
          listTable(`Games · last ${days} days`, per, [['Game', (g) => g.name], ['Kind', (g) => g.kind], [`Players (${days} d)`, (g) => g.playersRecent], [`Plays (${days} d)`, (g) => g.playsRecent], ['Players ever', (g) => g.playersEver], ['Tournaments', (g) => g.tournaments]], GAMES),
          ...(never.length ? [{ title: 'Never played a game', columns: ['Name', 'Department', 'Office'], rows: never.slice(0, 200).map((p) => [p.name, p.department, p.location]), report: GAMES }] : []),
        ].filter((t) => t !== undefined),
        links: [{ label: 'Open games', view: 'games' }],
      };
    },
  },
  {
    name: 'prepare_edit_post',
    area: 'connect',
    acts: true,
    label: (i) => `Prepared: edit post ${i.post ?? ''}`,
    description: 'Prepare editing a Connect post YOU (the asker) published: an announcement (title, text), an event (title, subtitle, date YYYY-MM-DD, time, location, prize) or a plain post (text), through Connect\'s own edit. post: its id or words from it. Give only the fields to change. Polls cannot be edited once people may have voted (publish a new one), and someone else\'s post is never edited by Suwi: taking content down or changing it is moderation, which stays with HR on the Feed page. Editing sends no notification. Changes nothing until HR confirms; Undo puts the old words back.',
    input_schema: {
      type: 'object',
      properties: {
        post: { type: 'string', description: 'Post id or words from it' },
        title: { type: 'string' }, text: { type: 'string' }, subtitle: { type: 'string' },
        date: { type: 'string' }, time: { type: 'string' }, location: { type: 'string' }, prize: { type: 'string' },
      },
      required: ['post'],
    },
    api: { method: 'PATCH', path: '/connect/posts/x' },
    async run(ctx, i) {
      const want = str(i.post, 200);
      const mine = await connectPosts().find({ org: ctx.org, 'author.userId': ctx.userId } as never, { projection: { _id: 0, id: 1, type: 1, body: 1, publishedAt: 1 }, sort: { publishedAt: -1 }, limit: 200 }).toArray();
      const ws = words(want);
      const matches = mine.filter((p) => p.id === want).length ? mine.filter((p) => p.id === want)
        : mine.filter((p) => ws.length && ws.every((w) => JSON.stringify([p.body.title, p.body.text, p.body.subtitle]).toLowerCase().includes(w)));
      if (!matches.length) throw new Error(`None of your posts matches "${want}". Suwi edits only posts you published. Your latest: ${mine.slice(0, 5).map((p) => `"${postText(p)}"`).join(', ') || 'none'}.`);
      if (matches.length > 1) return { data: { prepared: false, message: 'More than one of your posts matches: say which.', posts: matches.slice(0, 6).map((p) => ({ id: p.id, text: postText(p), publishedAt: p.publishedAt })) } };
      const post = matches[0];
      const kind = EDITABLE[post.type];
      if (!kind) throw new Error(post.type === 'survey' ? 'A poll cannot be edited once it is out (votes were cast on these words). Publish a new poll with prepare_connect_post instead.' : 'This kind of post is edited on the Feed page, not by Suwi.');
      const changes: Record<string, string> = {};
      for (const f of kind.fields) {
        if (typeof i[f] !== 'string') continue;
        const v = str(i[f], f === 'text' ? 3000 : 180);
        if (f === 'date' && !DATE.test(v)) throw new Error('An event date is YYYY-MM-DD');
        if (v !== String(post.body[f] ?? '')) changes[f] = v;
      }
      if (!Object.keys(changes).length) return { data: { prepared: false, message: `Nothing to change: give ${kind.fields.join(', ')}.` } };
      if (('title' in changes && !changes.title && post.type !== 'new_post') || ('text' in changes && !changes.text && post.type !== 'event')) throw new Error('That would leave the post empty');
      const before = Object.fromEntries(Object.keys(changes).map((k) => [k, String(post.body[k] ?? '')]));
      const lines = [
        ...Object.entries(changes).map(([k, v]) => ({ text: `${k[0].toUpperCase()}${k.slice(1)}: "${before[k].slice(0, 200) || '(empty)'}" → "${v.slice(0, 400) || '(empty)'}"` })),
        { text: 'The post stays where it is in the feed, with its likes and comments; it shows as edited. No notification goes out.', tone: 'info' as const },
        { text: 'Undo puts the old words back.', tone: 'info' as const },
      ];
      const proposalId = await propose(ctx, {
        kind: 'connect.edit_post', area: 'connect', title: `Edit your ${kind.label}: ${postText(post).slice(0, 60)}`,
        summary: `Changes ${Object.keys(changes).join(', ')} on your ${kind.label} "${postText(post).slice(0, 80)}".`,
        lines, undoable: true,
        payload: { byUserId: ctx.userId, postId: post.id, type: post.type, changes, before },
      });
      return { data: { prepared: true, post: postText(post), changes, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open the feed', view: 'feed' }] };
    },
  },
);

async function editBody(byUserId: string, postId: string, type: ConnectPost['type'], fields: Record<string, string>) {
  const post = await connectPosts().findOne({ id: postId }, { projection: { _id: 0, body: 1 } });
  if (!post) throw new Error('That post is gone');
  return updateConnectPost(byUserId, postId, { type, body: { ...post.body, ...fields } });
}

defineExecutor('connect.edit_post', {
  async run(p) {
    const { byUserId, postId, type, changes } = p.payload as { byUserId: string; postId: string; type: ConnectPost['type']; changes: Record<string, string> };
    await editBody(byUserId, postId, type, changes);
    return { message: `Edited the post (${Object.keys(changes).join(', ')}).` };
  },
  async undo(p) {
    const { byUserId, postId, type, before } = p.payload as { byUserId: string; postId: string; type: ConnectPost['type']; before: Record<string, string> };
    await editBody(byUserId, postId, type, before);
    return 'The post has its old words back.';
  },
});
