// Hiring's rules on the dashboard: the ATS score, where each candidate stands, the filters and the
// sentence HR types to set them. All of it reads the records in services/hiring.ts.
import type { Pill } from '../../theme';
import { ATTN_PILL, STAT } from '../../theme';
import { FACTS, KNOWN_SKILLS, NOTICE, STAGE_NAME, deleteOn, fillWords, istDay, noticeDays, sourceName } from '../../../../../backend/src/shared/hiring';
import type { Fact, Interview, Stage } from '../../../../../backend/src/shared/hiring';
import type { Candidate, Opening, Settings } from '../../../services/hiring';

export { STAGE_NAME, sourceName, NOTICE, FACTS, deleteOn };
export type { Stage };

// —— Days and times ——
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const p2 = (n: number) => String(n).padStart(2, '0');
export const today = () => istDay();
export const dayFrom = (n: number) => istDay(n);
export const nowTime = () => { const d = new Date(Date.now() + 5.5 * 3_600_000); return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`; };
/** "24 Dec", with the year when it is not this one. */
export const fd = (s?: string | null) => {
  if (!s) return '–';
  const [y, m, d] = s.split('-').map(Number);
  return `${d} ${MON[m - 1]}${y === Number(today().slice(0, 4)) ? '' : ` ${y}`}`;
};
export const ft = (t: string) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${p2(m)} ${h < 12 ? 'am' : 'pm'}`; };
export const ago = (s: string) => Math.round((Date.parse(`${today()}T00:00Z`) - Date.parse(`${s}T00:00Z`)) / 86_400_000);
export const weekday = (s: string) => new Date(`${s}T00:00Z`).getUTCDay();
/** The next working day `n` days on (weekends skipped). */
export function workDay(n: number): string {
  let d = dayFrom(n);
  while ([0, 6].includes(weekday(d))) d = istDayAfter(d, n >= 0 ? 1 : -1);
  return d;
}
const istDayAfter = (s: string, n: number) => { const t = new Date(`${s}T00:00Z`); t.setUTCDate(t.getUTCDate() + n); return `${t.getUTCFullYear()}-${p2(t.getUTCMonth() + 1)}-${p2(t.getUTCDate())}`; };

export const yrs = (n: number) => `${n} ${n === 1 ? 'year' : 'years'}`;
export const lakh = (n?: number | null) => (n ? `₹${n} lakh` : '–');
export const first = (n: string) => n.split(' ')[0];
export const num = (n: number) => n.toLocaleString('en-IN');
export const has = (v: unknown) => v !== '' && v != null;

// —— Interviews ——
export const lastIv = (c: Candidate): Interview | undefined => [...c.iv].sort((a, b) => (a.d + a.t).localeCompare(b.d + b.t)).at(-1);
export const late = (i: Interview) => !i.fb && !i.wait && (i.d < today() || (i.d === today() && i.t < nowTime()));
export const whenT = (i: Interview) => (i.wait ? 'Candidate is picking a time' : `${fd(i.d)}, ${ft(i.t)}`);
export function nextRound(c: Candidate, o?: Opening) {
  const done = c.iv.map((i) => i.r);
  return o?.rounds.find((r) => !done.includes(r.n)) ?? o?.rounds.at(-1) ?? { n: 'Interview', who: o?.mgr ?? '' };
}
const HOURS = ['10:00', '11:00', '12:00', '14:00', '15:00', '16:00', '17:00'];
/** Times one interviewer could do on a day: working hours, not past, not already booked with them. */
export function freeTimes(who: string, d: string, all: Candidate[], skip?: Interview): string[] {
  if (!d || [0, 6].includes(weekday(d))) return [];
  return HOURS.filter((t) => !(d === today() && t <= nowTime()) && !all.some((c) => c.stage !== 'no' && c.iv.some((i) => i !== skip && i.id !== skip?.id && i.who === who && i.d === d && i.t === t)));
}

