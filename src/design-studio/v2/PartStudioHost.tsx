'use client';
/**
 * Bridges the sketch-based Part Studio into the 3D studio scene: "Send to
 * assembly" adds the bodies as one imported part (designStore world units are
 * mm/10), or updates the part it was sent as before, so edits round-trip.
 * The write-back itself is shared with the VR part editor (partStudioApply.ts).
 */
import React from 'react';
import { PartStudio } from '@/cad/part/PartStudio';
import { usePartStore } from '@/cad/part/partStore';
import { useDesignStore } from '@/design-studio/designStore';
import { applyPartStudioBodies } from './partStudioApply';

export function PartStudioHost({ onClose }: { onClose: () => void }) {
  return (
    <PartStudio
      onClose={onClose}
      embedded
      onSendBodies={(bodies, partName) => {
        const ps = usePartStore.getState();
        const linked = ps.linkedPartId;
        const id = applyPartStudioBodies(bodies, partName, ps.doc, linked);
        if (id && id !== linked) usePartStore.getState().setLinkedPartId(id);
        const ds = useDesignStore.getState();
        ds.setCadMode('assembly');
        ds.setPartStudioOpen(false);
        onClose();
      }}
    />
  );
}

export default PartStudioHost;
