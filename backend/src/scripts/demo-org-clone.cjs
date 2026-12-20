// Copy a demo company into a new demo company (19 Dec 2026: Sowaka Demo `halcyon` → Sowaka ERP `sowakaerp`).
// Run from backend/ (on the server: /home/ubuntu/app/sowaka/backend) with the app's env:
//   node --env-file=.env <path>/demo-org-clone.cjs --from halcyon --to sowakaerp --name "Sowaka ERP" \
//        --from-domain sowakademo.test --to-domain sowakaerp.test --from-name "Sowaka Demo" --manifest-dir /home/ubuntu/backups [--apply]
//   node --env-file=.env <path>/demo-org-clone.cjs --undo <manifest.json> [--apply]
// Dry run by default. Copies every document of the company (org/orgId) and its people's org-less records, with new
// _ids and userIds, every reference inside remapped, emails moved to the new domain, departments renamed for a
// factory, phone numbers and face enrolments left behind. Files in S3 are shared, never copied: an undo removes
// documents only. Skipped: sign-in sessions, notifications, Suwi history, games, onboarding portal records.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { createRequire } = require('module');
const req = createRequire(path.join(process.cwd(), 'package.json'));
const { MongoClient, ObjectId } = req('mongodb');

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const APPLY = process.argv.includes('--apply');
const DEMO_SOURCES = ['halcyon', 'erpvis'];
const DB = process.env.MONGODB_DB || 'sowaka';

const SKIP = /^(auth_sessions|otp_challenges|erp_docs|erp_counters|suwi_|notifications|notification_groups|appActivity|point_events|game_|relay_|cup_|poker_|punch_reminder_claims|face_|lifecycle_|perf2_|secret_|santa_|support_|employee_activity|content_reports|whatsapp|scribble|talk|garden|writings|care_|app_pages|game|setup_items|device|push_|companies$|users$|system\.)/;
const BY_PERSON = ['attendance_records', 'attendance_regularizations', 'leaves', 'feedback_records', 'reimbursement_claims', 'overtime_requests', 'employee_payment_details', 'salary_structures', 'payslips', 'kpi_assignments', 'investment_proofs', 'tax_declarations', 'flexible_splits', 'epf_balances', 'form16_documents', 'exit_settlements', 'policy_acknowledgements', 'attendance_overrides', 'shift_assignments'];
const FACTORY = ['Production', 'Stores', 'Quality', 'Purchase', 'Maintenance', 'Dispatch', 'Planning', 'Design'];
const KEEP_DEPT = /^(hr|human resources|sales|accounts|finance|admin|administration)$/i;

