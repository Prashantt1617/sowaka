import { NextFunction, Request, Response, Router } from 'express';
import { companies, getDb } from '../config/db';
import { requireAuth } from '../middleware/auth.middleware';
import { requireDashboardAccess, requireDashboardTabs } from '../middleware/admin.middleware';

/**
 * The new Performance pages (Setup › Performance › Templates and Performance ›
 * Performance reviews), tried at one company first: only where
 * `companies.features.performanceV2` is true; every other company gets 403 and
 * keeps the old Performance pages. Mounted at `/admin/perf2`.
 *
 * - `perf2_templates`: one row per review template (`key`, `order`, `data`), saved from the template editor.
 * - `perf2_reports`: one row per company holding what the reviews page shows (built by scripts/perf2-demo-seed.ts).
 * - `perf2_reminders`: reminders HR or Suwi asked for. Recorded only: nothing is sent from here.
 */
export const perf2Router = Router();

const TTL_MS = 30_000;
const kept = new Map<string, { at: number; on: boolean }>();

export async function performanceV2On(org: string | undefined): Promise<boolean> {
  if (!org) return false;
  const k = kept.get(org);
  if (k && Date.now() - k.at < TTL_MS) return k.on;
  const company = await companies().findOne({ id: org }, { projection: { _id: 0, features: 1 } });
  const on = (company?.features as { performanceV2?: boolean } | undefined)?.performanceV2 === true;
  kept.set(org, { at: Date.now(), on });
  return on;
}

const fail = (res: Response, status: number, message: string) => res.status(status).json({ success: false, message });

async function requirePerformanceV2(req: Request, res: Response, next: NextFunction) {
  try {
    if (!(await performanceV2On(req.auth?.user?.org))) return void fail(res, 403, 'These Performance pages are not switched on for your company');
    next();
  } catch (error) {
    next(error);
  }
}

perf2Router.use(requireAuth, requireDashboardAccess, requireDashboardTabs, requirePerformanceV2);

const orgOf = (req: Request) => String(req.auth?.user?.org ?? '');
const templatesCol = () => getDb().collection('perf2_templates');
const reportsCol = () => getDb().collection('perf2_reports');
const remindersCol = () => getDb().collection('perf2_reminders');

const MODS = ['kpi', 'goal', 'self', 'pot', 'up', 'r360'];
const FQ = ['Every month', 'Every 2 weeks', 'Every quarter', 'Every 6 months', 'Every year', 'Off'];

/** Today's date in India, YYYY-MM-DD: a reminder shows as "Today" for the rest of that day. */
const istDay = (d = new Date()) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);

perf2Router.get('/templates', async (req, res, next) => {
  try {
    const rows = await templatesCol().find({ org: orgOf(req) }).sort({ order: 1 }).toArray();
    res.json({ success: true, data: { templates: rows.map((r) => ({ key: r.key, ...(r.data as object) })) } });
  } catch (error) {
    next(error);
  }
});

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const strList = (v: unknown, max = 40) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, max).map((x) => (x as string).slice(0, 200)) : []);

perf2Router.put('/templates/:key', async (req, res, next) => {
  try {
    const org = orgOf(req), key = String(req.params.key ?? '');
    const row = await templatesCol().findOne({ org, key });
    if (!row) return void fail(res, 404, 'No such template');
    const b = (req.body ?? {}) as Record<string, unknown>;
    const mods = strList(b.mods).filter((m) => MODS.includes(m));
    const kpis = Array.isArray(b.kpis) ? b.kpis.slice(0, 30).map((k) => {
      const a = Array.isArray(k) ? k : [];
      return [str(a[0]), str(a[1], 400), Math.max(0, Math.min(100, parseInt(String(a[2]), 10) || 0))];
    }) : [];
    if (!mods.includes('kpi') && !mods.includes('goal')) return void fail(res, 400, 'Turn on manager review or goals first');
    if (mods.includes('kpi') && kpis.reduce((s, k) => s + (k[2] as number), 0) !== 100) return void fail(res, 400, 'KPI weights need to add up to 100%');
    const fqIn = (b.fq ?? {}) as Record<string, unknown>;
    const fq: Record<string, string> = {};
    for (const m of ['kpi', 'ci', 'goal', 'self', 'pot', 'up', 'r360']) fq[m] = FQ.includes(String(fqIn[m])) ? String(fqIn[m]) : String((row.data as Record<string, Record<string, string>>).fq?.[m] ?? 'Every quarter');
    const old = row.data as Record<string, unknown>;
    const data = {
      ...old,
      mods, kpis, fq,
      scale: b.scale === '1 to 10' ? '1 to 10' : '1 to 5',
      mgrEdit: b.mgrEdit === true,
      gN: b.gN === 'Up to 3' ? 'Up to 3' : 'Up to 5',
      gW: ['80 / 20', '70 / 30', '60 / 40', '50 / 50'].includes(String(b.gW)) ? String(b.gW) : '70 / 30',
      selfWhat: b.selfWhat === 'Comments only' ? 'Comments only' : 'Ratings and comments',
      potQ: strList(b.potQ), potWho: b.potWho === 'Also the manager' ? 'Also the manager' : 'HR and leadership',
      upQ: strList(b.upQ), upMin: b.upMin === '5 people' ? '5 people' : '3 people',
    };
    await templatesCol().updateOne({ org, key }, { $set: { data, updatedAt: new Date(), updatedByUserId: req.auth?.user?.userId } });
    res.json({ success: true, data: { key, ...data } });
  } catch (error) {
    next(error);
  }
});

perf2Router.get('/report', async (req, res, next) => {
  try {
    const org = orgOf(req);
    const row = await reportsCol().findOne({ org });
    const rem = await remindersCol().find({ org, day: istDay() }).toArray();
    const reminded: Record<string, string> = {};
    for (const r of rem) reminded[String(r.name)] = String(r.label ?? 'Today');
    res.json({ success: true, data: { report: row?.data ?? null, reminded } });
  } catch (error) {
    next(error);
  }
});

perf2Router.post('/remind', async (req, res, next) => {
  try {
    const org = orgOf(req), b = (req.body ?? {}) as Record<string, unknown>;
    const names = strList(b.names, 200), label = str(b.label, 60) || 'Today', what = str(b.what, 60);
    if (!names.length) return void fail(res, 400, 'Nobody to remind');
    const at = new Date(), day = istDay(at);
    await remindersCol().insertMany(names.map((name) => ({ org, name, label, what, day, at, byUserId: req.auth?.user?.userId })));
    res.json({ success: true, data: { reminded: names.length } });
  } catch (error) {
    next(error);
  }
});
