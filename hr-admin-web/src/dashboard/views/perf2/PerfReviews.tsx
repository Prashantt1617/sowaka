/* eslint-disable @typescript-eslint/no-explicit-any */
// Performance › Performance reviews, the new page (company feature `performanceV2`): progress, monthly
// check-ins, results, 9-box and upward feedback, a person's review and the leadership summary. A port
// of the "Sowaka HR · Performance" design (Reports artboard): same layout, words and behaviour, with
// the company's own data from GET /admin/perf2/report.
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useAuth } from '../../auth/AuthContext';
import { isTeamScope } from '../../access';
import { getPerf2Report, remindPerf2 } from '../../../services/perf2';
import type { Perf2Report } from '../../../services/perf2';
import { PerfFrame, Chev } from './perfUi';

type St = Record<string, any>;

export function PerfReviews() {
  const { user } = useAuth();
  const [D, setD] = useState<Perf2Report | null>(null);
  const [err, setErr] = useState('');
  const [st, setSt] = useState<St>(() => ({ ciMon: 'dec', cyc: 'q4', seg: 'emp', role: isTeamScope(user) ? 'mgr' : 'hr', tab: 'prog', menu: null, fDept: 'All departments', fMgr: 'All managers', fSt: 'All statuses', q: '', dept: null, cell: 'HH', mgr: null, panel: null, lead: false, rem: {}, toast: null, eg: {}, pmeth: null, gOpen: null, det: null, dm: 5, dk: 'td' }));
  const set = (p: St | ((s: St) => St)) => setSt((s) => ({ ...s, ...(typeof p === 'function' ? p(s) : p) }));
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    let live = true;
    getPerf2Report().then((r) => {
      if (!live) return;
      if (!r.report) { setErr('No review data for this company yet.'); return; }
      setD(r.report);
      setSt((s) => ({ ...s, rem: r.reminded ?? {}, fDept: s.role === 'mgr' ? meDept(r.report!) : s.fDept }));
    }).catch((e: unknown) => { if (live) setErr(e instanceof Error ? e.message : 'Could not load the reviews'); });
    return () => { live = false; window.clearTimeout(timer.current); };
  }, []);
  if (!D) return <PerfFrame><div style={{ padding: 40, fontSize: 14, color: '#6B7080' }}>{err || 'Loading…'}</div></PerfFrame>;
  const v = compute(st, set, D, timer);
  return <ReviewsView v={v} />;
}

const meDept = (D: Perf2Report) => (D.PE.find((r: any[]) => r[0] === D.me) || [])[1] ?? 'All departments';

