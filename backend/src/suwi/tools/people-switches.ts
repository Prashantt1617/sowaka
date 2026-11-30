// Two settings pages Suwi could read but not change (Playbook: overtime-eligibility, exit-settings):
//  - prepare_overtime_eligibility: PATCH /admin/employees/:userId/overtime-eligibility (admin.service
//    setOvertimeEligibilityForAdmin). Undo flips each person back.
//  - prepare_exit_settings: PUT /admin/exit-settings (exit.service setExitSettings). These rules decide how a
//    leaver's last month is paid and settled, so it moves pay: off unless SUWI_PAY_ACTIONS lists the company.
//    Undo saves the rules back as they were.
import { users } from '../../config/db';
import { setOvertimeEligibilityForAdmin } from '../../services/admin.service';
import { exitSettings, setExitSettings } from '../../services/exit.service';
import { defineTools, str } from '../tools';
import { defineExecutor, propose } from '../proposals';
import { findPerson, roster } from './people';

defineTools(
  {
    name: 'prepare_overtime_eligibility',
    area: 'attendance',
    acts: true,
    label: (i) => `Prepared: overtime ${i.eligible === false ? 'off' : 'on'} for ${Array.isArray(i.people) ? i.people.length : 0} people`,
    description: 'Prepare turning overtime on or off for one or more people (Employees › Overtime eligible): people (names or employee ids), eligible true/false. Someone not eligible cannot ask for overtime in the app. Changes nothing until HR confirms; Undo puts each back.',
    input_schema: { type: 'object', properties: { people: { type: 'array', items: { type: 'string' } }, eligible: { type: 'boolean' } }, required: ['people', 'eligible'] },
    api: { method: 'PATCH', path: '/admin/employees/x/overtime-eligibility' },
    async run(ctx, i) {
      if (typeof i.eligible !== 'boolean') throw new Error('Say whether overtime should be on (true) or off (false)');
      const names = Array.isArray(i.people) ? i.people.map((x) => str(x, 120)).filter(Boolean) : [];
      if (!names.length) throw new Error('Name at least one person');
      const all = await roster(ctx);
      const found = [];
      for (const n of names) found.push(await findPerson(ctx, n, all));
      const now = await users().find({ org: ctx.org, userId: { $in: found.map((p) => p.userId) } }, { projection: { _id: 0, userId: 1, overtimeEligible: 1 } }).toArray();
      const was = new Map(now.map((u) => [u.userId, u.overtimeEligible === true]));
      const change = found.filter((p) => was.get(p.userId) !== i.eligible);
      const same = found.filter((p) => was.get(p.userId) === i.eligible);
      if (!change.length) return { data: { nothingToDo: true, message: `Overtime is already ${i.eligible ? 'on' : 'off'} for ${same.map((p) => p.name).join(', ')}.` } };
      const title = `Turn overtime ${i.eligible ? 'on' : 'off'} for ${change.length} ${change.length === 1 ? 'person' : 'people'}`;
      const lines = [
        { text: `${change.map((p) => p.name).join(', ')}: overtime ${i.eligible ? 'on' : 'off'}.` },
        ...(same.length ? [{ text: `Already ${i.eligible ? 'on' : 'off'}: ${same.map((p) => p.name).join(', ')}.`, tone: 'info' as const }] : []),
        { text: i.eligible ? 'They can ask for overtime in the app from now on.' : 'They can no longer ask for overtime; requests already made stay as they are.', tone: 'info' as const },
        { text: 'Undo puts each back.', tone: 'info' as const },
      ];
      const proposalId = await propose(ctx, {
        kind: 'overtime_eligibility', area: 'attendance', title, summary: lines[0].text, lines, effectiveFrom: ctx.today, undoable: true,
        preview: { field: 'Overtime', rows: change.map((p) => ({ name: p.name, current: was.get(p.userId) ? 'on' : 'off', next: i.eligible ? 'on' : 'off' })), skipped: same.map((p) => ({ who: p.name, reason: `already ${i.eligible ? 'on' : 'off'}` })) },
        payload: { eligible: i.eligible, people: change.map((p) => ({ userId: p.userId, name: p.name, was: was.get(p.userId) === true })) },
      });
      return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId };
    },
  },
  {
    name: 'prepare_exit_settings',
    area: 'people',
    acts: true,
    movesPay: true,
    label: () => 'Prepared: exit settings',
    description: 'Prepare changing the exit settings (Setup › Exit settings): noticeDays (default notice period, 0–365, null clears), notice { recoveryBasis, noticePayBasis, leaveCoversShortfall, teamNoticeDays }, kinds { resigned|terminated|absconded|retired|other: { rule: value } or null for the default }. Dashboard admins only. Changes nothing until HR confirms; Undo saves the old settings back.',
    input_schema: { type: 'object', properties: { noticeDays: { type: ['number', 'null'] }, notice: { type: 'object' }, kinds: { type: 'object' } } },
    api: { method: 'PUT', path: '/admin/exit-settings' },
    async run(ctx, i) {
      if (ctx.user.dashboardAdmin !== true) throw new Error('Only a dashboard admin can change the exit settings');
      const body: Record<string, unknown> = {};
      if (i.noticeDays !== undefined) body.noticeDays = i.noticeDays;
      if (i.notice && typeof i.notice === 'object') body.notice = i.notice;
      if (i.kinds && typeof i.kinds === 'object') body.kinds = i.kinds;
      if (!Object.keys(body).length) throw new Error('Say what to change: noticeDays, notice or kinds');
      const s = await exitSettings(ctx.userId);
      const before = {
        noticeDays: s.noticeDays,
        notice: s.notice,
        kinds: Object.fromEntries(s.kinds.map((k) => [k.kind, k.isDefault ? null : k.rules])),
      };
      const show = (v: unknown) => (v === null || v === undefined ? 'default' : typeof v === 'object' ? JSON.stringify(v) : String(v));
      const lines: { text: string; tone?: 'info' | 'warn' }[] = [];
      if (body.noticeDays !== undefined) lines.push({ text: `Notice period: ${show(before.noticeDays)} → ${show(body.noticeDays)} days` });
      for (const [k, v] of Object.entries((body.notice ?? {}) as Record<string, unknown>)) lines.push({ text: `${k}: ${show((before.notice as unknown as Record<string, unknown>)?.[k])} → ${show(v)}` });
      for (const [k, v] of Object.entries((body.kinds ?? {}) as Record<string, unknown>)) {
        const cur = s.kinds.find((x) => x.kind === k)?.rules as Record<string, unknown> | undefined;
        if (v === null) lines.push({ text: `${k}: back to Sowaka's defaults` });
        else for (const [r, val] of Object.entries(v as Record<string, unknown>)) lines.push({ text: `${k} › ${r}: ${show(cur?.[r])} → ${show(val)}` });
      }
      lines.push({ text: 'These rules decide how leavers recorded from now on are paid and settled; exits already recorded keep theirs.', tone: 'warn' });
      lines.push({ text: 'Undo saves the old settings back.', tone: 'info' });
      const title = 'Change the exit settings';
      const proposalId = await propose(ctx, { kind: 'exit_settings', area: 'people', title, summary: lines[0].text, lines, effectiveFrom: ctx.today, undoable: true, payload: { body, before } });
      return { data: { prepared: true, title, note: 'Nothing changes until HR confirms.' }, proposalId, links: [{ label: 'Open Exit settings', view: 'exitsettings' }] };
    },
  },
);

defineExecutor('overtime_eligibility', {
  async run(p) {
    const { eligible, people } = p.payload as { eligible: boolean; people: { userId: string; name: string }[] };
    for (const x of people) await setOvertimeEligibilityForAdmin(p.userId, x.userId, eligible);
    return { message: `Overtime ${eligible ? 'on' : 'off'} for ${people.map((x) => x.name).join(', ')}.` };
  },
  async undo(p) {
    const { people } = p.payload as { people: { userId: string; name: string; was: boolean }[] };
    for (const x of people) await setOvertimeEligibilityForAdmin(p.userId, x.userId, x.was);
    return `Put overtime back for ${people.length} ${people.length === 1 ? 'person' : 'people'}.`;
  },
});

defineExecutor('exit_settings', {
  movesPay: true,
  async run(p) {
    const { body } = p.payload as { body: Record<string, unknown> };
    await setExitSettings(p.userId, body);
    return { message: 'Saved the exit settings.' };
  },
  async undo(p) {
    const { before } = p.payload as { before: Record<string, unknown> };
    await setExitSettings(p.userId, before);
    return 'Put the exit settings back as they were.';
  },
});
