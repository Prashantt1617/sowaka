/* eslint-disable @typescript-eslint/no-explicit-any */
// Setup › Performance › Templates, the new page (company feature `performanceV2`): each review
// template's feedback methods, how often they run and its KPIs. A port of the "Sowaka HR ·
// Performance" design (Main artboard): same layout, words and behaviour; templates come from and
// save to /admin/perf2/templates.
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { listPerf2Templates, savePerf2Template } from '../../../services/perf2';
import type { Perf2Template } from '../../../services/perf2';
import { PerfFrame } from './perfUi';

type St = { view: 'list' | 'wiz'; page: 'tpl' | 'method'; cur: string | null; open: string | null; info: string | null; toast: string | null; W: Perf2Template | null };

const MODS: [string, string, string, string][] = [
  ['kpi', 'Manager review', 'M3 3v18h18M7 15l4-4 3 3 5-6', 'Managers rate each person on this template’s KPIs: informally in check-ins, formally in reviews.'],
  ['goal', 'Goals', 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'Each person agrees a few goals with their manager for the cycle. Scored separately from KPIs.'],
  ['self', 'Self-assessment', 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'People rate themselves before their manager does. Managers are nudged to wait for it, but are never blocked.'],
  ['pot', 'Potential (9-box)', 'M3 17l6-6 4 4 8-8M14 7h7v7', 'Managers answer a few questions on how far someone could grow. Combined with the review score, it builds the 9-box.'],
  ['up', 'Upward feedback', 'M12 19V5M5 12l7-7 7 7', 'Team members rate their manager anonymously. Results show only when enough people have answered.'],
  ['r360', '360 feedback', 'M21 12a9 9 0 1 1-3-6.7M21 4v5h-5', 'Colleagues give feedback on each other. Everyone on this template is added as a reviewer by default.']];
const SHORT: Record<string, string> = { kpi: 'Manager review', goal: 'Goals', self: 'Self-assessment', pot: 'Potential', up: 'Upward', r360: '360' };

