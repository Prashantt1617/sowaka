/**
 * Comp-off earned by working a week off or a holiday, with no request (29 Dec 2026, Purshotam: "if someone is
 * present on a Sunday or a holiday it should go into comp-off by itself, nobody applies"). It is for the people
 * whose overtime template counts overtime from punches, counts a week off or holiday worked in full and gives
 * comp-off only (`compOffFromOffDays`). Nothing is stored: like a day's mark, it is read from the punches each
 * time, and handed to the balance as approved comp-off requests so every place that reads comp-off (this year,
 * last year's close, a monthly walk) counts it the one way it counts a request.
 */
import { users } from '../config/db';
import type { OvertimeRequest } from '../models/overtime.model';
import { compOffFromOffDays } from '../models/overtimeTemplate.model';
import type { User } from '../models/user.model';
import { offDaysWorkedFromPunches } from './attendance-report.service';
import { overtimeTemplateFor } from './overtimeTemplate.service';

type Who = Pick<User, 'userId' | 'org' | 'overtimeTemplateCode' | 'location'>;
const keyOf = (day: Date) => day.toISOString().slice(0, 10);

/** The week offs and holidays this person worked from `from` to `to` (never past today), as approved comp-off requests: a day each, half a day for less than half the shift. */
export async function compOffFromOffDaysWorked(person: Who | null | undefined, from: Date, to: Date): Promise<OvertimeRequest[]> {
  if (!person?.org || !compOffFromOffDays(await overtimeTemplateFor(person))) return [];
  const today = keyOf(new Date());
  const until = keyOf(to) > today ? today : keyOf(to);
  if (keyOf(from) > until) return [];
  const worked = await offDaysWorkedFromPunches(person.org, person.userId, keyOf(from), until);
  return worked.map((day) => {
    const workDate = new Date(`${day.date}T00:00:00.000Z`);
    return {
      userId: person.userId, workDate, startTime: workDate, endTime: new Date(workDate.getTime() + day.minutes * 60_000),
      hours: Math.round((day.minutes / 60) * 100) / 100, status: 'approved',
      compensation: { kind: 'comp_off', days: day.minutes * 2 >= day.shiftMinutes ? 1 : 0.5 },
      createdAt: workDate, updatedAt: workDate,
    } as unknown as OvertimeRequest;
  });
}

/** The same, by id. */
export async function compOffFromOffDaysWorkedOf(userId: string, from: Date, to: Date): Promise<OvertimeRequest[]> {
  const person = await users().findOne({ userId }, { projection: { _id: 0, userId: 1, org: 1, overtimeTemplateCode: 1, location: 1 } });
  return compOffFromOffDaysWorked(person as Who | null, from, to);
}
