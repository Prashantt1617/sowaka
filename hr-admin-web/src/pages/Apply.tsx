// The apply form candidates open from a job post (`<company>.getsowaka.com/apply?from=naukri`):
// name, phone, email and the role, then a thank-you. No sign-in. Which company it is comes from
// the address (or `?c=` when HR previews it from a dashboard open on another address); a company
// without the feature gets "not available". Drawn with the dashboard's own tokens: its card,
// fields, focus ring, primary button, colours and type, sized for a phone.
import { useEffect, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { SOWAKA_MARK, brandOf } from '../dashboard/brand';
import { CARD } from '../dashboard/ds';
import { IconChevronDown } from '../dashboard/icons';
import { ApplyError, getApplyForm, sendApplication } from '../services/applicants';
import type { ApplyForm } from '../services/applicants';

const PRODUCT_DOMAIN = 'getsowaka.com';
/** Addresses on the product domain that are no company's own. */
const SHARED = new Set(['www', 'join', 'go', 'app', 'api', 'care', 'admin', 'livetv']);

function companyFromAddress(): string {
  const params = new URLSearchParams(window.location.search);
  const named = (params.get('c') ?? '').trim().toLowerCase();
  if (named) return named;
  const host = window.location.hostname.toLowerCase();
  if (!host.endsWith(`.${PRODUCT_DOMAIN}`)) return '';
  const label = host.slice(0, -(PRODUCT_DOMAIN.length + 1));
  return SHARED.has(label) ? '' : label;
}

type Errors = Partial<Record<'name' | 'phone' | 'email', string>>;

const field: CSSProperties = {
  height: 48, width: '100%', border: '1px solid var(--line-2)', borderRadius: 12, background: 'var(--surface)',
  padding: '0 14px', fontSize: 16, lineHeight: 1.5, color: 'var(--ink)', outline: 'none',
};
const label: CSSProperties = { fontSize: 13, fontWeight: 500, color: 'var(--ink)' };
const group: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 16 };
const errorText: CSSProperties = { fontSize: 12.5, color: 'var(--bad)' };
const heading: CSSProperties = { fontSize: 'clamp(22px, 4vw, 26px)', fontWeight: 600, lineHeight: 1.2, letterSpacing: '-.02em', margin: '0 0 8px', textWrap: 'balance' };
const sub: CSSProperties = { fontSize: 14, color: 'var(--ink-2)', margin: '0 0 24px', lineHeight: 1.5 };
const submit: CSSProperties = {
  width: '100%', height: 50, border: 'none', borderRadius: 999, background: 'var(--accent-grad)', color: 'var(--on-accent)',
  fontSize: 15, fontWeight: 500, cursor: 'pointer', marginTop: 6, boxShadow: '0 8px 18px -10px var(--accent)',
};

