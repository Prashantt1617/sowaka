// Headcount today (features.headcount), on the Company calendar and the Payroll dashboard: how many people are
// on roll, how many came in today, how many are at work this minute and how many are on
// leave. A figure opens the same by location; a location's figure opens the names.
import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { useStore } from '../store';
import { expandReport, getAttendanceReport } from '../../services/hrms';
import type { AttendanceReportDTO } from '../../services/hrms';
import { Card, SummaryCard, Th } from '../ui';
import { btn, btnClass, cardTitle, cellName, TH, TILES, TR } from '../ds';
import * as L from './look';
import { todayISO } from './leaveDays';
import { PlantLink } from './plantRegister';
import { useAuth } from '../auth/AuthContext';

type Count = 'roll' | 'in' | 'now' | 'leave' | 'out';
const COUNTS: { key: Count; label: string }[] = [
  { key: 'roll', label: 'On roll' },
  { key: 'in', label: 'In today' },
  { key: 'now', label: 'Working now' },
  { key: 'leave', label: 'On leave' },
  { key: 'out', label: 'Not in' },
];
type Person = { userId: string; name: string; code: string; dept: string; loc: string; in: boolean; now: boolean; leave: boolean };
const NO_LOCATION = 'No location';
const num: CSSProperties = { textAlign: 'right', fontVariantNumeric: 'tabular-nums' };
const GRID = 'minmax(160px,1.6fr) repeat(5, minmax(84px,1fr))';
const is = (p: Person, c: Count) => (c === 'roll' ? true : c === 'in' ? p.in : c === 'now' ? p.now : c === 'leave' ? p.leave : !p.in && !p.leave);
const todayMemo = new Map<string, AttendanceReportDTO>();

/** Only where the company has the switch on. */
export function Headcount() {
  const { user } = useAuth();
  return user?.features?.headcount === true ? <HeadcountCard /> : null;
}

