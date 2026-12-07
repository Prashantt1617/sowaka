/**
 * Checks that Suwi reads a sheet in whatever layout it arrives in (7 Dec 2026: an Excel given to Suwi to add
 * employees was not read). The column reader (services/sheetColumns), the table finder (suwi/sheet) and the
 * import through Suwi's tools, on a scratch database only:
 *   npm run suwi-sheet:check
 */
import { companies, connectDb, getDb, users } from '../config/db';
import type { User } from '../models/user.model';
import { cleanPhone, employmentType, looseField, monthFirstColumn, parseDate, properName } from '../services/sheetColumns';
import { confirmProposal, getProposal } from '../suwi/proposals';
import '../suwi/registry';
import { relevantTools } from '../suwi/areas';
import { describeSheet, parseSheet } from '../suwi/sheet';
import { contextFor, SUWI_AREAS, toolByName, toolsFor, type SuwiArea, type SuwiContext, type SuwiLevel } from '../suwi/tools';

let passed = 0;
let failed = 0;
function ok(label: string, condition: boolean, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`); }
}
const person = (userId: string, extra: Partial<User> = {}): User => ({
  userId, name: userId[0].toUpperCase() + userId.slice(1), email: `${userId}@x.test`, org: 'acme', lifecycleStatus: 'active', updatedAt: new Date(),
  role: 'employee', joiningDate: new Date('2024-01-01T00:00:00Z'), employeeId: `E-${userId}`, managerUserId: 'founder', ...extra,
} as User);
const run = (ctx: SuwiContext, name: string, input: Record<string, unknown>) => toolByName(name)!.run(ctx, input);
const data = (o: { data: unknown }) => o.data as Record<string, unknown>;
const refused = async (fn: () => Promise<unknown>) => { try { await fn(); return ''; } catch (e) { return (e as Error).message; } };

(async () => {
  console.log('Reading values');
  const dates: [string, string | null, boolean?][] = [
    ['2024-04-01', '2024-04-01'], ['2024-04-01 00:00:00', '2024-04-01'], ['2024-04-01T00:00:00.000Z', '2024-04-01'], ['2024/04/01', '2024-04-01'],
    ['01/04/2024', '2024-04-01'], ['1-4-24', '2024-04-01'], ['01.04.2024', '2024-04-01'], ['01/04/2024 00:00:00', '2024-04-01'],
    ['01-Apr-24', '2024-04-01'], ['1 Apr 2024', '2024-04-01'], ['1st April 2024', '2024-04-01'], ['01 April, 2024', '2024-04-01'],
    ['April 1, 2024', '2024-04-01'], ['Apr 1 2024', '2024-04-01'], ['20240401', '2024-04-01'], ['45383', '2024-04-01'],
    ['04/25/2024', '2024-04-25', true], ['04/25/2024', null], ['31/02/2024', null], ['Asha', null], ['', null],
  ];
  const wrong = dates.filter(([raw, want, mf]) => parseDate(raw, mf) !== want).map(([raw, , mf]) => [raw, parseDate(raw, mf)]);
  ok(`${dates.length} date forms read to the right day`, wrong.length === 0, wrong);
  ok('a column is month first only when its own values show it', monthFirstColumn(['04/25/2024', '01/02/2024']) && !monthFirstColumn(['25/04/2024', '04/25/2024']) && !monthFirstColumn(['01/02/2024', '03/04/2024']));
  ok('phone numbers lose spaces, dashes and Excel forms', cleanPhone('+91 98765-43210') === '+919876543210' && cleanPhone('9876543210.0') === '9876543210' && cleanPhone('9.87654321E9') === '9876543210' && cleanPhone('98765 43210 / 91234 56789') === '9876543210' && cleanPhone('see HR') === null);
  ok('names in capitals are written normally, mixed case is left alone', properName('RAHUL KUMAR SHARMA') === 'Rahul Kumar Sharma' && properName('asha  rao') === 'Asha Rao' && properName('Ritu McDonald') === 'Ritu McDonald' && properName("D'SOUZA A.K.") === "D'Souza A.K.");
  ok('employment types in other words', employmentType('Permanent') === 'full_time' && employmentType('On Roll') === 'full_time' && employmentType('Probation') === 'full_time' && employmentType('Consultant') === 'contract' && employmentType('Contractual') === 'contract' && employmentType('Apprentice') === 'intern' && employmentType('OBC') === undefined);

  console.log('Reading headers');
  const reads: [string, string | undefined][] = [
    ['Emp. Code', 'employeeId'], ['Employee No.', 'employeeId'], ['Staff Code', 'employeeId'], ['ID', 'employeeId'], ['Associate ID', 'employeeId'],
    ['Emp. Name', 'name'], ['Name of the Employee', 'name'], ["Employee's Name", 'name'], ['Name as per Aadhaar', 'name'], ['Candidate Name', 'name'],
    ['Official Mail ID', 'email'], ['E-mail Address', 'email'], ['Company Email ID', 'email'], ['Mob. No.', 'phone'], ['Contact No', 'phone'], ['WhatsApp Number', 'phone'],
    ['D.O.J', 'joiningDate'], ['Joined On', 'joiningDate'], ['Hire Date', 'joiningDate'], ['D.O.B.', 'birthday'], ['Desig.', 'designation'], ['Job Role', 'designation'],
    ['Dept.', 'department'], ['Department Name', 'department'], ['Base Location', 'location'], ['Work State', 'state'], ['Reporting Head', 'manager'], ['Manager Email', 'manager'],
    ['Line Manager', 'manager'], ['Nature of Employment', 'employeeType'], ['Sex', 'gender'], ['PAN No', 'pan'], ['IFSC Code', 'ifsc'],
    // Near misses: someone else's details, or something else altogether.
    ["Father's Name", undefined], ['Bank Name', undefined], ['Personal Email', undefined], ['Emergency Contact', undefined], ['Employee Contact No', 'phone'],
    ['Sr. No.', undefined], ['Date of Confirmation', undefined], ['Date of Leaving', undefined], ['Aadhaar No', undefined], ['Basic', undefined], ['Annual CTC', undefined],
    ['PF Account Number', undefined], ['Place of Birth', undefined], ['Nominee Name', undefined], ['HR Manager', undefined], ['Base Salary', undefined], ['First Name', undefined],
  ];
  const misread = reads.filter(([h, want]) => looseField(h) !== want).map(([h]) => [h, looseField(h) ?? null]);
  ok(`${reads.length} headers in other wordings read as the right field, near misses as nothing`, misread.length === 0, misread);

  console.log('Finding the table');
  const vendor = [
    'Acme Interiors Pvt Ltd,,,,,,,,,,,,,',
    'Employee Master as on 30-Nov-2026,,,,,,,,,,,,,',
    ',,,,,,,,,,,,,',
    'Sr. No.,Emp. Code,First Name,Last Name,Official Mail ID,Mob. No.,D.O.J,D.O.B.,Desig.,Dept.,Reporting Head,Nature of Employment,Status,Personal Email',
    '1,A-101,TARA,SEN,tara@x.test,+91 98765-43210,01-Apr-24,12/08/1996,Designer,Interiors,Dev Malhotra,Permanent,Active,tara.sen@mail.test',
    '2,A-102,OM,PURI,om@x.test,9876543211.0,15 Jan 2025,1998-03-02,Draughtsman,Interiors,E-dev,Contractual,Active,',
    '3,A-103,LEFT,PERSON,left@x.test,9876543212,01/02/2023,,Designer,Interiors,,Permanent,Resigned,',
    '4,E-asha,Asha,,asha@x.test,,,,Senior Designer,Interiors,,,Active,',
    ',,,,,,,,,,,,,',
    'Total,4,,,,,,,,,,,,',
    'Prepared by HR,,,,,,,,,,,,,',
  ].join('\n');
  const sheet = parseSheet('Employee Master.xlsx', vendor)!;
  ok('the header is found under the title rows, with the sheet\'s own row numbers', sheet.records?.[0].__row === '5' && sheet.records[0]['Emp. Code'] === 'A-101' && sheet.idColumn === 'Emp. Code', { id: sheet.idColumn, first: sheet.records?.[0] });
  ok('people are read by ID, email and First + Last Name', sheet.rows.length === 4 && sheet.rows[0].name === 'TARA SEN' && sheet.emailColumn === 'Official Mail ID' && sheet.nameColumn === 'First Name + Last Name', sheet.rows[0]);
  ok('the line for Suwi names the columns', /Its columns: Sr\. No\. \| Emp\. Code/.test(describeSheet(sheet)), describeSheet(sheet));
  const semi = parseSheet('list.csv', '﻿Emp Code;Name;Shift\r\nE-asha;Asha;General\r\nE-ravi;Ravi;Night\r\n')!;
  ok('a semicolon file with a byte-order mark is read', semi.rows.length === 2 && semi.rows[1].employeeId === 'E-ravi' && semi.rows[1].values.shift === 'Night', semi);
  const tabs = parseSheet('book.xlsx', '--- Sheet: Read me ---\nHow to fill this file,\nUse one row per person,\n\n--- Sheet: Staff ---\nStaff Code,Staff Name,Dept.\nE-asha,Asha,Interiors\n')!;
  ok('the tab with the table is used, not the first tab', tabs.tab === 'Staff' && tabs.rows.length === 1 && tabs.rows[0].values.department === 'Interiors', tabs);
  const twice = parseSheet('dup.csv', 'Emp ID,Name,Amount,Amount,\nE-asha,Asha,1,2,x\n')!;
  ok('a repeated header and an unnamed column keep their own values', twice.records?.[0]['Amount (2)'] === '2' && twice.records[0]['Column 5'] === 'x', twice.records);
  const days = parseSheet('att.csv', 'November attendance\nEmp ID,Name,1,2,3,4,5\nE-asha,Asha,P,P,A,P,P\n')!;
  ok('a header of mostly day numbers is still the header', days.rows.length === 1 && days.records?.[0]['3'] === 'A', days.records);
  const odd = parseSheet('odd.csv', 'Karmchari,Sign-in,Pad\nIla Roy,ila@x.test,Designer\nJay Shah,jay@x.test,Manager\n')!;
  ok('a sheet with no column Suwi knows keeps its rows for mapping', odd.rows.length === 0 && odd.records?.length === 2 && odd.records[1].Karmchari === 'Jay Shah', odd);
  ok('a file with no table at all reads as nothing', parseSheet('x.csv', 'just a note') === null);

  await connectDb();
  const db = getDb();
  if (!/scratch/.test(db.databaseName)) throw new Error(`refusing to run against ${db.databaseName}`);
  await db.dropDatabase();
  await connectDb();
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  await companies().insertMany([{ id: 'acme', name: 'Acme', departmentList: ['Exterior', 'Interiors'] }] as never[]);
  await users().insertMany([
    person('founder', { dashboardAccess: true, dashboardAdmin: true, canEditEmployeeDetails: true, managerUserId: undefined }),
    person('dev', { name: 'Dev Malhotra', department: 'Exterior', designation: 'Lead' }),
    person('asha', { department: 'Interiors', designation: 'Designer', phone: '+91 98111 22333' }),
    person('ravi', { department: 'Interiors', designation: 'Draughtsman' }),
  ]);
  const levels = Object.fromEntries(SUWI_AREAS.map((a) => [a.key, 'act'])) as Record<SuwiArea, SuwiLevel>;
  const ctx = contextFor((await users().findOne({ userId: 'founder' }))!, levels, today);

  console.log('Adding employees from a vendor\'s sheet');
  const sctx = { ...ctx, sheet };
  const plan = data(await run(sctx, 'people_import_plan', {}));
  ok('the plan: 2 new, 1 updated, the one who left not added', plan.newEmployees === 2 && plan.updated === 1 && (plan.notImported as { why: string }[]).length === 1 && /Resigned/.test((plan.notImported as { why: string }[])[0].why), plan);
  ok('every column is read without HR renaming anything', ['Emp. Code → Employee ID', 'First Name + Last Name → Full Name', 'Official Mail ID → Work Email', 'Mob. No. → Mobile', 'D.O.J → Date of Joining', 'D.O.B. → Date of Birth', 'Desig. → Designation', 'Dept. → Department', 'Reporting Head → Reporting Manager', 'Nature of Employment → Employee Type'].every((c) => (plan.columnsRead as string[]).includes(c)), plan.columnsRead);
  ok('what was not read is listed for Suwi, with what it could be', JSON.stringify((plan.unreadColumns as { header: string }[]).map((c) => c.header)) === '["Sr. No.","Status","Personal Email"]' && Boolean((plan.fieldKeys as Record<string, string>).location), [plan.unreadColumns, plan.fieldKeys]);
  ok('the notes say what was converted and left out', ['Full Name is read from', '1 row that is not a person', '1 person the sheet marks as having left', 'written all in capitals'].every((t) => (plan.notes as string[]).some((n) => n.includes(t))), plan.notes);
  // The Import page sends every column back when HR re-matches one: the name parts as "not used", the joined column as the name.
  const again = data(await run(sctx, 'people_import_plan', { mapping: { 'First Name': '', 'Last Name': '', 'First Name + Last Name': 'name', 'Sr. No.': '', Status: '', 'Personal Email': '', 'Desig.': 'designation' } }));
  ok('re-matching columns keeps the name read from First + Last Name', again.newEmployees === 2 && (again.columnsRead as string[]).includes('First Name + Last Name → Full Name'), again);
  const off = data(await run(sctx, 'people_import_plan', { mapping: { 'First Name + Last Name': '' } }));
  ok('HR can switch the joined name off', !(off.columnsRead as string[]).some((c) => /Full Name/.test(c)) && off.newEmployees === 0, off.columnsRead);
  const imp = await run(sctx, 'prepare_people_import', {});
  const card = await getProposal('founder', 'acme', imp.proposalId!);
  ok('one card: two new employees and one update', /2 new employees, 1 person updated/.test(card.title) && card.preview?.rows.length === 3, [card.title, card.preview]);
  const done = await confirmProposal('founder', 'acme', imp.proposalId!);
  const tara = await users().findOne({ email: 'tara@x.test' });
  const om = await users().findOne({ email: 'om@x.test' });
  ok('Confirm adds Tara as written normally, with her ID, phone, dates, type and manager', tara?.name === 'Tara Sen' && tara.employeeId === 'A-101' && tara.phone === '+919876543210' && tara.joiningDate?.toISOString().slice(0, 10) === '2024-04-01' && tara.birthday?.toISOString().slice(0, 10) === '1996-08-12' && tara.employeeType === 'full_time' && tara.managerUserId === 'dev' && tara.department === 'Interiors', tara);
  ok('Om: an Excel phone number, "15 Jan 2025", Contractual, manager by employee ID', om?.name === 'Om Puri' && om.phone === '9876543211' && om.joiningDate?.toISOString().slice(0, 10) === '2025-01-15' && om.birthday?.toISOString().slice(0, 10) === '1998-03-02' && om.employeeType === 'contract' && om.managerUserId === 'dev', om);
  ok('the person who left is not added, Asha is updated', !(await users().findOne({ email: 'left@x.test' })) && (await users().findOne({ userId: 'asha' }))?.designation === 'Senior Designer', done.message);

  console.log('Other layouts');
  const us = parseSheet('us.csv', 'Employee Number,Employee Name,Work Email,Hire Date,Cell\nB-1,Uma Rao,uma@x.test,04/25/2024,98111 22334\nB-2,Vir Das,vir@x.test,01/02/2025,98111 22335\n')!;
  const usPlan = data(await run({ ...ctx, sheet: us }, 'people_import_plan', {}));
  ok('a month-first date column is noticed and said', (usPlan.notes as string[]).some((n) => /"Hire Date" is read month first/.test(n)) && usPlan.newEmployees === 2, usPlan);
  const usImp = await run({ ...ctx, sheet: us }, 'prepare_people_import', {});
  await confirmProposal('founder', 'acme', usImp.proposalId!);
  ok('01/02/2025 in that column is 2 January', (await users().findOne({ email: 'vir@x.test' }))?.joiningDate?.toISOString().slice(0, 10) === '2025-01-02' && (await users().findOne({ email: 'uma@x.test' }))?.joiningDate?.toISOString().slice(0, 10) === '2024-04-25');
  const oddPlan = data(await run({ ...ctx, sheet: odd }, 'people_import_plan', {}));
  ok('headers in no known wording: the email column is found by what it holds', (oddPlan.columnsRead as string[]).includes('Sign-in → Work Email') && JSON.stringify((oddPlan.unreadColumns as { header: string }[]).map((c) => c.header)) === '["Karmchari","Pad"]', oddPlan);
  ok('without a name the rows are not imported, and Suwi is told why', oddPlan.newEmployees === 0 && (oddPlan.notImported as { why: string }[]).every((r) => /needs a Full Name/.test(r.why)), oddPlan.notImported);
  const mapped = await run({ ...ctx, sheet: odd }, 'prepare_people_import', { mapping: { Karmchari: 'name', Pad: 'designation' } });
  ok('with Suwi\'s own mapping the same sheet is prepared', Boolean(mapped.proposalId) && data(mapped).newEmployees === 2, mapped.data);
  const noMail = parseSheet('nomail.csv', 'Emp Code,Emp Name,Personal Email,Manager Email\nC-1,Zoya Khan,zoya@mail.test,dev@x.test\n')!;
  const noMailPlan = data(await run({ ...ctx, sheet: noMail }, 'people_import_plan', {}));
  ok('a personal email is never taken as the work email without HR saying so', !(noMailPlan.columnsRead as string[]).some((c) => /Work Email/.test(c)) && (noMailPlan.notes as string[]).some((n) => /No Work Email column was found\. "Personal Email" holds email addresses/.test(n)) && (noMailPlan.columnsRead as string[]).includes('Manager Email → Reporting Manager'), noMailPlan);
  const caste = parseSheet('cat.csv', 'Emp Code,Name,Email,Category,Title\nE-ravi,Ravi,ravi@x.test,OBC,Mr\n')!;
  const castePlan = data(await run({ ...ctx, sheet: caste }, 'people_import_plan', {}));
  ok('"Category" of General/OBC and "Title" of Mr/Ms are not read as employment type or designation', !(castePlan.columnsRead as string[]).some((c) => /Employee Type|Designation/.test(c)) && castePlan.unchanged === 1, castePlan);
  const same = parseSheet('same.csv', 'Emp Code,Mobile\nE-asha,9811122333\n')!;
  ok('the same phone written another way is not a change', data(await run({ ...ctx, sheet: same }, 'people_import_plan', {})).unchanged === 1);

  console.log('Bulk assign and tool choice');
  const bulkSheet = parseSheet('move.csv', 'Emp. Code,Dept.\nE-ravi,Exterior\nE-nobody,Exterior\n')!;
  const bulk = await run({ ...ctx, sheet: bulkSheet }, 'prepare_bulk_assign', { field: 'department', fromSheet: true });
  ok('Bulk assign reads "Emp. Code" and "Dept." and names the row it could not match', (bulk.proposalIds?.length ?? 0) === 1 && /Row 3 \(E-nobody\)/.test(JSON.stringify(bulk.data)), bulk.data);
  ok('a sheet with no people column says which columns it has', /Couldn't tell which column .* Its columns: Karmchari, Sign-in, Pad/.test(await refused(() => run({ ...ctx, sheet: odd }, 'prepare_bulk_assign', { field: 'department', value: 'Exterior', fromSheet: true }))));
  const offered = (q: string, s?: { salaryRegister?: boolean }) => relevantTools(toolsFor(ctx), q, 'overview', s).map((t) => t.name);
  ok('with a sheet loaded the import tools are always offered, whatever the message', ['add these', 'Have a look at the attached spreadsheet.', 'kar do', 'who is on leave today'].every((q) => ['prepare_people_import', 'people_import_plan', 'prepare_bulk_assign', 'prepare_leave_balance_import'].every((n) => offered(q, {}).includes(n))));
  ok('never more tools than the model takes', offered('add these', {}).length <= 120 && offered('add these', { salaryRegister: true }).length <= 120 && offered('add these', { salaryRegister: true }).includes('prepare_salary_register_setup'), offered('add these', {}).length);
  ok('without a sheet the list is what it was', JSON.stringify(offered('who is on leave today')) === JSON.stringify(relevantTools(toolsFor(ctx), 'who is on leave today', 'overview').map((t) => t.name)));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
