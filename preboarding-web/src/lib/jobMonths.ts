// The "From" / "To" months of a past job (Education and experience): what the box shows while a
// month is typed, what is kept, and the checks made before the section is sent. No React here, so
// `npm run check` covers it.

export type JobValues = { company?: string; role?: string; from?: string; to?: string };

const STORED = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * What the box shows for what was typed: "MM / YYYY". A month given as one digit gets its zero
 * ("6/2024", or a first digit of 2–9, which no month starts with), and a pasted "2024-06" is turned round.
 */
export function monthText(typed: string): string {
  const yearFirst = /^\s*((?:19|20)\d{2})\s*[-/. ]\s*(\d{1,2})\s*$/.exec(typed);
  if (yearFirst) return `${yearFirst[2].padStart(2, '0')} / ${yearFirst[1]}`;
  let d = typed.replace(/\D/g, '');
  if (/^\s*\d\s*[-/. ]/.test(typed) || /^[2-9]/.test(d)) d = `0${d}`;
  d = d.slice(0, 6);
  return d.length > 2 ? `${d.slice(0, 2)} / ${d.slice(2)}` : d;
}

/** "MM / YYYY" as the server keeps it (YYYY-MM); a month still half typed stays as its text, so the check can say so. */
export function monthStored(text: string): string {
  const m = /^(\d{2}) \/ (\d{4})$/.exec(text);
  return m && Number(m[1]) >= 1 && Number(m[1]) <= 12 ? `${m[2]}-${m[1]}` : text;
}

/** A kept month as the box shows it. */
export function monthShown(value: string): string {
  return /^\d{4}-\d{2}$/.test(value) ? `${value.slice(5)} / ${value.slice(0, 4)}` : value;
}

const filled = (x: unknown) => String(x ?? '').trim();
/** An extra job row that was added and left empty: not sent, not checked. */
export const isBlankJob = (j: JobValues, n: number) => n > 0 && !filled(j.company) && !filled(j.role) && !filled(j.from) && !filled(j.to);

/** One message per job field that is missing or wrong, keyed `jobs.<row>.<field>`. `thisMonth` is YYYY-MM. */
export function checkJobs(jobs: JobValues[], thisMonth: string): Record<string, string> {
  const e: Record<string, string> = {};
  const nextYearEnd = `${Number(thisMonth.slice(0, 4)) + 1}-12`;
  jobs.forEach((j, n) => {
    if (isBlankJob(j, n)) return;
    const from = filled(j.from);
    const to = filled(j.to);
    if (!filled(j.company)) e[`jobs.${n}.company`] = 'Enter the company name';
    if (!filled(j.role)) e[`jobs.${n}.role`] = 'Enter your role there';
    if (!from) e[`jobs.${n}.from`] = 'Enter the month you started, like 06 / 2024';
    else if (!STORED.test(from)) e[`jobs.${n}.from`] = 'Type the month and year as MM / YYYY, like 06 / 2024';
    else if (from < '1950-01' || from > thisMonth) e[`jobs.${n}.from`] = 'Check the year you started';
    if (to) {
      if (!STORED.test(to)) e[`jobs.${n}.to`] = 'Type the month and year as MM / YYYY, or leave this empty';
      else if (to < '1950-01' || to > nextYearEnd) e[`jobs.${n}.to`] = 'Check the year you left';
      else if (STORED.test(from) && to < from) e[`jobs.${n}.to`] = 'This is before the month you started';
    }
  });
  return e;
}
