// Performance › Performance Reviews — how the cycle is going, org-wide.
//
// Three layers, narrowing as you go: the org's completion, then each manager's,
// then the individual reviews behind a manager's number. Denominators come from
// the reporting line rather than from feedback records, so a manager who has
// reviewed nobody still appears as 0/5 — that manager is the reason this page
// exists.
import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { useStore } from '../store';
import type { Pill as PillT } from '../theme';
import type { FbCycle, FbEmp, Feedback as FeedbackRow } from '../seed';
import { downloadCsv } from '../export';
import { adaptFeedbackList } from '../adapters';
import { periodLabel, periodShort, previousPeriod } from '../period';
import { Card, Loadable, Pill, SearchInput, SelectBox, SkeletonPage, SummaryCard } from '../ui';
import { PersonAvatar } from '../PersonAvatar';
import { IconDownload } from '../icons';
import { Modal, Tabs } from './kpiUi';
import { Td, Th } from './lookUi';
import * as L from './look';
import { ghostBtn, panelCard, panelTitle, smallBtn } from './kpiLook';
import { TeamPerformance } from './TeamPerformance';
import { useAuth } from '../auth/AuthContext';
import { isTeamScope } from '../access';
import { getKpiAssignment, type KpiAssignmentDTO } from '../../services/kpi';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

type StatusFilter = 'all' | 'none' | 'sent';

const PAGE_SIZE = 10;
type Section = 'managers' | 'employees';

/** Sentinel for the overall rating, which is not a parameter name. */
const OVERALL = '__overall__';

/**
 * The selected metric for one employee, or null when there is nothing to show.
 *
 * Only submitted reviews carry scores here, so anyone without one reads as
 * absent rather than as a low result.
 */
function scoreOf(emp: FbEmp, metric: string): number | null {
  if (metric === OVERALL) {
    return emp.status === 'sent' && emp.overall > 0 ? emp.overall : null;
  }
  const p = emp.params.find((x) => x.name === metric);
  return p && p.score > 0 ? p.score : null;
}

/** The written part of a review: the manager's summary and every parameter comment. */
function writtenOf(emp: { extra: string; params: { name: string; note: string }[] }) {
  const notes = emp.params.filter((p) => p.note.trim());
  return { summary: emp.extra.trim(), notes };
}

const clamp2: CSSProperties = {
  display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
  fontSize: 13, lineHeight: 1.45, color: 'var(--ink-2)', whiteSpace: 'normal',
};

function barColor(score: number): string {
  if (score >= 4) return 'var(--ok)';
  if (score >= 2.5) return 'var(--accent)';
  return 'var(--bad)';
}

const pageBtn = (off: boolean): CSSProperties => ({
  ...smallBtn,
  height: 34, borderRadius: 10, border: '1px solid var(--line)', fontSize: 13,
  color: 'var(--ink)',
  opacity: off ? 0.4 : 1,
  cursor: off ? 'not-allowed' : 'pointer',
});

const metricSelect: CSSProperties = {
  border: '1px solid var(--line-2)', borderRadius: 999, padding: '4px 8px', background: 'var(--surface)',
  fontSize: 12, fontWeight: 400, fontFamily: 'inherit', color: 'var(--ink-2)',
  textTransform: 'none', letterSpacing: 0, cursor: 'pointer', maxWidth: 160,
};

const TONE: Record<FbEmp['status'], PillT & { label: string }> = {
  sent: { label: 'Reviewed', ...L.TONES.ok },
  none: { label: 'Not started', ...L.TONES.warn },
};

/** Waits for the shared lists this page reads before drawing it. */
export function Feedback() {
  const s = useStore();
  const { user } = useAuth();
  // A manager (team scope): one list of their team, KPIs for everyone in it, reviews for direct reports.
  if (isTeamScope(user)) return <TeamPerformance />;
  // HR who also manages people, with themselves picked (or My team): the same team view, for their subtree.
  if (user?.id && s.fbMgrFilter === user.id) return <TeamPerformance onExit={() => s.setFbMgrFilter(null)} />;
  return (
    <Loadable state={s.listState('feedback', 'employees', 'cycle')} onRetry={() => void s.reload()} skeleton={<SkeletonPage cards={1} rows={6} cols={6} />}>
      <FeedbackBody />
    </Loadable>
  );
}

