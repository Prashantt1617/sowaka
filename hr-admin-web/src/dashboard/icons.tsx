// SVG icons from the design handoff, as React components.
import type { CSSProperties, ReactElement } from 'react';
import type { View } from './theme';

type IconProps = { size?: number; stroke?: string; style?: CSSProperties };

const base = (size: number, stroke: string, style?: CSSProperties) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none' as const,
  stroke,
  strokeWidth: 1.7,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  // Through style too, so a colour token (var(--…)) reaches the stroke.
  style: { stroke, ...style },
});

export const Logo = ({ stroke = 'var(--on-accent)', size = 19 }: { stroke?: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 16c2.5-1 4-3 4-6" />
    <path d="M19 8c-2.5 1-4 3-4 6" />
    <path d="M5 16c3 1.6 11 1.6 14-8" />
  </svg>
);

// ---- Nav / section icons (18px, currentColor) ----
export const navIcon: Record<View, ReactElement> = {
  // Sowaka ERP
  erp: (
    <svg {...base(18, 'currentColor')}>
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </svg>
  ),
  erpsales: (
    <svg {...base(18, 'currentColor')}>
      <path d="M6 3h9l4 4v14H6z" />
      <path d="M15 3v4h4M9 12h7M9 16h5" />
    </svg>
  ),
  erppurchases: (
    <svg {...base(18, 'currentColor')}>
      <path d="M3 4h2l2.4 11h10.2L20 7H6.2" />
      <circle cx="9" cy="19" r="1.4" />
      <circle cx="17" cy="19" r="1.4" />
    </svg>
  ),
  erpinventory: (
    <svg {...base(18, 'currentColor')}>
      <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" />
      <path d="M4 7.5l8 4.5 8-4.5M12 12v9" />
    </svg>
  ),
  erpmfg: (
    <svg {...base(18, 'currentColor')}>
      <path d="M3 21V11l5 3V11l5 3V8l8 4v9z" />
      <path d="M7 18h2M12 18h2M17 18h2" />
    </svg>
  ),
  erpquality: (
    <svg {...base(18, 'currentColor')}>
      <path d="M12 3l7 3v6c0 5-3 8-7 9-4-1-7-4-7-9V6z" />
      <path d="M9 12l2 2 4-4" />
    </svg>
  ),
  erpmaint: (
    <svg {...base(18, 'currentColor')}>
      <path d="M14 6a4 4 0 015-1l-3 3 1 2 2 1 3-3a4 4 0 01-6 5l-8 8-3-3 8-8a4 4 0 011-4z" />
    </svg>
  ),
  erpaccounts: (
    <svg {...base(18, 'currentColor')}>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M8 7h8M8 11h2M14 11h2M8 15h2M14 15h2" />
    </svg>
  ),
  suwimemory: (
    <svg {...base(18, 'currentColor')}>
      <path d="M9 4.5a3 3 0 0 0-3 3v.2A3 3 0 0 0 4 10.5a3 3 0 0 0 1.2 2.4A3 3 0 0 0 7.5 17.5H9z" />
      <path d="M15 4.5a3 3 0 0 1 3 3v.2a3 3 0 0 1 2 2.8 3 3 0 0 1-1.2 2.4 3 3 0 0 1-2.3 4.6H15z" />
      <path d="M9 4.5h6M9 17.5v2M15 17.5v2M12 4.5v13" />
    </svg>
  ),
  suwilessons: (
    <svg {...base(18, 'currentColor')}>
      <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v15H5.5A1.5 1.5 0 0 1 4 17.5z" />
      <path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H13v15h5.5a1.5 1.5 0 0 0 1.5-1.5z" />
      <path d="M15.5 9.5l1.2 1.2 2.3-2.4" />
    </svg>
  ),
  suwitimings: (
    <svg {...base(18, 'currentColor')}>
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2.5 2.5M10 2h4M12 2v3" />
    </svg>
  ),
  suwi: (
    <svg {...base(18, 'currentColor')}>
      <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
      <path d="M19 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z" />
    </svg>
  ),
  // Suwi › Response times (main's build lacked this entry).
  support: (
    <svg {...base(18, 'currentColor')}>
      <path d="M4 14v-2a8 8 0 0 1 16 0v2" />
      <path d="M4 14a2 2 0 0 1 2-2h1v6H6a2 2 0 0 1-2-2v-2zM20 14a2 2 0 0 0-2-2h-1v6h1a2 2 0 0 0 2-2v-2z" />
      <path d="M18 18a4 4 0 0 1-4 3h-2" />
    </svg>
  ),
  organisation: (
    <svg {...base(18, 'currentColor')}>
      <path d="M3 21h18M5 21V7l7-4 7 4v14" />
      <path d="M9 9h.01M12 9h.01M15 9h.01M9 13h.01M12 13h.01M15 13h.01M10 21v-4h4v4" />
    </svg>
  ),
  // A bar chart: how the app is used.
  appusage: (
    <svg {...base(18, 'currentColor')}>
      <path d="M4 20V10M10 20V4M16 20v-7M21 20H3" />
    </svg>
  ),
  // A speech bubble: the feed.
  feed: (
    <svg {...base(18, 'currentColor')}>
      <path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9 9 0 0 1-3.9-.9L3 21l1.9-4.1A8.4 8.4 0 0 1 4 11.5a8.4 8.4 0 0 1 9-8.4 8.4 8.4 0 0 1 8 8.4z" />
    </svg>
  ),
  // A calendar: the plan.
  engagementplan: (
    <svg {...base(18, 'currentColor')}>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M16 3v4M8 3v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01" />
    </svg>
  ),
  // A star: contests.
  contests: (
    <svg {...base(18, 'currentColor')}>
      <path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" />
    </svg>
  ),
  // A person handed on: a placement.
  placements: (
    <svg {...base(18, 'currentColor')}>
      <circle cx="9" cy="7.5" r="3" />
      <path d="M3.5 19v-1A3.5 3.5 0 0 1 7 14.5h4" />
      <path d="M15 15h6M18 12l3 3-3 3" />
    </svg>
  ),
  // A company: the building that hires.
  placementclients: (
    <svg {...base(18, 'currentColor')}>
      <rect x="4" y="3" width="11" height="18" rx="1.5" />
      <path d="M15 9h4a1 1 0 0 1 1 1v11M8 7h3M8 11h3M8 15h3M3 21h18" />
    </svg>
  ),
  // A candidate: a person with their CV.
  placementcustomers: (
    <svg {...base(18, 'currentColor')}>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <circle cx="12" cy="9.5" r="2.5" />
      <path d="M8 17a4 4 0 0 1 8 0" />
    </svg>
  ),
  games: (
    <svg {...base(18, 'currentColor')}>
      <path d="M7 8h10a4 4 0 0 1 3.7 5.5l-1.2 3a2 2 0 0 1-3.2.8L14.8 16H9.2l-1.5 1.3a2 2 0 0 1-3.2-.8l-1.2-3A4 4 0 0 1 7 8z" />
      <path d="M8 11v4M6 13h4M16 12h.01M18 14h.01" />
    </svg>
  ),
  cuptv: (
    <svg {...base(18, 'currentColor')}>
      <path d="M8 4h8v5a4 4 0 0 1-8 0V4z" />
      <path d="M8 6H5v1a3 3 0 0 0 3 3M16 6h3v1a3 3 0 0 1-3 3M12 13v4M8 20h8M9 17h6" />
    </svg>
  ),
  departments: (
    <svg {...base(18, 'currentColor')}>
      <rect x="4" y="13" width="6" height="8" rx="1" />
      <rect x="14" y="13" width="6" height="8" rx="1" />
      <path d="M9 13V9a3 3 0 0 1 3-3 3 3 0 0 1 3 3v4M12 6V3" />
    </svg>
  ),
  designations: (
    <svg {...base(18, 'currentColor')}>
      <path d="M12 3l2.3 4.7 5.2.8-3.7 3.6.9 5.1L12 15l-4.6 2.4.9-5.1L4.5 8.5l5.2-.8L12 3z" />
    </svg>
  ),
  usersroles: (
    <svg {...base(18, 'currentColor')}>
      <path d="M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
      <path d="M18 8.5l1.4 1.4L22 7.3" />
    </svg>
  ),
  bulkassign: (
    <svg {...base(18, 'currentColor')}>
      <path d="M4 6h10M4 12h10M4 18h7" />
      <path d="m15 16 2 2 4-4" />
    </svg>
  ),
  setup: (
    <svg {...base(18, 'currentColor')}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg>
  ),
  overview: (
    <svg {...base(18, 'currentColor')}>
      <rect x="3" y="3" width="7" height="9" rx="1.5" />
      <rect x="14" y="3" width="7" height="5" rx="1.5" />
      <rect x="14" y="12" width="7" height="9" rx="1.5" />
      <rect x="3" y="16" width="7" height="5" rx="1.5" />
    </svg>
  ),
  leave: (
    <svg {...base(18, 'currentColor')}>
      <rect x="3" y="4.5" width="18" height="16.5" rx="2.5" />
      <path d="M3 9h18M8 2.5v4M16 2.5v4" />
    </svg>
  ),
  overtime: (
    <svg {...base(18, 'currentColor')}>
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9.5V13l2.5 2M9 2.5h6M12 2.5v3" />
    </svg>
  ),
  attendance: (
    <svg {...base(18, 'currentColor')}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  ),
  feedback: (
    <svg {...base(18, 'currentColor')}>
      <path d="M21 11.5a8.38 8.38 0 0 1-9 8.3 8.5 8.5 0 0 1-3.8-.9L3 20.5l1.6-4.2A8.4 8.4 0 0 1 12 3.2a8.38 8.38 0 0 1 9 8.3z" />
    </svg>
  ),
  kpi: (
    <svg {...base(18, 'currentColor')}>
      <path d="M3 3v18h18" />
      <path d="M7 15l3.5-4 3 2.5L20 7" />
      <path d="M20 11V7h-4" />
    </svg>
  ),
  kpibulk: (
    <svg {...base(18, 'currentColor')}>
      <path d="M4 6h10M4 12h10M4 18h6" />
      <path d="M17 15l2.5 2.5L23 13" />
    </svg>
  ),
  shiftbulk: (
    <svg {...base(18, 'currentColor')}>
      <path d="M4 6h10M4 12h10M4 18h6" />
      <path d="M17 15l2.5 2.5L23 13" />
    </svg>
  ),
  payrollbulk: (
    <svg {...base(18, 'currentColor')}>
      <path d="M4 6h10M4 12h10M4 18h6" />
      <path d="M17 15l2.5 2.5L23 13" />
    </svg>
  ),
  kpitemplates: (
    <svg {...base(18, 'currentColor')}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9h18M9 9v11" />
    </svg>
  ),
  appraisals: (
    <svg {...base(18, 'currentColor')}>
      <path d="M4 19h16M7 15l3-3 3 2 5-6" />
      <path d="M15 8h3v3" />
    </svg>
  ),
  feedback360setup: (
    <svg {...base(18, 'currentColor')}>
      <circle cx="12" cy="12" r="2.5" />
      <path d="M4 12a8 8 0 0 1 13.7-5.6M20 12a8 8 0 0 1-13.7 5.6" />
      <path d="M18 3v3.6h-3.6M6 21v-3.6h3.6" />
    </svg>
  ),
  appraisalmonths: (
    <svg {...base(18, 'currentColor')}>
      <rect x="3.5" y="5" width="17" height="15" rx="2" />
      <path d="M3.5 9.5h17M8 3v4M16 3v4M8 13.5h2M14 13.5h2" />
    </svg>
  ),
  perftemplates: (
    <svg {...base(18, 'currentColor')}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9h18M9 9v11" />
    </svg>
  ),
  overtimetemplates: (
    <svg {...base(18, 'currentColor')}>
      <circle cx="11" cy="13" r="7" />
      <path d="M11 9.5V13l2.2 1.3M18.5 3v5M16 5.5h5" />
    </svg>
  ),
  shifttypes: (
    <svg {...base(18, 'currentColor')}>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 8v4l2.5 1.5" />
    </svg>
  ),
  roster: (
    <svg {...base(18, 'currentColor')}>
      <rect x="3" y="4.5" width="18" height="16" rx="2.5" />
      <path d="M3 9h18M8 3v3M16 3v3M7.5 13h2M11 13h2M14.5 13h2M7.5 16.5h2M11 16.5h2" />
    </svg>
  ),
  shiftswaps: (
    <svg {...base(18, 'currentColor')}>
      <path d="M16 3l4 4-4 4" />
      <path d="M20 7H4" />
      <path d="M8 21l-4-4 4-4" />
      <path d="M4 17h16" />
    </svg>
  ),
  offices: (
    <svg {...base(18, 'currentColor')}>
      <path d="M12 21s-6-5.2-6-10a6 6 0 0 1 12 0c0 4.8-6 10-6 10z" />
      <circle cx="12" cy="11" r="2.2" />
    </svg>
  ),
  faceid: (
    <svg {...base(18, 'currentColor')}>
      <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
      <path d="M9 9.5h.01M15 9.5h.01M9.5 15a3.5 3.5 0 0 0 5 0" />
    </svg>
  ),
  oolcheckins: (
    <svg {...base(18, 'currentColor')}>
      <path d="M12 21s-6-5.2-6-10a6 6 0 0 1 12 0c0 4.8-6 10-6 10z" />
      <path d="M9.5 11l1.8 1.8L15 9" />
    </svg>
  ),
  holidaybank: (
    <svg {...base(18, 'currentColor')}>
      <rect x="3" y="4.5" width="18" height="16" rx="2.5" />
      <path d="M3 9h18M8 3v3M16 3v3" />
      <path d="M12 11.5l.9 1.8 2 .3-1.45 1.4.35 2-1.8-.95-1.8.95.35-2L9.1 13.6l2-.3z" />
    </svg>
  ),
  reimbursements: (
    <svg {...base(18, 'currentColor')}>
      <path d="M5 3h14v18l-2.5-1.5L14 21l-2-1.5L10 21l-2.5-1.5L5 21z" />
      <path d="M9 8h6M9 12h6" />
    </svg>
  ),
  onboarding: (
    <svg {...base(18, 'currentColor')}>
      <path d="M12 21v-9" />
      <path d="M12 12c0-4 2.5-6.5 7-6.5 0 4.2-2.6 6.5-7 6.5z" />
      <path d="M12 14.5C12 11.3 9.9 9.3 5.5 9.3c0 3.3 2.3 5.2 6.5 5.2z" />
      <path d="M7.5 21h9" />
    </svg>
  ),
  // A person and a plus: someone who applied.
  applicants: (
    <svg {...base(18, 'currentColor')}>
      <path d="M15.5 20v-1.5A3.5 3.5 0 0 0 12 15H6.5A3.5 3.5 0 0 0 3 18.5V20" />
      <circle cx="9.25" cy="8" r="3.5" />
      <path d="M19 8.5v6M22 11.5h-6" />
    </svg>
  ),
  // Hiring: a funnel, an open role, people, a calendar with a person, and the settings sliders.
  hiringfunnel: (
    <svg {...base(18, 'currentColor')}>
      <path d="M3.5 4.5h17l-6.5 8v6l-4 2v-8z" />
    </svg>
  ),
  hiringopenings: (
    <svg {...base(18, 'currentColor')}>
      <rect x="3" y="7" width="18" height="13" rx="2.5" />
      <path d="M8.5 7V5.5A1.5 1.5 0 0 1 10 4h4a1.5 1.5 0 0 1 1.5 1.5V7M3 12.5h18" />
    </svg>
  ),
  hiringcandidates: (
    <svg {...base(18, 'currentColor')}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20v-1A4.5 4.5 0 0 1 7 14.5h4a4.5 4.5 0 0 1 4.5 4.5v1" />
      <path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.7a4.5 4.5 0 0 1 3 4.3v1" />
    </svg>
  ),
  hiringinterviews: (
    <svg {...base(18, 'currentColor')}>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <path d="M8 3v4M16 3v4M3.5 10h17M9 14.5h6M9 17.5h3.5" />
    </svg>
  ),
  hiringsetup: (
    <svg {...base(18, 'currentColor')}>
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </svg>
  ),
  // Employee lifecycle; the board's own item is `onboarding` (the sprout) above.
  lifecycle_documents: (
    <svg {...base(18, 'currentColor')}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5M9 13h6M9 17h4" />
    </svg>
  ),
  lifecycle_templates: (
    <svg {...base(18, 'currentColor')}>
      <rect x="4" y="3.5" width="16" height="17" rx="2.5" />
      <path d="M8 8.5h8M8 12.5h8M8 16.5h5" />
    </svg>
  ),
  lifecycle_letter_templates: (
    <svg {...base(18, 'currentColor')}>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="m3.5 6.5 8.5 6 8.5-6" />
    </svg>
  ),
  preboarding: (
    <svg {...base(18, 'currentColor')}>
      <circle cx="12" cy="8" r="3.2" />
      <path d="M5.5 20v-1A3.5 3.5 0 0 1 9 15.5h6a3.5 3.5 0 0 1 3.5 3.5v1" />
    </svg>
  ),
  exit: (
    <svg {...base(18, 'currentColor')}>
      <path d="M14 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8" />
      <path d="M17 16l4-4-4-4M21 12H9" />
    </svg>
  ),
  payroll: (
    <svg {...base(18, 'currentColor')}>
      <rect x="2.5" y="6" width="19" height="13" rx="2.5" />
      <path d="M2.5 10.5h19" />
      <circle cx="17.5" cy="14.5" r="1.3" />
    </svg>
  ),
  payschedule: (
    <svg {...base(18, 'currentColor')}>
      <rect x="3" y="4.5" width="18" height="16" rx="2.5" />
      <path d="M3 9h18M8 3v3M16 3v3M8 13h3M8 16.5h6" />
    </svg>
  ),
  taxdetails: (
    <svg {...base(18, 'currentColor')}>
      <path d="M6 3h8l4 4v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M14 3v4h4M9 13.5l2 2 4-4.5" />
    </svg>
  ),
  payheads: (
    <svg {...base(18, 'currentColor')}>
      <rect x="3" y="3.5" width="18" height="17" rx="2.5" />
      <path d="M7.5 8h9M7.5 12h9M7.5 16h5" />
    </svg>
  ),
  templates: (
    <svg {...base(18, 'currentColor')}>
      <rect x="3" y="3.5" width="8" height="8" rx="1.5" />
      <rect x="13" y="3.5" width="8" height="5" rx="1.5" />
      <rect x="13" y="11" width="8" height="9.5" rx="1.5" />
      <rect x="3" y="14" width="8" height="6.5" rx="1.5" />
    </svg>
  ),
  payrolldash: (
    <svg {...base(18, 'currentColor')}>
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </svg>
  ),
  payrollreports: (
    <svg {...base(18, 'currentColor')}>
      <path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z" />
      <path d="M14 3v5h5M9 13h6M9 17h6" />
    </svg>
  ),
  manpowerexpenses: (
    <svg {...base(18, 'currentColor')}>
      <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
      <path d="M9 8h6M9 12h6M9 16h3" />
    </svg>
  ),
  production: (
    <svg {...base(18, 'currentColor')}>
      <path d="M3 20h18M5 20V10l5 3V10l5 3V6h4v14" />
    </svg>
  ),
  monthlycosting: (
    <svg {...base(18, 'currentColor')}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9.5h18M9 4v16M13 13.5h5M13 16.5h3.5" />
    </svg>
  ),
  manpowercost: (
    <svg {...base(18, 'currentColor')}>
      <circle cx="8" cy="8" r="3" />
      <path d="M2.5 19.5c.4-3 2.6-5 5.5-5 1.3 0 2.4.4 3.3 1.1M17 11v9M19.6 13.2c-.5-.8-1.5-1.2-2.6-1.2-1.4 0-2.5.7-2.5 1.8 0 2.4 5.2 1 5.2 3.5 0 1.1-1.2 1.8-2.7 1.8-1.2 0-2.2-.5-2.7-1.3" />
    </svg>
  ),
  paiddays: (
    <svg {...base(18, 'currentColor')}>
      <rect x="3" y="4.5" width="18" height="16" rx="2" />
      <path d="M3 9.5h18M8 2.5v4M16 2.5v4M8.5 15l2.3 2.3 4.7-4.6" />
    </svg>
  ),
  statutorycomponents: (
    <svg {...base(18, 'currentColor')}>
      <path d="M12 3l7 3v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z" />
      <path d="M9 11.5l2 2 4-4" />
    </svg>
  ),
  // A balance: the law's figures.
  payrollconfig: (
    <svg {...base(18, 'currentColor')}>
      <path d="M12 4v16M7 20h10M5 7h14" />
      <path d="M5 7l-2.5 6a2.5 2.5 0 0 0 5 0zM19 7l-2.5 6a2.5 2.5 0 0 0 5 0z" />
    </svg>
  ),
  // A receipt with a tick: a proof checked.
  investmentproofs: (
    <svg {...base(18, 'currentColor')}>
      <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
      <path d="M9 11l2 2 4-4" />
    </svg>
  ),
  // A bill with a rupee line: an FBP bill.
  fbprequests: (
    <svg {...base(18, 'currentColor')}>
      <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
      <path d="M9 8h6M9 11h6M11 11c2 0 2 3 0 3h-1l3 3" />
    </svg>
  ),
  // A pool cut into shares: the flexible split.
  fbpsplits: (
    <svg {...base(18, 'currentColor')}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5V12l6 6M12 12H3.5" />
    </svg>
  ),
  payruns: (
    <svg {...base(18, 'currentColor')}>
      <path d="M5 3h9l5 5v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M14 3v5h5M8 13l2.5 2.5L16 10" />
    </svg>
  ),
  peopletasks: (
    <svg {...base(18, 'currentColor')}>
      <rect x="4" y="4" width="16" height="17" rx="2" />
      <path d="M8 10l2 2 4-4M8 16h8" />
    </svg>
  ),
  setuptracker: (
    <svg {...base(18, 'currentColor')}>
      <path d="M9 5h10M9 12h10M9 19h10" />
      <path d="m3.5 5 1.2 1.2L6.8 4M3.5 12l1.2 1.2 2.1-2.2" />
      <circle cx="5" cy="19" r="1.2" />
    </svg>
  ),
  employeeimport: (
    <svg {...base(18, 'currentColor')}>
      <path d="M12 3v12M7 10l5 5 5-5" />
      <path d="M4 17v2.5A1.5 1.5 0 0 0 5.5 21h13a1.5 1.5 0 0 0 1.5-1.5V17" />
    </svg>
  ),
  employees: (
    <svg {...base(18, 'currentColor')}>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 19v-1A3.5 3.5 0 0 1 7 14.5h4A3.5 3.5 0 0 1 14.5 18v1" />
      <path d="M16.5 5.2a3.2 3.2 0 0 1 0 6M18.5 14.7a3.5 3.5 0 0 1 2 3.1V19" />
    </svg>
  ),
  exits: (
    <svg {...base(18, 'currentColor')}>
      <path d="M13 4H6.5A1.5 1.5 0 0 0 5 5.5v13A1.5 1.5 0 0 0 6.5 20H13" />
      <path d="M16 8l4 4-4 4M20 12H10" />
    </svg>
  ),
  exitsettings: (
    <svg {...base(18, 'currentColor')}>
      <path d="M13 4H6.5A1.5 1.5 0 0 0 5 5.5v13A1.5 1.5 0 0 0 6.5 20H13" />
      <path d="M16 8l4 4-4 4M20 12H10" />
    </svg>
  ),
  // A bell with a note, for Notification sounds and pictures.
  notificationlook: (
    <svg {...base(18, 'currentColor')}>
      <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16z" />
      <path d="M10 20.5a2 2 0 0 0 4 0" />
    </svg>
  ),
  // A door, for the Offboarding board.
  offboarding: (
    <svg {...base(18, 'currentColor')}>
      <path d="M5 20.5h14M7 20.5V4.5A1 1 0 0 1 8 3.5h8a1 1 0 0 1 1 1v16" />
      <circle cx="14" cy="12.5" r="0.9" />
    </svg>
  ),
  exit_insights: (
    <svg {...base(18, 'currentColor')}>
      <path d="M4 20h16M7 16.5V11M12 16.5V6.5M17 16.5v-3.5" />
    </svg>
  ),
  leavebalances: (
    <svg {...base(18, 'currentColor')}>
      <rect x="3" y="4.5" width="18" height="16" rx="2.5" />
      <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
      <path d="M7.5 15.5h3.5M14.5 13v5M12.5 15.5h4" />
    </svg>
  ),
  punchlog: (
    <svg {...base(18, 'currentColor')}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  ),
  attendanceregister: (
    <svg {...base(18, 'currentColor')}>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </svg>
  ),
  attendancebylocation: (
    <svg {...base(18, 'currentColor')}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9.5h18M3 14.5h18M9 4v16M15 4v16" />
    </svg>
  ),
  companycalendar: (
    <svg {...base(18, 'currentColor')}>
      <rect x="3" y="4.5" width="18" height="16" rx="2.5" />
      <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
      <path d="M7.5 13h2M11 13h2M14.5 13h2M7.5 16.5h2M11 16.5h2" />
    </svg>
  ),
  attendancereport: (
    <svg {...base(18, 'currentColor')}>
      <path d="M3 3v18h18" />
      <path d="M7 15.5V11M12 15.5V6.5M17 15.5v-6" />
    </svg>
  ),
  orgchart: (
    <svg {...base(18, 'currentColor')}>
      <rect x="9" y="3" width="6" height="5" rx="1.3" />
      <rect x="2.5" y="16" width="6" height="5" rx="1.3" />
      <rect x="15.5" y="16" width="6" height="5" rx="1.3" />
      <path d="M12 8v4M5.5 16v-2.5h13V16" />
    </svg>
  ),
  reimbursementtypes: (
    <svg {...base(18, 'currentColor')}>
      <rect x="2" y="6" width="20" height="13" rx="2" />
      <path d="M2 10h20M6 15h4" />
    </svg>
  ),
  policies: (
    <svg {...base(18, 'currentColor')}>
      <path d="M6 2.5h8.5L19 7v14.5H6z" />
      <path d="M14 2.5V7h5M9 11.5h7M9 15h7M9 18.5h4" />
    </svg>
  ),
  cycle: (
    <svg {...base(18, 'currentColor')}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  ),
};

// Large placeholder icons (34px, currentColor)
export const phIcon: Partial<Record<View, ReactElement>> = {
  attendance: (
    <svg {...base(34, 'currentColor')} strokeWidth={1.6}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  ),
  onboarding: (
    <svg {...base(34, 'currentColor')} strokeWidth={1.6}>
      <path d="M16 19v-1.5A3.5 3.5 0 0 0 12.5 14h-5A3.5 3.5 0 0 0 4 17.5V19" />
      <circle cx="10" cy="7.5" r="3.5" />
      <path d="M19 8v6M22 11h-6" />
    </svg>
  ),
  exit: (
    <svg {...base(34, 'currentColor')} strokeWidth={1.6}>
      <path d="M14 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8" />
      <path d="M17 16l4-4-4-4M21 12H9" />
    </svg>
  ),
  payroll: (
    <svg {...base(34, 'currentColor')} strokeWidth={1.6}>
      <rect x="2.5" y="6" width="19" height="13" rx="2.5" />
      <path d="M2.5 10.5h19" />
      <circle cx="17.5" cy="14.5" r="1.3" />
    </svg>
  ),
  attendancereport: (
    <svg {...base(34, 'currentColor')} strokeWidth={1.6}>
      <path d="M3 3v18h18" />
      <path d="M7 15.5V11M12 15.5V6.5M17 15.5v-6" />
    </svg>
  ),
  orgchart: (
    <svg {...base(34, 'currentColor')} strokeWidth={1.6}>
      <rect x="9" y="3" width="6" height="5" rx="1.3" />
      <rect x="2.5" y="16" width="6" height="5" rx="1.3" />
      <rect x="15.5" y="16" width="6" height="5" rx="1.3" />
      <path d="M12 8v4M5.5 16v-2.5h13V16" />
    </svg>
  ),
};

// ---- Standalone icons ----
export const IconSearch = ({ size = 16, stroke = 'var(--ink-4)' }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="1.9" strokeLinecap="round">
    <circle cx="11" cy="11" r="7" />
    <path d="M21 21l-4-4" />
  </svg>
);

export const IconChevronRight = ({ size = 17, stroke = 'var(--ink-4)' }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 6l6 6-6 6" />
  </svg>
);
export const IconChevronLeft = ({ size = 17, stroke = 'var(--ink-4)' }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M15 6l-6 6 6 6" />
  </svg>
);

export const IconChevronDown = ({ size = 14, stroke = 'var(--ink-4)', style }: IconProps) => (
  <svg style={style} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 9l6 6 6-6" />
  </svg>
);

export const IconSort = ({ size = 16, stroke = 'var(--ink-4)' }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="1.8" strokeLinecap="round">
    <path d="M8 9l4-4 4 4M8 15l4 4 4-4" />
  </svg>
);

export const IconDownload = ({ size = 15, stroke = 'var(--on-accent)' }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />
  </svg>
);

export const IconClose = ({ size = 16, stroke = 'var(--ink-2)' }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

export const IconEye = ({ size = 16, stroke = 'var(--ink-3)' }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="3" />
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
  </svg>
);

export const IconCheck = ({ size = 15, stroke = 'var(--ok)' }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 12.5l4.5 4.5L19 6.5" />
  </svg>
);

export const IconX = ({ size = 15, stroke = 'var(--bad)' }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="2.2" strokeLinecap="round">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

export const IconBell = ({ size = 18, stroke = 'var(--ink-2)' }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
    <path d="M13.7 21a2 2 0 0 1-3.4 0" />
  </svg>
);

export const IconPlus = ({ size = 16, stroke = 'var(--on-accent)' }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 5v14M5 12h14" />
  </svg>
);

export const IconStar = ({ size = 15 }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="var(--accent)" stroke="none">
    <path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 18.4 6.1 21l1.2-6.5L2.5 9.9 9.1 9z" />
  </svg>
);

export const IconFile = ({ size = 18, stroke = 'var(--accent-ink)' }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
    <path d="M14 2v6h6" />
  </svg>
);

export const IconExternal = ({ size = 17, stroke = 'var(--ink-4)' }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M7 17L17 7M17 7H8M17 7v9" />
  </svg>
);

export const IconInfo = ({ size = 16, stroke = 'var(--ink-4)' }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5M12 7.5v.5" />
  </svg>
);

export const IconOverride = ({ size = 17, stroke = 'var(--accent-ink)' }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 2.5a9.5 9.5 0 1 0 9.5 9.5" />
    <path d="M21.5 4.5l-9 9-3-3" />
  </svg>
);

export const IconChevronUpDown = ({ size = 16, stroke = 'var(--ink-4)' }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="1.8" strokeLinecap="round">
    <path d="M8 9l4-4 4 4M8 15l4 4 4-4" />
  </svg>
);

export const IconLogout = ({ size = 16, stroke = 'var(--ink-4)' }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M14 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8" />
    <path d="M17 16l4-4-4-4M21 12H9" />
  </svg>
);
