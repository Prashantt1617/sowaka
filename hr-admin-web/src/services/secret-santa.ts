// Dashboard › Engagement › Games › Secret Santa (company feature `secretSanta`): the event,
// who is in, and HR's actions. Who gifts whom comes only from `getSantaMatches`, asked for on purpose.
import { api } from './http';

/** 'removed': HR took them out of Secret Santa (their login stays). */
export type SantaState = 'in' | 'out' | 'none' | 'removed';

export interface SantaEventView {
  id: string;
  budget: number;
  /** ISO: when the wishlist locks and names are drawn. */
  closesAt: string;
  /** India day, YYYY-MM-DD. */
  giftDay: string;
  status: 'open' | 'drawn' | 'short';
  wishlistOpen: boolean;
  drawnAt: string | null;
  createdAt: string;
}

export interface SantaPersonRow {
  userId: string;
  name: string;
  email: string;
  department: string;
  /** Their Secret Santa group (an office, a department); '' for none. */
  group: string;
  state: SantaState;
  wishes: number;
  note: boolean;
  drawn: boolean;
  opened: boolean;
  invitedAt: string | null;
}

export interface SantaGift {
  id: string;
  name: string;
  price: number;
}

export type SantaOverview =
  | { on: false }
  | {
      on: true;
      /** People may be added from a sheet (company feature `secretSantaPeople`). */
      canAddPeople: boolean;
      /** Reset demo is offered (Sowaka Test only). */
      demo?: boolean;
      /** The rings names are drawn in, by group (small groups drawn together); empty when nobody has a group. */
      rings: { groups: string[]; joined: number }[];
      event: SantaEventView | null;
      minToDraw: number;
      gifts: SantaGift[];
      people: SantaPersonRow[];
    };

export interface SantaEventInput {
  budget: number;
  closesAt: string;
  giftDay: string;
}

export type SantaUploadOutcome = 'added' | 'already' | 'elsewhere' | 'invalid' | 'duplicate' | 'limit' | 'failed';

export interface SantaUploadResult {
  added: number;
  /** Each person added is being emailed how to get the app and join. False where the company cannot be emailed. */
  emailing?: boolean;
  results: { row: number; name: string; email: string; outcome: SantaUploadOutcome; message?: string }[];
}

const BASE = '/admin/engagement/games/santa';

export const getSanta = () => api<SantaOverview>(BASE);
export const saveSantaEvent = (input: SantaEventInput) => api<SantaOverview>(`${BASE}/event`, { method: 'PUT', body: input });
export const drawSantaNow = () => api<SantaOverview>(`${BASE}/draw`, { method: 'POST' });
export const endSanta = () => api<SantaOverview>(`${BASE}/end`, { method: 'POST' });
export const resetSantaDemo = () => api<SantaOverview>(`${BASE}/demo-reset`, { method: 'POST' });
export const getSantaMatches = () => api<{ matches: { giver: string; receiver: string }[] }>(`${BASE}/matches`);
export const addSantaPeople = (rows: { name: string; email: string; phone: string; group: string }[]) =>
  api<SantaUploadResult>(`${BASE}/people`, { method: 'POST', body: { rows } });
export const removeSantaPerson = (userId: string) => api<SantaOverview>(`${BASE}/people/${encodeURIComponent(userId)}/remove`, { method: 'POST' });
export const addBackSantaPerson = (userId: string) => api<SantaOverview>(`${BASE}/people/${encodeURIComponent(userId)}/add-back`, { method: 'POST' });
export const setSantaGroup = (userId: string, group: string) => api<SantaOverview>(`${BASE}/people/${encodeURIComponent(userId)}/group`, { method: 'PUT', body: { group } });
export const getSantaInvite = () => api<{ count: number; subject: string; body: string }>(`${BASE}/invites`);
export const sendSantaInvites = () => api<{ asked: number; sent: number }>(`${BASE}/invites`, { method: 'POST' });
