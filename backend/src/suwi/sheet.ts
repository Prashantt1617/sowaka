// A spreadsheet HR attaches to a Suwi question, read on the server so Bulk
// assign uses its rows exactly instead of the model copying IDs out of it.
//
// The browser sends the sheet as CSV text, one block per sheet. This finds the
// first block with a column that identifies people (employee ID, email or
// name), and any columns that name what to assign (shift, department, ...), so
// a sheet can carry one value for everyone or a value per row. The last sheet
// stays available to the same person for half an hour, so a follow-up like
// "now set their department too" still has it.

import { FIRST_NAME, LAST_NAME, footerRow, headerKey, looseField, nameParts, parseDate } from '../services/sheetColumns';

export const SHEET_FIELDS = ['shift', 'attendance_source', 'reporting_manager', 'department', 'kpi_template', 'paid_days_template'] as const;
export type SheetField = (typeof SHEET_FIELDS)[number];

export interface SheetRow {
  /** Row number as HR sees it in the sheet, header being row 1. */
  row: number;
  employeeId?: string;
  email?: string;
  name?: string;
  values: Partial<Record<SheetField, string>>;
}

export interface ParsedSheet {
  file: string;
  /** The sheet tab the rows came from, when the workbook had several. */
  tab?: string;
  rows: SheetRow[];
  /** The headers as written, for what Suwi tells HR it found. */
  idColumn?: string;
  emailColumn?: string;
  nameColumn?: string;
  fieldColumns: Partial<Record<SheetField, string>>;
  /** Every row as the sheet has it, by header (and `__row`, its row number): People › Import reads these. */
  records?: Record<string, string>[];
  /** Every header of the table, as written. */
  headers?: string[];
  /** The file was a form (a field's name beside its value, one person per tab or per block), read into one row per person. */
  form?: { people: number; tabs: string[] };
  /** The sheet reads as a salary register (a Basic column and a gross or net pay column). */
  salaryRegister?: boolean;
  /**
   * Where an import of this sheet stands while Suwi asks HR for what is missing (tools/people-import.ts): what HR has
   * decided so far and the question waiting on an answer. What HR typed in is written into `records` themselves.
   */
  importState?: { usePersonalEmail?: boolean; skip: string[]; leftOut: number[]; asked?: string; mapping?: Record<string, string> };
}

/** The separator a block of text is written with: a comma, or a semicolon, tab or bar when its first lines use that instead. */
function separatorOf(text: string): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 10);
  const count = (ch: string) => lines.reduce((n, l) => n + (l.replace(/"[^"]*"/g, '').split(ch).length - 1), 0);
  const commas = count(',');
  return ['\t', ';', '|'].find((ch) => count(ch) > commas && count(ch) >= lines.length) ?? ',';
}

/** CSV with quoted fields, doubled quotes and line breaks inside quotes; semicolon, tab and bar separated files too. */
function csvRows(text: string): string[][] {
  const sep = separatorOf(text);
  const out: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); out.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out.map((r) => r.map((c) => c.trim()));
}

const key = (h: string) => headerKey(h);
const ID = /^(emp|employee|staff|emp no|employee no|employee number|employee code|emp code|emp id|employee id|staff id|id|code|empcode|empid|empno|employeecode|employeeid|staffid|staff code|staff no|ecode|e code)$/;
const EMAIL = /\b(e ?mail|work email|email id)\b/;
const NAME = /^(name|full name|employee name|employee|staff name)$/;
const FIELD_HEADERS: [SheetField, RegExp][] = [
  ['paid_days_template', /paid ?days/],
  ['kpi_template', /\bkpi\b/],
  ['attendance_source', /attendance source|punch (format|mode|type)|^source$/],
  ['reporting_manager', /manager|reports to|reporting/],
  ['shift', /^shift( template| name)?$/],
  ['department', /^(department|dept|deptt|team|department name|dept name)$/],
];
// Words a header row carries besides people's own details: pay, leave and attendance sheets.
const OTHER_HEADERS = /^(basic|hra|gross|net pay|netpay|net salary|gross salary|ctc|pf|esi|tds|pt|lop|lwf|days|paid days|present|absent|leave|leaves|casual|sick|earned|cl|sl|el|pl|balance|sr no|s no|sl no|sno|serial no|status|remarks|amount|date|month|bank name|ifsc|account number|pan|uan|salary|shift)\b/;

