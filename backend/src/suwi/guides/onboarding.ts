import type { FeatureGuide } from './index';

export const onboarding: FeatureGuide = {
  key: 'onboarding',
  title: 'Employee lifecycle: offers, joiners and onboarding',
  area: 'people',
  covers: 'offers and offer letters, new joiners and pre-boarding, onboarding journeys and their tasks, onboarding and offboarding templates and their steps, letter templates and sending letters, probation and confirmation, applied candidates',
  views: ['preboarding', 'onboarding', 'lifecycle_templates', 'lifecycle_letter_templates', 'lifecycle_documents', 'app:onboarding', 'app:confirmation'],
  apis: [/^\/admin\/lifecycle(\/|$)/, /^\/admin\/applicants(\/|$)/],
  how: [
    'Each joiner has a journey that follows an onboarding template; the template\'s steps decide the journey\'s tasks. lifecycle_templates shows a template\'s steps in order.',
    'Letters are written from letter templates, one set per kind: offer, appointment, NDA, confirmation, probation extension, relieving.',
    'Employee lifecycle, and applied candidates, are switched on per company. When their data says it is not available, say the feature is not switched on for this company.',
    'Offboarding templates are managed with the same template tools; the exits themselves are in the exits guide.',
  ],
  recipes: [
    { ask: 'duplicate / copy an onboarding or offboarding template', do: 'prepare_lifecycle_template_manage with action create, the new name, and copyFrom = the existing template.' },
    { ask: 'duplicate / copy a letter template', do: 'prepare_letter_template with action copy and the new name.' },
    { ask: 'rename, move or remove a step in a template', do: 'lifecycle_templates first for the step\'s exact title, then prepare_lifecycle_template.' },
    { ask: 'where is a joiner in their onboarding', do: 'lifecycle_onboarding_board, then journey_tasks for that person.' },
  ],
};
