/**
 * Appraisals (company feature `appraisals`): when appraisals happen (Setup › Performance › Appraisal
 * months) and the running of one cycle (Performance › Appraisals): budget by team, how each team's
 * increments are decided, the heads' recommendations, HR's review and the release.
 *
 * - `appraisal_settings`: one row per company: the months, the same every year or per financial year,
 *   and teams with months of their own.
 * - `appraisal_cycles`: one row per cycle (`id` = "2027-04"): the company budget, each team's budget,
 *   method, head, status, the head's recommended % and HR's final % per person, and the release.
 * - `appraisal_reminders`: heads HR asked Suwi to nudge. Recorded only: nothing is sent from here.
 *
 * Who is in a team, their CTC and their score are read when the cycle is read, never copied: people
 * from `users` (by department), CTC from `salary_structures`, score = the average of their sent formal
 * reviews (`feedback_records`) since the last appraisal. Releasing records the schedule only; it does
 * not change anyone's salary structure.
 */
import { getDb } from '../config/db';
import {
  AppraisalMethod, AppraisalPerson, CycleStage, TeamMethod, TeamStatus, BELL_MIN_PEOPLE, MONTHS,
  cycleDates, cycleLabel, defaultMethod, manualFill, round1, suggestSplit, suggestion, sumCost,
} from '../shared/appraisals';

export class AppraisalError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const fail = (status: number, message: string): never => { throw new AppraisalError(status, message); };

const settingsCol = () => getDb().collection('appraisal_settings');
const cyclesCol = () => getDb().collection('appraisal_cycles');
const remindersCol = () => getDb().collection('appraisal_reminders');

// ---------- settings

export interface AppraisalSettings {
  sameEveryYear: boolean;
  /** The months when `sameEveryYear`. */
  months: string[];
  /** Per financial year ("2027-28") when not. */
  byFy: Record<string, string[]>;
  teams: { team: string; months: string[] }[];
}

const monthList = (v: unknown) => (Array.isArray(v) ? MONTHS.filter((m) => v.includes(m)) : []);

export async function getSettings(org: string): Promise<{ settings: AppraisalSettings | null; teams: string[] }> {
  const row = await settingsCol().findOne({ org });
  const teams = (await peopleOf(org)).teams.map((t) => t.team);
  return { settings: row ? { sameEveryYear: row.sameEveryYear !== false, months: monthList(row.months), byFy: (row.byFy as Record<string, string[]>) ?? {}, teams: (row.teams as AppraisalSettings['teams']) ?? [] } : null, teams };
}

export async function saveSettings(org: string, body: Record<string, unknown>, byUserId?: string): Promise<AppraisalSettings> {
  const sameEveryYear = body.sameEveryYear !== false;
  const months = monthList(body.months);
  const byFy: Record<string, string[]> = {};
  if (body.byFy && typeof body.byFy === 'object') {
    for (const [k, v] of Object.entries(body.byFy as Record<string, unknown>)) if (/^\d{4}-\d{2}$/.test(k)) byFy[k] = monthList(v);
  }
  const known = new Set((await peopleOf(org)).teams.map((t) => t.team));
  const teams = (Array.isArray(body.teams) ? body.teams : []).slice(0, 40)
    .map((t: { team?: unknown; months?: unknown }) => ({ team: String(t?.team ?? ''), months: monthList(t?.months) }))
    .filter((t) => known.has(t.team) && t.months.length);
  if (sameEveryYear && !months.length) fail(400, 'Pick at least one month');
  if (!sameEveryYear && !Object.values(byFy).some((l) => l.length)) fail(400, 'Pick at least one month');
  const doc = { sameEveryYear, months, byFy, teams };
  await settingsCol().updateOne({ org }, { $set: { ...doc, updatedAt: new Date(), updatedByUserId: byUserId } }, { upsert: true });
  return doc;
}

// ---------- people

/** The departments that take part: everyone but the founders, who are not appraised in a cycle. */
const LEFT_OUT = new Set(['Leadership']);

interface Roster { teams: { team: string; people: AppraisalPerson[] }[]; byId: Record<string, { name: string; department?: string }> }

