/**
 * WhatsApp from one Sowaka number for every company, the company's name inside
 * each message. Sent through AiSensy (the provider the number is connected
 * through) when AISENSY_API_KEY is set, straight to Meta's Cloud API otherwise.
 *
 * Every send passes the same gates, here and nowhere else:
 *   1. the company is in WHATSAPP_ORGS (env.whatsappOrgs; unset = Sowaka Test only),
 *   2. the company has features.whatsapp switched on,
 *   3. the person has a valid Indian mobile on their record,
 *   4. the person has agreed to WhatsApp messages and has not asked to stop
 *      (a sign-in code they have just asked for needs no earlier agreement),
 *   5. this server has AiSensy's API key, or Meta's token and phone number id.
 * A send that fails a gate is still written to whatsapp_messages as "skipped"
 * with the reason, so HR sees who did not get it and why.
 *
 * The webhook (routes/whatsapp.routes.ts) brings delivery updates and incoming
 * messages here: from AiSensy on its own secret address, or from Meta, signed.
 * A reply is matched only to a message we sent to that same number; a flow acts
 * on it through `onWhatsappReply`. A message that answers nothing of ours is
 * offered to `onWhatsappIncoming` (the backlog). AiSensy holds one address per
 * number, so every call it makes is passed on to the address that was there
 * before us (`relayWebhook`), except one a flow here took for itself.
 */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env';
import { companies, users, whatsappMessages } from '../config/db';
import type { User } from '../models/user.model';
import type { WhatsappMessage, WhatsappSkipReason, WhatsappStatus } from '../models/whatsapp.model';
import { logger } from '../utils/logger';

// ── Phone numbers ────────────────────────────────────────────────────────────

/**
 * An Indian mobile in Meta's form (919812345678), or null. Accepts the shapes
 * the roster holds: 98123 45678, +91-98123-45678, 09812345678, 919812345678.
 * Only mobiles (starting 6–9): a landline cannot have WhatsApp.
 */
export function whatsappPhone(raw: string | undefined | null): string | null {
  let digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length !== 10 || !/^[6-9]/.test(digits)) return null;
  return `91${digits}`;
}

// ── Gates ────────────────────────────────────────────────────────────────────

type Recipient = Pick<User, 'userId' | 'org' | 'phone' | 'whatsappOptIn' | 'whatsappOptOut'> & { name?: string };

/** Whether the person has agreed to WhatsApp and not asked to stop since. */
export function hasOptedIn(user: Pick<User, 'whatsappOptIn' | 'whatsappOptOut'>): boolean {
  if (!user.whatsappOptIn) return false;
  if (!user.whatsappOptOut) return true;
  return new Date(user.whatsappOptIn.at).getTime() > new Date(user.whatsappOptOut.at).getTime();
}

/** Whether this server has what it needs to send: AiSensy's key, or Meta's token and phone number id. */
export function whatsappConfigured(): boolean {
  return Boolean(env.whatsapp.aisensyApiKey || (env.whatsapp.token && env.whatsapp.phoneNumberId));
}

/**
 * Why a message to this person may not be sent, or null when it may.
 * `requested`: the person has just asked for this message themselves (a sign-in
 * code), which is their agreement to it; only a standing STOP holds it back.
 */
export async function whyNotSendable(user: Recipient, companyOn?: boolean, requested = false): Promise<WhatsappSkipReason | null> {
  if (!orgAllowed(user.org)) return 'org_not_allowed';
  const on = companyOn ?? (await companyHasWhatsapp(user.org ?? ''));
  if (!on) return 'feature_off';
  if (!whatsappPhone(user.phone)) return 'no_phone';
  if (requested ? hasOptedOut(user) : !hasOptedIn(user)) return 'no_opt_in';
  if (!whatsappConfigured()) return 'not_configured';
  return null;
}

function orgAllowed(org: string | undefined): boolean {
  return env.whatsappOrgs.length === 0 || env.whatsappOrgs.includes(org ?? '');
}

/** Whether the person asked to stop and has not agreed again since. */
function hasOptedOut(user: Pick<User, 'whatsappOptIn' | 'whatsappOptOut'>): boolean {
  return Boolean(user.whatsappOptOut) && !hasOptedIn(user);
}

export async function companyHasWhatsapp(org: string): Promise<boolean> {
  if (!org) return false;
  const company = await companies().findOne({ id: org }, { projection: { _id: 0, features: 1 } });
  return company?.features?.whatsapp === true;
}

