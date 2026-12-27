import type { FeatureGuide } from './index';

export const leave: FeatureGuide = {
  key: 'leave',
  title: 'Leave and holidays',
  area: 'requests',
  covers: 'leave requests and approving, declining or cancelling them, leave balances and a person\'s yearly total, leave types and their rules (monthly rate, carry forward, encashment, who can apply), holidays and the Holiday Bank',
  views: ['leave', 'leavebalances', 'holidaybank', 'app:leave', 'app:apply_leave', 'app:cancel_leave', 'app:team_requests'],
  apis: [/^\/admin\/(leaves|leave-balances)(\/|$)/, /^\/admin\/employees\/[^/]+\/leave-balance(\/|$)/, /^\/holidays(\/|$)/],
  tools: ['leave_on_dates', 'leave_type_settings', 'prepare_leave_type_change'],
  how: [
    'Leave types live on the shift templates (Shifts › Shift templates › Leaves): each template has its own leave types and rates, so the leave rules can differ between templates. A change names the templates it is for, or all of them.',
    'A leave type can be earned by days present (Leave by days present): each month that is over gives the step its days present reach, for the locations named or everyone on the template; nothing is credited for the month still running.',
    'A holiday for everyone, or for a location, is a Holiday Bank entry (prepare_add_holiday), never day marks.',
    'One person\'s yearly total for a leave type is prepare_set_leave_total.',
    'Approving or declining several requests is ONE card (prepare_decide_leave), with the ids from pending_requests or picked by name, age or all.',
  ],
  recipes: [
    { ask: 'give one template the same leave type another template has', do: 'leave_type_settings for the template that has it, then prepare_leave_type_change (action add) for the other template with the same values.' },
    { ask: 'who is on leave today, tomorrow, next week, over the holidays or any dates to come', do: 'leave_on_dates for those dates (approved and pending, with the busiest days); for dates that are over, attendance_summary also has absences.' },
    { ask: 'approve everything waiting more than N days', do: 'one prepare_decide_leave call with olderThanDays.' },
    { ask: 'copy this year\'s holidays, or list them', do: 'holiday_bank to read them; each new holiday is a prepare_add_holiday.' },
  ],
  apiNotes: { 'GET /admin/leaves': 'leave requests across the company', 'GET /admin/leave-balances': 'every person\'s balance per leave type' },
};
