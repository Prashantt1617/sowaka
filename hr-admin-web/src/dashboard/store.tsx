// Central state + handlers for the HR dashboard. Data is loaded from the
// live manager-scoped API and mutated through it (approve/decline).
import type { SuwiReviewPrefill } from '../services/suwi';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { subtreeIds } from './linkFilters';
import type { LinkFilterState, LinkTeam } from './linkFilters';
import type { ReactNode } from 'react';
import type { View, ReqStatus, FeedbackStatus } from './theme';
import { viewFilters, viewHash } from './viewLink';
import { TITLES } from './theme';
import { emptyForm } from './seed';
import type { Correction, Emp, FbEmp, Feedback, FbMgr, Leave, OtChoice, Overtime, Reimb, UserForm } from './seed';
import {
  adaptCorrection, adaptEmployees, adaptFeedbackList, adaptLeave, adaptOvertime, adaptReimb, otCompensationOf,
} from './adapters';
import {
  decideLeave,
  decideLeaveCancellation, adminCancelLeave,
  decideOvertime,
  decideRegularization,
  decideReimb,
  createEmployee,
  getAllEmployees,
  getAllFeedback,
  getLeaveInbox,
  getOvertimeInbox,
  getRegularizationInbox,
  getReimbInbox,
} from '../services/hrms';
import type { EmployeeDTO, FeedbackDTO } from '../services/hrms';
import { getKpiCycle } from '../services/kpi';
import type { KpiCycleDTO } from '../services/kpi';
import { ApiError } from '../services/http';
import { useAuth } from './auth/AuthContext';
import { useRequestsLive } from './live';
import type { LoadState } from './ui';
import { combineLoad } from './useLoad';
import { inboxAccess, isTeamScope } from './access';
import { mayLeavePage } from './pageHead';

/** The shared lists the store loads, each with its own loading state. */
export type StoreList = 'leaves' | 'overtime' | 'claims' | 'corrections' | 'feedback' | 'employees' | 'cycle';
/** Where Bulk assign was opened from; `any` is the panel's own Bulk assign button. */
export type SuwiBulkArea = 'shifts' | 'performance' | 'payroll' | 'any';

type LeaveStatusFilter = ReqStatus | 'all';
/** The Leave page's tabs: a status, or the approved leaves with a cancellation request waiting. */
type LeaveTabFilter = LeaveStatusFilter | 'Cancellation';
type FbStatusFilter = FeedbackStatus | 'all';

export type Store = ReturnType<typeof useProvideStore>;

const first = (name: string) => name.split(' ')[0];

// A list behind a tab this person wasn't given comes back 403: it is simply
// empty for them, not a reason to fail the whole load (someone who only works
// the Support desk has none of these tabs).
function unlessForbidden<T>(p: Promise<T[]>): Promise<T[]> {
  return p.catch((e: unknown) => {
    if (e instanceof ApiError && e.status === 403) return [] as T[];
    throw e;
  });
}