// —— The ATS score ——
export type ScorePart = { k: Fact; v: number | null; g: string; t: string; w: number };
export type Score = { n: number | null; parts: ScorePart[]; band: 'a' | 'b' | 'c' | 'n' };
export const BAND_NAME = { a: 'Strong match', b: 'Good match', c: 'Low match', n: 'Needs more details' };
/** 0 to 100: how closely someone meets the role's own asks. Details nobody gave are left out, not marked down. */
export function score(c: Candidate, o: Opening | undefined, w: Settings['w']): Score {
  const P: ScorePart[] = [];
  const add = (k: Fact, v: number | null, g: string, t = '') => { if (+w[k]) P.push({ k, v, g, t, w: +w[k] }); };
  if (o?.need.length) {
    const y = o.need.filter((k) => c.sk?.includes(k)), n = o.need.filter((k) => !y.includes(k));
    add('sk', c.sk ? y.length / o.need.length : null, c.sk ? `${y.length} of ${o.need.length}` : 'No resume yet', c.sk && n.length ? `Not found: ${n.join(', ')}` : '');
  }
  add('exp', has(c.exp) ? (o?.minx ? Math.min(1, (c.exp as number) / o.minx) : 1) : null, has(c.exp) ? `${yrs(c.exp as number)}${o?.minx ? `, asks for ${o.minx}` : ''}` : 'Not given');
  if (o?.qs.length) {
    const a = o.qs.filter((q) => c.ans[q.q]), ok = a.filter((q) => c.ans[q.q] === q.a);
    add('ans', a.length ? ok.length / a.length : null, a.length ? `${ok.length} of ${a.length} met` : 'Not answered', a.filter((q) => !ok.includes(q)).map((q) => `${q.q} ${c.ans[q.q]}`).join('. '));
  }
  if (o?.max) add('want', has(c.want) ? ((c.want as number) <= o.max ? 1 : Math.max(0, 1 - ((c.want as number) - o.max) / o.max * 2)) : null, has(c.want) ? `${lakh(c.want)}, budget ${lakh(o.max)}` : 'Not given');
  const i = (NOTICE as readonly string[]).indexOf(c.notice);
  add('notice', i < 0 ? null : [1, 1, 1, 0.5, 0][i], i < 0 ? 'Not given' : c.notice);
  const K = P.filter((x) => x.v != null), sum = (l: ScorePart[]) => l.reduce((a, x) => a + x.w, 0);
  let n = !K.length || sum(K) * 2 < sum(P) ? null : Math.round(K.reduce((a, x) => a + (x.v as number) * x.w, 0) / sum(K) * 100);
  if (n != null && K.some((x) => x.k === 'ans' && (x.v as number) < 1)) n = Math.min(n, 49);
  return { n, parts: P, band: n == null ? 'n' : n >= 80 ? 'a' : n >= 60 ? 'b' : 'c' };
}
export const FACT_NAME = Object.fromEntries(FACTS) as Record<Fact, string>;

