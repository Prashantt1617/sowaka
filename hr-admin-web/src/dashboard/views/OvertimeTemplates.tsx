// Overtime templates — whether the people on one may claim overtime, how far back a claim may
// reach, and who approves it: their manager, HR, or one named person. Each company has one
// Default, used for anyone not given another. A template can take whole locations by default:
// anyone there who has not been given a template is on it, so new joiners need no assigning.
// These rules were on the shift template until 7 Dec 2026; a template's People page moves
// people onto it.
import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import { ApiError } from '../../services/http';
import {
  assignOvertimeTemplate,
  createOvertimeTemplate,
  deleteOvertimeTemplate,
  listOvertimeTemplatePeople,
  listOvertimeTemplates,
  makeDefaultOvertimeTemplate,
  updateOvertimeTemplate,
  type OvertimeTemplateDTO,
  type OvertimeTemplateInput,
  type OvertimeTemplatePersonDTO,
  type OvertimeCompensationOffer,
} from '../../services/hrms';
import { Card, EmptyRow, ListPending } from '../ui';
import type { LoadState } from '../ui';
import { IconPlus } from '../icons';
import { dangerLink, Field, ghostBtn, input, primaryBtn, tableStyle, Td, Th } from './SalaryTemplates';
import { Checkbox } from './kpiUi';
import * as L from './look';

type ApproverKind = 'manager' | 'hr' | 'person';
type Form = {
  editingCode?: string; isDefault?: boolean;
  name: string; description: string; eligible: boolean; backdateDays: number; compensation: OvertimeCompensationOffer; recording: 'request' | 'punches'; offDayWork: 'past_shift' | 'whole_day';
  approverKind: ApproverKind; approverUserId: string; approverName: string;
  locations: string[];
};

const EMPTY: Form = { name: '', description: '', eligible: true, backdateDays: 7, compensation: 'both', recording: 'request', offDayWork: 'past_shift', approverKind: 'manager', approverUserId: '', approverName: '', locations: [] };

/** A location as the server compares it: "Gurgaon " and "gurgaon" are one office. */
const locKey = (location: string) => location.trim().toLowerCase();

const APPROVER_OPTIONS: { kind: ApproverKind; label: string; sub: string }[] = [
  { kind: 'manager', label: 'Manager', sub: 'Their reporting manager; HR when they have none.' },
  { kind: 'hr', label: 'HR', sub: 'Decided from this dashboard by HR only.' },
  { kind: 'person', label: 'Other', sub: 'One person you choose from the company.' },
];

/** How overtime may be taken, as the dropdown and the list read it. */
const COMPENSATION_OPTIONS: { value: OvertimeCompensationOffer; label: string }[] = [
  { value: 'comp_off', label: 'Comp-off' },
  { value: 'pay', label: 'OT pay' },
  { value: 'both', label: 'Both' },
];

/** One line for the list: who a template's requests go to. */
export function overtimeApproverText(t: Pick<OvertimeTemplateDTO, 'approver'>): string {
  if (t.approver.kind === 'hr') return 'HR';
  if (t.approver.kind === 'person') return t.approver.name || 'A named person';
  return 'Manager';
}

/** One line for the list: the rules. */
export function overtimeRulesText(t: Pick<OvertimeTemplateDTO, 'eligible' | 'backdateDays'> & Partial<Pick<OvertimeTemplateDTO, 'compensation' | 'recording' | 'offDayWork'>>): string {
  if (!t.eligible) return 'Cannot claim overtime';
  if (t.recording === 'punches' && t.offDayWork === 'whole_day' && t.compensation === 'comp_off') return 'Auto from punches · a week off or holiday worked gives a comp-off day';
  if (t.recording === 'punches') return `Auto from punches · OT pay${t.offDayWork === 'whole_day' ? ' · a week off or holiday worked is paid in full' : ''}`;
  const as = t.compensation === 'pay' ? ' · OT pay' : t.compensation === 'comp_off' ? ' · Comp-off' : ' · Comp-off or OT pay';
  return `Can claim, up to ${t.backdateDays} ${t.backdateDays === 1 ? 'day' : 'days'} back${as}`;
}

