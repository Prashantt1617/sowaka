/**
 * Salaries from a salary register: the sheet a payroll vendor exports, one row
 * per person per month, with what each person is paid for every component.
 *
 * Three things are worked out from it, all for one month of the sheet:
 *  - `planSalaryRegister`: which salary components and templates reproduce it,
 *    and each person's template, yearly CTC and own amounts. Nothing is saved.
 *  - `applySalaryRegister`: saves that plan through the Salary Components,
 *    Salary Templates and Salary details services, exactly as their pages do.
 *  - `runFromRegister` / `checkRunAgainstRegister`: the month's DRAFT run with
 *    the register's paid days and income tax typed in, and that run compared
 *    with the register line by line.
 *
 * The register's own columns are read by their headers and by where they sit
 * (earnings before the gross column, deductions between gross and net, the
 * monthly rates where a register carries them). Every column's reading is
 * returned, and a caller may correct any of them with `mapping`.
 */
import { payHeads, payrollRuns, payslips, salaryStructures, salaryTemplates, users } from '../config/db';
import type { CalculationBasis, PayHeadComponentType } from '../models/payHead.model';
import type { SalaryStructure, StructureOverrides } from '../models/salaryStructure.model';
import type { TemplateStatutoryWages } from '../models/salaryTemplate.model';
import { epfCeilingForPeriod } from '../shared/payroll/statutory-config';
import { createPayHead, deletePayHead } from './payHead.service';
import { statutoryConfigForPeriod } from './payrollConfig.service';
import { payrollPeriodRange } from './payroll-inputs.service';
import { createRun, recomputeRun, requireAdminOrg } from './payrollRun.service';
import { previewSalaryStructure, upsertSalaryStructure } from './salaryStructure.service';
import { createSalaryTemplate, deleteSalaryTemplate } from './salaryTemplate.service';
import { catalogWithStandard } from './standardComponents.service';
import { workStateOf } from './statutorySettings.service';

export class SalaryRegisterError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

type Row = Record<string, string>;

/** How one column of the register is read. */
export type RegisterRole =
  | 'employeeId' | 'name' | 'month' | 'paidDays' | 'lopDays' | 'status' | 'state'
  | 'pf' | 'esi' | 'pt' | 'lwf' | 'incomeTax' | 'gross' | 'net' | 'ignore'
  /** This financial year before the sheet's month: the taxable salary paid, and the TDS deducted (a company new to Sowaka mid-year). */
  | 'ytdGross' | 'ytdTds'
  | `rate:${string}` | `paid:${string}` | `oneTime:${string}` | `deduction:${string}`;

export interface RegisterPerson {
  row: number;
  employeeId: string;
  name: string;
  status?: string;
  state?: string;
  paidDays: number;
  /** Monthly amounts for a full month, in rupees, by component label. */
  rates: Record<string, number>;
  /** What was paid this month, in rupees, by component label. */
  paid: Record<string, number>;
  oneTime: Record<string, number>;
  otherDeductions: Record<string, number>;
  pf: number; esi: number; pt: number; lwf: number; incomeTax: number;
  /** The income tax cell had a figure (0 included); empty: the sheet says nothing about this person's tax. */
  incomeTaxGiven?: boolean;
  /** This financial year before the sheet's month, where the sheet has it: salary paid and TDS deducted, in rupees. */
  ytdGross?: number;
  ytdTds?: number;
  gross: number; net: number;
}

export interface RegisterRead {
  period: string;
  monthDays: number;
  months: string[];
  columns: { header: string; readAs: string }[];
  /** True when the sheet has its own monthly-rate columns; false when rates were worked back from what was paid. */
  hasRates: boolean;
  people: RegisterPerson[];
  skipped: { row: number; who: string; reason: string }[];
}

const key = (h: string) => h.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A cell as a number: "1,25,000", "₹ 4,500.00", "(200)" and "-" are all read; text is NaN. */
export function registerNumber(v: unknown): number {
  const s = String(v ?? '').replace(/[₹,\s]/g, '');
  if (!s || s === '-') return 0;
  const n = Number(s.replace(/^\((.*)\)$/, '-$1'));
  return Number.isFinite(n) ? n : NaN;
}

/** "Nov-2026", "November 2026", "2026-11", "11/2026", "2026-11-30" → "2026-11". */
export function registerMonth(v: unknown): string | null {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return null;
  let m = /^(\d{4})[-/](\d{1,2})(?:[-/]\d{1,2})?/.exec(s);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return `${m[1]}-${m[2].padStart(2, '0')}`;
  m = /^(\d{1,2})[-/](\d{4})$/.exec(s);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) return `${m[2]}-${m[1].padStart(2, '0')}`;
  m = /([a-z]{3})[a-z]*[\s\-/,']*(\d{4}|\d{2})$/.exec(s);
  if (m && MONTHS.includes(m[1])) return `${m[2].length === 2 ? `20${m[2]}` : m[2]}-${String(MONTHS.indexOf(m[1]) + 1).padStart(2, '0')}`;
  return null;
}

const ID = /^((emp|employee|staff|e) ?(no|number|code|id)|emp|code|id)$/;
const NAME = /^((employee|staff|emp) ?name|name|full name)$/;
const EXACT: [RegisterRole, RegExp][] = [
  ['month', /^(month|pay month|salary month|period|pay period|for the month|payroll month)$/],
  ['status', /^(status|employee status)$/],
  ['state', /^(state|work state|pt state)$/],
  ['lopDays', /^(lop|lwop|lop days|lwop days|loss of pay|loss of pay days|absent days|unpaid days)$/],
  ['pf', /^(pf|epf|employee pf|employee epf|pf employee|provident fund|pf amount)$/],
  ['esi', /^(esi|esic|employee esi|esi employee)$/],
  ['pt', /^(pt|ptax|p tax|prof tax|proff tax|professional tax)$/],
  ['lwf', /^(lwf|employee lwf|labour welfare fund|labor welfare fund)$/],
  ['incomeTax', /^(income tax|tds|it|tax|income tax tds|tds deducted)$/],
  ['gross', /^(gross|gross pay|gross salary|gross earning|gross earnings|total earning|total earnings|gross paid)$/],
  ['net', /^(net|net pay|netpay|net salary|net payable|net amount|take home|net paid)$/],
];
/** "TDS So Far This Year", "YTD TDS"; "Salary So Far This Year", "YTD Gross": the year before this month. */
const SO_FAR = /\b(so far|ytd|year to date|this year|till date|to date|before this month|before sowaka)\b/;
const YTD_TDS = /\b(tds|tax)\b/;
const PAID_DAYS = /^(total )?(pay ?days|paid days|payable days|days paid|days payable|present days)$/;
/** "Basic (employer/CTC)", "Basic (Fixed)": a monthly amount for a full month, marked in brackets. */
const RATE_BRACKET = /\(\s*(employer\s*\/\s*ctc|ctc|fixed|rate|monthly|std|standard|structure|master)\s*\)/i;
/** "Fixed Basic", "Basic Rate": marked by a word, and a rate only when the sheet also has the same component without it. */
const RATE_WORD = /^(fixed|rate|std|standard|monthly|master|structure)\s+|\s+(fixed|rate|std|standard|monthly|master)$/i;
const PAID_WORD = /^(earned|paid|actual|payable)\s+|\s+(earned|paid|actual|payable)$/i;
const EMPLOYER_SIDE = /^employer |\bemployer (pf|esi|lwf|cont)|pension|admn|admin charge|edli|\b(esi|pf|epf|eps|edli) wages?\b|total esi|\bcont\b/;
/** Never a salary component, wherever the column sits. */
const NOT_EARNING = /\b(pf|epf|vpf|esi|esic|lwf|tax|tds|ptax|pt|ded|deduction|deductions|advance|loan|recovery|lop|lwop|days?)\b/;
const NOISE = /^(s no|sr no|sl no|sno|gender|father|father s name|dob|doj|dor|dol|date of|company|employee type|department|designation|grade|location|branch|cost cent|comp|pan|aadha|uan|pf ?no|esi ?no|bank|ifsc|account|email|mobile|phone|remark)/;
const ONE_TIME = /^(arr|arrear|arrears)\b|\b(bonus|incentive|over ?time|\bot\b|gift|notice pay|leave encash\w*|gratuity|hold salary|other earning|reimbursement|ex gratia|variable pay)\b/;
const TOTAL_DEDUCTIONS = /^(gross|total) ded/;

