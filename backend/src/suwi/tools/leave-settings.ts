// Company leave settings from Suwi (24 Nov, Suwi training: time). Leave types live on each shift
// template (Shift templates › Leaves): there is no separate company list, so "add 2 days of bereavement
// leave" is a change to the templates' leave types, saved through updateShift as the template editor's
// Save does. Read first (leave_type_settings), then one card for every template it touches; Undo puts
// each template's leave block back. Also the month's leave credit: Sowaka credits leave on the 1st of
// every month by itself (worked out from the template's rate, PR #194; there is no job to run), so
// leave_monthly_credit only answers what was or will be credited.
import { ObjectId } from 'mongodb';
import { companies, shiftTemplates, users } from '../../config/db';
import { LeaveTypeRule, MAX_LEAVE_TYPES, ShiftLeaveRules, ShiftTemplate, creditedDays, graceMonthsOf } from '../../models/shift.model';
import { getMyLeaveBalance } from '../../services/leave.service';
import { leaveKeyFrom, policiesForUsers, updateShift } from '../../services/shift.service';
import { defineTools, monthOf, str } from '../tools';
import { defineExecutor, propose } from '../proposals';
import { liveTemplates, templateNamed } from './shifts';
import { peopleOn, updateBody } from './shift-template-edit';
import { ACTIVE, norm } from './team';
import { findPerson } from './people';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const RESET_WORDS: Record<LeaveTypeRule['resetOn'], string> = { calendar_year: 'calendar year', financial_year: 'financial year', monthly: 'every month' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

const r2 = (n: number) => Math.round(n * 100) / 100;
/** 12 -> "1 year", 18 -> "18 months". */
export const monthsWords = (n: number) => (n % 12 === 0 ? plural(n / 12, 'year') : plural(n, 'month'));
/** A type's days a year: its exact yearly figure, else 12 months at its rate. */
const daysAYear = (t: LeaveTypeRule) => t.perYear ?? r2(t.perMonth * 12);
const YEAR_START: Record<LeaveTypeRule['resetOn'], string> = { calendar_year: '1 January', financial_year: '1 April', monthly: 'the 1st' };

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A leave type in one line, as HR reads it. */
export function ruleWords(t: LeaveTypeRule): string {
  if (t.unpaid) return `${t.name}: leave without pay (no balance; every day is loss of pay)`;
  if (t.key === 'comp_off') return `${t.name}: earned by approved overtime`;
  const year = daysAYear(t);
  const given = t.creditAt === 'year_start'
    ? `${year} a year, all given on ${YEAR_START[t.resetOn]} (joiners: ${r2(year / 12)} for each month left)`
    : `${t.perMonth} a month (${year} a year)`;
  const wait = t.eligibleAfterMonths ? `, only after ${monthsWords(t.eligibleAfterMonths)} from joining (until then ${t.beforeEligible === 'apply' ? 'they can still apply, the manager decides' : t.beforeEligible === 'apply_unpaid' ? 'they can apply, but unpaid (loss of pay)' : 'they cannot apply'})` : '';
  const carry = t.carryForwardDays >= 365 ? 'never lapses' : `carry forward up to ${t.carryForwardDays}, encash ${t.encashment === 'all' ? 'the rest' : t.encashment === 'limit' ? `up to ${t.encashLimitDays}` : 'none'}`;
  // A year's days that run into the next one: used by the end of that month, the new year's days after it.
  const grace = graceMonthsOf(t);
  const closes = grace > 0
    ? `a year's days can be used until the end of ${MONTH_NAMES[grace - 1]} of the next year (the new year's days are for leave after that)`
    : t.resetOn === 'monthly' ? 'closes every month' : `closes at the end of the ${RESET_WORDS[t.resetOn]}`;
  return `${t.name}: ${given}${wait}, ${closes}, ${carry}; apply up to ${t.advanceDays} days ahead${t.allowBackdated ? `, ${t.backdatedDays} back` : ', not backdated'}`;
}

/** Whether this company may give leave at the year's start, by exact yearly figures, or after months of service. */
export async function creditRulesOn(org: string): Promise<boolean> {
  const company = await companies().findOne({ id: org }, { projection: { _id: 0, features: 1 } });
  return company?.features?.leaveCreditRules === true;
}

/** What Suwi says when HR asks for something Sowaka can't do without building it: one line and a ticket offer. */
export function needsCustomisation(what: string) {
  return {
    data: { cannotDoYet: true, needsCustomisation: what, ticket: 'On "raise a ticket", call raise_sowaka_support_ticket with what HR asked for.' },
    say: `I can't set up ${what} yet: it needs customisation. Shall I raise a ticket with the Sowaka support team?`,
    followUps: ['Raise a ticket with Sowaka support', 'No, leave it'],
  };
}

/** The leave year a month falls in, for a type: January to December, or April to March. */
function leaveYearOf(t: LeaveTypeRule, month: string): { start: Date; end: Date } {
  const y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7));
  if (t.resetOn === 'financial_year') {
    const from = m >= 4 ? y : y - 1;
    return { start: new Date(Date.UTC(from, 3, 1)), end: new Date(Date.UTC(from + 1, 2, 31)) };
  }
  return { start: new Date(Date.UTC(y, 0, 1)), end: new Date(Date.UTC(y, 11, 31)) };
}

