// Payroll from one sheet (features.payrollFromSheet; services/payrollFromSheet.service.ts): a sheet of people,
// their monthly salary and this month's paid days becomes, on ONE card, the people (with app sign-in), their
// salaries, the month's draft run (paid days, overtime, reimbursements, income tax where given) and an email to
// each new person. The model reads counts and rules only; pay is in the card's table, for HR.
import { applyPayrollFromSheet, planPayrollFromSheet, type SheetPlan } from '../../services/payrollFromSheet.service';
import { defineExecutor, propose } from '../proposals';
import { defineTools, rupees, SuwiContext } from '../tools';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const LINKS = [{ label: 'Open Payroll Runs', view: 'payruns' }];

function sheetOf(ctx: SuwiContext) {
  const s = ctx.sheet;
  if (!s) throw new Error('Attach the payroll sheet first (the paperclip in the Suwi panel): one row per person with their work email, monthly salary and this month\'s paid days.');
  if (!s.records?.length) throw new Error(`"${s.file}" has no rows Suwi can read`);
  return { file: s.file, rows: s.records };
}

/** Kept on the card for Confirm: the pay columns and who each row is, never the bank, PAN or contact columns (the import holds those). */
const PAY_ONLY = /^(account|bank|ifsc|pan|uan|aadha|mobile|phone|e ?mail|work email|date of birth|dob|pay mode|account holder)/i;
const payRows = (rows: Record<string, string>[]) => rows.map((r) => Object.fromEntries(Object.entries(r).filter(([h]) => !PAY_ONLY.test(h.trim()))));

function facts(p: SheetPlan, file: string) {
  return {
    file, month: p.period, payPeriod: `${p.periodFrom} to ${p.periodTo}`,
    newEmployees: p.import.newPeople, updated: p.import.updated, alreadyHereUnchanged: p.import.unchanged,
    rowsNotAddedCount: p.import.notImported.length, rowsNotAdded: p.import.notImported.slice(0, 10),
    cellsSkipped: p.import.skippedCells.slice(0, 10), importNotes: p.import.notes,
    ...(p.import.accountLimit ? { accountLimit: p.import.accountLimit } : {}),
    salariesToSet: p.salaries.people, salariesChanged: p.salaries.changed, keepTheirSalary: p.salaries.keepTheirs, salaryRules: p.salaries.rules,
    taxYearSoFarFromSheet: p.yearSoFar,
    salaryTemplates: p.salaries.templates.map((t) => `${t.name}${t.exists ? ' (already there)' : ' (new)'}`),
    componentsToAdd: p.salaries.components.filter((c) => !c.exists).map((c) => c.name),
    fullMonthPaid: p.paidDays.fullMonth, withUnpaidDays: p.paidDays.withLop,
    overtimePeople: p.overtime.people, reimbursementPeople: p.reimbursement.people,
    incomeTaxFromSheet: p.incomeTax.typed, incomeTaxWorkedOutBySowaka: p.incomeTax.worked,
    draftRun: p.run ? `${p.period} already has a ${p.run.status} run` : 'a new draft run',
    signInEmails: p.emailAllowed ? p.invites : 0, ...(p.emailAllowed ? {} : { emailOff: 'email is not switched on for this company, so nobody is emailed' }),
  };
}

const table = (p: SheetPlan) => ({
  title: `Payroll from the sheet (${p.period})`,
  columns: ['Row', 'Employee ID', 'Who', 'Result', 'Salary template', 'Monthly fixed pay', 'Paid days', 'Overtime', 'Reimbursement'],
  rows: p.table.slice(0, 300).map((r) => [r.row, r.employeeId, r.name, r.result, r.template, rupees(r.monthlyFixedPaise), r.paidDays, r.overtime ? rupees(r.overtime * 100) : '', r.reimbursement ? rupees(r.reimbursement * 100) : '']),
});

