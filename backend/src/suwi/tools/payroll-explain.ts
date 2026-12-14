// Payroll explained: one person's payslip for a month against the month
// before, line by line, with the reasons the run recorded (LOP days and the
// dates behind them, revisions, the PF ceiling, tax source, one-time amounts,
// claims); and the company's payroll cost this month against last, split by
// cause. Read-only, payroll access only; nothing here changes a run.
import { payHeads, reimbursementClaims, salaryStructures, salaryTemplates, users } from '../../config/db';
import { ObjectId } from 'mongodb';
import { employeeCalendar } from '../../services/attendance-report.service';
import { epfCeilingForPeriod } from '../../shared/payroll/statutory-config';
import { statutoryConfigForPeriod } from '../../services/payrollConfig.service';
import { notFbpBillFilter } from '../../services/reimbursementBills.service';
import { defineTools, listTable, rupees, str, SuwiContext, viewLink } from '../tools';
import { allRuns, bestByPeriod, daysInMonth, delta, lastDayOf, monthLabel, pct, showLines, slipLines, slipsOfRun, STATUS_LABEL, StoredRun, StoredSlip, taxSource } from './payroll-common';
import { payslips } from '../../config/db';
import { declarationsFor, tdsConfigsFor, ytdFor } from '../../services/tds.service';
import { statutorySettingsFor } from '../../services/statutorySettings.service';
import { fyOf, taxOnIncome } from '../../shared/payroll/tds';
import { arrearsItemText, employedDaysOf, lossOfPayDaysOf, lossOfPayPaiseOf, notEmployedDaysOf, notEmployedPaiseOf, notEmployedWords, salarySplitText } from '../../services/payslipDays';

const ACTIVE = { lifecycleStatus: { $nin: ['offboarded', 'terminated'] } } as const;

/** Lines keyed by code, so two months can be matched line by line. */
const byCode = (lines: { code: string; name: string; paise: number }[]) => new Map(lines.map((l) => [l.code, l]));
function lineDiffs(now: { code: string; name: string; paise: number }[], before: { code: string; name: string; paise: number }[]) {
  const a = byCode(now), b = byCode(before);
  const out: { name: string; before: string; now: string; change: string; changePaise: number }[] = [];
  for (const code of new Set([...a.keys(), ...b.keys()])) {
    const n = a.get(code)?.paise ?? 0, p = b.get(code)?.paise ?? 0;
    if (n === p) continue;
    out.push({ name: (a.get(code) ?? b.get(code))!.name, before: rupees(p), now: rupees(n), change: delta(n - p), changePaise: n - p });
  }
  return out.sort((x, y) => Math.abs(y.changePaise) - Math.abs(x.changePaise));
}

/** Absent and half days, and leave without pay, in a month, from the same calendar the dashboard shows. */
async function lostDays(ctx: SuwiContext, userId: string, month: string) {
  try {
    const cal = await employeeCalendar(ctx.userId, userId, month);
    const absent = cal.days.filter((d) => d.status === 'absent').map((d) => d.date);
    const half = cal.days.filter((d) => d.status === 'half_day').map((d) => d.date);
    const hrMarked = cal.days.filter((d) => d.hr).map((d) => `${d.date} (${d.status})`);
    const unpaid = cal.days.filter((d) => d.status === 'unpaid_leave').map((d) => (d.halfDay ? `${d.date} (half day)` : d.date));
    return {
      absentDays: absent.length, absentDates: absent.slice(0, 12), halfDays: half.length, halfDayDates: half.slice(0, 12), markedByHr: hrMarked.slice(0, 8),
      ...(unpaid.length ? { leaveWithoutPayDays: unpaid.length, leaveWithoutPayDates: unpaid.slice(0, 12) } : {}),
    };
  } catch {
    return undefined;
  }
}

function monthView(s: StoredSlip, run: StoredRun) {
  const L = slipLines(s);
  const i = s.inputs;
  const oneTime = Object.entries(i?.componentAmounts ?? {}).map(([code, paise]) => ({ code, amount: rupees(paise) }));
  return {
    period: s.period,
    month: monthLabel(s.period),
    runStatus: STATUS_LABEL[run.status] ?? run.status,
    payslipId: s._id.toHexString(),
    days: {
      // Real loss of pay; the days before joining / after leaving are notEmployedDays (not paid, not loss of pay).
      daysInMonth: i?.workingDays ?? 0, lopDays: lossOfPayDaysOf(i), paidDays: i?.payableDays ?? 0,
      // Paid days are out of the days employed (16 for a 16 Oct joiner), not the whole month.
      ...(notEmployedDaysOf(i) > 0 ? { daysEmployed: employedDaysOf(i), notEmployedDays: notEmployedDaysOf(i), notEmployed: notEmployedWords(i, s.joiningDate, i?.leftOn) } : {}),
      lopFromAttendance: i?.attendanceLopDays, lopTypedByHr: i?.lopEnteredByHr === true,
      attendanceRules: (i?.attendanceDeductions ?? []).filter((r) => r.days > 0).map((r) => `${r.label}: ${r.count} → ${r.days} day${r.days === 1 ? '' : 's'}`),
      paidLeaveApplied: i?.paidLeaveDaysApplied ?? 0,
    },
    monthlyCtc: rupees(s.monthlyCtcPaise), annualCtc: rupees(s.annualCtcPaise),
    earnings: showLines(L.earnings), gross: rupees(L.grossPaise), grossIfNoLop: rupees(L.fullGrossPaise), lostToLop: rupees(lossOfPayPaiseOf(s)),
    ...(notEmployedPaiseOf(s) > 0 ? { notPaidNotEmployed: rupees(notEmployedPaiseOf(s)) } : {}),
    deductions: showLines(L.deductions), totalDeductions: rupees(L.deductionsPaise),
    reimbursements: showLines(L.reimbursements), totalReimbursements: rupees(L.reimbursementsPaise),
    netPay: rupees(L.netPayablePaise),
    employer: showLines(L.employer), costToCompany: rupees(L.employerCostPaise),
    pfWage: rupees(s.pfWagePaise), esiCovered: s.esiApplicable === true,
    incomeTax: { amount: rupees(L.incomeTaxPaise), source: taxSource(s), ...(i?.tds ? { regime: i.tds.regime, annualTax: rupees(i.tds.annualTaxPaise), deductedBefore: rupees(i.tds.alreadyDeductedPaise), monthsLeft: i.tds.monthsLeft, proofs: i.tds.proofs ?? 'none' } : {}) },
    oneTimeAmounts: oneTime,
    overtime: i?.overtimePaise ? { hours: i.approvedOtHours, ...(i.overtimeByDay ? { paidByTheDay: true, days: i.approvedOtDays ?? 0 } : {}), amount: rupees(i.overtimePaise), typedByHr: i.overtimeEnteredByHr === true } : undefined,
    claimsPaid: (i?.reimbursementClaimIds ?? []).length,
    _L: L,
    /** What the real loss of pay cost (the days not employed apart). */
    _lopPaise: lossOfPayPaiseOf(s),
  };
}

