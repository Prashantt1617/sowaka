/**
 * The portal's Employee profile (the 18 Nov portal design, A2 / C1–C7): the
 * sections the candidate fills before joining. Personal details, contact and
 * address, education and experience and ID numbers are kept here
 * (`journey.profile`); the emergency contact stays in About you (portal.ts,
 * which also completes the About-you task). Bank account and PF is no longer a
 * profile section (24 Nov): it is its own task, declared in the joiner app
 * (joinerDetails.ts, `journey.bankPfRequest`) and edited by HR on the
 * pre-boarding profile's Salary details (preboardingProfile.ts); what the
 * portal stored before (`profile.bank`, `aboutYou.pf`) stays readable. The uploads stay the
 * template's documents, shown inside the section they belong to; the photo is
 * one stored file. The account number, Aadhaar and PAN are kept encrypted with
 * only their last four in the clear; nobody reads them back on the portal.
 * Editable, like About you, until the day before joining.
 */
import { journeys } from '../../config/db';
import type { AboutYou, CandidateProfile, Journey, ProfileAddress } from '../../models/lifecycle.model';
import { encryptField, fieldKeyConfigured } from '../fieldCrypto';
import { journeyDocumentsView, type CandidateDocumentView } from './documents';
import { addDays } from './emails';
import { checkUpload, LifecycleOfferError, removeFile, storeFile } from './files';
import { CLOSED_STATUSES } from './portalAuth';
import { assertSectionOpen, sectionLocked, sectionOfDocument } from './profileLock';

const ALL_SECTIONS = ['personal', 'contact', 'emergency', 'bank', 'education', 'ids', 'photo'] as const;
export type ProfileSection = (typeof ALL_SECTIONS)[number];
/**
 * What pre-boarding asks for: five sections. The photo is no longer a step (23 Nov), and bank account
 * and PF is its own task (24 Nov, see bankPfStatus): both stay readable, neither is counted.
 */
export const PROFILE_SECTIONS: readonly ProfileSection[] = ALL_SECTIONS.filter((k) => k !== 'photo' && k !== 'bank');
/** The Final designs' wording (App and team pages): "ID documents". The portal keeps its own titles. */
export const appSectionTitle = (k: ProfileSection) => (k === 'ids' ? 'ID documents' : PROFILE_SECTION_TITLE[k]);

export const PROFILE_SECTION_TITLE: Record<ProfileSection, string> = {
  personal: 'Personal details', contact: 'Contact and address', emergency: 'Emergency contact', bank: 'Bank account and PF',
  education: 'Education and experience', ids: 'ID documents (Aadhaar, PAN)', photo: 'Photo',
};
const GENDERS = ['Male', 'Female', 'Other'] as const;
const MARITAL = ['Single', 'Married', 'Divorced', 'Widowed', 'Prefer not to say'] as const;
const QUALIFICATIONS = ['Class 10', 'Class 12', 'Diploma', 'Graduate', 'Postgraduate', 'Doctorate', 'Other'] as const;
export const PROFILE_OPTIONS = { genders: GENDERS, marital: MARITAL, qualifications: QUALIFICATIONS };
/** How an emergency contact is related to the candidate (About you, and the portal's Emergency contact). */
export const RELATIONS = ['Parent', 'Partner', 'Sibling', 'Friend'] as const;

/** Which of the template's documents each section shows (profileLock.ts, so documents.ts can use it too). */
export { sectionOfDocument } from './profileLock';

