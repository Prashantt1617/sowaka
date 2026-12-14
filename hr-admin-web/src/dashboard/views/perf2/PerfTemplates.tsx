/* eslint-disable @typescript-eslint/no-explicit-any */
// Setup › Performance › Templates, the new page (company feature `performanceV2`): each review
// template's feedback methods, how often they run and its KPIs. What it holds and how it behaves
// follow the "Sowaka HR · Performance" design (Main artboard); how it is drawn is the dashboard's
// own: the shell's page head and back arrow, cards, tables, tags, chips, inputs and buttons from
// ui.tsx / ds.ts / look.ts, in the theme's colours. Templates come from and save to /admin/perf2/templates.
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { useStore } from '../../store';
import { usePageHead } from '../../pageHead';
import { STAT } from '../../theme';
import { Card, Pill, Tag } from '../../ui';
import { CARD, TH, TR, btn, btnClass, cardNote, cellMuted, cellName, cellSub, iconBtn, inp } from '../../ds';
import { IconClose, IconPlus } from '../../icons';
import { InfoTip } from '../InfoTip';
import * as L from '../look';
import '../look.css';
import { listPerf2Templates, savePerf2Template } from '../../../services/perf2';
import type { Perf2Template } from '../../../services/perf2';

type St = { view: 'list' | 'wiz'; page: 'tpl' | 'method'; cur: string | null; open: string | null; W: Perf2Template | null };

const MODS: [string, string, string, string][] = [
  ['kpi', 'Manager review', 'M3 3v18h18M7 15l4-4 3 3 5-6', 'Managers rate each person on this template’s KPIs: informally in check-ins, formally in reviews.'],
  ['goal', 'Goals', 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'Each person agrees a few goals with their manager for the cycle. Scored separately from KPIs.'],
  ['self', 'Self-assessment', 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'People rate themselves before their manager does. Managers are nudged to wait for it, but are never blocked.'],
  ['pot', 'Potential (9-box)', 'M3 17l6-6 4 4 8-8M14 7h7v7', 'Managers answer a few questions on how far someone could grow. Combined with the review score, it builds the 9-box.'],
  ['up', 'Upward feedback', 'M12 19V5M5 12l7-7 7 7', 'Team members rate their manager anonymously. Results show only when enough people have answered.'],
  ['r360', '360 feedback', 'M21 12a9 9 0 1 1-3-6.7M21 4v5h-5', 'Colleagues give feedback on each other. Everyone on this template is added as a reviewer by default.']];
const SHORT: Record<string, string> = { kpi: 'Manager review', goal: 'Goals', self: 'Self-assessment', pot: 'Potential', up: 'Upward', r360: '360' };
const LIST_COLS = '2fr 0.9fr 2fr 1.4fr 64px';
const KPI_COLS = '1fr 90px 90px 34px';
const switchTrack: CSSProperties = { width: 40, height: 22, borderRadius: 99, border: 'none', padding: 2, cursor: 'pointer', transition: 'background .15s', display: 'flex', flexShrink: 0 };
const switchKnob: CSSProperties = { width: 18, height: 18, borderRadius: '50%', background: '#fff', boxShadow: '0 1px 2px rgba(0,0,0,.2)' };
const qLabel: CSSProperties = { fontSize: 13.5, fontWeight: 500, color: 'var(--ink)', lineHeight: 1.5, display: 'flex', alignItems: 'center', gap: 6 };

