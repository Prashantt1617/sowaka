// Per-company dressing for the dashboard.
//
// A company that has its own brand signs in to its own face: their logo in
// place of Sowaka's mark, their name, and — for Convrse — a render of their
// lobby behind the sign-in card. Everyone else gets Sowaka's.
//
// Which company it is comes from, in order: the hostname (once orgs get their
// own subdomains), the signed-in user, and failing both the last company that
// signed in on this device — so the sign-in screen, where nobody is signed in
// yet, still wears the right face on the second visit.
import { useEffect } from 'react';

import { useAuth } from './auth/AuthContext';

export type Brand = {
  /** What to call them on the sign-in card and in the sidebar. */
  name?: string;
  /** Their app icon, filling the square tile Sowaka's mark otherwise sits in. */
  icon?: string;
  /**
   * Their name set the way they set it: their own weight, case and colour,
   * rather than a logo file. A picture of a wordmark looks pasted on beside
   * type the browser is rendering; the same letters in their style do not.
   */
  wordmark?: { text: string; weight: number; letterSpacing: string; color: string; lowercase?: boolean; twoLines?: boolean };
  /** Behind the sign-in card. */
  backdrop?: string;
  /**
   * Their whole logo, mark and name together, for the sign-in card: a company
   * whose name is too long to set beside the mark shows the logo they drew.
   */
  logo?: string;
  /** The sign-in logo's height in px (default 104). */
  logoHeight?: number;
  /**
   * Their whole logo for the top of the sidebar, in place of the icon tile and the typed name: the same picture the
   * app's home header wears, drawn on white.
   */
  sideLogo?: string;
  /**
   * A dark picture filling the sign-in page behind a frosted-glass card: the picture dimmed and softened, the card a
   * clear rim around a smoked-glass panel, white type, pill fields (3 Dec 2026, Maxima, from the owner's mock-up).
   */
  splash?: {
    image: string;
    background: string;
    /** The picture fills the whole page, sharp, with the card over it, in place of being shown whole beside the card. */
    fill?: boolean;
    /** Their logo at the top of the card, in place of their name typed in capitals. */
    cardLogo?: string;
    /** A see-through card: the picture shows through the glass, only softened. */
    clear?: boolean;
    /** The colour of the main button, in place of white. */
    button?: string;
  };
};

const BRANDS: Record<string, Brand> = {
  convrse: {
    name: 'Convrse Spaces',
    icon: '/brand/convrse-icon.png',
    // Their mark is lowercase, light and wide, in their violet.
    wordmark: { text: 'convrse spaces', weight: 300, letterSpacing: '-.01em', color: '#6C5CE7', lowercase: true },
    backdrop: '/backgrounds/convrse.jpg',
  },
  acmt: {
    name: 'ACMT Group of Colleges',
    icon: '/brand/acmt-icon.png',
    // Their seal sets ACMT in a heavy red face on the navy; the navy carries better as type.
    wordmark: { text: 'ACMT', weight: 800, letterSpacing: '-.02em', color: '#1B1464' },
  },
  cde: {
    name: 'CDE Enterprises LLP',
    // Made from the small logo they sent (100 × 33); to be replaced by the original file.
    icon: '/brand/cde-icon.png',
    // Their mark is CDE in cyan, indigo and magenta; the indigo carries best as type.
    wordmark: { text: 'CDE Enterprises', weight: 700, letterSpacing: '-.01em', color: '#33308C' },
  },
  maxima: {
    // Maxima's company is Prime Garments Pvt Ltd (1 Dec 2026): their logo, cleaned of the checkerboard baked into the file.
    name: 'Prime Garments Pvt Ltd',
    icon: '/brand/maxima-icon.png',
    // Their mark is "prime" in a heavy black lowercase with an orange dot.
    wordmark: { text: 'prime garments', weight: 700, letterSpacing: '-.01em', color: '#111111', lowercase: true },
    logo: '/brand/maxima-logo.png',
    // A bit smaller than the default on the sign-in card (1 Dec 2026, the owner).
    logoHeight: 72,
    // The MAXIMA logo the app's home header wears since 1.4.5 (101): the app's own assets/images/maxima_logo.png,
    // byte for byte (16 Dec 2026, the owner). The Prime Garments logo stays on the sign-in card and payslips.
    sideLogo: '/brand/maxima-app-logo.png',
    // Their brand sheet (Maxima and its labels, white on black) behind a glass card (3 Dec 2026, the owner's mock-up).
    splash: { image: '/backgrounds/maxima.jpg', background: '#000000' },
  },
  credwise: {
    // Credwise Advisors Private Limited (9 Dec 2026): the CW mark and logo cut from their letterhead.
    name: 'Credwise Advisors',
    icon: '/brand/credwise-icon.png',
    // Their name is a heavy black capital beside the black-and-yellow mark.
    wordmark: { text: 'CREDWISE', weight: 800, letterSpacing: '.01em', color: '#1F1F1F' },
    logo: '/brand/credwise-logo.png',
    logoHeight: 96,
  },
  purshotam: {
    // Purshotam Profiles Pvt. Ltd.: their primary logo (the banded sphere beside PURSHOTAM PROFILES) and the sphere
    // alone, from their own logo files (24 Dec 2026), the same logo the app's header wears. New file names, so no
    // browser keeps showing the small copies first taken from their site.
    name: 'Purshotam Profiles',
    icon: '/brand/purshotam-mark.png',
    // Their name is a heavy blue capital beside the striped globe.
    wordmark: { text: 'PURSHOTAM', weight: 800, letterSpacing: '.01em', color: '#0A64B0' },
    logo: '/brand/purshotam-lockup.png',
    logoHeight: 56,
    sideLogo: '/brand/purshotam-lockup.png',
    // Solar panels at sunset filling the page, their blue logo on a see-through card with a blue button (23 Dec 2026, the owner).
    // The card is dark glass, so its copy of the logo has the PROFILES line in white: black there cannot be read.
    splash: { image: '/backgrounds/purshotam.jpg', background: '#000000', fill: true, cardLogo: '/brand/purshotam-lockup-dark.png', clear: true, button: '#0A64B0' },
  },
  hrorgsol: {
    name: "HR Organization's Solutions",
    // The hand and person mark from their logo, cropped square.
    icon: '/brand/hrorgsol-icon.png',
    // Their logo is black on cream, the name in a light, widely spaced capital;
    // too long for one line beside the mark, so it takes two.
    wordmark: { text: "HR Organization's Solutions", weight: 500, letterSpacing: '.01em', color: '#111111', twoLines: true },
    logo: '/brand/hrorgsol-logo.jpg',
  },
};

