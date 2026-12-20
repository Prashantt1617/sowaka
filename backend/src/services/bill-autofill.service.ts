/**
 * Bills fill the claim form (features.billAutofill, 20 Dec 2026).
 *
 * In the app the person picks their bills first; the bills are read here before any
 * claim exists, and the form opens filled: the total of the bills, the latest bill
 * date, the claim type most of the money went on (from this company's own types), and
 * the shops as the description. The person types the project and can change anything.
 *
 * Each file is read once per company: the read is kept by the file's SHA-256 in
 * suwi_bill_reads (claimId `draft:<hash>`), so the same bill picked again costs nothing.
 * Reads count against the company's Suwi budget, like HR's bill reads.
 *
 * Each bill is also stored as it is read (claim_bill_uploads) and the app gets a `ref`
 * for it, so Apply sends the refs and not the photos a second time. A ref is this
 * person's, used once; bills not claimed within a day are removed.
 */
import { createHash, randomUUID } from 'node:crypto';
import { companies, getDb } from '../config/db';
import { billModel } from '../suwi/tools/bills';
import { costUsd, llmConfigured, SUWI_MODEL } from '../suwi/llm';
import { auditCol, settingsFor, spentThisMonthUsd } from '../suwi/store';
import { ReimbursementError } from './reimbursement.service';
import { listClaimableReimbursementTypes } from './reimbursement-type.service';
import { deleteReimbursementReceipt, uploadReimbursementReceipt } from './s3-receipt.service';
import { requireOrg } from './shift.service';

export interface BillFile { originalName: string; contentType: string; bytes: Buffer }

export interface ReadBill {
  name: string;
  amount: number | null;
  date: string | null;
  vendor: string | null;
  /** One of the company's claim type names, or null. */
  category: string | null;
  confidence: number;
  /** The stored bill, for the claim to use instead of the file; null when it couldn't be stored. */
  ref?: string | null;
}

export interface BillsRead {
  bills: ReadBill[];
  /** Sum of the amounts read; null when none was. */
  total: number | null;
  /** The latest bill date that isn't in the future; null when none was read. */
  date: string | null;
  /** The type most of the money went on; null when no bill named one. */
  category: string | null;
  /** The shops, in the order the bills were picked, each once. */
  vendors: string[];
}

/** Tests swap these so a check runs with no model key and no cost. */
export const billAutofillDeps = {
  configured: llmConfigured,
  upload: uploadReimbursementReceipt,
  remove: deleteReimbursementReceipt,
};

/** A bill stored when it was read, waiting for its claim. */
export interface KeptBill {
  _id: string;
  userId: string;
  org: string;
  name: string;
  objectKey: string;
  contentType: string;
  size: number;
  at: Date;
}

const KEEP_MS = 24 * 3_600_000;
const keptBills = () => getDb().collection<KeptBill>('claim_bill_uploads');
let keptIndexed = false;

async function keepBill(userId: string, org: string, file: BillFile): Promise<string | null> {
  try {
    const stored = await billAutofillDeps.upload(userId, { originalName: file.originalName, contentType: file.contentType, size: file.bytes.length, bytes: file.bytes });
    const ref = randomUUID();
    await keptBills().insertOne({ _id: ref, userId, org, name: file.originalName.trim().slice(0, 255) || 'receipt', objectKey: stored.objectKey, contentType: stored.contentType, size: stored.size, at: new Date() });
    return ref;
  } catch (error) {
    // Not stored: the app sends this bill with the claim, as before.
    console.warn('[bill-autofill] bill not kept', (error as Error).message);
    return null;
  }
}

/** Removes bills read more than a day ago and never claimed. */
async function dropUnclaimedBills(): Promise<void> {
  if (!keptIndexed) {
    keptIndexed = true;
    await keptBills().createIndex({ at: 1 }).catch(() => undefined);
  }
  const old = await keptBills().find({ at: { $lt: new Date(Date.now() - KEEP_MS) } }).limit(50).toArray();
  for (const bill of old) {
    await billAutofillDeps.remove(bill.objectKey).catch(() => undefined);
    await keptBills().deleteOne({ _id: bill._id });
  }
}

