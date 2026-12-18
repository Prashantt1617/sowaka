// Suwi works out its own answer from the company's data (18 Dec 2026, the owner: "give suwi the same loop you have";
// adding a tool for every kind of question was hardcoding). query_data runs one read-only MongoDB aggregation over one
// of the datasets below and gives back the rows; the full loop looks at them and queries again until it has the answer.
//
// Safe by construction, whatever pipeline the model writes:
//   - only the datasets below, each read through its own collection, never by a collection name the model gives;
//   - every read (and every $lookup into another dataset) starts with this company's scope and then keeps only the
//     dataset's listed fields, so the model's own stages never see another company, a hidden account or a field not
//     listed (phones, tokens, documents, encrypted values);
//   - only reading stages: $out, $merge, $function, $where, $accumulator and the like are refused anywhere in the pipeline;
//   - a dataset whose dashboard page this person can't open is refused, payroll needs payroll access, a manager's
//     dashboard has no query_data at all (TEAM_TOOLS);
//   - a time limit and a row limit.
import { Document, ObjectId } from 'mongodb';
import { getDb, users } from '../../config/db';
import { defineTools, num, str, SuwiContext } from '../tools';
import { mayRead } from '../insight';

type Scope = 'org' | 'user' | 'employee';
interface Dataset {
  collection: string;
  /** org: the record's own org field; user / employee: the record's person (userKey) is someone in this company. */
  scope: Scope;
  userKey?: string;
  /** Extra filter every read keeps (leavers' journeys stay in, hidden accounts never show). */
  always?: Document;
  fields: string[];
  /** A dashboard page this person must be able to open to read it. */
  route: string;
  payroll?: true;
  about: string;
}

