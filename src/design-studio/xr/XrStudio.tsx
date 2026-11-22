'use client';

/**
 * Immersive VR / passthrough MR session for the 3D studio (Meta Quest Browser / any WebXR device).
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
import { useDevicesStore, type ScreenId } from './xrDevicesStore';
import { WALK_SCALE, type ModelTransform } from './xrMath';
import { useXrSettings } from './xrSettingsStore';
import { pickRefreshRate } from './xrSettings';
import { SettingsPanel } from './XrSettingsPanel';
import { PartEditorPanel } from './XrPartEditor';
import { GuidedTour, HelpPanel } from './XrHelp';
import { requestScreenshot, vrSaveProject } from './xrProject';
import { unlockAudio } from './xrAudio';
import { XR_SESSION_INIT, collectXrDiagnostics, describeXrError, formatXrDiagnostics, startXrSession } from './xrSession';

type SessionMode = 'immersive-vr' | 'immersive-ar';

/** Desktop-side media pickers (the file dialog may not open inside the headset). */
function MediaPickers({ language }: { language: string }) {
  const screens = useDevicesStore((s) => s.screens);
  const [urls, setUrls] = useState<Record<ScreenId, string>>({ tv: '', laptop: '' });
  const rows: [ScreenId, string][] = [['tv', t12(language, 'TV')]];
  return (
    <div className="space-y-2 border-t border-[var(--line)] pt-3">
      <p className="text-xs text-[var(--muted)]">
        {t12(language, 'Optional: a video for the TV in the room — your own file, or a direct https video link that allows embedding (CORS). YouTube and other streaming sites cannot be shown in VR.')}
      </p>
      {rows.map(([id, label]) => (
        <div key={id} className="flex flex-wrap items-center gap-2 text-xs">
          <span className="w-16 font-semibold">{label}</span>
          <label className="px-2 py-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] cursor-pointer focus-within:[box-shadow:var(--focus-ring)]">
            {t12(language, 'Video file…')}
            <input
              type="file"
              accept="video/*"
              data-testid={`xr-file-${id}`}
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) useDevicesStore.getState().setScreenFile(id, file);
              }}
            />
          </label>
          <input
            type="url"
            inputMode="url"
            placeholder="https://…/video.mp4"
            value={urls[id]}
            onChange={(e) => setUrls((u) => ({ ...u, [id]: e.target.value }))}
            className="flex-1 min-w-[10rem] px-2 py-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)] font-mono focus-visible:[box-shadow:var(--focus-ring)]"
          />
          <button
            type="button"
            disabled={!urls[id].trim()}
            onClick={() => useDevicesStore.getState().setScreenUrl(id, urls[id])}
            className="px-2 py-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] disabled:opacity-50 focus-visible:[box-shadow:var(--focus-ring)]"
          >
            {t12(language, 'Use link')}
          </button>
          <span className="w-full text-[var(--muted)] font-mono truncate">
            {screens[id].message ? t12(language, screens[id].message!) : screens[id].label || '—'}
          </span>
        </div>
      ))}
    </div>
  );
}

type Phase = 'loading' | 'ready' | 'entering' | 'in-session';

/** Refresh rate from the comfort settings (72 = steady default, 90 when available, or highest). */
const pickFrameRate = (rates: ArrayLike<number>): number | false => pickRefreshRate(rates, useXrSettings.getState().refresh);
/** Render scale from the settings, capped by the headset's maximum (applied when a session starts). */
const pickFrameBufferScaling = (max: number): number => Math.min(max, useXrSettings.getState().renderScale);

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

