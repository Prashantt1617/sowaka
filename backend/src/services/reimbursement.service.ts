import { ObjectId } from 'mongodb';
import { env } from '../config/env';
import { reimbursementClaims, users } from '../config/db';
import { emitRequestsChanged } from './connect-realtime.service';
import { ReimbursementClaim, ReimbursementStatus } from '../models/reimbursement.model';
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

const decisions = new Set<ReimbursementStatus>(['approved', 'declined', 'paid']);

export async function createReimbursementClaim(
  userId: string,
  input: {
    expenseDate: string;
    amount: unknown;
    category: string;
    receiptName?: string;
    receipt?: {
      originalName: string;
      contentType: string;
      size: number;
      bytes: Buffer;
    };
    note?: string;
  },
) {
  const employee = await requireEmployeeWithManager(userId);
  const expenseDate = parseDateOnly(input.expenseDate);
  if (expenseDate > startOfUtcDay(new Date())) {
    throw new ReimbursementError(400, 'Expense date cannot be in the future');
  }
  const amount = Number(input.amount);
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
  if (type.maxLimit > 0 && amount > type.maxLimit) {
    throw new ReimbursementError(
      400,
      `${type.name} claims are capped at ₹${type.maxLimit.toLocaleString('en-IN')}`,
    );
  }
  const category = type.name.toLowerCase();
  const receiptName = input.receipt?.originalName.trim() ?? input.receiptName?.trim();
  const note = input.note?.trim();
  if (receiptName && receiptName.length > 255)
    throw new ReimbursementError(400, 'Receipt name is too long');
  if (note && note.length > 500) throw new ReimbursementError(400, 'Note is too long');

  let uploadedReceipt: { objectKey: string; contentType: string; size: number } | undefined;
  if (input.receipt) {
    try {
      uploadedReceipt = await uploadReimbursementReceipt(userId, input.receipt);
    } catch {
      throw new ReimbursementError(503, 'Receipt storage is unavailable');
    }
  }

  const now = new Date();
  const claim: ReimbursementClaim = {
    userId,
    managerUserId: employee.managerUserId!,
    expenseDate,
    amount: Math.round(amount * 100) / 100,
    category,
    receiptName,
    receiptObjectKey: uploadedReceipt?.objectKey,
    receiptContentType: uploadedReceipt?.contentType,
    receiptSize: uploadedReceipt?.size,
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
    if (uploadedReceipt) {
      await deleteReimbursementReceipt(uploadedReceipt.objectKey).catch(() => undefined);
    }
    throw error;
  }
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
  return Promise.all(
    claims.flatMap((claim) => {
      const employee = employeeById.get(claim.userId);
      return employee ? [toView(claim, employee)] : [];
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
) {
  if (!ObjectId.isValid(claimIdInput)) throw new ReimbursementError(400, 'Invalid claim ID');
  const claim = await reimbursementClaims().findOne({ _id: new ObjectId(claimIdInput) });
  if (!claim) throw new ReimbursementError(404, 'Reimbursement claim not found');
  if (!isDashboardUser && requesterUserId !== claim.userId && requesterUserId !== claim.managerUserId) {
    throw new ReimbursementError(403, 'You are not allowed to view this receipt');
  }
  if (!claim.receiptObjectKey) throw new ReimbursementError(404, 'This claim has no receipt');
  const receiptName = claim.receiptName ?? 'receipt';
  const url = await presignReceiptDownload(claim.receiptObjectKey, receiptName);
  return { url, receiptName, expiresIn: env.s3.presignTtl };
}

/**
 * Async because the receipt is handed over as a short-lived signed link, so the
 * app opens the file straight from storage rather than through the API. The
 * signing date is bucketed, so the same receipt keeps the same URL between
 * refreshes instead of looking like a new file each time.
 */
export async function toView(claim: ReimbursementClaim & { _id: ObjectId }, employee: User) {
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
    // A receipt that will not sign — a key removed from the bucket, an
    // environment without S3 — costs that one claim its download link, not the
    // whole list its response. Leave documents already work this way.
    receiptUrl: claim.receiptObjectKey
      ? await presignReceiptDownload(
          claim.receiptObjectKey,
          claim.receiptName ?? 'receipt',
        ).catch(() => undefined)
      : undefined,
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

async function requireEmployeeWithManager(userId: string) {
  const employee = await users().findOne({ userId });
  if (!employee) throw new ReimbursementError(404, 'Employee not found');
  if (!employee.managerUserId) {
    throw new ReimbursementError(409, 'A manager must be assigned before submitting a claim');
  }
  const manager = await users().findOne({ userId: employee.managerUserId });
  if (!manager || ['offboarded', 'terminated'].includes(manager.lifecycleStatus)) {
    throw new ReimbursementError(409, 'The assigned manager is not active');
  }
  return employee;
}

export class ReimbursementError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}
