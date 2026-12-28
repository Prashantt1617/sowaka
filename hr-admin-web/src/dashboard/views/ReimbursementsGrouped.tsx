// Reimbursement requests, grouped (features.claimProjects, 15 Dec 2026): one row per
// person and one per project instead of one per claim. A row opens a panel with every
// claim, its receipts shown in place, Approve / Decline on each, and totals by type.
// Projects are typed by employees in the app and grouped by Suwi on the server
// (backend services/claim-projects.service.ts); HR moves, renames and merges here.
import { Fragment, useEffect, useMemo, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../store';
import { STAT } from '../theme';
import type { ReqStatus } from '../theme';
import type { Reimb } from '../seed';
import { billSpan, fmtDay, inDateRange } from '../adapters';
import { downloadCsv } from '../export';
import { Card, DateRange, EmptyRow, ListPending, LoadingFigure, PageActions, Pill, SearchInput, SelectBox, StatusTabs, SummaryCard, Th } from '../ui';
import { PersonAvatar } from '../PersonAvatar';
import { btn, btnClass, cellName, cellSub, eyebrow, fieldLabel, inp, TH, toolbar, TR } from '../ds';
import { IconCheck, IconChevronLeft, IconChevronRight, IconDownload, IconExternal, IconX } from '../icons';
import { linkFit, RB_FIELDS } from '../linkFilters';
import { LinkFilterChips } from './LinkFilterChips';
import { CloseButton, DrawerShell } from '../drawers/shell';
import { getClaimProjects, mergeClaimProjects, moveClaimProject, renameClaimProject, type ClaimProjectDTO } from '../../services/hrms';

const rupees = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');
const NO_PROJECT = '__none';
const WAITING = '__waiting';
type Mode = 'people' | 'projects';

/** Where a claim sits in the project view. */
const projectKeyOf = (r: Reimb) => r.projectId ?? (r.project && !r.projectBy ? WAITING : NO_PROJECT);

function totalsByType(rows: Reimb[]) {
  const m = new Map<string, { amount: number; count: number }>();
  for (const r of rows) {
    const t = m.get(r.type) ?? { amount: 0, count: 0 };
    t.amount += r.amountN; t.count += 1;
    m.set(r.type, t);
  }
  return [...m.entries()].sort((a, b) => b[1].amount - a[1].amount);
}
const sum = (rows: Reimb[], status?: ReqStatus) => rows.filter((r) => !status || r.status === status).reduce((a, r) => a + r.amountN, 0);

export function ReimbursementsGrouped() {
  const s = useStore();
  const st = s.listState('claims');
  const [mode, setMode] = useState<Mode>('people');
  const [sort, setSort] = useState('review');
  const [projectFilter, setProjectFilter] = useState('all');
  const [personFilter, setPersonFilter] = useState('all');
  const [openPerson, setOpenPerson] = useState<string | null>(null);
  const [openProject, setOpenProject] = useState<string | null>(null);
  const [projects, setProjects] = useState<ClaimProjectDTO[]>([]);
  const loadProjects = () => void getClaimProjects().then(setProjects).catch(() => undefined);
  useEffect(loadProjects, []);

  const fitsLink = linkFit(s.linkFilters, 'reimbursements', RB_FIELDS, s.teamIds, (r) => r.submitterId);
  const ranged = s.rbs.filter((r) => inDateRange(s.rbDateBy === 'applied' ? r.appliedISO : r.refISO, s.rbFrom, s.rbTo) && fitsLink(r));
  const pendingRows = ranged.filter((r) => r.status === 'Pending');
  const types = useMemo(() => [...new Set(s.rbs.map((r) => r.type))].sort(), [s.rbs]);

  // The rows counted: the status tab, the type, and the other view's filter.
  let rows = ranged;
  if (s.rbStatus !== 'all') rows = rows.filter((r) => r.status === s.rbStatus);
  if (s.rbType !== 'all') rows = rows.filter((r) => r.type === s.rbType);
  if (mode === 'people' && projectFilter !== 'all') rows = rows.filter((r) => projectKeyOf(r) === projectFilter);
  if (mode === 'projects' && personFilter !== 'all') rows = rows.filter((r) => r.submitterId === personFilter);
  const q = s.rbSearch.trim().toLowerCase();

  const people = groupBy(rows, (r) => r.submitterId ?? r.name)
    .map(([id, list]) => ({ id, list, name: list[0].name, team: list[0].team, userId: list[0].submitterId, last: Math.max(...list.map((r) => r.ord)), lastLabel: list.reduce((a, r) => (r.ord > a.ord ? r : a)).billDate }))
    .filter((p) => !q || p.name.toLowerCase().includes(q));
  const projectRows = groupBy(rows, projectKeyOf)
    .map(([id, list]) => ({ id, list, name: projectTitle(id, list), typed: [...new Set(list.map((r) => r.project).filter(Boolean) as string[])], last: Math.max(...list.map((r) => r.ord)) }))
    .filter((p) => !q || p.name.toLowerCase().includes(q) || p.typed.some((t) => t.toLowerCase().includes(q)));
  const order = <T extends { list: Reimb[]; name: string; last: number }>(xs: T[]) => {
    const pend = (x: T) => x.list.filter((r) => r.status === 'Pending').length;
    if (sort === 'review') return xs.sort((a, b) => pend(b) - pend(a) || b.last - a.last);
    if (sort === 'amount') return xs.sort((a, b) => sum(b.list) - sum(a.list));
    if (sort === 'name') return xs.sort((a, b) => a.name.localeCompare(b.name));
    return xs.sort((a, b) => b.last - a.last);
  };
  order(people);
  order(projectRows);
  // "No project" and "Waiting for Suwi" sit at the bottom of the project list.
  projectRows.sort((a, b) => Number(a.id.startsWith('__')) - Number(b.id.startsWith('__')));

  const everyPerson = groupBy(ranged, (r) => r.submitterId ?? r.name).map(([id, list]) => ({ id, name: list[0].name })).sort((a, b) => a.name.localeCompare(b.name));
  const everyProject = groupBy(ranged, projectKeyOf).map(([id, list]) => ({ id, name: projectTitle(id, list) })).sort((a, b) => a.name.localeCompare(b.name));

  const exportRows = () =>
    downloadCsv<Reimb>('reimbursements', [
      { header: 'Employee', value: (r) => r.name },
      { header: 'Team', value: (r) => r.team },
      { header: 'Type', value: (r) => r.type },
      { header: 'Project', value: (r) => r.projectName ?? '' },
      { header: 'Project as typed', value: (r) => r.project ?? '' },
      { header: 'Amount', value: (r) => r.amountN },
      { header: 'Bill date', value: (r) => r.billDate },
      { header: 'Applied', value: (r) => r.applyDate },
      { header: 'Remark', value: (r) => r.eRemark },
      { header: 'Manager', value: (r) => r.manager },
      { header: 'Status', value: (r) => r.status },
      { header: 'Receipts', value: (r) => r.receipts?.length ?? 0 },
    ], rows);

  const PC = '1.7fr .6fr 1fr 1fr 1fr 2.1fr .8fr 24px';
  const JC = '2.2fr .6fr .6fr 1fr 1fr 1fr 1.9fr 24px';
  return (
    <div style={{ animation: 'fade .3s ease both' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 16, marginBottom: 20 }}>
        <SummaryCard label="Total claims" value={<LoadingFigure state={st}>{ranged.length}</LoadingFigure>} />
        <SummaryCard label="Awaiting review" value={<LoadingFigure state={st}>{pendingRows.length}</LoadingFigure>} color="var(--warn)" />
        <SummaryCard label="Pending value" value={<LoadingFigure state={st}>{rupees(sum(pendingRows))}</LoadingFigure>} color="var(--warn)" />
        <SummaryCard label="Total submitted" value={<LoadingFigure state={st}>{rupees(sum(ranged))}</LoadingFigure>} />
      </div>
      <PageActions>
        <button onClick={exportRows} disabled={rows.length === 0} className={btnClass()} style={btn()}>
          <IconDownload stroke="currentColor" /> Export
        </button>
      </PageActions>

      <Card padded>
        <div style={toolbar}>
          <StatusTabs<Mode> options={['people', 'projects']} active={mode} onSelect={setMode} labels={{ people: 'By employee', projects: 'By project' }} counts={{ people: everyPerson.length, projects: everyProject.length }} />
          {mode === 'projects' && <span style={suwiTag}>✦ Suwi groups the project names people type</span>}
          <div style={{ flex: 1 }} />
          <StatusTabs<ReqStatus | 'all'> options={['all', 'Pending', 'Approved', 'Declined']} active={s.rbStatus} onSelect={s.setRbStatus} counts={{ Pending: pendingRows.length }} />
        </div>
        <div style={toolbar}>
          <div style={{ flex: 1, minWidth: 262, display: 'flex' }}>
            <SearchInput value={s.rbSearch} onChange={s.setRbSearch} placeholder={mode === 'people' ? 'Search by employee…' : 'Search projects…'} width="100%" />
          </div>
          <LinkFilterChips view="reimbursements" fields={RB_FIELDS} />
          <SelectBox value={s.rbType} onChange={s.setRbType}>
            <option value="all">All types</option>
            {types.map((t) => <option key={t} value={t}>{t}</option>)}
          </SelectBox>
          {mode === 'people' ? (
            <SelectBox value={projectFilter} onChange={setProjectFilter}>
              <option value="all">All projects</option>
              {everyProject.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </SelectBox>
          ) : (
            <SelectBox value={personFilter} onChange={setPersonFilter}>
              <option value="all">All employees</option>
              {everyPerson.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </SelectBox>
          )}
          <SelectBox value={sort} onChange={setSort}>
            <option value="review">Most to review</option>
            <option value="recent">Most recent</option>
            <option value="amount">Highest amount</option>
            <option value="name">Name A–Z</option>
          </SelectBox>
          <SelectBox value={s.rbDateBy} onChange={s.setRbDateBy}>
            <option value="bill">Bill date</option>
            <option value="applied">Applied date</option>
          </SelectBox>
          <DateRange from={s.rbFrom} to={s.rbTo} onFrom={s.setRbFrom} onTo={s.setRbTo} />
        </div>

        {mode === 'people' ? (
          <>
            <div style={TH(PC)}>
              <Th>EMPLOYEE</Th><Th>CLAIMS</Th><Th>STATUS</Th><Th>TOTAL CLAIMED</Th><Th>PENDING</Th><Th>BY TYPE</Th><Th>LAST BILL</Th><div />
            </div>
            {people.map((p, i) => {
              const pend = p.list.filter((r) => r.status === 'Pending');
              return (
                <div key={p.id} className="dc-row" onClick={() => setOpenPerson(p.id)} style={{ ...TR(PC, i === people.length - 1), cursor: 'pointer' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                    <PersonAvatar name={p.name} userId={p.userId} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ ...cellName, ...ellipsis }}>{p.name}</div>
                      <div style={cellSub}>{p.team}</div>
                    </div>
                  </div>
                  <div style={num}>{p.list.length}</div>
                  <div><ReviewPill pending={pend.length} /></div>
                  <div style={{ ...num, fontWeight: 500 }}>{rupees(sum(p.list))}</div>
                  <div style={{ ...num, color: pend.length ? 'var(--warn)' : 'var(--ink-3)' }}>{pend.length ? rupees(sum(pend)) : '—'}</div>
                  <TypeChips rows={p.list} />
                  <div>{p.lastLabel}</div>
                  <IconChevronRight />
                </div>
              );
            })}
            <ListPending state={st} onRetry={() => void s.reload()} cols={7} />
            {st === 'ready' && people.length === 0 && <EmptyRow text="No claims match your filters." />}
          </>
        ) : (
          <>
            <div style={TH(JC)}>
              <Th>PROJECT</Th><Th>CLAIMS</Th><Th>PEOPLE</Th><Th>TOTAL SPENT</Th><Th>PENDING</Th><Th>APPROVED</Th><Th>BY TYPE</Th><div />
            </div>
            {projectRows.map((p, i) => {
              const pend = sum(p.list, 'Pending');
              const special = p.id.startsWith('__');
              return (
                <div key={p.id} className="dc-row" onClick={() => setOpenProject(p.id)} style={{ ...TR(JC, i === projectRows.length - 1), cursor: 'pointer' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                    <ProjectMark muted={special} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ ...cellName, ...ellipsis, color: special ? 'var(--ink-3)' : 'var(--ink)' }}>{p.name}</div>
                      <div style={{ ...cellSub, ...ellipsis }}>
                        {p.id === NO_PROJECT ? 'Left empty in the app' : p.id === WAITING ? 'Suwi is grouping these' : p.typed.length > 1 ? `Typed as ${p.typed.map((t) => `“${t}”`).join(', ')}` : `${new Set(p.list.map((r) => r.submitterId)).size === 1 ? p.list[0].name : 'Typed as ' + (p.typed[0] ? `“${p.typed[0]}”` : '—')}`}
                      </div>
                    </div>
                  </div>
                  <div style={num}>{p.list.length}</div>
                  <div style={num}>{new Set(p.list.map((r) => r.submitterId)).size}</div>
                  <div style={{ ...num, fontWeight: 500 }}>{rupees(sum(p.list))}</div>
                  <div style={{ ...num, color: pend ? 'var(--warn)' : 'var(--ink-3)' }}>{pend ? rupees(pend) : '—'}</div>
                  <div style={{ ...num, color: 'var(--ok)' }}>{rupees(sum(p.list, 'Approved'))}</div>
                  <TypeChips rows={p.list} max={2} />
                  <IconChevronRight />
                </div>
              );
            })}
            <ListPending state={st} onRetry={() => void s.reload()} cols={7} />
            {st === 'ready' && projectRows.length === 0 && <EmptyRow text="No claims match your filters." />}
          </>
        )}
      </Card>

      {openPerson && (
        <PersonPanel
          rows={ranged.filter((r) => (r.submitterId ?? r.name) === openPerson)}
          projects={projects}
          onProjectsChanged={loadProjects}
          onClose={() => setOpenPerson(null)}
        />
      )}
      {openProject && (
        <ProjectPanel
          id={openProject}
          rows={ranged.filter((r) => projectKeyOf(r) === openProject)}
          projects={projects}
          onProjectsChanged={loadProjects}
          onGone={() => setOpenProject(null)}
          onClose={() => setOpenProject(null)}
        />
      )}
    </div>
  );
}

function projectTitle(id: string, list: Reimb[]) {
  if (id === NO_PROJECT) return 'No project';
  if (id === WAITING) return 'Waiting for Suwi';
  return list.find((r) => r.projectName)?.projectName ?? list[0]?.project ?? 'Project';
}

function groupBy<T>(xs: T[], key: (x: T) => string): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const x of xs) { const k = key(x); const l = m.get(k); if (l) l.push(x); else m.set(k, [x]); }
  return [...m.entries()];
}

const num: CSSProperties = { fontVariantNumeric: 'tabular-nums' };
const ellipsis: CSSProperties = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };
const chip: CSSProperties = { fontSize: 11.5, background: 'var(--surface-2)', color: 'var(--ink-2)', borderRadius: 999, padding: '3px 9px', whiteSpace: 'nowrap' };
const suwiTag: CSSProperties = { fontSize: 11.5, color: 'var(--t-lilac-i)', background: 'var(--t-lilac)', borderRadius: 999, padding: '3px 9px', whiteSpace: 'nowrap' };
const linkBtn: CSSProperties = { background: 'none', border: 'none', padding: 0, color: 'var(--accent-ink)', fontSize: 12, textDecoration: 'underline', cursor: 'pointer', fontFamily: 'inherit' };

