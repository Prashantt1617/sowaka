// People › Employees › Add employee.
//   1 Basic details · 2 Personal details · 3 Payment information
//   · 4 Shift template · 5 Feedback parameters
//
// Basic details is where the employee record is actually created; the steps
// after it attach things to a person who already exists, so each saves on its
// own and a wizard abandoned halfway still leaves a usable record behind.
//
// Salary details is deliberately not in the flow — the step is kept below,
// unrendered, until payroll is wired up.
import { useEffect, useMemo, useState, useRef } from 'react';
import './people.css';
import type { CSSProperties, ReactNode } from 'react';
import { useStore } from '../store';
import { SkeletonRows } from '../ui';
import { IconClose, IconPlus } from '../icons';
import {
  addEmployeeDocument, assignShift, checkEmployeeId, createEmployee, getCompanySettings, getNextEmployeeId, getShifts, removeEmployeeDocument, shiftHeadcount,
  EMPLOYEE_DOCUMENT_TYPES, type EmployeeDocumentDTO, type ShiftDTO,
} from '../../services/hrms';
import { assignKpis, listKpiParameters, listKpiTemplates } from '../../services/kpi';
import { AccountLimitModal, isAccountLimitError } from './AccountLimitModal';
import type { KpiParameterDTO, KpiTemplateDTO } from '../../services/kpi';
import { evenWeights, weightError, weightTotal } from '../weights';

const STEPS = ['Basic details', 'Personal details', 'Payment information', 'Shift template', 'Feedback parameters'];

export const GENDERS = ['Male', 'Female', 'Other', 'Prefer not to say'];

type Basic = {
  firstName: string;
  middleName: string;
  lastName: string;
  fatherName: string;
  employeeId: string;
  doj: string;
  payrollInclusion: 'this' | 'next';
  workEmail: string;
  personalEmail: string;
  mobile: string;
  isDirector: boolean;
  gender: string;
  workLocation: string;
  designation: string;
  department: string;
  manager: string;
};

const EMPTY_BASIC: Basic = {
  firstName: '', middleName: '', lastName: '', fatherName: '', employeeId: '', doj: '',
  payrollInclusion: 'this', workEmail: '', personalEmail: '', mobile: '', isDirector: false,
  gender: '', workLocation: '', designation: '', department: '', manager: '',
};

/** Dropdown values taken from who is already on the roster. */
type RosterOptions = {
  locations: string[];
  designations: string[];
  departments: string[];
  managers: { userId: string; name: string }[];
  thisMonth: string;
  nextMonth: string;
};

/**
 * What Add user's form already took (24 Nov): the wizard opens on Basic details with these filled in, for
 * someone whose joining date has passed. Joined within the last month, they also get onboarding.
 */
export type WizardPrefill = {
  basic: Partial<Basic>;
  managerUserId?: string;
  employeeType?: string;
  onboardingTemplateId?: string;
};

/** "Kabir Singh Mehta" → first, middle and last name for Basic details. */
export function splitName(full: string): Pick<Basic, 'firstName' | 'middleName' | 'lastName'> {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { firstName: parts[0] ?? '', middleName: '', lastName: '' };
  return { firstName: parts[0], middleName: parts.slice(1, -1).join(' '), lastName: parts[parts.length - 1] };
}

