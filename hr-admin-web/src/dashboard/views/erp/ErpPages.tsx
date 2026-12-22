// Sowaka ERP's pages (company feature `erp`): Home (the order board), Sales, Production, Inventory, Purchase,
// Quality, Maintenance and Finance. People is Sowaka's own pages, as they are: the ERP reads them (who is in
// today, who is certified, the pay runs) and links to them. Every page reads the one board (ErpKit useErp).
import {
  by, ErpPage, fmt, Groups, HeadButton, inr, LinesToday, monthName, num, OrderBoard, P, ResetButton, statusPill, sum, Tiles, useErp, useTabs,
  MODULE_NAME, type Group, type Row,
} from './ErpKit';
import type { ErpBoard, ErpOrder } from '../../../services/erp';

const row = (act: string, ...cells: Row['cells']): Row => ({ act: act || undefined, cells });
const orderRow = (b: ErpBoard) => (o: ErpOrder) => row(`order:${o.id}`, o.id, o.cust, o.prodName, num(o.qty), fmt(o.due, b.today), inr(o.value));

// ———————————————————————————————————————————— Home

function HomeBody() {
  const { b, can } = useErp();
  const open = b.orders.filter((o) => !o.inv).sort((x, y) => x.due.localeCompare(y.due));
  const inToday = b.people.filter((p) => p.status === 'In').length;
  const t = b.tasks;
  const g = (name: string, list: typeof t.stop): Group => ({
    name, cols: ['To do', 'For', 'Module'],
    // A to-do on a page this person cannot open (a company that sees only the ERP and People) is left out.
    rows: list.filter((x) => !x.view || can(x.view)).map((x) => row(x.view ? `view:${x.view}` : x.act, x.what, x.for, MODULE_NAME[x.module] ?? x.module)),
  });
  return (
    <>
      <Tiles tiles={[
        { label: 'Open orders', value: open.length, act: 'nav:sales' },
        { label: 'Lines running', value: `${b.lines.filter((l) => l.ok).length} of ${b.lines.length}`, act: 'nav:production' },
        { label: 'People in today', value: `${inToday} of ${b.people.length}`, act: 'nav:people' },
        { label: 'To collect', value: inr(b.finance.toCollect), act: 'nav:finance' },
      ]} />
      <OrderBoard orders={open} />
      <Groups id="home" title="To do" groups={[g('Stopping an order', t.stop), g('Ready for the next step', t.ready), g('Routine', t.routine)]} />
    </>
  );
}
export function ErpHome() {
  return <ErpPage actions={() => <ResetButton />}>{() => <HomeBody />}</ErpPage>;
}

// ———————————————————————————————————————————— Sales

