// Performance › Appraisals (company feature `appraisals`): running one appraisal cycle in four steps.
// 1 Budget: the company budget split by team, and how each team's increments are decided (a team's
// method opens as its own page). 2–3 Recommendations and HR review: each head's recommendation, HR's
// changes with a reason, approving or sending back each team (a team opens as its own page). 4 Release:
// when new salaries start, the letter and when people see it.
// What it shows and how it behaves follow the "Sowaka appraisals" design; how it is drawn is the
// dashboard's own (shell page head and back arrow, cards, tiles, grid tables, pills, segmented control,
// inputs, buttons and the modal from ui.tsx / ds.ts / look.ts, in the theme's colours). Data and every
// change go through /admin/appraisals (services/appraisals.ts).
import { useEffect, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useAuth } from '../../auth/AuthContext';
import { useStore } from '../../store';
import { usePageHead } from '../../pageHead';
import { STAT } from '../../theme';
import type { Pill as PillT } from '../../theme';
import { Card, PageActions, Pill, SelectBox, SummaryCard } from '../../ui';
import { SEG, TH, TILES, TR, btn, btnClass, cardTitle, cellMuted, cellName, cellSub, inp, segBtn } from '../../ds';
import { SuwiOrb } from '../../suwi/SuwiPanel';
import { InfoTip } from '../InfoTip';
import { Modal } from '../kpiUi';
import * as L from '../look';
import '../look.css';
import { inr } from '../../../services/payroll';
import * as A from '../../../services/appraisals';
import type { CycleTeamView, CycleView, TeamMethod } from '../../../services/appraisals';
import { BELL_MIN_PEOPLE, costOf, placeInBands, placeInRows, whenLabel } from '../../../../../backend/src/shared/appraisals';

const METHOD_NAME: Record<string, string> = { bell: 'Bell curve', rate: 'Rating based', manual: 'Manual' };
const pct = (v: number | null | undefined) => (v == null ? '—' : `${Number.isInteger(v) ? v : v.toFixed(1)}%`);
const first = (name: string) => name.split(' ')[0];
const short = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '');
const INK2 = 'var(--ink-2)', INK3 = 'var(--ink-3)';
const tone = { submitted: { bg: 'var(--p-blue)', fg: 'var(--on-accent)' } as PillT };

/** A team's status as one pill: waiting, in, over budget, approved or sent back. */
function statusOf(t: CycleTeamView): { label: string; tone: PillT } {
  if (t.status === 'waiting') return { label: `Waiting on ${t.head.name}`, tone: STAT.Pending };
  if (t.status === 'sent_back') return { label: `Sent back to ${t.head.name}`, tone: STAT.Pending };
  if (t.status === 'approved') return { label: 'Approved', tone: STAT.Approved };
  const over = (t.finalPaise ?? 0) - t.budgetPaise;
  if (over > 0) return { label: `Over by ${inr(over)}`, tone: STAT.Declined };
  return { label: 'Submitted', tone: tone.submitted };
}

function SuwiButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="ds-suwi-btn" style={{ ...btn(), paddingLeft: 8, border: '1px solid color-mix(in srgb, var(--suwi) 30%, var(--line))', background: 'linear-gradient(120deg, var(--surface), var(--suwi-soft))', color: 'var(--suwi-ink)' }}>
      <SuwiOrb size={22} />{children}
    </button>
  );
}

/** A rupee amount typed as rupees, shown as ₹ with Indian grouping when not being typed in. */
function MoneyInput({ paise, onCommit, label, width = 128, big }: { paise: number; onCommit: (p: number) => void; label: string; width?: number; big?: boolean }) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => { if (text == null) return; const n = Math.round(Number(text.replace(/[^\d.]/g, '')) * 100); setText(null); if (Number.isFinite(n) && n !== paise) onCommit(n); };
  return (
    <input aria-label={label} className="ds-inp" value={text ?? inr(paise)} onFocus={() => setText(String(Math.round(paise / 100)))} onChange={(e) => setText(e.target.value)}
      onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
      inputMode="numeric" style={{ ...inp, width, height: big ? 40 : 34, borderRadius: 10, textAlign: 'right', fontVariantNumeric: 'tabular-nums', ...(big ? { fontSize: 15, fontWeight: 600 } : null) }} />
  );
}

/** A percentage, typed without the sign. */
function PctInput({ value, onChange, label, disabled, width = 64, mark }: { value: number; onChange: (v: number) => void; label: string; disabled?: boolean; width?: number; mark?: boolean }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <input aria-label={label} className="ds-inp" disabled={disabled} value={text ?? String(value)} inputMode="decimal"
        onChange={(e) => { setText(e.target.value); const n = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(n)) onChange(Math.max(0, Math.min(100, n))); }}
        onBlur={() => setText(null)} style={{ ...inp, width, height: 34, borderRadius: 10, padding: '0 8px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', ...(mark ? { borderColor: 'var(--accent)' } : null), ...(disabled ? { background: 'var(--surface-2)', color: INK2 } : null) }} />
      <span style={{ fontSize: 13, color: INK3 }}>%</span>
    </span>
  );
}

function Check({ checked, onChange, disabled, children }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; children: ReactNode }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 13, color: 'var(--ink)', cursor: disabled ? 'default' : 'pointer', flexWrap: 'wrap' }}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} style={{ width: 18, height: 18, accentColor: 'var(--accent)' }} />
      {children}
    </label>
  );
}

type Sub = { kind: 'method' | 'team'; team: string } | null;

