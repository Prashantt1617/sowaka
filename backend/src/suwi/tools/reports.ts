// A report from a question: Suwi picks one of the existing payroll or
// attendance reports, with the period and filters it understood, and this
// returns a preview (the first rows and the totals) and the criteria in
// words, from the same service functions the Reports page calls, so the
// numbers agree. Export stays on the Reports page. Never bank numbers or PAN.
import { salaryStructures, salaryTemplates } from '../../config/db';
import { tabsForRequest } from '../../models/dashboard-tabs';
import { hasAllDashboardTabs } from '../../middleware/admin.middleware';
import { liabilitySummary, payrollSummary, ptAnnualReturn, ptSummary, salaryRegister } from '../../services/payrollReports.service';
import { attendanceReport } from '../../services/attendance-report.service';
import { defineTools, dmy, listTable, num, rupees, str, SuwiContext, SuwiLink, toolByName, viewLink } from '../tools';
import { allRuns, bestByPeriod, fyOfPeriod, isPeriod, lastDayOf, monthLabel } from './payroll-common';

const REPORTS = {
  summary: { title: 'Payroll Summary', api: '/admin/payroll/reports/payroll-summary', what: 'every component paid over a period, and net pay and cost to company' },
  register: { title: 'Salary Register – Monthly', api: '/admin/payroll/reports/salary-register', what: 'one row per person for a month: days, gross, deductions, tax, net pay' },
  liability: { title: 'Payroll Liability Summary', api: '/admin/payroll/reports/liability-summary', what: 'what is owed to EPFO, ESIC, the tax department and states' },
  pt: { title: 'Professional Tax Summary', api: '/admin/payroll/reports/pt-summary', what: 'professional tax per person for a month' },
  ptannual: { title: 'PT Annual Return Statement', api: '/admin/payroll/reports/pt-annual', what: 'professional tax per month for a financial year' },
  attendance: { title: 'Attendance report', api: '/admin/reports/attendance', what: 'per person: present, half days, lates, early exits, missed punches, absences, leave' },
} as const;
type Key = keyof typeof REPORTS;

/** The same tab rule the report's own API applies. */
function mayOpen(ctx: SuwiContext, path: string) {
  if (hasAllDashboardTabs(ctx.user)) return true;
  const need = tabsForRequest('GET', path);
  return need === null || need.some((t) => (ctx.user.dashboardTabs ?? []).includes(t));
}
const norm = (s: unknown) => String(s ?? '').toLowerCase().trim();

