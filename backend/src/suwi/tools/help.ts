// Where is it, and how does it work: answered only from content/help.ts, so
// Suwi never describes a page or a feature Sowaka doesn't have.
import { form16AppEnabled } from '../../services/employeePayroll.common';
import { defineTools, str } from '../tools';
import { APP_SCREENS, HelpEntry, HOW_TOS, NOT_SUPPORTED, VIEWS } from '../content/help';
import { form16HiddenText } from './payroll-common';

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** Words too common to point anywhere on their own. */
const COMMON = new Set(['where', 'what', 'when', 'which', 'change', 'does', 'work', 'with', 'from', 'that', 'this', 'there', 'have', 'into', 'more', 'about', 'their', 'details', 'page', 'list', 'type', 'types', 'request', 'requests', 'setting', 'settings', 'report', 'template', 'templates', 'post', 'posts', 'people', 'employee', 'employees', 'open', 'find', 'show']);

/** How well a question matches an entry: whole keyword hits count most, then single words. */
export function score(question: string, keywords: string[], title: string): number {
  const q = ` ${norm(question)} `;
  let n = 0;
  for (const k of [title, ...keywords]) {
    const kk = norm(k);
    if (!kk) continue;
    if (q.includes(` ${kk} `)) n += kk.includes(' ') ? 4 : 2;
    else for (const w of kk.split(' ')) if (w.length > 3 && !COMMON.has(w) && q.includes(` ${w} `)) n += 1;
  }
  return n;
}

/** A question about what employees do on their phones: the app's screens come first. */
const ABOUT_APP = /\b(app|mobile|phone|employees? (can|do|see|apply|submit|download|upload|punch|raise)|how do (employees|they|staff)|in the app)\b/i;

const shown = (e: HelpEntry) => ({ title: e.title, where: e.app ? 'employee app' : 'dashboard', path: e.path, what: e.what, ...(e.parts ? { parts: e.parts } : {}), ...(e.feature ? { onlyWhereSwitchedOn: e.feature } : {}), ...(e.app ? {} : { view: e.view }) });

defineTools({
  name: 'dashboard_help',
  area: 'settings',
  label: (i) => (i.view ? `Help for the ${String(i.view)} page` : `Where to find: "${str(i.question, 60)}"`),
  description: 'Where something is and how it works (never for numbers, amounts, counts or lists of people: those come from the data tools; never for payroll deadlines, due dates or late filing: payroll_term answers those): every dashboard page with its menu path (Section › Page › Tab) and what its tabs do, the employee app\'s screens (where employees punch, apply leave, claim, download payslips, choose a tax regime…), step-by-step how-tos (add a holiday, assign a shift, add an employee, import, run payroll, Form 16, reimbursement types, approvals, leave types and balances, correct a day, record an exit, salary, access, policies, tax proofs) and a list of what Sowaka does not do. Answer such questions ONLY from what this returns; if nothing matches, say Sowaka does not have it.',
  input_schema: { type: 'object', properties: { question: { type: 'string', description: 'What they asked, in their words' }, view: { type: 'string', description: 'A page key to describe, if known' } } },
  api: { method: 'GET', path: '/admin/employees' },
  async run(ctx, i) {
    const question = str(i.question, 300);
    const view = str(i.view, 40);
    const appFirst = ABOUT_APP.test(question);
    // The question decides the page; the page HR is on only breaks a tie (24 Nov: "how to assign a salary
    // template" asked on Employees linked to Employees). With no question, the page itself. An app screen
    // counts a little more when the question is about the app, a little less otherwise.
    const pages = [...VIEWS, ...APP_SCREENS].filter((v) => (view && v.view === view) || (question && score(question, v.keywords, v.title) > 0))
      .map((v) => ({ ...v, s: question ? score(question, v.keywords, v.title) + (view && v.view === view ? 0.5 : 0) + (v.app ? (appFirst ? 1.5 : -0.5) : 0) : view && v.view === view ? 99 : 0 }))
      .sort((a, b) => b.s - a.s).slice(0, 5);
    const howTos = HOW_TOS.filter((h) => question && score(question, h.keywords, h.title) > 0 || (view && h.view === view))
      .map((h) => ({ ...h, s: score(question, h.keywords, h.title) })).sort((a, b) => b.s - a.s).slice(0, 3)
      // A how-to that matches less than half as well as the best one is left out: the model answered "add the leave
      // policy" (15 Dec 2026, Maxima) from the policy-documents how-to (4) instead of the leave types one (10).
      .filter((h, _k, all) => !question || h.s * 2 >= all[0].s);
    const best = Math.max(pages[0]?.s ?? 0, howTos[0]?.s ?? 0);
    const unsupported = NOT_SUPPORTED.map((n) => ({ what: n.what, s: question ? score(question, n.keywords, '') : 0 })).filter((n) => n.s >= 2 && n.s * 2 >= best).sort((a, b) => b.s - a.s);
    // A question that is mainly about something Sowaka doesn't do gets that answer, not a loosely related page.
    const onlyUnsupported = unsupported.length > 0 && unsupported[0].s >= best;
    // The button opens a dashboard page: the best how-to's, else the best dashboard page (an app screen is no link).
    const firstPage = pages.find((p) => !p.app);
    const first = onlyUnsupported ? undefined : (howTos[0] && howTos[0].s >= (firstPage?.s ?? 0) ? howTos[0].view : firstPage?.view);
    // Form 16 hidden in the app at this company (companies.features.form16): no entry says employees can download it.
    const listsAll = (!pages.length && !howTos.length) || onlyUnsupported;
    const said = [...(onlyUnsupported ? [] : [...howTos.flatMap((h) => h.steps), ...pages.map((p) => p.what)]), ...unsupported.map((n) => n.what), ...(listsAll ? NOT_SUPPORTED.map((n) => n.what) : [])];
    const mentionsForm16 = said.some((t) => /download/i.test(t) && /Form 16/.test(t));
    const say = mentionsForm16 && !(await form16AppEnabled(ctx.org)) ? form16HiddenText : (t: string) => t;
    const firstEntry = first ? VIEWS.find((v) => v.view === first) : undefined;
    return {
      data: {
        pages: onlyUnsupported ? [] : pages.map((p) => { const out = shown(p); return { ...out, what: say(out.what) }; }),
        howTos: onlyUnsupported ? [] : howTos.map(({ key, title, view: key2, steps }) => ({ key, title, view: key2, steps: steps.map(say) })),
        notSupported: unsupported.length ? unsupported.map((n) => say(n.what)) : undefined,
        allNotSupported: listsAll ? NOT_SUPPORTED.map((n) => say(n.what)) : undefined,
        note: onlyUnsupported
          ? 'Sowaka does not do this (see notSupported). Say so plainly in one or two sentences; do not suggest a workaround inside Sowaka unless one is listed.'
          : pages.length || howTos.length
          ? 'Answer from these entries only. Give the way there exactly as `path` says (Section › Page › Tab); for the employee app say "employees do this in the app under …". A page marked onlyWhereSwitchedOn exists only where Sowaka has turned that on for the company: say so if it matters. Give the steps as listed. If you have a prepare_ tool that does this (for example prepare_assign_salary_template, prepare_add_holiday, prepare_decide_leave), end by offering to do it for them and say what you need (who, which template, the amount).'
          : 'Nothing in the dashboard or the app matches. Say plainly that Sowaka does not have this, and list anything close from allNotSupported.',
      },
      links: firstEntry ? [{ label: `Open ${firstEntry.title}`, view: firstEntry.view }] : [],
    };
  },
});
