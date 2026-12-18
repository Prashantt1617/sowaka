/**
 * Suwi's line to the language model, over plain fetch (no SDK). Two providers
 * behind one shape: Google Gemini (SUWI_PROVIDER=gemini, GEMINI_API_KEY) and
 * Anthropic Claude (SUWI_PROVIDER=claude, ANTHROPIC_API_KEY), OpenAI (SUWI_PROVIDER=openai, OPENAI_API_KEY) and
 * DeepSeek (SUWI_PROVIDER=deepseek, DEEPSEEK_API_KEY; OpenAI's format at another address). The rest of Suwi
 * speaks one message format (Anthropic-style blocks); the Gemini adapter maps
 * to and from it. Keys live on the server only and never reach the dashboard.
 */
export type Provider = 'gemini' | 'claude' | 'openai' | 'deepseek';
const P = process.env.SUWI_PROVIDER;
export const SUWI_PROVIDER: Provider = P === 'claude' || P === 'gemini' || P === 'openai' || P === 'deepseek' ? P : process.env.GEMINI_API_KEY ? 'gemini' : process.env.OPENAI_API_KEY ? 'openai' : 'claude';
export const SUWI_MODEL = process.env.SUWI_MODEL || (SUWI_PROVIDER === 'gemini' ? 'gemini-3.8-flash' : SUWI_PROVIDER === 'openai' ? 'gpt-6-luna' : SUWI_PROVIDER === 'deepseek' ? 'deepseek-flash' : 'claude-sonnet-5-5');
/**
 * With DeepSeek, OpenAI stays as the backup when OPENAI_API_KEY is set: a question with a picture or a PDF (DeepSeek
 * Flash reads text only), and any round DeepSeek fails (out of credit, down, too slow) are sent to this model instead.
 */
export const SUWI_BACKUP_MODEL = process.env.SUWI_BACKUP_MODEL || 'gpt-6-luna';

/** US$ per million tokens: input, output, cached input. Matched by model-name prefix. */
const PRICES: [string, [number, number, number]][] = [
  ['gemini-4-argon', [2, 10, 0.1]], // introductory until 30 Nov 2026, then 4 / 20 / 0.2
  ['gemini-3.8-flash', [0.75, 3.75, 0.075]], // until 31 Dec 2026, then 1.5 / 7.5 / 0.15
  ['gemini-3.5-flash-lite', [0.3, 2.5, 0.03]],
  ['gpt-6-luna', [0.1, 0.5, 0.01]],
  ['deepseek-flash', [0.15, 0.6, 0.003]], // off-peak; DeepSeek doubles every rate at peak hours
  ['deepseek-v4-pro', [0.55, 2.2, 0.014]],
  ['gpt-5.6-luna', [0.2, 1.2, 0.02]],
  ['claude-sonnet-5-5', [2, 10, 0.1]],
  ['claude-opus-5-5', [4, 20, 0.2]],
  ['claude-haiku-4-5', [1, 5, 0.1]],
];

export class SuwiLlmError extends Error {
  constructor(public readonly statusCode: number, message: string) {
    super(message);
    this.name = 'SuwiLlmError';
  }
}

export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean };

/** `raw` carries the provider's own form of an assistant turn (Gemini's thought signatures must go back unchanged). */
/** `images`: files to show the model with a user message (a bill to read): base64, with its MIME type (image/* or application/pdf). */
export interface LlmMessage { role: 'user' | 'assistant'; content: string | ContentBlock[]; raw?: unknown; images?: { mimeType: string; data: string }[] }
export interface LlmTool { name: string; description: string; input_schema: Record<string, unknown> }
export interface LlmUsage { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
export interface LlmReply { content: ContentBlock[]; stop_reason: 'tool_use' | 'end_turn' | string; usage: LlmUsage; model: string; raw?: unknown }

export function llmConfigured(): boolean {
  return Boolean(SUWI_PROVIDER === 'gemini' ? process.env.GEMINI_API_KEY : SUWI_PROVIDER === 'openai' ? process.env.OPENAI_API_KEY : SUWI_PROVIDER === 'deepseek' ? process.env.DEEPSEEK_API_KEY : process.env.ANTHROPIC_API_KEY);
}

/** What a reply cost, in US$ (for the per-company budget and the audit log). */
export function costUsd(model: string, u: LlmUsage): number {
  const [i, o, c] = PRICES.find(([p]) => model.startsWith(p))?.[1] ?? PRICES.find(([p]) => SUWI_MODEL.startsWith(p))?.[1] ?? [2, 10, 0.1];
  const cached = u.cache_read_input_tokens ?? 0;
  return ((Math.max(0, (u.input_tokens ?? 0)) * i) + cached * c + (u.cache_creation_input_tokens ?? 0) * i * 1.25 + (u.output_tokens ?? 0) * o) / 1e6;
}

/**
 * One round with the model. `onText` hears the reply's text as it is written (Gemini and OpenAI stream
 * it; Claude calls it once with the whole text), so the panel can show the first words
 * while the rest comes.
 */
export async function callModel(input: { model?: string; system: string; tools?: LlmTool[]; noTools?: boolean; messages: LlmMessage[]; maxTokens?: number; onText?: (soFar: string) => void; thinking?: string }): Promise<LlmReply> {
  const reply = await (SUWI_PROVIDER === 'gemini' ? callGemini(input) : SUWI_PROVIDER === 'openai' ? callOpenAI(input) : SUWI_PROVIDER === 'deepseek' ? callDeepSeek(input) : callClaude(input));
  if (input.onText && SUWI_PROVIDER === 'claude') {
    const text = reply.content.filter((b): b is Extract<ContentBlock, { type: 'text' }> => b.type === 'text').map((b) => b.text).join('\n');
    if (text) input.onText(text);
  }
  return reply;
}

/**
 * How long Gemini thinks before answering (`SUWI_THINKING`: minimal, low, medium, high, or off to
 * send nothing). Thinking is written out like the answer, token by token, and Suwi's questions are
 * lookups, so "low" saves seconds. A model that refuses the setting is asked again without it, once.
 */
const THINKING = (process.env.SUWI_THINKING ?? 'low').trim();
let thinkingRefused = false;
const thinkingConfig = () => (THINKING && THINKING !== 'off' && !thinkingRefused ? { thinkingConfig: { thinkingLevel: THINKING } } : {});

/** The request, tried up to three times when the service is busy; the first good response (its body not read yet). */
async function send(url: string, headers: Record<string, string>, body: unknown): Promise<Response> {
  let lastError = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) })
      .catch((e: Error) => { lastError = e.message; return null; });
    if (!res) continue;
    if (res.ok) return res;
    const text = await res.text();
    lastError = `${res.status}: ${text.slice(0, 300)}`;
    // Overloaded or rate limited: wait and try again. Anything else is final.
    if (res.status !== 429 && res.status !== 529 && res.status !== 503 && res.status < 500) break;
    await new Promise((r) => setTimeout(r, 800 * (attempt + 1) + Math.random() * 400));
  }
  if (lastError.startsWith('429')) throw new SuwiLlmError(429, "The AI service has run out of quota for now (its plan or billing needs a look). Try again in a few minutes.");
  throw new SuwiLlmError(502, `Suwi couldn't reach the AI service (${lastError.slice(0, 120) || 'no response'})`);
}

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<unknown> {
  return (await send(url, headers, body)).json();
}

// —— Anthropic Claude ——
async function callClaude(input: { model?: string; system: string; tools?: LlmTool[]; noTools?: boolean; messages: LlmMessage[]; maxTokens?: number }): Promise<LlmReply> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new SuwiLlmError(503, 'Suwi is not set up on this server yet (no ANTHROPIC_API_KEY)');
  const model = input.model ?? SUWI_MODEL;
  // The fixed part (instructions, then tools) is cached: questions in the next few minutes read it at a tenth of the price.
  const tools = (input.tools ?? []).map((t, i, all) => (i === all.length - 1 ? { ...t, cache_control: { type: 'ephemeral' } } : t));
  const reply = await post('https://api.anthropic.com/v1/messages', { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, {
    model, max_tokens: input.maxTokens ?? 1500,
    system: [{ type: 'text', text: input.system, cache_control: { type: 'ephemeral' } }],
    ...(tools.length ? { tools } : {}),
    ...(tools.length && input.noTools ? { tool_choice: { type: 'none' } } : {}),
    messages: input.messages.map(({ role, content, images }) => ({
      role,
      content: images?.length
        ? [...images.map((im) => (im.mimeType === 'application/pdf' ? { type: 'document', source: { type: 'base64', media_type: im.mimeType, data: im.data } } : { type: 'image', source: { type: 'base64', media_type: im.mimeType, data: im.data } })), ...(typeof content === 'string' ? [{ type: 'text', text: content }] : content)]
        : content,
    })),
  }) as LlmReply;
  return reply;
}

