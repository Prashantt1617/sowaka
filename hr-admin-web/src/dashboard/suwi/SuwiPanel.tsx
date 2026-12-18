// Ask Suwi: the side panel on every dashboard page. HR asks in plain words;
// the answer shows what Suwi checked, buttons to the records, and any change
// it prepared as a "What will happen" card that only Confirm carries out.
import { isTeamScope } from '../access';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ChangeEvent, CSSProperties, KeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';

const PANEL_WIDTH_KEY = 'sowaka.suwi.width';
const DEFAULT_WIDTH = 420;
const MIN_WIDTH = 360;
/** Wide enough to read tables, never wider than the window leaves room for the page's edge. */
const clampWidth = (w: number) => Math.round(Math.max(MIN_WIDTH, Math.min(w, Math.max(MIN_WIDTH, window.innerWidth - 120))));
import { useStore, type SuwiBulkArea } from '../store';
import type { View } from '../theme';
import { IconClose } from '../icons';
import { ApiError } from '../../services/http';
import { askSuwi, cancelSuwiAction, confirmSuwiAction, downloadSuwiFile, sendSuwiFeedback, undoSuwiAction, type SuwiFeedbackReason, type SuwiAnswer, type SuwiChoice, type SuwiHistoryTurn, type SuwiLink, type SuwiProposal, type SuwiTable } from '../../services/suwi';
import { Markdown } from './markdown';
import { downloadCsv } from '../export';
import { BULK_GUIDES } from './bulkGuide';
import { ATTACH_ACCEPT, AttachError, fileSize, readAttachment, type Attached, type ShownFile } from './attach';
import './suwi.css';

/** Suwi's orb: a glossy copper sphere with colour flowing round it and a soft aura behind. */
export function SuwiOrb({ size = 28 }: { size?: number }) {
  const tier = size <= 22 ? ' sm' : size >= 40 ? ' lg' : '';
  return (
    <span aria-hidden className={`sora-ow${tier}`} style={{ width: size, height: size }}>
      <span className="sora-aura"><b /><b /><b /></span>
      <span className={`sora-orb${tier}`} style={{ width: size, height: size }}><i /></span>
    </span>
  );
}

type Msg = { role: 'user'; text: string; file?: ShownFile } | { role: 'assistant'; answer: SuwiAnswer; error?: boolean } | { role: 'guide'; area: SuwiBulkArea };

/** Prompts that fit the page HR is on. */
const PROMPTS: Partial<Record<View, string[]>> = {
  overview: ['What needs my attention today?', 'Who is absent or on leave today?', 'What is waiting on HR the longest?'],
  leave: ['Which leave requests are waiting the longest?', 'Who is on leave in the next 7 days?', 'How much leave does someone have left?'],
  overtime: ['Which overtime requests are pending?', 'Who claimed overtime more than twice this month?'],
  attendance: ['Who has missed punches this week?', 'Who was late 3 or more times this month?'],
  attendancereport: ['Who was late 3 or more times this month?', 'Who was absent most in September?', 'Which department has the most missed punches?'],
  employees: ['Who joined this month?', 'Who has no reporting manager?', 'How many people are in each department?'],
  peopletasks: ['Who still needs a shift template?', 'What employee details are missing?'],
  shifttypes: ['Who is not on any shift template?', 'Move someone to a different shift'],
  shiftbulk: ['Who is on the Default shift?', 'Put the sales team on the Late Shift'],
  reimbursements: ['Which claims are pending?', 'Which claims are waiting more than 7 days?'],
  orgchart: ['Who reports to whom in Engineering?', 'Who has no manager?'],
};
/** A manager's Suwi sees their own team only: their prompts. */
const MANAGER_PROMPTS = ['Help me write a review for someone in my team', 'Who in my team is absent or on leave today?', 'Who in my team was late 3 or more times this month?'];
const DEFAULT_PROMPTS = ['What needs my attention today?', 'Who was late 3 or more times this month?', 'What can you help with?'];

