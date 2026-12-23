// Salaries from a salary register (the sheet a payroll vendor exports: one row per person per month), through
// salaryRegister.service, which saves with the Salary Components, Salary Templates and Salary details services.
//  - salary_register_plan: reads the attached register for one month and says what would reproduce it: the
//    components to add, the template(s) and their rules, and each person's template and yearly CTC. Saves nothing.
//  - prepare_salary_register_setup: the same plan on ONE card; Confirm creates the components and templates and
//    sets everyone's salary; Undo puts every salary back and removes what the card created.
//  - prepare_register_run: ONE card that makes (or recalculates) that month's DRAFT run with the register's paid
//    days and income tax typed in. A draft pays nobody; submitting stays a separate step.
//  - payroll_register_check: the month's run against the register, line by line, to the rupee.
import {
  applySalaryRegister, checkRunAgainstRegister, planSalaryRegister, registerRunInputs, runFromRegister, undoSalaryRegister,
  type AppliedRegister, type SalaryRegisterPlan,
} from '../../services/salaryRegister.service';
import { defineExecutor, propose } from '../proposals';
import { defineTools, rupees, str, SuwiContext } from '../tools';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** A run's status as the Payroll Runs page words it. */
const statusWords = (s: string) => (s === 'pending_approval' ? 'submitted for approval' : s);
const LINKS = [{ label: 'Open Salary Templates', view: 'templates' }];

function registerRows(ctx: SuwiContext) {
  const s = ctx.sheet;
  if (!s) throw new Error('Attach the salary register first (the paperclip in the Suwi panel): one row per person, with an Employee ID column and what each person is paid for every salary component.');
  if (!s.records?.length) throw new Error(`"${s.file}" has no rows Suwi can read`);
  return { file: s.file, rows: s.records };
}
const mapOf = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, String(x)])) : undefined);
const monthIn = (v: unknown) => (typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v.trim()) ? v.trim() : undefined);
const MONTH_WORDS = ['jan(uary)?', 'feb(ruary)?', 'mar(ch)?', 'apr(il)?', 'may', 'june?', 'july?', 'aug(ust)?', 'sep(t|tember)?', 'oct(ober)?', 'nov(ember)?', 'dec(ember)?'];
/** The register month last worked on by each person, for a follow-up that does not name it ("now run it"). */
const lastMonth = new Map<string, { month: string; at: number }>();
const keepMonth = (ctx: SuwiContext, month: string) => { lastMonth.set(ctx.userId, { month, at: Date.now() }); return month; };
/**
 * The month to read. One HR named in the question, or the one this chat is already on, is taken; a month the
 * model picked by itself is dropped, so the latest month in the sheet is read (5 Dec 2026: asked for "this
 * register" with a file named "Sep-Nov 2026", it read September).
 */
function monthAsked(ctx: SuwiContext, v: unknown): string | undefined {
  const month = monthIn(v);
  if (!month || ctx.question === undefined) return month;
  const named = new RegExp(`\\b(${MONTH_WORDS[Number(month.slice(5)) - 1]})\\b|${month}`, 'i').test(ctx.question);
  const last = lastMonth.get(ctx.userId);
  return named || (last && last.month === month && Date.now() - last.at < 30 * 60_000) ? month : undefined;
}
const optionsOf = (ctx: SuwiContext, i: Record<string, unknown>) => ({ month: monthAsked(ctx, i.month), mapping: mapOf(i.mapping), names: mapOf(i.names), templateName: str(i.templateName, 40) || undefined });

const calcWords = (c: SalaryRegisterPlan['templates'][number]['components'][number], balancing?: string) =>
  c.payHeadCode === balancing ? 'what is left of CTC'
    : c.calculation.mode === 'percentage' ? `${c.calculation.percent}% of ${c.calculation.base === 'ctc' ? 'CTC' : 'Basic'}`
      : c.calculation.mode === 'flat_per_month' ? `${rupees(c.calculation.amountPaise ?? 0)} a month` : 'each person\'s own amount';

