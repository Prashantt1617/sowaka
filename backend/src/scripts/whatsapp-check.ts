/**
 * WhatsApp foundation, end to end on a scratch database with a fake Meta: phone
 * formats, every gate (company list, company switch, phone, opt-in, opt-out,
 * keys), a sent and a failed template, the webhook's signature check over raw
 * bytes, delivery updates that only move forward, a tapped reply reaching its
 * flow once (Meta retries), a reply from another number refused, and STOP.
 * Nothing leaves the machine.
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27188 MONGODB_DB=whatsapp_scratch WHATSAPP_ORGS=wa,off \
 *   WHATSAPP_TOKEN=fake WHATSAPP_PHONE_NUMBER_ID=100 WHATSAPP_APP_SECRET=s3cret WHATSAPP_VERIFY_TOKEN=vt \
 *   NOTIFY_ORGS=wa EMAIL_ORGS=nobody-scratch npm run whatsapp:check
 */
import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { companies, connectDb, closeDb, getDb, users, whatsappMessages } from '../config/db';
import type { User } from '../models/user.model';
import {
  onWhatsappReply,
  sendTemplate,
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

  server.close();
  restore();
  await db.dropDatabase();
  await closeDb();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(async (e) => {
  console.error(e);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
