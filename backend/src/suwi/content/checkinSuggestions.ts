// Questions worth asking a new joiner at each onboarding stage (1 Dec 2026). Suwi recommends these when
// HR asks "what should I check in / survey after 30 days?": it leads with the recommendations, then
// says which ones the template's own check-in already asks. `keys` are words that show a template
// question covers the same ground (lower case, matched as substrings).

export interface SuggestedCheckinQuestion { text: string; keys: string[] }

export const CHECKIN_SUGGESTIONS: Record<string, SuggestedCheckinQuestion[]> = {
  d1: [
    { text: 'Did your laptop, email and app logins all work today?', keys: ['laptop', 'login', 'email', 'access', 'device', 'system'] },
    { text: 'Did someone welcome you and show you around?', keys: ['welcome', 'show', 'around', 'greet'] },
    { text: 'Do you know what you are working on this week?', keys: ['this week', 'working on', 'plan'] },
    { text: 'Do you know who to ask when you are stuck?', keys: ['who to ask', 'stuck', 'help', 'buddy'] },
    { text: 'How would you rate your first day, 1 to 5?', keys: ['first day', 'rate', 'day 1'] },
  ],
  w1: [
    { text: 'Is the role what you expected from the interviews?', keys: ['expect', 'role', 'interview'] },
    { text: 'Do you have every tool and access you need?', keys: ['tool', 'access', 'laptop', 'system'] },
    { text: 'Have you met your manager one to one?', keys: ['one to one', '1:1', 'one-on-one', 'manager'] },
    { text: 'Has your buddy been helpful?', keys: ['buddy'] },
    { text: 'Is anything confusing or blocking you?', keys: ['confus', 'block', 'stuck'] },
  ],
  m1: [
    { text: 'Is the role what you expected when you joined?', keys: ['expect', 'role'] },
    { text: 'Are your goals for the next two months clear?', keys: ['goal', 'clear', 'expectation', 'target'] },
    { text: 'Do you get enough time and feedback from your manager?', keys: ['manager', 'feedback', 'support'] },
    { text: 'Do you have the tools, access and training to do your job?', keys: ['tool', 'access', 'training', 'resource'] },
    { text: 'Do you feel part of the team?', keys: ['team', 'belong', 'welcome', 'fit'] },
    { text: 'Is anything blocking you or slowing you down?', keys: ['block', 'slow', 'challenge', 'stuck', 'difficult'] },
    { text: 'How likely are you to recommend working here to a friend, 0 to 10?', keys: ['recommend', 'likely', '0 to 10', 'enps'] },
    { text: 'What one thing would have made your first month better?', keys: ['better', 'improve', 'suggest', 'one thing'] },
  ],
  mid: [
    { text: 'How are you doing against your probation goals?', keys: ['goal', 'probation', 'target'] },
    { text: 'What feedback has your manager given you so far?', keys: ['feedback', 'manager'] },
    { text: 'Which skills or training would help you most now?', keys: ['skill', 'training', 'learn'] },
    { text: 'Is your workload manageable?', keys: ['workload', 'manageable', 'hours', 'stress'] },
    { text: 'Do you see yourself here a year from now?', keys: ['year', 'stay', 'future', 'see yourself'] },
  ],
  fin: [
    { text: 'Which goals did you meet in probation, and which are still open?', keys: ['goal', 'probation', 'met'] },
    { text: 'What has gone best so far?', keys: ['best', 'proud', 'went well'] },
    { text: 'What support do you need for the next six months?', keys: ['support', 'next', 'need'] },
    { text: 'How was your onboarding overall, 1 to 5?', keys: ['onboarding', 'overall', 'rate'] },
    { text: 'How likely are you to recommend working here to a friend, 0 to 10?', keys: ['recommend', 'likely', '0 to 10', 'enps'] },
  ],
};

/** "after 30 days", "first month", "day 1", "week one", "end of probation" → a design stage key. */
export function stageOf(asked: string): string | null {
  const s = asked.toLowerCase();
  if (/\b(pre|before join|preboard|offer)/.test(s)) return 'pre';
  if (/\b(end of probation|probation end|confirmation|final|fin|6 months?|six months?|180 days?)\b/.test(s)) return 'fin';
  if (/\b(mid|middle|halfway|3 months?|three months?|90 days?|60 days?)\b/.test(s)) return 'mid';
  if (/\b(m1|month ?1|month one|first month|1 month|one month|30 days?|thirty days?|4 weeks?|four weeks?)\b/.test(s)) return 'm1';
  if (/\b(w1|week ?1|week one|first week|1 week|one week|7 days?|seven days?)\b/.test(s)) return 'w1';
  if (/\b(d1|day ?1|day one|first day|joining day)\b/.test(s)) return 'd1';
  return null;
}
