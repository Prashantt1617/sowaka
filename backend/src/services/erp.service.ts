/**
 * Sowaka ERP (companies.features.erp): a demo-grade ERP for a manufacturing company (a pump maker), beside
 * the HRMS. Rebuilt 22 Dec 2026 from the "Manufacturing ERP demo" design: one board follows each customer
 * order through six steps (material, crew, production, quality, dispatch, payment), and every step done in
 * one module moves the others.
 *
 * The factory is one record per company in `erp_factory`: its catalogue (products and their recipes,
 * materials, suppliers, lines, overheads), orders, work orders, inspections, stock, purchase orders,
 * machines and maintenance jobs, and who is certified for what. Everything about people comes from Sowaka
 * itself and is never copied: a person's team is their department (Line 1, Stores, Quality…), their role is
 * their designation, and whether they are in today is their punch, approved leave or HR's mark for today.
 * Salaries come from the company's own pay runs. So People in the dashboard stays the HRMS as it is, and
 * the ERP reads it.
 *
 * The rules that join the modules live here (board()), so the dashboard and Suwi read the same answers.
 */
import { attendanceOverrides, attendanceRecords, attendanceRegularizations, companies, getDb, leaves, payrollRuns, payslips, reimbursementClaims, users } from '../config/db';

// ———————————————————————————————————————————— the record

export type Product = { name: string; price: number; bom: Record<string, number> };
export type Material = { name: string; unit: string; cost: number; min: number; sup: string; step: number };
export type Supplier = { name: string; supplies: string; leadDays: number; onTime: number };
export type Order = { id: string; cust: string; prod: string; qty: number; due: string; sent: string | null; inv: { id: string; date: string; paid: boolean } | null };
export type WorkOrder = { id: string; so: string; line: string; made: number };
export type Inspection = { id: string; wo: string; res: 'Waiting' | 'Passed' | 'Rework'; by: string; date: string; rej: number; why?: string };
export type PurchaseOrder = { id: string; mat: string; qty: number; due: string; got: string | null; paid: boolean };
export type Machine = { name: string; line: string; up: number; last: string };
export type Job = { id: string; mach: string; what: string; kind: 'Breakdown' | 'Planned'; due: string; by: string; done: string | null };

export interface Factory {
  org: string;
  /** Moves on with every change; a change made from an older copy is refused. */
  rev: number;
  seededOn: string;
  /** Operators each line needs per shift. */
  need: number;
  lines: string[];
  /** Overheads per unit made, in ₹. */
  overhead: number;
  products: Record<string, Product>;
  materials: Record<string, Material>;
  suppliers: Supplier[];
  /** What each skill code is called (string → Coil winding). */
  skillNames: Record<string, string>;
  /** Who is certified for what, by userId. */
  skills: Record<string, string[]>;
  /** People moved to another line for one day (date → userId → line). Only today's count. */
  moves: { date: string; to: Record<string, string> };
  /** Units made per month (YYYY-MM), for labour cost per unit. */
  made: Record<string, number>;
  seq: { so: number; wo: number; po: number; qi: number; inv: number; mt: number };
  orders: Order[];
  wos: WorkOrder[];
  insp: Inspection[];
  stock: Record<string, number>;
  pos: PurchaseOrder[];
  machines: Machine[];
  jobs: Job[];
  /** The record before the last change, for Undo (one step). */
  prev?: string;
  updatedAt: Date;
}

export const erpFactory = () => getDb().collection<Factory>('erp_factory');

export class ErpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const SWITCH_TTL_MS = 30_000;
const switchKept = new Map<string, { at: number; on: boolean }>();
/** Whether the company has ERP switched on (companies.features.erp), remembered for half a minute. */
export async function erpOn(org: string | undefined): Promise<boolean> {
  if (!org) return false;
  const k = switchKept.get(org);
  if (k && Date.now() - k.at < SWITCH_TTL_MS) return k.on;
  const company = await companies().findOne({ id: org }, { projection: { _id: 0, features: 1 } });
  const on = (company?.features as { erp?: boolean } | undefined)?.erp === true;
  switchKept.set(org, { at: Date.now(), on });
  return on;
}

// ———————————————————————————————————————————— dates and numbers

export const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "Today", or "3 Dec". */
export const fmt = (d: string, t = today()) => (d === t ? 'Today' : `${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]}`);
export const monthName = (m: string) => MONTHS[Number(m.slice(5, 7)) - 1];
const num = (n: number) => Math.round(n).toLocaleString('en-IN');
const sum = <T>(a: T[], f: (x: T) => number) => a.reduce((s, x) => s + f(x), 0);
const r2 = (n: number) => Math.round(n * 100) / 100;
const prevMonth = (m: string) => { const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); };

// ———————————————————————————————————————————— people, from Sowaka

export type Person = {
  userId: string; name: string; employeeId: string; team: string; role: string;
  status: 'In' | 'On leave' | 'Absent'; inAt: string;
  /** The line they work on today when moved there for the day. */
  movedTo: string;
  skills: string[];
};

const hhmm = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(11, 16);

