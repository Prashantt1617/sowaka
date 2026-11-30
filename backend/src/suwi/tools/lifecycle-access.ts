// Lifecycle odds and ends (30 Nov, Suwi lifecycle pass): the letters list (Documents page), a joiner's
// app account before Day 1 ("Generate app access"), whether a leaver's app shows the Off-boarding page,
// and the company's exit rules (read only). Each uses the same service as its dashboard route, as the
// HR person. Letter values are never returned (an offer or appointment letter carries pay); generating
// app access is refused while a salary template is waiting to be applied to the new account, since that
// moves pay and stays on the Onboarding page.
import { exitSettings } from '../../services/exit.service';
import { grantAppAccess } from '../../services/lifecycle/joinerBasics';
import { loadJourney } from '../../services/lifecycle/engine';
import { listLetters } from '../../services/lifecycle/letters';
import { setAppPage } from '../../services/lifecycle/offboarding';
import { defineExecutor, propose } from '../proposals';
import { defineTools, str, viewLink } from '../tools';
import { dayText, hrActorOf, lifecycleOff, openJoiners, pickJoiner } from './lifecycle-common';
import { leavers, pickLeaver } from './lifecycle-offboarding';
import { findPerson } from './people';

const ONBOARDING_LINK = { label: 'Open Onboarding', view: 'onboarding' };
const OFFBOARDING_LINK = { label: 'Open Offboarding', view: 'offboarding' };
const KIND_LABEL: Record<string, string> = { offer: 'Offer letter', appointment: 'Appointment letter', nda: 'NDA', confirmation: 'Confirmation letter', extension: 'Probation extension', relieving: 'Relieving letter' };
const STATE_LABEL: Record<string, string> = { draft: 'Draft', ready: 'Ready (PDF made)', sent: 'Sent', opened: 'Opened', signed: 'Signed' };
const PAY_LETTERS = new Set(['offer', 'appointment']);

// ─── lifecycle_letters ──────────────────────────────────────────────────────

defineTools({
  name: 'lifecycle_letters',
  area: 'people',
  label: (i) => `Letters${str(i.person) ? ` for ${str(i.person)}` : ''}`,
  description: 'The letters on Employee lifecycle › Documents (offer, appointment, NDA, confirmation, probation extension, relieving): each one\'s person, kind, reference number, state (draft, ready, sent, opened, signed), fields still missing and when it was emailed. For "Has Tanya signed her appointment letter?", "Which letters are still drafts?". person filters to one joiner or employee; kind and state filter too. Never shows the letter\'s values (pay). To make or send a letter use draft_letter or the Documents page.',
  input_schema: {
    type: 'object',
    properties: {
      person: { type: 'string', description: 'A joiner\'s or employee\'s name' },
      kind: { type: 'string', enum: Object.keys(KIND_LABEL) },
      state: { type: 'string', enum: Object.keys(STATE_LABEL) },
    },
  },
  api: { method: 'GET', path: '/admin/lifecycle/letters' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    const q: Record<string, unknown> = {};
    if (str(i.kind)) q.kind = str(i.kind);
    let who: string | null = null;
    if (str(i.person)) {
      const joiner = (await openJoiners(ctx)).find((j) => j.name.toLowerCase().includes(str(i.person).toLowerCase()));
      if (joiner && !joiner.userId) { q.journeyId = joiner.id; who = joiner.name; }
      else { const p = await findPerson(ctx, i.person); q.userId = p.userId; who = p.name; }
    }
    const seesPay = hrActorOf(ctx).seesPay;
    const journeysById = new Map((await openJoiners(ctx)).map((j) => [j.id, j.name]));
    const rows = (await listLetters(ctx.org, q))
      .filter((l) => seesPay || !PAY_LETTERS.has(l.kind))
      .filter((l) => !str(i.state) || l.state === str(i.state))
      .map((l) => ({
        person: who ?? (l.journeyId ? journeysById.get(l.journeyId) : undefined) ?? l.values?.name ?? l.values?.employeeName ?? '—',
        kind: KIND_LABEL[l.kind] ?? l.kind, refNo: l.refNo, state: STATE_LABEL[l.state] ?? l.state, missing: l.missing,
        made: l.createdAt.toISOString().slice(0, 10), emailed: l.email?.sentAt ? l.email.sentAt.toISOString().slice(0, 10) : null,
        ...(l.signature ? { signed: l.signature.signedAt.toISOString().slice(0, 10) } : {}), ...(l.outdatedAt ? { outdated: true } : {}),
      }));
    return {
      data: { count: rows.length, letters: rows.slice(0, 80), ...(rows.length > 80 ? { more: rows.length - 80 } : {}), ...(!seesPay ? { note: 'Offer and appointment letters are left out: they need access to pay.' } : {}) },
      tables: rows.length ? [{ title: who ? `${who}: letters` : 'Letters', columns: ['Person', 'Letter', 'Ref', 'State', 'Emailed'], rows: rows.slice(0, 200).map((r) => [r.person, r.kind, r.refNo, `${r.state}${r.missing.length ? ` (missing ${r.missing.length})` : ''}`, dayText(r.emailed)]), report: viewLink('Documents', 'lifecycle_documents') }] : undefined,
      links: [{ label: 'Open Documents', view: 'lifecycle_documents' }],
    };
  },
});

