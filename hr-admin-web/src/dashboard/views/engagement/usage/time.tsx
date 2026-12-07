// App usage › Time on the app: about how long each person had the app open on
// the dates picked, and how much of that was on games.
//
// Time on the app is an estimate the server makes from the app's own requests
// (two requests within five minutes are one sitting); time on games is counted
// by the game's page while it is on screen. Both start on the day they
// shipped: earlier days have no time, which is not the same as none spent.
import { useMemo, useState } from 'react';
import { StatusTabs } from '../../../ui';
import { IconDownload } from '../../../icons';
import { downloadCsv } from '../../../export';
import { Td, Th } from '../../lookUi';
import * as L from '../../look';
import { Card, Kpis, PeopleList } from './parts';
import type { Col, Person } from './parts';
import { dur, pct, plural, rangeLabel, sd } from './format';
import type { TabCtx } from './tabs';

const perDay = (p: Person) => (p.timedDays ? p.secs / p.timedDays : 0);

const COLS: Col[] = [
  ['Days used', (p) => p.timedDays],
  ['Time on the app', (p) => dur(p.secs)],
  ['A day', (p) => dur(perDay(p))],
  ['On games', (p) => (p.gameSecs ? dur(p.gameSecs) : <span className="ua-muted">—</span>)],
];

export function TimeTab({ c }: { c: TabCtx }) {
  const [by, setBy] = useState<'dept' | 'loc' | 'mgr'>('dept');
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
      <Card title="Time on the app" note="About how long each person had the app open, and how much of it was on games">
        <p className="ua-muted" style={{ margin: 0, fontSize: 13 }}>
          {timeSince
            ? `Time on the app is counted from ${sd(timeSince)}. Pick dates from then to see it.`
            : 'Time on the app is not counted yet. It starts the next time someone uses the app.'}
        </p>
      </Card>
    );
  }

  return (
    <Card title="Time on the app" note={`About how long each person had the app open · ${rangeLabel(from < timeSince ? timeSince : from, to)}`}>
      <Kpis items={[
        ['Total time', dur(total), plural(timed.length, 'person', 'people')],
        ['Average a day', dur(days ? total / days : 0), 'per person, on days they used the app'],
        ['On games', dur(games), games ? `${pct(Math.min(games, total), total)} of the time · ${plural(players, 'person', 'people')}` : 'nobody had a game open'],
        ['Most time', top ? top.name.split(' ')[0] : '—', top ? `${dur(top.secs)} over ${plural(top.timedDays, 'day')}` : ''],
      ]} />
      {from < timeSince && <p className="ua-note" style={{ marginTop: -4 }}>Counted since {sd(timeSince)}: earlier days in these dates have no time.</p>}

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
        <h4>People · {timed.length}<small>Most time first · names are shown to HR admins</small></h4>
        <div style={{ border: '1px solid var(--line)', borderRadius: 'var(--r)', overflow: 'hidden' }}>
          <PeopleList
            people={timed}
            nameOf={c.nameOf}
            cols={COLS}
            action={(shown) => (
              <button type="button" className="lk-btn" style={L.btnSm} onClick={() => exportCsv(shown)}><IconDownload size={14} stroke="currentColor" />Export</button>
            )}
          />
        </div>
      </div>
      <p className="ua-note">
        Time on the app is an estimate. It is worked out from when the app talks to the server, so a screen left open for more than five minutes without a tap isn’t counted.
        Time on games is counted while a game is on the screen.
      </p>
    </Card>
  );
}