defineTools({
  name: 'payroll_report',
  area: 'payroll',
  // The salary register reads every payslip of the run: up to 10 s at Convrse's size.
  timeoutMs: 10000,
  payroll: true,
  label: (i) => `${REPORTS[(i.report as Key) ?? 'summary']?.title ?? 'A report'} preview`,
  description: `Company-wide payroll reports (never for one person: use payslip_explain for one person's TDS, LOP or net). Use for any payroll number: "amount / total / cost of the payroll run", "last run", "this month's payroll" (summary); "who has PF / TDS", "who is not on PF or TDS", "PF only", "TDS only" (register with statutory: pf, tds, pf_only, tds_only, pf_and_tds or neither). Run one of the existing reports and return a preview (first rows and the totals) with the criteria spelled out, and a link to the Reports page where it can be exported. Pick the report that answers the question: ${Object.entries(REPORTS).map(([k, r]) => `${k} (${r.title}: ${r.what})`).join('; ')}. Period: month (YYYY-MM) for register and pt; from/to months for summary and liability; fy (2026-27) for ptannual; fromDate/toDate (YYYY-MM-DD) for attendance. Filters: department, name; for the register also minLopDays and sortBy (net, gross, lop, tax); for attendance minLate, minAbsent. includeDrafts adds months whose run is not submitted yet. Defaults: the latest month with a run.`,
  input_schema: {
    type: 'object',
    properties: {
      report: { type: 'string', enum: Object.keys(REPORTS) },
      month: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, fy: { type: 'string' },
      fromDate: { type: 'string' }, toDate: { type: 'string' },
      includeDrafts: { type: 'boolean' },
      department: { type: 'string' }, name: { type: 'string' }, template: { type: 'string', description: 'Salary register only: people on this salary template (e.g. Consultant)' },
      minLopDays: { type: 'number' }, sortBy: { type: 'string', enum: ['net', 'gross', 'lop', 'tax', 'name'] },
      statutory: { type: 'string', enum: ['pf', 'tds', 'pf_and_tds', 'pf_only', 'tds_only', 'neither'], description: 'Salary register only: people by what this run deducts (PF = employee or employer PF; TDS = income tax). "Not on PF or TDS" = neither.' },
      minLate: { type: 'number' }, minAbsent: { type: 'number' },
      groupBy: { type: 'string', enum: ['department', 'location', 'template'], description: 'Salary register only: totals per department, work location or salary template ("which department costs the most", "payroll by location")' },
      rows: { type: 'number', description: 'Preview rows, default 10, max 40' },
    },
    required: ['report'],
  },
  api: { method: 'GET', path: '/admin/payroll/reports/payroll-summary' },
  async run(ctx, i) {
    const key = (Object.keys(REPORTS).includes(str(i.report)) ? str(i.report) : 'summary') as Key;
    const R = REPORTS[key];
    if (!mayOpen(ctx, R.api)) return { data: { report: R.title, note: "You don't have access to that report." } };
    const limit = num(i.rows, 10, 1, 40);
    const runs = bestByPeriod(await allRuns(ctx.org));
    const latest = [...runs.keys()].sort().pop() ?? ctx.today.slice(0, 7);
    const latestFinal = [...runs.values()].filter((r) => r.status === 'paid' || r.status === 'approved').map((r) => r.period).sort().pop();
    // A month with no payroll run ("the last run" read as this month, 30 Nov 2026: answered ₹0) reads the latest run, said so.
    let movedFrom: string | null = null;
    if (key !== 'attendance' && isPeriod(i.month) && !runs.has(i.month) && runs.size) {
      movedFrom = i.month;
      const to = latestFinal ?? latest;
      i = { ...i, month: to, ...(runs.get(to) && !['paid', 'approved'].includes(String(runs.get(to)!.status)) ? { includeDrafts: true } : {}) };
    }
    const moved = movedFrom ? `No payroll run for ${monthLabel(movedFrom)}; this is the latest run, ${monthLabel(String(i.month))}. Answer for ${monthLabel(String(i.month))}.` : undefined;
    const drafts = i.includeDrafts === true || (i.includeDrafts === undefined && !isPeriod(i.month) && !isPeriod(i.to) && !latestFinal);
    const opts = { includeDrafts: drafts };
    const dep = norm(i.department), who = norm(i.name);
    const criteria: string[] = [];
    const links: SuwiLink[] = [{ label: `Open ${R.title} in Reports`, view: key === 'attendance' ? 'attendancereport' : 'payrollreports' }];
    /** The same report on the Reports page (payroll reports take no filters from a link; they open on the list). */
    const report = viewLink(R.title, 'payrollreports');
    const table = <T,>(rows: T[], cols: [string, (x: T) => unknown][]) => listTable(`${R.title}, ${criteria[0] ?? ''}`.replace(/, $/, ''), rows, cols, report);
    if (key !== 'attendance') criteria.push(drafts ? 'Includes runs not yet submitted (drafts)' : 'Submitted runs only (approved or paid)');
    if (moved) criteria.push(moved);
    const defaultMonth = isPeriod(i.month) ? i.month : drafts ? latest : latestFinal ?? latest;

    if (key === 'summary' || key === 'liability') {
      const to = isPeriod(i.to) ? i.to : isPeriod(i.month) ? i.month : defaultMonth;
      const from = isPeriod(i.from) ? i.from : isPeriod(i.month) ? i.month : to;
      criteria.unshift(from === to ? monthLabel(from) : `${monthLabel(from)} to ${monthLabel(to)}`);
      if (key === 'summary') {
        const r = await payrollSummary(ctx.userId, from, to, opts);
        const t = table(r.sections.flatMap((sec) => sec.rows.map((x) => ({ section: sec.title, name: x.name, paise: x.paise }))), [['Section', (x) => x.section], ['Component', (x) => x.name], ['Amount', (x) => rupees(x.paise)]]);
        return {
          ...(t ? { tables: [t] } : {}),
          data: {
            report: R.title, criteria, runsIncluded: r.runs.map((x) => `${x.period} (${x.status})`), employees: r.employees,
            sections: r.sections.map((s) => ({ title: s.title, rows: s.rows.slice(0, limit).map((x) => ({ name: x.name, amount: rupees(x.paise) })), more: Math.max(0, s.rows.length - limit), total: `${s.totalLabel}: ${rupees(s.totalPaise)}` })),
            netPay: rupees(r.netPayPaise), costToCompany: rupees(r.costToCompanyPaise),
            ...(dep || who ? { filterNote: 'This report is company-wide; department and name filters do not apply to it. The salary register can be filtered.' } : {}),
          },
          links,
        };
      }
      const r = await liabilitySummary(ctx.userId, from, to, opts);
      const t = table(r.rows, [['Owed for', (x) => x.name], ['Employee share', (x) => rupees(x.employeePaise)], ['Employer share', (x) => rupees(x.employerPaise)], ['Total', (x) => rupees(x.totalPaise)]]);
      return { ...(t ? { tables: [t] } : {}), data: { report: R.title, criteria, runsIncluded: r.runs.map((x) => `${x.period} (${x.status})`), rows: r.rows.map((x) => ({ name: x.name, employee: rupees(x.employeePaise), employer: rupees(x.employerPaise), total: rupees(x.totalPaise) })), total: rupees(r.totalPaise) }, links };
    }

    if (key === 'register' || key === 'pt') {
      const month = defaultMonth;
      // Without drafts, a month whose run isn't submitted yet looks empty: say what is there instead of "no run".
      const unsubmitted = !drafts && runs.get(month) && runs.get(month)!.status !== 'paid' && runs.get(month)!.status !== 'approved'
        ? `${monthLabel(month)}'s run is ${runs.get(month)!.status} (not submitted yet); ask again with includeDrafts: true to see it.` : null;
      criteria.unshift(monthLabel(month));
      if (dep) criteria.push(`Department contains "${i.department}"`);
      if (who) criteria.push(`Name contains "${i.name}"`);
      if (key === 'pt') {
        const r = await ptSummary(ctx.userId, month, opts);
        const rows = r.rows.filter((x) => !who || norm(x.name).includes(who));
        const t = table(rows, [['Employee', (x) => x.name], ['Employee ID', (x) => x.employeeId ?? ''], ['Work location', (x) => x.workLocation ?? ''], ['PT', (x) => rupees(x.ptPaise)]]);
        return { ...(t ? { tables: [t] } : {}), data: { report: R.title, criteria, run: r.run?.status ?? unsubmitted ?? 'no run', people: rows.length, rows: rows.slice(0, limit).map((x) => ({ employeeId: x.employeeId, name: x.name, workLocation: x.workLocation, pt: rupees(x.ptPaise) })), total: rupees(rows.reduce((t, x) => t + x.ptPaise, 0)) }, links };
      }
      const r = await salaryRegister(ctx.userId, month, opts);
      // "Only consultants" (1 Dec 2026): the salary template people are on, not a department. A "department" no row
      // has that names a salary template is read as the template.
      let tq = norm(i.template);
      const tplAll = tq || dep ? await templateOf(ctx.org, r.rows.map((x) => x.userId)) : new Map<string, string>();
      if (!tq && dep && !r.rows.some((x) => norm(x.department).includes(dep)) && [...tplAll.values()].some((t) => norm(t).includes(dep.replace(/s$/, '')))) {
        tq = dep.replace(/s$/, '');
        const at = criteria.findIndex((c) => c.startsWith('Department contains'));
        if (at >= 0) criteria.splice(at, 1);
      }
      const onTpl = tq ? tplAll : null;
      if (tq) criteria.push(`Salary template contains "${tq}"`);
      const depUsed = dep && !(tq && tq === dep.replace(/s$/, '') && !norm(i.template));
      let rows = r.rows.filter((x) => (!depUsed || norm(x.department).includes(dep)) && (!who || norm(x.name).includes(who)) && (!onTpl || norm(onTpl.get(x.userId)).includes(tq)) && x.lopDays >= num(i.minLopDays, 0));
      if (num(i.minLopDays, 0) > 0) criteria.push(`At least ${i.minLopDays} loss-of-pay days`);
      // PF / TDS status (30 Nov 2026: "is there anyone who is not on PF or TDS?" could not be answered from the register).
      const hasPf = (x: (typeof rows)[number]) => (x.deductions.epf ?? 0) > 0 || (x.employer.epf ?? 0) > 0;
      const hasTds = (x: (typeof rows)[number]) => x.incomeTaxPaise > 0;
      const statutory = str(i.statutory);
      const ST: Record<string, [string, (x: (typeof rows)[number]) => boolean]> = {
        pf: ['With PF', hasPf], tds: ['With TDS', hasTds], pf_and_tds: ['With both PF and TDS', (x) => hasPf(x) && hasTds(x)],
        pf_only: ['PF and no TDS', (x) => hasPf(x) && !hasTds(x)], tds_only: ['TDS and no PF', (x) => hasTds(x) && !hasPf(x)], neither: ['Neither PF nor TDS', (x) => !hasPf(x) && !hasTds(x)],
      };
      const statusCounts = { pfAndTds: r.rows.filter((x) => hasPf(x) && hasTds(x)).length, pfOnly: r.rows.filter((x) => hasPf(x) && !hasTds(x)).length, tdsOnly: r.rows.filter((x) => hasTds(x) && !hasPf(x)).length, neither: r.rows.filter((x) => !hasPf(x) && !hasTds(x)).length };
      if (ST[statutory]) { rows = rows.filter(ST[statutory][1]); criteria.push(ST[statutory][0]); }
      // Totals per department / location / salary template (1 Dec 2026: "which department costs the most?" had no answer).
      const groupBy = str(i.groupBy);
      if (groupBy === 'department' || groupBy === 'location' || groupBy === 'template') {
        const tpl = groupBy === 'template' ? await templateOf(ctx.org, rows.map((x) => x.userId)) : new Map<string, string>();
        const keyOf = (x: (typeof rows)[number]) => (groupBy === 'department' ? x.department : groupBy === 'location' ? x.workLocation : tpl.get(x.userId)) || '(not set)';
        const g = new Map<string, { people: number; gross: number; net: number; employer: number; cost: number }>();
        for (const x of rows) {
          const k = keyOf(x);
          const v = g.get(k) ?? { people: 0, gross: 0, net: 0, employer: 0, cost: 0 };
          v.people++; v.gross += x.grossPaise; v.net += x.netPayPaise; v.employer += x.employerTotalPaise; v.cost += x.grossPaise + x.employerTotalPaise;
          g.set(k, v);
        }
        const list = [...g.entries()].sort((a, b) => b[1].cost - a[1].cost);
        const label = groupBy === 'department' ? 'Department' : groupBy === 'location' ? 'Work location' : 'Salary template';
        criteria.push(`Totals by ${label.toLowerCase()}`);
        const gt = listTable(`Payroll by ${label.toLowerCase()}, ${monthLabel(month)}`, list, [[label, ([k]) => k], ['People', ([, v]) => v.people], ['Gross', ([, v]) => rupees(v.gross)], ['Employer contributions', ([, v]) => rupees(v.employer)], ['Cost (gross + employer)', ([, v]) => rupees(v.cost)], ['Net pay', ([, v]) => rupees(v.net)]], report);
        return {
          ...(gt ? { tables: [gt] } : {}),
          data: { report: R.title, criteria, run: r.run?.status ?? unsubmitted ?? 'no run for this month', groups: list.map(([k, v]) => ({ [groupBy]: k, people: v.people, gross: rupees(v.gross), employerContributions: rupees(v.employer), cost: rupees(v.cost), netPay: rupees(v.net) })), note: 'Cost = gross pay + employer contributions; groups are sorted by cost, highest first.' },
          links,
        };
      }
      const sort = str(i.sortBy);
      const by: Record<string, (x: (typeof rows)[number]) => number> = { net: (x) => x.netPayPaise, gross: (x) => x.grossPaise, lop: (x) => x.lopDays, tax: (x) => x.incomeTaxPaise };
      if (by[sort]) { rows = [...rows].sort((a, b) => by[sort](b) - by[sort](a)); criteria.push(`Sorted by ${sort}, highest first`); }
      const sum = (f: (x: (typeof rows)[number]) => number) => rows.reduce((t, x) => t + f(x), 0);
      const t = table(rows, [
        ['Employee', (x) => x.name], ['Department', (x) => x.department], ['Paid days', (x) => `${x.paidDays}/${x.baseDays}`], ['LOP days', (x) => x.lopDays],
        ['Gross', (x) => rupees(x.grossPaise)], ['PF', (x) => rupees(x.deductions.epf ?? 0)], ['TDS', (x) => rupees(x.incomeTaxPaise)], ['Net pay', (x) => rupees(x.netPayPaise)],
      ]);
      return {
        ...(t ? { tables: [t] } : {}),
        data: {
          report: R.title, criteria, run: r.run?.status ?? unsubmitted ?? 'no run for this month', people: rows.length,
          rows: rows.slice(0, limit).map((x) => ({ userId: x.userId, employeeId: x.employeeId, name: x.name, department: x.department, paymentMode: x.paymentMode || 'not set', days: `${x.paidDays}/${x.baseDays}`, lopDays: x.lopDays, gross: rupees(x.grossPaise), deductions: rupees(x.totalDeductionsPaise), incomeTax: rupees(x.incomeTaxPaise), reimbursements: rupees(x.reimbursementsPaise), netPay: rupees(x.netPayPaise) })),
          more: Math.max(0, rows.length - limit),
          pfTdsCounts: statusCounts,
          totals: { gross: rupees(sum((x) => x.grossPaise)), deductions: rupees(sum((x) => x.totalDeductionsPaise)), incomeTax: rupees(sum((x) => x.incomeTaxPaise)), reimbursements: rupees(sum((x) => x.reimbursementsPaise)), netPay: rupees(sum((x) => x.netPayPaise)), employerContributions: rupees(sum((x) => x.employerTotalPaise)) },
          note: 'Every row is in the table under the answer, and its Download Excel button saves it ("download it" = that). Bank details are left out here; the Excel export on the Reports page has every column.',
        },
        links,
      };
    }

    if (key === 'ptannual') {
      const fy = typeof i.fy === 'string' && /^\d{4}-\d{2}$/.test(i.fy) ? i.fy : fyOfPeriod(ctx.today.slice(0, 7));
      criteria.unshift(`FY ${fy}`);
      const r = await ptAnnualReturn(ctx.userId, fy, opts);
      const t = table(r.rows, [['Period end', (x) => dmy(x.periodEnd) || x.periodEnd], ['Run', (x) => x.status], ['Employees', (x) => x.employees], ['PT', (x) => rupees(x.ptPaise)]]);
      return { ...(t ? { tables: [t] } : {}), data: { report: R.title, criteria, rows: r.rows.map((x) => ({ periodEnd: x.periodEnd, status: x.status, employees: x.employees, pt: rupees(x.ptPaise) })), total: rupees(r.totalPaise) }, links };
    }

    // Attendance.
    const ok = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
    const fromMonth = isPeriod(i.month) ? i.month : undefined;
    const to = ok(i.toDate) ? String(i.toDate) : fromMonth ? (lastDayOf(fromMonth) < ctx.today ? lastDayOf(fromMonth) : ctx.today) : ctx.today;
    const from = ok(i.fromDate) ? String(i.fromDate) : fromMonth ? `${fromMonth}-01` : `${to.slice(0, 7)}-01`;
    criteria.push(`${from} to ${to}`);
    if (dep) criteria.push(`Department contains "${i.department}"`);
    if (who) criteria.push(`Name contains "${i.name}"`);
    const r = await attendanceReport(ctx.userId, { from, to });
    const per = new Map<string, { present: number; halfDay: number; late: number; early: number; missed: number; absent: number; leave: number; unpaidLeave: number }>();
    for (const [uid, , status, late, , , , , early] of r.days) {
      const p = per.get(uid) ?? { present: 0, halfDay: 0, late: 0, early: 0, missed: 0, absent: 0, leave: 0, unpaidLeave: 0 };
      if (status === 'present') p.present++; else if (status === 'half_day') p.halfDay++; else if (status === 'missed_punch') p.missed++; else if (status === 'absent') p.absent++; else if (status === 'on_leave') p.leave++; else if (status === 'unpaid_leave') p.unpaidLeave++;
      if (late > 0) p.late++;
      if (early > 0) p.early++;
      per.set(uid, p);
    }
    let rows = [...per.entries()].map(([userId, c]) => ({ userId, name: r.people[userId]?.name ?? userId, department: r.people[userId]?.department ?? '', ...c }))
      .filter((x) => (!dep || norm(x.department).includes(dep)) && (!who || norm(x.name).includes(who)) && x.late >= num(i.minLate, 0) && x.absent >= num(i.minAbsent, 0));
    if (num(i.minLate, 0)) criteria.push(`At least ${i.minLate} late arrivals`);
    if (num(i.minAbsent, 0)) criteria.push(`At least ${i.minAbsent} absences`);
    rows = rows.sort((a, b) => b.absent - a.absent || b.late - a.late);
    const total = (k: 'present' | 'halfDay' | 'late' | 'early' | 'missed' | 'absent' | 'leave' | 'unpaidLeave') => rows.reduce((t, x) => t + x[k], 0);
    const att = listTable(`Attendance, ${dmy(from)} to ${dmy(to)}`, rows, [
      ['Employee', (x) => x.name], ['Department', (x) => x.department], ['Present', (x) => x.present], ['Late', (x) => x.late], ['Absent', (x) => x.absent], ['Leave', (x) => x.leave],
    ], viewLink('Attendance report', 'attendancereport', { from, to, dept: i.department ? str(i.department) : undefined }));
    return {
      ...(att ? { tables: [att] } : {}),
      data: { report: R.title, criteria, people: rows.length, rows: rows.slice(0, limit), more: Math.max(0, rows.length - limit), totals: { present: total('present'), halfDays: total('halfDay'), lates: total('late'), earlyExits: total('early'), missedPunches: total('missed'), absences: total('absent'), leaveDays: total('leave'), leaveWithoutPayDays: total('unpaidLeave') } },
      links,
    };
  },
});


