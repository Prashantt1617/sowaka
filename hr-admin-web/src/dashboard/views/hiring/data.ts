// Hiring's one copy of the company's openings, candidates and settings, shared by the Funnel,
// Openings, Candidates, Interviews and Setup › Hiring pages. Read once (again when HR comes back
// to the tab after a while); every change shows at once and is then saved, with Undo where it
// can be undone.
import { useSyncExternalStore } from 'react';
import { addCandidates, patchCandidates, readHiring, removeCandidates, saveHiringSettings, saveOpening } from '../../../services/hiring';
import type { Candidate, CandidateChange, HiringData, Opening, Settings } from '../../../services/hiring';
import { ApiError } from '../../../services/http';

type State = { data: HiringData | null; state: 'loading' | 'error' | 'ready'; lastBatch: string; at: number };
let S: State = { data: null, state: 'loading', lastBatch: '', at: 0 };
const subs = new Set<() => void>();
const set = (next: Partial<State>) => { S = { ...S, ...next }; subs.forEach((f) => f()); };
let loading: Promise<void> | null = null;

export function loadHiring(force = false): Promise<void> {
  if (loading) return loading;
  if (!force && S.data && Date.now() - S.at < 60_000) return Promise.resolve();
  loading = readHiring()
    .then((data) => set({ data, state: 'ready', at: Date.now() }))
    .catch(() => set({ state: S.data ? 'ready' : 'error' }))
    .finally(() => { loading = null; });
  return loading;
}

export function useHiring(): State {
  const s = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => S);
  if (!s.data && s.state === 'loading' && !loading) void loadHiring();
  return s;
}

// —— The toast with Undo ——
export type Notice = { text: string; undo?: () => void; error?: boolean; at: number };
let N: Notice | null = null;
const nsubs = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
export function notify(text: string, undo?: () => void, error = false) {
  N = { text, undo, error, at: Date.now() };
  nsubs.forEach((f) => f());
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { N = null; nsubs.forEach((f) => f()); }, undo ? 6000 : 2600);
}
export const useNotice = () => useSyncExternalStore((f) => { nsubs.add(f); return () => nsubs.delete(f); }, () => N);
export const dismiss = () => { N = null; nsubs.forEach((f) => f()); };
const failed = (e: unknown) => notify(e instanceof ApiError ? e.message : 'This could not be saved. Please try again.', undefined, true);

const put = (list: Candidate[]) => {
  if (!S.data) return;
  const by = new Map(list.map((c) => [c.id, c]));
  set({ data: { ...S.data, candidates: S.data.candidates.map((c) => by.get(c.id) ?? c) } });
};
export const hiringNow = () => S.data;
export const candidate = (id: string) => S.data?.candidates.find((c) => c.id === id);

/**
 * Changes candidates: shown at once, then saved. `msg` is the toast; with `undo` (the default) it
 * offers Undo, which puts back every field the change touched, history included.
 */
export async function change(rows: CandidateChange[], msg: string, undo = true): Promise<boolean> {
  if (!S.data || !rows.length) return false;
  const before = rows.map((r) => {
    const c = candidate(r.id);
    if (!c) return null;
    const keys = [...Object.keys(r).filter((k) => k !== 'id' && k !== 'addLog'), ...(r.addLog ? ['log'] : [])];
    return { id: c.id, ...Object.fromEntries(keys.map((k) => [k, (c as Record<string, unknown>)[k] ?? null])) } as CandidateChange;
  }).filter(Boolean) as CandidateChange[];
  const day = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  put(rows.map((r) => {
    const c = candidate(r.id)!;
    const { addLog, ...rest } = r;
    return { ...c, ...rest, log: addLog ? [...(rest.log ?? c.log), ...addLog.map((t) => ({ t, d: day }))] : rest.log ?? c.log } as Candidate;
  }).filter((c) => c.id));
  try {
    put(await patchCandidates(rows));
    notify(msg, undo ? () => { void change(before, 'Undone', false); } : undefined);
    return true;
  } catch (e) {
    failed(e);
    void loadHiring(true);
    return false;
  }
}

export async function add(rows: Partial<Candidate>[], batch: string): Promise<Candidate[]> {
  if (!S.data) return [];
  const added: Candidate[] = [];
  for (let i = 0; i < rows.length; i += 200) added.push(...await addCandidates(rows.slice(i, i + 200)));
  set({ data: { ...S.data, candidates: [...added, ...S.data.candidates] }, lastBatch: batch || S.lastBatch });
  return added;
}

export async function remove(ids: string[], msg: string) {
  if (!S.data) return;
  const gone = new Set(ids);
  set({ data: { ...S.data, candidates: S.data.candidates.filter((c) => !gone.has(c.id)) } });
  try { await removeCandidates(ids); notify(msg); } catch (e) { failed(e); void loadHiring(true); }
}

export async function upsertOpening(id: string | null, o: Partial<Opening>): Promise<Opening | null> {
  try {
    const saved = await saveOpening(id, o);
    if (S.data) set({ data: { ...S.data, openings: id ? S.data.openings.map((x) => (x.id === id ? saved : x)) : [saved, ...S.data.openings] } });
    return saved;
  } catch (e) {
    failed(e);
    return null;
  }
}

export async function saveSettings(s: Partial<Settings>, msg = 'Saved') {
  if (!S.data) return;
  const was = S.data.settings;
  set({ data: { ...S.data, settings: { ...was, ...s } } });
  try {
    const saved = await saveHiringSettings(s);
    if (S.data) set({ data: { ...S.data, settings: saved } });
    notify(msg);
  } catch (e) {
    if (S.data) set({ data: { ...S.data, settings: was } });
    failed(e);
  }
}

export const setResume = (id: string, resume: string) => { const c = candidate(id); if (c) put([{ ...c, resume, hasResume: true }]); };