// —— Where each person stands ——
/** w: me = HR's to do, wait = with someone else, new, ok, off. */
export type Standing = { k: string; w: 'me' | 'wait' | 'new' | 'ok' | 'off'; t: string; x: string };
export const TONE: Record<Standing['w'], Pill> = { me: STAT.Pending, wait: { bg: 'var(--mute-bg)', fg: 'var(--ink-2)' }, new: ATTN_PILL, ok: STAT.Approved, off: STAT.Cancelled };
export const lacks = (c: Candidate) => [!c.phone && 'phone', !c.email && 'email', !has(c.exp) && 'experience'].filter(Boolean) as string[];
export function standing(c: Candidate, o?: Opening): Standing {
  const i = lastIv(c), f = c.offer, S = (k: string, w: Standing['w'], t: string, x = ''): Standing => ({ k, w, t, x });
  if (c.stage === 'no') return S('no', 'off', 'Not a fit', c.why ?? '');
  if (c.stage === 'hired') return S('hired', 'ok', f?.doj && f.doj > today() ? `Joins ${fd(f.doj)}` : 'Joined', lakh(f?.ctc));
  if (c.stage === 'offer') {
    if (!f) return S('off', 'me', 'Offer to create');
    const x = `${lakh(f.ctc)}, joining ${fd(f.doj)}`;
    return f.sent ? S('off2', 'wait', 'Offer sent', x) : S('off', 'me', 'Offer ready', x);
  }
  if (c.stage === 'short' && o?.test) return S('tst', 'me', 'Test to send', `Next: ${o.test.n}`);
  if (c.stage === 'test') {
    const t = c.test;
    if (!t) return S('tst', 'me', 'Test to send');
    if (has(t.mark)) return S('tsm', 'me', `Scored ${t.mark}`, t.n + (t.note ? `: ${t.note}` : ''));
    if (t.got) return S('tsc', 'me', 'Test to check', `${t.n}, sent in on ${fd(t.got)}`);
    return S('tsw', 'wait', 'Test sent', `${t.n}, due ${fd(t.by)}`);
  }
  if (c.stage === 'short' || (c.stage === 'iv' && !i)) return S('sch', 'me', 'To schedule', `Next: ${nextRound(c, o).n}`);
  if (c.stage === 'iv' && i) {
    const x = `${i.r} with ${i.who}`;
    if (i.fb) return S('dec', 'me', 'To decide', `${i.r}: ${i.fb.v}`);
    if (i.wait) return S('pick', 'wait', 'Picking a time', x);
    if (late(i)) return S('fb', 'me', 'Feedback due', `${x}, ${fd(i.d)}`);
    return i.d === today() ? S('today', 'wait', `Today, ${ft(i.t)}`, x) : S('up', 'wait', 'Scheduled', `${x}, ${whenT(i)}`);
  }
  const l = lacks(c);
  return l.length ? S('det', 'me', `No ${l.length > 2 ? 'details' : l.join(' or ')}`) : S('new', 'new', ago(c.at) < 1 ? 'New today' : 'New');
}
/** The funnel counts everyone who ever reached a stage, so it only narrows; someone who left counts up to where they left. */
export const FUNNEL: [Stage, string][] = [['new', 'Applied'], ['short', 'Shortlisted'], ['test', 'Test'], ['iv', 'Interview'], ['offer', 'Offer'], ['hired', 'Hired']];
export const reach = (c: Candidate) => Math.max(0, FUNNEL.findIndex((x) => x[0] === (c.stage === 'no' ? c.was ?? 'new' : c.stage)));
export const IN_PROCESS: Stage[] = ['short', 'test', 'iv', 'offer'];

export function openingStanding(o: Opening, filled: number): { tone: Pill; t: string } {
  if (o.status === 'hold') return { tone: TONE.off, t: 'On hold' };
  if (o.status === 'closed') return { tone: TONE.off, t: 'Closed' };
  return filled >= o.seats ? { tone: TONE.ok, t: 'All seats filled' } : { tone: TONE.ok, t: 'Open' };
}

/** The same phone or email in another application. */
export function twinsOf(all: Candidate[]) {
  const m = new Map<string, number>();
  for (const c of all) for (const k of [c.phone, c.email.toLowerCase()]) if (k) m.set(k, (m.get(k) ?? 0) + 1);
  return (c: Candidate) => (m.get(c.phone) ?? 0) > 1 || (m.get(c.email.toLowerCase()) ?? 0) > 1;
}

// —— Messages ——
export function messageWords(c: Candidate, o: Opening | undefined, company: string, origin: string): Record<string, string> {
  const i = lastIv(c);
  return {
    name: first(c.name), role: o?.title ?? '', company, round: (i?.r ?? 'interview').toLowerCase(), date: i ? fd(i.d) : '', time: i?.t ? ft(i.t) : '',
    where: i?.mode ?? '', test: c.test?.n ?? '', by: fd(c.test?.by),
    link: c.stage === 'test' && c.test ? `${origin}/hiring-test/${c.test.token}` : i ? `${origin}/interview/${i.token}` : '',
  };
}
export const fill = (t: string, w: Record<string, string>) => fillWords(t, w);

