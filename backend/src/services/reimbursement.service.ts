import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { activeManagerId } from './approver';
import { env } from '../config/env';
import { claimProjects, reimbursementClaims, users } from '../config/db';
import { emitRequestsChanged } from './connect-realtime.service';
import { ClaimReceipt, ReimbursementClaim, ReimbursementStatus } from '../models/reimbursement.model';
import { User } from '../models/user.model';
import {
  deleteReimbursementReceipt,
  presignReceiptDownload,
  uploadReimbursementReceipt,
} from './s3-receipt.service';
import { orgUsersWithRows, sortLikeMongo } from './admin-scope';
import { resolveProfilePhoto } from './s3-connect-media.service';
import { requestViewerWithPhoto } from '../middleware/request-viewer';
import { resolveTypeForClaim } from './reimbursement-type.service';
import { notFbpBillFilter } from './reimbursementBills.service';
import { claimProjectsOn, groupLeftovers } from './claim-projects.service';
import { billAutofillOn, giveBackKeptBills, keptBillsFor, takeKeptBills, type KeptBill } from './bill-autofill.service';
import { requireOrg } from './shift.service';

/** Files one claim may carry where features.claimProjects is on; elsewhere one, as before. */
export const MAX_CLAIM_RECEIPTS = 10;
/** Bills one upload may carry where bills are read (features.billAutofill), across its claims. */
export const MAX_BATCH_BILLS = 50;

/** How a claim is made when it is one of a batch (createReimbursementBatch). */
interface ClaimOptions {
  /** Shared by the claims sent together. */
  batchId?: string;
  /** Over the type's cap: the claim is cut to the cap (bills' total kept) instead of refused. */
  capToLimit?: boolean;
  /** Check everything and stop before anything is stored. */
  dryRun?: boolean;
}

type ReceiptFile = { originalName: string; contentType: string; size: number; bytes: Buffer };

const decisions = new Set<ReimbursementStatus>(['approved', 'declined', 'paid']);

