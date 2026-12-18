// Payroll actions: a what-if on one person's pay (nothing saved), assigning a
// salary template and CTC as a prepared action with Undo, and running a month's
// payroll as a prepared action whose pre-flight says what is missing and what
// Submit locks. Every tool here needs payroll access; the executors call the
// same services the Salary details and Payroll Runs pages use.
import { employeePaymentDetails, leaves, payrollRuns, payslips, salaryStructures, salaryTemplates, users } from '../../config/db';
import { previewSalaryStructure, upsertSalaryStructure } from '../../services/salaryStructure.service';
import { createRun, recomputeRun, submitRun } from '../../services/payrollRun.service';
import { SalaryCalcResult } from '../../services/salary-calculator';
import { projectedTaxable } from '../../services/payroll-run.calculator';
import { declarationsFor, runTds, tdsConfigsFor, ytdFor } from '../../services/tds.service';
import { statutoryConfigForPeriod } from '../../services/payrollConfig.service';
import { fyOf } from '../../shared/payroll/tds';
import { statutorySettingsFor } from '../../services/statutorySettings.service';
import { epfCeilingForPeriod, ratePercentLabel, StatutoryConfig } from '../../shared/payroll/statutory-config';
import { SalaryStructure } from '../../models/salaryStructure.model';
import { findPerson } from './people';
import { defineTools, monthOf, num, rupees, str, SuwiContext, type ToolOutput } from '../tools';
import { defineExecutor, propose } from '../proposals';
import { ACTIVE, niceDate } from './team';
import { resolveBulk } from './bulk';


const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (period: string) => `${MONTHS[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`;
export const nextPeriod = (period: string) => {
  const y = Number(period.slice(0, 4)), m = Number(period.slice(5, 7));
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};
const toPaise = (rupeesIn: unknown) => (rupeesIn === undefined || rupeesIn === null || rupeesIn === '' ? undefined : Math.round(num(rupeesIn, NaN, 0) * 100));
/** A change in net pay this big against last month is flagged in the pre-flight. */
const JUMP_PCT = 20;
const signed = (paise: number) => `${paise < 0 ? "−" : "+"}${rupees(Math.abs(paise))}`;

/** The last day of the ESI contribution period (April–September or October–March) a month falls in, as YYYY-MM-DD. */
export function esiPeriodEnd(period: string): string {
  const y = Number(period.slice(0, 4)), m = Number(period.slice(5, 7));
  return m >= 4 && m <= 9 ? `${y}-09-30` : `${m >= 10 ? y + 1 : y}-03-31`;
}

/** A computed structure as small plain lines Claude can read and compare. */
export function describeComputed(c: SalaryCalcResult) {
  const line = (l: SalaryCalcResult['earnings'][number]) => ({ code: l.code, name: l.payslipName, monthly: rupees(l.monthlyPaise), how: l.calcLabel });
  return {
    annualCtc: rupees(c.annualCtcPaise), monthlyCtc: rupees(c.monthlyCtcPaise),
    earnings: c.earnings.map(line), reimbursements: c.reimbursements.map(line), benefits: c.benefits.map(line), deductions: c.deductions.map(line),
    gross: rupees(c.grossMonthlyPaise), pfWage: rupees(c.pfWagePaise),
    pf: { employee: rupees(c.statutory.epf.employeePaise), employer: rupees(c.statutory.epf.employerTotalPaise) },
    esi: c.statutory.esi.applicable ? { employee: rupees(c.statutory.esi.employeePaise), employer: rupees(c.statutory.esi.employerPaise) } : 'not applicable',
    pt: rupees(c.statutory.pt.amountPaise),
    lwf: c.statutory.lwf.applicable ? rupees(c.statutory.lwf.employeePaise) : 'not applicable',
    netBeforeTax: rupees(c.netMonthlyPaise), employerCost: rupees(c.employerCostMonthlyPaise),
    overBudget: c.overBudget || undefined,
  };
}

/** The TDS the engine would take each month on this structure, when the org has TDS on and a config for the FY. */
export async function tdsProjection(org: string, userId: string, period: string, c: SalaryCalcResult): Promise<{ monthlyPaise: number; annualPaise: number; regime: string } | null> {
  const settings = await statutorySettingsFor(org);
  if (!settings.tds?.enabled) return null;
  const { fy } = fyOf(period);
  const configs = await tdsConfigsFor(fy);
  if (configs.size === 0) return null;
  const [ytd, decl, statutory] = await Promise.all([ytdFor(org, period, [userId]), declarationsFor(org, fy, [userId]), statutoryConfigForPeriod(period)]);
  const d = decl.get(userId);
  const taxable = projectedTaxable(c, statutory.mealCard.exemptMonthlyPaise);
  const byType = (t: string) => c.earnings.filter((l) => l.componentType === t).reduce((s, l) => s + l.monthlyPaise, 0);
  const r = runTds({
    configs, regime: d?.regime ?? settings.tds.defaultRegime, period, ytd: ytd.get(userId),
    currentTaxablePaise: taxable, futureMonthlyTaxablePaise: taxable,
    basicMonthlyPaise: byType('basic'), hraMonthlyPaise: byType('hra'),
    employeePfMonthlyPaise: c.statutory.epf.employeePaise, ptMonthlyPaise: c.statutory.pt.amountPaise, declarations: d?.declarations,
  });
  return r ? { monthlyPaise: r.monthlyTdsPaise, annualPaise: r.annualTaxPaise, regime: r.regime } : null;
}

