// App usage › Time on the app: about how long each person had the app open on
// the dates picked, and how much of that was on games.
//
// Time on the app is an estimate the server makes from the app's own requests
// (two requests within five minutes are one sitting); time on games is counted
// by the game's page while it is on screen. Both start on the day they
// shipped: earlier days have no time, which is not the same as none spent.
import { useMemo, useState } from 'react';
import { getUsageTime } from '../../../../services/engagement-usage';
import { useLoad } from '../../../useLoad';
import { LoadError, SearchInput, StatusTabs } from '../../../ui';
import { IconDownload } from '../../../icons';
import { downloadCsv } from '../../../export';
import { Td, Th } from '../../lookUi';
import * as L from '../../look';
import { Card, Kpis, PeopleList, Who } from './parts';
import type { Col, Person } from './parts';
import { addDays, dur, durShort, istToday, pct, plural, sd } from './format';
import type { TabCtx } from './tabs';

const perDay = (p: Person) => (p.timedDays ? p.secs / p.timedDays : 0);

const COLS: Col[] = [
  ['Days used', (p) => p.timedDays],
  ['Time on the app', (p) => dur(p.secs)],
  ['A day', (p) => dur(perDay(p))],
  ['On games', (p) => (p.gameSecs ? dur(p.gameSecs) : <span className="ua-muted">—</span>)],
];

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dowOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

/**
 * Day by day: a row per person, a column per day (newest first), each cell
 * that person's time that day, on the app or on games. The first row adds
 * everyone up. Asked for only when this view is opened.
 */