const normName = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * The person a payslip question is about, by userId or by name, so the router can ask
 * "why did Ravi's net pay drop" in one call. People who have left are searched too: their
 * last payslips are often the ones asked about. Several matches come back as candidates.
 */
async function personFor(ctx: SuwiContext, userId: string, name: string) {
  const projection = { _id: 0, userId: 1, name: 1, joiningDate: 1, endDate: 1, lifecycleStatus: 1, department: 1, employeeId: 1 } as const;
  if (userId) return { person: await users().findOne({ userId, org: ctx.org }, { projection }), candidates: [] };
  const n = normName(name);
  if (!n) return { person: null, candidates: [] };
  const all = await users().find({ org: ctx.org }, { projection }).toArray();
  const exact = all.filter((p) => normName(p.name) === n || normName(p.employeeId) === n);
  const loose = exact.length ? exact : all.filter((p) => n.split(' ').every((w) => normName(p.name).includes(w)));
  // One active match beats a namesake who has left.
  const active = loose.filter((p) => !['offboarded', 'terminated'].includes(String(p.lifecycleStatus ?? '')));
  const pick = loose.length === 1 ? loose : active.length === 1 ? active : [];
  if (pick.length === 1) return { person: pick[0], candidates: [] };
  return { person: null, candidates: loose.slice(0, 8).map((p) => ({ userId: p.userId, name: p.name, department: p.department ?? null, employeeId: p.employeeId ?? null, status: p.lifecycleStatus ?? 'active' })) };
}

/** One month's net pay in the parts a change is split into (paise). Arrears apart from other one-time amounts. */
function netParts(s: StoredSlip) {
  const L = slipLines(s);
  const amounts = s.inputs?.componentAmounts ?? {};
  const arrearsCode = s.inputs?.arrears?.payHeadCode;
  const arrearsEarn = s.earnings.filter((e) => arrearsCode && e.code === arrearsCode).reduce((t, e) => t + e.paidPaise, 0);
  const oneEarn = s.earnings.filter((e) => amounts[e.code] !== undefined && e.code !== arrearsCode).reduce((t, e) => t + e.fullPaise, 0);
  const oneDed = s.deductions.filter((d) => amounts[d.key] !== undefined).reduce((t, d) => t + d.amountPaise, 0);
  const ded = (key: string) => s.deductions.filter((d) => d.key === key && amounts[d.key] === undefined).reduce((t, d) => t + d.amountPaise, 0);
  const statutory = { epf: ded('epf'), esi: ded('esi'), pt: ded('pt'), lwf: ded('lwf') };
  const otherDed = s.employeeDeductionsPaise - L.incomeTaxPaise - oneDed - statutory.epf - statutory.esi - statutory.pt - statutory.lwf;
  return {
    regular: L.fullGrossPaise - L.overtimePaise - oneEarn - arrearsEarn, lopLoss: L.lopLossPaise, arrears: arrearsEarn, oneEarn, overtime: L.overtimePaise,
    reimbursements: L.reimbursementsPaise, tax: L.incomeTaxPaise, oneDed, ...statutory, otherDed, net: L.netPayablePaise,
  };
}

/**
 * Net pay this month against last, split into causes that add up to the whole change, biggest first:
 * what "why did X's net pay drop" needs, with no arithmetic left to the writer.
 */
