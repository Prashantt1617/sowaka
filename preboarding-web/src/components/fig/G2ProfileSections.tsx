// Figma "App · Profile ·" Bank account and PF (4967:93357), Education and experience (4967:93433),
// ID documents (4967:93530) and Photo (4967:93612): the step header with segments, the intro with its
// 3D icon, the section's cards (the template's documents sit in the card they belong to) and the
// One Save button (checks each field first) footer. Saving, drafts and uploads are A1Profile's, unchanged.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { portal } from '../../api/portal';
import type { CandidateDocumentView, ProfileSectionKey, ProfileView } from '../../api/types';
import { useMe } from '../../session';
import { INTRO, ORDER, TITLE, readDraft, savedValues, writeDraft } from '../../screens/A1Profile';
import { FigBackHeader, FigLoading, FigPage, isAppHost } from './FigShell';
import { G3WebTop } from './G3WebShell';
import { FigField, FigIntro } from './FigUi';
import { FigCheckCircle, FigCheckSmall, type Fig3DName } from './icons';
import '../../styles/fig-g1.css';
import { checkJobs, isBlankJob, type JobValues } from '../../lib/jobMonths';
import { G2Steps, type G2Seg } from './G2Steps';
import { G2DocUpload } from './G2Upload';
import { G2MonthInput, G2PhotoTip, G2PrivacyNote } from './G2Profile';
import { G2SelectChevron } from './icons/g2-select-chevron';
import { G2Plus } from './icons/g2-plus';
import { G2Person } from './icons/g2-person';
import { G2Camera } from './icons/g2-camera';
import { G2Gallery } from './icons/g2-gallery';
import '../../styles/fig-g2.css';

// The five sections: personal, contact and emergency (G1's frames 4967:93155, 93226, 93303) were added to G2's shell.
// Bank account and PF is no longer asked here (24 Nov: the joiner declares it in the app); its form below stays unused.
export const G2_SECTIONS: ProfileSectionKey[] = ['personal', 'contact', 'emergency', 'education', 'ids'];
const RELATIONS = ['Parent', 'Partner', 'Sibling', 'Friend'];
const ICON: Partial<Record<ProfileSectionKey, Fig3DName>> = { personal: 'user', emergency: 'phone', bank: 'bank', education: 'write', ids: 'document-approved', photo: 'id-card' };
/** Which card of the section a template document belongs in (by its name); others go in the last card. */
const DOC_CARD: Partial<Record<ProfileSectionKey, Array<[string, RegExp]>>> = {
  bank: [['bank', /.*/]],
  contact: [['contact', /.*/]],
  education: [['education', /degree|certificate|education|marksheet|diploma/i], ['work', /.*/]],
  ids: [['aadhaar', /aadhaar|aadhar|id proof/i], ['pan', /.*/]],
};
/** The last job's papers: asked only of someone who has worked before. */
const JOB_PAPERS = /reliev|offer letter|payslip|experience/i;

type Values = Record<string, unknown>;

/**
 * The section's own checks before it is sent (the server checks again): every required field filled
 * and well formed, one message per field. Secrets already saved (account, Aadhaar, PAN) may stay blank.
 */
