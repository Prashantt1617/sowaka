// What a term means: the best one to three explanation cards (content/payrollTerms.ts)
// for a question, each with where it lives in Sowaka and a button to that page. The
// cards carry no figures; for someone with payroll access the best payroll card also
// brings this company's own setting (payroll_term's), so a rate is never from memory.
import { form16AppEnabled } from '../../services/employeePayroll.common';
import { CARDS, CardTopic, ExplainCard, searchCards } from '../content/payrollTerms';
import { VIEWS } from '../content/help';
import { defineTools, str, SuwiContext, SuwiLink, teamScoped, toolAllowed, toolByName } from '../tools';
import { form16HiddenText } from './payroll-common';
import { companySetting } from './payroll-terms';

const TOPIC_LABEL: Record<CardTopic, string> = { pay: 'Pay', statutory: 'Statutory', tax: 'Income tax', lifecycle: 'Employee lifecycle', leave: 'Leave and holidays', attendance: 'Attendance', engagement: 'Engagement and wellness' };

/** The tool with this company's live figures, named only when this person may use it. */
function liveTool(ctx: SuwiContext, c: ExplainCard): string | undefined {
  const t = c.liveFrom ? toolByName(c.liveFrom) : undefined;
  return t && toolAllowed(ctx, t) ? t.name : undefined;
}

defineTools({
  name: 'explain',
  area: 'settings',
  label: (i) => `What "${str(i.term, 60) || 'that'}" means`,
  description: 'Plain-English explanation of an HR term or concept, with where it lives in Sowaka (the page and menu path) and which lookup has the live figures: payroll (CTC, gross, net, LOP, paid days, arrears, revisions, FBP, reimbursements, overtime, held pay), statutory (PF, EPS, UAN, ESI, PT, LWF, bonus, gratuity, minimum wage, filings), income tax (TDS, regimes, standard deduction, rebate, 80C, 80D, home loan, NPS, HRA exemption, declarations, proofs, Form 16, PAN/TAN), lifecycle (offer, pre-boarding, onboarding, probation, confirmation, notice, resignation, clearance, exit interview, final settlement, letters), leave and holidays (leave types, credits, carry forward, encashment, comp off, Holiday Bank, week offs, half days, LWP), attendance (lates, grace, early exits, missed punch, regularisation, out of location, geofence, face check) and engagement (Connect posts, polls, recognition, contests, games, points, Care, counselling, policies, tickets). Use for "what is X", "what does X mean", "how does X work". The cards hold no rates or limits: for a number use the lookup named in liveFrom (payroll_term for payroll settings).',
  input_schema: { type: 'object', properties: { term: { type: 'string', description: 'The term or the question, e.g. "what is comp off", "gratuity"' } }, required: ['term'] },
  api: { method: 'GET', path: '/admin/employees' },
  async run(ctx, i) {
    const term = str(i.term, 200);
    const cards = searchCards(term, 3);
    if (!cards.length) {
      return {
        data: {
          found: false,
          note: 'No explanation card matches. Say so plainly; do not explain it from memory. Offer the nearest topics below if one fits.',
          topics: Object.fromEntries((Object.keys(TOPIC_LABEL) as CardTopic[]).map((t) => [TOPIC_LABEL[t], CARDS.filter((c) => c.topic === t).map((c) => c.title)])),
        },
      };
    }
    // The best payroll card's real setting, for someone allowed to see payroll settings (never a manager's team view).
    const best = cards[0];
    const payrollTerm = toolByName('payroll_term');
    const withSetting = best.setting && ctx.payroll && !teamScoped(ctx.user) && payrollTerm && toolAllowed(ctx, payrollTerm);
    const own = withSetting ? await companySetting(ctx, best.key).catch(() => null) : null;
    // Form 16 hidden in the app here: no card may promise employees a download.
    const hidden = cards.some((c) => /download/i.test(c.inSowaka) && /Form 16/.test(c.inSowaka)) && !(await form16AppEnabled(ctx.org));
    const say = (t: string) => (hidden ? form16HiddenText(t) : t);
    const links: SuwiLink[] = [];
    for (const c of cards) {
      const page = VIEWS.find((v) => v.view === c.view);
      if (page && !links.some((l) => l.view === page.view)) links.push({ label: `Open ${page.title}`, view: page.view });
    }
    if (own) for (const l of own.links) if (!links.some((x) => x.view === l.view)) links.push(l);
    return {
      data: {
        found: true,
        cards: cards.map((c, k) => ({
          title: c.title, topic: TOPIC_LABEL[c.topic], explanation: c.explain, inSowaka: say(c.inSowaka),
          ...(c.example ? { example: c.example } : {}),
          ...(liveTool(ctx, c) ? { liveFrom: liveTool(ctx, c) } : {}),
          ...(k === 0 && own ? { thisCompany: own.setting } : {}),
        })),
        note: `Explain from the first card in two to four plain sentences, then say where it lives in Sowaka (inSowaka). Use the others only if the question is about them too. Never add a rate, limit, slab, date or amount that is not in the data: ${own ? 'this company\'s own figures are under thisCompany' : 'for a number, say which page holds it (inSowaka)'}${cards.some((c) => c.example) ? '; an example is made-up numbers, say so if you use it' : ''}.`,
      },
      links: links.slice(0, 3),
    };
  },
});
