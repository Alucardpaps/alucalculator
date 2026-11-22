'use client';
/**
 * One write-back path from a Part Studio document to the 3D studio assembly, shared by the desktop
 * Part Studio ("Send to assembly", PartStudioHost) and the VR part editor (xr/XrPartEditor):
 * the regenerated bodies become the part's mesh (designStore world units are mm/10) and the
 * PartDoc is stored on the part, so edits round-trip.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PartDoc } from '@/cad/part/features';
import { useDesignStore, customCADGeometries } from '@/design-studio/designStore';
import { saveCADGeometry } from '@/design-studio/cadGeometryStorage';
import { smoothShade } from '@/cad/part/meshQuality';
import { SMOOTH_CREASE_DEG } from '@/cad/part/partDisplayStore';

/**
 * Writes `bodies` (mm, document frame) and `doc` to the part `linkedPartId`, or adds a new imported
 * part when there is none. Returns the part id, or null when there is nothing to write.
 */
export function applyPartStudioBodies(
  bodies: { name: string; geometry: THREE.BufferGeometry }[],
  partName: string,
  doc: PartDoc,
  linkedPartId: string | null | undefined,
): string | null {
  if (!bodies.length) return null;
  // crease-angle normals: cylinders shade round in the assembly, sharp edges stay sharp
  const geoms = bodies.map((b) => smoothShade(b.geometry, SMOOTH_CREASE_DEG).clone());
  const merged = (geoms.length > 1 ? mergeGeometries(geoms, false) : geoms[0]) as THREE.BufferGeometry;
  merged.computeBoundingBox();
  const size = merged.boundingBox!.getSize(new THREE.Vector3());
  const scene = merged.clone().scale(0.1, 0.1, 0.1);
  scene.computeBoundingBox();
  scene.computeBoundingSphere();

  const ds = useDesignStore.getState();
  const existing = linkedPartId ? ds.parts.find((p) => p.id === linkedPartId) : null;
  const params = { width: Math.round(size.x * 10) / 10, height: Math.round(size.y * 10) / 10, depth: Math.round(size.z * 10) / 10 };
  if (existing) {
    customCADGeometries.set(existing.id, scene);
    saveCADGeometry(existing.id, scene).catch(() => {});
    ds.updatePart(existing.id, {
      customGeometry: scene,
      name: partName || existing.name,
      partDoc: doc,
      params: { ...existing.params, ...params },
    } as never);
    useDesignStore.setState((s) => ({ customGeometries: { ...s.customGeometries, [existing.id]: scene } } as never));
    return existing.id;
  }
  const id = ds.importCADModel(partName || 'Part', scene, { x: 0, y: 0, z: 0 }, '#9aa8b6', params);
  ds.updatePart(id, { partDoc: doc } as never);
  return id;
}
