// Hiring › Funnel, Hiring › Interviews and Setup › Hiring.
import { useMemo, useState } from 'react';
import { Card, EmptyRow, LoadError, PageActions, SelectBox, SkeletonRows } from '../../ui';
import { btn, btnClass, cellMuted } from '../../ds';
import { InfoTip } from '../InfoTip';
import { FACTS, MESSAGES } from '../../../../../backend/src/shared/hiring';
import type { Fact, MessageKind } from '../../../../../backend/src/shared/hiring';
import type { Candidate } from '../../../services/hiring';
import { loadHiring, saveSettings, useHiring } from './data';
import { HiringDrawer, openDrawer, setNav } from './Drawer';
import { FUNNEL, late, num, reach, score, standing, today, whenT } from './logic';
import type { Standing } from './logic';
import { Area, Choose, Field, Group, HiringToast, PeopleTable, Pager, Text, col } from './kit';

const PAGE = 20;
const Loading = () => <Card padded><SkeletonRows rows={5} cols={4} /></Card>;
const Failed = () => <Card><LoadError text="Hiring could not be loaded." onRetry={() => void loadHiring(true)} /></Card>;
const names = (l: Candidate[]) => `${l.slice(0, 2).map((c) => c.name).join(', ')}${l.length > 2 ? ` and ${num(l.length - 2)} more` : ''}`;

