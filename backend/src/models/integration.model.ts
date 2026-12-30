/** What an integration key may read. One scope per API; a key holds only the ones it was made with. */
export const INTEGRATION_SCOPES = ['employees:read'] as const;
export type IntegrationScope = (typeof INTEGRATION_SCOPES)[number];

/**
 * A key a company's own server reads its data with (services/integration.service.ts).
 * It reaches one company, only the APIs named in `scopes`, and can change nothing.
 * Only the key's SHA-256 is kept.
 */
export interface IntegrationKey {
  org: string;
  /** SHA-256 (hex) of the key; the key itself is shown once, when it is made. */
  keyHash: string;
  /** Whose server it is on, for whoever reads the list. */
  label: string;
  scopes: IntegrationScope[];
  createdAt: Date;
  revokedAt?: Date;
  /** The last call made with it: when, which API, and how many rows it was given. */
  lastSeenAt?: Date;
  lastScope?: IntegrationScope;
  lastCount?: number;
  /** Calls answered since the key was made. */
  calls?: number;
}

/** One person, as the employees API gives them. Every field is always present; null when not on record. */
export interface IntegrationEmployee {
  /** The company's employee ID (the one attendance is kept under). */
  employeeId: string;
  name: string;
  workEmail: string | null;
  department: string | null;
  designation: string | null;
  /** Their manager's employee ID; null for someone with no manager on record. */
  managerEmployeeId: string | null;
  status: 'active' | 'left';
  /** 'YYYY-MM-DD'. */
  joiningDate: string | null;
  /** 'YYYY-MM-DD', the last working day; null for everyone who has not left. */
  leavingDate: string | null;
}
