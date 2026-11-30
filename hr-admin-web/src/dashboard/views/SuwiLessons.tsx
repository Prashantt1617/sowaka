// Suwi › Lessons: what Suwi learned it got wrong, as lessons to approve. Each night Suwi finds the
// questions it missed (a 👎, "I can't", a lookup that failed, the same question asked again), groups
// them and drafts a lesson: which lookup answers them, or where in the dashboard to send people, and
// who must not get the answer. An approved lesson changes Suwi's answers within a minute.
// Dashboard admins only; reads GET /suwi/lessons, saves with PATCH /suwi/lessons/:id.
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { useStore } from '../store';
import { ApiError } from '../../services/http';
import { Card, LoadError, SkeletonRows } from '../ui';
import { getSuwiLessons, reviewSuwiLesson, type SuwiLesson, type SuwiLessonEdits, type SuwiLessonRoute, type SuwiLessonStats } from '../../services/suwi';

type Status = SuwiLesson['status'];
const TABS: { key: Status; label: string }[] = [
  { key: 'draft', label: 'Waiting for you' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
];
const ROUTE: Record<SuwiLessonRoute, string> = { tool: 'Looks it up', help: 'Points to the right page', decline: "Says Suwi doesn't do this" };
const REASON: Record<string, string> = {
  wrong: 'Wrong', incomplete: 'Incomplete', too_long: 'Too long', cant_do: "Couldn't do it", other: 'Other', none: 'No reason given',
  thumbs_down: '👎', failed: 'Failed', cant_answer: 'Said it can’t', tool_failed: 'Lookup failed', tool_timeout: 'Lookup too slow',
  rephrased: 'Asked again', card_cancelled: 'Change cancelled',
};
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }) : '');

type Draft = { questionPattern: string; examples: string; route: SuwiLessonRoute; tool: string; args: string; replyShape: string; reply: string; manager: boolean; hrNoPayroll: boolean; hrNoTab: boolean };
const draftOf = (l: SuwiLesson): Draft => ({
  questionPattern: l.questionPattern, examples: l.examples.join('\n'), route: l.route, tool: l.tool ?? '',
  args: l.args ? JSON.stringify(l.args) : '', replyShape: l.replyShape, reply: l.reply ?? '',
  manager: l.notAllowed.manager, hrNoPayroll: l.notAllowed.hrNoPayroll, hrNoTab: l.notAllowed.hrNoTab,
});
const editsOf = (d: Draft): SuwiLessonEdits => ({
  questionPattern: d.questionPattern, examples: d.examples.split('\n').map((x) => x.trim()).filter(Boolean), route: d.route,
  tool: d.route === 'decline' ? '' : d.tool, args: d.route === 'decline' ? null : d.args, replyShape: d.replyShape, reply: d.route === 'tool' ? '' : d.reply,
  notAllowed: { manager: d.manager, hrNoPayroll: d.hrNoPayroll, hrNoTab: d.hrNoTab },
});

