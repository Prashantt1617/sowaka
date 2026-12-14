// Sowaka Demo (org `halcyon`): switches Applied candidates on (features.appliedCandidates), sets the
// apply link's name and the roles its form offers (companies.applyForm), and adds the design's eleven
// sample candidates (marked `sample: true`; the page says "Sample candidates for the demo").
// Run on the server from backend/ (needs MONGODB_URI):
//   node --env-file=.env src/scripts/applied-candidates-demo-seed.cjs [--apply|--undo] [--org <id>] [--slug <name>] [--no-samples]
// Dry run by default (prints what it would do). --apply writes. --undo removes the sample candidates,
// the switch and applyForm; real applications stay (add --all to remove those too).
const { MongoClient } = require('mongodb');

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const ORG = arg('--org') || 'halcyon';
const SLUG = arg('--slug') || 'sowakademo';
const mode = process.argv.includes('--apply') ? 'apply' : process.argv.includes('--undo') ? 'undo' : 'dry';
const samplesWanted = !process.argv.includes('--no-samples');

const ROLES = ['3D Artist', 'Compositor', 'Lighting Artist', 'Project Manager', 'Sales Executive', 'HR Executive', 'Other'];
// [id, applied (India time), name, phone, email, role, source, stage, note]
const SAMPLES = [
  ['s01', '2026-12-09T09:42', 'Rohan Malhotra', '9811204563', 'rohan.malhotra@gmail.com', '3D Artist', 'naukri', 'new'],
  ['s02', '2026-12-09T08:15', 'Ananya Iyer', '9920431187', 'ananya.iyer@outlook.com', 'Compositor', 'linkedin', 'new'],
  ['s03', '2026-12-08T18:27', 'Farhan Qureshi', '8826517740', 'farhanq@gmail.com', 'Sales Executive', 'naukri', 'new'],
  ['s04', '2026-12-08T11:03', 'Neha Bansal', '9873360912', 'neha.bansal@yahoo.com', 'HR Executive', 'indeed', 'new'],
  ['s05', '2026-12-07T16:40', 'Arjun Nair', '9745102236', 'arjun.nair@gmail.com', 'Lighting Artist', 'linkedin', 'new'],
  ['s06', '2026-12-06T10:22', 'Sneha Kulkarni', '9850036271', 'sneha.k@gmail.com', 'Project Manager', 'website', 'contacted', 'Called on 6 Dec. Available to join in 30 days.'],
  ['s07', '2026-12-05T14:51', 'Karan Bhatia', '9958417820', 'karan.bhatia@gmail.com', '3D Artist', 'naukri', 'contacted'],
  ['s08', '2026-12-04T12:09', 'Ishita Ghosh', '9831127764', 'ishita.ghosh@gmail.com', 'Compositor', 'referral', 'shortlisted', 'Strong reel. Test task sent.'],
  ['s09', '2026-12-03T17:35', 'Vikram Joshi', '9767203348', 'vikram.joshi@outlook.com', 'Sales Executive', 'linkedin', 'shortlisted'],
  ['s10', '2026-12-02T09:58', 'Pooja Rana', '8800614527', 'pooja.rana@gmail.com', 'HR Executive', '', 'rejected', 'Looking for a remote role only.'],
  ['s11', '2026-11-21T15:12', 'Rohan Malhotra', '9811204563', 'rohan.malhotra@gmail.com', 'Lighting Artist', 'linkedin', 'rejected'],
];

(async () => {
  const c = await MongoClient.connect(process.env.MONGODB_URI);
  const db = c.db(process.env.MONGODB_DB || 'sowaka');
  const companies = db.collection('companies'), applicants = db.collection('applicants');
  const company = await companies.findOne({ id: ORG }, { projection: { _id: 0, id: 1, name: 1, features: 1, applyForm: 1 } });
  if (!company) { console.log(`no company "${ORG}"`); await c.close(); process.exit(1); }
  const taken = await companies.findOne({ id: { $ne: ORG }, $or: [{ 'applyForm.slug': SLUG }, { id: SLUG }] }, { projection: { _id: 0, id: 1 } });
  const have = { all: await applicants.countDocuments({ org: ORG }), samples: await applicants.countDocuments({ org: ORG, sample: true }) };
  console.log(`${mode}: ${company.name} (${ORG})`, JSON.stringify({ lifecycle: company.features?.lifecycle === true, appliedCandidates: company.features?.appliedCandidates === true, applyForm: company.applyForm ?? null, have }));
  if (mode === 'undo') {
    const gone = await applicants.deleteMany(process.argv.includes('--all') ? { org: ORG } : { org: ORG, sample: true });
    await companies.updateOne({ id: ORG }, { $unset: { 'features.appliedCandidates': '', applyForm: '' } });
    console.log('undo: removed', gone.deletedCount, 'candidates, the switch and applyForm'); await c.close(); return;
  }
  if (taken) { console.log(`the link name "${SLUG}" belongs to company "${taken.id}"`); await c.close(); process.exit(1); }
  console.log(`link https://${SLUG}.getsowaka.com/apply · roles ${ROLES.join(', ')} · ${samplesWanted ? SAMPLES.length : 0} sample candidates`);
  if (mode !== 'apply') { console.log('dry run: nothing written (add --apply)'); await c.close(); return; }
  await applicants.createIndex({ org: 1, createdAt: -1 });
  await companies.updateOne({ id: ORG }, { $set: { 'features.appliedCandidates': true, applyForm: { slug: SLUG, roles: ROLES } } });
  let added = 0;
  if (samplesWanted) for (const [id, at, name, phone, email, role, source, stage, note] of SAMPLES) {
    const r = await applicants.updateOne({ org: ORG, id: `ap_sample_${id}` },
      { $setOnInsert: { id: `ap_sample_${id}`, org: ORG, name, phone, email, role, source, stage, ...(note ? { note } : {}), createdAt: new Date(`${at}:00+05:30`), sample: true } }, { upsert: true });
    added += r.upsertedCount;
  }
  console.log('applied: switch on, applyForm set,', added, 'sample candidates added (', SAMPLES.length - added, 'were already there )');
  await c.close();
})().catch((e) => { console.error(e); process.exit(1); });
