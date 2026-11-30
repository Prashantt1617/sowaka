// Bills as one zip: every receipt on the reimbursement claims HR picks (by
// status, expense month or dates, person, department, type), one folder per
// person, with claims.csv listing each claim and its file. Built on the server
// from the same claim list and signed receipt links the Reimbursements page
// uses, so it covers exactly what this person may see there; nothing changes.
// The zip is kept for two hours and linked for one.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { users } from '../../config/db';
import { listAllReimbursementsForAdmin } from '../../services/reimbursement.service';
import { deleteSuwiExport, hasReceiptStorage, presignSuwiExport, sweepSuwiExports, uploadSuwiExport } from '../../services/s3-receipt.service';
import { ZipFileWriter } from '../../utils/zip-writer';
import { logger } from '../../utils/logger';
import { defineTools, str, SuwiContext } from '../tools';

const MAX_BILLS = 400;
const MAX_BYTES = 350 * 1024 * 1024;
const MAX_FILE = 25 * 1024 * 1024;
const KEEP_MS = 2 * 3600_000;
const STATUSES = ['pending', 'approved', 'paid', 'declined'] as const;

const title = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());
/** Safe in a zip on Windows and macOS: no slashes, colons or other reserved marks. */
const safe = (s: string, max = 60) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || 'file';
const extOf = (name: string | undefined, url: string) => {
  const m = /\.([a-z0-9]{1,5})$/i.exec(name ?? '') ?? /\.([a-z0-9]{1,5})(?:\?|$)/i.exec(new URL(url).pathname);
  return m ? `.${m[1].toLowerCase()}` : '';
};
const csvCell = (v: string | number) => { const s = String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const inr = (r: number) => `Rs ${r.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export interface BillsZipFilter { status?: string; month?: string; from?: string; to?: string; userId?: string; department?: string; type?: string }

/** The claims the zip would hold, from the same list the Reimbursements page shows. */
export async function claimsForZip(ctx: SuwiContext, f: BillsZipFilter) {
  const status = STATUSES.find((s) => s === f.status);
  const month = /^\d{4}-\d{2}$/.test(f.month ?? '') ? f.month : '';
  const from = /^\d{4}-\d{2}-\d{2}$/.test(f.from ?? '') ? f.from! : '';
  const to = /^\d{4}-\d{2}-\d{2}$/.test(f.to ?? '') ? f.to! : '';
  const dept = (f.department ?? '').trim().toLowerCase();
  const type = (f.type ?? '').trim().toLowerCase();
  const all = await listAllReimbursementsForAdmin(ctx.userId, status ? { status } : {});
  return all.filter((c) => {
    if (status && c.status !== status) return false;
    if (month && c.expenseDate.slice(0, 7) !== month) return false;
    if (from && c.expenseDate < from) return false;
    if (to && c.expenseDate > to) return false;
    if (f.userId && c.userId !== f.userId) return false;
    if (dept && (c.employee.department ?? '').toLowerCase() !== dept) return false;
    if (type && c.category !== type) return false;
    return true;
  });
}

function describe(f: BillsZipFilter): string {
  const parts = [
    f.status && f.status !== 'all' ? f.status : '',
    f.type ? title(f.type) : '',
    f.month ? new Date(`${f.month}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : '',
    f.from || f.to ? `${f.from ?? '…'} to ${f.to ?? '…'}` : '',
    f.department ?? '',
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'all claims';
}