export async function createReimbursementClaim(
  userId: string,
  input: {
    expenseDate: string;
    amount: unknown;
    category: string;
    receiptName?: string;
    /** The files sent, in the order picked. */
    receipts?: ReceiptFile[];
    /** The project as typed (features.claimProjects); ignored where the switch is off. */
    project?: string;
    note?: string;
    /**
     * One row per file, in the same order (features.billAutofill): JSON of
     * [{date, amount, vendor}], each field optional. Ignored where the switch is off.
     */
    bills?: string;
    /**
     * One slot per receipt, in order (features.billAutofill): JSON of [ref | null].
     * A ref is a bill kept when it was read; null slots take the files sent, in order.
     */
    receiptRefs?: string;
  },
  options: ClaimOptions = {},
): Promise<Awaited<ReturnType<typeof toView>> | null> {
  const employee = await requireEmployeeWithManager(userId);
  const projectsOn = await claimProjectsOn(employee.org);
  const files = input.receipts ?? [];
  const autofillOn = Boolean(input.bills || input.receiptRefs) && (await billAutofillOn(employee.org));
  const slots = input.receiptRefs && autofillOn ? parseReceiptRefs(input.receiptRefs) : undefined;
  if (slots && slots.filter((r) => r === null).length !== files.length) {
    throw new ReimbursementError(400, 'Receipts and bills do not match');
  }
  const kept: KeptBill[] = slots ? await keptBillsFor(userId, slots.filter((r): r is string => r !== null)) : [];
  // Each receipt in order: a kept bill or the next file sent.
  let nextFile = 0;
  let nextKept = 0;
  const order: ({ file: ReceiptFile } | { kept: KeptBill })[] = slots
    ? slots.map((r) => (r === null ? { file: files[nextFile++] } : { kept: kept[nextKept++] }))
    : files.map((file) => ({ file }));
  const maxReceipts = options.batchId ? MAX_BATCH_BILLS : projectsOn ? MAX_CLAIM_RECEIPTS : 1;
  if (order.length > maxReceipts) {
    throw new ReimbursementError(400, maxReceipts > 1 ? `A claim can carry up to ${maxReceipts} receipts` : 'Attach one receipt');
  }
  const projectInput = projectsOn ? input.project?.replace(/\s+/g, ' ').trim() || undefined : undefined;
  if (projectInput && projectInput.length > 120) throw new ReimbursementError(400, 'Project name is too long');
  const bills = input.bills && autofillOn ? parseBillRows(input.bills, order.length) : undefined;
  // With bill rows the claim is dated by its oldest bill, so the "how far back" rule holds for every bill.
  const billDates = (bills ?? []).map((b) => b.date).filter((d): d is string => Boolean(d)).sort();
  const expenseDate = parseDateOnly(billDates[0] ?? input.expenseDate);
  if (expenseDate > startOfUtcDay(new Date()) || (billDates.length && parseDateOnly(billDates.at(-1)!) > startOfUtcDay(new Date()))) {
    throw new ReimbursementError(400, 'Expense date cannot be in the future');
  }
  let amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) {
    throw new ReimbursementError(400, 'Amount must be greater than zero');
  }
  // The type must be one this org actually offers, and the claim must fit
  // under its cap. Checked here as well as in the app, because the app's copy
  // of the list is fetched once and can be stale by the time someone submits.
  const type = await resolveTypeForClaim(employee.org, input.category);
  if (!type) throw new ReimbursementError(400, 'Expense category is invalid');
  // A type linked to an FBP head takes that head's bills, sent from the app's
  // FBP page (one per month, against the split): never as an expense claim.
  if (type.payHeadCode) {
    throw new ReimbursementError(400, `${type.name} bills are FBP bills: upload them from Payroll › FBP in the app`);
  }
  const daysBack = Math.round(
    (startOfUtcDay(new Date()).getTime() - expenseDate.getTime()) / 86_400_000,
  );
  if (daysBack > type.backdateDays) {
    throw new ReimbursementError(
      400,
      type.backdateDays === 0
        ? `${type.name} can only be claimed for today`
        : `${type.name} can be claimed up to ${type.backdateDays} days back`,
    );
  }
  let billsTotal: number | undefined;
  if (type.maxLimit > 0 && amount > type.maxLimit && options.capToLimit) {
    billsTotal = Math.round(amount * 100) / 100;
    amount = type.maxLimit;
  }
  if (type.maxLimit > 0 && amount > type.maxLimit) {
    throw new ReimbursementError(
      400,
      `${type.name} claims are capped at ₹${type.maxLimit.toLocaleString('en-IN')}`,
    );
  }
  const category = type.name.toLowerCase();
  const names = order.map((o) => ('kept' in o ? o.kept.name : o.file.originalName.trim()));
  const receiptName = names[0] ?? input.receiptName?.trim();
  const note = input.note?.trim();
  if (names.some((n) => n.length > 255) || (receiptName && receiptName.length > 255))
    throw new ReimbursementError(400, 'Receipt name is too long');
  if (note && note.length > 500) throw new ReimbursementError(400, 'Note is too long');
  if (options.dryRun) return null;

  // Kept bills are taken for this claim; the files sent go up together. If anything
  // fails, the files just stored are removed and the kept bills given back.
  await takeKeptBills(userId, kept);
  const uploads = await Promise.allSettled(files.map((file) => uploadReimbursementReceipt(userId, file)));
  const fresh = uploads.flatMap((u) => (u.status === 'fulfilled' ? [u.value] : []));
  const undo = async () => {
    await Promise.all(fresh.map((r) => deleteReimbursementReceipt(r.objectKey).catch(() => undefined)));
    await giveBackKeptBills(kept);
  };
  if (fresh.length !== files.length) {
    await undo();
    throw new ReimbursementError(503, 'Receipt storage is unavailable');
  }
  let nextUpload = 0;
  const stored: ClaimReceipt[] = order.map((o, i) => {
    const s = 'kept' in o ? o.kept : fresh[nextUpload++];
    return { name: names[i], objectKey: s.objectKey, contentType: s.contentType, size: s.size, ...(bills?.[i] ?? {}) };
  });
  const uploadedReceipt = stored[0];

  const now = new Date();
  const claim: ReimbursementClaim = {
    userId,
    managerUserId: employee.managerUserId,
    expenseDate,
    amount: Math.round(amount * 100) / 100,
    category,
    receiptName,
    receiptObjectKey: uploadedReceipt?.objectKey,
    receiptContentType: uploadedReceipt?.contentType,
    receiptSize: uploadedReceipt?.size,
    ...(stored.length > 1 || bills ? { receipts: stored } : {}),
    ...(projectInput ? { projectInput } : {}),
    ...(options.batchId ? { batchId: options.batchId } : {}),
    ...(billsTotal !== undefined ? { billsTotal } : {}),
    note,
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  };
  try {
    const result = await reimbursementClaims().insertOne(claim);
    emitRequestsChanged([claim.userId, claim.managerUserId], 'reimbursement_submitted');
    return await toView({ ...claim, _id: result.insertedId }, employee);
  } catch (error) {
    await undo();
    throw error;
  }
}

