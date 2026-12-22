/**
 * Sets up Sowaka ERP's demo factory for one company (a demo company: never a real one).
 *
 *   tsx src/scripts/erp-factory-setup.ts --org sowakaerp                 dry run: prints the plan
 *   tsx src/scripts/erp-factory-setup.ts --org sowakaerp --apply         writes it, saves a manifest
 *   tsx src/scripts/erp-factory-setup.ts --org sowakaerp --punch-today --apply
 *                                                                        also punches today's factory crews in
 *   tsx src/scripts/erp-factory-setup.ts --undo <manifest.json> --apply  puts everything back
 *   tsx src/scripts/erp-factory-setup.ts --org sowakaerp --daily --apply the daily job: the factory starts again
 *                                                                        from today and today's crews punch in
 *
 * What it does:
 *  1. Gives the company's people factory teams and roles in Sowaka itself (department and designation):
 *     Line 1–3 (a line lead and operators), Stores, Quality, Maintenance and Dispatch, taken from the
 *     Production, Stores, Quality and Maintenance departments; the rest keep their team. So People in the
 *     dashboard and the ERP read the same workforce. The old values go in the manifest.
 *  2. Writes who is certified for what (coil winding, press operation, pump testing, machine repair).
 *  3. Writes the factory record (erp_factory) from today: orders, work orders, stock, purchase orders,
 *     machines and jobs (services/erp.service.ts demoFactory).
 *  4. With --punch-today: punches today's factory crews in (tag demoSeed 'erp-factory-day'), leaving a
 *     few out so Line 3 is short, as the demo's story needs. Punches already there are kept.
 *
 * Old ERP documents (erp_docs, the earlier furniture demo) are left alone.
 */
import { writeFileSync, readFileSync } from 'node:fs';
import { attendanceRecords, closeDb, companies, connectDb, users } from '../config/db';
import { demoFactory, erpFactory, resetFactory, today } from '../services/erp.service';

const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const has = (k: string) => process.argv.includes(k);
const APPLY = has('--apply');
const REAL = ['convrse', 'maxima', 'cde', 'credwise', 'caped', 'acmt', 'toyota', 'sowakahq'];

type Plan = { userId: string; name: string; from: { department?: string; designation?: string }; to: { department: string; designation: string }; skills: string[] };

const FACTORY_FROM = ['Production', 'Stores', 'Quality', 'Maintenance'];
/** Team, role, how many, and the skills its people get in turn. */
const TEAMS: [string, string, number, string[][]][] = [
  ['Line 1', 'Operator', 9, [['string', 'lam'], ['string'], ['string', 'lam'], ['string'], ['lam'], ['string'], ['string'], ['lam'], ['string']]],
  ['Line 2', 'Operator', 10, [['string', 'lam'], ['string', 'lam'], ['lam'], ['string'], ['string'], ['string'], ['string'], ['string'], ['string'], ['string']]],
  ['Line 3', 'Operator', 8, [['string', 'lam'], ['lam'], ['lam'], ['string'], ['string'], ['lam'], ['lam'], ['lam']]],
  ['Stores', 'Store keeper', 5, [[], ['lam'], [], [], []]],
  ['Quality', 'Inspector', 4, [['el'], ['el'], ['el'], ['el']]],
  ['Maintenance', 'Technician', 4, [['fix'], ['fix'], ['fix'], []]],
  ['Dispatch', 'Loader', 4, [[], [], [], []]],
];