/** Days of a type credited to someone in one month: the year so far by its end, less the year so far by the month before. */
function creditInMonth(t: LeaveTypeRule, month: string, joined: Date | null): number {
  const { start, end } = leaveYearOf(t, month);
  const monthEnd = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0));
  const before = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 0));
  const now = creditedDays(t, start, end, monthEnd, joined);
  const earlier = before < start ? 0 : creditedDays(t, start, end, before, joined);
  return r2(now - earlier);
}

const leaveOf = (t: ShiftTemplate): ShiftLeaveRules => t.policy?.leave ?? { approver: 'Reporting manager', hrOverride: true, balanceTracked: true, types: [] };
const findType = (types: LeaveTypeRule[], name: string) => {
  const n = norm(name);
  const k = leaveKeyFrom(name);
  return types.find((t) => t.key === name || norm(t.name) === n || (k && t.key === k)) ?? types.find((t) => norm(t.name).includes(n));
};

type Op = { action: 'add' | 'edit' | 'remove'; name: string; set: Partial<LeaveTypeRule> };

/** The template's types after the change, or why this template is left as it is. */
function applyOp(types: LeaveTypeRule[], op: Op): { types: LeaveTypeRule[]; before?: LeaveTypeRule; after?: LeaveTypeRule } | { skip: string } {
  if (op.action === 'add') {
    const want = op.set.name ?? op.name;
    const same = types.find((t) => t.key === leaveKeyFrom(want) || norm(t.name) === norm(want));
    if (same) return { skip: `Already has ${same.name}` };
    if (types.length >= MAX_LEAVE_TYPES) return { skip: `Already has the most leave types a template can (${MAX_LEAVE_TYPES})` };
    const base = leaveKeyFrom(op.set.name ?? op.name) || 'leave';
    let key = base;
    for (let n = 2; types.some((t) => t.key === key); n += 1) key = `${base.slice(0, 32 - `_${n}`.length)}_${n}`;
    const rule: LeaveTypeRule = { key, name: op.set.name ?? op.name, perMonth: 0, resetOn: 'calendar_year', carryForwardDays: 0, encashment: 'none', encashLimitDays: 0, advanceDays: 30, allowBackdated: true, backdatedDays: 3, ...op.set };
    if (!rule.unpaid) delete rule.unpaid;
    return { types: [...types, rule], after: rule };
  }
  const found = findType(types, op.name);
  if (!found) return { skip: `Has no ${op.name}` };
  if (op.action === 'remove') return { types: types.filter((t) => t.key !== found.key), before: found };
  const rule = { ...found, ...op.set, key: found.key };
  if (!rule.unpaid) delete rule.unpaid;
  if (found.key === 'comp_off') rule.perMonth = 0;
  return { types: types.map((t) => (t.key === found.key ? rule : t)), before: found, after: rule };
}

/** The months credited so far this year for a type added today: what everyone on it gets at once. */
const monthsSoFar = (today: string) => Number(today.slice(5, 7));

