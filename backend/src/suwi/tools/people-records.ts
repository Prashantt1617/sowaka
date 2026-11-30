// People odds and ends from the profile and the People page (30 Nov, Suwi people pass): take someone's
// reporting manager away (top of the chart), how many accounts the plan allows, the import template's
// columns, a profile's Activity list, and a profile's Documents (list, remove one). Each reads or changes
// through the same service as its dashboard route, as the person asking. Uploading a document takes a
// file, so it stays on the profile page.
import { accountLimitForAdmin, employeeDocumentsForAdmin, removeEmployeeDocument, seesCandidateDocuments } from '../../services/admin.service';
import { listEmployeeActivity } from '../../services/employee-activity.service';
import { importTemplate } from '../../services/employeeImport.service';
import { assignManager, removeManager } from '../../services/reporting.service';
import { defineExecutor, propose } from '../proposals';
import { defineTools, dmy, num, str } from '../tools';
import { waitingOn } from './manager';
import { findPerson, roster, teamOf } from './people';

const profileLink = (p: { userId: string; name: string }, tab?: string) => ({ label: `Open ${p.name.split(' ')[0]}'s profile`, userId: p.userId, ...(tab ? { tab } : {}) });

// ─── prepare_remove_manager ─────────────────────────────────────────────────

defineTools({
  name: 'prepare_remove_manager',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: ${str(i.person) || 'someone'} reports to nobody`,
  description: 'Prepare REMOVING a person\'s reporting manager so they report to nobody (the top of the org chart, e.g. a founder or director): "Kabir has no manager", "remove Riya\'s reporting manager". To move them to a different manager use prepare_change_manager instead. Changes nothing until HR confirms; Undo puts the old manager back.',
  input_schema: { type: 'object', properties: { person: { type: 'string', description: 'Name, employee ID or userId' } }, required: ['person'] },
  api: { method: 'DELETE', path: '/admin/reporting/employees/x/manager' },
  async run(ctx, i) {
    const all = await roster(ctx);
    const person = await findPerson(ctx, i.person, all);
    if (!person.managerUserId) return { data: { nothingToDo: true, message: `${person.name} already reports to nobody.` } };
    const old = all.find((p) => p.userId === person.managerUserId);
    const oldName = old?.name ?? 'their manager';
    const oldOthers = old ? teamOf(old.userId, all, false).filter((p) => p.userId !== person.userId).length : 0;
    const waiting = await waitingOn(person.userId);
    const title = `${person.name} reports to nobody`;
    const proposalId = await propose(ctx, {
      kind: 'remove_manager', area: 'people', title,
      summary: `${person.name}${person.designation ? ` (${person.designation})` : ''} stops reporting to ${oldName} and sits at the top of the org chart, from today.`,
      lines: [
        { text: `Org chart: ${person.name} has no reporting manager; their own team stays with them.` },
        ...(waiting.total ? [{ text: `${waiting.total} request${waiting.total === 1 ? '' : 's'} of theirs still waiting: with no manager, only HR on the dashboard can decide ${waiting.total === 1 ? 'it' : 'them'}.`, tone: 'warn' as const }] : []),
        ...(old && !oldOthers ? [{ text: `${oldName} has no other reports and stops being marked as a manager.`, tone: 'warn' as const }] : []),
        { text: 'Undo puts the old manager back.', tone: 'info' },
      ],
      effectiveFrom: ctx.today, undoable: true,
      payload: { byUserId: ctx.userId, userId: person.userId, name: person.name, oldManagerId: person.managerUserId, oldManagerName: oldName },
    });
    return { data: { prepared: true, title, from: oldName, note: 'Nothing is saved until HR presses Confirm on the card.' }, proposalId, links: [profileLink(person, 'orgchart')] };
  },
});

defineExecutor('remove_manager', {
  async run(p) {
    const { byUserId, userId, name } = p.payload as { byUserId: string; userId: string; name: string };
    await removeManager(byUserId, userId);
    return { message: `${name} now reports to nobody.` };
  },
  async undo(p) {
    const { byUserId, userId, name, oldManagerId, oldManagerName } = p.payload as { byUserId: string; userId: string; name: string; oldManagerId: string; oldManagerName: string };
    await assignManager(byUserId, userId, oldManagerId);
    return `${name} reports to ${oldManagerName} again.`;
  },
});

// ─── account_limit ──────────────────────────────────────────────────────────

defineTools({
  name: 'account_limit',
  area: 'people',
  label: () => 'Accounts used and allowed',
  description: 'How many employee accounts the company\'s Sowaka plan allows and how many are used ("How many more people can I add?", "Are we at our account limit?"). A company with no limit says so.',
  input_schema: { type: 'object', properties: {} },
  api: { method: 'GET', path: '/admin/account-limit' },
  async run(ctx) {
    const { max, used } = await accountLimitForAdmin(ctx.userId);
    return {
      data: max === null
        ? { limit: 'none', used, note: 'This company has no account limit.' }
        : { limit: max, used, left: Math.max(0, max - used), full: used >= max, ...(used >= max ? { note: 'The limit is reached: adding someone needs Sowaka to raise it, or an account freed (someone who left).' } : {}) },
      links: [{ label: 'Open employees', view: 'employees' }],
    };
  },
});

// ─── import_template ────────────────────────────────────────────────────────

defineTools({
  name: 'import_template',
  area: 'people',
  label: () => 'Import template columns',
  description: 'The columns People › Import employees reads (header, other names it accepts, and what each needs), for "What format should the import sheet be in?" or "Give me the import template". The filled template (everyone\'s current details) downloads from the Import employees page; Suwi lists the columns and links there. Pay and bank columns are only for people with payroll access.',
  input_schema: { type: 'object', properties: {} },
  api: { method: 'GET', path: '/admin/employees/import/template' },
  async run(ctx) {
    const t = await importTemplate(ctx.userId);
    const PAY = /payroll access only/i;
    const cols = t.accepted.filter((c) => ctx.payroll || !PAY.test(c.hint));
    return {
      data: { columns: cols.map((c) => ({ header: c.header, alsoAccepted: c.aliases.slice(0, 4), needs: c.hint || null })), rowsInTemplate: t.rows.length, note: 'The downloadable template on Import employees comes filled with everyone\'s current details; change cells and upload it back.' },
      tables: [{ title: 'Import columns', columns: ['Column', 'Also accepted', 'Notes'], rows: cols.map((c) => [c.header, c.aliases.slice(0, 3).join(', ') || '—', c.hint || '—']), report: { label: 'Import employees', view: 'employeeimport' } }],
      links: [{ label: 'Open Import employees', view: 'employeeimport' }],
    };
  },
});

// ─── employee_activity ──────────────────────────────────────────────────────

const SECRET = /bank|account ?number|accountnumber|ifsc|pan\b|uan|aadhaar/i;
const PAYISH = /ctc|salary|pay|wage|paid ?days|tax|pf|esi/i;

defineTools({
  name: 'employee_activity',
  area: 'people',
  label: (i) => `Activity on ${str(i.person) || 'a profile'}`,
  description: 'A profile\'s Activity list: who changed what on someone\'s record and when (details, reporting manager, shift, KPI template, paid days, created), newest first, including changes made through Suwi or an import. For "Who changed Riya\'s designation?", "What changed on Kabir\'s profile this month?". limit (default 20, up to 100); before = the id of the last row seen, for older ones. Bank, PAN and UAN values are never shown; pay changes only with payroll access.',
  input_schema: { type: 'object', properties: { person: { type: 'string' }, limit: { type: 'number' }, before: { type: 'string', description: 'Older than this activity id' } }, required: ['person'] },
  api: { method: 'GET', path: '/admin/employees/x/activity' },
  async run(ctx, i) {
    const person = await findPerson(ctx, i.person);
    const { items, more } = await listEmployeeActivity(ctx.userId, person.userId, { limit: num(i.limit, 20, 1, 100), ...(str(i.before) ? { before: str(i.before, 40) } : {}) });
    const rows = items
      .filter((a) => ctx.payroll || a.kind !== 'paid_days')
      .map((a) => ({
        id: a.id, on: a.at.slice(0, 16).replace('T', ' '), by: a.by ?? null, via: a.via ?? 'dashboard', what: a.title,
        ...(a.effectiveFrom ? { from: a.effectiveFrom } : {}),
        changes: (a.changes ?? [])
          .filter((c) => ctx.payroll || !PAYISH.test(`${c.field} ${c.label}`))
          .map((c) => (SECRET.test(`${c.field} ${c.label}`) ? { field: c.label, change: 'changed (hidden)' } : { field: c.label, from: c.from || '—', to: c.to || '—' })),
      }));
    return {
      data: { name: person.name, activity: rows, more, ...(more && rows.length ? { olderThan: rows[rows.length - 1].id } : {}) },
      tables: rows.length ? [{ title: `${person.name}: activity`, columns: ['When (UTC)', 'By', 'What', 'Change'], rows: rows.map((r) => [r.on, `${r.by ?? '—'}${r.via !== 'dashboard' ? ` (${r.via})` : ''}`, r.what, r.changes.map((c) => ('change' in c ? `${c.field}: ${c.change}` : `${c.field}: ${c.from} → ${c.to}`)).join('; ') || '—']), report: { label: `${person.name.split(' ')[0]}'s activity`, userId: person.userId, tab: 'activity' } }] : undefined,
      links: [profileLink(person, 'activity')],
    };
  },
});