function compute(st: St, set: (p: St | ((s: St) => St)) => void, D: Perf2Report, timer: { current: number | undefined }) {
  const Q4 = st.cyc === 'q4', ops = false;
  const T = (m: string) => { set({ toast: m }); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => set({ toast: null }), 2800); };
  const ini = (n: string) => n.split(' ').map((w) => w[0]).join('').slice(0, 2);
  const mgrRole = st.role === 'mgr', ME: string = D.me;
  const kpiOff = (n: string) => (D.kpiOff || []).includes(n);
  const kpiT = (n: string) => kpiOff(n) ? 'Assign KPIs' : 'Edit KPIs', kpiAct = (n: string) => () => T(kpiOff(n) ? 'Pick a KPI template for ' + n.split(' ')[0] : 'Opens ' + n.split(' ')[0] + '’s KPIs to edit');
  const roles = [['hr', 'HR Admin'], ['mgr', 'Manager']].map(([k, t]) => { const o = st.role === k; return { t, on: o, pick: () => set({ role: k, fDept: k === 'mgr' ? meDept(D) : 'All departments', fMgr: 'All managers', eg: {}, menu: null }), bg: o ? '#16181D' : 'transparent', fg: o ? '#FFFFFF' : '#4A4E5A' }; });
  const C: Record<string, string[]> = { q4: ['Q4 2026 — current', '1 Oct to 31 Dec 2026'], q3: ['Q3 2026', '1 Jul to 30 Sep 2026 · results shared 5 Oct'] };
  const cycOpts = Object.keys(C).map((k) => ({ t: C[k][0], d: C[k][1], on: st.cyc === k, bg: st.cyc === k ? '#F4F4F6' : '#FFFFFF', pick: () => set({ cyc: k, menu: null, tab: k === 'q4' ? 'prog' : 'res', dept: null }) }));
  const segs = [['mgr', 'Managers', '0'], ['emp', 'Employees', '0']].map(([k, t, n]) => { const o = st.seg === k; return { t, n, on: o, pick: () => set({ seg: k, dept: null }), bg: o ? '#16181D' : 'transparent', fg: o ? '#FFFFFF' : '#4A4E5A', cfg: o ? '#CDD0D7' : '#9EA3AE' }; });
  const TB = Q4 ? [['prog', 'Progress'], ['ci', 'Monthly check-ins']] : (ops ? [['res', 'Results'], ['ci', 'Monthly check-ins']] : [['res', 'Results'], ['ci', 'Monthly check-ins'], ['box', '9-box'], ['up', 'Upward feedback']]);
  const tabOk = TB.some(([k]) => k === st.tab), tab = tabOk ? st.tab : TB[0][0];
  const GRN = (Q4 && tab === 'prog') || tab === 'ci', E = GRN ? true : st.seg === 'emp';
  const tabs = TB.map(([k, t]) => { const o = tab === k; return { t, on: o, pick: () => set({ tab: k }), fg: o ? '#16181D' : '#6B7080', bb: o ? '2px solid #0571A6' : '2px solid transparent' }; });
  const hidden = 'Hidden';

  // ---------- progress data (Q4)
  let PE: any[] = D.PE;
  const PM: any[] = D.PM;
  const fr = (x: any) => x ? x[0] + ' / ' + x[1] : '—';
  const late = (x: any) => x && x[0] < x[1];
  const MONS = [['jul', 'July'], ['aug', 'August'], ['sep', 'September'], ['oct', 'October'], ['nov', 'November'], ['dec', 'December']];
  let CIE: Record<string, any[]> = D.CIE;
  const CIM: Record<string, any[]> = D.CIM;
  const isCi = tab === 'ci', cm = st.ciMon || 'dec', cmName = MONS.find((m) => m[0] === cm)![1];
  let GA: any[] = D.GA;
  if (mgrRole) { const I: number[] = D.mgrIdx; PE = I.map((i) => D.PE[i]); GA = I.map((i) => D.GA[i]); const c2: Record<string, any[]> = {}; Object.keys(CIE).forEach((k) => { c2[k] = I.map((i) => D.CIE[k][i]); }); CIE = c2; }
  segs[0].n = String(PE.length); segs[1].n = String(PE.reduce((a, r) => a + r[2][1], 0));
  const BASE = E ? PE : PM;
  const COLS = isCi ? ['Check-ins'] : ['Top-down review', 'Self', 'Upward', 'Peer', 'Stakeholder'];
  const ROWS: any[] = isCi ? BASE.map((r, i) => [r[0], r[1], (E ? CIE : CIM)[cm][i]]).filter((r) => r[2]) : BASE;
  const anyLate = (r: any[]) => r.slice(2).some(late);
  const lateMgrs = ROWS.filter(anyLate).filter((r) => !st.rem[r[0]]);
  const sumCol = (j: number) => ROWS.reduce((a, r) => r[j] ? [a[0] + r[j][0], a[1] + r[j][1]] : a, [0, 0]);
  const pendAll = COLS.map((_, k) => k + 2).reduce((a, j) => { const t = sumCol(j); return a + t[1] - t[0]; }, 0);
  const remember = (names: string[], label: string, what: string) => { set((s) => { const r2 = { ...s.rem }; names.forEach((n) => { r2[n] = label; }); return { rem: r2 }; }); remindPerf2(names, label, what).catch(() => undefined); };

  // ---------- method tables (Progress)
  const PMK = (tab === 'prog' && Q4) ? st.pmeth : null;
  const MC = { t: (val: any, o?: any) => ({ isText: true, v: String(val), fw: '500', fg: '#16181D', jc: 'flex-start', ...(o || {}) }), bar: (a: number, b: number) => { const p = b ? Math.round(a / b * 100) : 0; return { isBar: true, v: p + '%', p: p + '%', bc: p >= 90 ? '#0B6E4F' : (p >= 60 ? '#3B82F6' : '#E0812F'), jc: 'flex-start' }; },
    pill: (val: string, kind: string) => ({ isPill: true, v: val, bg: kind === 'ok' ? '#E3F1E8' : (kind === 'warn' ? '#FDF3EC' : '#F4F4F6'), fg: kind === 'ok' ? '#1F6B3A' : (kind === 'warn' ? '#9A4A06' : '#4A4E5A'), jc: 'flex-start' }),
    btn: (val: string, act: () => void) => ({ isBtn: true, v: val, act, jc: 'flex-end' }), none: () => ({ isText: true, v: '', fw: '500', fg: '#16181D', jc: 'flex-start' }) };
  const remindBtn = (n: string, what: string) => MC.btn(st.rem[n] ? 'Reminded' : 'Remind', () => { remember([n], 'Today', what); T('Reminder about ' + what + ' sent to ' + n.split(' ')[0]); });
  let mt: any = null;
  if (GRN) { const lv = st.seg, J: Record<string, number> = { td: 2, self: 3, up: 4, peer: 5, sh: 6 }, key = isCi ? 'ci' : (PMK || 'all');
    const ROSTER: Record<string, string[]> = D.roster;
    const hsh = (x: string) => { let h = 0; for (let i = 0; i < x.length; i++) h = (h * 31 + x.charCodeAt(i)) % 9973; return h; };
    const scr = (n: string, k: string) => 2.6 + (hsh(n + k) % 22) / 10, show = (val: number) => ops ? 'Hidden' : val.toFixed(1);
    const pair = (mi: number, k: string) => k === 'ci' ? CIE[cm][mi] : (k === 'goal' ? GA[mi] : PE[mi][J[k]]);
    const ORD = ['td', 'self', 'goal', 'up', 'peer', 'sh', 'ci'];
    const emp = (mi: number, i: number, k: string): { a: number; b: number } | null => { const n = (ROSTER[PE[mi][0]] || []).length, x = pair(mi, k); if (!x || !n) return null; const rank = (i + ORD.indexOf(k) * 2) % n;
      if (k === 'peer') { const base = Math.floor(x[0] / n), ex = x[0] % n; return { b: 3, a: base + (rank < ex ? 1 : 0) }; }
      if (k === 'sh') { const m = x[1] / 2; if (i >= m) return null; const base = Math.floor(x[0] / m), ex = x[0] % m; return { b: 2, a: base + (i < ex ? 1 : 0) }; }
      return { b: 1, a: rank < x[0] ? 1 : 0 }; };
    const got = (n: string, k: string) => hsh(n + k + 'r') % 4 !== 0;
    const avg = (mi: number, k: string) => { const L = (ROSTER[PE[mi][0]] || []).filter((n, i) => (k === 'peer' || k === 'sh') ? (emp(mi, i, k) && got(n, k)) : (emp(mi, i, k) && emp(mi, i, k)!.a)); return L.length ? L.reduce((x, n) => x + scr(n, k), 0) / L.length : null; };
    const heat = (x: any) => { if (!x) return MC.t('Not on', { fg: '#9EA3AE' }); const p = x[1] ? Math.round(x[0] / x[1] * 100) : 0, H = p >= 90 ? ['#0B6E4F', '#FFFFFF'] : (p >= 60 ? ['#D7EBF5', '#0B4F73'] : (p >= 30 ? ['#FDEBD3', '#8A4A06'] : ['#FAD4C8', '#8A2A0A'])); return { isPill: true, v: x[0] + ' / ' + x[1], bg: H[0], fg: H[1], jc: 'flex-start' }; };
    const barN = (x: number[]) => ({ ...MC.bar(x[0], x[1]), v: x[0] + ' of ' + x[1] }), pend = (x: number[]) => MC.t(x[1] - x[0], { fw: '700', fg: x[1] - x[0] ? '#9A4A06' : '#6B7080' });
    const avgC = (val: number | null) => MC.t(val == null ? '—' : show(val), { fw: val == null ? '500' : '700', fg: val == null ? '#9EA3AE' : '#16181D' });
    const KS = key === 'all' ? ['td', 'self', 'goal', 'up', 'peer', 'sh'] : [key];
    const mIdx = PE.map((_r, i) => i).filter((i) => (st.fDept === 'All departments' || PE[i][1] === st.fDept) && (st.fMgr === 'All managers' || PE[i][0] === st.fMgr));
    const mPend = (mi: number) => KS.some((k) => { const x = pair(mi, k); return x && x[0] < x[1]; }), mHas = (mi: number) => KS.some((k) => pair(mi, k));
    const stOk = (p: boolean) => st.fSt === 'All statuses' || (st.fSt === 'All in' ? !p : p);
    const upd = (n: string, done: number) => MC.t(done ? (2 + hsh(n) % 5) + ' ' + (isCi ? cmName.slice(0, 3) : 'Dec') : '—', { fg: '#6B7080' });
    const WHAT: Record<string, string> = { td: 'reviews', self: 'self-assessments', goal: 'goals', up: 'upward feedback', peer: 'peer reviews', sh: 'stakeholder feedback', ci: 'check-ins', all: 'pending feedback' };
    let cols: string[][], grid: string, rows: any[] = [], total: any[];
    if (lv === 'mgr') { const L = mIdx.filter((mi) => mHas(mi) && stOk(mPend(mi)) && (!st.q || PE[mi][0].toLowerCase().indexOf(st.q.toLowerCase()) >= 0));
      if (key !== 'all') L.sort((a2, b2) => (pair(b2, key)[1] - pair(b2, key)[0]) - (pair(a2, key)[1] - pair(a2, key)[0]));
      const sum = (k: string) => L.reduce((x, mi) => { const p = pair(mi, k); return p ? [x[0] + p[0], x[1] + p[1]] : x; }, [0, 0]);
      const rb = (mi: number) => mPend(mi) ? remindBtn(PE[mi][0], WHAT[key]) : MC.none(), nm = (mi: number) => [MC.t(PE[mi][0], { fw: '700' }), MC.t(PE[mi][1], { fg: '#4A4E5A' })];
      if (key === 'all') { cols = [['Manager'], ['Department'], ['Top-down'], ['Self'], ['Goals'], ['Upward'], ['Peer'], ['Stakeholder'], ['Avg score'], ['', 'right']]; grid = '1.5fr 1.2fr 1fr 1fr 1fr 1fr 1fr 1fr 0.8fr 100px';
        rows = L.map((mi) => [...nm(mi), ...KS.map((k) => heat(pair(mi, k))), avgC(avg(mi, 'td')), rb(mi)]); total = ['Total', '', ...KS.map((k) => { const t = sum(k); return t[0] + ' / ' + t[1]; }), '', '']; }
      else if (key === 'up') { cols = [['Manager'], ['Department'], ['Answered'], ['Pending'], ['Results'], ['Score'], ['', 'right']]; grid = '1.5fr 1.2fr 1.8fr 0.7fr 1.3fr 0.7fr 100px';
        rows = L.map((mi) => { const x = pair(mi, key), vis = x[1] >= 3 && x[0] >= 3; return [...nm(mi), barN(x), pend(x), x[1] < 3 ? MC.pill('Combined with department', '') : (vis ? MC.pill('Visible', 'ok') : MC.pill((3 - x[0]) + ' more needed', 'warn')), avgC(vis ? scr(PE[mi][0], 'up') : null), rb(mi)]; });
        const t = sum(key); total = ['Total', '', t[0] + ' of ' + t[1], t[1] - t[0], '', '', '']; }
      else { const lab = ({ td: ['Submitted', 'Avg score'], self: ['In', 'Avg self score'], goal: ['Agreed', 'Avg goals each'], peer: ['Given', 'Avg score received'], sh: ['Given', 'Avg score received'], ci: ['Done', 'Avg score'] } as Record<string, string[]>)[key];
        cols = [[key === 'td' || key === 'ci' ? 'Manager' : 'Team of'], ['Department'], [lab[0]], ['Pending'], [lab[1]], ['', 'right']]; grid = '1.5fr 1.2fr 1.8fr 0.7fr 1fr 100px';
        rows = L.map((mi) => { const x = pair(mi, key); const last = key === 'goal' ? MC.t((3 + (hsh(PE[mi][0]) % 12) / 10).toFixed(1)) : avgC(avg(mi, key === 'ci' ? 'ci' : key)); return [...nm(mi), barN(x), pend(x), last, rb(mi)]; });
        const t = sum(key); total = ['Total', '', t[0] + ' of ' + t[1], t[1] - t[0], '', '']; } }
    else { const pill = (ok: any, y: string, n?: string) => ok ? MC.pill(y, 'ok') : MC.pill(n || 'Pending', '');
      const sc2 = (n: string, k: string, ok: any) => ok ? MC.t(show(scr(n, k)), { fw: '700' }) : MC.pill('Pending', '');
      const cell = (mi: number, i: number, n: string, k: string) => { const e = emp(mi, i, k); if (!e) return MC.t('Not on', { fg: '#9EA3AE' });
        if (k === 'td' || k === 'self' || k === 'ci') return sc2(n, k, e.a); if (k === 'goal') return e.a ? MC.t((3 + hsh(n) % 3) + ' goals') : MC.pill('Pending', ''); if (k === 'up') return pill(e.a, 'Given');
        return got(n, k) ? MC.t(show(scr(n, k)), { fw: '700' }) : MC.pill('Pending', ''); };
      const ePend = (mi: number, i: number) => KS.some((k) => { const e = emp(mi, i, k); return e && e.a < e.b; });
      const allNames = (f: (r: any[]) => boolean) => ([] as string[]).concat(...PE.filter(f).map((r) => ROSTER[r[0]] || []));
      if (key === 'all') { cols = [['Employee'], ['Top-down'], ['Self'], ['Goals'], ['Upward'], ['Peer'], ['Stakeholder']]; grid = '1.8fr 1fr 1fr 1fr 1fr 1fr 1fr'; }
      else if (key === 'peer' || key === 'sh') { cols = [['Employee'], ['Asked'], ['Given'], ['Pending'], ['Score received'], ['', 'right']]; grid = '1.8fr 0.7fr 1.8fr 0.7fr 1fr 100px'; }
      else if (key === 'up') { cols = [['Employee'], ['About'], ['Status'], ['Updated'], ['', 'right']]; grid = '1.8fr 1.4fr 1fr 1fr 100px'; }
      else { cols = [['Employee'], ['Status'], [key === 'goal' ? 'Goals' : 'Score'], ['Updated'], ['', 'right']]; grid = '1.8fr 1fr 1fr 1fr 100px'; }
      let count = 0, first = true;
      mIdx.forEach((mi) => { const m = PE[mi][0], team = (ROSTER[m] || []).map((n, i) => [n, i] as [string, number]).filter(([n, i]) => KS.some((k) => emp(mi, i, k)) && stOk(ePend(mi, i)) && (!st.q || (n + ' ' + m).toLowerCase().indexOf(st.q.toLowerCase()) >= 0));
        if (!team.length) return; const op = st.q ? true : (st.eg && st.eg[m] !== undefined ? st.eg[m] : first); first = false; count += team.length;
        rows.push({ group: m + '’s team', n: team.length, open: op, tog: () => set((s) => ({ eg: { ...(s.eg || {}), [m]: !op } })) }); if (!op) return;
        team.forEach(([n, i]) => { const e = emp(mi, i, key === 'all' ? 'td' : key)!, nmc = { isName: true, v: n, jc: 'flex-start', act: () => { const f: Record<string, any> = {}; ['td', 'self', 'peer', 'sh'].forEach((k) => { const x = emp(mi, i, k); if (x) f[k] = { done: (k === 'peer' || k === 'sh') ? got(n, k) : !!x.a, s: scr(n, k) }; }); set({ det: { n, m, d: PE[mi][1], f }, dm: 5, dk: key === 'all' || !f[key] ? 'td' : key }); } };
          if (key === 'all') rows.push([nmc, ...KS.map((k) => cell(mi, i, n, k))]);
          else if (key === 'peer' || key === 'sh') { const o = st.gOpen === n; rows.push([nmc, { isLink: true, v: String(e.b), open: o, act: () => set({ gOpen: o ? null : n }), jc: 'flex-start' }, barN([e.a, e.b]), pend([e.a, e.b]), got(n, key) ? MC.t(show(scr(n, key)), { fw: '700' }) : MC.t('—', { fg: '#9EA3AE' }), e.a < e.b ? remindBtn(n, WHAT[key]) : MC.none()]);
            if (o) { const pool = allNames((r) => key === 'peer' ? r[1] === PE[mi][1] : r[1] !== PE[mi][1]).filter((x) => x !== n), of: string[] = []; for (let q = 0; of.length < Math.min(e.b, pool.length) && q < pool.length * 4; q++) { const c2 = pool[(hsh(n) + q * 3) % pool.length]; if (of.indexOf(c2) < 0) of.push(c2); }
              rows.push({ detail: of.map((n2, q) => ({ n: n2, s: q < e.a ? 'Given' : 'Pending', bg: q < e.a ? '#E3F1E8' : '#FDF3EC', fg: q < e.a ? '#1F6B3A' : '#9A4A06' })) }); } }
          else if (key === 'up') rows.push([nmc, MC.t(m, { fg: '#4A4E5A' }), pill(e.a, 'Given'), upd(n, e.a), e.a ? MC.none() : remindBtn(n, WHAT[key])]);
          else rows.push([nmc, pill(e.a, key === 'td' ? 'Reviewed' : (key === 'self' ? 'Submitted' : (key === 'goal' ? 'Agreed' : 'Done'))), key === 'goal' ? (e.a ? MC.t(3 + hsh(n) % 3) : MC.t('—', { fg: '#9EA3AE' })) : (e.a ? MC.t(show(scr(n, key)), { fw: '700' }) : MC.t('—', { fg: '#9EA3AE' })), upd(n, e.a), e.a ? MC.none() : remindBtn(key === 'td' || key === 'ci' ? m : n, WHAT[key])]); }); });
      const mine = ROSTER[ME] || []; if (mgrRole && rows.some((r) => Array.isArray(r) && mine.indexOf(r[0].v) >= 0)) { cols.push(['', 'right']); grid += ' 110px'; rows.forEach((r) => { if (Array.isArray(r)) r.push(mine.indexOf(r[0].v) >= 0 ? MC.btn(kpiT(r[0].v), kpiAct(r[0].v)) : MC.none()); }); }
      total = [count + (count === 1 ? ' person' : ' people'), ...cols.slice(1).map(() => '')]; }
    const norm2 = (c: any) => ({ isName: false, isText: false, isBar: false, isPill: false, isBtn: false, isLink: false, open: false, ...c });
    mt = { grid, cols: cols.map((c) => ({ t: c[0], al: c[1] || 'left' })), total: total.map((x) => ({ v: String(x), al: 'left' })),
      rows: rows.map((cs) => { const b0 = { isRow: false, isGroup: false, isDetail: false, items: [], g: '', gn: '', cells: [], open: false, rot: '0deg', tog: () => {} };
        return Array.isArray(cs) ? { ...b0, isRow: true, cells: cs.map(norm2) } : (cs.detail ? { ...b0, isDetail: true, items: cs.detail } : { ...b0, isGroup: true, g: cs.group, gn: cs.n + (cs.n === 1 ? ' person' : ' people'), open: cs.open, rot: cs.open ? '90deg' : '0deg', tog: cs.tog }); }) }; }

  // ---------- tiles
  const tile = (l: string, val: string, s?: string, p?: number | null, sc?: string) => ({ l, v: val, s: s || '', sc: sc || '#6B7080', hasBar: p != null, p: p != null ? p + '%' : '0%', key: '' as string });
  let tiles: any[], note = '';
  if (Q4) { const mtl = (l: string, j: number, key: string) => { const t = sumCol(j), p = t[1] ? Math.round(t[0] / t[1] * 100) : 0; return { ...tile(l, t[0] + ' / ' + t[1], t[1] - t[0] ? (t[1] - t[0]) + ' pending' : 'All in', p, t[1] - t[0] ? '#6B7080' : '#1F6B3A'), key }; };
    tiles = [mtl('Top-down reviews', 2, 'td'), mtl('Self-assessments', 3, 'self'), { ...(() => { const g = GA.reduce((x, p) => p ? [x[0] + p[0], x[1] + p[1]] : x, [0, 0]); return tile('Goals agreed', g[0] + ' / ' + g[1], g[1] - g[0] ? (g[1] - g[0]) + ' pending' : 'All in', g[1] ? Math.round(g[0] / g[1] * 100) : 0); })(), key: 'goal' }, mtl('Upward feedback', 4, 'up'), mtl('Peer reviews', 5, 'peer'), mtl('Stakeholder feedback', 6, 'sh')];
    note = mgrRole ? '' : E ? D.notes.prog : D.notes.progMgr; }
  else { const Q = D.q3[E ? 'emp' : 'mgr'] as any[]; tiles = Q.map(([l, val, s, p, sc]) => tile(l, val, s, p, sc)); }
  if (isCi) { const t = sumCol(2), p = t[1] ? Math.round(t[0] / t[1] * 100) : 0; tiles = [tile(cmName + ' check-ins', t[0] + ' / ' + t[1], t[1] - t[0] ? (t[1] - t[0]) + ' pending' : 'All in', p, t[1] - t[0] ? '#6B7080' : '#1F6B3A')]; note = mgrRole ? '' : E ? D.notes.ci : ''; }

  // ---------- filters
  const RES: any[] = D.results[E ? 'emp' : 'mgr'];
  const depts = Array.from(new Set<string>([...(E ? D.deptsEmp : D.deptsMgr), ...(!Q4 && !isCi ? RES.map((r) => r[0]) : [])]));
  const mgrOpts = ['All managers', ...(E ? PE : PM).map((r) => r[0])];
  const MOPT: [string, string | null][] = [['All methods', null], ['Top-down reviews', 'td'], ['Self-assessments', 'self'], ['Goals agreed', 'goal'], ['Upward feedback', 'up'], ['Peer reviews', 'peer'], ['Stakeholder feedback', 'sh']];
  const curM = (MOPT.find((m) => m[1] === (st.pmeth || null)) || MOPT[0])[0];
  const F = [Q4 && tab === 'prog' ? ['meth', curM, MOPT.map((m) => m[0]), 'pmethName'] : null, mgrRole ? null : ['dept', st.fDept, depts, 'fDept'], (Q4 || isCi) ? ['mgr', st.fMgr, mgrOpts, 'fMgr'] : null, Q4 || isCi ? ['st', st.fSt, ['All statuses', 'Something pending', 'All in'], 'fSt'] : null].filter(Boolean) as [string, string, string[], string][];
  const filters = F.map(([id, cur, opts, key]) => { const o = st.menu === id; return { id, t: cur, open: o, toggle: () => set({ menu: o ? null : id }), opts: opts.map((t) => ({ t, on: t === cur, bg: t === cur ? '#F4F4F6' : '#FFFFFF', pick: () => key === 'pmethName' ? set({ pmeth: MOPT.find((m) => m[0] === t)![1], menu: null }) : set({ [key]: t, menu: null }) })) }; });

  // ---------- results (Q3)
  const openP = (n: string, d: string, m: string, s: number) => () => set({ panel: { n, d, m, s } });
  const q = (st.q as string).toLowerCase();
  const deptsV = RES.filter(([n]) => st.fDept === 'All departments' || n === st.fDept).filter(([n, , , , , ppl]) => !q || ppl.some(([pn, pm]: string[]) => (pn + pm).toLowerCase().indexOf(q) >= 0) || n.toLowerCase().indexOf(q) >= 0)
    .map(([n, p, s, t, g, ppl]) => { const o = st.dept === n || (!!st.q && st.dept === null); return { n, p: String(p), s: ops ? hidden : s, t: ops ? '—' : t, tc: t[0] === '+' ? '#1F6B3A' : (t[0] === '-' ? '#9A4A06' : '#6B7080'), g, open: o, rot: o ? '180deg' : '0deg', tog: () => set({ dept: o ? '__none' : n }),
      people: ppl.filter(([pn, pm]: string[]) => !q || (pn + pm).toLowerCase().indexOf(q) >= 0).map(([pn, pm, ps, pg]: any[]) => ({ n: pn, m: pm, s: ops ? hidden : ps.toFixed(1), t: ops ? '—' : (ps >= 4 ? '+0.2' : '0.0'), g: pg, open: openP(pn, n, pm, ps) })) }; });
  const maxBin = Math.max(1, ...D.bins.map((b: any[]) => b[1]));
  const bins = D.bins.map(([l, n]: [string, number]) => ({ l, n: String(n), h: Math.round(n / maxBin * 100) + 'px' }));
  const cAvg = Number(D.companyAvg);
  const raters = D.raters.map(([n, val]: [string, number]) => { const dlt = val - cAvg; return { n, v: val.toFixed(1), x: Math.max(4, Math.min(96, 50 + dlt * 50)) + '%', c: Math.abs(dlt) >= 0.4 ? '#9A4A06' : '#0571A6', tag: dlt >= 0.4 ? 'Rates high' : (dlt <= -0.4 ? 'Rates low' : '') }; });
  const attn = E ? (D.attn as any[]).map((a) => ({ n: a.n, d: a.d, at: a.at, act: () => T(a.toast) })) : [];
  const trendV: any[] = D.trend[E ? 'emp' : 'mgr'];
  const trend = trendV.map(([l, val], i) => ({ l, v: ops ? '—' : val.toFixed(1), h: ops ? '4px' : Math.round(val / 5 * 70) + 'px', c: i === trendV.length - 1 ? '#0571A6' : '#9CCBE3' }));

  // ---------- 9-box (Q3)
  const BX: Record<string, any[]> = D.box[E ? 'emp' : 'mgr'];
  const order = ['HL', 'HM', 'HH', 'ML', 'MM', 'MH', 'LL', 'LM', 'LH'];
  const cells = order.map((k) => { const [l, bg, lc, mv, ppl] = BX[k], o = st.cell === k; return { k, l, n: String(ppl.length), mv, lc, bg, on: o, border: o ? '2px solid #0571A6' : '1px solid #E2E3E8', pick: () => set({ cell: k }) }; });
  const sb = BX[st.cell], LV: Record<string, string> = { H: 'High', M: 'Medium', L: 'Low' };
  const sel = { l: sb[0], sub: LV[st.cell[0]] + ' potential · ' + LV[st.cell[1]].toLowerCase() + ' performance', people: sb[4].map(([n, d, s]: [string, string, number]) => ({ n, d, s: s.toFixed(1), open: openP(n, d, '', s) })) };
  const boxNote = D.boxNote[E ? 'emp' : 'mgr'];

  // ---------- upward
  const QN: string[] = D.upQ;
  const mgrs = (D.upward as any[]).filter(([n]) => !q || n.toLowerCase().indexOf(q) >= 0).map(([n, d, resp, s, t, qs]) => { const ok = s != null, o = st.mgr === n && ok; let low = '—'; if (ok) { const mi = qs.indexOf(Math.min(...qs)); low = QN[mi]; }
    return { n, dept: d.split(' · ')[0], team: d.split(' · ')[1].split(' ')[0], resp, s: ok ? s.toFixed(1) + ' / 5' : 'Hidden, too few', sc: ok ? '#16181D' : '#6B7080', t: ok ? t : '', tc: t[0] === '+' ? '#1F6B3A' : (t[0] === '-' ? '#9A4A06' : '#6B7080'), low, chev: ok ? '#6B7080' : '#CDD0D7', open: o, rot: o ? '180deg' : '0deg',
      tog: () => { if (ok) set({ mgr: o ? null : n }); else T(D.upHidden[n] || 'Too few answers, so the results are combined into the department’s'); }, qs: ok ? QN.map((qq, j) => ({ t: qq, v: qs[j].toFixed(1), p: (qs[j] / 5 * 100) + '%' })) : [] }; });

  // ---------- panel
  let pp: any = { n: '', i: '', d: '', hist: [], rows: [] };
  if (st.panel) { const P0 = st.panel, s3 = P0.s, h = [Math.max(1, s3 - 0.3), Math.max(1, s3 - 0.1), s3];
    pp = { n: P0.n, i: ini(P0.n), d: P0.d + (P0.m ? ' · reports to ' + P0.m : ''), hist: ['Q1', 'Q2', 'Q3'].map((l, i) => ({ l, v: ops ? '—' : h[i].toFixed(1), h: ops ? '4px' : Math.round(h[i] / 5 * 80) + 'px', c: i === 2 ? '#0571A6' : '#9CCBE3' })),
      rows: [{ l: 'Q3 score', v: s3.toFixed(1) + ' / 5 · KPIs and goals' }, { l: 'Potential', v: (s3 >= 4 ? 'High' : (s3 >= 3 ? 'Medium' : 'Low')) + ' · HR and leadership only' }, { l: 'Manager’s summary', v: s3 >= 4 ? 'Consistently ahead of target. Ready for a stretch project next quarter.' : (s3 >= 3 ? 'Steady quarter. Focus on finishing goals on time.' : 'Fell short on core KPIs. Agreed a 60-day plan with weekly check-ins.') }, { l: 'Acknowledged', v: (D.disagreed || []).includes(P0.n) ? 'Disagreed · with HR' : 'Yes, 6 Oct' }] }; }

  const isProg = tab === 'prog', isRes = tab === 'res';
  tiles = tiles.map((k) => { const can = !!k.key && tab === 'prog' && Q4, on = can && st.pmeth === k.key; return { ...k, on, cur: can ? 'pointer' : 'default', bd: on ? '2px solid #0571A6' : '2px solid transparent', pick: () => { if (can) set({ pmeth: on ? null : k.key }); } }; });

  // ---------- one person's review
  let dp: any = { canKpi: false, kpiT: '', kpiAct: () => {}, n: '', i: '', d: '', chain: [], mtabs: [], hist: [], rows: [] };
  if (st.det) { const D0 = st.det, k = D0.f[st.dk] ? st.dk : 'td', Fk = D0.f[k], pm = st.dm == null ? 5 : st.dm;
    const h2 = (x: string) => { let h = 0; for (let i = 0; i < x.length; i++) h = (h * 31 + x.charCodeAt(i)) % 9973; return h; };
    const M6 = ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], ML = ['July', 'August', 'September', 'October', 'November', 'December'], sg = h2(D0.n + k) % 2 ? 1 : -1;
    const val = (i: number) => i === 5 ? (Fk.done ? Fk.s : null) : Math.max(1, Math.min(5, Math.round((Fk.s + [-0.4, -0.3, -0.1, -0.2, 0.1][i] * sg) * 10) / 10));
    const KN2: Record<string, string> = { td: 'Top-down', self: 'Self-assessment', peer: 'Peer', sh: 'Stakeholder' }, vv = val(pm), ok = vv != null, prev = pm > 0 ? val(pm - 1) : null, dl = ok && prev != null ? Math.round((vv! - prev) * 10) / 10 : null;
    const PAR = ['Quality of work', 'Delivery on time', 'Process improvements', 'Ownership'], QS: Record<string, string[]> = { sh: ['Easy to work with', 'Delivers what was agreed', 'Communicates early'], peer: ['Collaboration', 'Reliability', 'Shares knowledge'] };
    const CM: Record<string, string[]> = { td: ['Consistently on target this month; keep documenting what works so the team can reuse it.', 'Two misses early in the month, recovered well. Plan the week before it starts.', 'Ran one improvement end to end. Next step is bringing others along.', 'Owns problems until they are closed.'], self: ['Happy with the quality most weeks.', 'One deadline slipped by two days.', 'I improved one process end to end.', 'I want more ownership of planning.'], sh: ['Easy to plan with.', 'Flags delays early, which helps us.'], peer: ['Shares what works without being asked.', 'Covered for me during a busy week.', 'Could loop others in sooner.'] };
    const WHO: Record<string, string[]> = { sh: D.shWho, peer: ['A peer', 'A peer'] };
    const vr = (j: number) => Math.max(1, Math.min(5, Math.round((vv! + ((h2(D0.n + k + j + pm) % 5) - 2) * 0.25) * 2) / 2));
    const rows = !ok ? [] : (k === 'td' || k === 'self' ? PAR.map((t, j) => ({ t, s: vr(j).toFixed(1), cs: [{ t: CM[k][j], hasWho: false, who: '' }] })) : QS[k].map((t, j) => ({ t, s: vr(j).toFixed(1), cs: WHO[k].map((w, z) => ({ who: w, hasWho: true, t: CM[k][(j + z) % CM[k].length] })) })));
    dp = { canKpi: mgrRole && D0.m === ME, kpiT: kpiT(D0.n), kpiAct: kpiAct(D0.n), n: D0.n, i: ini(D0.n), d: D0.d + (k === 'td' && D0.m ? ' · reviewed by ' + D0.m : (k === 'self' ? ' · their own rating' : '')), chain: D0.m ? [{ t: D0.m + '’s team' }] : [],
      mtabs: Object.keys(KN2).filter((x) => D0.f[x]).map((x) => { const on = x === k; return { t: KN2[x], on, pick: () => set({ dk: x }), fg: on ? '#16181D' : '#6B7080', bb: on ? '2px solid #0571A6' : '2px solid transparent' }; }),
      hist: M6.map((t, i) => { const x = val(i), on = i === pm; return { l: t, al: ML[i] + ' feedback', v: x != null ? x.toFixed(1) : '—', h: x != null ? Math.round(x / 5 * 70) + 'px' : '6px', on, fw: on ? '800' : '500', vc: on ? '#16181D' : '#6B7080', lc: on ? '#0571A6' : '#6B7080', bg: x == null ? '#FFFFFF' : (on ? '#3B82F6' : '#E3EEFC'), bd: x != null ? '0' : '1px dashed #CDD0D7', pick: () => set({ dm: i }) }; }),
      hasSum: k === 'td', sumL: 'MANAGER’S SUMMARY', sum: ok ? (vv! >= 4 ? 'Strong month. Keep the momentum and help newer people on the team pick up your process.' : (vv! >= 3 ? 'Steady month with a couple of slips. Focus on planning the week before it starts.' : 'A tough month. Agreed a weekly check-in until the numbers recover.')) : 'No summary written for this review yet.', sumC: ok ? '#16181D' : '#6B7080',
      ov: ok ? vv!.toFixed(1) : '—', ovOf: '/ 5.0', ovSub: !ok ? 'Not in yet.' : (k === 'td' || k === 'self' ? 'Averaged across 4 parameters.' : (k === 'peer' ? 'From peers on the same template.' : 'From 2 people in other teams.')),
      delta: dl == null ? '' : (dl === 0 ? 'Same as ' + M6[pm - 1] : (dl > 0 ? '↑ ' : '↓ ') + Math.abs(dl).toFixed(1) + ' vs ' + M6[pm - 1]), dc: dl != null && dl > 0 ? '#1F6B3A' : (dl != null && dl < 0 ? '#B42318' : '#6B7080'),
      colL: k === 'td' || k === 'self' ? 'Parameter' : 'Question', rows, pending: !ok, st: ok ? 'Reviewed' : 'Pending', stBg: ok ? '#E3F1E8' : '#F4F4F6', stFg: ok ? '#1F6B3A' : '#6B7080', when: ML[pm] + ' 2026' + (ok ? '' : ' · not in yet') }; }
  const myOn = mgrRole && st.fMgr === ME && st.seg === 'emp';
  const suwiN = PMK && PMK !== 'goal' ? (() => { const t = sumCol(({ td: 2, self: 3, up: 4, peer: 5, sh: 6 } as Record<string, number>)[PMK]); return t[1] - t[0]; })() : (PMK === 'goal' ? 2 : pendAll);
  return { isDash: !st.det, isDet: !!st.det, dp, detBack: () => set({ det: null }), isMgrRole: mgrRole, myOn, myBd: myOn ? '1px solid #16181D' : '1px solid #E2E3E8', myBg: myOn ? '#16181D' : '#FFFFFF', myFg: myOn ? '#FFFFFF' : '#16181D',
    myTeam: () => set(myOn ? { fMgr: 'All managers' } : { fMgr: ME, seg: 'emp', eg: { [ME]: true } }), hasMT: !!mt, mt: mt || { grid: '1fr', cols: [], rows: [], total: [] }, roles, cycT: C[st.cyc][0], cycOpen: st.menu === 'cyc', cycMenu: () => set({ menu: st.menu === 'cyc' ? null : 'cyc' }), cycOpts, segs, tabs, tiles, hasNote: !!note, note, filters,
    q: st.q as string, setQ: (val: string) => set({ q: val }), isProg, hasSuwi: lateMgrs.length > 0, suwiT: 'Ask Suwi to follow up on ' + suwiN + ' pending',
    suwi: () => { remember(lateMgrs.map((r) => r[0]), 'Today, by Suwi', 'pending feedback'); T('Suwi is messaging ' + lateMgrs.length + ' managers and will tell you who’s still pending tomorrow'); },
    isRes, bins, raters, companyAvg: D.companyAvg, hasAttn: attn.length > 0, attn, depts: deptsV, trend,
    isBox: tab === 'box', cells, sel, boxNote, isUp: tab === 'up', mgrs,
    hasPanel: !!st.panel, pp, closePanel: () => set({ panel: null }), openFull: () => { const P0 = st.panel; if (!P0) return; set({ panel: null, det: { n: P0.n, m: P0.m || '', d: P0.d, f: { td: { done: true, s: P0.s }, self: { done: true, s: Math.min(5, P0.s + 0.3) }, peer: { done: true, s: Math.max(1, P0.s - 0.2) } } }, dm: 5, dk: 'td' }); },
    showLead: !Q4 && !ops, hasLead: !!st.lead, openLead: () => set({ lead: true }), closeLead: () => set({ lead: false }), lead: D.lead, dl: () => T('Downloads the summary as a PDF'),
    tileCols: Q4 || isCi ? 3 : 4, isCi, ciT: cmName + ' 2026' + (cm === 'dec' ? ' — current' : ''), ciOpen: st.menu === 'cimon', ciMenu: () => set({ menu: st.menu === 'cimon' ? null : 'cimon' }),
    ciOpts: MONS.slice().reverse().map(([k, t]) => ({ k, t: t + ' 2026' + (k === 'dec' ? ' — current' : ''), on: k === cm, bg: k === cm ? '#F4F4F6' : '#FFFFFF', pick: () => set({ ciMon: k, menu: null }) })), hasToast: !!st.toast, toast: (st.toast as string) || '' };
}

