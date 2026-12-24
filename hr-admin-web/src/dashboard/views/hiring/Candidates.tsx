// Hiring › Candidates, and an opening's own page (the same list for one role, by stage): ATS scores,
// a sentence to Suwi that sets the filters, the score range, filters, bulk shortlist / test / not a
// fit, and adding resumes (read in the browser, matched to a role, kept with the candidate).
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useStore } from '../../store';
import { Avatar, Card, EmptyRow, LoadError, PageActions, Pill, SearchInput, SelectBox, SkeletonRows, StatusTabs, Th } from '../../ui';
import { TH, TR, btn, btnClass, cellMuted, cellName, cellText, hint, inp, toolbar } from '../../ds';
import { usePageHead } from '../../pageHead';
import { SuwiOrb } from '../../suwi/SuwiPanel';
import { CloseButton, DrawerShell } from '../../drawers/shell';
import { SOURCES, STAGES } from '../../../../../backend/src/shared/hiring';
import type { Stage } from '../../../../../backend/src/shared/hiring';
import { uploadResume } from '../../../services/hiring';
import type { Candidate, Opening } from '../../../services/hiring';
import { add, change, hiringNow, loadHiring, notify, remove, setResume, upsertOpening, useHiring } from './data';
import { HiringDrawer, openDrawer, setNav } from './Drawer';
import {
  IN_PROCESS, STAGE_NAME, chosen, dropFilter, fd, has, hear, lakh, lastIv, noFilters, num, openingStanding, passes, score, skillWords, standing,
  twinsOf, whenT, yrs,
} from './logic';
import type { Filters, Score } from './logic';
import { Chips, Choose, Field, Group, HiringToast, Kv, PeopleTable, Pager, StandPill, Text, clip, col, row } from './kit';
import { fileText, guessRole, parseResume, readable } from './resumes';
import { OpeningForm, ShareDrawer } from './Openings';

const PAGE = 20;
const SORTS: [string, string][] = [['score', 'Highest score'], ['new', 'Newest first'], ['exp', 'Most experience'], ['ctc', 'Lowest CTC']];
type Tab = 'proc' | 'new' | 'hired' | 'no';