const DATASETS: Record<string, Dataset> = {
  people: {
    collection: 'users', scope: 'org', always: { hiddenFromDirectory: { $ne: true }, isCounsellor: { $ne: true } }, route: '/admin/employees',
    fields: ['userId', 'employeeId', 'name', 'email', 'department', 'designation', 'managerUserId', 'location', 'state', 'branch', 'joiningDate', 'endDate', 'lifecycleStatus', 'employeeType', 'gender', 'birthday', 'role', 'isLeadership', 'dashboardAccess', 'dashboardAdmin', 'noticeStatus', 'onboardingStatus'],
    about: 'everyone in the company. managerUserId is their manager\'s userId. lifecycleStatus: active, onboarding, notice, offboarded, terminated (leavers stay, filter them out unless asked). employeeType: full_time, intern, consultant…',
  },
  leave: {
    collection: 'leaves', scope: 'user', userKey: 'userId', route: '/admin/leaves',
    fields: ['userId', 'type', 'startDate', 'endDate', 'days', 'halfDay', 'unpaid', 'reason', 'status', 'decidedByRole', 'decidedAt', 'cancelledAt', 'createdAt'],
    about: 'leave requests. status: pending, approved, rejected, cancelled. type: a leave type key (casual, sick, earned, comp_off, unpaid or one HR added). startDate/endDate are dates (midnight UTC); days = days taken (holidays left out), 0.5 for a half day.',
  },
  reviews: {
    collection: 'feedback_records', scope: 'user', userKey: 'employeeUserId', route: '/admin/feedback',
    fields: ['employeeUserId', 'managerUserId', 'period', 'status', 'overallScore', 'parameters', 'extra', 'sentAt', 'updatedAt'],
    about: 'performance reviews ("feedback"), one per person per cycle. period: cycle YYYY-MM. status: draft or sent (count sent only unless asked). overallScore 0–5. parameters: [{name (the KPI), score 0–5, note (what the manager wrote)}]. extra: the manager\'s overall comment. managerUserId: who wrote it.',
  },
  overtime: {
    collection: 'overtime_requests', scope: 'user', userKey: 'userId', route: '/admin/overtime',
    fields: ['userId', 'managerUserId', 'workDate', 'hours', 'duration', 'compensation', 'preferredCompensation', 'status', 'decidedByRole', 'decidedAt', 'createdAt'],
    about: 'overtime requests. status: pending, approved, rejected. hours worked over; compensation: comp_off or pay.',
  },
  claims: {
    collection: 'reimbursement_claims', scope: 'user', userKey: 'userId', route: '/admin/reimbursements',
    fields: ['userId', 'managerUserId', 'expenseDate', 'amount', 'category', 'projectId', 'note', 'status', 'decidedByRole', 'decidedAt', 'paidAt', 'createdAt'],
    about: 'expense claims. amount in rupees. status: pending, approved, rejected, paid.',
  },
  corrections: {
    collection: 'attendance_regularizations', scope: 'user', userKey: 'userId', route: '/admin/regularizations',
    fields: ['userId', 'managerUserId', 'workDate', 'kind', 'requestedDayType', 'punchIn', 'punchOut', 'note', 'status', 'decidedByRole', 'decidedAt', 'createdAt'],
    about: 'attendance corrections and out-of-location check-ins (kind out_of_location). workDate YYYY-MM-DD. status: pending, approved, rejected.',
  },
  punches: {
    collection: 'attendance_records', scope: 'employee', userKey: 'userId', route: '/admin/reports/attendance',
    fields: ['userId', 'employeeId', 'workDate', 'punchIn', 'punchOut', 'dayType', 'source'],
    about: 'raw punches, one row per person per day (workDate YYYY-MM-DD; punchIn/punchOut are times). Day marks (present, half day, absent, late) are NOT stored: they are worked out from punches, shifts, leave and holidays, so for marks use attendance_summary or person_attendance.',
  },
  day_overrides: {
    collection: 'attendance_overrides', scope: 'org', route: '/admin/reports/attendance',
    fields: ['userId', 'workDate', 'status', 'note', 'setByName', 'setAt', 'leaveType', 'unpaid'],
    about: 'day marks HR set by hand (they outrank everything). status: present, half_day, absent, on_leave…',
  },
  holidays: {
    collection: 'holidays', scope: 'org', route: '/holidays',
    fields: ['date', 'name', 'state', 'type'],
    about: 'the Holiday Bank. state: the location it is for ("All" = everyone).',
  },
  shift_assignments: {
    collection: 'shift_assignments', scope: 'org', route: '/admin/shifts',
    fields: ['userId', 'templateId', 'effectiveFrom'],
    about: 'who is on which shift template from which day (the latest effectiveFrom on or before a day applies). Join templateId to shift_templates._id.',
  },
  shift_templates: {
    collection: 'shift_templates', scope: 'org', always: { deletedAt: { $exists: false } }, route: '/admin/shifts',
    fields: ['_id', 'name', 'active', 'isDefault', 'punchFormat', 'punchMode'],
    about: 'shift templates (their rules are read with the shift tools).',
  },
  resignations: {
    collection: 'lifecycle_resignations', scope: 'org', route: '/admin/lifecycle',
    fields: ['userId', 'managerUserId', 'reason', 'submittedAt', 'noticeDays', 'lastDayByNotice', 'agreedLastDay', 'status'],
    about: 'resignations. status: with_manager, with_hr, withdrawn (and accepted ones carry agreedLastDay).',
  },
  journeys: {
    collection: 'lifecycle_journeys', scope: 'org', route: '/admin/lifecycle',
    fields: ['kind', 'userId', 'status', 'stage', 'tj', 'tl', 'department', 'designation', 'location', 'managerUserId', 'employeeType', 'exitType', 'closedAt', 'candidate.name'],
    about: 'onboarding (kind onboarding: tj = joining day) and exit (kind offboarding: tl = last day) journeys. candidate.name for joiners without an account yet.',
  },
  payroll_runs: {
    collection: 'payroll_runs', scope: 'org', route: '/admin/payroll/runs', payroll: true,
    fields: ['_id', 'period', 'periodFrom', 'periodTo', 'runType', 'status', 'employeeCount', 'totals', 'paidAt'],
    about: 'payroll runs, one or more per month (period YYYY-MM). status: draft, submitted, approved, paid, rejected… Use the latest non-rejected regular run of a month.',
  },
  payslips: {
    collection: 'payslips', scope: 'org', route: '/admin/payroll/runs', payroll: true,
    fields: ['runId', 'period', 'userId', 'employeeName', 'department', 'designation', 'monthlyCtcPaise', 'grossPaise', 'employeeDeductionsPaise', 'netPaise', 'reimbursementsPaise', 'netPayablePaise', 'employer.totalPaise', 'earnings', 'deductions'],
    // 18 Dec 2026: the stored employerCostPaise already holds gross (payroll-run.calculator), and a trial added gross on
    // top of it, doubling every department's cost. Only the parts are given, with the one way to add them up.
    about: 'one payslip per person per run (runId = payroll_runs._id as text, so match runId to the run you mean). Every *Paise amount is in paise: divide by 100 for rupees. Cost to company = grossPaise + reimbursementsPaise + employer.totalPaise (employer PF, ESI, LWF, gratuity…), exactly as the Payroll Summary report and payroll_cost_change count it. Net pay = netPayablePaise. department is as it was on that run.',
  },
};

