// Marking one day for many people at once (24 Nov, HR asked on Convrse: "those who were present on
// 10 Nov, mark a holiday for them on 11 Nov"). Before this, Suwi prepared one card per person with
// prepare_correct_day and ran out of steps after four people. This prepares ONE card for the whole
// group: who (everyone, a department, location, designation, a manager's reports, names, employee
// IDs, the attached sheet) narrowed by what their day was on another date (present, absent, on leave,
// half day, missed punch), the date to mark and the mark. The card has a table of each person's
// current day and the new mark; Confirm sets HR's mark for every one of them (the same override the
// calendar sets), Undo puts every day back.
import { attendanceOverrides, users } from '../../config/db';
import { HR_DAY_STATUSES, HrDayStatus } from '../../models/attendance.model';
import { clearAttendanceOverride, markRefusals, setAttendanceOverride } from '../../services/attendance-override.service';
import { attendanceReport } from '../../services/attendance-report.service';
import { defineTools, str, type SuwiContext } from '../tools';
import { defineExecutor, propose } from '../proposals';
import { proposalsCol } from '../store';
import { ObjectId } from 'mongodb';
import { isDate, niceDate } from './team';
import { resolveBulk } from './bulk';
import { LABEL, markableMonth } from './correct-day';

/** What someone's day was on the date that picks them. `present` is anyone who came in at all. */
const HAD = ['present', 'full_day', 'late', 'half_day', 'absent', 'on_leave', 'missed_punch'] as const;
type Had = (typeof HAD)[number];
const HAD_WORDS: Record<Had, string> = {
  present: 'came in (full day, late, half day or a missed punch)', full_day: 'were present for the full day', late: 'came in late',
  half_day: 'had a half day', absent: 'were absent', on_leave: 'were on leave', missed_punch: 'missed a punch',
};

type Person = { userId: string; name: string; previous: { status: HrDayStatus; note: string; leaveType?: string } | null };
type Report = Awaited<ReturnType<typeof attendanceReport>>;

/** Each person's day on `date` from the report: the graded status, late minutes and whether they punched at all. */
function daysOn(r: Report, date: string) {
  const out = new Map<string, { status: string; late: number; punched: boolean }>();
  for (const d of r.days) if (d[1] === date) out.set(d[0], { status: d[2], late: d[3], punched: Boolean(d[4] || d[5]) });
  for (const [uid, on, status] of r.offDays) if (on === date && !out.has(uid)) out.set(uid, { status, late: 0, punched: false });
  return out;
}
function matches(day: { status: string; late: number; punched: boolean } | undefined, had: Had): boolean {
  if (!day) return false;
  if (had === 'present') return day.status === 'present' || day.status === 'half_day' || (day.status === 'missed_punch' && day.punched);
  if (had === 'full_day') return day.status === 'present';
  if (had === 'late') return day.late > 0 && day.status !== 'missed_punch';
  if (had === 'on_leave') return day.status === 'on_leave' || day.status === 'unpaid_leave';
  return day.status === had;
}
const lopOf = (s: string) => (s === 'absent' || s === 'unpaid_leave' ? 1 : s === 'half_day' ? 0.5 : 0);

/** "Except the 3D team", "except Rahul": those people come off the list (named on the card as left out). */
function leaveOut<P extends { userId: string; name: string; department?: string }>(people: P[], i: Record<string, unknown>, skipped: { who: string; reason: string }[]): P[] {
  const dep = str(i.exceptDepartment).toLowerCase().trim();
  const names = Array.isArray(i.exceptNames) ? (i.exceptNames as unknown[]).map((x) => str(x).toLowerCase().trim()).filter(Boolean) : [];
  if (!dep && !names.length) return people;
  const out = people.filter((p) => {
    const inDep = dep && (p.department ?? '').toLowerCase().includes(dep);
    const named = names.some((n) => p.name.toLowerCase() === n || p.name.toLowerCase().split(' ').includes(n));
    return !inDep && !named;
  });
  const gone = people.length - out.length;
  if (gone) skipped.push({ who: `${gone} ${gone === 1 ? 'person' : 'people'}`, reason: `Left out as asked${dep ? ` (${str(i.exceptDepartment)})` : ''}` });
  return out;
}

