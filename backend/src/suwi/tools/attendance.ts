// Attendance: who was late, absent, on leave or missed punches, from the same
// report the Attendance page shows (so the numbers always agree with it).
// Lates are also clustered by weekday, and every count comes with the days
// behind it so an answer can link to them.
import { attendanceReport, employeeCalendar } from '../../services/attendance-report.service';
import { defineTools, inTeam, listTable, num, shortRange, str, SuwiLink, SuwiTable, viewLink } from '../tools';
import { addDays, rangeOf, weekdayOf } from './team';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const emptyWeek = () => Object.fromEntries(WEEKDAYS.map((d) => [d, 0])) as Record<string, number>;

/**
 * Punches a device recorded but has not sent yet are not in Sowaka's data:
 * the biometric import only carries a day once the device has synced, and a
 * record has no "waiting on device" flag. So a missed punch cannot be told
 * apart from one still on an offline device; the answer says so rather than
 * guessing.
 */
const DEVICE_SYNC_NOTE = 'Punches still on an offline device are not in the data (an imported row only exists once the device has synced), so missed punches cannot be separated from punches waiting on a device sync. Check the device if several people on one biometric shift miss the same day.';

type Count = { present: number; halfDay: number; late: number; early: number; missed: number; absent: number; leave: number; unpaidLeave: number; notPunchedInYet: number; lateDays: string[]; earlyDays: string[]; missedDays: string[]; absentDays: string[]; lateByWeekday: Record<string, number> };
const empty = (): Count => ({ present: 0, halfDay: 0, late: 0, early: 0, missed: 0, absent: 0, leave: 0, unpaidLeave: 0, notPunchedInYet: 0, lateDays: [], earlyDays: [], missedDays: [], absentDays: [], lateByWeekday: emptyWeek() });

/** Per-person counts and the days behind them, from the org report's rows. */
export function countReport(days: Awaited<ReturnType<typeof attendanceReport>>['days'], keepDays = 8, today?: string) {
  const per = new Map<string, Count>();
  const push = (list: string[], d: string) => { if (list.length < keepDays) list.push(d); };
  for (const [uid, date, status, late, punchIn, punchOut, , , early] of days) {
    const p = per.get(uid) ?? empty();
    // Today isn't over: a working day with no punch yet is not an absence.
    if (today && date === today && status === 'absent' && !punchIn && !punchOut) p.notPunchedInYet++;
    else if (status === 'present') p.present++; else if (status === 'half_day') p.halfDay++; else if (status === 'missed_punch') { p.missed++; push(p.missedDays, date); } else if (status === 'absent') { p.absent++; push(p.absentDays, date); } else if (status === 'on_leave') p.leave++; else if (status === 'unpaid_leave') p.unpaidLeave++;
    // A single-punch day is already a missed punch; it is not also late or early (the same rule payroll uses).
    if (status !== 'missed_punch' && late > 0) { p.late++; push(p.lateDays, date); p.lateByWeekday[weekdayOf(date)]++; }
    if (status !== 'missed_punch' && early > 0) { p.early++; push(p.earlyDays, date); }
    per.set(uid, p);
  }
  return per;
}

const istTime = (iso: string | null) => (iso ? new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(11, 16) : null);
const LIST_MAX = 60;

/** Who is on leave, absent, late, missed a punch or not in yet on one day, by name. */
function dayLists(r: Awaited<ReturnType<typeof attendanceReport>>, date: string, today: string, keep: (userId: string) => boolean) {
  const half = new Set(r.halfDayLeave);
  const who = (uid: string) => ({ name: r.people[uid]?.name ?? uid, userId: uid });
  const onLeave: { name: string; userId: string; type: string; part: 'half' | 'full'; paid: boolean }[] = [];
  const absent: { name: string; userId: string }[] = [];
  const late: { name: string; userId: string; minutes: number; in: string | null }[] = [];
  const missedPunch: { name: string; userId: string; in: string | null; out: string | null }[] = [];
  const notPunchedInYet: { name: string; userId: string }[] = [];
  const stillOnShift: { name: string; userId: string; in: string | null }[] = [];
  for (const d of r.days) {
    const [uid, on, status, lateBy, punchIn, punchOut, leaveType] = d;
    if (on !== date || !keep(uid)) continue;
    const running = d[9] === 1;
    if (status === 'on_leave' || status === 'unpaid_leave') onLeave.push({ ...who(uid), type: leaveType ?? 'Leave', part: half.has(`${uid}|${on}`) ? 'half' : 'full', paid: status === 'on_leave' });
    else if (status === 'absent' && !punchIn && !punchOut && (running || on === today)) notPunchedInYet.push(who(uid));
    else if (status === 'absent') absent.push(who(uid));
    else if (status === 'missed_punch' && running) stillOnShift.push({ ...who(uid), in: istTime(punchIn) });
    else if (status === 'missed_punch') missedPunch.push({ ...who(uid), in: istTime(punchIn), out: istTime(punchOut) });
    if (status !== 'missed_punch' && lateBy > 0) late.push({ ...who(uid), minutes: lateBy, in: istTime(punchIn) });
  }
  late.sort((a, b) => b.minutes - a.minutes);
  const cap = <T>(list: T[]) => (list.length > LIST_MAX ? list.slice(0, LIST_MAX) : list);
  return {
    date,
    counts: { onLeave: onLeave.length, absent: absent.length, late: late.length, missedPunch: missedPunch.length, notPunchedInYet: notPunchedInYet.length, stillOnShift: stillOnShift.length },
    onLeave: cap(onLeave), absent: cap(absent), late: cap(late), missedPunch: cap(missedPunch), notPunchedInYet: cap(notPunchedInYet), stillOnShift: cap(stillOnShift),
    ...(Object.values({ onLeave, absent, late, missedPunch, notPunchedInYet, stillOnShift }).some((l) => l.length > LIST_MAX) ? { cut: `Lists show the first ${LIST_MAX}; counts are complete.` } : {}),
  };
}

