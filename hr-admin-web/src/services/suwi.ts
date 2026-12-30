// Suwi, the HR assistant: ask, confirm or undo a prepared action, settings and activity.
import { api, BASE_URL, getToken } from './http';

/** A review Suwi walked a manager through: opens the review page with these scores and comments filled in. */
export type SuwiReviewPrefill = { userId: string; period: string; parameters: { parameterId: string; score: number; note: string }[] };
/** `param`: what the page opens on, passed to setView (filters as `key=value&…`, read with viewFilters). */
export type SuwiLink = { label: string; view?: string; userId?: string; tab?: string; review?: SuwiReviewPrefill; url?: string; file?: { path: string; name: string; size: number }; param?: string };
export type SuwiProposal = {
  id: string; kind: string; area: string; title: string; summary: string;
  lines: { text: string; why?: string; tone?: 'info' | 'warn' }[];
  effectiveFrom?: string; undoable: boolean; typeToConfirm?: string;
  status: 'pending' | 'done' | 'failed' | 'cancelled' | 'undone' | 'expired'; message?: string;
  /** A bulk change: each person's current and new value, and who was left out. */
  preview?: { field: string; rows: { name: string; current: string; next: string }[]; skipped: { who: string; reason: string }[] };
};
/** A list Suwi shows as a table under its answer (drawn from the data, not written by the model). */
/** A list under the answer; `report` is the dashboard page with the same filters ("See all in …"). */
export type SuwiTable = { title: string; columns: string[]; rows: (string | number)[][]; report?: SuwiLink };
/** A question Suwi stopped to ask: tapping a choice sends its id back with the reply, so the task carries on with exactly that one. */
export type SuwiAsk = { id: string; prompt: string; choices: { id: string; label: string }[] };
export type SuwiChoice = { askId: string; id: string };
/** What is on screen when a question is asked: the page, its filters, and the person whose profile is open. */
export type SuwiScreen = { view: string; param?: string; person?: { userId: string; tab?: string } };
export type SuwiAnswer = { text: string; checked: string[]; links: SuwiLink[]; proposals: SuwiProposal[]; costUsd: number; tables?: SuwiTable[]; path?: SuwiPath; followUps?: string[]; id?: string; kind?: 'question' | 'preview' | 'answer'; ask?: SuwiAsk };
/** 👍 / 👎 on one answer; a 👎 may say why. */
export type SuwiFeedbackReason = 'wrong' | 'incomplete' | 'too_long' | 'cant_do' | 'other';
export const sendSuwiFeedback = (id: string, vote: 'up' | 'down', reason?: SuwiFeedbackReason) =>
  api('/suwi/feedback', { method: 'POST', body: { id, vote, ...(reason ? { reason } : {}) } });
export type SuwiPath = 'instant' | 'model' | 'cache' | 'planner' | 'prepared' | 'router' | 'lesson';
export type SuwiHistoryTurn = { role: 'user' | 'assistant'; text: string };

/**
 * A slow answer comes back as a ticket (`pending`); the answer is then fetched
 * every half second (with `partial`: the text written so far) until it is ready, for up to 5 minutes; meanwhile `onChecking` hears what Suwi is
 * looking at ("Attendance for 17 Nov"), for the panel to show. The signal keeps each check
 * out of the 20-second GET cache in http.ts.
 */
/** A file sent with a question: an image as base64, or a spreadsheet already read into CSV text. */
export type SuwiAttachment =
  | { kind: 'image'; name: string; mimeType: 'image/png' | 'image/jpeg'; data: string }
  | { kind: 'table'; name: string; text: string };
