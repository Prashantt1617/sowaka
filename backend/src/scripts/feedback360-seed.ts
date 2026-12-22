/**
 * Demo data for Grow › Received in the Sowaka Test company (`sowaka`) only.
 *
 *   node --env-file=.env --import tsx src/scripts/feedback360-seed.ts --user someone@x.com [--user …]          (dry run)
 *   node --env-file=.env --import tsx src/scripts/feedback360-seed.ts --user someone@x.com --apply
 *   node --env-file=.env --import tsx src/scripts/feedback360-seed.ts --undo
 *
 * Writes HR settings (manager 35%, team 35%, stakeholders 30%, collaborators 20% once 3 reply;
 * minimum 3 replies) if the company has none, windows for the last five months and this one, and
 * for each person: who reviews them, their replies and Suwi's summaries for the latest closed
 * month. The manager's part is the person's real monthly reviews, so none are written.
 * Every document carries `seed: 'feedback360-demo'`, which --undo removes.
 *
 * It does NOT switch features.feedback360 on: that is a product decision, made separately.
 */
import { closeDb, companies, connectDb, feedback360Replies, feedback360Reviewers, feedback360Settings, feedback360Summaries, feedback360Windows, users } from '../config/db';
import { DEMO_TAG, demoReplies, demoSettings, demoSummaries, demoWindows, monthBefore } from './feedback360-demo-data';

const ORG = 'sowaka';
const args = process.argv.slice(2);
const apply = args.includes('--apply');
const undo = args.includes('--undo');
const emails = args.flatMap((a, i) => (a === '--user' && args[i + 1] ? [args[i + 1].toLowerCase()] : []));
const tag = { seed: DEMO_TAG };
const active = { lifecycleStatus: { $nin: ['offboarded', 'terminated'] } };

(async () => {
  await connectDb();
  const company = await companies().findOne({ id: ORG }, { projection: { _id: 0, id: 1, name: 1, 'features.feedback360': 1 } });
  if (!company) throw new Error(`company ${ORG} not found`);
  console.log(`${company.name} (${ORG}), feedback360 ${company.features?.feedback360 ? 'ON' : 'off'}`);

  if (undo) {
    const out = await Promise.all([
      feedback360Settings().deleteMany({ org: ORG, ...tag } as never),
      feedback360Windows().deleteMany({ org: ORG, ...tag } as never),
      feedback360Reviewers().deleteMany({ org: ORG, ...tag } as never),
      feedback360Replies().deleteMany({ org: ORG, ...tag } as never),
      feedback360Summaries().deleteMany({ org: ORG, ...tag } as never),
    ]);
    console.log('removed', ['settings', 'windows', 'reviewers', 'replies', 'summaries'].map((n, i) => `${n} ${out[i].deletedCount}`).join(', '));
    await closeDb();
    return;
  }
  if (!emails.length) throw new Error('name at least one person with --user <email>');

  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 3_600_000).toISOString();
  const current = ist.slice(0, 7);
  const closed = [5, 4, 3, 2, 1].map((b) => monthBefore(current, b));
  const everyone = await users().find({ org: ORG, ...active } as never, { projection: { _id: 0, userId: 1, name: 1, email: 1, managerUserId: 1 } }).sort({ name: 1 }).toArray();

  const settings = await feedback360Settings().findOne({ org: ORG });
  const haveWindows = new Set((await feedback360Windows().find({ org: ORG }).toArray()).map((w) => w.period));
  const windows = demoWindows(ORG, [...closed, current], now).filter((w) => !haveWindows.has(w.period));
  const reviewers = [];
  const replies = [];
  const summaries = [];
  for (const email of emails) {
    const me = everyone.find((u) => u.email.toLowerCase() === email);
    if (!me) throw new Error(`${email} is not an active person in ${ORG}`);
    const team = everyone.filter((u) => u.managerUserId === me.userId).map((u) => u.userId);
    const others = everyone.filter((u) => u.userId !== me.userId && u.userId !== me.managerUserId && !team.includes(u.userId));
    const people = { subjectUserId: me.userId, team, stakeholders: others.slice(0, 4).map((u) => u.userId), collaborators: others.slice(4, 7).map((u) => u.userId) };
    const built = demoReplies(ORG, people, closed, now);
    reviewers.push(...built.reviewers);
    replies.push(...built.replies);
    summaries.push(...demoSummaries(ORG, me.userId, closed[closed.length - 1], ['manager', 'team', 'stakeholders', 'collaborators'], now));
    console.log(`${me.name}: team ${team.length}, stakeholders ${people.stakeholders.length}, collaborators ${people.collaborators.length}; ${built.replies.length} replies over ${closed[0]}…${closed[closed.length - 1]}`);
  }
  console.log(`settings: ${settings ? 'kept (the company has its own)' : 'will add the demo settings'}; windows to add: ${windows.map((w) => w.period).join(', ') || 'none'}`);
  console.log(`reviewers ${reviewers.length}, replies ${replies.length}, summaries ${summaries.length}`);
  if (!apply) {
    console.log('\ndry run: nothing written (add --apply)');
    await closeDb();
    return;
  }
  if (!settings) await feedback360Settings().insertOne({ ...demoSettings(ORG, now), ...tag } as never);
  if (windows.length) await feedback360Windows().insertMany(windows.map((w) => ({ ...w, ...tag })) as never[]);
  const subjects = emails.map((e) => everyone.find((u) => u.email.toLowerCase() === e)!.userId);
  // A rerun replaces this seed's documents for the same people, and leaves anything real alone.
  await Promise.all([
    feedback360Reviewers().deleteMany({ org: ORG, subjectUserId: { $in: subjects }, ...tag } as never),
    feedback360Replies().deleteMany({ org: ORG, subjectUserId: { $in: subjects }, ...tag } as never),
    feedback360Summaries().deleteMany({ org: ORG, subjectUserId: { $in: subjects }, ...tag } as never),
  ]);
  if (reviewers.length) await feedback360Reviewers().insertMany(reviewers.map((d) => ({ ...d, ...tag })) as never[]);
  if (replies.length) await feedback360Replies().insertMany(replies.map((d) => ({ ...d, ...tag })) as never[]);
  if (summaries.length) await feedback360Summaries().insertMany(summaries.map((d) => ({ ...d, ...tag })) as never[]);
  console.log('\nwritten');
  await closeDb();
})().catch(async (error) => {
  console.error(error);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
