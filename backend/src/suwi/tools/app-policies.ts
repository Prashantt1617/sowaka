// The policies employees read in the app (Organisation › Policies; Playbook: policies-list,
// policy-reorder-delete), through the page's own service (policy-document.service):
//  - app_policies: the list in the app's order, shown or hidden, its version and whether employees acknowledge.
//  - prepare_policy_change: hide or show one, move one to a position (reorderPolicies), or delete one
//    (deletePolicy). Hide/show and moving undo exactly; a deleted policy comes back with the same name and
//    text but as a new policy (employees acknowledge it again), and the card says so.
import { adminPolicies, createPolicy, deletePolicy, reorderPolicies, updatePolicy } from '../../services/policy-document.service';
import { defineTools, num, str, SuwiContext } from '../tools';
import { defineExecutor, propose } from '../proposals';
import { norm } from './people';

type Action = 'hide' | 'show' | 'move' | 'delete';
const ACTIONS: Action[] = ['hide', 'show', 'move', 'delete'];
const byName = (ctx: SuwiContext) => ctx.user.name || ctx.user.email || ctx.userId;

defineTools(
  {
    name: 'app_policies',
    area: 'settings',
    label: () => 'Policies in the app',
    description: "The policies employees read in the app (Organisation › Policies), in the app's order: name, the line under it, shown or hidden, version and when its text last changed, whether employees must acknowledge it, and reading time. Not the text itself (draft_policy writes new text). To hide, show, move or delete one use prepare_policy_change.",
    input_schema: { type: 'object', properties: {} },
    api: { method: 'GET', path: '/admin/policies' },
    async run(ctx) {
      const list = await adminPolicies(ctx.org);
      return {
        data: { count: list.length, shown: list.filter((p) => p.active).length, policies: list.map((p, n) => ({ position: n + 1, name: p.title, summary: p.summary, shown: p.active, version: p.version, textUpdated: p.textUpdatedAt.slice(0, 10), acknowledge: p.ackRequired, readMinutes: p.readMinutes })) },
        tables: list.length ? [{ title: 'Policies in the app', columns: ['#', 'Policy', 'Shown', 'Version', 'Text updated', 'Acknowledge'], rows: list.map((p, n) => [n + 1, p.title, p.active ? 'yes' : 'hidden', p.version, p.textUpdatedAt.slice(0, 10), p.ackRequired ? 'yes' : 'no']) }] : undefined,
        links: [{ label: 'Open policies', view: 'policies' }],
      };
    },
  },
  {
    name: 'prepare_policy_change',
    area: 'settings',
    acts: true,
    label: (i) => `Prepared: ${i.action ?? 'change'} the ${i.policy ?? ''} policy`,
    description: "Prepare ONE change to the policies employees read in the app (Organisation › Policies): action hide (it leaves the app, nothing is lost), show, move (to position, 1 = first), or delete (gone for good: Undo brings it back as a new policy that employees acknowledge again, so hide is usually better). Name the policy as app_policies lists it. Changes nothing until HR confirms.",
    input_schema: { type: 'object', properties: { action: { type: 'string', enum: ACTIONS }, policy: { type: 'string' }, position: { type: 'number', description: 'move: the new place, 1 = first' } }, required: ['action', 'policy'] },
    api: { method: 'PUT', path: '/admin/policies/order' },
    async run(ctx, i) {
      const action = str(i.action) as Action;
      if (!ACTIONS.includes(action)) throw new Error(`action is one of ${ACTIONS.join(', ')}`);
      const list = await adminPolicies(ctx.org);
      const n = norm(i.policy);
      if (!n) throw new Error('Say which policy');
      const p = list.find((x) => norm(x.title) === n || x.key === str(i.policy)) ?? (list.filter((x) => norm(x.title).includes(n)).length === 1 ? list.find((x) => norm(x.title).includes(n)) : undefined);
      if (!p) throw new Error(`No policy called "${str(i.policy)}". The policies are: ${list.map((x) => x.title).join(', ') || 'none'}`);
      const at = list.findIndex((x) => x.key === p.key);
      const order = list.map((x) => x.key);
      let lines: { text: string; tone?: 'info' | 'warn' }[] = [];
      let title = '';
      let undoable = true;
      let payload: Record<string, unknown> = { action, key: p.key, name: p.title };
      if (action === 'hide' || action === 'show') {
        if (p.active === (action === 'show')) return { data: { nothingToDo: true, message: `"${p.title}" is already ${p.active ? 'shown' : 'hidden'} in the app.` } };
        title = `${action === 'hide' ? 'Hide' : 'Show'} the ${p.title} policy in the app`;
        lines = [
          { text: action === 'hide' ? `"${p.title}" leaves the app's Policies list. Its text, version and acknowledgements are kept.` : `"${p.title}" is back on the app's Policies list (version ${p.version}).` },
          { text: `Undo ${action === 'hide' ? 'shows' : 'hides'} it again.`, tone: 'info' },
        ];
      } else if (action === 'move') {
        const to = Math.round(num(i.position, NaN, 1, list.length));
        if (!Number.isFinite(to)) throw new Error(`Give the new position, 1 to ${list.length}`);
        if (to === at + 1) return { data: { nothingToDo: true, message: `"${p.title}" is already number ${to}.` } };
        const next = order.filter((k) => k !== p.key);
        next.splice(to - 1, 0, p.key);
        title = `Move the ${p.title} policy to number ${to}`;
        lines = [
          { text: `"${p.title}" moves from number ${at + 1} to number ${to} in the app's Policies list.` },
          { text: `New order: ${next.map((k) => list.find((x) => x.key === k)!.title).join(', ')}.`, tone: 'info' },
          { text: 'Undo puts the old order back.', tone: 'info' },
        ];
        payload = { ...payload, before: order, after: next };
      } else {
        title = `Delete the ${p.title} policy`;
        lines = [
          { text: `"${p.title}" (version ${p.version}) is deleted: it leaves the app and the dashboard.` },
          { text: 'Hiding it instead keeps its text and acknowledgements.', tone: 'warn' },
          { text: 'Undo adds a policy back with the same name, line and text, but as a new policy: employees acknowledge it again.', tone: 'warn' },
        ];
        payload = { ...payload, before: { title: p.title, summary: p.summary, body: p.body, active: p.active, ackRequired: p.ackRequired } };
        undoable = true;
      }
      const proposalId = await propose(ctx, {
        kind: 'policy_change', area: 'settings', title, summary: lines[0].text, lines, effectiveFrom: ctx.today, undoable,
        typeToConfirm: action === 'delete' ? p.title : undefined,
        payload: { ...payload, by: byName(ctx) },
      });
      return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open policies', view: 'policies' }] };
    },
  },
);

defineExecutor('policy_change', {
  async run(p) {
    const { action, key, name, by, after } = p.payload as { action: Action; key: string; name: string; by: string; after?: string[] };
    if (action === 'hide' || action === 'show') { await updatePolicy(p.org, key, { active: action === 'show' }, by); return { message: `"${name}" is ${action === 'show' ? 'shown' : 'hidden'} in the app.` }; }
    if (action === 'move') { await reorderPolicies(p.org, after, by); return { message: `Moved "${name}".` }; }
    await deletePolicy(p.org, key);
    return { message: `Deleted the "${name}" policy.` };
  },
  async undo(p) {
    const { action, key, name, by, before } = p.payload as { action: Action; key: string; name: string; by: string; before?: unknown };
    if (action === 'hide' || action === 'show') { await updatePolicy(p.org, key, { active: action === 'hide' }, by); return `"${name}" is ${action === 'hide' ? 'shown' : 'hidden'} again.`; }
    if (action === 'move') { await reorderPolicies(p.org, before, by); return 'The old order is back.'; }
    await createPolicy(p.org, before as Record<string, unknown>, by);
    return `Added "${name}" back as a new policy (employees acknowledge it again).`;
  },
});
