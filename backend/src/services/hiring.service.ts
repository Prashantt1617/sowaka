import { randomBytes } from 'crypto';
import { companies, getDb, users } from '../config/db';
import type { Company } from '../models/company.model';
import { env } from '../config/env';
import { companyDisplayName } from './lifecycle/emails';
import { deleteEmployeeDocument, hasReceiptStorage, presignReceiptDownload, uploadObjectAt } from './s3-receipt.service';
import {
  ASK, CANDIDATE_FIELDS, FACTS, JOB_TYPES, KNOWN_SKILLS, LINK_SOURCES, MESSAGES, NOTICE, OPENING_STATUS, SOURCES, STARTING_TEMPLATES,
  deleteOn, isStage, istDay, sourceName,
} from '../shared/hiring';
import type { Candidate, CandidatePatch, Interview, Opening, Settings, Stage, Test } from '../shared/hiring';

/**
 * Hiring (features.hiring): openings, the candidates who apply to them, and how HR takes each one
 * from New to Hired. HR's dashboard reads everything for its company in one call and changes a
 * candidate with a cleaned patch; candidates themselves reach four public pages (the careers page,
 * an opening's apply form, the page of one interview, the page of one test) through links that
 * name the company or carry a random token.
 *
 * Nothing is sent from here: HR's messages open in WhatsApp or email from the dashboard and are
 * only recorded. Collections: hiring_settings (one per company), hiring_openings, hiring_candidates.
 */
export class HiringError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const settingsCol = () => getDb().collection<Settings & { org: string; updatedAt?: Date }>('hiring_settings');
const openingsCol = () => getDb().collection<Opening>('hiring_openings');
const candidatesCol = () => getDb().collection<Candidate>('hiring_candidates');
let indexed: Promise<unknown> | null = null;
export const ensureHiringIndexes = () => (indexed ??= Promise.all([
  openingsCol().createIndex({ org: 1, id: 1 }, { unique: true }),
  candidatesCol().createIndex({ org: 1, id: 1 }, { unique: true }),
  candidatesCol().createIndex({ 'iv.token': 1 }, { sparse: true }),
  candidatesCol().createIndex({ 'test.token': 1 }, { sparse: true }),
  settingsCol().createIndex({ org: 1 }, { unique: true }),
]).catch((e) => { indexed = null; throw e; }));