/** What a header cell tells: whose row it is (employee ID, email, name), or some other column a sheet's header has. */
const idHeader = (h: string) => ID.test(key(h)) || looseField(h) === 'employeeId';
const emailHeader = (h: string) => (EMAIL.test(key(h)) && looseField(h) !== 'manager' && !/\b(personal|private|alternate|manager|reporting)\b/.test(key(h))) || looseField(h) === 'email';
const nameHeader = (h: string) => NAME.test(key(h)) || looseField(h) === 'name';
const known = (h: string) => idHeader(h) || emailHeader(h) || nameHeader(h) || looseField(h) !== undefined || FIRST_NAME.test(key(h)) || LAST_NAME.test(key(h)) || FIELD_HEADERS.some(([, re]) => re.test(key(h))) || OTHER_HEADERS.test(key(h));
/** A cell that is a value, not a header: a number, a date, an email. */
const valueLike = (c: string) => /^[\d.,\s₹%-]+$/.test(c) || c.includes('@') || parseDate(c) !== null;

type Block = { tab: string; all: string[][]; top: number; score: number };

/**
 * Where a sheet's table starts: of the first 30 rows, the one naming the most columns Suwi knows, made of words
 * only (a title, a company name or a note above it scores nothing; a row of values is not a header). With no
 * known word anywhere, the first row of two or more words that has rows under it.
 */
function headerOf(all: string[][]): { top: number; score: number } | null {
  const first = all.findIndex((r) => r.some(Boolean));
  if (first < 0) return null;
  let best = { top: -1, score: 0 };
  let plain = -1;
  for (let i = first; i < Math.min(all.length, first + 30); i++) {
    const cells = all[i].filter(Boolean);
    // A row of values is not a header, unless it names who the rows are about twice over
    // ("Emp ID, Name, 1, 2, … 31" on an attendance sheet). A one-column list ("Employee ID") has a one-cell header.
    const who = cells.filter((c) => idHeader(c) || nameHeader(c) || emailHeader(c)).length;
    if ((cells.length < 2 && !who) || !all.slice(i + 1).some((r) => r.some(Boolean))) continue;
    if (cells.filter(valueLike).length > cells.length * 0.2 && who < 2) continue;
    if (plain < 0) plain = i;
    const score = cells.filter(known).length;
    if (score > best.score) best = { top: i, score };
  }
  // One known word further down is as likely a value ("Manager") as a header: the first row of words wins then.
  if (best.top >= 0 && (best.score >= 2 || best.top === plain)) return best;
  return plain >= 0 ? { top: plain, score: 0 } : null;
}

/** A form's label as a header: "- Full name", "• Work email:", "Date of joining *" are "Full name", "Work email", "Date of joining". */
const labelOf = (c: string) => c.replace(/^[\s\-–—•·*>]+/, '').replace(/[\s:*]+$/, '').trim();

/**
 * A form: fields named down a column with each value in the cell beside it ("- Full name | Ritika Solanki"), often
 * in two or three sections side by side, one person per tab; or one field per row with a person per column. Found
 * when a column holds three or more different known field names, one of them saying who the person is, and more of
 * them than any single row has (a table's header row). Each label column's values are the columns to its right, up to
 * the next label column; a field named a second time further down starts the next person.
 */
function formOf(all: string[][]): { score: number; people: Record<string, string>[] } | null {
  const width = Math.max(0, ...all.map((r) => r.length));
  const labelCols: number[] = [];
  let score = 0, who = false;
  for (let c = 0; c < width; c++) {
    const cells = all.map((r) => r[c] ?? '').filter(Boolean);
    const labels = new Set(cells.filter((x) => !valueLike(x) && known(labelOf(x))).map((x) => key(labelOf(x))));
    if (labels.size < 3 || labels.size < cells.length * 0.4) continue;
    labelCols.push(c);
    score += labels.size;
    if (cells.some((x) => { const l = labelOf(x); return idHeader(l) || nameHeader(l) || emailHeader(l) || FIRST_NAME.test(key(l)); })) who = true;
  }
  if (!labelCols.length || !who) return null;
  const people: Record<string, string>[] = [];
  const at = (group: number, j: number) => {
    // Sections side by side belong to one person; a second person is a second value column, or a repeated field.
    const i = group * 100 + j;
    return (people[i] ??= {});
  };
  labelCols.forEach((c, n) => {
    const end = labelCols[n + 1] ?? width;
    const valueCols = Array.from({ length: end - c - 1 }, (_, k) => c + 1 + k).filter((v) => all.some((r) => r[c] && r[v]));
    let group = 0;
    const seen = new Set<string>();
    for (const r of all) {
      const label = labelOf(r[c] ?? '');
      if (!label) continue;
      if (seen.has(key(label))) { group++; seen.clear(); }
      seen.add(key(label));
      // A field nobody filled still names its column (an empty "Work email" is still the work email).
      (valueCols.length ? valueCols : [c + 1]).forEach((v, j) => { at(group, j)[label] = r[v] ?? ''; });
    }
  });
  const filled = people.filter((p) => p && Object.values(p).some(Boolean));
  return filled.length ? { score, people: filled } : null;
}

