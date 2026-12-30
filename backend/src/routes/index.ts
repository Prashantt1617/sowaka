import { Router } from 'express';
import { perf2Router } from './perf2.routes';
import { erpRouter } from './erp.routes';
import { appraisalsRouter } from './appraisals.routes';
import { feedback360AdminRouter } from './feedback360Admin.routes';
import { applicantsAdminRouter, applyPublicRouter } from './applicants.routes';
import { careersPublicRouter, hiringAdminRouter } from './hiring.routes';
import { adminRouter } from './admin.routes';
import { authRouter } from './auth.routes';
import { healthRouter } from './health.routes';
import { holidayRouter } from './holiday.routes';
import { leaveRouter } from './leave.routes';
import { connectRouter } from './connect.routes';
import { reportingRouter } from './reporting.routes';
import { managerRouter } from './manager.routes';
import { overtimeRouter } from './overtime.routes';
import { reimbursementRouter } from './reimbursement.routes';
import { notificationRouter } from './notification.routes';
import { attendanceRouter } from './attendance.routes';
import { devicePunchRouter } from './device-punch.routes';
import { integrationRouter } from './integration.routes';
import { faceRouter } from './face.routes';
import { mediaRouter } from './media.routes';
import { facesRouter } from './faces.routes';
import { payrollRouter } from './payroll.routes';
import { payslipRouter } from './payslip.routes';
import { employeePayrollRouter } from './employee-payroll.routes';
import { kpiRouter } from './kpi.routes';
import { relayRouter } from './relay.routes';
import { relayPlayerRouter } from './relay-player.routes';
import { talkRouter } from './talk.routes';
import { gardenRouter } from './garden.routes';
import { helpRouter } from './help.routes';
import { careRouter } from './care.routes';
import { profileRouter } from './profile.routes';
import { supportAdminRouter, supportRouter } from './support.routes';
import { placementsAdminRouter, placementsRouter } from './placements.routes';
import { gameProgressRouter, gameTimeRouter, gamesRouter, playRouter, pokerWebRouter, squadWebRouter } from './game-catalog.routes';
import { cupRouter } from './cup.routes';
import { cupAdminRouter } from './cup-admin.routes';
import { cupTvPublicRouter } from './cup-tv-public.routes';
import { engagementUsageRouter } from './engagement-usage.routes';
import { engagementFeedRouter } from './engagement-feed.routes';
import { engagementPlanRouter, engagementContestsRouter } from './engagement-plan.routes';
import { engagementGamesRouter } from './engagement-games.routes';
import { santaAdminRouter, santaPageRouter } from './secret-santa.routes';
import { teamSignupRouter } from './team-signup.routes';
import { policiesRouter } from './policy-document.routes';
import { appPagesRouter } from './app-page.routes';
import { appUpdateRouter } from './app-update.routes';
import { lifecycleOfferRouter } from './lifecycle-offer.routes';
import { portalRouter } from './portal.routes';
import { lifecycleAdminRouter } from './lifecycle-admin.routes';
import { lifecycleAppRouter } from './lifecycle-app.routes';
import { employeeDetailsRouter } from './employee-details.routes';
import { growRouter } from './grow.routes';
import { suwiRouter } from '../suwi/routes';
import { suwiPeopleRouter } from '../suwi/routes.people';
import { suwiNoticesRouter } from '../suwi/routes.notices';
import { forgetEngagement } from '../services/engagement-cache';
import { lifecycleOffboardingAdminRouter, lifecycleOffboardingRouter } from './lifecycle-offboarding.routes';
import { notificationLookRouter } from './notification-look.routes';
import { whatsappRouter } from './whatsapp.routes';

import { forgetReadsOnWrite } from '../services/lifecycle/readCache';

export const router = Router();
// Every write drops the kept lifecycle boards and Suwi notices before it answers (lifecycle/readCache.ts).
router.use(forgetReadsOnWrite);