/** The company's people with today's status: HR's mark first, then approved leave, then a punch in. */
export async function peopleToday(org: string, f: Pick<Factory, 'skills' | 'moves'>, t = today()): Promise<Person[]> {
  const list = await users().find({ org, status: { $ne: 'exited' }, hiddenFromDirectory: { $ne: true } } as never, { projection: { _id: 0, userId: 1, name: 1, department: 1, designation: 1, employeeId: 1 } }).sort({ name: 1 }).limit(3000).toArray();
  const ids = list.map((u) => u.userId);
  const dayStart = new Date(`${t}T00:00:00Z`), dayEnd = new Date(`${t}T23:59:59Z`);
  const [punches, off, marks] = await Promise.all([
    attendanceRecords().find({ org, workDate: t, userId: { $in: ids } }, { projection: { _id: 0, userId: 1, punchIn: 1 } }).toArray(),
    leaves().find({ userId: { $in: ids }, status: 'approved', startDate: { $lte: dayEnd }, endDate: { $gte: dayStart } } as never, { projection: { _id: 0, userId: 1 } }).toArray(),
    attendanceOverrides().find({ org, workDate: t, userId: { $in: ids } }, { projection: { _id: 0, userId: 1, status: 1 } }).toArray(),
  ]);
  const punchIn = new Map(punches.filter((p) => p.punchIn).map((p) => [p.userId, p.punchIn as Date]));
  const onLeave = new Set(off.map((l) => l.userId));
  const mark = new Map(marks.map((m) => [m.userId, m.status]));
  const moved = f.moves.date === t ? f.moves.to : {};
  return list.map((u) => {
    const hr = mark.get(u.userId);
    const p = punchIn.get(u.userId);
    const status: Person['status'] = hr
      ? (hr === 'present' || hr === 'half_day' ? 'In' : hr === 'absent' ? 'Absent' : 'On leave')
      : onLeave.has(u.userId) ? 'On leave' : p ? 'In' : 'Absent';
    return {
      userId: u.userId, name: u.name, employeeId: u.employeeId ?? '', team: u.department ?? '', role: u.designation ?? '',
      status, inAt: status === 'In' && p ? hhmm(p) : '', movedTo: status === 'In' ? moved[u.userId] ?? '' : '', skills: f.skills[u.userId] ?? [],
    };
  });
}

/** What is waiting in Sowaka that changes this month's pay: requests to decide and the month's pay run. */
async function sowakaWaiting(org: string, ids: string[], t: string) {
  const m = t.slice(0, 7);
  const [leave, corrections, claims, run] = await Promise.all([
    leaves().countDocuments({ userId: { $in: ids }, status: 'pending' } as never),
    attendanceRegularizations().countDocuments({ userId: { $in: ids }, status: 'pending' } as never),
    reimbursementClaims().countDocuments({ userId: { $in: ids }, status: 'pending' } as never),
    payrollRuns().findOne({ org, period: m, status: { $ne: 'rejected' } } as never, { projection: { _id: 0, period: 1, status: 1, employeeCount: 1, totals: 1 } }),
  ]);
  return { leave, corrections, claims, run };
}

/**
 * Labour per unit: what the line crews cost in the last month that has a pay run and units made,
 * from their own payslips (employer cost), over the units made that month. Null when that is not set up.
 */
async function labourCost(org: string, f: Factory, people: Person[], t: string) {
  const crewIds = people.filter((p) => f.lines.includes(p.team)).map((p) => p.userId);
  if (!crewIds.length) return null;
  for (let m = prevMonth(t.slice(0, 7)), i = 0; i < 6; m = prevMonth(m), i++) {
    if (!f.made[m]) continue;
    const run = await payrollRuns().findOne({ org, period: m, status: { $ne: 'rejected' } } as never, { projection: { _id: 1, status: 1 } });
    if (!run) continue;
    const slips = await payslips().find({ org, runId: run._id.toHexString(), userId: { $in: crewIds } }, { projection: { _id: 0, employerCostPaise: 1 } }).toArray();
    if (!slips.length) continue;
    const cost = r2(sum(slips, (s) => s.employerCostPaise ?? 0) / 100);
    return { month: m, people: slips.length, cost, units: f.made[m], perUnit: r2(cost / f.made[m]), status: String(run.status) };
  }
  return null;
}

// ———————————————————————————————————————————— the rules that join the modules

export type StepState = 'done' | 'now' | 'bad' | 'todo';
/** [state, short text, module it belongs to, action when it needs someone]. */
export type Step = [StepState, string, string, string];
export const STEP_NAMES = ['Material', 'Crew', 'Production', 'Quality', 'Dispatch', 'Payment'] as const;
export const ACTION_LABEL: Record<string, string> = {
  newwo: 'Create work order', buy: 'Order material', receive: 'Receive delivery', crew: 'Fill the crew', job: 'Get machine fixed',
  output: 'Log output', inspect: 'Record inspection', dispatch: 'Dispatch order', invoice: 'Create invoice', paid: 'Record payment',
};