export function PerfTemplates() {
  const { flash } = useStore();
  const [T, setT] = useState<Perf2Template[] | null>(null);
  const [err, setErr] = useState('');
  const [st, setSt] = useState<St>({ view: 'list', page: 'tpl', cur: null, open: null, W: null });
  const [saving, setSaving] = useState(false);
  const set = (p: Partial<St>) => setSt((s) => ({ ...s, ...p }));
  useEffect(() => {
    let live = true;
    listPerf2Templates().then((list) => { if (live) setT(list); }).catch((e: unknown) => { if (live) setErr(e instanceof Error ? e.message : 'Could not load the templates'); });
    return () => { live = false; };
  }, []);
  // A template, and a method inside it, name themselves in the page head with the way back beside the title.
  const inMethod = st.view === 'wiz' && st.page === 'method' && !!st.open, methodName = (MODS.find((m) => m[0] === st.open) || [])[1] ?? '';
  usePageHead(st.view !== 'wiz' || !st.W ? null : inMethod
    ? { title: methodName, eyebrow: 'Templates · ' + st.W.n, onBack: () => set({ page: 'tpl' }), backLabel: 'Back to ' + st.W.n }
    : { title: st.W.n, eyebrow: 'Setup · Performance · Templates', onBack: () => set({ view: 'list', W: null, page: 'tpl' }), backLabel: 'Back to Templates' });
  if (!T) return <Card padded><div style={{ ...cellMuted, padding: 20 }}>{err || 'Loading…'}</div></Card>;

  // ---------- list
  if (st.view === 'list' || !st.W) {
    const F: Record<string, string> = { 'Every month': 'Monthly', 'Every quarter': 'Quarterly', 'Every 6 months': '6-monthly', 'Every year': 'Yearly', 'Every 2 weeks': 'Fortnightly' };
    const total = T.reduce((a, t) => a + (parseInt(t.c, 10) || 0), 0);
    return (
      <div style={{ animation: 'fade .3s ease both' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 20 }}>
          <div style={L.countLine}>{T.length} templates · {total} employees</div>
          <button type="button" onClick={() => flash('Starts a new template: name it, pick who it’s for, then choose its feedback methods')} className="lk-btn-p" style={{ ...L.btnPrimary, marginLeft: 'auto' }}><IconPlus size={15} /> Add template</button>
        </div>
        <Card padded>
          <div style={TH(LIST_COLS)}><div>Template</div><div>Employees</div><div>Feedback methods</div><div>Reviews</div><div /></div>
          {T.map((t, i) => {
            const open = () => set({ view: 'wiz', page: 'tpl', cur: t.key, W: JSON.parse(JSON.stringify(t)), open: null });
            const rhythm = t.fq.ci !== 'Off' && t.fq.kpi !== 'Every month' ? (F[t.fq.ci] || t.fq.ci) + ' check-ins, ' + (F[t.fq.kpi] || t.fq.kpi).toLowerCase() + ' reviews' : (F[t.fq.kpi] || t.fq.kpi) + ' reviews';
            return (
              <div key={t.key} className="dc-row" style={{ ...TR(LIST_COLS, i === T.length - 1), minHeight: 60 }}>
                <div style={{ minWidth: 0 }}><div style={cellName}>{t.n}</div>{t.desc && <div style={{ ...cellSub, marginTop: 2 }}>{t.desc}</div>}</div>
                <div>{t.c}</div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{t.mods.map((m) => <Tag key={m}>{SHORT[m]}</Tag>)}</div>
                <div style={{ color: 'var(--ink-2)' }}>{rhythm}</div>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button type="button" onClick={open} className={btnClass()} style={btn('secondary', 'sm')}>Edit</button></div>
              </div>
            );
          })}
        </Card>
      </div>
    );
  }

  // ---------- one template
  const W = st.W;
  const upW = (p: Partial<Perf2Template>) => setSt((s) => ({ ...s, W: { ...(s.W as Perf2Template), ...p } }));
  const has = (m: string) => W.mods.indexOf(m) >= 0;
  const Wa = W as any;
  const Q = { note: (l: string) => ({ l, isNote: true }),
    pick: (l: string, key: string, opts: string[], tip?: string) => ({ l, isPick: true, cur: Wa[key] as string, opts, pick: (val: string) => upW({ [key]: val } as any), tip }),
    sw: (l: string, key: string, onT: string, offT: string, tip: string) => ({ l, isSwitch: true, on: !!Wa[key], flip: () => upW({ [key]: !Wa[key] } as any), sv: Wa[key] ? onT : offT, tip }),
    list: (l: string, key: string, ph: string, addT: string) => { const list: string[] = Wa[key]; const setL = (L2: string[]) => upW({ [key]: L2 } as any);
      return { l, isList: true, addT, add: () => setL(list.concat([''])), items: list.map((val, i) => ({ v: val, ph, al: l + ' ' + (i + 1), rl: 'Remove ' + (i + 1), set: (e: string) => { const L2 = list.slice(); L2[i] = e; setL(L2); }, rm: () => setL(list.filter((_, j) => j !== i)) })) }; } };
  const kTotal = W.kpis.reduce((a, k) => a + (parseInt(String(k[2]), 10) || 0), 0), maxS = W.scale === '1 to 10' ? 10 : 5;
  const kpiQ = { l: 'Parameters and weights', isKpi: true, add: () => upW({ kpis: W.kpis.concat([['', '', 0]]) }), tw: kTotal + '%', tp: (kTotal / 100 * maxS).toFixed(2), okW: kTotal === 100,
    rows: W.kpis.map(([n, d, w], i) => { const upd = (j: number, val: string | number) => { const list = W.kpis.slice(); const row = list[i].slice() as [string, string, number]; (row as any)[j] = val; list[i] = row; upW({ kpis: list }); };
      return { v: n, d, w: String(w), mp: ((parseInt(String(w), 10) || 0) / 100 * maxS).toFixed(2), al: 'Parameter ' + (i + 1), dl: 'Description of parameter ' + (i + 1), wl: 'Weight of parameter ' + (i + 1), rl: 'Remove parameter ' + (i + 1),
        set: (e: string) => upd(0, e), setD: (e: string) => upd(1, e), setW: (e: string) => upd(2, parseInt(e, 10) || 0), rm: () => upW({ kpis: W.kpis.filter((_, j) => j !== i) }) }; }) };
  const FQ = ['Every month', 'Every quarter', 'Every 6 months', 'Every year'];
  const fqShort: Record<string, string> = { 'Every month': 'Monthly', 'Every quarter': 'Quarterly', 'Every 6 months': 'Every 6 months', 'Every year': 'Yearly', 'Every 2 weeks': 'Every 2 weeks' };
  const freqQ = (id: string, l: string, opts = FQ, tip?: string) => ({ l, isPick: true, cur: W.fq[id], opts, pick: (val: string) => upW({ fq: { ...W.fq, [id]: val } }), tip });
  const scaleQ = Q.pick('Rating scale', 'scale', ['1 to 5', '1 to 10'], 'On 1 to 5: well below, below, meets, above, far above.');
  const CFG: Record<string, [string, any[]]> = {
    kpi: [W.kpis.length + ' KPIs · ' + kTotal + '%', [Q.note(W.fq.kpi === 'Every month' ? 'Managers give a formal review on the KPIs below every month.' : (W.fq.ci === 'Off' ? 'Managers give a formal review on the KPIs below ' + W.fq.kpi.toLowerCase() + '.' : 'Managers give feedback on the KPIs below: a check-in ' + W.fq.ci.toLowerCase() + ', and a formal review ' + W.fq.kpi.toLowerCase() + '.')), W.fq.kpi === 'Every month' ? null : freqQ('ci', 'Check-ins', ['Every month', 'Every 2 weeks', 'Off'], 'A check-in is the same review, informal: it isn’t final and doesn’t count toward the score.'), freqQ('kpi', 'Formal review', FQ, 'The formal review is final and makes up the score.'), kpiQ, scaleQ, Q.sw('Managers can change KPIs for one person', 'mgrEdit', 'Yes, from that person’s review', 'No, everyone gets the same KPIs', 'For someone with a different role on the same template.')].filter(Boolean)],
    goal: [W.gN + (has('kpi') ? ' · goals ' + W.gW.split(' / ')[1] + '% of the score' : ''), [freqQ('goal', 'How often are goals set and scored?'), Q.pick('Goals per person', 'gN', ['Up to 3', 'Up to 5']), has('kpi') ? Q.pick('How the score splits, KPIs / goals', 'gW', ['80 / 20', '70 / 30', '60 / 40', '50 / 50']) : scaleQ]],
    self: [W.selfWhat, [Q.note('People rate themselves on the same KPIs their manager uses' + (has('goal') ? ', and on their goals.' : '.')), freqQ('self', 'How often do people assess themselves?'), Q.pick('What people fill in', 'selfWhat', ['Ratings and comments', 'Comments only'], 'People are asked first. Their manager is nudged to wait for it but never blocked.')]],
    pot: [W.potQ.length + ' questions · ' + W.potWho.toLowerCase(), [freqQ('pot', 'How often do managers rate potential?'), Q.list('Questions managers answer', 'potQ', 'A question about growth', 'Add question'), Q.pick('Who can see it', 'potWho', ['HR and leadership', 'Also the manager'])]],
    up: [W.upQ.length + ' questions · after ' + W.upMin, [freqQ('up', 'How often do teams rate their manager?'), Q.list('Questions about the manager', 'upQ', 'A question about the manager', 'Add question'), Q.pick('Show results once at least', 'upMin', ['3 people', '5 people'], 'With fewer answers, results stay hidden so nobody can be identified.')]],
    r360: ['Reviewers set per person', [Q.note('Who gives feedback isn’t set on the template. It’s chosen for each person, as a task in their onboarding.'), freqQ('r360', 'How often do colleagues give feedback?')]] };
  const mods = MODS.map(([id, t, d, tip]) => { const on = has(id);
    const turnOn = () => upW({ mods: MODS.map((m) => m[0]).filter((x) => x === id || W.mods.indexOf(x) >= 0) });
    return { id, t, d, tip, on, live: id === 'kpi', sum: on ? (id === 'kpi' ? (W.fq.kpi !== 'Every month' && W.fq.ci !== 'Off' ? fqShort[W.fq.ci] + ' check-ins · ' + (fqShort[W.fq.kpi] || W.fq.kpi).toLowerCase() + ' review' : (fqShort[W.fq.kpi] || W.fq.kpi) + ' review') : fqShort[W.fq[id]]) + ' · ' + CFG[id][0] : 'Off',
      tap: () => { if (!on) turnOn(); set({ open: id, page: 'method' }); },
      tog: () => { if (on) upW({ mods: W.mods.filter((x) => x !== id) }); else turnOn(); } }; });
  const okRate = has('kpi') || has('goal'), okW = !has('kpi') || kTotal === 100, ok = okRate && okW;
  const foot = inMethod ? 'Changes are kept when you go back to the template. Save the template to apply them.' : !okRate ? 'Turn on manager review or goals so managers have something to rate' : (!okW ? 'KPI weights add up to ' + kTotal + '%, they need to make 100%' : 'Changes start with the next cycle; the running one stays as it is');
  const save = () => { if (saving) return; if (!okRate) return flash('Turn on manager review or goals first', 'error'); if (!okW) return flash('KPI weights need to add up to 100%', 'error');
    setSaving(true);
    savePerf2Template(W).then((saved) => { setT((list) => (list || []).map((t) => t.key === saved.key ? saved : t)); set({ view: 'list', W: null }); flash(W.n + ' template saved'); })
      .catch((e: unknown) => flash(e instanceof Error ? e.message : 'Could not save the template', 'error')).finally(() => setSaving(false)); };
  const actions: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, marginTop: 20 };

  if (!inMethod) return (
    <div style={{ maxWidth: 900, animation: 'fade .2s ease both' }}>
      <div style={{ ...cardNote, fontSize: 13, marginBottom: 16 }}>Template · {W.c}{W.desc ? ' · ' + W.desc : ''}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 16 }}>
        {mods.map((b) => (
          <div key={b.id} style={{ ...CARD, position: 'relative', overflow: 'visible', ...(b.on ? { border: '1px solid var(--accent-line)' } : null) }}>
            <button type="button" onClick={b.tap} className="ds-tile" style={{ font: 'inherit', color: 'inherit', cursor: 'pointer', width: '100%', minHeight: 88, border: 'none', background: 'none', borderRadius: 'var(--r-lg)', padding: '16px 78px 16px 16px', display: 'flex', alignItems: 'center', gap: 14, textAlign: 'left' }}>
              <span aria-hidden style={{ width: 40, height: 40, borderRadius: 12, background: b.on ? 'var(--accent-soft)' : 'var(--surface-2)', color: b.on ? 'var(--accent-ink)' : 'var(--ink-3)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={b.d} /></svg>
              </span>
              <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                <span style={{ fontSize: 14, fontWeight: 500, color: 'var(--ink)', display: 'flex', alignItems: 'center', gap: 8 }}>{b.t}{b.live && <Pill label="Live now" tone={STAT.Approved} />}</span>
                <span style={{ ...cellSub, fontSize: 12 }}>{b.sum}</span>
              </span>
            </button>
            <span style={{ position: 'absolute', top: 16, right: 46, display: 'inline-flex' }}><InfoTip label={b.t} text={b.tip} /></span>
            <button type="button" role="checkbox" aria-checked={b.on} aria-label={(b.on ? 'Turn off ' : 'Turn on ') + b.t} onClick={b.tog}
              style={{ position: 'absolute', top: 16, right: 16, width: 18, height: 18, borderRadius: 5, cursor: 'pointer', border: `1.5px solid ${b.on ? 'var(--accent)' : 'var(--line-2)'}`, background: b.on ? 'var(--accent-grad)' : 'var(--surface)', color: 'var(--on-accent)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11.5, lineHeight: 1, padding: 0 }}>
              {b.on ? '✓' : ''}
            </button>
          </div>
        ))}
      </div>
      <div style={actions}>
        <span style={{ flex: 1, fontSize: 12.5, lineHeight: 1.5, color: ok ? 'var(--ink-3)' : 'var(--warn)' }}>{foot}</span>
        <button type="button" onClick={() => set({ view: 'list', W: null })} className={btnClass()} style={btn()}>Cancel</button>
        <button type="button" onClick={save} disabled={saving} className="lk-btn-p" style={{ ...L.btnPrimary, opacity: ok && !saving ? 1 : 0.5 }}>{saving ? 'Saving…' : 'Save template'}</button>
      </div>
    </div>
  );

  // ---------- one method's settings
  const mq = CFG[st.open!][1];
  return (
    <div style={{ maxWidth: 900, animation: 'fade .2s ease both' }}>
      <Card padded style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
        {mq.map((q: any, qi: number) => q.isNote ? <div key={qi} style={{ ...L.note, display: 'block' }}>{q.l}</div> : (
          <div key={qi} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={qLabel}>{q.l}{q.tip && <InfoTip label={q.l} text={q.tip} />}</div>
            {q.isPick && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{q.opts.map((o: string) => <button key={o} type="button" aria-pressed={o === q.cur} onClick={() => q.pick(o)} style={L.chip(o === q.cur)}>{o}</button>)}</div>}
            {q.isSwitch && <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}><button type="button" role="switch" aria-checked={q.on} aria-label={q.l} onClick={q.flip} style={{ ...switchTrack, background: q.on ? 'var(--accent)' : 'var(--line-2)', justifyContent: q.on ? 'flex-end' : 'flex-start' }}><span style={switchKnob} /></button><span style={{ fontSize: 13, color: 'var(--ink-2)' }}>{q.sv}</span></div>}
            {q.isList && <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {q.items.map((x: any, xi: number) => <div key={xi} style={{ display: 'flex', alignItems: 'center', gap: 8 }}><input aria-label={x.al} value={x.v} onChange={(e) => x.set(e.target.value)} placeholder={x.ph} className="ds-inp" style={inp} /><button type="button" aria-label={x.rl} onClick={x.rm} className="ds-icon-btn" style={iconBtn(34)}><IconClose size={15} stroke="currentColor" /></button></div>)}
              <button type="button" onClick={q.add} className={btnClass('ghost')} style={{ ...btn('ghost', 'sm'), alignSelf: 'flex-start' }}>+ {q.addT}</button>
            </div>}
            {q.isKpi && <div>
              <div style={TH(KPI_COLS)}><div>Parameter</div><div style={{ textAlign: 'right' }}>Weight</div><div style={{ textAlign: 'right' }}>Max points</div><div /></div>
              {q.rows.map((x: any, xi: number) => (
                <div key={xi} style={{ ...TR(KPI_COLS), alignItems: 'start', padding: '12px' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}><input aria-label={x.al} value={x.v} onChange={(e) => x.set(e.target.value)} placeholder="Parameter name" className="ds-inp" style={{ ...inp, height: 38, fontSize: 13.5, fontWeight: 500 }} /><input aria-label={x.dl} value={x.d} onChange={(e) => x.setD(e.target.value)} placeholder="What good looks like" className="ds-inp" style={{ ...inp, height: 34, fontSize: 12.5, color: 'var(--ink-2)' }} /></div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 4, height: 38 }}><input aria-label={x.wl} value={x.w} onChange={(e) => x.setW(e.target.value)} inputMode="numeric" className="ds-inp" style={{ ...inp, width: 52, height: 38, padding: '0 8px', textAlign: 'right', fontWeight: 500 }} /><span style={{ fontSize: 13, color: 'var(--ink-3)' }}>%</span></div>
                  <div style={{ height: 38, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', color: 'var(--ink-3)', fontVariantNumeric: 'tabular-nums' }}>{x.mp}</div>
                  <button type="button" aria-label={x.rl} onClick={x.rm} className="ds-icon-btn" style={{ ...iconBtn(32), marginTop: 3 }}><IconClose size={14} stroke="currentColor" /></button>
                </div>
              ))}
              <div style={{ ...TR(KPI_COLS, true), fontWeight: 600 }}><div><button type="button" onClick={q.add} className={btnClass('ghost')} style={btn('ghost', 'sm')}>+ Add parameter</button></div><div style={{ textAlign: 'right', color: q.okW ? 'var(--ok)' : 'var(--warn)' }}>{q.tw}</div><div style={{ textAlign: 'right' }}>{q.tp}</div><div /></div>
            </div>}
          </div>
        ))}
      </Card>
      <div style={actions}>
        <span style={{ flex: 1, fontSize: 12.5, lineHeight: 1.5, color: 'var(--ink-3)' }}>{foot}</span>
        <button type="button" onClick={() => set({ page: 'tpl' })} className="lk-btn-p" style={L.btnPrimary}>Done</button>
      </div>
    </div>
  );
}