function HeadcountCard() {
  const s = useStore();
  const today = todayISO();
  const [report, setReport] = useState<AttendanceReportDTO | null>(todayMemo.get(today) ?? null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<{ loc: string | null; count: Count } | null>(null);

  useEffect(() => {
    let live = true;
    getAttendanceReport({ from: today, to: today })
      .then((r) => { todayMemo.set(today, r); if (live) { setReport(r); setFailed(false); } })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [today]);

  // Everyone still at the company, with today's punches and leave beside them.
  const people = useMemo(() => {
    const rows = new Map((report ? expandReport(report) : []).filter((r) => r.date === today).map((r) => [r.userId, r]));
    const out: Person[] = [];
    for (const e of s.empRaw) {
      if (e.lifecycleStatus === 'offboarded' || e.lifecycleStatus === 'terminated') continue;
      const r = rows.get(e.userId);
      // In today: a punch, or a day graded present without one (present by default, or HR's mark).
      const cameIn = !!r?.punchIn || r?.status === 'present' || r?.status === 'half_day';
      out.push({
        userId: e.userId, name: e.name, code: e.employeeId ?? '', dept: e.department || '', loc: e.location || report?.people[e.userId]?.location || NO_LOCATION,
        in: cameIn, now: cameIn && !r?.punchOut, leave: !cameIn && (r?.status === 'on_leave' || r?.status === 'unpaid_leave'),
      });
    }
    return out;
  }, [s.empRaw, report, today]);

  const total = (c: Count, loc?: string) => people.filter((p) => (loc === undefined || p.loc === loc) && is(p, c)).length;
  const locations = useMemo(() => [...new Set(people.map((p) => p.loc))].sort((a, b) => (a === NO_LOCATION ? 1 : b === NO_LOCATION ? -1 : a.localeCompare(b))), [people]);
  const known = report !== null;
  const figure = (c: Count, loc?: string) => (c === 'roll' || known ? total(c, loc).toLocaleString('en-IN') : failed ? '–' : '…');
  const named = list ? people.filter((p) => (list.loc === null || p.loc === list.loc) && is(p, list.count)).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const cell = (c: Count, loc: string | null, strong = false) => {
    const n = total(c, loc ?? undefined);
    if (c !== 'roll' && !known) return <span key={c} style={{ ...num, color: 'var(--ink-4)' }}>{failed ? '–' : '…'}</span>;
    if (n === 0) return <span key={c} style={{ ...num, color: 'var(--ink-4)' }}>–</span>;
    return <button key={c} type="button" onClick={() => setList({ loc, count: c })} aria-label={`${COUNTS.find((x) => x.key === c)!.label}${loc ? ` at ${loc}` : ''}: ${n}`} style={{ ...num, border: 0, padding: 0, background: 'none', font: 'inherit', fontWeight: strong ? 600 : 400, color: 'var(--accent-ink)', cursor: 'pointer' }}>{n.toLocaleString('en-IN')}</button>;
  };

  return (
    <Card padded>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <h2 style={cardTitle}>Headcount today</h2>
          <div style={{ flex: 1 }} />
          <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={btnClass()} style={btn('secondary', 'sm')}>{open ? 'Hide locations' : 'By location'}</button>
        </div>
        <div style={{ ...TILES, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
          {COUNTS.map((c) => <SummaryCard key={c.key} label={c.label} value={figure(c.key)} onClick={() => setOpen(true)} />)}
        </div>
        {open && (
          <div style={{ overflowX: 'auto' }}>
            <div style={{ minWidth: 640 }}>
              <div style={TH(GRID)}>
                <Th>LOCATION</Th>
                {COUNTS.map((c) => <Th key={c.key} align="right">{c.label.toUpperCase()}</Th>)}
              </div>
              {locations.map((loc) => (
                <div key={loc} style={TR(GRID)}>
                  <span style={{ ...cellName, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><PlantLink location={loc} /></span>
                  {COUNTS.map((c) => cell(c.key, loc))}
                </div>
              ))}
              <div style={{ ...TR(GRID, true), fontWeight: 600, background: 'var(--surface-2)', borderRadius: 12, marginTop: 6 }}>
                <span>Total</span>
                {COUNTS.map((c) => cell(c.key, null, true))}
              </div>
            </div>
          </div>
        )}
      </div>
      {list && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 70, background: 'var(--scrim)', display: 'grid', placeItems: 'center', padding: 16 }} onMouseDown={(e) => { if (e.target === e.currentTarget) setList(null); }}>
          <div role="dialog" aria-modal="true" aria-label={`${COUNTS.find((c) => c.key === list.count)!.label}${list.loc ? ` at ${list.loc}` : ''}`} style={{ ...L.modalSheet, width: 'min(560px, 100%)', maxHeight: 'calc(100vh - 32px)', display: 'flex', flexDirection: 'column' }}>
            <div style={L.modalHeadBar}><div style={L.modalTitle}>{COUNTS.find((c) => c.key === list.count)!.label} · {list.loc ?? 'All locations'} · {named.length.toLocaleString('en-IN')}</div></div>
            <div style={{ ...L.modalBody, overflowY: 'auto' }}>
              {named.map((p, i) => (
                <button key={p.userId} type="button" onClick={() => { setList(null); s.openProfile(p.userId); }} style={{ display: 'flex', alignItems: 'baseline', gap: 10, width: '100%', padding: '9px 2px', border: 0, borderBottom: i === named.length - 1 ? 0 : '1px solid var(--line)', background: 'none', font: 'inherit', textAlign: 'left', cursor: 'pointer' }}>
                  <span style={{ ...cellName, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
                  <span style={{ fontSize: 12.5, color: 'var(--ink-3)', whiteSpace: 'nowrap' }}>{[p.code, p.dept, list.loc === null ? p.loc : ''].filter(Boolean).join(' · ')}</span>
                </button>
              ))}
            </div>
            <div style={{ ...L.modalFootBar, justifyContent: 'flex-end' }}><button type="button" onClick={() => setList(null)} className={btnClass()} style={btn()}>Close</button></div>
          </div>
        </div>
      )}
    </Card>
  );
}
