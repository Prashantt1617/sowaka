// The side panel of Hiring: one candidate (score, details, test, interviews, conversations, notes,
// history) and every form that moves people on: shortlist, test, schedule, feedback, offer, not a
// fit, messages. Pages open it with openDrawer(); one is mounted in each Hiring page.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { Avatar } from '../../ui';
import { btn, btnClass, cardNote, cellMuted, hint, inp } from '../../ds';
import { CloseButton, DrawerShell } from '../../drawers/shell';
import { InfoTip } from '../InfoTip';
import { MESSAGES, MODES, STAGES, TALK_WAYS, VERDICTS, WHY } from '../../../../../backend/src/shared/hiring';
import type { Interview, MessageKind, Stage } from '../../../../../backend/src/shared/hiring';
import { fileUrl, uploadResume } from '../../../services/hiring';
import type { Candidate, CandidateChange, HiringData, Opening } from '../../../services/hiring';
import { change, hiringNow, notify, setResume, useHiring } from './data';
import {
  BAND_NAME, FACT_NAME, NOTICE, STAGE_NAME, dayFrom, deleteOn, fd, fill, first, freeTimes, ft, has, lacks, lakh, late, lastIv, messageWords,
  nextRound, num, score, sourceName, standing, today, whenT, workDay, yrs,
} from './logic';
import { Area, Chips, Choose, Field, Kv, StandPill, Text, col, errText, row } from './kit';

export type DrawerKind = 'cand' | 'sched' | 'resched' | 'fb' | 'offer' | 'no' | 'test' | 'mark' | 'talk' | 'msg' | 'edit';
type DrawerState = { kind: DrawerKind; ids: string[]; k?: MessageKind } | null;
let D: DrawerState = null;
let NAV: string[] = [];
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
export const openDrawer = (kind: DrawerKind, ids: string[], k?: MessageKind) => { D = { kind, ids, k }; emit(); };
export const closeDrawer = () => { D = null; emit(); };
/** The list the panel's ‹ › walk through: the people shown on the page, in order. */
export const setNav = (ids: string[]) => { NAV = ids; };
const useDrawer = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => D);

const B = ({ children, kind = 'secondary', onClick, disabled }: { children: ReactNode; kind?: 'primary' | 'secondary'; onClick: () => void; disabled?: boolean }) => (
  <button type="button" className={btnClass(kind)} style={{ ...btn(kind), flexGrow: kind === 'primary' ? 1 : 0, opacity: disabled ? 0.6 : 1 }} disabled={disabled} onClick={onClick}>{children}</button>
);
const linkBtn = { border: 'none', background: 'none', padding: '4px 0', color: 'var(--accent-ink)', font: 'inherit', fontSize: 13, fontWeight: 500, cursor: 'pointer', textAlign: 'left' as const };

function Shell({ title, head, children, foot, onClose }: { title: string; head?: ReactNode; children: ReactNode; foot?: ReactNode; onClose: () => void }) {
  return (
    <DrawerShell width={480} onClose={onClose} onEscape={onClose} label={title} resetKey={title} floating>
      <div style={{ padding: '18px 20px 14px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 }}>
        {head ?? <div style={{ flex: 1, fontSize: 17, fontWeight: 600 }}>{title}</div>}
        <CloseButton onClose={onClose} />
      </div>
      <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px', ...col }}>{children}</div>
      {foot && <div style={{ display: 'flex', gap: 8, padding: '14px 20px', borderTop: '1px solid var(--line)', flexWrap: 'wrap' }}>{foot}</div>}
    </DrawerShell>
  );
}

function Fold({ title, count, open: start = false, children }: { title: string; count?: ReactNode; open?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(start);
  return (
    <div style={{ borderTop: '1px solid var(--line)' }}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} style={{ width: '100%', minHeight: 48, display: 'flex', alignItems: 'center', gap: 8, border: 'none', background: 'none', font: 'inherit', fontWeight: 500, fontSize: 14, color: 'var(--ink)', cursor: 'pointer', padding: 0, textAlign: 'left' }}>
        {title}{count !== '' && count != null && <span style={{ ...cellMuted, fontWeight: 400 }}>{count}</span>}
        <span aria-hidden style={{ marginLeft: 'auto', color: 'var(--ink-3)', transform: open ? 'rotate(180deg)' : undefined }}>⌄</span>
      </button>
      {open && <div style={{ ...col, gap: 12, paddingBottom: 14 }}>{children}</div>}
    </div>
  );
}

const Item = ({ top, children }: { top: ReactNode; children?: ReactNode }) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 13.5 }}><span style={{ ...cellMuted, fontSize: 12.5 }}>{top}</span>{children}</div>
);