export function Appraisals() {
  const { flash } = useStore();
  const { user } = useAuth();
  const [cycles, setCycles] = useState<{ id: string; label: string }[] | null>(null);
  const [cid, setCid] = useState('');
  const [C, setC] = useState<CycleView | null>(null);
  const [err, setErr] = useState('');
  const [sub, setSub] = useState<Sub>(null);
  const [step, setStep] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    A.listCycles().then((list) => {
      if (!live) return;
      setCycles(list);
      if (list.length) setCid(list[0].id); else setErr('No appraisal is running. Pick appraisal months in Setup › Performance › Appraisal months.');
    }).catch((e: unknown) => { if (live) setErr(e instanceof Error ? e.message : 'Could not load the appraisals'); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    if (!cid) return;
    let live = true;
    setC(null);
    A.getCycle(cid).then((c) => { if (live) { setC(c); setStep(null); } }).catch((e: unknown) => { if (live) setErr(e instanceof Error ? e.message : 'Could not load this appraisal'); });
    return () => { live = false; };
  }, [cid]);

  const subTeam = C && sub ? C.teams.find((t) => t.team === sub.team) ?? null : null;
  usePageHead(C && sub && subTeam
    ? sub.kind === 'method'
      ? { title: subTeam.team, eyebrow: `${C.label} appraisal · Budget`, onBack: () => setSub(null), backLabel: 'Back to budget' }
      : { title: subTeam.team, eyebrow: `${C.label} appraisal · HR review`, onBack: () => setSub(null), backLabel: 'Back to HR review' }
    : C ? { title: `${C.label} appraisal`, eyebrow: 'Performance · appraisals' } : null);

  if (!C) return <Card padded><div style={{ ...cellMuted, padding: 20 }}>{err || 'Loading…'}</div></Card>;

  /** Every change answers with the whole cycle, which replaces the one on screen. */
  const run = (p: Promise<CycleView>, done?: string, after?: (c: CycleView) => void) => {
    if (busy) return;
    setBusy(true);
    p.then((c) => { setC(c); if (done) flash(done); after?.(c); })
      .catch((e: unknown) => flash(e instanceof Error ? e.message : 'Something went wrong. Try again.', 'error'))
      .finally(() => setBusy(false));
  };

  const picker = (
    <PageActions>
      {cycles && <SelectBox value={cid} onChange={(v) => { setSub(null); setCid(v); }}>{cycles.map((c, i) => <option key={c.id} value={c.id}>{c.label}{i === 0 ? ' — current' : ''}</option>)}</SelectBox>}
    </PageActions>
  );

  if (sub && subTeam) {
    return sub.kind === 'method'
      ? <MethodPage C={C} t={subTeam} busy={busy} onDone={(m) => (C.stage === 'budget' ? run(A.saveMethod(C.id, subTeam.team, m), `${subTeam.team}: ${METHOD_NAME[m.method].toLowerCase()} saved`, () => setSub(null)) : setSub(null))} onCancel={() => setSub(null)} />
      : <TeamPage C={C} t={subTeam} run={run} onBack={() => setSub(null)} />;
  }

  const current = C.stage === 'budget' ? 1 : C.stage === 'review' ? 3 : 4;
  const shown = step ?? current;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, animation: 'fade .2s ease both' }}>
      {picker}
      <Stepper C={C} current={current} shown={shown} onPick={(s) => setStep(s === current ? null : s)} />
      {shown === 1 && <BudgetStep C={C} run={run} openMethod={(team) => setSub({ kind: 'method', team })} />}
      {(shown === 2 || shown === 3) && <ReviewStep C={C} run={run} openTeam={(team) => setSub({ kind: 'team', team })} onRelease={() => { setStep(null); }} />}
      {shown === 4 && <ReleaseStep C={C} run={run} signer={user?.name ?? ''} />}
    </div>
  );
}

// ---------- the four steps

function Stepper({ C, current, shown, onPick }: { C: CycleView; current: number; shown: number; onPick: (s: number) => void }) {
  const inN = C.teams.filter((t) => t.status === 'submitted' || t.status === 'approved').length, all = C.teams.length;
  const after = C.stage === 'release' || C.stage === 'scheduled';
  const d = C.dates;
  const steps: { n: number; title: string; sub: string; done: boolean; open: boolean }[] = [
    { n: 1, title: 'Budget', sub: C.stage === 'budget' ? `HR · ${d.budgetBy}` : `Sent ${short(C.sentAt)}`, done: C.stage !== 'budget', open: true },
    { n: 2, title: 'Recommendations', sub: C.stage === 'budget' ? `Heads · ${d.recommend}` : `${inN} of ${all} teams in`, done: C.stage !== 'budget' && inN === all, open: C.stage !== 'budget' },
    { n: 3, title: 'HR review', sub: C.stage === 'budget' ? `HR · ${d.review}` : after ? 'Every team approved' : `HR · ${d.reviewBy}`, done: after, open: C.stage !== 'budget' },
    { n: 4, title: 'Release', sub: C.stage === 'scheduled' ? `Scheduled · ${whenLabel(C.release.seeAt)}` : `Effective ${d.effectiveShort}`, done: C.stage === 'scheduled', open: after },
  ];
  return (
    <Card padded style={{ padding: '16px 20px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))', gap: 12 }}>
      {steps.map((s) => {
        const isCur = s.n === current || (current === 3 && s.n === 2 && !s.done);
        const isShown = s.n === shown || (shown === 3 && s.n === 2) || (shown === 2 && s.n === 3);
        return (
          <button key={s.n} type="button" disabled={!s.open} onClick={() => onPick(s.n === 2 ? 3 : s.n)} aria-current={isShown ? 'step' : undefined}
            style={{ font: 'inherit', textAlign: 'left', border: 'none', background: 'none', padding: 0, cursor: s.open ? 'pointer' : 'default', display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 13, fontWeight: isShown ? 600 : 400, color: isShown ? 'var(--ink)' : INK2 }}>{s.n} · {s.title}{s.done ? ' ✓' : ''}</span>
            <span style={{ fontSize: 12, color: isShown ? INK2 : INK3 }}>{s.sub}</span>
            <span aria-hidden style={{ height: 4, borderRadius: 4, background: isShown ? 'var(--sel)' : s.done || isCur ? 'var(--accent-line)' : 'var(--line)' }} />
          </button>
        );
      })}
    </Card>
  );
}

