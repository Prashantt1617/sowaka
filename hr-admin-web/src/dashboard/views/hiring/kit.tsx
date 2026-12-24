// Small pieces the Hiring pages share, drawn from the dashboard's own kit (ui.tsx, ds.ts, look.ts)
// in the theme's colours: fields, chips, open-and-close rows, the people table and the toast with Undo.
import { createPortal } from 'react-dom';
import type { CSSProperties, ReactNode } from 'react';
import { Avatar, Pill, Th } from '../../ui';
import { TH, TR, btn, btnClass, cellMuted, cellName, cellText, fieldLabel, inp, textareaStyle } from '../../ds';
import { chip } from '../look';
import { IconCheck, IconChevronDown } from '../../icons';
import { Switch as OnOff } from '../lifecycle/shared';
import { dismiss, useNotice } from './data';
import { TONE } from './logic';
import type { Standing } from './logic';
import type { Candidate, Opening } from '../../../services/hiring';

export const clip: CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 };
export const col: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 14 };
export const row: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 12 };
export const errText: CSSProperties = { fontSize: 12, color: 'var(--bad)' };

export function Field({ label, error, children, style }: { label: ReactNode; error?: string; children: ReactNode; style?: CSSProperties }) {
  return (
    <label style={{ ...fieldLabel, minWidth: 0, ...style }}>
      {label}
      {children}
      {error && <span style={errText}>{error}</span>}
    </label>
  );
}
export function Text({ value, onChange, type = 'text', ...rest }: { value: string | number; onChange: (v: string) => void; type?: string; placeholder?: string; min?: string | number; max?: string | number; step?: string; inputMode?: 'numeric' | 'decimal' | 'text' | 'email'; maxLength?: number; autoFocus?: boolean }) {
  return <input className="ds-inp" type={type} value={value} onChange={(e) => onChange(e.target.value)} style={inp} {...rest} />;
}
export function Area({ value, onChange, rows = 4, placeholder }: { value: string; onChange: (v: string) => void; rows?: number; placeholder?: string }) {
  return <textarea className="ds-inp" value={value} onChange={(e) => onChange(e.target.value)} rows={rows} placeholder={placeholder} style={{ ...textareaStyle, minHeight: rows * 22 + 20 }} />;
}
export function Choose({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: (string | [string, string])[] }) {
  return (
    <select className="ds-inp" value={value} onChange={(e) => onChange(e.target.value)} style={{ ...inp, cursor: 'pointer' }}>
      {options.map((o) => { const [k, l] = Array.isArray(o) ? o : [o, o]; return <option key={k} value={k}>{l}</option>; })}
    </select>
  );
}

/** Toggle chips: one (radio) or many. */
export function Chips<T extends string>({ options, value, onChange, many }: { options: (T | [T, string])[]; value: T[]; onChange: (v: T[]) => void; many?: boolean }) {
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} role={many ? 'group' : 'radiogroup'}>
      {options.map((o) => {
        const [k, l] = Array.isArray(o) ? o : [o, o];
        const on = value.includes(k);
        return (
          <button key={k} type="button" role={many ? 'checkbox' : 'radio'} aria-checked={on} style={chip(on)}
            onClick={() => onChange(many ? (on ? value.filter((x) => x !== k) : [...value, k]) : [k])}>
            {l}
          </button>
        );
      })}
    </div>
  );
}

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 48, borderTop: '1px solid var(--line)', fontSize: 13.5 }}>
      <span>{label}</span>
      <OnOff on={on} onChange={onChange} label={label} />
    </div>
  );
}

export function StandPill({ s, text }: { s: Pick<Standing, 'w' | 't'>; text?: string }) {
  return <Pill label={text ?? s.t} tone={TONE[s.w]} />;
}

/** A row that opens and closes what is under it (a stage, a group of people, a settings block). */
export function Group({ title, count, summary, open, onToggle, children, disabled }: { title: ReactNode; count?: ReactNode; summary?: ReactNode; open: boolean; onToggle: () => void; children?: ReactNode; disabled?: boolean }) {
  return (
    <div style={{ borderTop: '1px solid var(--line)' }} className="hr-group">
      <button type="button" aria-expanded={open} disabled={disabled} onClick={onToggle}
        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, background: 'none', border: 'none', padding: '14px 4px', minHeight: 54, textAlign: 'left', cursor: disabled ? 'default' : 'pointer', color: disabled ? 'var(--ink-3)' : 'var(--ink)', font: 'inherit' }}>
        <span style={{ fontSize: 14, fontWeight: 500, whiteSpace: 'nowrap' }}>{title}</span>
        {count != null && <span style={cellMuted}>{count}</span>}
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'flex-end', minWidth: 0, overflow: 'hidden', ...cellMuted, fontSize: 12.5 }}>{!open && summary}</span>
        <IconChevronDown size={16} stroke="var(--ink-3)" style={{ flexShrink: 0, transform: open ? 'rotate(180deg)' : undefined, transition: 'transform .2s', visibility: disabled ? 'hidden' : undefined }} />
      </button>
      {open && <div style={{ paddingBottom: 14 }}>{children}</div>}
    </div>
  );
}

