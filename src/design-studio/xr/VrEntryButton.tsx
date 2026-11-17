'use client';

/**
 * "VR" button for the 3D studio. Renders NOTHING unless the browser reports an immersive VR device
 * (navigator.xr.isSessionSupported('immersive-vr')), so the page is unchanged everywhere else.
 * The VR layer (XrStudio + @react-three/xr) is imported only when the button is pressed.
 */

import { useEffect, useState, type ComponentType } from 'react';
import { Glasses } from 'lucide-react';
import { useI18nStore } from '@/store/i18nStore';
import { t12, t12f } from '@/locales/t12';
import { isImmersiveVrSupported, isXrEmulatorRequested } from './xrCapability';

type XrStudioComponent = ComponentType<{ emulate: boolean; onExit: () => void }>;

export function VrEntryButton({ onActiveChange }: { onActiveChange?: (active: boolean) => void }) {
  const language = useI18nStore((s) => s.language);
  const [supported, setSupported] = useState(false);
  const [emulate, setEmulate] = useState(false);
  const [Studio, setStudio] = useState<XrStudioComponent | null>(null);
  const [active, setActive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    if (isXrEmulatorRequested()) {
      setEmulate(true);
      setSupported(true);
      return;
    }
    const check = () => void isImmersiveVrSupported().then((ok) => alive && setSupported(ok));
    check();
    // PC VR: a headset plugged in later
    const xr = (navigator as Navigator & { xr?: EventTarget }).xr;
    xr?.addEventListener?.('devicechange', check);
    return () => {
      alive = false;
      xr?.removeEventListener?.('devicechange', check);
    };
  }, []);

  if (!supported) return null;

  const open = async () => {
    if (active || loading) return;
    setLoading(true);
    setError('');
    try {
      const m = await import(/* webpackChunkName: "alucad-xr" */ './XrStudio');
      setStudio(() => m.default);
      setActive(true);
      onActiveChange?.(true);
    } catch (err) {
      setError((err as Error)?.message || String(err));
    } finally {
      setLoading(false);
    }
  };

  const close = () => {
    setActive(false);
    onActiveChange?.(false);
  };

  return (
    <>
      <button
        type="button"
        data-testid="vr-entry-button"
        onClick={() => void open()}
        title={error ? t12f(language, 'Could not start VR: {msg}', undefined, { msg: error }) : t12(language, 'Open the 3D studio in your VR headset (WebXR)')}
        className="flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--cyan)] text-[var(--accent-ink)] font-bold cursor-pointer focus-visible:[box-shadow:var(--focus-ring)] disabled:opacity-60"
        disabled={loading}
      >
        <Glasses size={12} aria-hidden="true" />
        {loading ? t12(language, 'Loading VR…') : t12(language, 'VR')}
      </button>
      {active && Studio && <Studio emulate={emulate} onExit={close} />}
    </>
  );
}

export default VrEntryButton;
