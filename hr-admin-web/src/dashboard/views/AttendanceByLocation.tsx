// Attendance by location (features.headcount), under Time Office: one row per location, one column per
// date, counting one thing at a time (present, absent, on leave, late, missed punch). A figure opens the
// names. The Company calendar is untouched: this is its own report.
import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { useStore } from '../store';
import { expandReport, getAttendanceReport } from '../../services/hrms';
import type { AttendanceReportDTO, ReportRow } from '../../services/hrms';
import { Card } from '../ui';
import { btn, btnClass, cellName } from '../ds';
import * as L from './look';
import { LabeledMulti, LabeledSelect } from './LabeledSelect';
import { MON, WD, addDays, dateOf, daysBetween, daysIn, todayISO } from './leaveDays';
import { PlantAttendanceSheet } from './PlantAttendanceSheet';
import { PLANT_SHEET_EVENT, PLANT_SHEET_KEY } from '../GoTo';

type Count = 'present' | 'absent' | 'leave' | 'late' | 'missed';
const COUNTS: [Count, string][] = [['present', 'Present'], ['absent', 'Absent'], ['leave', 'On leave'], ['late', 'Late'], ['missed', 'Missed punch']];
const counts = (r: ReportRow, c: Count) =>
  c === 'present' ? r.status === 'present' || r.status === 'half_day'
    : c === 'absent' ? r.status === 'absent'
      : c === 'leave' ? r.status === 'on_leave' || r.status === 'unpaid_leave'
        : c === 'late' ? r.late
          : r.status === 'missed_punch';
const NO_LOCATION = 'No location';
const MOST_DAYS = 62;
const memo = new Map<string, AttendanceReportDTO>();