// "Who is not on PF or TDS" (30 Nov 2026: three re-tests in a row picked the payroll summary, which cannot say): its own
// tool, so the router can't miss it. It runs payroll_report's salary register with the status filter.
defineTools({
  name: 'pf_tds_status',
  area: 'payroll',
  payroll: true,
  timeoutMs: 10000,
  label: (i) => `PF / TDS status${i.status ? `: ${str(i.status)}` : ''}`,
  description: 'Who in a payroll run has PF, TDS, both or neither, with counts of each group: "is anyone not on PF or TDS", "who has PF", "TDS only", "PF and TDS both". Month YYYY-MM (default: the latest run).',
  input_schema: { type: 'object', properties: { status: { type: 'string', enum: ['pf', 'tds', 'pf_only', 'tds_only', 'pf_and_tds', 'neither'] }, month: { type: 'string' }, department: { type: 'string' } } },
  api: { method: 'GET', path: '/admin/payroll/reports/salary-register' },
  async run(ctx, i) {
    const t = toolByName('payroll_report');
    if (!t) throw new Error('payroll_report missing');
    return t.run(ctx, { report: 'register', statutory: str(i.status) || 'neither', month: i.month, department: i.department, rows: 40 });
  },
});

/** Each person's salary template name, by userId (active salary structures). */
async function templateOf(org: string, userIds: string[]): Promise<Map<string, string>> {
  const [structs, tpls] = await Promise.all([
    salaryStructures().find({ org, userId: { $in: userIds }, status: 'active' } as never, { projection: { _id: 0, userId: 1, salaryTemplateCode: 1 } }).toArray(),
    salaryTemplates().find({ org } as never, { projection: { _id: 0, code: 1, name: 1 } }).toArray(),
  ]);
  const name = new Map(tpls.map((t) => [t.code, t.name]));
  return new Map(structs.map((x) => [x.userId, (x.salaryTemplateCode && name.get(x.salaryTemplateCode)) || x.salaryTemplateCode || '']));
}

