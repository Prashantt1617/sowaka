import { NextFunction, Request, Response } from 'express';
import { ObjectId } from 'mongodb';
import { receiptFiles } from '../middleware/reimbursement-upload.middleware';
import { readBillsForClaim } from '../services/bill-autofill.service';
import { groupClaimProject } from '../services/claim-projects.service';
import {
  createReimbursementBatch,
  createReimbursementClaim,
  getManagerReimbursementInbox,
  getMyReimbursementClaims,
  getReceiptDownloadUrl,
  ReimbursementError,
} from '../services/reimbursement.service';

export async function createReimbursement(req: Request, res: Response, next: NextFunction) {
  try {
    const claim = await createReimbursementClaim(requireUserId(req), {
      expenseDate: String(req.body.expenseDate ?? ''),
      amount: req.body.amount,
      category: String(req.body.category ?? ''),
      receiptName: req.body.receiptName == null ? undefined : String(req.body.receiptName),
      receipts: receiptFiles(req).map((file) => ({
        originalName: file.originalname,
        contentType: file.mimetype,
        size: file.size,
        bytes: file.buffer,
      })),
      project: req.body.project == null ? undefined : String(req.body.project),
      note: req.body.note == null ? undefined : String(req.body.note),
      bills: req.body.bills == null ? undefined : String(req.body.bills),
      receiptRefs: req.body.receiptRefs == null ? undefined : String(req.body.receiptRefs),
    });
    if (!claim) throw new Error('claim not made');
    res.status(201).json({ success: true, claim });
    // The typed project is grouped after the answer has gone: sending a claim never waits on it.
    if (claim.project) void groupClaimProject(new ObjectId(claim.id));
  } catch (error) {
    next(error);
  }
}

/** Bills sent together, one claim per type (features.billAutofill). */
export async function createReimbursementBatchClaims(req: Request, res: Response, next: NextFunction) {
  try {
    const batch = await createReimbursementBatch(requireUserId(req), {
      claims: String(req.body.claims ?? ''),
      project: req.body.project == null ? undefined : String(req.body.project),
      note: req.body.note == null ? undefined : String(req.body.note),
      receipts: receiptFiles(req).map((file) => ({
        originalName: file.originalname,
        contentType: file.mimetype,
        size: file.size,
        bytes: file.buffer,
      })),
    });
    res.status(201).json({ success: true, ...batch });
    // Grouped one after another, so the first claim's project is there for the rest.
    void (async () => {
      for (const claim of batch.claims) if (claim.project) await groupClaimProject(new ObjectId(claim.id)).catch(() => undefined);
    })();
  } catch (error) {
    next(error);
  }
}

/** The bills a person is about to claim, read to fill the form (features.billAutofill). Nothing is saved as a claim. */
export async function readClaimBills(req: Request, res: Response, next: NextFunction) {
  try {
    const read = await readBillsForClaim(requireUserId(req), receiptFiles(req).map((file) => ({
      originalName: file.originalname,
      contentType: file.mimetype,
      bytes: file.buffer,
    })));
    res.json({ success: true, ...read });
  } catch (error) {
    next(error);
  }
}

export async function listMyReimbursements(req: Request, res: Response, next: NextFunction) {
  try {
    res
      .status(200)
      .json({ success: true, claims: await getMyReimbursementClaims(requireUserId(req)) });
  } catch (error) {
    next(error);
  }
}

export async function listReimbursementInbox(req: Request, res: Response, next: NextFunction) {
  try {
    res
      .status(200)
      .json({ success: true, claims: await getManagerReimbursementInbox(requireUserId(req)) });
  } catch (error) {
    next(error);
  }
}

export async function getReimbursementReceiptUrl(req: Request, res: Response, next: NextFunction) {
  try {
    const receipt = await getReceiptDownloadUrl(
      requireUserId(req),
      String(req.params.claimId ?? ''),
      req.auth?.dashboardAccess === true,
      Number(req.query.index ?? 0),
    );
    res.status(200).json({ success: true, receipt });
  } catch (error) {
    next(error);
  }
}

function requireUserId(req: Request) {
  if (!req.auth?.userId) throw new ReimbursementError(401, 'Authentication required');
  return req.auth.userId;
}
