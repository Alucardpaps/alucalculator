/**
 * Linear-static solid FE analysis: assemble K (Tet4/Tet10, isotropic), apply loads and
 * supports, solve K u = f with PCG, recover nodal stresses, reactions and the safety factor.
 *
 * Methodology: displacement-based finite elements — Zienkiewicz, Taylor & Zhu,
 * "The Finite Element Method: Its Basis and Fundamentals", 7th ed. (2013), ch. 6 & 8.
 * Nodal stresses by volume-weighted averaging of element-node values (§14, simple
 * averaging recovery). Verified against NAFEMS LE10 and an Euler–Bernoulli cantilever
 * convergence study in src/tests/fea-solid-benchmarks.test.ts. Tier: Scientific.
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { buildEngineMetadata } from '@/lib/calculations/engineTrace';
import {
  TET10_NODE_BARY, elementStiffness, elementStress, elementThermalLoad, lame, makeWorkspace, principalStresses, vonMises,
} from './elements';
import { assembleLoads } from './loads';
import {
  applyHomogeneousDirichlet, blockIndex, buildPattern, makeBlockJacobi, makeIc0, nodeAdjacency, pcg, rcmOrder,
} from './sparse';
import { adjacencyWithTies } from './assembly';
import type { ProgressFn, SolidMaterial, StaticProblem, StaticResult, Vec3 } from './types';

export const SOLID_FEA_ENGINE_VERSION = '1.0.0';

export class SolveError extends Error {
  constructor(message: string) { super(message); this.name = 'SolveError'; }
}

export function solveStatic(problem: StaticProblem, onProgress?: ProgressFn): StaticResult & { metadata: EngineMetadata } {
  const t0 = Date.now();
  const progress = onProgress ?? (() => {});
  const { mesh, material, loads } = problem;
  const opts = problem.options ?? {};
  const npe = mesh.nodesPerElement;
  const nN = mesh.nodes.length / 3;
  const nE = mesh.elements.length / npe;
  const warnings: string[] = [];
  const bodyMats: SolidMaterial[] = mesh.bodies && problem.bodyMaterials?.length ? mesh.bodies.map((_, i) => problem.bodyMaterials![i] ?? material) : [material];
  for (const bm of bodyMats) if (!(bm.E > 0) || !(bm.nu > -1 && bm.nu < 0.5)) throw new SolveError(`Material "${bm.name}" needs E > 0 and −1 < ν < 0.5.`);
  const bodyOf = (e: number) => (mesh.elementBody && bodyMats.length > 1 ? mesh.elementBody[e] : 0);
  const lames = bodyMats.map((bm) => lame(bm.E, bm.nu));
  const alphaOf = (e: number) => problem.thermal?.alphaByBody?.[mesh.elementBody?.[e] ?? 0] ?? problem.thermal?.alpha ?? 0;

  // ── loads & supports ───────────────────────────────────────────────────
  const L = assembleLoads(mesh, material, loads, bodyMats.length > 1 ? bodyMats : undefined);
  warnings.push(...L.warnings);
  let nFixed = 0;
  for (let i = 0; i < L.fixed.length; i++) nFixed += L.fixed[i];
  if (nFixed === 0) throw new SolveError('Add at least one fixed support — without it the part can move freely and the problem has no unique solution.');
  const fmag = Math.hypot(...L.resultant);
  const th = problem.thermal;
  if (th) {
    // initial-strain load α·(T − Tref); self-equilibrated, so the resultant is unchanged
    const xe0 = new Float64Array(npe * 3), te0 = new Float64Array(npe), fe0 = new Float64Array(npe * 3);
    const ws0 = makeWorkspace();
    for (let e = 0; e < nE; e++) {
      for (let k = 0; k < npe; k++) {
        const n = mesh.elements[e * npe + k];
        xe0[k * 3] = mesh.nodes[n * 3]; xe0[k * 3 + 1] = mesh.nodes[n * 3 + 1]; xe0[k * 3 + 2] = mesh.nodes[n * 3 + 2];
        te0[k] = th.temperature[n];
      }
      fe0.fill(0);
      elementThermalLoad(xe0, npe, te0, th.reference, alphaOf(e), lames[bodyOf(e)], fe0, ws0);
      for (let k = 0; k < npe; k++) {
        const o = mesh.elements[e * npe + k] * 3;
        L.f[o] += fe0[k * 3]; L.f[o + 1] += fe0[k * 3 + 1]; L.f[o + 2] += fe0[k * 3 + 2];
      }
    }
  }

  // ── ordering & pattern ─────────────────────────────────────────────────
  progress({ phase: 'assemble', fraction: 0, message: 'ordering' });
  const { ptr, adj } = adjacencyWithTies(nodeAdjacency(mesh.elements, npe, nN), nN, mesh.ties);
  const order = rcmOrder(nN, ptr, adj);
  const perm = new Int32Array(nN);
  for (let i = 0; i < nN; i++) perm[order[i]] = i;
  const K = buildPattern(nN, ptr, adj, perm, order);

  // ── assembly ──────────────────────────────────────────────────────────
  const ws = makeWorkspace();
  const nd = npe * 3;
  const Ke = new Float64Array(nd * nd);
  const xe = new Float64Array(nd);
  const gid = new Int32Array(npe);
  const step = Math.max(1, Math.floor(nE / 20));
  let negative = 0;
  for (let e = 0; e < nE; e++) {
    for (let k = 0; k < npe; k++) {
      const n = mesh.elements[e * npe + k];
      xe[k * 3] = mesh.nodes[n * 3]; xe[k * 3 + 1] = mesh.nodes[n * 3 + 1]; xe[k * 3 + 2] = mesh.nodes[n * 3 + 2];
      gid[k] = perm[n];
    }
    const vol = elementStiffness(xe, npe, lames[bodyOf(e)], Ke, ws);
    if (!(vol > 0)) negative++;
    for (let a = 0; a < npe; a++) {
      const ra = gid[a];
      for (let b = 0; b < npe; b++) {
        const rb = gid[b];
        if (ra > rb) continue;
        const pos = blockIndex(K, ra, rb);
        const o = pos * 9;
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) K.val[o + i * 3 + j] += Ke[(a * 3 + i) * nd + b * 3 + j];
      }
    }
    if (e % step === 0) progress({ phase: 'assemble', fraction: e / nE });
  }
  if (negative > 0) throw new SolveError(`${negative} element(s) have a non-positive Jacobian — remesh with another element size.`);

  // ── bonded-contact ties: penalty ½ k (u_s − Σ N_i u_i)², k = β·E_min·h ──
  const ties = mesh.ties;
  const tieK = ties && ties.count ? (problem.tiePenalty ?? 25) * Math.min(...bodyMats.map((bm) => bm.E)) * mesh.elementSize : 0;
  if (ties && ties.count) {
    const npf = ties.nodesPerFace;
    const ids = new Int32Array(npf + 1);
    const wts = new Float64Array(npf + 1);
    for (let t = 0; t < ties.count; t++) {
      ids[0] = perm[ties.slave[t]]; wts[0] = 1;
      for (let k = 0; k < npf; k++) { ids[k + 1] = perm[ties.master[t * npf + k]]; wts[k + 1] = -ties.weights[t * npf + k]; }
      for (let a = 0; a <= npf; a++) for (let c = 0; c <= npf; c++) {
        if (ids[a] > ids[c]) continue;
        const v = tieK * wts[a] * wts[c];
        if (v === 0) continue;
        const o = blockIndex(K, ids[a], ids[c]) * 9;
        // isotropic coupling: v·I on the 3×3 block (a diagonal block of a node with itself
        // appears once, an off-diagonal pair a≠c is stored once in the upper triangle)
        const vv = ids[a] === ids[c] && a !== c ? 2 * v : v;
        if (ids[a] === ids[c] && a > c) continue;
        K.val[o] += vv; K.val[o + 4] += vv; K.val[o + 8] += vv;
      }
    }
  }

  // ── boundary conditions in permuted numbering ─────────────────────────
  const fixedP = new Uint8Array(nN * 3);
  const b = new Float64Array(nN * 3);
  for (let i = 0; i < nN; i++) {
    const p = perm[i];
    for (let c = 0; c < 3; c++) {
      fixedP[p * 3 + c] = L.fixed[i * 3 + c];
      b[p * 3 + c] = L.fixed[i * 3 + c] ? 0 : L.f[i * 3 + c];
    }
  }
  applyHomogeneousDirichlet(K, fixedP);

  // ── solve ─────────────────────────────────────────────────────────────
  const tol = opts.tolerance ?? 1e-8;
  const maxIter = opts.maxIterations ?? Math.max(2000, Math.min(20000, Math.round(Math.sqrt(nN * 3) * 40)));
  progress({ phase: 'factor', fraction: 0, message: 'preconditioner' });
  let M = (opts.preconditioner ?? 'ic0') === 'ic0' ? makeIc0(K, (f) => progress({ phase: 'factor', fraction: f })) : null;
  if (!M) {
    if ((opts.preconditioner ?? 'ic0') === 'ic0') warnings.push('Incomplete Cholesky broke down; used block Jacobi instead.');
    M = makeBlockJacobi(K);
  } else if (M.shift > 0) {
    warnings.push(`Incomplete Cholesky needed a diagonal shift of ${M.shift}.`);
  }
  progress({ phase: 'solve', fraction: 0, iteration: 0, residual: 1 });
  const logTol = Math.log(tol);
  const sol = pcg(K, b, M, tol, maxIter, (it, rel) => {
    const f = rel > 0 ? Math.min(1, Math.max(0, Math.log(rel) / logTol)) : 1;
    progress({ phase: 'solve', fraction: f, iteration: it, residual: rel });
  });
  if (!sol.converged) {
    if (sol.residual > 1e-3) {
      throw new SolveError(
        `The solver did not converge (relative residual ${sol.residual.toExponential(1)} after ${sol.iterations} iterations). ` +
        'The supports probably do not prevent rigid-body motion (e.g. a part can still rotate) — add or enlarge a fixed support.',
      );
    }
    warnings.push(`Solver stopped at relative residual ${sol.residual.toExponential(1)} (target ${tol.toExponential(0)}).`);
  }
  const u = new Float64Array(nN * 3);
  for (let i = 0; i < nN; i++) {
    const p = perm[i];
    u[i * 3] = sol.x[p * 3]; u[i * 3 + 1] = sol.x[p * 3 + 1]; u[i * 3 + 2] = sol.x[p * 3 + 2];
  }

  // ── recovery: stresses, reactions ─────────────────────────────────────
  progress({ phase: 'recover', fraction: 0 });
  const stress = new Float64Array(nN * 6);
  const weight = new Float64Array(nN);
  const ue = new Float64Array(nd);
  const sp = new Float64Array(6);
  const reactionVec = new Float64Array(nN * 3);
  const pts = npe === 10 ? TET10_NODE_BARY : [TET10_NODE_BARY[0], TET10_NODE_BARY[1], TET10_NODE_BARY[2], TET10_NODE_BARY[3]];
  let maxElemVm = 0;
  for (let e = 0; e < nE; e++) {
    let touchesFixed = false;
    for (let k = 0; k < npe; k++) {
      const n = mesh.elements[e * npe + k];
      xe[k * 3] = mesh.nodes[n * 3]; xe[k * 3 + 1] = mesh.nodes[n * 3 + 1]; xe[k * 3 + 2] = mesh.nodes[n * 3 + 2];
      ue[k * 3] = u[n * 3]; ue[k * 3 + 1] = u[n * 3 + 1]; ue[k * 3 + 2] = u[n * 3 + 2];
      if (L.fixed[n * 3] || L.fixed[n * 3 + 1] || L.fixed[n * 3 + 2]) touchesFixed = true;
    }
    if (touchesFixed) {
      // reaction = K_e u_e at constrained dofs
      const vol = elementStiffness(xe, npe, lames[bodyOf(e)], Ke, ws);
      void vol;
      for (let a = 0; a < npe; a++) {
        const n = mesh.elements[e * npe + a];
        for (let i = 0; i < 3; i++) {
          if (!L.fixed[n * 3 + i]) continue;
          let s = 0;
          const row = (a * 3 + i) * nd;
          for (let j = 0; j < nd; j++) s += Ke[row + j] * ue[j];
          reactionVec[n * 3 + i] += s;
        }
      }
    }
    // element volume for weighting (corner tet)
    const w = elementVolume(xe);
    for (let k = 0; k < npe; k++) {
      const m = lames[bodyOf(e)];
      elementStress(xe, npe, ue, m, pts[k], sp, 0, ws);
      if (th) {
        // σ = D (ε − α ΔT I): subtract (3λ+2μ) α ΔT from the normal stresses at this node
        const s0 = (3 * m.lambda + 2 * m.mu) * alphaOf(e) * (th.temperature[mesh.elements[e * npe + k]] - th.reference);
        sp[0] -= s0; sp[1] -= s0; sp[2] -= s0;
      }
      const vm = vonMises(sp);
      if (vm > maxElemVm) maxElemVm = vm;
      const n = mesh.elements[e * npe + k];
      for (let c = 0; c < 6; c++) stress[n * 6 + c] += w * sp[c];
      weight[n] += w;
    }
    if (e % step === 0) progress({ phase: 'recover', fraction: e / nE });
  }
  const vmArr = new Float64Array(nN);
  const principal = new Float64Array(nN * 3);
  let maxVm = 0, maxVmNode = 0, maxDisp = 0, maxDispNode = 0;
  for (let n = 0; n < nN; n++) {
    const w = weight[n] > 0 ? 1 / weight[n] : 0;
    for (let c = 0; c < 6; c++) stress[n * 6 + c] *= w;
    const vm = vonMises(stress, n * 6);
    vmArr[n] = vm;
    principalStresses(stress, n * 6, principal, n * 3);
    if (vm > maxVm) { maxVm = vm; maxVmNode = n; }
    const d = Math.hypot(u[n * 3], u[n * 3 + 1], u[n * 3 + 2]);
    if (d > maxDisp) { maxDisp = d; maxDispNode = n; }
  }
  // tie forces acting on constrained nodes belong to the reactions too
  if (ties && ties.count) {
    const npf = ties.nodesPerFace;
    for (let t = 0; t < ties.count; t++) {
      const s = ties.slave[t];
      for (let i = 0; i < 3; i++) {
        let gap = u[s * 3 + i];
        for (let k = 0; k < npf; k++) gap -= ties.weights[t * npf + k] * u[ties.master[t * npf + k] * 3 + i];
        const g = tieK * gap;
        if (L.fixed[s * 3 + i]) reactionVec[s * 3 + i] += g;
        for (let k = 0; k < npf; k++) {
          const mm = ties.master[t * npf + k];
          if (L.fixed[mm * 3 + i]) reactionVec[mm * 3 + i] -= ties.weights[t * npf + k] * g;
        }
      }
    }
  }
  // reactions: R = K u − f on constrained dofs
  const R: Vec3 = [0, 0, 0];
  for (let n = 0; n < nN; n++) for (let i = 0; i < 3; i++) {
    if (L.fixed[n * 3 + i]) R[i] += reactionVec[n * 3 + i] - L.f[n * 3 + i];
  }
  const eqErr = fmag > 0 ? Math.hypot(L.resultant[0] + R[0], L.resultant[1] + R[1], L.resultant[2] + R[2]) / fmag : 0;
  if (fmag > 0 && eqErr > 1e-3) warnings.push(`Equilibrium check: applied loads and reactions differ by ${(eqErr * 100).toFixed(2)} %.`);
  if (mesh.quality.poorElements > 0) warnings.push(`${mesh.quality.poorElements} poorly shaped element(s); local stresses next to them are less reliable.`);
  let minSF = Infinity;
  if (mesh.nodeBody && bodyMats.length > 1) {
    for (let n = 0; n < nN; n++) if (vmArr[n] > 0) minSF = Math.min(minSF, bodyMats[mesh.nodeBody[n]].yieldStrength / vmArr[n]);
  } else if (maxVm > 0) minSF = material.yieldStrength / maxVm;
  if (ties && ties.count === 0 && (mesh.bodies?.length ?? 1) > 1) warnings.push('No bonded contact was found between the parts: each part must be supported on its own.');

  const result: StaticResult = {
    displacement: u,
    stress,
    vonMises: vmArr,
    principal,
    maxElementVonMises: maxElemVm,
    maxVonMises: maxVm,
    maxVonMisesNode: maxVmNode,
    maxDisplacement: maxDisp,
    maxDisplacementNode: maxDispNode,
    minSafetyFactor: minSF,
    reaction: R,
    appliedLoad: L.resultant,
    equilibriumError: eqErr,
    iterations: sol.iterations,
    residual: sol.residual,
    converged: sol.converged,
    dofs: nN * 3,
    solveMs: Date.now() - t0,
    warnings,
  };
  progress({ phase: 'recover', fraction: 1 });
  const metadata = buildEngineMetadata({
    moduleName: 'solid-fea-linear-static',
    engineVersion: SOLID_FEA_ENGINE_VERSION,
    tier: 'Scientific',
    standardReference: 'NAFEMS "The Standard NAFEMS Benchmarks" (TNSB rev. 3, 1990), test LE10; Euler–Bernoulli cantilever convergence',
    methodologyCitation:
      `Displacement FE, ${mesh.type.toUpperCase()} isoparametric tetrahedra — Zienkiewicz, Taylor & Zhu, The Finite Element Method: Its Basis and Fundamentals, 7th ed. (2013), ch. 6/8; ` +
      'PCG with block IC(0) (Saad 2003, Alg. 9.1; Manteuffel 1980); mesh by isosurface stuffing (Labelle & Shewchuk 2007).',
    assumptions: [
      'Linear elastic, isotropic, small displacements and strains',
      'Fixed supports constrain all three translations of the selected faces',
      'Nodal stresses are volume-weighted averages of element-node values; peaks at re-entrant corners and support edges are mesh-dependent singularities',
      'Safety factor = yield strength / von Mises stress (no fatigue, no stability)',
    ],
    input: {
      elementType: mesh.type, elements: nE, nodes: nN, elementSize: mesh.elementSize,
      material: { id: material.id, E: material.E, nu: material.nu, Sy: material.yieldStrength, density: material.density },
      loads: loads.map((l) => ({ ...l })),
    },
    result: { maxVonMises: maxVm, maxDisplacement: maxDisp, minSF, iterations: sol.iterations, equilibriumError: eqErr },
    warnings,
  });
  return { ...result, metadata };
}

function elementVolume(xe: Float64Array): number {
  const ux = xe[3] - xe[0], uy = xe[4] - xe[1], uz = xe[5] - xe[2];
  const vx = xe[6] - xe[0], vy = xe[7] - xe[1], vz = xe[8] - xe[2];
  const wx = xe[9] - xe[0], wy = xe[10] - xe[1], wz = xe[11] - xe[2];
  return Math.abs(ux * (vy * wz - vz * wy) - uy * (vx * wz - vz * wx) + uz * (vx * wy - vy * wx)) / 6;
}