export function AddEmployeeWizard({ onClose, prefill }: { onClose: () => void; prefill?: WizardPrefill }) {
  const { flash, emps, user, cycle, reload } = useStore();
  const [step, setStep] = useState(0);
  const [invite, setInvite] = useState(false);
  const [done, setDone] = useState(false);
  const prefillManager = prefill?.managerUserId ? emps.find((e) => e.id === prefill.managerUserId) : undefined;
  const [basic, setBasic] = useState<Basic>(() => ({ ...EMPTY_BASIC, ...prefill?.basic, ...(prefillManager ? { manager: prefillManager.name } : {}) }));
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // The server refused the new account because the company is at its limit.
  const [atLimit, setAtLimit] = useState(false);
  /** Set once the employee exists on the server; every later step needs it. */
  const [createdUserId, setCreatedUserId] = useState<string | null>(null);

  // Employee ID (8 Dec): the form opens with the one after the company's highest (CS100 → CS101), which HR
  // can change. A company with no numbered IDs yet gets an empty field, as before.
  const [suggestedId, setSuggestedId] = useState('');
  /** The ID the server said is taken, and the next free one it offered. */
  const [idTaken, setIdTaken] = useState<{ id: string; next: string } | null>(null);
  // Once HR has typed in the field, a suggestion that arrives late leaves it alone.
  const idEdited = useRef(false);
  const suggestId = () => {
    idEdited.current = false;
    getNextEmployeeId()
      .then((id) => {
        if (!id || idEdited.current) return;
        setSuggestedId(id);
        setBasic((b) => (b.employeeId.trim() ? b : { ...b, employeeId: id }));
      })
      .catch(() => undefined);
  };
  useEffect(suggestId, []);

  // Step 4 and 5 attach to the person created in step 1.
  const [shifts, setShifts] = useState<ShiftDTO[]>([]);
  // Departments and designations HR added before anyone held them.
  const [savedNames, setSavedNames] = useState<{ departments: string[]; designations: string[] }>({ departments: [], designations: [] });
  const [shiftId, setShiftId] = useState<string>('');
  const [kpiTemplates, setKpiTemplates] = useState<KpiTemplateDTO[]>([]);
  const [kpiParams, setKpiParams] = useState<KpiParameterDTO[]>([]);
  const [kpiTemplateId, setKpiTemplateId] = useState<string>('');
  const [pickedParams, setPickedParams] = useState<string[]>([]);
  const [kpiWeights, setKpiWeights] = useState<Record<string, number>>({});

  // The shift and KPI steps wait for their lists rather than saying "none yet".
  const [shiftsLoading, setShiftsLoading] = useState(true);
  const [kpiLoading, setKpiLoading] = useState(true);
  useEffect(() => {
    getShifts().then(setShifts).catch(() => setShifts([])).finally(() => setShiftsLoading(false));
    getCompanySettings()
      .then((s) => setSavedNames({ departments: s.departmentList ?? [], designations: s.designationList ?? [] }))
      .catch(() => setSavedNames({ departments: [], designations: [] }));
    listKpiTemplates().then(setKpiTemplates).catch(() => setKpiTemplates([]));
    listKpiParameters().then(setKpiParams).catch(() => setKpiParams([])).finally(() => setKpiLoading(false));
  }, []);

  const options = useMemo<RosterOptions>(() => {
    const uniq = (values: (string | undefined)[]) =>
      [...new Set(values.map((v) => (v ?? '').trim()).filter(Boolean))].sort();
    const monthName = (period: string) => {
      const [y, m] = period.split('-').map(Number);
      return `${new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' })
        .format(new Date(Date.UTC(y, m - 1, 1)))} ${y}`;
    };
    return {
      locations: uniq(emps.map((e) => e.location)),
      // Who holds what, plus the names HR added on the Departments and Designations pages.
      designations: uniq([...emps.map((e) => e.role), ...savedNames.designations]),
      departments: uniq([...emps.map((e) => e.team), ...savedNames.departments]),
      // Anyone already managing someone is offered as a reporting manager.
      // The manager Add user's form chose is offered too, even before anyone reports to them.
      managers: [...new Map(
        emps.filter((e) => e.id === prefill?.managerUserId || emps.some((other) => other.managerId === e.id))
          .map((e) => [e.id, { userId: e.id, name: e.name }]),
      ).values()].sort((a, b) => a.name.localeCompare(b.name)),
      thisMonth: monthName(cycle.period),
      nextMonth: monthName(cycle.next),
    };
  }, [emps, cycle, savedNames, prefill?.managerUserId]);

  const set = <K extends keyof Basic>(k: K, v: Basic[K]) => {
    if (k === 'employeeId') { idEdited.current = true; setIdTaken(null); }
    setBasic({ ...basic, [k]: v });
  };

  const missing = {
    firstName: !basic.firstName.trim(),
    lastName: !basic.lastName.trim(),
    employeeId: !basic.employeeId.trim(),
    doj: !basic.doj.trim(),
    workEmail: !basic.workEmail.trim(),
    personalEmail: Boolean(basic.personalEmail.trim()) && !/^\S+@\S+\.\S+$/.test(basic.personalEmail.trim()),
    gender: !basic.gender.trim(),
    designation: !basic.designation.trim(),
    department: !basic.department.trim(),
  };
  const fullName = `${basic.firstName.trim()} ${basic.lastName.trim()}`.trim();

  const saveAndContinue = async () => {
    setError('');
    if (step === 0) {
      // Basic details is the only step that must be complete: everything after
      // it attaches to a record that has to exist first.
      setTouched(true);
      if (Object.values(missing).some(Boolean)) {
        setError('Fill the fields marked with an asterisk before continuing.');
        return;
      }
      // A taken ID is said here, on the field, not after the invitation screen. If the check itself
      // cannot be reached the form goes on: the server refuses a taken ID when the account is made.
      const id = basic.employeeId.trim();
      setSaving(true);
      const taken = await checkEmployeeId(id).catch(() => null);
      setSaving(false);
      if (taken?.inUse) {
        setIdTaken({ id, next: taken.next });
        setError(`Employee ID ${id} is already in use.`);
        return;
      }
      setInvite(true);
      return;
    }
    if (step === 3) {
      // Shift template — assigning is a move, so skipping leaves them on the
      // org policy, which is the correct default.
      if (shiftId && createdUserId) {
        setSaving(true);
        try { await assignShift(shiftId, [createdUserId]); }
        catch (e) { setError((e as Error).message); setSaving(false); return; }
        setSaving(false);
      }
      setStep(step + 1);
      return;
    }
    if (step === STEPS.length - 1) {
      if (createdUserId && pickedParams.length > 0) {
        const problem = weightError(pickedParams, kpiWeights);
        if (problem) { setError(problem); return; }
        setSaving(true);
        try {
          // Assignments land in the next cycle: the live one is frozen so a
          // manager scoring right now never has the form change under them.
          await assignKpis({
            userId: createdUserId,
            period: cycle.next,
            parameterIds: pickedParams,
            weights: kpiWeights,
          });
        } catch (e) { setError((e as Error).message); setSaving(false); return; }
        setSaving(false);
      }
      await reload();
      setDone(true);
      return;
    }
    setStep(step + 1);
    setTouched(false);
  };

  /** Picking a template pre-fills the set; it stays editable per employee. */
  const applyTemplate = (templateId: string) => {
    setKpiTemplateId(templateId);
    const template = kpiTemplates.find((t) => t.id === templateId);
    if (!template) { setPickedParams([]); setKpiWeights({}); return; }
    setPickedParams(template.parameterIds);
    setKpiWeights(
      template.weights && Object.keys(template.weights).length
        ? { ...template.weights }
        : evenWeights(template.parameterIds),
    );
  };

  const toggleParam = (id: string) => {
    const next = pickedParams.includes(id)
      ? pickedParams.filter((p) => p !== id)
      : [...pickedParams, id];
    setPickedParams(next);
    // Re-spread evenly: a set whose weights no longer sum to 100 is refused.
    setKpiWeights(evenWeights(next));
  };

  // Reset the whole wizard to add another employee from the success screen.
  const addAnother = () => {
    setBasic(EMPTY_BASIC);
    setSuggestedId('');
    setIdTaken(null);
    suggestId();
    setStep(0);
    setInvite(false);
    setTouched(false);
    setDone(false);
    setCreatedUserId(null);
    setShiftId('');
    setKpiTemplateId('');
    setPickedParams([]);
    setKpiWeights({});
    setError('');
  };

  // Sending the invite is where the user is actually created; the wizard then
  // continues into the steps that attach things to them.
  const sendInvite = async () => {
    setSaving(true); setError('');
    try {
      const created = await createEmployee({
        name: fullName,
        email: basic.workEmail.trim(),
        personalEmail: basic.personalEmail.trim() || undefined,
        employeeType: prefill?.employeeType,
        onboardingTemplateId: prefill?.onboardingTemplateId,
        employeeId: basic.employeeId.trim() || undefined,
        designation: basic.designation.trim() || undefined,
        department: basic.department.trim() || undefined,
        location: basic.workLocation.trim() || undefined,
        gender: basic.gender || undefined,
        mobile: basic.mobile.trim() || undefined,
        fatherName: basic.fatherName.trim() || undefined,
        joiningDate: basic.doj || undefined,
        managerUserId: options.managers.find((m) => m.name === basic.manager)?.userId,
      });
      setCreatedUserId(created.userId);
      flash(created.onboardingJourneyId
        ? `${created.name} created — invitation sent to ${created.email}. Joined this month, so onboarding is on their app`
        : `${created.name} created — invitation sent to ${created.email}`);
      setInvite(false);
      setStep(1);
      setTouched(false);
    } catch (e) {
      if (isAccountLimitError(e)) setAtLimit(true);
      else setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (atLimit) return <AccountLimitModal max={null} onClose={onClose} />;

  return (
    <div style={overlay} onClick={onClose}>
      <div className="pd-form" style={modalCard} onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', padding: '20px 24px 0' }}>
          <div style={{ fontSize: 22, fontWeight: 600, letterSpacing: '-.02em', lineHeight: 1.2 }}>{invite ? 'Create user' : 'Add employee'}</div>
          <button onClick={onClose} style={iconBtn}><IconClose size={16} /></button>
        </div>

        {done ? (
          <>
            <div style={{ padding: '26px 40px', overflowY: 'auto', flex: 1 }}>
              <SuccessScreen name={fullName || 'this employee'} employeeId={basic.employeeId} designation={basic.designation} department={basic.department} orgName={user?.company ?? 'your organisation'} />
            </div>
            <div style={footBar}>
              <button onClick={addAnother} className="pd-btn">Add another employee</button>
              <button onClick={onClose} className="pd-btn primary" style={{ marginLeft: 'auto' }}>Done</button>
            </div>
          </>
        ) : invite ? (
          <>
            <div style={{ padding: '26px 40px', overflowY: 'auto', flex: 1 }}>
              <InviteScreen name={fullName || 'this employee'} email={basic.workEmail} employeeId={basic.employeeId} orgName={user?.company ?? 'your organisation'} />
            </div>
            <div style={footBar}>
              <button onClick={() => { setInvite(false); setError(''); }} className="pd-btn">← Back</button>
              {error && <div style={{ fontSize: 13, fontWeight: 400, color: 'var(--bad)' }}>{error}</div>}
              <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
                <button onClick={onClose} className="pd-btn">Cancel</button>
                <button onClick={() => void sendInvite()} disabled={saving} className="pd-btn primary">
                  {saving ? 'Creating…' : 'Send invitation & create user'}
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            {/* Progress bar */}
            <div style={{ padding: '18px 24px 18px', borderBottom: '1px solid var(--line)' }}>
              <Progress step={step} onJump={(i) => { setStep(i); setTouched(false); }} />
            </div>

            {/* Body */}
            <div style={{ padding: '26px 40px', overflowY: 'auto', flex: 1, background: 'var(--surface)' }}>
              <div style={{ width: '100%', maxWidth: 1040, margin: '0 auto' }}>
                {step === 0 ? (
                  <BasicStep basic={basic} set={set} touched={touched} missing={missing} options={options}
                    idSuggested={Boolean(suggestedId) && basic.employeeId === suggestedId}
                    idTaken={idTaken && idTaken.id === basic.employeeId.trim() ? idTaken : null}
                    onUseId={(id) => { setError(''); set('employeeId', id); }} />
                ) : step === 1 ? (
                  <PersonalStep userId={createdUserId} personalEmail={basic.personalEmail} />
                ) : step === 2 ? (
                  <PaymentStep holderName={fullName} />
                ) : step === 3 ? (
                  <ShiftTemplateStep shifts={shifts} loading={shiftsLoading} chosen={shiftId} onChoose={setShiftId} name={fullName} />
                ) : (
                  <FeedbackParametersStep
                    templates={kpiTemplates}
                    parameters={kpiParams}
                    loading={kpiLoading}
                    templateId={kpiTemplateId}
                    picked={pickedParams}
                    weights={kpiWeights}
                    period={cycle.next}
                    onTemplate={applyTemplate}
                    onToggle={toggleParam}
                    onWeight={(id, value) => setKpiWeights({ ...kpiWeights, [id]: value })}
                  />
                )}
              </div>
            </div>

            {/* Footer */}
            <div style={footBar}>
              {step > 0 && <button onClick={() => { setStep(step - 1); setTouched(false); setError(''); }} className="pd-btn">← Back</button>}
              <button onClick={() => void saveAndContinue()} disabled={saving} className="pd-btn primary">
                {saving ? 'Saving…' : step < STEPS.length - 1 ? 'Save and Continue' : 'Save & Finish'}
              </button>
              <button onClick={onClose} className="pd-btn">Cancel</button>
              <div style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 400, color: error ? 'var(--bad)' : 'var(--ink-3)' }}>
                {error || <><span style={{ color: 'var(--bad)' }}>*</span> indicates mandatory fields</>}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function InviteScreen({ name, email, employeeId, orgName }: { name: string; email: string; employeeId: string; orgName: string }) {
  const shownEmail = email || 'their work email';
  return (
    <div style={{ maxWidth: 620, margin: '10px auto' }}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center' }}>
        <div style={{ width: 64, height: 64, borderRadius: 'var(--r-lg)', background: 'var(--surface-2)', color: 'var(--accent-ink)', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 18 }}>
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="5" width="18" height="14" rx="2.5" />
            <path d="M3.5 6.5 12 13l8.5-6.5" />
          </svg>
        </div>
        <div style={{ fontSize: 17, fontWeight: 600, color: 'var(--ink)' }}>Send login credentials to {name}</div>
        <div style={{ fontSize: 14, color: 'var(--ink-3)', marginTop: 8, lineHeight: 1.55, maxWidth: 500 }}>
          Clicking <strong style={{ color: 'var(--ink-2)' }}>Send invitation</strong> creates this user and emails them a link with login credentials to sign in to their Sowaka Connect portal.
        </div>
      </div>

      {/* Email preview card */}
      <div style={{ marginTop: 26, border: '1px solid transparent', borderRadius: 16, overflow: 'hidden', background: 'var(--surface)', boxShadow: 'var(--shadow)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '13px 16px', borderBottom: '1px solid var(--line)', background: 'var(--surface-2)' }}>
          <span style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--ink-3)', letterSpacing: '.03em', textTransform: 'uppercase' }}>To</span>
          <span style={{ fontSize: 14, fontWeight: 500, color: 'var(--ink)' }}>{shownEmail}</span>
          {employeeId && <span style={{ marginLeft: 'auto', fontSize: 13, color: 'var(--ink-3)' }}>{employeeId}</span>}
        </div>
        <div style={{ padding: '16px 18px' }}>
          <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--ink)' }}>Welcome to Sowaka Connect 👋</div>
          <div style={{ fontSize: 13, color: 'var(--ink-2)', marginTop: 8, lineHeight: 1.6 }}>
            Hi {name}, an account has been created for you at {orgName}. Use the button below to set your
            password and sign in to view payslips, submit IT declarations and raise reimbursement claims.
          </div>
          <div style={{ marginTop: 14 }}>
            <span style={{ display: 'inline-block', background: 'var(--accent-grad)', color: 'var(--on-accent)', fontSize: 13, fontWeight: 500, padding: '9px 16px', borderRadius: 10 }}>Set password &amp; sign in</span>
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'center', marginTop: 16, fontSize: 11.5, color: 'var(--ink-3)' }}>
        <span>Nothing is sent until you press <strong style={{ color: 'var(--ink-3)' }}>Send invitation</strong>.</span>
      </div>
    </div>
  );
}

// —— Shift template step —————————————————————————————————————————————
// Skipping leaves them on the org policy, which is what everyone unassigned
// follows — so "none" is a real answer, not an unfinished one.
function ShiftTemplateStep({ shifts, loading, chosen, onChoose, name }: {
  shifts: ShiftDTO[];
  loading: boolean;
  chosen: string;
  onChoose: (id: string) => void;
  name: string;
}) {
  const withPolicy = shifts.filter((s) => s.policy && s.active);
  return (
    <div>
      <StepHeading
        title="Which shift is this employee on?"
        sub={`A shift decides how ${name || 'their'} attendance is graded — the working window, what counts as a half or full day, and the grace before an arrival is late.`}
      />
      <button onClick={() => onChoose('')} style={pickRow(chosen === '')}>
        <span style={pickDot(chosen === '')} />
        <span style={{ flex: 1 }}>
          <span style={pickTitle}>Follow the org policy</span>
          <span style={pickSub}>The default in Shifts › Policies. Nothing to assign.</span>
        </span>
      </button>
      {withPolicy.map((s) => (
        <button key={s.id} onClick={() => onChoose(s.id)} style={pickRow(chosen === s.id)}>
          <span style={pickDot(chosen === s.id)} />
          <span style={{ flex: 1 }}>
            <span style={pickTitle}>{s.name}</span>
            <span style={pickSub}>
              {s.policy.startTime}–{s.policy.endTime} · half day {s.policy.minHalfDayHours}h ·
              full day {s.policy.minFullDayHours}h · {shiftHeadcount(s)} already on it
            </span>
          </span>
        </button>
      ))}
      {loading && <SkeletonRows rows={2} cols={1} avatar={false} rowHeight={58} pad={0} />}
      {!loading && withPolicy.length === 0 && (
        <div style={emptyNote}>No shift templates yet — everyone follows the org policy.</div>
      )}
    </div>
  );
}

// —— Feedback parameters step ————————————————————————————————————————
// Starts from a template and stays editable for this one person, the same way
// a per-employee assignment works everywhere else.
function FeedbackParametersStep({
  templates, parameters, loading, templateId, picked, weights, period, onTemplate, onToggle, onWeight,
}: {
  templates: KpiTemplateDTO[];
  parameters: KpiParameterDTO[];
  loading: boolean;
  templateId: string;
  picked: string[];
  weights: Record<string, number>;
  period: string;
  onTemplate: (id: string) => void;
  onToggle: (id: string) => void;
  onWeight: (id: string, value: number) => void;
}) {
  const total = weightTotal(picked, weights);
  const byId = new Map(parameters.map((p) => [p.id, p]));
  return (
    <div>
      <StepHeading
        title="What will they be scored on?"
        sub={`Start from a template, then adjust it for this person. Assignments take effect from the ${period} cycle — the live one is frozen.`}
      />
      <Field label="Start from a template">
        <select value={templateId} onChange={(e) => onTemplate(e.target.value)} style={inputStyle}>
          <option value="">No template — pick parameters yourself</option>
          {templates.map((t) => (
            <option key={t.id} value={t.id}>{t.name} ({t.parameterIds.length} parameters)</option>
          ))}
        </select>
      </Field>

      <div style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--hi)', margin: '18px 0 8px' }}>
        Parameters {picked.length > 0 && `· ${picked.length} chosen`}
      </div>
      {loading ? (
        <SkeletonRows rows={3} cols={2} avatar={false} rowHeight={50} pad={0} />
      ) : parameters.length === 0 ? (
        <div style={emptyNote}>No KPI parameters exist yet — add them under Performance › KPI Parameters.</div>
      ) : (
        <div style={{ border: '1px solid var(--line)', borderRadius: 12, overflow: 'hidden' }}>
          {parameters.map((p, i) => {
            const on = picked.includes(p.id);
            return (
              <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '11px 14px', borderTop: i === 0 ? 'none' : '1px solid var(--line)', background: on ? 'var(--accent-soft)' : 'var(--surface)' }}>
                <input type="checkbox" checked={on} onChange={() => onToggle(p.id)} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--ink)' }}>{p.title}</div>
                  {p.description && <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2 }}>{p.description}</div>}
                </div>
                {on && (
                  <div style={{ display: 'flex', alignItems: 'center', border: '1px solid var(--line)', borderRadius: 9, overflow: 'hidden', background: 'var(--surface)', width: 108 }}>
                    <input
                      type="number" min="0" max="100"
                      value={weights[p.id] ?? 0}
                      onChange={(e) => onWeight(p.id, Number(e.target.value) || 0)}
                      style={{ border: 'none', outline: 'none', padding: '7px 9px', fontSize: 13.5, width: '100%', background: 'transparent' }}
                    />
                    <span style={{ padding: '7px 9px', color: 'var(--ink-3)', borderLeft: '1px solid var(--line)', fontSize: 12.5 }}>%</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {picked.length > 0 && (
        <div style={{ ...emptyNote, marginTop: 12, color: total === 100 ? 'var(--ok)' : 'var(--warn)', background: total === 100 ? 'var(--ok-bg)' : 'var(--warn-bg)', borderColor: total === 100 ? 'var(--ok-line)' : 'var(--warn-line)' }}>
          Weights total <strong>{total}%</strong>
          {total === 100 ? ' — ready to assign.' : ' — they must add up to 100 before this can be saved.'}
          {' '}Scored parameters: {picked.map((id) => byId.get(id)?.title).filter(Boolean).join(', ')}.
        </div>
      )}
    </div>
  );
}

function StepHeading({ title, sub }: { title: string; sub: string }) {
  return (
    <div style={{ marginBottom: 18 }}>
      <div style={{ fontSize: 16, fontWeight: 600, letterSpacing: '-.01em', color: 'var(--ink)' }}>{title}</div>
      <div style={{ fontSize: 13, color: 'var(--ink-3)', marginTop: 2, lineHeight: 1.5 }}>{sub}</div>
    </div>
  );
}

const pickRow = (on: boolean): CSSProperties => ({
  display: 'flex', alignItems: 'flex-start', gap: 12, width: '100%', textAlign: 'left',
  padding: '14px 16px', marginBottom: 10, cursor: 'pointer',
  border: `1px solid ${on ? 'var(--accent)' : 'var(--line)'}`, borderRadius: 16,
  background: on ? 'linear-gradient(140deg, var(--accent-soft), var(--surface) 75%)' : 'var(--surface)', font: 'inherit',
  boxShadow: on ? '0 0 0 3px var(--accent-soft)' : 'none',
});
const pickDot = (on: boolean): CSSProperties => ({
  width: 18, height: 18, borderRadius: '50%', flexShrink: 0, marginTop: 2,
  border: `${on ? 5 : 1.5}px solid ${on ? 'var(--accent)' : 'var(--line-2)'}`, background: 'var(--surface)',
});
const pickTitle: CSSProperties = { display: 'block', fontSize: 14, fontWeight: 500, color: 'var(--ink)' };
const pickSub: CSSProperties = { display: 'block', fontSize: 11.5, color: 'var(--ink-3)', marginTop: 2, lineHeight: 1.5 };
const emptyNote: CSSProperties = {
  fontSize: 13, color: 'var(--ink-2)', background: 'var(--surface-2)', border: '1px solid var(--line)',
  borderRadius: 14, padding: '12px 14px', lineHeight: 1.5,
};

function SuccessScreen({ name, employeeId, designation, department, orgName }: { name: string; employeeId: string; designation: string; department: string; orgName: string }) {
  return (
    <div style={{ maxWidth: 560, margin: '18px auto', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center' }}>
      <div style={{ width: 72, height: 72, borderRadius: '50%', background: 'var(--ok-bg)', color: 'var(--ok)', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 20 }}>
        <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12.5 9.5 18 20 6.5" /></svg>
      </div>
      <div style={{ fontSize: 21, fontWeight: 600, color: 'var(--ink)' }}>
        Successfully added {name} to {orgName}
      </div>
      <div style={{ fontSize: 14, color: 'var(--ink-3)', marginTop: 10, lineHeight: 1.55, maxWidth: 480 }}>
        Their employee record is now live. You can review or edit it any time from the Employees list, and payroll will pick them up on their first eligible pay run.
      </div>

      {(employeeId || designation || department) && (
        <div style={{ marginTop: 24, width: '100%', border: '1px solid transparent', borderRadius: 16, background: 'var(--surface)', padding: '16px 18px', display: 'flex', gap: 14, alignItems: 'center', textAlign: 'left', boxShadow: 'var(--shadow)' }}>
          <div style={{ width: 44, height: 44, borderRadius: '50%', background: 'var(--surface-2)', color: 'var(--accent-ink)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 17, fontWeight: 600, flexShrink: 0 }}>
            {name.slice(0, 1).toUpperCase()}
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--ink)' }}>{name}</div>
            <div style={{ fontSize: 13, color: 'var(--ink-3)', marginTop: 2 }}>
              {[employeeId, designation, department].filter(Boolean).join('  ·  ')}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Progress({ step, onJump }: { step: number; onJump: (i: number) => void }) {
  return (
    <div className="pd-steps">
      {STEPS.map((label, i) => {
        const done = i < step;
        const active = i === step;
        return (
          <button key={label} onClick={() => onJump(i)} className={active ? 'pd-step on' : done ? 'pd-step done' : 'pd-step'}>
            <i>{done ? '✓' : i + 1}</i>
            {label}
          </button>
        );
      })}
    </div>
  );
}

function BasicStep({ basic, set, touched, missing, options, idSuggested, idTaken, onUseId }: {
  basic: Basic;
  set: <K extends keyof Basic>(k: K, v: Basic[K]) => void;
  touched: boolean;
  missing: Record<string, boolean>;
  options: RosterOptions;
  /** The field still holds the ID the form opened with. */
  idSuggested: boolean;
  /** The ID in the field is taken; `next` is the free one to offer. */
  idTaken: { id: string; next: string } | null;
  onUseId: (id: string) => void;
}) {
  return (
    <div>
      {/* Employee name */}
      <div style={grid3}>
        <Field label="First name" required error={touched && missing.firstName}>
          <input autoFocus value={basic.firstName} onChange={(e) => set('firstName', e.target.value)} placeholder="e.g. Ananya" style={inputStyle} />
        </Field>
        <Field label="Middle name">
          <input value={basic.middleName} onChange={(e) => set('middleName', e.target.value)} style={inputStyle} />
        </Field>
        <Field label="Last name" required error={touched && missing.lastName}>
          <input value={basic.lastName} onChange={(e) => set('lastName', e.target.value)} placeholder="e.g. Rao" style={inputStyle} />
        </Field>
      </div>

      {/* Employee ID + joining date */}
      <div style={grid2}>
        <Field label="Employee ID" required error={touched && missing.employeeId}
          note={idTaken ? (
            <span style={{ color: 'var(--bad)', fontWeight: 500 }}>
              {idTaken.id} is already in use.
              {idTaken.next && (
                <button type="button" onClick={() => onUseId(idTaken.next)}
                  style={{ border: 'none', background: 'none', padding: 0, marginLeft: 6, font: 'inherit', color: 'var(--accent)', cursor: 'pointer' }}>
                  Use {idTaken.next}
                </button>
              )}
            </span>
          ) : idSuggested ? 'Next ID after the last one. You can change it.' : undefined}>
          <input value={basic.employeeId} onChange={(e) => set('employeeId', e.target.value.toUpperCase())} placeholder="e.g. 1234"
            style={idTaken ? { ...inputStyle, borderColor: 'var(--bad)' } : inputStyle} />
        </Field>
        <Field label="Date of Joining" required error={touched && missing.doj}>
          <input type="date" value={basic.doj} onChange={(e) => set('doj', e.target.value)} style={inputStyle} />
        </Field>
      </div>

      {/* Payroll inclusion — appears once a joining date is chosen. */}
      {basic.doj && (
        <div style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: 12, padding: '14px 16px', marginBottom: 18, animation: 'fade .2s ease both' }}>
          <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-2)', marginBottom: 3 }}>Include in payroll from</div>
          <div style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 10 }}>This joining date falls in the current pay period — choose when payroll should start.</div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <RadioCard checked={basic.payrollInclusion === 'this'} onClick={() => set('payrollInclusion', 'this')} title={`This month · ${options.thisMonth}`} sub="Employee is paid in the current run (pro-rated from joining date)." />
            <RadioCard checked={basic.payrollInclusion === 'next'} onClick={() => set('payrollInclusion', 'next')} title={`Next month · ${options.nextMonth}`} sub="Employee starts in next month's payroll run." />
          </div>
        </div>
      )}

      {/* Work email + mobile */}
      <div style={grid2}>
        <Field label="Work Email" required error={touched && missing.workEmail}>
          <input type="email" value={basic.workEmail} onChange={(e) => set('workEmail', e.target.value)} placeholder="name@company.com" style={inputStyle} />
        </Field>
        <Field label="Mobile Number">
          <input value={basic.mobile} onChange={(e) => set('mobile', e.target.value)} placeholder="+91 98765 43210" style={inputStyle} />
        </Field>
      </div>

      <div style={grid2}>
        <Field label="Father's name">
          <input value={basic.fatherName} maxLength={120} onChange={(e) => set('fatherName', e.target.value)} placeholder="e.g. Arvind Rao" style={inputStyle} />
        </Field>
      </div>

      {/* Personal email (24 Nov): their own address, for the joining portal and onboarding on the app */}
      <div style={grid2}>
        <Field label="Personal Email" error={touched && missing.personalEmail}>
          <input type="email" value={basic.personalEmail} onChange={(e) => set('personalEmail', e.target.value)} placeholder="e.g. name@gmail.com" style={inputStyle} />
        </Field>
        <div />
      </div>

      {/* Email info callout */}
      <div style={infoCallout}>
        <span style={infoIcon}>i</span>
        <span>You cannot change this <strong>Email</strong> address later on, as it will be used to send payslips and for the employee to sign in to their portal, where they can view / download their payslips.</span>
      </div>

      {/* Director */}
      <label style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 14, fontWeight: 400, color: 'var(--ink-2)', cursor: 'pointer', margin: '20px 0' }}>
        <input type="checkbox" checked={basic.isDirector} onChange={(e) => set('isDirector', e.target.checked)} />
        <span>Employee is a <strong>Director / person with substantial interest</strong> in the company.</span>
        <InfoDot text="Directors / persons with substantial interest are reported in Form 12BA (statement of perquisites). Enabling this changes their tax treatment and payroll output." />
      </label>

      {/* Gender + work location */}
      <div style={grid2}>
        <Field label="Gender" required error={touched && missing.gender}>
          <Select value={basic.gender} onChange={(v) => set('gender', v)} placeholder="Select gender" options={GENDERS} />
        </Field>
        <Field label="Work Location" required>
          <TypeOrPick id="new-emp-location" value={basic.workLocation} onChange={(v) => set('workLocation', v)} placeholder="Type or pick a location" options={options.locations} />
        </Field>
      </div>

      {/* Designation + department */}
      <div style={grid2}>
        <Field label="Designation" required error={touched && missing.designation}>
          <TypeOrPick id="new-emp-designation" value={basic.designation} onChange={(v) => set('designation', v)} placeholder="Type or pick a designation" options={options.designations} />
        </Field>
        <Field label="Department" required error={touched && missing.department}>
          <TypeOrPick id="new-emp-department" value={basic.department} onChange={(v) => set('department', v)} placeholder="Type or pick a department" options={options.departments} />
        </Field>
      </div>

      {/* Reporting manager */}
      <div style={grid2}>
        <Field label="Manager Name">
          <Select value={basic.manager} onChange={(v) => set('manager', v)} placeholder="Select reporting manager" options={options.managers.map((m) => m.name)} />
        </Field>
        <div />
      </div>
    </div>
  );
}

type SalaryGroup = 'statutory' | 'structure' | 'benefits';
const SALARY_GROUPS: { key: SalaryGroup; title: string; sub?: string }[] = [
  { key: 'statutory', title: 'Statutory Components' },
  { key: 'structure', title: 'Salary Structure' },
  { key: 'benefits', title: 'Other Benefits', sub: 'Optional add-ons to the employee salary structure.' },
];

type SalaryData = {
  epf: boolean;
  pfAccountNumber: string;
  uan: string;
  contributeEps: boolean;
  esi: boolean;
  esiNumber: string;
  lwf: boolean;
  statutoryBonus: boolean;
  bonusCategory: string;
  salaryTemplate: string;
  annualCtc: string;
};
const EMPTY_SALARY: SalaryData = { epf: false, pfAccountNumber: '', uan: '', contributeEps: true, esi: false, esiNumber: '', lwf: false, statutoryBonus: false, bonusCategory: '', salaryTemplate: '', annualCtc: '1200000' };
const BONUS_CATEGORIES = ['Highly skilled', 'Skilled', 'None'];

function inrRupees(n: number): string {
  return '₹' + Math.round(n).toLocaleString('en-IN');
}
function inrPlain(n: number): string {
  return Math.round(n).toLocaleString('en-IN');
}

// Mock salary templates (mirror the Salary Templates screen). Each carries the
// statutory defaults that get prefilled when the template is selected. (Salary
// component prefill will happen in the Salary Structure group later.)
type TemplateStatutory = { epf: boolean; esi: boolean; lwf: boolean; statutoryBonus: boolean };
const SALARY_TEMPLATES: Record<string, TemplateStatutory> = {
  Standard: { epf: true, esi: true, lwf: true, statutoryBonus: false },
  'Junior — Below Taxable': { epf: true, esi: true, lwf: true, statutoryBonus: true },
  'Senior Management': { epf: true, esi: false, lwf: false, statutoryBonus: false },
  'Contract / Consultant': { epf: false, esi: false, lwf: false, statutoryBonus: false },
};

/**
 * Kept, unrendered, until payroll is wired up: the design is finished and
 * throwing it away would mean rebuilding it. Exported so it stays compiled
 * rather than rotting behind a lint suppression.
 */
export function SalaryStep() {
  const [open, setOpen] = useState<SalaryGroup | ''>('statutory');
  const [saved, setSaved] = useState<Record<SalaryGroup, boolean>>({ statutory: false, structure: false, benefits: false });
  const [sal, setSal] = useState<SalaryData>(EMPTY_SALARY);
  const set = <K extends keyof SalaryData>(k: K, v: SalaryData[K]) => setSal((s) => ({ ...s, [k]: v }));

  const saveGroup = (key: SalaryGroup) => {
    setSaved((s) => ({ ...s, [key]: true }));
    const idx = SALARY_GROUPS.findIndex((g) => g.key === key);
    const next = SALARY_GROUPS[idx + 1];
    setOpen(next ? next.key : '');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {SALARY_GROUPS.map((g) => {
        const isOpen = open === g.key;
        const isSaved = saved[g.key];
        return (
          <div key={g.key} style={{ border: '1px solid transparent', borderRadius: 16, background: 'var(--surface)', overflow: 'hidden', boxShadow: 'var(--shadow)' }}>
            <button
              onClick={() => setOpen(isOpen ? '' : g.key)}
              style={{ display: 'flex', alignItems: 'center', gap: 14, width: '100%', padding: '16px 20px', background: isOpen ? 'var(--surface-2)' : 'var(--surface)', border: 'none', cursor: 'pointer', textAlign: 'left' }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                  <span style={{ fontSize: 14, fontWeight: 600, color: isOpen ? 'var(--accent-ink)' : 'var(--ink)' }}>{g.title}</span>
                  {isSaved && !isOpen && <span style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--ok)', background: 'var(--ok-bg)', borderRadius: 'var(--r-lg)', padding: '2px 9px' }}>Saved</span>}
                </div>
                {g.sub && <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 3 }}>{g.sub}</div>}
                {isSaved && !isOpen && g.key === 'statutory' && <StatutorySummary sal={sal} />}
              </div>
              <span style={{ fontSize: 17, color: 'var(--ink-4)', transform: isOpen ? 'rotate(90deg)' : 'none', transition: 'transform .18s' }}>›</span>
            </button>
            {isOpen && (
              <div style={{ padding: '18px 20px 20px', borderTop: '1px solid var(--line)' }}>
                {g.key === 'statutory' ? (
                  <StatutoryComponents sal={sal} set={set} />
                ) : g.key === 'structure' ? (
                  <SalaryStructureGroup sal={sal} set={set} />
                ) : (
                  <OtherBenefitsGroup sal={sal} />
                )}
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--line)' }}>
                  <button onClick={() => saveGroup(g.key)} className="pd-btn primary">Save</button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function StatutorySummary({ sal }: { sal: SalaryData }) {
  const items: [string, boolean][] = [
    ["Employees' Provident Fund", sal.epf],
    ["Employees' State Insurance", sal.esi],
    ['Labour Welfare Fund', sal.lwf],
    ['Statutory Bonus', sal.statutoryBonus],
  ];
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
      {sal.salaryTemplate && (
        <span style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--accent-ink)' }}>Template: {sal.salaryTemplate} ·</span>
      )}
      {items.map(([label, on]) => (
        <span key={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, fontWeight: 400, color: on ? 'var(--ok)' : 'var(--ink-3)' }}>
          <span style={{ fontWeight: 600 }}>{on ? '✓' : '✕'}</span>
          {label}
        </span>
      ))}
      {sal.bonusCategory && (
        <span style={{ fontSize: 11.5, fontWeight: 400, color: 'var(--ink-3)' }}>· Category: {sal.bonusCategory}</span>
      )}
    </div>
  );
}

function StatutoryComponents({ sal, set }: { sal: SalaryData; set: <K extends keyof SalaryData>(k: K, v: SalaryData[K]) => void }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Salary template — selecting it auto-applies and locks the components. */}
      <SalaryTemplatePicker sal={sal} set={set} />

      <div style={{ borderTop: '1px solid var(--line)' }} />

      {/* EPF */}
      <div>
        <CheckRow checked={sal.epf} onChange={(v) => set('epf', v)} label="Employees' Provident Fund" />
        {sal.epf && (
          <div style={subPanel}>
            <div style={grid2}>
              <Field label="PF Account Number">
                <input value={sal.pfAccountNumber} onChange={(e) => set('pfAccountNumber', e.target.value.toUpperCase())} placeholder="e.g. KA/BNG/0012345/000/0001234" style={inputStyle} />
              </Field>
              <Field label="Universal Account Number">
                <input value={sal.uan} onChange={(e) => set('uan', e.target.value)} placeholder="12-digit UAN" style={inputStyle} />
              </Field>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 14, fontWeight: 400, color: 'var(--ink-2)', cursor: 'pointer' }}>
              <input type="checkbox" checked={sal.contributeEps} onChange={(e) => set('contributeEps', e.target.checked)} />
              <span>Contribute to <strong>Employee Pension Scheme</strong></span>
              <InfoDot text="Employees enrolled in the Provident Fund on or before 1 September 2014, and employees who join after 1 September 2014 drawing monthly wages up to ₹15,000, must contribute to the Employee Pension Scheme (Employees' Pension Scheme, 1995). Employees drawing more than ₹15,000 a month need not contribute — their share goes entirely to their provident fund account." />
            </label>
          </div>
        )}
      </div>

      {/* ESI */}
      <div>
        <CheckRow checked={sal.esi} onChange={(v) => set('esi', v)} label="Employees' State Insurance" />
        {sal.esi && (
          <div style={subPanel}>
            <div style={grid2}>
              <Field label="ESI Insurance Number">
                <input value={sal.esiNumber} onChange={(e) => set('esiNumber', e.target.value)} placeholder="17-digit ESI number" style={inputStyle} />
              </Field>
              <div />
            </div>
            <div style={{ fontSize: 13, color: 'var(--ink-3)', lineHeight: 1.55 }}>
              ESI deductions will be made only if the monthly salary is less than or equal to ₹21,000 (Employees'
              State Insurance Act, 1948). If the employee gets a salary revision, they continue making ESI contributions
              until the contribution period in which the salary was revised ends.
            </div>
          </div>
        )}
      </div>

      {/* LWF */}
      <CheckRow checked={sal.lwf} onChange={(v) => set('lwf', v)} label="Labour Welfare Fund" />

      {/* Statutory Bonus */}
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 14, fontWeight: 500, color: 'var(--ink)', cursor: 'pointer' }}>
        <input type="checkbox" checked={sal.statutoryBonus} onChange={(e) => set('statutoryBonus', e.target.checked)} />
        Statutory Bonus
        <InfoDot text="Statutory bonus is mandatory for employees drawing a monthly salary of ₹21,000 or less, under the Payment of Bonus Act, 1965." />
      </label>

      {/* Employee category — independent of the above */}
      <div style={grid2}>
        <Field label="Employee category">
          <Select value={sal.bonusCategory} onChange={(v) => set('bonusCategory', v)} placeholder="Select category" options={BONUS_CATEGORIES} />
        </Field>
        <div />
      </div>
    </div>
  );
}

function SalaryTemplatePicker({ sal, set }: { sal: SalaryData; set: <K extends keyof SalaryData>(k: K, v: SalaryData[K]) => void }) {
  const applyTemplate = (name: string) => {
    set('salaryTemplate', name);
    if (!name) return;
    const t = SALARY_TEMPLATES[name];
    // Prefill the statutory settings from the template (adjustable below).
    set('epf', t.epf);
    set('esi', t.esi);
    set('lwf', t.lwf);
    set('statutoryBonus', t.statutoryBonus);
  };
  return (
    <div>
      <div style={grid2}>
        <Field label="Salary Template">
          <Select value={sal.salaryTemplate} onChange={applyTemplate} placeholder="Select a template" options={Object.keys(SALARY_TEMPLATES)} />
        </Field>
        <div />
      </div>

      {sal.salaryTemplate && (
        <div style={{ animation: 'fade .2s ease both', display: 'flex', gap: 10, alignItems: 'flex-start', background: 'var(--ok-bg)', border: '1px solid var(--ok-line)', borderRadius: 10, padding: '11px 14px', fontSize: 13, color: 'var(--ok)', lineHeight: 1.5 }}>
          <span style={{ fontWeight: 600 }}>✓</span>
          <span>The <strong>{sal.salaryTemplate}</strong> template has been applied — its EPF, ESI and other statutory settings are prefilled below. Salary components will be prefilled in the Salary Structure step.</span>
        </div>
      )}
    </div>
  );
}

const SR_COLS = '2.2fr 1.9fr 1.05fr 1.05fr';

function SRHead({ label, tag }: { label: string; tag?: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, padding: '11px 16px', background: 'var(--surface-2)', borderBottom: '1px solid var(--line)' }}>
      <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--accent-ink)' }}>{label}</span>
      {tag && <span style={{ fontSize: 11.5, fontWeight: 500, letterSpacing: '.06em', color: 'var(--ink-4)' }}>{tag}</span>}
    </div>
  );
}

