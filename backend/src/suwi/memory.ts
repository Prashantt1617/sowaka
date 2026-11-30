/**
 * What Suwi keeps in mind during one chat (the "keep context" note, 30 Nov
 * 2026): the lookups it last made, with their inputs, and the people it last
 * talked about. The router reads it, so "and tomorrow?", "only Design" or
 * "approve hers" reuse the last lookup with one thing changed instead of
 * starting over. Per person, for 30 minutes, cleared when a new chat starts
 * (the panel sends no history). It holds names and ids only, never numbers.
 */
import { keptGet, keptSet } from './kept';

const TTL_S = 30 * 60;
const key = (org: string, userId: string) => `suwi-mem:${org}:${userId}`;

export interface ChatMemory {
  lookups: { tool: string; args: Record<string, unknown> }[];
  people: { name: string; userId: string }[];
  at: number;
}

export async function recall(org: string, userId: string, newChat: boolean): Promise<ChatMemory | null> {
  if (newChat) return null;
  return keptGet<ChatMemory>(key(org, userId)).catch(() => null);
}

/** After an answer: the lookups it made (newest first) and the people it linked to. */
export async function remember(org: string, userId: string, prev: ChatMemory | null, lookups: { tool: string; args: Record<string, unknown> }[], people: { name: string; userId: string }[]): Promise<void> {
  if (!lookups.length && !people.length) return;
  const mem: ChatMemory = {
    lookups: (lookups.length ? lookups : prev?.lookups ?? []).slice(0, 4),
    people: [...people, ...(prev?.people ?? []).filter((p) => !people.some((x) => x.userId === p.userId))].slice(0, 8),
    at: Date.now(),
  };
  await keptSet(key(org, userId), mem, TTL_S).catch(() => undefined);
}

/** A few lines for the router and the full loop. */
export function describeMemory(mem: ChatMemory | null): string {
  if (!mem) return '';
  const lines: string[] = [];
  if (mem.lookups.length) lines.push(`Last lookups in this chat. Reuse one only for a short follow-up that leans on it ("and tomorrow?", "only Design", "what about hers"), changing only what it changes. A full question that names its own subject ("who's off tomorrow?", "who is late today") starts fresh: no manager, department or person filter from earlier unless the new question says it (30 Nov 2026: "who's off tomorrow?" kept an earlier "under Neel"):\n${mem.lookups.map((l) => `- ${l.tool} ${JSON.stringify(l.args)}`).join('\n')}`);
  if (mem.people.length) lines.push(`People talked about, most recent first ("he", "she", "them", "hers" mean these): ${mem.people.map((p) => `${p.name} (userId ${p.userId})`).join(', ')}`);
  return lines.join('\n');
}

/** People named in an answer: links of the form [Name](emp:USER_ID) and profile links. */
export function peopleIn(text: string, links: { label: string; userId?: string }[]): { name: string; userId: string }[] {
  const out: { name: string; userId: string }[] = [];
  for (const m of text.matchAll(/\[([^\]]{1,80})\]\(emp:([\w-]{4,64})\)/g)) if (!out.some((p) => p.userId === m[2])) out.push({ name: m[1], userId: m[2] });
  for (const l of links) if (l.userId && !out.some((p) => p.userId === l.userId)) out.push({ name: l.label.replace(/^Open\s+|['’]s?\s+profile$/gi, '').trim() || l.label, userId: l.userId });
  return out.slice(0, 8);
}
