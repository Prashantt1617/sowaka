/**
 * Claim projects (features.claimProjects, 15 Dec 2026).
 *
 * Nobody sets projects up. An employee types a project name on a claim; once the
 * claim is saved (never while the app waits), the wording is grouped:
 *   1. a wording this company has seen before goes where it went last time (no model);
 *   2. a wording equal to a project's name joins it (no model);
 *   3. the company's first project, or "na"-style text, is decided by rule (no model);
 *   4. anything else is one short Suwi call: same as an existing project, a new
 *      project, or not a project. When unsure it starts a new project: a wrong
 *      split is one Merge for HR, a wrong merge hides spend.
 * Each decision is kept per wording (`claim_project_words`), so a wording costs at
 * most one model call per company. HR's moves overwrite that, and later claims follow.
 */
import { ObjectId } from 'mongodb';
import { claimProjects, claimProjectWords, companies, reimbursementClaims, users } from '../config/db';
import type { ClaimProject, ClaimProjectWord } from '../models/claim-project.model';
import type { ReimbursementClaim } from '../models/reimbursement.model';
import { callModel, costUsd, llmConfigured, SUWI_MODEL } from '../suwi/llm';
import { auditCol, settingsFor, spentThisMonthUsd } from '../suwi/store';
import { ReimbursementError } from './reimbursement.service';
import { requireOrg } from './shift.service';

/** Folded for comparing: case, accents' width, punctuation and spacing ignored. */
export function claimProjectKey(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** Typed text that is plainly not a project name. */
const NOT_A_PROJECT = new Set(['na', 'n a', 'nil', 'none', 'no', 'no project', 'not applicable', 'nothing', 'null', '0', 'x', 'nope']);

/** How a typed name is shown when it starts a project: spacing tidied, first letter capital. */
export function cleanProjectName(text: string): string {
  const tidy = text.normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, 80);
  return tidy.charAt(0).toUpperCase() + tidy.slice(1);
}

export async function claimProjectsOn(org: string | undefined): Promise<boolean> {
  if (!org) return false;
  const company = await companies().findOne({ id: org }, { projection: { _id: 0, 'features.claimProjects': 1 } });
  return company?.features?.claimProjects === true;
}

// ---------------------------------------------------------------------------
// Grouping one claim

const inFlight = new Set<string>();

/** Groups a saved claim's typed project. Never throws: a claim left ungrouped is retried from the HR list. */
export async function groupClaimProject(claimId: ObjectId): Promise<void> {
  const id = claimId.toHexString();
  if (inFlight.has(id)) return;
  inFlight.add(id);
  try {
    const claim = await reimbursementClaims().findOne({ _id: claimId });
    if (!claim?.projectInput || claim.projectBy) return;
    const org = (await users().findOne({ userId: claim.userId }, { projection: { _id: 0, org: 1 } }))?.org;
    if (!org) return;
    const decision = await decide(org, claim);
    await reimbursementClaims().updateOne(
      { _id: claimId, projectBy: { $exists: false } },
      { $set: { projectBy: decision.by, ...(decision.projectId ? { projectId: decision.projectId } : {}) } },
    );
  } catch (error) {
    console.warn('[claim-projects] grouping failed', id, (error as Error).message);
  } finally {
    inFlight.delete(id);
  }
}

/** Claims typed with a project but never grouped (a restart, a failed call): grouped one by one, in the background. */
export function groupLeftovers(claims: Pick<ReimbursementClaim & { _id: ObjectId }, '_id' | 'projectInput' | 'projectBy' | 'createdAt'>[]): void {
  const cutoff = Date.now() - 60_000; // the claim's own grouping may still be running
  const left = claims.filter((c) => c.projectInput && !c.projectBy && c.createdAt.getTime() < cutoff).slice(0, 20);
  if (!left.length) return;
  void (async () => {
    for (const c of left) await groupClaimProject(c._id);
  })();
}

type Decision = { by: NonNullable<ReimbursementClaim['projectBy']>; projectId?: ObjectId };

