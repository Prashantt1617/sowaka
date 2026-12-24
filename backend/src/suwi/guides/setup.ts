import type { FeatureGuide } from './index';

export const setup: FeatureGuide = {
  key: 'setup',
  title: 'Setup, bulk assign and Suwi itself',
  area: 'settings',
  covers: 'the Setup page and the setup tracker, bulk assign (the same thing for many people at once), Suwi\'s own settings, activity, timings and lessons, where a page is or how something works',
  views: ['overview', 'setup', 'bulkassign', 'suwi', 'suwitimings', 'suwilessons', 'suwimemory', 'app:suwi'],
  apis: [/^\/admin\/setup-tracker(\/|$)/, /^(\/admin)?\/suwi(\/|$)/],
  tools: ['prepare_bulk_assign'],
  how: [
    'Setup is where a company\'s rules are kept: each rule has its own page, described in the guide of the feature it belongs to.',
    'Bulk assign gives many people the same shift, attendance source, reporting manager, department, KPI template, paid days template or salary template in one card (prepare_bulk_assign). People can be picked by names, department, location, designation, manager, the template they are on now, or an attached sheet.',
    'What Suwi may do in each area (Answer only, Suggest, Act after you confirm) is set by the company in Settings › Suwi.',
    'Where a page is and how a job is done: dashboard_help answers from Sowaka\'s own help, so it never describes a page that does not exist.',
  ],
  recipes: [
    { ask: 'the same change for two or more people', do: 'one prepare_bulk_assign call, never one call per person.' },
    { ask: 'what has Suwi been asked, or how fast is it', do: 'suwi_activity and suwi_timings.' },
  ],
};
