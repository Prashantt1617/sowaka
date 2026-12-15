import { Request, Response, Router } from 'express';
import { env } from '../config/env';
import { handleWhatsappWebhook, relayWebhook, validAisensySecret, validWebhookSignature } from '../services/whatsapp.service';
// The backlog acts on incoming messages: loading it here puts its handlers in place.
import '../services/whatsappBacklog.service';
import { logger } from '../utils/logger';

/**
 * Meta's webhook for the WhatsApp number (services/whatsapp.service.ts). Public:
 * Meta calls it, nobody signs in.
 *
 * - GET  /whatsapp/webhook: Meta's one-time check when the address is saved in
 *   the app dashboard; answered only with the verify token from `.env`.
 * - POST /whatsapp/webhook: delivery updates and replies. The body arrives raw
 *   (app.ts) so the signature is checked against the exact bytes Meta signed.
 * - POST /whatsapp/aisensy/<secret>: the same from AiSensy, the provider the
 *   number is connected through. It does not sign, so the address ends in a
 *   secret (AISENSY_WEBHOOK_SECRET). AiSensy holds one address per number:
 *   each call is answered at once and then passed on, byte for byte, to the
 *   address that was there before (WHATSAPP_RELAY_URL), unless a flow here
 *   took every message in it (the backlog).
 */
export const whatsappRouter = Router();

whatsappRouter.get('/webhook', (req: Request, res: Response) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && env.whatsapp.verifyToken && token === env.whatsapp.verifyToken && typeof challenge === 'string') {
    res.status(200).type('text/plain').send(challenge);
    return;
  }
  res.sendStatus(403);
});

whatsappRouter.post('/webhook', async (req: Request, res: Response) => {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!validWebhookSignature(raw, req.header('x-hub-signature-256'))) {
    logger.warn('WhatsApp webhook refused: bad or missing signature', { bytes: raw.length });
    res.sendStatus(401);
    return;
  }
  let body: unknown;
  try {
    body = JSON.parse(raw.toString('utf8'));
  } catch {
    res.sendStatus(400);
    return;
  }
  try {
    await handleWhatsappWebhook(body);
    res.sendStatus(200);
  } catch (e) {
    // Not 200, so Meta sends it again; handling is safe to repeat.
    logger.error('WhatsApp webhook failed', {}, e);
    res.sendStatus(500);
  }
});

/** The names in a call, without what they hold: enough to learn a shape not known here, nothing of what was said. */
function outline(value: unknown, depth = 4): unknown {
  if (depth === 0 || value === null || typeof value !== 'object') return typeof value;
  if (Array.isArray(value)) return value.length ? [outline(value[0], depth - 1)] : [];
  return Object.fromEntries(Object.entries(value).slice(0, 20).map(([k, v]) => [k, outline(v, depth - 1)]));
}

// Some providers call the address once with GET when it is saved.
whatsappRouter.get('/aisensy/:secret', (req: Request, res: Response) => {
  if (!validAisensySecret(String(req.params.secret))) { res.sendStatus(404); return; }
  const challenge = req.query['hub.challenge'];
  res.status(200).type('text/plain').send(typeof challenge === 'string' ? challenge : 'ok');
});

whatsappRouter.post('/aisensy/:secret', async (req: Request, res: Response) => {
  if (!validAisensySecret(String(req.params.secret))) { res.sendStatus(404); return; }
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  let taken = false;
  let body: unknown;
  let readable = true;
  // A parse error quotes what it could not read: only the size is logged.
  try { body = JSON.parse(raw.toString('utf8')); } catch { readable = false; }
  try {
    if (!readable) {
      logger.warn('WhatsApp webhook from AiSensy is not JSON', { bytes: raw.length });
    } else {
      const result = await handleWhatsappWebhook(body);
      taken = result.taken;
      if (!result.understood) logger.warn('WhatsApp webhook from AiSensy in a shape not known here', { bytes: raw.length, outline: outline(body) });
    }
  } catch (e) {
    // Ours to fix, not the sender's or the relay's: answered and passed on all the same.
    logger.error('WhatsApp webhook from AiSensy failed here', { bytes: raw.length }, e);
  }
  res.sendStatus(200);
  if (!taken) void relayWebhook(raw, req.headers);
});
