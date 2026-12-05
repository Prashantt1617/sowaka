/**
 * Setup tracker, end to end on a scratch database: the checks worked out from
 * the data, Sowaka's stored questions, answers that change the record at once
 * (manager, a new person as manager, a missing value, a name, a department
 * merge, bank details), skip and reopen, who may open it, and the status of
 * each part of the setup.
 *
 *   MONGODB_DB=setup_tracker_scratch NOTIFY_ORGS=trk EMAIL_ORGS=nobody-scratch npm run setup-tracker:check
 */
import { companies, connectDb, closeDb, employeeActivity, employeePaymentDetails, getDb, holidays, setupItems, users } from '../config/db';
import type { User } from '../models/user.model';
import { AdminError } from '../services/admin.service';
import { answerSetupItem, reopenSetupItem, saveSetupQuestions, setupTracker, uploadForSetupItem } from '../services/setupTracker.service';

let passed = 0, failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`); }
}
async function refused(run: () => Promise<unknown>): Promise<number> {
  try { await run(); return 0; } catch (e) { return e instanceof AdminError ? e.statusCode : (e as { statusCode?: number }).statusCode ?? -1; }
}
const ORG = 'trk';
const person = (userId: string, extra: Partial<User> = {}): User => ({
  userId, name: userId, email: `${userId}@x.test`, org: ORG, lifecycleStatus: 'active', role: 'employee', employeeId: userId.toUpperCase(),
  phone: '9000000000', gender: 'Female', birthday: new Date('1990-01-01T00:00:00Z'), designation: 'Associate', department: 'Operations', location: 'Gurugram',
  joiningDate: new Date('2024-01-01T00:00:00Z'), documents: [{ id: 'd1', name: 'id.pdf', type: 'ID proof' }, { id: 'd2', name: 'offer.pdf', type: 'Offer letter' }], ...extra,
} as User);

(async () => {
  await connectDb();
  const db = getDb();
  if (!/scratch/.test(db.databaseName)) throw new Error(`refusing to run against ${db.databaseName}`);
  await db.dropDatabase();
  await connectDb();
  await companies().insertOne({ id: ORG, name: 'Tracker Co', features: { setupTracker: true } } as never);
  await users().insertMany([
    person('hr', { name: 'Hema Rao', dashboardAccess: true, dashboardAdmin: true, managerUserId: 'boss' }),
    person('boss', { name: 'Bina Shah' }),
    person('asha', { name: 'ASHA RANI KAPOOR', managerUserId: 'boss', department: 'Accounts' }),
    person('dev', { name: 'Dev Mehta', department: 'Accounts & Finance', phone: undefined, documents: [] }),
    person('eli', { name: 'Eli Thomas', managerUserId: 'boss', department: 'Accounts & Finance', designation: 'Operation Associates' }),
    person('fay', { name: 'Fay Khan', managerUserId: 'boss', designation: 'Operation Associate' }),
    person('viewer', { name: 'Vik Rao', dashboardAccess: true, managerUserId: 'boss' }),
    person('svc', { name: 'Sowaka Support', hiddenFromDirectory: true, phone: undefined, documents: [] }),
    person('gone', { name: 'Gone Person', lifecycleStatus: 'offboarded', phone: undefined }),
  ]);
  for (const id of ['hr', 'boss', 'asha', 'eli', 'fay', 'viewer']) await employeePaymentDetails().insertOne({ org: ORG, userId: id, accountNumber: 'x', ifsc: 'ICIC0000001', pan: 'x', uan: 'x', updatedAt: new Date(), updatedByUserId: 'hr' });

  console.log('The list is worked out from the data');
  let t = await setupTracker('hr');
  const has = (id: string, status = 'open') => t.items.some((i) => i.id === id && i.status === status);
  const item = (id: string) => t.items.find((i) => i.id === id);
  ok('someone with no manager is asked about, the rest are not', has('auto.manager.dev') && has('auto.manager.boss') && !t.items.some((i) => i.id === 'auto.manager.asha'));
  ok('a missing mobile is a "fill" item; a present one is not', item('auto.phone.dev')?.mode === 'fill' && !t.items.some((i) => i.id === 'auto.phone.asha'));
  ok('a name in capitals is offered in title case', item('auto.caps.asha')?.suggest === 'Asha Rani Kapoor' && item('auto.caps.asha')?.ask === 'Show the name as "Asha Rani Kapoor"?');
  const dept = t.items.find((i) => i.mode === 'merge' && i.group === 'departments');
  ok('two departments that look alike are asked about once', dept?.who === 'Accounts · Accounts & Finance' && dept?.now === 'Accounts: 1 · Accounts & Finance: 2', dept);
  const desig = t.items.find((i) => i.mode === 'merge' && i.group === 'names');
  ok('"Operation Associate" and "Operation Associates" are asked about; "Associate" is not paired with them', desig?.who === 'Operation Associate · Operation Associates' && t.items.filter((i) => i.mode === 'merge').length === 2, t.items.filter((i) => i.mode === 'merge').map((i) => i.who));
  ok('missing documents and bank details are asked for (payroll access)', has('auto.doc.id-proof.dev') && has('auto.doc.offer-letter.dev') && has('auto.ifsc.dev') && has('auto.pan.dev'));
  ok('someone who has left is never on the list', !t.items.some((i) => i.userId === 'gone'));
  ok('a hidden service account is never asked about or offered as a manager', !t.items.some((i) => i.userId === 'svc') && !t.people.some((p) => p.userId === 'svc'));
  ok('groups carry counts, in order', t.groups[0].key === 'managers' && t.groups[0].open === 2 && t.totals.open === t.items.length && t.totals.done === 0, t.groups);
  ok('nothing is stored until an answer', (await setupItems().countDocuments({ org: ORG })) === 0);
  ok('no database ids or company on an item', !('_id' in (t.items[0] as object)) && !('org' in (t.items[0] as object)));

  console.log('Answers change the record at once');
  t = await answerSetupItem('hr', 'auto.manager.dev', { action: 'set', value: 'boss' });
  ok('picking a manager sets it, and the item is done', (await users().findOne({ userId: 'dev' }))?.managerUserId === 'boss' && item('auto.manager.dev')?.status === 'done' && item('auto.manager.dev')?.answer?.text === 'Manager: Bina Shah', item('auto.manager.dev'));
  t = await answerSetupItem('hr', 'auto.manager.boss', { action: 'new', person: { name: 'Susana Esparza', email: 'Susana@x.test' } });
  const susana = await users().findOne({ email: 'susana@x.test' });
  ok('"add someone new" makes the person and sets them as manager', !!susana && susana.org === ORG && (await users().findOne({ userId: 'boss' }))?.managerUserId === susana.userId && item('auto.manager.boss')?.answer?.text === 'Added Susana Esparza as manager');
  ok('the new person is then asked about too (they have no manager)', has(`auto.manager.${susana!.userId}`));
  t = await answerSetupItem('hr', `auto.manager.${susana!.userId}`, { action: 'none' });
  ok('"No manager" closes it without a change', item(`auto.manager.${susana!.userId}`)?.status === 'done' && !(await users().findOne({ userId: susana!.userId }))?.managerUserId);
  ok('a manager who is not an employee is refused', (await refused(() => answerSetupItem('hr', `auto.manager.${susana!.userId}`, { action: 'set', value: 'nobody' }))) === 400);
  t = await answerSetupItem('hr', 'auto.phone.dev', { action: 'set', value: ' 98111 22233 ' });
  ok('a typed value is saved on the person', (await users().findOne({ userId: 'dev' }))?.phone === '98111 22233' && item('auto.phone.dev')?.status === 'done');
  ok('an empty value is refused', (await refused(() => answerSetupItem('hr', 'auto.ifsc.dev', { action: 'set', value: '  ' }))) === 400);
  t = await answerSetupItem('hr', 'auto.caps.asha', { action: 'yes' });
  ok('Yes on a suggestion saves it', (await users().findOne({ userId: 'asha' }))?.name === 'Asha Rani Kapoor' && item('auto.caps.asha')?.who === 'ASHA RANI KAPOOR' && item('auto.caps.asha')?.status === 'done');
  t = await answerSetupItem('hr', dept!.id, { action: 'set', value: 'Accounts & Finance' });
  ok('choosing one department moves everyone into it', (await users().findOne({ userId: 'asha' }))?.department === 'Accounts & Finance' && item(dept!.id)?.answer?.text === 'All in Accounts & Finance');
  t = await answerSetupItem('hr', desig!.id, { action: 'keep' });
  ok('"Keep both" changes nobody', (await users().findOne({ userId: 'eli' }))?.designation === 'Operation Associates' && item(desig!.id)?.answer?.text === 'Kept both');
  t = await answerSetupItem('hr', 'auto.ifsc.dev', { action: 'set', value: 'icic0005894' });
  ok('bank details go through the payroll service', (await employeePaymentDetails().findOne({ org: ORG, userId: 'dev' }))?.ifsc === 'ICIC0005894' && item('auto.ifsc.dev')?.status === 'done');
  ok('a wrong IFSC is refused by that service', (await refused(() => answerSetupItem('hr', 'auto.pan.dev', { action: 'set', value: 'not a pan' }))) === 400);
  t = await answerSetupItem('hr', 'auto.uan.dev', { action: 'none' });
  ok('"Not available" closes a missing value', item('auto.uan.dev')?.answer?.text === 'Not available');
  await new Promise((r) => setTimeout(r, 300));
  const acts = await employeeActivity().find({ org: ORG, userId: 'dev' }).toArray();
  ok('changes show on the person\'s Activity as made from the setup tracker', acts.length >= 2 && acts.every((a) => a.via === 'setup'), acts.map((a) => [a.title, a.via]));

  console.log('Skip, reopen, and a check that fails again');
  t = await answerSetupItem('hr', 'auto.doc.offer-letter.dev', { action: 'skip' });
  ok('Skip parks it', item('auto.doc.offer-letter.dev')?.status === 'skipped' && t.totals.skipped === 1);
  t = await reopenSetupItem('hr', 'auto.doc.offer-letter.dev');
  ok('reopen brings it back', item('auto.doc.offer-letter.dev')?.status === 'open' && t.totals.skipped === 0);
  await users().updateOne({ userId: 'dev' }, { $unset: { managerUserId: '' } });
  t = await setupTracker('hr');
  ok('a manager removed later is asked about again', item('auto.manager.dev')?.status === 'open');
  ok('an answer that does not fit the question is refused', (await refused(() => answerSetupItem('hr', 'auto.manager.dev', { action: 'yes' }))) === 400 && (await refused(() => uploadForSetupItem('hr', 'auto.manager.dev', undefined))) === 400);
  ok('an unknown item is 404, a bad id 400', (await refused(() => answerSetupItem('hr', 'auto.manager.zzz', { action: 'skip' }))) === 404 && (await refused(() => answerSetupItem('hr', 'bad id!', { action: 'skip' }))) === 400);

  console.log('Sowaka\'s questions');
  const defs = [
    { key: 'dob.eli', group: 'details' as const, userId: 'eli', who: 'Eli Thomas', ask: 'Date of birth 1 Jan 1990?', hint: 'Salary register: 2 Jan 1990', mode: 'confirm' as const, field: 'birthday' as const, valueType: 'date' as const },
    { key: 'state.fay', group: 'details' as const, userId: 'fay', who: 'Fay Khan', ask: 'Which state do they work in?', mode: 'choose' as const, field: 'state' as const, options: ['Haryana', 'Uttar Pradesh'] },
    { key: 'left', group: 'other' as const, who: 'People who left', ask: 'Add their records too?', mode: 'ask' as const },
    { key: 'pan.fay', group: 'documents' as const, userId: 'fay', who: 'Fay Khan', ask: 'Add their PAN card', mode: 'upload' as const, docType: 'ID proof' },
    { key: 'auto.fake', group: 'other' as const, who: 'x', ask: 'x', mode: 'ask' as const },
    { key: 'bad.user', group: 'details' as const, userId: 'nobody', who: 'x', ask: 'x', mode: 'confirm' as const, field: 'name' as const },
    { key: 'bad.doc', group: 'documents' as const, userId: 'fay', who: 'x', ask: 'x', mode: 'upload' as const, docType: 'Passport' },
  ];
  const dry = await saveSetupQuestions(ORG, defs, { apply: false });
  ok('a dry run counts and writes nothing', dry.added === 4 && dry.problems.length === 3 && !(await setupItems().findOne({ org: ORG, key: 'dob.eli' })), dry);
  const saved = await saveSetupQuestions(ORG, defs, { apply: true });
  t = await setupTracker('hr');
  ok('four are added, three refused (reserved key, unknown person, unknown document type)', saved.added === 4 && has('dob.eli') && has('left') && item('dob.eli')?.source === 'sowaka' && item('dob.eli')?.hint === 'Salary register: 2 Jan 1990');
  t = await answerSetupItem('hr', 'dob.eli', { action: 'set', value: '1990-01-02' });
  ok('No with the right date saves it', (await users().findOne({ userId: 'eli' }))?.birthday?.toISOString().slice(0, 10) === '1990-01-02' && item('dob.eli')?.answer?.text === 'Date of birth: 2 Jan 1990');
  ok('a date that is not one is refused', (await refused(() => answerSetupItem('hr', 'dob.eli', { action: 'set', value: '2 Jan' }))) === 400);
  t = await answerSetupItem('hr', 'state.fay', { action: 'set', value: 'Haryana' });
  ok('a choice is saved (state)', (await users().findOne({ userId: 'fay' }))?.state === 'Haryana' && item('state.fay')?.status === 'done');
  t = await answerSetupItem('hr', 'left', { action: 'no' });
  ok('a plain yes/no is recorded', item('left')?.answer?.text === 'No' && item('left')?.answer?.by === 'Hema Rao');
  await saveSetupQuestions(ORG, [{ key: 'mgr.dev', group: 'managers', userId: 'dev', who: 'Dev Mehta', ask: 'Who is their manager?', hint: 'Your sheet says Jamal Register', mode: 'manager', suggest: 'Jamal Register' }], { apply: true });
  t = await setupTracker('hr');
  ok('our question about someone\'s manager replaces the automatic one', has('mgr.dev') && !t.items.some((i) => i.id === 'auto.manager.dev') && item('mgr.dev')?.suggest === 'Jamal Register');
  const again = await saveSetupQuestions(ORG, defs.slice(0, 4), { apply: true });
  ok('loading the same file again leaves answered ones alone', again.answeredKept === 3 && again.updated === 1 && again.added === 0, again);
  t = await reopenSetupItem('hr', 'left');
  ok('reopening one of ours keeps the question', item('left')?.status === 'open' && !item('left')?.answer);

  console.log('Who may open it');
  ok('a dashboard user who is not an admin is refused', (await refused(() => setupTracker('viewer'))) === 403 && (await refused(() => answerSetupItem('viewer', 'left', { action: 'yes' }))) === 403);
  await companies().updateOne({ id: ORG }, { $set: { 'features.setupTracker': false } });
  ok('a company without the switch is refused', (await refused(() => setupTracker('hr'))) === 403 && (await refused(() => answerSetupItem('hr', 'left', { action: 'yes' }))) === 403);
  await companies().updateOne({ id: ORG }, { $set: { 'features.setupTracker': true } });
  await users().updateOne({ userId: 'hr' }, { $set: { dashboardTabs: ['employees'] } });
  t = await setupTracker('hr');
  ok('an admin always has payroll access, so bank items stay', t.items.some((i) => i.group === 'bank'));

  console.log('How the setup stands');
  const area = (k: string) => t.status.find((a) => a.key === k);
  ok('people and managers are counted', area('people')?.line === '8 added' && area('managers')?.state === 'progress' && area('managers')?.line === '6 of 8', t.status);
  ok('nothing set up reads as not done', area('holidays')?.state === 'todo' && area('payroll')?.state === 'todo' && area('performance')?.line === 'No KPIs yet' && area('shifts')?.line === 'Default shift only');
  await holidays().insertOne({ org: ORG, state: '*', date: new Date(Date.now() + 30 * 86_400_000), name: 'Test day' } as never);
  await companies().updateOne({ id: ORG }, { $set: { setupStatus: { shifts: 'call', holidays: 'call' } } });
  t = await setupTracker('hr');
  ok('a holiday ahead makes Holidays done; "on the setup call" shows only where it is not done', area('holidays')?.state === 'done' && area('holidays')?.line === '1 coming up' && area('shifts')?.state === 'call' && area('shifts')?.line === 'On the setup call');

  console.log(`\n${passed} passed, ${failed} failed`);
  await db.dropDatabase();
  await closeDb();
  process.exit(failed ? 1 : 0);
})().catch(async (e) => { console.error(e); await closeDb().catch(() => undefined); process.exit(1); });
