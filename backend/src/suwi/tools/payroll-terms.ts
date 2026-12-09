// Payroll terms: a plain explanation and a worked example (content/
// payrollTerms.ts), plus this company's actual setting for the term, read
// from its statutory settings, salary components and templates, paid-days
// templates and claim types. Every rate Suwi quotes comes from here.
import { payHeads } from '../../config/db';
import { epfCeilingForPeriod } from '../../shared/payroll/statutory-config';
import { statutoryConfigForPeriod } from '../../services/payrollConfig.service';
import { CalculationBasis } from '../../models/payHead.model';
import { DEDUCTION_TRIGGER_LABELS, timeRuleLabel } from '../../models/deduction.model';
import { getStatutoryOverview, statutorySettingsFor } from '../../services/statutorySettings.service';
import { listSalaryTemplates } from '../../services/salaryTemplate.service';
import { listPaidDaysTemplates } from '../../services/paidDaysTemplate.service';
import { listReimbursementTypes } from '../../services/reimbursement-type.service';
import { tdsConfigsFor } from '../../services/tds.service';
import { form16ForHr } from '../../services/form16.service';
import { payrollPeriodRange } from '../../services/payroll-inputs.service';
import { payrollRuns } from '../../config/db';
import { findPayrollTerm, PAYROLL_TERMS } from '../content/payrollTerms';
import { defineTools, rupees, str, SuwiContext, SuwiLink } from '../tools';
import { FORM16_UPLOAD_NOTE, form16HiddenText, form16InAppLine, fyOfPeriod, monthLabel } from './payroll-common';

const pctOf = (r: number) => `${Math.round(r * 10000) / 100}%`;
const calcText = (c: CalculationBasis | undefined, names: Map<string, string>) => {
  if (!c) return 'not set';
  if (c.mode === 'percentage') return `${c.percent}% of ${c.base === 'ctc' ? 'CTC' : c.base === 'basic' ? 'Basic' : names.get(c.baseComponentCode ?? '') ?? c.baseComponentCode}`;
  if (c.mode === 'flat_per_month') return `${rupees(c.amountPaise ?? 0)} a month`;
  return c.amountPaise ? rupees(c.amountPaise) : 'an amount set per employee';
};

type Setting = { setting: Record<string, unknown>; links: SuwiLink[] };

/** Each component of a given type: its default calculation and how each template works it out. */
async function componentSetting(ctx: SuwiContext, match: (h: { componentType: string; code: string; fbp?: boolean }) => boolean) {
  const heads = await payHeads().find({ org: ctx.org }).toArray();
  const names = new Map(heads.map((h) => [h.code, h.name]));
  const mine = heads.filter((h) => match(h as never));
  const templates = await listSalaryTemplates(ctx.userId);
  return mine.map((h) => ({
    component: h.name, code: h.code, kind: h.category, default: calcText(h.calculation, names), ...(h.category === 'earning' ? { taxable: h.taxable !== false } : {}), active: h.active !== false,
    inTemplates: templates.filter((t) => t.components.some((c) => c.payHeadCode === h.code)).map((t) => ({ template: t.name, calculation: calcText(t.components.find((c) => c.payHeadCode === h.code)!.calculation, names) })),
  }));
}