/** Plain-words reasons for the surprises in a breakup, for teaching mode. */
export function whyLines(c: SalaryCalcResult, period: string, config: StatutoryConfig, before?: SalaryCalcResult): string[] {
  const out: string[] = [];
  const ceiling = epfCeilingForPeriod(config, period);
  const basic = c.earnings.filter((l) => l.componentType === 'basic').reduce((s, l) => s + l.monthlyPaise, 0);
  const epf = c.statutory.epf;
  if (epf.employeePaise > 0 && epf.contributionWagePaise < c.pfWagePaise) {
    out.push(`PF is worked out on ${rupees(epf.contributionWagePaise)}, not the full PF wage of ${rupees(c.pfWagePaise)}: the company applies the statutory ceiling of ${rupees(ceiling)} a month, so PF stops growing once the PF wage passes it.`);
  } else if (epf.employeePaise > 0 && before && before.statutory.epf.employeePaise === epf.employeePaise && basic !== before.earnings.filter((l) => l.componentType === 'basic').reduce((s, l) => s + l.monthlyPaise, 0)) {
    out.push(`PF did not change although Basic did: both are at or above the ${rupees(ceiling)} ceiling, so the contribution is the same either way.`);
  }
  if (epf.employeePaise === 0) out.push('No PF: either PF is off for this person, or the company has it off in Statutory Components.');
  const esiCeiling = config.esi.grossCeilingPaise;
  if (c.statutory.esi.applicable) {
    out.push(`ESI applies because the ESI wage is at or under ${rupees(esiCeiling)} a month: ${ratePercentLabel(config.esi.employeeRate)} from the employee, ${ratePercentLabel(config.esi.employerRate)} from the employer.`);
  } else if (before?.statutory.esi.applicable) {
    out.push(`ESI shows as stopping here, but in a real run it continues until ${niceDate(esiPeriodEnd(period))}, the end of the current contribution period (April–September or October–March): the law keeps a person covered for the half-year they crossed ${rupees(esiCeiling)} in.`);
  } else if (c.grossMonthlyPaise > esiCeiling && c.grossMonthlyPaise <= esiCeiling * 1.1) {
    out.push(`ESI does not apply: gross is just above ${rupees(esiCeiling)}. A cut that takes gross under it would bring ESI back.`);
  }
  if (c.statutory.pt.amountPaise > 0) out.push(`Professional tax of ${rupees(c.statutory.pt.amountPaise)} follows the slab of the person's work state; it changes only when gross crosses a slab edge.`);
  if (c.overBudget) out.push('The CTC is too small for the fixed components: the balancing component would go negative, so it is shown as zero and gross exceeds CTC.');
  const bonus = c.earnings.find((l) => l.componentType === 'statutory_bonus');
  if (bonus && bonus.monthlyPaise === 0) out.push(`Statutory Bonus is zero because Basic is above ${rupees(config.bonus.eligibilityCeilingPaise)} a month, the Bonus Act's limit.`);
  if (c.includedInCtcPaise > 0) out.push(`${rupees(c.includedInCtcPaise)} of employer PF/ESI sits inside the CTC, so the balancing component is smaller by that much.`);
  return out;
}

async function structureOf(org: string, userId: string) {
  return salaryStructures().findOne({ org, userId });
}

async function person(ctx: SuwiContext, userId: string) {
  const p = await users().findOne({ org: ctx.org, userId }, { projection: { _id: 0, userId: 1, name: 1 } });
  if (!p) throw new Error('That person is not in this company');
  return p;
}

async function templateByCodeOrName(org: string, given: string) {
  const all = await salaryTemplates().find({ org }).toArray();
  const n = given.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return all.find((t) => t.code.toLowerCase() === given.toLowerCase().trim()) ?? all.find((t) => t.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() === n) ?? all.filter((t) => t.name.toLowerCase().includes(n)).sort((a, b) => a.name.length - b.name.length)[0];
}

/** The template and CTC edits as previewSalaryStructure takes them. */
function editsFrom(i: Record<string, unknown>, existing: SalaryStructure | null) {
  const input: Record<string, unknown> = {};
  if (i.templateCode) input.salaryTemplateCode = String(i.templateCode).trim().toUpperCase();
  const ctc = toPaise(i.annualCtcRupees);
  if (ctc !== undefined) input.annualCtcPaise = ctc;
  const basicPct = i.basicPercentOfCtc === undefined ? undefined : num(i.basicPercentOfCtc, NaN, 1, 100);
  if (basicPct !== undefined && Number.isFinite(basicPct)) {
    input.overrides = { ...(existing?.overrides ?? {}), edit: { ...(existing?.overrides?.edit ?? {}), BASIC: { mode: 'percentage', percent: basicPct, base: 'ctc' } } };
  }
  return input;
}

