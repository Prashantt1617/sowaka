/**
 * Setup tracker: adds the questions Sowaka raised for one company (the ones
 * only a comparison with the company's own files shows; the tracker works out
 * the rest from the data itself). A question already answered is left alone;
 * an unanswered one with the same key is rewritten.
 *
 * Dry run by default: says what it would add. Only `--apply` writes, and the
 * database may be the shared production one.
 *
 *   npx tsx src/scripts/setup-tracker-items.ts --org maxima --file questions.json            # dry run
 *   npx tsx src/scripts/setup-tracker-items.ts --org maxima --file questions.json --apply
 *   npx tsx src/scripts/setup-tracker-items.ts --org maxima --call shifts,leave,payroll --apply   # mark areas "On the setup call"
 *   npx tsx src/scripts/setup-tracker-items.ts --org maxima --switch on --apply                    # show the tracker to this company (off: hide it)
 *
 * The file is a JSON list of questions (SetupItemDef in models/setupTracker.model.ts). A person is
 * named by `employeeId` (or `userId`): { "key": "dob.P100061", "group": "details", "employeeId": "P100061",
 * "who": "Kumar Avinash", "ask": "Date of birth 23 Aug 1993?", "mode": "confirm", "field": "birthday", "valueType": "date" }
 */
import { readFileSync } from 'fs';
import { closeDb, companies, connectDb, users } from '../config/db';
import type { SetupItemDef } from '../models/setupTracker.model';
import { saveSetupQuestions } from '../services/setupTracker.service';

const args = process.argv.slice(2);
const valueOf = (name: string) => { const at = args.indexOf(`--${name}`); return at >= 0 ? args[at + 1] : undefined; };
const AREAS = ['people', 'managers', 'documents', 'shifts', 'leave', 'holidays', 'bank', 'payroll', 'performance', 'onboarding', 'exit'];

async function main() {
  const org = valueOf('org'), file = valueOf('file'), call = valueOf('call'), turn = valueOf('switch'), apply = args.includes('--apply');
  if (!org || (!file && call === undefined && turn === undefined) || (turn !== undefined && turn !== 'on' && turn !== 'off')) { console.error('Usage: setup-tracker-items --org <company id> [--file <questions.json>] [--call <area,area>] [--switch on|off] [--apply]'); process.exit(1); }
  await connectDb();
  if (!(await companies().findOne({ id: org }, { projection: { _id: 1 } }))) throw new Error(`No company "${org}"`);
  if (file) {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Array<SetupItemDef & { employeeId?: string }>;
    if (!Array.isArray(raw)) throw new Error('The file must be a JSON list');
    const byEmployeeId = new Map((await users().find({ org }, { projection: { _id: 0, userId: 1, employeeId: 1 } }).toArray()).filter((u) => u.employeeId).map((u) => [String(u.employeeId).toLowerCase(), u.userId]));
    const unknown: string[] = [];
    const defs = raw.map(({ employeeId, ...d }) => {
      if (!employeeId || d.userId) return d;
      const userId = byEmployeeId.get(String(employeeId).toLowerCase());
      if (!userId) unknown.push(`${d.key}: no employee ${employeeId}`);
      return { ...d, userId: userId ?? `missing:${employeeId}` };
    });
    const result = await saveSetupQuestions(org, defs, { apply });
    console.log(`${apply ? 'Saved' : 'Dry run'} for ${org}: ${result.added} new, ${result.updated} rewritten, ${result.answeredKept} already answered (left alone), ${result.problems.length} refused.`);
    for (const p of [...unknown, ...result.problems]) console.log(`  refused  ${p}`);
  }
  if (call !== undefined) {
    const keys = call.split(',').map((s) => s.trim()).filter(Boolean);
    const bad = keys.filter((k) => !AREAS.includes(k));
    if (bad.length) throw new Error(`Unknown area: ${bad.join(', ')} (one of ${AREAS.join(', ')})`);
    console.log(`${apply ? 'Marked' : 'Would mark'} as on the setup call: ${keys.join(', ') || '(none: clears the marks)'}`);
    if (apply) await companies().updateOne({ id: org }, { $set: { setupStatus: Object.fromEntries(keys.map((k) => [k, 'call'])), updatedAt: new Date() } });
  }
  if (turn !== undefined) {
    // The company feature (companies.features.setupTracker): off, nobody at the company sees the tracker and the server refuses it.
    const now = (await companies().findOne({ id: org }, { projection: { _id: 0, features: 1 } }))?.features?.setupTracker === true;
    console.log(`Setup tracker for ${org}: now ${now ? 'on' : 'off'}, ${apply ? 'set' : 'would be set'} ${turn}.`);
    if (apply) await companies().updateOne({ id: org }, { $set: { 'features.setupTracker': turn === 'on', updatedAt: new Date() } });
  }
  if (!apply) console.log('Nothing written. Add --apply to save.');
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => closeDb());
