/**
 * Team sign-up (catalog key `team-signup`), run on the server:
 *
 *   node --env-file=.env --import tsx src/scripts/team-signup.ts create convrse "Christmas Eve" 2026-12-23T18:30:00+05:30
 *   node --env-file=.env --import tsx src/scripts/team-signup.ts show convrse
 *   node --env-file=.env --import tsx src/scripts/team-signup.ts close convrse     (closes now and regroups)
 *   node --env-file=.env --import tsx src/scripts/team-signup.ts undo convrse     (deletes the company's newest event and its teams)
 */
import { closeDb, connectDb, getDb } from '../config/db';
import { createEvent, currentEvent, groupEvent, overview } from '../services/team-signup.service';

async function main() {
  const [command, org, ...rest] = process.argv.slice(2);
  if (!command || !org) throw new Error('Usage: team-signup.ts create|show|close|undo <org> ...');
  await connectDb();
  if (command === 'create') {
    const [title, closes] = rest;
    const closesAt = new Date(closes ?? '');
    if (!title || Number.isNaN(closesAt.getTime())) throw new Error('create <org> <title> <closes ISO time>');
    const event = await createEvent(org, title, closesAt);
    console.log('Created', event);
  } else if (command === 'show') {
    const data = await overview(org);
    if (!data) return console.log('No event');
    console.log(data.event);
    for (const team of data.teams) console.log(`${team.office || 'no office'} | ${team.name} (${team.code}) ${team.members.length}: ${team.members.join(', ')}`);
    console.log('Without a team:', data.loose.length, data.loose.join(', '));
  } else if (command === 'close') {
    const event = await currentEvent(org);
    if (!event) throw new Error('No event');
    await getDb().collection('team_signup_events').updateOne({ id: event.id }, { $set: { closesAt: new Date() } });
    console.log('Regrouped:', await groupEvent(event.id));
  } else if (command === 'undo') {
    const event = await currentEvent(org);
    if (!event) return console.log('No event');
    const db = getDb();
    await db.collection('team_signup_people').deleteMany({ eventId: event.id });
    await db.collection('team_signup_teams').deleteMany({ eventId: event.id });
    await db.collection('team_signup_events').deleteOne({ id: event.id });
    console.log('Deleted', event.id);
  } else throw new Error(`Unknown command ${command}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closeDb().finally(() => process.exit(process.exitCode ?? 0)));