defineTools(
  {
    name: 'leave_type_settings',
    area: 'attendance',
    label: (i) => (i.template ? `Leave types on ${i.template}` : 'Leave types on every shift template'),
    description: 'The company\'s leave settings: each shift template\'s leave types (leave types live on the templates, Shifts › Shift templates › Leaves), with the monthly rate and yearly equivalent, when the balance closes (calendar year, financial year, or every month), carry-forward, encashment, how far ahead / back it can be applied, whether it is leave without pay, whether balances are tracked at all, and how many people are on each template. Read this before prepare_leave_type_change. Optionally one template by name.',
    input_schema: { type: 'object', properties: { template: { type: 'string' } } },
    api: { method: 'GET', path: '/admin/shifts' },
    async run(ctx, i) {
      const list = str(i.template) ? [await templateNamed(ctx, str(i.template))].filter(Boolean) as ShiftTemplate[] : await liveTemplates(ctx);
      if (!list.length) throw new Error(str(i.template) ? `No shift template called "${str(i.template)}"` : 'This company has no shift templates yet');
      const rows = [];
      for (const t of list) {
        const leave = leaveOf(t);
        rows.push({
          template: t.name, isDefault: t.isDefault === true, active: t.active !== false, people: await peopleOn(ctx, t), balanceTracked: leave.balanceTracked !== false,
          types: leave.types.map((x) => ({ key: x.key, name: x.name, perMonth: x.perMonth, perYear: daysAYear(x), given: x.creditAt === 'year_start' ? `all at once on ${YEAR_START[x.resetOn]}` : 'every month', startsAfterMonthsOfService: x.eligibleAfterMonths ?? 0, closes: RESET_WORDS[x.resetOn], carryForwardDays: x.carryForwardDays, encashment: x.encashment, encashLimitDays: x.encashLimitDays, advanceDays: x.advanceDays, backdatedDays: x.allowBackdated ? x.backdatedDays : 0, unpaid: x.unpaid === true })),
        });
      }
      return {
        data: { templates: rows, note: 'Leave is credited on the 1st of every month at the monthly rate (from January, or the joining month), unless a type says it is given all at once at the start of the year or only after some months of service. Comp-off is earned by approved overtime, not credited.' },
        tables: [{ title: 'Leave types by shift template', columns: ['Template', 'Leave type', 'Per month', 'Per year', 'Closes', 'Carry forward', 'Apply ahead / back'], rows: rows.flatMap((r) => r.types.map((x) => [r.template, x.name, x.unpaid ? 'unpaid' : x.key === 'comp_off' ? 'by overtime' : x.perMonth, x.unpaid || x.key === 'comp_off' ? '' : x.perYear, x.closes, x.carryForwardDays, `${x.advanceDays} / ${x.backdatedDays} days`])), report: { label: 'Shift templates', view: 'shifttypes' } }],
        links: [{ label: 'Open shift templates', view: 'shifttypes' }],
      };
    },
  },
  {
    name: 'prepare_leave_type_change',
    area: 'attendance',
    acts: true,
    label: (i) => `Prepared: ${i.action ?? 'change'} ${i.name ?? 'a leave type'}`,
    description: 'Prepare adding, changing or removing a leave type in the company\'s leave settings, e.g. "add 2 days of bereavement leave", "make casual leave 1.5 a month", "let earned leave carry forward 30 days", "remove sick leave". Leave types live on the shift templates, so the change is made on every live template (or only the templates named; the tool asks which when there are several and none was named: pass allTemplates true for "all"). action: add | edit | remove; name: the type (for add, its name). Fields to set: perMonth (half-day steps) or daysPerYear (a multiple of 6 unless the company has leave credit rules), creditAt (monthly | year_start: the year\'s days all at once at its start, joiners get the months left; the tool asks when HR gives a yearly figure and did not say), eligibleAfterMonths (credits start only this many months after joining: "after one year" = 12) with beforeEligible (apply | cannot_apply: what happens until then; the tool asks), resetOn (calendar_year | financial_year | monthly), carryForwardDays, encashment (none | all | limit) and encashLimitDays, advanceDays, allowBackdated, backdatedDays, unpaid (leave without pay: no balance), newName (edit). Call leave_type_settings first to see what exists. A yearly allowance that is not a multiple of 6 (2 days of bereavement leave) cannot be a monthly rate: the tool says so and gives the options; do not round it yourself. When the tool returns say + followUps, reply with exactly that and stop (one question at a time). When it says the rule needs customisation, offer the ticket it offers. Changes nothing until HR confirms; Undo puts each template\'s leave types back. Changing one person\'s total is prepare_set_leave_total.',
    input_schema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['add', 'edit', 'remove'] }, name: { type: 'string', description: 'Leave type name (or key)' },
        templates: { type: 'array', items: { type: 'string' }, description: 'Only these shift templates' },
        allTemplates: { type: 'boolean', description: 'HR said every template' },
        creditAt: { type: 'string', enum: ['monthly', 'year_start'] }, eligibleAfterMonths: { type: 'number' },
        beforeEligible: { type: 'string', enum: ['apply', 'apply_unpaid', 'cannot_apply'], description: 'During those months: apply = they can still apply (no balance, manager decides); apply_unpaid = they can apply but it is unpaid (loss of pay); cannot_apply = they cannot' },
        newName: { type: 'string' }, perMonth: { type: 'number' }, daysPerYear: { type: 'number' },
        resetOn: { type: 'string', enum: ['calendar_year', 'financial_year', 'monthly'] }, carryForwardDays: { type: 'number' },
        encashment: { type: 'string', enum: ['none', 'all', 'limit'] }, encashLimitDays: { type: 'number' },
        advanceDays: { type: 'number' }, allowBackdated: { type: 'boolean' }, backdatedDays: { type: 'number' }, unpaid: { type: 'boolean' },
      },
      required: ['action', 'name'],
    },
    api: { method: 'PATCH', path: '/admin/shifts/x' },
    async run(ctx, i) {
      const action = str(i.action) as Op['action'];
      if (!['add', 'edit', 'remove'].includes(action)) throw new Error('action must be add, edit or remove');
      const name = str(i.name, 40);
      if (!name) throw new Error('Say which leave type');
      const set: Partial<LeaveTypeRule> = {};
      const problems: string[] = [];
      const wholeDays = (k: 'carryForwardDays' | 'encashLimitDays' | 'advanceDays' | 'backdatedDays') => {
        if (i[k] === undefined) return;
        const n = Number(i[k]);
        if (!Number.isInteger(n) || n < 0 || n > 365) problems.push(`${k} must be a whole number of days, up to 365`); else set[k] = n;
      };
      (['carryForwardDays', 'encashLimitDays', 'advanceDays', 'backdatedDays'] as const).forEach(wholeDays);
      if (i.resetOn !== undefined) { if (['calendar_year', 'financial_year', 'monthly'].includes(str(i.resetOn))) set.resetOn = str(i.resetOn) as LeaveTypeRule['resetOn']; else problems.push('resetOn must be calendar_year, financial_year or monthly'); }
      if (i.encashment !== undefined) { if (['none', 'all', 'limit'].includes(str(i.encashment))) set.encashment = str(i.encashment) as LeaveTypeRule['encashment']; else problems.push('encashment must be none, all or limit'); }
      if (typeof i.allowBackdated === 'boolean') set.allowBackdated = i.allowBackdated;
      if (typeof i.unpaid === 'boolean') set.unpaid = i.unpaid;
      if (action === 'edit' && str(i.newName, 40)) set.name = str(i.newName, 40);
      if (action === 'add') set.name = name;
      const rulesOn = await creditRulesOn(ctx.org);
      const after = i.eligibleAfterMonths === undefined ? undefined : Number(i.eligibleAfterMonths);
      if (after !== undefined) {
        if (!Number.isInteger(after) || after < 0 || after > 120) problems.push('eligibleAfterMonths must be a whole number of months up to 120');
        else if (after > 0 && !rulesOn) return needsCustomisation(`${name} only after ${monthsWords(after)} from joining`);
        else set.eligibleAfterMonths = after;
      }
      if (i.beforeEligible !== undefined) {
        const b = str(i.beforeEligible);
        if (!['apply', 'apply_unpaid', 'cannot_apply'].includes(b)) problems.push('beforeEligible must be apply, apply_unpaid or cannot_apply');
        else set.beforeEligible = b as LeaveTypeRule['beforeEligible'];
      }
      if (set.eligibleAfterMonths && set.beforeEligible === undefined) {
        return {
          data: { needs: ['beforeEligible'] },
          say: `Until ${monthsWords(set.eligibleAfterMonths)} after joining, can they still apply (their manager decides), apply but unpaid, or not at all?`,
          followUps: ['They can still apply', 'They can apply, unpaid', 'They cannot apply'],
        };
      }
      if (i.creditAt !== undefined) {
        const at = str(i.creditAt);
        if (!['monthly', 'year_start'].includes(at)) problems.push('creditAt must be monthly or year_start');
        else if (at === 'year_start' && !rulesOn) return needsCustomisation(`${name} given all at once at the start of the year`);
        else set.creditAt = at as LeaveTypeRule['creditAt'];
      }
      if (i.daysPerYear !== undefined && i.perMonth === undefined && rulesOn) {
        const year = Number(i.daysPerYear);
        if (!Number.isFinite(year) || year < 0 || year > 366) problems.push('daysPerYear must be between 0 and 366');
        else {
          set.perYear = r2(year);
          set.perMonth = r2(year / 12);
          // Ask first, one short question: all at once, or a share every month.
          if (set.creditAt === undefined && !set.unpaid) {
            return {
              data: { needs: ['creditAt'] },
              say: `Give all ${set.perYear} days at the start of the year, or ${set.perMonth} every month?`,
              followUps: [`All ${set.perYear} at the start of the year`, `${set.perMonth} every month`],
            };
          }
        }
      } else if (i.daysPerYear !== undefined && i.perMonth === undefined) {
        const year = Number(i.daysPerYear);
        if (!Number.isFinite(year) || year < 0 || year > 288) problems.push('daysPerYear must be between 0 and 288');
        else if ((year / 12) * 2 !== Math.round((year / 12) * 2)) {
          const near = [...new Set([Math.floor(year / 6) * 6, Math.ceil(year / 6) * 6])].filter((y) => y > 0);
          return {
            data: {
              cannotSetAsAsked: true,
              message: `Sowaka credits leave on the 1st of every month in steps of half a day, so ${year} days a year cannot be a monthly rate (the nearest: ${near.join(' or ')} a year).`,
              options: [
                `Use a monthly rate: ${near.map((y) => `${y / 12} a month (${y} a year)`).join(' or ')}.`,
                `Add it at 0 a month and give the ${year} days to the people who need them with prepare_set_leave_total (per person, for this year).`,
                'Add it as leave without pay (unpaid true): no balance, approval is the only control, every day is loss of pay.',
              ],
              note: 'Ask HR which they want; do not pick for them.',
            },
          };
        } else set.perMonth = year / 12;
      }
      if (i.perMonth !== undefined) {
        const m = Number(i.perMonth);
        if (!Number.isFinite(m) || m < 0 || m > 24) problems.push('perMonth must be between 0 and 24');
        else if (Math.round(m * 2) === m * 2) set.perMonth = m;
        // 0.58 a month: an exact yearly figure where the company has the rules, else half-day steps only.
        else if (rulesOn) { set.perMonth = r2(m); set.perYear = r2(m * 12); }
        else problems.push('perMonth must be in half-day steps between 0 and 24');
      }
      if (action === 'add' && set.perMonth === undefined && !set.unpaid) return { data: { needs: ['perMonth or daysPerYear (or unpaid true)'], message: `How much ${name} does each person get: a monthly rate (half-day steps), days a year (a multiple of 6), or is it leave without pay?` } };
      if (set.creditAt === 'year_start' && set.resetOn === 'monthly') problems.push('A balance that closes every month cannot be given at the start of the year');
      if (action === 'edit' && !Object.keys(set).length) return { data: { needs: ['what to change'], message: `What should change on ${name}?` } };
      if (problems.length) return { data: { problems, message: problems.join('. ') } };

      const names = Array.isArray(i.templates) ? i.templates.map((t) => str(t, 60)).filter(Boolean) : [];
      const targets: ShiftTemplate[] = [];
      const skipped: { who: string; reason: string }[] = [];
      if (names.length) for (const n of names) { const t = await templateNamed(ctx, n); if (t) targets.push(t); else skipped.push({ who: n, reason: 'No such shift template' }); }
      else {
        const live = await liveTemplates(ctx);
        // Several templates and none named: ask which, rather than changing them all.
        if (live.length > 1 && i.allTemplates !== true) {
          return {
            data: { needs: ['templates'], templates: live.map((t) => t.name) },
            say: `Which shift templates should get this? ${live.map((t) => t.name).join(', ')}.`,
            followUps: ['All templates', ...live.slice(0, 3).map((t) => t.name)],
          };
        }
        targets.push(...live);
      }
      if (!targets.length) throw new Error('This company has no shift templates to change');
      const op: Op = { action, name, set };
      const rows: { name: string; current: string; next: string }[] = [];
      const touched: { id: string; name: string; people: number }[] = [];
      let example: LeaveTypeRule | undefined;
      let removed: LeaveTypeRule | undefined;
      for (const t of targets) {
        const leave = leaveOf(t);
        const r = applyOp(leave.types, op);
        if ('skip' in r) { skipped.push({ who: t.name, reason: r.skip }); continue; }
        if (!leave.balanceTracked && action === 'add' && !set.unpaid) skipped.push({ who: t.name, reason: 'Unlimited leave (no balance tracked): the type is added but nothing is counted' });
        example = r.after ?? example;
        removed = r.before && action === 'remove' ? r.before : removed;
        touched.push({ id: t._id!.toHexString(), name: t.name, people: await peopleOn(ctx, t) });
        rows.push({ name: t.name, current: r.before ? ruleWords(r.before) : 'Not offered', next: r.after ? ruleWords(r.after) : 'Removed' });
      }
      if (!touched.length) return { data: { nothingToDo: true, message: 'No template would change.', skipped } };
      const people = touched.reduce((s, t) => s + t.people, 0);
      const label = example?.name ?? removed?.name ?? name;
      const title = action === 'add' ? `Add ${label} to ${plural(touched.length, 'shift template')}` : action === 'remove' ? `Remove ${label} from ${plural(touched.length, 'shift template')}` : `Change ${label} on ${plural(touched.length, 'shift template')}`;
      const yr = Number(ctx.today.slice(0, 4));
      const soFar = example && !example.unpaid && example.key !== 'comp_off' && !example.eligibleAfterMonths
        ? r2(creditedDays(example, new Date(Date.UTC(yr, 0, 1)), new Date(Date.UTC(yr, 11, 31)), new Date(`${ctx.today}T00:00:00Z`), null))
        : example && !example.unpaid ? 0 : example ? example.perMonth * monthsSoFar(ctx.today) : 0;
      const lines: { text: string; why?: string; tone?: 'info' | 'warn' }[] = [
        ...(example ? [{ text: ruleWords(example) + '.' }] : []),
        { text: `Templates: ${touched.map((t) => `${t.name} (${plural(t.people, 'person', 'people')})`).join(', ')}; ${plural(people, 'person', 'people')} in all.` },
      ];
      if (action === 'add' && soFar > 0) lines.push(example!.creditAt === 'year_start'
        ? { text: `Everyone who was here all year has ${soFar} days of ${label} as soon as this is saved; joiners get ${example!.perMonth} for each month left from their joining month.`, tone: 'warn' }
        : { text: `Credited from January (or the joining month), so everyone on these templates has ${soFar} days of ${label} as soon as this is saved, and ${example!.perMonth} more on the 1st of each month.`, why: 'A balance counts every month of the year so far at the template\'s rate; it is worked out, not run by a job.', tone: 'warn' });
      if (example?.eligibleAfterMonths) lines.push({ text: `Nothing until ${monthsWords(example.eligibleAfterMonths)} after joining; from that month it is credited as above.`, tone: 'info' });
      if (action === 'edit' && (set.perMonth !== undefined || set.creditAt !== undefined || set.eligibleAfterMonths !== undefined)) lines.push({ text: `The new rate applies to the whole year so far, not just from next month: each balance becomes ${set.perMonth} × the months credited this year, plus what carried in and HR's changes.`, tone: 'warn' });
      if (action === 'add' && set.unpaid) lines.push({ text: 'Leave without pay keeps no balance: people can always apply, and every approved day is loss of pay in payroll.', tone: 'info' });
      if (action === 'remove') lines.push({ text: `People can no longer apply for ${label}. Leave already taken or approved against it still shows; any balance left is no longer offered.`, tone: 'warn' });
      lines.push({ text: 'The app shows the change as soon as it is saved (no app update needed).' });
      lines.push({ text: 'Undo puts each template\'s leave types back as they are now.', tone: 'info' });
      const proposalId = await propose(ctx, {
        kind: 'leave_type_change', area: 'attendance', title,
        summary: `${title}: ${plural(people, 'person', 'people')} affected.${skipped.length ? ` ${skipped.length} left out.` : ''}`,
        lines, effectiveFrom: ctx.today, undoable: true,
        preview: { field: label, rows, skipped },
        payload: { byUserId: ctx.userId, op, templates: touched },
      });
      return { data: { prepared: true, title, templates: touched, skipped, note: 'Nothing is saved until HR presses Confirm on the card.' }, proposalId, links: [{ label: 'Open shift templates', view: 'shifttypes' }] };
    },
  },
  {
    name: 'leave_monthly_credit',
    area: 'attendance',
    label: (i) => `Leave credit for ${i.month ?? 'this month'}${i.name ? `, ${i.name}` : ''}`,
    description: 'What a month\'s leave credit is (or was): Sowaka credits leave by itself on the 1st of every month at each shift template\'s monthly rate (comp-off is earned by overtime instead, leave without pay has no balance, a template with untracked balances gets none, people who join later start from their joining month). Answers "credit December leave", "what leave gets credited on 1 Dec", "was November leave credited": per template and type, how many people and how many days. With a person (name or userId): their credit for the month and their balance as of the 1st. There is nothing to run: the credit is part of the balance from the 1st, so never offer to "run" it.',
    input_schema: { type: 'object', properties: { month: { type: 'string', description: 'YYYY-MM (default this month)' }, userId: { type: 'string' }, name: { type: 'string' } } },
    api: { method: 'GET', path: '/admin/leave-balances' },
    async run(ctx, i) {
      const month = monthOf(i.month, ctx.today);
      const first = `${month}-01`;
      const status = month < ctx.today.slice(0, 7) ? `was credited on 1 ${monthName(month)}` : month === ctx.today.slice(0, 7) ? `was credited on 1 ${monthName(month)} and is in today's balances` : `will be credited on 1 ${monthName(month)}, automatically`;
      const monthEnd = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0));
      if (str(i.userId) || str(i.name)) {
        const p = await findPerson(ctx, str(i.userId) || str(i.name));
        const [pol] = [...(await policiesForUsers([p.userId], first)).values()];
        const joined = p.joiningDate ? new Date(p.joiningDate) : null;
        const types = (pol?.leave.types ?? []).filter((t) => !t.unpaid && t.key !== 'comp_off');
        const before = joined && joined > monthEnd;
        const bal = await getMyLeaveBalance(p.userId, Number(month.slice(0, 4)), new Date(`${first}T00:00:00Z`));
        return {
          data: {
            name: p.name, month, status, shift: pol?.shiftName ?? 'company policy', balanceTracked: pol?.leave.balanceTracked !== false,
            credit: pol?.leave.balanceTracked === false || before ? [] : types.map((t) => ({ type: t.name, days: creditInMonth(t, month, joined), closes: RESET_WORDS[t.resetOn] })),
            ...(before ? { note: `${p.name} joins after ${monthName(month)}: nothing is credited yet.` } : {}),
            balanceOnThe1st: bal.types.map((t) => ({ type: t.name, total: t.total, used: t.used, remaining: t.remaining })),
            nothingToRun: 'The credit is part of the balance from the 1st; there is no step to run.',
          },
          links: [{ label: `Open ${p.name.split(' ')[0]}'s requests`, userId: p.userId, tab: 'requests' }],
        };
      }
      const people = await users().find({ org: ctx.org, ...ACTIVE } as never, { projection: { _id: 0, userId: 1, joiningDate: 1 } }).toArray() as { userId: string; joiningDate?: Date }[];
      const policies = await policiesForUsers(people.map((u) => u.userId), first);
      const groups = new Map<string, { template: string; type: string; perMonth: number; closes: string; people: number; days: number }>();
      let untracked = 0, notJoined = 0;
      for (const u of people) {
        const pol = policies.get(u.userId);
        if (!pol) continue;
        if (pol.leave.balanceTracked === false) { untracked++; continue; }
        if (u.joiningDate && new Date(u.joiningDate) > monthEnd) { notJoined++; continue; }
        for (const t of pol.leave.types) {
          if (t.unpaid || t.key === 'comp_off' || !t.perMonth) continue;
          // Given at the year's start, or not yet due (months of service): what this person gets this month.
          const got = creditInMonth(t, month, u.joiningDate ? new Date(u.joiningDate) : null);
          if (got <= 0) continue;
          const key = `${pol.shiftName ?? 'Company policy'}|${t.key}`;
          const g = groups.get(key) ?? { template: pol.shiftName ?? 'Company policy', type: t.name, perMonth: got, closes: RESET_WORDS[t.resetOn], people: 0, days: 0 };
          if (g.perMonth !== got) g.perMonth = -1;
          g.people += 1; g.days += got;
          groups.set(key, g);
        }
      }
      const rows = [...groups.values()].sort((a, b) => a.template.localeCompare(b.template) || a.type.localeCompare(b.type));
      return {
        data: {
          month, status, credits: rows, totalDays: rows.reduce((s, r) => s + r.days, 0),
          leftOut: { unlimitedLeave: untracked, joiningLater: notJoined },
          nothingToRun: 'Sowaka has no "run the credit" step: each balance counts the month from its 1st, so nothing needs to be (or can be) triggered. Types that close every month start the month with their credit plus what carried forward.',
        },
        tables: rows.length ? [{ title: `Leave credited on 1 ${monthName(month)}`, columns: ['Template', 'Leave type', 'Per person', 'People', 'Days in all'], rows: rows.map((r) => [r.template, r.type, r.perMonth < 0 ? 'varies' : r.perMonth, r.people, Math.round(r.days * 100) / 100]), report: { label: 'Leave balances', view: 'leavebalances' } }] : [],
        links: [{ label: 'Open leave balances', view: 'leavebalances' }],
      };
    },
  },
);