/**
 * Who takes part, by team (department): joined before `joinedBefore`, not leaving, with a salary
 * structure (their CTC) and at least one formal review since `since` (their score).
 */
export async function peopleOf(org: string, joinedBefore?: string, since = '2026-04'): Promise<Roster> {
  const db = getDb();
  const users = await db.collection('users').find({ org }).project({ _id: 0, userId: 1, name: 1, department: 1, designation: 1, joiningDate: 1, status: 1, hiddenFromDirectory: 1, exit: 1, lifecycleStatus: 1 }).toArray();
  const byId: Roster['byId'] = {};
  for (const u of users) byId[u.userId] = { name: u.name, department: u.department };
  const cut = joinedBefore ? new Date(joinedBefore + 'T00:00:00Z').getTime() : Infinity;
  const live = users.filter((u) => !u.hiddenFromDirectory && u.status !== 'exited' && !u.exit && !['notice', 'exited', 'left'].includes(String(u.lifecycleStatus ?? ''))
    && u.department && !LEFT_OUT.has(u.department) && (!u.joiningDate || new Date(u.joiningDate).getTime() < cut));
  const ids = live.map((u) => u.userId);
  const [structures, reviews] = await Promise.all([
    db.collection('salary_structures').find({ org, userId: { $in: ids } }).project({ _id: 0, userId: 1, annualCtcPaise: 1 }).toArray(),
    db.collection('feedback_records').find({ employeeUserId: { $in: ids }, status: 'sent', period: { $gte: since } }).project({ _id: 0, employeeUserId: 1, overallScore: 1 }).toArray(),
  ]);
  const ctc: Record<string, number> = {};
  for (const s of structures) if (s.annualCtcPaise > 0) ctc[s.userId] = s.annualCtcPaise;
  const scores: Record<string, number[]> = {};
  for (const r of reviews) if (typeof r.overallScore === 'number') (scores[r.employeeUserId] = scores[r.employeeUserId] ?? []).push(r.overallScore);
  const teams: Record<string, AppraisalPerson[]> = {};
  for (const u of live) {
    const s = scores[u.userId];
    if (!ctc[u.userId] || !s?.length) continue;
    (teams[u.department] = teams[u.department] ?? []).push({ userId: u.userId, name: u.name, designation: u.designation ?? '', score: Math.round((s.reduce((a, b) => a + b, 0) / s.length) * 100) / 100, ctcPaise: ctc[u.userId] });
  }
  const list = Object.entries(teams).map(([team, people]) => ({ team, people: people.sort((a, b) => a.name.localeCompare(b.name)) }))
    .sort((a, b) => b.people.length - a.people.length || a.team.localeCompare(b.team));
  return { teams: list, byId };
}

// ---------- cycles

export interface CycleTeam {
  team: string;
  headUserId: string;
  budgetPaise: number;
  method: TeamMethod;
  status: TeamStatus;
  /** The head's recommended % per person. */
  recs: Record<string, number>;
  recsBy?: 'head' | 'hr';
  /** HR's change per person, with the reason. */
  final: Record<string, { pct: number; reason: string; at: Date }>;
  sentBackNote?: string;
  submittedAt?: Date;
  approvedAt?: Date;
}

interface CycleDoc {
  org: string; id: string; stage: CycleStage;
  companyBudgetPaise: number;
  teams: CycleTeam[];
  sentAt?: Date;
  release: { letter: string; seeAt: string; headsSee: boolean; scheduledAt?: Date };
  /** Sowaka Demo only: heads who answer as soon as the budget is sent, so the demo has replies to review (written by the seed). */
  demoReplies?: { team: string; adjust?: Record<string, number>; overPaise?: number }[];
}

async function cycleDoc(org: string, id: string): Promise<CycleDoc> {
  const row = await cyclesCol().findOne({ org, id });
  if (!row) fail(404, 'No such appraisal');
  return row as unknown as CycleDoc;
}

const teamOf = (c: CycleDoc, team: string) => c.teams.find((t) => t.team === team) ?? fail(404, 'No such team in this appraisal');

