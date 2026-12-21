/**
 * Appraisals (company feature `appraisals`, Sowaka Demo first, 21 Dec 2026): the arithmetic shared by
 * the server and the dashboard, so a team's numbers never disagree between the two.
 *
 * A cycle is one appraisal month (`2027-04`): HR sets a company budget and splits it across teams,
 * picks how each team's increments are decided (bell curve, rating based or manual), the team's head
 * recommends, HR reviews and approves each team, then releases. Money is in paise; increments are
 * percentages of annual CTC with one decimal.
 */

export type AppraisalMethod = 'bell' | 'rate' | 'manual';
export type CycleStage = 'budget' | 'review' | 'release' | 'scheduled';
export type TeamStatus = 'draft' | 'waiting' | 'submitted' | 'sent_back' | 'approved';

export interface BellBand { key: string; label: string; share: number; inc: number }
export interface RateRow { min: number; inc: number }

export interface TeamMethod {
  method: AppraisalMethod;
  bell: { bands: BellBand[]; headCanMove: boolean };
  rate: { rows: RateRow[]; scaleDown: boolean; headChange: boolean; headChangeBy: number };
  manual: { showScore: boolean; allowOver: boolean };
}

/** One person in a team, as the cycle reads them: score is the average of their formal reviews. */
export interface AppraisalPerson { userId: string; name: string; designation: string; score: number; ctcPaise: number }

/** Bell curve is offered only from this many people: below it, the bands would be one or two people each. */
export const BELL_MIN_PEOPLE = 10;

export const BELL_BANDS: BellBand[] = [
  { key: 'exc', label: 'Exceptional', share: 10, inc: 18 },
  { key: 'strong', label: 'Strong', share: 20, inc: 12 },
  { key: 'solid', label: 'Solid', share: 40, inc: 8 },
  { key: 'dev', label: 'Developing', share: 20, inc: 5 },
  { key: 'needs', label: 'Needs support', share: 10, inc: 0 },
];

export const RATE_ROWS: RateRow[] = [
  { min: 4.5, inc: 15 },
  { min: 4.0, inc: 11 },
  { min: 3.5, inc: 8 },
  { min: 3.0, inc: 5 },
  { min: 0, inc: 0 },
];

export function defaultMethod(method: AppraisalMethod): TeamMethod {
  return {
    method,
    bell: { bands: BELL_BANDS.map((b) => ({ ...b })), headCanMove: true },
    rate: { rows: RATE_ROWS.map((r) => ({ ...r })), scaleDown: true, headChange: true, headChangeBy: 2 },
    manual: { showScore: true, allowOver: false },
  };
}

/** "4.5 – 5.0", "Below 3.0": the score range a rating row covers. */
export function rateRowLabel(rows: RateRow[], i: number): string {
  const r = rows[i];
  if (i === rows.length - 1 || r.min <= 0) return 'Below ' + rows[i - 1]?.min.toFixed(1);
  const top = i === 0 ? 5 : rows[i - 1].min - 0.1;
  return r.min.toFixed(1) + ' – ' + top.toFixed(1);
}

export const round1 = (v: number) => Math.round(v * 10) / 10;
export const costOf = (ctcPaise: number, pct: number) => Math.round(ctcPaise * pct / 100);

/** Highest score first; a tie goes by name, so the same people always land in the same band. */
function ranked(people: AppraisalPerson[]): AppraisalPerson[] {
  return [...people].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}

