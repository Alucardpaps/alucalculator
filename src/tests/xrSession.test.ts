import { afterEach, describe, expect, it } from 'vitest';
// the same core store @react-three/xr's createXRStore wraps (no DOM / canvas needed)
import { createXRStore } from '@pmndrs/xr/internals';
import { XR_SESSION_INIT, describeXrError, formatXrDiagnostics, startXrSession } from '@/design-studio/xr/xrSession';

/**
 * A strict navigator.xr like Quest Browser's: requestSession() is refused with NotAllowedError unless
 * it is called while a user activation is active (i.e. synchronously inside the click handler).
 */
let activation = false;
let lastInit: unknown = null;
let calls = 0;

function notAllowed() {
  const e = new Error('The requested session requires user activation.');
  e.name = 'NotAllowedError';
  return e;
}

function fakeSession() {
  return {
    supportedFrameRates: undefined,
    inputSources: [],
    enabledFeatures: ['local-floor'],
    addEventListener() {},
    removeEventListener() {},
    end: async () => {},
  };
}

function installStrictXr() {
  const xr = {
    isSessionSupported: async () => true,
    addEventListener() {},
    removeEventListener() {},
    requestSession: (_mode: string, init: unknown) => {
      calls++;
      lastInit = init;
      return activation ? Promise.resolve(fakeSession()) : Promise.reject(notAllowed());
    },
  };
  Object.defineProperty(globalThis, 'navigator', { value: { xr, userAgent: 'test' }, configurable: true, writable: true });
  (globalThis as unknown as { XRWebGLLayer: unknown }).XRWebGLLayer = { getNativeFramebufferScaleFactor: () => 1 };
}

/** Minimal stand-in for three's WebXRManager (only what the store touches on entry). */
function fakeManager() {
  return {
    addEventListener() {},
    removeEventListener() {},
    setFramebufferScaleFactor() {},
    setReferenceSpaceType() {},
    setFoveation() {},
    setSession: async () => {},
    getSession: () => null,
  };
}

function makeStore() {
  const store = createXRStore({
    emulate: false,
    offerSession: false,
    enterGrantedSession: false,
    customSessionInit: XR_SESSION_INIT as XRSessionInit,
    frameRate: false,
  });
  store.setWebXRManager(fakeManager() as never);
  return store;
}

/** Simulates a click: activation is true only during the synchronous handler. */
function click(handler: () => void) {
  activation = true;
  try {
    handler();
  } finally {
    activation = false;
  }
}

afterEach(() => {
  calls = 0;
  lastInit = null;
});

describe('VR entry keeps the user activation', () => {
  it('startXrSession requests the session inside the click', async () => {
    installStrictXr();
    const store = makeStore();
    let p: Promise<unknown> | null = null;
    click(() => {
      p = startXrSession(store, 'immersive-vr');
    });
    await expect(p).resolves.toBeTruthy();
    expect(calls).toBe(1);
    // exactly the features we declare: only local-floor required
    expect(lastInit).toEqual(XR_SESSION_INIT);
    store.destroy();
  });

  it('a handler that awaits before requesting is refused (control case)', async () => {
    installStrictXr();
    const store = makeStore();
    let p: Promise<unknown> | null = null;
    click(() => {
      p = (async () => {
        await Promise.resolve(); // e.g. awaiting a chunk import first
        return startXrSession(store, 'immersive-vr');
      })();
    });
    await expect(p).rejects.toThrow(/user activation/);
    store.destroy();
  });

  it('reports errors as name + message and formats diagnostics', () => {
    expect(describeXrError(notAllowed())).toBe('NotAllowedError: The requested session requires user activation.');
    expect(describeXrError('plain')).toBe('plain');
    const text = formatXrDiagnostics({
      userAgent: 'UA',
      secureContext: true,
      hasNavigatorXr: true,
      immersiveVr: 'true',
      immersiveAr: 'false',
      requested: XR_SESSION_INIT,
      lastError: 'NotAllowedError: x',
      url: 'https://example.test/design-studio/',
    });
    expect(text).toContain('Required features: local-floor');
    expect(text).toContain('Last error: NotAllowedError: x');
  });
});
