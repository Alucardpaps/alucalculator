/**
 * Verification of the solid FE core (src/engines/fea/solid) against published references.
 *
 *  1. NAFEMS LE10 thick elliptic plate — σ_yy at point D = −5.38 MPa
 *     (NAFEMS, "The Standard NAFEMS Benchmarks", TNSB Rev. 3, 1990).
 *  2. Cantilever under a tip shear load, Tet10 convergence to the Timoshenko beam
 *     deflection δ = FL³/(3EI) + FL/(κGA), κ = 10(1+ν)/(12+11ν) (Cowper 1966).
 *  3. Patch-type checks: uniaxial tension gives the exact uniform stress; gravity and
 *     equilibrium of reactions.
 */
import { describe, it, expect } from 'vitest';
import { cantileverMesh, LE10, nafemsLE10Mesh } from '@/engines/fea/solid/benchmarks';
import { solveStatic } from '@/engines/fea/solid/staticSolver';
import { prepareSurface } from '@/engines/fea/solid/surface';
import { meshSolid } from '@/engines/fea/solid/tetMesher';
import { boxSurface } from '@/engines/fea/solid/shapes';
import type { SolidMaterial } from '@/engines/fea/solid/types';

const steel: SolidMaterial = { id: 'steel', name: 'Steel', E: 210000, nu: 0.3, yieldStrength: 355, density: 7.85 };

function timoshenkoTip(F: number, L: number, h: number, b: number, E: number, nu: number): number {
  const I = (b * h ** 3) / 12;
  const G = E / (2 * (1 + nu));
  const kappa = (10 * (1 + nu)) / (12 + 11 * nu);
  return (F * L ** 3) / (3 * E * I) + (F * L) / (kappa * G * b * h);
}

