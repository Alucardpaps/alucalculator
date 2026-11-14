/**
 * Loads the AdSense script exactly once, async, and only when an ad slot asks for it
 * (i.e. an allowed route, consent given, slot about to scroll into view).
 */

declare global {
  interface Window {
    adsbygoogle?: unknown[];
  }
}

let pending: Promise<void> | null = null;

export function loadAdSense(clientId: string): Promise<void> {
  if (typeof document === 'undefined' || !clientId) return Promise.reject(new Error('adsense: no client'));
  if (pending) return pending;
  pending = new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(clientId)}`;
    s.dataset.alucalcAds = '1';
    s.onload = () => resolve();
    s.onerror = () => {
      pending = null; // allow a later retry (e.g. content blocker toggled)
      s.remove();
      reject(new Error('adsense: script blocked or failed'));
    };
    document.head.appendChild(s);
  });
  return pending;
}

/** Asks AdSense to fill the next unfilled `<ins class="adsbygoogle">`. */
export function requestAdFill(): void {
  try {
    (window.adsbygoogle = window.adsbygoogle || []).push({});
  } catch {
    /* ignore: a failed push just leaves the slot unfilled and it collapses */
  }
}
