// Setup › Policies as the dashboard manages them: the list (shown or hidden,
// version, needs acknowledging), the app's order, and taking one off the app
// (hidden, which keeps it and its acknowledgements) or deleting it for good.
// Each goes through policy-document.service, as the page's own buttons do.
import { adminPolicies, deletePolicy, reorderPolicies, updatePolicy } from '../../services/policy-document.service';
import { users } from '../../config/db';
import { defineTools, dmy, listTable, str, viewLink } from '../tools';
import { defineExecutor, propose } from '../proposals';

type Policy = Awaited<ReturnType<typeof adminPolicies>>[number];
const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function pick(all: Policy[], given: unknown): Policy {
  const n = norm(given);
  const exact = all.find((p) => p.key === given || norm(p.title) === n);
  const near = all.filter((p) => norm(p.title).includes(n));
  const hit = exact ?? (n && near.length === 1 ? near[0] : undefined);
  if (!hit) throw new Error(`No policy called "${str(given, 80)}". The policies are: ${all.map((p) => p.title).join(', ') || 'none'}.`);
  return hit;
}

defineTools(
  {
    name: 'app_policies',
    area: 'settings',
    label: () => 'Policies in the app',
    description: 'The company\'s policies as Setup › Policies lists them, in the app\'s order: title, the line under it, shown in the app or hidden, needs acknowledging, version, when the text last changed and by whom, reading time. Use for "which policies are in the app", "is the leave policy shown", before prepare_policy_order or prepare_remove_policy. For what a policy says, use the policy text tools; to write a new one, draft_policy.',
    input_schema: { type: 'object', properties: {} },
    api: { method: 'GET', path: '/admin/policies' },
    async run(ctx) {
      const all = await adminPolicies(ctx.org);
      const table = listTable('Policies in the app', all, [['#', (p) => all.indexOf(p) + 1], ['Policy', (p) => p.title], ['Shown', (p) => p.active], ['Needs acknowledging', (p) => p.ackRequired], ['Version', (p) => p.version], ['Text changed', (p) => dmy(p.textUpdatedAt)]], viewLink('Policies', 'policies'));
      return {
        ...(table ? { tables: [table] } : {}),
        data: {
          policies: all.length, shown: all.filter((p) => p.active).length,
          list: all.map((p, k) => ({ position: k + 1, title: p.title, summary: p.summary || undefined, shown: p.active, needsAcknowledging: p.ackRequired, version: p.version, textChanged: p.textUpdatedAt?.slice(0, 10), by: p.updatedBy || undefined, readMinutes: p.readMinutes })),
        },
        links: [{ label: 'Open policies', view: 'organisation' }],
      };
    },
  },
  {
    name: 'prepare_policy_order',
    area: 'settings',
    acts: true,
    label: () => 'Prepared: policy order',
    description: 'Prepare a new order for the policies in the app (Actions › View Policies), as Setup › Policies\' drag does: order = policy titles top first. Titles not given keep their order after the ones given. Changes nothing until HR confirms; Undo puts the old order back.',
    input_schema: { type: 'object', properties: { order: { type: 'array', items: { type: 'string' }, description: 'Policy titles, top first' } }, required: ['order'] },
    api: { method: 'PUT', path: '/admin/policies/order' },
    async run(ctx, i) {
      const all = await adminPolicies(ctx.org);
      const given = Array.isArray(i.order) ? i.order : [];
      if (!given.length) throw new Error('Give the policy titles in the order you want, top first');
      const first = given.map((g) => pick(all, g));
      if (new Set(first.map((p) => p.key)).size !== first.length) throw new Error('A policy is named twice');
      const next = [...first, ...all.filter((p) => !first.some((f) => f.key === p.key))];
      const before = all.map((p) => p.key);
      if (next.every((p, k) => p.key === before[k])) return { data: { prepared: false, message: 'The policies are already in that order.' } };
      const proposalId = await propose(ctx, {
        kind: 'settings.policy_order', area: 'settings', title: 'Reorder the policies in the app',
        summary: `New order: ${next.map((p) => p.title).join(', ')}.`,
        lines: [
          { text: `Now: ${all.map((p, k) => `${k + 1}. ${p.title}`).join('  ')}` },
          { text: `After: ${next.map((p, k) => `${k + 1}. ${p.title}`).join('  ')}` },
          { text: 'Only the order changes; nobody is asked to acknowledge anything again.', tone: 'info' },
          { text: 'Undo puts the old order back.', tone: 'info' },
        ],
        undoable: true,
        payload: { keys: next.map((p) => p.key), before },
      });
      return { data: { prepared: true, order: next.map((p) => p.title), note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open policies', view: 'organisation' }] };
    },
  },
  {
    name: 'prepare_remove_policy',
    area: 'settings',
    acts: true,
    label: (i) => `Prepared: ${i.delete ? 'delete' : 'hide'} policy ${i.policy ?? ''}`,
    description: 'Prepare taking a policy off the app, as Setup › Policies does. By default it is HIDDEN (shown in the app: off): the policy and everyone\'s acknowledgements stay, and Undo shows it again. Use show=true to show a hidden one again. delete=true deletes it for good (HR types its title to confirm; no Undo; acknowledgements of it are no longer listed): only when HR says delete. Changes nothing until HR confirms.',
    input_schema: { type: 'object', properties: { policy: { type: 'string', description: 'Policy title' }, delete: { type: 'boolean' }, show: { type: 'boolean' } }, required: ['policy'] },
    api: { method: 'PATCH', path: '/admin/policies/x' },
    async run(ctx, i) {
      const all = await adminPolicies(ctx.org);
      const p = pick(all, i.policy);
      if (i.delete === true) {
        const proposalId = await propose(ctx, {
          kind: 'settings.policy_delete', area: 'settings', title: `Delete the policy "${p.title}"`,
          summary: `"${p.title}" (version ${p.version}) is deleted for good and leaves the app.`,
          lines: [
            { text: `Delete "${p.title}"${p.active ? ', now shown in the app' : ', already hidden'}.`, tone: 'warn' },
            { text: 'This cannot be undone. Hiding it instead keeps the text and who acknowledged it.', tone: 'warn', why: 'A hidden policy leaves the app\'s list but stays on Setup › Policies, so it can be shown again as it was.' },
          ],
          undoable: false, typeToConfirm: p.title,
          payload: { key: p.key, title: p.title },
        });
        return { data: { prepared: true, deleting: p.title, note: `Nothing changes until HR types "${p.title}" and confirms. Suggest hiding instead if they may want it back.` }, proposalId };
      }
      const show = i.show === true;
      if (p.active === show) return { data: { prepared: false, message: `"${p.title}" is already ${show ? 'shown' : 'hidden'} in the app.` } };
      const proposalId = await propose(ctx, {
        kind: 'settings.policy_shown', area: 'settings', title: `${show ? 'Show' : 'Hide'} the policy "${p.title}"`,
        summary: show ? `"${p.title}" appears in the app again under Actions › View Policies.` : `"${p.title}" leaves the app's policy list; it stays on Setup › Policies.`,
        lines: [
          { text: show ? `Shown again in the app, at position ${all.findIndex((x) => x.key === p.key) + 1}.` : 'Hidden from the app. The text, its version and everyone\'s acknowledgements stay.' },
          { text: `Undo ${show ? 'hides' : 'shows'} it again.`, tone: 'info' },
        ],
        undoable: true,
        payload: { key: p.key, title: p.title, active: show },
      });
      return { data: { prepared: true, policy: p.title, shown: show, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open policies', view: 'organisation' }] };
    },
  },
);

// The executors run as the person who confirmed; `by` is what Setup › Policies records, their name.
async function whoBy(userId: string, org: string) {
  const u = await users().findOne({ userId, org }, { projection: { _id: 0, name: 1, email: 1 } });
  return u?.name || u?.email || userId;
}

defineExecutor('settings.policy_order', {
  async run(p) {
    await reorderPolicies(p.org, p.payload.keys, await whoBy(p.userId, p.org));
    return { message: 'The policies are in the new order.' };
  },
  async undo(p) {
    const now = (await adminPolicies(p.org)).map((x) => x.key);
    const before = (p.payload.before as string[]).filter((k) => now.includes(k));
    await reorderPolicies(p.org, [...before, ...now.filter((k) => !before.includes(k))], await whoBy(p.userId, p.org));
    return 'The policies are back in their old order.';
  },
});

defineExecutor('settings.policy_shown', {
  async run(p) {
    await updatePolicy(p.org, p.payload.key as string, { active: p.payload.active }, await whoBy(p.userId, p.org));
    return { message: `"${p.payload.title}" is ${p.payload.active ? 'shown in' : 'hidden from'} the app.` };
  },
  async undo(p) {
    await updatePolicy(p.org, p.payload.key as string, { active: !p.payload.active }, await whoBy(p.userId, p.org));
    return `"${p.payload.title}" is ${p.payload.active ? 'hidden from' : 'shown in'} the app again.`;
  },
});

defineExecutor('settings.policy_delete', {
  async run(p) {
    await deletePolicy(p.org, p.payload.key as string);
    return { message: `Deleted the policy "${p.payload.title}".` };
  },
});