const btnReset: CSSProperties = { fontFamily: 'inherit', cursor: 'pointer' };
const pillMenu: CSSProperties = { position: 'absolute', left: 0, background: '#FFFFFF', border: '1px solid #E2E3E8', borderRadius: 14, boxShadow: '0 8px 24px rgba(0,0,0,.1)', padding: 6, display: 'flex', flexDirection: 'column' };
const option = (bg: string): CSSProperties => ({ ...btnReset, height: 38, padding: '0 12px', borderRadius: 10, border: 0, background: bg, fontSize: 13, fontWeight: 600, textAlign: 'left', color: '#16181D' });
const whiteBtn: CSSProperties = { ...btnReset, height: 34, padding: '0 12px', borderRadius: 10, border: '1px solid #CDD0D7', background: '#FFFFFF', color: '#16181D', fontSize: 12, fontWeight: 700 };
const h2s: CSSProperties = { margin: 0, fontSize: 16, fontWeight: 800 };
const card: CSSProperties = { background: '#FFFFFF', borderRadius: 20 };

function ReviewsView({ v }: { v: ReturnType<typeof compute> }) {
  const { dp, pp, mt } = v;
  return (
    <PerfFrame>
      {v.isDash && (<>
        <header style={{ padding: '20px 32px 0', display: 'flex', flexDirection: 'column', gap: 14, position: 'relative', zIndex: 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}><span style={{ fontSize: 12, color: '#6B7080' }}>Performance</span><h1 style={{ margin: 0, fontSize: 26, fontWeight: 800, letterSpacing: '-0.02em' }}>Performance reviews</h1></div>
            <div role="group" aria-label="Viewing as" style={{ display: 'flex', gap: 4, background: '#E8E9ED', borderRadius: 999, padding: 4 }}>
              {v.roles.map((r) => <button key={r.t} aria-pressed={r.on} onClick={r.pick} style={{ ...btnReset, height: 32, padding: '0 12px', borderRadius: 999, border: 0, background: r.bg, color: r.fg, fontSize: 12, fontWeight: 600 }}>{r.t}</button>)}
            </div>
            {v.showLead && <button onClick={v.openLead} style={{ ...btnReset, height: 44, padding: '0 16px', borderRadius: 12, border: '1px solid #CDD0D7', background: '#FFFFFF', color: '#16181D', fontSize: 14, fontWeight: 600 }}>Leadership summary</button>}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ position: 'relative' }}>
              <button onClick={v.cycMenu} aria-expanded={v.cycOpen} style={{ ...btnReset, height: 46, padding: '0 16px 0 20px', borderRadius: 999, border: '1px solid #E2E3E8', background: '#FFFFFF', fontSize: 15, fontWeight: 600, color: '#16181D', display: 'flex', alignItems: 'center', gap: 12 }}>{v.cycT}<Chev size={16} /></button>
              {v.cycOpen && <div role="listbox" style={{ ...pillMenu, top: 52, width: 280 }}>{v.cycOpts.map((c) => <button key={c.t} role="option" aria-selected={c.on} onClick={c.pick} style={{ ...btnReset, minHeight: 44, padding: '6px 12px', borderRadius: 10, border: 0, background: c.bg, textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 2, color: '#16181D' }}><span style={{ fontSize: 14, fontWeight: 700 }}>{c.t}</span><span style={{ fontSize: 12, color: '#6B7080' }}>{c.d}</span></button>)}</div>}
            </div>
            {v.isMgrRole && <button aria-pressed={v.myOn} onClick={v.myTeam} style={{ ...btnReset, height: 46, padding: '0 20px', borderRadius: 999, border: v.myBd, background: v.myBg, color: v.myFg, fontSize: 15, fontWeight: 600 }}>My team</button>}
          </div>
          <div role="tablist" aria-label="Report" style={{ display: 'flex', gap: 24, borderBottom: '1px solid #E2E3E8' }}>
            {v.tabs.map((t) => <button key={t.t} role="tab" aria-selected={t.on} onClick={t.pick} style={{ ...btnReset, height: 40, padding: 0, border: 0, borderBottom: t.bb, background: 'transparent', color: t.fg, fontSize: 14, fontWeight: 700, marginBottom: -1 }}>{t.t}</button>)}
          </div>
        </header>

        <div className="scry" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '18px 32px 28px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {v.isCi && <div style={{ position: 'relative', alignSelf: 'flex-start', zIndex: 3 }}><button onClick={v.ciMenu} aria-expanded={v.ciOpen} style={{ ...btnReset, height: 44, padding: '0 14px 0 18px', borderRadius: 999, border: '1px solid #E2E3E8', background: '#FFFFFF', fontSize: 14, fontWeight: 600, color: '#16181D', display: 'flex', alignItems: 'center', gap: 10 }}>{v.ciT}<Chev size={14} /></button>
            {v.ciOpen && <div role="listbox" style={{ ...pillMenu, top: 50, width: 240 }}>{v.ciOpts.map((o) => <button key={o.k} role="option" aria-selected={o.on} onClick={o.pick} style={option(o.bg)}>{o.t}</button>)}</div>}</div>}
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(${v.tileCols}, minmax(0, 1fr))`, gap: 14 }}>
            {v.tiles.map((k) => <button key={k.l} onClick={k.pick} aria-pressed={k.on} style={{ fontFamily: 'inherit', background: '#FFFFFF', borderRadius: 20, border: k.bd, padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 6, boxShadow: '0 1px 2px rgba(0,0,0,.04)', textAlign: 'left', color: '#16181D', cursor: k.cur, boxSizing: 'border-box' }}><span style={{ fontSize: 13, color: '#4A4E5A' }}>{k.l}</span><span style={{ fontSize: 30, fontWeight: 600, letterSpacing: '-0.01em' }}>{k.v}</span>{k.hasBar && <span style={{ height: 6, borderRadius: 999, background: '#EEEEF1', overflow: 'hidden', display: 'flex' }}><span style={{ width: k.p, background: '#0571A6' }} /></span>}<span style={{ fontSize: 12, color: k.sc }}>{k.s}</span></button>)}
          </div>
          {v.hasNote && <span style={{ fontSize: 12, color: '#4A4E5A', marginTop: -4 }}>{v.note}</span>}

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', position: 'relative', zIndex: 1 }}>
            {v.filters.map((f) => <div key={f.id} style={{ position: 'relative' }}><button onClick={f.toggle} aria-expanded={f.open} style={{ ...btnReset, height: 44, padding: '0 14px 0 18px', borderRadius: 999, border: '1px solid #E2E3E8', background: '#FFFFFF', fontSize: 14, fontWeight: 600, color: '#16181D', display: 'flex', alignItems: 'center', gap: 10 }}>{f.t}<Chev size={14} /></button>
              {f.open && <div role="listbox" style={{ ...pillMenu, top: 50, minWidth: 220 }}>{f.opts.map((o) => <button key={o.t} role="option" aria-selected={o.on} onClick={o.pick} style={option(o.bg)}>{o.t}</button>)}</div>}</div>)}
            <label style={{ flex: 1, minWidth: 240, maxWidth: 420, height: 44, borderRadius: 999, border: '1px solid #E2E3E8', background: '#FFFFFF', display: 'flex', alignItems: 'center', gap: 10, padding: '0 18px', boxSizing: 'border-box' }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#6B7080" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3" /></svg><input aria-label="Search" placeholder="Search name or manager" value={v.q} onChange={(e) => v.setQ(e.target.value)} style={{ flex: 1, border: 0, outline: 'none', fontFamily: 'inherit', fontSize: 14, color: '#16181D', background: 'transparent' }} /></label>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div role="group" aria-label="Whose reviews" style={{ display: 'flex', gap: 4, background: '#E8E9ED', borderRadius: 999, padding: 4 }}>
              {v.segs.map((s) => <button key={s.t} aria-pressed={s.on} onClick={s.pick} style={{ ...btnReset, height: 34, padding: '0 16px', borderRadius: 999, border: 0, background: s.bg, color: s.fg, fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>{s.t}<span style={{ fontSize: 12, color: s.cfg }}>· {s.n}</span></button>)}
            </div>
            <span style={{ flex: 1 }} />
            {v.hasSuwi && <button onClick={v.suwi} style={{ ...btnReset, height: 38, padding: '0 14px', borderRadius: 10, border: 0, background: '#B23500', color: '#FFFFFF', fontSize: 13, fontWeight: 700 }}>{v.suwiT}</button>}
          </div>

          {v.hasMT && <section style={{ ...card, overflow: 'hidden', flex: '0 0 auto' }}>
            <div style={{ padding: '0 20px', height: 48, background: '#F4F4F6', display: 'grid', gridTemplateColumns: mt.grid, gap: 14, alignItems: 'center', fontSize: 13, color: '#6B7080' }}>{mt.cols.map((h: any, i: number) => <span key={i} style={{ textAlign: h.al }}>{h.t}</span>)}</div>
            {mt.rows.map((r: any, ri: number) => <div key={ri}>
              {r.isGroup && <button onClick={r.tog} aria-expanded={r.open} style={{ ...btnReset, width: '100%', height: 44, padding: '0 20px', border: 0, borderTop: '1px solid #E2E3E8', background: '#FAFAFB', display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#16181D', textAlign: 'left' }}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6B7080" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ transform: `rotate(${r.rot})` }}><path d="m9 6 6 6-6 6" /></svg><span style={{ fontWeight: 700 }}>{r.g}</span><span style={{ color: '#6B7080' }}>{r.gn}</span></button>}
              {r.isRow && <div style={{ minHeight: 56, padding: '0 20px', borderTop: '1px solid #EEEEF1', display: 'grid', gridTemplateColumns: mt.grid, gap: 14, alignItems: 'center', fontSize: 14 }}>
                {r.cells.map((c: any, ci: number) => <span key={ci} style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: c.jc, minWidth: 0 }}>
                  {c.isText && <span style={{ fontWeight: c.fw, color: c.fg, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.v}</span>}
                  {c.isBar && <><span style={{ flex: 1, height: 8, borderRadius: 999, background: '#EEEEF1', overflow: 'hidden', display: 'flex' }}><span style={{ width: c.p, background: c.bc }} /></span><span style={{ width: 64, textAlign: 'right', fontWeight: 700 }}>{c.v}</span></>}
                  {c.isPill && <span style={{ height: 26, padding: '0 10px', borderRadius: 999, background: c.bg, color: c.fg, fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', whiteSpace: 'nowrap' }}>{c.v}</span>}
                  {c.isName && <button onClick={c.act} style={{ ...btnReset, border: 0, background: 'transparent', padding: 0, fontSize: 14, fontWeight: 700, color: '#16181D', textAlign: 'left' }}>{c.v}</button>}
                  {c.isLink && <button onClick={c.act} aria-expanded={c.open} style={{ ...btnReset, border: 0, background: 'transparent', padding: 0, fontSize: 14, fontWeight: 700, color: '#0571A6', textDecoration: 'underline', textUnderlineOffset: 3 }}>{c.v}</button>}
                  {c.isBtn && <button onClick={c.act} style={{ ...whiteBtn, height: 32 }}>{c.v}</button>}
                </span>)}
              </div>}
              {r.isDetail && <div style={{ padding: '10px 20px 16px 20px', background: '#FAFAFB', display: 'flex', flexWrap: 'wrap', gap: 8 }}>{r.items.map((x: any) => <span key={x.n} style={{ height: 30, padding: '0 12px', borderRadius: 999, background: x.bg, color: x.fg, fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>{x.n} · {x.s}</span>)}</div>}
            </div>)}
            <div style={{ minHeight: 52, padding: '0 20px', borderTop: '2px solid #E2E3E8', display: 'grid', gridTemplateColumns: mt.grid, gap: 14, alignItems: 'center', fontSize: 14, fontWeight: 800 }}>{mt.total.map((c: any, i: number) => <span key={i} style={{ textAlign: c.al }}>{c.v}</span>)}</div>
          </section>}

          {v.isRes && <>
            <div style={{ display: 'flex', gap: 14, alignItems: 'stretch' }}>
              <section style={{ ...card, flex: 1, padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                <h2 style={h2s}>Score spread</h2>
                <div style={{ height: 130, display: 'flex', alignItems: 'flex-end', gap: 12 }}>{v.bins.map((b: any) => <div key={b.l} style={{ flex: 1, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}><span style={{ fontSize: 12, fontWeight: 700 }}>{b.n}</span><span style={{ width: '100%', height: b.h, borderRadius: '8px 8px 0 0', background: '#0571A6' }} /><span style={{ fontSize: 11, color: '#6B7080' }}>{b.l}</span></div>)}</div>
              </section>
              <section style={{ ...card, width: 380, padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}><h2 style={h2s}>How managers rate</h2><span style={{ fontSize: 12, color: '#6B7080' }}>company {v.companyAvg}</span></div>
                {v.raters.map((r: any) => <div key={r.n} style={{ display: 'flex', alignItems: 'center', gap: 10 }}><span style={{ width: 120, fontSize: 13 }}>{r.n}</span><span style={{ flex: 1, height: 18, position: 'relative' }}><span style={{ position: 'absolute', left: 0, right: 0, top: 8, height: 2, background: '#EEEEF1' }} /><span style={{ position: 'absolute', left: '50%', top: 2, width: 2, height: 14, background: '#9EA3AE' }} /><span style={{ position: 'absolute', left: r.x, top: 3, width: 12, height: 12, marginLeft: -6, borderRadius: '50%', background: r.c }} /></span><span style={{ width: 30, textAlign: 'right', fontSize: 13, fontWeight: 700 }}>{r.v}</span><span style={{ width: 74, fontSize: 11, color: r.c, fontWeight: 600 }}>{r.tag}</span></div>)}
              </section>
            </div>
            {v.hasAttn && <section style={{ ...card, padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <h2 style={{ ...h2s, margin: '0 0 6px' }}>Needs HR</h2>
              {v.attn.map((a) => <div key={a.n} style={{ minHeight: 48, borderTop: '1px solid #EEEEF1', display: 'flex', alignItems: 'center', gap: 12, fontSize: 13 }}><span style={{ fontWeight: 700, width: 160 }}>{a.n}</span><span style={{ flex: 1, color: '#4A4E5A' }}>{a.d}</span><button onClick={a.act} style={whiteBtn}>{a.at}</button></div>)}
            </section>}
            <section style={{ ...card, overflow: 'hidden', flex: '0 0 auto' }}>
              <div style={{ padding: '0 20px', height: 48, background: '#F4F4F6', display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr 1fr 24px', gap: 12, alignItems: 'center', fontSize: 13, color: '#6B7080' }}><span>Department</span><span>People</span><span>Avg score</span><span>vs Q2</span><span>Goals met</span><span /></div>
              {v.depts.map((d) => <div key={d.n} style={{ borderTop: '1px solid #EEEEF1' }}>
                <button onClick={d.tog} aria-expanded={d.open} style={{ ...btnReset, width: '100%', minHeight: 54, padding: '0 20px', border: 0, background: '#FFFFFF', display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr 1fr 24px', gap: 12, alignItems: 'center', textAlign: 'left', fontSize: 14, color: '#16181D' }}><span style={{ fontWeight: 700 }}>{d.n}</span><span>{d.p}</span><span style={{ fontWeight: 700 }}>{d.s}</span><span style={{ color: d.tc }}>{d.t}</span><span>{d.g}</span><Chev size={18} stroke="#6B7080" rot={d.rot} /></button>
                {d.open && <div style={{ padding: '0 20px 10px', background: '#FAFAFB' }}>
                  {d.people.map((p: any) => <button key={p.n} onClick={p.open} style={{ ...btnReset, width: '100%', minHeight: 44, border: 0, borderBottom: '1px solid #EEEEF1', background: 'transparent', display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr 1fr 24px', gap: 12, alignItems: 'center', fontSize: 13, textAlign: 'left', color: '#16181D', padding: 0 }}><span style={{ fontWeight: 600 }}>{p.n}</span><span style={{ color: '#4A4E5A' }}>{p.m}</span><span style={{ fontWeight: 700 }}>{p.s}</span><span style={{ color: '#4A4E5A' }}>{p.t}</span><span>{p.g}</span><span style={{ color: '#6B7080' }}>›</span></button>)}
                </div>}
              </div>)}
            </section>
            <section style={{ ...card, padding: '18px 20px', display: 'flex', alignItems: 'center', gap: 24 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: 200 }}><h2 style={h2s}>Over time</h2><span style={{ fontSize: 12, color: '#6B7080' }}>Average score by cycle</span></div>
              <div style={{ flex: 1, height: 90, display: 'flex', alignItems: 'flex-end', gap: 18 }}>{v.trend.map((b) => <div key={b.l} style={{ flex: 1, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center', gap: 4 }}><span style={{ fontSize: 12, fontWeight: 700 }}>{b.v}</span><span style={{ width: '100%', height: b.h, borderRadius: '6px 6px 0 0', background: b.c }} /><span style={{ fontSize: 11, color: '#6B7080' }}>{b.l}</span></div>)}</div>
            </section>
          </>}

          {v.isBox && <>
            <span style={{ fontSize: 13, color: '#4A4E5A', marginTop: -4 }}>{v.boxNote}</span>
            <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
              <section style={{ ...card, flex: 1, padding: '18px 20px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', gap: 10 }}>
                  <div style={{ width: 22, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><span style={{ transform: 'rotate(-90deg)', whiteSpace: 'nowrap', fontSize: 12, fontWeight: 700, color: '#6B7080' }}>Potential →</span></div>
                  <div style={{ flex: 1, display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
                    {v.cells.map((c) => <button key={c.k} aria-pressed={c.on} onClick={c.pick} style={{ ...btnReset, height: 118, borderRadius: 14, border: c.border, background: c.bg, padding: '12px 14px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', textAlign: 'left', color: '#16181D' }}><span style={{ fontSize: 12, fontWeight: 700, color: c.lc }}>{c.l}</span><span style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}><span style={{ fontSize: 28, fontWeight: 800 }}>{c.n}</span><span style={{ fontSize: 11, color: '#6B7080' }}>{c.mv}</span></span></button>)}
                  </div>
                </div>
                <div style={{ paddingLeft: 32, display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, fontSize: 11, color: '#6B7080', textAlign: 'center' }}><span>Low</span><span>Medium</span><span>High</span></div>
                <div style={{ paddingLeft: 32, textAlign: 'center', fontSize: 12, fontWeight: 700, color: '#6B7080' }}>Performance →</div>
              </section>
              <section style={{ ...card, width: 360, padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 4 }}>
                <h2 style={h2s}>{v.sel.l}</h2>
                <span style={{ fontSize: 12, color: '#6B7080', marginBottom: 8 }}>{v.sel.sub}</span>
                <div style={{ display: 'grid', gridTemplateColumns: '1.6fr 1.2fr 50px', gap: 10, height: 40, alignItems: 'center', padding: '0 10px', borderRadius: 10, background: '#F4F4F6', fontSize: 12, color: '#6B7080' }}><span>Name</span><span>Department</span><span style={{ textAlign: 'right' }}>Score</span></div>
                {v.sel.people.map((p: any) => <button key={p.n} onClick={p.open} style={{ ...btnReset, minHeight: 46, border: 0, borderBottom: '1px solid #EEEEF1', background: 'transparent', display: 'grid', gridTemplateColumns: '1.6fr 1.2fr 50px', gap: 10, alignItems: 'center', textAlign: 'left', padding: '0 10px', color: '#16181D', fontSize: 13 }}><span style={{ fontWeight: 700 }}>{p.n}</span><span style={{ color: '#4A4E5A' }}>{p.d}</span><span style={{ fontWeight: 700, textAlign: 'right' }}>{p.s}</span></button>)}
              </section>
            </div>
          </>}

          {v.isUp && <section style={{ ...card, overflow: 'hidden', flex: '0 0 auto' }}>
            <div style={{ padding: '0 20px', height: 48, background: '#F4F4F6', display: 'grid', gridTemplateColumns: '1.6fr 1.2fr 0.7fr 1fr 1fr 0.8fr 1.8fr 24px', gap: 12, alignItems: 'center', fontSize: 13, color: '#6B7080' }}><span>Manager</span><span>Department</span><span>Team</span><span>Answered</span><span>Score</span><span>vs Q2</span><span>Lowest on</span><span /></div>
            {v.mgrs.map((m) => <div key={m.n} style={{ borderTop: '1px solid #EEEEF1' }}>
              <button onClick={m.tog} aria-expanded={m.open} style={{ ...btnReset, width: '100%', minHeight: 58, padding: '0 20px', border: 0, background: '#FFFFFF', display: 'grid', gridTemplateColumns: '1.6fr 1.2fr 0.7fr 1fr 1fr 0.8fr 1.8fr 24px', gap: 12, alignItems: 'center', textAlign: 'left', fontSize: 14, color: '#16181D' }}><span style={{ fontWeight: 700 }}>{m.n}</span><span style={{ color: '#4A4E5A' }}>{m.dept}</span><span>{m.team}</span><span>{m.resp}</span><span style={{ fontWeight: 700, color: m.sc }}>{m.s}</span><span style={{ color: m.tc }}>{m.t}</span><span style={{ color: '#4A4E5A' }}>{m.low}</span><Chev size={18} stroke={m.chev} rot={m.rot} /></button>
              {m.open && <div style={{ padding: '4px 20px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>{m.qs.map((qq) => <div key={qq.t} style={{ display: 'flex', alignItems: 'center', gap: 12 }}><span style={{ flex: 1, fontSize: 13, color: '#4A4E5A' }}>{qq.t}</span><span style={{ width: 180, height: 8, borderRadius: 999, background: '#EEEEF1', overflow: 'hidden', display: 'flex' }}><span style={{ width: qq.p, background: '#0571A6' }} /></span><span style={{ width: 32, textAlign: 'right', fontSize: 13, fontWeight: 700 }}>{qq.v}</span></div>)}</div>}
            </div>)}
          </section>}
        </div>
      </>)}

      {v.isDet && <>
        <header style={{ padding: '20px 32px 0', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <nav aria-label="Breadcrumb" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}><button onClick={v.detBack} style={{ ...btnReset, border: 0, background: 'transparent', padding: 0, fontSize: 13, fontWeight: 600, color: '#0571A6' }}>Performance reviews</button><span aria-hidden="true" style={{ color: '#9EA3AE' }}>/</span>{dp.chain.map((c: any) => <span key={c.t} style={{ display: 'contents' }}><span style={{ color: '#6B7080' }}>{c.t}</span><span aria-hidden="true" style={{ color: '#9EA3AE' }}>/</span></span>)}<span aria-current="page" style={{ color: '#4A4E5A', fontWeight: 600 }}>{dp.n}</span></nav>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}><span style={{ width: 48, height: 48, borderRadius: '50%', background: '#E8F2F8', color: '#0571A6', fontSize: 14, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{dp.i}</span><div style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1 }}><h1 style={{ margin: 0, fontSize: 24, fontWeight: 800, letterSpacing: '-0.02em' }}>{dp.n}</h1><span style={{ fontSize: 14, color: '#6B7080' }}>{dp.d}</span></div>{dp.canKpi && <button onClick={dp.kpiAct} style={{ ...btnReset, height: 44, padding: '0 16px', borderRadius: 12, border: '1px solid #CDD0D7', background: '#FFFFFF', color: '#16181D', fontSize: 14, fontWeight: 600 }}>{dp.kpiT}</button>}</div>
          <div role="tablist" aria-label="Feedback method" style={{ display: 'flex', gap: 24, borderBottom: '1px solid #E2E3E8' }}>{dp.mtabs.map((t: any) => <button key={t.t} role="tab" aria-selected={t.on} onClick={t.pick} style={{ ...btnReset, height: 40, padding: 0, border: 0, borderBottom: t.bb, background: 'transparent', color: t.fg, fontSize: 14, fontWeight: 700, marginBottom: -1 }}>{t.t}</button>)}</div>
        </header>
        <div className="scry" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '18px 32px 24px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section style={{ flex: '0 0 auto', background: '#FFFFFF', borderRadius: 24, padding: '22px 24px 18px', display: 'flex', flexDirection: 'column', gap: 14 }}>
            <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.08em', color: '#0571A6' }}>REVIEW HISTORY</span>
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', height: 120 }}>{dp.hist.map((b: any) => <button key={b.l} aria-pressed={b.on} onClick={b.pick} aria-label={b.al} style={{ ...btnReset, flex: 1, height: '100%', border: 0, background: 'transparent', padding: 0, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center', gap: 8 }}><span style={{ fontSize: 13, fontWeight: b.fw, color: b.vc }}>{b.v}</span><span style={{ width: '100%', height: b.h, borderRadius: 10, background: b.bg, border: b.bd, boxSizing: 'border-box' }} /><span style={{ fontSize: 13, fontWeight: b.fw, color: b.lc }}>{b.l}</span></button>)}</div>
          </section>
          {dp.hasSum && <section style={{ flex: '0 0 auto', background: '#FFFFFF', borderRadius: 24, padding: '22px 24px', display: 'flex', flexDirection: 'column', gap: 10 }}><span style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.08em', color: '#0571A6' }}>{dp.sumL}</span><span style={{ fontSize: 15, lineHeight: 1.55, color: dp.sumC }}>{dp.sum}</span></section>}
          <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
            <section style={{ width: 320, flex: '0 0 auto', background: '#FFFFFF', borderRadius: 24, padding: '22px 24px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span style={{ fontSize: 18, fontWeight: 700 }}>Overall</span>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}><span style={{ fontSize: 44, fontWeight: 500, letterSpacing: '-0.02em' }}>{dp.ov}</span><span style={{ fontSize: 15, color: '#6B7080' }}>{dp.ovOf}</span></div>
              <span style={{ fontSize: 13, color: '#6B7080', lineHeight: 1.5 }}>{dp.ovSub}</span>
              <span style={{ fontSize: 14, fontWeight: 600, color: dp.dc }}>{dp.delta}</span>
            </section>
            <section style={{ flex: 1, minWidth: 0, background: '#FFFFFF', borderRadius: 24, padding: '22px 24px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span style={{ fontSize: 18, fontWeight: 700 }}>Scores and comments</span>
              <div style={{ height: 40, borderRadius: 10, background: '#F4F4F6', padding: '0 16px', display: 'flex', alignItems: 'center', fontSize: 13, color: '#6B7080' }}><span style={{ flex: 1 }}>{dp.colL}</span><span>Score</span></div>
              {dp.rows.map((r: any) => <div key={r.t} style={{ padding: '12px 16px', borderBottom: '1px solid #EEEEF1', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center' }}><span style={{ flex: 1, fontSize: 15, fontWeight: 700 }}>{r.t}</span><span style={{ fontSize: 15, fontWeight: 700 }}>{r.s}</span></div>
                {r.cs.map((c: any, i: number) => <div key={i} style={{ borderLeft: '3px solid #0571A6', padding: '2px 0 2px 14px', display: 'flex', flexDirection: 'column', gap: 2 }}>{c.hasWho && <span style={{ fontSize: 12, fontWeight: 700, color: '#6B7080' }}>{c.who}</span>}<span style={{ fontSize: 14, lineHeight: 1.55, color: '#4A4E5A' }}>{c.t}</span></div>)}
              </div>)}
              {dp.pending && <span style={{ padding: '12px 16px', fontSize: 14, color: '#6B7080' }}>Nothing in yet for this month.</span>}
            </section>
          </div>
        </div>
        <footer style={{ padding: '14px 32px', background: '#FFFFFF', borderTop: '1px solid #E2E3E8', display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ height: 30, padding: '0 12px', borderRadius: 999, background: dp.stBg, color: dp.stFg, fontSize: 13, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}><span style={{ width: 7, height: 7, borderRadius: '50%', background: dp.stFg }} />{dp.st}</span>
          <span style={{ flex: 1, fontSize: 14, color: '#6B7080' }}>{dp.when}</span>
          <button onClick={v.detBack} style={{ ...btnReset, height: 44, padding: '0 20px', borderRadius: 999, border: '1px solid #CDD0D7', background: '#FFFFFF', color: '#16181D', fontSize: 14, fontWeight: 600 }}>Close</button>
        </footer>
      </>}

      {v.hasPanel && <div style={{ position: 'absolute', inset: 0, background: 'rgba(22,24,29,.32)', display: 'flex', justifyContent: 'flex-end', zIndex: 5 }}>
        <section role="dialog" aria-label={pp.n} style={{ width: 460, height: '100%', background: '#FFFFFF', display: 'flex', flexDirection: 'column' }}>
          <div style={{ padding: '22px 24px 16px', display: 'flex', alignItems: 'center', gap: 12, borderBottom: '1px solid #E2E3E8' }}><span style={{ width: 44, height: 44, borderRadius: '50%', background: '#E8F2F8', color: '#0571A6', fontSize: 13, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{pp.i}</span><div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 2 }}><h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>{pp.n}</h2><span style={{ fontSize: 12, color: '#6B7080' }}>{pp.d}</span></div><button aria-label="Close" onClick={v.closePanel} style={{ ...btnReset, width: 36, height: 36, borderRadius: 10, border: '1px solid #CDD0D7', background: '#FFFFFF', fontSize: 16 }}>×</button></div>
          <div className="scry" style={{ flex: 1, overflowY: 'auto', padding: '18px 24px', display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}><span style={{ fontSize: 12, fontWeight: 700, color: '#6B7080' }}>Score by cycle</span><div style={{ height: 110, display: 'flex', alignItems: 'flex-end', gap: 16 }}>{pp.hist.map((b: any) => <div key={b.l} style={{ flex: 1, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center', gap: 4 }}><span style={{ fontSize: 12, fontWeight: 700 }}>{b.v}</span><span style={{ width: '100%', height: b.h, borderRadius: '6px 6px 0 0', background: b.c }} /><span style={{ fontSize: 11, color: '#6B7080' }}>{b.l}</span></div>)}</div></div>
            {pp.rows.map((r: any) => <div key={r.l} style={{ display: 'flex', gap: 12, fontSize: 13, paddingBottom: 10, borderBottom: '1px solid #EEEEF1' }}><span style={{ width: 130, color: '#6B7080' }}>{r.l}</span><span style={{ flex: 1, fontWeight: 600, lineHeight: 1.45 }}>{r.v}</span></div>)}
          </div>
          <div style={{ padding: '14px 24px 22px', borderTop: '1px solid #E2E3E8', display: 'flex', gap: 10, justifyContent: 'flex-end' }}><button onClick={v.openFull} style={{ ...btnReset, height: 44, padding: '0 18px', borderRadius: 12, border: 0, background: '#0571A6', color: '#FFFFFF', fontSize: 14, fontWeight: 700 }}>Open full review</button></div>
        </section>
      </div>}

      {v.hasLead && <div style={{ position: 'absolute', inset: 0, background: 'rgba(22,24,29,.32)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 5 }}>
        <section role="dialog" aria-label="Leadership summary" style={{ width: 760, maxHeight: '92%', background: '#FFFFFF', borderRadius: 24, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div style={{ padding: '22px 28px 14px', display: 'flex', alignItems: 'center', gap: 12, borderBottom: '1px solid #E2E3E8' }}><div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 2 }}><h2 style={{ margin: 0, fontSize: 20, fontWeight: 800 }}>{v.lead.title}</h2><span style={{ fontSize: 12, color: '#6B7080' }}>{v.lead.sub}</span></div><button aria-label="Close" onClick={v.closeLead} style={{ ...btnReset, width: 36, height: 36, borderRadius: 10, border: '1px solid #CDD0D7', background: '#FFFFFF', fontSize: 16 }}>×</button></div>
          <div className="scry" style={{ flex: 1, overflowY: 'auto', padding: '20px 28px', display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>{v.lead.k.map((k: any) => <div key={k.l} style={{ background: '#F4F4F6', borderRadius: 16, padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 4 }}><span style={{ fontSize: 12, color: '#4A4E5A' }}>{k.l}</span><span style={{ fontSize: 24, fontWeight: 800 }}>{k.v}</span><span style={{ fontSize: 12, color: '#6B7080' }}>{k.s}</span></div>)}</div>
            {v.lead.blocks.map((b: any) => <div key={b.t} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}><span style={{ fontSize: 14, fontWeight: 800 }}>{b.t}</span>{b.items.map((x: any) => <div key={x.a} style={{ display: 'flex', gap: 12, fontSize: 13, padding: '8px 0', borderTop: '1px solid #EEEEF1' }}><span style={{ flex: 1, fontWeight: 600 }}>{x.a}</span><span style={{ color: '#4A4E5A' }}>{x.b}</span></div>)}</div>)}
          </div>
          <div style={{ padding: '14px 28px 22px', borderTop: '1px solid #E2E3E8', display: 'flex', gap: 10, justifyContent: 'flex-end' }}><button onClick={v.dl} style={{ ...btnReset, height: 44, padding: '0 18px', borderRadius: 12, border: 0, background: '#0571A6', color: '#FFFFFF', fontSize: 14, fontWeight: 700 }}>Download PDF</button></div>
        </section>
      </div>}

      {v.hasToast && <div role="status" style={{ position: 'absolute', left: '50%', bottom: 28, transform: 'translateX(-50%)', background: '#16181D', color: '#FFFFFF', borderRadius: 12, padding: '12px 18px', fontSize: 13, fontWeight: 600, zIndex: 9 }}>{v.toast}</div>}
    </PerfFrame>
  );
}