// ─── Cleaning what the dashboard sends ──────────────────────────────────────

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max) : '');
const line = (v: unknown, max = 200) => str(v, max).replace(/\s+/g, ' ');
const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
const time = (v: unknown) => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : '');
const amount = (v: unknown): number | null => {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n < 10_000 ? Math.round(n * 10) / 10 : null;
};
const list = <T>(v: unknown, max: number, each: (x: unknown) => T | null): T[] => (Array.isArray(v) ? v.slice(0, max).map(each).filter((x): x is T => x != null) : []);
const words = (v: unknown, max = 20, len = 60) => [...new Set(list(v, max, (x) => line(x, len) || null))];
const token = () => randomBytes(12).toString('hex');
const isToken = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{24}$/.test(v);
export const newId = (p: string) => `${p}${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;
const phoneOf = (v: unknown) => str(v, 20).replace(/\D/g, '').replace(/^(?:91|0)(?=[6-9]\d{9}$)/, '');
const emailOf = (v: unknown) => line(v, 120).toLowerCase();
export const phoneOk = (p: string) => !p || /^[6-9]\d{9}$/.test(p);
export const emailOk = (e: string) => !e || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

function cleanInterview(x: unknown, before: Interview[]): Interview | null {
  const o = (x ?? {}) as Record<string, unknown>;
  const r = line(o.r, 60), who = line(o.who, 80), d = day(o.d);
  if (!r || !d) return null;
  const id = line(o.id, 40) || newId('i');
  const old = before.find((i) => i.id === id);
  const fb = o.fb && typeof o.fb === 'object' ? (o.fb as Record<string, unknown>) : null;
  const slots = list(o.slots, 8, (t) => time(t) || null);
  const wait = o.wait === true && slots.length > 0;
  return {
    id, r, who, d, t: wait ? '' : time(o.t), mode: line(o.mode, 40),
    ...(wait ? { wait: true, slots } : {}),
    fb: fb && line(fb.v, 20) ? {
      v: line(fb.v, 20), note: str(fb.note, 2000),
      s: Object.fromEntries(Object.entries((fb.s ?? {}) as Record<string, unknown>).slice(0, 8).map(([k, v]) => [line(k, 60), line(v, 2)]).filter(([k, v]) => k && /^[1-5]$/.test(v))),
    } : null,
    // A page's link is the server's: kept from before, or a new one.
    token: old?.token ?? token(),
  };
}

function cleanTest(x: unknown, before: Test | null | undefined): Test | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const n = line(o.n, 80), d = day(o.d), by = day(o.by);
  if (!n || !d || !by) return null;
  const mark = o.mark === '' || o.mark == null ? undefined : Math.max(0, Math.min(100, Math.round(Number(o.mark))));
  // What the candidate sent in comes only from their own page, never from HR's patch.
  const sent = before && before.d === d && before.n === n ? { got: before.got, file: before.file, fileKey: before.fileKey, link: before.link } : {};
  return {
    n, b: str(o.b, 3000), d, by, ...Object.fromEntries(Object.entries(sent).filter(([, v]) => v != null)),
    ...(Number.isFinite(mark) ? { mark } : {}), ...(str(o.note, 1000) ? { note: str(o.note, 1000) } : {}),
    token: before && before.d === d && before.n === n ? before.token : token(),
  } as Test;
}

/** Cleans a candidate's patch. `before` is the stored candidate (or a new one's starting values). */
export function cleanPatch(raw: Record<string, unknown>, before: Candidate, ops: Set<string>): CandidatePatch {
  const out: Record<string, unknown> = {};
  for (const k of CANDIDATE_FIELDS) {
    if (!(k in raw)) continue;
    const v = raw[k];
    switch (k) {
      case 'op': if (ops.has(String(v))) out.op = String(v); break;
      case 'name': if (line(v, 80).length > 1) out.name = line(v, 80); break;
      case 'phone': { const p = phoneOf(v); if (phoneOk(p)) out.phone = p; break; }
      case 'email': { const e = emailOf(v); if (emailOk(e)) out.email = e; break; }
      case 'source': out.source = SOURCES.some((s) => s[0] === v) ? v : ''; break;
      case 'stage': if (isStage(v)) out.stage = v; break;
      case 'was': out.was = isStage(v) ? v : undefined; break;
      case 'why': out.why = line(v, 80) || undefined; break;
      case 'noAt': out.noAt = day(v) || undefined; break;
      case 'exp': case 'cur': case 'want': out[k] = amount(v); break;
      case 'notice': out.notice = (NOTICE as readonly string[]).includes(String(v)) ? v : ''; break;
      case 'city': out.city = line(v, 60); break;
      case 'sk': out.sk = v == null ? null : words(v, 30); break;
      case 'ans': out.ans = Object.fromEntries(Object.entries((v ?? {}) as Record<string, unknown>).slice(0, 6).map(([q, a]) => [line(q, 200), a === 'Yes' || a === 'No' ? a : '']).filter(([q, a]) => q && a)); break;
      case 'ref': out.ref = line(v, 80) || undefined; break;
      case 'batch': out.batch = line(v, 40) || undefined; break;
      case 'notes': out.notes = list(v, 200, (n) => { const o = (n ?? {}) as Record<string, unknown>; return str(o.t, 3000) ? { t: str(o.t, 3000), d: day(o.d) || istDay() } : null; }); break;
      case 'log': out.log = list(v, 500, (n) => { const o = (n ?? {}) as Record<string, unknown>; return line(o.t, 200) ? { t: line(o.t, 200), d: day(o.d) || istDay() } : null; }); break;
      case 'iv': out.iv = list(v, 20, (i) => cleanInterview(i, before.iv ?? [])); break;
      case 'test': out.test = cleanTest(v, before.test); break;
      case 'offer': {
        const o = (v ?? null) as Record<string, unknown> | null;
        const ctc = amount(o?.ctc), doj = day(o?.doj);
        out.offer = o && ctc && doj ? { ctc, doj, mgr: line(o.mgr, 80), prob: line(o.prob, 30), d: day(o.d) || istDay(), ...(o.sent ? { sent: true } : {}), ...(day(o.ok) ? { ok: day(o.ok) } : {}) } : null;
        break;
      }
      case 'msgs': out.msgs = list(v, 300, (m) => { const o = (m ?? {}) as Record<string, unknown>; return str(o.t, 4000) ? { k: line(o.k, 20), ch: line(o.ch, 20), t: str(o.t, 4000), d: day(o.d) || istDay(), ...(o.in ? { in: true } : {}) } : null; }); break;
      case 'talks': out.talks = list(v, 200, (m) => { const o = (m ?? {}) as Record<string, unknown>; return str(o.t, 4000) ? { ch: line(o.ch, 20), d: day(o.d) || istDay(), t: str(o.t, 4000) } : null; }); break;
    }
  }
  return out as CandidatePatch;
}

function cleanOpening(raw: Record<string, unknown>): Omit<Opening, 'id' | 'org' | 'opened' | 'createdAt'> {
  const t = (raw.test ?? null) as Record<string, unknown> | null;
  const n = (v: unknown) => amount(v) ?? 0;
  return {
    title: line(raw.title, 80), dept: line(raw.dept, 60), mgr: line(raw.mgr, 80),
    seats: Math.max(1, Math.min(500, Math.floor(Number(raw.seats) || 1))),
    by: day(raw.by), status: (OPENING_STATUS as readonly string[]).includes(String(raw.status)) ? (raw.status as Opening['status']) : 'open',
    min: n(raw.min), max: n(raw.max), minx: n(raw.minx),
    loc: line(raw.loc, 60), type: (JOB_TYPES as readonly string[]).includes(String(raw.type)) ? String(raw.type) : 'Full time',
    ask: words(raw.ask, 6).filter((k) => ASK.some((a) => a[0] === k)),
    rounds: list(raw.rounds, 8, (r) => { const o = (r ?? {}) as Record<string, unknown>; return line(o.n, 60) ? { n: line(o.n, 60), who: line(o.who, 80) } : null; }),
    skills: words(raw.skills, 6),
    qs: list(raw.qs, 2, (q) => { const o = (q ?? {}) as Record<string, unknown>; return line(o.q, 200) ? { q: line(o.q, 200), a: o.a === 'No' ? 'No' : 'Yes' } : null; }),
    need: words(raw.need, 10),
    sum: line(raw.sum, 300), jd: str(raw.jd, 8000),
    test: t && line(t.n, 80) ? { n: line(t.n, 80), b: str(t.b, 3000), days: Math.max(1, Math.min(30, Math.floor(Number(t.days) || 3))) } : null,
    site: raw.site !== false,
  };
}

// ─── The company ────────────────────────────────────────────────────────────

type HiringCompany = Pick<Company, 'id' | 'name' | 'profile' | 'features' | 'applyForm'>;
const PROJECTION = { _id: 0, id: 1, name: 1, profile: 1, features: 1, applyForm: 1 } as const;
const kept = new Map<string, { at: number; company: HiringCompany | null }>();
const TTL_MS = 30_000;
export function forgetHiringCompanies(): void { kept.clear(); }

export async function hiringCompany(org: string | undefined): Promise<HiringCompany | null> {
  if (!org) return null;
  const k = kept.get(`id:${org}`);
  if (k && Date.now() - k.at < TTL_MS) return k.company;
  const found = await companies().findOne({ id: org }, { projection: PROJECTION });
  const company = found?.features?.hiring === true ? found : null;
  kept.set(`id:${org}`, { at: Date.now(), company });
  return company;
}

async function companyBySlug(raw: unknown): Promise<HiringCompany | null> {
  const slug = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!/^[a-z0-9-]{1,40}$/.test(slug)) return null;
  const k = kept.get(`slug:${slug}`);
  if (k && Date.now() - k.at < TTL_MS) return k.company;
  const found = await companies().findOne({ 'features.hiring': true, $or: [{ 'applyForm.slug': slug }, { id: slug }] }, { projection: PROJECTION });
  if (kept.size > 500) kept.clear();
  kept.set(`slug:${slug}`, { at: Date.now(), company: found });
  return found;
}

const slugOf = (c: HiringCompany) => c.applyForm?.slug?.trim().toLowerCase() || c.id;
/** The careers page: `https://<slug>.getsowaka.com/careers`; an opening's form is `/careers/<id>`. */
export const careersLink = (c: HiringCompany) => `https://${slugOf(c)}.${env.dashboardDomain || 'getsowaka.com'}/careers`;
const nameOf = (c: HiringCompany) => companyDisplayName(c as Company, c.id);

