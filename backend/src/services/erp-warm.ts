/**
 * Sowaka ERP's board worked out again in the background warm-up (engagement-warmup.service round), so the
 * ERP pages open at once. Only for companies with ERP switched on. The key is the one routes/erp.routes.ts uses.
 */
import { refreshLifecycle } from './lifecycle/readCache';
import { yieldToLive } from './background-pace';
import { board, erpOn } from './erp.service';

export async function warmErp(org: string, stopping: () => boolean): Promise<Record<string, number | string>> {
  const took: Record<string, number | string> = {};
  if (!(await erpOn(org)) || stopping()) return took;
  await yieldToLive(stopping);
  const t0 = Date.now();
  try {
    await refreshLifecycle(org, 'erp-summary', null, () => board(org));
    took['erp-board'] = Date.now() - t0;
  } catch (error) {
    took['erp-board'] = `failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200);
  }
  return took;
}
