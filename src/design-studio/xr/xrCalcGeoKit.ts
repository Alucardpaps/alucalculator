/**
 * Shared, pure helpers for the VR desk-model geometry (xrCalcVisualGeo.ts, xrCalcVisualMore.ts): input lookup,
 * merging with creased normals, fitting into the desk box. No React, no DOM.
 */

import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Triangle cap of one desk model (body + accent). */
export const DESK_TRIANGLE_BUDGET = 12000;
/** Kept for callers of the previous single-mesh cap. */
export const MAX_TRIANGLES = DESK_TRIANGLE_BUDGET;
export const DESK_BOX_M = 0.3;
/** Height cap so a model never reaches up into the panels above the desk. */
export const DESK_MAX_H_M = 0.18;

export type Vals = Record<string, number | string | boolean>;
export type Outs = Record<string, number>;

export function num(v: Vals, keys: string[], fallback: number): number {
  for (const k of keys) {
    const x = v[k];
    if (typeof x === 'number' && Number.isFinite(x)) return x;
  }
  return fallback;
}

export function has(v: Vals, k: string): boolean {
  return typeof v[k] === 'number' && Number.isFinite(v[k] as number);
}

export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
export const pos = (x: number | undefined) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : undefined);

// ----------------------------------------------------------------------------- helpers

export function triangleCount(g: THREE.BufferGeometry): number {
  return g.index ? g.index.count / 3 : (g.getAttribute('position')?.count ?? 0) / 3;
}

export function vertexCount(g: THREE.BufferGeometry): number {
  return g.getAttribute('position')?.count ?? 0;
}

/** Signed volume of a closed triangle mesh (> 0 when the faces wind outwards). */
export function signedVolume(g0: THREE.BufferGeometry): number {
  const g = g0.index ? g0.toNonIndexed() : g0;
  const p = g.getAttribute('position');
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  let v = 0;
  for (let i = 0; i + 2 < p.count; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1);
    c.fromBufferAttribute(p, i + 2);
    v += a.dot(b.cross(c)) / 6;
  }
  if (g !== g0) g.dispose();
  return v;
}

const CREASE = (40 * Math.PI) / 180;

/**
 * Concatenates geometries into one non-indexed geometry (position + normal) with creased normals:
 * smooth around revolved / curved surfaces, crisp at edges sharper than 40°. Inputs are disposed.
 */
export function mergeGeos(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let count = 0;
  const parts = list.map((g0) => {
    const g = g0.index ? g0.toNonIndexed() : g0;
    count += g.getAttribute('position').count;
    return { g, g0 };
  });
  const pos = new Float32Array(count * 3);
  let o = 0;
  for (const { g, g0 } of parts) {
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++, o += 3) {
      pos[o] = p.getX(i);
      pos[o + 1] = p.getY(i);
      pos[o + 2] = p.getZ(i);
    }
    if (g !== g0) g.dispose();
    g0.dispose();
  }
  const raw = new THREE.BufferGeometry();
  raw.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const out = toCreasedNormals(raw, CREASE);
  if (out !== raw) raw.dispose();
  return out;
}

export interface Fit {
  s: number;
  dx: number;
  dy: number;
  dz: number;
}

/** Centres on x/z, rests on y = 0 and scales uniformly to fit `box` (largest extent) and `maxH` (height). */
export function fitToBox(g: THREE.BufferGeometry, box = DESK_BOX_M, maxH = DESK_MAX_H_M): Fit {
  g.computeBoundingBox();
  const b = g.boundingBox!;
  const max = Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z, 1e-9);
  const h = Math.max(b.max.y - b.min.y, 1e-9);
  const fit: Fit = { s: Math.min(box / max, maxH / h), dx: -(b.min.x + b.max.x) / 2, dy: -b.min.y, dz: -(b.min.z + b.max.z) / 2 };
  applyFit(g, fit);
  return fit;
}

export function applyFit(g: THREE.BufferGeometry, f: Fit): THREE.BufferGeometry {
  g.translate(f.dx, f.dy, f.dz);
  g.scale(f.s, f.s, f.s);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

export interface Built {
  body: THREE.BufferGeometry;
  accent: THREE.BufferGeometry | null;
}

/** Lathe of a closed (radius, axial) loop, wound outwards whatever the loop direction. */
export function closedLathe(loop: [number, number][], segments: number): THREE.BufferGeometry {
  const make = (pts: [number, number][]) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), segments);
  const closed = [...loop, loop[0]];
  const g = make(closed);
  if (signedVolume(g) >= 0) return g;
  g.dispose();
  return make([...closed].reverse());
}
