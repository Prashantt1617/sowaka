/**
 * Hiring (features.hiring): the switch, settings, openings, candidates added and changed by HR,
 * the public apply form (checks, honeypot, same-day repeat, closed role), picking an interview
 * time and handing in a test by link, one company never reaching another's rows, and unsuccessful
 * applications deleted after the company's months.
 *
 *   npm run hiring:check   (a throwaway mongod on 127.0.0.1:27133)
 */
export {};

let failures = 0;
const ok = (name: string, pass: boolean, detail = '') => {
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
  if (!pass) failures += 1;
};
const fails = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as { status?: number; message?: string; errors?: Record<string, string> }; } };

const main = async () => {
  const db = await import('../config/db');
  const h = await import('../services/hiring.service');
  const { istDay, addMonths } = await import('../shared/hiring');
  await db.connectDb();
  const raw = db.getDb();
  if (!/scratch/.test(raw.databaseName)) throw new Error(`refusing to run against ${raw.databaseName}`);
  await Promise.all(['users', 'companies', 'hiring_settings', 'hiring_openings', 'hiring_candidates'].map((c) => raw.collection(c).deleteMany({})));
  await raw.collection('companies').insertMany([
    { id: 'alpha', name: 'Alpha', features: { hiring: true } },
    { id: 'beta', name: 'Beta', features: { hiring: true }, applyForm: { slug: 'beta-jobs' } },
    { id: 'gamma', name: 'Gamma', features: {} },
  ]);
  await raw.collection('users').insertMany([
    { userId: 'a1', email: 'a1@example.test', org: 'alpha', name: 'Asha Manager' },
    { userId: 'a2', email: 'a2@example.test', org: 'alpha', name: 'Hidden Admin', hiddenFromDirectory: true },
    { userId: 'a3', email: 'a3@example.test', org: 'alpha', name: 'Gone Person', lifecycleStatus: 'offboarded' },
    { userId: 'b1', email: 'b1@example.test', org: 'beta', name: 'Bilal Lead' },
  ]);
  h.forgetHiringCompanies();

  ok('switch off: no hiring company', (await h.hiringCompany('gamma')) === null);
  const A = (await h.hiringCompany('alpha'))!, B = (await h.hiringCompany('beta'))!;
  ok('switch on: hiring company', A?.id === 'alpha' && B?.id === 'beta');

  const all0 = await h.readAll(A);
  ok('settings start with the score weights and 6 months', all0.settings.months === 6 && all0.settings.w.sk === 3 && Boolean(all0.settings.tpl.short));
  ok('people: only those still working and shown', all0.people.map((p) => p.name).join() === 'Asha Manager');
  ok('careers link uses the company id', all0.careers.endsWith('alpha.getsowaka.com/careers'), all0.careers);
  ok('careers link uses the apply slug', (await h.readAll(B)).careers.startsWith('https://beta-jobs.'));
  const s = await h.saveSettings(A, { months: 2, w: { sk: 9, exp: 0 } });
  ok('settings: weights kept within 0 to 3', s.w.sk === 3 && s.w.exp === 0 && s.months === 2 && s.w.ans === 2);

  const o = await h.saveOpening(A, null, { title: 'Lighting Artist', seats: 2, min: 6, max: 10, ask: ['resume', 'exp', 'notice', 'bogus'], qs: [{ q: 'Can you work from Gurugram?', a: 'Yes' }], test: { n: 'Lighting test', b: 'Light it', days: 3 }, rounds: [{ n: 'Screening', who: 'Asha Manager' }] });
  const o2 = await h.saveOpening(A, null, { title: 'Lighting Artist' });
  ok('opening ids from the title, kept unique', o.id === 'lighting-artist' && o2.id === 'lighting-artist-2');
  ok('opening: unknown asks dropped', o.ask.join() === 'resume,exp,notice');
  ok('opening: CTC to below from refused', (await fails(h.saveOpening(A, null, { title: 'X', min: 10, max: 5 })))?.status === 400);
  const bo = await h.saveOpening(B, null, { title: 'Lighting Artist' });
  ok('another company can have the same opening id', bo.id === 'lighting-artist');

  // HR adds people.
  const { added } = await h.addCandidates(A, [
    { op: o.id, name: 'Ravi Kumar', phone: '9876543210', email: 'ravi@example.test', exp: 3, sk: ['Lighting'] },
    { op: 'nope', name: 'Lost Person' },
    { op: o.id, name: 'Bad Phone', phone: '12345' },
  ]);
  ok('add: rows for unknown openings skipped', added.length === 2);
  ok('add: a bad phone is left empty', added[1].phone === '');
  ok('add: log says added by HR', added[0].log[0]?.t === 'Resume uploaded by HR' || added[0].log[0]?.t === 'Added by HR');
  const ravi = added[0];

  // Interview and test tokens come from the server and stay put.
  const p1 = await h.patchCandidates(A, [{ id: ravi.id, stage: 'iv', iv: [{ r: 'Screening', who: 'Asha Manager', d: istDay(2), t: '', mode: 'Google Meet', wait: true, slots: ['10:00', '11:30'], token: 'mine' }], test: { n: 'Lighting test', d: istDay(), by: istDay(3), token: 'x' }, addLog: ['Moved to Interview'] }]);
  const iv = p1.candidates[0].iv[0], tok = iv.token, ttok = p1.candidates[0].test!.token;
  ok('interview token is the server\'s', /^[a-f0-9]{24}$/.test(tok) && tok !== 'mine');
  const p2 = await h.patchCandidates(A, [{ id: ravi.id, iv: [{ ...iv, token: 'other' }], test: { n: 'Lighting test', d: istDay(), by: istDay(3), got: istDay(), token: 'y' } }]);
  ok('interview token kept on a later change', p2.candidates[0].iv[0].token === tok);
  ok('test token kept, and HR cannot mark it handed in', p2.candidates[0].test!.token === ttok && !p2.candidates[0].test!.got);
  ok('history line added', p2.candidates[0].log.some((l) => l.t === 'Moved to Interview'));
  const cross = await h.patchCandidates(B, [{ id: ravi.id, stage: 'hired' }]);
  ok('another company cannot change the candidate', cross.candidates.length === 0);

  // The candidate picks a time.
  const page = await h.interviewPage(tok);
  ok('interview page: waiting with the times', page.wait && page.slots.join() === '10:00,11:30' && page.company === 'Alpha' && page.name === 'Ravi');
  ok('a time not offered is refused', (await fails(h.pickTime(tok, '09:00')))?.status === 400);
  const picked = await h.pickTime(tok, '11:30');
  ok('picked: time set, waiting over', !picked.wait && picked.t === '11:30');
  ok('unknown interview link: expired', (await fails(h.interviewPage('0'.repeat(24))))?.status === 404);

  // The candidate hands in the test by link.
  ok('test: no file and no link refused', (await fails(h.sendTest(ttok, { link: 'not a link' })))?.status === 400);
  const sent = await h.sendTest(ttok, { link: 'https://example.test/work' });
  ok('test handed in by link', sent.got === istDay());
  const stored = await raw.collection('hiring_candidates').findOne({ id: ravi.id });
  ok('test link stored, history line added', stored?.test?.link === 'https://example.test/work' && stored.log.some((l: { t: string }) => l.t === 'Test sent in'));

  // Public careers and apply.
  ok('careers: a company without the switch is not available', (await fails(h.careersPage('gamma')))?.status === 404);
  ok('careers: by apply slug', (await h.careersPage('beta-jobs')).openings.length === 1);
  const page2 = await h.careersPage('alpha');
  ok('careers: open roles on the site', page2.openings.length === 2 && page2.company === 'Alpha');
  const form = await h.applyForm('alpha', o.id);
  ok('apply form: the notice and the questions', Boolean(form.notice) && form.opening?.qs.length === 1);
  const bad = await fails(h.apply('alpha', o.id, { name: 'R', phone: '1', email: 'x', ans: '{}' }));
  ok('apply: every field checked', bad?.status === 400 && ['name', 'phone', 'email', 'q0'].every((k) => bad.errors?.[k]), JSON.stringify(bad?.errors));
  const good = { name: 'Meera Joshi', phone: '9123456789', email: 'meera@example.test', exp: '4', notice: '30 days', cur: '9', city: 'Pune', ans: JSON.stringify({ 'Can you work from Gurugram?': 'Yes' }), source: 'naukri', sk: '["Lighting"]' };
  await h.apply('alpha', o.id, good);
  await h.apply('alpha', o.id, good);
  await h.apply('alpha', o.id, { ...good, name: 'Bot', email: 'bot@example.test', website: 'http://spam' });
  const applied = await raw.collection('hiring_candidates').find({ org: 'alpha', email: { $in: ['meera@example.test', 'bot@example.test'] } }).toArray();
  ok('apply: one row, repeat and honeypot kept out', applied.length === 1);
  ok('apply: only asked fields kept, source kept', applied[0]?.exp === 4 && applied[0]?.cur === null && applied[0]?.city === '' && applied[0]?.notice === '30 days' && applied[0]?.source === 'naukri');
  ok('apply: no resume, so no skills', applied[0]?.sk === null);
  await h.saveOpening(A, o.id, { ...o, status: 'closed' });
  ok('apply: a closed role refuses', (await fails(h.apply('alpha', o.id, { ...good, email: 'late@example.test' })))?.status === 410);
  ok('apply form: a closed role says so', (await h.applyForm('alpha', o.id)).closed === true);

  // Not a fit, then deleted after the company's months.
  const meera = applied[0].id as string;
  await h.patchCandidates(A, [{ id: meera, stage: 'no', was: 'new', why: 'Salary expectation', noAt: addMonths(istDay(), -3) }]);
  await h.patchCandidates(A, [{ id: ravi.id, stage: 'no', why: 'Salary expectation', noAt: istDay() }]);
  const p3 = await h.patchCandidates(A, [{ id: ravi.id, stage: 'iv' }]);
  ok('moving out of not a fit clears the reason', !p3.candidates[0].why && !p3.candidates[0].noAt);
  const after = await h.readAll(A);
  ok('not a fit older than 2 months deleted', !after.candidates.some((c) => c.id === meera) && after.candidates.some((c) => c.id === ravi.id));
  ok('views carry no file keys', after.candidates.every((c) => !('resumeKey' in c)));

  const gone = await h.removeCandidates(A, [added[1].id]);
  ok('remove: the company\'s own rows', gone.removed === 1);
  ok('remove: never another company\'s', (await h.removeCandidates(B, [ravi.id])).removed === 0);

  await db.closeDb();
  console.log(failures ? `\n${failures} FAILED` : '\nall hiring checks passed');
  process.exit(failures ? 1 : 0);
};

main().catch((e) => { console.error(e); process.exit(1); });
