// Sowaka Demo (org `halcyon`): data for the new Performance pages (features.performanceV2).
// Run on the server from backend/ (needs MONGODB_URI): node --env-file=.env src/scripts/perf2-demo-seed.cjs [--apply|--undo|--json]
// Dry run by default (prints a summary); --apply writes perf2_templates + perf2_reports and turns the
// switch on; --undo removes both collections' rows for the org, its reminders and the switch.
// Built from the org's own people, reporting lines, December KPI assignments, KPI templates and its
// real May–October manager reviews (feedback_records). Numbers the org has no records for (Q4 progress,
// goals, potential, upward) are made up, deterministically, from a hash of the name.
const { MongoClient } = require('mongodb');
const ORG = 'halcyon', ME = 'Varun Malhotra', NO_GOALS = 'Sales';
const mode = process.argv.includes('--apply') ? 'apply' : process.argv.includes('--undo') ? 'undo' : 'dry';

const hsh = (x) => { let h = 7; for (let i = 0; i < x.length; i++) h = (h * 31 + x.charCodeAt(i)) % 1000003; return h; };
const fr = (x, a, b) => a + (hsh(x) % 1000) / 1000 * (b - a);
const r1 = (v) => Math.round(v * 10) / 10;
const avg = (L) => L.length ? L.reduce((a, b) => a + b, 0) / L.length : null;
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const sgn = (d) => d > 0.04 ? '+' + d.toFixed(1) : (d < -0.04 ? d.toFixed(1) : '0.0');

