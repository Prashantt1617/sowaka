import type { OvertimePayRule } from '../../models/paidDaysTemplate.model';

/**
 * What approved overtime pays under a template's rule, in paise (0 without a rule). `hours` are the approved
 * hours; `days` the same requests counted as claimed (a full day 1, a half day ½), which the per-day rule pays.
 */
export function overtimePayFor(
  rule: OvertimePayRule | undefined,
  approved: { hours: number; days: number },
  monthly: { basicPaise: number; grossPaise: number },
  workingDays: number,
): number {
  if (!rule) return 0;
  if (rule.mode === 'per_day') {
    if (!(approved.days > 0)) return 0;
    const base = rule.base === 'basic' ? monthly.basicPaise : monthly.grossPaise;
    // Whole rupees, as a day's loss of pay is.
    return Math.round(((base / Math.max(1, workingDays)) * (rule.multiplier ?? 1) * approved.days) / 100) * 100;
  }
  const hours = approved.hours;
  if (!(hours > 0)) return 0;
  if (rule.mode === 'flat_per_hour') return Math.round(hours * (rule.flatPerHourPaise ?? 0));
  const base = rule.base === 'gross' ? monthly.grossPaise : monthly.basicPaise;
  const hoursInMonth = Math.max(1, workingDays) * (rule.hoursPerDay ?? 8);
  return Math.round((base / hoursInMonth) * (rule.multiplier ?? 2) * hours);
}
