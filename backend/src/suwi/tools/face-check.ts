// Face check from Suwi (Playbook: face-check-failures, face-check-reset), HR with the Face check page:
//  - face_check_status: who has set it up, who hasn't, and who failed lately (faceIdOverviewForAdmin and
//    listFaceChecksForAdmin, GET /admin/face-id and /admin/face-id/checks). No photos, no scores beyond a reason.
//  - prepare_reset_face: forget someone's face so they set it up again on their next punch (resetFaceIdForAdmin,
//    DELETE /admin/face-id/people/:userId); common after a phone change. No Undo: a face can only be set up
//    again by the person.
//  - prepare_face_check_settings (Playbook: face-check-settings): switch the face check at punch on or off for the
//    company (updateFaceIdSettingsForAdmin, PATCH /admin/face-id/settings). Strictness (the match and screen
//    thresholds) is a server setting, not the page's, so Suwi says so. Undo switches it back.
import { faceIdOverviewForAdmin, listFaceChecksForAdmin, resetFaceIdForAdmin, updateFaceIdSettingsForAdmin } from '../../services/face-id.service';
import { defineTools, num, str, SuwiLink } from '../tools';

const FACE_PAGE: SuwiLink = { label: 'Face check', view: 'faceid' };
import { defineExecutor, propose } from '../proposals';
import { findPerson } from './people';
import { isDate } from './team';

defineTools(
  {
    name: 'face_check_status',
    area: 'attendance',
    label: (i) => (i.failedOnly ? 'Failed face checks' : 'Face check set-up and failures'),
    description: "Face check (Face ID) for the company: whether it is on, who has set it up and who hasn't, and failed checks in a date range (default the last 7 days) with the reason (no face, didn't match, looked like a screen, matched a colleague). Filters: notSetUp true (only people who haven't set it up), failedOnly true, from/to (YYYY-MM-DD), person. Use for 'who failed face check this week', 'who hasn't set up face ID'. To let someone set it up again use prepare_reset_face.",
    input_schema: { type: 'object', properties: { notSetUp: { type: 'boolean' }, failedOnly: { type: 'boolean' }, from: { type: 'string' }, to: { type: 'string' }, person: { type: 'string' }, limit: { type: 'number' } } },
    api: { method: 'GET', path: '/admin/face-id' },
    async run(ctx, i) {
      const person = str(i.person) ? await findPerson(ctx, i.person) : null;
      const overview = await faceIdOverviewForAdmin(ctx.userId);
      const limit = num(i.limit, 25, 1, 300);
      const people = overview.people as { userId: string; name: string; department: string | null; enrolled: boolean; failedLast30Days: number; lastCheckAt: string | null }[];
      const notSetUp = people.filter((p) => !p.enrolled && (!person || p.userId === person.userId));
      const checks = i.notSetUp === true ? [] : await listFaceChecksForAdmin(ctx.userId, { from: isDate(i.from) ? i.from : undefined, to: isDate(i.to) ? i.to : undefined, ...(person ? { userId: person.userId } : {}) });
      const failed = checks.map((c) => ({ name: c.name, at: c.at.slice(0, 16).replace('T', ' '), kind: c.kind, reason: c.message, ...(c.matchedName ? { matchedColleague: c.matchedName } : {}) }));
      const failsBy = failed.reduce<Record<string, number>>((m, c) => ({ ...m, [c.name]: (m[c.name] ?? 0) + 1 }), {});
      return {
        data: {
          settings: overview.settings, setUp: overview.enrolledCount, people: people.length, notSetUpCount: notSetUp.length,
          ...(i.failedOnly === true ? {} : { notSetUp: notSetUp.slice(0, limit).map((p) => ({ name: p.name, department: p.department })) }),
          ...(i.notSetUp === true ? {} : { failedChecks: failed.length, failedByPerson: failsBy, recentFailures: failed.slice(0, limit) }),
          note: 'Times are UTC as the log keeps them. A reset is not a failure.',
        },
        tables: [
          ...(i.failedOnly !== true && notSetUp.length ? [{ title: 'Face check not set up', columns: ['Who', 'Department'], rows: notSetUp.slice(0, 300).map((p) => [p.name, p.department ?? '—']), report: FACE_PAGE }] : []),
          ...(i.notSetUp !== true && failed.length ? [{ title: 'Failed face checks', columns: ['Who', 'When', 'Check', 'Why'], rows: failed.slice(0, 300).map((c) => [c.name, c.at, c.kind, c.reason]), report: FACE_PAGE }] : []),
        ],
        links: [{ label: 'Open face check', view: 'faceid' }],
      };
    },
  },
  {
    name: 'prepare_reset_face',
    area: 'attendance',
    acts: true,
    label: (i) => `Prepared: reset ${i.person}'s face check`,
    description: "Prepare resetting ONE person's face check (Face check › Reset): their saved face is forgotten and they set it up again on their next punch, e.g. after a new phone or when checks keep failing for the right person. Changes nothing until HR confirms; there is no Undo (only the person can set their face up again).",
    input_schema: { type: 'object', properties: { person: { type: 'string', description: 'Name, employee ID or userId' } }, required: ['person'] },
    api: { method: 'DELETE', path: '/admin/face-id/people/x' },
    async run(ctx, i) {
      const person = await findPerson(ctx, i.person);
      const overview = await faceIdOverviewForAdmin(ctx.userId);
      const row = (overview.people as { userId: string; enrolled: boolean; failedLast30Days: number }[]).find((p) => p.userId === person.userId);
      const first = person.name.split(' ')[0];
      if (!row?.enrolled) return { data: { nothingToDo: true, message: `${person.name} hasn't set up face check, so there is nothing to reset.` } };
      const title = `Reset ${first}'s face check`;
      const proposalId = await propose(ctx, {
        kind: 'reset_face', area: 'attendance', title,
        summary: `${person.name}'s saved face is forgotten; ${first} sets it up again on the next punch.`,
        lines: [
          { text: `${first}'s saved face is deleted. On the next punch the app asks ${first} to set face check up again before punching.` },
          ...(row.failedLast30Days ? [{ text: `${row.failedLast30Days} failed check${row.failedLast30Days === 1 ? '' : 's'} in the last 30 days.`, tone: 'info' as const }] : []),
          { text: 'Past punches and checks are not changed.', tone: 'info' },
          { text: 'There is no Undo: only the person can set their face up again.', tone: 'warn' },
        ],
        effectiveFrom: ctx.today, undoable: false,
        payload: { userId: person.userId, name: person.name, byUserId: ctx.userId },
      });
      return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open face check', view: 'faceid' }] };
    },
  },
);