// ─── HR's side ──────────────────────────────────────────────────────────────

export async function settingsOf(c: HiringCompany): Promise<Settings> {
  await ensureHiringIndexes();
  const found = await settingsCol().findOne({ org: c.id }, { projection: { _id: 0, org: 0 } });
  if (found) return found;
  const start: Settings = {
    w: { sk: 3, exp: 2, ans: 2, want: 1, notice: 1 }, months: 6,
    notice: `We use your details only to consider you for this role. Our hiring team and your interviewers can see them. Write to ${nameOf(c)}'s HR team to see, correct or delete them.`,
    tpl: { ...STARTING_TEMPLATES },
  };
  await settingsCol().updateOne({ org: c.id }, { $setOnInsert: { org: c.id, ...start } }, { upsert: true });
  return start;
}

export async function saveSettings(c: HiringCompany, raw: Record<string, unknown>): Promise<Settings> {
  const now = await settingsOf(c);
  const w = (raw.w ?? {}) as Record<string, unknown>, tpl = (raw.tpl ?? {}) as Record<string, unknown>;
  const next: Settings = {
    w: Object.fromEntries(FACTS.map(([k]) => [k, k in w ? Math.max(0, Math.min(3, Math.round(Number(w[k]) || 0))) : now.w[k]])) as Settings['w'],
    months: raw.months !== undefined ? Math.max(1, Math.min(36, Math.floor(Number(raw.months) || now.months))) : now.months,
    notice: raw.notice !== undefined ? str(raw.notice, 1000) : now.notice,
    tpl: Object.fromEntries(MESSAGES.map(([k]) => [k, k in tpl ? str(tpl[k], 2000) || STARTING_TEMPLATES[k] : now.tpl[k]])) as Settings['tpl'],
  };
  await settingsCol().updateOne({ org: c.id }, { $set: { ...next, updatedAt: new Date() } }, { upsert: true });
  return next;
}

