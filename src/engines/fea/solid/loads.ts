/**
 * Boundary conditions → nodal load vector and constrained dofs.
 *
 * Surface tractions are integrated consistently over the boundary faces (Tri3 / Tri6) with
 * the 7-point degree-5 Dunavant rule (Dunavant 1985, IJNME 21:1129). Remote loads use a
 * distributing (RBE3-like) coupling: t(x) = F/A + ω × (x − c), ω = J⁻¹ M_c,
 * J = ∫ (|r|² I − r rᵀ) dA, which reproduces the resultant force F and moment M exactly.
 * Bearing loads use a cosine pressure over the half of the hole facing the load
 * (Hertz-free bolt-bearing idealisation, cf. Bickford, "An Introduction to the Design and
 * Behavior of Bolted Joints", 4th ed., §5). Tier: Scientific.
 */

import { elementBodyForce, makeWorkspace } from './elements';
import type { LoadSpec, SolidMaterial, TetMesh, Vec3 } from './types';

// Dunavant degree-5, 7 points: [L1, L2, L3, weight] (weights sum to 1)
const A1 = 0.0597158717, B1 = 0.4701420641, W1 = 0.1323941527;
const A2 = 0.7974269853, B2 = 0.1012865073, W2 = 0.1259391805;
const TRI7: [number, number, number, number][] = [
  [1 / 3, 1 / 3, 1 / 3, 0.225],
  [A1, B1, B1, W1], [B1, A1, B1, W1], [B1, B1, A1, W1],
  [A2, B2, B2, W2], [B2, A2, B2, W2], [B2, B2, A2, W2],
];

export interface FacePoint {
  /** global node ids of the face */
  nodes: Uint32Array | number[];
  /** shape function values at the point */
  N: Float64Array;
  x: Vec3;
  /** unit outward normal */
  n: Vec3;
  /** integration weight × area Jacobian (so Σ w = face area) */
  w: number;
}

/** Iterate the quadrature points of every boundary face whose group is in `groups`. */
export function forEachFacePoint(mesh: TetMesh, groups: Set<number>, cb: (p: FacePoint) => void): void {
  const { boundaryFaces: F, nodesPerFace: npf, boundaryFaceGroup: G, nodes: X } = mesh;
  const nF = G.length;
  const N = new Float64Array(npf);
  const dNs = new Float64Array(npf);
  const dNt = new Float64Array(npf);
  const ids = new Array<number>(npf);
  for (let f = 0; f < nF; f++) {
    if (!groups.has(G[f])) continue;
    for (let k = 0; k < npf; k++) ids[k] = F[f * npf + k];
    for (const [l1, l2, l3, wq] of TRI7) {
      // parametric s = L2, t = L3 ; L1 = 1 − s − t
      if (npf === 3) {
        N[0] = l1; N[1] = l2; N[2] = l3;
        dNs[0] = -1; dNs[1] = 1; dNs[2] = 0;
        dNt[0] = -1; dNt[1] = 0; dNt[2] = 1;
      } else {
        N[0] = l1 * (2 * l1 - 1); N[1] = l2 * (2 * l2 - 1); N[2] = l3 * (2 * l3 - 1);
        N[3] = 4 * l1 * l2; N[4] = 4 * l2 * l3; N[5] = 4 * l3 * l1;
        dNs[0] = -(4 * l1 - 1); dNs[1] = 4 * l2 - 1; dNs[2] = 0;
        dNs[3] = 4 * (l1 - l2); dNs[4] = 4 * l3; dNs[5] = -4 * l3;
        dNt[0] = -(4 * l1 - 1); dNt[1] = 0; dNt[2] = 4 * l3 - 1;
        dNt[3] = -4 * l2; dNt[4] = 4 * l2; dNt[5] = 4 * (l1 - l3);
      }
      let x = 0, y = 0, z = 0, sx = 0, sy = 0, sz = 0, tx = 0, ty = 0, tz = 0;
      for (let k = 0; k < npf; k++) {
        const o = ids[k] * 3;
        x += N[k] * X[o]; y += N[k] * X[o + 1]; z += N[k] * X[o + 2];
        sx += dNs[k] * X[o]; sy += dNs[k] * X[o + 1]; sz += dNs[k] * X[o + 2];
        tx += dNt[k] * X[o]; ty += dNt[k] * X[o + 1]; tz += dNt[k] * X[o + 2];
      }
      const nx = sy * tz - sz * ty, ny = sz * tx - sx * tz, nz = sx * ty - sy * tx;
      const J = Math.hypot(nx, ny, nz);
      if (J === 0) continue;
      cb({ nodes: ids, N, x: [x, y, z], n: [nx / J, ny / J, nz / J], w: wq * J * 0.5 });
    }
  }
}

