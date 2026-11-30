// Engagement actions that SEND A NOTIFICATION (Playbook: app-usage-remind, contest-results-close). Both are
// sendsNotice: off unless SUWI_NOTIFY_ACTIONS lists the company (tools.ts notifyActionsOn), checked again on
// propose, Confirm and Undo (proposals.ts). Each card shows the push word for word: title, text, how many people
// get it and when.
//  - prepare_usage_reminder: the App usage page's Remind button, POST /admin/engagement/usage/remind
//    (engagement-usage.service remindPeople). Cannot be undone: a push that went out stays sent.
//  - prepare_close_contest: the Contests page's Close now, POST /admin/engagement/contests/:id/close
//    (engagement-contests.service closeContest). Closing makes the results push go out with the next
//    five-minute slot (contest-notifications.service); the card shows that push's exact copy.
import { users, connectPosts } from '../../config/db';
import { remindPeople, reminderAudience, USAGE_REMINDER } from '../../services/engagement-usage.service';
import { closeContest, listContests } from '../../services/engagement-contests.service';
import { resultsCopy } from '../../services/contest-notifications.service';
import { notifiesOrg } from '../../services/notification.service';
import { lookForPush } from '../../services/notification-look.service';
import type { ConnectPost } from '../../models/connect.model';
import { defineTools, num, str } from '../tools';
import { defineExecutor, propose, SuwiActionError } from '../proposals';
import { findPerson, roster } from './people';

const DAY_MS = 86_400_000;
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

defineTools(
  {
    name: 'prepare_usage_reminder',
    area: 'connect',
    acts: true,
    sendsNotice: true,
    label: () => 'Prepared: remind people to use the app',
    description: "Prepare the App usage page's reminder push to people who have gone quiet in the app. Give people (names) or quietDays (everyone who signed in before but not in that many days). Only people who signed in before and were not reminded in the last 7 days get it. Sends a push on Confirm; cannot be undone.",
    input_schema: { type: 'object', properties: { people: { type: 'array', items: { type: 'string' } }, quietDays: { type: 'number', description: 'Not signed in for at least this many days' } } },
    api: { method: 'POST', path: '/admin/engagement/usage/remind' },
    async run(ctx, i) {
      if (!notifiesOrg(ctx.org)) return { data: { prepared: false, message: 'Notifications are switched off for this company on this server, so no reminder can go.' } };
      let ids: string[] = [];
      const names = Array.isArray(i.people) ? i.people.map((x) => str(x, 120)).filter(Boolean) : [];
      if (names.length) {
        const all = await roster(ctx);
        for (const n of names) ids.push((await findPerson(ctx, n, all)).userId);
      } else {
        const days = num(i.quietDays, NaN, 1, 365);
        if (!Number.isFinite(days)) throw new Error('Name the people, or give quietDays (not signed in for that many days)');
        const quiet = await users()
          .find({ org: ctx.org, lifecycleStatus: { $nin: ['offboarded', 'terminated'] }, hiddenFromDirectory: { $ne: true }, lastLoginAt: { $exists: true, $lt: new Date(Date.now() - days * DAY_MS) } }, { projection: { _id: 0, userId: 1 } })
          .toArray();
        ids = quiet.map((u) => u.userId);
        if (!ids.length) return { data: { prepared: false, message: `Everyone who has signed in before has signed in within the last ${days} days.` } };
      }
      const { asked, to } = await reminderAudience({ userId: ctx.userId, org: ctx.org }, { userIds: ids });
      if (!to.length) return { data: { prepared: false, message: `None of the ${asked.length} would get it: they have never signed in (no phone to push to), are you, or were reminded in the last 7 days.` } };
      const title = `Send the app reminder to ${to.length} ${to.length === 1 ? 'person' : 'people'}`;
      const lines = [
        { text: `Push title: "${USAGE_REMINDER.title}"` },
        { text: `Push text: "${USAGE_REMINDER.body}"` },
        { text: `To: ${to.length} ${to.length === 1 ? 'person' : 'people'}${asked.length > to.length ? ` (${asked.length - to.length} left out: never signed in, or reminded in the last 7 days)` : ''}. Tapping it opens the app on the feed.` },
        { text: 'When: right away, as soon as you confirm. It also goes in their notifications inbox.', tone: 'info' as const },
        { text: 'A push cannot be taken back: there is no Undo.', tone: 'warn' as const },
      ];
      const proposalId = await propose(ctx, { kind: 'usage_reminder', area: 'connect', title, summary: lines[0].text, lines, effectiveFrom: ctx.today, undoable: false, payload: { userIds: asked, expected: to.length } });
      return { data: { prepared: true, title, audience: to.length, note: 'Nothing is sent until HR confirms.' }, proposalId, links: [{ label: 'Open app usage', view: 'appusage' }] };
    },
  },
  {
    name: 'prepare_close_contest',
    area: 'connect',
    acts: true,
    sendsNotice: true,
    label: (i) => `Prepared: close contest ${i.contest ?? ''}`,
    description: 'Prepare closing a live Connect contest now (Contests page, Close now). Closing sends its results push to everyone it was for within five minutes; the card shows that push word for word. contest: its id or words from its title. Cannot be undone.',
    input_schema: { type: 'object', properties: { contest: { type: 'string' } }, required: ['contest'] },
    api: { method: 'POST', path: '/admin/engagement/contests/x/close' },
    async run(ctx, i) {
      const want = str(i.contest, 120);
      const all = await listContests(ctx.org);
      const ws = words(want);
      const live = all.contests.filter((c) => c.status === 'live');
      const hit = live.find((c) => c.id === want) ?? live.find((c) => ws.length > 0 && ws.every((w) => `${c.name} ${c.title} ${c.task} ${c.question}`.toLowerCase().includes(w)));
      if (!hit) throw new Error(`No live contest matches "${want}". Live ones: ${live.map((c) => `${c.name}: ${c.title || c.task || c.question}`).join('; ') || 'none'}.`);
      const post = (await connectPosts().findOne({ id: hit.id, org: ctx.org })) as ConnectPost | null;
      if (!post) throw new Error('That contest is gone');
      const copy = resultsCopy(post);
      const pushOn = notifiesOrg(ctx.org) && (await lookForPush(ctx.org, 'contest_results')).look.enabled;
      const what = hit.title || hit.task || hit.question || hit.name;
      const title = `Close the contest "${what}" now`;
      const lines = [
        { text: `Close ${hit.name} "${what}" now (it was to close ${hit.closesAt ?? 'later'}). No more entries or votes after this.` },
        ...(copy && pushOn
          ? [
            { text: `Results push title: "${copy.title}"` },
            { text: `Results push text: "${copy.body}"` },
            { text: `To: ${copy.recipients.length} ${copy.recipients.length === 1 ? 'person' : 'people'}. When: within five minutes of confirming (the next notification slot).`, tone: 'info' as const },
          ]
          : [{ text: copy ? 'No results push goes out: results notifications are switched off for this company.' : 'Nobody took part, so no results push goes out.', tone: 'info' as const }]),
        { text: 'Closing cannot be undone.', tone: 'warn' as const },
      ];
      const proposalId = await propose(ctx, { kind: 'close_contest', area: 'connect', title, summary: lines[0].text, lines, effectiveFrom: ctx.today, undoable: false, payload: { id: hit.id, copy: copy && pushOn ? { title: copy.title, body: copy.body, count: copy.recipients.length } : null } });
      return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open contests', view: 'contests' }] };
    },
  },
);