// ─── prepare_joiner_app_access ──────────────────────────────────────────────

defineTools({
  name: 'prepare_joiner_app_access',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: app access for ${str(i.joiner) || 'a joiner'}`,
  description: 'Prepare "Generate app access" for a joiner BEFORE their joining day (employee lifecycle): their Sowaka app account is made with their work email (and employee ID), so they can sign in early, and they are emailed the download links. Only once the offer is accepted, and only for someone who may edit employees. workEmail is required (ask if not given). The account counts towards the company\'s account limit. Changes nothing until HR confirms.',
  input_schema: {
    type: 'object',
    properties: {
      joiner: { type: 'string', description: 'Joiner\'s name or journey id' },
      workEmail: { type: 'string' },
      employeeId: { type: 'string' },
    },
    required: ['joiner', 'workEmail'],
  },
  api: { method: 'POST', path: '/admin/lifecycle/journeys/x/app-access' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    const row = pickJoiner((await openJoiners(ctx)).filter((j) => !j.userId), i.joiner);
    const j = await loadJourney(row.id);
    if (j.appAccess?.userId) return { data: { prepared: false, message: `${row.name} already has app access (made ${new Date(j.appAccess.createdAt).toISOString().slice(0, 10)}${j.appAccess.byName ? ` by ${j.appAccess.byName}` : ''}).` }, links: [ONBOARDING_LINK] };
    if (!['accepted', 'finalised', 'active', 'docs_approved'].includes(String(j.status))) return { data: { prepared: false, message: `App access opens once ${row.name.split(' ')[0]} has accepted the offer (it is ${String(j.status).replace(/_/g, ' ')}).` }, links: [ONBOARDING_LINK] };
    if (j.pendingSetup?.salary) return { data: { prepared: false, message: `A salary template is waiting to be applied to ${row.name.split(' ')[0]}'s account when it is made. That sets pay, so generate app access on Onboarding › ${row.name.split(' ')[0]} › Profile instead.` }, links: [ONBOARDING_LINK] };
    const workEmail = str(i.workEmail, 120).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(workEmail)) throw new Error('Give a valid work email');
    const employeeId = str(i.employeeId, 40);
    const to = j.candidate?.personalEmail || workEmail;
    const pending = [j.pendingSetup?.shift && `shift template ${j.pendingSetup.shift.name}`, j.pendingSetup?.kpi && `KPI template ${j.pendingSetup.kpi.name}`].filter(Boolean);
    const title = `Give ${row.name} app access before joining`;
    const proposalId = await propose(ctx, {
      kind: 'lifecycle_joiner_app_access', area: 'people', title,
      summary: `${row.name}'s Sowaka app account is made now with ${workEmail}${employeeId ? ` (employee ID ${employeeId})` : ''}, before their joining day ${dayText(row.tj)}.`,
      lines: [
        { text: `Saves the work email${employeeId ? ' and employee ID' : ''} on their Basic details and makes the app account: they can sign in with ${workEmail}.` },
        { text: `Emails the app download links to ${to}${to !== workEmail ? `, copied to ${workEmail}` : ''}.`, tone: 'info' },
        ...(pending.length ? [{ text: `Applies the Week 1 setup chosen earlier: ${pending.join(' and ')}.`, tone: 'info' as const }] : []),
        { text: 'The account counts towards the company\'s account limit.', tone: 'info' },
        { text: 'No Undo from Suwi: the account and the email stay.', tone: 'warn' },
      ],
      effectiveFrom: ctx.today, undoable: false,
      payload: { hr: { userId: ctx.userId, name: ctx.user.name }, journeyId: row.id, name: row.name, workEmail, employeeId },
    });
    return { data: { prepared: true, title, note: 'Nothing happens until HR confirms.' }, proposalId, links: [ONBOARDING_LINK] };
  },
});

