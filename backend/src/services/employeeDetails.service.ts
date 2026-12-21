/**
 * Documents and details on every employee's profile (21 Dec 2026, behind features.employeeDetails).
 *
 * Old employees never went through pre-boarding, so their address, emergency contact, education,
 * ID numbers, bank/PF and documents were never collected. Each employee gets one record
 * (`employee_details`) with the same sections and document list as onboarding:
 *
 * - The app shows "Documents and details" under My Profile › Work detail, with a count of what is
 *   pending: a required section or document not sent yet, or one HR asked for again.
 * - The employee fills a section (prefilled from their record) or uploads a document: it goes to HR
 *   (`in_review`). HR approves it (locked for the employee) or asks again with a note (`sent_back`).
 * - The first read seeds the record from the person's onboarding journey (answers, HR approvals and
 *   documents) and from payroll's bank details, so a new joiner is never asked twice.
 * - Approving Bank and PF writes them to payroll (as the onboarding bank/PF approval does).
 *
 * The rules for each section's answers are onboarding's own (lifecycle/profile.ts sectionValue).
 */
import { randomUUID } from 'node:crypto';
import { candidateDocuments, companies, employeeDetails, employeePaymentDetails, journeys, lifecycleFiles, lifecycleTemplates, users } from '../config/db';
import type { EmployeeDetails, EmployeeDetailsDocument, EmployeeDetailsSection, DetailsStatus } from '../models/employeeDetails.model';
import type { CandidateProfile, EmergencyContact, Journey, PfNominee } from '../models/lifecycle.model';
import { savePfNominees, setPaymentDetails } from './employeePayment.service';
import { decryptField, encryptField, fieldKeyConfigured } from './fieldCrypto';
import { DEFAULT_DOCUMENTS, documentListFor } from './lifecycle/documents';
import { checkUpload, fileMeta, readFileBytes, removeFile, storeFile } from './lifecycle/files';
import { NOMINEE_RELATIONS } from './lifecycle/joinerDetails';
import { PROFILE_OPTIONS, RELATIONS, sectionValue } from './lifecycle/profile';
import { indianMobile } from './lifecycle/portal';

export class EmployeeDetailsError extends Error {
  constructor(public statusCode: number, message: string) { super(message); }
}

export const DETAIL_SECTIONS: readonly EmployeeDetailsSection[] = ['personal', 'contact', 'emergency', 'education', 'ids', 'bank'];
const SECTION_TITLE: Record<EmployeeDetailsSection, string> = {
  personal: 'Personal details', contact: 'Contact and address', emergency: 'Emergency contact',
  education: 'Education and experience', ids: 'ID numbers', bank: 'Bank account and PF',
};
const MAX_FILES = 4;
/** Documents a person on their first job can say do not apply. */
const FIRST_JOB_DOCUMENTS = new Set(['last_payslip']);
/** Labels the app and HR read for these keys, whatever the template calls them. */
const DOCUMENT_LABEL: Record<string, string> = { last_payslip: "Last company's payslip" };
const MAX_NOMINEES = 5;
/** Files of this record are stored under this owner id (lifecycle_files.journeyId), so they can be told from a journey's. */
const ownerOf = (userId: string) => `details-${userId}`;

const text = (v: unknown, max = 120) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const bad = (message: string) => new EmployeeDetailsError(400, message);

export async function employeeDetailsOn(org: string | undefined): Promise<boolean> {
  if (!org) return false;
  const company = await companies().findOne({ id: org }, { projection: { _id: 0, 'features.employeeDetails': 1 } });
  return company?.features?.employeeDetails === true;
}

async function requireOn(org: string): Promise<void> {
  if (!(await employeeDetailsOn(org))) throw new EmployeeDetailsError(404, 'Not available');
}

// ─── The record, seeded on first read ────────────────────────────────────────

async function documentList(org: string, journey: Journey | null) {
  if (journey) return documentListFor(journey);
  const tpl = await lifecycleTemplates().findOne({ org, kind: 'onboarding', isDefault: true }, { projection: { _id: 0, tasks: 1 } });
  return tpl ? documentListFor({ templateSnapshot: { tasks: tpl.tasks } } as Pick<Journey, 'templateSnapshot'>) : DEFAULT_DOCUMENTS;
}