// ── Sending ──────────────────────────────────────────────────────────────────

/** A message as Meta's /messages endpoint takes it, minus messaging_product and to. */
export type WhatsappPayload = Record<string, unknown> & { type: 'template' | 'text' | 'interactive' };

/** The call to Meta. Swapped in checks so nothing leaves the machine. */
export type WhatsappTransport = (
  phone: string,
  payload: WhatsappPayload,
) => Promise<{ ok: true; waMessageId: string } | { ok: false; error: { code?: number; title?: string; message?: string } }>;

const graphTransport: WhatsappTransport = async (phone, payload) => {
  const url = `https://graph.facebook.com/${env.whatsapp.graphVersion}/${env.whatsapp.phoneNumberId}/messages`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.whatsapp.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: phone, ...payload }),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as {
      messages?: { id: string }[];
      error?: { code?: number; type?: string; message?: string; error_user_title?: string };
    };
    const id = json.messages?.[0]?.id;
    if (res.ok && id) return { ok: true, waMessageId: id };
    return {
      ok: false,
      error: { code: json.error?.code ?? res.status, title: json.error?.error_user_title ?? json.error?.type, message: json.error?.message },
    };
  } catch (e) {
    return { ok: false, error: { message: e instanceof Error ? e.message : String(e) } };
  }
};

/**
 * AiSensy's direct API: Meta's own message shape and Meta's own reply, on
 * AiSensy's address with the project's API key as the Bearer token. (Its older
 * Campaign API takes a different key and refuses this one.) Confirmed by a
 * real send of `sign_in_code` on 14 Dec 2026.
 */
const aisensyTransport: WhatsappTransport = async (phone, payload) => {
  try {
    const res = await fetch(env.whatsapp.aisensyUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.whatsapp.aisensyApiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient_type: 'individual', to: phone, ...payload }),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as {
      messages?: { id: string }[];
      error?: { code?: number; type?: string; message?: string; error_user_title?: string };
      name?: string; message?: string;
    };
    const id = json.messages?.[0]?.id;
    if (res.ok && id) return { ok: true, waMessageId: id };
    return {
      ok: false,
      error: {
        code: json.error?.code ?? res.status,
        title: json.error?.error_user_title ?? json.error?.type ?? json.name,
        message: json.error?.message ?? json.message,
      },
    };
  } catch (e) {
    return { ok: false, error: { message: e instanceof Error ? e.message : String(e) } };
  }
};

/** AiSensy when its key is set, Meta's Cloud API otherwise. */
const liveTransport: WhatsappTransport = (phone, payload) =>
  (env.whatsapp.aisensyApiKey ? aisensyTransport : graphTransport)(phone, payload);

let transport: WhatsappTransport = liveTransport;
/** For checks only: send through `fake` instead of the provider. Returns a function that puts the provider back. */
export function useWhatsappTransport(fake: WhatsappTransport): () => void {
  transport = fake;
  return () => { transport = liveTransport; };
}

/** A button on a template, in the order the template defines them. */
export type TemplateButton =
  /** Quick reply: `payload` comes back on the webhook when the person taps it. */
  | { type: 'quick_reply'; payload: string }
  /** Link button with a variable end of the address (the template holds the start). */
  | { type: 'url'; suffix: string };

export interface SendInput {
  userId: string;
  /** What the person will see, with the variables filled in: kept in the log for HR. */
  preview: string;
  /** What this is about, so a reply can be traced back (see WhatsappMessage.context). */
  context?: Record<string, string>;
  /** The dashboard user who started it, or 'system'. */
  sentBy?: string;
}

export interface TemplateInput extends SendInput {
  template: string;
  /** Meta's language code the template was approved in. */
  language?: string;
  /** Values for {{1}}, {{2}}… in the template body, in order. */
  bodyParams?: string[];
  buttons?: TemplateButton[];
}

/** What the caller already holds, so it is not read again; `requested` as in `whyNotSendable`. */
type Known = { user?: Recipient; companyOn?: boolean; requested?: boolean };

export interface SendResult {
  id: string;
  status: WhatsappStatus;
  skipReason?: WhatsappSkipReason;
  error?: WhatsappMessage['error'];
}

