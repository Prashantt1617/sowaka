/**
 * Scratch-database check of documents and details on the employee's profile
 * (features.employeeDetails, services/employeeDetails.service.ts): the switch, the first
 * read (seeded from onboarding and payroll), sections and uploads to HR, HR's approve and
 * ask-again, the pending count, locks, files, Bank and PF to payroll, and who may see it.
 * It drops and recreates its own database, and refuses any other.
 *   npm run profile-details:check
 */
import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import { app } from '../app';
import { authSessions, candidateDocuments, closeDb, companies, connectDb, employeeDetails, employeePaymentDetails, getDb, journeys, lifecycleFiles, users } from '../config/db';
import type { User } from '../models/user.model';
import { hashSessionToken } from '../services/auth.service';

const PORT = Number(process.env.PROFILE_DETAILS_CHECK_PORT ?? 4097);
const ORG = 'sowaka';

let passed = 0, failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail).slice(0, 600)}`}`); }
}

const tokens: Record<string, string> = {};
type Answer = { status: number; body: any; bytes?: Buffer }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(method: string, path: string, opts: { as?: string; json?: unknown; form?: FormData; raw?: boolean } = {}): Promise<Answer> {
  const headers: Record<string, string> = {};
  if (opts.as) headers.authorization = `Bearer ${tokens[opts.as]}`;
  if (opts.json !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, { method, headers, body: opts.form ?? (opts.json !== undefined ? JSON.stringify(opts.json) : undefined) });
  if (opts.raw && res.ok) return { status: res.status, body: {}, bytes: Buffer.from(await res.arrayBuffer()) };
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const person = (userId: string, org: string, extra: Partial<User> = {}): User => ({
  userId, name: userId === 'neha' ? 'Neha Kapoor' : userId, email: `${userId}@x.test`, org, lifecycleStatus: 'active', role: 'employee', employeeId: userId.toUpperCase(), ...extra,
} as User);
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const upload = (tag: string) => {
  const f = new FormData();
  f.append('file', new Blob([Buffer.concat([PNG, Buffer.from(tag)])], { type: 'image/png' }), `${tag}.png`);
  return f;
};
const section = (a: Answer, key: string) => (a.body.sections ?? a.body.details?.sections ?? []).find((s: { key: string }) => s.key === key);
const doc = (a: Answer, key: string) => (a.body.documents ?? a.body.details?.documents ?? []).find((d: { key: string }) => d.key === key);

(async () => {
  let server: Server | undefined;
  try {
    await connectDb();
    if (!/scratch/.test(getDb().databaseName)) throw new Error(`refusing to run against ${getDb().databaseName}`);
    await getDb().dropDatabase();
    await connectDb();
    await companies().insertMany([
      { id: ORG, name: 'Sowaka Test', features: { employeeDetails: true, lifecycle: true } },
      { id: 'plainco', name: 'Plain Co', features: {} },
    ] as never);
    await users().insertMany([
      person('neha', ORG, { birthday: new Date('1996-08-14T00:00:00Z'), gender: 'female', phone: '+919811100412' } as Partial<User>),
      person('joiner', ORG),
      person('paid', ORG),
      person('hr', ORG, { dashboardAccess: true, dashboardAdmin: true } as Partial<User>),
      person('peopleonly', ORG, { dashboardAccess: true, dashboardTabs: ['employees'] } as Partial<User>),
      person('mgr', ORG, { dashboardAccess: true, dashboardScope: 'team' } as Partial<User>),
      person('plainemp', 'plainco'),
    ]);
    const now = new Date();
    for (const userId of ['neha', 'joiner', 'paid', 'hr', 'peopleonly', 'mgr', 'plainemp']) {
      tokens[userId] = randomBytes(24).toString('hex');
      await authSessions().insertOne({ tokenHash: hashSessionToken(tokens[userId]), userId, createdAt: now, expiresAt: new Date(Date.now() + 3_600_000) });
    }
    // A joiner who went through onboarding: personal approved, contact sent, Aadhaar approved, PAN in review.
    await journeys().insertOne({
      id: 'j1', org: ORG, kind: 'onboarding', userId: 'joiner', status: 'active', createdAt: now,
      templateSnapshot: { name: 'Standard', settings: {}, tasks: [] },
      profile: {
        personal: { fullName: 'Joiner One', dob: '1998-01-02', gender: 'Male', nationality: 'Indian' },
        contact: { mobile: '+919800000001', current: { line: '1 Main St', city: 'Pune', state: 'Maharashtra', pin: '411001' }, permanentSame: true },
      },
      profileApprovals: { personal: { byUserId: 'hr', byName: 'HR', at: now } },
      aboutYou: { emergencyContact: { name: 'Mum', relation: 'Parent', phone: '+919800000002' } },
    } as never);
    await lifecycleFiles().insertMany([
      { id: 'jf1', org: ORG, journeyId: 'j1', objectKey: 'x/1', name: 'aadhaar.png', contentType: 'image/png', size: 10, uploadedAt: now, uploadedBy: 'candidate' },
      { id: 'jf2', org: ORG, journeyId: 'j1', objectKey: 'x/2', name: 'pan.png', contentType: 'image/png', size: 10, uploadedAt: now, uploadedBy: 'candidate' },
    ] as never);
    await candidateDocuments().insertMany([
      { id: 'd1', org: ORG, journeyId: 'j1', docKey: 'aadhaar', label: 'Aadhaar card', required: true, fileIds: ['jf1'], status: 'approved', reviewedByName: 'HR' },
      { id: 'd2', org: ORG, journeyId: 'j1', docKey: 'pan', label: 'PAN card', required: true, fileIds: ['jf2'], status: 'in_review' },
      { id: 'd3', org: ORG, journeyId: 'j1', docKey: 'address_proof', label: 'Address proof', required: true, fileIds: [], status: 'todo' },
    ] as never);
    // Someone already in payroll.
    await employeePaymentDetails().insertOne({ org: ORG, userId: 'paid', accountHolder: 'Paid Person', bankName: 'HDFC', ifsc: 'HDFC0001234', accountLast4: '6612', uanLast4: '3307' } as never);

    server = app.listen(PORT);
    await new Promise((r) => setTimeout(r, 300));

    console.log('The switch');
    let a = await call('GET', '/employee-details', { as: 'plainemp' });
    ok('off: { enabled: false }', a.status === 200 && a.body.enabled === false, a);
    a = await call('PUT', '/employee-details/sections/personal', { as: 'plainemp', json: {} });
    ok('off: saving is 404', a.status === 404, a);
    a = await call('GET', '/employee-details');
    ok('signed out: 401', a.status === 401, a);

    console.log('An old employee, first read');
    a = await call('GET', '/employee-details', { as: 'neha' });
    ok('on: enabled, 6 sections, the default 8 documents', a.status === 200 && a.body.enabled === true && a.body.sections.length === 6 && a.body.documents.length === 8, a.body);
    ok('pending: 6 sections + 4 required documents = 10', a.body.pending === 10, a.body.pending);
    ok('prefilled from the record: name, date of birth, gender, mobile', a.body.prefill.fullName === 'Neha Kapoor' && a.body.prefill.dob === '1996-08-14' && a.body.prefill.gender === 'Female' && a.body.prefill.mobile === '+919811100412', a.body.prefill);
    ok('optional documents are not pending', doc(a, 'resume').required === false && doc(a, 'resume').status === 'todo');
    ok("the payslip reads as the last company's, with the first-job choice", doc(a, 'last_payslip').label === "Last company's payslip" && doc(a, 'last_payslip').firstJobChoice === true && !doc(a, 'resume').firstJobChoice, doc(a, 'last_payslip'));
    a = await call('POST', '/employee-details/documents/resume/first-job', { as: 'neha' });
    ok('first job: only the payslip can be marked', a.status === 400, a);
    a = await call('POST', '/employee-details/documents/last_payslip/first-job', { as: 'neha' });
    ok('first job: the payslip leaves the list; pending unchanged', a.status === 200 && !a.body.documents.some((d: { key: string }) => d.key === 'last_payslip') && a.body.documents.length === 7 && a.body.pending === 10, a.body);
    a = await call('GET', '/admin/employees/neha/details', { as: 'hr' });
    ok('HR does not see it either', a.status === 200 && !a.body.documents?.some((d: { key: string }) => d.key === 'last_payslip'), a.status);
    const twice = await Promise.all([call('GET', '/employee-details', { as: 'paid' }), call('GET', '/employee-details', { as: 'paid' })]);
    ok('two first reads at once: one record', twice.every((x) => x.status === 200) && (await employeeDetails().countDocuments({ userId: 'paid' })) === 1);

    console.log('Seeded from onboarding and payroll');
    a = await call('GET', '/employee-details', { as: 'joiner' });
    ok('personal: approved in onboarding, approved here', section(a, 'personal').status === 'approved', section(a, 'personal'));
    ok('contact and emergency: sent, in review', section(a, 'contact').status === 'in_review' && section(a, 'emergency').status === 'in_review');
    ok('education: to do', section(a, 'education').status === 'todo');
    ok('Aadhaar approved with its file; PAN in review; address proof to do', doc(a, 'aadhaar').status === 'approved' && doc(a, 'aadhaar').files[0]?.id === 'jf1' && doc(a, 'pan').status === 'in_review' && doc(a, 'address_proof').status === 'todo', a.body.documents);
    a = await call('GET', '/employee-details', { as: 'paid' });
    ok('in payroll: bank approved, shown as its last four', section(a, 'bank').status === 'approved' && a.body.values.bank.accountLast4 === '6612' && !JSON.stringify(a.body).includes('Enc'), a.body.values);

    console.log('Sections to HR');
    a = await call('PUT', '/employee-details/sections/personal', { as: 'neha', json: { fullName: '', dob: '1996-08-14', gender: 'Female' } });
    ok('onboarding’s rules: no name is refused', a.status === 400 && /full name/.test(a.body.error), a.body);
    a = await call('PUT', '/employee-details/sections/personal', { as: 'neha', json: { fullName: 'Neha Kapoor', dob: '1996-08-14', gender: 'Female', maritalStatus: 'Single' } });
    ok('personal sent: in review, pending 9', a.status === 200 && section(a, 'personal').status === 'in_review' && a.body.pending === 9, a.body);
    a = await call('PUT', '/employee-details/sections/emergency', { as: 'neha', json: { name: 'Sunita', relation: 'Parent', phone: '+919811100412' } });
    ok('emergency: their own number is refused', a.status === 400 && /someone else/.test(a.body.error), a.body);
    a = await call('PUT', '/employee-details/sections/emergency', { as: 'neha', json: { name: 'Sunita Kapoor', relation: 'Parent', phone: '+919900000208' } });
    ok('emergency sent', a.status === 200 && section(a, 'emergency').status === 'in_review' && a.body.values.emergencyContact.name === 'Sunita Kapoor');
    a = await call('PUT', '/employee-details/sections/ids', { as: 'neha', json: { aadhaar: '234567894821', pan: 'ABCDE1234F' } });
    ok('ID numbers: stored encrypted, shown as last four', a.status === 200 && a.body.values.ids.aadhaarLast4 === '4821' && a.body.values.ids.panLast4 === '234F' && !JSON.stringify(a.body).includes('234567894821'), a.body);
    const stored = await employeeDetails().findOne({ userId: 'neha' });
    ok('the full Aadhaar is not stored in plain text', !JSON.stringify(stored).includes('234567894821'));
    a = await call('PUT', '/employee-details/sections/salary', { as: 'neha', json: {} });
    ok('an unknown section: 400', a.status === 400, a.body);

    console.log('Documents to HR');
    a = await call('POST', '/employee-details/documents/pan/files', { as: 'neha', form: upload('pan1') });
    ok('PAN uploaded: in review, pending 6', a.status === 201 && doc(a, 'pan').status === 'in_review' && doc(a, 'pan').files.length === 1 && a.body.pending === 6, a.body);
    const panFile = doc(a, 'pan').files[0].id as string;
    const notPng = new FormData();
    notPng.append('file', new Blob([Buffer.from('hello')], { type: 'text/plain' }), 'x.txt');
    a = await call('POST', '/employee-details/documents/aadhaar/files', { as: 'neha', form: notPng });
    ok('not a PDF/JPG/PNG: refused', a.status === 400, a.body);
    a = await call('POST', '/employee-details/documents/nope/files', { as: 'neha', form: upload('x') });
    ok('an unknown document: 404', a.status === 404, a.body);
    a = await call('GET', `/employee-details/files/${panFile}`, { as: 'neha', raw: true });
    ok('their own file opens', a.status === 200 && a.bytes!.subarray(0, 8).equals(PNG.subarray(0, 8)), a.status);
    a = await call('GET', `/employee-details/files/${panFile}`, { as: 'paid' });
    ok('someone else’s file: 404', a.status === 404, a.status);

    console.log('HR reviews');
    a = await call('GET', '/admin/employees/neha/details', { as: 'hr' });
    ok('HR sees the same record', a.status === 200 && a.body.details.pending === 6, a.body);
    a = await call('GET', '/admin/employees/neha/details', { as: 'peopleonly' });
    ok('People › Employees alone: may see it', a.status === 200, a.status);
    a = await call('GET', '/admin/employees/neha/details', { as: 'mgr' });
    ok('a team-only manager: refused', a.status === 403, a.status);
    a = await call('GET', '/admin/employees/neha/details', { as: 'neha' });
    ok('an employee without the dashboard: refused', a.status === 403, a.status);
    a = await call('POST', '/admin/employees/neha/details/sections/education/review', { as: 'hr', json: { decision: 'approve' } });
    ok('a section not sent: cannot be approved', a.status === 409, a.body);
    a = await call('POST', '/admin/employees/neha/details/sections/personal/review', { as: 'hr', json: { decision: 'approve' } });
    ok('personal approved', a.status === 200 && section(a, 'personal').status === 'approved' && section(a, 'personal').reviewedByName === 'hr', a.body);
    a = await call('PUT', '/employee-details/sections/personal', { as: 'neha', json: { fullName: 'Neha K', dob: '1996-08-14', gender: 'Female' } });
    ok('approved: locked for the employee', a.status === 409, a.body);
    a = await call('POST', '/admin/employees/neha/details/documents/pan/review', { as: 'hr', json: { decision: 'send_back' } });
    ok('ask to re-upload needs a note', a.status === 400, a.body);
    a = await call('POST', '/admin/employees/neha/details/documents/pan/review', { as: 'hr', json: { decision: 'send_back', note: 'The photo is blurred.' } });
    ok('PAN sent back with the note', a.status === 200 && doc(a, 'pan').status === 'sent_back' && doc(a, 'pan').hrNote === 'The photo is blurred.', a.body);
    a = await call('GET', '/employee-details', { as: 'neha' });
    ok('the employee sees it pending again with the note (pending 7)', doc(a, 'pan').status === 'sent_back' && doc(a, 'pan').hrNote === 'The photo is blurred.' && a.body.pending === 7, a.body.pending);
    a = await call('POST', '/employee-details/documents/pan/files', { as: 'neha', form: upload('pan2') });
    ok('re-upload replaces the sent-back file', a.status === 201 && doc(a, 'pan').status === 'in_review' && doc(a, 'pan').files.length === 1 && doc(a, 'pan').files[0].id !== panFile, a.body);
    ok('the old file is removed', !(await lifecycleFiles().findOne({ id: panFile })));
    a = await call('POST', '/admin/employees/neha/details/documents/pan/review', { as: 'hr', json: { decision: 'approve' } });
    ok('PAN approved', a.status === 200 && doc(a, 'pan').status === 'approved' && !doc(a, 'pan').hrNote, a.body);
    a = await call('POST', '/employee-details/documents/pan/files', { as: 'neha', form: upload('pan3') });
    ok('approved document: no more uploads', a.status === 409, a.body);
    a = await call('POST', '/admin/employees/neha/details/sections/personal/review', { as: 'hr', json: { decision: 'send_back', note: 'Your date of birth differs from your Aadhaar' } });
    ok('HR can ask again after approving: unlocked', a.status === 200 && section(a, 'personal').status === 'sent_back', a.body);
    a = await call('PUT', '/employee-details/sections/personal', { as: 'neha', json: { fullName: 'Neha Kapoor', dob: '1996-08-15', gender: 'Female' } });
    ok('…and the employee can send it again', a.status === 200 && section(a, 'personal').status === 'in_review', a.body);

    console.log('Documents carried over from onboarding');
    a = await call('POST', '/admin/employees/joiner/details/documents/pan/review', { as: 'hr', json: { decision: 'send_back', note: 'Expired' } });
    a = await call('POST', '/employee-details/documents/pan/files', { as: 'joiner', form: upload('newpan') });
    ok('a re-upload over a journey file keeps the journey’s file', a.status === 201 && Boolean(await lifecycleFiles().findOne({ id: 'jf2' })), a.body);
    a = await call('GET', '/admin/lifecycle/files/jf1', { as: 'peopleonly' });
    ok('the dashboard file route still serves onboarding files to People', a.status !== 403, a.status);
    const own = doc(await call('GET', '/employee-details', { as: 'joiner' }), 'pan').files[0].id;
    a = await call('GET', `/admin/lifecycle/files/${own}`, { as: 'peopleonly' });
    ok('…and this record’s uploads too', a.status === 200, a);

    console.log('Bank and PF');
    a = await call('PUT', '/employee-details/sections/bank', { as: 'neha', json: { holderName: 'Neha Kapoor', bankName: 'HDFC', ifsc: 'HDFC0001234', accountNumber: '50100012346612', accountNumberAgain: '50100012346612', uan: '100200303307', nominees: [{ name: 'Sunita', relation: 'Mother', share: 60 }, { name: 'Rahul', relation: 'Brother', share: 30 }] } });
    ok('nominees must add up to 100', a.status === 400 && /100%/.test(a.body.error), a.body);
    a = await call('PUT', '/employee-details/sections/bank', { as: 'neha', json: { holderName: 'Neha Kapoor', bankName: 'HDFC', ifsc: 'HDFC0001234', accountNumber: '50100012346612', accountNumberAgain: '50100012346612', uan: '100200303307', nominees: [{ name: 'Sunita', relation: 'Mother', share: 60 }, { name: 'Rahul', relation: 'Brother', share: 40 }] } });
    ok('bank sent: last four only', a.status === 200 && section(a, 'bank').status === 'in_review' && a.body.values.bank.accountLast4 === '6612' && !JSON.stringify(a.body).includes('50100012346612'), a.body);
    a = await call('POST', '/admin/employees/neha/details/sections/bank/review', { as: 'peopleonly', json: { decision: 'approve' } });
    ok('without payroll access: approving bank is refused, nothing written', a.status === 403 && !(await employeePaymentDetails().findOne({ userId: 'neha' })), a.body);
    a = await call('POST', '/admin/employees/neha/details/sections/bank/review', { as: 'hr', json: { decision: 'approve' } });
    const pay = await employeePaymentDetails().findOne({ userId: 'neha' });
    ok('approved: written to payroll (account, UAN, nominees)', a.status === 200 && section(a, 'bank').status === 'approved' && pay?.accountLast4 === '6612' && pay?.uanLast4 === '3307' && pay?.nominees?.length === 2, { body: a.body, pay });
  } catch (error) {
    failed += 1;
    console.error(error);
  } finally {
    server?.close();
    await closeDb().catch(() => undefined);
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
  }
})();