export type DayCategory = 'onLeave' | 'absent' | 'late' | 'missedPunch' | 'notPunchedInYet';
const DAY_TITLE: Record<DayCategory, string> = { onLeave: 'On leave', absent: 'Absent', late: 'Late', missedPunch: 'Missed a punch', notPunchedInYet: 'Not punched in yet' };

/** The company calendar's metric for each day list (CompanyCalendar.tsx); absent / not in yet have none. */
const DAY_METRIC: Partial<Record<DayCategory, string>> = { onLeave: 'leave', late: 'late', missedPunch: 'missed' };
/** Where one day's list is on the dashboard: the company calendar on that day (and metric), else the attendance report. */
export function dayReport(date: string, c: DayCategory, dept?: string): SuwiLink {
  const metric = DAY_METRIC[c];
  return metric ? viewLink('Company calendar', 'companycalendar', { date, dept, status: metric }) : viewLink('Attendance report', 'attendancereport', { from: date, to: date, dept });
}

/** One day's lists as the panel's tables, one per non-empty category (only `want`'s when given), each with its page. */
export function dayTables(day: ReturnType<typeof dayLists>, want?: DayCategory[], dept?: string) {
  const pick = (c: DayCategory) => !want || want.includes(c);
  const out: SuwiTable[] = [];
  const add = (c: DayCategory, columns: string[], rows: (string | number)[][]) => { if (pick(c) && rows.length) out.push({ title: `${DAY_TITLE[c]} · ${day.date} (${day.counts[c]})`, columns, rows, report: dayReport(day.date, c, dept) }); };
  add('onLeave', ['Who', 'Leave', 'Part'], day.onLeave.map((p) => [p.name, `${p.type}${p.paid ? '' : ' (unpaid)'}`, p.part === 'half' ? 'Half day' : 'Full day']));
  add('absent', ['Who'], day.absent.map((p) => [p.name]));
  add('late', ['Who', 'Late by', 'In at'], day.late.map((p) => [p.name, `${p.minutes} min`, p.in ?? '']));
  add('missedPunch', ['Who', 'In', 'Out'], day.missedPunch.map((p) => [p.name, p.in ?? '—', p.out ?? '—']));
  add('notPunchedInYet', ['Who'], day.notPunchedInYet.map((p) => [p.name]));
  return out;
}
export { dayLists };

/** The company calendar's view for a status asked about (CompanyCalendar.tsx metrics). */
const CALENDAR_METRIC: Record<string, string> = { late: 'late', early: 'early', half_day: 'half', missed_punch: 'missed', on_leave: 'leave', unpaid_leave: 'leave', present: 'present' };

/**
 * Buttons that open the Attendance report on the same dates (and department, when the rows are all in
 * one), and for one day the company calendar on that day. The report's department filter takes the
 * exact name, so a partial "sales" only goes through when it names one department.
 */
function reportLinks(from: string, to: string, departments: string[], asked: string, status: string): SuwiLink[] {
  const named = asked ? [...new Set(departments.filter(Boolean))] : [];
  const dept = named.length === 1 ? named[0] : undefined;
  const links = [viewLink(`Attendance report, ${shortRange(from, to)}`, 'attendancereport', { from, to, dept })];
  if (from === to) links.push(viewLink(`Company calendar, ${shortRange(from, to)}`, 'companycalendar', { date: from, dept, status: CALENDAR_METRIC[status] }));
  return links;
}

