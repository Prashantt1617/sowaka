// Setup › Performance › Appraisal months (company feature `appraisals`): which months appraisals happen
// in, the same every year or per financial year, and teams that follow months of their own. What it
// holds follows the "Sowaka appraisals" design (Setup › Appraisal months artboard); how it is drawn is
// the dashboard's own: cards, segmented control, chips, inputs, buttons and the modal from ui.tsx /
// ds.ts / look.ts, in the theme's colours. Saved to /admin/appraisals/settings.
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { useStore } from '../../store';
import { Card, SelectBox } from '../../ui';
import { SEG, btn, btnClass, cellMuted, segBtn } from '../../ds';
import { InfoTip } from '../InfoTip';
import { Modal } from '../kpiUi';
import * as L from '../look';
import '../look.css';
import { getAppraisalSettings, saveAppraisalSettings } from '../../../services/appraisals';
import type { AppraisalSettings } from '../../../services/appraisals';
import { MONTHS, MONTH_NAMES, fyKey, fyLabel, yearOfMonth } from '../../../../../backend/src/shared/appraisals';

/** The financial year running today (April to March). */
const thisFy = () => { const d = new Date(); return d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; };
const label: CSSProperties = { fontSize: 14, fontWeight: 600, color: 'var(--ink)', display: 'flex', alignItems: 'center', gap: 6 };
const monthBtn = (on: boolean): CSSProperties => ({ ...L.chip(on), height: 44, borderRadius: 14, justifyContent: 'center', fontSize: 13, fontWeight: on ? 500 : 400 });
const names = (ms: string[]) => ms.map((m) => MONTH_NAMES[m]).join(', ');

