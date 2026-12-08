// People › Import from Suwi: HR attaches a sheet of joiners or changes ("Import these 30 joiners") and
// Suwi reads it through the dashboard's own import planner (employeeImport.service: the same matching by
// Employee ID / work email, the same skipped cells and rows), with the import risk check (importRisk.ts)
// on top. people_import_plan only reads; prepare_people_import stores the preview exactly as the Import
// page's upload does and puts it on a card, whose Confirm applies it through applyImport (refused if anyone
// in it changed since). No values are shown to the model, only counts, names and which fields change, so
// bank, PAN and salary columns never reach it. No Undo: an import has no inverse on the dashboard either.
import { applyImport, planImport, previewImport, type ImportPlan } from '../../services/employeeImport.service';
import { sampleOf } from '../../services/sheetColumns';
import { importRisks, ruleSummary, type ImportRisk } from '../importRisk';
import { users } from '../../config/db';
import { norm } from '../../services/sheetColumns';
import { applyAnswer, missingTable, newPeople, openItems, setCell, stateOf, type RosterPerson } from '../importAsk';
import { forgetSheet } from '../sheet';
import { defineTools, SuwiContext } from '../tools';
import { defineExecutor, propose } from '../proposals';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const STATUS = { new: 'New employee', updated: 'Updated', unchanged: 'No change', 'not imported': 'Not imported' } as const;

function sheetRows(ctx: SuwiContext) {
  const s = ctx.sheet;
  if (!s) throw new Error('Attach the spreadsheet first (the paperclip in the Suwi panel): People › Import reads one row per person, matched by Employee ID or work email.');
  if (!s.records?.length) throw new Error(`"${s.file}" has no rows Suwi can read for an import`);
  return { file: s.file, rows: s.records };
}

/** How the file was laid out, when it was not a plain table, so "Row 2" can be explained. */
const layoutOf = (ctx: SuwiContext) => (ctx.sheet?.form ? { layout: `A form (a field's name beside its value)${ctx.sheet.form.tabs.length > 1 ? `, one person per tab: ${ctx.sheet.form.tabs.slice(0, 12).join(', ')}` : ''}. Read as one row per person; "Row 2" is the first person.` } : {});
const mappingOf = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, string> : undefined);
const rowsOf = (v: unknown) => (Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0) : []);

/** The plan in words, for the model: counts, risks and the rows that need HR, never a value. */
function planFacts(plan: ImportPlan, risks: ImportRisk[], skipRows: number[]) {
  const skip = new Set(skipRows);
  const rows = plan.rows.filter((r) => !skip.has(r.row));
  return {
    columnsRead: plan.columns.map((c) => `${c.from} → ${c.label}`),
    // Columns nothing was read from, with a first value, and what a column can be read as: for `mapping`.
    unreadColumns: plan.fileColumns.filter((c) => !c.field && plan.ignoredColumns.includes(c.key)).slice(0, 40).map((c) => ({ header: c.key, sample: sampleOf(c.sample) })),
    ...(plan.ignoredColumns.length ? { fieldKeys: Object.fromEntries(plan.fieldChoices.filter((f) => !plan.columns.some((c) => c.field === f.field)).map((f) => [f.field, f.label])) } : {}),
    newEmployees: rows.filter((r) => r.status === 'new').length,
    updated: rows.filter((r) => r.status === 'updated').length,
    unchanged: plan.unchanged,
    notImported: plan.errors.filter((e) => e.row > 0 && !skip.has(e.row)).map((e) => ({ row: e.row, why: e.message })).slice(0, 20),
    skippedCells: plan.skippedCells.filter((c) => !skip.has(c.row)).map((c) => ({ row: c.row, who: c.name, column: c.column || c.label, why: c.message })).slice(0, 20),
    blocked: plan.errors.find((e) => e.row === 0)?.message ?? null,
    risks: risks.map((r) => ({ level: r.level, text: r.text, examples: r.people })),
    riskSummary: ruleSummary(plan, risks),
    notes: plan.notes,
    accountLimit: plan.accountLimit,
    ...(skipRows.length ? { leftOutByHr: skipRows } : {}),
  };
}

/** Which fields change for an updated row, never their values. */
const changedFields = (plan: ImportPlan, row: number) => plan.updates.find((u) => u.row === row)?.changes.map((c) => c.label).join(', ') ?? '';

