// Reading resumes in the browser: the text of a PDF or Word file, then a name, phone, email,
// experience, CTC, notice period, city and the skills it mentions. Only the details found (and
// the file itself, to keep with the candidate) go to the server. The readers load on first use.
import { KNOWN_SKILLS, NOTICE, noticeDays } from '../../../../../backend/src/shared/hiring';

const MAX_BYTES = 15e6;
const ext = (n: string) => (n.split('.').pop() ?? '').toLowerCase();
export const readable = (n: string) => ['pdf', 'docx', 'txt'].includes(ext(n));

export async function fileText(f: File): Promise<string> {
  if (f.size > MAX_BYTES) return '';
  const e = ext(f.name);
  if (e === 'txt') return f.text();
  if (e === 'docx') {
    const mammoth = (await import('mammoth/mammoth.browser.min.js')).default as { extractRawText: (o: { arrayBuffer: ArrayBuffer }) => Promise<{ value: string }> };
    return (await mammoth.extractRawText({ arrayBuffer: await f.arrayBuffer() })).value;
  }
  if (e === 'pdf') {
    const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await f.arrayBuffer()), isEvalSupported: false }).promise;
    let t = '';
    try {
      for (let i = 1; i <= Math.min(doc.numPages, 6); i++) {
        let y: number | null = null;
        for (const x of (await (await doc.getPage(i)).getTextContent()).items as { str?: string; transform?: number[]; hasEOL?: boolean }[]) {
          if (typeof x.str !== 'string') continue;
          const h = x.transform?.[5] ?? 0;
          if (y !== null && Math.abs(h - y) > 2) t += '\n';
          t += x.str + (x.hasEOL ? '\n' : x.str.endsWith(' ') ? '' : ' ');
          y = x.hasEOL ? null : h;
        }
        t += '\n';
      }
    } finally {
      void doc.destroy();
    }
    return t;
  }
  return '';
}

const MN = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const CITIES = ['Noida', 'Delhi', 'Gurugram', 'Ghaziabad', 'Faridabad', 'Bengaluru', 'Pune', 'Mumbai', 'Jaipur', 'Hyderabad', 'Chennai', 'Kolkata', 'Ahmedabad', 'Chandigarh', 'Lucknow', 'Indore'];
const ALIAS: Record<string, string> = { bangalore: 'Bengaluru', gurgaon: 'Gurugram', bombay: 'Mumbai' };
const HEADS = /^(resume|curriculum|cv|profile|summary|objective|skills?|experience|education|contact|work|projects?|about|personal|professional|career|key|technical|phone|email|address|languages?|certifications?|references?)\b/i;
const fromFile = (n: string) => n.replace(/\.[^.]+$/, '').replace(/[_\-.+]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\b(resume|cv|curriculum|vitae|updated|final|latest|new|copy|\d+)\b/gi, ' ').replace(/\s+/g, ' ').trim();
const cap = (n: string) => n.toLowerCase().replace(/(^|[\s.'-])([a-z])/g, (_m, a: string, b: string) => a + b.toUpperCase());
const rx = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Years worked, from the date ranges under an Experience heading (overlaps counted once). */
function workYears(t: string): number | null {
  const a = t.search(/\n\s*(?:work |professional |employment )?(?:experience|history)\s*:?\s*\n/i);
  if (a < 0) return null;
  let x = t.slice(a + 5);
  const z = x.search(/\n\s*(?:education|skills|certifications?|projects|languages)\b[^\n]{0,20}\n/i);
  if (z > 0) x = x.slice(0, z);
  const M = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)?[a-z]*\\.?\\s*';
  const re = new RegExp(`\\b${M}((?:19|20)\\d\\d)\\s*(?:-|–|—|to)\\s*(?:(present|current|now|till date)|${M}((?:19|20)\\d\\d))`, 'gi');
  const n = new Date(), L: [number, number][] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(x))) {
    const b = +m[2] * 12 + (m[1] ? MN.indexOf(m[1].toLowerCase()) : 0);
    const e = m[3] ? n.getFullYear() * 12 + n.getMonth() : +m[5] * 12 + (m[4] ? MN.indexOf(m[4].toLowerCase()) : 0);
    if (e > b) L.push([b, e]);
  }
  L.sort((p, q) => p[0] - q[0]);
  let sum = 0, end = 0;
  for (const [b, e] of L) { sum += Math.max(0, e - Math.max(b, end)); end = Math.max(end, e); }
  return sum ? Math.round((sum / 12) * 2) / 2 : null;
}

