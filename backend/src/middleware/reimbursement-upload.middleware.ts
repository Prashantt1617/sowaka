import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { ReimbursementError } from '../services/reimbursement.service';

// `receipt`: the one file older apps send. `receipts`: several, in the order
// picked (features.claimProjects; the service holds other companies to one).
const receiptUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 10 },
}).fields([
  { name: 'receipt', maxCount: 1 },
  { name: 'receipts', maxCount: 10 },
]);

/** The files sent with a claim, whichever field they came in. */
export function receiptFiles(request: Request): Express.Multer.File[] {
  const files = request.files as Record<string, Express.Multer.File[]> | undefined;
  return [...(files?.receipt ?? []), ...(files?.receipts ?? [])];
}

export function uploadReimbursementReceipt(
  request: Request,
  response: Response,
  next: NextFunction,
) {
  receiptUpload(request, response, (error) => {
    if (!error) {
      for (const file of receiptFiles(request)) {
        const contentType = detectContentType(file.buffer);
        if (!contentType) {
          next(new ReimbursementError(400, `${file.originalname || 'A receipt'} must be a PDF, JPEG, or PNG file`));
          return;
        }
        file.mimetype = contentType;
      }
      next();
      return;
    }
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      next(new ReimbursementError(413, 'Each receipt must be 5 MB or smaller'));
      return;
    }
    if (error instanceof multer.MulterError && (error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_UNEXPECTED_FILE')) {
      next(new ReimbursementError(400, 'A claim can carry up to 10 receipts'));
      return;
    }
    next(
      new ReimbursementError(
        400,
        error instanceof Error ? error.message : 'Receipt upload is invalid',
      ),
    );
  });
}

function detectContentType(bytes: Buffer) {
  if (bytes.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (bytes.subarray(0, pngSignature.length).equals(pngSignature)) return 'image/png';
  return undefined;
}