// —— Google Gemini ——
type GPart = { text?: string; thought?: boolean; inlineData?: { mimeType: string; data: string }; functionCall?: { name: string; args?: Record<string, unknown>; id?: string }; functionResponse?: { name: string; response: unknown; id?: string }; thoughtSignature?: string };

/** JSON Schema as Gemini's function declarations accept it (a subset of OpenAPI). */
function geminiSchema(s: unknown): unknown {
  if (!s || typeof s !== 'object') return s;
  if (Array.isArray(s)) return s.map(geminiSchema);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s as Record<string, unknown>)) {
    if (k === 'additionalProperties' || k === '$schema') continue;
    out[k] = k === 'properties' ? Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([pk, pv]) => [pk, geminiSchema(pv)])) : geminiSchema(v);
  }
  return out;
}

async function callGemini(input: { model?: string; system: string; tools?: LlmTool[]; noTools?: boolean; messages: LlmMessage[]; maxTokens?: number; onText?: (soFar: string) => void; thinking?: string }): Promise<LlmReply> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new SuwiLlmError(503, 'Suwi is not set up on this server yet (no GEMINI_API_KEY)');
  const model = input.model ?? SUWI_MODEL;
  // Tool results name the function they answer; Gemini has no call ids of its own on older models.
  const nameOfCall = new Map<string, string>();
  const contents = input.messages.map((m) => {
    if (m.role === 'assistant') {
      if (Array.isArray(m.raw)) return { role: 'model', parts: m.raw as GPart[] };
      const parts: GPart[] = typeof m.content === 'string' ? [{ text: m.content }] : m.content.flatMap((b): GPart[] => {
        if (b.type === 'text') return [{ text: b.text }];
        if (b.type === 'tool_use') { nameOfCall.set(b.id, b.name); return [{ functionCall: { name: b.name, args: b.input } }]; }
        return [];
      });
      return { role: 'model', parts };
    }
    const parts: GPart[] = [...(m.images ?? []).map((im): GPart => ({ inlineData: { mimeType: im.mimeType, data: im.data } })), ...(typeof m.content === 'string' ? [{ text: m.content }] : m.content.flatMap((b): GPart[] => {
      if (b.type === 'text') return [{ text: b.text }];
      if (b.type === 'tool_result') {
        let response: unknown;
        try { response = JSON.parse(b.content); } catch { response = { text: b.content }; }
        if (response === null || typeof response !== 'object' || Array.isArray(response)) response = { result: response };
        return [{ functionResponse: { name: nameOfCall.get(b.tool_use_id) ?? b.tool_use_id.split('#')[0], response: b.is_error ? { error: b.content } : response } }];
      }
      return [];
    }))];
    return { role: 'user', parts };
  });
  const tools = input.tools ?? [];
  const body = {
    systemInstruction: { parts: [{ text: input.system }] },
    contents,
    ...(tools.length ? { tools: [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: geminiSchema(t.input_schema) })) }] } : {}),
    ...(tools.length && input.noTools ? { toolConfig: { functionCallingConfig: { mode: 'NONE' } } } : {}),
    // Thinking tokens count as output on Gemini, so leave room beyond the answer itself.
    // A call that names its own thinking level (the fast writer asks for the least) uses that; 'off' sends none.
    generationConfig: { maxOutputTokens: (input.maxTokens ?? 1500) + (input.thinking === 'off' || input.thinking === 'minimal' ? 200 : 2500), ...(input.thinking !== undefined ? (input.thinking === 'off' ? {} : { thinkingConfig: { thinkingLevel: input.thinking } }) : thinkingConfig()) },
  };
  const base = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`;
  let res: GeminiReply;
  try {
    res = input.onText ? await streamGemini(`${base}:streamGenerateContent?alt=sse`, key, body, input.onText) : await post(`${base}:generateContent`, { 'x-goog-api-key': key }, body) as GeminiReply;
  } catch (e) {
    // A call that named its own level and was refused: once more with none (only this call).
    if (input.thinking !== undefined && input.thinking !== 'off' && /thinking|\(400:/i.test((e as Error).message)) return callGemini({ ...input, thinking: 'off' });
    // A model that doesn't take the thinking setting: once more without it, and never again.
    if (!thinkingRefused && /thinking|\(400:/i.test((e as Error).message) && 'thinkingConfig' in body.generationConfig) {
      thinkingRefused = true;
      return callGemini(input);
    }
    throw e;
  }
  if (res.promptFeedback?.blockReason) throw new SuwiLlmError(400, `The AI service declined this question (${res.promptFeedback.blockReason})`);
  const parts = res.candidates?.[0]?.content?.parts ?? [];
  const content: ContentBlock[] = [];
  parts.forEach((p, i) => {
    if (p.functionCall) {
      const id = `${p.functionCall.name}#${i}#${Math.random().toString(36).slice(2, 8)}`;
      content.push({ type: 'tool_use', id, name: p.functionCall.name, input: p.functionCall.args ?? {} });
    } else if (p.text && !p.thought) content.push({ type: 'text', text: p.text });
  });
  const u = res.usageMetadata ?? {};
  const cached = u.cachedContentTokenCount ?? 0;
  return {
    content,
    stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn',
    // Gemini bills thinking tokens as output.
    usage: { input_tokens: (u.promptTokenCount ?? 0) - cached, output_tokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0), cache_read_input_tokens: cached },
    model: res.modelVersion ?? model,
    raw: parts,
  };
}