/** Speech to text where the browser has it (Chrome, Edge, Safari). */
function useDictation(onText: (t: string) => void) {
  const Rec = (window as unknown as { SpeechRecognition?: new () => SpeechLike; webkitSpeechRecognition?: new () => SpeechLike }).SpeechRecognition
    ?? (window as unknown as { webkitSpeechRecognition?: new () => SpeechLike }).webkitSpeechRecognition;
  const [on, setOn] = useState(false);
  const rec = useRef<SpeechLike | null>(null);
  useEffect(() => () => rec.current?.stop(), []);
  if (!Rec) return null;
  return {
    on,
    toggle() {
      if (on) { rec.current?.stop(); return; }
      const r = new Rec();
      r.lang = 'en-IN'; r.continuous = true; r.interimResults = false;
      r.onresult = (e) => { const t = Array.from(e.results).slice(e.resultIndex).map((x) => x[0].transcript).join(' ').trim(); if (t) onText(t); };
      r.onend = () => setOn(false);
      r.onerror = () => setOn(false);
      rec.current = r; r.start(); setOn(true);
    },
  };
}
type SpeechLike = { lang: string; continuous: boolean; interimResults: boolean; start: () => void; stop: () => void; onresult: (e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; onerror: () => void };

function calLinks(c: Candidate, i: Interview, o?: Opening) {
  const E = encodeURIComponent, a = `${i.d.replace(/-/g, '')}T`, t = i.t.replace(':', ''), end = `${String(Number(i.t.slice(0, 2)) + 1).padStart(2, '0')}${i.t.slice(2)}`;
  const ti = `${i.r}: ${c.name}, ${o?.title ?? ''}`, bd = `${i.r} for ${o?.title ?? ''} with ${i.who}. Where: ${i.mode}.`;
  return (
    <span style={{ display: 'flex', gap: '4px 16px', flexWrap: 'wrap' }}>
      <a style={linkBtn} target="_blank" rel="noopener noreferrer" href={`https://calendar.google.com/calendar/render?action=TEMPLATE&text=${E(ti)}&dates=${a + t}00/${a + end.replace(':', '')}00&ctz=Asia/Kolkata&details=${E(bd)}&location=${E(i.mode)}&add=${E(c.email)}`}>Open in Google Calendar</a>
      <a style={linkBtn} target="_blank" rel="noopener noreferrer" href={`https://outlook.office.com/calendar/0/deeplink/compose?path=%2Fcalendar%2Faction%2Fcompose&rru=addevent&subject=${E(ti)}&startdt=${i.d}T${i.t}:00&enddt=${i.d}T${end}:00&body=${E(bd)}&location=${E(i.mode)}&to=${E(c.email)}`}>Open in Outlook</a>
    </span>
  );
}

// —— The panel ————————————————————————————————————————————————————————————

export function HiringDrawer() {
  const d = useDrawer();
  const { data } = useHiring();
  // Leaving the page closes the panel: the next page starts with none open.
  useEffect(() => () => closeDrawer(), []);
  if (!d || !data) return null;
  const cs = d.ids.map((id) => data.candidates.find((c) => c.id === id)).filter(Boolean) as Candidate[];
  if (!cs.length) return null;
  const ops = new Map(data.openings.map((o) => [o.id, o]));
  const props = { cs, c: cs[0], o: ops.get(cs[0].op), data };
  switch (d.kind) {
    case 'cand': return <Panel {...props} />;
    case 'sched': case 'resched': return <Schedule {...props} again={d.kind === 'resched'} />;
    case 'fb': return <Feedback {...props} />;
    case 'offer': return <OfferForm {...props} />;
    case 'no': return <NotAFit {...props} />;
    case 'test': return <TestForm {...props} />;
    case 'mark': return <MarkForm {...props} />;
    case 'talk': return <TalkForm {...props} />;
    case 'msg': return <MessageForm {...props} k={d.k ?? 'short'} />;
    case 'edit': return <EditForm {...props} />;
  }
}
type P = { cs: Candidate[]; c: Candidate; o?: Opening; data: HiringData };
const back = (id: string) => () => openDrawer('cand', [id]);
const backBtn = (ids: string[]) => (ids.length > 1 ? <B onClick={closeDrawer}>Cancel</B> : <B onClick={back(ids[0])}>Back</B>);

async function moveTo(c: Candidate, o: Opening | undefined, s: Stage) {
  if (s === 'no') return openDrawer('no', [c.id]);
  if (s === 'iv' && !c.iv.length) return openDrawer('sched', [c.id]);
  if (s === 'test' && !c.test) return openDrawer('test', [c.id]);
  if ((s === 'offer' || s === 'hired') && !c.offer) return openDrawer('offer', [c.id]);
  if (s === 'hired') return accept(c, o);
  await change([{ id: c.id, stage: s, ...(c.offer?.ok ? { offer: { ...c.offer, ok: undefined } } : {}), addLog: [`Moved to ${STAGE_NAME[s]}`] }], `${c.name} moved to ${STAGE_NAME[s]}`);
}
async function accept(c: Candidate, o?: Opening) {
  const data = hiringNow();
  const filled = (data?.candidates.filter((x) => x.op === c.op && x.stage === 'hired').length ?? 0) + 1;
  await change([{ id: c.id, stage: 'hired', offer: { ...c.offer!, ok: today() }, addLog: ['Offer accepted'] }], `${c.name} is hired.${o ? ` ${filled} of ${o.seats} seats filled` : ''}`);
}

function Panel({ c, o, data }: P) {
  const s = c.stage, li = lastIv(c), of = c.offer, st = standing(c, o), x = score(c, o, data.settings.w);
  const twins = data.candidates.filter((t) => t.id !== c.id && ((c.phone && t.phone === c.phone) || (c.email && t.email.toLowerCase() === c.email.toLowerCase())));
  const ops = new Map(data.openings.map((op) => [op.id, op]));
  const [note, setNote] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const i = NAV.indexOf(c.id);
  const go = (k: DrawerKind) => () => openDrawer(k, [c.id]);
  const no = <B onClick={go('no')}>Not a fit</B>;
  let foot: ReactNode = null;
  if (s === 'new') foot = <>{no}<B kind="primary" onClick={async () => { if (await change([{ id: c.id, stage: 'short', addLog: ['Moved to Shortlisted'] }], `${c.name} shortlisted`)) openDrawer('msg', [c.id], 'short'); }}>Shortlist</B></>;
  if (s === 'short') foot = o?.test ? <>{no}<B onClick={go('sched')}>Skip the test</B><B kind="primary" onClick={go('test')}>Send test</B></> : <>{no}<B kind="primary" onClick={go('sched')}>Schedule interview</B></>;
  if (s === 'test') foot = !c.test ? <>{no}<B kind="primary" onClick={go('test')}>Send test</B></> : has(c.test.mark) ? <>{no}<B kind="primary" onClick={go('sched')}>Schedule interview</B></> : c.test.got ? <>{no}<B kind="primary" onClick={go('mark')}>Check test</B></> : <>{no}<B onClick={go('sched')}>Skip the test</B></>;
  if (s === 'iv') foot = !li ? <>{no}<B kind="primary" onClick={go('sched')}>Schedule interview</B></>
    : li.wait ? <>{no}<B onClick={go('resched')}>Set the time myself</B></>
    : !li.fb ? <>{no}{late(li) ? <B kind="primary" onClick={go('fb')}>Add feedback</B> : <><B onClick={go('resched')}>Change time</B><B onClick={go('fb')}>Add feedback</B></>}</>
    : li.r === o?.rounds.at(-1)?.n ? <>{no}<B kind="primary" onClick={go('offer')}>Create offer</B></> : <>{no}<B onClick={go('offer')}>Create offer</B><B kind="primary" onClick={go('sched')}>Schedule next round</B></>;
  if (s === 'offer') foot = !of ? <>{no}<B kind="primary" onClick={go('offer')}>Create offer</B></>
    : !of.sent ? <><B onClick={go('offer')}>Change offer</B><B kind="primary" onClick={() => openDrawer('msg', [c.id], 'offer')}>Send offer</B></>
    : <><B onClick={() => void change([{ id: c.id, stage: 'no', was: 'offer', why: WHY[5], noAt: today(), addLog: ['Candidate said no to the offer'] }], `${c.name} said no to the offer`)}>Said no</B><B onClick={go('offer')}>Change offer</B><B kind="primary" onClick={() => void accept(c, o)}>Mark accepted</B></>;
  if (s === 'no') foot = <B kind="primary" onClick={() => { const w = c.was ?? 'new'; void change([{ id: c.id, stage: w, was: undefined, why: undefined, noAt: undefined, addLog: [`Moved to ${STAGE_NAME[w]}`] }], `${c.name} is back in ${STAGE_NAME[w]}`); }}>Bring back</B>;

  const openFile = async (which: 'resume' | 'test-file') => { try { window.open(await fileUrl(c.id, which), '_blank', 'noopener'); } catch { notify('The file could not be opened', undefined, true); } };
  const talks = [
    ...c.msgs.map((m, n) => ({ d: m.d, n, h: <Item top={`${m.ch}${m.in ? ` from ${first(c.name)}` : ''} · ${fd(m.d)}`}><p style={{ margin: 0, whiteSpace: 'pre-line', color: 'var(--ink-2)' }}>{m.t}</p></Item> })),
    ...c.talks.map((m, n) => ({ d: m.d, n: n + 1000, h: <Item top={`${m.ch} · ${fd(m.d)}`}><p style={{ margin: 0, whiteSpace: 'pre-line', color: 'var(--ink-2)' }}>{m.t}</p></Item> })),
  ].sort((a, b) => b.d.localeCompare(a.d) || b.n - a.n);
  const stages = STAGES.filter(([k]) => k !== 'test' || o?.test || c.stage === 'test');
  const head = (
    <>
      <Avatar name={c.name} size={46} font={16} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 17, fontWeight: 600, lineHeight: 1.3 }}>{c.name}</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
          <select aria-label="Stage" className="ds-inp" value={c.stage} onChange={(e) => void moveTo(c, o, e.target.value as Stage)} style={{ ...inp, height: 32, width: 'auto', borderRadius: 999, fontSize: 12.5, padding: '0 10px' }}>
            {stages.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          {!['new', 'no'].includes(st.k) && <StandPill s={st} />}
          {i >= 0 && NAV.length > 1 && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, fontSize: 12.5, color: 'var(--ink-3)' }}>
              <button type="button" aria-label="Previous candidate" disabled={i === 0} onClick={() => openDrawer('cand', [NAV[i - 1]])} style={{ ...linkBtn, fontSize: 18, padding: '0 8px', opacity: i ? 1 : 0.3 }}>‹</button>
              {num(i + 1)} of {num(NAV.length)}
              <button type="button" aria-label="Next candidate" disabled={i >= NAV.length - 1} onClick={() => openDrawer('cand', [NAV[i + 1]])} style={{ ...linkBtn, fontSize: 18, padding: '0 8px', opacity: i < NAV.length - 1 ? 1 : 0.3 }}>›</button>
            </span>
          )}
        </div>
      </div>
    </>
  );
  return (
    <Shell title={c.name} head={head} onClose={closeDrawer} foot={foot}>
      <ScoreFold x={x} />
      <Kv rows={[
        ['Opening', o?.title ?? ''],
        ['Phone', c.phone ? <a href={`tel:+91${c.phone}`} style={{ color: 'inherit' }}>+91 {c.phone}</a> : 'Not added'],
        ['Email', c.email ? <a href={`mailto:${c.email}`} style={{ color: 'inherit' }}>{c.email}</a> : 'Not added'],
        ['City', c.city],
        ['Resume', c.hasResume ? <button type="button" style={linkBtn} onClick={() => void openFile('resume')}>{c.resume || 'Open'}</button> : (c.resume || 'Not added')],
        ['Skills found', (c.sk ?? []).join(', ')],
        ['Came from', sourceName(c.source)],
        ['Referred by', c.ref ?? ''],
        ['Reason', s === 'no' ? c.why ?? '' : ''],
        ['Deleted on', s === 'no' ? fd(deleteOn(c, data.settings.months)) : ''],
        ['Applied before', twins.length ? <>{twins.map((t) => <div key={t.id}>{ops.get(t.op)?.title ?? ''}, {fd(t.at)}</div>)}</> : ''],
      ]} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <B onClick={go('edit')}>{lacks(c).length ? 'Add missing details' : 'Edit details'}</B>
        <B onClick={() => file.current?.click()}>{c.hasResume ? 'Replace resume' : 'Add resume'}</B>
        <input ref={file} type="file" accept=".pdf,.doc,.docx,.txt" hidden onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          try { const r = await uploadResume(c.id, f); setResume(c.id, r.resume); notify('Resume saved'); } catch { notify('The resume could not be saved', undefined, true); }
        }} />
      </div>
      <div>
        {of && (
          <Fold title="Offer" count={of.ok ? 'Accepted' : of.sent ? 'Awaiting reply' : 'Ready to send'} open={s === 'offer'}>
            <Kv rows={[['CTC', `${lakh(of.ctc)} a year`], ['Joining date', fd(of.doj)], ['Reports to', of.mgr], ['Probation', of.prob], ['Offer made', fd(of.d)], ['Accepted on', of.ok ? fd(of.ok) : '']]} />
          </Fold>
        )}
        {c.test && (
          <Fold title="Test" count={has(c.test.mark) ? `${c.test.mark} of 100` : c.test.got ? 'To check' : 'Sent'} open={s === 'test'}>
            <Kv rows={[
              ['Test', c.test.n], ['Sent on', fd(c.test.d)], ['Finish by', fd(c.test.by)],
              ['Sent in', c.test.got ? (c.test.hasFile ? <button type="button" style={linkBtn} onClick={() => void openFile('test-file')}>{c.test.file}, {fd(c.test.got)}</button> : c.test.link ? <a style={linkBtn} href={c.test.link} target="_blank" rel="noopener noreferrer">Link, {fd(c.test.got)}</a> : fd(c.test.got)) : 'Not yet'],
              ['Marks', has(c.test.mark) ? `${c.test.mark} of 100` : ''], ['What stood out', c.test.note ?? ''],
            ]} />
            <a style={linkBtn} href={`/hiring-test/${c.test.token}`} target="_blank" rel="noopener noreferrer">See the page they get</a>
          </Fold>
        )}
        <Fold title="Interviews" count={c.iv.length} open={s === 'iv'}>
          {c.iv.length ? c.iv.map((iv) => (
            <div key={iv.id} style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13.5, paddingBottom: 8, borderBottom: '1px solid var(--line)' }}>
              <b style={{ fontWeight: 500 }}>{iv.r} · {iv.fb ? iv.fb.v : late(iv) ? <span style={{ color: 'var(--bad)' }}>Feedback due</span> : iv.wait ? 'Waiting' : 'Scheduled'}</b>
              <span style={cellMuted}>{iv.who} · {whenT(iv)} · {iv.mode}</span>
              {iv.fb?.s && Object.keys(iv.fb.s).length > 0 && <span style={{ ...cellMuted, fontSize: 12.5 }}>{Object.entries(iv.fb.s).map(([k, v]) => `${k} ${v} of 5`).join(' · ')}</span>}
              {iv.fb?.note && <p style={{ margin: 0, color: 'var(--ink-2)' }}>{iv.fb.note}</p>}
              {!iv.fb && !iv.wait && !late(iv) && calLinks(c, iv, o)}
              {!iv.fb && <a style={linkBtn} href={`/interview/${iv.token}`} target="_blank" rel="noopener noreferrer">{iv.wait ? 'See the page they pick from' : 'See the candidate’s page'}</a>}
            </div>
          )) : <span style={cellMuted}>None scheduled yet.</span>}
        </Fold>
        <Fold title="Conversations" count={talks.length}>
          {talks.length ? talks.map((t, n) => <div key={n}>{t.h}</div>) : <span style={cellMuted}>Nothing saved yet.</span>}
          <div><B onClick={go('talk')}>Add a conversation</B></div>
        </Fold>
        <Fold title="Experience and salary">
          <Kv rows={[['Experience', has(c.exp) ? yrs(c.exp as number) : '–'], ['Current CTC', lakh(c.cur)], ['Expected CTC', lakh(c.want)], ['Notice period', c.notice || '–'], ['Source', sourceName(c.source)]]} />
        </Fold>
        <Fold title="Notes" count={c.notes.length}>
          {c.notes.map((n, k) => <Item key={k} top={fd(n.d)}><p style={{ margin: 0, whiteSpace: 'pre-line' }}>{n.t}</p></Item>)}
          <Area value={note} onChange={setNote} rows={3} placeholder="Add a note" />
          <div><B disabled={!note.trim()} onClick={async () => { const t = note.trim(); if (!t) return; if (await change([{ id: c.id, notes: [...c.notes, { t, d: today() }] }], 'Note saved')) setNote(''); }}>Save note</B></div>
        </Fold>
        <Fold title="History" count={c.log.length}>
          {[...c.log].reverse().map((l, k) => <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13.5 }}><span>{l.t}</span><span style={cellMuted}>{fd(l.d)}</span></div>)}
        </Fold>
      </div>
    </Shell>
  );
}

