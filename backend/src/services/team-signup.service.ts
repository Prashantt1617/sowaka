/**
 * Team sign-up (catalog key `team-signup`): people form teams of five on the Games tab before an
 * event. Someone starts a team and shares its five-letter code; others join with it. People without
 * a team go on a list. Teams are per office: a code only works for people of the same office.
 *
 * When sign-up closes, the server regroups every office by itself (`groupEvent`): full teams stay,
 * short teams are filled from the list, the smallest short teams are broken up to fill the others,
 * and one or two people left over join full teams as a sixth member. That runs once (the event is
 * claimed by status), from the background loop or the first page read after the close.
 *
 * Collections: team_signup_events, team_signup_teams, team_signup_people. Identity comes from the
 * page's ticket only (routes/team-signup.routes.ts).
 */
import { randomInt, randomUUID } from 'node:crypto';
import { getDb } from '../config/db';
import type { User } from '../models/user.model';
import { logger } from '../utils/logger';
import { officeKey, officeOf } from './secret-squad.service';

export const TEAM_SIZE = 5;

export interface TeamSignupEvent {
  id: string;
  org: string;
  title: string;
  closesAt: Date;
  status: 'open' | 'grouping' | 'final';
  groupedAt?: Date;
  createdAt: Date;
}
export interface TeamSignupTeam {
  eventId: string;
  org: string;
  code: string;
  name: string;
  office: string;
  leaderId: string;
  count: number;
  createdAt: Date;
}
export interface TeamSignupPerson {
  eventId: string;
  org: string;
  userId: string;
  name: string;
  office: string;
  team: string | null;
  /** The team they signed up with, kept when the regroup moves them. */
  signedUpTeam?: string | null;
  joinedAt: Date;
}

export interface TeamViewer {
  userId: string;
  org: string;
}

export class TeamError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

const events = () => getDb().collection<TeamSignupEvent>('team_signup_events');
const teams = () => getDb().collection<TeamSignupTeam>('team_signup_teams');
const people = () => getDb().collection<TeamSignupPerson>('team_signup_people');
const users = () => getDb().collection<User>('users');

let indexed = false;
async function ensureIndexes() {
  if (indexed) return;
  await Promise.all([
    events().createIndex({ org: 1, createdAt: -1 }),
    teams().createIndex({ eventId: 1, code: 1 }, { unique: true }),
    people().createIndex({ eventId: 1, userId: 1 }, { unique: true }),
    people().createIndex({ eventId: 1, team: 1 }),
  ]);
  indexed = true;
}

/** The company's current event: the newest one. */
export async function currentEvent(org: string): Promise<TeamSignupEvent | null> {
  return events().findOne({ org }, { sort: { createdAt: -1 } });
}

const isOpen = (event: TeamSignupEvent, now = Date.now()) => event.status === 'open' && event.closesAt.getTime() > now;

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 5 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
const cleanCode = (value: unknown) => String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
const cleanName = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 30);

async function viewerProfile(viewer: TeamViewer): Promise<{ name: string; office: string }> {
  const user = await users().findOne({ org: viewer.org, userId: viewer.userId }, { projection: { _id: 0, userId: 1, org: 1, name: 1, location: 1 } });
  if (!user) throw new TeamError(403, 'Open this page from the Sowaka app.');
  return { name: String(user.name || 'Someone').trim(), office: (await officeOf(user as User)) ?? '' };
}

// ------------------------------------------------------------------ what the page sees

export async function stateFor(viewer: TeamViewer) {
  await ensureIndexes();
  let event = await currentEvent(viewer.org);
  if (!event) return { event: null, me: null, team: null };
  if (event.status === 'open' && event.closesAt.getTime() <= Date.now()) {
    await groupEvent(event.id).catch((error) => logger.error('Team sign-up regroup failed', { error: String(error) }));
    event = (await events().findOne({ id: event.id })) ?? event;
  }
  const me = await people().findOne({ eventId: event.id, userId: viewer.userId });
  const profile = me ? { name: me.name, office: me.office } : await viewerProfile(viewer);
  let team = null;
  if (me?.team) {
    const row = await teams().findOne({ eventId: event.id, code: me.team });
    if (row) {
      const members = await people().find({ eventId: event.id, team: row.code }).sort({ joinedAt: 1 }).toArray();
      team = {
        code: row.code,
        name: row.name,
        members: members.map((m) => ({ id: m.userId, name: m.name, leader: m.userId === row.leaderId })),
      };
    }
  }
  return {
    event: {
      title: event.title,
      closes: event.closesAt.getTime(),
      status: isOpen(event) ? 'open' : event.status === 'final' ? 'final' : 'closed',
    },
    me: me ? { id: me.userId, name: me.name, office: me.office } : null,
    profile: { name: profile.name, office: profile.office },
    team,
  };
}

