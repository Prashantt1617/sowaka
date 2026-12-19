// Sowaka ERP demo data (features.erp): six months of a furniture manufacturer's business for one demo company.
// node --env-file=.env src/scripts/erp-demo-seed.cjs --org <id> [--apply | --undo]
//   dry run by default (prints what it would write); --apply replaces the org's erp_docs and erp_counters with
//   fresh demo data and turns features.erp on; --undo removes the org's erp_docs, erp_counters and the switch.
// Only for demo companies: refuses any org not in DEMO_ORGS unless MONGODB_DB is a scratch database.
// Everything runs through the same steps the dashboard uses (buy → receive → check → make → deliver → invoice → get paid),
// worked out in memory so stock and money add up. Sales are sized from the company's real monthly payroll cost.
const path = require('path');
const { createRequire } = require('module');
// Resolved from the backend folder it runs in, so a copy of this file can run from anywhere on the server.
const { MongoClient, ObjectId } = createRequire(path.join(process.cwd(), 'package.json'))('mongodb');

const DEMO_ORGS = ['sowakaerp'];
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const ORG = arg('--org');
const mode = process.argv.includes('--apply') ? 'apply' : process.argv.includes('--undo') ? 'undo' : 'dry';
const DB = process.env.MONGODB_DB || 'sowaka';
if (!ORG) { console.error('Say which org: --org <id>'); process.exit(1); }
if (!DEMO_ORGS.includes(ORG) && !/scratch/.test(DB)) { console.error(`${ORG} is not a demo company (${DEMO_ORGS.join(', ')}); refusing.`); process.exit(1); }

// ---------------------------------------------------------------- helpers
let seed = 20261219;
const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const between = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (L) => L[Math.floor(rnd() * L.length)];
const r2 = (n) => Math.round(n * 100) / 100;
const r1 = (n) => Math.round(n * 10) / 10;
const TODAY = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const addDays = (d, n) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const dayOf = (m, d) => `${m}-${String(d).padStart(2, '0')}`;
const done = (d) => d <= TODAY;