router.use('/auth', authRouter);
// A company's own server reading its data with an integration key (no sign-in, read-only).
router.use('/integrations', integrationRouter);
// Suwi, the HR assistant: dashboard users only; each tool checks the asker's tabs.
router.use('/suwi', suwiRouter);
router.use('/suwi', suwiPeopleRouter);
router.use('/suwi', suwiNoticesRouter);
router.use('/health', healthRouter);
router.use('/holidays', holidayRouter);
// Engagement answers are remembered for minutes; whatever HR changes on the
// dashboard (a plan date, a tournament, a game) shows on the next read.
router.use('/admin', (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
    res.on('finish', () => {
      const org = req.auth?.user?.org;
      if (org && res.statusCode < 400) forgetEngagement(org, 'plan', 'contests', 'games');
    });
  }
  next();
});
// Before `/admin`: the Support desk is gated by a Support role, not by a
// dashboard tab, and has its own auth chain.
router.use('/admin/support', supportAdminRouter);
router.use('/admin/engagement/usage', engagementUsageRouter);
router.use('/admin/engagement/feed', engagementFeedRouter);
router.use('/admin/engagement/plan', engagementPlanRouter);
router.use('/admin/engagement/contests', engagementContestsRouter);
// Secret Santa's card on the Games page (features.secretSanta), ahead of the Games routes' `/:key`.
router.use('/admin/engagement/games/santa', santaAdminRouter);
router.use('/admin/engagement/games', engagementGamesRouter);
// Employee lifecycle: offers, documents and letters (each route guards itself; others fall through).
router.use('/admin/lifecycle', lifecycleOfferRouter);
// Employee lifecycle › Offboarding (features.lifecycle): the board, Start an exit, the settlement email, Exit insights.
// Setup › Notification sounds and pictures: dashboard admins only, ahead of /admin's own chain.
router.use('/admin/notification-look', notificationLookRouter);
router.use('/admin/lifecycle', lifecycleOffboardingAdminRouter);
// Employee lifecycle (docs/lifecycle/CONTRACT.md): its own auth chain and the features.lifecycle switch.
router.use('/admin/lifecycle', lifecycleAdminRouter);
router.use('/admin', adminRouter);
router.use('/leaves', leaveRouter);
router.use('/payslips', payslipRouter);
// The app's Payroll screens (home, missing punches, split, declaration, proofs).
router.use('/payroll', employeePayrollRouter);
// Mounted before the authenticated Connect router: image requests can't carry
// a bearer token, so media is served by unguessable key instead.
router.use('/media', mediaRouter);
// Older accounts' inline photos, by signed address (services/face-photos).
router.use('/faces', facesRouter);
router.use('/connect', connectRouter);
router.use('/manager', managerRouter);
router.use('/overtime', overtimeRouter);
router.use('/reimbursements', reimbursementRouter);
router.use('/notifications', notificationRouter);
// A company's attendance machine, sent by its own computer with a device key (no sign-in): before the signed-in routes.
router.use('/attendance/punch/device', devicePunchRouter);
router.use('/attendance', attendanceRouter);
// Face ID: set up once, checked before a geotagged punch-in.
router.use('/face', faceRouter);
router.use('/admin/reporting', reportingRouter);
router.use('/admin/payroll', payrollRouter);
router.use('/admin/kpi', kpiRouter);
// The new Performance pages: only a company with features.performanceV2.
router.use('/admin/perf2', perf2Router);
// Sowaka ERP (sales, purchases, stock, production, accounts): only a company with features.erp.
router.use('/admin/erp', erpRouter);
// Appraisals (appraisal months, budgets, recommendations, review, release): only a company with features.appraisals.
router.use('/admin/appraisals', appraisalsRouter);
// 360 feedback set-up (groups, questions, windows, goal quarters): only a company with features.feedback360.
router.use('/admin/feedback360', feedback360AdminRouter);
// Applied candidates: only a company with features.appliedCandidates. The form's own routes need no sign-in.
router.use('/admin/applicants', applicantsAdminRouter);
router.use('/apply', applyPublicRouter);
// Hiring: only a company with features.hiring. The careers page, apply forms, interview and test pages need no sign-in.
router.use('/admin/hiring', hiringAdminRouter);
router.use('/careers', careersPublicRouter);
// Meta's WhatsApp webhook: public, checked by Meta's signature (whatsapp.routes.ts).
router.use('/whatsapp', whatsappRouter);
router.use('/admin/relay', relayRouter);
// The Diwali Cup on the office TV, and HR's void (see cup-bets.service).
router.use('/admin/cup', cupAdminRouter);
// Placements, for a placement agency: only a company with features.placements.
router.use('/admin/placements', placementsAdminRouter);
router.use('/relay', relayPlayerRouter);
router.use('/talk', talkRouter);
router.use('/garden', gardenRouter);
// Meow's level, by the page's own ticket (no session), ahead of the session-only Games routes.
router.use('/games/progress', gameProgressRouter);
router.use('/games/time', gameTimeRouter);
// The Games tab: which games a company has, their pages and their scores.
router.use('/games', gamesRouter);
router.use('/play', playRouter);
// Secret Squad opened in a phone browser (signs in by email code itself).
router.use('/squad', squadWebRouter);
// Speed Poker on an office screen (see pokerTvHandler).
router.use('/poker', pokerWebRouter);
// The Diwali Cup's page and its API, signed in by ticket (see cup.service).
// The tournament TV on a public link, read only (see cup-tv-public.service); ahead of the Cup's own `/cup/:eventId`.
router.use('/cup/tv', cupTvPublicRouter);
// The same at livetv.getsowaka.com/tv/<token> (its CloudFront sends `/tv/*` here).
router.use('/tv', cupTvPublicRouter);
router.use('/cup', cupRouter);
// Secret Santa's page API, signed in by the page's ticket (see secret-santa.routes).
router.use('/santa', santaPageRouter);
// Team sign-up's page API, signed in by the page's ticket (see team-signup.routes).
router.use('/teams', teamSignupRouter);
// Pages the app shows inside a tab (the Games home), when on for the company.
router.use('/app-pages', appPagesRouter);
// Whether the app must, or may, update: set per company by Sowaka.
router.use('/app', appUpdateRouter);
// Actions › View Policies: the company's own policy texts, when it has them.
router.use('/policies', policiesRouter);
router.use('/help', helpRouter);
router.use('/care', careRouter);
router.use('/profile', profileRouter);
router.use('/support', supportRouter);
router.use('/placements', placementsRouter);
// The pre-boarding portal: candidates, before they are employees (offer link, then a portal session).
router.use('/portal', portalRouter);
// Resigning, the Off-boarding page, the handover and the exit interview; the manager's resignations and leavers.
router.use('/lifecycle', lifecycleOffboardingRouter);
// The app's onboarding (joiner and manager); offboarding adds its own routes beside these.
router.use('/lifecycle', lifecycleAppRouter);
// Documents and details on the employee's own profile (features.employeeDetails).
router.use('/employee-details', employeeDetailsRouter);
router.use('/grow', growRouter);
