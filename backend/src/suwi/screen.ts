/**
 * What is on HR's screen when they ask: the page, its filters, and the person whose profile is open. The dashboard
 * sends it with the question ({ screen: { view, param, person: { userId, tab } } }); here it becomes one line for
 * the model, so "change his shift" with a profile open means that person, and "this month" on a filtered page
 * means the month shown.
 *
 * Nothing the browser says is trusted beyond ids: the person is looked up in this company (and, for a manager,
 * must be in their team), and the page's name comes from Sowaka's own help.
 */
import { users } from '../config/db';
import { APP_SCREENS, VIEWS } from './content/help';
import { inTeam, SuwiContext, str } from './tools';

const FILTERS = ['from', 'to', 'month', 'date', 'dept', 'status', 'q', 'mgrName'];
const TAB = /^[a-z_]{2,24}$/;

export async function screenNote(ctx: SuwiContext, raw: unknown): Promise<string> {
  if (!raw || typeof raw !== 'object') return '';
  const r = raw as { view?: unknown; param?: unknown; person?: { userId?: unknown; tab?: unknown } };
  const view = str(r.view, 40);
  const page = [...VIEWS, ...APP_SCREENS].find((v) => v.view === view);
  const parts: string[] = [];
  if (page) parts.push(`the ${page.title} page (${page.path})`);
  const userId = str(r.person?.userId, 64);
  if (userId) {
    const person = await users().findOne({ org: ctx.org, userId } as never, { projection: { _id: 0, name: 1, employeeId: 1, department: 1, designation: 1 } }).catch(() => null) as { name?: string; employeeId?: string; department?: string; designation?: string } | null;
    const mine = person ? await inTeam(ctx, userId).then(() => true, () => false) : false;
    if (person?.name && mine) {
      const tab = str(r.person?.tab, 24).toLowerCase();
      const about = [person.employeeId, person.designation, person.department].filter(Boolean).join(', ');
      parts.push(`with the profile of ${person.name} open (userId ${userId}${about ? `; ${about}` : ''})${TAB.test(tab) ? `, on its ${tab} tab` : ''}. "He", "she", "him", "her", "this person", "this employee" or a request that names nobody means ${person.name}, unless the chat names someone else`);
    }
  }
  const filters: string[] = [];
  for (const [k, v] of new URLSearchParams(str(r.param, 300))) if (FILTERS.includes(k) && v.trim()) filters.push(`${k === 'mgrName' ? 'manager' : k === 'dept' ? 'department' : k === 'q' ? 'search' : k} ${v.trim().slice(0, 60)}`);
  if (filters.length) parts.push(`${parts.length ? 'filtered' : 'a page filtered'} to ${filters.join(', ')} ("these", "this list", "this month" mean what is shown)`);
  return parts.length ? `On their screen: ${parts.join(', ')}.` : '';
}
