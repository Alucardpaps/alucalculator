'use client';
/**
 * Freeform (subdivision / polygon) modelling workspace: ribbon on top, tree left, viewport,
 * inspector right. The pieces are also exported separately (FreeformRibbon, FreeformTree,
 * FreeformInspector, FreeformViewport) for the studio shell. Load with
 * `dynamic(() => import('./freeform/FreeformWorkspace'), { ssr: false })` so the studio's
 * initial bundle does not carry the mesh engine.
 *
 * Narrow hosts (the studio's side panels open on a small screen): the tree is hidden and the
 * inspector becomes a drawer over the viewport, so the viewport never collapses.
 */
import React, { useEffect, useRef, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { useDesignStore } from '@/design-studio/designStore';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { FreeformViewport } from './FreeformViewport';
import { FreeformRibbon, FreeformTree, FreeformInspector } from './FreeformPanels';
import { useFreeformStore } from './freeformStore';
import { cageOfPart } from './freeformBridge';

export { FreeformViewport } from './FreeformViewport';
export { FreeformRibbon, FreeformTree, FreeformInspector } from './FreeformPanels';
export { useFreeformStore } from './freeformStore';

export function FreeformWorkspace({ partId }: { partId?: string | null }) {
  const language = useI18nStore((s) => s.language);
  const selectedId = useDesignStore((s) => s.selectedId);
  const parts = useDesignStore((s) => s.parts);
  const target = partId ?? selectedId;
  const part = parts.find((p) => p.id === target);
  const linked = useFreeformStore((s) => s.partId);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(1200);
  const [drawer, setDrawer] = useState(false);
  const compact = width < 900;

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // a part made in Freeform reopens with its cage (survives reloads with the part)
  useEffect(() => {
    if (!target) return;
    const cage = cageOfPart(target);
    const st = useFreeformStore.getState();
    if (cage && st.partId !== target) st.load({ mesh: cage.mesh, subdiv: cage.subdiv, mirror: cage.mirror }, part?.name ?? 'Freeform', target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  return (
    <div ref={rootRef} className="flex h-full w-full flex-col bg-[var(--bg-0)] text-[var(--ink)]">
      <div className="flex shrink-0 items-stretch">
        <div className="min-w-0 flex-1"><FreeformRibbon /></div>
        {compact && (
          <button type="button" onClick={() => setDrawer((v) => !v)} title={t12(language, 'Settings', 'Ayarlar')}
            className={`flex shrink-0 items-center gap-1 border-b border-l border-[var(--line)] px-2 text-[11px] ${drawer ? 'bg-[var(--cyan)]/15 text-[var(--cyan)]' : 'bg-[var(--bg-1)] text-[var(--alu)]'}`}>
            <SlidersHorizontal size={14} />{t12(language, 'Settings', 'Ayarlar')}
          </button>
        )}
      </div>
      <div className="relative flex min-h-0 flex-1">
        {!compact && <FreeformTree selectedPartName={part && linked === part.id ? part.name : undefined} />}
        <div className="relative min-w-[240px] flex-1"><FreeformViewport /></div>
        {!compact && <FreeformInspector />}
        {compact && drawer && (
          <div className="absolute bottom-0 right-0 top-0 z-20 flex shadow-xl"><FreeformInspector /></div>
        )}
      </div>
    </div>
  );
}

export default FreeformWorkspace;
