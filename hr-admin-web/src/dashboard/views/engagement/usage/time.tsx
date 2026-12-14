// App usage › Time on the app: how long people have the app open, by group.
//
// Averages only, never a total: per person over the dates picked, per person
// per day, and how much of it is games. Then the groups (department, location
// or manager) side by side, a graph of each picked group's time per person day
// by day, and everyone in order of how much they use the app (power users
// first). The two tables show ten rows to a page.
//
// "Per person" is per person who used the app in the dates picked; "a day" is
// per day in those dates since time was first counted. So a group's line on
// the graph averages out to its "a day" figure in the table above it.
//
// Time on the app is an estimate the server makes from the app's own requests;
// time on games is counted by the game's page while it is on screen. Both
// start on the day they shipped.
import { useEffect, useMemo, useRef, useState } from 'react';
import { getUsageTime } from '../../../../services/engagement-usage';
import { useLoad } from '../../../useLoad';
import { LoadError, StatusTabs } from '../../../ui';
import { IconDownload } from '../../../icons';
import { downloadCsv } from '../../../export';
import { Td, Th } from '../../lookUi';
import { Pager, usePaged } from '../../Pager';
import * as L from '../../look';
import { Card, Kpis, Who } from './parts';
import type { Person } from './parts';
import { addDays, daysBetween, dur, istToday, sd, sdw } from './format';
import type { TabCtx } from './tabs';

type By = 'dept' | 'loc' | 'mgr';
const BY_LABEL: Record<By, string> = { dept: 'Department', loc: 'Location', mgr: 'Manager' };

/** The most groups on the graph at once: one colour each, and there are eight. */
const MAX_LINES = 8;
const COLORS = Array.from({ length: MAX_LINES }, (_, i) => `var(--ua-s${i + 1})`);

type Group = { name: string; people: Person[]; users: Person[]; secs: number; games: number };

