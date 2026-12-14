import { NextFunction, Request, Response } from 'express';
import {
  getCurrentAuthUser,
  getTeammates,
  requestLoginOtp,
  revokeSession,
  verifyLoginOtp,
} from '../services/auth.service';

export async function requestOtp(req: Request, res: Response, next: NextFunction) {
  try {
    // The work email, or a mobile number where the company signs in on
    // WhatsApp. Apps send either in `email`.
    const identifier = String(req.body.email ?? req.body.phone ?? '');
    const { channel, mobileEnding } = await requestLoginOtp(identifier);
    res.status(200).json({
      success: true,
      // Where the code went, so the app can say so: 'email' or 'whatsapp'
      // (then with the last two digits of the mobile it went to).
      channel,
      ...(mobileEnding ? { mobileEnding } : {}),
      message: channel === 'whatsapp'
        ? 'Your sign-in code is on WhatsApp.'
        : 'If the email is valid, a sign-in code has been sent.',
    });
  } catch (error) {
    next(error);
  }
}

export async function logout(req: Request, res: Response, next: NextFunction) {
  try {
    await revokeSession(req.auth?.token ?? '');
    res.status(204).send();
  } catch (error) {
    next(error);
  }
}

export async function currentUser(req: Request, res: Response, next: NextFunction) {
  try {
    const user = await getCurrentAuthUser(req.auth?.userId ?? '', req.auth?.user);
    res.status(200).json({ success: true, user });
  } catch (error) {
    next(error);
  }
}

export async function teammates(req: Request, res: Response, next: NextFunction) {
  try {
    // The tag picker needs the whole company, not the handful the welcome
    // screen shows, so the caller sets its own page size.
    const requested = Number(req.query.limit);
    const limit = Number.isInteger(requested) ? Math.min(Math.max(requested, 1), 500) : undefined;
    // Asked with a page size, it is the tag picker, and that is the whole
    // company — the apps already out ask exactly that way, so they get
    // everyone without an update. Without one, the welcome screen's team.
    const scope = req.query.scope === 'company' || limit !== undefined ? 'company' : 'team';
    // The viewer as the auth check just read them: no second read of them.
    const result = await getTeammates(req.auth?.userId ?? '', limit, scope, req.auth?.user);
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
}

export async function verifyOtp(req: Request, res: Response, next: NextFunction) {
  try {
    const email = String(req.body.email ?? req.body.phone ?? '');
    const otp = String(req.body.otp ?? '');
    const result = await verifyLoginOtp(email, otp);
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
}