function checkSection(k: ProfileSectionKey, v: Values, view?: ProfileView): Record<string, string> {
  const e: Record<string, string> = {};
  const str = (x: unknown) => String(x ?? '').trim();
  const need = (name: string, message: string) => { if (!str(v[name])) e[name] = message; };
  const digits = (x: unknown) => str(x).replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
  const address = (name: 'current' | 'permanent') => {
    const a = (v[name] ?? {}) as Record<string, string>;
    if (!str(a.line)) e[`${name}.line`] = 'Enter the house, building and street';
    if (!str(a.city)) e[`${name}.city`] = 'Enter the city';
    if (!str(a.state)) e[`${name}.state`] = 'Choose the state';
    if (!/^\d{6}$/.test(str(a.pin))) e[`${name}.pin`] = 'Enter the 6-digit PIN code';
  };
  if (k === 'personal') {
    need('fullName', 'Enter your full name');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(str(v.dob))) e.dob = 'Enter your date of birth as DD/MM/YYYY';
    need('gender', 'Choose your gender');
  } else if (k === 'contact') {
    if (!/^[6-9]\d{9}$/.test(digits(v.mobile))) e.mobile = 'Enter a 10-digit mobile number';
    address('current');
    if (v.permanentSame === false) address('permanent');
  } else if (k === 'emergency') {
    need('name', 'Enter their name');
    need('relation', 'Choose how they are related to you');
    if (!/^[6-9]\d{9}$/.test(digits(v.phone))) e.phone = 'Enter a 10-digit mobile number';
  } else if (k === 'bank') {
    need('holderName', 'Enter the account holder name');
    const kept = view?.profile.bank?.accountLast4;
    const acct = str(v.accountNumber).replace(/\s/g, '');
    if (!acct && !kept) e.accountNumber = 'Enter your account number';
    else if (acct && !/^\d{9,18}$/.test(acct)) e.accountNumber = 'Account numbers have 9 to 18 digits';
    if (acct && str(v.accountNumberAgain).replace(/\s/g, '') !== acct) e.accountNumberAgain = 'The two account numbers don’t match';
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(str(v.ifsc).toUpperCase())) e.ifsc = 'Enter the 11-character IFSC, e.g. HDFC0001234';
    if (!v.hasUan) e.hasUan = 'Choose whether you have a UAN from a previous job';
    else if (v.hasUan !== 'No' && str(v.uan) && !/^\d{12}$/.test(str(v.uan))) e.uan = 'A UAN has 12 digits';
  } else if (k === 'education') {
    need('qualification', 'Choose your highest qualification');
    need('institution', 'Enter your college or university');
    if (!/^(19|20)\d{2}$/.test(str(v.year))) e.year = 'Enter the year as 4 digits, e.g. 2020';
    if (!v.worked) e.worked = 'Choose whether you have worked before';
    // Each past job's company, role and months: said under the field, not only by the server at the foot of the page.
    else if (v.worked !== 'No') Object.assign(e, checkJobs(Array.isArray(v.jobs) ? (v.jobs as JobValues[]) : [], new Date().toISOString().slice(0, 7)));
  } else if (k === 'ids') {
    const ids = view?.profile.ids;
    const aadhaar = str(v.aadhaar).replace(/\s/g, '');
    if (!aadhaar && !ids?.aadhaarLast4) e.aadhaar = 'Enter your 12-digit Aadhaar number';
    else if (aadhaar && !/^\d{12}$/.test(aadhaar)) e.aadhaar = 'Aadhaar numbers have 12 digits';
    const pan = str(v.pan).toUpperCase();
    if (!pan && !ids?.panLast4) e.pan = 'Enter your PAN';
    else if (pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(pan)) e.pan = 'A PAN looks like ABCDE1234F';
  }
  return e;
}

