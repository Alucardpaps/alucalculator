'use client';

/**
 * Immersive VR session for the 3D studio (Meta Quest Browser / any WebXR immersive-vr device).
 * Loaded only when the VR button is pressed (see VrEntryButton): this module pulls in
 * @react-three/xr and must never be imported statically from the studio.
 *
 * The studio document is NOT copied: XrWorld renders useDesignStore parts and every edit goes
 * through the store actions (pushHistory / updateSelectedTransform / addPart / deleteSelected /
 * undo / redo), so undo, redo and auto-save behave exactly as on the desktop.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import { XR, createXRStore } from '@react-three/xr';
import { useI18nStore } from '@/store/i18nStore';
import { useDesignStore } from '@/design-studio/designStore';
import { t12, t12f } from '@/locales/t12';
import { XrSceneContext, type XrSceneRefs } from './xrContext';
import { XrWorld } from './XrScene';
import { AiPanel } from './XrMenu';
import { LeftController, RightController } from './XrControllers';
import { LeftHand, RightHand } from './XrHands';
import { setFeedbackSession } from './xrFeedback';
import { useXrUiStore } from './xrUiStore';
import { WALK_SCALE, type ModelTransform } from './xrMath';

type Phase = 'loading' | 'ready' | 'entering' | 'in-session';

/** Quest runs 72 Hz by default; prefer it for a steady frame time, else the lowest rate ≥ 72. */
function pickFrameRate(rates: ArrayLike<number>): number | false {
  const list = Array.from(rates).sort((a, b) => a - b);
  if (list.includes(72)) return 72;
  return list.find((r) => r >= 72) ?? false;
}

/**
 * Dev emulator only (localhost + ?xr-emulate=1): an emulated Meta Quest 3 from IWER, driven from
 * code / the console via window.__alucadXr.device. IWER is used directly instead of the store's
 * `emulate` option because that one also mounts IWER DevUI, which bundles its own three.js 0.165
 * and throws on r185 materials every frame. forceInstall: desktop Chromium exposes a native
 * navigator.xr even without a headset ("No XR hardware found"), which IWER would otherwise keep.
 */
async function installDevEmulator(): Promise<unknown> {
  const { XRDevice, metaQuest3 } = await import('iwer');
  const device = new XRDevice(metaQuest3, { stereoEnabled: false });
  device.installRuntime({ forceInstall: true });
  return device;
}

/** Fires after <XR> has connected the store to the renderer (its effect runs after children's). */
function ReadySignal({ onReady }: { onReady: () => void }) {
  useEffect(() => {
    const id = requestAnimationFrame(() => onReady());
    return () => cancelAnimationFrame(id);
  }, [onReady]);
  return null;
}

