/**
 * Checks that Suwi reads a sheet in whatever layout it arrives in (7 Dec 2026: an Excel given to Suwi to add
 * employees was not read). The column reader (services/sheetColumns), the table finder (suwi/sheet) and the
 * import through Suwi's tools, on a scratch database only:
 *   npm run suwi-sheet:check
 */
import { ObjectId } from 'mongodb';
import { companies, connectDb, getDb, users } from '../config/db';
import type { User } from '../models/user.model';
import { cleanPhone, employmentType, looseField, monthFirstColumn, parseDate, properName } from '../services/sheetColumns';
import { confirmProposal, getProposal, propose } from '../suwi/proposals';
import '../suwi/registry';
import { relevantTools } from '../suwi/areas';
import { askSuwi } from '../suwi/agent';
import { asksAboutCard, cardAnswer, cardsNote, recentCards } from '../suwi/cards';
import { describeSheet, lastSheet, parseSheet, rememberSheet } from '../suwi/sheet';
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
  const usImp = await run({ ...ctx, sheet: us }, 'prepare_people_import', { skip: ['all'] });
  await confirmProposal('founder', 'acme', usImp.proposalId!);
  ok('01/02/2025 in that column is 2 January', (await users().findOne({ email: 'vir@x.test' }))?.joiningDate?.toISOString().slice(0, 10) === '2025-01-02' && (await users().findOne({ email: 'uma@x.test' }))?.joiningDate?.toISOString().slice(0, 10) === '2024-04-25');
  const oddPlan = data(await run({ ...ctx, sheet: odd }, 'people_import_plan', {}));
  ok('headers in no known wording: the email column is found by what it holds', (oddPlan.columnsRead as string[]).includes('Sign-in → Work Email') && JSON.stringify((oddPlan.unreadColumns as { header: string }[]).map((c) => c.header)) === '["Karmchari","Pad"]', oddPlan);
  ok('without a name the rows are not imported, and Suwi is told why', oddPlan.newEmployees === 0 && (oddPlan.notImported as { why: string }[]).every((r) => /needs a Full Name/.test(r.why)), oddPlan.notImported);
  const mapped = await run({ ...ctx, sheet: odd }, 'prepare_people_import', { mapping: { Karmchari: 'name', Pad: 'designation' }, skip: ['all'] });
  ok('with Suwi\'s own mapping the same sheet is prepared', Boolean(mapped.proposalId) && data(mapped).newEmployees === 2, mapped.data);
  console.log('No work email: the personal email signs in');
  const noMail = parseSheet('nomail.csv', 'Emp Code,Emp Name,Personal Email,Manager Email\nC-1,Zoya Khan,zoya@mail.test,dev@x.test\n')!;
  const noMailPlan = data(await run({ ...ctx, sheet: noMail }, 'people_import_plan', {}));
  ok('a sheet with only a personal email column: it is the sign-in email, and the card says so', (noMailPlan.columnsRead as string[]).includes('Personal Email → Work Email') && noMailPlan.newEmployees === 1 && (noMailPlan.notes as string[]).some((n) => /no Work Email column, so "Personal Email" is the email each person signs in with/.test(n)) && (noMailPlan.columnsRead as string[]).includes('Manager Email → Reporting Manager'), noMailPlan);
  const mixed = parseSheet('mixed.csv', 'Emp Code,Name,Work Email,Personal Email\nD-1,Kia Roy,kia@x.test,kia@mail.test\nD-2,Lal Jha,,lal@mail.test\nE-ravi,Ravi,,ravi.home@mail.test\nD-4,Mo Ali,,\n')!;
  const mixedPlan = data(await run({ ...ctx, sheet: mixed }, 'people_import_plan', {}));
  ok('row by row: the work email where there is one, the personal email where there is none', mixedPlan.newEmployees === 2 && (mixedPlan.notes as string[]).some((n) => /1 new employee has no work email: their personal email \("Personal Email"\) is the email they sign in with/.test(n)), mixedPlan);
  ok('the personal email column shows as used, not ignored', (mixedPlan.columnsRead as string[]).includes('Work Email, else Personal Email → Work Email') && !(mixedPlan.unreadColumns as { header: string }[]).some((c) => c.header === 'Personal Email'), [mixedPlan.columnsRead, mixedPlan.unreadColumns]);
  ok('someone already here keeps their sign-in email; someone with no email at all is still asked for', mixedPlan.unchanged === 1 && (mixedPlan.notImported as { row: number; why: string }[]).length === 1 && (mixedPlan.notImported as { row: number }[])[0].row === 5, mixedPlan);
  const mctx = { ...ctx, sheet: mixed };
  const m1 = await run(mctx, 'prepare_people_import', {});
  ok('Suwi asks before using a personal email, yes or no', !m1.proposalId && /Missing: work email \(1\), email \(1\), reporting manager \(2\), date of joining \(2\)\.\n\nNo work email for Lal Jha\. Use the personal email to sign in\?$/.test(m1.say ?? '') && JSON.stringify(m1.followUps) === JSON.stringify(['Yes, use personal emails', "No, I'll give work emails"]), [m1.say, m1.followUps]);
  const m2 = await run(mctx, 'prepare_people_import', { answer: 'Yes, use personal emails' });
  ok('then the person with no email at all: nobody is added without one', /^Mo Ali has no email, and nobody is added without one/.test(m2.say ?? '') && m2.followUps?.[0] === 'Leave them out', m2.say);
  const m3 = await run(mctx, 'prepare_people_import', { answer: 'mo.ali@x.test' });
  ok('an email typed in chat is taken; next the reporting manager, with people to pick', /^No reporting manager for Kia Roy, Lal Jha and Mo Ali\. Who do they report to\?$/.test(m3.say ?? '') && m3.followUps?.includes('Skip reporting manager') === true && m3.followUps.includes('Asha'), [m3.say, m3.followUps]);
  const m4 = await run(mctx, 'prepare_people_import', { answer: 'Dev Malhotra' });
  ok('a name picked is their manager; next the joining date', /^No date of joining for Kia Roy, Lal Jha and Mo Ali\. What is it\?$/.test(m4.say ?? '') && m4.followUps?.[0] === 'Use today', [m4.say, m4.followUps]);
  const mixedImp = await run(mctx, 'prepare_people_import', { answer: 'Use today' });
  ok('with nothing left open the card is made, and the reply is one line', Boolean(mixedImp.proposalId) && mixedImp.say === 'Ready: 3 new employees on the card. Check it and press Confirm.', mixedImp.say);
  await confirmProposal('founder', 'acme', mixedImp.proposalId!);
  ok('Confirm: Kia signs in with the work email, Lal with the personal one, Mo with the one typed; all under Dev; Ravi unchanged', (await users().findOne({ email: 'kia@x.test', employeeId: 'D-1' }))?.managerUserId === 'dev' && Boolean(await users().findOne({ email: 'lal@mail.test', employeeId: 'D-2' })) && (await users().findOne({ email: 'mo.ali@x.test' }))?.joiningDate?.toISOString().slice(0, 10) === today && (await users().findOne({ userId: 'ravi' }))?.email === 'ravi@x.test');
  const noCtx = { ...ctx, sheet: parseSheet('no.csv', 'Emp Code,Name,Work Email,Personal Email,Reporting Manager,Date of Joining\nF-1,Pia Rao,,pia@mail.test,E-dev,2026-12-01\nF-2,Raj Oza,,raj@mail.test,E-dev,2026-12-01\n')! };
  await run(noCtx, 'prepare_people_import', {});
  const n2 = await run(noCtx, 'prepare_people_import', { answer: "No, I'll give work emails" });
  ok('"No": the personal emails are not used, and Suwi asks for the work emails', /^Pia Rao and Raj Oza have no email, and nobody is added without one .*What are their work emails, in that order\?$/.test(n2.say ?? ''), n2.say);
  const n3 = await run(noCtx, 'prepare_people_import', { answer: 'pia@x.test, raj@x.test' });
  await confirmProposal('founder', 'acme', n3.proposalId!);
  ok('the work emails typed in chat are what they sign in with', Boolean(await users().findOne({ email: 'pia@x.test', employeeId: 'F-1' })) && Boolean(await users().findOne({ email: 'raj@x.test', employeeId: 'F-2' })) && !(await users().findOne({ email: 'pia@mail.test' })));
  const only = { ...ctx, sheet: parseSheet('only.csv', 'Emp Code,Name,Personal Email,Reporting Manager,Date of Joining\nK-1,Vik Roy,vik@mail.test,E-dev,2026-12-01\n')! };
  const o1 = await run(only, 'prepare_people_import', {});
  ok('a sheet with only a personal email column is asked about too', /^1 new person in only\.csv\. Missing: work email \(1\)\.\n\nNo work email for Vik Roy\. Use the personal email to sign in\?$/.test(o1.say ?? ''), o1.say);
  const o2 = await run(only, 'prepare_people_import', { answer: 'no' });
  ok('"no" there: Suwi asks for the work email instead of adding them', /^Vik Roy has no email, and nobody is added without one .*What is the work email\?$/.test(o2.say ?? '') && !o2.proposalId, o2.say);
  const o3 = await run(only, 'prepare_people_import', { answer: 'vik@x.test' });
  ok('and the email typed is the one on the card', Boolean(o3.proposalId), [o3.say, o3.data]);
  await users().insertOne(person('other', { org: 'elseco', email: 'wes@mail.test' }));
  const takenCtx = { ...ctx, sheet: parseSheet('taken.csv', 'Emp Code,Name,Work Email,Reporting Manager,Date of Joining\nL-1,Wes Roy,wes@mail.test,E-dev,2026-12-01\n')! };
  const t1 = await run(takenCtx, 'prepare_people_import', {});
  ok('an email that belongs to an account in another company is asked about, not dropped', !t1.proposalId && /^1 new person in taken\.csv\. Missing: an email not already in use \(1\)\.\n\nThe email for Wes Roy is already used by an account in another company/.test(t1.say ?? ''), t1.say);
  ok('the email question cannot be skipped', data(await run(takenCtx, 'prepare_people_import', { answer: 'Skip the rest' })).understood === false);
  const t2 = await run(takenCtx, 'prepare_people_import', { answer: 'Leave them out' });
  ok('left out, there is nothing to import, said in one line', !t2.proposalId && /^Nothing to import from taken\.csv/.test(t2.say ?? ''), t2.say);
  const structured = { ...ctx, sheet: parseSheet('st.csv', 'Name,Personal Email\nSia Rao,sia@mail.test\nTej Oza,tej@mail.test\n')! };
  await run(structured, 'prepare_people_import', {});
  const s2 = await run(structured, 'prepare_people_import', { usePersonalEmail: true, fill: [{ who: 'Sia Rao', field: 'employeeId', value: 'G-1' }, { who: 'Tej', field: 'employeeId', value: 'G-2' }], fillAll: { manager: 'E-dev', joiningDate: '2026-12-10' } });
  ok('the same answers passed by the model (yes, IDs per person, one manager and date for all) reach the card', Boolean(s2.proposalId), [s2.say, s2.data]);
  await confirmProposal('founder', 'acme', s2.proposalId!);
  ok('and are saved', (await users().findOne({ email: 'tej@mail.test' }))?.employeeId === 'G-2' && (await users().findOne({ email: 'sia@mail.test' }))?.managerUserId === 'dev' && (await users().findOne({ email: 'sia@mail.test' }))?.joiningDate?.toISOString().slice(0, 10) === '2026-12-10');
  const one = await run(ctx, 'prepare_add_employee', { name: 'Nia Paul', personalEmail: 'nia@mail.test', designation: 'Designer' });
  const oneCard = await getProposal('founder', 'acme', one.proposalId!);
  ok('adding one person with only a personal email: it is the sign-in email, said on the card', oneCard.lines.some((l) => /No work email was given, so their personal email \(nia@mail\.test\) is the email they sign in with/.test(l.text)), oneCard.lines);
  await confirmProposal('founder', 'acme', one.proposalId!);
  ok('Confirm adds Nia signing in with it', (await users().findOne({ email: 'nia@mail.test' }))?.name === 'Nia Paul');

  console.log('A form: a field beside its value, one person per tab');
  const formTab = (name: string, mail: string, mobile: string, doj: string, mgr: string) => [
    'Employee profile,,,Work details,,,Salary,',
    `- Employee ID,,,- Date of joining,${doj},,- Bank name,`,
    `- Full name,${name},,- Designation,HR Executive,,- Account holder name,`,
    '- Work email,,,- Department,Operations,,- Account type,',
    `- Mobile number,${mobile},,- Employee type,Executive,,- Account number,`,
    `- Personal email,${mail},,- Reporting manager,${mgr},,- IFSC,`,
    '- Gender,Female,,- Director,Dev Malhotra,,- PAN,',
    '- Date of birth,,,- Branch name,Jodhpur,,- UAN,',
    '- Differently abled,,,- Office location,,,- PF applicable,',
    '"- House / flat, street and area",,,- State,Rajasthan,,- ESI applicable,',
    '- Landmark,,,,,,- Tax regime,',
    '"- City, state and PIN code",,,,,,- Tax declarations,',
  ].join('\n');
  const formText = [['Rita', formTab('Rita Solan', 'rita@mail.test', '86900 01111', '2026-02-01', 'Dev Malhotra')], ['Kani', formTab('Kani Sen', 'kani@mail.test', '85200 02222', '2026-07-27', 'Dev Malhotra')], ['Musk ', formTab('Musk Sen', 'musk@mail.test', '9876500033', '2026-09-01', 'Nobody Here')]]
    .map(([tab, csv]) => `--- Sheet: ${tab} ---\n${csv}`).join('\n\n');
  const form = parseSheet('still to share.xlsx', formText)!;
  ok('three tabs of a form are three people, one row each', form.form?.people === 3 && JSON.stringify(form.form.tabs) === '["Rita","Kani","Musk"]' && form.rows.length === 3 && form.rows[2].name === 'Musk Sen' && form.records?.[0].__row === '2', [form.form, form.rows]);
  ok('the fields are the columns, bullets dropped, sections side by side kept together', form.records?.[1]['Full name'] === 'Kani Sen' && form.records[1]['Date of joining'] === '2026-07-27' && form.records[1].State === 'Rajasthan' && form.records[1]['Personal email'] === 'kani@mail.test' && form.records[1]['Work email'] === '' && !form.headers?.includes('Employee profile'), form.records?.[1]);
  ok('the line for Suwi says it is a form', /a form, a field's name beside its value, one person per tab: Rita, Kani, Musk/.test(describeSheet(form)), describeSheet(form));
  const fctx = { ...ctx, sheet: form };
  const fplan = data(await run(fctx, 'people_import_plan', {}));
  ok('the plan: three new people who would sign in with their personal emails', fplan.newEmployees === 3 && (fplan.notes as string[]).some((n) => /3 new employees have no work email: each one's personal email \("Personal email"\) is the email they sign in with/.test(n)) && /A form/.test(String(fplan.layout)), fplan);
  ok('"Director" holding a name is not read as the Yes/No director switch', !(fplan.columnsRead as string[]).some((c) => /→ Director/.test(c)), fplan.columnsRead);
  const f1 = await run(fctx, 'prepare_people_import', {});
  ok('"add these": no card, a short "this is missing" and the first question with buttons', !f1.proposalId && f1.say === '3 new people in still to share.xlsx. Missing: work email (3), employee ID (3), reporting manager (1), employee type (3).\n\nNo work email for Rita Solan, Kani Sen and Musk Sen. Use their personal email to sign in?' && f1.followUps?.length === 2, [f1.say, f1.followUps]);
  ok('the missing-details table has a line per person', f1.tables?.[0]?.rows.length === 3 && f1.tables[0].rows[2][1] === 'Work email (a personal email is in the sheet); Employee ID; Reporting manager ("Nobody Here" is not an employee here); Employee type ("Executive")', f1.tables?.[0]?.rows);
  ok('nothing about salary, bank or payroll is said or asked', !/salary|bank|payroll|ctc|pan\b|uan/i.test(`${f1.say} ${JSON.stringify(f1.tables)} ${JSON.stringify(f1.data)}`));
  const f2 = await run(fctx, 'prepare_people_import', { answer: 'yes' });
  ok('"yes": next the employee IDs', f2.say === 'No employee ID for Rita Solan, Kani Sen and Musk Sen. Type them in that order, or skip?', f2.say);
  const f3 = await run(fctx, 'prepare_people_import', { answer: 'H-1, H-2, H-3' });
  ok('IDs typed in order are taken; next the manager who is not an employee', f3.say === '"Nobody Here" is not an employee here. Who does Musk Sen report to?' && f3.followUps?.includes('Skip reporting manager') === true, [f3.say, f3.followUps]);
  const f4 = await run(fctx, 'prepare_people_import', { answer: 'Skip reporting manager' });
  ok('skipped; next the employee type, as a choice', f4.say === '"Executive" is not an employee type. Are Rita Solan, Kani Sen and Musk Sen Full-time, Contract or Intern?' && JSON.stringify(f4.followUps) === '["Full-time","Contract","Intern","Skip the rest"]', [f4.say, f4.followUps]);
  const formImp = await run(fctx, 'prepare_people_import', { answer: 'Full-time' });
  const fcard = await getProposal('founder', 'acme', formImp.proposalId!);
  ok('then one short card', Boolean(formImp.proposalId) && formImp.say === 'Ready: 3 new employees on the card. Left empty: reporting manager (1). Check it and press Confirm.' && fcard.lines.length <= 5 && fcard.lines.some((l) => /3 new employees, added as Onboarding\. They sign in with their personal email\./.test(l.text)), [formImp.say, fcard.lines]);
  await confirmProposal('founder', 'acme', formImp.proposalId!);
  const rita = await users().findOne({ email: 'rita@mail.test' });
  ok('Confirm adds Rita from her tab: name, sign-in, ID, phone, joining date, designation, department, branch, state, manager, type', rita?.name === 'Rita Solan' && rita.employeeId === 'H-1' && rita.phone === '8690001111' && rita.joiningDate?.toISOString().slice(0, 10) === '2026-02-01' && rita.designation === 'HR Executive' && rita.department === 'Operations' && rita.branch === 'Jodhpur' && rita.state === 'Rajasthan' && rita.managerUserId === 'dev' && rita.gender === 'Female' && rita.employeeType === 'full_time', rita);
  ok('and the other two', (await users().findOne({ email: 'kani@mail.test' }))?.employeeId === 'H-2' && (await users().findOne({ email: 'musk@mail.test' }))?.name === 'Musk Sen' && !(await users().findOne({ email: 'musk@mail.test' }))?.managerUserId, await users().findOne({ email: 'musk@mail.test' }));

  console.log('The reply to a question goes straight to the import, with no model');
  await db.collection('suwi_settings').updateOne({ org: 'acme' }, { $set: { org: 'acme', enabled: true } }, { upsert: true });
  const chatSheet = parseSheet('chat.csv', 'Emp Code,Name,Personal Email,Reporting Manager,Date of Joining\nJ-1,Una Bai,una@mail.test,E-dev,2026-12-01\n')!;
  const c1 = await run({ ...ctx, sheet: chatSheet }, 'prepare_people_import', {});
  rememberSheet('founder', chatSheet);
  const founder = (await users().findOne({ userId: 'founder' }))!;
  const t0 = Date.now();
  const c2 = await askSuwi(founder, { question: 'Yes, use personal emails', page: 'employees', history: [{ role: 'user', text: 'add these employees' }, { role: 'assistant', text: c1.say }] });
  ok('pressing "Yes, use personal emails" is answered at once with the card', c2.path === 'instant' && c2.proposals.length === 1 && c2.text === 'Ready: 1 new employee on the card. Check it and press Confirm.' && Date.now() - t0 < 3000, [c2.path, c2.text, Date.now() - t0]);
  ok('and it is kept in the activity as a question with its card', (await db.collection('suwi_audit').findOne({ org: 'acme', question: 'Yes, use personal emails' }))?.proposalIds?.length === 1);

  const across = parseSheet('across.csv', 'Full name,Ila Roy,Jay Shah\nWork email,ila2@x.test,jay2@x.test\nDesignation,Designer,Lead\nDate of joining,2026-12-05,2026-12-08\n')!;
  ok('a field per row with a person per column is read the same way', across.form?.people === 2 && across.rows[1].name === 'Jay Shah' && across.records?.[1].Designation === 'Lead', [across.form, across.records]);
  const stacked = parseSheet('stacked.csv', 'Name:,Ila Roy\nEmail:,ila3@x.test\nDepartment:,Interiors\n,\nName:,Jay Shah\nEmail:,jay3@x.test\nDepartment:,Exterior\n')!;
  ok('forms one under another: a field named again starts the next person', stacked.form?.people === 2 && stacked.rows[1].email === 'jay3@x.test' && stacked.records?.[0].Department === 'Interiors', [stacked.form, stacked.records]);
  const table = parseSheet('roles.csv', 'Emp Code,Name,Designation\nE-1,Asha,Manager\nE-2,Ravi,Supervisor\nE-3,Tanu,Team Lead\nE-4,Dev,Employee\n')!;
  ok('a plain table whose values happen to be field words is still a table', !table.form && table.rows.length === 4, table.form);

  const caste = parseSheet('cat.csv', 'Emp Code,Name,Email,Category,Title\nE-ravi,Ravi,ravi@x.test,OBC,Mr\n')!;
  const castePlan = data(await run({ ...ctx, sheet: caste }, 'people_import_plan', {}));
  ok('"Category" of General/OBC and "Title" of Mr/Ms are not read as employment type or designation', !(castePlan.columnsRead as string[]).some((c) => /Employee Type|Designation/.test(c)) && castePlan.unchanged === 1, castePlan);
  const same = parseSheet('same.csv', 'Emp Code,Mobile\nE-asha,9811122333\n')!;
  ok('the same phone written another way is not a change', data(await run({ ...ctx, sheet: same }, 'people_import_plan', {})).unchanged === 1);

  console.log('What became of a card');
  // Cards left unconfirmed by the checks above are out of the way: this is one chat with one card.
  await db.collection('suwi_proposals').updateMany({ userId: 'founder', status: 'pending', _id: { $ne: new ObjectId(c2.proposals[0].id) } }, { $set: { status: 'cancelled' } });
  const hist = [{ role: 'user', text: 'add these employees' }, { role: 'assistant', text: c2.text }];
  const say = async (question: string) => askSuwi(founder, { question, page: 'employees', history: hist });
  const notYet = await say('have you added them?');
  ok('"have you added them?" before Confirm: not yet, press Confirm', notYet.path === 'instant' && /^Not yet\. The card "Import chat\.csv: 1 new employee" is waiting: press Confirm on it\.$/.test(notYet.text), notYet.text);
  const typed = await say('i confirm').catch((e) => ({ text: `ERROR ${(e as Error).message}` }));
  ok('"i confirm" typed in chat points at the button', /^Press Confirm on the card "Import chat\.csv: 1 new employee": nothing is saved until you do\.$/.test(typed.text), typed.text);
  // The same card asked for again: the first is replaced, and its button says so.
  rememberSheet('founder', chatSheet);
  const second = await run({ ...ctx, sheet: chatSheet }, 'prepare_people_import', {});
  ok('a second card for the same import replaces the first', second.proposalId !== c2.proposals[0].id && (await getProposal('founder', 'acme', c2.proposals[0].id)).status === 'cancelled', second.proposalId);
  ok('pressing Confirm on the replaced card is refused, with the reason', /replaced by a newer one/.test(await refused(() => confirmProposal('founder', 'acme', c2.proposals[0].id))));
  await confirmProposal('founder', 'acme', second.proposalId!);
  const yes = await say('have you added them?');
  ok('after Confirm: yes, with what was done', yes.path === 'instant' && yes.text === 'Yes. Imported: 1 new employee added, 0 people updated.', yes.text);
  ok('"i confirm" after that: already done', (await say('i confirm')).text === 'Already done. Imported: 1 new employee added, 0 people updated.');
  ok('the sheet is done with once its import is confirmed', lastSheet('founder') === undefined);
  // After a confirmed card, a message that may be about something newer is not answered with the old card's result.
  const doneCards = await recentCards('acme', 'founder');
  ok('"go ahead" and "add them" with nothing waiting are left to the model', cardAnswer('go ahead', doneCards) === null && cardAnswer('add them', doneCards) === null && cardAnswer('yes, do it', doneCards) === null);
  ok('with a new sheet attached and no card for it yet, the old card does not answer for it', cardAnswer('have you added them?', doneCards, true) === null && cardAnswer('i confirm', doneCards, true) === null && cardAnswer('have you added them?', doneCards, false) !== null);
  ok('with a card waiting, "go ahead" still points at its button, sheet or not', /^Press Confirm on the card "X"/.test(cardAnswer('go ahead', [{ title: 'X', status: 'pending', at: new Date() }], true) ?? ''));
  ok('other questions are not taken for questions about a card', !asksAboutCard('has Asha been added to the Night shift?') && !asksAboutCard('who is on leave today') && !asksAboutCard('confirm Ravi\'s leave for Friday') && asksAboutCard('is it done?') && asksAboutCard('ho gaya?'));
  // The same file again with another row: its card has another title, and still replaces the one waiting.
  const again1 = await run({ ...ctx, sheet: parseSheet('again.csv', 'Emp Code,Name,Personal Email,Reporting Manager,Date of Joining\nJ-7,Ila Sen,ila@mail.test,E-dev,2026-12-01\n')! }, 'prepare_people_import', { usePersonalEmail: true });
  const again2 = await run({ ...ctx, sheet: parseSheet('again.csv', 'Emp Code,Name,Personal Email,Reporting Manager,Date of Joining\nJ-7,Ila Sen,ila@mail.test,E-dev,2026-12-01\nJ-8,Omi Rao,omi@mail.test,E-dev,2026-12-01\n')! }, 'prepare_people_import', { usePersonalEmail: true });
  ok('a card for the same file with different rows replaces the waiting one', Boolean(again1.proposalId && again2.proposalId) && (await getProposal('founder', 'acme', again1.proposalId!)).status === 'cancelled' && (await getProposal('founder', 'acme', again2.proposalId!)).status === 'pending', `${again1.proposalId} ${again2.proposalId} ${again1.say ?? ''} ${again2.say ?? ''}`);
  await db.collection('suwi_proposals').updateOne({ _id: new ObjectId(again2.proposalId!) }, { $set: { status: 'cancelled' } });
  // Two different changes whose cards happen to read the same both stay; only the very same change is replaced.
  const sameWords = (payload: Record<string, unknown>) => propose(ctx, { kind: 'people_import', area: 'people', title: 'Same words', summary: 's', lines: [], undoable: false, payload });
  const dupA = await sameWords({ importId: 'a' }), dupB = await sameWords({ importId: 'b' }), dupB2 = await sameWords({ importId: 'b' });
  ok('two different changes with the same title both stay waiting', (await getProposal('founder', 'acme', dupA)).status === 'pending');
  ok('exactly the same change prepared twice leaves one card', (await getProposal('founder', 'acme', dupB)).status === 'cancelled' && (await getProposal('founder', 'acme', dupB2)).status === 'pending');
  await db.collection('suwi_proposals').updateMany({ _id: { $in: [dupA, dupB2].map((x) => new ObjectId(x)) } }, { $set: { status: 'cancelled' } });
  ok('the model is told what happened to each card', /"Import chat\.csv: 1 new employee": CONFIRMED by them \(\d\d:\d\d IST\), result: Imported: 1 new employee added/.test(cardsNote(await recentCards('acme', 'founder'))), cardsNote(await recentCards('acme', 'founder')));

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
