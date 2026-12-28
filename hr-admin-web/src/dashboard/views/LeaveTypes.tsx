import { Card } from '../ui';
// A leave type as the shift template editor edits it — what accrues each month,
// when it can be applied for, and what happens to an unused balance when the
// year is processed.
//
// The year-end order is fixed: carry forward up to a limit, then encash what is
// left, and anything still remaining lapses. Lapse is the tail of the other
// two, so it is shown rather than set — asking for it again as a choice is what
// made the earlier draft confusing.
//
// Leave without pay is a switch on the type, HR's alone: such a type has no
// balance, so none of the accrual or year-end questions are asked for it.
import { useState, type CSSProperties, type ReactNode } from 'react';
import type { LeaveTypeRule } from '../../services/hrms';
import { useAuth } from '../auth/AuthContext';

const RESET_OPTIONS: { value: LeaveTypeRule['resetOn']; label: string }[] = [
  { value: 'monthly', label: 'End of every month' },
  { value: 'calendar_year', label: 'End of calendar year' },
  { value: 'financial_year', label: 'End of financial year' },
];
const ENCASH_OPTIONS: { value: LeaveTypeRule['encashment']; label: string }[] = [
  { value: 'all', label: 'Encash all of it' },
  { value: 'limit', label: 'Encash up to a limit' },
  { value: 'none', label: 'Nothing — it lapses' },
];
const SWATCH: Record<string, string> = {
  sick: 'var(--bad)',
  casual: 'var(--t-sky-i)',
  earned: 'var(--ok)',
  comp_off: 'var(--warn)',
};
/** Types HR adds share one colour; the four built in keep theirs. */
const swatchFor = (key: string) => SWATCH[key] ?? 'var(--t-lilac-i)';

/** 'Emergency Leave' -> 'emergency', the same slug the server would make. */
function leaveKeyFrom(name: string): string {
  return name
    .toLowerCase()
    .replace(/\bleaves?\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, 'l_$1')
    .slice(0, 32);
}

/** 'Leave without pay', 'Unpaid leave', 'LWP', 'Loss of pay': a name that says it is unpaid. */
const UNPAID_NAME = /\b(without pay|unpaid|lwp|loss of pay)\b/i;

/**
 * A new type opens with nothing accrued and a plain window; HR fills in the rest.
 * One named as leave without pay starts with the switch on: left paid, it would
 * have no days to its name and employees would never see it.
 */
function newLeaveType(name: string, key: string): LeaveTypeRule {
  return {
    key, name, perMonth: 0, resetOn: 'calendar_year', carryForwardDays: 0, encashment: 'none',
    encashLimitDays: 0, advanceDays: 30, allowBackdated: true, backdatedDays: 3, active: true,
    ...(UNPAID_NAME.test(name) ? { unpaid: true } : {}),
  };
}

/**
 * Adds a leave type by name. Its key is made from the name and kept for good,
 * so renaming it later never orphans leave already taken.
 */
export function AddLeaveType({ existing, onAdd }: { existing: LeaveTypeRule[]; onAdd: (row: LeaveTypeRule) => void }) {
  const [name, setName] = useState('');
  const trimmed = name.trim();
  const base = leaveKeyFrom(trimmed);
  const taken = new Set(existing.map((t) => t.key));
  // A suffixed key must still fit the server's 32-character limit.
  let key = base;
  for (let n = 2; taken.has(key); n += 1) key = `${base.slice(0, 32 - `_${n}`.length)}_${n}`;
  const clash = existing.some((t) => t.name.trim().toLowerCase() === trimmed.toLowerCase());
  const full = existing.length >= 12;
  const canAdd = !!trimmed && !!base && !clash && !full;
  const add = () => {
    if (!canAdd) return;
    onAdd(newLeaveType(trimmed, key));
    setName('');
  };
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}
        placeholder="New leave type, e.g. Emergency Leave"
        maxLength={40}
        style={{ ...input, width: 300 }}
      />
      <button type="button" onClick={add} disabled={!canAdd} style={{ ...addButton, opacity: canAdd ? 1 : 0.5, cursor: canAdd ? 'pointer' : 'default' }}>
        + Add leave type
      </button>
      {canAdd && UNPAID_NAME.test(trimmed) && (
        <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>This will be added as leave without pay: unlimited, and unpaid in payroll.</span>
      )}
      {clash && <span style={{ fontSize: 12.5, color: 'var(--bad)' }}>There is already a type with that name.</span>}
      {full && <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>A shift can have at most 12 leave types.</span>}
    </div>
  );
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "31 December", or the end of a month of the next year, for the months a year's days run into it. */
const useByLabel = (months: number) => (months <= 0 ? '31 December, the end of the year' : `The end of ${MONTHS[months - 1]} of the next year`);

