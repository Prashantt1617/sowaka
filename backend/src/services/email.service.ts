import nodemailer from 'nodemailer';
import { env } from '../config/env';
import { orgEmailAllowedNow } from './email-orgs';
import { users } from '../config/db';
import { logger } from '../utils/logger';

const transporter =
  env.zohoSmtp.user && env.zohoSmtp.pass
    ? nodemailer.createTransport({
        host: env.zohoSmtp.host,
        port: env.zohoSmtp.port,
        secure: env.zohoSmtp.secure,
        auth: {
          user: env.zohoSmtp.user,
          pass: env.zohoSmtp.pass,
        },
        connectionTimeout: 10_000,
        socketTimeout: 10_000,
      })
    : null;

/**
 * Whether this process may email an address at all.
 *
 * Checked here rather than at each caller so every route out — OTP,
 * notifications, anything added later — passes the same gate. An address with
 * no user record is refused while an allowlist is set: unrecognised is not the
 * same as safe, and email is the one channel that leaves the app and cannot be
 * recalled.
 *
 * Gated on `emailOrgs`, not `notifyOrgs`: push and in-app notifications are a
 * separate decision, and restricting mail must not silently mute an org's app.
 */
export async function isAllowedRecipient(
  email: string,
  /** The recipient's record when the caller has just read it: no second read. */
  known?: { org?: string } | null,
): Promise<boolean> {
  if (env.emailOrgs.length === 0) return true;
  const user =
    known !== undefined
      ? known
      : await users().findOne({ email: email.trim().toLowerCase() }, { projection: { _id: 0, org: 1 } });
  // On EMAIL_ORGS, or allowed by the company's own record (email-orgs.ts).
  const allowed = Boolean(user?.org && (await orgEmailAllowedNow(user.org)));
  if (!allowed) {
    logger.info('Email suppressed: recipient is outside EMAIL_ORGS', {
      recipient: maskEmail(email),
      org: user?.org ?? 'unknown',
      allowed: env.emailOrgs,
    });
  }
  return allowed;
}

export async function sendOtpEmail(
  email: string,
  otp: string,
  /** The recipient as sign-in already read them, so their org is not read again. */
  recipient?: { org?: string },
): Promise<void> {
  if (!(await isAllowedRecipient(email, recipient))) return;
  if (!transporter) {
    // Only a developer's own machine may stand in for SMTP, and only there is
    // the code itself safe to write down. Keyed off `isLocal` rather than
    // "not production" so a host with NODE_ENV unset — the default, and the
    // most likely to be misconfigured — fails loudly instead of quietly
    // printing sign-in codes for real accounts into the log.
    if (env.isLocal) {
      logger.warn('SMTP is not configured; using local OTP delivery', {
        recipient: maskEmail(email),
        otp,
      });
      return;
    }
    throw new Error('Zoho SMTP credentials are not configured');
  }

  const message = {
    from: env.zohoSmtp.from,
    to: email,
    subject: 'Your Sowaka Connect sign-in code',
    text: `Your Sowaka Connect sign-in code is ${otp}. It expires in ${env.otpTtlMinutes} minutes.`,
    html: `
      <div style="font-family:Arial,sans-serif;color:#2A2420;line-height:1.5">
        <h2 style="margin:0 0 12px">Sowaka Connect sign-in</h2>
        <p>Your 6-digit sign-in code is:</p>
        <div style="font-size:30px;font-weight:700;letter-spacing:6px;margin:16px 0">${otp}</div>
        <p>This code expires in ${env.otpTtlMinutes} minutes.</p>
      </div>
    `,
  };
  const smtpContext = {
    host: env.zohoSmtp.host,
    port: env.zohoSmtp.port,
    secure: env.zohoSmtp.secure,
    recipient: maskEmail(email),
  };

  for (let attempt = 1; attempt <= OTP_SEND_ATTEMPTS; attempt += 1) {
    try {
      // Each sendMail opens its own connection, so a retry starts fresh.
      await withDeadline(transporter.sendMail(message), OTP_ATTEMPT_DEADLINE_MS);
      if (attempt > 1) logger.info('SMTP delivery succeeded on retry', { ...smtpContext, attempt });
      return;
    } catch (error) {
      const retrying = attempt < OTP_SEND_ATTEMPTS && isTransientSmtpError(error);
      logger.error(retrying ? 'SMTP delivery failed, retrying' : 'SMTP delivery failed', { ...smtpContext, attempt }, error);
      if (retrying) {
        await new Promise((resolve) => setTimeout(resolve, OTP_RETRY_PAUSE_MS));
        continue;
      }
      if (env.isLocal && env.otpDevBypass) {
        logger.warn('Using local OTP bypass after SMTP failure', {
          recipient: maskEmail(email),
          otp,
        });
        return;
      }
      throw new OtpDeliveryError(error);
    }
  }
}