export function AppraisalMonths() {
  const { flash } = useStore();
  const [S, setS] = useState<AppraisalSettings | null>(null);
  const [saved, setSaved] = useState<AppraisalSettings | null>(null);
  const [teams, setTeams] = useState<string[]>([]);
  const [err, setErr] = useState('');
  const [fy, setFy] = useState(thisFy() + 1);
  const [saving, setSaving] = useState(false);
  const [edit, setEdit] = useState<{ i: number | null; team: string; months: string[] } | null>(null);

  useEffect(() => {
    let live = true;
    getAppraisalSettings().then((r) => {
      if (!live) return;
      const s = r.settings ?? { sameEveryYear: true, months: [], byFy: {}, teams: [] };
      setS(s); setSaved(s); setTeams(r.teams);
    }).catch((e: unknown) => { if (live) setErr(e instanceof Error ? e.message : 'Could not load the appraisal months'); });
    return () => { live = false; };
  }, []);
  if (!S) return <Card padded><div style={{ ...cellMuted, padding: 20 }}>{err || 'Loading…'}</div></Card>;

  const fys = [thisFy(), thisFy() + 1];
  const months = S.sameEveryYear ? S.months : (S.byFy[fyKey(fy)] ?? []);
  const setMonths = (ms: string[]) => setS(S.sameEveryYear ? { ...S, months: ms } : { ...S, byFy: { ...S.byFy, [fyKey(fy)]: ms } });
  const flip = (m: string) => setMonths(months.includes(m) ? months.filter((x) => x !== m) : MONTHS.filter((x) => x === m || months.includes(x)));
  const chosen = MONTHS.filter((m) => months.includes(m)).map((m) => `1 ${MONTH_NAMES[m]} ${yearOfMonth(fy, m)}`);
  const summary = chosen.length ? 'New salaries take effect from ' + chosen.join(' and ') + '.' : 'Pick at least one month.';
  // Turning "the same every year" off starts each year from the months picked so far.
  const sameEveryYear = (on: boolean) => setS(on
    ? { ...S, sameEveryYear: true, months: S.months.length ? S.months : (S.byFy[fyKey(fy)] ?? []) }
    : { ...S, sameEveryYear: false, byFy: Object.fromEntries(fys.map((y) => [fyKey(y), S.byFy[fyKey(y)]?.length ? S.byFy[fyKey(y)] : S.months])) });

  const save = () => {
    if (saving) return;
    setSaving(true);
    saveAppraisalSettings(S).then((s) => { setS(s); setSaved(s); flash('Appraisal months saved'); })
      .catch((e: unknown) => flash(e instanceof Error ? e.message : 'Could not save the appraisal months', 'error')).finally(() => setSaving(false));
  };
  const free = teams.filter((t) => !S.teams.some((x) => x.team === t));
  const saveTeam = () => {
    if (!edit || !edit.team || !edit.months.length) return;
    const row = { team: edit.team, months: MONTHS.filter((m) => edit.months.includes(m)) };
    setS({ ...S, teams: edit.i == null ? [...S.teams, row] : S.teams.map((t, i) => (i === edit.i ? row : t)) });
    setEdit(null);
  };

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'flex-start', animation: 'fade .2s ease both' }}>
      <div style={{ flex: '1 1 620px', minWidth: 0, maxWidth: 820, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <Card padded style={{ display: 'flex', flexDirection: 'column', gap: 26, padding: 24 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <div style={SEG} role="group" aria-label="Financial year">
              {fys.map((y) => <button key={y} type="button" aria-pressed={fy === y} onClick={() => setFy(y)} style={segBtn(fy === y)}>{fyLabel(y)}</button>)}
            </div>
            <span style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>Apr {fy} – Mar {fy + 1}</span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={label}>Appraisal months<InfoTip label="appraisal months" text="Each month you pick opens an appraisal cycle in Performance › Appraisals one month before it, so HR can set budgets and heads can recommend. New salaries take effect from that month’s payroll." /></div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(84px, 100%), 1fr))', gap: 8 }}>
              {MONTHS.map((m) => <button key={m} type="button" aria-pressed={months.includes(m)} aria-label={MONTH_NAMES[m]} onClick={() => flip(m)} style={monthBtn(months.includes(m))}>{m}</button>)}
            </div>
            <span style={{ fontSize: 12.5, color: chosen.length ? 'var(--ink-2)' : 'var(--warn)' }}>{summary}</span>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 13, color: 'var(--ink)', cursor: 'pointer' }}>
            <input type="checkbox" checked={S.sameEveryYear} onChange={(e) => sameEveryYear(e.target.checked)} style={{ width: 18, height: 18, accentColor: 'var(--accent)' }} />
            Use the same months every year
          </label>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={label}>Different months for a team<InfoTip label="team exceptions" text="A team listed here follows its own months instead of the company’s. Everyone else follows the months above." /></div>
            {S.teams.map((t, i) => (
              <div key={t.team} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: 12, fontSize: 13 }}>
                <span><span style={{ fontWeight: 500, color: 'var(--ink)' }}>{t.team}</span> <span style={{ color: 'var(--ink-2)' }}>· {names(t.months)}</span></span>
                <button type="button" onClick={() => setEdit({ i, team: t.team, months: t.months })} className={btnClass('ghost')} style={btn('ghost', 'sm')}>Edit</button>
              </div>
            ))}
            {free.length > 0 && <button type="button" onClick={() => setEdit({ i: null, team: free[0], months: [] })} className={btnClass('ghost')} style={{ ...btn('ghost', 'sm'), alignSelf: 'flex-start', paddingLeft: 0 }}>+ Add a team</button>}
          </div>
        </Card>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button type="button" onClick={() => setS(saved)} className={btnClass()} style={btn()}>Cancel</button>
          <button type="button" onClick={save} disabled={saving} className={btnClass('primary')} style={{ ...btn('primary'), opacity: saving ? 0.6 : 1 }}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
      <div style={{ ...L.note, flex: '0 1 300px', fontSize: 12.5, lineHeight: 1.6 }}>
        Setup only decides when appraisals happen. Budgets, how each team decides increments and the increments themselves are set when a cycle runs, in Performance › Appraisals. Each appraisal is scored on the formal reviews since the last one.
      </div>

      {edit && (
        <Modal title={edit.i == null ? 'Add a team' : edit.team} onClose={() => setEdit(null)} width={520}
          footer={<>
            {edit.i != null && <button type="button" onClick={() => { setS({ ...S, teams: S.teams.filter((_, i) => i !== edit.i) }); setEdit(null); }} className={btnClass('no')} style={{ ...btn('no'), marginRight: 'auto' }}>Remove</button>}
            <button type="button" onClick={() => setEdit(null)} className={btnClass()} style={btn()}>Cancel</button>
            <button type="button" onClick={saveTeam} className={btnClass('primary')} style={{ ...btn('primary'), opacity: edit.months.length ? 1 : 0.5 }}>Done</button>
          </>}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            {edit.i == null && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span style={L.label}>Team</span>
                <SelectBox value={edit.team} onChange={(v) => setEdit({ ...edit, team: v })}>{free.map((t) => <option key={t} value={t}>{t}</option>)}</SelectBox>
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span style={L.label}>Months</span>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 8 }}>
                {MONTHS.map((m) => { const on = edit.months.includes(m); return <button key={m} type="button" aria-pressed={on} aria-label={MONTH_NAMES[m]} onClick={() => setEdit({ ...edit, months: on ? edit.months.filter((x) => x !== m) : [...edit.months, m] })} style={{ ...monthBtn(on), height: 40 }}>{m}</button>; })}
              </div>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
