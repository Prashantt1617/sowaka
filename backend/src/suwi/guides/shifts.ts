import type { FeatureGuide } from './index';

export const shifts: FeatureGuide = {
  key: 'shifts',
  title: 'Shifts and shift templates',
  area: 'attendance',
  covers: 'shift templates and their rules (timings, grace, late and half-day rules, week offs, punch format, office and radius), who is on which shift, assigning or moving people between shifts, copying or renaming a template, roster and shift swaps',
  views: ['shifttypes', 'roster', 'shiftswaps', 'shiftbulk'],
  apis: [/^\/admin\/(shifts|shift-policy)(\/|$)/, /^\/manager\/shift-policy(\/|$)/],
  how: [
    'Every attendance rule lives on a shift template: timings, grace, late and early marks, half-day and absent rules, week offs, punch format and mode, office and radius, who approves leave and corrections, and the leave types.',
    'A company has exactly one Default template. Anyone not assigned to a template follows the Default, so the Default\'s people are its followers, not only the people assigned to it.',
    'A new assignment starts tomorrow, never today.',
    'A change to a template cannot be scheduled: it takes effect when HR confirms it, for earlier days too. When HR asks for it from a later date ("from next month", "from Monday"), do not prepare it as if it were dated: say in one line that it would apply as soon as it is confirmed, and ask with ask_user whether to change it now or leave it.',
    'Changing a template in place also changes how earlier days of the people on it are graded. When people are on the template, say so in a few words; when nobody is on it, leave it out.',
    'A Default template that people follow cannot be deleted; another template must be made the Default first.',
    'Times said without am or pm ("10 to 7", "9 se 6") are a day shift: 10:00–19:00, 09:00–18:00. A shift that ends before it starts runs overnight; read it that way only when they say night or give 24-hour times like 21:00–06:00.',
    'A template can hold more shift timings (a day and a night shift, or one location\'s own hours): each day is graded on the timing that starts nearest the punch-in. A timing that names locations is only for people there.',
  ],
  recipes: [
    { ask: 'duplicate / copy / clone a shift template', do: 'prepare_create_shift_template with copyFrom = the existing template\'s name and name = the new one (ask the new name if it was not given). Changes asked for on top of the copy go in the same call.' },
    { ask: 'move people from one template to another ("the 4 people on Night to General")', do: 'one prepare_bulk_assign call with fromTemplate = the template they are on now and the template they move to; never one call per person. When HR gives a number ("the two people", "those 4"), pass it as count: if the template holds a different number the tool says so, and you ask which ones.' },
    { ask: 'which shift is a person on, or what are their timings', do: 'person_policy_summary for that person.' },
    { ask: 'what would happen if someone punches in at 10:12', do: 'explain_shift_template with the template (or the person) and punchIn / punchOut.' },
    { ask: 'compare two templates, or a setting no tool shows', do: 'dashboard_api GET /admin/shifts returns every template with all of its settings; read both and compare.' },
  ],
  apiNotes: { 'GET /admin/shifts': 'every shift template with all of its settings', 'GET /admin/shift-policy': 'the company\'s Default attendance rules' },
};