export async function askSuwi(question: string, page: string, history: SuwiHistoryTurn[], attachment?: SuwiAttachment, onChecking?: (what: string) => void, onPartial?: (textSoFar: string) => void, choice?: SuwiChoice, screen?: SuwiScreen): Promise<SuwiAnswer> {
  type Reply = { answer?: SuwiAnswer; pending?: string; checking?: string; partial?: string };
  const first = await api<Reply>('/suwi/ask', { method: 'POST', body: { question, page, history, ...(attachment ? { attachments: [attachment] } : {}), ...(choice ? { choice } : {}), ...(screen ? { screen } : {}) } });
  if (first.answer) return first.answer;
  if (first.checking) onChecking?.(first.checking);
  if (first.partial) onPartial?.(first.partial);
  const until = Date.now() + 5 * 60_000;
  // Quick checks while the answer is being written, so its first words show as soon as they exist.
  while (first.pending && Date.now() < until) {
    await new Promise((r) => setTimeout(r, 500));
    const next = await api<Reply>(`/suwi/ask/${encodeURIComponent(first.pending)}`, { signal: new AbortController().signal });
    if (next.answer) return next.answer;
    if (next.checking) onChecking?.(next.checking);
    // No partial in the reply means none stands: a half-written answer the server took back is cleared here.
    onPartial?.(next.partial ?? '');
  }
  throw new Error('Suwi is taking too long to answer. Try again in a moment.');
}
/**
 * A file Suwi made, downloaded through the API with the person's sign-in so the chat can show progress.
 * `onProgress` hears 0–1. Resolves with the file as a Blob.
 */
