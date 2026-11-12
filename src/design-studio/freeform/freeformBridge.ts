'use client';
/**
 * Freeform ⇄ assembly: "Apply" sends the final surface (mirror + subdivision) back as a normal
 * part along the same path as PartStudioHost (customCADGeometries + saveCADGeometry +
 * updatePart, scene units mm/10) and stores the editable cage on the part so it reopens after
 * a reload. "Convert" turns an existing studio part into a cage (mm).
 */
import * as THREE from 'three';
import { useDesignStore, customCADGeometries } from '@/design-studio/designStore';
import { saveCADGeometry } from '@/design-studio/cadGeometryStorage';
import { resolvePartGeometry, prepareStudioGeometry } from '@/cad/part/partDocBridge';
import { checkTopology, fromTriangles, parseCage, serializeCage, type TopoReport, type CageFile } from './mesh';
import { minWallThickness } from './sculpt';
import { displayMesh, meshToGeometry } from './FreeformViewport';
import type { CageState } from './freeformStore';

export interface ApplyCheck { topo: TopoReport; minWall: number; triangles: number }

/** Checks run before sending to the assembly: watertightness and the thinnest wall. */
export function checkForApply(s: CageState): ApplyCheck {
  const m = displayMesh(s);
  return { topo: checkTopology(m), minWall: minWallThickness(m, 2000), triangles: m.f.reduce((a, f) => a + f.length - 2, 0) };
}

/** Write the result into the assembly. Returns the part id. */
export function applyToAssembly(s: CageState, partId: string | null, name: string): string {
  const geo = meshToGeometry(displayMesh(s));
  geo.computeBoundingBox();
  const size = geo.boundingBox!.getSize(new THREE.Vector3());
  const scene = geo.clone().scale(0.1, 0.1, 0.1);
  scene.computeVertexNormals();
  scene.computeBoundingBox();
  scene.computeBoundingSphere();
  const cage = serializeCage(s.mesh, s.subdiv, s.mirror);
  const params = { width: Math.round(size.x * 10) / 10, height: Math.round(size.y * 10) / 10, depth: Math.round(size.z * 10) / 10 };
  const ds = useDesignStore.getState();
  const existing = partId ? ds.parts.find((p) => p.id === partId) : null;
  if (existing) {
    customCADGeometries.set(existing.id, scene);
    saveCADGeometry(existing.id, scene).catch(() => {});
    ds.updatePart(existing.id, { customGeometry: scene, freeformCage: cage, params: { ...existing.params, ...params } } as never);
    useDesignStore.setState((st) => ({ customGeometries: { ...st.customGeometries, [existing.id]: scene } } as never));
    return existing.id;
  }
  const id = ds.importCADModel(name || 'Freeform', scene, { x: 0, y: 0, z: 0 }, '#9aa8b6', params);
  saveCADGeometry(id, scene).catch(() => {});
  ds.updatePart(id, { freeformCage: cage } as never);
  return id;
}

/** The cage stored on a part, if it was made in Freeform. */
export function cageOfPart(partId: string): CageFile | null {
  const p = useDesignStore.getState().parts.find((x) => x.id === partId) as { freeformCage?: string } | undefined;
  return p?.freeformCage ? parseCage(p.freeformCage) : null;
}

/** Any studio part → cage in mm (triangles welded, coplanar pairs joined into quads). */
export function partToCage(partId: string): CageState | null {
  const part = useDesignStore.getState().parts.find((x) => x.id === partId);
  if (!part) return null;
  const g0 = customCADGeometries.get(part.id) ?? resolvePartGeometry(part);
  if (!g0) return null;
  const g = prepareStudioGeometry(g0, part);
  const src = g.index ? g.toNonIndexed() : g;
  const mesh = fromTriangles(src.getAttribute('position').array as ArrayLike<number>, 1e-3, true);
  // dense imports are sculpt material, not a subdivision cage
  return { mesh, subdiv: mesh.f.length > 400 ? 0 : 1, mirror: [] };
}