const STAGES = new Set(['$match', '$project', '$addFields', '$set', '$unset', '$group', '$sort', '$limit', '$skip', '$unwind', '$count', '$sortByCount', '$bucket', '$bucketAuto', '$facet', '$lookup', '$replaceRoot', '$replaceWith', '$setWindowFields', '$sample']);
const FORBIDDEN = new Set(['$where', '$function', '$accumulator', '$out', '$merge', '$unionWith', '$graphLookup', '$collStats', '$indexStats', '$currentOp', '$listSessions', '$planCacheStats', '$documents', '$changeStream', '$listLocalSessions', '$listSearchIndexes', '$search', '$searchMeta']);
const MAX_ROWS = 200;
const MAX_CHARS = 24_000;

/** The ids of the people a read may touch: everyone in this company (leavers too), hidden accounts left out. */
async function companyPeople(ctx: SuwiContext): Promise<{ ids: string[]; employeeIds: string[] }> {
  const ps = await users().find({ org: ctx.org, hiddenFromDirectory: { $ne: true } } as never, { projection: { _id: 0, userId: 1, employeeId: 1 } }).toArray();
  return { ids: ps.map((p) => p.userId), employeeIds: ps.map((p) => p.employeeId).filter((x): x is string => Boolean(x)) };
}

/** The stages that put a dataset in scope and keep only its fields; the model's own stages come after these. */
function scopeStages(d: Dataset, ctx: SuwiContext, people: { ids: string[]; employeeIds: string[] }): Document[] {
  const scope: Document = d.scope === 'org' ? { org: ctx.org }
    : d.scope === 'employee' ? { $or: [{ [d.userKey!]: { $in: people.ids } }, { employeeId: { $in: people.employeeIds }, [d.userKey!]: { $exists: false } }] }
    : { [d.userKey!]: { $in: people.ids } };
  const keep: Document = { _id: d.fields.includes('_id') ? 1 : 0 };
  for (const f of d.fields) if (f !== '_id') keep[f] = 1;
  return [{ $match: { ...scope, ...(d.always ?? {}) } }, { $project: keep }];
}

/** Refuses anything that is not a reading stage, and turns each $lookup into a scoped read of another dataset. */
function checkPipeline(pipeline: unknown, ctx: SuwiContext, people: { ids: string[]; employeeIds: string[] }, allowed: (name: string) => string | null, depth = 0): Document[] {
  if (!Array.isArray(pipeline)) throw new Error('pipeline must be a list of stages, e.g. [{"$match":{…}},{"$group":{…}}]');
  if (depth > 3) throw new Error('Too many nested $lookup / $facet levels.');
  const banned = (v: unknown): string | null => {
    if (Array.isArray(v)) { for (const x of v) { const b = banned(x); if (b) return b; } return null; }
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (FORBIDDEN.has(k)) return k; const b = banned(x); if (b) return b; }
    return null;
  };
  return pipeline.map((stage) => {
    if (!stage || typeof stage !== 'object' || Array.isArray(stage) || Object.keys(stage).length !== 1) throw new Error('Each stage is one object with one key, e.g. {"$match":{…}}.');
    const [op, body] = Object.entries(stage as Document)[0];
    if (!STAGES.has(op)) throw new Error(`${op} is not allowed here: only reading stages (${[...STAGES].join(', ')}).`);
    const b = banned(body);
    if (b) throw new Error(`${b} is not allowed in query_data.`);
    if (op === '$facet') {
      return { $facet: Object.fromEntries(Object.entries(body as Document).map(([k, p]) => [k, checkPipeline(p, ctx, people, allowed, depth + 1)])) };
    }
    if (op === '$lookup') {
      const l = body as Document;
      const name = String(l.from ?? '');
      const why = allowed(name);
      if (why) throw new Error(`$lookup from "${name}": ${why}`);
      const d = DATASETS[name];
      const inner = checkPipeline(l.pipeline ?? [], ctx, people, allowed, depth + 1);
      return { $lookup: { ...l, from: d.collection, pipeline: [...scopeStages(d, ctx, people), ...inner] } };
    }
    return { [op]: body };
  });
}