function ScoreFold({ x }: { x: ReturnType<typeof score> }) {
  const [open, setOpen] = useState(false);
  const tint = x.n == null ? 'var(--line)' : x.band === 'c' ? 'var(--ink-3)' : 'var(--accent)';
  return (
    <div style={{ borderBottom: '1px solid var(--line)', paddingBottom: open ? 14 : 0 }}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 14, minHeight: 76, border: 'none', background: 'none', font: 'inherit', color: 'var(--ink)', cursor: 'pointer', padding: 0, textAlign: 'left' }}>
        <span style={{ width: 58, height: 58, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 18, fontWeight: 600, flexShrink: 0, background: `radial-gradient(closest-side, var(--surface) 80%, transparent 81%), conic-gradient(${tint} ${x.n ?? 0}%, var(--line) 0)` }}>{x.n ?? '–'}</span>
        <span style={{ lineHeight: 1.4 }}><b style={{ fontWeight: 500 }}>ATS score</b><span style={{ display: 'block', fontSize: 13, color: 'var(--ink-3)' }}>{BAND_NAME[x.band]}</span></span>
        <span aria-hidden style={{ marginLeft: 'auto', color: 'var(--ink-3)', transform: open ? 'rotate(180deg)' : undefined }}>⌄</span>
      </button>
      {open && (
        <div style={{ ...col, gap: 12 }}>
          {x.parts.map((y) => (
            <div key={y.k} style={{ fontSize: 13.5, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>{FACT_NAME[y.k]}<span style={{ color: 'var(--ink-3)', textAlign: 'right' }}>{y.g}</span></div>
              {y.v != null && <span style={{ height: 6, borderRadius: 6, background: `linear-gradient(var(--accent), var(--accent)) 0/${Math.round(y.v * 100)}% 100% no-repeat var(--line)` }} />}
              {y.t && <span style={{ ...hint, fontSize: 12.5 }}>{y.t}</span>}
            </div>
          ))}
          <InfoTip label="How the score works" text="Anyone who misses a must-have question scores below 50. Details a candidate has not given are left out of their score. What counts, and how much, is set in Setup › Hiring." />
        </div>
      )}
    </div>
  );
}

