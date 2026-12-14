/* eslint-disable @typescript-eslint/no-explicit-any */
// Performance › Performance reviews, the new page (company feature `performanceV2`): progress, monthly
// check-ins, results, 9-box and upward feedback, a person's review and the leadership summary. What it
// shows and how it behaves follow the "Sowaka HR · Performance" design (Reports artboard); how it is
// drawn is the dashboard's own: the shell's page head, cards, tiles, tables, segmented tabs, pill
// selects, status pills, the drawer and the modal from ui.tsx / ds.ts, in the theme's colours.
// The company's data comes from GET /admin/perf2/report.
import { useEffect, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useAuth } from '../../auth/AuthContext';
import { isTeamScope } from '../../access';
import { useStore } from '../../store';
import { usePageHead } from '../../pageHead';
import { STAT } from '../../theme';
import type { Pill as PillT } from '../../theme';
import { Card, PageActions, Pill, SearchInput, SelectBox, StatusTabs, SummaryCard } from '../../ui';
import { TH, TILES, TR, btn, btnClass, cardNote, cardTitle, cellMuted, cellName, cellSub, eyebrow, toolbar } from '../../ds';
import { IconChevronDown, IconChevronRight } from '../../icons';
import { PersonAvatar } from '../../PersonAvatar';
import { DrawerHeader, DrawerShell } from '../../drawers/shell';
import { SuwiOrb } from '../../suwi/SuwiPanel';
import { Modal } from '../kpiUi';
import { getPerf2Report, remindPerf2 } from '../../../services/perf2';
import type { Perf2Report } from '../../../services/perf2';

type St = Record<string, any>;
type SetSt = (p: St | ((s: St) => St)) => void;

// The dashboard's tones: solid status pills as everywhere (Approved green, Pending yellow, a grey
// for "not yet"), and soft tints for the in-between shades of a progress count.
const TONE: Record<string, PillT> = {
  ok: STAT.Approved, warn: STAT.Pending, mute: STAT.Cancelled,
  info: { bg: 'var(--accent-soft)', fg: 'var(--accent-ink)' }, low: { bg: 'var(--bad-bg)', fg: 'var(--bad)' },
};
const INK = 'var(--ink)', INK2 = 'var(--ink-2)', INK3 = 'var(--ink-3)', INK4 = 'var(--ink-4)';

export function PerfReviews() {
  const { user } = useAuth();
  const { flash } = useStore();
  const [D, setD] = useState<Perf2Report | null>(null);
  const [err, setErr] = useState('');
  const [st, setSt] = useState<St>(() => ({ ciMon: 'dec', cyc: 'q4', seg: 'emp', role: isTeamScope(user) ? 'mgr' : 'hr', tab: 'prog', fDept: 'All departments', fMgr: 'All managers', fSt: 'All statuses', q: '', dept: null, cell: 'HH', mgr: null, panel: null, lead: false, rem: {}, eg: {}, pmeth: null, gOpen: null, det: null, dm: 5, dk: 'td' }));
  const set: SetSt = (p) => setSt((s) => ({ ...s, ...(typeof p === 'function' ? p(s) : p) }));
  useEffect(() => {
    let live = true;
    getPerf2Report().then((r) => {
      if (!live) return;
      if (!r.report) { setErr('No review data for this company yet.'); return; }
      setD(r.report);
      setSt((s) => ({ ...s, rem: r.reminded ?? {}, fDept: s.role === 'mgr' ? meDept(r.report!) : s.fDept }));
    }).catch((e: unknown) => { if (live) setErr(e instanceof Error ? e.message : 'Could not load the reviews'); });
    return () => { live = false; };
  }, []);
  // One person's review names itself in the page head, with the way back beside the title.
  const det = st.det;
  usePageHead(det ? { title: det.n, eyebrow: 'Performance reviews' + (det.m ? ' · ' + det.m + '’s team' : ''), onBack: () => set({ det: null }), backLabel: 'Back to Performance reviews' } : null);
  if (!D) return <Card padded><div style={{ ...cellMuted, padding: 20 }}>{err || 'Loading…'}</div></Card>;
  return <ReviewsView v={compute(st, set, D, flash)} />;
}

const meDept = (D: Perf2Report) => (D.PE.find((r: any[]) => r[0] === D.me) || [])[1] ?? 'All departments';