export function SuwiPanel() {
  const s = useStore();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState('');
  const [partial, setPartial] = useState('');
  const panelRef = useRef<HTMLElement>(null);
  // The panel's width: dragged wider from its left edge (owner, 17 Dec 2026), kept for next time on this browser.
  const [width, setWidth] = useState<number>(() => {
    try { const w = Number(window.localStorage.getItem(PANEL_WIDTH_KEY)); return Number.isFinite(w) && w >= MIN_WIDTH ? w : DEFAULT_WIDTH; } catch { return DEFAULT_WIDTH; }
  });
  const [dragging, setDragging] = useState(false);
  const startDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = panelRef.current?.getBoundingClientRect().width ?? width;
    let next = startW;
    setDragging(true);
    const move = (ev: PointerEvent) => { next = clampWidth(startW + (startX - ev.clientX)); setWidth(next); };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      setDragging(false);
      try { window.localStorage.setItem(PANEL_WIDTH_KEY, String(Math.round(next))); } catch { /* not kept: the width still applies now */ }
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const resetWidth = () => { setWidth(DEFAULT_WIDTH); try { window.localStorage.removeItem(PANEL_WIDTH_KEY); } catch { /* nothing kept */ } };
  const bodyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // The file waiting to go with the next question, and why the last pick was refused.
  const [attached, setAttached] = useState<Attached | null>(null);
  const [attachError, setAttachError] = useState('');
  const [reading, setReading] = useState(false);
  const [zoom, setZoom] = useState<string | null>(null);
  const open = s.suwiOpen;
  const bulk = s.suwiBulk;
  // Bulk assign opened (from a section's tab, or the button here): its guide goes into the thread once.
  useEffect(() => {
    if (!open || !bulk) return;
    setMsgs((m) => (m.some((x) => x.role === 'guide' && x.area === bulk) ? m : [...m, { role: 'guide', area: bulk }]));
  }, [open, bulk]);
  // An example handed over from a Bulk Assign page fills the field.
  const handed = s.suwiDraft;
  useEffect(() => {
    if (!open || handed === null) return;
    setDraft(handed);
    s.setSuwiDraft(null);
    inputRef.current?.focus();
  }, [open, handed]); // eslint-disable-line react-hooks/exhaustive-deps

  // Each time the panel opens: the opening sequence (a colour wash with
  // pulsing dots, the greeting, then the conversation fading up), unless the
  // system asks for less motion. The field takes focus once it is back.
  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!open || !el) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!still) {
      el.classList.remove('intro');
      void el.offsetWidth; // restart the animations even when reopened mid-sequence
      el.classList.add('intro');
    }
    const introT = window.setTimeout(() => el.classList.remove('intro'), 2700);
    const focusT = window.setTimeout(() => inputRef.current?.focus(), still ? 60 : 2400);
    return () => { window.clearTimeout(introT); window.clearTimeout(focusT); };
  }, [open]);
  // The field grows with what is typed, up to the height its style allows, then scrolls (owner, 15 Dec 2026).
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    // Nothing to measure while the panel is closed: the next open or keystroke sets it.
    if (el.scrollHeight > 0) el.style.height = `${el.scrollHeight}px`;
  }, [draft, open]);
  useEffect(() => { bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight, behavior: 'smooth' }); }, [msgs, busy]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') s.setSuwiOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, s]);

  const pickFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAttachError('');
    setReading(true);
    try {
      const next = await readAttachment(file);
      if (attached?.shown.url) URL.revokeObjectURL(attached.shown.url);
      setAttached(next);
      inputRef.current?.focus();
    } catch (err) {
      setAttachError(err instanceof AttachError ? err.message : 'Could not read that file. Try again.');
    } finally {
      setReading(false);
    }
  };
  const dropFile = () => {
    if (attached?.shown.url) URL.revokeObjectURL(attached.shown.url);
    setAttached(null);
    setAttachError('');
  };
  const ask = async (q: string, choice?: SuwiChoice) => {
    const question = q.trim();
    const file = attached;
    if ((!question && !file) || busy || reading) return;
    setDraft('');
    setAttached(null);
    setAttachError('');
    const history: SuwiHistoryTurn[] = msgs.flatMap((m): SuwiHistoryTurn[] => (m.role === 'guide' ? [] : m.role === 'user' ? [{ role: 'user', text: m.text || `(sent ${m.file?.name ?? 'a file'})` }] : m.error ? [] : [{ role: 'assistant', text: m.answer.text }]));
    setMsgs((m) => [...m, { role: 'user', text: question, ...(file ? { file: file.shown } : {}) }]);
    setBusy(true);
    try {
      setChecking('');
      setPartial('');
      const answer = await askSuwi(question, bulk ? `bulk:${bulk}` : s.view, history, file?.send, setChecking, setPartial, choice, { view: s.view, ...(s.viewParam ? { param: s.viewParam } : {}), ...(s.suwiPerson ? { person: s.suwiPerson } : {}) });
      setMsgs((m) => [...m, { role: 'assistant', answer }]);
    } catch (e) {
      const text = e instanceof ApiError ? e.message : 'Suwi could not answer just now. Try again in a moment.';
      setMsgs((m) => [...m, { role: 'assistant', error: true, answer: { text, checked: [], links: [], proposals: [], costUsd: 0 } }]);
    } finally {
      setBusy(false);
      setPartial('');
    }
  };
  // A question handed over from elsewhere (Suwi's notices): ask it as soon as the panel is open.
  const pending = s.suwiAsk;
  useEffect(() => {
    if (!open || !pending || busy) return;
    s.clearSuwiAsk();
    void ask(pending);
  }, [open, pending, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void ask(draft); } };
  const updateProposal = (p: SuwiProposal) => setMsgs((m) => m.map((x) => (x.role === 'assistant' ? { ...x, answer: { ...x.answer, proposals: x.answer.proposals.map((q) => (q.id === p.id ? p : q)) } } : x)));
  const openLink = (l: SuwiLink) => {
    // A file Suwi made (the bills zip): a signed link that downloads straight from storage.
    if (l.url) {
      if (!/^https:\/\//.test(l.url)) return;
      const a = document.createElement('a');
      a.href = l.url; a.rel = 'noopener'; a.target = '_blank';
      document.body.appendChild(a); a.click(); a.remove();
      return;
    }
    if (l.review) {
      // The review page, filled in with what the manager told Suwi. HR reviewing their own reports sees it under
      // their own team on Performance Reviews.
      s.setReviewPrefill(l.review);
      if (!isTeamScope(s.user) && s.user?.id) s.setFbMgrFilter(s.user.id);
      s.setView('feedback' as View);
      return;
    }
    if (l.userId) s.openProfile(l.userId, l.tab);
    // A link with filters opens the page on them (the dates, department, status or person asked about).
    else if (l.view) s.setView(l.view as View, l.param ?? '');
  };
  const prompts = isTeamScope(s.user) ? MANAGER_PROMPTS : PROMPTS[s.view] ?? DEFAULT_PROMPTS;
  const guide = bulk ? BULK_GUIDES[bulk] : null;
  const first = (s.user?.name ?? '').trim().split(/\s+/)[0] || 'there';

  // Always in the page, hidden while closed, so opening and closing can dissolve.
  return (
    <aside ref={panelRef} className={`${open ? 'sora on' : 'sora'}${dragging ? ' sora-dragging' : ''}`} role="dialog" aria-label="Ask Suwi" aria-hidden={!open} inert={!open} style={{ '--sora-w': `${clampWidth(width)}px` } as CSSProperties}>
      <div className="sora-grip" onPointerDown={startDrag} onDoubleClick={resetWidth} role="separator" aria-orientation="vertical" aria-label="Drag to make Suwi wider" title="Drag to resize · double-click to reset" />
      <div className="suwi-veil" aria-hidden><div className="suwi-dots" /></div>
      <div className="suwi-greet" aria-hidden><b>Hi {first}!</b><span>What would you like to know about your people?</span></div>
      <div className="suwi-c">
        <div className="sora-h">
          <SuwiOrb />
          <div style={{ minWidth: 0 }}>
            <h3>Suwi</h3>
            <small>Answers from your company's data · only what you can see</small>
          </div>
          <div className="sora-hx">
            {msgs.length > 0 && <button type="button" onClick={() => { setMsgs([]); s.setSuwiBulk(null); }} title="Start over" className="suwi-btn">Clear</button>}
            <button type="button" onClick={() => s.setSuwiOpen(false)} aria-label="Close" className="suwi-btn icon"><IconClose size={15} stroke="currentColor" /></button>
          </div>
        </div>

        <div ref={bodyRef} className="sora-b scry">
          {msgs.length === 0 && (
            <div className="sora-hello">
              <SuwiOrb size={56} />
              <h4>Hi {first}, I'm Suwi.</h4>
              <p>I look across requests, attendance, people, payroll and claims, and I only act after you confirm.</p>
            </div>
          )}
          {msgs.map((m, i) => (m.role === 'guide' ? (
            <div key={i} className="sm sora-a">
              <SuwiOrb size={20} />
              <div className="sm-col"><BulkGuideCard area={m.area} onPick={(t) => { setDraft(t); inputRef.current?.focus(); }} /></div>
            </div>
          ) : m.role === 'user' ? (
            <div key={i} className="sm me">
              <div className="sm-me-col">
                {m.file?.kind === 'image' && m.file.url && (
                  <button type="button" className="sm-img" onClick={() => setZoom(m.file!.url!)} aria-label={`Open ${m.file.name} full size`}>
                    <img src={m.file.url} alt={m.file.name} />
                  </button>
                )}
                {m.file && (m.file.kind === 'sheet' || !m.file.url) && <FileCard file={m.file} />}
                {m.text && <p>{m.text}</p>}
              </div>
            </div>
          ) : (
            <div key={i} className="sm sora-a">
              <SuwiOrb size={20} />
              <div className="sm-col">
                <div className={m.error ? 'sm-b err' : 'sm-b'}>
                  <Markdown text={m.answer.text} onPerson={(id) => s.openProfile(id)} />
                  {(m.answer.tables ?? []).map((t) => <AnswerTable key={t.title} t={t} onOpen={openLink} />)}
                  {m.answer.links.length > 0 && (
                    <div className="sora-acts">
                      {m.answer.links.map((l) => (l.file ? <FileDownload key={l.label} label={l.label} file={l.file} /> : <button key={l.label} type="button" onClick={() => openLink(l)} className="suwi-btn">{l.label} ›</button>))}
                    </div>
                  )}
                  {SHOW_FEEDBACK && !m.error && m.answer.id && <AnswerFeedback id={m.answer.id} />}
                  {m.answer.checked.length > 0 && (
                    <details className="sora-why">
                      <summary>What I checked</summary>
                      <ul>{m.answer.checked.map((c) => <li key={c}>{c}</li>)}</ul>
                    </details>
                  )}
                </div>
                {m.answer.proposals.map((p) => <ProposalCard key={p.id} p={p} onChange={updateProposal} />)}
                {/* What to ask next: on the latest answer only, so the thread stays clean. */}
                {/* A question Suwi asked: its choices, each sent back with its id. Otherwise the next questions to ask. */}
                {!busy && i === msgs.length - 1 && (m.answer.ask?.choices.length ?? 0) > 0 ? (
                  <div className="sora-next">
                    {m.answer.ask!.choices.map((c) => <button key={c.id} type="button" onClick={() => void ask(c.label, { askId: m.answer.ask!.id, id: c.id })} className="sora-chip">{c.label}</button>)}
                  </div>
                ) : !busy && i === msgs.length - 1 && (m.answer.followUps ?? []).length > 0 && (
                  <div className="sora-next">
                    {m.answer.followUps!.map((f) => <button key={f} type="button" onClick={() => void ask(f)} className="sora-chip">{f}</button>)}
                  </div>
                )}
              </div>
            </div>
          )))}
          {busy && partial && (
            <div className="sm sora-a" aria-live="polite">
              <SuwiOrb size={20} />
              <div className="sm-col"><div className="sm-b"><Markdown text={partial} onPerson={(id) => s.openProfile(id)} /></div></div>
            </div>
          )}
          {busy && !partial && (
            <div className="suwi-typing" role="status">
              <SuwiOrb size={20} />
              <span className="suwi-typing-b"><span className="suwi-typing-d" aria-hidden><span /><span /><span /></span>{checking ? `Checking: ${checking}…` : 'Looking that up…'}</span>
            </div>
          )}
        </div>

        <div className="sora-f">
          {!busy && (
            <div className="sora-chips">
              {!guide && !((msgs[msgs.length - 1] as { answer?: SuwiAnswer } | undefined)?.answer?.followUps?.length) && prompts.map((p) => <button key={p} type="button" onClick={() => void ask(p)} className="sora-chip">{p}</button>)}
              {/* No Bulk assign chip here (24 Nov 2026, HR); it only shows, to switch it off, while a section's Bulk assign has it on. */}
              {bulk && (
                <button type="button" onClick={() => s.setSuwiBulk(null)} aria-pressed className="sora-chip sora-bulk on">Bulk assign · on</button>
              )}
            </div>
          )}
          {attached && (
            <div className="sora-file" role="status">
              {attached.shown.kind === 'image' && attached.shown.url ? <img src={attached.shown.url} alt="" /> : <SheetIcon />}
              <span className="sora-file-t"><b>{attached.shown.name}</b><small>{fileSize(attached.shown.size)}</small></span>
              <button type="button" onClick={dropFile} aria-label={`Remove ${attached.shown.name}`} className="sora-file-x"><IconClose size={13} stroke="currentColor" /></button>
            </div>
          )}
          <div className="sora-in">
            <textarea ref={inputRef} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} rows={1} placeholder={guide ? 'Say what to assign, then who gets it' : 'Ask Suwi about your people…'} aria-label="Ask Suwi" disabled={busy} />
            <input ref={fileRef} type="file" accept={ATTACH_ACCEPT} onChange={(e) => void pickFile(e)} hidden />
            <button type="button" onClick={() => fileRef.current?.click()} disabled={busy || reading} aria-label="Attach an image or Excel file" title="Attach an image or Excel file" className="sora-clip">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m21 11.5-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9" /></svg>
            </button>
            <button type="button" onClick={() => void ask(draft)} disabled={busy || reading || (!draft.trim() && !attached)} aria-label="Send" className="sora-send">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12h14M13 6l6 6-6 6" /></svg>
            </button>
          </div>
          {attachError && <p className="sora-attach-err" role="alert">{attachError}</p>}
          <p className="sora-ft">Suwi never changes anything without your confirmation. Answers can be wrong: check the records it links to.</p>
        </div>
      </div>
      {zoom && (
        <div className="sora-zoom" role="dialog" aria-label="Attached image" onClick={() => setZoom(null)}>
          <img src={zoom} alt="Attached image, full size" />
          <button type="button" onClick={() => setZoom(null)} aria-label="Close" className="suwi-btn icon"><IconClose size={15} stroke="currentColor" /></button>
        </div>
      )}
    </aside>
  );
}