export function OvertimeTemplates() {
  const { flash } = useStore();
  const [templates, setTemplates] = useState<OvertimeTemplateDTO[]>([]);
  const [people, setPeople] = useState<OvertimeTemplatePersonDTO[]>([]);
  // Skeleton until the first load; a refresh after a save keeps the table up.
  const [state, setState] = useState<LoadState>('loading');
  const [form, setForm] = useState<Form | null>(null);
  const [assigning, setAssigning] = useState<OvertimeTemplateDTO | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const load = async () => {
    try {
      const [list, staff] = await Promise.all([listOvertimeTemplates(), listOvertimeTemplatePeople()]);
      setTemplates(list);
      setPeople(staff);
      setState('ready');
    } catch (e) {
      setState((st) => (st === 'ready' ? st : 'error'));
      flash(e instanceof ApiError ? e.message : 'Could not load overtime templates', 'error');
    }
  };
  useEffect(() => { void load(); }, []);

  const open = (t: OvertimeTemplateDTO) => {
    setConfirmDelete(false);
    setForm({
      editingCode: t.code, isDefault: t.isDefault, name: t.name, description: t.description, eligible: t.eligible, backdateDays: t.backdateDays,
      compensation: t.compensation ?? 'both',
      recording: t.recording ?? 'request',
      offDayWork: t.offDayWork ?? 'past_shift',
      approverKind: t.approver.kind,
      approverUserId: t.approver.kind === 'person' ? t.approver.userId : '',
      approverName: t.approver.kind === 'person' ? t.approver.name ?? '' : '',
      locations: t.locations ?? [],
    });
  };
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));

  const save = async () => {
    if (!form) return;
    if (!form.name.trim()) return flash('Enter a name');
    if (!(Number.isInteger(form.backdateDays) && form.backdateDays >= 1 && form.backdateDays <= 365)) return flash('How far back must be 1 to 365 days');
    if (form.approverKind === 'person' && !form.approverUserId) return flash('Choose who approves');
    setSaving(true);
    try {
      const body: OvertimeTemplateInput = {
        name: form.name.trim(), description: form.description.trim(), eligible: form.eligible, backdateDays: form.backdateDays,
        compensation: form.compensation,
        recording: form.recording,
        offDayWork: form.recording === 'punches' ? form.offDayWork : 'past_shift',
        approver: form.approverKind === 'person' ? { kind: 'person', userId: form.approverUserId } : { kind: form.approverKind },
        locations: form.isDefault ? [] : form.locations,
      };
      if (form.editingCode) await updateOvertimeTemplate(form.editingCode, body);
      else await createOvertimeTemplate(body);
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
      setTemplates(await makeDefaultOvertimeTemplate(form.editingCode));
      flash(`"${form.name}" is now the Default`);
      setForm(null);
      await load();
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
      await deleteOvertimeTemplate(form.editingCode);
      flash('Template deleted');
      setForm(null);
      await load();
    } catch (e) {
      flash(e instanceof ApiError ? e.message : 'Could not delete', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (assigning) {
    return (
      <AssignPeople
        template={assigning}
        templates={templates}
        people={people}
        onClose={() => setAssigning(null)}
        onSaved={async (moved) => {
          flash(moved ? `${moved} ${moved === 1 ? 'person' : 'people'} moved to "${assigning.name}"` : 'They were already on it');
          setAssigning(null);
          await load();
        }}
      />
    );
  }

  if (form) {
    return (
      <div style={{ maxWidth: 900 }}>
        <Card style={{ padding: 20, marginBottom: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
            <div style={{ ...L.cardTitle, flex: 1 }}>{form.editingCode ? form.name || 'Overtime template' : 'New overtime template'}</div>
            {form.isDefault && <DefaultBadge />}
          </div>
          <div style={{ display: 'grid', gap: 14 }}>
            <Field label="Name" required>
              <input value={form.name} maxLength={80} onChange={(e) => set('name', e.target.value)} className="lk-in" style={input} placeholder="e.g. Kolkata office" />
            </Field>
            <Field label="Description">
              <textarea value={form.description} maxLength={500} rows={2} onChange={(e) => set('description', e.target.value)} className="lk-in" style={{ ...input, resize: 'vertical', minHeight: 54 }} placeholder="Who it is for" />
            </Field>
          </div>
        </Card>

        <Card style={{ padding: 20, marginBottom: 20 }}>
          <div style={{ ...L.cardTitle, marginBottom: 16 }}>Rules</div>
          <Field label="Can the people on this template claim overtime?">
            <div style={{ ...L.seg, display: 'inline-flex' }}>
              <button type="button" onClick={() => set('eligible', true)} style={L.segBtn(form.eligible)}>Yes</button>
              <button type="button" onClick={() => set('eligible', false)} style={L.segBtn(!form.eligible)}>No</button>
            </div>
          </Field>
          {form.eligible && (
            <Field label="How is overtime recorded?">
              <select
                value={form.recording}
                onChange={(e) => set('recording', e.target.value as Form['recording'])}
                className="lk-in" style={{ ...input, width: 'auto', minWidth: 200, height: 38 }}
                aria-label="How is overtime recorded?"
              >
                <option value="request">Marked from the app</option>
                <option value="punches">Auto from punches</option>
              </select>
            </Field>
          )}
          {form.eligible && form.recording === 'punches' && (
            <Field label="A week off or holiday worked gives">
              <select
                value={form.offDayWork === 'whole_day' ? (form.compensation === 'comp_off' ? 'comp_off' : 'paid') : 'past_shift'}
                onChange={(e) => {
                  const gives = e.target.value;
                  setForm((f) => (!f ? f : gives === 'comp_off' ? { ...f, offDayWork: 'whole_day', compensation: 'comp_off' }
                    : gives === 'paid' ? { ...f, offDayWork: 'whole_day', compensation: 'pay' }
                      : { ...f, offDayWork: 'past_shift', compensation: f.compensation === 'comp_off' ? 'pay' : f.compensation }));
                }}
                className="lk-in" style={{ ...input, width: 'auto', minWidth: 200, height: 38 }}
                aria-label="A week off or holiday worked gives"
              >
                <option value="past_shift">OT pay for the time past the shift</option>
                <option value="paid">OT pay for the whole day</option>
                <option value="comp_off">A comp-off day</option>
              </select>
            </Field>
          )}
          {form.eligible && form.recording !== 'punches' && (
            <Field label="How far back can overtime be claimed?" hint="Counted in days from today.">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="number" min={1} max={365} value={Number.isFinite(form.backdateDays) ? form.backdateDays : ''}
                  onChange={(e) => set('backdateDays', e.target.value === '' ? Number.NaN : Math.round(Number(e.target.value)))}
                  className="lk-in" style={{ ...input, width: 120 }}
                />
                <span style={{ fontSize: 13, color: 'var(--ink-2)' }}>days</span>
              </div>
            </Field>
          )}
          {form.eligible && form.recording !== 'punches' && (
            <Field label="How is overtime compensated?">
              <select
                value={form.compensation}
                onChange={(e) => set('compensation', e.target.value as OvertimeCompensationOffer)}
                className="lk-in" style={{ ...input, width: 'auto', minWidth: 200, height: 38 }}
                aria-label="How is overtime compensated?"
              >
                {COMPENSATION_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </Field>
          )}
        </Card>

        {form.eligible && form.recording !== 'punches' && (
          <Card style={{ padding: 20, marginBottom: 20 }}>
            <div style={{ ...L.cardTitle, marginBottom: 4 }}>Who approves?</div>
            <div style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 14 }}>
              They get the request in the app and on the dashboard{form.compensation === 'both' ? ', and choose overtime pay or comp-off when approving' : ''}. HR can always decide from the dashboard.
            </div>
            <div style={{ display: 'grid', gap: 8 }}>
              {APPROVER_OPTIONS.map((o) => {
                const on = form.approverKind === o.kind;
                return (
                  <button
                    key={o.kind} type="button" onClick={() => set('approverKind', o.kind)}
                    style={{
                      display: 'flex', alignItems: 'flex-start', gap: 10, textAlign: 'left', padding: '10px 12px', borderRadius: 12, cursor: 'pointer',
                      fontFamily: 'inherit', background: on ? 'var(--surface-2, var(--surface))' : 'var(--surface)', border: `1px solid ${on ? 'var(--accent)' : 'var(--line-2)'}`,
                    }}
                  >
                    <span aria-hidden style={{ width: 16, height: 16, marginTop: 2, borderRadius: '50%', flexShrink: 0, border: `1.5px solid ${on ? 'var(--accent)' : 'var(--line-2)'}`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      {on && <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--accent)' }} />}
                    </span>
                    <span>
                      <span style={{ display: 'block', fontSize: 13.5, fontWeight: 500, color: 'var(--ink)' }}>{o.label}</span>
                      <span style={{ display: 'block', fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2 }}>{o.sub}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            {form.approverKind === 'person' && (
              <div style={{ marginTop: 14 }}>
                <PersonPicker
                  people={people}
                  userId={form.approverUserId}
                  name={form.approverName}
                  onPick={(p) => setForm((f) => (f ? { ...f, approverUserId: p?.userId ?? '', approverName: p?.name ?? '' } : f))}
                />
                <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 8 }}>
                  Their own overtime goes to their manager. If they leave the company, requests go to each person’s manager until you choose someone else.
                </div>
              </div>
            )}
          </Card>
        )}

        {!form.isDefault && (
          <LocationsCard
            chosen={form.locations}
            onChange={(v) => set('locations', v)}
            people={people}
            others={templates.filter((t) => t.code !== form.editingCode && !t.isDefault)}
          />
        )}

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
          Who may claim overtime, how far back, and who approves it. A template can take whole locations by default (new joiners included); anyone else is on the <strong>Default</strong> unless moved with <strong>People</strong>.
        </div>
        <button onClick={() => { setConfirmDelete(false); setForm({ ...EMPTY }); }} className="lk-btn-p" style={primaryBtn}><IconPlus size={15} /> Create New</button>
      </div>
      <Card style={L.cardPad}>
        {state !== 'ready' ? (
          <ListPending state={state} onRetry={() => { setState('loading'); void load(); }} rows={3} cols={4} avatar={false} rowHeight={56} />
        ) : templates.length === 0 ? (
          <EmptyRow text="No overtime templates yet." />
        ) : (
          <table className="lk-t" style={tableStyle}>
            <thead>
              <tr><Th>Template</Th><Th>Overtime</Th><Th>Who approves</Th><Th>People</Th><Th>{''}</Th></tr>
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
                    {t.locations?.length > 0 && <div style={L.cellSub}>By default at {t.locations.join(', ')}</div>}
                  </Td>
                  <Td muted>{overtimeRulesText(t)}</Td>
                  <Td muted>{t.eligible ? overtimeApproverText(t) : '—'}</Td>
                  <Td>{t.people}</Td>
                  <td style={{ ...L.td, textAlign: 'right' }}>
                    <button onClick={(e) => { e.stopPropagation(); setAssigning(t); }} title="Move people onto this template" className="pd-btn sm">People</button>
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

/**
 * The locations a template takes by default: everyone there who has not been given a template is on it,
 * so a new joiner needs no assigning. A location another template already takes cannot be ticked.
 */
function LocationsCard({ chosen, onChange, people, others }: {
  chosen: string[]; onChange: (v: string[]) => void;
  people: OvertimeTemplatePersonDTO[]; others: OvertimeTemplateDTO[];
}) {
  // Every location people carry (each spelling once, with its head count), and any already saved here.
  const rows = useMemo(() => {
    const by = new Map<string, { name: string; count: number }>();
    for (const p of people) {
      if (!p.location.trim()) continue;
      const row = by.get(locKey(p.location)) ?? { name: p.location.trim(), count: 0 };
      row.count += 1;
      by.set(locKey(p.location), row);
    }
    for (const l of chosen) if (!by.has(locKey(l))) by.set(locKey(l), { name: l, count: 0 });
    return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [people, chosen]);
  const takenBy = (location: string) => others.find((t) => (t.locations ?? []).some((l) => locKey(l) === locKey(location)))?.name;
  const on = (location: string) => chosen.some((l) => locKey(l) === locKey(location));
  const toggle = (location: string) => onChange(on(location) ? chosen.filter((l) => locKey(l) !== locKey(location)) : [...chosen, location]);
  return (
    <Card style={{ padding: 20, marginBottom: 20 }}>
      <div style={{ ...L.cardTitle, marginBottom: 4 }}>Locations it applies to by default</div>
      <div style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 10 }}>
        Everyone at a ticked location is on this template unless they were given another one, and new joiners there are on it from day one. Leave all unticked to use it only for people you move here.
      </div>
      {rows.length === 0 ? (
        <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>Nobody has a location yet.</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', columnGap: 16 }}>
          {rows.map((row) => {
            const taken = takenBy(row.name);
            return (
              <Checkbox
                key={locKey(row.name)}
                checked={on(row.name)}
                onChange={() => toggle(row.name)}
                disabled={Boolean(taken) && !on(row.name)}
                label={row.name}
                sub={taken && !on(row.name) ? `On “${taken}”` : `${row.count} ${row.count === 1 ? 'person' : 'people'}`}
              />
            );
          })}
        </div>
      )}
    </Card>
  );
}

/** "Other": anyone in the company, found by name, employee ID, department or location. */
function PersonPicker({ people, userId, name, onPick }: {
  people: OvertimeTemplatePersonDTO[]; userId: string; name: string;
  onPick: (p: OvertimeTemplatePersonDTO | null) => void;
}) {
  const [q, setQ] = useState('');
  const picked = people.find((p) => p.userId === userId);
  const matches = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return [];
    return people
      .filter((p) => `${p.name} ${p.employeeId} ${p.department} ${p.location}`.toLowerCase().includes(needle))
      .slice(0, 8);
  }, [people, q]);
  if (userId) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', border: '1px solid var(--line-2)', borderRadius: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={L.cellName}>{picked?.name || name || 'Chosen approver'}</div>
          <div style={L.cellSub}>{picked ? personLine(picked) : 'No longer on the list of people'}</div>
        </div>
        <button type="button" onClick={() => { onPick(null); setQ(''); }} className="lk-btn" style={ghostBtn}>Change</button>
      </div>
    );
  }
  return (
    <div>
      <input
        value={q} onChange={(e) => setQ(e.target.value)} className="lk-in" style={input} autoFocus
        placeholder="Search by name, employee ID, department or location"
      />
      {q.trim() && (
        <div style={{ marginTop: 8, border: '1px solid var(--line-2)', borderRadius: 12, overflow: 'hidden' }}>
          {matches.length === 0 ? (
            <div style={{ padding: 12, fontSize: 13, color: 'var(--ink-3)' }}>Nobody matches “{q.trim()}”.</div>
          ) : matches.map((p, i) => (
            <button
              key={p.userId} type="button" onClick={() => onPick(p)} className="lk-click"
              style={{ display: 'block', width: '100%', textAlign: 'left', padding: '9px 12px', background: 'var(--surface)', border: 'none', borderTop: i ? '1px solid var(--line-2)' : 'none', cursor: 'pointer', fontFamily: 'inherit' }}
            >
              <div style={L.cellName}>{p.name}</div>
              <div style={L.cellSub}>{personLine(p)}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const personLine = (p: OvertimeTemplatePersonDTO) => [p.employeeId, p.designation || p.department, p.location].filter(Boolean).join(' · ');

/** A template's People page: tick people (by location, department or the template they are on) and move them here. */
function AssignPeople({ template, templates, people, onClose, onSaved }: {
  template: OvertimeTemplateDTO; templates: OvertimeTemplateDTO[]; people: OvertimeTemplatePersonDTO[];
  onClose: () => void; onSaved: (moved: number) => void | Promise<void>;
}) {
  const { flash } = useStore();
  const [q, setQ] = useState('');
  const [location, setLocation] = useState('');
  const [department, setDepartment] = useState('');
  const [on, setOn] = useState('');
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const nameOf = useMemo(() => new Map(templates.map((t) => [t.code, t.name + (t.isDefault ? ' (Default)' : '')])), [templates]);
  const options = (pick: (p: OvertimeTemplatePersonDTO) => string) => [...new Set(people.map(pick).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const locations = useMemo(() => options((p) => p.location), [people]);
  const departments = useMemo(() => options((p) => p.department), [people]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return people.filter((p) =>
      (!location || p.location === location)
      && (!department || p.department === department)
      && (!on || p.templateCode === on)
      && (!needle || `${p.name} ${p.employeeId}`.toLowerCase().includes(needle)));
  }, [people, q, location, department, on]);
  // Those already here have nothing to move: they show ticked and fixed.
  const movable = shown.filter((p) => p.templateCode !== template.code);
  const allTicked = movable.length > 0 && movable.every((p) => ticked.has(p.userId));
  const toggleAll = () => setTicked((was) => {
    const next = new Set(was);
    for (const p of movable) { if (allTicked) next.delete(p.userId); else next.add(p.userId); }
    return next;
  });
  const toggle = (userId: string) => setTicked((was) => {
    const next = new Set(was);
    if (next.has(userId)) next.delete(userId); else next.add(userId);
    return next;
  });

  const save = async () => {
    if (ticked.size === 0) return flash('Tick the people to move');
    setSaving(true);
    try {
      const result = await assignOvertimeTemplate(template.code, [...ticked]);
      await onSaved(result.moved);
    } catch (e) {
      flash(e instanceof ApiError ? e.message : 'Could not move them', 'error');
    } finally {
      setSaving(false);
    }
  };

  const select = { ...input, width: 'auto', minWidth: 150, height: 38 };
  return (
    <div>
      <Card style={{ padding: 20, marginBottom: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ flex: 1 }}>
            <div style={L.cardTitle}>People on “{template.name}”</div>
            <div style={{ fontSize: 13, color: 'var(--ink-3)', marginTop: 2 }}>
              {overtimeRulesText(template)}{template.eligible && template.recording !== 'punches' ? ` · approved by ${overtimeApproverText(template)}` : ''}{template.locations?.length ? ` · by default at ${template.locations.join(', ')}` : ''}. Tick people and move them here; requests they raise from then on follow this template.
            </div>
          </div>
          <button onClick={onClose} className="lk-btn" style={ghostBtn}>Back</button>
        </div>
      </Card>
      <Card style={L.cardPad}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
          <input value={q} onChange={(e) => setQ(e.target.value)} className="lk-in" style={{ ...input, width: 240, height: 38 }} placeholder="Search name or employee ID" />
          <select value={location} onChange={(e) => setLocation(e.target.value)} className="lk-in" style={select} aria-label="Location">
            <option value="">All locations</option>
            {locations.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
          <select value={department} onChange={(e) => setDepartment(e.target.value)} className="lk-in" style={select} aria-label="Department">
            <option value="">All departments</option>
            {departments.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
          <select value={on} onChange={(e) => setOn(e.target.value)} className="lk-in" style={select} aria-label="Template they are on">
            <option value="">On any template</option>
            {templates.map((t) => <option key={t.code} value={t.code}>On {nameOf.get(t.code)}</option>)}
          </select>
          <div style={{ flex: 1 }} />
          <span style={{ fontSize: 13, color: 'var(--ink-2)' }}>{ticked.size} ticked</span>
          <button onClick={() => void save()} disabled={saving || ticked.size === 0} className="lk-btn-p" style={{ ...primaryBtn, opacity: ticked.size === 0 ? 0.55 : 1 }}>
            {saving ? 'Moving…' : `Move to “${template.name}”`}
          </button>
        </div>
        {shown.length === 0 ? (
          <EmptyRow text="Nobody matches these filters." />
        ) : (
          <table className="lk-t" style={tableStyle}>
            <thead>
              <tr>
                <th style={{ ...L.th, width: 36 }}>
                  <Checkbox checked={allTicked} onChange={toggleAll} label="" disabled={movable.length === 0} />
                </th>
                <Th>Employee</Th><Th>Department</Th><Th>Location</Th><Th>On now</Th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => {
                const here = p.templateCode === template.code;
                return (
                  <tr key={p.userId} className={here ? undefined : 'lk-click'} onClick={here ? undefined : () => toggle(p.userId)} style={{ cursor: here ? 'default' : 'pointer' }}>
                    <td style={{ ...L.td, width: 36 }} onClick={(e) => e.stopPropagation()}>
                      <Checkbox checked={here || ticked.has(p.userId)} onChange={() => toggle(p.userId)} label="" disabled={here} />
                    </td>
                    <Td>
                      <strong style={L.cellName}>{p.name}</strong>
                      <div style={L.cellSub}>{[p.employeeId, p.designation].filter(Boolean).join(' · ')}</div>
                    </Td>
                    <Td muted>{p.department || '—'}</Td>
                    <Td muted>{p.location || '—'}</Td>
                    <Td muted>{here ? 'This template' : nameOf.get(p.templateCode) ?? p.templateCode}</Td>
                  </tr>
                );
              })}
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