/** The rules over one factory and today's people; every page and step reads from these. */
export function rules(f: Factory, people: Person[], t = today()) {
  const O = (id: string) => f.orders.find((o) => o.id === id)!;
  const woOf = (o: Order) => f.wos.find((w) => w.so === o.id);
  const val = (o: Order) => o.qty * (f.products[o.prod]?.price ?? 0);
  const left = (w: WorkOrder) => O(w.so).qty - w.made;
  const teamToday = (p: Person) => p.movedTo || p.team;
  const crew = (l: string) => people.filter((p) => teamToday(p) === l && p.status === 'In');
  const gap = (l: string) => Math.max(0, f.need - crew(l).length);
  const down = (l: string) => f.jobs.find((j) => j.kind === 'Breakdown' && !j.done && f.machines.find((m) => m.name === j.mach)?.line === l);
  const openWos = () => f.wos.filter((w) => left(w) > 0).sort((a, b) => O(a.so).due.localeCompare(O(b.so).due));
  const activeOn = (l: string) => openWos().find((w) => w.line === l);
  const lastInsp = (w: WorkOrder) => f.insp.filter((i) => i.wo === w.id).at(-1);
  const coming = (m: string) => f.pos.find((p) => p.mat === m && !p.got);
  // Stock goes to the work order due first; whatever is not covered is short.
  const shortages = () => {
    const run: Record<string, number> = {}, by: Record<string, Record<string, number>> = {};
    for (const w of openWos()) {
      by[w.id] = {};
      for (const [m, k] of Object.entries(f.products[O(w.so).prod]?.bom ?? {})) {
        const n = k * left(w), before = run[m] ?? 0;
        run[m] = before + n;
        const s = Math.min(n, run[m] - (f.stock[m] ?? 0));
        if (s > 0) by[w.id][m] = Math.ceil(s);
      }
    }
    return { by, need: run };
  };
  const sh = shortages();
  const matCost = (p: string) => sum(Object.entries(f.products[p]?.bom ?? {}), ([m, k]) => k * (f.materials[m]?.cost ?? 0));

  function steps(o: Order): Record<(typeof STEP_NAMES)[number], Step> {
    const w = woOf(o);
    const todo: Step = ['todo', '', '', ''];
    if (!w) return { Material: todo, Crew: todo, Production: ['now', 'Plan it', 'production', `newwo:${o.id}`], Quality: todo, Dispatch: todo, Payment: todo };
    const made = left(w) <= 0, i = lastInsp(w), short = Object.keys(sh.by[w.id] ?? {});
    let Material: Step;
    if (made || !short.length) Material = ['done', made ? 'Used' : 'In stock', 'inventory', ''];
    else {
      const m = short.find((x) => !coming(x)) ?? short[0], po = coming(m);
      Material = po ? ['now', 'On order', 'purchase', `receive:${po.id}`] : ['bad', `${f.materials[m].name} short`, 'inventory', `buy:${m}`];
    }
    const g = gap(w.line);
    const Crew: Step = made ? ['done', 'Done', 'people', ''] : g ? ['bad', `${g} short`, 'people', `crew:${w.line}`] : ['done', `${crew(w.line).length} in`, 'people', ''];
    const d = down(w.line), pc = Math.floor((w.made / o.qty) * 100), act = activeOn(w.line);
    const Production: Step = made ? ['done', `${num(o.qty)} made`, 'production', '']
      : d ? ['bad', 'Machine down', 'maintenance', `job:${d.id}`]
        : act !== w ? ['todo', 'Queued', 'production', '']
          : Material[0] !== 'done' ? ['todo', 'Waiting', 'production', '']
            : ['now', `${pc}%`, 'production', `output:${w.id}`];
    const pass = made && i?.res === 'Passed';
    const Quality: Step = pass ? ['done', 'Passed', 'quality', ''] : made ? ['now', 'Inspect', 'quality', `inspect:${i ? i.id : ''}`] : todo;
    const Dispatch: Step = o.sent ? ['done', fmt(o.sent, t), 'sales', ''] : pass ? ['now', 'Ready', 'sales', `dispatch:${o.id}`] : todo;
    const Payment: Step = !o.sent ? todo : !o.inv ? ['now', 'Invoice it', 'finance', `invoice:${o.id}`] : o.inv.paid ? ['done', 'Paid', 'finance', ''] : ['now', 'To collect', 'finance', `paid:${o.id}`];
    return { Material, Crew, Production, Quality, Dispatch, Payment };
  }
  function next(o: Order, depth = 0): string {
    const s = Object.values(steps(o));
    const hit = s.find((x) => x[0] === 'bad' && x[3]) ?? s.find((x) => x[0] === 'now' && x[3]);
    if (hit) return hit[3];
    const w = woOf(o), a = w && left(w) > 0 && activeOn(w.line);
    return a && a !== w && depth < 5 ? next(O(a.so), depth + 1) : '';
  }
  const stage = (o: Order) => {
    const w = woOf(o);
    if (o.inv) return o.inv.paid ? 'Paid' : 'Invoiced';
    if (o.sent) return 'Dispatched';
    if (!w) return 'New';
    if (left(w) > 0) return 'In production';
    return lastInsp(w)?.res === 'Passed' ? 'Ready to dispatch' : 'In inspection';
  };
  const wState = (w: WorkOrder): [string, 'good' | 'warn' | 'bad' | ''] => {
    const s = steps(O(w.so));
    if (left(w) <= 0) return s.Quality[0] === 'done' ? ['Completed', 'good'] : ['In inspection', ''];
    if (s.Material[0] !== 'done') return ['Waiting for material', 'warn'];
    if (s.Crew[0] === 'bad' || s.Production[0] === 'bad') return ['Stopped', 'bad'];
    return activeOn(w.line) === w ? ['Running', 'good'] : ['Queued', ''];
  };
  const lineOk = (l: string) => !gap(l) && !down(l);
  /** Who can be moved to line l today: in, not moved yet, certified for press work, not a line lead, and not needed on their own line. */
  const candidates = (l: string) => people
    .filter((p) => p.status === 'In' && !p.movedTo && p.team !== l && p.skills.includes('lam') && !/lead/i.test(p.role) && (!f.lines.includes(p.team) || crew(p.team).length > f.need))
    .sort((a, b) => Number(f.lines.includes(b.team)) - Number(f.lines.includes(a.team)));
  const certified = (k: string) => people.filter((p) => p.status === 'In' && p.skills.includes(k));
  return { O, woOf, val, left, crew, gap, down, openWos, activeOn, lastInsp, coming, shortages: sh, matCost, steps, next, stage, wState, lineOk, candidates, certified, teamToday };
}

