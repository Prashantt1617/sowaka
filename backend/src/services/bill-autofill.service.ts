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
 */
import { createHash } from 'node:crypto';
import { companies, getDb } from '../config/db';
import { billModel } from '../suwi/tools/bills';
import { costUsd, llmConfigured, SUWI_MODEL } from '../suwi/llm';
import { auditCol, settingsFor, spentThisMonthUsd } from '../suwi/store';
import { ReimbursementError } from './reimbursement.service';
import { listClaimableReimbursementTypes } from './reimbursement-type.service';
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
export const billAutofillDeps = { configured: llmConfigured };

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
  const types = (await listClaimableReimbursementTypes(userId)).map((t) => t.name).filter(Boolean);
  const typesKey = types.join('|');

  const bills = await Promise.all(files.map(async (file): Promise<ReadBill> => {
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
  }));
  return { bills, ...combineBills(bills) };
}