/** Columns per stage: [heading, cell, hide on a phone]. */
const COLUMNS: Record<string, [string, (c: Candidate, s: Score) => ReactNode][]> = {
  new: [
    ['ATS score', (_c, s) => (s.n == null ? <span style={cellMuted}>Not scored</span> : <span style={{ display: 'flex', alignItems: 'center', gap: 10, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{s.n}<span aria-hidden style={{ width: 56, height: 6, borderRadius: 6, background: `linear-gradient(${s.band === 'c' ? 'var(--ink-3)' : 'var(--accent)'}, ${s.band === 'c' ? 'var(--ink-3)' : 'var(--accent)'}) 0/${s.n}% 100% no-repeat var(--line)` }} /></span>)],
    ['Experience', (c) => (has(c.exp) ? yrs(c.exp as number) : '–')], ['Expected CTC', (c) => lakh(c.want)], ['Notice period', (c) => c.notice || '–'], ['City', (c) => c.city || '–'], ['Applied on', (c) => fd(c.at)],
  ],
  iv: [['Round', (c) => lastIv(c)?.r ?? '–'], ['Interviewer', (c) => lastIv(c)?.who ?? '–'], ['When', (c) => { const i = lastIv(c); return !i || i.wait ? '–' : whenT(i); }], ['Feedback', (c) => lastIv(c)?.fb?.v ?? '–']],
  test: [['Sent on', (c) => fd(c.test?.d)], ['Finish by', (c) => fd(c.test?.by)], ['Sent in', (c) => (c.test?.got ? fd(c.test.got) : '–')], ['Marks', (c) => (has(c.test?.mark) ? `${c.test!.mark} of 100` : '–')]],
  offer: [['CTC offered', (c) => lakh(c.offer?.ctc)], ['Joining date', (c) => fd(c.offer?.doj)], ['Offer made', (c) => fd(c.offer?.d)]],
  hired: [['CTC', (c) => lakh(c.offer?.ctc)], ['Joining date', (c) => fd(c.offer?.doj)], ['Accepted on', (c) => fd(c.offer?.ok)]],
  no: [['Reason', (c) => c.why || '–'], ['Left at', (c) => (c.was ? STAGE_NAME[c.was] : '–')], ['Applied on', (c) => fd(c.at)]],
};
COLUMNS.short = COLUMNS.new;

function Table({ list, stage, scores, pick, setPick, dup, pickable }: {
  list: Candidate[]; stage: string; scores: (c: Candidate) => Score; pick: Set<string>; setPick: (s: Set<string>) => void; dup: (c: Candidate) => boolean; pickable: boolean;
}) {
  const cols = (COLUMNS[stage] ?? COLUMNS.new).filter(([, f]) => list.some((c) => f(c, scores(c)) !== '–'));
  const COLS = `${pickable ? '28px ' : ''}1.5fr 1.1fr ${cols.map(() => '1fr').join(' ')}`;
  const all = list.length > 0 && list.every((c) => pick.has(c.id));
  const toggle = (id: string, on: boolean) => { const n = new Set(pick); if (on) n.add(id); else n.delete(id); setPick(n); };
  return (
    <div style={{ overflowX: 'auto' }}>
      <div style={{ minWidth: 380 + cols.length * 120 }}>
        <div style={TH(COLS)}>
          {pickable && <input type="checkbox" aria-label="Select this page" checked={all} onChange={(e) => { const n = new Set(pick); list.forEach((c) => (e.target.checked ? n.add(c.id) : n.delete(c.id))); setPick(n); }} style={{ width: 16, height: 16, accentColor: 'var(--accent)' }} />}
          <Th>Candidate</Th><Th>Status</Th>{cols.map(([h]) => <Th key={h}>{h}</Th>)}
        </div>
        {list.map((c, i) => {
          const s = scores(c);
          return (
            <div key={c.id} role="button" tabIndex={0} className="dc-row" onClick={() => openDrawer('cand', [c.id])}
              onKeyDown={(e) => { if (e.key === 'Enter') openDrawer('cand', [c.id]); }} style={{ ...TR(COLS, i === list.length - 1), cursor: 'pointer' }}>
              {pickable && <span onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Select ${c.name}`} checked={pick.has(c.id)} onChange={(e) => toggle(c.id, e.target.checked)} style={{ width: 16, height: 16, accentColor: 'var(--accent)' }} /></span>}
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <Avatar name={c.name} size={32} font={13} />
                <span style={{ minWidth: 0 }}><span style={{ ...cellName, ...clip, display: 'block' }}>{c.name}</span>{pickable && dup(c) && <span style={{ ...cellMuted, fontSize: 11.5 }}>Applied before</span>}</span>
              </div>
              <div style={{ minWidth: 0 }}><StandPill s={standing(c)} /></div>
              {cols.map(([h, f]) => <div key={h} style={{ ...cellText, ...clip }}>{f(c, s)}</div>)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The ATS score range: how many people at each score, and from / to. */
function ScoreRange({ f, setF, hist, shown }: { f: Filters; setF: (f: Filters) => void; hist: number[]; shown: number }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const off = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', off);
    return () => document.removeEventListener('pointerdown', off);
  }, [open]);
  const a = +(f.smin || 0), z = +(f.smax === '' ? 100 : f.smax), m = Math.max(1, ...hist);
  const set = (lo: number, hi: number) => { lo = Math.max(0, Math.min(100, Math.round(lo) || 0)); hi = Math.max(0, Math.min(100, Math.round(hi))); setF({ ...f, smin: lo ? String(lo) : '', smax: hi < 100 ? String(hi) : '' }); };
  const label = f.smin !== '' || f.smax !== '' ? `ATS score: ${a} to ${z}` : 'ATS score';
  return (
    <div ref={box} style={{ position: 'relative' }}>
      <button type="button" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(!open)} className="ds-field" style={{ ...btn(), height: 40, fontWeight: 500 }}>{label}<span aria-hidden style={{ color: 'var(--ink-3)' }}>⌄</span></button>
      {open && (
        <div role="dialog" aria-label="ATS score range" style={{ position: 'absolute', top: 48, left: 0, zIndex: 30, width: 'min(330px, calc(100vw - 32px))', background: 'var(--surface)', borderRadius: 18, boxShadow: 'var(--shadow-lg)', border: '1px solid var(--line)', padding: 18, ...col, gap: 12 }}>
          <div aria-hidden style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 56 }}>
            {hist.map((n, i) => <i key={i} style={{ flex: 1, minHeight: 2, height: `${Math.round((n / m) * 100)}%`, borderRadius: '3px 3px 0 0', background: i * 5 + 5 > a && i * 5 <= z ? 'var(--accent)' : 'var(--line-2)' }} />)}
          </div>
          <div style={row}>
            <Field label="From"><Text type="number" min="0" max="100" inputMode="numeric" value={a} onChange={(v) => set(+v, z)} /></Field>
            <Field label="To"><Text type="number" min="0" max="100" inputMode="numeric" value={z} onChange={(v) => set(a, v === '' ? 100 : +v)} /></Field>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={cellMuted}>{num(shown)} {shown === 1 ? 'candidate' : 'candidates'}</span>
            <span style={{ display: 'flex', gap: 6 }}>
              <button type="button" className={btnClass('ghost')} style={btn('ghost', 'sm')} onClick={() => set(0, 100)}>Any score</button>
              <button type="button" className={btnClass('primary')} style={btn('primary', 'sm')} onClick={() => setOpen(false)}>Done</button>
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

function FilterDrawer({ f, setF, o, pool, shown, onClose }: { f: Filters; setF: (f: Filters) => void; o?: Opening; pool: Candidate[]; shown: number; onClose: () => void }) {
  const cities = useMemo(() => { const m = new Map<string, number>(); pool.forEach((c) => c.city && m.set(c.city, (m.get(c.city) ?? 0) + 1)); return [...m].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]); }, [pool]);
  const n = (k: keyof Filters) => (v: string) => setF({ ...f, [k]: v });
  return (
    <DrawerShell width={460} onClose={onClose} onEscape={onClose} label="Filters" floating>
      <div style={{ padding: '18px 20px 14px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center' }}><div style={{ flex: 1, fontSize: 17, fontWeight: 600 }}>Filters</div><CloseButton onClose={onClose} /></div>
      <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px', ...col }}>
        {o && o.need.length > 0 && <div style={{ ...col, gap: 6 }}><span style={{ fontSize: 11.5, color: 'var(--ink-2)' }}>Key skills</span><Chips many options={o.need} value={f.sk} onChange={(sk) => setF({ ...f, sk })} /></div>}
        <div style={row}><Field label="Experience from, years"><Text type="number" min="0" step="0.5" value={f.emin} onChange={n('emin')} /></Field><Field label="Experience to, years"><Text type="number" min="0" step="0.5" value={f.emax} onChange={n('emax')} /></Field></div>
        <div style={row}><Field label="CTC from, ₹ lakh"><Text type="number" min="0" step="0.5" value={f.cmin} onChange={n('cmin')} /></Field><Field label="CTC to, ₹ lakh"><Text type="number" min="0" step="0.5" value={f.cmax} onChange={n('cmax')} /></Field></div>
        <div style={{ ...col, gap: 6 }}><span style={{ fontSize: 11.5, color: 'var(--ink-2)' }}>Can join within</span><Chips options={[['', 'Any time'], ['0', 'Immediately'], ['15', '15 days'], ['30', '30 days'], ['60', '60 days']]} value={[f.nmax]} onChange={(v) => setF({ ...f, nmax: v[0] })} /></div>
        {cities.length > 0 && <div style={{ ...col, gap: 6 }}><span style={{ fontSize: 11.5, color: 'var(--ink-2)' }}>City</span><Chips many options={cities} value={f.city} onChange={(city) => setF({ ...f, city })} /></div>}
        <Field label="Source"><Choose value={f.src} onChange={n('src')} options={[['', 'All sources'], ...SOURCES.map((s) => [s[0], s[1]] as [string, string])]} /></Field>
        <div style={row}><Field label="Applied from"><Text type="date" value={f.from} onChange={n('from')} /></Field><Field label="Applied to"><Text type="date" value={f.to} onChange={n('to')} /></Field></div>
        {o && o.qs.length > 0 && <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13.5 }}><input type="checkbox" checked={f.must} onChange={(e) => setF({ ...f, must: e.target.checked })} style={{ width: 18, height: 18, accentColor: 'var(--accent)' }} />Meets the must-have questions</label>}
        <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13.5 }}><input type="checkbox" checked={f.dup === true} onChange={(e) => setF({ ...f, dup: e.target.checked })} style={{ width: 18, height: 18, accentColor: 'var(--accent)' }} />Hide people who applied before</label>
      </div>
      <div style={{ display: 'flex', gap: 8, padding: '14px 20px', borderTop: '1px solid var(--line)' }}>
        <button type="button" className={btnClass()} style={btn()} onClick={() => setF(noFilters())}>Clear all</button>
        <button type="button" className={btnClass('primary')} style={{ ...btn('primary'), flexGrow: 1 }} onClick={onClose}>Show {num(shown)}</button>
      </div>
    </DrawerShell>
  );
}

// —— Adding resumes ——

type Asked = { x: ReturnType<typeof parseResume>; file?: File };
function AddDrawer({ onClose, keep, onFiles, onHand }: { onClose: () => void; keep: string; onFiles: (files: File[], op: string) => void; onHand: () => void }) {
  const { data } = useHiring();
  const [op, setOp] = useState(keep);
  const roles = (data?.openings ?? []).filter((o) => o.status === 'open');
  return (
    <DrawerShell width={460} onClose={onClose} onEscape={onClose} label="Add resumes" floating>
      <div style={{ padding: '18px 20px 14px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center' }}><div style={{ flex: 1, fontSize: 17, fontWeight: 600 }}>Add resumes</div><CloseButton onClose={onClose} /></div>
      <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px', ...col }}>
        <Field label="Opening"><Choose value={op} onChange={setOp} options={[['', 'Let Suwi pick from each resume'], ...roles.map((o) => [o.id, o.title] as [string, string])]} /></Field>
        <label style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 170, border: '1.5px dashed var(--line-2)', borderRadius: 18, textAlign: 'center', cursor: 'pointer', fontSize: 14, padding: 16 }}>
          <span>Drop resumes here or <b style={{ color: 'var(--accent-ink)', fontWeight: 500 }}>choose files</b></span>
          <span style={hint}>PDF or Word, as many as you like</span>
          <input type="file" multiple accept=".pdf,.docx,.txt" aria-label="Choose resumes" style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}
            onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ''; if (l.length) onFiles(l, op); }} />
        </label>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 48, borderTop: '1px solid var(--line)', fontSize: 13.5 }}>
          <span>Add one by hand</span><button type="button" className={btnClass()} style={btn()} onClick={onHand}>Type details</button>
        </div>
      </div>
    </DrawerShell>
  );
}

function ByHand({ onClose, keep }: { onClose: () => void; keep: string }) {
  const { data } = useHiring();
  const roles = (data?.openings ?? []).filter((o) => o.status === 'open');
  const [v, setV] = useState({ op: keep || roles[0]?.id || '', name: '', phone: '', email: '', source: 'walkin', ref: '' });
  const [err, setErr] = useState<Record<string, string>>({});
  const s = (k: keyof typeof v) => (x: string) => setV({ ...v, [k]: k === 'phone' ? x.replace(/\D/g, '').slice(0, 10) : x });
  const save = async () => {
    const e: Record<string, string> = {};
    if (!v.op) e.op = 'Choose an opening';
    if (v.name.trim().length < 2) e.name = 'Enter the full name';
    if (!/^[6-9]\d{9}$/.test(v.phone)) e.phone = 'Enter a 10-digit mobile number';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.email)) e.email = 'Enter a valid email address';
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      const [c] = await add([{ op: v.op, name: v.name.trim(), phone: v.phone, email: v.email.trim(), source: v.source, ...(v.ref.trim() ? { ref: v.ref.trim() } : {}) }], '');
      onClose();
      if (c) { notify(`${c.name} added`, () => void remove([c.id], 'Undone')); openDrawer('cand', [c.id]); }
    } catch { notify('This could not be saved. Please try again.', undefined, true); }
  };
  return (
    <DrawerShell width={460} onClose={onClose} onEscape={onClose} label="Add one by hand" floating>
      <div style={{ padding: '18px 20px 14px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center' }}><div style={{ flex: 1, fontSize: 17, fontWeight: 600 }}>Add one by hand</div><CloseButton onClose={onClose} /></div>
      <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px', ...col }}>
        <Field label="Opening" error={err.op}><Choose value={v.op} onChange={s('op')} options={roles.map((o) => [o.id, o.title] as [string, string])} /></Field>
        <Field label="Full name" error={err.name}><Text value={v.name} onChange={s('name')} /></Field>
        <Field label="Phone number" error={err.phone}><Text inputMode="numeric" maxLength={10} value={v.phone} onChange={s('phone')} /></Field>
        <Field label="Email address" error={err.email}><Text type="email" value={v.email} onChange={s('email')} /></Field>
        <Field label="Source"><Choose value={v.source} onChange={s('source')} options={SOURCES.map((x) => [x[0], x[1]] as [string, string])} /></Field>
        <Field label="Referred by (optional)"><Text value={v.ref} onChange={s('ref')} /></Field>
      </div>
      <div style={{ display: 'flex', gap: 8, padding: '14px 20px', borderTop: '1px solid var(--line)' }}>
        <button type="button" className={btnClass()} style={btn()} onClick={onClose}>Cancel</button>
        <button type="button" className={btnClass('primary')} style={{ ...btn('primary'), flexGrow: 1 }} onClick={() => void save()}>Add candidate</button>
      </div>
    </DrawerShell>
  );
}

function WhichRole({ asked, onDone }: { asked: Asked[]; onDone: (picked: [Asked, string][]) => void }) {
  const { data } = useHiring();
  const roles = (data?.openings ?? []).filter((o) => o.status === 'open');
  const [to, setTo] = useState<string[]>(asked.map(() => ''));
  return (
    <DrawerShell width={480} onClose={() => onDone([])} onEscape={() => onDone([])} label="Which role are they for?" floating>
      <div style={{ padding: '18px 20px 14px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center' }}><div style={{ flex: 1, fontSize: 17, fontWeight: 600 }}>Which role are they for?</div><CloseButton onClose={() => onDone([])} /></div>
      <div style={{ flex: 1, overflowY: 'auto', padding: '8px 20px' }}>
        {asked.map((a, n) => (
          <div key={n} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 56, borderTop: n ? '1px solid var(--line)' : 'none', fontSize: 13.5 }}>
            <span style={clip}>{a.x.name}</span>
            <select aria-label={`Role for ${a.x.name}`} className="ds-inp" value={to[n]} onChange={(e) => setTo(to.map((x, i) => (i === n ? e.target.value : x)))} style={{ ...inp, width: 200 }}>
              <option value="">Do not add</option>
              {roles.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
            </select>
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 8, padding: '14px 20px', borderTop: '1px solid var(--line)' }}>
        <button type="button" className={btnClass()} style={btn()} onClick={() => onDone([])}>Skip</button>
        <button type="button" className={btnClass('primary')} style={{ ...btn('primary'), flexGrow: 1 }} onClick={() => onDone(asked.map((a, n) => [a, to[n]] as [Asked, string]).filter((x) => x[1]))}>Add</button>
      </div>
    </DrawerShell>
  );
}

/** Reads the files, adds new people (or updates the same person's application), then keeps each file. */
async function takeIn(files: File[], opId: string, progress: (n: number, t: number) => void, ask: (l: Asked[]) => Promise<[Asked, string][]>): Promise<{ batch: string; added: number; dup: number; bad: number; ids: string[] }> {
  const data = hiringNow();
  if (!data) return { batch: '', added: 0, dup: 0, bad: 0, ids: [] };
  const open = data.openings.filter((o) => o.status === 'open');
  const skills = skillWords(data.openings), titles = data.openings.map((o) => o.title);
  const batch = `x${Date.now().toString(36)}`;
  const read: [Asked, string][] = [], asked: Asked[] = [];
  let bad = 0;
  for (let i = 0; i < files.length; i++) {
    progress(i, files.length);
    const f = files[i];
    let text = '';
    if (readable(f.name)) { try { text = await fileText(f); } catch { text = ''; } }
    if (!text.trim()) bad++;
    const x = parseResume(text, f.name, skills, titles);
    const to = opId || guessRole(x, open);
    if (to) read.push([{ x, file: f }, to]); else asked.push({ x, file: f });
  }
  progress(files.length, files.length);
  if (asked.length) read.push(...await ask(asked));
  let dup = 0;
  const fresh: [Asked, string][] = [];
  const updates = [];
  for (const [a, to] of read) {
    const x = a.x;
    const old = data.candidates.find((c) => c.op === to && c.stage !== 'no' && ((x.phone && c.phone === x.phone) || (x.email && c.email.toLowerCase() === x.email.toLowerCase())));
    if (!old) { fresh.push([a, to]); continue; }
    dup++;
    const fill: Partial<Candidate> = {};
    for (const k of ['phone', 'email', 'exp', 'cur', 'want', 'notice', 'city'] as const) if (!has(old[k]) && has(x[k])) (fill as Record<string, unknown>)[k] = x[k];
    updates.push({ id: old.id, ...fill, ...(x.sk ? { sk: [...new Set([...(old.sk ?? []), ...x.sk])] } : {}), batch, addLog: ['New resume added by HR'] });
    if (a.file) void uploadResume(old.id, a.file).then((r) => setResume(old.id, r.resume)).catch(() => undefined);
  }
  if (updates.length) await change(updates, 'Resumes updated', false);
  const added = fresh.length ? await add(fresh.map(([a, to]) => ({ op: to, name: a.x.name, phone: a.x.phone, email: a.x.email, exp: a.x.exp, cur: a.x.cur, want: a.x.want, notice: a.x.notice, city: a.x.city, sk: a.x.sk, resume: a.x.resume, source: 'upload', batch })), batch) : [];
  // The files go up after the rows, a few at a time; the list does not wait for them.
  const queue = added.map((c, i) => [c, fresh[i][0].file] as const).filter(([, f]) => f);
  const worker = async () => { for (let next = queue.shift(); next; next = queue.shift()) { const [c, f] = next; try { const r = await uploadResume(c.id, f!); setResume(c.id, r.resume); } catch { /* the row stays without its file */ } } };
  void Promise.all([worker(), worker(), worker()]);
  return { batch, added: added.length, dup, bad, ids: [...added.map((c) => c.id), ...updates.map((u) => u.id)] };
}

// —— The list ——

export function CandidateList({ opening }: { opening?: Opening }) {
  const { data, state } = useHiring();
  const { setView } = useStore();
  const o = opening;
  const [tab, setTab] = useState<Tab>('proc');
  const [stage, setStage] = useState<Stage | ''>(o ? 'new' : '');
  const [q, setQ] = useState('');
  const [opf, setOpf] = useState('');
  const [f, setF] = useState<Filters>(noFilters);
  const [sort, setSort] = useState('score');
  const [pg, setPg] = useState(0);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [sq, setSq] = useState('');
  const [say, setSay] = useState('');
  const [act, setAct] = useState<'' | 'short' | 'no'>('');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [panel, setPanel] = useState<'' | 'filters' | 'add' | 'hand' | 'edit' | 'share'>('');
  const [imp, setImp] = useState<{ n: number; t: number } | null>(null);
  const [asking, setAsking] = useState<{ l: Asked[]; done: (p: [Asked, string][]) => void } | null>(null);
  const [drop, setDrop] = useState(false);
  const reset = () => { setF(noFilters()); setQ(''); setSay(''); setAct(''); setPg(0); setPick(new Set()); };
  useEffect(() => { reset(); setStage(o ? 'new' : ''); }, [o?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const w = data?.settings.w;
  const ops = useMemo(() => new Map((data?.openings ?? []).map((x) => [x.id, x])), [data?.openings]);
  const scoreOf = useMemo(() => { const m = new Map<Candidate, Score>(); return (c: Candidate) => { let s = m.get(c); if (!s) m.set(c, (s = score(c, ops.get(c.op), w!))); return s; }; }, [ops, w, data?.candidates]); // eslint-disable-line react-hooks/exhaustive-deps
  const dup = useMemo(() => twinsOf(data?.candidates ?? []), [data?.candidates]);
  const po = !o && opf ? ops.get(opf) : undefined;
  const pool = useMemo(() => (data?.candidates ?? []).filter((c) => (o ? c.op === o.id : po ? c.op === po.id : true)), [data?.candidates, o, po]);
  const curStage = o ? stage : tab === 'proc' ? '' : tab;
  const scored = curStage === 'new' || curStage === 'short';
  const text = q.trim().toLowerCase();
  const base = useMemo(() => pool.filter((c) => !text || `${c.name} ${c.phone} ${c.email}`.toLowerCase().includes(text)), [pool, text]);
  const inStage = (c: Candidate) => (o ? c.stage === stage : tab === 'proc' ? IN_PROCESS.includes(c.stage) : c.stage === tab);
  const here = !o && text ? base : base.filter(inStage);
  const ro = o ?? po;
  const M = here.filter((c) => passes(c, f, ops.get(c.op), dup));
  const hist = Array(20).fill(0) as number[];
  if (scored) M.forEach((c) => { const n = scoreOf(c).n; if (n != null) hist[Math.min(19, Math.floor(n / 5))]++; });
  let L = scored && (f.smin !== '' || f.smax !== '') ? M.filter((c) => { const n = scoreOf(c).n; return n != null && n >= +(f.smin || 0) && n <= +(f.smax === '' ? 100 : f.smax); }) : M;
  const byScore = (a: Candidate, b: Candidate) => (scoreOf(b).n ?? -1) - (scoreOf(a).n ?? -1) || b.at.localeCompare(a.at);
  if (scored && +f.top) L = [...L].sort(byScore).slice(0, +f.top);
  L = [...L].sort((a, b) => (sort === 'exp' ? ((b.exp ?? 0) - (a.exp ?? 0)) : sort === 'ctc' ? ((a.want ?? 99) - (b.want ?? 99)) : sort === 'score' && scored ? byScore(a, b) : 0) || b.at.localeCompare(a.at));
  if (curStage === 'test' || curStage === 'iv') { const k = (c: Candidate) => ['tsc', 'tsm', 'dec', 'fb', 'sch'].indexOf(standing(c, ops.get(c.op)).k); L.sort((a, b) => Number(k(a) < 0) - Number(k(b) < 0) || k(a) - k(b)); }
  const ch = chosen(f).filter((x) => scored || !['score', 'top'].includes(x[0]));
  const any = ch.length > 0 || !!text;
  const total = pool.filter(inStage).length;
  const lastBatch = useHiring().lastBatch;

  const pages = Math.max(1, Math.ceil(L.length / PAGE));
  const page = Math.min(pg, pages - 1);
  const flat = !!o || !!text || (!!po && curStage === 'new') || ((curStage === 'hired' || curStage === 'no') && L.length <= PAGE) || !!f.batch;
  const V = flat ? L.slice(page * PAGE, (page + 1) * PAGE) : [];
  useEffect(() => { setNav(L.map((c) => c.id)); });

  const big = total > 10 || any || !!say || !!imp;
  const askHere = (!!o || curStage === 'new') && big && !(!o && text);
  const n = L.filter((c) => pick.has(c.id)).length;
  const filled = o ? (data?.candidates ?? []).filter((c) => c.op === o.id && c.stage === 'hired').length : 0;
  const full = !!o && o.status === 'open' && filled >= o.seats;

  usePageHead(o ? { title: o.title, eyebrow: `Hiring · ${o.dept}${o.loc ? ` · ${o.loc}` : ''}`, onBack: () => setView('hiringopenings'), backLabel: 'Openings' } : null);

  const askSuwi = () => {
    const v = sq.trim();
    if (!v || !data) return;
    let words = v, role = false;
    let nextOp = opf;
    if (!o) {
      const l = [...data.openings].sort((a, b) => b.title.length - a.title.length).find((x) => words.toLowerCase().includes(x.title.toLowerCase()));
      if (l) { nextOp = l.id; role = true; const i = words.toLowerCase().indexOf(l.title.toLowerCase()); words = `${words.slice(0, i)} ${words.slice(i + l.title.length).replace(/^s\b/i, '')}`; }
      else words = words.replace(/\b(?:any|all) (?:openings?|roles?|jobs?)\b/i, () => { nextOp = ''; role = true; return ' '; });
    }
    const g = hear(words, f, o ?? ops.get(nextOp), data.candidates, data.openings, lastBatch);
    if (g.clear && !role) nextOp = '';
    const got = g.got + (role ? 1 : 0);
    setOpf(nextOp); setF(g.f); if (g.q !== undefined) setQ(g.q); if (g.sort) setSort(g.sort);
    setAct(g.act); setPg(0); setPick(new Set());
    setSay([g.clear ? 'Showing everyone again.' : '', g.no, !got && !g.no ? 'I could not match that to anything I can filter on. You can mention score, skills, experience, salary, notice period, city, source or when they applied.' : g.left ? `I could not use “${g.left}”.` : ''].filter(Boolean).join(' '));
    setSq(got ? '' : v);
  };

  const startImport = async (files: File[], op: string) => {
    setPanel('');
    const list = files.filter((x) => /\.(pdf|docx|txt)$/i.test(x.name));
    if (!list.length) { notify('Add PDF or Word files', undefined, true); return; }
    if (!o) { setTab('new'); setOpf(''); } else setStage('new');
    reset(); setImp({ n: 0, t: list.length });
    try {
      const r = await takeIn(list, op || (o?.status === 'open' ? o.id : ''), (i, t) => setImp({ n: i, t }), (l) => new Promise((done) => setAsking({ l, done: (p) => { setAsking(null); done(p); } })));
      setImp(null);
      setF({ ...noFilters(), batch: r.batch }); setSort('new');
      const missing = (hiringNow()?.candidates ?? []).filter((c) => c.batch === r.batch && (!c.phone || !c.email || !has(c.exp))).length;
      setSay([r.dup ? `${num(r.dup)} ${r.dup === 1 ? 'person was' : 'people were'} already here, so I updated their application instead of adding them twice.` : '', r.bad ? `I could not read ${num(r.bad)} ${r.bad === 1 ? 'file' : 'files'}.` : '', missing ? `${num(missing)} ${missing === 1 ? 'needs a detail' : 'need details'} filled in.` : ''].filter(Boolean).join(' '));
      const fresh = r.ids.slice(0, r.added);
      notify(`${num(r.added)} ${r.added === 1 ? 'candidate' : 'candidates'} added`, fresh.length ? () => { void remove(fresh, 'Undone'); setF(noFilters()); setSay(''); } : undefined);
    } catch {
      setImp(null);
      notify('The resumes could not be added. Please try again.', undefined, true);
      void loadHiring(true);
    }
  };

  if (state === 'error') return <Card><LoadError text="Hiring could not be loaded." onRetry={() => void loadHiring(true)} /></Card>;
  if (!data) return <Card padded><SkeletonRows rows={6} cols={4} /></Card>;

  const bulk = n > 0 && (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', position: 'sticky', bottom: 12, background: 'var(--sel)', color: 'var(--on-sel)', borderRadius: 18, padding: '8px 8px 8px 18px', marginTop: 10, zIndex: 5 }}>
      <span style={{ marginRight: 'auto', fontSize: 13.5 }}>{num(n)} selected {n < L.length && <button type="button" onClick={() => setPick(new Set(L.map((c) => c.id)))} style={{ border: 'none', background: 'none', color: 'inherit', textDecoration: 'underline', font: 'inherit', cursor: 'pointer' }}>Select all {num(L.length)}</button>}</span>
      <button type="button" className={btnClass()} style={btn()} onClick={() => openDrawer('no', L.filter((c) => pick.has(c.id)).map((c) => c.id))}>Not a fit</button>
      {curStage === 'new' && <button type="button" className={btnClass('primary')} style={btn('primary')} onClick={async () => { const l = L.filter((c) => pick.has(c.id)); setPick(new Set()); if (await change(l.map((c) => ({ id: c.id, stage: 'short' as Stage, addLog: ['Moved to Shortlisted'] })), `${num(l.length)} shortlisted`)) openDrawer('msg', l.map((c) => c.id), 'short'); }}>Shortlist</button>}
      {curStage === 'short' && ro?.test && <button type="button" className={btnClass('primary')} style={btn('primary')} onClick={() => { const ids = L.filter((c) => pick.has(c.id)).map((c) => c.id); setPick(new Set()); openDrawer('test', ids); }}>Send test</button>}
    </div>
  );

  const tools = (
    <>
      {askHere && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, border: '1px solid color-mix(in srgb, var(--suwi) 30%, var(--line))', background: 'linear-gradient(120deg, var(--surface), var(--suwi-soft))', borderRadius: 18, padding: '6px 6px 6px 12px', marginBottom: 12 }}>
          <SuwiOrb size={22} />
          <input value={sq} onChange={(e) => setSq(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); askSuwi(); } }} placeholder="Tell Suwi who to show" aria-label="Tell Suwi who to show" autoComplete="off"
            style={{ flex: 1, border: 'none', outline: 'none', background: 'none', minHeight: 40, fontSize: 14.5, color: 'var(--ink)', minWidth: 0 }} />
          <button type="button" onClick={() => setPanel('filters')} aria-label="Set filters by hand" title="Set filters by hand" style={{ width: 40, height: 40, borderRadius: 12, border: 'none', background: 'none', color: 'var(--suwi-ink)', cursor: 'pointer', display: 'grid', placeItems: 'center' }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 7h9M19 7h1M4 17h1M11 17h9" /><circle cx="16" cy="7" r="2.5" /><circle cx="8" cy="17" r="2.5" /></svg>
          </button>
          <button type="button" onClick={askSuwi} aria-label="Filter" style={{ width: 40, height: 40, borderRadius: 12, border: 'none', background: 'var(--accent-grad)', color: '#fff', cursor: 'pointer', display: 'grid', placeItems: 'center' }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
          </button>
        </div>
      )}
      {(!o || big) && (
        <div style={toolbar}>
          <SearchInput value={q} onChange={(v) => { setQ(v); setPg(0); setPick(new Set()); }} placeholder="Search name, phone or email" width={260} />
          {!o && <SelectBox value={opf} onChange={(v) => { setOpf(v); setPg(0); setPick(new Set()); }}><option value="">All openings</option>{data.openings.filter((x) => x.id === opf || data.candidates.some((c) => c.op === x.id)).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</SelectBox>}
          {scored && (o || !text) && <ScoreRange f={f} setF={(x) => { setF(x); setSay(''); setPg(0); }} hist={hist} shown={L.length} />}
          {(o || (curStage === 'new' && !text)) && <SelectBox value={sort} onChange={setSort}>{SORTS.slice(scored ? 0 : 1).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectBox>}
          {!askHere && <button type="button" className={btnClass()} style={btn()} onClick={() => setPanel('filters')}>Filters</button>}
        </div>
      )}
      {(any || say || imp) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px 14px', flexWrap: 'wrap', fontSize: 13.5, margin: '2px 2px 12px' }}>
          <SuwiOrb size={20} />
          {imp ? <><span>Reading resume {num(Math.min(imp.n + 1, imp.t))} of {num(imp.t)}</span><span aria-hidden style={{ width: 120, height: 5, borderRadius: 5, background: `linear-gradient(var(--accent), var(--accent)) 0/${Math.round((imp.n / imp.t) * 100)}% 100% no-repeat var(--line)` }} /></>
            : <span>{any && <><b style={{ fontWeight: 600 }}>{num(L.length)}</b> {!o && text ? 'found' : `of ${num(total)}`}</>}{say && `${any ? '. ' : ''}${say}`}</span>}
          {!imp && ch.map(([k, l]) => <button key={k} type="button" onClick={() => { setF(dropFilter(f, k)); setSay(''); setAct(''); setPg(0); }} aria-label={`Remove ${l}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 32, padding: '0 8px 0 12px', borderRadius: 999, border: 'none', background: 'var(--surface-2)', fontSize: 13, color: 'var(--ink)', cursor: 'pointer' }}>{l}<span aria-hidden style={{ color: 'var(--ink-3)', fontSize: 15 }}>×</span></button>)}
          {act && L.length > 0 && (act === 'no' || curStage === 'new') && <button type="button" className={btnClass('primary')} style={btn('primary', 'sm')} onClick={async () => { const ids = L.map((c) => c.id); setAct(''); if (act === 'no') openDrawer('no', ids); else if (await change(ids.map((id) => ({ id, stage: 'short' as Stage, addLog: ['Moved to Shortlisted'] })), `${num(ids.length)} shortlisted`)) openDrawer('msg', ids, 'short'); }}>{act === 'no' ? `Mark ${num(L.length)} as not a fit` : `Shortlist ${num(L.length)}`}</button>}
          {any && !imp && <button type="button" className={btnClass('ghost')} style={btn('ghost', 'sm')} onClick={() => { reset(); }}>Clear</button>}
        </div>
      )}
    </>
  );

  const empty = <EmptyRow text={imp ? 'Your candidates will appear here.' : any && base.length ? 'No one matches. Try removing a filter.' : o && !pool.length ? 'No candidates yet. Share the role to start.' : 'No one is at this stage.'} />;
  const flatBody = (
    <>
      {o || (po && curStage === 'new' && !text) || f.batch ? <Table list={V} stage={curStage || 'new'} scores={scoreOf} pick={pick} setPick={setPick} dup={dup} pickable={scored} />
        : <PeopleTable list={V} openings={ops} standingOf={(c) => standing(c, ops.get(c.op))} onOpen={(id) => openDrawer('cand', [id])} details={(c, s) => (s.k === 'new' ? (scoreOf(c).n == null ? 'Not scored' : `ATS score ${scoreOf(c).n}`) : s.x)} />}
      <Pager page={page} pages={pages} total={L.length} shown={V.length} onPage={(p) => { setPg(p); }} />
    </>
  );
  let body: ReactNode;
  if (!L.length) body = empty;
  else if (flat) body = flatBody;
  else if (curStage === '') {
    const P = IN_PROCESS.map((k) => [k, L.filter((c) => c.stage === k)] as const).filter((x) => x[1].length);
    body = P.map(([k, l], i) => (
      <Group key={k} title={STAGE_NAME[k]} count={num(l.length)} summary={names(l)} open={open[`c-${k}`] ?? i === 0} onToggle={() => setOpen({ ...open, [`c-${k}`]: !(open[`c-${k}`] ?? i === 0) })}>
        <PeopleTable list={l.slice(0, 50)} openings={ops} standingOf={(c) => standing(c, ops.get(c.op))} onOpen={(id) => openDrawer('cand', [id])} />
        {l.length > 50 && <span style={{ ...hint, display: 'block', paddingTop: 10 }}>Showing 50 of {num(l.length)}. Pick an opening or search to see the rest.</span>}
      </Group>
    ));
  } else {
    body = data.openings.map((x) => [x, L.filter((c) => c.op === x.id)] as const).filter((x) => x[1].length).map(([x, l]) => {
      const isOpen = !!open[x.id];
      const strong = curStage === 'new' ? l.filter((c) => (scoreOf(c).n ?? 0) >= 80).length : 0;
      return (
        <Group key={x.id} title={x.title} count={num(l.length)} summary={strong ? <Pill label={`${num(strong)} strong ${strong === 1 ? 'match' : 'matches'}`} tone={{ bg: 'var(--attn-bg)', fg: 'var(--attn)' }} /> : undefined} open={isOpen} onToggle={() => setOpen({ ...open, [x.id]: !isOpen })}>
          <Table list={l.slice(0, 10)} stage={curStage} scores={scoreOf} pick={pick} setPick={setPick} dup={dup} pickable={false} />
          {l.length > 10 && <button type="button" className={btnClass('ghost')} style={{ ...btn('ghost', 'sm'), marginTop: 8 }} onClick={() => setView('hiringopenings', x.id)}>See all {num(l.length)} in {x.title}</button>}
        </Group>
      );
    });
  }

  const onDrop = (e: React.DragEvent) => {
    if (!e.dataTransfer?.files.length) return;
    e.preventDefault(); setDrop(false);
    if (o && o.status !== 'open') return;
    void startImport([...e.dataTransfer.files], o?.id ?? '');
  };
  const dropProps = { onDragOver: (e: React.DragEvent) => { if (e.dataTransfer?.types.includes('Files') && (!o || o.status === 'open')) { e.preventDefault(); setDrop(true); } }, onDragLeave: () => setDrop(false), onDrop };

  const actions = (
    <PageActions>
      {o ? (
        <>
          <button type="button" className={btnClass()} style={btn()} onClick={() => setPanel('edit')}>Edit</button>
          {o.status === 'open' && !full && <button type="button" className={btnClass()} style={btn()} onClick={() => setPanel('add')}>Add resumes</button>}
          {full ? <button type="button" className={btnClass('primary')} style={btn('primary')} onClick={async () => { if (await upsertOpening(o.id, { ...o, status: 'closed' })) notify('Opening closed'); }}>Close opening</button>
            : o.status === 'open' ? <button type="button" className={btnClass('primary')} style={btn('primary')} onClick={() => setPanel('share')}>Share role</button>
            : <button type="button" className={btnClass('primary')} style={btn('primary')} onClick={async () => { if (await upsertOpening(o.id, { ...o, status: 'open' })) notify('Opening is open again'); }}>Open again</button>}
        </>
      ) : <button type="button" className={btnClass('primary')} style={btn('primary')} onClick={() => setPanel('add')}>Add resumes</button>}
    </PageActions>
  );

  const panels = (
    <>
      {panel === 'filters' && <FilterDrawer f={f} setF={(x) => { setF(x); setSay(''); setPg(0); setPick(new Set()); }} o={ro} pool={pool} shown={L.length} onClose={() => setPanel('')} />}
      {panel === 'add' && <AddDrawer keep={o?.status === 'open' ? o.id : po?.status === 'open' ? po.id : ''} onClose={() => setPanel('')} onFiles={(l, op) => void startImport(l, op)} onHand={() => setPanel('hand')} />}
      {panel === 'hand' && <ByHand keep={o?.id ?? po?.id ?? ''} onClose={() => setPanel('')} />}
      {panel === 'edit' && o && <OpeningForm opening={o} onClose={() => setPanel('')} />}
      {panel === 'share' && o && <ShareDrawer opening={o} onClose={() => setPanel('')} />}
      {asking && <WhichRole asked={asking.l} onDone={asking.done} />}
      <HiringDrawer />
      <HiringToast />
      {drop && <div style={{ position: 'fixed', inset: 10, zIndex: 80, borderRadius: 24, border: '2px dashed var(--accent)', background: 'color-mix(in srgb, var(--surface) 92%, transparent)', display: 'grid', placeItems: 'center', fontSize: 20, fontWeight: 600, pointerEvents: 'none', textAlign: 'center', padding: 20 }}>{o ? `Drop resumes to add them to ${o.title}` : 'Drop resumes and Suwi will match each one to a role'}</div>}
    </>
  );

  if (!o) {
    const counts = { proc: pool.filter((c) => IN_PROCESS.includes(c.stage)).length, new: pool.filter((c) => c.stage === 'new').length, hired: pool.filter((c) => c.stage === 'hired').length, no: pool.filter((c) => c.stage === 'no').length };
    return (
      <div {...dropProps} style={{ ...col, gap: 16 }}>
        {actions}
        <StatusTabs<Tab> options={['proc', 'new', 'hired', 'no']} active={tab} labels={{ proc: 'In process', new: 'New', hired: 'Hired', no: 'Not a fit' }} counts={counts} onSelect={(t) => { setTab(t); reset(); setSort('score'); }} />
        <Card padded>{tools}{body}{bulk}</Card>
        {panels}
      </div>
    );
  }

  // An opening: what it asks for, then every stage in order; one stage opens at a time.
  const st = openingStanding(o, filled);
  const stages = STAGES.filter(([k]) => k !== 'test' || o.test || pool.some((c) => c.stage === 'test'));
  const summary = (k: Stage, l: Candidate[]) => {
    if (k === 'new') { const g = l.filter((c) => (scoreOf(c).n ?? 0) >= 80).length; return g ? <Pill label={`${num(g)} strong ${g === 1 ? 'match' : 'matches'}`} tone={{ bg: 'var(--attn-bg)', fg: 'var(--attn)' }} /> : null; }
    if (k === 'no') return null;
    const m = new Map<string, { s: ReturnType<typeof standing>; n: number }>();
    for (const c of l) { const s = standing(c, o); const x = m.get(s.t); if (x) x.n++; else m.set(s.t, { s, n: 1 }); }
    return [...m.values()].sort((a, b) => Number(b.s.w === 'me') - Number(a.s.w === 'me')).slice(0, 2).map((x) => <StandPill key={x.s.t} s={x.s} text={x.n > 1 ? `${x.s.t}, ${x.n}` : x.s.t} />);
  };
  return (
    <div {...dropProps} style={{ ...col, gap: 16 }}>
      {actions}
      <Card padded>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 4 }}>
          <Pill label={st.t} tone={st.tone} />
          <span style={cellMuted}>{o.type} · Hiring manager {o.mgr || '–'} · Open since {fd(o.opened)}{o.by ? ` · To join by ${fd(o.by)}` : ''} · {filled} of {o.seats} hired</span>
        </div>
        <Group title="What we are looking for" open={!!open.jd} onToggle={() => setOpen({ ...open, jd: !open.jd })} summary={[o.minx ? `${o.minx}+ years` : '', o.need.slice(0, 3).join(', '), o.max ? `up to ₹${o.max} lakh` : ''].filter(Boolean).join(' · ')}>
          <div style={{ ...col, gap: 12, padding: '0 4px' }}>
            {o.sum && <p style={{ margin: 0, fontSize: 14.5, maxWidth: '78ch' }}>{o.sum}</p>}
            <Kv rows={[['Experience', o.minx ? `${o.minx}+ years` : ''], ['Key skills', o.need.join(', ')], ['CTC', o.max ? `₹${o.min || 0} to ${o.max} lakh` : ''], ['Must have', o.qs.map((x) => `${x.q} (${x.a})`).join(' · ')], ['Test', o.test?.n ?? '']]} />
            {o.jd && <details><summary style={{ cursor: 'pointer', color: 'var(--accent-ink)', fontSize: 13, fontWeight: 500 }}>Full job description</summary><div style={{ whiteSpace: 'pre-line', fontSize: 13.5, color: 'var(--ink-2)', paddingTop: 10 }}>{o.jd}</div></details>}
          </div>
        </Group>
      </Card>
      <Card padded>
        {!pool.length && !imp ? <EmptyRow text={o.status === 'open' ? 'No candidates yet. Share the role to start.' : 'No candidates yet.'} /> : stages.map(([k, t]) => {
          const l = pool.filter((c) => c.stage === k), on = stage === k;
          return (
            <Group key={k} title={t} count={k === 'hired' ? `${l.length} of ${o.seats}` : num(l.length)} summary={summary(k, l)} open={on} disabled={!l.length && !on}
              onToggle={() => { setStage(on ? '' : k); reset(); setSort('score'); }}>
              {tools}{L.length ? flatBody : empty}{bulk}
            </Group>
          );
        })}
      </Card>
      {panels}
    </div>
  );
}

const names = (l: Candidate[]) => <span style={clip}>{l.slice(0, 2).map((c) => c.name).join(', ')}{l.length > 2 ? ` and ${num(l.length - 2)} more` : ''}</span>;

export function HiringCandidates() {
  return <CandidateList />;
}