const INPUT = {
  type: 'object',
  properties: {
    emptyRemoves: { type: 'boolean', description: 'An empty cell removes the value the person has (default false: empty cells are left alone). Only when HR says so.' },
    skipRows: { type: 'array', items: { type: 'number' }, description: 'Sheet row numbers to leave out' },
    mapping: { type: 'object', description: '{ "sheet header exactly as written": field key from fieldKeys, or "" to leave that column out }. Pass it yourself when a column in unreadColumns clearly holds one of the fields (its header in another wording or language, or its values show it), and when HR corrects a column. Never for a column you are unsure of.' },
  },
};

defineTools(
  {
    name: 'people_import_plan',
    area: 'people',
    label: () => 'What the attached sheet would import',
    description: 'Read the spreadsheet HR attached as a People › Import file and say what importing it would do, without saving anything: which columns are read as what, how many new employees and updated people, rows not imported and cells skipped (with row numbers and why), and the import risks (people losing a manager, emails or employee IDs changing, values removed, new people with no manager, the account limit). Use for "what would this sheet change?". The sheet can be in ANY layout (see prepare_people_import). To actually import it use prepare_people_import. Not for assigning a shift/department/template to the people in a sheet (that is prepare_bulk_assign with fromSheet).',
    input_schema: INPUT,
    api: { method: 'POST', path: '/admin/employees/import/preview' },
    async run(ctx, i) {
      if (ctx.user.dashboardAdmin !== true) throw new Error('Only a dashboard admin can import employee details');
      const { file, rows } = sheetRows(ctx);
      const { plan } = await planImport(ctx.userId, { rows, emptyRemoves: i.emptyRemoves === true, mapping: mappingOf(i.mapping) });
      const facts = planFacts(plan, importRisks(plan), rowsOf(i.skipRows));
      return {
        data: { file, ...layoutOf(ctx), ...facts, note: 'Nothing is saved. HR sees each row in the table: do not list them.' },
        tables: [{ title: `${file}: what each row would do`, columns: ['Row', 'Who', 'Result', 'Detail'], rows: plan.rows.map((r) => [r.row, r.name || '—', STATUS[r.status], r.status === 'updated' ? changedFields(plan, r.row) : r.detail || '']) }],
        links: [{ label: 'Open Import employees', view: 'employeeimport' }],
      };
    },
  },
  {
    name: 'prepare_people_import',
    area: 'people',
    acts: true,
    label: () => 'Prepared: import the attached sheet',
    description: [
      'Add or update employees from the spreadsheet HR attached, as People › Import does: new rows add employees, matched rows (by Employee ID or work email) update only the columns the sheet has. Use for "add these employees", "import these joiners", "upload this sheet", a sheet of people who are not employees yet, or "update everyone\'s designation from this sheet".',
      'The sheet can be in ANY layout (a vendor or HRMS export, any header wording, title rows, First and Last Name apart, a form with one person per tab): never ask HR to rename columns, reformat the file or use the template. If the result has unreadColumns that clearly hold a field in fieldKeys, call again with mapping.',
      'Before any card it asks HR for what is missing, one short question at a time (the email each new person signs in with, then employee ID, reporting manager, employee type, joining date), each with choices; nobody is added without an email, everything else can be skipped. When the result has `say`, reply with exactly that text and nothing else.',
      'HR\'s reply to such a question: call again with `answer` = their words as typed. If the result says it was not understood, pass it as usePersonalEmail / skip / fill / fillAll / leaveOut instead.',
      'ONE card for the whole sheet once nothing is open; HR confirms once. Cannot be undone. Never mention salary, bank, tax or payroll here. For one new person without a sheet use prepare_add_employee.',
    ].join(' '),
    input_schema: {
      type: 'object',
      properties: {
        ...INPUT.properties,
        answer: { type: 'string', description: 'HR\'s reply to the question Suwi last asked about this sheet, as typed ("yes", "skip", "E101, E102", "Demo Admin", "Full-time")' },
        usePersonalEmail: { type: 'boolean', description: 'HR said yes (true) or no (false) to signing new people in with their personal email where there is no work email' },
        skip: { type: 'array', items: { type: 'string', enum: ['employeeId', 'manager', 'employeeType', 'joiningDate', 'cells', 'all'] }, description: 'What HR said to skip (left empty); "all" = everything that can be skipped' },
        fill: { type: 'array', items: { type: 'object', properties: { who: { type: 'string', description: 'The person\'s name as in the table, or their sheet row number' }, field: { type: 'string', enum: ['email', 'employeeId', 'manager', 'employeeType', 'joiningDate'] }, value: { type: 'string' } }, required: ['who', 'field', 'value'] }, description: 'Values HR gave in chat for single people' },
        fillAll: { type: 'object', description: 'One value for everyone it is missing for: { manager: "name or employee ID", employeeType: "Full-time", joiningDate: "YYYY-MM-DD" }' },
        leaveOut: { type: 'array', items: { type: 'string' }, description: 'People HR said not to add (names as in the table, or row numbers)' },
      },
    },
    api: { method: 'POST', path: '/admin/employees/import/x/apply' },
    async run(ctx, i) {
      if (ctx.user.dashboardAdmin !== true) throw new Error('Only a dashboard admin can import employee details');
      const { file } = sheetRows(ctx);
      const sheet = ctx.sheet!;
      const st = stateOf(sheet);
      const first = st.asked === undefined;
      const map = mappingOf(i.mapping);
      if (map) st.mapping = { ...st.mapping, ...map };
      const emptyRemoves = i.emptyRemoves === true;
      const planNow = async () => (await planImport(ctx.userId, { rows: sheet.records, emptyRemoves, mapping: st.mapping, noPersonalEmail: st.usePersonalEmail === false })).plan;
      const people = (await users().find({ org: ctx.org, lifecycleStatus: { $nin: ['offboarded', 'terminated'] }, hiddenFromDirectory: { $ne: true } } as never, { projection: { _id: 0, name: 1, employeeId: 1, email: 1 } }).sort({ name: 1 }).limit(500).toArray()) as unknown as RosterPerson[];
      let plan = await planNow();
      const rowOf = (who: unknown) => {
        const n = Number(who);
        if (Number.isInteger(n) && plan.rows.some((r) => r.row === n)) return n;
        const k = norm(who);
        const hits = plan.rows.filter((r) => norm(r.name) === k);
        return (hits.length === 1 ? hits : plan.rows.filter((r) => k && norm(r.name).split(' ')[0] === k)).map((r) => r.row)[0];
      };
      for (const r of rowsOf(i.skipRows)) if (!st.leftOut.includes(r)) st.leftOut.push(r);
      for (const w of Array.isArray(i.leaveOut) ? i.leaveOut : []) { const r = rowOf(w); if (r && !st.leftOut.includes(r)) st.leftOut.push(r); }
      // What HR answered, as the model passed it.
      let changed = false;
      if (typeof i.usePersonalEmail === 'boolean') { st.usePersonalEmail = i.usePersonalEmail; changed = true; }
      for (const k of Array.isArray(i.skip) ? i.skip.map(String) : []) { const key = k === 'all' ? '*' : k; if (!st.skip.includes(key)) st.skip.push(key); }
      const FIELDS = ['email', 'employeeId', 'manager', 'employeeType', 'joiningDate'] as const;
      for (const f of Array.isArray(i.fill) ? i.fill as { who?: unknown; field?: unknown; value?: unknown }[] : []) {
        const field = FIELDS.find((x) => x === f.field), row = rowOf(f.who);
        if (field && row && typeof f.value === 'string' && f.value.trim()) { setCell(sheet, plan, row, field, f.value.trim()); changed = true; }
      }
      const all = i.fillAll && typeof i.fillAll === 'object' ? i.fillAll as Record<string, unknown> : {};
      for (const field of FIELDS) {
        const value = typeof all[field] === 'string' ? (all[field] as string).trim() : '';
        const item = value ? openItems(plan, { ...st, skip: [] }, people).find((x) => x.key === field || (field === 'email' && x.key.startsWith('email'))) : undefined;
        if (item) { for (const row of item.rows) setCell(sheet, plan, row, field, value); changed = true; }
      }
      // HR's own words, read against the question that was asked.
      const answer = typeof i.answer === 'string' ? i.answer.trim() : '';
      if (answer && st.asked) {
        const item = openItems(plan, st, people).find((x) => x.key === st.asked);
        const understood = item ? applyAnswer(answer, item, sheet, plan, st, people) : false;
        if (understood) changed = true;
        else if (!changed) return { data: { understood: false, asked: item?.question ?? null, note: 'That was not read as an answer to the question. If HR did answer it, call again with usePersonalEmail / skip / fill / fillAll / leaveOut; if they asked something else, answer that.' } };
      }
      // "No" to personal emails in a sheet with no work email column: there is one now, empty, for HR's answers.
      if (st.usePersonalEmail === false && !(sheet.records ?? []).some((r) => Object.keys(r).some((h) => /^(work|official|company|office) e?-?mail( id| address)?$/i.test(h.trim())))) {
        for (const r of sheet.records ?? []) r['Work Email'] = '';
        sheet.headers = [...(sheet.headers ?? []), 'Work Email'];
        changed = true;
      }
      if (changed) plan = await planNow();

      const skipRows = st.leftOut;
      const risks = importRisks(plan);
      const facts = planFacts(plan, risks, skipRows);
      const open = openItems(plan, st, people);
      const readable = facts.newEmployees + facts.updated > 0 || open.length > 0;
      // A sheet whose columns were not read (no way to tell who a row is): back to the model, which can map them.
      // HR's own answers left nobody to add (everyone left out): said in one line.
      if (!facts.blocked && !readable && (!first || skipRows.length)) {
        st.asked = undefined;
        return { data: { prepared: false, note: 'Reply with `say` exactly and nothing else.' }, say: `Nothing to import from ${file}: nobody in it would be added or changed${skipRows.length ? ` (left out: row${skipRows.length === 1 ? '' : 's'} ${skipRows.join(', ')})` : ''}.`, followUps: [] };
      }
      if (facts.blocked || !readable) {
        return { data: { prepared: false, ...layoutOf(ctx), ...facts, note: facts.blocked || facts.notImported.length ? 'Not prepared. If a column in unreadColumns holds what is missing (the name, the Employee ID or the email), call again with mapping for it. Otherwise tell HR in one line what is missing, naming the sheet\'s columns, and ask which one to use.' : 'Nothing in this sheet would change anyone.' } };
      }
      if (open.length) {
        const ask = open[0];
        st.asked = ask.key;
        const fresh = newPeople(plan, st);
        const intro = first
          ? `${[fresh && `${plural(fresh, 'new person', 'new people')}`, facts.updated && `${plural(facts.updated, 'person', 'people')} already here`].filter(Boolean).join(' and ') || 'Nobody new'} in ${file}. Missing: ${open.map((o) => `${o.title} (${o.rows.length})`).join(', ')}.\n\n`
          : '';
        return {
          data: { prepared: false, asking: ask.question, options: ask.options, stillMissing: open.map((o) => o.title), note: 'Reply with `say` exactly, in the person\'s language, and nothing else. HR sees who is missing what in the table.' },
          tables: [missingTable(file, plan, open)],
          say: `${intro}${ask.question}`,
          followUps: ask.options,
        };
      }

      st.asked = undefined;
      const preview = await previewImport(ctx.userId, { fileName: file, rows: sheet.records, emptyRemoves, mapping: st.mapping, noPersonalEmail: st.usePersonalEmail === false });
      const { importId, ...stored } = preview;
      const skip = new Set(skipRows);
      const willAdd = facts.newEmployees, willUpdate = facts.updated;
      if (!willAdd && !willUpdate) {
        const why = facts.notImported.slice(0, 2).map((r) => `row ${r.row}: ${r.why}`).join('; ');
        return { data: { prepared: false, note: 'Reply with `say` exactly and nothing else.' }, say: `Nothing to import from ${file}: nobody in it would be added or changed.${why ? ` (${why}.)` : ''}`, followUps: [] };
      }
      const title = `Import ${file}: ${[willAdd && plural(willAdd, 'new employee'), willUpdate && `${plural(willUpdate, 'person', 'people')} updated`].filter(Boolean).join(', ')}`;
      const serious = risks.filter((r) => r.level === 'high');
      // What stays empty because HR skipped it, said once and short.
      const fresh = stored.newEmployees.filter((n) => !skip.has(n.row));
      const lacking = (field: string) => { const l = stored.columns.find((c) => c.field === field)?.label; return fresh.filter((n) => !l || !n.values[l]).length; };
      const leftEmpty = [['employee ID', lacking('employeeId')], ['reporting manager', lacking('manager')]].filter(([, n]) => n).map(([what, n]) => `${what} (${n})`);
      const personal = (stored.signInFromPersonal?.rows ?? []).filter((r) => !skip.has(r)).length;
      const cells = stored.skippedCells.filter((c) => !skip.has(c.row)).length;
      const covered = new Set(['new_no_manager', 'new_no_id', 'rows_not_imported', 'cells_skipped']);
      const proposalId = await propose(ctx, {
        // One import per file at a time: a newer card for this file (a row left out, an answer changed) replaces the waiting one.
        kind: 'people_import', area: 'people', title, replaces: `import:${file}`,
        summary: [willAdd && `Adds ${plural(willAdd, 'new employee')}`, willUpdate && `updates ${plural(willUpdate, 'person', 'people')}`].filter(Boolean).join(' and ').replace(/^./, (c) => c.toUpperCase()) + '.',
        lines: [
          ...(willAdd ? [{ text: `${plural(willAdd, 'new employee')}, added as Onboarding.${personal ? ` ${personal === willAdd ? 'They sign' : `${personal} sign`} in with their personal email.` : ''}` }] : []),
          ...(willUpdate ? [{ text: `${plural(willUpdate, 'person', 'people')} updated: only the sheet's columns${emptyRemoves ? '; an empty cell removes the value they have' : ''}.` }] : []),
          { text: `Read from the sheet: ${stored.columns.map((c) => c.label).join(', ') || 'nothing'}.${stored.ignoredColumns.length ? ` Not used: ${stored.ignoredColumns.map((h) => h.trim()).join(', ')}.` : ''}`, tone: 'info' },
          ...(leftEmpty.length ? [{ text: `Left empty: ${leftEmpty.join(', ')}.${lacking('manager') ? ' Without a reporting manager they can\'t apply for leave.' : ''}`, tone: 'warn' as const }] : []),
          ...(cells ? [{ text: `${plural(cells, 'value')} from the sheet not used (in the table below).`, tone: 'info' as const }] : []),
          ...risks.filter((r) => r.level !== 'info' && !covered.has(r.key)).map((r) => ({ text: `${r.text}${r.people.length ? ` (${r.people.join(', ')}${r.count > r.people.length ? '…' : ''})` : ''}.`, tone: 'warn' as const })),
          ...(skipRows.length ? [{ text: `Left out: row${skipRows.length === 1 ? '' : 's'} ${skipRows.join(', ')}.`, tone: 'info' as const }] : []),
          ...(facts.notImported.length ? [{ text: `${plural(facts.notImported.length, 'row')} not imported (in the table below).`, tone: 'info' as const }] : []),
          { text: 'No Undo: an import can\'t be reversed from Suwi.', tone: 'warn' },
        ],
        effectiveFrom: ctx.today, undoable: false,
        ...(serious.length ? { typeToConfirm: String(willAdd + willUpdate) } : {}),
        preview: {
          field: 'Import',
          rows: stored.rows.filter((r) => !skip.has(r.row) && (r.status === 'new' || r.status === 'updated')).slice(0, 300)
            .map((r) => ({ name: `Row ${r.row}: ${r.name || '—'}`, current: r.status === 'new' ? 'Not on the roll' : 'On the roll', next: r.status === 'new' ? `New employee${r.detail ? ` (${r.detail})` : ''}` : `Changes ${changedFields(stored, r.row)}` })),
          skipped: [
            ...stored.errors.filter((e) => e.row > 0 && !skip.has(e.row)).map((e) => ({ who: `Row ${e.row}`, reason: e.message })),
            ...stored.skippedCells.filter((c) => !skip.has(c.row)).map((c) => ({ who: `Row ${c.row}: ${c.name}`, reason: `${c.label} ${c.message}` })),
          ].slice(0, 100),
        },
        payload: { byUserId: ctx.userId, importId, skipRows },
      });
      return {
        data: { prepared: true, title, ...layoutOf(ctx), newEmployees: willAdd, updated: willUpdate, ...(serious.length ? { typeToConfirm: String(willAdd + willUpdate) } : {}), note: 'Reply with `say` exactly and nothing else. Nothing is saved until HR presses Confirm on the card.' },
        proposalId,
        say: `Ready: ${[willAdd && plural(willAdd, 'new employee'), willUpdate && `${plural(willUpdate, 'person', 'people')} updated`].filter(Boolean).join(', ')} on the card.${leftEmpty.length ? ` Left empty: ${leftEmpty.join(', ')}.` : ''} Check it and press Confirm.`,
        followUps: [],
      };
    },
  },
);

defineExecutor('people_import', {
  async run(p) {
    const { byUserId, importId, skipRows } = p.payload as { byUserId: string; importId: string; skipRows: number[] };
    const r = await applyImport(byUserId, importId, { skipRows });
    forgetSheet(byUserId);
    const failed = r.failed.map((f) => `${f.row ? `row ${f.row}: ` : ''}${f.message}`);
    return { message: `Imported: ${plural(r.created, 'new employee')} added, ${plural(r.updated, 'person', 'people')} updated.${failed.length ? ` Not done: ${failed.slice(0, 5).join('; ')}${failed.length > 5 ? ` and ${failed.length - 5} more` : ''}.` : ''}` };
  },
});
