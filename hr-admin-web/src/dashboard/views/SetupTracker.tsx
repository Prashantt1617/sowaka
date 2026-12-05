// Setup › Setup tracker — what still needs an answer about the company's people, one
// at a time: a name, a short question, and a button or a box. An answer is saved on
// the person at once (the server does it through the profile's own services) and the
// list moves on. The second tab says how each part of the setup stands.
//
// Policies and templates (attendance, leave, payroll, KPIs) are never asked here:
// those are set up with the company on a call.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useStore } from '../store';
import { ApiError } from '../../services/http';
import { ListPending } from '../ui';
import type { LoadState } from '../ui';
import './people.css';
import {
  answerSetupItem, getSetupTracker, reopenSetupItem, uploadSetupItem,
  type SetupAnswerBody, type SetupAreaDTO, type SetupGroupKey, type SetupItemDTO, type SetupTrackerDTO,
} from '../../services/hrms';

type Show = 'open' | 'skipped' | 'done';
const AREA: Record<SetupAreaDTO['state'], { label: string; bg: string; ink: string }> = {
  done: { label: 'Done', bg: 'var(--ok-bg)', ink: 'var(--ok)' },
  progress: { label: 'In progress', bg: 'var(--warn-bg)', ink: 'var(--warn)' },
  todo: { label: 'Not started', bg: 'var(--surface-2)', ink: 'var(--ink-2)' },
  call: { label: 'On the setup call', bg: 'var(--accent-soft)', ink: 'var(--accent-ink)' },
};

