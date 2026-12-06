/**
 * Adapter: a design-studio part (parametric, CSG result, or imported STL/STEP mesh) →
 * a world-space triangle surface in millimetres for the solid FE core.
 * Studio geometry is in studio units (mm / 10) like the STL exporter (exporter.ts).
 */

import * as THREE from 'three';
import { customCADGeometries, type DesignPart } from '../designStore';
import { loadCADGeometry } from '../cadGeometryStorage';
import { createCustomGeometry } from '../geometryFactory';
import type { SurfaceMesh } from '@/engines/fea/solid/types';

export function partToSurface(part: DesignPart): SurfaceMesh {
  const geom = createCustomGeometry(part);
  if (!geom?.attributes?.position) throw new Error('This part has no geometry to analyse.');
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(part.position.x / 10, part.position.y / 10, part.position.z / 10),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(
      (part.rotation.x * Math.PI) / 180, (part.rotation.y * Math.PI) / 180, (part.rotation.z * Math.PI) / 180, 'XYZ')),
    new THREE.Vector3(part.scale?.x ?? 1, part.scale?.y ?? 1, part.scale?.z ?? 1),
  );
  return geometryToSurface(geom, m, 10);
}

/**
 * Like partToSurface, but first waits for an imported / transferred mesh (e.g. a /shafts
 * solid) to be restored from IndexedDB. Without this, a part opened right after a page
 * load is analysed as the factory's placeholder box (40 × 40 × 20 mm, 32 cm³).
 */
export async function partToSurfaceAsync(part: DesignPart): Promise<SurfaceMesh> {
  const needsStoredMesh =
    part.kind === 'imported-model' &&
    !customCADGeometries.has(part.id) &&
    !(part.customGeometry && ((part.customGeometry as THREE.BufferGeometry).isBufferGeometry || part.customGeometry.data || part.customGeometry.attributes));
  if (needsStoredMesh) {
    const g = await loadCADGeometry(part.id);
    if (!g) throw new Error('The 3D mesh of this part is not available yet — open it in the 3D studio once, then analyse.');
    customCADGeometries.set(part.id, g);
  }
  return partToSurface(part);
}

/** BufferGeometry (indexed or not) → SurfaceMesh, applying `matrix` then `scale`. */
export function geometryToSurface(geom: THREE.BufferGeometry, matrix?: THREE.Matrix4, scale = 1): SurfaceMesh {
  const pos = geom.attributes.position as THREE.BufferAttribute;
  const n = pos.count;
  const out = new Float64Array(n * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(pos, i);
    if (matrix) v.applyMatrix4(matrix);
    out[i * 3] = v.x * scale; out[i * 3 + 1] = v.y * scale; out[i * 3 + 2] = v.z * scale;
  }
  // a mirroring transform flips the triangle winding; prepareSurface re-orients shells anyway
  const idx = geom.getIndex();
  const indices = idx ? Uint32Array.from(idx.array as ArrayLike<number>) : new Uint32Array(0);
  return { positions: out, indices };
}
