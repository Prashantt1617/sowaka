// Authentication: passwordless email OTP → bearer session token.
import { api, setToken } from './http';

const USER_KEY = 'sowaka.user';

export type AuthUser = {
  id: string;
  email: string;
  name: string;
  role: 'manager' | 'employee';
  company: string;
  /** The company's id, e.g. 'convrse' — what per-company styling keys off. */
  org?: string;
  dashboardAccess?: boolean;
  /** Manages People › Accesses; sees every tab. */
  dashboardAdmin?: boolean;
  /** The dashboard tabs this person may open; null or absent means every tab. */
  dashboardTabs?: string[] | null;
  /** 'team': a manager on the dashboard, limited to their own reporting subtree and the manager tabs. */
  dashboardScope?: 'team';
  /** A manager HR also gave some tabs: those open as HR's, company-wide. */
  dashboardGivenTabs?: string[];
  isLeadership?: boolean;
  /** Support desk role, given in People › Accesses. Absent or null: no Support desk. */
  supportRole?: 'head' | 'staff' | null;
  /** May edit the profile details of themselves and everyone below them in the reporting line. */
  canEditEmployees?: boolean;
  /** Features only some companies have; absent (an older sign-in) is all off. */
  features?: { placements?: boolean; exits?: boolean; lifecycle?: boolean; setupTracker?: boolean; performanceV2?: boolean; lateByDeduction?: boolean; appliedCandidates?: boolean; hiring?: boolean; leaveCreditRules?: boolean; claimProjects?: boolean; secretSanta?: boolean; secretSantaPeople?: boolean; erp?: boolean; erpOnly?: boolean; payrollChecks?: boolean; manpowerCosting?: boolean; monthlyCosting?: boolean; headcount?: boolean; hrChangesDecisions?: boolean; appraisals?: boolean; demoReset?: boolean; feedback360?: boolean; emailEdit?: boolean };
};

export function getStoredUser(): AuthUser | null {
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as AuthUser;
  } catch {
    return null;
  }
}

function storeUser(user: AuthUser | null) {
  if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
  else localStorage.removeItem(USER_KEY);
}

/** Where a sign-in code went: the mail, or WhatsApp on the mobile ending in `mobileEnding`. */
export interface OtpSent { channel: 'email' | 'whatsapp'; mobileEnding?: string }

/** Asks for a sign-in code. `identifier` is the work email or, where the company signs in on WhatsApp, a mobile number. */
export async function requestOtp(identifier: string): Promise<OtpSent> {
  const res = await api<{ channel?: 'email' | 'whatsapp'; mobileEnding?: string }>('/auth/request-otp', { method: 'POST', body: { email: identifier } });
  return { channel: res.channel === 'whatsapp' ? 'whatsapp' : 'email', mobileEnding: res.mobileEnding };
}

/** The signed-in person as the server has them now, so access changes apply on the next load. */
export async function refreshMe(): Promise<AuthUser> {
  const res = await api<{ success: boolean; user: AuthUser }>('/auth/me');
  storeUser(res.user);
  return res.user;
}

export async function verifyOtp(email: string, otp: string): Promise<AuthUser> {
  const res = await api<{ success: boolean; token: string; user: AuthUser }>('/auth/verify-otp', {
    method: 'POST',
    body: { email, otp },
  });
  setToken(res.token);
  storeUser(res.user);
  return res.user;
}

export async function logout(): Promise<void> {
  try {
    await api('/auth/logout', { method: 'POST' });
  } catch {
    // best-effort — clear local session regardless
  }
  setToken(null);
  storeUser(null);
}

export function clearSession() {
  setToken(null);
  storeUser(null);
}
