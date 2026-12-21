// Documents and details on People › Employees › profile (features.employeeDetails): every
// section and document the employee gives from the app (My Profile › Work detail), for new
// joiners and old employees alike. HR approves each one (locked for the employee) or asks
// again with a note; approving Bank and PF writes them to payroll.
import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { LoadError, Pill, SkeletonLines } from '../ui';
import { DocumentList, Grid, Row, Section } from './profileParts';
import type { ProfileDocItem } from './profileParts';
import { PdFile, PdUser } from './pdIcons';
import { docStatus } from './lifecycle/preboardingLinks';
import { NoteDialog } from './lifecycle/shared';
import { getEmployeeProfileDetails, reviewEmployeeDetailsDocument, reviewEmployeeDetailsSection } from '../../services/hrms';
import type { DetailsSectionKey, DetailsStatus, EmployeeDetailsDTO } from '../../services/hrms';
import { ApiError } from '../../services/http';

type Section = NonNullable<EmployeeDetailsDTO['sections']>[number];
type Doc = NonNullable<EmployeeDetailsDTO['documents']>[number];
type Ask = { kind: 'section'; key: DetailsSectionKey; title: string } | { kind: 'document'; key: string; title: string };

const STATUS: Record<DetailsStatus, { label: string; tone: { bg: string; fg: string } }> = {
  todo: { label: 'Not sent', tone: { bg: 'var(--surface-2)', fg: 'var(--ink-2)' } },
  in_review: { label: 'Needs you', tone: { bg: 'var(--accent-soft)', fg: 'var(--accent-ink)' } },
  approved: { label: 'Approved', tone: { bg: 'var(--ok-bg)', fg: 'var(--ok)' } },
  sent_back: { label: 'Asked again', tone: { bg: 'var(--warn-bg)', fg: 'var(--warn)' } },
};
const day = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const addr = (a?: { line: string; city: string; state: string; pin: string }) => (a ? [a.line, a.city, a.state, a.pin].filter(Boolean).join(', ') : '—');
const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/** The answers of one section, as label and value rows. */
function rowsOf(key: DetailsSectionKey, v: NonNullable<EmployeeDetailsDTO['values']>): Array<[string, string]> {
  switch (key) {
    case 'personal': return v.personal ? [['Full name', v.personal.fullName], ['Date of birth', v.personal.dob], ['Gender', v.personal.gender], ['Marital status', v.personal.maritalStatus ?? '—'], ['Nationality', v.personal.nationality ?? '—']] : [];
    case 'contact': return v.contact ? [['Mobile', v.contact.mobile], ['Current address', addr(v.contact.current)], ['Permanent address', v.contact.permanentSame ? 'Same as current' : addr(v.contact.permanent)]] : [];
    case 'emergency': return v.emergencyContact ? [['Name', v.emergencyContact.name], ['Relationship', v.emergencyContact.relation], ['Mobile', v.emergencyContact.phone]] : [];
    case 'education': return [
      ...(v.education ? [['Qualification', v.education.qualification], ['Institution', v.education.institution], ['Year of passing', v.education.year]] as Array<[string, string]> : []),
      ...(v.experience ? (v.experience.firstJob ? [['Experience', 'First job']] as Array<[string, string]> : v.experience.jobs.map((j, i): [string, string] => [i === 0 ? 'Experience' : '', `${j.company} · ${j.role} · ${j.from}${j.to ? ` – ${j.to}` : ''}`])) : []),
    ];
    case 'ids': return v.ids ? [['Aadhaar', v.ids.aadhaarLast4 ? `•••• •••• ${v.ids.aadhaarLast4}` : '—'], ['PAN', v.ids.panLast4 ? `••••••${v.ids.panLast4}` : '—']] : [];
    case 'bank': return v.bank ? [
      ['Account holder', v.bank.holderName], ['Bank', v.bank.bankName || '—'], ['IFSC', v.bank.ifsc], ['Account number', `•••• ${v.bank.accountLast4}`],
      ['UAN', v.bank.firstJob ? 'First job' : v.bank.uanLast4 ? `•••• ${v.bank.uanLast4}` : '—'],
      ['PF nominees', v.bank.nominees.length ? v.bank.nominees.map((n) => `${n.name} (${n.relation}) ${n.share}%`).join(' · ') : '—'],
    ] : [];
  }
}

