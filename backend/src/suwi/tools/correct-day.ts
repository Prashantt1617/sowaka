// Correcting one day of one person's attendance: HR's mark on the calendar
// (the same override the dashboard's calendar sets), prepared as a card that
// shows the day's current mark, the new one, the effect in paid days, and the
// rule that a mark only reaches the current month (or a month whose payroll
// run is still open). Undo clears the mark, or puts back the one it replaced.
import { attendanceOverrides, paidDaysTemplates, salaryStructures, users } from '../../config/db';
import { HR_DAY_STATUSES, HrDayStatus } from '../../models/attendance.model';
import { clearAttendanceOverride, currentMonthIst, markRules, setAttendanceOverride } from '../../services/attendance-override.service';
import { payrollPeriodHolding } from '../../services/payroll-inputs.service';
import { CalendarDay, employeeCalendar, employeeDayStatuses } from '../../services/attendance-report.service';
import { leaveTypeRulesFor, policyForUser, shiftPolicyViewOf } from '../../services/shift.service';
import { defineTools, str } from '../tools';
import { defineExecutor, propose } from '../proposals';
import { isDate, niceDate } from './team';
import { monthName } from './payroll-actions';

const lopDays = (n: number) => `${n === 0.5 ? '½' : n} day${n === 1 || n === 0.5 ? '' : 's'}`;

export const LABEL: Record<string, string> = { present: 'Present', half_day: 'Half day', absent: 'Absent', on_leave: 'On leave', unpaid_leave: 'Leave without pay', week_off: 'Week off', holiday: 'Holiday', missed_punch: 'Missed punch', upcoming: 'Upcoming' };

/** Paid days a graded day costs: an absence a day, a half day half, a missed punch whatever the shift says, leave without pay its days. */
export function lopOf(day: Pick<CalendarDay, 'status' | 'countsAs'> & { halfDay?: boolean }): number {
  if (day.status === 'absent') return 1;
  if (day.status === 'unpaid_leave') return day.halfDay ? 0.5 : 1;
  if (day.status === 'half_day') return 0.5;
  if (day.status === 'missed_punch') return day.countsAs === 'Absent' ? 1 : day.countsAs === 'Half Day' ? 0.5 : 0;
  return 0;
}
/** An ISO instant as India wall-clock HH:MM. */
const ist = (iso: string) => new Date(Date.parse(iso) + 5.5 * 3_600_000).toISOString().slice(11, 16);
export const lopOfMark = (s: HrDayStatus) => (s === 'absent' ? 1 : s === 'half_day' ? 0.5 : 0);
const describe = (day: CalendarDay) => `${LABEL[day.status] ?? day.status}${day.label ? ` (${day.label}${day.status === 'missed_punch' && day.countsAs ? `, counts as ${day.countsAs}` : ''})` : ''}${day.hr ? ', marked by HR' : ''}`;

/** Why a day of an earlier month may be marked: its run is still open, or the company lets HR correct earlier days. */
export const earlierMonthNote = (M: string, pastDays: boolean) => (pastDays
  ? `${M} is an earlier month, which HR may still correct here; a payroll run for it that is still open picks up the change when it is recalculated.`
  : `${M} is an earlier month, allowed because its payroll run is still open; the run picks up the change when it is recalculated.`);

/** The same month rule the calendar applies, checked up front so a card never promises what Confirm would refuse. */
export async function markableMonth(org: string, date: string, byUserId: string) {
  // The calendar's own rule, so a company paying 26th to 25th can mark 26–31 Oct in the open November run
  // (25 Nov 2026, Convrse: "mark everyone present from 26 Oct" was refused as "October is submitted").
  const { refused, pastDays } = await markRules(org, [date], byUserId);
  const why = refused.get(date);
  if (why) throw new Error(why);
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const [held, now] = await Promise.all([payrollPeriodHolding(org, date), payrollPeriodHolding(org, today)]);
  const key = (r?: { year: number; month: number }) => (r ? `${r.year}-${String(r.month).padStart(2, '0')}` : undefined);
  const month = key(held) ?? date.slice(0, 7);
  const thisMonth = key(now) ?? currentMonthIst();
  return { month, thisMonth, openRun: month < thisMonth, pastDays, M: monthName(month) };
}

