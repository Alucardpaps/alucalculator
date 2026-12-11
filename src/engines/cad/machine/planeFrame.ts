/**
 * Linear plane frame / truss solver (direct stiffness method).
 *
 * Scientific tier: Euler-Bernoulli beam elements and pin-jointed bars, first
 * order theory, after Przemieniecki, Theory of Matrix Structural Analysis.
 * Units N, mm, MPa. Pure functions.
 */

import { E_STEEL } from './machineCalc';

export interface FrameNode { x: number; y: number; fix?: { x?: boolean; y?: boolean; r?: boolean } }
export interface FrameElement {
  a: number;
  b: number;
  A: number;
  /** Second moment of area; without it the element is a pin-jointed bar. */
  I?: number;
}
export interface FrameLoad {
  /** Node forces: node, Fx, Fy, M (counter-clockwise). */
  nodes?: [number, number, number, number?][];
  /** Uniform loads on beam elements, N per mm of element length, global directions. */
  spans?: [number, number, number][];
}
export interface ElementForces {
  /** Axial force, tension positive. */
  N: number;
  /** Largest bending moment, sign removed. */
  M: number;
  V: number;
}
export interface FrameResult { u: [number, number, number][]; el: ElementForces[]; reactions: [number, number, number][] }

/** Gauss elimination with partial pivoting for several right-hand sides; null when the system is a mechanism. */
function solve(K: number[][], F: number[][]): number[][] | null {
  const n = K.length;
  const m = F.length;
  const a = K.map((row, i) => [...row, ...F.map((f) => f[i])]);
  const scale = Math.max(...K.map((r, i) => Math.abs(r[i])), 1);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    if (Math.abs(a[p][c]) < scale * 1e-13) return null;
    [a[c], a[p]] = [a[p], a[c]];
    for (let r = c + 1; r < n; r++) {
      const k = a[r][c] / a[c][c];
      if (k === 0) continue;
      for (let j = c; j < n + m; j++) a[r][j] -= k * a[c][j];
    }
  }
  return F.map((_, q) => {
    const x = new Array<number>(n).fill(0);
    for (let i = n - 1; i >= 0; i--) {
      let s = a[i][n + q];
      for (let j = i + 1; j < n; j++) s -= a[i][j] * x[j];
      x[i] = s / a[i][i];
    }
    return x;
  });
}

/** Solves all load cases with one stiffness matrix; null when the structure is unstable. */
export function solveFrame(nodes: FrameNode[], elements: FrameElement[], loads: FrameLoad[], E = E_STEEL): FrameResult[] | null {
  const size = nodes.length * 3;
  const rotates = nodes.map((_, i) => elements.some((e) => e.I && (e.a === i || e.b === i)));
  const fixed = nodes.flatMap((n, i) => [Boolean(n.fix?.x), Boolean(n.fix?.y), Boolean(n.fix?.r) || !rotates[i]]);
  const free = [...Array(size).keys()].filter((i) => !fixed[i]);
  const K = Array.from({ length: size }, () => new Array<number>(size).fill(0));

  const data = elements.map((e) => {
    const [p, q] = [nodes[e.a], nodes[e.b]];
    const L = Math.hypot(q.x - p.x, q.y - p.y);
    const [c, s] = [(q.x - p.x) / L, (q.y - p.y) / L];
    const ea = (E * e.A) / L;
    const ei = e.I ? E * e.I : 0;
    const [k1, k2, k3, k4] = [(12 * ei) / L ** 3, (6 * ei) / L ** 2, (4 * ei) / L, (2 * ei) / L];
    const local = [
      [ea, 0, 0, -ea, 0, 0], [0, k1, k2, 0, -k1, k2], [0, k2, k3, 0, -k2, k4],
      [-ea, 0, 0, ea, 0, 0], [0, -k1, -k2, 0, k1, -k2], [0, k2, k4, 0, -k2, k3],
    ];
    const T = [[c, s, 0, 0, 0, 0], [-s, c, 0, 0, 0, 0], [0, 0, 1, 0, 0, 0], [0, 0, 0, c, s, 0], [0, 0, 0, -s, c, 0], [0, 0, 0, 0, 0, 1]];
    const dof = [0, 1, 2].map((k) => e.a * 3 + k).concat([0, 1, 2].map((k) => e.b * 3 + k));
    const kT = local.map((row) => T[0].map((_, j) => row.reduce((sum, v, k) => sum + v * T[k][j], 0)));
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
      let v = 0;
      for (let k = 0; k < 6; k++) v += T[k][i] * kT[k][j];
      K[dof[i]][dof[j]] += v;
    }
    return { L, c, s, kT, T, dof };
  });

  const fef = loads.map((load) => {
    const out = new Map<number, number[]>();
    for (const [i, wx, wy] of load.spans ?? []) {
      const { L, c, s } = data[i];
      const [ax, tr] = [wx * c + wy * s, -wx * s + wy * c];
      const f = [(-ax * L) / 2, (-tr * L) / 2, (-tr * L * L) / 12, (-ax * L) / 2, (-tr * L) / 2, (tr * L * L) / 12];
      const old = out.get(i);
      out.set(i, old ? old.map((v, k) => v + f[k]) : f);
    }
    return out;
  });
  const F = loads.map((load, q) => {
    const f = new Array<number>(size).fill(0);
    for (const [n, fx, fy, m] of load.nodes ?? []) { f[n * 3] += fx; f[n * 3 + 1] += fy; f[n * 3 + 2] += m ?? 0; }
    fef[q].forEach((v, i) => {
      const { T, dof } = data[i];
      dof.forEach((d, j) => { for (let k = 0; k < 6; k++) f[d] -= T[k][j] * v[k]; });
    });
    return f;
  });
  const x = solve(free.map((i) => free.map((j) => K[i][j])), F.map((f) => free.map((i) => f[i])));
  if (!x) return null;

  return loads.map((load, q) => {
    const d = new Array<number>(size).fill(0);
    free.forEach((i, k) => { d[i] = x[q][k]; });
    const el = data.map(({ kT, dof, L }, i): ElementForces => {
      const f0 = fef[q].get(i) ?? [0, 0, 0, 0, 0, 0];
      const f = kT.map((row, k) => row.reduce((sum, v, j) => sum + v * d[dof[j]], 0) + f0[k]);
      // Moment inside the element: where the shear changes sign
      const w = (f[1] + f[4]) / L;
      const at = w !== 0 ? f[1] / w : -1;
      const inside = at > 0 && at < L ? Math.abs(f[2] - (f[1] * at) / 2) : 0;
      return { N: (f[3] - f[0]) / 2, M: Math.max(Math.abs(f[2]), Math.abs(f[5]), inside), V: Math.max(Math.abs(f[1]), Math.abs(f[4])) };
    });
    const reactions = nodes.map((n, i): [number, number, number] => {
      if (!n.fix) return [0, 0, 0];
      return [0, 1, 2].map((k) => (fixed[i * 3 + k] ? K[i * 3 + k].reduce((sum, v, j) => sum + v * d[j], 0) - F[q][i * 3 + k] : 0)) as [number, number, number];
    });
    return { u: nodes.map((_, i) => [d[i * 3], d[i * 3 + 1], d[i * 3 + 2]] as [number, number, number]), el, reactions };
  });
}
