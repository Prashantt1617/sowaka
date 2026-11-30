// One person's salary record (30 Nov 2026, testing on Convrse: "show Vikrant's salary" got "you don't have access" and
// "change his salary template" was told the wrong template, because Suwi had no lookup for one person's record and
// guessed from the template list). Reads the same service as Salary details (getSalaryStructure), so the same payroll
// access rules apply; bank, PAN and other IDs are never returned.
import { getSalaryStructure } from '../../services/salaryStructure.service';
import { defineTools, str } from '../tools';
import { findPerson } from './people';

const inr = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

defineTools({
  name: 'person_salary',
  area: 'payroll',
  payroll: true,
  label: (i) => `${str(i.person) || 'Their'} salary record`,
  description: "One person's salary record: their salary template, annual and monthly CTC, when it took effect, and the monthly breakdown (earnings, deductions, employer contributions) as Salary details shows it. Give a name, employee ID or userId. Use before changing someone's salary or template, and for \"show X's salary\", \"what template is X on\".",
  input_schema: { type: 'object', properties: { person: { type: 'string', description: 'Name, employee ID or userId' } }, required: ['person'] },
  api: { method: 'GET', path: '/admin/payroll/salary-structures/:userId' },
  async run(ctx, i) {
    const p = await findPerson(ctx, i.person);
    let rec: Awaited<ReturnType<typeof getSalaryStructure>>;
    try { rec = await getSalaryStructure(ctx.userId, p.userId); } catch (e) {
      if ((e as { statusCode?: number }).statusCode === 404) return { data: { person: p.name, salary: null, note: `${p.name} has no salary set up yet.` }, links: [{ label: `Open ${p.name}'s Salary details`, userId: p.userId, tab: 'salary' }] };
      throw e;
    }
    const s = rec.structure as unknown as { templateName?: string; salaryTemplateCode?: string; annualCtcPaise?: number; ctcInForcePaise?: number; upcomingRevisions?: { effectiveFrom: string; annualCtcPaise: number }[] };
    type Line = { name: string; payslipName?: string; monthlyPaise: number };
    const c = rec.computed as unknown as { earnings?: Line[]; deductions?: Line[]; statutory?: Record<string, { applicable?: boolean; employeePaise?: number; employerPaise?: number; amountPaise?: number }>; grossMonthlyPaise?: number; netMonthlyPaise?: number } | null;
    const rows: (string | number)[][] = [];
    for (const l of c?.earnings ?? []) rows.push([l.payslipName ?? l.name, 'Earning', inr(l.monthlyPaise)]);
    if (c?.grossMonthlyPaise !== undefined) rows.push(['Gross pay', '', inr(c.grossMonthlyPaise)]);
    for (const l of c?.deductions ?? []) rows.push([l.payslipName ?? l.name, 'Deduction', inr(l.monthlyPaise)]);
    const st = c?.statutory ?? {};
    for (const [k, label] of [['epf', 'Employee PF'], ['esi', 'Employee ESI'], ['pt', 'Professional tax'], ['lwf', 'Labour welfare fund']] as const) {
      const v = st[k]; const amt = v?.employeePaise ?? v?.amountPaise ?? 0;
      if (amt > 0) rows.push([label, 'Deduction', inr(amt)]);
    }
    if (c?.netMonthlyPaise !== undefined) rows.push(['Net pay (before tax)', '', inr(c.netMonthlyPaise)]);
    const inForce = s.ctcInForcePaise ?? s.annualCtcPaise ?? 0;
    const template = s.templateName ?? s.salaryTemplateCode ?? null;
    return {
      data: {
        person: p.name, employeeId: p.employeeId ?? null, template, templateCode: s.salaryTemplateCode ?? null,
        annualCtc: inr(inForce), monthlyCtc: inr(inForce / 12),
        upcomingRevisions: (s.upcomingRevisions ?? []).map((r) => ({ from: r.effectiveFrom, annualCtc: inr(r.annualCtcPaise) })),
        monthly: Object.fromEntries(rows.map((r) => [String(r[0]), r[2]])),
      },
      tables: rows.length ? [{ title: `${p.name} · ${template ?? 'salary'} · monthly`, columns: ['Component', 'Type', 'Monthly'], rows, report: { label: `${p.name}'s Salary details`, userId: p.userId, tab: 'salary' } }] : [],
      links: [{ label: `Open ${p.name}'s Salary details`, userId: p.userId, tab: 'salary' }],
    };
  },
});
