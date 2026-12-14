// Employee lifecycle › Applied candidates (company feature `appliedCandidates`): one apply link goes
// into every job post; whoever fills its form shows here, grouped by stage. What the page holds and
// how it behaves follow the "Applied candidates" design; how it is drawn is the dashboard's own: the
// shell's page head and its actions, cards, the toolbar's search, date range and pill select, the
// grid table, tags, pills, the drawer and the toast (ui.tsx / ds.ts), in the theme's colours.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useStore } from '../store';
import { ATTN_PILL } from '../theme';
import { Avatar, Card, CountLine, DateRange, EmptyRow, LoadError, PageActions, Pill, SearchInput, SelectBox, SkeletonRows, Tag, Th } from '../ui';
import type { LoadState } from '../ui';
import { SEG, TH, TR, btn, btnClass, cardNote, cardTitle, cellMuted, cellName, cellText, eyebrow, hint, note, segBtn, textareaStyle, toolbar } from '../ds';
import { IconChevronDown, IconExternal } from '../icons';
import { CloseButton, DrawerShell, InfoGrid } from '../drawers/shell';
import { InfoTip } from './InfoTip';
import { refreshApplicantsBadge } from '../applicantsBadge';
import { DIRECT, SOURCE_LABEL, STAGES, sourceName } from '../applicantWords';
import { listApplicants, patchApplicant } from '../../services/applicants';
import type { Applicant, ApplicantStage, ApplicantsData } from '../../services/applicants';
import { ApiError } from '../../services/http';

const COLS = '1.5fr 1fr 1.7fr 1fr 1fr .9fr';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number) => String(n).padStart(2, '0');
/** The day they applied, here (YYYY-MM-DD), for the date filter. */
const dayOf = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
/** "9 Dec 2026" */
const dateOf = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
const timeOf = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : `${two(d.getHours())}:${two(d.getMinutes())}`; };

const LinkIcon = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ flexShrink: 0 }}>
    <path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1" />
    <path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" />
  </svg>
);

