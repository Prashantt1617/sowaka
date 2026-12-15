/**
 * Payroll blockers on WhatsApp (features.payrollWhatsapp): what stops the month's run from being
 * submitted, counted, sent to the HR people who asked for it from the Payroll Runs page.
 *
 * Counts only, never names or amounts: who is missing what stays on the dashboard, one tap away
 * (the message's button). Sent through the `payroll_blockers` template (a utility template,
 * approved in AiSensy) by whatsapp.service.ts, so every send passes the same gates and is logged in
 * whatsapp_messages: the company list, features.whatsapp, a valid mobile, and the person's own
 * agreement (switching the alerts on from the page is that agreement).
 *
 * Two ways out:
 *  - the page's "Send blockers on WhatsApp", for one run, now;
 *  - each morning at 10:00 IST from `payrollBlockerAlerts.daysBeforePayDay` days before the run's
 *    pay day until pay day, while the run still has blockers. Not set: no morning message. A
 *    company without a pay schedule gets none either (its pay day is not known).
 */
import { ObjectId } from 'mongodb';
import { companies, payrollRuns, payslips, users, whatsappMessages } from '../config/db';
import type { PayrollRun, Payslip } from '../models/payrollRun.model';
import type { User } from '../models/user.model';
import { logger } from '../utils/logger';
import { hasPayrollAccess } from './payrollAccess.service';
import { blockersOfRun, fixableCount, payDateOf, type RunBlockers } from './payrollBlockers.service';
import { hasOptedIn, orgAllowed, sendTemplate, whatsappConfigured, whatsappPhone } from './whatsapp.service';

/** The approved template: see docs/notifications/payroll-blockers-whatsapp.md for its words. */
export const PAYROLL_BLOCKERS_TEMPLATE = 'payroll_blockers';
const FLOW = 'payroll_blockers';
/** A second press of the button within this long does not message the same person again. */
const BUTTON_GAP_MS = 10 * 60_000;
const MAX_DAYS_BEFORE = 15;
const OPEN_STATUSES = ['draft', 'pending_approval'];

export class PayrollWhatsappError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message);
  }
}

type Run = PayrollRun & { _id: ObjectId };
type Person = Pick<User, 'userId' | 'org' | 'name' | 'phone' | 'whatsappOptIn' | 'whatsappOptOut' | 'dashboardAccess' | 'dashboardAdmin' | 'dashboardTabs' | 'lifecycleStatus' | 'payrollBlockersOnWhatsapp'>;

const istToday = (at = new Date()) => new Date(at.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const niceDate = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthLabel = (p: string) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)) - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const people = (n: number) => (n === 0 ? 'none' : n === 1 ? '1 person' : `${n} people`);

const PERSON_FIELDS = {
  _id: 0, userId: 1, org: 1, name: 1, phone: 1, whatsappOptIn: 1, whatsappOptOut: 1,
  dashboardAccess: 1, dashboardAdmin: 1, dashboardTabs: 1, lifecycleStatus: 1, payrollBlockersOnWhatsapp: 1,
} as const;

async function companyOf(org: string) {
  return companies().findOne({ id: org }, { projection: { _id: 0, id: 1, name: 1, features: 1, paySchedule: 1, payrollBlockerAlerts: 1 } });
}

/** Whether the company has the alerts switched on, and whether WhatsApp can reach its people at all. */
function statusOf(company: Awaited<ReturnType<typeof companyOf>>) {
  const on = company?.features?.payrollWhatsapp === true;
  const whatsappReady = on && company?.features?.whatsapp === true && whatsappConfigured() && orgAllowed(company?.id);
  return { on, whatsappReady };
}

/** The people who asked for the alerts and may still see payroll. */
async function recipientsOf(org: string): Promise<Person[]> {
  const asked = await users().find({ org, payrollBlockersOnWhatsapp: { $exists: true } } as never, { projection: PERSON_FIELDS }).toArray() as unknown as Person[];
  return asked.filter((u) => hasPayrollAccess(u) && u.lifecycleStatus !== 'offboarded' && u.lifecycleStatus !== 'terminated');
}