/** Closed by default: the header is the summary, the chevron opens it for editing. */
export function LeaveTypeCard({ row, onChange, onRemove, locations = [] }: { row: LeaveTypeRule; onChange: (patch: Partial<LeaveTypeRule>) => void; onRemove?: () => void; locations?: string[] }) {
  const isCompOff = row.key === 'comp_off';
  // Leave without pay keeps no balance, so accrual and year-end mean nothing for it.
  const unpaid = !isCompOff && row.unpaid === true;
  const monthly = row.resetOn === 'monthly';
  const annual = row.perYear ?? +(row.perMonth * 12).toFixed(1);
  const [open, setOpen] = useState(false);
  // Given at the year's start, exact days a year, the joining-date rule: only where the company has them.
  const creditRules = useAuth().user?.features?.leaveCreditRules === true;
  const upFront = row.creditAt === 'year_start' && !monthly;
  const waitMonths = row.eligibleAfterMonths ?? 0;
  const graceMonths = row.resetOn === 'calendar_year' ? row.graceMonths ?? 0 : 0;
  const [waitUnit, setWaitUnit] = useState<'months' | 'years'>(waitMonths > 0 && waitMonths % 12 === 0 ? 'years' : 'months');
  // What is being typed in the wait box, so it can be emptied and retyped: the saved figure only moves
  // on a real number, and an empty box goes back to it on leaving the field.
  const [waitDraft, setWaitDraft] = useState<string | null>(null);
  const waitText = `${waitMonths} ${waitMonths === 1 ? 'month' : 'months'}`;
  const startWord = row.resetOn === 'financial_year' ? '1 April' : '1 January';
  // Earned by days present for everyone on the shift: the monthly rate is not used, so it is not shown.
  const byAll = !!row.byDaysPresent?.tiers.length && row.byDaysPresent.locations.length === 0;
  const pill = isCompOff ? 'earned from overtime' : unpaid ? 'Unlimited · unpaid'
    : byAll ? `by days present: ${daysPresentSteps(row.byDaysPresent!)}${waitMonths > 0 ? ` · after ${waitText}` : ''}`
    : `${upFront ? `${annual} days / year · given on ${row.resetOn === 'financial_year' ? '1 Apr' : '1 Jan'}` : monthly ? `${row.perMonth} ${row.perMonth === 1 ? 'day' : 'days'} / month` : creditRules && row.perYear == null ? `${row.perMonth} days / month` : `${annual} days / year`}${waitMonths > 0 ? ` · after ${waitText}` : ''}${row.byDaysPresent?.tiers.length ? ` · by days present${row.byDaysPresent.locations.length ? ` at ${row.byDaysPresent.locations.join(', ')}` : ''}` : ''}${graceMonths > 0 ? ` · use by end of ${MONTHS[graceMonths - 1].slice(0, 3)}` : ''}`;
  /** Days a year typed: kept exactly, with its twelfth as the monthly figure. */
  const setPerYear = (v: string) => {
    const year = Math.max(0, Number(v) || 0);
    onChange({ perYear: year, perMonth: Math.round((year / 12) * 100) / 100 });
  };

  return (
    <Card style={{ padding: 0, overflow: 'hidden', marginBottom: 14 }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', padding: '14px 20px', borderBottom: open ? '1px solid var(--line)' : 'none', background: 'var(--surface-2)', border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}
      >
        <span style={{ width: 11, height: 11, borderRadius: 3, background: swatchFor(row.key), flexShrink: 0 }} />
        <div style={{ fontSize: 15, fontWeight: 600, letterSpacing: '-.2px', color: 'var(--ink)' }}>{row.name}</div>
        <span style={annualPill}>
          {pill}
        </span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--ink-4)" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, transition: 'transform .18s', transform: open ? 'rotate(0deg)' : 'rotate(-90deg)' }}>
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {open && <div style={{ padding: '18px 20px' }}>
        <MiniLabel>Name</MiniLabel>
        <input
          value={row.name}
          onChange={(e) => onChange({ name: e.target.value })}
          maxLength={40}
          style={{ ...input, width: 300 }}
        />
        <div style={{ fontSize: 12.5, color: 'var(--ink-4)', marginTop: 6 }}>What employees see in the app.</div>

        {!isCompOff && (
          <>
            <MiniLabel>Pay</MiniLabel>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <div style={fieldLabel}>Leave without pay</div>
              <YesNo value={unpaid} onChange={(v) => onChange({ unpaid: v })} />
            </div>
            {unpaid && (
              <div style={{ ...note, marginTop: 10 }}>
                Unpaid leave is already live on Convrse: &ldquo;Leave Without Pay&rdquo; is on all 12 shift templates.
                Employees can apply for it now, and each approved day counts as loss of pay in payroll.
              </div>
            )}
          </>
        )}

        {!unpaid && (
          <>
            <MiniLabel>Accrual</MiniLabel>
            {isCompOff ? (
              <div style={note}>
                Comp-off is not accrued. The balance moves when overtime is approved — a full day adds
                1 day, a half day adds 0.5. Everything below still applies to what is left unused.
              </div>
            ) : creditRules ? (
              <>
                {!monthly && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
                    <div style={fieldLabel}>How are the days given?</div>
                    <Segmented
                      value={upFront ? 'year_start' : 'monthly'}
                      options={[{ v: 'monthly', l: 'Every month' }, { v: 'year_start', l: 'All at the start of the year' }]}
                      onChange={(v) => onChange(v === 'year_start'
                        ? { creditAt: 'year_start', perYear: row.perYear ?? annual }
                        : { creditAt: undefined })}
                    />
                  </div>
                )}
                {upFront || row.perYear != null ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                    <div style={fieldLabel}>Days a year</div>
                    <Suffixed value={String(row.perYear ?? annual)} onChange={setPerYear} suffix="/ year" width={150} step="0.5" />
                    <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>
                      = <strong style={{ color: 'var(--ink)' }}>{row.perMonth}</strong> / month
                    </span>
                  </div>
                ) : byAll ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                    <div style={fieldLabel}>Leaves earned per month</div>
                    <span style={{ fontSize: 13.5, color: 'var(--ink)' }}>By days present: {daysPresentSteps(row.byDaysPresent!)}</span>
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                    <div style={fieldLabel}>{row.byDaysPresent?.tiers.length ? 'Leaves earned per month, everyone else' : 'Leaves earned per month'}</div>
                    <Suffixed value={String(row.perMonth)} onChange={(v) => onChange({ perMonth: Number(v) || 0 })} suffix="/ month" width={150} step="0.5" />
                    {!monthly && (
                      <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>
                        = <strong style={{ color: 'var(--ink)' }}>{annual}</strong> / year
                      </span>
                    )}
                  </div>
                )}
                {upFront && (
                  <div style={{ ...helperText, marginTop: 10 }}>
                    Everyone gets all {annual} on {startWord}. Someone who joins during the year gets {row.perMonth} for each month left,
                    counting their joining month, all at once when they join.
                  </div>
                )}
              </>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <div style={fieldLabel}>Leaves earned per month</div>
                <Suffixed value={String(row.perMonth)} onChange={(v) => onChange({ perMonth: Number(v) || 0 })} suffix="/ month" width={150} step="0.5" />
                {!monthly && (
                  <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>
                    = <strong style={{ color: 'var(--ink)' }}>{annual}</strong> / year
                  </span>
                )}
              </div>
            )}

            <MiniLabel>When is the balance processed?</MiniLabel>
            <select value={row.resetOn} onChange={(e) => onChange({ resetOn: e.target.value as LeaveTypeRule['resetOn'], ...(e.target.value === 'monthly' ? { creditAt: undefined } : {}), ...(e.target.value !== 'calendar_year' ? { graceMonths: undefined } : {}) })} style={{ ...input, width: 'auto', cursor: 'pointer' }}>
              {RESET_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>

            {/* A year's days that run into the next year: January's leave still comes out of last year's balance. */}
            {creditRules && !isCompOff && row.resetOn === 'calendar_year' && (
              <>
                <MiniLabel>Until when can a year's days be taken?</MiniLabel>
                <select value={String(graceMonths)} onChange={(e) => onChange({ graceMonths: Number(e.target.value) || undefined })} style={{ ...input, width: 'auto', cursor: 'pointer' }}>
                  {[0, 1, 2, 3, ...(graceMonths > 3 ? [graceMonths] : [])].map((m) => <option key={m} value={m}>{useByLabel(m)}</option>)}
                </select>
              </>
            )}

            <MiniLabel>{row.resetOn === 'monthly' ? 'How many unused days can be carried into the next month?' : 'How many unused days can be carried forward?'}</MiniLabel>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Suffixed value={String(row.carryForwardDays)} onChange={(v) => onChange({ carryForwardDays: Number(v) || 0 })} suffix="days" width={180} />
              {row.carryForwardDays >= 365 && <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>never lapses</span>}
            </div>

            <MiniLabel>What happens to the remaining days?</MiniLabel>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <select value={row.encashment} onChange={(e) => onChange({ encashment: e.target.value as LeaveTypeRule['encashment'] })} style={{ ...input, width: 'auto', cursor: 'pointer' }}>
                {ENCASH_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              {row.encashment === 'limit' && (
                <Suffixed value={String(row.encashLimitDays)} onChange={(v) => onChange({ encashLimitDays: Number(v) || 0 })} suffix="days" width={160} />
              )}
            </div>
          </>
        )}

        <MiniLabel>When can it be applied for?</MiniLabel>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={fieldLabel}>How far in advance</div>
          <Suffixed value={String(row.advanceDays)} onChange={(v) => onChange({ advanceDays: Number(v) || 0 })} suffix="days ahead" width={180} />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginTop: 10 }}>
          <div style={fieldLabel}>Allow backdated applications</div>
          <YesNo value={row.allowBackdated} onChange={(v) => onChange({ allowBackdated: v })} />
          {row.allowBackdated && (
            <Suffixed value={String(row.backdatedDays)} onChange={(v) => onChange({ backdatedDays: Number(v) || 0 })} suffix="days back" width={170} />
          )}
        </div>
        {/* The server uses the same window for how far back a leave of this type can be cancelled. */}
        <div style={helperText}>The cancellation period for this leave type will be the same.</div>

        {/* Not a question: whatever carry-forward and encashment don't take, lapses. */}
        {!unpaid && (
          <div style={lapseRow}>
            <span style={lapseTag}>automatic</span>
            <span>Any balance still left after that will <strong>lapse</strong>.</span>
          </div>
        )}

        {/* Last in the leave type (15 Dec 2026, HR: "move this to the end of the leave type"). */}
        {!unpaid && !isCompOff && creditRules && (
          <>
            <MiniLabel>Rule based on joining date</MiniLabel>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <div style={fieldLabel}>Hold this leave until some time after joining</div>
              <YesNo value={waitMonths > 0} onChange={(v) => onChange(v ? { eligibleAfterMonths: 12, beforeEligible: 'apply' } : { eligibleAfterMonths: undefined, beforeEligible: undefined })} />
            </div>
            {waitMonths > 0 && (
              <div style={{ ...note, marginTop: 12, padding: '14px 16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <div style={fieldLabel}>Until the joining date crosses</div>
                  <Suffixed
                    value={waitDraft ?? String(waitUnit === 'years' ? waitMonths / 12 : waitMonths)}
                    onChange={(v) => {
                      setWaitDraft(v);
                      const n = Math.round(Number(v));
                      if (v.trim() !== '' && Number.isFinite(n) && n >= 1) onChange({ eligibleAfterMonths: Math.min(120, waitUnit === 'years' ? n * 12 : n) });
                    }}
                    onBlur={() => setWaitDraft(null)}
                    suffix={waitUnit}
                    width={130}
                  />
                  <select
                    value={waitUnit}
                    onChange={(e) => {
                      const unit = e.target.value as 'months' | 'years';
                      setWaitUnit(unit);
                      setWaitDraft(null);
                      if (unit === 'years') onChange({ eligibleAfterMonths: Math.min(120, Math.max(12, Math.round(waitMonths / 12) * 12)) });
                    }}
                    style={{ ...input, width: 'auto', cursor: 'pointer' }}
                  >
                    <option value="months">months</option>
                    <option value="years">years</option>
                  </select>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginTop: 12 }}>
                  <div style={fieldLabel}>Until then</div>
                  <select
                    value={row.beforeEligible === 'apply' || row.beforeEligible === 'apply_unpaid' ? row.beforeEligible : 'cannot_apply'}
                    onChange={(e) => onChange({ beforeEligible: e.target.value as LeaveTypeRule['beforeEligible'] })}
                    style={{ ...input, width: 'auto', minWidth: 260, cursor: 'pointer' }}
                  >
                    <option value="apply">They can still apply</option>
                    <option value="apply_unpaid">They can apply, but unpaid</option>
                    <option value="cannot_apply">They cannot apply</option>
                  </select>
                </div>
                <div style={{ ...helperText, marginTop: 10 }}>
                  {row.beforeEligible === 'apply'
                    ? `There is no balance yet. They can still apply for ${row.name || 'this leave'}, and their manager approves or declines it. The leave stays on record like any other leave type.`
                    : row.beforeEligible === 'apply_unpaid'
                    ? `There is no balance yet. They can still apply for ${row.name || 'this leave'} and their manager approves or declines it, but every day of it is leave without pay (loss of pay in payroll).`
                    : `${row.name || 'This leave'} doesn't show for them in the app until the time is up.`}
                  {' '}After {waitText} from joining, {upFront ? `they get the months left of that year at once, then all of it every ${startWord}` : byAll ? `leave is credited every month from that month on, by days present (${daysPresentSteps(row.byDaysPresent!)})` : `${row.perMonth} is credited every month from that month on`}.
                </div>
              </div>
            )}
          </>
        )}

        {!unpaid && !isCompOff && creditRules && !monthly && !upFront && (
          <ByDaysPresent row={row} locations={locations} onChange={onChange} />
        )}

        {onRemove && (
          <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid var(--line)' }}>
            <button
              type="button"
              onClick={() => {
                if (window.confirm(`Remove ${row.name || 'this leave type'}? People on this shift will no longer be able to apply for it. Leave already taken stays on record.`)) onRemove();
              }}
              style={removeButton}
            >
              Remove this leave type
            </button>
          </div>
        )}
      </div>}
    </Card>
  );
}