// —— Forms ——————————————————————————————————————————————————————————————

function Schedule({ c, o, data, again }: P & { again: boolean }) {
  const li = lastIv(c);
  const r0 = again && li ? { n: li.r, who: li.who } : nextRound(c, o);
  const names = [...new Set([...(o?.rounds.map((r) => r.who) ?? []), o?.mgr ?? '', ...data.people.map((p) => p.name)].filter(Boolean))];
  const [round, setRound] = useState(r0.n);
  const [who, setWho] = useState(r0.who || names[0] || '');
  const [d, setD] = useState(again && li && li.d > today() ? li.d : workDay(1));
  const [pick, setPick] = useState<'hr' | 'cand'>('hr');
  const [mode, setMode] = useState<string>(MODES[0]);
  const free = useMemo(() => freeTimes(again ? li!.who : who, d, data.candidates, again ? li : undefined), [again, li, who, d, data.candidates]);
  const [times, setTimes] = useState<string[]>([]);
  const [err, setErr] = useState('');
  useEffect(() => { setTimes(pick === 'cand' ? free.slice(0, 3) : free.includes(li?.t ?? '') ? [li!.t] : free.slice(0, 1)); }, [free, pick]); // eslint-disable-line react-hooks/exhaustive-deps
  const send = async () => {
    if (!times.length) { setErr('Choose a time'); return; }
    if (again && li) {
      const iv = c.iv.map((i) => (i.id === li.id ? { ...i, d, t: times[0], wait: undefined, slots: undefined } : i));
      if (await change([{ id: c.id, iv, addLog: [`${li.r} set for ${fd(d)}`] }], `Interview time saved for ${li.who}`)) openDrawer('msg', [c.id], 'iv');
      return;
    }
    const i = { id: `i${Date.now().toString(36)}`, r: round, who, d, t: pick === 'cand' ? '' : times[0], mode, fb: null, token: '', ...(pick === 'cand' ? { wait: true, slots: times } : {}) } as Interview;
    if (await change([{ id: c.id, iv: [...c.iv, i], stage: 'iv', addLog: [pick === 'cand' ? `${round}: times shared with the candidate` : `${round} scheduled with ${who}`] }], pick === 'cand' ? 'Times are ready to share' : `${round} scheduled with ${who}`)) openDrawer('msg', [c.id], pick === 'cand' ? 'slot' : 'iv');
  };
  return (
    <Shell title={again ? 'Set the interview time' : 'Schedule interview'} onClose={closeDrawer} foot={<><B onClick={back(c.id)}>Back</B><B kind="primary" onClick={() => void send()}>{again ? 'Save' : 'Schedule'}</B></>}>
      {again && li ? <div style={cellMuted}>{c.name} · {li.r} with {li.who}</div> : (
        <>
          <Field label="Round"><Choose value={round} onChange={(v) => { setRound(v); const r = o?.rounds.find((x) => x.n === v); if (r?.who) setWho(r.who); }} options={[...new Set([...(o?.rounds.map((r) => r.n) ?? []), round])]} /></Field>
          <Field label="Interviewer"><Choose value={who} onChange={setWho} options={names} /></Field>
          <div style={{ ...col, gap: 6 }}><span style={{ fontSize: 11.5, color: 'var(--ink-2)' }}>Who picks the time?</span><Chips options={[['hr', 'I will'], ['cand', 'The candidate']]} value={[pick]} onChange={(v) => setPick(v[0] as 'hr' | 'cand')} /></div>
        </>
      )}
      <Field label="Date"><Text type="date" value={d} min={today()} onChange={setD} /></Field>
      <div style={{ ...col, gap: 6 }}>
        <span style={{ fontSize: 11.5, color: 'var(--ink-2)', display: 'flex', alignItems: 'center', gap: 6 }}>
          {pick === 'cand' ? 'Times to offer' : 'Time'}
          <InfoTip label="About these times" text={`Working hours on this day that ${first(again && li ? li.who : who)} has no other interview at. Calendars are not connected yet, so please check the time with them.`} />
        </span>
        {free.length ? <Chips options={free.map((t) => [t, ft(t)] as [string, string])} value={times} many={pick === 'cand'} onChange={(v) => { setTimes(v); setErr(''); }} /> : <span style={cellMuted}>No free time on this day. Try another date.</span>}
        {err && <span style={errText}>{err}</span>}
      </div>
      {!again && <Field label="Where"><Choose value={mode} onChange={setMode} options={[...MODES]} /></Field>}
    </Shell>
  );
}