function SRRow({ name, sub, info, extra, calc, monthly, annual }: { name: string; sub?: string; info?: string; extra?: ReactNode; calc: ReactNode; monthly: ReactNode; annual: ReactNode }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: SR_COLS, gap: 12, padding: '12px 16px', borderBottom: '1px solid var(--line)', alignItems: 'center' }}>
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 400, color: 'var(--ink)' }}>{name}{info && <InfoDot text={info} />}</div>
        {sub && <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 2 }}>{sub}</div>}
        {extra}
      </div>
      <div style={{ fontSize: 13, color: 'var(--ink-2)' }}>{calc}</div>
      <div style={{ textAlign: 'right', fontSize: 13, color: 'var(--ink)', fontVariantNumeric: 'tabular-nums' }}>{monthly}</div>
      <div style={{ textAlign: 'right', fontSize: 13, color: 'var(--ink)', fontVariantNumeric: 'tabular-nums' }}>{annual}</div>
    </div>
  );
}

const srInput: CSSProperties = { width: 84, height: 34, padding: '0 10px', border: '1px solid var(--line-2)', borderRadius: 10, fontSize: 13, textAlign: 'right', fontFamily: 'inherit', background: 'var(--surface)', color: 'var(--ink)', boxSizing: 'border-box' };
const srPct: CSSProperties = { width: 54, height: 34, padding: '0 8px', border: '1px solid var(--line-2)', borderRadius: 10, fontSize: 13, fontFamily: 'inherit', background: 'var(--surface)', color: 'var(--ink)', boxSizing: 'border-box' };
const srUnit: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, height: 34, padding: '0 10px', border: '1px solid var(--line-2)', borderRadius: 10, fontSize: 12.5, background: 'var(--surface-2)', color: 'var(--ink-2)', whiteSpace: 'nowrap', boxSizing: 'border-box' };
const sysCalc = <span style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>System Calculated</span>;