export async function listCycles(org: string) {
  const rows = await cyclesCol().find({ org }).project({ _id: 0, id: 1, stage: 1 }).sort({ id: -1 }).toArray();
  return rows.map((r) => ({ id: r.id as string, label: cycleLabel(r.id), stage: r.stage as CycleStage }));
}

/** The cycle as every page of it reads it: teams with their people, totals and what each method gives. */
export async function readCycle(org: string, id: string) {
  const c = await cycleDoc(org, id);
  const dates = cycleDates(id);
  const roster = await peopleOf(org, dates.joinedBefore, prevCycleMonth(id));
  const peopleBy: Record<string, AppraisalPerson[]> = {};
  for (const t of roster.teams) peopleBy[t.team] = t.people;
  const reminded = new Set((await remindersCol().find({ org, cycle: id }).project({ team: 1 }).toArray()).map((r) => r.team as string));
  const teams = c.teams.map((t) => {
    const people = peopleBy[t.team] ?? [];
    const sugg = suggestion(t.method, people, t.budgetPaise);
    const hasRecs = Object.keys(t.recs ?? {}).length > 0;
    const finalPct: Record<string, number> = {};
    for (const p of people) { const f = t.final?.[p.userId]; const r = t.recs?.[p.userId]; if (f) finalPct[p.userId] = f.pct; else if (r != null) finalPct[p.userId] = r; }
    const ctcPaise = people.reduce((s, p) => s + p.ctcPaise, 0);
    return {
      team: t.team,
      head: { userId: t.headUserId, name: roster.byId[t.headUserId]?.name ?? '' },
      budgetPaise: t.budgetPaise, ctcPaise, method: t.method, bellAllowed: people.length >= BELL_MIN_PEOPLE,
      status: t.status, recsBy: t.recsBy ?? null, sentBackNote: t.sentBackNote ?? null, reminded: reminded.has(t.team),
      people: people.map((p) => ({ ...p, suggested: sugg[p.userId] ?? null, rec: t.recs?.[p.userId] ?? null, final: finalPct[p.userId] ?? null, edited: t.final?.[p.userId] ? { pct: t.final[p.userId].pct, reason: t.final[p.userId].reason, from: t.recs?.[p.userId] ?? null } : null })),
      recommendedPaise: hasRecs ? sumCost(people, t.recs) : null,
      finalPaise: hasRecs ? sumCost(people, finalPct) : null,
    };
  });
  const given = teams.reduce((s, t) => s + t.budgetPaise, 0);
  return {
    id, label: cycleLabel(id), stage: c.stage, dates, sentAt: c.sentAt ?? null,
    companyBudgetPaise: c.companyBudgetPaise, givenPaise: given,
    teams, release: c.release,
  };
}

/** Scores count from the month of the last appraisal: the same month a year before. */
function prevCycleMonth(id: string): string {
  const [y, m] = id.split('-').map(Number);
  return `${y - 1}-${String(m).padStart(2, '0')}`;
}

const needStage = (c: CycleDoc, stage: CycleStage, what: string) => { if (c.stage !== stage) fail(409, what); };
const paise = (v: unknown) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 0 && n <= 1e13 ? n : fail(400, 'Enter an amount'); };
const pctOf = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 100 ? round1(n) : fail(400, 'An increment is a percentage from 0 to 100'); };

export async function saveBudget(org: string, id: string, body: Record<string, unknown>) {
  const c = await cycleDoc(org, id);
  needStage(c, 'budget', 'Budgets are set before they go to the heads');
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (body.companyBudgetPaise != null) set.companyBudgetPaise = paise(body.companyBudgetPaise);
  const teams = Array.isArray(body.teams) ? (body.teams as { team: string; budgetPaise: unknown }[]) : [];
  for (const t of teams) {
    const i = c.teams.findIndex((x) => x.team === t.team);
    if (i < 0) fail(404, 'No such team in this appraisal');
    set[`teams.${i}.budgetPaise`] = paise(t.budgetPaise);
  }
  await cyclesCol().updateOne({ org, id }, { $set: set });
  return readCycle(org, id);
}