describe('solid FEA verification benchmarks', () => {
  it('uniaxial tension: exact uniform stress σ = F/A and δ = FL/(EA) (patch test)', () => {
    const mesh = cantileverMesh(100, 20, 10, [6, 3, 2], 'tet10');
    const F = 20000; // N over 200 mm² → 100 MPa
    const res = solveStatic({
      mesh, material: steel,
      loads: [
        // symmetry supports so the bar can contract freely (no Poisson constraint)
        { kind: 'support', id: 'x0', groups: [0], fix: [true, false, false] },
        { kind: 'support', id: 'y0', groups: [], fix: [false, true, true], nodes: nodesAt(mesh.nodes, (x, y, z) => x === 0 && Math.abs(y) < 1e-9 && Math.abs(z) < 1e-9) },
        { kind: 'support', id: 'z0', groups: [], fix: [false, false, true], nodes: nodesAt(mesh.nodes, (x, y, z) => x === 0 && Math.abs(y - 10) < 1e-9 && Math.abs(z) < 1e-9) },
        { kind: 'force', id: 'F', groups: [1], force: [F, 0, 0] },
      ],
    });
    expect(res.converged).toBe(true);
    for (let n = 0; n < res.vonMises.length; n++) expect(res.stress[n * 6]).toBeCloseTo(100, 4);
    const tip = (F * 100) / (210000 * 200);
    expect(res.displacement[res.maxDisplacementNode * 3]).toBeCloseTo(tip, 6);
    expect(res.equilibriumError).toBeLessThan(1e-6);
  });

  it('cantilever (Tet10): tip deflection converges to Timoshenko within 1.5 %', { timeout: 60000 }, () => {
    const L = 200, h = 20, b = 20, F = -1000;
    const ref = Math.abs(timoshenkoTip(F, L, h, b, steel.E, steel.nu));
    const errs: number[] = [];
    for (const n of [[10, 2, 2], [20, 4, 4], [30, 6, 6]] as [number, number, number][]) {
      const mesh = cantileverMesh(L, h, b, n, 'tet10');
      const res = solveStatic({
        mesh, material: steel,
        loads: [{ kind: 'fixed', id: 'root', groups: [0] }, { kind: 'force', id: 'tip', groups: [1], force: [0, F, 0] }],
      });
      // mean vertical tip displacement over the tip face
      let s = 0, c = 0;
      for (let k = 0; k < mesh.nodes.length / 3; k++) if (Math.abs(mesh.nodes[k * 3] - L) < 1e-9) { s += res.displacement[k * 3 + 1]; c++; }
      errs.push(Math.abs(Math.abs(s / c) / ref - 1));
      expect(res.equilibriumError).toBeLessThan(1e-4);
    }
    // monotone convergence and a fine-mesh error below 1.5 % (the fully clamped root is
    // slightly stiffer than the beam-theory clamp, so the residual error is not zero)
    expect(errs[2]).toBeLessThan(errs[0]);
    expect(errs[2]).toBeLessThan(0.015);
  });

  it('cantilever (Tet10): bending stress at mid-span equals M·c/I within 2 %', { timeout: 60000 }, () => {
    const L = 200, h = 20, b = 20, F = -1000;
    const mesh = cantileverMesh(L, h, b, [30, 6, 6], 'tet10');
    const res = solveStatic({ mesh, material: steel, loads: [{ kind: 'fixed', id: 'root', groups: [0] }, { kind: 'force', id: 'tip', groups: [1], force: [0, F, 0] }] });
    const I = (b * h ** 3) / 12;
    const expected = (Math.abs(F) * (L / 2) * (h / 2)) / I; // tension on top fibre
    const node = closestNode(mesh.nodes, L / 2, h / 2, 0);
    expect(Math.abs(res.stress[node * 6] / expected - 1)).toBeLessThan(0.02);
  });

  it('NAFEMS LE10: σyy at D converges to −5.38 MPa (within 2 % on the fine Tet10 mesh)', { timeout: 60000 }, () => {
    const coarse = solveLE10([6, 12, 4]);
    const fine = solveLE10([16, 32, 12]);
    expect(Math.abs(fine / LE10.targetSyyD - 1), `σyy(D) = ${fine}`).toBeLessThan(0.02);
    expect(Math.abs(fine - LE10.targetSyyD)).toBeLessThan(Math.abs(coarse - LE10.targetSyyD));
  });

  it('meshed box (isosurface stuffing → Tet10): cantilever within 4 % of Timoshenko', { timeout: 60000 }, () => {
    const L = 200, h = 20, b = 20, F = -1000;
    const surface = prepareSurface(boxSurface(0, -h / 2, -b / 2, L, h / 2, b / 2));
    const mesh = meshSolid(surface, { elementSize: 4, elementType: 'tet10' });
    const root = surface.groups.find((g) => g.kind === 'planar' && g.normal[0] < -0.99)!.id;
    const tip = surface.groups.find((g) => g.kind === 'planar' && g.normal[0] > 0.99)!.id;
    const res = solveStatic({ mesh, material: steel, loads: [{ kind: 'fixed', id: 'root', groups: [root] }, { kind: 'force', id: 'tip', groups: [tip], force: [0, F, 0] }] });
    let s = 0, c = 0;
    for (let k = 0; k < mesh.nodes.length / 3; k++) if (Math.abs(mesh.nodes[k * 3] - L) < 1e-6) { s += res.displacement[k * 3 + 1]; c++; }
    const ref = Math.abs(timoshenkoTip(F, L, h, b, steel.E, steel.nu));
    expect(c).toBeGreaterThan(4);
    expect(Math.abs(Math.abs(s / c) / ref - 1)).toBeLessThan(0.04);
    expect(Math.abs(res.reaction[1] + F)).toBeLessThan(1e-3 * Math.abs(F));
  });

  it('torsion of a square bar via a remote moment: twist within 1 % of St-Venant (J = 0.1406 a⁴)', { timeout: 60000 }, () => {
    // Timoshenko & Goodier, Theory of Elasticity, §109 (square section, k1 = 0.1406)
    const a = 20, L = 200, T = 100000;
    const mesh = cantileverMesh(L, a, a, [30, 6, 6], 'tet10');
    const res = solveStatic({ mesh, material: steel, loads: [{ kind: 'fixed', id: 'root', groups: [0] }, { kind: 'remote', id: 'm', groups: [1], point: [L, 0, 0], force: [0, 0, 0], moment: [T, 0, 0] }] });
    const G = steel.E / (2 * (1 + steel.nu));
    const theory = (T * L) / (G * 0.1406 * a ** 4);
    const n = closestNode(mesh.nodes, L, a / 2, 0);
    expect(Math.abs(res.displacement[n * 3 + 2] / (a / 2) / theory - 1)).toBeLessThan(0.01);
    expect(Math.hypot(...res.reaction)).toBeLessThan(1e-3);
  });

  it('gravity: reactions balance the weight ρ·g·V', () => {
    const mesh = cantileverMesh(100, 10, 10, [10, 2, 2], 'tet10');
    const g = 9806.65;
    const res = solveStatic({ mesh, material: steel, loads: [{ kind: 'fixed', id: 'root', groups: [0] }, { kind: 'gravity', id: 'g', acceleration: [0, -g, 0] }] });
    const W = steel.density * 1e-9 * g * 100 * 10 * 10;
    expect(res.appliedLoad[1]).toBeCloseTo(-W, 6);
    expect(res.reaction[1]).toBeCloseTo(W, 4);
  });

  it('reports EngineMetadata with Scientific tier and NAFEMS citation', () => {
    const mesh = cantileverMesh(50, 10, 10, [4, 2, 2], 'tet4');
    const res = solveStatic({ mesh, material: steel, loads: [{ kind: 'fixed', id: 'root', groups: [0] }, { kind: 'force', id: 'tip', groups: [1], force: [0, -100, 0] }] });
    expect(res.metadata.methodologyCitation).toMatch(/^Scientific tier/);
    expect(res.metadata.methodologyCitation).toMatch(/Zienkiewicz/);
    expect(res.metadata.standardReference).toMatch(/NAFEMS/);
    expect(res.metadata.calculationHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('refuses a model without supports', () => {
    const mesh = cantileverMesh(50, 10, 10, [4, 2, 2], 'tet4');
    expect(() => solveStatic({ mesh, material: steel, loads: [{ kind: 'force', id: 'tip', groups: [1], force: [0, -100, 0] }] })).toThrow(/fixed support/);
  });
});

function nodesAt(X: Float64Array, pred: (x: number, y: number, z: number) => boolean): number[] {
  const out: number[] = [];
  for (let n = 0; n < X.length / 3; n++) if (pred(X[n * 3], X[n * 3 + 1], X[n * 3 + 2])) out.push(n);
  return out;
}

function closestNode(X: Float64Array, x: number, y: number, z: number): number {
  let best = 0, bd = Infinity;
  for (let n = 0; n < X.length / 3; n++) {
    const d = (X[n * 3] - x) ** 2 + (X[n * 3 + 1] - y) ** 2 + (X[n * 3 + 2] - z) ** 2;
    if (d < bd) { bd = d; best = n; }
  }
  return best;
}
function solveLE10(n: [number, number, number]): number {
    const mesh = nafemsLE10Mesh(n, 'tet10');
    const nodes = mesh.nodes;
    const outerMid = nodesAt(nodes, (x, y, z) => Math.abs(z) < 1e-6 && Math.abs((x / 3250) ** 2 + (y / 2750) ** 2 - 1) < 1e-6);
    expect(outerMid.length).toBeGreaterThan(10);
    const res = solveStatic({
      mesh, material: { id: 'le10', name: 'LE10 steel', E: LE10.E, nu: LE10.nu, yieldStrength: 250, density: 7.85 },
      loads: [
        { kind: 'support', id: 'sym-x', groups: [3], fix: [true, false, false] },
        { kind: 'support', id: 'sym-y', groups: [2], fix: [false, true, false] },
        { kind: 'support', id: 'outer', groups: [1], fix: [true, true, false] },
        { kind: 'support', id: 'outer-mid', groups: [], fix: [false, false, true], nodes: outerMid },
        { kind: 'pressure', id: 'p', groups: [5], pressure: LE10.pressure },
      ],
    });
    expect(res.converged).toBe(true);
    const D = closestNode(nodes, ...LE10.pointD);
    return res.stress[D * 6 + 1];
}