export function EmployeeDetailsPanel({ userId, firstName, onEnabled }: { userId: string; firstName: string; onEnabled?: (on: boolean) => void }) {
  const { flash } = useStore();
  const [data, setData] = useState<EmployeeDetailsDTO | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState('');
  const [ask, setAsk] = useState<Ask | null>(null);

  useEffect(() => {
    let live = true;
    setFailed(false);
    getEmployeeProfileDetails(userId).then((d) => { if (live) { setData(d); onEnabled?.(d.enabled); } }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [userId, attempt]);

  if (failed) return <Section title="Documents and details" icon={<PdFile />}><LoadError onRetry={() => setAttempt((n) => n + 1)} compact /></Section>;
  if (!data) return <Section title="Documents and details" icon={<PdFile />}><SkeletonLines lines={4} /></Section>;
  if (!data.enabled || !data.sections || !data.documents || !data.values) return null;
  const values = data.values;

  const approve = async (what: Ask) => {
    setBusy(`${what.kind}:${what.key}`);
    try {
      setData(what.kind === 'section'
        ? await reviewEmployeeDetailsSection(userId, what.key, 'approve')
        : await reviewEmployeeDetailsDocument(userId, what.key, 'approve'));
      flash(`${what.title} approved`);
    } catch (e) {
      flash(errText(e, `Could not approve ${what.title}`), 'error');
    } finally {
      setBusy('');
    }
  };

  const actions = (what: Ask, status: DetailsStatus, canAsk: boolean, hrNote?: string) => (
    <>
      {status === 'sent_back' && hrNote && <div style={{ fontSize: 12.5, color: 'var(--warn)', overflowWrap: 'anywhere' }}>Your note: {hrNote}</div>}
      {(status === 'in_review' || (canAsk && status !== 'sent_back')) && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {status === 'in_review' && (
            <button type="button" className="pd-btn sm primary" disabled={Boolean(busy)} onClick={() => void approve(what)}>
              {busy === `${what.kind}:${what.key}` ? 'Approving…' : 'Approve'}
            </button>
          )}
          {canAsk && (
            <button type="button" className="pd-btn sm" disabled={Boolean(busy)} onClick={() => setAsk(what)}>
              {what.kind === 'document' ? 'Ask to re-upload' : 'Ask again'}
            </button>
          )}
        </div>
      )}
    </>
  );

  const sectionCard = (s: Section) => {
    const rows = rowsOf(s.key, values);
    const what: Ask = { kind: 'section', key: s.key, title: s.title };
    const by = s.status === 'approved' && s.reviewedByName ? `Approved by ${s.reviewedByName}${s.reviewedAt ? ` · ${day(s.reviewedAt)}` : ''}` : s.sentAt && s.status === 'in_review' ? `Sent ${day(s.sentAt)}` : '';
    return (
      <div key={s.key} className="pd-card" style={{ padding: 16, display: 'grid', gap: 12, alignContent: 'start' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <b style={{ flex: 1, fontSize: 14 }}>{s.title}</b>
          <Pill label={STATUS[s.status].label} tone={STATUS[s.status].tone} fontSize={11} padding="2px 9px" />
        </div>
        {rows.length ? <Grid>{rows.map(([l, v], i) => <Row key={`${l}${i}`} label={l} value={v} />)}</Grid> : <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>Not filled in yet</span>}
        {by && <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>{by}</span>}
        {actions(what, s.status, s.status !== 'todo', s.hrNote)}
      </div>
    );
  };

  const docItem = (d: Doc): ProfileDocItem => ({
    id: d.key,
    title: d.label,
    sub: [d.required ? 'Required' : 'Optional', d.uploadedAt ? `uploaded ${day(d.uploadedAt)}` : '', d.status === 'approved' && d.reviewedByName ? `approved by ${d.reviewedByName}` : ''].filter(Boolean).join(' · '),
    status: d.status === 'in_review' ? STATUS.in_review : docStatus(d.status) ?? docStatus('todo'),
    files: d.files,
    extra: actions({ kind: 'document', key: d.key, title: d.label }, d.status, d.files.length > 0, d.hrNote),
  });

  const waiting = data.sections.filter((s) => s.status === 'in_review').length + data.documents.filter((d) => d.status === 'in_review').length;
  return (
    <>
      <Section title="Personal details and IDs" icon={<PdUser />} action={
        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {waiting > 0 && <Pill label={`${waiting} need${waiting === 1 ? 's' : ''} you`} tone={STATUS.in_review.tone} fontSize={11} padding="2px 9px" />}
          {(data.pending ?? 0) > 0 && <Pill label={`${data.pending} with ${firstName}`} tone={STATUS.sent_back.tone} fontSize={11} padding="2px 9px" />}
        </span>
      }>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12 }}>
          {data.sections.map(sectionCard)}
        </div>
      </Section>
      <Section title="Documents" icon={<PdFile />}>
        <DocumentList groups={[
          { key: 'required', title: 'Required', list: data.documents.filter((d) => d.required).map(docItem) },
          { key: 'optional', title: 'If they have them', list: data.documents.filter((d) => !d.required).map(docItem) },
        ]} />
      </Section>
      {ask && (
        <NoteDialog
          title={ask.kind === 'document' ? `Ask ${firstName} to re-upload ${ask.title}` : `Ask ${firstName} to fill ${ask.title} again`}
          sub={`${firstName} sees your note in the app, under My Profile.`}
          label="What to fix" required
          placeholder={ask.kind === 'document' ? 'e.g. The photo is blurred. Please upload a clearer one.' : 'e.g. Your date of birth differs from your Aadhaar.'}
          confirm={ask.kind === 'document' ? 'Ask to re-upload' : 'Ask again'} tone="danger"
          onClose={() => setAsk(null)}
          onConfirm={async (note) => {
            setData(ask.kind === 'section'
              ? await reviewEmployeeDetailsSection(userId, ask.key, 'send_back', note)
              : await reviewEmployeeDetailsDocument(userId, ask.key, 'send_back', note));
            flash(`${firstName} was asked ${ask.kind === 'document' ? `to re-upload ${ask.title}` : `to fill ${ask.title} again`}`);
            setAsk(null);
          }} />
      )}
    </>
  );
}
