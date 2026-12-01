// A month's attendance as a brief to send on (1 Dec 2026, owner: "give me a summary of attendance last month to send
// to the CEO" got raw totals, 648 lates and 376 absences, with no rates, no comparison and no departments). Rates
// over the days people were due to work, the change against the month before, and each department, from the same
// attendance report the dashboard's Attendance report reads. Numbers only: it never judges anyone.
import { attendanceReport } from '../../services/attendance-report.service';
import { defineTools, listTable, str, viewLink } from '../tools';
import { countReport } from './attendance';
import { monthLabel } from './payroll-common';

type Totals = { people: number; due: number; atWork: number; absent: number; leave: number; late: number; early: number; missed: number };

const zero = (): Totals => ({ people: 0, due: 0, atWork: 0, absent: 0, leave: 0, late: 0, early: 0, missed: 0 });
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);
const pts = (now: number, before: number) => {
  const d = Math.round((now - before) * 10) / 10;
  return `${d > 0 ? '+' : ''}${d} pts`;
};
const lastDay = (period: string) => {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
const prevPeriod = (period: string) => {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
};

async function monthTotals(viewer: string, period: string, today: string, keep: (dept: string) => boolean) {
  const to = lastDay(period) < today ? lastDay(period) : today;
  const r = await attendanceReport(viewer, { from: `${period}-01`, to });
  const per = countReport(r.days, 0, today);
  const all = zero();
  const byDept = new Map<string, Totals>();
  const lateWd: Record<string, number> = {};
  for (const [uid, c] of per) {
    const dept = String(r.people[uid]?.department ?? '').trim() || 'No department';
    if (!keep(dept)) continue;
    const due = c.present + c.halfDay + c.missed + c.absent + c.leave + c.unpaidLeave;
    if (due === 0) continue;
    const t = byDept.get(dept) ?? zero();
    for (const x of [all, t]) {
      x.people++;
      x.due += due;
      x.atWork += c.present + c.missed + c.halfDay * 0.5;
      x.absent += c.absent + c.halfDay * 0.5;
      x.leave += c.leave + c.unpaidLeave;
      x.late += c.late;
      x.early += c.early;
      x.missed += c.missed;
    }
    byDept.set(dept, t);
    for (const [w, n] of Object.entries(c.lateByWeekday ?? {})) lateWd[w] = (lateWd[w] ?? 0) + Number(n);
  }
  return { all, byDept, to, lateWd };
}

defineTools({
  name: 'attendance_brief',
  area: 'attendance',
  timeoutMs: 10000,
  label: (i) => `Attendance brief${i.month ? ` for ${str(i.month)}` : ', last month'}`,
  description: 'A month\'s attendance as a short brief to share (for "summary of attendance last month", "attendance report for the CEO / management / leadership", "how was attendance in November"): attendance rate, absence and late rates, leave days, missed punches, each against the month before, and a table by department. Default: last month. Optional department.',
  input_schema: {
    type: 'object',
    properties: { month: { type: 'string', description: 'YYYY-MM, default last month' }, department: { type: 'string' } },
  },
  api: { method: 'GET', path: '/admin/reports/attendance' },
  async run(ctx, i) {
    const today = ctx.today;
    const month = /^\d{4}-\d{2}$/.test(str(i.month)) ? str(i.month) : prevPeriod(today.slice(0, 7));
    const before = prevPeriod(month);
    const dep = str(i.department).toLowerCase();
    const keep = (d: string) => !dep || d.toLowerCase().includes(dep);
    const [now, then] = await Promise.all([monthTotals(ctx.userId, month, today, keep), monthTotals(ctx.userId, before, today, keep)]);
    const rate = (t: Totals) => ({
      attendance: pct(t.atWork, t.due), absence: pct(t.absent, t.due), late: pct(t.late, t.atWork), leaveDays: t.leave, missedPunches: t.missed, earlyExits: t.early,
    });
    const a = rate(now.all), b = rate(then.all);
    const depts = [...now.byDept.entries()].map(([name, t]) => ({ name, people: t.people, ...rate(t), absentDays: t.absent, lateArrivals: t.late }))
      .sort((x, y) => y.people - x.people);
    const report = viewLink('Attendance report', 'attendancereport', { from: `${month}-01`, to: now.to });
    return {
      data: {
        month: monthLabel(month), comparedWith: monthLabel(before), people: now.all.people,
        headline: {
          attendanceRate: `${a.attendance}% (${pts(a.attendance, b.attendance)} on ${monthLabel(before)})`,
          absenceRate: `${a.absence}% of working days, ${now.all.absent} days (${pts(a.absence, b.absence)})`,
          lateArrivals: `${now.all.late}, ${a.late}% of days at work (${pts(a.late, b.late)})`,
          leaveDays: `${now.all.leave} (${now.all.leave - then.all.leave >= 0 ? '+' : ''}${now.all.leave - then.all.leave} on ${monthLabel(before)})`,
          missedPunches: `${now.all.missed} (${now.all.missed - then.all.missed >= 0 ? '+' : ''}${now.all.missed - then.all.missed})`,
        },
        mostLateOn: Object.entries(now.lateWd).sort((x, y) => y[1] - x[1]).slice(0, 2).map(([d, n]) => `${d} (${n})`),
        lowestAttendance: depts.filter((d) => d.people >= 3).sort((x, y) => x.attendance - y.attendance).slice(0, 3).map((d) => `${d.name} ${d.attendance}%`),
        answerScope: 'Write it ready to send, in this shape (the owner\'s model answer, 1 Dec 2026), with this month\'s own numbers: "### Attendance summary · November 2026" / "Attendance was 83.5% across 236 people, down 10 points from October (93.5%), mainly because leave rose." / bullets: "Leave: 391 days, up from 112." "Absences: 376.5 days, 8.1% of working days (4.3% in October)." "Late arrivals: 648, 16.7% of days at work (11.8%); most on Thursdays and Mondays." "Missed punches: 28 (4); early exits 219 (60)." / then one short paragraph "By department:" naming the largest team\'s figure, the lowest departments, and that very small teams with low figures are worth checking for missed punch-ins before reading them as absence. Say what drove the change only from these numbers. The department table is under the answer. No caveats.',
      },
      tables: depts.length ? [listTable(`Attendance by department · ${monthLabel(month)}`, depts, [
        ['Department', (d) => d.name], ['People', (d) => d.people], ['Attendance', (d) => `${d.attendance}%`], ['Absent days', (d) => d.absentDays], ['Late arrivals', (d) => d.lateArrivals], ['Leave days', (d) => d.leaveDays],
      ], report)!] : [],
      links: [report],
    };
  },
});