// As portal.ts has them (kept here so the two modules do not import each other).
const aboutYouOf = (journey: Journey) => journey.aboutYou ?? {};
function indianMobile(value: unknown): string | null {
  const digits = String(value ?? '').replace(/[\s()-]/g, '').replace(/^\+?91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}
const text = (v: unknown, max = 120) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | undefined => (list.includes(v as T) ? (v as T) : undefined);
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const isMonth = (v: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

function address(v: unknown, what: string): ProfileAddress {
  const a = (v ?? {}) as Record<string, unknown>;
  const out = { line: text(a.line, 200), city: text(a.city, 80), state: text(a.state, 80), pin: text(a.pin, 6) };
  if (!out.line) throw new LifecycleOfferError(400, `Add the house, building and street of your ${what}`);
  if (!out.city) throw new LifecycleOfferError(400, `Add the city of your ${what}`);
  if (!out.state) throw new LifecycleOfferError(400, `Pick the state of your ${what}`);
  if (!/^[1-9]\d{5}$/.test(out.pin)) throw new LifecycleOfferError(400, `The PIN code of your ${what} is 6 digits`);
  return out;
}

/**
 * About you with what was sent applied (each part checked as the portal checks it; parts left out
 * are kept): `emergencyContact`, `emergencyContact2` (null removes it) and `pf`. Saved by portal.ts
 * (the candidate) and preboardingProfile.ts (HR).
 */
export function aboutYouValue(journey: Journey, input: { emergencyContact?: unknown; emergencyContact2?: unknown; pf?: unknown }): AboutYou {
  const about: AboutYou = { ...aboutYouOf(journey) };
  // One contact as the portal sends it: name, relation, mobile and an optional second number.
  const contact = (raw: unknown, which: string): NonNullable<AboutYou['emergencyContact']> => {
    const ec = (raw ?? {}) as Record<string, unknown>;
    const name = String(ec.name ?? '').trim();
    if (!name || name.length > 80) throw new LifecycleOfferError(400, `Add ${which}’s name`);
    const relation = String(ec.relation ?? '') as (typeof RELATIONS)[number];
    if (!RELATIONS.includes(relation)) throw new LifecycleOfferError(400, `Pick how ${which} is related to you`);
    const phone = indianMobile(ec.phone);
    if (!phone) throw new LifecycleOfferError(400, `The mobile number for ${which} must be +91 and 10 digits`);
    if (phone === indianMobile(journey.candidate?.phone)) throw new LifecycleOfferError(400, 'Add someone else’s number, not your own');
    const altRaw = String(ec.altPhone ?? '').replace(/[\s()+-]/g, '');
    const alt = altRaw && altRaw !== '91' ? indianMobile(ec.altPhone) : null;
    if (altRaw && altRaw !== '91' && !alt) throw new LifecycleOfferError(400, `The other number for ${which} must be +91 and 10 digits`);
    return { name, relation, phone, ...(alt && alt !== phone ? { altPhone: alt } : {}) };
  };
  if (input.emergencyContact !== undefined) about.emergencyContact = contact(input.emergencyContact, 'your emergency contact');
  if (input.emergencyContact2 !== undefined) {
    if (input.emergencyContact2 === null) delete about.emergencyContact2;
    else about.emergencyContact2 = contact(input.emergencyContact2, 'your second contact');
  }
  if (input.pf !== undefined) {
    const pf = (input.pf ?? {}) as Record<string, unknown>;
    if (pf.firstJob === true) about.pf = { firstJob: true };
    else {
      // The UAN is optional (the portal's "UAN (optional)"): HR can find it from the last employer's records.
      const uan = String(pf.uan ?? '').replace(/\s/g, '');
      if (uan && !/^\d{12}$/.test(uan)) throw new LifecycleOfferError(400, 'Your UAN is 12 digits');
      about.pf = uan ? { firstJob: false, uan } : { firstJob: false };
    }
  }
  return about;
}

const secret = (plain: string) => (fieldKeyConfigured() ? { enc: encryptField(plain) } : {});

/** Builds one section's stored value from what the portal (or HR) sent (each section checked on its own). */
export function sectionValue(section: ProfileSection, input: Record<string, unknown>, journey: Journey, now: Date): Partial<CandidateProfile> {
  switch (section) {
    case 'personal': {
      const fullName = text(input.fullName, 100);
      if (!fullName) throw new LifecycleOfferError(400, 'Add your full name as on your ID');
      const dob = text(input.dob, 10);
      if (!isDay(dob)) throw new LifecycleOfferError(400, 'Add your date of birth');
      const age = (now.getTime() - Date.parse(`${dob}T00:00:00Z`)) / (365.25 * 86_400_000);
      if (age < 14 || age > 90) throw new LifecycleOfferError(400, 'Check your date of birth');
      const gender = oneOf(input.gender, GENDERS);
      if (!gender) throw new LifecycleOfferError(400, 'Pick your gender');
      const maritalStatus = oneOf(input.maritalStatus, MARITAL);
      return { personal: { fullName, ...(text(input.preferredName, 60) ? { preferredName: text(input.preferredName, 60) } : {}), dob, gender, ...(maritalStatus ? { maritalStatus } : {}), nationality: text(input.nationality, 60) || 'Indian' } };
    }
    case 'contact': {
      const mobile = indianMobile(input.mobile);
      if (!mobile) throw new LifecycleOfferError(400, 'Your mobile number must be +91 and 10 digits');
      const current = address(input.current, 'current address');
      const permanentSame = input.permanentSame !== false;
      return { contact: { mobile, current, permanentSame, ...(permanentSame ? {} : { permanent: address(input.permanent, 'permanent address') }) } };
    }
    case 'bank': {
      const holderName = text(input.holderName, 100);
      if (!holderName) throw new LifecycleOfferError(400, 'Add the account holder’s name');
      const ifsc = text(input.ifsc, 11).toUpperCase();
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) throw new LifecycleOfferError(400, 'That IFSC is not valid: 4 letters, 0, then 6 letters or digits');
      const kept = journey.profile?.bank;
      const acc = text(input.accountNumber, 24).replace(/\s+/g, '');
      if (!acc && kept?.accountLast4) return { bank: { ...kept, holderName, ifsc, ...(text(input.bankName, 80) ? { bankName: text(input.bankName, 80) } : {}) } };
      if (!/^\d{6,20}$/.test(acc)) throw new LifecycleOfferError(400, 'An account number is 6 to 20 digits');
      if (text(input.accountNumberAgain, 24).replace(/\s+/g, '') !== acc) throw new LifecycleOfferError(400, 'The two account numbers don’t match');
      const s = secret(acc);
      return { bank: { holderName, ifsc, accountLast4: acc.slice(-4), ...(s.enc ? { accountNumberEnc: s.enc } : {}), ...(text(input.bankName, 80) ? { bankName: text(input.bankName, 80) } : {}) } };
    }
    case 'education': {
      const qualification = oneOf(input.qualification, QUALIFICATIONS);
      if (!qualification) throw new LifecycleOfferError(400, 'Pick your highest qualification');
      const institution = text(input.institution, 120);
      if (!institution) throw new LifecycleOfferError(400, 'Add your college, university or school');
      const year = text(input.year, 4);
      const y = Number(year);
      if (!/^\d{4}$/.test(year) || y < 1960 || y > now.getUTCFullYear() + 1) throw new LifecycleOfferError(400, 'Add the year you passed, like 2020');
      const firstJob = input.firstJob === true;
      const jobs = firstJob ? [] : (Array.isArray(input.jobs) ? input.jobs : []).slice(0, 5).map((raw, i) => {
        const j = (raw ?? {}) as Record<string, unknown>;
        const company = text(j.company, 120); const role = text(j.role, 80); const from = text(j.from, 7); const to = text(j.to, 7);
        const which = i === 0 ? 'your last job' : `job ${i + 1}`;
        if (!company) throw new LifecycleOfferError(400, `Add the company for ${which}`);
        if (!role) throw new LifecycleOfferError(400, `Add your role at ${company}`);
        if (!isMonth(from)) throw new LifecycleOfferError(400, `Add when you started at ${company}`);
        if (to && !isMonth(to)) throw new LifecycleOfferError(400, `Check when you left ${company}`);
        if (to && to < from) throw new LifecycleOfferError(400, `The end at ${company} is before its start`);
        return { company, role, from, ...(to ? { to } : {}) };
      });
      if (!firstJob && !jobs.length) throw new LifecycleOfferError(400, 'Add your last job, or choose “No, this is my first job”');
      return { education: { qualification, institution, year }, experience: { firstJob, jobs } };
    }
    case 'ids': {
      const kept = journey.profile?.ids;
      const aadhaar = text(input.aadhaar, 14).replace(/\s+/g, '');
      const pan = text(input.pan, 10).toUpperCase();
      const ids = { ...(kept ?? {}) } as NonNullable<CandidateProfile['ids']>;
      if (aadhaar) {
        if (!/^[2-9]\d{11}$/.test(aadhaar)) throw new LifecycleOfferError(400, 'An Aadhaar number is 12 digits');
        const s = secret(aadhaar);
        ids.aadhaarLast4 = aadhaar.slice(-4);
        if (s.enc) ids.aadhaarEnc = s.enc; else delete ids.aadhaarEnc;
      }
      if (pan) {
        if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(pan)) throw new LifecycleOfferError(400, 'A PAN looks like ABCDE1234F');
        const s = secret(pan);
        ids.panLast4 = pan.slice(-4);
        if (s.enc) ids.panEnc = s.enc; else delete ids.panEnc;
      }
      if (!ids.aadhaarLast4) throw new LifecycleOfferError(400, 'Add your Aadhaar number');
      if (!ids.panLast4) throw new LifecycleOfferError(400, 'Add your PAN');
      return { ids };
    }
    default:
      throw new LifecycleOfferError(400, 'That section is saved elsewhere');
  }
}

