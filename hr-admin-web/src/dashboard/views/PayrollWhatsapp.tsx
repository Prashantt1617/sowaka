// Payroll blockers on WhatsApp (features.payrollWhatsapp), on the Payroll Runs page: send this
// month's blockers now, get them yourself, and the morning message before pay day.
// Server: backend/src/services/payrollWhatsapp.service.ts.
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { useStore } from '../store';
import { ApiError } from '../../services/http';
import { getPayrollWhatsapp, sendRunBlockersOnWhatsapp, updatePayrollWhatsapp } from '../../services/payroll';
import type { BlockerSendResultDTO, PayrollWhatsappSettingsDTO } from '../../services/payroll';
import { Card } from '../ui';
import * as L from './look';

const monthLabel = (p: string) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)) - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const niceDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

function Switch({ on, disabled, onChange, label }: { on: boolean; disabled?: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      style={{ width: 38, height: 22, borderRadius: 99, border: 'none', padding: 2, cursor: disabled ? 'default' : 'pointer', transition: 'background .15s', display: 'flex', flexShrink: 0,
        opacity: disabled ? 0.5 : 1, background: on ? 'var(--accent)' : 'var(--line-2)', justifyContent: on ? 'flex-end' : 'flex-start' }}>
      <span style={{ width: 18, height: 18, borderRadius: '50%', background: '#fff', boxShadow: '0 1px 2px rgba(0,0,0,.2)' }} />
    </button>
  );
}

/** What a send did, in one line for the toast. */
function sentLine(r: BlockerSendResultDTO, period: string): string {
  if (!r.blocked) return `Nothing is blocking the ${monthLabel(period)} run, so nothing was sent`;
  const parts = [r.sent.length ? `Sent to ${r.sent.join(', ')}` : 'Not sent to anyone'];
  if (r.skipped.length) parts.push(`not sent to ${r.skipped.map((s) => `${s.name} (${s.reason})`).join(', ')}`);
  return parts.join('; ');
}

export function PayrollWhatsappCard() {
  const { flash } = useStore();
  const [s, setS] = useState<PayrollWhatsappSettingsDTO | null>(null);
  const [days, setDays] = useState('');
  const [busy, setBusy] = useState<'' | 'me' | 'days' | 'send'>('');

  const apply = (next: PayrollWhatsappSettingsDTO) => {
    setS(next);
    setDays(next.daysBeforePayDay === null ? '' : String(next.daysBeforePayDay));
  };
  useEffect(() => {
    getPayrollWhatsapp().then(apply).catch(() => setS(null));
  }, []);
  if (!s?.on) return null;

  const run = async (what: typeof busy, call: () => Promise<void>) => {
    setBusy(what);
    try {
      await call();
    } catch (e) {
      flash(e instanceof ApiError ? e.message : 'Something went wrong. Try again.', 'error');
    } finally {
      setBusy('');
    }
  };

  const saveDays = () => run('days', async () => {
    const value = days.trim() === '' ? null : Number(days);
    apply(await updatePayrollWhatsapp({ daysBeforePayDay: value }));
    flash(value === null ? 'Morning message switched off' : `Morning message from ${value} day${value === 1 ? '' : 's'} before pay day`);
  });
  const daysChanged = (days.trim() === '' ? null : Number(days)) !== s.daysBeforePayDay;

  return (
    <Card style={{ ...L.cardPad, marginTop: 16 }}>
      <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--ink)', marginBottom: 14 }}>Payroll blockers on WhatsApp</div>
      {!s.whatsappReady && <div style={note}>WhatsApp is not set up for your company yet.</div>}

      <div style={row}>
        <Switch
          on={s.me.subscribed}
          disabled={busy !== '' || (!s.me.subscribed && !s.me.hasMobile)}
          label="Send payroll blockers to me on WhatsApp"
          onChange={(on) => run('me', async () => { apply(await updatePayrollWhatsapp({ subscribe: on })); flash(on ? 'You will get payroll blockers on WhatsApp' : 'You will no longer get them'); })}
        />
        <div style={{ flex: 1 }}>
          <div style={text}>Send them to me</div>
          <div style={sub}>
            {s.me.hasMobile ? `On WhatsApp to ${'*'.repeat(8)}${s.me.mobileEnding}` : 'Add your mobile number on your profile first'}
            {' · '}{people(s.recipients)} get them
          </div>
        </div>
      </div>

      <div style={{ ...row, alignItems: 'center' }}>
        <div style={{ flex: 1 }}>
          <div style={text}>Every morning before pay day</div>
          <div style={sub}>
            {s.payDay === null
              ? 'Pay schedule not set up'
              : s.openRun?.payDate ? `Pay day for ${monthLabel(s.openRun.period)}: ${niceDate(s.openRun.payDate)}` : 'Starts this many days before pay day; blank for off'}
          </div>
        </div>
        <input
          type="number" min={1} max={15} inputMode="numeric" placeholder="Off" aria-label="Days before pay day"
          value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, '').slice(0, 2))}
          className="lk-in" style={{ ...L.input, width: 72 }} disabled={s.payDay === null}
        />
        <span style={sub}>days</span>
        <button className="lk-btn" style={L.btn} disabled={!daysChanged || busy !== ''} onClick={() => void saveDays()}>{busy === 'days' ? 'Saving…' : 'Save'}</button>
      </div>

      {s.openRun && (
        <div style={{ ...row, borderBottom: 'none', paddingBottom: 0 }}>
          <button
            className="lk-btn-p" style={L.btnPrimary} disabled={busy !== '' || !s.whatsappReady || s.recipients === 0}
            onClick={() => void run('send', async () => { const r = await sendRunBlockersOnWhatsapp(s.openRun!.id); flash(sentLine(r, s.openRun!.period), r.blocked && !r.sent.length ? 'error' : 'ok'); })}
          >
            {busy === 'send' ? 'Sending…' : `Send ${monthLabel(s.openRun.period)} blockers now`}
          </button>
        </div>
      )}
    </Card>
  );
}

const row: CSSProperties = { display: 'flex', alignItems: 'flex-start', gap: 12, padding: '12px 0', borderBottom: '1px solid var(--line)' };
const text: CSSProperties = { fontSize: 14, color: 'var(--ink)', fontWeight: 500 };
const sub: CSSProperties = { fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2 };
const note: CSSProperties = { fontSize: 13, color: 'var(--warn, var(--ink-2))', marginBottom: 8 };
