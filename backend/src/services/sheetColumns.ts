/**
 * Reading a sheet in whatever layout it arrives in (7 Dec 2026: an Excel given to Suwi to add employees
 * was not read, because its columns were not worded as Import's template words them).
 *
 * Nothing here touches the database: it is the vocabulary and the value readers shared by People › Import
 * (employeeImport.service), the leave balance import and Suwi's sheet reader (suwi/sheet.ts):
 *   - which field a header means when it is not one of Import's exact names ("Emp. Name", "Official Mail ID",
 *     "D.O.J", "Reporting Head"), checked against what the column actually holds;
 *   - dates in the forms sheets carry them (01-Apr-24, April 1, 2024, 2024/04/01, a trailing time, an Excel
 *     day number), and whether a column is written month first;
 *   - phone numbers, names in capitals, employment types and "left the company" markers.
 */

// Matching never depends on case, spacing or punctuation.
export const norm = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** A header as compared: lower case, words only, anything in brackets dropped ("DOJ (MM/DD/YY)" is "doj"). */
export const headerKey = (h: string) => norm(String(h ?? '').replace(/\([^)]*\)/g, ' '));

/** The fields a header can be read as loosely. Pay figures and salary templates are never guessed. */
export type LooseField = 'employeeId' | 'name' | 'email' | 'phone' | 'gender' | 'birthday' | 'joiningDate' | 'designation'
  | 'department' | 'location' | 'state' | 'branch' | 'employeeType' | 'manager' | 'pan' | 'uan' | 'ifsc';

// About someone else (a manager, a relative, a nominee) or something else (a bank, a previous employer).
const OTHER_PERSON = /\b(manager|reporting|supervisor|approver|father|mother|spouse|husband|wife|guardian|nominee|emergency|relative|referr\w*|reference|hr|buddy|mentor|interviewer|recruiter)\b/;
const NOT_OWN_NAME = /\b(bank|branch|company|client|project|department|dept|designation|team|shift|template|holder|beneficiary|user ?name|login|file|document|college|school|university|degree|previous|prev|last employer)\b/;

/** In order: the first rule a header passes is what it is read as. `not` rules out near misses. */
const LOOSE: { field: LooseField; is: RegExp; not?: RegExp }[] = [
  { field: 'manager', is: /\b(reporting (manager|head|person|officer|authority|to)|reports to|line manager|manager|supervisor|team lead|rm|l1 manager)\b/, not: /\b(hr|skip|functional|dotted|second|l2|l3|department|designation|is manager)\b/ },
  { field: 'employeeId', is: /\b(emp|employee|staff|associate|personnel|payroll|worker|member|ee)\b.*\b(id|code|no|number|num)\b|^(empid|empcode|empno|ecode|employeeid|employeecode|staffid|staffcode)$|^(id|code)( no| number)?$/, not: /\b(aadhaar|aadhar|pan|uan|esi|esic|pf|epf|bank|account|biometric|card|device|tax|passport|voter|licen[cs]e|contact|mobile|phone|cell|e ?mail|mail|name|type|status|category|date|grade|dept|department|designation|leave|leaves|days|children|dependents?)\b/ },
  { field: 'email', is: /\b(e ?mail|mail id|email ?id)\b/, not: /\b(personal|private|alternate|alternative|secondary|other|home)\b/ },
  { field: 'phone', is: /\b(mobile|phone|contact|cell|mob|whatsapp)\b/, not: /\b(alternate|alternative|secondary|landline|home|office|extension|ext|person)\b/ },
  { field: 'joiningDate', is: /\b(doj|d o j|joining|joined|join|hire|hired|hiring|start date|commencement)\b/, not: /\b(confirm\w*|relieving|exit|leaving|resign\w*|birth|group|previous|prev|last|probation|end|letter|bonus|kit|form|status|location|contract|project|shift|leave|policy|insurance)\b/ },
  { field: 'birthday', is: /\b(dob|d o b|birth|birthday|born)\b/, not: /\b(child|kid|son|daughter|place|certificate|anniversary)\b/ },
  { field: 'gender', is: /\b(gender|sex)\b/ },
  { field: 'employeeType', is: /\b(employment type|employee type|emp type|type of employment|nature of employment|employee category|emp category|employment category|worker type|staff type|category)\b/, not: /\b(leave|shift|salary|pay|tax|expense|claim)\b/ },
  { field: 'designation', is: /\b(designation|desig|desg|job title|position|job role|role|title|post)\b/, not: /\b(department|access|dashboard|user role|system|previous|prev|code|grade|band|level)\b/ },
  { field: 'department', is: /\b(department|dept|deptt|function|team|division|vertical)\b/, not: /\b(head|lead|sub|code|size|previous|prev)\b/ },
  { field: 'state', is: /\bstate\b/, not: /\b(permanent|home|native|birth|marital|status|present|current address|address|bank)\b/ },
  { field: 'branch', is: /\b(branch|office)\b/, not: /\b(bank|ifsc|email|mail|phone|mobile|address|head office address)\b/ },
  { field: 'location', is: /\b(work location|location|city|site|place of posting|posting)\b/, not: /\b(birth|home|permanent|native|address|bank|previous|prev|preferred)\b/ },
  { field: 'ifsc', is: /\bifsc\b/ },
  { field: 'pan', is: /\bpan\b/, not: /\b(aadhaar|aadhar|name|father|status|linked|link)\b/ },
  { field: 'uan', is: /\buan\b/ },
  { field: 'name', is: /\bname\b|^(employee|staff|associate|candidate|member)$/ },
];

