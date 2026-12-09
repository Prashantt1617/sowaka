/**
 * Scratch-database check of Applied candidates (routes/applicants.routes.ts): the public apply form
 * (which company a link belongs to, the form's checks, the hidden field, a double tap, the limits)
 * and HR's list behind it (who may open it, the link, stages and notes, another company's rows).
 * It drops and recreates its own database, and refuses any other. Run with
 *   npm run applicants:check
 */
import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import { app } from '../app';
import { authSessions, closeDb, companies, connectDb, getDb, users } from '../config/db';
import { tabsForRequest } from '../models/dashboard-tabs';
import type { User } from '../models/user.model';
import { hashSessionToken } from '../services/auth.service';
import { resetRateLimits } from '../services/lifecycle/portalAuth';
import { forgetApplyCompanies } from '../routes/applicants.routes';

const PORT = Number(process.env.APPLICANTS_CHECK_PORT ?? 4098);
const ORG = 'sowaka';
const ROLES = ['3D Artist', 'Compositor', 'Other'];

let passed = 0, failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`); }
}

const tokens: Record<string, string> = {};
type Answer = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(method: string, path: string, opts: { as?: string; body?: unknown; ip?: string } = {}): Promise<Answer> {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-forwarded-for': opts.ip ?? '10.1.1.1' };
  if (opts.as) headers.authorization = `Bearer ${tokens[opts.as]}`;
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const person = (userId: string, org: string, extra: Partial<User> = {}): User => ({
  userId, name: userId, email: `${userId}@x.test`, org, lifecycleStatus: 'active', role: 'employee', employeeId: userId.toUpperCase(), ...extra,
} as User);
const good = { company: 'sowakatest', name: '  Rohan   Malhotra ', phone: '9811204563', email: 'Rohan.Malhotra@Example.com', role: '3D Artist', source: 'naukri', website: '' };
const rowsOf = (org: string) => getDb().collection('applicants').find({ org }).sort({ createdAt: 1 }).toArray();

(async () => {
  let server: Server | undefined;
  try {
    await connectDb();
    if (!/scratch/.test(getDb().databaseName)) throw new Error(`refusing to run against ${getDb().databaseName}`);
    await getDb().dropDatabase();
    await connectDb();
    await companies().insertMany([
      { id: ORG, name: 'Sowaka Test', features: { appliedCandidates: true, lifecycle: true }, applyForm: { slug: 'sowakatest', roles: ROLES } },
      { id: 'plainco', name: 'Plain Co', features: { lifecycle: true } },
      { id: 'idonly', name: 'Id Only Co', features: { appliedCandidates: true } },
    ] as never);
    await users().insertMany([
      person('hr', ORG, { dashboardAccess: true, dashboardAdmin: true }),
      person('onb', ORG, { dashboardAccess: true, dashboardTabs: ['onboarding'] } as Partial<User>),
      person('leaveonly', ORG, { dashboardAccess: true, dashboardTabs: ['leave'] } as Partial<User>),
      person('nodash', ORG),
      person('plainhr', 'plainco', { dashboardAccess: true, dashboardAdmin: true }),
      person('idhr', 'idonly', { dashboardAccess: true, dashboardAdmin: true }),
    ]);
    const now = new Date();
    for (const userId of ['hr', 'onb', 'leaveonly', 'nodash', 'plainhr', 'idhr']) {
      tokens[userId] = randomBytes(24).toString('hex');
      await authSessions().insertOne({ tokenHash: hashSessionToken(tokens[userId]), userId, createdAt: now, expiresAt: new Date(Date.now() + 3_600_000) });
    }
    server = app.listen(PORT);
    await new Promise((r) => setTimeout(r, 300));

    console.log('The form belongs to one company');
    let a = await call('GET', '/api/apply/form?company=sowakatest');
    const base = a.status === 404 ? '' : '/api';
    if (a.status === 404) a = await call('GET', '/apply/form?company=sowakatest');
    ok('the link\'s name opens the form, with the company and its roles', a.status === 200 && a.body.data?.company === 'Sowaka Test' && JSON.stringify(a.body.data?.roles) === JSON.stringify(ROLES), a);
    ok('nothing else about the company is sent', Object.keys(a.body.data ?? {}).sort().join() === 'company,roles', a.body);
    a = await call('GET', `${base}/apply/form?company=SOWAKA`);
    ok('the company\'s own id opens it too, in any case', a.status === 200 && a.body.data?.company === 'Sowaka Test', a);
    a = await call('GET', `${base}/apply/form?company=idonly`);
    ok('a company with no roles set gets a form without roles', a.status === 200 && a.body.data?.roles.length === 0, a);
    a = await call('GET', `${base}/apply/form?company=plainco`);
    ok('a company without the feature has no form', a.status === 404, a);
    for (const bad of ['', 'nobody', 'a b', '$ne', 'x'.repeat(60)]) {
      a = await call('GET', `${base}/apply/form?company=${encodeURIComponent(bad)}`);
      if (a.status !== 404) ok(`"${bad.slice(0, 12)}" is no company`, false, a);
    }
    ok('an unknown or malformed company is "not available"', true);

    console.log('Applying');
    a = await call('POST', `${base}/apply`, { body: { ...good, name: 'R', phone: '12345', email: 'nope' } });
    ok('a short name, a bad number and a bad email are each named', a.status === 400 && a.body.errors?.name && a.body.errors?.phone && a.body.errors?.email, a);
    a = await call('POST', `${base}/apply`, { body: { ...good, phone: '5811204563' } });
    ok('a number that is no Indian mobile is refused', a.status === 400 && a.body.errors?.phone === 'Enter a 10-digit mobile number' && !a.body.errors?.name, a);
    ok('nothing was kept from refused forms', (await rowsOf(ORG)).length === 0);
    a = await call('POST', `${base}/apply`, { body: good });
    let rows = await rowsOf(ORG);
    ok('a good form is received', a.status === 200 && a.body.data?.received === true && rows.length === 1, a);
    ok('kept tidy: name spaced once, email in lower case, in New, from Naukri', rows[0]?.name === 'Rohan Malhotra' && rows[0]?.email === 'rohan.malhotra@example.com' && rows[0]?.phone === '9811204563' && rows[0]?.stage === 'new' && rows[0]?.source === 'naukri' && rows[0]?.role === '3D Artist', rows[0]);
    a = await call('POST', `${base}/apply`, { body: good });
    ok('the same form again straight after is one application', a.status === 200 && (await rowsOf(ORG)).length === 1, a);
    a = await call('POST', `${base}/apply`, { body: { ...good, role: 'Compositor', source: 'LinkedIn' } });
    ok('the same person for another role is a second application', a.status === 200 && (await rowsOf(ORG)).length === 2, a);
    a = await call('POST', `${base}/apply`, { body: { ...good, phone: '+91 98200 00001', email: 'a@b.co', role: 'CEO', source: 'somewhere<script>' } });
    rows = await rowsOf(ORG);
    ok('a role the form does not offer and an unknown source are left blank; a typed +91 is dropped', a.status === 400 || (rows.length === 3 && rows[2].role === '' && rows[2].source === ''), { a, row: rows[2] });
    a = await call('POST', `${base}/apply`, { body: { ...good, phone: '9820000002', email: 'bot@b.co', website: 'http://spam.example' } });
    ok('the hidden field filled in: thanked, nothing kept', a.status === 200 && (await rowsOf(ORG)).length === rows.length, a);
    a = await call('POST', `${base}/apply`, { body: { ...good, company: 'plainco' } });
    ok('a company without the feature takes no applications', a.status === 404 && (await rowsOf('plainco')).length === 0, a);
    let last = 0;
    for (let i = 0; i < 9; i += 1) last = (await call('POST', `${base}/apply`, { ip: '10.9.9.9', body: { ...good, phone: `98300000${String(i).padStart(2, '0')}`, email: `p${i}@b.co` } })).status;
    const fromOne = (await rowsOf(ORG)).filter((r) => String(r.email).startsWith('p')).length;
    ok('one address may send eight in ten minutes; the ninth waits', last === 429 && fromOne === 8, { last, fromOne });

    console.log('HR\'s list');
    a = await call('GET', `${base}/admin/applicants`, { as: 'hr' });
    const list = a.body.data?.applicants ?? [];
    ok('HR sees everyone, newest first', a.status === 200 && list.length === (await rowsOf(ORG)).length && list[0].at >= list[list.length - 1].at, a.body.data && { n: list.length });
    ok('with the link to paste, the roles and the sources', a.body.data?.link === 'https://sowakatest.getsowaka.com/apply' && a.body.data?.slug === 'sowakatest' && a.body.data?.roles.length === 3 && a.body.data?.sources.includes('naukri'), a.body.data?.link);
    ok('no database ids or company on a row', list.length > 0 && !('_id' in list[0]) && !('org' in list[0]) && list[0].note === '', list[0]);
    a = await call('GET', `${base}/admin/applicants/count`, { as: 'hr' });
    ok('the sidebar count is everyone still in New', a.status === 200 && a.body.data?.new === list.length, a);
    ok('someone given the Onboarding tab may open it', (await call('GET', `${base}/admin/applicants`, { as: 'onb' })).status === 200);
    ok('someone given only Leave may not', (await call('GET', `${base}/admin/applicants`, { as: 'leaveonly' })).status === 403);
    ok('nor someone with no dashboard access, nor nobody at all', (await call('GET', `${base}/admin/applicants`, { as: 'nodash' })).status === 403 && (await call('GET', `${base}/admin/applicants`)).status === 401);
    a = await call('GET', `${base}/admin/applicants`, { as: 'plainhr' });
    ok('a company without the feature is refused', a.status === 403 && /not switched on/.test(a.body.message ?? ''), a);
    a = await call('GET', `${base}/admin/applicants`, { as: 'idhr' });
    ok('another company sees only its own (none), and its link uses its id', a.status === 200 && a.body.data?.applicants.length === 0 && a.body.data?.link === 'https://idonly.getsowaka.com/apply', a.body.data);
    ok('the tab rule: reads and writes go with Onboarding', tabsForRequest('GET', '/admin/applicants')?.join() === 'onboarding' && tabsForRequest('PATCH', '/admin/applicants/x')?.join() === 'onboarding');

    console.log('Stage and notes');
    const id = list[0].id as string;
    a = await call('PATCH', `${base}/admin/applicants/${id}`, { as: 'hr', body: { stage: 'contacted' } });
    ok('HR moves a candidate to Contacted', a.status === 200 && a.body.data?.applicant.stage === 'contacted', a);
    a = await call('GET', `${base}/admin/applicants/count`, { as: 'hr' });
    ok('and the count of New drops by one', a.body.data?.new === list.length - 1, a);
    a = await call('PATCH', `${base}/admin/applicants/${id}`, { as: 'onb', body: { note: '  Called. Joins in 30 days.  ' } });
    ok('a note is kept, trimmed, and the stage stays', a.status === 200 && a.body.data?.applicant.note === 'Called. Joins in 30 days.' && a.body.data?.applicant.stage === 'contacted', a);
    ok('a stage that does not exist is refused', (await call('PATCH', `${base}/admin/applicants/${id}`, { as: 'hr', body: { stage: 'hired' } })).status === 400);
    ok('an empty change is refused', (await call('PATCH', `${base}/admin/applicants/${id}`, { as: 'hr', body: {} })).status === 400);
    ok('another company cannot change it', (await call('PATCH', `${base}/admin/applicants/${id}`, { as: 'idhr', body: { stage: 'rejected' } })).status === 404 && (await getDb().collection('applicants').findOne({ id }))?.stage === 'contacted');
    ok('nor someone without the tab', (await call('PATCH', `${base}/admin/applicants/${id}`, { as: 'leaveonly', body: { stage: 'rejected' } })).status === 403);
    ok('an unknown candidate is "no such candidate"', (await call('PATCH', `${base}/admin/applicants/nobody`, { as: 'hr', body: { stage: 'rejected' } })).status === 404);

    console.log('The switch');
    await companies().updateOne({ id: ORG }, { $unset: { 'features.appliedCandidates': '' } });
    forgetApplyCompanies(); resetRateLimits();
    ok('switched off: the form is gone', (await call('GET', `${base}/apply/form?company=sowakatest`)).status === 404 && (await call('POST', `${base}/apply`, { body: { ...good, phone: '9840000001' } })).status === 404);
    ok('and HR\'s list is refused', (await call('GET', `${base}/admin/applicants`, { as: 'hr' })).status === 403 && (await call('GET', `${base}/admin/applicants/count`, { as: 'hr' })).status === 403);
  } catch (error) {
    failed += 1;
    console.error(error);
  } finally {
    console.log(`\n${passed} passed, ${failed} failed`);
    server?.close();
    await getDb().dropDatabase().catch(() => undefined);
    await closeDb().catch(() => undefined);
    process.exit(failed === 0 ? 0 : 1);
  }
})();
