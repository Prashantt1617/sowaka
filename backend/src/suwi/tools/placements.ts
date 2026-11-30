// Placements (a placement agency's clients, candidates and placements; only where features.placements
// is on), 30 Nov, Suwi people pass: the summary and list, and moving a placement along (status, interview
// and joining dates, notes). Same services as the dashboard's Placements section (placements.service
// placementsSummary, listPlacementsForAdmin, updatePlacement with the dashboard's rights), as the person
// asking. CTC and fee amounts are never shown or changed from Suwi: they stay on the Placements page.
import { listPlacementsForAdmin, placementsOn, placementsSummary, updatePlacement } from '../../services/placements.service';
import { PLACEMENT_STATUSES } from '../../models/placement.model';
import { defineExecutor, propose } from '../proposals';
import { defineTools, str, SuwiContext, ToolOutput, viewLink } from '../tools';
import { norm } from './people';

const LINK = { label: 'Open Placements', view: 'placements' };
const STATUS_LABEL: Record<string, string> = { shortlisted: 'Shortlisted', interviewing: 'Interviewing', offered: 'Offered', joined: 'Joined', dropped: 'Dropped' };
const callerOf = (ctx: SuwiContext) => ({ userId: ctx.userId, org: ctx.org, admin: ctx.user.dashboardAdmin === true });
const OFF: ToolOutput = { data: { available: false, message: 'Placements is not switched on for this company.' } };
const DAY = /^\d{4}-\d{2}-\d{2}$/;

type Row = Awaited<ReturnType<typeof listPlacementsForAdmin>>[number];
const rowOf = (p: Row) => ({ id: p.id, candidate: p.customerName, client: p.clientName, position: p.position, status: STATUS_LABEL[p.status] ?? p.status, interview: p.interviewDate, joining: p.joiningDate });

defineTools({
  name: 'placements_summary',
  area: 'people',
  label: (i) => `Placements${i.status ? ` (${String(i.status)})` : ''}`,
  description: 'Placements (for a placement agency): how many clients and candidates, placements by status (shortlisted, interviewing, offered, joined, dropped), and the placements themselves with candidate, client, position, status and interview / joining dates. status filters; search matches the candidate, client or position. Never shows CTC or fees.',
  input_schema: { type: 'object', properties: { status: { type: 'string', enum: [...PLACEMENT_STATUSES] }, search: { type: 'string' } } },
  api: { method: 'GET', path: '/admin/placements/summary' },
  async run(ctx, i) {
    if (!(await placementsOn(ctx.org))) return OFF;
    const [summary, list] = await Promise.all([
      placementsSummary(callerOf(ctx)),
      listPlacementsForAdmin(callerOf(ctx), { ...(str(i.status) ? { status: str(i.status) } : {}), ...(str(i.search) ? { q: str(i.search, 80) } : {}) }),
    ]);
    const rows = list.map(rowOf);
    return {
      data: { clients: summary.clients, candidates: summary.customers, placements: summary.placements, shown: rows.length, list: rows.slice(0, 60), ...(rows.length > 60 ? { more: rows.length - 60 } : {}) },
      tables: rows.length ? [{ title: 'Placements', columns: ['Candidate', 'Client', 'Position', 'Status', 'Interview', 'Joining'], rows: rows.slice(0, 200).map((r) => [r.candidate, r.client, r.position, r.status, r.interview ?? '—', r.joining ?? '—']), report: viewLink('Placements', 'placements') }] : undefined,
      links: [LINK],
    };
  },
});

