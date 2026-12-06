'use client';

import { create } from 'zustand';
import {
  CONSENT_STORAGE_KEY,
  consentSignalsFor,
  parseStoredConsent,
  serializeConsent,
  type ConsentChoice,
} from '@/lib/ads/consent';

interface ConsentState {
  choice: ConsentChoice;
  /** True once localStorage has been read on the client (avoids a server/client mismatch flash). */
  hydrated: boolean;
  /** Forces the banner open again (e.g. "change my choice"). */
  bannerForced: boolean;
  hydrate: () => void;
  accept: () => void;
  reject: () => void;
  reopen: () => void;
}

function pushConsentUpdate(choice: ConsentChoice) {
  try {
    const w = window as unknown as { gtag?: (...a: unknown[]) => void };
    w.gtag?.('consent', 'update', consentSignalsFor(choice));
  } catch {
    /* ignore */
  }
}

function persist(choice: 'accepted' | 'rejected') {
  try {
    localStorage.setItem(CONSENT_STORAGE_KEY, serializeConsent(choice));
  } catch {
    /* storage unavailable: the choice then lasts for this page view only */
  }
}

export const useConsentStore = create<ConsentState>((set) => ({
  choice: 'unknown',
  hydrated: false,
  bannerForced: false,
  hydrate: () => {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(CONSENT_STORAGE_KEY);
    } catch {
      /* ignore */
    }
    set({ choice: parseStoredConsent(raw), hydrated: true });
  },
  accept: () => {
    persist('accepted');
    pushConsentUpdate('accepted');
    set({ choice: 'accepted', bannerForced: false, hydrated: true });
  },
  reject: () => {
    persist('rejected');
    pushConsentUpdate('rejected');
    set({ choice: 'rejected', bannerForced: false, hydrated: true });
  },
  reopen: () => set({ bannerForced: true }),
}));