function DayGrid({ people, from, to, nameOf }: { people: Person[]; from: string; to: string; nameOf: (id: string) => string }) {
  const [what, setWhat] = useState<'app' | 'games'>('app');
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const load = useLoad(() => getUsageTime(from, to), [from, to]);
  const at = what === 'app' ? 2 : 3;

  const days = useMemo(() => {
    const out: string[] = [];
    const last = to < istToday() ? to : istToday();
    for (let d = last; d >= from && out.length < 370; d = addDays(d, -1)) out.push(d);
    return out;
  }, [from, to]);
  const cells = useMemo(() => {
    const m = new Map<string, Map<string, [number, number]>>();
    for (const [id, day, app, games] of load.data?.rows ?? []) {
      let mine = m.get(id);
      if (!mine) m.set(id, (mine = new Map()));
      mine.set(day, [app, games]);
    }
    return m;
  }, [load.data]);
  const of = (p: Person, day: string) => cells.get(p.id)?.get(day)?.[at - 2] ?? 0;
  const totalOf = (p: Person) => days.reduce((n, d) => n + of(p, d), 0);

  const needle = q.trim().toLowerCase();
  const list = needle ? people.filter((p) => p.name.toLowerCase().includes(needle)) : people;
  const shown = all ? list : list.slice(0, 10);
  const everyone = days.map((d) => people.reduce((n, p) => n + of(p, d), 0));

  const exportCsv = () => {
    const rows: { p: Person; day: string; app: number; games: number }[] = [];
    for (const p of list) for (const day of [...days].reverse()) {
      const cell = cells.get(p.id)?.get(day);
      if (cell) rows.push({ p, day, app: cell[0], games: cell[1] });
    }
    downloadCsv(`time-on-app-day-by-day-${from}-to-${to}.csv`, [
      { header: 'Person', value: (r) => r.p.name },
      { header: 'Department', value: (r) => r.p.dept },
      { header: 'Location', value: (r) => r.p.loc },
      { header: 'Manager', value: (r) => (r.p.mgr ? nameOf(r.p.mgr) : '') },
      { header: 'Date', value: (r) => r.day },
      { header: 'Time on the app (minutes)', value: (r) => Math.round(r.app / 60) },
      { header: 'On games (minutes)', value: (r) => Math.round(r.games / 60) },
    ], rows);
  };

  return (
    <div className="ua-list" style={{ borderTop: 0 }}>
      <div className="ua-ptb">
        <SearchInput value={q} onChange={setQ} placeholder="Search a name" width={240} />
        <StatusTabs options={['app', 'games']} active={what} onSelect={setWhat} labels={{ app: 'On the app', games: 'On games' }} />
        <span className="sp" />
        {load.data && list.length > 0 && (
          <button type="button" className="lk-btn" style={L.btnSm} onClick={exportCsv}><IconDownload size={14} stroke="currentColor" />Export</button>
        )}
      </div>
      {load.state === 'error' ? (
        <LoadError onRetry={load.retry} />
      ) : !load.data ? (
        <p className="ua-muted" style={{ margin: 0, fontSize: 13 }}>Loading…</p>
      ) : !list.length ? (
        <p className="ua-muted" style={{ margin: 0, fontSize: 13 }}>{needle ? 'Nobody by that name.' : 'Nobody here.'}</p>
      ) : (
        <>
          <div className="ua-days">
            <table>
              <thead>
                <tr>
                  <th>Person</th>
                  <th className="tot">Total</th>
                  {days.map((d) => (
                    <th key={d} className={dowOf(d) === 0 || dowOf(d) === 6 ? 'we' : undefined}><small>{DOW[dowOf(d)]}</small>{sd(d)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {!needle && (
                  <tr className="all">
                    <td>Everyone · {people.length}</td>
                    <td className="tot">{durShort(everyone.reduce((n, v) => n + v, 0)) || '—'}</td>
                    {everyone.map((v, i) => <td key={days[i]} className={v ? undefined : 'none'}>{durShort(v) || '—'}</td>)}
                  </tr>
                )}
                {shown.map((p) => (
                  <tr key={p.id}>
                    <td><Who p={p} /></td>
                    <td className="tot">{durShort(totalOf(p)) || '—'}</td>
                    {days.map((d) => {
                      const v = of(p, d);
                      return <td key={d} className={v ? undefined : 'none'}>{durShort(v) || '—'}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {list.length > 10 && (
            <div style={{ marginTop: 10 }}>
              <button type="button" className="lk-ghost" style={L.btnGhost} onClick={() => setAll((v) => !v)}>
                {all ? 'Show fewer' : `Show all ${list.length}`}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function TimeTab({ c }: { c: TabCtx }) {
  const [by, setBy] = useState<'dept' | 'loc' | 'mgr'>('dept');
  const [view, setView] = useState<'total' | 'days'>('total');
  const { from, to, timeSince } = c.summary;
  const P = c.people;
  const timed = useMemo(() => P.filter((p) => p.timedDays > 0).sort((a, b) => b.secs - a.secs), [P]);
  const total = timed.reduce((n, p) => n + p.secs, 0);
  const days = timed.reduce((n, p) => n + p.timedDays, 0);
  const games = P.reduce((n, p) => n + p.gameSecs, 0);
  const players = P.filter((p) => p.gameSecs > 0).length;
  const top = timed[0];
  const groups = useMemo(() => {
    const m = new Map<string, { n: number; used: number; secs: number; days: number; games: number }>();
    for (const p of P) {
      const k = by === 'mgr' ? (p.mgr ? c.nameOf(p.mgr) : 'No manager') : p[by] || 'Not set';
      const g = m.get(k) ?? { n: 0, used: 0, secs: 0, days: 0, games: 0 };
      g.n += 1;
      if (p.timedDays > 0) g.used += 1;
      g.secs += p.secs;
      g.days += p.timedDays;
      g.games += p.gameSecs;
      m.set(k, g);
    }
    return [...m.entries()].sort((a, b) => b[1].secs - a[1].secs || b[1].n - a[1].n);
  }, [P, by, c]);

  const exportCsv = (rows: Person[]) =>
    downloadCsv(`time-on-app-${from}-to-${to}.csv`, [
      { header: 'Person', value: (p) => p.name },
      { header: 'Department', value: (p) => p.dept },
      { header: 'Location', value: (p) => p.loc },
      { header: 'Manager', value: (p) => (p.mgr ? c.nameOf(p.mgr) : '') },
      { header: 'Days used', value: (p) => p.timedDays },
      { header: 'Time on the app (minutes)', value: (p) => Math.round(p.secs / 60) },
      { header: 'A day (minutes)', value: (p) => Math.round(perDay(p) / 60) },
      { header: 'On games (minutes)', value: (p) => Math.round(p.gameSecs / 60) },
    ], rows);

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

  return (
    <Card title="Time on the app">
      <Kpis items={[
        ['Total time', dur(total), plural(timed.length, 'person', 'people')],
        ['Average a day', dur(days ? total / days : 0), 'per person, on days they used the app'],
        ['On games', dur(games), games ? `${pct(Math.min(games, total), total)} of the time · ${plural(players, 'person', 'people')}` : 'nobody had a game open'],
        ['Most time', top ? top.name.split(' ')[0] : '—', top ? `${dur(top.secs)} over ${plural(top.timedDays, 'day')}` : ''],
      ]} />

      <div className="ua-sec">
        <h4>
          By group
          <StatusTabs options={['dept', 'loc', 'mgr']} active={by} onSelect={setBy} labels={{ dept: 'Department', loc: 'Location', mgr: 'Manager' }} />
        </h4>
        <div className="ua-scroll">
          <table className="lk-t" style={L.table}>
            <thead>
              <tr>
                <Th>{by === 'dept' ? 'Department' : by === 'loc' ? 'Location' : 'Manager'}</Th>
                <Th right>People</Th>
                <Th right>Used the app</Th>
                <Th right>Total time</Th>
                <Th right>A day, per person</Th>
                <Th right>On games</Th>
              </tr>
            </thead>
            <tbody>
              {groups.map(([k, g]) => (
                <tr key={k}>
                  <Td>{k}</Td>
                  <Td right>{g.n}</Td>
                  <Td right>{g.used}</Td>
                  <Td right>{dur(g.secs)}</Td>
                  <Td right>{g.days ? dur(g.secs / g.days) : '—'}</Td>
                  <Td right>{g.games ? dur(g.games) : '—'}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="ua-sec">
        <h4>
          People · {timed.length}
          <StatusTabs options={['total', 'days']} active={view} onSelect={setView} labels={{ total: 'Total', days: 'Day by day' }} />
        </h4>
        <div style={{ border: '1px solid var(--line)', borderRadius: 'var(--r)', overflow: 'hidden' }}>
          {view === 'days' ? (
            <DayGrid people={timed} from={from < timeSince ? timeSince : from} to={to} nameOf={c.nameOf} />
          ) : (
            <PeopleList
              people={timed}
              nameOf={c.nameOf}
              cols={COLS}
              action={(shown) => (
                <button type="button" className="lk-btn" style={L.btnSm} onClick={() => exportCsv(shown)}><IconDownload size={14} stroke="currentColor" />Export</button>
              )}
            />
          )}
        </div>
      </div>
    </Card>
  );
}
