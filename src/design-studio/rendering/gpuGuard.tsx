'use client';
/**
 * GPU safety net for the R3F viewports.
 *
 * - <ViewportGuard> wraps a <Canvas>: a local error boundary (a GPU fault in the 3D view no longer
 *   reaches the global ErrorBoundary and takes the whole OS down) plus a paused-view panel when the
 *   WebGL context is lost. "Restart view" remounts the canvas with a fresh renderer.
 * - <ContextLossWatcher> goes inside the <Canvas>: on `webglcontextlost` it calls preventDefault
 *   (so the browser may restore the context), stops the frame loop and reports to the guard; on
 *   `webglcontextrestored` the guard remounts the canvas so every GPU resource is rebuilt.
 * - useDisposeReplaced() frees the GPU buffers of a memoised geometry once it is replaced:
 *   R3F only disposes geometry props on unmount, so each edit used to leave the previous mesh's
 *   buffers on the GPU.
 */

import React, { Component, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import type * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';

interface GuardApi { onLost: () => void; onRestored: () => void }
const GuardCtx = createContext<GuardApi | null>(null);

/** Inside a <Canvas> under a <ViewportGuard>: handles webglcontextlost / webglcontextrestored. */
export function ContextLossWatcher() {
  const gl = useThree((s) => s.gl);
  const setFrameloop = useThree((s) => s.setFrameloop);
  const guard = useContext(GuardCtx);
  const guardRef = useRef(guard);
  guardRef.current = guard;
  useEffect(() => {
    const el = gl.domElement;
    const lost = (e: Event) => {
      e.preventDefault(); // lets the browser fire webglcontextrestored later
      setFrameloop('never');
      guardRef.current?.onLost();
    };
    const restored = () => guardRef.current?.onRestored();
    el.addEventListener('webglcontextlost', lost, false);
    el.addEventListener('webglcontextrestored', restored, false);
    return () => {
      el.removeEventListener('webglcontextlost', lost, false);
      el.removeEventListener('webglcontextrestored', restored, false);
    };
  }, [gl, setFrameloop]);
  return null;
}

interface BoundaryProps { onError: (e: Error) => void; children: ReactNode }
class ViewportErrorBoundary extends Component<BoundaryProps, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ViewportGuard] 3D view stopped:', error, info.componentStack);
    this.props.onError(error);
  }
  render() { return this.state.failed ? null : this.props.children; }
}

type GuardState = { kind: 'ok' } | { kind: 'lost' } | { kind: 'error'; message: string };

/** Wraps a 3D viewport (the element that holds the <Canvas>); put <ContextLossWatcher/> inside the Canvas. */
export function ViewportGuard({ children }: { children: ReactNode }) {
  const { language } = useI18nStore();
  const [state, setState] = useState<GuardState>({ kind: 'ok' });
  const [epoch, setEpoch] = useState(0);
  const kindRef = useRef<GuardState['kind']>('ok');
  kindRef.current = state.kind;
  const restart = useCallback(() => { setState({ kind: 'ok' }); setEpoch((n) => n + 1); }, []);
  const api = useMemo<GuardApi>(() => ({
    onLost: () => { if (kindRef.current !== 'error') setState({ kind: 'lost' }); },
    // a restored context gets a fresh renderer: remounting rebuilds every buffer, texture and program
    onRestored: () => { if (kindRef.current === 'lost') restart(); },
  }), [restart]);
  const onError = useCallback((e: Error) => setState({ kind: 'error', message: e?.message || String(e) }), []);

  return (
    <GuardCtx.Provider value={api}>
      <ViewportErrorBoundary key={epoch} onError={onError}>
        {children}
      </ViewportErrorBoundary>
      {state.kind !== 'ok' && (
        // the backdrop lets clicks through, so the realism toolbar under it stays usable
        <div role="alert" data-testid="viewport-guard" className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-[var(--bg-0)]/85 p-4">
          <div className="pointer-events-auto max-w-sm rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-4 text-[12px] text-[var(--ink)] shadow-lg">
            <div className="mb-2 flex items-center gap-2 font-semibold">
              <AlertTriangle size={16} className="text-[var(--warn)]" />
              {state.kind === 'lost'
                ? t12(language, '3D view paused: the graphics context was lost.', '3D görünüm duraklatıldı: grafik bağlamı kaybedildi.')
                : t12(language, '3D view stopped after an error.', '3D görünüm bir hatadan sonra durdu.')}
            </div>
            <p className="mb-2 text-[var(--muted)]">
              {state.kind === 'lost'
                ? t12(language, 'The GPU ran out of memory or was reset. Your model is safe; the view restarts when the GPU is back.', 'GPU belleği doldu veya sıfırlandı. Modeliniz güvende; GPU geri gelince görünüm yeniden başlar.')
                : state.message}
            </p>
            <p className="mb-3 text-[var(--muted)]">
              {t12(language, 'Lower the realism quality or close the Render view, then restart the view.', 'Gerçekçilik kalitesini düşürün veya Render görünümünü kapatın, sonra görünümü yeniden başlatın.')}
            </p>
            <button
              type="button"
              onClick={restart}
              className="inline-flex items-center gap-1.5 rounded-[var(--radius-s)] border border-[var(--line)] px-2.5 py-1.5 text-[12px] hover:bg-[var(--hover)] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--cyan)]"
            >
              <RotateCcw size={13} />
              {t12(language, 'Restart view', 'Görünümü yeniden başlat')}
            </button>
          </div>
        </div>
      )}
    </GuardCtx.Provider>
  );
}

/**
 * Disposes the previous geometry when `geom` changes, and the last one on unmount.
 * `keep(g)` protects shared geometries (stored imported models) that other views still use.
 */
export function useDisposeReplaced(geom: THREE.BufferGeometry | null | undefined, keep?: (g: THREE.BufferGeometry) => boolean) {
  const prev = useRef<THREE.BufferGeometry | null>(null);
  const keepRef = useRef(keep);
  keepRef.current = keep;
  useEffect(() => {
    const old = prev.current;
    if (old && old !== geom && !keepRef.current?.(old)) old.dispose();
    prev.current = geom ?? null;
  }, [geom]);
  useEffect(() => () => {
    const last = prev.current;
    if (last && !keepRef.current?.(last)) last.dispose();
    prev.current = null;
  }, []);
}
