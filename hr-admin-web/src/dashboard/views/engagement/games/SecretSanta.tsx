// Engagement › Games › Secret Santa (company feature `secretSanta`): the card pinned above the
// games, and its page: set the budget and dates, see who has joined, add people from a sheet
// (where the company may), send the invite, draw names. Who gifts whom is shown only on request.
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  addBackSantaPerson, addSantaPeople, drawSantaNow, endSanta, getSanta, getSantaInvite, getSantaMatches, removeSantaPerson, resetSantaDemo, saveSantaEvent, sendSantaInvites, setSantaGroup,
  type SantaEventView, type SantaOverview, type SantaPersonRow, type SantaUploadOutcome, type SantaUploadResult,
} from '../../../../services/secret-santa';
import { ApiError } from '../../../../services/http';
import { useStore } from '../../../store';
import { EmptyRow, SearchInput } from '../../../ui';
import { IconChevronRight, IconDownload } from '../../../icons';
import { keyOf, readWorkbook } from '../../sheetRead';
import * as L from '../../look';
import { cardStyle } from './Analytics';

type On = Extract<SantaOverview, { on: true }>;

// ---------------------------------------------------------------- India time

const IST = 5.5 * 3_600_000;
const pad = (n: number) => String(n).padStart(2, '0');
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A moment as India's own date and time fields, whatever this computer is set to. */
const india = (ms: number) => new Date(ms + IST);
const indiaDate = (ms: number) => india(ms).toISOString().slice(0, 10);
const indiaTime = (ms: number) => { const d = india(ms); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
const dayText = (day: string) => { const d = new Date(`${day}T00:00:00Z`); return `${DAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };
const momentText = (iso: string) => {
  const ms = Date.parse(iso);
  const d = india(ms);
  const h = d.getUTCHours();
  return `${dayText(indiaDate(ms))}, ${h % 12 || 12}:${pad(d.getUTCMinutes())} ${h < 12 ? 'AM' : 'PM'}`;
};
const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');

function statusOf(event: SantaEventView | null): { text: string; tone: L.Tone } {
  if (!event) return { text: 'Not set up', tone: 'mute' };
  if (event.status === 'drawn') return { text: 'Names drawn', tone: 'ok' };
  if (event.status === 'short') return { text: 'Too few joined', tone: 'bad' };
  return { text: 'Open to join', tone: 'warn' };
}

function GiftTile({ size = 60 }: { size?: number }) {
  return (
    <span aria-hidden="true" style={{ width: size, height: size, flex: 'none', borderRadius: size * 0.24, display: 'grid', placeItems: 'center', background: 'radial-gradient(120% 90% at 30% 0%, #d9502c 0%, #B23500 50%, #7a1d08 100%)' }}>
      <svg width={size * 0.66} height={size * 0.66} viewBox="0 0 100 100">
        <rect x="18" y="46" width="64" height="46" rx="6" fill="#E8B04B" /><rect x="45" y="46" width="10" height="46" fill="#C9361A" />
        <rect x="12" y="34" width="76" height="16" rx="5" fill="#F2C46A" /><rect x="45" y="34" width="10" height="16" fill="#C9361A" />
        <path d="M50 34 C38 16 22 22 30 32 C34 36 44 35 50 34Z" fill="#C9361A" /><path d="M50 34 C62 16 78 22 70 32 C66 36 56 35 50 34Z" fill="#C9361A" />
        <circle cx="50" cy="33" r="4.5" fill="#9e2610" />
      </svg>
    </span>
  );
}

// ---------------------------------------------------------------- the card pinned above the games

export function SecretSantaCard({ data, onOpen }: { data: On; onOpen: () => void }) {
  const { event } = data;
  const people = data.people.filter((p) => p.state !== 'removed');
  const status = statusOf(event);
  const joined = people.filter((p) => p.state === 'in').length;
  return (
    <section style={cardStyle}>
      <div className="eg-row" style={{ padding: 0 }}>
        <button type="button" className="eg-open" onClick={onOpen} aria-label="Open Secret Santa">
          <GiftTile />
          <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
            <span className="eg-kind">Christmas event · pinned at the top of the Games tab</span>
            <span className="eg-name">Secret Santa</span>
            <span className="eg-sub">
              <span style={L.pill(status.tone)}><span style={L.pillDot} />{status.text}</span>
              {event && <span>· {joined} of {people.length} joined</span>}
              {event && <span>· budget {rupees(event.budget)}</span>}
              {event?.wishlistOpen && <span>· wishlist closes {momentText(event.closesAt)}</span>}
              {event && <span>· gift day {dayText(event.giftDay)}</span>}
            </span>
          </span>
        </button>
        <button type="button" className="lk-btn" style={event ? L.btnSm : L.btnSmPrimary} onClick={onOpen}>{event ? 'Manage' : 'Set up'}<IconChevronRight size={13} stroke="currentColor" /></button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- its page

type Filter = 'all' | 'in' | 'none' | 'out' | 'removed';
type Dialog = null | 'invite' | 'matches' | 'draw' | 'end' | 'reset';

export function SecretSantaPage({ data, onChange, onBack }: { data: On; onChange: (next: SantaOverview) => void; onBack: () => void }) {
  const { flash } = useStore();
  const { event } = data;
  // Everyone at the company is listed; those HR removed are counted only under Removed.
  const people = useMemo(() => data.people.filter((p) => p.state !== 'removed'), [data.people]);
  const removed = data.people.length - people.length;
  const groupNames = useMemo(() => [...new Set(people.map((p) => p.group).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [people]);
  const status = statusOf(event);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [removing, setRemoving] = useState<SantaPersonRow | null>(null);
  const [addingBack, setAddingBack] = useState('');
  // Adding people from a sheet happens in the People card itself, open from the start while there is nobody.
  const [adding, setAdding] = useState(data.canAddPeople && people.length === 0);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const counts = useMemo(() => ({
    in: people.filter((p) => p.state === 'in').length,
    out: people.filter((p) => p.state === 'out').length,
    none: people.filter((p) => p.state === 'none').length,
    wishes: people.filter((p) => p.state === 'in' && (p.wishes > 0 || p.note)).length,
    opened: people.filter((p) => p.opened).length,
  }), [people]);
  const needle = q.trim().toLowerCase();
  const shown = filter === 'removed' && removed === 0 ? 'all' : filter;
  const rows = (shown === 'removed' ? data.people : people).filter((p) => (shown === 'all' || p.state === shown) && (!needle || p.name.toLowerCase().includes(needle) || p.email.toLowerCase().includes(needle) || p.group.toLowerCase().includes(needle)));
  const drawn = event?.status === 'drawn';
  const addBack = async (p: SantaPersonRow) => {
    setAddingBack(p.userId);
    try {
      onChange(await addBackSantaPerson(p.userId));
      flash(`${p.name} is back in Secret Santa`);
    } catch (e) {
      flash(errorText(e), 'error');
    } finally {
      setAddingBack('');
    }
  };

  return (
    <div style={{ animation: 'fade .3s ease both' }}>
      <button type="button" className="lk-ghost" style={{ ...L.btnGhost, marginBottom: 12, paddingLeft: 6 }} onClick={onBack}>
        <IconChevronRight size={14} stroke="currentColor" style={{ transform: 'rotate(180deg)' }} />Back to games
      </button>

      <section style={cardStyle}>
        <div className="eg-head">
          <GiftTile size={72} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <h1>Secret Santa</h1>
              <span style={L.pill(status.tone)}><span style={L.pillDot} />{status.text}</span>
            </div>
          </div>
        </div>
        {event && (
          <div className="eg-meta">
            <div><small>Joined</small><b>{counts.in} of {people.length}</b></div>
            <div><small>Not answered</small><b>{counts.none}</b></div>
            <div><small>Not joining</small><b>{counts.out}</b></div>
            <div><small>Added a wishlist</small><b>{counts.wishes} of {counts.in}</b></div>
            {drawn && <div><small>Opened their name</small><b>{counts.opened} of {people.filter((p) => p.drawn).length}</b></div>}
          </div>
        )}
        {event?.status === 'short' && (
          <div style={{ ...L.note, marginTop: 16 }}>
            Only {counts.in} {counts.in === 1 ? 'person' : 'people'} had joined when the wishlist closed, so names were not drawn. It takes {data.minToDraw}. Set a later closing time below to open it again.
          </div>
        )}
      </section>

      <EventForm data={data} onChange={onChange} onDraw={() => setDialog('draw')} onEnd={() => setDialog('end')} onReset={data.demo ? () => setDialog('reset') : undefined} />

      <section style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
          <div style={L.cardTitle}>People</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {drawn && <button type="button" className="lk-btn" style={L.btnSm} onClick={() => setDialog('matches')}>Show matches</button>}
            {data.canAddPeople && !adding && <button type="button" className="lk-btn" style={L.btnSm} onClick={() => setAdding(true)}>Add people from Excel</button>}
            {event?.wishlistOpen && <button type="button" className="lk-btn-p" style={L.btnSmPrimary} onClick={() => setDialog('invite')}>Send invites</button>}
          </div>
        </div>
        {data.canAddPeople && adding && <UploadPanel onClose={() => setAdding(false)} onAdded={async () => onChange(await getSanta())} />}
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
          <div style={L.seg} role="tablist" aria-label="Show">
            {([['all', 'Everyone', people.length], ['in', 'Joined', counts.in], ['none', 'Not answered', counts.none], ['out', 'Not joining', counts.out], ...(removed ? [['removed', 'Removed', removed]] : [])] as [Filter, string, number][]).map(([k, l, n]) => (
              <button key={k} type="button" role="tab" aria-selected={shown === k} style={L.segBtn(shown === k)} onClick={() => setFilter(k)}>{l} <span style={L.segCount}>{n}</span></button>
            ))}
          </div>
          <span style={{ flex: 1 }} />
          <SearchInput value={q} onChange={setQ} placeholder="Search a name, email or group" width={280} />
        </div>
        {data.rings.length > 0 && <Rings rings={data.rings} drawn={drawn} />}
        <datalist id="ss-groups">{groupNames.map((g) => <option key={g} value={g} />)}</datalist>
        {people.length === 0 && shown !== 'removed' ? (
          <EmptyRow text={data.canAddPeople ? 'Nobody yet. Add your people from an Excel sheet.' : 'Your company has no people yet.'} />
        ) : rows.length === 0 ? (
          <EmptyRow text="Nobody matches." />
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={L.table}>
              <thead>
                <tr>
                  <th style={L.th}>Person</th><th style={L.th}>Team</th><th style={L.th}>Group</th><th style={L.th}>Secret Santa</th><th style={L.th}>Wishlist</th>
                  {drawn ? <th style={L.th}>Opened their name</th> : <th style={L.th}>Invite emailed</th>}
                  <th style={L.th} aria-label="Action" />
                </tr>
              </thead>
              <tbody>{rows.map((p) => (
                <Fragment key={p.userId}>
                  <PersonRow p={p} drawn={drawn} busy={addingBack === p.userId} onRemove={() => setRemoving(p)} onAddBack={() => void addBack(p)} onChange={onChange} />
                  {removing?.userId === p.userId && (
                    <RemoveInline p={p} onClose={() => setRemoving(null)}
                      run={async () => { onChange(await removeSantaPerson(p.userId)); flash(`${p.name} is out of Secret Santa`); }} />
                  )}
                </Fragment>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      {dialog === 'invite' && <InviteDialog onClose={() => setDialog(null)} onSent={(sent, asked) => { setDialog(null); flash(sent === asked ? `Invite emailed to ${sent} ${sent === 1 ? 'person' : 'people'}` : `Emailed ${sent} of ${asked}. The rest could not be sent.`, sent === asked ? 'ok' : 'error'); }} />}
      {dialog === 'matches' && <MatchesDialog onClose={() => setDialog(null)} />}
      {dialog === 'draw' && (
        <Confirm title="Draw names now?" action="Draw names" onClose={() => setDialog(null)}
          run={async () => { onChange(await drawSantaNow()); flash('Names are drawn'); }}>
          The wishlist closes now for everyone. The {counts.in} people who joined each get one colleague to gift, and nobody else can join after this.
        </Confirm>
      )}
      {dialog === 'reset' && (
        <Confirm title="Reset the demo?" action="Reset" onClose={() => setDialog(null)}
          run={async () => { onChange(await resetSantaDemo()); flash('Reset. Names are not drawn, and the wishlist is open again.'); }}>
          Names go back to not drawn and the wishlist opens again for two days. The demo colleagues stay joined with their wishlists; everyone else, Raghav included, goes back to not answered and their wishlist is cleared. Nothing is sent to anyone.
        </Confirm>
      )}
      {dialog === 'end' && (
        <Confirm title="End Secret Santa?" action="End it" danger onClose={() => setDialog(null)}
          run={async () => { onChange(await endSanta()); flash('Secret Santa has ended'); }}>
          It leaves the app for everyone{drawn ? ', and people can no longer see who they are gifting' : ''}. You can set up a new one afterwards.
        </Confirm>
      )}
    </div>
  );
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

function PersonRow({ p, drawn, busy, onRemove, onAddBack, onChange }: { p: SantaPersonRow; drawn: boolean; busy: boolean; onRemove: () => void; onAddBack: () => void; onChange: (next: SantaOverview) => void }) {
  const state = p.state === 'in' ? { text: 'Joined', tone: 'ok' as L.Tone }
    : p.state === 'out' ? { text: 'Not joining', tone: 'mute' as L.Tone }
    : p.state === 'removed' ? { text: 'Removed', tone: 'bad' as L.Tone }
    : { text: 'Not answered', tone: 'warn' as L.Tone };
  const wishes = p.state !== 'in' ? '—' : p.wishes === 0 && !p.note ? 'None yet' : [p.wishes ? `${p.wishes} ${p.wishes === 1 ? 'wish' : 'wishes'}` : '', p.note ? 'a note' : ''].filter(Boolean).join(' · ');
  return (
    <tr>
      <td style={L.td}><div style={L.cellName}>{p.name}</div><div style={L.cellSub}>{p.email}</div></td>
      <td style={L.td}>{p.department || '—'}</td>
      <td style={L.td}><GroupCell p={p} editable={!drawn && p.state !== 'removed'} onChange={onChange} /></td>
      <td style={L.td}><span style={L.pill(state.tone)}><span style={L.pillDot} />{state.text}</span></td>
      <td style={L.td}>{wishes}</td>
      <td style={L.td}>{p.state === 'removed' ? '—' : drawn ? (p.drawn ? (p.opened ? 'Yes' : 'Not yet') : '—') : p.invitedAt ? dayText(indiaDate(Date.parse(p.invitedAt))) : '—'}</td>
      <td style={{ ...L.td, textAlign: 'right', whiteSpace: 'nowrap' }}>
        {p.state === 'removed'
          ? <button type="button" className="lk-btn" style={{ ...L.btnSm, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={onAddBack}>{busy ? 'Adding…' : 'Add back'}</button>
          : !drawn && <button type="button" className="lk-ghost" style={{ ...L.btnGhost, color: 'var(--bad)' }} onClick={onRemove} aria-label={`Remove ${p.name} from Secret Santa`}>Remove</button>}
      </td>
    </tr>
  );
}

/** The groups names are drawn within: each ring with how many joined; small groups drawn together say so. */
function Rings({ rings, drawn }: { rings: { groups: string[]; joined: number }[]; drawn: boolean }) {
  const name = (g: string) => g || 'No group';
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', margin: '4px 0 12px' }}>
      <span style={{ fontSize: 12.5, color: 'var(--ink-3)', marginRight: 2 }}>{drawn ? 'Names were drawn within' : 'Names are drawn within'}</span>
      {rings.map((r) => (
        <span key={r.groups.join('|')} style={L.tag}>
          {r.groups.map(name).join(' + ')} · {r.joined} joined{r.groups.length > 1 ? ' · drawn together' : ''}
        </span>
      ))}
    </div>
  );
}

/** A person's group, changed in its own cell: an office, a department, anything HR types. */
function GroupCell({ p, editable, onChange }: { p: SantaPersonRow; editable: boolean; onChange: (next: SantaOverview) => void }) {
  const { flash } = useStore();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(p.group);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      onChange(await setSantaGroup(p.userId, value.trim()));
      setEditing(false);
    } catch (e) {
      flash(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  if (!editing) {
    if (!editable) return <>{p.group || '—'}</>;
    return (
      <button type="button" className="lk-ghost" style={{ ...L.btnGhost, paddingLeft: 0, color: p.group ? 'var(--ink)' : 'var(--accent-ink)', fontSize: 13 }}
        onClick={() => { setValue(p.group); setEditing(true); }} aria-label={`${p.group ? 'Change' : 'Add'} ${p.name}'s group`}>
        {p.group || 'Add group'}
      </button>
    );
  }
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
      <input style={{ ...L.input, height: 32, width: 150 }} list="ss-groups" autoFocus value={value} maxLength={60} placeholder="Gurgaon office" aria-label={`${p.name}'s group`}
        onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void save(); if (e.key === 'Escape') setEditing(false); }} />
      <button type="button" className="lk-btn-p" style={{ ...L.btnSmPrimary, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>
      <button type="button" className="lk-btn" style={L.btnSm} disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
    </div>
  );
}

