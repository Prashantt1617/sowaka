/**
 * The open task of a chat: what Suwi was in the middle of when it stopped to ask HR something, to show a card, or
 * to answer. It keeps the request, the working transcript (every lookup made and what it returned) and the
 * question or card that is waiting, so HR's next message carries on from there instead of starting over:
 * "Change the grace period to 15 minutes" → "Which shift template?" → "General" still knows about the 15.
 *
 * One per person, for 30 minutes, cleared when a new chat starts or HR moves on to something else (the first
 * read says so, orchestrator.ts). Kept in Redis with Suwi's other kept data; in this process when Redis is off
 * (a local run, the checks). It holds what the tools returned to this person, nothing more.
 */
import { keptGet, keptSet, suwiRedisOn } from './kept';
import type { ContentBlock, LlmMessage } from './llm';

const TTL_S = 30 * 60;
/** A tool result older than the current step is kept up to this size; the whole transcript up to MAX_CHARS. */
const RESULT_CHARS = 6_000;
const MAX_CHARS = 150_000;
const key = (org: string, userId: string) => `suwi-task:${org}:${userId}`;
const local = new Map<string, { task: OpenTask; until: number }>();

export interface AskChoice { id: string; label: string }
export interface OpenAsk {
  id: string;
  /** The ask_user call this answers, and the results of the other calls made in the same step. */
  toolUseId: string;
  held: ContentBlock[];
  prompt: string;
  choices: AskChoice[];
}
export interface OpenTask {
  /** The message that started it, as HR typed it. */
  request: string;
  /** Where it stopped: a question to HR, a card waiting for Confirm, or an answer. */
  status: 'question' | 'preview' | 'answer';
  ask?: OpenAsk;
  cards: { id: string; title: string }[];
  /** The loop's transcript so far; empty when it could not be kept (too long, or it ended mid-step). */
  messages: LlmMessage[];
  guides: string[];
  /** What happened since it stopped ("HR confirmed …: done"), told to the model when the task carries on. */
  notes: string[];
  at: number;
}

/** The transcript as it is kept: no pictures, long tool results cut. */
function kept(messages: LlmMessage[]): LlmMessage[] {
  const out = messages.map((m): LlmMessage => {
    const { images: _images, ...rest } = m;
    if (typeof rest.content === 'string') return rest;
    return { ...rest, content: rest.content.map((b) => (b.type === 'tool_result' && b.content.length > RESULT_CHARS ? { ...b, content: `${b.content.slice(0, RESULT_CHARS)}… (cut; look it up again if you need the rest)` } : b)) };
  });
  return JSON.stringify(out).length > MAX_CHARS ? [] : out;
}

export async function loadTask(org: string, userId: string, newChat: boolean): Promise<OpenTask | null> {
  if (newChat) { await dropTask(org, userId); return null; }
  if (!suwiRedisOn()) {
    const hit = local.get(key(org, userId));
    return hit && hit.until > Date.now() ? hit.task : null;
  }
  return keptGet<OpenTask>(key(org, userId)).catch(() => null);
}

export async function saveTask(org: string, userId: string, task: Omit<OpenTask, 'at'>): Promise<void> {
  const value: OpenTask = { ...task, messages: kept(task.messages), at: Date.now() };
  if (!suwiRedisOn()) { local.set(key(org, userId), { task: value, until: Date.now() + TTL_S * 1000 }); return; }
  await keptSet(key(org, userId), value, TTL_S).catch(() => undefined);
}

export async function dropTask(org: string, userId: string): Promise<void> {
  local.delete(key(org, userId));
  if (suwiRedisOn()) await keptSet(key(org, userId), null, 1).catch(() => undefined);
}

/** Something that happened to the open task outside the chat: a card confirmed, cancelled or undone. */
export async function noteOnTask(org: string, userId: string, note: string): Promise<void> {
  const task = await loadTask(org, userId, false);
  if (!task) return;
  const { at: _at, ...rest } = task;
  await saveTask(org, userId, { ...rest, notes: [...task.notes, note].slice(-6) });
}

/** The open task in a few lines, for the first read (orchestrator.ts): enough to tell a reply from a new request. */
export function describeTask(task: OpenTask | null): string {
  if (!task) return '';
  const lines = [`- It began with: "${task.request.slice(0, 300)}"`];
  if (task.status === 'question' && task.ask) lines.push(`- Suwi then asked: "${task.ask.prompt}"${task.ask.choices.length ? ` (choices: ${task.ask.choices.map((c) => c.label).join(' | ')})` : ''} and is waiting for the answer.`);
  else if (task.status === 'preview') lines.push(`- A card is waiting for Confirm: ${task.cards.map((c) => `"${c.title}"`).join(', ') || 'a prepared change'}.`);
  else lines.push('- Suwi answered it.');
  for (const n of task.notes) lines.push(`- Since then: ${n}`);
  return `Open task in this chat:\n${lines.join('\n')}`;
}

/** The choices of an ask_user call, as the panel shows them: a label each, an id each, at most six. */
export function choicesOf(raw: unknown): AskChoice[] {
  const out: AskChoice[] = [];
  for (const c of Array.isArray(raw) ? raw : []) {
    const label = (typeof c === 'string' ? c : typeof (c as { label?: unknown })?.label === 'string' ? (c as { label: string }).label : '').trim().slice(0, 60);
    if (!label || out.some((o) => o.label.toLowerCase() === label.toLowerCase())) continue;
    const given = typeof (c as { id?: unknown })?.id === 'string' ? (c as { id: string }).id.trim().slice(0, 80) : '';
    out.push({ id: given || `choice-${out.length + 1}`, label });
    if (out.length >= 6) break;
  }
  return out;
}

export function __clearTasksForCheck(): void { local.clear(); }