export function G2SectionForm({ k }: { k: ProfileSectionKey }) {
  const { reload } = useMe();
  const navigate = useNavigate();
  const [view, setView] = useState<ProfileView>();
  const [docs, setDocs] = useState<CandidateDocumentView[]>([]);
  const [v, setV] = useState<Values>({});
  const [error, setError] = useState('');
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const typed = useRef(false);
  const jump = useRef(false);
  useEffect(() => {
    // An approved (locked) section shows what was saved, never a draft typed on this device.
    portal.profile().then((pv) => { setView(pv); const isLocked = pv.movedToApp === true || pv.sections.find((s) => s.key === k)?.locked === true; setV({ ...savedValues(k, pv), ...(isLocked ? {} : readDraft(k) ?? {}) }); }, (e: Error) => setError(e.message));
    portal.documents().then((r) => setDocs(r.documents), () => undefined);
  }, [k]);
  useEffect(() => { if (typed.current) writeDraft(k, v); }, [k, v]);
  // Save found something to fix: bring the first marked field into view (it can be far above the button).
  useEffect(() => {
    if (!jump.current) return;
    jump.current = false;
    document.querySelector('.g2-sec .fig-field__error')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [errs]);
  const set = (patch: Values) => {
    typed.current = true;
    setV((cur) => ({ ...cur, ...patch }));
    // A field changed: its message goes (an address card clears its own fields' messages).
    setErrs((cur) => { const out = { ...cur }; for (const key of Object.keys(patch)) for (const e of Object.keys(out)) if (e === key || e.startsWith(`${key}.`)) delete out[e]; return out; });
  };

  const i = ORDER.indexOf(k);
  const sec = view?.sections.find((s) => s.key === k);
  // Approved by HR: shown read-only, nothing to save.
  // Joined (movedToApp): every section is read-only here; the rest is finished in the app.
  const locked = sec?.locked === true || view?.movedToApp === true;
  const myDocs = useMemo(() => docs.filter((d) => sec?.documentIds.includes(d.id)), [docs, sec]);
  const segs: G2Seg[] = ORDER.map((key, n) => (n === i ? 'on' : view?.sections.find((s) => s.key === key)?.done ? 'done' : 'todo'));
  const last = i === ORDER.length - 1;
  const docsIn = (card: string) => {
    const rules = DOC_CARD[k] ?? [];
    return myDocs.filter((d) => rules.find(([, re]) => re.test(`${d.label} ${d.title ?? ''}`))?.[0] === card)
      .filter((d) => !(card === 'work' && v.worked === 'No' && JOB_PAPERS.test(`${d.docKey} ${d.label}`)))
      .map((d) => <G2DocUpload key={d.id} doc={d} onChange={setDocs} readOnly={locked} />);
  };

  const save = async () => {
    setError('');
    const found = checkSection(k, v, view);
    setErrs(found);
    if (Object.keys(found).length) { jump.current = true; setError('Please fix the fields marked in red above.'); return; }
    setBusy(true);
    try {
      if (k === 'emergency') await portal.saveAbout({ emergencyContact: { name: String(v.name ?? ''), relation: v.relation as never, phone: String(v.phone ?? '') } });
      else if (k === 'personal' || k === 'contact') await portal.saveProfile(k, v);
      else if (k === 'bank') {
        if (!v.hasUan) throw new Error('Choose whether you have a UAN from a previous job');
        await portal.saveProfile('bank', v);
        await portal.saveAbout({ pf: v.hasUan === 'No' ? { firstJob: true } : { firstJob: false, uan: String(v.uan ?? '') } });
      } else if (k === 'education') await portal.saveProfile('education', { ...v, jobs: (Array.isArray(v.jobs) ? (v.jobs as JobValues[]) : []).filter((j, n) => !isBlankJob(j, n)), firstJob: v.worked === 'No' });
      else if (k === 'ids') await portal.saveProfile(k, v);
      writeDraft(k, null);
      typed.current = false;
      void reload();
      navigate(last ? '/profile' : `/profile/${ORDER[i + 1]}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const E = (name: string) => (errs[name] ? <span className="fig-field__error" role="alert">{errs[name]}</span> : null);
  const T = (name: string, label: string, o: { ph?: string; help?: string; inputMode?: 'numeric' | 'text' | 'tel'; max?: number; value?: string; onChange?: (s: string) => void; readOnly?: boolean } = {}) => (
    <FigField key={name} label={label} help={o.help} error={errs[name]} placeholder={o.ph} inputMode={o.inputMode} maxLength={o.max} readOnly={o.readOnly}
      value={o.value ?? String(v[name] ?? '')} onChange={(e) => (o.onChange ? o.onChange(e.target.value) : set({ [name]: e.target.value }))} />
  );
  const G = (name: string, label: string, options: Array<[string, string]>, wide?: boolean) => (
    <div className="fig-field" role="radiogroup" aria-label={label}>
      <span className="fig-field__label">{label}</span>
      <div className="g2-seg">{options.map(([val, text], n) => (
        <button key={val} type="button" role="radio" aria-checked={v[name] === val} className={wide && n === options.length - 1 ? 'g2-seg__wide' : undefined} onClick={() => set({ [name]: val })}>{text}</button>
      ))}</div>
      {E(name)}
    </div>
  );

  const addr = (name: 'current' | 'permanent', title: string) => {
    const a = (v[name] ?? { line: '', city: '', state: '', pin: '' }) as Record<string, string>;
    const put = (patch: Record<string, string>) => set({ [name]: { ...a, ...patch } });
    return (
      <Card title={title}>
        {T(`${name}.line`, 'House, building and street', { value: a.line, onChange: (s) => put({ line: s }) })}
        {T(`${name}.city`, 'City', { value: a.city, onChange: (s) => put({ city: s }) })}
        <SelectField label="State" value={a.state ?? ''} options={STATES} onChange={(s) => put({ state: s })} />
        {E(`${name}.state`)}
        {T(`${name}.pin`, 'PIN code', { ph: '6 digits', inputMode: 'numeric', max: 6, value: a.pin, onChange: (s) => put({ pin: s.replace(/\D/g, '') }) })}
      </Card>
    );
  };

  let body: ReactNode = null;
  if (view) {
    if (k === 'personal') {
      const nat = String(v.nationality ?? '');
      body = (
        <Card>
          {T('fullName', 'Full name', { help: 'As on your Aadhaar or PAN card' })}
          <DateField label="Date of birth" value={String(v.dob ?? '')} onChange={(s) => set({ dob: s })} />
          {E('dob')}
          <div className="fig-field" role="radiogroup" aria-label="Gender">
            <span className="fig-field__label">Gender</span>
            <div className="g2-seg g1-seg--wrap">{view.options.genders.map((o) => (
              <button key={o} type="button" role="radio" aria-checked={v.gender === o} onClick={() => set({ gender: o })}>{o}</button>
            ))}</div>
          </div>
          {E('gender')}
          <SelectField label="Marital status" value={String(v.maritalStatus ?? '')} options={view.options.marital} onChange={(s) => set({ maritalStatus: s })} />
          <SelectField label="Nationality" value={nat} options={NATIONALITIES.includes(nat) || !nat ? NATIONALITIES : [nat, ...NATIONALITIES]} onChange={(s) => set({ nationality: s })} />
        </Card>
      );
    } else if (k === 'contact') {
      body = (
        <>
          <Card title="Contact">
            {T('email', 'Personal email', { readOnly: true, value: view.personalEmail ?? '', help: 'From your offer. Write to HR if it needs to change.' })}
            {T('mobile', 'Mobile number', { ph: '+91', inputMode: 'tel' })}
          </Card>
          {addr('current', 'Current address')}
          <Card title="Permanent address">
            <button type="button" role="checkbox" aria-checked={v.permanentSame !== false} className="g1-check" onClick={() => set({ permanentSame: v.permanentSame === false })}>
              <span className="g1-check__box">{v.permanentSame !== false && <FigCheckSmall />}</span>Same as my current address
            </button>
          </Card>
          {v.permanentSame === false && addr('permanent', 'Permanent address, if different')}
          {docsIn('contact').length > 0 && <Card title="Address proof">{docsIn('contact')}</Card>}
        </>
      );
    } else if (k === 'emergency') {
      body = (
        <Card title="Contact 1">
          {T('name', 'Full name', { ph: 'e.g. Anil Menon' })}
          <SelectField label="Relationship" value={String(v.relation ?? '')} options={RELATIONS} onChange={(s) => set({ relation: s })} />
          {E('relation')}
          {T('phone', 'Mobile number', { ph: '+91', inputMode: 'tel' })}
        </Card>
      );
    } else if (k === 'bank') {
      const kept = view.profile.bank?.accountLast4;
      body = (
        <>
          <Card title="Bank account">
            {T('holderName', 'Account holder name', { ph: 'As on your bank account' })}
            {T('accountNumber', 'Account number', { ph: kept ? `Saved: •••• ${kept}. Type it again to change it` : 'Enter your account number', inputMode: 'numeric' })}
            {T('accountNumberAgain', 'Re-enter account number', { ph: 'Type it again to check', inputMode: 'numeric' })}
            {T('ifsc', 'IFSC code', { ph: 'e.g. HDFC0001234', help: 'Printed on your cheque book and passbook', onChange: (s) => set({ ifsc: s.toUpperCase() }), max: 11 })}
            {docsIn('bank')}
          </Card>
          <Card title="Provident fund (PF)">
            {G('hasUan', 'Do you have a UAN from a previous job?', [['Yes', 'Yes'], ['No', 'No']])}
            {v.hasUan !== 'No' && T('uan', 'UAN (optional)', { ph: '12-digit number', inputMode: 'numeric', max: 12, help: 'If this is your first job, choose No and HR will create one for you.' })}
            {v.hasUan === 'No' && <span className="fig-field__help">HR will create one for you.</span>}
          </Card>
        </>
      );
    } else if (k === 'education') {
      const jobs = (v.jobs as Array<Record<string, string>>) ?? [];
      const putJob = (n: number, patch: Record<string, string>) => set({ jobs: jobs.map((j, m) => (m === n ? { ...j, ...patch } : j)) });
      body = (
        <>
          <Card title="Education">
            <SelectField label="Highest qualification" value={String(v.qualification ?? '')} options={view.options.qualifications} onChange={(s) => set({ qualification: s })} />
            {E('qualification')}
            {T('institution', 'College or university', { ph: 'e.g. Savitribai Phule Pune University' })}
            {T('year', 'Year of passing', { ph: 'e.g. 2020', inputMode: 'numeric', max: 4 })}
            {docsIn('education')}
          </Card>
          <Card title="Work experience">
            {G('worked', 'Have you worked before?', [['Yes', 'Yes'], ['No', 'No, this is my first job']])}
            {v.worked !== 'No' && jobs.map((j, n) => (
              <div key={n} className={n ? 'g2-job g2-job--more' : 'g2-job'}>
                {T(`jobs.${n}.company`, n ? `Company ${n + 1}` : 'Last company', { ph: 'Company name', value: j.company, onChange: (s) => putJob(n, { company: s }) })}
                {T(`jobs.${n}.role`, 'Your role', { ph: 'e.g. Admissions counsellor', value: j.role, onChange: (s) => putJob(n, { role: s }) })}
                <MonthField label="From" value={j.from ?? ''} error={errs[`jobs.${n}.from`]} onChange={(s) => putJob(n, { from: s })} />
                <MonthField label="To" value={j.to ?? ''} error={errs[`jobs.${n}.to`]} onChange={(s) => putJob(n, { to: s })} />
                {n > 0 && <button type="button" className="fig-link g2-linkbtn" onClick={() => set({ jobs: jobs.filter((_, m) => m !== n) })}>Remove this job</button>}
              </div>
            ))}
            {docsIn('work')}
            {v.worked !== 'No' && jobs.length < 5 && <button type="button" className="fig-link g2-addjob" onClick={() => set({ jobs: [...jobs, { company: '', role: '', from: '', to: '' }] })}><G2Plus />Add another job</button>}
          </Card>
        </>
      );
    } else if (k === 'ids') {
      const ids = view.profile.ids;
      body = (
        <>
          <Card title="Aadhaar card">
            {T('aadhaar', 'Aadhaar number', { ph: ids?.aadhaarLast4 ? `Saved: •••• ${ids.aadhaarLast4}` : '12-digit number', inputMode: 'numeric', max: 14 })}
            {docsIn('aadhaar')}
          </Card>
          <Card title="PAN card">
            {T('pan', 'PAN', { ph: ids?.panLast4 ? `Saved: ••••••${ids.panLast4}` : 'e.g. ABCDE1234F', onChange: (s) => set({ pan: s.toUpperCase() }), max: 10 })}
            {docsIn('pan')}
          </Card>
          <G2PrivacyNote>Only HR can see your ID documents. They’re never shown to your manager or team.</G2PrivacyNote>
        </>
      );
    } else if (k === 'photo') {
      body = <PhotoBlock view={view} onSaved={(pv) => { setView(pv); void reload(); }} />;
    }
  }

  const icon = ICON[k];
  return (
    <FigPage>
      <G3WebTop />
      <FigBackHeader title={TITLE[k]} back="/profile" backLabel="Back to employee profile" side={i === 0 || !isAppHost() ? <span className="fig-brand">Step {i + 1} of {ORDER.length}</span> : undefined} below={<G2Steps segs={segs} titles={ORDER.map((key) => TITLE[key])} onPick={(n) => { if (ORDER[n] !== k) navigate(`/profile/${ORDER[n]}`); }} />} />
      <main id="main" className="g2-sec">
        {!view && !error ? <FigLoading /> : (
          <>
            {locked
              ? <p className="fig-note g2-done-note"><FigCheckCircle className="fig-success" /><span>{view?.movedToApp ? 'You’ve joined, so your profile is in the Sowaka app now. Finish anything left there.' : 'Approved by HR. Write to HR if something needs to change.'}</span></p>
              : sec?.done && <p className="fig-note g2-done-note"><FigCheckCircle className="fig-success" /><span>You’ve finished this section. You can still change anything before you join.</span></p>}
            {icon ? <FigIntro icon={icon}>{INTRO[k]}</FigIntro> : <p className="fig-intro"><span>{INTRO[k]}</span></p>}
            {locked
              ? <fieldset disabled className="g2-locked" aria-label={`${TITLE[k]}, ${view?.movedToApp ? 'now in the app' : 'approved by HR'}`} style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: 'contents' }}>{body}</fieldset>
              : body}
            {error && <p className="fig-field__error" role="alert">{error}</p>}
          </>
        )}
      </main>
      <div className="g2-foot">
        {locked
          ? <button type="button" className="fig-btn" onClick={() => navigate(last ? '/profile' : `/profile/${ORDER[i + 1]}`)}>{last ? 'Back to employee profile' : 'Next section'}</button>
          : k === 'photo'
            ? <button type="button" className="fig-btn" onClick={() => navigate('/profile')}>Finish profile</button>
            : <button type="button" className="fig-btn" disabled={busy || !view} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>}
      </div>
    </FigPage>
  );
}

function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="g2-group">
      {title && <h2 className="fig-subtitle">{title}</h2>}
      <div className="g2-card">{children}</div>
    </section>
  );
}

function SelectField({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (s: string) => void }) {
  const id = useId();
  return (
    <FigField label={label} id={id}>
      <span className="g2-select">
        <select id={id} className={`fig-input g2-select__input${value ? '' : ' g2-select__input--empty'}`} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choose</option>
          {options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        <G2SelectChevron className="g2-select__chev" />
      </span>
    </FigField>
  );
}

function MonthField({ label, value, onChange, error }: { label: string; value: string; onChange: (s: string) => void; error?: string }) {
  const id = useId();
  return <FigField label={label} id={id} error={error}><G2MonthInput id={id} value={value} onChange={onChange} invalid={Boolean(error)} /></FigField>;
}

/** The photo for the ID card: the preview, the tips, and Take a photo / From gallery. */
function PhotoBlock({ view, onSaved }: { view: ProfileView; onSaved: (v: ProfileView) => void }) {
  const [url, setUrl] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const id = view.profile.photoFileId;
  useEffect(() => {
    if (!id) { setUrl(undefined); return undefined; }
    let live = true;
    let made: string | undefined;
    portal.file(id).then((buf) => { if (live) { made = URL.createObjectURL(new Blob([buf])); setUrl(made); } }, () => undefined);
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [id]);
  const send = async (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    setBusy(true);
    setError('');
    try { onSaved(await portal.uploadPhoto(f)); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <>
      <div className="g2-photo">
        <span className={`g2-photo__ring${url ? ' g2-photo__ring--set' : ''}`}>{url ? <img src={url} alt="Your photo" /> : <G2Person />}</span>
        <span className="fig-body fig-t2">{busy ? 'Uploading…' : url ? 'Your photo' : 'No photo yet'}</span>
      </div>
      <div className="g2-card g2-tips">
        <h2 className="fig-subtitle">For a photo that works</h2>
        <G2PhotoTip ok>Face the camera, with your whole face in view</G2PhotoTip>
        <G2PhotoTip ok>A plain, light background and good light</G2PhotoTip>
        <G2PhotoTip ok={false}>No sunglasses, caps or filters</G2PhotoTip>
      </div>
      <div className="g2-photo__btns">
        <label className="g2-photo__btn"><input type="file" accept="image/jpeg,image/png" capture="user" onChange={(e) => { void send(e.target.files); e.target.value = ''; }} disabled={busy} aria-label="Take a photo" /><G2Camera />Take a photo</label>
        <label className="g2-photo__btn"><input type="file" accept="image/jpeg,image/png" onChange={(e) => { void send(e.target.files); e.target.value = ''; }} disabled={busy} aria-label="Choose a photo from your gallery" /><G2Gallery />From gallery</label>
      </div>
      {error && <p className="fig-field__error" role="alert">{error}</p>}
    </>
  );
}

const NATIONALITIES = ['Indian', 'Other'];
const STATES = ['Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal'];

/**
 * Date of birth: typed as DD/MM/YYYY (the slashes come in as you type), or picked from the calendar
 * button; kept as YYYY-MM-DD. A visible text box, so it can be typed on a laptop and a phone alike
 * (the earlier invisible date input could only be picked, never typed).
 */
function DateField({ label, value, onChange }: { label: string; value: string; onChange: (s: string) => void }) {
  const id = useId();
  const picker = useRef<HTMLInputElement>(null);
  const toText = (v: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
  const [text, setText] = useState(() => toText(value));
  const [bad, setBad] = useState(false);
  // A date set from outside (a saved profile loading) shows in the box.
  useEffect(() => { const t = toText(value); if (t) setText(t); }, [value]);
  const today = new Date().toISOString().slice(0, 10);
  const type = (raw: string) => {
    const d = raw.replace(/\D/g, '').slice(0, 8);
    const shown = [d.slice(0, 2), d.slice(2, 4), d.slice(4, 8)].filter(Boolean).join('/');
    setText(shown);
    if (!d) { setBad(false); onChange(''); return; }
    if (d.length < 8) { setBad(false); return; }
    const iso = `${d.slice(4, 8)}-${d.slice(2, 4)}-${d.slice(0, 2)}`;
    const ok = !Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) && new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) === iso && iso >= '1930-01-01' && iso <= today;
    setBad(!ok);
    if (ok) onChange(iso);
  };
  return (
    <FigField label={label} id={id}>
      <div className="fig-date" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <input id={id} className="fig-input" style={{ flex: 1 }} type="text" inputMode="numeric" autoComplete="bday" placeholder="DD/MM/YYYY"
          value={text} onChange={(e) => type(e.target.value)} aria-invalid={bad || undefined} />
        <button type="button" className="fig-btn fig-btn--outline fig-btn--inline" aria-label="Pick from a calendar" style={{ flex: 'none', position: 'relative' }}
          onClick={() => { try { picker.current?.showPicker?.(); } catch { picker.current?.focus(); } }}>
          📅
          <input ref={picker} type="date" tabIndex={-1} aria-hidden="true" min="1930-01-01" max={today} value={value}
            onChange={(e) => { onChange(e.target.value); setText(toText(e.target.value)); setBad(false); }}
            style={{ position: 'absolute', inset: 0, opacity: 0, pointerEvents: 'none', width: '100%', height: '100%' }} />
        </button>
      </div>
      {bad && <p className="fig-field__error" role="alert">Enter a real date as DD/MM/YYYY</p>}
    </FigField>
  );
}
