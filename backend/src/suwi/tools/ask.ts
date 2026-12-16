// ask_user: Suwi stops and asks HR one question, and carries on from the same place when they answer.
// The full loop (agent.ts) handles the call itself: it saves the open task (openTask.ts) and ends the turn with a
// typed question. `run` below is only reached outside that loop, where the question is simply said.
import { defineTools, str } from '../tools';
import { choicesOf } from '../openTask';

defineTools({
  name: 'ask_user',
  area: 'settings',
  label: () => 'A question for you',
  description: 'Ask HR ONE short question and stop until they answer. Use it when a value a change needs was not given and you cannot look it up ("Change the grace period to 15 minutes": which shift template?), when a lookup returned several matches (give those matches as the choices, each with its id), or when the request could mean two different things. Never guess a missing value and never pick between matches yourself. Do not ask for anything you can look up, and do not ask HR to confirm a change: the card does that. question: ONE thing only, one line, in the language and script of their message, using the dashboard\'s names (never "which template, and who?": ask the first, the next comes after the answer). choices: up to 8 real options from your lookups, as {id, label}: a "which…" question always has them; leave empty only for an open question (a name, a number, a date). What HR already told you is kept: when they answer you carry on from here with it, and if their answer changes something they said earlier ("Gurgaon, but make it 10") the new value wins.',
  input_schema: {
    type: 'object',
    properties: {
      question: { type: 'string', description: 'The question, one short line' },
      choices: { type: 'array', description: 'The real options to tap, from your lookups', items: { type: 'object', properties: { id: { type: 'string', description: 'The option\'s id from the lookup' }, label: { type: 'string', description: 'Its name as the dashboard shows it' } }, required: ['label'] } },
    },
    required: ['question'],
  },
  api: { method: 'POST', path: '/suwi/ask' },
  noCache: true,
  async run(_ctx, i) {
    const question = str(i.question, 300);
    if (!question) throw new Error('Give the question to ask.');
    return { data: { asked: question }, say: question, followUps: choicesOf(i.choices).map((c) => c.label) };
  },
});