/** Rows as plain JSON: ids as text, dates as ISO strings. */
function plain(v: unknown): unknown {
  if (v instanceof ObjectId) return v.toHexString();
  if (v instanceof Date) return v.toISOString().replace('T00:00:00.000Z', '');
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

const dataMap = Object.entries(DATASETS).map(([k, d]) => `- ${k}: ${d.about} Fields: ${d.fields.join(', ')}${d.payroll ? ' (payroll access only)' : ''}`).join('\n');

defineTools({
  name: 'query_data',
  area: 'people',
  timeoutMs: 12_000,
  label: (i) => `Worked out: ${str(i.purpose, 120) || `a query over ${str(i.dataset, 30)}`}`,
  description: `Work out any figure yourself from the company's data, when no other tool gives it: one read-only MongoDB aggregation pipeline over one dataset ($match, $group, $project, $addFields, $sort, $limit, $unwind, $count, $bucket, $facet, $lookup into another dataset by its name below, $setWindowFields). The company's scope is added for you. Look at the rows, then query again to go deeper, check or join (e.g. reviews → $lookup people on employeeUserId = userId for departments and managers; a manager's name: $lookup people on managerUserId = userId). Compute averages, counts, sums and groupings in the pipeline, not in your head. Dates in leave, claims, overtime and reviews are Date values: compare with {"$date":"2026-12-24T00:00:00Z"}; workDate, period, tj and tl are text. Results are cut at ${MAX_ROWS} rows. Name people by name, never by userId. Datasets:\n${dataMap}`,
  input_schema: {
    type: 'object',
    properties: {
      dataset: { type: 'string', enum: Object.keys(DATASETS) },
      pipeline: { type: 'array', items: { type: 'object' }, description: 'Aggregation stages, run after the company scope' },
      purpose: { type: 'string', description: 'What this query works out, in a few plain words (shown to HR under "What I checked")' },
      limit: { type: 'number', description: `Rows to return, up to ${MAX_ROWS} (default 50)` },
    },
    required: ['dataset', 'pipeline', 'purpose'],
  },
  api: { method: 'GET', path: '/admin/employees' },
  noCache: true,
  async run(ctx, i) {
    const allowed = (name: string): string | null => {
      const d = DATASETS[name];
      if (!d) return `no dataset called "${name}". The datasets: ${Object.keys(DATASETS).join(', ')}.`;
      if (d.payroll && !ctx.payroll) return 'payroll data needs payroll access.';
      if (!mayRead(ctx.user, d.route)) return 'this person cannot open that page on the dashboard.';
      return null;
    };
    const name = str(i.dataset, 40);
    const why = allowed(name);
    if (why) throw new Error(why);
    const people = await companyPeople(ctx);
    // EJSON-style dates the model writes ({"$date": "…"}) become real dates before the pipeline is checked.
    const dates = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(dates);
      if (v && typeof v === 'object') {
        const o = v as Record<string, unknown>;
        if (Object.keys(o).length === 1 && typeof o.$date === 'string' && !Number.isNaN(Date.parse(o.$date))) return new Date(o.$date);
        return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, dates(x)]));
      }
      return v;
    };
    const own = checkPipeline(dates(i.pipeline), ctx, people, allowed);
    const limit = num(i.limit, 50, 1, MAX_ROWS);
    const d = DATASETS[name];
    const rows = await getDb().collection(d.collection).aggregate([...scopeStages(d, ctx, people), ...own, { $limit: limit + 1 }], { maxTimeMS: 9_000, allowDiskUse: false }).toArray();
    const more = rows.length > limit;
    const out = rows.slice(0, limit).map(plain) as Record<string, unknown>[];
    let text = JSON.stringify(out);
    let shown = out.length;
    while (text.length > MAX_CHARS && shown > 1) { shown = Math.floor(shown * 0.7); text = JSON.stringify(out.slice(0, shown)); }
    return {
      data: {
        dataset: name, rows: out.slice(0, shown), count: shown,
        ...(more || shown < out.length ? { cut: `Cut at ${shown} rows: there are more. Group, filter or count in the pipeline instead of listing.` } : {}),
        ...(!out.length ? { empty: 'No rows: check the field names, the values (case, dates as Date or text) and the filters, then try again.' } : {}),
      },
    };
  },
});