// ─── employee_documents + prepare_remove_document ───────────────────────────

type DocView = { id: string; name: string; type?: string | null; uploadedAt?: string | null; source?: string; status?: string; label?: string };
const docsOf = async (ctxUserId: string, userId: string, seesDocuments: boolean) =>
  ((await employeeDocumentsForAdmin(ctxUserId, userId, { seesDocuments })) as unknown as DocView[]).map((d) => ({
    id: d.id, name: d.label ?? d.name, type: d.type ?? null, uploaded: d.uploadedAt?.slice(0, 10) ?? null, source: d.source === 'filed' ? 'filed by HR' : 'onboarding upload', ...(d.status ? { status: d.status } : {}),
  }));

defineTools({
  name: 'employee_documents',
  area: 'people',
  label: (i) => `Documents of ${str(i.person) || 'someone'}`,
  description: 'The documents on someone\'s profile (People › Employee › Documents): the ones HR filed (offer letter, ID proof, …) and, with the employee lifecycle on, their onboarding uploads. Names, types and dates only; files open from the profile. Uploading a new document is done on the profile (it needs the file). To remove a filed one use prepare_remove_document.',
  input_schema: { type: 'object', properties: { person: { type: 'string' } }, required: ['person'] },
  api: { method: 'GET', path: '/admin/employees/x/documents' },
  async run(ctx, i) {
    const person = await findPerson(ctx, i.person);
    const docs = await docsOf(ctx.userId, person.userId, seesCandidateDocuments(ctx.user));
    return {
      data: { name: person.name, count: docs.length, documents: docs },
      tables: docs.length ? [{ title: `${person.name}: documents`, columns: ['Document', 'Type', 'Uploaded', 'From'], rows: docs.map((d) => [d.name, d.type ?? '—', dmy(d.uploaded) || d.uploaded || '—', d.source]), report: { label: `${person.name.split(' ')[0]}'s profile`, userId: person.userId, tab: 'profile' } }] : undefined,
      links: [profileLink(person, 'profile')],
    };
  },
});