/** The kept bills a claim points at, in the order given. 400 when one is not this person's or is gone. */
export async function keptBillsFor(userId: string, refs: string[]): Promise<KeptBill[]> {
  if (!refs.length) return [];
  const found = await keptBills().find({ _id: { $in: refs }, userId }).toArray();
  const byRef = new Map(found.map((b) => [b._id, b]));
  return refs.map((ref) => {
    const bill = byRef.get(ref);
    if (!bill) throw new ReimbursementError(400, 'A bill is no longer kept: add it again');
    return bill;
  });
}

/** Takes the kept bills for a claim, so no other claim can use them. */
export async function takeKeptBills(userId: string, bills: KeptBill[]): Promise<void> {
  if (!bills.length) return;
  const result = await keptBills().deleteMany({ _id: { $in: bills.map((b) => b._id) }, userId });
  if (result.deletedCount !== bills.length) {
    await giveBackKeptBills(bills);
    throw new ReimbursementError(409, 'These bills were already claimed');
  }
}

/** Puts kept bills back when their claim could not be saved. */
export async function giveBackKeptBills(bills: KeptBill[]): Promise<void> {
  if (!bills.length) return;
  await keptBills().insertMany(bills, { ordered: false }).catch(() => undefined);
}

const SMALL_MODEL = process.env.SUWI_SMALL_MODEL || SUWI_MODEL;

const reads = () => getDb().collection<{ org: string; claimId: string; hash: string; size: number; contentType: string; read?: ReadBill & { types?: string }; model?: string; costUsd?: number; at: Date }>('suwi_bill_reads');

export async function billAutofillOn(org: string | undefined): Promise<boolean> {
  if (!org) return false;
  const company = await companies().findOne({ id: org }, { projection: { _id: 0, 'features.billAutofill': 1 } });
  return company?.features?.billAutofill === true;
}

function prompt(types: string[]): string {
  return `This is a receipt or invoice an employee is about to claim as an expense. Read it and reply with only a JSON object, no prose:
{"amount": <the total paid, in rupees, as a number, or null>, "date": <the bill date as YYYY-MM-DD, or null>, "vendor": <the seller or service name, short, or null>, "category": <which of these claim types it is, written exactly as here, or null if none fits: ${JSON.stringify(types)}>, "confidence": <0 to 1: how sure you are of the amount and date>}
If it is not a bill at all (a photo, a screenshot of something else, a logo), use nulls and confidence 0.`;
}

function parse(text: string, types: string[]): Omit<ReadBill, 'name'> | null {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]) as Record<string, unknown>;
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v.replace(/[^\d.]/g, ''))) ? Number(v.replace(/[^\d.]/g, '')) : null);
    const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : null);
    const date = s(j.date);
    const said = s(j.category)?.toLowerCase();
    const amount = n(j.amount);
    return {
      amount: amount !== null && amount > 0 ? Math.round(amount * 100) / 100 : null,
      date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
      vendor: s(j.vendor),
      category: said ? types.find((t) => t.toLowerCase() === said) ?? null : null,
      confidence: Math.max(0, Math.min(1, n(j.confidence) ?? 0)),
    };
  } catch { return null; }
}

/** "Other", "Others", "Misc", "Miscellaneous", "General" (with or without "expenses"): types a bill is never filled in as. */
export function isCatchAllType(name: string): boolean {
  return /^(others?|misc\.?|miscellaneous|general|any other)(\s+(expenses?|claims?))?$/i.test(name.trim());
}

/** Today in India, as the date a bill can be at most. */
const todayIst = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