defineTools(
  {
    name: 'simulate_pay',
    area: 'payroll',
    payroll: true,
    label: (i) => `What-if on pay${i.annualCtcRupees ? ` at ₹${Number(i.annualCtcRupees).toLocaleString('en-IN')}` : ''}`,
    description: 'What-if simulator: runs the salary calculation for one person with edited inputs (annual CTC in rupees, salary template code, Basic as a percent of CTC) WITHOUT saving anything, and returns before and after: components, PF, ESI, PT, projected TDS, net, with a plain-words reason for each surprise. Use salary_templates for template codes. Find userIds with search_people.',
    input_schema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        annualCtcRupees: { type: 'number', description: 'New annual CTC in rupees (not paise)' },
        templateCode: { type: 'string', description: 'Salary template code to try' },
        basicPercentOfCtc: { type: 'number', description: 'Try Basic at this percent of CTC' },
      },
      required: ['userId'],
    },
    api: { method: 'POST', path: '/admin/payroll/salary-structures/x/preview' },
    async run(ctx, i) {
      // A name or employee ID works too (30 Nov 2026: "Vikrant" was refused as "not in this company").
      const userId = (await findPerson(ctx, str(i.userId) || str(i.person))).userId;
      const who = await person(ctx, userId);
      const existing = await structureOf(ctx.org, userId);
      const edits = editsFrom(i, existing);
      if (!Object.keys(edits).length) throw new Error('Give something to change: annualCtcRupees, templateCode or basicPercentOfCtc');
      if (edits.salaryTemplateCode) {
        const t = await templateByCodeOrName(ctx.org, String(edits.salaryTemplateCode));
        if (!t) throw new Error(`No salary template "${i.templateCode}"`);
        edits.salaryTemplateCode = t.code;
      }
      if (!existing?.salaryTemplateCode && !edits.salaryTemplateCode) throw new Error(`${who.name} has no salary template yet: give a templateCode to simulate`);
      const period = ctx.today.slice(0, 7);
      const before = existing?.salaryTemplateCode ? (await previewSalaryStructure(ctx.userId, userId, {})).computed : null;
      const after = (await previewSalaryStructure(ctx.userId, userId, edits)).computed;
      const [tdsBefore, tdsAfter] = await Promise.all([before ? tdsProjection(ctx.org, userId, period, before) : null, tdsProjection(ctx.org, userId, period, after)]);
      const net = (c: SalaryCalcResult, t: { monthlyPaise: number } | null) => c.netMonthlyPaise - (t?.monthlyPaise ?? 0);
      return {
        data: {
          person: who.name, userId, simulated: true, nothingSaved: true,
          changes: { template: edits.salaryTemplateCode ?? existing?.salaryTemplateCode, annualCtc: rupees(Number(edits.annualCtcPaise ?? existing?.annualCtcPaise ?? 0)), basicPercentOfCtc: i.basicPercentOfCtc ?? undefined },
          before: before ? { ...describeComputed(before), tds: tdsBefore ? { monthly: rupees(tdsBefore.monthlyPaise), regime: tdsBefore.regime } : 'not projected', netAfterTax: rupees(net(before, tdsBefore)) } : 'no structure yet',
          after: { ...describeComputed(after), tds: tdsAfter ? { monthly: rupees(tdsAfter.monthlyPaise), regime: tdsAfter.regime } : 'not projected', netAfterTax: rupees(net(after, tdsAfter)) },
          netChange: before ? signed(net(after, tdsAfter) - net(before, tdsBefore)) : undefined,
          why: whyLines(after, period, await statutoryConfigForPeriod(period), before ?? undefined),
          note: 'A simulation for a full month at today\'s statutory rules; a real run also applies loss of pay, overtime, claims and the ESI contribution period.',
        },
        links: [{ label: `Open ${who.name.split(' ')[0]}'s salary`, view: 'salarydetails', userId }],
      };
    },
  },
  {
    name: 'prepare_assign_salary_template',
    area: 'payroll',
    payroll: true,
    acts: true,
    label: (i) => `Prepared: salary template ${i.templateCode ?? ''}${i.fromTemplate ? ` for everyone on ${i.fromTemplate}` : ''}${i.annualCtcRupees ? ` at ₹${Number(i.annualCtcRupees).toLocaleString('en-IN')}` : ''}`,
    description: [
      'Prepare moving one person or many to a salary template from a date (one person may also get a new annual CTC in rupees). Changes nothing: it creates a "What will happen" card, and refuses a month whose payroll is already submitted. HR confirms on the card; Undo restores each previous structure.',
      'Many people ("move the 4 people on Standard + allowances to Standard", "everyone on template X to Y"): fromTemplate = the template they are on now (code or name), and/or names / employeeIds / userIds. One card with each person\'s template and net pay before and after; everyone keeps their CTC and their own amounts. Needs no lookup first: pass names as typed, and "1st" / "2nd template" as typed (the tool reads them as the templates with the most people, in order) with count = the number of people they said ("the 4 people" → 4).',
    ].join(' '),
    input_schema: {
      type: 'object',
      properties: {
        userId: { type: 'string', description: 'One person' },
        templateCode: { type: 'string', description: 'The salary template to move to: code, name, or "1st" as typed' },
        fromTemplate: { type: 'string', description: 'Everyone now on this salary template: code, name, or "2nd" as typed' },
        count: { type: 'number', description: 'How many people they said are moving ("the 4 people" → 4)' },
        names: { type: 'array', items: { type: 'string' } },
        employeeIds: { type: 'array', items: { type: 'string' } },
        userIds: { type: 'array', items: { type: 'string' } },
        annualCtcRupees: { type: 'number', description: 'One person only: annual CTC in rupees; omit to keep the current CTC' },
        effectiveFrom: { type: 'string', description: 'YYYY-MM-DD; default the 1st of next month' },
      },
      required: ['templateCode'],
    },
    api: { method: 'PUT', path: '/admin/payroll/salary-structures/x' },
    async run(ctx, i) {
      // Many people, or everyone on a template (15 Dec 2026, Maxima: "move the 4 people from 2nd template to 1st").
      const many = Boolean(str(i.fromTemplate)) || (!str(i.userId) && num(i.count, 0, 0) > 0) || ['names', 'employeeIds', 'userIds'].some((k) => Array.isArray(i[k]) && (i[k] as unknown[]).length > 0);
      if (many) {
        const out = await prepareManySalaryTemplate(ctx, i);
        if (!('single' in out)) return out;
        i = { ...i, userId: out.single };
      }
      const userId = str(i.userId);
      if (!userId) throw new Error('Say who moves: a person, names, or fromTemplate (everyone on a template)');
      const who = await person(ctx, userId);
      const tpl = await templateByCodeOrName(ctx.org, str(i.templateCode));
      if (!tpl) throw new Error(`No salary template "${str(i.templateCode)}"`);
      if (!tpl.active) throw new Error(`${tpl.name} is inactive; make it active on Salary Templates first`);
      const existing = await structureOf(ctx.org, userId);
      const ctcPaise = toPaise(i.annualCtcRupees) ?? existing?.annualCtcPaise;
      if (!ctcPaise) throw new Error(`${who.name} has no CTC yet: give annualCtcRupees`);
      const from = typeof i.effectiveFrom === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(i.effectiveFrom) ? i.effectiveFrom : `${nextPeriod(ctx.today.slice(0, 7))}-01`;
      const period = from.slice(0, 7);
      // A month that is already submitted was paid on the old structure; a change must land on an open month.
      const run = await payrollRuns().findOne({ org: ctx.org, period });
      if (run && run.status === 'paid') throw new Error(`${monthName(period)}'s payroll is already submitted. Choose ${monthName(nextPeriod(period))} or later; a submitted month is never worked out again.`);
      const sameTemplate = existing?.salaryTemplateCode === tpl.code;
      const sameCtc = existing?.annualCtcPaise === ctcPaise;
      if (sameTemplate && sameCtc) return { data: { nothingToDo: true, message: `${who.name} is already on ${tpl.name} at ${rupees(ctcPaise)} a year.` } };
      const before = existing?.salaryTemplateCode ? (await previewSalaryStructure(ctx.userId, userId, {})).computed : null;
      const after = (await previewSalaryStructure(ctx.userId, userId, { salaryTemplateCode: tpl.code, annualCtcPaise: ctcPaise })).computed;
      const [tdsBefore, tdsAfter] = await Promise.all([before ? tdsProjection(ctx.org, userId, period, before) : null, tdsProjection(ctx.org, userId, period, after)]);
      const thisMonth = ctx.today.slice(0, 7);
      const thisRun = period === thisMonth ? run : await payrollRuns().findOne({ org: ctx.org, period: thisMonth }, { projection: { status: 1 } });
      const split = after.earnings.filter((l) => l.monthlyPaise > 0).map((l) => `${l.payslipName} ${rupees(l.monthlyPaise)}`).join(', ');
      // Someone covered by ESI now stays covered to the end of the contribution period, even when the new pay is over the limit.
      const esiEnd = esiPeriodEnd(thisMonth);
      const esiContinues = Boolean(before?.statutory.esi.applicable) && !after.statutory.esi.applicable && esiPeriodEnd(period) === esiEnd;
      const lwf = after.statutory.lwf.applicable && after.statutory.lwf.employeePaise > 0 ? `, LWF ${rupees(after.statutory.lwf.employeePaise)}` : '';
      const fromNice = niceDate(from);
      const oldTemplate = existing?.salaryTemplateCode ? (await salaryTemplates().findOne({ org: ctx.org, code: existing.salaryTemplateCode }, { projection: { name: 1 } }))?.name ?? existing.salaryTemplateCode : null;
      const tdsLine = tdsAfter
        ? `Income tax (TDS) ${tdsBefore ? `${rupees(tdsBefore.monthlyPaise)} → ` : ''}${rupees(tdsAfter.monthlyPaise)} a month under the ${tdsAfter.regime} regime.`
        : 'TDS is not projected (the company has the TDS engine off or no tax config for this year).';
      const lines: { text: string; why?: string; tone?: 'info' | 'warn' }[] = [
        { text: `Monthly CTC ${rupees(after.monthlyCtcPaise)}: ${split}.`, why: `Each component follows ${tpl.name}'s rule (${after.earnings.map((l) => `${l.payslipName}: ${l.calcLabel}`).join('; ')}).` },
        { text: `Deductions: PF ${rupees(after.statutory.epf.employeePaise)}, ESI ${after.statutory.esi.applicable ? rupees(after.statutory.esi.employeePaise) : esiContinues ? `continues until ${niceDate(esiEnd)}` : 'none'}, PT ${rupees(after.statutory.pt.amountPaise)}${lwf}.`, why: whyLines(after, period, await statutoryConfigForPeriod(period), before ?? undefined).join(' ') || undefined },
        ...(esiContinues ? [{ text: `ESI is still deducted until ${niceDate(esiEnd)}: ${who.name.split(' ')[0]} is covered now, and coverage lasts to the end of the contribution period even though the new gross is over ${rupees((await statutoryConfigForPeriod(period)).esi.grossCeilingPaise)}. The net below leaves it out, so take-home is lower by the ESI until then.`, tone: 'warn' as const }] : []),
        { text: `Net before tax ${before ? `${rupees(before.netMonthlyPaise)} → ` : ''}${rupees(after.netMonthlyPaise)} a month for a full month.` },
        { text: tdsLine, why: 'The engine spreads the year\'s projected tax over the months left in the financial year, so a mid-year change moves every remaining month.' },
        period === thisMonth
          ? { text: `${monthName(thisMonth)}: ${thisRun ? (thisRun.status === 'draft' ? 'the draft run is recalculated on the new structure when HR next calculates it' : 'the run is not a draft, so the change reaches the next run') : 'no run yet; it is worked out on the new structure'}; ${monthName(nextPeriod(thisMonth))} and after follow the new structure.`, tone: 'info' }
          : { text: `${monthName(thisMonth)}${thisRun?.status === 'paid' ? ' is already paid and' : ''} stays on the current structure; ${monthName(period)} onward follows the new one.`, tone: 'info' },
        ...(existing ? [{ text: `Now: ${oldTemplate ?? 'no template'} at ${rupees(existing.annualCtcPaise)} a year → ${tpl.name} at ${rupees(ctcPaise)} a year from ${fromNice}${sameCtc ? '' : ', recorded as a revision in the salary history'}.` }] : [{ text: 'This is the first salary structure for this person; it is saved as active.' }]),
        { text: `Their payslip from ${monthName(period)} shows the new structure.`, tone: 'info' },
        ...(after.overBudget ? [{ text: 'The CTC is too small for this template\'s fixed components; the balancing component would go negative.', tone: 'warn' as const }] : []),
      ];
      const proposalId = await propose(ctx, {
        kind: 'assign_salary_template', area: 'payroll', title: `${who.name}: ${tpl.name}${sameCtc ? '' : ` at ${rupees(ctcPaise)}`} from ${fromNice}`,
        summary: `${who.name} moves to ${tpl.name}${sameCtc ? '' : ` with an annual CTC of ${rupees(ctcPaise)}`} from ${fromNice}. Net before tax ${rupees(after.netMonthlyPaise)} a month.`,
        lines, effectiveFrom: from, undoable: true,
        payload: { userId, name: who.name, byUserId: ctx.userId, templateCode: tpl.code, templateName: tpl.name, annualCtcPaise: ctcPaise, effectiveFrom: from, previous: existing ? { ...existing, _id: undefined } : null },
      });
      return {
        data: { prepared: true, title: `${who.name} to ${tpl.name} from ${fromNice}`, after: describeComputed(after), tds: tdsAfter ? rupees(tdsAfter.monthlyPaise) : null, note: 'Nothing is saved until HR presses Confirm on the card.' },
        proposalId,
        links: [{ label: `Open ${who.name.split(' ')[0]}'s salary`, view: 'salarydetails', userId }],
      };
    },
  },
  {
    name: 'prepare_payroll_run',
    area: 'payroll',
    payroll: true,
    acts: true,
    label: (i) => `Prepared: run payroll for ${i.period ?? 'this month'}`,
    description: 'Prepare running payroll for a month (YYYY-MM): a pre-flight of what is missing (salary template, bank account, PAN, attendance still to come, pay that jumps against last month) and what Submit locks. Changes nothing until HR types the month and confirms; then the run is calculated (or the draft recalculated) and submitted through the Payroll Runs flow. Submit is final: there is no Undo.',
    input_schema: { type: 'object', properties: { period: { type: 'string', description: 'YYYY-MM' } } },
    api: { method: 'POST', path: '/admin/payroll/runs' },
    async run(ctx, i) {
      const period = monthOf(i.period, ctx.today);
      const name = monthName(period);
      const run = await payrollRuns().findOne({ org: ctx.org, period });
      if (run && run.status === 'paid') return { data: { alreadySubmitted: true, message: `${name}'s payroll was submitted on ${run.paidAt?.toISOString().slice(0, 10) ?? '?'} for ${run.employeeCount} people.` }, links: [{ label: 'Open payroll runs', view: 'payruns' }] };
      if (run && run.status !== 'draft' && run.status !== 'rejected') return { data: { message: `${name}'s run is ${run.status.replace('_', ' ')}; finish it on Payroll Runs.` }, links: [{ label: 'Open payroll runs', view: 'payruns' }] };
      const structures = await salaryStructures().find({ org: ctx.org }).toArray();
      const active = structures.filter((s) => s.status === 'active' && s.salaryTemplateCode);
      const roster = await users().find({ org: ctx.org, lifecycleStatus: { $nin: ['offboarded', 'terminated'] } } as never, { projection: { _id: 0, userId: 1, name: 1, joiningDate: 1 } }).toArray();
      const nameOf = new Map(roster.map((p) => [p.userId, p.name]));
      const covered = new Set(active.map((s) => s.userId));
      const monthEnd = `${period}-31`;
      const noStructure = roster.filter((p) => !covered.has(p.userId) && (!p.joiningDate || p.joiningDate.toISOString().slice(0, 10) <= monthEnd));
      const details = await employeePaymentDetails().find({ org: ctx.org, userId: { $in: [...covered] } } as never).toArray();
      const byUser = new Map(details.map((d) => [d.userId, d]));
      const noBank = [...covered].filter((u) => !byUser.get(u)?.accountNumber).map((u) => nameOf.get(u) ?? u);
      const noPan = [...covered].filter((u) => !byUser.get(u)?.pan).map((u) => nameOf.get(u) ?? u);
      // Attendance: days of the month still to come, and leave not yet decided.
      const daysLeft = period === ctx.today.slice(0, 7) ? Number(new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).getUTCDate()) - Number(ctx.today.slice(8, 10)) : period > ctx.today.slice(0, 7) ? 31 : 0;
      const y = Number(period.slice(0, 4)), m = Number(period.slice(5, 7));
      const pendingLeave = await leaves().countDocuments({ org: ctx.org, status: 'pending', startDate: { $lte: new Date(Date.UTC(y, m, 0, 23, 59, 59)) }, endDate: { $gte: new Date(Date.UTC(y, m - 1, 1)) } } as never).catch(() => 0);
      // Big jumps: this month's draft (if calculated) or the structure's full-month net, against last month's payslip.
      const lastRun = await payrollRuns().findOne({ org: ctx.org, period: { $lt: period }, status: { $ne: 'rejected' } } as never, { sort: { period: -1 } });
      const lastSlips = lastRun ? await payslips().find({ org: ctx.org, runId: lastRun._id!.toHexString() }, { projection: { userId: 1, netPaise: 1, grossPaise: 1 } }).toArray() : [];
      const lastNet = new Map(lastSlips.map((s) => [s.userId, s.netPaise]));
      const draftSlips = run?.status === 'draft' ? await payslips().find({ org: ctx.org, runId: run._id!.toHexString() }, { projection: { userId: 1, netPaise: 1 } }).toArray() : [];
      const thisNet = new Map<string, number>(draftSlips.map((s) => [s.userId, s.netPaise]));
      if (!draftSlips.length) {
        for (const s of active) {
          try { thisNet.set(s.userId, (await previewSalaryStructure(ctx.userId, s.userId, {})).computed.netMonthlyPaise); } catch { /* a structure that no longer computes is caught by the run itself */ }
        }
      }
      const jumps: { name: string; last: string; now: string; change: string }[] = [];
      for (const [u, now] of thisNet) {
        const last = lastNet.get(u);
        if (last === undefined || last === 0) continue;
        const pct = ((now - last) / last) * 100;
        if (Math.abs(pct) >= JUMP_PCT) jumps.push({ name: nameOf.get(u) ?? u, last: rupees(last), now: rupees(now), change: `${pct > 0 ? '+' : ''}${pct.toFixed(0)}%` });
      }
      const newPeople = [...covered].filter((u) => lastRun && !lastNet.has(u)).map((u) => nameOf.get(u) ?? u);
      const blocked = active.length === 0;
      const list = (xs: string[]) => `${xs.slice(0, 6).join(', ')}${xs.length > 6 ? ` and ${xs.length - 6} more` : ''}`;
      const lines: { text: string; why?: string; tone?: 'info' | 'warn' }[] = [
        { text: `${active.length} ${active.length === 1 ? 'person' : 'people'} with an active salary structure ${run?.status === 'draft' ? 'are recalculated on the draft, then it is submitted' : 'get a payslip; the run is calculated, then submitted'}.`, why: 'A run pays only people whose salary structure is active and has a template; everyone else is skipped, not paid late.' },
        ...(noStructure.length ? [{ text: `${noStructure.length} on the roll have no salary structure and will not be paid: ${list(noStructure.map((p) => p.name))}.`, tone: 'warn' as const, why: 'Set a template and CTC on their Salary details before the run, or they get no payslip this month.' }] : []),
        ...(noBank.length ? [{ text: `${noBank.length} without a bank account: ${list(noBank)}.`, tone: 'warn' as const, why: 'The run still calculates their pay, but the bank payment file will have no account for them.' }] : []),
        ...(noPan.length ? [{ text: `${noPan.length} without a PAN: ${list(noPan)}.`, tone: 'warn' as const, why: 'TDS is still deducted; without a PAN the quarterly return cannot credit it to them, and the law asks for 20% TDS.' }] : []),
        ...(daysLeft > 0 ? [{ text: `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} of ${name} ${daysLeft === 31 ? 'have not started' : 'are still to come'}: loss of pay is counted from attendance as it stands now.`, tone: 'warn' as const, why: 'Payroll reads the month\'s graded days when it is calculated. Days after today count as paid; an absence later in the month would need a correction next month.' }] : []),
        ...(pendingLeave ? [{ text: `${pendingLeave} leave ${pendingLeave === 1 ? 'request' : 'requests'} for ${name} still pending.`, tone: 'warn' as const, why: 'A leave approved after the run does not change the paid days already locked.' }] : []),
        ...(jumps.length ? [{ text: `Pay jumps against ${lastRun ? monthName(lastRun.period) : 'last month'}: ${jumps.slice(0, 5).map((j) => `${j.name} ${j.last} → ${j.now} (${j.change})`).join('; ')}.`, tone: 'warn' as const, why: `A move of ${JUMP_PCT}% or more usually means a CTC change, a template change, loss of pay or a one-time amount. Check them on the run before submitting.` }] : []),
        ...(newPeople.length ? [{ text: `New since last run: ${list(newPeople)}.`, tone: 'info' as const }] : []),
        { text: 'Submit is final: payslips reach employees in the app, the month\'s attendance days are locked, and reimbursement claims on the run are marked paid.', why: 'Sowaka has no second approval step. If something is wrong afterwards, Payroll Runs › Reopen puts the month back to draft, but only while no later month has been submitted; this card has no Undo.' },
      ];
      if (blocked) lines.unshift({ text: 'Nothing to run: no one has an active salary structure.', tone: 'warn' });
      const proposalId = blocked ? undefined : await propose(ctx, {
        kind: 'run_payroll', area: 'payroll', title: `Run and submit payroll for ${name}`,
        summary: `Calculate ${name}'s payroll for ${active.length} ${active.length === 1 ? 'person' : 'people'} and submit it. Submit is final; type ${name.split(' ')[0].toUpperCase()} to confirm.`,
        lines, effectiveFrom: `${period}-01`, undoable: false, typeToConfirm: name.split(' ')[0].toUpperCase(),
        payload: { period, byUserId: ctx.userId, existingRunId: run?._id?.toHexString() ?? null },
      });
      return {
        data: {
          period, prepared: Boolean(proposalId), people: active.length, draftExists: run?.status === 'draft',
          preflight: { noSalaryStructure: { count: noStructure.length, names: noStructure.slice(0, 12).map((p) => p.name) }, noBankAccount: noBank, noPan, daysOfMonthLeft: daysLeft, pendingLeaveRequests: pendingLeave, bigJumps: { threshold: `net pay up or down ${JUMP_PCT}% or more against last month`, people: jumps }, newSinceLastRun: newPeople },
          lastRun: lastRun ? { period: lastRun.period, status: lastRun.status, people: lastRun.employeeCount, net: rupees(lastRun.totals.netPaise) } : null,
          note: blocked ? 'No card: nothing to run.' : `Nothing happens until HR types ${name.split(' ')[0].toUpperCase()} and confirms on the card. Submit is final.`,
        },
        proposalId,
        links: [{ label: 'Open payroll runs', view: 'payruns' }],
      };
    },
  },
);