function ReviewPill({ pending }: { pending: number }) {
  return pending ? <Pill label={`${pending} to review`} tone={STAT.Pending} /> : <Pill label="All decided" tone={STAT.Approved} />;
}

function TypeChips({ rows, max = 3 }: { rows: Reimb[]; max?: number }) {
  const t = totalsByType(rows);
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      {t.slice(0, max).map(([type, v]) => (
        <span key={type} style={chip}>{type} <b style={{ fontWeight: 500, color: 'var(--ink)' }}>{rupees(v.amount)}</b></span>
      ))}
      {t.length > max && <span style={chip}>+{t.length - max}</span>}
    </div>
  );
}

function ProjectMark({ muted }: { muted?: boolean }) {
  return (
    <div style={{ width: 36, height: 36, borderRadius: 10, flexShrink: 0, display: 'grid', placeItems: 'center', fontSize: 13, background: muted ? 'var(--surface-2)' : 'var(--accent-soft)', color: muted ? 'var(--ink-3)' : 'var(--accent-ink)' }}>◆</div>
  );
}

function Stat({ label, value, color }: { label: string; value: ReactNode; color?: string }) {
  return (
    <div>
      <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 500, color: color ?? 'var(--ink)', ...num }}>{value}</div>
    </div>
  );
}

