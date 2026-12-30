import type { FeatureGuide } from './index';

export const attendance: FeatureGuide = {
  key: 'attendance',
  title: 'Attendance',
  area: 'attendance',
  covers: 'punches and the punch log, who is present, late, absent, on half day or not in yet, a person\'s calendar and day marks, marking or correcting a day, attendance corrections, out-of-location check-ins, offices and geofences, Face check, the attendance report',
  views: ['companycalendar', 'attendancebylocation', 'attendanceregister', 'punchlog', 'attendance', 'oolcheckins', 'attendancereport', 'faceid', 'offices', 'app:punch', 'app:attendance', 'app:correction', 'app:team_requests'],
  apis: [/^\/admin\/employees\/[^/]+\/calendar(\/|$)/, /^\/admin\/(punch-log|regularizations|out-of-location|offices|face-id)(\/|$)/, /^\/admin\/reports(\/|$)/],
  tools: ['pending_requests', 'request_history'],
  how: [
    'A day\'s mark (Present, Half Day, Absent, late, early) is worked out from the punches each time it is read, by the rules of the shift template the person was on that day. Nothing stores it.',
    'The one exception is a mark HR sets by hand (prepare_correct_day, prepare_bulk_mark_day): it outranks the worked-out mark until HR clears it (prepare_clear_day_mark).',
    'A day loaded from the company\'s own attendance register shows the register\'s mark (P, A, HD, W/O, C/OFF, OD, WFH, L, ML, H) on the person\'s Calendar and on Time office › Attendance register.',
    'A plant\'s name on Attendance by location, Headcount today, the costing pages and a profile opens that plant\'s attendance register.',
    'The rules themselves (grace, half-day hours, week offs) are on shift templates: the shifts guide. How marks become loss of pay is on paid days templates: the payroll guide.',
    'Today\'s numbers change as people punch; say the date and that it is as of now.',
    'Approved leave shows in attendance for days that are over; who is (or will be) on leave over any dates, future ones too, is leave_on_dates.',
    'A correction asks for a day type; where the company has features.correctionTimes on, it may also carry the punch-in and punch-out times worked, and approving it writes those times to the day. How far back a correction may go is the shift template\'s window.',
    'A punch is filed under the day that runs 05:30 to 05:30 India time, so a punch out after midnight belongs to the day before.',
  ],
  recipes: [
    { ask: 'mark many people for a day, picked by what their day was on another date', do: 'one prepare_bulk_mark_day call (it can pick everyone who was present, absent or late on another date).' },
    { ask: 'the same mark for one person over several days', do: 'one prepare_bulk_mark_day call with date and to.' },
    { ask: 'who missed punches, was late, left early or was absent over some dates', do: 'attendance_summary with its status set to that one thing; show its table with only Who, Department and that column.' },
    { ask: 'why is a person marked absent, late or half day on a date', do: 'person_attendance for that date, then explain_shift_template with the person and their punch times; punch_attempts shows punches that failed.' },
    { ask: 'approve or decline corrections or out-of-location check-ins', do: 'pending_requests for the ids, then ONE prepare_decide_correction (checkins true for check-ins) for all of them.' },
  ],
  apiNotes: {
    'GET /admin/regularizations': 'attendance correction requests across the company',
    'GET /admin/out-of-location': 'punches taken away from every office (out-of-location check-ins)',
    'GET /admin/reports/attendance': 'attendance for a date range, graded per employee against their own shift template',
    'GET /admin/face-id': 'the company\'s Face check switches and who has set it up',
  },
};
