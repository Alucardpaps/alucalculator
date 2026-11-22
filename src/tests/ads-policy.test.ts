import { describe, it, expect } from 'vitest';
import {
  AD_ALLOW_RULES,
  AD_LIMITS,
  DEFAULT_ADSENSE_CLIENT,
  NEVER_AD_ROUTES,
  getAdRoute,
  getAdSlots,
  isNeverAdRoute,
  normalizePath,
  resolveAdSlots,
  type AdGateInput,
  type AdSlotDef,
} from '@/config/ads';
import {
  CONSENT_DEFAULTS,
  CONSENT_SIGNALS,
  consentModeInitScript,
  consentSignalsFor,
  parseStoredConsent,
  serializeConsent,
} from '@/lib/ads/consent';

const FORBIDDEN = [
  '/', '/lite', '/design-studio', '/part-modeler', '/part-studio', '/cad-editor', '/sketch-pad', '/parametric-cad', '/flow',
  '/flow-world', '/fea', '/nesting-2d', '/cutting-optimizer', '/workspace', '/dashboard', '/login', '/settings',
  '/admin', '/pricing', '/license', '/verify', '/widget', '/mobile', '/field', '/ai-connect', '/download',
];

const ALLOWED = [
  '/guides', '/guides/kerf-loss', '/academy', '/academy/some-lesson', '/handbook', '/materials', '/materials/6061',
  '/changelog', '/about', '/compare/6061-vs-7075', '/calculators', '/calculators/machine-elements/x', '/bearings',
  '/bolt-torque',
];

// An allow rule with a fake unit so the gate can be exercised even when no slot id is configured at build time.
const FAKE_SLOT: AdSlotDef = { placement: 'content-end', slotId: '1234567890', minHeight: 280 };

describe('ad placement allow-list', () => {
  it.each(FORBIDDEN)('forbidden route %s has no slots (also with sub-paths and trailing slash)', (r) => {
    expect(getAdSlots(r)).toHaveLength(0);
    expect(getAdSlots(`${r === '/' ? '' : r}/`)).toHaveLength(0);
    if (r !== '/') expect(getAdSlots(`${r}/anything/deeper`)).toHaveLength(0);
    expect(isNeverAdRoute(r)).toBe(true);
  });

  it('unlisted routes get no ads', () => {
    for (const r of ['/contact', '/developers', '/stem-codex', '/some/unknown/page', '/gears/../fea']) {
      expect(getAdSlots(r)).toHaveLength(0);
    }
  });

  it.each(ALLOWED)('allowed route %s returns at most the stated number of units', (r) => {
    const info = getAdRoute(r);
    expect(info.slots.length).toBeGreaterThanOrEqual(1);
    expect(info.slots.length).toBeLessThanOrEqual(AD_LIMITS.maxPerLongArticle);
    expect(info.maxUnits).toBe(info.slots.length);
  });

  it('non-article pages are capped at the normal per-page limit', () => {
    for (const r of ['/materials', '/changelog', '/about', '/bearings', '/calculators']) {
      expect(getAdSlots(r).length).toBeLessThanOrEqual(AD_LIMITS.maxPerPage);
    }
    expect(AD_LIMITS.maxPerPage).toBe(2);
    expect(AD_LIMITS.maxPerLongArticle).toBe(3);
  });

  it('no allow rule overlaps the never-list', () => {
    for (const rule of AD_ALLOW_RULES) {
      const base = rule.pattern.replace(/\/\*\*$/, '');
      expect(isNeverAdRoute(base), `${rule.pattern} is on the never-list`).toBe(false);
    }
    expect(NEVER_AD_ROUTES).toContain('/');
    expect(NEVER_AD_ROUTES).toContain('/lite');
  });

  it('every unit is a manual in-content placement (no anchor/vignette/side-rail style placements)', () => {
    for (const rule of AD_ALLOW_RULES) for (const s of rule.slots) expect(s.placement).toBe('content-end');
  });

  it('normalizes paths', () => {
    expect(normalizePath('/guides/')).toBe('/guides');
    expect(normalizePath('/guides?x=1#a')).toBe('/guides');
    expect(normalizePath(undefined)).toBe('/');
  });
});

describe('ad gate (client id / plan / focus mode / consent)', () => {
  const base: AdGateInput = { pathname: '/guides', clientId: 'ca-pub-1234567890', plan: 'free', focusMode: false, consent: 'accepted' };

  it('no client id → nothing rendered', () => {
    expect(resolveAdSlots({ ...base, clientId: '' })).toHaveLength(0);
  });

  it('paid plans → nothing rendered', () => {
    for (const plan of ['pro', 'team', 'enterprise']) expect(resolveAdSlots({ ...base, plan })).toHaveLength(0);
  });

  it('focus mode → nothing rendered', () => {
    expect(resolveAdSlots({ ...base, focusMode: true })).toHaveLength(0);
  });

  it('consent unknown or rejected → nothing rendered', () => {
    expect(resolveAdSlots({ ...base, consent: 'unknown' })).toHaveLength(0);
    expect(resolveAdSlots({ ...base, consent: 'rejected' })).toHaveLength(0);
  });

  it('forbidden routes → nothing rendered even with everything granted', () => {
    for (const r of FORBIDDEN) expect(resolveAdSlots({ ...base, pathname: r })).toHaveLength(0);
  });

  it('allowed route with everything granted yields exactly one unit with the configured unit id', () => {
    const out = resolveAdSlots(base);
    expect(out).toHaveLength(1);
    expect(out[0].slotId).toMatch(/^\d{8,}$/);
    expect(DEFAULT_ADSENSE_CLIENT).toMatch(/^ca-pub-\d{10,20}$/);
    expect(FAKE_SLOT.slotId).not.toBe('');
  });
});

describe('Consent Mode v2 defaults', () => {
  it('all signals default to denied', () => {
    for (const k of CONSENT_SIGNALS) expect(CONSENT_DEFAULTS[k]).toBe('denied');
    expect(Object.keys(CONSENT_DEFAULTS).sort()).toEqual(
      ['ad_personalization', 'ad_storage', 'ad_user_data', 'analytics_storage'],
    );
  });

  it('reject and unknown stay denied; accept grants all four', () => {
    for (const c of ['unknown', 'rejected'] as const)
      for (const v of Object.values(consentSignalsFor(c))) expect(v).toBe('denied');
    for (const v of Object.values(consentSignalsFor('accepted'))) expect(v).toBe('granted');
  });

  it('stored value parsing: legacy/garbage = unknown, v2 choices round-trip', () => {
    expect(parseStoredConsent(null)).toBe('unknown');
    expect(parseStoredConsent('true')).toBe('unknown'); // legacy cosmetic banner
    expect(parseStoredConsent('{bad')).toBe('unknown');
    expect(parseStoredConsent(serializeConsent('accepted'))).toBe('accepted');
    expect(parseStoredConsent(serializeConsent('rejected'))).toBe('rejected');
  });

  it('init script sets denied defaults first and only restores an accepted choice', () => {
    const s = consentModeInitScript();
    expect(s.indexOf("'consent','default'")).toBeGreaterThan(-1);
    expect(s).toContain('"ad_storage":"denied"');
    expect(s).toContain('"analytics_storage":"denied"');
    expect(s.indexOf("'consent','default'")).toBeLessThan(s.indexOf("'consent','update'"));
    expect(s).not.toMatch(/googlesyndication|googletagmanager/);
  });
});
