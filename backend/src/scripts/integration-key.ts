/**
 * Keys a company's own server reads its data with (services/integration.service.ts,
 * docs/integration-api.md). A key reaches one company and only the APIs in its scopes.
 *
 *   npm run integration-key -- add <org> "<label>" <scope>[,<scope>]   make a key; printed once
 *   npm run integration-key -- list [org]
 *   npm run integration-key -- revoke <first 12 characters of the hash>
 *
 * Scopes: employees:read
 */
import { closeDb, companies, connectDb, integrationKeys } from '../config/db';
import { addIntegrationKey } from '../services/integration.service';

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  await connectDb();
  if (command === 'add') {
    const [org, label, scopes] = rest;
    if (!org || !label || !scopes) throw new Error('usage: add <org> "<label>" <scope>[,<scope>]');
    if (!(await companies().findOne({ id: org }, { projection: { _id: 1 } }))) throw new Error(`No company with id ${org}`);
    const made = await addIntegrationKey({ org, label, scopes: scopes.split(',').map((s) => s.trim()).filter(Boolean) });
    console.log(`Key for ${org} (shown once; it goes on their server only):\n${made.key}\nhash ${made.keyHash.slice(0, 12)}`);
  } else if (command === 'list') {
    const rows = await integrationKeys().find(rest[0] ? { org: rest[0] } : {}, { projection: { _id: 0 } }).sort({ org: 1, createdAt: 1 }).toArray();
    for (const row of rows) {
      console.log(`${row.org}  ${row.keyHash.slice(0, 12)}  ${row.label}  [${row.scopes.join(', ')}]  made ${row.createdAt.toISOString().slice(0, 10)}${row.revokedAt ? '  REVOKED' : ''}  last call ${row.lastSeenAt?.toISOString() ?? 'never'}${row.lastSeenAt ? ` (${row.lastScope}, ${row.lastCount ?? 0} rows)` : ''}  calls ${row.calls ?? 0}`);
    }
    if (!rows.length) console.log('No integration keys.');
  } else if (command === 'revoke') {
    const prefix = String(rest[0] ?? '');
    if (!/^[0-9a-f]{12}$/.test(prefix)) throw new Error('usage: revoke <first 12 characters of the hash, as list prints it>');
    const matches = await integrationKeys().find({ keyHash: { $regex: `^${prefix}` } }).toArray();
    if (matches.length !== 1) throw new Error(`${matches.length} keys start with ${prefix}`);
    await integrationKeys().updateOne({ keyHash: matches[0].keyHash }, { $set: { revokedAt: new Date() } });
    console.log(`Revoked ${matches[0].org} "${matches[0].label}".`);
  } else {
    throw new Error('usage: integration-key add | list | revoke');
  }
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }).finally(closeDb);