async function openEventFor(viewer: TeamViewer): Promise<TeamSignupEvent> {
  await ensureIndexes();
  const event = await currentEvent(viewer.org);
  if (!event) throw new TeamError(404, 'There is no team sign-up right now.');
  if (!isOpen(event)) throw new TeamError(409, 'Sign-up has closed.');
  return event;
}

/** Their row on the list, made on first use. */
async function personFor(event: TeamSignupEvent, viewer: TeamViewer): Promise<TeamSignupPerson> {
  const existing = await people().findOne({ eventId: event.id, userId: viewer.userId });
  if (existing) return existing;
  const profile = await viewerProfile(viewer);
  const row: TeamSignupPerson = {
    eventId: event.id,
    org: event.org,
    userId: viewer.userId,
    name: profile.name,
    office: profile.office,
    team: null,
    joinedAt: new Date(),
  };
  await people().updateOne({ eventId: event.id, userId: viewer.userId }, { $setOnInsert: row }, { upsert: true });
  return (await people().findOne({ eventId: event.id, userId: viewer.userId }))!;
}

export async function peek(viewer: TeamViewer, codeInput: unknown) {
  const event = await openEventFor(viewer);
  const code = cleanCode(codeInput);
  if (code.length !== 5) throw new TeamError(400, 'A team code has five letters and numbers.');
  const team = await teams().findOne({ eventId: event.id, code });
  if (!team) throw new TeamError(404, "We couldn't find that code. Check it with your team leader.");
  const profile = await viewerProfile(viewer);
  if (officeKey(team.office) !== officeKey(profile.office)) {
    throw new TeamError(409, `${team.name} is a ${team.office || 'different'} team. Teams are made within one office.`);
  }
  const leader = await people().findOne({ eventId: event.id, userId: team.leaderId });
  return { peek: { code: team.code, name: team.name, leader: leader?.name ?? '', count: team.count } };
}

