/**
 * Sowaka ERP (features.erp): the demo factory sets up, the board joins the modules, and every step on the
 * dashboard works through the API, with people, attendance, leave and pay read from Sowaka itself.
 *
 *   npm run erp:check      (a scratch database: MONGODB_DB=erp_scratch; point MONGODB_URI at a local throwaway mongod)
 *
 * Builds a small company (shop-floor departments, a pay run with payslips, a pending leave), runs the setup
 * script (scripts/erp-factory-setup.ts) with today's punches, then follows an order from a stopped line to
 * payment: fill the crew, fix the machine, log output, inspect, dispatch, invoice, collect. Also buying,
 * new orders and work orders, undo, reset, the setup's undo, and who may not see it.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readdirSync, unlinkSync } from 'node:fs';
import type { Server } from 'node:http';
import path from 'node:path';
import { app } from '../app';
import { attendanceRecords, authSessions, closeDb, companies, connectDb, getDb, leaves, payrollRuns, payslips, users } from '../config/db';
import type { User } from '../models/user.model';
import { hashSessionToken } from '../services/auth.service';
import { today } from '../services/erp.service';

const PORT = Number(process.env.ERP_CHECK_PORT ?? 4098);
const ORG = 'erpcheck';

let passed = 0, failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail).slice(0, 500)}`}`); }
}

const tokens: Record<string, string> = {};
let base = '/api';
type Answer = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(method: string, p: string, opts: { as?: string; body?: unknown } = {}): Promise<Answer> {
  const res = await fetch(`http://127.0.0.1:${PORT}${base}${p}`, {
    method, headers: { 'content-type': 'application/json', ...(opts.as ? { authorization: `Bearer ${tokens[opts.as]}` } : {}) },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const person = (userId: string, org: string, extra: Partial<User> = {}): User => ({
  userId, name: userId.replace(/^\w/, (c) => c.toUpperCase()), email: `${userId}@x.test`, org, lifecycleStatus: 'active', role: 'employee', employeeId: userId.toUpperCase(), ...extra,
} as User);
const setup = (...args: string[]) => execFileSync(process.execPath, ['--import', 'tsx', path.join(__dirname, 'erp-factory-setup.ts'), ...args], { env: { ...process.env, MONGODB_DB: getDb().databaseName }, encoding: 'utf8', cwd: process.cwd() });

(async () => {
  let server: Server | undefined;
  try {
    await connectDb();
    if (!/scratch/.test(getDb().databaseName)) throw new Error(`refusing to run against ${getDb().databaseName}`);
    await getDb().dropDatabase();
    await connectDb();
    await companies().insertMany([{ id: ORG, name: 'ERP Check Co', features: { erp: true } }, { id: 'plainco', name: 'Plain Co' }] as never);
    const floor = [
      ...Array.from({ length: 20 }, (_, i) => person(`prod${String(i).padStart(2, '0')}`, ORG, { department: 'Production', designation: 'Engineer', joiningDate: new Date(Date.UTC(2020, 0, 1 + i)) } as Partial<User>)),
      ...Array.from({ length: 14 }, (_, i) => person(`store${String(i).padStart(2, '0')}`, ORG, { department: 'Stores', designation: 'Designer', joiningDate: new Date(Date.UTC(2020, 1, 1 + i)) } as Partial<User>)),
      ...Array.from({ length: 12 }, (_, i) => person(`qual${String(i).padStart(2, '0')}`, ORG, { department: 'Quality', designation: 'Marketer', joiningDate: new Date(Date.UTC(2020, 2, 1 + i)) } as Partial<User>)),
    ];
    await users().insertMany([
      person('hr', ORG, { dashboardAccess: true, dashboardAdmin: true, department: 'HR' }),
      person('leaveonly', ORG, { dashboardAccess: true, dashboardTabs: ['leave'], department: 'HR' } as Partial<User>),
      person('erponly', ORG, { dashboardAccess: true, dashboardTabs: ['erp'], department: 'Finance' } as Partial<User>),
      person('buyer', ORG, { department: 'Purchase', designation: 'Product Manager' }),
      person('seller', ORG, { department: 'Sales', designation: 'Sales Manager' }),
      ...floor,
      person('plainhr', 'plainco', { dashboardAccess: true, dashboardAdmin: true }),
    ]);
    const now = new Date();
    for (const userId of ['hr', 'leaveonly', 'erponly', 'plainhr']) {
      tokens[userId] = randomBytes(24).toString('hex');
      await authSessions().insertOne({ tokenHash: hashSessionToken(tokens[userId]), userId, createdAt: now, expiresAt: new Date(Date.now() + 3_600_000) });
    }
    const t = today();
    const last = (() => { const d = new Date(`${t.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); })();
    const run = await payrollRuns().insertOne({ org: ORG, period: last, runType: 'regular', status: 'paid', employeeCount: floor.length, totals: { grossPaise: 0, employeeDeductionsPaise: 0, netPaise: 0, reimbursementsPaise: 0, employerCostPaise: 0 }, createdByUserId: 'hr', createdAt: now, updatedAt: now } as never);
    // Every floor person costs ₹30,000 a month.
    await payslips().insertMany(floor.map((u) => ({ org: ORG, runId: run.insertedId.toHexString(), period: last, userId: u.userId, employeeName: u.name, employerCostPaise: 3_000_000 })) as never);
    await payrollRuns().insertOne({ org: ORG, period: t.slice(0, 7), runType: 'regular', status: 'draft', employeeCount: 50, totals: { grossPaise: 0, employeeDeductionsPaise: 0, netPaise: 150_000_000, reimbursementsPaise: 0, employerCostPaise: 0 }, createdByUserId: 'hr', createdAt: now, updatedAt: now } as never);
    await leaves().insertOne({ org: ORG, userId: 'seller', type: 'casual', startDate: new Date(`${t}T00:00:00Z`), endDate: new Date(`${t}T00:00:00Z`), days: 1, status: 'pending', reason: 'x', createdAt: now, updatedAt: now } as never);

    console.log('Setting up the demo factory');
    let out = setup('--org', ORG);
    ok('a dry run writes nothing', /Dry run/.test(out) && !(await getDb().collection('erp_factory').findOne({ org: ORG })), out);
    ok('a real company is refused', (() => { try { setup('--org', 'convrse'); return false; } catch { return true; } })());
    out = setup('--org', ORG, '--punch-today', '--apply');
    console.log(out.split('\n').map((l) => `       ${l}`).join('\n'));
    const manifest = readdirSync(process.cwd()).find((f) => f.startsWith(`erp-factory-manifest-${ORG}-`));
    ok('it saved a manifest', !!manifest);
    const lead = await users().findOne({ org: ORG, department: 'Line 1', designation: 'Line lead' });
    ok('people now have factory teams in Sowaka', !!lead && (await users().countDocuments({ org: ORG, department: 'Line 2' })) === 10 && (await users().countDocuments({ org: ORG, department: 'Office' })) === 2);
    ok('the purchase team got purchase roles', (await users().findOne({ org: ORG, userId: 'buyer' }))?.designation === 'Purchase Manager');
    ok('today\'s crews are punched in', (await attendanceRecords().countDocuments({ org: ORG, workDate: t })) === 39);

    server = app.listen(PORT);
    await new Promise((r) => setTimeout(r, 300));
    if ((await call('GET', '/admin/erp/board', { as: 'hr' })).status === 404) base = '';

    console.log('Who may see it');
    ok('a company without the switch gets 403', (await call('GET', '/admin/erp/board', { as: 'plainhr' })).status === 403);
    ok('someone without the ERP tab gets 403', (await call('GET', '/admin/erp/board', { as: 'leaveonly' })).status === 403);
    ok('someone given only the ERP tab gets in', (await call('GET', '/admin/erp/board', { as: 'erponly' })).status === 200);

    const B = async () => (await call('GET', '/admin/erp/board', { as: 'hr' })).body.data;
    const act = (body: Record<string, unknown>) => call('POST', '/admin/erp/act', { as: 'hr', body });
    let b = await B();
    console.log('The board');
    ok('it is set up with 9 orders and 3 lines', b?.setUp === true && b.orders.length === 9 && b.lines.length === 3, b && { setUp: b.setUp });
    const line = (n: string) => b.lines.find((l: { name: string }) => l.name === n);
    ok('Line 3 is 2 people short and its press is down', line('Line 3').gap === 2 && line('Line 3').down?.mach === 'Press 3', line('Line 3'));
    ok('Line 1 and 2 have full crews', line('Line 1').gap === 0 && line('Line 2').gap === 0 && line('Line 2').crewIn === 10);
    const o14 = () => b.orders.find((o: { id: string }) => o.id === 'SO-8014');
    ok('SO-8014 is stopped by crew and machine', o14().steps.Crew[0] === 'bad' && o14().steps.Production[0] === 'bad' && o14().next === 'crew:Line 3', o14().steps);
    ok('SO-8015 is short of copper wire', b.orders.find((o: { id: string }) => o.id === 'SO-8015').steps.Material[1] === 'Copper wire short');
    ok('what stops orders is listed once each', b.tasks.stop.map((x: { act: string }) => x.act).sort().join() === ['buy:wire', 'crew:Line 3', 'job:MT-3011'].sort().join(), b.tasks.stop);
    ok('Sowaka\'s pending leave and draft payroll are on the routine list', b.tasks.routine.some((x: { view?: string }) => x.view === 'leave') && b.tasks.routine.some((x: { view?: string }) => x.view === 'payruns'), b.tasks.routine);
    ok('labour per unit comes from last month\'s payslips', b.finance.labour?.perUnit === Math.round((27 * 30000 / 3640) * 100) / 100 && b.finance.labour.people === 27, b.finance.labour);
    ok('product margin = price - material - labour - overhead', (() => { const p = b.products[0]; return Math.abs(p.margin - (p.price - p.matCost - p.labour - p.overhead)) < 0.01; })(), b.products[0]);
    ok('salaries in Finance are this month\'s pay run', b.sowaka.run?.status === 'draft' && b.sowaka.run.amount === 1_500_000, b.sowaka.run);
    ok('inspectors have names from the company', b.insp.find((i: { id: string }) => i.id === 'QI-5010').by !== '');

    console.log('A person\'s day comes from Sowaka');
    const l1 = b.people.filter((p: { team: string; status: string }) => p.team === 'Line 1' && p.status === 'In');
    await leaves().insertOne({ org: ORG, userId: l1[1].userId, type: 'casual', startDate: new Date(`${t}T00:00:00Z`), endDate: new Date(`${t}T00:00:00Z`), days: 1, status: 'approved', reason: 'x', createdAt: now, updatedAt: now } as never);
    await getDb().collection('attendance_overrides').insertOne({ org: ORG, userId: l1[2].userId, workDate: t, status: 'absent', setByUserId: 'hr', setAt: now });
    await call('POST', '/admin/erp/act', { as: 'hr', body: { action: 'nothing' } }); // any write drops the kept board
    b = await B();
    const st = (u: string) => b.people.find((p: { userId: string }) => p.userId === u).status;
    ok('approved leave reads as On leave, HR\'s absent mark as Absent', st(l1[1].userId) === 'On leave' && st(l1[2].userId) === 'Absent');
    ok('Line 1 is now 2 short', line('Line 1').gap === 2, line('Line 1'));
    await leaves().deleteMany({ userId: l1[1].userId });
    await getDb().collection('attendance_overrides').deleteMany({ org: ORG });

    console.log('Following SO-8014 from a stopped line to payment');
    await act({ action: 'nothing' });
    b = await B();
    const l2 = b.people.filter((p: { team: string; skills: string[]; role: string }) => p.team === 'Line 2' && p.skills.includes('lam') && p.role !== 'Line lead');
    let a = await act({ action: 'crew', id: 'Line 3', who: [] });
    ok('moving no one is refused', a.status === 400);
    a = await act({ action: 'crew', id: 'Line 3', who: [lead!.userId] });
    ok('a line lead cannot be moved', a.status === 400);
    a = await act({ action: 'crew', id: 'Line 3', who: l2.slice(0, 2).map((p: { userId: string }) => p.userId) });
    b = await B();
    ok('two certified people move from Line 2 for today', a.status === 200 && line('Line 3').gap === 0 && line('Line 2').crewIn === 8, a.body);
    ok('Production now waits on the machine', o14().next === 'job:MT-3011', o14().steps);
    const tech = b.people.find((p: { skills: string[]; status: string }) => p.skills.includes('fix') && p.status === 'In');
    ok('marking fixed before anyone is assigned is refused', (await act({ action: 'fixed', id: 'MT-3011' })).status === 400);
    a = await act({ action: 'assign', id: 'MT-3011', tech: tech.userId });
    ok('a certified technician is assigned', a.status === 200);
    a = await act({ action: 'fixed', id: 'MT-3011' });
    b = await B();
    ok('the press works again and Line 3 runs', a.status === 200 && line('Line 3').ok && o14().steps.Production[3] === 'output:WO-1044', o14().steps);
    const wireBefore = b.materials.find((m: { key: string }) => m.key === 'wire').stock;
    ok('more than the material allows cannot be logged', (await act({ action: 'output', id: 'WO-1044', n: 5000 })).status === 400);
    a = await act({ action: 'output', id: 'WO-1044', n: 320 });
    b = await B();
    ok('logging the rest finishes it and sends it to Quality', a.status === 200 && o14().stage === 'In inspection' && o14().steps.Quality[0] === 'now', { a: a.body, s: o14().steps });
    ok('material was used', Math.abs(b.materials.find((m: { key: string }) => m.key === 'wire').stock - (wireBefore - 320 * 3.12)) < 0.01);
    const qi = o14().steps.Quality[3].split(':')[1];
    const insp = b.people.find((p: { skills: string[]; status: string }) => p.skills.includes('el') && p.status === 'In');
    ok('an inspector who is not certified is refused', (await act({ action: 'inspect', id: qi, insp: tech.userId, rej: 0 })).status === 400);
    a = await act({ action: 'inspect', id: qi, insp: insp.userId, rej: 10, why: 'Casing leak' });
    b = await B();
    ok('rejects go back to the line', a.status === 200 && o14().wo.made === 490 && o14().stage === 'In production');
    await act({ action: 'output', id: 'WO-1044', n: 10 });
    b = await B();
    a = await act({ action: 'inspect', id: o14().steps.Quality[3].split(':')[1], insp: insp.userId, rej: 0 });
    b = await B();
    ok('it passes the second time', a.status === 200 && o14().stage === 'Ready to dispatch');
    ok('it cannot be invoiced before dispatch', (await act({ action: 'invoice', id: 'SO-8014' })).status === 400);
    a = await act({ action: 'dispatch', id: 'SO-8014' });
    a = await act({ action: 'invoice', id: 'SO-8014' });
    b = await B();
    ok('dispatched and invoiced', a.status === 200 && o14().stage === 'Invoiced' && /^INV-/.test(o14().inv.id));
    a = await act({ action: 'paid', id: 'SO-8014' });
    b = await B();
    ok('paid', a.status === 200 && o14().stage === 'Paid' && o14().steps.Payment[0] === 'done');

    console.log('Buying, new orders, undo and reset');
    a = await act({ action: 'buy', mat: 'wire', qty: 2000 });
    b = await B();
    const po = b.pos.at(-1);
    ok('a purchase order goes to the material\'s supplier', a.status === 200 && po.mat === 'wire' && po.sup === 'Shree Copper Works' && po.status === 'On the way');
    ok('SO-8015 now waits on that order', b.orders.find((o: { id: string }) => o.id === 'SO-8015').steps.Material[1] === 'On order');
    const stockBefore = b.materials.find((m: { key: string }) => m.key === 'wire').stock;
    a = await act({ action: 'receive', id: po.id });
    b = await B();
    ok('receiving adds stock and makes a bill', Math.abs(b.materials.find((m: { key: string }) => m.key === 'wire').stock - (stockBefore + 2000)) < 0.01 && b.finance.billsToPay > 0);
    a = await act({ action: 'neworder', cust: 'Test Co', prod: 'HP1', qty: 100, due: t });
    const so = a.body.data?.order;
    ok('a new order is created', a.status === 200 && /^SO-/.test(so));
    ok('a new order in the past is refused', (await act({ action: 'neworder', cust: 'X', prod: 'HP1', qty: 1, due: '2020-01-01' })).status === 400);
    a = await act({ action: 'newwo', so, line: 'Line 2' });
    b = await B();
    ok('a work order is created on its line', a.status === 200 && b.wos.some((w: { so: string; line: string }) => w.so === so && w.line === 'Line 2') && b.orders.find((o: { id: string }) => o.id === so).stage === 'In production');
    a = await act({ action: 'undo' });
    b = await B();
    ok('undo takes the work order back', a.status === 200 && !b.wos.some((w: { so: string }) => w.so === so));
    ok('undo twice is refused', (await act({ action: 'undo' })).status === 400);
    a = await call('POST', '/admin/erp/reset', { as: 'hr' });
    b = await B();
    ok('reset starts the factory again', a.status === 200 && b.orders.length === 9 && line('Line 3').down);

    out = setup('--org', ORG, '--daily', '--apply');
    b = await B();
    ok('the daily run starts the factory again and keeps today\'s punches', /factory teams/.test(out) && b.orders.length === 9 && (await attendanceRecords().countDocuments({ org: ORG, workDate: t })) === 39, out);

    console.log('Undoing the setup');
    setup('--undo', manifest!, '--apply');
    ok('departments are back', (await users().findOne({ org: ORG, userId: lead!.userId }))?.department === 'Production' && (await users().countDocuments({ org: ORG, department: 'Line 1' })) === 0);
    ok('the punches and the factory are gone', (await attendanceRecords().countDocuments({ org: ORG, workDate: t })) === 0 && !(await getDb().collection('erp_factory').findOne({ org: ORG })));
    const gone = await call('GET', '/admin/erp/board', { as: 'hr' });
    ok('the board then says not set up', gone.body.data?.setUp === false, gone.body);
  } catch (error) {
    failed += 1;
    console.error(error);
  } finally {
    for (const f of readdirSync(process.cwd())) if (f.startsWith(`erp-factory-manifest-${ORG}-`)) unlinkSync(f);
    server?.close();
    await getDb().dropDatabase().catch(() => undefined);
    await closeDb();
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
  }
})();