// —— OpenAI (Chat Completions) ——
type GeminiReply = {
  candidates?: { content?: { parts?: GPart[] }; finishReason?: string }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; cachedContentTokenCount?: number; thoughtsTokenCount?: number };
  modelVersion?: string;
  promptFeedback?: { blockReason?: string };
};

/**
 * Gemini's streamed reply (server-sent events), put back together as one reply. Every part is kept
 * as it came (thought signatures included: they must go back unchanged next round); `onText` hears
 * the visible text so far each time more arrives. A failure before the stream starts is retried
 * like `post`; once text has been shown, a broken stream fails the round.
 */
async function streamGemini(url: string, key: string, body: unknown, onText: (soFar: string) => void): Promise<GeminiReply> {
  let res: Response | null = null;
  let lastError = '';
  for (let attempt = 0; attempt < 3 && !res; attempt++) {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) })
      .catch((e: Error) => { lastError = e.message; return null; });
    if (!r) continue;
    if (r.ok && r.body) { res = r; break; }
    lastError = `${r.status}: ${(await r.text()).slice(0, 300)}`;
    if (r.status !== 429 && r.status !== 503 && r.status < 500) break;
    await new Promise((w) => setTimeout(w, 800 * (attempt + 1) + Math.random() * 400));
  }
  if (!res) {
    if (lastError.startsWith('429')) throw new SuwiLlmError(429, 'The AI service has run out of quota for now (its plan or billing needs a look). Try again in a few minutes.');
    throw new SuwiLlmError(502, `Suwi couldn't reach the AI service (${lastError.slice(0, 120) || 'no response'})`);
  }
  const parts: GPart[] = [];
  const out: GeminiReply = {};
  let text = '';
  let buffer = '';
  const decoder = new TextDecoder();
  const take = (event: string) => {
    const data = event.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
    if (!data || data === '[DONE]') return;
    const chunk = JSON.parse(data) as GeminiReply;
    if (chunk.promptFeedback) out.promptFeedback = chunk.promptFeedback;
    if (chunk.usageMetadata) out.usageMetadata = chunk.usageMetadata;
    if (chunk.modelVersion) out.modelVersion = chunk.modelVersion;
    const fresh = chunk.candidates?.[0]?.content?.parts ?? [];
    parts.push(...fresh);
    const added = fresh.filter((p) => p.text && !p.thought).map((p) => p.text).join('');
    if (added) { text += added; onText(text); }
  };
  for await (const piece of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(piece, { stream: true }).replace(/\r\n/g, '\n');
    let cut: number;
    while ((cut = buffer.indexOf('\n\n')) >= 0) { take(buffer.slice(0, cut)); buffer = buffer.slice(cut + 2); }
  }
  if (buffer.trim()) take(buffer);
  out.candidates = [{ content: { parts } }];
  return out;
}

/** For checks: the Gemini round on its own (a stub fetch stands in for the service). */
export const callGeminiForCheck = (input: Parameters<typeof callGemini>[0]) => callGemini(input);

type OPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
type OMsg = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string | OPart[] | null; tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[]; tool_call_id?: string };

/**
 * GPT Luna's thinking (reasoning_effort: none | low | medium | high). With function tools it must be 'none' on
 * /v1/chat/completions (else a 400); 'none' is also the quickest and answered as well in our tests (24 Nov:
 * ~1.1 s vs ~1.9 s by default). Suwi's 'minimal'/'off' map to 'none'; everything else to 'low'.
 */