// —— Filters ——
export type Filters = {
  batch: string; smin: string; smax: string; top: string; sk: string[]; xsk: string[]; must: boolean; city: string[]; xcity: string[];
  emin: string; emax: string; cmin: string; cmax: string; nmax: string; src: string; from: string; to: string; dup: boolean | 'rep';
};
export const noFilters = (): Filters => ({ batch: '', smin: '', smax: '', top: '', sk: [], xsk: [], must: false, city: [], xcity: [], emin: '', emax: '', cmin: '', cmax: '', nmax: '', src: '', from: '', to: '', dup: false });
const on = (v: string) => v !== '';
export function passes(c: Candidate, f: Filters, o: Opening | undefined, dup: (c: Candidate) => boolean): boolean {
  return (!f.batch || c.batch === f.batch) && f.sk.every((k) => c.sk?.includes(k)) && !f.xsk.some((k) => c.sk?.includes(k))
    && (!f.city.length || f.city.includes(c.city)) && !f.xcity.includes(c.city)
    && (!on(f.emin) || (has(c.exp) && (c.exp as number) >= +f.emin)) && (!on(f.emax) || (has(c.exp) && (c.exp as number) <= +f.emax))
    && (!on(f.cmin) || (has(c.want) && (c.want as number) >= +f.cmin)) && (!on(f.cmax) || (has(c.want) && (c.want as number) <= +f.cmax))
    && (f.nmax === '' || (!!c.notice && noticeDays(c.notice) <= +f.nmax)) && (!f.must || (o?.qs ?? []).every((x) => c.ans[x.q] === x.a))
    && (!f.src || c.source === f.src) && (!f.from || c.at >= f.from) && (!f.to || c.at <= f.to) && (!f.dup || (f.dup === 'rep') === dup(c));
}
const span = (a: string, z: string, u: string) => (a !== '' && z !== '' ? `${a} to ${z}${u}` : a !== '' ? `${a}${u} or more` : `Up to ${z}${u}`);
/** The filters set, as [key, words], for the chips. */
export function chosen(f: Filters): [string, string][] {
  const x: [string, string][] = [];
  if (f.batch) x.push(['batch', 'Just added']);
  if (f.top) x.push(['top', `Top ${f.top} by score`]);
  if (on(f.smin) || on(f.smax)) x.push(['score', `Score ${span(f.smin, f.smax, '').toLowerCase()}`]);
  f.sk.forEach((k) => x.push([`sk:${k}`, k])); f.xsk.forEach((k) => x.push([`xsk:${k}`, `No ${k}`]));
  f.city.forEach((k) => x.push([`city:${k}`, k])); f.xcity.forEach((k) => x.push([`xcity:${k}`, `Not ${k}`]));
  if (on(f.emin) || on(f.emax)) x.push(['exp', span(f.emin, f.emax, +f.emax === 1 && f.emin === '' ? ' year' : ' years')]);
  if (on(f.cmin) || on(f.cmax)) x.push(['ctc', `CTC ${span(f.cmin, f.cmax, ' lakh').toLowerCase()}`]);
  if (f.nmax !== '') x.push(['nmax', +f.nmax ? `Joins in ${f.nmax} days` : 'Joins immediately']);
  if (f.must) x.push(['must', 'Meets the must-haves']);
  if (f.src) x.push(['src', sourceName(f.src)]);
  if (f.from) x.push(['from', `Applied from ${fd(f.from)}`]);
  if (f.to) x.push(['to', `Applied to ${fd(f.to)}`]);
  if (f.dup) x.push(['dup', f.dup === 'rep' ? 'Applied before' : 'First-time applicants']);
  return x;
}
export function dropFilter(f: Filters, key: string): Filters {
  const n = { ...f, sk: [...f.sk], xsk: [...f.xsk], city: [...f.city], xcity: [...f.xcity] };
  const [a, ...b] = key.split(':'), k = b.join(':');
  if (a === 'city' || a === 'xcity' || a === 'sk' || a === 'xsk') n[a] = n[a].filter((x) => x !== k);
  else if (a === 'exp') { n.emin = ''; n.emax = ''; } else if (a === 'ctc') { n.cmin = ''; n.cmax = ''; } else if (a === 'score') { n.smin = ''; n.smax = ''; }
  else if (a === 'must') n.must = false; else if (a === 'dup') n.dup = false;
  else (n as Record<string, unknown>)[a] = '';
  return n;
}

