/**
 * Employee IDs for someone new, on a scratch database: the ID Add employee opens with (one after the
 * company's highest), and that no ID is given twice — in create, edit, and for joiners.
 *
 *   MONGODB_DB=employee_id_scratch NOTIFY_ORGS=nobody-scratch EMAIL_ORGS=nobody-scratch npm run employee-id:check
 */
import { closeDb, companies, connectDb, ensureIndexes, getDb, journeys, users } from '../config/db';
import type { User } from '../models/user.model';
import {
  AdminError, checkEmployeeIdForAdmin, createEmployeeForAdmin, nextEmployeeIdForAdmin, updateEmployeeDetailsForAdmin,
} from '../services/admin.service';
import { highestInSeries } from '../services/employeeId.service';

let passed = 0, failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`); }
}
async function refused(run: () => Promise<unknown>): Promise<string> {
  try { await run(); return ''; } catch (e) { return e instanceof AdminError ? `${e.statusCode} ${e.message}` : `?? ${(e as Error).message}`; }
}
const person = (org: string, userId: string, employeeId?: string, extra: Partial<User> = {}): User => ({
  userId, name: userId, email: `${userId}@x.test`, org, lifecycleStatus: 'active', role: 'employee',
  ...(employeeId ? { employeeId } : {}), joiningDate: new Date('2024-01-01T00:00:00Z'), ...extra,
} as User);
const next = async (admin: string) => (await nextEmployeeIdForAdmin(admin)).employeeId;

(async () => {
  await connectDb();
  const db = getDb();
  if (!/scratch/.test(db.databaseName)) throw new Error(`refusing to run against ${db.databaseName}`);
  await db.dropDatabase();
  // The unique index on the employee ID went with the database: the same-moment check needs it back.
  await ensureIndexes(db);

  console.log('The series and its highest ID');
  const top = (ids: string[]) => { const t = highestInSeries(ids); return t ? `${t.prefix}|${t.n}|${t.width}` : null; };
  ok('CS100 is the highest of CS1…CS100', top(['CS1', 'CS99', 'CS100', 'CS25']) === 'CS|100|3');
  ok('plain numbers keep their zeros', top(['0041', '0042', '0007']) === '|42|4');
  ok('a few odd IDs do not move the series', top(['CS10', 'CS11', 'CS12', 'SW900', 'TEMP']) === 'CS|12|2');
  ok('IDs with no number at the end give nothing to follow', top(['ALPHA', 'BETA']) === null && top([]) === null);
  ok('a dash before the number stays', top(['ACMT-005', 'ACMT-006']) === 'ACMT-|6|3');

  console.log('What Add employee opens with');
  await companies().insertMany([{ id: 'cs', name: 'CS Co' }, { id: 'num', name: 'Numbers Co' }, { id: 'pad', name: 'Padded Co' }, { id: 'empty', name: 'Empty Co' }] as never);
  await users().insertMany([
    person('cs', 'cs-hr', 'CS1', { dashboardAccess: true, dashboardAdmin: true }),
    person('cs', 'cs-a', 'CS98'), person('cs', 'cs-b', 'CS100'), person('cs', 'cs-c', 'CS99'),
    person('cs', 'cs-gone', 'CS57', { lifecycleStatus: 'offboarded' }),
    person('cs', 'cs-support', 'SW900', { hiddenFromDirectory: true } as Partial<User>),
    person('num', 'num-hr', '100', { dashboardAccess: true, dashboardAdmin: true }), person('num', 'num-a', '99'),
    person('pad', 'pad-hr', '0008', { dashboardAccess: true, dashboardAdmin: true }), person('pad', 'pad-a', '0009'),
    person('empty', 'empty-hr', undefined, { dashboardAccess: true, dashboardAdmin: true }), person('empty', 'empty-a'),
  ]);
  ok('CS100 is the highest → CS101', await next('cs-hr') === 'CS101', await next('cs-hr'));
  ok('100 is the highest → 101', await next('num-hr') === '101', await next('num-hr'));
  ok('0009 → 0010', await next('pad-hr') === '0010', await next('pad-hr'));
  ok('a company with no IDs yet gets no suggestion', await next('empty-hr') === null);

  await users().insertOne(person('num', 'num-b', 'CS101'));
  ok('an ID another company holds is skipped (CS101 is theirs → CS102)', await next('cs-hr') === 'CS102', await next('cs-hr'));
  await users().deleteOne({ userId: 'num-b' });
  await journeys().insertOne({ id: 'j1', org: 'cs', kind: 'onboarding', status: 'accepted', employeeId: 'CS101', candidate: { name: 'Joiner One' } } as never);
  ok('an ID given to a joiner still to join is skipped', await next('cs-hr') === 'CS102', await next('cs-hr'));
  await journeys().insertOne({ id: 'j2', org: 'cs', kind: 'onboarding', status: 'declined', employeeId: 'CS102', candidate: { name: 'Joiner Two' } } as never);
  ok('an ID of an offer that ended is free again', await next('cs-hr') === 'CS102', await next('cs-hr'));

  console.log('No ID is given twice');
  const check = async (id: string) => checkEmployeeIdForAdmin('cs-hr', id);
  ok('CS100 is in use, and the next free one is offered', JSON.stringify(await check('CS100')) === '{"inUse":true,"next":"CS102"}', await check('CS100'));
  ok('cs100 in small letters is the same ID', (await check('cs100')).inUse);
  ok("a joiner's ID is in use", (await check('CS101')).inUse);
  ok('a free ID is free', JSON.stringify(await check('CS102')) === '{"inUse":false,"next":null}');
  ok('an ID a past employee had is not given again', (await check('CS57')).inUse);
  const make = (employeeId: string, email: string, opts?: { forJourneyId?: string }) =>
    createEmployeeForAdmin('cs-hr', { name: 'New Person', email, employeeId }, opts);
  ok('create refuses a taken ID', await refused(() => make('CS100', 'n1@x.test')) === '409 Employee ID CS100 is already in use');
  ok('create refuses it in other capitals', await refused(() => make('cs100', 'n2@x.test')) === '409 Employee ID cs100 is already in use');
  ok("create refuses a joiner's ID", await refused(() => make('CS101', 'n3@x.test')) === '409 Employee ID CS101 is already in use');
  ok('the joiner themselves gets the ID their journey holds', await refused(() => make('CS101', 'joiner1@x.test', { forJourneyId: 'j1' })) === '');
  ok("create refuses another company's ID with the same message", await refused(() => createEmployeeForAdmin('num-hr', { name: 'N', email: 'n4@x.test', employeeId: 'CS100' })) === '409 Employee ID CS100 is already in use');
  ok('HR can type any free ID', await refused(() => make('TEMP-7', 'n5@x.test')) === '' && (await users().findOne({ email: 'n5@x.test' }))?.employeeId === 'TEMP-7');
  ok('the suggested ID saves', await refused(() => make('CS102', 'n6@x.test')) === '' && await next('cs-hr') === 'CS103', await next('cs-hr'));
  const both = await Promise.all([refused(() => make('CS103', 'r1@x.test')), refused(() => make('CS103', 'r2@x.test'))]);
  ok('two saves of one ID at the same moment: one is made, one is told', both.filter((r) => r === '').length === 1 && both.filter((r) => r === '409 Employee ID CS103 is already in use').length === 1, both);
  ok('one person holds CS103', await users().countDocuments({ employeeId: 'CS103' }) === 1);

  console.log('Editing an ID');
  await users().updateOne({ userId: 'cs-hr' }, { $set: { canEditEmployeeDetails: true } as never });
  const edit = (userId: string, employeeId: string) => updateEmployeeDetailsForAdmin('cs-hr', userId, { employeeId });
  const editRefusal = await refused(() => edit('cs-a', 'cs99'));
  ok("an edit cannot take someone else's ID, in any capitals", editRefusal === '409 Employee ID cs99 is already in use', editRefusal);
  const ownCase = await refused(() => edit('cs-a', 'cs98'));
  ok('an edit can change the capitals of their own ID', ownCase === '' && (await users().findOne({ userId: 'cs-a' }))?.employeeId === 'cs98', ownCase);
  ok('small letters still count in the series (cs98 is CS98)', await next('cs-hr') === 'CS104', await next('cs-hr'));

  console.log(`\n${passed} passed, ${failed} failed`);
  await db.dropDatabase();
  await closeDb();
  process.exit(failed ? 1 : 0);
})().catch(async (e) => { console.error(e); await closeDb().catch(() => undefined); process.exit(1); });
