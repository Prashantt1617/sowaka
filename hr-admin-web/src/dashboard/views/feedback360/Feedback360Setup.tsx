// Setup › Performance › 360 feedback (company feature `feedback360`): the groups that give feedback
// and their questions, each month's feedback window (with who has replied, as counts) and each
// quarter's goal dates. Drawn with the dashboard's own pieces (ui.tsx / ds.ts / look.ts) in the
// theme's colours. Saved to /admin/feedback360.
import { useEffect, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useStore } from '../../store';
import { Avatar, Card, EmptyRow, LoadError, SearchInput, SkeletonForm, SkeletonRows, Th } from '../../ui';
import { SEG, TH, TR, btn, btnClass, cellMuted, cellName, cellSub, segBtn } from '../../ds';
import { Field, Modal } from '../kpiUi';
import { Switch } from '../lifecycle/shared';
import * as L from '../look';
import '../look.css';
import '../people.css';
import {
  deleteF360Quarter, deleteF360Window, getF360Progress, getF360Reviewers, getF360Setup, saveF360Quarter, saveF360Reviewers, saveF360Settings, saveF360Window, searchF360People,
} from '../../../services/feedback360';
import type { F360Card, F360GroupKey, F360PickedGroup, F360Progress, F360Quarter, F360Question, F360Reviewers, F360Settings, F360Setup, F360Window } from '../../../services/feedback360';

const GROUPS: F360GroupKey[] = ['manager', 'team', 'stakeholders', 'collaborators'];
const NAME: Record<F360GroupKey | 'self', string> = { manager: 'Manager', team: 'Team', stakeholders: 'Stakeholders', collaborators: 'Collaborators', self: 'Self-review' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const day = (ymd: string) => `${Number(ymd.slice(8, 10))} ${MONTHS[Number(ymd.slice(5, 7)) - 1]!.slice(0, 3)} ${ymd.slice(0, 4)}`;
/** "1 Oct – 31 Dec 2026": the year once when both days share it. */
const span = (from: string, to: string) => `${from.slice(0, 4) === to.slice(0, 4) ? day(from).slice(0, -5) : day(from)} – ${day(to)}`;
const monthLabel = (period: string) => `${MONTHS[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`;
const digits = (text: string, max: number) => text.replace(/[^0-9]/g, '').slice(0, max);
const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

type Tab = 'groups' | 'months' | 'quarters';
type DraftGroup = { key: F360GroupKey; on: boolean; weight: string; named: boolean; questions: F360Question[] };
type Draft = { groups: DraftGroup[]; minReplies: string; self: { on: boolean; questions: F360Question[] }; showAnonymousReplies: boolean; voiceSeconds: string };

const draftOf = (s: F360Settings | null): Draft => ({
  groups: GROUPS.map((key) => {
    const g = s?.groups.find((x) => x.key === key);
    return { key, on: g?.on === true, weight: g?.weight ? String(g.weight) : '', named: key === 'manager' ? true : g?.named === true, questions: (g?.questions ?? []).map((q) => ({ ...q })) };
  }),
  minReplies: s?.minReplies ? String(s.minReplies) : '',
  self: { on: s?.self.on === true, questions: (s?.self.questions ?? []).map((q) => ({ ...q })) },
  showAnonymousReplies: s?.showAnonymousReplies === true,
  voiceSeconds: s?.voiceSeconds ? String(s.voiceSeconds) : '',
});
const bodyOf = (d: Draft): F360Settings => ({
  groups: d.groups.map((g) => ({ ...g, weight: Number(g.weight) || 0, questions: g.questions.filter((q) => q.text.trim()) })),
  minReplies: d.minReplies === '' ? null : Number(d.minReplies),
  self: { on: d.self.on, questions: d.self.questions.filter((q) => q.text.trim()) },
  showAnonymousReplies: d.showAnonymousReplies,
  voiceSeconds: d.voiceSeconds === '' ? null : Number(d.voiceSeconds),
});

const num: CSSProperties = { width: 72, height: 38, textAlign: 'center' };
const link: CSSProperties = { border: 'none', background: 'none', padding: 0, font: 'inherit', fontSize: 13, color: 'var(--accent-ink)', cursor: 'pointer', justifySelf: 'start', textAlign: 'left' };
const rowActions: CSSProperties = { display: 'flex', gap: 14, justifyContent: 'flex-end', alignItems: 'center' };

export function Feedback360Setup() {
  const { flash } = useStore();
  const [data, setData] = useState<F360Setup | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<Tab>('groups');

  useEffect(() => {
    let live = true;
    setError('');
    getF360Setup().then((d) => { if (live) setData(d); }).catch((e: unknown) => { if (live) setError(message(e, 'Could not load 360 feedback')); });
    return () => { live = false; };
  }, [attempt]);

  if (error) return <Card><LoadError text={error} onRetry={() => setAttempt((n) => n + 1)} /></Card>;
  if (!data) return <Card style={{ padding: 22 }}><SkeletonForm fields={6} /></Card>;

  const tabs: [Tab, string][] = [['groups', 'Groups'], ['months', 'Feedback months'], ['quarters', 'Goal quarters']];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, animation: 'fade .2s ease both' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={SEG} role="group" aria-label="360 feedback">
          {tabs.map(([key, label]) => <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)} style={segBtn(tab === key)}>{label}</button>)}
        </div>
        {!data.settings && <span style={L.pill('warn')}><span style={L.pillDot} />Not set up</span>}
      </div>
      {tab === 'groups' && <Groups data={data} onSaved={setData} flash={flash} />}
      {tab === 'months' && <FeedbackMonths data={data} onSaved={setData} flash={flash} />}
      {tab === 'quarters' && <GoalQuarters data={data} onSaved={setData} flash={flash} />}
    </div>
  );
}

