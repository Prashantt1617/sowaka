// A joiner's pre-boarding profile (30 Nov, Suwi lifecycle pass): which sections of the joining form they
// have filled and which HR has approved (locked), and approving or unlocking a section. Same services as
// Onboarding › joiner › Profile (lifecycle/preboardingProfile.ts), HR only (People › Employees or admin),
// as that route requires. Suwi never returns the answers themselves (address, Aadhaar, family, bank):
// only section states and document counts. Editing answers and bank / PF details stays on the page.
import { loadJourney } from '../../services/lifecycle/engine';
import { approveProfileSection, hrProfileView, unlockProfileSection } from '../../services/lifecycle/preboardingProfile';
import { defineExecutor, propose } from '../proposals';
import { defineTools, str } from '../tools';
import { lifecycleOff, openJoiners, pickJoiner, seesDocumentsOf } from './lifecycle-common';
import { norm } from './people';

const ONBOARDING_LINK = { label: 'Open Onboarding', view: 'onboarding' };
const HR_ONLY = { data: { available: false, message: 'Only HR (an admin, or someone with People › Employees) sees a joiner\'s profile.' } };

async function profileOf(ref: unknown, rows: Awaited<ReturnType<typeof openJoiners>>) {
  const j = pickJoiner(rows.filter((x) => !x.userId), ref);
  const journey = await loadJourney(j.id);
  if (journey.kind !== 'onboarding') throw new Error('Not an onboarding journey');
  return { j, journey, view: await hrProfileView(journey, { maskIds: true }) };
}

defineTools({
  name: 'preboarding_profile',
  area: 'people',
  label: (i) => `Joining form of ${str(i.joiner) || 'a joiner'}`,
  description: 'A joiner\'s pre-boarding profile (joining form) before Day 1: each section (personal details, address, family, emergency contact, education, …) and whether they have filled it, whether HR approved (locked) it, and how many documents are attached. For "Has Tanya finished her joining form?", "Which sections are waiting for approval?". Never the answers themselves. HR only. To approve or unlock a section use prepare_preboarding_section.',
  input_schema: { type: 'object', properties: { joiner: { type: 'string' } }, required: ['joiner'] },
  api: { method: 'GET', path: '/admin/lifecycle/journeys/x/profile' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    if (!seesDocumentsOf(ctx)) return HR_ONLY;
    const { j, view } = await profileOf(i.joiner, await openJoiners(ctx));
    const sections = view.sections.map((s) => ({ key: s.key, section: s.title, filled: s.done, approved: s.approved ? `by ${s.approved.byName ?? 'HR'}` : null, documents: s.documents.length, ...(s.editedByHr ? { editedByHr: true } : {}) }));
    return {
      data: { joiner: j.name, filled: `${view.done} of ${view.total}`, sections, waitingForApproval: sections.filter((s) => s.filled && !s.approved).map((s) => s.section) },
      tables: [{ title: `${j.name}: joining form`, columns: ['Section', 'Filled', 'Approved', 'Documents'], rows: sections.map((s) => [s.section, s.filled ? 'Yes' : 'No', s.approved ?? '—', s.documents]), report: ONBOARDING_LINK }],
      links: [ONBOARDING_LINK],
    };
  },
});

defineTools({
  name: 'prepare_preboarding_section',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: ${str(i.action) || 'approve'} ${str(i.joiner) || 'a joiner'}'s joining form`,
  description: 'Prepare approving (locking) or unlocking sections of a joiner\'s joining form before Day 1. action approve: sections they have filled are locked for them (sections "all" = every filled one not yet approved); the approval that completes the form ticks HR\'s "Check the joining form". action unlock: opens a section again so they can change it. HR only. Changes nothing until HR confirms; Undo reverses it.',
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['approve', 'unlock'] },
      joiner: { type: 'string' },
      sections: { type: 'array', items: { type: 'string' }, description: 'Section names or keys, or ["all"]' },
    },
    required: ['action', 'joiner', 'sections'],
  },
  api: { method: 'POST', path: '/admin/lifecycle/journeys/x/profile/x/approve' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    if (!seesDocumentsOf(ctx)) return HR_ONLY;
    const action = str(i.action) === 'unlock' ? 'unlock' : 'approve';
    const { j, view } = await profileOf(i.joiner, await openJoiners(ctx));
    const asked = (Array.isArray(i.sections) ? i.sections : [i.sections]).map((x) => norm(x)).filter(Boolean);
    if (!asked.length) throw new Error('Say which sections (or "all")');
    const all = asked.includes('all');
    const match = (s: { key: string; title: string }) => all || asked.some((a) => a === norm(s.key) || norm(s.title).includes(a));
    const picked = view.sections.filter(match);
    const doing = action === 'approve' ? picked.filter((s) => s.done && !s.approved) : picked.filter((s) => s.approved);
    const notFilled = action === 'approve' ? picked.filter((s) => !s.done).map((s) => s.title) : [];
    if (!doing.length) return { data: { prepared: false, message: action === 'approve' ? `Nothing to approve${notFilled.length ? `: not filled yet: ${notFilled.join(', ')}` : ': already approved'}.` : 'None of those sections is approved, so nothing to unlock.' } };
    const title = `${action === 'approve' ? 'Approve' : 'Unlock'} ${doing.length === 1 ? `"${doing[0].title}"` : `${doing.length} sections`} of ${j.name}'s joining form`;
    const proposalId = await propose(ctx, {
      kind: 'lifecycle_preboarding_section', area: 'people', title,
      summary: `${doing.map((s) => s.title).join(', ')}: ${action === 'approve' ? `approved by ${ctx.user.name} and locked for ${j.name.split(' ')[0]}` : `open again for ${j.name.split(' ')[0]} to change`}.`,
      lines: [
        { text: action === 'approve' ? `Locks ${doing.map((s) => s.title).join(', ')}: ${j.name.split(' ')[0]} can no longer change ${doing.length === 1 ? 'it' : 'them'} (HR still can, on the page).` : `Unlocks ${doing.map((s) => s.title).join(', ')}.` },
        ...(notFilled.length ? [{ text: `Not filled yet, left as they are: ${notFilled.join(', ')}.`, tone: 'info' as const }] : []),
        { text: 'Undo reverses it.', tone: 'info' },
      ],
      effectiveFrom: ctx.today, undoable: true,
      payload: { hr: { userId: ctx.userId, name: ctx.user.name }, journeyId: j.id, name: j.name, action, sections: doing.map((s) => s.key) },
    });
    return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [ONBOARDING_LINK] };
  },
});

type SecPayload = { hr: { userId: string; name: string }; journeyId: string; name: string; action: 'approve' | 'unlock'; sections: string[] };
async function apply(p: SecPayload, action: 'approve' | 'unlock') {
  for (const s of p.sections) {
    const journey = await loadJourney(p.journeyId);
    if (action === 'approve') await approveProfileSection(p.hr, journey, s);
    else await unlockProfileSection(journey, s);
  }
}

defineExecutor('lifecycle_preboarding_section', {
  async run(p) {
    const x = p.payload as SecPayload;
    await apply(x, x.action);
    return { message: `${x.sections.length} section${x.sections.length === 1 ? '' : 's'} of ${x.name}'s joining form ${x.action === 'approve' ? 'approved' : 'unlocked'}.` };
  },
  async undo(p) {
    const x = p.payload as SecPayload;
    await apply(x, x.action === 'approve' ? 'unlock' : 'approve');
    return `${x.name}'s joining form sections are back as they were.`;
  },
});
