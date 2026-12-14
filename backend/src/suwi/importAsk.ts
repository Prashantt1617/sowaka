// What Suwi asks HR before an import card is made (owner, 7 Dec 2026: "answer me like: this data is missing, no
// employee ID or email; a card with the missing details; ask me for emails and missing details in chat; yes/no
// questions; options to skip some stuff; it should not be able to create without an email").
//
// From the import plan this works out what is still open, in order: the email each new person signs in with (the
// only thing nobody is added without), then employee ID, reporting manager, employee type and joining date, then
// cells that could not be read. Each is one short question with its choices as buttons; everything but the email
// can be skipped. What HR answers is written into the sheet's own rows (kept half an hour with the sheet), so the
// plan made next already has it. Pay, bank and tax details are never asked for here.
import type { ImportPlan } from '../services/employeeImport.service';
import { employmentType, looksEmail, norm, parseDate } from '../services/sheetColumns';
import type { ParsedSheet } from './sheet';

export type ImportState = NonNullable<ParsedSheet['importState']>;
export const stateOf = (s: ParsedSheet): ImportState => (s.importState ??= { skip: [], leftOut: [] });

export type AskField = 'email' | 'employeeId' | 'manager' | 'employeeType' | 'joiningDate';
const HEADER: Record<AskField, string> = { email: 'Work Email', employeeId: 'Employee ID', manager: 'Reporting Manager', employeeType: 'Employee Type', joiningDate: 'Date of Joining' };
export interface RosterPerson { name: string; employeeId?: string; email: string }

export interface OpenItem {
  key: 'email:personal' | 'email:none' | 'email:taken' | 'employeeId' | 'manager' | 'employeeType' | 'joiningDate' | 'cells';
  /** For the one-line summary: "work email (3)". */
  title: string;
  rows: number[];
  question: string;
  options: string[];
  /** What the missing-details table says for one of its rows. */
  missing: (row: number) => string;
}

const list = (xs: string[]) => (xs.length <= 3 ? xs.join(', ').replace(/, ([^,]*)$/, ' and $1') : `${xs.slice(0, 3).join(', ')} and ${xs.length - 3} more`);
const SKIP_REST = 'Skip the rest';