/** The runs not yet submitted for good, earliest month first. */
async function openRuns(org: string): Promise<Run[]> {
  return (await payrollRuns().find({ org, status: { $in: OPEN_STATUSES } } as never).sort({ period: 1 }).toArray()) as Run[];
}

// ———————————————————————————————————————————— the page's settings

export interface PayrollWhatsappSettings {
  /** features.payrollWhatsapp: off means the page shows nothing of this. */
  on: boolean;
  /** WhatsApp can reach this company's people (features.whatsapp, the server's company list and keys). */
  whatsappReady: boolean;
  me: { subscribed: boolean; hasMobile: boolean; mobileEnding: string | null };
  /** How many people get the alerts. */
  recipients: number;
  /** From how many days before pay day the morning message goes; null: no morning message. */
  daysBeforePayDay: number | null;
  /** The company's pay day as its pay schedule says; null: not set up (so no morning message). */
  payDay: 'last_day' | number | null;
  /** The earliest run not yet submitted for good, and its pay day. */
  openRun: { id: string; period: string; payDate: string | null } | null;
}

export async function payrollWhatsappSettings(userId: string): Promise<PayrollWhatsappSettings> {
  const me = await users().findOne({ userId }, { projection: PERSON_FIELDS });
  if (!me?.org) throw new PayrollWhatsappError(409, 'You are not attached to a company');
  const company = await companyOf(me.org);
  const { on, whatsappReady } = statusOf(company);
  const mobile = whatsappPhone(me.phone);
  const [recipients, runs] = on ? await Promise.all([recipientsOf(me.org), openRuns(me.org)]) : [[], []];
  const days = company?.payrollBlockerAlerts?.daysBeforePayDay;
  const run = runs[0];
  return {
    on,
    whatsappReady,
    me: { subscribed: Boolean(me.payrollBlockersOnWhatsapp), hasMobile: Boolean(mobile), mobileEnding: mobile ? mobile.slice(-2) : null },
    recipients: recipients.filter((u) => whatsappPhone(u.phone)).length,
    daysBeforePayDay: typeof days === 'number' ? days : null,
    payDay: company?.paySchedule?.payDay ?? null,
    openRun: run ? { id: run._id.toHexString(), period: run.period, payDate: payDateOf(company?.paySchedule, run.period) } : null,
  };
}

/**
 * The page's two settings: this person's own alerts (switching them on is their agreement to the
 * messages, kept as their WhatsApp opt-in), and the company's morning message (`daysBeforePayDay`,
 * 1–15, or null for none).
 */
export async function updatePayrollWhatsappSettings(userId: string, body: { subscribe?: unknown; daysBeforePayDay?: unknown }): Promise<PayrollWhatsappSettings> {
  const me = await users().findOne({ userId }, { projection: PERSON_FIELDS });
  if (!me?.org) throw new PayrollWhatsappError(409, 'You are not attached to a company');
  const company = await companyOf(me.org);
  if (!statusOf(company).on) throw new PayrollWhatsappError(403, 'Payroll alerts on WhatsApp are not switched on for your company');
  const now = new Date();
  if (body.subscribe === true) {
    if (!whatsappPhone(me.phone)) throw new PayrollWhatsappError(400, 'Add your mobile number on your profile first');
    const set: Record<string, unknown> = { payrollBlockersOnWhatsapp: { at: now } };
    if (!hasOptedIn(me)) set.whatsappOptIn = { at: now, source: 'dashboard', byUserId: userId };
    await users().updateOne({ userId, org: me.org }, { $set: set });
  } else if (body.subscribe === false) {
    await users().updateOne({ userId, org: me.org }, { $unset: { payrollBlockersOnWhatsapp: '' } });
  }
  if (body.daysBeforePayDay !== undefined) {
    if (body.daysBeforePayDay === null) {
      await companies().updateOne({ id: me.org }, { $unset: { 'payrollBlockerAlerts.daysBeforePayDay': '' }, $set: { 'payrollBlockerAlerts.updatedAt': now, 'payrollBlockerAlerts.updatedByUserId': userId } });
    } else {
      const days = Number(body.daysBeforePayDay);
      if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS_BEFORE) throw new PayrollWhatsappError(400, `Days before pay day must be a whole number from 1 to ${MAX_DAYS_BEFORE}`);
      await companies().updateOne({ id: me.org }, { $set: { 'payrollBlockerAlerts.daysBeforePayDay': days, 'payrollBlockerAlerts.updatedAt': now, 'payrollBlockerAlerts.updatedByUserId': userId } });
    }
  }
  return payrollWhatsappSettings(userId);
}

