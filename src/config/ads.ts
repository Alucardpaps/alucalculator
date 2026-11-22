/**
 * Advertising placement policy — the single source of truth for where (if anywhere) ads may appear.
 *
 * Principles
 *  - Allow-list only: a route that is not listed here never gets a slot and never loads the ad script.
 *  - NEVER list wins over the allow-list (defence in depth against a too-broad pattern).
 *  - Manual, responsive display / in-article units only. No Auto ads, anchor, vignette, interstitial,
 *    side-rail, pop-up or video formats (those are also left disabled in the AdSense account).
 *  - Nothing renders without NEXT_PUBLIC_ADSENSE_CLIENT, a slot id, consent and a free plan.
 *
 * This file is pure data + pure functions (no React, no window) so it can be unit-tested.
 */

/**
 * Public AdSense publisher id (`ca-pub-…`). Public by nature (it is in every ad request and in ads.txt),
 * not a secret, so it is committed as the default. `NEXT_PUBLIC_ADSENSE_CLIENT` overrides it;
 * `NEXT_PUBLIC_ADS_DISABLED=1` switches every ad, script and ads.txt line off at build time.
 * (scripts/generate_ads_txt.js reads DEFAULT_ADSENSE_CLIENT from this file.)
 */
export const DEFAULT_ADSENSE_CLIENT = 'ca-pub-6807008679514053';
const ADS_DISABLED = process.env.NEXT_PUBLIC_ADS_DISABLED === '1';
const RAW_CLIENT = (process.env.NEXT_PUBLIC_ADSENSE_CLIENT || DEFAULT_ADSENSE_CLIENT).trim();
export const ADSENSE_CLIENT: string = !ADS_DISABLED && /^ca-pub-\d{10,20}$/.test(RAW_CLIENT) ? RAW_CLIENT : '';

/** Default responsive display unit (public id). Add more units per placement below when they exist. */
const DEFAULT_SLOT_ID = '7573064461';

export type AdPlacement = 'content-end';

export interface AdSlotDef {
  /** Logical placement. `content-end` = after all page content (below formula/assumptions/example). */
  placement: AdPlacement;
  /** AdSense ad-unit id (`data-ad-slot`). Empty = unit not created yet → slot stays inert. */
  slotId: string;
  /** Reserved height in px (prevents layout shift). */
  minHeight: number;
}

/**
 * AdSense ad-unit ids per placement (responsive display units). Add a dedicated unit per placement
 * here later; an empty id keeps that slot inert.
 */
export const AD_SLOT_IDS = {
  contentEnd: (process.env.NEXT_PUBLIC_ADSENSE_SLOT_CONTENT_END || DEFAULT_SLOT_ID).trim(),
} as const;

const CONTENT_END: AdSlotDef = {
  placement: 'content-end',
  slotId: AD_SLOT_IDS.contentEnd,
  minHeight: 280,
};

/** Hard limits (also enforced by AdSlot at runtime). */
export const AD_LIMITS = {
  /** Units per page, normal pages. */
  maxPerPage: 2,
  /** Units per page, long articles. */
  maxPerLongArticle: 3,
  /** A unit may only load when at least this many viewport heights of content are above it. */
  minViewportsAbove: 1,
  /** Load the unit this many px before it scrolls into view. */
  lazyMarginPx: 200,
  /** Collapse the frame when AdSense has not reported a fill within this time. */
  unfilledTimeoutMs: 12000,
} as const;

/**
 * Routes that must never carry ads, even if an allow rule would otherwise match.
 * `/x` matches `/x` and everything below it.
 */
export const NEVER_AD_ROUTES: readonly string[] = [
  '/', '/lite',
  '/design-studio', '/part-modeler', '/part-studio', '/cad-editor', '/sketch-pad', '/parametric-cad', '/split-cad',
  '/flow', '/flow-world', '/fea', '/nesting-2d', '/cutting-optimizer',
  '/workspace', '/dashboard', '/login', '/settings', '/admin',
  '/pricing', '/license', '/verify', '/widget', '/mobile', '/field',
  '/ai-connect', '/download', '/privacy', '/engineering-test', '/sales', '/factory',
  '/project-simulation',
];

interface AllowRule {
  /** `/x` = exact page, `/x/**` = `/x` and children. */
  pattern: string;
  slots: readonly AdSlotDef[];
  /** Long-form reading pages may carry a third unit (policy only; no page places one yet). */
  longArticle?: boolean;
}