function Feedback({ c, o }: P) {
  const i = c.iv.find((x) => !x.fb);
  const [s, setS] = useState<Record<string, string>>({});
  const [v, setV] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const speak = useDictation((t) => setNote((n) => (n ? `${n} ${t}` : t)));
  if (!i) return null;
  const save = async () => {
    if (!v) { setErr('Please choose one'); return; }
    const iv = c.iv.map((x) => (x.id === i.id ? { ...x, fb: { v, note: note.trim(), s }, wait: undefined } : x));
    await change([{ id: c.id, iv, addLog: [`${i.r} feedback: ${v}`] }], 'Feedback saved');
    openDrawer('cand', [c.id]);
  };
  return (
    <Shell title="Interview feedback" onClose={closeDrawer} foot={<><B onClick={back(c.id)}>Back</B><B kind="primary" onClick={() => void save()}>Save feedback</B></>}>
      <div style={cellMuted}>{c.name} · {i.r} with {i.who}</div>
      <span style={{ fontSize: 13 }}>Rate each skill, 1 is low and 5 is high</span>
      {(o?.skills ?? []).map((k) => <div key={k} style={{ ...col, gap: 6 }}><span style={{ fontSize: 13, fontWeight: 500 }}>{k}</span><Chips options={['1', '2', '3', '4', '5']} value={s[k] ? [s[k]] : []} onChange={(x) => setS({ ...s, [k]: x[0] })} /></div>)}
      <div style={{ ...col, gap: 6 }}><span style={{ fontSize: 13, fontWeight: 500 }}>Should we go ahead?</span><Chips options={[...VERDICTS]} value={v ? [v] : []} onChange={(x) => { setV(x[0]); setErr(''); }} />{err && <span style={errText}>{err}</span>}</div>
      <Field label="What stood out"><Area value={note} onChange={setNote} /></Field>
      {speak && <div><B onClick={speak.toggle}>{speak.on ? 'Stop listening' : 'Speak instead'}</B></div>}
    </Shell>
  );
}

