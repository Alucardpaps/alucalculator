'use client';
/**
 * Analysis workspace fed by the design studio: every visible part (parametric, CSG,
 * imported STL/STEP) is a source; the selected part opens first. Optionally the built-in
 * sample parts and file import (used by the /fea page).
 */

import React, { useEffect, useMemo, useState } from 'react';
import { useDesignStore } from '../designStore';
import AnalysisWorkspace from './AnalysisWorkspace';
import { sampleSources, type AnalysisSource } from './importSource';
import { partToSurfaceAsync } from './partSurface';

export interface StudioAnalysisProps {
  onClose?: () => void;
  withSamples?: boolean;
  allowImport?: boolean;
  title?: string;
}

export default function StudioAnalysis({ onClose, withSamples, allowImport, title }: StudioAnalysisProps) {
  const parts = useDesignStore((s) => s.parts);
  const selectedId = useDesignStore((s) => s.selectedId);
  const [samples, setSamples] = useState<AnalysisSource[]>([]);
  useEffect(() => { if (withSamples) void sampleSources().then(setSamples); }, [withSamples]);

  // rebuild the list only when the set of parts (or their names) changes
  const partKey = parts.filter((p) => p.visible).map((p) => `${p.id}:${p.name}`).join('|');
  const studioSources = useMemo<AnalysisSource[]>(() => {
    const st = useDesignStore.getState();
    return st.parts.filter((p) => p.visible).map((p) => ({
      id: `studio:${p.id}`,
      name: p.name || p.kind,
      materialId: p.materialId,
      origin: 'studio' as const,
      // read the part at analysis time so the latest edit is used
      getSurface: () => {
        const cur = useDesignStore.getState().parts.find((x) => x.id === p.id) ?? p;
        return partToSurfaceAsync(cur);
      },
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partKey]);
  // the whole assembly: every visible part, meshed on its own and joined by bonded contact
  const assemblySource = useMemo<AnalysisSource | null>(() => {
    const visible = useDesignStore.getState().parts.filter((p) => p.visible);
    if (visible.length < 2) return null;
    return {
      id: 'assembly:all',
      name: `⧉ ${visible.length} parts — whole assembly`,
      origin: 'assembly' as const,
      getSurface: () => { throw new Error('assembly'); },
      getAssembly: async () => {
        const out = [];
        for (const p of useDesignStore.getState().parts.filter((x) => x.visible)) {
          try { out.push({ name: p.name || p.kind, materialId: p.materialId, surface: await partToSurfaceAsync(p) }); }
          catch { /* parts without solid geometry (sketches, references) are skipped */ }
        }
        return out;
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partKey]);
  const sources = useMemo(() => [...(assemblySource ? [assemblySource] : []), ...studioSources, ...samples], [assemblySource, studioSources, samples]);
  const initial = selectedId && studioSources.some((s) => s.id === `studio:${selectedId}`) ? `studio:${selectedId}` : sources[0]?.id;
  if (withSamples && sources.length === 0) return null;
  return <AnalysisWorkspace key={withSamples ? 'fea' : 'studio'} sources={sources} initialSourceId={initial} onClose={onClose} allowImport={allowImport} title={title} />;
}
