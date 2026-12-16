import type { FeatureGuide } from './index';

export const placements: FeatureGuide = {
  key: 'placements',
  title: 'Placements',
  area: 'people',
  covers: 'placements for staffing companies: open roles, clients, candidates and fees',
  views: ['placements', 'placementclients', 'placementcustomers'],
  apis: [/^\/admin\/placements(\/|$)/],
  how: [
    'Placements exists only for companies that have it switched on. When its data says it is not available, say the feature is not switched on for this company.',
  ],
  recipes: [
    { ask: 'how are placements going', do: 'placements_summary.' },
  ],
};
