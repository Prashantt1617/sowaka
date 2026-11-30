/**
 * Seeds Suwi's lessons (lessons.ts) from the Playbook (suwi/evals/playbook.json), as drafts for an
 * admin to read on Suwi › Lessons before anything changes:
 *
 *   never             a "decline" lesson: the case's reply (its buttons taken out)
 *   guides, not-yet   a "help" lesson (dashboard_help): how to do it in the dashboard. A case with a
 *                     ready reply (guides) keeps it; otherwise the reply is the page it is done on,
 *                     found from the case's notes (the API it would wrap), its page in notAllowed.hrNoTab,
 *                     or its tools, and its path from the help map (suwi/content/help.ts).
 *
 * Every row is status 'draft', source 'playbook', with the case's id (caseId), the roles the case
 * excludes (notAllowed, never less strict than the tool), and the case's examples masked as lessons.ts
 * masks questions (the company's name parts, amounts, long numbers). A case already seeded for the
 * company (same caseId, any status) is skipped. A reply that still has placeholders ({name}) is kept
 * for the admin to edit; until then it is never given as an instant reply (lessons.ts FILLED).
 *
 *   npm run suwi:seed-lessons -- --org sowaka [--case id[,id]] [--write] [--allow-org]
 *
 * Dry run by default: prints what it would add. --write inserts. Only the test company `sowaka`
 * unless --allow-org is passed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { closeDb, connectDb, users } from '../config/db';
import { DASHBOARD_TABS, tabsForRequest, type DashboardTab } from '../models/dashboard-tabs';
import '../suwi/registry';
import { toolByName } from '../suwi/tools';
import { accessOfTool, lessonsCol, type LessonAccess, type SuwiLesson } from '../suwi/lessons';
import { VIEWS } from '../suwi/content/help';
import { TAB_LABEL } from '../suwi/tools/accesses';
import { maskQuestion, nameWordsOf } from '../suwi/words';

const SAFE_ORG = 'sowaka';
const MAX_EXAMPLES = 12;

interface Case {
  id: string; area: string; task: string; status: 'does' | 'answers' | 'guides' | 'not-yet' | 'never';
  tools: string[]; examples: string[]; reply?: string;
  notAllowed?: Partial<Record<'manager' | 'hrNoPayroll' | 'hrNoTab', string | boolean>>; notes?: string;
}
type Seed = Omit<SuwiLesson, '_id'>;

// —— Arguments ——
const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const opt = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const org = opt('org')?.trim();
const write = flag('write');
const caseFilter = opt('case')?.split(',').map((x) => x.trim()).filter(Boolean);

function playbookPath(): string {
  for (const d of [path.join(__dirname, '../suwi/evals'), path.join(process.cwd(), 'src/suwi/evals'), path.join(process.cwd(), 'backend/src/suwi/evals')]) {
    const p = path.join(d, 'playbook.json');
    if (fs.existsSync(p)) return p;
  }
  throw new Error('suwi/evals/playbook.json not found');
}

/** A Playbook reply as plain lesson text: buttons ("[Show my team]") out, one line. */
const plainReply = (s: string) => s.replace(/\[[^\]\n]*\]?/g, ' ').replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
const PLACEHOLDER = /[{<][a-z_ ]{2,30}[}>]/i;

/** Tasks that start with one of these read on after "I can't": "Delete a claim type" → "I can't delete a claim type". */
const VERBS = new Set(('add answer approve assign cancel change check close create decide delete download edit export file find generate get give hide hold import list make mark move nominate '
  + 'open pay put read record remind remove reopen reorder reply reset review send set show start take tick turn undo update upload wipe withdraw').split(' '));