defineTools({
  name: 'prepare_remove_document',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: remove ${str(i.document) || 'a document'} from ${str(i.person) || 'a profile'}`,
  description: 'Prepare REMOVING one document HR filed on someone\'s profile (e.g. a wrong upload): document = its name, type or id from employee_documents. Onboarding uploads are reviewed on the Onboarding page, not removed here. Changes nothing until HR confirms. Cannot be undone (the file is deleted).',
  input_schema: { type: 'object', properties: { person: { type: 'string' }, document: { type: 'string', description: 'Document name, type or id' } }, required: ['person', 'document'] },
  api: { method: 'DELETE', path: '/admin/employees/x/documents/x' },
  async run(ctx, i) {
    const person = await findPerson(ctx, i.person);
    const filed = (await docsOf(ctx.userId, person.userId, seesCandidateDocuments(ctx.user))).filter((d) => d.source === 'filed by HR');
    const ref = str(i.document, 200).toLowerCase();
    if (!ref) throw new Error('Say which document');
    const exact = filed.filter((d) => d.id === str(i.document, 200) || d.name.toLowerCase() === ref);
    const hits = exact.length ? exact : filed.filter((d) => d.name.toLowerCase().includes(ref) || (d.type ?? '').toLowerCase() === ref);
    if (!hits.length) throw new Error(`No filed document matching "${str(i.document)}" on ${person.name}'s profile. Filed: ${filed.map((d) => d.name).join(', ') || 'none'}`);
    if (hits.length > 1) throw new Error(`More than one document matches: ${hits.map((d) => `${d.name} (${d.uploaded ?? 'no date'})`).join(', ')}. Ask which one.`);
    const d = hits[0];
    if (d.id.startsWith('legacy-')) return { data: { prepared: false, message: `"${d.name}" is an old record without an id; remove it on ${person.name.split(' ')[0]}'s profile.` }, links: [profileLink(person, 'profile')] };
    const title = `Remove "${d.name}" from ${person.name}'s documents`;
    const proposalId = await propose(ctx, {
      kind: 'remove_employee_document', area: 'people', title,
      summary: `${d.type ? `${d.type}: ` : ''}${d.name}${d.uploaded ? `, uploaded ${d.uploaded}` : ''}, is removed from ${person.name}'s profile.`,
      lines: [
        { text: 'The document and its stored file are deleted. Other documents stay.' },
        { text: 'Cannot be undone: upload it again on the profile if needed.', tone: 'warn' },
      ],
      effectiveFrom: ctx.today, undoable: false,
      payload: { byUserId: ctx.userId, userId: person.userId, name: person.name, documentId: d.id, docName: d.name, seesDocuments: seesCandidateDocuments(ctx.user) },
    });
    return { data: { prepared: true, title, note: 'Nothing is removed until HR confirms.' }, proposalId, links: [profileLink(person, 'profile')] };
  },
});

defineExecutor('remove_employee_document', {
  async run(p) {
    const { byUserId, userId, name, documentId, docName, seesDocuments } = p.payload as { byUserId: string; userId: string; name: string; documentId: string; docName: string; seesDocuments: boolean };
    await removeEmployeeDocument(byUserId, userId, documentId, { seesDocuments });
    return { message: `"${docName}" is removed from ${name}'s documents.` };
  },
});
