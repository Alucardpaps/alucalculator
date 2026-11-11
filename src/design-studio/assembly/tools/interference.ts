/**
 * Interference and clearance checks between assembly parts, on the real part meshes.
 *
 * Interference volume: for every pair whose boxes overlap, rays are cast along X through a
 * (y, z) grid; the inside intervals of each solid (ray parity) are intersected exactly in X and
 * summed over the grid cells. Discretisation error is O(cell size) in y/z only — Scientific Tier
 * (ray-parity integration, closed manifolds assumed).
 * Clearance: minimum mesh-to-mesh distance via BVH closest-point queries (three-mesh-bvh).
 */
import * as THREE from 'three';
import type { DesignPart } from '../../designStore';
import { geometryBvh, partWorldGeometry } from './partMesh';

export interface InterferencePair {
  aId: string; bId: string; aName: string; bName: string;
  volumeMm3: number;
  /** box of the overlap region, for highlighting */
  box: { min: [number, number, number]; max: [number, number, number] };
}

export interface ClearanceResult {
  distanceMm: number;
  pointA: [number, number, number];
  pointB: [number, number, number];
  /** true when the two meshes touch or overlap */
  touching: boolean;
}

function insideIntervals(bvh: ReturnType<typeof geometryBvh>, y: number, z: number, x0: number): Array<[number, number]> {
  const ray = new THREE.Ray(new THREE.Vector3(x0, y, z), new THREE.Vector3(1, 0, 0));
  const hits = bvh.raycast(ray, THREE.DoubleSide).map((h) => h.point.x).sort((p, q) => p - q);
  const xs: number[] = [];
  for (const h of hits) if (!xs.length || Math.abs(h - xs[xs.length - 1]) > 1e-6) xs.push(h);
  const out: Array<[number, number]> = [];
  for (let i = 0; i + 1 < xs.length; i += 2) out.push([xs[i], xs[i + 1]]);
  return out;
}

function overlapLength(a: Array<[number, number]>, b: Array<[number, number]>): number {
  let s = 0;
  for (const [a0, a1] of a) for (const [b0, b1] of b) s += Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
  return s;
}

/** Volume (mm³) of the common region of two world-space closed meshes. */
export function overlapVolume(ga: THREE.BufferGeometry, gb: THREE.BufferGeometry, grid = 40): { volumeMm3: number; box: THREE.Box3 } {
  ga.computeBoundingBox(); gb.computeBoundingBox();
  const box = ga.boundingBox!.clone().intersect(gb.boundingBox!);
  if (box.isEmpty()) return { volumeMm3: 0, box };
  const ba = geometryBvh(ga), bb = geometryBvh(gb);
  const size = box.getSize(new THREE.Vector3());
  const ny = Math.max(2, Math.min(grid, Math.ceil(size.y / 0.5))), nz = Math.max(2, Math.min(grid, Math.ceil(size.z / 0.5)));
  const dy = size.y / ny, dz = size.z / nz;
  const x0 = Math.min(ga.boundingBox!.min.x, gb.boundingBox!.min.x) - 1;
  let vol = 0;
  for (let i = 0; i < ny; i++) {
    for (let j = 0; j < nz; j++) {
      // tiny irrational offsets keep rays off mesh edges
      const y = box.min.y + (i + 0.5) * dy + 1.3e-4, z = box.min.z + (j + 0.5) * dz + 2.7e-4;
      const ia = insideIntervals(ba, y, z, x0);
      if (!ia.length) continue;
      const ib = insideIntervals(bb, y, z, x0);
      if (!ib.length) continue;
      vol += overlapLength(ia, ib) * dy * dz;
    }
  }
  return { volumeMm3: vol, box };
}

/** Lists every clashing pair of visible parts, largest overlap first. */
export function checkAssemblyInterference(parts: DesignPart[], opts: { minVolumeMm3?: number; grid?: number } = {}): InterferencePair[] {
  const minV = opts.minVolumeMm3 ?? 0.01;
  const items = parts.filter((p) => p.visible !== false).map((p) => ({ p, g: partWorldGeometry(p) })).filter((x) => x.g);
  const out: InterferencePair[] = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const A = items[i], B = items[j];
      if (!A.g!.boundingBox!.intersectsBox(B.g!.boundingBox!)) continue;
      const { volumeMm3, box } = overlapVolume(A.g!, B.g!, opts.grid);
      if (volumeMm3 < minV) continue;
      out.push({
        aId: A.p.id, bId: B.p.id, aName: A.p.name, bName: B.p.name,
        volumeMm3: Math.round(volumeMm3 * 100) / 100,
        box: { min: box.min.toArray() as [number, number, number], max: box.max.toArray() as [number, number, number] },
      });
    }
  }
  return out.sort((a, b) => b.volumeMm3 - a.volumeMm3);
}

/** Minimum distance between two parts (0 when they touch or overlap). */
export function clearanceBetween(a: DesignPart, b: DesignPart): ClearanceResult | null {
  const ga = partWorldGeometry(a), gb = partWorldGeometry(b);
  if (!ga || !gb) return null;
  const bvh = geometryBvh(ga);
  const t1 = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };
  const t2 = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };
  const hit = bvh.closestPointToGeometry(gb, new THREE.Matrix4(), t1, t2);
  if (!hit) return null;
  const d = t1.point.distanceTo(t2.point);
  const { volumeMm3 } = overlapVolume(ga, gb, 16);
  const touching = volumeMm3 > 0 || d < 1e-6;
  return {
    distanceMm: touching ? 0 : Math.round(d * 1000) / 1000,
    pointA: t1.point.toArray() as [number, number, number],
    pointB: t2.point.toArray() as [number, number, number],
    touching,
  };
}