const BUDGET_COLS = '1.6fr 0.8fr 1.4fr 1.3fr 0.8fr 1.3fr 1.5fr';

function BudgetStep({ C, run, openMethod }: { C: CycleView; run: (p: Promise<CycleView>, done?: string, after?: (c: CycleView) => void) => void; openMethod: (team: string) => void }) {
  const { flash } = useStore();
  const edit = C.stage === 'budget';
  /** Budgets before Suwi's last split, by team, shown as a change on the rows it moved. */
  const [moved, setMoved] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!Object.keys(moved).length) return;
    const id = window.setTimeout(() => setMoved({}), 8000);
    return () => window.clearTimeout(id);
  }, [moved]);
  const suwiSplit = () => {
    const before = Object.fromEntries(C.teams.map((t) => [t.team, t.budgetPaise]));
    run(A.suggestSplit(C.id), undefined, (c) => {
      const ch = c.teams.filter((t) => before[t.team] !== t.budgetPaise);
      if (!ch.length) { setMoved({}); flash('Budgets already match Suwi’s split'); return; }
      setMoved(Object.fromEntries(ch.map((t) => [t.team, before[t.team] ?? 0])));
      const named = ch.slice(0, 2).map((t) => `${t.team} ${inr(before[t.team] ?? 0)} → ${inr(t.budgetPaise)}`).join(', ');
      flash(`Suwi changed ${ch.length} team budget${ch.length === 1 ? '' : 's'}: ${named}${ch.length > 2 ? ` and ${ch.length - 2} more` : ''}`);
    });
  };
  const left = C.companyBudgetPaise - C.givenPaise;
  const people = C.teams.reduce((s, t) => s + t.people.length, 0), ctc = C.teams.reduce((s, t) => s + t.ctcPaise, 0);
  const share = C.companyBudgetPaise > 0 ? Math.min(100, (C.givenPaise / C.companyBudgetPaise) * 100) : 0;
  const ofCtc = (b: number, c: number) => (c > 0 ? `${((b / c) * 100).toFixed(1)}%` : '—');
  const send = () => {
    if (C.teams.some((t) => !(t.budgetPaise > 0))) return run(Promise.reject(new Error('Give every team a budget first')));
    if (left < 0) return run(Promise.reject(new Error(`Teams have ${inr(-left)} more than the company budget`)));
    run(A.sendToHeads(C.id), `Sent to ${C.teams.length} heads`);
  };
  return (
    <>
      <Card padded style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13, color: INK2 }}>Company budget</span>
            {edit ? <MoneyInput big width={150} label="Company budget" paise={C.companyBudgetPaise} onCommit={(p) => run(A.saveBudget(C.id, { companyBudgetPaise: p }))} />
              : <span style={{ fontSize: 15, fontWeight: 600 }}>{inr(C.companyBudgetPaise)}</span>}
            <span style={{ fontSize: 13, color: INK2 }}>{inr(C.givenPaise)} given to teams · <span style={{ fontWeight: 600, color: left < 0 ? 'var(--bad)' : 'var(--ink)' }}>{left < 0 ? `${inr(-left)} over` : `${inr(left)} left`}</span></span>
          </div>
          {edit && <SuwiButton onClick={suwiSplit}>Ask Suwi to suggest a split</SuwiButton>}
        </div>
        <div style={L.barTrack}><div style={{ width: `${share}%`, height: '100%', background: left < 0 ? 'var(--bad)' : 'var(--accent)', borderRadius: 99 }} /></div>
        <div style={{ overflowX: 'auto' }}>
          <div style={{ minWidth: 860 }}>
            <div style={TH(BUDGET_COLS)}>
              <div>Team</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>People<InfoTip label="who is counted" text={`Everyone who joined before ${new Date(C.dates.joinedBefore).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}, is not on notice, and has a salary and at least one formal review since the last appraisal.`} /></div>
              <div>Current CTC (annual)</div><div>Budget</div><div>% of CTC</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Method<InfoTip label="method" text={`How the team’s budget is split across people. Bell curve is offered only for teams of ${BELL_MIN_PEOPLE} or more.`} /></div>
              <div>Recommends</div>
            </div>
            {C.teams.map((t) => (
              <div key={t.team} className="dc-row" style={{ ...TR(BUDGET_COLS), ...(moved[t.team] != null ? { background: 'var(--accent-soft)', transition: 'background .3s' } : { transition: 'background .6s' }) }}>
                <div style={cellName}>{t.team}</div>
                <div>{t.people.length}</div>
                <div style={{ fontVariantNumeric: 'tabular-nums' }}>{inr(t.ctcPaise)}</div>
                <div>{edit ? <MoneyInput label={`${t.team} budget`} paise={t.budgetPaise} onCommit={(p) => run(A.saveBudget(C.id, { teams: [{ team: t.team, budgetPaise: p }] }))} /> : <span style={{ fontVariantNumeric: 'tabular-nums' }}>{inr(t.budgetPaise)}</span>}</div>
                <div style={{ color: INK3, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>{ofCtc(t.budgetPaise, t.ctcPaise)}
                  {moved[t.team] != null && <span style={{ fontSize: 12, fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: t.budgetPaise > moved[t.team] ? 'var(--ok)' : 'var(--bad)' }}>{t.budgetPaise > moved[t.team] ? '+' : '−'}{inr(Math.abs(t.budgetPaise - moved[t.team]))}</span>}
                </div>
                <div><button type="button" onClick={() => openMethod(t.team)} className={btnClass('ghost')} style={{ ...btn('ghost', 'sm'), paddingLeft: 0 }}>{METHOD_NAME[t.method.method]} ›</button></div>
                <div style={{ color: INK2 }}>{t.head.name}</div>
              </div>
            ))}
            <div style={{ ...TR(BUDGET_COLS, true), fontWeight: 600 }}>
              <div>Total</div><div>{people}</div><div style={{ fontVariantNumeric: 'tabular-nums' }}>{inr(ctc)}</div>
              <div style={{ fontVariantNumeric: 'tabular-nums', paddingRight: edit ? 10 : 0, textAlign: edit ? 'right' : 'left', width: edit ? 128 : 'auto' }}>{inr(C.givenPaise)}</div>
              <div>{ofCtc(C.givenPaise, ctc)}</div><div /><div />
            </div>
          </div>
        </div>
      </Card>
      {edit && (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" onClick={send} className={btnClass('primary')} style={btn('primary')}>Send to heads</button>
        </div>
      )}
    </>
  );
}