function compute(st: St, set: SetSt, D: Perf2Report, T: (m: string) => void) {
  const Q4 = st.cyc === 'q4';
  const mgrRole = st.role === 'mgr', ME: string = D.me;
  const kpiOff = (n: string) => (D.kpiOff || []).includes(n);
  const kpiT = (n: string) => kpiOff(n) ? 'Assign KPIs' : 'Edit KPIs', kpiAct = (n: string) => () => T(kpiOff(n) ? 'Pick a KPI template for ' + n.split(' ')[0] : 'Opens ' + n.split(' ')[0] + '’s KPIs to edit');
  const pickRole = (k: string) => set({ role: k, fDept: k === 'mgr' ? meDept(D) : 'All departments', fMgr: 'All managers', eg: {} });
  const C: Record<string, string> = { q4: 'Q4 2026 — current', q3: 'Q3 2026' };
  const pickCyc = (k: string) => set({ cyc: k, tab: k === 'q4' ? 'prog' : 'res', dept: null });
  const TB = Q4 ? [['prog', 'Progress'], ['ci', 'Monthly check-ins']] : [['res', 'Results'], ['ci', 'Monthly check-ins'], ['box', '9-box'], ['up', 'Upward feedback']];
  const tabOk = TB.some(([k]) => k === st.tab), tab: string = tabOk ? st.tab : TB[0][0];
  const GRN = (Q4 && tab === 'prog') || tab === 'ci', E = GRN ? true : st.seg === 'emp';

  // ---------- progress data (Q4)
  let PE: any[] = D.PE;
  const PM: any[] = D.PM;
  const late = (x: any) => x && x[0] < x[1];
  const MONS = [['jul', 'July'], ['aug', 'August'], ['sep', 'September'], ['oct', 'October'], ['nov', 'November'], ['dec', 'December']];
  let CIE: Record<string, any[]> = D.CIE;
  const CIM: Record<string, any[]> = D.CIM;
  const isCi = tab === 'ci', cm: string = st.ciMon || 'dec', cmName = MONS.find((m) => m[0] === cm)![1];
  let GA: any[] = D.GA;
  if (mgrRole) { const I: number[] = D.mgrIdx; PE = I.map((i) => D.PE[i]); GA = I.map((i) => D.GA[i]); const c2: Record<string, any[]> = {}; Object.keys(CIE).forEach((k) => { c2[k] = I.map((i) => D.CIE[k][i]); }); CIE = c2; }
  const segCounts = { mgr: PE.length, emp: PE.reduce((a, r) => a + r[2][1], 0) };
  const BASE = E ? PE : PM;
  const COLS = isCi ? ['Check-ins'] : ['Top-down review', 'Self', 'Upward', 'Peer', 'Stakeholder'];
  const ROWS: any[] = isCi ? BASE.map((r, i) => [r[0], r[1], (E ? CIE : CIM)[cm][i]]).filter((r) => r[2]) : BASE;
  const anyLate = (r: any[]) => r.slice(2).some(late);
  const lateMgrs = ROWS.filter(anyLate).filter((r) => !st.rem[r[0]]);
  const sumCol = (j: number) => ROWS.reduce((a, r) => r[j] ? [a[0] + r[j][0], a[1] + r[j][1]] : a, [0, 0]);
  const pendAll = COLS.map((_, k) => k + 2).reduce((a, j) => { const t = sumCol(j); return a + t[1] - t[0]; }, 0);
  const remember = (names: string[], label: string, what: string) => { set((s) => { const r2 = { ...s.rem }; names.forEach((n) => { r2[n] = label; }); return { rem: r2 }; }); remindPerf2(names, label, what).catch(() => undefined); };

  // ---------- method tables (Progress and check-ins)
  const PMK: string | null = (tab === 'prog' && Q4) ? st.pmeth : null;
  const MC = { t: (val: any, o?: any) => ({ isText: true, v: String(val), fw: 400, fg: INK, ...(o || {}) }), bar: (a: number, b: number) => { const p = b ? Math.round(a / b * 100) : 0; return { isBar: true, v: p + '%', p: p + '%', bc: p >= 90 ? 'var(--p-green)' : (p >= 60 ? 'var(--accent)' : 'var(--p-orange)') }; },
    pill: (val: string, kind: string) => ({ isPill: true, v: val, tone: TONE[kind === 'ok' ? 'ok' : (kind === 'warn' ? 'warn' : 'mute')], dot: true }),
    btn: (val: string, act: () => void) => ({ isBtn: true, v: val, act, right: true }), none: () => ({ isText: true, v: '', fw: 400, fg: INK }) };
  const remindBtn = (n: string, what: string) => MC.btn(st.rem[n] ? 'Reminded' : 'Remind', () => { remember([n], 'Today', what); T('Reminder about ' + what + ' sent to ' + n.split(' ')[0]); });
  let mt: any = null;
  if (GRN) { const lv = st.seg, J: Record<string, number> = { td: 2, self: 3, up: 4, peer: 5, sh: 6 }, key: string = isCi ? 'ci' : (PMK || 'all');
    const ROSTER: Record<string, string[]> = D.roster;
    const hsh = (x: string) => { let h = 0; for (let i = 0; i < x.length; i++) h = (h * 31 + x.charCodeAt(i)) % 9973; return h; };
    const scr = (n: string, k: string) => 2.6 + (hsh(n + k) % 22) / 10, show = (val: number) => val.toFixed(1);
    const pair = (mi: number, k: string) => k === 'ci' ? CIE[cm][mi] : (k === 'goal' ? GA[mi] : PE[mi][J[k]]);
    const ORD = ['td', 'self', 'goal', 'up', 'peer', 'sh', 'ci'];
    const emp = (mi: number, i: number, k: string): { a: number; b: number } | null => { const n = (ROSTER[PE[mi][0]] || []).length, x = pair(mi, k); if (!x || !n) return null; const rank = (i + ORD.indexOf(k) * 2) % n;
      if (k === 'peer') { const base = Math.floor(x[0] / n), ex = x[0] % n; return { b: 3, a: base + (rank < ex ? 1 : 0) }; }
      if (k === 'sh') { const m = x[1] / 2; if (i >= m) return null; const base = Math.floor(x[0] / m), ex = x[0] % m; return { b: 2, a: base + (i < ex ? 1 : 0) }; }
      return { b: 1, a: rank < x[0] ? 1 : 0 }; };
    const got = (n: string, k: string) => hsh(n + k + 'r') % 4 !== 0;
    const avg = (mi: number, k: string) => { const L = (ROSTER[PE[mi][0]] || []).filter((n, i) => (k === 'peer' || k === 'sh') ? (emp(mi, i, k) && got(n, k)) : (emp(mi, i, k) && emp(mi, i, k)!.a)); return L.length ? L.reduce((x, n) => x + scr(n, k), 0) / L.length : null; };
    const heat = (x: any) => { if (!x) return MC.t('Not on', { fg: INK4 }); const p = x[1] ? Math.round(x[0] / x[1] * 100) : 0; return { isPill: true, v: x[0] + ' / ' + x[1], tone: TONE[p >= 90 ? 'ok' : (p >= 60 ? 'info' : (p >= 30 ? 'warn' : 'low'))], dot: false }; };
    const barN = (x: number[]) => ({ ...MC.bar(x[0], x[1]), v: x[0] + ' of ' + x[1] }), pend = (x: number[]) => MC.t(x[1] - x[0], { fw: 500, fg: x[1] - x[0] ? 'var(--warn)' : INK3 });
    const avgC = (val: number | null) => MC.t(val == null ? '—' : show(val), { fw: val == null ? 400 : 500, fg: val == null ? INK4 : INK });
    const KS = key === 'all' ? ['td', 'self', 'goal', 'up', 'peer', 'sh'] : [key];
    const mIdx = PE.map((_r, i) => i).filter((i) => (st.fDept === 'All departments' || PE[i][1] === st.fDept) && (st.fMgr === 'All managers' || PE[i][0] === st.fMgr));
    const mPend = (mi: number) => KS.some((k) => { const x = pair(mi, k); return x && x[0] < x[1]; }), mHas = (mi: number) => KS.some((k) => pair(mi, k));
    const stOk = (p: boolean) => st.fSt === 'All statuses' || (st.fSt === 'All in' ? !p : p);
    const upd = (n: string, done: number) => MC.t(done ? (2 + hsh(n) % 5) + ' ' + (isCi ? cmName.slice(0, 3) : 'Dec') : '—', { fg: INK3 });
    const WHAT: Record<string, string> = { td: 'reviews', self: 'self-assessments', goal: 'goals', up: 'upward feedback', peer: 'peer reviews', sh: 'stakeholder feedback', ci: 'check-ins', all: 'pending feedback' };
    const dash = () => MC.t('—', { fg: INK4 });
    let cols: string[][], grid: string, rows: any[] = [], total: any[];
    if (lv === 'mgr') { const L = mIdx.filter((mi) => mHas(mi) && stOk(mPend(mi)) && (!st.q || PE[mi][0].toLowerCase().indexOf(st.q.toLowerCase()) >= 0));
      if (key !== 'all') L.sort((a2, b2) => (pair(b2, key)[1] - pair(b2, key)[0]) - (pair(a2, key)[1] - pair(a2, key)[0]));
      const sum = (k: string) => L.reduce((x, mi) => { const p = pair(mi, k); return p ? [x[0] + p[0], x[1] + p[1]] : x; }, [0, 0]);
      const rb = (mi: number) => mPend(mi) ? remindBtn(PE[mi][0], WHAT[key]) : MC.none(), nm = (mi: number) => [MC.t(PE[mi][0], { fw: 500, name: true }), MC.t(PE[mi][1], { fg: INK2 })];
      if (key === 'all') { cols = [['Manager'], ['Department'], ['Top-down'], ['Self'], ['Goals'], ['Upward'], ['Peer'], ['Stakeholder'], ['Avg score'], ['', 'right']]; grid = '1.5fr 1.2fr 1fr 1fr 1fr 1fr 1fr 1fr 0.8fr 92px';
        rows = L.map((mi) => [...nm(mi), ...KS.map((k) => heat(pair(mi, k))), avgC(avg(mi, 'td')), rb(mi)]); total = ['Total', '', ...KS.map((k) => { const t = sum(k); return t[0] + ' / ' + t[1]; }), '', '']; }
      else if (key === 'up') { cols = [['Manager'], ['Department'], ['Answered'], ['Pending'], ['Results'], ['Score'], ['', 'right']]; grid = '1.5fr 1.2fr 1.8fr 0.7fr 1.3fr 0.7fr 92px';
        rows = L.map((mi) => { const x = pair(mi, key), vis = x[1] >= 3 && x[0] >= 3; return [...nm(mi), barN(x), pend(x), x[1] < 3 ? MC.pill('Combined with department', '') : (vis ? MC.pill('Visible', 'ok') : MC.pill((3 - x[0]) + ' more needed', 'warn')), avgC(vis ? scr(PE[mi][0], 'up') : null), rb(mi)]; });
        const t = sum(key); total = ['Total', '', t[0] + ' of ' + t[1], t[1] - t[0], '', '', '']; }
      else { const lab = ({ td: ['Submitted', 'Avg score'], self: ['In', 'Avg self score'], goal: ['Agreed', 'Avg goals each'], peer: ['Given', 'Avg score received'], sh: ['Given', 'Avg score received'], ci: ['Done', 'Avg score'] } as Record<string, string[]>)[key];
        cols = [[key === 'td' || key === 'ci' ? 'Manager' : 'Team of'], ['Department'], [lab[0]], ['Pending'], [lab[1]], ['', 'right']]; grid = '1.5fr 1.2fr 1.8fr 0.7fr 1fr 92px';
        rows = L.map((mi) => { const x = pair(mi, key); const last = key === 'goal' ? MC.t((3 + (hsh(PE[mi][0]) % 12) / 10).toFixed(1)) : avgC(avg(mi, key === 'ci' ? 'ci' : key)); return [...nm(mi), barN(x), pend(x), last, rb(mi)]; });
        const t = sum(key); total = ['Total', '', t[0] + ' of ' + t[1], t[1] - t[0], '', '']; } }
    else { const pill = (ok: any, y: string, n?: string) => ok ? MC.pill(y, 'ok') : MC.pill(n || 'Pending', 'warn');
      const score = (n: string, k: string) => MC.t(show(scr(n, k)), { fw: 500 });
      const cell = (mi: number, i: number, n: string, k: string) => { const e = emp(mi, i, k); if (!e) return MC.t('Not on', { fg: INK4 });
        if (k === 'td' || k === 'self' || k === 'ci') return e.a ? score(n, k) : MC.pill('Pending', 'warn'); if (k === 'goal') return e.a ? MC.t((3 + hsh(n) % 3) + ' goals') : MC.pill('Pending', 'warn'); if (k === 'up') return pill(e.a, 'Given');
        return got(n, k) ? score(n, k) : MC.pill('Pending', 'warn'); };
      const ePend = (mi: number, i: number) => KS.some((k) => { const e = emp(mi, i, k); return e && e.a < e.b; });
      const allNames = (f: (r: any[]) => boolean) => ([] as string[]).concat(...PE.filter(f).map((r) => ROSTER[r[0]] || []));
      if (key === 'all') { cols = [['Employee'], ['Top-down'], ['Self'], ['Goals'], ['Upward'], ['Peer'], ['Stakeholder']]; grid = '1.8fr 1fr 1fr 1fr 1fr 1fr 1fr'; }
      else if (key === 'peer' || key === 'sh') { cols = [['Employee'], ['Asked'], ['Given'], ['Pending'], ['Score received'], ['', 'right']]; grid = '1.8fr 0.7fr 1.8fr 0.7fr 1fr 92px'; }
      else if (key === 'up') { cols = [['Employee'], ['About'], ['Status'], ['Updated'], ['', 'right']]; grid = '1.8fr 1.4fr 1fr 1fr 92px'; }
      else { cols = [['Employee'], ['Status'], [key === 'goal' ? 'Goals' : 'Score'], ['Updated'], ['', 'right']]; grid = '1.8fr 1fr 1fr 1fr 92px'; }
      let count = 0, first = true;
      mIdx.forEach((mi) => { const m = PE[mi][0], team = (ROSTER[m] || []).map((n, i) => [n, i] as [string, number]).filter(([n, i]) => KS.some((k) => emp(mi, i, k)) && stOk(ePend(mi, i)) && (!st.q || (n + ' ' + m).toLowerCase().indexOf(st.q.toLowerCase()) >= 0));
        if (!team.length) return; const op = st.q ? true : (st.eg && st.eg[m] !== undefined ? st.eg[m] : first); first = false; count += team.length;
        rows.push({ group: m + '’s team', n: team.length, open: op, tog: () => set((s) => ({ eg: { ...(s.eg || {}), [m]: !op } })) }); if (!op) return;
        team.forEach(([n, i]) => { const e = emp(mi, i, key === 'all' ? 'td' : key)!, nmc = { isName: true, v: n, act: () => { const f: Record<string, any> = {}; ['td', 'self', 'peer', 'sh'].forEach((k) => { const x = emp(mi, i, k); if (x) f[k] = { done: (k === 'peer' || k === 'sh') ? got(n, k) : !!x.a, s: scr(n, k) }; }); set({ det: { n, m, d: PE[mi][1], f }, dm: 5, dk: key === 'all' || !f[key] ? 'td' : key }); } };
          if (key === 'all') rows.push([nmc, ...KS.map((k) => cell(mi, i, n, k))]);
          else if (key === 'peer' || key === 'sh') { const o = st.gOpen === n; rows.push([nmc, { isLink: true, v: String(e.b), open: o, act: () => set({ gOpen: o ? null : n }) }, barN([e.a, e.b]), pend([e.a, e.b]), got(n, key) ? score(n, key) : dash(), e.a < e.b ? remindBtn(n, WHAT[key]) : MC.none()]);
            if (o) { const pool = allNames((r) => key === 'peer' ? r[1] === PE[mi][1] : r[1] !== PE[mi][1]).filter((x) => x !== n), of: string[] = []; for (let q = 0; of.length < Math.min(e.b, pool.length) && q < pool.length * 4; q++) { const c2 = pool[(hsh(n) + q * 3) % pool.length]; if (of.indexOf(c2) < 0) of.push(c2); }
              rows.push({ detail: of.map((n2, q) => ({ n: n2, s: q < e.a ? 'Given' : 'Pending', tone: TONE[q < e.a ? 'ok' : 'warn'] })) }); } }
          else if (key === 'up') rows.push([nmc, MC.t(m, { fg: INK2 }), pill(e.a, 'Given'), upd(n, e.a), e.a ? MC.none() : remindBtn(n, WHAT[key])]);
          else rows.push([nmc, pill(e.a, key === 'td' ? 'Reviewed' : (key === 'self' ? 'Submitted' : (key === 'goal' ? 'Agreed' : 'Done'))), key === 'goal' ? (e.a ? MC.t(3 + hsh(n) % 3) : dash()) : (e.a ? score(n, key) : dash()), upd(n, e.a), e.a ? MC.none() : remindBtn(key === 'td' || key === 'ci' ? m : n, WHAT[key])]); }); });
      const mine = ROSTER[ME] || []; if (mgrRole && rows.some((r) => Array.isArray(r) && mine.indexOf(r[0].v) >= 0)) { cols.push(['', 'right']); grid += ' 104px'; rows.forEach((r) => { if (Array.isArray(r)) r.push(mine.indexOf(r[0].v) >= 0 ? MC.btn(kpiT(r[0].v), kpiAct(r[0].v)) : MC.none()); }); }
      total = [count + (count === 1 ? ' person' : ' people'), ...cols.slice(1).map(() => '')]; }
    mt = { grid, cols: cols.map((c) => ({ t: c[0], right: c[1] === 'right' })), total: total.map((x) => String(x)),
      rows: rows.map((cs) => Array.isArray(cs) ? { isRow: true, cells: cs } : (cs.detail ? { isDetail: true, items: cs.detail } : { isGroup: true, g: cs.group, gn: cs.n + (cs.n === 1 ? ' person' : ' people'), open: cs.open, tog: cs.tog })) }; }

  // ---------- tiles
  const tile = (l: string, val: string, s?: string, p?: number | null, good?: boolean) => ({ l, v: val, s: s || '', sc: good ? 'var(--ok)' : INK3, hasBar: p != null, p: p != null ? p + '%' : '0%', key: '' });
  let tiles: any[], note = '';
  if (Q4) { const mtl = (l: string, j: number, key: string) => { const t = sumCol(j), p = t[1] ? Math.round(t[0] / t[1] * 100) : 0; return { ...tile(l, t[0] + ' / ' + t[1], t[1] - t[0] ? (t[1] - t[0]) + ' pending' : 'All in', p, !(t[1] - t[0])), key }; };
    tiles = [mtl('Top-down reviews', 2, 'td'), mtl('Self-assessments', 3, 'self'), { ...(() => { const g = GA.reduce((x, p) => p ? [x[0] + p[0], x[1] + p[1]] : x, [0, 0]); return tile('Goals agreed', g[0] + ' / ' + g[1], g[1] - g[0] ? (g[1] - g[0]) + ' pending' : 'All in', g[1] ? Math.round(g[0] / g[1] * 100) : 0, !(g[1] - g[0])); })(), key: 'goal' }, mtl('Upward feedback', 4, 'up'), mtl('Peer reviews', 5, 'peer'), mtl('Stakeholder feedback', 6, 'sh')];
    note = mgrRole ? '' : E ? D.notes.prog : D.notes.progMgr; }
  else { const Q = D.q3[E ? 'emp' : 'mgr'] as any[]; tiles = Q.map(([l, val, s, p, sc]) => tile(l, val, s, p, sc === '#1F6B3A')); }
  if (isCi) { const t = sumCol(2), p = t[1] ? Math.round(t[0] / t[1] * 100) : 0; tiles = [tile(cmName + ' check-ins', t[0] + ' / ' + t[1], t[1] - t[0] ? (t[1] - t[0]) + ' pending' : 'All in', p, !(t[1] - t[0]))]; note = mgrRole ? '' : E ? D.notes.ci : ''; }
  tiles = tiles.map((k) => { const can = !!k.key && tab === 'prog' && Q4, on = can && st.pmeth === k.key; return { ...k, on, can, pick: () => set({ pmeth: on ? null : k.key }) }; });

  // ---------- filters
  const RES: any[] = D.results[E ? 'emp' : 'mgr'];
  const depts = Array.from(new Set<string>([...(E ? D.deptsEmp : D.deptsMgr), ...(!Q4 && !isCi ? RES.map((r) => r[0]) : [])]));
  const mgrOpts = ['All managers', ...(E ? PE : PM).map((r) => r[0])];
  const MOPT: [string, string | null][] = [['All methods', null], ['Top-down reviews', 'td'], ['Self-assessments', 'self'], ['Goals agreed', 'goal'], ['Upward feedback', 'up'], ['Peer reviews', 'peer'], ['Stakeholder feedback', 'sh']];
  const curM = (MOPT.find((m) => m[1] === (st.pmeth || null)) || MOPT[0])[0];
  const filters = ([Q4 && tab === 'prog' ? ['meth', curM, MOPT.map((m) => m[0]), (t: string) => set({ pmeth: MOPT.find((m) => m[0] === t)![1] })] : null, mgrRole ? null : ['dept', st.fDept, depts, (t: string) => set({ fDept: t })], (Q4 || isCi) ? ['mgr', st.fMgr, mgrOpts, (t: string) => set({ fMgr: t })] : null, Q4 || isCi ? ['st', st.fSt, ['All statuses', 'Something pending', 'All in'], (t: string) => set({ fSt: t })] : null].filter(Boolean) as [string, string, string[], (t: string) => void][])
    .map(([id, cur, opts, pick]) => ({ id, cur, opts, pick }));

  // ---------- results (Q3)
  const openP = (n: string, d: string, m: string, s: number) => () => set({ panel: { n, d, m, s } });
  const q = (st.q as string).toLowerCase();
  const sign = (t: string) => t[0] === '+' ? 'var(--ok)' : (t[0] === '-' ? 'var(--warn)' : INK3);
  const deptsV = RES.filter(([n]) => st.fDept === 'All departments' || n === st.fDept).filter(([n, , , , , ppl]) => !q || ppl.some(([pn, pm]: string[]) => (pn + pm).toLowerCase().indexOf(q) >= 0) || n.toLowerCase().indexOf(q) >= 0)
    .map(([n, p, s, t, g, ppl]) => { const o = st.dept === n || (!!st.q && st.dept === null); return { n, p: String(p), s, t, tc: sign(t), g, open: o, tog: () => set({ dept: o ? '__none' : n }),
      people: ppl.filter(([pn, pm]: string[]) => !q || (pn + pm).toLowerCase().indexOf(q) >= 0).map(([pn, pm, ps, pg]: any[]) => ({ n: pn, m: pm, s: ps.toFixed(1), t: ps >= 4 ? '+0.2' : '0.0', g: pg, open: openP(pn, n, pm, ps) })) }; });
  const maxBin = Math.max(1, ...D.bins.map((b: any[]) => b[1]));
  const bins = D.bins.map(([l, n]: [string, number]) => ({ l, n: String(n), h: Math.round(n / maxBin * 100) + 'px' }));
  const cAvg = Number(D.companyAvg);
  const raters = D.raters.map(([n, val]: [string, number]) => { const dlt = val - cAvg, far = Math.abs(dlt) >= 0.4; return { n, v: val.toFixed(1), x: Math.max(4, Math.min(96, 50 + dlt * 50)) + '%', c: far ? 'var(--p-orange)' : 'var(--accent)', tc: far ? 'var(--warn)' : 'var(--accent-ink)', tag: dlt >= 0.4 ? 'Rates high' : (dlt <= -0.4 ? 'Rates low' : '') }; });
  const attn = E ? (D.attn as any[]).map((a) => ({ n: a.n, d: a.d, at: a.at, act: () => T(a.toast) })) : [];
  const trendV: any[] = D.trend[E ? 'emp' : 'mgr'];
  const trend = trendV.map(([l, val], i) => ({ l, v: val.toFixed(1), h: Math.round(val / 5 * 70) + 'px', c: i === trendV.length - 1 ? 'var(--accent)' : 'var(--accent-line)' }));

  // ---------- 9-box (Q3)
  const BX: Record<string, any[]> = D.box[E ? 'emp' : 'mgr'];
  const BOXTONE: Record<string, [string, string]> = { HH: ['var(--ok-bg)', 'var(--ok)'], HM: ['var(--ok-bg)', 'var(--ok)'], MH: ['var(--ok-bg)', 'var(--ok)'], ML: ['var(--warn-bg)', 'var(--warn)'], LL: ['var(--warn-bg)', 'var(--warn)'] };
  const order = ['HL', 'HM', 'HH', 'ML', 'MM', 'MH', 'LL', 'LM', 'LH'];
  const cells = order.map((k) => { const [l, , , mv, ppl] = BX[k], o = st.cell === k, tn = BOXTONE[k] || ['var(--surface-2)', INK2]; return { k, l, n: String(ppl.length), mv, lc: tn[1], bg: tn[0], on: o, pick: () => set({ cell: k }) }; });
  const sb = BX[st.cell], LV: Record<string, string> = { H: 'High', M: 'Medium', L: 'Low' };
  const sel = { l: sb[0], sub: LV[st.cell[0]] + ' potential · ' + LV[st.cell[1]].toLowerCase() + ' performance', people: sb[4].map(([n, d, s]: [string, string, number]) => ({ n, d, s: s.toFixed(1), open: openP(n, d, '', s) })) };
  const boxNote = D.boxNote[E ? 'emp' : 'mgr'];

  // ---------- upward
  const QN: string[] = D.upQ;
  const mgrs = (D.upward as any[]).filter(([n]) => !q || n.toLowerCase().indexOf(q) >= 0).map(([n, d, resp, s, t, qs]) => { const ok = s != null, o = st.mgr === n && ok; let low = '—'; if (ok) { const mi = qs.indexOf(Math.min(...qs)); low = QN[mi]; }
    return { n, dept: d.split(' · ')[0], team: d.split(' · ')[1].split(' ')[0], resp, ok, s: ok ? s.toFixed(1) + ' / 5' : 'Hidden, too few', t: ok ? t : '', tc: sign(t), low, open: o,
      tog: () => { if (ok) set({ mgr: o ? null : n }); else T(D.upHidden[n] || 'Too few answers, so the results are combined into the department’s'); }, qs: ok ? QN.map((qq, j) => ({ t: qq, v: qs[j].toFixed(1), p: (qs[j] / 5 * 100) + '%' })) : [] }; });

  // ---------- panel
  let pp: any = null;
  if (st.panel) { const P0 = st.panel, s3 = P0.s, h = [Math.max(1, s3 - 0.3), Math.max(1, s3 - 0.1), s3];
    pp = { n: P0.n, d: P0.d + (P0.m ? ' · reports to ' + P0.m : ''), hist: ['Q1', 'Q2', 'Q3'].map((l, i) => ({ l, v: h[i].toFixed(1), h: Math.round(h[i] / 5 * 80) + 'px', c: i === 2 ? 'var(--accent)' : 'var(--accent-line)' })),
      rows: [{ l: 'Q3 score', v: s3.toFixed(1) + ' / 5 · KPIs and goals' }, { l: 'Potential', v: (s3 >= 4 ? 'High' : (s3 >= 3 ? 'Medium' : 'Low')) + ' · HR and leadership only' }, { l: 'Manager’s summary', v: s3 >= 4 ? 'Consistently ahead of target. Ready for a stretch project next quarter.' : (s3 >= 3 ? 'Steady quarter. Focus on finishing goals on time.' : 'Fell short on core KPIs. Agreed a 60-day plan with weekly check-ins.') }, { l: 'Acknowledged', v: (D.disagreed || []).includes(P0.n) ? 'Disagreed · with HR' : 'Yes, 6 Oct' }] }; }

  // ---------- one person's review
  let dp: any = null;
  if (st.det) { const D0 = st.det, k: string = D0.f[st.dk] ? st.dk : 'td', Fk = D0.f[k], pm: number = st.dm == null ? 5 : st.dm;
    const h2 = (x: string) => { let h = 0; for (let i = 0; i < x.length; i++) h = (h * 31 + x.charCodeAt(i)) % 9973; return h; };
    const M6 = ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], ML = ['July', 'August', 'September', 'October', 'November', 'December'], sg = h2(D0.n + k) % 2 ? 1 : -1;
    const val = (i: number) => i === 5 ? (Fk.done ? Fk.s : null) : Math.max(1, Math.min(5, Math.round((Fk.s + [-0.4, -0.3, -0.1, -0.2, 0.1][i] * sg) * 10) / 10));
    const KN2: Record<string, string> = { td: 'Top-down', self: 'Self-assessment', peer: 'Peer', sh: 'Stakeholder' }, vv = val(pm), ok = vv != null, prev = pm > 0 ? val(pm - 1) : null, dl = ok && prev != null ? Math.round((vv! - prev) * 10) / 10 : null;
    const PAR = ['Quality of work', 'Delivery on time', 'Process improvements', 'Ownership'], QS: Record<string, string[]> = { sh: ['Easy to work with', 'Delivers what was agreed', 'Communicates early'], peer: ['Collaboration', 'Reliability', 'Shares knowledge'] };
    const CM: Record<string, string[]> = { td: ['Consistently on target this month; keep documenting what works so the team can reuse it.', 'Two misses early in the month, recovered well. Plan the week before it starts.', 'Ran one improvement end to end. Next step is bringing others along.', 'Owns problems until they are closed.'], self: ['Happy with the quality most weeks.', 'One deadline slipped by two days.', 'I improved one process end to end.', 'I want more ownership of planning.'], sh: ['Easy to plan with.', 'Flags delays early, which helps us.'], peer: ['Shares what works without being asked.', 'Covered for me during a busy week.', 'Could loop others in sooner.'] };
    const WHO: Record<string, string[]> = { sh: D.shWho, peer: ['A peer', 'A peer'] };
    const vr = (j: number) => Math.max(1, Math.min(5, Math.round((vv! + ((h2(D0.n + k + j + pm) % 5) - 2) * 0.25) * 2) / 2));
    const rows = !ok ? [] : (k === 'td' || k === 'self' ? PAR.map((t, j) => ({ t, s: vr(j).toFixed(1), cs: [{ t: CM[k][j], who: '' }] })) : QS[k].map((t, j) => ({ t, s: vr(j).toFixed(1), cs: WHO[k].map((w, z) => ({ who: w, t: CM[k][(j + z) % CM[k].length] })) })));
    dp = { canKpi: mgrRole && D0.m === ME, kpiT: kpiT(D0.n), kpiAct: kpiAct(D0.n), n: D0.n, d: D0.d + (k === 'td' && D0.m ? ' · reviewed by ' + D0.m : (k === 'self' ? ' · their own rating' : '')),
      mkeys: Object.keys(KN2).filter((x) => D0.f[x]), mlabels: KN2, mk: k, pickM: (x: string) => set({ dk: x }),
      hist: M6.map((t, i) => { const x = val(i), on = i === pm; return { l: t, al: ML[i] + ' feedback', v: x != null ? x.toFixed(1) : '—', h: x != null ? Math.round(x / 5 * 70) + 'px' : '6px', on, none: x == null, pick: () => set({ dm: i }) }; }),
      hasSum: k === 'td', sum: ok ? (vv! >= 4 ? 'Strong month. Keep the momentum and help newer people on the team pick up your process.' : (vv! >= 3 ? 'Steady month with a couple of slips. Focus on planning the week before it starts.' : 'A tough month. Agreed a weekly check-in until the numbers recover.')) : 'No summary written for this review yet.', ok,
      ov: ok ? vv!.toFixed(1) : '—', ovSub: !ok ? 'Not in yet.' : (k === 'td' || k === 'self' ? 'Averaged across 4 parameters.' : (k === 'peer' ? 'From peers on the same template.' : 'From 2 people in other teams.')),
      delta: dl == null ? '' : (dl === 0 ? 'Same as ' + M6[pm - 1] : (dl > 0 ? '↑ ' : '↓ ') + Math.abs(dl).toFixed(1) + ' vs ' + M6[pm - 1]), dc: dl != null && dl > 0 ? 'var(--ok)' : (dl != null && dl < 0 ? 'var(--bad)' : INK3),
      colL: k === 'td' || k === 'self' ? 'Parameter' : 'Question', rows, st: ok ? 'Reviewed' : 'Pending', when: ML[pm] + ' 2026' + (ok ? '' : ' · not in yet') }; }
  const myOn = mgrRole && st.fMgr === ME && st.seg === 'emp';
  const suwiN = PMK && PMK !== 'goal' ? (() => { const t = sumCol(({ td: 2, self: 3, up: 4, peer: 5, sh: 6 } as Record<string, number>)[PMK]); return t[1] - t[0]; })() : (PMK === 'goal' ? 2 : pendAll);
  return { dp, detBack: () => set({ det: null }), role: st.role as string, pickRole, isMgrRole: mgrRole, myOn, myTeam: () => set(myOn ? { fMgr: 'All managers' } : { fMgr: ME, seg: 'emp', eg: { [ME]: true } }),
    mt, cyc: st.cyc as string, cycles: C, pickCyc, seg: st.seg as string, segCounts, pickSeg: (k: string) => set({ seg: k, dept: null }), tabKeys: TB.map(([k]) => k), tabLabels: Object.fromEntries(TB) as Record<string, string>, tab, pickTab: (k: string) => set({ tab: k }),
    tiles, note, filters, q: st.q as string, setQ: (val: string) => set({ q: val }), hasSuwi: lateMgrs.length > 0, suwiT: 'Ask Suwi to follow up on ' + suwiN + ' pending',
    suwi: () => { remember(lateMgrs.map((r) => r[0]), 'Today, by Suwi', 'pending feedback'); T('Suwi is messaging ' + lateMgrs.length + ' managers and will tell you who’s still pending tomorrow'); },
    isRes: tab === 'res', bins, raters, companyAvg: D.companyAvg as string, attn, depts: deptsV, trend,
    isBox: tab === 'box', cells, sel, boxNote: boxNote as string, isUp: tab === 'up', mgrs,
    pp, closePanel: () => set({ panel: null }), openFull: () => { const P0 = st.panel; if (!P0) return; set({ panel: null, det: { n: P0.n, m: P0.m || '', d: P0.d, f: { td: { done: true, s: P0.s }, self: { done: true, s: Math.min(5, P0.s + 0.3) }, peer: { done: true, s: Math.max(1, P0.s - 0.2) } } }, dm: 5, dk: 'td' }); },
    showLead: !Q4, hasLead: !!st.lead, openLead: () => set({ lead: true }), closeLead: () => set({ lead: false }), lead: D.lead, dl: () => T('Downloads the summary as a PDF'),
    tileCols: Q4 || isCi ? 3 : 4, isCi, ciMon: cm, ciOpts: MONS.slice().reverse().map(([k, t]) => ({ k, t: t + ' 2026' + (k === 'dec' ? ' — current' : '') })), pickCi: (k: string) => set({ ciMon: k }) };
}

