// Attendance by location › a location's sheet (30 Dec 2026, HR: "click a plant and its attendance opens, employee
// by employee, the way our salary sheet reads: the name, then the days"). People of one location down, the
// dates across, each day as the register's own mark (P, A, HD, W/O, C/OFF, OD, WFH, L, ML, H), totals at the
// end. A name opens the person's profile. From the report the page already has: no extra request.
import { useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import type { AttendanceReportDTO } from '../../services/hrms';
import { EmptyRow, SearchInput } from '../ui';
import { btn, btnClass, cellName } from '../ds';
import { MON, WD, dateOf } from './leaveDays';

type Tone = 'present' | 'half' | 'absent' | 'leave' | 'off' | 'holiday' | 'missed';
type Mark = { code: string; name: string; tone: Tone; times?: string };
export type SheetPerson = { userId: string; name: string; code: string; dept: string };

const TONE: Record<Tone, { bg: string; fg: string }> = {
  present: { bg: 'var(--ok-bg)', fg: 'var(--ok)' }, half: { bg: 'var(--warn-bg)', fg: 'var(--warn)' }, absent: { bg: 'var(--bad-bg)', fg: 'var(--bad)' },
  leave: { bg: 'var(--accent-soft)', fg: 'var(--accent-ink)' }, off: { bg: 'var(--surface-2)', fg: 'var(--ink-4)' }, holiday: { bg: 'var(--t-lilac)', fg: 'var(--t-lilac-i)' },
  missed: { bg: 'var(--t-peach)', fg: 'var(--warn)' },
};
const clock = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }) : '');

/** A graded day as the register writes it. `note` is what the register wrote beside the status ("On duty", "Comp-off"). */
function markOf(status: string, note: string | null, punchIn: string | null, punchOut: string | null): Mark {
  const n = (note ?? '').trim();
  const times = punchIn || punchOut ? `${clock(punchIn) || '–'} to ${clock(punchOut) || '–'}` : undefined;
  if (status === 'present') {
    if (/^work(ed)? from home$|^wfh$/i.test(n)) return { code: 'WFH', name: 'Work from home', tone: 'present', times };
    if (/^on duty$|^od$/i.test(n)) return { code: 'OD', name: 'On duty', tone: 'present', times };
    return { code: 'P', name: 'Present', tone: 'present', times };
  }
  if (status === 'half_day') return { code: 'HD', name: 'Half day', tone: 'half', times };
  if (status === 'absent') return { code: 'A', name: 'Absent', tone: 'absent' };
  if (status === 'missed_punch') return { code: 'MP', name: 'Missed punch', tone: 'missed', times };
  if (status === 'unpaid_leave') return { code: 'LWP', name: 'Leave without pay', tone: 'leave' };
  if (status === 'on_leave') return /^medical/i.test(n) ? { code: 'ML', name: 'Medical leave', tone: 'leave' } : { code: 'L', name: n && n !== 'Marked by HR' ? n : 'Leave', tone: 'leave' };
  if (status === 'holiday') return { code: 'H', name: n || 'Holiday', tone: 'holiday' };
  if (status === 'week_off') return /^comp[- ]?off$/i.test(n) ? { code: 'C/OFF', name: 'Comp-off', tone: 'off' } : { code: 'W/O', name: 'Week off', tone: 'off' };
  return { code: status, name: status, tone: 'off' };
}

const TOTALS: { key: string; head: string; title: string; has: (m: Mark) => number }[] = [
  { key: 'p', head: 'P', title: 'Present (with on duty and work from home)', has: (m) => (m.tone === 'present' ? 1 : 0) },
  { key: 'hd', head: 'HD', title: 'Half days', has: (m) => (m.tone === 'half' ? 1 : 0) },
  { key: 'a', head: 'A', title: 'Absent', has: (m) => (m.tone === 'absent' ? 1 : 0) },
  { key: 'l', head: 'L', title: 'Leave', has: (m) => (m.tone === 'leave' ? 1 : 0) },
  { key: 'wo', head: 'W/O', title: 'Week offs and comp-offs', has: (m) => (m.tone === 'off' ? 1 : 0) },
  { key: 'h', head: 'H', title: 'Holidays', has: (m) => (m.tone === 'holiday' ? 1 : 0) },
];