async function main() {
  await connectDb();
  const undo = arg('--undo');
  if (undo) return undoFrom(undo);
  const org = arg('--org');
  if (!org) throw new Error('Say --org');
  if (REAL.includes(org)) throw new Error(`${org} is a real company: the demo factory goes only into a demo company`);
  const company = await companies().findOne({ id: org }, { projection: { _id: 0, id: 1, name: 1, departmentList: 1, designationList: 1 } });
  if (!company) throw new Error(`No company ${org}`);
  if (has('--daily')) return daily(org);

  const people = await users().find({ org, status: { $ne: 'exited' }, hiddenFromDirectory: { $ne: true } } as never, { projection: { _id: 0, userId: 1, name: 1, department: 1, designation: 1, joiningDate: 1 } }).sort({ department: 1, joiningDate: 1, name: 1 }).toArray();
  // Factory teams come from the shop-floor departments, oldest first; each line's first person leads it.
  const pool = people.filter((p) => FACTORY_FROM.includes(String(p.department ?? '')));
  const need = TEAMS.reduce((s, t) => s + t[2], 0);
  if (pool.length < need) throw new Error(`Only ${pool.length} people in ${FACTORY_FROM.join(', ')}; the factory needs ${need}`);
  const plan: Plan[] = [];
  let i = 0;
  for (const [team, role, n, skills] of TEAMS) {
    for (let k = 0; k < n; k++, i++) {
      const p = pool[i];
      const lead = team.startsWith('Line') && k === 0;
      plan.push({ userId: p.userId, name: p.name, from: { department: p.department, designation: p.designation }, to: { department: team, designation: lead ? 'Line lead' : role }, skills: skills[k] ?? [] });
    }
  }
  for (const p of pool.slice(i)) plan.push({ userId: p.userId, name: p.name, from: { department: p.department, designation: p.designation }, to: { department: 'Office', designation: 'Executive' }, skills: [] });
  for (const p of people.filter((x) => x.department === 'Purchase')) plan.push({ userId: p.userId, name: p.name, from: { department: p.department, designation: p.designation }, to: { department: 'Purchase', designation: /head|manager/i.test(String(p.designation)) ? 'Purchase Manager' : 'Purchase Executive' }, skills: [] });

  const counts: Record<string, number> = {};
  plan.forEach((p) => { counts[p.to.department] = (counts[p.to.department] ?? 0) + 1; });
  console.log(`${company.name} (${org}): ${people.length} people, ${plan.length} get a factory team`, counts);
  const existing = await erpFactory().findOne({ org }, { projection: { _id: 0, rev: 1 } });
  console.log(existing ? 'A factory record exists: it is started again from today' : 'No factory record yet: one is written');
  if (!APPLY) { console.log('Dry run. Add --apply to write.'); return; }

  const manifest = {
    org, at: new Date().toISOString(),
    people: plan.map((p) => ({ userId: p.userId, department: p.from.department ?? null, designation: p.from.designation ?? null })),
    lists: { departmentList: company.departmentList ?? null, designationList: company.designationList ?? null },
    factoryBefore: existing ? await erpFactory().findOne({ org }, { projection: { _id: 0 } }) : null,
    punches: [] as string[],
  };
  const file = `erp-factory-manifest-${org}-${Date.now()}.json`;
  writeFileSync(file, JSON.stringify(manifest));
  console.log('Manifest', file);

  for (const p of plan) await users().updateOne({ org, userId: p.userId }, { $set: { department: p.to.department, designation: p.to.designation, updatedAt: new Date() } });
  const depts = [...new Set(plan.map((p) => p.to.department))], desigs = [...new Set(plan.map((p) => p.to.designation))];
  await companies().updateOne({ id: org }, { $addToSet: { departmentList: { $each: depts }, designationList: { $each: desigs } } } as never);

  const skills = Object.fromEntries(plan.filter((p) => p.skills.length).map((p) => [p.userId, p.skills]));
  if (!existing) await erpFactory().insertOne(demoFactory(org, skills));
  else await erpFactory().updateOne({ org }, { $set: { skills } });
  await resetFactory(org);

  if (has('--punch-today')) {
    manifest.punches = await punchToday(org, plan);
    writeFileSync(file, JSON.stringify(manifest));
  }
  console.log('Done.');
}

/**
 * The demo's new day (the daily job): the factory starts again from today, as the design's demo does, and
 * today's crews are punched in. People's teams are read as they are now; nothing else changes.
 */
