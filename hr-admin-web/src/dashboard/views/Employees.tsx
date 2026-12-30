import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { ETYPE } from '../theme';
import { Avatar, Loadable, Pill, SearchInput, SelectBox, SkeletonPage } from '../ui';
import type { Emp } from '../seed';
import { AddUserButton } from './AddUserButton';
import { EmployeeProfile, PROFILE_FOCUS, type ProfileFocus, type ProfileTab } from './EmployeeProfile';
import { Td, Th } from './kpiUi';
import { canOpen } from '../access';
import { useLifecycleOn } from '../lifecycleSwitch';
import { PreboardingList } from './lifecycle/PreboardingList';
import { PREBOARDING_LIST_KEY } from './lifecycle/preboardingLinks';
import { readHandoff } from './lifecycle/format';
import './people.css';
import { EMP_FIELDS, linkFit } from '../linkFilters';
import { LinkFilterChips } from './LinkFilterChips';

/** Waits for the shared lists this page reads before drawing it. */
export function Employees() {
  const s = useStore();
  return (
    <Loadable state={s.listState('employees')} onRetry={() => void s.reload()} skeleton={<SkeletonPage rows={8} cols={6} />}>
      <EmployeesBody />
    </Loadable>
  );
}

function EmployeesBody() {
  const s = useStore();
  const [selected, setSelected] = useState<Emp | null>(null);
  const [page, setPage] = useState(1);
  // The company's own people, or contractors' workers (anyone with a vendor): employees unless asked.
  const [kind, setKind] = useState<'employees' | 'contractors'>('employees');
  const [vendor, setVendor] = useState('all');
  const [place, setPlace] = useState('all');
  // Who the list shows: everyone working here (on notice included), only those on notice, those who left,
  // or those still to join (their pre-boarding profiles; where the employee lifecycle is on).
  const [who, setWho] = useState<'working' | 'notice' | 'left' | 'preboarding'>(() => (readHandoff(PREBOARDING_LIST_KEY) ? 'preboarding' : 'working'));
  const lifecycle = useLifecycleOn(Boolean(s.user?.dashboardAccess));
  const preboarding = lifecycle === true && canOpen(s.user, 'preboarding');
  const showPreboarding = who === 'preboarding' && preboarding;
  // The departments of those still to join, for the team filter while their list shows.
  const [preTeams, setPreTeams] = useState<string[]>([]);
  // Bumped when Add user › Confirm new user adds someone to join: their list loads again.
  const [preKey, setPreKey] = useState(0);
  // Opened from elsewhere (Suwi's links): which person, and on which tab.
  const [initialTab, setInitialTab] = useState<ProfileTab | undefined>(undefined);
  const [calendarMonth, setCalendarMonth] = useState<string | undefined>(undefined);
  const [focus, setFocus] = useState<ProfileFocus | undefined>(undefined);
  const req = s.profileRequest;
  useEffect(() => {
    if (!req) return;
    const e = s.emps.find((x) => x.id === req.userId);
    // A link opened in a new tab arrives before the people have loaded: wait for them.
    if (!e && !s.loaded) return;
    if (e) {
      const tabs: Record<string, ProfileTab> = { calendar: 'calendar', salary: 'salary', performance: 'performance', requests: 'requests', orgchart: 'orgchart', activity: 'activity', exit: 'exit' };
      setInitialTab(req.tab ? tabs[req.tab] : undefined);
      setCalendarMonth(req.month);
      setFocus(req.focus && (PROFILE_FOCUS as readonly string[]).includes(req.focus) ? (req.focus as ProfileFocus) : undefined);
      setSelected(e);
    }
    s.clearProfileRequest();
  }, [req, s]);

  // The live record, not the row as it was clicked: after an edit the store
  // reloads, and the profile has to show (and edit from) what was saved.
  const open = selected ? s.emps.find((x) => x.id === selected.id) ?? selected : null;
  if (open) return <EmployeeProfile key={open.id} emp={open} initialTab={initialTab} calendarMonth={calendarMonth} focus={focus} onBack={() => { setSelected(null); setInitialTab(undefined); setCalendarMonth(undefined); setFocus(undefined); }} onOpen={setSelected} />;

  // Departments actually present in this org, rather than a fixed list that
  // may name teams the company does not have.
  const teams = showPreboarding ? preTeams : [...new Set(s.emps.filter((e) => !s.emps.some((x) => x.vendor) || (kind === 'contractors' ? !!e.vendor : !e.vendor)).map((e) => e.team).filter((t) => t && t !== '—'))].sort();

  // People who have left (access ended after their last day) are kept out unless asked for;
  // those on notice still work here, so they stay, tagged.
  const hasContractors = s.emps.some((e) => e.vendor);
  const pool = !hasContractors ? s.emps : s.emps.filter((e) => (kind === 'contractors' ? !!e.vendor : !e.vendor));
  const vendors = [...new Set(s.emps.map((e) => e.vendor).filter((v): v is string => !!v))].sort();
  const places = [...new Set(s.emps.filter((e) => e.vendor).map((e) => e.location).filter((l) => l && l !== '—'))].sort();
  const working = pool.filter((e) => !e.exit?.left);
  const leftCount = pool.length - working.length;
  let rows = who === 'left' ? pool.filter((e) => e.exit?.left) : who === 'notice' ? working.filter((e) => e.exit) : working.slice();
  if (hasContractors && kind === 'contractors') {
    if (vendor !== 'all') rows = rows.filter((r) => r.vendor === vendor);
    if (place !== 'all') rows = rows.filter((r) => r.location === place);
  }
  const q = s.empSearch.trim().toLowerCase();
  if (q) rows = rows.filter((r) => r.name.toLowerCase().includes(q) || r.employeeId.toLowerCase().includes(q) || r.role.toLowerCase().includes(q) || r.fatherName.toLowerCase().includes(q));
  // Two people of the same name: the father's name beside each tells them apart.
  const nameCount = new Map<string, number>();
  for (const e of pool) { const k = e.name.trim().toLowerCase(); nameCount.set(k, (nameCount.get(k) ?? 0) + 1); }
  const shared = (name: string) => (nameCount.get(name.trim().toLowerCase()) ?? 0) > 1;
  if (s.empTeam !== 'all') rows = rows.filter((r) => r.team === s.empTeam);
  // A Suwi link's own filters (a manager's team, any field).
  const fitsLink = linkFit(s.linkFilters, 'employees', EMP_FIELDS, s.teamIds, (r) => r.id);
  rows = rows.filter(fitsLink);

  const PAGE_SIZE = 11; // first page ends after Meera Bose
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const curPage = Math.min(page, pageCount);
  const pageRows = rows.slice((curPage - 1) * PAGE_SIZE, curPage * PAGE_SIZE);
  const firstShown = rows.length === 0 ? 0 : (curPage - 1) * PAGE_SIZE + 1;
  const lastShown = (curPage - 1) * PAGE_SIZE + pageRows.length;

  return (
    <div>
      <div className="pd-head" style={{ justifyContent: 'flex-end', marginTop: -8 }}>
        <div className="pd-actions">
          {!showPreboarding && <button onClick={() => void exportEmployees(rows)} disabled={rows.length === 0} className="pd-btn"><IconExport /> Export list</button>}
          {/* Add user: Add existing user (the wizard), Create new offer or Confirm new user (one flow with Onboarding's). */}
          <AddUserButton onConfirmed={() => { if (preboarding) { setWho('preboarding'); setPreKey((n) => n + 1); } }} />
        </div>
      </div>

      <section className="pd-card">
        <div className="pd-toolbar pd-grow-search">
          <SearchInput value={s.empSearch} onChange={s.setEmpSearch} placeholder="Search name, ID or role…" width={280} />
          {!showPreboarding && <LinkFilterChips view="employees" fields={EMP_FIELDS} />}
          {!showPreboarding && hasContractors && (
            <div role="group" aria-label="Employees or contractors" style={{ display: 'inline-flex', padding: 3, borderRadius: 999, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
              {(['employees', 'contractors'] as const).map((k) => (
                <button key={k} type="button" aria-pressed={kind === k} onClick={() => { setKind(k); setPage(1); s.setEmpTeam('all'); }}
                  style={{ border: 0, borderRadius: 999, padding: '7px 14px', font: 'inherit', fontSize: 13, fontWeight: 500, cursor: 'pointer', background: kind === k ? 'var(--ink)' : 'transparent', color: kind === k ? 'var(--surface)' : 'var(--ink-2)' }}>
                  {k === 'employees' ? 'Employees' : 'Contractors'}
                </button>
              ))}
            </div>
          )}
          {!showPreboarding && hasContractors && kind === 'contractors' && (
            <>
              <SelectBox value={vendor} onChange={(v) => { setVendor(v); setPage(1); }}>
                <option value="all">All vendors</option>
                {vendors.map((v) => <option key={v} value={v}>{v}</option>)}
              </SelectBox>
              <SelectBox value={place} onChange={(v) => { setPlace(v); setPage(1); }}>
                <option value="all">All locations</option>
                {places.map((l) => <option key={l} value={l}>{l}</option>)}
              </SelectBox>
            </>
          )}
          {!(hasContractors && kind === 'contractors' && !showPreboarding) && <SelectBox value={s.empTeam} onChange={s.setEmpTeam}>
            <option value="all">All teams</option>
            {teams.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </SelectBox>}
          {(leftCount > 0 || working.some((e) => e.exit) || preboarding) && (
            <SelectBox value={showPreboarding ? 'preboarding' : who === 'preboarding' ? 'working' : who} onChange={(v) => {
              // Teams differ between the two lists: moving to or from Pre-boarding starts on All teams.
              if ((v === 'preboarding') !== showPreboarding) s.setEmpTeam('all');
              setWho(v as typeof who); setPage(1);
            }}>
              <option value="working">Working here</option>
              {(leftCount > 0 || working.some((e) => e.exit)) && <option value="notice">On notice</option>}
              {(leftCount > 0 || working.some((e) => e.exit)) && <option value="left">Left · {leftCount}</option>}
              {preboarding && <option value="preboarding">Pre-boarding</option>}
            </SelectBox>
          )}
        </div>
        {showPreboarding ? <PreboardingList key={preKey} search={s.empSearch} team={s.empTeam} onTeams={setPreTeams} /> : (
        <>
        <div className="pd-countline" style={{ marginBottom: 14 }}><b>{rows.length}</b> of {who === 'left' ? leftCount : working.length} {who === 'left' ? 'who left' : 'people'}</div>
        <div className="pd-tbl-wrap">
        <table className="pd-t">
          <thead>
            <tr>
              <Th>Employee</Th>
              <Th width="16%">Role</Th>
              <Th width="11%">{hasContractors && kind === 'contractors' ? 'Vendor' : 'Team'}</Th>
              <Th width="11%">Location</Th>
              <Th width={110}>Type</Th>
              <Th width="13%">Manager</Th>
              <Th width={120}>Joined</Th>
            </tr>
          </thead>
          <tbody>
            {pageRows.map((r) => (
              <tr key={r.id} className="phm-row pd-click" onClick={() => setSelected(r)}>
                <Td>
                  <span className="pd-who">
                    <Avatar name={r.name} size={34} font={14} src={r.photoUrl} />
                    <span className="txt">
                      <b>{r.name}</b>
                      <span className="sub">
                        {r.employeeId}{r.fatherName && shared(r.name) ? ` · Father: ${r.fatherName}` : ''}
                        {r.exit && <ExitTag exit={r.exit} />}
                      </span>
                    </span>
                  </span>
                </Td>
                <Td>{r.role}</Td>
                <Td>{hasContractors && kind === 'contractors' ? <span className="pd-tag">{r.vendor}</span> : r.team && r.team !== '—' ? <span className="pd-tag">{r.team}</span> : r.team}</Td>
                <Td>{r.location}</Td>
                <Td><Pill label={r.empType} tone={ETYPE[r.empType]} /></Td>
                <Td>{r.manager}</Td>
                <Td>
                  <span style={{ fontVariantNumeric: 'tabular-nums' }}>{r.joining}</span>
                </Td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="pd-empty">
                  No employees match your search.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </div>

      {rows.length > 0 && (
        <div className="pd-pager">
          <div style={{ whiteSpace: 'nowrap' }}>
            Showing {firstShown}–{lastShown} of {rows.length}
          </div>
          <div className="pages">
            <button onClick={() => setPage(curPage - 1)} disabled={curPage === 1}>
              ← Prev
            </button>
            {Array.from({ length: pageCount }, (_, i) => i + 1).filter((p) => Math.abs(p - curPage) <= 2).map((p) => (
              <button key={p} onClick={() => setPage(p)} className={p === curPage ? 'on' : undefined}>
                {p}
              </button>
            ))}
            <button onClick={() => setPage(curPage + 1)} disabled={curPage === pageCount}>
              Next →
            </button>
          </div>
        </div>
      )}
        </>
        )}
      </section>
    </div>
  );
}

function IconExport() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />
    </svg>
  );
}

/** The list as filtered on screen, as an Excel sheet. */
async function exportEmployees(rows: Emp[]) {
  // The spreadsheet library is large; it is fetched the first time someone exports.
  const XLSX = await import('xlsx');
  const ws = XLSX.utils.json_to_sheet(rows.map((e) => ({
    'Employee ID': e.employeeId,
    Name: e.name,
    "Father's name": e.fatherName,
    'Work email': e.email,
    Designation: e.role,
    Department: e.team,
    Vendor: e.vendor ?? '',
    Location: e.location,
    'Employment type': e.empType,
    'Reporting manager': e.manager,
    'Date of joining': e.joining,
  })));
  ws['!cols'] = [12, 24, 30, 22, 20, 14, 14, 22, 14].map((wch) => ({ wch }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Employees');
  XLSX.writeFile(wb, `employees-${new Date().toISOString().slice(0, 10)}.xlsx`);
}

/** "On notice · 31 Dec" while they work their notice, "Left · 31 Dec" after. */
function ExitTag({ exit }: { exit: { lastWorkingDay: string; left: boolean } }) {
  const day = new Date(`${exit.lastWorkingDay}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return (
    <span style={{ marginLeft: 8, padding: '1px 7px', borderRadius: 999, fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap',
      background: exit.left ? 'var(--surface-2)' : 'var(--warn-bg)', color: exit.left ? 'var(--ink-3)' : 'var(--warn)' }}>
      {exit.left ? 'Left' : 'On notice'} · {day}
    </span>
  );
}