// Two attempts of at most ten seconds each stay inside CloudFront's 30 s origin
// timeout; a healthy send takes well under two.
const OTP_SEND_ATTEMPTS = 2;
const OTP_ATTEMPT_DEADLINE_MS = 10_000;
const OTP_RETRY_PAUSE_MS = 500;

/** The sign-in code could not be handed to SMTP; the caller turns this into a 503. */
export class OtpDeliveryError extends Error {
  constructor(public readonly cause: unknown) {
    super('Sign-in code email could not be delivered');
  }
}

function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('Timeout'), { code: 'ETIMEDOUT' })), ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

/** Worth one more try: the server stalled or dropped us, or said "try later". Bad credentials are not. */
function isTransientSmtpError(error: unknown): boolean {
  const { code, responseCode, message } = (error ?? {}) as { code?: string; responseCode?: number; message?: string };
  if (code === 'EAUTH' || code === 'EENVELOPE') return false;
  if (typeof responseCode === 'number') return responseCode >= 400 && responseCode < 500;
  return (
    ['ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'EDNS', 'ECONNRESET', 'ECONNREFUSED'].includes(code ?? '') ||
    /timeout|greeting/i.test(message ?? '')
  );
}

/**
 * Delivers the email copy that accompanies a notification.
 *
 * Unlike the OTP mail this never throws: an email that fails to send must not
 * fail the action that triggered it (approving leave, sharing feedback), and
 * the in-app notification has already been recorded regardless.
 */
export async function sendNotificationEmail(
  email: string,
  subject: string,
  body: string,
  /** Copied recipients, filtered by the same allowlist as the primary one. */
  cc: string[] = [],
): Promise<void> {
  if (!(await isAllowedRecipient(email))) return;
  const allowedCc: string[] = [];
  for (const address of [...new Set(cc.map((a) => a.trim().toLowerCase()).filter(Boolean))]) {
    if (address !== email.trim().toLowerCase() && (await isAllowedRecipient(address))) {
      allowedCc.push(address);
    }
  }
  if (!transporter) {
    logger.warn('SMTP is not configured; skipping notification email', {
      recipient: maskEmail(email),
      subject,
    });
    return;
  }

  try {
    await transporter.sendMail({
      from: env.zohoSmtp.from,
      to: email,
      ...(allowedCc.length ? { cc: allowedCc } : {}),
      subject,
      text: body,
      html: bodyToHtml(body),
    });
  } catch (error) {
    logger.error(
      'Notification email delivery failed',
      { recipient: maskEmail(email), subject },
      error,
    );
  }
}

/**
 * A one-off mail whose caller needs to know it was actually handed to SMTP,
 * because it will act on that (the Care digest clears what it mailed). Same
 * allowlist as every other mail. Never throws; false means not sent.
 */
export async function sendPlainEmail(email: string, subject: string, body: string): Promise<boolean> {
  if (!(await isAllowedRecipient(email))) return false;
  if (!transporter) {
    logger.warn('SMTP is not configured; email not sent', { recipient: maskEmail(email), subject });
    return false;
  }
  try {
    await transporter.sendMail({
      from: env.zohoSmtp.from,
      to: email,
      subject,
      text: body,
      html: bodyToHtml(body),
    });
    return true;
  } catch (error) {
    logger.error('Email delivery failed', { recipient: maskEmail(email), subject }, error);
    return false;
  }
}

/**
 * Renders the plain-text body as HTML: blank lines separate paragraphs, and a
 * line that is nothing but a URL becomes a link.
 */
function bodyToHtml(body: string): string {
  const paragraphs = body
    .split(/\n{2,}/)
    .map((block) => {
      const lines = block.split('\n').map((line) => {
        const trimmed = line.trim();
        if (/^https?:\/\/\S+$/.test(trimmed)) {
          const escaped = escapeHtml(trimmed);
          return `<a href="${escaped}" style="color:#0571A6">${escaped}</a>`;
        }
        return escapeHtml(line);
      });
      return `<p style="margin:0 0 14px">${lines.join('<br />')}</p>`;
    })
    .join('');
  return `<div style="font-family:Arial,sans-serif;color:#2A2420;line-height:1.5">${paragraphs}</div>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  const visible = local.slice(0, 2);
  return `${visible}${'*'.repeat(Math.max(1, local.length - visible.length))}@${domain}`;
}