/**
 * Allow-list. One unit, after the content, on reading pages and below the tool on calculator pages.
 * Calculator tool pages: the unit sits at the end of the page, i.e. below the tool AND below its
 * formula / assumptions / worked-example content, never above the fold and never between inputs and results.
 */
export const AD_ALLOW_RULES: readonly AllowRule[] = [
  // Content / reading pages
  { pattern: '/guides/**', slots: [CONTENT_END], longArticle: true },
  { pattern: '/academy/**', slots: [CONTENT_END], longArticle: true },
  { pattern: '/handbook/**', slots: [CONTENT_END], longArticle: true },
  { pattern: '/materials/**', slots: [CONTENT_END] },
  { pattern: '/changelog', slots: [CONTENT_END] },
  { pattern: '/about', slots: [CONTENT_END] },
  { pattern: '/compare/**', slots: [CONTENT_END] },
  // Calculator directory + calculator / module pages (reading area below the tool)
  { pattern: '/calculators/**', slots: [CONTENT_END] },
  { pattern: '/bearings', slots: [CONTENT_END] },
  { pattern: '/bolt-torque', slots: [CONTENT_END] },
  { pattern: '/shafts', slots: [CONTENT_END] },
  { pattern: '/gears', slots: [CONTENT_END] },
  { pattern: '/fits', slots: [CONTENT_END] },
  { pattern: '/column-buckling', slots: [CONTENT_END] },
  { pattern: '/cylinders', slots: [CONTENT_END] },
  { pattern: '/keyway-connection', slots: [CONTENT_END] },
  { pattern: '/linear-motion', slots: [CONTENT_END] },
  { pattern: '/o-ring', slots: [CONTENT_END] },
  { pattern: '/press-fit', slots: [CONTENT_END] },
  { pattern: '/aluminum', slots: [CONTENT_END] },
  { pattern: '/quick-formulas', slots: [CONTENT_END] },
];

/** Normalises a pathname: leading slash, no query/hash, no trailing slash (except root). */
export function normalizePath(pathname: string | null | undefined): string {
  let p = (pathname ?? '/').split('#')[0].split('?')[0].trim();
  if (!p.startsWith('/')) p = `/${p}`;
  if (p.length > 1) p = p.replace(/\/+$/, '');
  return p || '/';
}

function matches(pattern: string, path: string): boolean {
  if (pattern === '/') return path === '/';
  if (pattern.endsWith('/**')) {
    const base = pattern.slice(0, -3);
    return path === base || path.startsWith(`${base}/`);
  }
  return path === pattern;
}

/** True when the route is on the never-list (includes everything below it). */
export function isNeverAdRoute(pathname: string | null | undefined): boolean {
  const path = normalizePath(pathname);
  return NEVER_AD_ROUTES.some((r) => (r === '/' ? path === '/' : path === r || path.startsWith(`${r}/`)));
}

export interface AdRouteInfo {
  slots: readonly AdSlotDef[];
  maxUnits: number;
}

const NONE: AdRouteInfo = { slots: [], maxUnits: 0 };

/** Slot definitions allowed on a route; empty for anything not explicitly allowed. */
export function getAdRoute(pathname: string | null | undefined): AdRouteInfo {
  const path = normalizePath(pathname);
  if (isNeverAdRoute(path)) return NONE;
  const rule = AD_ALLOW_RULES.find((r) => matches(r.pattern, path));
  if (!rule) return NONE;
  const cap = rule.longArticle ? AD_LIMITS.maxPerLongArticle : AD_LIMITS.maxPerPage;
  const slots = rule.slots.slice(0, cap);
  return { slots, maxUnits: slots.length };
}

export function getAdSlots(pathname: string | null | undefined): readonly AdSlotDef[] {
  return getAdRoute(pathname).slots;
}

/** Everything that decides whether an ad may render, as plain values (testable without React). */
export interface AdGateInput {
  pathname: string | null | undefined;
  clientId: string;
  plan: string;
  focusMode: boolean;
  consent: 'unknown' | 'accepted' | 'rejected';
}

/** Slots to render for the given state. Empty = render nothing and load nothing. */
export function resolveAdSlots(input: AdGateInput): readonly AdSlotDef[] {
  if (!input.clientId) return [];
  if (input.plan !== 'free') return [];
  if (input.focusMode) return [];
  if (input.consent !== 'accepted') return [];
  return getAdSlots(input.pathname).filter((s) => s.slotId);
}
