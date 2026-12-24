// Hiring › Openings: every role with how many people are at each stage; an opening's own page
// (Candidates.tsx), the form for a new or changed opening, and Share role (careers page and the
// apply link per job site).
import { useState } from 'react';
import { useStore } from '../../store';
import { Card, EmptyRow, LoadError, PageActions, Pill, SkeletonRows, Th } from '../../ui';
import { TH, TR, btn, btnClass, cellMuted, cellName, cellText } from '../../ds';
import { CloseButton, DrawerShell } from '../../drawers/shell';
import { ASK, JOB_TYPES, KNOWN_SKILLS, LINK_SOURCES, sourceName } from '../../../../../backend/src/shared/hiring';
import type { Opening } from '../../../services/hiring';
import { loadHiring, notify, upsertOpening, useHiring } from './data';
import { dayFrom, num, openingStanding } from './logic';
import { Area, Chips, Choose, Field, Group, HiringToast, Switch, Text, clip, col, row } from './kit';
import { CandidateList } from './Candidates';

const COLS = '1.6fr 1.1fr .6fr .8fr .6fr .7fr .6fr .7fr 1.2fr';

export function HiringOpenings() {
  const { viewParam, setView } = useStore();
  const { data, state } = useHiring();
  const [form, setForm] = useState(false);
  const [closedOpen, setClosedOpen] = useState(false);
  const o = data?.openings.find((x) => x.id === viewParam);
  if (o) return <CandidateList opening={o} />;
  if (state === 'error') return <Card><LoadError text="Hiring could not be loaded." onRetry={() => void loadHiring(true)} /></Card>;
  if (!data) return <Card padded><SkeletonRows rows={5} cols={5} avatar={false} /></Card>;
  const by = (id: string, k: string) => data.candidates.filter((c) => c.op === id && c.stage === k).length;
  const ord = ['open', 'hold'];
  const live = data.openings.filter((x) => x.status !== 'closed').sort((a, b) => ord.indexOf(a.status) - ord.indexOf(b.status));
  const closed = data.openings.filter((x) => x.status === 'closed');
  const table = (L: Opening[]) => (
    <div style={{ overflowX: 'auto' }}>
      <div style={{ minWidth: 900 }}>
        <div style={TH(COLS)}><Th>Role</Th><Th>Status</Th><Th align="right">New</Th><Th align="right">Shortlisted</Th><Th align="right">Test</Th><Th align="right">Interview</Th><Th align="right">Offer</Th><Th align="right">Hired</Th><Th>Hiring manager</Th></div>
        {L.map((x, i) => {
          const filled = by(x.id, 'hired'), st = openingStanding(x, filled);
          const n = (k: string) => { const v = by(x.id, k); return <div style={{ ...cellText, textAlign: 'right', color: v ? 'var(--ink)' : 'var(--ink-3)' }}>{num(v)}</div>; };
          return (
            <div key={x.id} role="button" tabIndex={0} className="dc-row" onClick={() => setView('hiringopenings', x.id)} onKeyDown={(e) => { if (e.key === 'Enter') setView('hiringopenings', x.id); }} style={{ ...TR(COLS, i === L.length - 1), cursor: 'pointer' }}>
              <div style={{ ...cellName, ...clip }}>{x.title}</div>
              <div><Pill label={st.t} tone={st.tone} /></div>
              {n('new')}{n('short')}
              {x.test || by(x.id, 'test') ? n('test') : <div style={{ ...cellMuted, textAlign: 'right' }}>–</div>}
              {n('iv')}{n('offer')}
              <div style={{ ...cellText, textAlign: 'right' }}>{filled} of {x.seats}</div>
              <div style={{ ...cellText, ...clip }}>{x.mgr || '–'}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
  return (
    <div style={{ ...col, gap: 16 }}>
      <PageActions>
        <a className={btnClass()} style={{ ...btn(), textDecoration: 'none' }} href={`/careers?c=${encodeURIComponent(careersSlug(data.careers))}`} target="_blank" rel="noopener noreferrer">Careers page</a>
        <button type="button" className={btnClass('primary')} style={btn('primary')} onClick={() => setForm(true)}>New opening</button>
      </PageActions>
      <Card padded>{live.length ? table(live) : <EmptyRow text="No openings yet." />}</Card>
      {closed.length > 0 && <Card padded style={{ paddingTop: 6, paddingBottom: 6 }}><Group title="Closed" count={closed.length} open={closedOpen} onToggle={() => setClosedOpen(!closedOpen)}>{table(closed)}</Group></Card>}
      {form && <OpeningForm onClose={() => setForm(false)} />}
      <HiringToast />
    </div>
  );
}

/** "https://sowaka.getsowaka.com/careers" → "sowaka". */
export const careersSlug = (link: string) => { try { return new URL(link).hostname.split('.')[0]; } catch { return ''; } };

type Draft = {
  title: string; dept: string; mgr: string; seats: string; by: string; status: Opening['status']; loc: string; type: string; min: string; max: string; minx: string;
  jd: string; sum: string; need: string; test: boolean; tn: string; tb: string; td: string; rounds: { n: string; who: string }[]; skills: string; ask: string[];
  qs: { q: string; a: 'Yes' | 'No' }[]; site: boolean;
};

function draftJD(t: string, dept: string, loc: string, need: string[]) {
  return `We are looking for a ${t}${dept ? ` to join our ${dept} team` : ''}${loc === 'Remote' ? ', working remotely' : loc ? ` in ${loc}` : ''}.\n\nWhat you will do\n• Own your work from brief to delivery\n• Work closely with the team and your manager\n• Share progress and raise blockers early\n\nWhat we look for\n• Relevant experience as a ${t}\n• Clear communication and attention to detail${need.length ? `\n\nSkills\n${need.map((k) => `• ${k}`).join('\n')}` : ''}`;
}
const firstLine = (t: string) => (t.split(/\n/).find((x) => x.trim()) ?? '').trim();
const skillsIn = (t: string) => KNOWN_SKILLS.filter((k) => new RegExp(`(^|[^a-z])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`, 'i').test(t)).slice(0, 8);

export function OpeningForm({ opening, onClose }: { opening?: Opening; onClose: () => void }) {
  const { setView } = useStore();
  const { data } = useHiring();
  const people = data?.people.map((p) => p.name) ?? [];
  const o = opening;
  const [v, setV] = useState<Draft>(() => ({
    title: o?.title ?? '', dept: o?.dept ?? '', mgr: o?.mgr ?? people[0] ?? '', seats: String(o?.seats ?? 1), by: o?.by ?? dayFrom(45), status: o?.status ?? 'open',
    loc: o?.loc ?? '', type: o?.type ?? 'Full time', min: o?.min ? String(o.min) : '', max: o?.max ? String(o.max) : '', minx: o?.minx ? String(o.minx) : '',
    jd: o?.jd ?? '', sum: o?.sum ?? '', need: (o?.need ?? []).join(', '), test: !!o?.test, tn: o?.test?.n ?? 'Skill test', tb: o?.test?.b ?? '', td: String(o?.test?.days ?? 3),
    rounds: o?.rounds.length ? o.rounds : [{ n: 'Screening call', who: people[0] ?? '' }, { n: 'Skill round', who: people[0] ?? '' }, { n: 'Final round', who: people[0] ?? '' }],
    skills: (o?.skills ?? ['Role knowledge', 'Problem solving', 'Communication']).join(', '), ask: o?.ask ?? ['resume', 'exp', 'want', 'notice', 'city'],
    qs: [0, 1].map((n) => o?.qs[n] ?? { q: '', a: 'Yes' as const }), site: o?.site ?? true,
  }));
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [openK, setOpenK] = useState<Record<string, boolean>>({});
  const toggle = (k: string) => setOpenK((x) => ({ ...x, [k]: !x[k] }));
  const s = <K extends keyof Draft>(k: K) => (x: Draft[K]) => setV((d) => ({ ...d, [k]: x }));
  const list = (t: string, n: number) => t.split(',').map((x) => x.trim()).filter(Boolean).slice(0, n);
  const save = async () => {
    const e: Record<string, string> = {};
    if (!v.title.trim()) e.title = 'Enter the role';
    if (!(Number(v.seats) >= 1)) e.seats = 'At least 1 seat';
    if (v.min && v.max && +v.max < +v.min) e.max = 'Should be higher than the starting CTC';
    setErr(e);
    if (Object.keys(e).length) return;
    const need = list(v.need, 10);
    const jd = v.jd.trim() || draftJD(v.title.trim(), v.dept, v.loc, need);
    const body: Partial<Opening> = {
      title: v.title.trim(), dept: v.dept.trim(), mgr: v.mgr, seats: Math.floor(+v.seats), by: v.by, status: v.status, loc: v.loc.trim(), type: v.type,
      min: +v.min || 0, max: +v.max || 0, minx: +v.minx || 0, jd, sum: v.sum.trim() || firstLine(jd), need: need.length ? need : skillsIn(jd),
      test: v.test ? { n: v.tn.trim() || 'Skill test', b: v.tb.trim(), days: Math.max(1, +v.td || 3) } : null,
      rounds: v.rounds.filter((r) => r.n.trim()), skills: list(v.skills, 6).length ? list(v.skills, 6) : ['Role knowledge', 'Communication'], ask: v.ask,
      qs: v.qs.filter((q) => q.q.trim()), site: v.site,
    };
    setBusy(true);
    const saved = await upsertOpening(o?.id ?? null, body);
    setBusy(false);
    if (!saved) return;
    onClose();
    notify(o ? 'Opening saved' : 'Opening created');
    if (!o) setView('hiringopenings', saved.id);
  };
  const askSuwiDraft = () => {
    if (!v.title.trim()) { setErr({ title: 'Add the role first' }); return; }
    const jd = draftJD(v.title.trim(), v.dept, v.loc, list(v.need, 10));
    setV((d) => ({ ...d, jd, sum: d.sum || firstLine(jd), need: d.need || skillsIn(jd).join(', ') }));
    notify('Draft added. Please review it');
  };
  const pickPoints = () => {
    if (!v.jd.trim()) { notify('Add the job description first', undefined, true); return; }
    const k = skillsIn(v.jd);
    setV((d) => ({ ...d, sum: firstLine(d.jd), ...(k.length ? { need: k.join(', ') } : {}) }));
    notify(k.length ? 'Main points added. Please review them' : 'No known skills found. Please add them');
  };
  const names = [...new Set([...people, v.mgr, ...v.rounds.map((r) => r.who)].filter(Boolean))];
  return (
    <DrawerShell width={520} onClose={onClose} onEscape={onClose} label={o ? 'Edit opening' : 'New opening'} floating>
      <div style={{ padding: '18px 20px 14px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center' }}><div style={{ flex: 1, fontSize: 17, fontWeight: 600 }}>{o ? 'Edit opening' : 'New opening'}</div><CloseButton onClose={onClose} /></div>
      <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px', ...col }}>
        <Field label="Role" error={err.title}><Text value={v.title} onChange={s('title')} placeholder="For example, Lighting Artist" /></Field>
        <div style={row}><Field label="Department"><Text value={v.dept} onChange={s('dept')} /></Field><Field label="Hiring manager"><Choose value={v.mgr} onChange={s('mgr')} options={names} /></Field></div>
        <div style={row}><Field label="Seats" error={err.seats}><Text type="number" min="1" inputMode="numeric" value={v.seats} onChange={s('seats')} /></Field><Field label="To join by"><Text type="date" value={v.by} onChange={s('by')} /></Field></div>
        {o && <Field label="Status"><Choose value={v.status} onChange={(x) => s('status')(x as Opening['status'])} options={[['open', 'Open'], ['hold', 'On hold'], ['closed', 'Closed']]} /></Field>}
        <div>
          <Group title="Location and salary" open={!!openK.p1} onToggle={() => toggle('p1')}>
            <div style={col}>
              <div style={row}><Field label="Location"><Text value={v.loc} onChange={s('loc')} /></Field><Field label="Type"><Choose value={v.type} onChange={s('type')} options={[...JOB_TYPES]} /></Field></div>
              <div style={row}><Field label="CTC from, ₹ lakh"><Text type="number" step="0.5" min="0" value={v.min} onChange={s('min')} /></Field><Field label="CTC to, ₹ lakh" error={err.max}><Text type="number" step="0.5" min="0" value={v.max} onChange={s('max')} /></Field></div>
              <Field label="Least experience, in years"><Text type="number" step="0.5" min="0" value={v.minx} onChange={s('minx')} /></Field>
            </div>
          </Group>
          <Group title="Job description" open={!!openK.p2} onToggle={() => toggle('p2')}>
            <div style={col}>
              <Area value={v.jd} onChange={s('jd')} rows={8} />
              <div><button type="button" className="ds-suwi-btn" onClick={askSuwiDraft} style={suwiBtn}>Ask Suwi to draft</button></div>
              <Field label="In one line"><Area value={v.sum} onChange={s('sum')} rows={2} /></Field>
              <Field label="Key skills, separated by commas"><Text value={v.need} onChange={s('need')} /></Field>
              <div><button type="button" className="ds-suwi-btn" onClick={pickPoints} style={suwiBtn}>Ask Suwi to pick the main points</button></div>
            </div>
          </Group>
          <Group title="Test" summary={v.test ? v.tn : 'Not used'} open={!!openK.p6} onToggle={() => toggle('p6')}>
            <div style={col}>
              <Field label="Give a test?"><Choose value={v.test ? '1' : ''} onChange={(x) => s('test')(!!x)} options={[['', 'No'], ['1', 'Yes, after shortlisting']]} /></Field>
              {v.test && <><Field label="Name of the test"><Text value={v.tn} onChange={s('tn')} /></Field><Field label="What to do"><Area value={v.tb} onChange={s('tb')} /></Field><Field label="Days to finish it"><Text type="number" min="1" inputMode="numeric" value={v.td} onChange={s('td')} /></Field></>}
            </div>
          </Group>
          <Group title="Interview rounds" count={v.rounds.length} open={!!openK.p3} onToggle={() => toggle('p3')}>
            <div style={col}>
              {v.rounds.map((r, n) => (
                <div key={n} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <Text value={r.n} placeholder="Round name" onChange={(x) => s('rounds')(v.rounds.map((y, i) => (i === n ? { ...y, n: x } : y)))} />
                  <Choose value={r.who} onChange={(x) => s('rounds')(v.rounds.map((y, i) => (i === n ? { ...y, who: x } : y)))} options={names} />
                  <button type="button" aria-label="Remove round" onClick={() => s('rounds')(v.rounds.filter((_, i) => i !== n))} style={{ border: 'none', background: 'none', fontSize: 18, color: 'var(--ink-3)', cursor: 'pointer', width: 36 }}>×</button>
                </div>
              ))}
              <div><button type="button" className={btnClass()} style={btn()} onClick={() => s('rounds')([...v.rounds, { n: '', who: v.mgr }])}>Add a round</button></div>
              <Field label="Skills to rate, separated by commas"><Text value={v.skills} onChange={s('skills')} /></Field>
            </div>
          </Group>
          <Group title="Ask candidates for" count={v.ask.length} open={!!openK.p4} onToggle={() => toggle('p4')}>
            <Chips many options={ASK.map((a) => [a[0], a[1]] as [string, string])} value={v.ask} onChange={s('ask')} />
          </Group>
          <Group title="Must-have questions" count={v.qs.filter((q) => q.q.trim()).length} open={!!openK.p5} onToggle={() => toggle('p5')}>
            <div style={col}>
              {v.qs.map((q, n) => (
                <div key={n} style={{ display: 'flex', gap: 8 }}>
                  <Text value={q.q} placeholder="A yes or no question" onChange={(x) => s('qs')(v.qs.map((y, i) => (i === n ? { ...y, q: x } : y)))} />
                  <span style={{ width: 140, flexShrink: 0 }}><Choose value={q.a} onChange={(x) => s('qs')(v.qs.map((y, i) => (i === n ? { ...y, a: x as 'Yes' | 'No' } : y)))} options={[['Yes', 'Needs yes'], ['No', 'Needs no']]} /></span>
                </div>
              ))}
            </div>
          </Group>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, padding: '14px 20px', borderTop: '1px solid var(--line)' }}>
        <button type="button" className={btnClass()} style={btn()} onClick={onClose}>Cancel</button>
        <button type="button" className={btnClass('primary')} style={{ ...btn('primary'), flexGrow: 1 }} disabled={busy} onClick={() => void save()}>{o ? 'Save' : 'Create opening'}</button>
      </div>
    </DrawerShell>
  );
}
const suwiBtn = { display: 'inline-flex', alignItems: 'center', gap: 8, height: 38, padding: '0 14px', borderRadius: 999, border: '1px solid color-mix(in srgb, var(--suwi) 30%, var(--line))', background: 'linear-gradient(120deg, var(--surface), var(--suwi-soft))', color: 'var(--suwi-ink)', fontFamily: 'inherit', fontSize: 13, fontWeight: 500, cursor: 'pointer' } as const;

export function ShareDrawer({ opening: o, onClose }: { opening: Opening; onClose: () => void }) {
  const { data } = useHiring();
  const [src, setSrc] = useState('');
  const base = `${data?.careers ?? ''}/${o.id}`;
  const link = base + (src ? `?from=${src}` : '');
  const preview = `${window.location.origin}/careers/${o.id}?c=${encodeURIComponent(careersSlug(data?.careers ?? ''))}${src ? `&from=${src}` : ''}`;
  const copy = async () => { try { await navigator.clipboard.writeText(link); notify('Apply link copied'); } catch { notify(`Copy this link: ${link}`); } };
  return (
    <DrawerShell width={460} onClose={onClose} onEscape={onClose} label="Share role" floating>
      <div style={{ padding: '18px 20px 14px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center' }}><div style={{ flex: 1, fontSize: 17, fontWeight: 600 }}>Share role</div><CloseButton onClose={onClose} /></div>
      <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px', ...col }}>
        <div><Switch label="On the careers page" on={o.site} onChange={async (on) => { if (await upsertOpening(o.id, { ...o, site: on })) notify(on ? 'Posted to the careers page' : 'Taken off the careers page'); }} /></div>
        <Field label="Where are you posting it?"><Choose value={src} onChange={setSrc} options={[['', 'Anywhere'], ...LINK_SOURCES.map((k) => [k, sourceName(k)] as [string, string])]} /></Field>
        <div style={{ border: '1px solid var(--line-2)', borderRadius: 14, padding: '12px 14px', overflowWrap: 'anywhere', fontSize: 14 }}>{link}</div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className={btnClass()} style={btn()} onClick={() => void copy()}>Copy link</button>
          <a className={btnClass()} style={{ ...btn(), textDecoration: 'none' }} href={preview} target="_blank" rel="noopener noreferrer">Preview form</a>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, padding: '14px 20px', borderTop: '1px solid var(--line)' }}>
        <button type="button" className={btnClass('primary')} style={{ ...btn('primary'), flexGrow: 1 }} onClick={onClose}>Done</button>
      </div>
    </DrawerShell>
  );
}
