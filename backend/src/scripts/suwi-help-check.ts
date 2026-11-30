/**
 * Suwi's "where is everything" map and explanation cards, checked against the dashboard
 * itself. Fails when:
 *  - a view key in hr-admin-web/src/dashboard/theme.ts TITLES has no help entry in
 *    suwi/content/help.ts VIEWS, or VIEWS has a key TITLES doesn't (a page renamed or removed);
 *  - a how-to, a card or an app screen points at a page that doesn't exist, or a card's
 *    liveFrom names a tool Suwi doesn't have;
 *  - a card's explanation carries a figure (a rate, an amount, a date): those come from the
 *    company's settings, never from the card (payroll config single source);
 *  - common questions stop finding the right card or page.
 * No database, no model: run with `npm run suwi:help-check`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import '../suwi/registry';
import { APP_SCREENS, HOW_TOS, VIEWS } from '../suwi/content/help';
import { CARDS, findPayrollTerm, PAYROLL_TERMS, searchCards } from '../suwi/content/payrollTerms';
import { toolByName } from '../suwi/tools';
import { score } from '../suwi/tools/help';

let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (ok) console.log(`  ok  ${name}`);
  else { failed++; console.log(`  FAIL ${name}${detail === undefined ? '' : `\n       ${JSON.stringify(detail)}`}`); }
};

// The dashboard's own list of pages: the keys of TITLES in theme.ts.
const themePath = join(__dirname, '../../../hr-admin-web/src/dashboard/theme.ts');
const theme = readFileSync(themePath, 'utf8');
const block = /export const TITLES[^=]*=\s*\{([\s\S]*?)\n\};/.exec(theme)?.[1] ?? '';
const titles = new Set([...block.matchAll(/^\s*([a-z_0-9]+)\s*:/gm)].map((m) => m[1]));
check(`TITLES read from theme.ts (${titles.size} views)`, titles.size > 40, themePath);

console.log('help entries');
const keys = VIEWS.map((v) => v.view);
const helpKeys = new Set(keys);
check('every dashboard view has a help entry', [...titles].every((k) => helpKeys.has(k)), [...titles].filter((k) => !helpKeys.has(k)));
check('every help entry is a dashboard view', keys.every((k) => titles.has(k)), keys.filter((k) => !titles.has(k)));
check('no view has two entries', new Set(keys).size === keys.length, keys.filter((k, i) => keys.indexOf(k) !== i));
check('every entry has a path, what and keywords', VIEWS.every((v) => v.path.trim() && v.what.trim() && v.keywords.length), VIEWS.filter((v) => !v.path.trim() || !v.what.trim() || !v.keywords.length).map((v) => v.view));
check('every how-to opens a real page', HOW_TOS.every((h) => titles.has(h.view)), HOW_TOS.filter((h) => !titles.has(h.view)).map((h) => h.key));
check('app screens are marked app and keyed app:…', APP_SCREENS.every((a) => a.app === true && a.view.startsWith('app:') && !titles.has(a.view)), APP_SCREENS.filter((a) => !a.app || !a.view.startsWith('app:')).map((a) => a.view));
check('app screens have paths that start in the app', APP_SCREENS.every((a) => a.path.startsWith('App ›')), APP_SCREENS.filter((a) => !a.path.startsWith('App ›')).map((a) => a.view));

console.log('explanation cards');
const cardKeys = CARDS.map((c) => c.key);
check(`about 80 cards (${CARDS.length})`, CARDS.length >= 75, CARDS.length);
check('no card key twice', new Set(cardKeys).size === cardKeys.length, cardKeys.filter((k, i) => cardKeys.indexOf(k) !== i));
check('every card opens a real page', CARDS.every((c) => titles.has(c.view)), CARDS.filter((c) => !titles.has(c.view)).map((c) => `${c.key} → ${c.view}`));
check('every liveFrom is a Suwi tool', CARDS.every((c) => !c.liveFrom || toolByName(c.liveFrom)), CARDS.filter((c) => c.liveFrom && !toolByName(c.liveFrom)).map((c) => `${c.key} → ${c.liveFrom}`));
check('every card says where it lives in Sowaka', CARDS.every((c) => c.inSowaka.trim().length > 10), CARDS.filter((c) => c.inSowaka.trim().length <= 10).map((c) => c.key));
// Figures never come from a card: no %, ₹, lakh or crore, no number of three or more digits,
// no day-and-month date in an explanation or in where it lives. Examples are made-up arithmetic, labelled.
const FIGURE = /%|₹|\blakh\b|\bcrore\b|\b\d{3,}\b|\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\b/i;
const withFigure = CARDS.filter((c) => FIGURE.test(c.explain)).map((c) => `${c.key}: ${FIGURE.exec(c.explain)?.[0]}`);
check('no explanation carries a rate, amount or date', withFigure.length === 0, withFigure);
const placeFigure = CARDS.filter((c) => /%|₹|\blakh\b/.test(c.inSowaka)).map((c) => c.key);
check('no "in Sowaka" line carries a rate or amount', placeFigure.length === 0, placeFigure);
check('every example says its numbers are made up', CARDS.every((c) => !c.example || /^Made-up numbers:/.test(c.example)), CARDS.filter((c) => c.example && !/^Made-up numbers:/.test(c.example)).map((c) => c.key));
// payroll_term reads a company setting for each of these (tools/payroll-terms.ts companySetting).
const SETTING_KEYS = ['lop', 'ctc', 'basic', 'hra', 'gratuity', 'meal_card', 'fbp', 'pf', 'esi', 'pt', 'lwf', 'tds', 'bonus', 'reimbursement', 'arrears', 'overtime', 'form16', 'fnf'];
check('payroll_term still covers its 18 terms', SETTING_KEYS.every((k) => PAYROLL_TERMS.some((c) => c.key === k)) && PAYROLL_TERMS.length === SETTING_KEYS.length, PAYROLL_TERMS.map((c) => c.key));

console.log('finding the right card');
const CARD_CASES: [string, string][] = [
  ['what is LOP', 'lop'], ['loss of pay', 'lop'], ['comp off', 'comp_off'], ['what is a comp-off', 'comp_off'], ['PF ceiling', 'pf'],
  ['full and final settlement', 'fnf'], ['what is gratuity', 'gratuity'], ['how does grace time work', 'late_mark'], ['80C', 'sec80c'],
  ['old vs new regime', 'tax_regime'], ['what is carry forward', 'carry_forward'], ['leave encashment', 'encashment'], ['regularisation', 'regularisation'],
  ['what is probation', 'probation'], ['notice period', 'notice_period'], ['explain CTC', 'ctc'], ['take home', 'ctc'], ['what are arrears', 'arrears'],
  ['what is a poll', 'polls'], ['kudos', 'recognition'], ['Form 16', 'form16'], ['professional tax', 'pt'], ['HRA exemption', 'hra'], ['what is UAN', 'uan'],
  ['leave without pay', 'lwp'], ['missed punch', 'missed_punch'], ['week off', 'week_off'], ['holiday bank', 'holiday_bank'], ['what is ESI', 'esi'],
  ['what is clearance', 'clearance'], ['relieving letter', 'relieving_letter'], ['investment proofs', 'investment_proofs'], ['FBP', 'fbp'],
];
for (const [q, want] of CARD_CASES) {
  const got = searchCards(q, 3).map((c) => c.key);
  check(`"${q}" → ${want}`, got[0] === want, got);
}
check('nonsense finds no card', searchCards('purple elephant banana', 3).length === 0, searchCards('purple elephant banana', 3).map((c) => c.key));
check('payroll_term still finds "PF ceiling"', findPayrollTerm('PF ceiling')?.key === 'pf');
check('payroll_term ignores a leave term', findPayrollTerm('comp off') === undefined, findPayrollTerm('comp off')?.key);

console.log('finding the right page');
const best = (q: string) => [...VIEWS, ...APP_SCREENS].map((v) => ({ v: v.view, s: score(q, v.keywords, v.title) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 3).map((x) => x.v);
const PAGE_CASES: [string, string][] = [
  ['where do I add a holiday', 'holidaybank'], ['where are pt slabs', 'statutorycomponents'], ['where is the salary register', 'payrollreports'],
  ['where do I see leave balances', 'leavebalances'], ['how do employees apply leave', 'app:apply_leave'], ['where is the punch log', 'punchlog'],
  ['where do employees download payslips', 'app:payslips'], ['where are investment proofs', 'investmentproofs'], ['where is the final settlement', 'exits'],
  ['company calendar', 'companycalendar'],
];
for (const [q, want] of PAGE_CASES) {
  const got = best(q);
  check(`"${q}" → ${want}`, got.includes(want), got);
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