(async () => {
  const c = await MongoClient.connect(process.env.MONGODB_URI);
  const db = c.db(process.env.MONGODB_DB || 'sowaka');
  if (mode === 'undo') {
    const a = await db.collection('perf2_templates').deleteMany({ org: ORG });
    const b = await db.collection('perf2_reports').deleteMany({ org: ORG });
    const r = await db.collection('perf2_reminders').deleteMany({ org: ORG });
    await db.collection('companies').updateOne({ id: ORG }, { $unset: { 'features.performanceV2': '' } });
    console.log('undo', a.deletedCount, b.deletedCount, r.deletedCount); await c.close(); return;
  }
  const users = (await db.collection('users').find({ org: ORG }).toArray()).filter((u) => !u.hiddenFromDirectory && u.status !== 'exited');
  const byId = {}; users.forEach((u) => { byId[u.userId] = u; });
  const nameOf = (id) => (byId[id] || {}).name;
  const assigns = await db.collection('kpi_assignments').find({ org: ORG, period: '2026-12' }).toArray();
  const onKpi = new Set(assigns.map((a) => a.userId));
  const tplOf = {}; assigns.forEach((a) => { tplOf[a.userId] = String(a.templateId || ''); });
  const ids = users.map((u) => u.userId);
  const recs = await db.collection('feedback_records').find({ employeeUserId: { $in: ids }, status: 'sent' }).toArray();

  // ---- reporting lines: roster = direct reports on KPIs this month
  const roster = {};
  users.forEach((u) => { if (u.managerUserId && byId[u.managerUserId] && onKpi.has(u.userId)) (roster[nameOf(u.managerUserId)] = roster[nameOf(u.managerUserId)] || []).push(u.name); });
  const deptOfName = {}; users.forEach((u) => { deptOfName[u.name] = u.department || '—'; });
  const mgrNames = Object.keys(roster).sort((a, b) => roster[b].length - roster[a].length || a.localeCompare(b));
  const majority = (L) => { const k = {}; L.forEach((n) => { k[deptOfName[n]] = (k[deptOfName[n]] || 0) + 1; }); return Object.keys(k).sort((a, b) => k[b] - k[a])[0]; };
  const deptOfMgr = (m) => { if (deptOfName[m] && deptOfName[m] !== 'Co-founders') return deptOfName[m]; const d = majority(roster[m]); return roster[m].filter((n) => deptOfName[n] === d).length * 2 > roster[m].length ? d : 'Leadership'; };
  // Department order: biggest first.
  const deptSize = {}; mgrNames.forEach((m) => { deptSize[deptOfMgr(m)] = (deptSize[deptOfMgr(m)] || 0) + roster[m].length; });
  const deptOrder = Object.keys(deptSize).sort((a, b) => deptSize[b] - deptSize[a]);
  mgrNames.sort((a, b) => deptOrder.indexOf(deptOfMgr(a)) - deptOrder.indexOf(deptOfMgr(b)) || roster[b].length - roster[a].length);

  // ---- Q4 progress (made up): [done, total]
  const kpiOnly = (m) => deptOfMgr(m) === NO_GOALS;
  const part = (key, n, lo, hi) => Math.max(0, Math.min(n, Math.round(n * fr(key, lo, hi))));
  const PE = mgrNames.map((m) => { const n = roster[m].length;
    if (kpiOnly(m)) return [m, deptOfMgr(m), [part(m + 'td', n, 0.2, 0.6), n], null, null, null, null];
    const sh = n >= 2 ? 2 * Math.floor(n / 2) : null;
    return [m, deptOfMgr(m), [part(m + 'td', n, 0.15, 0.75), n], [part(m + 'self', n, 0.4, 1), n], [part(m + 'up', n, 0.4, 1), n], [part(m + 'peer', 3 * n, 0.5, 0.9), 3 * n], sh ? [part(m + 'sh', sh, 0.3, 0.9), sh] : null]; });
  // One manager all in, so "All in" has someone.
  const allIn = PE.find((r) => r[3] && r[2][1] <= 3); if (allIn) for (let j = 2; j < 7; j++) if (allIn[j]) allIn[j] = [allIn[j][1], allIn[j][1]];
  const isMgr = new Set(mgrNames);
  const heads = mgrNames.filter((m) => roster[m].some((n) => isMgr.has(n)));
  const PM = heads.map((h) => { const k = roster[h].filter((n) => isMgr.has(n)).length, u = users.find((x) => x.name === h);
    return [h, (u && u.designation) || 'Head', [part(h + 'mtd', k, 0, 0.7), k], [part(h + 'mself', k, 0.3, 1), k], [part(h + 'mup', 3 * k, 0.4, 0.8), 3 * k], [part(h + 'mpeer', 2 * k, 0.2, 0.7), 2 * k], [part(h + 'msh', 2 * k, 0.2, 0.7), 2 * k]]; });
  const GA = PE.map((r) => kpiOnly(r[0]) ? null : [part(r[0] + 'goal', r[2][1], 0.6, 1), r[2][1]]);

  // ---- monthly check-ins: Jul–Oct from the real monthly reviews, Nov/Dec made up
  const MONS = { jul: '2026-07', aug: '2026-08', sep: '2026-09', oct: '2026-10', nov: '2026-11', dec: '2026-12' };
  const sentBy = {}; recs.forEach((r) => { const k = nameOf(r.managerUserId) + '|' + r.period; sentBy[k] = (sentBy[k] || 0) + 1; });
  const CIE = {}, CIM = {};
  Object.keys(MONS).forEach((k) => {
    CIE[k] = PE.map((r) => { if (kpiOnly(r[0])) return null; const n = r[2][1];
      if (k === 'nov') return [Math.max(0, n - (fr(r[0] + 'nov', 0, 1) < 0.35 ? 1 : 0)), n];
      if (k === 'dec') return [part(r[0] + 'dec', n, 0.1, 0.6), n];
      const real = sentBy[r[0] + '|' + MONS[k]] || 0; return [Math.min(n, Math.max(real, n - (fr(r[0] + k, 0, 1) < 0.2 ? 1 : 0))), n]; });
    CIM[k] = PM.map((r) => { const n = r[2][1]; return k === 'dec' ? [part(r[0] + 'mdec', n, 0, 0.6), n] : (k === 'nov' ? [Math.max(0, n - (fr(r[0] + 'mnov', 0, 1) < 0.4 ? 1 : 0)), n] : [n, n]); }); });
  const meIdx = PE.findIndex((r) => r[0] === ME);
  const mgrIdx = PE.map((r, i) => i).filter((i) => (roster[ME] || []).includes(PE[i][0])).concat(meIdx >= 0 ? [meIdx] : []);
  const kpiOff = (roster[ME] || []).filter((n) => !tplOf[(users.find((u) => u.name === n) || {}).userId]).slice(0, 1);

  // ---- Q3 results from real reviews (scores 1–5)
  const scoreOf = (u, periods) => avg(recs.filter((r) => r.employeeUserId === u.userId && periods.includes(r.period)).map((r) => r.overallScore).filter((v) => typeof v === 'number'));
  const Q3P = ['2026-07', '2026-08', '2026-09'], Q2P = ['2026-04', '2026-05', '2026-06'];
  const people = users.filter((u) => u.managerUserId).map((u) => ({ u, n: u.name, d: u.department, m: nameOf(u.managerUserId), q3: scoreOf(u, Q3P), q2: scoreOf(u, Q2P) }));
  const q3People = people.filter((p) => p.q3 != null);
  const onQ3 = people.filter((p) => onKpi.has(p.u.userId) && p.q2 != null);
  const missed = onQ3.filter((p) => p.q3 == null);
  const isManagerP = (p) => isMgr.has(p.n);
  const empP = q3People.filter((p) => !isManagerP(p)), mgrP = q3People.filter(isManagerP);
  const companyAvg = r1(avg(q3People.map((p) => p.q3))), q2Avg = r1(avg(q3People.filter((p) => p.q2 != null).map((p) => p.q2)));
  const goalsTxt = (p) => p.d === NO_GOALS ? '—' : (() => { const t = 3 + hsh(p.n) % 3, m = Math.max(1, Math.min(t, Math.round(t * (p.q3 - 1.6) / 3))); return m + ' of ' + t; })();
  const resultsFor = (L) => { const byD = {}; L.forEach((p) => { (byD[p.d] = byD[p.d] || []).push(p); });
    return Object.keys(byD).sort((a, b) => byD[b].length - byD[a].length).map((d) => { const P = byD[d], a3 = avg(P.map((p) => p.q3)), a2 = avg(P.filter((p) => p.q2 != null).map((p) => p.q2));
      const met = d === NO_GOALS ? 'No goals' : Math.round(avg(P.map((p) => { const g = goalsTxt(p).split(' of '); return +g[0] / +g[1]; })) * 100) + '%';
      return [d, P.length, a3.toFixed(1), a2 != null ? sgn(a3 - a2) : '0.0', met, P.slice().sort((x, y) => y.q3 - x.q3).slice(0, 4).map((p) => [p.n, p.m, r1(p.q3), goalsTxt(p)])]; }); };
  const results = { emp: resultsFor(empP), mgr: resultsFor(mgrP) };
  const binsDef = [['Below 2', 0, 2], ['2 to 2.9', 2, 3], ['3 to 3.9', 3, 4], ['4 to 4.4', 4, 4.5], ['4.5 to 5', 4.5, 9]];
  const bins = binsDef.map(([l, a, b]) => [l, empP.filter((p) => r1(p.q3) >= a && r1(p.q3) < b).length]);
  const raterMap = {}; recs.filter((r) => Q3P.includes(r.period)).forEach((r) => { const m = nameOf(r.managerUserId); if (m) (raterMap[m] = raterMap[m] || []).push(r.overallScore); });
  const raters = Object.keys(raterMap).filter((m) => raterMap[m].length >= 3).sort((a, b) => raterMap[b].length - raterMap[a].length).slice(0, 6).map((m) => [m, r1(avg(raterMap[m]))]).sort((a, b) => b[1] - a[1]);
  const goalsMetAll = Math.round(avg(empP.filter((p) => p.d !== NO_GOALS).map((p) => { const g = goalsTxt(p).split(' of '); return +g[0] / +g[1]; })) * 100);
  const withGoals = empP.filter((p) => p.d !== NO_GOALS).length;
  const low = empP.slice().sort((a, b) => a.q3 - b.q3).slice(0, 2);
  const reviewedAll = empP.length, onAll = reviewedAll + missed.filter((p) => !isManagerP(p)).length;

  // ---- upward feedback (made up)
  const QN = ['Gives clear direction', 'Gives useful feedback', 'Supports my growth', 'Is fair and consistent', 'I would recommend working for them'];
  const upPick = mgrNames.filter((m) => roster[m].length >= 3).concat(mgrNames.filter((m) => roster[m].length < 3).slice(0, 1));
  const upward = upPick.map((m) => { const n = roster[m].length, ans = Math.max(1, n - (hsh(m + 'ans') % 3 === 0 ? 1 : 0));
    if (n < 3) return [m, deptOfMgr(m) + ' · ' + n + ' people', n + ' of ' + n, null, '', null];
    const base = fr(m + 'upw', 3.4, 4.4), qs = QN.map((q) => r1(Math.min(5, Math.max(2.5, base + fr(m + q, -0.4, 0.3)))));
    return [m, deptOfMgr(m) + ' · ' + n + ' people', ans + ' of ' + n, r1(avg(qs)), sgn(fr(m + 'upd', -0.3, 0.35)), qs]; });
  const upHidden = {}; upward.filter((r) => r[3] == null).forEach((r) => { upHidden[r[0]] = r[0].split(' ')[0] + ' has ' + r[1].split(' · ')[1] + ', so the results are combined into ' + r[1].split(' · ')[0] + '’s'; });
  const upAvg = avg(upward.filter((r) => r[3] != null).map((r) => r[3]));

  // ---- 9-box: performance from the Q3 score, potential made up around it
  const lv = (v) => v >= 3.9 ? 'H' : (v >= 3.2 ? 'M' : 'L');
  const LBL = { HH: ['Future leaders', '#E3F1E8', '#1F6B3A'], HM: ['Growing', '#EEF6F0', '#1F6B3A'], HL: ['Look closer', '#F7F7F9', '#4A4E5A'], MH: ['Strong performers', '#EEF6F0', '#1F6B3A'], MM: ['Core contributors', '#F7F7F9', '#4A4E5A'], ML: ['Needs coaching', '#FDF3EC', '#9A4A06'], LH: ['Trusted experts', '#F7F7F9', '#4A4E5A'], LM: ['Steady', '#F7F7F9', '#4A4E5A'], LL: ['Underperformers', '#FDF3EC', '#9A4A06'] };
  const MV = ['Same', 'Same', '+1', 'Same', '-1', 'Same', '+1', 'New'];
  const boxFor = (L) => { const B = {}; Object.keys(LBL).forEach((k) => { B[k] = [...LBL[k], MV[hsh(k + L.length) % MV.length], []]; });
    L.forEach((p) => { const pot = lv(p.q3 + fr(p.n + 'pot', -0.9, 0.8)); B[pot + lv(p.q3)][4].push([p.n, p.d, r1(p.q3)]); });
    Object.keys(B).forEach((k) => { B[k][4].sort((a, b) => b[2] - a[2]); if (!B[k][4].length) B[k][3] = 'Same'; });
    if (B.HH[4].length) B.HH[3] = '+1 since Q2'; return B; };
  const potTpl = new Set(); // templates collecting potential: the first (3D Artists)
  const box = { emp: boxFor(empP.filter((p) => p.d === '3D')), mgr: boxFor(mgrP) };
  const nBox = (B) => Object.keys(B).reduce((a, k) => a + B[k][4].length, 0);

  // ---- templates from the org's KPI templates
  const P = {}; (await db.collection('kpi_parameters').find({ org: ORG }).toArray()).forEach((p) => { P[String(p._id)] = p; });
  const kt = await db.collection('kpi_templates').find({ org: ORG }).toArray();
  const membersOf = (t) => users.filter((u) => tplOf[u.userId] === String(t._id)).map((u) => u.name);
  const FQ = { kpi: 'Every quarter', ci: 'Every month', goal: 'Every quarter', self: 'Every quarter', pot: 'Every quarter', up: 'Every quarter', r360: 'Every quarter' };
  const LIVE = { kpi: 'Every month', ci: 'Off', goal: 'Every quarter', self: 'Every quarter', pot: 'Every quarter', up: 'Every quarter', r360: 'Every quarter' };
  const SIX = Object.assign({}, LIVE, { kpi: 'Every 6 months' });
  const tpls = kt.map((t) => ({ t, mem: membersOf(t) })).filter((x) => x.mem.length).sort((a, b) => (a.t.name === '3D Artists' ? -1 : b.t.name === '3D Artists' ? 1 : b.mem.length - a.mem.length));
  const tplRows = tpls.map(({ t, mem }, i) => { const first = i === 0, sales = /sales/i.test(t.name);
    return { org: ORG, key: slug(t.name), order: i, kpiTemplateId: String(t._id), demoSeed: 'perf2', updatedAt: new Date(), data: {
      n: t.name, c: mem.length + (mem.length === 1 ? ' employee' : ' employees'), desc: t.description || '', mods: first ? ['kpi', 'goal', 'self', 'pot', 'up'] : ['kpi'],
      fq: first ? FQ : (sales ? SIX : LIVE), scale: '1 to 5',
      kpis: (t.parameterIds || []).map((id) => [P[id] ? P[id].title : '', P[id] ? P[id].description || '' : '', (t.weights || {})[id] || 0]),
      mgrEdit: true, gN: 'Up to 5', gW: '70 / 30', selfWhat: 'Ratings and comments', ci: 'Every month',
      potQ: ['Learns new things quickly', 'Takes ownership beyond the role', 'Others look to them for direction', 'Wants to grow into a bigger role'], potWho: 'HR and leadership',
      upQ: QN, upMin: '3 people', r360: mem.slice(0, 12), x360: true } }; });

  const deptsEmp = ['All departments'].concat(deptOrder);
  const mgrWithBoss = mgrNames.filter((m) => { const u = users.find((x) => x.name === m); return u && u.managerUserId; });
  const data = {
    me: ME, kpiOff, PE, PM, CIE, CIM, GA, mgrIdx, roster, deptsEmp, deptsMgr: deptsEmp,
    notes: { prog: '3 people have no manager in People, so they have no review. ' + NO_GOALS + ' reviews every 6 months on KPIs only.', progMgr: 'Managers are reviewed by their department head.', ci: NO_GOALS + ' has no check-ins: it reviews every 6 months.' },
    q3: { emp: [['Reviewed', reviewedAll + ' / ' + onAll, missed.length ? missed.length + ' closed without a review' : 'All reviewed', Math.round(reviewedAll / onAll * 100)], ['Average score', companyAvg.toFixed(1) + ' / 5', (companyAvg - q2Avg > 0.04 ? 'Up ' + (companyAvg - q2Avg).toFixed(1) : (companyAvg - q2Avg < -0.04 ? 'Down ' + (q2Avg - companyAvg).toFixed(1) : 'Same as Q2')) + (Math.abs(companyAvg - q2Avg) > 0.04 ? ' from Q2' : ''), null, companyAvg >= q2Avg ? '#1F6B3A' : '#9A4A06'], ['Goals met', goalsMetAll + '%', 'Of ' + withGoals + ' people with goals', goalsMetAll], ['Acknowledged', (reviewedAll - 3) + ' / ' + reviewedAll, '2 disagreed · 1 not yet', Math.round((reviewedAll - 3) / reviewedAll * 100)]],
      mgr: [['Reviewed', mgrP.length + ' / ' + mgrWithBoss.length, mgrP.length >= mgrWithBoss.length ? 'All submitted' : (mgrWithBoss.length - mgrP.length) + ' not reviewed', Math.round(mgrP.length / mgrWithBoss.length * 100)], ['Average score', (avg(mgrP.map((p) => p.q3)) || 0).toFixed(1) + ' / 5', 'Same as Q2'], ['Goals met', '70%', 'Of ' + mgrWithBoss.length + ' managers', 70], ['Upward feedback', upAvg.toFixed(1) + ' / 5', upward.filter((r) => r[3] != null).length + ' of ' + upward.length + ' had enough answers']] },
    results, companyAvg: companyAvg.toFixed(1), bins, raters, q2Label: 'vs Q2',
    attn: [low[0] && { n: low[0].n, d: 'Disagreed with the result: “My KPI target changed mid-quarter.” Manager: ' + low[0].m, at: 'Talk to both', toast: 'Books a 3-way call with ' + low[0].n.split(' ')[0] + ' and ' + low[0].m.split(' ')[0] },
      low[1] && { n: low[1].n, d: 'Disagreed with the result. Manager: ' + low[1].m, at: 'Talk to both', toast: 'Books a 3-way call with ' + low[1].n.split(' ')[0] + ' and ' + low[1].m.split(' ')[0] },
      missed.length ? { n: missed.length + (missed.length === 1 ? ' person' : ' people'), d: 'Q3 closed without a review: their manager sent none that quarter', at: 'See who', toast: 'Shows ' + missed.map((p) => p.n).slice(0, 3).join(', ') + (missed.length > 3 ? ' and ' + (missed.length - 3) + ' more' : '') } : null].filter(Boolean),
    disagreed: low.map((p) => p.n),
    trend: { emp: [['Q1', r1(q2Avg - 0.1)], ['Q2', r1(q2Avg)], ['Q3', r1(companyAvg)]], mgr: [['Q1', 3.7], ['Q2', 3.8], ['Q3', r1(avg(mgrP.map((p) => p.q3)) || 3.8)]] },
    box, boxNote: { emp: nBox(box.emp) + ' of ' + empP.length + ' people. Only the 3D Artists template collects potential, so other teams aren’t on this grid.', mgr: nBox(box.mgr) + ' of ' + mgrNames.length + ' managers: only managers whose settings collect potential are on this grid.' },
    upQ: QN, upward, upHidden,
    lead: { title: 'Leadership summary · Q3 2026', sub: '1 Jul to 30 Sep 2026 · ' + empP.length + ' employees and ' + mgrP.length + ' managers reviewed',
      k: [{ l: 'Average score', v: companyAvg.toFixed(1), s: companyAvg - q2Avg > 0.04 ? 'Up ' + (companyAvg - q2Avg).toFixed(1) + ' from Q2' : 'Same as Q2' }, { l: 'Goals met', v: goalsMetAll + '%', s: (results.emp[0] ? results.emp[0][0] : '') + ' at ' + (results.emp[0] ? results.emp[0][4] : '') }, { l: 'Upward feedback', v: upAvg.toFixed(1), s: 'Managers, from their teams' }],
      blocks: [{ t: 'Future leaders', items: box.emp.HH[4].slice(0, 3).map(([n, d, s]) => ({ a: n, b: d + ' · ' + s.toFixed(1) })) },
        { t: 'Needs attention', items: box.emp.LL[4].slice(0, 1).map(([n]) => ({ a: n, b: 'Underperformer · on a 60-day plan' })).concat(box.emp.ML[4].slice(0, 1).map(([n, d]) => ({ a: n, b: 'Needs coaching · ' + d }))).concat(upward.filter((r) => r[4][0] === '-').slice(0, 1).map((r) => ({ a: r[0], b: 'Upward feedback down ' + r[4].slice(1) + ' · feedback is the gap' }))) },
        { t: 'Patterns', items: (raters[0] && raters[0][1] - companyAvg >= 0.15 ? [{ a: raters[0][0] + ' rates ' + (raters[0][1] - companyAvg).toFixed(1) + ' above the company', b: 'Worth a look before increments' }] : []).concat([{ a: low.length + ' people disagreed with their result', b: 'Both talked to HR' }]) }] },
    shWho: [q3People[0] ? q3People[0].n + ' · ' + q3People[0].d : '', q3People[5] ? q3People[5].n + ' · ' + q3People[5].d : ''],
  };

  if (process.argv.includes('--json')) { console.log('JSONSTART' + JSON.stringify({ report: data, templates: tplRows.map((t) => ({ key: t.key, ...t.data })) }) + 'JSONEND'); await c.close(); return; }
  console.log('mode', mode, '| users', users.length, '| on KPIs Dec', onKpi.size, '| Q3 reviewed', reviewedAll, 'missed', missed.length);
  console.log('PE', PE.map((r) => r[0] + '(' + r[1] + ',' + r[2][1] + ')').join('; '));
  console.log('PM', PM.map((r) => r[0] + '(' + r[2][1] + ')').join('; '), '| mgrIdx', mgrIdx.map((i) => PE[i][0]).join(', '), '| kpiOff', kpiOff);
  console.log('results emp', JSON.stringify(results.emp.map((d) => d.slice(0, 5))));
  console.log('results mgr', JSON.stringify(results.mgr.map((d) => d.slice(0, 5))));
  console.log('bins', JSON.stringify(bins), 'raters', JSON.stringify(raters), 'avg', companyAvg.toFixed(2), 'q2', q2Avg.toFixed(2));
  console.log('q3', JSON.stringify(data.q3));
  console.log('box emp', Object.keys(box.emp).map((k) => k + ':' + box.emp[k][4].length).join(' '), '| mgr', Object.keys(box.mgr).map((k) => k + ':' + box.mgr[k][4].length).join(' '));
  console.log('upward', JSON.stringify(upward.map((r) => [r[0], r[2], r[3]])));
  console.log('attn', JSON.stringify(data.attn.map((a) => a.n + ': ' + a.d)));
  console.log('lead', JSON.stringify(data.lead.blocks));
  console.log('tpls', tplRows.map((t) => t.data.n + ' ' + t.data.c + ' w=' + t.data.kpis.reduce((a, k) => a + k[2], 0)).join('; '));
  if (mode === 'apply') {
    await db.collection('perf2_templates').deleteMany({ org: ORG });
    await db.collection('perf2_templates').insertMany(tplRows);
    await db.collection('perf2_templates').createIndex({ org: 1, key: 1 }, { unique: true });
    await db.collection('perf2_reports').replaceOne({ org: ORG }, { org: ORG, data, demoSeed: 'perf2', updatedAt: new Date() }, { upsert: true });
    await db.collection('perf2_reminders').createIndex({ org: 1, day: 1 });
    await db.collection('companies').updateOne({ id: ORG }, { $set: { 'features.performanceV2': true } });
    console.log('applied');
  }
  await c.close();
})().catch((e) => { console.error(e); process.exit(1); });
