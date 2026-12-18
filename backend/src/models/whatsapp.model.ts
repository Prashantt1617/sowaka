/**
 * WhatsApp messages, both ways, through Meta's Cloud API (services/whatsapp.service.ts).
 *
 * One row per message Sowaka sends or receives. A sent row follows Meta's
 * delivery updates (sent, delivered, read, failed); a row the server refused to
 * send is kept too, with why, so HR can see who was skipped and the reason.
 */

/** Why a message to a person was not sent: shown to HR as "skipped". */
export type WhatsappSkipReason =
  /** The company is outside WHATSAPP_ORGS on this server. */
  | 'org_not_allowed'
  /** The company does not have features.whatsapp switched on. */
  | 'feature_off'
  /** No phone on the employee record, or one that is not a valid Indian mobile. */
  | 'no_phone'
  /** The person has not agreed to WhatsApp messages (User.whatsappOptIn). */
  | 'no_opt_in'
  /** This server has no WhatsApp token or phone number id. */
  | 'not_configured';

export type WhatsappStatus =
  | 'skipped'
  | 'sending'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed'
  /** An incoming message. */
  | 'received';

export interface WhatsappMessage {
  id: string;
  org: string;
  /** The employee it went to or came from; absent for a reply from a number we do not know. */
  userId?: string;
  /** The phone in Meta's form: country code and number, digits only (919812345678). */
  phone: string;
  direction: 'out' | 'in';
  /** out: a template (needed to start a conversation) or free text (only inside 24 hours of the person's last message). */
  kind: 'template' | 'text' | 'interactive' | 'button' | 'other';
  /** The Meta template name, for a template. */
  template?: string;
  /** The words the person sees (template variables filled in) or what they sent. */
  body?: string;
  /** What the message is about, so a reply can be traced back: e.g. { flow: 'missed_punch', date: '2026-12-07' }. */
  context?: Record<string, string>;
  /** For an incoming reply: the button the person tapped (its payload, as we set it when sending). */
  buttonPayload?: string;
  /** For an incoming reply: our row for the message they replied to. */
  replyToId?: string;
  /** Meta's id for this message (wamid…), once Meta accepted it or for an incoming one. */
  waMessageId?: string;
  status: WhatsappStatus;
  skipReason?: WhatsappSkipReason;
  /** Meta's error, for a failed send. */
  error?: { code?: number; title?: string; message?: string };
  /** Every delivery update in the order Meta sent them. */
  statuses: { status: WhatsappStatus; at: Date }[];
  /** Who started the send (a dashboard user), or 'system'. */
  sentBy?: string;
  createdAt: Date;
  updatedAt: Date;
}
