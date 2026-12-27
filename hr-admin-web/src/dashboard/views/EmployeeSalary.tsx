// Employee profile › Salary details, laid out like Zoho Payroll's employee
// Salary Details tab:
//   Salary Details  — Annual and Monthly CTC, Revise
//   Salary Structure — the assigned template plus this person's own changes,
//                      grouped, with Monthly / Annual amounts and Cost to Company
//   Flexible split   — what the person chose on the app for the flexible heads
//   Other Deductions — PF, ESI and LWF for this person, with on/off switches
//   Salary Revision History
// "Revise" opens a standalone Salary Revision page: pick the template, revise
// the CTC by a percentage or a new amount, then add, remove or edit components
// for this person only. Those changes are saved as overrides on top of the
// template; the template itself never changes.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useStore } from '../store';
import { ApiError } from '../../services/http';
import {
  getSalaryStructure,
  getStatutorySettings,
  listPayHeads,
  listSalaryTemplates,
  listPaidDaysTemplates,
  assignPaidDaysTemplate,
  type PaidDaysTemplateDTO,
  previewSalaryStructure,
  rupeesToPaise,
  saveSalaryStructure,
} from '../../services/payroll';
import type {
  CalculationBasis,
  CalculationMode,
  ComputedStructure,
  EmployeeStatutory,
  PayHeadDTO,
  PercentageBase,
  SalaryStructureDTO,
  SalaryStructureInput,
  SalaryTemplateDTO,
  StatutoryOverview,
  StructureComponent,
  StructureOverrides,
  StructureResponse,
} from '../../services/payroll';
import { Card, LoadError, Skeleton, SkeletonCards, SkeletonRows } from '../ui';
import { IconClose } from '../icons';
import './people.css';
import { paidDaysSummary } from './PaidDaysTemplates';
import { FlexibleSplitCard } from './FlexibleSplitCard';

// —— Grouping, as on Salary Templates ——
type Group = 'earning' | 'reimbursement' | 'fbp' | 'benefit' | 'deduction' | 'onetime';
const GROUP_ORDER: Group[] = ['earning', 'reimbursement', 'fbp', 'benefit', 'deduction', 'onetime'];
const GROUP_LABEL: Record<Group, string> = {
  earning: 'Earnings',
  reimbursement: 'Reimbursements',
  fbp: 'Flexible Benefit Plan Components',
  benefit: 'Benefits',
  deduction: 'Deductions',
  onetime: 'One Time Earnings',
};
const ADD_LABEL: Record<Group, string> = {
  earning: 'Add Earning',
  reimbursement: 'Add Reimbursement',
  fbp: 'Add FBP Component',
  benefit: 'Add Benefit',
  deduction: 'Add Deduction',
  onetime: 'Add One Time Earning',
};
function groupOf(ph?: PayHeadDTO): Group {
  if (!ph) return 'earning';
  if (ph.recurrence === 'one_time') return 'onetime';
  if (ph.fbp) return 'fbp';
  if (ph.category === 'reimbursement') return 'reimbursement';
  if (ph.category === 'benefit') return 'benefit';
  if (ph.category === 'deduction') return 'deduction';
  return 'earning';
}
/** The one base a fixed earning's percentage may use. */
function fixedBaseOf(ph?: PayHeadDTO): PercentageBase | undefined {
  if (ph?.category !== 'earning') return undefined;
  if (ph.componentType === 'basic') return 'ctc';
  if (ph.componentType === 'hra') return 'basic';
  return undefined;
}

const rupees = (paise: number) => (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const today = () => new Date().toISOString().slice(0, 10);
const dmy = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
};

function calcSubtitle(c: CalculationBasis, ph: PayHeadDTO | undefined, isBalancing: boolean, phByCode: Map<string, PayHeadDTO>): string {
  if (ph?.category === 'reimbursement' && ph.maxClaimablePaise) return `Max Limit : ₹${rupees(ph.maxClaimablePaise)}  |  Monthly Carry Forward`;
  if (groupOf(ph) === 'fbp' && c.mode === 'flat_per_month') return `Max Limit : ₹${rupees(c.amountPaise ?? 0)}`;
  if (isBalancing) return 'Monthly CTC - Sum of all other components';
  if (c.mode === 'percentage') {
    const baseLbl = c.base === 'ctc' ? 'CTC' : c.base === 'basic' ? 'Basic Amount' : phByCode.get(c.baseComponentCode ?? '')?.name ?? 'component';
    return `(${(c.percent ?? 0).toFixed(2)} % of ${baseLbl})`;
  }
  if (c.mode === 'flat_per_month') return `₹${rupees(c.amountPaise ?? 0)} / month`;
  return 'Fixed amount';
}

/** Monthly / annual for a component, from the preview or its own basis. */
function amountsFor(code: string, c: CalculationBasis, computed: ComputedStructure | null, payHeads: PayHeadDTO[]) {
  const map = new Map<string, { monthly: number; annual: number }>();
  if (computed) {
    for (const e of computed.earnings) map.set(e.code, { monthly: e.monthlyPaise, annual: e.annualPaise });
    for (const d of computed.deductions) map.set(d.code, { monthly: d.monthlyPaise, annual: d.annualPaise });
    for (const x of [...(computed.reimbursements ?? []), ...(computed.benefits ?? [])]) map.set(x.code, { monthly: x.monthlyPaise, annual: x.annualPaise });
  }
  const hit = map.get(code);
  if (hit) return hit;
  if (c.mode === 'flat_per_month') { const m = c.amountPaise ?? 0; return { monthly: m, annual: m * 12 }; }
  if (c.mode === 'percentage') {
    const basicCode = payHeads.find((p) => p.componentType === 'basic')?.code ?? '';
    const base = c.base === 'ctc' ? computed?.monthlyCtcPaise ?? 0 : c.base === 'basic' ? map.get(basicCode)?.monthly ?? 0 : map.get(c.baseComponentCode ?? '')?.monthly ?? 0;
    const m = Math.round((base * (c.percent ?? 0)) / 100);
    return { monthly: m, annual: m * 12 };
  }
  return { monthly: 0, annual: 0 };
}

/** The same resolution the server does, so the page updates before the preview lands. */
function applyOverridesLocal(template: SalaryTemplateDTO | undefined, overrides: StructureOverrides, phByCode: Map<string, PayHeadDTO>): StructureComponent[] {
  if (!template) return [];
  const removed = new Set((overrides.remove ?? []).filter((code) => phByCode.get(code)?.componentType !== 'basic'));
  const edits = overrides.edit ?? {};
  const out: StructureComponent[] = [];
  for (const c of template.components) {
    if (removed.has(c.payHeadCode) || !phByCode.has(c.payHeadCode)) continue;
    const edited = edits[c.payHeadCode];
    out.push(edited ? { payHeadCode: c.payHeadCode, calculation: edited, source: 'edited' } : { ...c, source: 'template' });
  }
  const present = new Set(out.map((c) => c.payHeadCode));
  for (const a of overrides.add ?? []) {
    if (present.has(a.payHeadCode) || !phByCode.has(a.payHeadCode)) continue;
    present.add(a.payHeadCode);
    out.push({ ...a, source: 'added' });
  }
  return out;
}