/** Applications marked not a fit longer ago than the company keeps them are deleted, files too. */
async function sweep(org: string, months: number): Promise<number> {
  const old = await candidatesCol().find({ org, stage: 'no' }, { projection: { _id: 0, id: 1, noAt: 1, resumeKey: 1, 'test.fileKey': 1 } }).toArray();
  const today = istDay();
  const gone = old.filter((c) => deleteOn(c, months) <= today);
  if (!gone.length) return 0;
  await candidatesCol().deleteMany({ org, id: { $in: gone.map((c) => c.id) } });
  if (hasReceiptStorage()) for (const c of gone) for (const key of [c.resumeKey, c.test?.fileKey]) if (key) await deleteEmployeeDocument(key).catch(() => undefined);
  return gone.length;
}

/** Interviewers and hiring managers: the company's people who are still working there. */
async function peopleOf(org: string): Promise<{ id: string; name: string }[]> {
  const rows = await users().find({ org, lifecycleStatus: { $nin: ['offboarded', 'terminated'] }, hiddenFromDirectory: { $ne: true } } as never, { projection: { _id: 0, userId: 1, name: 1 } }).sort({ name: 1 }).limit(2000).toArray();
  return rows.filter((u) => u.name?.trim()).map((u) => ({ id: u.userId, name: u.name.trim() }));
}

const candidateView = (c: Candidate) => {
  const { org: _o, createdAt: _c, updatedAt: _u, resumeKey, ...rest } = c;
  return {
    ...rest, hasResume: Boolean(resumeKey),
    iv: (c.iv ?? []).map((i) => i),
    test: c.test ? (({ fileKey, ...t }) => ({ ...t, hasFile: Boolean(fileKey) }))(c.test) : null,
  };
};
const openingView = (o: Opening) => { const { org: _o, createdAt: _c, updatedAt: _u, ...rest } = o; return rest; };

