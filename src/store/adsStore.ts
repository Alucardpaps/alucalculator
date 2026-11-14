'use client';

import { create } from 'zustand';

const KEY = 'alucalc-ads-focus';

function read(): boolean {
  try {
    return sessionStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

interface AdsState {
  /** "Hide ads / focus mode": hides ads for the current browser session only (sessionStorage). */
  focusMode: boolean;
  hydrate: () => void;
  setFocusMode: (on: boolean) => void;
}

export const useAdsStore = create<AdsState>((set) => ({
  focusMode: false,
  hydrate: () => set({ focusMode: read() }),
  setFocusMode: (on) => {
    try {
      if (on) sessionStorage.setItem(KEY, '1');
      else sessionStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
    set({ focusMode: on });
  },
}));
