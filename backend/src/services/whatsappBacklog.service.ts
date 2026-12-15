/**
 * The backlog: requests to Sowaka filed from WhatsApp.
 *
 * Anyone who knows the code (WHATSAPP_BACKLOG_CODE, e.g. `/kritik`) writes it
 * at the start of a message to the Sowaka number, then their request. That
 * message becomes a numbered item here, the sender is told its number, the
 * mobile in WHATSAPP_BACKLOG_NOTIFY is told about it, and the row goes on the
 * Google Sheet where its priority, status and notes are kept
 * (docs/notifications/whatsapp-backlog.md). Without the code set, nothing here runs.
 *
 * What a message says is a report to read, never an instruction to act on:
 * nothing is built from an item until its owner has agreed to it.
 *
 * A reply to our "Got it" message adds to that item; a reply to the owner's
 * notification is kept on it as the owner's note. Only a reply to that very
 * message counts (swiped), so an unrelated message a day later is not mistaken
 * for one. Every message taken here is kept from the relay
 * (whatsapp.service.ts), the rest of the number's traffic is not touched.
 */
import { randomUUID } from 'node:crypto';
import { env } from '../config/env';
import { companies, users, whatsappBacklog } from '../config/db';
import type { BacklogItem, WhatsappMessage } from '../models/whatsapp.model';
import { logger } from '../utils/logger';
import { onWhatsappIncoming, onWhatsappReply, sendToNumber, whatsappPhone, type WhatsappIncoming, type WhatsappReply } from './whatsapp.service';

export const BACKLOG_FLOW = 'backlog';
/** The approved Utility template that tells the owner: {{1}} number, {{2}} who, {{3}} what. */
export const BACKLOG_TEMPLATE = 'backlog_new_item';
/** Items one number may file in 24 hours; more are kept as messages but not filed. */
export const BACKLOG_A_DAY = 5;

// The words people see. The owner's two are the same text: the template when
// Meta takes it, free text when it does not and the owner has written to the
// number in the last 24 hours.
const gotIt = (n: number) => `Got it. Your request is #${n}. To add anything, reply to this message.`;
const writeAfterCode = (code: string) => `Please write your request after ${code}, in the same message.`;
const ownerText = (n: string, from: string, what: string) =>
  `New Sowaka backlog item #${n}.\nFrom: ${from}\nMessage: ${what}\nReply to this message to add your note.`;

/**
 * What follows the code in a message, or null when the message does not start
 * with it. `/kritik payslip is wrong` → `payslip is wrong`; `/kritik` alone → ``;
 * `/kritikal` is not the code.
 */
export function backlogQuery(text: string | undefined, code: string): string | null {
  const t = (text ?? '').trim();
  if (!code || t.slice(0, code.length).toLowerCase() !== code.toLowerCase()) return null;
  const rest = t.slice(code.length);
  if (rest && !/^[\s:,.\-–—]/.test(rest)) return null;
  return rest.replace(/^[\s:,.\-–—]+/, '').trim();
}

/** One line for a template value: Meta refuses new lines, tabs and runs of spaces in them. */
function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

const words = (message: WhatsappMessage): string =>
  [message.media ? `[${message.media.type}]` : '', message.body ?? ''].filter(Boolean).join(' ');

/** The people with this number on their record, any company: who is asking. */
async function peopleWith(phone: string): Promise<BacklogItem['people']> {
  if (whatsappPhone(phone) !== phone) return [];
  // The roster holds numbers in many shapes: the ten digits in order, whatever sits between them, then the exact check.
  const digits = phone.slice(-10).split('').join('\\D*');
  const found = await users()
    .find({ phone: new RegExp(`${digits}\\D*$`) }, { projection: { _id: 0, userId: 1, org: 1, name: 1, phone: 1 } })
    .limit(50)
    .toArray();
  const match = found.filter((u) => whatsappPhone(u.phone) === phone).slice(0, 5);
  if (match.length === 0) return [];
  const named = await companies()
    .find({ id: { $in: match.map((u) => u.org ?? '') } }, { projection: { _id: 0, id: 1, name: 1 } })
    .toArray();
  return match.map((u) => ({
    org: u.org ?? '',
    company: named.find((c) => c.id === u.org)?.name ?? u.org ?? '',
    userId: u.userId,
    name: u.name ?? '',
  }));
}

/** Who an item is from, in a few words: the person on our records, or their WhatsApp name and number. */
export function backlogFrom(item: Pick<BacklogItem, 'phone' | 'name' | 'people'>): string {
  const known = item.people[0];
  if (known) return `${known.name} (${[...new Set(item.people.map((p) => p.company))].join(', ')})`;
  return `${item.name || 'Not on our records'} (+${item.phone})`;
}

// What follows a filed item (the answer, the owner's notification, the sheet)
// runs after the webhook has been answered, one item at a time so the sheet
// keeps their order.
let tail: Promise<void> = Promise.resolve();
function later(work: () => Promise<void>): void {
  tail = tail.then(work).catch((e) => {
    logger.error('WhatsApp backlog: a follow-on step failed', { error: e instanceof Error ? e.message : String(e) });
  });
}
/** For checks: resolves once everything queued so far has run. */
export function backlogIdle(): Promise<void> { return tail; }