async function decide(org: string, claim: ReimbursementClaim): Promise<Decision> {
  const typed = claim.projectInput ?? '';
  const key = claimProjectKey(typed);
  if (!key || NOT_A_PROJECT.has(key)) return { by: 'none' };

  const word = await claimProjectWords().findOne({ org, key });
  if (word) return word.projectId ? { by: 'match', projectId: word.projectId } : { by: 'none' };

  const projects = await claimProjects()
    .find({ org }, { projection: { name: 1, nameKey: 1 } })
    .sort({ updatedAt: -1 })
    .limit(150)
    .toArray();
  const same = projects.find((p) => p.nameKey === key);
  if (same) return remember(org, key, same._id, 'match');
  if (projects.length === 0) return remember(org, key, (await upsertProject(org, cleanProjectName(typed), 'new'))._id, 'new');

  const answer = await askSuwi(org, claim, projects.map((p) => p.name));
  if (answer?.none) return remember(org, key, null, 'none');
  if (answer?.pick) {
    const picked = projects.find((p) => p.nameKey === claimProjectKey(answer.pick!));
    if (picked) return remember(org, key, picked._id, 'suwi');
  }
  // A new project (Suwi's answer, or Suwi could not be asked) is named as the employee typed it.
  const project = await upsertProject(org, cleanProjectName(typed), answer?.isNew ? 'suwi' : 'new');
  return remember(org, key, project._id, answer?.isNew ? 'suwi' : 'new');
}

async function remember(org: string, key: string, projectId: ObjectId | null, by: ClaimProjectWord['by']): Promise<Decision> {
  // First decision wins; two claims with the same new wording at once agree on the stored one.
  const row = await claimProjectWords()
    .findOneAndUpdate({ org, key }, { $setOnInsert: { org, key, projectId, by, at: new Date() } }, { upsert: true, returnDocument: 'after' })
    .catch(() => claimProjectWords().findOne({ org, key }));
  const stored = row ?? { projectId, by };
  return stored.projectId ? { by, projectId: stored.projectId } : { by: 'none' };
}

async function upsertProject(org: string, name: string, createdBy: ClaimProject['createdBy']) {
  const nameKey = claimProjectKey(name);
  const now = new Date();
  const run = () =>
    claimProjects().findOneAndUpdate(
      { org, nameKey },
      { $setOnInsert: { org, name, nameKey, createdBy, createdAt: now }, $set: { updatedAt: now } },
      { upsert: true, returnDocument: 'after' },
    );
  // A unique-index race (two first claims at once) is settled by reading the winner.
  const row = await run().catch(() => run());
  if (!row) throw new Error('Project could not be saved');
  return row;
}

// Live check 15 Dec 2026 (prod model): with "office" among the none examples, "Mumbai office"
// came back as not a project, so none is only for bare expense words; and new projects keep
// the employee's wording (the model title-cased them), so "new" carries no name.
const SYSTEM =
  'You group expense claims by project for HR. You get the project name an employee typed, the claim, and the company\'s existing projects. ' +
  'Reply with JSON only, one of: {"pick":"<existing project name, exactly as listed>"} when it is clearly the same project (typos, short forms, word order); ' +
  '{"new":true} when it is a different project or you are not sure; ' +
  '{"none":true} only when the text is just a kind of expense or says there is no project (e.g. "travel", "food", "cab", "na", "none"). ' +
  'A place or a client on its own, like "Mumbai office", is a project. When unsure, choose new.';