function OfferForm({ c, o, data }: P) {
  const f = c.offer;
  const [ctc, setCtc] = useState(String(f?.ctc ?? c.want ?? ''));
  const [doj, setDoj] = useState(f?.doj ?? dayFrom(30));
  const [mgr, setMgr] = useState(f?.mgr ?? o?.mgr ?? '');
  const [prob, setProb] = useState(f?.prob ?? '6 months');
  const [err, setErr] = useState<Record<string, string>>({});
  const save = async () => {
    const e: Record<string, string> = {};
    if (!(Number(ctc) > 0)) e.ctc = 'Enter the yearly CTC';
    if (!doj) e.doj = 'Pick a joining date';
    setErr(e);
    if (Object.keys(e).length) return;
    const ok = await change([{ id: c.id, stage: 'offer', offer: { ctc: Number(ctc), doj, mgr, prob, d: today() }, addLog: [f ? 'Offer changed' : 'Offer created'] }], f ? 'Offer changed' : 'Offer is ready');
    if (ok) openDrawer('msg', [c.id], 'offer');
  };
  return (
    <Shell title={f ? 'Change offer' : 'Create offer'} onClose={closeDrawer} foot={<><B onClick={back(c.id)}>Back</B><B kind="primary" onClick={() => void save()}>{f ? 'Save offer' : 'Create offer'}</B></>}>
      <div style={cellMuted}>{c.name} · {o?.title}</div>
      <Field label={`Yearly CTC, in ₹ lakh${o?.max ? ` (budget ${o.min || 0} to ${o.max})` : ''}`} error={err.ctc}><Text type="number" step="0.1" min="0" inputMode="decimal" value={ctc} onChange={setCtc} /></Field>
      <Field label="Joining date" error={err.doj}><Text type="date" min={today()} value={doj} onChange={setDoj} /></Field>
      <Field label="Reports to"><Choose value={mgr} onChange={setMgr} options={[...new Set([mgr, ...data.people.map((p) => p.name)].filter(Boolean))]} /></Field>
      <Field label="Probation"><Choose value={prob} onChange={setProb} options={['3 months', '6 months']} /></Field>
    </Shell>
  );
}

function NotAFit({ cs }: P) {
  const [why, setWhy] = useState('');
  const [err, setErr] = useState('');
  const ok = async () => {
    if (!why) { setErr('Please choose a reason'); return; }
    const done = await change(cs.map((c) => ({ id: c.id, stage: 'no' as Stage, was: c.stage === 'no' ? c.was : c.stage, why, noAt: today(), addLog: [`Marked not a fit: ${why}`] })), cs.length > 1 ? `${num(cs.length)} marked not a fit` : `${cs[0].name} marked not a fit`);
    if (!done) return;
    if (why !== WHY[5]) openDrawer('msg', cs.map((c) => c.id), 'no'); else closeDrawer();
  };
  return (
    <Shell title={cs.length > 1 ? `Mark ${num(cs.length)} as not a fit` : 'Mark as not a fit'} onClose={closeDrawer} foot={<>{backBtn(cs.map((c) => c.id))}<B kind="primary" onClick={() => void ok()}>Confirm</B></>}>
      <span style={{ fontSize: 13, fontWeight: 500 }}>Reason</span>
      <Chips options={[...WHY]} value={why ? [why] : []} onChange={(v) => { setWhy(v[0]); setErr(''); }} />
      {err && <span style={errText}>{err}</span>}
    </Shell>
  );
}