type Change = { userId: string; name: string; date: string; previous: Person['previous'] };
const plusDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * A range ("mark everyone present from 26 Oct till 25 Nov except 3D", 25 Nov 2026, Convrse): every day from `from`
 * to `to` for everyone picked, in ONE card. Days the calendar can't take (a submitted run, a month not open) and
 * days still to come are left out and said; a week off or holiday stays as it is when marking a working day.
 */
async function prepareRange(ctx: SuwiContext, i: Record<string, unknown>, from: string, toAsked: string, status: HrDayStatus, note: string) {
  if (!isDate(toAsked)) throw new Error('to must be YYYY-MM-DD');
  if (toAsked < from) throw new Error('The range ends before it starts');
  const to = toAsked > ctx.today ? ctx.today : toAsked;
  if (from > to) throw new Error(`${niceDate(from)} has not happened yet`);
  const leaveType = str(i.leaveType);
  if (status === 'on_leave' && !leaveType) throw new Error('Say which leave type the days come out of (casual, sick, earned, or leave without pay)');
  const days: string[] = [];
  for (let d = from; d <= to; d = plusDay(d)) days.push(d);
  if (days.length > 62) throw new Error('Mark at most 62 days in one card; split the range');
  const refused = await markRefusals(ctx.org, days);
  const open = days.filter((d) => !refused.has(d));
  if (!open.length) throw new Error([...refused.values()][0] ?? 'None of these days can be marked');
  const who = await resolveBulk(ctx, i);
  const skipped = [...who.skipped];
  const withDept = who.people as (typeof who.people[number] & { department?: string })[];
  const people = leaveOut(withDept, i, skipped).filter((p) => {
    if (p.userId !== ctx.userId) return true;
    skipped.push({ who: p.name, reason: 'You cannot mark your own attendance; another admin has to' });
    return false;
  });
  if (!people.length) return { data: { prepared: false, nobody: true, message: `Nobody left to mark (${who.how}).`, skipped: skipped.slice(0, 20) } };
  const ids = people.map((p) => p.userId);
  const [report, joined, existing] = await Promise.all([
    attendanceReport(ctx.userId, { from: open[0], to: open[open.length - 1] }),
    users().find({ org: ctx.org, userId: { $in: ids } }, { projection: { _id: 0, userId: 1, joiningDate: 1 } }).toArray(),
    attendanceOverrides().find({ org: ctx.org, userId: { $in: ids }, workDate: { $in: open } }, { projection: { _id: 0, userId: 1, workDate: 1, status: 1, note: 1, leaveType: 1 } }).toArray(),
  ]);
  const byDay = new Map(open.map((d) => [d, daysOn(report, d)]));
  const joinedOn = new Map(joined.map((u) => [u.userId, u.joiningDate ? new Date(u.joiningDate).toISOString().slice(0, 10) : '']));
  const marked = new Map(existing.map((o) => [`${o.userId}|${o.workDate}`, o]));
  const working = status === 'present' || status === 'absent' || status === 'half_day';
  const changes: Change[] = [];
  const rows: { name: string; current: string; next: string }[] = [];
  let gained = 0, offKept = 0;
  for (const p of people) {
    const j = joinedOn.get(p.userId) ?? '';
    const was = new Map<string, number>();
    let n = 0;
    for (const d of open) {
      if (j && j > d) continue;
      const prev = marked.get(`${p.userId}|${d}`);
      const now = byDay.get(d)?.get(p.userId);
      const cur = prev?.status ?? now?.status ?? '';
      if (cur === status) continue;
      if (working && !prev && (now?.status === 'week_off' || now?.status === 'holiday')) { offKept++; continue; }
      changes.push({ userId: p.userId, name: p.name, date: d, previous: prev ? { status: prev.status as HrDayStatus, note: prev.note ?? '', ...(prev.leaveType ? { leaveType: prev.leaveType } : {}) } : null });
      const label = cur ? (LABEL[cur] ?? cur) : 'Not on their calendar';
      was.set(label, (was.get(label) ?? 0) + 1);
      gained += Math.max(0, lopOf(cur) - lopOf(status));
      n++;
    }
    if (n) rows.push({ name: p.name, current: [...was.entries()].map(([k, v]) => `${k} ${v}`).join(', '), next: `${LABEL[status]} × ${n} day${n === 1 ? '' : 's'}` });
  }
  if (!changes.length) return { data: { prepared: false, message: `Nothing to change: everyone picked already has ${LABEL[status]} on these days${offKept ? ' (week offs and holidays kept)' : ''}.`, skipped: skipped.slice(0, 20) } };
  if (changes.length > 6000) throw new Error('That is more than 6,000 day marks in one card; split the range or the group');
  const span = `${niceDate(open[0])} – ${niceDate(open[open.length - 1])}`;
  const title = `Mark ${span} as ${LABEL[status]} for ${rows.length} ${rows.length === 1 ? 'person' : 'people'}`;
  const lockedNote = refused.size ? `Not marked: ${refused.size} day${refused.size === 1 ? '' : 's'} the calendar can't take (${[...new Set(refused.values())][0]}).` : '';
  const proposalId = await propose(ctx, {
    kind: 'bulk_correct_day', area: 'attendance', title,
    summary: `${rows.length} ${rows.length === 1 ? 'person' : 'people'} (${who.how}) get ${changes.length} day${changes.length === 1 ? '' : 's'} between ${span} marked ${LABEL[status]}${note ? ` ("${note}")` : ''}.${skipped.length ? ` ${skipped.length} left out.` : ''}`,
    lines: [
      { text: `Who: ${who.how}${str(i.exceptDepartment) ? `, except ${str(i.exceptDepartment)}` : ''}. ${rows.length} ${rows.length === 1 ? 'person' : 'people'} in the table below.` },
      { text: `New: ${changes.length} day${changes.length === 1 ? '' : 's'} from ${span} become ${LABEL[status]}${status === 'on_leave' ? ` (${leaveType})` : ''}, marked by ${ctx.user.name}${note ? ` with the note "${note}"` : ''}.${offKept ? ` ${offKept} week off or holiday days stay as they are.` : ''}` },
      { text: gained > 0 ? `Pay: up to +${gained} paid day${gained === 1 ? '' : 's'} in all, from days that were absent or half days.` : 'Pay: no loss of pay changes from these marks.' },
      ...(lockedNote ? [{ text: lockedNote, tone: 'warn' as const }] : []),
      ...(toAsked > to ? [{ text: `Days after today (${niceDate(to)}) are not marked yet.`, tone: 'warn' as const }] : []),
      ...(skipped.length ? [{ text: `Left out: ${skipped.length} (listed under the table).`, tone: 'warn' as const }] : []),
      { text: 'Undo puts every day back as it was (HR\'s earlier mark, or what the punches say).', tone: 'info' },
    ],
    effectiveFrom: open[0], undoable: true,
    payload: { status, note, ...(status === 'on_leave' ? { leaveType } : {}), byUserId: ctx.userId, changes },
  });
  await proposalsCol().updateOne({ _id: new ObjectId(proposalId) }, { $set: { preview: { field: span, rows: rows.slice(0, 300), skipped: skipped.slice(0, 100) } } });
  return {
    data: { prepared: true, title, people: rows.length, days: changes.length, weekOffsKept: offKept, lockedDays: refused.size, ...(lockedNote ? { lockedNote } : {}), leftOut: skipped.length, note: 'Nothing is saved until HR presses Confirm on the card. HR sees every person in the card\'s table: do not list them.' },
    proposalId,
  };
}