/** The form's values from the bills read. */
export function combineBills(bills: ReadBill[], today = todayIst()): Omit<BillsRead, 'bills'> {
  const amounts = bills.map((b) => b.amount).filter((a): a is number => a !== null);
  const dates = bills.map((b) => b.date).filter((d): d is string => d !== null && d <= today).sort();
  const byType = new Map<string, number>();
  for (const b of bills) if (b.category) byType.set(b.category, (byType.get(b.category) ?? 0) + (b.amount ?? 0) + 1e-6);
  const category = [...byType.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null;
  const vendors: string[] = [];
  for (const b of bills) if (b.vendor && !vendors.some((v) => v.toLowerCase() === b.vendor!.toLowerCase())) vendors.push(b.vendor);
  return {
    total: amounts.length ? Math.round(amounts.reduce((s, a) => s + a, 0) * 100) / 100 : null,
    date: dates.at(-1) ?? null,
    category,
    vendors,
  };
}

/** Reads the bills a person is about to claim. 403 where the switch is off; 503 when bills can't be read now. */
export async function readBillsForClaim(userId: string, files: BillFile[]): Promise<BillsRead> {
  const org = await requireOrg(userId);
  if (!(await billAutofillOn(org))) throw new ReimbursementError(403, 'Reading bills is not switched on for this company');
  if (!files.length) throw new ReimbursementError(400, 'Attach at least one bill');
  if (!billAutofillDeps.configured()) throw new ReimbursementError(503, 'Bills cannot be read right now');
  const settings = await settingsFor(org);
  if (!settings.enabled || (await spentThisMonthUsd(org)) >= settings.monthlyBudgetUsd) throw new ReimbursementError(503, 'Bills cannot be read right now');
  // A catch-all type (Other, Misc…) is never filled in: the person picks the type themselves (user, 20 Dec).
  const types = (await listClaimableReimbursementTypes(userId)).map((t) => t.name).filter((name) => name && !isCatchAllType(name));
  const typesKey = types.join('|');
  void dropUnclaimedBills().catch(() => undefined);

  const bills = await Promise.all(files.map(async (file): Promise<ReadBill> => {
    const [read, ref] = await Promise.all([readOne(org, userId, file, types, typesKey), keepBill(userId, org, file)]);
    return { ...read, ref };
  }));
  return { bills, ...combineBills(bills) };
}

async function readOne(org: string, userId: string, file: BillFile, types: string[], typesKey: string): Promise<ReadBill> {
  {
    const hash = createHash('sha256').update(file.bytes).digest('hex');
    const claimId = `draft:${hash}`;
    const kept = await reads().findOne({ org, claimId });
    if (kept?.read && kept.read.types === typesKey) {
      const { types: _t, ...read } = kept.read; // eslint-disable-line @typescript-eslint/no-unused-vars
      return { ...read, name: file.originalName };
    }
    let read: Omit<ReadBill, 'name'> = { amount: null, date: null, vendor: null, category: null, confidence: 0 };
    try {
      const reply = await billModel.call({
        model: SMALL_MODEL, system: 'You read Indian expense bills for an employee filing a claim. Reply with JSON only.', maxTokens: 300,
        messages: [{ role: 'user', content: prompt(types), images: [{ mimeType: file.contentType, data: file.bytes.toString('base64') }] }],
      });
      const text = reply.content.filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text').map((b) => b.text).join('\n');
      read = parse(text, types) ?? read;
      const cost = costUsd(reply.model || SMALL_MODEL, reply.usage);
      await auditCol().insertOne({ org, userId, kind: 'question', at: new Date(), question: 'Read a bill for a new claim', answer: '', tools: [], model: reply.model || SMALL_MODEL, costUsd: cost, tokens: { input: reply.usage.input_tokens ?? 0, output: reply.usage.output_tokens ?? 0, cacheRead: 0, cacheWrite: 0 } });
      await reads().updateOne(
        { org, claimId },
        { $set: { hash, size: file.bytes.length, contentType: file.contentType, read: { ...read, name: '', types: typesKey }, model: reply.model || SMALL_MODEL, costUsd: cost, at: new Date() }, $setOnInsert: { org, claimId } },
        { upsert: true },
      );
    } catch (error) {
      // One bill the model couldn't read leaves its fields empty; the others still fill the form.
      console.warn('[bill-autofill] read failed', (error as Error).message);
    }
    return { ...read, name: file.originalName };
  }
}
