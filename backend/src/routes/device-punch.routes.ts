import { Router } from 'express';
import { DevicePunchError, ingestDevicePunches } from '../services/device-punch.service';

/**
 * A company's own computer sending its attendance machine's punches
 * (device-punch.service.ts). No sign-in: the call carries a device key, as
 * `Authorization: Bearer <key>` or `x-device-key`. Mounted at
 * `/attendance/punch/device`: under `/attendance/punch`, so like the app's
 * punch it drops no company-wide kept answers (lifecycle/readCache.ts).
 *
 *   POST /attendance/punch/device   { punches: [{ id: "<employee ID>", at: "2026-12-10T09:02:11" }] }
 */
export const devicePunchRouter = Router();

devicePunchRouter.post('/', async (req, res, next) => {
  try {
    const key = String(req.header('x-device-key') ?? req.header('authorization') ?? '');
    res.json({ success: true, ...(await ingestDevicePunches(key, req.body)) });
  } catch (error) {
    if (error instanceof DevicePunchError) {
      res.status(error.statusCode).json({ success: false, message: error.message, requestId: req.requestId });
      return;
    }
    next(error);
  }
});
