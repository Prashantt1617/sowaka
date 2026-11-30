// Requests review: what is overdue, what is waiting on which manager, and
// which leave requests look safe to approve (enough balance, no clash in the
// team, HR's turn to decide). Plus the first action in this area: reminding
// the managers who haven't acted, with the same push and inbox entry Sowaka
// sends them on Tuesdays and Thursdays. A notification can't be unsent, so
// the card says so and offers no Undo.
import { users } from '../../config/db';
import { notifyUsers } from '../../services/notification.service';
import { defineTools, num, str, SuwiContext, SuwiLink, SuwiTable } from '../tools';
import { LIGHT_USER } from '../toolCache';
import { defineExecutor, propose } from '../proposals';
import { Check, leaveSafety, managerStepCheck, ownRequestCheck, OVERDUE_DAYS } from '../insight';
import { pendingRows, PendingRow, REQUEST_LINKS } from './requests';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const STEP_KIND = { leave: 'leave', overtime: 'overtime', correction: 'correction', checkin: 'correction' } as const;

/** Each pending request with whose call it is: a manager who hasn't acted, or HR. */
async function withApprover(ctx: SuwiContext, rows: PendingRow[]) {
  const people = await users().find({ org: ctx.org, userId: { $in: [...new Set(rows.map((r) => r.userId))] } }, { projection: LIGHT_USER }).toArray();
  const byId = new Map(people.map((p) => [p.userId, p]));
  const cache = new Map<string, Promise<Check & { managerUserId?: string; managerName?: string }>>();
  return Promise.all(rows.map(async (r) => {
    const employee = byId.get(r.userId);
    if (r.type === 'claim' || !employee) return { ...r, waitingOn: 'HR' as const, managerUserId: undefined as string | undefined, managerName: undefined as string | undefined };
    const key = `${r.userId}|${STEP_KIND[r.type]}`;
    if (!cache.has(key)) cache.set(key, managerStepCheck(employee, STEP_KIND[r.type], r.submitted, ctx.today));
    const step = await cache.get(key)!;
    return { ...r, waitingOn: step.managerUserId ? ('manager' as const) : ('HR' as const), managerUserId: step.managerUserId, managerName: step.managerName };
  }));
}

/** Managers with requests waiting on them: how many, the oldest, which kinds. */
function byManager(rows: Awaited<ReturnType<typeof withApprover>>) {
  const groups = new Map<string, { managerUserId: string; manager: string; count: number; oldestDays: number; leave: number; overtime: number; attendance: number }>();
  for (const r of rows) {
    if (!r.managerUserId) continue;
    const g = groups.get(r.managerUserId) ?? { managerUserId: r.managerUserId, manager: r.managerName ?? 'Manager', count: 0, oldestDays: 0, leave: 0, overtime: 0, attendance: 0 };
    g.count += 1; g.oldestDays = Math.max(g.oldestDays, r.daysWaiting);
    if (r.type === 'leave') g.leave += 1; else if (r.type === 'overtime') g.overtime += 1; else g.attendance += 1;
    groups.set(r.managerUserId, g);
  }
  return [...groups.values()].sort((a, b) => b.oldestDays - a.oldestDays);
}

type KeptBundle = { pending: PendingRow[]; approvers: Record<string, { managerUserId?: string; managerName?: string }>; leaveSafe: { safe: (PendingRow & { checks: string[] })[]; checkFirst: (PendingRow & { issues: string[] })[] } };
const TYPE_OF: Record<string, PendingRow['type']> = { leave: 'leave', overtime: 'overtime', corrections: 'correction', checkins: 'checkin', claims: 'claim' };

