'use client';

/**
 * Freeform mode inside the studio shell: viewport in the main region, ribbon / tree / inspector
 * rendered into the shared regions (same pieces FreeformWorkspace composes standalone).
 */
import React, { useEffect } from 'react';
import { useDesignStore } from '@/design-studio/designStore';
import { FreeformViewport } from '@/design-studio/freeform/FreeformViewport';
import { FreeformRibbon, FreeformTree, FreeformInspector } from '@/design-studio/freeform/FreeformPanels';
import { useFreeformStore } from '@/design-studio/freeform/freeformStore';
import { cageOfPart } from '@/design-studio/freeform/freeformBridge';
import { Region } from './studioRegions';

export function FreeformHost() {
  const selectedId = useDesignStore((s) => s.selectedId);
  const parts = useDesignStore((s) => s.parts);
  const part = parts.find((p) => p.id === selectedId);
  const linked = useFreeformStore((s) => s.partId);

  // a part made in Freeform reopens with its cage (survives reloads with the part)
  useEffect(() => {
    if (!selectedId) return;
    const cage = cageOfPart(selectedId);
    const st = useFreeformStore.getState();
    if (cage && st.partId !== selectedId) st.load({ mesh: cage.mesh, subdiv: cage.subdiv, mirror: cage.mirror }, part?.name ?? 'Freeform', selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  return (
    <>
      <Region region="ribbon"><div className="region-ribbon-flat ribbon-compact flex shrink-0 items-center"><FreeformRibbon /></div></Region>
      <Region region="left"><div className="region-fit flex h-full min-h-0 flex-col"><FreeformTree selectedPartName={part && linked === part.id ? part.name : undefined} /></div></Region>
      <Region region="right"><div className="region-fit flex h-full min-h-0 flex-col"><FreeformInspector /></div></Region>
      <div className="relative h-full w-full min-w-[240px]"><FreeformViewport /></div>
    </>
  );
}

export default FreeformHost;