async function askSuwi(org: string, claim: ReimbursementClaim, names: string[]): Promise<{ pick?: string; isNew?: boolean; none?: boolean } | undefined> {
  if (!llmConfigured()) return undefined;
  const settings = await settingsFor(org);
  if (!settings.enabled || (await spentThisMonthUsd(org)) >= settings.monthlyBudgetUsd) return undefined;
  const started = Date.now();
  try {
    const reply = await callModel({
      system: SYSTEM,
      messages: [{ role: 'user', content: JSON.stringify({ typed: claim.projectInput, category: claim.category, description: claim.note ?? '', projects: names }) }],
      maxTokens: 60,
      noTools: true,
    });
    const text = reply.content.filter((b): b is { type: 'text'; text: string } => b.type === 'text').map((b) => b.text).join('');
    await auditCol()
      .insertOne({
        org, userId: claim.userId, kind: 'question', at: new Date(), page: 'claimprojects', question: 'Group a claim project',
        answer: text.slice(0, 300), status: 'answered', model: reply.model || SUWI_MODEL, costUsd: costUsd(reply.model || SUWI_MODEL, reply.usage),
        tools: [{ name: 'claim_project', label: 'Group claim project', ms: Date.now() - started, ok: true }],
      })
      .catch(() => undefined);
    const json = text.match(/\{[\s\S]*\}/)?.[0];
    if (!json) return undefined;
    const parsed = JSON.parse(json) as { pick?: unknown; new?: unknown; none?: unknown };
    if (parsed.none === true) return { none: true };
    if (typeof parsed.pick === 'string' && parsed.pick.trim()) return { pick: parsed.pick };
    if (parsed.new === true || (typeof parsed.new === 'string' && parsed.new.trim())) return { isNew: true };
    return undefined;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// HR: list, move, rename, merge

async function requireOn(adminUserId: string): Promise<string> {
  const org = await requireOrg(adminUserId);
  if (!(await claimProjectsOn(org))) throw new ReimbursementError(403, 'Claim projects are not switched on for this company');
  return org;
}

const view = (p: ClaimProject & { _id: ObjectId }) => ({ id: p._id.toHexString(), name: p.name, createdBy: p.createdBy });

export async function listClaimProjects(adminUserId: string) {
  const org = await requireOn(adminUserId);
  const rows = await claimProjects().find({ org }).sort({ name: 1 }).toArray();
  return rows.map(view);
}

async function projectIn(org: string, idInput: string) {
  if (!ObjectId.isValid(idInput)) throw new ReimbursementError(400, 'Invalid project');
  const project = await claimProjects().findOne({ _id: new ObjectId(idInput), org });
  if (!project) throw new ReimbursementError(404, 'Project not found');
  return project;
}

function projectName(value: unknown): string {
  const name = cleanProjectName(String(value ?? ''));
  if (!claimProjectKey(name)) throw new ReimbursementError(400, 'Project name is required');
  return name;
}

/**
 * Puts one claim under a project (an existing one by id, a new one by name) or
 * under none. The claim's wording follows: later claims typed the same way go there too.
 */
export async function moveClaimToProject(adminUserId: string, claimIdInput: string, body: { projectId?: unknown; name?: unknown; none?: unknown }) {
  const org = await requireOn(adminUserId);
  if (!ObjectId.isValid(claimIdInput)) throw new ReimbursementError(400, 'Invalid claim ID');
  const claimId = new ObjectId(claimIdInput);
  const claim = await reimbursementClaims().findOne({ _id: claimId });
  const owner = claim && (await users().findOne({ userId: claim.userId }, { projection: { _id: 0, org: 1 } }));
  if (!claim || owner?.org !== org) throw new ReimbursementError(404, 'Reimbursement claim not found');

  let project: (ClaimProject & { _id: ObjectId }) | null = null;
  if (body.none !== true) {
    project = body.projectId ? await projectIn(org, String(body.projectId)) : await upsertProject(org, projectName(body.name), 'hr');
  }
  await reimbursementClaims().updateOne(
    { _id: claimId },
    project ? { $set: { projectId: project._id, projectBy: 'hr' } } : { $set: { projectBy: 'hr' }, $unset: { projectId: '' } },
  );
  const key = claim.projectInput ? claimProjectKey(claim.projectInput) : '';
  if (key) {
    await claimProjectWords().updateOne(
      { org, key },
      { $set: { projectId: project?._id ?? null, by: 'hr', at: new Date() }, $setOnInsert: { org, key } },
      { upsert: true },
    );
  }
  return { claimId: claimIdInput, project: project ? view(project) : null };
}

export async function renameClaimProject(adminUserId: string, idInput: string, nameInput: unknown) {
  const org = await requireOn(adminUserId);
  const project = await projectIn(org, idInput);
  const name = projectName(nameInput);
  const nameKey = claimProjectKey(name);
  const clash = await claimProjects().findOne({ org, nameKey, _id: { $ne: project._id } });
  if (clash) throw new ReimbursementError(409, `A project named "${clash.name}" already exists: merge into it instead`);
  const updated = await claimProjects().findOneAndUpdate(
    { _id: project._id },
    { $set: { name, nameKey, updatedAt: new Date() } },
    { returnDocument: 'after' },
  );
  return view(updated ?? { ...project, name, nameKey });
}

/** Moves every claim and wording of one project into another, then removes the first. */
export async function mergeClaimProjects(adminUserId: string, fromIdInput: string, intoIdInput: unknown) {
  const org = await requireOn(adminUserId);
  const from = await projectIn(org, fromIdInput);
  const into = await projectIn(org, String(intoIdInput ?? ''));
  if (from._id.equals(into._id)) throw new ReimbursementError(400, 'Pick a different project to merge into');
  const moved = await reimbursementClaims().updateMany({ projectId: from._id }, { $set: { projectId: into._id } });
  await claimProjectWords().updateMany({ org, projectId: from._id }, { $set: { projectId: into._id } });
  // The old name, typed again, lands in the merged project too.
  await claimProjectWords().updateOne(
    { org, key: from.nameKey },
    { $set: { projectId: into._id, by: 'hr', at: new Date() }, $setOnInsert: { org, key: from.nameKey } },
    { upsert: true },
  );
  await claimProjects().deleteOne({ _id: from._id });
  await claimProjects().updateOne({ _id: into._id }, { $set: { updatedAt: new Date() } });
  return { into: view(into), claimsMoved: moved.modifiedCount };
}