/** review_requests from the kept bundle: the same answer as the full read, narrowed to what this viewer may see. */
async function fromKept(ctx: SuwiContext, kept: KeptBundle, o: { type: string; forPerson: (r: PendingRow) => boolean; limit: number; show: number }) {
  const { pendingFor } = await import('../orgData');
  const kind = o.type ? TYPE_OF[o.type] : null;
  const visible = pendingFor(ctx.user, kept.pending).filter((r) => (!kind || r.type === kind) && o.forPerson(r));
  const ids = new Set(visible.map((r) => `${r.type}:${r.id}`));
  const rows = visible.map((r) => {
    const a = kept.approvers[`${r.type}:${r.id}`];
    return { ...r, waitingOn: a?.managerUserId ? ('manager' as const) : ('HR' as const), managerUserId: a?.managerUserId, managerName: a?.managerName };
  }).sort((a, b) => b.daysWaiting - a.daysWaiting);
  const brief = (r: (typeof rows)[number]) => ({ type: r.type, id: r.id, userId: r.userId, name: r.name, what: r.what, dates: r.dates, daysWaiting: r.daysWaiting, waitingOn: r.waitingOn === 'manager' ? r.managerName : 'HR' });
  const overdue = rows.filter((r) => r.daysWaiting >= o.limit);
  const counts = rows.reduce<Record<string, number>>((m, x) => ({ ...m, [x.type]: (m[x.type] ?? 0) + 1 }), {});
  const byKey = new Map(rows.map((r) => [`${r.type}:${r.id}`, r]));
  // The bundle's checks were made with no viewer: the asker's own request is never "safe" for them.
  const own = ownRequestCheck.text;
  const safe = kept.leaveSafe.safe.filter((r) => ids.has(`leave:${r.id}`) && r.userId !== ctx.userId).map((r) => ({ ...brief(byKey.get(`leave:${r.id}`)!), checks: r.checks }));
  const checkFirst = [
    ...kept.leaveSafe.safe.filter((r) => ids.has(`leave:${r.id}`) && r.userId === ctx.userId).map((r) => ({ ...brief(byKey.get(`leave:${r.id}`)!), issues: [own] })),
    ...kept.leaveSafe.checkFirst.filter((r) => ids.has(`leave:${r.id}`)).map((r) => ({ ...brief(byKey.get(`leave:${r.id}`)!), issues: r.userId === ctx.userId ? [own, ...r.issues] : r.issues })),
  ];
  return {
    data: {
      overdueLimitDays: o.limit,
      note: `Sowaka has no escalation setting: nothing moves to HR by itself; approvers get a reminder on Tuesdays and Thursdays. Overdue here means waiting ${o.limit} days or more.`,
      total: rows.length, counts,
      overdue: { count: overdue.length, rows: overdue.slice(0, o.show).map(brief) },
      waitingOnManagers: byManager(rows),
      waitingOnHr: rows.filter((r) => r.waitingOn === 'HR').length,
      ...(!o.type || o.type === 'leave' ? { leave: { safeToApprove: safe.slice(0, o.show), checkFirst: checkFirst.slice(0, o.show), checked: safe.length + checkFirst.length, note: 'Safe means: balance covers it, no one in the same department is on approved leave for those dates, and it is HR\'s turn to decide. HR still decides.' } } : {}),
    },
    tables: overdue.length ? [overdueTable(overdue, o.limit)] : undefined,
    links: Object.entries(REQUEST_LINKS).filter(([k]) => !o.type || o.type === k).map(([, l]) => l),
  };
}

/** The overdue pile as the panel's table; one type's pile opens on that type's pending page. */
const ROW_PAGE: Record<string, string> = { leave: 'leave', overtime: 'overtime', correction: 'corrections', checkin: 'checkins', claim: 'claims' };
function overdueTable(overdue: (PendingRow & { waitingOn: 'manager' | 'HR'; managerName?: string })[], limit: number): SuwiTable {
  const types = [...new Set(overdue.map((r) => ROW_PAGE[r.type] ?? r.type))];
  const page: SuwiLink | undefined = types.length === 1 ? REQUEST_LINKS[types[0]] : undefined;
  return {
    title: `Overdue (waiting ${limit}+ days)`, columns: ['Who', 'What', 'Dates', 'Waiting', 'With'],
    rows: overdue.slice(0, 50).map((r) => [r.name, r.what, r.dates, `${r.daysWaiting} d`, r.waitingOn === 'manager' ? r.managerName ?? 'Manager' : 'HR']),
    ...(page ? { report: { ...page, label: page.label.replace(/^Open p/, 'P') } } : {}),
  };
}

