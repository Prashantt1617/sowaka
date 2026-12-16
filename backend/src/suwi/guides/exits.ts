import type { FeatureGuide } from './index';

export const exits: FeatureGuide = {
  key: 'exits',
  title: 'Exits and offboarding',
  area: 'people',
  covers: 'resignations and exits, last working day and notice, clearance and handover, exit interviews, final settlement, offboarding tasks, exit settings and exit insights',
  views: ['exits', 'exit', 'offboarding', 'exit_insights', 'exitsettings', 'app:offboarding'],
  apis: [/^\/admin\/(exits|exit-settings)(\/|$)/, /^\/admin\/employees\/[^/]+\/exit(\/|$)/, /^\/admin\/lifecycle\/(offboarding|exit-insights|resignations)(\/|$)/],
  how: [
    'An exit is recorded on the person (last working day, reason, notice) and then moves through clearance, handover, the exit interview and the final settlement.',
    'Final settlement and holding salary move pay: where pay changes are switched off for Suwi, say so in one line and give the page.',
    'Someone who has left is no longer on the active roll; their exit record and closed journey still show what happened.',
  ],
  recipes: [
    { ask: 'who is leaving, or which exits are open', do: 'lifecycle_offboarding_board, or dashboard_api GET /admin/exits for every exit record.' },
    { ask: 'what is left before a person\'s exit is complete', do: 'exit_detail for the person: clearance, handover and settlement show what is pending.' },
    { ask: 'undo an exit that was recorded by mistake', do: 'prepare_withdraw_exit.' },
  ],
  apiNotes: { 'GET /admin/exits': 'every exit record in the company', 'GET /admin/exit-settings': 'the company\'s exit rules (notice, clearance, settlement)' },
};
