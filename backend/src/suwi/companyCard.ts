/**
 * The company card: a few lines of facts about this company that Suwi is given with every message where the first
 * read is on, so it does not have to look them up or guess: how many people, the departments and locations, the
 * shift templates and which is the Default, the leave types, and (for someone with payroll access) the salary and
 * paid days templates and the pay cycle. "The 2nd template", "the default shift" and "our pay period" then mean
 * something before any lookup.
 *
 * Every fact comes from one of Suwi's own lookups, run as the asker, so the card holds only what that person may
 * see; a manager (team scope) gets none. Kept per company, data version and access, for 10 minutes: it is rebuilt
 * when anything changes. Building it never holds an answer up: past its time limit the message goes on without it,
 * and the card is ready for the next one.
 */
import { companies } from '../config/db';
import { keptGet, keptSet, suwiDataVersion, suwiRedisOn } from './kept';
import { SuwiContext, teamScoped, toolAllowed, toolByName } from './tools';

const TTL_S = 10 * 60;
const BUILD_LIMIT_MS = 1_500;
const local = new Map<string, { text: string; until: number }>();
const building = new Map<string, Promise<string>>();

type Row = Record<string, unknown>;
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((x): x is Row => Boolean(x) && typeof x === 'object') : []);
const s = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

async function read(ctx: SuwiContext, name: string, input: Record<string, unknown> = {}): Promise<Row | null> {
  const t = toolByName(name);
  if (!t || t.acts || !toolAllowed(ctx, t)) return null;
  try { return ((await t.run(ctx, input)).data ?? null) as Row | null; } catch { return null; }
}

/** "Design 17, Build 17, Sales 16 and 4 more" from a count-by-name object, biggest first. */
function counted(by: unknown, max: number): string {
  const list = Object.entries((by && typeof by === 'object' ? by : {}) as Record<string, unknown>)
    .filter(([k, n]) => typeof n === 'number' && k && k !== '(not set)').sort((a, b) => (b[1] as number) - (a[1] as number));
  if (!list.length) return '';
  return `${list.slice(0, max).map(([k, n]) => `${k} ${n}`).join(', ')}${list.length > max ? ` and ${list.length - max} more` : ''}`;
}

/** camelCase switch names as words: claimProjects → "claim projects". */
const words = (key: string) => key.replace(/([a-z])([A-Z0-9])/g, '$1 $2').toLowerCase();