/** What is still open for this import, in the order it is asked. */
export function openItems(plan: ImportPlan, st: ImportState, people: RosterPerson[]): OpenItem[] {
  const out = new Set(st.leftOut);
  const skipped = (k: string) => st.skip.includes(k) || st.skip.includes('*');
  const nameOf = (row: number) => plan.rows.find((r) => r.row === row)?.name || `Row ${row}`;
  const who = (rows: number[]) => list(rows.map(nameOf));
  const label = (f: string) => plan.columns.find((c) => c.field === f)?.label;
  const fresh = plan.newEmployees.filter((n) => !out.has(n.row));
  const empty = (f: string) => fresh.filter((n) => { const l = label(f); return !l || !n.values[l]; }).map((n) => n.row);
  const cells = plan.skippedCells.filter((c) => !out.has(c.row));
  const cellsOf = (f: string) => cells.filter((c) => c.field === f);
  const said = (xs: string[]) => list([...new Set(xs)].map((v) => `"${v}"`));
  const items: OpenItem[] = [];

  const personal = (plan.signInFromPersonal?.rows ?? []).filter((r) => !out.has(r));
  if (personal.length && st.usePersonalEmail === undefined) {
    items.push({
      key: 'email:personal', title: 'work email', rows: personal,
      question: `No work email for ${who(personal)}. Use ${personal.length === 1 ? 'the' : 'their'} personal email to sign in?`,
      options: ['Yes, use personal emails', 'No, I\'ll give work emails'],
      missing: () => 'Work email (a personal email is in the sheet)',
    });
  }
  const none = (plan.noEmail ?? []).filter((n) => !out.has(n.row)).map((n) => n.row);
  if (none.length) {
    items.push({
      key: 'email:none', title: 'email', rows: none,
      question: `${who(none)} ${none.length === 1 ? 'has' : 'have'} no email, and nobody is added without one (it is how they sign in). What ${none.length === 1 ? 'is the work email' : 'are their work emails, in that order'}?`,
      options: [none.length === 1 ? 'Leave them out' : 'Leave them out'],
      missing: () => 'Email (needed to add them)',
    });
  }
  const taken = (plan.emailElsewhere ?? []).filter((n) => !out.has(n.row)).map((n) => n.row);
  if (taken.length) {
    items.push({
      key: 'email:taken', title: 'an email not already in use', rows: taken,
      question: `The email for ${who(taken)} is already used by an account in another company, so ${taken.length === 1 ? 'they' : 'they'} can't sign in with it. What email should ${taken.length === 1 ? 'they' : 'they, in that order,'} use?`,
      options: ['Leave them out'],
      missing: () => 'An email not already used in another company',
    });
  }
  const noId = empty('employeeId');
  if (noId.length && !skipped('employeeId')) {
    items.push({
      key: 'employeeId', title: 'employee ID', rows: noId,
      question: `No employee ID for ${who(noId)}. Type ${noId.length === 1 ? 'it' : 'them in that order'}, or skip?`,
      options: ['Skip employee IDs', SKIP_REST],
      missing: () => 'Employee ID',
    });
  }
  const badManager = cellsOf('manager');
  const noManager = empty('manager').filter((r) => !badManager.some((c) => c.row === r));
  const managerRows = [...new Set([...badManager.map((c) => c.row), ...noManager])].sort((a, b) => a - b);
  if (managerRows.length && !skipped('manager')) {
    const picks = people.slice(0, 2).map((p) => p.name);
    items.push({
      key: 'manager', title: 'reporting manager', rows: managerRows,
      question: badManager.length
        ? `${said(badManager.map((c) => c.value))} ${new Set(badManager.map((c) => c.value)).size === 1 ? 'is not an employee' : 'are not employees'} here. Who ${managerRows.length === 1 ? 'does' : 'do'} ${who(managerRows)} report to?`
        : `No reporting manager for ${who(managerRows)}. Who ${managerRows.length === 1 ? 'do they' : 'do they'} report to?`,
      options: [...picks, 'Skip reporting manager', SKIP_REST].slice(0, 4),
      missing: (row) => { const c = badManager.find((x) => x.row === row); return c ? `Reporting manager ("${c.value}" is not an employee here)` : 'Reporting manager'; },
    });
  }
  const badType = cellsOf('employeeType');
  if (badType.length && !skipped('employeeType')) {
    items.push({
      key: 'employeeType', title: 'employee type', rows: badType.map((c) => c.row),
      question: `${said(badType.map((c) => c.value))} is not an employee type. ${badType.length === 1 ? `Is ${who(badType.map((c) => c.row))}` : `Are ${who(badType.map((c) => c.row))}`} Full-time, Contract or Intern?`,
      options: ['Full-time', 'Contract', 'Intern', SKIP_REST],
      missing: (row) => `Employee type ("${badType.find((c) => c.row === row)?.value ?? ''}")`,
    });
  }
  const noDate = empty('joiningDate');
  if (noDate.length && !skipped('joiningDate')) {
    items.push({
      key: 'joiningDate', title: 'date of joining', rows: noDate,
      question: `No date of joining for ${who(noDate)}. What is it?`,
      options: ['Use today', SKIP_REST],
      missing: (row) => { const c = cellsOf('joiningDate').find((x) => x.row === row); return c ? `Date of joining ("${c.value}" is not a date)` : 'Date of joining'; },
    });
  }
  const asked = new Set(['manager', 'employeeType']);
  const other = cells.filter((c) => !asked.has(c.field) && !(c.field === 'joiningDate' && noDate.includes(c.row)));
  if (other.length && !skipped('cells')) {
    items.push({
      key: 'cells', title: other.length === 1 ? 'a value that can\'t be read' : 'values that can\'t be read', rows: [...new Set(other.map((c) => c.row))],
      question: other.length === 1
        ? `${other[0].name}: ${other[0].label} "${other[0].value}" ${other[0].message}. Give the right value, or skip it?`
        : `${other.length} values can't be read (they are in the table). Give the right ones, or skip them?`,
      options: [other.length === 1 ? 'Skip it' : 'Skip them'],
      missing: (row) => other.filter((c) => c.row === row).map((c) => `${c.label} ("${c.value}" ${c.message})`).join('; '),
    });
  }
  return items;
}

/** How many people the sheet would add: those ready, and those waiting on an email. */
export function newPeople(plan: ImportPlan, st: ImportState): number {
  const out = new Set(st.leftOut);
  return new Set([...plan.newEmployees.map((n) => n.row), ...(plan.noEmail ?? []).map((n) => n.row), ...(plan.emailElsewhere ?? []).map((n) => n.row)].filter((r) => !out.has(r))).size;
}

/** The missing-details table: one line per person with something open. */
export function missingTable(file: string, plan: ImportPlan, items: OpenItem[]) {
  const rows = [...new Set(items.flatMap((i) => i.rows))].sort((a, b) => a - b);
  const nameOf = (row: number) => plan.rows.find((r) => r.row === row)?.name || `Row ${row}`;
  return {
    title: `Missing details · ${file}`,
    columns: ['Who', 'Missing'],
    rows: rows.slice(0, 300).map((row) => [nameOf(row), items.filter((i) => i.rows.includes(row)).map((i) => i.missing(row)).filter(Boolean).join('; ')]),
  };
}

