/**
 * Structured (mapped) tetrahedral meshes for solver verification.
 *
 *  - `mappedTetMesh`: a parametric hexahedral grid split into 6 tets per hex (Kuhn split,
 *    conforming), Tet10 mid-nodes placed at parametric mid-points so curved boundaries are
 *    represented isoparametrically.
 *  - `nafemsLE10Mesh`: NAFEMS LE10 thick elliptic plate (quarter model).
 *  - `cantileverMesh`: a prismatic bar for the Euler–Bernoulli / Timoshenko check.
 *
 * NAFEMS LE10 — "The Standard NAFEMS Benchmarks", TNSB Rev. 3 (NAFEMS, 1990):
 * elliptic annulus, inner ellipse x²/2² + y²/1² = 1, outer x²/3.25² + y²/2.75² = 1 (m),
 * thickness 0.6 m, E = 210 GPa, ν = 0.3, uniform pressure 1 MPa on the upper face;
 * u_x = 0 on x = 0, u_y = 0 on y = 0, u_x = u_y = 0 on the outer face, u_z = 0 on the
 * outer face mid-plane line. Target: σ_yy = −5.38 MPa at point D (2, 0, 0.3) — the end of the
 * inner ellipse's major axis on the loaded face, where σ_yy is the hoop stress.
 * Tier: Scientific.
 */

import { computeQuality } from './quality';
import { extractBoundary, nodeToElements, upgradeToTet10 } from './tetMesher';
import type { TetMesh } from './types';

// Kuhn split of the unit cube (vertex index = i + 2j + 4k) into 6 tets around the 0–7 diagonal
const KUHN: [number, number, number, number][] = [
  [0, 1, 3, 7], [0, 3, 2, 7], [0, 2, 6, 7], [0, 6, 4, 7], [0, 4, 5, 7], [0, 5, 1, 7],
];

export interface MappedMeshSpec {
  n: [number, number, number];
  /** parameter (u,v,w) ∈ [0,1]³ → xyz (mm) */
  map: (u: number, v: number, w: number) => [number, number, number];
  /** face group from the parametric centroid of a boundary face */
  groupOf: (u: number, v: number, w: number) => number;
  type: 'tet4' | 'tet10';
}

