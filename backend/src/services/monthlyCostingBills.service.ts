/**
 * Monthly costing, the bills (features.monthlyCosting; models/monthlyCosting.model.ts › CostingBill).
 *
 * A bill is entered for a line (a plant) under one of its bill columns (Room rent, Cab…), with who
 * sent it and a copy. It does not count yet: the cross-check lists each line and column with bills
 * waiting, this month against the month before, and someone OKs it (the bills are added to the
 * month's figure) or asks a reason (they stay out until OK'd). Amounts are paise.
 */
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { env } from '../config/env';
import { monthlyCostingBills, monthlyCostingMonths, users } from '../config/db';
import type { CostingBill } from '../models/monthlyCosting.model';
import { PayrollRunError } from './payrollRun.service';
import { monthBefore, orgOf, periodOf, requireCostingApprover, setupOf } from './monthlyCosting.service';
import { hasReceiptStorage, presignReceiptDownload, uploadObjectAt } from './s3-receipt.service';

type Body = Record<string, unknown>;
type BillFile = { originalName: string; contentType: string; size: number; bytes: Buffer };

const MOST_PAISE = 100_00_00_000_00;
const MOST_IMPORT = 2000;
const FILE_TYPES: Record<string, string> = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/heic': '.heic' };
const fold = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const tidy = (s: unknown) => String(s ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();

async function nameOf(userId: string) {
  return (await users().findOne({ userId }, { projection: { _id: 0, name: 1 } }))?.name ?? '';
}

function amountOf(value: unknown): number {
  const n = typeof value === 'number' ? value : NaN;
  if (!Number.isInteger(n) || n <= 0 || n > MOST_PAISE) throw new PayrollRunError(400, 'The amount is a figure above 0 and within ₹100 crore');
  return n;
}

/** The live line and bill column a bill is for, or a 400 naming what is wrong. */
async function targetOf(org: string, lineId: unknown, columnId: unknown) {
  const setup = await setupOf(org);
  const line = setup.lines.find((l) => l.id === lineId && !l.removedAt);
  if (!line) throw new PayrollRunError(400, 'Pick a plant from the list');
  const column = setup.columns.find((c) => c.id === columnId && !c.removedAt);
  if (!column) throw new PayrollRunError(400, 'Pick an expense head from the list');
  if (column.group !== 'bill') throw new PayrollRunError(400, `${column.name} comes from payroll, not from bills`);
  return { line, column };
}

/** One bill, typed on the page, with its copy if one came. */
export async function addCostingBill(viewer: string, body: Body, file?: BillFile) {
  const org = await orgOf(viewer);
  const period = periodOf(body.period);
  const amountPaise = amountOf(typeof body.amountPaise === 'string' ? Number(body.amountPaise) : body.amountPaise);
  const { line, column } = await targetOf(org, body.lineId, body.columnId);
  const vendor = tidy(body.vendor).slice(0, 160);
  let stored: CostingBill['file'];
  if (file) {
    const ext = FILE_TYPES[file.contentType];
    if (!ext) throw new PayrollRunError(400, 'A bill copy is a PDF or a photo (JPG, PNG, WEBP, HEIC)');
    if (!hasReceiptStorage()) throw new PayrollRunError(503, 'Bill copies cannot be kept on this server');
    const root = env.s3.receiptPrefix.replace(/^\/+|\/+$/g, '').split('/')[0];
    const key = [root, 'costing-bills', org.replace(/[^a-zA-Z0-9_-]/g, '_'), `${randomUUID()}${ext}`].filter(Boolean).join('/');
    await uploadObjectAt(key, { contentType: file.contentType, bytes: file.bytes });
    stored = { key, name: tidy(file.originalName).slice(0, 160) || `bill${ext}`, contentType: file.contentType, size: file.size };
  }
  const bill: CostingBill = {
    org, period, lineId: line.id, columnId: column.id, amountPaise, ...(vendor ? { vendor } : {}), ...(stored ? { file: stored } : {}),
    status: 'pending', createdAt: new Date(), createdBy: viewer, createdByName: await nameOf(viewer),
  };
  const { insertedId } = await monthlyCostingBills().insertOne(bill);
  return { id: String(insertedId) };
}

/**
 * Many bills from a sheet: `rows` of { plant, head, amountPaise, vendor? }, plant and head by name
 * (a plant as "Machine · Plant" or the plant alone when only one line has it). Rows that match
 * nothing come back unsaved, with the reason, and the rest are saved.
 */
export async function importCostingBills(viewer: string, body: Body) {
  const org = await orgOf(viewer);
  const period = periodOf(body.period);
  const rows = Array.isArray(body.rows) ? (body.rows as Body[]) : [];
  if (rows.length === 0) throw new PayrollRunError(400, 'The sheet has no bills');
  if (rows.length > MOST_IMPORT) throw new PayrollRunError(400, `At most ${MOST_IMPORT} bills at a time`);
  const setup = await setupOf(org);
  const lines = setup.lines.filter((l) => !l.removedAt);
  const heads = setup.columns.filter((c) => !c.removedAt && c.group === 'bill');
  const lineFor = (name: string) => {
    const k = fold(name);
    const both = lines.filter((l) => fold(`${l.machine} ${l.plant}`) === k);
    if (both.length === 1) return both[0];
    const plant = lines.filter((l) => fold(l.plant) === k);
    return plant.length === 1 ? plant[0] : plant.length > 1 ? 'many' : null;
  };
  const who = await nameOf(viewer);
  const now = new Date();
  const docs: CostingBill[] = [];
  const skipped: { row: number; reason: string }[] = [];
  rows.forEach((r, i) => {
    const line = lineFor(tidy(r.plant));
    const head = heads.find((c) => fold(c.name) === fold(tidy(r.head)));
    const amount = typeof r.amountPaise === 'number' && Number.isInteger(r.amountPaise) && r.amountPaise > 0 && r.amountPaise <= MOST_PAISE ? r.amountPaise : 0;
    if (line === 'many') { skipped.push({ row: i + 1, reason: `More than one line at "${tidy(r.plant)}": write the machine with it` }); return; }
    if (!line) { skipped.push({ row: i + 1, reason: `No plant called "${tidy(r.plant)}"` }); return; }
    if (!head) { skipped.push({ row: i + 1, reason: `No bill head called "${tidy(r.head)}"` }); return; }
    if (!amount) { skipped.push({ row: i + 1, reason: 'No amount' }); return; }
    const vendor = tidy(r.vendor).slice(0, 160);
    docs.push({ org, period, lineId: line.id, columnId: head.id, amountPaise: amount, ...(vendor ? { vendor } : {}), status: 'pending', createdAt: now, createdBy: viewer, createdByName: who, imported: true });
  });
  if (docs.length) await monthlyCostingBills().insertMany(docs);
  return { saved: docs.length, skipped };
}

/**
 * The cross-check: each line and bill column with bills this month, what the month comes to with
 * them, the month before, the change, and where it stands (waiting, asked, OK'd), bills listed.
 */
export async function listCostingBills(viewer: string, periodIn: unknown) {
  const org = await orgOf(viewer);
  const period = periodOf(periodIn);
  const [setup, bills, month, last] = await Promise.all([
    setupOf(org),
    monthlyCostingBills().find({ org, period }).sort({ createdAt: 1 }).toArray(),
    monthlyCostingMonths().findOne({ org, period }, { projection: { lines: 1 } }),
    monthlyCostingMonths().findOne({ org, period: monthBefore(period) }, { projection: { lines: 1 } }),
  ]);
  const groups = new Map<string, CostingBill[]>();
  for (const b of bills) groups.set(`${b.lineId}|${b.columnId}`, [...(groups.get(`${b.lineId}|${b.columnId}`) ?? []), b]);
  const rows = [...groups.values()].map((list) => {
    const { lineId, columnId } = list[0];
    const line = setup.lines.find((l) => l.id === lineId);
    const column = setup.columns.find((c) => c.id === columnId);
    const counted = month?.lines?.[lineId]?.amounts?.[columnId] ?? 0;
    const waiting = list.filter((b) => b.status !== 'ok').reduce((s, b) => s + b.amountPaise, 0);
    const lastMonthPaise = last?.lines?.[lineId]?.amounts?.[columnId] ?? 0;
    const thisMonthPaise = counted + waiting;
    const status: 'pending' | 'asked' | 'ok' = list.some((b) => b.status === 'pending') ? 'pending' : list.some((b) => b.status === 'asked') ? 'asked' : 'ok';
    return {
      lineId, columnId, machine: line?.machine ?? '', plant: line?.plant ?? '', head: column?.name ?? '',
      thisMonthPaise, lastMonthPaise, waitingPaise: waiting,
      changePct: lastMonthPaise > 0 ? Math.round(((thisMonthPaise - lastMonthPaise) / lastMonthPaise) * 1000) / 10 : null,
      status,
      question: list.filter((b) => b.status === 'asked').map((b) => b.question).find(Boolean) ?? null,
      bills: list.map((b) => ({
        id: String(b._id), amountPaise: b.amountPaise, vendor: b.vendor ?? '', status: b.status, imported: b.imported === true,
        file: b.file ? { name: b.file.name } : null, createdAt: b.createdAt, createdByName: b.createdByName, decidedByName: b.decidedByName ?? null,
      })),
    };
  });
  // Waiting first, the largest rise first among them; then asked, then OK'd.
  const rank = { pending: 0, asked: 1, ok: 2 } as const;
  rows.sort((a, b) => rank[a.status] - rank[b.status] || (b.changePct ?? 0) - (a.changePct ?? 0));
  return { period, rows };
}

/** OK a line and column's bills (they are added to the month's figure) or ask a reason (they stay out). */
export async function decideCostingBills(viewer: string, body: Body) {
  const org = await orgOf(viewer);
  await requireCostingApprover(viewer, 'OK an expense or ask for its reason');
  const period = periodOf(body.period);
  const lineId = String(body.lineId ?? ''), columnId = String(body.columnId ?? '');
  const open = await monthlyCostingBills().find({ org, period, lineId, columnId, status: { $in: ['pending', 'asked'] } }).toArray();
  if (open.length === 0) throw new PayrollRunError(409, 'Nothing is waiting here any more');
  const who = await nameOf(viewer);
  const now = new Date();
  const ids = open.map((b) => b._id as ObjectId);
  if (body.decision === 'ask') {
    const question = tidy(body.question).slice(0, 300);
    if (!question) throw new PayrollRunError(400, 'Say what to ask');
    await monthlyCostingBills().updateMany({ _id: { $in: ids }, status: 'pending' }, { $set: { status: 'asked', question, decidedAt: now, decidedBy: viewer, decidedByName: who } });
    return { status: 'asked' };
  }
  if (body.decision !== 'ok') throw new PayrollRunError(400, 'OK the bills or ask a reason');
  await targetOf(org, lineId, columnId);
  // Claim the bills first, so a second OK at the same moment adds nothing twice.
  const claimed = await monthlyCostingBills().updateMany({ _id: { $in: ids }, status: { $in: ['pending', 'asked'] } }, { $set: { status: 'ok', decidedAt: now, decidedBy: viewer, decidedByName: who } });
  if (claimed.modifiedCount !== ids.length) throw new PayrollRunError(409, 'Someone else decided these bills just now: reload');
  const add = open.reduce((s, b) => s + b.amountPaise, 0);
  await monthlyCostingMonths().updateOne(
    { org, period },
    { $inc: { [`lines.${lineId}.amounts.${columnId}`]: add }, $set: { updatedAt: now, updatedBy: viewer }, $unset: { [`lines.${lineId}.checked`]: '' } },
    { upsert: true },
  );
  return { status: 'ok', addedPaise: add };
}

/** A link to a bill's copy, for a few minutes. */
export async function costingBillFile(viewer: string, id: unknown) {
  const org = await orgOf(viewer);
  const _id = typeof id === 'string' && ObjectId.isValid(id) ? new ObjectId(id) : null;
  const bill = _id ? await monthlyCostingBills().findOne({ _id, org }) : null;
  if (!bill?.file) throw new PayrollRunError(404, 'This bill has no copy');
  return { url: await presignReceiptDownload(bill.file.key, bill.file.name) };
}
