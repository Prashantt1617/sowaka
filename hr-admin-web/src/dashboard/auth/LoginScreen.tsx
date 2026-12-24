import { useState } from 'react';
import { SOWAKA_MARK, useBrand } from '../brand';
import type { FormEvent } from 'react';
import { requestOtp, verifyOtp, type OtpSent } from '../../services/auth';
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
  // Where the code went, as the server said: the mail, or WhatsApp.
  const [sent, setSent] = useState<OtpSent>({ channel: 'email' });
  const sentLine = sent.channel === 'whatsapp'
    ? `We sent a 6-digit code on WhatsApp${sent.mobileEnding ? ` to ${'*'.repeat(Math.max(0, 10 - sent.mobileEnding.length))}${sent.mobileEnding}` : ''}.`
    : `We sent a 6-digit code to ${email}.`;

  const submitEmail = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setBusy(true);
    setError('');
    try {
      setSent(await requestOtp(email.trim()));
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
    {step === 'email' ? 'Enter your info to sign in' : 'Enter your code'}
  </div>
  <div style={{ fontSize: 14, color: 'var(--ink-3)', fontWeight: 400, lineHeight: 1.5, marginBottom: 22 }}>
    {step === 'email'
      ? 'We’ll send you a one-time sign-in code.'
      : sentLine}
  </div>

  {step === 'email' ? (
    <form onSubmit={submitEmail} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <input
        type="text"
        inputMode="email"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        aria-label="Email or mobile number"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="Email or mobile number"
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
        ← Use a different email or number
      </button>
    </form>
  )}
    </>
  );

  const brand = useBrand();
  const backdrop = brand.backdrop;
  const splash = brand.splash;
  if (splash) {
    // The company's picture fills the page, dimmed and softened, behind a frosted-glass card: a clear rim around a
    // smoked-glass panel, white type, pill fields (3 Dec 2026, from the owner's mock-up for Maxima). The picture itself
    // shows whole and sharp beside the card (above it on a phone), so their name is never under the glass.
    const resetEmail = () => { setStep('email'); setOtp(''); setError(''); };
    return (
      <div
        className={['glass-login', splash.fill && 'g-fill', splash.clear && 'g-clear', splash.button && 'g-btn'].filter(Boolean).join(' ')}
        style={{ background: splash.background, ...(splash.button ? { ['--g-btn' as string]: splash.button } : {}) }}
      >
        <style>{`
          .glass-login{position:relative;min-height:100vh;width:100%;display:grid;grid-template-columns:minmax(0,1fr) 430px;column-gap:48px;align-items:center;box-sizing:border-box;padding:32px 64px 32px 32px;overflow:hidden;color:#fff}
          .glass-login .g-art{position:relative;height:calc(100vh - 64px);display:flex;align-items:center;justify-content:center;min-width:0}
          .glass-login .g-art img{display:block;width:100%;height:100%;object-fit:contain;mix-blend-mode:screen}
          .glass-login .g-art .g-glow{position:absolute;inset:0;filter:blur(22px);opacity:.55}
          .glass-login .g-bg{position:absolute;inset:-32px;background:center / cover no-repeat;filter:blur(28px) brightness(.4);transform:scale(1.1)}
          .glass-login .g-shade{position:absolute;inset:0;background:radial-gradient(ellipse 60% 70% at 35% 45%,rgba(0,0,0,.05),rgba(0,0,0,.65)),linear-gradient(180deg,rgba(0,0,0,0) 55%,rgba(0,0,0,.5))}
          .glass-login .g-shell{position:relative;width:100%;max-width:430px;justify-self:end;box-sizing:border-box;padding:20px;border-radius:34px;background:linear-gradient(160deg,rgba(255,255,255,.16),rgba(255,255,255,.04) 38%,rgba(255,255,255,.03) 70%,rgba(255,255,255,.1));border:1px solid rgba(255,255,255,.24);box-shadow:0 30px 80px rgba(0,0,0,.6),inset 0 1px 0 rgba(255,255,255,.4),inset 0 -1px 0 rgba(255,255,255,.08);backdrop-filter:blur(18px) saturate(1.1);-webkit-backdrop-filter:blur(18px) saturate(1.1)}
          .glass-login .g-panel{border-radius:22px;padding:22px 22px 26px;background:linear-gradient(180deg,rgba(30,30,32,.74),rgba(12,12,14,.8));border:1px solid rgba(255,255,255,.07);box-shadow:inset 0 1px 0 rgba(255,255,255,.07)}
          .glass-login .g-org{font-size:11px;font-weight:600;letter-spacing:.2em;text-transform:uppercase;line-height:1.4}
          .glass-login .g-console{font-size:13px;color:rgba(255,255,255,.62);margin-top:4px}
          .glass-login h1{font-size:34px;font-weight:700;letter-spacing:-.02em;line-height:1.1;margin:30px 0 10px}
          .glass-login .g-lead{font-size:14px;line-height:1.6;color:rgba(255,255,255,.78);margin:0}
          .glass-login label{display:block;font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:rgba(255,255,255,.85);margin:26px 0 10px 18px}
          .glass-login input{width:100%;box-sizing:border-box;height:54px;padding:0 20px;border-radius:999px;border:1px solid rgba(255,255,255,.17);background:rgba(0,0,0,.32);color:#fff;font-size:15px;outline:none;box-shadow:inset 0 1px 2px rgba(0,0,0,.4)}
          .glass-login input::placeholder{color:rgba(255,255,255,.42)}
          .glass-login input:focus{border-color:rgba(255,255,255,.5)}
          .glass-login .g-otp{letter-spacing:8px;font-size:18px;font-weight:600;text-align:center}
          .glass-login .g-err{font-size:13px;color:#ff9a8c;margin:12px 0 0 18px}
          .glass-login .g-send{display:block;width:100%;height:54px;margin-top:24px;border:none;border-radius:999px;background:linear-gradient(180deg,#ffffff,#dcdfe5);color:#111;font-size:15px;font-weight:600;cursor:pointer;box-shadow:0 10px 26px rgba(0,0,0,.5),inset 0 1px 0 #fff}
          .glass-login .g-send:disabled{opacity:.7;cursor:default}
          .glass-login .g-or{display:flex;align-items:center;gap:14px;margin:26px 0 20px;font-size:10.5px;letter-spacing:.18em;color:rgba(255,255,255,.55)}
          .glass-login .g-or::before,.glass-login .g-or::after{content:"";flex:1;height:1px;background:rgba(255,255,255,.16)}
          .glass-login .g-ghost{display:block;width:100%;height:50px;border-radius:999px;border:1px solid rgba(255,255,255,.24);background:rgba(0,0,0,.28);color:#fff;font-size:14px;font-weight:500;cursor:pointer}
          .glass-login .g-ghost:hover{background:rgba(255,255,255,.06)}
          .glass-login.g-fill .g-bg{inset:0;filter:none;transform:none}
          .glass-login.g-fill .g-shade{background:linear-gradient(90deg,rgba(0,0,0,0) 35%,rgba(0,0,0,.55)),linear-gradient(180deg,rgba(0,0,0,0) 60%,rgba(0,0,0,.35))}
          .glass-login.g-clear .g-shell{background:linear-gradient(160deg,rgba(255,255,255,.13),rgba(255,255,255,.04) 40%,rgba(255,255,255,.03) 70%,rgba(255,255,255,.09));backdrop-filter:blur(4px) saturate(1.3);-webkit-backdrop-filter:blur(4px) saturate(1.3)}
          .glass-login.g-clear .g-panel{background:linear-gradient(180deg,rgba(255,255,255,.05),rgba(255,255,255,.015));border-color:rgba(255,255,255,.16);text-shadow:0 1px 2px rgba(0,0,0,.35)}
          .glass-login.g-clear input{background:rgba(0,0,0,.2)}
          .glass-login.g-btn .g-send{background:var(--g-btn);color:#fff;box-shadow:0 10px 26px rgba(0,0,0,.45),inset 0 1px 0 rgba(255,255,255,.25)}
          .glass-login .g-logo{display:block;height:44px;width:auto;max-width:100%}
          @media (max-width:999px){.glass-login.g-fill{align-content:center}.glass-login.g-fill .g-shade{background:rgba(0,0,0,.35)}}
          @media (max-width:999px){.glass-login{grid-template-columns:minmax(0,1fr);align-content:start;row-gap:8px;padding:16px 16px 32px}.glass-login .g-art{height:auto}.glass-login .g-art img{height:auto;max-height:38vh}.glass-login .g-art .g-glow{height:100%}.glass-login .g-shell{justify-self:center}}
          @media (max-width:480px){.glass-login .g-shell{padding:14px;border-radius:28px}.glass-login .g-panel{padding:20px 18px 22px}.glass-login h1{font-size:30px;margin-top:24px}}
        `}</style>
        <div className="g-bg" style={{ backgroundImage: `url(${splash.image})` }} aria-hidden />
        <div className="g-shade" aria-hidden />
        {splash.fill ? (
          <div aria-hidden />
        ) : (
          <div className="g-art">
            {/* White on black: screened, only the marks show; a blurred copy under them is their glow. */}
            <img className="g-glow" src={splash.image} alt="" aria-hidden />
            <img src={splash.image} alt={brand.name ?? ''} style={{ position: 'relative' }} />
          </div>
        )}
        <div className="g-shell">
          <div className="g-panel">
            {splash.cardLogo
              ? <img className="g-logo" src={splash.cardLogo} alt={brand.name ?? ''} />
              : <div className="g-org">{brand.name}</div>}
            <div className="g-console">HR Admin Console</div>
            <h1>{step === 'email' ? 'Sign in' : 'Enter your code'}</h1>
            <p className="g-lead">
              {step === 'email'
                ? 'We will send you a one-time sign-in code. No password to remember.'
                : sentLine}
            </p>
            {step === 'email' ? (
              <form onSubmit={submitEmail}>
                <label htmlFor="g-email">Enter your info to sign in</label>
                <input
                  id="g-email"
                  type="text"
                  inputMode="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email or mobile number"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  autoFocus
                />
                {error && <div className="g-err">{error}</div>}
                <button type="submit" className="g-send" disabled={busy}>{busy ? 'Sending…' : 'Send code'}</button>
              </form>
            ) : (
              <form onSubmit={submitOtp}>
                <label htmlFor="g-otp">Sign-in code</label>
                <input
                  id="g-otp"
                  className="g-otp"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                />
                {error && <div className="g-err">{error}</div>}
                <button type="submit" className="g-send" disabled={busy}>{busy ? 'Verifying…' : 'Verify & sign in'}</button>
                <div className="g-or">OR</div>
                <button type="button" className="g-ghost" onClick={resetEmail}>Use a different email or number</button>
              </form>
            )}
          </div>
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