function TestForm({ cs, o }: P) {
  const t = o?.test ?? { n: 'Skill test', b: '', days: 3 };
  const [n, setN] = useState(t.n);
  const [b, setB] = useState(t.b);
  const [by, setBy] = useState(workDay(t.days || 3));
  const [err, setErr] = useState<Record<string, string>>({});
  const send = async () => {
    const e: Record<string, string> = {};
    if (!n.trim()) e.n = 'Name the test';
    if (!b.trim()) e.b = 'Write what to do';
    if (!by) e.by = 'Pick a date';
    setErr(e);
    if (Object.keys(e).length) return;
    const test = { n: n.trim(), b: b.trim(), d: today(), by, token: '' };
    const done = await change(cs.map((c) => ({ id: c.id, test: { ...test }, stage: 'test' as Stage, addLog: [`Test ready: ${test.n}`] })), cs.length > 1 ? `Test is ready for ${num(cs.length)}` : 'Test is ready');
    if (done) openDrawer('msg', cs.map((c) => c.id), 'test');
  };
  return (
    <Shell title={cs.length > 1 ? `Send test to ${num(cs.length)}` : 'Send test'} onClose={closeDrawer} foot={<>{backBtn(cs.map((c) => c.id))}<B kind="primary" onClick={() => void send()}>Send test</B></>}>
      <Field label="Test" error={err.n}><Text value={n} onChange={setN} /></Field>
      <Field label="What to do" error={err.b}><Area value={b} onChange={setB} rows={5} /></Field>
      <Field label="Finish by" error={err.by}><Text type="date" min={today()} value={by} onChange={setBy} /></Field>
    </Shell>
  );
}

function MarkForm({ c }: P) {
  const t = c.test!;
  const [m, setM] = useState(t.mark != null ? String(t.mark) : '');
  const [note, setNote] = useState(t.note ?? '');
  const [err, setErr] = useState('');
  const save = async () => {
    if (m === '' || !(+m >= 0 && +m <= 100)) { setErr('Enter a number from 0 to 100'); return; }
    await change([{ id: c.id, test: { ...t, mark: Math.round(+m), note: note.trim() }, addLog: [`${t.n} marked ${Math.round(+m)} of 100`] }], 'Marks saved');
    openDrawer('cand', [c.id]);
  };
  return (
    <Shell title="Check test" onClose={closeDrawer} foot={<><B onClick={back(c.id)}>Back</B><B kind="primary" onClick={() => void save()}>Save marks</B></>}>
      <Kv rows={[['Candidate', c.name], ['Test', t.n], ['Sent in', `${t.file ?? 'Link'}, ${fd(t.got)}`]]} />
      <Field label="Marks out of 100" error={err}><Text type="number" min="0" max="100" inputMode="numeric" value={m} onChange={setM} /></Field>
      <Field label="What stood out (optional)"><Area value={note} onChange={setNote} /></Field>
    </Shell>
  );
}

function TalkForm({ c }: P) {
  const [ch, setCh] = useState<string>(TALK_WAYS[0]);
  const [d, setD] = useState(today());
  const [t, setT] = useState('');
  const [err, setErr] = useState('');
  const speak = useDictation((x) => setT((n) => (n ? `${n} ${x}` : x)));
  const save = async () => {
    if (!t.trim()) { setErr('Write what was said'); return; }
    await change([{ id: c.id, talks: [...c.talks, { ch, d, t: t.trim() }], addLog: ['Conversation added'] }], 'Conversation saved');
    openDrawer('cand', [c.id]);
  };
  return (
    <Shell title="Add a conversation" onClose={closeDrawer} foot={<><B onClick={back(c.id)}>Back</B><B kind="primary" onClick={() => void save()}>Save</B></>}>
      <Field label="How did you talk?"><Choose value={ch} onChange={setCh} options={[...TALK_WAYS]} /></Field>
      <Field label="Date"><Text type="date" max={today()} value={d} onChange={setD} /></Field>
      <Field label="What was said" error={err}><Area value={t} onChange={setT} rows={6} /></Field>
      {speak && <div><B onClick={speak.toggle}>{speak.on ? 'Stop listening' : 'Speak instead'}</B></div>}
    </Shell>
  );
}

