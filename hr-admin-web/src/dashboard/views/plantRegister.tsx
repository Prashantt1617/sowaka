// A plant's attendance register, opened from anywhere a plant is named (30 Dec 2026, HR: "from Attendance by
// location I click a plant, its register opens, and so on"): the Go to box, Attendance by location, Headcount,
// Manpower costing, Monthly costing and a person's profile all ask the same way. The Attendance register page
// reads the ask when it opens, or at once if it is already open.
import type { CSSProperties } from 'react';
import { useStore } from '../store';
import { canOpen } from '../access';
import type { View } from '../theme';

export const PLANT_SHEET_KEY = 'sowaka.goto.plantSheet';
export const PLANT_SHEET_EVENT = 'sowaka:goto-plant-sheet';
export const NO_LOCATION = 'No location';
export type PlantAsk = { location: string; month?: string };

const isMonth = (m: unknown): m is string => typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
/** How the register names a place: people with nowhere set are under "No location". */
export const plantName = (location: string | null | undefined) => (location && location.trim() && location !== '—' ? location : NO_LOCATION);

/** Opens the register of one plant, on a month when one is given. */
export function askPlantRegister(setView: (v: View) => void, location: string, month?: string) {
  const ask: PlantAsk = { location: plantName(location), ...(isMonth(month) ? { month } : {}) };
  try { sessionStorage.setItem(PLANT_SHEET_KEY, JSON.stringify(ask)); } catch { /* private mode: the event below still opens it */ }
  setView('attendanceregister');
  window.dispatchEvent(new CustomEvent<PlantAsk>(PLANT_SHEET_EVENT, { detail: ask }));
}

/** The ask left for the register page, read once. */
export function takePlantAsk(): PlantAsk | null {
  try {
    const kept = sessionStorage.getItem(PLANT_SHEET_KEY);
    sessionStorage.removeItem(PLANT_SHEET_KEY);
    if (!kept) return null;
    const ask = JSON.parse(kept) as Partial<PlantAsk>;
    return typeof ask.location === 'string' && ask.location ? { location: ask.location, ...(isMonth(ask.month) ? { month: ask.month } : {}) } : null;
  } catch { return null; }
}

const link: CSSProperties = { border: 0, padding: 0, margin: 0, background: 'none', font: 'inherit', color: 'var(--accent-ink)', cursor: 'pointer', textAlign: 'left', maxWidth: '100%', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

/** A plant's name that opens its attendance register; plain text for someone who may not open the register. */
export function PlantLink({ location, month, label, style }: { location: string; month?: string; label?: string; style?: CSSProperties }) {
  const { user, setView } = useStore();
  const text = label ?? location;
  if (!canOpen(user, 'attendanceregister')) return <span style={style}>{text}</span>;
  return (
    <button type="button" title={`Attendance register of ${plantName(location)}`} style={{ ...link, ...style }}
      onKeyDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); askPlantRegister(setView, location, month); }}>{text}</button>
  );
}
