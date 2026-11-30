// A joiner's setup on the Onboarding board (30 Nov, Suwi lifecycle pass): their reporting manager and
// buddy (the panel's Day 1 / Week 1 setup), and which onboarding template joiners follow (Templates ›
// Edit joiners). Same services as those dashboard actions (lifecycle/board.ts updateJourneyByHr,
// moveJourneysToTemplate), as the HR person. Pay is never touched: salary setup before joining is on the page.
import { journeys } from '../../config/db';
import { moveJourneysToTemplate, updateJourneyByHr } from '../../services/lifecycle/board';
import { listTemplates } from '../../services/lifecycle/templates';
import { defineExecutor, propose } from '../proposals';
import { defineTools, str } from '../tools';
import { dayText, lifecycleOff, namesOf, openJoiners, pickJoiner, plural } from './lifecycle-common';
import { findPerson, norm, roster } from './people';

const ONBOARDING_LINK = { label: 'Open Onboarding', view: 'onboarding' };

defineTools({
  name: 'prepare_journey_setup',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: setup for ${str(i.joiner) || 'a joiner'}`,
  description: 'Prepare changing a joiner\'s reporting MANAGER or BUDDY on their onboarding (employee lifecycle, before or after joining), e.g. "Make Arjun Tanya\'s buddy", "Kabir will report to Meera instead". manager: name; buddy: name, or "none" to remove. The manager\'s onboarding steps move to the new manager and the Day-1 pass names them. For someone already on the roll, a manager change on their record is prepare_change_manager. Changes nothing until HR confirms; Undo puts the old ones back.',
  input_schema: {
    type: 'object',
    properties: { joiner: { type: 'string' }, manager: { type: 'string' }, buddy: { type: 'string', description: 'Name, or "none" to remove the buddy' } },
    required: ['joiner'],
  },
  api: { method: 'PUT', path: '/admin/lifecycle/journeys/x' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    if (!str(i.manager) && !str(i.buddy)) throw new Error('Say what to change: manager or buddy');
    const j = pickJoiner(await openJoiners(ctx), i.joiner);
    const all = await roster(ctx);
    const nameOf = (id?: string) => (id ? all.find((p) => p.userId === id)?.name ?? '—' : 'none');
    const cur = await journeys().findOne({ id: j.id }, { projection: { _id: 0, managerUserId: 1, buddyUserId: 1 } });
    const body: Record<string, unknown> = {};
    const rows: { name: string; current: string; next: string }[] = [];
    if (str(i.manager)) {
      const m = await findPerson(ctx, i.manager, all);
      if (m.userId === j.userId) throw new Error('A joiner cannot be their own manager');
      if (m.userId !== cur?.managerUserId) { body.managerUserId = m.userId; rows.push({ name: 'Reporting manager', current: nameOf(cur?.managerUserId), next: m.name }); }
    }
    if (str(i.buddy)) {
      if (/^(none|no one|nobody|remove)$/i.test(str(i.buddy))) { if (cur?.buddyUserId) { body.buddyUserId = null; rows.push({ name: 'Buddy', current: nameOf(cur.buddyUserId), next: 'none' }); } }
      else {
        const b = await findPerson(ctx, i.buddy, all);
        if (b.userId === j.userId) throw new Error('A joiner cannot be their own buddy');
        if (b.userId !== cur?.buddyUserId) { body.buddyUserId = b.userId; rows.push({ name: 'Buddy', current: nameOf(cur?.buddyUserId), next: b.name }); }
      }
    }
    if (!rows.length) return { data: { prepared: false, message: 'Nothing would change: that is already their setup.' } };
    const title = `${j.name}'s onboarding: ${rows.map((r) => `${r.name.toLowerCase()} ${r.next}`).join(', ')}`;
    const proposalId = await propose(ctx, {
      kind: 'lifecycle_journey_setup', area: 'people', title,
      summary: rows.map((r) => `${r.name}: ${r.current} → ${r.next}`).join('; ') + '.',
      lines: [
        ...(body.managerUserId ? [{ text: `The manager's onboarding steps for ${j.name.split(' ')[0]} (Day-1 setup, 1:1s, reviews) move to ${rows.find((r) => r.name === 'Reporting manager')!.next}; the Day-1 pass and meetings name them.` }] : []),
        ...(body.buddyUserId ? [{ text: `${rows.find((r) => r.name === 'Buddy')!.next} becomes ${j.name.split(' ')[0]}'s buddy; "Assign a buddy" is ticked.` }] : []),
        ...(body.buddyUserId === null ? [{ text: `${j.name.split(' ')[0]} has no buddy.` }] : []),
        ...(j.userId && body.managerUserId ? [{ text: 'This is the onboarding\'s manager. Their reporting manager on the roll is changed with prepare_change_manager.', tone: 'info' as const }] : []),
        { text: 'Undo puts the previous ones back.', tone: 'info' },
      ],
      effectiveFrom: ctx.today, undoable: true,
      preview: { field: 'Onboarding', rows, skipped: [] },
      payload: { org: ctx.org, journeyId: j.id, name: j.name, body, before: { ...(body.managerUserId ? { managerUserId: cur?.managerUserId ?? null } : {}), ...('buddyUserId' in body ? { buddyUserId: cur?.buddyUserId ?? null } : {}) } },
    });
    return { data: { prepared: true, title, changes: rows, note: 'Nothing changes until HR confirms.' }, proposalId, links: [ONBOARDING_LINK] };
  },
});