const STAGES = ['New', 'In production', 'In inspection', 'Ready to dispatch', 'Dispatched', 'Invoiced', 'Paid'];
function SalesBody() {
  const { b } = useErp();
  const [tab, tabs] = useTabs(['Orders', 'Customers']);
  const op = b.orders.filter((o) => !o.inv);
  const week = (() => { const d = new Date(`${b.today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 7); return d.toISOString().slice(0, 10); })();
  const custs = [...new Set(b.orders.map((o) => o.cust))];
  return (
    <>
      <Tiles tiles={[
        { label: 'Open orders', value: op.length },
        { label: 'Order book', value: inr(sum(op, (o) => o.value)) },
        { label: 'Due in 7 days', value: op.filter((o) => !o.sent && o.due <= week).length },
        { label: 'Ready to dispatch', value: op.filter((o) => o.stage === 'Ready to dispatch').length },
      ]} />
      {tabs}
      {tab === 'Customers'
        ? <Groups id="sales-c" groups={[{ name: 'Customers', cols: ['Customer', 'Orders', 'Order value', 'To collect'], rows: custs.map((c) => { const a = b.orders.filter((o) => o.cust === c); return row('', c, a.length, inr(sum(a, (o) => o.value)), inr(sum(a.filter((o) => o.inv && !o.inv.paid), (o) => o.value))); }) }]} />
        : <Groups id="sales" groups={by(b.orders, (o) => o.stage, STAGES).map(([k, a]) => ({ name: k, cols: ['Order', 'Customer', 'Product', 'Units', 'Due', 'Value'], rows: a.map(orderRow(b)), meta: inr(sum(a, (o) => o.value)) }))} />}
    </>
  );
}
export function ErpSales() {
  return <ErpPage actions={() => <HeadButton label="New order" act="neworder" />}>{() => <SalesBody />}</ErpPage>;
}

// ———————————————————————————————————————————— Production

const WO_STATES = ['Stopped', 'Waiting for material', 'Running', 'Queued', 'In inspection', 'Completed'];
const FLOOR = ['Stores', 'Quality', 'Maintenance', 'Dispatch'];
function ProductionBody() {
  const { b } = useErp();
  const [tab, tabs] = useTabs(['Work orders', 'Crews', 'Product recipes']);
  const open = b.wos.filter((w) => w.left > 0);
  const teams = [...b.lineNames, ...FLOOR.filter((t) => b.people.some((p) => p.team === t))];
  const skills = (s: string[]) => s.map((k) => b.skillNames[k] ?? k).join(', ') || '–';
  return (
    <>
      <Tiles tiles={[
        { label: 'Lines running', value: `${b.lines.filter((l) => l.ok).length} of ${b.lines.length}` },
        { label: 'Units to make', value: num(sum(open, (w) => w.left)) },
        { label: 'Open work orders', value: open.length },
        { label: 'Operators in', value: `${sum(b.lines, (l) => Math.min(b.need, l.crewIn))} of ${b.need * b.lines.length} needed`, act: 'nav:people' },
      ]} />
      <LinesToday />
      {tabs}
      {tab === 'Work orders' && <Groups id="wo" groups={by(b.wos, (w) => w.state[0], WO_STATES).map(([k, a]) => ({ name: k, cols: ['Work order', 'Customer', 'Product', 'Line', 'Made'], rows: a.map((w) => row(`order:${w.so}`, w.id, w.cust, w.prodName, w.line, `${num(w.made)} of ${num(w.qty)}`)) }))} />}
      {tab === 'Crews' && <Groups id="crew" groups={teams.map((t) => {
        const ps = b.people.filter((p) => (p.movedTo || p.team) === t);
        const l = b.lines.find((x) => x.name === t);
        return {
          name: t, cols: ['Name', 'Role', 'Punched in', 'Today', 'Certified for'],
          rows: ps.map((p) => row(`person:${p.userId}`, p.name, p.role, p.inAt || '–', p.status === 'In' && p.movedTo ? <P label={`In, from ${p.team}`} tone="good" /> : statusPill(p.status), skills(p.skills))),
          meta: l?.gap ? <P label={`${l.gap} short`} tone="bad" /> : `${ps.filter((p) => p.status === 'In').length} in`,
        };
      })} />}
      {tab === 'Product recipes' && <Groups id="bom" groups={b.products.map((p) => ({ name: p.name, cols: ['Material', 'Per unit', 'Cost per unit'], rows: p.bom.map((x) => row('', x.name, `${x.qty} ${x.unit}`, inr(x.cost))), meta: `${inr(p.matCost)} a unit` }))} />}
    </>
  );
}
export function ErpManufacturing() {
  return <ErpPage actions={(b) => (b.orders.some((o) => !o.wo && !o.sent) ? <HeadButton label="New work order" act="newwo:" /> : null)}>{() => <ProductionBody />}</ErpPage>;
}

// ———————————————————————————————————————————— Inventory

function InventoryBody() {
  const { b } = useErp();
  const [tab, tabs] = useTabs(['Materials', 'Finished goods']);
  const m = b.materials;
  return (
    <>
      <Tiles tiles={[
        { label: 'Material value', value: inr(sum(m, (x) => x.stock * x.cost)) },
        { label: 'Materials short', value: m.filter((x) => x.status === 'Short').length },
        { label: 'Running low', value: m.filter((x) => x.status === 'Low').length },
        { label: 'Finished goods', value: num(sum(b.finished, (x) => x.ready + x.waiting)) },
      ]} />
      {tabs}
      {tab === 'Finished goods'
        ? <Groups id="fg" groups={[{ name: 'Finished goods', cols: ['Product', 'Ready to dispatch', 'Waiting for inspection'], rows: b.finished.map((x) => row('', x.name, num(x.ready), num(x.waiting))) }]} />
        : <Groups id="mat" groups={by(m, (x) => x.status, ['Short', 'Low', 'On order', 'Enough']).map(([k, a]) => ({ name: k, cols: ['Material', 'In stock', 'Needed', 'Reorder at', 'Supplier'], rows: a.map((x) => row(x.coming ? `receive:${x.coming}` : `buy:${x.key}`, x.name, `${num(x.stock)} ${x.unit}`, num(x.need), num(x.min), x.sup)) }))} />}
    </>
  );
}
export function ErpInventory() {
  return <ErpPage actions={(b) => { const s = b.materials.find((x) => x.status === 'Short'); return s ? <HeadButton label={`Order ${s.name.toLowerCase()}`} act={`buy:${s.key}`} /> : null; }}>{() => <InventoryBody />}</ErpPage>;
}

// ———————————————————————————————————————————— Purchase

function PurchaseBody() {
  const { b } = useErp();
  const [tab, tabs] = useTabs(['Purchase orders', 'Suppliers']);
  const op = b.pos.filter((p) => !p.got);
  return (
    <>
      <Tiles tiles={[
        { label: 'Open orders', value: op.length },
        { label: 'Overdue', value: op.filter((p) => p.status === 'Overdue').length },
        { label: 'Value on the way', value: inr(sum(op, (p) => p.value)) },
        { label: 'Suppliers', value: b.suppliers.length },
      ]} />
      {tabs}
      {tab === 'Suppliers'
        ? <Groups id="sup" groups={[{ name: 'Suppliers', cols: ['Supplier', 'Supplies', 'Lead time', 'On time'], rows: b.suppliers.map((s) => row('', s.name, s.supplies, `${s.leadDays} days`, `${s.onTime}%`)) }]} />
        : <Groups id="po" groups={by(b.pos, (p) => p.status, ['Overdue', 'On the way', 'Received']).map(([k, a]) => ({
          name: k, cols: ['Order', 'Material', 'Quantity', 'Supplier', k === 'Received' ? 'Received' : 'Due', 'Value'],
          rows: a.map((p) => row(p.got ? '' : `receive:${p.id}`, p.id, p.matName, `${num(p.qty)} ${p.unit}`, p.sup, fmt(p.got ?? p.due, b.today), inr(p.value))),
          meta: inr(sum(a, (p) => p.value)),
        }))} />}
    </>
  );
}
export function ErpPurchases() {
  return <ErpPage actions={() => <HeadButton label="New purchase order" act="buy:" />}>{() => <PurchaseBody />}</ErpPage>;
}

// ———————————————————————————————————————————— Quality

function QualityBody() {
  const { b } = useErp();
  const [tab, tabs] = useTabs(['Inspections', 'Rejections']);
  const waiting = b.insp.filter((i) => i.res === 'Waiting'), done = b.insp.filter((i) => i.res !== 'Waiting'), rejected = b.insp.filter((i) => i.rej);
  const total = sum(done, (i) => i.units), rej = sum(rejected, (i) => i.rej);
  return (
    <>
      <Tiles tiles={[
        { label: 'Waiting', value: waiting.length },
        { label: 'Units accepted', value: total ? `${(100 - (rej / total) * 100).toFixed(1)}%` : '–' },
        { label: 'Units rejected', value: rej },
        { label: 'Inspectors in', value: b.people.filter((p) => p.status === 'In' && p.skills.includes('el')).length, act: 'nav:people' },
      ]} />
      {tabs}
      {tab === 'Rejections'
        ? <Groups id="rej" groups={[...new Set(rejected.map((i) => i.why ?? 'Rejected'))].map((y) => ({ name: y, cols: ['Inspection', 'Product', 'Units', 'Date'], rows: rejected.filter((i) => (i.why ?? 'Rejected') === y).map((i) => row(`order:${i.order}`, i.id, i.prodName, i.rej, fmt(i.date, b.today))) }))} />
        : <Groups id="insp" groups={by(b.insp, (i) => i.res, ['Waiting', 'Rework', 'Passed']).map(([k, a]) => ({ name: k, cols: ['Inspection', 'Work order', 'Product', 'Units', 'Inspector'], rows: a.map((i) => row(i.res === 'Waiting' ? `inspect:${i.id}` : `order:${i.order}`, i.id, i.wo, i.prodName, num(i.units), i.by || 'Not assigned')) }))} />}
    </>
  );
}
export function ErpQuality() {
  return <ErpPage actions={(b) => { const w = b.insp.find((i) => i.res === 'Waiting'); return w ? <HeadButton label="Record inspection" act={`inspect:${w.id}`} /> : null; }}>{() => <QualityBody />}</ErpPage>;
}

// ———————————————————————————————————————————— Maintenance

function MaintenanceBody() {
  const { b } = useErp();
  const [tab, tabs] = useTabs(['Jobs', 'Machines']);
  const down = b.jobs.filter((j) => j.kind === 'Breakdown' && !j.done);
  const st = (j: (typeof b.jobs)[number]) => (j.done ? 'Completed' : j.kind === 'Breakdown' ? 'Breakdowns' : 'Planned service');
  return (
    <>
      <Tiles tiles={[
        { label: 'Machines', value: b.machines.length },
        { label: 'Down now', value: down.length },
        { label: 'Average uptime', value: `${(sum(b.machines, (m) => m.up) / Math.max(1, b.machines.length)).toFixed(1)}%` },
        { label: 'Technicians in', value: b.people.filter((p) => p.status === 'In' && p.skills.includes('fix')).length, act: 'nav:people' },
      ]} />
      {tabs}
      {tab === 'Machines'
        ? <Groups id="mach" groups={b.lineNames.map((l) => ({ name: l, cols: ['Machine', 'Uptime', 'Last service', 'Status'], rows: b.machines.filter((m) => m.line === l).map((m) => row(m.downJob ? `job:${m.downJob}` : '', m.name, `${m.up}%`, fmt(m.last, b.today), m.downJob ? <P label="Down" tone="bad" /> : <P label="Working" tone="good" />)) }))} />
        : <Groups id="jobs" groups={by(b.jobs, st, ['Breakdowns', 'Planned service', 'Completed']).map(([k, a]) => ({ name: k, cols: ['Job', 'Machine', 'Work', 'Technician', k === 'Completed' ? 'Done' : 'Due'], rows: a.map((j) => row(j.done ? '' : `job:${j.id}`, j.id, j.mach, j.what, j.by || 'Not assigned', fmt(j.done ?? j.due, b.today))) }))} />}
    </>
  );
}
export function ErpMaintenance() {
  return <ErpPage actions={(b) => { const j = b.jobs.find((x) => x.kind === 'Breakdown' && !x.done); return j ? <HeadButton label={j.by ? 'Mark as fixed' : 'Assign technician'} act={`job:${j.id}`} /> : null; }}>{() => <MaintenanceBody />}</ErpPage>;
}

// ———————————————————————————————————————————— Finance

const RUN_STATUS: Record<string, string> = { draft: 'Not approved yet', pending_approval: 'Waiting for approval', approved: 'Approved', paid: 'Paid' };
function FinanceBody() {
  const { b } = useErp();
  const [tab, tabs] = useTabs(['To collect', 'To pay', 'Product margins']);
  const f = b.finance, run = b.sowaka.run, lab = f.labour;
  const inv = b.orders.filter((o) => o.inv);
  const bills = b.pos.filter((p) => p.got);
  const salaryRow = run ? row('view:payruns', `${monthName(run.month)} salaries`, `Sowaka payroll, ${run.people} people`, RUN_STATUS[run.status] ?? run.status, inr(run.amount)) : null;
  const billRows = (paid: boolean) => bills.filter((p) => p.paid === paid).map((p) => row(paid ? '' : `paybill:${p.id}`, p.id, p.sup, fmt(p.got!, b.today), inr(p.value)));
  return (
    <>
      <Tiles tiles={[
        { label: 'Invoiced', value: inr(f.invoiced) },
        { label: 'To collect', value: inr(f.toCollect) },
        { label: 'To pay suppliers', value: inr(f.billsToPay) },
        { label: 'Labour per unit', value: lab ? inr(lab.perUnit) : 'Not set up', act: 'view:payruns', sub: lab ? `${monthName(lab.month)} payroll, ${num(lab.units)} units` : undefined },
      ]} />
      {tabs}
      {tab === 'To collect' && <Groups id="col" groups={([['Not invoiced yet', b.orders.filter((o) => o.sent && !o.inv)], ['Unpaid', inv.filter((o) => !o.inv!.paid)], ['Paid', inv.filter((o) => o.inv!.paid)]] as const).map(([k, a]) => ({
        name: k, cols: ['Invoice', 'Customer', 'Order', 'Date', 'Amount'],
        rows: a.map((o) => row(`order:${o.id}`, o.inv ? o.inv.id : 'Not created', o.cust, o.id, fmt(o.inv ? o.inv.date : o.sent!, b.today), inr(o.value))),
        meta: inr(sum(a, (o) => o.value)),
      }))} />}
      {tab === 'To pay' && <Groups id="pay" groups={[
        { name: 'Supplier bills, unpaid', cols: ['Bill', 'Pay to', 'Received', 'Amount'], rows: billRows(false), meta: inr(f.billsToPay) },
        { name: 'Salaries', cols: ['Run', 'From', 'Status', 'Net pay'], rows: salaryRow ? [salaryRow] : [] },
        { name: 'Supplier bills, paid', cols: ['Bill', 'Pay to', 'Received', 'Amount'], rows: billRows(true) },
      ]} />}
      {tab === 'Product margins' && <Groups id="mg" groups={b.products.map((p) => ({
        name: p.name, cols: ['Per unit', 'Amount'],
        rows: [
          row('', 'Selling price', inr(p.price)),
          row('nav:inventory', 'Material, from Inventory', inr(p.matCost)),
          row('view:payruns', 'Labour, from Sowaka payroll', p.labour == null ? 'Not set up' : inr(p.labour)),
          row('', 'Overheads', inr(p.overhead)),
          row('', 'Margin', p.margin == null ? '–' : inr(p.margin)),
        ],
        meta: p.margin == null ? '' : `${((p.margin / p.price) * 100).toFixed(1)}% margin`,
      }))} />}
    </>
  );
}
export function ErpAccounts() {
  return <ErpPage>{() => <FinanceBody />}</ErpPage>;
}