const MESSAGE_NAME = Object.fromEntries(MESSAGES) as Record<MessageKind, string>;
/** A message is prepared here; Send opens it in WhatsApp or email, and it is kept with the candidate. */
function MessageForm({ cs, o, data, k }: P & { k: MessageKind }) {
  const one = cs.length === 1 ? cs[0] : null;
  const origin = window.location.origin;
  const extra = (c: Candidate) => (k === 'offer' && c.offer ? `\n\nYearly CTC: ${lakh(c.offer.ctc)}\nJoining date: ${fd(c.offer.doj)}\nReports to: ${c.offer.mgr}\nProbation: ${c.offer.prob}` : '');
  const tpl = data.settings.tpl[k];
  const [t, setT] = useState(one ? fill(tpl, messageWords(one, o, data.company, origin)) + extra(one) : tpl);
  const wa = !!one?.phone && k !== 'offer';
  const [ch, setCh] = useState<'WhatsApp' | 'Email'>(wa ? 'WhatsApp' : 'Email');
  const emails = cs.map((c) => c.email).filter(Boolean);
  const subject = `${o?.title ?? 'Your application'} at ${data.company}`;
  const send = async () => {
    const text = t.trim();
    if (!text) return;
    if (one) {
      const url = ch === 'WhatsApp' ? `https://wa.me/91${one.phone}?text=${encodeURIComponent(text)}` : `mailto:${encodeURIComponent(one.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
      window.open(url, '_blank', 'noopener');
    } else if (emails.length) {
      const generic = fill(text, { name: 'there' });
      const url = `mailto:?bcc=${encodeURIComponent(emails.join(','))}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(generic)}`;
      if (url.length < 1900) window.open(url, '_blank', 'noopener');
      else { try { await navigator.clipboard.writeText(`${emails.join(', ')}\n\n${generic}`); notify('Addresses and message copied. Paste them into your email'); } catch { notify('Too many addresses to open in email', undefined, true); } }
    }
    const ok = await change(cs.map((c) => ({
      id: c.id, msgs: [...c.msgs, { k, ch, t: one ? text : fill(text, messageWords(c, o, data.company, origin)) + extra(c), d: today() }],
      ...(k === 'offer' && c.offer ? { offer: { ...c.offer, sent: true } } : {}), addLog: [`Message sent on ${ch}`],
    })), 'Message saved', false);
    if (ok) { if (one) openDrawer('cand', [one.id]); else closeDrawer(); }
  };
  return (
    <Shell title={one ? `Tell ${first(one.name)}` : `Tell ${num(cs.length)} candidates`} onClose={closeDrawer}
      foot={<><B onClick={() => (one ? openDrawer('cand', [one.id]) : closeDrawer())}>Not now</B><B kind="primary" onClick={() => void send()}>{ch === 'WhatsApp' ? 'Open in WhatsApp' : 'Open in email'}</B></>}>
      <span style={cardNote}>{MESSAGE_NAME[k]}</span>
      <div style={{ ...col, gap: 6 }}>
        <span style={{ fontSize: 11.5, color: 'var(--ink-2)', display: 'flex', gap: 6, alignItems: 'center' }}>Send on <InfoTip label="How messages go" text="Sowaka opens the message in WhatsApp or your email, ready to send, and keeps a copy under Conversations." /></span>
        <Chips options={(wa ? ['WhatsApp', 'Email'] : ['Email']) as ('WhatsApp' | 'Email')[]} value={[ch]} onChange={(v) => setCh(v[0])} />
      </div>
      <Field label="Message"><Area value={t} onChange={setT} rows={8} /></Field>
    </Shell>
  );
}

function EditForm({ c, data }: P) {
  const [v, setV] = useState({ name: c.name, phone: c.phone, email: c.email, exp: c.exp ?? '', notice: c.notice, cur: c.cur ?? '', want: c.want ?? '', city: c.city, sk: (c.sk ?? []).join(', ') });
  const [err, setErr] = useState<Record<string, string>>({});
  const s = (k: keyof typeof v) => (x: string) => setV({ ...v, [k]: k === 'phone' ? x.replace(/\D/g, '').slice(0, 10) : x });
  const save = async () => {
    const e: Record<string, string> = {};
    if (v.name.trim().length < 2) e.name = 'Enter the full name';
    if (v.phone && !/^[6-9]\d{9}$/.test(v.phone)) e.phone = 'Enter a 10-digit mobile number';
    if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.email)) e.email = 'Enter a valid email address';
    setErr(e);
    if (Object.keys(e).length) return;
    const known = [...new Set([...data.openings.flatMap((o) => o.need)])];
    const sk = v.sk.split(',').map((x) => x.trim()).filter(Boolean).map((x) => known.find((k) => k.toLowerCase() === x.toLowerCase()) ?? x);
    const n = (x: string | number) => (x === '' ? null : Number(x));
    const patch: CandidateChange = { id: c.id, name: v.name.trim(), phone: v.phone, email: v.email.trim(), exp: n(v.exp), notice: v.notice, cur: n(v.cur), want: n(v.want), city: v.city.trim(), sk: sk.length || c.sk ? sk : null, addLog: ['Details edited'] };
    await change([patch], 'Details saved');
    openDrawer('cand', [c.id]);
  };
  return (
    <Shell title="Edit details" onClose={closeDrawer} foot={<><B onClick={back(c.id)}>Back</B><B kind="primary" onClick={() => void save()}>Save</B></>}>
      <Field label="Full name" error={err.name}><Text value={v.name} onChange={s('name')} /></Field>
      <Field label="Phone number" error={err.phone}><Text inputMode="numeric" maxLength={10} value={v.phone} onChange={s('phone')} /></Field>
      <Field label="Email address" error={err.email}><Text type="email" value={v.email} onChange={s('email')} /></Field>
      <div style={row}><Field label="Experience, years"><Text type="number" min="0" step="0.5" inputMode="decimal" value={v.exp} onChange={s('exp')} /></Field><Field label="Notice period"><Choose value={v.notice} onChange={s('notice')} options={[['', 'Not given'], ...NOTICE.map((x) => [x, x] as [string, string])]} /></Field></div>
      <div style={row}><Field label="Current CTC, ₹ lakh"><Text type="number" min="0" step="0.1" inputMode="decimal" value={v.cur} onChange={s('cur')} /></Field><Field label="Expected CTC, ₹ lakh"><Text type="number" min="0" step="0.1" inputMode="decimal" value={v.want} onChange={s('want')} /></Field></div>
      <Field label="City"><Text value={v.city} onChange={s('city')} /></Field>
      <Field label="Skills, separated by commas"><Text value={v.sk} onChange={s('sk')} /></Field>
    </Shell>
  );
}