export function EmployeeSalary({ userId, name }: { userId: string; name: string }) {
  const { flash } = useStore();
  const [data, setData] = useState<StructureResponse | null | undefined>(undefined);
  const [templates, setTemplates] = useState<SalaryTemplateDTO[]>([]);
  const [payHeads, setPayHeads] = useState<PayHeadDTO[]>([]);
  const [statutory, setStatutory] = useState<StatutoryOverview | null>(null);
  const [revising, setRevising] = useState(false);
  const [saving, setSaving] = useState(false);
  const phByCode = useMemo(() => new Map(payHeads.map((p) => [p.code, p])), [payHeads]);
  // A failed load is not "no salary yet": it says so, with Retry.
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setData(undefined);
    setFailed(false);
    void Promise.all([
      getSalaryStructure(userId).catch((e) => { if (e instanceof ApiError && e.status === 404) return null; throw e; }),
      listSalaryTemplates(),
      listPayHeads(),
      getStatutorySettings().catch(() => null),
    ]).then(([d, ts, phs, st]) => {
      if (!live) return;
      setData(d);
      setTemplates(ts);
      setPayHeads(phs);
      setStatutory(st);
    }).catch((e) => { if (live) { setFailed(true); flash(e instanceof ApiError ? e.message : 'Could not load salary'); } });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, attempt]);

  const patch = async (input: Parameters<typeof saveSalaryStructure>[1], done: string) => {
    if (saving) return;
    setSaving(true);
    try {
      setData(await saveSalaryStructure(userId, input));
      flash(done);
    } catch (e) {
      flash(e instanceof ApiError ? e.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  if (failed) return <Card><LoadError text="The salary could not be loaded." onRetry={() => setAttempt((n) => n + 1)} /></Card>;
  if (data === undefined) {
    return (
      <div>
        <SkeletonCards count={3} style={{ marginBottom: 18 }} />
        <Card><SkeletonRows rows={5} cols={3} avatar={false} rowHeight={48} /></Card>
      </div>
    );
  }

  if (data === null) {
    return <AssignCard templates={templates} phByCode={phByCode} saving={saving} onSave={(input, done) => void patch(input, done)} />;
  }

  const { structure, computed, components } = data;
  // Still being set up: no template yet, or no CTC yet (a breakup on zero says nothing). The set-up card shows instead of the breakup.
  const settingUp = !computed || !(structure.annualCtcPaise > 0);
  const template = templates.find((t) => t.code === structure.salaryTemplateCode);
  const settings = statutory?.settings;
  const person: EmployeeStatutory = structure.statutory ?? {};
  const pfRestrictedEmployee = settings ? settings.epf.employeeRate === 'restricted' && !(settings.epf.overrideAtEmployee && person.pfActualWage) : true;
  const ceiling = statutory ? rupees(statutory.ceilingPaise) : '25,000.00';
  const monthlyCtc = Math.round(structure.annualCtcPaise / 12);
  // Paid by the day: no monthly or yearly salary to show. The breakup is worked out on a month of
  // the day rate, so each figure is shown for one day (that month's share of the day rate).
  const daily = (structure.dailyRatePaise ?? 0) > 0;
  const perDay = (monthlyPaise: number) => (computed && computed.monthlyCtcPaise > 0 ? Math.round((monthlyPaise * structure.dailyRatePaise!) / computed.monthlyCtcPaise) : 0);

  const buckets = new Map<Group, StructureComponent[]>();
  for (const c of components) {
    const g = groupOf(phByCode.get(c.payHeadCode));
    if (!buckets.has(g)) buckets.set(g, []);
    buckets.get(g)!.push(c);
  }
  // Employer statutory shares the org keeps inside CTC show as Benefits.
  const employerRows: { name: string; sub: string; monthly: number }[] = [];
  if (computed && settings?.epf.enabled && settings.epf.includeEmployer && person.epf !== false) {
    employerRows.push({ name: 'EPF - Employer Contribution', sub: `(12.00% of ${settings.epf.employerRate === 'restricted' ? 'Restricted PF Wages' : 'Actual PF Wages'})`, monthly: computed.statutory.epf.employerTotalPaise });
    if (settings.epf.includeEDLI) employerRows.push({ name: 'EDLI - Employer Contribution', sub: '(0.50% of Restricted PF Wages)', monthly: computed.statutory.epf.edliPaise ?? 0 });
    if (settings.epf.includeAdmin) employerRows.push({ name: 'EPF Admin Charges', sub: '(0.50% of PF Wages)', monthly: computed.statutory.epf.adminPaise ?? 0 });
  }
  if (computed && settings?.esi.enabled && settings.esi.includeEmployer && person.esi !== false && computed.statutory.esi.applicable) {
    employerRows.push({ name: 'ESI - Employer Contribution', sub: '(3.25% of Gross)', monthly: computed.statutory.esi.employerPaise });
  }
  const revisions = [...structure.revisions].reverse();
  const lastRevision = revisions[0];

  return (
    <div>
      {settingUp ? (
        <AssignCard templates={templates} phByCode={phByCode} saving={saving} initialCtcPaise={structure.annualCtcPaise} initialCode={structure.salaryTemplateCode} initialValues={structure.componentValues} onSave={(input, done) => void patch(input, done)} />
      ) : (
      <section className="pd-card" style={{ marginBottom: 20 }}>
        <h3 style={secTitle}>Salary Details{structure.status === 'draft' && <span style={{ ...tag, marginLeft: 10 }}>Draft: not in payroll runs</span>}</h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: 44, flexWrap: 'wrap' }}>
          {!daily && <><div><div style={labelSm}>Annual CTC</div><div style={valueLg}>₹{rupees(structure.annualCtcPaise)} <span style={unit}>per year</span></div>
            {/* A revision dated later is saved but not paid yet: payroll pays each day on the salary in force that day. */}
            {(structure.upcomingRevisions?.length ?? 0) > 0 && structure.ctcInForcePaise !== undefined && (
              <div style={{ ...unit, marginTop: 4 }}>₹{rupees(structure.upcomingRevisions![0].annualCtcPaise)} from {dmy(structure.upcomingRevisions![0].effectiveFrom)}; payroll pays ₹{rupees(structure.ctcInForcePaise)} until then</div>
            )}
          </div>
          <div><div style={labelSm}>Monthly CTC</div><div style={valueLg}>₹{rupees(monthlyCtc)} <span style={unit}>per month</span></div></div></>}
          <div><div style={labelSm}>Daily Wage</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>₹<input key={structure.dailyRatePaise ?? 0} defaultValue={structure.dailyRatePaise ? String(structure.dailyRatePaise / 100) : ''} placeholder="Monthly" inputMode="decimal" disabled={saving}
              onBlur={(e) => { const v = e.target.value.trim(); const paise = v === '' ? 0 : Math.round(Number(v) * 100); if (Number.isFinite(paise) && paise !== (structure.dailyRatePaise ?? 0)) void patch({ dailyRatePaise: paise || null }, paise ? 'Daily wage saved' : 'Paid monthly again'); }}
              style={{ ...input, width: 100, display: 'inline-block' }} /> <span style={unit}>per day</span></div>
          </div>
          <div><div style={labelSm}>Salary Template</div><div style={{ ...valueLg, fontSize: 14, letterSpacing: 0 }}>{structure.templateName ?? template?.name ?? structure.salaryTemplateCode ?? '—'}{Object.keys(structure.overrides.edit ?? {}).length + (structure.overrides.add?.length ?? 0) + (structure.overrides.remove?.length ?? 0) > 0 && <span style={{ ...unit, marginLeft: 6 }}>· with own changes</span>}</div></div>
          {!daily && <button onClick={() => setRevising(true)} className="pd-btn primary" style={{ marginLeft: 'auto' }}>Revise</button>}
        </div>
      </section>
      )}

      <PaidDaysCard
        userId={userId}
        code={structure.paidDaysTemplateCode}
        onChanged={(code) => setData((d) => (d ? { ...d, structure: { ...d.structure, paidDaysTemplateCode: code ?? undefined } } : d))}
      />

      {!settingUp && computed && (
      <section className="pd-card" style={{ marginBottom: 20 }}>
        <h3 style={secTitle}>Salary Structure</h3>
        <table style={table}>
          <thead><tr className="pd-hband"><th style={th}>Salary Components</th>{daily ? <th style={{ ...th, textAlign: 'right', width: 220 }}>Per Day</th> : <><th style={{ ...th, textAlign: 'right', width: 220 }}>Monthly Amount</th><th style={{ ...th, textAlign: 'right', width: 220 }}>Annual Amount</th></>}</tr></thead>
          <tbody>
            {GROUP_ORDER.filter((g) => buckets.get(g)?.length || (g === 'benefit' && employerRows.length)).map((g) => (
              <GroupRows key={g} label={GROUP_LABEL[g]} cols={daily ? 2 : 3}>
                {(buckets.get(g) ?? []).map((c) => {
                  const ph = phByCode.get(c.payHeadCode);
                  const isBalancing = c.payHeadCode === template?.balancingComponentCode;
                  const amt = amountsFor(c.payHeadCode, c.calculation, computed, payHeads);
                  return (
                    <tr key={c.payHeadCode}>
                      <td style={td}>
                        <div style={{ fontWeight: 400 }}>{ph?.name ?? c.payHeadCode}{c.source !== 'template' && <span style={{ ...tag, marginLeft: 8 }}>{c.source === 'added' ? 'Only this person' : 'Edited for this person'}</span>}</div>
                        <div style={sub}>{calcSubtitle(c.calculation, ph, isBalancing, phByCode)}</div>
                      </td>
                      <td style={num}>₹{rupees(daily ? perDay(amt.monthly) : amt.monthly)}</td>
                      {!daily && <td style={num}>₹{rupees(amt.annual)}</td>}
                    </tr>
                  );
                })}
                {g === 'benefit' && employerRows.map((r) => (
                  <tr key={r.name}>
                    <td style={td}><div style={{ fontWeight: 400 }}>{r.name}</div><div style={sub}>{r.sub}</div></td>
                    <td style={num}>₹{rupees(daily ? perDay(r.monthly) : r.monthly)}</td>
                    {!daily && <td style={num}>₹{rupees(r.monthly * 12)}</td>}
                  </tr>
                ))}
              </GroupRows>
            ))}
            <tr>
              <td style={{ ...td, fontWeight: 500, fontSize: 14, background: 'var(--surface-2)', borderBottom: 'none', borderRadius: '12px 0 0 12px' }}>Cost to Company</td>
              <td style={{ ...num, fontWeight: 500, fontSize: 14, background: 'var(--surface-2)', borderBottom: 'none', ...(daily ? { borderRadius: '0 12px 12px 0' } : {}) }}>₹{rupees(daily ? perDay(computed.employerCostMonthlyPaise) : computed.employerCostMonthlyPaise)}</td>
              {!daily && <td style={{ ...num, fontWeight: 500, fontSize: 14, background: 'var(--surface-2)', borderBottom: 'none', borderRadius: '0 12px 12px 0' }}>₹{rupees(computed.employerCostMonthlyPaise * 12)}</td>}
            </tr>
          </tbody>
        </table>
      </section>
      )}

      {!settingUp && <FlexibleSplitCard userId={userId} name={name} />}

      <section className="pd-card" style={{ marginBottom: 20 }}>
        <h3 style={secTitle}>Other Deductions</h3>
        <table style={table}>
          <thead><tr className="pd-hband"><th style={th}>Deduction Name</th><th style={{ ...th, width: '40%' }}>Calculation Type</th><th style={{ ...th, textAlign: 'right', width: 200 }}>Actions</th></tr></thead>
          <tbody>
            <GroupRows label="Benefits" cols={3}>
              <tr>
                <td style={td}><div style={{ fontWeight: 400 }}>EPF Contribution</div></td>
                <td style={td}><span style={{ color: person.epf === false || settings?.epf.enabled === false ? 'var(--ink-4)' : 'var(--ink)' }}>{settings?.epf.enabled === false ? 'Off for the company' : person.epf === false ? 'Disabled for this person' : ''}</span></td>
                <td style={{ ...td, textAlign: 'right' }}>{settings?.epf.enabled !== false && <Switch on={person.epf !== false} disabled={saving} onToggle={() => void patch({ statutory: { ...person, epf: person.epf === false } }, person.epf === false ? 'EPF enabled' : 'EPF disabled')} />}</td>
              </tr>
              {settings?.epf.enabled !== false && person.epf !== false && (
                <>
                  <tr>
                    <td style={{ ...td, paddingLeft: 40 }}>Employer's Contribution</td>
                    <td style={td}>{settings?.epf.employerRate === 'actual' ? 'Actual PF Wage' : `Restricted to ₹${ceiling}`}</td>
                    <td style={td} />
                  </tr>
                  <tr>
                    <td style={{ ...td, paddingLeft: 40 }}>Restricted PF wage</td>
                    <td style={td}>
                      ₹{' '}
                      <input
                        key={person.pfRestrictedWagePaise ?? 'ceiling'}
                        type="number"
                        defaultValue={person.pfRestrictedWagePaise ? person.pfRestrictedWagePaise / 100 : ''}
                        placeholder={ceiling.replace(/\.00$/, '')}
                        onBlur={(e) => {
                          const v = e.target.value.trim();
                          const paise = v ? rupeesToPaise(v) : undefined;
                          if (paise !== person.pfRestrictedWagePaise) void patch({ statutory: { ...person, pfRestrictedWagePaise: paise ?? 0 } }, paise ? 'PF wage set for this person' : 'PF wage back to the ceiling');
                        }}
                        style={{ ...input, width: 150, display: 'inline-block' }}
                      />
                      <span style={{ ...unit, marginLeft: 8 }}>blank = the ₹{ceiling} ceiling</span>
                    </td>
                    <td style={td} />
                  </tr>
                  <tr>
                    <td style={{ ...td, paddingLeft: 40 }}>Employee's Contribution</td>
                    <td style={td}>{pfRestrictedEmployee ? `Restricted to ₹${person.pfRestrictedWagePaise ? rupees(person.pfRestrictedWagePaise) : ceiling}` : 'Actual PF Wage'}</td>
                    <td style={{ ...td, textAlign: 'right' }}>
                      {settings?.epf.overrideAtEmployee && (
                        <button disabled={saving} onClick={() => void patch({ statutory: { ...person, pfActualWage: !person.pfActualWage } }, 'PF wage basis changed')} style={linkBtn}>
                          {person.pfActualWage ? 'Restrict to ceiling' : 'Contribute on actual wage'}
                        </button>
                      )}
                    </td>
                  </tr>
                </>
              )}
              <tr>
                <td style={td}><div style={{ fontWeight: 400 }}>ESI Contribution</div></td>
                <td style={td}>{settings?.esi.enabled === false ? 'Off for the company' : person.esi === false ? 'Disabled for this person' : settingUp || !computed ? 'Worked out once the salary has a template and a CTC' : computed.statutory.esi.applicable ? '0.75% of gross (gross is ₹21,000 or less)' : 'Not applicable: gross is above ₹21,000'}</td>
                <td style={{ ...td, textAlign: 'right' }}>{settings?.esi.enabled !== false && <Switch on={person.esi !== false} disabled={saving} onToggle={() => void patch({ statutory: { ...person, esi: person.esi === false } }, person.esi === false ? 'ESI enabled' : 'ESI disabled')} />}</td>
              </tr>
              <tr>
                <td style={td}><div style={{ fontWeight: 400 }}>Labour Welfare Fund</div></td>
                <td style={td}>{person.lwf === false ? 'Disabled for this person' : settingUp || !computed ? 'Worked out once the salary has a template and a CTC' : computed.statutory.lwf.applicable ? `₹${rupees(computed.statutory.lwf.employeePaise)} this month` : 'Not applicable in the work state this month'}</td>
                <td style={{ ...td, textAlign: 'right' }}><Switch on={person.lwf !== false} disabled={saving} onToggle={() => void patch({ statutory: { ...person, lwf: person.lwf === false } }, person.lwf === false ? 'LWF enabled' : 'LWF disabled')} /></td>
              </tr>
              <tr>
                <td style={td}><div style={{ fontWeight: 400 }}>Professional Tax</div></td>
                <td style={td}>{person.pt === false ? 'Disabled for this person' : settingUp || !computed ? 'Worked out once the salary has a template and a CTC' : computed.statutory.pt.amountPaise > 0 ? `₹${rupees(computed.statutory.pt.amountPaise)} this month` : 'Not applicable in the work state this month'}</td>
                <td style={{ ...td, textAlign: 'right' }}><Switch on={person.pt !== false} disabled={saving} onToggle={() => void patch({ statutory: { ...person, pt: person.pt === false } }, person.pt === false ? 'Professional Tax enabled' : 'Professional Tax disabled')} /></td>
              </tr>
              {settings?.bonus.enabled && (
                <tr>
                  <td style={td}><div style={{ fontWeight: 400 }}>Statutory Bonus</div></td>
                  <td style={td}>
                    Employment category:{' '}
                    <input defaultValue={structure.bonusCategory ?? ''} placeholder="e.g. Skilled" onBlur={(e) => { if (e.target.value.trim() !== (structure.bonusCategory ?? '')) void patch({ bonusCategory: e.target.value.trim() }, 'Bonus category saved'); }} style={{ ...input, width: 180, display: 'inline-block' }} />
                  </td>
                  <td style={td} />
                </tr>
              )}
            </GroupRows>
          </tbody>
        </table>
      </section>

      <section className="pd-card">
        <h3 style={secTitle}>Salary Revision History</h3>
        <table style={table}>
          <thead><tr className="pd-hband"><th style={th}>Previous CTC</th><th style={th}>Revised CTC</th><th style={th}>Effective From</th></tr></thead>
          <tbody>
            {revisions.length === 0 && <tr><td colSpan={3} style={{ ...td, color: 'var(--ink-3)', borderBottom: 'none' }}>No revisions yet.</td></tr>}
            {revisions.map((r, i) => {
              const change = r.previousCtcPaise > 0 ? ((r.annualCtcPaise - r.previousCtcPaise) / r.previousCtcPaise) * 100 : null;
              return (
                <tr key={i}>
                  <td style={td}>{r.previousCtcPaise > 0 ? `₹${rupees(r.previousCtcPaise)}` : '-'}</td>
                  <td style={td}>₹{rupees(r.annualCtcPaise)}{change !== null && <span style={{ marginLeft: 8, fontSize: 12, fontWeight: 500, color: change >= 0 ? 'var(--ok)' : 'var(--bad)' }}>{Math.abs(change).toFixed(2)}% {change >= 0 ? '▲' : '▼'}</span>}</td>
                  <td style={td}>{dmy(r.effectiveFrom)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {revising && (
        <SalaryRevision
          userId={userId}
          name={name}
          structure={structure}
          lastRevision={lastRevision?.effectiveFrom}
          templates={templates}
          payHeads={payHeads}
          phByCode={phByCode}
          settings={statutory?.settings ?? null}
          onClose={() => setRevising(false)}
          onSaved={(d) => { setData(d); setRevising(false); flash('Salary revised'); }}
        />
      )}
    </div>
  );
}

// ——————————————————————————————— PAID DAYS ———————————————————————————————
/** The Paid Days Template this person is on (the company's Default unless given another), and a way to change it. */
function PaidDaysCard({ userId, code, onChanged }: { userId: string; code?: string; onChanged: (code: string | null) => void }) {
  const { flash } = useStore();
  const [templates, setTemplates] = useState<PaidDaysTemplateDTO[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    void listPaidDaysTemplates().then((ts) => { if (live) setTemplates(ts); }).catch(() => { if (live) { setTemplates([]); setFailed(true); } });
    return () => { live = false; };
  }, [attempt]);
  const def = templates?.find((t) => t.isDefault);
  const current = templates?.find((t) => t.code === code) ?? def;
  const change = async (next: string) => {
    setSaving(true);
    try {
      const picked = templates?.find((t) => t.code === next);
      const r = await assignPaidDaysTemplate(userId, picked?.isDefault ? null : next);
      onChanged(r.paidDaysTemplateCode);
      flash(`Paid days: ${picked?.name ?? next}. Applies from the next payroll run.`);
    } catch (e) {
      flash(e instanceof ApiError ? e.message : 'Could not change paid days');
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="pd-card" style={{ marginBottom: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={labelSm}>Paid Days Template</div>
          <div style={{ fontSize: 14, color: 'var(--ink)', marginTop: 2 }}>{failed ? <LoadError compact text="Could not be loaded." onRetry={() => { setTemplates(null); setAttempt((n) => n + 1); }} /> : templates === null ? <Skeleton w={180} h={11} /> : current ? paidDaysSummary(current) : 'Attendance calendar'}</div>
        </div>
        <select
          value={current?.code ?? ''}
          disabled={saving || !templates?.length}
          onChange={(e) => void change(e.target.value)}
          style={{ ...input, width: 260, display: 'inline-block', height: 40, borderRadius: 999 }}
        >
          {(templates ?? []).map((t) => <option key={t.code} value={t.code}>{t.name}{t.isDefault && t.name !== 'Default' ? ' (Default)' : ''}</option>)}
        </select>
      </div>
    </section>
  );
}

// ——————————————————————————————— ASSIGN (no salary yet) ———————————————————————————————
/** Components whose monthly amount is set for each person ("Set per employee"); the balancing one and one-time items are not. */
function perPersonCodes(components: { payHeadCode: string; calculation: CalculationBasis }[], balancing: string | undefined, phByCode: Map<string, PayHeadDTO>): string[] {
  return components
    .filter((c) => c.calculation.mode === 'flat_amount' && c.payHeadCode !== balancing)
    .filter((c) => phByCode.get(c.payHeadCode)?.recurrence !== 'one_time')
    .map((c) => c.payHeadCode);
}
function cleanValues(values: Record<string, string>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [code, v] of Object.entries(values)) if (v !== '' && Number(v) >= 0) out[code] = rupeesToPaise(v);
  return out;
}

/** The template and the annual CTC, each saved on its own; the salary goes live once it has both. Shown until a template is picked. */
function AssignCard({ templates, phByCode, saving, onSave, initialCtcPaise, initialCode, initialValues }: { templates: SalaryTemplateDTO[]; phByCode: Map<string, PayHeadDTO>; saving: boolean; onSave: (input: SalaryStructureInput, done: string) => void; initialCtcPaise?: number; initialCode?: string; initialValues?: Record<string, number> }) {
  const [code, setCode] = useState(initialCode ?? '');
  const [ctc, setCtc] = useState(initialCtcPaise ? String(initialCtcPaise / 100) : '');
  // The per-person amounts saved with the template come back into the fields, so a later save keeps them.
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(initialValues ?? {}).map(([k, v]) => [k, String(v / 100)])));
  const ctcPaise = Number(ctc) > 0 ? rupeesToPaise(ctc) : 0;
  const valuesChanged = JSON.stringify(cleanValues(values)) !== JSON.stringify(initialValues ?? {});
  const changed = (code && code !== (initialCode ?? '')) || (ctcPaise > 0 && ctcPaise !== (initialCtcPaise ?? 0)) || (!!code && valuesChanged);
  // Whatever is filled is saved; the server makes the salary live once it has both a template and a CTC, else keeps a draft.
  const save = () => onSave({
    ...(code ? { salaryTemplateCode: code, componentValues: cleanValues(values) } : {}),
    ...(ctcPaise > 0 ? { annualCtcPaise: ctcPaise } : {}),
    status: 'active',
    effectiveFrom: today(),
  }, code && ctcPaise > 0 ? 'Salary assigned' : code ? 'Template saved; add the CTC to make the salary live' : 'CTC saved; pick a template to make the salary live');
  const tpl = templates.find((t) => t.code === code);
  const perPerson = tpl ? perPersonCodes(tpl.components, tpl.balancingComponentCode, phByCode) : [];
  return (
    <section className="pd-card">
      <h3 style={{ ...secTitle, margin: 0 }}>{initialCtcPaise || initialCode ? 'Salary not live yet' : 'No salary yet'}</h3>
      <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 2, marginBottom: 16 }}>Pick a salary template, enter the annual CTC, or both: each saves on its own, and the statutory details below save on their own too. The salary goes live once it has a template and a CTC; you can change any component for this person after that.</div>
      <div style={{ display: 'flex', gap: 14, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <div><div style={fieldLabel}>Salary Template</div>
          <select value={code} onChange={(e) => setCode(e.target.value)} style={{ ...input, width: 280 }}>
            <option value="">Select</option>
            {templates.filter((t) => t.active).map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
          </select>
        </div>
        <div><div style={fieldLabel}>Annual CTC</div><CtcInput value={ctc} onChange={setCtc} /></div>
        <button disabled={saving || !changed} onClick={save} className="pd-btn primary">{saving ? 'Saving…' : 'Save'}</button>
      </div>
      {perPerson.length > 0 && (
        <div style={{ marginTop: 18 }}>
          <div style={fieldLabel}>Amounts set for this person (per month)</div>
          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
            {perPerson.map((c) => {
              const ph = phByCode.get(c);
              return (
                <label key={c} style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  <span>{ph?.name ?? c}</span>
                  <span style={pairBox}>
                    <span style={{ ...pairSuffix, borderLeft: 'none', borderRight: '1px solid var(--line-2)' }}>₹</span>
                    <input type="number" min={0} value={values[c] ?? ''} placeholder={ph?.category === 'reimbursement' && ph.maxClaimablePaise ? String(ph.maxClaimablePaise / 100) : '0'} onChange={(e) => setValues({ ...values, [c]: e.target.value })} style={pairInput} />
                  </span>
                </label>
              );
            })}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 6 }}>Blank: ₹0 (a reimbursement uses its monthly limit). One-time items such as a bonus are entered on each payroll run.</div>
        </div>
      )}
    </section>
  );
}

// ——————————————————————————————— SALARY REVISION (standalone page) ———————————————————————————————
type RevisionForm = {
  templateCode: string;
  mode: 'percent' | 'amount';
  percent: string;
  ctcRupees: string;
  effectiveFrom: string;
  overrides: StructureOverrides;
  /** Per-person monthly amounts ("Set per employee" components), in rupees as typed. */
  values: Record<string, string>;
};

function SalaryRevision({ userId, name, structure, lastRevision, templates, payHeads, phByCode, settings, onClose, onSaved }: {
  userId: string;
  name: string;
  structure: SalaryStructureDTO;
  lastRevision?: string;
  templates: SalaryTemplateDTO[];
  payHeads: PayHeadDTO[];
  phByCode: Map<string, PayHeadDTO>;
  settings: StatutoryOverview['settings'] | null;
  onClose: () => void;
  onSaved: (d: StructureResponse) => void;
}) {
  const { flash } = useStore();
  const [form, setForm] = useState<RevisionForm>({
    templateCode: structure.salaryTemplateCode ?? '',
    mode: 'amount',
    percent: '',
    ctcRupees: String(structure.annualCtcPaise / 100),
    effectiveFrom: today(),
    overrides: structure.overrides ?? {},
    values: Object.fromEntries(Object.entries(structure.componentValues ?? {}).map(([k, v]) => [k, String(v / 100)])),
  });
  const [computed, setComputed] = useState<ComputedStructure | null>(null);
  const [saving, setSaving] = useState(false);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  const template = templates.find((t) => t.code === form.templateCode);
  const revisedPaise = form.mode === 'percent'
    ? Math.round(structure.annualCtcPaise * (1 + (Number(form.percent) || 0) / 100))
    : rupeesToPaise(form.ctcRupees || '0');
  const rows = applyOverridesLocal(template, form.overrides, phByCode);
  const previewInput = { salaryTemplateCode: form.templateCode, annualCtcPaise: revisedPaise, overrides: form.overrides, componentValues: cleanValues(form.values) };

  useEffect(() => {
    if (!form.templateCode) return;
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(async () => {
      try { setComputed((await previewSalaryStructure(userId, previewInput)).computed); } catch { /* keep the last good preview */ }
    }, 350);
    return () => { if (debounce.current) clearTimeout(debounce.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(previewInput)]);

  const set = <K extends keyof RevisionForm>(k: K, v: RevisionForm[K]) => setForm({ ...form, [k]: v });
  const setOverrides = (o: StructureOverrides) => set('overrides', o);
  const editCalc = (c: StructureComponent, calculation: CalculationBasis) => {
    const o = form.overrides;
    if (c.source === 'added') setOverrides({ ...o, add: (o.add ?? []).map((a) => (a.payHeadCode === c.payHeadCode ? { ...a, calculation } : a)) });
    else setOverrides({ ...o, edit: { ...(o.edit ?? {}), [c.payHeadCode]: calculation } });
  };
  const removeRow = (c: StructureComponent) => {
    const o = form.overrides;
    if (c.source === 'added') setOverrides({ ...o, add: (o.add ?? []).filter((a) => a.payHeadCode !== c.payHeadCode) });
    else {
      const edit = { ...(o.edit ?? {}) };
      delete edit[c.payHeadCode];
      setOverrides({ ...o, edit, remove: [...new Set([...(o.remove ?? []), c.payHeadCode])] });
    }
  };
  const addRow = (code: string) => {
    const ph = phByCode.get(code);
    if (!ph) return;
    const o = form.overrides;
    // A template component taken away earlier comes back; anything else is this person's own.
    if ((o.remove ?? []).includes(code)) { setOverrides({ ...o, remove: (o.remove ?? []).filter((r) => r !== code) }); return; }
    let calculation = ph.calculation;
    const base = fixedBaseOf(ph);
    if (base && !(calculation.mode === 'flat_per_month' || (calculation.mode === 'percentage' && calculation.base === base))) {
      calculation = { mode: 'percentage', percent: base === 'ctc' ? 50 : 40, base };
    }
    setOverrides({ ...o, add: [...(o.add ?? []), { payHeadCode: code, calculation }] });
  };
  const changeTemplate = (code: string) => setForm({ ...form, templateCode: code, overrides: {} });

  const save = async () => {
    if (!form.templateCode) return flash('Pick a salary template');
    if (!(revisedPaise > 0)) return flash('Enter the revised CTC');
    setSaving(true);
    try {
      onSaved(await saveSalaryStructure(userId, { ...previewInput, effectiveFrom: form.effectiveFrom, status: 'active' }));
    } catch (e) {
      flash(e instanceof ApiError ? e.message : 'Could not save the revision');
    } finally {
      setSaving(false);
    }
  };

  const present = new Set(rows.map((r) => r.payHeadCode));
  const unused = payHeads.filter((p) => p.active && !present.has(p.code));
  const buckets = new Map<Group, StructureComponent[]>();
  for (const r of rows) {
    const g = groupOf(phByCode.get(r.payHeadCode));
    if (!buckets.has(g)) buckets.set(g, []);
    buckets.get(g)!.push(r);
  }
  const employerPf = settings?.epf.enabled && settings.epf.includeEmployer;

  return (
    <div style={page}>
      <div style={{ overflowY: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '24px 32px 0' }}>
          <div style={{ fontSize: 22, fontWeight: 600, letterSpacing: '-.02em', lineHeight: 1.2 }}>Salary Revision for {name}</div>
          <button onClick={onClose} title="Close" style={closeCircle}><IconClose size={16} /></button>
        </div>
        <div className="pd-card" style={{ display: 'flex', gap: 60, margin: '18px 32px 0', padding: '16px 20px' }}>
          <div><div style={labelSm}>Previous CTC</div><div style={{ fontWeight: 400 }}>₹{rupees(structure.annualCtcPaise)}</div></div>
          <div><div style={labelSm}>Previous Monthly Salary</div><div style={{ fontWeight: 400 }}>₹{rupees(Math.round(structure.annualCtcPaise / 12))}</div></div>
          <div><div style={labelSm}>Last Revision</div><div style={{ fontWeight: 400 }}>{lastRevision ? new Date(lastRevision).toLocaleString('en-IN', { month: 'long', year: 'numeric' }) : '—'}</div></div>
        </div>

        <div className="pd-card" style={{ margin: '20px 32px 40px', maxWidth: 1240, padding: 20 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '260px 300px', alignItems: 'center', gap: 12, marginBottom: 22 }}>
            <div style={{ fontSize: 13.5, fontWeight: 400 }}>Salary Templates</div>
            <select value={form.templateCode} onChange={(e) => changeTemplate(e.target.value)} style={input}>
              <option value="">Select</option>
              {templates.filter((t) => t.active || t.code === form.templateCode).map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
            </select>
          </div>

          <div style={{ fontSize: 13.5, fontWeight: 400, marginBottom: 8 }}>Select the Salary Revision type <span style={{ color: 'var(--bad)' }}>*</span></div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, cursor: 'pointer' }}>
            <input type="radio" checked={form.mode === 'percent'} onChange={() => set('mode', 'percent')} /> Revise CTC by percentage
            <span style={pairBox}><input type="number" step="0.01" value={form.percent} onChange={(e) => setForm({ ...form, mode: 'percent', percent: e.target.value })} style={{ ...pairInput, width: 80 }} /><span style={pairSuffix}>%</span></span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16, cursor: 'pointer' }}>
            <input type="radio" checked={form.mode === 'amount'} onChange={() => set('mode', 'amount')} /> Enter the new CTC amount below
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: '260px auto', alignItems: 'center', gap: 12, marginBottom: 10 }}>
            <div style={{ fontSize: 13.5, fontWeight: 400 }}>Revised Annual CTC <span style={{ color: 'var(--bad)' }}>*</span></div>
            {form.mode === 'amount'
              ? <CtcInput value={form.ctcRupees} onChange={(v) => set('ctcRupees', v)} />
              : <div style={{ fontWeight: 400 }}>₹{rupees(revisedPaise)} <span style={unit}>per year</span></div>}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '260px auto', alignItems: 'center', gap: 12, marginBottom: 24 }}>
            <div style={{ fontSize: 13.5, fontWeight: 400 }}>Effective From</div>
            <input type="date" value={form.effectiveFrom} onChange={(e) => set('effectiveFrom', e.target.value)} style={{ ...input, width: 200 }} />
          </div>

          <div>
            <table style={table}>
              <thead><tr className="pd-hband"><th style={{ ...th, width: '30%' }}>Salary Components</th><th style={{ ...th, width: '36%' }}>Calculation Type</th><th style={{ ...th, textAlign: 'right' }}>Monthly Amount</th><th style={{ ...th, textAlign: 'right' }}>Annual Amount</th></tr></thead>
              <tbody>
                {!template && <tr><td colSpan={4} style={{ ...td, textAlign: 'center', color: 'var(--ink-4)', padding: 28 }}>Pick a salary template to start from.</td></tr>}
                {GROUP_ORDER.filter((g) => buckets.get(g)?.length || unused.some((p) => groupOf(p) === g)).map((g) => (
                  <GroupRows key={g} label={GROUP_LABEL[g]} cols={4} big>
                    {(buckets.get(g) ?? []).map((c) => {
                      const ph = phByCode.get(c.payHeadCode);
                      const isBalancing = c.payHeadCode === template?.balancingComponentCode;
                      const amt = amountsFor(c.payHeadCode, c.calculation, computed, payHeads);
                      const isBasic = ph?.componentType === 'basic';
                      return (
                        <tr key={c.payHeadCode}>
                          <td style={td}>
                            <div style={{ fontWeight: 400 }}>{ph?.name ?? c.payHeadCode}{c.source !== 'template' && <span style={{ ...tag, marginLeft: 8 }}>{c.source === 'added' ? 'Only this person' : 'Edited'}</span>}</div>
                            {isBalancing && <div style={sub}>Monthly CTC - Sum of all other components</div>}
                          </td>
                          <td style={td}>{isBalancing ? <span style={{ color: 'var(--ink-2)' }}>Fixed amount</span> : (
                            <CalcEditor
                              calc={c.calculation} ph={ph} others={rows.filter((r) => r.payHeadCode !== c.payHeadCode)} phByCode={phByCode} onChange={(calc) => editCalc(c, calc)}
                              amount={ph?.recurrence === 'one_time' ? undefined : form.values[c.payHeadCode] ?? ''}
                              onAmount={(v) => setForm({ ...form, values: { ...form.values, [c.payHeadCode]: v } })}
                            />
                          )}</td>
                          <td style={num}>{g === 'onetime' ? '—' : rupees(amt.monthly)}</td>
                          <td style={num}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 10 }}>
                              <span>{rupees(amt.annual)}</span>
                              {!isBasic && !isBalancing && <button onClick={() => removeRow(c)} title="Remove for this person" style={iconBtn}><IconClose size={14} /></button>}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {template && unused.some((p) => groupOf(p) === g) && (
                      <tr>
                        <td colSpan={4} style={{ padding: '8px 20px 14px' }}>
                          <select value="" onChange={(e) => { if (e.target.value) addRow(e.target.value); }} style={{ ...linkBtn, border: 'none', background: 'none', fontSize: 13 }}>
                            <option value="">+ {ADD_LABEL[g]}</option>
                            {unused.filter((p) => groupOf(p) === g).map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
                          </select>
                        </td>
                      </tr>
                    )}
                  </GroupRows>
                ))}
                {employerPf && computed && (
                  <GroupRows label="Benefits (employer share inside CTC)" cols={4} big>
                    <tr>
                      <td style={td}><div style={{ fontWeight: 400 }}>EPF - Employer Contribution</div><div style={sub}>{settings?.epf.employerRate === 'restricted' ? `Restricted to ₹${settings ? rupees(25_000_00) : ''}` : 'Actual PF Wage'}</div></td>
                      <td style={td}><span style={{ color: 'var(--ink-2)' }}>12% of PF Wage</span></td>
                      <td style={num}>{rupees(computed.statutory.epf.employerTotalPaise)}</td>
                      <td style={num}>{rupees(computed.statutory.epf.employerTotalPaise * 12)}</td>
                    </tr>
                  </GroupRows>
                )}
                <tr>
                  <td colSpan={4} style={{ padding: '16px 20px 20px' }}>
                    <div style={ctcBand}>
                      <span>Cost to Company</span>
                      <span style={{ marginLeft: 'auto', display: 'flex', gap: 120 }}>
                        <span>₹{rupees(computed?.employerCostMonthlyPaise ?? 0)}</span>
                        <span>₹{rupees((computed?.employerCostMonthlyPaise ?? 0) * 12)}</span>
                      </span>
                    </div>
                    {computed?.overBudget && <div style={{ color: 'var(--bad)', fontSize: 12.5, marginTop: 8 }}>The other components already exceed the CTC; the balancing component is at zero.</div>}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', gap: 8, marginTop: 20 }}>
            <button onClick={() => void save()} disabled={saving} className="pd-btn primary">{saving ? 'Saving…' : 'Save'}</button>
            <button onClick={onClose} className="pd-btn">Cancel</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// —— Inline calculation editor for one row ——
function CalcEditor({ calc, ph, others, phByCode, onChange, amount, onAmount }: {
  calc: CalculationBasis;
  ph?: PayHeadDTO;
  others: StructureComponent[];
  phByCode: Map<string, PayHeadDTO>;
  onChange: (c: CalculationBasis) => void;
  /** This person's monthly amount for a "Fixed amount" component, in rupees; undefined: entered on each run. */
  amount?: string;
  onAmount?: (rupees: string) => void;
}) {
  const fixedBase = fixedBaseOf(ph);
  const modeOf = (m: CalculationMode): CalculationBasis =>
    m === 'percentage' ? { mode: 'percentage', percent: calc.percent ?? (fixedBase === 'ctc' ? 50 : 40), base: fixedBase ?? calc.base ?? 'ctc', ...(calc.baseComponentCode ? { baseComponentCode: calc.baseComponentCode } : {}) }
      : m === 'flat_per_month' ? { mode: 'flat_per_month', amountPaise: calc.amountPaise ?? 0 }
        : { mode: 'flat_amount' };
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
      {calc.mode === 'percentage' && (
        <span style={pairBox}>
          <input type="number" step="0.01" value={calc.percent ?? 0} onChange={(e) => onChange({ ...calc, percent: Number(e.target.value) || 0 })} style={pairInput} />
          {fixedBase ? (
            <span style={pairSuffix}>% of {fixedBase === 'ctc' ? 'CTC' : 'Basic'}</span>
          ) : (
            <select value={calc.base ?? 'ctc'} onChange={(e) => onChange({ ...calc, base: e.target.value as PercentageBase })} style={{ ...pairSuffix, border: 'none', borderLeft: '1px solid var(--line-2)', cursor: 'pointer', fontFamily: 'inherit' }}>
              <option value="ctc">% of CTC</option>
              <option value="basic">% of Basic</option>
              <option value="component">% of…</option>
            </select>
          )}
        </span>
      )}
      {calc.mode === 'percentage' && calc.base === 'component' && !fixedBase && (
        <select value={calc.baseComponentCode ?? ''} onChange={(e) => onChange({ ...calc, baseComponentCode: e.target.value })} style={miniSelect}>
          <option value="">base…</option>
          {others.map((o) => <option key={o.payHeadCode} value={o.payHeadCode}>{phByCode.get(o.payHeadCode)?.name ?? o.payHeadCode}</option>)}
        </select>
      )}
      {calc.mode === 'flat_per_month' && (
        <span style={pairBox}>
          <span style={{ ...pairSuffix, borderLeft: 'none', borderRight: '1px solid var(--line-2)' }}>₹</span>
          <input type="number" value={(calc.amountPaise ?? 0) / 100} onChange={(e) => onChange({ mode: 'flat_per_month', amountPaise: rupeesToPaise(e.target.value || '0') })} style={pairInput} />
          <span style={pairSuffix}>/ month</span>
        </span>
      )}
      {calc.mode === 'flat_amount' && (amount === undefined || !onAmount ? (
        <span style={{ color: 'var(--ink-3)' }}>{ph?.recurrence === 'one_time' ? 'Entered on each payroll run' : 'Fixed amount'}</span>
      ) : (
        <span style={pairBox} title="This person's monthly amount">
          <span style={{ ...pairSuffix, borderLeft: 'none', borderRight: '1px solid var(--line-2)' }}>₹</span>
          <input type="number" min={0} value={amount} placeholder={ph?.category === 'reimbursement' && ph.maxClaimablePaise ? String(ph.maxClaimablePaise / 100) : '0'} onChange={(e) => onAmount(e.target.value)} style={pairInput} />
          <span style={pairSuffix}>/ month</span>
        </span>
      ))}
      <select value={calc.mode} onChange={(e) => onChange(modeOf(e.target.value as CalculationMode))} style={miniSelect}>
        <option value="percentage">Percentage</option>
        <option value="flat_per_month">Flat / month</option>
        {!fixedBase && <option value="flat_amount">Fixed amount</option>}
      </select>
    </div>
  );
}

function Switch({ on, disabled, onToggle }: { on: boolean; disabled: boolean; onToggle: () => void }) {
  return (
    <span>
      <span style={{ color: on ? 'var(--ok)' : 'var(--bad)', fontWeight: 500 }}>{on ? '✓ Enabled' : '✕ Disabled'}</span>{' '}
      <button disabled={disabled} onClick={onToggle} style={linkBtn}>({on ? 'Disable' : 'Enable'})</button>
    </span>
  );
}
function CtcInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <span style={{ ...pairBox, borderRadius: 9 }}>
      <span style={{ ...pairSuffix, borderLeft: 'none', borderRight: '1px solid var(--line-2)' }}>₹</span>
      <input type="number" value={value} onChange={(e) => onChange(e.target.value)} style={{ ...pairInput, width: 170, padding: '10px 12px' }} />
      <span style={{ ...pairSuffix, background: 'none', borderLeft: 'none' }}>per year</span>
    </span>
  );
}
function GroupRows({ label, cols, big, children }: { label: string; cols: number; big?: boolean; children: ReactNode }) {
  return (
    <>
      <tr><td colSpan={cols} style={{ padding: big ? '16px 12px 6px' : '14px 12px 4px', fontSize: 10.5, fontWeight: 600, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--hi)' }}>{label}</td></tr>
      {children}
    </>
  );
}

const labelSm: CSSProperties = { fontSize: 11.5, fontWeight: 400, color: 'var(--ink-3)', marginBottom: 4 };
const valueLg: CSSProperties = { fontSize: 20, fontWeight: 400, letterSpacing: '-.02em', color: 'var(--ink)', fontVariantNumeric: 'tabular-nums' };
const unit: CSSProperties = { fontSize: 12, fontWeight: 400, letterSpacing: 0, color: 'var(--ink-3)' };
const table: CSSProperties = { width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: 13.5 };
const th: CSSProperties = { textAlign: 'left', fontSize: 12, lineHeight: 1.5, textTransform: 'none', letterSpacing: 0, color: 'var(--ink-3)', fontWeight: 400, padding: '10px 12px', background: 'var(--surface-2)', whiteSpace: 'nowrap' };
const td: CSSProperties = { padding: '10px 12px', borderBottom: '1px solid var(--line)', color: 'var(--ink)', verticalAlign: 'middle', lineHeight: 1.5 };
const num: CSSProperties = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums' };
const sub: CSSProperties = { fontSize: 11.5, color: 'var(--ink-3)', marginTop: 2 };
const tag: CSSProperties = { fontSize: 11.5, fontWeight: 500, color: '#fff', background: 'var(--p-blue)', borderRadius: 999, padding: '3px 10px', verticalAlign: 'middle' };
const fieldLabel: CSSProperties = { fontSize: 11.5, fontWeight: 400, marginBottom: 6, color: 'var(--ink-2)' };
const input: CSSProperties = { width: '100%', height: 42, padding: '0 12px', border: '1px solid var(--line-2)', borderRadius: 12, fontSize: 13, fontFamily: 'inherit', background: 'var(--surface)', color: 'var(--ink)', boxSizing: 'border-box' };
const miniSelect: CSSProperties = { height: 34, padding: '0 10px', border: '1px solid var(--line-2)', borderRadius: 999, fontSize: 12.5, fontFamily: 'inherit', background: 'var(--surface)', color: 'var(--ink)', cursor: 'pointer' };
const pairBox: CSSProperties = { display: 'inline-flex', alignItems: 'stretch', height: 34, border: '1px solid var(--line-2)', borderRadius: 10, overflow: 'hidden', background: 'var(--surface)' };
const pairInput: CSSProperties = { border: 'none', outline: 'none', padding: '0 10px', fontSize: 13, width: 96, color: 'var(--ink)', fontFamily: 'inherit', background: 'transparent' };
const pairSuffix: CSSProperties = { display: 'flex', alignItems: 'center', padding: '0 12px', fontSize: 12.5, color: 'var(--ink-2)', background: 'var(--surface-2)', borderLeft: '1px solid var(--line-2)', whiteSpace: 'nowrap' };
const ctcBand: CSSProperties = { display: 'flex', alignItems: 'center', background: 'var(--surface-2)', borderRadius: 12, padding: '14px 16px', fontSize: 14, fontWeight: 500, color: 'var(--ink)', fontVariantNumeric: 'tabular-nums' };
const linkBtn: CSSProperties = { background: 'none', border: 'none', color: 'var(--accent-ink)', fontWeight: 500, fontSize: 13, cursor: 'pointer', padding: 0, fontFamily: 'inherit' };
const iconBtn: CSSProperties = { display: 'inline-grid', placeItems: 'center', width: 32, height: 32, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 9, color: 'var(--ink-2)', cursor: 'pointer', padding: 0 };
const closeCircle: CSSProperties = { width: 42, height: 42, borderRadius: '50%', border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-2)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' };
// The revision is its own page over the whole dashboard.
const page: CSSProperties = { position: 'fixed', inset: 0, zIndex: 90, background: 'var(--canvas)', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', fontFamily: 'inherit' };
const secTitle: CSSProperties = { margin: '0 0 16px', fontSize: 16, fontWeight: 600, letterSpacing: '-.01em', color: 'var(--ink)' };