async function journeyOf(org: string, userId: string): Promise<Journey | null> {
  return journeys().find({ org, userId, kind: 'onboarding' }, { projection: { _id: 0 } }).sort({ createdAt: -1 }).limit(1).next() as Promise<Journey | null>;
}

/** The person's record, made the first time from their journey, payroll and the company's document list. */
export async function ensureDetails(org: string, userId: string, now = new Date()): Promise<EmployeeDetails> {
  const existing = await employeeDetails().findOne({ org, userId }, { projection: { _id: 0 } });
  if (existing) return existing;
  const user = await users().findOne({ userId, org }, { projection: { _id: 0, userId: 1 } });
  if (!user) throw new EmployeeDetailsError(404, 'Employee not found');
  const [journey, pay] = await Promise.all([
    journeyOf(org, userId),
    employeePaymentDetails().findOne({ org, userId }, { projection: { _id: 0, accountHolder: 1, bankName: 1, ifsc: 1, accountLast4: 1, uanLast4: 1, nominees: 1 } }),
  ]);
  const record: EmployeeDetails = {
    id: randomUUID(), org, userId, profile: {}, sections: {}, documents: [], createdAt: now, updatedAt: now,
  };
  const sent = (status: DetailsStatus) => ({ status, sentAt: now });
  if (journey) {
    record.seededFromJourneyId = journey.id;
    const p = journey.profile ?? {};
    const { bank: _bank, savedAt: _savedAt, ...rest } = p;
    record.profile = rest;
    const approved = (k: string) => Boolean((journey.profileApprovals as Record<string, unknown> | undefined)?.[k]);
    const seed = (k: EmployeeDetailsSection, filled: boolean) => {
      if (approved(k)) record.sections[k] = { status: 'approved', sentAt: now, reviewedAt: now, reviewedByName: 'Onboarding' };
      else if (filled) record.sections[k] = sent('in_review');
    };
    seed('personal', Boolean(p.personal));
    seed('contact', Boolean(p.contact));
    seed('education', Boolean(p.education));
    seed('ids', Boolean(p.ids?.aadhaarLast4 && p.ids?.panLast4));
    if (journey.aboutYou?.emergencyContact) {
      record.emergencyContact = journey.aboutYou.emergencyContact;
      seed('emergency', true);
    }
  }
  if (pay?.accountLast4) {
    // In payroll already: the bank section is approved as it stands.
    record.bank = {
      holderName: pay.accountHolder ?? '', bankName: pay.bankName ?? '', ifsc: pay.ifsc ?? '', accountLast4: pay.accountLast4,
      firstJob: !pay.uanLast4, ...(pay.uanLast4 ? { uanLast4: pay.uanLast4 } : {}), nominees: (pay.nominees ?? []).map((n) => ({ name: n.name, relation: n.relation, share: n.share })),
    };
    record.sections.bank = { status: 'approved', sentAt: now, reviewedAt: now, reviewedByName: 'Payroll' };
  }
  const journeyDocs = journey ? await candidateDocuments().find({ journeyId: journey.id }, { projection: { _id: 0 } }).toArray() : [];
  record.documents = (await documentList(org, journey)).map((d) => {
    const from = journeyDocs.find((x) => x.docKey === d.key && (x.status === 'approved' || x.status === 'in_review') && x.fileIds.length);
    return {
      key: d.key, label: d.label, required: d.required,
      fileIds: from ? [...from.fileIds] : [],
      status: from ? from.status as DetailsStatus : 'todo',
      ...(from?.uploadedAt ? { uploadedAt: from.uploadedAt } : {}),
      ...(from?.status === 'approved' ? { reviewedAt: from.reviewedAt ?? now, reviewedByName: from.reviewedByName ?? 'Onboarding' } : {}),
    };
  });
  try {
    await employeeDetails().insertOne({ ...record, _id: `${org}:${userId}` } as never);
  } catch (error) {
    // Two first reads at once: the second is refused and reads the first one's record.
    if ((error as { code?: number } | null)?.code !== 11000) throw error;
    return (await employeeDetails().findOne({ org, userId }, { projection: { _id: 0 } }))!;
  }
  return record;
}

