/**
 * A company's overtime templates from the command line (the dashboard page is Setup › Attendance ›
 * Overtime templates): what it has, a template per office with a named approver, and moving requests
 * that are already waiting. Writing here is a production change.
 *
 * Nothing is written without --apply: every command first prints what it would do.
 *
 *   # The templates and how many people at each location are on each:
 *   node --env-file=.env --import tsx src/scripts/overtime-templates.ts show convrse
 *
 *   # A template per office: "Name=Location[+Location]:ApproverEmployeeCode". Each copies the Default's
 *   # rules, names the approver, and takes everyone at those locations who is on the Default now
 *   # (people on another template keep it, and are listed):
 *   node --env-file=.env --import tsx src/scripts/overtime-templates.ts by-location convrse \
 *     "Kolkata=Kolkata:CS269" "Gurgaon=Gurgaon+Gurugram:CS337" "Noida=Noida:CS79" --apply
 *
 *   # Requests already waiting follow their person's template (kept on each: who had it):
 *   node --env-file=.env --import tsx src/scripts/overtime-templates.ts move-pending convrse --apply
 */
import { companies, connectDb, overtimeTemplates, users } from '../config/db';
import {
  codeFor, ensureOvertimeTemplates, forget, movePendingOvertime, overtimeTemplateResolver,
} from '../services/overtimeTemplate.service';

const [command, org, ...rest] = process.argv.slice(2);
const apply = rest.includes('--apply');
const specs = rest.filter((arg) => !arg.startsWith('--'));
const ACTIVE = { lifecycleStatus: { $nin: ['offboarded', 'terminated'] } } as const;
const key = (location: string | undefined | null) => String(location ?? '').trim().toLowerCase();

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const staffOf = () => users().find(
  { org, ...ACTIVE, hiddenFromDirectory: { $ne: true } } as never,
  { projection: { _id: 0, userId: 1, org: 1, name: 1, employeeId: 1, location: 1, managerUserId: 1, overtimeTemplateCode: 1 } },
).toArray();

async function show() {
  const [all, staff, resolve] = await Promise.all([overtimeTemplates().find({ org }).sort({ isDefault: -1, name: 1 }).toArray(), staffOf(), overtimeTemplateResolver(org)]);
  const names = new Map(staff.map((p) => [p.userId, `${p.name} (${p.employeeId ?? ''})`]));
  for (const t of all) {
    const on = staff.filter((p) => resolve(p).code === t.code);
    const byLocation = new Map<string, number>();
    for (const p of on) byLocation.set(p.location ?? '(no location)', (byLocation.get(p.location ?? '(no location)') ?? 0) + 1);
    const approver = t.approver.kind === 'person' ? names.get(t.approver.userId) ?? t.approver.userId : t.approver.kind === 'hr' ? 'HR' : 'their manager';
    console.log(`  ${t.name}${t.isDefault ? ' (Default)' : ''} [${t.code}]: ${t.eligible ? `overtime on, ${t.backdateDays} days back` : 'no overtime'}; approved by ${approver}; ${on.length} people`
      + (on.length ? ` — ${[...byLocation].map(([l, n]) => `${l} ${n}`).join(', ')}` : ''));
  }
}

