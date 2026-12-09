import { Request, Response, Router } from 'express';
import { env } from '../config/env';
import { handleWhatsappWebhook, validWebhookSignature } from '../services/whatsapp.service';
import { logger } from '../utils/logger';

/**
 * Meta's webhook for the WhatsApp number (services/whatsapp.service.ts). Public:
 * Meta calls it, nobody signs in.
 *
 * - GET  /whatsapp/webhook: Meta's one-time check when the address is saved in
 *   the app dashboard; answered only with the verify token from `.env`.
 * - POST /whatsapp/webhook: delivery updates and replies. The body arrives raw
 *   (app.ts) so the signature is checked against the exact bytes Meta signed.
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
