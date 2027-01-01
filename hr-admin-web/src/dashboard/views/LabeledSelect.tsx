// A pill-shaped filter with its label inside ("Department  All departments ⌄"),
// laid out in a row with `.ar-filters`. Shared by the Attendance report and the
// Time office pages.
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { btn, btnClass } from '../ds';
import './labeled-select.css';

export function LabeledSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <label className="ar-sel">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

/** The same pill for a filter that takes several values at once ("Location  Plant 01, Plant 04 ⌄"); none chosen is all of them. */
export function LabeledMulti({ label, values, onChange, options, all }: { label: string; values: string[]; onChange: (v: string[]) => void; options: string[]; all: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  const text = values.length === 0 ? all : values.length <= 2 ? values.join(', ') : `${values.length} chosen`;
  return (
    <div ref={box} className="ar-sel ar-multi">
      <span>{label}</span>
      <button type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)} title={values.join(', ')}>{text}</button>
      {open && (
        <div role="listbox" aria-multiselectable aria-label={label} className="ar-multi-list">
          {options.map((o) => (
            <label key={o}>
              <input type="checkbox" checked={values.includes(o)} onChange={() => onChange(values.includes(o) ? values.filter((v) => v !== o) : [...values, o])} />
              {o}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

/** "Filters · 2 ⌄": opens the page's filters, tinted while any is set (as on Company calendar). */
export function FiltersButton({ open, active, onClick }: { open: boolean; active: number; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-expanded={open} className={btnClass()}
      style={{ ...btn(), gap: 8, background: active ? 'var(--accent-soft)' : undefined, color: active ? 'var(--accent-ink)' : undefined }}>
      Filters{active ? ` · ${active}` : ''}
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden style={{ transform: open ? 'rotate(180deg)' : undefined, transition: 'transform .15s' }}><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
  );
}

/** The open filters: the page's dropdowns, then Apply and Clear. */
export function FiltersPanel({ active, dirty, onApply, onClear, children }: { active: number; dirty: boolean; onApply: () => void; onClear: () => void; children: ReactNode }) {
  return (
    <div className="ar-filters compact" style={{ marginBottom: 12 }}>
      {children}
      <button type="button" onClick={onApply} className="pd-btn primary">Apply</button>
      {(active > 0 || dirty) && <button type="button" onClick={onClear} className="pd-btn ghost">Clear</button>}
    </div>
  );
}