/**
 * Bills sent together (features.billAutofill): one claim per week, project and
 * type, the app grouping them by the week of each bill's date. Each claim is
 * checked like any other, cut to its type's cap rather than refused, and they
 * share a batch id. Nothing is made unless every claim passes; if saving one
 * fails, the ones already saved are removed.
 */
export async function createReimbursementBatch(
  userId: string,
  input: {
    /**
     * JSON: [{category, amount, project?, bills: [{date, amount, vendor}], receiptRefs: [ref | null]}].
     * A claim's own project wins over the upload's.
     */
    claims: string;
    project?: string;
    note?: string;
    /** The files for the null slots, across the claims in order. */
    receipts: ReceiptFile[];
  },
) {
  const employee = await requireEmployeeWithManager(userId);
  if (!(await billAutofillOn(employee.org))) throw new ReimbursementError(403, 'Sending bills together is not switched on for this company');
  let parsed: unknown;
  try { parsed = JSON.parse(input.claims); } catch { throw new ReimbursementError(400, 'Claims are invalid'); }
  if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 20) throw new ReimbursementError(400, 'Claims are invalid');
  const parts = parsed.map((c) => {
    const claim = (c ?? {}) as { category?: unknown; amount?: unknown; project?: unknown; bills?: unknown; receiptRefs?: unknown };
    const refs = Array.isArray(claim.receiptRefs) ? claim.receiptRefs : [];
    if (!refs.length) throw new ReimbursementError(400, 'Each claim needs its bills');
    const own = typeof claim.project === 'string' ? claim.project.replace(/\s+/g, ' ').trim() : '';
    const dates = (Array.isArray(claim.bills) ? claim.bills : [])
      .map((b) => (b as { date?: unknown } | null)?.date)
      .filter((d): d is string => typeof d === 'string')
      .sort();
    return {
      category: String(claim.category ?? ''),
      amount: claim.amount,
      project: own || input.project,
      week: dates[0] ? weekOf(dates[0]) : '',
      bills: JSON.stringify(claim.bills ?? []),
      receiptRefs: JSON.stringify(refs),
      fileCount: refs.filter((r) => r === null).length,
    };
  });
  const totalBills = parts.reduce((n, p) => n + JSON.parse(p.receiptRefs).length, 0);
  if (totalBills > MAX_BATCH_BILLS) throw new ReimbursementError(400, `Up to ${MAX_BATCH_BILLS} bills can be sent together`);
  // A type once per week and project.
  const keys = parts.map((p) => `${p.category.trim().toLowerCase()}|${(p.project ?? '').trim().toLowerCase()}|${p.week}`);
  if (new Set(keys).size !== parts.length) throw new ReimbursementError(400, 'Each type can appear once a week for each project');
  if (parts.reduce((n, p) => n + p.fileCount, 0) !== input.receipts.length) throw new ReimbursementError(400, 'Receipts and bills do not match');
  let next = 0;
  const inputs = parts.map((p) => ({
    expenseDate: new Date().toISOString().slice(0, 10),
    amount: p.amount,
    category: p.category,
    receipts: input.receipts.slice(next, (next += p.fileCount)),
    project: p.project,
    note: input.note,
    bills: p.bills,
    receiptRefs: p.receiptRefs,
  }));
  const batchId = randomUUID();
  // Every claim checked first, so one bad type stops the lot before anything is stored.
  for (const claim of inputs) await createReimbursementClaim(userId, claim, { batchId, capToLimit: true, dryRun: true });
  const made: NonNullable<Awaited<ReturnType<typeof createReimbursementClaim>>>[] = [];
  try {
    for (const claim of inputs) {
      const view = await createReimbursementClaim(userId, claim, { batchId, capToLimit: true });
      if (view) made.push(view);
    }
  } catch (error) {
    const saved = await reimbursementClaims().find({ batchId }).toArray();
    await reimbursementClaims().deleteMany({ batchId });
    await Promise.all(saved.flatMap((c) => receiptsOf(c).map((r) => deleteReimbursementReceipt(r.objectKey).catch(() => undefined))));
    throw error;
  }
  return { batchId, claims: made };
}

