/**
 * Sowaka Test (org `sowaka`): sample openings and candidates to show Hiring with (features.hiring).
 *
 *   node --env-file=.env --import tsx src/scripts/hiring-demo-seed.ts            dry run: what it would write
 *   node --env-file=.env --import tsx src/scripts/hiring-demo-seed.ts --apply    switch on, openings, candidates
 *   node --env-file=.env --import tsx src/scripts/hiring-demo-seed.ts --undo     removes every sample row, the settings and the switch
 *
 * Every row it writes carries `sample: true`, so --undo removes only those (plus the settings row
 * and the switch). Candidates are made-up people with example.test emails and 90000… numbers.
 * Interviewers and hiring managers are the org's own people, so the panels show real names.
 */
import { closeDb, companies, connectDb, getDb, users } from '../config/db';
import { addCandidates, forgetHiringCompanies, hiringCompany, saveOpening, settingsOf } from '../services/hiring.service';
import { istDay } from '../shared/hiring';
import type { Stage } from '../shared/hiring';

const ORG = 'sowaka';
const mode = process.argv.includes('--apply') ? 'apply' : process.argv.includes('--undo') ? 'undo' : 'dry';
const d = (n: number) => istDay(n);

const FIRST = ['Aarav', 'Ishita', 'Kabir', 'Meher', 'Rohan', 'Sana', 'Vikram', 'Tara', 'Arjun', 'Nisha', 'Dev', 'Kavya', 'Yash', 'Riya', 'Aditya', 'Pooja', 'Karan', 'Ananya', 'Siddharth', 'Zoya', 'Manav', 'Diya', 'Neel', 'Aisha', 'Varun', 'Simran', 'Harsh', 'Leela', 'Omkar', 'Ritu'];
const LAST = ['Mehta', 'Rao', 'Kapoor', 'Iyer', 'Sharma', 'Khan', 'Nair', 'Das', 'Joshi', 'Verma', 'Bose', 'Gill', 'Pillai', 'Sen', 'Malhotra'];
const CITIES = ['Gurugram', 'Delhi', 'Noida', 'Bengaluru', 'Pune', 'Mumbai', 'Hyderabad'];
const NOTICE = ['Immediate', '15 days', '30 days', '60 days', '90 days'];
const SOURCES = ['naukri', 'linkedin', 'indeed', 'website', 'whatsapp', 'referral', 'walkin', 'upload'];
const WHY = ['Skills do not match', 'Experience is too low', 'Salary expectation', 'Notice period too long', 'Could not be reached'];

type Plan = {
  title: string; dept: string; loc: string; type: string; seats: number; min: number; max: number; minx: number; status: 'open' | 'hold' | 'closed';
  need: string[]; skills: string[]; qs: { q: string; a: 'Yes' | 'No' }[]; test: { n: string; b: string; days: number } | null; rounds: string[];
  sum: string; ask: string[];
  /** How many candidates at each stage. */
  crowd: Partial<Record<Stage, number>>;
};
const OPENINGS: Plan[] = [
  {
    title: 'Lighting Artist', dept: 'Production', loc: 'Gurugram', type: 'Full time', seats: 2, min: 6, max: 10, minx: 2, status: 'open',
    need: ['Lighting', 'Maya', 'Arnold', 'Compositing', 'Nuke'], skills: ['Lighting', 'Look development', 'Communication'],
    qs: [{ q: 'Can you work from our Gurugram office?', a: 'Yes' }], test: { n: 'Lighting test', b: 'Light the scene in the attached file for a warm evening look and send a render.', days: 3 },
    rounds: ['Screening call', 'Skill round', 'Final round'], sum: 'Light shots for architectural films, from first pass to final render.', ask: ['resume', 'exp', 'cur', 'want', 'notice', 'city'],
    crowd: { new: 14, short: 5, test: 4, iv: 5, offer: 2, hired: 1, no: 9 },
  },
  {
    title: 'Frontend Developer', dept: 'Tech', loc: 'Remote', type: 'Full time', seats: 1, min: 10, max: 18, minx: 3, status: 'open',
    need: ['React', 'TypeScript', 'CSS', 'Testing', 'REST APIs'], skills: ['React', 'Problem solving', 'Code quality'],
    qs: [{ q: 'Have you shipped a React app to production?', a: 'Yes' }], test: { n: 'Take-home task', b: 'Build a small searchable list in React and share a link to the code.', days: 4 },
    rounds: ['Screening call', 'Technical round', 'Final round'], sum: 'Build the screens HR teams use every day, in React and TypeScript.', ask: ['resume', 'exp', 'want', 'notice', 'city'],
    crowd: { new: 9, short: 3, test: 3, iv: 3, offer: 1, no: 6 },
  },
  {
    title: 'HR Executive', dept: 'HR', loc: 'Gurugram', type: 'Full time', seats: 1, min: 4, max: 6, minx: 1, status: 'open',
    need: ['Recruitment', 'Onboarding', 'Payroll', 'Excel'], skills: ['People skills', 'Process', 'Communication'],
    qs: [], test: null, rounds: ['Screening call', 'Final round'], sum: 'Run hiring and onboarding for a growing team.', ask: ['resume', 'exp', 'want', 'notice'],
    crowd: { new: 6, short: 2, iv: 2, hired: 1, no: 3 },
  },
  {
    title: 'Sales Manager', dept: 'Sales', loc: 'Mumbai', type: 'Full time', seats: 1, min: 12, max: 20, minx: 5, status: 'hold',
    need: ['B2B sales', 'Negotiation', 'CRM', 'Client handling'], skills: ['Selling', 'Negotiation', 'Communication'],
    qs: [{ q: 'Are you open to travel within India?', a: 'Yes' }], test: null, rounds: ['Screening call', 'Final round'], sum: 'Grow our client base across western India.', ask: ['resume', 'exp', 'cur', 'want', 'notice', 'city'],
    crowd: { new: 4, short: 1, no: 2 },
  },
];