/** Suwi's split: the company budget across teams by pay and review scores (suggestSplit), saved. */
export async function suggestBudgetSplit(org: string, id: string) {
  const c = await cycleDoc(org, id);
  needStage(c, 'budget', 'Budgets are set before they go to the heads');
  const view = await readCycle(org, id);
  const split = suggestSplit(c.companyBudgetPaise, view.teams.map((t) => ({ team: t.team, people: t.people })));
  const set: Record<string, unknown> = { updatedAt: new Date() };
  c.teams.forEach((t, i) => { set[`teams.${i}.budgetPaise`] = split[t.team] ?? 0; });
  await cyclesCol().updateOne({ org, id }, { $set: set });
  return readCycle(org, id);
}

export async function saveMethod(org: string, id: string, team: string, body: Record<string, unknown>) {
  const c = await cycleDoc(org, id);
  needStage(c, 'budget', 'A team’s method is set before the budget goes to the heads');
  const i = c.teams.findIndex((x) => x.team === team);
  if (i < 0) fail(404, 'No such team in this appraisal');
  const method = (['bell', 'rate', 'manual'] as AppraisalMethod[]).includes(body.method as AppraisalMethod) ? (body.method as AppraisalMethod) : fail(400, 'Pick how increments are decided');
  const view = await readCycle(org, id);
  const n = view.teams.find((t) => t.team === team)?.people.length ?? 0;
  if (method === 'bell' && n < BELL_MIN_PEOPLE) fail(400, `Bell curve is for teams of ${BELL_MIN_PEOPLE} or more`);
  const old = c.teams[i].method;
  const b = (body.bell ?? {}) as { bands?: unknown[]; headCanMove?: unknown };
  const r = (body.rate ?? {}) as { rows?: unknown[]; scaleDown?: unknown; headChange?: unknown; headChangeBy?: unknown };
  const mn = (body.manual ?? {}) as { showScore?: unknown; allowOver?: unknown };
  const bands = old.bell.bands.map((band, k) => { const x = (b.bands?.[k] ?? {}) as { share?: unknown; inc?: unknown }; return { ...band, share: x.share != null ? pctOf(x.share) : band.share, inc: x.inc != null ? pctOf(x.inc) : band.inc }; });
  if (method === 'bell' && Math.round(bands.reduce((s, x) => s + x.share, 0)) !== 100) fail(400, 'The bands’ shares need to add up to 100%');
  const rows = old.rate.rows.map((row, k) => { const x = (r.rows?.[k] ?? {}) as { inc?: unknown }; return { ...row, inc: x.inc != null ? pctOf(x.inc) : row.inc }; });
  const next: TeamMethod = {
    method,
    bell: { bands, headCanMove: b.headCanMove != null ? b.headCanMove === true : old.bell.headCanMove },
    rate: { rows, scaleDown: r.scaleDown != null ? r.scaleDown === true : old.rate.scaleDown, headChange: r.headChange != null ? r.headChange === true : old.rate.headChange, headChangeBy: r.headChangeBy != null ? pctOf(r.headChangeBy) : old.rate.headChangeBy },
    manual: { showScore: mn.showScore != null ? mn.showScore === true : old.manual.showScore, allowOver: mn.allowOver != null ? mn.allowOver === true : old.manual.allowOver },
  };
  await cyclesCol().updateOne({ org, id }, { $set: { [`teams.${i}.method`]: next, updatedAt: new Date() } });
  return readCycle(org, id);
}

/**
 * Budgets go to the heads: every team waits on its head. In Sowaka Demo the seed names the heads who
 * answer at once (`demoReplies`): their recommendation is what their method gives, with the seed's
 * changes for named people, so the review has something in it.
 */