export async function readAll(c: HiringCompany) {
  const settings = await settingsOf(c);
  await sweep(c.id, settings.months);
  const [ops, cs, people] = await Promise.all([
    openingsCol().find({ org: c.id }, { projection: { _id: 0 } }).sort({ createdAt: -1 }).toArray(),
    candidatesCol().find({ org: c.id }, { projection: { _id: 0 } }).sort({ at: -1 }).limit(20_000).toArray(),
    peopleOf(c.id),
  ]);
  return { company: nameOf(c), careers: careersLink(c), settings, people, openings: ops.map(openingView), candidates: cs.map(candidateView) };
}

export async function saveOpening(c: HiringCompany, id: string | null, raw: Record<string, unknown>) {
  await ensureHiringIndexes();
  const o = cleanOpening(raw);
  if (!o.title) throw new HiringError(400, 'Enter the role');
  if (o.min && o.max && o.max < o.min) throw new HiringError(400, 'The CTC to should be higher than the CTC from');
  if (id) {
    const row = await openingsCol().findOneAndUpdate({ org: c.id, id }, { $set: { ...o, updatedAt: new Date() } }, { returnDocument: 'after', projection: { _id: 0 } });
    if (!row) throw new HiringError(404, 'No such opening');
    return openingView(row);
  }
  let base = o.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'role', next = base;
  for (let n = 2; await openingsCol().findOne({ org: c.id, id: next }, { projection: { _id: 1 } }); n++) next = `${base}-${n}`;
  const row: Opening = { ...o, id: next, org: c.id, opened: istDay(), createdAt: new Date() };
  await openingsCol().insertOne(row);
  return openingView(row);
}

const blank = (org: string, op: string): Candidate => ({
  id: newId('c'), org, op, name: '', phone: '', email: '', source: 'upload', at: istDay(), stage: 'new', exp: null, cur: null, want: null,
  notice: '', city: '', sk: null, ans: {}, resume: '', notes: [], log: [], iv: [], msgs: [], talks: [], createdAt: new Date(),
});
async function openingIds(org: string) { return new Set((await openingsCol().find({ org }, { projection: { _id: 0, id: 1 } }).toArray()).map((o) => o.id)); }

/** Adds candidates HR typed in or whose resumes HR's browser read: each with its opening and details. */
export async function addCandidates(c: HiringCompany, rows: unknown[]) {
  await ensureHiringIndexes();
  const ops = await openingIds(c.id);
  if (!Array.isArray(rows) || !rows.length) throw new HiringError(400, 'Nothing to add');
  if (rows.length > 500) throw new HiringError(400, 'Add up to 500 at a time');
  const made: Candidate[] = [];
  for (const raw of rows) {
    const r = (raw ?? {}) as Record<string, unknown>;
    if (!ops.has(String(r.op))) continue;
    const start = blank(c.id, String(r.op));
    const p = cleanPatch(r, start, ops);
    const row = { ...start, ...p, resume: line(r.resume, 120), updatedAt: new Date() } as Candidate;
    if (!row.log.length) row.log = [{ t: row.source === 'upload' ? 'Resume uploaded by HR' : 'Added by HR', d: istDay() }];
    if (!row.name) row.name = line(r.resume, 80).replace(/\.[^.]+$/, '') || 'Unnamed candidate';
    made.push(row);
  }
  if (made.length) await candidatesCol().insertMany(made.map((m) => ({ ...m })));
  return { added: made.map(candidateView) };
}

