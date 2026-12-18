// Suwi › Memory: the notes Suwi follows at this company, as HR taught them in chat (a confirmed card) or wrote here:
// what words mean here, how things are done, corrections, and how answers should look. Everyone sees the company's
// notes and their own; a dashboard admin changes the company's, anyone their own. Reads and saves /suwi/notes.
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { useStore } from '../store';
import { ApiError } from '../../services/http';
import { Card, LoadError, SkeletonRows } from '../ui';
import { addSuwiNote, deleteSuwiNote, editSuwiNote, getSuwiNotes, type SuwiNote, type SuwiNoteKind } from '../../services/suwi';

const when = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const ORDER: SuwiNoteKind[] = ['term', 'rule', 'correction', 'preference'];

export function SuwiMemory() {
  const s = useStore();
  const [notes, setNotes] = useState<SuwiNote[] | null>(null);
  const [kinds, setKinds] = useState<{ key: SuwiNoteKind; label: string }[]>([]);
  const [canAddForEveryone, setCanAddForEveryone] = useState(false);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<{ id: string; text: string; kind: SuwiNoteKind } | null>(null);
  const [adding, setAdding] = useState<{ text: string; kind: SuwiNoteKind; for: 'everyone' | 'me' } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = () => {
    setFailed(false); setNotes(null);
    getSuwiNotes().then((r) => { setNotes(r.notes); setKinds(r.kinds); setCanAddForEveryone(r.canAddForEveryone); }).catch(() => setFailed(true));
  };
  useEffect(load, []);

  const run = async (id: string, job: () => Promise<void>, done: string) => {
    setBusy(id);
    try { await job(); s.flash(done); } catch (e) { s.flash(e instanceof ApiError ? e.message : 'Could not save', 'error'); } finally { setBusy(null); }
  };
  const save = (n: SuwiNote) => editing && run(n.id, async () => {
    const saved = await editSuwiNote(n.id, { text: editing.text, kind: editing.kind });
    setNotes((xs) => (xs ?? []).map((x) => (x.id === n.id ? saved : x))); setEditing(null);
  }, 'Saved: Suwi follows it from the next question');
  const remove = (n: SuwiNote) => run(n.id, async () => {
    await deleteSuwiNote(n.id);
    setNotes((xs) => (xs ?? []).filter((x) => x.id !== n.id));
  }, 'Removed: Suwi no longer follows it');
  const add = () => adding && run('new', async () => {
    const saved = await addSuwiNote(adding);
    setNotes((xs) => [saved, ...(xs ?? [])]); setAdding(null);
  }, 'Added: Suwi follows it from the next question');

  const label = (k: SuwiNoteKind) => kinds.find((x) => x.key === k)?.label ?? k;
  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 1000 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 13, color: 'var(--ink-2)' }}>Teach Suwi in chat (“no, GM shift means General”, “always show a table”) or add a note here.</span>
        {!adding && <button type="button" style={{ ...primary, marginLeft: 'auto' }} onClick={() => setAdding({ text: '', kind: 'term', for: canAddForEveryone ? 'everyone' : 'me' })}>Add a note</button>}
      </div>

      {adding && (
        <Card padded>
          <div style={{ display: 'grid', gap: 10 }}>
            <textarea style={{ ...input, height: 64, padding: 10 }} value={adding.text} maxLength={240} placeholder="“GM shift” means the General shift template." onChange={(e) => setAdding({ ...adding, text: e.target.value })} />
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <select style={{ ...input, width: 'auto' }} value={adding.kind} onChange={(e) => setAdding({ ...adding, kind: e.target.value as SuwiNoteKind })}>
                {ORDER.map((k) => <option key={k} value={k}>{label(k)}</option>)}
              </select>
              <select style={{ ...input, width: 'auto' }} value={adding.for} onChange={(e) => setAdding({ ...adding, for: e.target.value as 'everyone' | 'me' })}>
                {canAddForEveryone && <option value="everyone">For everyone here</option>}
                <option value="me">Only for me</option>
              </select>
              <button type="button" style={primary} disabled={busy === 'new' || adding.text.trim().length < 8} onClick={() => void add()}>Save</button>
              <button type="button" style={ghost} onClick={() => setAdding(null)}>Cancel</button>
            </div>
          </div>
        </Card>
      )}

      {failed ? <Card><LoadError text="Suwi's memory could not be loaded." onRetry={load} /></Card>
        : notes === null ? <Card><SkeletonRows rows={4} cols={3} avatar={false} /></Card>
          : notes.length === 0 ? <Card padded><div style={{ fontSize: 13.5, color: 'var(--ink-2)' }}>Nothing yet. When you correct Suwi or tell it how you like things, it offers to remember, and the note shows up here.</div></Card>
            : ORDER.filter((k) => notes.some((n) => n.kind === k)).map((k) => (
              <Card key={k} padded>
                <div style={sectionLabel}>{label(k)}</div>
                <div style={{ display: 'grid' }}>
                  {notes.filter((n) => n.kind === k).map((n) => (
                    <div key={n.id} style={{ padding: '10px 0', borderTop: '1px solid var(--line)', display: 'grid', gap: 6 }}>
                      {editing?.id === n.id ? (
                        <>
                          <textarea style={{ ...input, height: 56, padding: 10 }} value={editing.text} maxLength={240} onChange={(e) => setEditing({ ...editing, text: e.target.value })} />
                          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                            <select style={{ ...input, width: 'auto' }} value={editing.kind} onChange={(e) => setEditing({ ...editing, kind: e.target.value as SuwiNoteKind })}>
                              {ORDER.map((x) => <option key={x} value={x}>{label(x)}</option>)}
                            </select>
                            <button type="button" style={primary} disabled={busy === n.id || editing.text.trim().length < 8} onClick={() => void save(n)}>Save</button>
                            <button type="button" style={ghost} onClick={() => setEditing(null)}>Cancel</button>
                          </div>
                        </>
                      ) : (
                        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                          <div style={{ flex: 1, minWidth: 240 }}>
                            <div style={{ fontSize: 14 }}>{n.text}</div>
                            <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 3 }}>
                              {n.for === 'everyone' ? 'For everyone' : 'Only for you'} · {n.savedBy}, {when(n.savedAt)}{n.source === 'chat' ? ' in chat' : ''}
                              {n.reviewedAt ? ` · changed by ${n.reviewedBy ?? 'someone'}, ${when(n.reviewedAt)}` : ''}
                            </div>
                          </div>
                          {n.canEdit && (
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button type="button" style={ghost} onClick={() => setEditing({ id: n.id, text: n.text, kind: n.kind })}>Edit</button>
                              <button type="button" style={ghost} disabled={busy === n.id} onClick={() => void remove(n)}>Remove</button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </Card>
            ))}
    </div>
  );
}

const sectionLabel: CSSProperties = { fontSize: 11.5, fontWeight: 600, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink-3)', marginBottom: 6 };
const input: CSSProperties = { height: 36, padding: '0 10px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', fontFamily: 'inherit', fontSize: 13.5, width: '100%', boxSizing: 'border-box' };
const ghost: CSSProperties = { height: 32, padding: '0 12px', borderRadius: 999, border: '1px solid var(--line-2)', background: 'var(--surface)', color: 'var(--ink)', fontSize: 12.5, fontWeight: 500, cursor: 'pointer', font: 'inherit' };
const primary: CSSProperties = { height: 32, padding: '0 16px', borderRadius: 999, border: 'none', background: 'var(--accent)', color: 'var(--on-accent)', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', font: 'inherit' };