// Voluntary benefits configured for the org that can be added to an employee's
// structure. Each may depend on a statutory component being enabled — e.g. VPF is
// a voluntary top-up of the PF account, so it only makes sense when EPF is on.
// (Statutory-driven contributions like ESI / LWF are NOT here — they're governed
// by the checkboxes in Statutory Components, so offering them again would conflict.)
type BenefitOption = { label: string; requires?: keyof SalaryData; requiresLabel?: string };
const BENEFIT_OPTIONS: BenefitOption[] = [
  { label: 'Voluntary Provident Fund', requires: 'epf', requiresLabel: "Employees’ Provident Fund" },
  { label: 'National Pension System - Employer Contribution' },
  { label: 'Food / Meal Coupons' },
  { label: 'Group Health Insurance' },
  { label: 'Group Personal Accident Insurance' },
];

function SalaryStructureGroup({ sal, set }: { sal: SalaryData; set: <K extends keyof SalaryData>(k: K, v: SalaryData[K]) => void }) {
  if (!sal.salaryTemplate) {
    return (
      <div style={{ padding: '24px 0', textAlign: 'center', color: 'var(--ink-3)', fontSize: 13 }}>
        Select a <strong style={{ color: 'var(--ink-2)' }}>Salary Template</strong> in Statutory Components — the components will be prefilled here.
      </div>
    );
  }
  const ctc = Number(sal.annualCtc) || 0;
  const basicM = Math.round((ctc * 0.5) / 12);
  const basicA = basicM * 12;
  const hraM = Math.round(basicM * 0.5);
  const hraA = hraM * 12;

  return (
    <div>
      <div style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 16 }}>Set how the employee&rsquo;s salary is divided for accurate pay calculation.</div>

      <div style={grid2}>
        <Field label="Salary Template">
          <input value={sal.salaryTemplate} disabled style={{ ...inputStyle, background: 'var(--surface-2)', color: 'var(--ink-3)' }} />
        </Field>
        <Field label="Annual CTC" required>
          <input type="number" value={sal.annualCtc} onChange={(e) => set('annualCtc', e.target.value)} placeholder="e.g. 1000000" style={inputStyle} />
        </Field>
      </div>

      <div style={{ border: '1px solid var(--line)', borderRadius: 12, overflow: 'hidden' }}>
        {/* Column header */}
        <div style={{ display: 'grid', gridTemplateColumns: SR_COLS, gap: 12, padding: '11px 16px', background: 'var(--surface-2)', borderBottom: '1px solid var(--line)', fontSize: 12, fontWeight: 500, letterSpacing: 0, color: 'var(--ink-3)', textTransform: 'none' }}>
          <div>Salary Components</div>
          <div>Calculation Type</div>
          <div style={{ textAlign: 'right' }}>Monthly Amount</div>
          <div style={{ textAlign: 'right' }}>Annual Amount</div>
        </div>

        {/* One Time Earnings */}
        <SRHead label="One Time Earnings" tag="YEARLY" />
        <SRRow name="Bonus" calc="Fixed amount" monthly={<span style={{ color: 'var(--ink-4)' }}>—</span>} annual={<input readOnly value="0" style={srInput} />} />

        {/* Fixed CTC subtotal */}
        <div style={{ display: 'grid', gridTemplateColumns: SR_COLS, gap: 12, padding: '12px 16px', borderBottom: '1px solid var(--line)', alignItems: 'center' }}>
          <div style={{ gridColumn: '1 / 3', borderLeft: '3px solid var(--accent)', paddingLeft: 10 }}>
            <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink)' }}>Fixed CTC <span style={{ fontWeight: 400, color: 'var(--ink-3)' }}>(Annual CTC − One Time Earnings)</span></div>
            <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 3, lineHeight: 1.45 }}>Earnings based on the Cost to Company (CTC) are calculated using the Fixed CTC.</div>
          </div>
          <div />
          <div style={{ textAlign: 'right', fontSize: 13, fontWeight: 500, color: 'var(--ink)', fontVariantNumeric: 'tabular-nums' }}>{inrPlain(ctc)}</div>
        </div>

        {/* Earnings */}
        <SRHead label="Earnings" />
        <SRRow
          name="Basic"
          calc={<div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><input readOnly value="50" style={srPct} /><span style={srUnit}>% of CTC</span></div>}
          monthly={<input readOnly value={inrPlain(basicM)} style={srInput} />}
          annual={inrPlain(basicA)}
        />
        <SRRow
          name="House Rent Allowance"
          calc={<div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><input readOnly value="50" style={srPct} /><span style={srUnit}>% of Basic</span></div>}
          monthly={<input readOnly value={inrPlain(hraM)} style={srInput} />}
          annual={inrPlain(hraA)}
        />
        <SRRow
          name="Fixed Allowance"
          sub="Monthly CTC − Sum of all other components"
          info="The balancing component. It absorbs whatever is left of the monthly CTC after every other component is allocated."
          calc="Fixed amount"
          monthly={sysCalc}
          annual={sysCalc}
        />
        <SRRow
          name="Statutory Bonus"
          sub="Employment category: None"
          info="Statutory bonus is mandatory for employees drawing a monthly salary of ₹21,000 or less, under the Payment of Bonus Act, 1965."
          calc="8.33% of Statutory Bonus Wages"
          monthly={sysCalc}
          annual={sysCalc}
        />

        {/* Reimbursements */}
        <SRHead label="Reimbursements" />
        <SRRow name="Fuel Reimbursement" sub="Amount : ₹2,000.00" calc="Fixed amount" monthly={<input readOnly value="0" style={srInput} />} annual="0" />
        <SRRow name="Books and Periodicals Reimbursement" sub="Amount : ₹3,000.00" calc="Fixed amount" monthly={<input readOnly value="0" style={srInput} />} annual="0" />
        <SRRow name="Internet Reimbursement" sub="Amount : ₹1,800.00" calc="Fixed amount" monthly={<input readOnly value="0" style={srInput} />} annual="0" />

        {/* Flexible Benefit Plan Components */}
        <SRHead label="Flexible Benefit Plan Components" />
        <SRRow name="Meal Card" sub="Max Amount : ₹8,800" calc="Max Amount ₹8,800.00" monthly={<input readOnly value="0" style={srInput} />} annual="0" />

        {/* Benefits */}
        <SRHead label="Benefits" />
        <SRRow
          name="EPF - Employer Contribution"
          sub="Restricted to ₹15,000"
          extra={
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 8 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13, color: 'var(--ink-2)' }}><input type="checkbox" checked readOnly /> Contribute to Employee Pension Scheme</label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13, color: 'var(--ink-2)' }}><input type="checkbox" checked readOnly /> Contribute EPS at actual PF Wages</label>
            </div>
          }
          calc={<div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><input readOnly value="15000" style={srInput} /><span style={srUnit}>Restricted PF Wage ▾</span></div>}
          monthly={sysCalc}
          annual={sysCalc}
        />
        <SRRow
          name="Gratuity - Deduction - Employer Contribution"
          calc={<div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><input readOnly value="4.81" style={srPct} /><span style={srUnit}>% of Basic ▾</span></div>}
          monthly={inrPlain(2004)}
          annual={inrPlain(24048)}
        />

        {/* System Calculated total */}
        <div style={{ display: 'grid', gridTemplateColumns: SR_COLS, gap: 12, padding: '12px 16px', background: 'var(--accent-soft)', borderTop: '1px solid var(--line)', alignItems: 'center' }}>
          <div style={{ gridColumn: '1 / 3', display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--t-sky-i)' }}>
            <span style={infoIcon}>i</span>
            System Calculated Components&rsquo; Total <span style={{ color: '#5A8FD1', fontWeight: 500, cursor: 'pointer' }}>(Preview)</span>
          </div>
          <div style={{ textAlign: 'right', fontSize: 13, fontWeight: 500, color: 'var(--t-sky-i)', fontVariantNumeric: 'tabular-nums' }}>{inrPlain(18828)}</div>
          <div style={{ textAlign: 'right', fontSize: 13, fontWeight: 500, color: 'var(--t-sky-i)', fontVariantNumeric: 'tabular-nums' }}>{inrPlain(225936)}</div>
        </div>

        {/* Cost to Company */}
        <div style={{ display: 'grid', gridTemplateColumns: SR_COLS, gap: 12, padding: '14px 16px', background: 'var(--accent-soft)', alignItems: 'center' }}>
          <div style={{ gridColumn: '1 / 3', fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>Cost to Company</div>
          <div style={{ textAlign: 'right', fontSize: 13, fontWeight: 600, color: 'var(--accent-ink)', fontVariantNumeric: 'tabular-nums' }}>{inrRupees(Math.round(ctc / 12))}</div>
          <div style={{ textAlign: 'right', fontSize: 13, fontWeight: 600, color: 'var(--accent-ink)', fontVariantNumeric: 'tabular-nums' }}>{inrRupees(ctc)}</div>
        </div>
      </div>
    </div>
  );
}

function OtherBenefitsGroup({ sal }: { sal: SalaryData }) {
  // Benefits already configured for this employee are derived from the statutory
  // setup (EPF employer contribution only if EPF is on; Gratuity is standard).
  // Extra voluntary benefits can be added from the configured catalog — gated so
  // they never contradict the statutory selections.
  const [benefits, setBenefits] = useState<string[]>(
    [sal.epf && "Employees’ Provident Fund - Employer Contribution", 'Gratuity - Employer Contribution'].filter(Boolean) as string[],
  );
  const [adding, setAdding] = useState(false);

  // A benefit is addable if it isn't already added; its gate decides whether it's
  // selectable or shown disabled with the reason.
  const remaining = BENEFIT_OPTIONS.filter((b) => !benefits.includes(b.label));
  const isEnabled = (b: BenefitOption) => !b.requires || Boolean(sal[b.requires]);
  const anySelectable = remaining.some(isEnabled);

  return (
    <div>
      <div style={{ border: '1px solid var(--line)', borderRadius: 12, overflow: 'hidden' }}>
        {benefits.map((b) => (
          <div key={b} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 16px', borderBottom: '1px solid var(--line)' }}>
            <div style={{ width: 34, height: 34, borderRadius: 9, background: 'var(--surface-2)', color: 'var(--accent-ink)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2 4 6v6c0 5 3.5 8 8 10 4.5-2 8-5 8-10V6l-8-4z" /><path d="m9 12 2 2 4-4" /></svg>
            </div>
            <div style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 400, color: 'var(--ink)' }}>{b}</div>
            <button onClick={() => setBenefits((x) => x.filter((v) => v !== b))} title="Remove" style={{ display: 'inline-flex', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ink-4)', padding: 4 }}><IconClose size={15} /></button>
          </div>
        ))}

        <div style={{ padding: '12px 16px' }}>
          {adding ? (
            <select
              autoFocus
              value=""
              onChange={(e) => { if (e.target.value) { setBenefits((x) => [...x, e.target.value]); setAdding(false); } }}
              onBlur={() => setAdding(false)}
              style={{ ...inputStyle, maxWidth: 460 }}
            >
              <option value="">Select a benefit to add…</option>
              {remaining.map((o) => (
                <option key={o.label} value={o.label} disabled={!isEnabled(o)}>
                  {o.label}{isEnabled(o) ? '' : `  — requires ${o.requiresLabel}`}
                </option>
              ))}
            </select>
          ) : (
            <button
              onClick={() => setAdding(true)}
              disabled={!anySelectable}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: anySelectable ? 'pointer' : 'not-allowed', color: anySelectable ? 'var(--accent-ink)' : 'var(--ink-4)', fontSize: 13, fontWeight: 500, padding: 0 }}
            >
              <IconPlus size={15} /> Add Benefit
            </button>
          )}
        </div>
      </div>
      <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 10 }}>
        Only benefits configured for your organisation appear here. Some depend on a statutory component — e.g. Voluntary Provident Fund needs Employees&rsquo; Provident Fund enabled, so it stays disabled until you turn EPF on in Statutory Components.
      </div>
    </div>
  );
}