// ---------------------------------------------------------------- the company's world
const HOME = 'Haryana';
const WH = [{ no: 'WH-0001', name: 'Manesar plant', city: 'Manesar' }, { no: 'WH-0002', name: 'Noida warehouse', city: 'Noida' }];
const CUSTOMERS = [
  ['Brightline Workspaces', 'Delhi', 'New Delhi', 30], ['Kestrel Homes', 'Haryana', 'Gurugram', 30], ['Harbour Build Co', 'Maharashtra', 'Mumbai', 45],
  ['Lumen Offices', 'Karnataka', 'Bengaluru', 30], ['Bluegate Realty', 'Haryana', 'Faridabad', 15], ['Aravali Co-working', 'Rajasthan', 'Jaipur', 30],
  ['Saffron Hotels', 'Uttar Pradesh', 'Lucknow', 45], ['Indus Tech Park', 'Punjab', 'Mohali', 30], ['Meridian Schools', 'Delhi', 'New Delhi', 60],
  ['Peakview Hospitals', 'Uttar Pradesh', 'Noida', 45], ['Cedar & Stone Architects', 'Haryana', 'Gurugram', 30], ['Orbit Fintech', 'Karnataka', 'Bengaluru', 30],
  ['Tarang Studios', 'Maharashtra', 'Pune', 30], ['Greenfield Logistics', 'Haryana', 'Sonipat', 30],
];
const VENDORS = [
  ['Arora Steel Traders', 'Haryana', 'Faridabad', 30], ['Shree Laminates', 'Delhi', 'New Delhi', 30], ['Deccan Woods', 'Karnataka', 'Mysuru', 45],
  ['Metro Fasteners', 'Haryana', 'Manesar', 15], ['Comfort Foam Industries', 'Uttar Pradesh', 'Ghaziabad', 30], ['Glide Hardware', 'Punjab', 'Ludhiana', 30],
  ['Prism Glass Works', 'Haryana', 'Bahadurgarh', 30], ['Rangoli Paints', 'Haryana', 'Gurugram', 30], ['PackRight Packaging', 'Haryana', 'Manesar', 15],
  ['Meshtex Fabrics', 'Maharashtra', 'Bhiwandi', 45],
];
// sku, name, unit, hsn, cost, reorder, vendor index
const RAW = [
  ['RM-STL25', 'Steel tube 25 mm', 'm', '7306', 210, 300, 0], ['RM-STL40', 'Steel tube 40 mm', 'm', '7306', 320, 250, 0],
  ['RM-MDF18', 'MDF board 18 mm 8×4', 'sheet', '4411', 1850, 60, 2], ['RM-PLY18', 'Plywood 18 mm 8×4', 'sheet', '4412', 2600, 40, 2],
  ['RM-LAM08', 'Laminate sheet 8×4', 'sheet', '4823', 950, 80, 1], ['RM-OAKV', 'Oak veneer', 'sq m', '4408', 780, 120, 2],
  ['RM-EDG22', 'Edge banding 22 mm', 'm', '3916', 14, 1500, 1], ['RM-M8B', 'M8 bolt pack', 'pack', '7318', 120, 150, 3],
  ['RM-HNG', 'Soft-close hinge', 'pcs', '8302', 85, 200, 5], ['RM-DCH', 'Drawer channel pair', 'pair', '8302', 240, 120, 5],
  ['RM-CST', 'Castor wheel set', 'set', '8302', 650, 60, 5], ['RM-GAS', 'Gas lift cylinder', 'pcs', '8412', 780, 50, 5],
  ['RM-MSH', 'Mesh fabric', 'm', '5903', 420, 80, 9], ['RM-FOM', 'Moulded foam seat', 'pcs', '3921', 560, 60, 4],
  ['RM-BSE', 'Nylon chair base', 'pcs', '3926', 890, 50, 4], ['RM-GLS', 'Toughened glass top 12 mm', 'pcs', '7007', 4200, 6, 6],
  ['RM-PNT', 'Powder coat paint', 'kg', '3208', 380, 60, 7], ['RM-PKG', 'Carton packaging', 'pcs', '4819', 160, 150, 8],
];
// sku, name, hsn, labour hours, work centre, parts [sku, qty], [order size min, max]
const FG = [
  ['FG-DSK15', 'Oak desk 1500', '9403', 2, 'Wood shop', [['RM-STL40', 4], ['RM-PLY18', 0.5], ['RM-OAKV', 1.6], ['RM-EDG22', 6], ['RM-M8B', 1], ['RM-PNT', 0.8], ['RM-PKG', 1]], [6, 40]],
  ['FG-DSK12', 'Oak desk 1200', '9403', 1.7, 'Wood shop', [['RM-STL40', 3.4], ['RM-PLY18', 0.4], ['RM-OAKV', 1.2], ['RM-EDG22', 5], ['RM-M8B', 1], ['RM-PNT', 0.7], ['RM-PKG', 1]], [6, 40]],
  ['FG-CHM', 'Ergo mesh chair', '9401', 1.5, 'Seating line', [['RM-MSH', 1.2], ['RM-FOM', 1], ['RM-BSE', 1], ['RM-GAS', 1], ['RM-CST', 1], ['RM-STL25', 1.5], ['RM-M8B', 0.5], ['RM-PKG', 1]], [10, 60]],
  ['FG-CHE', 'Executive chair', '9401', 2.2, 'Seating line', [['RM-FOM', 1.5], ['RM-BSE', 1], ['RM-GAS', 1], ['RM-CST', 1], ['RM-OAKV', 0.6], ['RM-STL25', 2], ['RM-M8B', 0.5], ['RM-PKG', 1]], [4, 20]],
  ['FG-PED', '3-drawer pedestal', '9403', 1.6, 'Wood shop', [['RM-MDF18', 0.6], ['RM-LAM08', 0.6], ['RM-DCH', 3], ['RM-CST', 1], ['RM-EDG22', 8], ['RM-M8B', 0.5], ['RM-PKG', 1]], [6, 30]],
  ['FG-CAB', 'Storage cabinet 2-door', '9403', 2.5, 'Wood shop', [['RM-MDF18', 1.2], ['RM-LAM08', 1.2], ['RM-HNG', 4], ['RM-EDG22', 14], ['RM-M8B', 1], ['RM-PKG', 2], ['RM-STL25', 1]], [2, 12]],
  ['FG-WS4', 'Workstation 4-seater', '9403', 9, 'Assembly bay', [['RM-STL40', 14], ['RM-PLY18', 2], ['RM-LAM08', 2], ['RM-EDG22', 30], ['RM-M8B', 4], ['RM-PNT', 3], ['RM-PKG', 4], ['RM-DCH', 4]], [2, 10]],
  ['FG-CNF', 'Conference table 8-seater', '9403', 7, 'Assembly bay', [['RM-STL40', 8], ['RM-GLS', 1], ['RM-OAKV', 4], ['RM-PLY18', 1.5], ['RM-EDG22', 12], ['RM-M8B', 2], ['RM-PNT', 2], ['RM-PKG', 3]], [1, 2]],
];
const LABOUR_RATE = 220;

