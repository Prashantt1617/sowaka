// What the company's own policies say (policySearch.ts): the sections closest in meaning to the question, from the
// policy documents employees read in the app. Suwi answers from these words only, and names the policy.
import { defineTools, str } from '../tools';
import { searchPolicies } from '../policySearch';

defineTools({
  name: 'policy_search',
  area: 'settings',
  timeoutMs: 15_000,
  label: (i) => `What the policies say: "${str(i.question, 50)}"`,
  description: 'What this company\'s own policy documents say about something (the policies employees read in the app): the sections closest in meaning to the question, each with its policy and heading, found even when the words differ ("notice period" finds "Leaving the company"). Use it for "what is our notice period", "how many WFH days are allowed", "dress code", "is X allowed as per policy". Answer from these sections\' words only and name the policy; if none answers it, say the policies do not cover it. For a setting Sowaka applies (grace minutes, leave rates), the setting itself is the truth: look it up too and say so if the policy text differs.',
  input_schema: { type: 'object', properties: { question: { type: 'string', description: 'What they want to know, in their words' } }, required: ['question'] },
  api: { method: 'GET', path: '/admin/policies' },
  async run(ctx, i) {
    const question = str(i.question, 300) || str(ctx.question, 300);
    if (!question) throw new Error('Say what to look for in the policies.');
    const { hits, policies, byMeaning } = await searchPolicies(ctx.org, question);
    return {
      data: policies === 0
        ? { found: false, note: 'This company has no policies in the app yet.' }
        : hits.length
          ? { found: true, searched: `${policies} ${policies === 1 ? 'policy' : 'policies'}${byMeaning ? '' : ' (by words only)'}`, sections: hits.map((h) => ({ policy: h.policy, section: h.section, text: h.text })), note: 'Answer from these words only and name the policy. If they do not answer the question, say the policies do not cover it.' }
          : { found: false, searched: `${policies} ${policies === 1 ? 'policy' : 'policies'}`, note: 'None of the company\'s policies covers this. Say so in one line, and where policies are kept (Setup › Policies).' },
      links: [{ label: 'Open policies', view: 'policies' }],
    };
  },
});