// ———————————————————————————————————————————— the board every page reads

export async function readFactory(org: string): Promise<Factory | null> {
  return (await erpFactory().findOne({ org }, { projection: { _id: 0, prev: 0 } })) as Factory | null;
}

export async function board(org: string) {
  const f = await readFactory(org);
  const t = today();
  if (!f) return { setUp: false as const, today: t };
  const people = await peopleToday(org, f, t);
  const R = rules(f, people, t);
  const ids = people.map((p) => p.userId);
  const [waiting, labour, company] = await Promise.all([
    sowakaWaiting(org, ids, t),
    labourCost(org, f, people, t),
    companies().findOne({ id: org }, { projection: { _id: 0, name: 1 } }),
  ]);
  const { need } = R.shortages;
  const matStatus = (m: string) => ((need[m] ?? 0) > (f.stock[m] ?? 0) ? (R.coming(m) ? 'On order' : 'Short') : (f.stock[m] ?? 0) < f.materials[m].min ? (R.coming(m) ? 'On order' : 'Low') : 'Enough');
  const suggest = (m: string) => { const x = f.materials[m]; return Math.max(x.step, Math.ceil((Math.max(0, (need[m] ?? 0) - (f.stock[m] ?? 0)) + x.min) / x.step) * x.step); };

  const orders = f.orders.map((o) => {
    const w = R.woOf(o);
    return { ...o, prodName: f.products[o.prod]?.name ?? o.prod, value: R.val(o), stage: R.stage(o), wo: w ? { id: w.id, line: w.line, made: w.made } : null, steps: R.steps(o), next: R.next(o) };
  });
  const wos = f.wos.map((w) => { const o = R.O(w.so); return { ...w, cust: o.cust, prodName: f.products[o.prod]?.name ?? o.prod, qty: o.qty, left: R.left(w), state: R.wState(w), active: R.activeOn(w.line) === w }; });
  const lines = f.lines.map((l) => {
    const w = R.activeOn(l), o = w && R.O(w.so), d = R.down(l);
    return { name: l, crewIn: R.crew(l).length, gap: R.gap(l), down: d ? { id: d.id, mach: d.mach } : null, ok: R.lineOk(l), active: w && o ? { wo: w.id, order: o.id, prodName: f.products[o.prod]?.name ?? o.prod, made: w.made, qty: o.qty } : null, unitsAhead: sum(R.openWos().filter((x) => x.line === l), R.left) };
  });
  const materials = Object.entries(f.materials).map(([key, m]) => ({ key, ...m, stock: f.stock[key] ?? 0, need: r2(need[key] ?? 0), status: matStatus(key), coming: R.coming(key)?.id ?? null, suggest: suggest(key) }));
  const finished = Object.entries(f.products).map(([key, p]) => {
    const a = f.orders.filter((o) => o.prod === key && !o.sent && ['Ready to dispatch', 'In inspection'].includes(R.stage(o)));
    return { key, name: p.name, ready: sum(a.filter((o) => R.stage(o) === 'Ready to dispatch'), (o) => o.qty), waiting: sum(a.filter((o) => R.stage(o) !== 'Ready to dispatch'), (o) => o.qty) };
  });
  const pos = f.pos.map((p) => { const m = f.materials[p.mat]; return { ...p, matName: m?.name ?? p.mat, unit: m?.unit ?? '', sup: m?.sup ?? '', value: p.qty * (m?.cost ?? 0), status: p.got ? 'Received' : p.due < t ? 'Overdue' : 'On the way' }; });
  const insp = f.insp.map((i) => { const w = f.wos.find((x) => x.id === i.wo)!, o = R.O(w.so); return { ...i, order: o.id, cust: o.cust, prodName: f.products[o.prod]?.name ?? o.prod, units: o.qty }; });
  const machines = f.machines.map((m) => ({ ...m, downJob: f.jobs.find((j) => j.mach === m.name && j.kind === 'Breakdown' && !j.done)?.id ?? null }));
  const products = Object.entries(f.products).map(([key, p]) => {
    const mc = R.matCost(key), lab = labour?.perUnit ?? null;
    return {
      key, name: p.name, price: p.price, matCost: r2(mc), labour: lab, overhead: f.overhead,
      margin: lab == null ? null : r2(p.price - mc - lab - f.overhead),
      bom: Object.entries(p.bom).map(([m, q]) => ({ mat: m, name: f.materials[m]?.name ?? m, qty: q, unit: f.materials[m]?.unit ?? '', cost: r2(q * (f.materials[m]?.cost ?? 0)) })),
    };
  });

  // What needs someone: what stops an order, what is ready for its next step, and the routine.
  const stop = new Map<string, { act: string; what: string; for: string; module: string }>();
  const ready: { act: string; what: string; for: string; module: string }[] = [];
  const routine: { act: string; what: string; for: string; module: string; view?: string }[] = [];
  for (const o of f.orders) {
    for (const s of Object.values(R.steps(o))) {
      if (s[0] === 'bad') {
        const [a, b] = s[3].split(':'), e = stop.get(s[3]);
        if (e) { e.for += `, ${o.id}`; continue; }
        const g = R.gap(b);
        stop.set(s[3], a === 'crew' ? { act: s[3], what: `${b} is ${g} ${g > 1 ? 'people' : 'person'} short`, for: o.id, module: 'people' }
          : a === 'job' ? { act: s[3], what: `${f.jobs.find((j) => j.id === b)?.mach} is down`, for: o.id, module: 'maintenance' }
            : { act: s[3], what: `${f.materials[b].name} are short`, for: o.id, module: 'inventory' });
      } else if (s[0] === 'now' && s[3] && !/^(output|receive|paid)/.test(s[3])) {
        ready.push({ act: s[3], what: ACTION_LABEL[s[3].split(':')[0]], for: `${o.id}, ${o.cust}`, module: s[2] });
      }
    }
  }
  f.pos.filter((p) => !p.got && p.due < t).forEach((p) => routine.push({ act: `receive:${p.id}`, what: 'Delivery overdue', for: `${p.id}, ${f.materials[p.mat]?.name}`, module: 'purchase' }));
  if (waiting.leave) routine.push({ act: '', view: 'leave', what: 'Leave requests to decide', for: `${waiting.leave} ${waiting.leave > 1 ? 'requests' : 'request'}`, module: 'people' });
  if (waiting.corrections) routine.push({ act: '', view: 'attendance', what: 'Attendance corrections to decide', for: `${waiting.corrections} ${waiting.corrections > 1 ? 'requests' : 'request'}`, module: 'people' });
  if (waiting.claims) routine.push({ act: '', view: 'reimbursements', what: 'Claims to decide', for: `${waiting.claims} ${waiting.claims > 1 ? 'claims' : 'claim'}`, module: 'people' });
  const run = waiting.run;
  if (!run || ['draft', 'pending_approval'].includes(String(run.status))) routine.push({ act: '', view: 'payruns', what: run ? 'Approve payroll' : 'Start payroll', for: monthName(t.slice(0, 7)), module: 'people' });

  const invoiced = f.orders.filter((o) => o.inv);
  const bills = pos.filter((p) => p.got);
  const salaries = run ? { month: String(run.period), status: String(run.status), people: Number(run.employeeCount ?? 0), amount: r2(Number(run.totals?.netPaise ?? 0) / 100) } : null;
  return {
    setUp: true as const,
    today: t,
    month: monthName(t.slice(0, 7)),
    company: company?.name ?? '',
    need: f.need,
    lineNames: f.lines,
    skillNames: f.skillNames,
    orders, wos, lines, materials, finished, pos, insp, machines, products,
    jobs: f.jobs,
    suppliers: f.suppliers,
    people,
    tasks: { stop: [...stop.values()], ready, routine },
    sowaka: { leave: waiting.leave, corrections: waiting.corrections, claims: waiting.claims, run: salaries },
    finance: {
      invoiced: sum(invoiced, R.val),
      toCollect: sum(invoiced.filter((o) => !o.inv!.paid), R.val),
      billsToPay: sum(bills.filter((p) => !p.paid), (p) => p.value),
      labour,
    },
  };
}

