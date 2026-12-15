/**
 * Scratch-database check of claim projects and several receipts a claim
 * (features.claimProjects, services/claim-projects.service.ts): what the claim form is
 * told, the receipt limits, how typed project names are grouped without the model,
 * the HR list, and HR's move / rename / merge. It drops and recreates its own
 * database, and refuses any other. Run with
 *   npm run claim-projects:check          (no model: every model call is skipped)
 *   npm run claim-projects:live           (also sends the example wordings to Suwi's model and prints its grouping)
 */
import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import { ObjectId } from 'mongodb';
import { app } from '../app';
import { authSessions, claimProjects, claimProjectWords, closeDb, companies, connectDb, getDb, reimbursementClaims, reimbursementTypes, users } from '../config/db';
import type { User } from '../models/user.model';
import { hashSessionToken } from '../services/auth.service';
import { llmConfigured } from '../suwi/llm';

const PORT = Number(process.env.CLAIM_PROJECTS_CHECK_PORT ?? 4097);
const LIVE = process.env.CLAIM_PROJECTS_LIVE === '1';
const ORG = 'sowaka';

let passed = 0, failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail).slice(0, 400)}`}`); }
}

const tokens: Record<string, string> = {};
let base = '/api';
type Answer = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(method: string, path: string, opts: { as?: string; body?: unknown; form?: FormData } = {}): Promise<Answer> {
  const headers: Record<string, string> = {};
  if (!opts.form) headers['content-type'] = 'application/json';
  if (opts.as) headers.authorization = `Bearer ${tokens[opts.as]}`;
  const res = await fetch(`http://127.0.0.1:${PORT}${base}${path}`, {
    method, headers, body: opts.form ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const person = (userId: string, org: string, extra: Partial<User> = {}): User => ({
  userId, name: userId, email: `${userId}@x.test`, org, lifecycleStatus: 'active', role: 'employee', employeeId: userId.toUpperCase(), ...extra,
} as User);
const today = new Date().toISOString().slice(0, 10);
const claim = (as: string, project?: string, note = '') =>
  call('POST', '/reimbursements', { as, body: { expenseDate: today, amount: 500, category: 'travel', note, ...(project === undefined ? {} : { project }) } });
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
function filesForm(n: number, field = 'receipts') {
  const form = new FormData();
  form.set('expenseDate', today); form.set('amount', '1200'); form.set('category', 'travel'); form.set('project', 'Delhi expo');
  for (let i = 0; i < n; i++) form.append(field, new Blob([PNG], { type: 'image/png' }), `bill-${i + 1}.png`);
  return form;
}
/** The claim once its grouping has run (it runs after the answer is sent). */
async function grouped(id: string) {
  for (let i = 0; i < (LIVE ? 60 : 30); i++) {
    const row = await reimbursementClaims().findOne({ _id: new ObjectId(id) });
    if (row?.projectBy) return row;
    await new Promise((r) => setTimeout(r, 100));
  }
  return reimbursementClaims().findOne({ _id: new ObjectId(id) });
}
const nameOf = async (projectId?: ObjectId) => (projectId ? (await claimProjects().findOne({ _id: projectId }))?.name : undefined);

(async () => {
  let server: Server | undefined;
  try {
    await connectDb();
    if (!/scratch/.test(getDb().databaseName)) throw new Error(`refusing to run against ${getDb().databaseName}`);
    await getDb().dropDatabase();
    await connectDb();
    if (!LIVE && llmConfigured()) throw new Error('a model key is set: the no-model check must run without one (use npm run claim-projects:check)');
    await companies().insertMany([
      { id: ORG, name: 'Sowaka Test', features: { claimProjects: true } },
      { id: 'plainco', name: 'Plain Co' },
    ] as never);
    await users().insertMany([
      person('hr', ORG, { dashboardAccess: true, dashboardAdmin: true }),
      person('leaveonly', ORG, { dashboardAccess: true, dashboardTabs: ['leave'] } as Partial<User>),
      person('riya', ORG), person('ishaan', ORG), person('aarav', ORG),
      person('plainemp', 'plainco'), person('plainhr', 'plainco', { dashboardAccess: true, dashboardAdmin: true }),
    ]);
    const now = new Date();
    for (const org of [ORG, 'plainco']) {
      await reimbursementTypes().insertOne({ org, name: 'Travel', maxLimit: 0, backdateDays: 30, active: true, createdAt: now, updatedAt: now });
    }
    if (LIVE) await getDb().collection('suwi_settings').insertOne({ org: ORG, enabled: true, monthlyBudgetUsd: 5 });
    for (const userId of ['hr', 'leaveonly', 'riya', 'ishaan', 'aarav', 'plainemp', 'plainhr']) {
      tokens[userId] = randomBytes(24).toString('hex');
      await authSessions().insertOne({ tokenHash: hashSessionToken(tokens[userId]), userId, createdAt: now, expiresAt: new Date(Date.now() + 3_600_000) });
    }
    server = app.listen(PORT);
    await new Promise((r) => setTimeout(r, 300));
    if ((await call('GET', '/reimbursements/types', { as: 'riya' })).status === 404) base = '';

    console.log('What the claim form is told');
    let a = await call('GET', '/reimbursements/types', { as: 'riya' });
    ok('switched on: a typed project and up to 10 receipts', a.status === 200 && a.body.claimProjects === true && a.body.maxReceipts === 10, a.body);
    a = await call('GET', '/reimbursements/types', { as: 'plainemp' });
    ok('switched off: no project, one receipt', a.status === 200 && a.body.claimProjects === false && a.body.maxReceipts === 1, a.body);

    console.log('Receipts');
    a = await call('POST', '/reimbursements', { as: 'riya', form: filesForm(11) });
    ok('11 receipts are refused', a.status === 400 && /up to 10/.test(a.body.message ?? a.body.error ?? JSON.stringify(a.body)), a);
    a = await call('POST', '/reimbursements', { as: 'plainemp', form: filesForm(2) });
    ok('switched off: two receipts are refused', a.status === 400 && /one receipt/i.test(JSON.stringify(a.body)), a);
    const before = await reimbursementClaims().countDocuments();
    a = await call('POST', '/reimbursements', { as: 'riya', form: filesForm(3) });
    ok('three receipts reach storage (none in this check: 503, nothing saved)', a.status === 503 && (await reimbursementClaims().countDocuments()) === before, a);
    const bad = filesForm(1); bad.append('receipts', new Blob([Buffer.from('hello')], { type: 'image/png' }), 'notes.txt');
    a = await call('POST', '/reimbursements', { as: 'riya', form: bad });
    ok('a file that is not a PDF, JPEG or PNG is named in the refusal', a.status === 400 && /notes\.txt/.test(JSON.stringify(a.body)), a);
    // A claim with three stored receipts (as storage would have saved it): all three come back, the first also as the old single receipt.
    const three = await reimbursementClaims().insertOne({
      userId: 'riya', expenseDate: new Date(`${today}T00:00:00Z`), amount: 900, category: 'travel', status: 'pending', createdAt: now, updatedAt: now,
      receiptName: 'a.png', receiptObjectKey: 'k/a.png', receiptContentType: 'image/png', receiptSize: 10,
      receipts: ['a', 'b', 'c'].map((n) => ({ name: `${n}.png`, objectKey: `k/${n}.png`, contentType: 'image/png', size: 10 })),
    });
    a = await call('GET', '/reimbursements/mine', { as: 'riya' });
    const mine = (a.body.claims ?? []).find((c: { id: string }) => c.id === three.insertedId.toHexString());
    ok('the employee sees all three receipts, in order', mine?.receipts?.map((r: { name: string }) => r.name).join() === 'a.png,b.png,c.png' && mine?.receiptName === 'a.png', mine);
    a = await call('GET', `/reimbursements/${three.insertedId.toHexString()}/receipt-url?index=7`, { as: 'riya' });
    ok('asking for a receipt past the last is a 404', a.status === 404, a);

    console.log('Typed projects, grouped without the model');
    a = await claim('riya', '  Mumbai client demo ');
    ok('a claim keeps the project as typed (spacing tidied)', a.status === 201 && a.body.claim?.project === 'Mumbai client demo', a.body);
    let row = await grouped(a.body.claim.id);
    const demo = row?.projectId;
    ok('the company\'s first project is started from the typed name', row?.projectBy === 'new' && (await nameOf(demo)) === 'Mumbai client demo', row);
    a = await claim('ishaan', 'MUMBAI client-demo!!');
    row = await grouped(a.body.claim.id);
    ok('the same words in another case and punctuation join it at once', row?.projectBy === 'match' && !!demo && row?.projectId?.equals(demo) === true, row);
    a = await claim('aarav', 'na');
    row = await grouped(a.body.claim.id);
    ok('"na" is not a project', row?.projectBy === 'none' && !row?.projectId, row);
    a = await claim('aarav', '');
    row = await reimbursementClaims().findOne({ _id: new ObjectId(a.body.claim.id) });
    ok('an empty project leaves the claim without one', a.status === 201 && !row?.projectInput && !row?.projectBy, row);
    a = await claim('plainemp', 'Some project');
    row = await reimbursementClaims().findOne({ _id: new ObjectId(a.body.claim.id) });
    ok('switched off: a typed project is ignored', a.status === 201 && !row?.projectInput, row);

    if (!LIVE) {
      a = await claim('ishaan', 'mumbai demo', 'Cab to the client office');
      row = await grouped(a.body.claim.id);
      const mumbaiDemo = row?.projectId;
      ok('a new wording with no model to ask starts its own project (never a guessed merge)', row?.projectBy === 'new' && (await nameOf(mumbaiDemo)) === 'Mumbai demo' && !mumbaiDemo?.equals(demo!), row);

      console.log('HR: the list and the corrections');
      a = await call('GET', '/admin/reimbursements', { as: 'hr' });
      const listed = (a.body.claims ?? []).find((c: { id: string }) => c.id === row?._id.toHexString());
      ok('each claim carries the typed name and its project', listed?.project === 'mumbai demo' && listed?.projectName === 'Mumbai demo' && listed?.projectBy === 'new', listed);
      a = await call('GET', '/admin/claim-projects', { as: 'hr' });
      ok('the projects are listed', a.status === 200 && a.body.projects?.map((p: { name: string }) => p.name).join() === 'Mumbai client demo,Mumbai demo', a.body);
      ok('switched off: the projects are refused', (await call('GET', '/admin/claim-projects', { as: 'plainhr' })).status === 403);
      ok('a dashboard user without the Reimbursements tab is refused', (await call('GET', '/admin/claim-projects', { as: 'leaveonly' })).status === 403);
      ok('an employee is refused', (await call('GET', '/admin/claim-projects', { as: 'riya' })).status === 403);

      a = await call('PATCH', `/admin/reimbursements/${row!._id.toHexString()}/project`, { as: 'hr', body: { projectId: demo!.toHexString() } });
      row = await reimbursementClaims().findOne({ _id: row!._id });
      ok('HR moves a claim into another project', a.status === 200 && row?.projectBy === 'hr' && row?.projectId?.equals(demo!) === true, a.body);
      a = await claim('aarav', 'Mumbai  Demo');
      row = await grouped(a.body.claim.id);
      ok('the wording follows HR: the next "Mumbai Demo" goes where HR put it', row?.projectBy === 'match' && row?.projectId?.equals(demo!) === true, row);
      ok('another company\'s HR cannot move it', (await call('PATCH', `/admin/reimbursements/${row!._id.toHexString()}/project`, { as: 'plainhr', body: { none: true } })).status === 403);

      a = await call('PATCH', `/admin/claim-projects/${mumbaiDemo!.toHexString()}`, { as: 'hr', body: { name: 'mumbai CLIENT demo' } });
      ok('renaming to a name that exists is refused, with merge offered', a.status === 409 && /merge/i.test(JSON.stringify(a.body)), a);
      a = await call('PATCH', `/admin/claim-projects/${mumbaiDemo!.toHexString()}`, { as: 'hr', body: { name: 'Mumbai roadshow' } });
      ok('a project is renamed', a.status === 200 && a.body.project?.name === 'Mumbai roadshow', a.body);
      const pune = await claim('riya', 'Pune site visit');
      await grouped(pune.body.claim.id);
      const puneRow = await reimbursementClaims().findOne({ _id: new ObjectId(pune.body.claim.id) });
      a = await call('POST', `/admin/claim-projects/${mumbaiDemo!.toHexString()}/merge`, { as: 'hr', body: { intoId: puneRow!.projectId!.toHexString() } });
      ok('a project is merged into another and removed', a.status === 200 && !(await claimProjects().findOne({ _id: mumbaiDemo })), a.body);
      ok('its wordings follow the merge', (await claimProjectWords().findOne({ org: ORG, key: 'mumbai demo' }))?.projectId?.equals(demo!) === true
        && (await claimProjectWords().findOne({ org: ORG, key: 'mumbai roadshow' }))?.projectId?.equals(puneRow!.projectId!) === true);
      a = await call('PATCH', `/admin/reimbursements/${pune.body.claim.id}/project`, { as: 'hr', body: { none: true } });
      row = await reimbursementClaims().findOne({ _id: new ObjectId(pune.body.claim.id) });
      ok('HR can take a claim out of every project', a.status === 200 && !row?.projectId && row?.projectBy === 'hr', row);
      a = await call('PATCH', `/admin/reimbursements/${pune.body.claim.id}/project`, { as: 'hr', body: { name: '  Delhi   expo ' } });
      row = await reimbursementClaims().findOne({ _id: new ObjectId(pune.body.claim.id) });
      ok('HR can move a claim into a new project by name', a.status === 200 && (await nameOf(row?.projectId)) === 'Delhi expo', a.body);

      console.log('A claim never grouped (a restart) is grouped when HR opens the list');
      const left = await reimbursementClaims().insertOne({
        userId: 'ishaan', expenseDate: new Date(`${today}T00:00:00Z`), amount: 300, category: 'travel', status: 'pending',
        createdAt: new Date(Date.now() - 120_000), updatedAt: now, projectInput: 'Mumbai client demo',
      });
      await call('GET', '/admin/reimbursements', { as: 'hr' });
      row = await grouped(left.insertedId.toHexString());
      ok('it joins its project', row?.projectBy === 'match' && row?.projectId?.equals(demo!) === true, row);
    } else {
      console.log('Suwi\'s grouping (live model)');
      const examples: [string, string, string][] = [
        ['ishaan', 'mumbai demo', 'Cab to client office, Andheri'],
        ['riya', 'MUM client dmeo', 'Flight change fee for the demo'],
        ['aarav', 'Client demo – Mumbai', 'Screen recording licence for the demo'],
        ['riya', 'Pune site visit', 'Train Mumbai to Pune'],
        ['ishaan', 'pune visit', 'Hotel in Pune'],
        ['aarav', 'new website', 'Hosting for the new site'],
        ['aarav', 'Website revamp', 'Design tool licence'],
        ['riya', 'Delhi expo stall', 'Stall booking'],
        ['ishaan', 'Mumbai office', 'Office supplies'],
        ['riya', 'travel', 'Auto fare'],
        ['ishaan', 'mumbai demo', 'Lunch with the client'],
      ];
      for (const [who, typed, note] of examples) {
        const res = await claim(who, typed, note);
        const r = await grouped(res.body.claim.id);
        console.log(`  ${JSON.stringify(typed).padEnd(26)} → ${(await nameOf(r?.projectId)) ?? 'No project'}  (${r?.projectBy})`);
      }
      const audit = await getDb().collection('suwi_audit').find({ org: ORG, page: 'claimprojects' }).toArray();
      const ms = audit.map((x) => x.tools?.[0]?.ms ?? 0);
      console.log(`  model calls: ${audit.length}, cost $${audit.reduce((s, x) => s + (x.costUsd ?? 0), 0).toFixed(5)}, ms each: ${ms.join(', ')}`);
    }

    console.log(`\n${passed} passed, ${failed} failed`);
  } catch (error) {
    console.error(error);
    failed += 1;
  } finally {
    server?.close();
    await closeDb().catch(() => undefined);
    process.exit(failed ? 1 : 0);
  }
})();
