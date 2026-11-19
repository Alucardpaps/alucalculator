'use client';

/**
 * "VR" button for the 3D studio. Always visible so the feature can be found:
 * - an immersive VR device is reported (navigator.xr.isSessionSupported('immersive-vr')) → enters VR;
 * - otherwise → a small help popover (Quest Browser, adb reverse for localhost, PC VR, dev emulator).
 * The VR layer (XrStudio + @react-three/xr) is imported only when VR is actually started.
 */

import { useEffect, useRef, useState, type ComponentType } from 'react';
import { Glasses, X } from 'lucide-react';
import { useI18nStore } from '@/store/i18nStore';
import { t12, t12f } from '@/locales/t12';
import { isImmersiveVrSupported, isXrEmulatorRequested } from './xrCapability';
import { describeXrError } from './xrSession';
import { clearPendingBrowserUrl, hostOf, takePendingBrowserUrl } from './xrBrowserHandoff';

type XrStudioComponent = ComponentType<{ emulate: boolean; onExit: () => void }>;

/**
 * The XR chunk is fetched in the background as soon as a headset is detected, so the button tap
 * does not wait on the network (and the card appears at once).
 */
let studioPromise: Promise<XrStudioComponent> | null = null;
let studioLoaded: XrStudioComponent | null = null;
function loadXrStudio(): Promise<XrStudioComponent> {
  studioPromise ??= import(/* webpackChunkName: "alucad-xr" */ './XrStudio').then(
    (m) => (studioLoaded = m.default),
    (e) => {
      studioPromise = null; // allow a retry
      throw e;
    },
  );
  return studioPromise;
}

function isLocalHost(): boolean {
  if (typeof window === 'undefined') return false;
  const h = window.location.hostname;
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.localhost');
}

/** Help shown when this browser has no immersive VR device. Plain DOM, theme tokens only. */
const POPOVER_W = 300;
const GUTTER = 12;

function VrHelpPopover({ language, anchor, onClose }: { language: string; anchor: DOMRect; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  // fixed + clamped to the viewport: the HUD wraps on narrow screens, so the button is not always at the right edge
  const vw = typeof window === 'undefined' ? 1024 : window.innerWidth;
  const vh = typeof window === 'undefined' ? 768 : window.innerHeight;
  const width = Math.min(POPOVER_W, vw - 2 * GUTTER);
  const left = Math.max(GUTTER, Math.min(anchor.right - width, vw - width - GUTTER));
  const bottom = Math.max(GUTTER, vh - anchor.top + 8);
  const [copied, setCopied] = useState(false);
  const url = typeof window === 'undefined' ? '' : window.location.href.split('#')[0];
  const local = isLocalHost();
  const port = typeof window === 'undefined' ? '3000' : window.location.port || (window.location.protocol === 'https:' ? '443' : '80');
  const adb = `adb reverse tcp:${port} tcp:${port}`;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const onDown = (e: PointerEvent) => {
      const el = ref.current;
      const target = e.target as Node | null;
      if (!el || !target || el.contains(target)) return;
      if ((target as Element).closest?.('[data-testid="vr-entry-button"]')) return; // the button toggles itself
      onClose();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [onClose]);

  const copy = () => {
    void navigator.clipboard?.writeText(url).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  };

  const tryEmulator = () => {
    const u = new URL(window.location.href);
    u.searchParams.set('xr-emulate', '1');
    window.location.assign(u.toString());
  };

  const code = 'block w-full min-w-0 truncate rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 font-mono text-[10px] text-[var(--ink)] select-all';

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={t12(language, 'VR needs a headset')}
      data-testid="vr-help-popover"
      style={{ left, bottom, width, maxHeight: `calc(100vh - ${bottom + GUTTER}px)` }}
      className="fixed z-50 overflow-y-auto rounded-[var(--radius-l)] border border-[var(--line)] bg-[var(--bg-1)] p-3 text-[11px] leading-snug text-[var(--ink)] shadow-lg"
    >
      <div className="mb-1.5 flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-[12px]">
          <Glasses size={14} className="text-[var(--cyan)]" aria-hidden="true" />
          {t12(language, 'VR needs a headset')}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t12(language, 'Close')}
          className="rounded p-0.5 text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer focus-visible:[box-shadow:var(--focus-ring)]"
        >
          <X size={13} aria-hidden="true" />
        </button>
      </div>
      <p className="mb-2 text-[var(--muted)]">{t12(language, 'No VR headset was found in this browser.')}</p>

      <p className="mb-1 font-semibold">{t12(language, 'Meta Quest: open this page in Quest Browser')}</p>
      <div className="mb-2 flex items-center gap-1">
        <code className={code} data-testid="vr-help-url">{url}</code>
        <button
          type="button"
          onClick={copy}
          className="shrink-0 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 text-[10px] cursor-pointer hover:border-[var(--cyan)] focus-visible:[box-shadow:var(--focus-ring)]"
        >
          {copied ? t12(language, 'Copied') : t12(language, 'Copy link')}
        </button>
      </div>

      {local && (
        <>
          <p className="mb-1 text-[var(--muted)]">
            {t12(language, 'This is a local address. Connect the Quest by USB (developer mode) and run this on the PC first, so Quest Browser can reach it:')}
          </p>
          <code className={`${code} mb-2`} data-testid="vr-help-adb">{adb}</code>
        </>
      )}

      <p className="mb-2">
        <span className="font-semibold">{t12(language, 'PC VR:')}</span>{' '}
        {t12(language, 'Quest Link or Air Link with Chrome on the PC also works.')}
      </p>

      {local && (
        <button
          type="button"
          data-testid="vr-help-emulator"
          onClick={tryEmulator}
          className="w-full rounded-[var(--radius-s)] bg-[var(--cyan)] px-2 py-1 font-bold text-[var(--accent-ink)] cursor-pointer focus-visible:[box-shadow:var(--focus-ring)]"
        >
          {t12(language, 'Try in emulator')}
        </button>
      )}
    </div>
  );
}