(async () => {
  const c = await MongoClient.connect(process.env.MONGODB_URI);
  const db = c.db(DB);
  try {
    // ---------------------------------------------------------------- undo
    const undo = arg('--undo');
    if (undo) {
      const m = JSON.parse(fs.readFileSync(undo, 'utf8'));
      let n = 0;
      for (const [coll, ids] of Object.entries(m.inserted)) {
        const oids = ids.map((x) => new ObjectId(x));
        n += APPLY ? (await db.collection(coll).deleteMany({ _id: { $in: oids } })).deletedCount : await db.collection(coll).countDocuments({ _id: { $in: oids } });
      }
      const extra = APPLY ? (await db.collection('erp_docs').deleteMany({ org: m.to })).deletedCount + (await db.collection('erp_counters').deleteMany({ org: m.to })).deletedCount : await db.collection('erp_docs').countDocuments({ org: m.to });
      if (APPLY) await db.collection('companies').deleteOne({ id: m.to });
      console.log(`${APPLY ? 'removed' : 'would remove'} ${n} copied documents, ${extra} ERP rows and company ${m.to}`);
      return;
    }

    // ---------------------------------------------------------------- copy
    const FROM = arg('--from'), TO = arg('--to'), NAME = arg('--name');
    const FROM_DOMAIN = arg('--from-domain'), TO_DOMAIN = arg('--to-domain'), FROM_NAME = arg('--from-name') ?? '';
    const DIR = arg('--manifest-dir') ?? '.';
    if (!FROM || !TO || !NAME || !FROM_DOMAIN || !TO_DOMAIN) throw new Error('Need --from --to --name --from-domain --to-domain');
    if (!DEMO_SOURCES.includes(FROM)) throw new Error(`${FROM} is not a demo company`);
    if (await db.collection('companies').findOne({ id: TO })) throw new Error(`Company ${TO} already exists`);
    const company = await db.collection('companies').findOne({ id: FROM });
    if (!company) throw new Error(`No company ${FROM}`);
    const people = await db.collection('users').find({ org: FROM }).toArray();
    const userIds = people.map((u) => u.userId);
    console.log(`mode=${APPLY ? 'APPLY' : 'DRY'} db=${db.databaseName} ${FROM} → ${TO}; ${people.length} people; sample userId ${userIds[0]}`);

    // What to copy, per collection.
    const picked = {};
    const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((x) => x.name).filter((n) => !SKIP.test(n)).sort();
    for (const name of names) {
      const col = db.collection(name);
      const rows = await col.find({ $or: [{ org: FROM }, { orgId: FROM }] }).maxTimeMS(30000).toArray().catch(() => []);
      const seen = new Set(rows.map((r) => String(r._id)));
      if (BY_PERSON.includes(name)) {
        const more = await col.find({ $or: [{ userId: { $in: userIds } }, { employeeUserId: { $in: userIds } }] }).maxTimeMS(60000).toArray().catch(() => []);
        more.forEach((r) => { if (!seen.has(String(r._id))) { seen.add(String(r._id)); rows.push(r); } });
      }
      if (rows.length) picked[name] = rows;
    }

    // New ids, and every reference to the old ones.
    const idMap = new Map();
    people.forEach((u) => idMap.set(u._id.toHexString(), new ObjectId()));
    for (const rows of Object.values(picked)) rows.forEach((r) => { if (r._id instanceof ObjectId) idMap.set(r._id.toHexString(), new ObjectId()); });
    const userMap = new Map(userIds.map((u) => [u, /^[0-9a-f-]{36}$/i.test(u) ? crypto.randomUUID() : /^[0-9a-f]{24}$/i.test(u) ? new ObjectId().toHexString() : `${u.replace(/[^a-z]/gi, '').slice(0, 4) || 'u'}${crypto.randomBytes(6).toString('hex')}`]));
    // Departments renamed for a factory: the biggest first becomes Production.
    const size = {}; people.forEach((u) => { if (u.department) size[u.department] = (size[u.department] ?? 0) + 1; });
    const deptMap = new Map(); let k = 0;
    Object.keys(size).sort((a, b) => size[b] - size[a]).forEach((d) => { if (KEEP_DEPT.test(d)) return; deptMap.set(d, /found|leader|director|ceo/i.test(d) ? 'Leadership' : FACTORY[Math.min(k++, FACTORY.length - 1)]); });
    const fromDomRe = new RegExp(`@${FROM_DOMAIN.replace(/\./g, '\\.')}`, 'gi');
    const walk = (v) => {
      if (v instanceof ObjectId) return idMap.get(v.toHexString()) ?? v;
      if (v instanceof Date || v === null || v === undefined) return v;
      if (typeof v === 'string') {
        if (userMap.has(v)) return userMap.get(v);
        if (v.length === 24 && idMap.has(v)) return idMap.get(v).toHexString();
        if (v === FROM) return TO;
        if (deptMap.has(v)) return deptMap.get(v);
        let s = v.replace(fromDomRe, `@${TO_DOMAIN}`);
        if (FROM_NAME) s = s.split(FROM_NAME).join(NAME);
        return s;
      }
      if (Array.isArray(v)) return v.map(walk);
      if (typeof v === 'object' && v.constructor === Object) { const o = {}; for (const [key, x] of Object.entries(v)) o[key] = walk(x); return o; }
      return v;
    };
    const out = {};
    for (const [name, rows] of Object.entries(picked)) out[name] = rows.map((r) => walk(r));
    const newPeople = people.map((u) => {
      const n = walk(u);
      for (const f of ['phone', 'phoneNumber', 'mobile', 'whatsapp', 'whatsappNumber', 'faceId', 'deviceTokens', 'fcmTokens', 'fcmToken', 'pushTokens']) delete n[f];
      // Employee ids are unique across every company: HAL006 becomes ERP006.
      if (typeof n.employeeId === 'string') n.employeeId = /\d/.test(n.employeeId) ? `ERP${n.employeeId.replace(/^[A-Za-z]+/, '')}` : `ERP-${n.employeeId}`;
      return n;
    });
    const seenIds = new Set();
    if (newPeople.some((u) => u.employeeId && (seenIds.has(u.employeeId) || !seenIds.add(u.employeeId)))) newPeople.forEach((u, i) => { if (people[i].employeeId) u.employeeId = `ERP-${people[i].employeeId}`; });
    const newCompany = walk({ ...company, _id: undefined });
    delete newCompany._id;
    newCompany.id = TO; newCompany.name = NAME;
    if (newCompany.profile && typeof newCompany.profile === 'object') { newCompany.profile.displayName = NAME; newCompany.profile.registeredName = `${NAME} Pvt Ltd`; }

    const counts = Object.fromEntries(Object.entries(out).map(([n, r]) => [n, r.length]));
    console.log(JSON.stringify(counts));
    console.log('departments:', JSON.stringify(Object.fromEntries(deptMap)));
    console.log('logins:', newPeople.filter((u) => u.dashboardAccess).map((u) => u.email).join(', '));
    console.log('emails:', newPeople.length, 'e.g.', newPeople.slice(0, 3).map((u) => u.email).join(', '));
    // Nothing may clash with another company's people.
    const clashIds = await db.collection('users').find({ employeeId: { $in: newPeople.map((u) => u.employeeId).filter(Boolean) } }, { projection: { employeeId: 1, org: 1 } }).toArray();
    const clashMail = await db.collection('users').find({ email: { $in: newPeople.map((u) => u.email).filter(Boolean) } }, { projection: { email: 1, org: 1 } }).toArray();
    console.log(`clashes: ${clashIds.length} employee ids, ${clashMail.length} emails`);
    if (clashIds.length || clashMail.length) throw new Error(`Would clash: ${JSON.stringify([...clashIds, ...clashMail]).slice(0, 300)}`);
    if (!APPLY) { console.log('dry run: nothing written (add --apply)'); return; }

    // The manifest lists every id about to be written, before anything is: an undo works even after a failed run.
    const manifest = { at: new Date().toISOString(), from: FROM, to: TO, inserted: { users: newPeople.map((u) => u._id.toHexString()) }, emails: newPeople.map((u) => u.email) };
    for (const [name, rows] of Object.entries(out)) manifest.inserted[name] = rows.map((r) => (r._id instanceof ObjectId ? r._id.toHexString() : null)).filter(Boolean);
    const file = path.join(DIR, `${TO}-clone-${Date.now()}.json`);
    fs.writeFileSync(file, JSON.stringify(manifest));
    fs.writeFileSync(path.join(DIR, `${TO}-emails.txt`), manifest.emails.join(','));
    console.log(`manifest ${file}`);
    await db.collection('companies').insertOne(newCompany);
    await db.collection('users').insertMany(newPeople);
    for (const [name, rows] of Object.entries(out)) {
      for (let i = 0; i < rows.length; i += 500) {
        const part = rows.slice(i, i + 500);
        try { await db.collection(name).insertMany(part, { ordered: false }); }
        catch (e) {
          const failed = new Set((e.writeErrors ?? []).map((w) => w.index));
          console.log(`  ${name}: ${failed.size} left out (${e.writeErrors?.[0]?.errmsg?.slice(0, 120) ?? e.message})`);
        }
      }
    }
    console.log('applied');
  } finally {
    await c.close();
  }
})().catch((e) => { console.error(e.message ?? e); process.exit(1); });