export function openAiReasoning(hasTools: boolean, thinking?: string): 'none' | 'low' {
  if (hasTools) return 'none';
  if (thinking === 'minimal' || thinking === 'none' || thinking === 'off') return 'none';
  // Otherwise 'low': as accurate as the default in our tests, and quicker (~1.4 s vs ~1.9 s).
  return 'low';
}

type OpenAiReply = { choices?: { message?: { content?: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_cache_hit_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } }; model?: string };

/** A streamed chat completion put back together as the plain reply: text deltas heard as they come, tool calls joined by index. */
async function streamOpenAI(url: string, headers: Record<string, string>, body: unknown, onText: (soFar: string) => void): Promise<OpenAiReply> {
  const res = await send(url, headers, body);
  if (!res.body) throw new SuwiLlmError(502, "Suwi couldn't read the AI service's reply");
  let text = '';
  let buffer = '';
  const calls: { id: string; name: string; args: string }[] = [];
  const out: OpenAiReply = {};
  const decoder = new TextDecoder();
  const take = (event: string) => {
    const data = event.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
    if (!data || data === '[DONE]') return;
    const chunk = JSON.parse(data) as { model?: string; usage?: OpenAiReply['usage']; choices?: { delta?: { content?: string | null; tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[] } }[] };
    if (chunk.model) out.model = chunk.model;
    if (chunk.usage) out.usage = chunk.usage;
    const delta = chunk.choices?.[0]?.delta;
    if (delta?.content) { text += delta.content; onText(text); }
    for (const t of delta?.tool_calls ?? []) {
      const c = (calls[t.index] ??= { id: '', name: '', args: '' });
      if (t.id) c.id = t.id;
      if (t.function?.name) c.name += t.function.name;
      if (t.function?.arguments) c.args += t.function.arguments;
    }
  };
  for await (const piece of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(piece, { stream: true }).replace(/\r\n/g, '\n');
    let cut: number;
    while ((cut = buffer.indexOf('\n\n')) >= 0) { take(buffer.slice(0, cut)); buffer = buffer.slice(cut + 2); }
  }
  if (buffer.trim()) take(buffer);
  const toolCalls = calls.filter(Boolean).map((c) => ({ id: c.id, function: { name: c.name, arguments: c.args } }));
  out.choices = [{ message: { content: text || null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) } }];
  return out;
}

type OpenAiInput = { model?: string; system: string; tools?: LlmTool[]; noTools?: boolean; messages: LlmMessage[]; maxTokens?: number; thinking?: string; onText?: (soFar: string) => void };

/** The models Suwi names for OpenAI (gpt-…); with DeepSeek they are read as DeepSeek's own. */
const deepSeekModel = (model: string | undefined) => (!model || /^gpt-|luna/i.test(model) ? SUWI_MODEL : model);

/**
 * DeepSeek, in OpenAI's format at DeepSeek's address. A picture or PDF, or a round DeepSeek fails, goes to the
 * backup model on OpenAI when there is a key for it (SUWI_BACKUP_MODEL); the answer then says which model wrote it.
 */
async function callDeepSeek(input: OpenAiInput): Promise<LlmReply> {
  const key = process.env.DEEPSEEK_API_KEY;
  const backup = process.env.OPENAI_API_KEY ? () => callOpenAI({ ...input, model: SUWI_BACKUP_MODEL }) : null;
  if (input.messages.some((m) => m.images?.length)) {
    if (backup) return backup();
    throw new SuwiLlmError(400, 'Suwi cannot read pictures or PDFs with its current AI service.');
  }
  if (!key) {
    if (backup) return backup();
    throw new SuwiLlmError(503, 'Suwi is not set up on this server yet (no DEEPSEEK_API_KEY)');
  }
  let streamed = false;
  const onText = input.onText ? (soFar: string) => { streamed = true; input.onText!(soFar); } : undefined;
  try {
    const via = { url: 'https://api.deepseek.com/chat/completions', key, deepseek: true };
    const reply = await callOpenAI({ ...input, model: deepSeekModel(input.model), onText }, via);
    // A reply with no words and no tool call (its whole budget spent thinking): asked once more, thinking off.
    if (!reply.content.length && !streamed) return await callOpenAI({ ...input, model: deepSeekModel(input.model), onText, thinking: 'none' }, via);
    return reply;
  } catch (e) {
    // Words already shown are not taken back: only a round that failed before writing anything is handed over.
    if (backup && !streamed) return backup();
    throw e;
  }
}

