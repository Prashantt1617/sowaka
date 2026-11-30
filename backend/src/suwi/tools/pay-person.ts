// One person's pay records (30 Nov 2026), movesPay + payroll: off unless SUWI_PAY_ACTIONS lists the company.
//  - prepare_person_salary: CTC and/or salary template through the Salary details save, preview then
//    PUT /admin/payroll/salary-structures/:userId (salaryStructure.service upsertSalaryStructure). A CTC change
//    is a dated revision (each day paid on the salary in force; arrears for a back-dated one).
//  - prepare_payment_details: bank account, IFSC, PAN, UAN, PUT /admin/payroll/employees/:userId/payment-details
//    (employeePayment.service setPaymentDetails). Full numbers never go back to the model or on the card (last 4
//    only); in the saved card they are kept encrypted with the payroll field key, like the stored ones.
import { employeePaymentDetails, salaryStructures, salaryTemplates } from '../../config/db';
import { previewSalaryStructure, upsertSalaryStructure } from '../../services/salaryStructure.service';
import { setPaymentDetails } from '../../services/employeePayment.service';
import { decryptField, encryptField, fieldKeyConfigured } from '../../services/fieldCrypto';
import { defineExecutor, propose } from '../proposals';
import { defineTools, num, rupees, str } from '../tools';
import { monthLabel } from './payroll-common';
import { findPerson, norm, roster } from './people';
import { isDate } from './team';

defineTools({
  name: 'prepare_person_salary',
  area: 'payroll',
  payroll: true,
  acts: true,
  movesPay: true,
  label: (i) => `Prepared: salary change for ${str(i.person)}`,
  description: 'Prepare ONE card that changes ONE person\'s yearly CTC and/or salary template (Salary details). person = name or employee ID; ctc in RUPEES a year; template = salary template name or code; from = YYYY-MM-DD the new CTC applies from (default the 1st of this month; earlier = arrears on the next run); correction true when it fixes a wrong figure (no arrears). The card shows monthly gross and net old → new and the first run it reaches.',
  input_schema: {
    type: 'object',
    properties: { person: { type: 'string' }, ctc: { type: 'number', description: 'Yearly CTC in rupees' }, template: { type: 'string' }, from: { type: 'string', description: 'YYYY-MM-DD' }, correction: { type: 'boolean' } },
    required: ['person'],
  },
  api: { method: 'PUT', path: '/admin/payroll/salary-structures/x' },
  async run(ctx, i) {
    const p = await findPerson(ctx, i.person, await roster(ctx));
    if (p.userId === ctx.userId) return { data: { prepared: false, message: 'That is your own salary: another payroll person has to change it.' } };
    const existing = await salaryStructures().findOne({ org: ctx.org, userId: p.userId } as never);
    const input: Record<string, unknown> = {};
    let ctcRupees: number | undefined;
    if (i.ctc !== undefined) {
      ctcRupees = num(i.ctc, NaN);
      if (!Number.isFinite(ctcRupees) || ctcRupees < 10_000) throw new Error('ctc is the yearly CTC in rupees (₹7.2L = 720000)');
      input.annualCtcPaise = Math.round(ctcRupees * 100);
    }
    let tplName: string | undefined;
    if (str(i.template)) {
      const all = await salaryTemplates().find({ org: ctx.org }, { projection: { _id: 0, code: 1, name: 1, active: 1 } }).toArray();
      const r = norm(i.template);
      const t = all.find((x) => x.code.toLowerCase() === str(i.template).toLowerCase()) ?? all.find((x) => norm(x.name) === r) ?? all.find((x) => norm(x.name).includes(r));
      if (!t) throw new Error(`No salary template "${str(i.template)}". Templates: ${all.map((x) => x.name).join(', ')}`);
      if (!t.active) throw new Error(`${t.name} is inactive`);
      input.salaryTemplateCode = t.code;
      tplName = t.name;
    }
    if (!Object.keys(input).length) throw new Error('Say the new ctc, the template, or both');
    const sameCtc = input.annualCtcPaise === undefined || input.annualCtcPaise === existing?.annualCtcPaise;
    const sameTpl = input.salaryTemplateCode === undefined || input.salaryTemplateCode === existing?.salaryTemplateCode;
    if (sameCtc && sameTpl) return { data: { prepared: false, message: 'Nothing would change: that is their salary now.' } };
    const from = isDate(i.from) ? String(i.from) : `${ctx.today.slice(0, 7)}-01`;
    input.effectiveFrom = from;
    if (i.correction === true) input.revisionKind = 'correction';
    if (existing?.status === 'active') input.status = 'active';
    let before: { gross: number; net: number } | null = null;
    try { const c = (await previewSalaryStructure(ctx.userId, p.userId, {})).computed; before = { gross: c.grossMonthlyPaise, net: c.netMonthlyPaise }; } catch { /* no salary yet */ }
    const after = (await previewSalaryStructure(ctx.userId, p.userId, input)).computed;
    const month = from.slice(0, 7);
    const thisMonth = ctx.today.slice(0, 7);
    const backDated = month < thisMonth && !sameCtc && i.correction !== true;
    const oldTpl = existing?.salaryTemplateCode ? (await salaryTemplates().findOne({ org: ctx.org, code: existing.salaryTemplateCode }, { projection: { _id: 0, name: 1 } }))?.name ?? existing.salaryTemplateCode : '—';
    const changes = [
      ...(!sameCtc ? [{ name: 'Yearly CTC', current: existing?.annualCtcPaise ? rupees(existing.annualCtcPaise) : '—', next: rupees(Math.round(ctcRupees! * 100)) }] : []),
      ...(!sameTpl ? [{ name: 'Salary template', current: oldTpl, next: tplName! }] : []),
    ];
    const rows = [
      ...changes,
      { name: 'Monthly gross', current: before ? rupees(before.gross) : '—', next: rupees(after.grossMonthlyPaise) },
      { name: 'Monthly net (before income tax)', current: before ? rupees(before.net) : '—', next: rupees(after.netMonthlyPaise) },
    ];
    const title = `Change ${p.name}'s salary`;
    const proposalId = await propose(ctx, {
      kind: 'person_salary', area: 'payroll', title,
      summary: rows.map((r) => `${r.name}: ${r.current} → ${r.next}`).join('; '),
      lines: [
        { text: `For ${p.name} only: ${changes.map((r) => `${r.name} ${r.current} → ${r.next}`).join('; ')}${sameCtc ? '' : `, from ${from}`}.` },
        { text: `Money: monthly net before income tax ${before ? rupees(before.net) : '—'} → ${rupees(after.netMonthlyPaise)}. The first run it reaches is ${monthLabel(month < thisMonth ? thisMonth : month)}'s${backDated ? `, with arrears for the days from ${from}` : ''}.`, tone: 'warn' },
        ...(i.correction === true ? [{ text: 'Marked as a correction: the old figure was wrong, so no arrears and no split.', tone: 'info' as const }] : []),
        ...(existing?.status !== 'active' ? [{ text: 'Their salary is not live yet: it stays a draft until it has both a template and a CTC.', tone: 'info' as const }] : []),
        { text: 'Undo puts the earlier CTC and template back (recorded as a correction).', tone: 'info' },
      ],
      effectiveFrom: from, undoable: Boolean(existing),
      preview: { field: 'Salary', rows, skipped: [] },
      payload: {
        userId: p.userId, name: p.name, input,
        before: existing ? { salaryTemplateCode: existing.salaryTemplateCode, annualCtcPaise: existing.annualCtcPaise, effectiveFrom: from, revisionKind: 'correction', ...(existing.status === 'active' ? { status: 'active' } : {}) } : null,
      },
    });
    return { data: { prepared: true, title, changes: rows, note: 'Nothing changes until HR confirms.' }, proposalId };
  },
});