defineExecutor('assign_salary_template', {
  async run(p) {
    const { userId, name, byUserId, templateCode, templateName, annualCtcPaise, effectiveFrom } = p.payload as { userId: string; name: string; byUserId: string; templateCode: string; templateName: string; annualCtcPaise: number; effectiveFrom: string };
    // The same call as the Salary details page's Save; a submitted month is checked again at confirm time.
    const run = await payrollRuns().findOne({ org: p.org, period: effectiveFrom.slice(0, 7) }, { projection: { status: 1 } });
    if (run?.status === 'paid') throw new Error(`${monthName(effectiveFrom.slice(0, 7))}'s payroll was submitted since this was prepared; ask Suwi again with a later month.`);
    const r = await upsertSalaryStructure(byUserId, userId, { salaryTemplateCode: templateCode, annualCtcPaise, effectiveFrom, status: 'active' });
    return { message: `${name} is on ${templateName} at ${rupees(annualCtcPaise)} a year from ${effectiveFrom}; net before tax ${rupees(r.computed!.netMonthlyPaise)} a month.` }; // saved with a template and a CTC: always computed
  },
  async undo(p) {
    const { userId, name, byUserId, previous } = p.payload as { userId: string; name: string; byUserId: string; previous: (SalaryStructure & { _id?: unknown }) | null };
    if (!previous?.salaryTemplateCode) throw new Error(`${name} had no salary structure before; remove the new one on their Salary details if it should not exist.`);
    await restoreStructure(p.org, byUserId, userId, previous);
    return `${name} is back on ${previous.salaryTemplateCode} at ${rupees(previous.annualCtcPaise)} a year, with the earlier salary history.`;
  },
});