/** "I can't … from here yet." for a case's task, however the task is worded. */
function cantDo(task: string): string {
  const t = task.trim().replace(/[.\s]+$/, '');
  const first = t.split(/[\s:,]/)[0].toLowerCase();
  if (VERBS.has(first)) return `I can't ${/^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t} from here yet.`;
  if (/^rule:/i.test(t)) return "I can't check this rule from here yet.";
  if (/^(who|which|what|what's|how|why|when|where|is|are|does)\b/i.test(t)) return "I can't answer that from here yet.";
  return "I can't do that from here yet.";
}

/** The dashboard pages (tabs) a case's work sits on: from its notes' API, then its hrNoTab page, then its tools. */
function tabsOf(c: Case): DashboardTab[] {
  const out: DashboardTab[] = [];
  const add = (tabs: readonly DashboardTab[] | null | undefined) => { for (const t of tabs ?? []) if (!out.includes(t)) out.push(t); };
  for (const m of (c.notes ?? '').matchAll(/\b(GET|POST|PUT|PATCH|DELETE)(?:\/[A-Z]+)*\s+(\/admin\/[^\s,;)]+)/g)) {
    add(tabsForRequest(m[1], m[2].replace(/\.$/, '').replace(/\?.*$/, '').replace(/:[A-Za-z]+/g, 'x')));
  }
  const page = typeof c.notAllowed?.hrNoTab === 'string' ? /have the (.+?) page/i.exec(c.notAllowed.hrNoTab)?.[1] : undefined;
  if (page) {
    const p = page.toLowerCase();
    add(DASHBOARD_TABS.filter((t) => TAB_LABEL[t].toLowerCase() === p || VIEWS.some((v) => v.view === t && v.title.toLowerCase() === p)));
  }
  for (const name of c.tools) {
    const t = toolByName(name);
    if (t && name !== 'dashboard_help') add(tabsForRequest(t.api.method, t.api.path));
  }
  return out;
}

/** "Do it in the dashboard" for a case Suwi can't do yet: the page it is done on, as the menu shows the way there. */
function helpReply(c: Case): { reply: string; query: string } {
  const view = tabsOf(c).map((t) => VIEWS.find((v) => v.view === t && !v.app)).find(Boolean);
  if (!view) return { reply: `${cantDo(c.task)} It's done in the dashboard: ask me where a page is and I'll point you to it.`, query: c.task };
  return { reply: `${cantDo(c.task)} It's done on ${view.path} in the dashboard.`, query: view.title };
}

const accessOf = (c: Case, tool?: string): LessonAccess => {
  const fromTool = accessOfTool(tool);
  return {
    manager: Boolean(c.notAllowed?.manager) || fromTool.manager,
    hrNoPayroll: Boolean(c.notAllowed?.hrNoPayroll) || fromTool.hrNoPayroll,
    hrNoTab: Boolean(c.notAllowed?.hrNoTab) || fromTool.hrNoTab,
  };
};

export function seedOf(c: Case, names: Set<string>, at: Date, forOrg = org!): Seed {
  const examples = [...new Set(c.examples.map((e) => maskQuestion(e, names).trim()).filter(Boolean))].slice(0, MAX_EXAMPLES);
  const base = {
    org: forOrg, status: 'draft' as const, source: 'playbook' as const, caseId: c.id,
    questionPattern: maskQuestion(c.task, names), examples, replyShape: 'One or two short lines.',
    missCount: 0, reasons: {}, missIds: [], createdAt: at, updatedAt: at,
  };
  if (c.status === 'never') {
    return { ...base, route: 'decline', reply: maskQuestion(plainReply(c.reply ?? ''), names) || "That's not something I do here.", notAllowed: accessOf(c) };
  }
  const ready = c.status === 'guides' && c.reply ? plainReply(c.reply) : '';
  const help = helpReply(c);
  const reply = ready && !PLACEHOLDER.test(ready) ? ready : help.reply;
  return { ...base, route: 'help', tool: 'dashboard_help', args: { query: maskQuestion(help.query, names) }, reply: maskQuestion(reply, names), notAllowed: accessOf(c, 'dashboard_help') };
}

async function main() {
  if (!org) { console.error('Give the company: --org sowaka'); process.exit(2); }
  if (org !== SAFE_ORG && !flag('allow-org')) { console.error(`Refusing to seed ${org}: only ${SAFE_ORG} unless --allow-org is passed.`); process.exit(2); }

  let cases = (JSON.parse(fs.readFileSync(playbookPath(), 'utf8')) as { cases: Case[] }).cases
    .filter((c) => c.status === 'never' || c.status === 'guides' || c.status === 'not-yet');
  if (caseFilter?.length) cases = cases.filter((c) => caseFilter.includes(c.id));
  if (!cases.length) { console.log('No Playbook cases to seed.'); return; }

  await connectDb();
  const names = nameWordsOf((await users().find({ org } as never, { projection: { _id: 0, name: 1 } }).limit(20_000).toArray()).map((u) => String((u as { name?: string }).name ?? '')));
  const seeded = new Set((await lessonsCol().find({ org, caseId: { $in: cases.map((c) => c.id) } } as never, { projection: { caseId: 1 } }).toArray()).map((l) => (l as { caseId?: string }).caseId));
  const at = new Date();
  const fresh = cases.filter((c) => !seeded.has(c.id)).map((c) => seedOf(c, names, at));

  for (const l of fresh) {
    const no = Object.entries(l.notAllowed).filter(([, v]) => v).map(([k]) => k).join(', ') || 'none';
    console.log(`- ${l.caseId} [${l.route}] ${l.questionPattern}\n    reply: ${l.reply}${l.reply && PLACEHOLDER.test(l.reply) ? '  (has placeholders: edit before approving)' : ''}\n    not for: ${no}; ${l.examples.length} examples`);
  }
  const by = (r: string) => fresh.filter((l) => l.route === r).length;
  console.log(`\n${org}: ${cases.length} Playbook cases (never, guides, not-yet), ${seeded.size} already seeded, ${fresh.length} to add (${by('decline')} decline, ${by('help')} help).`);
  if (!write) { console.log('Dry run: nothing written. Add --write to insert them as drafts.'); return; }
  if (!fresh.length) return;
  const { insertedCount } = await lessonsCol().insertMany(fresh as SuwiLesson[]);
  console.log(`Inserted ${insertedCount} draft lessons in ${org}. Read them on Suwi › Lessons before approving.`);
}

if (require.main === module) main().then(() => closeDb()).then(() => process.exit(0)).catch(async (e) => { console.error(e); await closeDb().catch(() => undefined); process.exit(1); });
