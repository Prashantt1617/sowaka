// Payroll pages Suwi could not read yet (Playbook: fbp-bills, fbp-splits, epf-balance, app-payroll-settings,
// bank-transfer-file), each through the page's own service, as the person asking:
//  - fbp_bills: FBP bills of a FY (Payroll › FBP requests): GET /admin/payroll/fbp/requests?fy=.
//  - fbp_splits: who declared their FBP split (Payroll › FBP splits): GET /admin/payroll/fbp/splits?fy=.
//  - epf_balance + prepare_epf_balance: one person's EPF passbook balance: GET/PUT /admin/payroll/employees/:userId/epf-balance.
//  - app_payroll_settings + prepare_app_payroll_settings: Payroll in the app and its deadlines: GET/PUT /admin/payroll/employee-app-settings.
//  - run_payment_details: the bank transfer list of a month's run, as counts and a link only (bank numbers never in chat).
import { fbpRequestsForAdmin, fbpSplitsForAdmin } from '../../services/fbpAdmin.service';
import { epfBalanceForHr, setEpfBalanceForHr } from '../../services/employeePayroll.epf';
import { employeeAppSettingsForHr, setEmployeeAppSettingsForHr } from '../../services/employeePayroll.settings';
import { paymentDetails } from '../../services/payrollReports.service';
import { defineTools, num, rupees, str } from '../tools';
import { defineExecutor, propose } from '../proposals';
import { findPerson } from './people';
import { allRuns, bestByPeriod, isPeriod, monthLabel } from './payroll-common';

const fyIn = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}$/.test(v.trim()) ? v.trim() : undefined);
const FY_PROP = { fy: { type: 'string', description: 'Financial year like 2026-27 (default this FY)' } };