const REVIEW_COLS = '2.2fr 1.3fr 2fr 1.8fr';

function ReviewStep({ C, run, openTeam, onRelease }: { C: CycleView; run: (p: Promise<CycleView>, done?: string, after?: (c: CycleView) => void) => void; openTeam: (team: string) => void; onRelease: () => void }) {
  const inTeams = C.teams.filter((t) => t.status === 'submitted' || t.status === 'approved');
  const waiting = C.teams.filter((t) => t.status === 'waiting' || t.status === 'sent_back');
  const over = inTeams.filter((t) => (t.finalPaise ?? 0) > t.budgetPaise && t.status !== 'approved');
  const recSoFar = inTeams.reduce((s, t) => s + (t.finalPaise ?? 0), 0), budgetIn = inTeams.reduce((s, t) => s + t.budgetPaise, 0);
  const allApproved = C.teams.every((t) => t.status === 'approved');
  const toNudge = waiting.filter((t) => !t.reminded);
  const heads = [...new Set(toNudge.map((t) => t.head.name))];
  const live = C.stage === 'review';
  return (
    <>
      <div style={{ ...TILES, gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))' }}>
        <SummaryCard label="Teams in" value={`${inTeams.length} / ${C.teams.length}`} sub={waiting.length ? `${waiting.length} waiting on heads` : 'All in'} />
        <SummaryCard label="Recommended so far" value={inr(recSoFar)} sub={`of ${inr(budgetIn)} for those teams`} />
        <SummaryCard label="Needs your call" value={String(over.length)} sub={over.length ? `${over.map((t) => t.team).join(', ')} ${over.length === 1 ? 'is' : 'are'} over budget` : 'Nothing over budget'} />
      </div>
      <Card padded style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 6 }}>
          <span style={cardTitle}>Teams</span>
          {live && heads.length > 0 && <SuwiButton onClick={() => run(A.remindHeads(C.id, toNudge.map((t) => t.team)), `Suwi is reminding ${heads.join(' and ')}`)}>Ask Suwi to nudge {heads.join(' and ')}</SuwiButton>}
        </div>
        <div style={TH(REVIEW_COLS)}><div>Team</div><div>Method</div><div>Recommended / budget</div><div>Status</div></div>
        {C.teams.map((t, i) => {
          const s = statusOf(t);
          return (
            <button key={t.team} type="button" onClick={() => openTeam(t.team)} className="dc-row" style={{ ...TR(REVIEW_COLS, i === C.teams.length - 1), font: 'inherit', color: 'inherit', textAlign: 'left', background: 'none', borderLeft: 'none', borderRight: 'none', borderTop: 'none', cursor: 'pointer', width: '100%' }}>
              <div style={cellName}>› {t.team} <span style={{ fontWeight: 400, color: INK3 }}>{t.people.length}</span></div>
              <div style={{ color: INK2 }}>{METHOD_NAME[t.method.method]}</div>
              <div style={{ fontVariantNumeric: 'tabular-nums' }}>{t.finalPaise == null ? '—' : inr(t.finalPaise)} / {inr(t.budgetPaise)}</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}><Pill label={s.label} tone={s.tone} />{t.reminded && (t.status === 'waiting' || t.status === 'sent_back') && <span style={{ ...cellSub, fontSize: 12 }}>Nudged</span>}</div>
            </button>
          );
        })}
      </Card>
      {live && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          {!allApproved && <span style={{ fontSize: 12.5, color: INK3 }}>Approve every team to move on</span>}
          <button type="button" disabled={!allApproved} onClick={() => run(A.moveToRelease(C.id), 'Every team approved: on to release', onRelease)} className={btnClass(allApproved ? 'primary' : 'secondary')} style={{ ...btn(allApproved ? 'primary' : 'secondary'), ...(allApproved ? null : { opacity: 0.55, cursor: 'not-allowed' }) }}>Move to release</button>
        </div>
      )}
    </>
  );
}

