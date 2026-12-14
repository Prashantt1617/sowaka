/**
 * Keys for a company's computer that sends its attendance machine's punches
 * (services/device-punch.service.ts).
 *
 *   npm run device-key -- add <org> "<label>" <timezone>            make a key; printed once
 *   npm run device-key -- add <org> "<label>" <timezone> <sha256>   register a key made elsewhere, by its hash
 *   npm run device-key -- list [org]
 *   npm run device-key -- revoke <first 12 characters of the hash>
 */
import { attendanceDeviceKeys, closeDb, companies, connectDb } from '../config/db';
import { addDeviceKey } from '../services/device-punch.service';

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  await connectDb();
  if (command === 'add') {
    const [org, label, timezone, keyHash] = rest;
    if (!org || !label || !timezone) throw new Error('usage: add <org> "<label>" <timezone, e.g. +05:30> [sha256 of the key]');
    if (!(await companies().findOne({ id: org }, { projection: { _id: 1 } }))) throw new Error(`No company with id ${org}`);
    const made = await addDeviceKey({ org, label, timezone, keyHash });
    console.log(made.key ? `Key for ${org} (shown once, keep it on that computer only):\n${made.key}` : `Registered for ${org}: ${made.keyHash.slice(0, 12)}…`);
  } else if (command === 'list') {
    const rows = await attendanceDeviceKeys().find(rest[0] ? { org: rest[0] } : {}, { projection: { _id: 0 } }).sort({ org: 1, createdAt: 1 }).toArray();
    for (const row of rows) {
      console.log(`${row.org}  ${row.keyHash.slice(0, 12)}  ${row.label}  ${row.timezone}  made ${row.createdAt.toISOString().slice(0, 10)}${row.revokedAt ? '  REVOKED' : ''}  last call ${row.lastSeenAt?.toISOString() ?? 'never'} (${row.lastMatched ?? 0} of ${row.lastReceived ?? 0} matched)  newest punch ${row.lastPunchAt?.toISOString() ?? '-'}${row.lastUnknownIds?.length ? `  unknown IDs: ${row.lastUnknownIds.join(', ')}` : ''}`);
    }
    if (!rows.length) console.log('No device keys.');
  } else if (command === 'revoke') {
    const prefix = String(rest[0] ?? '');
    if (!/^[0-9a-f]{12}$/.test(prefix)) throw new Error('usage: revoke <first 12 characters of the hash, as list prints it>');
    const matches = await attendanceDeviceKeys().find({ keyHash: { $regex: `^${prefix}` } }).toArray();
    if (matches.length !== 1) throw new Error(`${matches.length} keys start with ${prefix}`);
    await attendanceDeviceKeys().updateOne({ keyHash: matches[0].keyHash }, { $set: { revokedAt: new Date() } });
    console.log(`Revoked ${matches[0].org} "${matches[0].label}".`);
  } else {
    throw new Error('usage: device-key add | list | revoke');
  }
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }).finally(closeDb);