/**
 * Reads the attached file's table: the tab whose header names the most known columns (the first on a tie), in
 * whatever layout it has. `rows` are the people it names (empty when no column says who a row is about);
 * `records` are every row by header, for the import tools. null when the file has no table at all.
 */
export function parseSheet(file: string, text: string): ParsedSheet | null {
  const clean = text.replace(/^﻿/, '');
  const blocks = clean.includes('--- Sheet: ')
    ? clean.split(/^--- Sheet: (.*?) ---$/m).slice(1).reduce<{ tab: string; csv: string }[]>((acc, part, i, all) => (i % 2 === 0 ? [...acc, { tab: part, csv: (all[i + 1] ?? '').replace(/^\r?\n/, '') }] : acc), [])
    : [{ tab: '', csv: clean }];
  let pick: Block | null = null;
  for (const { tab, csv } of blocks) {
    // Blank rows still count, so "Row 7" is row 7 in the spreadsheet.
    const all = csvRows(csv.trimEnd());
    const h = headerOf(all);
    if (h && (!pick || h.score > pick.score)) pick = { tab, all, ...h };
  }
  // A form (a field's name beside its value) is turned into a table first: one row per person, across every tab.
  const forms = blocks.map(({ tab, csv }) => ({ tab: tab.trim(), form: formOf(csvRows(csv.trimEnd())) })).filter((b): b is { tab: string; form: NonNullable<ReturnType<typeof formOf>> } => Boolean(b.form));
  const formScore = Math.max(0, ...forms.map((b) => b.form.score));
  let form: ParsedSheet['form'];
  if (forms.length && formScore > (pick?.score ?? 0)) {
    const people = forms.flatMap((b) => b.form.people);
    // A field nobody filled is left out (a section's title, "Salary", is one too), except the ones that say who the
    // person is: an empty "Work email" is still the work email.
    const labels = [...new Set(people.flatMap((p) => Object.keys(p)))].filter((l) => people.some((p) => p[l]) || idHeader(l) || nameHeader(l) || emailHeader(l));
    pick = { tab: '', all: [labels, ...people.map((p) => labels.map((l) => p[l] ?? ''))], top: 0, score: formScore };
    form = { people: people.length, tabs: forms.map((b) => b.tab).filter(Boolean) };
  }
  if (!pick) return null;
  const { tab, all, top } = pick;
  // Headers as the tools key them: an empty one over a filled column is "Column N", a repeated one gets "(2)".
  const width = Math.max(...all.slice(top).map((r) => r.length));
  const seen = new Map<string, number>();
  const headers = Array.from({ length: width }, (_, i) => {
    const raw = all[top][i] ?? '';
    const filled = all.slice(top + 1).some((r) => r[i]);
    const h = raw || (filled ? `Column ${i + 1}` : '');
    if (!h) return '';
    const n = (seen.get(h) ?? 0) + 1; seen.set(h, n);
    return n > 1 ? `${h} (${n})` : h;
  });
  const rows = all.slice(top + 1).map((r, i) => ({ r, row: top + i + 2 })).filter((x) => x.r.some(Boolean));
  if (!rows.length) return null;
  const id = headers.findIndex(idHeader);
  const email = headers.findIndex((h, i) => i !== id && emailHeader(h));
  // A "Reporting manager name" column is not the person's own name.
  let name = headers.findIndex((h, i) => i !== id && i !== email && nameHeader(h));
  // A name spread over First / Last Name columns.
  const parts = name < 0 ? nameParts(headers.filter(Boolean)) : null;
  const partAt = (parts ?? []).map((h) => headers.indexOf(h));
  const fields: Partial<Record<SheetField, number>> = {};
  for (const [field, re] of FIELD_HEADERS) {
    const at = headers.findIndex((h, i) => i !== id && i !== email && i !== name && re.test(key(h)) && !Object.values(fields).includes(i));
    if (at >= 0) fields[field] = at;
  }
  const nameIn = (r: string[]) => (name >= 0 ? r[name] ?? '' : partAt.map((i) => r[i] ?? '').filter(Boolean).join(' '));
  // A total or a sign-off under the table is not one of the people.
  const parsed: SheetRow[] = rows.filter(({ r }) => !(footerRow(r) && !(email >= 0 && r[email]) && !nameIn(r))).map(({ r, row }) => ({
    row,
    ...(id >= 0 && r[id] ? { employeeId: r[id] } : {}),
    ...(email >= 0 && r[email] ? { email: r[email].toLowerCase() } : {}),
    ...(nameIn(r) ? { name: nameIn(r) } : {}),
    values: Object.fromEntries(Object.entries(fields).map(([f, at]) => [f, r[at as number] ?? '']).filter(([, v]) => v)) as SheetRow['values'],
  })).filter((r) => r.employeeId || r.email || r.name);
  if (name < 0 && partAt.length) name = partAt[0];
  const records = rows.slice(0, 2000).map(({ r, row }) => ({ __row: String(row), ...Object.fromEntries(headers.map((h, i) => [h, r[i] ?? '']).filter(([h]) => h)) }));
  return {
    file, ...(tab ? { tab } : {}), rows: parsed.slice(0, 2000),
    ...(id >= 0 ? { idColumn: headers[id] } : {}),
    ...(email >= 0 ? { emailColumn: headers[email] } : {}),
    ...(name >= 0 ? { nameColumn: parts && parts.length > 1 ? parts.join(' + ') : headers[name] } : {}),
    fieldColumns: Object.fromEntries(Object.entries(fields).map(([f, at]) => [f, headers[at as number]])),
    records,
    headers: headers.filter(Boolean),
    ...(form ? { form } : {}),
    ...(headers.some((h) => /^basic\b/.test(key(h))) && headers.some((h) => /^(gross|net) ?(pay|salary|earnings?)?$|^netpay$/.test(key(h))) ? { salaryRegister: true } : {}),
  };
}