defineTools({
  name: 'prepare_bulk_mark_day',
  area: 'attendance',
  acts: true,
  label: (i) => `Prepared: mark ${i.date} as ${i.status} for ${i.onDate ? `those ${i.hadStatus ?? 'present'} on ${i.onDate}` : 'a group'}`,
  description: "Prepare HR's mark on ONE date, or every day of a range (date + to), (present, half_day, absent, on_leave, week_off, holiday) for MANY people in a single card, optionally leaving a department or people out (exceptDepartment, exceptNames: \"everyone present 26 Oct to 25 Nov except the 3D team\"): always use this instead of calling prepare_correct_day once per person. Who: everyone, department, location, designation, manager (their reports), names, employeeIds, userIds or fromSheet; narrow it with onDate + hadStatus to the people whose day on onDate was that (e.g. \"those present on 10 Nov get 11 Nov as a holiday\": date 11 Nov, status holiday, everyone true, onDate 10 Nov, hadStatus present). hadStatus present means came in at all (full day, late, half day, or a missed punch with a punch). Changes nothing: the card lists each person's current day and the new mark; HR confirms once for all. People already carrying that mark, joined after the date, or the asker themself are left out and listed.",
  input_schema: {
    type: 'object',
    properties: {
      date: { type: 'string', description: 'YYYY-MM-DD: the day to mark' },
      status: { type: 'string', enum: HR_DAY_STATUSES },
      note: { type: 'string', description: 'Why, in a few words (shown on the calendar), e.g. "Holiday for working on 10 Nov"' },
      leaveType: { type: 'string', description: 'For on_leave: the leave type every one of them takes the day from (key or name, e.g. casual). Someone without a day left in it is listed as not marked when HR confirms.' },
      everyone: { type: 'boolean' },
      department: { type: 'string' }, location: { type: 'string' }, designation: { type: 'string' },
      manager: { type: 'string', description: "Manager's name: only their reports" },
      names: { type: 'array', items: { type: 'string' } }, employeeIds: { type: 'array', items: { type: 'string' } },
      userIds: { type: 'array', items: { type: 'string' } }, fromSheet: { type: 'boolean' },
      to: { type: 'string', description: 'YYYY-MM-DD: mark every day from date to this one (a range, e.g. "26 Oct till 25 Nov"); week offs and holidays are left as they are' },
      exceptDepartment: { type: 'string', description: 'Leave this department out ("everyone except 3D")' },
      exceptNames: { type: 'array', items: { type: 'string' }, description: 'Leave these people out' },
      onDate: { type: 'string', description: 'YYYY-MM-DD: pick only the people whose day on this date was hadStatus' },
      hadStatus: { type: 'string', enum: [...HAD], description: 'With onDate (default present)' },
    },
    required: ['date', 'status'],
  },
  api: { method: 'PUT', path: '/admin/employees/x/calendar/x' },
  async run(ctx, i) {
    const date = str(i.date);
    const status = str(i.status) as HrDayStatus;
    const note = str(i.note).slice(0, 200);
    if (!isDate(date)) throw new Error('The date must be YYYY-MM-DD');
    if (!HR_DAY_STATUSES.includes(status)) throw new Error(`Mark the day as one of: ${HR_DAY_STATUSES.join(', ')}`);
    if (str(i.to) && str(i.to) !== date) return prepareRange(ctx, i, date, str(i.to), status, note);
    if (date > ctx.today) throw new Error(`${niceDate(date)} has not happened yet`);
    const leaveType = str(i.leaveType);
    if (status === 'on_leave' && !leaveType) throw new Error('Say which leave type the day comes out of (casual, sick, earned, or leave without pay): marking "On leave" takes a day from that balance');
    const { M, openRun } = await markableMonth(ctx.org, date);
    const onDate = str(i.onDate);
    const had = (HAD.includes(str(i.hadStatus) as Had) ? str(i.hadStatus) : 'present') as Had;
    if (onDate && !isDate(onDate)) throw new Error('onDate must be YYYY-MM-DD');
    if (onDate && onDate > ctx.today) throw new Error(`${niceDate(onDate)} has not happened yet`);

    // Who: the bulk picker; with onDate alone (no one named), the whole company.
    const who = await resolveBulk(ctx, onDate && !i.everyone && !i.department && !i.location && !i.designation && !i.manager && !i.names && !i.employeeIds && !i.userIds && !i.fromSheet ? { ...i, everyone: true } : i);
    const skipped = [...who.skipped];
    const markDay = daysOn(await attendanceReport(ctx.userId, { from: date, to: date }), date);
    let people = leaveOut(who.people, i, skipped);
    let how = who.how;
    if (onDate) {
      const pickDay = onDate === date ? markDay : daysOn(await attendanceReport(ctx.userId, { from: onDate, to: onDate }), onDate);
      people = people.filter((p) => matches(pickDay.get(p.userId), had));
      how = `${how}: those who ${HAD_WORDS[had]} on ${niceDate(onDate)}`;
    }
    if (!people.length) {
      return { data: { prepared: false, nobody: true, message: `Nobody matches (${how}).`, skipped: skipped.slice(0, 20) } };
    }
    const ids = people.map((p) => p.userId);
    const [joined, existing] = await Promise.all([
      users().find({ org: ctx.org, userId: { $in: ids } }, { projection: { _id: 0, userId: 1, joiningDate: 1 } }).toArray(),
      attendanceOverrides().find({ org: ctx.org, userId: { $in: ids }, workDate: date }, { projection: { _id: 0, userId: 1, status: 1, note: 1, leaveType: 1 } }).toArray(),
    ]);
    const joinedOn = new Map(joined.map((u) => [u.userId, u.joiningDate ? new Date(u.joiningDate).toISOString().slice(0, 10) : '']));
    const marked = new Map(existing.map((o) => [o.userId, o]));
    const chosen: Person[] = [];
    const rows: { name: string; current: string; next: string }[] = [];
    let gained = 0;
    for (const p of people) {
      if (p.userId === ctx.userId) { skipped.push({ who: p.name, reason: 'You cannot mark your own attendance; another admin has to' }); continue; }
      const j = joinedOn.get(p.userId);
      if (j && j > date) { skipped.push({ who: p.name, reason: `Joined on ${niceDate(j)}, after ${niceDate(date)}` }); continue; }
      const prev = marked.get(p.userId);
      if (prev?.status === status) { skipped.push({ who: p.name, reason: `Already marked ${LABEL[status]} by HR` }); continue; }
      const now = markDay.get(p.userId);
      const current = prev ? `${LABEL[prev.status] ?? prev.status} (HR)` : now ? LABEL[now.status] ?? now.status : 'Not on their calendar';
      gained += Math.max(0, lopOf(prev?.status ?? now?.status ?? '') - lopOf(status));
      chosen.push({ userId: p.userId, name: p.name, previous: prev ? { status: prev.status as HrDayStatus, note: prev.note ?? '', ...(prev.leaveType ? { leaveType: prev.leaveType } : {}) } : null });
      rows.push({ name: p.name, current, next: LABEL[status] });
    }
    if (!chosen.length) return { data: { prepared: false, message: 'Everyone picked is left out (see skipped).', skipped: skipped.slice(0, 20) } };

    const title = `Mark ${niceDate(date)} as ${LABEL[status]} for ${chosen.length} ${chosen.length === 1 ? 'person' : 'people'}`;
    const proposalId = await propose(ctx, {
      kind: 'bulk_correct_day', area: 'attendance', title,
      summary: `${chosen.length} ${chosen.length === 1 ? 'person' : 'people'} (${how}) get ${niceDate(date)} marked ${LABEL[status]}${note ? ` ("${note}")` : ''}.${skipped.length ? ` ${skipped.length} left out.` : ''}`,
      lines: [
        { text: `Who: ${how}. ${chosen.length} ${chosen.length === 1 ? 'person' : 'people'} in the table below.` },
        { text: `New: ${niceDate(date)} becomes ${LABEL[status]}${status === 'on_leave' ? ` (${leaveType}: one day from each person's balance; anyone with none left is reported when you confirm)` : ''}, marked by ${ctx.user.name}${note ? ` with the note "${note}"` : ''}. HR's mark replaces the graded day everywhere: the report, the calendar, payroll and the app.` },
        { text: gained > 0 ? `Pay: up to +${gained} paid day${gained === 1 ? '' : 's'} in all for ${M}, from days that were absent or half days (a paid-days template that pays every day is not affected).` : `Pay: no loss of pay changes for ${M} from what the days show now.`, tone: 'info' },
        { text: openRun ? `${M} is an earlier month, allowed because its payroll run is still open; the run picks up the change when it is recalculated.` : `Only the current month can be marked; after ${M}'s payroll is submitted, these days can no longer be changed.` },
        ...(skipped.length ? [{ text: `Left out: ${skipped.length} (listed under the table).`, tone: 'warn' as const }] : []),
        { text: 'Undo puts every day back as it was (HR\'s earlier mark, or what the punches say).', tone: 'info' },
      ],
      effectiveFrom: date, undoable: true,
      payload: { date, status, note, ...(status === 'on_leave' ? { leaveType } : {}), byUserId: ctx.userId, people: chosen },
    });
    await proposalsCol().updateOne({ _id: new ObjectId(proposalId) }, { $set: { preview: { field: `${niceDate(date)}`, rows: rows.slice(0, 300), skipped: skipped.slice(0, 100) } } });
    return {
      data: { prepared: true, title, people: chosen.length, leftOut: skipped.length, skippedSample: skipped.slice(0, 5), who: how, note: 'Nothing is saved until HR presses Confirm on the card. HR sees every person in the card\'s table: do not list them.' },
      proposalId,
    };
  },
});

defineExecutor('bulk_correct_day', {
  async run(p) {
    if (Array.isArray((p.payload as { changes?: unknown }).changes)) {
      const { status, note, leaveType, byUserId, changes } = p.payload as { status: HrDayStatus; note: string; leaveType?: string; byUserId: string; changes: Change[] };
      const failed: string[] = [];
      for (const x of changes) {
        try { await setAttendanceOverride(byUserId, x.userId, x.date, { status, note, leaveType }); }
        catch (e) { failed.push(`${x.name} ${niceDate(x.date)} (${(e as Error).message})`); }
      }
      const done = changes.length - failed.length;
      const who = new Set(changes.map((x) => x.userId)).size;
      return { message: `Marked ${done} day${done === 1 ? '' : 's'} as ${LABEL[status]} for ${who} ${who === 1 ? 'person' : 'people'}.${failed.length ? ` Not marked: ${failed.slice(0, 5).join('; ')}${failed.length > 5 ? ` and ${failed.length - 5} more` : ''}.` : ''}` };
    }
    const { date, status, note, leaveType, byUserId, people } = p.payload as { date: string; status: HrDayStatus; note: string; leaveType?: string; byUserId: string; people: Person[] };
    const failed: string[] = [];
    for (const x of people) {
      try { await setAttendanceOverride(byUserId, x.userId, date, { status, note, leaveType }); }
      catch (e) { failed.push(`${x.name} (${(e as Error).message})`); }
    }
    const done = people.length - failed.length;
    return { message: `Marked ${niceDate(date)} as ${LABEL[status]} for ${done} ${done === 1 ? 'person' : 'people'}.${failed.length ? ` Not marked: ${failed.slice(0, 5).join('; ')}${failed.length > 5 ? ` and ${failed.length - 5} more` : ''}.` : ''}` };
  },
  async undo(p) {
    if (Array.isArray((p.payload as { changes?: unknown }).changes)) {
      const { byUserId, changes } = p.payload as { byUserId: string; changes: Change[] };
      let n = 0;
      for (const x of changes) {
        try {
          if (x.previous) await setAttendanceOverride(byUserId, x.userId, x.date, x.previous);
          else await clearAttendanceOverride(byUserId, x.userId, x.date);
          n += 1;
        } catch { /* the rest still go back */ }
      }
      return `Put back ${n} of ${changes.length} days.`;
    }
    const { date, byUserId, people } = p.payload as { date: string; byUserId: string; people: Person[] };
    let n = 0;
    for (const x of people) {
      try {
        if (x.previous) await setAttendanceOverride(byUserId, x.userId, date, x.previous);
        else await clearAttendanceOverride(byUserId, x.userId, date);
        n += 1;
      } catch { /* the rest still go back */ }
    }
    return `Put back ${niceDate(date)} for ${n} of ${people.length} people.`;
  },
});