export type ReadResume = {
  name: string; email: string; phone: string; exp: number | null; cur: number | null; want: number | null;
  notice: string; city: string; sk: string[] | null; resume: string; text: string;
};

export function parseResume(raw: string, file: string, skills: string[], titles: string[]): ReadResume {
  const t = raw.replace(/\r/g, '').replace(/[ \t]+/g, ' ');
  const one = (re: RegExp) => (t.match(re) ?? [])[1] ?? '';
  const email = (t.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/) ?? [''])[0].replace(/[.]+$/, '');
  const phone = ((t.match(/(?:\+?\s?91[\s-]*|\b0)?\b([6-9]\d{4}[\s-]?\d{5}|[6-9]\d{2}[\s-]?\d{3}[\s-]?\d{4})\b/) ?? [])[1] ?? '').replace(/\D/g, '');
  const L = t.split('\n').map((x) => x.trim()).filter(Boolean);
  const nm = one(/(?:^|\n)\s*(?:full )?name\s*[:-]\s*([A-Za-z][A-Za-z .']{2,40})/i)
    || L.slice(0, 8).map((x) => x.split(/\s*[|•,]\s*/)[0].trim()).find((x) => /^[A-Z][A-Za-z.']*(?: [A-Z][A-Za-z.']*){1,3}$/.test(x) && !HEADS.test(x) && !titles.some((r) => x.toLowerCase().includes(r.toLowerCase()))) || '';
  const amt = (w: string) => { const v = one(new RegExp(`${w}[^\\d\\n]{0,28}(\\d+(?:\\.\\d+)?)\\s*(?:lakhs?|lacs?|lpa|l\\b)`, 'i')); return v ? Number(v) : null; };
  const low = t.toLowerCase();
  const nt = t.match(/notice(?: period)?[^\d\n]{0,20}(\d+)\s*(day|month)/i);
  const nd = nt ? +nt[1] * (nt[2].toLowerCase() === 'month' ? 30 : 1) : /notice[^\n]{0,20}(?:immediate|none|nil)|immediate(?:ly)? (?:join|available)|available immediately/i.test(t) ? 0 : null;
  const city = [...CITIES.map((c) => [c.toLowerCase(), c]), ...Object.entries(ALIAS)].map(([k, c]) => [low.search(new RegExp(`\\b${k}\\b`)), c] as [number, string]).filter((x) => x[0] >= 0).sort((a, b) => a[0] - b[0])[0]?.[1] ?? '';
  const words = [...new Set([...skills, ...KNOWN_SKILLS])];
  const ex = one(/(\d+(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)[^.\n]{0,40}exp/i) || one(/experience[^\d\n]{0,20}(\d+(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)/i);
  return {
    name: cap(nm.trim()) || cap(fromFile(file)) || file, email, phone,
    exp: ex ? Number(ex) : workYears(`\n${t}`), cur: amt('current'), want: amt('expect\\w*'),
    notice: nd == null ? '' : NOTICE.find((x) => noticeDays(x) >= nd) ?? '90 days', city,
    sk: t.trim() ? words.filter((k) => new RegExp(`(?<![a-z])${rx(k.toLowerCase())}(?![a-z])`).test(low)) : null,
    resume: file, text: t,
  };
}

/** Which open role a resume is for: the title in it, then its skills. '' when it is not clear. */
export function guessRole(x: ReadResume, roles: { id: string; title: string; need: string[] }[]): string {
  const t = ` ${x.text}`.toLowerCase();
  const l = roles.map((o) => [o.id, (t.includes(o.title.toLowerCase()) ? 4 : 0) + o.need.filter((k) => x.sk?.includes(k)).length] as [string, number]).sort((a, b) => b[1] - a[1]);
  return l[0]?.[1] >= 2 && l[0][1] > (l[1]?.[1] ?? 0) ? l[0][0] : '';
}