defineExecutor('leave_type_change', {
  async run(p) {
    const { byUserId, op, templates } = p.payload as { byUserId: string; op: Op; templates: { id: string; name: string }[] };
    const before: Record<string, ShiftLeaveRules> = {};
    const done: string[] = [];
    const failed: string[] = [];
    for (const t of templates) {
      try {
        const now = await shiftTemplates().findOne({ _id: new ObjectId(t.id), deletedAt: { $exists: false } } as never);
        if (!now) throw new Error('no longer exists');
        const leave = leaveOf(now);
        const r = applyOp(leave.types, op);
        if ('skip' in r) throw new Error(r.skip);
        await updateShift(byUserId, t.id, updateBody(now, { leave: { ...leave, types: r.types } }));
        before[t.id] = leave;
        done.push(t.name);
      } catch (e) { failed.push(`${t.name} (${(e as Error).message})`); }
    }
    if (!done.length) throw new Error(`No template changed: ${failed.join('; ')}`);
    return { message: `Saved on ${done.join(', ')}.${failed.length ? ` Not changed: ${failed.join('; ')}.` : ''} The app shows it now.`, undo: { before } };
  },
  async undo(p) {
    const { byUserId } = p.payload as { byUserId: string };
    const before = (p.undo as { before: Record<string, ShiftLeaveRules> }).before;
    const back: string[] = [];
    for (const [id, leave] of Object.entries(before)) {
      const now = await shiftTemplates().findOne({ _id: new ObjectId(id) });
      if (!now || now.deletedAt) continue;
      await updateShift(byUserId, id, updateBody(now, { leave }));
      back.push(now.name);
    }
    return `Put the leave types back on ${back.join(', ') || 'no template (they were deleted)'}.`;
  },
});