/** What the model reads: counts, rules and names. No one's pay. */
function facts(plan: SalaryRegisterPlan, file: string) {
  const nameOf = new Map(plan.components.map((c) => [c.code, c.name]));
  return {
    file, month: plan.period, otherMonthsInSheet: plan.months.filter((m) => m !== plan.period),
    amountsReadFrom: plan.hasRates ? 'the sheet\'s monthly-rate columns' : 'what was paid, scaled to a full month',
    people: plan.people.length, alreadyHaveASalary: plan.replacing,
    rules: plan.rules,
    componentsToAdd: plan.components.filter((c) => !c.exists).map((c) => `${c.name} (${plural(c.people, 'person', 'people')})`),
    componentsAlreadyThere: plan.components.filter((c) => c.exists).map((c) => c.name),
    templates: plan.templates.map((t) => ({ name: t.name, code: t.code, people: t.people, components: t.components.map((c) => `${nameOf.get(c.payHeadCode) ?? c.payHeadCode}: ${calcWords(c, t.balancingComponentCode)}`) })),
    // Each list is cut to its first 10; the count beside it is the whole number (23 Dec: Suwi said "10 people
    // are not in the sheet" for 20, counting the cut list).
    rowsMatchingNoOneCount: plan.unmatched.length,
    rowsMatchingNoOne: plan.unmatched.slice(0, 10).map((u) => `row ${u.row}: ${u.who}`),
    rowsLeftOutCount: plan.skipped.length,
    rowsLeftOut: plan.skipped.slice(0, 10).map((s) => `row ${s.row} ${s.who}: ${s.reason}`),
    employeesNotInTheSheetCount: plan.notInSheet.length,
    employeesNotInTheSheetFirst10: plan.notInSheet.slice(0, 10).map((u) => u.name),
    salariesApplyFromByDefault: plan.periodStart,
    columnsNotUsed: plan.columns.filter((c) => c.readAs === 'not used').length,
    columnsRead: plan.columns.filter((c) => c.readAs !== 'not used').map((c) => `${c.header} → ${c.readAs}`).slice(0, 60),
  };
}
const peopleTable = (plan: SalaryRegisterPlan) => {
  const tpl = new Map(plan.templates.map((t) => [t.code, t.name]));
  return {
    title: `Salaries from the register (${plan.period})`, columns: ['Row', 'Employee ID', 'Who', 'Template', 'Monthly fixed pay', 'Yearly'],
    rows: plan.people.slice(0, 300).map((p) => [p.row, p.employeeId, p.name, tpl.get(p.templateCode) ?? p.templateCode, rupees(p.grossMonthlyPaise), rupees(p.grossMonthlyPaise * 12)]),
  };
};

const PLAN_INPUT = {
  type: 'object',
  properties: {
    month: { type: 'string', description: 'YYYY-MM, ONLY when HR names a month. Otherwise omit it: the latest month in the sheet is read. Never take it from the file\'s name.' },
    templateName: { type: 'string', description: 'What to call the template; default "Standard"' },
    names: { type: 'object', description: 'Optional: the sheet\'s column label → the component\'s name in Sowaka, e.g. {"BOOKS & PERIOD. ALLOW": "Books & Periodicals Allowance"}' },
    mapping: { type: 'object', description: 'Optional, only when a column was read wrongly: header → employeeId | month | paidDays | lopDays | pf | esi | pt | lwf | incomeTax | gross | net | ignore | "rate:<component>" | "paid:<component>"' },
  },
};

