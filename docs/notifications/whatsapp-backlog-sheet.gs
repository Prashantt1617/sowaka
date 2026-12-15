/**
 * The backlog sheet's own web address (Google Apps Script, bound to the sheet).
 * The server writes each request filed from WhatsApp through it
 * (backend/src/services/whatsappBacklog.service.ts); whoever works the backlog
 * reads the rows and sets priority, status, notes and the PR through it.
 * Setup: docs/notifications/whatsapp-backlog.md.
 *
 * Every call is a POST of JSON with the secret kept in Script properties (SECRET):
 *   { secret, action: 'upsert', row: { number, at, from, phone, company, text, attachment, added } }
 *   { secret, action: 'list' }
 *   { secret, action: 'update', number, fields: { priority, why, status, notes, pr } }
 */
const TAB = 'Backlog';
const HEAD = ['#', 'Received', 'From', 'Phone', 'Company', 'Request', 'Attachment', 'Added later',
  'Priority', 'Why this priority', 'Status', 'Notes', 'PR'];
/** The first columns belong to the server; the rest are never touched by an upsert. */
const INTAKE = 8;
const WORKED = { priority: 9, why: 10, status: 11, notes: 12, pr: 13 };

function doPost(e) {
  let out;
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const body = JSON.parse(e.postData.contents);
    const secret = PropertiesService.getScriptProperties().getProperty('SECRET');
    if (!secret || body.secret !== secret) out = { ok: false, error: 'not allowed' };
    else if (body.action === 'upsert') out = upsert(body.row);
    else if (body.action === 'list') out = list();
    else if (body.action === 'update') out = update(body.number, body.fields || {});
    else out = { ok: false, error: 'unknown action' };
  } catch (err) {
    out = { ok: false, error: String(err) };
  } finally {
    try { lock.releaseLock(); } catch (err) { /* never held */ }
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/** The sheet's first tab, with the column names put in when it is still blank. */
function tab() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = book.getSheets()[0];
  if (sheet.getLastRow() === 0) {
    sheet.setName(TAB);
    sheet.getRange(1, 1, 1, HEAD.length).setValues([HEAD]).setFontWeight('bold');
    sheet.setFrozenRows(1);
    book.setSpreadsheetTimeZone('Asia/Kolkata');
  }
  return sheet;
}

/** What a stranger typed must stay text: a cell starting with = + - @ would run as a formula. */
function plain(value) {
  const text = String(value == null ? '' : value);
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

function rowOf(sheet, number) {
  const last = sheet.getLastRow();
  if (last < 2) return 0;
  const numbers = sheet.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < numbers.length; i += 1) if (Number(numbers[i][0]) === Number(number)) return i + 2;
  return 0;
}

function upsert(row) {
  if (!row || !row.number) return { ok: false, error: 'no number' };
  const sheet = tab();
  const intake = [Number(row.number), new Date(row.at), plain(row.from), plain(row.phone), plain(row.company),
    plain(row.text), plain(row.attachment), plain(row.added)];
  const at = rowOf(sheet, row.number);
  if (at) {
    sheet.getRange(at, 1, 1, INTAKE).setValues([intake]);
    return { ok: true, row: at, added: false };
  }
  sheet.appendRow(intake.concat(['', '', 'New', '', '']));
  return { ok: true, row: sheet.getLastRow(), added: true };
}

function list() {
  const sheet = tab();
  const last = sheet.getLastRow();
  if (last < 2) return { ok: true, rows: [] };
  const rows = sheet.getRange(2, 1, last - 1, HEAD.length).getValues().map(function (r) {
    return { number: r[0], at: r[1], from: r[2], phone: r[3], company: r[4], text: r[5], attachment: r[6], added: r[7],
      priority: r[8], why: r[9], status: r[10], notes: r[11], pr: r[12] };
  });
  return { ok: true, rows: rows };
}

function update(number, fields) {
  const sheet = tab();
  const at = rowOf(sheet, number);
  if (!at) return { ok: false, error: 'no such item' };
  Object.keys(fields).forEach(function (name) {
    if (WORKED[name]) sheet.getRange(at, WORKED[name]).setValue(plain(fields[name]));
  });
  return { ok: true, row: at };
}
