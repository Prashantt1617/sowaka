/**
 * Secret Santa (companies.features.secretSanta): one event a company at a
 * time. HR sets the budget, when the wishlist closes and the gift day; people
 * join from the Games tab, heart what they would love, and when the wishlist
 * closes everyone who joined is given one colleague to gift.
 */
export type SantaStatus =
  /** People can join and change their wishlist. */
  | 'open'
  /** A draw is being written; nobody is shown a name yet. */
  | 'drawing'
  /** Names are drawn. */
  | 'drawn'
  /** The wishlist closed with too few people to draw. HR can move the closing time and reopen. */
  | 'short';

export interface SantaEvent {
  id: string;
  org: string;
  /** Only the company's current event carries it; an ended one has none (a partial unique index on org). */
  active?: true;
  /** Rupees a gift may cost. */
  budget: number;
  /** When the wishlist locks and names are drawn. */
  closesAt: Date;
  /** The day gifts are handed over, as an India day (YYYY-MM-DD). */
  giftDay: string;
  status: SantaStatus;
  drawStartedAt?: Date;
  drawnAt?: Date;
  /**
   * After the draw, a late window: those not drawn may still join and fill a wishlist until
   * then, and are drawn among themselves when it closes (set by the server script, late-join).
   */
  lateUntil?: Date;
  lateDrawStartedAt?: Date;
  lateDrawnAt?: Date;
  /** When each person was last emailed the invite, by userId. */
  invitedAt?: Record<string, Date>;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  endedAt?: Date;
  endedBy?: string;
}

export interface SantaCustomWish {
  /** The page's own id for it: 'c' and a few letters or digits. */
  id: string;
  name: string;
}

export interface SantaMember {
  eventId: string;
  org: string;
  userId: string;
  /** 'out' is "Not this year": they can still join until the wishlist closes. */
  state: 'in' | 'out';
  /** Hearted gifts, in the order hearted: ids from the gift list, and their own ideas' ids. */
  picks: string[];
  customs: SantaCustomWish[];
  note: string;
  joinedAt?: Date;
  updatedAt: Date;
  /** After the draw: the colleague they give to. */
  giftTo?: string;
  /** When they unwrapped the name. */
  openedAt?: Date;
  /** A demo participant (features.secretSantaDemo): kept, with their wishlist, when the demo is reset. */
  demo?: true;
}
