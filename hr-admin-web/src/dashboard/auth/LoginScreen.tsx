import { useState } from 'react';
import { SOWAKA_MARK, useBrand } from '../brand';
import type { FormEvent } from 'react';
import { requestOtp, verifyOtp } from '../../services/auth';
import { ApiError } from '../../services/http';
import { useAuth } from './AuthContext';
import { Logo } from '../icons';

const inputStyle = {
  width: '100%',
  border: '1px solid var(--line)',
  borderRadius: 12,
  padding: '12px 14px',
  fontSize: 14,
  outline: 'none',
  background: 'var(--surface)',
  color: 'var(--ink)',
} as const;

const primaryBtn = {
  width: '100%',
  border: 'none',
  background: 'var(--accent-grad)',
  color: 'var(--on-accent)',
  borderRadius: 999,
  padding: '13px',
  fontSize: 14,
  fontWeight: 500,
  cursor: 'pointer',
  boxShadow: '0 2px 8px rgba(0,136,255,.26)',
} as const;

export function LoginScreen() {
  const { setUser } = useAuth();
  const [step, setStep] = useState<'email' | 'otp'>('email');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submitEmail = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setBusy(true);
    setError('');
    try {
      await requestOtp(email.trim());
      setStep('otp');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send the code. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const submitOtp = async (e: FormEvent) => {
    e.preventDefault();
    if (!otp.trim()) return;
    setBusy(true);
    setError('');
    try {
      const user = await verifyOtp(email.trim(), otp.trim());
      setUser(user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Invalid code. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const forms = (
    <>
  <div style={{ fontSize: 21, fontWeight: 600, letterSpacing: '-.4px', marginBottom: 6 }}>
    {step === 'email' ? 'Sign in' : 'Enter your code'}
  </div>
  <div style={{ fontSize: 14, color: 'var(--ink-3)', fontWeight: 400, lineHeight: 1.5, marginBottom: 22 }}>
    {step === 'email'
      ? 'We’ll email you a one-time sign-in code.'
      : `We sent a 6-digit code to ${email}.`}
  </div>

  {step === 'email' ? (
    <form onSubmit={submitEmail} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <input
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="you@company.com"
        autoFocus
        style={inputStyle}
      />
      {error && <div style={{ fontSize: 13, color: 'var(--bad)', fontWeight: 400 }}>{error}</div>}
      <button type="submit" disabled={busy} style={{ ...primaryBtn, opacity: busy ? 0.7 : 1 }}>
        {busy ? 'Sending…' : 'Send code'}
      </button>
    </form>
  ) : (
    <form onSubmit={submitOtp} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <input
        value={otp}
        onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
        inputMode="numeric"
        autoFocus
        style={{ ...inputStyle, letterSpacing: '6px', fontSize: 17, fontWeight: 500, textAlign: 'center' }}
      />
      {error && <div style={{ fontSize: 13, color: 'var(--bad)', fontWeight: 400 }}>{error}</div>}
      <button type="submit" disabled={busy} style={{ ...primaryBtn, opacity: busy ? 0.7 : 1 }}>
        {busy ? 'Verifying…' : 'Verify & sign in'}
      </button>
      <button
        type="button"
        onClick={() => { setStep('email'); setOtp(''); setError(''); }}
        style={{ border: 'none', background: 'none', color: 'var(--ink-3)', fontSize: 13, fontWeight: 500, cursor: 'pointer', padding: 4 }}
      >
        ← Use a different email
      </button>
    </form>
  )}
    </>
  );

  const brand = useBrand();
  const backdrop = brand.backdrop;
  const splash = brand.splash;
  if (splash) {
    // The company's picture whole, on its own colour, with the card in the space beside it (below it on a phone), so
    // no part of the picture is under the card. The card wears the picture's colours: the page's tokens are set here.
    const dark = splash.background.toLowerCase() === '#000000' || splash.background.toLowerCase() === '#000';
    return (
      <div
        className="splash-login"
        style={{
          background: splash.background,
          ['--ink' as string]: dark ? '#ffffff' : undefined,
          ['--ink-3' as string]: dark ? 'rgba(255,255,255,.62)' : undefined,
          ['--line' as string]: dark ? 'rgba(255,255,255,.32)' : undefined,
          ['--surface' as string]: splash.background,
          ['--accent-grad' as string]: dark ? '#ffffff' : undefined,
          ['--on-accent' as string]: dark ? '#000000' : undefined,
          ['--bad' as string]: dark ? '#ff8f80' : undefined,
          color: dark ? '#ffffff' : undefined,
        }}
      >
        <style>{`
          .splash-login{min-height:100vh;width:100%;display:grid;grid-template-columns:minmax(0,1fr) 420px;column-gap:56px;align-items:center;box-sizing:border-box;padding:0 56px 0 24px}
          .splash-login .splash-art{height:100vh;display:flex;align-items:center;justify-content:center;min-width:0}
          .splash-login .splash-art img{display:block;width:100%;height:100%;object-fit:contain}
          .splash-login .splash-card{width:100%;box-sizing:border-box;padding:34px 32px;border:1px solid rgba(255,255,255,.85);border-radius:4px;background:${splash.background}}
          .splash-login .splash-card button[type=submit]{box-shadow:none !important;border-radius:4px !important;font-weight:600 !important;letter-spacing:.02em}
          .splash-login .splash-card input{border-radius:4px !important}
          @media (max-width: 1099px){
            .splash-login{grid-template-columns:minmax(0,1fr);align-content:start;padding:0 20px 32px}
            .splash-login .splash-art{height:auto;padding-top:12px}
            .splash-login .splash-art img{height:auto;max-height:46vh}
            .splash-login .splash-card{max-width:440px;margin:8px auto 0}
          }
        `}</style>
        <div className="splash-art">
          <img src={splash.image} alt={brand.name ?? ''} />
        </div>
        <div className="splash-card">
          <div style={{ marginBottom: 24 }}>
            <div style={{ fontSize: 13, fontWeight: 500, letterSpacing: '.18em', textTransform: 'uppercase', lineHeight: 1.3 }}>{brand.name}</div>
            <div style={{ fontSize: 13, fontWeight: 400, color: 'var(--ink-3)', marginTop: 4 }}>HR Admin</div>
          </div>
          {forms}
        </div>
      </div>
    );
  }
  return (
    <div
      style={{
        display: 'flex', alignItems: 'center', minHeight: '100vh', width: '100%',
        // Over a company's image the card keeps to the left, so the picture —
        // and the name lit up in the middle of it — stays in view.
        justifyContent: backdrop ? 'flex-start' : 'center',
        padding: backdrop ? '24px 24px 24px max(48px, 9vw)' : 24,
        background: backdrop ? `url(${backdrop}) center / cover no-repeat fixed` : 'var(--surface-2)',
      }}
    >
      <div
        style={{
          width: 400, borderRadius: 'var(--r-lg)', padding: '34px 32px',
          // Frosted over an image: enough of the room shows through to place
          // you, and the text still sits on something close to white.
          background: backdrop ? 'rgba(247,247,249,.8)' : 'var(--surface-2)',
          backdropFilter: backdrop ? 'blur(10px) saturate(1.2)' : undefined,
          WebkitBackdropFilter: backdrop ? 'blur(10px) saturate(1.2)' : undefined,
          border: backdrop ? '1px solid rgba(255,255,255,.55)' : '1px solid var(--line)',
          boxShadow: backdrop ? '0 24px 60px rgba(0,0,0,.35)' : '0 20px 50px rgba(60,40,24,.12)',
        }}
      >
        {brand.logo ? (
          // Their own logo carries the name; only "HR Admin" is added.
          <div style={{ marginBottom: 22 }}>
            <img src={brand.logo} alt={brand.name ?? ''} style={{ display: 'block', height: brand.logoHeight ?? 104, maxWidth: '100%', borderRadius: 12, objectFit: 'contain' }} />
            <div style={{ fontSize: 13, fontWeight: 400, color: 'var(--ink-3)', marginTop: 8 }}>HR Admin</div>
          </div>
        ) : brand.wordmark ? (
          // Their name carries the branding, so only "HR Admin" is added.
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 22 }}>
            {brand.icon && (
              <img
                src={brand.icon}
                alt=""
                style={{ width: 42, height: 42, borderRadius: 12, objectFit: 'cover', border: '1px solid rgba(255,255,255,.6)', flexShrink: 0 }}
              />
            )}
            <div>
            <div
              style={{
                fontSize: 21,
                fontWeight: brand.wordmark.weight,
                letterSpacing: brand.wordmark.letterSpacing,
                color: brand.wordmark.color,
                textTransform: brand.wordmark.lowercase ? 'lowercase' : undefined,
                lineHeight: 1.1,
              }}
            >
              {brand.wordmark.text}
            </div>
            <div style={{ fontSize: 13, fontWeight: 400, color: 'var(--ink-3)', marginTop: 4 }}>HR Admin</div>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 11, marginBottom: 22 }}>
            <img src={SOWAKA_MARK} alt="" style={{ width: 38, height: 38, borderRadius: 12, objectFit: 'cover', boxShadow: '0 2px 6px rgba(178,53,0,.28)', flexShrink: 0 }} />
            <div>
              <div style={{ fontSize: 17, fontWeight: 600, letterSpacing: '-.3px', lineHeight: 1 }}>Sowaka</div>
              <div style={{ fontSize: 13, fontWeight: 400, color: 'var(--ink-3)', marginTop: 3 }}>HR Admin</div>
            </div>
          </div>
        )}

        {forms}
      </div>
    </div>
  );
}
