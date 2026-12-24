// The pages candidates open, with no sign-in (behind companies.features.hiring):
//   /careers               the company's open roles      (<company>.getsowaka.com, or ?c=<company>)
//   /careers/:opening      one role and its apply form   (?from=naukri marks where the link was posted)
//   /interview/:token      pick a time for an interview
//   /hiring-test/:token    hand in a test
// Drawn with the dashboard's own tokens, sized for a phone, like the Applied candidates form.
import { useEffect, useState } from 'react';
import type { CSSProperties, FormEvent, InputHTMLAttributes, ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { SOWAKA_MARK, brandOf } from '../dashboard/brand';
import { CARD } from '../dashboard/ds';
import { NOTICE } from '../../../backend/src/shared/hiring';
import { PublicError, getApplyPage, getCareers, getInterviewPage, getTestPage, pickInterviewTime, sendApplication, sendTestWork } from '../services/hiring';
import type { ApplyPage, CareersPage, InterviewPage, TestPage } from '../services/hiring';
import { fd, ft } from '../dashboard/views/hiring/logic';
import { fileText, parseResume, readable } from '../dashboard/views/hiring/resumes';

const PRODUCT_DOMAIN = 'getsowaka.com';
const SHARED = new Set(['www', 'join', 'go', 'app', 'api', 'care', 'admin', 'livetv']);
function companyFromAddress(): string {
  const named = (new URLSearchParams(window.location.search).get('c') ?? '').trim().toLowerCase();
  if (named) return named;
  const host = window.location.hostname.toLowerCase();
  if (!host.endsWith(`.${PRODUCT_DOMAIN}`)) return '';
  const label = host.slice(0, -(PRODUCT_DOMAIN.length + 1));
  return SHARED.has(label) ? '' : label;
}
const keepC = () => { const c = new URLSearchParams(window.location.search).get('c'); return c ? `?c=${encodeURIComponent(c)}` : ''; };

const field: CSSProperties = { height: 48, width: '100%', border: '1px solid var(--line-2)', borderRadius: 12, background: 'var(--surface)', padding: '0 14px', fontSize: 16, lineHeight: 1.5, color: 'var(--ink)', outline: 'none', fontFamily: 'inherit' };
const label: CSSProperties = { fontSize: 13, fontWeight: 500, color: 'var(--ink)' };
const group: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 16 };
const errorText: CSSProperties = { fontSize: 12.5, color: 'var(--bad)' };
const heading: CSSProperties = { fontSize: 'clamp(22px, 4vw, 26px)', fontWeight: 600, lineHeight: 1.2, letterSpacing: '-.02em', margin: '0 0 8px', textWrap: 'balance' };
const sub: CSSProperties = { fontSize: 14, color: 'var(--ink-2)', margin: '0 0 24px', lineHeight: 1.5 };
const primary: CSSProperties = { width: '100%', height: 48, border: 'none', borderRadius: 999, background: 'var(--accent)', color: 'var(--on-accent, #fff)', fontSize: 15, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' };
const quiet: CSSProperties = { height: 40, padding: '0 16px', borderRadius: 999, border: '1px solid var(--line-2)', background: 'var(--surface)', color: 'var(--ink)', fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' };
const pill = (on: boolean): CSSProperties => ({ ...quiet, height: 42, borderColor: on ? 'var(--accent)' : 'var(--line-2)', background: on ? 'var(--accent-soft)' : 'var(--surface)', color: on ? 'var(--accent-ink)' : 'var(--ink)' });

type Load<T> = { state: 'loading' } | { state: 'ready'; data: T } | { state: 'gone'; message: string } | { state: 'error' };
function useLoad<T>(fn: () => Promise<T>, deps: unknown[]): [Load<T>, () => void, (d: T) => void] {
  const [s, setS] = useState<Load<T>>({ state: 'loading' });
  const run = () => {
    setS({ state: 'loading' });
    fn().then((data) => setS({ state: 'ready', data })).catch((e: unknown) => setS(e instanceof PublicError && e.status >= 400 && e.status < 500 ? { state: 'gone', message: e.message } : { state: 'error' }));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(run, deps);
  return [s, run, (data) => setS({ state: 'ready', data })];
}

function Shell<T extends { company: string }>({ load, retry, title, children, wide }: { load: Load<T>; retry: () => void; title: string; children: (d: T) => ReactNode; wide?: boolean }) {
  const company = companyFromAddress();
  const name = load.state === 'ready' ? load.data.company : '';
  useEffect(() => { document.title = name ? `${title} · ${name}` : title; }, [name, title]);
  const icon = brandOf(company)?.icon ?? SOWAKA_MARK;
  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '0 16px 40px' }}>
      <main style={{ ...CARD, width: `min(${wide ? 640 : 520}px, 100%)`, marginTop: 'clamp(24px, 6vh, 64px)', padding: '30px clamp(20px, 5vw, 36px) 28px' }}>
        {load.state === 'loading' && (
          <div className="sk-delay" role="status" aria-busy="true" aria-label="Loading" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <span className="sk" style={{ width: 160, height: 40, borderRadius: 12 }} />
            <span className="sk" style={{ width: '70%', height: 26, borderRadius: 8 }} />
            {[0, 1, 2].map((i) => <span key={i} className="sk" style={{ width: '100%', height: 48, borderRadius: 12 }} />)}
          </div>
        )}
        {load.state === 'gone' && <div style={{ textAlign: 'center', padding: '18px 0' }}><h1 style={heading}>{load.message || 'This page is not available'}</h1><p style={{ ...sub, margin: 0 }}>Please check the link and open it again.</p></div>}
        {load.state === 'error' && (
          <div role="alert" style={{ textAlign: 'center', padding: '18px 0' }}>
            <h1 style={heading}>This page could not be loaded</h1>
            <p style={sub}>Check your connection and try again.</p>
            <button type="button" onClick={retry} className="ds-btn" style={quiet}>Try again</button>
          </div>
        )}
        {load.state === 'ready' && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 15, fontWeight: 600, marginBottom: 26 }}>
              <img src={icon} alt="" width={40} height={40} style={{ width: 40, height: 40, borderRadius: 12, objectFit: 'cover', flexShrink: 0 }} />
              {load.data.company}
            </div>
            {children(load.data)}
          </>
        )}
      </main>
      <div style={{ marginTop: 22, fontSize: 12, color: 'var(--ink-3)', display: 'flex', alignItems: 'center', gap: 6 }}>
        Powered by <img src="/brand/sowaka-wordmark.png" alt="Sowaka" height={18} style={{ height: 18, width: 'auto', borderRadius: 4, display: 'block' }} />
      </div>
    </div>
  );
}