/** Puts a salary structure back exactly as it was: the same save as Salary details, then the history and empty fields as they were. */
async function restoreStructure(org: string, byUserId: string, userId: string, previous: SalaryStructure & { _id?: unknown }) {
  await upsertSalaryStructure(byUserId, userId, {
    salaryTemplateCode: previous.salaryTemplateCode, annualCtcPaise: previous.annualCtcPaise, componentValues: previous.componentValues ?? {},
    overrides: previous.overrides ?? {}, ...(typeof previous.bonusCategory === 'string' ? { bonusCategory: previous.bonusCategory } : {}), status: previous.status ?? 'active',
  });
  // The service records every CTC change as a revision and fills empty fields; put them back exactly as they were.
  await salaryStructures().updateOne({ org, userId }, { $set: {
    revisions: previous.revisions ?? [], effectiveFrom: previous.effectiveFrom ?? null, componentValues: previous.componentValues ?? null, bonusCategory: previous.bonusCategory ?? null,
  } as never });
}

/**
 * Many people to one salary template in one card (15 Dec 2026, Maxima HR: "move the 4 people from 2nd template
 * to 1st" got "I can't"). Picked by the template they are on now and/or names; each keeps their CTC and their own
 * amounts (a per-person Basic, allowance values), and the card shows each one's net before and after, worked out
 * by the same calculation as Salary details. Exactly one person found: `single`, for the detailed one-person card.
 */
