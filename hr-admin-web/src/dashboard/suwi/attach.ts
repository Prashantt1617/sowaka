// A file HR attaches to a question for Suwi: an image (PNG or JPEG) sent as
// it is, or a spreadsheet (XLSX, XLS, XLSM, XLSB, ODS, CSV or TSV) read here
// into CSV text, one block per sheet, so the server only ever receives rows.
// One per message.
//
// Cells are sent as their values, not as Excel shows them: a date is always
// YYYY-MM-DD (Excel's own display, 12/1/26, reads as either 1 Dec or 12 Jan),
// and a long number is its digits, never 9.87654E+09.
import type { SuwiAttachment } from '../../services/suwi';

export const MAX_ATTACH_BYTES = 5 * 1024 * 1024;
/** What the server accepts of a spreadsheet's text. */
const MAX_TABLE_CHARS = 150_000;
const MAX_SHEETS = 5;

const SHEET_EXTS = ['xlsx', 'xls', 'xlsm', 'xlsb', 'ods', 'csv', 'tsv'];
export const ATTACH_ACCEPT = `.png,.jpg,.jpeg,${SHEET_EXTS.map((e) => `.${e}`).join(',')},image/png,image/jpeg`;
export const WRONG_TYPE = 'Only images and Excel files can be attached.';

/** What the thread shows of a file: a thumbnail for an image, a card for a sheet. */
export interface ShownFile {
  kind: 'image' | 'sheet';
  name: string;
  size: number;
  /** An object URL for an image's thumbnail and full-size view. */
  url?: string;
}

export interface Attached {
  send: SuwiAttachment;
  shown: ShownFile;
}

export class AttachError extends Error {}

const extOf = (name: string) => (name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '');

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const base64Of = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(new AttachError('Could not read that file. Try again.'));
    reader.readAsDataURL(file);
  });

const two = (n: number) => String(n).padStart(2, '0');
/** A cell as the server reads it: a date as YYYY-MM-DD (a time of day as HH:MM), a number as its digits, text as written. */
export function cellValue(v: unknown): string {
  if (v instanceof Date) {
    if (Number.isNaN(v.valueOf())) return '';
    // Half a minute on: a date cell can come back a few seconds short of midnight.
    const d = new Date(v.getTime() + 30_000);
    const time = d.getHours() || d.getMinutes() ? `${two(d.getHours())}:${two(d.getMinutes())}` : '';
    if (d.getFullYear() < 1901) return time || '00:00'; // a time of day with no date
    const day = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
    return time ? `${day} ${time}` : day;
  }
  if (typeof v === 'number') return Number.isFinite(v) ? String(Number(v.toPrecision(15))) : '';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return v === null || v === undefined ? '' : String(v).trim();
}
const csvCell = (t: string) => (/[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t);

/** One sheet as CSV, row for row as the spreadsheet numbers them (blank rows kept, rows above the first used one too). */
export function sheetCsv(XLSX: typeof import('xlsx'), ws: import('xlsx').WorkSheet): string {
  if (!ws || !ws['!ref']) return '';
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', raw: true, blankrows: true });
  const range = XLSX.utils.decode_range(ws['!ref']);
  const width = Math.max(1, ...aoa.map((r) => r.length));
  const blank = ','.repeat(width - 1);
  const lines = [
    ...Array.from({ length: range.s.r }, () => blank),
    ...aoa.map((r) => Array.from({ length: width }, (_, i) => csvCell(cellValue(r[i]))).join(',')),
  ];
  while (lines.length && /^,*$/.test(lines[lines.length - 1])) lines.pop();
  return lines.some((l) => !/^,*$/.test(l)) ? lines.join('\n') : '';
}

/** Checks a picked file and makes it ready to send, or throws an AttachError saying why not. */
export async function readAttachment(file: File): Promise<Attached> {
  const ext = extOf(file.name);
  const image = ext === 'png' || ext === 'jpg' || ext === 'jpeg';
  const sheet = SHEET_EXTS.includes(ext);
  if (!image && !sheet) throw new AttachError(WRONG_TYPE);
  if (file.size > MAX_ATTACH_BYTES) throw new AttachError(`That file is too large. Attach one under ${fileSize(MAX_ATTACH_BYTES)}.`);
  if (file.size === 0) throw new AttachError('That file is empty.');
  if (image) {
    const mimeType = ext === 'png' ? 'image/png' : 'image/jpeg';
    return {
      send: { kind: 'image', name: file.name, mimeType, data: await base64Of(file) },
      shown: { kind: 'image', name: file.name, size: file.size, url: URL.createObjectURL(file) },
    };
  }
  let text: string;
  if (ext === 'csv' || ext === 'tsv') {
    text = (await file.text()).trim();
  } else {
    // The library only when someone attaches a workbook. Blank rows are kept so
    // Suwi's row numbers match the spreadsheet's.
    const XLSX = await import('xlsx');
    let book;
    try {
      book = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
    } catch {
      throw new AttachError('Could not read that spreadsheet. Save it as XLSX or CSV and try again.');
    }
    const blocks = book.SheetNames.slice(0, MAX_SHEETS)
      .map((sheetName) => ({ sheetName, csv: sheetCsv(XLSX, book.Sheets[sheetName]) }))
      .filter((b) => b.csv);
    text = blocks.length === 1 ? blocks[0].csv : blocks.map((b) => `--- Sheet: ${b.sheetName} ---\n${b.csv}`).join('\n\n');
  }
  if (!text) throw new AttachError('That spreadsheet looks empty.');
  if (text.length > MAX_TABLE_CHARS) throw new AttachError('That spreadsheet is too large. Attach one with fewer rows.');
  return { send: { kind: 'table', name: file.name, text }, shown: { kind: 'sheet', name: file.name, size: file.size } };
}
