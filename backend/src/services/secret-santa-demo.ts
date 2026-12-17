/**
 * Sowaka Test's Secret Santa demo (features.secretSantaDemo): a set of its own
 * dummy people joined, each with a wishlist and a note, so HR's page looks like
 * an event in progress and Draw names now can be pressed. They are marked
 * `demo`, and Reset demo keeps them. Only for a company with the switch, and
 * never one with a trial or real people: refused otherwise.
 */
import { companies, santaEvents, santaMembers, users } from '../config/db';
import { giftsForBudget } from './secret-santa-rules';

const NOTES = [
  'Size M. No chocolates, please!',
  'I love green tea and anything for my desk.',
  'Plants are always welcome. Nothing scented.',
  'Big coffee person. Mugs never go wrong.',
  'Into board games lately. Surprise me!',
  'Anything handmade makes my day.',
  'Size L for anything to wear.',
  'Books or a journal would be lovely.',
  'No sweets please, trying to cut down.',
  'Something for my morning run?',
];
/** Names that are test fixtures rather than people, left out of the demo. */
const NOT_A_PERSON = /load ?test|^test|demo|dummy|sample|\bhr\b|admin|manager|joiner/i;

/** How many demo colleagues a new demo event starts with. */
export const DEMO_PEOPLE = 10;

/**
 * Joins up to `count` of the company's own dummy people to the event, each with a wishlist in its
 * budget and a note, marked `demo`. The same people each time (by name), skipping anyone already
 * answered. Returns who was added. Callers decide whether the company may have a demo.
 */
export async function addDemoPeople(org: string, event: { id: string; budget: number }, count: number, write = true) {
  const existing = await santaMembers().countDocuments({ eventId: event.id, demo: true });
  const need = Math.max(0, count - existing);
  const taken = new Set((await santaMembers().find({ eventId: event.id }, { projection: { _id: 0, userId: 1 } }).toArray()).map((m) => m.userId));
  const pool = await users()
    .find(
      { org, lifecycleStatus: { $nin: ['offboarded', 'terminated'] }, hiddenFromDirectory: { $ne: true }, dashboardAccess: { $ne: true }, email: /@sowaka\.test$/i },
      { projection: { _id: 0, userId: 1, name: 1, department: 1 } },
    )
    .sort({ name: 1 })
    .toArray();
  const picked = pool.filter((p) => !taken.has(p.userId) && !NOT_A_PERSON.test(p.name)).slice(0, need);
  const gifts = giftsForBudget(event.budget).map((g) => g.id);
  const now = new Date();
  const added: { name: string; department?: string; wishes: number }[] = [];
  for (const [i, person] of picked.entries()) {
    // Three to five hearts each, different for everyone, from what the budget allows.
    const n = 3 + (i % 3);
    const picks = gifts.length ? Array.from({ length: n }, (_, k) => gifts[(i * 3 + k * 2) % gifts.length]).filter((id, k, all) => all.indexOf(id) === k) : [];
    added.push({ name: person.name, department: person.department, wishes: picks.length });
    if (write) {
      await santaMembers().updateOne(
        { eventId: event.id, userId: person.userId },
        { $set: { org, state: 'in', picks, customs: [], note: NOTES[i % NOTES.length], joinedAt: now, updatedAt: now, demo: true } },
        { upsert: true },
      );
    }
  }
  return { existing, added };
}

export async function seedDemo(org: string, count: number, dry: boolean): Promise<string> {
  const company = await companies().findOne({ id: org }, { projection: { _id: 0, id: 1, features: 1, trial: 1 } });
  if (!company) return `No company "${org}"`;
  if (company.trial || org !== 'sowaka') return `Refused: the demo is only for Sowaka Test (sowaka), not "${org}".`;
  const event = await santaEvents().findOne({ org, active: true }, { projection: { _id: 0 } });
  if (!event) return 'Set up Secret Santa on the dashboard first: there is no event.';
  const { existing, added } = await addDemoPeople(org, event, count, !dry);
  const lines = [`event ${event.id} (budget ₹${event.budget}); demo people already: ${existing}; adding ${added.length}`];
  for (const a of added) lines.push(`  ${a.name}${a.department ? ` (${a.department})` : ''}: ${a.wishes} wishes, note`);
  if (!dry) await companies().updateOne({ id: org }, { $set: { 'features.secretSantaDemo': true } });
  lines.push(dry ? '(dry run: nothing written)' : `written; features.secretSantaDemo on for ${org}`);
  return lines.join('\n');
}
