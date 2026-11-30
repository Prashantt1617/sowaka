// The offices geotagged punches are checked against (Playbook: offices-geofence), through the Offices page's own
// service (geofence.service): GET /admin/offices; POST /admin/offices; PATCH /admin/offices/:officeId;
// DELETE /admin/offices/:officeId.
//  - offices: each office with its place and punch radius.
//  - prepare_office: add one, change one (name, place, radius, on/off) or delete one. Undo removes an added
//    office, saves a changed one back, or adds a deleted one again (as a new office with the same details:
//    punches already taken keep the office's name on their own record).
import { listOffices, officeView, saveOffice, deleteOffice } from '../../services/geofence.service';
import { defineTools, num, str, SuwiContext } from '../tools';
import { defineExecutor, propose } from '../proposals';
import { norm } from './people';

type Action = 'add' | 'change' | 'delete';
const ACTIONS: Action[] = ['add', 'change', 'delete'];
type OfficeFields = { name: string; city?: string; latitude: number; longitude: number; radiusMeters: number; active: boolean };
const fieldsOf = (o: OfficeFields & { id?: string }): OfficeFields => ({ name: o.name, city: o.city || undefined, latitude: o.latitude, longitude: o.longitude, radiusMeters: o.radiusMeters, active: o.active !== false });
const describe = (o: OfficeFields) => `${o.name}${o.city ? ` (${o.city})` : ''}: ${o.latitude.toFixed(5)}, ${o.longitude.toFixed(5)}, radius ${o.radiusMeters} m${o.active ? '' : ', switched off'}`;

async function officeNamed(ctx: SuwiContext, name: string) {
  const all = await listOffices(ctx.org);
  const n = norm(name);
  const hit = all.find((o) => norm(o.name) === n) ?? (all.filter((o) => norm(o.name).includes(n)).length === 1 ? all.find((o) => norm(o.name).includes(n)) : undefined);
  return { all, hit };
}

