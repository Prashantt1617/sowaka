import type { FeatureGuide } from './index';

export const performance: FeatureGuide = {
  key: 'performance',
  title: 'Performance and reviews',
  area: 'performance',
  covers: 'KPIs and KPI templates, review cycles, pending and finished reviews (people also say "feedback"), review scores and trends, writing a review, reminding managers',
  views: ['kpi', 'kpitemplates', 'cycle', 'feedback', 'kpibulk', 'app:team_feedback', 'app:grow'],
  apis: [/^\/admin\/(kpi|feedback|perf2)(\/|$)/, /^\/manager\/feedback/],
  tools: ['prepare_review_cycle'],
  how: [
    '"Feedback" means a performance review.',
    'A KPI template groups parameters with whole-number weights that add to 100.',
    'A change to KPIs or templates applies from the next review cycle at the earliest (kpi_setup shows the cycle in progress and the next one).',
    'Never judge a person\'s ability, character or potential; report scores and facts only.',
  ],
  recipes: [
    { ask: 'duplicate / copy a KPI template', do: 'kpi_setup to read its parameters and weights, then prepare_kpi_template with the new name and the same parameters and weights.' },
    { ask: 'who still has reviews pending', do: 'review_progress with onlyPending.' },
    { ask: 'put people on a KPI template', do: 'prepare_assign_kpi_template, or prepare_bulk_assign for many people at once.' },
  ],
};