defineTools({
  name: 'prepare_face_check_settings',
  area: 'attendance',
  acts: true,
  label: (i) => `Prepared: face check at punch ${i.checkAtPunch === false ? 'off' : 'on'}`,
  description: "Prepare switching the company's face check at punch on or off (Face check › Settings): with it on, each app punch asks for the face (people set it up on their first punch). checkAtPunch true or false. How strict the match is (thresholds) is set on the server by Sowaka, not on the page: say so if HR asks to change strictness. Changes nothing until HR confirms; Undo switches it back.",
  input_schema: { type: 'object', properties: { checkAtPunch: { type: 'boolean' } }, required: ['checkAtPunch'] },
  api: { method: 'PATCH', path: '/admin/face-id/settings' },
  async run(ctx, i) {
    if (typeof i.checkAtPunch !== 'boolean') throw new Error('checkAtPunch must be true or false');
    const overview = await faceIdOverviewForAdmin(ctx.userId);
    const now = overview.settings.checkAtPunch;
    if (now === i.checkAtPunch) return { data: { nothingToDo: true, message: `Face check at punch is already ${now ? 'on' : 'off'}.` } };
    const on = i.checkAtPunch;
    const notSetUp = (overview.people as { enrolled: boolean }[]).filter((p) => !p.enrolled).length;
    const title = `Turn face check at punch ${on ? 'on' : 'off'}`;
    const proposalId = await propose(ctx, {
      kind: 'face_check_settings', area: 'attendance', title,
      summary: on ? 'Every app punch asks for the face from now on.' : 'App punches stop asking for the face from now on.',
      lines: [
        { text: on ? `Every app punch asks for the person's face from now on. ${notSetUp} of ${overview.people.length} haven't set it up yet: they set it up on their next punch.` : 'App punches stop asking for the face. Saved faces are kept, so turning it back on needs no new set-up.' },
        { text: 'Biometric-device and auto punches are not affected.', tone: 'info' },
        { text: `Undo turns it ${on ? 'off' : 'on'} again.`, tone: 'info' },
      ],
      effectiveFrom: ctx.today, undoable: true,
      payload: { byUserId: ctx.userId, to: on, from: now },
    });
    return { data: { prepared: true, title, notSetUp, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open face check', view: 'faceid' }] };
  },
});

defineExecutor('face_check_settings', {
  async run(p) {
    const { byUserId, to } = p.payload as { byUserId: string; to: boolean };
    await updateFaceIdSettingsForAdmin(byUserId, { checkAtPunch: to });
    return { message: `Face check at punch is ${to ? 'on' : 'off'}.` };
  },
  async undo(p) {
    const { byUserId, from } = p.payload as { byUserId: string; from: boolean };
    await updateFaceIdSettingsForAdmin(byUserId, { checkAtPunch: from });
    return `Face check at punch is ${from ? 'on' : 'off'} again.`;
  },
});

defineExecutor('reset_face', {
  async run(p) {
    const { userId, name, byUserId } = p.payload as { userId: string; name: string; byUserId: string };
    await resetFaceIdForAdmin(byUserId, userId);
    return { message: `${name}'s face check is reset: they set it up again on their next punch.` };
  },
});
