import type { FeatureGuide } from './index';

export const support: FeatureGuide = {
  key: 'support',
  title: 'Support desk',
  area: 'people',
  covers: 'support desk tickets raised by employees, assigning, replying to, sending back and closing tickets, ticket types',
  views: ['support', 'app:support', 'app:help'],
  apis: [/^\/admin\/support(\/|$)/, /^\/support(\/|$)/],
  tools: ['raise_sowaka_support_ticket'],
  how: [
    'Employees raise tickets in the app (Support Desk); the dashboard\'s Support page is where they are assigned, answered and closed.',
    'A problem with Sowaka itself, or something Sowaka cannot do, is a ticket to the Sowaka team (raise_sowaka_support_ticket), not a ticket on the company\'s own desk.',
  ],
  recipes: [
    { ask: 'which tickets are open or waiting on me', do: 'support_tickets (support_me shows what this person handles).' },
    { ask: 'reply to and close a ticket', do: 'prepare_ticket_reply, then prepare_ticket_close: two cards.' },
  ],
};