defineTools({
  name: 'prepare_placement',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: placement of ${str(i.candidate) || 'a candidate'}`,
  description: 'Prepare moving ONE placement along: status (shortlisted, interviewing, offered, joined, dropped), interviewDate, joiningDate (YYYY-MM-DD), notes. candidate (and client or position when they have more than one placement) picks it. CTC and fee are changed on the Placements page, never here. Changes nothing until confirmed; Undo puts the old values back.',
  input_schema: {
    type: 'object',
    properties: {
      candidate: { type: 'string' }, client: { type: 'string' }, position: { type: 'string' },
      status: { type: 'string', enum: [...PLACEMENT_STATUSES] }, interviewDate: { type: 'string' }, joiningDate: { type: 'string' }, notes: { type: 'string' },
    },
    required: ['candidate'],
  },
  api: { method: 'PATCH', path: '/admin/placements/x' },
  async run(ctx, i) {
    if (!(await placementsOn(ctx.org))) return OFF;
    const all = await listPlacementsForAdmin(callerOf(ctx), {});
    const c = norm(i.candidate);
    let hits = all.filter((p) => norm(p.customerName) === c || norm(p.customerName).includes(c));
    if (str(i.client)) hits = hits.filter((p) => norm(p.clientName).includes(norm(i.client)));
    if (str(i.position)) hits = hits.filter((p) => norm(p.position).includes(norm(i.position)));
    if (hits.length > 1) {
      const open = hits.filter((p) => p.status !== 'joined' && p.status !== 'dropped');
      if (open.length === 1) hits = open;
    }
    if (!hits.length) throw new Error(`No placement for "${str(i.candidate)}"`);
    if (hits.length > 1) throw new Error(`More than one placement matches: ${hits.slice(0, 6).map((p) => `${p.customerName} at ${p.clientName} (${p.position}, ${STATUS_LABEL[p.status]})`).join('; ')}. Say the client or position.`);
    const p = hits[0];
    const body: Record<string, unknown> = {};
    if (str(i.status)) { if (!(PLACEMENT_STATUSES as readonly string[]).includes(str(i.status))) throw new Error(`status is one of ${PLACEMENT_STATUSES.join(', ')}`); body.status = str(i.status); }
    for (const k of ['interviewDate', 'joiningDate'] as const) if (str(i[k])) { if (!DAY.test(str(i[k]))) throw new Error(`${k} is YYYY-MM-DD`); body[k] = str(i[k]); }
    if (str(i.notes, 2000)) body.notes = str(i.notes, 2000);
    const cur = p as unknown as Record<string, unknown>;
    const changed = Object.keys(body).filter((k) => String(cur[k] ?? '') !== String(body[k]));
    if (!changed.length) return { data: { prepared: false, message: 'Nothing would change: give a new status, date or note.' } };
    const LABEL: Record<string, string> = { status: 'Status', interviewDate: 'Interview', joiningDate: 'Joining', notes: 'Notes' };
    const show = (k: string, v: unknown) => (v === null || v === undefined || v === '' ? '—' : k === 'status' ? STATUS_LABEL[String(v)] ?? String(v) : String(v));
    const rows = changed.map((k) => ({ name: LABEL[k], current: show(k, cur[k]), next: show(k, body[k]) }));
    const title = `${p.customerName} at ${p.clientName}: ${rows.map((r) => `${r.name.toLowerCase()} ${r.next}`).join(', ')}`;
    const proposalId = await propose(ctx, {
      kind: 'placement_update', area: 'people', title,
      summary: `${p.customerName}, ${p.position} at ${p.clientName}.`,
      lines: [{ text: rows.map((r) => `${r.name}: ${r.current} → ${r.next}`).join('; ') + '.' }, { text: 'CTC and fee stay as they are. Undo puts the old values back.', tone: 'info' }],
      effectiveFrom: ctx.today, undoable: true,
      preview: { field: 'Placement', rows, skipped: [] },
      payload: { caller: callerOf(ctx), id: p.id, name: p.customerName, body: Object.fromEntries(changed.map((k) => [k, body[k]])), before: Object.fromEntries(changed.map((k) => [k, cur[k] ?? null])) },
    });
    return { data: { prepared: true, title, note: 'Nothing changes until you confirm.' }, proposalId, links: [LINK] };
  },
});

type PlPayload = { caller: ReturnType<typeof callerOf>; id: string; name: string; body: Record<string, unknown>; before: Record<string, unknown> };
defineExecutor('placement_update', {
  async run(p) {
    const x = p.payload as PlPayload;
    await updatePlacement(x.caller, x.id, x.body, true);
    return { message: `${x.name}'s placement is updated.` };
  },
  async undo(p) {
    const x = p.payload as PlPayload;
    await updatePlacement(x.caller, x.id, Object.fromEntries(Object.entries(x.before).map(([k, v]) => [k, v === null && k === 'notes' ? '' : v])), true);
    return `${x.name}'s placement is back as it was.`;
  },
});
