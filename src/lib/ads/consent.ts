/**
 * Consent state + Google Consent Mode v2 helpers. Pure (no React, no direct window access at import).
 *
 * One choice covers advertising and analytics. Every signal defaults to "denied" and is only
 * updated to "granted" after the visitor explicitly accepts.
 */

export type ConsentChoice = 'unknown' | 'accepted' | 'rejected';

export const CONSENT_STORAGE_KEY = 'alucalc-consent-v2';

export const CONSENT_SIGNALS = ['ad_storage', 'ad_user_data', 'ad_personalization', 'analytics_storage'] as const;
export type ConsentSignal = (typeof CONSENT_SIGNALS)[number];
export type ConsentValue = 'granted' | 'denied';

/** Consent Mode v2 defaults: everything denied until the visitor chooses. */
export const CONSENT_DEFAULTS: Record<ConsentSignal, ConsentValue> = {
  ad_storage: 'denied',
  ad_user_data: 'denied',
  ad_personalization: 'denied',
  analytics_storage: 'denied',
};

/** Signals to send with `gtag('consent','update', …)` for a choice. */
export function consentSignalsFor(choice: ConsentChoice): Record<ConsentSignal, ConsentValue> {
  const v: ConsentValue = choice === 'accepted' ? 'granted' : 'denied';
  return {
    ad_storage: v,
    ad_user_data: v,
    ad_personalization: v,
    analytics_storage: v,
  };
}

/** Parses the stored value; anything unrecognised (including the legacy banner's 'true') = unknown. */
export function parseStoredConsent(raw: string | null | undefined): ConsentChoice {
  if (!raw) return 'unknown';
  try {
    const o = JSON.parse(raw) as { v?: number; choice?: string };
    if (o && o.v === 2 && (o.choice === 'accepted' || o.choice === 'rejected')) return o.choice;
  } catch {
    /* fall through */
  }
  return 'unknown';
}

export function serializeConsent(choice: Exclude<ConsentChoice, 'unknown'>): string {
  return JSON.stringify({ v: 2, choice, ts: Date.now() });
}

/**
 * Inline <head> script: defines dataLayer/gtag, sets all signals to denied (wait_for_update gives a
 * stored choice time to apply) and replays a previously stored choice synchronously. It does not
 * load any Google script by itself.
 */
export function consentModeInitScript(): string {
  const defaults = JSON.stringify({ ...CONSENT_DEFAULTS, wait_for_update: 500 });
  const granted = JSON.stringify(consentSignalsFor('accepted'));
  return (
    `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}` +
    `gtag('consent','default',${defaults});` +
    `try{var c=JSON.parse(localStorage.getItem('${CONSENT_STORAGE_KEY}')||'null');` +
    `if(c&&c.v===2&&c.choice==='accepted'){gtag('consent','update',${granted});}}catch(e){}`
  );
}
