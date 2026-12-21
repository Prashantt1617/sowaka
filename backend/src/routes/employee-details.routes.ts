import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { requireAuth } from '../middleware/auth.middleware';
import { EmployeeDetailsError, markFirstJob, myDetails, myDocumentFile, removeMyDocumentFile, saveMySection, uploadMyDocument } from '../services/employeeDetails.service';
import { contentDisposition, LifecycleOfferError, MULTER_FILE_LIMIT, UTF8_FILE_NAMES } from '../services/lifecycle/files';

/**
 * The employee's own documents and details (app: My Profile › Work detail), mounted at
 * `/employee-details`. `GET /` answers `{ enabled: false }` while features.employeeDetails
 * is off; every other route is 404 then.
 */
export const employeeDetailsRouter = Router();
employeeDetailsRouter.use(requireAuth);

function me(req: Request) {
  const user = req.auth?.user;
  if (!user?.org) throw new EmployeeDetailsError(409, 'Your account is not attached to a company');
  return { userId: user.userId, org: user.org };
}
const param = (req: Request, name: string) => String(req.params[name] ?? '');

/** Known errors answer `{ error }` with their status; anything else goes to the app's error handler. */
const handle = (fn: (req: Request, res: Response) => Promise<unknown>, status = 200) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const out = await fn(req, res);
      if (!res.headersSent) res.status(status).json(out);
    } catch (error) {
      if (error instanceof EmployeeDetailsError || error instanceof LifecycleOfferError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      next(error);
    }
  };

const oneFile = multer({ storage: multer.memoryStorage(), limits: { fileSize: MULTER_FILE_LIMIT, files: 1 }, ...UTF8_FILE_NAMES }).single('file');
const withFile = (req: Request, res: Response, next: NextFunction) => oneFile(req, res, (error) => {
  if (error) { res.status(400).json({ error: 'A file can be up to 10 MB' }); return; }
  next();
});

employeeDetailsRouter.get('/', handle(async (req) => myDetails(me(req))));
employeeDetailsRouter.put('/sections/:key', handle(async (req) => saveMySection(me(req), param(req, 'key'), (req.body ?? {}) as Record<string, unknown>)));
employeeDetailsRouter.post('/documents/:key/files', withFile, handle(async (req) => uploadMyDocument(me(req), param(req, 'key'), req.file as never), 201));
employeeDetailsRouter.post('/documents/:key/first-job', handle(async (req) => markFirstJob(me(req), param(req, 'key'))));
employeeDetailsRouter.delete('/documents/:key/files/:fileId', handle(async (req) => removeMyDocumentFile(me(req), param(req, 'key'), param(req, 'fileId'))));
employeeDetailsRouter.get('/files/:fileId', handle(async (req, res) => {
  const file = await myDocumentFile(me(req), param(req, 'fileId'));
  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Content-Disposition', contentDisposition(file.name));
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(file.bytes);
}));