/** The Monday (YYYY-MM-DD) of the week a bill's date (YYYY-MM-DD) is in. */
function weekOf(date: string): string {
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export async function getMyReimbursementClaims(userId: string) {
  // The person and their claims in one round trip, not two; the signed-in
  // person's record is usually already in hand.
  const [employee, claims] = await Promise.all([
    requestViewerWithPhoto(userId) ?? users().findOne({ userId }, { projection: CLAIM_VIEW_EMPLOYEE }),
    reimbursementClaims().find({ userId }).sort({ createdAt: -1 }).toArray(),
  ]);
  if (!employee) throw new ReimbursementError(404, 'Employee not found');
  // FBP bills are on the person's FBP page, not among their claims.
  const fbp = await fbpCategoriesOf(employee as User, userId);
  return Promise.all(claims.filter((claim) => !fbp.has(claim.category)).map((claim) => toView(claim, employee as User)));
}

/** The fields of a person a claim view shows. */
const CLAIM_VIEW_EMPLOYEE = {
  _id: 0, userId: 1, name: 1, department: 1, designation: 1, profilePhotoKey: 1, profilePhotoUrl: 1,
} as const;

/** The claim categories that are FBP bills in this person's company. */
async function fbpCategoriesOf(person: Pick<User, 'org'> | null | undefined, userId: string): Promise<Set<string>> {
  const org = person?.org ?? (await users().findOne({ userId }, { projection: { _id: 0, org: 1 } }))?.org;
  return new Set((await notFbpBillFilter(org)).category?.$nin ?? []);
}

export async function getManagerReimbursementInbox(managerUserId: string) {
  // The claims and the people who made them in one trip, not two.
  const rows = await reimbursementClaims()
    .aggregate<ReimbursementClaim & { _id: ObjectId; employee: User[] }>([
      // FBP bills are decided by HR on FBP requests; they are no manager's claims.
      { $match: { managerUserId, ...(await notFbpBillFilter(await orgOfUser(managerUserId))) } },
      { $sort: { status: -1, createdAt: -1 } },
      {
        $lookup: {
          from: users().collectionName,
          localField: 'userId',
          foreignField: 'userId',
          pipeline: [{ $limit: 1 }, { $project: CLAIM_VIEW_EMPLOYEE }],
          as: 'employee',
        },
      },
    ])
    .toArray();
  const claims = rows.map(({ employee: _employee, ...claim }) => claim);
  const employeeById = new Map(rows.flatMap((row) => row.employee).map((employee) => [employee.userId, employee]));
  return Promise.all(
    claims.flatMap((claim) => {
      const employee = employeeById.get(claim.userId);
      return employee ? [toView(claim, employee)] : [];
    }),
  );
}

/** Org-wide list of every reimbursement claim, for the HR dashboard. */
export async function listAllReimbursementsForAdmin(adminUserId: string, opts: { status?: string; userId?: string; expenseFrom?: Date; expenseTo?: Date } = {}) {
  // Only these statuses, one person, or an expense-date range, filtered in the database (Suwi's lookups), when asked.
  const rowMatch: Record<string, unknown> = {};
  if (opts.status) rowMatch.status = opts.status;
  if (opts.userId) rowMatch.userId = opts.userId;
  if (opts.expenseFrom || opts.expenseTo) rowMatch.expenseDate = { ...(opts.expenseFrom ? { $gte: opts.expenseFrom } : {}), ...(opts.expenseTo ? { $lt: opts.expenseTo } : {}) };
  // The roster and its claims in one round trip, each person trimmed to what
  // the card shows.
  const { employees, rows } = await orgUsersWithRows(adminUserId, reimbursementClaims(), {
    onlyWithRows: true,
    userFields: ['userId', 'name', 'department', 'designation', 'profilePhotoKey', 'profilePhotoUrl'],
    ...(Object.keys(rowMatch).length ? { rowMatch } : {}),
  });
  if (employees.length === 0) return [];
  const employeeById = new Map(employees.map((e) => [e.userId, e]));
  // FBP bills are on Payroll › FBP requests, not here.
  const fbp = await fbpCategoriesOf(null, adminUserId);
  const claims = sortLikeMongo(rows.filter((row) => !fbp.has(row.category)), [['status', -1], ['createdAt', -1]]);
  // Where claims carry projects: each claim's project name, and any typed project never grouped is grouped now (in the background).
  const org = await requireOrg(adminUserId);
  let projectNames: Map<string, string> | undefined;
  if (await claimProjectsOn(org)) {
    const projects = await claimProjects().find({ org }, { projection: { name: 1 } }).toArray();
    projectNames = new Map(projects.map((p) => [p._id.toHexString(), p.name]));
    groupLeftovers(claims);
  }
  return Promise.all(
    claims.flatMap((claim) => {
      const employee = employeeById.get(claim.userId);
      return employee ? [toView(claim, employee, projectNames)] : [];
    }),
  );
}

/**
 * Reimbursements are decided ONLY from the HR dashboard (rule 3). A dashboard
 * user decides any pending claim (decidedByRole 'admin'); they cannot decide
 * their own claim (rule 8).
 */
export async function adminDecideReimbursement(
  adminUserId: string,
  claimIdInput: string,
  decisionInput: string,
  managerNote?: string,
) {
  if (!ObjectId.isValid(claimIdInput)) throw new ReimbursementError(400, 'Invalid claim ID');
  const decision = decisionInput.trim().toLowerCase() as ReimbursementStatus;
  if (!decisions.has(decision)) {
    throw new ReimbursementError(400, 'Decision must be approved, declined, or paid');
  }
  const note = managerNote?.trim();
  if (note && note.length > 500) throw new ReimbursementError(400, 'Override note is too long');
  const claimId = new ObjectId(claimIdInput);
  const claim = await reimbursementClaims().findOne({ _id: claimId });
  if (!claim) throw new ReimbursementError(404, 'Reimbursement claim not found');
  if (claim.userId === adminUserId) {
    throw new ReimbursementError(403, 'You cannot decide your own reimbursement claim');
  }
  if (claim.status !== 'pending' && !(claim.status === 'approved' && decision === 'paid')) {
    throw new ReimbursementError(409, 'Reimbursement claim has already been decided');
  }
  const employee = await users().findOne({ userId: claim.userId });
  if (!employee) throw new ReimbursementError(409, 'Claim has an invalid employee');
  const now = new Date();
  const updated = await reimbursementClaims().findOneAndUpdate(
    { _id: claimId, status: claim.status },
    {
      $set: {
        status: decision,
        decidedByUserId: adminUserId,
        decidedByRole: 'admin',
        decidedAt: now,
        updatedAt: now,
        ...(note ? { managerNote: note } : {}),
        ...(decision === 'paid' ? { paidAt: now } : {}),
      },
    },
    { returnDocument: 'after' },
  );
  if (!updated) throw new ReimbursementError(409, 'Reimbursement claim has already been decided');
  emitRequestsChanged([updated.userId, updated.managerUserId], 'reimbursement_decided');
  return await toView(updated, employee);
}

/// Presigned URL so the owner, the claim's manager, or a dashboard user can view the bill.
export async function getReceiptDownloadUrl(
  requesterUserId: string,
  claimIdInput: string,
  isDashboardUser = false,
  index = 0,
) {
  if (!ObjectId.isValid(claimIdInput)) throw new ReimbursementError(400, 'Invalid claim ID');
  const claim = await reimbursementClaims().findOne({ _id: new ObjectId(claimIdInput) });
  if (!claim) throw new ReimbursementError(404, 'Reimbursement claim not found');
  if (!isDashboardUser && requesterUserId !== claim.userId && requesterUserId !== claim.managerUserId) {
    throw new ReimbursementError(403, 'You are not allowed to view this receipt');
  }
  // One of several receipts by its place (0 first); the first when not asked.
  const file = receiptsOf(claim)[Math.max(0, Math.floor(index) || 0)];
  if (!file) throw new ReimbursementError(404, 'This claim has no receipt');
  const url = await presignReceiptDownload(file.objectKey, file.name);
  return { url, receiptName: file.name, expiresIn: env.s3.presignTtl };
}

/**
 * Async because the receipt is handed over as a short-lived signed link, so the
 * app opens the file straight from storage rather than through the API. The
 * signing date is bucketed, so the same receipt keeps the same URL between
 * refreshes instead of looking like a new file each time.
 */
/** A claim's files: the list where it has several, else its one receipt. */
/** The bill rows sent with a claim, one per file; refused when they don't line up or don't make sense. */
/** The receipt slots of a claim: JSON of [ref | null], up to ten. */
export function parseReceiptRefs(raw: string): (string | null)[] {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new ReimbursementError(400, 'Receipts are invalid'); }
  if (!Array.isArray(value) || value.length > MAX_BATCH_BILLS) throw new ReimbursementError(400, 'Receipts are invalid');
  const refs = value.map((r) => {
    if (r === null) return null;
    if (typeof r === 'string' && /^[0-9a-f-]{36}$/i.test(r)) return r;
    throw new ReimbursementError(400, 'Receipts are invalid');
  });
  if (new Set(refs.filter(Boolean)).size !== refs.filter(Boolean).length) throw new ReimbursementError(400, 'Receipts are invalid');
  return refs;
}