export function mappedTetMesh(spec: MappedMeshSpec): TetMesh & { param: Float64Array } {
  const [nu, nv, nw] = spec.n;
  const id = (i: number, j: number, k: number) => i + (nu + 1) * (j + (nv + 1) * k);
  const nN = (nu + 1) * (nv + 1) * (nw + 1);
  const P = new Float64Array(nN * 3);
  for (let k = 0; k <= nw; k++) for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const o = id(i, j, k) * 3;
    P[o] = i / nu; P[o + 1] = j / nv; P[o + 2] = k / nw;
  }
  const E: number[] = [];
  for (let k = 0; k < nw; k++) for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const c = [0, 1, 2, 3, 4, 5, 6, 7].map((q) => id(i + (q & 1), j + ((q >> 1) & 1), k + ((q >> 2) & 1)));
    for (const t of KUHN) E.push(c[t[0]], c[t[1]], c[t[2]], c[t[3]]);
  }
  let E4 = Uint32Array.from(E);
  // orient positively in parameter space (the map is assumed orientation-preserving)
  for (let e = 0; e < E4.length / 4; e++) {
    const a = E4[e * 4], b = E4[e * 4 + 1], c = E4[e * 4 + 2], d = E4[e * 4 + 3];
    const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
    const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
    const wx = P[d * 3] - P[a * 3], wy = P[d * 3 + 1] - P[a * 3 + 1], wz = P[d * 3 + 2] - P[a * 3 + 2];
    if (ux * (vy * wz - vz * wy) - uy * (vx * wz - vz * wx) + uz * (vx * wy - vy * wx) < 0) { E4[e * 4 + 1] = c; E4[e * 4 + 2] = b; }
  }
  const bnd = extractBoundary(E4, P);
  let param: Float64Array = P;
  let elements: Uint32Array = E4;
  let faces: Uint32Array = bnd.faces;
  if (spec.type === 'tet10') {
    const up = upgradeToTet10(P, E4, bnd.faces, null, 1, nodeToElements(E4, 4, nN));
    param = up.nodes; elements = up.elements; faces = up.faces;
  }
  const npf = spec.type === 'tet10' ? 6 : 3;
  const nAll = param.length / 3;
  const X = new Float64Array(nAll * 3);
  for (let n = 0; n < nAll; n++) {
    const q = spec.map(param[n * 3], param[n * 3 + 1], param[n * 3 + 2]);
    X[n * 3] = q[0]; X[n * 3 + 1] = q[1]; X[n * 3 + 2] = q[2];
  }
  const nF = faces.length / npf;
  const G = new Int32Array(nF);
  for (let f = 0; f < nF; f++) {
    const a = faces[f * npf], b = faces[f * npf + 1], c = faces[f * npf + 2];
    G[f] = spec.groupOf(
      (param[a * 3] + param[b * 3] + param[c * 3]) / 3,
      (param[a * 3 + 1] + param[b * 3 + 1] + param[c * 3 + 1]) / 3,
      (param[a * 3 + 2] + param[b * 3 + 2] + param[c * 3 + 2]) / 3,
    );
  }
  const npe = spec.type === 'tet10' ? 10 : 4;
  return {
    type: spec.type,
    nodes: X,
    elements,
    nodesPerElement: npe,
    boundaryFaces: faces,
    nodesPerFace: npf,
    boundaryFaceGroup: G,
    boundaryFaceElement: bnd.owner,
    elementSize: 0,
    quality: computeQuality(X, elements, npe),
    param,
  };
}

/** Parametric box-face groups: 0 u=0, 1 u=1, 2 v=0, 3 v=1, 4 w=0, 5 w=1, -1 interior. */
export function boxGroupOf(u: number, v: number, w: number): number {
  const e = 1e-9;
  if (u < e) return 0;
  if (u > 1 - e) return 1;
  if (v < e) return 2;
  if (v > 1 - e) return 3;
  if (w < e) return 4;
  if (w > 1 - e) return 5;
  return -1;
}

/** Bar [0,L]×[−h/2,h/2]×[−b/2,b/2]; groups: 0 root x=0, 1 tip x=L, 2..5 sides. */
export function cantileverMesh(L: number, h: number, b: number, n: [number, number, number], type: 'tet4' | 'tet10') {
  return mappedTetMesh({ n, type, map: (u, v, w) => [u * L, (v - 0.5) * h, (w - 0.5) * b], groupOf: boxGroupOf });
}

export const LE10 = {
  inner: [2000, 1000] as const,
  outer: [3250, 2750] as const,
  thickness: 600,
  E: 210000,
  nu: 0.3,
  pressure: 1,
  targetSyyD: -5.38,
  pointD: [2000, 0, 300] as const,
};

/**
 * LE10 quarter plate. u = radial (inner → outer), v = angle (θ = 0 on y = 0 → π/2 on x = 0),
 * w = thickness (z = −300 → +300). Groups: 0 inner, 1 outer, 2 y=0 face, 3 x=0 face,
 * 4 bottom, 5 top.
 */
export function nafemsLE10Mesh(n: [number, number, number], type: 'tet4' | 'tet10' = 'tet10') {
  const [a0, b0] = LE10.inner;
  const [a1, b1] = LE10.outer;
  return mappedTetMesh({
    n, type, groupOf: boxGroupOf,
    map: (u, v, w) => {
      const th = (v * Math.PI) / 2;
      const xi = a0 * Math.cos(th), yi = b0 * Math.sin(th);
      const xo = a1 * Math.cos(th), yo = b1 * Math.sin(th);
      return [xi + u * (xo - xi), yi + u * (yo - yi), (w - 0.5) * LE10.thickness];
    },
  });
}