/** Joined (or ended): the portal's profile is read-only; whatever is left is finished in the app. */
export const PROFILE_MOVED_TO_APP = 'You’ve joined, so your profile is in the Sowaka app now. Finish anything left there.';
export function profileMovedToApp(journey: Pick<Journey, 'status'>): boolean {
  return CLOSED_STATUSES.has(String(journey.status)) || ['joined', 'moved_to_app', 'confirmed'].includes(String(journey.status));
}

/**
 * Open until they join (15 Dec 2026). It used to lock on Tj, which left a joiner added on their joining
 * day (Convrse) with a Save that always failed; the joining day now moves an app-access joiner to the app
 * (autoJoin.ts), and someone without app access can still fill it in until HR marks them joined.
 */
function editable(journey: Journey) {
  if (profileMovedToApp(journey)) throw new LifecycleOfferError(409, PROFILE_MOVED_TO_APP);
}

const docDone = (d: CandidateDocumentView) => d.status !== 'todo' && d.status !== 'sent_back';

/** Whether each section is done: its fields saved and its required uploads sent. */
export function sectionStates(journey: Journey, docs: CandidateDocumentView[]): Record<ProfileSection, boolean> {
  const p = journey.profile ?? {};
  const about = aboutYouOf(journey);
  const uploads = (s: ProfileSection) => docs.filter((d) => d.required && sectionOfDocument(d) === s).every(docDone);
  return {
    personal: Boolean(p.personal),
    contact: Boolean(p.contact) && uploads('contact'),
    emergency: Boolean(about.emergencyContact),
    bank: Boolean(p.bank) && Boolean(about.pf) && uploads('bank'),
    education: Boolean(p.education) && uploads('education'),
    ids: Boolean(p.ids?.aadhaarLast4 && p.ids?.panLast4) && uploads('ids'),
    photo: Boolean(p.photoFileId) || docs.some((d) => sectionOfDocument(d) === 'photo' && docDone(d)),
  };
}