// "Which consultants have PT?", "who has LWF deducted this month?" (1 Dec 2026): any deduction or employer
// contribution on a run, per person, with the salary template and department filters HR asks by.
const DEDUCTION_WORDS: [RegExp, string, string][] = [
  [/^(pt|professional ?tax)$/i, 'pt', 'Professional Tax'], [/^(lwf|labou?r welfare( fund)?)$/i, 'lwf', 'Labour Welfare Fund'],
  [/^(esi|esic)$/i, 'esi', 'ESI'], [/^(pf|epf|provident fund)$/i, 'epf', 'PF'], [/^(tds|income ?tax|tax)$/i, 'income_tax', 'TDS'],
  [/^(lop|loss of pay|hr lop)$/i, 'hr_lop', 'Loss of pay (HR days)'],
];
defineTools({
  name: 'deduction_status',
  area: 'payroll',
  payroll: true,
  timeoutMs: 10000,
  label: (i) => `Who has ${str(i.deduction) || 'a deduction'}${i.template ? ` on ${str(i.template)}` : ''}`,
  description: 'Who in a payroll run has a given deduction or employer contribution, and who does not: PT (professional tax), LWF, ESI, PF, TDS, or any deduction by its name (food coupon, salary advance, hold…). Filter by salary template ("which consultants have PT"), department or the people without it (has: false). Month YYYY-MM (default: the latest run, drafts included). Counts and amounts come back; a table lists everyone.',
  input_schema: {
    type: 'object',
    properties: {
      deduction: { type: 'string', description: 'pt, lwf, esi, pf, tds, or a deduction name' }, has: { type: 'boolean', description: 'false = people WITHOUT it' },
      template: { type: 'string', description: 'Salary template name, e.g. Consultant' }, department: { type: 'string' }, month: { type: 'string' },
    },
    required: ['deduction'],
  },
  api: { method: 'GET', path: '/admin/payroll/reports/salary-register' },
  async run(ctx, i) {
    const asked = str(i.deduction).trim();
    const runs = bestByPeriod(await allRuns(ctx.org));
    const month = isPeriod(i.month) && runs.has(i.month) ? i.month : [...runs.keys()].sort().pop();
    if (!month) return { data: { note: 'No payroll run yet.' } };
    const r = await salaryRegister(ctx.userId, month, { includeDrafts: true });
    const cols = [...r.columns.deductions, ...r.columns.employer.map((e) => ({ key: e.key, name: `${e.name} (employer)` }))];
    const word = DEDUCTION_WORDS.find(([re]) => re.test(asked));
    const key = word?.[1] ?? cols.find((c) => norm(c.name) === norm(asked) || norm(c.key) === norm(asked))?.key ?? cols.find((c) => norm(c.name).includes(norm(asked)))?.key;
    const name = word?.[2] ?? cols.find((c) => c.key === key)?.name ?? asked;
    const tpl = await templateOf(ctx.org, r.rows.map((x) => x.userId));
    const tq = norm(i.template), dep = norm(i.department);
    const pool = r.rows.filter((x) => (!tq || norm(tpl.get(x.userId)).includes(tq)) && (!dep || norm(x.department).includes(dep)));
    const emp = (x: (typeof pool)[number]) => (key === 'income_tax' ? x.incomeTaxPaise : key ? x.deductions[key] ?? 0 : 0);
    const er = (x: (typeof pool)[number]) => (key ? x.employer[key] ?? 0 : 0);
    const withIt = pool.filter((x) => emp(x) > 0 || er(x) > 0);
    const shown = i.has === false ? pool.filter((x) => !(emp(x) > 0 || er(x) > 0)) : withIt;
    const sum = (f: (x: (typeof pool)[number]) => number) => withIt.reduce((t, x) => t + f(x), 0);
    const scope = [tq ? `${str(i.template)} template` : '', dep ? `${str(i.department)} department` : ''].filter(Boolean).join(', ');
    const t = listTable(`${i.has === false ? 'Without' : 'With'} ${name}, ${monthLabel(month)}${scope ? ` (${scope})` : ''}`, shown, [
      ['Employee', (x) => x.name], ['Employee ID', (x) => x.employeeId ?? ''], ['Salary template', (x) => tpl.get(x.userId) || '—'], ['Department', (x) => x.department || '—'],
      ['Work location', (x) => x.workLocation || '—'], ['Employee share', (x) => rupees(emp(x))], ['Employer share', (x) => rupees(er(x))],
    ], viewLink('Salary Register', 'payrollreports'));
    return {
      ...(t ? { tables: [t] } : {}),
      data: {
        month, run: r.run?.status ?? 'no run', deduction: name, known: Boolean(key),
        ...(key ? {} : { note: `No deduction called "${asked}" on this run. Deductions on it: ${cols.map((c) => c.name).join(', ') || 'none'}.` }),
        inScope: pool.length, withIt: withIt.length, without: pool.length - withIt.length,
        people: shown.slice(0, 12).map((x) => ({ name: x.name, template: tpl.get(x.userId) || null, employee: rupees(emp(x)), employer: rupees(er(x)) })),
        totals: { employee: rupees(sum(emp)), employer: rupees(sum(er)) },
        perPerson: 'Each person\'s PT and LWF can be switched off on their profile › Salary details › Statutory (Professional Tax and Labour Welfare Fund switches).',
      },
      links: [{ label: 'Open Salary Register in Reports', view: 'payrollreports' }],
    };
  },
});
