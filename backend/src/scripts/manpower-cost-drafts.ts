/**
 * Manpower costing: make or refresh the current month's pay run draft now, without waiting for the
 * nightly job (manpowerCostDrafts.service). Only companies with manpower costing on; only a draft
 * is ever touched.
 *   node dist/scripts/manpower-cost-drafts.js            every company with the switch on
 *   node dist/scripts/manpower-cost-drafts.js --org <id> one of them
 */
import { companies, connectDb } from '../config/db';
import { istMonth, refreshMonthDraft, runManpowerCostDrafts } from '../services/manpowerCostDrafts.service';

(async () => {
  await connectDb();
  const at = process.argv.indexOf('--org');
  const org = at > 0 ? process.argv[at + 1] : '';
  const now = new Date();
  if (!org) {
    console.log(istMonth(now), JSON.stringify(await runManpowerCostDrafts(now)));
  } else {
    const company = await companies().findOne({ id: org }, { projection: { _id: 0, 'features.manpowerCosting': 1 } });
    if (company?.features?.manpowerCosting !== true) throw new Error(`manpower costing is not on for ${org}`);
    const started = Date.now();
    console.log(org, istMonth(now), await refreshMonthDraft(org, istMonth(now)), `${Math.round((Date.now() - started) / 1000)} s`);
  }
  process.exit(0);
})().catch((error) => { console.error(error); process.exit(1); });