/** Changes candidates: each `{ id, ...fields }`, cleaned; `addLog` appends lines to the history. */
export async function patchCandidates(c: HiringCompany, rows: unknown[]) {
  if (!Array.isArray(rows) || !rows.length) throw new HiringError(400, 'Nothing to change');
  if (rows.length > 5000) throw new HiringError(400, 'Change up to 5,000 at a time');
  const ops = await openingIds(c.id);
  const ids = rows.map((r) => String((r as Record<string, unknown>)?.id ?? ''));
  const before = new Map((await candidatesCol().find({ org: c.id, id: { $in: ids } }, { projection: { _id: 0 } }).toArray()).map((x) => [x.id, x]));
  const out: ReturnType<typeof candidateView>[] = [];
  const writes = [];
  for (const raw of rows) {
    const r = (raw ?? {}) as Record<string, unknown>;
    const old = before.get(String(r.id));
    if (!old) continue;
    const p = cleanPatch(r, old, ops);
    const add = words(r.addLog, 10, 200).map((t) => ({ t, d: istDay() }));
    if (add.length) p.log = [...(p.log ?? old.log ?? []), ...add];
    if (p.stage && p.stage !== 'no' && !('noAt' in r)) { p.noAt = undefined; p.why = undefined; }
    const next = { ...old, ...p, updatedAt: new Date() } as Candidate;
    const unset = Object.fromEntries(Object.entries(p).filter(([, v]) => v === undefined).map(([k]) => [k, '']));
    const set = Object.fromEntries(Object.entries({ ...p, updatedAt: next.updatedAt }).filter(([, v]) => v !== undefined));
    writes.push({ updateOne: { filter: { org: c.id, id: old.id }, update: { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) } } });
    out.push(candidateView(next));
  }
  if (writes.length) await candidatesCol().bulkWrite(writes as never, { ordered: false });
  return { candidates: out };
}

/** Removes candidates HR has just added (Undo after an import), with their resume files. */
export async function removeCandidates(c: HiringCompany, ids: unknown) {
  const list = Array.isArray(ids) ? ids.slice(0, 1000).map(String) : [];
  const rows = await candidatesCol().find({ org: c.id, id: { $in: list } }, { projection: { _id: 0, id: 1, resumeKey: 1 } }).toArray();
  await candidatesCol().deleteMany({ org: c.id, id: { $in: rows.map((r) => r.id) } });
  if (hasReceiptStorage()) for (const r of rows) if (r.resumeKey) await deleteEmployeeDocument(r.resumeKey).catch(() => undefined);
  return { removed: rows.length };
}