defineTools(
  {
    name: 'attendance_summary',
    area: 'attendance',
    label: (i) => `Attendance ${i.from ?? 'from the 1st'} to ${i.to ?? 'today'}`,
    description: 'Attendance for the company, a department or a team over a date range (default: this month to today); for ONE named person use person_attendance; for a month\'s summary to share ("summary of attendance last month", "for the CEO / management") use attendance_brief. For ONE day (from = to, e.g. today) the answer has `day`: the names of who is on leave (type, half or full day, paid or unpaid), absent, late (minutes, punch-in time), missed a punch, and not punched in yet. That one call answers "who is on leave / absent / late / not in today"; approved leave is here, not in pending_requests (which is only requests waiting for a decision). For a longer range: per person days present, half days, late arrivals (with the days and a count per weekday), early exits, missed punches, absences, leave, leave without pay (unpaidLeave); optionally only people with at least N lates / absences / missed punches / early exits, or one department or manager. Use for "who was late 3+ times", "missed punches this week", "which weekday are people late most". Today is not over: a working day today with no punch yet is notPunchedInYet, not absent.',
    input_schema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string', description: 'YYYY-MM-DD' },
        minLate: { type: 'number' }, minAbsent: { type: 'number' }, minMissed: { type: 'number' }, minEarly: { type: 'number' },
        department: { type: 'string' }, manager: { type: 'string', description: "Manager's name: everyone under them (direct and indirect)" },
        status: { type: 'string', enum: ['absent', 'on_leave', 'unpaid_leave', 'missed_punch', 'half_day', 'present', 'late', 'early'], description: 'Only people with this on at least one day' },
        limit: { type: 'number' },
      },
    },
    api: { method: 'GET', path: '/admin/reports/attendance' },
    async run(ctx, i) {
      const { from, to } = rangeOf(i, ctx.today);
      // A day still to come has no attendance (1 Dec 2026: "aur kal kitne the?" read as tomorrow listed 59 "not punched in").
      if (from > ctx.today) return { data: { from, to, future: `${from} has not happened yet (today is ${ctx.today}), so there is no attendance for it. Who is on leave then is leave_on_dates. If they meant yesterday ("kal ... tha/the"), ask again for that day.` } };
      const r = await attendanceReport(ctx.userId, { from, to });
      const per = countReport(r.days, 8, ctx.today);
      const dep = str(i.department).toLowerCase();
      const mgr = str(i.manager).toLowerCase();
      // "Under X" (30 Nov 2026): X found like everywhere else (a misspelling too) and their whole team, not a name match on
      // each row's direct manager. Unknown name: the plain match as before.
      const team = mgr ? await (await import('./people')).teamFilter(ctx, i.manager) : null;
      const inTeam = (uid: string, managerName: string) => (team ? team.ids.has(uid) : managerName.toLowerCase().includes(mgr));
      const want = str(i.status);
      let rows = [...per.entries()].map(([userId, c]) => ({ userId, name: r.people[userId]?.name ?? userId, department: r.people[userId]?.department ?? '', manager: r.people[userId]?.manager ?? '', shift: r.people[userId]?.template ?? 'Default', punchFormat: r.people[userId]?.punchFormat ?? '', ...c }));
      if (dep) rows = rows.filter((x) => x.department.toLowerCase().includes(dep));
      if (mgr) rows = rows.filter((x) => inTeam(x.userId, x.manager));
      rows = rows.filter((x) => x.late >= num(i.minLate, 0) && x.absent >= num(i.minAbsent, 0) && x.missed >= num(i.minMissed, 0) && x.early >= num(i.minEarly, 0));
      if (want) rows = rows.filter((x) => (want === 'absent' ? x.absent : want === 'on_leave' ? x.leave : want === 'unpaid_leave' ? x.unpaidLeave : want === 'missed_punch' ? x.missed : want === 'half_day' ? x.halfDay : want === 'late' ? x.late : want === 'early' ? x.early : x.present) > 0);
      rows.sort((a, b) => b.late - a.late || b.absent - a.absent || b.missed - a.missed || b.early - a.early);
      // Lates across everyone matching, per weekday, so "Monday lates" has a number.
      const lateByWeekday = emptyWeek();
      for (const x of rows) for (const d of WEEKDAYS) lateByWeekday[d] += x.lateByWeekday[d];
      const limit = num(i.limit, 25, 1, 300);
      // One day: the names behind each count, so "who is on leave today" needs no second call.
      const oneDay = from === to;
      const filtered = Boolean(want || num(i.minLate, 0) || num(i.minAbsent, 0) || num(i.minMissed, 0) || num(i.minEarly, 0));
      const day = oneDay ? dayLists(r, from, ctx.today, (uid) => {
        const p = r.people[uid];
        return (!dep || (p?.department ?? '').toLowerCase().includes(dep)) && (!mgr || inTeam(uid, p?.manager ?? ''));
      }) : undefined;
      const links = reportLinks(from, to, rows.map((x) => x.department), dep, want);
      // The report's department filter, when the rows are all in the one department asked about.
      const dept = (links[0].param ?? '').match(/(?:^|&)dept=([^&]*)/)?.[1];
      const perPerson = oneDay && !filtered ? undefined : listTable(`Attendance · ${shortRange(from, to)} (${rows.length})`, rows.slice(0, 300), [
        ['Who', (x) => x.name], ['Department', (x) => x.department || '—'], ['Late', (x) => x.late], ['Early exits', (x) => x.early], ['Missed punches', (x) => x.missed], ['Absent', (x) => x.absent],
      ], viewLink('Attendance report', 'attendancereport', { from, to, dept: dept ? decodeURIComponent(dept) : undefined }));
      const tables = [...(day ? dayTables(day, undefined, dept ? decodeURIComponent(dept) : undefined) : []), ...(perPerson ? [perPerson] : [])];
      return {
        ...(tables.length ? { tables } : {}),
        ...(to >= ctx.today ? { live: true } : {}),
        data: {
          from, to, peopleInReport: Object.keys(r.people).length, matching: rows.length,
          ...(team ? { scope: `Only everyone under ${team.lead} (${team.ids.size} people); the lists below are already narrowed to them` } : {}),
          ...(day ? { day } : {}),
          lateByWeekday,
          totals: { late: rows.reduce((t, x) => t + x.late, 0), early: rows.reduce((t, x) => t + x.early, 0), missedPunches: rows.reduce((t, x) => t + x.missed, 0), absent: rows.reduce((t, x) => t + x.absent, 0), ...(to >= ctx.today ? { notPunchedInYetToday: rows.reduce((t, x) => t + x.notPunchedInYet, 0) } : {}) },
          // For one day the lists above say it all; per-person rows only when a filter asks for them.
          ...(oneDay && !filtered ? {} : { rows: rows.slice(0, limit) }),
          note: `Working days only; weekly offs and holidays follow each person's shift and location. Day lists hold up to 8 dates each.${to >= ctx.today ? ' Today is not over: someone with no punch yet today is counted as notPunchedInYet, not absent.' : ''} ${DEVICE_SYNC_NOTE}`,
        },
        links,
      };
    },
  },
  {
    name: 'person_attendance',
    area: 'attendance',
    label: (i) => `${i.name ?? 'Their'} calendar for ${i.month ?? 'this month'}`,
    description: "ONE person's attendance for a month (their LOP / absent days, half days, lates, missed punches, leave days) — use this, not attendance_summary or payroll_report, for one named person. Day by day: each day's mark (present, half day, late, early, missed punch and what it counts as, absent, leave, leave without pay, weekly off, holiday, HR's marks). Give their name, employee ID or userId.",
    input_schema: { type: 'object', properties: { userId: { type: 'string' }, name: { type: 'string', description: 'Their name, for the label' }, month: { type: 'string', description: 'YYYY-MM' } }, required: ['userId'] },
    api: { method: 'GET', path: '/admin/employees/x/calendar' },
    async run(ctx, i) {
      const month = typeof i.month === 'string' && /^\d{4}-\d{2}$/.test(i.month) ? i.month : ctx.today.slice(0, 7);
      // The calendar service reads anyone in the company; the dashboard's route checks a manager's team first.
      await inTeam(ctx, str(i.userId));
      const cal = await employeeCalendar(ctx.userId, str(i.userId), month);
      const lateDays = cal.days.filter((d) => d.lateByMinutes > 0).map((d) => `${d.date} (${weekdayOf(d.date)}, ${d.lateByMinutes} min)`);
      const earlyDays = cal.days.filter((d) => d.earlyByMinutes > 0).map((d) => `${d.date} (${d.earlyByMinutes} min)`);
      const missedDays = cal.days.filter((d) => d.status === 'missed_punch').map((d) => `${d.date}: ${d.label}, counts as ${d.countsAs ?? '?'}`);
      return { data: { ...cal, lateDays, earlyDays, missedDays, note: DEVICE_SYNC_NOTE }, links: [{ label: `Open ${str(i.name) || 'their'} calendar`, userId: str(i.userId), tab: 'calendar' }] };
    },
  },
);
export { addDays, DEVICE_SYNC_NOTE };