// ─── The view (the app and the dashboard) ────────────────────────────────────

/** Pending for the employee: a required item not sent, or one HR asked for again. */
const pendingSection = (status: DetailsStatus | undefined) => !status || status === 'todo' || status === 'sent_back';
const pendingDocument = (d: EmployeeDetailsDocument) => d.status === 'sent_back' || (d.required && d.status === 'todo');

export function pendingCount(r: Pick<EmployeeDetails, 'sections' | 'documents'>): number {
  return DETAIL_SECTIONS.filter((k) => pendingSection(r.sections[k]?.status)).length + r.documents.filter(pendingDocument).length;
}

async function prefill(org: string, userId: string) {
  const u = await users().findOne({ userId, org }, { projection: { _id: 0, name: 1, birthday: 1, gender: 1, phone: 1 } });
  const gender = PROFILE_OPTIONS.genders.find((g) => g.toLowerCase() === String(u?.gender ?? '').toLowerCase());
  const dob = u?.birthday ? new Date(u.birthday).toISOString().slice(0, 10) : undefined;
  return {
    ...(u?.name ? { fullName: u.name } : {}), ...(dob ? { dob } : {}), ...(gender ? { gender } : {}),
    ...(indianMobile(u?.phone) ? { mobile: indianMobile(u?.phone)! } : {}),
  };
}

function summaryOf(k: EmployeeDetailsSection, r: EmployeeDetails): string | undefined {
  const p = r.profile;
  switch (k) {
    case 'personal': return p.personal ? [p.personal.dob, p.personal.gender].filter(Boolean).join(' · ') : undefined;
    case 'contact': return p.contact ? [p.contact.current.city, p.contact.current.state].filter(Boolean).join(', ') : undefined;
    case 'emergency': return r.emergencyContact ? `${r.emergencyContact.name} (${r.emergencyContact.relation})` : undefined;
    case 'education': return p.education ? `${p.education.qualification} · ${p.education.year}` : undefined;
    case 'ids': return p.ids?.aadhaarLast4 || p.ids?.panLast4 ? [p.ids.aadhaarLast4 ? `Aadhaar •••• ${p.ids.aadhaarLast4}` : '', p.ids.panLast4 ? `PAN ••••${p.ids.panLast4}` : ''].filter(Boolean).join(' · ') : undefined;
    case 'bank': return r.bank ? `${r.bank.bankName || 'Account'} •••• ${r.bank.accountLast4}` : undefined;
  }
}

async function viewOf(r: EmployeeDetails, forHr: boolean) {
  const files = await lifecycleFiles().find({ id: { $in: r.documents.flatMap((d) => d.fileIds) } }, { projection: { _id: 0 } }).toArray();
  const p = r.profile;
  return {
    enabled: true,
    pending: pendingCount(r),
    sections: DETAIL_SECTIONS.map((key) => {
      const s = r.sections[key];
      const status: DetailsStatus = s?.status ?? 'todo';
      return {
        key, title: SECTION_TITLE[key], status,
        editable: status !== 'approved',
        ...(summaryOf(key, r) ? { summary: summaryOf(key, r) } : {}),
        ...(s?.hrNote ? { hrNote: s.hrNote } : {}),
        ...(s?.sentAt ? { sentAt: new Date(s.sentAt).toISOString() } : {}),
        ...(s?.reviewedAt ? { reviewedAt: new Date(s.reviewedAt).toISOString() } : {}),
        ...(s?.reviewedByName ? { reviewedByName: s.reviewedByName } : {}),
      };
    }),
    // A document that does not apply (first job) is on neither list.
    documents: r.documents.filter((d) => d.status !== 'not_needed').map((d) => ({
      key: d.key, label: DOCUMENT_LABEL[d.key] ?? d.label, required: d.required, status: d.status,
      ...(FIRST_JOB_DOCUMENTS.has(d.key) ? { firstJobChoice: true } : {}),
      files: d.fileIds.map((id) => files.find((f) => f.id === id)).filter((f): f is NonNullable<typeof f> => Boolean(f)).map(fileMeta),
      ...(d.hrNote ? { hrNote: d.hrNote } : {}),
      ...(d.uploadedAt ? { uploadedAt: new Date(d.uploadedAt).toISOString() } : {}),
      ...(d.reviewedAt ? { reviewedAt: new Date(d.reviewedAt).toISOString() } : {}),
      ...(d.reviewedByName ? { reviewedByName: d.reviewedByName } : {}),
    })),
    // Secrets as their last four only.
    values: {
      ...(p.personal ? { personal: p.personal } : {}),
      ...(p.contact ? { contact: p.contact } : {}),
      ...(p.education ? { education: p.education } : {}),
      ...(p.experience ? { experience: p.experience } : {}),
      ...(p.ids ? { ids: { aadhaarLast4: p.ids.aadhaarLast4, panLast4: p.ids.panLast4 } } : {}),
      ...(r.emergencyContact ? { emergencyContact: r.emergencyContact } : {}),
      ...(r.bank ? { bank: { holderName: r.bank.holderName, bankName: r.bank.bankName, ifsc: r.bank.ifsc, accountLast4: r.bank.accountLast4, firstJob: r.bank.firstJob, ...(r.bank.uanLast4 ? { uanLast4: r.bank.uanLast4 } : {}), nominees: r.bank.nominees } } : {}),
    },
    prefill: await prefill(r.org, r.userId),
    options: { ...PROFILE_OPTIONS, relations: RELATIONS, nomineeRelations: NOMINEE_RELATIONS },
    ...(forHr ? { updatedAt: new Date(r.updatedAt).toISOString() } : {}),
  };
}