/** Writes a value HR gave in chat into the sheet's own row, under the column the import reads that field from. */
export function setCell(sheet: ParsedSheet, plan: ImportPlan, row: number, field: AskField, value: string) {
  const records = sheet.records ?? [];
  const header = plan.fileColumns.find((c) => c.field === field)?.key ?? HEADER[field];
  if (!records.some((r) => header in r)) { for (const r of records) r[header] = ''; sheet.headers = [...(sheet.headers ?? []), header]; }
  const record = records.find((r) => r.__row === String(row));
  if (record) record[header] = value;
}

const SKIP = /^(skip|leave (it|them|this|that) (out|empty|blank)|not now|later|no need|rehne do|chhod do|chhodo|chodo)\b/;
const YES = /^(y|yes|yep|yeah|ya|ok|okay|sure|haan|han|ha|ji|theek|thik|go ahead|use (their |the )?personal)\b/;
const NO = /^(n|no|nope|nahi|nahin|don'?t)\b/;
const today = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

/**
 * Reads HR's reply as the answer to the question that was asked, and applies it. False when it is not an answer to
 * that question (HR asked something else): nothing is changed then.
 */
export function applyAnswer(answer: string, item: OpenItem, sheet: ParsedSheet, plan: ImportPlan, st: ImportState, people: RosterPerson[]): boolean {
  const a = answer.trim().replace(/\s+/g, ' ');
  const low = a.toLowerCase().replace(/[.!]+$/, '');
  if (!a) return false;
  const fill = (field: AskField, values: string[]) => item.rows.slice(0, values.length).forEach((row, i) => setCell(sheet, plan, row, field, values[i]));
  const fillAll = (field: AskField, value: string) => item.rows.forEach((row) => setCell(sheet, plan, row, field, value));
  // "Skip the rest": everything that can be skipped is; the email never can.
  if (/^skip (the )?(rest|all|everything|others?)\b/.test(low)) { if (!st.skip.includes('*')) st.skip.push('*'); return !item.key.startsWith('email:'); }
  const emails = (a.match(/[^\s,;<>()]+@[^\s,;<>()]+\.[^\s,;<>()]+/g) ?? []).map((e) => e.toLowerCase().replace(/[.,;:]+$/, '')).filter(looksEmail);
  switch (item.key) {
    case 'email:personal':
      if (emails.length) { st.usePersonalEmail = false; fill('email', emails); return true; }
      if (YES.test(low) || (/personal/.test(low) && !NO.test(low))) { st.usePersonalEmail = true; return true; }
      if (NO.test(low) || /\bwork e?mails?\b/.test(low)) { st.usePersonalEmail = false; return true; }
      return false;
    case 'email:none':
    case 'email:taken':
      if (emails.length) { fill('email', emails); return true; }
      if (SKIP.test(low) || /^leave (them|him|her|these|those) out\b/.test(low)) { st.leftOut.push(...item.rows.filter((r) => !st.leftOut.includes(r))); return true; }
      return false;
    case 'employeeId': {
      if (SKIP.test(low)) { st.skip.push('employeeId'); return true; }
      const tokens = a.split(/[\s,;]+/).filter((t) => t && !/^(and|&|ids?|are|is)$/i.test(t));
      const ids = tokens.filter((t) => /^[A-Za-z0-9][A-Za-z0-9\-_/]{0,19}$/.test(t) && /\d/.test(t));
      if (!ids.length || ids.length !== tokens.length || ids.length > item.rows.length) return false;
      fill('employeeId', ids);
      return true;
    }
    case 'manager': {
      if (SKIP.test(low)) { st.skip.push('manager'); return true; }
      const k = norm(a);
      const hits = people.filter((p) => norm(p.name) === k || norm(p.employeeId) === k || p.email.toLowerCase() === low);
      const first = hits.length ? hits : people.filter((p) => norm(p.name).split(' ')[0] === k);
      if (first.length !== 1) return false;
      fillAll('manager', first[0].employeeId?.trim() || first[0].email);
      return true;
    }
    case 'employeeType': {
      if (SKIP.test(low)) { st.skip.push('employeeType'); return true; }
      const t = employmentType(a) ?? (/^full/.test(low) ? 'full_time' : /^contract/.test(low) ? 'contract' : /^intern/.test(low) ? 'intern' : undefined);
      if (!t) return false;
      fillAll('employeeType', t === 'full_time' ? 'Full-time' : t === 'contract' ? 'Contract' : 'Intern');
      return true;
    }
    case 'joiningDate': {
      if (SKIP.test(low)) { st.skip.push('joiningDate'); return true; }
      const d = /\btoday\b|\baaj\b/.test(low) ? today() : parseDate(a);
      if (!d) return false;
      fillAll('joiningDate', d);
      return true;
    }
    default:
      if (SKIP.test(low)) { st.skip.push('cells'); return true; }
      return false;
  }
}
