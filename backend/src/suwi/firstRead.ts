/**
 * The first read (SUWI_FIRST_READ_ORGS): for these companies a model reads every message before anything answers
 * it. No word list decides whether it is a change, and no shortcut (an instant answer, a kept answer, a fixed
 * lesson reply, the planner) answers on its own: each is offered to the model as a ready answer and given only
 * when the model says it answers this exact message (orchestrator.ts readFirst, agent.ts). The full loop then
 * works from the feature guides (guides/) and may read the dashboard's own data (tools/guides.ts).
 *
 * Comma-separated company ids, `*` for every company. Unset: the test company only. Empty: off everywhere.
 * Turning it on for a company is the owner's call. This file imports nothing, so tools.ts can read it.
 */
export function firstReadOn(org: string): boolean {
  const list = (process.env.SUWI_FIRST_READ_ORGS ?? 'sowaka').split(',').map((x) => x.trim()).filter(Boolean);
  return list.includes('*') || list.includes(org);
}

/** The tools that exist only with the first read on: opening a feature guide, reading the dashboard's own data, and asking HR a question. */
export const FIRST_READ_TOOLS = new Set(['feature_guide', 'dashboard_api', 'query_data', 'ask_user', 'suwi_notes', 'prepare_suwi_note', 'prepare_forget_suwi_note']);
/** Remembering and forgetting a note is Suwi's own memory, not a change to the company's setup: offered whatever the Settings level. */
export const NOTE_TOOLS = new Set(['prepare_suwi_note', 'prepare_forget_suwi_note']);