/** A file Suwi made: downloaded right here in the chat, with its progress, then saved by the browser. */
function FileDownload({ label, file }: { label: string; file: NonNullable<SuwiLink['file']> }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const [share, setShare] = useState(0);
  const [error, setError] = useState('');
  const blobRef = useRef<Blob | null>(null);
  const save = (b: Blob) => {
    const url = URL.createObjectURL(b);
    const a = document.createElement('a');
    a.href = url; a.download = file.name;
    document.body.appendChild(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const start = async () => {
    if (state === 'busy') return;
    if (blobRef.current) { save(blobRef.current); return; }
    setState('busy'); setShare(0); setError('');
    try {
      const b = await downloadSuwiFile(file.path, file.size, setShare);
      blobRef.current = b;
      save(b);
      setState('done');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not download that file. Try again.');
      setState('error');
    }
  };
  const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;
  const pct = Math.round(share * 100);
  return (
    <div className="suwi-dl">
      <button type="button" onClick={() => void start()} disabled={state === 'busy'} className="suwi-btn" aria-live="polite">
        {state === 'busy' ? `Downloading ${pct}%…` : state === 'done' ? 'Downloaded ✓ · Save again' : state === 'error' ? 'Try the download again' : `${label} · ${mb(file.size)}`}
      </button>
      {state === 'busy' && (
        <div className="suwi-dl-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Download progress">
          <span style={{ width: `${pct}%` }} />
        </div>
      )}
      {state === 'busy' && <small className="suwi-dl-t">{mb(share * file.size)} of {mb(file.size)}</small>}
      {state === 'done' && <small className="suwi-dl-t">Saved as {file.name}</small>}
      {state === 'error' && <small className="suwi-dl-t err">{error}</small>}
    </div>
  );
}

/** 👍 / 👎 under answers: off for now (30 Nov 2026, owner: "I don't want feedback from users for now"). Suwi still learns from
 * its other signals (can't answers, failed lookups, rephrases, cancelled cards); set true to bring the buttons back. */
const SHOW_FEEDBACK = false;

const REASONS: { key: SuwiFeedbackReason; label: string }[] = [
  { key: 'wrong', label: 'Wrong' }, { key: 'incomplete', label: 'Incomplete' }, { key: 'too_long', label: 'Too long' }, { key: 'cant_do', label: "Couldn't do it" },
];
/** 👍 / 👎 under an answer: what Suwi learns from (the learning loop). A 👎 asks why in one tap. */
function AnswerFeedback({ id }: { id: string }) {
  const [vote, setVote] = useState<'up' | 'down' | null>(null);
  const [why, setWhy] = useState<SuwiFeedbackReason | null>(null);
  const send = (v: 'up' | 'down', r?: SuwiFeedbackReason) => { setVote(v); if (r) setWhy(r); void sendSuwiFeedback(id, v, r).catch(() => undefined); };
  return (
    <div className="sora-fb">
      {vote === null && <>
        <button type="button" className="sora-fb-b" aria-label="Good answer" title="Good answer" onClick={() => send('up')}>👍</button>
        <button type="button" className="sora-fb-b" aria-label="Not helpful" title="Not helpful" onClick={() => send('down')}>👎</button>
      </>}
      {vote === 'up' && <span className="sora-fb-t">Thanks!</span>}
      {vote === 'down' && !why && <>
        <span className="sora-fb-t">What was off?</span>
        {REASONS.map((r) => <button key={r.key} type="button" className="suwi-whyb" onClick={() => send('down', r.key)}>{r.label}</button>)}
      </>}
      {vote === 'down' && why && <span className="sora-fb-t">Thanks, Suwi will learn from this.</span>}
    </div>
  );
}

function SheetIcon() {
  return (
    <span className="sora-sheet" aria-hidden>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6" /><path d="M8 13h8M8 17h8M12 11v8" /></svg>
    </span>
  );
}

/** A spreadsheet in the thread: icon, name and size. */
function FileCard({ file }: { file: ShownFile }) {
  return (
    <div className="sm-file">
      <SheetIcon />
      <span className="sora-file-t"><b>{file.name}</b><small>{fileSize(file.size)}</small></span>
    </div>
  );
}

/** Bulk assign's opening message: who it is for, how to type it, examples that fill the field. */
function BulkGuideCard({ area, onPick }: { area: SuwiBulkArea; onPick: (text: string) => void }) {
  const g = BULK_GUIDES[area];
  return (
    <div className="sm-b suwi-guide">
      <p>{g.intro}</p>
      <p><b>Who this is for:</b> {g.whoFor}</p>
      <p><b>How to type it:</b> say what to assign, then who gets it.</p>
      <div className="suwi-guide-exs">
        {g.examples.map((e) => <button key={e} type="button" onClick={() => onPick(e)} className="suwi-guide-ex">“{e}”</button>)}
      </div>
      <p><b>Picking employees:</b> {g.picking}</p>
      <p className="suwi-guide-n">{g.cannot}</p>
    </div>
  );
}

/** A bulk card's people: current and new value each, then who was left out and why. */
/** A list from the data, under the answer: the first 8 rows, then all on request, or the same list on its report page. */
function AnswerTable({ t, onOpen }: { t: SuwiTable; onOpen: (l: SuwiLink) => void }) {
  const [all, setAll] = useState(false);
  const rows = all ? t.rows : t.rows.slice(0, 8);
  return (
    <div className="suwi-prev">
      <div className="suwi-prev-h">{t.title}</div>
      <div className="suwi-prev-s">
        <table>
          <thead><tr>{t.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{v}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {/* Owner's note (30 Nov 2026): "show the answer in tables and give an option to see more on the report". */}
        {t.report && (t.report.view || t.report.userId) && (
          <button type="button" className="suwi-whyb" onClick={() => onOpen(t.report!)}>
            {t.rows.length > 8 && !all ? `${t.rows.length - 8} more · ` : ''}See all in {t.report.label.replace(/^(See (all )?in|Open)\s+/i, '')} →
          </button>
        )}
        {t.rows.length > 8 && <button type="button" className="suwi-whyb" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${t.rows.length}`}</button>}
        {/* Every table Suwi shows downloads as it is (24 Nov 2026: "Export November attendance" gives the file); as an
            Excel workbook since 1 Dec 2026 (HR asks for "the excel"), CSV if the spreadsheet library can't load. */}
        <button type="button" className="suwi-whyb" onClick={() => void downloadTable(t)}>Download Excel</button>
      </div>
    </div>
  );
}

/** A Suwi table as an .xlsx file named after its title (the library loads on first use); CSV if it can't load. */
async function downloadTable(t: SuwiTable): Promise<void> {
  const base = t.title.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'suwi-table';
  try {
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.aoa_to_sheet([t.columns, ...t.rows]);
    ws['!cols'] = t.columns.map((c, j) => ({ wch: Math.max(10, Math.min(40, Math.max(c.length, ...t.rows.slice(0, 200).map((r) => String(r[j] ?? '').length)) + 2)) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, (t.title.replace(/[\\/?*[\]:]/g, ' ').trim() || 'Suwi').slice(0, 31));
    XLSX.writeFile(wb, `${base}.xlsx`);
  } catch {
    downloadCsv(`${base}.csv`, t.columns.map((c, j) => ({ header: c, value: (r: (string | number)[]) => r[j] ?? '' })), t.rows);
  }
}

function PreviewTable({ preview }: { preview: NonNullable<SuwiProposal['preview']> }) {
  const [all, setAll] = useState(false);
  const rows = all ? preview.rows : preview.rows.slice(0, 8);
  const changing = preview.rows.filter((r) => r.current !== r.next).length;
  return (
    <div className="suwi-prev">
      <div className="suwi-prev-h">{changing} will change{preview.rows.length - changing ? ` · ${preview.rows.length - changing} already have it` : ''}{preview.skipped.length ? ` · ${preview.skipped.length} couldn't be matched` : ''}</div>
      <div className="suwi-prev-s">
        <table>
          <thead><tr><th>Employee</th><th>{preview.field}: now</th><th>New</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className={r.current === r.next ? 'same' : undefined}><td>{r.name}</td><td>{r.current}</td><td>{r.next}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      {preview.rows.length > 8 && <button type="button" className="suwi-whyb" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${preview.rows.length}`}</button>}
      {preview.skipped.length > 0 && (
        <div className="suwi-prev-k">
          <b>Couldn't match</b>
          <ul>{preview.skipped.map((k, i) => <li key={i}><span>{k.who}</span> — {k.reason}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

/** A prepared change: what will happen, Why?, and the only button that saves it. */
function ProposalCard({ p, onChange }: { p: SuwiProposal; onChange: (p: SuwiProposal) => void }) {
  const s = useStore();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<number | null>(null);
  const run = async (fn: () => Promise<SuwiProposal>) => {
    setBusy(true);
    try { onChange(await fn()); } catch (e) { s.flash(e instanceof ApiError ? e.message : 'Could not do that', 'error'); } finally { setBusy(false); }
  };
  const tone = p.status === 'done' ? 'var(--ok)' : p.status === 'failed' ? 'var(--bad)' : 'var(--suwi-ink)';
  return (
    <div className="suwi-prop">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className="suwi-prop-k" style={{ color: tone }}>{p.status === 'pending' ? 'What will happen' : p.status === 'done' ? 'Done' : p.status === 'undone' ? 'Undone' : p.status === 'failed' ? 'Failed' : p.status}</span>
        <span style={{ flex: 1 }} />
        {p.effectiveFrom && p.status === 'pending' && <span style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>from {p.effectiveFrom}</span>}
      </div>
      <div className="suwi-prop-t">{p.title}</div>
      <div className="suwi-prop-s">{p.summary}</div>
      {p.preview && <PreviewTable preview={p.preview} />}
      {p.status === 'pending' && p.lines.length > 0 && (
        <ul>
          {p.lines.map((l, i) => (
            <li key={i} style={{ color: l.tone === 'warn' ? 'var(--warn)' : 'var(--ink)' }}>
              {l.text}{l.why && <> <button type="button" onClick={() => setWhy(why === i ? null : i)} aria-expanded={why === i} className="suwi-whyb">Why?</button></>}
              {why === i && l.why && <div className="suwi-prop-why">{l.why}</div>}
            </li>
          ))}
        </ul>
      )}
      {p.message && p.status !== 'pending' && <div style={{ color: tone }}>{p.message}</div>}
      {p.status === 'pending' && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 2 }}>
          {p.typeToConfirm && <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={`Type ${p.typeToConfirm} to confirm`} aria-label="Type to confirm" />}
          <button type="button" disabled={busy || (Boolean(p.typeToConfirm) && typed.trim().toLowerCase() !== p.typeToConfirm!.toLowerCase())} onClick={() => void run(() => confirmSuwiAction(p.id, typed))} className="suwi-btn primary">{busy ? 'Working…' : 'Confirm'}</button>
          <button type="button" disabled={busy} onClick={() => void run(async () => { await cancelSuwiAction(p.id); return { ...p, status: 'cancelled' }; })} className="suwi-btn">Cancel</button>
          <span className="sora-cf" style={{ width: '100%', fontSize: 11.5 }}><SuwiOrb size={16} />Prepared by Suwi · you confirm. Recorded in Suwi's activity as "via Suwi".</span>
        </div>
      )}
      {p.status === 'done' && p.undoable && <div><button type="button" disabled={busy} onClick={() => void run(() => undoSuwiAction(p.id))} className="suwi-btn">{busy ? 'Working…' : 'Undo'}</button></div>}
    </div>
  );
}