function useProvideStore() {
  const { user, signOut } = useAuth();
  const managerName = user?.name ?? '';
  const currentUserId = user?.id ?? '';
  // HR may change a decision already made (features.hrChangesDecisions): someone who sees the whole company, not a manager's team-only dashboard.
  const canChangeDecisions = user?.features?.hrChangesDecisions === true && !isTeamScope(user);
  // Rule 8: a dashboard user cannot override a request they themselves submitted.
  const blockSelfOverride = (submitterId?: string): boolean => {
    if (submitterId && submitterId === currentUserId) {
      flash('You cannot override your own request');
      return true;
    }
    return false;
  };

  // A Tournament TV link (`?cup=<eventId>`, `?stream=1`) opens on the TV; a page's own link (`#employees`) on that page.
  const [view, setViewState] = useState<View>(() => {
    try {
      const q = new URLSearchParams(window.location.search);
      if (q.has('cup') || q.get('stream') === '1') return 'cuptv';
      return viewFromHash() ?? 'overview';
    } catch {
      return 'overview';
    }
  });
  // What the page is about, after its name in the address (`#preboarding/<journeyId>`); '' for none.
  const [viewParam, setViewParam] = useState<string>(() => (viewFromHash() === view ? paramFromHash() : ''));
  const viewRef = useRef(view);
  viewRef.current = view;
  const paramRef = useRef(viewParam);
  paramRef.current = viewParam;
  // Each page change is a step in the browser's history, so Back goes to the page you came from.
  const setViewRaw = useCallback((v: View, param = '') => {
    if (v !== viewRef.current || param !== paramRef.current) {
      try { window.history.pushState({ sowakaView: v, sowakaParam: param }, '', `${window.location.pathname}${window.location.search}#${viewHash(v, param)}`); } catch { /* history unavailable: the page still changes */ }
    }
    setViewState(v);
    setViewParam(param);
  }, []);
  useEffect(() => {
    try { window.history.replaceState({ sowakaView: viewRef.current, sowakaParam: paramRef.current }, '', `${window.location.pathname}${window.location.search}#${viewHash(viewRef.current, paramRef.current)}`); } catch { /* ignore */ }
    const onPop = (e: PopStateEvent) => {
      const fromState = e.state && typeof e.state.sowakaView === 'string' && e.state.sowakaView in TITLES;
      const v = (fromState ? e.state.sowakaView : viewFromHash()) as View | null;
      if (v) {
        setViewState(v);
        setViewParam(fromState ? (typeof e.state.sowakaParam === 'string' ? e.state.sowakaParam : '') : paramFromHash());
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const [toast, setToast] = useState('');
  // A failure reads as one: no green tick on "Could not save".
  const [toastTone, setToastTone] = useState<'ok' | 'error'>('ok');
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // leave
  const [leaves, setLeaves] = useState<Leave[]>([]);
  const [leaveSearch, setLeaveSearch] = useState('');
  // Leave requests and Attendance corrections open on what is waiting.
  const [leaveStatus, setLeaveStatus] = useState<LeaveTabFilter>('Pending');
  const [leaveType, setLeaveType] = useState('all');
  const [leaveSort, setLeaveSort] = useState('recent');
  const [leaveFrom, setLeaveFrom] = useState('');
  const [leaveTo, setLeaveTo] = useState('');
  const [drawerId, setDrawerId] = useState<string | null>(null);
  const [declineId, setDeclineId] = useState<string | null>(null);
  const [declineText, setDeclineText] = useState('');
  // leave override confirm modal (approve/decline + note); `cancellation` answers the employee's
  // request to cancel an approved leave rather than the leave itself.
  const [lvConfirm, setLvConfirm] = useState<{ id: string; action: 'approve' | 'decline' | 'cancel'; cancellation?: boolean } | null>(null);
  const [lvNote, setLvNote] = useState('');

  // feedback
  const [fbs, setFbs] = useState<Feedback[]>([]);
  const [fbSearch, setFbSearch] = useState('');
  const [fbStatus, setFbStatus] = useState<FbStatusFilter>('all');
  const [fbDrawerId, setFbDrawerId] = useState<string | null>(null);
  const [fbMgrs, setFbMgrs] = useState<FbMgr[]>([]);
  const [fbFrom, setFbFrom] = useState('');
  const [fbTo, setFbTo] = useState('');
  // Roster-wide review state: the employee cards below the manager rollup.
  const [fbEmps, setFbEmps] = useState<FbEmp[]>([]);
  /**
   * The raw records behind the adapted view, kept so Performance Reviews can
   * re-derive any past cycle without another round trip — `getAllFeedback`
   * already returns every cycle, not just the live one.
   */
  const [fbRaw, setFbRaw] = useState<FeedbackDTO[]>([]);
  const [empRaw, setEmpRaw] = useState<EmployeeDTO[]>([]);
  const [fbEmpSearch, setFbEmpSearch] = useState('');
  /** Manager card currently drilled into — null shows the whole org. */
  const [fbMgrFilter, setFbMgrFilter] = useState<string | null>(null);
  /** Employee whose review card is open. */
  const [fbEmpId, setFbEmpId] = useState<string | null>(null);
  /**
   * The org's live review cycle, from the server.
   *
   * It depends on the company's configured start day, so the browser cannot
   * derive it — an org opening cycles on the 10th is in `2026-08` on 8 Sep.
   * Every KPI and feedback view reads this so they cannot disagree about which
   * cycle is live.
   *
   * Seeded with the calendar month so nothing has to handle null, but that seed
   * is a guess — on a 5th-of-month org it names the wrong dates. `cycleLoaded`
   * says whether the real one has arrived, and views wait on it rather than
   * showing the guess.
   */
  const [cycleLoaded, setCycleLoaded] = useState(false);
  const [cycle, setCycle] = useState<KpiCycleDTO>(() => {
    const period = new Date().toISOString().slice(0, 7);
    const [y, m] = period.split('-').map(Number);
    return {
      period,
      next: new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7),
      startDay: 1,
      start: `${period}-01`,
      end: new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10),
    };
  });

  // reimbursements
  const [rbs, setRbs] = useState<Reimb[]>([]);
  const [rbSearch, setRbSearch] = useState('');
  const [rbStatus, setRbStatus] = useState<LeaveStatusFilter>('all');
  const [rbType, setRbType] = useState('all');
  const [rbSort, setRbSort] = useState('recent');
  const [rbDrawerId, setRbDrawerId] = useState<string | null>(null);
  const [rbDeclineId, setRbDeclineId] = useState<string | null>(null);
  const [rbDeclineText, setRbDeclineText] = useState('');
  const [rbBillId, setRbBillId] = useState<string | null>(null);
  const [rbConfirm, setRbConfirm] = useState<{ id: string; action: 'approve' | 'decline' } | null>(null);
  const [rbNote, setRbNote] = useState('');
  const [rbFrom, setRbFrom] = useState('');
  const [rbTo, setRbTo] = useState('');
  /** Which date the range reads: the bill's or the day the claim was sent. */
  const [rbDateBy, setRbDateBy] = useState('bill');

  // overtime
  const [ots, setOts] = useState<Overtime[]>([]);
  const [otSearch, setOtSearch] = useState('');
  const [otStatus, setOtStatus] = useState<LeaveStatusFilter>('all');
  const [otDrawerId, setOtDrawerId] = useState<string | null>(null);
  const [otDeclineId, setOtDeclineId] = useState<string | null>(null);
  const [otDeclineText, setOtDeclineText] = useState('');
  const [otFrom, setOtFrom] = useState('');
  const [otTo, setOtTo] = useState('');
  // overtime override confirm modal (approve/decline + note)
  const [otConfirm, setOtConfirm] = useState<{ id: string; action: 'approve' | 'decline'; choice?: OtChoice } | null>(null);
  const [otNote, setOtNote] = useState('');

  // Who the org chart should open centred on — set by a profile's "Open in
  // org chart", read once by the chart, then cleared.
  const [orgChartFocus, setOrgChartFocus] = useState<string | null>(null);

  // attendance corrections
  const [corrs, setCorrs] = useState<Correction[]>([]);
  const [corrSearch, setCorrSearch] = useState('');
  const [corrStatus, setCorrStatus] = useState<LeaveStatusFilter>('Pending');
  const [corrFrom, setCorrFrom] = useState('');
  const [corrTo, setCorrTo] = useState('');
  const [corrConfirm, setCorrConfirm] = useState<{ id: string; action: 'approve' | 'decline' } | null>(null);
  const [corrNote, setCorrNote] = useState('');

  // employees
  const [emps, setEmps] = useState<Emp[]>([]);
  const [empSearch, setEmpSearch] = useState('');
  // A Suwi link's own filters on the page it opened (linkFilters.ts): a manager's team and any field.
  const [linkFilters, setLinkFilters] = useState<LinkFilterState | null>(null);
  const teamOf = linkFilters?.team ?? null;
  const teamIds = useMemo(() => (teamOf ? subtreeIds(emps, teamOf.id) : null), [emps, teamOf?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const setTeamOf = (team: LinkTeam | null) => setLinkFilters((lf) => (lf ? { ...lf, team } : null));
  /** Takes one link filter off ('mgr' is the team). */
  const clearLinkFilter = (key: string) => setLinkFilters((lf) => {
    if (!lf) return null;
    const fields = { ...lf.fields };
    delete fields[key];
    const next = { ...lf, fields, team: key === 'mgr' ? null : lf.team };
    return next.team || Object.keys(fields).length ? next : null;
  });
  const [empTeam, setEmpTeam] = useState('all');
  const [empDrawerId, setEmpDrawerId] = useState<string | null>(null);
  // Suwi's panel, and a profile it asked to open (the Employees view picks it up).
  const [suwiOpen, setSuwiOpen] = useState(false);
  // A question handed to the panel (a "Show me" from Suwi's notices); the panel asks it and clears it.
  const [suwiAsk, setSuwiAsk] = useState<string | null>(null);
  const askSuwiQuestion = (q: string) => { setSuwiAsk(q); setSuwiOpen(true); };
  // Bulk assign runs only through Suwi: which section opened it, so the panel shows that section's guide.
  const [suwiBulk, setSuwiBulk] = useState<SuwiBulkArea | null>(null);
  const openSuwiBulk = (area: SuwiBulkArea) => { setSuwiBulk(area); setSuwiOpen(true); };
  // Words handed to the panel's field (a Bulk assign example) for HR to edit and send.
  const [suwiDraft, setSuwiDraft] = useState<string | null>(null);
  // A review Suwi walked a manager through, for the review page to open filled in (Performance Reviews picks it up).
  const [reviewPrefill, setReviewPrefill] = useState<SuwiReviewPrefill | null>(null);
  // `month`: the calendar opens on it and its days can be marked (a payroll check's "Open calendar", for the run's month).
  const [profileRequest, setProfileRequest] = useState<{ userId: string; tab?: string; month?: string; focus?: string } | null>(null);
  // Whose profile is open right now, and on which tab: sent to Suwi with a question, so "change his shift" means them.
  const [suwiPerson, setSuwiPerson] = useState<{ userId: string; tab?: string } | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState<UserForm>(emptyForm);

  const flash = useCallback((msg: string, tone: 'ok' | 'error' = 'ok') => {
    setToast(msg);
    setToastTone(tone);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 2600);
  }, []);

  const handleError = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) {
        void signOut();
        return;
      }
      flash(e instanceof ApiError ? e.message : 'Something went wrong. Try again.', 'error');
    },
    [flash, signOut],
  );

  // What the lists depend on: who is signed in and which tabs they may open.
  // Not the user object itself, which is replaced when the app re-reads
  // /auth/me on every load: keyed on that, the whole burst of lists went out
  // a second time a moment after the first.
  const accessKey = user
    ? JSON.stringify([user.id, user.dashboardAccess, user.dashboardAdmin, user.dashboardTabs ?? null])
    : '';
  // Each shared list settles on its own, so a tab waits only for what it shows
  // (Leave for the leave inbox and the roster, not for feedback). A list that
  // has loaded stays on screen while a reload refreshes it; one that failed
  // goes back to loading when Retry asks again.
  const [lists, setLists] = useState<Record<StoreList, LoadState>>(() => ({
    leaves: 'loading', overtime: 'loading', claims: 'loading', corrections: 'loading',
    feedback: 'loading', employees: 'loading', cycle: 'loading',
  }));
  const markList = (key: StoreList, state: LoadState) => setLists((s) => (s[key] === state ? s : { ...s, [key]: state }));

  const reload = useCallback(async () => {
    if (!accessKey) return;
    setLoading(true);
    setLists((s) => {
      const next = { ...s };
      for (const k of Object.keys(next) as StoreList[]) if (next[k] === 'error') next[k] = 'loading';
      return next;
    });
    // Only the lists this person's tabs open: someone with just Onboarding or Offboarding
    // would otherwise fire five refused requests on every load.
    const may = inboxAccess(user);
    const lvP = may.leaves ? unlessForbidden(getLeaveInbox()) : Promise.resolve([]);
    const otP = may.overtime ? unlessForbidden(getOvertimeInbox()) : Promise.resolve([]);
    const rbP = may.claims ? unlessForbidden(getReimbInbox()) : Promise.resolve([]);
    const crP = may.corrections ? unlessForbidden(getRegularizationInbox()) : Promise.resolve([]);
    const fbP = may.feedback ? unlessForbidden(getAllFeedback()) : Promise.resolve([]);
    const empP = getAllEmployees();
    const liveP = getKpiCycle();
    // Resolve each request's real manager (org-wide data spans many managers).
    const mgrNameP = empP.then((emp) => {
      const mgrByUser = new Map(emp.map((e) => [e.userId, e.managerName ?? '']));
      return (userId: string) => mgrByUser.get(userId) || '—';
    });
    const settle = <T,>(key: StoreList, p: Promise<T>, apply: (v: T) => void) =>
      p.then(
        (v) => { apply(v); markList(key, 'ready'); },
        (e: unknown) => { markList(key, 'error'); throw e; },
      );
    const results = await Promise.allSettled([
      settle('cycle', liveP, (live) => { setCycle(live); setCycleLoaded(true); }),
      settle('employees', empP, (emp) => { setEmpRaw(emp); setEmps(adaptEmployees(emp)); }),
      settle('leaves', Promise.all([lvP, mgrNameP]), ([lv, mgrName]) => setLeaves(lv.map((d) => adaptLeave(d, mgrName(d.userId))))),
      settle('overtime', Promise.all([otP, mgrNameP]), ([ot, mgrName]) => setOts(ot.map((d) => adaptOvertime(d, mgrName(d.userId))))),
      settle('claims', Promise.all([rbP, mgrNameP]), ([rb, mgrName]) => setRbs(rb.map((d) => adaptReimb(d, mgrName(d.userId))))),
      settle('corrections', Promise.all([crP, mgrNameP]), ([cr, mgrName]) => setCorrs(cr.map((d) => adaptCorrection(d, mgrName(d.userId))))),
      settle('feedback', Promise.all([fbP, empP, liveP]), ([fb, emp, live]) => {
        setFbRaw(fb);
        const { fbs: fbRows, fbMgrs: fbManagers, fbEmps: fbEmployees } = adaptFeedbackList(fb, emp, live.period);
        setFbMgrs(fbManagers);
        setFbs(fbRows);
        setFbEmps(fbEmployees);
      }),
    ]);
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) handleError(failed.reason);
    else setLoaded(true);
    setLoading(false);
  }, [accessKey, handleError]);

  /** Where the shared lists a view needs stand: an error in any wins, then loading. */
  const listState = (...keys: StoreList[]): LoadState => combineLoad(...keys.map((k) => lists[k]));

  useEffect(() => {
    void reload();
  }, [reload]);

  // Just the request lists, quietly — no loading bar, nothing else re-read.
  // Runs the moment the server says a request changed anywhere in the company.
  const empRawRef = useRef(empRaw);
  empRawRef.current = empRaw;
  const refreshRequests = useCallback(async () => {
    if (!user) return;
    try {
      const may = inboxAccess(user);
      const [lv, ot, rb, cr] = await Promise.all([
        may.leaves ? unlessForbidden(getLeaveInbox()) : Promise.resolve([]),
        may.overtime ? unlessForbidden(getOvertimeInbox()) : Promise.resolve([]),
        may.claims ? unlessForbidden(getReimbInbox()) : Promise.resolve([]),
        may.corrections ? unlessForbidden(getRegularizationInbox()) : Promise.resolve([]),
      ]);
      const mgrByUser = new Map(empRawRef.current.map((e) => [e.userId, e.managerName ?? '']));
      const mgrName = (userId: string) => mgrByUser.get(userId) || '—';
      setLeaves(lv.map((d) => adaptLeave(d, mgrName(d.userId))));
      setOts(ot.map((d) => adaptOvertime(d, mgrName(d.userId))));
      setRbs(rb.map((d) => adaptReimb(d, mgrName(d.userId))));
      setCorrs(cr.map((d) => adaptCorrection(d, mgrName(d.userId))));
    } catch {
      // Best effort: the next change, or a reload, brings the lists up to date.
    }
  }, [user]);
  useRequestsLive(Boolean(user?.dashboardAccess), () => void refreshRequests());

  const closeAllOverlays = () => {
    setDrawerId(null);
    setDeclineId(null);
    setFbDrawerId(null);
    setFbEmpId(null);
    setRbDrawerId(null);
    setRbDeclineId(null);
    setRbConfirm(null);
    setOtDrawerId(null);
    setOtConfirm(null);
    setCorrConfirm(null);
    setLvConfirm(null);
    setEmpDrawerId(null);
    setAddOpen(false);
  };

  /** Opens a page; `param` names what it is about (the pre-boarding profile's journey). */
  const setView = (v: View, param = '') => {
    // A page with unsaved edits asks first (pageHead.ts setLeaveGuard).
    if (v !== viewRef.current && !mayLeavePage()) return;
    closeAllOverlays();
    setViewRaw(v, param);
  };

  // Bumped when the page's own sidebar tab is clicked while it is open: the page is drawn afresh.
  const [viewNonce, setViewNonce] = useState(0);
  /**
   * The sidebar's click on a page (1 Jan 2027, HR: "a profile is open, I click Employees again, the whole list
   * should open; the same on every tab"). Another page opens as always. The page already open goes back to its
   * first screen: whatever was opened inside it (a profile, a pay run, a plant's sheet) closes.
   */
  const openPage = (v: View) => {
    if (v !== viewRef.current) { setView(v); return; }
    // Unsaved edits on the page ask first, as leaving it would.
    if (!mayLeavePage()) return;
    closeAllOverlays();
    setProfileRequest(null);
    setViewRaw(v, '');
    setViewNonce((n) => n + 1);
  };

  // ---- leave ----
  const approve = async (id: string) => {
    const r = leaves.find((l) => l.id === id);
    if (blockSelfOverride(r?.submitterId)) return;
    setDrawerId(null);
    setDeclineId(null);
    try {
      const updated = await decideLeave(id, 'approved');
      setLeaves((s) => s.map((l) => (l.id === id ? adaptLeave(updated, r?.manager ?? managerName) : l)));
      flash(`${r ? first(r.name) : 'Leave'}’s leave approved`);
    } catch (e) {
      handleError(e);
    }
  };
  const openDecline = (id: string) => {
    setDeclineId(id);
    setDeclineText('');
  };
  const cancelDecline = () => {
    setDeclineId(null);
    setDeclineText('');
  };
  const confirmDecline = async (id: string) => {
    const txt = declineText.trim();
    const r = leaves.find((l) => l.id === id);
    if (blockSelfOverride(r?.submitterId)) return;
    setDeclineId(null);
    setDeclineText('');
    setDrawerId(null);
    try {
      const updated = await decideLeave(id, 'declined', txt || undefined);
      setLeaves((s) => s.map((l) => (l.id === id ? adaptLeave(updated, r?.manager ?? managerName) : l)));
      flash(`${r ? first(r.name) : 'Leave'}’s leave declined`);
    } catch (e) {
      handleError(e);
    }
  };

  // Confirm modal for leave overrides — captures an optional note for why the
  // request was overridden, on BOTH approve and decline.
  const lvAsk = (id: string, action: 'approve' | 'decline' | 'cancel', cancellation = false) => {
    const r = leaves.find((l) => l.id === id);
    if (blockSelfOverride(r?.submitterId)) return;
    setLvNote('');
    setLvConfirm({ id, action, cancellation });
  };
  const lvCloseConfirm = () => setLvConfirm(null);
  const lvDecide = async () => {
    if (!lvConfirm) return;
    const { id, action, cancellation } = lvConfirm;
    const r = leaves.find((l) => l.id === id);
    if (blockSelfOverride(r?.submitterId)) {
      setLvConfirm(null);
      return;
    }
    const note = lvNote.trim();
    setLvConfirm(null);
    setDrawerId(null);
    try {
      if (action === 'cancel') {
        // HR cancels the leave outright: the days go back and it comes off attendance and payroll.
        const updated = await adminCancelLeave(id, note || undefined);
        setLeaves((s) => s.map((l) => (l.id === id ? adaptLeave(updated, r?.manager ?? managerName) : l)));
        flash(`${r ? first(r.name) : 'Leave'}’s leave cancelled`);
        return;
      }
      const decision = action === 'approve' ? 'approved' : 'declined';
      const updated = cancellation
        ? await decideLeaveCancellation(id, decision, note || undefined)
        : await decideLeave(id, decision, note || undefined);
      setLeaves((s) => s.map((l) => (l.id === id ? adaptLeave(updated, r?.manager ?? managerName) : l)));
      flash(cancellation
        ? `${r ? first(r.name) : 'Leave'}’s cancellation ${decision}${decision === 'approved' ? ': leave cancelled' : ': leave stays approved'}`
        : `${r ? first(r.name) : 'Leave'}’s leave ${decision}`);
    } catch (e) {
      handleError(e);
    }
  };

  // ---- reimbursements ----
  const rbApprove = async (id: string) => {
    const r = rbs.find((x) => x.id === id);
    if (blockSelfOverride(r?.submitterId)) return;
    setRbDrawerId(null);
    setRbDeclineId(null);
    setRbConfirm(null);
    try {
      const updated = await decideReimb(id, 'approved', rbNote.trim() || undefined);
      setRbs((s) => s.map((x) => (x.id === id ? adaptReimb(updated, r?.manager ?? managerName) : x)));
      flash(`${r ? first(r.name) : 'Claim'}’s claim approved`);
    } catch (e) {
      handleError(e);
    }
  };
  const rbOpenDecline = (id: string) => {
    setRbDeclineId(id);
    setRbDeclineText('');
  };
  const rbCancelDecline = () => {
    setRbDeclineId(null);
    setRbDeclineText('');
  };
  const rbConfirmDecline = async (id: string) => {
    const r = rbs.find((x) => x.id === id);
    if (blockSelfOverride(r?.submitterId)) return;
    setRbDeclineId(null);
    setRbDeclineText('');
    setRbDrawerId(null);
    setRbConfirm(null);
    try {
      const updated = await decideReimb(id, 'declined', rbNote.trim() || undefined);
      setRbs((s) => s.map((x) => (x.id === id ? adaptReimb(updated, r?.manager ?? managerName) : x)));
      flash(`${r ? first(r.name) : 'Claim'}’s claim declined`);
    } catch (e) {
      handleError(e);
    }
  };
  // open a confirmation screen before deciding a claim
  const rbAsk = (id: string, action: 'approve' | 'decline') => {
    const r = rbs.find((x) => x.id === id);
    if (blockSelfOverride(r?.submitterId)) return;
    setRbNote('');
    setRbConfirm({ id, action });
  };
  const rbCloseConfirm = () => setRbConfirm(null);
  // "Approve all pending" / "Decline all pending" on a person's or a project's claims: one
  // by one through the same decision route, so each is checked as a single decision is.
  // Your own claims are left out (no one decides their own).
  const rbDecideMany = async (ids: string[], decision: 'approved' | 'declined') => {
    const mine = ids.filter((id) => rbs.find((x) => x.id === id)?.submitterId === currentUserId);
    let done = 0, failedN = 0;
    for (const id of ids) {
      if (mine.includes(id)) continue;
      const r = rbs.find((x) => x.id === id);
      try {
        const updated = await decideReimb(id, decision);
        setRbs((list) => list.map((x) => (x.id === id ? adaptReimb(updated, r?.manager ?? managerName) : x)));
        done += 1;
      } catch {
        failedN += 1;
      }
    }
    const verb = decision === 'approved' ? 'approved' : 'declined';
    flash(
      `${done} claim${done === 1 ? '' : 's'} ${verb}` +
        (failedN ? ` · ${failedN} could not be (already decided?)` : '') +
        (mine.length ? ` · your own ${mine.length === 1 ? 'claim was' : 'claims were'} left` : ''),
    );
  };
  /** A claim's project changed on the server (HR moved it): the list follows without a reload. */
  const rbPatch = (id: string, patch: Partial<Reimb>) => setRbs((list) => list.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  // ---- feedback reminders (client-side — no backend reminder endpoint) ----
  const remindMgr = (id: string) => {
    const m = fbMgrs.find((x) => x.id === id);
    setFbMgrs((s) => s.map((x) => (x.id === id ? { ...x, reminded: true } : x)));
    flash(`Reminder sent to ${m ? first(m.name) : 'manager'}`);
  };
  const remindAll = () => {
    const pend = fbMgrs.filter((m) => m.done < m.total);
    setFbMgrs((s) => s.map((m) => (m.done < m.total ? { ...m, reminded: true } : m)));
    flash(`Reminder sent to ${pend.length} manager${pend.length === 1 ? '' : 's'}`);
  };

  // ---- overtime ----
  const otApprove = async (id: string) => {
    const r = ots.find((x) => x.id === id);
    if (blockSelfOverride(r?.submitterId)) return;
    setOtDrawerId(null);
    setOtDeclineId(null);
    try {
      const updated = await decideOvertime(id, 'approved');
      setOts((s) => s.map((x) => (x.id === id ? adaptOvertime(updated, r?.manager ?? managerName) : x)));
      flash(`${r ? first(r.name) : 'Overtime'}’s overtime approved`);
    } catch (e) {
      handleError(e);
    }
  };
  const otOpenDecline = (id: string) => {
    setOtDeclineId(id);
    setOtDeclineText('');
  };
  const otCancelDecline = () => {
    setOtDeclineId(null);
    setOtDeclineText('');
  };
  const otConfirmDecline = async (id: string) => {
    const r = ots.find((x) => x.id === id);
    if (blockSelfOverride(r?.submitterId)) return;
    const note = otDeclineText.trim();
    setOtDeclineId(null);
    setOtDeclineText('');
    setOtDrawerId(null);
    try {
      const updated = await decideOvertime(id, 'declined', note || undefined);
      setOts((s) => s.map((x) => (x.id === id ? adaptOvertime(updated, r?.manager ?? managerName) : x)));
      flash(`${r ? first(r.name) : 'Overtime'}’s overtime declined`);
    } catch (e) {
      handleError(e);
    }
  };

  // Confirm modal for overtime overrides — captures an optional note on both
  // approve and decline.
  // `choice` is HR's decision of overtime pay or comp-off from the drawer;
  // absent, the employee's preference stands.
  const otAsk = (id: string, action: 'approve' | 'decline', choice?: OtChoice) => {
    const r = ots.find((x) => x.id === id);
    if (blockSelfOverride(r?.submitterId)) return;
    setOtNote('');
    setOtConfirm({ id, action, ...(action === 'approve' && choice ? { choice } : {}) });
  };
  const otCloseConfirm = () => setOtConfirm(null);
  const otDecide = async () => {
    if (!otConfirm) return;
    const { id, action, choice } = otConfirm;
    const r = ots.find((x) => x.id === id);
    if (blockSelfOverride(r?.submitterId)) {
      setOtConfirm(null);
      return;
    }
    const note = otNote.trim();
    setOtConfirm(null);
    setOtDrawerId(null);
    try {
      const updated = await decideOvertime(
        id,
        action === 'approve' ? 'approved' : 'declined',
        note || undefined,
        action === 'approve' && choice ? otCompensationOf(choice) : undefined,
      );
      setOts((s) => s.map((x) => (x.id === id ? adaptOvertime(updated, r?.manager ?? managerName) : x)));
      flash(`${r ? first(r.name) : 'Overtime'}’s overtime ${action === 'approve' ? 'approved' : 'declined'}`);
    } catch (e) {
      handleError(e);
    }
  };

  // ---- attendance corrections ----
  // One confirm modal for both outcomes, like overtime: HR is overriding
  // somebody else's approver, so the note explaining why matters either way.
  const corrAsk = (id: string, action: 'approve' | 'decline') => {
    const r = corrs.find((x) => x.id === id);
    if (blockSelfOverride(r?.submitterId)) return;
    setCorrNote('');
    setCorrConfirm({ id, action });
  };
  const corrCloseConfirm = () => setCorrConfirm(null);
  const corrDecide = async () => {
    if (!corrConfirm) return;
    const { id, action } = corrConfirm;
    const r = corrs.find((x) => x.id === id);
    if (blockSelfOverride(r?.submitterId)) {
      setCorrConfirm(null);
      return;
    }
    const note = corrNote.trim();
    setCorrConfirm(null);
    try {
      const updated = await decideRegularization(
        id,
        action === 'approve' ? 'approved' : 'declined',
        note || undefined,
      );
      setCorrs((s) => s.map((x) => (x.id === id ? adaptCorrection(updated, r?.manager ?? managerName) : x)));
      flash(`${r ? first(r.name) : 'Correction'}’s attendance correction ${action === 'approve' ? 'approved' : 'declined'}`);
    } catch (e) {
      handleError(e);
    }
  };

  /** Several pending corrections decided at once, with one note; each is its own override. */
  const corrDecideMany = async (ids: string[], action: 'approve' | 'decline', note: string) => {
    const mine = ids.filter((id) => !blockSelfOverride(corrs.find((x) => x.id === id)?.submitterId));
    let done = 0;
    const failed: string[] = [];
    for (const id of mine) {
      const r = corrs.find((x) => x.id === id);
      try {
        const updated = await decideRegularization(id, action === 'approve' ? 'approved' : 'declined', note.trim() || undefined);
        setCorrs((s) => s.map((x) => (x.id === id ? adaptCorrection(updated, r?.manager ?? managerName) : x)));
        done++;
      } catch {
        failed.push(r ? first(r.name) : id);
      }
    }
    if (done) flash(`${done} correction${done === 1 ? '' : 's'} ${action === 'approve' ? 'approved' : 'declined'}`);
    if (failed.length) flash(`Could not decide ${failed.join(', ')}`, 'error');
    return done;
  };

  // ---- employees ----
  const setFormField = (k: keyof UserForm, v: string) => setForm((s) => ({ ...s, [k]: v }));
  const saveUser = async () => {
    const f = form;
    if (!f.name.trim()) {
      flash('Please enter a name');
      return;
    }
    if (!f.email.trim()) { flash('Please enter a work email'); return; }
    try {
      const manager = emps.find((employee) => employee.name === f.manager);
      await createEmployee({
        name: f.name.trim(), email: f.email.trim(), designation: f.role.trim() || undefined,
        department: f.team, location: f.location,
        employeeType: f.empType === 'Contract' ? 'contract' : f.empType === 'Intern' ? 'intern' : 'full_time',
        managerUserId: manager?.id, birthday: f.dob || undefined, joiningDate: f.joining || undefined,
      });
      const refreshed = await getAllEmployees();
      setEmps(adaptEmployees(refreshed));
      setAddOpen(false); setForm(emptyForm());
      flash(`${f.name.trim()} added and welcomed in Connect`);
    } catch (e) { handleError(e); }
  };

  // A link that opens a list page on filters (Suwi's "Open pending leave", "Ravi's claims"): the list
  // pages read their filters from the store, so the link's are put there when the page opens on it.
  useEffect(() => {
    const f = viewFilters(viewParam);
    if (!Object.keys(f).some((k) => f[k as keyof typeof f])) return;
    const status = (allowed: string[]) => (f.status && allowed.includes(f.status) ? f.status : undefined);
    const REQ = ['all', 'Pending', 'Approved', 'Declined', 'Paid', 'Cancelled'];
    // The team and any other field (f.*) for the list pages that read them; a link without them clears them.
    if (['leave', 'overtime', 'attendance', 'reimbursements', 'employees'].includes(view)) {
      const team = f.mgr ? { id: f.mgr, name: f.mgrName || 'this manager' } : null;
      setLinkFilters(team || f.extra ? { view, fields: f.extra ?? {}, team } : null);
    }
    if (view === 'leave') {
      const st = status([...REQ, 'Cancellation']);
      if (st) setLeaveStatus(st as LeaveTabFilter);
      setLeaveSearch(f.q ?? '');
    } else if (view === 'overtime') {
      const st = status(REQ);
      if (st) setOtStatus(st as LeaveStatusFilter);
      setOtSearch(f.q ?? '');
    } else if (view === 'attendance') {
      const st = status(REQ);
      if (st) setCorrStatus(st as LeaveStatusFilter);
      setCorrSearch(f.q ?? '');
    } else if (view === 'reimbursements') {
      const st = status(REQ);
      if (st) setRbStatus(st as LeaveStatusFilter);
      setRbSearch(f.q ?? '');
    } else if (view === 'employees') {
      setEmpSearch(f.q ?? '');
      setEmpTeam(f.dept ?? 'all');
      if (f.profile) setProfileRequest({ userId: f.profile, tab: f.tab, month: f.month, focus: f.focus });
    }
  }, [view, viewParam]); // eslint-disable-line react-hooks/exhaustive-deps

  // overview cross-navigation
  const goOvertimeRow = (id: string) => {
    closeAllOverlays();
    setViewRaw('overtime');
    setOtDrawerId(id);
  };
  const openProfile = (userId: string, tab?: string) => {
    closeAllOverlays();
    setViewRaw('employees');
    setProfileRequest({ userId, tab });
  };
  const goReimbRow = (id: string) => {
    closeAllOverlays();
    setViewRaw('reimbursements');
    setRbDrawerId(id);
  };

  return {
    view, setView, viewParam, openPage, viewNonce, canChangeDecisions,
    toast, toastTone, flash, loading, loaded, reload, listState,
    user, signOut, currentUserId,
    // leave
    leaves, leaveSearch, setLeaveSearch, leaveStatus, setLeaveStatus, leaveType, setLeaveType,
    leaveSort, setLeaveSort, drawerId, setDrawerId, declineId, declineText, setDeclineText,
    approve, openDecline, cancelDecline, confirmDecline,
    leaveFrom, setLeaveFrom, leaveTo, setLeaveTo,
    lvConfirm, lvNote, setLvNote, lvAsk, lvCloseConfirm, lvDecide,
    // feedback
    fbs, fbSearch, setFbSearch, fbStatus, setFbStatus, fbDrawerId, setFbDrawerId, fbMgrs,
    remindMgr, remindAll, fbFrom, setFbFrom, fbTo, setFbTo,
    fbEmps, fbEmpSearch, setFbEmpSearch, fbMgrFilter, setFbMgrFilter, fbEmpId, setFbEmpId, cycle, cycleLoaded,
    fbRaw, empRaw,
    // reimbursements
    rbs, rbSearch, setRbSearch, rbStatus, setRbStatus, rbType, setRbType, rbSort, setRbSort,
    rbDrawerId, setRbDrawerId, rbDeclineId, rbDeclineText, setRbDeclineText,
    rbApprove, rbOpenDecline, rbCancelDecline, rbConfirmDecline,
    rbBillId, setRbBillId, rbConfirm, rbAsk, rbCloseConfirm, rbNote, setRbNote,
    rbDecideMany, rbPatch,
    rbFrom, setRbFrom, rbTo, setRbTo, rbDateBy, setRbDateBy,
    orgChartFocus, setOrgChartFocus,
    // attendance corrections
    corrs, corrSearch, setCorrSearch, corrStatus, setCorrStatus,
    corrFrom, setCorrFrom, corrTo, setCorrTo,
    corrConfirm, corrNote, setCorrNote, corrAsk, corrCloseConfirm, corrDecide, corrDecideMany,
    // overtime
    ots, otSearch, setOtSearch, otStatus, setOtStatus, otDrawerId, setOtDrawerId,
    otDeclineId, otDeclineText, setOtDeclineText,
    otApprove, otOpenDecline, otCancelDecline, otConfirmDecline,
    otFrom, setOtFrom, otTo, setOtTo,
    otConfirm, otNote, setOtNote, otAsk, otCloseConfirm, otDecide,
    // employees
    emps, empSearch, setEmpSearch, empTeam, setEmpTeam, empDrawerId, setEmpDrawerId,
    linkFilters, setLinkFilters, clearLinkFilter, teamOf, setTeamOf, teamIds,
    addOpen, setAddOpen, form, setFormField, saveUser,
    // cross-nav
    goOvertimeRow, goReimbRow,
    // Suwi
    suwiOpen, setSuwiOpen, profileRequest, openProfile, clearProfileRequest: () => setProfileRequest(null),
    suwiPerson, setSuwiPerson,
    suwiAsk, askSuwiQuestion, clearSuwiAsk: () => setSuwiAsk(null),
    suwiBulk, openSuwiBulk, setSuwiBulk, suwiDraft, setSuwiDraft, reviewPrefill, setReviewPrefill,
  };
}

const Ctx = createContext<Store | null>(null);

/** The page named in the address's #fragment, when it is one of the dashboard's pages (`#employees`, `#preboarding/<id>`). */
function viewFromHash(): View | null {
  try {
    const h = window.location.hash.replace(/^#/, '').split('/')[0];
    const name = decodeURIComponent(h);
    return name && name in TITLES ? (name as View) : null;
  } catch {
    return null;
  }
}

/** What follows the page's name in the #fragment (`#preboarding/<journeyId>` gives the journey), or ''. */
function paramFromHash(): string {
  try {
    const h = window.location.hash.replace(/^#/, '');
    const at = h.indexOf('/');
    return at < 0 ? '' : decodeURIComponent(h.slice(at + 1));
  } catch {
    return '';
  }
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const store = useProvideStore();
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore must be used within StoreProvider');
  return s;
}
