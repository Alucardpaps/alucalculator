/**
 * Real solid volume of mesh parts (imported CAD and AI feature parts) for the assembly totals.
 * AI feature parts carry the kernel volume in their generation record; other meshes are measured
 * from their geometry (signed-tetrahedron sum, exact for a closed mesh). Gear / sprocket / pulley
 * primitives are measured from their generated solid, since a box estimate ignores the tooth gaps. Scene geometry is in
 * studio units (mm / 10), so cm³ × 1000 = mm³.
 */

import type * as THREE from 'three';
import { customCADGeometries, type DesignPart } from './designStore';
import { createRawBaseShapeGeometry } from './geometryFactory';

const cache = new WeakMap<object, number | null>();

export function meshVolumeMm3(g: THREE.BufferGeometry | null | undefined): number | null {
  if (!g || !g.attributes?.position) return null;
  const hit = cache.get(g);
  if (hit !== undefined) return hit;
  const pos = g.attributes.position;
  const idx = g.index;
  const n = idx ? idx.count : pos.count;
  let v = 0;
  for (let i = 0; i + 2 < n; i += 3) {
    const a = idx ? idx.getX(i) : i;
    const b = idx ? idx.getX(i + 1) : i + 1;
    const c = idx ? idx.getX(i + 2) : i + 2;
    const ax = pos.getX(a), ay = pos.getY(a), az = pos.getZ(a);
    const bx = pos.getX(b), by = pos.getY(b), bz = pos.getZ(b);
    const cx = pos.getX(c), cy = pos.getY(c), cz = pos.getZ(c);
    v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  const mm3 = Math.abs(v) * 1000;
  const out = mm3 > 0 ? mm3 : null;
  cache.set(g, out);
  return out;
}

/**
 * Volume input for calculateAssemblyMassProperties: undefined for primitives (keep the
 * parametric estimate), a number for meshes with a known volume, null when a mesh's
 * geometry is not loaded or measurable.
 */
/** Kinds whose box estimate is far off (tooth gaps, bores, rims): measured from their real solid. */
const MEASURED_KINDS = new Set(['gear-blank', 'pulley']);
const solidCache = new Map<string, number | null>();

/**
 * Volume of a toothed parametric solid (gear, sprocket, pulley) measured from the same mesh the
 * viewport draws (exact kernel tooth form), cached by kind + params. Bolt holes added later as
 * CSG features are not subtracted.
 */
export function parametricSolidVolumeMm3(part: DesignPart): number | null {
  const key = part.kind + '|' + JSON.stringify(part.params ?? {});
  const hit = solidCache.get(key);
  if (hit !== undefined) return hit;
  let out: number | null = null;
  try {
    const g = createRawBaseShapeGeometry({ ...part, customGeometry: undefined } as DesignPart);
    out = meshVolumeMm3(g);
    g.dispose();
  } catch {
    out = null;
  }
  if (solidCache.size > 200) solidCache.clear();
  solidCache.set(key, out);
  return out;
}

export function partVolumeForTotals(part: DesignPart, storeGeometries?: Record<string, unknown>): number | null | undefined {
  if (MEASURED_KINDS.has(part.kind) && !part.customGeometry && !customCADGeometries.has(part.id)) {
    // A failed measurement falls back to the parametric estimate rather than dropping the part.
    return parametricSolidVolumeMm3(part) ?? undefined;
  }
  if (part.kind !== 'imported-model') return undefined;
  const rec = part.params?.aiGeneration as { volumeMm3?: number } | undefined;
  if (rec && typeof rec.volumeMm3 === 'number' && rec.volumeMm3 > 0) return rec.volumeMm3;
  const geom =
    customCADGeometries.get(part.id) ??
    (storeGeometries?.[part.id] as THREE.BufferGeometry | undefined) ??
    ((part.customGeometry as THREE.BufferGeometry | undefined)?.isBufferGeometry ? (part.customGeometry as THREE.BufferGeometry) : undefined);
  return meshVolumeMm3(geom);
}