defineExecutor('lifecycle_joiner_app_access', {
  async run(p) {
    const { hr, journeyId, name, workEmail, employeeId } = p.payload as { hr: { userId: string; name: string }; journeyId: string; name: string; workEmail: string; employeeId: string };
    const j = await loadJourney(journeyId);
    if (j.pendingSetup?.salary) throw new Error('A salary template is now waiting on this joiner: generate app access on the Onboarding page');
    await grantAppAccess(hr, j, { workEmail, ...(employeeId ? { employeeId } : {}) });
    return { message: `${name} has app access: they can sign in with ${workEmail}. The download links were emailed.` };
  },
});

// ─── prepare_leaver_app_page ────────────────────────────────────────────────

defineTools({
  name: 'prepare_leaver_app_page',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: ${i.show === false ? 'hide' : 'show'} the Off-boarding page for ${str(i.person) || 'a leaver'}`,
  description: 'Prepare showing (show true) or hiding (show false) the Off-boarding page in a leaver\'s app (employee lifecycle): the page with their last day, handover uploads and exit interview. Showing it tells them their last day is set. Usually off for a termination or absconding. Changes nothing until HR confirms; Undo sets it back.',
  input_schema: { type: 'object', properties: { person: { type: 'string' }, show: { type: 'boolean' } }, required: ['person', 'show'] },
  api: { method: 'POST', path: '/admin/lifecycle/offboarding/x/app-page' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    const { people } = await leavers(ctx);
    const person = pickLeaver(people, i.person);
    if (!person.exit?.offboarding) return { data: { prepared: false, message: `${person.name} has no offboarding journey yet (accept their resignation or start an exit first).` }, links: [OFFBOARDING_LINK] };
    const show = i.show !== false;
    const now = person.exit.offboarding.showAppPage === true;
    if (now === show) return { data: { prepared: false, message: `${person.name}'s app ${show ? 'already shows' : 'already does not show'} the Off-boarding page.` } };
    const first = person.name.split(' ')[0];
    const title = `${show ? 'Show' : 'Hide'} the Off-boarding page in ${person.name}'s app`;
    const proposalId = await propose(ctx, {
      kind: 'lifecycle_leaver_app_page', area: 'people', title,
      summary: show ? `${first} sees their last working day (${dayText(person.exit.lastWorkingDay)}), the handover and the exit interview in the app.` : `${first}'s app stops showing the Off-boarding page.`,
      lines: [
        show
          ? { text: `${first} ${person.exit.accessEndedAt ? '' : 'gets a notification "Your last day is set" and '}sees the Off-boarding page; the "Off-boarding page" step is ticked.` }
          : { text: `The page is hidden; handover uploads and the exit interview are then done by HR on the dashboard.` },
        { text: 'Undo sets it back.', tone: 'info' },
      ],
      effectiveFrom: ctx.today, undoable: true,
      payload: { hrUserId: ctx.userId, userId: person.userId, name: person.name, show },
    });
    return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [OFFBOARDING_LINK] };
  },
});

defineExecutor('lifecycle_leaver_app_page', {
  async run(p) {
    const { hrUserId, userId, name, show } = p.payload as { hrUserId: string; userId: string; name: string; show: boolean };
    await setAppPage(hrUserId, userId, { showAppPage: show });
    return { message: `${name}'s app ${show ? 'now shows' : 'no longer shows'} the Off-boarding page.` };
  },
  async undo(p) {
    const { hrUserId, userId, name, show } = p.payload as { hrUserId: string; userId: string; name: string; show: boolean };
    await setAppPage(hrUserId, userId, { showAppPage: !show });
    return `${name}'s Off-boarding page is ${show ? 'hidden' : 'shown'} again.`;
  },
});

// ─── exit_settings (read) ───────────────────────────────────────────────────

defineTools({
  name: 'exit_settings',
  area: 'people',
  label: () => 'Exit settings',
  description: 'The company\'s exit rules (Setup › Exit settings), per kind of exit (resigned, terminated, absconded, retired, other): when app access ends, how the last month is paid and settled, and the default notice period, with which rules are the company\'s own and which are Sowaka\'s defaults. For "What happens to access when someone is terminated?", "What is our notice period?". Dashboard admins only. Read only: changing these rules affects pay and settlement, so it is done on the Exit settings page.',
  input_schema: { type: 'object', properties: {} },
  api: { method: 'GET', path: '/admin/exit-settings' },
  async run(ctx) {
    if (ctx.user.dashboardAdmin !== true) throw new Error('Only a dashboard admin can see the exit settings');
    const s = await exitSettings(ctx.userId);
    return {
      data: { kinds: s.kinds.map((k) => ({ kind: k.kind, rules: k.rules, companyOwn: !k.isDefault })), defaultNoticeDays: s.noticeDays, notice: s.notice },
      links: [{ label: 'Open Exit settings', view: 'exitsettings' }],
    };
  },
});