export function parseBillRows(raw: string, files: number): { date?: string; amount?: number; vendor?: string }[] {
  let rows: unknown;
  try { rows = JSON.parse(raw); } catch { throw new ReimbursementError(400, 'Bill rows are invalid'); }
  if (!Array.isArray(rows) || rows.length !== files) throw new ReimbursementError(400, 'Each receipt needs its own bill row');
  return rows.map((row) => {
    const r = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;
    const out: { date?: string; amount?: number; vendor?: string } = {};
    if (r.date != null && r.date !== '') {
      if (typeof r.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.date) || Number.isNaN(Date.parse(`${r.date}T00:00:00Z`))) throw new ReimbursementError(400, 'A bill date is invalid');
      out.date = r.date;
    }
    if (r.amount != null && r.amount !== '') {
      const amount = Number(r.amount);
      if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) throw new ReimbursementError(400, 'A bill amount is invalid');
      out.amount = Math.round(amount * 100) / 100;
    }
    if (typeof r.vendor === 'string' && r.vendor.trim()) out.vendor = r.vendor.replace(/\s+/g, ' ').trim().slice(0, 80);
    return out;
  });
}

export function receiptsOf(claim: ReimbursementClaim): ClaimReceipt[] {
  if (claim.receipts?.length) return claim.receipts;
  return claim.receiptObjectKey
    ? [{ name: claim.receiptName ?? 'receipt', objectKey: claim.receiptObjectKey, contentType: claim.receiptContentType ?? '', size: claim.receiptSize ?? 0 }]
    : [];
}