function Segmented({ value, options, onChange }: { value: string; options: { v: string; l: string }[]; onChange: (v: string) => void }) {
  return (
    <div style={{ display: 'inline-flex', border: '1px solid var(--line)', borderRadius: 10, overflow: 'hidden' }}>
      {options.map((o, i) => (
        <button
          key={o.v}
          type="button"
          onClick={() => onChange(o.v)}
          style={{
            padding: '7px 16px', fontSize: 13, fontWeight: 500, cursor: 'pointer', border: 'none', fontFamily: 'inherit',
            borderLeft: i === 0 ? 'none' : '1px solid var(--line)',
            background: value === o.v ? 'var(--accent-grad)' : 'var(--surface)',
            color: value === o.v ? 'var(--on-accent)' : 'var(--ink-2)',
          }}
        >
          {o.l}
        </button>
      ))}
    </div>
  );
}
function YesNo({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  const opts: { v: boolean; l: string }[] = [{ v: true, l: 'Yes' }, { v: false, l: 'No' }];
  return (
    <div style={{ display: 'inline-flex', border: '1px solid var(--line)', borderRadius: 10, overflow: 'hidden' }}>
      {opts.map((o) => (
        <button
          key={o.l}
          onClick={() => onChange(o.v)}
          style={{
            padding: '7px 18px', fontSize: 13, fontWeight: 500, cursor: 'pointer', border: 'none',
            borderLeft: o.v ? 'none' : '1px solid var(--line)',
            background: value === o.v ? 'var(--accent-grad)' : 'var(--surface)',
            color: value === o.v ? 'var(--on-accent)' : 'var(--ink-2)',
          }}
        >
          {o.l}
        </button>
      ))}
    </div>
  );
}
function MiniLabel({ children }: { children: ReactNode }) {
  return <div style={{ fontSize: 11.5, fontWeight: 600, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--ink-4)', margin: '18px 0 8px' }}>{children}</div>;
}
function Suffixed({ value, onChange, onBlur, suffix, width, step }: { value: string; onChange: (v: string) => void; onBlur?: () => void; suffix: string; width?: number; step?: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', border: '1px solid var(--line)', borderRadius: 9, overflow: 'hidden', background: 'var(--surface)', width: width ?? '100%' }}>
      <input type="number" min="0" step={step ?? '1'} value={value} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} style={{ border: 'none', outline: 'none', padding: '9px 11px', fontSize: 14, width: '100%', color: 'var(--ink)', background: 'transparent' }} />
      <span style={{ padding: '9px 12px', color: 'var(--ink-3)', borderLeft: '1px solid var(--line)', fontSize: 13, whiteSpace: 'nowrap' }}>{suffix}</span>
    </div>
  );
}

const addButton: CSSProperties = { padding: '9px 16px', fontSize: 13, fontWeight: 500, border: '1px solid var(--accent)', borderRadius: 9, background: 'var(--surface)', color: 'var(--accent-ink)', fontFamily: 'inherit' };
const removeButton: CSSProperties = { padding: 0, fontSize: 13, fontWeight: 500, border: 'none', background: 'none', color: 'var(--bad)', cursor: 'pointer', fontFamily: 'inherit' };
const input: CSSProperties = { padding: '9px 11px', border: '1px solid var(--line)', borderRadius: 9, fontSize: 14, fontFamily: 'inherit', background: 'var(--surface)', color: 'var(--ink)' };
const fieldLabel: CSSProperties = { fontSize: 13, fontWeight: 500, color: 'var(--ink-2)' };
const helperText: CSSProperties = { marginTop: 6, fontSize: 12.5, color: 'var(--ink-3)', lineHeight: 1.5 };
const annualPill: CSSProperties = { marginLeft: 'auto', fontSize: 12.5, fontWeight: 500, color: 'var(--t-sky-i)', background: 'var(--accent-soft)', border: '1px solid var(--accent-line)', borderRadius: 'var(--r-lg)', padding: '3px 11px' };
const note: CSSProperties = { fontSize: 12.5, color: 'var(--ink-2)', background: 'var(--accent-soft)', border: '1px solid var(--accent-line)', borderRadius: 10, padding: '11px 14px', lineHeight: 1.55 };
const lapseRow: CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, marginTop: 14, fontSize: 13, color: 'var(--ink-3)' };
const lapseTag: CSSProperties = { flexShrink: 0, fontSize: 11.5, fontWeight: 600, letterSpacing: '.02em', color: 'var(--ink-3)', background: 'var(--surface-2)', borderRadius: 'var(--r-lg)', padding: '3px 10px' };