defineTools(
  {
    name: 'review_requests',
    area: 'requests',
    label: (i) => `Requests overdue, waiting on managers and safe to approve${i.overdueDays ? ` (${i.overdueDays}-day limit)` : ''}`,
    description: `Review the pending pile: what is past the overdue limit (${OVERDUE_DAYS} days unless given; Sowaka has no escalation setting, managers are only reminded on Tuesdays and Thursdays), which managers have requests waiting on them, and which pending leave requests look safe to approve: enough balance this year, nobody in the same department off on overlapping dates, HR's turn to decide (no manager who still hasn't acted), and not the asker's own request. Each leave not on the safe list comes with what to check first. Optionally one type. For one person's request, pass their name or userId: it is much quicker.`,
    input_schema: { type: 'object', properties: { overdueDays: { type: 'number', description: `Days after which a request counts as overdue; default ${OVERDUE_DAYS}` }, type: { type: 'string', enum: ['leave', 'overtime', 'corrections', 'checkins', 'claims'] }, name: { type: 'string', description: "Only this person's requests (part of the name is enough)" }, userId: { type: 'string', description: "Only this person's requests" }, limit: { type: 'number' } } },
    api: { method: 'GET', path: '/admin/leaves' },
    async run(ctx, i) {
      const limit = num(i.overdueDays, OVERDUE_DAYS, 1, 365);
      const type = str(i.type);
      const onlyId = str(i.userId), onlyName = str(i.name).toLowerCase();
      const forPerson = (r: PendingRow) => (!onlyId || r.userId === onlyId) && (!onlyName || r.name.toLowerCase().includes(onlyName));
      // The company's kept bundle (orgData.ts: memory, then Redis) already has the waiting pile, each
      // request's approver and the leave checks: no database read at all. Only for the default overdue
      // limit (the bundle's checks used it); otherwise, or with nothing kept, the full read below.
      const { keptOrgSuwiDataAsync } = await import('../orgData');
      const kept = limit === OVERDUE_DAYS ? await keptOrgSuwiDataAsync(ctx.org, ctx.today, ctx.userId) : null;
      if (kept?.pending && kept.approvers && kept.leaveSafe) return fromKept(ctx, kept as KeptBundle, { type, forPerson, limit, show: num(i.limit, 15, 1, 100) });
      // Filter to one person before the checks: the leave checks are the slow part.
      const mine = (await pendingRows(ctx, type)).filter(forPerson);
      const rows = await withApprover(ctx, mine);
      rows.sort((a, b) => b.daysWaiting - a.daysWaiting);
      const show = num(i.limit, 15, 1, 100);
      const brief = (r: (typeof rows)[number]) => ({ type: r.type, id: r.id, userId: r.userId, name: r.name, what: r.what, dates: r.dates, daysWaiting: r.daysWaiting, waitingOn: r.waitingOn === 'manager' ? r.managerName : 'HR' });
      const overdue = rows.filter((r) => r.daysWaiting >= limit);
      const counts = rows.reduce<Record<string, number>>((m, x) => ({ ...m, [x.type]: (m[x.type] ?? 0) + 1 }), {});

      // Leave: the full checks, for the safe-to-approve list (the same function the "fine to approve" notice counts with).
      const leaveSafe = await leaveSafety(ctx.org, ctx.userId, ctx.today, rows.filter((r) => r.type === 'leave'), limit);
      const safe = leaveSafe.safe.map((r) => ({ ...brief(r), checks: r.checks }));
      const checkFirst = leaveSafe.checkFirst.map((r) => ({ ...brief(r), issues: r.issues }));
      return {
        data: {
          overdueLimitDays: limit,
          note: `Sowaka has no escalation setting: nothing moves to HR by itself; approvers get a reminder on Tuesdays and Thursdays. Overdue here means waiting ${limit} days or more.`,
          total: rows.length, counts,
          overdue: { count: overdue.length, rows: overdue.slice(0, show).map(brief) },
          waitingOnManagers: byManager(rows),
          waitingOnHr: rows.filter((r) => r.waitingOn === 'HR').length,
          ...(!type || type === 'leave' ? { leave: { safeToApprove: safe.slice(0, show), checkFirst: checkFirst.slice(0, show), checked: leaveSafe.checked, note: 'Safe means: balance covers it, no one in the same department is on approved leave for those dates, and it is HR\'s turn to decide. HR still decides.' } } : {}),
        },
        tables: overdue.length ? [overdueTable(overdue, limit)] : undefined,
        links: Object.entries(REQUEST_LINKS).filter(([k]) => !type || type === k).map(([, l]) => l),
      };
    },
  },
  {
    name: 'prepare_remind_request_managers',
    area: 'requests',
    acts: true,
    label: (i) => `Prepared: remind ${i.managerName ? String(i.managerName) : 'the managers'} about requests waiting on them`,
    description: `Prepare a reminder to the managers who have pending leave, overtime or attendance requests waiting on them for at least N days (default ${OVERDUE_DAYS}). The reminder covers all of a manager's pending requests unless a type is given. Changes nothing: it creates a "What will happen" card for HR to confirm. Each manager then gets the same push and inbox entry Sowaka sends on Tuesdays and Thursdays ("N requests waiting on you"). Optionally one manager by name. Cannot be undone once sent.`,
    input_schema: { type: 'object', properties: { minDaysWaiting: { type: 'number', description: `Only managers with a request waiting at least this many days; default ${OVERDUE_DAYS}. 0 means everyone with anything pending.` }, managerName: { type: 'string' }, type: { type: 'string', enum: ['leave', 'overtime', 'corrections'], description: 'Only this kind of request; default all three' } } },
    api: { method: 'POST', path: '/admin/leaves/remind' },
    async run(ctx, i) {
      const minDays = num(i.minDaysWaiting, OVERDUE_DAYS, 0, 365);
      const wanted = str(i.managerName).toLowerCase();
      const kind = ['leave', 'overtime', 'corrections'].includes(str(i.type)) ? str(i.type) : '';
      const rows = await withApprover(ctx, await pendingRows(ctx, kind));
      // Not the person asking: they can open their own inbox.
      const groups = byManager(rows).filter((g) => g.managerUserId !== ctx.userId && g.oldestDays >= minDays && (!wanted || g.manager.toLowerCase().includes(wanted)));
      if (!groups.length) return { data: { nothingToDo: true, message: wanted ? `No pending request is waiting on a manager called "${str(i.managerName)}"${minDays ? ` for ${minDays} days or more` : ''}.` : `No manager has a request waiting ${minDays ? `${minDays} days or more` : 'on them'}.` } };
      const parts = (g: (typeof groups)[number]) => [g.leave ? `${g.leave} leave` : '', g.overtime ? `${g.overtime} overtime` : '', g.attendance ? `${g.attendance} attendance` : ''].filter(Boolean).join(', ');
      const who = groups.length === 1 ? groups[0].manager : `${groups.length} managers`;
      const proposalId = await propose(ctx, {
        kind: 'remind_request_managers', area: 'requests', title: `Remind ${who} about requests waiting on them`,
        summary: `${groups.length === 1 ? `${groups[0].manager} gets` : `${groups.length} managers each get`} a push and an inbox entry saying how many requests are waiting on them, the oldest from ${Math.max(...groups.map((g) => g.oldestDays))} days ago. Nothing is approved or declined.`,
        lines: [
          ...groups.slice(0, 8).map((g) => ({ text: `${g.manager}: ${plural(g.count, 'request')} (${parts(g)}), oldest ${plural(g.oldestDays, 'day')}.`, why: 'These are their team\'s pending requests where the policy makes the reporting manager the approver, so only they, or an HR override, can close them.' })),
          ...(groups.length > 8 ? [{ text: `and ${groups.length - 8} more managers.` }] : []),
          { text: 'Each gets a push to their phone and an inbox entry: "N requests waiting on you", opening their inbox.', why: 'The same reminder Sowaka sends every Tuesday and Thursday at 14:00; this sends it now, once.' },
          { text: 'Cannot be undone: a notification can\'t be unsent.', tone: 'warn' as const },
        ],
        effectiveFrom: ctx.today, undoable: false, typeToConfirm: groups.length >= 5 ? String(groups.length) : undefined,
        payload: { byUserId: ctx.userId, dateKey: ctx.today, reminders: groups.map((g) => ({ managerUserId: g.managerUserId, manager: g.manager, count: g.count, leave: g.leave, overtime: g.overtime, attendance: g.attendance, oldestDays: g.oldestDays })) },
      });
      return { data: { prepared: true, title: `Remind ${who}`, managers: groups.map((g) => ({ manager: g.manager, requests: g.count, oldestDays: g.oldestDays })), note: 'Nothing is sent until HR presses Confirm on the card. It cannot be undone afterwards.' }, proposalId };
    },
  },
);

defineExecutor('remind_request_managers', {
  async run(p) {
    const { dateKey, reminders } = p.payload as { dateKey: string; reminders: { managerUserId: string; manager: string; count: number; leave: number; overtime: number; attendance: number; oldestDays: number }[] };
    const sent: string[] = [];
    for (const r of reminders) {
      const parts = [r.leave ? `${r.leave} leave` : '', r.overtime ? `${r.overtime} overtime` : '', r.attendance ? `${r.attendance} attendance` : '', r.oldestDays ? `oldest ${plural(r.oldestDays, 'day')} ago` : ''].filter(Boolean);
      await notifyUsers([r.managerUserId], {
        scenario: 'pending_requests_reminder',
        title: `${r.count} ${r.count === 1 ? 'request' : 'requests'} waiting on you`,
        body: parts.join(' · '),
        data: { destination: 'manage_leave', type: 'leave', view: 'inbox', dateKey, via: 'suwi' },
      });
      sent.push(r.manager);
    }
    return { message: `Reminded ${sent.length === 1 ? sent[0] : `${sent.length} managers (${sent.slice(0, 5).join(', ')}${sent.length > 5 ? '…' : ''})`}.` };
  },
});
