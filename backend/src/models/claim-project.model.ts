import type { ObjectId } from 'mongodb';

/**
 * A project people claim expenses against (features.claimProjects). Nobody sets
 * these up: employees type a project name on a claim, and each new wording is
 * grouped into an existing project or starts a new one (services/claim-projects.service.ts).
 * HR can rename, merge, and move claims between them.
 */
export interface ClaimProject {
  _id?: ObjectId;
  org: string;
  name: string;
  /** `name` folded (claimProjectKey): one project per name in a company. */
  nameKey: string;
  /** Who started it: the first wording seen, Suwi, or HR. */
  createdBy: 'new' | 'suwi' | 'hr';
  createdAt: Date;
  updatedAt: Date;
}

/**
 * One wording someone typed (folded), and where it goes. Looked up before any
 * model call, so a wording is decided once per company: the next claim with
 * it is grouped instantly. projectId null: the wording is not a project ("na").
 */
export interface ClaimProjectWord {
  _id?: ObjectId;
  org: string;
  key: string;
  projectId: ObjectId | null;
  by: 'match' | 'suwi' | 'new' | 'hr' | 'none';
  at: Date;
}