function CheckRow({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 14, fontWeight: 500, color: 'var(--ink)', cursor: 'pointer' }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

const subPanel: CSSProperties = { marginTop: 14, marginLeft: 26, padding: '16px 18px', background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: 12 };

// —— Payment information step ————————————————————————————————————————
// No Direct Deposit: Sowaka does not move money, so offering an "automated
// process" would promise a disbursement that never happens. The remaining
// three record how the employee was paid elsewhere.
type PayMode = 'bank' | 'cheque' | 'cash';
const PAY_MODES: { key: PayMode; title: string; sub: string; icon: ReactNode }[] = [
  {
    key: 'bank',
    title: 'Bank Transfer (Manual Process)',
    sub: "Download Bank Advice and process the payment through your bank's website.",
    icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9.5 12 4l9 5.5" /><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8" /><path d="M3 20h18" /></svg>,
  },
  {
    key: 'cheque',
    title: 'Cheque',
    sub: "Record the employee's pay as paid by cheque.",
    icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="2.5" y="6" width="19" height="12" rx="2" /><path d="M6 12h6M6 15h3" /><circle cx="17" cy="13" r="2" /></svg>,
  },
  {
    key: 'cash',
    title: 'Cash',
    sub: "Record the employee's pay as paid in cash.",
    icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="2.5" y="6" width="19" height="12" rx="2" /><circle cx="12" cy="12" r="3" /><path d="M6 9v6M18 9v6" /></svg>,
  },
];
function PaymentStep({ holderName }: { holderName: string }) {
  const [mode, setMode] = useState<PayMode>('bank');

  return (
    <div>
      <div style={{ fontSize: 17, fontWeight: 600, color: 'var(--ink)', marginBottom: 4 }}>
        How would you like to pay this employee?<span style={{ color: 'var(--bad)', marginLeft: 3 }}>*</span>
      </div>
      <div style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 18 }}>Choose the mode Sowaka Connect uses to record or disburse this employee&rsquo;s pay.</div>

      <div style={{ border: '1px solid var(--line)', borderRadius: 12, overflow: 'hidden', background: 'var(--surface)' }}>
        {PAY_MODES.map((m, i) => {
          const selected = mode === m.key;
          // Bank Transfer needs account details, shown inline once selected.
          const showBank = selected && m.key === 'bank';
          return (
            <div key={m.key}>
              <button
                onClick={() => setMode(m.key)}
                style={{
                  width: '100%', display: 'flex', alignItems: 'center', gap: 14, textAlign: 'left', cursor: 'pointer',
                  background: selected ? 'var(--surface-2)' : 'var(--surface)', border: 'none',
                  borderTop: i === 0 ? 'none' : '1px solid var(--line)', padding: '16px 18px',
                }}
              >
                <span style={{
                  width: 42, height: 42, borderRadius: 12, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: selected ? 'var(--surface-2)' : 'var(--surface-2)', color: selected ? 'var(--accent-ink)' : 'var(--ink-3)',
                }}>
                  {m.icon}
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 14, fontWeight: 500, color: 'var(--ink)' }}>{m.title}</span>
                  <span style={{ display: 'block', fontSize: 13, color: 'var(--ink-3)', marginTop: 2, lineHeight: 1.45 }}>{m.sub}</span>
                </span>
                <span style={{
                  width: 22, height: 22, borderRadius: '50%', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
                  border: `2px solid ${selected ? 'var(--accent)' : 'var(--line)'}`,
                  background: selected ? 'var(--accent-grad)' : 'var(--surface)', color: 'var(--on-accent)',
                }}>
                  {selected && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5 10 17.5 19 7" /></svg>}
                </span>
              </button>

              {showBank && (
                <div style={{ padding: '4px 18px 20px' }}>
                  <BankDetailsForm holderName={holderName} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const ACCOUNT_TYPES = ['Savings', 'Current'];

function BankDetailsForm({ holderName }: { holderName: string }) {
  const [accType, setAccType] = useState('Savings');
  return (
    <div style={{ ...subPanel, marginLeft: 0, marginTop: 6 }}>
      <Field label="Account Holder Name" required>
        <input defaultValue={holderName} placeholder="As printed on the passbook" style={inputStyle} />
      </Field>
      <Field label="Bank Name" required>
        <input placeholder="e.g. HDFC Bank" style={inputStyle} />
      </Field>
      <div style={grid2}>
        <Field label="Account Number" required>
          <input placeholder="e.g. 001234567890" style={inputStyle} />
        </Field>
        <Field label="Re-enter Account Number" required>
          <input placeholder="Confirm account number" style={inputStyle} />
        </Field>
      </div>
      <div style={grid2}>
        <Field label="IFSC" required>
          <input placeholder="AAAA0000000" maxLength={11} style={{ ...inputStyle, textTransform: 'uppercase', letterSpacing: '.05em' }} />
        </Field>
        <Field label="Account Type" required>
          <div style={{ display: 'flex', gap: 24, alignItems: 'center', height: 42 }}>
            {ACCOUNT_TYPES.map((t) => {
              const on = accType === t;
              return (
                <label key={t} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 14, fontWeight: 400, color: 'var(--ink)' }}>
                  <span style={{
                    width: 18, height: 18, borderRadius: '50%', flexShrink: 0,
                    border: `2px solid ${on ? 'var(--accent)' : 'var(--line-2)'}`,
                    background: on ? 'radial-gradient(circle, var(--accent) 42%, var(--surface) 46%)' : 'var(--surface)',
                  }} />
                  <input type="radio" name="accType" checked={on} onChange={() => setAccType(t)} style={{ display: 'none' }} />
                  {t}
                </label>
              );
            })}
          </div>
        </Field>
      </div>
      <div style={{ ...infoCallout, marginTop: 4 }}>
        <span style={infoIcon}>i</span>
        <span>Double-check the account number and IFSC — payouts to a wrong account can&rsquo;t be reversed.</span>
      </div>
    </div>
  );
}

/** Placeholder body for a step whose fields are not defined yet. */
export function StepStub({ title }: { title: string }) {
  return (
    <div style={{ padding: '48px 20px', textAlign: 'center', color: 'var(--ink-3)' }}>
      <div style={{ fontSize: 17, fontWeight: 600, color: 'var(--ink-2)' }}>{title}</div>
      <div style={{ fontSize: 13, marginTop: 8 }}>Fields for this step are being defined next.</div>
    </div>
  );
}

// —— Personal details step ————————————————————————————————————————————
type PersonalData = {
  dob: string;
  fatherName: string;
  pan: string;
  differentlyAbled: string;
  personalEmail: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  pin: string;
};
const EMPTY_PERSONAL: PersonalData = { dob: '', fatherName: '', pan: '', differentlyAbled: 'None', personalEmail: '', addressLine1: '', addressLine2: '', city: '', state: '', pin: '' };

const DISABILITY_TYPES = ['None', 'Visual impairment', 'Hearing impairment', 'Speech impairment', 'Locomotor disability', 'Intellectual disability', 'Multiple disabilities', 'Other'];
const IN_STATES = ['Andhra Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Odisha', 'Punjab', 'Rajasthan', 'Tamil Nadu', 'Telangana', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal'];

function ageFromDob(dob: string): string {
  if (!dob) return '';
  const b = new Date(dob);
  if (Number.isNaN(b.getTime())) return '';
  const now = new Date();
  let age = now.getFullYear() - b.getFullYear();
  const m = now.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < b.getDate())) age -= 1;
  return age >= 0 && age < 120 ? String(age) : '';
}

function PersonalStep({ userId, personalEmail }: { userId: string | null; personalEmail?: string }) {
  const [p, setP] = useState<PersonalData>(() => ({ ...EMPTY_PERSONAL, personalEmail: personalEmail ?? '' }));
  const set = <K extends keyof PersonalData>(k: K, v: PersonalData[K]) => setP((s) => ({ ...s, [k]: v }));
  const age = ageFromDob(p.dob);

  // Documents are filed one at a time — a type, then its file — and each is
  // uploaded the moment it is added, against the record Basic details created.
  const [docs, setDocs] = useState<EmployeeDocumentDTO[]>([]);
  const [docType, setDocType] = useState('');
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docBusy, setDocBusy] = useState(false);
  const [docError, setDocError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const addDoc = async () => {
    if (!userId || !docType || !docFile) return;
    setDocBusy(true); setDocError('');
    try {
      setDocs(await addEmployeeDocument(userId, docType, docFile));
      setDocType(''); setDocFile(null);
      if (fileRef.current) fileRef.current.value = '';
    } catch (e) { setDocError((e as Error).message); }
    finally { setDocBusy(false); }
  };
  const removeDoc = async (id: string) => {
    if (!userId) return;
    setDocError('');
    try { setDocs(await removeEmployeeDocument(userId, id)); }
    catch (e) { setDocError((e as Error).message); }
  };

  return (
    <div>
      {/* Date of birth + age */}
      <div style={grid2}>
        <Field label="Date of Birth" required>
          <input type="date" value={p.dob} onChange={(e) => set('dob', e.target.value)} style={inputStyle} />
        </Field>
        <Field label="Age">
          <input value={age} readOnly placeholder="—" style={{ ...inputStyle, background: 'var(--surface-2)', color: 'var(--ink-3)' }} />
        </Field>
      </div>

      {/* Father's name + PAN */}
      <div style={grid2}>
        <Field label="Father's Name" required>
          <input value={p.fatherName} onChange={(e) => set('fatherName', e.target.value)} placeholder="e.g. Arvind Jadhav" style={inputStyle} />
        </Field>
        <Field label="PAN">
          <input value={p.pan} onChange={(e) => set('pan', e.target.value.toUpperCase())} placeholder="e.g. AOQPJ8884F" maxLength={10} style={{ ...inputStyle, textTransform: 'uppercase', letterSpacing: '.05em' }} />
        </Field>
      </div>

      {/* Differently abled + personal email */}
      <div style={grid2}>
        <Field label="Differently Abled Type">
          <Select value={p.differentlyAbled} onChange={(v) => set('differentlyAbled', v)} placeholder="None" options={DISABILITY_TYPES} />
        </Field>
        <Field label="Personal Email Address">
          <input type="email" value={p.personalEmail} onChange={(e) => set('personalEmail', e.target.value)} placeholder="e.g. name@gmail.com" style={inputStyle} />
        </Field>
      </div>

      {/* Residential address */}
      <Field label="Residential Address">
        <input value={p.addressLine1} onChange={(e) => set('addressLine1', e.target.value)} placeholder="Flat / house no., building, street, area" style={{ ...inputStyle, marginBottom: 10 }} />
        <input value={p.addressLine2} onChange={(e) => set('addressLine2', e.target.value)} placeholder="Landmark (optional)" style={{ ...inputStyle, marginBottom: 10 }} />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
          <input value={p.city} onChange={(e) => set('city', e.target.value)} placeholder="City" style={inputStyle} />
          <Select value={p.state} onChange={(v) => set('state', v)} placeholder="Select State" options={IN_STATES} />
          <input value={p.pin} onChange={(e) => set('pin', e.target.value.replace(/\D/g, ''))} placeholder="PIN code" maxLength={6} style={inputStyle} />
        </div>
      </Field>

      {/* Documents — one type and one file per add; as many adds as needed */}
      <Field label="Documents">
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 10, alignItems: 'center' }}>
          <Select value={docType} onChange={setDocType} placeholder="Select document type" options={[...EMPLOYEE_DOCUMENT_TYPES]} />
          <input
            ref={fileRef}
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            onChange={(e) => setDocFile(e.target.files?.[0] ?? null)}
            style={{ ...inputStyle, padding: '8px 12px' }}
          />
          <button
            type="button"
            onClick={addDoc}
            disabled={!userId || !docType || !docFile || docBusy}
            className="pd-btn primary"
          >
            {docBusy ? 'Uploading…' : 'Add'}
          </button>
        </div>
        <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 8 }}>PDF, JPEG or PNG, up to 10 MB. Add one document at a time.</div>
        {docError && <div style={{ fontSize: 13, color: 'var(--bad)', fontWeight: 400, marginTop: 8 }}>{docError}</div>}
        {docs.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
            {docs.map((doc) => (
              <div key={doc.id} style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: '10px 13px' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 500 }}>{doc.type}</div>
                  <div style={{ fontSize: 12.5, color: 'var(--ink-3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{doc.name}</div>
                </div>
                {doc.url && <a href={doc.url} target="_blank" rel="noreferrer" style={{ fontSize: 13, fontWeight: 500, color: 'var(--accent-ink)', textDecoration: 'none' }}>Open</a>}
                <button type="button" onClick={() => removeDoc(doc.id)} className="pd-btn sm" style={{ color: 'var(--bad)' }}>Remove</button>
              </div>
            ))}
          </div>
        )}
      </Field>
    </div>
  );
}

