import type { FeatureGuide } from './index';

export const overtime: FeatureGuide = {
  key: 'overtime',
  title: 'Overtime',
  area: 'requests',
  covers: 'overtime requests and deciding them, overtime templates (what counts as overtime, comp-off or pay, who approves), who is eligible for overtime',
  views: ['overtime', 'overtimetemplates', 'app:overtime', 'app:team_requests'],
  apis: [/^\/admin\/overtime(-templates)?(\/|$)/, /^\/admin\/employees\/[^/]+\/overtime-eligibility(\/|$)/],
  how: [
    'Overtime rules live on overtime templates (Setup › Attendance): what counts as overtime, whether it becomes comp-off, pay or both, and who approves it.',
    'A template can count overtime from punches instead of the app: then the time worked past the shift is paid on its own and those people have no overtime form.',
    'Deciding several overtime requests is one card (prepare_decide_overtime).',
  ],
  recipes: [
    { ask: 'what are our overtime rules, or who is on which overtime template', do: 'dashboard_api GET /admin/overtime-templates for the templates and their rules, and GET /admin/overtime-templates/people for who is on each.' },
    { ask: 'which overtime requests are waiting', do: 'pending_requests with type overtime.' },
  ],
  apiNotes: { 'GET /admin/overtime': 'overtime requests across the company', 'GET /admin/overtime-templates': 'the overtime templates with their rules and approvers', 'GET /admin/overtime-templates/people': 'who is on each overtime template' },
};