export interface AssembledLoads {
  /** nodal force vector (3 per node), N */
  f: Float64Array;
  /** 1 for constrained dofs */
  fixed: Uint8Array;
  /** resultant of all applied loads, N */
  resultant: Vec3;
  warnings: string[];
}

function add(f: Float64Array, nodes: ArrayLike<number>, N: Float64Array, t: Vec3, w: number): void {
  for (let k = 0; k < N.length; k++) {
    const o = nodes[k] * 3;
    const s = N[k] * w;
    f[o] += s * t[0]; f[o + 1] += s * t[1]; f[o + 2] += s * t[2];
  }
}

export function groupArea(mesh: TetMesh, groups: Set<number>): { area: number; centroid: Vec3 } {
  let area = 0, cx = 0, cy = 0, cz = 0;
  forEachFacePoint(mesh, groups, (p) => { area += p.w; cx += p.w * p.x[0]; cy += p.w * p.x[1]; cz += p.w * p.x[2]; });
  return { area, centroid: area > 0 ? [cx / area, cy / area, cz / area] : [0, 0, 0] };
}

export function assembleLoads(mesh: TetMesh, material: SolidMaterial, loads: LoadSpec[], bodyMaterials?: SolidMaterial[]): AssembledLoads {
  const nN = mesh.nodes.length / 3;
  const f = new Float64Array(nN * 3);
  const fixed = new Uint8Array(nN * 3);
  const warnings: string[] = [];
  const npf = mesh.nodesPerFace;

  for (const L of loads) {
    if (L.kind === 'gravity') {
      const rhoOf = (e: number) => ((mesh.elementBody && bodyMaterials?.[mesh.elementBody[e]]) || material).density * 1e-9; // g/cm³ → t/mm³
      const b: Vec3 = [0, 0, 0];
      const npe = mesh.nodesPerElement;
      const xe = new Float64Array(npe * 3);
      const fe = new Float64Array(npe * 3);
      const ws = makeWorkspace();
      const nE = mesh.elements.length / npe;
      for (let e = 0; e < nE; e++) {
        for (let k = 0; k < npe; k++) {
          const n = mesh.elements[e * npe + k];
          xe[k * 3] = mesh.nodes[n * 3]; xe[k * 3 + 1] = mesh.nodes[n * 3 + 1]; xe[k * 3 + 2] = mesh.nodes[n * 3 + 2];
        }
        fe.fill(0);
        const rho = rhoOf(e);
        b[0] = rho * L.acceleration[0]; b[1] = rho * L.acceleration[1]; b[2] = rho * L.acceleration[2];
        elementBodyForce(xe, npe, b, fe, ws);
        for (let k = 0; k < npe; k++) {
          const o = mesh.elements[e * npe + k] * 3;
          f[o] += fe[k * 3]; f[o + 1] += fe[k * 3 + 1]; f[o + 2] += fe[k * 3 + 2];
        }
      }
      continue;
    }
    if (L.kind === 'support') {
      const gs = new Set(L.groups);
      const mark = (n: number) => { for (let c = 0; c < 3; c++) if (L.fix[c]) fixed[n * 3 + c] = 1; };
      for (let fi = 0; fi < mesh.boundaryFaceGroup.length; fi++) {
        if (!gs.has(mesh.boundaryFaceGroup[fi])) continue;
        for (let k = 0; k < npf; k++) mark(mesh.boundaryFaces[fi * npf + k]);
      }
      for (const n of L.nodes ?? []) mark(n);
      continue;
    }
    const groups = new Set(L.groups);
    if (groups.size === 0) { warnings.push(`${L.kind} "${L.id}" has no faces selected and was ignored.`); continue; }
    if (L.kind === 'fixed') {
      let count = 0;
      for (let fi = 0; fi < mesh.boundaryFaceGroup.length; fi++) {
        if (!groups.has(mesh.boundaryFaceGroup[fi])) continue;
        for (let k = 0; k < npf; k++) {
          const o = mesh.boundaryFaces[fi * npf + k] * 3;
          if (!fixed[o]) count++;
          fixed[o] = 1; fixed[o + 1] = 1; fixed[o + 2] = 1;
        }
      }
      if (count === 0) warnings.push(`Fixed support "${L.id}": the selected faces have no mesh nodes.`);
      continue;
    }
    const { area, centroid } = groupArea(mesh, groups);
    if (!(area > 0)) { warnings.push(`${L.kind} "${L.id}": selected faces have zero area.`); continue; }
    if (L.kind === 'force') {
      const t: Vec3 = [L.force[0] / area, L.force[1] / area, L.force[2] / area];
      forEachFacePoint(mesh, groups, (p) => add(f, p.nodes, p.N, t, p.w));
    } else if (L.kind === 'pressure') {
      forEachFacePoint(mesh, groups, (p) => add(f, p.nodes, p.N, [-L.pressure * p.n[0], -L.pressure * p.n[1], -L.pressure * p.n[2]], p.w));
    } else if (L.kind === 'remote') {
      const c = centroid;
      // moment of the remote load about the face centroid: M_c = M + (P − c) × F
      const d: Vec3 = [L.point[0] - c[0], L.point[1] - c[1], L.point[2] - c[2]];
      const Mc: Vec3 = [
        L.moment[0] + d[1] * L.force[2] - d[2] * L.force[1],
        L.moment[1] + d[2] * L.force[0] - d[0] * L.force[2],
        L.moment[2] + d[0] * L.force[1] - d[1] * L.force[0],
      ];
      // J = ∫ (|r|² I − r rᵀ) dA
      let jxx = 0, jyy = 0, jzz = 0, jxy = 0, jyz = 0, jzx = 0;
      forEachFacePoint(mesh, groups, (p) => {
        const rx = p.x[0] - c[0], ry = p.x[1] - c[1], rz = p.x[2] - c[2];
        const r2 = rx * rx + ry * ry + rz * rz;
        jxx += p.w * (r2 - rx * rx); jyy += p.w * (r2 - ry * ry); jzz += p.w * (r2 - rz * rz);
        jxy -= p.w * rx * ry; jyz -= p.w * ry * rz; jzx -= p.w * rz * rx;
      });
      const om = solveSym3(jxx, jxy, jzx, jyy, jyz, jzz, Mc);
      if (!om) { warnings.push(`Remote load "${L.id}": the faces cannot carry a moment (degenerate selection).`); continue; }
      forEachFacePoint(mesh, groups, (p) => {
        const rx = p.x[0] - c[0], ry = p.x[1] - c[1], rz = p.x[2] - c[2];
        const t: Vec3 = [
          L.force[0] / area + om[1] * rz - om[2] * ry,
          L.force[1] / area + om[2] * rx - om[0] * rz,
          L.force[2] / area + om[0] * ry - om[1] * rx,
        ];
        add(f, p.nodes, p.N, t, p.w);
      });
    } else if (L.kind === 'bearing') {
      const mag = Math.hypot(L.force[0], L.force[1], L.force[2]);
      if (mag === 0) continue;
      const d: Vec3 = [L.force[0] / mag, L.force[1] / mag, L.force[2] / mag];
      let S = 0;
      forEachFacePoint(mesh, groups, (p) => {
        const c = -(p.n[0] * d[0] + p.n[1] * d[1] + p.n[2] * d[2]);
        if (c > 0) S += p.w * c * c;
      });
      if (!(S > 0)) { warnings.push(`Bearing load "${L.id}": no face of the selection faces the load direction.`); continue; }
      const p0 = mag / S;
      // the faceted hole is not exactly symmetric: remove the small transverse resultant with a
      // uniform shear over the loaded half so the resultant equals F exactly
      let A = 0;
      const R: Vec3 = [0, 0, 0];
      forEachFacePoint(mesh, groups, (p) => {
        const c = -(p.n[0] * d[0] + p.n[1] * d[1] + p.n[2] * d[2]);
        if (c <= 0) return;
        A += p.w;
        for (let i = 0; i < 3; i++) R[i] += -p0 * c * p.n[i] * p.w;
      });
      const corr: Vec3 = [(L.force[0] - R[0]) / A, (L.force[1] - R[1]) / A, (L.force[2] - R[2]) / A];
      forEachFacePoint(mesh, groups, (p) => {
        const c = -(p.n[0] * d[0] + p.n[1] * d[1] + p.n[2] * d[2]);
        if (c <= 0) return;
        const q = p0 * c;
        add(f, p.nodes, p.N, [-q * p.n[0] + corr[0], -q * p.n[1] + corr[1], -q * p.n[2] + corr[2]], p.w);
      });
    }
  }
  let rx = 0, ry = 0, rz = 0;
  for (let i = 0; i < nN; i++) { rx += f[i * 3]; ry += f[i * 3 + 1]; rz += f[i * 3 + 2]; }
  return { f, fixed, resultant: [rx, ry, rz], warnings };
}

function solveSym3(a: number, b: number, c: number, d: number, e: number, g: number, r: Vec3): Vec3 | null {
  // [[a b c][b d e][c e g]] x = r
  const A = d * g - e * e, B = c * e - b * g, C = b * e - c * d;
  const det = a * A + b * B + c * C;
  if (!(Math.abs(det) > 1e-30 * Math.max(1, Math.abs(a * d * g)))) return null;
  const D = a * g - c * c, E = b * c - a * e, F = a * d - b * b;
  return [
    (A * r[0] + B * r[1] + C * r[2]) / det,
    (B * r[0] + D * r[1] + E * r[2]) / det,
    (C * r[0] + E * r[1] + F * r[2]) / det,
  ];
}
