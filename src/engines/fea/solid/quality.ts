/**
 * Tetrahedron quality metrics.
 *
 * Scaled Jacobian and aspect ratio follow the Verdict library definitions
 * (Stimpson, Ernst, Knupp, Pébay, Thompson — "The Verdict Geometric Quality Library",
 * Sandia SAND2007-1751, §6 tetrahedra). Tier: Scientific.
 */

import type { MeshQuality } from './types';
import { TET10_GAUSS, tet10Jacobian } from './elements';

/** Signed volume of tet (a,b,c,d) from flat coordinates. */
export function tetVolume(X: Float64Array, a: number, b: number, c: number, d: number): number {
  const ax = X[a * 3], ay = X[a * 3 + 1], az = X[a * 3 + 2];
  const ux = X[b * 3] - ax, uy = X[b * 3 + 1] - ay, uz = X[b * 3 + 2] - az;
  const vx = X[c * 3] - ax, vy = X[c * 3 + 1] - ay, vz = X[c * 3 + 2] - az;
  const wx = X[d * 3] - ax, wy = X[d * 3 + 1] - ay, wz = X[d * 3 + 2] - az;
  return (ux * (vy * wz - vz * wy) - uy * (vx * wz - vz * wx) + uz * (vx * wy - vy * wx)) / 6;
}

function len(X: Float64Array, a: number, b: number): number {
  return Math.hypot(X[b * 3] - X[a * 3], X[b * 3 + 1] - X[a * 3 + 1], X[b * 3 + 2] - X[a * 3 + 2]);
}

function triArea(X: Float64Array, a: number, b: number, c: number): number {
  const ux = X[b * 3] - X[a * 3], uy = X[b * 3 + 1] - X[a * 3 + 1], uz = X[b * 3 + 2] - X[a * 3 + 2];
  const vx = X[c * 3] - X[a * 3], vy = X[c * 3 + 1] - X[a * 3 + 1], vz = X[c * 3 + 2] - X[a * 3 + 2];
  return 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
}

/** Verdict scaled Jacobian of a linear tet: 1 regular, 0 degenerate, < 0 inverted. */
export function scaledJacobian(X: Float64Array, a: number, b: number, c: number, d: number): number {
  const j = 6 * tetVolume(X, a, b, c, d);
  const L0 = len(X, a, b), L1 = len(X, b, c), L2 = len(X, c, a);
  const L3 = len(X, a, d), L4 = len(X, b, d), L5 = len(X, c, d);
  const lam = Math.max(L0 * L2 * L3, L0 * L1 * L4, L1 * L2 * L5, L3 * L4 * L5);
  if (lam <= 0) return 0;
  return Math.max(-1, Math.min(1, (j * Math.SQRT2) / lam));
}

/** Verdict aspect ratio L_max / (2·√6·r_in): 1 regular, grows without bound. */
export function aspectRatio(X: Float64Array, a: number, b: number, c: number, d: number): number {
  const V = tetVolume(X, a, b, c, d);
  if (V <= 0) return Infinity;
  const A = triArea(X, a, b, c) + triArea(X, a, b, d) + triArea(X, a, c, d) + triArea(X, b, c, d);
  const rIn = (3 * V) / A;
  const Lmax = Math.max(len(X, a, b), len(X, b, c), len(X, c, a), len(X, a, d), len(X, b, d), len(X, c, d));
  return Lmax / (2 * Math.sqrt(6) * rIn);
}

export function computeQuality(nodes: Float64Array, elements: Uint32Array, npe: 4 | 10): MeshQuality {
  const nE = elements.length / npe;
  let minSJ = Infinity, sumSJ = 0, maxAR = 0, sumAR = 0, poor = 0, inverted = 0, volume = 0;
  let minJR = 1;
  const hist = new Array(10).fill(0);
  const xe = new Float64Array(30);
  for (let e = 0; e < nE; e++) {
    const o = e * npe;
    const a = elements[o], b = elements[o + 1], c = elements[o + 2], d = elements[o + 3];
    const sj = scaledJacobian(nodes, a, b, c, d);
    const ar = aspectRatio(nodes, a, b, c, d);
    const v = tetVolume(nodes, a, b, c, d);
    volume += v;
    if (sj < minSJ) minSJ = sj;
    sumSJ += sj;
    if (Number.isFinite(ar)) { if (ar > maxAR) maxAR = ar; sumAR += ar; }
    if (sj <= 0) inverted++;
    if (sj < 0.1 || ar > 10) poor++;
    hist[Math.max(0, Math.min(9, Math.floor(sj * 10)))]++;
    if (npe === 10) {
      for (let k = 0; k < 10; k++) {
        const n = elements[o + k];
        xe[k * 3] = nodes[n * 3]; xe[k * 3 + 1] = nodes[n * 3 + 1]; xe[k * 3 + 2] = nodes[n * 3 + 2];
      }
      let jmin = Infinity, jmax = -Infinity;
      for (let g = 0; g < 4; g++) {
        const dj = tet10Jacobian(xe, TET10_GAUSS[g]);
        if (dj < jmin) jmin = dj;
        if (dj > jmax) jmax = dj;
      }
      for (const L of CORNERS) {
        const dj = tet10Jacobian(xe, L);
        if (dj < jmin) jmin = dj;
        if (dj > jmax) jmax = dj;
      }
      const r = jmax > 0 ? jmin / jmax : -1;
      if (r < minJR) minJR = r;
      if (r <= 0 && sj > 0) inverted++;
    }
  }
  return {
    elements: nE,
    nodes: nodes.length / 3,
    minScaledJacobian: nE ? minSJ : 0,
    meanScaledJacobian: nE ? sumSJ / nE : 0,
    maxAspectRatio: maxAR,
    meanAspectRatio: nE ? sumAR / nE : 0,
    minJacobianRatio: minJR,
    poorElements: poor,
    invertedElements: inverted,
    sjHistogram: hist,
    volume,
  };
}

const CORNERS: [number, number, number, number][] = [
  [1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1],
];
