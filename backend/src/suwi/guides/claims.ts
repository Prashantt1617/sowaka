import type { FeatureGuide } from './index';

export const claims: FeatureGuide = {
  key: 'claims',
  title: 'Claims and reimbursements',
  area: 'claims',
  covers: 'reimbursement claims and their bills, approving or declining claims, claim types and their limits, claim projects, downloading bills',
  views: ['reimbursements', 'reimbursementtypes', 'app:reimbursement'],
  apis: [/^\/admin\/(reimbursements|reimbursement-types|claim-projects)(\/|$)/],
  how: [
    'A claim belongs to a claim type; the type sets its limit and how far back a claim may be dated (claim_types shows each type\'s rules).',
    'Approving or declining several claims is one card (prepare_approve_claims, prepare_decline_claims).',
    'Claim projects exist only where the company has them switched on; when the data says they are not available, say the feature is not switched on.',
    'Where bill reading is switched on, the app asks for the bills first and fills the claim (total, latest bill date, type, shops) from them; the person types the project and can change anything before sending.',
  ],
  recipes: [
    { ask: 'copy a claim type', do: 'claim_types to read it, then prepare_claim_type with the new name and the same values.' },
    { ask: 'download all the bills for a month or a person', do: 'bills_zip.' },
    { ask: 'which claims need a closer look', do: 'claims_to_check.' },
  ],
  apiNotes: { 'GET /admin/reimbursements': 'reimbursement claims across the company', 'GET /admin/claim-projects': 'the projects claims are filed under' },
};
