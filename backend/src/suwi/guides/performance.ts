import type { FeatureGuide } from './index';

export const performance: FeatureGuide = {
  key: 'performance',
  title: 'Performance and reviews',
  area: 'performance',
  covers: 'KPIs and KPI templates, review cycles, pending and finished reviews (people also say "feedback"), review scores and trends, writing a review, reminding managers, appraisals (increments, appraisal months, budgets by team)',
  views: ['kpi', 'kpitemplates', 'cycle', 'feedback', 'kpibulk', 'appraisals', 'appraisalmonths', 'feedback360setup', 'app:team_feedback', 'app:grow', 'app:grow_received', 'app:grow_give', 'app:grow_goals'],
  apis: [/^\/admin\/(kpi|feedback|feedback360|perf2|appraisals)(\/|$)/, /^\/manager\/feedback/],
  tools: ['prepare_review_cycle'],
  how: [
    '"Feedback" means a performance review.',
    'A team\'s performance means its review scores in one cycle: the average out of 5, the best and the weakest, how many were reviewed out of how many, and the change from the cycle before. "Last month" is the previous cycle. A team is a department, or everyone under a manager.',
    'A KPI template groups parameters with whole-number weights that add to 100.',
    'A change to KPIs or templates applies from the next review cycle at the earliest (kpi_setup shows the cycle in progress and the next one).',
    'Never judge a person\'s ability, character or potential; report scores and facts only.',
    '360 feedback (features.feedback360) is separate from the monthly review: people rate each other 1 to 5 per question in windows HR sets; the manager or HR picks who reviews whom for the next window; hidden groups show only an average once enough people reply. Goals are one per quarter, approved by the manager or sent back with suggested changes. HR sets it up under Setup › Performance › 360 feedback (GET /admin/feedback360/setup: groups, questions, windows, goal quarters; /windows/<YYYY-MM>/progress counts who was asked and who replied).',
    'Appraisals exist only where switched on. An appraisal cycle (GET /admin/appraisals/cycles, then /cycles/<id> such as 2027-04) has a company budget split by team, each team\'s method (bell, rate or manual), its head, status and each person\'s score, CTC, recommended and final increment %. Amounts are in paise. Appraisal months are GET /admin/appraisals/settings.',
  ],
  recipes: [
    { ask: 'how did a team do, summarise its performance, best and weakest, team performance', do: 'performance_summary for the department or manager (period for "last month"); answer from its figures in its answerShape. review_scores only ranks people.' },
    { ask: 'duplicate / copy a KPI template', do: 'kpi_setup to read its parameters and weights, then prepare_kpi_template with the new name and the same parameters and weights.' },
    { ask: 'who still has reviews pending', do: 'review_progress with onlyPending.' },
    { ask: 'put people on a KPI template', do: 'prepare_assign_kpi_template, or prepare_bulk_assign for many people at once.' },
  ],
};