defineExecutor('person_salary', {
  movesPay: true,
  async run(p) {
    const x = p.payload as { userId: string; name: string; input: Record<string, unknown> };
    const r = await upsertSalaryStructure(p.userId, x.userId, x.input);
    return { message: `${x.name}'s salary is saved${r.computed ? `: monthly net before income tax ${rupees(r.computed.netMonthlyPaise)}` : ''}.` };
  },
  async undo(p) {
    const x = p.payload as { userId: string; name: string; before: Record<string, unknown> | null };
    if (!x.before) throw new Error('They had no salary before: change it on Salary details');
    await upsertSalaryStructure(p.userId, x.userId, x.before);
    return `${x.name}'s earlier CTC and template are back.`;
  },
});

const last4 = (v: string) => `•••• ${v.slice(-4)}`;
const SECRETS: Record<'accountNumber' | 'pan' | 'uan', { re: RegExp; label: string; msg: string; last: string; upper?: boolean }> = {
  accountNumber: { re: /^\d{9,18}$/, label: 'Account number', msg: 'Account number is 9 to 18 digits', last: 'accountLast4' },
  pan: { re: /^[A-Z]{5}\d{4}[A-Z]$/, label: 'PAN', msg: 'PAN is 5 letters, 4 digits, a letter', last: 'panLast4', upper: true },
  uan: { re: /^\d{12}$/, label: 'UAN', msg: 'UAN is 12 digits', last: 'uanLast4' },
};
const PLAIN_LABEL = { bankName: 'Bank', accountHolder: 'Account holder', accountType: 'Account type', payMode: 'Pay mode' } as const;

