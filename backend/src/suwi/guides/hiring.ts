import type { FeatureGuide } from './index';

export const hiring: FeatureGuide = {
  key: 'hiring',
  title: 'Hiring: openings, candidates and interviews',
  area: 'people',
  covers: 'job openings, candidates and applicants, the hiring funnel, ATS scores, shortlisting, tests, interviews and interview feedback, offers to candidates, the careers page and apply links, hiring settings and message templates',
  views: ['hiringfunnel', 'hiringopenings', 'hiringcandidates', 'hiringinterviews', 'hiringsetup'],
  apis: [/^\/admin\/hiring(\/|$)/],
  how: [
    'Hiring is switched on per company. When its data says it is not available, say Hiring is not switched on for this company.',
    'GET /admin/hiring returns openings (title, status open/hold/closed, seats, hiring manager, need = key skills, minx = least years, max = top CTC in lakh), candidates (op = opening id, stage new/short/test/iv/offer/hired/no, exp years, want = expected CTC in lakh, notice, city, sk = skills found, iv = interviews with feedback, test, offer) and settings.',
    'The ATS score (0 to 100) weighs key skills found, experience against the least asked, must-have answers, expected CTC against the budget and notice period, by the weights in settings.w; a missed must-have caps it at 49. Details a candidate did not give are left out.',
    'Never judge a candidate on gender, age, religion, caste or marital status; filter only on details that matter for the role.',
    'Messages to candidates are not sent by Sowaka: HR opens them in WhatsApp or email from the candidate\'s panel.',
  ],
  recipes: [
    { ask: 'how many applied, how is hiring going for a role, funnel', do: 'dashboard_api GET /admin/hiring, then count the role\'s candidates by stage.' },
  ],
};