defineTools(
  {
    name: 'salary_register_plan',
    area: 'payroll',
    payroll: true,
    label: (i) => `Salary register${i.month ? ` for ${i.month}` : ''}: the templates it needs`,
    description: 'Read the ATTACHED salary register (a payroll sheet: one row per person per month, with Basic, HRA, allowances, gross, PF, net pay) and work out what reproduces it in Sowaka: the salary components to add, the salary template(s) with each component\'s rule (found from the figures: e.g. HRA 50% of Basic, PF on everything except HRA up to the ceiling), and each person\'s template and yearly CTC. Use for "set up salaries / create salary templates from this register / sheet". Saves nothing. Tell HR the rules found, the templates, how many people, and every row left out with its reason; never read out anyone\'s pay (the table has it).',
    input_schema: PLAN_INPUT,
    api: { method: 'GET', path: '/admin/payroll/salary-templates' },
    async run(ctx, i) {
      const { file, rows } = registerRows(ctx);
      const plan = await planSalaryRegister(ctx.userId, rows, optionsOf(ctx, i));
      keepMonth(ctx, plan.period);
      return { data: { ...facts(plan, file), next: 'prepare_salary_register_setup makes the card that saves this.' }, tables: [peopleTable(plan)], links: LINKS };
    },
  },
  {
    name: 'prepare_salary_register_setup',
    area: 'payroll',
    payroll: true,
    acts: true,
    label: (i) => `Prepared: salaries from the register${i.month ? ` (${i.month})` : ''}`,
    description: 'Prepare setting up salaries from the ATTACHED salary register on ONE card: it adds the missing salary components, creates the salary template(s) and gives every matched person their template, yearly CTC and own amounts, from a date (from: YYYY-MM-DD; default the first day of the register\'s month as the company pays it, e.g. 26 Nov for a 26th–25th December). Same inputs as salary_register_plan. Changes nothing until HR confirms; Undo puts every salary back as it was and removes the templates and components the card created. Tell HR the templates, how many people, and every row left out; never read out anyone\'s pay.',
    input_schema: { ...PLAN_INPUT, properties: { ...PLAN_INPUT.properties, from: { type: 'string', description: 'YYYY-MM-DD the salaries apply from, only when HR names a date; default the first day of the register\'s pay month' } } },
    api: { method: 'PUT', path: '/admin/payroll/salary-structures/x' },
    async run(ctx, i) {
      const { file, rows } = registerRows(ctx);
      const plan = await planSalaryRegister(ctx.userId, rows, optionsOf(ctx, i));
      keepMonth(ctx, plan.period);
      const from = /^\d{4}-\d{2}-\d{2}$/.test(str(i.from)) ? str(i.from) : plan.periodStart;
      const add = plan.components.filter((c) => !c.exists);
      const title = `Set up ${plural(plan.people.length, 'salary', 'salaries')} from ${file} (${plan.period})`;
      const tplName = new Map(plan.templates.map((t) => [t.code, t.name]));
      const proposalId = await propose(ctx, {
        kind: 'payroll.salary_register', area: 'payroll', title,
        summary: `${plural(plan.templates.length, 'salary template')} (${plan.templates.map((t) => `${t.name}: ${t.people}`).join(', ')}), ${plural(add.length, 'new salary component')}, ${plural(plan.people.length, 'person', 'people')} from ${from}.`,
        lines: [
          ...plan.rules.map((text) => ({ text })),
          ...(add.length ? [{ text: `New salary components: ${add.map((c) => c.name).join(', ')}.`, why: 'Earnings paid on paid days, taxable, each at the person\'s own amount.' }] : []),
          { text: `Each person's yearly CTC is twelve times their monthly fixed pay in the register${plan.hasRates ? '' : ' (worked back from what was paid, as the sheet has no monthly-rate columns)'}.`, why: 'Where the company counts employer PF inside CTC, that is added so the pay itself stays as the register has it.' },
          ...(plan.replacing ? [{ text: `${plural(plan.replacing, 'person already has', 'people already have')} a salary: it is replaced.`, tone: 'warn' as const }] : []),
          ...(plan.unmatched.length ? [{ text: `${plural(plan.unmatched.length, 'row matches', 'rows match')} no employee and ${plan.unmatched.length === 1 ? 'is' : 'are'} left out: ${plan.unmatched.slice(0, 6).map((u) => u.who).join(', ')}.`, tone: 'warn' as const }] : []),
          ...(plan.skipped.length ? [{ text: `Left out: ${plan.skipped.slice(0, 6).map((s) => `${s.who} (${s.reason})`).join('; ')}.`, tone: 'info' as const }] : []),
          ...(plan.notInSheet.length ? [{ text: `Not in the sheet, so no salary from it: ${plan.notInSheet.slice(0, 8).map((u) => u.name).join(', ')}${plan.notInSheet.length > 8 ? ` and ${plan.notInSheet.length - 8} more` : ''}.`, tone: 'info' as const }] : []),
          { text: 'Nobody is paid by this: it sets salaries. Undo puts every salary back and removes the templates and components created here.', tone: 'info' },
        ],
        effectiveFrom: from, undoable: true, typeToConfirm: plan.people.length >= 10 ? String(plan.people.length) : undefined,
        preview: { field: 'Salary', rows: plan.people.slice(0, 300).map((p) => ({ name: p.name, current: '', next: `${tplName.get(p.templateCode) ?? p.templateCode} · ${rupees(p.grossMonthlyPaise)} a month` })), skipped: plan.unmatched.map((u) => ({ who: u.who, reason: 'no employee with this ID' })) },
        payload: { byUserId: ctx.userId, from, period: plan.period, components: plan.components, templates: plan.templates, people: plan.people },
      });
      return { data: { prepared: true, title, from, ...facts(plan, file), note: 'Nothing is saved until HR presses Confirm. HR sees every person in the card\'s table: do not list them.' }, proposalId, links: LINKS };
    },
  },
  {
    name: 'prepare_register_run',
    area: 'payroll',
    payroll: true,
    acts: true,
    label: (i) => `Prepared: ${i.month ?? 'the register month'}'s draft run from the register`,
    description: 'Prepare ONE card that makes the register month\'s DRAFT payroll run (or recalculates the draft) with the ATTACHED register\'s paid days (as loss-of-pay days) and income tax typed in for each person, so the run can be compared with the register (payroll_register_check). For "run the numbers / run the month from the register / parallel run". A draft pays nobody and sends no payslips; submitting is a separate step. Refuses a month whose run is already submitted, approved or paid.',
    input_schema: { type: 'object', properties: { month: PLAN_INPUT.properties.month, mapping: PLAN_INPUT.properties.mapping } },
    api: { method: 'POST', path: '/admin/payroll/runs' },
    async run(ctx, i) {
      const { file, rows } = registerRows(ctx);
      const r = await registerRunInputs(ctx.userId, rows, { month: monthAsked(ctx, i.month), mapping: mapOf(i.mapping) });
      keepMonth(ctx, r.period);
      if (!r.people) return { data: { prepared: false, message: `No one in the sheet has a salary in Sowaka yet for ${r.period}: set up the salaries first (prepare_salary_register_setup).` } };
      if (r.run && r.run.status !== 'draft') return { data: { prepared: false, message: `${r.period}'s run is ${statusWords(r.run.status)}; only a draft can be calculated from the register.` } };
      const title = `${r.run ? 'Recalculate' : 'Calculate'} ${r.period}'s draft run from ${file}`;
      const proposalId = await propose(ctx, {
        kind: 'payroll.register_run', area: 'payroll', title,
        summary: `${plural(r.people, 'payslip')} worked out as a draft, with the register's paid days and income tax.`,
        lines: [
          { text: `${plural(r.withLop, 'person has', 'people have')} loss-of-pay days in the register; ${plural(r.withTax, 'person has', 'people have')} income tax.`, why: 'Typed on the run as HR would on Payroll Runs, so attendance in Sowaka does not change the figures.' },
          ...(r.noSalary.length ? [{ text: `No salary in Sowaka, so not on the run: ${r.noSalary.slice(0, 8).join(', ')}.`, tone: 'warn' as const }] : []),
          { text: 'A draft pays nobody and no payslip reaches the app. It can be recalculated any time.', tone: 'info' },
        ],
        effectiveFrom: ctx.today, undoable: false,
        payload: { byUserId: ctx.userId, period: r.period, lopDays: r.lopDays, incomeTaxPaise: r.incomeTaxPaise },
      });
      return { data: { prepared: true, title, month: r.period, payslips: r.people, withLossOfPay: r.withLop, withIncomeTax: r.withTax, notOnTheRun: r.noSalary.slice(0, 10), next: 'After Confirm, payroll_register_check compares the run with the register.' }, proposalId, links: [{ label: 'Open Payroll Runs', view: 'payruns' }] };
    },
  },
  {
    name: 'payroll_register_check',
    area: 'payroll',
    payroll: true,
    label: (i) => `Payroll run against the register${i.month ? ` (${i.month})` : ''}`,
    description: 'Compare a month\'s payroll run in Sowaka with the ATTACHED salary register, line by line to the rupee: each earning, gross pay, PF, ESI, professional tax, LWF, income tax and net pay. Says how many people match on every line and lists each difference with both figures and, where the sheet shows it, why (e.g. the register pays someone under another state). Use for "does the run match the register / verify the numbers / compare with the sheet". Give the counts and each difference; say plainly when everything matches.',
    input_schema: { type: 'object', properties: { month: PLAN_INPUT.properties.month, mapping: PLAN_INPUT.properties.mapping } },
    api: { method: 'GET', path: '/admin/payroll/runs' },
    async run(ctx, i) {
      const { file, rows } = registerRows(ctx);
      const c = await checkRunAgainstRegister(ctx.userId, rows, { month: monthAsked(ctx, i.month), mapping: mapOf(i.mapping) });
      keepMonth(ctx, c.period);
      if (!c.run) return { data: { file, month: c.period, run: null, message: `There is no payroll run for ${c.period} yet. prepare_register_run makes the draft from the register.` } };
      return {
        data: {
          file, month: c.period, runStatus: statusWords(c.run.status), payslipsOnTheRun: c.run.payslips, peopleCompared: c.compared, matchOnEveryLine: c.matching,
          matchingPerLine: c.lines,
          differences: c.differences.slice(0, 20).map((d) => ({ who: d.name, employeeId: d.employeeId, line: d.line, register: d.register, sowaka: d.sowaka, ...(d.why ? { why: d.why } : {}) })),
          moreDifferences: Math.max(0, c.differences.length - 20), inTheRegisterWithoutAPayslip: c.noPayslip.slice(0, 10),
        },
        tables: c.differences.length ? [{ title: `Where the ${c.period} run differs from the register`, columns: ['Employee ID', 'Who', 'Line', 'Register', 'Sowaka', 'Why'], rows: c.differences.slice(0, 300).map((d) => [d.employeeId, d.name, d.line, d.register, d.sowaka, d.why ?? '']) }] : undefined,
        links: [{ label: 'Open Payroll Runs', view: 'payruns' }],
      };
    },
  },
);