// —— A sentence to filters ("3d artists in Noida with Blender, above 80") ——
const MN = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const ALIAS: Record<string, string> = { bangalore: 'Bengaluru', gurgaon: 'Gurugram', bombay: 'Mumbai' };
const NCR = ['Noida', 'Delhi', 'Gurugram', 'Ghaziabad'];
const esc = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const STOP = new Set('show me only just candidates candidate people applicants applicant who whose with and or the a an are is be have has having their them they these those this please from in of for to that can could i we want need see give get all expecting expected expects expectation salary ctc experience experienced years year live lives living based located know knows good great at using use skill skills lakh join joins joining notice period applied apply came through via score scores scored scoring ats filter list resume someone anyone ones one also add too as well but not on our my role job work works working do does did days range between hai wale wala chahiye say said yes should must than least most first any more then find look looking less meets meet everyone everybody new under over above below within before after around about like would you suwi hi hey ok okay now us out it'.split(' '));

export type Heard = { f: Filters; got: number; act: '' | 'short' | 'no'; no: string; left: string; clear: boolean; q?: string; sort?: string };
export function hear(raw: string, start: Filters, o: Opening | undefined, all: Candidate[], openings: Opening[], lastBatch: string): Heard {
  let t = ` ${raw.toLowerCase().replace(/[–—]/g, '-').replace(/[’]/g, "'").replace(/(\d),(\d)/g, '$1$2').replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\b/g, (w) => String('one two three four five six seven eight nine ten'.split(' ').indexOf(w) + 1))} `;
  let f: Filters = { ...start, sk: [...start.sk], xsk: [...start.xsk], city: [...start.city], xcity: [...start.xcity] };
  const G: Heard = { f, got: 0, act: '', no: '', left: '', clear: false };
  const take = (re: RegExp, fn: (m: RegExpMatchArray) => unknown) => { const m = t.match(re); if (!m) return false; if (fn(m) === false) return false; t = t.replace(m[0], ' '); G.got++; return true; };
  const tk = (l: RegExp[], fn: (m: RegExpMatchArray) => unknown) => l.some((re) => take(re, fn));
  const day0 = (n: number) => dayFrom(n);
  if (/\b(female|male|girls?|boys?|women|woman|men|man|ladies|married|unmarried|single|pregnan\w*|religio\w*|hindu|muslim|christian|sikh|caste|brahmin|age|aged|years? old|young\w*|older)\b/.test(t)) {
    G.no = 'I can only filter on details that matter for the role, so I left out gender, age, religion, caste and marital status.';
    t = t.replace(/\b(?:under|below|over|above|less than|more than)?\s*\d+\s*years? old\b|\bage[d]?\s*(?:under|below|over|above|between)?\s*\d*(?:\s*(?:to|-|and)\s*\d+)?|\b(female|male|girls?|boys?|women|woman|men|man|ladies|married|unmarried|single|hindu|muslim|christian|sikh|caste|brahmin|young\w*|older)\b/g, ' ');
  }
  if (take(/\b(clear|reset|start over|remove all|show (?:me )?(?:everyone|everybody|all candidates))\b[^,.]*/, () => { f = noFilters(); })) return { ...G, f, clear: true, q: '' };
  const add = /\b(also|as well|too|add)\b/.test(t);
  const wipe: Record<string, () => void> = {
    city: () => { f.city = []; f.xcity = []; }, location: () => { f.city = []; f.xcity = []; }, salary: () => { f.cmin = ''; f.cmax = ''; }, ctc: () => { f.cmin = ''; f.cmax = ''; },
    experience: () => { f.emin = ''; f.emax = ''; }, notice: () => { f.nmax = ''; }, score: () => { f.smin = ''; f.smax = ''; f.top = ''; }, source: () => { f.src = ''; }, skills: () => { f.sk = []; f.xsk = []; }, date: () => { f.from = ''; f.to = ''; },
  };
  while (take(/\b(?:any|remove|drop|ignore|clear)\s+(?:the\s+)?(city|location|salary|ctc|experience|notice|score|source|skills|date)s?(?:\s+(?:filter|period|range))?\b/, (m) => { wipe[m[1]](); }));
  if (!take(/\b(shortlist|move (?:them )?ahead)\b(?!ed)/, () => { G.act = 'short'; })) take(/\b(reject|mark (?:them |these )?(?:as )?not a fit|not a fit)\b(?!ed)/, () => { G.act = 'no'; });
  const UP = '(?:above|over|more than|greater than|higher than|at ?least|minimum(?: of)?|min|starting from)', DN = '(?:below|under|less than|lower than|up ?to|at most|maximum(?: of)?|max|within|not more than)', N = '(\\d+(?:\\.\\d+)?)', TO = '\\s*(?:to|-|and)\\s*';
  const R1 = (...x: string[]) => new RegExp(x.join(''));
  take(/\b(?:top|best|first|highest)\s+(\d{1,4})\b(?!\s*(?:years?|yrs?|lakh|lpa|days?|%))/, (m) => { f.top = m[1]; G.sort = 'score'; });
  const S = '(?:ats\\s*)?scor\\w*', W = '\\s*(?:is|are|of|range|being|between|from)?\\s*(?:between|from)?\\s*';
  const sr = (a: number | '', z: number | '') => { f.smin = a === '' ? '' : String(Math.min(100, a)); f.smax = z === '' ? '' : String(Math.min(100, z)); };
  void (tk([R1(S, W, N, TO, N), R1('(?:between|from)?\\s*', N, TO, N, '\\s*', S)], (m) => sr(Math.min(+m[1], +m[2]), Math.max(+m[1], +m[2])))
    || tk([R1(S, W, UP, '\\s*', N), R1(UP, '\\s*(?:an?\\s*)?', N, '\\s*', S), R1(N, '\\s*(?:\\+|plus)\\s*', S), R1(S, W, N, '\\s*(?:\\+|plus|or more|or above|or higher|and above)')], (m) => sr(+m[1], ''))
    || tk([R1(S, W, DN, '\\s*', N), R1(DN, '\\s*(?:an?\\s*)?', N, '\\s*', S), R1(S, W, N, '\\s*(?:or less|or below|and below)')], (m) => sr('', /below|under|less than|lower than/.test(m[0]) && !/or below|and below|or less/.test(m[0]) ? Math.max(0, +m[1] - 1) : +m[1]))
    || take(R1(S, W, N), (m) => sr(+m[1], ''))
    || take(/\b(?:strong(?:est)?|best|good|high)(?:est)?\s*(?:ats\s*)?(?:match(?:es)?|scor\w*|fits?|candidates?|people|ones)\b/, () => sr(80, '')));
  const Y = '\\s*(?:years?|yrs?)(?:\\s*(?:of\\s*)?(?:work\\s*)?exp\\w*)?', er = (a: string, z: string) => { f.emin = a; f.emax = z; };
  void (take(R1('(?:between|from)?\\s*', N, TO, N, Y), (m) => er(m[1], m[2]))
    || tk([R1(UP, '\\s*', N, Y), R1(N, '\\s*(?:\\+|plus)', Y), R1(N, Y, '\\s*(?:or more|and above|plus)'), R1('exp\\w*\\s*(?:is\\s*)?', UP, '\\s*', N)], (m) => er(m[1], ''))
    || take(R1(DN, '\\s*', N, Y), (m) => er('', m[1])) || take(/\bfreshers?\b/, () => er('', '1')) || take(R1(N, Y), (m) => er(m[1], '')));
  const K = '\\s*(?:lakhs?|lacs?|lpa|l)\\b(?:\\s*(?:ctc|salary|per annum|a year))?', cr = (a: string, z: string) => { f.cmin = a; f.cmax = z; };
  void (take(R1('(?:between|from)?\\s*₹?\\s*', N, '(?:\\s*(?:lakhs?|lpa|l))?', TO, '₹?\\s*', N, K), (m) => cr(m[1], m[2]))
    || take(R1(DN, '\\s*₹?\\s*', N, K), (m) => cr('', m[1])) || tk([R1(UP, '\\s*₹?\\s*', N, K), R1(N, '\\s*\\+', K)], (m) => cr(m[1], ''))
    || take(R1('₹?\\s*', N, K), (m) => cr('', m[1])) || take(/\b(?:with)?in (?:our |the )?budget\b/, () => (o?.max ? cr('', String(o.max)) : false)));
  const un: Record<string, number> = { day: 1, week: 7, month: 30 }, Dn = (m: RegExpMatchArray) => +m[1] * un[m[2]];
  void (take(/\b(?:appl\w*\s*)?(?:in|from|within|over)?\s*(?:the\s*)?(?:last|past)\s*(\d+)\s*(day|week|month)s?\b/, (m) => { f.from = day0(-Dn(m)); f.to = today(); })
    || take(/\bappl\w*\s*today\b|\btoday's\b/, () => { f.from = today(); f.to = today(); }) || take(/\b(?:appl\w*\s*)?yesterday\b/, () => { f.from = day0(-1); f.to = day0(-1); })
    || take(/\b(?:appl\w*\s*)?(?:in\s*)?(this|last|past)\s*(week|month)\b/, (m) => {
      const td = today(), w = (weekday(td) + 6) % 7;
      if (m[2] === 'week') { f.from = day0(m[1] === 'this' ? -w : -w - 7); f.to = m[1] === 'this' ? td : day0(-w - 1); }
      else { const [y, mo] = td.split('-').map(Number); const a = m[1] === 'this' ? 0 : -1; const s = new Date(Date.UTC(y, mo - 1 + a, 1)); f.from = `${s.getUTCFullYear()}-${p2(s.getUTCMonth() + 1)}-01`; f.to = a ? istDayAfter(`${y}-${p2(mo)}-01`, -1) : td; }
    }));
  while (take(R1('\\b(?:appl\\w*\\s*)?(after|since|from|before|until|till|on)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s*(', MN.join('|'), ')[a-z]*'), (m) => {
    const [ty, tm] = today().split('-').map(Number), mo = MN.indexOf(m[3]), y = mo + 1 > tm ? ty - 1 : ty, d = `${y}-${p2(mo + 1)}-${p2(+m[2])}`;
    if (m[1] === 'on') { f.from = d; f.to = d; } else if (/before|until|till/.test(m[1])) f.to = d; else f.from = d;
  }));
  void (take(/\b(?:can |who )?(?:join\w*|available|start)?\s*immediate(?:ly)?(?:\s*(?:joiners?|joining|notice))?\b/, () => { f.nmax = '0'; })
    || tk([/\b(?:join\w*|notice(?: period)?|available|start)[^,.;]{0,22}?(\d+)\s*(day|week|month)s?\b/, /\b(\d+)\s*-?\s*(day|week|month)s?\s*notice\b/], (m) => { f.nmax = String(Dn(m)); })
    || take(/\b(?:join\w*|notice|available)[^,.;]{0,16}?\ba (week|month)\b/, (m) => { f.nmax = m[1] === 'week' ? '7' : '30'; }));
  const cities = [...new Set(all.map((c) => c.city).filter(Boolean))], cs: string[] = [], xs: string[] = [];
  if (take(/\b(?:delhi\s*)?ncr\b/, () => undefined)) cs.push(...NCR);
  o?.qs.forEach((q) => {
    const w = q.q.toLowerCase().match(/[a-z]{4,}/g)?.filter((x) => !['have', 'your', 'from', 'with', 'comfortable'].includes(x)) ?? [];
    const n = w.filter((x) => t.includes(x.slice(0, 5)));
    if (n.length >= 2) { f.must = true; G.got++; n.forEach((x) => { t = t.replace(new RegExp(`\\b${esc(x.slice(0, 5))}[a-z]*`), ' '); }); }
  });
  [...cities.map((c) => [c.toLowerCase(), c] as [string, string]), ...Object.entries(ALIAS)].forEach(([k, c]) => {
    if (take(new RegExp(`\\b(?:not|outside|except|excluding|other than)(?:\\s+(?:from|in|living in|based in))?\\s+${esc(k)}\\b`), () => undefined)) xs.push(c);
    else if (take(new RegExp(`\\b${esc(k)}\\b`), () => undefined)) cs.push(c);
  });
  if (cs.length) f.city = [...new Set([...(add ? f.city : []), ...cs])];
  if (xs.length) f.xcity = xs;
  if (cs.length) f.xcity = f.xcity.filter((c) => !cs.includes(c));
  f.city = f.city.filter((c) => !f.xcity.includes(c));
  const sk: string[] = [], xk: string[] = [];
  (o ? o.need : [...new Set(openings.flatMap((x) => x.need))]).slice().sort((a, b) => b.length - a.length).forEach((k) => {
    const e = esc(k.toLowerCase());
    if (take(new RegExp(`\\b(?:without|no|not|don't know|doesn't know|do not know)\\s+${e}(?![a-z])`), () => undefined)) xk.push(k);
    else if (take(new RegExp(`(?<![a-z])${e}(?![a-z])`), () => undefined)) sk.push(k);
  });
  if (o && take(/\ball (?:the )?(?:key )?skills\b/, () => undefined)) sk.push(...o.need);
  if (sk.length) f.sk = [...new Set([...(add ? f.sk : []), ...sk])];
  if (xk.length) f.xsk = xk;
  if (sk.length) f.xsk = f.xsk.filter((k) => !f.sk.includes(k));
  if (xk.length) f.sk = f.sk.filter((k) => !xk.includes(k));
  ([['naukri', /\bnaukri\b/], ['linkedin', /\blinked ?in\b/], ['indeed', /\bindeed\b/], ['whatsapp', /\bwhats ?app\b/], ['referral', /\b(?:employee )?refer(?:rals?|red)\b/], ['website', /\b(?:careers? page|(?:our |company )?website)\b/], ['walkin', /\bwalk ?-?ins?\b/], ['upload', /\buploaded(?: by hr)?\b/]] as [string, RegExp][]).forEach(([k, re]) => take(re, () => { f.src = k; }));
  take(/\b(?:just|recently) (?:added|uploaded)\b/, () => (lastBatch ? (f.batch = lastBatch, true) : false));
  take(/\bmust[- ]?haves?(?:\s*questions?)?\b/, () => { f.must = true; });
  void (take(/\b(?:first[- ]?time|never applied|(?:not|hide|except|without)[^,.]{0,24}applied before)(?:\s*(?:before|applicants?))?\b/, () => { f.dup = true; }) || take(/\b(?:applied before|repeat(?:ed)? applicants?|applied again)\b/, () => { f.dup = 'rep'; }));
  void (take(/\b(?:most experienced|experienced)(?: (?:people|ones|candidates))? first\b|\bsort(?:ed)? by experience\b/, () => { G.sort = 'exp'; })
    || take(/\b(?:cheapest|lowest (?:ctc|salary))(?: first)?\b|\bsort(?:ed)? by (?:ctc|salary)\b/, () => { G.sort = 'ctc'; })
    || take(/\b(?:newest|latest|most recent)(?: first)?\b/, () => { G.sort = 'new'; })
    || take(/\b(?:highest score|best)(?: first)?\b|\bsort(?:ed)? by score\b/, () => { G.sort = 'score'; }));
  take(/\b(?:named|called|name is|search for|find)\s+([a-z]+(?:\s+[a-z]+)?)\b/, (m) => {
    const n = m[1].trim(), h = [n, n.split(' ')[0]].find((x) => all.some((c) => c.name.toLowerCase().includes(x)));
    if (!h) return false;
    G.q = h;
    return true;
  });
  if (!G.got && !G.no) { const n = raw.trim().toLowerCase(); if (n.length > 2 && all.some((c) => c.name.toLowerCase().includes(n))) { G.q = n; G.got++; t = ''; } }
  // A bare "above 80" can only mean the score.
  take(R1('\\b', UP, '\\s*(\\d{2,3})\\b'), (m) => (+m[1] >= 20 && +m[1] <= 100 ? sr(+m[1], '') : false));
  G.left = [...new Set((t.match(/[a-z][a-z0-9.+#]{2,}/g) ?? []).filter((w) => !STOP.has(w)))].slice(0, 4).join(', ');
  return { ...G, f };
}

/** Skills a resume is read for: every opening's key skills and the common ones. */
export const skillWords = (openings: Opening[]) => [...new Set([...openings.flatMap((o) => o.need), ...KNOWN_SKILLS])];