(async () => {
  await connectDb();
  if (!command || !org) fail('Usage: overtime-templates.ts show|by-location|move-pending <company id> ["Name=Location[+Location]:EmployeeCode" ...] [--apply]');
  if (!(await companies().findOne({ id: org }, { projection: { id: 1 } }))) fail(`No company "${org}".`);
  // The first read makes the company's templates from its shift templates' overtime rules.
  await ensureOvertimeTemplates(org);

  if (command === 'show') {
    console.log(`Overtime templates at ${org}:`);
    await show();
    process.exit(0);
  }

  if (command === 'by-location') {
    if (!specs.length) fail('Name at least one "Name=Location[+Location]:EmployeeCode".');
    const staff = await staffOf();
    const known = new Set(staff.map((p) => key(p.location)).filter(Boolean));
    const all = await overtimeTemplates().find({ org }).toArray();
    const def = all.find((t) => t.isDefault) ?? fail(`${org} has no Default overtime template.`);
    const resolve = await overtimeTemplateResolver(org);
    const taken = new Set<string>();
    console.log(`Now at ${org}:`);
    await show();
    console.log(`\n${apply ? 'Doing' : 'Would do'}:`);
    for (const spec of specs) {
      const match = /^(.+?)=(.+):([^:]+)$/.exec(spec) ?? fail(`"${spec}" is not Name=Location[+Location]:EmployeeCode.`);
      const [name, locations, code] = [match[1].trim(), match[2].split('+').map((l) => l.trim()).filter(Boolean), match[3].trim()];
      for (const location of locations) {
        if (!known.has(key(location))) fail(`Nobody at ${org} has the location "${location}".`);
        if (taken.has(key(location))) fail(`"${location}" is named twice.`);
        taken.add(key(location));
      }
      const approvers = staff.filter((p) => p.employeeId === code);
      if (approvers.length !== 1) fail(`${approvers.length} active people at ${org} have the employee code "${code}".`);
      const approver = approvers[0];
      const there = staff.filter((p) => locations.some((l) => key(l) === key(p.location)));
      const existing = all.find((t) => t.name.toLowerCase() === name.toLowerCase());
      const templateCode = existing?.code ?? codeFor(name, new Set(all.map((t) => t.code)));
      // On the Default (or already on this template): they take it. On another: they keep theirs.
      const moving = there.filter((p) => [def.code, templateCode].includes(resolve(p).code));
      const staying = there.filter((p) => !moving.includes(p));
      const rules = existing ?? def;
      console.log(`  "${name}" [${templateCode}] ${existing ? 'updated' : 'created'}: ${rules.eligible ? `overtime on, ${rules.backdateDays} days back` : 'no overtime'} (${existing ? 'its rules, kept' : "the Default's rules"}); approved by ${approver.name} (${code}); `
        + `${moving.length} of ${there.length} people at ${locations.join(', ')}`
        + ` (${moving.filter((p) => p.managerUserId === approver.userId).length} already report to them)`);
      if (staying.length) {
        const by = new Map<string, string[]>();
        for (const p of staying) by.set(resolve(p).name, [...(by.get(resolve(p).name) ?? []), `${p.name} (${p.employeeId ?? ''})`]);
        for (const [template, people] of by) console.log(`      stay on "${template}": ${people.join(', ')}`);
      }
      if (!apply) continue;
      const now = new Date();
      if (existing) {
        await overtimeTemplates().updateOne({ org, code: templateCode }, { $set: { approver: { kind: 'person', userId: approver.userId }, updatedAt: now } });
      } else {
        const doc = {
          org: org!, code: templateCode, name, description: `Overtime at ${locations.join(', ')}: approved by ${approver.name}`,
          eligible: def.eligible, backdateDays: def.backdateDays, approver: { kind: 'person' as const, userId: approver.userId },
          isDefault: false, createdAt: now, updatedAt: now,
        };
        await overtimeTemplates().insertOne(doc);
        all.push(doc as never);
      }
      await users().updateMany({ org, userId: { $in: moving.map((p) => p.userId) } }, { $set: { overtimeTemplateCode: templateCode } });
    }
    forget(org!);
    if (apply) {
      console.log(`\nSaved. Now at ${org}:`);
      await show();
    } else {
      console.log('\nNothing written. Add --apply to save.');
    }
    process.exit(0);
  }

  if (command === 'move-pending') {
    const staff = await staffOf();
    const names = new Map(staff.map((p) => [p.userId, `${p.name} (${p.employeeId ?? ''}${p.location ? `, ${p.location}` : ''})`]));
    const who = (userId: string | null) => (userId ? names.get(userId) ?? userId : 'HR');
    const { pending, moved } = await movePendingOvertime(org!, { apply });
    for (const row of moved) console.log(`  ${who(row.userId)}, ${row.workDate}: ${who(row.from)} -> ${who(row.to)}`);
    console.log(`${pending} pending at ${org}; ${moved.length} ${apply ? 'moved' : 'would move'}.${apply ? '' : ' Nothing written. Add --apply to move them.'}`);
    process.exit(0);
  }

  fail(`Unknown command "${command}".`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
