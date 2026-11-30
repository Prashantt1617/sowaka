// Placements' clients and candidates (30 Nov, Suwi people pass; only where features.placements is on):
// add or change a client company, add or change a candidate, take a candidate off the lists (with a
// reason) or put them back. Same services as the dashboard's Placements section (placements.service
// createClient, updateClient, createCustomer, updateCustomer, removeCustomer, restoreCustomer), as the
// person asking. Client fees (amount, paid, reference) are never set from Suwi, and nothing is deleted
// outright: a candidate is removed with a reason and can be restored.
import { createClient, createCustomer, listClientsForAdmin, listCustomersForAdmin, placementsOn, removeCustomer, restoreCustomer, updateClient, updateCustomer } from '../../services/placements.service';
import { defineExecutor, propose } from '../proposals';
import { defineTools, num, str, SuwiContext, ToolOutput } from '../tools';
import { norm } from './people';

const LINK = { label: 'Open Placements', view: 'placements' };
const OFF: ToolOutput = { data: { available: false, message: 'Placements is not switched on for this company.' } };
const callerOf = (ctx: SuwiContext) => ({ userId: ctx.userId, org: ctx.org, admin: ctx.user.dashboardAdmin === true });

function pickByName<T extends { id: string; name: string }>(rows: T[], ref: unknown, what: string): T {
  const r = norm(ref);
  if (!r) throw new Error(`Say which ${what}`);
  const exact = rows.filter((x) => norm(x.name) === r);
  const hits = exact.length ? exact : rows.filter((x) => norm(x.name).includes(r));
  if (hits.length === 1) return hits[0];
  if (!hits.length) throw new Error(`No ${what} called "${str(ref)}"`);
  throw new Error(`More than one ${what} matches "${str(ref)}": ${hits.slice(0, 6).map((x) => x.name).join(', ')}. Ask which one.`);
}

/** Only the fields given, as plain strings or lists. */
function given(i: Record<string, unknown>, keys: string[], lists: string[] = [], nums: string[] = []) {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (str(i[k], 2000)) out[k] = str(i[k], 2000);
  for (const k of lists) if (Array.isArray(i[k]) || str(i[k])) out[k] = (Array.isArray(i[k]) ? (i[k] as unknown[]) : String(i[k]).split(',')).map((x) => str(x, 60)).filter(Boolean);
  for (const k of nums) if (i[k] !== undefined && i[k] !== '') out[k] = num(i[k], 0, 0, 60);
  return out;
}
const lineOf = (body: Record<string, unknown>) => Object.entries(body).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`).join('; ');

// ─── prepare_placement_client ───────────────────────────────────────────────

const CLIENT_KEYS = ['name', 'contactName', 'phone', 'email', 'industry', 'city', 'notes'];

defineTools({
  name: 'prepare_placement_client',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: ${str(i.action) || 'client'} ${str(i.client) || str(i.name)}`,
  description: 'Prepare adding (action create) or changing (action update) a Placements CLIENT company: name, contactName, phone, email, industry, city, notes, designations (roles they hire for). update: client = its current name; only the fields given change. Fees are set on the Placements page, never here. Changes nothing until confirmed; Undo reverses an update.',
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['create', 'update'] }, client: { type: 'string' },
      name: { type: 'string' }, contactName: { type: 'string' }, phone: { type: 'string' }, email: { type: 'string' }, industry: { type: 'string' }, city: { type: 'string' }, notes: { type: 'string' },
      designations: { type: 'array', items: { type: 'string' } },
    },
    required: ['action'],
  },
  api: { method: 'POST', path: '/admin/placements/clients' },
  async run(ctx, i) {
    if (!(await placementsOn(ctx.org))) return OFF;
    const body = given(i, CLIENT_KEYS, ['designations']);
    const action = str(i.action) === 'update' ? 'update' : 'create';
    const clients = (await listClientsForAdmin(callerOf(ctx), {})) as unknown as ({ id: string; name: string } & Record<string, unknown>)[];
    if (action === 'create') {
      if (!body.name) throw new Error('Give the client\'s name');
      if (clients.some((c) => norm(c.name) === norm(body.name))) throw new Error(`There is already a client called "${String(body.name)}"`);
      const title = `Add client ${String(body.name)}`;
      const proposalId = await propose(ctx, { kind: 'placement_client', area: 'people', title, summary: lineOf(body) + '.', lines: [{ text: 'Adds the client to Placements › Clients. No fee is set.' }, { text: 'No Undo from Suwi: remove it on the Placements page if needed.', tone: 'warn' }], effectiveFrom: ctx.today, undoable: false, payload: { caller: callerOf(ctx), action, body } });
      return { data: { prepared: true, title, note: 'Nothing changes until you confirm.' }, proposalId, links: [LINK] };
    }
    const c = pickByName(clients, i.client, 'client');
    const changed = Object.keys(body).filter((k) => JSON.stringify(c[k] ?? null) !== JSON.stringify(body[k]));
    if (!changed.length) return { data: { prepared: false, message: 'Nothing would change.' } };
    const rows = changed.map((k) => ({ name: k, current: Array.isArray(c[k]) ? (c[k] as string[]).join(', ') : String(c[k] ?? '—'), next: Array.isArray(body[k]) ? (body[k] as string[]).join(', ') : String(body[k]) }));
    const title = `Change client ${c.name}`;
    const proposalId = await propose(ctx, {
      kind: 'placement_client', area: 'people', title, summary: rows.map((r) => `${r.name}: ${r.current} → ${r.next}`).join('; ') + '.',
      lines: [{ text: 'Only these fields change; fees stay as they are.' }, { text: 'Undo puts the old values back.', tone: 'info' }],
      effectiveFrom: ctx.today, undoable: true, preview: { field: 'Client', rows, skipped: [] },
      payload: { caller: callerOf(ctx), action, id: c.id, body: Object.fromEntries(changed.map((k) => [k, body[k]])), before: Object.fromEntries(changed.map((k) => [k, c[k] ?? (Array.isArray(body[k]) ? [] : '')])) },
    });
    return { data: { prepared: true, title, note: 'Nothing changes until you confirm.' }, proposalId, links: [LINK] };
  },
});