export function VrEntryButton({ onActiveChange }: { onActiveChange?: (active: boolean) => void }) {
  const language = useI18nStore((s) => s.language);
  const [supported, setSupported] = useState(false);
  const [emulate, setEmulate] = useState(false);
  const [Studio, setStudio] = useState<XrStudioComponent | null>(null);
  const [active, setActive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [help, setHelp] = useState(false);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);

  useEffect(() => {
    let alive = true;
    if (isXrEmulatorRequested()) {
      setEmulate(true);
      setSupported(true);
      void loadXrStudio().catch(() => undefined);
      return;
    }
    const check = () =>
      void isImmersiveVrSupported().then((ok) => {
        if (!alive) return;
        setSupported(ok);
        if (ok) {
          setHelp(false);
          void loadXrStudio().catch(() => undefined); // prefetch; a failure is shown on tap
        }
      });
    check();
    // PC VR: a headset plugged in later
    const xr = (navigator as Navigator & { xr?: EventTarget }).xr;
    xr?.addEventListener?.('devicechange', check);
    return () => {
      alive = false;
      xr?.removeEventListener?.('devicechange', check);
    };
  }, []);

  const open = async () => {
    if (active || loading) return;
    setError('');
    if (studioLoaded) {
      const C = studioLoaded;
      setStudio(() => C);
      setActive(true);
      onActiveChange?.(true);
      return;
    }
    setLoading(true);
    try {
      const C = await loadXrStudio();
      setStudio(() => C);
      setActive(true);
      onActiveChange?.(true);
    } catch (err) {
      setError(describeXrError(err));
    } finally {
      setLoading(false);
    }
  };

  const [handoff, setHandoff] = useState<string | null>(null);
  const [fade, setFade] = useState<'off' | 'on' | 'out'>('off');
  const close = () => {
    setActive(false);
    onActiveChange?.(false);
    // cover the switch back to the 2D studio (the desktop viewport is re-created) with a short fade
    setFade('on');
    requestAnimationFrame(() => requestAnimationFrame(() => setFade('out')));
    setTimeout(() => setFade('off'), 700);
    setHandoff(takePendingBrowserUrl());
  };
  const returnToVr = () => {
    clearPendingBrowserUrl();
    setHandoff(null);
    void open();
  };

  const title = error
    ? t12f(language, 'Could not start VR: {msg}', undefined, { msg: error })
    : supported
      ? t12(language, 'Open the 3D studio in your VR headset (WebXR)')
      : t12(language, 'How to open the 3D studio in VR');

  return (
    <>
      {fade !== 'off' && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-[300] bg-[var(--bg-0)] pointer-events-none"
          style={{ opacity: fade === 'on' ? 1 : 0, transition: 'opacity 600ms ease-out' }}
        />
      )}
      {handoff && !active && (
        <div
          role="status"
          data-testid="vr-handoff-banner"
          className="fixed top-3 left-1/2 z-[250] flex max-w-[calc(100vw-24px)] -translate-x-1/2 flex-wrap items-center gap-2 rounded-[var(--radius-m)] border border-[var(--cyan)] bg-[var(--bg-1)] px-3 py-2 text-xs text-[var(--ink)] shadow-lg"
        >
          <span>{t12(language, 'VR is paused. Your work is kept.')}</span>
          <a
            href={handoff}
            target="_blank"
            rel="noopener noreferrer"
            className="px-2 py-1 rounded-[var(--radius-s)] bg-[var(--cyan)] text-[var(--accent-ink)] font-bold focus-visible:[box-shadow:var(--focus-ring)]"
          >
            {t12f(language, 'Open {site}', undefined, { site: hostOf(handoff) })}
          </a>
          <button
            type="button"
            data-testid="vr-return"
            onClick={returnToVr}
            className="px-2 py-1 rounded-[var(--radius-s)] border border-[var(--cyan)] bg-[var(--bg-2)] font-bold cursor-pointer focus-visible:[box-shadow:var(--focus-ring)]"
          >
            {t12(language, 'Return to VR')}
          </button>
          <button
            type="button"
            aria-label={t12(language, 'Close')}
            onClick={() => {
              clearPendingBrowserUrl();
              setHandoff(null);
            }}
            className="px-1 text-[var(--muted)] cursor-pointer focus-visible:[box-shadow:var(--focus-ring)]"
          >
            <X size={12} aria-hidden="true" />
          </button>
        </div>
      )}
      <button
        type="button"
        data-testid="vr-entry-button"
        data-vr-supported={supported ? 'true' : 'false'}
        onClick={(e) => {
          if (supported) return void open();
          setAnchor(e.currentTarget.getBoundingClientRect());
          setHelp((h) => !h);
        }}
        title={title}
        aria-haspopup={supported ? undefined : 'dialog'}
        aria-expanded={supported ? undefined : help}
        className={
          supported
            ? 'flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--cyan)] text-[var(--accent-ink)] font-bold cursor-pointer focus-visible:[box-shadow:var(--focus-ring)] disabled:opacity-60'
            : 'flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--line)] bg-[var(--bg-2)] text-[var(--ink)] font-bold cursor-pointer hover:border-[var(--cyan)] focus-visible:[box-shadow:var(--focus-ring)]'
        }
        disabled={loading}
      >
        <Glasses size={12} aria-hidden="true" className={supported ? undefined : 'text-[var(--cyan)]'} />
        {loading ? t12(language, 'Loading VR…') : t12(language, 'VR')}
      </button>
      {error && (
        // visible (a tooltip cannot be read in a headset browser)
        <span role="alert" data-testid="vr-entry-error" className="max-w-[260px] truncate font-mono text-[var(--bad)]" title={error}>
          {t12f(language, 'Could not start VR: {msg}', undefined, { msg: error })}
        </span>
      )}
      {!supported && help && anchor && <VrHelpPopover language={language} anchor={anchor} onClose={() => setHelp(false)} />}
      {active && Studio && <Studio emulate={emulate} onExit={close} />}
    </>
  );
}

export default VrEntryButton;