export function SetupTracker() {
  const s = useStore();
  const [data, setData] = useState<SetupTrackerDTO | null>(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<'todo' | 'status'>('todo');
  const [group, setGroup] = useState<SetupGroupKey | 'all'>('all');
  const [show, setShow] = useState<Show>('open');
  const [search, setSearch] = useState('');
  const [current, setCurrent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The server's refusal, kept with the question it was about: another question never shows it.
  const [refused, setRefused] = useState<{ id: string; text: string } | null>(null);

  const load = useCallback(async () => {
    try { setData(await getSetupTracker()); setFailed(false); }
    catch (e) { setFailed(true); s.flash(e instanceof ApiError ? e.message : 'Could not load the setup tracker', 'error'); }
  }, [s]);
  useEffect(() => { void load(); }, [load]);
  const state: LoadState = data ? 'ready' : failed ? 'error' : 'loading';

  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.items ?? []).filter((i) => i.status === show && (group === 'all' || i.group === group) && (!q || `${i.who} ${i.sub} ${i.ask}`.toLowerCase().includes(q)));
  }, [data, show, group, search]);
  const item = list.find((i) => i.id === current) ?? list[0] ?? null;
  const at = item ? list.indexOf(item) : -1;
  const error = item && refused?.id === item.id ? refused.text : '';

  /** Sends one answer; the list comes back whole, and the next question in view opens. */
  const send = async (run: () => Promise<SetupTrackerDTO>, said: string) => {
    if (!item || busy) return;
    setBusy(true); setRefused(null);
    const next = list[at + 1]?.id ?? list[at - 1]?.id ?? null;
    try {
      setData(await run());
      setCurrent(next);
      s.flash(said);
      // The roster the other pages read: a name, department or manager may just have changed.
      void s.reload();
    } catch (e) { setRefused({ id: item.id, text: e instanceof ApiError ? e.message : 'Could not save. Try again.' }); }
    finally { setBusy(false); }
  };
  const answer = (body: SetupAnswerBody, said = 'Saved') => send(() => answerSetupItem(item!.id, body), said);

  if (!data) return <section className="pd-card"><ListPending state={state} onRetry={() => { setFailed(false); void load(); }} rows={6} cols={3} avatar={false} rowHeight={52} /></section>;

  const total = data.items.length;
  const answered = data.totals.done;
  const count = (k: SetupGroupKey | 'all') => data.items.filter((i) => i.status === show && (k === 'all' || i.group === k)).length;
  const areasDone = data.status.filter((a) => a.state === 'done').length;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <div className="pd-seg" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'todo'} className={tab === 'todo' ? 'on' : ''} onClick={() => setTab('todo')}>Questions <span className="c">{data.totals.open}</span></button>
          <button type="button" role="tab" aria-selected={tab === 'status'} className={tab === 'status' ? 'on' : ''} onClick={() => setTab('status')}>Setup status <span className="c">{areasDone}/{data.status.length}</span></button>
        </div>
        {tab === 'todo' && total > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginLeft: 'auto', fontSize: 12.5, color: 'var(--ink-3)' }}>
            <span>{answered} of {total} done</span>
            <span aria-hidden style={{ width: 140, height: 6, borderRadius: 3, background: 'var(--line)', overflow: 'hidden' }}><i style={{ display: 'block', height: '100%', width: `${(answered / total) * 100}%`, background: 'var(--accent)', transition: 'width .25s' }} /></span>
          </div>
        )}
      </div>

      {tab === 'status' ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 12 }}>
          {data.status.map((a) => (
            <section key={a.key} className="pd-card" style={{ padding: 16, display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <b style={{ fontSize: 14.5, fontWeight: 600 }}>{a.name}</b>
                <span style={{ ...pill, background: AREA[a.state].bg, color: AREA[a.state].ink }}>{AREA[a.state].label}</span>
              </div>
              {a.state !== 'call' && <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>{a.line}</span>}
            </section>
          ))}
        </div>
      ) : (
        <div className="st-cols">
          <style>{'.st-cols{display:grid;gap:16px;grid-template-columns:minmax(0,1fr)}@media(min-width:1060px){.st-cols{grid-template-columns:minmax(0,5fr) minmax(0,6fr);align-items:start}.st-focus{position:sticky;top:12px;order:2}}.st-row{width:100%;display:flex;align-items:center;gap:12px;padding:10px 12px;border:0;border-top:1px solid var(--line);background:none;font:inherit;color:inherit;text-align:left;cursor:pointer}.st-row:first-child{border-top:0}.st-row:hover{background:var(--surface-2)}.st-row.on{background:var(--accent-soft)}.st-in{height:40px;border:1px solid var(--line-2);border-radius:10px;padding:0 12px;font:inherit;font-size:14px;color:var(--ink);background:var(--surface);min-width:0;flex:1 1 220px}.st-in:focus-visible{outline:2px solid var(--accent);outline-offset:1px}'}</style>

          <section className="pd-card st-focus" aria-live="polite" style={{ padding: 22 }}>
            {item ? (
              <Focus key={item.id} item={item} at={at + 1} of={list.length} busy={busy} error={error} data={data}
                onAnswer={answer}
                onUpload={(file) => send(() => uploadSetupItem(item.id, file), 'Added')}
                onReopen={() => send(() => reopenSetupItem(item.id), 'Opened again')}
                onStep={(d) => { setRefused(null); setCurrent(list[at + d]?.id ?? item.id); }} />
            ) : (
              <div style={{ textAlign: 'center', padding: '26px 8px' }}>
                <div aria-hidden style={{ width: 46, height: 46, borderRadius: '50%', background: 'var(--ok-bg)', color: 'var(--ok)', display: 'grid', placeItems: 'center', margin: '0 auto 12px', fontSize: 22 }}>✓</div>
                <b style={{ fontSize: 16, fontWeight: 600 }}>{show === 'open' ? (data.totals.open ? 'Nothing here' : 'All done') : 'Nothing here'}</b>
                <div style={{ fontSize: 13, color: 'var(--ink-3)', marginTop: 4 }}>{show === 'open' && !data.totals.open ? 'Nothing needs an answer.' : 'Try another group.'}</div>
              </div>
            )}
          </section>

          <section className="pd-card" style={{ padding: 16 }}>
            <div className="pd-chips" style={{ marginBottom: 10 }}>
              <button type="button" className={group === 'all' ? 'pd-chip sm on' : 'pd-chip sm'} onClick={() => setGroup('all')}>All <span className="c">{count('all')}</span></button>
              {data.groups.map((g) => <button key={g.key} type="button" className={group === g.key ? 'pd-chip sm on' : 'pd-chip sm'} onClick={() => setGroup(g.key)}>{g.name} <span className="c">{count(g.key)}</span></button>)}
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
              <div className="pd-seg">
                {([['open', 'To do', data.totals.open], ['skipped', 'Skipped', data.totals.skipped], ['done', 'Done', data.totals.done]] as const).map(([k, label, n]) => (
                  <button key={k} type="button" className={show === k ? 'on' : ''} onClick={() => { setShow(k); setCurrent(null); }}>{label} <span className="c">{n}</span></button>
                ))}
              </div>
              <label className="pd-field" style={{ marginLeft: 'auto', minWidth: 190, flex: '0 1 240px' }}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" aria-label="Search the list" />
              </label>
            </div>
            <div style={{ border: '1px solid var(--line)', borderRadius: 14, overflow: 'hidden', maxHeight: 560, overflowY: 'auto' }}>
              {list.length === 0 && <div className="pd-empty" style={{ padding: 22 }}>Nothing here.</div>}
              {list.map((i) => (
                <button key={i.id} type="button" className={i.id === item?.id ? 'st-row on' : 'st-row'} aria-current={i.id === item?.id} onClick={() => { setRefused(null); setCurrent(i.id); }}>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <b style={{ display: 'block', fontSize: 13.5, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.who}</b>
                    <span style={{ display: 'block', fontSize: 12, color: 'var(--ink-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.ask}</span>
                  </span>
                  {i.answer && <span style={{ ...pill, flex: 'none', maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', background: i.status === 'done' ? 'var(--ok-bg)' : 'var(--surface-2)', color: i.status === 'done' ? 'var(--ok)' : 'var(--ink-2)' }}>{said(i)}</span>}
                </button>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

/** The answer as the list shows it: Confirm reads "Confirmed", and what was typed after Edit reads as typed. */
function said(i: SetupItemDTO): string {
  const text = i.answer?.text ?? '';
  return text === 'Yes' ? 'Confirmed' : text.replace(/^No: /, '');
}

/** Where the box after Edit starts: the suggestion, or what is held now (a date is picked afresh). */
function startValue(i: SetupItemDTO): string {
  if (i.mode === 'suggest') return i.suggest ?? '';
  if (i.mode !== 'confirm' || !i.now || i.valueType === 'date' || i.valueType === 'select' || i.field === 'birthday') return '';
  return i.now;
}

/** One question: who, the question, what is held now, and the buttons or box that answer it. */
function Focus({ item, at, of, busy, error, data, onAnswer, onUpload, onReopen, onStep }: {
  item: SetupItemDTO; at: number; of: number; busy: boolean; error: string; data: SetupTrackerDTO;
  onAnswer: (body: SetupAnswerBody, said?: string) => void; onUpload: (file: File) => void; onReopen: () => void; onStep: (d: number) => void;
}) {
  // Which box is open: the right value after Edit, another value, or a new person as manager.
  const [open, setOpen] = useState<'' | 'value' | 'person'>(item.mode === 'fill' || item.mode === 'manager' ? 'value' : '');
  const [value, setValue] = useState(() => startValue(item));
  const [person, setPerson] = useState({ name: item.mode === 'manager' ? item.suggest ?? '' : '', email: '' });
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const groupName = data.groups.find((g) => g.key === item.group)?.name ?? '';
  const closed = item.status !== 'open';

  const kind = item.valueType ?? (item.field === 'birthday' ? 'date' : item.field === 'email' || item.field === 'personalEmail' ? 'email' : 'text');
  const names = item.field === 'department' || item.field === 'designation' ? data.lists[item.field] : [];
  const managers = data.people.filter((p) => p.userId !== item.userId);
  // A plain question changes no field: what is typed after Edit is kept with the answer.
  const saveValue = () => { if (value.trim()) onAnswer(item.mode === 'ask' ? { action: 'no', value: value.trim() } : { action: 'set', value: value.trim() }); };

  const box = (label: string) => (
    <div style={{ display: 'grid', gap: 6 }}>
      <label htmlFor="st-value" style={lbl}>{label}</label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {item.mode === 'manager' ? (
          <select id="st-value" className="st-in" value={value} onChange={(e) => setValue(e.target.value)}>
            <option value="">Choose a person</option>
            {managers.map((p) => <option key={p.userId} value={p.userId}>{p.name}{p.employeeId ? ` · ${p.employeeId}` : ''}</option>)}
          </select>
        ) : kind === 'select' ? (
          <select id="st-value" className="st-in" value={value} onChange={(e) => setValue(e.target.value)}>
            <option value="">Choose</option>
            {(item.options ?? []).map((o) => <option key={o}>{o}</option>)}
          </select>
        ) : (
          <input id="st-value" className="st-in" type={kind === 'date' ? 'date' : kind === 'email' ? 'email' : 'text'} value={value} list={names.length ? 'st-names' : undefined} autoComplete="off"
            onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') saveValue(); }} />
        )}
        {names.length > 0 && <datalist id="st-names">{names.map((n) => <option key={n} value={n} />)}</datalist>}
        <button type="button" className="pd-btn primary" disabled={busy || !value.trim()} onClick={saveValue}>Save</button>
      </div>
    </div>
  );
  const btn = (label: string, body: SetupAnswerBody, primary = false) => <button type="button" className={primary ? 'pd-btn big primary' : 'pd-btn big'} disabled={busy} onClick={() => onAnswer(body)}>{label}</button>;
  const skip = <button type="button" className="pd-btn big ghost" disabled={busy} onClick={() => onAnswer({ action: 'skip' }, 'Skipped')}>Skip</button>;
  const edit = <button type="button" className="pd-btn big" disabled={busy} aria-pressed={open === 'value'} onClick={() => setOpen('value')}>Edit</button>;

  let controls: ReactNode = null;
  if (closed) {
    controls = (
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <span style={{ ...pill, fontSize: 13, padding: '5px 12px', background: item.status === 'done' ? 'var(--ok-bg)' : 'var(--surface-2)', color: item.status === 'done' ? 'var(--ok)' : 'var(--ink-2)' }}>{item.answer ? said(item) : 'Skipped'}</span>
        <button type="button" className="pd-btn" disabled={busy} onClick={onReopen}>Answer again</button>
      </div>
    );
  } else if (item.mode === 'confirm') {
    controls = <>
      <div style={row}>{btn('Confirm', { action: 'yes' }, true)}{item.field && edit}{skip}</div>
      {open === 'value' && box('What should it be?')}
    </>;
  } else if (item.mode === 'suggest' || item.mode === 'ask') {
    // Confirm takes it as asked (a suggestion is applied); Edit opens the box for what it should be instead.
    controls = <>
      <div style={row}>{btn('Confirm', { action: 'yes' }, true)}{edit}{skip}</div>
      {open === 'value' && box('What should it be?')}
    </>;
  } else if (item.mode === 'choose') {
    controls = <>
      <div style={row}>
        {(item.options ?? []).map((o) => btn(o, { action: 'set', value: o }))}
        <button type="button" className="pd-btn big" disabled={busy} aria-pressed={open === 'value'} onClick={() => setOpen('value')}>Other</button>
        {skip}
      </div>
      {open === 'value' && box('What should it be?')}
    </>;
  } else if (item.mode === 'merge') {
    const [a, b] = item.options ?? [];
    controls = <div style={row}>{btn('Keep both', { action: 'keep' })}{btn(`Use "${a}"`, { action: 'set', value: a })}{btn(`Use "${b}"`, { action: 'set', value: b })}{skip}</div>;
  } else if (item.mode === 'fill') {
    controls = <>
      {box(item.field === 'birthday' ? 'Date of birth' : 'Type it here')}
      <div style={row}>{btn('Not available', { action: 'none' })}{skip}</div>
    </>;
  } else if (item.mode === 'manager') {
    controls = <>
      {open === 'person' ? (
        <div style={{ display: 'grid', gap: 6 }}>
          <span style={lbl}>New person</span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input className="st-in" aria-label="Full name" placeholder="Full name" value={person.name} onChange={(e) => setPerson({ ...person, name: e.target.value })} />
            <input className="st-in" aria-label="Work email" type="email" placeholder="Work email" value={person.email} onChange={(e) => setPerson({ ...person, email: e.target.value })} />
            <button type="button" className="pd-btn primary" disabled={busy || !person.name.trim() || !person.email.trim()} onClick={() => onAnswer({ action: 'new', person: { name: person.name.trim(), email: person.email.trim() } }, 'Added')}>Add</button>
          </div>
        </div>
      ) : box('Pick their manager')}
      <div style={row}>
        <button type="button" className="pd-btn big" disabled={busy} onClick={() => setOpen(open === 'person' ? 'value' : 'person')}>{open === 'person' ? 'Pick from the list' : 'Add someone new'}</button>
        {btn('No manager', { action: 'none' })}{skip}
      </div>
    </>;
  } else if (item.mode === 'upload') {
    controls = <>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input ref={fileRef} type="file" accept="application/pdf,image/jpeg,image/png" aria-label="Choose a file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="st-in" style={{ padding: '8px 12px', height: 'auto' }} />
        <button type="button" className="pd-btn primary" disabled={busy || !file} onClick={() => file && onUpload(file)}>Upload</button>
      </div>
      <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>PDF, JPG or PNG, up to 10 MB</span>
      <div style={row}>{btn('Not available', { action: 'none' })}{skip}</div>
    </>;
  }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <span style={{ ...pill, background: 'var(--accent-soft)', color: 'var(--accent-ink)', fontWeight: 600 }}>{groupName}</span>
        <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>{at} of {of}</span>
      </div>
      <div>
        <h2 style={{ margin: 0, fontSize: 21, fontWeight: 600, letterSpacing: '-0.01em', lineHeight: 1.25 }}>{item.who}</h2>
        {item.sub && <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2 }}>{item.sub}</div>}
      </div>
      <p style={{ margin: 0, fontSize: 16, lineHeight: 1.45 }}>{item.ask}</p>
      {(item.now || item.hint) && (
        <div style={{ display: 'grid', gap: 4, background: 'var(--surface-2)', borderRadius: 12, padding: '10px 12px', fontSize: 13.5 }}>
          {item.now && <span><span style={{ color: 'var(--ink-3)' }}>Now: </span>{item.now}</span>}
          {item.hint && <span style={{ color: 'var(--ink-2)' }}>{item.hint}</span>}
        </div>
      )}
      {controls}
      {error && <div role="alert" style={{ fontSize: 13, color: 'var(--bad)' }}>{error}</div>}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
        <button type="button" className="pd-btn sm ghost" disabled={at <= 1} onClick={() => onStep(-1)}>‹ Back</button>
        <button type="button" className="pd-btn sm ghost" disabled={at >= of} onClick={() => onStep(1)}>Next ›</button>
      </div>
    </div>
  );
}

const pill: CSSProperties = { display: 'inline-block', flex: 'none', borderRadius: 999, padding: '3px 10px', fontSize: 11.5, fontWeight: 500, lineHeight: 1.5, whiteSpace: 'nowrap' };
const row: CSSProperties = { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' };
const lbl: CSSProperties = { fontSize: 12.5, fontWeight: 500, color: 'var(--ink-2)' };