function FeedbackBody() {
  const s = useStore();
  const { user } = useAuth();
  // Whoever is looking manages someone: "You" heads the managers list and My team shows.
  const isManagerHere = Boolean(user?.id && s.emps.some((e) => e.managerId === user.id && e.id !== user.id));
  const [section, setSection] = useState<Section>('managers');
  const [status, setStatus] = useState<StatusFilter>('all');
  // Which score the table's Score column shows and sorts on: the overall
  // rating, or any single parameter people are scored against this cycle.
  const [metric, setMetric] = useState<string>(OVERALL);
  const [desc, setDesc] = useState(true);
  const [page, setPage] = useState(1);

  // Any cycle can be viewed, not just the live one: every feedback record is
  // already in the store, so a past cycle is a re-derive rather than a fetch.
  const [period, setPeriod] = useState(s.cycle.period);
  const view = useMemo(
    () => adaptFeedbackList(s.fbRaw, s.empRaw, period),
    [s.fbRaw, s.empRaw, period],
  );

  // Cycles that actually have reviews, plus the live one and the one before
  // it (managers may still write that one), so both are always selectable
  // even before anybody has been reviewed in them.
  const openPrevious = previousPeriod(s.cycle.period);
  const periods = useMemo(
    () => [...new Set([s.cycle.period, openPrevious, ...s.fbRaw.map((r) => r.period)])].sort().reverse(),
    [s.fbRaw, s.cycle.period, openPrevious],
  );

  const mgrs = view.fbMgrs;
  const totDone = mgrs.reduce((a, m) => a + m.done, 0);
  const totExp = mgrs.reduce((a, m) => a + m.total, 0);


  const focused = s.fbMgrFilter ? mgrs.find((m) => m.id === s.fbMgrFilter) : undefined;
  const open = s.fbEmpId ? view.fbEmps.find((e) => e.userId === s.fbEmpId) : undefined;

  const q = s.fbEmpSearch.trim().toLowerCase();
  const scoped = view.fbEmps.filter((e) => (focused ? e.managerId === focused.id : true));

  // Every parameter anyone is scored on this cycle, so the picker offers only
  // metrics that actually exist rather than the whole catalogue.
  const metrics = [
    OVERALL,
    ...[...new Set(scoped.flatMap((e) => e.params.map((p) => p.name)))].sort(),
  ];
  // A parameter can disappear when the manager filter narrows the set.
  const activeMetric = metrics.includes(metric) ? metric : OVERALL;

  const people = scoped
    .filter((e) => status === 'all' || e.status === status)
    .filter((e) =>
      !q ||
      e.name.toLowerCase().includes(q) ||
      e.designation.toLowerCase().includes(q) ||
      e.team.toLowerCase().includes(q) ||
      e.managerName.toLowerCase().includes(q) ||
      // What the manager wrote is searchable too ("communication", "deadline").
      (e.status === 'sent' && (e.extra.toLowerCase().includes(q) || e.params.some((p) => p.note.toLowerCase().includes(q)))),
    )
    .slice()
    .sort((a, b) => {
      const sa = scoreOf(a, activeMetric);
      const sb = scoreOf(b, activeMetric);
      // Unscored rows sit at the bottom either way — they are a gap in the
      // data, not a low result, and shouldn't top an ascending sort.
      if (sa === null && sb === null) return a.name.localeCompare(b.name);
      if (sa === null) return 1;
      if (sb === null) return -1;
      return (desc ? sb - sa : sa - sb) || a.name.localeCompare(b.name);
    });

  const pageCount = Math.max(1, Math.ceil(people.length / PAGE_SIZE));
  const curPage = Math.min(page, pageCount);
  const pageRows = people.slice((curPage - 1) * PAGE_SIZE, curPage * PAGE_SIZE);
  const resetPage = () => setPage(1);

  const exportRows = () =>
    downloadCsv<FeedbackRow>(
      'feedback',
      [
        { header: 'Employee', value: (r) => r.name },
        { header: 'Team', value: (r) => r.team },
        { header: 'Parameter', value: (r) => r.parameter },
        { header: 'Rating', value: (r) => r.rating.toFixed(1) },
        { header: 'Rating description', value: (r) => r.ratingDesc },
        { header: 'Note', value: (r) => r.note },
        { header: 'Manager', value: (r) => r.manager },
        { header: 'Date', value: (r) => r.date },
      ],
      view.fbs,
    );

  return (
    <div>
      {open && (
        <ReviewCard
          emp={open}
          period={period}
          livePeriod={s.cycle.period}
          onClose={() => s.setFbEmpId(null)}
        />
      )}

      {/* —— Cycle summary ———————————————————————————————————————————— */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 20, flexWrap: 'wrap' }}>
        <select
          value={period}
          onChange={(e) => { setPeriod(e.target.value); s.setFbMgrFilter(null); s.setFbEmpId(null); resetPage(); }}
          title="Review cycle"
          style={{ border: '1px solid var(--line-2)', borderRadius: 999, height: 40, padding: '0 12px', fontSize: 13, fontWeight: 500, fontFamily: 'inherit', background: 'var(--surface)', color: 'var(--ink)', cursor: 'pointer' }}
        >
          {periods.map((p) => (
            <option key={p} value={p}>
              {periodLabel(p)}{p === s.cycle.period ? ' — current' : p === openPrevious ? ' — still open' : ''}
            </option>
          ))}
        </select>
        <Tabs<Section>
          value={section}
          onChange={setSection}
          tabs={[
            { key: 'managers', label: 'Managers', count: mgrs.length },
            { key: 'employees', label: 'Employees', count: view.fbEmps.length },
          ]}
        />
        {/* HR who manages people: their own team, to assign KPIs and write their direct reports' reviews. */}
        {isManagerHere && (
          <button type="button" onClick={() => s.setFbMgrFilter(user!.id)} className="lk-btn"
            style={{ height: 40, padding: '0 16px', borderRadius: 999, border: '1px solid var(--line-2)', background: 'var(--surface)', font: 'inherit', fontSize: 14, cursor: 'pointer' }}>
            My team
          </button>
        )}
        <button
          onClick={exportRows}
          disabled={view.fbs.length === 0}
          className="lk-btn"
          style={{ ...ghostBtn, marginLeft: 'auto', opacity: view.fbs.length ? 1 : 0.5 }}
        >
          <IconDownload stroke="currentColor" /> Export
        </button>
      </div>

      <div style={{ maxWidth: 268, marginBottom: 20 }}>
        {/* With a manager picked, the count is that manager's (25 Nov 2026, HR: "it shows reviewed 18 but I don't
            see any reviews here": 18 was the company's, the list Surajit's team). The company's stays underneath. */}
        {focused ? (
          <SummaryCard label={`Reviews submitted · ${focused.id === user?.id ? 'your team' : `${focused.name}'s team`}`}
            value={`${scoped.filter((e) => e.status === 'sent').length} / ${scoped.length}`}
            sub={`Whole company: ${totDone} / ${totExp}`} />
        ) : (
          <SummaryCard label="Reviews submitted" value={`${totDone} / ${totExp}`} />
        )}
      </div>

      {/* —— Per-manager completion ——————————————————————————————————— */}
      {section === 'managers' && (
      <Card style={L.cardPad}>
        <table className="lk-t" style={L.table}>
          <thead>
            <tr>
              <Th>Manager</Th>
              <Th width="22%">Team</Th>
              <Th width={90}>Reports</Th>
              <Th width={100}>Reviewed</Th>
              <Th width="20%">Progress</Th>
              <Th width={120}>Status</Th>
              <Th width={90} right>{' '}</Th>
            </tr>
          </thead>
          <tbody>
            {mgrs.map((m) => {
              const complete = m.done >= m.total;
              const st: PillT & { label: string } = complete
                ? { label: 'Complete', ...L.TONES.ok }
                : m.done > 0
                  ? { label: 'In progress', ...L.TONES.info }
                  : { label: 'Not started', ...L.TONES.warn };
              const mpct = m.total ? Math.round((m.done / m.total) * 100) : 0;
              const active = s.fbMgrFilter === m.id;
              return (
                <tr
                  key={m.id}
                  className="phm-row"
                  onClick={() => { s.setFbMgrFilter(m.id); setSection('employees'); }}
                  style={{ cursor: 'pointer', background: active ? 'var(--accent-soft)' : undefined }}
                >
                  <Td>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                      <PersonAvatar name={m.name} userId={m.id} size={32} font={12} />
                      <span style={L.cellName}>{m.name}</span>
                    </span>
                  </Td>
                  <Td muted>
                    <span style={{ fontSize: 13.5, color: 'var(--ink-2)' }}>{m.scope}</span>
                  </Td>
                  <Td muted>{m.total}</Td>
                  <Td>
                    <span style={{ fontWeight: 500, color: complete ? 'var(--ok)' : 'var(--ink)' }}>{m.done}</span>
                  </Td>
                  <Td>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                      <span style={{ ...L.barTrack, flex: 1, display: 'flex', minWidth: 60 }}>
                        <span style={{ width: `${mpct}%`, borderRadius: 99, background: 'var(--accent)' }} />
                      </span>
                      <span style={{ fontSize: 13.5, color: 'var(--ink-3)', fontVariantNumeric: 'tabular-nums' }}>{mpct}%</span>
                    </span>
                  </Td>
                  <Td><Pill label={st.label} tone={st} /></Td>
                  <Td right>
                    <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--accent-ink)', whiteSpace: 'nowrap' }}>View team →</span>
                  </Td>
                </tr>
              );
            })}
            {mgrs.length === 0 && (
              <tr>
                <td colSpan={7} style={{ padding: 40, textAlign: 'center', color: 'var(--ink-3)', fontSize: 13.5 }}>
                  Nobody has direct reports yet, so there is nothing to review.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
      )}

      {/* —— The people behind those numbers ——————————————————————————— */}
      {section === 'employees' && (
      <>
      {/* One filter row: manager, status and search read as the same control
          set, rather than a drill-down chip sitting apart from the filters. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        <SelectBox
          value={s.fbMgrFilter ?? 'all'}
          onChange={(v) => { s.setFbMgrFilter(v === 'all' ? null : v); resetPage(); }}
        >
          <option value="all">All managers</option>
          {/* A manager themselves (24 Nov 2026): "You" first, opening their own team to set KPIs and write reviews. */}
          {isManagerHere && <option value={user!.id}>You · your team</option>}
          {mgrs.filter((m) => m.id !== user?.id).map((m) => (
            <option key={m.id} value={m.id}>{m.name}</option>
          ))}
        </SelectBox>

        <SelectBox value={status} onChange={(v) => { setStatus(v as StatusFilter); resetPage(); }}>
          <option value="all">All statuses · {scoped.length}</option>
          <option value="none">Not started · {scoped.filter((e) => e.status === 'none').length}</option>
          <option value="sent">Reviewed · {scoped.filter((e) => e.status === 'sent').length}</option>
        </SelectBox>

        <SearchInput
          value={s.fbEmpSearch}
          onChange={(v) => { s.setFbEmpSearch(v); resetPage(); }}
          placeholder="Search name, manager or review text…"
          width={280}
        />

        {(focused || status !== 'all' || s.fbEmpSearch) && (
          <button
            onClick={() => { s.setFbMgrFilter(null); setStatus('all'); s.setFbEmpSearch(''); resetPage(); }}
            className="lk-btn"
            style={smallBtn}
          >
            Clear filters
          </button>
        )}

        <div style={{ marginLeft: 'auto', fontSize: 13, color: 'var(--ink-2)', fontWeight: 400 }}>
          {people.length} of {view.fbEmps.length} people
        </div>
      </div>

      <Card style={L.cardPad}>
        <table className="lk-t" style={L.table}>
          <thead>
            <tr>
              <Th width="17%">Employee</Th>
              <Th width="11%">Team</Th>
              <Th width="12%">Manager</Th>
              <Th width={120}>Status</Th>
              <Th>Written review</Th>
              <Th width={190}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'flex-end' }}>
                  <select
                    value={activeMetric}
                    onChange={(e) => { setMetric(e.target.value); resetPage(); }}
                    onClick={(e) => e.stopPropagation()}
                    title="Score shown and sorted on"
                    style={metricSelect}
                  >
                    {metrics.map((m) => (
                      <option key={m} value={m}>{m === OVERALL ? 'Overall score' : m}</option>
                    ))}
                  </select>
                  <button
                    onClick={() => { setDesc((d) => !d); resetPage(); }}
                    title={desc ? 'Highest first' : 'Lowest first'}
                    style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--accent-ink)', fontSize: 12.5, fontWeight: 600, padding: '2px 4px' }}
                  >
                    {desc ? '↓' : '↑'}
                  </button>
                </span>
              </Th>
              <Th width={110}>Updated</Th>
            </tr>
          </thead>
          <tbody>
            {pageRows.map((e) => {
              const tone = TONE[e.status];
              const score = scoreOf(e, activeMetric);
              return (
                <tr key={e.userId} className="phm-row" onClick={() => s.setFbEmpId(e.userId)} style={{ cursor: 'pointer' }}>
                  <Td>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                      <PersonAvatar name={e.name} userId={e.userId} size={34} font={13} />
                      <span style={L.cellName}>{e.name}</span>
                    </span>
                  </Td>
                  <Td muted>
                    <span title={e.designation}>{e.team}</span>
                  </Td>
                  <Td muted>{e.managerName}</Td>
                  <Td>
                    <Pill label={tone.label} tone={tone} />
                  </Td>
                  <Td>
                    {(() => {
                      if (e.status !== 'sent') return <span style={{ color: 'var(--ink-3)' }}>—</span>;
                      const { summary, notes } = writtenOf(e);
                      if (!summary && notes.length === 0) {
                        return <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>Scores only, no comments</span>;
                      }
                      return (
                        <span style={{ display: 'block', minWidth: 0 }}>
                          <span style={clamp2} title={summary || `${notes[0].name}: ${notes[0].note}`}>
                            {summary ? `“${summary}”` : <><strong style={{ fontWeight: 500, color: 'var(--ink)' }}>{notes[0].name}:</strong> {notes[0].note}</>}
                          </span>
                          {notes.length > 0 && (
                            <span style={{ display: 'block', fontSize: 11.5, color: 'var(--accent-ink)', marginTop: 3, fontWeight: 500 }}>
                              {notes.length} comment{notes.length === 1 ? '' : 's'} · read review →
                            </span>
                          )}
                        </span>
                      );
                    })()}
                  </Td>
                  <Td right>
                    {score === null ? (
                      <span style={{ color: 'var(--ink-3)' }}>—</span>
                    ) : (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9, justifyContent: 'flex-end' }}>
                        <span style={{ ...L.barTrack, width: 54, height: 8 }}>
                          <span style={{ display: 'block', width: `${(score / 5) * 100}%`, height: '100%', borderRadius: 99, background: barColor(score) }} />
                        </span>
                        <span style={{ fontWeight: 400, fontVariantNumeric: 'tabular-nums', minWidth: 26, textAlign: 'right' }}>
                          {score.toFixed(1)}
                        </span>
                      </span>
                    )}
                  </Td>
                  <Td muted>
                    <span style={{ fontSize: 13.5, color: 'var(--ink-3)' }}>{e.date || '—'}</span>
                  </Td>
                </tr>
              );
            })}
            {people.length === 0 && (
              <tr>
                <td colSpan={7} style={{ padding: 40, textAlign: 'center', color: 'var(--ink-3)', fontSize: 13.5 }}>
                  {q ? 'Nobody matches that search.' : 'Nobody in this view.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>

      {people.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 16 }}>
          <div style={{ fontSize: 13, color: 'var(--ink-3)', fontWeight: 400 }}>
            Showing {(curPage - 1) * PAGE_SIZE + 1}–{Math.min(people.length, curPage * PAGE_SIZE)} of {people.length}
          </div>
          {pageCount > 1 && (
            <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 4 }}>
              <button onClick={() => setPage(curPage - 1)} disabled={curPage === 1} style={pageBtn(curPage === 1)}>
                ← Prev
              </button>
              {Array.from({ length: pageCount }, (_, i) => i + 1).map((p) => (
                <button
                  key={p}
                  onClick={() => setPage(p)}
                  style={{
                    minWidth: 34, height: 34, borderRadius: 10, fontSize: 13, fontWeight: 500, cursor: 'pointer',
                    border: `1px solid ${p === curPage ? 'var(--accent)' : 'var(--line)'}`,
                    background: p === curPage ? 'var(--accent)' : 'var(--surface)',
                    color: p === curPage ? '#fff' : 'var(--ink)',
                  }}
                >
                  {p}
                </button>
              ))}
              <button onClick={() => setPage(curPage + 1)} disabled={curPage === pageCount} style={pageBtn(curPage === pageCount)}>
                Next →
              </button>
            </div>
          )}
        </div>
      )}

      {activeMetric !== OVERALL && (
        <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 12, lineHeight: 1.5 }}>
          Showing the <strong style={{ color: 'var(--ink-2)' }}>{activeMetric}</strong> score. People
          not scored on it — because it is not in their assigned set, or their review is not in
          yet — show a dash and sort last.
        </div>
      )}

      </>
      )}
    </div>
  );
}