// ———————————————————————————————————————————— changes

const STRONG = (s: unknown, max = 60) => (typeof s === 'string' ? s.trim().slice(0, max) : '');
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const nid = (f: Factory, k: keyof Factory['seq'], p: string) => `${p}-${f.seq[k]++}`;

/**
 * One step on the factory (what each button does). Reads the record, applies the change with the same
 * rules the board shows, and writes it back only if no one changed it meanwhile. Returns what to tell HR
 * and the order the change was about (the panel stays on it).
 */
export async function act(org: string, action: string, b: Record<string, unknown>): Promise<{ message: string; order?: string }> {
  const raw = await erpFactory().findOne({ org });
  if (!raw) throw new ErpError(404, 'ERP is not set up for this company yet');
  const { _id, prev: _prev, ...rest } = raw as Factory & { _id: unknown };
  void _id; void _prev;
  const f = rest as Factory;
  const before = JSON.stringify(f);
  const t = today();
  const people = await peopleToday(org, f, t);
  const R = rules(f, people, t);
  const id = STRONG(b.id, 40);
  const out = (message: string, order?: string) => ({ message, order });
  let res: { message: string; order?: string };

  switch (action) {
    case 'crew': {
      const l = id;
      if (!f.lines.includes(l)) throw new ErpError(400, 'Pick a line');
      const who = (Array.isArray(b.who) ? b.who : []).filter((x): x is string => typeof x === 'string').slice(0, 20);
      if (!who.length) throw new ErpError(400, 'Choose at least one person.');
      const ok = new Set(R.candidates(l).map((p) => p.userId));
      const ps = who.map((u) => people.find((p) => p.userId === u)).filter((p): p is Person => !!p && ok.has(p.userId));
      if (ps.length !== who.length) throw new ErpError(400, 'Someone chosen can no longer be moved. Open the panel again.');
      for (const x of f.lines) if (x !== l && ps.some((p) => p.team === x) && R.crew(x).length - ps.filter((p) => p.team === x).length < f.need) throw new ErpError(400, `${x} would be left short. Choose fewer people from it.`);
      if (f.moves.date !== t) f.moves = { date: t, to: {} };
      for (const p of ps) f.moves.to[p.userId] = l;
      res = out(`${ps.length} moved to ${l} for today. Production is updated.`);
      break;
    }
    case 'assign': {
      const j = f.jobs.find((x) => x.id === id);
      if (!j || j.done) throw new ErpError(400, 'That job is closed');
      const tech = R.certified('fix').find((p) => p.userId === b.tech);
      if (!tech) throw new ErpError(400, 'Pick a technician who is in today and certified for machine repair');
      j.by = tech.name;
      res = out(`${tech.name} is assigned to ${j.mach}.`);
      break;
    }
    case 'fixed': {
      const j = f.jobs.find((x) => x.id === id);
      if (!j || j.done) throw new ErpError(400, 'That job is closed');
      if (!j.by) throw new ErpError(400, 'Assign a technician first');
      const m = f.machines.find((x) => x.name === j.mach);
      j.done = t;
      if (m) m.last = t;
      res = out(j.kind === 'Breakdown' ? `${j.mach} is working again${m ? ` on ${m.line}` : ''}.` : `Service on ${j.mach} is done.`);
      break;
    }
    case 'buy': {
      const m = STRONG(b.mat, 30), q = Math.round(Number(b.qty));
      if (!f.materials[m]) throw new ErpError(400, 'Pick a material');
      if (!(q > 0) || q > 1e6) throw new ErpError(400, 'Enter a quantity');
      const lead = f.suppliers.find((s) => s.name === f.materials[m].sup)?.leadDays ?? 0;
      const po = { id: nid(f, 'po', 'PO'), mat: m, qty: q, due: addDays(t, lead), got: null, paid: false };
      f.pos.push(po);
      res = out(`${po.id} sent to ${f.materials[m].sup}.`);
      break;
    }
    case 'receive': {
      const p = f.pos.find((x) => x.id === id);
      if (!p || p.got) throw new ErpError(400, 'That delivery is already in');
      p.got = t; p.paid = false;
      f.stock[p.mat] = r2((f.stock[p.mat] ?? 0) + p.qty);
      res = out('Stock is updated and the bill is in Finance.');
      break;
    }
    case 'output': {
      const w = f.wos.find((x) => x.id === id);
      if (!w) throw new ErpError(404, 'Work order not found');
      const o = R.O(w.so), bom = f.products[o.prod].bom;
      const s = R.steps(o);
      if (s.Production[3] !== `output:${w.id}`) throw new ErpError(400, s.Production[0] === 'bad' ? `${w.line} is stopped: ${s.Production[1].toLowerCase()}` : s.Crew[0] === 'bad' ? `${w.line} is ${s.Crew[1]}` : 'This work order is not running');
      if (s.Crew[0] === 'bad') throw new ErpError(400, `${w.line} is ${s.Crew[1]}. Fill the crew first.`);
      const mx = Math.min(R.left(w), ...Object.entries(bom).map(([m, k]) => Math.floor((f.stock[m] ?? 0) / k)));
      const n = Math.round(Number(b.n));
      if (!(n > 0)) throw new ErpError(400, 'Enter the units made');
      if (n > mx) throw new ErpError(400, `At most ${num(mx)} can be logged with the material in stock`);
      w.made += n;
      for (const [m, k] of Object.entries(bom)) f.stock[m] = r2((f.stock[m] ?? 0) - k * n);
      f.made[t.slice(0, 7)] = (f.made[t.slice(0, 7)] ?? 0) + n;
      const done = R.left(w) <= 0;
      if (done) f.insp.push({ id: nid(f, 'qi', 'QI'), wo: w.id, res: 'Waiting', by: '', date: t, rej: 0 });
      res = out(done ? 'Finished. Sent to Quality for inspection.' : `${num(n)} units logged and material used.`, o.id);
      break;
    }
    case 'inspect': {
      const i = f.insp.find((x) => x.id === id);
      if (!i || i.res !== 'Waiting') throw new ErpError(400, 'That inspection is already recorded');
      const w = f.wos.find((x) => x.id === i.wo)!, o = R.O(w.so);
      const who = R.certified('el').find((p) => p.userId === b.insp);
      if (!who) throw new ErpError(400, 'Pick an inspector who is in today and certified for pump testing');
      const n = Math.max(0, Math.round(Number(b.rej) || 0));
      if (n > o.qty) throw new ErpError(400, 'More rejected than made');
      i.by = who.name; i.date = t; i.rej = n; i.res = n ? 'Rework' : 'Passed';
      if (n) { i.why = STRONG(b.why, 40) || 'Rejected'; w.made -= n; }
      res = out(n ? `${n} units sent back to ${w.line}.` : 'Passed. Ready to dispatch.', o.id);
      break;
    }
    case 'dispatch': {
      const o = f.orders.find((x) => x.id === id);
      if (!o || R.steps(o).Dispatch[3] !== `dispatch:${o.id}`) throw new ErpError(400, 'This order is not ready to dispatch');
      o.sent = t;
      res = out('Dispatched. Finance can invoice it now.', o.id);
      break;
    }
    case 'invoice': {
      const o = f.orders.find((x) => x.id === id);
      if (!o || !o.sent || o.inv) throw new ErpError(400, 'This order cannot be invoiced now');
      o.inv = { id: nid(f, 'inv', 'INV'), date: t, paid: false };
      res = out(`${o.inv.id} created.`, o.id);
      break;
    }
    case 'paid': {
      const o = f.orders.find((x) => x.id === id);
      if (!o?.inv || o.inv.paid) throw new ErpError(400, 'Nothing to collect on this order');
      o.inv.paid = true;
      res = out('Payment recorded.', o.id);
      break;
    }
    case 'paybill': {
      const p = f.pos.find((x) => x.id === id);
      if (!p?.got || p.paid) throw new ErpError(400, 'Nothing to pay on this bill');
      p.paid = true;
      res = out('Bill marked as paid.');
      break;
    }
    case 'neworder': {
      const cust = STRONG(b.cust, 50), prod = STRONG(b.prod, 20), qty = Math.round(Number(b.qty));
      if (!cust) throw new ErpError(400, 'Enter a customer name.');
      if (!f.products[prod]) throw new ErpError(400, 'Pick a product');
      if (!(qty > 0) || qty > 20000) throw new ErpError(400, 'Enter between 1 and 20,000 units');
      if (!isDay(b.due) || b.due < t) throw new ErpError(400, 'Pick a due date from today on');
      const o = { id: nid(f, 'so', 'SO'), cust, prod, qty, due: b.due, sent: null, inv: null };
      f.orders.push(o);
      res = out(`${o.id} created.`, o.id);
      break;
    }
    case 'newwo': {
      const so = STRONG(b.so, 20), line = STRONG(b.line, 30);
      const o = f.orders.find((x) => x.id === so);
      if (!o || R.woOf(o)) throw new ErpError(400, 'Pick an order without a work order');
      if (!f.lines.includes(line)) throw new ErpError(400, 'Pick a line');
      f.wos.push({ id: nid(f, 'wo', 'WO'), so, line, made: 0 });
      res = out('Work order created. Material is checked against stock.', so);
      break;
    }
    case 'undo': {
      const kept = await erpFactory().findOne({ org }, { projection: { prev: 1, rev: 1 } });
      if (!kept?.prev) throw new ErpError(400, 'Nothing to undo');
      const back = JSON.parse(kept.prev) as Factory;
      const r = await erpFactory().updateOne({ org, rev: kept.rev }, { $set: { ...back, org, rev: kept.rev + 1, updatedAt: new Date() }, $unset: { prev: '' } });
      if (!r.matchedCount) throw new ErpError(409, 'Someone changed this meanwhile. Nothing was undone.');
      return { message: 'Undone' };
    }
    default:
      throw new ErpError(400, 'That step is not available here');
  }

  const r = await erpFactory().updateOne({ org, rev: f.rev }, { $set: { ...f, rev: f.rev + 1, prev: before, updatedAt: new Date() } });
  if (!r.matchedCount) throw new ErpError(409, 'Someone changed this meanwhile. Look again and retry.');
  return res;
}