defineTools({
  name: 'prepare_payment_details',
  area: 'payroll',
  payroll: true,
  acts: true,
  movesPay: true,
  label: (i) => `Prepared: payment details for ${str(i.person)}`,
  description: 'Prepare ONE card that updates one person\'s bank account number, IFSC, bank name, account holder, accountType (savings/current), payMode (bank_transfer/cheque/cash), PAN or UAN. Only the fields given change. Never repeat the numbers in your answer: the card shows the last 4 only.',
  input_schema: {
    type: 'object',
    properties: {
      person: { type: 'string' }, accountNumber: { type: 'string' }, ifsc: { type: 'string' }, bankName: { type: 'string' }, accountHolder: { type: 'string' },
      accountType: { type: 'string', enum: ['savings', 'current'] }, payMode: { type: 'string', enum: ['bank_transfer', 'cheque', 'cash'] }, pan: { type: 'string' }, uan: { type: 'string' },
    },
    required: ['person'],
  },
  api: { method: 'PUT', path: '/admin/payroll/employees/x/payment-details' },
  async run(ctx, i) {
    if (!fieldKeyConfigured()) return { data: { prepared: false, message: 'Bank, PAN and UAN cannot be saved on this server (the payroll field key is not set).' } };
    const p = await findPerson(ctx, i.person, await roster(ctx));
    if (p.userId === ctx.userId) return { data: { prepared: false, message: 'Those are your own details: ask another payroll person.' } };
    const doc = (await employeePaymentDetails().findOne({ org: ctx.org, userId: p.userId } as never)) as Record<string, unknown> | null;
    const sealed: Record<string, string> = {};
    const plain: Record<string, string> = {};
    const rows: { name: string; current: string; next: string }[] = [];
    for (const [k, s] of Object.entries(SECRETS)) {
      let v = str(i[k], 34).replace(/\s+/g, '');
      if (!v) continue;
      if (s.upper) v = v.toUpperCase();
      if (!s.re.test(v)) throw new Error(s.msg);
      sealed[k] = encryptField(v);
      rows.push({ name: s.label, current: doc?.[s.last] ? `•••• ${String(doc[s.last])}` : '—', next: last4(v) });
    }
    if (str(i.ifsc)) {
      const v = str(i.ifsc, 11).toUpperCase();
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(v)) throw new Error('IFSC is 4 letters, a zero, then 6 letters or digits');
      plain.ifsc = v;
      rows.push({ name: 'IFSC', current: String(doc?.ifsc ?? '—'), next: v });
    }
    for (const k of Object.keys(PLAIN_LABEL) as (keyof typeof PLAIN_LABEL)[]) {
      if (!str(i[k])) continue;
      plain[k] = str(i[k], 120);
      rows.push({ name: PLAIN_LABEL[k], current: String(doc?.[k] ?? '—'), next: plain[k] });
    }
    if (!rows.length) throw new Error('Say what to change: accountNumber, ifsc, bankName, accountHolder, accountType, payMode, pan or uan');
    // What Undo puts back: the stored values as they are (the secret ones stay encrypted).
    const before: Record<string, string> = {};
    for (const k of [...Object.keys(sealed), ...Object.keys(plain)]) before[k] = String(doc?.[k] ?? '');
    const bank = 'accountNumber' in sealed || 'ifsc' in plain || 'payMode' in plain;
    const title = `Update ${p.name}'s ${rows.map((r) => r.name).join(', ')}`;
    const proposalId = await propose(ctx, {
      kind: 'payment_details', area: 'payroll', title,
      summary: rows.map((r) => `${r.name}: ${r.current} → ${r.next}`).join('; '),
      lines: [
        { text: `Saves ${p.name}'s ${rows.map((r) => r.name).join(', ')} (numbers shown by their last 4 only).` },
        { text: `Money: no amount changes${bank ? '; the next bank transfer file pays into these details' : ''}${sealed.pan ? '; income tax uses the new PAN from the next run' : ''}${sealed.uan ? '; the PF file carries the new UAN from the next run' : ''}.`, tone: 'warn' },
        { text: 'Undo puts the earlier details back.', tone: 'info' },
      ],
      effectiveFrom: ctx.today, undoable: true,
      preview: { field: 'Payment details', rows, skipped: [] },
      payload: { userId: p.userId, name: p.name, sealed, plain, before },
    });
    return { data: { prepared: true, title, fields: rows.map((r) => ({ field: r.name, now: r.next })), note: 'Do not repeat any number in the answer. Nothing changes until HR confirms.' }, proposalId };
  },
});

defineExecutor('payment_details', {
  movesPay: true,
  async run(p) {
    const x = p.payload as { userId: string; name: string; sealed: Record<string, string>; plain: Record<string, string> };
    const input: Record<string, string> = { ...x.plain };
    for (const [k, v] of Object.entries(x.sealed)) input[k] = decryptField(v);
    await setPaymentDetails(p.userId, x.userId, input);
    return { message: `${x.name}'s payment details are saved.` };
  },
  async undo(p) {
    const x = p.payload as { userId: string; name: string; before: Record<string, string>; sealed: Record<string, string> };
    const input: Record<string, string> = {};
    for (const [k, v] of Object.entries(x.before)) {
      if (!v && (k === 'accountType' || k === 'payMode')) continue; // a choice cannot be cleared: it stays as set
      input[k] = k in x.sealed && v ? decryptField(v) : v;
    }
    await setPaymentDetails(p.userId, x.userId, input);
    return `${x.name}'s earlier payment details are back.`;
  },
});