(async () => {
  const c = await MongoClient.connect(process.env.MONGODB_URI);
  const db = c.db(DB);
  const docsCol = db.collection('erp_docs'), countersCol = db.collection('erp_counters');
  if (mode === 'undo') {
    const a = await docsCol.deleteMany({ org: ORG });
    const b = await countersCol.deleteMany({ org: ORG });
    await db.collection('companies').updateOne({ id: ORG }, { $unset: { 'features.erp': '' } });
    console.log(`undo ${ORG}: ${a.deletedCount} documents, ${b.deletedCount} counters, switch off`); await c.close(); return;
  }
  const company = await db.collection('companies').findOne({ id: ORG });
  if (!company) { console.error(`No company ${ORG}`); await c.close(); process.exit(1); }
  const people = (await db.collection('users').find({ org: ORG }).toArray()).filter((u) => !u.hiddenFromDirectory && u.status !== 'exited');
  const byDept = (re) => people.filter((u) => re.test(`${u.department ?? ''} ${u.designation ?? ''}`));
  const pool = (re) => { const L = byDept(re); return L.length ? L : people; };
  const shop = pool(/production|plant|shop|assembly/i), stores = pool(/store|warehouse|logistic/i), buyers = pool(/purchase|procure/i), quality = pool(/quality|qc/i), sales = pool(/sales/i), accounts = pool(/account|finance/i);
  const managerName = (u) => people.find((p) => p.userId === u?.managerUserId)?.name ?? 'Admin';
  const who = (L) => { const u = pick(L); return u ? { byUserId: u.userId, byName: u.name, _u: u } : {}; };

  // Sales sized from the company's own payroll cost (falls back to ₹30 L a month where it has no pay runs).
  const runs = await db.collection('payroll_runs').find({ org: ORG, status: { $ne: 'rejected' } }).toArray();
  const costs = runs.map((r) => (r.totals?.employerCostPaise ?? 0) / 100).filter(Boolean);
  const payroll = costs.length ? costs.reduce((a, b) => a + b, 0) / costs.length : 3_000_000;
  const salesTarget = payroll * 2.8;

  const now = new Date();
  const out = [];
  const no = {};
  const nextNo = (kind, p) => { no[kind] = (no[kind] ?? 0) + 1; return `${p}-${String(no[kind]).padStart(4, '0')}`; };
  const PFX = { customer: 'CUS', vendor: 'VEN', bom: 'BOM', quote: 'QT', salesorder: 'SO', challan: 'DC', invoice: 'INV', receipt: 'RCPT', request: 'PR', po: 'PO', grn: 'GRN', bill: 'BILL', vendorpayment: 'PAY', workorder: 'WO', qc: 'QC', expense: 'EXP', journal: 'JV' };
  const mk = (kind, f) => {
    const { _u, ...rest } = f; void _u;
    const d = { id: new ObjectId().toHexString(), org: ORG, kind, no: f.no ?? (PFX[kind] ? nextNo(kind, PFX[kind]) : ''), status: 'active', ...rest, demoSeed: 'erp-demo', createdAt: now, updatedAt: now };
    out.push(d); return d;
  };
  const priced = (lines) => {
    const L = lines.map((l) => ({ ...l, amount: r2(l.qty * l.rate) }));
    const subtotal = r2(L.reduce((s, l) => s + l.amount, 0)), tax = r2(L.reduce((s, l) => s + l.amount * l.taxPct / 100, 0));
    return { lines: L, subtotal, tax, total: r2(subtotal + tax) };
  };

  // ---- masters
  mk('settings', { no: '', name: 'ERP settings', date: '2026-07-01', data: { state: HOME, gstin: '06AABCS7788K1Z2', mainWarehouse: 'WH-0001', poApprovalAbove: 50000 } });
  for (const w of WH) mk('warehouse', { no: w.no, name: w.name, date: '2026-07-01', data: { city: w.city } });
  const custs = CUSTOMERS.map(([name, state, city, creditDays], i) => mk('customer', { name, date: '2026-07-01', data: { state, city, creditDays, gstin: `${state === HOME ? '06' : '07'}AAC${String(1000 + i * 37).slice(0, 4)}K1Z${i % 9}`, contact: pick(['Purchase desk', 'Admin head', 'Facilities manager', 'Project lead']), phone: `98${between(10000000, 99999999)}`, email: `purchase@${name.toLowerCase().replace(/[^a-z]+/g, '')}.example` } }));
  const vends = VENDORS.map(([name, state, city, creditDays], i) => mk('vendor', { name, date: '2026-07-01', data: { state, city, creditDays, gstin: `${state === HOME ? '06' : '09'}AAV${String(2000 + i * 41).slice(0, 4)}L1Z${i % 9}`, contact: 'Sales desk', phone: `97${between(10000000, 99999999)}`, email: `sales@${name.toLowerCase().replace(/[^a-z]+/g, '')}.example` } }));
  const item = {};
  for (const [sku, name, unit, hsn, cost, reorder, v] of RAW) item[sku] = mk('item', { no: sku, name, date: '2026-07-01', data: { sku, type: 'raw', unit, hsn, cost, price: 0, taxPct: 18, reorder, stock: {}, vendor: v } });
  const boms = {};
  for (const [sku, name, hsn, hours, centre, parts] of FG) {
    const material = parts.reduce((s, [p, q]) => s + item[p].data.cost * q, 0);
    const cost = Math.round(material + hours * LABOUR_RATE);
    const price = Math.round((cost * 2.1) / 100) * 100;
    item[sku] = mk('item', { no: sku, name, date: '2026-07-01', data: { sku, type: 'finished', unit: 'pcs', hsn, cost, price, taxPct: 18, reorder: sku === 'FG-CNF' ? 2 : sku === 'FG-WS4' ? 4 : 15, stock: {} } });
    boms[sku] = mk('bom', { name, date: '2026-07-01', data: { itemId: item[sku].id, components: parts.map(([p, q]) => ({ itemId: item[p].id, qty: q })), labourHours: hours, labourRate: LABOUR_RATE, workCentre: centre } });
  }
  const FGS = FG.map((f) => f[0]);

  // ---- stock, moved the way the dashboard moves it
  const st = (sku, wh) => item[sku].data.stock[wh] ?? 0;
  const move = (sku, wh, qty, reason, ref, date) => {
    if (!qty) return;
    item[sku].data.stock[wh] = r1(st(sku, wh) + qty);
    mk('stockmove', { no: '', name: item[sku].name, date, status: qty > 0 ? 'in' : 'out', data: { itemId: item[sku].id, wh, qty: r1(qty), reason }, ref });
  };
  const refOf = (d) => ({ id: d.id, kind: d.kind, no: d.no });
  for (const [sku, , , , , reorder] of RAW) move(sku, 'WH-0001', reorder * 2, 'Opening stock', undefined, '2026-07-01');
  for (const sku of FGS) { move(sku, 'WH-0001', sku === 'FG-CNF' ? 2 : sku === 'FG-WS4' ? 4 : between(12, 20), 'Opening stock', undefined, '2026-07-01'); if (['FG-CHM', 'FG-DSK12', 'FG-PED'].includes(sku)) move(sku, 'WH-0002', between(8, 14), 'Opening stock', undefined, '2026-07-01'); }

  const months = []; for (let d = new Date(Date.UTC(2026, 6, 1)); d.toISOString().slice(0, 7) <= TODAY.slice(0, 7); d.setUTCMonth(d.getUTCMonth() + 1)) months.push(d.toISOString().slice(0, 7));
  const lastDay = (m) => (m === TODAY.slice(0, 7) ? Number(TODAY.slice(8, 10)) : new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate());

  const pay = (bill, kind, payKind, creditDays) => {
    // Settle by the due date when that has passed (most of the time), early sometimes, part now and then.
    const due = bill.due, roll = rnd();
    const late = due < addDays(TODAY, -5);
    let when = null, amount = bill.total;
    const veryLate = due < addDays(TODAY, -45);
    if (late && (roll < 0.9 || (veryLate && roll < 0.97))) when = addDays(due, between(-6, 4));
    else if (late && roll < 0.95) { when = addDays(due, between(-3, 3)); amount = r2(bill.total * pick([0.4, 0.5, 0.6])); }
    else if (!late && roll < 0.3) when = addDays(bill.date, between(5, Math.max(6, creditDays - 3)));
    if (!when || when > TODAY) return;
    mk(payKind, { date: when, status: payKind === 'receipt' ? 'received' : 'paid', partyId: bill.partyId, partyName: bill.partyName, total: amount, ref: refOf(bill), ...who(accounts), data: { mode: pick(['Bank transfer', 'Bank transfer', 'NEFT', 'RTGS', 'Cheque']) } });
    bill.paid = amount; bill.status = amount >= bill.total ? 'paid' : 'part_paid';
    void kind;
  };

  const isNow = (m) => m === TODAY.slice(0, 7);
  months.forEach((m, mi) => {
    const L = lastDay(m);
    const growth = 0.82 + mi * 0.05;
    // ---- plan the month's sales
    const orders = [];
    let planned = 0;
    while (planned < salesTarget * growth * (0.92 + rnd() * 0.16) * (isNow(m) ? L / 31 : 1)) {
      const cust = pick(custs);
      const n = between(1, 3);
      const skus = [...new Set(Array.from({ length: n }, () => pick(FGS)))];
      const lines = skus.map((sku) => { const f = FG.find((x) => x[0] === sku); return { itemId: item[sku].id, name: item[sku].name, qty: between(f[6][0], f[6][1]), unit: 'pcs', rate: item[sku].data.price, taxPct: 18 }; });
      const p = priced(lines);
      orders.push({ cust, ...p, day: isNow(m) ? between(1, Math.max(2, L - 7)) : between(6, L - 3) });
      planned += p.subtotal;
    }
    orders.sort((a, b) => a.day - b.day);
    // ---- what to make: this month's orders less what is on the shelf, plus a buffer
    const need = {}; orders.forEach((o) => o.lines.forEach((l) => { const sku = item[Object.keys(item).find((k) => item[k].id === l.itemId)].data.sku; need[sku] = (need[sku] ?? 0) + l.qty; }));
    const make = {};
    for (const sku of FGS) {
      const want = (need[sku] ?? 0) + item[sku].data.reorder - st(sku, 'WH-0001');
      if (want > 0) make[sku] = Math.ceil(want / 5) * 5;
    }
    // ---- buy what production needs, early in the month
    const req = {};
    for (const [sku, q] of Object.entries(make)) FG.find((f) => f[0] === sku)[5].forEach(([p, per]) => { req[p] = (req[p] ?? 0) + per * q; });
    const byVendor = {};
    for (const [sku, , , , , reorder, v] of RAW) {
      if (isNow(m) && sku === 'RM-GLS') continue; // December: glass tops left short, so a conference table order waits
      const buy = Math.ceil((req[sku] ?? 0) + reorder * 1.4 - st(sku, 'WH-0001'));
      if (buy > 0) (byVendor[v] = byVendor[v] ?? []).push({ itemId: item[sku].id, name: item[sku].name, qty: buy, unit: item[sku].data.unit, rate: item[sku].data.cost, taxPct: 18, sku });
    }
    Object.entries(byVendor).forEach(([v, lines], k) => {
      const vendor = vends[Number(v)];
      const day = Math.min(L, 1 + k % 3);
      const date = dayOf(m, day);
      const raiser = who(rnd() < 0.5 ? stores : buyers);
      let ref;
      if (rnd() < 0.35) {
        const r = mk('request', { date: addDays(date, -2), status: 'ordered', ...priced(lines.map(({ sku, ...l }) => (void sku, l))), ...who(shop), data: { reason: pick(['Running low for this month\'s work orders', 'Needed for the next production batch', 'Stock below reorder level']), approvedBy: managerName(raiser._u) } });
        ref = refOf(r);
      }
      const po = mk('po', { date, status: 'billed', partyId: vendor.id, partyName: vendor.name, ...priced(lines.map(({ sku, ...l }) => (void sku, l))), ...raiser, ref, data: { warehouse: 'WH-0001', approvedBy: managerName(raiser._u), expected: addDays(date, 4) } });
      const gdate = addDays(date, between(2, 5));
      if (!done(gdate)) { po.status = 'approved'; return; }
      const grn = mk('grn', { date: gdate, status: 'received', partyId: vendor.id, partyName: vendor.name, lines: po.lines, subtotal: po.subtotal, tax: po.tax, total: po.total, ref: refOf(po), ...who(stores), data: { warehouse: 'WH-0001' } });
      const badPct = rnd() < 0.12 ? pick([2, 3, 5]) : 0;
      let checked = 0, rejected = 0;
      lines.forEach((l) => { const bad = Math.floor(l.qty * badPct / 100); checked += l.qty; rejected += bad; move(l.sku, 'WH-0001', l.qty - bad, 'Received from vendor', refOf(grn), gdate); });
      mk('qc', { date: gdate, status: rejected ? 'part_rejected' : 'passed', partyName: vendor.name, ref: refOf(grn), ...who(quality), data: { stage: 'Incoming', checked, rejected, note: rejected ? 'Returned to vendor' : '' } });
      const bill = mk('bill', { date: gdate, status: 'unpaid', paid: 0, due: addDays(gdate, vendor.data.creditDays), partyId: vendor.id, partyName: vendor.name, lines: po.lines, subtotal: po.subtotal, tax: po.tax, total: po.total, ref: refOf(po), ...who(accounts), data: { warehouse: 'WH-0001' } });
      pay(bill, 'bill', 'vendorpayment', vendor.data.creditDays);
    });
    // ---- make
    Object.entries(make).forEach(([sku, q], k) => {
      const f = FG.find((x) => x[0] === sku);
      const start = dayOf(m, Math.min(L, 4 + k));
      const finish = addDays(start, between(2, 5));
      const ops = Array.from({ length: between(3, 5) }, () => pick(shop)?.userId).filter(Boolean);
      const wo = mk('workorder', { date: start, status: 'planned', ...who(shop), data: { bomId: boms[sku].id, itemId: item[sku].id, itemName: item[sku].name, qty: q, warehouse: 'WH-0001', due: addDays(start, 7), operators: [...new Set(ops)] } });
      if (!done(start)) return;
      const short = f[5].some(([p, per]) => st(p, 'WH-0001') < per * q);
      if (short) return; // stays planned, short of parts
      f[5].forEach(([p, per]) => move(p, 'WH-0001', -r1(per * q), 'Issued to production', refOf(wo), start));
      wo.status = 'in_progress'; wo.data.startedOn = start;
      if (!done(finish)) return;
      const rej = rnd() < 0.4 ? Math.max(0, Math.round(q * pick([0.01, 0.02, 0.03]))) : 0;
      move(sku, 'WH-0001', q - rej, 'Made in production', refOf(wo), finish);
      mk('qc', { date: finish, status: rej ? 'part_rejected' : 'passed', partyName: item[sku].name, ref: refOf(wo), ...who(quality), data: { stage: 'Final', checked: q, rejected: rej, note: rej ? 'Sent for rework' : '' } });
      wo.status = 'done'; wo.data.doneOn = finish; wo.data.good = q - rej; wo.data.rejected = rej;
    });
    // This month: two batches for January on the line now, and a conference table order waiting on glass tops.
    if (isNow(m)) {
      [['FG-CHM', 40], ['FG-DSK15', 25]].forEach(([sku, q], k) => {
        const start = addDays(TODAY, -1 - k);
        const wo = mk('workorder', { date: start, status: 'in_progress', ...who(shop), data: { bomId: boms[sku].id, itemId: item[sku].id, itemName: item[sku].name, qty: q, warehouse: 'WH-0001', due: addDays(start, 6), startedOn: start, operators: [...new Set(Array.from({ length: 4 }, () => pick(shop)?.userId).filter(Boolean))] } });
        FG.find((x) => x[0] === sku)[5].forEach(([p, per]) => move(p, 'WH-0001', -r1(Math.min(per * q, st(p, 'WH-0001'))), 'Issued to production', refOf(wo), start));
      });
      const sku = 'FG-CNF';
      mk('workorder', { date: TODAY, status: 'planned', ...who(shop), data: { bomId: boms[sku].id, itemId: item[sku].id, itemName: item[sku].name, qty: 12, warehouse: 'WH-0001', due: addDays(TODAY, 10), operators: [...new Set(shop.slice(0, 4).map((u) => u.userId))], salesOrder: 'Meridian Schools' } });
    }
    // ---- sell
    for (const o of orders) {
      const qd = dayOf(m, Math.min(L, o.day));
      const seller = who(sales);
      const quote = mk('quote', { date: addDays(qd, -between(2, 6)), status: 'converted', partyId: o.cust.id, partyName: o.cust.name, lines: o.lines, subtotal: o.subtotal, tax: o.tax, total: o.total, ...seller, data: { validTill: addDays(qd, 10) } });
      const so = mk('salesorder', { date: qd, status: 'confirmed', partyId: o.cust.id, partyName: o.cust.name, lines: o.lines, subtotal: o.subtotal, tax: o.tax, total: o.total, ref: refOf(quote), ...seller, data: { warehouse: 'WH-0001' } });
      const dd = addDays(qd, between(3, 7));
      if (!done(dd)) continue;
      const skuOf = (l) => item[Object.keys(item).find((k) => item[k].id === l.itemId)].data.sku;
      const wh = o.lines.every((l) => st(skuOf(l), 'WH-0002') >= l.qty) && rnd() < 0.5 ? 'WH-0002' : 'WH-0001';
      if (!o.lines.every((l) => st(skuOf(l), wh) >= l.qty)) continue; // waits for stock
      so.data.warehouse = wh;
      const ch = mk('challan', { date: dd, status: 'delivered', partyId: o.cust.id, partyName: o.cust.name, lines: o.lines, subtotal: o.subtotal, tax: o.tax, total: o.total, ref: refOf(so), ...who(stores), data: { warehouse: wh } });
      o.lines.forEach((l) => move(skuOf(l), wh, -l.qty, 'Delivered to customer', refOf(ch), dd));
      const inv = mk('invoice', { date: dd, status: 'unpaid', paid: 0, due: addDays(dd, o.cust.data.creditDays), partyId: o.cust.id, partyName: o.cust.name, lines: o.lines, subtotal: o.subtotal, tax: o.tax, total: o.total, ref: refOf(so), ...seller, data: { warehouse: wh } });
      so.status = 'invoiced';
      pay(inv, 'invoice', 'receipt', o.cust.data.creditDays);
    }
    // Quotes that went nowhere, and this month's open ones.
    for (let i = 0; i < between(2, 4); i++) {
      const cust = pick(custs), sku = pick(FGS), f = FG.find((x) => x[0] === sku);
      const p = priced([{ itemId: item[sku].id, name: item[sku].name, qty: between(f[6][0], f[6][1]), unit: 'pcs', rate: item[sku].data.price, taxPct: 18 }]);
      const qdate = dayOf(m, between(3, L));
      mk('quote', { date: qdate, status: isNow(m) ? pick(['draft', 'sent', 'sent', 'accepted']) : 'declined', partyId: cust.id, partyName: cust.name, ...p, ...who(sales), data: { validTill: addDays(qdate, 15) } });
    }
    // ---- overheads
    const ms = orders.reduce((s, o) => s + o.subtotal, 0);
    const ex = [['Rent', 320000, 'Vasant Estates'], ['Power and fuel', ms * 0.028, 'DHBVN'], ['Freight and transport', ms * 0.014, 'Swift Roadlines'], ['Repairs and maintenance', ms * 0.005, 'Plant Care Services'], ['Office expenses', between(40000, 65000), 'Various']];
    ex.forEach(([account, amount, payee], i) => { const date = dayOf(m, Math.min(L, [1, 10, 15, 20, 25][i])); if (done(date)) mk('expense', { date, status: 'paid', total: Math.round(amount), partyName: payee, ...who(accounts), data: { account, mode: 'Bank transfer', note: '' } }); });
  });

  // December: decisions waiting.
  const pending = [['RM-GLS', 14, 6, 'Glass tops for the Meridian Schools conference tables'], ['RM-MSH', 120, 9, 'Mesh for January chairs'], ['RM-CST', 80, 5, 'Castors below reorder level']];
  pending.forEach(([sku, qty, v, reason], i) => {
    const raiser = who(i === 0 ? shop : stores);
    const lines = [{ itemId: item[sku].id, name: item[sku].name, qty, unit: item[sku].data.unit, rate: item[sku].data.cost, taxPct: 18 }];
    if (i === 2) { mk('request', { date: addDays(TODAY, -1), status: 'pending', ...priced(lines), ...raiser, data: { reason } }); return; }
    mk('po', { date: addDays(TODAY, -i), status: 'awaiting_approval', partyId: vends[v].id, partyName: vends[v].name, ...priced(lines), ...raiser, data: { warehouse: 'WH-0001', note: reason, expected: addDays(TODAY, 5) } });
  });
  mk('request', { date: addDays(TODAY, -2), status: 'pending', ...priced([{ itemId: item['RM-PNT'].id, name: item['RM-PNT'].name, qty: 90, unit: 'kg', rate: item['RM-PNT'].data.cost, taxPct: 18 }]), ...who(shop), data: { reason: 'New colour for Orbit Fintech workstations' } });
  mk('journal', { date: dayOf(TODAY.slice(0, 7), 1), status: 'posted', total: 85000, ...who(accounts), data: { memo: 'Depreciation on plant machinery', lines: [{ account: 'Depreciation', dr: 85000, cr: 0 }, { account: 'Plant and machinery', dr: 0, cr: 85000 }] } });

  // ---- numbers in date order, as they would have been given out on the day
  const byKind = {};
  out.forEach((d, i) => { if (PFX[d.kind] && !['customer', 'vendor', 'bom'].includes(d.kind)) (byKind[d.kind] = byKind[d.kind] ?? []).push([d, i]); });
  const newNo = {};
  for (const [kind, list] of Object.entries(byKind)) {
    list.sort((a, b) => (a[0].date < b[0].date ? -1 : a[0].date > b[0].date ? 1 : a[1] - b[1]));
    list.forEach(([d], j) => { d.no = `${PFX[kind]}-${String(j + 1).padStart(4, '0')}`; newNo[d.id] = d.no; });
  }
  out.forEach((d) => { if (d.ref && newNo[d.ref.id]) d.ref.no = newNo[d.ref.id]; });

  // ---- report
  const count = {}; out.forEach((d) => { count[d.kind] = (count[d.kind] ?? 0) + 1; });
  const inv = out.filter((d) => d.kind === 'invoice');
  console.log(`${ORG}: ${people.length} people (shop floor ${shop.length}, stores ${stores.length}, sales ${sales.length}); payroll ₹${Math.round(payroll).toLocaleString('en-IN')} a month → sales target ₹${Math.round(salesTarget).toLocaleString('en-IN')}`);
  console.log(JSON.stringify(count));
  console.log('sales by month', months.map((m) => `${m} ₹${Math.round(inv.filter((d) => d.date.startsWith(m)).reduce((s, d) => s + d.subtotal, 0) / 1e5)}L`).join(' · '));
  const negative = Object.values(item).flatMap((i) => Object.entries(i.data.stock).filter(([, q]) => q < 0).map(([w, q]) => `${i.data.sku}@${w}=${q}`));
  console.log('negative stock:', negative.length ? negative.join(', ') : 'none');
  if (mode !== 'apply') { console.log('dry run: nothing written (add --apply)'); await c.close(); return; }

  await docsCol.deleteMany({ org: ORG });
  await countersCol.deleteMany({ org: ORG });
  for (let i = 0; i < out.length; i += 1000) await docsCol.insertMany(out.slice(i, i + 1000));
  await countersCol.insertMany(Object.entries(no).map(([kind, n]) => ({ org: ORG, kind, n })));
  await docsCol.createIndex({ org: 1, kind: 1, date: -1 });
  await docsCol.createIndex({ org: 1, id: 1 }, { unique: true });
  await docsCol.createIndex({ org: 1, 'ref.id': 1 });
  await countersCol.createIndex({ org: 1, kind: 1 }, { unique: true });
  await db.collection('companies').updateOne({ id: ORG }, { $set: { 'features.erp': true } });
  console.log(`applied: ${out.length} documents, features.erp on for ${ORG}`);
  await c.close();
})().catch((e) => { console.error(e); process.exit(1); });