defineTools(
  {
    name: 'prepare_correct_day',
    area: 'attendance',
    acts: true,
    label: (i) => `Prepared: mark ${i.name ?? 'their'} ${i.date} as ${i.status}`,
    description: "ONE person only (for two or more people, or a group such as everyone present on a day, use prepare_bulk_mark_day: one call for all of them). Prepare correcting one day of a person's attendance with HR's mark (present, half_day, absent, on_leave, week_off, holiday), the same as tapping the day on their calendar. Changes nothing: the card shows the day's current mark, the new mark, the effect in paid days, and that a mark only reaches the current month (or a month whose payroll run is still open). Needs their userId and the date.",
    input_schema: { type: 'object', properties: { userId: { type: 'string' }, name: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD' }, status: { type: 'string', enum: HR_DAY_STATUSES }, note: { type: 'string', description: 'Why, in a few words (shown on the calendar)' }, leaveType: { type: 'string', description: 'For on_leave: which of their leave types the day comes out of (key or name, e.g. casual, sick, or their leave without pay type). The day is taken from that balance.' } }, required: ['userId', 'date', 'status'] },
    api: { method: 'PUT', path: '/admin/employees/x/calendar/x' },
    async run(ctx, i) {
      const userId = str(i.userId);
      const date = str(i.date);
      const status = str(i.status) as HrDayStatus;
      if (!isDate(date)) throw new Error('The date must be YYYY-MM-DD');
      if (!HR_DAY_STATUSES.includes(status)) throw new Error(`Mark the day as one of: ${HR_DAY_STATUSES.join(', ')}`);
      if (userId === ctx.userId) throw new Error('You cannot mark your own attendance; another admin has to');
      if (date > ctx.today) throw new Error(`${niceDate(date)} has not happened yet`);
      const person = await users().findOne({ org: ctx.org, userId }, { projection: { _id: 0, name: 1 } });
      if (!person) throw new Error('That person is not in this company');
      const { month, thisMonth, openRun, pastDays, M } = await markableMonth(ctx.org, date, ctx.userId);

      // "On leave" takes a day from a leave type (24 Nov 2026): which one, unless an approved leave already covers the day.
      const leaveRules = status === 'on_leave' ? await leaveTypeRulesFor(userId) : [];
      const leaveRule = status === 'on_leave' ? leaveRules.find((r) => r.key === str(i.leaveType) || r.name.toLowerCase() === str(i.leaveType).toLowerCase()) : undefined;
      const cal = await employeeCalendar(ctx.userId, userId, month);
      const day = cal.days.find((d) => d.date === date);
      if (!day) throw new Error('That day is not on their calendar');
      const alreadyOnLeave = day.status === 'on_leave' || day.status === 'unpaid_leave';
      if (status === 'on_leave' && !leaveRule && !(alreadyOnLeave && !day.hr)) throw new Error(`Say which leave the day comes out of: ${leaveRules.map((r) => r.name).join(', ')}`);
      const before = lopOf(day.hr ? { status: day.hr.previousStatus, countsAs: day.countsAs } : day);
      const currentLop = day.hr ? lopOfMark(day.status as HrDayStatus) : before;
      const after = status === 'on_leave' && leaveRule?.unpaid ? 1 : lopOfMark(status);
      const delta = Math.round((currentLop - after) * 2) / 2; // paid days gained
      const [y, m] = month.split('-').map(Number);
      const base = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const structure = await salaryStructures().findOne({ org: ctx.org, userId }, { projection: { _id: 0, paidDaysTemplateCode: 1 } });
      const pdt = structure ? await paidDaysTemplates().findOne(structure.paidDaysTemplateCode ? { org: ctx.org, code: structure.paidDaysTemplateCode } : { org: ctx.org, isDefault: true }) : null;
      const allPaid = pdt?.allDaysPaid === true;
      // Leave without pay is docked even on a template that pays every day.
      const unpaidLeaveLop = !day.hr && day.status === 'unpaid_leave' ? lopOf(day) : 0;
      const existing = await attendanceOverrides().findOne({ org: ctx.org, userId, workDate: date }, { projection: { _id: 0 } });
      if (existing?.status === status && (existing.note ?? '') === str(i.note)) return { data: { nothingToDo: true, message: `${date} is already marked ${LABEL[status]} by HR.` } };
      const policy = shiftPolicyViewOf(await policyForUser(userId, date));
      const first = person.name.split(' ')[0];
      const payLine = allPaid
        ? unpaidLeaveLop > 0
          ? `+${unpaidLeaveLop} paid day${unpaidLeaveLop === 1 ? '' : 's'} for ${M}: it was leave without pay, which payroll docks even though ${first}'s paid-days template (${pdt!.name}) pays every other day.`
          : `No pay effect: ${first}'s paid-days template (${pdt!.name}) pays every day of the month, so the calendar is not read by payroll.`
        : delta === 0
          ? `No change in paid days: ${LABEL[day.status]} and ${LABEL[status]} cost the same (${lopDays(after)} of loss of pay, out of ${base} days in ${M}).`
          : `${delta > 0 ? `+${delta}` : delta} paid day${Math.abs(delta) === 1 ? '' : 's'} for ${M} (out of ${base}): it was ${lopDays(currentLop)} of loss of pay; it becomes ${after}.`;
      const title = `Mark ${first}'s ${niceDate(date)} as ${LABEL[status]}`;
      const proposalId = await propose(ctx, {
        kind: 'correct_day', area: 'attendance', title,
        summary: `${niceDate(date)} is ${describe(day)}; it becomes ${LABEL[status]}${str(i.note) ? ` ("${str(i.note)}")` : ''}. ${payLine}`,
        lines: [
          { text: `Now: ${describe(day)}${day.punchIn ? `, in ${ist(day.punchIn)}` : ''}${day.punchOut ? `, out ${ist(day.punchOut)}` : ''}${day.lateByMinutes ? `, late by ${day.lateByMinutes} min` : ''}.`, why: `Graded by ${cal.shift} (${cal.window}, ${cal.punchFormat}). HR's mark replaces the graded day everywhere: the report, the calendar, payroll and the app.` },
          { text: `New: ${LABEL[status]}${leaveRule ? ` (${leaveRule.name}${leaveRule.unpaid ? ', unpaid' : ', one day taken from that balance'})` : ''}, marked by ${ctx.user.name}${str(i.note) ? ` with the note "${str(i.note)}"` : ''}.` },
          { text: payLine, why: 'Loss of pay = calendar absences + ½ per half day (+ missed punches as the shift counts them), on top of the rules in their paid-days template; the base is the days in the month.', tone: allPaid || delta >= 0 ? 'info' : 'warn' },
          { text: openRun ? earlierMonthNote(M, pastDays) : `Only the current month can be marked (${monthName(thisMonth)}); after ${M}'s payroll is submitted, this day can no longer be changed.`, why: 'A mark moves pay, so it can only land where pay has not been settled.' },
          { text: `Their app shows ${niceDate(date)} as ${LABEL[status]} (marked by HR) from the moment you confirm; the shift stays ${policy.name} (${policy.startTime}–${policy.endTime}).` },
          ...(existing ? [{ text: `This replaces HR's earlier mark (${LABEL[existing.status]}${existing.setByName ? ` by ${existing.setByName}` : ''}); Undo puts that mark back.`, tone: 'info' as const }] : [{ text: 'Undo removes the mark and the day goes back to what the punches say.', tone: 'info' as const }]),
        ],
        effectiveFrom: date, undoable: true,
        payload: { userId, date, status, note: str(i.note), ...(leaveRule ? { leaveType: leaveRule.key } : {}), byUserId: ctx.userId, name: person.name, previous: existing ? { status: existing.status, note: existing.note ?? '', ...(existing.leaveType ? { leaveType: existing.leaveType } : {}) } : null },
      });
      return { data: { prepared: true, title, current: describe(day), newMark: LABEL[status], payEffect: payLine, note: 'Nothing is saved until HR presses Confirm on the card.' }, proposalId, links: [{ label: `Open ${first}'s calendar`, userId, tab: 'calendar' }] };
    },
  },
);

async function readBack(org: string, userId: string, date: string) {
  const d = (await employeeDayStatuses(org, userId, date, date))?.[0];
  return d ? `Their app now shows ${niceDate(date)} as ${LABEL[d.status] ?? d.status}${d.reason ? ` (${d.reason})` : ''}.` : '';
}

defineExecutor('correct_day', {
  async run(p) {
    const { userId, date, status, note, leaveType, byUserId, name } = p.payload as { userId: string; date: string; status: HrDayStatus; note: string; leaveType?: string; byUserId: string; name: string };
    await setAttendanceOverride(byUserId, userId, date, { status, note, leaveType });
    return { message: `Marked ${name.split(' ')[0]}'s ${niceDate(date)} as ${LABEL[status]}. ${await readBack(p.org, userId, date)}`.trim() };
  },
  async undo(p) {
    const { userId, date, byUserId, name, previous } = p.payload as { userId: string; date: string; byUserId: string; name: string; previous: { status: HrDayStatus; note: string } | null };
    if (previous) await setAttendanceOverride(byUserId, userId, date, previous);
    else await clearAttendanceOverride(byUserId, userId, date);
    return `${previous ? `Put back HR's earlier mark (${LABEL[previous.status]}) on` : 'Removed the mark from'} ${name.split(' ')[0]}'s ${niceDate(date)}. ${await readBack(p.org, userId, date)}`.trim();
  },
});