/** What a header reads as when it is not one of Import's exact names; undefined when it reads as nothing. */
export function looseField(header: string): LooseField | undefined {
  const k = headerKey(header);
  if (!k) return undefined;
  for (const r of LOOSE) {
    if (!r.is.test(k) || r.not?.test(k)) continue;
    // "Manager Email", "Father's Name", "Emergency Contact" are about someone else.
    if (r.field !== 'manager' && OTHER_PERSON.test(k)) return undefined;
    if (r.field === 'name' && (NOT_OWN_NAME.test(k) || FIRST_NAME.test(k) || MIDDLE_NAME.test(k) || LAST_NAME.test(k))) return undefined;
    return r.field;
  }
  return undefined;
}

// —— A name split over columns ——

export const FIRST_NAME = /^(first name|firstname|fname|f name|given name|first)$/;
export const MIDDLE_NAME = /^(middle name|middlename|mname|m name|middle)$/;
export const LAST_NAME = /^(last name|lastname|lname|l name|surname|sur name|family name|last)$/;

/** The headers a full name is spread over (first, then middle, then last), or null when there is no first name column. */
export function nameParts(headers: string[]): string[] | null {
  const pick = (re: RegExp) => headers.find((h) => re.test(headerKey(h)));
  const first = pick(FIRST_NAME);
  if (!first) return null;
  return [first, pick(MIDDLE_NAME), pick(LAST_NAME)].filter((h): h is string => Boolean(h));
}

// —— Values ——

const EMPTY = /^(n\s*\/?\s*a|na|nil|none|null|not applicable|-+|—+|\.+)$/i;
export const isEmpty = (v: unknown) => { const s = String(v ?? '').trim(); return s === '' || EMPTY.test(s); };
export const looksEmail = (v: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim().toLowerCase().replace(/^mailto:/, '').replace(/^[<"'([]+|[>"')\],;.:]+$/g, ''));

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function iso(y: number, mo: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null;
}
const fullYear = (y: string) => (y.length === 2 ? (+y < 50 ? 2000 : 1900) + +y : +y);
const monthOf = (word: string) => MONTHS.indexOf(word.slice(0, 3).toLowerCase()) + 1;

/**
 * A date cell to YYYY-MM-DD: ISO (with or without a time), DD/MM/YYYY, DD-MM-YY, YYYY/MM/DD, "1 Oct 2024",
 * "01-Apr-24", "1st April 2024", "April 1, 2024", 20240401, or an Excel day number. `monthFirst` reads
 * 04/01/2024 as 1 April. null when it is not a date.
 */
export function parseDate(raw: string, monthFirst = false): string | null {
  // A time after the date ("01/04/2024 00:00:00", "2024-04-01T00:00:00.000Z") is dropped.
  const s = raw.trim().replace(/[T\s]+\d{1,2}:\d{2}(:\d{2})?(\.\d+)?\s*(am|pm)?\s*(z|[+-]\d{2}:?\d{2})?$/i, '').trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (m) { const y = fullYear(m[3]); return monthFirst ? iso(y, +m[1], +m[2]) : iso(y, +m[2], +m[1]); }
  // 1 Oct 2024, 01-Apr-24, 1st April 2024, 1 April, 2024
  m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s./-]*([A-Za-z]{3,9})\.?[\s,./-]*(\d{2}|\d{4})$/);
  if (m && monthOf(m[2])) return iso(fullYear(m[3]), monthOf(m[2]), +m[1]);
  // April 1, 2024; Apr 1 2024
  m = s.match(/^([A-Za-z]{3,9})\.?[\s./-]*(\d{1,2})(?:st|nd|rd|th)?[\s,./-]+(\d{2}|\d{4})$/);
  if (m && monthOf(m[1])) return iso(fullYear(m[3]), monthOf(m[1]), +m[2]);
  m = s.match(/^(19|20)(\d{2})(\d{2})(\d{2})$/);
  if (m) return iso(+(m[1] + m[2]), +m[3], +m[4]);
  if (/^\d{5}(\.\d+)?$/.test(s)) { const d = new Date(Math.round((Number(s) - 25569) * 864e5)); return d.toISOString().slice(0, 10); }
  return null;
}

/**
 * Whether a column of dates is written month first: some value has a second part above 12 (04/25/2024) and
 * none has a first part above 12. A column that could be either stays day first, as India writes it.
 */
export function monthFirstColumn(values: string[]): boolean {
  let monthFirst = false;
  for (const v of values) {
    const m = v.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/);
    if (!m) continue;
    if (+m[1] > 12) return false;
    if (+m[2] > 12) monthFirst = true;
  }
  return monthFirst;
}