// ———————————————————————————————————————————— the message

/** The template's values, in order ({{1}}…{{8}}), and the words the person sees, for the log. */
export function messageOf(companyName: string, run: Pick<PayrollRun, 'period'>, b: RunBlockers, payDate: string | null) {
  const other: string[] = [];
  if (b.noTaxRatesFy) other.push(`income tax rates not set up for FY ${b.noTaxRatesFy}`);
  if (b.staleClaims) other.push(`${b.staleClaims} expense claim${b.staleClaims === 1 ? '' : 's'} changed since the run was calculated`);
  const params = [
    monthLabel(run.period),
    companyName,
    people(b.noBank.length),
    people(b.noPan.length),
    people(b.noUan.length),
    people(b.noPayslip.length),
    other.length ? other.join('; ') : 'none',
    payDate ? niceDate(payDate) : 'not set up',
  ];
  const preview = [
    `Payroll for ${params[0]} can't be submitted yet`,
    params[1],
    '',
    `No bank account: ${params[2]}`,
    `No PAN: ${params[3]}`,
    `PF deducted but no UAN: ${params[4]}`,
    `Active salary but no payslip: ${params[5]}`,
    `Other: ${params[6]}`,
    '',
    `Pay day: ${params[7]}. Fix these on the dashboard, recalculate the run, then submit.`,
  ].join('\n');
  return { params, preview };
}

export interface BlockerSendResult {
  blocked: boolean;
  /** How many things HR has to fix (a pay period still running is not counted). */
  count: number;
  sent: string[];
  skipped: { name: string; reason: string }[];
}

const SKIP_WORDS: Record<string, string> = {
  org_not_allowed: 'WhatsApp is not open to this company on the server',
  feature_off: 'WhatsApp is switched off for this company',
  no_phone: 'no mobile number on their profile',
  no_opt_in: 'they replied STOP on WhatsApp',
  not_configured: 'WhatsApp is not set up on the server',
};

async function sendFor(org: string, run: Run, trigger: 'button' | 'morning', byUserId: string | undefined, today: string): Promise<BlockerSendResult> {
  const company = await companyOf(org);
  const slips = (await payslips().find({ org, runId: run._id.toHexString() }).toArray()) as (Payslip & { _id: ObjectId })[];
  const blockers = await blockersOfRun(org, today, run, slips);
  const count = fixableCount(blockers);
  if (!count) return { blocked: false, count, sent: [], skipped: [] };
  const { params, preview } = messageOf(company?.name ?? org, run, blockers, payDateOf(company?.paySchedule, run.period));
  const runId = run._id.toHexString();
  const since = trigger === 'button' ? new Date(Date.now() - BUTTON_GAP_MS) : new Date(Date.parse(`${today}T00:00:00+05:30`));
  const result: BlockerSendResult = { blocked: true, count, sent: [], skipped: [] };
  for (const person of await recipientsOf(org)) {
    const already = await whatsappMessages().countDocuments({
      org, userId: person.userId, 'context.flow': FLOW, 'context.runId': runId,
      status: { $in: ['sending', 'sent', 'delivered', 'read'] }, createdAt: { $gte: since },
    } as never);
    if (already) {
      result.skipped.push({ name: person.name, reason: trigger === 'button' ? 'sent to them in the last few minutes' : 'already sent today' });
      continue;
    }
    const sent = await sendTemplate(
      {
        userId: person.userId,
        template: PAYROLL_BLOCKERS_TEMPLATE,
        bodyParams: params,
        // The button opens go.getsowaka.com/payroll/<company>/<month>, which forwards to that company's
        // own dashboard address on the Payroll Runs page at that month (hr-admin-web AppRoutes, PayrollHop).
        buttons: [{ type: 'url', suffix: `${org}/${run.period}` }],
        preview,
        context: { flow: FLOW, runId, period: run.period, date: today, trigger },
        sentBy: byUserId ?? 'system',
      },
      { user: person },
    );
    if (sent.status === 'sent') result.sent.push(person.name);
    else result.skipped.push({ name: person.name, reason: sent.skipReason ? SKIP_WORDS[sent.skipReason] ?? sent.skipReason : `WhatsApp refused it${sent.error?.message ? `: ${sent.error.message}` : ''}` });
  }
  return result;
}