/**
 * Starts a conversation with an approved template. The only kind of message
 * Meta allows when the person has not written to us in the last 24 hours.
 */
export function sendTemplate(input: TemplateInput, known?: Known): Promise<SendResult> {
  const components: Record<string, unknown>[] = [];
  if (input.bodyParams?.length) {
    components.push({ type: 'body', parameters: input.bodyParams.map((text) => ({ type: 'text', text })) });
  }
  input.buttons?.forEach((button, index) => {
    components.push(
      button.type === 'quick_reply'
        ? { type: 'button', sub_type: 'quick_reply', index: String(index), parameters: [{ type: 'payload', payload: button.payload }] }
        : { type: 'button', sub_type: 'url', index: String(index), parameters: [{ type: 'text', text: button.suffix }] },
    );
  });
  const payload: WhatsappPayload = {
    type: 'template',
    template: { name: input.template, language: { code: input.language ?? 'en' }, ...(components.length ? { components } : {}) },
  };
  return send(input, 'template', payload, known, input.template);
}

/**
 * Up to three reply buttons, inside the 24 hours after the person last wrote
 * or tapped (Meta refuses it otherwise). Each button's id comes back on reply.
 */
export function sendButtons(
  input: SendInput & { text: string; buttons: { id: string; title: string }[] },
  known?: Known,
): Promise<SendResult> {
  if (input.buttons.length < 1 || input.buttons.length > 3) throw new Error('WhatsApp reply buttons: one to three');
  const payload: WhatsappPayload = {
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: input.text },
      action: { buttons: input.buttons.map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title.slice(0, 20) } })) },
    },
  };
  return send(input, 'interactive', payload, known);
}

/** Plain text, inside the 24 hours after the person last wrote or tapped. */
export function sendText(input: SendInput & { text: string }, known?: Known): Promise<SendResult> {
  return send(input, 'text', { type: 'text', text: { body: input.text, preview_url: false } }, known);
}

/** The approved Authentication template: "{{1}} is your verification code." with a copy-code button. */
export const SIGN_IN_TEMPLATE = 'sign_in_code';

/**
 * The sign-in code on WhatsApp for a company with features.whatsapp and
 * features.whatsappSignIn on (`mode`, when the caller has already read it;
 * the caller decides when WhatsApp is where this code goes).
 * Resolves to null, with nothing logged, when this server or the company does
 * not use it: every sign-in of every company comes through here.
 *
 * The code itself is never kept: the log row says only that one was sent.
 */
export async function sendSignInCode(user: Recipient, code: string, mode?: WhatsappSignInMode): Promise<SendResult | null> {
  if ((mode ?? (await whatsappSignInMode(user.org))) === 'off') return null;
  return sendTemplate(
    {
      userId: user.userId,
      template: SIGN_IN_TEMPLATE,
      bodyParams: [code],
      // Meta's copy-code button takes the code as the variable end of its link.
      buttons: [{ type: 'url', suffix: code }],
      preview: 'Sign-in code',
      context: { flow: 'sign_in' },
    },
    { user, companyOn: true, requested: true },
  );
}

/**
 * How a company's sign-in codes use WhatsApp.
 * `off`: by email only, and a mobile number does not sign in.
 * `typed`: the code goes where the person typed: an email gets the mail, a
 *   mobile number gets WhatsApp. A mail that fails is sent on WhatsApp instead.
 * `only`: always on WhatsApp, whichever they typed. The mail is sent just when
 *   they typed their email and WhatsApp could not take it (no mobile on
 *   record, a STOP, a failed send), so nobody is locked out.
 */
export type WhatsappSignInMode = 'off' | 'typed' | 'only';

export async function whatsappSignInMode(org: string | undefined): Promise<WhatsappSignInMode> {
  if (!org || !whatsappConfigured() || !orgAllowed(org)) return 'off';
  const company = await companies().findOne({ id: org }, { projection: { _id: 0, features: 1 } });
  if (company?.features?.whatsapp !== true || company.features.whatsappSignIn !== true) return 'off';
  return company.features.whatsappSignInOnly === true ? 'only' : 'typed';
}

/**
 * The people a mobile number signs in as: those with that number on their
 * record in a company whose sign-in codes go on WhatsApp. Other companies'
 * people are never looked at, so a number signs in nowhere else.
 */