/** Copies UA, VR/AR support, requested features and the last error, for support over the phone. */
function DiagnosticsButton({ language, error }: { language: string; error: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'shown'>('idle');
  const [text, setText] = useState('');
  const run = async () => {
    const t = formatXrDiagnostics(await collectXrDiagnostics(error));
    setText(t);
    try {
      await navigator.clipboard.writeText(t);
      setState('copied');
    } catch {
      setState('shown'); // clipboard blocked: show the text to copy by hand
    }
  };
  return (
    <div className="space-y-1">
      <button
        type="button"
        data-testid="xr-copy-diagnostics"
        onClick={() => void run()}
        className="px-2 py-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] text-xs focus-visible:[box-shadow:var(--focus-ring)]"
      >
        {state === 'copied' ? t12(language, 'Copied') : t12(language, 'Copy diagnostics')}
      </button>
      {state !== 'idle' && (
        <pre data-testid="xr-diagnostics" className="max-h-32 overflow-auto whitespace-pre-wrap rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2 text-[10px] text-[var(--muted)] select-all">
          {text}
        </pre>
      )}
    </div>
  );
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
  const [msaa] = useState(() => useXrSettings.getState().msaa);
  const [error, setError] = useState('');
  const stats = useXrUiStore((s) => s.stats);
  const deviceRef = useRef<unknown>(null);
  const [arSupported, setArSupported] = useState(false);
  const [xrMode, setXrMode] = useState<SessionMode>('immersive-vr');
  /** true while a VR↔MR switch ends one session and starts the other (do not close the layer). */
  const switching = useRef(false);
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
        frameBufferScaling: pickFrameBufferScaling,
        // only the features VR mode uses (no room scanning / anchors prompts on Quest)
        handTracking: true,
        // exact features requested (see xrSession.ts): only local-floor required
        customSessionInit: XR_SESSION_INIT as XRSessionInit,
        anchors: false,
        planeDetection: false,
        meshDetection: false,
        hitTest: false,
        domOverlay: false,
        layers: false,
        foveation: useXrSettings.getState().foveation, // live changes: QualityManager
        offerSession: false,
        enterGrantedSession: false,
      }),
    [emulate],
  );

  const originRef = useRef<THREE.Group | null>(null);
  const sceneRef = useRef<THREE.Group | null>(null);
  const xformRef = useRef<ModelTransform>({ scale: WALK_SCALE, position: [0, 0, 0] });
  const partMeshes = useMemo(() => new Map<string, THREE.Mesh>(), []);
  const enter = useCallback(
    async (mode: SessionMode) => {
      // requestSession must run inside the click (user activation): start it BEFORE any await
      const pending =
        emulate && !deviceRef.current
          ? installDevEmulator().then((d) => {
              deviceRef.current = d;
              return startXrSession(store, mode);
            })
          : startXrSession(store, mode);
      unlockAudio(); // same tap: lets the radio / TV use Web Audio later
      setError('');
      setPhase('entering');
      try {
        await pending;
        setXrMode(mode);
      } catch (err) {
        switching.current = false;
        setPhase('ready');
        setError(describeXrError(err));
      }
    },
    [store, emulate],
  );

  const switchMode = useCallback(
    (mode: SessionMode) => {
      const session = store.getState().session;
      if (!session) {
        void enter(mode);
        return;
      }
      switching.current = true;
      // a session's mode is fixed: end it, then request the other one. If the browser wants a fresh
      // user gesture for the new session, the card offers the buttons (state is kept meanwhile).
      session
        .end()
        .catch(() => {})
        .then(() => enter(mode));
    },
    [store, enter],
  );

  const ctx = useMemo<XrSceneRefs>(
    () => ({ store, originRef, sceneRef, xformRef, partMeshes, language, emulated: emulate, arSupported, switchMode }),
    [store, partMeshes, language, emulate, arSupported, switchMode],
  );

  // session lifecycle: ending the session (headset button, Exit VR) closes the VR layer
  useEffect(
    () =>
      store.subscribe((s, prev) => {
        if (s.session && !prev.session) {
          // view-only states never carry over from an earlier visit (an old explode factor scattered the parts)
          if (!switching.current) {
            const ui = useXrUiStore.getState();
            ui.setExplode(0);
            ui.setSection('off');
            ui.setTableZoom(1);
          }
          switching.current = false;
          setFeedbackSession(s.session);
          setPhase('in-session');
        }
        if (!s.session && prev.session) {
          setFeedbackSession(undefined);
          if (switching.current) setPhase('entering');
          else onExitRef.current();
        }
      }),
    [store],
  );
  useEffect(() => {
    // dev-only handle for the emulator checks (localhost + ?xr-emulate=1)
    const w = window as unknown as { __alucadXr?: unknown };
    if (emulate) w.__alucadXr = { store, ui: useXrUiStore, design: useDesignStore, devices: useDevicesStore, settings: useXrSettings, project: { requestScreenshot, vrSaveProject }, partMeshes, getDevice: () => deviceRef.current };
    return () => {
      if (emulate) delete w.__alucadXr;
      (deviceRef.current as { uninstallRuntime?: () => void } | null)?.uninstallRuntime?.();
      void store.getState().session?.end().catch(() => {});
      store.destroy();
    };
  }, [store, emulate, partMeshes]);

  // mixed reality is offered only where the device reports immersive-ar (Quest 3 / Pro)
  useEffect(() => {
    let alive = true;
    (async () => {
      if (emulate && !deviceRef.current) deviceRef.current = await installDevEmulator();
      const xr = (navigator as Navigator & { xr?: { isSessionSupported?: (m: string) => Promise<boolean> } }).xr;
      const ok = await xr?.isSessionSupported?.('immersive-ar').catch(() => false);
      if (alive) setArSupported(!!ok);
    })();
    return () => {
      alive = false;
    };
  }, [emulate]);

  // no auto-enter: the card lets the user pick VR or MR (and media) with a real click
  const onReady = useCallback(() => setPhase('ready'), []);

  const inSession = phase === 'in-session';
  const ui = (
    <div className="fixed inset-0 z-[200] bg-[var(--bg-0)] text-[var(--ink)]" role="dialog" aria-modal="true" aria-label={t12(language, 'VR')}>
      <Canvas
        className="absolute inset-0"
        frameloop={inSession ? 'always' : 'demand'}
        dpr={1}
        shadows={false}
        camera={{ position: [0, 1.6, 2], fov: 70, near: 0.02, far: 300 }}
        // MSAA is a WebGL context attribute: read once when the VR layer opens, so a change applies on the next entry
        gl={{ antialias: msaa, powerPreference: 'high-performance', alpha: false }}
      >
        <XrSceneContext.Provider value={ctx}>
          <XR store={store}>
            <XrWorld />
            <AiPanel />
            <SettingsPanel />
            <PartEditorPanel />
            <HelpPanel />
            <GuidedTour />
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
              {phase === 'loading' || phase === 'entering' ? t12(language, 'Loading VR…') : t12(language, 'Choose full VR or mixed reality (passthrough).')}
            </p>
            {error && (
              <p className="text-xs font-mono text-[var(--bad)]" role="alert">
                {t12f(language, 'Could not start VR: {msg}', undefined, { msg: error })}
              </p>
            )}
            {error && <p className="text-xs text-[var(--ink)]">{t12(language, 'Tap Enter VR or Enter MR to try again. Your work is kept.')}</p>}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void enter('immersive-vr')}
                disabled={phase !== 'ready'}
                className="px-3 py-1.5 rounded-[var(--radius-s)] bg-[var(--cyan)] text-[var(--accent-ink)] font-semibold text-sm disabled:opacity-50 focus-visible:[box-shadow:var(--focus-ring)]"
              >
                {t12(language, 'Enter VR')}
              </button>
              {arSupported && (
                <button
                  type="button"
                  onClick={() => void enter('immersive-ar')}
                  disabled={phase !== 'ready'}
                  className="px-3 py-1.5 rounded-[var(--radius-s)] border border-[var(--cyan)] bg-[var(--bg-2)] font-semibold text-sm disabled:opacity-50 focus-visible:[box-shadow:var(--focus-ring)]"
                >
                  {t12(language, 'Enter MR')}
                </button>
              )}
              <button
                type="button"
                onClick={() => onExitRef.current()}
                className="px-3 py-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] text-sm focus-visible:[box-shadow:var(--focus-ring)]"
              >
                {t12(language, 'Close')}
              </button>
            </div>
            <DiagnosticsButton language={language} error={error} />
            <MediaPickers language={language} />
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
          <span className="font-mono text-[var(--muted)]">{xrMode === 'immersive-ar' ? 'MR' : 'VR'}</span>
        </div>
      )}
    </div>
  );
  return createPortal(ui, document.body);
}