export type BankPfState = 'todo' | 'declared' | 'approved';
/**
 * Bank account and PF, its own task (24 Nov; not an Employee profile section, not in its progress):
 * done ('declared') once the joiner sends it from the app (the payroll details task, which the send
 * finishes), 'approved' once HR approves it (decideBankPfRequest, which writes it to payroll). HR
 * sending it back makes it to do again: the joiner sends it once more.
 */
export function bankPfStatus(journey: Pick<Journey, 'bankPfRequest'>): {
  state: BankPfState; declaredAt?: Date; approvedAt?: Date; approvedByName?: string; sentBackAt?: Date; hrNote?: string;
} {
  const req = journey.bankPfRequest?.source === 'payroll_task' ? journey.bankPfRequest : undefined;
  if (!req) return { state: 'todo' };
  if (req.status === 'declined') return { state: 'todo', ...(req.decidedAt ? { sentBackAt: req.decidedAt } : {}), ...(req.hrNote ? { hrNote: req.hrNote } : {}) };
  return {
    state: req.status === 'approved' ? 'approved' : 'declared', declaredAt: req.requestedAt,
    ...(req.status === 'approved' && req.decidedAt ? { approvedAt: req.decidedAt } : {}),
    ...(req.status === 'approved' && req.decidedByName ? { approvedByName: req.decidedByName } : {}),
  };
}