async function prepareManySalaryTemplate(ctx: SuwiContext, i: Record<string, unknown>): Promise<ToolOutput | { single: string }> {
  if (i.annualCtcRupees !== undefined && i.annualCtcRupees !== null && i.annualCtcRupees !== '') throw new Error('A new CTC is for one person at a time; move the group first, or ask for each person\'s CTC separately.');
  const all = await salaryTemplates().find({ org: ctx.org }).toArray();
  // How many active people each template has: "the 2nd template" is the second by people, and "the 4 people" the one with 4.
  const onEach = await salaryStructures().find({ org: ctx.org, salaryTemplateCode: { $in: all.map((t) => t.code) } }, { projection: { _id: 0, userId: 1, salaryTemplateCode: 1 } }).toArray();
  const activeIds = new Set((await users().find({ org: ctx.org, ...ACTIVE, userId: { $in: onEach.map((s) => s.userId) } } as never, { projection: { _id: 0, userId: 1 } }).toArray()).map((u) => u.userId));
  const headcount = new Map<string, number>();
  for (const s of onEach) if (activeIds.has(s.userId)) headcount.set(s.salaryTemplateCode!, (headcount.get(s.salaryTemplateCode!) ?? 0) + 1);
  const n = (t: { code: string }) => headcount.get(t.code) ?? 0;
  const ranked = all.filter((t) => n(t) > 0).sort((x, y) => n(y) - n(x) || x.name.localeCompare(y.name));
  const options = all.map((t) => `${t.name}: ${n(t)} ${n(t) === 1 ? 'person' : 'people'}`);
  const WORDS: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5 };
  const refOf = async (ref: string) => {
    const k = ref.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const exact = all.find((t) => t.code.toLowerCase() === ref.toLowerCase().trim() || t.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() === k);
    if (exact) return exact;
    const m = /^(?:the )?(?:(\d+)(?:st|nd|rd|th)?|(first|second|third|fourth|fifth))(?: (?:salary|payroll))?(?: template| one)?$/.exec(k);
    if (m) return ranked[(m[1] ? Number(m[1]) : WORDS[m[2]]) - 1];
    return templateByCodeOrName(ctx.org, ref);
  };
  const ask = (needs: string, message: string) => ({ data: { needs: [needs], options, message: `${message} Ask which template, giving these with their people counts.` } });
  const tpl = await refOf(str(i.templateCode));
  if (!tpl) return ask('templateCode', `No salary template "${str(i.templateCode)}".`);
  if (!tpl.active) throw new Error(`${tpl.name} is inactive; make it active on Salary Templates first`);
  const fromRef = str(i.fromTemplate);
  const want = Math.round(num(i.count, 0, 0));
  const listed = ['names', 'employeeIds', 'userIds'].some((k) => Array.isArray(i[k]) && (i[k] as unknown[]).length > 0);
  let src = fromRef ? await refOf(fromRef) : undefined;
  // "the 4 people": the count settles which template, when exactly one other template has that many.
  if (want > 0 && !listed && (!src || n(src) !== want)) {
    const withThatMany = all.filter((t) => t.code !== tpl.code && n(t) === want);
    if (withThatMany.length === 1) src = withThatMany[0];
    else return ask('fromTemplate', src ? `${src.name} has ${n(src)} ${n(src) === 1 ? 'person' : 'people'}, not ${want}.` : `${withThatMany.length ? 'More than one' : 'No'} salary template has exactly ${want} people.`);
  }
  if (fromRef && !src) return ask('fromTemplate', `No salary template "${fromRef}".`);
  if (!src && !listed) return ask('fromTemplate', 'Which template are they on now?');
  if (src && src.code === tpl.code) return { data: { nothingToDo: true, message: `Moving from ${tpl.name} to itself changes nothing; ask which template they should move to.`, options } };

  // Who: the lists (matched one by one, like Bulk assign), narrowed to those on `src` when it is given.
  const skipped: { who: string; reason: string }[] = [];
  let picked: { userId: string; name: string }[];
  if (listed) {
    const r = await resolveBulk(ctx, { names: i.names, employeeIds: i.employeeIds, userIds: i.userIds });
    picked = r.people;
    skipped.push(...r.skipped);
  } else {
    const onSrc = await salaryStructures().find({ org: ctx.org, salaryTemplateCode: src!.code }, { projection: { _id: 0, userId: 1 } }).toArray();
    picked = await users().find({ org: ctx.org, ...ACTIVE, userId: { $in: onSrc.map((s) => s.userId) } } as never, { projection: { _id: 0, userId: 1, name: 1 } }).toArray() as { userId: string; name: string }[];
  }
  const structures = new Map((await salaryStructures().find({ org: ctx.org, userId: { $in: picked.map((p) => p.userId) } }).toArray()).map((s) => [s.userId, s]));
  const nameOfTpl = new Map(all.map((t) => [t.code, t.name]));
  const moving: { userId: string; name: string; existing: SalaryStructure }[] = [];
  let already = 0;
  for (const p of picked) {
    const s = structures.get(p.userId);
    if (!s?.salaryTemplateCode || !s.annualCtcPaise) { skipped.push({ who: p.name, reason: 'No salary assigned yet: give a CTC on their Salary details, or ask for this one person with a CTC' }); continue; }
    if (src && s.salaryTemplateCode !== src.code) { skipped.push({ who: p.name, reason: `On ${nameOfTpl.get(s.salaryTemplateCode) ?? s.salaryTemplateCode}, not ${src.name}` }); continue; }
    if (s.salaryTemplateCode === tpl.code) { already++; continue; }
    moving.push({ ...p, existing: s });
  }
  if (moving.length === 1 && !src && !skipped.length && !already) return { single: moving[0].userId };
  if (!moving.length) {
    return { data: { nothingToDo: true, already, skipped, message: already ? `${already === 1 ? 'They are' : `All ${already} are`} already on ${tpl.name}.` : src ? `Nobody active is on ${src.name}.` : 'Nobody could be matched; see skipped.' } };
  }
  if (moving.length > 200) throw new Error(`That is ${moving.length} people; Suwi moves up to 200 salaries in one card. Narrow it by template or names.`);

  const from = typeof i.effectiveFrom === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(i.effectiveFrom) ? i.effectiveFrom : `${nextPeriod(ctx.today.slice(0, 7))}-01`;
  const period = from.slice(0, 7);
  const run = await payrollRuns().findOne({ org: ctx.org, period }, { projection: { status: 1 } });
  if (run?.status === 'paid') throw new Error(`${monthName(period)}'s payroll is already submitted. Choose ${monthName(nextPeriod(period))} or later; a submitted month is never worked out again.`);

  // Each person's pay before and after, ten at a time (the same calculation the Salary details page shows).
  const rows: { name: string; current: string; next: string }[] = [];
  const stops = new Map<string, number>();
  let up = 0, down = 0, netDiff = 0;
  for (let k = 0; k < moving.length; k += 10) {
    await Promise.all(moving.slice(k, k + 10).map(async (m) => {
      const [before, after] = await Promise.all([
        previewSalaryStructure(ctx.userId, m.userId, {}).then((r) => r.computed),
        previewSalaryStructure(ctx.userId, m.userId, { salaryTemplateCode: tpl.code }).then((r) => r.computed),
      ]);
      const d = after.netMonthlyPaise - before.netMonthlyPaise;
      netDiff += d;
      if (d > 0) up++; else if (d < 0) down++;
      const kept = new Set(after.earnings.filter((l) => l.monthlyPaise > 0).map((l) => l.code));
      for (const l of before.earnings) if (l.monthlyPaise > 0 && !kept.has(l.code)) stops.set(l.payslipName, (stops.get(l.payslipName) ?? 0) + 1);
      rows.push({
        name: m.name,
        current: `${nameOfTpl.get(m.existing.salaryTemplateCode ?? "") ?? m.existing.salaryTemplateCode} · net ${rupees(before.netMonthlyPaise)}`,
        next: `${tpl.name} · net ${rupees(after.netMonthlyPaise)}${d ? ` (${signed(d)})` : ''}`,
      });
    }));
  }
  rows.sort((a, b) => a.name.localeCompare(b.name));
  const fromNice = niceDate(from);
  const who = src ? `Everyone on ${src.name}` : `${moving.length} named`;
  const title = `Move ${moving.length === 1 ? moving[0].name : `${moving.length} people`} to ${tpl.name} from ${fromNice}`;
  const lines: { text: string; why?: string; tone?: 'info' | 'warn' }[] = [
    { text: 'Each person keeps their annual CTC and their own amounts (a set Basic, allowance values); the components follow ' + tpl.name + '\'s rules.', why: 'The same save as Salary details with only the template changed, recorded in each person\'s salary history.' },
    up || down
      ? { text: `Net before tax changes for ${up + down} of ${moving.length}: ${up ? `${up} up` : ''}${up && down ? ', ' : ''}${down ? `${down} down` : ''}; ${signed(netDiff)} a month in all.`, tone: 'warn', why: 'A different template splits the same CTC into different components, which moves PF, ESI and PT.' }
      : { text: 'Net before tax stays the same for everyone.', tone: 'info' },
    ...(stops.size ? [{ text: `Stops: ${[...stops.entries()].map(([n, c]) => `${n} (${c})`).join(', ')}, as ${tpl.name} does not have ${stops.size === 1 ? 'it' : 'them'}; the balancing component takes up the amount.`, tone: 'warn' as const }] : []),
    ...(already ? [{ text: `${already} already on ${tpl.name}; left as they are.`, tone: 'info' as const }] : []),
    { text: `${monthName(period)} onward follows ${tpl.name}${run?.status === 'draft' ? '; its draft run picks this up when HR next calculates it' : ''}.`, tone: 'info' },
  ];
  const proposalId = await propose(ctx, {
    kind: 'bulk_assign_salary_template', area: 'payroll', title,
    summary: `${who}: ${moving.length} ${moving.length === 1 ? 'person moves' : 'people move'} to ${tpl.name} from ${fromNice}, each on their current CTC.`,
    lines, effectiveFrom: from, undoable: true, typeToConfirm: moving.length >= 10 ? String(moving.length) : undefined,
    preview: { field: 'Salary template', rows, skipped: skipped.slice(0, 100) },
    payload: {
      byUserId: ctx.userId, templateCode: tpl.code, templateName: tpl.name, effectiveFrom: from,
      people: moving.map((m) => ({ userId: m.userId, name: m.name, annualCtcPaise: m.existing.annualCtcPaise, previous: { ...m.existing, _id: undefined } })),
    },
  });
  return {
    data: { prepared: true, title, moving: moving.length, already, netChangesFor: up + down, skipped, note: 'Nothing is saved until HR presses Confirm on the card.' },
    proposalId,
    links: [{ label: 'Open salary templates', view: 'templates' }],
  };
}