const th: CSSProperties = { padding: '8px 4px', fontSize: 11, fontWeight: 500, letterSpacing: '.02em', color: 'var(--ink-3)', textAlign: 'center', whiteSpace: 'nowrap', borderBottom: '1px solid var(--line)', background: 'var(--surface)', position: 'sticky', top: 0, zIndex: 2 };
const td: CSSProperties = { padding: '5px 3px', fontSize: 12, textAlign: 'center', whiteSpace: 'nowrap', borderBottom: '1px solid var(--line)' };
const first: CSSProperties = { position: 'sticky', left: 0, zIndex: 1, textAlign: 'left', background: 'var(--surface)', minWidth: 200, maxWidth: 260, padding: '7px 12px' };
const chip = (t: Tone): CSSProperties => ({ display: 'inline-block', minWidth: 30, padding: '4px 4px', borderRadius: 7, background: TONE[t].bg, color: TONE[t].fg, fontWeight: 600, fontSize: 11.5, lineHeight: 1.2 });

export function PlantAttendanceSheet({ location, report, people, dates, onBack, onPerson, locations, onLocation }: {
  location: string; report: AttendanceReportDTO | null; people: SheetPerson[]; dates: string[];
  onBack: () => void; onPerson: (userId: string) => void;
  /** Every location, so the name is a picker: another plant's register opens without going back. */
  locations?: string[]; onLocation?: (location: string) => void;
}) {
  const [search, setSearch] = useState('');
  // Each person's days in the range, as marks.
  const marks = useMemo(() => {
    const m = new Map<string, Mark>();
    if (!report) return m;
    const mine = new Set(people.map((p) => p.userId));
    for (const [userId, date, status, , punchIn, punchOut, note] of report.days) if (mine.has(userId)) m.set(`${userId}|${date}`, markOf(status, note, punchIn, punchOut));
    for (const off of report.offDays ?? []) if (mine.has(off[0])) m.set(`${off[0]}|${off[1]}`, markOf(off[2], off[3] ?? null, null, null));
    return m;
  }, [report, people]);
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = useMemo(() => [...people].sort((a, b) => a.name.localeCompare(b.name)).filter((p) => { const text = `${p.name} ${p.code} ${p.dept}`.toLowerCase(); return words.every((w) => text.includes(w)); }), [people, search]); // eslint-disable-line react-hooks/exhaustive-deps
  const totalsOf = (userId: string) => TOTALS.map((t) => dates.reduce((n, d) => { const m = marks.get(`${userId}|${d}`); return n + (m ? t.has(m) : 0); }, 0));
  const dayTotal = (d: string) => shown.reduce((n, p) => { const m = marks.get(`${p.userId}|${d}`); return n + (m && (m.tone === 'present' || m.tone === 'half') ? 1 : 0); }, 0);
  const span = dates.length ? `${Number(dates[0].slice(8))} ${MON[Number(dates[0].slice(5, 7)) - 1]} to ${Number(dates[dates.length - 1].slice(8))} ${MON[Number(dates[dates.length - 1].slice(5, 7)) - 1]} ${dates[dates.length - 1].slice(0, 4)}` : '';

  const download = async () => {
    // The spreadsheet library is large; it is fetched the first time someone exports.
    const XLSX = await import('xlsx');
    const aoa: (string | number)[][] = [[`${location}: attendance`], [span], [], ['Employee Number', 'Employee Name', 'Department', ...dates.map((d) => `${Number(d.slice(8))} ${WD[dateOf(d).getDay()]}`), ...TOTALS.map((t) => t.head)],
      ...shown.map((p) => [p.code, p.name, p.dept, ...dates.map((d) => marks.get(`${p.userId}|${d}`)?.code ?? ''), ...totalsOf(p.userId)]),
      ['', 'Present on the day', '', ...dates.map(dayTotal)]];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [{ wch: 16 }, { wch: 28 }, { wch: 20 }, ...dates.map(() => ({ wch: 7 })), ...TOTALS.map(() => ({ wch: 6 }))];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, location.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
    XLSX.writeFile(wb, `Attendance - ${location} - ${dates[0]} to ${dates[dates.length - 1]}.xlsx`);
  };

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', margin: '4px 0 14px' }}>
        <button type="button" onClick={onBack} className={btnClass()} style={btn('ghost', 'sm')}>← All locations</button>
        {locations && onLocation ? (
          <label style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', height: 36, padding: '0 10px 0 14px', borderRadius: 999, border: '1px solid var(--line-2)', background: 'var(--surface)', cursor: 'pointer' }}>
            <select aria-label="Location" value={location} onChange={(e) => onLocation(e.target.value)}
              style={{ appearance: 'none', WebkitAppearance: 'none', border: 0, outline: 'none', background: 'none', font: 'inherit', fontSize: 16, fontWeight: 600, letterSpacing: '-.01em', color: 'var(--ink)', padding: '0 22px 0 0', cursor: 'pointer' }}>
              {[...new Set([...locations, location])].map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--ink-2)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ position: 'absolute', right: 10, pointerEvents: 'none' }}><path d="m6 9 6 6 6-6" /></svg>
          </label>
        ) : <span style={{ fontSize: 16, fontWeight: 600, letterSpacing: '-.01em' }}>{location}</span>}
        <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>{people.length} {people.length === 1 ? 'person' : 'people'} · {span}</span>
        <span style={{ flex: 1 }} />
        <SearchInput value={search} onChange={setSearch} placeholder="Search name or ID…" width={240} />
        <button type="button" onClick={() => void download()} disabled={!report} className={btnClass()} style={btn('secondary', 'sm')}>Export (Excel)</button>
      </div>
      <div style={{ overflow: 'auto', maxHeight: 'calc(100vh - 290px)', border: '1px solid var(--line)', borderRadius: 14 }}>
        <table style={{ borderCollapse: 'separate', borderSpacing: 0, width: '100%' }}>
          <thead>
            <tr>
              <th style={{ ...th, ...first, zIndex: 3 }}>EMPLOYEE</th>
              {dates.map((d) => { const sun = dateOf(d).getDay() === 0; return <th key={d} style={{ ...th, color: sun ? 'var(--ink-4)' : th.color, minWidth: 38 }}>{Number(d.slice(8))}<br />{WD[dateOf(d).getDay()].slice(0, 2).toUpperCase()}</th>; })}
              {TOTALS.map((t) => <th key={t.key} title={t.title} style={{ ...th, minWidth: 34, borderLeft: t.key === 'p' ? '1px solid var(--line)' : undefined }}>{t.head}</th>)}
            </tr>
          </thead>
          <tbody>
            {!report && <tr><td colSpan={dates.length + TOTALS.length + 1}><EmptyRow text="Reading the attendance…" /></td></tr>}
            {report && shown.length === 0 && <tr><td colSpan={dates.length + TOTALS.length + 1}><EmptyRow text={people.length ? 'No one matches.' : 'Nobody is at this location.'} /></td></tr>}
            {report && shown.map((p) => {
              const totals = totalsOf(p.userId);
              return (
                <tr key={p.userId}>
                  <td style={{ ...td, ...first }}>
                    <button type="button" onClick={() => onPerson(p.userId)} title="Open the profile" style={{ border: 0, background: 'none', padding: 0, font: 'inherit', textAlign: 'left', cursor: 'pointer', display: 'block', width: '100%' }}>
                      <span style={{ ...cellName, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
                      <span style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{[p.code, p.dept].filter(Boolean).join(' · ') || '—'}</span>
                    </button>
                  </td>
                  {dates.map((d) => {
                    const m = marks.get(`${p.userId}|${d}`);
                    return <td key={d} style={td} title={m ? `${Number(d.slice(8))} ${MON[Number(d.slice(5, 7)) - 1]} · ${m.name}${m.times ? ` · ${m.times}` : ''}` : undefined}>{m ? <span style={chip(m.tone)}>{m.code}</span> : <span style={{ color: 'var(--ink-4)' }}>·</span>}</td>;
                  })}
                  {totals.map((n, i) => <td key={TOTALS[i].key} style={{ ...td, fontVariantNumeric: 'tabular-nums', fontWeight: 500, color: n ? 'var(--ink)' : 'var(--ink-4)', borderLeft: i === 0 ? '1px solid var(--line)' : undefined }}>{n || '–'}</td>)}
                </tr>
              );
            })}
            {report && shown.length > 0 && (
              <tr>
                <td style={{ ...td, ...first, fontWeight: 600, background: 'var(--surface-2)', borderBottom: 0 }}>Present on the day</td>
                {dates.map((d) => <td key={d} style={{ ...td, fontWeight: 600, fontVariantNumeric: 'tabular-nums', background: 'var(--surface-2)', borderBottom: 0 }}>{dayTotal(d) || '–'}</td>)}
                {TOTALS.map((t) => <td key={t.key} style={{ ...td, background: 'var(--surface-2)', borderBottom: 0 }} />)}
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