function TypeTiles({ rows, columns = 4 }: { rows: Reimb[]; columns?: number }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${columns}, minmax(0,1fr))`, gap: 10 }}>
      {totalsByType(rows).map(([type, v]) => {
        const ofType = rows.filter((r) => r.type === type);
        const span = billSpan(ofType.flatMap((r): { date?: string }[] => (r.receipts?.some((f) => f.date) ? r.receipts! : [{ date: r.refISO?.slice(0, 10) }])));
        const bills = ofType.reduce((n, r) => n + Math.max(1, r.receipts?.length ?? 0), 0);
        const cut = ofType.reduce((n, r) => n + (r.billsTotal ?? r.amountN), 0);
        return (
          <div key={type} style={{ border: '1px solid var(--line)', borderRadius: 14, padding: '10px 12px' }}>
            <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{type}</div>
            <div style={{ fontSize: 16, fontWeight: 500, marginTop: 2, ...num }}>{rupees(v.amount)}</div>
            <div style={{ fontSize: 11, color: 'var(--ink-3)' }}>
              {v.count} claim{v.count === 1 ? '' : 's'} · {bills} bill{bills === 1 ? '' : 's'}{span ? ` · ${span}` : ''}
            </div>
            {cut > v.amount + 0.5 && <div style={{ fontSize: 11, color: 'var(--bad)' }}>capped from {rupees(cut)}</div>}
          </div>
        );
      })}
    </div>
  );
}

/** Status tabs, the claim cards and the "all pending" buttons, shared by both panels. */
function ClaimList({ rows, showPerson, projects, onProjectsChanged, footerLeft, footerExtra, headerLeft }: {
  rows: Reimb[]; showPerson: boolean; projects: ClaimProjectDTO[]; onProjectsChanged: () => void; footerLeft?: ReactNode; footerExtra?: ReactNode;
  /** In place of the "Claims" heading (the project panel's employee filter). */
  headerLeft?: ReactNode;
}) {
  const s = useStore();
  const [tab, setTab] = useState<ReqStatus | 'all'>('all');
  const [viewer, setViewer] = useState<{ claim: Reimb; index: number } | null>(null);
  const [moving, setMoving] = useState<Reimb | null>(null);
  const [bulk, setBulk] = useState<'approved' | 'declined' | null>(null);
  /** "Approve all" on one batch card: just that batch's pending claims. */
  const [only, setOnly] = useState<Reimb[] | null>(null);
  const [movingBatch, setMovingBatch] = useState<Reimb[] | null>(null);
  const [busy, setBusy] = useState(false);
  const count = (st: ReqStatus) => rows.filter((r) => r.status === st).length;
  const shown = rows.filter((r) => tab === 'all' || r.status === tab).sort((a, b) => Number(b.status === 'Pending') - Number(a.status === 'Pending') || b.ord - a.ord);
  const pendingAll = rows.filter((r) => r.status === 'Pending' && r.submitterId !== s.currentUserId);
  const pending = only ?? pendingAll;
  const runBulk = async () => {
    if (!bulk) return;
    setBusy(true);
    await s.rbDecideMany(pending.map((r) => r.id), bulk);
    setBusy(false);
    setBulk(null);
    setOnly(null);
  };
  // Claims sent together (one per type) show as one card, where the first of them is.
  const cards: Reimb[][] = [];
  const batchAt = new Map<string, Reimb[]>();
  for (const r of shown) {
    const group = r.batchId ? batchAt.get(r.batchId) : undefined;
    if (group) { group.push(r); continue; }
    const fresh = [r];
    if (r.batchId) batchAt.set(r.batchId, fresh);
    cards.push(fresh);
  }
  return (
    <>
      <div style={{ padding: '0 24px 18px', flex: 1 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '4px 0 12px', gap: 12 }}>
          {headerLeft ?? <div style={eyebrow}>CLAIMS{count('Pending') ? ` · ${count('Pending')} TO REVIEW` : ''}</div>}
          <StatusTabs<ReqStatus | 'all'> options={['all', 'Pending', 'Approved', 'Declined']} active={tab} onSelect={setTab}
            counts={{ all: rows.length, Pending: count('Pending'), Approved: count('Approved'), Declined: count('Declined') }} />
        </div>
        {cards.map((group) => group.length > 1 ? (
          <BatchCard key={group[0].batchId} rows={group} showPerson={showPerson}
            onOpen={(claim, index) => setViewer({ claim, index })}
            onMove={(claims) => setMovingBatch(claims)}
            onApproveAll={(ids) => { setOnly(group.filter((r) => ids.includes(r.id))); setBulk('approved'); }} />
        ) : (
          <ClaimCard key={group[0].id} r={group[0]} showPerson={showPerson} onOpen={(index) => setViewer({ claim: group[0], index })} onMove={() => setMoving(group[0])} />
        ))}
        {shown.length === 0 && <EmptyRow text="No claims here." />}
      </div>
      <div style={{ position: 'sticky', bottom: 0, borderTop: '1px solid var(--line)', background: 'var(--surface-2)', padding: '12px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{footerLeft}</div>
        <div style={{ display: 'flex', gap: 8 }}>
          {footerExtra}
          {pendingAll.length > 0 && (
            <>
              <button className={btnClass('no')} style={btn('no', 'sm')} onClick={() => { setOnly(null); setBulk('declined'); }}>Decline all pending</button>
              <button className={btnClass('ok')} style={btn('ok', 'sm')} onClick={() => { setOnly(null); setBulk('approved'); }}><IconCheck /> Approve all {pendingAll.length} pending</button>
            </>
          )}
        </div>
      </div>
      {viewer && <ReceiptViewer claim={viewer.claim} start={viewer.index} onClose={() => setViewer(null)} />}
      {moving && <MoveDialog claim={moving} projects={projects} onClose={() => setMoving(null)} onDone={onProjectsChanged} />}
      {movingBatch && <MoveDialog claim={movingBatch[0]} also={movingBatch.slice(1)} projects={projects} onClose={() => setMovingBatch(null)} onDone={onProjectsChanged} />}
      {bulk && (
        <Dialog title={bulk === 'approved' ? `Approve ${pending.length} pending claim${pending.length === 1 ? '' : 's'}?` : `Decline ${pending.length} pending claim${pending.length === 1 ? '' : 's'}?`} onClose={() => { if (!busy) { setBulk(null); setOnly(null); } }}>
          <div style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.55 }}>
            {rupees(sum(pending))} across {pending.length} claim{pending.length === 1 ? '' : 's'}, each decided as an admin override.
            {rows.some((r) => r.status === 'Pending' && r.submitterId === s.currentUserId) && ' Your own claims are left out.'}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
            <button className={btnClass()} style={btn('secondary', 'sm')} onClick={() => setBulk(null)} disabled={busy}>Cancel</button>
            <button className={btnClass(bulk === 'approved' ? 'ok' : 'no')} style={btn(bulk === 'approved' ? 'ok' : 'no', 'sm')} onClick={() => void runBulk()} disabled={busy}>
              {busy ? 'Working…' : bulk === 'approved' ? 'Approve all' : 'Decline all'}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

function ClaimCard({ r, showPerson, onOpen, onMove }: { r: Reimb; showPerson: boolean; onOpen: (index: number) => void; onMove: () => void }) {
  const s = useStore();
  const files = r.receipts ?? [];
  const pending = r.status === 'Pending';
  const typedDiffers = r.project && r.projectName && r.project.trim().toLowerCase() !== r.projectName.toLowerCase();
  const byLabel = r.projectBy === 'suwi' ? 'grouped by Suwi' : r.projectBy === 'hr' ? 'moved by HR' : r.projectBy === 'match' ? 'same as before' : null;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '120px minmax(0,1fr) auto', gap: 16, border: '1px solid var(--line)', borderRadius: 16, padding: 12, marginBottom: 10 }}>
      <Receipts files={files} onOpen={onOpen} />
      <div style={{ minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 18, fontWeight: 500, ...num }}>{r.amount}</span>
          <span style={chip}>{r.type}</span>
          {r.billsTotal != null && <span style={{ ...chip, color: 'var(--bad)', background: 'var(--bad-bg)' }}>capped from {rupees(r.billsTotal)}</span>}
          {!showPerson && r.projectName && <span style={{ ...chip, background: 'var(--accent-soft)', color: 'var(--accent-ink)' }}>◆ {r.projectName}</span>}
          {files.length > 1 && <span style={chip}>{files.length} receipts</span>}
        </div>
        {showPerson && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
            <PersonAvatar name={r.name} userId={r.submitterId} size={28} font={11} />
            <span style={{ fontSize: 13, fontWeight: 500 }}>{r.name}</span>
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 7, fontSize: 12, color: 'var(--ink-3)' }}>
          {/* The typed words when they differ from the project's name (or in a project, where the tag is not shown); else just the way to move it. */}
          {r.project && (typedDiffers || showPerson) ? (
            <>
              Typed <span style={{ ...chip, color: 'var(--ink)' }}>{r.project}</span>
              {byLabel && <span style={suwiTag}>{r.projectBy === 'suwi' ? '✦ ' : ''}{byLabel}</span>}
            </>
          ) : !r.projectName ? (
            <span>{r.project ? `Typed “${r.project}” · not a project` : 'No project'}</span>
          ) : null}
          <button style={linkBtn} onClick={onMove}>{r.projectName ? 'Move' : 'Add to a project'}</button>
        </div>
        <div style={{ display: 'flex', gap: 16, marginTop: 6, fontSize: 12.5, color: 'var(--ink-2)', flexWrap: 'wrap' }}>
          <span><span style={{ color: 'var(--ink-3)' }}>Bill date</span> {r.billDate}</span>
          <span><span style={{ color: 'var(--ink-3)' }}>Applied</span> {r.applyDate}</span>
          <span><span style={{ color: 'var(--ink-3)' }}>Manager</span> {r.manager || '—'}</span>
        </div>
        <BillRows files={files} onOpen={onOpen} />
        {r.eRemark && <div style={{ marginTop: 8, fontSize: 12.5, color: 'var(--ink-2)', background: 'var(--surface-2)', borderRadius: 10, padding: '7px 10px' }}>“{r.eRemark}”</div>}
        {r.mRemark && <div style={{ marginTop: 6, fontSize: 12, color: 'var(--ink-3)' }}>HR note: {r.mRemark}</div>}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', justifyContent: 'space-between', gap: 10 }}>
        <Pill label={r.byAdmin && !pending ? `${r.status} · by admin` : r.status} tone={STAT[r.status]} />
        {pending && (
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={() => s.rbAsk(r.id, 'decline')} className={btnClass('no')} style={btn('no', 'sm')}><IconX /> Decline</button>
            <button onClick={() => s.rbAsk(r.id, 'approve')} className={btnClass('ok')} style={btn('ok', 'sm')}><IconCheck /> Approve</button>
          </div>
        )}
      </div>
    </div>
  );
}

/** The Monday (YYYY-MM-DD) of the week a date (YYYY-MM-DD or ISO) is in. */
function weekStart(date: string): string {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d));
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

/** "15 – 21 Dec", or "29 Dec – 4 Jan" across two months. */
function weekLabel(monday: string): string {
  const [y, m, d] = monday.split('-').map(Number);
  const end = new Date(Date.UTC(y, m - 1, d + 6)).toISOString().slice(0, 10);
  const [a, b] = [fmtDay(monday), fmtDay(end)];
  return a.split(' ')[1] === b.split(' ')[1] ? `${a.split(' ')[0]} – ${b}` : `${a} – ${b}`;
}

/** A cell of the bills sheet: hairlines between columns and rows, like a spreadsheet. */
const sheetCell = (last = false): CSSProperties => ({ padding: '6px 10px', borderTop: '1px solid var(--line)', borderRight: last ? 0 : '1px solid var(--line)', verticalAlign: 'middle' });
const money = (n?: number) => (n != null ? '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—');

/**
 * Claims sent together from one set of bills (features.billAutofill): one card,
 * one sheet of its bills: a row per bill (date, shop, amount) grouped by week,
 * with each claim's type, project and decision in cells merged across its bills.
 * The project name opens the move dialog.
 */
function BatchCard({ rows, showPerson, onOpen, onMove, onApproveAll }: {
  rows: Reimb[]; showPerson: boolean;
  onOpen: (claim: Reimb, index: number) => void; onMove: (claims: Reimb[]) => void; onApproveAll: (ids: string[]) => void;
}) {
  const s = useStore();
  const first = rows[0];
  const bills = rows.reduce((n, r) => n + Math.max(1, r.receipts?.length ?? 0), 0);
  const span = billSpan(rows.flatMap((r) => r.receipts ?? []));
  const pendingIds = rows.filter((r) => r.status === 'Pending' && r.submitterId !== s.currentUserId).map((r) => r.id);
  const byWeek = new Map<string, Reimb[]>();
  for (const r of rows) {
    const key = weekStart(r.refISO);
    byWeek.set(key, [...(byWeek.get(key) ?? []), r]);
  }
  // Week rows only when every claim's bills fall in one week: a claim has one
  // decision, so a claim whose bills span weeks would sit under a wrong label.
  const dayOf = (f: { date?: string }, r: Reimb) => f.date ?? r.refISO;
  const oneWeekEach = rows.every((r) => new Set((r.receipts ?? []).map((f) => weekStart(dayOf(f, r)))).size <= 1);
  const weeks = oneWeekEach ? [...byWeek.entries()].sort(([a], [b]) => a.localeCompare(b)) : [['', rows] as [string, Reimb[]]];
  const projectOf = (r: Reimb) => r.projectName ?? r.project ?? '';
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 16, marginBottom: 10, overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '10px 14px', background: 'var(--surface-2)', borderBottom: '1px solid var(--line)' }}>
        {showPerson && (
          <>
            <PersonAvatar name={first.name} userId={first.submitterId} size={26} font={10} />
            <span style={{ fontSize: 13, fontWeight: 500 }}>{first.name}</span>
          </>
        )}
        <span style={{ fontSize: 17, fontWeight: 500, ...num }}>{rupees(sum(rows))}</span>
        <span style={chip}>{bills} bills</span>
        {span && <span style={chip}>{span}</span>}
        {oneWeekEach && <span style={chip}>{weeks.length} week{weeks.length === 1 ? '' : 's'}</span>}
        <span style={{ flex: 1 }} />
        <span style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>Applied {first.applyDate}</span>
      </div>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
        <colgroup>
          <col style={{ width: 74 }} /><col /><col style={{ width: 92 }} /><col style={{ width: 150 }} /><col style={{ width: 96 }} /><col style={{ width: 196 }} />
        </colgroup>
        <thead>
          <tr>
            {['DATE', 'BILL', 'TYPE', 'PROJECT', 'AMOUNT', 'DECISION'].map((h, i) => (
              <th key={h} style={{ ...sheetCell(i === 5), padding: '7px 10px', background: 'var(--surface-2)', fontSize: 10.5, fontWeight: 600, letterSpacing: '.05em', color: 'var(--ink-3)', textAlign: i >= 4 ? 'right' : 'left' }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map(([monday, claims]) => {
            const weekBills = claims.reduce((n, r) => n + Math.max(1, r.receipts?.length ?? 0), 0);
            const firstDay = (r: Reimb) => (r.receipts ?? []).map((f) => f.date ?? '').filter(Boolean).sort()[0] ?? r.refISO;
            const sorted = [...claims].sort((a, b) => firstDay(a).localeCompare(firstDay(b)) || a.type.localeCompare(b.type));
            return (
              <Fragment key={monday || 'all'}>
                {monday && <tr style={{ background: 'var(--accent-soft)' }}>
                  <td colSpan={4} style={{ ...sheetCell(), fontWeight: 600 }}>
                    <span style={{ ...eyebrow, margin: '0 8px 0 0' }}>WEEK</span>{weekLabel(monday)}
                  </td>
                  <td style={{ ...sheetCell(), fontWeight: 600, textAlign: 'right', ...num }}>{rupees(sum(claims))}</td>
                  <td style={{ ...sheetCell(true), textAlign: 'right', color: 'var(--ink-3)' }}>{weekBills} bill{weekBills === 1 ? '' : 's'}</td>
                </tr>}
                {sorted.map((r) => {
                  const project = projectOf(r);
                  const files = [...(r.receipts ?? [])].map((f, i) => ({ f, i })).sort((a, b) => (a.f.date ?? '').localeCompare(b.f.date ?? ''));
                  const lines = files.length ? files : [null];
                  const span = lines.length;
                  return lines.map((line, k) => (
                    <tr key={`${r.id}:${k}`}>
                      <td onClick={line ? () => onOpen(r, line.i) : undefined} title={line ? 'Open the bill' : undefined} style={{ ...sheetCell(), color: 'var(--ink-2)', whiteSpace: 'nowrap', cursor: line ? 'pointer' : 'default' }}>
                        {line?.f.date ? fmtDay(line.f.date) : fmtDay(r.refISO)}
                      </td>
                      <td onClick={line ? () => onOpen(r, line.i) : undefined} title={line ? 'Open the bill' : undefined} style={{ ...sheetCell(), cursor: line ? 'pointer' : 'default' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                          {line && (
                            <span style={{ ...thumbBase, width: 24, height: 24, borderRadius: 6, flex: 'none', background: line.f.pdf ? 'var(--bad-bg)' : 'var(--surface-2)' }}>
                              {line.f.pdf || !line.f.url
                                ? <span style={{ fontSize: 8, fontWeight: 700, color: line.f.pdf ? 'var(--bad)' : 'var(--ink-3)' }}>{line.f.pdf ? 'PDF' : '—'}</span>
                                : <img src={line.f.url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
                            </span>
                          )}
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{line ? line.f.vendor || line.f.name : 'No bill'}</span>
                        </span>
                      </td>
                      {k === 0 && <td rowSpan={span} style={sheetCell()}>{r.type}</td>}
                      {k === 0 && (
                        <td rowSpan={span} style={sheetCell()}>
                          <button style={{ ...linkBtn, textDecoration: 'none', color: project ? 'var(--accent-ink)' : 'var(--ink-3)' }} title={project ? 'Move to another project' : 'Add to a project'} onClick={() => onMove([r])}>
                            {project ? `◆ ${project}` : 'No project'}
                          </button>
                        </td>
                      )}
                      <td style={{ ...sheetCell(), textAlign: 'right', ...num }}>{line ? money(line.f.amount) : r.amount}</td>
                      {k === 0 && (
                        <td rowSpan={span} style={{ ...sheetCell(true), textAlign: 'right' }}>
                          {r.status === 'Pending' ? (
                            <span style={{ display: 'inline-flex', gap: 6 }}>
                              <button onClick={() => s.rbAsk(r.id, 'decline')} className={btnClass('no')} style={btn('no', 'sm')}><IconX /> Decline</button>
                              <button onClick={() => s.rbAsk(r.id, 'approve')} className={btnClass('ok')} style={btn('ok', 'sm')}><IconCheck /> Approve</button>
                            </span>
                          ) : <Pill label={r.byAdmin ? `${r.status} · by admin` : r.status} tone={STAT[r.status]} />}
                          {r.billsTotal != null
                            ? <div style={{ fontSize: 11, color: 'var(--bad)', marginTop: 4 }}>Pays {r.amount} · bills {rupees(r.billsTotal)}, cut to the cap</div>
                            : span > 1 && <div style={{ fontSize: 11, color: 'var(--ink-3)', marginTop: 4 }}>{span} bills · {r.amount}</div>}
                        </td>
                      )}
                    </tr>
                  ));
                })}
              </Fragment>
            );
          })}
          <tr style={{ background: 'var(--surface-2)' }}>
            <td colSpan={4} style={{ ...sheetCell(), fontWeight: 600 }}>Total · {bills} bill{bills === 1 ? '' : 's'}</td>
            <td style={{ ...sheetCell(), fontWeight: 600, textAlign: 'right', ...num }}>{rupees(sum(rows))}</td>
            <td style={sheetCell(true)} />
          </tr>
        </tbody>
      </table>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 14px', borderTop: '1px solid var(--line)', background: 'var(--surface-2)' }}>
        <span style={{ fontSize: 12, color: 'var(--ink-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {first.eRemark ? `“${first.eRemark}”` : ''}{first.manager ? `${first.eRemark ? ' · ' : ''}Manager ${first.manager}` : ''}
        </span>
        {pendingIds.length > 1 && (
          <button className={btnClass('ok')} style={btn('ok', 'sm')} onClick={() => onApproveAll(pendingIds)}>
            <IconCheck /> Approve all {pendingIds.length} · {rupees(sum(rows.filter((r) => pendingIds.includes(r.id))))}
          </button>
        )}
      </div>
    </div>
  );
}

const thumbBase: CSSProperties = { borderRadius: 10, border: '1px solid var(--line)', background: 'var(--surface-2)', overflow: 'hidden', cursor: 'pointer', padding: 0, position: 'relative', display: 'grid', placeItems: 'center' };

function Thumb({ file, h, onClick, badge }: { file: { name: string; url?: string; pdf: boolean }; h: number; onClick: () => void; badge?: string }) {
  return (
    <button onClick={onClick} title={file.name} style={{ ...thumbBase, width: '100%', height: h, background: file.pdf ? 'var(--bad-bg)' : 'var(--surface-2)' }}>
      {file.pdf || !file.url ? (
        <span style={{ fontSize: h > 60 ? 14 : 10, fontWeight: 600, color: file.pdf ? 'var(--bad)' : 'var(--ink-3)' }}>{file.pdf ? 'PDF' : 'No preview'}</span>
      ) : (
        <img src={file.url} alt={file.name} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      )}
      {badge && <span style={{ position: 'absolute', right: 6, bottom: 6, background: 'rgba(20,20,22,.72)', color: '#fff', fontSize: 10, borderRadius: 999, padding: '2px 8px' }}>{badge}</span>}
    </button>
  );
}

/** Each bill's shop, date and amount, as the person sent them (features.billAutofill). */
function BillRows({ files, onOpen }: { files: NonNullable<Reimb['receipts']>; onOpen: (index: number) => void }) {
  if (!files.some((f) => f.date || f.amount != null || f.vendor)) return null;
  return (
    <div style={{ marginTop: 8, border: '1px solid var(--line)', borderRadius: 10, overflow: 'hidden' }}>
      {files.map((f, i) => (
        <button key={i} onClick={() => onOpen(i)} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto auto', gap: 12, alignItems: 'center', width: '100%', padding: '6px 10px', border: 0, borderTop: i ? '1px solid var(--line)' : 0, background: 'transparent', color: 'var(--ink)', font: 'inherit', fontSize: 12.5, textAlign: 'left', cursor: 'pointer' }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.vendor || `Bill ${i + 1}`}</span>
          <span style={{ color: 'var(--ink-3)' }}>{f.date ? fmtDay(f.date) : '—'}</span>
          <span style={{ ...num, minWidth: 70, textAlign: 'right' }}>{f.amount != null ? '₹' + f.amount.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—'}</span>
        </button>
      ))}
    </div>
  );
}

function Receipts({ files, onOpen }: { files: NonNullable<Reimb['receipts']>; onOpen: (index: number) => void }) {
  if (files.length === 0) {
    return <div style={{ ...thumbBase, cursor: 'default', height: 120, fontSize: 11.5, color: 'var(--ink-3)', textAlign: 'center', padding: 8 }}>No receipt</div>;
  }
  if (files.length === 1) return <Thumb file={files[0]} h={132} onClick={() => onOpen(0)} badge={files[0].pdf ? 'Open' : '⤢ Enlarge'} />;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <Thumb file={files[0]} h={92} onClick={() => onOpen(0)} badge={`1 of ${files.length}`} />
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
        <Thumb file={files[1]} h={44} onClick={() => onOpen(1)} />
        {files.length > 2 && (files.length === 3
          ? <Thumb file={files[2]} h={44} onClick={() => onOpen(2)} />
          : <button onClick={() => onOpen(2)} style={{ ...thumbBase, height: 44, fontSize: 12, color: 'var(--ink-2)' }}>+{files.length - 2}</button>)}
      </div>
    </div>
  );
}

function PersonPanel({ rows, projects, onProjectsChanged, onClose }: { rows: Reimb[]; projects: ClaimProjectDTO[]; onProjectsChanged: () => void; onClose: () => void }) {
  if (rows.length === 0) return null;
  const p = rows[0];
  const pend = rows.filter((r) => r.status === 'Pending');
  return (
    <DrawerShell width={820} onClose={onClose} label={`${p.name}'s claims`} onEscape={onClose}>
      <div style={{ padding: '18px 24px 16px', borderBottom: '1px solid var(--line)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <PersonAvatar name={p.name} userId={p.submitterId} size={42} font={15} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 17, fontWeight: 600 }}>{p.name}</div>
            <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{p.team}{p.manager ? ` · Manager ${p.manager}` : ''}</div>
          </div>
          <CloseButton onClose={onClose} />
        </div>
        <div style={{ display: 'flex', gap: 28, marginTop: 14 }}>
          <Stat label="Claimed" value={rupees(sum(rows))} />
          <Stat label="Pending" value={rupees(sum(pend))} color="var(--warn)" />
          <Stat label="Approved" value={rupees(sum(rows, 'Approved'))} color="var(--ok)" />
          <Stat label="Claims" value={rows.length} />
        </div>
      </div>
      <div style={{ padding: '16px 24px 6px' }}>
        <div style={{ ...eyebrow, marginBottom: 10 }}>TOTAL BY TYPE</div>
        <TypeTiles rows={rows} />
      </div>
      <ClaimList rows={rows} showPerson={false} projects={projects} onProjectsChanged={onProjectsChanged}
        footerLeft={pend.length ? `${pend.length} pending · ${rupees(sum(pend))}` : 'Nothing waiting'} />
    </DrawerShell>
  );
}