// ─── The employee (app) ──────────────────────────────────────────────────────

type Me = { userId: string; org: string };

/** GET /me/details — `{ enabled: false }` while the company's switch is off. */
export async function myDetails(me: Me) {
  if (!(await employeeDetailsOn(me.org))) return { enabled: false };
  return viewOf(await ensureDetails(me.org, me.userId), false);
}

function emergencyOf(raw: unknown, ownPhone: string | undefined): EmergencyContact {
  const ec = (raw ?? {}) as Record<string, unknown>;
  const name = text(ec.name, 80);
  if (!name) throw bad('Add your emergency contact’s name');
  const relation = String(ec.relation ?? '') as EmergencyContact['relation'];
  if (!(RELATIONS as readonly string[]).includes(relation)) throw bad('Pick how your emergency contact is related to you');
  const phone = indianMobile(ec.phone);
  if (!phone) throw bad('The emergency contact’s mobile number must be +91 and 10 digits');
  if (ownPhone && phone === indianMobile(ownPhone)) throw bad('Add someone else’s number, not your own');
  return { name, relation, phone };
}

function nomineesOf(raw: unknown): PfNominee[] {
  if (!Array.isArray(raw) || !raw.length) throw bad('Add at least one nominee');
  if (raw.length > MAX_NOMINEES) throw bad(`Add at most ${MAX_NOMINEES} nominees`);
  const list = raw.map((x, i) => {
    const n = (x ?? {}) as Record<string, unknown>;
    const which = raw.length === 1 ? 'your nominee' : `nominee ${i + 1}`;
    const name = text(n.name, 80);
    if (!name) throw bad(`Add the name of ${which}`);
    const relation = String(n.relation ?? '');
    if (!(NOMINEE_RELATIONS as readonly string[]).includes(relation)) throw bad(`Pick how ${which} is related to you`);
    const share = Number(n.share);
    if (!Number.isInteger(share) || share < 1 || share > 100) throw bad(`The share of ${which} is a whole number from 1 to 100`);
    return { name, relation, share };
  });
  const total = list.reduce((sum, n) => sum + n.share, 0);
  if (total !== 100) throw bad(`The nominees’ shares add up to ${total}%; they must add up to 100%`);
  return list;
}