/** What the portal shows: the answers (secrets as their last four only), each section's state and its uploads. */
export async function profileView(journey: Journey, docs?: CandidateDocumentView[]) {
  const list = docs ?? await journeyDocumentsView(journey.id);
  const p = journey.profile ?? {};
  const about = aboutYouOf(journey);
  const done = sectionStates(journey, list);
  const { bank, ids, ...open } = p;
  const movedToApp = profileMovedToApp(journey);
  return {
    // `locked`: HR has approved the section; the portal shows it read-only (the joiner app reads it too).
    sections: PROFILE_SECTIONS.map((key) => ({ key, title: PROFILE_SECTION_TITLE[key], done: done[key], locked: sectionLocked(journey, key), documentIds: list.filter((d) => sectionOfDocument(d) === key).map((d) => d.id) })),
    // `movedToApp`: they have joined; the portal shows every section read-only and points to the app.
    ...(movedToApp ? { movedToApp: true } : {}),
    done: PROFILE_SECTIONS.filter((k) => done[k]).length,
    total: PROFILE_SECTIONS.length,
    profile: {
      ...open,
      ...(bank ? { bank: { holderName: bank.holderName, ifsc: bank.ifsc, accountLast4: bank.accountLast4, ...(bank.bankName ? { bankName: bank.bankName } : {}) } } : {}),
      ...(ids ? { ids: { aadhaarLast4: ids.aadhaarLast4, panLast4: ids.panLast4 } } : {}),
    },
    emergencyContact: about.emergencyContact,
    ...(about.emergencyContact2 ? { emergencyContact2: about.emergencyContact2 } : {}),
    pf: about.pf,
    personalEmail: journey.candidate?.personalEmail,
    phone: indianMobile(journey.candidate?.phone) ?? undefined,
    candidateName: journey.candidate?.name,
    options: PROFILE_OPTIONS,
    ...(journey.tj ? { finishBy: addDays(journey.tj, -3) } : {}),
  };
}

export async function saveProfileSection(journey: Journey, sectionRaw: unknown, input: unknown, now = new Date()) {
  editable(journey);
  const section = oneOf(sectionRaw, PROFILE_SECTIONS);
  if (!section) throw new LifecycleOfferError(400, `section is one of ${PROFILE_SECTIONS.join(', ')}`);
  assertSectionOpen(journey, section);
  const value = sectionValue(section, (input ?? {}) as Record<string, unknown>, journey, now);
  const profile: CandidateProfile = { ...(journey.profile ?? {}), ...value, savedAt: now };
  await journeys().updateOne({ id: journey.id }, { $set: { profile, lastActivityAt: now } });
  return profileView({ ...journey, profile });
}

/** The photo for the ID card: one JPG or PNG, replacing the last. */
export async function saveProfilePhoto(journey: Journey, file: { originalname?: string; buffer: Buffer } | undefined, now = new Date()) {
  editable(journey);
  if (!file) throw new LifecycleOfferError(400, 'Choose a photo');
  const type = checkUpload(file.buffer);
  if (type === 'application/pdf') throw new LifecycleOfferError(400, 'Your photo must be a JPG or PNG');
  const stored = await storeFile(journey.org, journey.id, { name: file.originalname || 'photo', contentType: type, bytes: file.buffer }, 'candidate');
  const old = journey.profile?.photoFileId;
  const profile: CandidateProfile = { ...(journey.profile ?? {}), photoFileId: stored.id, savedAt: now };
  await journeys().updateOne({ id: journey.id }, { $set: { profile, lastActivityAt: now } });
  if (old) await removeFile(old).catch(() => undefined);
  return profileView({ ...journey, profile });
}

/** HR's view (the joiner panel): every answer, the secrets as their last four. */
export function profileForHr(journey: Pick<Journey, 'profile'>) {
  const p = journey.profile;
  if (!p) return undefined;
  const { bank, ids, ...open } = p;
  return {
    ...open,
    ...(bank ? { bank: { holderName: bank.holderName, ifsc: bank.ifsc, accountLast4: bank.accountLast4, ...(bank.bankName ? { bankName: bank.bankName } : {}) } } : {}),
    ...(ids ? { ids: { aadhaarLast4: ids.aadhaarLast4, panLast4: ids.panLast4 } } : {}),
  };
}