function netPayChange(cur: StoredSlip, prev: StoredSlip, salaryCause: string) {
  const n = netParts(cur), p = netParts(prev);
  const d = (k: keyof typeof n) => n[k] - p[k];
  const causes: [string, number][] = [
    [salaryCause, d('regular')],
    ['Loss of pay (unpaid days)', -d('lopLoss')],
    ['Arrears from a back-dated revision', d('arrears')],
    ['One-time earnings (bonus and the like)', d('oneEarn')],
    ['Overtime', d('overtime')],
    ['Reimbursements and expense claims paid with salary', d('reimbursements')],
    ['Income tax (TDS)', -d('tax')],
    ['Employee PF', -d('epf')],
    ['Employee ESI', -d('esi')],
    ['Professional tax', -d('pt')],
    ['Labour welfare fund', -d('lwf')],
    ['One-time deductions (advance recovery, held amount and the like)', -d('oneDed')],
    ['Other deductions', -d('otherDed')],
  ];
  const total = d('net');
  const explained = causes.reduce((t, [, v]) => t + v, 0);
  if (total - explained !== 0) causes.push(['Rounding and anything else', total - explained]);
  const shown = causes.filter(([, v]) => v !== 0).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  return {
    before: rupees(p.net), now: rupees(n.net), change: delta(total), direction: total < 0 ? 'down' : total > 0 ? 'up' : 'unchanged',
    causes: shown.map(([cause, v]) => ({ cause, effectOnNetPay: delta(v) })),
    note: 'Each cause is what it changed in net pay; together they make up the whole change. Lead with the biggest one or two.',
  };
}

/**
 * A rough check of a typed income tax (1 Dec 2026: "explain Vikrant's TDS, why this much?" got "typed by HR, the
 * reason isn't available"). With the TDS engine off, HR types the tax; this works out what the year's tax would be at
 * this month's taxable pay under the person's regime (Sowaka's own slabs, cess and rebate), what Sowaka has already
 * deducted this financial year, and what that leaves per month to March, so the typed figure can be read against it.
 * Months of the year paid outside Sowaka, declarations and other income are not known here: a check, not the tax.
 */
async function typedTaxCheck(ctx: SuwiContext, userId: string, slip: StoredSlip) {
  try {
    const i = (slip as { inputs?: { tds?: unknown; incomeTaxEnteredByHr?: boolean } }).inputs;
    if (i?.tds) return undefined;
    const { fy, monthsAfter } = fyOf(slip.period);
    const settings = await statutorySettingsFor(ctx.org);
    const decl = (await declarationsFor(ctx.org, fy, [userId])).get(userId);
    const regime = decl?.regime ?? settings.tds?.defaultRegime ?? 'new';
    const config = (await tdsConfigsFor(fy)).get(regime);
    if (!config) return undefined;
    const ytd = (await ytdFor(ctx.org, slip.period, [userId])).get(userId) ?? { taxablePaise: 0, tdsPaise: 0 };
    const monthTaxable = (slip as { taxablePaise?: number }).taxablePaise ?? slip.grossPaise;
    const yearAtThisRate = monthTaxable * 12;
    const taxable = Math.max(0, Math.round((yearAtThisRate - config.standardDeductionPaise) / 1000) * 1000);
    const t = taxOnIncome(taxable, config);
    const monthsLeft = monthsAfter + 1;
    const leftToDeduct = Math.max(0, t.annualTaxPaise - ytd.tdsPaise);
    const typed = slipLines(slip).incomeTaxPaise;
    return {
      what: 'A rough check of the typed tax, not the tax itself: Sowaka does not know months paid in another payroll system, declarations or other income.',
      regime,
      monthlyTaxablePay: rupees(monthTaxable),
      yearlyTaxableAtThisRate: rupees(yearAtThisRate),
      standardDeduction: rupees(config.standardDeductionPaise),
      yearlyTaxOnIt: rupees(t.annualTaxPaise),
      ofWhichCess: rupees(t.cessPaise),
      ...(t.surchargePaise > 0 ? { ofWhichSurcharge: rupees(t.surchargePaise) } : {}),
      evenMonthlyShare: rupees(Math.round(t.annualTaxPaise / 12)),
      deductedInSowakaThisYearBeforeThisMonth: rupees(ytd.tdsPaise),
      leftPerMonthToMarch: rupees(Math.round(leftToDeduct / monthsLeft)),
      monthsLeftIncludingThis: monthsLeft,
      typedThisMonth: rupees(typed),
      read: 'Say the typed figure, then this check in one or two lines (yearly tax at this pay and its monthly share), and that HR set the actual figure (earlier months, declarations or another system can explain a difference).',
    };
  } catch {
    return undefined;
  }
}