type BulkSalaryPayload = { byUserId: string; templateCode: string; templateName: string; effectiveFrom: string; people: { userId: string; name: string; annualCtcPaise: number; previous: SalaryStructure & { _id?: unknown } }[] };
defineExecutor('bulk_assign_salary_template', {
  async run(p) {
    const { byUserId, templateCode, templateName, effectiveFrom, people } = p.payload as BulkSalaryPayload;
    const run = await payrollRuns().findOne({ org: p.org, period: effectiveFrom.slice(0, 7) }, { projection: { status: 1 } });
    if (run?.status === 'paid') throw new Error(`${monthName(effectiveFrom.slice(0, 7))}'s payroll was submitted since this was prepared; ask Suwi again with a later month.`);
    const failed: { name: string; reason: string }[] = [];
    let done = 0;
    for (const x of people) {
      try {
        // Someone whose salary changed since the card was made is left alone: the card no longer shows their pay.
        const now = await salaryStructures().findOne({ org: p.org, userId: x.userId }, { projection: { salaryTemplateCode: 1, annualCtcPaise: 1 } });
        if (now?.salaryTemplateCode !== x.previous.salaryTemplateCode || now?.annualCtcPaise !== x.annualCtcPaise) { failed.push({ name: x.name, reason: 'their salary changed since this card was made' }); continue; }
        await upsertSalaryStructure(byUserId, x.userId, { salaryTemplateCode: templateCode, annualCtcPaise: x.annualCtcPaise, effectiveFrom, status: 'active' });
        done++;
      } catch (e) { failed.push({ name: x.name, reason: (e as Error).message }); }
    }
    if (!done && failed.length) throw new Error(`${failed[0].name}: ${failed[0].reason}`);
    return { message: `On ${templateName} from ${niceDate(effectiveFrom)}: ${done}.${failed.length ? ` Skipped ${failed.length}: ${failed.slice(0, 5).map((f) => `${f.name} (${f.reason})`).join(', ')}.` : ''}` };
  },
  async undo(p) {
    const { byUserId, templateCode, people } = p.payload as BulkSalaryPayload;
    let done = 0;
    for (const x of people) {
      const now = await salaryStructures().findOne({ org: p.org, userId: x.userId }, { projection: { salaryTemplateCode: 1 } });
      if (now?.salaryTemplateCode !== templateCode) continue; // changed again since; left as it is
      try { await restoreStructure(p.org, byUserId, x.userId, x.previous); done++; } catch { /* left as it is */ }
    }
    return `Put back the earlier salary template for ${done} of ${people.length}, with their salary history.`;
  },
});

defineExecutor('run_payroll', {
  async run(p) {
    const { period, byUserId, existingRunId } = p.payload as { period: string; byUserId: string; existingRunId: string | null };
    // The Payroll Runs page's buttons, in order: calculate (or recalculate the draft), then Submit.
    const current = await payrollRuns().findOne({ org: p.org, period });
    if (current?.status === 'paid') throw new Error(`${monthName(period)} was already submitted.`);
    let runId: string;
    if (current && current.status === 'draft') {
      runId = current._id!.toHexString();
      await recomputeRun(byUserId, runId, {});
    } else if (current && current.status !== 'rejected') {
      throw new Error(`${monthName(period)}'s run is ${current.status.replace('_', ' ')}; finish it on Payroll Runs.`);
    } else {
      void existingRunId;
      runId = (await createRun(byUserId, { period })).run.id;
    }
    const run = await submitRun(byUserId, runId);
    return { message: `${monthName(period)} submitted for ${run.employeeCount} people: net pay ${rupees(run.totals.netPaise)}, employer cost ${rupees(run.totals.employerCostPaise)}. Payslips are now in the app.` };
  },
});