/** How many people each band holds: its share of the team, by largest remainder so they add up to the team. */
export function bandCounts(bands: BellBand[], n: number): number[] {
  const raw = bands.map((b) => (Math.max(0, b.share) / 100) * n);
  const out = raw.map(Math.floor);
  let left = n - out.reduce((a, b) => a + b, 0);
  const order = raw.map((v, i) => ({ i, r: v - Math.floor(v) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0; left > 0 && k < order.length * 2; k++, left--) out[order[k % order.length].i] += 1;
  return out;
}

export interface BandPlacement { band: BellBand; people: AppraisalPerson[]; lo: number | null; hi: number | null; cost: number }

/** People placed in bands by score, best first into the top band. */
export function placeInBands(bands: BellBand[], people: AppraisalPerson[]): BandPlacement[] {
  const list = ranked(people), counts = bandCounts(bands, list.length);
  let at = 0;
  return bands.map((band, i) => {
    const these = list.slice(at, at + counts[i]);
    at += counts[i];
    const scores = these.map((p) => p.score);
    return { band, people: these, lo: scores.length ? round1(Math.min(...scores)) : null, hi: scores.length ? round1(Math.max(...scores)) : null, cost: these.reduce((s, p) => s + costOf(p.ctcPaise, band.inc), 0) };
  });
}

/** The rating row a score falls in (scores are matched at one decimal, as they are shown). */
export function rateRowOf(rows: RateRow[], score: number): number {
  const s = round1(score);
  const i = rows.findIndex((r) => s >= r.min);
  return i < 0 ? rows.length - 1 : i;
}

export interface RatePlacement { row: RateRow; label: string; people: AppraisalPerson[]; cost: number }

export function placeInRows(rows: RateRow[], people: AppraisalPerson[]): RatePlacement[] {
  return rows.map((row, i) => {
    const these = people.filter((p) => rateRowOf(rows, p.score) === i);
    return { row, label: rateRowLabel(rows, i), people: these, cost: these.reduce((s, p) => s + costOf(p.ctcPaise, row.inc), 0) };
  });
}

/**
 * What the method gives each person before the head changes anything (userId → %). Manual gives
 * nothing: the head types every increment. Rating based with `scaleDown` shrinks everyone by the same
 * factor when the total would pass the team's budget.
 */
export function suggestion(m: TeamMethod, people: AppraisalPerson[], budgetPaise: number): Record<string, number> {
  const out: Record<string, number> = {};
  if (m.method === 'bell') {
    for (const p of placeInBands(m.bell.bands, people)) for (const x of p.people) out[x.userId] = p.band.inc;
  } else if (m.method === 'rate') {
    for (const x of people) out[x.userId] = m.rate.rows[rateRowOf(m.rate.rows, x.score)].inc;
    const total = people.reduce((s, x) => s + costOf(x.ctcPaise, out[x.userId]), 0);
    if (m.rate.scaleDown && budgetPaise > 0 && total > budgetPaise) {
      const f = budgetPaise / total;
      // Rounded down at one decimal, so the scaled total never lands a few rupees over.
      for (const x of people) out[x.userId] = Math.floor(out[x.userId] * f * 10) / 10;
    }
  }
  return out;
}

export const sumCost = (people: AppraisalPerson[], pct: Record<string, number | undefined>) =>
  people.reduce((s, p) => s + (pct[p.userId] != null ? costOf(p.ctcPaise, pct[p.userId] as number) : 0), 0);

/**
 * A split of the company budget across teams: by each team's pay, leaning towards teams that scored
 * higher than the company's average, rounded down to ₹10,000 so a little is left to place by hand.
 */
export function suggestSplit(companyBudgetPaise: number, teams: { team: string; people: AppraisalPerson[] }[]): Record<string, number> {
  const all = teams.flatMap((t) => t.people);
  const avg = all.length ? all.reduce((s, p) => s + p.score, 0) / all.length : 0;
  const weight = (t: { people: AppraisalPerson[] }) => {
    const ctc = t.people.reduce((s, p) => s + p.ctcPaise, 0);
    const a = t.people.length ? t.people.reduce((s, p) => s + p.score, 0) / t.people.length : avg;
    return ctc * (avg > 0 ? Math.max(0.8, Math.min(1.2, a / avg)) : 1);
  };
  const W = teams.reduce((s, t) => s + weight(t), 0);
  const STEP = 10_000_00;
  const out: Record<string, number> = {};
  for (const t of teams) out[t.team] = W > 0 ? Math.floor((companyBudgetPaise * weight(t) / W) / STEP) * STEP : 0;
  return out;
}

/**
 * HR filling in for the head of a manual team: the team's budget as a % of its pay, leaning towards
 * higher scores (0.8–1.2× the team's average), in half points, and never over the budget.
 */
export function manualFill(people: AppraisalPerson[], budgetPaise: number): Record<string, number> {
  const out: Record<string, number> = {};
  const ctc = people.reduce((s, p) => s + p.ctcPaise, 0);
  if (!people.length || ctc <= 0 || budgetPaise <= 0) { for (const p of people) out[p.userId] = 0; return out; }
  const avg = people.reduce((s, p) => s + p.score, 0) / people.length;
  const base = (budgetPaise / ctc) * 100;
  const half = (x: number) => Math.floor(x * 2) / 2;
  for (const p of people) out[p.userId] = half(base * (avg > 0 ? Math.max(0.8, Math.min(1.2, p.score / avg)) : 1));
  const total = sumCost(people, out);
  if (total > budgetPaise) for (const p of people) out[p.userId] = half(out[p.userId] * budgetPaise / total);
  return out;
}

// ---------- months and dates

export const MONTHS = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'] as const;
export const MONTH_NAMES: Record<string, string> = { Apr: 'April', May: 'May', Jun: 'June', Jul: 'July', Aug: 'August', Sep: 'September', Oct: 'October', Nov: 'November', Dec: 'December', Jan: 'January', Feb: 'February', Mar: 'March' };
const MONTH_NUM: Record<string, number> = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };

/** India's financial year starting in April of `startYear`: "FY 2026–27". */
export const fyLabel = (startYear: number) => `FY ${startYear}–${String((startYear + 1) % 100).padStart(2, '0')}`;
export const fyKey = (startYear: number) => `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
/** The calendar year a month of the financial year starting in `startYear` falls in. */
export const yearOfMonth = (startYear: number, m: string) => (MONTH_NUM[m] <= 3 ? startYear + 1 : startYear);
/** The cycle id of a month in a financial year: "2027-04". */
export const cycleIdOf = (startYear: number, m: string) => `${yearOfMonth(startYear, m)}-${String(MONTH_NUM[m]).padStart(2, '0')}`;

const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "April 2027" for cycle "2027-04". */
export function cycleLabel(id: string): string {
  const [y, m] = id.split('-').map(Number);
  return `${FULL_MONTHS[m - 1]} ${y}`;
}

/**
 * The cycle's timetable, from its month: budget by the 5th of the month before, heads recommend from
 * the 6th to the 15th, HR reviews from the 16th to the 25th, people see their letters on the 28th,
 * new salaries from the 1st.
 */
export function cycleDates(id: string) {
  const [y, m] = id.split('-').map(Number);
  const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
  const p = SHORT_MONTHS[pm - 1];
  const iso = (d: number) => `${py}-${String(pm).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return {
    effectiveFrom: `${y}-${String(m).padStart(2, '0')}-01`,
    effectiveLabel: `1 ${FULL_MONTHS[m - 1]} ${y}`,
    effectiveShort: `1 ${SHORT_MONTHS[m - 1]} ${y}`,
    budgetBy: `by 5 ${p}`,
    recommend: `6–15 ${p}`,
    review: `16–25 ${p}`,
    reviewBy: `by 25 ${p}`,
    seeAt: `${iso(28)}T10:00`,
    budgetByIso: iso(5),
    /** Who counts: joined before the 1st, six months before the new salaries start. */
    joinedBefore: (() => { const d = new Date(Date.UTC(y, m - 1 - 6, 1)); return d.toISOString().slice(0, 10); })(),
  };
}

/** "28 March 2027, 10:00" for "2027-03-28T10:00". */
export function whenLabel(local: string): string {
  const [d, t] = local.split('T');
  const [y, m, day] = d.split('-').map(Number);
  return `${day} ${FULL_MONTHS[m - 1]} ${y}${t ? ', ' + t.slice(0, 5) : ''}`;
}

/** "1 October 2026" for "2026-10-01". */
export function dayLabel(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${d} ${FULL_MONTHS[m - 1]} ${y}`;
}