export async function toView(claim: ReimbursementClaim & { _id: ObjectId }, employee: User, projectNames?: Map<string, string>) {
  // Every file, each with its own signed link (the dashboard shows them side by side).
  // A receipt that will not sign (a key removed from the bucket, an environment
  // without S3) costs that file its link, not the whole list its response.
  const receipts = await Promise.all(
    receiptsOf(claim).map(async (f) => ({
      name: f.name,
      contentType: f.contentType,
      ...(f.date ? { date: f.date } : {}),
      ...(f.amount !== undefined ? { amount: f.amount } : {}),
      ...(f.vendor ? { vendor: f.vendor } : {}),
      url: await presignReceiptDownload(f.objectKey, f.name).catch(() => undefined),
    })),
  );
  const projectId = claim.projectId?.toHexString();
  return {
    id: claim._id.toHexString(),
    userId: claim.userId,
    employee: {
      name: employee.name,
      department: employee.department ?? employee.designation ?? 'Team',
      // The manager's inbox card shows a face, as leave and overtime do.
      photoUrl: await resolveProfilePhoto(employee),
    },
    expenseDate: claim.expenseDate.toISOString().slice(0, 10),
    amount: claim.amount,
    category: claim.category,
    receiptName: claim.receiptName,
    hasReceipt: Boolean(claim.receiptObjectKey),
    receiptUrl: receipts[0]?.url,
    receipts,
    // The project as typed (what the employee sees), and, for HR, the project it is grouped under.
    project: claim.projectInput,
    batchId: claim.batchId,
    billsTotal: claim.billsTotal,
    ...(projectNames
      ? { projectId, projectName: projectId ? projectNames.get(projectId) : undefined, projectBy: claim.projectBy }
      : {}),
    note: claim.note,
    managerNote: claim.managerNote,
    status: claim.status,
    createdAt: claim.createdAt.toISOString(),
    decidedAt: claim.decidedAt?.toISOString(),
    paidAt: claim.paidAt?.toISOString(),
    decidedByRole: claim.decidedByRole,
  };
}

async function orgOfUser(userId: string): Promise<string | undefined> {
  return (await users().findOne({ userId }, { projection: { _id: 0, org: 1 } }))?.org;
}

function parseDateOnly(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ReimbursementError(400, 'expenseDate must use YYYY-MM-DD format');
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new ReimbursementError(400, 'expenseDate is not a valid date');
  }
  return date;
}

function startOfUtcDay(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** The employee, with the manager the request goes to (none: HR decides; approver.ts). */
async function requireEmployeeWithManager(userId: string) {
  const employee = await users().findOne({ userId });
  if (!employee) throw new ReimbursementError(404, 'Employee not found');
  return { ...employee, managerUserId: await activeManagerId(employee) };
}

export class ReimbursementError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}