/** The plain rule a days-present type follows, as HR reads it on the template. */
export function daysPresentLogic(row: Pick<LeaveTypeRule, 'perMonth' | 'byDaysPresent'>): string {
  const by = row.byDaysPresent;
  if (!by?.tiers.length) return '';
  const steps = by.tiers.map((t, i) => {
    const next = by.tiers[i + 1];
    const range = next ? (t.fromDays === 0 ? `under ${next.fromDays}` : `${t.fromDays} to ${Number.isInteger(next.fromDays) ? next.fromDays - 1 : next.fromDays - 0.5}`) : `${t.fromDays} or more`;
    return `${range} days present → ${t.days}`;
  }).join(', ');
  const who = by.locations.length ? by.locations.join(', ') : 'Everyone on this shift';
  const others = by.locations.length ? ` Everyone else gets ${row.perMonth} a month.` : '';
  return `${who}: ${steps}. Each month is counted once it is over.${others}`;
}

const DEFAULT_TIERS = [{ fromDays: 0, days: 0 }, { fromDays: 10, days: 1 }, { fromDays: 22, days: 1.5 }];

function ByDaysPresent({ row, locations, onChange }: { row: LeaveTypeRule; locations: string[]; onChange: (patch: Partial<LeaveTypeRule>) => void }) {
  const by = row.byDaysPresent;
  const on = !!by?.tiers.length;
  const set = (next: NonNullable<LeaveTypeRule['byDaysPresent']>) => onChange({ byDaysPresent: next });
  return (
    <>
      <MiniLabel>Leave by days present</MiniLabel>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={fieldLabel}>Give leave by how many days they were present that month</div>
        <YesNo value={on} onChange={(v) => onChange({ byDaysPresent: v ? { locations: [], tiers: DEFAULT_TIERS.map((t) => ({ ...t })) } : undefined })} />
      </div>
      {on && by && (
        <div style={{ ...note, marginTop: 12, padding: '14px 16px' }}>
          {locations.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
              {locations.map((loc) => {
                const picked = by.locations.includes(loc);
                return (
                  <button key={loc} type="button" className={`pd-btn sm${picked ? ' primary' : ''}`}
                    onClick={() => set({ ...by, locations: picked ? by.locations.filter((l) => l !== loc) : [...by.locations, loc] })}>
                    {loc}
                  </button>
                );
              })}
            </div>
          )}
          {by.tiers.map((t, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, fontSize: 13.5, color: 'var(--ink-2)' }}>
              <span>From</span>
              <Suffixed value={String(t.fromDays)} onChange={(v) => set({ ...by, tiers: by.tiers.map((x, j) => (j === i ? { ...x, fromDays: Math.max(0, Number(v) || 0) } : x)) })} suffix="days present" width={170} step="1" />
              <span>→</span>
              <Suffixed value={String(t.days)} onChange={(v) => set({ ...by, tiers: by.tiers.map((x, j) => (j === i ? { ...x, days: Math.max(0, Number(v) || 0) } : x)) })} suffix="days leave" width={150} step="0.5" />
              {i > 0 && <button type="button" className="pd-btn ghost sm" style={{ color: 'var(--bad)' }} onClick={() => set({ ...by, tiers: by.tiers.filter((_, j) => j !== i) })}>Remove</button>}
            </div>
          ))}
          <button type="button" className="pd-btn sm" onClick={() => set({ ...by, tiers: [...by.tiers, { fromDays: (by.tiers[by.tiers.length - 1]?.fromDays ?? 0) + 5, days: 0 }] })}>+ Add step</button>
          <div style={{ ...helperText, marginTop: 12 }}>{daysPresentLogic(row)}</div>
        </div>
      )}
    </>
  );
}

/** The steps in a few words: "under 10 → 0, 10–21 → 1, 22+ → 1.5". */
export function daysPresentSteps(by: NonNullable<LeaveTypeRule['byDaysPresent']>): string {
  return by.tiers.map((t, i) => {
    const next = by.tiers[i + 1];
    const range = !next ? `${t.fromDays}+` : t.fromDays === 0 ? `under ${next.fromDays}` : `${t.fromDays}–${Number.isInteger(next.fromDays) ? next.fromDays - 1 : next.fromDays - 0.5}`;
    return `${range} → ${t.days}`;
  }).join(', ');
}