// ———————————————————————————————————————————— the demo factory

/** Day offsets from today, so the demo always reads as this week. */
export function demoFactory(org: string, skills: Record<string, string[]>, t = today()): Factory {
  const day = (n: number) => addDays(t, n);
  const m = t.slice(0, 7);
  return {
    org, rev: 1, seededOn: t, need: 8, lines: ['Line 1', 'Line 2', 'Line 3'], overhead: 620,
    products: {
      HP1: { name: '1 HP water pump', price: 8250, bom: { wire: 2.88, casing: 1, shaft: 1, bearing: 1, steel: 5.2, base: 2.6 } },
      HP05: { name: '0.5 HP water pump', price: 6750, bom: { wire: 2.4, casing: 1, shaft: 1, bearing: 1, steel: 5.2, base: 2.6 } },
      SUB1: { name: '1 HP submersible pump', price: 9920, bom: { wire: 3.12, casing: 2, shaft: 1, bearing: 1, steel: 5.2 } },
    },
    materials: {
      wire: { name: 'Copper wire', unit: 'kg', cost: 1000, min: 1200, sup: 'Shree Copper Works', step: 200 },
      casing: { name: 'Pump casings', unit: 'pcs', cost: 650, min: 800, sup: 'Deccan Castings', step: 100 },
      shaft: { name: 'Motor shafts', unit: 'pcs', cost: 700, min: 1200, sup: 'Western Shafts', step: 100 },
      bearing: { name: 'Bearing sets', unit: 'sets', cost: 180, min: 800, sup: 'Prime Bearings India', step: 100 },
      steel: { name: 'Steel sheet', unit: 'kg', cost: 85, min: 4000, sup: 'Bharat Steel Supply', step: 500 },
      base: { name: 'Base plates', unit: 'kg', cost: 110, min: 1500, sup: 'Bharat Steel Supply', step: 500 },
    },
    suppliers: [
      { name: 'Shree Copper Works', supplies: 'Copper wire', leadDays: 5, onTime: 91 },
      { name: 'Deccan Castings', supplies: 'Pump casings', leadDays: 4, onTime: 97 },
      { name: 'Western Shafts', supplies: 'Motor shafts', leadDays: 4, onTime: 82 },
      { name: 'Prime Bearings India', supplies: 'Bearing sets', leadDays: 7, onTime: 95 },
      { name: 'Bharat Steel Supply', supplies: 'Steel sheet, base plates', leadDays: 6, onTime: 93 },
    ],
    skillNames: { string: 'Coil winding', lam: 'Press operation', el: 'Pump testing', fix: 'Machine repair' },
    skills,
    moves: { date: t, to: {} },
    made: { [prevMonth(m)]: 3640, [m]: 1200 },
    seq: { so: 8017, wo: 1046, po: 2212, qi: 5016, inv: 3105, mt: 3014 },
    orders: [
      { id: 'SO-8008', cust: 'Kaveri Infra', prod: 'SUB1', qty: 200, due: day(-12), sent: day(-13), inv: { id: 'INV-3103', date: day(-13), paid: true } },
      { id: 'SO-8009', cust: 'Greenfield Agro', prod: 'HP1', qty: 350, due: day(-6), sent: day(-7), inv: { id: 'INV-3104', date: day(-7), paid: false } },
      { id: 'SO-8010', cust: 'Metro Hardware', prod: 'HP05', qty: 500, due: day(-1), sent: day(-1), inv: null },
      { id: 'SO-8011', cust: 'Anand Traders', prod: 'HP1', qty: 450, due: day(1), sent: null, inv: null },
      { id: 'SO-8013', cust: 'Anand Traders', prod: 'HP05', qty: 600, due: day(2), sent: null, inv: null },
      { id: 'SO-8012', cust: 'Metro Hardware', prod: 'HP1', qty: 800, due: day(3), sent: null, inv: null },
      { id: 'SO-8014', cust: 'Greenfield Agro', prod: 'SUB1', qty: 500, due: day(4), sent: null, inv: null },
      { id: 'SO-8015', cust: 'Kaveri Infra', prod: 'HP1', qty: 400, due: day(11), sent: null, inv: null },
      { id: 'SO-8016', cust: 'Northway Stores', prod: 'HP05', qty: 300, due: day(14), sent: null, inv: null },
    ],
    wos: [
      { id: 'WO-1037', so: 'SO-8008', line: 'Line 3', made: 200 }, { id: 'WO-1038', so: 'SO-8009', line: 'Line 1', made: 350 },
      { id: 'WO-1039', so: 'SO-8010', line: 'Line 2', made: 500 }, { id: 'WO-1041', so: 'SO-8011', line: 'Line 1', made: 450 },
      { id: 'WO-1043', so: 'SO-8013', line: 'Line 2', made: 600 }, { id: 'WO-1042', so: 'SO-8012', line: 'Line 1', made: 640 },
      { id: 'WO-1044', so: 'SO-8014', line: 'Line 3', made: 180 }, { id: 'WO-1045', so: 'SO-8015', line: 'Line 1', made: 0 },
    ],
    insp: [
      { id: 'QI-5010', wo: 'WO-1037', res: 'Passed', by: '', date: day(-14), rej: 0 },
      { id: 'QI-5011', wo: 'WO-1038', res: 'Passed', by: '', date: day(-8), rej: 0 },
      { id: 'QI-5012', wo: 'WO-1039', res: 'Rework', by: '', date: day(-3), rej: 9, why: 'Paint scratch' },
      { id: 'QI-5013', wo: 'WO-1039', res: 'Passed', by: '', date: day(-2), rej: 0 },
      { id: 'QI-5014', wo: 'WO-1041', res: 'Passed', by: '', date: day(-1), rej: 0 },
      { id: 'QI-5015', wo: 'WO-1043', res: 'Waiting', by: '', date: t, rej: 0 },
    ],
    stock: { wire: 1600, casing: 1500, shaft: 1100, bearing: 1840, steel: 6000, base: 2400 },
    pos: [
      { id: 'PO-2207', mat: 'casing', qty: 900, due: day(-5), got: day(-5), paid: false },
      { id: 'PO-2206', mat: 'steel', qty: 4000, due: day(-9), got: day(-8), paid: true },
      { id: 'PO-2208', mat: 'shaft', qty: 1000, due: day(-2), got: null, paid: false },
      { id: 'PO-2210', mat: 'bearing', qty: 800, due: day(1), got: null, paid: false },
    ],
    machines: ([['Winder 1', 'Line 1', 98, -18], ['Press 1', 'Line 1', 97, -9], ['Winder 2', 'Line 2', 99, -15], ['Press 2', 'Line 2', 96, -22], ['Winder 3', 'Line 3', 95, -11], ['Press 3', 'Line 3', 84, -34]] as const)
      .map(([name, line, up, s]) => ({ name, line, up, last: day(s) })),
    jobs: [
      { id: 'MT-3011', mach: 'Press 3', what: 'Temperature control fault', kind: 'Breakdown', due: t, by: '', done: null },
      { id: 'MT-3012', mach: 'Winder 1', what: 'Belt check', kind: 'Planned', due: day(2), by: '', done: null },
      { id: 'MT-3013', mach: 'Press 2', what: 'Hydraulic oil change', kind: 'Planned', due: day(6), by: '', done: null },
      { id: 'MT-3009', mach: 'Winder 3', what: 'Wire feed jam', kind: 'Breakdown', due: day(-11), by: '', done: day(-11) },
    ],
    updatedAt: new Date(),
  };
}

/**
 * Start the demo factory again from today (Demo settings › Reset demo data). Who is certified for what is
 * kept; everything else starts over. Names on past inspections and jobs come from the company's own people.
 */
export async function resetFactory(org: string): Promise<{ message: string }> {
  const old = await erpFactory().findOne({ org }, { projection: { skills: 1, rev: 1 } });
  if (!old) throw new ErpError(404, 'ERP is not set up for this company yet');
  const f = demoFactory(org, old.skills ?? {});
  const people = await peopleToday(org, f);
  const by = (k: string, i: number) => { const a = people.filter((p) => p.skills.includes(k)); return a.length ? a[i % a.length].name : ''; };
  f.insp.forEach((x, i) => { if (x.res !== 'Waiting') x.by = by('el', i); });
  f.jobs.forEach((j, i) => { if (j.kind === 'Planned' || j.done) j.by = by('fix', i); });
  f.rev = (old.rev ?? 0) + 1;
  await erpFactory().replaceOne({ org }, f);
  return { message: 'Demo data is reset.' };
}
