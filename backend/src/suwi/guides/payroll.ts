import type { FeatureGuide } from './index';

export const payroll: FeatureGuide = {
  key: 'payroll',
  title: 'Payroll',
  area: 'payroll',
  covers: 'payroll runs and their steps, payslips and why someone\'s pay changed, salary templates and components, a person\'s salary or CTC, paid days templates and loss of pay, the pay schedule, PF, ESI, PT, LWF, TDS and tax declarations, FBP, investment proofs, Form 16, payroll reports and the salary register, manpower costing (monthly cost by location: salary plus stay, travel and food expenses), bank and payment details',
  views: ['payschedule', 'payheads', 'templates', 'paiddays', 'taxdetails', 'statutorycomponents', 'payrollconfig', 'payroll', 'payrolldash', 'payruns', 'payrollreports', 'manpowercost', 'manpowerexpenses', 'fbprequests', 'fbpsplits', 'investmentproofs', 'payrollbulk', 'app:payroll', 'app:payslips', 'app:tax', 'app:fbp'],
  apis: [/^\/admin\/payroll(\/|$)/, /^\/admin\/pay-cycle(\/|$)/, /^\/admin\/employees\/[^/]+\/payslips(\/|$)/],
  tools: ['final_settlement', 'prepare_hold_salary', 'prepare_settlement_step'],
  how: [
    'Every payroll rule, rate, date and statutory limit is what this company has set up; the tools read it. When something is not set up, say it is not set up and where to set it. Never assume a usual rate, limit or due date.',
    'Numbers come from the tools. Never do your own arithmetic on pay or tax beyond simple counts.',
    'How attendance becomes paid days and loss of pay is on paid days templates (one Default per company), not on salary templates. Loss of pay is absent days plus half a day for each half day; a paid days template can add late and early rules on top, and can pay on working days (the month is each person\'s working days, week offs and holidays left out), or on fixed days a month (a day is the salary ÷ that number, paid for each working day).',
    'A salary template holds the components and their rules; a person\'s pay comes from the template they are on and their CTC. Changing a template changes the pay of everyone on it: preview first (preview_salary_template).',
    'Changes that move one person\'s pay can be switched off for Suwi at a company. Then say so in one line and give the page to do it on; do not look for another way.',
    'Payroll data is only for people with payroll access. Without it, say "you don\'t have access to that".',
  ],
  recipes: [
    { ask: 'set up payroll from a sheet of people with their salary and paid days (a company\'s first payroll, or a month\'s paid days)', do: 'prepare_payroll_from_sheet: one card for the people, their salaries, the month\'s draft and sign-in emails (where the company has payroll from a sheet).' },
    { ask: 'duplicate / copy a salary template', do: 'prepare_salary_template with duplicateOf = the existing template and the new name, plus any edits asked for.' },
    { ask: 'move people from one salary template to another', do: 'one prepare_bulk_assign call for the salary template, with fromTemplate = the one they are on now.' },
    { ask: 'copy a paid days template', do: 'paid_days_templates to read its rules, then prepare_create_paid_days_template with the new name and the same rules.' },
    { ask: 'why did a person\'s net pay go down or up', do: 'payslip_explain with their name (and the month if given).' },
    { ask: 'payroll cost by department, location or salary template', do: 'payroll_report, report register, with groupBy.' },
    { ask: 'when is PF, ESI, TDS, PT or LWF due', do: 'payroll_term with the term "<that thing> due date".' },
    { ask: 'a payroll setting no tool shows', do: 'dashboard_api on the matching path below (for example /admin/payroll/org-setup or /admin/payroll/statutory-settings).' },
  ],
  apiNotes: {
    'GET /admin/payroll/runs': 'the payroll runs with their status',
    'GET /admin/payroll/runs/:runId/checks': 'where payroll run checks are on: the 21 checks of a run (passed, to review, to fix, not set up), its manual changes, and this month against the last',
    'GET /admin/payroll/runs/:runId/changes': 'where payroll run checks are on: every figure changed by hand on the run, before and after, who and why',
    'GET /admin/payroll/manpower-cost/report': 'where manpower costing is on (?period=2026-11): the month\'s cost by location and in total, split into salary, employer contributions and each expense head, down to the person',
    'GET /admin/payroll/salary-templates': 'every salary template with its components',
    'GET /admin/payroll/paid-days-templates': 'the paid days templates and their rules',
    'GET /admin/payroll/people-without-salary': 'people who have no salary set up yet',
    'GET /admin/pay-cycle': 'the pay period this company runs payroll on',
  },
};