/**
 * One employee's reviews, with a cycle strip to move between them.
 *
 * The current cycle sits alongside the earlier ones, so an unstarted review
 * reads as part of the same sequence rather than a separate state. Bars
 * are drawn against a fixed 0-5 scale, not the range of the data, so 4.1 / 4.2
 * / 4.3 reads as three similar cycles instead of a steep climb.
 */
export function ReviewCard({ emp, period: viewedPeriod, livePeriod, onClose, subtitle, hideSummary }: {
  emp: FbEmp;
  /** Replaces the "designation · team · reviewed by" line (a manager reading their own review). */
  subtitle?: string;
  /** No summary block: a person's own review shows scores and comments only, as the app's Grow page does. */
  hideSummary?: boolean;
  /** The cycle being viewed, which may be a past one. */
  period: string;
  /** The org's live cycle — only this one is labelled NOW. */
  livePeriod: string;
  onClose: () => void;
}) {

  // Oldest first, so the strip reads left to right through time.
  // Sorted by period, not "history then the one being viewed" — the viewed
  // cycle is not necessarily the latest, so appending it would put August
  // after September whenever a past cycle is selected.
  const cycles: (FbCycle & { current: boolean })[] = [
    ...emp.history.map((h) => ({ ...h, current: false })),
    {
      period: viewedPeriod,
      overall: emp.status === 'sent' ? emp.overall : 0,
      date: emp.date,
      params: emp.params,
      extra: emp.extra,
      current: true,
    },
  ].sort((a, b) => a.period.localeCompare(b.period));

  const [period, setPeriod] = useState(viewedPeriod);
  const shown = cycles.find((c) => c.period === period) ?? cycles[cycles.length - 1];
  const isCurrent = shown.current;
  // A review not started yet still shows what the person is reviewed on (25 Nov 2026, HR: "here I should be
  // able to see his parameters even if not filled yet"): the KPIs assigned for the cycle being viewed.
  const [assigned, setAssigned] = useState<KpiAssignmentDTO | null | undefined>(undefined);
  const notStarted = isCurrent && emp.status === 'none';
  useEffect(() => {
    if (!notStarted) return;
    let live = true;
    setAssigned(undefined);
    getKpiAssignment(emp.userId, viewedPeriod).then((a) => { if (live) setAssigned(a); }).catch(() => { if (live) setAssigned(null); });
    return () => { live = false; };
  }, [notStarted, emp.userId, viewedPeriod]);
  const tone = isCurrent ? TONE[emp.status] : TONE.sent;

  return (
    <Modal
      title={emp.name}
      subtitle={subtitle ?? `${emp.designation} · ${emp.team} · reviewed by ${emp.managerName}`}
      onClose={onClose}
      width={900}
      footer={
        <>
          <span style={{ marginRight: 'auto', display: 'flex', alignItems: 'center', gap: 10 }}>
            <Pill label={isCurrent ? tone.label : 'Reviewed'} tone={tone} />
            <span style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 400 }}>
              {periodShort(shown.period)}
              {shown.date ? ` · ${shown.date}` : ''}
            </span>
          </span>
          <button onClick={onClose} className="lk-btn" style={ghostBtn}>Close</button>
        </>
      }
    >
      {/* ââ Cycle strip âââââââââââââââââââââââââââââââââââââââââââââââ */}
      <div style={{ ...panelCard, marginBottom: 20 }}>
        <div style={{ ...L.eyebrow, marginBottom: 12 }}>
          REVIEW HISTORY
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10 }}>
          {cycles.map((c) => {
            const on = c.period === shown.period;
            const unscored = c.overall <= 0;
            return (
              <button
                key={c.period}
                onClick={() => setPeriod(c.period)}
                title={`${c.period}${unscored ? '' : ` · ${c.overall.toFixed(1)}`}`}
                style={{
                  flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
                  border: 'none', background: 'none', cursor: 'pointer', padding: 0, fontFamily: 'inherit',
                }}
              >
                <span style={{ fontSize: 12, fontWeight: on ? 600 : 400, color: on ? 'var(--ink)' : 'var(--ink-3)', fontVariantNumeric: 'tabular-nums' }}>
                  {unscored ? '—' : c.overall.toFixed(1)}
                </span>
                <span
                  style={{
                    width: '100%',
                    height: Math.max(5, (c.overall / 5) * 52),
                    borderRadius: 8,
                    background: unscored ? 'var(--surface-2)' : on ? 'var(--accent)' : 'var(--accent-soft)',
                    transition: 'background .12s',
                  }}
                />
                <span style={{ fontSize: 11.5, fontWeight: on ? 500 : 400, color: on ? 'var(--hi)' : 'var(--ink-3)' }}>
                  {monthLabel(c.period)}
                  {c.period === livePeriod && (
                    <span style={{ display: 'block', fontSize: 10.5, color: 'var(--hi)', fontWeight: 600, letterSpacing: '.08em' }}>NOW</span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
        {emp.history.length === 0 && (
          <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 12, lineHeight: 1.5 }}>
            No earlier reviews â this is their first cycle with one.
          </div>
        )}
      </div>

      {/* ââ The selected cycle âââââââââââââââââââââââââââââââââââââââââ */}
      {notStarted ? (
        <>
        <div style={{ ...panelCard, textAlign: 'center', color: 'var(--ink-3)', fontSize: 13, lineHeight: 1.6, padding: 28, marginBottom: 20 }}>
          {emp.managerName === '—'
            ? 'Nobody manages this employee yet, so no review is due.'
            : `${emp.managerName} has not started this review for the current cycle.`}
        </div>
        <div style={panelCard}>
          <div style={panelTitle}>Parameters for {periodLabel(viewedPeriod)}</div>
          {assigned === undefined ? (
            <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>Loading…</div>
          ) : !assigned?.parameters?.length ? (
            <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>No KPIs are assigned for this cycle yet.</div>
          ) : (
            <div style={{ display: 'grid', gap: 10 }}>
              {assigned.parameters.map((p) => (
                <div key={p.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '10px 0', borderTop: '1px solid var(--line)' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 500 }}>{p.title}</div>
                    {p.description && <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2, lineHeight: 1.5 }}>{p.description}</div>}
                  </div>
                  {assigned.weights?.[p.id] != null && <span style={{ fontSize: 12.5, color: 'var(--ink-3)', whiteSpace: 'nowrap' }}>{assigned.weights[p.id]}%</span>}
                  <span style={{ fontSize: 12.5, color: 'var(--ink-4)', whiteSpace: 'nowrap' }}>Not scored</span>
                </div>
              ))}
            </div>
          )}
        </div>
        </>
      ) : (
        <>
        {!hideSummary && <div style={{ ...panelCard, marginBottom: 20 }}>
          <div style={{ ...L.eyebrow, marginBottom: 8 }}>MANAGER'S SUMMARY</div>
          <div style={{ fontSize: 14, color: shown.extra ? 'var(--ink)' : 'var(--ink-3)', lineHeight: 1.65, whiteSpace: 'pre-wrap' }}>
            {shown.extra || 'No summary written for this review.'}
          </div>
        </div>}
        <div style={{ display: 'grid', gridTemplateColumns: '260px 1fr', gap: 20, alignItems: 'start' }}>
          <div style={panelCard}>
            <div style={panelTitle}>Overall</div>
            <>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 7 }}>
                  <span style={{ fontSize: 34, fontWeight: 400, letterSpacing: '-.035em' }}>
                    {shown.overall > 0 ? shown.overall.toFixed(1) : '—'}
                  </span>
                  <span style={{ fontSize: 13, color: 'var(--ink-3)', fontWeight: 400 }}>/ 5.0</span>
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 6, lineHeight: 1.5 }}>
                  Averaged across {shown.params.length} parameter{shown.params.length === 1 ? '' : 's'}.
                </div>
                <Delta cycles={cycles} period={shown.period} />
            </>
          </div>

          <div style={panelCard}>
            <div style={panelTitle}>Scores and comments</div>
            {shown.params.length === 0 ? (
              <div style={{ fontSize: 13.5, color: 'var(--ink-3)' }}>No parameters were scored on this review.</div>
            ) : (
              <table className="lk-t" style={L.table}>
                <thead>
                  <tr>
                    <Th>Parameter</Th>
                    <Th width={80} right>Score</Th>
                  </tr>
                </thead>
                <tbody>
                  {shown.params.map((p, i) => (
                    <tr key={`${p.name}-${i}`}>
                      <Td top>
                        <div style={L.cellName}>{p.name}</div>
                        {p.note.trim() ? (
                          <div style={{ fontSize: 13, color: 'var(--ink-2)', marginTop: 6, lineHeight: 1.55, borderLeft: '2px solid var(--accent)', paddingLeft: 10, whiteSpace: 'pre-wrap' }}>
                            {p.note}
                          </div>
                        ) : (
                          <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 4 }}>No comment</div>
                        )}
                      </Td>
                      <Td top right>
                        <span style={{ fontWeight: 500, fontVariantNumeric: 'tabular-nums', color: p.score > 0 ? 'var(--ink)' : 'var(--ink-3)' }}>
                          {p.score > 0 ? p.score.toFixed(1) : '—'}
                        </span>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
        </>
      )}
    </Modal>
  );
}

/** Movement against the cycle immediately before the one being shown. */
function Delta({ cycles, period }: { cycles: (FbCycle & { current: boolean })[]; period: string }) {
  const i = cycles.findIndex((c) => c.period === period);
  const now = cycles[i];
  const prev = cycles[i - 1];
  if (!prev || !now || now.overall <= 0 || prev.overall <= 0) return null;
  const delta = now.overall - prev.overall;
  if (delta === 0) {
    return (
      <div style={{ fontSize: 12.5, color: 'var(--ink-3)', fontWeight: 500, marginTop: 9 }}>
        Level with {monthLabel(prev.period)}
      </div>
    );
  }
  return (
    <div style={{ fontSize: 12.5, color: delta > 0 ? 'var(--ok)' : 'var(--bad)', fontWeight: 500, marginTop: 9 }}>
      {delta > 0 ? '↑' : '↓'} {Math.abs(delta).toFixed(1)} vs {monthLabel(prev.period)}
    </div>
  );
}

/** "2026-08" -> "Aug". */
function monthLabel(period: string): string {
  const m = Number(period.slice(5, 7));
  return MONTHS[m - 1]?.slice(0, 3) ?? period;
}
