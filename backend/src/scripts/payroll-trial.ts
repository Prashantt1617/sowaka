/**
 * The free payroll offer (Dec 2026): a company set up for payroll from one sheet. A production change: the
 * database is shared, so ask first.
 *
 *   # The company, its admin and what a first run needs (services/payroll-trial-company.ts):
 *   node --env-file=.env --import tsx src/scripts/payroll-trial.ts company acme "Acme Ltd" \
 *     --admin-name "Asha Rao" --admin-email asha@acme.com [--admin-phone "98…"] [--note "…"] [--fixed-code]
 *   # --fixed-code lets every account there also sign in with 123456 (for a demo company).
 *
 *   # Every company made that way (the record to end their access from):
 *   node --env-file=.env --import tsx src/scripts/payroll-trial.ts companies
 *
 * Then HR signs in to <id>.getsowaka.com, opens Suwi, attaches the sheet and asks "set up payroll from this sheet".
 */
import { userInfo } from 'node:os';
import { closeDb, connectDb } from '../config/db';
import { createPayrollTrialCompany, payrollTrialCompanies } from '../services/payroll-trial-company';

const [command, org, ...flags] = process.argv.slice(2);

async function main() {
  await connectDb();
  if (command === 'companies') {
    const rows = await payrollTrialCompanies();
    if (rows.length === 0) console.log('no company has been set up for the payroll offer');
    for (const row of rows) {
      console.log(
        `${row.id} (${row.name}), ${row.createdAt.toISOString().slice(0, 10)}, contact ${row.contact.name} <${row.contact.email}>: ` +
          `${row.accounts} account${row.accounts === 1 ? '' : 's'}; payroll from a sheet ${row.on ? 'on' : 'OFF'}; email ${row.emailAllowed ? 'allowed' : 'NOT allowed'}; 123456 ${row.fixedCode ? 'accepted' : 'not accepted'}` +
          `${row.endedAt ? `; ended ${row.endedAt.toISOString().slice(0, 10)}` : ''}${row.note ? `; ${row.note}` : ''}`,
      );
    }
    return;
  }
  if (command === 'company') {
    const value = (name: string) => {
      const at = flags.indexOf(`--${name}`);
      return at >= 0 && flags[at + 1] && !flags[at + 1].startsWith('--') ? flags[at + 1] : '';
    };
    const [name] = flags;
    if (!org || !name || name.startsWith('--') || !value('admin-name') || !value('admin-email')) {
      console.error('Usage: payroll-trial.ts company <id> "<Name>" --admin-name "<name>" --admin-email <email> [--admin-phone "<phone>"] [--note "<text>"] [--fixed-code]');
      process.exitCode = 1;
      return;
    }
    let by = 'script';
    try { by = userInfo().username; } catch { /* no user name here */ }
    const made = await createPayrollTrialCompany({
      id: org,
      name,
      admin: { name: value('admin-name'), email: value('admin-email'), ...(value('admin-phone') ? { phone: value('admin-phone') } : {}) },
      ...(value('note') ? { note: value('note') } : {}),
      fixedCode: flags.includes('--fixed-code'),
      by,
    });
    console.log(`Made ${made.name} (${made.id}): default shift template "${made.template}", every day paid, TDS on (new regime), payroll in the app, Suwi on, email allowed.`);
    console.log(`Dashboard admin: ${made.admin.name} <${made.admin.email}>. Dashboard: https://${made.id}.getsowaka.com`);
    return;
  }
  console.error('Usage: payroll-trial.ts company <id> "<Name>" … | companies');
  process.exitCode = 1;
}

main()
  .catch((error) => { console.error(error); process.exitCode = 1; })
  // The app's modules keep the process alive (timers, the cache's connection): leave once the work is written.
  .finally(() => closeDb().finally(() => process.exit(process.exitCode ?? 0)));