export function Applicants() {
  const { flash } = useStore();
  const [data, setData] = useState<ApplicantsData | null>(null);
  const [state, setState] = useState<LoadState>('loading');
  const [src, setSrc] = useState('');
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [fsrc, setFsrc] = useState('');
  const [open, setOpen] = useState<Partial<Record<ApplicantStage, boolean>>>({});
  const [sel, setSel] = useState<string | null>(null);

  const load = useCallback(() => {
    listApplicants()
      .then((d) => { setData(d); setState('ready'); refreshApplicantsBadge(); })
      .catch(() => setState((s) => (s === 'ready' ? s : 'error')));
  }, []);
  // New candidates arrive while the page is open: read again every minute and when HR comes back to the tab.
  useEffect(() => {
    load();
    const timer = setInterval(load, 60_000);
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => { clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, [load]);

  const rows = useMemo(() => data?.applicants ?? [], [data]);
  const list = useMemo(() => {
    const text = q.trim().toLowerCase();
    return rows
      .filter((r) => (!text || `${r.name} ${r.phone} ${r.email}`.toLowerCase().includes(text))
        && (!from || dayOf(r.at) >= from) && (!to || dayOf(r.at) <= to)
        && (!fsrc || (fsrc === 'direct' ? !r.source : r.source === fsrc)))
      .sort((a, b) => b.at.localeCompare(a.at));
  }, [rows, q, from, to, fsrc]);

  const link = data ? data.link + (src ? `?from=${src}` : '') : '';
  // The same form on this address, so the preview opens wherever the dashboard itself is open.
  const preview = data ? `${window.location.origin}/apply?c=${encodeURIComponent(data.slug)}${src ? `&from=${src}` : ''}&preview=1` : '';
  const copy = async () => {
    if (!link) return;
    try { await navigator.clipboard.writeText(link); flash('Apply link copied'); } catch { flash(`Copy this link: ${link}`, 'error'); }
  };

  const change = async (id: string, patch: { stage?: ApplicantStage; note?: string }, done: string) => {
    const before = rows.find((r) => r.id === id);
    if (!before) return;
    setData((d) => (d ? { ...d, applicants: d.applicants.map((r) => (r.id === id ? { ...r, ...patch } : r)) } : d));
    try {
      await patchApplicant(id, patch);
      flash(done);
      if (patch.stage) refreshApplicantsBadge();
    } catch (e) {
      setData((d) => (d ? { ...d, applicants: d.applicants.map((r) => (r.id === id ? before : r)) } : d));
      flash(e instanceof ApiError ? e.message : 'Could not save the change. Try again.', 'error');
    }
  };

  const sources = data?.sources ?? [];
  const week = rows.filter((r) => Date.now() - new Date(r.at).getTime() < 7 * 86_400_000).length;
  const stat = !rows.length ? 'Nobody has applied yet' : `${rows.length} ${rows.length === 1 ? 'person has' : 'people have'} applied · ${week} this week`;
  const picked = sel ? rows.find((r) => r.id === sel) ?? null : null;

  return (
    <div>
      {data && (
        <PageActions>
          <a href={preview} target="_blank" rel="noopener noreferrer" className={btnClass()} style={{ ...btn(), textDecoration: 'none' }}>
            <IconExternal size={15} stroke="currentColor" />Preview form
          </a>
          <button type="button" onClick={copy} className={btnClass('primary')} style={btn('primary')}><LinkIcon />Copy apply link</button>
        </PageActions>
      )}

      <Card padded style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <h2 style={cardTitle}>Your apply link</h2>
            <InfoTip label="Your apply link" text="Paste this link into every job post on Naukri, LinkedIn or anywhere else. Anyone who fills the form shows up below as a new candidate. Pick where you are posting so you can see which site candidates came from." />
          </div>
          {state === 'ready' && <span style={cardNote}>{stat}</span>}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <div className="ds-field" style={{ flex: '1 1 320px', minWidth: 0, height: 40, borderRadius: 999, border: '1px solid var(--line-2)', background: 'var(--surface)', display: 'flex', alignItems: 'center', gap: 8, padding: '0 4px 0 14px', color: 'var(--ink-3)' }}>
            <LinkIcon />
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 13, color: 'var(--ink-2)' }}>
              {data ? <>{data.link}{src && <>?from=<b style={{ color: 'var(--ink)' }}>{src}</b></>}</> : ' '}
            </span>
            <button type="button" onClick={copy} disabled={!data} className={btnClass('primary')} style={btn('primary', 'sm')}>Copy</button>
          </div>
          <span style={{ ...hint, marginLeft: 4 }}>Posting on</span>
          <SelectBox value={src} onChange={setSrc}>
            <option value="">All job posts</option>
            {sources.map((k) => <option key={k} value={k}>{SOURCE_LABEL[k] ?? k}</option>)}
          </SelectBox>
        </div>
      </Card>

      <Card padded>
        <div style={toolbar}>
          <SearchInput value={q} onChange={setQ} placeholder="Search name, phone or email" width={280} />
          <DateRange from={from} to={to} onFrom={setFrom} onTo={setTo} />
          <SelectBox value={fsrc} onChange={setFsrc}>
            <option value="">All sources</option>
            {sources.map((k) => <option key={k} value={k}>{SOURCE_LABEL[k] ?? k}</option>)}
            <option value="direct">{DIRECT}</option>
          </SelectBox>
          {state === 'ready' && <span style={{ marginLeft: 'auto' }}><CountLine shown={list.length} total={rows.length} noun="candidates" /></span>}
        </div>

        {state === 'loading' && <SkeletonRows rows={4} cols={3} avatar={false} rowHeight={50} pad={4} />}
        {state === 'error' && <LoadError text="The candidates could not be loaded." onRetry={() => { setState('loading'); load(); }} />}
        {state === 'ready' && !rows.length && <EmptyRow text="No applications yet. Copy the apply link above and add it to your job posts." />}
        {state === 'ready' && rows.length > 0 && STAGES.map((stage) => {
          const group = list.filter((r) => r.stage === stage.key);
          const isOpen = open[stage.key] === true;
          return (
            <div key={stage.key} style={{ borderTop: '1px solid var(--line)' }}>
              <button type="button" aria-expanded={isOpen} onClick={() => setOpen((o) => ({ ...o, [stage.key]: !isOpen }))} style={stageRow}>
                <span aria-hidden style={{ width: 9, height: 9, borderRadius: '50%', background: stage.dot, flexShrink: 0 }} />
                <span style={{ fontSize: 14, fontWeight: 500 }}>{stage.label}</span>
                <span style={cellMuted}>{group.length}</span>
                {stage.key === 'new' && group.length > 0 && <Pill label="To call" tone={ATTN_PILL} dot={false} />}
                <IconChevronDown size={16} stroke="var(--ink-3)" style={{ marginLeft: 'auto', transform: isOpen ? 'rotate(180deg)' : undefined, transition: 'transform .2s' }} />
              </button>
              {isOpen && (group.length ? (
                <div style={{ overflowX: 'auto', paddingBottom: 14 }}>
                  <div style={{ minWidth: 820 }}>
                    <div style={TH(COLS)}>
                      <Th>Candidate</Th><Th>Phone</Th><Th>Email</Th><Th>Role</Th><Th>Source</Th><Th>Applied on</Th>
                    </div>
                    {group.map((r, i) => (
                      <div key={r.id} role="button" tabIndex={0} className="dc-row" onClick={() => setSel(r.id)}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSel(r.id); } }}
                        style={{ ...TR(COLS, i === group.length - 1), cursor: 'pointer' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                          <Avatar name={r.name} size={32} font={13} />
                          <span style={{ ...cellName, ...clip }}>{r.name}</span>
                        </div>
                        <div style={{ ...cellText, ...clip }}>+91 {r.phone}</div>
                        <div style={{ ...cellText, ...clip }} title={r.email}>{r.email}</div>
                        <div style={{ ...cellText, ...clip }}>{r.role || '—'}</div>
                        <div style={{ minWidth: 0 }}><Tag>{sourceName(r.source)}</Tag></div>
                        <div style={{ ...cellText, ...clip }}>{dateOf(r.at)}</div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : <div style={{ ...cellMuted, padding: '0 4px 18px' }}>Nobody here for these filters.</div>)}
            </div>
          );
        })}
        {rows.some((r) => r.sample) && <div style={{ ...cardNote, textAlign: 'right', paddingTop: 10 }}>Sample candidates for the demo</div>}
      </Card>

      {picked && <CandidateDrawer key={picked.id} r={picked} rows={rows} onClose={() => setSel(null)} onChange={change} />}
    </div>
  );
}

const clip: CSSProperties = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const stageRow: CSSProperties = {
  width: '100%', display: 'flex', alignItems: 'center', gap: 10, background: 'none', border: 'none', padding: '14px 4px',
  textAlign: 'left', cursor: 'pointer', color: 'var(--ink)', font: 'inherit',
};
const plainLink: CSSProperties = { color: 'inherit', textDecoration: 'none' };

function CandidateDrawer({ r, rows, onClose, onChange }: {
  r: Applicant; rows: Applicant[]; onClose: () => void;
  onChange: (id: string, patch: { stage?: ApplicantStage; note?: string }, done: string) => void;
}) {
  const [draft, setDraft] = useState(r.note);
  // What was last sent, so a blur and then a close do not save the same note twice.
  const saved = useRef(r.note);
  const saveNote = () => {
    const text = draft.trim();
    if (text === saved.current.trim()) return;
    saved.current = text;
    onChange(r.id, { note: text }, 'Note saved');
  };
  const close = () => { saveNote(); onClose(); };
  // Someone who applied before, by the same email or phone number.
  const earlier = rows.filter((x) => x.id !== r.id && (x.email.toLowerCase() === r.email.toLowerCase() || x.phone === r.phone));
  const sameEmail = earlier.length > 0 && earlier[0].email.toLowerCase() === r.email.toLowerCase();
  const time = timeOf(r.at);
  return (
    <DrawerShell onClose={close} onEscape={close} label="Candidate details">
      <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 }}>
        <Avatar name={r.name} size={42} font={15} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 600, lineHeight: 1.5, color: 'var(--ink)' }}>{r.name}</div>
          <div style={{ fontSize: 11.5, color: 'var(--ink-3)', fontWeight: 400, lineHeight: 1.5 }}>{r.role || 'Role not chosen'}</div>
        </div>
        <CloseButton onClose={close} />
      </div>
      <div style={{ padding: 20 }}>
        {earlier.length > 0 && (
          <div style={{ ...note, marginBottom: 16 }}>
            Also applied on {earlier.map((p) => dateOf(p.at)).join(', ')} with the same {sameEmail ? 'email' : 'phone number'}.
          </div>
        )}
        <InfoGrid cells={[
          { label: 'Phone', value: <a href={`tel:+91${r.phone}`} style={plainLink}>+91 {r.phone}</a> },
          { label: 'Source', value: sourceName(r.source) },
          { label: 'Email', value: <a href={`mailto:${r.email}`} style={plainLink}>{r.email}</a>, wide: true },
          { label: 'Applied on', value: `${dateOf(r.at)}${time ? `, ${time}` : ''}`, wide: true },
        ]} />
        <div style={{ ...eyebrow, marginBottom: 8 }}>Stage</div>
        <div role="group" aria-label="Stage" style={{ ...SEG, display: 'flex', flexWrap: 'nowrap', marginBottom: 20 }}>
          {STAGES.map((s) => {
            const on = s.key === r.stage;
            return (
              <button key={s.key} type="button" aria-pressed={on} onClick={() => { if (!on) onChange(r.id, { stage: s.key }, `Moved to ${s.label}`); }}
                style={{ ...segBtn(on), flex: 1, justifyContent: 'center', padding: '0 6px' }}>
                {s.label}
              </button>
            );
          })}
        </div>
        <div style={{ ...eyebrow, marginBottom: 8 }}>Notes</div>
        <textarea value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={saveNote} maxLength={2000} placeholder="Add a note after the call"
          aria-label="Notes" className="ds-inp" style={{ ...textareaStyle, minHeight: 96 }} />
      </div>
    </DrawerShell>
  );
}
