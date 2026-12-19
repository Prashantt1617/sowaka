/**
 * Sowaka ERP's pages worked out again in the background warm-up (engagement-warmup.service round), so they
 * open at once: ERP home, the month Accounts opens on, the people pickers, and the list each ERP page opens
 * on with the forms' pickers. Only for companies with ERP switched on.
 *
 * The keys are the ones the routes use (routes/erp.routes.ts listAskOf: kinds sorted, then q, status, itemId,
 * limit; the dashboard asks every list with limit 1000), so a warmed answer is the one a page is served.
 */
import { refreshLifecycle } from './lifecycle/readCache';
import { yieldToLive } from './background-pace';
import { accounts, erpOn, erpPeople, lastClosedMonth, listDocs, summary, type ErpKind, type ListAsk } from './erp.service';

const ask = (...kinds: ErpKind[]): ListAsk => ({ kinds: [...kinds].sort(), q: '', status: '', itemId: '', limit: 1000 });

/** The lists the pages open on (Sales, Purchases, Inventory, Manufacturing and its tiles) and the forms' pickers. */
export const WARM_LISTS: ListAsk[] = [
  ask('invoice'), ask('po'), ask('item'), ask('workorder'), ask('workorder', 'qc'),
  ask('customer'), ask('vendor'), ask('bom'), ask('warehouse'),
];

export async function warmErp(org: string, stopping: () => boolean): Promise<Record<string, number | string>> {
  const took: Record<string, number | string> = {};
  if (!(await erpOn(org))) return took;
  const m = lastClosedMonth();
  const steps: [string, () => Promise<unknown>][] = [
    ['erp-summary', () => refreshLifecycle(org, 'erp-summary', null, () => summary(org))],
    ['erp-accounts', () => refreshLifecycle(org, 'erp-accounts', { m }, () => accounts(org, m))],
    ['erp-people', () => refreshLifecycle(org, 'erp-list', { people: true }, () => erpPeople(org))],
    ...WARM_LISTS.map((a): [string, () => Promise<unknown>] => [`erp-${a.kinds.join('+')}`, () => refreshLifecycle(org, 'erp-list', a, () => listDocs(org, a))]),
  ];
  for (const [name, run] of steps) {
    if (stopping()) break;
    // Live requests first (background-pace.ts).
    await yieldToLive(stopping);
    const t0 = Date.now();
    try {
      await run();
      took[name] = Date.now() - t0;
    } catch (error) {
      took[name] = `failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200);
    }
  }
  return took;
}
