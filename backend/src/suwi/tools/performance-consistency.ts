// Who has been most (or least) consistent in their reviews (30 Nov 2026, HR asked "who has been most inconsistent
// in performance"; the general KPI trend read every review ever written and ran past its time limit). This reads
// only each person's overall score per cycle, from sent reviews in the cycles asked, through the index on
// employeeUserId + period, and ranks people by how much their score swings. Numbers only: it never judges anyone.
import { feedbackRecords, users } from '../../config/db';
import { cycleInfoFor, previousPeriod } from '../../services/cycle';
import { cycleName } from '../../services/feedback-notifications.service';
import { defineTools, listTable, num, str, viewLink } from '../tools';

/** As performance.ts: people still with the company. */
const ACTIVE = { lifecycleStatus: { $nin: ['offboarded', 'terminated'] } } as const;
const round = (n: number) => Math.round(n * 100) / 100;

defineTools({
  name: 'performance_consistency',
  area: 'performance',
  timeoutMs: 8000,
  label: (i) => `Review score consistency${i.department ? ` in ${i.department}` : ''}, last ${num(i.cycles, 6, 3, 12)} cycles`,
  description: 'Who has been most inconsistent (or most consistent) in their reviews: each person\'s overall review score in each of the last N cycles (default 6, sent reviews only), with lowest, highest, the swing (highest − lowest) and the spread (standard deviation), ranked. Only people reviewed in at least 3 of those cycles. Optional department. Report the numbers; never judge anyone.',
  input_schema: {
    type: 'object',
    properties: {
      order: { type: 'string', enum: ['inconsistent', 'consistent'], description: 'Default inconsistent (largest swings first)' },
      cycles: { type: 'number', description: 'How many cycles back, 3 to 12, default 6' },
      department: { type: 'string' },
      limit: { type: 'number' },
    },
  },
  api: { method: 'GET', path: '/admin/feedback' },
  async run(ctx, i) {
    const live = await cycleInfoFor(ctx.org);
    let count = num(i.cycles, 6, 3, 12);
    const back = (n: number) => { const ps = [live.period]; while (ps.length < n) ps.unshift(previousPeriod(ps[0])); return ps; };
    let periods = back(count);
    const dept = str(i.department).toLowerCase();
    const people = await users().find({ org: ctx.org, ...ACTIVE } as never, { projection: { _id: 0, userId: 1, name: 1, department: 1 } }).toArray();
    const inDept = people.filter((p) => !dept || String(p.department ?? '').toLowerCase().includes(dept));
    const byId = new Map(inDept.map((p) => [p.userId, p]));
    const rows = await feedbackRecords().find({ employeeUserId: { $in: [...byId.keys()] }, period: { $in: periods }, status: 'sent' } as never, { projection: { _id: 0, employeeUserId: 1, period: 1, overallScore: 1 } }).toArray();
    const scores = new Map<string, Map<string, number>>();
    for (const r of rows) {
      if (typeof r.overallScore !== 'number') continue;
      const m = scores.get(r.employeeUserId) ?? new Map<string, number>();
      m.set(r.period, r.overallScore);
      scores.set(r.employeeUserId, m);
    }
    // Too few cycles with reviews in the window asked (30 Nov 2026: 3 cycles, two of them not reviewed yet): look back 12.
    let widened = false;
    if (![...scores.values()].some((m) => m.size >= 3) && count < 12) {
      count = 12; periods = back(12); widened = true;
      const more = await feedbackRecords().find({ employeeUserId: { $in: [...byId.keys()] }, period: { $in: periods }, status: 'sent' } as never, { projection: { _id: 0, employeeUserId: 1, period: 1, overallScore: 1 } }).toArray();
      scores.clear();
      for (const r of more) { if (typeof r.overallScore !== 'number') continue; const m = scores.get(r.employeeUserId) ?? new Map<string, number>(); m.set(r.period, r.overallScore); scores.set(r.employeeUserId, m); }
    }
    const ranked = [...scores.entries()].filter(([, m]) => m.size >= 3).map(([uid, m]) => {
      const vals = periods.filter((p) => m.has(p)).map((p) => m.get(p)!);
      const mean = vals.reduce((t, v) => t + v, 0) / vals.length;
      const sd = Math.sqrt(vals.reduce((t, v) => t + (v - mean) ** 2, 0) / vals.length);
      const p = byId.get(uid)!;
      return { userId: uid, name: p.name, department: p.department ?? '', cycles: vals.length, lowest: Math.min(...vals), highest: Math.max(...vals), swing: round(Math.max(...vals) - Math.min(...vals)), spread: round(sd), average: round(mean), byCycle: Object.fromEntries(periods.filter((x) => m.has(x)).map((x) => [cycleName(x), m.get(x)])) };
    });
    const asc = str(i.order) === 'consistent';
    ranked.sort((a, b) => (asc ? a.spread - b.spread || a.swing - b.swing : b.spread - a.spread || b.swing - a.swing));
    const limit = num(i.limit, 20, 1, 200);
    const report = viewLink('Performance reviews', 'feedback');
    return {
      data: {
        cycles: periods.map(cycleName), ...(widened ? { widened: 'Too few reviewed cycles in the window asked; this looks back 12 cycles.' } : {}), department: dept || null, people: ranked.length, order: asc ? 'most consistent first' : 'largest swings first',
        rows: ranked.slice(0, limit),
        note: ranked.length ? 'Scores are the overall review score per cycle. HR sees the list in the table.' : 'Nobody has sent reviews in at least 3 of these cycles, so consistency can\'t be worked out yet.',
      },
      tables: ranked.length ? [listTable(`Review score swings · last ${count} cycles`, ranked.slice(0, 200), [
        ['Who', (r) => r.name], ['Department', (r) => r.department], ['Cycles', (r) => r.cycles], ['Lowest', (r) => r.lowest], ['Highest', (r) => r.highest], ['Swing', (r) => r.swing],
      ], report)!] : [],
      links: [report],
    };
  },
});