async function callOpenAI(input: OpenAiInput, via?: { url: string; key: string; deepseek?: boolean }): Promise<LlmReply> {
  const key = via?.key ?? process.env.OPENAI_API_KEY;
  if (!key) throw new SuwiLlmError(503, 'Suwi is not set up on this server yet (no OPENAI_API_KEY)');
  const model = input.model ?? SUWI_MODEL;
  // The system prompt first and unchanged between questions: OpenAI caches a repeated prefix automatically.
  const messages: OMsg[] = [{ role: 'system', content: input.system }];
  for (const m of input.messages) {
    const images: OPart[] = (m.images ?? []).map((im) => ({ type: 'image_url', image_url: { url: `data:${im.mimeType};base64,${im.data}` } }));
    if (typeof m.content === 'string') {
      messages.push({ role: m.role, content: images.length ? [...images, { type: 'text', text: m.content }] : m.content });
      continue;
    }
    if (m.role === 'assistant') {
      const text = m.content.filter((b): b is Extract<ContentBlock, { type: 'text' }> => b.type === 'text').map((b) => b.text).join('\n');
      const calls = m.content.filter((b): b is Extract<ContentBlock, { type: 'tool_use' }> => b.type === 'tool_use');
      messages.push({ role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls.map((c) => ({ id: c.id, type: 'function' as const, function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) } })) } : {}) });
    } else {
      for (const b of m.content) {
        if (b.type === 'text') messages.push({ role: 'user', content: images.length ? [...images, { type: 'text', text: b.text }] : b.text });
        else if (b.type === 'tool_result') messages.push({ role: 'tool', tool_call_id: b.tool_use_id, content: b.content });
      }
    }
  }
  const tools = input.tools ?? [];
  const body = {
    model, messages,
    // DeepSeek takes max_tokens and its own thinking switch. Flash thinks before every answer unless told not to, and
    // the thinking counts against max_tokens (17 Dec 2026, Convrse: a summary came back empty, all 900 tokens spent
    // thinking). It thinks only where Luna would (a draft or analysis writer, no tools), with room for both.
    // 'deep' (the full loop, 18 Dec 2026): DeepSeek thinks between tool calls too (checked on the live key: tools and
    // thinking together, ~0.5–0.8 s a round, the reasoning need not be sent back). Luna keeps 'none' with tools.
    ...(via?.deepseek
      ? (input.thinking === 'deep' || openAiReasoning((input.tools ?? []).length > 0, input.thinking) === 'low'
        ? { max_tokens: (input.maxTokens ?? 1500) + 3000, thinking: { type: 'enabled' } }
        : { max_tokens: (input.maxTokens ?? 1500) + 500, thinking: { type: 'disabled' } })
      : { max_completion_tokens: (input.maxTokens ?? 1500) + 1500, reasoning_effort: openAiReasoning((input.tools ?? []).length > 0, input.thinking) }),
    ...(tools.length ? { tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } })) } : {}),
    // The last round may not call tools: it writes the answer from what it has (agent.ts).
    ...(tools.length && input.noTools ? { tool_choice: 'none' } : {}),
  };
  const url = via?.url ?? 'https://api.openai.com/v1/chat/completions';
  const headers = { authorization: `Bearer ${key}` };
  // Streamed when the panel is waiting for words (24 Nov): the first ones show in about a second instead of after the whole reply.
  const res = input.onText
    ? await streamOpenAI(url, headers, { ...body, stream: true, stream_options: { include_usage: true } }, input.onText)
    : await post(url, headers, body) as OpenAiReply;
  const msg = res.choices?.[0]?.message;
  const content: ContentBlock[] = [];
  if (msg?.content) content.push({ type: 'text', text: msg.content });
  for (const c of msg?.tool_calls ?? []) {
    let args: Record<string, unknown> = {};
    try { args = JSON.parse(c.function.arguments || '{}'); } catch { args = {}; }
    content.push({ type: 'tool_use', id: c.id, name: c.function.name, input: args });
  }
  const u = res.usage ?? {};
  // OpenAI reports cached input under prompt_tokens_details; DeepSeek as prompt_cache_hit_tokens.
  const cached = u.prompt_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens ?? 0;
  return {
    content,
    stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn',
    usage: { input_tokens: (u.prompt_tokens ?? 0) - cached, output_tokens: u.completion_tokens ?? 0, cache_read_input_tokens: cached },
    model: res.model ?? model,
  };
}