async function main() {
  await connectDb();
  const db = getDb();
  const ops = db.collection('hiring_openings'), cands = db.collection('hiring_candidates');
  if (mode === 'undo') {
    const a = await cands.deleteMany({ org: ORG, sample: true });
    const b = await ops.deleteMany({ org: ORG, sample: true });
    const s = await db.collection('hiring_settings').deleteMany({ org: ORG });
    await companies().updateOne({ id: ORG }, { $unset: { 'features.hiring': '' } });
    console.log(`undo: candidates ${a.deletedCount}, openings ${b.deletedCount}, settings ${s.deletedCount}, switch off`);
    return;
  }
  const people = (await users().find({ org: ORG, hiddenFromDirectory: { $ne: true }, lifecycleStatus: { $nin: ['offboarded', 'terminated'] } }, { projection: { _id: 0, name: 1 } }).limit(40).toArray())
    .map((u) => String(u.name ?? '')).filter(Boolean);
  if (!people.length) throw new Error(`No people in ${ORG}`);
  const who = (n: number) => people[n % people.length];
  const already = await ops.countDocuments({ org: ORG, sample: true });
  const total = OPENINGS.reduce((s, o) => s + Object.values(o.crowd).reduce((a, b) => a + (b ?? 0), 0), 0);
  console.log(`${mode}: ${OPENINGS.length} openings, ${total} candidates, interviewers from ${people.length} people (${people.slice(0, 3).join(', ')}…); sample openings already there: ${already}`);
  if (mode === 'dry') return;
  if (already) { console.log('Sample data is already there. Run --undo first to seed again.'); return; }

  await companies().updateOne({ id: ORG }, { $set: { 'features.hiring': true } });
  forgetHiringCompanies();
  const c = await hiringCompany(ORG);
  if (!c) throw new Error('Hiring did not switch on');
  await settingsOf(c);

  let k = 0;
  for (const [n, p] of OPENINGS.entries()) {
    const mgr = who(n);
    const o = await saveOpening(c, null, {
      ...p, mgr, by: d(40 + n * 10), rounds: p.rounds.map((r, i) => ({ n: r, who: who(n + i) })),
      jd: `${p.sum}\n\nWhat you will do\n• Own your work from brief to delivery\n• Work closely with the team\n\nSkills\n${p.need.map((s) => `• ${s}`).join('\n')}`,
    });
    await ops.updateOne({ org: ORG, id: o.id }, { $set: { sample: true, opened: d(-30 - n * 7) } });
    const rows: Record<string, unknown>[] = [];
    for (const [stage, count] of Object.entries(p.crowd) as [Stage, number][]) {
      for (let i = 0; i < count; i++, k++) {
        const name = `${FIRST[k % FIRST.length]} ${LAST[(k * 7) % LAST.length]}`;
        const exp = Math.max(0, p.minx - 1 + ((k * 3) % 7) * 0.5);
        const want = Math.round((p.min + ((k * 5) % 9)) * 10) / 10;
        const at = d(-((k * 3) % 28) - (stage === 'new' ? 0 : 6));
        const sk = p.need.filter((_, j) => (k + j) % 3 !== 0);
        const row: Record<string, unknown> = {
          op: o.id, name, phone: `90000${String(10000 + k).slice(-5)}`, email: `${name.toLowerCase().replace(/\s+/g, '.')}${k}@example.test`,
          source: SOURCES[k % SOURCES.length], at, stage, exp, cur: p.ask.includes('cur') ? Math.round(want * 0.8 * 10) / 10 : null, want,
          notice: NOTICE[k % NOTICE.length], city: CITIES[k % CITIES.length], sk,
          ans: Object.fromEntries(p.qs.map((q) => [q.q, k % 5 === 0 ? (q.a === 'Yes' ? 'No' : 'Yes') : q.a])),
          log: [{ t: 'Applied', d: at }], notes: [], msgs: [], talks: [], iv: [],
        };
        if (row.source === 'referral') row.ref = who(k);
        const R = p.rounds;
        const ivAt = (r: number, day: number, extra: Record<string, unknown> = {}) => ({ r: R[r], who: who(n + r), d: d(day), t: ['10:30', '12:00', '15:00', '16:30'][k % 4], mode: k % 2 ? 'Google Meet' : 'In office', ...extra });
        const fb = (v: string) => ({ v, note: v.includes('no') ? 'Not ready for this level yet.' : 'Clear thinking and good examples from past work.', s: Object.fromEntries(p.skills.map((s, j) => [s, String(3 + ((k + j) % 3))])) });
        if (p.test && ['test', 'iv', 'offer', 'hired'].includes(stage)) {
          const sent = d(stage === 'test' ? -(k % 5) : -12);
          row.test = { n: p.test.n, b: p.test.b, d: sent, by: d(stage === 'test' ? 3 - (k % 5) : -9), ...(stage === 'test' && k % 2 === 0 ? {} : { mark: 60 + ((k * 7) % 35) }) };
        }
        if (stage === 'iv') {
          const v = k % 4;
          row.iv = v === 0 ? [ivAt(0, -1)] // feedback due
            : v === 1 ? [ivAt(0, -6, { fb: fb('Yes') }), ivAt(1, 0)] // today
              : v === 2 ? [ivAt(0, -5, { fb: fb('Strong yes') }), ivAt(1, 2 + (k % 3))] // coming up
                : [ivAt(0, 3, { t: '', wait: true, slots: ['10:00', '11:30', '14:00', '16:00'] })]; // picking a time
        }
        if (stage === 'offer' || stage === 'hired') {
          row.iv = R.map((_, r) => ivAt(r, -20 + r * 4, { fb: fb(r === R.length - 1 ? 'Strong yes' : 'Yes') }));
          row.offer = { ctc: want, doj: d(stage === 'hired' ? -3 : 21), mgr, prob: '6 months', d: d(-6), sent: true, ...(stage === 'hired' || k % 2 ? { ok: d(-4) } : {}) };
        }
        if (stage === 'no') {
          const was: Stage = (['new', 'short', 'iv'] as Stage[])[k % 3];
          Object.assign(row, { was, why: WHY[k % WHY.length], noAt: d(-((k * 2) % 20)) });
          if (was === 'iv') row.iv = [ivAt(0, -10, { fb: fb('No') })];
        }
        rows.push(row);
      }
    }
    const { added } = await addCandidates(c, rows);
    await cands.updateMany({ org: ORG, id: { $in: added.map((a) => a.id) } }, { $set: { sample: true } });
    // addCandidates keeps no `at`: set each candidate's applied day as the seed planned it.
    await cands.bulkWrite(added.map((a, i) => ({ updateOne: { filter: { org: ORG, id: a.id }, update: { $set: { at: rows[i].at as string } } } })));
    console.log(`  ${o.title}: ${added.length} candidates`);
  }
  console.log('done');
}

main().then(() => closeDb()).catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
