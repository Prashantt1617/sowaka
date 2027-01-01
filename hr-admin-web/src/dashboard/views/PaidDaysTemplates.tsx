// Paid Days Templates — how attendance becomes paid days, apart from what
// someone is paid. Each company has one Default, used for anyone not given
// another; a template can skip the calendar altogether ("all days of the
// month are paid days"). People are given a template on their Salary details.
import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { useAuth } from '../auth/AuthContext';
import { ApiError } from '../../services/http';
import {
  createPaidDaysTemplate,
  deletePaidDaysTemplate,
  listPaidDaysTemplates,
  listSalaryStructures,
  makeDefaultPaidDaysTemplate,
  updatePaidDaysTemplate,
  type PaidDaysTemplateDTO,
  type LateByRule,
  type PaidDaysTemplateInput,
} from '../../services/payroll';
import { Card, EmptyRow, ListPending } from '../ui';
import type { LoadState } from '../ui';
import { IconPlus } from '../icons';
import { DEDUCTION_TRIGGER_LABELS, timeRuleLabel } from '../../services/payroll';
import { getAllEmployees } from '../../services/hrms';
import type { EmployeeDTO } from '../../services/hrms';
import { downloadCsv } from '../export';
import { dangerLink, Field, ghostBtn, input, OvertimeCard, primaryBtn, ruleText, RulesCard, tableStyle, Td, Th } from './SalaryTemplates';
import * as L from './look';

// The late-by rule is held as two numbers while editing: zeros are no rule.
type Form = Omit<PaidDaysTemplateInput, 'lateByRules' | 'earlyByRules'> & { lateByRules: LateByRule[]; earlyByRules: LateByRule[]; editingCode?: string; isDefault?: boolean };

const EMPTY: Form = { name: '', description: '', allDaysPaid: false, deductionRules: [], monthlyPaidLeaveDays: 0, overtimePay: null, payOnWorkingDays: false, fixedMonthDays: null, sandwichLeave: false, lateByRules: [], earlyByRules: [] };
// Absent days and half days always come from the calendar; a rule on them was never applied.
const CALENDAR_ONLY = new Set(['absent', 'half_day']);

/** One line for the list: how the template pays approved overtime. */
export function overtimeSummary(rule: PaidDaysTemplateDTO['overtimePay']): string {
  if (!rule) return 'Not set';
  if (rule.mode === 'per_day') return `By the day · ${rule.multiplier ?? 1}× a day of ${rule.base === 'basic' ? 'Basic' : 'Gross'}`;
  if (rule.mode === 'flat_per_hour') return `₹${((rule.flatPerHourPaise ?? 0) / 100).toLocaleString('en-IN')} an hour`;
  return `${rule.multiplier ?? 2}× the hourly rate of ${rule.base === 'gross' ? 'Gross' : 'Basic'}`;
}

/** One line for the list: what the template does. */
export function paidDaysSummary(t: Pick<PaidDaysTemplateDTO, 'allDaysPaid' | 'deductionRules' | 'monthlyPaidLeaveDays'> & Partial<Pick<PaidDaysTemplateDTO, 'lateByRules' | 'earlyByRules' | 'payOnWorkingDays' | 'fixedMonthDays' | 'sandwichLeave'>>): string {
  if (t.allDaysPaid) return 'All days of the month are paid';
  const parts = ['Attendance calendar', ...(t.fixedMonthDays ? [`a day = salary ÷ ${t.fixedMonthDays}`] : t.payOnWorkingDays ? ['on working days'] : []), ...(t.sandwichLeave ? ['sandwich leave'] : [])];
  const rules = t.deductionRules.filter((r) => r.active && !CALENDAR_ONLY.has(r.trigger));
  parts.push(...rules.map((r) => `${DEDUCTION_TRIGGER_LABELS[r.trigger]}: ${ruleText(r).toLowerCase()}`));
  for (const kind of ['late', 'early'] as const) {
    const list = (kind === 'late' ? t.lateByRules : t.earlyByRules) ?? [];
    list.forEach((r, i) => parts.push(`${timeRuleLabel(kind, r.minutes, list[i + 1]?.minutes)}: ${r.days} paid ${r.days === 1 ? 'day' : 'days'} each time`));
  }
  if (t.monthlyPaidLeaveDays > 0) parts.push(`${t.monthlyPaidLeaveDays} paid leave ${t.monthlyPaidLeaveDays === 1 ? 'day' : 'days'} a month`);
  return parts.join(' · ');
}

