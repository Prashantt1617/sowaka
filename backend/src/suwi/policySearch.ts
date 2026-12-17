/**
 * Finding what a company's own policy documents say (policy_documents, the texts employees read in the app), by
 * meaning as well as by words: "what is our notice period" finds the section headed "Leaving the company".
 *
 * Each active policy is cut into its sections (## headings), and each section is turned into an embedding (a list
 * of numbers for its meaning) with OpenAI's embedding model, kept in suwi_policy_chunks with the policy's version.
 * A question is embedded the same way, and sections are ranked by how close their meaning is, plus a little for
 * shared words (so an exact term still wins). Changed policies are embedded again the next time anyone searches;
 * removed or hidden ones are dropped. Only policy text is embedded: never people's records or figures, which are
 * always read live.
 *
 * Without an OpenAI key (or if it fails) the ranking is by shared words only, so the search still answers.
 */
import { getDb, policyDocuments } from '../config/db';
import { questionWords } from './words';

/** How many of the question's words a section has (0–1): an exact term still counts when meaning is close. */
const coverage = (q: Set<string>, text: string) => { if (!q.size) return 0; const t = questionWords(text); let n = 0; for (const w of q) if (t.has(w)) n += 1; return n / q.size; };

const MODEL = () => process.env.SUWI_EMBED_MODEL || 'text-embedding-3-small';
const SECTION_CHARS = 1_100;

interface PolicyChunk {
  org: string;
  key: string;
  title: string;
  /** The policy's text version (or its last change): a different stamp means embed again. */
  stamp: string;
  section: string;
  text: string;
  model: string;
  vector?: number[];
}
const chunksCol = () => getDb().collection<PolicyChunk>('suwi_policy_chunks');
let indexed = false;
const indexing = new Map<string, Promise<void>>();

/** A policy's text as sections: each "## Heading" with what follows, long ones cut at paragraph breaks. */
export function sectionsOf(title: string, body: string): { section: string; text: string }[] {
  const out: { section: string; text: string }[] = [];
  const parts = body.split(/\n(?=##\s)/);
  for (const part of parts) {
    const m = /^##\s+(.+)\n?([\s\S]*)$/.exec(part.trim());
    const heading = m ? m[1].trim() : title;
    const text = (m ? m[2] : part).trim();
    if (!text) continue;
    let piece = '';
    for (const para of text.split(/\n{2,}/)) {
      if (piece && piece.length + para.length > SECTION_CHARS) { out.push({ section: heading, text: piece.trim() }); piece = ''; }
      piece += `${para}\n\n`;
    }
    if (piece.trim()) out.push({ section: heading, text: piece.trim() });
  }
  return out;
}

async function embed(texts: string[]): Promise<number[][] | null> {
  const key = process.env.OPENAI_API_KEY;
  if (!key || !texts.length) return null;
  const res = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: MODEL(), input: texts.map((t) => t.slice(0, 6_000)) }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!res?.ok) return null;
  const d = await res.json().catch(() => null) as { data?: { index: number; embedding: number[] }[] } | null;
  if (!d?.data?.length) return null;
  const out: number[][] = new Array(texts.length);
  for (const row of d.data) out[row.index] = row.embedding;
  return out.every(Array.isArray) ? out : null;
}

/** Brings the company's stored sections in line with its active policies: new or changed ones are cut and embedded. */
async function syncIndex(org: string): Promise<void> {
  if (!indexed) { indexed = true; await chunksCol().createIndex({ org: 1, key: 1 }).catch(() => undefined); }
  const docs = await policyDocuments().find({ org, active: true }, { projection: { _id: 0, key: 1, title: 1, body: 1, version: 1, textUpdatedAt: 1, updatedAt: 1 } }).toArray();
  const stampOf = (d: (typeof docs)[number]) => `${(d as { version?: number }).version ?? ''}|${((d as { textUpdatedAt?: Date }).textUpdatedAt ?? d.updatedAt)?.toISOString?.() ?? ''}|${MODEL()}`;
  const have = await chunksCol().aggregate<{ _id: string; stamp: string; vectors: number }>([
    { $match: { org } }, { $group: { _id: '$key', stamp: { $first: '$stamp' }, vectors: { $sum: { $cond: [{ $isArray: '$vector' }, 1, 0] } } } },
  ]).toArray();
  const haveOf = new Map(have.map((h) => [h._id, h]));
  const live = new Set(docs.map((d) => d.key));
  const gone = have.map((h) => h._id).filter((k) => !live.has(k));
  if (gone.length) await chunksCol().deleteMany({ org, key: { $in: gone } });
  for (const d of docs) {
    const stamp = stampOf(d);
    const h = haveOf.get(d.key);
    // Up to date, and embedded (or there is still no key to embed with).
    if (h && h.stamp === stamp && (h.vectors > 0 || !process.env.OPENAI_API_KEY)) continue;
    const sections = sectionsOf(d.title, d.body ?? '');
    if (!sections.length) { await chunksCol().deleteMany({ org, key: d.key }); continue; }
    const vectors = await embed(sections.map((s) => `${d.title} · ${s.section}\n${s.text}`)).catch(() => null);
    await chunksCol().deleteMany({ org, key: d.key });
    await chunksCol().insertMany(sections.map((s, k) => ({ org, key: d.key, title: d.title, stamp, section: s.section, text: s.text, model: MODEL(), ...(vectors ? { vector: vectors[k] } : {}) })));
  }
}

const cosine = (a: number[], b: number[]) => {
  let dot = 0; let na = 0; let nb = 0;
  for (let k = 0; k < a.length && k < b.length; k++) { dot += a[k] * b[k]; na += a[k] * a[k]; nb += b[k] * b[k]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
};

export interface PolicyHit { policy: string; key: string; section: string; text: string; score: number; by: 'meaning' | 'words' }

/** The sections of the company's policies that best answer a question, best first ([] when none come close). */
export async function searchPolicies(org: string, question: string, take = 4): Promise<{ hits: PolicyHit[]; policies: number; byMeaning: boolean }> {
  let job = indexing.get(org);
  if (!job) { job = syncIndex(org).finally(() => indexing.delete(org)); indexing.set(org, job); }
  await job;
  const chunks = await chunksCol().find({ org }).toArray();
  if (!chunks.length) return { hits: [], policies: 0, byMeaning: false };
  const q = questionWords(question);
  const withVectors = chunks.some((c) => Array.isArray(c.vector));
  const qv = withVectors ? (await embed([question]).catch(() => null))?.[0] ?? null : null;
  const ranked = chunks.map((c) => {
    const words = coverage(q, `${c.title} ${c.section} ${c.text}`);
    const meaning = qv && c.vector ? cosine(qv, c.vector) : 0;
    return { c, words, meaning, score: qv ? meaning + 0.15 * words : words };
  }).sort((a, b) => b.score - a.score);
  // Close enough to be about the question: by meaning above a floor, or sharing words when meaning is not available.
  const hits = ranked.filter((r) => (qv ? r.meaning >= 0.3 || r.words >= 0.5 : r.words >= 0.34)).slice(0, take);
  return {
    hits: hits.map((r) => ({ policy: r.c.title, key: r.c.key, section: r.c.section, text: r.c.text, score: Math.round(r.score * 100) / 100, by: qv ? 'meaning' : 'words' })),
    policies: new Set(chunks.map((c) => c.key)).size,
    byMeaning: Boolean(qv),
  };
}
