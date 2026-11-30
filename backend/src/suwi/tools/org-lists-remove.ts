// Taking names off the company's saved Departments / Designations lists (30 Nov, Suwi people pass), and
// which clearance team (IT, Admin, Finance) a staff member clears exits for. Both through the services the
// dashboard pages use (company-settings updateCompanySettings; lifecycle/offboarding setClearanceTeam).
// A name someone still holds is never removed from under them: the card says who, and points to rename
// or bulk assign first. Undo puts the names (or the team) back.
import { getCompanySettings, updateCompanySettings } from '../../services/company-settings.service';
import { clearanceTeamOf, setClearanceTeam } from '../../services/lifecycle/offboarding';
import { defineExecutor, propose } from '../proposals';
import { defineTools, str } from '../tools';
import { lifecycleOff } from './lifecycle-common';
import { findPerson, roster } from './people';

type Which = 'department' | 'designation';
const LIST: Record<Which, 'departmentList' | 'designationList'> = { department: 'departmentList', designation: 'designationList' };

defineTools({
  name: 'prepare_remove_department_or_designation',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: remove ${Array.isArray(i.names) ? i.names.join(', ') : 'names'} from ${i.kind === 'designation' ? 'designations' : 'departments'}`,
  description: 'Prepare REMOVING one or more names from the company\'s saved Departments or Designations list (People › Departments / Designations), e.g. an old team that no longer exists. A name someone still holds is not removed: the answer lists who holds it, so HR can move them first (prepare_bulk_assign) or merge it into another name (prepare_rename_titles). kind: department or designation. Changes nothing until HR confirms; Undo puts the names back.',
  input_schema: { type: 'object', properties: { kind: { type: 'string', enum: ['department', 'designation'] }, names: { type: 'array', items: { type: 'string' } } }, required: ['kind', 'names'] },
  api: { method: 'PATCH', path: '/admin/company/settings' },
  async run(ctx, i) {
    const kind: Which = str(i.kind) === 'designation' ? 'designation' : 'department';
    const wanted = (Array.isArray(i.names) ? i.names : [i.names]).map((n) => str(n, 80).toLowerCase()).filter(Boolean);
    if (!wanted.length) throw new Error(`Give the ${kind} names to remove`);
    const saved = (await getCompanySettings(ctx.userId))[LIST[kind]];
    const all = await roster(ctx);
    const removing: string[] = [];
    const held: { name: string; people: string[] }[] = [];
    const notListed: string[] = [];
    for (const w of wanted) {
      const name = saved.find((n) => n.toLowerCase() === w);
      const holders = all.filter((p) => String(p[kind] ?? '').toLowerCase() === w).map((p) => p.name);
      if (holders.length) held.push({ name: name ?? w, people: holders });
      else if (name) removing.push(name);
      else notListed.push(w);
    }
    const plural = kind === 'department' ? 'Departments' : 'Designations';
    if (!removing.length) {
      return {
        data: {
          prepared: false,
          ...(held.length ? { stillHeld: held.map((h) => ({ name: h.name, count: h.people.length, people: h.people.slice(0, 12) })), message: `Still held by people: move them first (prepare_bulk_assign) or merge the name into another (prepare_rename_titles).` } : {}),
          ...(notListed.length ? { notOnTheList: notListed } : {}),
        },
        links: [{ label: `Open ${plural}`, view: kind === 'department' ? 'departments' : 'designations' }],
      };
    }
    const title = `Remove ${removing.length === 1 ? removing[0] : `${removing.length} names`} from ${plural}`;
    const proposalId = await propose(ctx, {
      kind: 'remove_org_list_names', area: 'people', title,
      summary: `${removing.join(', ')} ${removing.length === 1 ? 'is' : 'are'} taken off the saved ${kind} list. Nobody holds ${removing.length === 1 ? 'it' : 'them'}, so nobody changes.`,
      lines: [
        { text: `Removes from People › ${plural}: ${removing.join(', ')}. They stop being offered on profiles, imports and bulk assign.` },
        ...(held.length ? [{ text: `Left on the list (still held): ${held.map((h) => `${h.name} (${h.people.length})`).join(', ')}. Move those people first.`, tone: 'warn' as const }] : []),
        ...(notListed.length ? [{ text: `Not on the list: ${notListed.join(', ')}.`, tone: 'info' as const }] : []),
        { text: 'Past payslips and records keep the names they were issued with. Undo puts the names back.', tone: 'info' },
      ],
      effectiveFrom: ctx.today, undoable: true,
      payload: { byUserId: ctx.userId, which: kind, removing },
    });
    return { data: { prepared: true, title, removing, stillHeld: held.map((h) => h.name), note: 'Nothing is saved until HR presses Confirm on the card.' }, proposalId, links: [{ label: `Open ${plural}`, view: kind === 'department' ? 'departments' : 'designations' }] };
  },
});

defineExecutor('remove_org_list_names', {
  async run(p) {
    const { byUserId, which, removing } = p.payload as { byUserId: string; which: Which; removing: string[] };
    const current = (await getCompanySettings(byUserId))[LIST[which]];
    const drop = new Set(removing.map((n) => n.toLowerCase()));
    const removed = current.filter((n) => drop.has(n.toLowerCase()));
    if (removed.length) await updateCompanySettings(byUserId, { [LIST[which]]: current.filter((n) => !drop.has(n.toLowerCase())) });
    return { message: removed.length ? `Removed ${removed.join(', ')} from the ${which} list.` : `Nothing to remove: not on the ${which} list any more.`, undo: { removed } };
  },
  async undo(p) {
    const { byUserId, which } = p.payload as { byUserId: string; which: Which };
    const removed = ((p.undo as { removed?: string[] } | undefined)?.removed) ?? [];
    const current = (await getCompanySettings(byUserId))[LIST[which]];
    const lower = new Set(current.map((n) => n.toLowerCase()));
    await updateCompanySettings(byUserId, { [LIST[which]]: [...current, ...removed.filter((n) => !lower.has(n.toLowerCase()))] });
    return `Put ${removed.join(', ') || 'nothing'} back on the ${which} list.`;
  },
});

// ─── prepare_clearance_team ─────────────────────────────────────────────────

const TEAM_LABEL: Record<string, string> = { it: 'IT', admin: 'Admin', finance: 'Finance' };

defineTools({
  name: 'prepare_clearance_team',
  area: 'people',
  acts: true,
  label: (i) => `Prepared: clearance team for ${str(i.person) || 'someone'}`,
  description: 'Prepare setting which exit clearance team a staff member works for (employee lifecycle, Offboarding): it (laptop, accounts), admin (ID card, keys) or finance (advances, dues), or auto (back to the guess from their department). They then see and tick that team\'s clearance items on the Offboarding board. Dashboard admins only. Changes nothing until HR confirms; Undo sets it back.',
  input_schema: { type: 'object', properties: { person: { type: 'string' }, team: { type: 'string', enum: ['it', 'admin', 'finance', 'auto'] } }, required: ['person', 'team'] },
  api: { method: 'PUT', path: '/admin/lifecycle/offboarding/clearance-team/x' },
  async run(ctx, i) {
    const off = await lifecycleOff(ctx);
    if (off) return off;
    if (ctx.user.dashboardAdmin !== true) throw new Error('Only a dashboard admin can set clearance teams');
    const person = await findPerson(ctx, i.person);
    const teamIn = str(i.team);
    if (!['it', 'admin', 'finance', 'auto'].includes(teamIn)) throw new Error('team is it, admin, finance or auto');
    const team = teamIn === 'auto' ? null : teamIn;
    const now = await clearanceTeamOf(ctx.userId, person.userId);
    const shown = (t: string | null, guess: string | null) => (t ? TEAM_LABEL[t] : guess ? `${TEAM_LABEL[guess]} (from their department)` : 'none');
    if ((now.team ?? null) === team) return { data: { nothingToDo: true, message: `${person.name}'s clearance team is already ${shown(now.team, now.guess)}.` } };
    const title = team ? `${person.name} clears exits for ${TEAM_LABEL[team]}` : `${person.name}'s clearance team follows their department`;
    const proposalId = await propose(ctx, {
      kind: 'clearance_team', area: 'people', title,
      summary: `Clearance team: ${shown(now.team, now.guess)} → ${shown(team, now.guess)}.`,
      lines: [
        { text: team ? `${person.name.split(' ')[0]} sees and ticks ${TEAM_LABEL[team]}'s clearance items for every leaver on the Offboarding board, and gets that team's reminders.` : `Goes back to the guess from their department (${now.department || 'none'}): ${now.guess ? TEAM_LABEL[now.guess] : 'no team'}.` },
        { text: 'Their dashboard tabs do not change. Undo sets it back.', tone: 'info' },
      ],
      effectiveFrom: ctx.today, undoable: true,
      payload: { byUserId: ctx.userId, userId: person.userId, name: person.name, team, before: now.team ?? null },
    });
    return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open Offboarding', view: 'offboarding' }] };
  },
});

defineExecutor('clearance_team', {
  async run(p) {
    const { byUserId, userId, name, team } = p.payload as { byUserId: string; userId: string; name: string; team: string | null };
    await setClearanceTeam(byUserId, userId, { team });
    return { message: team ? `${name} now clears exits for ${TEAM_LABEL[team]}.` : `${name}'s clearance team follows their department again.` };
  },
  async undo(p) {
    const { byUserId, userId, name, before } = p.payload as { byUserId: string; userId: string; name: string; before: string | null };
    await setClearanceTeam(byUserId, userId, { team: before });
    return `${name}'s clearance team is back to ${before ? TEAM_LABEL[before] : 'the department guess'}.`;
  },
});