function ReleaseStep({ C, run, signer }: { C: CycleView; run: (p: Promise<CycleView>, done?: string) => void; signer: string }) {
  const people = C.teams.flatMap((t) => t.people);
  const raised = people.filter((p) => (p.final ?? 0) > 0);
  const total = people.reduce((s, p) => s + costOf(p.ctcPaise, p.final ?? 0), 0), ctc = people.reduce((s, p) => s + p.ctcPaise, 0);
  const avg = ctc > 0 ? (total / ctc) * 100 : 0;
  const scheduled = C.stage === 'scheduled';
  const [preview, setPreview] = useState(false);
  const r = C.release;
  const fld: CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, padding: '16px 0', borderBottom: '1px solid var(--line)', fontSize: 13.5, color: 'var(--ink)', flexWrap: 'wrap' };
  const sample = raised[0] ?? people[0];
  return (
    <>
      <div style={{ ...TILES, gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))' }}>
        <SummaryCard label="People getting a revision" value={`${raised.length} / ${people.length}`} sub={people.length - raised.length ? `${people.length - raised.length} at 0%` : 'Everyone'} />
        <SummaryCard label="Total increment" value={inr(total)} sub={`of ${inr(C.companyBudgetPaise)} budget`} />
        <SummaryCard label="Average increment" value={`${avg.toFixed(1)}%`} sub={`Across ${C.teams.length} teams`} />
      </div>
      <Card padded style={{ maxWidth: 860, padding: '6px 24px 20px', display: 'flex', flexDirection: 'column' }}>
        <div style={fld}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>New salaries start<InfoTip label="when new salaries start" text={`They are paid from the ${C.dates.effectiveLabel.split(' ')[1]} payroll. If that payroll has already run when you release, the difference is paid as arrears the month after.`} /></span>
          <span style={{ fontWeight: 500 }}>{C.dates.effectiveLabel}</span>
        </div>
        <div style={fld}>
          <span>Letter</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {scheduled ? <span style={{ fontWeight: 500 }}>{r.letter}</span> : <SelectBox value={r.letter} onChange={(v) => run(A.saveRelease(C.id, { letter: v }))}><option value="Salary revision letter">Salary revision letter</option></SelectBox>}
            {sample && <button type="button" onClick={() => setPreview(true)} className={btnClass('ghost')} style={btn('ghost', 'sm')}>Preview</button>}
          </span>
        </div>
        <div style={fld}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>Employees see it<InfoTip label="when employees see it" text="Each person gets their letter and new salary in the app, with a notification. Nobody sees anyone else’s." /></span>
          {scheduled ? <span style={{ fontWeight: 500 }}>On {whenLabel(r.seeAt)}</span>
            : <input type="datetime-local" aria-label="When employees see it" className="ds-inp" value={r.seeAt} max={`${C.dates.effectiveFrom}T00:00`} onChange={(e) => e.target.value && run(A.saveRelease(C.id, { seeAt: e.target.value }))} style={{ ...inp, width: 230, height: 40 }} />}
        </div>
        <div style={{ ...fld, borderBottom: 'none' }}>
          <Check checked={r.headsSee} disabled={scheduled} onChange={(v) => run(A.saveRelease(C.id, { headsSee: v }))}>Heads see their team’s final increments</Check>
        </div>
        <div style={{ ...L.note, fontSize: 12.5, lineHeight: 1.6 }}>
          {raised.length} salary structures are updated in Payroll from {C.dates.effectiveLabel}. The {C.dates.effectiveLabel.split(' ')[1]} payroll check lists them under “salary revised since last payroll”.
        </div>
      </Card>
      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 12, flexWrap: 'wrap', maxWidth: 860 }}>
        {scheduled ? (
          <>
            <Pill label={`Release scheduled · ${whenLabel(r.seeAt)}`} tone={STAT.Approved} />
            <button type="button" onClick={() => run(A.scheduleRelease(C.id, false), 'Release cancelled')} className={btnClass()} style={btn()}>Cancel release</button>
          </>
        ) : (
          <>
            <span style={{ fontSize: 12.5, color: INK3 }}>Letters can’t be taken back once they go out</span>
            <button type="button" onClick={() => run(A.scheduleRelease(C.id, true), `Release scheduled for ${whenLabel(r.seeAt)}`)} className={btnClass('primary')} style={btn('primary')}>Schedule release</button>
          </>
        )}
      </div>
      {preview && sample && (
        <Modal title={r.letter} subtitle={`What ${sample.name} sees`} width={640} onClose={() => setPreview(false)} footer={<button type="button" onClick={() => setPreview(false)} className={btnClass()} style={btn()}>Close</button>}>
          <div style={{ fontSize: 13.5, lineHeight: 1.7, color: 'var(--ink)', display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>Dear {first(sample.name)},</div>
            <div>Following this year’s appraisal, your annual CTC is revised from <strong>{inr(sample.ctcPaise)}</strong> to <strong>{inr(sample.ctcPaise + costOf(sample.ctcPaise, sample.final ?? 0))}</strong>, an increase of {pct(sample.final)}, with effect from {C.dates.effectiveLabel}.</div>
            <div>Your new salary will be paid from the {C.dates.effectiveLabel.split(' ')[1]} payroll. Your payslip will show the revised components.</div>
            <div>Thank you for your work this year.</div>
            <div>{signer}<br /><span style={{ color: INK3 }}>HR</span></div>
          </div>
        </Modal>
      )}
    </>
  );
}

// ---------- a team's method (from the budget step)

