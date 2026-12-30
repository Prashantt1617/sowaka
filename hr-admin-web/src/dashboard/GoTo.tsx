// The top bar's "Go to" box (30 Dec 2026, HR: "I should not have to go up and open pages one by one: type, and
// it opens"). Type part of a page's name, a person's name or employee ID, or a plant: Enter opens the first
// match. Pages are the ones this person may open; a person opens their profile; a plant opens its attendance
// register (Time office › Attendance register). "/" or Ctrl/⌘+K puts the cursor in the box.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useStore } from './store';
import type { View } from './theme';

export type GoToPage = { key: View; label: string; section: string };
type Hit = { id: string; kind: 'page' | 'person' | 'plant'; title: string; sub: string; go: () => void };

/** Where the register of a plant is asked for; the Attendance register page reads it when it opens, or at once if it is open. */
export const PLANT_SHEET_KEY = 'sowaka.goto.plantSheet';
export const PLANT_SHEET_EVENT = 'sowaka:goto-plant-sheet';

const words = (q: string) => q.trim().toLowerCase().split(/\s+/).filter(Boolean);
const fits = (text: string, ws: string[]) => { const t = text.toLowerCase(); return ws.every((w) => t.includes(w)); };
/** Earlier in the list when the name starts with what was typed. */
const rank = (title: string, q: string) => (title.toLowerCase().startsWith(q) ? 0 : title.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) ? 1 : 2);

const GROUP: Record<Hit['kind'], string> = { page: 'PAGES', person: 'PEOPLE', plant: 'PLANTS' };
const item: CSSProperties = { display: 'flex', alignItems: 'baseline', gap: 10, width: '100%', padding: '9px 12px', border: 0, borderRadius: 10, background: 'none', font: 'inherit', color: 'var(--ink)', cursor: 'pointer', textAlign: 'left' };

export function GoTo({ pages, plantSheets }: { pages: GoToPage[]; /** Whether this person may open a plant's attendance sheet. */ plantSheets: boolean }) {
  const { emps, setView, openProfile } = useStore();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const box = useRef<HTMLInputElement>(null);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey)) { e.preventDefault(); box.current?.focus(); box.current?.select(); }
    };
    const onDown = (e: MouseEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('keydown', onKey); window.addEventListener('mousedown', onDown);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('mousedown', onDown); };
  }, []);

  const plants = useMemo(() => [...new Set(emps.filter((e) => !e.exit?.left).map((e) => e.location).filter((l) => l && l !== '—'))].sort(), [emps]);
  const hits = useMemo<Hit[]>(() => {
    const ws = words(q); const first = ws[0] ?? '';
    if (ws.length === 0) return [];
    const by = (a: Hit, b: Hit) => rank(a.title, first) - rank(b.title, first) || a.title.localeCompare(b.title);
    const pageHits = pages.filter((p) => fits(`${p.label} ${p.section}`, ws)).map((p): Hit => ({ id: `page:${p.key}`, kind: 'page', title: p.label, sub: p.section, go: () => setView(p.key) })).sort(by).slice(0, 6);
    const plantHits = plantSheets ? plants.filter((l) => fits(l, ws)).map((l): Hit => ({
      id: `plant:${l}`, kind: 'plant', title: l, sub: 'Attendance register',
      go: () => { try { sessionStorage.setItem(PLANT_SHEET_KEY, l); } catch { /* private mode: the event below still opens it */ } setView('attendanceregister'); window.dispatchEvent(new CustomEvent(PLANT_SHEET_EVENT, { detail: l })); },
    })).sort(by).slice(0, 5) : [];
    const personHits = emps.filter((e) => fits(`${e.name} ${e.employeeId}`, ws)).map((e): Hit => ({ id: `person:${e.id}`, kind: 'person', title: e.name, sub: [e.employeeId !== '—' ? e.employeeId : '', e.role !== '—' ? e.role : '', e.location !== '—' ? e.location : ''].filter(Boolean).join(' · '), go: () => openProfile(e.id) })).sort(by).slice(0, 7);
    return [...pageHits, ...plantHits, ...personHits];
  }, [q, pages, plants, plantSheets, emps]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (h: Hit | undefined) => { if (!h) return; h.go(); setQ(''); setOpen(false); box.current?.blur(); };
  const rows: ReactNode[] = [];
  let last: Hit['kind'] | null = null;
  hits.forEach((h, i) => {
    if (h.kind !== last) { last = h.kind; rows.push(<div key={`g:${h.kind}`} style={{ padding: '8px 12px 4px', fontSize: 11, fontWeight: 600, letterSpacing: '.06em', color: 'var(--ink-3)' }}>{GROUP[h.kind]}</div>); }
    rows.push(
      <button key={h.id} type="button" role="option" aria-selected={i === at} onMouseEnter={() => setAt(i)} onClick={() => choose(h)} style={{ ...item, background: i === at ? 'var(--surface-2)' : 'none' }}>
        <span style={{ fontSize: 14, fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{h.title}</span>
        <span style={{ fontSize: 12.5, color: 'var(--ink-3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flex: 1 }}>{h.sub}</span>
      </button>,
    );
  });

  return (
    <div ref={wrap} style={{ position: 'relative', flex: 1, minWidth: 0, maxWidth: 460 }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, height: 40, padding: '0 14px', borderRadius: 999, border: `1px solid ${open ? 'var(--accent)' : 'var(--line)'}`, background: 'var(--surface)', color: 'var(--ink-3)' }}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.2-3.2" /></svg>
        <input ref={box} value={q} placeholder="Go to a page, person or plant" aria-label="Go to a page, person or plant" role="combobox" aria-expanded={open && hits.length > 0} aria-controls="goto-list" autoComplete="off" spellCheck={false}
          onChange={(e) => { setQ(e.target.value); setAt(0); setOpen(true); }} onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => Math.min(hits.length - 1, i + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
            else if (e.key === 'Enter') { e.preventDefault(); choose(hits[at] ?? hits[0]); }
            else if (e.key === 'Escape') { setQ(''); setOpen(false); box.current?.blur(); }
          }}
          style={{ flex: 1, minWidth: 0, border: 0, outline: 'none', background: 'none', font: 'inherit', fontSize: 14, color: 'var(--ink)' }} />
      </label>
      {open && q.trim() && (
        <div id="goto-list" role="listbox" style={{ position: 'absolute', top: 48, left: 0, right: 0, zIndex: 45, maxHeight: 'min(460px, 70vh)', overflowY: 'auto', padding: 6, borderRadius: 16, border: '1px solid var(--line)', background: 'var(--surface)', boxShadow: 'var(--shadow-lg)' }}>
          {hits.length === 0 ? <div style={{ padding: '14px 12px', fontSize: 13.5, color: 'var(--ink-3)' }}>Nothing matches “{q.trim()}”.</div> : rows}
        </div>
      )}
    </div>
  );
}