defineTools(
  {
    name: 'payslip_explain',
    // Payroll reads take longer than the usual 3 s at Convrse's size (30 Nov 2026: a cost comparison "didn't load").
    timeoutMs: 10000,
    area: 'payroll',
    payroll: true,
    label: (i) => `${i.name ?? 'Their'} payslip for ${i.month ?? 'the latest month'} and the month before`,
    description: "ONE person's payslip numbers for a month (their TDS / income tax, LOP days, paid days, gross, deductions, net) — use this, not payroll_report, for any question about one person's pay this run. Payslip lines for a month (earnings, deductions, reimbursements, employer cost, days paid, income tax and where it came from) and the same for the previous month, with every line that changed, netPayChange (the change in net pay split into causes that add up to it, biggest first: loss of pay, salary revision or template change, arrears, one-time amounts, overtime, reimbursements, tax, PF/ESI/PT) and the reasons the run recorded: LOP days with the dates, attendance rules, salary revisions and template changes, arrears, the PF ceiling, one-time amounts, overtime, claims, tax source, held pay. Use for 'explain X's payslip', 'why did X's net pay drop / go up', 'why is PF different', 'why was tax higher'. Give the userId, or just their name (it finds them; several matches come back as candidates). Figures are in rupees; do not recompute them.",
    input_schema: {
      type: 'object',
      properties: {
        userId: { type: 'string', description: 'From search_people, if known' }, name: { type: 'string', description: 'Their name or employee ID: enough on its own' },
        month: { type: 'string', description: 'YYYY-MM. Default: their latest payslip' },
      },
    },
    api: { method: 'GET', path: '/admin/employees/x/payslips' },
    async run(ctx, i) {
      const { person, candidates } = await personFor(ctx, str(i.userId), str(i.name));
      if (!person) {
        if (candidates.length) return { data: { found: false, ambiguous: true, candidates, note: 'Several people match: ask which one (or call again with their userId).' }, links: [viewLink('Open employees', 'employees', { q: str(i.name) })] };
        return { data: { found: false, note: str(i.userId) || str(i.name) ? 'No one by that name or id in this company.' : 'Say whose payslip: a name or userId.' }, links: [{ label: 'Open payroll runs', view: 'payruns' }] };
      }
      const userId = person.userId;
      const runs = bestByPeriod(await allRuns(ctx.org));
      const mine = (await payslips().find({ org: ctx.org, userId }).sort({ period: -1 }).toArray() as StoredSlip[]).filter((s) => runs.get(s.period)?._id.toHexString() === s.runId);
      if (!mine.length) return { data: { found: true, name: person.name, note: 'No payslips for this person yet.' }, links: [{ label: `Open ${person.name}'s salary`, userId, tab: 'salary' }] };
      const want = typeof i.month === 'string' && /^\d{4}-\d{2}$/.test(i.month) ? i.month : mine[0].period;
      // A month with no payslip ("the last run" read as this month, 30 Nov 2026) falls back to their latest payslip, said so.
      const asked = mine.find((s) => s.period === want);
      const cur = asked ?? mine[0];
      const movedFrom = asked ? null : want;
      if (!cur) return { data: { found: true, name: person.name, note: `No payslip for ${monthLabel(want)}. Months with one: ${mine.map((s) => s.period).join(', ')}.` }, links: [{ label: `Open ${person.name}'s salary`, userId, tab: 'salary' }] };
      const prev = mine.find((s) => s.period < cur.period);
      const now = monthView(cur, runs.get(cur.period)!);
      const before = prev ? monthView(prev, runs.get(prev.period)!) : undefined;

      // Reasons the two months differ.
      const reasons: string[] = [];
      const [attNow, attBefore] = await Promise.all([lostDays(ctx, userId, cur.period), prev ? lostDays(ctx, userId, prev.period) : undefined]);
      const structure = await salaryStructures().findOne({ org: ctx.org, userId }, { projection: { _id: 0, revisions: 1, salaryTemplateCode: 1, annualCtcPaise: 1, status: 1 } });
      const from = prev ? `${prev.period}-01` : `${cur.period}-01`, to = lastDayOf(cur.period);
      const revisions = (structure?.revisions ?? []).filter((r) => r.effectiveFrom >= from && r.effectiveFrom <= to && r.previousCtcPaise > 0)
        .map((r) => ({ effectiveFrom: r.effectiveFrom, from: rupees(r.previousCtcPaise), to: rupees(r.annualCtcPaise), change: delta(r.annualCtcPaise - r.previousCtcPaise) }));
      for (const r of revisions) reasons.push(`Annual CTC revised ${r.from} → ${r.to} effective ${r.effectiveFrom}.`);
      if (before && cur.annualCtcPaise !== prev!.annualCtcPaise && !revisions.length) reasons.push(`Annual CTC on the payslip changed ${rupees(prev!.annualCtcPaise)} → ${rupees(cur.annualCtcPaise)}.`);
      for (const m of [now, before]) {
        if (m?.days.lopTypedByHr && m.days.lopFromAttendance !== undefined && m.days.lopFromAttendance !== m.days.lopDays) reasons.push(`${m.month}: HR typed ${m.days.lopDays} loss-of-pay days on the run; attendance alone would have given ${m.days.lopFromAttendance}.`);
      }
      if (before && now.days.lopDays !== before.days.lopDays) {
        const lopDiff = now._lopPaise - before._lopPaise;
        const dNow = daysInMonth(cur.period), dBefore = daysInMonth(prev!.period);
        reasons.push(`Loss of pay ${before.days.lopDays} → ${now.days.lopDays} days (${now.days.lopTypedByHr ? 'typed by HR on the run' : 'from attendance'}): ${rupees(now._lopPaise)} of earnings not paid this month vs ${rupees(before._lopPaise)} before, so ${rupees(Math.abs(lopDiff))} ${lopDiff > 0 ? 'more' : 'less'} lost to loss of pay this month.${dNow !== dBefore ? ` A loss-of-pay day is worth the month's pay divided by its days (${dBefore} in ${monthLabel(prev!.period)}, ${dNow} in ${monthLabel(cur.period)}), so part of the gross change comes from the different number of days.` : ''}`);
      }
      else if (now.days.lopDays > 0) reasons.push(`${now.days.lopDays} loss-of-pay day${now.days.lopDays === 1 ? '' : 's'} (${now.days.lopTypedByHr ? 'typed by HR on the run' : 'from attendance'}): ${rupees(now._lopPaise)} of earnings not paid.`);
      const joined = person.joiningDate ? new Date(person.joiningDate).toISOString().slice(0, 10) : undefined;
      if (joined && joined.slice(0, 7) === cur.period && joined > `${cur.period}-01`) reasons.push(`Joined on ${joined}: paid from that day.`);
      if (before && joined && joined.slice(0, 7) === prev!.period && joined > `${prev!.period}-01`) reasons.push(`Joined on ${joined}, so ${monthLabel(prev!.period)} was a part month.`);
      // The PF ceilings of the FY row(s) the two months fall in; a change is a step that differs from the one before it.
      const cfgNow = await statutoryConfigForPeriod(cur.period);
      const cfgBefore = prev ? await statutoryConfigForPeriod(prev.period) : cfgNow;
      const sameConfig = JSON.stringify(cfgBefore.epf.wageCeilings) === JSON.stringify(cfgNow.epf.wageCeilings);
      const steps = [...(sameConfig ? [] : cfgBefore.epf.wageCeilings), ...cfgNow.epf.wageCeilings];
      const ceilingChange = steps.filter((s, k) => k > 0 && s.ceilingPaise !== steps[k - 1].ceilingPaise && s.from >= from && s.from <= to);
      const ceilNow = epfCeilingForPeriod(cfgNow, cur.period), ceilBefore = prev ? epfCeilingForPeriod(cfgBefore, prev.period) : ceilNow;
      // The ceiling only matters to someone whose PF wage reached it in either month.
      const atCeiling = cur.pfWagePaise >= ceilNow || (prev ? prev.pfWagePaise >= ceilBefore : false);
      if ((ceilingChange.length || ceilNow !== ceilBefore) && !atCeiling) reasons.push(`The PF wage ceiling changed (${prev ? `${rupees(ceilBefore)} for ${monthLabel(prev.period)}, ` : ''}${rupees(ceilNow)} for ${monthLabel(cur.period)}), but it did not affect their PF: their PF wage (${prev ? `${rupees(prev.pfWagePaise)}, then ` : ''}${rupees(cur.pfWagePaise)}) is below the ceiling${prev ? ' in both months' : ''}.`);
      else if (ceilingChange.length || ceilNow !== ceilBefore) reasons.push(`The PF wage ceiling changed on ${ceilingChange.map((c) => `${c.from} (to ${rupees(c.ceilingPaise)})`).join(', ') || 'an earlier date'}: ${prev ? `${rupees(ceilBefore)} for ${monthLabel(prev.period)} (day-weighted where the change fell inside the month), ` : ''}${rupees(ceilNow)} for ${monthLabel(cur.period)}. PF restricted to the ceiling moves with it, and so does the balancing allowance when employer PF is inside CTC.`);
      if (before && cur.pfWagePaise !== prev!.pfWagePaise) reasons.push(`PF wage ${rupees(prev!.pfWagePaise)} → ${rupees(cur.pfWagePaise)}.`);
      if (before && now.esiCovered !== before.esiCovered) reasons.push(now.esiCovered ? 'ESI applies this month and did not before.' : 'ESI no longer applies this month (coverage holds till the end of a contribution period, then is re-tested).');
      if (before && now._L.incomeTaxPaise !== before._L.incomeTaxPaise) reasons.push(`Income tax ${rupees(before._L.incomeTaxPaise)} → ${rupees(now._L.incomeTaxPaise)} (this month ${now.incomeTax.source}; last month ${before.incomeTax.source}).${now.incomeTax.source === 'TDS engine' ? ' The engine re-projects the year every month: what has been paid so far, the months left, declarations and bills all move it.' : ''}`);
      if (now.oneTimeAmounts.length) reasons.push(`One-time amounts on this run: ${now.oneTimeAmounts.map((o) => `${o.code} ${o.amount}`).join(', ')}.`);
      if (before?.oneTimeAmounts.length) reasons.push(`One-time amounts last month: ${before.oneTimeAmounts.map((o) => `${o.code} ${o.amount}`).join(', ')}.`);
      if (before && now.claimsPaid !== before.claimsPaid) reasons.push(`Expense claims paid: ${before.claimsPaid} last month, ${now.claimsPaid} this month.`);
      if (before && now.overtime?.amount !== before.overtime?.amount) reasons.push(`Overtime ${before.overtime?.amount ?? '₹0'} → ${now.overtime?.amount ?? '₹0'}.`);
      // A move to another salary template: from a revision in the window, the month's salary parts, or the components themselves.
      const templateNames = new Map((await salaryTemplates().find({ org: ctx.org }, { projection: { _id: 0, code: 1, name: 1 } }).toArray()).map((t) => [t.code, t.name]));
      const tplName = (code?: string) => (code ? templateNames.get(code) ?? code : 'no template');
      const templateMoves = (structure?.revisions ?? []).filter((r) => r.effectiveFrom >= from && r.effectiveFrom <= to && r.templateCode && r.previous?.salaryTemplateCode && r.templateCode !== r.previous.salaryTemplateCode)
        .map((r) => `Salary template changed ${tplName(r.previous!.salaryTemplateCode)} → ${tplName(r.templateCode)} effective ${r.effectiveFrom}.`);
      const segTemplates = [...new Set((cur.inputs?.salarySegments ?? []).map((g) => g.salaryTemplateCode).filter((c): c is string => Boolean(c)))];
      if (!templateMoves.length && segTemplates.length > 1) templateMoves.push(`${monthLabel(cur.period)} was paid on two salary templates: ${segTemplates.map((c) => tplName(c)).join(' then ')}.`);
      reasons.push(...templateMoves);
      // Components that came or went (one-time amounts and arrears apart: they come and go by design).
      const oneTimeCodes = new Set([...Object.keys(cur.inputs?.componentAmounts ?? {}), ...Object.keys(prev?.inputs?.componentAmounts ?? {}), cur.inputs?.arrears?.payHeadCode, prev?.inputs?.arrears?.payHeadCode].filter((c): c is string => Boolean(c)));
      const codesNow = new Set(cur.earnings.map((e) => e.code)), codesBefore = new Set((prev?.earnings ?? []).map((e) => e.code));
      const added = prev ? cur.earnings.filter((e) => !codesBefore.has(e.code) && !oneTimeCodes.has(e.code)).map((e) => e.name) : [];
      const dropped = prev ? prev.earnings.filter((e) => !codesNow.has(e.code) && !oneTimeCodes.has(e.code)).map((e) => e.name) : [];
      if (added.length || dropped.length) reasons.push(`Salary components changed: ${[added.length ? `new ${added.join(', ')}` : '', dropped.length ? `no longer ${dropped.join(', ')}` : ''].filter(Boolean).join('; ')}${templateMoves.length ? '' : ' (the template, or this person\'s own changes to it, were edited)'}.`);
      const split = salarySplitText(cur.inputs);
      if (split) reasons.push(`${monthLabel(cur.period)} was paid on more than one salary: ${split}.`);
      const arrears = cur.inputs?.arrears;
      if (arrears) {
        const said = arrears.status === 'paid' ? `${rupees(arrears.paidPaise)} arrears paid`
          : arrears.status === 'entered_by_hr' ? `HR typed ${rupees(arrears.paidPaise)} arrears on the run`
            : arrears.status === 'not_set_up' ? `${rupees(arrears.workedOutPaise)} arrears are owed but not paid: no salary component is flagged Arrears (Salary Components)`
              : 'the revision lowered pay for earlier days; nothing is recovered automatically';
        reasons.push(`Back-dated revision: ${said}, for ${arrears.items.slice(0, 3).map(arrearsItemText).join('; ')}.`);
      }
      if (cur.held) reasons.push(`Pay held since ${cur.held.since} (serving notice): worked out as usual but not paid with this run; it is paid with the final settlement.`);
      if (runs.get(cur.period)!.status === 'draft') reasons.push(`${monthLabel(cur.period)} is a draft run: these figures can still change before it is submitted.`);
      const salaryCause = revisions.length ? 'Salary revision (new CTC)' : templateMoves.length ? 'Salary template change' : prev && cur.monthlyCtcPaise !== prev.monthlyCtcPaise ? 'Monthly CTC changed' : 'Same CTC, earnings worked out differently (template, PF ceiling or days in the month)';

      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- dropping a field
      const { _L: _a, ...nowOut } = now;
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- dropping a field
      const { _L: _b, ...beforeOut } = before ?? ({} as typeof now);
      return {
        data: {
          found: true, name: person.name, userId,
          ...(movedFrom ? { monthNote: `No payslip for ${monthLabel(movedFrom)} yet; this is their latest, ${monthLabel(cur.period)}. Answer for ${monthLabel(cur.period)}.` } : {}),
          thisMonth: { ...nowOut, attendance: attNow },
          ...(await (async () => { const c = slipLines(cur).incomeTaxPaise > 0 ? await typedTaxCheck(ctx, userId, cur) : undefined; return c ? { incomeTaxCheck: c } : {}; })()),
          previousMonth: before ? { ...beforeOut, attendance: attBefore } : null,
          netPayChange: prev ? netPayChange(cur, prev, salaryCause) : null,
          differences: before ? {
            netPay: { before: before.netPay, now: now.netPay, change: delta(now._L.netPayablePaise - before._L.netPayablePaise) },
            gross: { before: before.gross, now: now.gross, change: delta(now._L.grossPaise - before._L.grossPaise) },
            earnings: lineDiffs(now._L.earnings, before._L.earnings),
            deductions: lineDiffs(now._L.deductions, before._L.deductions),
            reimbursements: lineDiffs(now._L.reimbursements, before._L.reimbursements),
            employer: lineDiffs(now._L.employer, before._L.employer),
          } : null,
          reasons,
          salaryRevisionsInWindow: revisions,
          olderPayslips: mine.filter((s) => s.period < (prev?.period ?? want)).map((s) => s.period),
          note: 'Amounts are from the payslips as the run computed them. Earnings show the full-month figure where loss of pay reduced the paid amount.',
        },
        links: [
          { label: `Open ${person.name}'s salary`, userId, tab: 'salary' },
          viewLink(`Open the ${monthLabel(cur.period)} run`, 'payruns', { month: cur.period }),
          { label: `${person.name.split(' ')[0]}'s calendar`, userId, tab: 'calendar' },
        ],
      };
    },
  },
  {
    name: 'payroll_cost_change',
    // Payroll reads take longer than the usual 3 s at Convrse's size (30 Nov 2026: a cost comparison "didn't load").
    timeoutMs: 10000,
    area: 'payroll',
    payroll: true,
    label: (i) => `Payroll cost for ${i.month ?? 'the latest run'} against the month before`,
    description: "Why the company's payroll total moved: this month's run against the previous month's (gross, deductions, net pay, reimbursements, cost to company), split by cause: joiners (on this run only), leavers (on last month's only), loss of pay, salary revisions, one-time amounts and arrears, overtime, expense claims, tax and statutory changes; plus held payouts on this run and claims still waiting (pending, or approved and not yet on a run). Use for 'why is payroll higher this month', 'what changed in payroll cost', 'how much did we pay in October'.",
    input_schema: { type: 'object', properties: { month: { type: 'string', description: 'YYYY-MM. Default: the latest run' } } },
    api: { method: 'GET', path: '/admin/payroll/reports/payroll-summary' },
    async run(ctx, i) {
      const runs = bestByPeriod(await allRuns(ctx.org));
      const periods = [...runs.keys()].sort();
      if (!periods.length) return { data: { note: 'No payroll runs yet.' }, links: [{ label: 'Open payroll runs', view: 'payruns' }] };
      const month = typeof i.month === 'string' && runs.has(i.month) ? i.month : periods[periods.length - 1];
      const prevPeriod = periods.filter((p) => p < month).pop();
      const run = runs.get(month)!;
      const prev = prevPeriod ? runs.get(prevPeriod)! : undefined;
      const [slipsNow, slipsBefore] = await Promise.all([slipsOfRun(ctx.org, run), prev ? slipsOfRun(ctx.org, prev) : Promise.resolve([] as StoredSlip[])]);
      const sum = (slips: StoredSlip[], f: (s: StoredSlip) => number) => slips.reduce((t, s) => t + f(s), 0);
      // Cost as the Payroll Summary report counts it: gross + reimbursements + employer contributions.
      const costOf = (s: StoredSlip) => s.grossPaise + (s.reimbursementsPaise ?? 0) + (s.employer?.totalPaise ?? 0);
      const totals = (slips: StoredSlip[]) => ({
        people: slips.length, grossPaise: sum(slips, (s) => s.grossPaise), deductionsPaise: sum(slips, (s) => s.employeeDeductionsPaise), netPaise: sum(slips, (s) => s.netPayablePaise),
        reimbursementsPaise: sum(slips, (s) => s.reimbursementsPaise ?? 0), employerPaise: sum(slips, (s) => s.employer?.totalPaise ?? 0), costPaise: sum(slips, costOf),
        taxPaise: sum(slips, (s) => slipLines(s).incomeTaxPaise),
      });
      const T = totals(slipsNow), P = totals(slipsBefore);
      const show = (t: ReturnType<typeof totals>) => ({ people: t.people, gross: rupees(t.grossPaise), deductions: rupees(t.deductionsPaise), incomeTax: rupees(t.taxPaise), netPay: rupees(t.netPaise), reimbursements: rupees(t.reimbursementsPaise), employerContributions: rupees(t.employerPaise), costToCompany: rupees(t.costPaise) });

      const beforeBy = new Map(slipsBefore.map((s) => [s.userId, s]));
      const nowBy = new Map(slipsNow.map((s) => [s.userId, s]));
      const heads = new Map((await payHeads().find({ org: ctx.org }, { projection: { _id: 0, code: 1, name: 1, componentType: 1 } }).toArray()).map((h) => [h.code, h]));
      type Cause = { cause: string; costChangePaise: number; netChangePaise: number; people: { userId: string; name: string; cost: string; net: string }[] };
      const list: Cause[] = [];
      const cause = (name: string): Cause => { const c: Cause = { cause: name, costChangePaise: 0, netChangePaise: 0, people: [] }; list.push(c); return c; };
      const joiners = cause('Joiners: on this run, not on last month\'s'), leavers = cause('Leavers: on last month\'s run, not on this');
      const revisions = cause('Salary revisions: monthly CTC changed (full-month earnings before loss of pay)');
      const restructured = cause('Same CTC, earnings worked out differently (e.g. the PF ceiling moved the balancing allowance)');
      const lop = cause('Loss of pay: earnings not paid for unpaid days');
      const oneTime = cause('One-time amounts and arrears (bonus, arrears, advances, holds)');
      const overtime = cause('Overtime');
      const salaryReimb = cause('Salary reimbursements (fuel, internet…)');
      const claims = cause('Expense claims paid with salary');
      const employer = cause('Employer contributions (PF, ESI, LWF, gratuity): cost only');
      const employeeDed = cause('Employee deductions (PF, ESI, PT, LWF, other): net pay only');
      const tax = cause('Income tax withheld: net pay only');
      const add = (c: Cause, s: StoredSlip, costPaise: number, netPaise: number) => {
        if (!costPaise && !netPaise) return;
        c.costChangePaise += costPaise; c.netChangePaise += netPaise;
        c.people.push({ userId: s.userId, name: s.employeeName, cost: delta(costPaise), net: delta(netPaise) });
      };
      /** One person's month split into the parts the causes compare. */
      const parts = (s: StoredSlip) => {
        const L = slipLines(s);
        const amounts = s.inputs?.componentAmounts ?? {};
        const oneEarn = s.earnings.filter((e) => amounts[e.code] !== undefined).reduce((t, e) => t + e.fullPaise, 0);
        const oneDed = s.deductions.filter((d) => amounts[d.key] !== undefined).reduce((t, d) => t + d.amountPaise, 0);
        const claimPaise = L.reimbursements.find((l) => l.code === '__claims')?.paise ?? 0;
        return {
          regular: L.fullGrossPaise - L.overtimePaise - oneEarn, lopLoss: L.lopLossPaise, oneEarn, oneDed, ot: L.overtimePaise,
          salaryReimb: L.reimbursementsPaise - claimPaise, claims: claimPaise, employer: s.employer?.totalPaise ?? 0,
          tax: L.incomeTaxPaise, otherDed: s.employeeDeductionsPaise - L.incomeTaxPaise - oneDed,
        };
      };
      for (const s of slipsNow) {
        const b = beforeBy.get(s.userId);
        if (!b) { add(joiners, s, costOf(s), s.netPayablePaise); continue; }
        const n = parts(s), p = parts(b);
        const d = (k: keyof typeof n) => n[k] - p[k];
        add(s.monthlyCtcPaise !== b.monthlyCtcPaise ? revisions : restructured, s, d('regular'), d('regular'));
        add(lop, s, -d('lopLoss'), -d('lopLoss'));
        add(oneTime, s, d('oneEarn'), d('oneEarn') - d('oneDed'));
        add(overtime, s, d('ot'), d('ot'));
        add(salaryReimb, s, d('salaryReimb'), d('salaryReimb'));
        add(claims, s, d('claims'), d('claims'));
        add(employer, s, d('employer'), 0);
        add(employeeDed, s, 0, -d('otherDed'));
        add(tax, s, 0, -d('tax'));
      }
      for (const b of slipsBefore) if (!nowBy.has(b.userId)) add(leavers, b, -costOf(b), -b.netPayablePaise);
      const causes = list.filter((c) => c.costChangePaise !== 0 || c.netChangePaise !== 0).map((c) => ({
        cause: c.cause, costChange: delta(c.costChangePaise), netPayChange: delta(c.netChangePaise), people: c.people.slice(0, 8),
      }));
      const explained = list.reduce((t, c) => t + c.costChangePaise, 0);
      const explainedNet = list.reduce((t, c) => t + c.netChangePaise, 0);

      // Held payouts on this run, and claims still waiting.
      const held = slipsNow.flatMap((s) => s.deductions.filter((d) => heads.get(d.key)?.componentType === 'hold_amount' && d.amountPaise > 0).map((d) => ({ userId: s.userId, name: s.employeeName, amount: rupees(d.amountPaise) })));
      const ids = (await users().find({ org: ctx.org, ...ACTIVE } as never, { projection: { _id: 0, userId: 1 } }).toArray()).map((u) => u.userId);
      const onRuns = new Set((await payslips().find({ org: ctx.org }, { projection: { 'inputs.reimbursementClaimIds': 1 } }).toArray()).flatMap((s) => s.inputs?.reimbursementClaimIds ?? []));
      // Expense claims only: FBP bills are never paid out, so none is "waiting" for a run.
      const waiting = await reimbursementClaims().find({ userId: { $in: ids }, status: { $in: ['pending', 'approved'] }, ...(await notFbpBillFilter(ctx.org)) }).toArray();
      const pending = waiting.filter((c) => c.status === 'pending');
      const approvedNotOnRun = waiting.filter((c) => c.status === 'approved' && !onRuns.has((c as { _id?: ObjectId })._id?.toHexString() ?? ''));
      const paise = (list: typeof waiting) => list.reduce((t, c) => t + Math.round((c.amount ?? 0) * 100), 0);
      const table = prev ? listTable(`What moved payroll cost, ${monthLabel(month)} against ${monthLabel(prev.period)}`, causes, [
        ['Cause', (c) => c.cause], ['Cost change', (c) => c.costChange], ['Net pay change', (c) => c.netPayChange], ['People', (c) => list.find((x) => x.cause === c.cause)?.people.length ?? c.people.length],
      ], viewLink('Payroll Reports', 'payrollreports')) : undefined;

      return {
        ...(table ? { tables: [table] } : {}),
        data: {
          ...(table ? { shownToHr: 'HR sees each cause with its cost and net pay change in the table under your answer: explain the biggest ones in a sentence or two, and do not list every cause again.' } : {}),
          month: monthLabel(month), runStatus: STATUS_LABEL[run.status] ?? run.status,
          previousMonth: prev ? monthLabel(prev.period) : null, previousRunStatus: prev ? STATUS_LABEL[prev.status] ?? prev.status : null,
          thisMonth: show(T),
          previousMonthTotals: prev ? show(P) : null,
          change: prev ? {
            costToCompany: `${delta(T.costPaise - P.costPaise)} (${pct(T.costPaise - P.costPaise, P.costPaise)}%)`,
            netPay: `${delta(T.netPaise - P.netPaise)} (${pct(T.netPaise - P.netPaise, P.netPaise)}%)`,
            gross: delta(T.grossPaise - P.grossPaise), incomeTax: delta(T.taxPaise - P.taxPaise), reimbursements: delta(T.reimbursementsPaise - P.reimbursementsPaise),
          } : null,
          causes,
          unexplained: prev ? { cost: delta(T.costPaise - P.costPaise - explained), netPay: delta(T.netPaise - P.netPaise - explainedNet) } : null,
          heldPayouts: held,
          claimsWaiting: { pending: pending.length, pendingAmount: rupees(paise(pending)), approvedNotYetOnARun: approvedNotOnRun.length, approvedAmount: rupees(paise(approvedNotOnRun)) },
          note: prev ? 'Cost to company = gross + reimbursements + employer contributions, as the Payroll Summary report counts it. Each cause shows what it changed in cost and in net pay; together they make up the whole change, so "unexplained" should be ₹0.' : 'Only one run so far, so there is nothing to compare with.',
        },
        links: [viewLink(`Open the ${monthLabel(month)} run`, 'payruns', { month }), { label: 'Open the payroll summary', view: 'payrollreports' }, { label: 'Open reimbursements', view: 'reimbursements' }],
      };
    },
  },
);