export function Apply() {
  const [company] = useState(companyFromAddress);
  const [params] = useState(() => new URLSearchParams(window.location.search));
  const source = (params.get('from') ?? '').trim().toLowerCase().slice(0, 20);
  const preview = params.get('preview') === '1';
  const [form, setForm] = useState<ApplyForm | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'closed' | 'error'>('loading');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('');
  // Never shown: only a script fills it.
  const [website, setWebsite] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [thanks, setThanks] = useState<string | null>(null);

  const load = () => {
    if (!company) { setState('closed'); return; }
    setState('loading');
    getApplyForm(company)
      .then((f) => { setForm(f); setState('ready'); })
      .catch((e: unknown) => setState(e instanceof ApplyError && e.status === 404 ? 'closed' : 'error'));
  };
  useEffect(load, [company]);
  useEffect(() => { document.title = form ? `Apply · ${form.company}` : 'Apply'; }, [form]);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const n = name.trim(), p = phone.trim(), m = email.trim();
    const found: Errors = {};
    if (n.length < 2) found.name = 'Please enter your full name';
    if (!/^[6-9]\d{9}$/.test(p)) found.phone = 'Enter a 10-digit mobile number';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(m)) found.email = 'Enter a valid email address';
    setErrors(found);
    setFailure('');
    const first = (['name', 'phone', 'email'] as const).find((k) => found[k]);
    if (first) { document.getElementById(`apply-${first}`)?.focus(); return; }
    setBusy(true);
    try {
      await sendApplication({ company, name: n, phone: p, email: m, role, source, website });
      setThanks(n.split(/\s+/)[0]);
      window.scrollTo(0, 0);
    } catch (err) {
      if (err instanceof ApplyError && err.errors) setErrors(err.errors);
      else setFailure(err instanceof ApplyError ? err.message : 'Could not send your application. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };
  const again = () => { setName(''); setPhone(''); setEmail(''); setRole(''); setErrors({}); setFailure(''); setThanks(null); };

  const icon = brandOf(company)?.icon ?? SOWAKA_MARK;
  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '0 16px 40px' }}>
      {preview && (
        <div style={{ alignSelf: 'stretch', margin: '0 -16px', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '10px 16px', fontSize: 12.5, color: 'var(--ink-2)', background: 'var(--surface-2)', borderBottom: '1px solid var(--line)' }}>
          This is what candidates see when they open the link
          <a href="/dashboard" style={{ color: 'var(--accent-ink)', fontWeight: 500, textDecoration: 'none' }}>Back to the dashboard</a>
        </div>
      )}
      <main style={{ ...CARD, width: 'min(520px, 100%)', marginTop: 'clamp(24px, 6vh, 64px)', padding: '30px clamp(20px, 5vw, 36px) 28px' }}>
        {state === 'loading' && (
          <div className="sk-delay" role="status" aria-busy="true" aria-label="Loading" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <span className="sk" style={{ width: 160, height: 40, borderRadius: 12 }} />
            <span className="sk" style={{ width: '70%', height: 26, borderRadius: 8 }} />
            {[0, 1, 2, 3].map((i) => <span key={i} className="sk" style={{ width: '100%', height: 48, borderRadius: 12 }} />)}
          </div>
        )}
        {state === 'closed' && (
          <div style={{ textAlign: 'center', padding: '18px 0' }}>
            <h1 style={heading}>This page is not available</h1>
            <p style={{ ...sub, margin: 0 }}>Please check the link in the job post and open it again.</p>
          </div>
        )}
        {state === 'error' && (
          <div role="alert" style={{ textAlign: 'center', padding: '18px 0' }}>
            <h1 style={heading}>This page could not be loaded</h1>
            <p style={sub}>Check your connection and try again.</p>
            <button type="button" onClick={load} className="ds-btn" style={{ height: 40, padding: '0 18px', borderRadius: 999, border: '1px solid var(--line-2)', background: 'var(--surface)', color: 'var(--ink)', fontSize: 13, fontWeight: 500, cursor: 'pointer' }}>Try again</button>
          </div>
        )}
        {state === 'ready' && form && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 15, fontWeight: 600, marginBottom: 26 }}>
              <img src={icon} alt="" width={40} height={40} style={{ width: 40, height: 40, borderRadius: 12, objectFit: 'cover', flexShrink: 0 }} />
              {form.company}
            </div>
            {thanks === null ? (
              <form onSubmit={onSubmit} noValidate>
                <h1 style={heading}>Apply to work with us</h1>
                <p style={sub}>Share a few details and our hiring team will get in touch with you.</p>
                <div style={group}>
                  <label htmlFor="apply-name" style={label}>Full name</label>
                  <input id="apply-name" className="ds-inp" style={field} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80}
                    aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? 'apply-name-error' : undefined} />
                  {errors.name && <div id="apply-name-error" style={errorText}>{errors.name}</div>}
                </div>
                <div style={group}>
                  <label htmlFor="apply-phone" style={label}>Phone number</label>
                  <div className="ds-inp" style={{ ...field, padding: 0, display: 'flex', overflow: 'hidden' }}>
                    <span style={{ display: 'grid', placeItems: 'center', padding: '0 12px', borderRight: '1px solid var(--line-2)', color: 'var(--ink-2)', fontSize: 15 }}>+91</span>
                    <input id="apply-phone" value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))} inputMode="numeric" autoComplete="tel-national"
                      aria-invalid={Boolean(errors.phone)} aria-describedby={errors.phone ? 'apply-phone-error' : undefined}
                      style={{ flex: 1, minWidth: 0, border: 'none', outline: 'none', background: 'none', padding: '0 14px', fontSize: 16, color: 'var(--ink)' }} />
                  </div>
                  {errors.phone && <div id="apply-phone-error" style={errorText}>{errors.phone}</div>}
                </div>
                <div style={group}>
                  <label htmlFor="apply-email" style={label}>Email address</label>
                  <input id="apply-email" type="email" className="ds-inp" style={field} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" maxLength={120}
                    aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'apply-email-error' : undefined} />
                  {errors.email && <div id="apply-email-error" style={errorText}>{errors.email}</div>}
                </div>
                {form.roles.length > 0 && (
                  <div style={group}>
                    <label htmlFor="apply-role" style={label}>Role you are applying for</label>
                    <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                      <select id="apply-role" className="ds-inp" style={{ ...field, cursor: 'pointer', appearance: 'none', WebkitAppearance: 'none', paddingRight: 40, color: role ? 'var(--ink)' : 'var(--ink-3)' }} value={role} onChange={(e) => setRole(e.target.value)}>
                        <option value="">Choose a role</option>
                        {form.roles.map((r) => <option key={r} value={r}>{r}</option>)}
                      </select>
                      <IconChevronDown size={16} stroke="var(--ink-2)" style={{ position: 'absolute', right: 14, pointerEvents: 'none' }} />
                    </div>
                  </div>
                )}
                <div aria-hidden style={{ position: 'absolute', left: -9999, width: 1, height: 1, overflow: 'hidden' }}>
                  <label>Website<input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} /></label>
                </div>
                {failure && <div role="alert" style={{ ...errorText, marginBottom: 10 }}>{failure}</div>}
                <button type="submit" disabled={busy} className="ds-btn-primary" style={{ ...submit, opacity: busy ? 0.7 : 1 }}>{busy ? 'Submitting…' : 'Submit application'}</button>
                <p style={{ fontSize: 12, color: 'var(--ink-3)', textAlign: 'center', margin: '14px 0 0' }}>Your details are only shared with the {form.company} hiring team.</p>
              </form>
            ) : (
              <div style={{ textAlign: 'center', padding: '10px 0' }}>
                <div style={{ width: 64, height: 64, borderRadius: '50%', background: 'var(--ok-bg)', color: 'var(--ok)', display: 'grid', placeItems: 'center', margin: '0 auto 18px' }}>
                  <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m5 12 5 5 9-10" /></svg>
                </div>
                <h1 style={heading}>Thank you{thanks ? `, ${thanks}` : ''}</h1>
                <p style={sub}>We have received your application. Our hiring team will call or email you soon.</p>
                <button type="button" onClick={again} className="ds-btn" style={{ height: 40, padding: '0 16px', borderRadius: 999, border: '1px solid var(--line-2)', background: 'var(--surface)', color: 'var(--ink)', fontSize: 13, fontWeight: 500, cursor: 'pointer' }}>Submit another response</button>
              </div>
            )}
          </>
        )}
      </main>
      <div style={{ marginTop: 22, fontSize: 12, color: 'var(--ink-3)', display: 'flex', alignItems: 'center', gap: 6 }}>
        Powered by <img src="/brand/sowaka-wordmark.png" alt="Sowaka" height={18} style={{ height: 18, width: 'auto', borderRadius: 4, display: 'block' }} />
      </div>
    </div>
  );
}
