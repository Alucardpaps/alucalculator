/**
 * Laptop → real browser handoff. WebXR cannot draw another website inside an immersive session
 * (cross-origin pages cannot be rendered to a WebGL texture, and Quest hides 2D browser windows
 * while immersive VR / MR runs). So the laptop ends the session (all VR state stays in memory) and
 * leaves a pending URL; the studio page then shows a banner with "Open <site>" (a real tap in the 2D
 * browser, so the new tab is allowed) and "Return to VR". Pure + sessionStorage, no React.
 */

const KEY = 'alucad-xr-browser-handoff';
export const DEFAULT_BROWSER_URL = 'https://www.google.com';

/** Only http(s) URLs; a bare host gets https://. Returns null for anything else. */
export function normalizeBrowserUrl(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (!u.hostname.includes('.') && u.hostname !== 'localhost') return null;
    return u.href;
  } catch {
    return null;
  }
}

export function setPendingBrowserUrl(url: string) {
  try {
    sessionStorage.setItem(KEY, url);
  } catch {
    /* storage blocked: the banner cannot appear, nothing else breaks */
  }
}

export function takePendingBrowserUrl(): string | null {
  try {
    const v = sessionStorage.getItem(KEY);
    return v ? normalizeBrowserUrl(v) : null;
  } catch {
    return null;
  }
}

export function clearPendingBrowserUrl() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}
