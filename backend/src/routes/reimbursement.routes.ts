import { Router } from 'express';
import {
  createReimbursement,
  getReimbursementReceiptUrl,
  listMyReimbursements,
  listReimbursementInbox,
  readClaimBills,
  createReimbursementBatchClaims,
} from '../controllers/reimbursement.controller';
import { listClaimableReimbursementTypesHandler } from '../controllers/reimbursement-type.controller';
import { requireAuth } from '../middleware/auth.middleware';
import { uploadClaimBatch, uploadReimbursementReceipt } from '../middleware/reimbursement-upload.middleware';

export const reimbursementRouter = Router();
reimbursementRouter.use(requireAuth);
// The types this org offers, with their caps — the app's picker reads this.
// FBP bill types are not among them: those bills go up from the app's FBP page.
reimbursementRouter.get('/types', listClaimableReimbursementTypesHandler);
reimbursementRouter.post('/', uploadReimbursementReceipt, createReimbursement);
// The bills picked first, read to fill the claim form (features.billAutofill); no claim is made.
reimbursementRouter.post('/read-bills', uploadReimbursementReceipt, readClaimBills);
reimbursementRouter.post('/batch', uploadClaimBatch, createReimbursementBatchClaims);
reimbursementRouter.get('/mine', listMyReimbursements);
reimbursementRouter.get('/inbox', listReimbursementInbox);
reimbursementRouter.get('/:claimId/receipt-url', getReimbursementReceiptUrl);
// Reimbursement decisions are made ONLY from the HR dashboard — see /admin routes.