function bankOf(body: Record<string, unknown>, kept: EmployeeDetails['bank']): NonNullable<EmployeeDetails['bank']> {
  const holderName = text(body.holderName, 120);
  if (!holderName) throw bad('Add the account holder’s name');
  const bankName = text(body.bankName, 80);
  if (!bankName) throw bad('Add the bank’s name');
  const ifsc = text(body.ifsc, 11).toUpperCase();
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) throw bad('That IFSC is not valid: 4 letters, 0, then 6 letters or digits');
  const out: NonNullable<EmployeeDetails['bank']> = { holderName, bankName, ifsc, accountLast4: '', firstJob: body.firstJob === true, nominees: nomineesOf(body.nominees) };
  const acc = text(body.accountNumber, 24).replace(/\s+/g, '');
  if (acc) {
    if (!/^\d{9,18}$/.test(acc)) throw bad('An account number is 9 to 18 digits');
    if (text(body.accountNumberAgain, 24).replace(/\s+/g, '') !== acc) throw bad('The two account numbers don’t match');
    if (!fieldKeyConfigured()) throw new EmployeeDetailsError(503, 'Bank details can’t be saved right now');
    out.accountLast4 = acc.slice(-4);
    out.accountNumberEnc = encryptField(acc);
  } else if (kept?.accountLast4) {
    out.accountLast4 = kept.accountLast4;
    if (kept.accountNumberEnc) out.accountNumberEnc = kept.accountNumberEnc;
  } else throw bad('Add your account number');
  if (!out.firstJob) {
    const uan = String(body.uan ?? '').replace(/\s/g, '');
    if (uan) {
      if (!/^\d{12}$/.test(uan)) throw bad('A UAN is 12 digits');
      if (!fieldKeyConfigured()) throw new EmployeeDetailsError(503, 'PF details can’t be saved right now');
      out.uanLast4 = uan.slice(-4);
      out.uanEnc = encryptField(uan);
    } else if (kept?.uanLast4) {
      out.uanLast4 = kept.uanLast4;
      if (kept.uanEnc) out.uanEnc = kept.uanEnc;
    } else throw bad('Add your UAN, or choose “This is my first job”');
  }
  return out;
}

/** PUT /me/details/sections/:key — one section's answers, to HR. Not once HR has approved it. */
export async function saveMySection(me: Me, keyRaw: string, body: Record<string, unknown>, now = new Date()) {
  await requireOn(me.org);
  const key = DETAIL_SECTIONS.find((k) => k === keyRaw);
  if (!key) throw bad(`section is one of ${DETAIL_SECTIONS.join(', ')}`);
  const r = await ensureDetails(me.org, me.userId, now);
  if (r.sections[key]?.status === 'approved') throw new EmployeeDetailsError(409, 'HR approved this section; ask HR to change it');
  const set: Record<string, unknown> = { [`sections.${key}`]: { status: 'in_review', sentAt: now }, updatedAt: now };
  if (key === 'emergency') {
    const own = await users().findOne({ userId: me.userId }, { projection: { _id: 0, phone: 1 } });
    set.emergencyContact = emergencyOf(body.emergencyContact ?? body, own?.phone);
  } else if (key === 'bank') {
    set.bank = bankOf(body, r.bank);
  } else {
    const value = sectionValue(key, body, { profile: r.profile } as Journey, now) as CandidateProfile;
    for (const [k, v] of Object.entries(value)) set[`profile.${k}`] = v;
  }
  // Not over an approval made meanwhile.
  const res = await employeeDetails().updateOne({ id: r.id, [`sections.${key}.status`]: { $ne: 'approved' } }, { $set: set });
  if (!res.matchedCount) throw new EmployeeDetailsError(409, 'HR approved this section; ask HR to change it');
  return myDetails(me);
}

