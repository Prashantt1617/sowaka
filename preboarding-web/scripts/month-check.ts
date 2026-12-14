/**
 * A past job's From / To months (Education and experience): what the box makes of what is typed,
 * and the checks before the section is sent. A candidate was stuck on "Add when you started at
 * <company>" with the box looking filled ("6/2024" became "62 / 024" and was kept as nothing).
 *
 *   npm run check        (no server, no browser)
 */
import { checkJobs, isBlankJob, monthShown, monthStored, monthText } from '../src/lib/jobMonths';

let passed = 0;
let failed = 0;
function ok(label: string, condition: unknown, detail?: unknown) {
  if (condition) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`); }
}
/** Type it one key at a time, as a phone does: each key lands on what the box already shows. */
const typeKeys = (keys: string) => [...keys].reduce((shown, key) => monthText(shown + key), '');
const eq = (label: string, got: unknown, want: unknown) => ok(label, JSON.stringify(got) === JSON.stringify(want), got);

console.log('Month box');
eq('062024 → 06 / 2024', typeKeys('062024'), '06 / 2024');
eq('6/2024 → 06 / 2024', typeKeys('6/2024'), '06 / 2024');
eq('62024 → 06 / 2024', typeKeys('62024'), '06 / 2024');
eq('1/2024 → 01 / 2024', typeKeys('1/2024'), '01 / 2024');
eq('112024 → 11 / 2024', typeKeys('112024'), '11 / 2024');
eq('06/2024 → 06 / 2024', typeKeys('06/2024'), '06 / 2024');
eq('pasted 2024-06 → 06 / 2024', monthText('2024-06'), '06 / 2024');
eq('pasted 6-2024 → 06 / 2024', monthText('6-2024'), '06 / 2024');
eq('deleting a key: "06 / 2" → "06"', monthText('06 / '), '06');
eq('deleting a key: "06" → "0"', monthText('0'), '0');
eq('emptied', monthText(''), '');
eq('kept as YYYY-MM', monthStored('06 / 2024'), '2024-06');
eq('half typed stays as its text', monthStored('06 / 20'), '06 / 20');
eq('month 13 is not a month', monthStored('13 / 2024'), '13 / 2024');
eq('empty stays empty', monthStored(''), '');
eq('shown from what was saved', monthShown('2024-06'), '06 / 2024');
eq('a half typed draft comes back as typed', monthShown('06 / 20'), '06 / 20');

console.log('Job checks');
const NOW = '2026-12';
const job = { company: 'Acme', role: 'Analyst', from: '2024-06', to: '' };
eq('a complete job passes', checkJobs([job], NOW), {});
eq('with an end month', checkJobs([{ ...job, to: '2026-11' }], NOW), {});
eq('no start month', Object.keys(checkJobs([{ ...job, from: '' }], NOW)), ['jobs.0.from']);
eq('start month half typed', Object.keys(checkJobs([{ ...job, from: '06 / 20' }], NOW)), ['jobs.0.from']);
eq('start in year 0620 (a full date typed)', Object.keys(checkJobs([{ ...job, from: '0620-01' }], NOW)), ['jobs.0.from']);
eq('start after this month', Object.keys(checkJobs([{ ...job, from: '2027-01' }], NOW)), ['jobs.0.from']);
eq('end before start', Object.keys(checkJobs([{ ...job, to: '2024-05' }], NOW)), ['jobs.0.to']);
eq('end half typed', Object.keys(checkJobs([{ ...job, to: '11 / 2' }], NOW)), ['jobs.0.to']);
eq('end next year is allowed (serving notice)', checkJobs([{ ...job, to: '2027-01' }], NOW), {});
eq('company and role missing', Object.keys(checkJobs([{ company: '', role: '', from: '2024-06' }], NOW)), ['jobs.0.company', 'jobs.0.role']);
eq('first job row left empty is asked for', Object.keys(checkJobs([{ company: '', role: '', from: '', to: '' }], NOW)).length, 3);
eq('an extra row left empty is ignored', checkJobs([job, { company: '', role: '', from: '', to: '' }], NOW), {});
ok('…and is not sent', isBlankJob({ company: ' ', role: '', from: '', to: '' }, 1) && !isBlankJob({ company: '', role: '', from: '', to: '' }, 0));
eq('an extra row half filled is checked', Object.keys(checkJobs([job, { company: 'Beta', role: '', from: '', to: '' }], NOW)), ['jobs.1.role', 'jobs.1.from']);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
