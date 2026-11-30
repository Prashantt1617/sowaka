// How many more employee accounts the company can add (Playbook: account-limit): Add user's own count
// (accountLimitForAdmin, GET /admin/account-limit). prepare_add_employee checks the same limit before it
// prepares a card (rule-account-limit-reached).
import { accountLimitForAdmin } from '../../services/admin.service';
import { defineTools } from '../tools';

defineTools({
  name: 'account_limit',
  area: 'people',
  label: () => 'Employee accounts: used and left',
  description: "How many employee accounts the company's plan allows, how many are in use and how many more can be added. Use for 'how many more people can we add', 'is our account limit reached'. No limit means the plan has none.",
  input_schema: { type: 'object', properties: {} },
  api: { method: 'GET', path: '/admin/account-limit' },
  async run(ctx) {
    const { max, used } = await accountLimitForAdmin(ctx.userId);
    return {
      data: max === null
        ? { limit: 'none', used, note: 'The plan has no account limit.' }
        : { limit: max, used, left: Math.max(0, max - used), reached: used >= max, note: used >= max ? 'The limit is reached: Add user and imports are refused until Sowaka raises it.' : 'Every active account counts, including people serving notice.' },
      links: [{ label: 'Open employees', view: 'employees' }],
    };
  },
});
