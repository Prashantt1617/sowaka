import { billAutofillOn } from '../services/bill-autofill.service';
import { claimProjectsOn } from '../services/claim-projects.service';
import { MAX_BATCH_BILLS, MAX_CLAIM_RECEIPTS } from '../services/reimbursement.service';
import { requireOrg } from '../services/shift.service';
import type { NextFunction, Request, Response } from 'express';
import {
  createReimbursementType,
  deleteReimbursementType,
  listClaimableReimbursementTypes,
  listReimbursementTypes,
  updateReimbursementType,
} from '../services/reimbursement-type.service';

function callerId(req: Request): string {
  return String(req.auth?.userId ?? '');
}

export async function listReimbursementTypesHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.json({ success: true, types: await listReimbursementTypes(callerId(req)) });
  } catch (error) { next(error); }
}

/** The app's picker: the types an expense claim can be raised against (no FBP bill types). */
export async function listClaimableReimbursementTypesHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const org = requireOrg(callerId(req));
    const [types, projectsOn, autofillOn] = await Promise.all([
      listClaimableReimbursementTypes(callerId(req)),
      org.then(claimProjectsOn),
      org.then(billAutofillOn),
    ]);
    // The claim form reads its shape here (fetched each time it opens, unlike sign-in's
    // features): a typed project and several receipts where features.claimProjects is on.
    res.json({ success: true, types, claimProjects: projectsOn, maxReceipts: autofillOn ? MAX_BATCH_BILLS : projectsOn ? MAX_CLAIM_RECEIPTS : 1, billAutofill: autofillOn });
  } catch (error) { next(error); }
}

export async function createReimbursementTypeHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const type = await createReimbursementType(callerId(req), req.body ?? {});
    res.status(201).json({ success: true, type });
  } catch (error) { next(error); }
}

export async function updateReimbursementTypeHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const type = await updateReimbursementType(callerId(req), String(req.params.typeId ?? ''), req.body ?? {});
    res.json({ success: true, type });
  } catch (error) { next(error); }
}

export async function deleteReimbursementTypeHandler(req: Request, res: Response, next: NextFunction) {
  try {
    await deleteReimbursementType(callerId(req), String(req.params.typeId ?? ''));
    res.json({ success: true });
  } catch (error) { next(error); }
}