/** This company's own setting behind a payroll card (the explain tool reads it too, for people with payroll access). */
export async function companySetting(ctx: SuwiContext, key: string): Promise<Setting> {
  const period = ctx.today.slice(0, 7);
  const statLink = (label = 'Open Statutory Components'): SuwiLink => ({ label, view: 'statutorycomponents' });
  const s = await statutorySettingsFor(ctx.org);
  switch (key) {
    case 'lop': {
      const t = await listPaidDaysTemplates(ctx.userId);
      return {
        setting: {
          baseDays: 'Days in the month (28 to 31); weekly offs, holidays and approved leave are paid',
          halfDay: 'Half a day of loss of pay',
          paidDaysTemplates: t.map((x) => ({
            name: x.name, isDefault: x.isDefault, people: x.people,
            allDaysPaid: x.allDaysPaid,
            extraRules: [
              ...x.deductionRules.filter((r) => r.active).map((r) => `Every ${r.every} ${DEDUCTION_TRIGGER_LABELS[r.trigger].toLowerCase()} → ${r.deductDays} day${r.deductDays === 1 ? '' : 's'}`),
              ...(['late', 'early'] as const).flatMap((kind) => {
                const list = kind === 'late' ? x.lateByRules : x.earlyByRules;
                return list.map((r, i) => `${timeRuleLabel(kind, r.minutes, list[i + 1]?.minutes)} → ${r.days} day${r.days === 1 ? '' : 's'} each time`);
              }),
            ],
            paidLeaveAllowancePerMonth: x.monthlyPaidLeaveDays,
          })),
        },
        links: [{ label: 'Open Paid Days Templates', view: 'paiddays' }],
      };
    }
    case 'ctc':
      return {
        setting: {
          employerPfInsideCtc: s.epf.enabled ? s.epf.includeEmployer : 'PF is off',
          edliInsideCtc: s.epf.includeEmployer && s.epf.includeEDLI, pfAdminInsideCtc: s.epf.includeEmployer && s.epf.includeAdmin,
          employerEsiInsideCtc: s.esi.enabled ? s.esi.includeEmployer : 'ESI is off',
          balancingComponent: (await listSalaryTemplates(ctx.userId)).map((t) => ({ template: t.name, balancing: t.balancingComponentCode ?? 'none' })),
        },
        links: [statLink(), { label: 'Open Salary Templates', view: 'templates' }],
      };
    case 'basic': case 'hra': case 'gratuity': case 'meal_card': {
      const type = key === 'meal_card' ? 'meal_card' : key;
      const extra = key === 'hra' ? { defaultTaxRegime: s.tds?.defaultRegime ?? 'new', note: 'The HRA exemption applies only under the old regime, from the rent on the person\'s tax declaration.' }
        : key === 'meal_card' ? { taxFreeUpToPerMonth: rupees((await statutoryConfigForPeriod(period)).mealCard.exemptMonthlyPaise) } : {};
      return { setting: { components: await componentSetting(ctx, (h) => h.componentType === type), ...extra }, links: [{ label: 'Open Salary Components', view: 'payheads' }, { label: 'Open Salary Templates', view: 'templates' }] };
    }
    case 'fbp':
      return { setting: { fbpComponents: await componentSetting(ctx, (h) => h.fbp === true), note: 'Components count in the flexible benefit pool when marked FBP on the salary component.' }, links: [{ label: 'Open Salary Components', view: 'payheads' }] };
    // Which taxes and statutory deductions this company has switched on, in one place.
    case 'taxes_overview': {
      const o = await getStatutoryOverview(ctx.userId);
      const ptStates = [...new Set(o.pt.filter((r) => r.pt?.slabs.length).map((r) => r.state).filter(Boolean))];
      const lwfStates = [...new Set(o.lwf.filter((r) => r.enabled && r.rule?.cycle).map((r) => r.state).filter(Boolean))];
      return {
        setting: {
          incomeTaxTds: s.tds?.enabled === true ? 'worked out by Sowaka each month' : 'on, typed by HR on each run (the TDS engine is off)',
          professionalTax: ptStates.length ? `deducted in ${ptStates.join(', ')}` : 'no state with PT set up',
          providentFund: s.epf.enabled ? 'on' : 'off',
          esi: s.esi.enabled ? 'on (for wages up to the ESI ceiling)' : 'off',
          labourWelfareFund: lwfStates.length ? `deducted in ${lwfStates.join(', ')}` : 'not deducted in any state',
          statutoryBonus: (s as { bonus?: { enabled?: boolean } }).bonus?.enabled ? 'on (paid, not deducted)' : 'off',
          answerScope: 'List them briefly: the two taxes, then the statutory contributions, with what this company has on. One line each.',
        },
        links: [statLink()],
      };
    }
    case 'pf': {
      const cfg = await statutoryConfigForPeriod(period);
      return {
        setting: {
          enabled: s.epf.enabled,
          employeeContribution: `${pctOf(cfg.epf.employeeRate)} of ${s.epf.employeeRate === 'restricted' ? 'the PF wage up to the ceiling' : 'the actual PF wage'}`,
          employerContribution: `${pctOf(cfg.epf.employerRate)} of ${s.epf.employerRate === 'restricted' ? 'the PF wage up to the ceiling' : 'the actual PF wage'}, of which ${pctOf(cfg.epf.epsRate)} to pension (EPS, always capped at the ceiling)`,
          ceilingNow: `${rupees(epfCeilingForPeriod(cfg, period))} for ${monthLabel(period)}`,
          employerShareInsideCtc: s.epf.includeEmployer, edliInsideCtc: s.epf.includeEDLI, adminChargesInsideCtc: s.epf.includeAdmin,
          personMayChooseActualWage: s.epf.overrideAtEmployee, ceilingProRatedForLop: s.epf.proRateRestricted,
          epfNumberRecorded: Boolean(s.epf.epfNumber),
        },
        links: [statLink()],
      };
    }
    case 'esi': {
      const cfg = await statutoryConfigForPeriod(period);
      return {
        setting: {
          enabled: s.esi.enabled, employee: pctOf(cfg.esi.employeeRate), employer: pctOf(cfg.esi.employerRate),
          wageCeiling: `${rupees(cfg.esi.grossCeilingPaise)} a month`, employerShareInsideCtc: s.esi.includeEmployer, esiNumberRecorded: Boolean(s.esi.esiNumber),
          contributionPeriods: 'April–September and October–March',
        },
        links: [statLink()],
      };
    }
    case 'pt': case 'lwf': {
      const o = await getStatutoryOverview(ctx.userId);
      if (key === 'pt') {
        return {
          setting: {
            byWorkLocation: o.pt.map((r) => ({
              location: r.location, state: r.state,
              slabs: r.pt?.slabs.length ? r.pt.slabs.map((sl) => `${sl.upToPaise === null ? 'above that' : `gross up to ${rupees(sl.upToPaise)}`}: ${rupees(sl.amountPaise)}${sl.monthOverride ? ` (${rupees(sl.monthOverride.amountPaise)} in month ${sl.monthOverride.month})` : ''}`) : 'no professional tax in this state',
            })),
          },
          links: [statLink()],
        };
      }
      // Plain words for each state (1 Dec 2026: "set to no cycle in Uttar Pradesh" read as jargon).
      return { setting: { byState: o.lwf.map((r) => (r.enabled && r.rule?.cycle ? { state: r.state, deducted: r.rule.cycle, months: r.rule.deductionMonths, employee: r.rule.employee, employer: r.rule.employer } : { state: r.state, deducted: 'not deducted here (not set up for this state)' })) }, links: [statLink()] };
    }
    case 'tds': {
      const fy = fyOfPeriod(period);
      const cfg = await tdsConfigsFor(fy);
      return {
        setting: {
          tdsEngineOn: s.tds?.enabled === true, defaultRegime: s.tds?.defaultRegime ?? 'new',
          whenOff: 'Income tax is only what HR types on each run',
          fy,
          regimes: [...cfg.values()].map((c) => ({
            regime: c.regime, status: c.status, standardDeduction: rupees(c.standardDeductionPaise),
            slabs: c.slabs.map((sl, i) => `${sl.upToPaise === null ? `above ${rupees(c.slabs[i - 1]?.upToPaise ?? 0)}` : `${i === 0 ? '₹0' : rupees(c.slabs[i - 1].upToPaise ?? 0)} to ${rupees(sl.upToPaise)}`}: ${sl.ratePercent}%`),
            rebate: `Income up to ${rupees(c.rebate.incomeLimitPaise)}: tax rebate up to ${rupees(c.rebate.maxRebatePaise)}${c.rebate.marginalRelief ? ', with marginal relief just above' : ''}`,
            cess: `${c.cessPercent}%`,
            ...(c.regime === 'old' ? { limits: { '80C': rupees(c.limits.sec80C), '80CCD(1B)': rupees(c.limits.sec80CCD1B), '80D self': rupees(c.limits.sec80DSelf), '80D parents': rupees(c.limits.sec80DParents), 'home loan 24(b)': rupees(c.limits.sec24bHomeLoan) } } : {}),
          })),
          ...(cfg.size ? {} : { note: `No tax rates are set up for FY ${fy}.` }),
        },
        links: [statLink('Open Income Tax settings')],
      };
    }
    case 'bonus':
      return { setting: { enabled: s.bonus.enabled, frequency: s.bonus.frequency, rate: `${s.bonus.ratePercent}%`, minimumWageStates: Object.keys(s.bonus.minWages) }, links: [statLink()] };
    case 'reimbursement': {
      const types = await listReimbursementTypes(ctx.userId) as { name: string; maxLimit: number; backdateDays: number; payHeadCode?: string; active: boolean }[];
      return {
        setting: {
          claimTypes: types.map((t) => ({ name: t.name, active: t.active, capPerClaim: t.maxLimit ? `₹${t.maxLimit.toLocaleString('en-IN')}` : 'no cap', backdateDays: t.backdateDays, billsFor: t.payHeadCode ?? null })),
          salaryReimbursements: (await payHeads().find({ org: ctx.org, category: 'reimbursement' }).toArray()).map((h) => h.name),
        },
        links: [{ label: 'Open Reimbursement Types', view: 'reimbursementtypes' }, { label: 'Open Salary Components', view: 'payheads' }],
      };
    }
    case 'arrears':
      return {
        setting: {
          oneTimeComponents: (await payHeads().find({ org: ctx.org, $or: [{ recurrence: 'one_time' }, { componentType: { $in: ['salary_advance', 'hold_amount', 'notice_pay'] } }, { arrears: true }] } as never).toArray()).map((h) => ({ name: h.name, code: h.code, category: h.category })),
          how: 'Entered per person on the draft run (one-time amounts), paid or deducted on that month\'s payslip',
        },
        links: [{ label: 'Open payroll runs', view: 'payruns' }, { label: 'Open Salary Components', view: 'payheads' }],
      };
    case 'overtime':
      return {
        setting: {
          byPaidDaysTemplate: (await listPaidDaysTemplates(ctx.userId)).map((t) => ({
            template: t.name, default: t.isDefault, people: t.people,
            rule: !t.overtimePay ? 'HR types the overtime amount on the run'
              : t.overtimePay.mode === 'flat_per_hour' ? `${rupees(t.overtimePay.flatPerHourPaise ?? 0)} an hour`
              : t.overtimePay.mode === 'per_day' ? `by the day claimed: a full day pays ${t.overtimePay.multiplier ?? 1}× one day of monthly ${t.overtimePay.base ?? 'gross'} (÷ the days in the pay period), a half day half of that`
                : `${t.overtimePay.multiplier ?? 1}× the hourly rate from monthly ${t.overtimePay.base ?? 'basic'} (${t.overtimePay.hoursPerDay ?? 8}-hour day)`,
          })),
        },
        links: [{ label: 'Open Paid Days Templates', view: 'paiddays' }],
      };
    case 'form16':
    {
      const status = await form16ForHr(ctx.userId, undefined);
      return {
        setting: {
          generated: false,
          fy: status.fy,
          readyBy: status.readyBy,
          uploaded: `${status.counts.withForm16} of ${status.counts.employees} people have a Form 16 uploaded for FY ${status.fy}`,
          shownInApp: status.shownInApp,
          note: `Sowaka does not generate Form 16 (Part A from TRACES, Part B from the payroll software or CA). ${FORM16_UPLOAD_NOTE} ${form16InAppLine(status.shownInApp)}`,
        },
        links: [{ label: 'Open payroll runs', view: 'payruns' }],
      };
    }
    case 'fnf':
      // The final settlement (People › Exits, since 16 Nov 2026): one statement per leaver, not a run type.
      return {
        setting: {
          where: 'People › Exits › the person (or Employee lifecycle › Offboarding › Exit and settlement)',
          holds: 'Months held since notice began, salary to the last working day, leave encashment by each leave type\'s rule, gratuity where due, less PF on salary and the year\'s remaining income tax',
          notice: 'Notice pay and notice recovery are switched off: nothing is added or recovered for notice',
          steps: 'HR checks it, may change a line with a reason, ticks clearance, approves (which freezes it) and marks it paid',
          forOnePerson: 'final_settlement gives a leaver\'s statement line by line',
        },
        links: [{ label: 'Open exits', view: 'exits' }, { label: 'Open exit settings', view: 'exitsettings' }],
      };
    // The pay period and the deadlines around it (1 Dec 2026: "won't that delay the deadlines?" had none to give).
    case 'pay_schedule': {
      const range = await payrollPeriodRange(ctx.org, period);
      const run = await payrollRuns().findOne({ org: ctx.org, period } as never, { projection: { _id: 0, status: 1 } });
      // The dues that come next from today: a month's wages are paid to the government in the month after.
      // Before the 7th / 15th they are last month's; after it, this month's (1 Dec 2026: "when is PF due" named December's).
      const [y, m, d] = ctx.today.split('-').map(Number);
      const label = (yy: number, mm: number) => new Date(Date.UTC(yy, mm - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
      const due = (day: number) => {
        const wages = d <= day ? new Date(Date.UTC(y, m - 2, 1)) : new Date(Date.UTC(y, m - 1, 1));
        const pay = new Date(Date.UTC(wages.getUTCFullYear(), wages.getUTCMonth() + 1, day));
        return `${label(wages.getUTCFullYear(), wages.getUTCMonth() + 1)} wages: by ${pay.getUTCDate()} ${pay.toLocaleString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })}`;
      };
      return {
        setting: {
          thisPeriod: `${monthLabel(period)}: ${range.from} to ${range.to}`,
          thisRun: run ? String((run as { status?: string }).status) : 'not started',
          nextStatutoryDues: {
            tdsDeposit: `${due(7)} (7th of the month after the wages)`,
            pfAndEsi: `${due(15)} (15th of the month after the wages)`,
            professionalTax: 'by the state\'s own date (West Bengal: by the 21st of the next month; verify for other states)',
            lwf: 'by the state\'s own date (Haryana: monthly; West Bengal: by 15 July and 15 January)',
          },
          note: 'Paying salaries late is the company\'s own policy date; the statutory dates above are fixed by law, and depositing late adds interest and damages.',
        },
        links: [{ label: 'Open Payroll runs', view: 'payruns' }],
      };
    }
    default:
      return { setting: {}, links: [] };
  }
}

defineTools({
  name: 'payroll_term',
  area: 'payroll',
  payroll: true,
  label: (i) => `What "${i.term ?? 'that'}" means here`,
  description: `Explain a payroll term in plain words with a worked example, and this company's actual setting for it (rates, ceilings, which components and templates, who it applies to) with a link to that settings page. Always use this for rates and rules: never state a rate from memory. Terms: ${PAYROLL_TERMS.map((t) => t.key).join(', ')} (and their usual names: CTC/gross/net, Basic, HRA, FBP, PF and the ceiling, ESI, PT, TDS and regimes, Form 16, gratuity, arrears, full and final, statutory bonus, LWF, reimbursements, meal card, overtime). Also "what taxes / deductions are there in our payroll" (all of them in one answer) and payroll deadlines and due dates (pay period, TDS, PF, ESI, PT, LWF).`,
  input_schema: { type: 'object', properties: { term: { type: 'string', description: 'The term or the question, e.g. "PF ceiling", "what is LOP"' } }, required: ['term'] },
  api: { method: 'GET', path: '/admin/payroll/statutory-settings' },
  async run(ctx, i) {
    // A due date, deadline or deposit is the dues answer, whichever tax it names (1 Dec 2026: "when is PF due?" matched
    // the PF card, which has no dates).
    const asked = str(i.term);
    const term = /\b(due|deadline|deadlines|deposit|deposited|last date|by when|late filing|delay)\b/i.test(`${asked} ${ctx.question ?? ''}`.replace(/\bdue to\b/gi, '')) ? findPayrollTerm('pay_schedule') : findPayrollTerm(asked);
    if (!term) return { data: { found: false, known: PAYROLL_TERMS.map((t) => t.title), note: 'Not a term I have an explanation for.' } };
    const { setting, links } = await companySetting(ctx, term.key);
    // Form 16 hidden in the app here: the explanation must not promise employees a download.
    const hidden = (setting as { shownInApp?: boolean }).shownInApp === false;
    return {
      data: {
        found: true, term: term.title, explanation: hidden ? form16HiddenText(term.explain) : term.explain, inSowaka: hidden ? form16HiddenText(term.inSowaka) : term.inSowaka,
        ...(term.example ? { example: term.example, exampleNote: 'Made-up numbers to show the arithmetic; the company\'s own figures are under thisCompany. Never quote a rate or limit that is not in thisCompany.' } : {}),
        thisCompany: setting,
        // 1 Dec 2026: "what is LWF?" also got the company's state-by-state setup. Only what was asked.
        answerScope: 'A "what is X" question gets the meaning only, in one or two lines. Add this company\'s setting only when they ask about the company, a rate or amount, a state, or who it applies to.',
      },
      links,
    };
  },
});