export function Kv({ rows }: { rows: [string, ReactNode][] }) {
  const shown = rows.filter(([, v]) => v !== '' && v != null && v !== false);
  return (
    <dl style={{ display: 'grid', gridTemplateColumns: '120px minmax(0,1fr)', gap: '9px 12px', margin: 0, fontSize: 13.5 }}>
      {shown.map(([k, v]) => (
        <div key={k} style={{ display: 'contents' }}>
          <dt style={{ color: 'var(--ink-3)' }}>{k}</dt>
          <dd style={{ margin: 0, overflowWrap: 'anywhere' }}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** People in one table: who, where they stand, for which role, and what it is about. */
export function PeopleTable({ list, openings, standingOf, onOpen, details }: {
  list: Candidate[]; openings: Map<string, Opening>; standingOf: (c: Candidate) => Standing; onOpen: (id: string) => void; details?: (c: Candidate, s: Standing) => ReactNode;
}) {
  const COLS = '1.4fr 1.1fr 1fr 1.4fr';
  return (
    <div style={{ overflowX: 'auto' }}>
      <div style={{ minWidth: 640 }}>
        <div style={TH(COLS)}><Th>Candidate</Th><Th>Status</Th><Th>Role</Th><Th>Details</Th></div>
        {list.map((c, i) => {
          const s = standingOf(c);
          return (
            <div key={c.id} role="button" tabIndex={0} className="dc-row" onClick={() => onOpen(c.id)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(c.id); } }}
              style={{ ...TR(COLS, i === list.length - 1), cursor: 'pointer' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}><Avatar name={c.name} size={32} font={13} /><span style={{ ...cellName, ...clip }}>{c.name}</span></div>
              <div style={{ minWidth: 0 }}><StandPill s={s} /></div>
              <div style={{ ...cellText, ...clip }}>{openings.get(c.op)?.title ?? ''}</div>
              <div style={{ ...cellMuted, ...clip }}>{details ? details(c, s) : s.x}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function Pager({ page, pages, total, shown, onPage }: { page: number; pages: number; total: number; shown: number; onPage: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 10, paddingTop: 14, fontSize: 13, color: 'var(--ink-3)' }}>
      {(page * 20 + 1).toLocaleString('en-IN')} to {(page * 20 + shown).toLocaleString('en-IN')} of {total.toLocaleString('en-IN')}
      <button type="button" className={btnClass()} style={{ ...btn('secondary', 'sm'), opacity: page ? 1 : 0.4 }} disabled={!page} onClick={() => onPage(page - 1)}>Previous</button>
      <button type="button" className={btnClass()} style={{ ...btn('secondary', 'sm'), opacity: page < pages - 1 ? 1 : 0.4 }} disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>Next</button>
    </div>
  );
}

/** Hiring's toast: the shell's look, with Undo when a change can be undone. */
export function HiringToast() {
  const n = useNotice();
  if (!n) return null;
  return createPortal(
    <div role="status" style={{ position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)', zIndex: 95, background: 'var(--ink)', color: 'var(--surface)', borderRadius: 14, padding: n.undo ? '8px 8px 8px 18px' : '12px 18px', fontSize: 13.5, fontWeight: 600, lineHeight: 1.5, boxShadow: 'var(--shadow-lg)', maxWidth: 'calc(100% - 32px)', display: 'flex', alignItems: 'center', gap: 10, animation: 'tst .24s ease both' }}>
      {n.error
        ? <span aria-hidden style={{ width: 18, height: 18, borderRadius: 99, background: 'var(--p-red)', color: 'var(--on-accent)', fontSize: 12, fontWeight: 700, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>!</span>
        : <IconCheck size={17} stroke="var(--p-green)" />}
      {n.text}
      {n.undo && <button type="button" onClick={() => { const u = n.undo; dismiss(); u?.(); }} style={{ border: 'none', background: 'none', color: 'inherit', font: 'inherit', fontWeight: 600, textDecoration: 'underline', padding: '6px 10px', cursor: 'pointer' }}>Undo</button>}
    </div>,
    document.body,
  );
}