// —— Pieces, in the dashboard's shapes ————————————————————————————————————————

const rowBtn: CSSProperties = { border: 'none', background: 'none', width: '100%', textAlign: 'left', cursor: 'pointer', font: 'inherit' };
const nameBtn: CSSProperties = { border: 'none', background: 'none', padding: 0, cursor: 'pointer', font: 'inherit', ...cellName, color: 'var(--accent-ink)', textAlign: 'left', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const groupRow: CSSProperties = { ...rowBtn, display: 'flex', alignItems: 'center', gap: 8, padding: '9px 12px', marginTop: 6, borderRadius: 12, background: 'var(--surface-2)', fontSize: 13, color: 'var(--ink)' };
const totalRow: CSSProperties = { borderBottom: 'none', borderTop: '1px solid var(--line-2)', fontWeight: 600 };

function Bar({ p, color = 'var(--accent)', h = 8, style }: { p: string; color?: string; h?: number; style?: CSSProperties }) {
  return <span style={{ display: 'flex', height: h, borderRadius: 99, background: 'var(--surface-2)', overflow: 'hidden', ...style }}><span style={{ width: p, background: color, borderRadius: 99 }} /></span>;
}
const Chevron = ({ open }: { open: boolean }) => <IconChevronDown size={15} stroke="var(--ink-3)" style={{ transform: open ? 'rotate(180deg)' : undefined, transition: 'transform .15s', justifySelf: 'end' }} />;
/** A column of small bars with the value above and the label below (score spread, cycles). */
function Bars({ items, height }: { items: { l: string; v: ReactNode; h: string; c?: string }[]; height: number }) {
  return (
    <div style={{ height, display: 'flex', alignItems: 'flex-end', gap: 14 }}>
      {items.map((b) => (
        <div key={b.l} style={{ flex: 1, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center', gap: 5 }}>
          <span style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--ink)', fontVariantNumeric: 'tabular-nums' }}>{b.v}</span>
          <span style={{ width: '100%', height: b.h, minHeight: 2, borderRadius: '8px 8px 0 0', background: b.c ?? 'var(--accent)' }} />
          <span style={cellSub}>{b.l}</span>
        </div>
      ))}
    </div>
  );
}

function ReviewsView({ v }: { v: ReturnType<typeof compute> }) {
  const { dp, pp, mt } = v;
  if (dp) return <PersonReview v={v} />;
  return (
    <div style={{ animation: 'fade .3s ease both', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageActions>
        {v.showLead && <button type="button" onClick={v.openLead} className={btnClass()} style={btn()}>Leadership summary</button>}
        <StatusTabs options={['hr', 'mgr']} active={v.role} onSelect={v.pickRole} labels={{ hr: 'HR Admin', mgr: 'Manager' }} />
      </PageActions>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <SelectBox value={v.cyc} onChange={v.pickCyc}>{Object.keys(v.cycles).map((k) => <option key={k} value={k}>{v.cycles[k]}</option>)}</SelectBox>
        {v.isCi && <SelectBox value={v.ciMon} onChange={v.pickCi}>{v.ciOpts.map((o) => <option key={o.k} value={o.k}>{o.t}</option>)}</SelectBox>}
        {v.isMgrRole && <button type="button" aria-pressed={v.myOn} onClick={v.myTeam} className={btnClass(v.myOn ? 'dark' : 'secondary')} style={btn(v.myOn ? 'dark' : 'secondary')}>My team</button>}
        <span style={{ flex: 1 }} />
        <StatusTabs options={v.tabKeys} active={v.tab} onSelect={v.pickTab} labels={v.tabLabels} />
      </div>

      <div style={{ ...TILES, gridTemplateColumns: `repeat(${v.tileCols}, minmax(0, 1fr))` }}>
        {v.tiles.map((k) => (
          <SummaryCard key={k.l} label={k.l} value={k.v} active={k.on} onClick={k.can ? k.pick : undefined}
            sub={<>{k.hasBar && <Bar p={k.p} h={6} style={{ margin: '8px 0 6px' }} />}<span style={{ color: k.sc }}>{k.s}</span></>} />
        ))}
      </div>
      {v.note && <div style={{ ...cardNote, marginTop: -6, padding: '0 4px' }}>{v.note}</div>}

      {mt && (
        <Card padded>
          <div style={{ ...toolbar, marginBottom: 12 }}>
            <StatusTabs options={['mgr', 'emp']} active={v.seg} onSelect={v.pickSeg} labels={{ mgr: 'Managers', emp: 'Employees' }} counts={v.segCounts} />
            <span style={{ flex: 1 }} />
            {v.hasSuwi && (
              <button type="button" onClick={v.suwi} className="ds-suwi-btn" style={{ ...btn(), paddingLeft: 8, border: '1px solid color-mix(in srgb, var(--suwi) 30%, var(--line))', background: 'linear-gradient(120deg, var(--surface), var(--suwi-soft))', color: 'var(--suwi-ink)' }}>
                <SuwiOrb size={22} />{v.suwiT}
              </button>
            )}
          </div>
          <div style={toolbar}>
            <SearchInput value={v.q} onChange={v.setQ} placeholder="Search name or manager" width={262} />
            {v.filters.map((f) => <SelectBox key={f.id} value={f.cur} onChange={f.pick}>{f.opts.map((o) => <option key={o} value={o}>{o}</option>)}</SelectBox>)}
          </div>
          <div style={TH(mt.grid)}>{mt.cols.map((h: any, i: number) => <div key={i} style={{ textAlign: h.right ? 'right' : undefined }}>{h.t}</div>)}</div>
          {mt.rows.map((r: any, ri: number) => r.isGroup ? (
            <button key={ri} type="button" onClick={r.tog} aria-expanded={r.open} style={groupRow}>
              <span style={{ display: 'inline-flex', transform: r.open ? 'rotate(90deg)' : undefined, transition: 'transform .15s' }}><IconChevronRight size={15} stroke="var(--ink-3)" /></span>
              <span style={{ fontWeight: 500 }}>{r.g}</span><span style={{ color: 'var(--ink-3)' }}>{r.gn}</span>
            </button>
          ) : r.isDetail ? (
            <div key={ri} style={{ padding: '10px 12px 14px', display: 'flex', flexWrap: 'wrap', gap: 8, borderBottom: '1px solid var(--line)' }}>
              {r.items.map((x: any) => <Pill key={x.n} label={`${x.n} · ${x.s}`} tone={x.tone} />)}
            </div>
          ) : (
            <div key={ri} className="dc-row" style={{ ...TR(mt.grid), minHeight: 52 }}>
              {r.cells.map((c: any, ci: number) => (
                <div key={ci} style={{ display: 'flex', alignItems: 'center', gap: 10, justifyContent: c.right ? 'flex-end' : undefined, minWidth: 0 }}>
                  {c.isText && <span style={{ fontWeight: c.fw, color: c.fg, ...(c.name ? { fontSize: 14 } : null), whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontVariantNumeric: 'tabular-nums' }}>{c.v}</span>}
                  {c.isBar && <><Bar p={c.p} color={c.bc} style={{ flex: 1 }} /><span style={{ width: 62, textAlign: 'right', fontWeight: 500, fontVariantNumeric: 'tabular-nums' }}>{c.v}</span></>}
                  {c.isPill && <Pill label={c.v} tone={c.tone} dot={c.dot} />}
                  {c.isName && <button type="button" onClick={c.act} style={nameBtn}>{c.v}</button>}
                  {c.isLink && <button type="button" onClick={c.act} aria-expanded={c.open} className={btnClass('ghost')} style={{ ...btn('ghost', 'sm'), padding: '0 8px' }}>{c.v}</button>}
                  {c.isBtn && <button type="button" onClick={c.act} className={btnClass()} style={btn('secondary', 'sm')}>{c.v}</button>}
                </div>
              ))}
            </div>
          ))}
          <div style={{ ...TR(mt.grid, true), ...totalRow }}>{mt.total.map((c: string, i: number) => <div key={i}>{c}</div>)}</div>
        </Card>
      )}

      {!mt && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <StatusTabs options={['mgr', 'emp']} active={v.seg} onSelect={v.pickSeg} labels={{ mgr: 'Managers', emp: 'Employees' }} counts={v.segCounts} />
          {v.filters.map((f) => <SelectBox key={f.id} value={f.cur} onChange={f.pick}>{f.opts.map((o) => <option key={o} value={o}>{o}</option>)}</SelectBox>)}
          <SearchInput value={v.q} onChange={v.setQ} placeholder="Search name or manager" width={240} />
        </div>
      )}

      {v.isRes && <>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 400px', gap: 16 }}>
          <Card padded>
            <h2 style={{ ...cardTitle, marginBottom: 12 }}>Score spread</h2>
            <Bars items={v.bins.map((b: any) => ({ l: b.l, v: b.n, h: b.h }))} height={140} />
          </Card>
          <Card padded>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 12 }}><h2 style={cardTitle}>How managers rate</h2><span style={cardNote}>company {v.companyAvg}</span></div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {v.raters.map((r: any) => (
                <div key={r.n} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ width: 124, fontSize: 13, color: 'var(--ink)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.n}</span>
                  <span style={{ flex: 1, height: 18, position: 'relative' }}><span style={{ position: 'absolute', left: 0, right: 0, top: 8, height: 2, background: 'var(--line)' }} /><span style={{ position: 'absolute', left: '50%', top: 2, width: 2, height: 14, background: 'var(--ink-4)' }} /><span style={{ position: 'absolute', left: r.x, top: 3, width: 12, height: 12, marginLeft: -6, borderRadius: '50%', background: r.c }} /></span>
                  <span style={{ width: 28, textAlign: 'right', fontSize: 13, fontWeight: 500, fontVariantNumeric: 'tabular-nums' }}>{r.v}</span>
                  <span style={{ width: 66, fontSize: 11.5, color: r.tc }}>{r.tag}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
        {v.attn.length > 0 && (
          <Card padded>
            <h2 style={{ ...cardTitle, marginBottom: 6 }}>Needs HR</h2>
            {v.attn.map((a, i) => (
              <div key={a.n} style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '10px 0', borderTop: i ? '1px solid var(--line)' : 'none' }}>
                <span style={{ ...cellName, width: 170, flexShrink: 0 }}>{a.n}</span><span style={{ flex: 1, fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5 }}>{a.d}</span>
                <button type="button" onClick={a.act} className={btnClass()} style={btn('secondary', 'sm')}>{a.at}</button>
              </div>
            ))}
          </Card>
        )}
        <Card padded>
          <div style={TH(DEPT_COLS)}><div>Department</div><div>People</div><div>Avg score</div><div>vs Q2</div><div>Goals met</div><div /></div>
          {v.depts.map((d, di) => (
            <div key={d.n}>
              <button type="button" onClick={d.tog} aria-expanded={d.open} className="dc-row" style={{ ...rowBtn, ...TR(DEPT_COLS, di === v.depts.length - 1 && !d.open), minHeight: 52 }}>
                <span style={cellName}>{d.n}</span><span>{d.p}</span><span style={{ fontWeight: 500 }}>{d.s}</span><span style={{ color: d.tc }}>{d.t}</span><span>{d.g}</span><Chevron open={d.open} />
              </button>
              {d.open && (
                <div style={{ background: 'var(--surface-2)', borderRadius: 12, margin: '6px 0', padding: '2px 0' }}>
                  {d.people.map((p: any, pi: number) => (
                    <button key={p.n} type="button" onClick={p.open} style={{ ...rowBtn, ...TR(DEPT_COLS, pi === d.people.length - 1), fontSize: 13 }}>
                      <span style={{ color: 'var(--accent-ink)', fontWeight: 500 }}>{p.n}</span><span style={{ color: 'var(--ink-2)' }}>{p.m}</span><span style={{ fontWeight: 500 }}>{p.s}</span><span style={{ color: 'var(--ink-2)' }}>{p.t}</span><span>{p.g}</span><span style={{ justifySelf: 'end', display: 'inline-flex' }}><IconChevronRight size={15} /></span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </Card>
        <Card padded style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
          <div style={{ width: 200, flexShrink: 0 }}><h2 style={cardTitle}>Over time</h2><div style={cardNote}>Average score by cycle</div></div>
          <div style={{ flex: 1 }}><Bars items={v.trend} height={100} /></div>
        </Card>
      </>}

      {v.isBox && <>
        <div style={{ ...cardNote, marginTop: -6, padding: '0 4px' }}>{v.boxNote}</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 380px', gap: 16, alignItems: 'start' }}>
          <Card padded>
            <div style={{ display: 'flex', gap: 10 }}>
              <div style={{ width: 20, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><span style={{ transform: 'rotate(-90deg)', whiteSpace: 'nowrap', ...cardNote }}>Potential →</span></div>
              <div style={{ flex: 1, display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
                {v.cells.map((c) => (
                  <button key={c.k} type="button" aria-pressed={c.on} onClick={c.pick} className="ds-tile"
                    style={{ font: 'inherit', cursor: 'pointer', height: 112, borderRadius: 16, border: c.on ? '1px solid var(--sel)' : '1px solid transparent', boxShadow: c.on ? '0 0 0 1px var(--sel)' : 'none', background: c.bg, padding: '12px 14px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', textAlign: 'left', color: 'var(--ink)' }}>
                    <span style={{ fontSize: 12.5, fontWeight: 500, color: c.lc }}>{c.l}</span>
                    <span style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}><span style={{ fontSize: 24, fontWeight: 400, letterSpacing: '-.02em', fontVariantNumeric: 'tabular-nums' }}>{c.n}</span><span style={cellSub}>{c.mv}</span></span>
                  </button>
                ))}
              </div>
            </div>
            <div style={{ paddingLeft: 30, marginTop: 8, display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, textAlign: 'center', ...cellSub }}><span>Low</span><span>Medium</span><span>High</span></div>
            <div style={{ paddingLeft: 30, marginTop: 6, textAlign: 'center', ...cardNote }}>Performance →</div>
          </Card>
          <Card padded>
            <h2 style={cardTitle}>{v.sel.l}</h2>
            <div style={{ ...cardNote, marginBottom: 12 }}>{v.sel.sub}</div>
            <div style={TH(BOX_COLS)}><div>Name</div><div>Department</div><div style={{ textAlign: 'right' }}>Score</div></div>
            {v.sel.people.length === 0 && <div style={{ ...cellMuted, padding: '16px 12px' }}>Nobody in this box.</div>}
            {v.sel.people.map((p: any, i: number) => (
              <button key={p.n} type="button" onClick={p.open} className="dc-row" style={{ ...rowBtn, ...TR(BOX_COLS, i === v.sel.people.length - 1) }}>
                <span style={{ color: 'var(--accent-ink)', fontWeight: 500, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.n}</span><span style={{ color: 'var(--ink-2)' }}>{p.d}</span><span style={{ fontWeight: 500, textAlign: 'right' }}>{p.s}</span>
              </button>
            ))}
          </Card>
        </div>
      </>}

      {v.isUp && (
        <Card padded>
          <div style={TH(UP_COLS)}><div>Manager</div><div>Department</div><div>Team</div><div>Answered</div><div>Score</div><div>vs Q2</div><div>Lowest on</div><div /></div>
          {v.mgrs.map((m, mi) => (
            <div key={m.n}>
              <button type="button" onClick={m.tog} aria-expanded={m.open} className="dc-row" style={{ ...rowBtn, ...TR(UP_COLS, mi === v.mgrs.length - 1 && !m.open), minHeight: 52 }}>
                <span style={cellName}>{m.n}</span><span style={{ color: 'var(--ink-2)' }}>{m.dept}</span><span>{m.team}</span><span>{m.resp}</span>
                <span style={{ fontWeight: m.ok ? 500 : 400, color: m.ok ? 'var(--ink)' : 'var(--ink-3)' }}>{m.s}</span><span style={{ color: m.tc }}>{m.t}</span><span style={{ color: 'var(--ink-2)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.low}</span>
                {m.ok ? <Chevron open={m.open} /> : <span />}
              </button>
              {m.open && (
                <div style={{ background: 'var(--surface-2)', borderRadius: 12, margin: '6px 0', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {m.qs.map((qq) => <div key={qq.t} style={{ display: 'flex', alignItems: 'center', gap: 12 }}><span style={{ flex: 1, fontSize: 13, color: 'var(--ink-2)' }}>{qq.t}</span><Bar p={qq.p} style={{ width: 180, background: 'var(--line)' }} /><span style={{ width: 32, textAlign: 'right', fontSize: 13, fontWeight: 500, fontVariantNumeric: 'tabular-nums' }}>{qq.v}</span></div>)}
                </div>
              )}
            </div>
          ))}
        </Card>
      )}

      {pp && (
        <DrawerShell width={460} onClose={v.closePanel} onEscape={v.closePanel} label={pp.n}>
          <DrawerHeader name={pp.n} subtitle={pp.d} onClose={v.closePanel} />
          <div style={{ padding: 20, flex: 1, display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div><div style={{ ...eyebrow, marginBottom: 10 }}>Score by cycle</div><Bars items={pp.hist} height={120} /></div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 1, background: 'var(--line)', border: '1px solid var(--line)', borderRadius: 16, overflow: 'hidden' }}>
              {pp.rows.map((r: any) => <div key={r.l} style={{ background: 'var(--surface)', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 3 }}><div style={{ fontSize: 11.5, color: 'var(--ink-3)', lineHeight: 1.5 }}>{r.l}</div><div style={{ fontSize: 14, fontWeight: 500, lineHeight: 1.5 }}>{r.v}</div></div>)}
            </div>
          </div>
          <div style={{ padding: '16px 20px', borderTop: '1px solid var(--line)', display: 'flex', justifyContent: 'flex-end', gap: 8, flexShrink: 0 }}>
            <button type="button" onClick={v.openFull} className={btnClass('primary')} style={btn('primary')}>Open full review</button>
          </div>
        </DrawerShell>
      )}

      {v.hasLead && (
        <Modal title={v.lead.title} subtitle={v.lead.sub} onClose={v.closeLead} width={760}
          footer={<><span style={{ flex: 1 }} /><button type="button" onClick={v.closeLead} className={btnClass()} style={btn()}>Close</button><button type="button" onClick={v.dl} className={btnClass('primary')} style={btn('primary')}>Download PDF</button></>}>
          <div style={{ ...TILES, gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12, marginBottom: 20 }}>
            {v.lead.k.map((k: any) => <div key={k.l} style={{ background: 'var(--surface-2)', borderRadius: 16, padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 4 }}><span style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>{k.l}</span><span style={{ fontSize: 24, fontWeight: 400, letterSpacing: '-.02em' }}>{k.v}</span><span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>{k.s}</span></div>)}
          </div>
          {v.lead.blocks.map((b: any) => (
            <div key={b.t} style={{ marginBottom: 16 }}>
              <div style={{ ...eyebrow, marginBottom: 4 }}>{b.t}</div>
              {b.items.map((x: any, i: number) => <div key={x.a} style={{ display: 'flex', gap: 12, fontSize: 13.5, padding: '10px 0', borderTop: i ? '1px solid var(--line)' : 'none' }}><span style={{ flex: 1, fontWeight: 500 }}>{x.a}</span><span style={{ color: 'var(--ink-2)' }}>{x.b}</span></div>)}
            </div>
          ))}
        </Modal>
      )}
    </div>
  );
}

const DEPT_COLS = '2fr 1fr 1fr 1fr 1fr 24px';
const BOX_COLS = '1.6fr 1.2fr 50px';
const UP_COLS = '1.6fr 1.2fr 0.7fr 1fr 1fr 0.8fr 1.8fr 24px';
const SCORE_COLS = '1fr 60px';

/** One person's review: the page head carries their name and the way back (set in PerfReviews). */
function PersonReview({ v }: { v: ReturnType<typeof compute> }) {
  const dp = v.dp;
  return (
    <div style={{ animation: 'fade .2s ease both', display: 'flex', flexDirection: 'column', gap: 16 }}>
      {dp.canKpi && <PageActions><button type="button" onClick={dp.kpiAct} className={btnClass()} style={btn()}>{dp.kpiT}</button></PageActions>}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <PersonAvatar name={dp.n} size={42} font={15} />
        <div style={{ flex: 1, minWidth: 0, fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5 }}>{dp.d}</div>
        <StatusTabs options={dp.mkeys} active={dp.mk} onSelect={dp.pickM} labels={dp.mlabels} />
      </div>

      <Card padded>
        <div style={{ ...eyebrow, marginBottom: 12 }}>Review history</div>
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', height: 128 }}>
          {dp.hist.map((b: any) => (
            <button key={b.l} type="button" aria-pressed={b.on} onClick={b.pick} aria-label={b.al} style={{ flex: 1, height: '100%', border: 'none', background: 'none', padding: 0, cursor: 'pointer', font: 'inherit', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center', gap: 7 }}>
              <span style={{ fontSize: 13, fontWeight: b.on ? 600 : 400, color: b.on ? 'var(--ink)' : 'var(--ink-3)', fontVariantNumeric: 'tabular-nums' }}>{b.v}</span>
              <span style={{ width: '100%', height: b.h, borderRadius: 10, boxSizing: 'border-box', background: b.none ? 'transparent' : (b.on ? 'var(--accent)' : 'var(--accent-soft)'), border: b.none ? '1px dashed var(--line-2)' : 'none' }} />
              <span style={{ fontSize: 12.5, fontWeight: b.on ? 600 : 400, color: b.on ? 'var(--accent-ink)' : 'var(--ink-3)' }}>{b.l}</span>
            </button>
          ))}
        </div>
      </Card>

      {dp.hasSum && <Card padded><div style={{ ...eyebrow, marginBottom: 8 }}>Manager’s summary</div><div style={{ fontSize: 14, lineHeight: 1.6, color: dp.ok ? 'var(--ink)' : 'var(--ink-3)' }}>{dp.sum}</div></Card>}

      <div style={{ display: 'grid', gridTemplateColumns: '300px minmax(0, 1fr)', gap: 16, alignItems: 'start' }}>
        <Card padded>
          <h2 style={cardTitle}>Overall</h2>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, margin: '10px 0 6px' }}><span style={{ fontSize: 40, fontWeight: 400, letterSpacing: '-.02em', lineHeight: 1.05, fontVariantNumeric: 'tabular-nums' }}>{dp.ov}</span><span style={{ fontSize: 14, color: 'var(--ink-3)' }}>/ 5.0</span></div>
          <div style={cardNote}>{dp.ovSub}</div>
          {dp.delta && <div style={{ fontSize: 13, fontWeight: 500, color: dp.dc, marginTop: 8 }}>{dp.delta}</div>}
        </Card>
        <Card padded>
          <h2 style={{ ...cardTitle, marginBottom: 12 }}>Scores and comments</h2>
          <div style={TH(SCORE_COLS)}><div>{dp.colL}</div><div style={{ textAlign: 'right' }}>Score</div></div>
          {dp.rows.map((r: any, i: number) => (
            <div key={r.t} style={{ padding: '12px', borderBottom: i === dp.rows.length - 1 ? 'none' : '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center' }}><span style={{ ...cellName, flex: 1 }}>{r.t}</span><span style={{ fontSize: 14, fontWeight: 500, fontVariantNumeric: 'tabular-nums' }}>{r.s}</span></div>
              {r.cs.map((c: any, ci: number) => <div key={ci} style={{ background: 'var(--surface-2)', borderRadius: 12, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 2 }}>{c.who && <span style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{c.who}</span>}<span style={{ fontSize: 13.5, lineHeight: 1.55, color: 'var(--ink-2)' }}>{c.t}</span></div>)}
            </div>
          ))}
          {dp.rows.length === 0 && <div style={{ ...cellMuted, padding: '16px 12px' }}>Nothing in yet for this month.</div>}
        </Card>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <Pill label={dp.st} tone={TONE[dp.ok ? 'ok' : 'warn']} />
        <span style={{ flex: 1, fontSize: 13, color: 'var(--ink-3)' }}>{dp.when}</span>
        <button type="button" onClick={v.detBack} className={btnClass()} style={btn()}>Close</button>
      </div>
    </div>
  );
}