defineTools({
  name: 'bills_zip',
  area: 'claims',
  // A zip of a few hundred bills takes longer than the usual lookup limit.
  timeoutMs: 120_000,
  label: (i) => `Bills zip (${describe(i as BillsZipFilter)})`,
  description: 'Makes ONE zip file of the bills (receipts) attached to reimbursement claims, for HR to download, with a folder per person and claims.csv listing every claim (name, employee ID, type, expense date, amount, status, file). Filter by status (pending, approved, paid, declined; default all), expense month (YYYY-MM) or from/to expense dates, one person (userId from search_people), department, or reimbursement type. Claims without a bill are listed in claims.csv but have no file. Use for "download all bills", "zip the November claims", "give me Rahul\'s bills", "bills for travel this quarter". Changes nothing. Reply with the count and total and tell them to use the Download button; never paste the link.',
  input_schema: {
    type: 'object',
    properties: {
      status: { type: 'string', enum: ['all', 'pending', 'approved', 'paid', 'declined'] },
      month: { type: 'string', description: 'Expense month YYYY-MM' },
      from: { type: 'string', description: 'Expense date from, YYYY-MM-DD' },
      to: { type: 'string', description: 'Expense date to, YYYY-MM-DD' },
      userId: { type: 'string', description: 'One person, from search_people' },
      department: { type: 'string' },
      type: { type: 'string', description: 'Reimbursement type name' },
    },
  },
  api: { method: 'GET', path: '/admin/reimbursements' },
  async run(ctx, i) {
    const f: BillsZipFilter = { status: str(i.status), month: str(i.month), from: str(i.from), to: str(i.to), userId: str(i.userId), department: str(i.department), type: str(i.type) };
    const claims = await claimsForZip(ctx, f);
    const withBill = claims.filter((c) => c.hasReceipt && c.receiptUrl);
    const total = claims.reduce((s, c) => s + c.amount, 0);
    if (!claims.length) return { data: { claims: 0, filter: describe(f), note: 'No claims match these filters, so there is nothing to zip.' }, links: [{ label: 'Open reimbursements', view: 'reimbursements' }] };
    if (!withBill.length) return { data: { claims: claims.length, totalAmount: total, bills: 0, filter: describe(f), note: 'None of these claims has a bill attached.' }, links: [{ label: 'Open reimbursements', view: 'reimbursements' }] };
    if (withBill.length > MAX_BILLS) return { data: { claims: claims.length, bills: withBill.length, filter: describe(f), note: `That is ${withBill.length} bills; one zip holds up to ${MAX_BILLS}. Ask for a narrower set (a month, a status or a department).` } , links: [{ label: 'Open reimbursements', view: 'reimbursements' }] };
    if (!hasReceiptStorage()) throw new Error('Bill storage is not set up on this server');

    const ids = [...new Set(claims.map((c) => c.userId))];
    const codes = new Map((await users().find({ org: ctx.org, userId: { $in: ids } } as never).project({ _id: 0, userId: 1, employeeId: 1 }).toArray()).map((u) => [u.userId as string, (u.employeeId as string | undefined) ?? '']));
    const dir = await mkdtemp(join(tmpdir(), 'suwi-bills-'));
    const path = join(dir, 'bills.zip');
    const zip = new ZipFileWriter(path);
    const fileOf = new Map<string, string>();
    const failed: string[] = [];
    let bytes = 0;
    let tooBig = false;
    try {
      // Four downloads at a time, written in order.
      for (let k = 0; k < withBill.length && !tooBig; k += 4) {
        const batch = withBill.slice(k, k + 4);
        const got = await Promise.all(batch.map(async (c) => {
          try {
            const res = await fetch(c.receiptUrl!, { signal: AbortSignal.timeout(30_000) });
            if (!res.ok) throw new Error(String(res.status));
            const buf = Buffer.from(await res.arrayBuffer());
            if (buf.length > MAX_FILE) throw new Error('over 25 MB');
            return buf;
          } catch { return null; }
        }));
        for (let j = 0; j < batch.length; j++) {
          const c = batch[j];
          const buf = got[j];
          if (!buf) { failed.push(`${c.employee.name}, ${c.expenseDate}`); continue; }
          if (bytes + buf.length > MAX_BYTES) { tooBig = true; break; }
          bytes += buf.length;
          const code = codes.get(c.userId);
          const folder = safe(`${c.employee.name}${code ? ` (${code})` : ''}`);
          const name = `${folder}/${c.expenseDate} ${safe(title(c.category), 30)} ${safe(inr(c.amount), 20)} ${c.status}${extOf(c.receiptName, c.receiptUrl!)}`;
          fileOf.set(c.id, await zip.add(name, buf));
        }
      }
      if (tooBig) { zip.abort(); return { data: { claims: claims.length, bills: withBill.length, filter: describe(f), note: 'These bills come to more than 350 MB, too large for one zip. Ask for a narrower set (a month, a status or a department).' }, links: [{ label: 'Open reimbursements', view: 'reimbursements' }] }; }
      const header = ['Employee', 'Employee ID', 'Department', 'Type', 'Expense date', 'Amount (Rs)', 'Status', 'Filed on', 'Bill file'];
      const lines = claims.map((c) => [c.employee.name, codes.get(c.userId) ?? '', c.employee.department ?? '', title(c.category), c.expenseDate, c.amount, c.status, c.createdAt.slice(0, 10), fileOf.get(c.id) ?? (c.hasReceipt ? 'could not be fetched' : 'no bill')].map(csvCell).join(','));
      await zip.add('claims.csv', Buffer.from(`﻿${[header.join(','), ...lines].join('\r\n')}\r\n`, 'utf8'));
      const size = await zip.finish();
      const fileName = `bills-${safe(describe(f), 50).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'all'}-${ctx.today}.zip`;
      const key = await uploadSuwiExport(ctx.org, fileName, path, size, 'application/zip', ctx.userId);
      void sweepSuwiExports(ctx.org, KEEP_MS).catch(() => undefined);
      setTimeout(() => { deleteSuwiExport(key).catch((e) => logger.warn('Suwi bills zip not removed', { key }, e)); }, KEEP_MS).unref();
      const url = await presignSuwiExport(key, fileName);
      return {
        data: {
          filter: describe(f), claims: claims.length, bills: fileOf.size, totalAmount: total, sizeMb: Math.round((size / 1048576) * 10) / 10,
          withoutBill: claims.length - withBill.length, couldNotFetch: failed.length, people: ids.length,
          note: 'The zip is ready: HR downloads it with the Download button under your answer (link works for one hour). Do not paste a link.',
        },
        // `file`: the panel downloads it through the API inside the chat, with progress; `url` is the direct link for older panels.
        links: [{ label: `Download ${fileOf.size} bills (.zip)`, url, file: { path: `/suwi/exports/${key.split('/').slice(-2).map(encodeURIComponent).join('/')}`, name: fileName, size } }, { label: 'Open reimbursements', view: 'reimbursements' }],
      };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  },
});