defineTools(
  {
    name: 'fbp_bills',
    area: 'payroll',
    payroll: true,
    label: (i) => `FBP bills${i.fy ? ` ${i.fy}` : ''}`,
    description: 'Company-wide FBP bills (for ONE named person use person_fbp): bills employees uploaded for a financial year (Payroll › FBP requests): who, which head, month, amount, status (pending, approved, rejected) and counts. To approve or reject use prepare_decide_fbp_bills.',
    input_schema: { type: 'object', properties: { ...FY_PROP, status: { type: 'string', enum: ['pending', 'approved', 'rejected'] } } },
    api: { method: 'GET', path: '/admin/payroll/fbp/requests' },
    async run(ctx, i) {
      const r = await fbpRequestsForAdmin(ctx.userId, fyIn(i.fy));
      const status = str(i.status);
      const rows = (r.requests ?? []).filter((x) => !status || x.status === status);
      return {
        data: { fy: r.fy, counts: r.counts, pendingOtherYears: r.pendingOtherYears, shown: rows.length, bills: rows.slice(0, 60).map((x) => ({ id: x.id, name: x.employee.name, employeeId: x.employee.employeeId, head: x.headName, month: x.period, amount: rupees(x.amountPaise), status: x.status, reason: x.reason })) },
        tables: rows.length ? [{ title: `FBP bills ${r.fy}`, columns: ['Employee', 'Head', 'Month', 'Amount', 'Status'], rows: rows.slice(0, 60).map((x) => [x.employee.name, x.headName, x.period, rupees(x.amountPaise), x.status]) }] : undefined,
        links: [{ label: 'Open FBP requests', view: 'fbprequests' }],
      };
    },
  },
  {
    name: 'fbp_splits',
    area: 'payroll',
    payroll: true,
    label: (i) => `FBP splits${i.fy ? ` ${i.fy}` : ''}`,
    description: 'Company-wide FBP splits (for ONE named person use person_fbp): who has a flexible benefit plan and whether they declared their FBP split for a financial year (Payroll › FBP splits), with each head\'s amount and bills due, approved, in review and missing.',
    input_schema: { type: 'object', properties: { ...FY_PROP } },
    api: { method: 'GET', path: '/admin/payroll/fbp/splits' },
    async run(ctx, i) {
      const r = (await fbpSplitsForAdmin(ctx.userId, fyIn(i.fy))) as unknown as { fy: string; rows?: { name: string; declared: unknown; heads?: { name: string; amountPaise: number; bills: { due: number; approved: number; inReview: number; missing: number } }[] }[] };
      const rows = r.rows ?? [];
      const nameOf = (x: (typeof rows)[number]) => x.name;
      const declared = (x: (typeof rows)[number]) => Boolean(x.declared);
      return {
        data: {
          fy: r.fy, people: rows.length, declared: rows.filter(declared).length, notDeclared: rows.filter((x) => !declared(x)).map(nameOf).slice(0, 80),
          rows: rows.slice(0, 60).map((x) => ({ name: nameOf(x), declared: declared(x), heads: (x.heads ?? []).map((h) => ({ head: h.name, amount: rupees(h.amountPaise), bills: h.bills })) })),
        },
        tables: rows.length ? [{ title: `FBP splits ${r.fy}`, columns: ['Employee', 'Declared', 'Bills missing'], rows: rows.slice(0, 60).map((x) => [nameOf(x), declared(x) ? 'yes' : 'no', (x.heads ?? []).reduce((t, h) => t + (h.bills?.missing ?? 0), 0)]) }] : undefined,
        links: [{ label: 'Open FBP splits', view: 'fbpsplits' }],
      };
    },
  },
  {
    name: 'epf_balance',
    area: 'payroll',
    payroll: true,
    label: (i) => `EPF balance of ${i.person ?? ''}`,
    description: "One person's EPF passbook balance as recorded in Sowaka (amount, as-on date, who recorded it). To record a new balance use prepare_epf_balance.",
    input_schema: { type: 'object', properties: { person: { type: 'string', description: 'Name or employee id' } }, required: ['person'] },
    api: { method: 'GET', path: '/admin/payroll/employees/x/epf-balance' },
    async run(ctx, i) {
      const p = await findPerson(ctx, i.person);
      const r = await epfBalanceForHr(ctx.userId, p.userId);
      return { data: { name: p.name, employeeId: p.employeeId, balance: r.balance ?? null, note: r.balance ? undefined : 'No EPF balance recorded yet.' } };
    },
  },
  {
    name: 'prepare_epf_balance',
    area: 'payroll',
    payroll: true,
    acts: true,
    label: (i) => `Prepared: EPF balance of ${i.person ?? ''}`,
    description: "Prepare recording one person's EPF passbook balance (rupees, as on a date, YYYY-MM-DD; default today). It is shown to them in the app's PF page; it does not change pay. Changes nothing until HR confirms.",
    input_schema: { type: 'object', properties: { person: { type: 'string' }, balance: { type: 'number', description: 'Rupees' }, asOn: { type: 'string', description: 'YYYY-MM-DD' } }, required: ['person', 'balance'] },
    api: { method: 'PUT', path: '/admin/payroll/employees/x/epf-balance' },
    async run(ctx, i) {
      const p = await findPerson(ctx, i.person);
      const rupeesIn = Math.round(num(i.balance, NaN, 0));
      if (!Number.isFinite(rupeesIn)) throw new Error('Give the balance in whole rupees');
      const asOn = /^\d{4}-\d{2}-\d{2}$/.test(str(i.asOn)) ? str(i.asOn) : ctx.today;
      const before = (await epfBalanceForHr(ctx.userId, p.userId)).balance as { balancePaise?: number; asOn?: string } | null;
      const title = `Record ${p.name}'s EPF balance`;
      const lines = [
        { text: `${p.name}: EPF balance ${rupees(Math.round(rupeesIn * 100))} as on ${asOn}${before?.balancePaise !== undefined ? ` (now ${rupees(before.balancePaise)} as on ${before.asOn})` : ''}.` },
        { text: 'It shows on their PF page in the app. Pay does not change.', tone: 'info' as const },
        { text: 'The earlier record stays in the history; Undo is not offered (record the right figure again instead).', tone: 'info' as const },
      ];
      const proposalId = await propose(ctx, { kind: 'epf_balance', area: 'payroll', title, summary: lines[0].text, lines, effectiveFrom: asOn, undoable: false, payload: { userId: p.userId, name: p.name, balancePaise: Math.round(rupeesIn * 100), asOn } });
      return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId };
    },
  },
  {
    name: 'app_payroll_settings',
    area: 'payroll',
    payroll: true,
    label: () => 'Payroll in the app: settings',
    description: "Payroll in the employee app (Payroll › Configuration): whether it is switched on, and the FY's deadlines (FBP split cutoff day, split due date, FBP bills due day, declaration, proofs and bills dates), and which are still missing.",
    input_schema: { type: 'object', properties: { ...FY_PROP } },
    api: { method: 'GET', path: '/admin/payroll/employee-app-settings' },
    async run(ctx, i) {
      const r = await employeeAppSettingsForHr(ctx.userId, fyIn(i.fy));
      return { data: { fy: r.fy, settings: r.settings, missing: r.missing, ready: r.ready, dates: r.dates }, links: [{ label: 'Open payroll configuration', view: 'payrollconfig' }] };
    },
  },
  {
    name: 'prepare_app_payroll_settings',
    area: 'payroll',
    payroll: true,
    acts: true,
    label: () => 'Prepared: Payroll in the app settings',
    description: 'Prepare changing Payroll in the employee app for a FY: changes is { field: value } with appEnabled (true/false), splitCutoffDay (1–28), fbpBillsDueDay (1–28), splitStepPaise, splitDue, declarationDue, proofsDue, billsDue (dates as the page takes them); null clears one. Changes nothing until HR confirms; Undo puts the old values back.',
    input_schema: { type: 'object', properties: { ...FY_PROP, changes: { type: 'object' } }, required: ['changes'] },
    api: { method: 'PUT', path: '/admin/payroll/employee-app-settings' },
    async run(ctx, i) {
      const changes = (i.changes && typeof i.changes === 'object' ? i.changes : {}) as Record<string, unknown>;
      const keys = Object.keys(changes);
      if (!keys.length) throw new Error('Say what to change');
      const now = await employeeAppSettingsForHr(ctx.userId, fyIn(i.fy));
      const cur = now.settings as Record<string, unknown>;
      const unknownKeys = keys.filter((k) => !(k in cur));
      if (unknownKeys.length) throw new Error(`Unknown setting: ${unknownKeys.join(', ')}. Settings: ${Object.keys(cur).join(', ')}`);
      const show = (v: unknown) => (v === null || v === undefined ? 'not set' : String(v));
      const before = Object.fromEntries(keys.map((k) => [k, cur[k] ?? null]));
      const title = `Change Payroll in the app (FY ${now.fy})`;
      const lines = [
        ...keys.map((k) => ({ text: `${k}: ${show(before[k])} → ${show(changes[k])}` })),
        ...(changes.appEnabled === true && !now.ready ? [{ text: `Still missing: ${now.missing.join(', ')}. It can be switched on only once these are set.`, tone: 'warn' as const }] : []),
        { text: 'Undo puts the old values back.', tone: 'info' as const },
      ];
      const proposalId = await propose(ctx, { kind: 'app_payroll_settings', area: 'payroll', title, summary: lines[0].text, lines, effectiveFrom: ctx.today, undoable: true, payload: { fy: now.fy, changes, before } });
      return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open payroll configuration', view: 'payrollconfig' }] };
    },
  },
  {
    name: 'run_payment_details',
    area: 'payroll',
    payroll: true,
    label: (i) => `Bank transfer list ${i.month ?? ''}`,
    description: "A month's bank transfer list (Payroll run › Payment details): how many are paid by bank, how many have no bank details, held pay, and the total; with a link to download it from the run. Never gives account numbers.",
    input_schema: { type: 'object', properties: { month: { type: 'string', description: 'YYYY-MM (default the latest run)' } } },
    api: { method: 'GET', path: '/admin/payroll/runs/x/payment-details' },
    async run(ctx, i) {
      const best = bestByPeriod(await allRuns(ctx.org));
      const period = isPeriod(i.month) ? String(i.month) : [...best.keys()].sort().pop();
      const run = period ? best.get(period) : undefined;
      if (!run || !period) return { data: { message: `No payroll run${period ? ` for ${monthLabel(period)}` : ''} yet.` }, links: [{ label: 'Open payroll runs', view: 'payruns' }] };
      const r = await paymentDetails(ctx.userId, run._id.toHexString());
      const noBank = r.rows.filter((x) => !x.accountNumber || !x.ifsc).map((x) => x.name);
      const byMode = new Map<string, number>();
      for (const x of r.rows) byMode.set(x.paymentMode, (byMode.get(x.paymentMode) ?? 0) + 1);
      return {
        data: {
          month: monthLabel(period), runStatus: r.status, people: r.rows.length, total: rupees(r.rows.reduce((t, x) => t + (x.netPayPaise ?? 0), 0)),
          byPaymentMode: Object.fromEntries(byMode), missingBankDetails: noBank.slice(0, 50), held: r.held.map((x) => ({ name: x.name, net: rupees(x.netPayPaise) })),
          note: 'Download the file from the run\'s Payment details; account numbers are never shown here.',
        },
        links: [{ label: 'Open payroll runs', view: 'payruns' }],
      };
    },
  },
);

defineExecutor('epf_balance', {
  async run(p) {
    const { userId, name, balancePaise, asOn } = p.payload as { userId: string; name: string; balancePaise: number; asOn: string };
    await setEpfBalanceForHr(p.userId, userId, { balancePaise, asOn });
    return { message: `Recorded ${name}'s EPF balance: ${rupees(balancePaise)} as on ${asOn}.` };
  },
});

defineExecutor('app_payroll_settings', {
  async run(p) {
    const { fy, changes } = p.payload as { fy: string; changes: Record<string, unknown> };
    await setEmployeeAppSettingsForHr(p.userId, fy, changes);
    return { message: `Saved Payroll in the app for FY ${fy}: ${Object.keys(changes).join(', ')}.` };
  },
  async undo(p) {
    const { fy, before } = p.payload as { fy: string; before: Record<string, unknown> };
    await setEmployeeAppSettingsForHr(p.userId, fy, before);
    return `Put Payroll in the app back for FY ${fy}.`;
  },
});