const Done = ({ title, text, children }: { title: string; text: string; children?: ReactNode }) => (
  <div style={{ textAlign: 'center', padding: '10px 0' }}>
    <div style={{ width: 64, height: 64, borderRadius: '50%', background: 'var(--ok-bg)', color: 'var(--ok)', display: 'grid', placeItems: 'center', margin: '0 auto 18px' }}>
      <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m5 12 5 5 9-10" /></svg>
    </div>
    <h1 style={heading}>{title}</h1>
    <p style={{ ...sub, marginBottom: children ? 24 : 0 }}>{text}</p>
    {children}
  </div>
);

export function Careers() {
  const company = companyFromAddress();
  const [load, retry] = useLoad<CareersPage>(() => (company ? getCareers(company) : Promise.reject(new PublicError(404, 'This page is not available'))), [company]);
  return (
    <Shell load={load} retry={retry} title="Careers" wide>
      {(d) => (
        <>
          <h1 style={heading}>Open roles</h1>
          <p style={sub}>{d.openings.length ? `${d.openings.length} ${d.openings.length === 1 ? 'role' : 'roles'} open right now.` : 'There are no open roles right now. Please check again later.'}</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {d.openings.map((o) => (
              <Link key={o.id} to={`/careers/${o.id}${keepC()}`} className="dc-row" style={{ display: 'block', border: '1px solid var(--line-2)', borderRadius: 16, padding: '14px 16px', textDecoration: 'none', color: 'var(--ink)' }}>
                <div style={{ fontSize: 16, fontWeight: 600 }}>{o.title}</div>
                <div style={{ fontSize: 13, color: 'var(--ink-2)', marginTop: 4 }}>{[o.dept, o.loc, o.type].filter(Boolean).join(' · ')}</div>
              </Link>
            ))}
          </div>
        </>
      )}
    </Shell>
  );
}

