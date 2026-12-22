/**
 * Suwi's feedback summaries (Grow › Received) for one company, on demand. The nightly job does the same
 * at 03:00 IST (services/feedback360/summaries.service.ts).
 *
 *   node --env-file=.env --import tsx src/scripts/feedback360-summaries.ts --org sowaka                    (dry run: count and cost)
 *   node --env-file=.env --import tsx src/scripts/feedback360-summaries.ts --org sowaka --period 2026-11 --apply
 *
 * --period (repeatable) picks the months; without it, months whose window closed in the last five weeks.
 * --force rewrites summaries even when the replies have not changed. Writing calls the model and spends
 * from the company's Suwi budget.
 */
import { closeDb, connectDb } from '../config/db';
import { SUWI_SMALL_MODEL } from '../suwi/digest';
import { summariseCompany } from '../services/feedback360/summaries.service';

const args = process.argv.slice(2);
const value = (name: string) => args.flatMap((a, i) => (a === name && args[i + 1] ? [args[i + 1]] : []));
const org = value('--org')[0];
const periods = value('--period');

(async () => {
  if (!org) throw new Error('name the company with --org <id>');
  await connectDb();
  const apply = args.includes('--apply');
  const run = await summariseCompany(org, { dryRun: !apply, force: args.includes('--force'), ...(periods.length ? { periods } : {}) });
  console.log(`${org}, model ${SUWI_SMALL_MODEL}, months ${run.periods.join(', ') || 'none'}`);
  console.log(`summaries possible ${run.sources}, already up to date ${run.same}`);
  if (run.estimate) {
    console.log(`would write ${run.left}: about ${run.estimate.inputTokens.toLocaleString()} tokens in, ${run.estimate.outputTokens.toLocaleString()} out, about $${run.estimate.costUsd.toFixed(4)}`);
    console.log('\ndry run: nothing written (add --apply)');
  } else {
    console.log(`written ${run.written}, failed ${run.failed}, left for later ${run.left}, cost $${run.costUsd.toFixed(4)}`);
  }
  await closeDb();
})().catch(async (error) => {
  console.error(error);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