const TTL_MS = 30 * 60_000;
const lastSheets = new Map<string, { sheet: ParsedSheet; at: number }>();

export function rememberSheet(userId: string, sheet: ParsedSheet) {
  lastSheets.set(userId, { sheet, at: Date.now() });
}

/** Once a sheet's import is confirmed it is done with: a later message is not about it any more. */
export function forgetSheet(userId: string) {
  lastSheets.delete(userId);
}

/** The sheet this person attached in the last half hour, if any. */
export function lastSheet(userId: string): ParsedSheet | undefined {
  const hit = lastSheets.get(userId);
  if (!hit) return undefined;
  if (Date.now() - hit.at > TTL_MS) { lastSheets.delete(userId); return undefined; }
  return hit.sheet;
}

/** One line for Suwi's instructions: what the sheet holds. */
export function describeSheet(s: ParsedSheet): string {
  const by = [s.idColumn && `employee ID ("${s.idColumn}")`, s.emailColumn && `email ("${s.emailColumn}")`, s.nameColumn && `name ("${s.nameColumn}")`].filter(Boolean).join(', ');
  const per = Object.entries(s.fieldColumns).map(([f, h]) => `${f} ("${h}")`).join(', ');
  const columns = (s.headers ?? []).slice(0, 40).map((h) => h.slice(0, 30)).join(' | ');
  const where = `"${s.file}"${s.tab ? `, tab ${s.tab}` : ''}${s.form ? ` (a form, a field's name beside its value${s.form.tabs.length > 1 ? `, one person per tab: ${s.form.tabs.slice(0, 12).join(', ')}` : ''}; read as one row per person, row 2 being the first)` : ''}`;
  if (!s.rows.length) return `${where}: ${s.records?.length ?? 0} rows; no column was recognised as the employee ID, email or name. Its columns: ${columns}`;
  return `${where}: ${s.rows.length} ${s.salaryRegister ? 'rows of a salary register' : 'people'}, matched by ${by}${per ? `; a value per row for ${per}` : ''}${columns ? `. Its columns: ${columns}` : ''}`;
}