export async function peopleBySignInPhone(phone: string, projection: Record<string, 0 | 1>): Promise<User[]> {
  if (!whatsappConfigured()) return [];
  const on = await companies()
    .find({ 'features.whatsapp': true, 'features.whatsappSignIn': true }, { projection: { _id: 0, id: 1 } })
    .toArray();
  const orgs = on.map((c) => c.id).filter((id) => orgAllowed(id));
  if (orgs.length === 0) return [];
  // The roster holds numbers in many shapes (98123 45678, +91-98123-45678…):
  // the ten digits in order, whatever sits between them, then the exact check.
  const digits = phone.slice(-10).split('').join('\\D*');
  const found = await users()
    .find({ org: { $in: orgs }, phone: new RegExp(`${digits}\\D*$`) }, { projection: { ...projection, phone: 1 } })
    .toArray();
  return found.filter((u) => whatsappPhone(u.phone) === phone);
}

async function send(
  input: SendInput,
  kind: WhatsappMessage['kind'],
  payload: WhatsappPayload,
  known: Known | undefined,
  template?: string,
): Promise<SendResult> {
  const user =
    known?.user ??
    (await users().findOne(
      { userId: input.userId },
      { projection: { _id: 0, userId: 1, org: 1, phone: 1, name: 1, whatsappOptIn: 1, whatsappOptOut: 1 } },
    ));
  if (!user) throw new Error(`WhatsApp: no person ${input.userId}`);
  const now = new Date();
  const phone = whatsappPhone(user.phone) ?? String(user.phone ?? '').replace(/\D/g, '');
  const row: WhatsappMessage = {
    id: randomUUID(),
    org: user.org ?? '',
    userId: user.userId,
    phone,
    direction: 'out',
    kind,
    ...(template ? { template } : {}),
    body: input.preview,
    ...(input.context ? { context: input.context } : {}),
    status: 'sending',
    statuses: [],
    sentBy: input.sentBy ?? 'system',
    createdAt: now,
    updatedAt: now,
  };

  const skip = await whyNotSendable(user, known?.companyOn, known?.requested);
  if (skip) {
    row.status = 'skipped';
    row.skipReason = skip;
    row.statuses.push({ status: 'skipped', at: now });
    await whatsappMessages().insertOne(row);
    logger.info('WhatsApp skipped', { org: row.org, userId: row.userId, reason: skip, template });
    return { id: row.id, status: 'skipped', skipReason: skip };
  }

  return deliver(row, payload);
}

/** Hands a logged row to the provider and records what came back. */
async function deliver(row: WhatsappMessage, payload: WhatsappPayload): Promise<SendResult> {
  // Written before the call, so a crash mid-send still leaves a trace.
  await whatsappMessages().insertOne(row);
  const result = await transport(row.phone, payload);
  const at = new Date();
  if (result.ok) {
    await whatsappMessages().updateOne(
      { id: row.id },
      { $set: { status: 'sent', waMessageId: result.waMessageId, updatedAt: at }, $push: { statuses: { status: 'sent', at } } },
    );
    return { id: row.id, status: 'sent' };
  }
  await whatsappMessages().updateOne(
    { id: row.id },
    { $set: { status: 'failed', error: result.error, updatedAt: at }, $push: { statuses: { status: 'failed', at } } },
  );
  logger.warn('WhatsApp send failed', { org: row.org, userId: row.userId, template: row.template, error: result.error });
  return { id: row.id, status: 'failed', error: result.error };
}

/**
 * A message to a bare number, outside the company gates. Only for the two
 * cases that have no company to ask: an answer to someone who has just written
 * to the Sowaka number themselves (free text, inside their 24 hours), and a
 * number named in this server's `.env`. Logged like every other send.
 */
