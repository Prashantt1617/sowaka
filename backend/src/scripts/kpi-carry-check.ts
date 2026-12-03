/**
 * Scratch-database check of KPI carry-forward (kpi.service.ts carryKpisForward): last month's set
 * is copied to everyone without one, hand-made sets for the month stand, people who left get
 * nothing, it runs once per company and month (a set removed afterwards stays removed), and
 * `from: 'latest'` reaches back past a month with nothing. Drops and recreates its own database.
 * MONGODB_DB=kpi_carry_scratch NOTIFY_ORGS=nobody-scratch EMAIL_ORGS=nobody-scratch npm run kpi-carry:check
 */
import { companies, connectDb, getDb, kpiAssignments, users } from '../config/db';
import { carryKpisForward, carryKpisForwardForAll } from '../services/kpi.service';

let failed = 0;
function check(name: string, ok: boolean, got?: unknown) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `  → ${JSON.stringify(got)}`}`);
  if (!ok) failed += 1;
}
const ORG = 'acme';
const at = new Date();
const set = (userId: string, period: string, parameterIds: string[], extra: Record<string, unknown> = {}) => ({
  org: ORG, userId, period, parameterIds, weights: Object.fromEntries(parameterIds.map((id) => [id, Math.round(100 / parameterIds.length)])),
  templateId: 'tpl-1', assignedByUserId: 'hr', createdAt: at, updatedAt: at, ...extra,
});
const of = (userId: string, period: string) => kpiAssignments().findOne({ org: ORG, userId, period });

(async () => {
  await connectDb();
  const db = getDb();
  if (db.databaseName !== 'kpi_carry_scratch') throw new Error(`refusing to run against ${db.databaseName}`);
  await db.dropDatabase();
  await connectDb();
  await companies().insertOne({ id: ORG, name: 'Acme' } as never);
  await users().insertMany(['asha', 'bala', 'chetan', 'dev', 'esha', 'gone'].map((userId) => ({
    userId, name: userId, email: `${userId}@acme.test`, org: ORG, lifecycleStatus: userId === 'gone' ? 'offboarded' : 'active',
  })) as never[]);
  await kpiAssignments().insertMany([
    set('asha', '2026-11', ['p1', 'p2']),
    set('bala', '2026-11', ['p1']),
    set('bala', '2026-12', ['p3'], { assignedByUserId: 'mgr' }), // made by hand for December
    set('chetan', '2026-10', ['p4']), // only October: November showed this
    set('gone', '2026-11', ['p1']),
  ] as never[]);

  const dry = await carryKpisForward(ORG, '2026-12', { dryRun: true });
  check('a dry run writes nothing', dry.carried === 1 && !(await of('asha', '2026-12')), dry);
  const first = await carryKpisForward(ORG, '2026-12');
  check('last month is carried to those without one', first.carried === 1 && first.kept === 1, first);
  const asha = await of('asha', '2026-12');
  check('the same parameters, weights and template, marked as carried', JSON.stringify(asha?.parameterIds) === '["p1","p2"]' && asha?.weights?.p1 === 50 && asha?.templateId === 'tpl-1' && asha?.carriedFrom === '2026-11', asha);
  check('a set made by hand for the month stands', JSON.stringify((await of('bala', '2026-12'))?.parameterIds) === '["p3"]');
  check('someone who left gets nothing', !(await of('gone', '2026-12')));
  check('only last month, by default', !(await of('chetan', '2026-12')));
  await kpiAssignments().deleteOne({ org: ORG, userId: 'asha', period: '2026-12' });
  check('once per company and month: a removed set stays removed', (await carryKpisForward(ORG, '2026-12')).skipped === 'done_already' && !(await of('asha', '2026-12')));
  const latest = await carryKpisForward(ORG, '2026-12', { from: 'latest', force: true });
  check("'latest' reaches back to October", latest.carried === 2 && (await of('chetan', '2026-12'))?.carriedFrom === '2026-10', latest);
  check('nobody has nothing to carry but dev and esha', latest.nothingToCarry === 2, latest);
  const editedJan = await carryKpisForward(ORG, '2027-01');
  check('the next month carries December, hand-made sets included', editedJan.carried === 3 && JSON.stringify((await of('bala', '2027-01'))?.parameterIds) === '["p3"]', editedJan);
  await kpiAssignments().updateOne({ org: ORG, userId: 'asha', period: '2027-01' }, { $set: { parameterIds: ['p9'] } });
  check('editing January leaves December alone', JSON.stringify((await of('asha', '2026-12'))?.parameterIds) === '["p1","p2"]');
  const all = await carryKpisForwardForAll(new Date('2027-02-03T06:00:00Z'));
  check('the hourly job carries into the month each company is in', all === 3 && JSON.stringify((await of('asha', '2027-02'))?.parameterIds) === '["p9"]', all);
  check('and only once', (await carryKpisForwardForAll(new Date('2027-02-03T07:00:00Z'))) === 0);

  await db.dropDatabase();
  console.log(failed ? `\n${failed} FAILED` : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
