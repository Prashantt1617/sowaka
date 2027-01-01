import compression from 'compression';
import cors from 'cors';
import express, { Request } from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env';
import { errorHandler, notFoundHandler } from './middleware/error.middleware';
import { requestContext } from './middleware/request-context.middleware';
import { router } from './routes';
import { trackLiveRequests } from './services/background-pace';
import { redactTicket } from './services/scribble-ticket.service';
import { runWithRequestId } from './utils/optional';

export const app = express();

app.use(requestContext);
// Counts the requests in flight, so the background warm-up waits for a quiet moment (background-pace.ts).
app.use(trackLiveRequests);
app.use(helmet());
app.use(
  cors({
    // The fixed list, plus any company's own subdomain of the product domain.
    // No Origin header (curl, native apps) passes as before.
    // The Care web pages call in with the person's token from wherever they
    // are hosted, so that host is allowed too.
    origin: (origin, done) =>
      done(
        null,
        !origin ||
          env.corsOrigins.includes(origin) ||
          env.isDashboardOrigin(origin) ||
          (env.careWebBase.length > 0 && origin === env.careWebBase),
      ),
  }),
);
// A month of attendance for a large org is over a megabyte of JSON and
// compresses ten to one; every other response is small enough not to notice.
app.use(compression());
// An employee import carries the whole sheet (up to 2,000 rows).
app.use('/admin/employees/import', express.json({ limit: '5mb' }));
// A sheet of leave balances, every row and column of it, like the employee import.
app.use('/admin/leave-balances/import', express.json({ limit: '5mb' }));
// A month of expenses for everyone (Manpower costing): the grid's save, or a sheet's rows.
app.use('/admin/payroll/manpower-cost', express.json({ limit: '5mb' }));
app.use('/admin/payroll/monthly-costing/bills/import', express.json({ limit: '5mb' }));
// A question to Suwi may carry one file: an image up to 5 MB (base64) or a spreadsheet's rows.
app.use('/suwi/ask', express.json({ limit: '8mb' }));
// A drawn signature on the portal is an image (base64).
app.use('/portal/letters', express.json({ limit: '2mb' }));
// The final settlement PDF HR emails from the Offboarding board (base64, up to 10 MB).
app.use('/admin/lifecycle/offboarding', express.json({ limit: '15mb' }));
// Secret Santa's sheet of people (up to 2,000 rows of name, email and phone).
app.use('/admin/engagement/games/santa/people', express.json({ limit: '2mb' }));
// Meta's WhatsApp webhook is signed over its exact bytes: kept raw here, so express.json leaves it alone.
app.use('/whatsapp/webhook', express.raw({ type: '*/*', limit: '1mb' }));
app.use(express.json());
morgan.token('request-id', (req) => (req as Request).requestId ?? '-');
// A Scribble page reloads itself with a credential in its query string
// (`/play/scribble?ticket=…`); the access log must not keep it.
// Nor the verify token Meta sends when the WhatsApp webhook is saved.
// Nor a device or integration key someone put in the address by mistake (they belong in a header).
morgan.token('url', (req) => redactTicket((req as Request).originalUrl ?? req.url ?? '').replace(/([?&]hub\.verify_token=)[^&#\s]*/gi, '$1[redacted]').replace(/swk_(api|dev)_[A-Za-z0-9_-]+/g, 'swk_$1_[redacted]'));
app.use(
  morgan(
    env.nodeEnv === 'production'
      ? ':remote-addr :method :url :status :response-time ms requestId=:request-id'
      : ':method :url :status :response-time ms requestId=:request-id',
  ),
);

// So a service deep in a route can log which request it was serving.
app.use((req, _res, next) => runWithRequestId(req.requestId, next));
app.use(router);

app.use(notFoundHandler);
app.use(errorHandler);
