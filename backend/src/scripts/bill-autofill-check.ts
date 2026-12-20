/**
 * Scratch-database check of bills filling the claim form (features.billAutofill,
 * services/bill-autofill.service.ts): what the form is told, who may have bills read,
 * the values the form gets from several bills, the read kept per file, and what
 * happens when a read fails or the Suwi budget is used. The model is a stub: no key,
 * no cost. It drops and recreates its own database, and refuses any other.
 *   npm run bill-autofill:check
 */
import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import { app } from '../app';
import { authSessions, closeDb, companies, connectDb, getDb, reimbursementClaims, reimbursementTypes, users } from '../config/db';
import type { User } from '../models/user.model';
import { hashSessionToken } from '../services/auth.service';
import { billAutofillDeps, combineBills } from '../services/bill-autofill.service';
import { parseBillRows } from '../services/reimbursement.service';
import { billModel } from '../suwi/tools/bills';

const PORT = Number(process.env.BILL_AUTOFILL_CHECK_PORT ?? 4098);
const ORG = 'sowaka';

let passed = 0, failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail).slice(0, 500)}`}`); }
}

const tokens: Record<string, string> = {};
let base = '/api';
type Answer = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(method: string, path: string, opts: { as?: string; form?: FormData } = {}): Promise<Answer> {
  const headers: Record<string, string> = {};
  if (opts.as) headers.authorization = `Bearer ${tokens[opts.as]}`;
  const res = await fetch(`http://127.0.0.1:${PORT}${base}${path}`, { method, headers, body: opts.form });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const person = (userId: string, org: string): User => ({
  userId, name: userId, email: `${userId}@x.test`, org, lifecycleStatus: 'active', role: 'employee', employeeId: userId.toUpperCase(),
} as User);

// A PNG whose bytes carry which bill it is; the stub model answers by that tag.
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const bill = (tag: string) => Buffer.concat([PNG, Buffer.from(tag)]);
const ANSWERS: Record<string, string> = {
  cab: '{"amount": 1200, "date": "2026-12-18", "vendor": "Uber", "category": "Travel", "confidence": 0.95}',
  food: 'Here it is: {"amount": "₹340.50", "date": "2026-12-19", "vendor": "Haldiram\'s", "category": "food", "confidence": 0.9}',
  hotel: '{"amount": 2000, "date": "2099-01-01", "vendor": "uber", "category": "Travel", "confidence": 0.8}',
  odd: '{"amount": 99, "date": "19/12/2026", "vendor": null, "category": "Flights", "confidence": 0.7}',
  selfie: '{"amount": null, "date": null, "vendor": null, "category": null, "confidence": 0}',
};
let modelCalls = 0;
billModel.call = (async (input: { messages: { images?: { data: string }[] }[] }) => {
  modelCalls += 1;
  const bytes = Buffer.from(input.messages[0].images![0].data, 'base64').subarray(PNG.length).toString();
  if (bytes === 'broken') throw new Error('model down');
  return { content: [{ type: 'text', text: ANSWERS[bytes] ?? '{}' }], stop_reason: 'end_turn', usage: { input_tokens: 900, output_tokens: 40 }, model: 'gpt-6-luna' };
}) as typeof billModel.call;
billAutofillDeps.configured = () => true;

function form(...tags: string[]) {
  const f = new FormData();
  for (const t of tags) f.append('receipts', new Blob([bill(t)], { type: 'image/png' }), `${t}.png`);
  return f;
}

(async () => {
  let server: Server | undefined;
  try {
    await connectDb();
    if (!/scratch/.test(getDb().databaseName)) throw new Error(`refusing to run against ${getDb().databaseName}`);
    await getDb().dropDatabase();
    await connectDb();
    await companies().insertMany([
      { id: ORG, name: 'Sowaka Test', features: { claimProjects: true, billAutofill: true } },
      { id: 'plainco', name: 'Plain Co', features: { claimProjects: true } },
    ] as never);
    await users().insertMany([person('riya', ORG), person('plainemp', 'plainco')]);
    const now = new Date();
    for (const [org, name] of [[ORG, 'Travel'], [ORG, 'Food'], ['plainco', 'Travel']]) {
      await reimbursementTypes().insertOne({ org, name, maxLimit: 0, backdateDays: 30, active: true, createdAt: now, updatedAt: now });
    }
    await getDb().collection('suwi_settings').insertMany([{ org: ORG, enabled: true, monthlyBudgetUsd: 5 }, { org: 'plainco', enabled: true, monthlyBudgetUsd: 5 }]);
    for (const userId of ['riya', 'plainemp']) {
      tokens[userId] = randomBytes(24).toString('hex');
      await authSessions().insertOne({ tokenHash: hashSessionToken(tokens[userId]), userId, createdAt: now, expiresAt: new Date(Date.now() + 3_600_000) });
    }
    server = app.listen(PORT);
    await new Promise((r) => setTimeout(r, 300));
    if ((await call('GET', '/reimbursements/types', { as: 'riya' })).status === 404) base = '';

    console.log('What the claim form is told');
    let a = await call('GET', '/reimbursements/types', { as: 'riya' });
    ok('switched on: billAutofill true', a.status === 200 && a.body.billAutofill === true, a.body);
    a = await call('GET', '/reimbursements/types', { as: 'plainemp' });
    ok('switched off: billAutofill false', a.status === 200 && a.body.billAutofill === false, a.body);

    console.log('Who may have bills read');
    a = await call('POST', '/reimbursements/read-bills', { as: 'plainemp', form: form('cab') });
    ok('switched off: 403, no model call', a.status === 403 && modelCalls === 0, a);
    a = await call('POST', '/reimbursements/read-bills', { form: form('cab') });
    ok('signed out: 401', a.status === 401, a);
    a = await call('POST', '/reimbursements/read-bills', { as: 'riya', form: new FormData() });
    ok('no bills: 400', a.status === 400, a);
    a = await call('POST', '/reimbursements/read-bills', { as: 'riya', form: form(...Array.from({ length: 11 }, (_, i) => `b${i}`)) });
    ok('11 bills: refused like a claim', a.status === 400 && /up to 10/.test(JSON.stringify(a.body)), a);

    console.log('Three bills fill the form');
    const claimsBefore = await reimbursementClaims().countDocuments();
    a = await call('POST', '/reimbursements/read-bills', { as: 'riya', form: form('cab', 'food', 'hotel') });
    ok('read: 200, one model call a bill', a.status === 200 && modelCalls === 3, { a, modelCalls });
    ok('total is the sum of the bills (₹ and text in the amount read)', a.body.total === 3540.5, a.body.total);
    ok('date is the latest bill date that is not in the future', a.body.date === '2026-12-19', a.body.date);
    ok('category is the type most of the money went on', a.body.category === 'Travel', a.body.category);
    ok('the type is named as the company writes it ("food" → Food)', a.body.bills?.[1]?.category === 'Food', a.body.bills?.[1]);
    ok('shops in the order picked, each once ("uber" twice)', JSON.stringify(a.body.vendors) === JSON.stringify(['Uber', "Haldiram's"]), a.body.vendors);
    ok('each bill comes back under its own file name', a.body.bills?.map((b: { name: string }) => b.name).join() === 'cab.png,food.png,hotel.png', a.body.bills);
    ok('no claim is made', (await reimbursementClaims().countDocuments()) === claimsBefore);
    ok('each read counts against the Suwi budget', (await getDb().collection('suwi_audit').countDocuments({ org: ORG, question: 'Read a bill for a new claim' })) === 3);

    console.log('A bill is read once');
    a = await call('POST', '/reimbursements/read-bills', { as: 'riya', form: form('cab', 'food') });
    ok('the same two bills again: no model call, same values', a.status === 200 && modelCalls === 3 && a.body.total === 1540.5 && a.body.category === 'Travel', { modelCalls, body: a.body });
    await reimbursementTypes().insertOne({ org: ORG, name: 'Hotel', maxLimit: 0, backdateDays: 30, active: true, createdAt: now, updatedAt: now });
    a = await call('POST', '/reimbursements/read-bills', { as: 'riya', form: form('cab') });
    ok('a new claim type: the bill is read again so it can be chosen', a.status === 200 && modelCalls === 4, modelCalls);

    console.log('What the model gets wrong is left out');
    a = await call('POST', '/reimbursements/read-bills', { as: 'riya', form: form('odd', 'selfie') });
    ok('a type the company does not have, or a date in another form: left empty', a.body.bills?.[0]?.category === null && a.body.bills?.[0]?.date === null && a.body.bills?.[0]?.amount === 99, a.body.bills?.[0]);
    ok('a photo that is not a bill: all empty', a.body.bills?.[1]?.amount === null && a.body.bills?.[1]?.confidence === 0, a.body.bills?.[1]);
    ok('then the form gets only what was read', a.body.total === 99 && a.body.date === null && a.body.category === null, a.body);
    a = await call('POST', '/reimbursements/read-bills', { as: 'riya', form: form('broken', 'cab') });
    ok('one read failing: 200, that bill empty, the other still fills the form', a.status === 200 && a.body.bills?.[0]?.amount === null && a.body.total === 1200, a.body);
    a = await call('POST', '/reimbursements/read-bills', { as: 'riya', form: form('broken') });
    ok('a failed read is not kept: asked again next time', modelCalls >= 7, modelCalls);

    console.log('When bills cannot be read');
    await getDb().collection('suwi_settings').updateOne({ org: ORG }, { $set: { monthlyBudgetUsd: 0 } });
    const before = modelCalls;
    a = await call('POST', '/reimbursements/read-bills', { as: 'riya', form: form('fresh') });
    ok('Suwi budget used: 503, no model call', a.status === 503 && modelCalls === before, a);
    await getDb().collection('suwi_settings').updateOne({ org: ORG }, { $set: { monthlyBudgetUsd: 5, enabled: false } });
    a = await call('POST', '/reimbursements/read-bills', { as: 'riya', form: form('fresh') });
    ok('Suwi off for the company: 503', a.status === 503, a);
    await getDb().collection('suwi_settings').updateOne({ org: ORG }, { $set: { enabled: true } });
    billAutofillDeps.configured = () => false;
    a = await call('POST', '/reimbursements/read-bills', { as: 'riya', form: form('fresh') });
    ok('no model on the server: 503', a.status === 503, a);
    billAutofillDeps.configured = () => true;

    console.log('Bill rows on a claim');
    const ago = (n: number) => new Date(Date.now() + 5.5 * 3_600_000 - n * 86_400_000).toISOString().slice(0, 10);
    const claimForm = (rows: unknown, tags = ['cab', 'food'], who = 'riya', expenseDate = ago(0)) => {
      const f = form(...tags);
      f.set('expenseDate', expenseDate); f.set('amount', '1540.5'); f.set('category', 'Travel'); f.set('note', 'Uber, Haldiram');
      f.set('bills', JSON.stringify(rows));
      return call('POST', '/reimbursements', { as: who, form: f });
    };
    a = await claimForm([{ date: ago(2), amount: 1200, vendor: 'Uber' }]);
    ok('one row for two receipts: refused', a.status === 400 && /own bill row/.test(JSON.stringify(a.body)), a);
    a = await claimForm([{ date: ago(2), amount: 1200 }, { date: ago(-1), amount: 340.5 }]);
    ok('a bill dated tomorrow: refused', a.status === 400 && /future/.test(JSON.stringify(a.body)), a);
    a = await claimForm([{ date: '19/12/2026', amount: 1200 }, { date: ago(1), amount: 340.5 }]);
    ok('a date in another form: refused', a.status === 400 && /date is invalid/.test(JSON.stringify(a.body)), a);
    a = await claimForm([{ date: ago(40), amount: 1200 }, { date: ago(1), amount: 340.5 }]);
    ok('the oldest bill decides how far back (40 days, Travel allows 30): refused', a.status === 400 && /30 days back/.test(JSON.stringify(a.body)), a);
    a = await claimForm([{ date: ago(2), amount: 1200, vendor: 'Uber' }, { date: ago(1), amount: 340.5, vendor: "Haldiram's" }]);
    ok('good rows pass every check (then storage, absent here: 503)', a.status === 503, a);
    a = await claimForm([{ date: ago(-3) }], ['cab'], 'plainemp');
    ok('switched off: rows are ignored (no refusal for them)', a.status === 503, a);
    const rows = parseBillRows(JSON.stringify([{ date: '2026-12-01', amount: '340.555', vendor: '  Haldiram\'s   Sweets ' }, { date: '', amount: null }]), 2);
    ok('rows tidied: amount to paise, shop spacing, empty fields left out', JSON.stringify(rows) === JSON.stringify([{ date: '2026-12-01', amount: 340.56, vendor: "Haldiram's Sweets" }, {}]), rows);
    const saved = await reimbursementClaims().insertOne({
      userId: 'riya', expenseDate: new Date(`${ago(2)}T00:00:00Z`), amount: 1540.5, category: 'travel', status: 'pending', createdAt: now, updatedAt: now,
      receiptName: 'cab.png', receiptObjectKey: 'k/cab.png', receiptContentType: 'image/png', receiptSize: 10,
      receipts: [
        { name: 'cab.png', objectKey: 'k/cab.png', contentType: 'image/png', size: 10, date: ago(2), amount: 1200, vendor: 'Uber' },
        { name: 'food.png', objectKey: 'k/food.png', contentType: 'image/png', size: 10, date: ago(1), amount: 340.5, vendor: "Haldiram's" },
      ],
    });
    a = await call('GET', '/reimbursements/mine', { as: 'riya' });
    const mine = (a.body.claims ?? []).find((x: { id: string }) => x.id === saved.insertedId.toHexString());
    ok('the claim comes back with each bill\'s date, shop and amount', JSON.stringify(mine?.receipts?.map((r: { date: string; amount: number; vendor: string }) => [r.date, r.vendor, r.amount])) === JSON.stringify([[ago(2), 'Uber', 1200], [ago(1), "Haldiram's", 340.5]]), mine?.receipts);

    console.log('combineBills');
    const c = combineBills([
      { name: 'a', amount: 100, date: '2026-12-01', vendor: 'A', category: 'Food', confidence: 1 },
      { name: 'b', amount: 50, date: '2026-12-03', vendor: 'B', category: 'Travel', confidence: 1 },
      { name: 'c', amount: 60, date: '2026-12-02', vendor: 'a', category: 'Travel', confidence: 1 },
    ], '2026-12-02');
    ok('more money on Travel (110) than Food (100): Travel', c.category === 'Travel', c);
    ok('a date after today is passed over', c.date === '2026-12-02', c);
    ok('nothing read: all empty', JSON.stringify(combineBills([], '2026-12-02')) === JSON.stringify({ total: null, date: null, category: null, vendors: [] }));
  } catch (error) {
    failed += 1;
    console.error(error);
  } finally {
    server?.close();
    await closeDb().catch(() => undefined);
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
  }
})();