export function TimeTab({ c }: { c: TabCtx }) {
  const [by, setBy] = useState<By>('dept');
  const { from, to, timeSince } = c.summary;
  const P = c.people;

  const groups = useMemo(() => {
    const m = new Map<string, Group>();
    for (const p of P) {
      const name = by === 'mgr' ? (p.mgr ? c.nameOf(p.mgr) : 'No manager') : p[by] || 'Not set';
      let g = m.get(name);
      if (!g) m.set(name, (g = { name, people: [], users: [], secs: 0, games: 0 }));
      g.people.push(p);
      if (p.timedDays > 0) {
        g.users.push(p);
        g.secs += p.secs;
        g.games += p.gameSecs;
      }
    }
    // Most time per person first; groups nobody used the app in go last, biggest first.
    const per = (g: Group) => (g.users.length ? g.secs / g.users.length : -1);
    return [...m.values()].sort((a, b) => per(b) - per(a) || b.people.length - a.people.length || a.name.localeCompare(b.name));
  }, [P, by, c]);

  // Everyone, most time on the app first; people with none follow, by name.
  const ranked = useMemo(() => [...P].sort((a, b) => b.secs - a.secs || a.name.localeCompare(b.name)), [P]);
  // Ten to a page, back to the first page when the dates, the filters or the grouping change.
  const pageKey = `${from}|${to}|${c.dept}|${c.loc}`;
  const groupPages = usePaged(groups, `${pageKey}|${by}`);
  const peoplePages = usePaged(ranked, pageKey);

  if (!timeSince || to < timeSince) {
    return (
      <Card title="Time on the app">
        <p className="ua-muted" style={{ margin: 0, fontSize: 13 }}>
          {timeSince
            ? `Time on the app is counted from ${sd(timeSince)}. Pick dates from then to see it.`
            : 'Time on the app is not counted yet. It starts the next time someone uses the app.'}
        </p>
      </Card>
    );
  }

  // The days time could have been counted on, in the dates picked.
  const first = from < timeSince ? timeSince : from;
  const last = to < istToday() ? to : istToday();
  const dayCount = Math.max(1, daysBetween(first, last) + 1);
  const users = P.filter((p) => p.timedDays > 0);
  const total = users.reduce((n, p) => n + p.secs, 0);
  const games = users.reduce((n, p) => n + p.gameSecs, 0);
  const each = (secs: number, n: number) => (n ? dur(secs / n) : '—');

  return (
    <Card title="Time on the app">
      <Kpis items={[
        ['Opened the app', users.length, `of ${P.length}`],
        ['Avg per person', each(total, users.length), ''],
        ['Avg a day, per person', each(total, users.length * dayCount), ''],
        ['Games, avg per person', each(games, users.length), ''],
      ]} />

      <div className="ua-sec">
        <h4>
          By group
          <StatusTabs options={['dept', 'loc', 'mgr']} active={by} onSelect={setBy} labels={BY_LABEL} />
        </h4>
        <div className="ua-scroll">
          <table className="lk-t" style={L.table}>
            <thead>
              <tr>
                <Th>{BY_LABEL[by]}</Th>
                <Th right>People</Th>
                <Th right>Opened</Th>
                <Th right>Avg per person</Th>
                <Th right>Avg a day, per person</Th>
                <Th right>Games, avg per person</Th>
              </tr>
            </thead>
            <tbody>
              {groupPages.rows.map((g) => (
                <tr key={g.name}>
                  <Td>{g.name}</Td>
                  <Td right>{g.people.length}</Td>
                  <Td right>{g.users.length}</Td>
                  <Td right>{each(g.secs, g.users.length)}</Td>
                  <Td right>{each(g.secs, g.users.length * dayCount)}</Td>
                  <Td right>{each(g.games, g.users.length)}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager p={groupPages} />
      </div>

      <DayGraph key={by} by={by} groups={groups} from={first} to={last} />

      <div className="ua-sec">
        <h4>Power users</h4>
        <div className="ua-scroll">
          <table className="lk-t" style={L.table}>
            <thead>
              <tr>
                <Th width={48}>#</Th>
                <Th>Person</Th>
                <Th>Manager</Th>
                <Th right>Days used</Th>
                <Th right>Avg a day</Th>
                <Th right>Games, avg a day</Th>
              </tr>
            </thead>
            <tbody>
              {peoplePages.rows.map((p, i) => (
                <tr key={p.id}>
                  <Td muted>{peoplePages.first + i}</Td>
                  <Td><Who p={p} /></Td>
                  <Td muted>{p.mgr ? c.nameOf(p.mgr) : '—'}</Td>
                  <Td right>{p.timedDays}</Td>
                  <Td right>{p.timedDays ? dur(p.secs / dayCount) : '—'}</Td>
                  <Td right>{p.gameSecs ? dur(p.gameSecs / dayCount) : '—'}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager p={peoplePages} />
      </div>
    </Card>
  );
}

// ── day by day, a line per group ──────────────────────────────────────────

/** Minutes on an axis: "0", "15m", "1h", "1h 30m". */
function axisLabel(mins: number): string {
  if (mins <= 0) return '0';
  if (mins < 60) return `${mins}m`;
  return mins % 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins / 60}h`;
}

/** A round step that gives the axis about four ticks up to `maxMins`. */
function axisStep(maxMins: number): number {
  for (const s of [1, 2, 5, 10, 15, 30, 60, 120, 180, 240, 360, 480]) if (maxMins / s <= 4) return s;
  return 720;
}

const PAD = { top: 14, right: 30, bottom: 28, left: 46 };
const HEIGHT = 260;

/**
 * Time per person each day, a line per group picked. A group keeps its colour
 * for as long as it is picked: picking or dropping another never repaints it.
 * Hovering reads every picked group's value for that day.
 */
function DayGraph({ by, groups, from, to }: { by: By; groups: Group[]; from: string; to: string }) {
  const load = useLoad(() => getUsageTime(from, to), [from, to]);
  // Group name → its colour slot. The first five groups with any time start picked.
  const [slots, setSlots] = useState<Record<string, number>>(() =>
    Object.fromEntries(groups.filter((g) => g.users.length).slice(0, 5).map((g, i) => [g.name, i])));
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const measure = () => setWidth(Math.max(320, el.clientWidth));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const days = useMemo(() => {
    const out: string[] = [];
    for (let d = from; d <= to && out.length < 370; d = addDays(d, 1)) out.push(d);
    return out;
  }, [from, to]);

  const picked = groups.filter((g) => slots[g.name] !== undefined);
  const full = picked.length >= MAX_LINES;
  const toggle = (name: string) =>
    setSlots((s) => {
      if (s[name] !== undefined) {
        const rest = { ...s };
        delete rest[name];
        return rest;
      }
      const used = new Set(Object.values(s));
      const free = COLORS.findIndex((_, i) => !used.has(i));
      return free < 0 ? s : { ...s, [name]: free };
    });

  // Seconds per person each day, for each picked group: that day's time of the
  // group's people, over the people of the group who used the app in these dates.
  const series = useMemo(() => {
    const at = new Map(days.map((d, i) => [d, i]));
    const groupOf = new Map<string, number>();
    picked.forEach((g, gi) => g.users.forEach((p) => groupOf.set(p.id, gi)));
    const sums = picked.map(() => days.map(() => 0));
    for (const [id, day, secs] of load.data?.rows ?? []) {
      const gi = groupOf.get(id);
      const di = at.get(day);
      if (gi !== undefined && di !== undefined) sums[gi][di] += secs;
    }
    return picked.map((g, gi) => ({ g, color: COLORS[slots[g.name]], values: sums[gi].map((s) => (g.users.length ? s / g.users.length : 0)) }));
  // `picked` is derived from groups and slots.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, slots, days, load.data]);

  const maxMins = Math.max(1, ...series.flatMap((s) => s.values)) / 60;
  const step = axisStep(maxMins);
  const top = Math.max(step, Math.ceil(maxMins / step) * step);
  const ticks: number[] = [];
  for (let t = 0; t <= top; t += step) ticks.push(t);
  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (days.length === 1 ? plotW / 2 : (i / (days.length - 1)) * plotW);
  const y = (secs: number) => PAD.top + plotH - (secs / 60 / top) * plotH;
  const every = Math.max(1, Math.ceil(days.length / Math.max(2, Math.floor(plotW / 64))));
  const dots = days.length <= 31;

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const f = r.width ? (e.clientX - r.left) / r.width : 0;
    setHover(days.length === 1 ? 0 : Math.max(0, Math.min(days.length - 1, Math.round(f * (days.length - 1)))));
  };
  const tipLeft = hover === null ? 0 : x(hover);

  const exportCsv = () => {
    const rows = series.flatMap((s) => days.map((day, i) => ({ day, name: s.g.name, people: s.g.users.length, secs: s.values[i] })));
    downloadCsv(`time-on-app-by-${by}-${from}-to-${to}.csv`, [
      { header: 'Date', value: (r) => r.day },
      { header: BY_LABEL[by], value: (r) => r.name },
      { header: 'People who opened the app', value: (r) => r.people },
      { header: 'Time per person (minutes)', value: (r) => Math.round((r.secs / 60) * 10) / 10 },
    ], rows);
  };

  return (
    <div className="ua-sec">
      <h4>
        Day by day, per person
        {series.length > 0 && load.data && (
          <button type="button" className="lk-btn" style={L.btnSm} onClick={exportCsv}><IconDownload size={14} stroke="currentColor" />Export</button>
        )}
      </h4>
      <div className="ua-gl" role="group" aria-label={`${BY_LABEL[by]}s on the graph`}>
        {groups.map((g) => {
          const on = slots[g.name] !== undefined;
          return (
            <button
              key={g.name}
              type="button"
              className={`ua-gc${on ? ' on' : ''}`}
              aria-pressed={on}
              disabled={!on && (full || !g.users.length)}
              title={!on && full ? `Up to ${MAX_LINES} at a time` : undefined}
              onClick={() => toggle(g.name)}
            >
              <i style={{ background: on ? COLORS[slots[g.name]] : undefined }} />
              {g.name}
            </button>
          );
        })}
      </div>
      <div className="ua-graph" ref={box}>
        {load.state === 'error' ? (
          <LoadError onRetry={load.retry} />
        ) : !load.data ? (
          <p className="ua-muted" style={{ margin: 0, fontSize: 13, padding: '24px 0' }}>Loading…</p>
        ) : !series.length ? (
          <p className="ua-muted" style={{ margin: 0, fontSize: 13, padding: '24px 0' }}>Pick a group above.</p>
        ) : (
          <>
            <svg width={width} height={HEIGHT} role="img" aria-label={`Time on the app per person each day, ${series.map((s) => s.g.name).join(', ')}`}>
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={PAD.left} x2={width - PAD.right} y1={y(t * 60)} y2={y(t * 60)} className="ua-grid" />
                  <text x={PAD.left - 8} y={y(t * 60) + 4} textAnchor="end" className="ua-tick">{axisLabel(t)}</text>
                </g>
              ))}
              {days.map((d, i) => (i % every === 0 || days.length === 1 ? (
                <text key={d} x={x(i)} y={HEIGHT - 8} textAnchor="middle" className="ua-tick">{sd(d)}</text>
              ) : null))}
              {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + plotH} className="ua-cross" />}
              {series.map((s) => (
                <g key={s.g.name}>
                  {days.length > 1 && (
                    <polyline
                      points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')}
                      fill="none"
                      stroke={s.color}
                      strokeWidth={2}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                  )}
                  {s.values.map((v, i) => ((dots || i === days.length - 1 || i === hover) ? (
                    <circle key={days[i]} cx={x(i)} cy={y(v)} r={i === hover ? 5 : 4} fill={s.color} className="ua-dot" />
                  ) : null))}
                </g>
              ))}
              <rect
                x={PAD.left - 8}
                y={PAD.top}
                width={plotW + 16}
                height={plotH}
                fill="transparent"
                onPointerMove={onMove}
                onPointerLeave={() => setHover(null)}
              />
            </svg>
            {hover !== null && (
              <div className="ua-gtip" style={tipLeft > width / 2 ? { right: width - tipLeft + 12 } : { left: tipLeft + 12 }}>
                <b>{sdw(days[hover])}</b>
                {[...series].sort((a, b) => b.values[hover] - a.values[hover]).map((s) => (
                  <span key={s.g.name}>
                    <i style={{ background: s.color }} />
                    <strong>{dur(s.values[hover])}</strong>
                    {s.g.name}
                  </span>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