defineExecutor('lifecycle_journey_setup', {
  async run(p) {
    const { org, journeyId, name, body } = p.payload as { org: string; journeyId: string; name: string; body: Record<string, unknown> };
    await updateJourneyByHr(org, journeyId, body);
    return { message: `${name}'s onboarding setup is updated.` };
  },
  async undo(p) {
    const { org, journeyId, name, before } = p.payload as { org: string; journeyId: string; name: string; before: Record<string, string | null> };
    const back = Object.fromEntries(Object.entries(before).filter(([k, v]) => v !== null || k === 'buddyUserId'));
    if (!Object.keys(back).length) throw new Error('There was no earlier manager to put back');
    await updateJourneyByHr(org, journeyId, back);
    return `${name}'s onboarding setup is back as it was.`;
  },
});

// ─── prepare_move_journeys ──────────────────────────────────────────────────

defineTools({
  name: 'prepare_move_journeys',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: move joiners to ${str(i.template) || 'a template'}`,
  description: 'Prepare MOVING one or many joiners onto another ONBOARDING TEMPLATE (Templates › Edit joiners), e.g. "Put the three sales joiners on the Sales onboarding". A joiner whose offer is still a draft takes the new template\'s steps afresh; one further along keeps what is done and gets the new template\'s steps from where they are (steps the new template lacks are cancelled). joiners: names; template: the onboarding template\'s name. Changes nothing until HR confirms. No Undo (move them back if needed).',
  input_schema: { type: 'object', properties: { joiners: { type: 'array', items: { type: 'string' } }, template: { type: 'string' } }, required: ['joiners', 'template'] },
  api: { method: 'POST', path: '/admin/lifecycle/templates/x/journeys' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    const templates = (await listTemplates(ctx.org, 'onboarding')) as { id: string; name: string; active?: boolean }[];
    const t = templates.find((x) => norm(x.name) === norm(i.template)) ?? (() => {
      const hits = templates.filter((x) => norm(x.name).includes(norm(i.template)));
      if (hits.length === 1) return hits[0];
      throw new Error(hits.length ? `More than one template matches: ${hits.map((x) => x.name).join(', ')}` : `No onboarding template "${str(i.template)}". Templates: ${templates.map((x) => x.name).join(', ')}`);
    })();
    const open = await openJoiners(ctx);
    const chosen = namesOf(i.joiners).map((n) => pickJoiner(open, n));
    if (!chosen.length) throw new Error('Say which joiners');
    const on = new Map((await journeys().find({ id: { $in: chosen.map((c) => c.id) } }, { projection: { _id: 0, id: 1, templateId: 1 } }).toArray()).map((r) => [r.id, r.templateId]));
    const moving = chosen.filter((c) => on.get(c.id) !== t.id);
    if (!moving.length) return { data: { prepared: false, message: `${chosen.length === 1 ? 'They are' : 'All of them are'} already on ${t.name}.` } };
    const drafts = moving.filter((c) => String(c.status) === 'draft');
    const running = moving.filter((c) => String(c.status) !== 'draft');
    const title = `Move ${moving.length === 1 ? moving[0].name : plural(moving.length, 'joiner')} to the ${t.name} onboarding`;
    const proposalId = await propose(ctx, {
      kind: 'lifecycle_move_journeys', area: 'people', title,
      summary: `${moving.map((m) => `${m.name}${m.tj ? ` (joining ${dayText(m.tj)})` : ''}`).join(', ')} follow ${t.name} from now.`,
      lines: [
        ...(drafts.length ? [{ text: `Offer still a draft (${drafts.map((d) => d.name).join(', ')}): their steps are made again from ${t.name}, with its probation length.` }] : []),
        ...(running.length ? [{ text: `Further along (${running.map((d) => d.name).join(', ')}): what is done stays done; ${t.name}'s steps are added from where they are, and open steps ${t.name} does not have are cancelled.`, tone: 'warn' as const }] : []),
        ...(chosen.length > moving.length ? [{ text: `Already on ${t.name}: ${chosen.filter((c) => !moving.includes(c)).map((c) => c.name).join(', ')}.`, tone: 'info' as const }] : []),
        { text: 'No Undo from Suwi: move them back to their old template if needed.', tone: 'warn' },
      ],
      effectiveFrom: ctx.today, undoable: false,
      payload: { org: ctx.org, templateId: t.id, templateName: t.name, journeyIds: moving.map((m) => m.id) },
    });
    return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [ONBOARDING_LINK] };
  },
});

defineExecutor('lifecycle_move_journeys', {
  async run(p) {
    const { org, templateId, templateName, journeyIds } = p.payload as { org: string; templateId: string; templateName: string; journeyIds: string[] };
    const r = await moveJourneysToTemplate(org, templateId, { journeyIds });
    const cancelled = r.moved.reduce((s, m) => s + (m.cancelled?.length ?? 0), 0);
    return { message: `${plural(r.moved.length, 'joiner')} moved to ${templateName}.${cancelled ? ` ${plural(cancelled, 'open step')} the new template does not have ${cancelled === 1 ? 'was' : 'were'} cancelled.` : ''}` };
  },
});