type TabProps = { data: F360Setup; onSaved: (d: F360Setup) => void; flash: (msg: string, tone?: 'ok' | 'error') => void };

// ——— Groups: who gives feedback, how much each counts, whether names show, their questions

const GROUP_COLS = '1.3fr 60px 110px 150px 1.2fr';

function Groups({ data, onSaved, flash }: TabProps) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(data.settings));
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState<F360GroupKey | 'self' | null>(null);
  const saved = draftOf(data.settings);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const setGroup = (key: F360GroupKey, patch: Partial<DraftGroup>) => setDraft({ ...draft, groups: draft.groups.map((g) => (g.key === key ? { ...g, ...patch } : g)) });
  const total = draft.groups.filter((g) => g.on).reduce((sum, g) => sum + (Number(g.weight) || 0), 0);

  const save = () => {
    if (saving) return;
    setSaving(true);
    saveF360Settings(bodyOf(draft)).then((d) => { onSaved(d); setDraft(draftOf(d.settings)); flash('360 feedback saved'); })
      .catch((e: unknown) => flash(message(e, 'Could not save'), 'error')).finally(() => setSaving(false));
  };
  const questionsOf = (key: F360GroupKey | 'self') => (key === 'self' ? draft.self.questions : draft.groups.find((g) => g.key === key)!.questions);
  const setQuestions = (key: F360GroupKey | 'self', questions: F360Question[]) => (key === 'self' ? setDraft({ ...draft, self: { ...draft.self, questions } }) : setGroup(key, { questions }));
  const questionsButton = (key: F360GroupKey | 'self') => {
    const n = questionsOf(key).filter((q) => q.text.trim()).length;
    return <button type="button" onClick={() => setAsking(key)} style={link}>{n ? `${n} question${n === 1 ? '' : 's'}` : 'Add questions'}</button>;
  };

  return (
    <Card padded>
      <div style={{ display: 'grid', gap: 20 }}>
        <div style={{ overflowX: 'auto' }}>
          <div style={{ minWidth: 640 }}>
            <div style={TH(GROUP_COLS)}><Th>GROUP</Th><Th>ON</Th><Th>SHARE</Th><Th>NAMES</Th><Th>QUESTIONS</Th></div>
            {draft.groups.map((g) => (
              <div key={g.key} style={TR(GROUP_COLS)}>
                <div style={cellName}>{NAME[g.key]}</div>
                <Switch on={g.on} onChange={(on) => setGroup(g.key, { on })} label={NAME[g.key]} />
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <input inputMode="numeric" aria-label={`${NAME[g.key]}: share`} value={g.weight} disabled={!g.on} onChange={(e) => setGroup(g.key, { weight: digits(e.target.value, 3) })} className="pd-inp" style={num} />
                  <span style={cellMuted}>%</span>
                </span>
                {g.key === 'manager'
                  ? <span style={cellMuted}>Shown</span>
                  : (
                    <span className="pd-pick">
                      <select aria-label={`${NAME[g.key]}: names`} value={g.named ? 'shown' : 'hidden'} disabled={!g.on} onChange={(e) => setGroup(g.key, { named: e.target.value === 'shown' })} className="pd-inp" style={{ height: 38 }}>
                        <option value="shown">Shown</option>
                        <option value="hidden">Hidden</option>
                      </select>
                    </span>
                  )}
                {g.key === 'manager' ? <span style={cellMuted}>Monthly review</span> : questionsButton(g.key)}
              </div>
            ))}
            <div style={TR(GROUP_COLS)}>
              <div style={cellName}>{NAME.self}</div>
              <Switch on={draft.self.on} onChange={(on) => setDraft({ ...draft, self: { ...draft.self, on } })} label={NAME.self} />
              <span style={cellMuted}>–</span>
              <span style={cellMuted}>Manager only</span>
              {questionsButton('self')}
            </div>
            <div style={{ ...TR(GROUP_COLS, true), color: 'var(--ink-3)' }}>
              <div style={cellMuted}>Total</div>
              <span />
              <span style={{ ...cellMuted, paddingLeft: 26 }}>{total}%</span>
              <span />
              <span />
            </div>
          </div>
        </div>
        <div style={{ display: 'grid', gap: 14, paddingTop: 18, borderTop: '1px solid var(--line)' }}>
          <SentenceRow label="A hidden group shows after">
            <input inputMode="numeric" aria-label="Fewest replies for a hidden group" value={draft.minReplies} onChange={(e) => setDraft({ ...draft, minReplies: digits(e.target.value, 2) })} className="pd-inp" style={num} />
            <span>replies</span>
          </SentenceRow>
          <SentenceRow label="Show each hidden reply, without a name">
            <Switch on={draft.showAnonymousReplies} onChange={(on) => setDraft({ ...draft, showAnonymousReplies: on })} label="Show each hidden reply, without a name" />
          </SentenceRow>
          <SentenceRow label="Spoken comments up to">
            <input inputMode="numeric" aria-label="Longest spoken comment, in seconds" value={draft.voiceSeconds} onChange={(e) => setDraft({ ...draft, voiceSeconds: digits(e.target.value, 3) })} className="pd-inp" style={num} />
            <span>seconds</span>
          </SentenceRow>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <button type="button" disabled={saving || !dirty} onClick={save} className={btnClass('primary')} style={btn('primary')}>{saving ? 'Saving…' : 'Save'}</button>
          {dirty && <button type="button" onClick={() => setDraft(saved)} className={btnClass()} style={btn()}>Undo changes</button>}
        </div>
      </div>
      {asking && <QuestionsModal title={`${NAME[asking]} questions`} questions={questionsOf(asking)} onClose={() => setAsking(null)} onDone={(qs) => { setQuestions(asking, qs); setAsking(null); }} />}
    </Card>
  );
}

function SentenceRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 13.5, color: 'var(--ink)', lineHeight: 1.5 }}>
      <span>{label}</span>
      {children}
    </div>
  );
}

function QuestionsModal({ title, questions, onClose, onDone }: { title: string; questions: F360Question[]; onClose: () => void; onDone: (qs: F360Question[]) => void }) {
  const [list, setList] = useState<F360Question[]>(() => (questions.length ? questions.map((q) => ({ ...q })) : [{ text: '' }]));
  const move = (i: number, by: number) => {
    const next = [...list];
    const [q] = next.splice(i, 1);
    next.splice(i + by, 0, q!);
    setList(next);
  };
  return (
    <Modal title={title} onClose={onClose} width={620}
      footer={(
        <>
          <button type="button" onClick={onClose} className={btnClass()} style={btn()}>Cancel</button>
          <button type="button" onClick={() => onDone(list.filter((q) => q.text.trim()))} className={btnClass('primary')} style={btn('primary')}>Done</button>
        </>
      )}>
      <div style={{ display: 'grid', gap: 10 }}>
        {list.map((q, i) => (
          <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span style={{ ...cellMuted, width: 18, textAlign: 'right', flexShrink: 0 }}>{i + 1}</span>
            <input aria-label={`Question ${i + 1}`} value={q.text} maxLength={140} autoFocus={i === list.length - 1 && !q.text} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} className="pd-inp" style={{ flex: 1, minWidth: 0 }} />
            <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)} className={btnClass('ghost')} style={{ ...btn('ghost', 'sm'), padding: '0 8px' }}>↑</button>
            <button type="button" aria-label="Move down" disabled={i === list.length - 1} onClick={() => move(i, 1)} className={btnClass('ghost')} style={{ ...btn('ghost', 'sm'), padding: '0 8px' }}>↓</button>
            <button type="button" aria-label={`Remove question ${i + 1}`} onClick={() => setList(list.filter((_, j) => j !== i))} className={btnClass('ghost')} style={{ ...btn('ghost', 'sm'), padding: '0 8px' }}>✕</button>
          </div>
        ))}
        {list.length < 10 && <div><button type="button" onClick={() => setList([...list, { text: '' }])} className={btnClass()} style={btn('secondary', 'sm')}>Add question</button></div>}
      </div>
    </Modal>
  );
}

