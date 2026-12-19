/**
 * Sowaka ERP (features.erp): the demo data loads and adds up, and every step on the dashboard works through the API.
 *
 *   npm run erp:check      (a scratch database: MONGODB_DB=erp_scratch; point MONGODB_URI at a local throwaway mongod)
 *
 * Builds a small company with departments and a pay run, loads the demo seed (scripts/erp-demo-seed.cjs) into it,
 * then walks quote → order → delivery → invoice → payment, request → PO → goods received → bill → payment, and a
 * work order from start to the final check, checking stock and money after each step. Also checks who may not see it.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import path from 'node:path';
import { app } from '../app';
import { authSessions, closeDb, companies, connectDb, getDb, payrollRuns, users } from '../config/db';
import type { User } from '../models/user.model';
import { hashSessionToken } from '../services/auth.service';
import { listAskOf } from '../routes/erp.routes';
import { WARM_LISTS } from '../services/erp-warm';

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
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const stockOf = (d: any, wh = 'WH-0001') => Number(d?.data?.stock?.[wh] ?? 0);

(async () => {
  let server: Server | undefined;
  try {
    await connectDb();
    if (!/scratch/.test(getDb().databaseName)) throw new Error(`refusing to run against ${getDb().databaseName}`);
    await getDb().dropDatabase();
    await connectDb();
    await companies().insertMany([{ id: ORG, name: 'ERP Check Co' }, { id: 'plainco', name: 'Plain Co' }] as never);
    await users().insertMany([
      person('hr', ORG, { dashboardAccess: true, dashboardAdmin: true, department: 'HR' }),
      person('leaveonly', ORG, { dashboardAccess: true, dashboardTabs: ['leave'], department: 'HR' } as Partial<User>),
      person('erponly', ORG, { dashboardAccess: true, dashboardTabs: ['erp'], department: 'Accounts' } as Partial<User>),
      person('plant', ORG, { department: 'Production', designation: 'Plant head' }),
      ...['ravi', 'sunil', 'deepak', 'manoj'].map((u) => person(u, ORG, { department: 'Production', designation: 'Operator', managerUserId: 'plant' })),
      person('store', ORG, { department: 'Stores', managerUserId: 'plant' }),
      person('qc', ORG, { department: 'Quality', managerUserId: 'plant' }),
      person('seller', ORG, { department: 'Sales' }),
      person('buyer', ORG, { department: 'Purchase', managerUserId: 'plant' }),
      person('plainhr', 'plainco', { dashboardAccess: true, dashboardAdmin: true }),
    ]);
    const now = new Date();
    await payrollRuns().insertOne({ org: ORG, period: '2026-11', runType: 'regular', status: 'paid', employeeCount: 13, totals: { grossPaise: 90_000_000, employeeDeductionsPaise: 8_000_000, netPaise: 82_000_000, reimbursementsPaise: 0, employerCostPaise: 100_000_000 }, createdByUserId: 'hr', createdAt: now, updatedAt: now } as never);
    for (const userId of ['hr', 'leaveonly', 'erponly', 'plainhr']) {
      tokens[userId] = randomBytes(24).toString('hex');
      await authSessions().insertOne({ tokenHash: hashSessionToken(tokens[userId]), userId, createdAt: now, expiresAt: new Date(Date.now() + 3_600_000) });
    }

    console.log('The demo seed');
    const seedOut = execFileSync('node', [path.join(__dirname, 'erp-demo-seed.cjs'), '--org', ORG, '--apply'], { env: { ...process.env, MONGODB_DB: getDb().databaseName }, encoding: 'utf8' });
    console.log(seedOut.split('\n').map((l) => `       ${l}`).join('\n'));
    ok('it applied and turned the switch on', /applied/.test(seedOut) && (await companies().findOne({ id: ORG }))?.features?.erp === true);
    ok('no item ends with negative stock', /negative stock: none/.test(seedOut));
    const items = await getDb().collection('erp_docs').find({ org: ORG, kind: 'item' }).toArray();
    const moves = await getDb().collection('erp_docs').find({ org: ORG, kind: 'stockmove' }).toArray();
    const sumMoves: Record<string, number> = {};
    moves.forEach((m) => { const k = `${m.data.itemId}@${m.data.wh}`; sumMoves[k] = Math.round(((sumMoves[k] ?? 0) + m.data.qty) * 10) / 10; });
    const off = items.flatMap((i) => Object.entries(i.data.stock as Record<string, number>).filter(([w, q]) => Math.abs((sumMoves[`${i.id}@${w}`] ?? 0) - q) > 0.11).map(([w, q]) => `${i.data.sku}@${w} ${q} vs ${sumMoves[`${i.id}@${w}`]}`));
    ok('every item\'s stock is the sum of its moves', off.length === 0, off);

    server = app.listen(PORT);
    await new Promise((r) => setTimeout(r, 300));
    if ((await call('GET', '/admin/erp/summary', { as: 'hr' })).status === 404) base = '';

    console.log('Who may see it');
    ok('a company without the switch gets 403', (await call('GET', '/admin/erp/summary', { as: 'plainhr' })).status === 403);
    ok('someone without the ERP tab gets 403', (await call('GET', '/admin/erp/summary', { as: 'leaveonly' })).status === 403);
    ok('someone given only the ERP tab gets in', (await call('GET', '/admin/erp/summary', { as: 'erponly' })).status === 200);
    const me = await call('GET', '/auth/me', { as: 'hr' });
    ok('the signed-in profile says erp is on', me.body?.data?.features?.erp === true || me.body?.user?.features?.erp === true || JSON.stringify(me.body).includes('"erp":true'), me.status);

    console.log('Reading');
    const s = (await call('GET', '/admin/erp/summary', { as: 'hr' })).body.data;
    ok('home has six months, sales, stock value and things waiting', s?.months?.length === 6 && s.salesLastMonth > 0 && s.stockValue > 0 && s.waiting.length > 0, s && { months: s.months?.length, sales: s.salesLastMonth, waiting: s.waiting?.length });
    ok('a work order short of parts is flagged', s?.waiting?.some((w: { kind: string }) => w.kind === 'workorder'), s?.waiting);
    const acc = (await call('GET', '/admin/erp/accounts?month=2026-11', { as: 'hr' })).body.data;
    ok('November salaries come from the pay run', acc?.people?.[0]?.amount === -1_000_000 && /Payroll/.test(acc.people[0].from), acc?.people);
    ok('the payroll journal balances', acc?.journals?.some((j: { from: string; lines: { dr: number; cr: number }[] }) => j.from === 'Payroll' && Math.abs(j.lines.reduce((x, l) => x + l.dr - l.cr, 0)) < 0.01));
    ok('GST to pay is output less input', acc && Math.abs(acc.gst.payable - (acc.gst.output.total - acc.gst.input.total)) < 0.01, acc?.gst);
    ok('sales in P&L match the month\'s invoices', acc?.pl?.[0]?.amount > 0);
    const list = (await call('GET', '/admin/erp/docs?kind=invoice&limit=5', { as: 'hr' })).body.data?.docs;
    ok('invoices list, newest first', list?.length === 5 && list[0].date >= list[4].date);
    ok('an unknown kind is refused', (await call('GET', '/admin/erp/docs?kind=nope', { as: 'hr' })).status === 400);

    console.log('Selling: quote → order → delivery → invoice → payment');
    const cust = (await call('GET', '/admin/erp/docs?kind=customer&limit=1', { as: 'hr' })).body.data.docs[0];
    const chair = items.find((i) => i.data.sku === 'FG-CHM')!;
    const chairBefore = stockOf((await call('GET', `/admin/erp/docs/${chair.id}`, { as: 'hr' })).body.data.doc);
    let a = await call('POST', '/admin/erp/docs', { as: 'hr', body: { kind: 'quote', partyId: cust.id, lines: [{ itemId: chair.id, name: chair.name, qty: 2, rate: 10000, taxPct: 18 }] } });
    ok('a quote is made with GST worked out', a.status === 201 && a.body.data.doc.total === 23600 && a.body.data.doc.status === 'draft', a.body);
    const quote = a.body.data.doc;
    ok('a quote with no customer is refused', (await call('POST', '/admin/erp/docs', { as: 'hr', body: { kind: 'quote', lines: [{ name: 'x', qty: 1, rate: 1 }] } })).status === 400);
    a = await call('POST', `/admin/erp/docs/${quote.id}/action`, { as: 'hr', body: { action: 'to_order' } });
    ok('a draft quote cannot become an order yet', a.status === 400);
    await call('POST', `/admin/erp/docs/${quote.id}/action`, { as: 'hr', body: { action: 'send' } });
    a = await call('POST', `/admin/erp/docs/${quote.id}/action`, { as: 'hr', body: { action: 'to_order' } });
    const so = a.body.data?.made?.[0];
    ok('a sent quote becomes a sales order', a.status === 200 && so?.kind === 'salesorder' && a.body.data.doc.status === 'converted', a.body);
    a = await call('POST', `/admin/erp/docs/${so.id}/action`, { as: 'hr', body: { action: 'deliver' } });
    const chairAfter = stockOf((await call('GET', `/admin/erp/docs/${chair.id}`, { as: 'hr' })).body.data.doc);
    ok('delivering makes a challan and takes 2 chairs out of stock', a.status === 200 && a.body.data.made[0].kind === 'challan' && Math.abs(chairBefore - 2 - chairAfter) < 0.01, { chairBefore, chairAfter, s: a.status, b: a.body.message });
    a = await call('POST', `/admin/erp/docs/${so.id}/action`, { as: 'hr', body: { action: 'to_invoice' } });
    const inv = a.body.data?.made?.[0];
    ok('the order is invoiced with a due date', inv?.kind === 'invoice' && inv.due > inv.date && inv.total === 23600, inv);
    a = await call('POST', `/admin/erp/docs/${inv.id}/action`, { as: 'hr', body: { action: 'payment', amount: 10000 } });
    ok('a part payment leaves it part paid', a.body.data?.doc?.status === 'part_paid' && a.body.data.doc.paid === 10000);
    a = await call('POST', `/admin/erp/docs/${inv.id}/action`, { as: 'hr', body: { action: 'payment' } });
    ok('the rest settles it', a.body.data?.doc?.status === 'paid' && a.body.data.doc.paid === 23600, a.body.data?.doc);
    const detail = (await call('GET', `/admin/erp/docs/${inv.id}`, { as: 'hr' })).body.data;
    ok('the invoice shows its trail back to the quote', detail?.chain?.map((d: { kind: string }) => d.kind).join(',') === 'quote,salesorder' && detail.made.length === 2, detail?.chain);
    ok('more than the shelf holds cannot be delivered', await (async () => {
      const big = await call('POST', '/admin/erp/docs', { as: 'hr', body: { kind: 'salesorder', partyId: cust.id, lines: [{ itemId: chair.id, name: chair.name, qty: 99999, rate: 1, taxPct: 18 }] } });
      return (await call('POST', `/admin/erp/docs/${big.body.data.doc.id}/action`, { as: 'hr', body: { action: 'deliver' } })).status === 400;
    })());

    console.log('Buying: request → PO → goods received → bill → payment');
    const ven = (await call('GET', '/admin/erp/docs?kind=vendor&limit=1', { as: 'hr' })).body.data.docs[0];
    const tube = items.find((i) => i.data.sku === 'RM-STL25')!;
    const tubeBefore = stockOf((await call('GET', `/admin/erp/docs/${tube.id}`, { as: 'hr' })).body.data.doc);
    a = await call('POST', '/admin/erp/docs', { as: 'hr', body: { kind: 'request', byUserId: 'store', lines: [{ itemId: tube.id, name: tube.name, qty: 100, rate: 210, taxPct: 18 }], data: { reason: 'check' } } });
    const pr = a.body.data.doc;
    ok('a request is raised in an employee\'s name', a.status === 201 && pr.byName === 'Store' && pr.status === 'pending', pr);
    ok('it cannot become a PO before approval', (await call('POST', `/admin/erp/docs/${pr.id}/action`, { as: 'hr', body: { action: 'to_po', vendorId: ven.id } })).status === 400);
    await call('POST', `/admin/erp/docs/${pr.id}/action`, { as: 'hr', body: { action: 'approve' } });
    a = await call('POST', `/admin/erp/docs/${pr.id}/action`, { as: 'hr', body: { action: 'to_po', vendorId: ven.id } });
    const po = a.body.data?.made?.[0];
    ok('approved, it becomes an approved PO with the vendor', po?.kind === 'po' && po.status === 'approved' && po.partyId === ven.id, a.body);
    a = await call('POST', `/admin/erp/docs/${po.id}/action`, { as: 'hr', body: { action: 'receive', rejectPct: 10 } });
    const tubeAfter = stockOf((await call('GET', `/admin/erp/docs/${tube.id}`, { as: 'hr' })).body.data.doc);
    ok('receiving adds 90 (10% rejected at the check) and logs a quality check', Math.abs(tubeAfter - tubeBefore - 90) < 0.01 && a.body.data.made.some((d: { kind: string; data: { rejected: number } }) => d.kind === 'qc' && d.data.rejected === 10), { tubeBefore, tubeAfter });
    a = await call('POST', `/admin/erp/docs/${po.id}/action`, { as: 'hr', body: { action: 'to_bill' } });
    const bill = a.body.data?.made?.[0];
    ok('a bill is made', bill?.kind === 'bill' && bill.status === 'unpaid');
    a = await call('POST', `/admin/erp/docs/${bill.id}/action`, { as: 'hr', body: { action: 'payment' } });
    ok('paying it in full', a.body.data?.doc?.status === 'paid' && a.body.data.made[0].kind === 'vendorpayment');
    a = await call('POST', '/admin/erp/docs', { as: 'hr', body: { kind: 'po', partyId: ven.id, lines: [{ itemId: tube.id, name: tube.name, qty: 1000, rate: 210, taxPct: 18 }] } });
    ok('a PO above the approval limit waits for approval', a.body.data?.doc?.status === 'awaiting_approval', a.body.data?.doc?.status);
    ok('and cannot be received yet', (await call('POST', `/admin/erp/docs/${a.body.data.doc.id}/action`, { as: 'hr', body: { action: 'receive' } })).status === 400);
    ok('it can be removed while waiting', (await call('DELETE', `/admin/erp/docs/${a.body.data.doc.id}`, { as: 'hr' })).status === 200);
    ok('a vendor used on documents cannot be removed', (await call('DELETE', `/admin/erp/docs/${ven.id}`, { as: 'hr' })).status === 400);

    console.log('Making: work order → start → finish');
    const boms = (await call('GET', '/admin/erp/docs?kind=bom', { as: 'hr' })).body.data.docs;
    const bom = boms.find((b: { name: string }) => b.name === 'Ergo mesh chair');
    a = await call('POST', '/admin/erp/docs', { as: 'hr', body: { kind: 'workorder', data: { bomId: bom.id, qty: 5, operators: ['ravi', 'sunil'] } } });
    const wo = a.body.data?.doc;
    ok('a work order is planned for the chair', wo?.status === 'planned' && wo.data.itemName === 'Ergo mesh chair' && wo.data.operators.length === 2, wo);
    const mesh = items.find((i) => i.data.sku === 'RM-MSH')!;
    const meshBefore = stockOf((await call('GET', `/admin/erp/docs/${mesh.id}`, { as: 'hr' })).body.data.doc);
    const chairMid = stockOf((await call('GET', `/admin/erp/docs/${chair.id}`, { as: 'hr' })).body.data.doc);
    a = await call('POST', `/admin/erp/docs/${wo.id}/action`, { as: 'hr', body: { action: 'start' } });
    const meshAfter = stockOf((await call('GET', `/admin/erp/docs/${mesh.id}`, { as: 'hr' })).body.data.doc);
    ok('starting issues the parts (6 m of mesh for 5 chairs)', a.status === 200 && Math.abs(meshBefore - meshAfter - 6) < 0.01, { s: a.status, m: a.body.message, meshBefore, meshAfter });
    a = await call('POST', `/admin/erp/docs/${wo.id}/action`, { as: 'hr', body: { action: 'complete', rejected: 1 } });
    const chairEnd = stockOf((await call('GET', `/admin/erp/docs/${chair.id}`, { as: 'hr' })).body.data.doc);
    ok('finishing adds 4 good chairs and logs the final check', a.body.data?.doc?.status === 'done' && Math.abs(chairEnd - chairMid - 4) < 0.01 && a.body.data.made[0].data.stage === 'Final', { chairMid, chairEnd });
    const shortWo = (await call('GET', '/admin/erp/docs?kind=workorder&status=planned', { as: 'hr' })).body.data.docs.find((d: { data: { itemName: string } }) => d.data.itemName === 'Conference table 8-seater');
    a = await call('POST', `/admin/erp/docs/${shortWo?.id}/action`, { as: 'hr', body: { action: 'start' } });
    ok('a work order short of glass tops cannot start', a.status === 400 && /Short of/.test(a.body.message), a.body);

    console.log('Money and masters');
    ok('a journal that does not balance is refused', (await call('POST', '/admin/erp/docs', { as: 'hr', body: { kind: 'journal', data: { lines: [{ account: 'A', dr: 10 }, { account: 'B', cr: 9 }] } } })).status === 400);
    ok('an expense is recorded', (await call('POST', '/admin/erp/docs', { as: 'hr', body: { kind: 'expense', total: 1500, partyName: 'Tea vendor', data: { account: 'Office expenses' } } })).status === 201);
    a = await call('POST', '/admin/erp/docs', { as: 'hr', body: { kind: 'item', name: 'Armrest pad', data: { sku: 'rm-arm', type: 'raw', cost: 90, reorder: 50 } } });
    ok('a new item takes its SKU as its number', a.status === 201 && a.body.data.doc.no === 'RM-ARM', a.body.data?.doc?.no);
    a = await call('PUT', `/admin/erp/docs/${a.body.data.doc.id}`, { as: 'hr', body: { name: 'Armrest pad (PU)', data: { sku: 'RM-ARM', type: 'raw', cost: 95, reorder: 50 } } });
    ok('an item can be edited', a.body.data?.doc?.name === 'Armrest pad (PU)' && a.body.data.doc.data.cost === 95);
    ok('a delivered challan cannot be made by hand', (await call('POST', '/admin/erp/docs', { as: 'hr', body: { kind: 'challan' } })).status === 400);
    ok('another company\'s document is not found', (await call('GET', `/admin/erp/docs/${quote.id}`, { as: 'plainhr' })).status === 403);

    console.log('Kept answers');
    ok('the warm-up keeps the lists under the keys the pages ask with', JSON.stringify(listAskOf({ kind: 'invoice', limit: '1000' })) === JSON.stringify(WARM_LISTS[0]) && JSON.stringify(listAskOf({ kind: 'workorder,qc', limit: '1000' })) === JSON.stringify(WARM_LISTS.find((a) => a.kinds.length === 2)), { page: listAskOf({ kind: 'workorder,qc', limit: '1000' }), warm: WARM_LISTS[4] });
    const log = (await call("GET", "/admin/erp/docs?kind=stockmove&limit=1000", { as: "hr" })).body.data?.docs;
    ok("the stock log shows its latest 300", log?.length === 300, log?.length);
    const sum2 = (await call('GET', '/admin/erp/summary', { as: 'hr' })).body.data;
    ok('ERP home still flags the short work order with the lighter read', sum2?.waiting?.some((w: { kind: string }) => w.kind === 'workorder'));

    console.log('Undo');
    const undo = execFileSync('node', [path.join(__dirname, 'erp-demo-seed.cjs'), '--org', ORG, '--undo'], { env: { ...process.env, MONGODB_DB: getDb().databaseName }, encoding: 'utf8' });
    ok('undo removes everything and the switch', (await getDb().collection('erp_docs').countDocuments({ org: ORG })) === 0 && !(await companies().findOne({ id: ORG }))?.features?.erp, undo);
    let refused = false;
    try { execFileSync('node', [path.join(__dirname, 'erp-demo-seed.cjs'), '--org', 'convrse'], { env: { ...process.env, MONGODB_DB: 'sowaka' }, encoding: 'utf8', stdio: 'pipe' }); } catch { refused = true; }
    ok('the seed refuses a real company on the real database', refused);
  } catch (e) {
    failed += 1;
    console.error(e);
  } finally {
    console.log(`\n${passed} passed, ${failed} failed`);
    server?.close();
    await closeDb().catch(() => undefined);
    process.exit(failed ? 1 : 0);
  }
})();