export async function start(viewer: TeamViewer, input: { teamName?: unknown }) {
  const event = await openEventFor(viewer);
  const name = cleanName(input.teamName);
  if (name.length < 2) throw new TeamError(400, 'Give your team a name.');
  const me = await personFor(event, viewer);
  if (me.team) throw new TeamError(409, "You're already in a team. Leave it first to start another.");
  const taken = await teams().findOne({ eventId: event.id, office: me.office, name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') });
  if (taken) throw new TeamError(409, 'Another team already has that name. Try another.');
  let code = '';
  for (let i = 0; i < 8 && !code; i++) {
    const candidate = newCode();
    try {
      await teams().insertOne({ eventId: event.id, org: event.org, code: candidate, name, office: me.office, leaderId: viewer.userId, count: 1, createdAt: new Date() });
      code = candidate;
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  }
  if (!code) throw new TeamError(500, 'Something went wrong. Please try again.');
  const moved = await people().updateOne({ eventId: event.id, userId: viewer.userId, team: null }, { $set: { team: code, signedUpTeam: code } });
  if (!moved.modifiedCount) {
    await teams().deleteOne({ eventId: event.id, code });
    throw new TeamError(409, "You're already in a team.");
  }
  return stateFor(viewer);
}

export async function join(viewer: TeamViewer, input: { code?: unknown }) {
  const event = await openEventFor(viewer);
  await peek(viewer, input.code);
  const code = cleanCode(input.code);
  const me = await personFor(event, viewer);
  if (me.team === code) return stateFor(viewer);
  if (me.team) throw new TeamError(409, "You're already in a team. Leave it first to switch.");
  const seat = await teams().findOneAndUpdate({ eventId: event.id, code, count: { $lt: TEAM_SIZE } }, { $inc: { count: 1 } });
  if (!seat) throw new TeamError(409, 'That team already has five people.');
  const moved = await people().updateOne({ eventId: event.id, userId: viewer.userId, team: null }, { $set: { team: code, signedUpTeam: code } });
  if (!moved.modifiedCount) {
    await teams().updateOne({ eventId: event.id, code }, { $inc: { count: -1 } });
    throw new TeamError(409, "You're already in a team.");
  }
  return stateFor(viewer);
}

/** On the list without a team. */
export async function solo(viewer: TeamViewer) {
  const event = await openEventFor(viewer);
  await personFor(event, viewer);
  return stateFor(viewer);
}

/** Takes someone out of their team; the team goes when its last person leaves, and a new leader is the next to have joined. */
async function removeFromTeam(event: TeamSignupEvent, userId: string) {
  const person = await people().findOne({ eventId: event.id, userId });
  if (!person?.team) return;
  const code = person.team;
  const moved = await people().updateOne({ eventId: event.id, userId, team: code }, { $set: { team: null, signedUpTeam: null } });
  if (!moved.modifiedCount) return;
  const team = await teams().findOneAndUpdate({ eventId: event.id, code }, { $inc: { count: -1 } }, { returnDocument: 'after' });
  if (!team) return;
  const rest = await people().find({ eventId: event.id, team: code }).sort({ joinedAt: 1 }).toArray();
  if (!rest.length) await teams().deleteOne({ eventId: event.id, code });
  else if (team.leaderId === userId) await teams().updateOne({ eventId: event.id, code }, { $set: { leaderId: rest[0]!.userId } });
}

/** Leaves their team (back on the list), or, with no team, comes off the list. */
export async function leave(viewer: TeamViewer) {
  const event = await openEventFor(viewer);
  const me = await people().findOne({ eventId: event.id, userId: viewer.userId });
  if (!me) return stateFor(viewer);
  if (me.team) await removeFromTeam(event, viewer.userId);
  else await people().deleteOne({ eventId: event.id, userId: viewer.userId, team: null });
  return stateFor(viewer);
}

/** A leader removes someone from their team. */
export async function kick(viewer: TeamViewer, input: { id?: unknown }) {
  const event = await openEventFor(viewer);
  const me = await people().findOne({ eventId: event.id, userId: viewer.userId });
  const team = me?.team ? await teams().findOne({ eventId: event.id, code: me.team }) : null;
  if (!team || team.leaderId !== viewer.userId) throw new TeamError(403, 'Only the team leader can remove people.');
  const id = String(input.id ?? '');
  const them = await people().findOne({ eventId: event.id, userId: id, team: team.code });
  if (!them || id === viewer.userId) throw new TeamError(404, "That person isn't in your team.");
  await removeFromTeam(event, id);
  return stateFor(viewer);
}

// ------------------------------------------------------------------ the regroup at close

export interface PlanTeam {
  code: string | null;
  members: string[];
}

/**
 * One office's final teams. `existing` are the teams as people signed up (members in join order),
 * `loose` the people without one. Pure, so the check can test it.
 */
export function planOffice(existing: PlanTeam[], loose: string[], size = TEAM_SIZE): PlanTeam[] {
  const done: PlanTeam[] = [];
  let parts: PlanTeam[] = [];
  for (const team of existing) {
    if (!team.members.length) continue;
    (team.members.length >= size ? done : parts).push({ code: team.code, members: [...team.members] });
  }
  const pool = [...loose];
  const fill = () => {
    parts.sort((a, b) => b.members.length - a.members.length);
    for (const team of parts) while (team.members.length < size && pool.length) team.members.push(pool.shift()!);
    for (const team of parts.filter((t) => t.members.length >= size)) done.push(team);
    parts = parts.filter((t) => t.members.length < size);
  };
  fill();
  while (parts.length > 1) {
    parts.sort((a, b) => a.members.length - b.members.length);
    pool.push(...parts.shift()!.members);
    fill();
  }
  while (pool.length) {
    const members = pool.splice(0, size);
    (members.length >= size ? done : parts).push({ code: null, members });
    if (parts.length > 1) {
      parts.sort((a, b) => a.members.length - b.members.length);
      pool.unshift(...parts.shift()!.members);
      fill();
    }
  }
  const last = parts[0];
  // One or two left over: a sixth member on full teams beats a team of one or two.
  if (last && last.members.length <= 2 && done.length >= last.members.length) {
    last.members.forEach((member, i) => done[i]!.members.push(member));
    return done;
  }
  return last ? [...done, last] : done;
}

const FESTIVE = [
  'Jingle Five', 'Snow Squad', 'Candy Canes', 'Frosty Five', 'Sleigh Riders', 'Tinsel Town', 'Gingerbread Gang',
  'Mistletoe Crew', 'North Stars', 'Reindeer Run', 'Holly Jolly', 'Plum Puddings', 'Silver Bells', 'Snowballs',
  'Stocking Stuffers', 'Yule Logs', 'Merry Makers', 'Elf Squad', 'Hot Cocoa', 'Winter Wonders',
];

/** Regroups every office, once: whoever claims the event (open → grouping) does it. */
export async function groupEvent(eventId: string): Promise<boolean> {
  const event = await events().findOneAndUpdate(
    { id: eventId, status: 'open', closesAt: { $lte: new Date() } },
    { $set: { status: 'grouping' } },
    { returnDocument: 'after' },
  );
  if (!event) return false;
  try {
    const everyone = await people().find({ eventId }).sort({ joinedAt: 1 }).toArray();
    const allTeams = await teams().find({ eventId }).sort({ createdAt: 1 }).toArray();
    const offices = new Map<string, { label: string; teams: PlanTeam[]; loose: string[] }>();
    const officeFor = (label: string) => {
      const key = officeKey(label);
      if (!offices.has(key)) offices.set(key, { label, teams: [], loose: [] });
      return offices.get(key)!;
    };
    const byCode = new Map(allTeams.map((t) => [t.code, t]));
    const members = new Map<string, string[]>();
    for (const person of everyone) {
      if (person.team && byCode.has(person.team)) members.set(person.team, [...(members.get(person.team) ?? []), person.userId]);
      else officeFor(person.office).loose.push(person.userId);
    }
    for (const team of allTeams) officeFor(team.office).teams.push({ code: team.code, members: members.get(team.code) ?? [] });
    const usedNames = new Set(allTeams.map((t) => t.name.toLowerCase()));
    let fresh = 0;
    const freshName = () => {
      for (const name of FESTIVE) if (!usedNames.has(name.toLowerCase())) { usedNames.add(name.toLowerCase()); return name; }
      fresh += 1;
      return `Team ${fresh}`;
    };
    for (const office of offices.values()) {
      const plan = planOffice(office.teams, office.loose);
      const kept = new Set(plan.map((t) => t.code).filter(Boolean));
      for (const team of office.teams) if (team.code && !kept.has(team.code)) await teams().deleteOne({ eventId, code: team.code });
      for (const team of plan) {
        let code = team.code;
        if (!code) {
          for (let i = 0; i < 8 && !code; i++) {
            const candidate = newCode();
            try {
              await teams().insertOne({ eventId, org: event.org, code: candidate, name: freshName(), office: office.label, leaderId: team.members[0]!, count: team.members.length, createdAt: new Date() });
              code = candidate;
            } catch (error) {
              if ((error as { code?: number }).code !== 11000) throw error;
            }
          }
        } else {
          const row = byCode.get(code)!;
          const leaderId = team.members.includes(row.leaderId) ? row.leaderId : team.members[0]!;
          await teams().updateOne({ eventId, code }, { $set: { count: team.members.length, leaderId } });
        }
        await people().updateMany({ eventId, userId: { $in: team.members } }, { $set: { team: code } });
      }
    }
    await events().updateOne({ id: eventId }, { $set: { status: 'final', groupedAt: new Date() } });
    logger.info('Team sign-up regrouped', { eventId, org: event.org, people: everyone.length });
    return true;
  } catch (error) {
    await events().updateOne({ id: eventId, status: 'grouping' }, { $set: { status: 'open' } });
    throw error;
  }
}

/** The background loop: regroups any event whose sign-up has closed. */
let loop: NodeJS.Timeout | null = null;
export function startTeamSignupRunner() {
  if (loop) return;
  loop = setInterval(async () => {
    try {
      const due = await events().find({ status: 'open', closesAt: { $lte: new Date() } }).project<{ id: string }>({ _id: 0, id: 1 }).toArray();
      for (const row of due) await groupEvent(row.id);
    } catch (error) {
      logger.error('Team sign-up runner failed', { error: String(error) });
    }
  }, 30_000);
}
export function stopTeamSignupRunner() {
  if (loop) clearInterval(loop);
  loop = null;
}

// ------------------------------------------------------------------ for the script

export async function createEvent(org: string, title: string, closesAt: Date): Promise<TeamSignupEvent> {
  await ensureIndexes();
  const event: TeamSignupEvent = { id: randomUUID(), org, title, closesAt, status: 'open', createdAt: new Date() };
  await events().insertOne(event);
  return event;
}

export async function overview(org: string) {
  const event = await currentEvent(org);
  if (!event) return null;
  const all = await people().find({ eventId: event.id }).sort({ joinedAt: 1 }).toArray();
  const rows = await teams().find({ eventId: event.id }).sort({ office: 1, createdAt: 1 }).toArray();
  return {
    event,
    teams: rows.map((t) => ({ ...t, members: all.filter((p) => p.team === t.code).map((p) => p.name) })),
    loose: all.filter((p) => !p.team).map((p) => `${p.name} (${p.office || 'no office'})`),
  };
}