async function build(ctx: SuwiContext, companyName: string): Promise<string> {
  const [head, shifts, leave, salary, paidDays, cycle, company, kpis] = await Promise.all([
    read(ctx, 'headcount'), read(ctx, 'shift_templates'), read(ctx, 'leave_type_settings'),
    read(ctx, 'salary_templates'), read(ctx, 'paid_days_templates'), read(ctx, 'pay_cycle'),
    companies().findOne({ id: ctx.org }, { projection: { features: 1 } }).catch(() => null),
    read(ctx, 'kpi_setup'),
  ]);
  const lines: string[] = [];
  if (head && typeof head.total === 'number') {
    const dept = counted(head.byDepartment, 8);
    const loc = counted(head.byLocation, 6);
    lines.push(`- People: ${head.total} on the roll.${dept ? ` Departments: ${dept}.` : ''}${loc ? ` Locations: ${loc}.` : ''}`);
  }
  const shiftRows = rows(shifts?.templates);
  if (shiftRows.length) lines.push(`- Shift templates, most people first: ${shiftRows.slice().sort((a, b) => Number(b.people ?? 0) - Number(a.people ?? 0)).slice(0, 12).map((t) => `${s(t.name)} (${t.isDefault ? 'the Default, ' : ''}${s(t.people) || '0'})`).join(', ')}.`);
  const defaultName = s(shiftRows.find((t) => t.isDefault)?.name);
  const leaveRow = rows(leave?.templates).find((r) => s(r.template) === defaultName) ?? rows(leave?.templates)[0];
  const types = rows(leaveRow?.types).map((x) => s(x.name)).filter(Boolean);
  if (types.length) lines.push(`- Leave types on ${s(leaveRow?.template) || 'the Default template'}: ${types.slice(0, 10).join(', ')}.`);
  const salaryRows = rows(salary?.templates);
  if (salaryRows.length) lines.push(`- Salary templates, most people first: ${salaryRows.slice().sort((a, b) => Number(b.people ?? 0) - Number(a.people ?? 0)).slice(0, 10).map((t) => `${s(t.name) || s(t.code)} (${s(t.people) || '0'})`).join(', ')}.`);
  const paidRows = rows(paidDays?.templates);
  if (paidRows.length) lines.push(`- Paid days templates: ${paidRows.slice(0, 8).map((t) => `${s(t.name)} (${t.isDefault ? 'the Default, ' : ''}${s(t.people) || '0'})`).join(', ')}.`);
  if (cycle && s(cycle.cycle)) {
    const payDay = s((cycle.paySchedule as Row | undefined)?.payDay);
    lines.push(`- Pay cycle: ${s(cycle.cycle).split(/(?<=\.)\s/)[0]}${payDay ? ` Pay day: ${payDay}.` : ''}`);
  }
  // The KPIs reviews score here (17 Dec 2026, Convrse: "who is not adding to their skillset" was answered "reviews
  // only record overall scores", though a Learning KPI is scored): a quality asked about maps to one of these.
  const kpiNames = rows(kpis?.parameters).filter((p) => !p.archived).map((p) => s(p.title)).filter(Boolean);
  if (kpiNames.length) lines.push(`- KPIs scored in performance reviews (0–5 each): ${kpiNames.slice(0, 40).join(', ')}${kpiNames.length > 40 ? ` and ${kpiNames.length - 40} more (kpi_setup lists them)` : ''}.`);
  const on = Object.entries((company?.features ?? {}) as Record<string, unknown>).filter(([, v]) => v === true).map(([k]) => words(k));
  if (on.length) lines.push(`- Switched on here: ${on.slice(0, 14).join(', ')}.`);
  if (!lines.length) return '';
  return `About ${companyName} (facts kept for you, counts as of the last change; "1st", "2nd" of a kind follow the order given; look anything else up):\n${lines.join('\n')}`;
}

/** The card for this person, from the kept copy or built now within the time limit ('' when it is not ready, or not for them). */
export async function companyCard(ctx: SuwiContext, companyName: string): Promise<string> {
  if (teamScoped(ctx.user)) return '';
  const may = ['headcount', 'shift_templates', 'leave_type_settings', 'salary_templates', 'paid_days_templates', 'pay_cycle', 'kpi_setup']
    .map((n) => { const t = toolByName(n); return t && toolAllowed(ctx, t) ? '1' : '0'; }).join('');
  const key = `card:${ctx.org}:${await suwiDataVersion(ctx.org).catch(() => 'n')}:${may}`;
  const hit = local.get(key);
  if (hit && hit.until > Date.now()) return hit.text;
  if (suwiRedisOn()) {
    const kept = await keptGet<{ text: string }>(key).catch(() => null);
    if (kept) { local.set(key, { text: kept.text, until: Date.now() + 60_000 }); return kept.text; }
  }
  let job = building.get(key);
  if (!job) {
    job = build(ctx, companyName).then((text) => {
      if (local.size > 300) local.clear();
      local.set(key, { text, until: Date.now() + (suwiRedisOn() ? 60_000 : TTL_S * 1000) });
      void keptSet(key, { text }, TTL_S).catch(() => undefined);
      return text;
    }).catch(() => '').finally(() => building.delete(key));
    building.set(key, job);
  }
  return Promise.race([job, new Promise<string>((r) => setTimeout(() => r(''), BUILD_LIMIT_MS).unref?.())]);
}

export function __clearCardsForCheck(): void { local.clear(); building.clear(); }