/** POST /me/details/documents/:key/files — one file (PDF, JPG or PNG), to HR. A re-upload after HR asked again replaces the old files. */
export async function uploadMyDocument(me: Me, key: string, file: { originalname?: string; buffer: Buffer } | undefined, now = new Date()) {
  await requireOn(me.org);
  if (!file) throw bad('Choose a file to upload');
  const r = await ensureDetails(me.org, me.userId, now);
  const doc = r.documents.find((d) => d.key === key);
  if (!doc) throw new EmployeeDetailsError(404, 'Document not found');
  if (doc.status === 'approved') throw new EmployeeDetailsError(409, 'HR has already approved this document');
  const replacing = doc.status === 'sent_back' ? doc.fileIds : [];
  if (doc.fileIds.length - replacing.length + 1 > MAX_FILES) throw bad(`Up to ${MAX_FILES} files per document`);
  const type = checkUpload(file.buffer);
  const stored = await storeFile(me.org, ownerOf(me.userId), { name: file.originalname || doc.label, contentType: type, bytes: file.buffer }, 'candidate');
  const fileIds = [...doc.fileIds.filter((id) => !replacing.includes(id)), stored.id];
  const res = await employeeDetails().updateOne(
    { id: r.id, documents: { $elemMatch: { key, status: { $ne: 'approved' } } } },
    { $set: { 'documents.$.fileIds': fileIds, 'documents.$.status': 'in_review', 'documents.$.uploadedAt': now, updatedAt: now } },
  );
  if (!res.matchedCount) {
    await removeFile(stored.id);
    throw new EmployeeDetailsError(409, 'HR has already approved this document');
  }
  await removeOwnFiles(me.userId, replacing);
  return myDetails(me);
}

/** POST /me/details/documents/:key/first-job — "This is my first company": the document does not apply. */
export async function markFirstJob(me: Me, key: string, now = new Date()) {
  await requireOn(me.org);
  if (!FIRST_JOB_DOCUMENTS.has(key)) throw bad('Only the last company\'s payslip can be marked this way');
  const r = await ensureDetails(me.org, me.userId, now);
  const doc = r.documents.find((d) => d.key === key);
  if (!doc) throw new EmployeeDetailsError(404, 'Document not found');
  if (doc.status === 'approved' || doc.status === 'in_review') throw new EmployeeDetailsError(409, 'This document is already with HR');
  await employeeDetails().updateOne({ id: r.id, 'documents.key': key }, {
    $set: { 'documents.$.status': 'not_needed', 'documents.$.reviewedAt': now, updatedAt: now },
    $unset: { 'documents.$.hrNote': '' },
  });
  return myDetails(me);
}

/** DELETE /me/details/documents/:key/files/:fileId — a file sent by mistake, before HR approves. */
export async function removeMyDocumentFile(me: Me, key: string, fileId: string) {
  await requireOn(me.org);
  const r = await ensureDetails(me.org, me.userId);
  const doc = r.documents.find((d) => d.key === key);
  if (!doc || !doc.fileIds.includes(fileId)) throw new EmployeeDetailsError(404, 'File not found');
  if (doc.status === 'approved') throw new EmployeeDetailsError(409, 'HR has already approved this document');
  const left = doc.fileIds.filter((id) => id !== fileId);
  await employeeDetails().updateOne({ id: r.id, 'documents.key': key }, { $set: {
    'documents.$.fileIds': left, ...(left.length ? {} : { 'documents.$.status': doc.hrNote ? 'sent_back' : 'todo' }), updatedAt: new Date(),
  } });
  await removeOwnFiles(me.userId, [fileId]);
  return myDetails(me);
}

/** Only this record's own uploads are removed; a file carried over from the journey stays with the journey. */
async function removeOwnFiles(userId: string, ids: string[]) {
  if (!ids.length) return;
  const own = await lifecycleFiles().find({ id: { $in: ids }, journeyId: ownerOf(userId) }, { projection: { _id: 0, id: 1 } }).toArray();
  for (const f of own) await removeFile(f.id).catch(() => undefined);
}

/** GET /me/details/files/:fileId — one of their own documents' files. */
export async function myDocumentFile(me: Me, fileId: string) {
  await requireOn(me.org);
  const r = await ensureDetails(me.org, me.userId);
  if (!r.documents.some((d) => d.fileIds.includes(fileId))) throw new EmployeeDetailsError(404, 'File not found');
  const file = await lifecycleFiles().findOne({ id: fileId, org: me.org }, { projection: { _id: 0 } });
  if (!file) throw new EmployeeDetailsError(404, 'File not found');
  return { name: file.name, contentType: file.contentType, bytes: await readFileBytes(file) };
}

// ─── HR (dashboard: the employee's profile) ──────────────────────────────────

type Hr = { org: string; userId: string; name: string };