defineExecutor('usage_reminder', {
  sendsNotice: true,
  async run(p) {
    const { userIds, expected } = p.payload as { userIds: string[]; expected: number };
    const { to } = await reminderAudience({ userId: p.userId, org: p.org }, { userIds });
    // The card named a count: refuse rather than send to a different number of people.
    if (to.length !== expected) throw new SuwiActionError(409, `The audience changed since this was prepared (${expected} → ${to.length}). Ask Suwi again.`);
    const r = await remindPeople({ userId: p.userId, org: p.org }, { userIds });
    return { message: `Sent the app reminder to ${r.sent} ${r.sent === 1 ? 'person' : 'people'}${r.skipped ? ` (${r.skipped} left out)` : ''}.` };
  },
});

defineExecutor('close_contest', {
  sendsNotice: true,
  async run(p) {
    const { id, copy } = p.payload as { id: string; copy: { title: string; body: string; count: number } | null };
    if (copy) {
      // The push must be the one the card showed, word for word.
      const post = (await connectPosts().findOne({ id, org: p.org })) as ConnectPost | null;
      const now = post ? resultsCopy(post) : null;
      if (!now || now.title !== copy.title || now.body !== copy.body || now.recipients.length !== copy.count) {
        throw new SuwiActionError(409, 'The results changed since this was prepared (new entries or votes). Ask Suwi again so the card shows the push that will go.');
      }
    }
    await closeContest(p.org, id);
    return { message: copy ? `Closed the contest. Its results push goes to ${copy.count} people within five minutes.` : 'Closed the contest.' };
  },
});