export function PaidDaysTemplates() {
  const { flash } = useStore();
  // Late by a set time: only a company with the feature sees the setting, or sends it.
  const lateByOn = useAuth().user?.features?.lateByDeduction === true;

  // The people a template applies to, as its count does: those given it, and for the Default
  // everyone with a salary who isn't given another (existing) template.
  const exportTemplate = async (t: PaidDaysTemplateDTO) => {
    try {
      const [structures, people] = await Promise.all([listSalaryStructures(), getAllEmployees()]);
      const codes = new Set(templates.map((x) => x.code));
      const byId = new Map(people.map((e) => [e.userId, e]));
      const rows = structures
        .filter((r) => (r.paidDaysTemplateCode && codes.has(r.paidDaysTemplateCode) ? r.paidDaysTemplateCode === t.code : t.isDefault))
        .map((r) => ({ r, e: byId.get(r.userId) }))
        .sort((a, b) => (a.e?.name ?? a.r.employeeName ?? '').localeCompare(b.e?.name ?? b.r.employeeName ?? ''));
      if (rows.length === 0) { flash('Nobody is on this template yet'); return; }
      type Row = { r: (typeof structures)[number]; e: EmployeeDTO | undefined };
      downloadCsv<Row>(`${t.name.replace(/\s+/g, '-').toLowerCase()}-employees`, [
        { header: 'Employee ID', value: (x) => x.e?.employeeId ?? '' },
        { header: 'Name', value: (x) => x.e?.name ?? x.r.employeeName ?? x.r.userId },
        { header: 'Department', value: (x) => x.e?.department ?? '' },
        { header: 'Designation', value: (x) => x.e?.designation ?? '' },
        { header: 'Location', value: (x) => x.e?.location ?? '' },
        { header: 'Reports to', value: (x) => x.e?.managerName ?? '' },
        { header: 'Paid days template', value: () => t.name + (t.isDefault ? ' (Default)' : '') },
        { header: 'Paid days', value: () => paidDaysSummary(t) },
        { header: 'Given this template', value: (x) => (x.r.paidDaysTemplateCode === t.code ? 'Yes' : 'By default') },
      ], rows);
    } catch (e) { flash(e instanceof ApiError ? e.message : 'Could not export', 'error'); }
  };
  const [templates, setTemplates] = useState<PaidDaysTemplateDTO[]>([]);
  // Skeleton until the first load; a refresh after a save keeps the table up.
  const [state, setState] = useState<LoadState>('loading');
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const load = async () => {
    try {
      setTemplates(await listPaidDaysTemplates());
      setState('ready');
    } catch (e) {
      setState((st) => (st === 'ready' ? st : 'error'));
      flash(e instanceof ApiError ? e.message : 'Could not load paid days templates', 'error');
    }
  };
  useEffect(() => { void load(); }, []);

  const open = (t: PaidDaysTemplateDTO) => {
    setConfirmDelete(false);
    setForm({ editingCode: t.code, isDefault: t.isDefault, name: t.name, description: t.description, allDaysPaid: t.allDaysPaid, deductionRules: t.deductionRules, monthlyPaidLeaveDays: t.monthlyPaidLeaveDays, overtimePay: t.overtimePay ?? null, payOnWorkingDays: t.payOnWorkingDays === true, fixedMonthDays: t.fixedMonthDays ?? null, sandwichLeave: t.sandwichLeave === true, lateByRules: t.lateByRules ?? [], earlyByRules: t.earlyByRules ?? [] });
  };
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));

  const save = async () => {
    if (!form) return;
    if (!form.name.trim()) return flash('Enter a name');
    if (form.fixedMonthDays === 0) return flash('Enter the fixed days a month (1 to 31)', 'error');
    // A row left at 0 and 0 is dropped; half-filled is a mistake; two rows with the same minutes can't both apply.
    const clean = (list: LateByRule[]) => list.filter((r) => r.minutes > 0 || r.days > 0).sort((a, b) => a.minutes - b.minutes);
    const late = clean(form.lateByRules);
    const early = clean(form.earlyByRules);
    if (lateByOn && !form.allDaysPaid) {
      for (const [what, list] of [['Late by a set time', late], ['Left early by a set time', early]] as const) {
        if (list.some((r) => !(r.minutes > 0 && r.days > 0))) return flash(`${what}: each rule needs both the minutes and the paid days`, 'error');
        if (list.some((r, i) => i > 0 && list[i - 1].minutes === r.minutes)) return flash(`${what}: two rules have the same minutes`, 'error');
      }
    }
    setSaving(true);
    try {
      const body: PaidDaysTemplateInput = { name: form.name.trim(), description: form.description.trim(), allDaysPaid: form.allDaysPaid, deductionRules: form.deductionRules, monthlyPaidLeaveDays: form.monthlyPaidLeaveDays, overtimePay: form.overtimePay ?? null, payOnWorkingDays: form.payOnWorkingDays === true && !form.fixedMonthDays, fixedMonthDays: form.fixedMonthDays || null, sandwichLeave: form.sandwichLeave === true && !form.allDaysPaid, ...(lateByOn ? { lateByRules: late, earlyByRules: early } : {}) };
      if (form.editingCode) await updatePaidDaysTemplate(form.editingCode, body);
      else await createPaidDaysTemplate(body);
      flash(`"${body.name}" saved`);
      setForm(null);
      await load();
    } catch (e) {
      flash(e instanceof ApiError ? e.message : 'Could not save', 'error');
    } finally {
      setSaving(false);
    }
  };

  const makeDefault = async () => {
    if (!form?.editingCode) return;
    setSaving(true);
    try {
      setTemplates(await makeDefaultPaidDaysTemplate(form.editingCode));
      flash(`"${form.name}" is now the Default`);
      setForm(null);
    } catch (e) {
      flash(e instanceof ApiError ? e.message : 'Could not change the Default', 'error');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!form?.editingCode) return;
    if (!confirmDelete) { setConfirmDelete(true); return; }
    setConfirmDelete(false);
    setSaving(true);
    try {
      await deletePaidDaysTemplate(form.editingCode);
      flash('Template deleted');
      setForm(null);
      await load();
    } catch (e) {
      flash(e instanceof ApiError ? e.message : 'Could not delete', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (form) {
    return (
      <div style={{ maxWidth: 900 }}>
        <Card style={{ padding: 20, marginBottom: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
            <div style={{ ...L.cardTitle, flex: 1 }}>{form.editingCode ? form.name || 'Paid days template' : 'New paid days template'}</div>
            {form.isDefault && <DefaultBadge />}
          </div>
          <div style={{ display: 'grid', gap: 14 }}>
            <Field label="Name" required>
              <input value={form.name} maxLength={80} onChange={(e) => set('name', e.target.value)} className="lk-in" style={input} placeholder="e.g. Field staff" />
            </Field>
            <Field label="Description">
              <textarea value={form.description} maxLength={500} rows={2} onChange={(e) => set('description', e.target.value)} className="lk-in" style={{ ...input, resize: 'vertical', minHeight: 54 }} placeholder="Who it is for" />
            </Field>
          </div>
        </Card>
        <RulesCard
          enabled={!form.allDaysPaid}
          onEnabled={(v) => set('allDaysPaid', !v)}
          rules={form.deductionRules}
          onChange={(rules) => set('deductionRules', rules)}
          paidLeaveDays={form.monthlyPaidLeaveDays}
          onPaidLeaveDays={(v) => set('monthlyPaidLeaveDays', v)}
          timeRules={lateByOn ? { late: form.lateByRules, early: form.earlyByRules } : undefined}
          onTimeRules={lateByOn ? (kind, list) => set(kind === 'late' ? 'lateByRules' : 'earlyByRules', list) : undefined}
        />
        <Card style={{ padding: '14px 20px', marginTop: 20, display: 'flex', alignItems: 'center', gap: 14 }}>
          <div style={{ flex: 1, fontSize: 16, fontWeight: 600, letterSpacing: '-.01em' }}>A month's pay is for</div>
          {form.fixedMonthDays != null && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 14, color: 'var(--ink-2)' }}>A day = salary ÷</span>
              <input type="number" min={1} max={31} step={1} value={form.fixedMonthDays || ''} onChange={(e) => set('fixedMonthDays', e.target.value === '' ? 0 : Math.max(0, Math.min(31, Math.round(Number(e.target.value)))))} style={{ ...input, width: 70 }} />
            </div>
          )}
          <select value={form.fixedMonthDays != null ? 'fixed' : form.payOnWorkingDays ? 'working' : 'all'} onChange={(e) => {
            const v = e.target.value;
            setForm((f) => (f ? { ...f, payOnWorkingDays: v === 'working', fixedMonthDays: v === 'fixed' ? (f.fixedMonthDays || 26) : null } : f));
          }} style={{ ...input, width: 230, cursor: 'pointer' }}>
            <option value="all">All days of the month</option>
            <option value="working">Working days only</option>
            <option value="fixed">Working days, fixed days a month</option>
          </select>
        </Card>
        {!form.allDaysPaid && (
          <Card style={{ padding: '14px 20px', marginTop: 20, display: 'flex', alignItems: 'center', gap: 14 }}>
            <div style={{ flex: 1, fontSize: 16, fontWeight: 600, letterSpacing: '-.01em' }}>A week off or holiday between two absent days</div>
            <select aria-label="Sandwich leave" value={form.sandwichLeave ? 'on' : 'off'} onChange={(e) => set('sandwichLeave', e.target.value === 'on')} style={{ ...input, width: 230, cursor: 'pointer' }}>
              <option value="off">Stays a day off</option>
              <option value="on">Counts as absent (sandwich leave)</option>
            </select>
          </Card>
        )}
        <div style={{ marginTop: 20 }}>
          <OvertimeCard rule={form.overtimePay ?? null} onChange={(v) => set('overtimePay', v)} monthDays={form.fixedMonthDays ? String(form.fixedMonthDays) : form.payOnWorkingDays ? 'working days' : 'days in the month'} />
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 20, flexWrap: 'wrap' }}>
          <button onClick={() => void save()} disabled={saving} className="lk-btn-p" style={primaryBtn}>{saving ? 'Saving…' : 'Save'}</button>
          <button onClick={() => setForm(null)} className="lk-btn" style={ghostBtn}>Cancel</button>
          <div style={{ flex: 1 }} />
          {form.editingCode && !form.isDefault && (
            <>
              <button onClick={() => void makeDefault()} disabled={saving} className="lk-btn" style={ghostBtn}>Make Default</button>
              <button onClick={() => void remove()} disabled={saving} style={dangerLink}>{confirmDelete ? 'Click again to delete' : 'Delete'}</button>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 20 }}>
        <div style={{ flex: 1, fontSize: 13, color: 'var(--ink-3)' }}>
          How attendance turns into paid days. Everyone is on the <strong>Default</strong> unless given another on their Salary details.
        </div>
        <button onClick={() => { setConfirmDelete(false); setForm({ ...EMPTY }); }} className="lk-btn-p" style={primaryBtn}><IconPlus size={15} /> Create New</button>
      </div>
      <Card style={L.cardPad}>
        {state !== 'ready' ? (
          <ListPending state={state} onRetry={() => { setState('loading'); void load(); }} rows={3} cols={3} avatar={false} rowHeight={56} />
        ) : templates.length === 0 ? (
          <EmptyRow text="No paid days templates yet." />
        ) : (
          <table className="lk-t" style={tableStyle}>
            <thead>
              <tr><Th>Template</Th><Th>Paid days</Th><Th>Overtime pay</Th><Th>People</Th><Th>{''}</Th></tr>
            </thead>
            <tbody>
              {templates.map((t) => (
                <tr key={t.code} className="lk-click" onClick={() => open(t)} style={{ cursor: 'pointer' }}>
                  <Td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <strong style={L.cellName}>{t.name}</strong>
                      {t.isDefault && <DefaultBadge />}
                    </div>
                    {t.description && <div style={L.cellSub}>{t.description}</div>}
                  </Td>
                  <Td muted>{paidDaysSummary(t)}</Td>
                  <Td muted>{overtimeSummary(t.overtimePay)}</Td>
                  <Td>{t.people}</Td>
                  <td style={{ ...L.td, textAlign: 'right' }}>
                    <button
                      onClick={(e) => { e.stopPropagation(); void exportTemplate(t); }}
                      disabled={!t.people}
                      title={t.people ? 'Export the people on it' : 'Nobody is on this template yet'}
                      className="pd-btn sm"
                    >
                      Export
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

function DefaultBadge() {
  return <span style={L.pill('info')}><span aria-hidden style={L.pillDot} />Default</span>;
}