export function HiringFunnel() {
  const { data, state } = useHiring();
  const [fr, setFr] = useState('');
  const [fs, setFs] = useState('');
  const [pg, setPg] = useState(0);
  if (state === 'error') return <Failed />;
  if (!data) return <Loading />;
  const ops = new Map(data.openings.map((o) => [o.id, o]));
  const o = ops.get(fr);
  const list = o ? data.candidates.filter((c) => c.op === o.id) : data.candidates;
  const steps = FUNNEL.filter(([k]) => k !== 'test' || (o ? o.test || list.some((c) => c.stage === 'test') : data.openings.some((x) => x.test)));
  const ix = (i: number) => FUNNEL.findIndex((x) => x[0] === steps[i][0]);
  const at = list.map((c) => [c, reach(c)] as const);
  const N = steps.map((_, i) => at.filter((x) => x[1] >= ix(i)).length);
  // Eased so that small steps stay visible.
  const w = (n: number) => (n && N[0] ? Math.max(7, (Math.log(n + 1) / Math.log(N[0] + 1)) * 100) : 2);
  const pc = (a: number, b: number) => { const x = (a / b) * 100; return `${x && x < 10 ? x.toFixed(1).replace('.0', '') : Math.round(x)}%`; };
  const i = steps.findIndex((x) => x[0] === fs);
  let L: Candidate[] = [];
  if (i >= 0 && N[i]) {
    const sv = new Map<Candidate, number>();
    const s = (c: Candidate) => { if (!sv.has(c)) sv.set(c, score(c, ops.get(c.op), data.settings.w).n ?? -1); return sv.get(c)!; };
    L = at.filter((x) => x[1] >= ix(i)).sort((a, b) => Number(a[0].stage === 'no') - Number(b[0].stage === 'no') || b[1] - a[1] || s(b[0]) - s(a[0])).map((x) => x[0]);
    setNav(L.map((c) => c.id));
  }
  const pages = Math.max(1, Math.ceil(L.length / PAGE)), page = Math.min(pg, pages - 1), V = L.slice(page * PAGE, (page + 1) * PAGE);
  return (
    <div style={{ ...col, gap: 16 }}>
      <PageActions>
        <InfoTip label="How the funnel counts" text="Each step counts everyone who got that far, including people who have since moved on or left. Roles without a test go straight to the interview." />
        <SelectBox value={fr} onChange={(v) => { setFr(v); setPg(0); }}>
          <option value="">All openings</option>
          {data.openings.filter((x) => x.id === fr || data.candidates.some((c) => c.op === x.id)).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
        </SelectBox>
      </PageActions>
      <Card padded style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {N[0] ? steps.map(([k, t], n) => {
          const a = w(N[n]), b = n < steps.length - 1 ? w(N[n + 1]) : a * 0.82, on = fs === k && N[n] > 0;
          return (
            <button key={k} type="button" aria-expanded={on} disabled={!N[n]} onClick={() => { setFs(fs === k ? '' : k); setPg(0); }} className="dc-row"
              style={{ display: 'grid', gridTemplateColumns: '130px minmax(0,1fr) 170px', alignItems: 'center', gap: 18, border: 'none', background: on ? 'var(--surface-2)' : 'none', padding: '0 14px', borderRadius: 16, textAlign: 'left', fontSize: 13.5, color: 'var(--ink-2)', minHeight: 68, cursor: N[n] ? 'pointer' : 'default', font: 'inherit' }}>
              <span><b style={{ display: 'block', fontSize: 22, fontWeight: 500, color: 'var(--ink)', lineHeight: 1.2, fontVariantNumeric: 'tabular-nums' }}>{num(N[n])}</b>{t}</span>
              <i aria-hidden style={{ height: 68, background: N[n] ? 'var(--accent)' : 'var(--line-2)', opacity: 1 - n * 0.11, clipPath: `polygon(${50 - a / 2}% 0,${50 + a / 2}% 0,${50 + b / 2}% 100%,${50 - b / 2}% 100%)` }} />
              <span style={{ textAlign: 'right', color: 'var(--ink-3)', fontSize: 13 }}>{n && N[n - 1] ? `${pc(N[n], N[n - 1])} from ${steps[n - 1][1].toLowerCase()}` : ''}</span>
            </button>
          );
        }) : <EmptyRow text="No candidates yet." />}
      </Card>
      {L.length > 0 && (
        <Card padded>
          <div style={{ fontSize: 16, fontWeight: 600, padding: '2px 4px 12px' }}>{steps[i][1]} <span style={{ ...cellMuted, fontSize: 16 }}>{num(L.length)}</span></div>
          <PeopleTable list={V} openings={ops} standingOf={(c) => standing(c, ops.get(c.op))} onOpen={(id) => openDrawer('cand', [id])}
            details={(c, s) => (s.k === 'new' ? ((n) => (n == null ? 'Not scored' : `ATS score ${n}`))(score(c, ops.get(c.op), data.settings.w).n) : s.x)} />
          <Pager page={page} pages={pages} total={L.length} shown={V.length} onPage={setPg} />
        </Card>
      )}
      <HiringDrawer />
      <HiringToast />
    </div>
  );
}

export function HiringInterviews() {
  const { data, state } = useHiring();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const rows = useMemo(() => (data?.candidates ?? []).flatMap((c) => c.iv.map((i) => ({ c, i }))).filter((x) => x.c.stage !== 'no' || x.i.fb).sort((a, b) => (a.i.d + a.i.t).localeCompare(b.i.d + b.i.t)), [data?.candidates]);
  if (state === 'error') return <Failed />;
  if (!data) return <Loading />;
  const ops = new Map(data.openings.map((o) => [o.id, o]));
  const T = ([
    ['due', 'Feedback due', (x: (typeof rows)[number]) => late(x.i)],
    ['today', 'Today', (x: (typeof rows)[number]) => !x.i.fb && !x.i.wait && !late(x.i) && x.i.d === today()],
    ['up', 'Coming up', (x: (typeof rows)[number]) => !x.i.fb && (x.i.wait || x.i.d > today())],
    ['done', 'Done', (x: (typeof rows)[number]) => !!x.i.fb],
  ] as const).map(([k, t, f]) => [k, t, rows.filter(f)] as const).filter((x) => x[2].length);
  const done = T.find((x) => x[0] === 'done');
  if (done) done[2].reverse();
  const ivStanding = (c: Candidate, i: (typeof rows)[number]['i']): Standing => (i.fb ? { k: 'fb', w: 'ok', t: `Feedback: ${i.fb.v}`, x: '' } : late(i) ? { k: 'due', w: 'me', t: 'Feedback due', x: '' } : i.wait ? { k: 'pick', w: 'wait', t: 'Picking a time', x: '' } : { k: 'up', w: 'wait', t: whenT(i), x: '' });
  return (
    <div style={{ ...col, gap: 16 }}>
      <PageActions><InfoTip label="About interviews" text="Interview feedback is added here, from each candidate's panel. Interviewers giving feedback from the Sowaka app comes with a later app release." /></PageActions>
      <Card padded style={{ paddingTop: 6, paddingBottom: 6 }}>
        {T.length ? T.map(([k, t, L], n) => {
          const on = open[k] ?? n === 0;
          const byId = new Map(L.map((x) => [x.c.id, x.i]));
          return (
            <Group key={k} title={t} count={num(L.length)} summary={names(L.map((x) => x.c))} open={on} onToggle={() => { setOpen({ ...open, [k]: !on }); setNav(L.map((x) => x.c.id)); }}>
              <PeopleTable list={L.map((x) => x.c)} openings={ops} standingOf={(c) => ivStanding(c, byId.get(c.id)!)} onOpen={(id) => { setNav(L.map((x) => x.c.id)); openDrawer('cand', [id]); }}
                details={(c) => { const i = byId.get(c.id)!; return `${i.r} with ${i.who}${i.wait ? '' : `, ${whenT(i)}`}`; }} />
            </Group>
          );
        }) : <EmptyRow text="No interviews yet." />}
      </Card>
      <HiringDrawer />
      <HiringToast />
    </div>
  );
}

const WEIGHTS: [string, string][] = [['0', 'Not counted'], ['1', 'Counts a little'], ['2', 'Counts'], ['3', 'Counts a lot']];
export function HiringSetup() {
  const { data, state } = useHiring();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [draft, setDraft] = useState<Record<string, string>>({});
  if (state === 'error') return <Failed />;
  if (!data) return <Loading />;
  const S = data.settings;
  const t = (k: string) => () => setOpen({ ...open, [k]: !open[k] });
  const val = (k: string, v: string) => draft[k] ?? v;
  const dirty = (keys: string[]) => keys.some((k) => k in draft);
  const saveTexts = (keys: string[], fn: () => Parameters<typeof saveSettings>[0]) => (
    <div><button type="button" className={btnClass('primary')} style={btn('primary')} disabled={!dirty(keys)} onClick={async () => { await saveSettings(fn()); setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k]) => !keys.includes(k)))); }}>Save</button></div>
  );
  const counted = FACTS.filter(([k]) => +S.w[k]).length;
  return (
    <div style={{ ...col, gap: 16 }}>
      <Card padded style={{ paddingTop: 6, paddingBottom: 6 }}>
        <Group title="ATS score" summary={`${counted} things counted`} open={!!open.sc} onToggle={t('sc')}>
          <div style={{ ...col, maxWidth: 620 }}>
            {FACTS.map(([k, l]) => <Field key={k} label={l}><Choose value={String(S.w[k as Fact])} onChange={(v) => void saveSettings({ w: { ...S.w, [k]: +v } })} options={WEIGHTS} /></Field>)}
            <div><InfoTip label="About the score" text="Anyone who misses a must-have question scores below 50. Details a candidate has not given are left out of their score." /></div>
          </div>
        </Group>
        <Group title="Applicant data" summary={`Kept for ${S.months} ${S.months === 1 ? 'month' : 'months'}`} open={!!open.dt} onToggle={t('dt')}>
          <div style={{ ...col, maxWidth: 620 }}>
            <Field label="Delete unsuccessful applications after, in months"><Text type="number" min="1" max="36" inputMode="numeric" value={val('months', String(S.months))} onChange={(v) => setDraft({ ...draft, months: v })} /></Field>
            <Field label="Notice shown before the form"><Area value={val('notice', S.notice)} onChange={(v) => setDraft({ ...draft, notice: v })} /></Field>
            {saveTexts(['months', 'notice'], () => ({ ...(draft.months !== undefined && +draft.months >= 1 ? { months: Math.floor(+draft.months) } : {}), ...(draft.notice !== undefined ? { notice: draft.notice } : {}) }))}
          </div>
        </Group>
        <Group title="Messages" summary={String(MESSAGES.length)} open={!!open.ms} onToggle={t('ms')}>
          <div style={{ ...col, maxWidth: 620 }}>
            {MESSAGES.map(([k, l]) => <Field key={k} label={l}><Area value={val(`tpl.${k}`, S.tpl[k])} rows={4} onChange={(v) => setDraft({ ...draft, [`tpl.${k}`]: v })} /></Field>)}
            <div><InfoTip label="About messages" text="Words in curly brackets, such as {name}, are filled in for each candidate. You can still edit a message before sending it." /></div>
            {saveTexts(MESSAGES.map(([k]) => `tpl.${k}`), () => ({ tpl: { ...S.tpl, ...Object.fromEntries(MESSAGES.filter(([k]) => `tpl.${k}` in draft).map(([k]) => [k, draft[`tpl.${k}`]])) } as Record<MessageKind, string> }))}
          </div>
        </Group>
      </Card>
      <HiringToast />
    </div>
  );
}