/** GET /admin/employees/:userId/details */
export async function detailsForHr(hr: Hr, userId: string) {
  if (!(await employeeDetailsOn(hr.org))) return { enabled: false };
  return viewOf(await ensureDetails(hr.org, userId), true);
}

function decisionOf(input: Record<string, unknown>): { approve: boolean; note: string } {
  const decision = String(input.decision ?? '');
  if (decision !== 'approve' && decision !== 'send_back') throw bad('Decision must be approve or send_back');
  const note = text(input.note, 1000);
  if (decision === 'send_back' && !note) throw bad('Say what needs fixing');
  return { approve: decision === 'approve', note };
}

/** POST /admin/employees/:userId/details/sections/:key/review — approve (Bank and PF go to payroll), or ask again with a note. */
export async function reviewSection(hr: Hr, userId: string, keyRaw: string, input: Record<string, unknown>, now = new Date()) {
  await requireOn(hr.org);
  const key = DETAIL_SECTIONS.find((k) => k === keyRaw);
  if (!key) throw bad(`section is one of ${DETAIL_SECTIONS.join(', ')}`);
  const { approve, note } = decisionOf(input);
  const r = await ensureDetails(hr.org, userId, now);
  const status = r.sections[key]?.status;
  if (approve ? status !== 'in_review' : status === 'sent_back') throw new EmployeeDetailsError(409, approve ? 'Only a section sent to you can be approved' : 'This section is already asked for again');
  if (approve && key === 'bank' && r.bank) {
    // Payroll's own write: refused (403) for someone without payroll access.
    const fields: Record<string, unknown> = { accountHolder: r.bank.holderName, bankName: r.bank.bankName, ifsc: r.bank.ifsc };
    if (r.bank.accountNumberEnc) fields.accountNumber = decryptField(r.bank.accountNumberEnc);
    if (r.bank.uanEnc) fields.uan = decryptField(r.bank.uanEnc);
    await setPaymentDetails(hr.userId, userId, fields);
    if (r.bank.nominees.length) await savePfNominees(hr.org, userId, r.bank.nominees, hr.userId);
  }
  const next = approve
    ? { status: 'approved', sentAt: r.sections[key]?.sentAt ?? now, reviewedAt: now, reviewedByName: hr.name }
    : { status: 'sent_back', ...(r.sections[key]?.sentAt ? { sentAt: r.sections[key]!.sentAt } : {}), hrNote: note, reviewedAt: now, reviewedByName: hr.name };
  await employeeDetails().updateOne({ id: r.id }, { $set: { [`sections.${key}`]: next, updatedAt: now } });
  return detailsForHr(hr, userId);
}

/** POST /admin/employees/:userId/details/documents/:key/review — approve an uploaded document, or ask to re-upload with a note. */
export async function reviewDocument(hr: Hr, userId: string, key: string, input: Record<string, unknown>, now = new Date()) {
  await requireOn(hr.org);
  const { approve, note } = decisionOf(input);
  const r = await ensureDetails(hr.org, userId, now);
  const doc = r.documents.find((d) => d.key === key);
  if (!doc) throw new EmployeeDetailsError(404, 'Document not found');
  if (approve ? doc.status !== 'in_review' : doc.status === 'sent_back') throw new EmployeeDetailsError(409, approve ? 'Only an uploaded document can be approved' : 'This document is already asked for again');
  await employeeDetails().updateOne({ id: r.id, 'documents.key': key }, approve
    ? { $set: { 'documents.$.status': 'approved', 'documents.$.reviewedAt': now, 'documents.$.reviewedByName': hr.name, updatedAt: now }, $unset: { 'documents.$.hrNote': '' } }
    : { $set: { 'documents.$.status': 'sent_back', 'documents.$.hrNote': note, 'documents.$.reviewedAt': now, 'documents.$.reviewedByName': hr.name, updatedAt: now } });
  return detailsForHr(hr, userId);
}

/** Whether a stored file is one of this org's employee documents (the dashboard's file route lets People › Employees open these). */
export async function isEmployeeDocumentFile(org: string, fileId: string): Promise<boolean> {
  return Boolean(await employeeDetails().findOne({ org, 'documents.fileIds': fileId }, { projection: { _id: 1 } }));
}
