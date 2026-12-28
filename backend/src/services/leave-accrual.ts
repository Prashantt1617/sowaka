import { LeaveTypeRule, creditedByPresence, creditedDays, earnsByDaysPresent, presenceRange } from '../models/shift.model';
import type { User } from '../models/user.model';
import { reportDaysOfPerson } from './attendance-report.service';

/**
 * The days a leave type has credited someone from `start` to `end`, as of `asOf`: `creditedDays`
 * (by the month), or, where the type earns by days present for their location, each month that is
 * over at the step its days present reach (a present day 1, a half day ½), graded the way the
 * attendance report grades them. The balance, last year's carry and the year-end close all ask here.
 */
export async function accruedLeaveDays(
  rule: LeaveTypeRule,
  start: Date,
  end: Date,
  asOf: Date,
  employee: Pick<User, 'userId' | 'org' | 'location' | 'joiningDate'>,
): Promise<number> {
  if (!earnsByDaysPresent(rule, employee.location)) return creditedDays(rule, start, end, asOf, employee.joiningDate);
  const range = presenceRange(rule, start, end, asOf, employee.joiningDate);
  if (!range || !employee.org) return 0;
  const report = await reportDaysOfPerson(employee.org, employee.userId, range.from, range.to);
  const present = new Map<string, number>();
  for (const day of report?.days ?? []) {
    const worth = day[2] === 'present' ? 1 : day[2] === 'half_day' ? 0.5 : 0;
    if (worth > 0) present.set(day[1].slice(0, 7), (present.get(day[1].slice(0, 7)) ?? 0) + worth);
  }
  return creditedByPresence(rule, start, end, asOf, employee.joiningDate, (month) => present.get(month) ?? 0);
}
