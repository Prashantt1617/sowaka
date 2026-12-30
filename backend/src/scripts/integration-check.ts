/**
 * The integration APIs (services/integration.service.ts): a key reaches only its own
 * company and only its scopes, a call changes nothing but the key's own "last call",
 * and the employees API sends the named fields and no others.
 *
 *   MONGODB_DB=integration_scratch npm run integration:check
 */
import type { AddressInfo } from 'node:net';
export {};

let failures = 0;
const ok = (name: string, pass: boolean, detail = '') => {
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
  if (!pass) failures += 1;
};

const main = async () => {
  const db = await import('../config/db');
  const { default: express } = await import('express');
  const { integrationRouter } = await import('../routes/integration.routes');
  const { addIntegrationKey, IntegrationError, MAX_CALLS_PER_MINUTE } = await import('../services/integration.service');
  await db.connectDb();
  const raw = db.getDb();
  if (!/scratch/.test(raw.databaseName)) throw new Error(`refusing to run against ${raw.databaseName}`);
  await Promise.all(['users', 'integration_keys'].map((c) => raw.collection(c).deleteMany({})));

  const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
  await raw.collection('users').insertMany([
    { userId: 'a-boss', employeeId: 'AL001', org: 'alpha', name: ' Asha Boss ', email: 'Asha@alpha.test', department: 'Leadership', designation: 'CEO', lifecycleStatus: 'active', joiningDate: day('2020-04-01'),
      // None of this may leave: pay, bank, ID proofs, phone, personal details.
      phone: '9999900000', personalEmail: 'asha@home.test', birthday: day('1985-01-01'), gender: 'F', fatherName: 'X', documents: [{ name: 'PAN.pdf', objectKey: 'k' }], bank: { account: '1234' }, pan: 'ABCDE1234F', aadhaar: '1111', salary: 100, faceId: { v: 1 }, state: 'Haryana', location: 'Gurgaon' },
    { userId: 'a-10', employeeId: 'AL010', org: 'alpha', name: 'Ten', email: 'ten@alpha.test', department: 'Design', designation: 'Designer', managerUserId: 'a-boss', lifecycleStatus: 'active', joiningDate: day('2024-06-03') },
    // Saved as India's midnight, not UTC's: still 15 Jan.
    { userId: 'a-2', employeeId: 'AL002', org: 'alpha', name: 'Two', email: 'two@alpha.test', department: 'Design', managerUserId: 'a-10', lifecycleStatus: 'onboarding', joiningDate: new Date('2025-01-14T18:30:00.000Z') },
    // On notice: active, and the recorded last working day is not sent ahead of it.
    { userId: 'a-3', employeeId: 'AL003', org: 'alpha', name: 'Three', email: 'three@alpha.test', managerUserId: 'a-boss', lifecycleStatus: 'notice', joiningDate: day('2023-02-01'), endDate: day('2099-01-31'), exit: { kind: 'resigned', lastWorkingDay: '2099-01-31', note: 'private', interview: { reason: 'pay' } } },
    // Left, through an exit and (older records) through an end date alone; a manager who has left is still named.
    { userId: 'a-4', employeeId: 'AL004', org: 'alpha', name: 'Four', email: 'four@alpha.test', managerUserId: 'a-5', lifecycleStatus: 'offboarded', joiningDate: day('2022-02-01'), endDate: day('2026-10-31'), exit: { kind: 'resigned', lastWorkingDay: '2026-10-31' } },
    { userId: 'a-5', employeeId: 'AL005', org: 'alpha', name: 'Five', email: 'five@alpha.test', managerUserId: 'a-5', lifecycleStatus: 'terminated', endDate: day('2026-09-15') },
    { userId: 'a-6', employeeId: 'AL006', org: 'alpha', name: 'Six', email: 'six@alpha.test', lifecycleStatus: 'offboarded' },
    // Never sent: a support login, a counsellor, a contractor's worker, someone with no employee ID. Their reports show no manager.
    { userId: 'a-support', employeeId: 'SW900', org: 'alpha', name: 'Support', email: 'support@sowaka.test', lifecycleStatus: 'active', hiddenFromDirectory: true },
    { userId: 'a-couns', employeeId: 'AL800', org: 'alpha', name: 'Counsellor', email: 'c@alpha.test', lifecycleStatus: 'active', isCounsellor: true },
    { userId: 'a-vendor', employeeId: 'AL700', org: 'alpha', name: 'Vendor Worker', email: 'v@alpha.test', lifecycleStatus: 'active', vendor: 'Some Contractor' },
    { userId: 'a-noid', org: 'alpha', name: 'No Id', email: 'noid@alpha.test', lifecycleStatus: 'active' },
    { userId: 'a-7', employeeId: 'AL007', org: 'alpha', name: 'Seven', email: 'seven@alpha.test', managerUserId: 'a-support', lifecycleStatus: 'active', vendor: '' },
    { userId: 'a-8', employeeId: 'AL008', org: 'alpha', name: 'Eight', email: 'eight@alpha.test', managerUserId: 'b-1', lifecycleStatus: 'active' },
    // Another company's person: this key must never see them.
    { userId: 'b-1', employeeId: 'BE001', org: 'beta', name: 'B One', email: 'b1@beta.test', lifecycleStatus: 'active' },
  ]);
  const before = JSON.stringify(await raw.collection('users').find({}).sort({ userId: 1 }).toArray());

  const app = express();
  app.use('/integrations', integrationRouter);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/integrations/v1/employees`;
  type Reply = { status: number; headers: Headers; body: { success: boolean; message?: string; company?: string; generatedAt?: string; count?: number; employees?: Record<string, unknown>[] } };
  const call = async (headers: Record<string, string>, url = base, method = 'GET'): Promise<Reply> => {
    const res = await fetch(url, { method, headers });
    return { status: res.status, headers: res.headers, body: await res.json().catch(() => ({})) as Reply['body'] };
  };

  try {
    const { key } = await addIntegrationKey({ org: 'alpha', label: 'Alpha server', scopes: ['employees:read'] });
    const stored = await db.integrationKeys().findOne({ org: 'alpha' });
    ok('only the key\'s hash is stored', /^swk_api_[A-Za-z0-9_-]{43}$/.test(key) && !JSON.stringify(stored).includes(key) && /^[0-9a-f]{64}$/.test(stored?.keyHash ?? ''));
    let refusedScope = 0;
    try { await addIntegrationKey({ org: 'alpha', label: 'x', scopes: ['payroll:read'] }); } catch (e) { refusedScope = e instanceof IntegrationError ? e.statusCode : -1; }
    ok('a key cannot be made with a scope that does not exist', refusedScope === 400);

    ok('no key is refused', (await call({})).status === 401);
    ok('a made-up key is refused', (await call({ authorization: `Bearer swk_api_${'x'.repeat(43)}` })).status === 401);
    ok('a key in the address is not read', (await call({}, `${base}?key=${key}&api_key=${key}`)).status === 401);
    const noStore = await call({});
    ok('a refusal names no company and is not cached', noStore.body.success === false && !noStore.body.company && noStore.headers.get('cache-control') === 'no-store');

    const got = await call({ authorization: `Bearer ${key}` });
    const people = got.body.employees ?? [];
    const by = (id: string) => people.find((p) => p.employeeId === id);
    ok('the key reads its company', got.status === 200 && got.body.success === true && got.body.company === 'alpha' && got.body.count === people.length && !Number.isNaN(Date.parse(got.body.generatedAt ?? '')), `${got.status}`);
    ok('x-api-key works as well', (await call({ 'x-api-key': key })).status === 200);
    ok('not cached on the way', got.headers.get('cache-control') === 'no-store');
    ok('everyone with an employee ID, those who left included, in ID order', people.map((p) => p.employeeId).join() === 'AL001,AL002,AL003,AL004,AL005,AL006,AL007,AL008,AL010', people.map((p) => p.employeeId).join());
    ok('no other company\'s person, support login, counsellor or contractor\'s worker', !JSON.stringify(got.body).match(/BE001|B One|SW900|Support|AL800|AL700|No Id/));
    const FIELDS = 'department,designation,employeeId,joiningDate,leavingDate,managerEmployeeId,name,status,workEmail';
    ok('exactly the nine fields on every row', people.every((p) => Object.keys(p).sort().join() === FIELDS), Object.keys(people[0] ?? {}).sort().join());
    ok('nothing of pay, bank, ID proofs, phone or personal details', !JSON.stringify(got.body).match(/99999|home\.test|1985|PAN\.pdf|ABCDE|1234|aadhaar|salary|faceId|Haryana|Gurgaon|private|a-boss|userId|phone|bank|birthday|gender|documents/));
    ok('a row as written', JSON.stringify(by('AL010')) === JSON.stringify({ employeeId: 'AL010', name: 'Ten', workEmail: 'ten@alpha.test', department: 'Design', designation: 'Designer', managerEmployeeId: 'AL001', status: 'active', joiningDate: '2024-06-03', leavingDate: null }), JSON.stringify(by('AL010')));
    ok('name trimmed, email in small letters, no manager is null', by('AL001')?.name === 'Asha Boss' && by('AL001')?.workEmail === 'asha@alpha.test' && by('AL001')?.managerEmployeeId === null);
    ok('what is not on record is null', by('AL002')?.designation === null && by('AL006')?.department === null && by('AL006')?.joiningDate === null && by('AL006')?.leavingDate === null);
    ok('a date saved as India\'s midnight is that day', by('AL002')?.joiningDate === '2025-01-15', String(by('AL002')?.joiningDate));
    ok('still setting up the app is active', by('AL002')?.status === 'active');
    ok('on notice is active, with no leaving date yet', by('AL003')?.status === 'active' && by('AL003')?.leavingDate === null);
    ok('left: status and last working day', by('AL004')?.status === 'left' && by('AL004')?.leavingDate === '2026-10-31' && by('AL005')?.status === 'left' && by('AL005')?.leavingDate === '2026-09-15' && by('AL006')?.status === 'left');
    ok('a manager who has left is still named; oneself is not one\'s manager', by('AL004')?.managerEmployeeId === 'AL005' && by('AL005')?.managerEmployeeId === null);
    ok('a manager who is a support login or of another company is null', by('AL007')?.managerEmployeeId === null && by('AL008')?.managerEmployeeId === null);

    ok('reading changed nobody', JSON.stringify(await raw.collection('users').find({}).sort({ userId: 1 }).toArray()) === before);
    const noted = await db.integrationKeys().findOne({ org: 'alpha' });
    ok('the call is noted on the key', noted?.calls === 2 && noted.lastScope === 'employees:read' && noted.lastCount === 9 && noted.lastSeenAt instanceof Date, JSON.stringify({ calls: noted?.calls, n: noted?.lastCount }));
    ok('only GET is answered', [404, 405].includes((await call({ authorization: `Bearer ${key}` }, base, 'POST')).status) && [404, 405].includes((await call({ authorization: `Bearer ${key}` }, base, 'DELETE')).status));

    // Another company's key sees only its own; a device key is not an integration key.
    const beta = await addIntegrationKey({ org: 'beta', label: 'Beta server', scopes: ['employees:read'] });
    const theirs = await call({ authorization: `Bearer ${beta.key}` });
    ok('another company\'s key sees only its own people', theirs.body.company === 'beta' && theirs.body.employees?.map((p) => p.employeeId).join() === 'BE001');
    const { addDeviceKey } = await import('../services/device-punch.service');
    const device = await addDeviceKey({ org: 'alpha', label: 'Front desk PC', timezone: '+05:30' });
    ok('a device key reads nothing', (await call({ authorization: `Bearer ${device.key}` })).status === 401);

    await db.integrationKeys().updateOne({ org: 'beta' }, { $set: { scopes: [] } });
    ok('a key without the scope is refused', (await call({ authorization: `Bearer ${beta.key}` })).status === 403);
    await db.integrationKeys().updateOne({ org: 'beta' }, { $set: { scopes: ['employees:read'], revokedAt: new Date() } });
    ok('a revoked key is refused', (await call({ authorization: `Bearer ${beta.key}` })).status === 401);

    // Two calls so far with alpha's key in this minute: the rest of the minute's calls are answered, the next is not.
    const rest: Reply[] = [];
    for (let i = 0; i < MAX_CALLS_PER_MINUTE - 1; i += 1) rest.push(await call({ authorization: `Bearer ${key}` }));
    const last = rest[rest.length - 1];
    ok('the minute\'s calls are all answered', rest.slice(0, -1).every((r) => r.status === 200));
    ok('past them the key waits', last.status === 429 && Number(last.headers.get('retry-after')) >= 1 && !last.body.employees, `${last.status} retry-after ${last.headers.get('retry-after')}`);
  } finally {
    server.close();
  }
  await db.closeDb();
  console.log(failures ? `\n${failures} FAILED` : '\nall passed');
  process.exitCode = failures ? 1 : 0;
};

main().catch((error) => { console.error(error); process.exit(1); });