/** The page's "Send blockers on WhatsApp": this run's blockers to everyone who asked for them, now. */
export async function sendRunBlockersNow(userId: string, runIdInput: string): Promise<BlockerSendResult> {
  const me = await users().findOne({ userId }, { projection: { _id: 0, org: 1 } });
  if (!me?.org) throw new PayrollWhatsappError(409, 'You are not attached to a company');
  const company = await companyOf(me.org);
  const { on, whatsappReady } = statusOf(company);
  if (!on) throw new PayrollWhatsappError(403, 'Payroll alerts on WhatsApp are not switched on for your company');
  if (!whatsappReady) throw new PayrollWhatsappError(409, 'WhatsApp is not set up for your company yet');
  if (!ObjectId.isValid(runIdInput)) throw new PayrollWhatsappError(400, 'Invalid run ID');
  const run = (await payrollRuns().findOne({ _id: new ObjectId(runIdInput), org: me.org })) as Run | null;
  if (!run) throw new PayrollWhatsappError(404, 'Payroll run not found');
  if (!OPEN_STATUSES.includes(run.status)) throw new PayrollWhatsappError(409, 'This run is already approved or paid');
  return sendFor(me.org, run, 'button', userId, istToday());
}

/**
 * The 10:00 IST job: for each company with the alerts on and a morning message set, each open run
 * whose pay day is between today and `daysBeforePayDay` days from now gets its blockers sent, once
 * a day, while it has any.
 */
export async function runPayrollBlockerMornings(at: Date = new Date()): Promise<void> {
  const today = istToday(at);
  const list = await companies().find(
    { 'features.payrollWhatsapp': true, 'features.whatsapp': true, 'payrollBlockerAlerts.daysBeforePayDay': { $exists: true } } as never,
    { projection: { _id: 0, id: 1, paySchedule: 1, payrollBlockerAlerts: 1 } },
  ).toArray();
  for (const company of list) {
    try {
      if (!orgAllowed(company.id) || !whatsappConfigured()) continue;
      const days = Number(company.payrollBlockerAlerts?.daysBeforePayDay);
      if (!Number.isInteger(days) || days < 1) continue;
      for (const run of await openRuns(company.id)) {
        const payDate = payDateOf(company.paySchedule, run.period);
        if (!payDate || today > payDate || today < addDays(payDate, -days)) continue;
        const result = await sendFor(company.id, run, 'morning', undefined, today);
        if (result.blocked) logger.info('Payroll blockers sent on WhatsApp', { org: company.id, period: run.period, count: result.count, sent: result.sent.length, skipped: result.skipped.length });
      }
    } catch (error) {
      logger.warn('Payroll blockers on WhatsApp failed', { org: company.id, error: error instanceof Error ? error.message : String(error) });
    }
  }
}
