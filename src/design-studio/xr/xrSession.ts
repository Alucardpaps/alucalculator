/**
 * WebXR session start and diagnostics, kept free of React / three.js so it can be tested with a
 * strict, activation-checking navigator.xr (src/tests/xrSession.test.ts).
 *
 * Browsers (Quest Browser included) only grant navigator.xr.requestSession() during a user
 * activation: the call must happen synchronously inside the click / tap handler. startXrSession()
 * therefore calls store.enterXR() before anything is awaited; @react-three/xr's enterXR in turn
 * calls requestSession() before its first await.
 */

export type XrSessionMode = 'immersive-vr' | 'immersive-ar';

/**
 * Exactly what the VR layer asks for (passed to the store as customSessionInit, so nothing else is
 * added). Only 'local-floor' is required (every headset with room-scale VR supports it); hand
 * tracking is optional. No anchors / plane / mesh detection / hit test / DOM overlay / layers:
 * those can add permission prompts or be refused on some browsers.
 */
export const XR_SESSION_INIT: { requiredFeatures: string[]; optionalFeatures: string[] } = {
  requiredFeatures: ['local-floor'],
  optionalFeatures: ['hand-tracking'],
};

interface EnterCapable {
  enterXR: (mode: XrSessionMode) => Promise<unknown>;
}

/**
 * Starts the session. MUST be called synchronously from the click handler (no await before it):
 * the returned promise is created inside the gesture.
 */
export function startXrSession(store: EnterCapable, mode: XrSessionMode): Promise<XRSession> {
  let p: Promise<unknown>;
  try {
    p = store.enterXR(mode);
  } catch (e) {
    return Promise.reject(e);
  }
  return p.then((s) => {
    if (!s) throw new Error('The browser returned no XR session.');
    return s as XRSession;
  });
}

/** "NotAllowedError: …" — the error's name and message, readable to the owner over the phone. */
export function describeXrError(e: unknown): string {
  if (e && typeof e === 'object') {
    const err = e as { name?: unknown; message?: unknown };
    const name = typeof err.name === 'string' && err.name ? err.name : 'Error';
    const message = typeof err.message === 'string' ? err.message : String(e);
    return message ? `${name}: ${message}` : name;
  }
  return String(e);
}

export interface XrDiagnostics {
  userAgent: string;
  secureContext: boolean;
  hasNavigatorXr: boolean;
  immersiveVr: string;
  immersiveAr: string;
  requested: typeof XR_SESSION_INIT;
  lastError: string;
  url: string;
}

async function probe(mode: string): Promise<string> {
  const xr = (typeof navigator !== 'undefined' ? (navigator as Navigator & { xr?: { isSessionSupported?: (m: string) => Promise<boolean> } }).xr : undefined);
  if (!xr?.isSessionSupported) return 'no navigator.xr';
  try {
    return String(await xr.isSessionSupported(mode));
  } catch (e) {
    return describeXrError(e);
  }
}

/** Facts the owner can copy and send: no personal data beyond the user agent and page URL. */
export async function collectXrDiagnostics(lastError: string): Promise<XrDiagnostics> {
  const hasXr = typeof navigator !== 'undefined' && !!(navigator as Navigator & { xr?: unknown }).xr;
  return {
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    secureContext: typeof window !== 'undefined' ? window.isSecureContext : false,
    hasNavigatorXr: hasXr,
    immersiveVr: await probe('immersive-vr'),
    immersiveAr: await probe('immersive-ar'),
    requested: XR_SESSION_INIT,
    lastError: lastError || '—',
    url: typeof location !== 'undefined' ? location.origin + location.pathname : '',
  };
}

export function formatXrDiagnostics(d: XrDiagnostics): string {
  return [
    'AluCAD VR diagnostics',
    `URL: ${d.url}`,
    `User agent: ${d.userAgent}`,
    `Secure context: ${d.secureContext}`,
    `navigator.xr: ${d.hasNavigatorXr}`,
    `immersive-vr supported: ${d.immersiveVr}`,
    `immersive-ar supported: ${d.immersiveAr}`,
    `Required features: ${d.requested.requiredFeatures.join(', ')}`,
    `Optional features: ${d.requested.optionalFeatures.join(', ')}`,
    `Last error: ${d.lastError}`,
  ].join('\n');
}