defineTools(
  {
    name: 'prepare_payroll_from_sheet',
    area: 'payroll',
    payroll: true,
    acts: true,
    label: () => 'Prepared: payroll from the sheet',
    description: [
      'Set up a company\'s payroll from the ONE sheet HR attached and make this month\'s draft, on ONE card: adds the people in it (with app sign-in on their work email), gives everyone without a salary one (components and salary templates found from the figures), makes the month\'s DRAFT run from the sheet\'s Paid Days, Overtime, Reimbursement and Income Tax (an empty tax cell: Sowaka works the tax out), and emails each new person how to sign in.',
      'Use for "set up payroll from this sheet", "run payroll from this", "here are my employees and salaries", and for next month\'s sheet (a changed salary is a raise from that month; the rest keep theirs). Use it instead of prepare_people_import + prepare_salary_register_setup + prepare_register_run when the sheet has both people and their pay.',
      'Nothing is paid: HR checks the draft on Payroll Runs and submits it there. Tell HR the counts, the salary rules, every row not added and why; never read out anyone\'s pay (the card\'s table has it).',
    ].join(' '),
    input_schema: { type: 'object', properties: {} },
    api: { method: 'POST', path: '/admin/payroll/runs' },
    async run(ctx) {
      const { file, rows } = sheetOf(ctx);
      const p = await planPayrollFromSheet(ctx.userId, { rows, fileName: file, today: ctx.today });
      if (p.run && p.run.status !== 'draft') return { data: { prepared: false, message: `${p.period}'s run is already ${p.run.status}: a sheet can only make or recalculate a draft.` }, links: LINKS };
      const title = `Payroll for ${p.period} from ${file}`;
      const lines = [
        { text: `People: ${plural(p.import.newPeople, 'new employee')} added${p.import.updated ? `, ${plural(p.import.updated, 'person', 'people')} updated` : ''}${p.import.unchanged ? `, ${p.import.unchanged} already here` : ''}.`, why: 'Each new person can sign in to the Sowaka app with their work email.' },
        ...(p.salaries.people || p.salaries.changed ? [
          { text: `Salaries: ${[p.salaries.people ? `${p.salaries.people} set` : '', p.salaries.changed ? `${p.salaries.changed} changed from ${p.periodFrom}` : ''].filter(Boolean).join(', ')}, on ${p.salaries.templates.map((t) => `${t.name}${t.exists ? '' : ' (new)'}`).join(', ')}.`, ...(p.salaries.changed ? { why: 'A changed salary applies from the month\'s first day; earlier months stay as they were paid.' } : {}) },
          ...p.salaries.rules.map((text) => ({ text })),
        ] : []),
        ...(p.yearSoFar ? [{ text: `Salary and TDS earlier this year for ${plural(p.yearSoFar, 'person', 'people')} go on their tax declaration, so this month's TDS counts the whole year.`, tone: 'info' as const }] : []),
        ...(p.salaries.keepTheirs ? [{ text: `${plural(p.salaries.keepTheirs, 'person keeps', 'people keep')} the salary they have.`, tone: 'info' as const }] : []),
        { text: `${p.period}'s ${p.run ? 'draft is recalculated' : 'draft run is made'}: ${plural(p.paidDays.fullMonth, 'person', 'people')} paid the full month, ${plural(p.paidDays.withLop, 'person', 'people')} with unpaid days${p.overtime.people ? `, overtime for ${p.overtime.people}` : ''}${p.reimbursement.people ? `, reimbursements for ${p.reimbursement.people}` : ''}.`, why: 'From the sheet\'s Paid Days; attendance in Sowaka is not read for this.' },
        { text: p.incomeTax.worked ? `Income tax: as the sheet has it for ${p.incomeTax.typed}; worked out by Sowaka for ${p.incomeTax.worked}.` : 'Income tax: as the sheet has it.', tone: 'info' as const },
        p.emailAllowed ? { text: `${plural(p.invites, 'new person is', 'new people are')} emailed how to sign in.`, tone: 'info' as const } : { text: 'Email is off for this company: nobody is emailed.', tone: 'warn' as const },
        ...(p.import.notImported.length ? [{ text: `Not added: ${p.import.notImported.slice(0, 6).map((e) => `row ${e.row} (${e.why})`).join('; ')}${p.import.notImported.length > 6 ? ` and ${p.import.notImported.length - 6} more` : ''}.`, tone: 'warn' as const }] : []),
        { text: 'Nobody is paid by this: check the draft on Payroll Runs and submit it there.', tone: 'info' as const },
      ];
      const proposalId = await propose(ctx, {
        kind: 'payroll.from_sheet', area: 'payroll', title,
        summary: `${plural(p.import.newPeople, 'new employee')}, ${plural(p.salaries.people, 'salary', 'salaries')}${p.salaries.changed ? `, ${p.salaries.changed} changed` : ''}, ${p.period}'s draft run${p.emailAllowed && p.invites ? `, ${plural(p.invites, 'sign-in email')}` : ''}.`,
        lines,
        effectiveFrom: p.periodFrom, undoable: false, typeToConfirm: p.table.length >= 10 ? String(p.table.length) : undefined,
        preview: { field: 'Payroll', rows: p.table.slice(0, 300).map((r) => ({ name: r.name, current: r.result, next: `${r.template ? `${r.template} · ` : ''}${rupees(r.monthlyFixedPaise)} a month · ${r.paidDays} paid days` })), skipped: p.import.notImported.map((e) => ({ who: `row ${e.row}`, reason: e.why })) },
        payload: { byUserId: ctx.userId, importId: p.importId, period: p.period, fileName: file, rows: payRows(rows) },
      });
      return { data: { prepared: true, title, ...facts(p, file), note: 'Nothing is saved until HR presses Confirm. HR sees every person in the card\'s table: do not list them.' }, tables: [table(p)], proposalId, links: LINKS };
    },
  },
);

defineExecutor('payroll.from_sheet', {
  async run(p) {
    const { byUserId, importId, period, fileName, rows } = p.payload as { byUserId: string; importId: string; period: string; fileName: string; rows: Record<string, string>[] };
    const r = await applyPayrollFromSheet(byUserId, { rows, importId, period, fileName });
    const parts = [
      `${plural(r.created, 'new employee')} added${r.updated ? `, ${r.updated} updated` : ''}`,
      `${plural(r.salaries, 'salary', 'salaries')} set${r.revised ? `, ${r.revised} changed` : ''}${r.templatesCreated.length ? ` (${plural(r.templatesCreated.length, 'template')} made)` : ''}`,
      r.yearSoFar ? `earlier salary and TDS this year for ${r.yearSoFar}` : '',
      r.payslips ? `${period}'s draft ${r.runMade ? 'made' : 'recalculated'}: ${plural(r.payslips, 'payslip')}` : '',
      r.claims ? `${plural(r.claims, 'reimbursement')} on it` : '',
      r.invited ? `${plural(r.invited, 'sign-in email')} sent` : '',
    ].filter(Boolean);
    return { message: `${parts.join('; ')}.${r.notInvited ? ` ${plural(r.notInvited, 'person was', 'people were')} not emailed.` : ''}${r.failed.length ? ` Not done: ${r.failed.slice(0, 5).join('; ')}.` : ''} Nobody is paid until the run is submitted on Payroll Runs.` };
  },
});