// —— Small building blocks ————————————————————————————————————————————
export function Field({ label, required, error, note, children }: { label: string; required?: boolean; error?: boolean; note?: ReactNode; children: ReactNode }) {
  return (
    <div style={{ marginBottom: 16 }}>
      <label style={{ display: 'block', fontSize: 11.5, fontWeight: 400, lineHeight: 1.5, marginBottom: 6, color: 'var(--ink-2)' }}>
        {label}{required && <span style={{ color: 'var(--bad)', marginLeft: 2 }}>*</span>}
      </label>
      {children}
      {error && <div style={{ fontSize: 12, color: 'var(--bad)', marginTop: 4, fontWeight: 500 }}>This field is required</div>}
      {note && !error && <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 4 }}>{note}</div>}
    </div>
  );
}

export function Select({ value, onChange, placeholder, options }: { value: string; onChange: (v: string) => void; placeholder: string; options: string[] }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} style={{ ...inputStyle, color: value ? 'var(--ink)' : 'var(--ink-3)' }}>
      <option value="">{placeholder}</option>
      {options.map((o) => <option key={o} value={o} style={{ color: 'var(--ink)' }}>{o}</option>)}
    </select>
  );
}

/**
 * A text box that also suggests the values already in use. Designation,
 * department and location used to be dropdowns of what existing employees
 * have, so a new company (none yet) could not fill them in at all.
 */
