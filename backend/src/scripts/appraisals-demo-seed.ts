/**
 * Sowaka Demo (org `halcyon`): an appraisal cycle to show Appraisals with (features.appraisals).
 *
 *   node --env-file=.env --import tsx src/scripts/appraisals-demo-seed.ts            dry run: what it would write
 *   node --env-file=.env --import tsx src/scripts/appraisals-demo-seed.ts --apply    appraisal months, the April 2027 cycle, switch on
 *   node --env-file=.env --import tsx src/scripts/appraisals-demo-seed.ts --reset    the cycle back to its start (budget, nothing sent)
 *   node --env-file=.env --import tsx src/scripts/appraisals-demo-seed.ts --undo     removes all of it and the switch
 *
 * Built from the org's own people, departments, salary structures and formal reviews (the cycle reads
 * them live). What the seed decides: who heads each team, each team's budget and method, and which
 * heads answer as soon as the budget is sent (so HR has recommendations to review): every team but
 * Marketing and Sales, with Product's head typing a little over its budget.
 */
import { closeDb, companies, connectDb, getDb } from '../config/db';
import { AppraisalMethod, costOf, cycleDates } from '../shared/appraisals';
import { CycleTeam, newTeam, peopleOf } from '../services/appraisals.service';

const ORG = 'halcyon', CYCLE = '2027-04';
const mode = process.argv.includes('--apply') ? 'apply' : process.argv.includes('--undo') ? 'undo' : process.argv.includes('--reset') ? 'reset' : 'dry';

/** Who recommends for each team, and how the team's increments are decided. */
const TEAMS: Record<string, { head: string; method: AppraisalMethod; pct: number }> = {
  Design: { head: 'Siddharth Rao', method: 'bell', pct: 9.0 },
  Tech: { head: 'Karthik Iyer', method: 'rate', pct: 11.0 },
  Sales: { head: 'Ritika Sehgal', method: 'rate', pct: 10.0 },
  Marketing: { head: 'Dev Bhalla', method: 'manual', pct: 10.0 },
  Product: { head: 'Hemant Kohli', method: 'manual', pct: 10.0 },
  HR: { head: 'Meera Krishnan', method: 'manual', pct: 9.0 },
  Finance: { head: 'Vinay Hegde', method: 'manual', pct: 9.5 },
  'Social Media': { head: 'Dev Bhalla', method: 'manual', pct: 10.0 },
};
/** Heads who don't answer, so HR has someone to nudge. */
const SILENT = ['Marketing', 'Sales'];
/** A manual head who types a little over budget, so HR has a call to make. */
const OVER = 'Product';

const STEP = 10_000_00;
const roundStep = (p: number) => Math.round(p / STEP) * STEP;
/** What a manual head types: more for a higher score. */
const typed = (score: number) => (score >= 4.0 ? 12 : score >= 3.5 ? 9 : 6);

async function main() {
  await connectDb();
  const db = getDb();
  if (mode === 'undo') {
    const a = await db.collection('appraisal_settings').deleteMany({ org: ORG });
    const b = await db.collection('appraisal_cycles').deleteMany({ org: ORG });
    const r = await db.collection('appraisal_reminders').deleteMany({ org: ORG });
    await companies().updateOne({ id: ORG }, { $unset: { 'features.appraisals': '' } });
    console.log(`undo: settings ${a.deletedCount}, cycles ${b.deletedCount}, reminders ${r.deletedCount}, switch off`);
    return;
  }

  const users = await db.collection('users').find({ org: ORG }).project({ _id: 0, userId: 1, name: 1 }).toArray();
  const idOf = (name: string) => users.find((u) => u.name === name)?.userId as string | undefined;
  const roster = await peopleOf(ORG, cycleDates(CYCLE).joinedBefore, '2026-04');
  const teams: CycleTeam[] = [];
  const replies: { team: string; adjust?: Record<string, number>; overPaise?: number }[] = [];
  for (const t of roster.teams) {
    const plan = TEAMS[t.team];
    if (!plan) { console.log(`skip team ${t.team} (no head planned)`); continue; }
    const headUserId = idOf(plan.head);
    if (!headUserId) throw new Error(`No user named ${plan.head}`);
    const ctc = t.people.reduce((s, p) => s + p.ctcPaise, 0);
    let budget = roundStep(ctc * plan.pct / 100);
    if (plan.method === 'manual') {
      const adjust: Record<string, number> = {};
      for (const p of t.people) adjust[p.name] = typed(p.score);
      let cost = t.people.reduce((s, p) => s + costOf(p.ctcPaise, adjust[p.name]), 0);
      if (t.team === OVER) budget = Math.max(STEP, Math.ceil(cost / STEP) * STEP - STEP);
      else {
        // Within budget: bring the typed increments down a point at a time until they fit.
        while (cost > budget) { for (const p of t.people) adjust[p.name] = Math.max(0, adjust[p.name] - 1); cost = t.people.reduce((s, p) => s + costOf(p.ctcPaise, adjust[p.name]), 0); }
      }
      if (!SILENT.includes(t.team)) replies.push({ team: t.team, adjust, ...(t.team === OVER ? { overPaise: 10_000_00 } : {}) });
    } else if (!SILENT.includes(t.team)) replies.push({ team: t.team });
    teams.push(newTeam(t.team, headUserId, plan.method, budget));
    console.log(`${t.team.padEnd(13)} ${String(t.people.length).padStart(2)} ${t.people.length === 1 ? 'person' : 'people'} · ${plan.method.padEnd(6)} · head ${plan.head} · budget ${(budget / 100).toLocaleString('en-IN')} (${(budget / ctc * 100).toFixed(1)}% of CTC)${SILENT.includes(t.team) ? ' · will wait' : ''}`);
  }
  const given = teams.reduce((s, t) => s + t.budgetPaise, 0);
  const companyBudgetPaise = Math.ceil((given + 1_50_000_00) / (50_000_00)) * 50_000_00;
  console.log(`company budget ${(companyBudgetPaise / 100).toLocaleString('en-IN')}, given ${(given / 100).toLocaleString('en-IN')}, ${roster.teams.reduce((s, t) => s + t.people.length, 0)} people`);

  const cycle = {
    org: ORG, id: CYCLE, stage: 'budget', companyBudgetPaise, teams, demoReplies: replies,
    release: { letter: 'Salary revision letter', seeAt: cycleDates(CYCLE).seeAt, headsSee: true },
    createdAt: new Date(), updatedAt: new Date(), demoSeed: 'appraisals-demo',
  };
  const settings = { org: ORG, sameEveryYear: true, months: ['Apr'], byFy: {}, teams: [{ team: 'Sales', months: ['Apr', 'Oct'] }], updatedAt: new Date(), demoSeed: 'appraisals-demo' };
  if (mode === 'dry') { console.log('dry run: nothing written (--apply to write, --reset to restart the cycle)'); return; }

  await db.collection('appraisal_cycles').deleteMany({ org: ORG, id: CYCLE });
  await db.collection('appraisal_reminders').deleteMany({ org: ORG, cycle: CYCLE });
  await db.collection('appraisal_cycles').insertOne(cycle);
  if (mode === 'apply') {
    await db.collection('appraisal_settings').updateOne({ org: ORG }, { $set: settings }, { upsert: true });
    await companies().updateOne({ id: ORG }, { $set: { 'features.appraisals': true } });
    console.log('applied: appraisal months, the April 2027 cycle, features.appraisals on for halcyon');
  } else console.log('reset: the April 2027 cycle is back at its budget step');
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => closeDb());