const RESUME_TYPES: Record<string, string> = { pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain' };
const extOf = (name: string) => (name.split('.').pop() ?? '').toLowerCase();
export const resumeTypeOk = (name: string) => extOf(name) in RESUME_TYPES;

async function putFile(prefix: string, name: string, bytes: Buffer, kinds: Record<string, string>) {
  if (!hasReceiptStorage()) throw new HiringError(503, 'Files cannot be saved right now');
  const ext = extOf(name);
  const type = kinds[ext];
  if (!type) throw new HiringError(400, 'This kind of file cannot be added');
  const key = `${prefix}/${randomBytes(8).toString('hex')}.${ext}`;
  await uploadObjectAt(key, { contentType: type, bytes });
  return key;
}

export async function saveResume(c: HiringCompany, id: string, file: { originalname: string; buffer: Buffer } | undefined) {
  if (!file) throw new HiringError(400, 'Add a file');
  const cand = await candidatesCol().findOne({ org: c.id, id }, { projection: { _id: 0, resumeKey: 1 } });
  if (!cand) throw new HiringError(404, 'No such candidate');
  const key = await putFile(`hiring/resume/${c.id}/${id}`, file.originalname, file.buffer, RESUME_TYPES);
  await candidatesCol().updateOne({ org: c.id, id }, { $set: { resumeKey: key, resume: line(file.originalname, 120), updatedAt: new Date() } });
  if (cand.resumeKey) await deleteEmployeeDocument(cand.resumeKey).catch(() => undefined);
  return { resume: line(file.originalname, 120) };
}

export async function fileLink(c: HiringCompany, id: string, which: 'resume' | 'test') {
  const cand = await candidatesCol().findOne({ org: c.id, id }, { projection: { _id: 0, resumeKey: 1, resume: 1, test: 1 } });
  const key = which === 'resume' ? cand?.resumeKey : cand?.test?.fileKey;
  if (!cand || !key) throw new HiringError(404, 'There is no file');
  return { url: await presignReceiptDownload(key, which === 'resume' ? cand.resume : cand.test?.file) };
}

// ─── The candidates' pages ──────────────────────────────────────────────────

const MAX_PER_DAY = 1000;
const firstName = (n: string) => n.split(' ')[0];

export async function careersPage(slug: unknown) {
  const c = await companyBySlug(slug);
  if (!c) throw new HiringError(404, 'This page is not available.');
  const ops = await openingsCol().find({ org: c.id, status: 'open', site: true }, { projection: { _id: 0, id: 1, title: 1, dept: 1, loc: 1, type: 1 } }).sort({ createdAt: -1 }).toArray();
  return { company: nameOf(c), openings: ops };
}

export async function applyForm(slug: unknown, id: string) {
  const c = await companyBySlug(slug);
  if (!c) throw new HiringError(404, 'This page is not available.');
  const o = await openingsCol().findOne({ org: c.id, id }, { projection: { _id: 0 } });
  const settings = await settingsOf(c);
  if (!o || o.status !== 'open') return { company: nameOf(c), closed: true };
  return {
    company: nameOf(c), notice: settings.notice, months: settings.months,
    opening: { id: o.id, title: o.title, loc: o.loc, type: o.type, sum: o.sum, minx: o.minx, need: o.need, jd: o.jd, ask: o.ask, qs: o.qs },
  };
}

export async function apply(slug: unknown, id: string, raw: Record<string, unknown>, file?: { originalname: string; buffer: Buffer }) {
  const c = await companyBySlug(slug);
  if (!c) throw new HiringError(404, 'This page is not available.');
  const o = await openingsCol().findOne({ org: c.id, id }, { projection: { _id: 0 } });
  if (!o || o.status !== 'open') throw new HiringError(410, 'This role is closed.');
  const name = line(raw.name, 80), phone = phoneOf(raw.phone), email = emailOf(raw.email);
  const errors: Record<string, string> = {};
  if (name.length < 2) errors.name = 'Please enter your full name';
  if (!/^[6-9]\d{9}$/.test(phone)) errors.phone = 'Enter a 10-digit mobile number';
  if (!email || !emailOk(email)) errors.email = 'Enter a valid email address';
  let ans: Record<string, string> = {};
  try { ans = JSON.parse(String(raw.ans ?? '{}')) as Record<string, string>; } catch { ans = {}; }
  o.qs.forEach((q, n) => { if (ans[q.q] !== 'Yes' && ans[q.q] !== 'No') errors[`q${n}`] = 'Please choose one'; });
  if (file && !resumeTypeOk(file.originalname)) errors.resume = 'Add a PDF or Word file';
  if (Object.keys(errors).length) throw Object.assign(new HiringError(400, Object.values(errors)[0]), { errors });
  // A field people never see: only a script fills it. Thanked like anyone else, nothing kept.
  if (line(raw.website, 200)) return { received: true, name: firstName(name) };
  const since = istDay();
  if (await candidatesCol().countDocuments({ org: c.id, at: since, source: { $in: [...LINK_SOURCES, ''] } }) >= MAX_PER_DAY) throw new HiringError(429, 'We are receiving a lot of applications right now. Please try again tomorrow.');
  const again = await candidatesCol().findOne({ org: c.id, op: o.id, at: since, phone, email }, { projection: { _id: 0, id: 1 } });
  if (again) return { received: true, name: firstName(name) };
  const from = line(raw.source, 20).toLowerCase();
  const source = LINK_SOURCES.includes(from) ? from : '';
  const known = new Set([...o.need, ...KNOWN_SKILLS].map((k) => k.toLowerCase()));
  let sk: string[] | null = null;
  try { const s = JSON.parse(String(raw.sk ?? 'null')); if (Array.isArray(s) && file) sk = words(s, 30).filter((k) => known.has(k.toLowerCase())); } catch { sk = null; }
  const row: Candidate = {
    ...blank(c.id, o.id), name, phone, email, source,
    exp: o.ask.includes('exp') ? amount(raw.exp) : null, cur: o.ask.includes('cur') ? amount(raw.cur) : null, want: o.ask.includes('want') ? amount(raw.want) : null,
    notice: o.ask.includes('notice') && (NOTICE as readonly string[]).includes(String(raw.notice)) ? String(raw.notice) : '',
    city: o.ask.includes('city') ? line(raw.city, 60) : '', sk: file ? sk ?? [] : null,
    ans: Object.fromEntries(o.qs.map((q) => [q.q, ans[q.q]])),
    log: [{ t: `Applied through ${source ? sourceName(source) : 'the apply link'}`, d: since }],
  };
  await candidatesCol().insertOne(row);
  if (file) await saveResume(c, row.id, file).catch(() => undefined);
  return { received: true, name: firstName(name) };
}

async function byInterview(tok: string) {
  if (!isToken(tok)) return null;
  const cand = await candidatesCol().findOne({ 'iv.token': tok }, { projection: { _id: 0 } });
  const c = cand ? await hiringCompany(cand.org) : null;
  const i = cand?.iv.find((x) => x.token === tok);
  return cand && c && i && cand.stage !== 'no' ? { cand, c, i } : null;
}

export async function interviewPage(tok: string) {
  const x = await byInterview(tok);
  if (!x) throw new HiringError(404, 'This link has expired');
  const o = await openingsCol().findOne({ org: x.c.id, id: x.cand.op }, { projection: { _id: 0, title: 1 } });
  const { i } = x;
  return { company: nameOf(x.c), name: firstName(x.cand.name), role: o?.title ?? '', r: i.r, mode: i.mode, d: i.d, t: i.t, wait: Boolean(i.wait), slots: i.slots ?? [] };
}

export async function pickTime(tok: string, t: unknown) {
  const x = await byInterview(tok);
  if (!x) throw new HiringError(404, 'This link has expired');
  if (!x.i.wait) return interviewPage(tok);
  const pick = time(t);
  if (!pick || !x.i.slots?.includes(pick)) throw new HiringError(400, 'Please pick one of the times shown');
  const iv = x.cand.iv.map((i) => (i.token === tok ? { ...i, t: pick, wait: undefined, slots: undefined } : i)).map((i) => Object.fromEntries(Object.entries(i).filter(([, v]) => v !== undefined)) as unknown as Interview);
  await candidatesCol().updateOne({ org: x.c.id, id: x.cand.id }, { $set: { iv, updatedAt: new Date() }, $push: { log: { t: `Picked ${x.i.d}, ${pick} for the ${x.i.r.toLowerCase()}`, d: istDay() } } });
  return interviewPage(tok);
}

async function byTest(tok: string) {
  if (!isToken(tok)) return null;
  const cand = await candidatesCol().findOne({ 'test.token': tok }, { projection: { _id: 0 } });
  const c = cand ? await hiringCompany(cand.org) : null;
  return cand?.test && c && cand.stage !== 'no' ? { cand, c, t: cand.test } : null;
}

export async function testPage(tok: string) {
  const x = await byTest(tok);
  if (!x) throw new HiringError(404, 'This link has expired');
  const o = await openingsCol().findOne({ org: x.c.id, id: x.cand.op }, { projection: { _id: 0, title: 1 } });
  return { company: nameOf(x.c), name: firstName(x.cand.name), role: o?.title ?? '', n: x.t.n, b: x.t.b, by: x.t.by, got: x.t.got ?? '' };
}

const TEST_TYPES: Record<string, string> = { ...RESUME_TYPES, zip: 'application/zip', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', mp4: 'video/mp4' };

export async function sendTest(tok: string, raw: Record<string, unknown>, file?: { originalname: string; buffer: Buffer }) {
  const x = await byTest(tok);
  if (!x) throw new HiringError(404, 'This link has expired');
  if (x.t.got) return testPage(tok);
  const link = line(raw.link, 500);
  if (!file && !/^https?:\/\/\S+$/i.test(link)) throw Object.assign(new HiringError(400, 'Add a file or a link'), { errors: { link: 'Add a file or a link' } });
  const set: Record<string, unknown> = { 'test.got': istDay(), updatedAt: new Date() };
  if (file) {
    set['test.fileKey'] = await putFile(`hiring/test/${x.c.id}/${x.cand.id}`, file.originalname, file.buffer, TEST_TYPES);
    set['test.file'] = line(file.originalname, 120);
  } else {
    set['test.link'] = link;
    set['test.file'] = 'Link';
  }
  await candidatesCol().updateOne({ org: x.c.id, id: x.cand.id }, { $set: set, $push: { log: { t: 'Test sent in', d: istDay() } } });
  return testPage(tok);
}

export type { Stage };
