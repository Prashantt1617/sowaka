import type { ObjectId } from 'mongodb';

export type ReimbursementStatus = 'pending' | 'approved' | 'declined' | 'paid';

/** One file sent with a claim (a photo or a PDF). */
export interface ClaimReceipt {
  name: string;
  objectKey: string;
  contentType: string;
  size: number;
  /**
   * The bill's own date, amount and shop (features.billAutofill): read from the bill
   * and checked by the person before sending. Absent on claims without bill rows.
   */
  date?: string;
  amount?: number;
  vendor?: string;
}

export interface ReimbursementClaim {
  userId: string;
  /** Their manager when the request was made; empty when HR decides (no manager, or the manager had left). */
  managerUserId?: string;
  expenseDate: Date;
  amount: number;
  /**
   * The reimbursement type this claim is against, stored lowercased by name.
   * The list is per-org and HR-owned (see `ReimbursementType`), so this is a
   * free string rather than a union — a claim keeps reading correctly even
   * after the type behind it is renamed or switched off.
   */
  category: string;
  receiptName?: string;
  receiptObjectKey?: string;
  receiptContentType?: string;
  receiptSize?: number;
  /**
   * Every file sent with the claim, in the order picked (features.claimProjects:
   * up to 10). The first is also kept in the receipt* fields above, so readers
   * that know one receipt (payroll, Suwi's bill tools, older apps) still find it.
   * Absent on claims made before 15 Dec 2026: those have the one receipt above.
   */
  receipts?: ClaimReceipt[];
  /** The project as the employee typed it (features.claimProjects). Never rewritten. */
  projectInput?: string;
  /**
   * Claims sent together from one set of bills (features.billAutofill), one per
   * claim type, share this id; the dashboard shows them as one card.
   */
  batchId?: string;
  /** The bills' own total when it was over the type's cap and the claim was cut to the cap. */
  billsTotal?: number;
  /**
   * The project this claim is grouped under (`claim_projects`), set after the
   * claim is saved: by an earlier identical wording, by Suwi, or by HR moving it.
   * Absent: not grouped yet, or not a project (see projectBy).
   */
  projectId?: ObjectId;
  /** How projectId was set; 'none' means the typed text is not a project name. */
  projectBy?: 'match' | 'suwi' | 'new' | 'hr' | 'none';
  note?: string;
  /** Made by Payroll from a sheet (features.payrollFromSheet): the Reimbursement column of that pay month, approved by HR's Confirm. */
  fromSheet?: { period: string };
  managerNote?: string; // override note captured when decided from the dashboard
  status: ReimbursementStatus;
  decidedByUserId?: string;
  decidedByRole?: 'manager' | 'admin'; // reimbursements are always decided from the dashboard ('admin')
  decidedAt?: Date;
  paidAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}