function MethodPage({ C, t, busy, onDone, onCancel }: { C: CycleView; t: CycleTeamView; busy: boolean; onDone: (m: TeamMethod) => void; onCancel: () => void }) {
  const [M, setM] = useState<TeamMethod>(() => JSON.parse(JSON.stringify(t.method)));
  const edit = C.stage === 'budget';
  const head = first(t.head.name);
  const set = (p: Partial<TeamMethod>) => setM((m) => ({ ...m, ...p }));
  const shareSum = M.bell.bands.reduce((s, b) => s + b.share, 0);
  const total = (cost: number) => <span style={{ whiteSpace: 'nowrap' }}>{inr(cost)} <span style={{ fontWeight: 400, color: cost > t.budgetPaise ? 'var(--bad)' : INK2 }}>of {inr(t.budgetPaise)}</span></span>;
  const bands = placeInBands(M.bell.bands, t.people), rows = placeInRows(M.rate.rows, t.people);
  const maxShare = Math.max(...M.bell.bands.map((b) => b.share), 1);
  const BELL = '1.4fr 1fr 0.7fr 1fr 1.2fr', RATE = '1.6fr 1fr 1fr 1.2fr';
  return (
    <div style={{ maxWidth: 860, display: 'flex', flexDirection: 'column', gap: 16, animation: 'fade .2s ease both' }}>
      <div style={{ fontSize: 13, color: INK2 }}>{t.people.length} people · {inr(t.budgetPaise)} budget · {t.head.name} recommends</div>
      <Card padded style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 24 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>How are increments decided?<InfoTip label="methods" text="Bell curve places people in bands by appraisal score. Rating based maps each score range to an increment. Manual lets the head type each increment." /></div>
          <div style={{ ...SEG, alignSelf: 'flex-start' }} role="group" aria-label="Method">
            {(['bell', 'rate', 'manual'] as const).map((k) => {
              const off = !edit || (k === 'bell' && !t.bellAllowed);
              return <button key={k} type="button" aria-pressed={M.method === k} disabled={off && M.method !== k} title={k === 'bell' && !t.bellAllowed ? `For teams of ${BELL_MIN_PEOPLE} or more` : undefined} onClick={() => set({ method: k })} style={{ ...segBtn(M.method === k), ...(off && M.method !== k ? { opacity: 0.45, cursor: 'not-allowed' } : null) }}>{METHOD_NAME[k]}</button>;
            })}
          </div>
        </div>

        {M.method === 'bell' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div aria-hidden style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 96, padding: '0 12px', borderBottom: '1px solid var(--line-2)' }}>
                {[...bands].reverse().map((b) => <div key={b.band.key} style={{ flex: 1, height: `${Math.max(6, (b.band.share / maxShare) * 92)}%`, background: b.band.key === 'solid' ? 'var(--accent)' : b.band.key === 'strong' || b.band.key === 'dev' ? 'color-mix(in srgb, var(--accent) 50%, var(--surface))' : 'var(--accent-soft)', borderRadius: '8px 8px 0 0' }} />)}
              </div>
              <div style={{ display: 'flex', gap: 6, padding: '0 12px', fontSize: 12, textAlign: 'center' }}>
                {[...bands].reverse().map((b) => <div key={b.band.key} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}><span style={{ fontWeight: 500 }}>{b.lo == null ? '—' : b.lo === b.hi ? b.lo.toFixed(1) : `${b.lo.toFixed(1)} – ${b.hi!.toFixed(1)}`}</span><span style={{ color: INK3 }}>{b.band.label}</span></div>)}
              </div>
            </div>
            <div>
              <div style={TH(BELL)}><div>Band</div><div>Share of team</div><div>People</div><div>Increment</div><div>Estimated cost</div></div>
              {bands.map((b, i) => (
                <div key={b.band.key} style={TR(BELL)}>
                  <div style={cellName}>{b.band.label}</div>
                  <div><PctInput label={`${b.band.label} share`} disabled={!edit} value={b.band.share} onChange={(v) => set({ bell: { ...M.bell, bands: M.bell.bands.map((x, j) => (j === i ? { ...x, share: v } : x)) } })} /></div>
                  <div>{b.people.length}</div>
                  <div><PctInput label={`${b.band.label} increment`} disabled={!edit} value={b.band.inc} onChange={(v) => set({ bell: { ...M.bell, bands: M.bell.bands.map((x, j) => (j === i ? { ...x, inc: v } : x)) } })} /></div>
                  <div style={{ fontVariantNumeric: 'tabular-nums' }}>{inr(b.cost)}</div>
                </div>
              ))}
              <div style={{ ...TR(BELL, true), fontWeight: 600 }}><div>Total</div><div style={{ color: Math.round(shareSum) === 100 ? 'var(--ink)' : 'var(--warn)' }}>{shareSum}%</div><div>{t.people.length}</div><div /><div>{total(bands.reduce((s, b) => s + b.cost, 0))}</div></div>
            </div>
            <Check checked={M.bell.headCanMove} disabled={!edit} onChange={(v) => set({ bell: { ...M.bell, headCanMove: v } })}>{head} can move a person one band up or down<InfoTip label="moving a person" text="People are first placed by appraisal score. The head can swap people between neighbouring bands, as long as each band keeps its size." /></Check>
          </div>
        )}

        {M.method === 'rate' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div>
              <div style={TH(RATE)}><div>Appraisal score</div><div>People</div><div>Increment</div><div>Estimated cost</div></div>
              {rows.map((r, i) => (
                <div key={r.label} style={TR(RATE)}>
                  <div style={cellName}>{r.label}</div>
                  <div>{r.people.length}</div>
                  <div><PctInput label={`Increment for ${r.label}`} disabled={!edit} value={r.row.inc} onChange={(v) => set({ rate: { ...M.rate, rows: M.rate.rows.map((x, j) => (j === i ? { ...x, inc: v } : x)) } })} /></div>
                  <div style={{ fontVariantNumeric: 'tabular-nums' }}>{inr(r.cost)}</div>
                </div>
              ))}
              <div style={{ ...TR(RATE, true), fontWeight: 600 }}><div>Total</div><div>{t.people.length}</div><div /><div>{total(rows.reduce((s, r) => s + r.cost, 0))}</div></div>
            </div>
            <Check checked={M.rate.scaleDown} disabled={!edit} onChange={(v) => set({ rate: { ...M.rate, scaleDown: v } })}>If the total goes over budget, scale everyone down to fit</Check>
            <Check checked={M.rate.headChange} disabled={!edit} onChange={(v) => set({ rate: { ...M.rate, headChange: v } })}>{head} can change a person’s increment by up to <PctInput label="Allowed change" disabled={!edit || !M.rate.headChange} width={52} value={M.rate.headChangeBy} onChange={(v) => set({ rate: { ...M.rate, headChangeBy: v } })} /></Check>
          </div>
        )}

        {M.method === 'manual' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.6, color: INK2, maxWidth: 560 }}>{head} types an increment for each person, sees the budget left while typing, and can’t submit over it.</p>
            <Check checked={M.manual.showScore} disabled={!edit} onChange={(v) => set({ manual: { ...M.manual, showScore: v } })}>Show {head} each person’s appraisal score</Check>
            <Check checked={M.manual.allowOver} disabled={!edit} onChange={(v) => set({ manual: { ...M.manual, allowOver: v } })}>Let {head} go over budget with a reason</Check>
          </div>
        )}
      </Card>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
        {edit && <button type="button" onClick={onCancel} className={btnClass()} style={btn()}>Cancel</button>}
        <button type="button" disabled={busy} onClick={() => { if (edit && M.method === 'bell' && Math.round(shareSum) !== 100) return; onDone(M); }} className={btnClass('primary')} style={{ ...btn('primary'), opacity: edit && M.method === 'bell' && Math.round(shareSum) !== 100 ? 0.5 : 1 }}>Done</button>
      </div>
    </div>
  );
}

