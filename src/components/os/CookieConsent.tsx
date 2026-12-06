'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ADSENSE_CLIENT, getAdSlots } from '@/config/ads';
import { useConsentStore } from '@/store/consentStore';
import { useAdsStore } from '@/store/adsStore';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';

const GA_ID = process.env.NEXT_PUBLIC_GA_ID || '';
const HAS_ANALYTICS = Boolean(GA_ID) && !GA_ID.startsWith('G-ALUCALC');

/** Mounts once: reads the stored choice so ads/analytics can react to it. */
export function ConsentBootstrap() {
  const hydrate = useConsentStore((s) => s.hydrate);
  const hydrateAds = useAdsStore((s) => s.hydrate);
  useEffect(() => {
    hydrate();
    hydrateAds();
  }, [hydrate, hydrateAds]);
  return null;
}

/**
 * CookieConsent — a real Accept / Reject choice (equal visual weight) for advertising and analytics.
 * It only appears when there is something to consent to: analytics is configured, or an ad client is
 * configured AND the current page can carry an ad. Engineering tools never ask.
 */
export const CookieConsent: React.FC = () => {
  const pathname = usePathname();
  const language = useI18nStore((s) => s.language);
  const { choice, hydrated, bannerForced, accept, reject } = useConsentStore();

  const pageHasAds = Boolean(ADSENSE_CLIENT) && getAdSlots(pathname).length > 0;
  const relevant = HAS_ANALYTICS || pageHasAds || bannerForced;
  const open = hydrated && relevant && (choice === 'unknown' || bannerForced);
  if (!open) return null;

  const btn =
    'flex-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] py-2 text-[12px] font-semibold text-[var(--ink)] ' +
    'hover:bg-[var(--bg-3)] cursor-pointer focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]';

  return (
    <div
      role="dialog"
      data-cookie-banner
      aria-label={t12(language, 'Cookies & ads', 'Çerezler ve reklamlar')}
      className="fixed bottom-20 right-4 z-[10001] max-w-sm sm:right-6 lg:bottom-6"
    >
      <div className="rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-4 text-xs">
        <h4 className="mb-1 text-xs font-semibold text-[var(--ink)]">
          {t12(language, 'Cookies & ads', 'Çerezler ve reklamlar')}
        </h4>
        <p className="mb-3 text-[12px] leading-normal text-[var(--alu-dim)]">
          {t12(
            language,
            'A few quiet Google ads appear on reading pages only, never inside the engineering tools. Ads and analytics load only if you accept.',
            'Birkaç sakin Google reklamı yalnızca okuma sayfalarında görünür, mühendislik araçlarının içinde asla. Reklamlar ve analitik yalnızca kabul ederseniz yüklenir.',
          )}{' '}
          <Link href="/privacy" className="underline text-[var(--ink)]">
            {t12(language, 'Privacy policy', 'Gizlilik politikası')}
          </Link>
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={reject} className={btn}>
            {t12(language, 'Reject', 'Reddet')}
          </button>
          <button type="button" onClick={accept} className={btn}>
            {t12(language, 'Accept', 'Kabul et')}
          </button>
        </div>
      </div>
    </div>
  );
};

export default CookieConsent;