/** A column header without its rate marker (or "earned"), for the component's name. */
const baseLabel = (header: string) => header.replace(RATE_BRACKET, '').trim().replace(RATE_WORD, '').replace(PAID_WORD, '').replace(/\s+/g, ' ').trim();
/** A paid column's component: "Earned Basic" is Basic; "Fixed Allowance" keeps its name. */
const paidLabel = (header: string) => header.trim().replace(PAID_WORD, '').replace(/\s+/g, ' ').trim();
const TOKEN_DROP = new Set(['allow', 'allowance', 'allowances', 'and', 'the', 'pay']);
const tokens = (label: string) => key(label).split(' ').filter((t) => t && !TOKEN_DROP.has(t));
/** Two headers that name one component: "CAR MAINTENANCE ALLOW" and "FUEL & CAR MAINTENANCE ALLOW". */
function sameComponent(a: string, b: string, atLeast = 0.5): boolean {
  const x = [...new Set(tokens(a))], y = [...new Set(tokens(b))];
  if (!x.length || !y.length) return false;
  // A register cuts words short: "PERIOD." is "Periodicals".
  const alike = (s: string, t: string) => s === t || (Math.min(s.length, t.length) >= 4 && (s.startsWith(t) || t.startsWith(s)));
  const both = x.filter((t) => y.some((u) => alike(t, u))).length;
  return both / (x.length + y.length - both) >= atLeast;
}

/**
 * Reads the register's rows for one month. `mapping` is header → role, for a
 * column this reads wrongly ("ignore" drops one).
 */