/** What share of a column's filled cells pass a test; 0 for an empty column. */
export function share(values: string[], test: (v: string) => boolean): number {
  const filled = values.filter((v) => !isEmpty(v));
  return filled.length ? filled.filter(test).length / filled.length : 0;
}

/**
 * A phone cell as stored: digits, with a leading + kept. Excel's "9.87654321E9" and "9876543210.0" are the
 * number they stand for; spaces, dashes and brackets go. null when it holds no phone number.
 */
export function cleanPhone(raw: string): string | null {
  let s = raw.trim();
  if (/^\d(\.\d+)?e\+?\d+$/i.test(s)) s = String(Math.round(Number(s)));
  s = s.replace(/\.0+$/, '');
  // Two numbers in one cell ("98765 43210 / 91234 56789"): the first.
  s = s.split(/\s*(?:\/|,|;|\bor\b)\s*/i)[0];
  const plus = /^\+/.test(s);
  const digits = s.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  return `${plus ? '+' : ''}${digits}`;
}
export const looksPhone = (v: string) => cleanPhone(v) !== null && !/[a-z]{3,}/i.test(v);

/** "RAHUL KUMAR SHARMA" and "rahul sharma" as "Rahul Kumar Sharma"; a name already in mixed case is left alone. */
export function properName(raw: string): string {
  const s = raw.replace(/\s+/g, ' ').trim();
  if (!/[a-z]/i.test(s) || (/[a-z]/.test(s) && /[A-Z]/.test(s))) return s;
  return s.toLowerCase().replace(/(^|[\s.'-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());
}

const TYPE_WORDS: [RegExp, 'full_time' | 'contract' | 'intern'][] = [
  [/^(intern|interns|internship|summer intern|apprentice|apprenticeship)$/, 'intern'],
  [/^(contract|contractor|contractual|on contract|consultant|consultants|retainer|retainership|freelance|freelancer|temporary|temp|third party|off roll|off rolls|offroll|fixed term|fixed term contract|ftc)$/, 'contract'],
  [/^(full time|fulltime|full time employee|fte|permanent|regular|confirmed|on roll|on rolls|onroll|employee|staff|probation|probationer|on probation)$/, 'full_time'],
];
/** An employment type cell as Sowaka stores it; undefined when it is none of the three. */
export function employmentType(raw: string): 'full_time' | 'contract' | 'intern' | undefined {
  const k = norm(raw);
  return TYPE_WORDS.find(([re]) => re.test(k))?.[1];
}

// —— People who have left: a master sheet often lists them beside everyone else ——

const STATUS_HEADER = /^(status|employee status|emp status|employment status|working status|current status|active status|active|is active|active inactive)$/;
const LEAVING_HEADER = /\b(date of leaving|leaving date|dol|d o l|relieving date|date of relieving|last working (day|date)|lwd|exit date|date of exit|separation date|date of separation|resignation date|date of resignation|termination date)\b/;
const LEFT_WORDS = /^(inactive|in active|not active|resigned|left|terminated|absconded|absconding|relieved|separated|exited|ex employee|ex|deactivated|deactive|discontinued)$/;
// Under an "Active" header the cell is a yes or a no.
const NO_WORDS = /^(no|n|false|0)$/;

/** The headers that say whether someone is still with the company: a status column and a leaving-date column. */
export function leftColumns(headers: string[]): { status?: string; leaving?: string } {
  return {
    status: headers.find((h) => STATUS_HEADER.test(headerKey(h))),
    leaving: headers.find((h) => LEAVING_HEADER.test(headerKey(h))),
  };
}

/** Why a row is someone who has left ("Status says Resigned"), or '' when nothing says so. */
export function leftReason(row: Record<string, unknown>, cols: { status?: string; leaving?: string }, today: string): string {
  const status = cols.status ? String(row[cols.status] ?? '').trim() : '';
  if (status && (LEFT_WORDS.test(norm(status)) || (/\bactive\b/.test(headerKey(cols.status!)) && NO_WORDS.test(norm(status))))) return `"${cols.status!.trim()}" says ${status}`;
  const leaving = cols.leaving ? String(row[cols.leaving] ?? '').trim() : '';
  if (leaving && !isEmpty(leaving)) {
    const d = parseDate(leaving);
    if (d && d < today) return `"${cols.leaving!.trim()}" is ${leaving}`;
  }
  return '';
}

/** A sample of a column for someone matching columns: long runs of digits (accounts, IDs) are masked. */
export const sampleOf = (v: unknown) => String(v ?? '').trim().slice(0, 30).replace(/\d{6,}/g, (d) => `••••${d.slice(-2)}`);

/** A total, a sign-off or a note under the table ("Total", "Grand Total", "Prepared by HR"), not a person's row. */
export const footerRow = (cells: unknown[]) => cells.some((c) => /^((grand|sub)[\s-]*)?totals?\b|^(prepared|checked|verified|approved|authori[sz]ed|reviewed) by\b|^(signature|note|notes|remarks)\s*:/i.test(String(c ?? '').trim()));
