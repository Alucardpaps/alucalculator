/**
 * World-space meshes of assembly parts (mm). Shared by the interference / clearance, mass
 * property, export, section and measure engines of the assembly tools.
 *
 * Geometry is built by `createCustomGeometry` in centimetre units and placed with the same
 * Euler-XYZ / scale convention the viewport and the STL exporter use, then scaled to mm.
 */
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { DesignPart } from '../../designStore';
import { createCustomGeometry } from '../../geometryFactory';

export function partWorldMatrix(p: DesignPart): THREE.Matrix4 {
  const d = Math.PI / 180;
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(p.position.x, p.position.y, p.position.z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler((p.rotation?.x || 0) * d, (p.rotation?.y || 0) * d, (p.rotation?.z || 0) * d, 'XYZ')),
    new THREE.Vector3(p.scale?.x ?? 1, p.scale?.y ?? 1, p.scale?.z ?? 1),
  );
  // geometry is in cm: scale to mm before the part transform (position is already mm)
  return m.multiply(new THREE.Matrix4().makeScale(10, 10, 10));
}

const cache = new WeakMap<DesignPart, THREE.BufferGeometry | null>();

/** Indexed world-space (mm) geometry of one part, or null when the part has no mesh. */
export function partWorldGeometry(p: DesignPart): THREE.BufferGeometry | null {
  if (cache.has(p)) return cache.get(p)!;
  let out: THREE.BufferGeometry | null = null;
  try {
    const g = createCustomGeometry(p);
    if (g && g.attributes.position) {
      out = g.clone();
      if (!out.getIndex()) {
        const n = out.attributes.position.count;
        out.setIndex(Array.from({ length: n }, (_, i) => i));
      }
      out.applyMatrix4(partWorldMatrix(p));
      out.computeBoundingBox();
    }
  } catch {
    out = null;
  }
  cache.set(p, out);
  return out;
}

const bvhCache = new WeakMap<THREE.BufferGeometry, MeshBVH>();
export function geometryBvh(g: THREE.BufferGeometry): MeshBVH {
  let b = bvhCache.get(g);
  if (!b) { b = new MeshBVH(g); bvhCache.set(g, b); }
  return b;
}

export function partWorldBox(p: DesignPart): THREE.Box3 | null {
  const g = partWorldGeometry(p);
  return g?.boundingBox ? g.boundingBox.clone() : null;
}

/** Calls `fn` for every triangle of a geometry (vertices are reused between calls). */
export function forEachTriangle(g: THREE.BufferGeometry, fn: (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => void): void {
  const pos = g.attributes.position;
  const idx = g.getIndex();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const n = idx ? idx.count : pos.count;
  for (let i = 0; i < n; i += 3) {
    const ia = idx ? idx.getX(i) : i, ib = idx ? idx.getX(i + 1) : i + 1, ic = idx ? idx.getX(i + 2) : i + 2;
    a.fromBufferAttribute(pos, ia); b.fromBufferAttribute(pos, ib); c.fromBufferAttribute(pos, ic);
    fn(a, b, c);
  }
}