/** A company's brand by org id (payslips print their logo). */
export function brandOf(org: string | undefined): Brand | undefined {
  return org ? BRANDS[org.toLowerCase()] : undefined;
}

const LAST_ORG_KEY = 'sowaka.brandOrg';

/** Noted at sign-in, read at the next sign-in screen. */
export function rememberBrandOrg(org: string | undefined) {
  try {
    if (org) localStorage.setItem(LAST_ORG_KEY, org.toLowerCase());
  } catch {
    // Storage blocked: the next sign-in screen is plain, nothing worse.
  }
}

/** Every company's dashboard is a subdomain of this; the backend allows the same. */
const PRODUCT_DOMAIN = 'getsowaka.com';

function hostname(): string {
  return typeof window === 'undefined' ? '' : window.location.hostname.toLowerCase();
}

/** On the product domain the host alone says whose dashboard this is. */
function onProductDomain(): boolean {
  const host = hostname();
  return host === PRODUCT_DOMAIN || host.endsWith(`.${PRODUCT_DOMAIN}`);
}

function fromHostname(): string | null {
  const label = hostname().split('.')[0] ?? '';
  return label in BRANDS ? label : null;
}

function fromStorage(): string | null {
  try {
    return localStorage.getItem(LAST_ORG_KEY);
  } catch {
    return null;
  }
}

/** This company's face, empty for Sowaka's own. */
export function useBrand(): Brand {
  const { user } = useAuth();
  const byUser = (user?.org ?? '').toLowerCase()
    || Object.keys(BRANDS).find((k) => (user?.company ?? '').toLowerCase().includes(k))
    || '';
  // On convrse.getsowaka.com the host decides, and nothing remembered on the
  // device can put another company's face on it. Elsewhere — the CloudFront
  // host, localhost — the signed-in user decides, then the last sign-in.
  const org = onProductDomain()
    ? (fromHostname() ?? '')
    : (byUser || fromStorage() || '');
  const brand = BRANDS[org] ?? {};
  // The backdrop is the company's own room, and only they stand in it: it
  // shows on their subdomain or to their own signed-in user, never because
  // someone from that company last used this browser.
  const certain = onProductDomain() || org === byUser;
  return certain ? brand : { ...brand, backdrop: undefined };
}

/**
 * The browser tab wears the company too: their name in the title and their
 * icon as the favicon, so a bookmark to convrse.getsowaka.com reads as
 * theirs. Sowaka's own when there is no company.
 */
export function useBrandDocument() {
  const brand = useBrand();
  useEffect(() => {
    document.title = brand.name ? `${brand.name} · HR Admin` : 'Sowaka HRMS · HR Admin';
    // Only a company's icon is set; without one the tab keeps the browser's
    // default rather than pointing at a file that is not there.
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"][data-brand]');
    if (!brand.icon) {
      link?.remove();
      return;
    }
    const target = link ?? document.head.appendChild(
      Object.assign(document.createElement('link'), { rel: 'icon' }),
    );
    target.dataset.brand = '';
    target.href = brand.icon;
  }, [brand.name, brand.icon]);
}

/** Sowaka's own logo (the reddish-brown "sowaka" tile the app wears), for every company without one of its own. */
export const SOWAKA_MARK = '/brand/sowaka-icon.png';
/** The wide "sowaka" logo the app's header uses (404×175). */
export const SOWAKA_WORDMARK = '/brand/sowaka-wordmark.png';
