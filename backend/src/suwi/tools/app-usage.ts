// Engagement › Usage from Suwi (Playbook: app-usage, app-usage-remind), HR with the Usage page:
//  - app_usage: who has signed in, set up the app (photo, interests, face check), opened it in a range, and who
//    has gone quiet (usageSummary, GET /admin/engagement/usage/summary). Names and yes/no only.
//  - prepare_usage_reminder: one push to people who have gone quiet (remindPeople, POST …/usage/remind). The
//    service only reaches people who signed in at least once and weren't reminded in the last 7 days; the card
//    shows the exact title, text, who gets it and what a tap opens. A sent push cannot be taken back.
import { usageSummary, UsagePerson } from '../../services/engagement-usage.service';
import { defineTools, num, str } from '../tools';
import { defineExecutor, propose } from '../proposals';
import { norm } from './people';

const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const minus = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
const REMINDER = { title: 'Your team is on Sowaka', body: 'See what’s new from your colleagues: posts, games and contests.', opens: 'the app on the feed' };

/** People who signed in once but haven't opened the app since `since`. */
const quiet = (people: UsagePerson[], since: string) => people.filter((p) => p.loggedIn && (!p.lastOpen || p.lastOpen < since));

defineTools(
  {
    name: 'app_usage',
    area: 'connect',
    label: (i) => `App usage${i.from ? ` from ${i.from}` : ''}`,
    description: "Who uses the app (Engagement › Usage): for a date range (default the last 30 days) how many have signed in ever, set a photo, picked interests, set up face check, opened the app in the range, and who has gone quiet (signed in once, no open for quietDays, default 14). Filters: department, location, show (never_signed_in, quiet, no_photo, no_face). Use for 'who hasn't logged in', 'who is not using the app'. To remind quiet people use prepare_usage_reminder.",
    input_schema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, quietDays: { type: 'number' }, department: { type: 'string' }, location: { type: 'string' }, show: { type: 'string', enum: ['never_signed_in', 'quiet', 'no_photo', 'no_face'] }, limit: { type: 'number' } } },
    api: { method: 'GET', path: '/admin/engagement/usage/summary' },
    async run(ctx, i) {
      const to = isDay(i.to) ? i.to : ctx.today;
      const from = isDay(i.from) ? i.from : minus(to, 29);
      const s = await usageSummary({ userId: ctx.userId, org: ctx.org }, { from, to });
      const has = (v: string, f: unknown) => !norm(f) || norm(v).includes(norm(f));
      const people = s.people.filter((p) => has(p.dept, i.department) && has(p.loc, i.location));
      const since = minus(ctx.today, num(i.quietDays, 14, 1, 365));
      const lists: Record<string, UsagePerson[]> = {
        never_signed_in: people.filter((p) => !p.loggedIn), quiet: quiet(people, since),
        no_photo: people.filter((p) => p.loggedIn && !p.photo), no_face: people.filter((p) => p.loggedIn && !p.face),
      };
      const show = str(i.show);
      const list = show ? lists[show] ?? [] : [];
      const limit = num(i.limit, 25, 1, 300);
      return {
        data: {
          from, to, people: people.length,
          signedIn: people.filter((p) => p.loggedIn).length, neverSignedIn: lists.never_signed_in.length,
          openedInRange: people.filter((p) => p.opened).length, quiet: lists.quiet.length, quietSince: since,
          photo: people.filter((p) => p.photo).length, interests: people.filter((p) => p.interests).length, faceCheck: people.filter((p) => p.face).length,
          ...(show ? { [show]: list.slice(0, limit).map((p) => ({ name: p.name, department: p.dept, lastOpen: p.lastOpen })) } : {}),
          ...(s.estimatedUntil ? { note: `App opens up to ${s.estimatedUntil} are estimated (tracking started later).` } : {}),
        },
        tables: show && list.length ? [{ title: show.replace(/_/g, ' '), columns: ['Who', 'Department', 'Location', 'Last opened'], rows: list.slice(0, 300).map((p) => [p.name, p.dept || '—', p.loc || '—', p.lastOpen ?? 'never']) }] : undefined,
        links: [{ label: 'Open app usage', view: 'appusage' }],
      };
    },
  },
  {
    name: 'prepare_usage_reminder',
    area: 'connect',
    acts: true,
    label: (i) => `Prepared: remind ${i.names ? 'these people' : 'quiet people'} to open the app`,
    description: `Prepare ONE app notification to people who have gone quiet (Engagement › Usage › Remind): title "${REMINDER.title}", text "${REMINDER.body}", a tap opens ${REMINDER.opens}. Pick them by names, or quiet true (signed in once, no app open for quietDays, default 14), optionally a department or location. Only people who have signed in at least once and weren't reminded in the last 7 days get it. Changes nothing until HR confirms; a sent notification cannot be taken back.`,
    input_schema: { type: 'object', properties: { names: { type: 'array', items: { type: 'string' } }, quiet: { type: 'boolean' }, quietDays: { type: 'number' }, department: { type: 'string' }, location: { type: 'string' } } },
    api: { method: 'POST', path: '/admin/engagement/usage/remind' },
    async run(ctx, i) {
      const who = (Array.isArray(i.names) ? i.names : []).map((n) => norm(n)).filter(Boolean);
      if (!who.length && i.quiet !== true) throw new Error('Say who: names, or quiet true for everyone who has gone quiet');
      const s = await usageSummary({ userId: ctx.userId, org: ctx.org }, { from: minus(ctx.today, 29), to: ctx.today });
      const has = (v: string, f: unknown) => !norm(f) || norm(v).includes(norm(f));
      let people = s.people.filter((p) => p.id !== ctx.userId && has(p.dept, i.department) && has(p.loc, i.location));
      if (i.quiet === true) people = quiet(people, minus(ctx.today, num(i.quietDays, 14, 1, 365)));
      if (who.length) people = people.filter((p) => who.some((n) => norm(p.name).includes(n)));
      const never = people.filter((p) => !p.loggedIn);
      const to = people.filter((p) => p.loggedIn);
      if (!to.length) return { data: { prepared: false, message: never.length ? `${never.length} of them never signed in, so an app notification can't reach them. Share the app link with them instead.` : 'Nobody matches.' } };
      const title = `Remind ${to.length === 1 ? to[0].name.split(' ')[0] : `${to.length} people`} to open the app`;
      const proposalId = await propose(ctx, {
        kind: 'usage_reminder', area: 'connect', title,
        summary: `One app notification to ${to.length === 1 ? to[0].name : `${to.length} people`}: "${REMINDER.title}".`,
        lines: [
          { text: `Title: "${REMINDER.title}"` },
          { text: `Text: "${REMINDER.body}"` },
          { text: `To: ${to.length <= 8 ? to.map((p) => p.name).join(', ') : `${to.length} people (listed in the table)`}. A tap opens ${REMINDER.opens}. Sent at once, as a normal app notification.` },
          { text: 'Anyone reminded in the last 7 days is skipped, so the count sent may be lower.', tone: 'info' },
          ...(never.length ? [{ text: `Left out: ${never.length} never signed in, so a notification can't reach them.`, tone: 'info' as const }] : []),
          { text: 'A sent notification cannot be taken back.', tone: 'warn' },
        ],
        effectiveFrom: ctx.today, undoable: false, typeToConfirm: to.length >= 10 ? String(to.length) : undefined,
        preview: { field: 'Reminder', rows: to.slice(0, 300).map((p) => ({ name: p.name, current: p.lastOpen ? `last opened ${p.lastOpen}` : 'not opened lately', next: 'reminded' })), skipped: [] },
        payload: { userIds: to.map((p) => p.id) },
      });
      return { data: { prepared: true, title, people: to.length, leftOutNeverSignedIn: never.length, note: 'Nothing is sent until HR confirms. The card shows the exact words.' }, proposalId, links: [{ label: 'Open app usage', view: 'appusage' }] };
    },
  },
);

defineExecutor('usage_reminder', {
  async run(p) {
    const { remindPeople } = await import('../../services/engagement-usage.service');
    const { userIds } = p.payload as { userIds: string[] };
    const r = await remindPeople({ userId: p.userId, org: p.org }, { userIds });
    return { message: `Reminded ${r.sent} ${r.sent === 1 ? 'person' : 'people'}${r.skipped ? ` (${r.skipped} skipped: reminded in the last 7 days or not signed in)` : ''}.` };
  },
});
