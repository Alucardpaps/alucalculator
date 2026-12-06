'use client';

import React from 'react';
import Script from 'next/script';
import { useConsentStore } from '@/store/consentStore';

/**
 * GoogleAnalytics — GA4 with Consent Mode v2. The consent defaults (all denied) are set by the inline
 * head script (see ConsentModeInit); gtag.js is only loaded after the visitor accepted. Rejecting or
 * not choosing loads nothing. Only renders when a valid GA measurement ID is provided.
 */
export const GoogleAnalytics = ({ gaId }: { gaId: string }) => {
  const choice = useConsentStore((s) => s.choice);
  if (!gaId || gaId.startsWith('G-ALUCALC')) return null;
  if (choice !== 'accepted') return null;

  return (
    <>
      <Script async src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`} strategy="afterInteractive" />
      <Script id="google-analytics" strategy="afterInteractive">
        {`
          gtag('js', new Date());
          gtag('config', '${gaId}', { anonymize_ip: true });
        `}
      </Script>
    </>
  );
};