function ProjectPanel({ id, rows, projects, onProjectsChanged, onGone, onClose }: {
  id: string; rows: Reimb[]; projects: ClaimProjectDTO[]; onProjectsChanged: () => void; onGone: () => void; onClose: () => void;
}) {
  const s = useStore();
  const [who, setWho] = useState('all');
  const [renaming, setRenaming] = useState(false);
  const [merging, setMerging] = useState(false);
  const special = id.startsWith('__');
  const project = projects.find((p) => p.id === id);
  const name = project?.name ?? projectTitle(id, rows);
  const shown = who === 'all' ? rows : rows.filter((r) => r.submitterId === who);
  const typed = [...new Set(rows.map((r) => r.project).filter(Boolean) as string[])];
  const byPerson = groupBy(rows, (r) => r.submitterId ?? r.name).map(([uid, list]) => ({ uid, name: list[0].name, total: sum(list) })).sort((a, b) => b.total - a.total);
  const exportProject = () =>
    downloadCsv<Reimb>(`project-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, [
      { header: 'Employee', value: (r) => r.name },
      { header: 'Type', value: (r) => r.type },
      { header: 'Project as typed', value: (r) => r.project ?? '' },
      { header: 'Amount', value: (r) => r.amountN },
      { header: 'Bill date', value: (r) => r.billDate },
      { header: 'Status', value: (r) => r.status },
      { header: 'Remark', value: (r) => r.eRemark },
    ], shown);
  if (rows.length === 0) return null;
  return (
    <DrawerShell width={820} onClose={onClose} label={`${name} claims`} onEscape={renaming || merging ? undefined : onClose}>
      <div style={{ padding: '18px 24px 16px', borderBottom: '1px solid var(--line)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <ProjectMark muted={special} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
              <span style={{ fontSize: 17, fontWeight: 600 }}>{name}</span>
              {project && <button style={linkBtn} onClick={() => setRenaming(true)}>Rename</button>}
              {project && projects.length > 1 && <button style={linkBtn} onClick={() => setMerging(true)}>Merge into…</button>}
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{byPerson.length} {byPerson.length === 1 ? 'person' : 'people'} · {rows.length} claim{rows.length === 1 ? '' : 's'}</div>
          </div>
          <CloseButton onClose={onClose} />
        </div>
        {!special && typed.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 10, fontSize: 12, color: 'var(--ink-3)' }}>
            Typed as {typed.map((t) => <span key={t} style={{ ...chip, color: 'var(--ink)' }}>{t}</span>)}
            {rows.some((r) => r.projectBy === 'suwi') && <span style={suwiTag}>✦ grouped by Suwi</span>}
          </div>
        )}
        <div style={{ display: 'flex', gap: 28, marginTop: 14 }}>
          <Stat label="Total spent" value={rupees(sum(rows))} />
          <Stat label="Pending" value={rupees(sum(rows, 'Pending'))} color="var(--warn)" />
          <Stat label="Approved" value={rupees(sum(rows, 'Approved'))} color="var(--ok)" />
        </div>
      </div>
      <div style={{ padding: '16px 24px 6px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
        <div>
          <div style={{ ...eyebrow, marginBottom: 10 }}>BY TYPE</div>
          <TypeTiles rows={shown} columns={3} />
        </div>
        <div>
          <div style={{ ...eyebrow, marginBottom: 10 }}>BY EMPLOYEE</div>
          <div style={{ border: '1px solid var(--line)', borderRadius: 14, padding: '2px 12px', maxHeight: 190, overflowY: 'auto' }}>
            {byPerson.map((e, i) => (
              <button key={e.uid} onClick={() => setWho(who === e.uid ? 'all' : e.uid)}
                style={{ display: 'flex', justifyContent: 'space-between', width: '100%', background: 'none', border: 'none', borderBottom: i < byPerson.length - 1 ? '1px solid var(--line)' : 'none', padding: '7px 0', fontSize: 12.5, cursor: 'pointer', fontFamily: 'inherit', color: who === e.uid ? 'var(--accent-ink)' : 'var(--ink)', fontWeight: who === e.uid ? 600 : 400 }}>
                <span>{e.name}</span><b style={{ fontWeight: 500, ...num }}>{rupees(e.total)}</b>
              </button>
            ))}
          </div>
        </div>
      </div>
      <ClaimList rows={shown} showPerson projects={projects} onProjectsChanged={onProjectsChanged}
        headerLeft={
          <SelectBox value={who} onChange={setWho}>
            <option value="all">All employees</option>
            {byPerson.map((e) => <option key={e.uid} value={e.uid}>{e.name}</option>)}
          </SelectBox>
        }
        footerLeft={`Showing ${shown.length} claim${shown.length === 1 ? '' : 's'} · ${rupees(sum(shown))}`}
        footerExtra={<button className={btnClass()} style={btn('secondary', 'sm')} onClick={exportProject}><IconDownload stroke="currentColor" /> Export</button>} />

      {renaming && project && (
        <NameDialog title="Rename project" initial={project.name} cta="Save" onClose={() => setRenaming(false)}
          onSave={async (next) => {
            const saved = await renameClaimProject(project.id, next);
            for (const r of rows) s.rbPatch(r.id, { projectName: saved.name });
            onProjectsChanged();
            s.flash(`Renamed to ${saved.name}`);
          }} />
      )}
      {merging && project && (
        <MergeDialog from={project} projects={projects} onClose={() => setMerging(false)}
          onMerged={(into) => {
            for (const r of rows) s.rbPatch(r.id, { projectId: into.id, projectName: into.name });
            onProjectsChanged();
            s.flash(`${project.name} merged into ${into.name}`);
            onGone();
          }} />
      )}
    </DrawerShell>
  );
}

/** A small centred dialog over the panel. */
function Dialog({ title, children, onClose, width = 420 }: { title: string; children: ReactNode; onClose: () => void; width?: number }) {
  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 85, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <div onClick={onClose} style={{ position: 'absolute', inset: 0, background: 'var(--scrim)', animation: 'ovl .2s ease both' }} />
      <div role="dialog" aria-label={title} style={{ position: 'relative', width: `min(${width}px, 100%)`, background: 'var(--surface)', borderRadius: 'var(--r-lg)', boxShadow: 'var(--shadow-drawer)', padding: 22, animation: 'pop .2s ease both' }}>
        <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 14 }}>{title}</div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

function NameDialog({ title, initial, cta, onSave, onClose }: { title: string; initial: string; cta: string; onSave: (name: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(initial);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErr('');
    try { await onSave(name.trim()); onClose(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Dialog title={title} onClose={() => !busy && onClose()}>
      <label style={fieldLabel}>Project name</label>
      <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && void save()} style={inp} maxLength={80} />
      {err && <div style={{ color: 'var(--bad)', fontSize: 12.5, marginTop: 8 }}>{err}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
        <button className={btnClass()} style={btn('secondary', 'sm')} onClick={onClose} disabled={busy}>Cancel</button>
        <button className={btnClass('primary')} style={btn('primary', 'sm')} onClick={() => void save()} disabled={busy || !name.trim()}>{busy ? 'Saving…' : cta}</button>
      </div>
    </Dialog>
  );
}

function MergeDialog({ from, projects, onMerged, onClose }: { from: ClaimProjectDTO; projects: ClaimProjectDTO[]; onMerged: (into: ClaimProjectDTO) => void; onClose: () => void }) {
  const others = projects.filter((p) => p.id !== from.id);
  const [into, setInto] = useState(others[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const merge = async () => {
    setBusy(true); setErr('');
    try { const r = await mergeClaimProjects(from.id, into); onMerged(r.into); onClose(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Dialog title={`Merge ${from.name}`} onClose={() => !busy && onClose()}>
      <div style={{ fontSize: 13, color: 'var(--ink-2)', marginBottom: 12, lineHeight: 1.5 }}>
        Every claim in <b>{from.name}</b> moves into the project you pick, and {from.name} is removed. Anyone typing “{from.name}” later lands there too.
      </div>
      <label style={fieldLabel}>Merge into</label>
      <SelectBox value={into} onChange={setInto}>
        {others.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </SelectBox>
      {err && <div style={{ color: 'var(--bad)', fontSize: 12.5, marginTop: 8 }}>{err}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
        <button className={btnClass()} style={btn('secondary', 'sm')} onClick={onClose} disabled={busy}>Cancel</button>
        <button className={btnClass('primary')} style={btn('primary', 'sm')} onClick={() => void merge()} disabled={busy || !into}>{busy ? 'Merging…' : 'Merge'}</button>
      </div>
    </Dialog>
  );
}

function MoveDialog({ claim, also = [], projects, onDone, onClose }: {
  claim: Reimb;
  /** The other claims sent with it (one per type): they move along. */
  also?: Reimb[];
  projects: ClaimProjectDTO[]; onDone: () => void; onClose: () => void;
}) {
  const s = useStore();
  const [choice, setChoice] = useState(claim.projectId ?? (projects[0]?.id ?? '__new'));
  const [name, setName] = useState(claim.project ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    setBusy(true); setErr('');
    try {
      const to = choice === '__none' ? { none: true as const } : choice === '__new' ? { name: name.trim() } : { projectId: choice };
      const project = await moveClaimProject(claim.id, to);
      s.rbPatch(claim.id, { projectId: project?.id, projectName: project?.name, projectBy: 'hr' });
      for (const other of also) {
        await moveClaimProject(other.id, project ? { projectId: project.id } : { none: true });
        s.rbPatch(other.id, { projectId: project?.id, projectName: project?.name, projectBy: 'hr' });
      }
      onDone();
      s.flash(project ? `Moved to ${project.name}` : 'Taken out of its project');
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title={also.length ? `Move these ${also.length + 1} claims` : 'Move this claim'} onClose={() => !busy && onClose()}>
      <div style={{ fontSize: 13, color: 'var(--ink-2)', marginBottom: 12, lineHeight: 1.5 }}>
        {also.length ? <>{claim.name}’s {[claim, ...also].map((c) => c.type.toLowerCase()).join(', ')} claims, sent together</> : <>{claim.name}’s {claim.type.toLowerCase()} claim of {claim.amount}</>}{claim.project ? <>, typed as “{claim.project}”. Later claims typed the same way follow it.</> : '.'}
      </div>
      <label style={fieldLabel}>Project</label>
      <SelectBox value={choice} onChange={setChoice}>
        {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        <option value="__new">New project…</option>
        <option value="__none">No project</option>
      </SelectBox>
      {choice === '__new' && (
        <input autoFocus placeholder="Project name" value={name} onChange={(e) => setName(e.target.value)} style={{ ...inp, marginTop: 10 }} maxLength={80} />
      )}
      {err && <div style={{ color: 'var(--bad)', fontSize: 12.5, marginTop: 8 }}>{err}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
        <button className={btnClass()} style={btn('secondary', 'sm')} onClick={onClose} disabled={busy}>Cancel</button>
        <button className={btnClass('primary')} style={btn('primary', 'sm')} onClick={() => void save()} disabled={busy || (choice === '__new' && !name.trim())}>{busy ? 'Moving…' : 'Move'}</button>
      </div>
    </Dialog>
  );
}

/** A claim's receipts, one at a time, with the arrows (and ← →) between them. */
function ReceiptViewer({ claim, start, onClose }: { claim: Reimb; start: number; onClose: () => void }) {
  const files = claim.receipts ?? [];
  const [i, setI] = useState(Math.min(start, Math.max(0, files.length - 1)));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
      if (e.key === 'ArrowRight') setI((x) => Math.min(files.length - 1, x + 1));
      if (e.key === 'ArrowLeft') setI((x) => Math.max(0, x - 1));
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [files.length, onClose]);
  const f = files[i];
  if (!f) return null;
  const arrow = (dir: -1 | 1): CSSProperties => ({ ...btn('secondary', 'sm'), width: 36, padding: 0, opacity: (dir < 0 ? i > 0 : i < files.length - 1) ? 1 : 0.4 });
  return (
    <Dialog title={`${claim.name.split(' ')[0]}’s ${claim.type.toLowerCase()} receipt${files.length > 1 ? ` · ${i + 1} of ${files.length}` : ''}`} onClose={onClose} width={680}>
      <div style={{ position: 'absolute', top: 16, right: 16 }}><CloseButton onClose={onClose} /></div>
      {!f.url ? (
        <div style={{ height: 240, display: 'grid', placeItems: 'center', color: 'var(--ink-3)', border: '1px solid var(--line)', borderRadius: 12 }}>This file could not be loaded.</div>
      ) : f.pdf ? (
        <iframe title={f.name} src={f.url} style={{ display: 'block', width: '100%', height: '62vh', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)' }} />
      ) : (
        <img src={f.url} alt={f.name} style={{ display: 'block', maxWidth: '100%', maxHeight: '62vh', margin: '0 auto', borderRadius: 12, border: '1px solid var(--line)' }} />
      )}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, gap: 10 }}>
        <div style={{ display: 'flex', gap: 8 }}>
          {files.length > 1 && (
            <>
              <button style={arrow(-1)} className={btnClass()} onClick={() => setI(Math.max(0, i - 1))} aria-label="Previous receipt"><IconChevronLeft /></button>
              <button style={arrow(1)} className={btnClass()} onClick={() => setI(Math.min(files.length - 1, i + 1))} aria-label="Next receipt"><IconChevronRight /></button>
            </>
          )}
          <span style={{ fontSize: 12, color: 'var(--ink-3)', alignSelf: 'center', ...ellipsis, maxWidth: 300 }}>{f.name}</span>
        </div>
        {f.url && (
          <a href={f.url} target="_blank" rel="noreferrer" className={btnClass()} style={{ ...btn('secondary', 'sm'), textDecoration: 'none' }}>
            <IconExternal /> Open full size
          </a>
        )}
      </div>
    </Dialog>
  );
}