export function TypeOrPick({ id, value, onChange, placeholder, options }: { id: string; value: string; onChange: (v: string) => void; placeholder: string; options: string[] }) {
  return (
    <>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        list={`${id}-options`}
        autoComplete="off"
        maxLength={80}
        style={inputStyle}
      />
      <datalist id={`${id}-options`}>
        {options.filter(Boolean).map((o) => <option key={o} value={o} />)}
      </datalist>
    </>
  );
}

function RadioCard({ checked, onClick, title, sub }: { checked: boolean; onClick: () => void; title: string; sub: string }) {
  return (
    <button onClick={onClick} style={{
      flex: 1, minWidth: 220, textAlign: 'left', cursor: 'pointer',
      border: `1px solid ${checked ? 'var(--accent)' : 'var(--line)'}`,
      background: checked ? 'var(--accent-soft)' : 'var(--surface)',
      borderRadius: 16, padding: '12px 14px', display: 'flex', gap: 10, alignItems: 'flex-start', fontFamily: 'inherit',
    }}>
      <span style={{
        width: 16, height: 16, borderRadius: '50%', flexShrink: 0, marginTop: 1,
        border: `2px solid ${checked ? 'var(--accent)' : 'var(--line-2)'}`,
        background: checked ? 'radial-gradient(circle, var(--accent) 42%, var(--surface) 46%)' : 'var(--surface)',
      }} />
      <span>
        <span style={{ display: 'block', fontSize: 13, fontWeight: 500, color: 'var(--ink)' }}>{title}</span>
        <span style={{ display: 'block', fontSize: 11.5, color: 'var(--ink-3)', marginTop: 2, lineHeight: 1.4 }}>{sub}</span>
      </span>
    </button>
  );
}