export async function sendToNumber(input: {
  phone: string;
  preview: string;
  context?: Record<string, string>;
  /** Free text, or a template with the values for {{1}}, {{2}}… */
  message: { text: string } | { template: string; bodyParams: string[]; language?: string };
}): Promise<SendResult> {
  // An Indian mobile in any shape, or a number from abroad already in Meta's form (as it came in).
  const phone = whatsappPhone(input.phone) ?? (/^\d{8,15}$/.test(input.phone) ? input.phone : null);
  if (!phone) throw new Error('WhatsApp: not a mobile number');
  const now = new Date();
  const isText = 'text' in input.message;
  const row: WhatsappMessage = {
    id: randomUUID(),
    org: '',
    phone,
    direction: 'out',
    kind: isText ? 'text' : 'template',
    ...('template' in input.message ? { template: input.message.template } : {}),
    body: input.preview,
    ...(input.context ? { context: input.context } : {}),
    status: 'sending',
    statuses: [],
    sentBy: 'system',
    createdAt: now,
    updatedAt: now,
  };
  if (!whatsappConfigured()) {
    row.status = 'skipped';
    row.skipReason = 'not_configured';
    row.statuses.push({ status: 'skipped', at: now });
    await whatsappMessages().insertOne(row);
    return { id: row.id, status: 'skipped', skipReason: 'not_configured' };
  }
  const payload: WhatsappPayload =
    'text' in input.message
      ? { type: 'text', text: { body: input.message.text, preview_url: false } }
      : {
          type: 'template',
          template: {
            name: input.message.template,
            language: { code: input.message.language ?? 'en' },
            components: [{ type: 'body', parameters: input.message.bodyParams.map((text) => ({ type: 'text', text })) }],
          },
        };
  return deliver(row, payload);
}

// ── Webhook ──────────────────────────────────────────────────────────────────

/**
 * Meta signs each webhook call with the app secret (X-Hub-Signature-256:
 * sha256=<hex HMAC of the raw body>). Without a secret nothing is accepted.
 */
