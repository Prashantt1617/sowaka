/**
 * The WhatsApp backlog and AiSensy's webhook address, end to end on a scratch
 * database with a stand-in for AiSensy's sends, for the relay address and for
 * the Google Sheet, all on this machine. Nothing leaves it.
 *
 * The address: refused without its secret; every call passed on byte for byte
 * (tried again when the relay is down, AiSensy answered 200 all the same); the
 * shapes a call may come in. The backlog: the code at the start of a message
 * files a numbered item, answers the sender, tells the owner (template, free
 * text when Meta refuses it), writes the sheet; a retry files nothing twice; a
 * swiped reply adds to the item, an unrelated message does not; the day's limit;
 * a sheet that is down catches up in order; and none of it is passed on.
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27188 MONGODB_DB=whatsapp_backlog_scratch \
 *   AISENSY_API_KEY=ais-key AISENSY_WEBHOOK_SECRET=addr-s3cret WHATSAPP_RELAY_URL=http://127.0.0.1:27191/hook \
 *   WHATSAPP_BACKLOG_CODE=/kritik WHATSAPP_BACKLOG_NOTIFY=9000000001 \
 *   WHATSAPP_BACKLOG_SHEET_URL=http://127.0.0.1:27192/sheet WHATSAPP_BACKLOG_SHEET_SECRET=sheet-s3cret \
 *   NOTIFY_ORGS=nobody-scratch EMAIL_ORGS=nobody-scratch AWS_S3_BUCKET= npm run whatsapp-backlog:check
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { companies, connectDb, closeDb, ensureIndexes, getDb, users, whatsappBacklog, whatsappMessages } from '../config/db';
import type { User } from '../models/user.model';
import { useRelayRetries, useWhatsappTransport, type WhatsappPayload } from '../services/whatsapp.service';
import { BACKLOG_A_DAY, BACKLOG_TEMPLATE, backlogIdle, backlogQuery } from '../services/whatsappBacklog.service';

let passed = 0, failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`); }
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(condition: () => boolean, ms = 3000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (condition()) return true; await sleep(20); }
  return condition();
}

const SECRET = 'addr-s3cret';
const OWNER = '919000000001';
const KNOWN = '919812345678';
const STRANGER = '919700000007';

(async () => {
  await connectDb();
  const db = getDb();
  if (!/scratch/.test(db.databaseName)) throw new Error(`refusing to run against ${db.databaseName}`);
  await db.dropDatabase();
  // The drop took the indexes with it; the numbering leans on its unique one, as on a live server.
  await ensureIndexes(db);

  console.log('The code');
  ok('the request after the code', backlogQuery('/kritik payslip is wrong', '/kritik') === 'payslip is wrong');
  ok('any case, a colon after it', backlogQuery('  /KRITIK: payslip', '/kritik') === 'payslip');
  ok('the code alone is an empty request', backlogQuery('/kritik', '/kritik') === '');
  ok('a longer word is not the code', backlogQuery('/kritikal thing', '/kritik') === null);
  ok('the code later in the message is not it', backlogQuery('hello /kritik', '/kritik') === null);
  ok('no code set: nothing matches', backlogQuery('/kritik x', '') === null);

  await companies().insertOne({ id: 'acme', name: 'Acme Co', features: {} } as never);
  await users().insertOne({ userId: 'u1', name: 'Asha Rao', email: 'asha@x.test', org: 'acme', role: 'employee', phone: '+91 98123-45678' } as User);

  // Stand-ins: AiSensy's sends, the relay address, the sheet.
  const sent: { phone: string; payload: WhatsappPayload }[] = [];
  let templateFails = false;
  let wamid = 0;
  const restore = useWhatsappTransport(async (phone, payload) => {
    sent.push({ phone, payload });
    if (templateFails && payload.type === 'template') return { ok: false, error: { code: 132001, message: 'Template name does not exist' } };
    wamid += 1;
    return { ok: true, waMessageId: `wamid.out-${wamid}` };
  });
  const relayed: { body: string; type?: string; extra?: string; forwarded?: string }[] = [];
  let relayStatus = 200;
  let relayTries = 0;
  const relay = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      relayTries += 1;
      if (relayStatus === 200) relayed.push({ body: raw, type: req.headers['content-type'], extra: req.headers['x-aisensy-topic'] as string, forwarded: req.headers['x-forwarded-for'] as string });
      res.writeHead(relayStatus).end();
    });
  }).listen(27191);
  const sheet: { secret?: string; action?: string; row?: Record<string, unknown> }[] = [];
  let sheetUp = true;
  const sheetServer = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      if (!sheetUp) { res.writeHead(500).end(); return; }
      sheet.push(JSON.parse(raw));
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true }));
    });
  }).listen(27192);
  useRelayRetries([20, 20]);

  const { app } = await import('../app');
  const server = app.listen(0);
  const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}/whatsapp/aisensy`;
  let n = 0;
  const text = (from: string, body: string, extra: Record<string, unknown> = {}) => {
    n += 1;
    return { id: `wamid.in-${n}`, from, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body }, ...extra };
  };
  const meta = (messages: unknown[], name = 'Asha on WhatsApp', statuses?: unknown[]) => ({
    object: 'whatsapp_business_account',
    entry: [{ id: '1', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', contacts: messages.length ? [{ wa_id: (messages[0] as { from: string }).from, profile: { name } }] : undefined, ...(messages.length ? { messages } : {}), ...(statuses ? { statuses } : {}) } }] }],
  });
  const post = (body: unknown, secret = SECRET, rawText?: string) =>
    fetch(`${root}/${secret}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-AiSensy-Topic': 'message', 'X-Forwarded-For': '10.0.0.1' },
      body: rawText ?? JSON.stringify(body),
    });
  const settle = async () => { await sleep(30); await backlogIdle(); };

  console.log('\nThe address');
  ok('without the secret there is no such address', (await post(meta([text(STRANGER, 'hi')]), 'wrong')).status === 404);
  ok('nothing was stored or passed on for it', (await whatsappMessages().countDocuments({})) === 0 && relayed.length === 0);
  ok('a GET with the secret is answered', (await fetch(`${root}/${SECRET}`)).status === 200 && (await fetch(`${root}/nope`)).status === 404);

  console.log('\nPassing on');
  const hello = JSON.stringify(meta([text(STRANGER, 'hello there')])) + '\n ';
  ok('a message without the code is answered 200', (await post(null, SECRET, hello)).status === 200);
  ok('and passed on byte for byte', (await until(() => relayed.length === 1)) && relayed[0]?.body === hello);
  ok('with its content type and the provider\'s own headers, not the connection\'s', relayed[0]?.type === 'application/json' && relayed[0]?.extra === 'message' && relayed[0]?.forwarded === undefined);
  ok('it is kept as a message, no item is filed, nobody is answered', (await whatsappMessages().countDocuments({ direction: 'in' })) === 1 && (await whatsappBacklog().countDocuments({})) === 0 && sent.length === 0);
  await post(meta([], '', [{ id: 'wamid.someone-elses', status: 'delivered', timestamp: '1765800000' }]));
  ok('a delivery update is passed on', await until(() => relayed.length === 2));
  await post(null, SECRET, 'not json at all');
  ok('a call that is not JSON is passed on too', (await until(() => relayed.length === 3)) && relayed[2]?.body === 'not json at all');
  await post({ event: 'something_new', data: { a: 1 } });
  ok('so is a call in a shape not known here', await until(() => relayed.length === 4));
  relayStatus = 500; relayTries = 0;
  ok('with the relay down AiSensy is still answered 200', (await post(meta([text(STRANGER, 'are you there')]))).status === 200);
  ok('and the relay is tried three times', await until(() => relayTries === 3));
  relayStatus = 200;

  console.log('\nFiling');
  const first = meta([text(KNOWN, '/kritik Payslip shows\n2 days LOP,   I had none')]);
  const before = relayed.length;
  ok('a message with the code is answered 200', (await post(first)).status === 200);
  await settle();
  const item1 = await whatsappBacklog().findOne({ number: 1 });
  ok('it is item #1 with what came after the code', item1?.text === 'Payslip shows\n2 days LOP,   I had none' && item1.phone === KNOWN && item1.name === 'Asha on WhatsApp');
  ok('the sender is found on our records, with the company', item1?.people.length === 1 && item1.people[0]?.name === 'Asha Rao' && item1.people[0]?.company === 'Acme Co');
  const ack = sent.find((s) => s.phone === KNOWN);
  ok('the sender is told its number, in free text', ack?.payload.type === 'text' && /request is #1\b/.test(String((ack?.payload.text as { body?: string })?.body)));
  const told = sent.find((s) => s.phone === OWNER);
  const params = ((told?.payload.template as { components?: { parameters?: { text?: string }[] }[] })?.components?.[0]?.parameters ?? []).map((p) => p.text);
  ok('the owner is told by the template: number, who, what on one line', told?.payload.type === 'template' && (told.payload.template as { name?: string }).name === BACKLOG_TEMPLATE && params[0] === '1' && params[1] === 'Asha Rao (Acme Co)' && params[2] === 'Payslip shows 2 days LOP, I had none', params);
  ok('the sheet gets the row with its secret', sheet.length === 1 && sheet[0]?.secret === 'sheet-s3cret' && sheet[0]?.action === 'upsert' && sheet[0]?.row?.number === 1 && sheet[0]?.row?.from === 'Asha Rao (Acme Co)' && sheet[0]?.row?.phone === `+${KNOWN}` && sheet[0]?.row?.company === 'Acme Co');
  ok('and the item is marked as on the sheet', (await whatsappBacklog().findOne({ number: 1 }))?.sheet === 'done');
  const inRow = await whatsappMessages().findOne({ waMessageId: (first.entry[0]!.changes[0]!.value.messages as { id: string }[])[0]!.id });
  ok('the message is marked as the backlog\'s', inRow?.context?.flow === 'backlog' && inRow.context.item === '1');
  await sleep(150);
  ok('it is not passed on', relayed.length === before);

  const sentBefore = sent.length;
  await post(first);
  await settle(); await sleep(100);
  ok('the same call again files nothing, answers nobody, and is still not passed on', (await whatsappBacklog().countDocuments({})) === 1 && sent.length === sentBefore && relayed.length === before);

  await post(meta([text(STRANGER, '/kritik')], 'Someone New'));
  await settle();
  const asked = sent[sent.length - 1];
  ok('the code alone files nothing and asks for the request', (await whatsappBacklog().countDocuments({})) === 1 && asked?.phone === STRANGER && /after \/kritik/.test(String((asked?.payload.text as { body?: string })?.body)));

  n += 1;
  await post(meta([{ id: `wamid.in-${n}`, from: STRANGER, timestamp: String(Math.floor(Date.now() / 1000)), type: 'image', image: { id: 'media-77', caption: '/Kritik screen goes blank on leave page' } }], 'Someone New'));
  await settle();
  const item2 = await whatsappBacklog().findOne({ number: 2 });
  ok('a picture with the code in its caption is item #2, the picture noted', item2?.text === 'screen goes blank on leave page' && item2.media?.type === 'image' && item2.media.id === 'media-77');
  ok('someone not on our records is named by WhatsApp name and number', sheet[sheet.length - 1]?.row?.from === `Someone New (+${STRANGER})` && item2?.people.length === 0);

  await post(meta([text(STRANGER, '/kritikal error on login')]));
  ok('a word that only starts like the code is passed on, not filed', (await until(() => relayed.length === before + 1)) && (await whatsappBacklog().countDocuments({})) === 2);

  console.log('\nAdding to an item');
  const ackRow = await whatsappMessages().findOne({ direction: 'out', phone: KNOWN, 'context.item': '1' });
  const relayedNow = relayed.length;
  await post(meta([text(KNOWN, 'It is the November payslip', { context: { id: ackRow!.waMessageId } })]));
  await settle();
  const withMore = await whatsappBacklog().findOne({ number: 1 });
  ok('a reply to our "Got it" is added to the item as the sender\'s', withMore?.followUps.length === 1 && withMore.followUps[0]?.text === 'It is the November payslip' && withMore.followUps[0]?.from === 'sender');
  ok('the sheet row is written again with it', sheet[sheet.length - 1]?.row?.number === 1 && sheet[sheet.length - 1]?.row?.added === 'Sender: It is the November payslip');
  const ownerRow = await whatsappMessages().findOne({ direction: 'out', phone: OWNER, 'context.item': '1' });
  await post(meta([text(OWNER, 'Do this one first', { context: { id: ownerRow!.waMessageId } })], 'Owner'));
  await settle();
  const withNote = await whatsappBacklog().findOne({ number: 1 });
  ok('the owner\'s reply to their notification is kept as the owner\'s note', withNote?.followUps.length === 2 && withNote.followUps[1]?.from === 'owner' && String(sheet[sheet.length - 1]?.row?.added).endsWith('Owner: Do this one first'));
  await sleep(150);
  ok('neither is passed on', relayed.length === relayedNow);
  await post(meta([text(KNOWN, 'what are your office timings?')]));
  ok('a message that replies to nothing is not added, and is passed on', (await until(() => relayed.length === relayedNow + 1)) && (await whatsappBacklog().findOne({ number: 1 }))?.followUps.length === 2);

  console.log('\nWhen something is down');
  templateFails = true;
  sheetUp = false;
  const sentAt = sent.length;
  await post(meta([text(KNOWN, '/kritik second thing')]));
  await settle();
  const toOwner = sent.slice(sentAt).filter((s) => s.phone === OWNER);
  ok('a refused template falls back to the same words as free text', toOwner.length === 2 && toOwner[0]?.payload.type === 'template' && toOwner[1]?.payload.type === 'text' && /item #3\./.test(String((toOwner[1]?.payload.text as { body?: string })?.body)));
  ok('with the sheet down the item waits', (await whatsappBacklog().findOne({ number: 3 }))?.sheet === 'pending');
  templateFails = false;
  await post(meta([text(KNOWN, '/kritik third thing')]));
  await settle();
  ok('and stays waiting while it is down', (await whatsappBacklog().countDocuments({ sheet: 'pending' })) === 2);
  sheetUp = true;
  const sheetAt = sheet.length;
  await post(meta([text(KNOWN, '/kritik fourth thing')]));
  await settle();
  ok('once it is back, the waiting rows go up in order', sheet.slice(sheetAt).map((s) => s.row?.number).join(',') === '3,4,5' && (await whatsappBacklog().countDocuments({ sheet: 'pending' })) === 0);

  console.log('\nLimits and shapes');
  const relayedAt = relayed.length;
  await post(meta([text(KNOWN, '/kritik fifth thing')]));
  await settle();
  const filedByKnown = await whatsappBacklog().countDocuments({ phone: KNOWN });
  ok(`one number files ${BACKLOG_A_DAY} in a day`, filedByKnown === BACKLOG_A_DAY, filedByKnown);
  const sentNow = sent.length;
  await post(meta([text(KNOWN, '/kritik sixth thing')]));
  await settle(); await sleep(100);
  ok('the next one is kept as a message, not filed, nobody told, not passed on', (await whatsappBacklog().countDocuments({ phone: KNOWN })) === BACKLOG_A_DAY && sent.length === sentNow && relayed.length === relayedAt);

  const other = '919600000006';
  const bare = { messaging_product: 'whatsapp', contacts: [{ wa_id: other, profile: { name: 'Bare Shape' } }], messages: [text(other, '/kritik from a bare call')] };
  await post(bare);
  await settle();
  ok('a call without Meta\'s wrapping is read the same', (await whatsappBacklog().findOne({ phone: other }))?.text === 'from a bare call');
  await post(meta([text(other, '/kritik one of two'), text(other, 'and a plain one')], 'Bare Shape'));
  await settle();
  ok('a call with a message of ours and one that is not files ours and is passed on whole', (await whatsappBacklog().countDocuments({ phone: other })) === 2 && (await until(() => relayed.length === relayedAt + 1)));
  const both = await Promise.all([post(meta([text('919500000005', '/kritik at the same moment A')])), post(meta([text('919500000004', '/kritik at the same moment B')]))]);
  await settle();
  const numbers = (await whatsappBacklog().find({}).toArray()).map((i) => i.number);
  ok('two arriving together get two numbers', both.every((r) => r.status === 200) && new Set(numbers).size === numbers.length && numbers.length === 10, numbers);

  restore();
  server.close(); relay.close(); sheetServer.close();
  await db.dropDatabase();
  await closeDb();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(async (e) => {
  console.error(e);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