function InfoDot({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span
      style={{ position: 'relative', display: 'inline-flex' }}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <span
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((o) => !o); }}
        style={{
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          width: 16, height: 16, borderRadius: '50%', border: '1px solid var(--line-2)',
          color: 'var(--ink-3)', fontSize: 11.5, fontWeight: 600, cursor: 'pointer', fontStyle: 'italic',
        }}
      >
        i
      </span>
      {open && (
        <span style={{
          position: 'absolute', bottom: 'calc(100% + 9px)', left: '50%', transform: 'translateX(-50%)',
          width: 250, background: 'var(--ink)', color: 'var(--on-sel)', fontSize: 13, fontWeight: 400, fontStyle: 'normal',
          lineHeight: 1.45, padding: '9px 12px', borderRadius: 9, boxShadow: 'var(--shadow-lg)', zIndex: 5,
        }}>
          {text}
          <span style={{ position: 'absolute', top: '100%', left: '50%', transform: 'translateX(-50%)', borderLeft: '6px solid transparent', borderRight: '6px solid transparent', borderTop: '6px solid var(--ink)' }} />
        </span>
      )}
    </span>
  );
}

const overlay: CSSProperties = { position: 'fixed', inset: 0, zIndex: 90, background: 'rgba(20, 16, 50, 0.38)', display: 'flex', alignItems: 'stretch', justifyContent: 'center', padding: 22 };
const modalCard: CSSProperties = { width: '100%', maxWidth: 1440, height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden', background: 'var(--surface)', border: '1px solid transparent', borderRadius: 22, boxShadow: 'var(--shadow-lg)' };
const footBar: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, padding: '16px 24px', borderTop: '1px solid var(--line)' };
export const inputStyle: CSSProperties = { width: '100%', height: 42, padding: '0 12px', border: '1px solid var(--line-2)', borderRadius: 12, fontSize: 13, fontFamily: 'inherit', background: 'var(--surface)', color: 'var(--ink)', boxSizing: 'border-box' };
const iconBtn: CSSProperties = { marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 42, height: 42, borderRadius: '50%', background: 'var(--surface)', border: '1px solid var(--line)', cursor: 'pointer', padding: 0, color: 'var(--ink-2)' };
export const grid2: CSSProperties = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 };
export const grid3: CSSProperties = { display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 16 };
export const infoCallout: CSSProperties = { display: 'flex', gap: 12, alignItems: 'flex-start', background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: 14, padding: '12px 14px', fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.5 };
export const infoIcon: CSSProperties = { flexShrink: 0, width: 16, height: 16, borderRadius: '50%', border: '1.6px solid var(--accent)', color: 'var(--accent)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 700, fontStyle: 'normal', marginTop: 2, boxSizing: 'border-box' };