/** "Remove …?" opened in the list itself, right under the person's row. */
function RemoveInline({ p, run, onClose }: { p: SantaPersonRow; run: () => Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async () => {
    setBusy(true);
    setErr('');
    try {
      await run();
      onClose();
    } catch (e) {
      setErr(errorText(e));
      setBusy(false);
    }
  };
  return (
    <tr>
      <td colSpan={7} style={{ ...L.td, paddingTop: 0 }}>
        <div role="region" aria-label={`Remove ${p.name}`} style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 14, background: 'var(--surface-2)', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <span style={{ fontSize: 14.5, fontWeight: 600, color: 'var(--ink)' }}>Remove {p.name}?</span>
          <div style={{ fontSize: 13.5, lineHeight: 1.55, color: 'var(--ink-2)' }}>
            {firstName(p.name)} won't be in the draw or get invite emails, and Secret Santa leaves their app. Their Sowaka login stays. You can add them back from Removed.
          </div>
          {err && <div role="alert" style={{ color: 'var(--bad)', fontSize: 13 }}>{err}</div>}
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={{ ...L.btnDanger, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={() => void go()}>{busy ? 'Removing…' : 'Remove'}</button>
            <button type="button" className="lk-btn" style={L.btnSm} disabled={busy} onClick={onClose}>Cancel</button>
          </div>
        </div>
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------- budget and dates

const BUDGETS = [500, 1000, 1500, 2000];

function EventForm({ data, onChange, onDraw, onEnd, onReset }: { data: On; onChange: (next: SantaOverview) => void; onDraw: () => void; onEnd: () => void; onReset?: () => void }) {
  const { flash } = useStore();
  const { event } = data;
  const drawn = event?.status === 'drawn';
  const start = () => {
    const closes = event ? Date.parse(event.closesAt) : Date.now() + 2 * 86_400_000;
    return {
      budget: event ? String(event.budget) : '',
      closeDate: indiaDate(closes),
      closeTime: event ? indiaTime(closes) : '16:00',
      giftDay: event ? event.giftDay : indiaDate(Date.now() + 7 * 86_400_000),
    };
  };
  const [f, setF] = useState(start);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // What the server holds is what the form shows, after a save, a draw or an end.
  const stamp = event ? `${event.id}|${event.budget}|${event.closesAt}|${event.giftDay}|${event.status}` : 'none';
  useEffect(() => { setF(start()); setErr(''); }, [stamp]); // eslint-disable-line react-hooks/exhaustive-deps

  const budget = Number(f.budget.replace(/[₹,\s]/g, ''));
  const fits = data.gifts.filter((g) => Number.isFinite(budget) && g.price <= budget);
  const changed = !event || String(event.budget) !== String(budget) || indiaDate(Date.parse(event.closesAt)) !== f.closeDate || indiaTime(Date.parse(event.closesAt)) !== f.closeTime || event.giftDay !== f.giftDay;
  const joined = data.people.filter((p) => p.state === 'in').length;

  const save = async () => {
    if (!Number.isInteger(budget) || budget < 100) return setErr('Enter a budget in whole rupees, ₹100 or more');
    if (!f.closeDate || !f.closeTime) return setErr('Pick when the wishlist closes');
    if (!f.giftDay) return setErr('Pick the gift day');
    setErr('');
    setBusy(true);
    try {
      onChange(await saveSantaEvent({ budget, closesAt: `${f.closeDate}T${f.closeTime}:00+05:30`, giftDay: f.giftDay }));
      flash(event ? 'Saved' : 'Secret Santa is on. It is now at the top of the Games tab.');
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section style={cardStyle}>
      <div style={{ ...L.cardTitle, marginBottom: 12 }}>Budget and dates</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 16, alignItems: 'start' }}>
        <div>
          <label htmlFor="ss-budget" style={L.label}>Budget per gift (₹)</label>
          <input id="ss-budget" style={L.input} inputMode="numeric" disabled={drawn} value={f.budget} placeholder="1000"
            onChange={(e) => setF((x) => ({ ...x, budget: e.target.value.replace(/[^\d]/g, '').slice(0, 6) }))} />
          {!drawn && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
              {BUDGETS.map((b) => <button key={b} type="button" style={L.chip(budget === b)} onClick={() => setF((x) => ({ ...x, budget: String(b) }))}>{rupees(b)}</button>)}
            </div>
          )}
        </div>
        <div>
          <span style={L.label}>Wishlist closes, names are drawn (India time)</span>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: 8 }}>
            <input aria-label="Wishlist closing date" style={L.input} type="date" disabled={drawn} value={f.closeDate} onChange={(e) => setF((x) => ({ ...x, closeDate: e.target.value }))} />
            <input aria-label="Wishlist closing time" style={L.input} type="time" disabled={drawn} value={f.closeTime} onChange={(e) => setF((x) => ({ ...x, closeTime: e.target.value }))} />
          </div>
        </div>
        <div>
          <label htmlFor="ss-gift-day" style={L.label}>Gift day</label>
          <input id="ss-gift-day" style={L.input} type="date" value={f.giftDay} onChange={(e) => setF((x) => ({ ...x, giftDay: e.target.value }))} />
        </div>
      </div>

      <div style={{ marginTop: 18 }}>
        <span style={L.label}>Gifts people can pick in this budget: {fits.length} of {data.gifts.length}, plus their own ideas</span>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {data.gifts.map((g) => {
            const on = fits.includes(g);
            return <span key={g.id} style={{ ...L.tag, opacity: on ? 1 : 0.45, textDecoration: on ? 'none' : 'line-through' }}>{g.name} · {rupees(g.price)}</span>;
          })}
        </div>
      </div>

      {err && <div role="alert" style={{ color: 'var(--bad)', fontSize: 13, marginTop: 14 }}>{err}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 18, alignItems: 'center' }}>
        <button type="button" className="lk-btn-p" style={{ ...L.btnSmPrimary, opacity: busy || !changed ? 0.6 : 1 }} disabled={busy || !changed} onClick={() => void save()}>
          {busy ? 'Saving…' : !event ? 'Start Secret Santa' : event.status === 'short' ? 'Save and open again' : 'Save changes'}
        </button>
        {event && !drawn && (
          <button type="button" className="lk-btn" style={{ ...L.btnSm, opacity: joined < data.minToDraw ? 0.6 : 1 }} disabled={joined < data.minToDraw} onClick={onDraw}
            title={joined < data.minToDraw ? `At least ${data.minToDraw} people must join first` : undefined}>Draw names now</button>
        )}
        {event && onReset && <button type="button" className="lk-btn" style={L.btnSm} onClick={onReset}>Reset demo</button>}
        <span style={{ flex: 1 }} />
        {event && <button type="button" style={L.btnDanger} onClick={onEnd}>End Secret Santa</button>}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- dialogs

function Sheet({ title, onClose, children, foot, width = 520 }: { title: string; onClose: () => void; children: ReactNode; foot: ReactNode; width?: number }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  // Drawn on the page body, not inside this page: the page's fade-in leaves a transform on it, which
  // pinned the box to the middle of the whole (long) page, far below the button that opened it.
  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 70, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px 14px' }}>
      <div onClick={onClose} style={{ position: 'absolute', inset: 0, background: 'var(--scrim)', animation: 'ovl .2s ease both' }} />
      <div role="dialog" aria-modal="true" aria-label={title} style={{ ...L.modalSheet, maxWidth: width }}>
        <div style={L.modalHeadBar}>
          <span style={L.modalTitle}>{title}</span>
          <button type="button" onClick={onClose} aria-label="Close" style={{ ...L.btnGhost, color: 'var(--ink-2)', fontSize: 18 }}>×</button>
        </div>
        <div style={{ ...L.modalBody, display: 'flex', flexDirection: 'column', gap: 14, overflowY: 'auto' }}>{children}</div>
        <div style={L.modalFootBar}>{foot}</div>
      </div>
    </div>,
    document.body,
  );
}

function Confirm({ title, action, danger, run, onClose, children }: { title: string; action: string; danger?: boolean; run: () => Promise<void>; onClose: () => void; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async () => {
    setBusy(true);
    setErr('');
    try {
      await run();
      onClose();
    } catch (e) {
      setErr(errorText(e));
      setBusy(false);
    }
  };
  return (
    <Sheet title={title} onClose={onClose} width={440} foot={<>
      <button type="button" style={danger ? { ...L.btnDanger, height: 32 } : L.btnSmPrimary} disabled={busy} onClick={() => void go()}>{busy ? 'Working…' : action}</button>
      <button type="button" style={L.btnSm} onClick={onClose}>Cancel</button>
    </>}>
      <div style={{ fontSize: 14, lineHeight: 1.55, color: 'var(--ink-2)' }}>{children}</div>
      {err && <div role="alert" style={{ color: 'var(--bad)', fontSize: 13 }}>{err}</div>}
    </Sheet>
  );
}

/** The invite as it will be sent, and to how many, before anything goes out. */
function InviteDialog({ onClose, onSent }: { onClose: () => void; onSent: (sent: number, asked: number) => void }) {
  const [preview, setPreview] = useState<{ count: number; subject: string; body: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { getSantaInvite().then(setPreview, (e) => setErr(errorText(e))); }, []);
  const send = async () => {
    setBusy(true);
    setErr('');
    try {
      const r = await sendSantaInvites();
      onSent(r.sent, r.asked);
    } catch (e) {
      setErr(errorText(e));
      setBusy(false);
    }
  };
  const n = preview?.count ?? 0;
  return (
    <Sheet title="Send invites" onClose={onClose} foot={<>
      <button type="button" style={{ ...L.btnSmPrimary, opacity: busy || n === 0 ? 0.6 : 1 }} disabled={busy || n === 0} onClick={() => void send()}>{busy ? 'Sending…' : n ? `Email ${n} ${n === 1 ? 'person' : 'people'}` : 'Nobody to email'}</button>
      <button type="button" style={L.btnSm} onClick={onClose}>Cancel</button>
    </>}>
      {!preview && !err && <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>Loading…</div>}
      {preview && (
        <>
          <div style={{ fontSize: 14, color: 'var(--ink-2)' }}>
            {n === 0 ? 'Everyone has already answered.' : `This goes to the ${n} ${n === 1 ? 'person who has' : 'people who have'} not answered yet, each with their own name and sign-in email.`}
          </div>
          <div style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 14, background: 'var(--surface-2)' }}>
            <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ink)', marginBottom: 8 }}>{preview.subject}</div>
            <div style={{ fontSize: 13, lineHeight: 1.55, color: 'var(--ink-2)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{preview.body}</div>
          </div>
        </>
      )}
      {err && <div role="alert" style={{ color: 'var(--bad)', fontSize: 13 }}>{err}</div>}
    </Sheet>
  );
}

const OUTCOME: Record<SantaUploadOutcome, string> = {
  added: 'Added',
  already: 'Already here',
  elsewhere: 'Email in use at another company',
  invalid: 'Left out',
  duplicate: 'Twice in the sheet',
  limit: 'Account limit reached',
  failed: 'Could not be added',
};
const COLUMNS = ['name', 'employee name', 'full name', 'email', 'work email', 'official email', 'email id', 'mail', 'phone', 'mobile', 'contact', 'phone number', 'mobile number', 'group', 'office', 'location', 'department'];

/** The sheet's columns, with one made-up row to show what goes where. */
const SHEET_FORMAT: { head: string; example: string }[] = [
  { head: 'Name', example: 'Asha Rao' },
  { head: 'Work email', example: 'asha.rao@yourcompany.com' },
  { head: 'Phone (optional)', example: '98765 43210' },
  { head: 'Group (optional)', example: 'Gurgaon office' },
];
const cellBox = { border: '1px solid var(--line)', padding: '8px 12px', fontSize: 13, textAlign: 'left' as const, whiteSpace: 'nowrap' as const };

/**
 * People from a sheet, in the People card itself: the format, an empty Excel to fill, the upload,
 * what was read, and what happened to each row. Each row becomes an account.
 */
function UploadPanel({ onClose, onAdded }: { onClose: () => void; onAdded: () => Promise<void> }) {
  const { flash } = useStore();
  const input = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<{ name: string; email: string; phone: string; group: string }[] | null>(null);
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [result, setResult] = useState<SantaUploadResult | null>(null);
  // The spreadsheet library is large and only read here: fetch it while HR picks a file.
  useEffect(() => { import('xlsx').catch(() => undefined); }, []);

  const template = async () => {
    try {
      const XLSX = await import('xlsx');
      const ws = XLSX.utils.aoa_to_sheet([SHEET_FORMAT.map((c) => c.head)]);
      ws['!cols'] = [{ wch: 28 }, { wch: 34 }, { wch: 18 }, { wch: 22 }];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'People');
      XLSX.writeFile(wb, 'Secret Santa people.xlsx');
    } catch {
      flash('Could not make the sheet', 'error');
    }
  };
  const read = async (file: File) => {
    setErr(''); setRows(null); setResult(null); setFileName(file.name);
    try {
      const XLSX = await import('xlsx');
      const got = readWorkbook(XLSX, XLSX.read(await file.arrayBuffer(), { cellDates: true }), COLUMNS);
      const headers = Object.keys(got.rows[0] ?? {}).filter((h) => h !== '__row');
      const find = (test: (k: string) => boolean) => headers.find((h) => test(keyOf(h)));
      const emailCol = find((k) => k.includes('email') || k === 'mail');
      const nameCol = find((k) => k.includes('name') && !k.includes('email'));
      const phoneCol = find((k) => k.includes('phone') || k.includes('mobile') || k.includes('contact'));
      const groupCol = find((k) => (k.includes('group') || k.includes('office') || k.includes('location') || k.includes('department')) && !k.includes('email'));
      if (got.rows.length === 0) return setErr(`${file.name} has no rows under its header. Fill it in and upload it again.`);
      if (!emailCol || !nameCol) return setErr('The sheet needs a "Name" column and a "Work email" column, as in the format above.');
      const list = (got.rows as Record<string, string>[]).map((r) => ({ name: String(r[nameCol] ?? '').trim(), email: String(r[emailCol] ?? '').trim(), phone: phoneCol ? String(r[phoneCol] ?? '').trim() : '', group: groupCol ? String(r[groupCol] ?? '').trim() : '' })).filter((r) => r.name || r.email);
      if (list.length === 0) return setErr(`${file.name} has no rows under its header. Fill it in and upload it again.`);
      if (list.length > 2000) return setErr('A sheet can hold up to 2,000 people. Split it and add each part.');
      setRows(list);
    } catch {
      setErr(`Could not read ${file.name}.`);
    }
  };
  const add = async () => {
    if (!rows) return;
    setBusy(true);
    setErr('');
    try {
      const done = await addSantaPeople(rows);
      setResult(done);
      setRows(null);
      setFileName('');
      // The list under this panel shows the new people at once.
      if (done.added > 0 || done.results.some((r) => r.message === 'Added back' || r.message === 'Group set')) await onAdded().catch(() => undefined);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const problems = result?.results.filter((r) => r.outcome !== 'added' && r.outcome !== 'already') ?? [];
  const already = result?.results.filter((r) => r.outcome === 'already').length ?? 0;
  const regrouped = result?.results.filter((r) => r.message === 'Group set').length ?? 0;

  return (
    <div role="region" aria-label="Add people from Excel" style={{ border: '1px solid var(--line)', borderRadius: 14, padding: 16, marginBottom: 16, background: 'var(--surface-2)', display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <span style={{ fontSize: 14.5, fontWeight: 600, color: 'var(--ink)' }}>Add people from Excel</span>
        <button type="button" className="lk-ghost" style={L.btnGhost} onClick={onClose}>Close</button>
      </div>

      <div>
        <span style={L.label}>Format of the sheet: one person a row. Each gets a Sowaka app login and an email with how to join</span>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', background: 'var(--surface)' }}>
            <thead><tr>{SHEET_FORMAT.map((c) => <th key={c.head} style={{ ...cellBox, fontWeight: 600, color: 'var(--ink)' }}>{c.head}</th>)}</tr></thead>
            <tbody><tr>{SHEET_FORMAT.map((c) => <td key={c.head} style={{ ...cellBox, color: 'var(--ink-3)' }}>{c.example}</td>)}</tr></tbody>
          </table>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button type="button" className="lk-btn" style={L.btnSm} onClick={() => void template()}><IconDownload size={13} stroke="currentColor" />Download the empty Excel</button>
        <button type="button" className={rows ? 'lk-btn' : 'lk-btn-p'} style={rows ? L.btnSm : L.btnSmPrimary} onClick={() => input.current?.click()}>{fileName ? 'Upload another file' : 'Upload the filled Excel'}</button>
        <input ref={input} type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void read(file); }} />
        {fileName && <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>{fileName}</span>}
      </div>

      {rows && (
        <>
          <div style={{ border: '1px solid var(--line)', borderRadius: 12, maxHeight: 280, overflow: 'auto', background: 'var(--surface)' }}>
            <table style={L.table}>
              <thead><tr><th style={L.th}>Name</th><th style={L.th}>Work email</th><th style={L.th}>Phone</th><th style={L.th}>Group</th></tr></thead>
              <tbody>
                {rows.slice(0, 200).map((r, i) => <tr key={i}><td style={L.td}>{r.name || '—'}</td><td style={L.td}>{r.email || '—'}</td><td style={L.td}>{r.phone || '—'}</td><td style={L.td}>{r.group || '—'}</td></tr>)}
              </tbody>
            </table>
            {rows.length > 200 && <div style={{ padding: '10px 14px', fontSize: 12.5, color: 'var(--ink-3)' }}>and {rows.length - 200} more</div>}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="lk-btn-p" style={{ ...L.btnSmPrimary, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={() => void add()}>{busy ? 'Adding…' : `Add ${rows.length} ${rows.length === 1 ? 'person' : 'people'}`}</button>
            <button type="button" className="lk-btn" style={L.btnSm} disabled={busy} onClick={() => { setRows(null); setFileName(''); }}>Clear</button>
          </div>
        </>
      )}

      {result && (
        <>
          <div role="status" style={{ fontSize: 14, lineHeight: 1.55, color: 'var(--ink)' }}>
            {result.added} {result.added === 1 ? 'person' : 'people'} added{already ? `, ${already} already here` : ''}{regrouped ? ` (${regrouped} given a group)` : ''}{problems.length ? `, ${problems.length} left out` : ''}.{result.added > 0 ? (result.emailing ? ' Each of them is being emailed how to get the app and join.' : ' Press Send invites to email them.') : ''}
          </div>
          {problems.length > 0 && (
            <div style={{ border: '1px solid var(--line)', borderRadius: 12, maxHeight: 260, overflow: 'auto', background: 'var(--surface)' }}>
              <table style={L.table}>
                <thead><tr><th style={L.th}>Row</th><th style={L.th}>Name</th><th style={L.th}>Work email</th><th style={L.th}>Why</th></tr></thead>
                <tbody>
                  {problems.map((r) => <tr key={r.row}><td style={L.td}>{r.row}</td><td style={L.td}>{r.name || '—'}</td><td style={L.td}>{r.email || '—'}</td><td style={L.td}>{r.message || OUTCOME[r.outcome]}</td></tr>)}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {err && <div role="alert" style={{ color: 'var(--bad)', fontSize: 13 }}>{err}</div>}
    </div>
  );
}

/** Who gifts whom: only after HR says they want to see it. */
function MatchesDialog({ onClose }: { onClose: () => void }) {
  const [matches, setMatches] = useState<{ giver: string; receiver: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const show = async () => {
    setBusy(true);
    setErr('');
    try {
      setMatches((await getSantaMatches()).matches);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title="Who is gifting whom" onClose={onClose} foot={matches ? (
      <button type="button" style={L.btnSmPrimary} onClick={onClose}>Done</button>
    ) : (<>
      <button type="button" style={L.btnSmPrimary} disabled={busy} onClick={() => void show()}>{busy ? 'Opening…' : 'Show the matches'}</button>
      <button type="button" style={L.btnSm} onClick={onClose}>Cancel</button>
    </>)}>
      {!matches && <div style={{ fontSize: 14, lineHeight: 1.55, color: 'var(--ink-2)' }}>The matches are a secret, yours included if you joined. Open them only to sort out a problem. It is noted that you did.</div>}
      {matches && (
        <div style={{ border: '1px solid var(--line)', borderRadius: 12, maxHeight: 360, overflow: 'auto' }}>
          <table style={L.table}>
            <thead><tr><th style={L.th}>Santa</th><th style={L.th}>Gifts to</th></tr></thead>
            <tbody>{matches.map((m) => <tr key={m.giver}><td style={L.td}>{m.giver}</td><td style={L.td}>{m.receiver}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      {err && <div role="alert" style={{ color: 'var(--bad)', fontSize: 13 }}>{err}</div>}
    </Sheet>
  );
}