export function readRegister(rows: Row[], opts: { month?: string; mapping?: Record<string, string>; monthDays?: number } = {}): RegisterRead {
  if (!rows.length) throw new SalaryRegisterError(400, 'The sheet has no rows');
  const headers = Object.keys(rows[0]).filter((h) => h !== '__row');
  const numeric = (h: string) => {
    const vals = rows.map((r) => r[h]).filter((v) => String(v ?? '').trim());
    return vals.length > 0 && vals.filter((v) => !Number.isNaN(registerNumber(v))).length / vals.length >= 0.6;
  };
  const roles = new Map<string, RegisterRole>();
  const taken = new Set<string>();
  const set = (h: string, role: RegisterRole) => { roles.set(h, role); if (!role.includes(':') && role !== 'ignore') taken.add(role); };
  const mapped = new Map(Object.entries(opts.mapping ?? {}).map(([h, r]) => [key(h), String(r)]));

  for (const h of headers) {
    const k = key(h);
    const given = mapped.get(k);
    if (given) { set(h, given as RegisterRole); continue; }
    if (SO_FAR.test(k)) { const role = YTD_TDS.test(k) ? 'ytdTds' : 'ytdGross'; if (!taken.has(role)) { set(h, role); continue; } }
    if (!taken.has('employeeId') && ID.test(k)) { set(h, 'employeeId'); continue; }
    if (!taken.has('name') && NAME.test(k)) { set(h, 'name'); continue; }
    const exact = EXACT.find(([role, re]) => re.test(k) && !taken.has(role));
    if (exact) { set(h, exact[0]); continue; }
  }
  // "TOTAL PAYDAYS" over "PAY DAYS" when a register has both (the second leaves arrear days out).
  const dayCols = headers.filter((h) => !roles.has(h) && PAID_DAYS.test(key(h)));
  const paidDaysCol = dayCols.find((h) => /^total/.test(key(h))) ?? dayCols[0];
  if (paidDaysCol && !taken.has('paidDays')) set(paidDaysCol, 'paidDays');

  const at = (role: RegisterRole) => headers.findIndex((h) => roles.get(h) === role);
  const grossAt = at('gross'), netAt = at('net');
  const plainKeys = new Set(headers.filter((h) => !RATE_BRACKET.test(h) && !RATE_WORD.test(h.trim())).map((h) => key(paidLabel(h))));
  const isRate = (h: string) => RATE_BRACKET.test(h) || (RATE_WORD.test(h.trim()) && plainKeys.has(key(baseLabel(h))));
  const marked = headers.map((h, i) => (!roles.has(h) && isRate(h) && !EMPLOYER_SIDE.test(key(baseLabel(h))) && !NOT_EARNING.test(key(baseLabel(h))) && numeric(h) ? i : -1)).filter((i) => i >= 0);
  const rateFrom = marked.length ? Math.min(...marked) : -1, rateTo = marked.length ? Math.max(...marked) : -1;
  headers.forEach((h, i) => {
    if (roles.has(h)) return;
    const k = key(h);
    if (marked.includes(i)) { set(h, `rate:${baseLabel(h)}`); return; }
    if (!numeric(h) || NOISE.test(k) || TOTAL_DEDUCTIONS.test(k) || dayCols.includes(h) || EMPLOYER_SIDE.test(k)) { set(h, 'ignore'); return; }
    // A second column for something already read (a register that repeats PF or LWF on its employer side).
    if (EXACT.some(([, re]) => re.test(k))) { set(h, 'ignore'); return; }
    const between = grossAt >= 0 && i > grossAt && (netAt < 0 || i < netAt);
    if (NOT_EARNING.test(k)) { set(h, between && !/\b(lop|lwop|days?)\b/.test(k) ? `deduction:${h.trim()}` : 'ignore'); return; }
    // An unmarked amount sitting among the rate columns is a rate too (a register that marks most of them).
    if (i > rateFrom && i < rateTo) { set(h, `rate:${h.trim()}`); return; }
    if (grossAt >= 0 && i < grossAt) { set(h, ONE_TIME.test(k) ? `oneTime:${paidLabel(h)}` : `paid:${paidLabel(h)}`); return; }
    if (between) { set(h, `deduction:${h.trim()}`); return; }
    set(h, 'ignore');
  });

  // One label per component: a rate column takes the name of the paid column it belongs to.
  const paidLabels = headers.map((h) => roles.get(h)!).filter((r) => r.startsWith('paid:')).map((r) => r.slice(5));
  for (const h of headers) {
    const r = roles.get(h)!;
    if (!r.startsWith('rate:') || mapped.has(key(h))) continue;
    const label = r.slice(5);
    const match = paidLabels.find((p) => key(p) === key(label)) ?? paidLabels.find((p) => sameComponent(p, label));
    if (match) roles.set(h, `rate:${match}`);
  }
  const hasRates = [...roles.values()].some((r) => r.startsWith('rate:'));
  const idCol = headers[at('employeeId')], nameCol = headers[at('name')], monthCol = headers[at('month')];
  if (!idCol && !nameCol) throw new SalaryRegisterError(400, 'The sheet has no Employee ID or name column');
  if (!hasRates && !paidLabels.length) throw new SalaryRegisterError(400, 'No salary amounts were found in the sheet (earnings sit before a Gross column)');

  const months = monthCol ? [...new Set(rows.map((r) => registerMonth(r[monthCol])).filter((m): m is string => !!m))].sort() : [];
  if (opts.month && months.length && !months.includes(opts.month)) throw new SalaryRegisterError(400, `The sheet has ${months.join(', ')}, not ${opts.month}`);
  const period = opts.month ?? months[months.length - 1];
  if (!period) throw new SalaryRegisterError(400, 'Which month is this register for? The sheet has no month column: say the month (YYYY-MM).');
  const [y, mo] = period.split('-').map(Number);
  const monthDays = opts.monthDays ?? new Date(Date.UTC(y, mo, 0)).getUTCDate();

  const people: RegisterPerson[] = [];
  const skipped: RegisterRead['skipped'] = [];
  for (const r of rows) {
    if (monthCol && registerMonth(r[monthCol]) !== period) continue;
    const employeeId = idCol ? String(r[idCol] ?? '').trim() : '';
    const name = nameCol ? String(r[nameCol] ?? '').trim() : '';
    if (!employeeId && !name) continue;
    const row = Number(r.__row) || 0;
    const p: RegisterPerson = { row, employeeId, name, paidDays: monthDays, rates: {}, paid: {}, oneTime: {}, otherDeductions: {}, pf: 0, esi: 0, pt: 0, lwf: 0, incomeTax: 0, gross: 0, net: 0 };
    let lop: number | undefined, paidDays: number | undefined;
    for (const h of headers) {
      const role = roles.get(h)!;
      if (role === 'ignore' || role === 'employeeId' || role === 'name' || role === 'month') continue;
      if (role === 'status') { p.status = String(r[h] ?? '').trim() || undefined; continue; }
      if (role === 'state') { p.state = String(r[h] ?? '').trim() || undefined; continue; }
      const n = registerNumber(r[h]);
      if (Number.isNaN(n)) continue;
      if (role === 'incomeTax' && String(r[h] ?? '').trim()) p.incomeTaxGiven = true;
      if (role === 'ytdGross' || role === 'ytdTds') { if (String(r[h] ?? '').trim()) p[role] = n; continue; }
      if (role === 'paidDays') paidDays = n;
      else if (role === 'lopDays') lop = n;
      else if (role.startsWith('rate:')) p.rates[role.slice(5)] = (p.rates[role.slice(5)] ?? 0) + n;
      else if (role.startsWith('paid:')) p.paid[role.slice(5)] = (p.paid[role.slice(5)] ?? 0) + n;
      else if (role.startsWith('oneTime:')) { if (n) p.oneTime[role.slice(8)] = n; }
      else if (role.startsWith('deduction:')) { if (n) p.otherDeductions[role.slice(10)] = n; }
      else (p as unknown as Record<string, number>)[role] = n;
    }
    p.paidDays = paidDays ?? (lop !== undefined ? monthDays - lop : monthDays);
    const who = [employeeId, name].filter(Boolean).join(' ');
    if (p.status && /settle|f ?n ?f|left|resign|exit|inactive|separat|terminat/i.test(p.status)) { skipped.push({ row, who, reason: `marked ${p.status} in the register (a settlement, not a monthly salary)` }); continue; }
    if (p.paidDays <= 0) { skipped.push({ row, who, reason: `${p.paidDays} paid days in ${period}` }); continue; }
    // No rate columns: a full month's amount is what was paid, scaled up from the paid days.
    if (!hasRates) for (const [label, v] of Object.entries(p.paid)) p.rates[label] = Math.round((v * monthDays) / p.paidDays);
    for (const label of Object.keys(p.rates)) if (!p.rates[label]) delete p.rates[label];
    for (const label of Object.keys(p.paid)) if (!p.paid[label]) delete p.paid[label];
    if (!Object.values(p.rates).some((v) => v > 0)) { skipped.push({ row, who, reason: 'no salary amounts on this row' }); continue; }
    people.push(p);
  }
  if (!people.length) throw new SalaryRegisterError(400, `No one in the sheet has a salary for ${period}`);
  return { period, monthDays, months, hasRates, people, skipped, columns: headers.map((h) => ({ header: h, readAs: describeRole(roles.get(h)!) })) };
}

function describeRole(role: RegisterRole): string {
  if (role === 'ignore') return 'not used';
  if (role.startsWith('rate:')) return `monthly amount of ${role.slice(5)}`;
  if (role.startsWith('paid:')) return `${role.slice(5)} paid`;
  if (role.startsWith('oneTime:')) return `one-time: ${role.slice(8)}`;
  if (role.startsWith('deduction:')) return `deduction: ${role.slice(10)}`;
  return ({ employeeId: 'Employee ID', name: 'name', month: 'month', paidDays: 'paid days', lopDays: 'loss-of-pay days', status: 'status', state: 'work state', pf: 'PF (employee)', esi: 'ESI (employee)', pt: 'professional tax', lwf: 'LWF (employee)', incomeTax: 'income tax', gross: 'gross pay', net: 'net pay', ytdGross: 'salary paid this year before this month', ytdTds: 'TDS deducted this year before this month' } as Record<string, string>)[role] ?? role;
}

// ————————————————————————————————————————————————————————————————
// The plan
// ————————————————————————————————————————————————————————————————

export interface PlanComponent {
  /** The register's label for it. */
  label: string;
  code: string;
  name: string;
  componentType: PayHeadComponentType;
  /** Already one of the company's components (or a standard one): nothing to create. */
  exists: boolean;
  people: number;
}

export interface PlanTemplate {
  code: string;
  name: string;
  description: string;
  components: { payHeadCode: string; calculation: CalculationBasis }[];
  balancingComponentCode?: string;
  statutoryWages?: TemplateStatutoryWages;
  people: number;
  /** One of the company's templates already, with these very components and rules (PlanOptions.reuseSame): nothing to create. */
  exists?: boolean;
}