// ---------- one team in HR review

function TeamPage({ C, t, run, onBack }: { C: CycleView; t: CycleTeamView; run: (p: Promise<CycleView>, done?: string, after?: (c: CycleView) => void) => void; onBack: () => void }) {
  const [reason, setReason] = useState<{ userId: string; name: string; from: number; pct: number; text: string } | null>(null);
  const [back, setBack] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, number>>({});
  useEffect(() => { setDraft({}); }, [t]);
  const head = first(t.head.name);
  const s = statusOf(t);
  const isIn = t.status === 'submitted' || t.status === 'approved';
  const live = C.stage === 'review';
  const canEdit = live && t.status === 'submitted';
  const over = (t.finalPaise ?? 0) - t.budgetPaise;
  const newCtc = (ctc: number, p: number | null) => (p == null ? '—' : inr(ctc + costOf(ctc, p)));
  const COLS = '2fr 0.8fr 1.3fr 1fr 1.1fr 1.3fr 0.9fr';
  const WAIT = '2fr 0.8fr 1.3fr 1.3fr';
  const commit = (userId: string, name: string) => {
    const p = t.people.find((x) => x.userId === userId)!;
    const v = draft[userId];
    if (v == null || v === p.final) return;
    if (v === p.rec) return run(A.setFinal(C.id, t.team, userId, v, ''), `${name}: back to ${head}’s ${pct(v)}`);
    setReason({ userId, name, from: p.rec ?? 0, pct: v, text: p.edited?.reason ?? '' });
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, animation: 'fade .2s ease both' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <Pill label={s.label} tone={s.tone} />
        <span style={{ fontSize: 13, color: INK2 }}>{t.people.length} people · {METHOD_NAME[t.method.method]} · {t.finalPaise == null ? inr(t.budgetPaise) + ' budget' : `${inr(t.finalPaise)} of ${inr(t.budgetPaise)}`} · {t.head.name} recommends{t.recsBy === 'hr' ? ' (filled in by HR)' : ''}</span>
      </div>

      {!isIn && live && (
        <div style={{ ...L.note, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span>{t.status === 'sent_back' ? `Sent back to ${t.head.name}: “${t.sentBackNote}”.` : `${t.head.name} hasn’t sent a recommendation yet.`}{t.reminded ? ' Suwi has nudged them.' : ''}</span>
          <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {!t.reminded && <SuwiButton onClick={() => run(A.remindHeads(C.id, [t.team]), `Suwi is reminding ${t.head.name}`)}>Ask Suwi to nudge {head}</SuwiButton>}
            <button type="button" onClick={() => run(A.fillForHead(C.id, t.team), t.method.method === 'manual' ? `Filled in for ${t.head.name} from the team’s budget and scores` : `Filled in for ${t.head.name} from the team’s ${METHOD_NAME[t.method.method].toLowerCase()}`)} className={btnClass()} style={btn()}>Fill in for {head}</button>
          </span>
        </div>
      )}

      <Card padded>
        <div style={{ overflowX: 'auto' }}>
          {isIn ? (
            <div style={{ minWidth: 760 }}>
              <div style={TH(COLS)}>
                <div>Employee</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Score<InfoTip label="score" text="Average of the formal reviews since the last appraisal. Scores can’t be changed here." /></div>
                <div>Current CTC</div><div>{head}’s %</div><div>Final %</div><div>New CTC</div><div />
              </div>
              {t.people.map((p, i) => {
                const v = draft[p.userId] ?? p.final ?? 0;
                return (
                  <div key={p.userId} style={TR(COLS, i === t.people.length - 1)}>
                    <div style={{ minWidth: 0 }}><div style={cellName}>{p.name}</div><div style={cellSub}>{p.designation}</div></div>
                    <div>{p.score.toFixed(1)}</div>
                    <div style={{ fontVariantNumeric: 'tabular-nums' }}>{inr(p.ctcPaise)}</div>
                    <div>{pct(p.rec)}</div>
                    <div onBlur={() => commit(p.userId, p.name)}>{canEdit ? <PctInput label={`${p.name} final increment`} value={v} mark={!!p.edited} onChange={(x) => setDraft((d) => ({ ...d, [p.userId]: x }))} /> : <span style={{ fontWeight: 500 }}>{pct(p.final)}</span>}</div>
                    <div style={{ fontVariantNumeric: 'tabular-nums' }}>{newCtc(p.ctcPaise, draft[p.userId] ?? p.final)}</div>
                    <div>{p.edited && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--accent-ink)' }}>Edited<InfoTip label="this change" text={`Changed by HR from ${pct(p.edited.from)} to ${pct(p.edited.pct)}. Reason: ${p.edited.reason}`} /></span>}</div>
                  </div>
                );
              })}
              <div style={{ ...TR(COLS, true), fontWeight: 600, borderTop: '1px solid var(--line)' }}>
                <div>Total</div><div /><div style={{ fontVariantNumeric: 'tabular-nums' }}>{inr(t.ctcPaise)}</div><div /><div style={{ color: over > 0 ? 'var(--bad)' : 'var(--ink)' }}>{t.finalPaise == null ? '' : inr(t.finalPaise)}</div>
                <div style={{ fontVariantNumeric: 'tabular-nums' }}>{t.finalPaise == null ? '' : inr(t.ctcPaise + t.finalPaise)}</div><div />
              </div>
            </div>
          ) : (
            <div style={{ minWidth: 600 }}>
              <div style={TH(WAIT)}><div>Employee</div><div>Score</div><div>Current CTC</div><div>{METHOD_NAME[t.method.method]} gives</div></div>
              {t.people.map((p, i) => (
                <div key={p.userId} style={TR(WAIT, i === t.people.length - 1)}>
                  <div style={{ minWidth: 0 }}><div style={cellName}>{p.name}</div><div style={cellSub}>{p.designation}</div></div>
                  <div>{p.score.toFixed(1)}</div>
                  <div style={{ fontVariantNumeric: 'tabular-nums' }}>{inr(p.ctcPaise)}</div>
                  <div style={{ color: INK2 }}>{t.method.method === 'manual' ? `${head} types it` : pct(p.suggested)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>

      {live && isIn && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {over > 0 && t.status === 'submitted' && <span style={{ fontSize: 12.5, color: 'var(--bad)', marginRight: 'auto' }}>{inr(over)} over the team’s budget</span>}
          <button type="button" onClick={() => setBack('')} className={btnClass()} style={btn()}>Send back to {head}</button>
          {t.status === 'submitted' && <button type="button" onClick={() => run(A.approveTeam(C.id, t.team), `${t.team} approved`, onBack)} className={btnClass('dark')} style={btn('dark')}>Approve {t.team}</button>}
        </div>
      )}

      {reason && (
        <Modal title={`Change ${reason.name}’s increment`} subtitle={`${head} recommended ${pct(reason.from)}; you’re making it ${pct(reason.pct)}`} width={520}
          onClose={() => { setDraft((d) => { const n = { ...d }; delete n[reason.userId]; return n; }); setReason(null); }}
          footer={<>
            <button type="button" onClick={() => { setDraft((d) => { const n = { ...d }; delete n[reason.userId]; return n; }); setReason(null); }} className={btnClass()} style={btn()}>Cancel</button>
            <button type="button" disabled={!reason.text.trim()} onClick={() => { const r = reason; setReason(null); run(A.setFinal(C.id, t.team, r.userId, r.pct, r.text.trim()), `${r.name}: ${pct(r.pct)}`); }} className={btnClass('primary')} style={{ ...btn('primary'), opacity: reason.text.trim() ? 1 : 0.5 }}>Save</button>
          </>}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={L.label}>Reason</span>
            <input autoFocus className="ds-inp" value={reason.text} onChange={(e) => setReason({ ...reason, text: e.target.value })} placeholder="Market correction for the role" style={inp} />
          </label>
        </Modal>
      )}
      {back != null && (
        <Modal title={`Send back to ${t.head.name}`} width={520} onClose={() => setBack(null)}
          footer={<>
            <button type="button" onClick={() => setBack(null)} className={btnClass()} style={btn()}>Cancel</button>
            <button type="button" disabled={!back.trim()} onClick={() => { const note = back.trim(); setBack(null); run(A.sendBack(C.id, t.team, note), `Sent back to ${t.head.name}`); }} className={btnClass('primary')} style={{ ...btn('primary'), opacity: back.trim() ? 1 : 0.5 }}>Send back</button>
          </>}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={L.label}>What should {head} change?</span>
            <textarea autoFocus className="ds-inp" value={back} onChange={(e) => setBack(e.target.value)} style={{ ...inp, height: 'auto', minHeight: 90, padding: '10px 12px', resize: 'vertical' }} />
          </label>
        </Modal>
      )}
    </div>
  );
}
