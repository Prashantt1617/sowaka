import { Router, type Request, type Response, type NextFunction } from 'express';
import { IntegrationError, integrationEmployees, integrationKeyFor, noteIntegrationCall } from '../services/integration.service';

/**
 * Read-only APIs a company's own server calls with an integration key
 * (integration.service.ts, docs/integration-api.md). No sign-in: the call carries
 * the key as `Authorization: Bearer <key>` or `x-api-key`, never in the address.
 *
 *   GET /integrations/v1/employees
 */
export const integrationRouter = Router();

const keyOf = (req: Request) => String(req.header('x-api-key') ?? req.header('authorization') ?? '');

function refuse(error: unknown, req: Request, res: Response, next: NextFunction) {
  if (!(error instanceof IntegrationError)) { next(error); return; }
  if (error.retryAfterSeconds) res.set('Retry-After', String(error.retryAfterSeconds));
  res.status(error.statusCode).json({ success: false, message: error.message, requestId: req.requestId });
}

integrationRouter.get('/v1/employees', async (req, res, next) => {
  // People's names and emails: no cache between the server and the caller may keep them.
  res.set('Cache-Control', 'no-store');
  try {
    const key = await integrationKeyFor(keyOf(req), 'employees:read');
    const employees = await integrationEmployees(key.org);
    await noteIntegrationCall(key, 'employees:read', employees.length);
    res.json({ success: true, company: key.org, generatedAt: new Date().toISOString(), count: employees.length, employees });
  } catch (error) {
    refuse(error, req, res, next);
  }
});
