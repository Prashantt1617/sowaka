// Time office › Attendance register (features.headcount; 30 Dec 2026, HR: "click a plant and its attendance
// opens, employee by employee, the way our salary sheet reads", kept on a page of its own so Attendance by
// location stays as it was). A month; the locations as cards; a location opens its register: people down, the
// days across, each day as the register's own mark, totals at the end.
import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { useStore } from '../store';
import { getAttendanceReport } from '../../services/hrms';
import type { AttendanceReportDTO } from '../../services/hrms';
import { Card, EmptyRow } from '../ui';
import { MON, daysIn, todayISO } from './leaveDays';
import { PlantAttendanceSheet } from './PlantAttendanceSheet';
import { NO_LOCATION, PLANT_SHEET_EVENT, plantName, takePlantAsk } from './plantRegister';
import type { PlantAsk } from './plantRegister';

const memo = new Map<string, AttendanceReportDTO>();
const monthBox: CSSProperties = { appearance: 'none', border: 0, background: 'none', font: 'inherit', fontSize: 15, fontWeight: 500, color: 'var(--ink)', outline: 'none', padding: 0 };
const lastDayOf = (month: string) => { const [y, m] = month.split('-').map(Number); return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`; };

export function AttendanceRegister() {
  const s = useStore();
  const today = todayISO();
  // A plant asked for from elsewhere (the Go to box, Attendance by location, a costing page…) opens straight away, on its month.
  const [asked] = useState(takePlantAsk);
  const monthOf = (m?: string) => (m && m <= today.slice(0, 7) ? m : today.slice(0, 7));
  const [month, setMonth] = useState(() => monthOf(asked?.month));
  const from = `${month}-01`;
  const to = lastDayOf(month) > today ? today : lastDayOf(month);
  const [report, setReport] = useState<AttendanceReportDTO | null>(memo.get(month) ?? null);
  const [failed, setFailed] = useState(false);
  const [sheet, setSheet] = useState<string | null>(asked?.location ?? null);
  useEffect(() => {
    const onAsk = (e: Event) => { const ask = (e as CustomEvent<PlantAsk>).detail; takePlantAsk(); if (!ask?.location) return; setSheet(ask.location); if (ask.month) setMonth(monthOf(ask.month)); };
    window.addEventListener(PLANT_SHEET_EVENT, onAsk);
    return () => window.removeEventListener(PLANT_SHEET_EVENT, onAsk);
  }, []);

  useEffect(() => {
    let live = true;
    setReport(memo.get(month) ?? null);
    setFailed(false);
    if (from > today) return;
    getAttendanceReport({ from, to })
      .then((r) => { memo.set(month, r); if (live) setReport(r); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [month]); // eslint-disable-line react-hooks/exhaustive-deps

  // Everyone still at the company, with where they work.
  const people = useMemo(() => {
    const out: { userId: string; name: string; code: string; dept: string; loc: string }[] = [];
    for (const e of s.empRaw) {
      if (e.lifecycleStatus === 'offboarded' || e.lifecycleStatus === 'terminated') continue;
      out.push({ userId: e.userId, name: e.name, code: e.employeeId ?? '', dept: e.department || '', loc: plantName([e.location, report?.people[e.userId]?.location].find((x) => x && x !== '—')) });
    }
    return out;
  }, [s.empRaw, report]);
  const dates = useMemo(() => (from > today ? [] : daysIn(from, to)), [from, to, today]);
  // Per location: who is there, and how many were present on the last day that has attendance.
  const places = useMemo(() => {
    const locOf = new Map(people.map((p) => [p.userId, p.loc]));
    const present = new Map<string, Map<string, number>>();
    let last = '';
    for (const [userId, date, status] of report?.days ?? []) {
      if (status !== 'present' && status !== 'half_day') continue;
      const loc = locOf.get(userId); if (!loc) continue;
      const by = present.get(loc) ?? new Map<string, number>();
      by.set(date, (by.get(date) ?? 0) + 1); present.set(loc, by);
      if (date > last) last = date;
    }
    const count = new Map<string, number>();
    for (const p of people) count.set(p.loc, (count.get(p.loc) ?? 0) + 1);
    const rows = [...count].map(([loc, n]) => {
      const by = present.get(loc); const day = by ? [...by.keys()].sort().pop()! : '';
      return { loc, people: n, day, present: day ? by!.get(day)! : 0 };
    }).sort((a, b) => (a.loc === NO_LOCATION ? 1 : b.loc === NO_LOCATION ? -1 : a.loc.localeCompare(b.loc)));
    return rows;
  }, [people, report]);
  const dayName = (d: string) => `${Number(d.slice(8))} ${MON[Number(d.slice(5, 7)) - 1]}`;

  return (
    <Card padded>
      <div className="ar-filters" style={{ alignItems: 'center' }}>
        <label className="ar-sel ar-date"><span>Month</span><input type="month" value={month} max={today.slice(0, 7)} onChange={(e) => { if (e.target.value) setMonth(e.target.value); }} style={monthBox} /></label>
      </div>
      {failed && !report && <div style={{ padding: '10px 2px', fontSize: 13.5, color: 'var(--ink-3)' }}>Attendance could not be read. Change the month to try again.</div>}
      {sheet ? (
        <PlantAttendanceSheet key={sheet} location={sheet} report={report} dates={dates} onBack={() => setSheet(null)} onPerson={(userId) => s.openProfile(userId)}
          locations={places.map((p) => p.loc)} onLocation={setSheet}
          people={people.filter((p) => p.loc === sheet).map((p) => ({ userId: p.userId, name: p.name, code: p.code, dept: p.dept }))} />
      ) : places.length === 0 ? <EmptyRow text="Nobody to show." /> : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 12 }}>
          {places.map((p) => (
            <button key={p.loc} type="button" onClick={() => setSheet(p.loc)} className="ds-tile" title={`Open the register of ${p.loc}`}
              style={{ textAlign: 'left', padding: '16px 18px', borderRadius: 16, border: '1px solid var(--line)', background: 'var(--surface)', font: 'inherit', color: 'var(--ink)', cursor: 'pointer', display: 'grid', gap: 6 }}>
              <span style={{ fontSize: 15.5, fontWeight: 600, letterSpacing: '-.01em' }}>{p.loc}</span>
              <span style={{ fontSize: 13, color: 'var(--ink-2)' }}>{p.people.toLocaleString('en-IN')} {p.people === 1 ? 'person' : 'people'}</span>
              <span style={{ fontSize: 13, color: p.day ? 'var(--ok)' : 'var(--ink-4)', fontVariantNumeric: 'tabular-nums' }}>{!report ? (failed ? '–' : '…') : p.day ? `${p.present.toLocaleString('en-IN')} present on ${dayName(p.day)}` : 'No attendance this month'}</span>
            </button>
          ))}
        </div>
      )}
    </Card>
  );
}