export async function sendToHeads(org: string, id: string) {
  const c = await cycleDoc(org, id);
  needStage(c, 'budget', 'This appraisal has already gone to the heads');
  if (c.teams.some((t) => !(t.budgetPaise > 0))) fail(400, 'Give every team a budget first');
  if (c.teams.reduce((s, t) => s + t.budgetPaise, 0) > c.companyBudgetPaise) fail(400, 'Teams have been given more than the company budget');
  const view = await readCycle(org, id);
  const now = new Date();
  const teams: CycleTeam[] = c.teams.map((t) => ({ ...t, status: 'waiting' as TeamStatus, recs: {}, final: {} }));
  for (const reply of c.demoReplies ?? []) {
    const t = teams.find((x) => x.team === reply.team), v = view.teams.find((x) => x.team === reply.team);
    if (!t || !v) continue;
    const recs = suggestion(t.method, v.people, t.budgetPaise);
    for (const p of v.people) if (recs[p.userId] == null) recs[p.userId] = 0;
    // A manual team's head types each increment: the seed gives them, by name, as `adjust`.
    for (const p of v.people) if (reply.adjust?.[p.name] != null) recs[p.userId] = reply.adjust[p.name];
    // The budget may have changed since the seed: a head named to go over lands `overPaise` over it
    // (the extra on their best-scored person), every other head within it.
    const cost = sumCost(v.people, recs), best = [...v.people].sort((a, b) => b.score - a.score)[0];
    if (reply.overPaise && best) recs[best.userId] = Math.max(0, round1(recs[best.userId] + ((t.budgetPaise + reply.overPaise - cost) / best.ctcPaise) * 100));
    else if (cost > t.budgetPaise && cost > 0) for (const p of v.people) recs[p.userId] = Math.floor(recs[p.userId] * (t.budgetPaise / cost) * 2) / 2;
    Object.assign(t, { recs, recsBy: 'head', status: 'submitted', submittedAt: now });
  }
  await cyclesCol().updateOne({ org, id }, { $set: { stage: 'review', teams, sentAt: now, updatedAt: now } });
  return readCycle(org, id);
}

/** Heads HR asked Suwi to nudge: recorded, so the page can say so. Nothing is sent. */
export async function remindHeads(org: string, id: string, teamNames: string[], byUserId?: string) {
  const c = await cycleDoc(org, id);
  const waiting = c.teams.filter((t) => teamNames.includes(t.team) && (t.status === 'waiting' || t.status === 'sent_back'));
  if (!waiting.length) fail(400, 'Nobody to remind');
  const at = new Date();
  await remindersCol().insertMany(waiting.map((t) => ({ org, cycle: id, team: t.team, headUserId: t.headUserId, at, byUserId })));
  return readCycle(org, id);
}

/** HR fills in for a head who hasn't answered: the method's increments, 0% where it gives none. */
export async function fillForHead(org: string, id: string, team: string) {
  const c = await cycleDoc(org, id);
  needStage(c, 'review', 'Only while recommendations are open');
  const t = teamOf(c, team);
  if (t.status !== 'waiting' && t.status !== 'sent_back') fail(409, 'This team’s recommendation is already in');
  const view = await readCycle(org, id);
  const v = view.teams.find((x) => x.team === team)!;
  const recs = t.method.method === 'manual' ? manualFill(v.people, t.budgetPaise) : suggestion(t.method, v.people, t.budgetPaise);
  for (const p of v.people) if (recs[p.userId] == null) recs[p.userId] = 0;
  const i = c.teams.indexOf(t);
  await cyclesCol().updateOne({ org, id }, { $set: { [`teams.${i}.recs`]: recs, [`teams.${i}.recsBy`]: 'hr', [`teams.${i}.status`]: 'submitted', [`teams.${i}.final`]: {}, [`teams.${i}.submittedAt`]: new Date(), updatedAt: new Date() } });
  return readCycle(org, id);
}