export interface PlanPerson {
  userId: string;
  employeeId: string;
  name: string;
  row: number;
  templateCode: string;
  /** A full month's fixed pay, in paise: the yearly CTC is twelve of these (plus employer PF where the company counts it inside CTC). */
  grossMonthlyPaise: number;
  componentValues: Record<string, number>;
  overrides?: StructureOverrides;
}

export interface SalaryRegisterPlan {
  org: string;
  period: string;
  /** The first day of the register's month as the company pays it (26 Nov for a 26th–25th December): salaries apply from it by default. */
  periodStart: string;
  monthDays: number;
  months: string[];
  hasRates: boolean;
  columns: RegisterRead['columns'];
  components: PlanComponent[];
  templates: PlanTemplate[];
  people: PlanPerson[];
  /** What was found to hold, in plain sentences ("HRA is 50% of Basic for all 38"). */
  rules: string[];
  /** In the sheet, matching no one on the roll. */
  unmatched: { row: number; who: string }[];
  skipped: RegisterRead['skipped'];
  /** On the roll (active), not in the sheet: they get no salary from it. */
  notInSheet: { userId: string; name: string; employeeId: string }[];
  /** Already have a salary: this would replace it. */
  replacing: number;
}

const TYPE_OF: [PayHeadComponentType, RegExp][] = [
  ['basic', /^basic( salary| pay| wages?)?$/],
  ['hra', /^(hra|house rent( allowance| allow)?)$/],
  ['conveyance', /^conveyance/],
  ['medical', /^medical/],
  ['telephone', /^(telephone|mobile|communication)/],
  ['lta', /^(lta|leave travel)/],
  ['child_education', /^child/],
  ['special_allowance', /special|residual|balanc|flexi|other allow|preference/],
  ['fixed_allowance', /^fixed allow/],
];
const BALANCING_HINT = /special|residual|fixed allow|balanc|flexi|other allow|preference/;
const titleCase = (label: string) => label.toLowerCase().replace(/\ballow\b\.?/g, 'allowance').replace(/\s+/g, ' ').trim()
  .replace(/(^|[\s&/(-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase()).replace(/\bHra\b/, 'HRA').replace(/\bLta\b/, 'LTA');
const codeOf = (name: string) => name.toUpperCase().replace(/&/g, ' ').replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const pct2 = (x: number) => Math.round(x * 100) / 100;

/** The percentage (two decimals) that gives `part` from `whole` for everyone to the rupee, if one does. */
function commonPercent(pairs: { whole: number; part: number }[]): number | null {
  const usable = pairs.filter((p) => p.whole > 0 && p.part > 0);
  if (!usable.length) return null;
  const guess = pct2(median(usable.map((p) => (p.part / p.whole) * 100)));
  for (const p of [guess, Math.round(guess), pct2(guess + 0.01), pct2(guess - 0.01)]) {
    if (p > 0 && p <= 100 && usable.every((x) => Math.abs(Math.round((x.whole * Math.round(p * 100)) / 10000) - x.part) <= 1)) return p;
  }
  return null;
}

export interface PlanOptions {
  month?: string;
  mapping?: Record<string, string>;
  /** Register label → the component's name in Sowaka ("BOOKS & PERIOD. ALLOW" → "Books & Periodicals Allowance"). */
  names?: Record<string, string>;
  /** The name the templates start with; default "Standard". */
  templateName?: string;
  /**
   * People not on the roll yet whom the same step adds first (payroll from a sheet: the import runs, then the
   * salaries), so the plan can show their templates before anyone exists. Their userId is a placeholder.
   */
  extraRoll?: { userId: string; name: string; employeeId: string }[];
  /** Only these sheet rows (by Employee ID, lower-case): the rest are left out of the plan without a word. */
  onlyIds?: Set<string>;
  /**
   * A template the company already has with the very same components, rules and PF wage is used as it is
   * instead of a copy under a new name (payroll from a sheet, month after month).
   */
  reuseSame?: boolean;
}

export async function planSalaryRegister(adminUserId: string, rows: Row[], opts: PlanOptions = {}): Promise<SalaryRegisterPlan> {
  const org = await requireAdminOrg(adminUserId);
  const month = opts.month && /^\d{4}-\d{2}$/.test(opts.month) ? opts.month : undefined;
  let read = readRegister(rows, { month, mapping: opts.mapping });
  // The company's own pay period decides how many days a full month is (a 26th-to-25th cycle is not the calendar month).
  const range = await payrollPeriodRange(org, read.period);
  const cycleDays = Math.round((range.end.getTime() - range.start.getTime()) / 86_400_000) + 1;
  if (cycleDays !== read.monthDays) read = readRegister(rows, { month: read.period, mapping: opts.mapping, monthDays: cycleDays });

  const roll: { userId: string; name?: string; employeeId?: string }[] = [
    ...(await users().find({ org, lifecycleStatus: { $nin: ['offboarded', 'terminated'] }, hiddenFromDirectory: { $ne: true } }, { projection: { _id: 0, userId: 1, name: 1, employeeId: 1 } }).toArray()),
    ...(opts.extraRoll ?? []),
  ];
  if (opts.onlyIds) read = { ...read, people: read.people.filter((p) => opts.onlyIds!.has(p.employeeId.toLowerCase())) };
  const byId = new Map(roll.filter((u) => u.employeeId).map((u) => [String(u.employeeId).trim().toLowerCase(), u]));
  const byName = new Map<string, typeof roll[number] | null>();
  for (const u of roll) { const k = key(u.name ?? ''); byName.set(k, byName.has(k) ? null : u); }
  const matched: { p: RegisterPerson; userId: string; name: string }[] = [];
  const unmatched: SalaryRegisterPlan['unmatched'] = [];
  for (const p of read.people) {
    const u = (p.employeeId && byId.get(p.employeeId.toLowerCase())) || (!p.employeeId && p.name ? byName.get(key(p.name)) : undefined);
    if (u) matched.push({ p, userId: u.userId, name: u.name ?? p.name });
    else unmatched.push({ row: p.row, who: [p.employeeId, p.name].filter(Boolean).join(' ') });
  }
  if (!matched.length) throw new SalaryRegisterError(400, `No one in the sheet matches an employee here (by Employee ID${read.people[0].employeeId ? `, e.g. ${read.people[0].employeeId}` : ' or name'})`);
  const seen = new Set(matched.map((m) => m.userId));
  const notInSheet = roll.filter((u) => !seen.has(u.userId)).map((u) => ({ userId: u.userId, name: u.name ?? '', employeeId: String(u.employeeId ?? '') }));

  // —— Components: the company's own, a standard one, or a new one ——
  const { all: catalog, own } = await catalogWithStandard(org);
  const ownCodes = new Set(own.map((h) => h.code));
  const labels = [...new Set(matched.flatMap((m) => Object.keys(m.p.rates)))];
  const typeOf = (label: string): PayHeadComponentType => TYPE_OF.find(([, re]) => re.test(key(label)))?.[0] ?? 'other';
  const renamed = new Map(Object.entries(opts.names ?? {}).map(([l, n]) => [key(l), String(n).trim()]));
  const usedCodes = new Set<string>();
  const components: PlanComponent[] = labels.map((label) => {
    const type = typeOf(label);
    const name = renamed.get(key(label)) || titleCase(label);
    const earnings = catalog.filter((h) => h.category === 'earning' && h.recurrence !== 'one_time');
    const hit = (type === 'basic' || type === 'hra' ? earnings.find((h) => h.componentType === type) : undefined)
      ?? earnings.find((h) => !usedCodes.has(h.code) && [h.name, h.payslipName ?? ''].some((n) => key(n) === key(name) || key(n) === key(label)))
      ?? earnings.find((h) => !usedCodes.has(h.code) && h.code === codeOf(name))
      // One of the company's own components under a shorter or longer name ("BOOKS & PERIOD. ALLOW" is its Books & Periodicals Allowance).
      ?? earnings.find((h) => ownCodes.has(h.code) && !usedCodes.has(h.code) && h.componentType !== 'basic' && h.componentType !== 'hra' && [name, label].some((n) => sameComponent(h.name, n, 0.6)));
    let code = hit?.code ?? codeOf(name);
    for (let n = 2; !hit && (usedCodes.has(code) || catalog.some((h) => h.code === code)); n++) code = `${codeOf(name).slice(0, 37)}_${n}`;
    usedCodes.add(code);
    return { label, code, name: hit?.name ?? name, componentType: hit?.componentType ?? type, exists: Boolean(hit), people: matched.filter((m) => m.p.rates[label] > 0).length };
  });
  const comp = new Map(components.map((c) => [c.label, c]));
  const basic = components.find((c) => c.componentType === 'basic');
  const hra = components.find((c) => c.componentType === 'hra');
  if (!basic) throw new SalaryRegisterError(400, `No Basic column was found among: ${labels.join(', ')}. Say which column is Basic.`);

  // —— The rules that hold for everyone ——
  const rules: string[] = [];
  const gross = (p: RegisterPerson) => Object.values(p.rates).reduce((a, b) => a + b, 0);
  const everyone = matched.length;
  const core = components.filter((c) => c.people === everyone);
  const extras = components.filter((c) => c.people < everyone);
  const balancing = core.filter((c) => c !== basic && c !== hra).sort((a, b) => Number(BALANCING_HINT.test(key(b.label))) - Number(BALANCING_HINT.test(key(a.label)))
    || matched.reduce((t, m) => t + m.p.rates[b.label], 0) - matched.reduce((t, m) => t + m.p.rates[a.label], 0))[0];
  const basicPct = commonPercent(matched.map((m) => ({ whole: gross(m.p), part: m.p.rates[basic.label] ?? 0 })));
  const hraPct = hra ? commonPercent(matched.filter((m) => m.p.rates[hra.label]).map((m) => ({ whole: m.p.rates[basic.label] ?? 0, part: m.p.rates[hra.label] }))) : null;
  if (basicPct) rules.push(`Basic is ${basicPct}% of the monthly fixed pay for all ${everyone}.`);
  else rules.push(`Basic is not one percentage of pay for everyone, so each person keeps their own Basic amount (the template's ${Math.round(median(matched.map((m) => ((m.p.rates[basic.label] ?? 0) / gross(m.p)) * 100)))}% of CTC applies only until one is set).`);
  if (hra) rules.push(hraPct ? `${hra.name} is ${hraPct}% of Basic for all ${matched.filter((m) => m.p.rates[hra.label]).length} who get it.` : `${hra.name} is not one percentage of Basic, so each person keeps their own amount.`);
  if (balancing) rules.push(`${balancing.name} takes what is left of the monthly pay after the other components.`);

  // —— PF wage, from what the register deducted ——
  let statutoryWages: TemplateStatutoryWages | undefined;
  const withPf = matched.filter((m) => m.p.pf > 0);
  if (withPf.length) {
    const config = await statutoryConfigForPeriod(read.period);
    const ceiling = Math.round(epfCeilingForPeriod(config, read.period) / 100);
    const paidOf = (p: RegisterPerson, label: string) => p.paid[label] ?? Math.round((p.rates[label] * p.paidDays) / read.monthDays);
    const wageOf = (p: RegisterPerson, use: (c: PlanComponent) => boolean) => components.filter(use).reduce((t, c) => t + (p.rates[c.label] ? paidOf(p, c.label) : 0), 0);
    const candidates: { text: string; use: (c: PlanComponent) => boolean; capped: boolean }[] = [
      { text: 'Basic only, up to the PF ceiling', use: (c) => c === basic, capped: true },
      { text: `every earning except ${hra?.name ?? 'HRA'}, up to the PF ceiling`, use: (c) => c !== hra, capped: true },
      { text: 'every earning, up to the PF ceiling', use: () => true, capped: true },
      { text: 'Basic only, with no ceiling', use: (c) => c === basic, capped: false },
    ];
    const fit = candidates.map((c) => ({ c, n: withPf.filter((m) => Math.abs(Math.round(0.12 * (c.capped ? Math.min(wageOf(m.p, c.use), ceiling) : wageOf(m.p, c.use))) - m.p.pf) <= 1).length })).sort((a, b) => b.n - a.n)[0];
    if (fit.n / withPf.length >= 0.9) {
      statutoryWages = { pfComponents: components.filter(fit.c.use).map((c) => c.code), pfWageMode: fit.c.capped ? 'ceiling' : 'actual' };
      rules.push(`PF is 12% of ${fit.c.text} (₹${ceiling.toLocaleString('en-IN')} in ${read.period}): this gives the register's PF for ${fit.n} of ${withPf.length}.`);
    } else rules.push(`The register's PF follows no single rule Sowaka knows (the best fits ${fit.n} of ${withPf.length}); the company's own PF settings are left as they are.`);
  }

  // —— Templates: one for the components everyone has; one more when some people have extra ones ——
  const existing = await salaryTemplates().find({ org }, { projection: { code: 1, name: 1, components: 1, balancingComponentCode: 1, statutoryWages: 1, active: 1 } }).toArray();
  // A template's shape as saved and as planned, read the same way (a saved one may carry extra or missing empty fields).
  type Shape = { components?: { payHeadCode: string; calculation?: Partial<CalculationBasis> & { percent?: number; base?: string; amountPaise?: number } }[]; balancingComponentCode?: string; statutoryWages?: TemplateStatutoryWages };
  const shapeOf = (t: Shape) => JSON.stringify([
    (t.components ?? []).map((c) => [c.payHeadCode, c.calculation?.mode ?? null, c.calculation?.percent ?? null, c.calculation?.base ?? null, c.calculation?.amountPaise ?? null]),
    t.balancingComponentCode ?? null,
    [...(t.statutoryWages?.pfComponents ?? [])].sort(), t.statutoryWages?.pfWageMode ?? null,
  ]);
  const existingTemplates = new Set(existing.map((t) => t.code));
  const freeCode = (name: string) => { let c = codeOf(name); for (let n = 2; existingTemplates.has(c); n++) c = `${codeOf(name).slice(0, 37)}_${n}`; existingTemplates.add(c); return c; };
  // Two templates with one name can't be told apart on the Salary Templates page: when the company already has
  // one by either name, both new ones carry the register's month ("Standard Dec 2026"), then a number if need be.
  const takenNames = new Set(existing.map((t) => key(String(t.name ?? ''))));
  const clash = (b: string) => takenNames.has(key(b)) || takenNames.has(key(`${b} with allowances`));
  const [py, pm] = read.period.split('-').map(Number);
  const monthWord = `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][pm - 1]} ${py}`;
  let base = (opts.templateName ?? 'Standard').trim().slice(0, 40) || 'Standard';
  if (clash(base)) { const dated = `${base.slice(0, 31)} ${monthWord}`; base = dated; for (let n = 2; clash(base); n++) base = `${dated} ${n}`; }
  const calcFor = (c: PlanComponent): CalculationBasis =>
    c === basic ? { mode: 'percentage', percent: basicPct ?? Math.min(100, Math.max(1, Math.round(median(matched.map((m) => ((m.p.rates[basic.label] ?? 0) / gross(m.p)) * 100))))), base: 'ctc' }
      : c === hra && hraPct ? { mode: 'percentage', percent: hraPct, base: 'basic' }
        : { mode: 'flat_amount' };
  const ordered = (list: PlanComponent[]) => [...list.filter((c) => c !== balancing), ...(balancing && list.includes(balancing) ? [balancing] : [])];
  const template = (name: string, list: PlanComponent[], people: number, description: string): PlanTemplate => {
    const cs = ordered(list);
    const shape = {
      components: cs.map((c) => ({ payHeadCode: c.code, calculation: calcFor(c) })),
      ...(balancing ? { balancingComponentCode: balancing.code } : {}),
      ...(statutoryWages ? { statutoryWages: { ...statutoryWages, pfComponents: statutoryWages.pfComponents?.filter((code) => cs.some((c) => c.code === code)) } } : {}),
    };
    const same = opts.reuseSame ? existing.find((t) => t.active !== false && shapeOf(t as Shape) === shapeOf(shape as Shape)) : undefined;
    if (same) return { code: same.code, name: String(same.name ?? same.code), description, people, ...shape, exists: true };
    return { code: freeCode(name), name, description, people, ...shape };
  };
  const hasExtras = (p: RegisterPerson) => extras.some((c) => p.rates[c.label] > 0);
  const plain = matched.filter((m) => !hasExtras(m.p)).length;
  const how = `${basicPct ? `Basic at ${basicPct}% of CTC` : 'Basic at each person\'s own amount'}${hra ? `, ${hra.name} at ${hraPct ? `${hraPct}% of Basic` : 'each person\'s own amount'}` : ''}${balancing ? `, the rest as ${balancing.name}` : ''}`;
  const templates: PlanTemplate[] = [];
  const standard = plain > 0 || !extras.length ? template(base, core, plain, `${how}. From the ${read.period} salary register.`) : null;
  if (standard) templates.push(standard);
  const withExtras = extras.length ? template(`${base} with allowances`, [...core, ...extras], everyone - plain, `${how}, plus the allowances a person has (${extras.map((c) => c.name).join(', ')}), each at the person's own amount. From the ${read.period} salary register.`) : null;
  if (withExtras) templates.push(withExtras);

  // —— Each person: their template, a full month's pay, and the amounts that are theirs alone ——
  const people: PlanPerson[] = matched.map(({ p, userId, name }) => {
    const t = hasExtras(p) ? withExtras! : standard!;
    const values: Record<string, number> = {};
    const edit: Record<string, CalculationBasis> = {};
    for (const [label, rupees] of Object.entries(p.rates)) {
      const c = comp.get(label)!;
      if (c === balancing) continue;
      const calc = t.components.find((x) => x.payHeadCode === c.code)!.calculation;
      if (calc.mode === 'flat_amount') values[c.code] = Math.round(rupees * 100);
      // Basic and HRA take a fixed amount or a percentage on a template, never a per-person one: theirs goes on the person.
      else if ((c === basic && !basicPct) || (c === hra && !hraPct)) edit[c.code] = { mode: 'flat_per_month', amountPaise: Math.round(rupees * 100) };
    }
    const remove = t === withExtras ? extras.filter((c) => !(p.rates[c.label] > 0)).map((c) => c.code) : [];
    const overrides: StructureOverrides = { ...(Object.keys(edit).length ? { edit } : {}), ...(remove.length ? { remove } : {}) };
    return { userId, employeeId: p.employeeId, name, row: p.row, templateCode: t.code, grossMonthlyPaise: Math.round(gross(p) * 100), componentValues: values, ...(Object.keys(overrides).length ? { overrides } : {}) };
  });
  const replacing = await salaryStructures().countDocuments({ org, userId: { $in: people.map((p) => p.userId) }, salaryTemplateCode: { $exists: true, $ne: '' } } as never);
  return { org, period: read.period, periodStart: range.from, monthDays: read.monthDays, months: read.months, hasRates: read.hasRates, columns: read.columns, components, templates, people, rules, unmatched, skipped: read.skipped, notInSheet, replacing };
}

// ————————————————————————————————————————————————————————————————
// Saving the plan
// ————————————————————————————————————————————————————————————————

export interface AppliedRegister {
  componentsCreated: string[];
  templatesCreated: string[];
  saved: number;
  failed: { name: string; message: string }[];
  /** Each person's salary as it stood before, for Undo (null: they had none). */
  before: { userId: string; name: string; structure: Pick<SalaryStructure, 'salaryTemplateCode' | 'annualCtcPaise' | 'componentValues' | 'overrides' | 'status'> | null }[];
}

/** Saves a plan: missing components, the templates, then everyone's salary from `from` (YYYY-MM-DD). */
export async function applySalaryRegister(adminUserId: string, plan: Pick<SalaryRegisterPlan, 'components' | 'templates' | 'people'>, from: string, opts: { revision?: boolean } = {}): Promise<AppliedRegister> {
  const org = await requireAdminOrg(adminUserId);
  const out: AppliedRegister = { componentsCreated: [], templatesCreated: [], saved: 0, failed: [], before: [] };
  for (const c of plan.components.filter((x) => !x.exists)) {
    if (await payHeads().findOne({ org, code: c.code }, { projection: { _id: 1 } })) continue;
    await createPayHead(adminUserId, {
      code: c.code, name: c.name, payslipName: c.name, category: 'earning', componentType: c.componentType, calculation: { mode: 'flat_amount' },
      considerForEpf: { consider: true, condition: 'always' }, considerForEsi: { consider: true }, taxable: true, prorate: true, partOfStructure: true, showInPayslip: true, recurrence: 'recurring', active: true,
    });
    out.componentsCreated.push(c.code);
  }
  for (const t of plan.templates) {
    if (t.exists) continue;
    if (await salaryTemplates().findOne({ org, code: t.code }, { projection: { _id: 1 } })) continue;
    await createSalaryTemplate(adminUserId, { code: t.code, name: t.name, description: t.description, components: t.components, balancingComponentCode: t.balancingComponentCode, statutoryWages: t.statutoryWages, active: true });
    out.templatesCreated.push(t.code);
  }
  const existing = new Map((await salaryStructures().find({ org, userId: { $in: plan.people.map((p) => p.userId) } }).toArray()).map((s) => [s.userId, s]));
  for (const p of plan.people) {
    const was = existing.get(p.userId);
    try {
      // A correction replaces the salary for the whole of its history; a revision (a raise) pays the days before `from` on the old one.
      const input = { salaryTemplateCode: p.templateCode, componentValues: p.componentValues, overrides: p.overrides ?? {}, effectiveFrom: from, status: 'active', ...(opts.revision ? {} : { revisionKind: 'correction' }) };
      // Where the company counts employer PF inside CTC, the CTC is the fixed pay plus that, so the balancing component lands on the register's amount.
      const first = await previewSalaryStructure(adminUserId, p.userId, { ...input, annualCtcPaise: p.grossMonthlyPaise * 12 });
      const inside = first.computed?.includedInCtcPaise ?? 0;
      await upsertSalaryStructure(adminUserId, p.userId, { ...input, annualCtcPaise: (p.grossMonthlyPaise + inside) * 12 });
      out.before.push({ userId: p.userId, name: p.name, structure: was ? { salaryTemplateCode: was.salaryTemplateCode, annualCtcPaise: was.annualCtcPaise, componentValues: was.componentValues, overrides: was.overrides, status: was.status } : null });
      out.saved++;
    } catch (e) { out.failed.push({ name: p.name, message: (e as Error).message }); }
  }
  return out;
}

/** Whether a person's salary already is what the plan would set (template, own amounts and changes, yearly CTC). */
export async function salaryMatches(adminUserId: string, p: PlanPerson, s: Pick<SalaryStructure, 'salaryTemplateCode' | 'annualCtcPaise' | 'componentValues' | 'overrides'>): Promise<boolean> {
  const norm = (v: unknown) => JSON.stringify(v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined && !(Array.isArray(x) && !x.length) && !(x && typeof x === 'object' && !Array.isArray(x) && !Object.keys(x).length)).sort(([a], [b]) => a.localeCompare(b))) : {});
  if (s.salaryTemplateCode !== p.templateCode || norm(s.componentValues) !== norm(p.componentValues) || norm(s.overrides) !== norm(p.overrides)) return false;
  if (s.annualCtcPaise === p.grossMonthlyPaise * 12) return true;
  // Where employer PF counts inside CTC, the CTC is the fixed pay plus that (as applySalaryRegister sets it).
  const first = await previewSalaryStructure(adminUserId, p.userId, { salaryTemplateCode: p.templateCode, componentValues: p.componentValues, overrides: p.overrides ?? {}, annualCtcPaise: p.grossMonthlyPaise * 12 });
  return s.annualCtcPaise === (p.grossMonthlyPaise + (first.computed?.includedInCtcPaise ?? 0)) * 12;
}

/** Puts back what `applySalaryRegister` changed: each salary as it was, then the templates and components it made (when nothing else uses them). */
export async function undoSalaryRegister(adminUserId: string, applied: Pick<AppliedRegister, 'before' | 'templatesCreated' | 'componentsCreated'>): Promise<{ restored: number; removed: number; kept: string[] }> {
  const org = await requireAdminOrg(adminUserId);
  let restored = 0, removed = 0;
  const kept: string[] = [];
  for (const b of applied.before) {
    if (b.structure?.salaryTemplateCode) {
      await upsertSalaryStructure(adminUserId, b.userId, { salaryTemplateCode: b.structure.salaryTemplateCode, annualCtcPaise: b.structure.annualCtcPaise, componentValues: b.structure.componentValues ?? {}, overrides: b.structure.overrides ?? {}, status: b.structure.status, revisionKind: 'correction' });
      restored++;
    } else { await salaryStructures().deleteOne({ org, userId: b.userId }); removed++; }
  }
  for (const code of applied.templatesCreated) { try { await deleteSalaryTemplate(adminUserId, code); } catch (e) { kept.push(`template ${code} (${(e as Error).message})`); } }
  for (const code of applied.componentsCreated) {
    const head = await payHeads().findOne({ org, code }, { projection: { _id: 1 } });
    if (!head) continue;
    try { await deletePayHead(adminUserId, head._id.toHexString()); } catch (e) { kept.push(`component ${code} (${(e as Error).message})`); }
  }
  return { restored, removed, kept };
}

// ————————————————————————————————————————————————————————————————
// The month's run from the register, and the run against the register
// ————————————————————————————————————————————————————————————————

async function matchedPeople(org: string, read: RegisterRead) {
  const roll = await users().find({ org, hiddenFromDirectory: { $ne: true } }, { projection: { _id: 0, userId: 1, name: 1, employeeId: 1, state: 1, location: 1 } }).toArray();
  const byId = new Map(roll.filter((u) => u.employeeId).map((u) => [String(u.employeeId).trim().toLowerCase(), u]));
  return read.people.map((p) => ({ p, user: p.employeeId ? byId.get(p.employeeId.toLowerCase()) : undefined })).filter((x): x is { p: RegisterPerson; user: typeof roll[number] } => !!x.user);
}

/** A one-time column that is overtime pay. */
export const OVERTIME = /\b(over ?time|ot)\b/;
/** A one-time column that is money paid back. */
export const REIMBURSEMENT = /\breimburse\w*\b/;

/** What `runFromRegister` would type on the month's draft run: loss-of-pay days, income tax (and, asked for, overtime) per person, as the register has them. */

export async function registerRunInputs(adminUserId: string, rows: Row[], opts: { month?: string; mapping?: Record<string, string>; withOvertime?: boolean; blankTaxUntyped?: boolean } = {}) {
  const org = await requireAdminOrg(adminUserId);
  const first = readRegister(rows, opts);
  const range = await payrollPeriodRange(org, first.period);
  const days = Math.round((range.end.getTime() - range.start.getTime()) / 86_400_000) + 1;
  const read = days === first.monthDays ? first : readRegister(rows, { ...opts, month: first.period, monthDays: days });
  const people = await matchedPeople(org, read);
  const withSalary = new Set((await salaryStructures().find({ org, status: 'active', userId: { $in: people.map((x) => x.user.userId) } }, { projection: { userId: 1 } }).toArray()).map((s) => s.userId));
  const lopDays: Record<string, number> = {}, incomeTaxPaise: Record<string, number> = {}, overtimePaise: Record<string, number> = {};
  for (const { p, user } of people) {
    if (!withSalary.has(user.userId)) continue;
    lopDays[user.userId] = Math.max(0, read.monthDays - p.paidDays);
    // From a sheet (opts.blankTaxUntyped) an empty tax cell types nothing: the company's TDS engine works it out.
    // A vendor's register types it as it is (an empty cell there is no tax deducted).
    if (p.incomeTaxGiven || !opts.blankTaxUntyped) incomeTaxPaise[user.userId] = Math.round(p.incomeTax * 100);
    const ot = Object.entries(p.oneTime).filter(([label]) => OVERTIME.test(key(label))).reduce((t, [, v]) => t + v, 0);
    if (opts.withOvertime && ot > 0) overtimePaise[user.userId] = Math.round(ot * 100);
  }
  const existing = await payrollRuns().findOne({ org, period: read.period, status: { $ne: 'rejected' } }, { projection: { status: 1 } });
  return {
    org, period: read.period, monthDays: read.monthDays, lopDays, incomeTaxPaise, overtimePaise, people: Object.keys(lopDays).length,
    withLop: Object.values(lopDays).filter((d) => d > 0).length, withTax: Object.values(incomeTaxPaise).filter((t) => t > 0).length,
    noSalary: people.filter((x) => !withSalary.has(x.user.userId)).map((x) => x.user.name ?? x.p.name),
    run: existing ? { id: existing._id.toHexString(), status: existing.status } : null,
  };
}

/** Makes the month's draft run (or recalculates the draft) with the register's paid days and income tax. */
export async function runFromRegister(adminUserId: string, input: { period: string; lopDays: Record<string, number>; incomeTaxPaise: Record<string, number>; overtimePaise?: Record<string, number> }) {
  const org = await requireAdminOrg(adminUserId);
  const existing = await payrollRuns().findOne({ org, period: input.period, status: { $ne: 'rejected' } });
  if (existing && existing.status !== 'draft') throw new SalaryRegisterError(409, `${input.period}'s run is ${existing.status}; only a draft can be calculated again`);
  if (existing) {
    await recomputeRun(adminUserId, existing._id.toHexString(), { lopDays: input.lopDays, incomeTaxPaise: input.incomeTaxPaise, ...(input.overtimePaise ? { overtimePaise: input.overtimePaise } : {}), people: Object.keys(input.lopDays), reason: 'From the salary register' });
    return { made: false, payslips: await payslips().countDocuments({ org, runId: existing._id.toHexString() }) };
  }
  const r = await createRun(adminUserId, { period: input.period, lopDays: input.lopDays, incomeTaxPaise: input.incomeTaxPaise, ...(input.overtimePaise ? { overtimePaise: input.overtimePaise } : {}) });
  return { made: true, payslips: r.payslipCount };
}

export interface RegisterCheck {
  period: string;
  run: { status: string; payslips: number } | null;
  compared: number;
  matching: number;
  /** How many people match on each line. */
  lines: Record<string, number>;
  differences: { employeeId: string; name: string; line: string; register: number; sowaka: number; why?: string }[];
  /** In the register with a salary row, without a payslip on the run. */
  noPayslip: string[];
}

/** The month's run against the register: each earning, gross, PF, ESI, PT, LWF, income tax and net pay, to the rupee. */
export async function checkRunAgainstRegister(adminUserId: string, rows: Row[], opts: { month?: string; mapping?: Record<string, string> } = {}): Promise<RegisterCheck> {
  const org = await requireAdminOrg(adminUserId);
  const plan = await planSalaryRegister(adminUserId, rows, opts).catch(() => null);
  const read = readRegister(rows, { ...opts, ...(plan ? { month: plan.period, monthDays: plan.monthDays } : {}) });
  const run = await payrollRuns().findOne({ org, period: read.period, status: { $ne: 'rejected' } });
  const out: RegisterCheck = { period: read.period, run: null, compared: 0, matching: 0, lines: {}, differences: [], noPayslip: [] };
  if (!run) return out;
  const slips = await payslips().find({ org, runId: run._id.toHexString() }).toArray();
  out.run = { status: run.status, payslips: slips.length };
  const byUser = new Map(slips.map((s) => [s.userId, s]));
  const nameOfCode = new Map((await catalogWithStandard(org)).all.map((h) => [h.code, h.name]));
  const codeOfLabel = new Map((plan?.components ?? []).map((c) => [c.label, c.code]));
  const R = (paise: number | undefined) => Math.round((paise ?? 0) / 100);
  for (const { p, user } of await matchedPeople(org, read)) {
    const s = byUser.get(user.userId);
    if (!s) { out.noPayslip.push(user.name ?? p.name); continue; }
    out.compared++;
    const ded = (k: string) => R(s.deductions?.find((d) => d.key === k)?.amountPaise);
    const tax = R(s.deductions?.find((d) => /income.?tax|tds/i.test(`${d.key} ${d.name}`))?.amountPaise);
    const oneTime = Object.values(p.oneTime).reduce((a, b) => a + b, 0);
    const pairs: [string, number, number, string?][] = [];
    const used = new Set<string>();
    for (const [label, v] of Object.entries(p.paid)) {
      const code = codeOfLabel.get(label);
      const free = (s.earnings ?? []).filter((e) => !used.has(e.code));
      const line = free.find((e) => e.code === code)
        ?? free.find((e) => key(e.name) === key(titleCase(label)) || sameComponent(e.name, label))
        // Named differently in the register: the one line left with exactly this amount.
        ?? ((same) => (same.length === 1 ? same[0] : undefined))(free.filter((e) => Math.abs(R(e.paidPaise) - v) <= 1 && !Object.keys(p.paid).some((l) => codeOfLabel.get(l) === e.code)));
      if (line) used.add(line.code);
      pairs.push([line?.name ?? (code ? nameOfCode.get(code) ?? label : label), v, R(line?.paidPaise)]);
    }
    const state = workStateOf(user) ?? '';
    const stateNote = p.state && state && key(p.state) !== key(state) ? `the register pays them under ${titleCase(p.state)}; their work state here is ${state}` : undefined;
    pairs.push(['Gross pay', p.gross - oneTime, R(s.grossPaise)], ['PF', p.pf, ded('epf')], ['ESI', p.esi, ded('esi')], ['Professional tax', p.pt, ded('pt'), stateNote], ['LWF', p.lwf, ded('lwf'), stateNote], ['Income tax', p.incomeTax, tax]);
    // Net pay as the register has it, less its own one-time earnings and other deductions (bonus, arrears, advances), which a monthly salary does not carry.
    const otherDed = Object.values(p.otherDeductions).reduce((a, b) => a + b, 0);
    pairs.push(['Net pay', p.net - oneTime + otherDed, R(s.netPaise)]);
    let ok = true;
    for (const [line, reg, sow, why] of pairs) {
      const same = Math.abs(reg - sow) <= 1;
      out.lines[line] = (out.lines[line] ?? 0) + (same ? 1 : 0);
      if (!same) { ok = false; out.differences.push({ employeeId: p.employeeId, name: user.name ?? p.name, line, register: reg, sowaka: sow, ...(why ? { why } : line === 'Net pay' && stateNote ? { why: stateNote } : {}) }); }
    }
    if (ok) out.matching++;
  }
  return out;
}

export const registerPlural = plural;
