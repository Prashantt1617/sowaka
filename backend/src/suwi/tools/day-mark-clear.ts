// Taking HR's mark off a day (Playbook: remove-hr-mark): the calendar's own "Remove HR mark"
// (clearAttendanceOverride, DELETE /admin/employees/:userId/calendar/:date). Suwi's own marks can be undone
// from their card; this covers marks made on the page. The card says what the day goes back to (the graded
// day under the mark) and the paid-days effect; Undo puts the same mark back.
import { attendanceOverrides, users } from '../../config/db';
import { HrDayStatus } from '../../models/attendance.model';
import { clearAttendanceOverride, setAttendanceOverride } from '../../services/attendance-override.service';
import { employeeCalendar } from '../../services/attendance-report.service';
import { defineTools, str } from '../tools';
import { defineExecutor, propose } from '../proposals';
import { isDate, niceDate } from './team';
import { LABEL, lopOf, lopOfMark, markableMonth } from './correct-day';

const days = (n: number) => `${n === 0.5 ? '½' : n} day${n === 1 || n === 0.5 ? '' : 's'}`;

defineTools({
  name: 'prepare_clear_day_mark',
  area: 'attendance',
  acts: true,
  label: (i) => `Prepared: remove HR's mark on ${i.name ?? 'their'} ${i.date ?? 'day'}`,
  description: "Prepare removing HR's mark from ONE person's day (the calendar's Remove HR mark), so the day goes back to what the punches, leave and holidays make it. Needs their userId (search_people) and the date (YYYY-MM-DD). The card shows the mark, what the day becomes and the paid-days effect; only the current month (or a month whose payroll run is still open) can change. Changes nothing until HR confirms; Undo puts the mark back. To change a mark rather than remove it use prepare_correct_day.",
  input_schema: { type: 'object', properties: { userId: { type: 'string' }, name: { type: 'string', description: 'Their name, for the label' }, date: { type: 'string', description: 'YYYY-MM-DD' } }, required: ['userId', 'date'] },
  api: { method: 'DELETE', path: '/admin/employees/x/calendar/x' },
  async run(ctx, i) {
    const userId = str(i.userId);
    const date = str(i.date);
    if (!userId) throw new Error('Say whose day: their userId (find it with search_people)');
    if (!isDate(date)) throw new Error('The date must be YYYY-MM-DD');
    if (userId === ctx.userId) throw new Error('You cannot change your own attendance; another admin has to');
    const person = await users().findOne({ org: ctx.org, userId }, { projection: { _id: 0, name: 1 } });
    if (!person) throw new Error('That person is not in this company');
    const existing = await attendanceOverrides().findOne({ org: ctx.org, userId, workDate: date }, { projection: { _id: 0 } });
    const first = person.name.split(' ')[0];
    if (!existing) return { data: { nothingToDo: true, message: `${first}'s ${niceDate(date)} has no HR mark: it already shows what the punches say.` } };
    const { month, M } = await markableMonth(ctx.org, date, ctx.userId);
    const cal = await employeeCalendar(ctx.userId, userId, month);
    const day = cal.days.find((d) => d.date === date);
    const under = day?.hr?.previousStatus;
    const back = under ? `${LABEL[under] ?? under}${day?.hr?.previousLabel ? ` (${day.hr.previousLabel})` : ''}` : 'what the punches say';
    const nowLop = lopOfMark(existing.status as HrDayStatus);
    const afterLop = under ? lopOf({ status: under, countsAs: day?.countsAs }) : nowLop;
    const delta = Math.round((nowLop - afterLop) * 2) / 2;
    const payLine = delta === 0 ? 'No change in paid days.' : `${delta > 0 ? `+${delta}` : delta} paid day${Math.abs(delta) === 1 ? '' : 's'} for ${M}: loss of pay goes from ${days(nowLop)} to ${days(afterLop)} (if their paid-days template reads the calendar).`;
    const title = `Remove HR's mark on ${first}'s ${niceDate(date)}`;
    const proposalId = await propose(ctx, {
      kind: 'clear_day_mark', area: 'attendance', title,
      summary: `${niceDate(date)} is marked ${LABEL[existing.status] ?? existing.status} by HR; it goes back to ${back}.`,
      lines: [
        { text: `Now: ${LABEL[existing.status] ?? existing.status}, marked by ${existing.setByName ?? 'HR'}${existing.note ? ` ("${existing.note}")` : ''}.` },
        { text: `After: ${back}, as the punches, leave and holidays grade it.` },
        ...(existing.leaveId ? [{ text: `The mark took a day of ${existing.leaveType ?? 'leave'}: that leave is cancelled and the day goes back to their balance.`, tone: 'info' as const }] : []),
        { text: payLine, tone: delta < 0 ? 'warn' as const : 'info' as const },
        { text: 'Undo puts the same mark back.', tone: 'info' as const },
      ],
      effectiveFrom: date, undoable: true,
      payload: { userId, date, name: person.name, byUserId: ctx.userId, previous: { status: existing.status, note: existing.note ?? '', ...(existing.leaveType ? { leaveType: existing.leaveType } : {}) } },
    });
    return { data: { prepared: true, title, now: LABEL[existing.status] ?? existing.status, after: back, payEffect: payLine, note: 'Nothing is saved until HR presses Confirm on the card.' }, proposalId, links: [{ label: `Open ${first}'s calendar`, userId, tab: 'calendar' }] };
  },
});

defineExecutor('clear_day_mark', {
  async run(p) {
    const { userId, date, name, byUserId } = p.payload as { userId: string; date: string; name: string; byUserId: string };
    const r = await clearAttendanceOverride(byUserId, userId, date);
    return { message: r.removed ? `Removed HR's mark on ${name.split(' ')[0]}'s ${niceDate(date)}.` : `${name.split(' ')[0]}'s ${niceDate(date)} had no HR mark left.` };
  },
  async undo(p) {
    const { userId, date, name, byUserId, previous } = p.payload as { userId: string; date: string; name: string; byUserId: string; previous: { status: HrDayStatus; note: string; leaveType?: string } };
    await setAttendanceOverride(byUserId, userId, date, previous);
    return `Put HR's mark (${LABEL[previous.status] ?? previous.status}) back on ${name.split(' ')[0]}'s ${niceDate(date)}.`;
  },
});
