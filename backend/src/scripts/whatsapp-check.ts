/**
 * WhatsApp foundation, end to end on a scratch database with a fake Meta: phone
 * formats, every gate (company list, company switch, phone, opt-in, opt-out,
 * keys), a sent and a failed template, the webhook's signature check over raw
 * bytes, delivery updates that only move forward, a tapped reply reaching its
 * flow once (Meta retries), a reply from another number refused, and STOP.
 * Nothing leaves the machine.
 *
 * Then sign-in codes on WhatsApp (the same code as the stored one, never kept
 * in the log, WhatsApp standing in when the mail fails), a company whose codes
 * go on WhatsApp alone, signing in with a mobile number, and the AiSensy sender
 * against a stand-in for AiSensy on this machine.
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27188 MONGODB_DB=whatsapp_scratch WHATSAPP_ORGS=wa,off,codes,mailed,only \
 *   WHATSAPP_TOKEN=fake WHATSAPP_PHONE_NUMBER_ID=100 WHATSAPP_APP_SECRET=s3cret WHATSAPP_VERIFY_TOKEN=vt \
 *   AISENSY_API_KEY=ais-key AISENSY_API_URL=http://127.0.0.1:27190/messages \
 *   NOTIFY_ORGS=wa EMAIL_ORGS=mailed ZOHO_SMTP_HOST=127.0.0.1 ZOHO_SMTP_PORT=9 ZOHO_SMTP_SECURE=false \
 *   ZOHO_SMTP_USER=x ZOHO_SMTP_PASS=y OTP_DEV_BYPASS=false AWS_S3_BUCKET= npm run whatsapp:check
 * (the mail settings point at a closed port on purpose: mail to "mailed" must fail)
 */
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { companies, connectDb, closeDb, getDb, users, whatsappMessages } from '../config/db';
import type { User } from '../models/user.model';
import { AuthError, requestLoginOtp, verifyLoginOtp } from '../services/auth.service';
import {
  onWhatsappReply,
  sendSignInCode,
  sendTemplate,
  sendText,
  SIGN_IN_TEMPLATE,
  useWhatsappTransport,
  whatsappPhone,
  type WhatsappPayload,
  type WhatsappReply,
} from '../services/whatsapp.service';