defineTools(
  {
    name: 'offices',
    area: 'attendance',
    label: () => 'Offices and punch radius',
    description: "The company's offices (Offices page) that geotagged punches are checked against: name, city, map position and punch radius in metres, and whether each is on. A punch outside every office's radius is an out-of-location punch. To add, change or delete one use prepare_office.",
    input_schema: { type: 'object', properties: {} },
    api: { method: 'GET', path: '/admin/offices' },
    async run(ctx) {
      const all = await listOffices(ctx.org);
      return {
        data: { count: all.length, offices: all.map((o) => ({ ...officeView(o), on: o.active !== false })) },
        tables: all.length ? [{ title: 'Offices', columns: ['Office', 'City', 'Radius (m)', 'On'], rows: all.map((o) => [o.name, o.city ?? '—', o.radiusMeters, o.active === false ? 'no' : 'yes']), report: { label: 'Offices', view: 'offices' } }] : undefined,
        links: [{ label: 'Open offices', view: 'offices' }],
      };
    },
  },
  {
    name: 'prepare_office',
    area: 'attendance',
    acts: true,
    label: (i) => `Prepared: ${i.action ?? 'change'} office ${i.office ?? i.name ?? ''}`,
    description: "Prepare ONE change to the offices geotagged punches are checked against (Offices page). action add: name, latitude, longitude (decimal degrees, e.g. from a map pin), radiusMeters (default the page's), city. action change: office (its name) and only what changes: name, latitude, longitude, radiusMeters, city, on (false switches it off). action delete: office. A bigger radius accepts punches further away; a smaller one turns more punches into out-of-location ones. Changes nothing until HR confirms; Undo puts it back.",
    input_schema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ACTIONS }, office: { type: 'string', description: 'change / delete: the office by name' },
        name: { type: 'string' }, city: { type: 'string' }, latitude: { type: 'number' }, longitude: { type: 'number' }, radiusMeters: { type: 'number' }, on: { type: 'boolean' },
      },
      required: ['action'],
    },
    api: { method: 'POST', path: '/admin/offices' },
    async run(ctx, i) {
      const action = str(i.action) as Action;
      if (!ACTIONS.includes(action)) throw new Error(`action is one of ${ACTIONS.join(', ')}`);
      const coord = (v: unknown, max: number, what: string) => {
        if (v === undefined) return undefined;
        const n = num(v, NaN);
        if (!Number.isFinite(n) || Math.abs(n) > max) throw new Error(`${what} must be a number between -${max} and ${max}`);
        return n;
      };
      const lat = coord(i.latitude, 90, 'latitude');
      const lng = coord(i.longitude, 180, 'longitude');
      const radius = i.radiusMeters === undefined ? undefined : num(i.radiusMeters, NaN);
      if (radius !== undefined && !(Number.isFinite(radius) && radius > 0 && radius <= 100_000)) throw new Error('radiusMeters must be above zero (and at most 100 km)');
      let title: string; let lines: { text: string; tone?: 'info' | 'warn' }[]; let payload: Record<string, unknown>;
      if (action === 'add') {
        const name = str(i.name, 80);
        if (!name) throw new Error('Give the new office a name');
        if (lat === undefined || lng === undefined) throw new Error('Give the office\'s latitude and longitude (a map pin\'s decimal degrees)');
        const { hit } = await officeNamed(ctx, name);
        if (hit && norm(hit.name) === norm(name)) throw new Error(`An office called "${hit.name}" already exists: change it instead`);
        const next = { name, city: str(i.city, 80) || undefined, latitude: lat, longitude: lng, radiusMeters: radius ?? 0, active: true };
        title = `Add the ${name} office`;
        lines = [
          { text: `Add ${name}${next.city ? ` (${next.city})` : ''} at ${lat.toFixed(5)}, ${lng.toFixed(5)}, radius ${radius ? `${radius} m` : "the page's default"}.` },
          { text: 'Geotagged punches within the radius count as in the office from the moment it is saved.', tone: 'info' },
          { text: 'Undo removes it.', tone: 'info' },
        ];
        payload = { action, next: { ...next, ...(radius ? { radiusMeters: radius } : { radiusMeters: undefined }) } };
      } else {
        const { all, hit } = await officeNamed(ctx, str(i.office, 80) || str(i.name, 80));
        if (!hit) throw new Error(`No office called "${str(i.office, 80) || str(i.name, 80)}". The offices: ${all.map((o) => o.name).join(', ') || 'none'}`);
        const before = fieldsOf(hit as OfficeFields);
        if (action === 'delete') {
          title = `Delete the ${hit.name} office`;
          lines = [
            { text: `Delete ${describe(before)}.` },
            { text: all.filter((o) => o.active !== false).length <= 1 ? 'It is the only office that is on: every geotagged punch would then be out of location.' : 'Punches near it stop counting as in an office unless another office covers them; punches already taken keep its name.', tone: 'warn' },
            { text: 'Undo adds it back with the same details (as a new office).', tone: 'info' },
          ];
          payload = { action, id: hit.id, before };
        } else {
          const next: OfficeFields = { ...before };
          if (str(i.name, 80) && str(i.office, 80) && norm(i.name) !== norm(hit.name)) next.name = str(i.name, 80);
          if (i.city !== undefined) next.city = str(i.city, 80) || undefined;
          if (lat !== undefined) next.latitude = lat;
          if (lng !== undefined) next.longitude = lng;
          if (radius !== undefined) next.radiusMeters = radius;
          if (typeof i.on === 'boolean') next.active = i.on;
          const changes: string[] = [];
          if (next.name !== before.name) changes.push(`Name: ${before.name} → ${next.name}`);
          if ((next.city ?? '') !== (before.city ?? '')) changes.push(`City: ${before.city || '—'} → ${next.city || '—'}`);
          if (next.latitude !== before.latitude || next.longitude !== before.longitude) changes.push(`Place: ${before.latitude.toFixed(5)}, ${before.longitude.toFixed(5)} → ${next.latitude.toFixed(5)}, ${next.longitude.toFixed(5)}`);
          if (next.radiusMeters !== before.radiusMeters) changes.push(`Radius: ${before.radiusMeters} m → ${next.radiusMeters} m`);
          if (next.active !== before.active) changes.push(next.active ? 'Switched on' : 'Switched off: punches are no longer checked against it');
          if (!changes.length) return { data: { nothingToDo: true, message: `${describe(before)}: already like that.` } };
          title = `Change the ${hit.name} office`;
          lines = [
            ...changes.map((text) => ({ text })),
            ...(next.radiusMeters < before.radiusMeters ? [{ text: 'A smaller radius turns more punches into out-of-location ones from now on.', tone: 'warn' as const }] : next.radiusMeters > before.radiusMeters ? [{ text: 'A bigger radius accepts punches further from the office from now on.', tone: 'info' as const }] : []),
            { text: 'Punches already taken keep how they were checked. Undo saves the office back as it is now.', tone: 'info' },
          ];
          payload = { action, id: hit.id, before, next };
        }
      }
      const proposalId = await propose(ctx, { kind: 'office', area: 'attendance', title, summary: lines[0].text, lines, effectiveFrom: ctx.today, undoable: true, payload });
      return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open offices', view: 'offices' }] };
    },
  },
);

defineExecutor('office', {
  async run(p) {
    const { action, id, next, before } = p.payload as { action: Action; id?: string; next?: OfficeFields; before?: OfficeFields };
    if (action === 'add') { const o = await saveOffice(p.org, next!); return { message: `Added ${describe(o)}.`, undo: { id: o.id } }; }
    if (action === 'change') { const o = await saveOffice(p.org, { id, ...next! }); return { message: `Saved ${describe(o)}.` }; }
    await deleteOffice(p.org, id!);
    return { message: `Deleted the ${before!.name} office.` };
  },
  async undo(p) {
    const { action, id, before } = p.payload as { action: Action; id?: string; before?: OfficeFields };
    if (action === 'add') { await deleteOffice(p.org, String(p.undo?.id ?? '')); return 'Removed the office again.'; }
    if (action === 'change') { await saveOffice(p.org, { id, ...before! }); return `Put ${before!.name} back as it was.`; }
    const o = await saveOffice(p.org, before!);
    return `Added ${o.name} back.`;
  },
});