/** HR's final % for one person; a change from the head's needs a reason. Back to the head's own % clears it. */
export async function setFinal(org: string, id: string, team: string, body: Record<string, unknown>) {
  const c = await cycleDoc(org, id);
  needStage(c, 'review', 'Increments are changed during HR review');
  const t = teamOf(c, team);
  if (t.status !== 'submitted') fail(409, t.status === 'approved' ? 'This team is approved' : 'This team’s recommendation isn’t in yet');
  const userId = String(body.userId ?? '');
  if (t.recs[userId] == null) fail(404, 'This person isn’t in the team');
  const pct = pctOf(body.pct);
  const reason = String(body.reason ?? '').trim().slice(0, 300);
  const i = c.teams.indexOf(t);
  if (pct === t.recs[userId]) {
    await cyclesCol().updateOne({ org, id }, { $unset: { [`teams.${i}.final.${userId}`]: '' }, $set: { updatedAt: new Date() } });
  } else {
    if (!reason) fail(400, 'Say why you changed it');
    await cyclesCol().updateOne({ org, id }, { $set: { [`teams.${i}.final.${userId}`]: { pct, reason, at: new Date() }, updatedAt: new Date() } });
  }
  return readCycle(org, id);
}

export async function approveTeam(org: string, id: string, team: string) {
  const c = await cycleDoc(org, id);
  needStage(c, 'review', 'Teams are approved during HR review');
  const t = teamOf(c, team);
  if (t.status !== 'submitted') fail(409, 'Only a recommendation that is in can be approved');
  const i = c.teams.indexOf(t);
  await cyclesCol().updateOne({ org, id }, { $set: { [`teams.${i}.status`]: 'approved', [`teams.${i}.approvedAt`]: new Date(), updatedAt: new Date() } });
  return readCycle(org, id);
}

/** Back to the head with a note: their recommendation stays as it was for them to change. */
export async function sendBack(org: string, id: string, team: string, note: string) {
  const c = await cycleDoc(org, id);
  needStage(c, 'review', 'Only during HR review');
  const t = teamOf(c, team);
  if (t.status !== 'submitted' && t.status !== 'approved') fail(409, 'There is nothing to send back yet');
  const text = note.trim().slice(0, 500);
  if (!text) fail(400, 'Say what the head should change');
  const i = c.teams.indexOf(t);
  await cyclesCol().updateOne({ org, id }, { $set: { [`teams.${i}.status`]: 'sent_back', [`teams.${i}.sentBackNote`]: text, updatedAt: new Date() } });
  return readCycle(org, id);
}

export async function moveToRelease(org: string, id: string) {
  const c = await cycleDoc(org, id);
  needStage(c, 'review', 'Only after HR review');
  if (c.teams.some((t) => t.status !== 'approved')) fail(409, 'Approve every team first');
  await cyclesCol().updateOne({ org, id }, { $set: { stage: 'release', updatedAt: new Date() } });
  return readCycle(org, id);
}

export async function saveRelease(org: string, id: string, body: Record<string, unknown>) {
  const c = await cycleDoc(org, id);
  needStage(c, 'release', 'The release is set once every team is approved');
  const seeAt = body.seeAt != null ? String(body.seeAt) : c.release.seeAt;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(seeAt)) fail(400, 'Pick when people see it');
  if (seeAt.slice(0, 10) >= cycleDates(id).effectiveFrom) fail(400, 'People need to see it before the new salaries start');
  const release = { ...c.release, seeAt, letter: body.letter != null ? String(body.letter).slice(0, 80) : c.release.letter, headsSee: body.headsSee != null ? body.headsSee === true : c.release.headsSee };
  await cyclesCol().updateOne({ org, id }, { $set: { release, updatedAt: new Date() } });
  return readCycle(org, id);
}

export async function scheduleRelease(org: string, id: string, schedule: boolean) {
  const c = await cycleDoc(org, id);
  if (schedule) needStage(c, 'release', 'Approve every team first');
  else needStage(c, 'scheduled', 'The release isn’t scheduled');
  const release = { ...c.release, scheduledAt: schedule ? new Date() : undefined };
  await cyclesCol().updateOne({ org, id }, { $set: { stage: schedule ? 'scheduled' : 'release', release, updatedAt: new Date() } });
  return readCycle(org, id);
}

// ---------- the seed's door (scripts/appraisals-demo-seed.cjs builds the same shape)

export function newTeam(team: string, headUserId: string, method: AppraisalMethod, budgetPaise: number): CycleTeam {
  return { team, headUserId, budgetPaise, method: defaultMethod(method), status: 'draft', recs: {}, final: {} };
}