let passed = 0, failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`); }
}

const ORG = 'wa';
const optedIn = { at: new Date('2026-12-01T00:00:00Z'), source: 'hr' as const };
const person = (userId: string, extra: Partial<User> = {}): User =>
  ({ userId, name: userId, email: `${userId}@x.test`, org: ORG, role: 'employee', phone: '98123 45678', whatsappOptIn: optedIn, ...extra }) as User;

(async () => {
  await connectDb();
  const db = getDb();
  if (!/scratch/.test(db.databaseName)) throw new Error(`refusing to run against ${db.databaseName}`);
  await db.dropDatabase();
  await connectDb();

  console.log('Phone numbers');
  ok('10 digits with a space', whatsappPhone('98123 45678') === '919812345678');
  ok('+91 with dashes', whatsappPhone('+91-98123-45678') === '919812345678');
  ok('leading 0', whatsappPhone('09812345678') === '919812345678');
  ok('already 91…', whatsappPhone('919812345678') === '919812345678');
  ok('landline refused', whatsappPhone('01124567890') === null);
  ok('short refused', whatsappPhone('98123') === null);
  ok('empty refused', whatsappPhone(undefined) === null);

  await companies().insertMany([
    { id: ORG, name: 'WA Co', features: { whatsapp: true } },
    { id: 'off', name: 'Off Co', features: {} },
    { id: 'other', name: 'Other Co', features: { whatsapp: true } },
  ] as never);
  await users().insertMany([
    person('asha'),
    person('ravi', { phone: '011 2456 7890' }),
    person('meena', { whatsappOptIn: undefined }),
    person('kiran', { whatsappOptOut: { at: new Date('2026-12-05T00:00:00Z'), source: 'app' } }),
    person('dev', { org: 'off' }),
    person('zoya', { org: 'other' }),
    person('back', { whatsappOptIn: { at: new Date('2026-12-06T00:00:00Z'), source: 'app' }, whatsappOptOut: { at: new Date('2026-12-05T00:00:00Z'), source: 'app' } }),
  ]);

  const sent: { phone: string; payload: WhatsappPayload }[] = [];
  let nextId = 1;
  let failNext = false;
  const restore = useWhatsappTransport(async (phone, payload) => {
    if (failNext) { failNext = false; return { ok: false, error: { code: 131026, title: 'Message undeliverable' } }; }
    sent.push({ phone, payload });
    return { ok: true, waMessageId: `wamid.${nextId++}` };
  });

  console.log('Gates');
  const t = (userId: string) => sendTemplate({ userId, template: 'missed_punch', preview: 'x', context: { flow: 'missed_punch', date: '2026-12-07' } });
  ok('outside WHATSAPP_ORGS is skipped', (await t('zoya')).skipReason === 'org_not_allowed');
  ok('company switch off is skipped', (await t('dev')).skipReason === 'feature_off');
  ok('landline is skipped as no phone', (await t('ravi')).skipReason === 'no_phone');
  ok('no opt-in is skipped', (await t('meena')).skipReason === 'no_opt_in');
  ok('opt-out after opt-in is skipped', (await t('kiran')).skipReason === 'no_opt_in');
  ok('opt-in after opt-out sends', (await t('back')).status === 'sent');
  ok('nothing reached Meta for the skipped five', sent.length === 1);
  ok('skipped rows are kept with the reason', (await whatsappMessages().countDocuments({ status: 'skipped' })) === 5);

  console.log('Sending');
  sent.length = 0;
  const first = await sendTemplate({
    userId: 'asha', template: 'missed_punch', language: 'en', preview: 'No punch-in for Mon 7 Dec', bodyParams: ['WA Co', 'Mon 7 Dec'],
    buttons: [{ type: 'quick_reply', payload: 'mp:full' }, { type: 'quick_reply', payload: 'mp:half' }],
    context: { flow: 'missed_punch', date: '2026-12-07' }, sentBy: 'hr1',
  });
  const p = sent[0]?.payload as { template?: { name: string; language: { code: string }; components: { type: string; sub_type?: string; index?: string; parameters: unknown[] }[] } };
  ok('sent', first.status === 'sent');
  ok('to the number in Meta form', sent[0]?.phone === '919812345678');
  ok('template name and language', p?.template?.name === 'missed_punch' && p.template.language.code === 'en');
  ok('body values in order', JSON.stringify(p?.template?.components[0]) === JSON.stringify({ type: 'body', parameters: [{ type: 'text', text: 'WA Co' }, { type: 'text', text: 'Mon 7 Dec' }] }));
  ok('quick-reply buttons carry their payloads by index', p?.template?.components[2]?.index === '1' && JSON.stringify(p.template.components[2].parameters) === JSON.stringify([{ type: 'payload', payload: 'mp:half' }]));
  const firstRow = await whatsappMessages().findOne({ id: first.id });
  ok('logged with Meta id, who sent it and the context', firstRow?.waMessageId === 'wamid.2' && firstRow.sentBy === 'hr1' && firstRow.context?.date === '2026-12-07');

  failNext = true;
  const bad = await t('asha');
  const badRow = await whatsappMessages().findOne({ id: bad.id });
  ok('a refused send is failed with Meta\'s error', bad.status === 'failed' && badRow?.error?.code === 131026);

  console.log('Webhook');
  const { app } = await import('../app');
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/whatsapp/webhook`;
  const post = (body: unknown, secret = 's3cret') => {
    const raw = JSON.stringify(body);
    const sig = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');
    return fetch(base, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig }, body: raw });
  };
  const wrap = (value: unknown) => ({ object: 'whatsapp_business_account', entry: [{ id: 'waba', changes: [{ field: 'messages', value }] }] });
  const ts = (iso: string) => String(Math.floor(new Date(iso).getTime() / 1000));

  ok('verify: right token echoes the challenge', (await (await fetch(`${base}?hub.mode=subscribe&hub.verify_token=vt&hub.challenge=42`)).text()) === '42');
  ok('verify: wrong token refused', (await fetch(`${base}?hub.mode=subscribe&hub.verify_token=no&hub.challenge=42`)).status === 403);
  ok('unsigned call refused', (await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status === 401);
  ok('call signed with another secret refused', (await post(wrap({}), 'wrong')).status === 401);

  await post(wrap({ statuses: [{ id: 'wamid.2', status: 'delivered', timestamp: ts('2026-12-09T10:00:00Z') }] }));
  await post(wrap({ statuses: [{ id: 'wamid.2', status: 'read', timestamp: ts('2026-12-09T10:01:00Z') }] }));
  await post(wrap({ statuses: [{ id: 'wamid.2', status: 'delivered', timestamp: ts('2026-12-09T10:00:00Z') }] }));
  const tracked = await whatsappMessages().findOne({ id: first.id });
  ok('delivered then read', tracked?.status === 'read');
  ok('a late "delivered" does not undo "read", but is recorded', tracked?.statuses.length === 4);

  const replies: WhatsappReply[] = [];
  onWhatsappReply('missed_punch', async (reply) => { replies.push(reply); });
  const tap = wrap({
    contacts: [{ wa_id: '919812345678' }],
    messages: [{ id: 'wamid.in1', from: '919812345678', timestamp: ts('2026-12-09T10:02:00Z'), type: 'button', button: { payload: 'mp:half', text: 'Half day' }, context: { id: 'wamid.2' } }],
  });
  ok('a tapped reply is accepted', (await post(tap)).status === 200);
  await post(tap);
  ok('the flow hears it once though Meta sent it twice', replies.length === 1);
  ok('with the button, the person and the message it answers', replies[0]?.message.buttonPayload === 'mp:half' && replies[0]?.message.userId === 'asha' && replies[0]?.repliesTo.context?.date === '2026-12-07');

  await post(wrap({ messages: [{ id: 'wamid.in2', from: '919999999999', type: 'button', button: { payload: 'mp:full', text: 'Full day' }, context: { id: 'wamid.2' } }] }));
  const stranger = await whatsappMessages().findOne({ waMessageId: 'wamid.in2' });
  ok('a tap forwarded from another number is stored but tied to nobody', replies.length === 1 && !stranger?.userId && !stranger?.replyToId);

  await post(wrap({ messages: [{ id: 'wamid.in3', from: '919812345678', type: 'text', text: { body: 'STOP' } }] }));
  const asha = await users().findOne({ userId: 'asha' });
  ok('STOP turns WhatsApp off for the person', asha?.whatsappOptOut?.source === 'whatsapp');
  ok('and the next send is skipped', (await t('asha')).skipReason === 'no_opt_in');

  console.log('Sign-in codes: where they typed');
  await companies().insertMany([
    { id: 'codes', name: 'Codes Co', features: { whatsapp: true, whatsappSignIn: true } },
    { id: 'mailed', name: 'Mailed Co', features: { whatsapp: true, whatsappSignIn: true } },
    { id: 'only', name: 'Only Co', features: { whatsapp: true, whatsappSignIn: true, whatsappSignInOnly: true } },
  ] as never);
  const stop = { at: new Date('2026-12-05T00:00:00Z'), source: 'whatsapp' as const };
  await users().insertMany([
    person('c1', { org: 'codes', phone: '+91 90000 10001', whatsappOptIn: undefined }),
    person('c2', { org: 'codes', phone: '90000 10002', whatsappOptIn: undefined, whatsappOptOut: stop }),
    person('c3', { org: 'codes', phone: '090000-10003', whatsappOptIn: undefined }),
    person('c4', { org: 'codes', whatsappOptIn: undefined }),
    person('c5', { org: 'codes', whatsappOptIn: undefined }),
    person('c6', { org: 'codes', phone: '90000 10006', lifecycleStatus: 'offboarded' }),
    person('m1', { org: 'mailed', phone: '90000 20001', whatsappOptIn: undefined }),
    person('m2', { org: 'mailed', phone: undefined }),
    person('o1', { org: 'only', phone: '90000 30001', whatsappOptIn: undefined }),
    person('o2', { org: 'only', phone: undefined }),
    person('o3', { org: 'only', phone: '90000 30003', whatsappOptIn: undefined }),
    person('plain', { phone: '90000 40001' }),
  ]);
  const codeOf = (i: number) => (sent[i]?.payload as { template?: { name: string; components: { type: string; sub_type?: string; parameters: { text?: string }[] }[] } }).template;
  const codeAt = (i: number) => codeOf(i)?.components[0]?.parameters[0]?.text ?? '';
  const refusal = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => (e instanceof AuthError ? e.statusCode : -1));

  sent.length = 0;
  const rowsBefore = await whatsappMessages().countDocuments({});
  ok('a company without the sign-in switch gets nothing, and nothing is logged',
    (await sendSignInCode((await users().findOne({ userId: 'plain' }))!, '111111')) === null && sent.length === 0 && (await whatsappMessages().countDocuments({})) === rowsBefore);
  ok('and its people cannot sign in with a mobile number', (await refusal(requestLoginOtp('9000040001'))) === 403);

  const byEmail = await requestLoginOtp('c1@x.test');
  ok('a typed email gets the mail, and nothing on WhatsApp', byEmail.channel === 'email' && byEmail.mobileEnding === undefined && sent.length === 0 && (await whatsappMessages().countDocuments({})) === rowsBefore);

  const byPhone = await requestLoginOtp(' 90000 10001 ');
  const c1 = codeOf(0);
  const code = codeAt(0);
  ok('a typed mobile number gets the code on WhatsApp, with no earlier agreement needed', byPhone.channel === 'whatsapp' && sent.length === 1 && sent[0]?.phone === '919000010001' && c1?.name === SIGN_IN_TEMPLATE && /^\d{6}$/.test(code));
  ok('and is told which phone by its last two digits only', byPhone.mobileEnding === '01');
  ok('the copy button carries the same code', c1?.components[1]?.sub_type === 'url' && c1.components[1].parameters[0]?.text === code);
  const c1Row = await whatsappMessages().findOne({ userId: 'c1' });
  ok('the log says a code was sent, not what it was', c1Row?.status === 'sent' && !JSON.stringify(c1Row).includes(code));
  ok('a second code to the same phone straight away is refused', (await refusal(requestLoginOtp('9000010001'))) === 429 && sent.length === 1);
  ok('a wrong code with the number is refused', (await refusal(verifyLoginOtp('9000010001', code === '000000' ? '000001' : '000000'))) === 401);
  ok('the number, in another shape, with the right code signs its person in', (await verifyLoginOtp('+91-9000010001', code)).user.email === 'c1@x.test');

  await requestLoginOtp('09000010003');
  ok('the code asked for with a number also works with that person\'s email', sent.length === 2 && (await verifyLoginOtp('c3@x.test', codeAt(1))).user.email === 'c3@x.test');

  ok('a number that replied STOP gets no code, and no mail in its place', (await refusal(requestLoginOtp('9000010002'))) === 503 && sent.length === 2 && (await whatsappMessages().findOne({ userId: 'c2' }))?.skipReason === 'no_opt_in');
  ok('a number on two accounts is sent to the email instead', (await refusal(requestLoginOtp('9812345678'))) === 409);
  ok('a number nobody has is not known', (await refusal(requestLoginOtp('9000099999'))) === 403);
  ok('a leaver\'s number is refused', (await refusal(requestLoginOtp('9000010006'))) === 403);
  ok('a half-typed number is not an email either', (await refusal(requestLoginOtp('90000'))) === 400);

  const m1 = await requestLoginOtp('m1@x.test');
  ok('when the mail fails, the code goes on WhatsApp instead', m1.channel === 'whatsapp' && m1.mobileEnding === '01' && sent.length === 3 && Boolean((await verifyLoginOtp('m1@x.test', codeAt(2))).token));
  const refused = await requestLoginOtp('m2@x.test').then(() => null, (e: unknown) => e);
  ok('when the mail fails and there is no WhatsApp, they are told to try again', refused instanceof AuthError && refused.statusCode === 503, refused instanceof Error ? refused.message : refused);

  console.log('Sign-in codes: a company on WhatsApp alone');
  const o1 = await requestLoginOtp('o1@x.test');
  ok('a typed email gets the code on WhatsApp, and they are told so', o1.channel === 'whatsapp' && o1.mobileEnding === '01' && sent.length === 4 && sent[3]?.phone === '919000030001');
  ok('a second code straight away is refused', (await refusal(requestLoginOtp('o1@x.test'))) === 429 && sent.length === 4);
  ok('and the first one signs them in', Boolean((await verifyLoginOtp('o1@x.test', codeAt(3))).token));
  const o2 = await requestLoginOtp('o2@x.test');
  ok('with no mobile on record the mail is used instead', o2.channel === 'email' && sent.length === 4);
  const o3 = await requestLoginOtp('9000030003');
  ok('a typed mobile number works the same', o3.channel === 'whatsapp' && sent.length === 5 && (await verifyLoginOtp('9000030003', codeAt(4))).user.email === 'o3@x.test');

  console.log('AiSensy');
  restore();
  const got: { auth?: string; body: Record<string, unknown> }[] = [];
  let answer: { status: number; body: unknown } = { status: 200, body: { messaging_product: 'whatsapp', messages: [{ id: 'wamid.ais-1', message_status: 'accepted' }] } };
  const aisensy = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      got.push({ auth: req.headers.authorization, body: JSON.parse(raw) });
      res.writeHead(answer.status, { 'content-type': 'application/json' }).end(JSON.stringify(answer.body));
    });
  }).listen(27190);
  const c1User = (await users().findOne({ userId: 'c1' }))!;
  const viaAisensy = await sendSignInCode(c1User, '424242');
  const g = got[0]?.body as { to?: string; type?: string; recipient_type?: string; template?: { name?: string; language?: { code?: string }; components?: { type?: string; sub_type?: string; parameters?: { text?: string }[] }[] } };
  ok('with AiSensy\'s key the send goes to AiSensy, the key as the Bearer token', viaAisensy?.status === 'sent' && got.length === 1 && got[0]?.auth === 'Bearer ais-key');
  ok('in Meta\'s shape: the template by name, to 91…', g.type === 'template' && g.template?.name === SIGN_IN_TEMPLATE && g.to === '919000010001' && g.recipient_type === 'individual' && g.template?.language?.code === 'en');
  ok('with the code as the template value and on the copy button', g.template?.components?.[0]?.parameters?.[0]?.text === '424242' && g.template.components[1]?.sub_type === 'url' && g.template.components[1].parameters?.[0]?.text === '424242');
  ok('the message id is kept', (await whatsappMessages().findOne({ id: viaAisensy!.id }))?.waMessageId === 'wamid.ais-1');
  answer = { status: 401, body: { name: 'ERR401', message: 'Invalid API Key!' } };
  const badKey = await sendSignInCode(c1User, '424242');
  ok('a refused key is a failed send with AiSensy\'s reason', badKey?.status === 'failed' && badKey.error?.code === 401 && /Invalid API Key/.test(badKey.error?.message ?? ''));
  answer = { status: 200, body: { messages: [{ id: 'wamid.ais-2' }] } };
  const freeText = await sendText({ userId: 'back', text: 'hello', preview: 'hello' });
  ok('free text inside the 24 hours goes the same way', freeText.status === 'sent' && got.length === 3 && got[2]?.body.type === 'text');
  aisensy.close();

  server.close();
  await db.dropDatabase();
  await closeDb();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(async (e) => {
  console.error(e);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