type Errs = Record<string, string>;
export function CareersApply() {
  const { opening = '' } = useParams();
  const company = companyFromAddress();
  const [load, retry] = useLoad<ApplyPage>(() => (company ? getApplyPage(company, opening) : Promise.reject(new PublicError(404, 'This page is not available'))), [company, opening]);
  return <Shell load={load} retry={retry} title="Apply">{(d) => (d.closed || !d.opening ? <div style={{ textAlign: 'center', padding: '10px 0' }}><h1 style={heading}>This role is closed</h1><p style={sub}>Thank you for your interest.</p><Link to={`/careers${keepC()}`} style={{ ...quiet, display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>See open roles</Link></div> : <ApplyForm company={company} page={d} />)}</Shell>;
}

function ApplyForm({ company, page }: { company: string; page: ApplyPage }) {
  const o = page.opening!;
  const source = (new URLSearchParams(window.location.search).get('from') ?? '').trim().toLowerCase().slice(0, 20);
  const asks = (k: string) => o.ask.includes(k as (typeof o.ask)[number]);
  const [v, setV] = useState<Record<string, string>>({});
  const [ans, setAns] = useState<Record<string, string>>({});
  const [file, setFile] = useState<File | null>(null);
  const [sk, setSk] = useState<string[] | null>(null);
  const [reading, setReading] = useState(false);
  const [jd, setJd] = useState(false);
  const [err, setErr] = useState<Errs>({});
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [thanks, setThanks] = useState<string | null>(null);
  const set = (k: string) => (x: string) => setV((d) => ({ ...d, [k]: x }));
  const pick = async (f: File | null) => {
    setFile(f); setSk(null);
    if (!f) return;
    if (!/\.(pdf|docx?|txt)$/i.test(f.name)) { setErr((e) => ({ ...e, resume: 'Add a PDF or Word file' })); return; }
    setErr((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== 'resume')));
    if (!readable(f.name)) return;
    setReading(true);
    try {
      const r = parseResume(await fileText(f), f.name, o.need, []);
      setSk(r.sk);
      // Fill only what is still empty: what they typed stays.
      setV((d) => ({
        ...d,
        name: d.name || r.name, email: d.email || r.email, phone: d.phone || r.phone.replace(/\D/g, '').slice(-10),
        ...(asks('exp') && !d.exp && r.exp != null ? { exp: String(r.exp) } : {}),
        ...(asks('city') && !d.city && r.city ? { city: r.city } : {}),
      }));
    } catch { /* A file we cannot read is still sent; HR reads it. */ }
    setReading(false);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const n = (v.name ?? '').trim(), p = (v.phone ?? '').trim(), m = (v.email ?? '').trim();
    const f: Errs = {};
    if (n.length < 2) f.name = 'Please enter your full name';
    if (!/^[6-9]\d{9}$/.test(p)) f.phone = 'Enter a 10-digit mobile number';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(m)) f.email = 'Enter a valid email address';
    if (asks('resume') && !file) f.resume = 'Please add your resume';
    o.qs.forEach((q, i) => { if (!ans[q.q]) f[`q${i}`] = 'Please choose one'; });
    setErr(f); setFailure('');
    const first = Object.keys(f)[0];
    if (first) { document.getElementById(`ap-${first}`)?.focus(); return; }
    const body = new FormData();
    body.set('name', n); body.set('phone', p); body.set('email', m); body.set('source', source); body.set('website', v.website ?? '');
    for (const k of ['exp', 'cur', 'want', 'notice', 'city']) if (asks(k) && v[k]) body.set(k, v[k]);
    body.set('ans', JSON.stringify(ans));
    if (file) { body.set('file', file); body.set('sk', JSON.stringify(sk ?? [])); }
    setBusy(true);
    try {
      const r = await sendApplication(company, o.id, body);
      setThanks(r.name); window.scrollTo(0, 0);
    } catch (x) {
      if (x instanceof PublicError && x.errors) setErr(x.errors);
      else setFailure(x instanceof PublicError ? x.message : 'Could not send your application. Check your connection and try again.');
    } finally { setBusy(false); }
  };
  if (thanks !== null) return <Done title={`Thank you${thanks ? `, ${thanks}` : ''}`} text={`We have received your application for ${o.title}. Our hiring team will call or email you soon.`} />;
  const input = (k: string, l: string, extra: Partial<InputHTMLAttributes<HTMLInputElement>> = {}) => (
    <div style={group}>
      <label htmlFor={`ap-${k}`} style={label}>{l}</label>
      <input id={`ap-${k}`} className="ds-inp" style={field} value={v[k] ?? ''} onChange={(e) => set(k)(e.target.value)} aria-invalid={Boolean(err[k])} {...extra} />
      {err[k] && <div style={errorText}>{err[k]}</div>}
    </div>
  );
  return (
    <form onSubmit={submit} noValidate>
      <h1 style={heading}>{o.title}</h1>
      <p style={{ ...sub, marginBottom: 12 }}>{[o.loc, o.type, o.minx ? `${o.minx}+ years` : ''].filter(Boolean).join(' · ')}</p>
      {o.sum && <p style={{ fontSize: 14.5, lineHeight: 1.55, margin: '0 0 12px' }}>{o.sum}</p>}
      {o.need.length > 0 && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>{o.need.map((k) => <span key={k} style={{ fontSize: 12.5, padding: '4px 10px', borderRadius: 999, background: 'var(--surface-2)', color: 'var(--ink-2)' }}>{k}</span>)}</div>}
      {o.jd && (
        <div style={{ marginBottom: 22 }}>
          <button type="button" onClick={() => setJd(!jd)} aria-expanded={jd} style={{ border: 'none', background: 'none', padding: 0, color: 'var(--accent-ink)', fontSize: 13.5, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}>{jd ? 'Hide the job description' : 'Read the job description'}</button>
          {jd && <div style={{ whiteSpace: 'pre-wrap', fontSize: 14, lineHeight: 1.6, color: 'var(--ink-2)', marginTop: 10 }}>{o.jd}</div>}
        </div>
      )}
      {page.notice && <div style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--ink-2)', background: 'var(--surface-2)', borderRadius: 12, padding: '12px 14px', marginBottom: 20, whiteSpace: 'pre-wrap' }}>{page.notice}</div>}
      {asks('resume') && (
        <div style={group}>
          <label htmlFor="ap-resume" style={label}>Resume</label>
          <input id="ap-resume" type="file" accept=".pdf,.doc,.docx,.txt" onChange={(e) => void pick(e.target.files?.[0] ?? null)} style={{ ...field, height: 'auto', padding: '11px 14px', fontSize: 14 }} aria-invalid={Boolean(err.resume)} />
          {reading && <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>Reading your resume…</div>}
          {err.resume && <div style={errorText}>{err.resume}</div>}
        </div>
      )}
      {input('name', 'Full name', { autoComplete: 'name', maxLength: 80 })}
      <div style={group}>
        <label htmlFor="ap-phone" style={label}>Phone number</label>
        <div className="ds-inp" style={{ ...field, padding: 0, display: 'flex', overflow: 'hidden' }}>
          <span style={{ display: 'grid', placeItems: 'center', padding: '0 12px', borderRight: '1px solid var(--line-2)', color: 'var(--ink-2)', fontSize: 15 }}>+91</span>
          <input id="ap-phone" value={v.phone ?? ''} onChange={(e) => set('phone')(e.target.value.replace(/\D/g, '').slice(0, 10))} inputMode="numeric" autoComplete="tel-national" aria-invalid={Boolean(err.phone)}
            style={{ flex: 1, minWidth: 0, border: 'none', outline: 'none', background: 'none', padding: '0 14px', fontSize: 16, color: 'var(--ink)' }} />
        </div>
        {err.phone && <div style={errorText}>{err.phone}</div>}
      </div>
      {input('email', 'Email address', { type: 'email', autoComplete: 'email', maxLength: 120 })}
      {asks('exp') && input('exp', 'Experience, in years', { type: 'number', min: 0, step: 0.5, inputMode: 'decimal' })}
      {asks('cur') && input('cur', 'Current CTC, ₹ lakh a year', { type: 'number', min: 0, step: 0.1, inputMode: 'decimal' })}
      {asks('want') && input('want', 'Expected CTC, ₹ lakh a year', { type: 'number', min: 0, step: 0.1, inputMode: 'decimal' })}
      {asks('notice') && (
        <div style={group}>
          <span style={label}>Notice period</span>
          <div role="radiogroup" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>{NOTICE.map((n) => <button key={n} type="button" role="radio" aria-checked={v.notice === n} onClick={() => set('notice')(n)} style={pill(v.notice === n)}>{n}</button>)}</div>
        </div>
      )}
      {asks('city') && input('city', 'City', { autoComplete: 'address-level2', maxLength: 60 })}
      {o.qs.map((q, i) => (
        <div key={q.q} style={group}>
          <span id={`ap-q${i}-l`} style={label}>{q.q}</span>
          <div id={`ap-q${i}`} tabIndex={-1} role="radiogroup" aria-labelledby={`ap-q${i}-l`} style={{ display: 'flex', gap: 8 }}>
            {['Yes', 'No'].map((a) => <button key={a} type="button" role="radio" aria-checked={ans[q.q] === a} onClick={() => setAns({ ...ans, [q.q]: a })} style={{ ...pill(ans[q.q] === a), minWidth: 80 }}>{a}</button>)}
          </div>
          {err[`q${i}`] && <div style={errorText}>{err[`q${i}`]}</div>}
        </div>
      ))}
      <div aria-hidden style={{ position: 'absolute', left: -9999, width: 1, height: 1, overflow: 'hidden' }}>
        <label>Website<input tabIndex={-1} autoComplete="off" value={v.website ?? ''} onChange={(e) => set('website')(e.target.value)} /></label>
      </div>
      {failure && <div role="alert" style={{ ...errorText, marginBottom: 10 }}>{failure}</div>}
      <button type="submit" disabled={busy} className="ds-btn-primary" style={{ ...primary, opacity: busy ? 0.7 : 1 }}>{busy ? 'Sending…' : 'Send application'}</button>
      <p style={{ fontSize: 12, color: 'var(--ink-3)', textAlign: 'center', margin: '14px 0 0' }}>Your details are only shared with the {page.company} hiring team.</p>
    </form>
  );
}

export function InterviewPick() {
  const { token = '' } = useParams();
  const [load, retry, put] = useLoad<InterviewPage>(() => getInterviewPage(token), [token]);
  const [t, setT] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const send = async () => {
    if (!t || busy) return;
    setBusy(true); setFailure('');
    try { put(await pickInterviewTime(token, t)); } catch (x) { setFailure(x instanceof PublicError ? x.message : 'Could not save your time. Check your connection and try again.'); }
    setBusy(false);
  };
  return (
    <Shell load={load} retry={retry} title="Interview">
      {(d) => d.wait ? (
        <>
          <h1 style={heading}>Pick a time, {d.name}</h1>
          <p style={sub}>{d.r} for {d.role}, {d.mode.toLowerCase()}, on {fd(d.d)}.</p>
          <div role="radiogroup" aria-label="Times" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: 8, marginBottom: 20 }}>
            {d.slots.map((s) => <button key={s} type="button" role="radio" aria-checked={t === s} onClick={() => setT(s)} style={pill(t === s)}>{ft(s)}</button>)}
          </div>
          {failure && <div role="alert" style={{ ...errorText, marginBottom: 10 }}>{failure}</div>}
          <button type="button" disabled={!t || busy} onClick={() => void send()} style={{ ...primary, opacity: !t || busy ? 0.6 : 1 }}>{busy ? 'Saving…' : 'Confirm this time'}</button>
        </>
      ) : <Done title={`See you, ${d.name}`} text={`${d.r} for ${d.role} on ${fd(d.d)} at ${ft(d.t)}, ${d.mode.toLowerCase()}. The hiring team will share the details.`} />}
    </Shell>
  );
}

