/**
 * Payroll blockers on WhatsApp, end to end on a scratch database with a fake WhatsApp: the run's
 * blockers (the same ones Suwi words as sentences), the counted message and its template values,
 * who gets it (payroll access, their own switch, a mobile), the page's button and its ten-minute
 * gap, the morning message's window and once-a-day, the company switch, and the tab rule.
 * Nothing leaves the machine.
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27188 MONGODB_DB=payroll_whatsapp_scratch WHATSAPP_ORGS=pw,pwoff \
 *   WHATSAPP_TOKEN=fake WHATSAPP_PHONE_NUMBER_ID=100 AISENSY_API_KEY= NOTIFY_ORGS=nobody-scratch \
 *   EMAIL_ORGS=nobody-scratch AWS_S3_BUCKET= npm run payroll-whatsapp:check
 */
import { ObjectId } from 'mongodb';
import { closeDb, companies, connectDb, employeePaymentDetails, getDb, payrollRuns, payslips, salaryStructures, statutorySettings, users, whatsappMessages } from '../config/db';
import { tabsForRequest } from '../models/dashboard-tabs';
import { blockersOfRun, fixableCount, payDateOf } from '../services/payrollBlockers.service';
import { messageOf, PAYROLL_BLOCKERS_TEMPLATE, PayrollWhatsappError, payrollWhatsappSettings, runPayrollBlockerMornings, sendRunBlockersNow, updatePayrollWhatsappSettings } from '../services/payrollWhatsapp.service';
import { useWhatsappTransport, type WhatsappPayload } from '../services/whatsapp.service';
import { runBlockers } from '../suwi/tools/payroll-run-steps';