export async function downloadSuwiFile(path: string, size: number, onProgress: (share: number) => void): Promise<Blob> {
  const token = getToken();
  const res = await fetch(`${BASE_URL}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) {
    let message = 'Could not download that file. Try again.';
    try { message = ((await res.json()) as { message?: string }).message ?? message; } catch { /* not JSON */ }
    throw new Error(message);
  }
  const total = Number(res.headers.get('content-length')) || size || 0;
  if (!res.body) { const b = await res.blob(); onProgress(1); return b; }
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    if (total) onProgress(Math.min(1, got / total));
  }
  onProgress(1);
  return new Blob(parts as BlobPart[], { type: res.headers.get('content-type') || 'application/octet-stream' });
}
export const confirmSuwiAction = (id: string, typed?: string) =>
  api<{ action: SuwiProposal }>(`/suwi/actions/${id}/confirm`, { method: 'POST', body: { typed } }).then((r) => r.action);
export const cancelSuwiAction = (id: string) => api(`/suwi/actions/${id}/cancel`, { method: 'POST' });
export const undoSuwiAction = (id: string) =>
  api<{ action: SuwiProposal }>(`/suwi/actions/${id}/undo`, { method: 'POST' }).then((r) => r.action);

export type SuwiLevel = 'answer' | 'suggest' | 'act';
export type SuwiSettingsDTO = {
  settings: { enabled: boolean; monthlyBudgetUsd: number; levels: Record<string, SuwiLevel>; spentThisMonthUsd: number };
  areas: { key: string; label: string; covers: string }[];
  levelLabels: Record<SuwiLevel, string>;
  service: { provider: string; model: string; ready: boolean };
  canEdit: boolean;
};
export const getSuwiSettings = () => api<SuwiSettingsDTO>('/suwi/settings');
export const saveSuwiSettings = (patch: { enabled?: boolean; monthlyBudgetUsd?: number; levels?: Record<string, SuwiLevel> }) =>
  api<{ settings: SuwiSettingsDTO['settings'] }>('/suwi/settings', { method: 'PUT', body: patch }).then((r) => r.settings);
/** One prompt in Suwi's history: what was asked, what Suwi answered, whether it worked, and its actions' outcome. */
export type SuwiActivityRow = {
  id: string; at: string; who: string; page: string | null;
  prompt: string; response: string | null;
  status: 'answered' | 'incomplete' | 'failed'; error: string | null;
  attachment: string | null;
  checks: { label: string; ok: boolean }[];
  actions: { title: string; status: 'pending' | 'done' | 'failed' | 'cancelled' | 'undone' | 'expired'; message: string | null }[];
  costUsd: number | null;
};
export const getSuwiActivity = (before?: string) =>
  api<{ activity: SuwiActivityRow[]; nextBefore: string | null }>(`/suwi/activity${before ? `?before=${encodeURIComponent(before)}` : ''}`);

// —— Suwi › Response times (dashboard admins): how long each question took, and where the time went.
export type SuwiTimingRow = {
  at: string; userId: string; user: string | null; page: string | null; question: string; status: string | null;
  path: SuwiPath | null; totalMs: number | null; firstTextMs: number | null; writer: string | null; mode: string | null; live: boolean | null;
  rounds: { step?: string; model?: string; ms: number; input: number; output: number }[] | null;
  tools: { name: string; label?: string; ms: number; ok: boolean; timedOut?: boolean; memo?: boolean }[];
  tokens: { input: number; output: number; cacheRead?: number; cacheWrite?: number } | null; costUsd: number | null;
};
export const getSuwiTimings = (q: { before?: string; path?: string; slowMs?: number; q?: string; limit?: number } = {}) => {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '' && v !== 0) params.set(k, String(v));
  const qs = params.toString();
  return api<{ timings: SuwiTimingRow[]; next: string | null }>(`/suwi/timings${qs ? `?${qs}` : ''}`);
};

// —— Suwi › Lessons (dashboard admins): what Suwi drafted from its misses, waiting for approval.
export type SuwiLessonRoute = 'tool' | 'help' | 'decline';
export type SuwiLessonAccess = { manager: boolean; hrNoPayroll: boolean; hrNoTab: boolean };
export type SuwiLesson = {
  id: string; status: 'draft' | 'approved' | 'rejected'; questionPattern: string; examples: string[]; route: SuwiLessonRoute;
  tool: string | null; args: Record<string, unknown> | null; replyShape: string; reply: string | null; notAllowed: SuwiLessonAccess;
  needsNewTool: { name: string; dashboardApi: string } | null; missCount: number; reasons: Record<string, number>; edited: boolean;
  createdAt: string; updatedAt: string; lastMissAt: string | null; decidedAt: string | null;
};
export type SuwiLessonStats = {
  days: number; questions: number; up: number; down: number; misses: number;
  downReasons: { reason: string; count: number }[]; missReasons: { reason: string; count: number }[];
};
export type SuwiLessonEdits = Partial<{
  questionPattern: string; examples: string[]; route: SuwiLessonRoute; tool: string; args: string | Record<string, unknown> | null;
  replyShape: string; reply: string; notAllowed: SuwiLessonAccess; needsNewTool: { name: string; dashboardApi: string } | null;
}>;
/** A note Suwi follows at this company (Suwi › Memory). */
export type SuwiNoteKind = 'term' | 'rule' | 'correction' | 'preference';
export type SuwiNote = { id: string; text: string; kind: SuwiNoteKind; kindLabel: string; for: 'everyone' | 'me'; savedBy: string; savedAt: string; source: 'chat' | 'page'; reviewedAt?: string; reviewedBy?: string; canEdit: boolean };
export const getSuwiNotes = () => api<{ notes: SuwiNote[]; canAddForEveryone: boolean; kinds: { key: SuwiNoteKind; label: string }[] }>('/suwi/notes', { signal: new AbortController().signal });
export const addSuwiNote = (body: { text: string; kind: SuwiNoteKind; for: 'everyone' | 'me' }) => api<{ note: SuwiNote }>('/suwi/notes', { method: 'POST', body }).then((r) => r.note);
export const editSuwiNote = (id: string, body: { text?: string; kind?: SuwiNoteKind }) => api<{ note: SuwiNote }>(`/suwi/notes/${encodeURIComponent(id)}`, { method: 'PATCH', body }).then((r) => r.note);
export const deleteSuwiNote = (id: string) => api(`/suwi/notes/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const getSuwiLessons = (status?: SuwiLesson['status']) =>
  api<{ lessons: SuwiLesson[]; stats: SuwiLessonStats; tools: { name: string; area: string }[] }>(`/suwi/lessons${status ? `?status=${status}` : ''}`);
export const reviewSuwiLesson = (id: string, body: { status?: SuwiLesson['status']; edits?: SuwiLessonEdits }) =>
  api<{ lesson: SuwiLesson }>(`/suwi/lessons/${encodeURIComponent(id)}`, { method: 'PATCH', body }).then((r) => r.lesson);