type CPayload = { caller: ReturnType<typeof callerOf>; action: 'create' | 'update'; id?: string; body: Record<string, unknown>; before?: Record<string, unknown> };
defineExecutor('placement_client', {
  async run(p) {
    const x = p.payload as CPayload;
    if (x.action === 'create') { const c = await createClient(x.caller, x.body); return { message: `Client ${c.name} is added.` }; }
    await updateClient(x.caller, x.id!, x.body);
    return { message: 'The client is updated.' };
  },
  async undo(p) {
    const x = p.payload as CPayload;
    if (x.action !== 'update' || !x.before) throw new Error('Only a change can be undone');
    await updateClient(x.caller, x.id!, x.before);
    return 'The client is back as it was.';
  },
});

// ─── prepare_placement_candidate ────────────────────────────────────────────

const CANDIDATE_KEYS = ['name', 'phone', 'email', 'currentRole', 'city', 'address', 'notes'];

defineTools({
  name: 'prepare_placement_candidate',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: ${str(i.action) || 'candidate'} ${str(i.candidate) || str(i.name)}`,
  description: 'Prepare ONE change to a Placements CANDIDATE: action create (name and phone required; email, currentRole, experienceYears, skills, city, address, notes), update (candidate = current name; only the fields given change), remove (take them off the lists, reason required; not possible once a placement of theirs is Joined), restore (put a removed candidate back). Nothing is deleted outright. Changes nothing until confirmed.',
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['create', 'update', 'remove', 'restore'] }, candidate: { type: 'string' },
      name: { type: 'string' }, phone: { type: 'string' }, email: { type: 'string' }, currentRole: { type: 'string' }, experienceYears: { type: 'number' },
      skills: { type: 'array', items: { type: 'string' } }, city: { type: 'string' }, address: { type: 'string' }, notes: { type: 'string' }, reason: { type: 'string' },
    },
    required: ['action'],
  },
  api: { method: 'POST', path: '/admin/placements/customers' },
  async run(ctx, i) {
    if (!(await placementsOn(ctx.org))) return OFF;
    const action = str(i.action);
    if (!['create', 'update', 'remove', 'restore'].includes(action)) throw new Error('action is create, update, remove or restore');
    const body = given(i, CANDIDATE_KEYS, ['skills'], ['experienceYears']);
    const all = (await listCustomersForAdmin(callerOf(ctx), {})) as unknown as ({ id: string; name: string; removedAt?: unknown } & Record<string, unknown>)[];
    const base = { kind: 'placement_candidate' as const, area: 'people' as const, effectiveFrom: ctx.today };
    let title: string; let lines: { text: string; tone?: 'info' | 'warn' }[]; let payload: Record<string, unknown>; let undoable = false; let summary: string;
    if (action === 'create') {
      if (!body.name || !body.phone) throw new Error('A candidate needs a name and a phone number');
      title = `Add candidate ${String(body.name)}`; summary = lineOf(body) + '.';
      lines = [{ text: 'Adds them to Placements › Candidates.' }, { text: 'No Undo from Suwi: remove them (with a reason) if needed.', tone: 'warn' }];
      payload = { caller: callerOf(ctx), action, body };
    } else {
      const pool = action === 'restore' ? all.filter((c) => c.removedAt) : all.filter((c) => !c.removedAt);
      const c = pickByName(pool, i.candidate, action === 'restore' ? 'removed candidate' : 'candidate');
      if (action === 'update') {
        const changed = Object.keys(body).filter((k) => JSON.stringify(c[k] ?? null) !== JSON.stringify(body[k]));
        if (!changed.length) return { data: { prepared: false, message: 'Nothing would change.' } };
        title = `Change candidate ${c.name}`; summary = changed.map((k) => `${k}: ${String(c[k] ?? '—')} → ${Array.isArray(body[k]) ? (body[k] as string[]).join(', ') : String(body[k])}`).join('; ') + '.';
        lines = [{ text: 'Only these fields change.' }, { text: 'Undo puts the old values back.', tone: 'info' }];
        undoable = true;
        payload = { caller: callerOf(ctx), action, id: c.id, name: c.name, body: Object.fromEntries(changed.map((k) => [k, body[k]])), before: Object.fromEntries(changed.map((k) => [k, c[k] ?? (Array.isArray(body[k]) ? [] : k === 'experienceYears' ? null : '')])) };
      } else if (action === 'remove') {
        const reason = str(i.reason, 200);
        if (!reason) throw new Error('Say why they are being removed (reason)');
        title = `Remove candidate ${c.name}`; summary = `Taken off the candidate lists: "${reason}".`;
        lines = [{ text: 'They no longer show on the lists or in the app; their placements stay as they are until HR restores them.' }, { text: 'Undo restores them.', tone: 'info' }];
        undoable = true;
        payload = { caller: callerOf(ctx), action, id: c.id, name: c.name, reason };
      } else {
        title = `Restore candidate ${c.name}`; summary = 'Back on the candidate lists.';
        lines = [{ text: 'They show on the lists again and their placements can be changed.' }];
        payload = { caller: callerOf(ctx), action, id: c.id, name: c.name };
      }
    }
    const proposalId = await propose(ctx, { ...base, title, summary, lines, undoable, payload });
    return { data: { prepared: true, title, note: 'Nothing changes until you confirm.' }, proposalId, links: [LINK] };
  },
});

type KPayload = { caller: ReturnType<typeof callerOf>; action: 'create' | 'update' | 'remove' | 'restore'; id?: string; name?: string; body?: Record<string, unknown>; before?: Record<string, unknown>; reason?: string };
defineExecutor('placement_candidate', {
  async run(p) {
    const x = p.payload as KPayload;
    if (x.action === 'create') { const c = await createCustomer(x.caller, x.body); return { message: `Candidate ${c.name} is added.` }; }
    if (x.action === 'update') { await updateCustomer(x.caller, x.id!, x.body); return { message: `${x.name} is updated.` }; }
    if (x.action === 'remove') { await removeCustomer(x.caller, x.id!, { reason: x.reason }); return { message: `${x.name} is removed from the lists.` }; }
    await restoreCustomer(x.caller, x.id!);
    return { message: `${x.name} is back on the lists.` };
  },
  async undo(p) {
    const x = p.payload as KPayload;
    if (x.action === 'update' && x.before) { await updateCustomer(x.caller, x.id!, x.before); return `${x.name} is back as before.`; }
    if (x.action === 'remove') { await restoreCustomer(x.caller, x.id!); return `${x.name} is back on the lists.`; }
    throw new Error('This cannot be undone from Suwi');
  },
});