let passed = 0, failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`); }
}
const refusal = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => (e instanceof PayrollWhatsappError ? e.statusCode : -1));

const ORG = 'pw';
const PERIOD = '2026-11';
const hr = (userId: string, extra: Record<string, unknown> = {}) => ({ userId, name: userId.toUpperCase(), email: `${userId}@pw.test`, org: ORG, role: 'employee', dashboardAccess: true, dashboardAdmin: true, ...extra });
const slip = (runId: string, userId: string, name: string, epf = true) => ({
  org: ORG, runId, period: PERIOD, userId, employeeName: name, netPayablePaise: 50_000_00, held: false,
  deductions: epf ? [{ key: 'epf', name: 'EPF', amountPaise: 1_800_00 }] : [], inputs: {},
});

(async () => {
  await connectDb();
  const db = getDb();
  if (!/scratch/.test(db.databaseName)) throw new Error(`refusing to run against ${db.databaseName}`);
  await db.dropDatabase();
  await connectDb();

  const sent: { phone: string; payload: WhatsappPayload }[] = [];
  useWhatsappTransport(async (phone, payload) => { sent.push({ phone, payload }); return { ok: true, waMessageId: `wamid.${sent.length}` }; });

  await companies().insertMany([
    { id: ORG, name: 'PW Co', features: { whatsapp: true, payrollWhatsapp: true }, paySchedule: { frequency: 'monthly', payDay: 'last_day' } },
    { id: 'pwoff', name: 'Off Co', features: { whatsapp: true }, paySchedule: { frequency: 'monthly', payDay: 'last_day' } },
  ] as never);
  await users().insertMany([
    hr('hr1', { phone: '90000 11111' }),
    hr('hr2', { phone: '90000 22222', dashboardAdmin: false, dashboardTabs: ['employees'] }),
    hr('hr3'),
    hr('hr4', { phone: '90000 44444' }),
    { userId: 'e1', name: 'Emp One', email: 'e1@pw.test', org: ORG, role: 'employee' },
    { userId: 'e2', name: 'Emp Two', email: 'e2@pw.test', org: ORG, role: 'employee' },
    { userId: 'e3', name: 'Emp Three', email: 'e3@pw.test', org: ORG, role: 'employee' },
    hr('off1', { org: 'pwoff', phone: '90000 55555' }),
  ] as never);
  await statutorySettings().insertOne({ org: ORG, epf: { enabled: true }, tds: { enabled: true, defaultRegime: 'new' } } as never);
  await salaryStructures().insertMany(['e1', 'e2', 'e3'].map((userId) => ({ org: ORG, userId, status: 'active', salaryTemplateCode: 'T1', statutory: userId === 'e1' ? { uan: '100200300400' } : {} })) as never);
  await employeePaymentDetails().insertOne({ org: ORG, userId: 'e1', accountNumber: '123', pan: 'ABCDE1234F' } as never);
  const runId = new ObjectId();
  await payrollRuns().insertOne({ _id: runId, org: ORG, period: PERIOD, status: 'draft', periodFrom: '2026-11-01', periodTo: '2026-11-30', employeeCount: 2, totals: {} } as never);
  await payslips().insertMany([slip(runId.toHexString(), 'e1', 'Emp One'), slip(runId.toHexString(), 'e2', 'Emp Two')] as never);
  const run = (await payrollRuns().findOne({ _id: runId }))! as never;
  const slips = await payslips().find({ org: ORG, runId: runId.toHexString() }).toArray() as never;

  console.log('Blockers');
  const b = await blockersOfRun(ORG, '2026-12-15', run, slips);
  ok('someone with a salary but no payslip', JSON.stringify(b.noPayslip) === '["Emp Three"]', b.noPayslip);
  ok('no bank account and no PAN', JSON.stringify(b.noBank) === '["Emp Two"]' && JSON.stringify(b.noPan) === '["Emp Two"]', b);
  ok('PF deducted but no UAN', JSON.stringify(b.noUan) === '["Emp Two"]', b.noUan);
  ok('income tax on with no rates for the year', b.noTaxRatesFy === '2026-27', b.noTaxRatesFy);
  ok('a finished pay period is not a blocker', b.periodOpen === undefined);
  ok('a pay period still running is, but is not counted as something to fix', (await blockersOfRun(ORG, '2026-11-20', run, slips)).periodOpen?.to === '2026-11-30' && fixableCount(b) === 5);
  const words = await runBlockers({ org: ORG, today: '2026-12-15' }, run, slips);
  ok('Suwi still words the same blockers as sentences', words.length === 5 && words[0].startsWith('1 person has an active salary but no payslip on this run: Emp Three.') && words[1].startsWith('No bank account for Emp Two:'), words);

  console.log('Pay day');
  ok('last day of the month', payDateOf({ payDay: 'last_day' }, '2026-11') === '2026-11-30');
  ok('a set day is that day of the month after', payDateOf({ payDay: 5 }, '2026-12') === '2027-01-05');
  ok('no pay schedule: not known', payDateOf(undefined, '2026-11') === null);

  console.log('The message');
  const m = messageOf('PW Co', { period: PERIOD }, b, '2026-11-30');
  ok('eight values, in the template\'s order', JSON.stringify(m.params) === JSON.stringify(['November 2026', 'PW Co', '1 person', '1 person', '1 person', '1 person', 'income tax rates not set up for FY 2026-27', '30 Nov 2026']), m.params);
  ok('counts only: no one\'s name is in it', !/Emp (One|Two|Three)/.test(m.preview) && !m.params.some((p) => /Emp /.test(p)));
  ok('nothing wrong in a line reads none', messageOf('PW Co', { period: PERIOD }, { noPayslip: [], staleClaims: 0, noBank: [], noPan: [], noUan: [] }, null).params.slice(2).join('|') === 'none|none|none|none|none|not set up');

  console.log('Settings');
  const s1 = await payrollWhatsappSettings('hr1');
  ok('the page sees the switch on and WhatsApp ready', s1.on && s1.whatsappReady && s1.me.hasMobile && s1.me.mobileEnding === '11' && !s1.me.subscribed);
  ok('and the open run with its pay day', s1.openRun?.period === PERIOD && s1.openRun.payDate === '2026-11-30');
  ok('no mobile: cannot switch it on', (await refusal(updatePayrollWhatsappSettings('hr3', { subscribe: true }))) === 400);
  const s2 = await updatePayrollWhatsappSettings('hr1', { subscribe: true });
  const hr1 = await users().findOne({ userId: 'hr1' });
  ok('switching it on is their WhatsApp agreement', s2.me.subscribed && hr1?.whatsappOptIn?.source === 'dashboard');
  await users().updateMany({ userId: { $in: ['hr2', 'hr3'] } }, { $set: { payrollBlockersOnWhatsapp: { at: new Date() } } });
  ok('someone without payroll access is never counted, even if they asked', (await payrollWhatsappSettings('hr1')).recipients === 1);
  ok('days before pay day: 1 to 15 only', (await refusal(updatePayrollWhatsappSettings('hr1', { daysBeforePayDay: 0 }))) === 400 && (await refusal(updatePayrollWhatsappSettings('hr1', { daysBeforePayDay: 16 }))) === 400);
  ok('a company with the switch off cannot change it', (await refusal(updatePayrollWhatsappSettings('off1', { subscribe: true }))) === 403);

  console.log('The button');
  const r1 = await sendRunBlockersNow('hr1', runId.toHexString());
  const p = sent[0]?.payload as { template?: { name: string; components: { type: string; sub_type?: string; parameters: { text?: string }[] }[] } };
  ok('sent to the one person who asked and may see payroll', r1.blocked && JSON.stringify(r1.sent) === '["HR1"]' && sent.length === 1 && sent[0].phone === '919000011111', r1);
  ok('the one with no mobile is listed as not sent, with why', r1.skipped.some((x) => x.name === 'HR3' && /no mobile/.test(x.reason)), r1.skipped);
  ok('as the payroll_blockers template with its eight values', p.template?.name === PAYROLL_BLOCKERS_TEMPLATE && p.template.components[0].parameters.length === 8);
  ok('its button opens the company\'s run for that month', p.template?.components[1]?.sub_type === 'url' && p.template.components[1].parameters[0].text === `${ORG}/${PERIOD}`);
  const row = await whatsappMessages().findOne({ userId: 'hr1', 'context.flow': 'payroll_blockers' } as never);
  ok('the log keeps what they saw, without names', row?.status === 'sent' && !/Emp /.test(String(row?.body)));
  const r2 = await sendRunBlockersNow('hr1', runId.toHexString());
  ok('pressed again straight away: not sent twice', sent.length === 1 && r2.skipped.some((x) => x.name === 'HR1' && /last few minutes/.test(x.reason)));
  ok('a company with the switch off cannot send', (await refusal(sendRunBlockersNow('off1', runId.toHexString()))) === 403);

  const cleanRun = new ObjectId();
  await payrollRuns().insertOne({ _id: cleanRun, org: ORG, period: '2026-10', status: 'draft', periodFrom: '2026-10-01', periodTo: '2026-10-31', employeeCount: 0, totals: {} } as never);
  await salaryStructures().updateMany({ org: ORG }, { $set: { status: 'draft' } });
  await statutorySettings().updateOne({ org: ORG }, { $set: { tds: { enabled: false, defaultRegime: 'new' } } });
  const clean = await sendRunBlockersNow('hr1', cleanRun.toHexString());
  ok('a run with nothing blocking it sends nothing', !clean.blocked && sent.length === 1);
  await payrollRuns().deleteOne({ _id: cleanRun });
  await salaryStructures().updateMany({ org: ORG }, { $set: { status: 'active' } });
  await statutorySettings().updateOne({ org: ORG }, { $set: { tds: { enabled: true, defaultRegime: 'new' } } });

  console.log('The morning message');
  await whatsappMessages().deleteMany({});
  sent.length = 0;
  await runPayrollBlockerMornings(new Date('2026-11-28T04:30:00Z'));
  ok('not set: no morning message', sent.length === 0);
  await updatePayrollWhatsappSettings('hr1', { daysBeforePayDay: 3 });
  await runPayrollBlockerMornings(new Date('2026-11-26T04:30:00Z'));
  ok('four days before pay day, with three set: not yet', sent.length === 0);
  await runPayrollBlockerMornings(new Date('2026-11-28T04:30:00Z'));
  ok('two days before: sent', sent.length === 1);
  await runPayrollBlockerMornings(new Date('2026-11-28T06:30:00Z'));
  ok('the same day again: not twice', sent.length === 1);
  await runPayrollBlockerMornings(new Date('2026-12-01T04:30:00Z'));
  ok('after pay day: no more', sent.length === 1);
  await updatePayrollWhatsappSettings('hr1', { daysBeforePayDay: null });
  ok('set back to none', (await payrollWhatsappSettings('hr1')).daysBeforePayDay === null);

  console.log('Access');
  ok('the page\'s card needs the Payroll Runs tab', JSON.stringify(tabsForRequest('GET', '/admin/payroll/whatsapp-alerts')) === '["payruns"]' && JSON.stringify(tabsForRequest('PUT', '/admin/payroll/whatsapp-alerts')) === '["payruns"]');
  ok('and so does the Send button', JSON.stringify(tabsForRequest('POST', `/admin/payroll/runs/${runId.toHexString()}/whatsapp-blockers`)) === '["payruns"]');

  await db.dropDatabase();
  await closeDb();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(async (e) => {
  console.error(e);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
