/**
 * Face regions for per-face materials: the set of triangles reachable from a seed triangle across
 * shared (welded) vertices while the normal turns less than a crease angle between neighbours.
 * Planar faces stop at their edges; fillets and cylinders stay one region (same rule the viewport's
 * smooth shading uses).
 *
 * Heuristic Tier: region growing by normal continuity (no B-rep face ids exist on mesh parts).
 */

import * as THREE from 'three';

interface Adjacency {
  normals: Float32Array;
  areas: Float32Array;
  /** CSR: triangles incident to each welded vertex. */
  vStart: Int32Array;
  vTris: Int32Array;
  triV: Int32Array;
}

const adjCache = new WeakMap<THREE.BufferGeometry, Adjacency>();

function adjacency(g: THREE.BufferGeometry): Adjacency {
  const hit = adjCache.get(g);
  if (hit) return hit;
  const P = g.getAttribute('position');
  const index = g.getIndex();
  const nTri = Math.floor((index ? index.count : P.count) / 3);
  const raw = (k: number) => (index ? index.getX(k) : k);
  g.computeBoundingBox();
  const q = (g.boundingBox!.getSize(new THREE.Vector3()).length() || 1) * 1e-5;
  const weld = new Map<string, number>();
  const vid = new Int32Array(P.count);
  for (let i = 0; i < P.count; i++) {
    const key = `${Math.round(P.getX(i) / q)},${Math.round(P.getY(i) / q)},${Math.round(P.getZ(i) / q)}`;
    let id = weld.get(key);
    if (id === undefined) { id = weld.size; weld.set(key, id); }
    vid[i] = id;
  }
  const nV = weld.size;
  const triV = new Int32Array(nTri * 3);
  const normals = new Float32Array(nTri * 3);
  const areas = new Float32Array(nTri);
  const deg = new Int32Array(nV + 1);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let t = 0; t < nTri; t++) {
    const i0 = raw(3 * t), i1 = raw(3 * t + 1), i2 = raw(3 * t + 2);
    triV[3 * t] = vid[i0]; triV[3 * t + 1] = vid[i1]; triV[3 * t + 2] = vid[i2];
    a.fromBufferAttribute(P, i0); b.fromBufferAttribute(P, i1); c.fromBufferAttribute(P, i2);
    n.subVectors(b, a).cross(c.sub(a));
    const l = n.length();
    areas[t] = l / 2;
    if (l > 0) n.divideScalar(l);
    normals[3 * t] = n.x; normals[3 * t + 1] = n.y; normals[3 * t + 2] = n.z;
    for (let k = 0; k < 3; k++) deg[triV[3 * t + k] + 1]++;
  }
  for (let v = 0; v < nV; v++) deg[v + 1] += deg[v];
  const vStart = deg;
  const fill = vStart.slice(0, nV);
  const vTris = new Int32Array(nTri * 3);
  for (let t = 0; t < nTri; t++) for (let k = 0; k < 3; k++) vTris[fill[triV[3 * t + k]]++] = t;
  const adj = { normals, areas, vStart, vTris, triV };
  adjCache.set(g, adj);
  return adj;
}

export function triangleNormal(g: THREE.BufferGeometry, tri: number): [number, number, number] | null {
  const adj = adjacency(g);
  if (tri < 0 || tri >= adj.areas.length) return null;
  return [adj.normals[3 * tri], adj.normals[3 * tri + 1], adj.normals[3 * tri + 2]];
}

/**
 * Triangles of the face containing `seed`. Returns null when the seed no longer exists or its
 * normal moved away from `expectNormal` (the part was regenerated and the face is gone).
 */
export function faceRegion(g: THREE.BufferGeometry, seed: number, expectNormal?: [number, number, number], creaseDeg = 25, limit = 200000): number[] | null {
  const adj = adjacency(g);
  const nTri = adj.areas.length;
  if (seed < 0 || seed >= nTri) return null;
  const N = adj.normals;
  if (expectNormal) {
    const d = N[3 * seed] * expectNormal[0] + N[3 * seed + 1] * expectNormal[1] + N[3 * seed + 2] * expectNormal[2];
    if (d < 0.95) return null;
  }
  const cos = Math.cos((creaseDeg * Math.PI) / 180);
  const seen = new Uint8Array(nTri);
  seen[seed] = 1;
  const out = [seed];
  for (let qi = 0; qi < out.length && out.length < limit; qi++) {
    const t = out[qi];
    for (let k = 0; k < 3; k++) {
      const v = adj.triV[3 * t + k];
      for (let e = adj.vStart[v]; e < adj.vStart[v + 1]; e++) {
        const o = adj.vTris[e];
        if (seen[o] || adj.areas[o] <= 0) continue;
        const d = N[3 * t] * N[3 * o] + N[3 * t + 1] * N[3 * o + 1] + N[3 * t + 2] * N[3 * o + 2];
        if (d < cos) continue;
        seen[o] = 1;
        out.push(o);
      }
    }
  }
  return out;
}
