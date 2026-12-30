// Filing people's documents from files on HR's computer (30 Dec 2026): what a file is and whose it is, read
// from its name ("Ravi Sharma Aadhaar Card.pdf" → Ravi Sharma's Aadhaar card). Pure functions; the pages
// that use them are People › Import › Documents and the profile's "File a document".
import { EMPLOYEE_DOCUMENT_TYPES } from '../../services/hrms';

export type DocumentType = typeof EMPLOYEE_DOCUMENT_TYPES[number];

/** In order: the first rule a file name passes is its type. The more specific forms come before "form". */
const TYPE_RULES: { type: DocumentType; is: RegExp }[] = [
  { type: 'Form 11', is: /\bform\s*(no\.?\s*)?11\b|\bform11\b|\bpf\s*(declaration|form)\b/ },
  { type: 'Enrolment form', is: /\benrol+e?ment\b|\battestation\b/ },
  { type: 'Joining form', is: /\bjoining\s*form\b|\bjoining\b/ },
  { type: 'Asset handover form', is: /\basset\b|\bhand\s*over\b/ },
  { type: 'Aadhaar card', is: /\baa?dh?aa?r\b|\badhar\b|\buid(ai)?\b/ },
  { type: 'PAN card', is: /\bpan\b/ },
  { type: 'Bank detail', is: /\bbank\b|\bpass\s*book\b|\bcheque\b|\bcancel+ed\b/ },
  { type: 'Photograph', is: /\bphoto(graph)?\b|\bpassport\s*size\b|\bpic(ture)?\b/ },
  { type: 'Offer letter', is: /\boffer\b|\bcall\s*letter\b|\bappointment\b/ },
  { type: 'Experience letter', is: /\bexperience\b|\brelieving\b/ },
  { type: 'Resume', is: /\bresume\b|\bcv\b|\bbio\s*data\b/ },
  { type: 'Education certificate', is: /\bmark\s*sheet\b|\bcertificate\b|\bdegree\b|\b10th\b|\b12th\b|\bdiploma\b/ },
  { type: 'Address proof', is: /\baddress\b|\bration\b|\bvoter\b|\belectricity\b/ },
  { type: 'Agreement', is: /\bagreement\b|\bbond\b|\bnda\b/ },
  { type: 'ID proof', is: /\bid\s*proof\b|\bdriving\b|\blicen[cs]e\b|\bpassport\b/ },
];
/** Words that are about the document, not the person: taken out before the name is read. */
const NOT_A_NAME = /\b(form|no|card|copy|scan(ned)?|details?|front|back|page|pg|new|final|signed|updated?|doc(ument)?|file|img|image|whatsapp|adobe|pdf|jpe?g|png|of|and|the|mr|mrs|ms|shri|smt)\b/g;

const clean = (s: string) => s.toLowerCase().replace(/\.[a-z0-9]{2,5}$/, '').replace(/[_\-.,()[\]+]+/g, ' ').replace(/\s+/g, ' ').trim();

/** What the file is, by its name; undefined when the name does not say. */
export function typeFromFileName(fileName: string): DocumentType | undefined {
  const k = clean(fileName);
  return TYPE_RULES.find((r) => r.is.test(k))?.type;
}

/** The part of a file name that is the person: the name with the document's words and any numbers taken out. */
export function nameFromFileName(fileName: string): string {
  let k = clean(fileName);
  for (const r of TYPE_RULES) k = k.replace(new RegExp(r.is.source, 'g'), ' ');
  return k.replace(NOT_A_NAME, ' ').replace(/\b\d+\b/g, ' ').replace(/\s+/g, ' ').trim();
}

export type FilingPerson = { id: string; name: string; employeeId: string; location: string; fatherName?: string };
export type PersonMatch = { person?: FilingPerson; candidates: FilingPerson[]; how: 'code' | 'name' | 'several' | 'none' };

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);

/**
 * Whose file it is. An employee code in the name settles it. Otherwise the name: every word of the file's
 * name must be a word of the person's name, or the other way round ("Ravi Sharma" is "Ravi Sharma Singh"
 * only when nobody else fits). More than one person fits: none is picked, HR chooses from the candidates.
 */
export function personFromFileName(fileName: string, people: FilingPerson[]): PersonMatch {
  const raw = clean(fileName);
  const tokens = new Set(raw.split(' '));
  const byCode = people.filter((p) => { const c = p.employeeId.trim().toLowerCase(); return c.length >= 3 && c !== '—' && (tokens.has(c) || tokens.has(c.replace(/[^a-z0-9]/g, '')) || raw.includes(c)); });
  if (byCode.length === 1) return { person: byCode[0], candidates: byCode, how: 'code' };
  const want = words(nameFromFileName(fileName));
  if (want.length === 0) return { candidates: [], how: 'none' };
  const exact: FilingPerson[] = []; const partial: FilingPerson[] = [];
  for (const p of people) {
    const have = words(p.name);
    if (have.length === 0) continue;
    if (have.length === want.length && have.every((w) => want.includes(w))) exact.push(p);
    else if (want.length >= 2 && want.every((w) => have.includes(w))) partial.push(p);
    else if (have.length >= 2 && have.every((w) => want.includes(w))) partial.push(p);
  }
  if (exact.length === 1) return { person: exact[0], candidates: exact, how: 'name' };
  if (exact.length > 1) return { candidates: exact, how: 'several' };
  if (partial.length === 1) return { person: partial[0], candidates: partial, how: 'name' };
  if (partial.length > 1) return { candidates: partial, how: 'several' };
  // A single word ("Rajesh Aadhaar.pdf"): only people whose whole name is that word, or who start with it.
  if (want.length === 1) {
    const one = people.filter((p) => words(p.name)[0] === want[0]);
    if (one.length === 1 && words(one[0].name).length === 1) return { person: one[0], candidates: one, how: 'name' };
    if (one.length > 0) return { candidates: one.slice(0, 12), how: 'several' };
  }
  return { candidates: [], how: 'none' };
}

/** Files the server takes: PDF or a picture, up to 10 MB. */
export function fileProblem(file: File): string | undefined {
  if (file.size > 10 * 1024 * 1024) return 'Larger than 10 MB';
  if (!/\.(pdf|jpe?g|png|webp|heic)$/i.test(file.name) && !/^(application\/pdf|image\/)/.test(file.type)) return 'Not a PDF or a picture';
  return undefined;
}