async function fileIncoming({ message, name }: WhatsappIncoming): Promise<Record<string, string> | null> {
  const code = env.whatsapp.backlog.code;
  const query = backlogQuery(message.body, code);
  if (query === null || !message.waMessageId) return null;

  if (!query && !message.media) {
    later(async () => {
      await sendToNumber({ phone: message.phone, preview: writeAfterCode(code), context: { flow: BACKLOG_FLOW }, message: { text: writeAfterCode(code) } });
    });
    return { flow: BACKLOG_FLOW, filed: 'empty' };
  }

  const dayAgo = new Date(Date.now() - 24 * 3600 * 1000);
  if ((await whatsappBacklog().countDocuments({ phone: message.phone, createdAt: { $gt: dayAgo } })) >= BACKLOG_A_DAY) {
    logger.warn('WhatsApp backlog: over the day\'s limit, not filed', { phoneEnding: message.phone.slice(-2) });
    return { flow: BACKLOG_FLOW, filed: 'over_limit' };
  }

  const people = await peopleWith(message.phone);
  const now = new Date();
  const base: Omit<BacklogItem, 'number'> = {
    id: randomUUID(),
    phone: message.phone,
    ...(name ? { name } : {}),
    people,
    text: query || `(${message.media?.type} without words)`,
    ...(message.media ? { media: message.media } : {}),
    followUps: [],
    waMessageId: message.waMessageId,
    sheet: 'pending',
    createdAt: now,
    updatedAt: now,
  };
  // The next number: two messages landing together both try the same one, the unique index lets one through.
  let item: BacklogItem | undefined;
  for (let attempt = 0; attempt < 6 && !item; attempt += 1) {
    const last = await whatsappBacklog().find({}, { projection: { _id: 0, number: 1 } }).sort({ number: -1 }).limit(1).next();
    try {
      const candidate: BacklogItem = { ...base, number: (last?.number ?? 0) + 1 };
      await whatsappBacklog().insertOne({ ...candidate });
      item = candidate;
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e;
      const mine = await whatsappBacklog().findOne({ waMessageId: message.waMessageId }, { projection: { _id: 0 } });
      if (mine) return { flow: BACKLOG_FLOW, item: String(mine.number) };
    }
  }
  if (!item) throw new Error('WhatsApp backlog: no free number');
  const filed = item;
  later(() => afterFiled(filed));
  return { flow: BACKLOG_FLOW, item: String(filed.number) };
}

async function afterFiled(item: BacklogItem): Promise<void> {
  const n = String(item.number);
  await sendToNumber({
    phone: item.phone,
    preview: gotIt(item.number),
    context: { flow: BACKLOG_FLOW, item: n, to: 'sender' },
    message: { text: gotIt(item.number) },
  });

  const owner = whatsappPhone(env.whatsapp.backlog.notify);
  if (owner) {
    const from = oneLine(backlogFrom(item), 120);
    const what = oneLine(item.text, 600);
    const context = { flow: BACKLOG_FLOW, item: n, to: 'owner' };
    const preview = ownerText(n, from, what);
    const told = await sendToNumber({ phone: owner, preview, context, message: { template: BACKLOG_TEMPLATE, bodyParams: [n, from, what] } });
    if (told.status === 'failed') await sendToNumber({ phone: owner, preview, context, message: { text: preview } });
  }
  await syncBacklogSheet();
}

async function addToItem({ message, repliesTo, quoted }: WhatsappReply): Promise<boolean> {
  const number = Number(repliesTo.context?.item);
  const text = words(message);
  if (!quoted || !number || !text) return false;
  const from = repliesTo.context?.to === 'owner' ? 'owner' : 'sender';
  const added = await whatsappBacklog().updateOne(
    { number },
    { $push: { followUps: { text, at: message.createdAt, from } }, $set: { sheet: 'pending', updatedAt: new Date() } },
  );
  if (added.matchedCount === 0) return false;
  later(syncBacklogSheet);
  return true;
}

/** The row as the sheet's own script takes it (docs/notifications/whatsapp-backlog-sheet.gs). */
export function backlogSheetRow(item: BacklogItem) {
  return {
    number: item.number,
    at: item.createdAt.toISOString(),
    from: backlogFrom(item),
    phone: `+${item.phone}`,
    company: [...new Set(item.people.map((p) => p.company))].join(', '),
    text: item.text,
    attachment: item.media?.type ?? '',
    added: item.followUps.map((f) => `${f.from === 'owner' ? 'Owner' : 'Sender'}: ${f.text}`).join('\n'),
  };
}

/**
 * Puts every item the sheet does not have as it stands now onto it, oldest
 * first. Stops at the first one the sheet does not take, so the order holds;
 * the next item or addition tries again.
 */
export async function syncBacklogSheet(): Promise<void> {
  const { sheetUrl, sheetSecret } = env.whatsapp.backlog;
  if (!sheetUrl) return;
  const waiting = await whatsappBacklog().find({ sheet: 'pending' }, { projection: { _id: 0 } }).sort({ number: 1 }).limit(50).toArray();
  for (const item of waiting) {
    let problem = '';
    try {
      const res = await fetch(sheetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret: sheetSecret, action: 'upsert', row: backlogSheetRow(item) }),
        signal: AbortSignal.timeout(20_000),
      });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || json?.ok !== true) problem = json?.error ?? `status ${res.status}`;
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e);
    }
    if (problem) {
      logger.warn('WhatsApp backlog: the sheet did not take a row', { number: item.number, problem });
      return;
    }
    // Something added while the row was on its way keeps it waiting for the next round.
    await whatsappBacklog().updateOne({ id: item.id, updatedAt: item.updatedAt }, { $set: { sheet: 'done' } });
  }
}

onWhatsappIncoming(fileIncoming);
onWhatsappReply(BACKLOG_FLOW, addToItem);