export function SuwiLessons() {
  const s = useStore();
  const [tab, setTab] = useState<Status>('draft');
  const [lessons, setLessons] = useState<SuwiLesson[] | null>(null);
  const [stats, setStats] = useState<SuwiLessonStats | null>(null);
  const [tools, setTools] = useState<{ name: string; area: string }[]>([]);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<{ id: string; draft: Draft } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = () => {
    setFailed(false); setLessons(null);
    getSuwiLessons(tab).then((r) => { setLessons(r.lessons); setStats(r.stats); setTools(r.tools); }).catch(() => setFailed(true));
  };
  useEffect(load, [tab]);

  const save = async (l: SuwiLesson, body: { status?: Status; edits?: SuwiLessonEdits }, done: string) => {
    setBusy(l.id);
    try {
      const saved = await reviewSuwiLesson(l.id, body);
      setLessons((xs) => (xs ?? []).flatMap((x) => (x.id !== l.id ? [x] : saved.status === tab ? [saved] : [])));
      if (body.edits) setEditing(null);
      s.flash(done);
    } catch (e) {
      s.flash(e instanceof ApiError ? e.message : 'Could not save the lesson', 'error');
    } finally { setBusy(null); }
  };

  const voted = stats ? stats.up + stats.down : 0;
  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 1100 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
        {[
          ['Questions, last 7 days', stats ? String(stats.questions) : '—'],
          ['👍 Helpful', stats ? String(stats.up) : '—'],
          ['👎 Not helpful', stats ? `${stats.down}${voted ? ` (${Math.round((stats.down / voted) * 100)}%)` : ''}` : '—'],
          ['Misses found', stats ? String(stats.misses) : '—'],
        ].map(([k, v]) => (
          <Card key={k} padded><div style={{ fontSize: 12, color: 'var(--muted)' }}>{k}</div><div style={{ fontSize: 22, fontWeight: 600, marginTop: 4 }}>{v}</div></Card>
        ))}
      </div>
      {stats && (stats.downReasons.length > 0 || stats.missReasons.length > 0) && (
        <Card padded>
          {stats.downReasons.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', fontSize: 13 }}>
              <span style={{ color: 'var(--ink-3)', marginRight: 4 }}>Why people pressed 👎:</span>
              {stats.downReasons.slice(0, 5).map((r) => <span key={r.reason} style={pill}>{REASON[r.reason] ?? r.reason} · {r.count}</span>)}
            </div>
          )}
          {stats.missReasons.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', fontSize: 13, marginTop: stats.downReasons.length ? 10 : 0 }}>
              <span style={{ color: 'var(--ink-3)', marginRight: 4 }}>How misses were found:</span>
              {stats.missReasons.slice(0, 6).map((r) => <span key={r.reason} style={pill}>{REASON[r.reason] ?? r.reason} · {r.count}</span>)}
            </div>
          )}
        </Card>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        {TABS.map((t) => <button key={t.key} type="button" style={chip(tab === t.key)} onClick={() => { setTab(t.key); setEditing(null); }}>{t.label}</button>)}
        <span style={{ marginLeft: 'auto', fontSize: 12.5, color: 'var(--ink-3)' }}>New drafts arrive each night at 2:30 am. Lessons keep the method only, never names or figures.</span>
      </div>

      {failed ? <Card><LoadError text="Suwi's lessons could not be loaded." onRetry={load} /></Card>
        : lessons === null ? <Card><SkeletonRows rows={4} cols={3} avatar={false} /></Card>
          : lessons.length === 0 ? <Card padded><div style={{ fontSize: 13.5, color: 'var(--ink-2)' }}>{tab === 'draft' ? 'Nothing waiting. When Suwi misses questions, the lessons it drafts show up here the next morning.' : tab === 'approved' ? 'No approved lessons yet.' : 'No rejected lessons.'}</div></Card>
            : lessons.map((l) => (
              <section key={l.id} className="sora-card" style={{ padding: '16px 18px', display: 'grid', gap: 10 }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                  <div style={{ flex: 1, minWidth: 260 }}>
                    <div style={{ fontSize: 15, fontWeight: 600 }}>{l.questionPattern}</div>
                    <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2 }}>
                      Missed {l.missCount} {l.missCount === 1 ? 'time' : 'times'}{l.lastMissAt ? `, last on ${when(l.lastMissAt)}` : ''}
                      {Object.keys(l.reasons).length ? ` · ${Object.entries(l.reasons).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${REASON[k] ?? k} ${n}`).join(', ')}` : ''}
                      {l.edited ? ' · edited' : ''}
                    </div>
                  </div>
                  <span style={{ ...pill, background: 'var(--surface-2)' }}>{ROUTE[l.route]}</span>
                </div>

                {editing?.id === l.id ? (
                  <LessonForm draft={editing.draft} tools={tools} onChange={(draft) => setEditing({ id: l.id, draft })} />
                ) : (
                  <>
                    <div>
                      <div style={label}>Questions like this</div>
                      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, display: 'grid', gap: 2 }}>{l.examples.slice(0, 6).map((e) => <li key={e}>{e}</li>)}</ul>
                      {l.examples.length > 6 && <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 2 }}>and {l.examples.length - 6} more</div>}
                    </div>
                    <div style={{ display: 'grid', gap: 4, fontSize: 13.5 }}>
                      {l.tool && <div><span style={{ color: 'var(--ink-3)' }}>Lookup: </span><code style={code}>{l.tool}({l.args && Object.keys(l.args).length ? JSON.stringify(l.args) : ''})</code></div>}
                      <div><span style={{ color: 'var(--ink-3)' }}>The answer: </span>{l.replyShape}</div>
                      {l.reply && <div><span style={{ color: 'var(--ink-3)' }}>Fixed reply: </span>“{l.reply}”</div>}
                      {l.needsNewTool && <div style={{ color: 'var(--warn, #92400E)' }}>Needs a new tool: <code style={code}>{l.needsNewTool.name}</code>{l.needsNewTool.dashboardApi ? ` (${l.needsNewTool.dashboardApi})` : ''}</div>}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {l.notAllowed.manager && <span style={warnPill}>Not for managers</span>}
                      {l.notAllowed.hrNoPayroll && <span style={warnPill}>Needs payroll access</span>}
                      {l.notAllowed.hrNoTab && <span style={warnPill}>Needs the page it belongs to</span>}
                      {!l.notAllowed.manager && !l.notAllowed.hrNoPayroll && !l.notAllowed.hrNoTab && <span style={pill}>Everyone who uses Suwi</span>}
                    </div>
                  </>
                )}

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {editing?.id === l.id ? (
                    <>
                      <button type="button" style={primary} disabled={busy === l.id} onClick={() => save(l, { status: 'approved', edits: editsOf(editing.draft) }, 'Lesson saved and approved')}>Save and approve</button>
                      <button type="button" style={ghost} disabled={busy === l.id} onClick={() => save(l, { edits: editsOf(editing.draft) }, 'Lesson saved')}>Save</button>
                      <button type="button" style={ghost} onClick={() => setEditing(null)}>Cancel</button>
                    </>
                  ) : (
                    <>
                      {l.status !== 'approved' && <button type="button" style={primary} disabled={busy === l.id} onClick={() => save(l, { status: 'approved' }, 'Approved: Suwi uses it within a minute')}>Approve</button>}
                      <button type="button" style={ghost} onClick={() => setEditing({ id: l.id, draft: draftOf(l) })}>Edit</button>
                      {l.status !== 'rejected' && <button type="button" style={ghost} disabled={busy === l.id} onClick={() => save(l, { status: 'rejected' }, 'Rejected')}>Reject</button>}
                      {l.status !== 'draft' && <button type="button" style={ghost} disabled={busy === l.id} onClick={() => save(l, { status: 'draft' }, 'Moved back to drafts')}>Back to drafts</button>}
                    </>
                  )}
                </div>
              </section>
            ))}
    </div>
  );
}

function LessonForm({ draft, tools, onChange }: { draft: Draft; tools: { name: string; area: string }[]; onChange: (d: Draft) => void }) {
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => onChange({ ...draft, [k]: v });
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <label style={field}><span style={label}>The question, in general</span>
        <input style={input} value={draft.questionPattern} onChange={(e) => set('questionPattern', e.target.value)} placeholder="leave balance of <person>" />
      </label>
      <label style={field}><span style={label}>Example questions, one a line</span>
        <textarea style={{ ...input, height: 96, padding: 10 }} value={draft.examples} onChange={(e) => set('examples', e.target.value)} />
      </label>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <label style={{ ...field, minWidth: 200 }}><span style={label}>What Suwi does</span>
          <select style={input} value={draft.route} onChange={(e) => set('route', e.target.value as SuwiLessonRoute)}>
            {(Object.keys(ROUTE) as SuwiLessonRoute[]).map((r) => <option key={r} value={r}>{ROUTE[r]}</option>)}
          </select>
        </label>
        {draft.route !== 'decline' && (
          <label style={{ ...field, minWidth: 220 }}><span style={label}>Lookup</span>
            <select style={input} value={draft.tool} onChange={(e) => set('tool', e.target.value)}>
              <option value="">None</option>
              {tools.map((t) => <option key={t.name} value={t.name}>{t.name} ({t.area})</option>)}
            </select>
          </label>
        )}
        {draft.route !== 'decline' && (
          <label style={{ ...field, flex: 1, minWidth: 220 }}><span style={label}>Its inputs (JSON, placeholders for names)</span>
            <input style={{ ...input, fontFamily: 'ui-monospace, Menlo, monospace' }} value={draft.args} onChange={(e) => set('args', e.target.value)} placeholder='{"name":"<person>"}' />
          </label>
        )}
      </div>
      <label style={field}><span style={label}>What the answer looks like</span>
        <input style={input} value={draft.replyShape} onChange={(e) => set('replyShape', e.target.value)} />
      </label>
      {draft.route !== 'tool' && (
        <label style={field}><span style={label}>Fixed reply (given straight away when a question matches closely)</span>
          <textarea style={{ ...input, height: 64, padding: 10 }} value={draft.reply} onChange={(e) => set('reply', e.target.value)} placeholder="Holidays are added in Setup › Holiday Bank." />
        </label>
      )}
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13 }}>
        <span style={{ color: 'var(--ink-3)' }}>Never for:</span>
        <label><input type="checkbox" checked={draft.manager} onChange={(e) => set('manager', e.target.checked)} /> Managers</label>
        <label><input type="checkbox" checked={draft.hrNoPayroll} onChange={(e) => set('hrNoPayroll', e.target.checked)} /> HR without payroll access</label>
        <label><input type="checkbox" checked={draft.hrNoTab} onChange={(e) => set('hrNoTab', e.target.checked)} /> HR without the page</label>
      </div>
      <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>Suwi still follows each lookup's own access rules: a lesson can only make them stricter.</div>
    </div>
  );
}

const pill: CSSProperties = { fontSize: 11.5, fontWeight: 600, borderRadius: 999, padding: '3px 9px', border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-2)' };
const warnPill: CSSProperties = { ...pill, border: 'none', background: 'var(--warn-bg, #FEF3C7)', color: 'var(--warn, #92400E)' };
const code: CSSProperties = { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12.5, background: 'var(--surface-2)', borderRadius: 6, padding: '1px 6px', wordBreak: 'break-word' };
const label: CSSProperties = { fontSize: 11.5, fontWeight: 600, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink-3)', marginBottom: 4, display: 'block' };
const field: CSSProperties = { display: 'grid' };
const input: CSSProperties = { height: 36, padding: '0 10px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', fontFamily: 'inherit', fontSize: 13.5, width: '100%', boxSizing: 'border-box' };
const chip = (on: boolean): CSSProperties => ({ height: 30, padding: '0 12px', borderRadius: 999, border: `1px solid ${on ? 'var(--ink)' : 'var(--line)'}`, background: on ? 'var(--ink)' : 'var(--surface)', color: on ? 'var(--surface)' : 'var(--ink)', fontFamily: 'inherit', fontSize: 13, cursor: 'pointer' });
const ghost: CSSProperties = { height: 32, padding: '0 12px', borderRadius: 999, border: '1px solid var(--line-2)', background: 'var(--surface)', color: 'var(--ink)', fontSize: 12.5, fontWeight: 500, cursor: 'pointer', font: 'inherit' };
const primary: CSSProperties = { height: 32, padding: '0 16px', borderRadius: 999, border: 'none', background: 'var(--accent)', color: 'var(--on-accent)', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', font: 'inherit' };