export function TestHandIn() {
  const { token = '' } = useParams();
  const [load, retry, put] = useLoad<TestPage>(() => getTestPage(token), [token]);
  const [file, setFile] = useState<File | null>(null);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!file && !/^https?:\/\/\S+$/i.test(link.trim())) { setFailure('Add a file or a link'); return; }
    const body = new FormData();
    if (file) body.set('file', file); else body.set('link', link.trim());
    setBusy(true); setFailure('');
    try { put(await sendTestWork(token, body)); } catch (x) { setFailure(x instanceof PublicError ? x.message : 'Could not send your work. Check your connection and try again.'); }
    setBusy(false);
  };
  return (
    <Shell load={load} retry={retry} title="Test">
      {(d) => d.got ? <Done title={`Thank you, ${d.name}`} text={`We have your ${d.n.toLowerCase()} for ${d.role}. The hiring team will be in touch.`} /> : (
        <form onSubmit={send} noValidate>
          <h1 style={heading}>{d.n}</h1>
          <p style={{ ...sub, marginBottom: 14 }}>For {d.role}. Please send it by {fd(d.by)}.</p>
          {d.b && <div style={{ whiteSpace: 'pre-wrap', fontSize: 14.5, lineHeight: 1.6, background: 'var(--surface-2)', borderRadius: 12, padding: '12px 14px', marginBottom: 22 }}>{d.b}</div>}
          <div style={group}>
            <label htmlFor="ht-file" style={label}>Your file</label>
            <input id="ht-file" type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} style={{ ...field, height: 'auto', padding: '11px 14px', fontSize: 14 }} />
          </div>
          {!file && (
            <div style={group}>
              <label htmlFor="ht-link" style={label}>Or a link</label>
              <input id="ht-link" className="ds-inp" style={field} value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" inputMode="url" />
            </div>
          )}
          {failure && <div role="alert" style={{ ...errorText, marginBottom: 10 }}>{failure}</div>}
          <button type="submit" disabled={busy} style={{ ...primary, opacity: busy ? 0.7 : 1 }}>{busy ? 'Sending…' : 'Send'}</button>
        </form>
      )}
    </Shell>
  );
}
