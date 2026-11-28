/**
 * Heat conduction on the solid Tet4/Tet10 meshes: steady state and transient.
 *
 *   steady   : K T = F
 *   transient: (C + θΔt K) Tⁿ⁺¹ = (C − (1−θ)Δt K) Tⁿ + Δt [θ Fⁿ⁺¹ + (1−θ) Fⁿ]
 *
 * K = ∫ k ∇N·∇N dV + ∫ h N N dA (convection), C = ∫ ρc N N dV (consistent), F from heat flux,
 * heat flow, convection h·T∞ and internal generation; prescribed temperatures by Dirichlet
 * lifting. θ = 1 (backward Euler, default, unconditionally stable and non-oscillating) or
 * θ = ½ (Crank–Nicolson, 2nd order).
 *
 * Methodology: Zienkiewicz, Taylor & Zhu, "The Finite Element Method: Its Basis and
 * Fundamentals", 7th ed. (2013), ch. 3 (steady heat conduction) and §18.2 (θ-method);
 * Lewis, Nithiarasu & Seetharamu, "Fundamentals of the Finite Element Method for Heat and
 * Fluid Flow" (2004), ch. 3, 6. Verified against Incropera closed forms (plane wall,
 * generation, fin, semi-infinite solid, lumped capacitance) and NAFEMS T3 in
 * src/tests/fea-thermal.test.ts. Tier: Scientific.
 *
 * Units inside: mm, W, °C → k [W/(mm·K)] = k·10⁻³, h [W/(mm²·K)] = h·10⁻⁶,
 * q [W/mm²] = q·10⁻⁶, q̇ [W/mm³] = q̇·10⁻⁹, ρc [J/(mm³·K)] = ρ[g/cm³]·10⁻⁶ · c.
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { buildEngineMetadata } from '@/lib/calculations/engineTrace';
import { TET10_NODE_BARY, elementBodyForce, elementCapacity, elementConductivity, elementGradient, makeWorkspace } from './elements';
import { forEachFacePoint, groupArea } from './loads';
import { buildPattern, nodeAdjacency, rcmOrder } from './sparse';
import { adjacencyWithTies } from './assembly';
import { sApplyDirichlet, sDirichlet, sIndex, sMakeIc0, sMakeJacobi, sPcg, sSpmv, type ScalarCsr } from './scalarSparse';
import type { ProgressFn, ThermalLoadSpec, ThermalProblem, ThermalResult, TimeTable } from './types';

export const THERMAL_ENGINE_VERSION = '1.0.0';

export class ThermalError extends Error {
  constructor(message: string) { super(message); this.name = 'ThermalError'; }
}

export function tableFactor(table: TimeTable | undefined, t: number): number {
  if (!table || table.length === 0) return 1;
  if (t <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    if (t <= table[i][0]) {
      const [t0, f0] = table[i - 1], [t1, f1] = table[i];
      return t1 > t0 ? f0 + ((f1 - f0) * (t - t0)) / (t1 - t0) : f1;
    }
  }
  return table[table.length - 1][1];
}

export function solveThermal(problem: ThermalProblem, onProgress?: ProgressFn): ThermalResult & { metadata: EngineMetadata } {
  const t0 = Date.now();
  const progress = onProgress ?? (() => {});
  const { mesh, material, loads, transient } = problem;
  const npe = mesh.nodesPerElement;
  const npf = mesh.nodesPerFace;
  const nN = mesh.nodes.length / 3;
  const nE = mesh.elements.length / npe;
  const warnings: string[] = [];
  if (!(material.k > 0)) throw new ThermalError('The material needs a thermal conductivity k > 0.');
  const bodyMats = mesh.bodies && problem.bodyMaterials?.length ? mesh.bodies.map((_, i) => problem.bodyMaterials![i] ?? material) : [material];
  for (const bm of bodyMats) if (!(bm.k > 0)) throw new ThermalError(`Material "${bm.name}" needs a thermal conductivity k > 0.`);
  const bodyOf = (e: number) => (mesh.elementBody && bodyMats.length > 1 ? mesh.elementBody[e] : 0);
  const kOf = bodyMats.map((bm) => bm.k * 1e-3);
  const rhoCOf = bodyMats.map((bm) => bm.density * 1e-6 * bm.c);
  if (transient && rhoCOf.some((v) => !(v > 0))) throw new ThermalError('A transient analysis needs density and specific heat.');

  // ── pattern (RCM-permuted, scalar) ──────────────────────────────────────
  progress({ phase: 'assemble', fraction: 0, message: 'ordering' });
  const { ptr, adj } = adjacencyWithTies(nodeAdjacency(mesh.elements, npe, nN), nN, mesh.ties);
  const order = rcmOrder(nN, ptr, adj);
  const perm = new Int32Array(nN);
  for (let i = 0; i < nN; i++) perm[order[i]] = i;
  const pat = buildPattern(nN, ptr, adj, perm, order, 1);
  const A: ScalarCsr = { n: nN, rowPtr: pat.rowPtr, col: pat.col };
  const Kv = new Float64Array(pat.col.length);
  const Cv = transient ? new Float64Array(pat.col.length) : null;

  const addMat = (val: Float64Array, ids: ArrayLike<number>, m: Float64Array, n: number) => {
    for (let a = 0; a < n; a++) {
      const ra = perm[ids[a]];
      for (let b = 0; b < n; b++) {
        const rb = perm[ids[b]];
        if (ra > rb) continue;
        val[sIndex(A, ra, rb)] += m[a * n + b];
      }
    }
  };

  // ── volume terms ────────────────────────────────────────────────────────
  const ws = makeWorkspace();
  const xe = new Float64Array(npe * 3);
  const Ke = new Float64Array(npe * npe);
  const Ce = new Float64Array(npe * npe);
  const ids = new Array<number>(npe);
  const genVec = new Float64Array(nN);
  const fe = new Float64Array(npe * 3);
  const generation = loads.filter((l): l is Extract<ThermalLoadSpec, { kind: 'generation' }> => l.kind === 'generation');
  let totalVolume = 0;
  const step = Math.max(1, Math.floor(nE / 20));
  for (let e = 0; e < nE; e++) {
    for (let k = 0; k < npe; k++) {
      const n = mesh.elements[e * npe + k];
      ids[k] = n;
      xe[k * 3] = mesh.nodes[n * 3]; xe[k * 3 + 1] = mesh.nodes[n * 3 + 1]; xe[k * 3 + 2] = mesh.nodes[n * 3 + 2];
    }
    totalVolume += elementConductivity(xe, npe, kOf[bodyOf(e)], Ke, ws);
    addMat(Kv, ids, Ke, npe);
    if (Cv) { elementCapacity(xe, npe, rhoCOf[bodyOf(e)], Ce); addMat(Cv, ids, Ce, npe); }
    if (generation.length) {
      fe.fill(0);
      elementBodyForce(xe, npe, [1, 0, 0], fe, ws); // ∫ N_a dV
      for (let k = 0; k < npe; k++) genVec[ids[k]] += fe[k * 3];
    }
    if (e % step === 0) progress({ phase: 'assemble', fraction: e / nE });
  }

  // ── bonded-contact ties: conductance penalty ½ k_t (T_s − Σ N_i T_i)², k_t = β·k_min·h ──
  if (mesh.ties && mesh.ties.count) {
    const tk = (problem.tiePenalty ?? 25) * Math.min(...kOf) * mesh.elementSize;
    const npfT = mesh.ties.nodesPerFace;
    const tIds = new Array<number>(npfT + 1);
    const tM = new Float64Array((npfT + 1) * (npfT + 1));
    for (let t = 0; t < mesh.ties.count; t++) {
      tIds[0] = mesh.ties.slave[t];
      const w = [1];
      for (let k = 0; k < npfT; k++) { tIds[k + 1] = mesh.ties.master[t * npfT + k]; w.push(-mesh.ties.weights[t * npfT + k]); }
      for (let a = 0; a <= npfT; a++) for (let c = 0; c <= npfT; c++) tM[a * (npfT + 1) + c] = tk * w[a] * w[c];
      addMat(Kv, tIds, tM, npfT + 1);
    }
  }

  // ── boundary terms: one load vector per time-dependent load ─────────────
  const fixed = new Uint8Array(nN);
  const fixedVal = new Float64Array(nN);
  const fixedTable: (TimeTable | undefined)[] = new Array(nN);
  const constF = new Float64Array(nN); // convection h·T∞ (time independent)
  const timed: { vec: Float64Array; table?: TimeTable; generation: boolean }[] = [];
  const convFaces: { groups: Set<number>; h: number; ambient: number }[] = [];
  const Hf = new Float64Array(npf * npf);
  for (const L of loads) {
    if (L.kind === 'generation') {
      const v = new Float64Array(nN);
      const q = L.power * 1e-9;
      for (let i = 0; i < nN; i++) v[i] = q * genVec[i];
      timed.push({ vec: v, table: L.table, generation: true });
      continue;
    }
    const groups = new Set(L.groups);
    if (L.kind === 'temperature') {
      let count = 0;
      const mark = (n: number) => { if (!fixed[n]) count++; fixed[n] = 1; fixedVal[n] = L.value; fixedTable[n] = L.table; };
      for (let f = 0; f < mesh.boundaryFaceGroup.length; f++) {
        if (!groups.has(mesh.boundaryFaceGroup[f])) continue;
        for (let k = 0; k < npf; k++) mark(mesh.boundaryFaces[f * npf + k]);
      }
      for (const n of L.nodes ?? []) mark(n);
      if (count === 0) warnings.push(`Temperature "${L.id}" has no faces and was ignored.`);
      continue;
    }
    if (groups.size === 0) { warnings.push(`${L.kind} "${L.id}" has no faces selected and was ignored.`); continue; }
    if (L.kind === 'convection') {
      const h = L.h * 1e-6;
      convFaces.push({ groups, h, ambient: L.ambient });
      // K += ∫ h N_a N_b dA, F += ∫ h T∞ N_a dA
      const faceMats = new Map<string, { ids: number[]; m: Float64Array }>();
      forEachFacePoint(mesh, groups, (p) => {
        const key = `${p.nodes[0]},${p.nodes[1]},${p.nodes[2]}`;
        let fm = faceMats.get(key);
        if (!fm) { fm = { ids: Array.from(p.nodes), m: new Float64Array(npf * npf) }; faceMats.set(key, fm); }
        for (let a = 0; a < npf; a++) {
          constF[p.nodes[a]] += h * L.ambient * p.N[a] * p.w;
          for (let b = 0; b < npf; b++) fm.m[a * npf + b] += h * p.N[a] * p.N[b] * p.w;
        }
      });
      for (const fm of faceMats.values()) { Hf.set(fm.m); addMat(Kv, fm.ids, Hf, npf); }
      continue;
    }
    const v = new Float64Array(nN);
    let q = 0;
    if (L.kind === 'heatFlux') q = L.flux * 1e-6;
    else {
      const { area } = groupArea(mesh, groups);
      if (!(area > 0)) { warnings.push(`Heat flow "${L.id}": faces have zero area.`); continue; }
      q = L.power / area;
    }
    forEachFacePoint(mesh, groups, (p) => { for (let a = 0; a < npf; a++) v[p.nodes[a]] += q * p.N[a] * p.w; });
    timed.push({ vec: v, table: L.table, generation: false });
  }
  let nFixed = 0;
  for (let i = 0; i < nN; i++) nFixed += fixed[i];
  if (!transient && nFixed === 0 && convFaces.length === 0) {
    throw new ThermalError('Add a fixed temperature or a convection boundary — otherwise the steady temperature is not defined.');
  }

  // load vector at time t (original numbering)
  const loadAt = (t: number, out: Float64Array) => {
    out.set(constF);
    for (const l of timed) {
      const f = tableFactor(l.table, t);
      if (f !== 0) for (let i = 0; i < nN; i++) out[i] += f * l.vec[i];
    }
  };
  const fixedAt = (t: number, outP: Float64Array) => {
    for (let i = 0; i < nN; i++) if (fixed[i]) outP[perm[i]] = fixedVal[i] * tableFactor(fixedTable[i], t);
  };
  const fixedP = new Uint8Array(nN);
  for (let i = 0; i < nN; i++) fixedP[perm[i]] = fixed[i];
  const toP = (src: Float64Array, dst: Float64Array) => { for (let i = 0; i < nN; i++) dst[perm[i]] = src[i]; };
  const fromP = (src: Float64Array, dst: Float64Array) => { for (let i = 0; i < nN; i++) dst[i] = src[perm[i]]; };

  const tol = problem.options?.tolerance ?? 1e-10;
  const maxIter = problem.options?.maxIterations ?? Math.max(2000, Math.round(Math.sqrt(nN) * 60));
  let iterations = 0;
  let converged = true;
  let lastResidual = 0;
  const Tp = new Float64Array(nN);
  const T = new Float64Array(nN);
  const F = new Float64Array(nN);
  const Fp = new Float64Array(nN);
  const vals = new Float64Array(nN);
  let times: number[] | undefined;
  let history: Float32Array[] | undefined;

  if (!transient) {
    progress({ phase: 'factor', fraction: 0 });
    const D = sDirichlet(A, Kv, fixedP);
    const M = sMakeIc0(A, D.val) ?? sMakeJacobi(A, D.val);
    loadAt(0, F); toP(F, Fp);
    fixedAt(0, vals);
    sApplyDirichlet(Fp, fixedP, vals, D);
    progress({ phase: 'solve', fraction: 0 });
    const r = sPcg(A, D.val, Fp, Tp, M, tol, maxIter, (it, rel) => progress({ phase: 'solve', fraction: Math.min(1, Math.log(rel) / Math.log(tol)), iteration: it, residual: rel }));
    iterations = r.iterations; converged = r.converged; lastResidual = r.residual;
    fromP(Tp, T);
  } else {
    const { duration, steps } = transient;
    if (!(duration > 0) || !(steps >= 1)) throw new ThermalError('Transient analysis needs a duration > 0 and at least one step.');
    const theta = transient.theta ?? 1;
    const dt = duration / steps;
    const outputEvery = transient.outputEvery ?? Math.max(1, Math.ceil(steps / 100));
    // A = C + θΔt K
    const Av = new Float64Array(Kv.length);
    for (let i = 0; i < Av.length; i++) Av[i] = Cv![i] + theta * dt * Kv[i];
    const D = sDirichlet(A, Av, fixedP);
    progress({ phase: 'factor', fraction: 0 });
    const M = sMakeIc0(A, D.val) ?? sMakeJacobi(A, D.val);
    Tp.fill(transient.initial);
    times = [0];
    history = [Float32Array.from({ length: nN }, () => transient.initial)];
    const CT = new Float64Array(nN), KT = new Float64Array(nN), Fold = new Float64Array(nN), Fnew = new Float64Array(nN), rhs = new Float64Array(nN);
    loadAt(0, F); toP(F, Fold);
    for (let s = 1; s <= steps; s++) {
      const t = s * dt;
      sSpmv(A, Cv!, Tp, CT);
      sSpmv(A, Kv, Tp, KT);
      loadAt(t, F); toP(F, Fnew);
      for (let i = 0; i < nN; i++) rhs[i] = CT[i] - (1 - theta) * dt * KT[i] + dt * (theta * Fnew[i] + (1 - theta) * Fold[i]);
      fixedAt(t, vals);
      sApplyDirichlet(rhs, fixedP, vals, D);
      const r = sPcg(A, D.val, rhs, Tp, M, tol, maxIter);
      iterations += r.iterations;
      if (!r.converged) converged = false;
      lastResidual = Math.max(lastResidual, r.residual);
      Fold.set(Fnew);
      if (s % outputEvery === 0 || s === steps) {
        fromP(Tp, T);
        times.push(t);
        history.push(Float32Array.from(T));
      }
      progress({ phase: 'solve', fraction: s / steps, iteration: s, message: `t = ${t.toPrecision(4)} s` });
    }
    fromP(Tp, T);
  }
  if (!converged) {
    if (lastResidual > 1e-4) throw new ThermalError(`The thermal solver did not converge (relative residual ${lastResidual.toExponential(1)}).`);
    warnings.push(`Thermal solver stopped at relative residual ${lastResidual.toExponential(1)}.`);
  }

  // ── recovery: nodal heat flux q = −k∇T (W/m²) ──────────────────────────
  progress({ phase: 'recover', fraction: 0 });
  const flux = new Float64Array(nN * 3);
  const wsum = new Float64Array(nN);
  const te = new Float64Array(npe);
  const gr = new Float64Array(3);
  const pts = npe === 10 ? TET10_NODE_BARY : TET10_NODE_BARY.slice(0, 4);
  for (let e = 0; e < nE; e++) {
    for (let k = 0; k < npe; k++) {
      const n = mesh.elements[e * npe + k];
      xe[k * 3] = mesh.nodes[n * 3]; xe[k * 3 + 1] = mesh.nodes[n * 3 + 1]; xe[k * 3 + 2] = mesh.nodes[n * 3 + 2];
      te[k] = T[n];
    }
    const ux = xe[3] - xe[0], uy = xe[4] - xe[1], uz = xe[5] - xe[2];
    const vx = xe[6] - xe[0], vy = xe[7] - xe[1], vz = xe[8] - xe[2];
    const wx = xe[9] - xe[0], wy = xe[10] - xe[1], wz = xe[11] - xe[2];
    const w = Math.abs(ux * (vy * wz - vz * wy) - uy * (vx * wz - vz * wx) + uz * (vx * wy - vy * wx)) / 6;
    for (let k = 0; k < npe; k++) {
      elementGradient(xe, npe, te, pts[k], gr, ws);
      const n = mesh.elements[e * npe + k];
      // W/mm² → W/m²
      const kmm = kOf[bodyOf(e)];
      flux[n * 3] -= w * kmm * gr[0] * 1e6; flux[n * 3 + 1] -= w * kmm * gr[1] * 1e6; flux[n * 3 + 2] -= w * kmm * gr[2] * 1e6;
      wsum[n] += w;
    }
  }
  const fluxMag = new Float64Array(nN);
  let minT = Infinity, maxT = -Infinity, maxFlux = 0;
  for (let n = 0; n < nN; n++) {
    const s = wsum[n] > 0 ? 1 / wsum[n] : 0;
    flux[n * 3] *= s; flux[n * 3 + 1] *= s; flux[n * 3 + 2] *= s;
    fluxMag[n] = Math.hypot(flux[n * 3], flux[n * 3 + 1], flux[n * 3 + 2]);
    if (fluxMag[n] > maxFlux) maxFlux = fluxMag[n];
    if (T[n] < minT) minT = T[n];
    if (T[n] > maxT) maxT = T[n];
  }

  // ── heat balance at the final time (W, positive = into the body) ───────
  const tEnd = transient ? transient.duration : 0;
  let qFlux = 0, qGen = 0, qConv = 0, qFixed = 0, qStore = 0, gross = 0;
  for (const l of timed) {
    let s = 0;
    for (let i = 0; i < nN; i++) s += l.vec[i];
    s *= tableFactor(l.table, tEnd);
    if (l.generation) qGen += s; else qFlux += s;
  }
  for (const c of convFaces) forEachFacePoint(mesh, c.groups, (p) => {
    let Tq = 0;
    for (let a = 0; a < npf; a++) Tq += p.N[a] * T[p.nodes[a]];
    qConv += c.h * (c.ambient - Tq) * p.w;
    gross += Math.abs(c.h * (c.ambient - Tq) * p.w);
  });
  for (const l of timed) { let s = 0; for (let i = 0; i < nN; i++) s += Math.abs(l.vec[i]); gross += s * Math.abs(tableFactor(l.table, tEnd)); }
  if (nFixed > 0) {
    // reaction heat = K T − F on the prescribed nodes (F without the convection h·T∞ part is
    // already inside K·T for convection faces → use the full K and full F)
    const KT = new Float64Array(nN);
    toP(T, Tp);
    const KTp = new Float64Array(nN);
    sSpmv(A, Kv, Tp, KTp);
    fromP(KTp, KT);
    loadAt(tEnd, F);
    if (transient && history && history.length >= 2) {
      // C dT/dt contribution on the fixed nodes (last step)
      const prev = history[history.length - 2];
      const dtOut = (times![times!.length - 1] - times![times!.length - 2]) || 1;
      const dT = new Float64Array(nN), dTp = new Float64Array(nN), CdT = new Float64Array(nN);
      for (let i = 0; i < nN; i++) dT[i] = (T[i] - prev[i]) / dtOut;
      toP(dT, dTp);
      sSpmv(A, Cv!, dTp, CdT);
      const CdTo = new Float64Array(nN);
      fromP(CdT, CdTo);
      for (let i = 0; i < nN; i++) if (fixed[i]) KT[i] += CdTo[i];
    }
    for (let i = 0; i < nN; i++) if (fixed[i]) { qFixed += KT[i] - F[i]; gross += Math.abs(KT[i] - F[i]); }
  }
  if (transient && history && history.length >= 2) {
    // stored heat rate ∫ ρc dT/dt dV ≈ Σ C (T − Tprev)/Δt
    const prev = history[history.length - 2];
    const dtOut = (times![times!.length - 1] - times![times!.length - 2]) || 1;
    const d = new Float64Array(nN), dp = new Float64Array(nN), cd = new Float64Array(nN);
    for (let i = 0; i < nN; i++) d[i] = (T[i] - prev[i]) / dtOut;
    toP(d, dp);
    sSpmv(A, Cv!, dp, cd);
    for (let i = 0; i < nN; i++) qStore += cd[i];
  }
  const inSum = qFixed + qConv + qFlux + qGen;
  // relative to the gross heat moved through the boundary (net fixed-face heat can be ~0)
  const scale = Math.max(gross / 2, 1e-30);
  const imbalance = transient ? (inSum - qStore) / scale : inSum / scale;
  progress({ phase: 'recover', fraction: 1 });

  const result: ThermalResult = {
    temperature: T,
    flux,
    fluxMagnitude: fluxMag,
    minTemperature: minT,
    maxTemperature: maxT,
    maxFlux,
    heat: { fixedTemperature: qFixed, convection: qConv, flux: qFlux, generation: qGen, storage: qStore, imbalance },
    times,
    history,
    iterations,
    converged,
    dofs: nN,
    solveMs: Date.now() - t0,
    warnings,
  };
  const metadata = buildEngineMetadata({
    moduleName: transient ? 'solid-fea-thermal-transient' : 'solid-fea-thermal-steady',
    engineVersion: THERMAL_ENGINE_VERSION,
    tier: 'Scientific',
    standardReference: 'Incropera et al., Fundamentals of Heat and Mass Transfer, 7th ed. (closed forms, Ch. 3 & 5); NAFEMS T3 (TNSB rev. 3, 1990)',
    methodologyCitation:
      `Galerkin FE heat conduction, ${mesh.type.toUpperCase()} — Zienkiewicz, Taylor & Zhu (2013) ch. 3; ` +
      (transient ? `θ-method θ = ${transient.theta ?? 1}, consistent capacity matrix (§18.2); ` : '') +
      'PCG with IC(0) (Saad 2003).',
    assumptions: [
      'Isotropic, temperature-independent conductivity, density and specific heat',
      'Convection coefficient and ambient temperature constant on each face set',
      'No radiation, no contact resistance, single material',
      'Heat flux is the volume-weighted nodal average of −k∇T',
    ],
    input: {
      elementType: mesh.type, elements: nE, nodes: nN,
      material: { id: material.id, k: material.k, density: material.density, c: material.c },
      loads: loads.map((l) => ({ ...l })), transient: transient ?? null,
    },
    result: { minT, maxT, maxFlux, iterations, imbalance },
    warnings,
  });
  void totalVolume;
  return { ...result, metadata };
}