// ——— Feedback months: when each month's feedback opens and closes, and who has replied

const MONTH_COLS = '1.2fr 1fr 1fr 110px 80px 200px';
const WINDOW_PILL: Record<F360Window['state'], [L.Tone, string]> = { open: ['ok', 'Open'], upcoming: ['info', 'Upcoming'], closed: ['mute', 'Closed'] };

function FeedbackMonths({ data, onSaved, flash }: TabProps) {
  const [edit, setEdit] = useState<{ isNew: boolean; period: string; opensOn: string; closesOn: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [showing, setShowing] = useState<string | null>(null);

  const save = () => {
    if (!edit || busy) return;
    setBusy(true);
    saveF360Window(edit.period, { opensOn: edit.opensOn, closesOn: edit.closesOn }).then((d) => { onSaved(d); setEdit(null); flash(`${monthLabel(edit.period)} saved`); })
      .catch((e: unknown) => flash(message(e, 'Could not save'), 'error')).finally(() => setBusy(false));
  };
  // Reviewers are picked for the next window to open, never one that has started.
  const next = data.windows.filter((w) => w.state === 'upcoming').sort((a, b) => a.opensOn.localeCompare(b.opensOn))[0]?.period;
  const remove = (w: F360Window) => {
    if (!window.confirm(`Remove ${monthLabel(w.period)}?`)) return;
    deleteF360Window(w.period).then((d) => { onSaved(d); if (showing === w.period) setShowing(null); flash(`${monthLabel(w.period)} removed`); })
      .catch((e: unknown) => flash(message(e, 'Could not remove'), 'error'));
  };

  return (
    <>
      <Card padded>
        <div style={{ display: 'grid', gap: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="button" onClick={() => setEdit({ isNew: true, period: '', opensOn: '', closesOn: '' })} className={btnClass('primary')} style={btn('primary', 'sm')}>Add month</button>
          </div>
          {data.windows.length === 0 ? <EmptyRow text="No feedback months yet" /> : (
            <div style={{ overflowX: 'auto' }}>
              <div style={{ minWidth: 760 }}>
                <div style={TH(MONTH_COLS)}><Th>MONTH</Th><Th>OPENS</Th><Th>CLOSES</Th><Th>STATUS</Th><Th align="right">REPLIES</Th><span /></div>
                {data.windows.map((w, i) => (
                  <div key={w.period} style={TR(MONTH_COLS, i === data.windows.length - 1)}>
                    <div style={cellName}>{monthLabel(w.period)}</div>
                    <span>{day(w.opensOn)}</span>
                    <span>{day(w.closesOn)}</span>
                    <span><span style={L.pill(WINDOW_PILL[w.state][0])}><span style={L.pillDot} />{WINDOW_PILL[w.state][1]}</span></span>
                    <span style={{ textAlign: 'right' }}>{w.replies}</span>
                    <div style={rowActions}>
                      {w.state !== 'upcoming' && <button type="button" aria-pressed={showing === w.period} onClick={() => setShowing(showing === w.period ? null : w.period)} style={link}>{showing === w.period ? 'Hide replies' : 'Who replied'}</button>}
                      {w.period === next && <button type="button" aria-pressed={showing === w.period} onClick={() => setShowing(showing === w.period ? null : w.period)} style={link}>{showing === w.period ? 'Hide reviewers' : 'Reviewers'}</button>}
                      {w.state !== 'closed' && <button type="button" onClick={() => setEdit({ isNew: false, period: w.period, opensOn: w.opensOn, closesOn: w.closesOn })} style={link}>Edit</button>}
                      {w.replies === 0 && <button type="button" onClick={() => remove(w)} style={{ ...link, color: 'var(--bad)' }}>Remove</button>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </Card>
      {showing && <Progress key={showing} period={showing} picking={showing === next} flash={flash} />}
      {edit && (
        <Modal title={edit.isNew ? 'Add month' : monthLabel(edit.period)} onClose={() => setEdit(null)} width={460}
          footer={(
            <>
              <button type="button" onClick={() => setEdit(null)} className={btnClass()} style={btn()}>Cancel</button>
              <button type="button" disabled={busy || !edit.period || !edit.opensOn || !edit.closesOn} onClick={save} className={btnClass('primary')} style={btn('primary')}>{busy ? 'Saving…' : 'Save'}</button>
            </>
          )}>
          {edit.isNew && <Field label="Feedback for"><input type="month" value={edit.period} onChange={(e) => setEdit({ ...edit, period: e.target.value })} style={L.input} /></Field>}
          <Field label="Opens on"><input type="date" value={edit.opensOn} onChange={(e) => setEdit({ ...edit, opensOn: e.target.value })} style={L.input} /></Field>
          <Field label="Closes on" style={{ marginBottom: 0 }}><input type="date" value={edit.closesOn} min={edit.opensOn || undefined} onChange={(e) => setEdit({ ...edit, closesOn: e.target.value })} style={L.input} /></Field>
        </Modal>
      )}
    </>
  );
}

function Progress({ period, picking, flash }: { period: string; picking: boolean; flash: TabProps['flash'] }) {
  const [data, setData] = useState<F360Progress | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<{ userId: string; name: string } | null>(null);
  useEffect(() => {
    let live = true;
    setError('');
    getF360Progress(period).then((d) => { if (live) setData(d); }).catch((e: unknown) => { if (live) setError(message(e, 'Could not load the replies')); });
    return () => { live = false; };
  }, [period, attempt]);

  if (error) return <Card><LoadError text={error} onRetry={() => setAttempt((n) => n + 1)} /></Card>;
  if (!data) return <Card><SkeletonRows rows={6} cols={4} avatar={false} /></Card>;

  // Before a window opens there is nothing sent yet: only who will be asked.
  const managerCol = data.managerOn && !picking;
  const selfCol = data.selfOn && !picking;
  const cols = ['1.6fr', ...(managerCol ? ['120px'] : []), ...data.groups.map(() => '1fr'), ...(selfCol ? ['110px'] : []), ...(picking ? ['70px'] : [])].join(' ');
  const needle = q.trim().toLowerCase();
  const people = needle ? data.people.filter((p) => `${p.name} ${p.employeeId ?? ''} ${p.department ?? ''}`.toLowerCase().includes(needle)) : data.people;
  const yesNo = (v: boolean | null, yes: string) => (v == null ? <span style={cellMuted}>–</span> : <span><span style={L.pill(v ? 'ok' : 'mute')}>{v ? yes : 'Pending'}</span></span>);
  return (
    <Card padded>
      <div style={{ display: 'grid', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div style={L.cardTitle}>{monthLabel(period)}</div>
          <SearchInput value={q} onChange={setQ} placeholder="Search people" />
        </div>
        {people.length === 0 ? <EmptyRow text="No one matches" /> : (
          <div style={{ overflowX: 'auto' }}>
            <div style={{ minWidth: 720 }}>
              <div style={TH(cols)}>
                <Th>PERSON</Th>
                {managerCol && <Th>MANAGER</Th>}
                {data.groups.map((g) => <Th key={g}>{NAME[g].toUpperCase()}</Th>)}
                {selfCol && <Th>SELF-REVIEW</Th>}
                {picking && <span />}
              </div>
              {people.map((p, i) => (
                <div key={p.userId} style={TR(cols, i === people.length - 1)}>
                  <div style={{ minWidth: 0 }}>
                    <div style={cellName}>{p.name}</div>
                    {(p.employeeId || p.department) && <div style={{ ...cellSub, marginTop: 2 }}>{[p.employeeId, p.department].filter(Boolean).join(' · ')}</div>}
                  </div>
                  {managerCol && yesNo(p.managerReview, 'Sent')}
                  {data.groups.map((g) => {
                    const t = p.groups[g];
                    if (!t || !t.asked) return <span key={g} style={cellMuted}>{g === 'team' ? '–' : 'No one picked'}</span>;
                    return <span key={g}>{picking ? `${t.asked} ${t.asked === 1 ? 'person' : 'people'}` : `${t.replied} of ${t.asked}`}</span>;
                  })}
                  {selfCol && yesNo(p.self, 'Sent')}
                  {picking && <button type="button" onClick={() => setPick({ userId: p.userId, name: p.name })} style={{ ...link, justifySelf: 'end' }}>Pick</button>}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      {pick && <ReviewersModal userId={pick.userId} name={pick.name} flash={flash} onClose={() => setPick(null)} onSaved={() => { setPick(null); setAttempt((n) => n + 1); }} />}
    </Card>
  );
}

/** Who gives feedback about one person in the next window: the picker a manager has in the app, for HR. */
function ReviewersModal({ userId, name, flash, onClose, onSaved }: { userId: string; name: string; flash: TabProps['flash']; onClose: () => void; onSaved: () => void }) {
  const [data, setData] = useState<F360Reviewers | null>(null);
  const [picks, setPicks] = useState<Partial<Record<F360PickedGroup, F360Card[]>>>({});
  const [group, setGroup] = useState<F360PickedGroup | null>(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<F360Card[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    getF360Reviewers(userId).then((d) => {
      if (!live) return;
      setData(d); setPicks(Object.fromEntries(d.groups.map((g) => [g.key, g.picked]))); setGroup(d.groups[0]?.key ?? null);
    }).catch((e: unknown) => { if (live) { flash(message(e, 'Could not load the reviewers'), 'error'); onClose(); } });
    return () => { live = false; };
  }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) { setFound([]); return; }
    let live = true;
    const t = setTimeout(() => { searchF360People(text).then((p) => { if (live) setFound(p); }).catch(() => { if (live) setFound([]); }); }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [q]);

  const current = data?.groups.find((g) => g.key === group) ?? null;
  const picked = (group && picks[group]) || [];
  const has = (id: string) => picked.some((p) => p.userId === id);
  const add = (p: F360Card) => { if (group && !has(p.userId) && p.userId !== userId) setPicks({ ...picks, [group]: [...picked, p] }); };
  const drop = (id: string) => { if (group) setPicks({ ...picks, [group]: picked.filter((p) => p.userId !== id) }); };
  const ids = (list: F360Card[] | undefined) => (list ?? []).map((p) => p.userId).join();
  // Only the groups that changed are sent: a team left alone keeps following the person's reports.
  const changed = (data?.groups ?? []).filter((g) => ids(picks[g.key]) !== ids(g.picked));
  const save = () => {
    if (busy || !changed.length) return;
    setBusy(true);
    saveF360Reviewers(userId, Object.fromEntries(changed.map((g) => [g.key, (picks[g.key] ?? []).map((p) => p.userId)])))
      .then(() => { flash(`Reviewers saved for ${name}`); onSaved(); })
      .catch((e: unknown) => flash(message(e, 'Could not save'), 'error')).finally(() => setBusy(false));
  };
  const personRow = (p: F360Card, note: string | null) => (
    <button key={p.userId} type="button" disabled={has(p.userId)} onClick={() => add(p)}
      style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '8px 4px', border: 'none', borderBottom: '1px solid var(--line)', background: 'none', font: 'inherit', textAlign: 'left', cursor: has(p.userId) ? 'default' : 'pointer', opacity: has(p.userId) ? 0.45 : 1 }}>
      <Avatar name={p.name} size={30} font={12} src={p.photoUrl ?? undefined} />
      <span style={{ minWidth: 0, flex: 1 }}>
        <span style={{ ...cellName, display: 'block' }}>{p.name}</span>
        {(p.role || note) && <span style={{ ...cellSub, display: 'block' }}>{[p.role, note].filter(Boolean).join(' · ')}</span>}
      </span>
      {!has(p.userId) && <span style={{ fontSize: 13, color: 'var(--accent-ink)' }}>Add</span>}
    </button>
  );
  const list = q.trim().length >= 2 ? found.filter((p) => p.userId !== userId).map((p) => personRow(p, null)) : (current?.suggested ?? []).map((p) => personRow(p, p.reason));

  return (
    <Modal title={name} subtitle={data?.window ? monthLabel(data.window.period) : undefined} onClose={onClose} width={620}
      footer={(
        <>
          <button type="button" onClick={onClose} className={btnClass()} style={btn()}>Cancel</button>
          <button type="button" disabled={busy || !changed.length} onClick={save} className={btnClass('primary')} style={btn('primary')}>{busy ? 'Saving…' : 'Save'}</button>
        </>
      )}>
      {!data || !current ? <SkeletonForm fields={3} /> : (
        <div style={{ display: 'grid', gap: 16 }}>
          <div style={{ ...SEG, justifySelf: 'start' }} role="group" aria-label="Group">
            {data.groups.map((g) => <button key={g.key} type="button" aria-pressed={group === g.key} onClick={() => { setGroup(g.key); setQ(''); }} style={segBtn(group === g.key)}>{NAME[g.key]} · {(picks[g.key] ?? []).length}</button>)}
          </div>
          {picked.length === 0 ? <div style={cellMuted}>No one picked</div> : (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {picked.map((p) => <button key={p.userId} type="button" aria-label={`Remove ${p.name}`} onClick={() => drop(p.userId)} style={L.chip(true)}>{p.name}<span aria-hidden>✕</span></button>)}
            </div>
          )}
          <SearchInput value={q} onChange={setQ} placeholder="Search people" width="100%" />
          {list.length > 0 && <div>{list}</div>}
        </div>
      )}
    </Modal>
  );
}

// ——— Goal quarters: each quarter's dates

const QUARTER_COLS = '1.1fr 1.4fr 1fr 1fr 1fr 110px 60px 110px';
const QUARTER_PILL: Record<F360Quarter['state'], [L.Tone, string]> = { running: ['ok', 'Running'], upcoming: ['info', 'Upcoming'], ended: ['mute', 'Ended'] };
type QuarterEdit = { isNew: boolean; year: string; q: string; startsOn: string; endsOn: string; opensOn: string; setBy: string; lookBackOpensOn: string };
const QUARTER_ENDS = ['03-31', '06-30', '09-30', '12-31'];
/** The calendar quarter's first and last day. */
const quarterDays = (year: string, q: string) => ({ startsOn: `${year}-${String((Number(q) - 1) * 3 + 1).padStart(2, '0')}-01`, endsOn: `${year}-${QUARTER_ENDS[Number(q) - 1]}` });

function GoalQuarters({ data, onSaved, flash }: TabProps) {
  const [edit, setEdit] = useState<QuarterEdit | null>(null);
  const [busy, setBusy] = useState(false);
  const thisYear = Number(data.today.slice(0, 4));
  const add = () => {
    // The first quarter after the newest one set up, else the quarter running today.
    const newest = data.quarters[0]?.quarter;
    let year = newest ? Number(newest.slice(0, 4)) : thisYear;
    let q = newest ? Number(newest.slice(6)) + 1 : Math.floor((Number(data.today.slice(5, 7)) - 1) / 3) + 1;
    if (q > 4) { q = 1; year += 1; }
    setEdit({ isNew: true, year: String(year), q: String(q), ...quarterDays(String(year), String(q)), opensOn: '', setBy: '', lookBackOpensOn: '' });
  };
  const key = (e: QuarterEdit) => `${e.year}-Q${e.q}`;
  const save = () => {
    if (!edit || busy) return;
    setBusy(true);
    const { startsOn, endsOn, opensOn, setBy, lookBackOpensOn } = edit;
    saveF360Quarter(key(edit), { startsOn, endsOn, opensOn, setBy, lookBackOpensOn }).then((d) => { onSaved(d); setEdit(null); flash(`${key(edit).replace('-', ' ')} saved`); })
      .catch((e: unknown) => flash(message(e, 'Could not save'), 'error')).finally(() => setBusy(false));
  };
  const remove = (qr: F360Quarter) => {
    if (!window.confirm(`Remove ${qr.label}?`)) return;
    deleteF360Quarter(qr.quarter).then((d) => { onSaved(d); flash(`${qr.label} removed`); }).catch((e: unknown) => flash(message(e, 'Could not remove'), 'error'));
  };
  const pick = (patch: Partial<QuarterEdit>) => {
    if (!edit) return;
    const next = { ...edit, ...patch };
    setEdit({ ...next, ...quarterDays(next.year, next.q) });
  };
  const ready = !!edit && [edit.startsOn, edit.endsOn, edit.opensOn, edit.setBy, edit.lookBackOpensOn].every(Boolean);
  const two: CSSProperties = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 };

  return (
    <Card padded>
      <div style={{ display: 'grid', gap: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" onClick={add} className={btnClass('primary')} style={btn('primary', 'sm')}>Add quarter</button>
        </div>
        {data.quarters.length === 0 ? <EmptyRow text="No goal quarters yet" /> : (
          <div style={{ overflowX: 'auto' }}>
            <div style={{ minWidth: 900 }}>
              <div style={TH(QUARTER_COLS)}><Th>QUARTER</Th><Th>RUNS</Th><Th>GOALS OPEN</Th><Th>SET BY</Th><Th>LOOK-BACK</Th><Th>STATUS</Th><Th align="right">GOALS</Th><span /></div>
              {data.quarters.map((qr, i) => (
                <div key={qr.quarter} style={TR(QUARTER_COLS, i === data.quarters.length - 1)}>
                  <div style={cellName}>{qr.label}</div>
                  <span>{span(qr.startsOn, qr.endsOn)}</span>
                  <span>{day(qr.opensOn)}</span>
                  <span>{day(qr.setBy)}</span>
                  <span>{day(qr.lookBackOpensOn)}</span>
                  <span><span style={L.pill(QUARTER_PILL[qr.state][0])}><span style={L.pillDot} />{QUARTER_PILL[qr.state][1]}</span></span>
                  <span style={{ textAlign: 'right' }}>{qr.goals}</span>
                  <div style={rowActions}>
                    <button type="button" onClick={() => setEdit({ isNew: false, year: qr.quarter.slice(0, 4), q: qr.quarter.slice(6), startsOn: qr.startsOn, endsOn: qr.endsOn, opensOn: qr.opensOn, setBy: qr.setBy, lookBackOpensOn: qr.lookBackOpensOn })} style={link}>Edit</button>
                    {qr.goals === 0 && <button type="button" onClick={() => remove(qr)} style={{ ...link, color: 'var(--bad)' }}>Remove</button>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      {edit && (
        <Modal title={edit.isNew ? 'Add quarter' : `Q${edit.q} ${edit.year}`} onClose={() => setEdit(null)} width={520}
          footer={(
            <>
              <button type="button" onClick={() => setEdit(null)} className={btnClass()} style={btn()}>Cancel</button>
              <button type="button" disabled={busy || !ready} onClick={save} className={btnClass('primary')} style={btn('primary')}>{busy ? 'Saving…' : 'Save'}</button>
            </>
          )}>
          {edit.isNew && (
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 18 }}>
              <div style={SEG} role="group" aria-label="Quarter">
                {['1', '2', '3', '4'].map((q) => <button key={q} type="button" aria-pressed={edit.q === q} onClick={() => pick({ q })} style={segBtn(edit.q === q)}>Q{q}</button>)}
              </div>
              <div style={SEG} role="group" aria-label="Year">
                {[thisYear, thisYear + 1].map(String).map((y) => <button key={y} type="button" aria-pressed={edit.year === y} onClick={() => pick({ year: y })} style={segBtn(edit.year === y)}>{y}</button>)}
              </div>
            </div>
          )}
          <div style={two}>
            <Field label="Starts on"><input type="date" value={edit.startsOn} onChange={(e) => setEdit({ ...edit, startsOn: e.target.value })} style={L.input} /></Field>
            <Field label="Ends on"><input type="date" value={edit.endsOn} min={edit.startsOn || undefined} onChange={(e) => setEdit({ ...edit, endsOn: e.target.value })} style={L.input} /></Field>
            <Field label="Goals open on"><input type="date" value={edit.opensOn} onChange={(e) => setEdit({ ...edit, opensOn: e.target.value })} style={L.input} /></Field>
            <Field label="Goals set by"><input type="date" value={edit.setBy} min={edit.opensOn || undefined} onChange={(e) => setEdit({ ...edit, setBy: e.target.value })} style={L.input} /></Field>
            <Field label="Look-back opens on" style={{ marginBottom: 0 }}><input type="date" value={edit.lookBackOpensOn} min={edit.setBy || undefined} max={edit.endsOn || undefined} onChange={(e) => setEdit({ ...edit, lookBackOpensOn: e.target.value })} style={L.input} /></Field>
          </div>
        </Modal>
      )}
    </Card>
  );
}