async function daily(org: string) {
  if (!(await erpFactory().findOne({ org }, { projection: { _id: 1 } }))) throw new Error(`${org} has no factory: run the setup first`);
  const teams = TEAMS.map((t) => t[0]);
  const people = await users().find({ org, department: { $in: teams }, status: { $ne: 'exited' } } as never, { projection: { _id: 0, userId: 1, name: 1, department: 1, designation: 1, joiningDate: 1 } }).sort({ joiningDate: 1, name: 1 }).toArray();
  const plan: Plan[] = people
    .map((p) => ({ userId: p.userId, name: p.name, from: {}, to: { department: String(p.department), designation: String(p.designation ?? '') }, skills: [] }))
    .sort((a, b) => Number(/lead/i.test(b.to.designation)) - Number(/lead/i.test(a.to.designation)));
  console.log(`${org} daily, ${today()}: ${plan.length} people in factory teams`);
  if (!APPLY) { console.log('Dry run. Add --apply to write.'); return; }
  await resetFactory(org);
  await punchToday(org, plan);
  console.log('Done.');
}

/**
 * Today's punches for the factory crews, between 07:40 and 07:59 IST. Line 3 loses two people (so it is
 * short, as the demo's story needs), Line 1 and Stores one each, Quality one. Existing punches stay.
 */
async function punchToday(org: string, plan: Plan[]): Promise<string[]> {
  const t = today();
  const skipIdx: Record<string, number[]> = { 'Line 1': [8], 'Line 3': [6, 7], Stores: [4], Quality: [3] };
  const byTeam: Record<string, Plan[]> = {};
  plan.forEach((p) => { (byTeam[p.to.department] ??= []).push(p); });
  const made: string[] = [];
  for (const [team, list] of Object.entries(byTeam)) {
    if (team === 'Office' || team === 'Purchase') continue;
    for (const [k, p] of list.entries()) {
      if ((skipIdx[team] ?? []).includes(k)) continue;
      const u = await users().findOne({ org, userId: p.userId }, { projection: { _id: 0, employeeId: 1 } });
      if (await attendanceRecords().findOne({ org, userId: p.userId, workDate: t })) continue;
      const minute = 40 + ((k * 7 + team.length) % 20);
      const punchIn = new Date(`${t}T07:${String(minute).padStart(2, '0')}:00+05:30`);
      const sourceKey = `manual|${u?.employeeId ?? p.userId}|${t}`;
      await attendanceRecords().insertOne({ org, userId: p.userId, employeeId: u?.employeeId ?? '', workDate: t, source: 'manual', sourceKey, punchIn, importedAt: punchIn, updatedAt: punchIn, demoSeed: 'erp-factory-day' } as never);
      made.push(sourceKey);
    }
  }
  console.log(`Punched in ${made.length} people for ${t}`);
  return made;
}

async function undoFrom(file: string) {
  const m = JSON.parse(readFileSync(file, 'utf8')) as { org: string; people: { userId: string; department: string | null; designation: string | null }[]; lists: { departmentList: string[] | null; designationList: string[] | null }; factoryBefore: Record<string, unknown> | null; punches: string[] };
  console.log(`Undo for ${m.org}: ${m.people.length} people, ${m.punches.length} punches, factory ${m.factoryBefore ? 'put back' : 'removed'}`);
  if (!APPLY) { console.log('Dry run. Add --apply to write.'); return; }
  for (const p of m.people) {
    const set: Record<string, unknown> = { updatedAt: new Date() }, unset: Record<string, ''> = {};
    if (p.department == null) unset.department = ''; else set.department = p.department;
    if (p.designation == null) unset.designation = ''; else set.designation = p.designation;
    await users().updateOne({ org: m.org, userId: p.userId }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) });
  }
  const lists: Record<string, unknown> = {}, gone: Record<string, ''> = {};
  for (const k of ['departmentList', 'designationList'] as const) { if (m.lists[k] == null) gone[k] = ''; else lists[k] = m.lists[k]; }
  await companies().updateOne({ id: m.org }, { ...(Object.keys(lists).length ? { $set: lists } : {}), ...(Object.keys(gone).length ? { $unset: gone } : {}) } as never);
  if (m.punches.length) await attendanceRecords().deleteMany({ org: m.org, sourceKey: { $in: m.punches }, demoSeed: 'erp-factory-day' } as never);
  if (m.factoryBefore) await erpFactory().replaceOne({ org: m.org }, m.factoryBefore as never, { upsert: true });
  else await erpFactory().deleteOne({ org: m.org });
  console.log('Undone.');
}

main().then(() => closeDb()).then(() => process.exit(0)).catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