const th: CSSProperties = { padding: '8px 10px', fontSize: 11, fontWeight: 500, letterSpacing: '.04em', color: 'var(--ink-3)', textAlign: 'right', whiteSpace: 'nowrap', borderBottom: '1px solid var(--line)', background: 'var(--surface)' };
const td: CSSProperties = { padding: '9px 10px', fontSize: 13.5, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', borderBottom: '1px solid var(--line)' };
const first: CSSProperties = { position: 'sticky', left: 0, zIndex: 1, textAlign: 'left', background: 'var(--surface)', minWidth: 170, maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis' };
const dateBox: CSSProperties = { appearance: 'none', border: 0, background: 'none', font: 'inherit', fontSize: 15, fontWeight: 500, color: 'var(--ink)', outline: 'none', padding: 0 };

export function AttendanceByLocation() {
  const s = useStore();
  const today = todayISO();
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const [locs, setLocs] = useState<string[]>([]);
  const [depts, setDepts] = useState<string[]>([]);
  const [count, setCount] = useState<Count>('present');
  const [report, setReport] = useState<AttendanceReportDTO | null>(memo.get(`${from}|${to}`) ?? null);
  const [failed, setFailed] = useState(false);
  const [list, setList] = useState<{ loc: string | null; date: string } | null>(null);
  // A location opened as its own sheet: its people down, the days across.
  const [sheet, setSheet] = useState<string | null>(() => { try { const asked = sessionStorage.getItem(PLANT_SHEET_KEY); sessionStorage.removeItem(PLANT_SHEET_KEY); return asked || null; } catch { return null; } });
  // The Go to box asks for a plant's sheet while this page is already open.
  useEffect(() => {
    const onAsk = (e: Event) => { const loc = (e as CustomEvent<string>).detail; if (loc) setSheet(loc); try { sessionStorage.removeItem(PLANT_SHEET_KEY); } catch { /* nothing kept */ } };
    window.addEventListener(PLANT_SHEET_EVENT, onAsk);
    return () => window.removeEventListener(PLANT_SHEET_EVENT, onAsk);
  }, []);

  useEffect(() => {
    let live = true;
    const key = `${from}|${to}`;
    setReport(memo.get(key) ?? null);
    setFailed(false);
    getAttendanceReport({ from, to })
      .then((r) => { memo.set(key, r); if (live) setReport(r); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [from, to]);

  // Everyone still at the company, with where they work and their department.
  const people = useMemo(() => {
    const byId = new Map<string, { name: string; code: string; dept: string; loc: string }>();
    for (const e of s.empRaw) {
      if (e.lifecycleStatus === 'offboarded' || e.lifecycleStatus === 'terminated') continue;
      byId.set(e.userId, { name: e.name, code: e.employeeId ?? '', dept: e.department || '', loc: e.location || report?.people[e.userId]?.location || NO_LOCATION });
    }
    return byId;
  }, [s.empRaw, report]);
  const byName = (a: string, b: string) => (a === NO_LOCATION ? 1 : b === NO_LOCATION ? -1 : a.localeCompare(b));
  const allLocs = useMemo(() => [...new Set([...people.values()].map((p) => p.loc))].sort(byName), [people]);
  const allDepts = useMemo(() => [...new Set([...people.values()].map((p) => p.dept).filter(Boolean))].sort(), [people]);
  const inScope = (p: { dept: string; loc: string }) => (locs.length === 0 || locs.includes(p.loc)) && (depts.length === 0 || depts.includes(p.dept));

  const dates = useMemo(() => daysIn(from, to), [from, to]);
  // Who counts, per location and date.
  const cells = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const r of report ? expandReport(report) : []) {
      const p = people.get(r.userId);
      if (!p || !inScope(p) || !counts(r, count)) continue;
      for (const key of [`${p.loc}|${r.date}`, `|${r.date}`]) m.set(key, [...(m.get(key) ?? []), r.userId]);
    }
    return m;
  }, [report, people, count, locs, depts]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = allLocs.filter((l) => locs.length === 0 || locs.includes(l));
  const onRoll = (loc: string | null) => [...people.values()].filter((p) => inScope(p) && (loc === null || p.loc === loc)).length;
  const label = COUNTS.find(([c]) => c === count)![1];
  const named = list ? (cells.get(`${list.loc ?? ''}|${list.date}`) ?? []).map((id) => ({ userId: id, ...people.get(id)! })).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const dayName = (d: string) => `${Number(d.slice(8))} ${MON[Number(d.slice(5, 7)) - 1]}`;

  const setRange = (f: string, t: string) => {
    if (!f || !t) return;
    const end = t > today ? today : t;
    const start = f > end ? end : f;
    setFrom(daysBetween(start, end) >= MOST_DAYS ? addDays(end, -(MOST_DAYS - 1)) : start);
    setTo(end);
  };
  const download = () => {
    const q = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const lines = [['Location', 'On roll', ...dates].map(q).join(',')];
    for (const loc of rows) lines.push([loc, onRoll(loc), ...dates.map((d) => cells.get(`${loc}|${d}`)?.length ?? 0)].map(q).join(','));
    lines.push(['Total', onRoll(null), ...dates.map((d) => cells.get(`|${d}`)?.length ?? 0)].map(q).join(','));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`﻿${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' }));
    a.download = `attendance-by-location-${label.toLowerCase().replace(/ /g, '-')}-${from}-to-${to}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const cell = (loc: string | null, d: string, strong = false) => {
    const n = cells.get(`${loc ?? ''}|${d}`)?.length ?? 0;
    const box: CSSProperties = strong ? { ...td, background: 'var(--surface-2)', borderBottom: 0 } : td;
    if (!report) return <td key={d} style={{ ...box, color: 'var(--ink-4)' }}>{failed ? '–' : '…'}</td>;
    if (n === 0) return <td key={d} style={{ ...box, color: 'var(--ink-4)' }}>–</td>;
    return (
      <td key={d} style={box}>
        <button type="button" onClick={() => setList({ loc, date: d })} aria-label={`${label}${loc ? ` at ${loc}` : ''} on ${dayName(d)}: ${n}`}
          style={{ border: 0, padding: 0, background: 'none', font: 'inherit', fontWeight: strong ? 600 : 400, color: 'var(--accent-ink)', cursor: 'pointer', fontVariantNumeric: 'tabular-nums' }}>{n.toLocaleString('en-IN')}</button>
      </td>
    );
  };

  return (
    <Card padded>
      <div className="ar-filters" style={{ alignItems: 'center' }}>
        <label className="ar-sel ar-date"><span>From</span><input type="date" value={from} max={to} onChange={(e) => setRange(e.target.value, to)} style={dateBox} /></label>
        <label className="ar-sel ar-date"><span>To</span><input type="date" value={to} min={from} max={today} onChange={(e) => setRange(from, e.target.value)} style={dateBox} /></label>
        {!sheet && <LabeledMulti label="Location" values={locs} onChange={setLocs} options={allLocs} all="All locations" />}
        <LabeledMulti label="Department" values={depts} onChange={setDepts} options={allDepts} all="All departments" />
        {!sheet && <LabeledSelect label="Count" value={count} onChange={(v) => setCount(v as Count)} options={COUNTS} />}
        <div style={{ flex: 1 }} />
        {(locs.length > 0 || depts.length > 0) && <button type="button" onClick={() => { setLocs([]); setDepts([]); }} className={btnClass()} style={btn('ghost', 'sm')}>Clear</button>}
        {!sheet && <button type="button" onClick={download} disabled={!report} className={btnClass()} style={btn('secondary', 'sm')}>Export (CSV)</button>}
      </div>
      {failed && !report && <div style={{ padding: '10px 2px', fontSize: 13.5, color: 'var(--ink-3)' }}>Attendance could not be read. Change a date to try again.</div>}
      {sheet && <PlantAttendanceSheet location={sheet} report={report} dates={dates} onBack={() => setSheet(null)} onPerson={(userId) => s.openProfile(userId)}
        people={[...people.entries()].filter(([, p]) => p.loc === sheet && (depts.length === 0 || depts.includes(p.dept))).map(([userId, p]) => ({ userId, name: p.name, code: p.code, dept: p.dept }))} />}
      {!sheet && <div style={{ overflowX: 'auto', border: '1px solid var(--line)', borderRadius: 14 }}>
        <table style={{ borderCollapse: 'separate', borderSpacing: 0, width: '100%' }}>
          <thead>
            <tr>
              <th style={{ ...th, ...first }}>LOCATION</th>
              <th style={th}>ON ROLL</th>
              {dates.map((d) => <th key={d} style={{ ...th, color: dateOf(d).getDay() === 0 ? 'var(--ink-4)' : th.color }}>{dayName(d).toUpperCase()}<br />{WD[dateOf(d).getDay()].toUpperCase()}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((loc) => (
              <tr key={loc}>
                <td style={{ ...td, ...first }}>
                  <button type="button" onClick={() => setSheet(loc)} title={`Open ${loc}: everyone's attendance, day by day`} style={{ ...cellName, border: 0, background: 'none', padding: 0, font: 'inherit', fontWeight: 500, color: 'var(--accent-ink)', cursor: 'pointer', textAlign: 'left', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{loc}</button>
                </td>
                <td style={td}>{onRoll(loc).toLocaleString('en-IN')}</td>
                {dates.map((d) => cell(loc, d))}
              </tr>
            ))}
            <tr>
              <td style={{ ...td, ...first, fontWeight: 600, background: 'var(--surface-2)', borderBottom: 0 }}>Total</td>
              <td style={{ ...td, fontWeight: 600, background: 'var(--surface-2)', borderBottom: 0 }}>{onRoll(null).toLocaleString('en-IN')}</td>
              {dates.map((d) => cell(null, d, true))}
            </tr>
          </tbody>
        </table>
      </div>}
      {list && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 70, background: 'var(--scrim)', display: 'grid', placeItems: 'center', padding: 16 }} onMouseDown={(e) => { if (e.target === e.currentTarget) setList(null); }}>
          <div role="dialog" aria-modal="true" aria-label={`${label}${list.loc ? ` at ${list.loc}` : ''} on ${dayName(list.date)}`} style={{ ...L.modalSheet, width: 'min(560px, 100%)', maxHeight: 'calc(100vh - 32px)', display: 'flex', flexDirection: 'column' }}>
            <div style={L.modalHeadBar}><div style={L.modalTitle}>{label} · {list.loc ?? 'All locations'} · {dayName(list.date)} · {named.length.toLocaleString('en-IN')}</div></div>
            <div style={{ ...L.modalBody, overflowY: 'auto' }}>
              {named.map((p, i) => (
                <button key={p.userId} type="button" onClick={() => { setList(null); s.openProfile(p.userId); }} style={{ display: 'flex', alignItems: 'baseline', gap: 10, width: '100%', padding: '9px 2px', border: 0, borderBottom: i === named.length - 1 ? 0 : '1px solid var(--line)', background: 'none', font: 'inherit', color: 'inherit', textAlign: 'left', cursor: 'pointer' }}>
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
