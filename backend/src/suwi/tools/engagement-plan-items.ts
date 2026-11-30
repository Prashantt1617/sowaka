// Engagement › Plan as it stands (what ran, runs and is planned in a month)
// and HR's own planned dates on it: add, move or remove one, through
// engagement-plan.service as the page's "Add a date" does. A planned date is
// a note in HR's plan only: nothing is posted, scheduled or sent to anyone.
import { addPlanItem, deletePlanItem, engagementPlanItems, planFor, updatePlanItem } from '../../services/engagement-plan.service';
import { defineTools, dmy, listTable, monthOf, str, viewLink } from '../tools';
import { defineExecutor, propose } from '../proposals';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const KINDS = ['contest', 'poll', 'tournament', 'game'] as const;
type Kind = (typeof KINDS)[number];
type PlanFields = { date: string; time: string; kind: Kind; title: string; note: string };
const words = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 2);
const when = (d: string, t: string) => `${d}${t ? ` at ${t}` : ''}`;
const ist = (iso: string) => new Date(Date.parse(iso) + 330 * 60_000).toISOString();

defineTools(
  {
    name: 'engagement_calendar',
    area: 'connect',
    label: (i) => `Engagement calendar, ${i.month ?? 'this month'}`,
    description: 'What is actually on Engagement › Plan for a month (default this month): contests, polls, tournaments and games that ran, are running or are planned, with their state, date, headline numbers and who came top, plus the dates HR added by hand (planItemId set: only those can be moved or removed with prepare_plan_item). For a suggested calendar to fill gaps, use engagement_plan instead.',
    input_schema: { type: 'object', properties: { month: { type: 'string', description: 'YYYY-MM' }, kind: { type: 'string', enum: [...KINDS] } } },
    api: { method: 'GET', path: '/admin/engagement/plan' },
    async run(ctx, i) {
      const month = monthOf(i.month, ctx.today);
      const plan = await planFor(ctx.org);
      const rows = plan.entries.filter((e) => ist(e.at).slice(0, 7) === month && (!i.kind || e.kind === i.kind));
      const table = listTable(`Engagement plan · ${month}`, rows, [['Date', (e) => dmy(ist(e.at))], ['What', (e) => e.title], ['Kind', (e) => e.kind], ['State', (e) => e.state], ['Top', (e) => e.top.slice(0, 3).map((t) => t.name).join(', ')]], viewLink('Engagement plan', 'engagementplan'));
      return {
        ...(table ? { tables: [table] } : {}),
        data: {
          month, entries: rows.length,
          byKind: Object.fromEntries(KINDS.map((k) => [k, rows.filter((e) => e.kind === k).length])),
          list: rows.map((e) => ({
            title: e.title, kind: e.kind, source: e.source, on: ist(e.at).slice(0, 16).replace('T', ' '), state: e.state,
            stats: e.stats.map(([v, l]) => `${v} ${l}`).join(', ') || undefined,
            top: e.top.slice(0, 3).map((t) => `${t.name} (${t.value})`).join(', ') || undefined,
            note: e.note || undefined, planItemId: e.planItemId,
          })),
        },
        links: [{ label: 'Open the engagement plan', view: 'engagementplan' }],
      };
    },
  },
  {
    name: 'prepare_plan_item',
    area: 'connect',
    acts: true,
    label: (i) => `Prepared: ${i.action ?? 'add'} plan date ${i.title ?? ''}`,
    description: 'Prepare a date on Engagement › Plan, as its "Add a date" does: action add (date YYYY-MM-DD, optional time HH:MM India time, kind contest|poll|tournament|game, title, note), move (planItemId or the title of a date HR added; give the new date/time, newTitle or note), or remove. It is a note in HR\'s plan only: nothing is posted, scheduled or sent to anyone (publish with prepare_connect_post or prepare_contest when the day comes). Changes nothing until HR confirms; Undo reverses it.',
    input_schema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['add', 'move', 'remove'] },
        planItemId: { type: 'string' }, title: { type: 'string', description: 'Title (new, or of the planned date to move/remove)' },
        newTitle: { type: 'string' }, date: { type: 'string' }, time: { type: 'string' }, kind: { type: 'string', enum: [...KINDS] }, note: { type: 'string' },
      },
      required: ['action'],
    },
    api: { method: 'POST', path: '/admin/engagement/plan/items' },
    async run(ctx, i) {
      const action = i.action === 'move' || i.action === 'remove' ? i.action : 'add';
      const date = str(i.date, 10), time = str(i.time, 5);
      if (date && !DATE.test(date)) throw new Error('date is YYYY-MM-DD');
      if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('time is HH:MM (India time), or leave it out');
      const kind = KINDS.find((k) => k === i.kind);
      if (action === 'add') {
        const title = str(i.title, 120);
        if (!date || !kind || !title) throw new Error('A plan date needs date, kind and title');
        const item: PlanFields = { date, time, kind, title, note: str(i.note, 500) };
        const proposalId = await propose(ctx, {
          kind: 'connect.plan_item', area: 'connect', title: `Plan: ${title} on ${when(date, time)}`,
          summary: `Adds "${title}" (${kind}) to the engagement plan on ${when(date, time)}.`,
          lines: [
            { text: `Add to Engagement › Plan: ${title}, a ${kind}, on ${when(date, time)}${item.note ? ` ("${item.note}")` : ''}.` },
            { text: 'Only HR\'s plan shows it: nothing is posted or sent to anyone.', tone: 'info' },
            { text: 'Undo removes it.', tone: 'info' },
          ],
          effectiveFrom: date, undoable: true,
          payload: { action, item },
        });
        return { data: { prepared: true, adding: item, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open the engagement plan', view: 'engagementplan' }] };
      }
      const mine = await engagementPlanItems().find({ org: ctx.org }, { projection: { _id: 0 } }).sort({ date: 1 }).toArray();
      const id = str(i.planItemId, 80), n = words(i.title);
      const hits = id ? mine.filter((x) => x.id === id) : mine.filter((x) => n.length && n.every((w) => x.title.toLowerCase().includes(w)));
      if (!hits.length) throw new Error(`No date HR added matches that. Planned dates: ${mine.slice(-8).map((x) => `${x.title} (${x.date})`).join(', ') || 'none'}. Contests, polls and games already posted are not moved here.`);
      if (hits.length > 1) return { data: { prepared: false, message: 'More than one planned date matches: say which.', dates: hits.map((x) => ({ planItemId: x.id, title: x.title, date: x.date })) } };
      const cur = hits[0];
      const before: PlanFields = { date: cur.date, time: cur.time, kind: cur.kind, title: cur.title, note: cur.note };
      if (action === 'remove') {
        const proposalId = await propose(ctx, {
          kind: 'connect.plan_item', area: 'connect', title: `Remove ${cur.title} from the plan`,
          summary: `"${cur.title}" on ${when(cur.date, cur.time)} leaves the engagement plan.`,
          lines: [{ text: `Remove: ${cur.title} (${cur.kind}) on ${when(cur.date, cur.time)}.` }, { text: 'Undo adds it back.', tone: 'info' }],
          undoable: true, payload: { action, id: cur.id, before },
        });
        return { data: { prepared: true, removing: before, note: 'Nothing changes until HR confirms.' }, proposalId };
      }
      const after: PlanFields = {
        ...before,
        ...(date ? { date } : {}),
        ...(typeof i.time === 'string' ? { time } : {}),
        ...(str(i.newTitle, 120) ? { title: str(i.newTitle, 120) } : {}),
        ...(typeof i.note === 'string' ? { note: str(i.note, 500) } : {}),
        ...(kind ? { kind } : {}),
      };
      if (JSON.stringify(after) === JSON.stringify(before)) return { data: { prepared: false, message: 'Nothing to change: give a new date, time, newTitle or note.' } };
      const proposalId = await propose(ctx, {
        kind: 'connect.plan_item', area: 'connect', title: `Move ${cur.title} in the plan`,
        summary: `"${before.title}" on ${when(before.date, before.time)} becomes "${after.title}" on ${when(after.date, after.time)}.`,
        lines: [
          { text: `Now: ${before.title} on ${when(before.date, before.time)}.` },
          { text: `After: ${after.title} on ${when(after.date, after.time)}${after.note !== before.note ? ` ("${after.note}")` : ''}.` },
          { text: 'Only HR\'s plan changes: nothing is posted or sent.', tone: 'info' },
          { text: 'Undo puts it back.', tone: 'info' },
        ],
        effectiveFrom: after.date, undoable: true, payload: { action, id: cur.id, before, after },
      });
      return { data: { prepared: true, now: before, after, note: 'Nothing changes until HR confirms.' }, proposalId };
    },
  },
);

defineExecutor('connect.plan_item', {
  async run(p) {
    const { action, item, id, after, before } = p.payload as { action: string; item?: PlanFields; id?: string; after?: PlanFields; before?: PlanFields };
    if (action === 'add') {
      const made = await addPlanItem(p.org, p.userId, item!);
      return { message: `Added ${made.title} to the plan on ${made.date}.`, undo: { id: made.id } };
    }
    if (action === 'remove') {
      await deletePlanItem(p.org, id!);
      return { message: `Removed ${before!.title} from the plan.` };
    }
    await updatePlanItem(p.org, id!, after!);
    return { message: `${after!.title} is on ${after!.date} in the plan.` };
  },
  async undo(p) {
    const { action, id, before } = p.payload as { action: string; id?: string; before?: PlanFields };
    if (action === 'add') {
      await deletePlanItem(p.org, String(p.undo?.id ?? ''));
      return 'Removed it from the plan again.';
    }
    if (action === 'remove') {
      await addPlanItem(p.org, p.userId, before!);
      return `Added ${before!.title} back to the plan.`;
    }
    await updatePlanItem(p.org, id!, before!);
    return `${before!.title} is back on ${before!.date}.`;
  },
});