export default function XrStudio({ emulate, onExit }: { emulate: boolean; onExit: () => void }) {
  const language = useI18nStore((s) => s.language);
  const [phase, setPhase] = useState<Phase>('loading');
  const [error, setError] = useState('');
  const stats = useXrUiStore((s) => s.stats);
  const deviceRef = useRef<unknown>(null);
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;

  const store = useMemo(
    () =>
      createXRStore({
        emulate: false,
        // local gamepad layouts (public/xr-profiles) instead of the CDN default; no controller / hand models
        baseAssetPath: typeof window !== 'undefined' ? new URL('/xr-profiles/', window.location.origin).href : undefined,
        controller: { left: LeftController, right: RightController },
        // hand tracking (Quest 3): requested by default (handTracking: true); hands and controllers switch live
        hand: { left: LeftHand, right: RightHand },
        frameRate: pickFrameRate,
        // only the features VR mode uses (no room scanning / anchors prompts on Quest)
        handTracking: true,
        anchors: false,
        planeDetection: false,
        meshDetection: false,
        hitTest: false,
        domOverlay: false,
        layers: false,
        foveation: 1,
        offerSession: false,
        enterGrantedSession: false,
      }),
    [emulate],
  );

  const originRef = useRef<THREE.Group | null>(null);
  const sceneRef = useRef<THREE.Group | null>(null);
  const xformRef = useRef<ModelTransform>({ scale: WALK_SCALE, position: [0, 0, 0] });
  const partMeshes = useMemo(() => new Map<string, THREE.Mesh>(), []);
  const ctx = useMemo<XrSceneRefs>(
    () => ({ store, originRef, sceneRef, xformRef, partMeshes, language, emulated: emulate }),
    [store, partMeshes, language, emulate],
  );

  // session lifecycle: ending the session (headset button, Exit VR) closes the VR layer
  useEffect(
    () =>
      store.subscribe((s, prev) => {
        if (s.session && !prev.session) {
          setFeedbackSession(s.session);
          setPhase('in-session');
        }
        if (!s.session && prev.session) {
          setFeedbackSession(undefined);
          onExitRef.current();
        }
      }),
    [store],
  );
  useEffect(() => {
    // dev-only handle for the emulator checks (localhost + ?xr-emulate=1)
    const w = window as unknown as { __alucadXr?: unknown };
    if (emulate) w.__alucadXr = { store, ui: useXrUiStore, design: useDesignStore, partMeshes, getDevice: () => deviceRef.current };
    return () => {
      if (emulate) delete w.__alucadXr;
      (deviceRef.current as { uninstallRuntime?: () => void } | null)?.uninstallRuntime?.();
      void store.getState().session?.end().catch(() => {});
      store.destroy();
    };
  }, [store, emulate, partMeshes]);

  const enter = useCallback(async () => {
    setError('');
    setPhase('entering');
    try {
      if (emulate && !deviceRef.current) deviceRef.current = await installDevEmulator();
      const session = await store.enterVR();
      if (!session) throw new Error('no session');
    } catch (err) {
      setPhase('ready');
      setError((err as Error)?.message || String(err));
    }
  }, [store, emulate]);

  // try to enter right away (the button press is usually still a valid user activation);
  // if the browser refuses, the "Enter VR" button below starts it with a fresh click
  const onReady = useCallback(() => {
    setPhase('ready');
    void enter();
  }, [enter]);

  const inSession = phase === 'in-session';
  const ui = (
    <div className="fixed inset-0 z-[200] bg-[var(--bg-0)] text-[var(--ink)]" role="dialog" aria-modal="true" aria-label={t12(language, 'VR')}>
      <Canvas
        className="absolute inset-0"
        frameloop={inSession ? 'always' : 'demand'}
        dpr={1}
        shadows={false}
        camera={{ position: [0, 1.6, 2], fov: 70, near: 0.02, far: 300 }}
        gl={{ antialias: true, powerPreference: 'high-performance', alpha: false }}
      >
        <XrSceneContext.Provider value={ctx}>
          <XR store={store}>
            <XrWorld />
            <AiPanel />
            <ReadySignal onReady={onReady} />
          </XR>
        </XrSceneContext.Provider>
      </Canvas>

      {!inSession && (
        <div className="absolute inset-0 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-5 space-y-3">
            <h2 className="text-base font-semibold">AluCAD VR</h2>
            {emulate && <p className="text-xs font-mono text-[var(--warn)]">{t12(language, 'WebXR emulator (development only)')}</p>}
            <p className="text-sm text-[var(--muted)]">
              {phase === 'loading' || phase === 'entering' ? t12(language, 'Loading VR…') : t12(language, 'Press Enter VR to start the session.')}
            </p>
            {error && (
              <p className="text-xs font-mono text-[var(--bad)]" role="alert">
                {t12f(language, 'Could not start VR: {msg}', undefined, { msg: error })}
              </p>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void enter()}
                disabled={phase !== 'ready'}
                className="px-3 py-1.5 rounded-[var(--radius-s)] bg-[var(--cyan)] text-[var(--accent-ink)] font-semibold text-sm disabled:opacity-50 focus-visible:[box-shadow:var(--focus-ring)]"
              >
                {t12(language, 'Enter VR')}
              </button>
              <button
                type="button"
                onClick={() => onExitRef.current()}
                className="px-3 py-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] text-sm focus-visible:[box-shadow:var(--focus-ring)]"
              >
                {t12(language, 'Close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {inSession && (
        <div className="absolute top-3 left-3 z-10 flex items-center gap-2 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] px-3 py-1.5 text-xs">
          <span className="text-[var(--muted)]">{t12(language, 'VR session is running in the headset. Take it off or press Exit VR to return.')}</span>
          <span data-testid="xr-stats" className="font-mono tabular-nums text-[var(--ink)]">
            {t12(language, 'Draw calls')} {stats.calls} · {t12(language, 'Triangles')} {stats.triangles} · {stats.fps} fps
          </span>
          <button
            type="button"
            onClick={() => void store.getState().session?.end()}
            className="px-2 py-1 rounded-[var(--radius-s)] bg-[var(--cyan)] text-[var(--accent-ink)] font-semibold focus-visible:[box-shadow:var(--focus-ring)]"
          >
            {t12(language, 'Exit VR')}
          </button>
        </div>
      )}
    </div>
  );
  return createPortal(ui, document.body);
}
