/**
 * Scratch-database check of bills filling the claim form (features.billAutofill,
 * services/bill-autofill.service.ts): what the form is told, who may have bills read,
 * the values the form gets from several bills, the read kept per file, and what
 * happens when a read fails or the Suwi budget is used. The model is a stub: no key,
 * no cost. It drops and recreates its own database, and refuses any other.
 *   npm run bill-autofill:check
 */
import { randomBytes } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Server } from 'node:http';
import { app } from '../app';
import { authSessions, closeDb, companies, connectDb, getDb, reimbursementClaims, reimbursementTypes, users } from '../config/db';
import type { User } from '../models/user.model';
import { hashSessionToken } from '../services/auth.service';
import { billAutofillDeps, combineBills, isCatchAllType } from '../services/bill-autofill.service';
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
  misc: '{"amount": 500, "date": "2026-12-19", "vendor": "Stationery Mart", "category": "Other", "confidence": 0.9}',
};
let modelCalls = 0;
let lastPrompt = '';
billModel.call = (async (input: { messages: { content: string; images?: { data: string }[] }[] }) => {
  modelCalls += 1;
  lastPrompt = input.messages[0].content;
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
    for (const [org, name] of [[ORG, 'Travel'], [ORG, 'Food'], [ORG, 'Other'], ['plainco', 'Travel']]) {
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

    console.log('A catch-all type is left for the person');
    a = await call('POST', '/reimbursements/read-bills', { as: 'riya', form: form('misc') });
    ok('"Other" is not offered to the model', a.status === 200 && lastPrompt.includes('"Travel"') && !lastPrompt.includes('"Other"'), lastPrompt.slice(-200));
    ok('a bill the model calls Other: no type filled in, the rest still read', a.body.bills?.[0]?.category === null && a.body.category === null && a.body.bills?.[0]?.amount === 500, a.body);
    ok('isCatchAllType: Other, Others, Misc., Miscellaneous expenses, General; not Office supplies', ['Other', 'others', 'Misc.', 'Miscellaneous expenses', 'General'].every(isCatchAllType) && !isCatchAllType('Office supplies') && !isCatchAllType('Other travel'));

    console.log('Bills go up once');
    const keptKeys: string[] = [];
    const removed: string[] = [];
    billAutofillDeps.upload = (async (_userId: string, file: { originalName: string; contentType: string; size: number }) => {
      const objectKey = `kept/${keptKeys.length}-${file.originalName}`;
      keptKeys.push(objectKey);
      return { objectKey, contentType: file.contentType, size: file.size };
    }) as typeof billAutofillDeps.upload;
    billAutofillDeps.remove = (async (key: string) => { removed.push(key); }) as typeof billAutofillDeps.remove;
    a = await call('POST', '/reimbursements/read-bills', { as: 'riya', form: form('cab', 'food') });
    const refs: string[] = a.body.bills?.map((b: { ref: string }) => b.ref) ?? [];
    ok('each bill read is kept and comes back with a ref', refs.length === 2 && refs.every((r) => /^[0-9a-f-]{36}$/.test(r)) && (await getDb().collection('claim_bill_uploads').countDocuments({ userId: 'riya' })) === 2, a.body.bills);
    const refClaim = (slots: unknown, tags: string[] = [], rows: unknown = [{ date: ago(2), amount: 1200, vendor: 'Uber' }, { date: ago(1), amount: 340.5, vendor: "Haldiram's" }]) => {
      const f = form(...tags);
      f.set('expenseDate', ago(0)); f.set('amount', '1540.5'); f.set('category', 'Travel'); f.set('note', 'x');
      f.set('bills', JSON.stringify(rows)); f.set('receiptRefs', JSON.stringify(slots));
      return call('POST', '/reimbursements', { as: 'riya', form: f });
    };
    a = await refClaim([null], ['cab', 'food']);
    ok('slots and files that do not match: refused', a.status === 400 && /do not match/.test(JSON.stringify(a.body)), a);
    a = await refClaim(['not-a-ref', null], ['food']);
    ok('a ref that is not one: refused', a.status === 400 && /Receipts are invalid/.test(JSON.stringify(a.body)), a);
    await getDb().collection('claim_bill_uploads').insertOne({ _id: '00000000-0000-4000-8000-000000000000', userId: 'someone', org: ORG, name: 'x.png', objectKey: 'kept/x', contentType: 'image/png', size: 1, at: new Date() } as never);
    a = await refClaim([refs[0], '00000000-0000-4000-8000-000000000000']);
    ok("someone else's kept bill: refused", a.status === 400 && /no longer kept/.test(JSON.stringify(a.body)), a);
    a = await refClaim([refs[0], null], ['food']);
    ok('a kept bill and a new file, storage down: 503 and the kept bill is given back', a.status === 503 && (await getDb().collection('claim_bill_uploads').countDocuments({ _id: refs[0] } as never)) === 1, a);
    a = await refClaim(refs);
    ok('only kept bills: the claim is made with no file sent', a.status === 201, a);
    const made = a.status === 201 ? await reimbursementClaims().findOne({ _id: new ObjectId(a.body.claim.id) }) : null;
    ok('the claim holds the kept files, in order, with their bill rows', JSON.stringify(made?.receipts?.map((r) => [r.name, r.objectKey, r.vendor])) === JSON.stringify([['cab.png', keptKeys[0], 'Uber'], ['food.png', keptKeys[1], "Haldiram's"]]) && made?.receiptObjectKey === keptKeys[0], made?.receipts);
    ok('the kept bills are used up', (await getDb().collection('claim_bill_uploads').countDocuments({ _id: { $in: refs } } as never)) === 0);
    a = await refClaim(refs);
    ok('the same refs again: refused', a.status === 400 && /no longer kept/.test(JSON.stringify(a.body)), a);
    await getDb().collection('claim_bill_uploads').insertOne({ _id: '11111111-1111-4111-8111-111111111111', userId: 'riya', org: ORG, name: 'old.png', objectKey: 'kept/old', contentType: 'image/png', size: 1, at: new Date(Date.now() - 2 * 86_400_000) } as never);
    a = await call('POST', '/reimbursements/read-bills', { as: 'riya', form: form('cab') });
    await new Promise((r) => setTimeout(r, 300));
    ok('a bill kept over a day and never claimed is removed (file and record)', removed.includes('kept/old') && (await getDb().collection('claim_bill_uploads').countDocuments({ _id: '11111111-1111-4111-8111-111111111111' } as never)) === 0, removed);

    console.log('Bills sent together: one claim per type');
    await reimbursementTypes().updateOne({ org: ORG, name: 'Food' }, { $set: { maxLimit: 500 } });
    const batch = (claims: unknown, who = 'riya', files: string[] = []) => {
      const f = form(...files);
      f.set('claims', JSON.stringify(claims)); f.set('project', 'Mumbai client demo'); f.set('note', 'Client visit');
      return call('POST', '/reimbursements/batch', { as: who, form: f });
    };
    a = await call('POST', '/reimbursements/read-bills', { as: 'riya', form: form('cab', 'food', 'selfie') });
    const br: string[] = a.body.bills?.map((b: { ref: string }) => b.ref) ?? [];
    const twoTypes = [
      { category: 'Travel', amount: 1200, bills: [{ date: ago(2), amount: 1200, vendor: 'Uber' }], receiptRefs: [br[0]] },
      { category: 'Food', amount: 840, bills: [{ date: ago(1), amount: 340, vendor: "Haldiram's" }, { date: ago(4), amount: 500, vendor: 'Chaayos' }], receiptRefs: [br[1], br[2]] },
    ];
    a = await batch(twoTypes, 'plainemp');
    ok('switched off: 403', a.status === 403, a);
    a = await batch([twoTypes[0], { ...twoTypes[0], receiptRefs: [br[1]] }]);
    ok('the same type twice: refused', a.status === 400 && /once/.test(JSON.stringify(a.body)), a);
    a = await batch([{ category: 'Travel', amount: 1, bills: [], receiptRefs: Array(51).fill(null) }]);
    ok('51 bills: refused', a.status === 400 && /Up to 50/.test(JSON.stringify(a.body)), a);
    const countBefore = await reimbursementClaims().countDocuments();
    a = await batch([twoTypes[0], { ...twoTypes[1], bills: [{ date: ago(40), amount: 340 }, { date: ago(4), amount: 500 }] }]);
    ok('one type too far back: nothing is made, the bills stay kept', a.status === 400 && /30 days back/.test(JSON.stringify(a.body)) && (await reimbursementClaims().countDocuments()) === countBefore && (await getDb().collection('claim_bill_uploads').countDocuments({ _id: { $in: br } } as never)) === 3, a);
    a = await batch(twoTypes);
    ok('two types: 201, two claims', a.status === 201 && a.body.claims?.length === 2, a);
    const made2 = await reimbursementClaims().find({ batchId: a.body.batchId }).sort({ category: 1 }).toArray();
    ok('they share a batch id and the project', made2.length === 2 && made2.every((c) => c.projectInput === 'Mumbai client demo' && c.note === 'Client visit'), made2);
    const food = made2.find((c) => c.category === 'food');
    ok('over the Food cap (500): cut to the cap, the bills\' total kept', food?.amount === 500 && food?.billsTotal === 840, food);
    ok('each claim is dated by its own oldest bill', food?.expenseDate.toISOString().slice(0, 10) === ago(4) && made2.find((c) => c.category === 'travel')?.expenseDate.toISOString().slice(0, 10) === ago(2), made2.map((c) => c.expenseDate));
    ok('each claim holds its own bills', food?.receipts?.length === 2 && made2.find((c) => c.category === 'travel')?.receipts?.length === 1);
    a = await call('GET', '/reimbursements/mine', { as: 'riya' });
    const mineFood = (a.body.claims ?? []).find((x: { id: string }) => x.id === food?._id.toHexString());
    ok('the app sees the batch id and the bills\' total', mineFood?.batchId === made2[0].batchId && mineFood?.billsTotal === 840, mineFood);
    console.log('Bills by week: a project on each claim');
    a = await call('POST', '/reimbursements/read-bills', { as: 'riya', form: form('cab', 'cab', 'cab', 'cab') });
    const wr: string[] = a.body.bills?.map((b: { ref: string }) => b.ref) ?? [];
    const travel = (ref: string, date: string, project?: string) => ({ category: 'Travel', amount: 300, ...(project ? { project } : {}), bills: [{ date, amount: 300, vendor: 'Uber' }], receiptRefs: [ref] });
    a = await batch([travel(wr[0], ago(2), 'Pune visit'), travel(wr[1], ago(2), 'pune  VISIT')]);
    ok('one type twice in one week under the same project: refused', a.status === 400 && /once a week/.test(JSON.stringify(a.body)), a);
    a = await batch([travel(wr[0], ago(2), 'Pune visit'), travel(wr[1], ago(2)), travel(wr[2], ago(9), 'Pune visit'), travel(wr[3], ago(9), 'Goa offsite')]);
    ok('Travel four times (two weeks, three projects): 201, four claims', a.status === 201 && a.body.claims?.length === 4, a);
    const weekly = await reimbursementClaims().find({ batchId: a.body.batchId }).sort({ expenseDate: -1, projectInput: 1 }).toArray();
    ok('each claim keeps its own project; one with none takes the upload\'s', JSON.stringify(weekly.map((c) => [c.expenseDate.toISOString().slice(0, 10), c.projectInput])) === JSON.stringify([[ago(2), 'Mumbai client demo'], [ago(2), 'Pune visit'], [ago(9), 'Goa offsite'], [ago(9), 'Pune visit']]), weekly.map((c) => [c.expenseDate, c.projectInput]));
    a = await call('GET', '/reimbursements/types', { as: 'riya' });
    ok('the form is told up to 50 bills', a.body.maxReceipts === 50, a.body.maxReceipts);
    a = await call('POST', '/reimbursements', { as: 'riya', form: (() => { const f = form(); f.set('expenseDate', ago(1)); f.set('amount', '900'); f.set('category', 'Food'); f.set('note', 'x'); return f; })() });
    ok('a single claim over the cap is still refused', a.status === 400 && /capped/.test(JSON.stringify(a.body)), a);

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