export function PerfTemplates() {
  const [T, setT] = useState<Perf2Template[] | null>(null);
  const [err, setErr] = useState('');
  const [st, setSt] = useState<St>({ view: 'list', page: 'tpl', cur: null, open: null, info: null, toast: null, W: null });
  const [saving, setSaving] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const set = (p: Partial<St>) => setSt((s) => ({ ...s, ...p }));
  useEffect(() => {
    let live = true;
    listPerf2Templates().then((L) => { if (live) setT(L); }).catch((e: unknown) => { if (live) setErr(e instanceof Error ? e.message : 'Could not load the templates'); });
    return () => { live = false; window.clearTimeout(timer.current); };
  }, []);
  if (!T) return <PerfFrame><div style={{ padding: 40, fontSize: 14, color: '#6B7080' }}>{err || 'Loading…'}</div></PerfFrame>;
  const toast = (m: string) => { set({ toast: m }); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => set({ toast: null }), 2600); };

  // ---------- list
  const tpls = T.map((t, i) => { const on = t.mods.length > 0;
    const F: Record<string, string> = { 'Every month': 'Monthly', 'Every quarter': 'Quarterly', 'Every 6 months': '6-monthly', 'Every year': 'Yearly' };
    return { key: t.key, n: t.n, c: t.c, desc: t.desc, i: t.n.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase(), ibg: on ? '#E8F2F8' : '#F4F4F6', ifg: on ? '#0571A6' : '#6B7080', line: i === 0 ? '0' : '1px solid #EEEEF1',
      mods: t.mods.map((m) => SHORT[m]), r: t.fq.ci !== 'Off' && t.fq.kpi !== 'Every month' ? F[t.fq.ci] + ' check-ins, ' + (F[t.fq.kpi] || t.fq.kpi).toLowerCase() + ' reviews' : (F[t.fq.kpi] || t.fq.kpi) + ' reviews',
      open: () => set({ view: 'wiz', page: 'tpl', cur: t.key, W: JSON.parse(JSON.stringify(t)), open: null, info: null }) }; });
  const total = T.reduce((a, t) => a + (parseInt(t.c, 10) || 0), 0);

  // ---------- wizard
  const W = st.W || T[0];
  const upW = (p: Partial<Perf2Template>) => setSt((s) => ({ ...s, W: { ...(s.W as Perf2Template), ...p } }));
  const has = (m: string) => W.mods.indexOf(m) >= 0;
  const info = (id: string) => () => setSt((s) => ({ ...s, info: s.info === id ? null : id }));
  const pick = (cur: string, opts: string[], setter: (v: string) => void) => opts.map((t) => { const o = t === cur; return { t, on: o, pick: () => setter(t), bd: o ? '2px solid #0571A6' : '1px solid #CDD0D7', bg: o ? '#F5FAFD' : '#FFFFFF', fg: o ? '#0571A6' : '#16181D' }; });
  const Wa = W as any;
  const Q = { note: (l: string) => ({ l, lw: '500', lc: '#4A4E5A' }),
    pick: (l: string, key: string, opts: string[], tip?: string, id?: string) => ({ l, isPick: true, opts: pick(Wa[key], opts, (v) => upW({ [key]: v } as any)), hasTip: !!tip, tip: tip || '', showTip: st.info === id, info: info(id || ''), infoL: 'About ' + l }),
    sw: (l: string, key: string, onT: string, offT: string, tip: string, id: string) => ({ l, isSwitch: true, on: !!Wa[key], flip: () => upW({ [key]: !Wa[key] } as any), swBg: Wa[key] ? '#0571A6' : '#CDD0D7', swJ: Wa[key] ? 'flex-end' : 'flex-start', sv: Wa[key] ? onT : offT, hasTip: !!tip, tip, showTip: st.info === id, info: info(id), infoL: 'About ' + l }),
    list: (l: string, key: string, ph: string, addT: string) => { const L: string[] = Wa[key]; const setL = (L2: string[]) => upW({ [key]: L2 } as any);
      return { l, isList: true, addT, add: () => setL(L.concat([''])), items: L.map((val, i) => ({ v: val, ph, al: l + ' ' + (i + 1), rl: 'Remove ' + (i + 1), set: (e: string) => { const L2 = L.slice(); L2[i] = e; setL(L2); }, rm: () => setL(L.filter((_, j) => j !== i)) })) }; } };
  const norm = (q: any) => ({ lw: '700', lc: '#16181D', isPick: false, isSwitch: false, isList: false, isKpi: false, hasTip: false, showTip: false, ...q });
  const kTotal = W.kpis.reduce((a, k) => a + (parseInt(String(k[2]), 10) || 0), 0), maxS = W.scale === '1 to 10' ? 10 : 5;
  const kpiQ = { l: 'Parameters and weights', isKpi: true, add: () => upW({ kpis: W.kpis.concat([['', '', 0]]) }), tw: kTotal + '%', tp: (kTotal / 100 * maxS).toFixed(2), tc: kTotal === 100 ? '#1F6B3A' : '#9A4A06',
    rows: W.kpis.map(([n, d, w], i) => { const upd = (j: number, val: string | number) => { const L = W.kpis.slice(); const row = L[i].slice() as [string, string, number]; (row as any)[j] = val; L[i] = row; upW({ kpis: L }); };
      return { v: n, d, w: String(w), mp: ((parseInt(String(w), 10) || 0) / 100 * maxS).toFixed(2), al: 'Parameter ' + (i + 1), dl: 'Description of parameter ' + (i + 1), wl: 'Weight of parameter ' + (i + 1), rl: 'Remove parameter ' + (i + 1),
        set: (e: string) => upd(0, e), setD: (e: string) => upd(1, e), setW: (e: string) => upd(2, parseInt(e, 10) || 0), rm: () => upW({ kpis: W.kpis.filter((_, j) => j !== i) }) }; }) };
  const FQ = ['Every month', 'Every quarter', 'Every 6 months', 'Every year'];
  const fqShort: Record<string, string> = { 'Every month': 'Monthly', 'Every quarter': 'Quarterly', 'Every 6 months': 'Every 6 months', 'Every year': 'Yearly', 'Every 2 weeks': 'Every 2 weeks' };
  const freqQ = (id: string, l: string) => ({ l, isPick: true, opts: pick(W.fq[id], FQ, (val) => upW({ fq: { ...W.fq, [id]: val } })) });
  const scaleQ = Q.pick('Rating scale', 'scale', ['1 to 5', '1 to 10'], 'On 1 to 5: well below, below, meets, above, far above.', 'scale');
  const CFG: Record<string, [string, any[]]> = {
    kpi: [W.kpis.length + ' KPIs · ' + kTotal + '%', [Q.note(W.fq.kpi === 'Every month' ? 'Managers give a formal review on the KPIs below every month.' : (W.fq.ci === 'Off' ? 'Managers give a formal review on the KPIs below ' + W.fq.kpi.toLowerCase() + '.' : 'Managers give feedback on the KPIs below: a check-in ' + W.fq.ci.toLowerCase() + ', and a formal review ' + W.fq.kpi.toLowerCase() + '.')), W.fq.kpi === 'Every month' ? null : { ...freqQ('ci', 'Check-ins'), opts: pick(W.fq.ci, ['Every month', 'Every 2 weeks', 'Off'], (val) => upW({ fq: { ...W.fq, ci: val } })), hasTip: true, tip: 'A check-in is the same review, informal: it isn’t final and doesn’t count toward the score.', showTip: st.info === 'ci', info: info('ci'), infoL: 'About check-ins' }, { ...freqQ('kpi', 'Formal review'), hasTip: true, tip: 'The formal review is final and makes up the score.', showTip: st.info === 'fr', info: info('fr'), infoL: 'About the formal review' }, kpiQ, scaleQ, Q.sw('Managers can change KPIs for one person', 'mgrEdit', 'Yes, from that person’s review', 'No, everyone gets the same KPIs', 'For someone with a different role on the same template.', 'me')].filter(Boolean)],
    goal: [W.gN + (has('kpi') ? ' · goals ' + W.gW.split(' / ')[1] + '% of the score' : ''), [freqQ('goal', 'How often are goals set and scored?'), Q.pick('Goals per person', 'gN', ['Up to 3', 'Up to 5']), has('kpi') ? Q.pick('How the score splits, KPIs / goals', 'gW', ['80 / 20', '70 / 30', '60 / 40', '50 / 50']) : scaleQ]],
    self: [W.selfWhat, [Q.note('People rate themselves on the same KPIs their manager uses' + (has('goal') ? ', and on their goals.' : '.')), freqQ('self', 'How often do people assess themselves?'), Q.pick('What people fill in', 'selfWhat', ['Ratings and comments', 'Comments only'], 'People are asked first. Their manager is nudged to wait for it but never blocked.', 'sw')]],
    pot: [W.potQ.length + ' questions · ' + W.potWho.toLowerCase(), [freqQ('pot', 'How often do managers rate potential?'), Q.list('Questions managers answer', 'potQ', 'A question about growth', '+ Add question'), Q.pick('Who can see it', 'potWho', ['HR and leadership', 'Also the manager'])]],
    up: [W.upQ.length + ' questions · after ' + W.upMin, [freqQ('up', 'How often do teams rate their manager?'), Q.list('Questions about the manager', 'upQ', 'A question about the manager', '+ Add question'), Q.pick('Show results once at least', 'upMin', ['3 people', '5 people'], 'With fewer answers, results stay hidden so nobody can be identified.', 'um')]],
    r360: ['Reviewers set per person', [Q.note('Who gives feedback isn’t set on the template. It’s chosen for each person, as a task in their onboarding.'), freqQ('r360', 'How often do colleagues give feedback?')]] };
  const mods = MODS.map(([id, t, d, tip]) => { const on = has(id);
    const turnOn = () => { const L = MODS.map((m) => m[0]).filter((x) => x === id || W.mods.indexOf(x) >= 0); upW({ mods: L }); set({ open: id }); };
    return { id, t, d, tip, on, live: id === 'kpi', sum: on ? (id === 'kpi' ? (W.fq.kpi !== 'Every month' && W.fq.ci !== 'Off' ? fqShort[W.fq.ci] + ' check-ins · ' + (fqShort[W.fq.kpi] || W.fq.kpi).toLowerCase() + ' review' : (fqShort[W.fq.kpi] || W.fq.kpi) + ' review') : fqShort[W.fq[id]]) + ' · ' + CFG[id][0] : 'Off',
      showInfo: st.info === 'm' + id, info: info('m' + id), infoL: 'About ' + t, ibg: on ? '#E8F2F8' : '#F4F4F6', ifg: on ? '#0571A6' : '#6B7080',
      tap: () => { if (!on) turnOn(); set({ open: id, page: 'method', info: null }); },
      tog: () => { if (on) { upW({ mods: W.mods.filter((x) => x !== id) }); if (st.open === id) set({ open: null }); } else turnOn(); },
      bd: on ? '1px solid #9CCBE3' : '1px solid #E2E3E8', bg: on ? '#F5FAFD' : '#FFFFFF', cbd: on ? '0' : '2px solid #CDD0D7', cbg: on ? '#0571A6' : '#FFFFFF', chkL: (on ? 'Turn off ' : 'Turn on ') + t }; });
  const rows: (typeof mods)[] = []; for (let k = 0; k < mods.length; k += 2) rows.push(mods.slice(k, k + 2));
  const isMethod = st.view === 'wiz' && st.page === 'method' && !!st.open, curM = MODS.find((m) => m[0] === st.open);
  const okRate = has('kpi') || has('goal'), okW = !has('kpi') || kTotal === 100, ok = okRate && okW;
  const foot = isMethod ? 'Changes are kept when you go back to the template. Save the template to apply them.' : !okRate ? 'Turn on manager review or goals so managers have something to rate' : (!okW ? 'KPI weights add up to ' + kTotal + '%, they need to make 100%' : 'Changes start with the next cycle; the running one stays as it is');
  const save = () => { if (!st.W || saving) return; if (!okRate) return toast('Turn on manager review or goals first'); if (!okW) { set({ open: 'kpi' }); return toast('KPI weights need to add up to 100%'); }
    setSaving(true);
    savePerf2Template(st.W).then((saved) => { setT((L) => (L || []).map((t) => t.key === saved.key ? saved : t)); set({ view: 'list', W: null }); toast(W.n + ' template saved'); })
      .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Could not save the template')).finally(() => setSaving(false)); };
  const mq = isMethod ? CFG[st.open!][1].map(norm) : [];
  const crumbs = [{ t: 'Templates', go: () => set({ view: 'list', W: null, page: 'tpl' }) }, { t: W.n, go: () => set({ page: 'tpl', info: null }) }].concat(isMethod ? [{ t: curM![1], go: () => {} }] : []).map((c, i, a) => ({ ...c, link: i < a.length - 1 }));
  const fwdBg = ok ? '#0571A6' : '#E2E3E8', fwdFg = ok ? '#FFFFFF' : '#6B7080';

  const btn: CSSProperties = { fontFamily: 'inherit', cursor: 'pointer' };
  const scroll: CSSProperties = { flex: 1, minHeight: 0, overflowY: 'auto', padding: '28px 40px' };
  return (
    <PerfFrame>
      {st.view === 'list' && <>
        <header style={{ padding: '24px 40px 0', display: 'flex', alignItems: 'flex-end', gap: 12 }}>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}><span style={{ fontSize: 12, color: '#6B7080' }}>Setup / Performance</span><h1 style={{ margin: 0, fontSize: 26, fontWeight: 800, letterSpacing: '-0.02em' }}>Templates</h1><span style={{ fontSize: 14, color: '#6B7080', marginTop: 4 }}>{T.length} templates · {total} employees</span></div>
          <button onClick={() => toast('Starts a new template: name it, pick who it’s for, then choose its feedback methods')} style={{ ...btn, height: 44, padding: '0 18px', borderRadius: 12, border: 0, background: '#0571A6', color: '#FFFFFF', fontSize: 14, fontWeight: 700 }}>Add template</button>
        </header>
        <div className="scry" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '22px 40px 32px' }}>
          <section style={{ background: '#FFFFFF', border: '1px solid #E2E3E8', borderRadius: 20, overflow: 'hidden' }}>
            {tpls.map((t) => <div key={t.key} style={{ minHeight: 76, padding: '12px 20px', borderTop: t.line, display: 'flex', alignItems: 'center', gap: 16 }}>
              <span style={{ width: 40, height: 40, borderRadius: 12, background: t.ibg, color: t.ifg, fontSize: 13, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: '0 0 auto' }}>{t.i}</span>
              <span style={{ width: 320, display: 'flex', flexDirection: 'column', gap: 2 }}><span style={{ fontSize: 15, fontWeight: 700 }}>{t.n}</span><span style={{ fontSize: 12, color: '#6B7080' }}>{t.desc}</span></span><span style={{ width: 120, fontSize: 13, color: '#16181D' }}>{t.c}</span>
              <span style={{ flex: 1, display: 'flex', gap: 6, flexWrap: 'wrap' }}>{t.mods.map((m) => <span key={m} style={{ height: 26, padding: '0 10px', borderRadius: 999, background: '#F4F4F6', color: '#4A4E5A', fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center' }}>{m}</span>)}</span>
              <span style={{ width: 180, fontSize: 13, color: '#4A4E5A' }}>{t.r}</span>
              <button onClick={t.open} style={{ ...btn, height: 38, padding: '0 16px', borderRadius: 10, border: '1px solid #CDD0D7', background: '#FFFFFF', color: '#16181D', fontSize: 13, fontWeight: 700 }}>Edit</button>
            </div>)}
          </section>
        </div>
      </>}

      {st.view === 'wiz' && <>
        <header style={{ padding: '18px 40px', background: '#FFFFFF', borderBottom: '1px solid #E2E3E8', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <nav aria-label="Breadcrumb" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>{crumbs.map((c) => c.link
            ? <span key={c.t} style={{ display: 'contents' }}><button onClick={c.go} style={{ ...btn, border: 0, background: 'transparent', padding: 0, fontSize: 13, fontWeight: 600, color: '#0571A6' }}>{c.t}</button><span aria-hidden="true" style={{ color: '#9EA3AE' }}>/</span></span>
            : <span key={c.t} aria-current="page" style={{ color: '#4A4E5A', fontWeight: 600 }}>{c.t}</span>)}</nav>
          <span style={{ fontSize: 20, fontWeight: 800 }}>{isMethod ? curM![1] : W.n}</span>
        </header>
        {!isMethod && <div className="scry" style={scroll}>
          <div style={{ maxWidth: 860, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
            {rows.map((r, ri) => <div key={ri} style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
              {r.map((b) => <div key={b.id} style={{ position: 'relative' }}>
                <button onClick={b.tap} style={{ ...btn, width: '100%', minHeight: 92, borderRadius: 16, border: b.bd, background: b.bg, padding: '16px 84px 16px 16px', display: 'flex', alignItems: 'center', gap: 14, textAlign: 'left', color: '#16181D', boxSizing: 'border-box' }}>
                  <span style={{ width: 44, height: 44, borderRadius: 12, background: b.ibg, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: '0 0 auto' }}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={b.ifg} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={b.d} /></svg></span>
                  <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}><span style={{ fontSize: 15, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>{b.t}{b.live && <span style={{ height: 20, padding: '0 8px', borderRadius: 999, background: '#E3F1E8', color: '#1F6B3A', fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center' }}>Live now</span>}</span><span style={{ fontSize: 12, color: '#6B7080' }}>{b.sum}</span>{b.showInfo && <span style={{ fontSize: 12, lineHeight: 1.5, color: '#4A4E5A' }}>{b.tip}</span>}</span>
                </button>
                <button aria-label={b.infoL} onClick={b.info} style={{ ...btn, position: 'absolute', top: 14, right: 50, width: 22, height: 22, borderRadius: '50%', border: '1px solid #CDD0D7', background: '#FFFFFF', color: '#6B7080', fontSize: 11, fontWeight: 700, padding: 0 }}>i</button>
                <button role="checkbox" aria-checked={b.on} aria-label={b.chkL} onClick={b.tog} style={{ ...btn, position: 'absolute', top: 12, right: 14, width: 26, height: 26, borderRadius: 7, border: b.cbd, background: b.cbg, boxSizing: 'border-box', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg></button>
              </div>)}
            </div>)}
          </div>
        </div>}
        {isMethod && <div className="scry" style={scroll}>
          <div style={{ maxWidth: 860, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
            <section style={{ background: '#FFFFFF', border: '1px solid #E2E3E8', borderRadius: 20, padding: '22px 24px 26px', display: 'flex', flexDirection: 'column', gap: 22 }}>
              {mq.map((q: any, qi: number) => <div key={qi} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <span style={{ fontSize: 14, fontWeight: q.lw, color: q.lc, lineHeight: 1.5, display: 'flex', alignItems: 'center', gap: 8 }}>{q.l}{q.hasTip && <button aria-label={q.infoL} onClick={q.info} style={{ ...btn, width: 20, height: 20, borderRadius: '50%', border: '1px solid #CDD0D7', background: '#FFFFFF', color: '#6B7080', fontSize: 11, fontWeight: 700, padding: 0 }}>i</button>}</span>
                {q.showTip && <span style={{ fontSize: 12, lineHeight: 1.5, color: '#4A4E5A', marginTop: -4 }}>{q.tip}</span>}
                {q.isPick && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{q.opts.map((o: any) => <button key={o.t} aria-pressed={o.on} onClick={o.pick} style={{ ...btn, height: 40, padding: '0 16px', borderRadius: 12, border: o.bd, background: o.bg, color: o.fg, fontSize: 13, fontWeight: 600 }}>{o.t}</button>)}</div>}
                {q.isSwitch && <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}><button role="switch" aria-checked={q.on} aria-label={q.l} onClick={q.flip} style={{ ...btn, width: 44, height: 26, borderRadius: 999, border: 0, background: q.swBg, padding: 3, display: 'flex', justifyContent: q.swJ }}><span style={{ width: 20, height: 20, borderRadius: '50%', background: '#FFFFFF', boxShadow: '0 1px 2px rgba(0,0,0,.2)' }} /></button><span style={{ fontSize: 13, color: '#4A4E5A' }}>{q.sv}</span></div>}
                {q.isList && <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {q.items.map((x: any, xi: number) => <div key={xi} style={{ display: 'flex', alignItems: 'center', gap: 8 }}><input aria-label={x.al} value={x.v} onChange={(e) => x.set(e.target.value)} placeholder={x.ph} style={{ flex: 1, height: 42, borderRadius: 10, border: '1px solid #CDD0D7', padding: '0 12px', fontFamily: 'inherit', fontSize: 13, color: '#16181D', background: '#FFFFFF' }} /><button aria-label={x.rl} onClick={x.rm} style={{ ...btn, width: 36, height: 36, borderRadius: 10, border: '1px solid #E2E3E8', background: '#FFFFFF', color: '#6B7080' }}>×</button></div>)}
                  <button onClick={q.add} style={{ ...btn, alignSelf: 'flex-start', height: 36, padding: '0 14px', borderRadius: 10, border: '1px dashed #9EA3AE', background: 'transparent', color: '#4A4E5A', fontSize: 12, fontWeight: 700 }}>{q.addT}</button>
                </div>}
                {q.isKpi && <div style={{ border: '1px solid #E2E3E8', borderRadius: 14, overflow: 'hidden' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 90px 90px 40px', gap: 12, padding: '10px 14px', background: '#F4F4F6', fontSize: 12, fontWeight: 600, color: '#6B7080' }}><span>Parameter</span><span style={{ textAlign: 'right' }}>Weight</span><span style={{ textAlign: 'right' }}>Max points</span><span /></div>
                  {q.rows.map((x: any, xi: number) => <div key={xi} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 90px 90px 40px', gap: 12, padding: '10px 14px', borderTop: '1px solid #EEEEF1', alignItems: 'start' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}><input aria-label={x.al} value={x.v} onChange={(e) => x.set(e.target.value)} placeholder="Parameter name" style={{ height: 36, borderRadius: 8, border: '1px solid #E2E3E8', padding: '0 10px', fontFamily: 'inherit', fontSize: 14, fontWeight: 700, color: '#16181D', background: '#FFFFFF' }} /><input aria-label={x.dl} value={x.d} onChange={(e) => x.setD(e.target.value)} placeholder="What good looks like" style={{ height: 32, borderRadius: 8, border: '1px solid #E2E3E8', padding: '0 10px', fontFamily: 'inherit', fontSize: 12, color: '#4A4E5A', background: '#FFFFFF' }} /></div>
                    <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 4, height: 36 }}><input aria-label={x.wl} value={x.w} onChange={(e) => x.setW(e.target.value)} inputMode="numeric" style={{ width: 50, height: 36, borderRadius: 8, border: '1px solid #E2E3E8', padding: '0 8px', fontFamily: 'inherit', fontSize: 14, fontWeight: 700, textAlign: 'right', color: '#16181D', background: '#FFFFFF', boxSizing: 'border-box' }} /><span style={{ fontSize: 13, color: '#6B7080' }}>%</span></span>
                    <span style={{ height: 36, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', fontSize: 14, color: '#6B7080' }}>{x.mp}</span>
                    <button aria-label={x.rl} onClick={x.rm} style={{ ...btn, width: 32, height: 32, marginTop: 2, borderRadius: 8, border: '1px solid #E2E3E8', background: '#FFFFFF', color: '#6B7080' }}>×</button>
                  </div>)}
                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 90px 90px 40px', gap: 12, padding: '12px 14px', borderTop: '2px solid #E2E3E8', alignItems: 'center' }}><button onClick={q.add} style={{ ...btn, justifySelf: 'start', height: 32, padding: '0 12px', borderRadius: 8, border: '1px dashed #9EA3AE', background: 'transparent', color: '#4A4E5A', fontSize: 12, fontWeight: 700 }}>+ Add parameter</button><span style={{ textAlign: 'right', fontSize: 14, fontWeight: 800, color: q.tc }}>{q.tw}</span><span style={{ textAlign: 'right', fontSize: 14, fontWeight: 800 }}>{q.tp}</span><span /></div>
                </div>}
              </div>)}
            </section>
          </div>
        </div>}
        <footer style={{ padding: '16px 40px', background: '#FFFFFF', borderTop: '1px solid #E2E3E8', display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ flex: 1, fontSize: 13, color: ok ? '#6B7080' : '#9A4A06' }}>{foot}</span>
          {!isMethod && <><button onClick={() => set({ view: 'list', W: null })} style={{ ...btn, height: 46, padding: '0 18px', borderRadius: 12, border: '1px solid #CDD0D7', background: '#FFFFFF', color: '#16181D', fontSize: 14, fontWeight: 700 }}>Cancel</button><button onClick={save} disabled={saving} style={{ ...btn, height: 46, padding: '0 22px', borderRadius: 12, border: 0, background: fwdBg, color: fwdFg, fontSize: 14, fontWeight: 700 }}>{saving ? 'Saving…' : 'Save template'}</button></>}
          {isMethod && <button onClick={() => set({ page: 'tpl', info: null })} style={{ ...btn, height: 46, padding: '0 22px', borderRadius: 12, border: 0, background: '#0571A6', color: '#FFFFFF', fontSize: 14, fontWeight: 700 }}>Done</button>}
        </footer>
      </>}

      {st.toast && <div role="status" style={{ position: 'absolute', left: '50%', bottom: 96, transform: 'translateX(-50%)', background: '#16181D', color: '#FFFFFF', borderRadius: 12, padding: '12px 18px', fontSize: 13, fontWeight: 600, zIndex: 9 }}>{st.toast}</div>}
    </PerfFrame>
  );
}