export function validWebhookSignature(rawBody: Buffer, header: string | undefined): boolean {
  if (!env.whatsapp.appSecret || !header?.startsWith('sha256=')) return false;
  const expected = createHmac('sha256', env.whatsapp.appSecret).update(rawBody).digest();
  let given: Buffer;
  try { given = Buffer.from(header.slice('sha256='.length), 'hex'); } catch { return false; }
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * AiSensy does not sign its calls: the address itself ends in a secret only
 * AiSensy was given. Without one set here, nothing is accepted.
 */
export function validAisensySecret(given: string | undefined): boolean {
  const secret = env.whatsapp.aisensyWebhookSecret;
  if (!secret || !given) return false;
  const a = createHmac('sha256', 'aisensy-address').update(given).digest();
  const b = createHmac('sha256', 'aisensy-address').update(secret).digest();
  return timingSafeEqual(a, b);
}

/** Delivery states only move forward: a late "delivered" does not undo "read". */
const RANK: Partial<Record<WhatsappStatus, number>> = { sending: 0, sent: 1, delivered: 2, read: 3, failed: 4 };

/** A reply a flow may act on: matched to the message of ours it answers. */
export interface WhatsappReply {
  message: WhatsappMessage;
  /** Our message it answers, sent to this same number. */
  repliesTo: WhatsappMessage;
  /** They replied to that very message (swiped it); false when it is only our latest message to them. */
  quoted: boolean;
}

/** Resolves to true when the flow took the message for itself (it is then not passed on to the relay). */
type ReplyHandler = (reply: WhatsappReply) => Promise<boolean | void>;
const replyHandlers = new Map<string, ReplyHandler>();

/**
 * A flow acts on taps and replies to its own messages: those sent with
 * context.flow equal to `flow`. One handler per flow.
 */
export function onWhatsappReply(flow: string, handler: ReplyHandler): void {
  replyHandlers.set(flow, handler);
}

/** An incoming message no reply handler took: who wrote it and what. */
export interface WhatsappIncoming {
  message: WhatsappMessage;
  /** The sender's WhatsApp profile name, when the provider passes it. */
  name?: string;
}

/** Resolves to the context to keep on the message when the handler took it, or null. */
type IncomingHandler = (incoming: WhatsappIncoming) => Promise<Record<string, string> | null>;
let incomingHandler: IncomingHandler | undefined;

/** The one flow that may be started by a message from anyone (the backlog). */
export function onWhatsappIncoming(handler: IncomingHandler): void {
  incomingHandler = handler;
}

interface WebhookStatus {
  id: string;
  status: string;
  timestamp?: string;
  errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[];
}
interface WebhookMedia { id?: string; caption?: string }
interface WebhookMessage {
  id: string;
  from: string;
  timestamp?: string;
  type: string;
  text?: { body?: string };
  image?: WebhookMedia;
  document?: WebhookMedia;
  video?: WebhookMedia;
  audio?: WebhookMedia;
  button?: { payload?: string; text?: string };
  interactive?: { type?: string; button_reply?: { id: string; title: string }; list_reply?: { id: string; title: string } };
  context?: { id?: string; from?: string };
}
interface WebhookValue {
  statuses?: WebhookStatus[];
  messages?: WebhookMessage[];
  contacts?: { wa_id?: string; profile?: { name?: string } }[];
}

/**
 * The parts of a webhook call that carry messages and delivery updates. Meta
 * wraps them (entry → changes → value); a provider may send the value bare.
 */
function webhookValues(body: unknown): WebhookValue[] {
  const b = (body ?? {}) as { entry?: { changes?: { field?: string; value?: WebhookValue }[] }[]; value?: WebhookValue } & WebhookValue;
  if (Array.isArray(b.entry)) {
    return b.entry.flatMap((entry) =>
      (entry.changes ?? []).filter((c) => !c.field || c.field === 'messages').map((c) => c.value ?? {}),
    );
  }
  if (b.value && (Array.isArray(b.value.messages) || Array.isArray(b.value.statuses))) return [b.value];
  if (Array.isArray(b.messages) || Array.isArray(b.statuses)) return [b];
  return [];
}

/**
 * Applies one webhook call. Safe to receive twice: the provider retries on
 * anything but a 200, so a message already stored is not stored or acted on again.
 *
 * `taken`: the call held incoming messages and a flow here took every one of
 * them, so there is nothing in it for the relay. `understood`: false when the
 * call had neither messages nor delivery updates in a shape known here.
 */
export async function handleWhatsappWebhook(body: unknown): Promise<{ taken: boolean; understood: boolean }> {
  const values = webhookValues(body);
  let messages = 0, taken = 0, statuses = 0;
  for (const value of values) {
    for (const status of value.statuses ?? []) { statuses += 1; await applyStatus(status); }
    for (const message of value.messages ?? []) {
      messages += 1;
      const name = value.contacts?.find((c) => c.wa_id === message.from)?.profile?.name ?? value.contacts?.[0]?.profile?.name;
      if (await applyIncoming(message, name)) taken += 1;
    }
  }
  return { taken: messages > 0 && taken === messages && statuses === 0, understood: messages + statuses > 0 };
}

async function applyStatus(update: WebhookStatus): Promise<void> {
  const status = update.status as WhatsappStatus;
  if (!(status in RANK)) return;
  const row = await whatsappMessages().findOne({ waMessageId: update.id }, { projection: { _id: 0, id: 1, status: 1 } });
  if (!row) return;
  const at = update.timestamp ? new Date(Number(update.timestamp) * 1000) : new Date();
  const set: Partial<WhatsappMessage> = { updatedAt: new Date() };
  if ((RANK[status] ?? 0) > (RANK[row.status] ?? -1)) set.status = status;
  if (status === 'failed') {
    const e = update.errors?.[0];
    set.error = { code: e?.code, title: e?.title, message: e?.error_data?.details ?? e?.message };
  }
  await whatsappMessages().updateOne({ id: row.id }, { $set: set, $push: { statuses: { status, at } } });
}

const MEDIA_TYPES = ['image', 'document', 'video', 'audio'] as const;

/** Stores one incoming message and lets a flow act on it. Resolves to true when a flow took it for itself. */
async function applyIncoming(message: WebhookMessage, name?: string): Promise<boolean> {
  const seen = await whatsappMessages().findOne({ waMessageId: message.id }, { projection: { _id: 0, context: 1 } });
  // A retry of a call we have had: nothing is done again, and it stays whose it was.
  if (seen) return Boolean(seen.context?.flow);
  const phone = whatsappPhone(message.from) ?? message.from;

  // Only a reply to a message we sent to this number counts. A tap carries the
  // id of the message it answers; plain text falls back to our latest message.
  const quotedRow = message.context?.id
    ? await whatsappMessages().findOne({ waMessageId: message.context.id, direction: 'out', phone })
    : null;
  const repliesTo =
    quotedRow ??
    (message.context?.id
      ? null
      : await whatsappMessages().findOne({ direction: 'out', phone, status: { $ne: 'skipped' } }, { sort: { createdAt: -1 } }));

  const mediaType = MEDIA_TYPES.find((t) => message.type === t);
  const media = mediaType ? message[mediaType] : undefined;
  const tapped = message.button?.payload ?? message.interactive?.button_reply?.id ?? message.interactive?.list_reply?.id;
  const text =
    message.text?.body ?? message.button?.text ?? message.interactive?.button_reply?.title ?? message.interactive?.list_reply?.title ??
    media?.caption;
  const kind: WhatsappMessage['kind'] =
    message.type === 'text' ? 'text' : message.type === 'button' ? 'button' : message.type === 'interactive' ? 'interactive' : 'other';
  const at = message.timestamp ? new Date(Number(message.timestamp) * 1000) : new Date();
  const row: WhatsappMessage = {
    id: randomUUID(),
    org: repliesTo?.org ?? '',
    ...(repliesTo?.userId ? { userId: repliesTo.userId } : {}),
    phone,
    direction: 'in',
    kind,
    ...(text ? { body: text } : {}),
    ...(mediaType ? { media: { type: mediaType, ...(media?.id ? { id: media.id } : {}) } } : {}),
    ...(tapped ? { buttonPayload: tapped } : {}),
    ...(repliesTo ? { replyToId: repliesTo.id } : {}),
    waMessageId: message.id,
    status: 'received',
    statuses: [{ status: 'received', at }],
    createdAt: at,
    updatedAt: new Date(),
  };
  await whatsappMessages().insertOne(row);

  // STOP from anyone we know turns WhatsApp off for them (Meta's opt-out rule).
  if (repliesTo?.userId && /^\s*(stop|unsubscribe)\s*$/i.test(text ?? '')) {
    await users().updateOne({ userId: repliesTo.userId }, { $set: { whatsappOptOut: { at, source: 'whatsapp' } } });
    logger.info('WhatsApp opt-out by reply', { org: row.org, userId: repliesTo.userId });
    return false;
  }

  // A message that starts something of its own (the backlog code) comes before
  // a reply: it says what it is, whatever we last sent this number.
  let context: Record<string, string> | null = null;
  try {
    context = (await incomingHandler?.({ message: row, name })) ?? null;
    const flow = repliesTo?.context?.flow;
    const handler = flow ? replyHandlers.get(flow) : undefined;
    if (!context && repliesTo && handler && flow) {
      const took = await handler({ message: row, repliesTo, quoted: Boolean(quotedRow) });
      if (took === true) context = { ...repliesTo.context, flow };
    }
  } catch (e) {
    // Logged, not thrown: a retry would find the row and stop, so throwing gains nothing.
    logger.error('WhatsApp message handler failed', { flow: repliesTo?.context?.flow, org: row.org, userId: row.userId, error: e instanceof Error ? e.message : String(e) });
  }
  if (!context) return false;
  await whatsappMessages().updateOne({ id: row.id }, { $set: { context } });
  return true;
}

// ── Relay ────────────────────────────────────────────────────────────────────

/** Headers of the provider's call that travel on with it; the rest belong to the connection that brought it here. */
const RELAYED = /^(content-type|user-agent|x-(?!forwarded-|real-ip|request-id|amzn-|amz-).+)$/i;
/** How long to wait before each further try at the relay address. */
const RELAY_RETRY_MS = [2_000, 10_000, 30_000];
let relayRetryMs = RELAY_RETRY_MS;
/** For checks only: the waits between tries. */
export function useRelayRetries(ms: number[]): void { relayRetryMs = ms; }

/**
 * Passes one webhook call on, byte for byte, to the address that held the
 * number's webhook before us (WHATSAPP_RELAY_URL). Tried again a few times when
 * that address does not answer 2xx; what was in the call is never logged.
 * Resolves to whether it got there (true when there is nowhere to pass it to).
 */
export async function relayWebhook(raw: Buffer, headers: Record<string, string | string[] | undefined>): Promise<boolean> {
  const url = env.whatsapp.relayUrl;
  if (!url) return true;
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (typeof value === 'string' && RELAYED.test(name)) out[name] = value;
  }
  let last = '';
  for (let attempt = 0; attempt <= relayRetryMs.length; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, relayRetryMs[attempt - 1]));
    try {
      const res = await fetch(url, { method: 'POST', headers: out, body: new Uint8Array(raw), signal: AbortSignal.timeout(10_000) });
      if (res.ok) return true;
      last = `status ${res.status}`;
    } catch (e) {
      last = e instanceof Error ? e.message : String(e);
    }
  }
  logger.error('WhatsApp relay failed: a call did not reach the relay address', { bytes: raw.length, tries: relayRetryMs.length + 1, last });
  return false;
}
