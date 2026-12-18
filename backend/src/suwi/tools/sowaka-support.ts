// A ticket for the Sowaka support team (15 Dec 2026, the owner: "if Suwi can not do something … it should
// respond I can not do it currently, let me raise a ticket for the Sowaka support team since it requires
// customisation"). Not the company's own Support desk (support-desk.ts, employees' tickets that HR works):
// this one goes to Sowaka, in `sowaka_support_requests`, with who asked, the company and what they wanted.
// Written at once on HR's yes (the button under Suwi's "Shall I raise a ticket?"): it changes nothing in
// the company, so there is no card.
import { getDb } from '../../config/db';
import { logger } from '../../utils/logger';
import { defineTools, str } from '../tools';

export interface SowakaSupportRequest {
  ticketNo: number;
  org: string;
  userId: string;
  name: string;
  email?: string;
  /** What HR asked for, in their words. */
  request: string;
  /** Why Suwi could not do it (what needs building). */
  why?: string;
  status: 'open' | 'done';
  at: Date;
}

const requests = () => getDb().collection<SowakaSupportRequest>('sowaka_support_requests');

defineTools({
  name: 'raise_sowaka_support_ticket',
  noCache: true,
  area: 'people',
  label: () => 'Ticket for the Sowaka support team',
  description: 'Raise a ticket with the Sowaka support team (Sowaka itself, not the company\'s Support desk) for something Sowaka cannot do yet and needs customisation. Only after HR said yes to "Shall I raise a ticket?" (e.g. pressed "Raise a ticket with Sowaka support"). request: what HR asked for, in their words, from the conversation; why: what Sowaka cannot do yet.',
  input_schema: { type: 'object', properties: { request: { type: 'string' }, why: { type: 'string' } }, required: ['request'] },
  api: { method: 'POST', path: '/suwi/feedback' },
  async run(ctx, i) {
    const request = str(i.request, 1000);
    if (!request) throw new Error('Say what the ticket is for');
    const last = await requests().find({}, { projection: { _id: 0, ticketNo: 1 } }).sort({ ticketNo: -1 }).limit(1).next();
    const ticketNo = (last?.ticketNo ?? 0) + 1;
    const row: SowakaSupportRequest = {
      ticketNo, org: ctx.org, userId: ctx.userId, name: ctx.user.name ?? '', ...(ctx.user.email ? { email: ctx.user.email } : {}),
      request, ...(str(i.why, 500) ? { why: str(i.why, 500) } : {}), status: 'open', at: new Date(),
    };
    await requests().insertOne(row);
    logger.info('Sowaka support ticket raised from Suwi', { ticketNo, org: ctx.org });
    return {
      data: { raised: true, ticketNo },
      say: `Done: ticket #${ticketNo} is with the Sowaka support team. They'll get back to you.`,
    };
  },
});