defineExecutor('payroll.salary_register', {
  async run(p) {
    const { byUserId, from, components, templates, people } = p.payload as { byUserId: string; from: string } & Pick<SalaryRegisterPlan, 'components' | 'templates' | 'people'>;
    const r = await applySalaryRegister(byUserId, { components, templates, people }, from);
    const made = [r.templatesCreated.length ? plural(r.templatesCreated.length, 'template') : '', r.componentsCreated.length ? plural(r.componentsCreated.length, 'component') : ''].filter(Boolean).join(' and ');
    return {
      message: `${plural(r.saved, 'salary', 'salaries')} set from ${from}${made ? `; ${made} created` : ''}.${r.failed.length ? ` Not done: ${r.failed.slice(0, 5).map((f) => `${f.name} (${f.message})`).join('; ')}.` : ''}`,
      undo: { before: r.before, templatesCreated: r.templatesCreated, componentsCreated: r.componentsCreated },
    };
  },
  async undo(p) {
    const { byUserId } = p.payload as { byUserId: string };
    const kept = p.undo as Pick<AppliedRegister, 'before' | 'templatesCreated' | 'componentsCreated'> | undefined;
    if (!kept) throw new Error('What was there before was not kept; change the salaries on Salary details.');
    const r = await undoSalaryRegister(byUserId, kept);
    return `${plural(r.restored, 'salary', 'salaries')} put back, ${r.removed} removed.${r.kept.length ? ` Left in place: ${r.kept.join('; ')}.` : ''}`;
  },
});

defineExecutor('payroll.register_run', {
  async run(p) {
    const { byUserId, period, lopDays, incomeTaxPaise } = p.payload as { byUserId: string; period: string; lopDays: Record<string, number>; incomeTaxPaise: Record<string, number> };
    const r = await runFromRegister(byUserId, { period, lopDays, incomeTaxPaise });
    return { message: `${period}'s draft run ${r.made ? 'made' : 'recalculated'}: ${plural(r.payslips, 'payslip')}. Nobody is paid until it is submitted.` };
  },
});
