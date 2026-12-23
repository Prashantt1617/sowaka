// Demo reset (features.demoReset, the payroll demo company only): wipes the people, salaries,
// runs and Suwi cards the demo added; the dashboard admins and the company's setup stay.
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { ApiError } from '../../services/http';
import { getDemoReset, resetDemo } from '../../services/payroll';
import { useStore } from '../store';
import * as L from './look';

const scrim: CSSProperties = { position: 'fixed', inset: 0, zIndex: 70, background: 'var(--scrim)', display: 'grid', placeItems: 'center', padding: 16 };

export function DemoResetButton({ onDone }: { onDone: () => void }) {
  const { flash } = useStore();
  const [open, setOpen] = useState(false);
  const [counts, setCounts] = useState<{ people: number; runs: number } | null>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTyped('');
    setCounts(null);
    getDemoReset().then(setCounts).catch((e) => flash(e instanceof ApiError ? e.message : 'Could not load', 'error'));
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = async () => {
    setBusy(true);
    try {
      const r = await resetDemo();
      flash(`Demo reset: ${r.people} ${r.people === 1 ? 'person' : 'people'} removed`);
      setOpen(false);
      onDone();
    } catch (e) {
      flash(e instanceof ApiError ? e.message : 'Could not reset the demo', 'error');
    } finally {
      setBusy(false);
    }
  };

  const ready = typed.trim().toUpperCase() === 'RESET' && !busy;
  return (
    <>
      <button onClick={() => setOpen(true)} className="lk-btn" style={{ ...L.btnDanger, marginLeft: 'auto' }}>Reset demo</button>
      {open && (
        <div role="dialog" aria-modal="true" aria-label="Reset the demo" onClick={() => !busy && setOpen(false)} style={scrim}>
          <form onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); if (ready) void go(); }} style={{ ...L.modalSheet, width: 'min(460px, 100%)' }}>
            <div style={L.modalHeadBar}><div style={L.modalTitle}>Reset the demo?</div></div>
            <div style={L.modalBody}>
              <p style={{ margin: '0 0 12px', color: 'var(--ink-2)', fontSize: 13.5, lineHeight: 1.5 }}>
                {counts ? `${counts.people} ${counts.people === 1 ? 'person' : 'people'} and ${counts.runs} payroll ${counts.runs === 1 ? 'run' : 'runs'}` : 'Everyone'} will be removed, with their salaries, payslips, claims and Suwi cards. Your login and the company setup stay.
              </p>
              <label style={L.label} htmlFor="demo-reset-type">Type RESET</label>
              <input id="demo-reset-type" autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} className="lk-in" style={{ ...L.input, width: '100%', boxSizing: 'border-box' }} />
            </div>
            <div style={{ ...L.modalFootBar, justifyContent: 'flex-end' }}>
              <button type="button" onClick={() => setOpen(false)} disabled={busy} className="lk-btn" style={L.btn}>Cancel</button>
              <button type="submit" disabled={!ready} className="lk-btn" style={{ ...L.btnDanger, opacity: ready ? 1 : 0.55 }}>{busy ? 'Resetting…' : 'Reset demo'}</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
