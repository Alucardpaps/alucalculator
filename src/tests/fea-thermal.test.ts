/**
 * Verification of the solid FE heat-conduction solver (src/engines/fea/solid/thermal.ts).
 * References: Incropera, DeWitt, Bergman & Lavine, "Fundamentals of Heat and Mass Transfer",
 * 7th ed. (2011): §3.1 plane wall with convection (thermal resistances in series),
 * §3.5 eq. 3.48 plane wall with generation, §3.6 eqs. 3.75 / 3.77 fin with a convective tip,
 * §5.2 eq. 5.6 lumped capacitance, §5.7 eq. 5.57 semi-infinite solid;
 * NAFEMS "The Standard NAFEMS Benchmarks" (TNSB rev. 3, 1990) test T3.
 */
import { describe, it, expect } from 'vitest';
import { cantileverMesh } from '@/engines/fea/solid/benchmarks';
import { solveThermal } from '@/engines/fea/solid/thermal';
import type { ThermalMaterial } from '@/engines/fea/solid/types';

const mat = (k: number, density = 7.85, c = 450): ThermalMaterial => ({ id: 'm', name: 'm', k, density, c });

/** Bar [0,L] × [−h/2,h/2] × [−b/2,b/2] (mm); groups 0 x=0, 1 x=L, 2..5 sides. */
const bar = (L: number, h: number, b: number, n: [number, number, number], type: 'tet4' | 'tet10' = 'tet10') => cantileverMesh(L, h, b, n, type);

const nodesWhere = (X: Float64Array, pred: (x: number, y: number, z: number) => boolean) => {
  const out: number[] = [];
  for (let n = 0; n < X.length / 3; n++) if (pred(X[n * 3], X[n * 3 + 1], X[n * 3 + 2])) out.push(n);
  return out;
};
const meanAtX = (X: Float64Array, v: Float64Array | Float32Array, x: number) => {
  const ns = nodesWhere(X, (xx) => Math.abs(xx - x) < 1e-6);
  return ns.reduce((s, n) => s + v[n], 0) / ns.length;
};

/** erfc (Abramowitz & Stegun 7.1.26, |ε| < 1.5e-7) */
function erfc(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x);
  return x >= 0 ? y : 2 - y;
}

describe('solid FEA — steady heat conduction', () => {
  it('plane wall: linear temperature and q = kΔT/L (exact), heat balance closes', () => {
    const mesh = bar(100, 10, 10, [10, 2, 2]);
    const r = solveThermal({ mesh, material: mat(50), loads: [
      { kind: 'temperature', id: 'hot', groups: [0], value: 100 },
      { kind: 'temperature', id: 'cold', groups: [1], value: 20 },
    ] });
    for (let n = 0; n < mesh.nodes.length / 3; n++) expect(r.temperature[n]).toBeCloseTo(100 - 0.8 * mesh.nodes[n * 3], 6);
    const q = (50 * 80) / 0.1; // W/m²
    for (let n = 0; n < mesh.nodes.length / 3; n++) expect(r.flux[n * 3] / q).toBeCloseTo(1, 6);
    // heat into the hot face = q·A = 40 000 · 1e-4 = 4 W; balance closes
    expect(Math.abs(r.heat.imbalance)).toBeLessThan(1e-8);
    expect(r.metadata.methodologyCitation).toMatch(/^Scientific tier/);
  });

  it('wall + convective film (resistances in series): q = ΔT / (L/k + 1/h)', () => {
    const mesh = bar(100, 10, 10, [10, 2, 2]);
    const r = solveThermal({ mesh, material: mat(50), loads: [
      { kind: 'temperature', id: 'hot', groups: [0], value: 200 },
      { kind: 'convection', id: 'film', groups: [1], h: 100, ambient: 20 },
    ] });
    const q = (200 - 20) / (0.1 / 50 + 1 / 100); // 15 000 W/m²
    expect(meanAtX(mesh.nodes, r.temperature, 100)).toBeCloseTo(20 + q / 100, 6); // 170 °C
    expect(r.heat.fixedTemperature).toBeCloseTo(q * 1e-4, 6); // 1.5 W
    expect(Math.abs(r.heat.imbalance)).toBeLessThan(1e-8);
  });

  it('plane wall with uniform generation: T_max = q̇L²/(8k) (Tet10 exact)', () => {
    const mesh = bar(100, 10, 10, [8, 1, 1]);
    const r = solveThermal({ mesh, material: mat(20), loads: [
      { kind: 'temperature', id: 'a', groups: [0, 1], value: 0 },
      { kind: 'generation', id: 'g', power: 1e6 },
    ] });
    expect(meanAtX(mesh.nodes, r.temperature, 50)).toBeCloseTo((1e6 * 0.1 ** 2) / (8 * 20), 6); // 62.5 °C
    expect(r.heat.generation).toBeCloseTo(1e6 * 1e-5, 8); // 10 W generated
    expect(Math.abs(r.heat.imbalance)).toBeLessThan(1e-8);
  });

  it('pin fin with a convective tip: tip temperature and fin heat rate within 0.5 % of Incropera eqs. 3.75 / 3.77', () => {
    // 10 × 10 mm fin, L = 100 mm, k = 200, h = 50 → m = 10 1/m, mL = 1 (Bi = 0.00125)
    const mesh = bar(100, 10, 10, [40, 2, 2]);
    const h = 50, k = 200;
    const r = solveThermal({ mesh, material: mat(k), loads: [
      { kind: 'temperature', id: 'base', groups: [0], value: 100 },
      { kind: 'convection', id: 'air', groups: [1, 2, 3, 4, 5], h, ambient: 0 },
    ] });
    const P = 0.04, A = 1e-4, L = 0.1;
    const m = Math.sqrt((h * P) / (k * A));
    const hm = h / (m * k);
    const tip = 100 / (Math.cosh(m * L) + hm * Math.sinh(m * L));
    const M = Math.sqrt(h * P * k * A) * 100;
    const qf = (M * (Math.sinh(m * L) + hm * Math.cosh(m * L))) / (Math.cosh(m * L) + hm * Math.sinh(m * L));
    expect(Math.abs(meanAtX(mesh.nodes, r.temperature, 100) / tip - 1)).toBeLessThan(0.005);
    expect(Math.abs(r.heat.fixedTemperature / qf - 1)).toBeLessThan(0.005);
    expect(Math.abs(r.heat.convection + qf) / qf).toBeLessThan(0.005);
  });

  it('refuses a steady problem without a temperature or convection boundary', () => {
    const mesh = bar(10, 10, 10, [2, 2, 2], 'tet4');
    expect(() => solveThermal({ mesh, material: mat(50), loads: [{ kind: 'heatFlux', id: 'q', groups: [0], flux: 1000 }] })).toThrow(/fixed temperature or a convection/);
  });
});

describe('solid FEA — transient heat conduction', () => {
  it('lumped capacitance: T/T0 = exp(−t/τ) within 0.5 % (Crank–Nicolson)', { timeout: 60000 }, () => {
    // 10 mm aluminium cube, h = 50 on all faces → Bi = 4e-4, τ = ρcL/(6h)
    const mesh = bar(10, 10, 10, [2, 2, 2]);
    const rho = 2.7, c = 900, h = 50;
    const tau = (rho * 1000 * c * 0.01) / (6 * h);
    const r = solveThermal({
      mesh, material: mat(200, rho, c),
      loads: [{ kind: 'convection', id: 'air', groups: [0, 1, 2, 3, 4, 5], h, ambient: 0 }],
      transient: { duration: 2 * tau, steps: 200, theta: 0.5, initial: 100, outputEvery: 1 },
    });
    const i = r.times!.findIndex((t) => Math.abs(t - tau) < 1e-9);
    expect(i).toBeGreaterThan(0);
    const mean = r.history![i].reduce((s, v) => s + v, 0) / r.history![i].length;
    expect(Math.abs(mean / (100 * Math.exp(-1)) - 1)).toBeLessThan(0.005);
    const end = r.temperature.reduce((s, v) => s + v, 0) / r.temperature.length;
    expect(Math.abs(end / (100 * Math.exp(-2)) - 1)).toBeLessThan(0.005);
  });

  it('semi-infinite solid with a sudden surface temperature: T = Ts·erfc(x / 2√(αt)) within 1 °C', { timeout: 60000 }, () => {
    const k = 50, rho = 7.85, c = 450;
    const alpha = k / (rho * 1000 * c); // m²/s
    const mesh = bar(100, 4, 4, [50, 1, 1]);
    const t = 20;
    const r = solveThermal({
      mesh, material: mat(k, rho, c),
      loads: [{ kind: 'temperature', id: 's', groups: [0], value: 100 }],
      transient: { duration: t, steps: 400, theta: 1, initial: 0, outputEvery: 400 },
    });
    for (const xmm of [10, 20, 30]) {
      const exact = 100 * erfc(xmm / 1000 / (2 * Math.sqrt(alpha * t)));
      expect(Math.abs(meanAtX(mesh.nodes, r.temperature, xmm) - exact)).toBeLessThan(1);
    }
  });

  it('NAFEMS T3: T(0.08 m, 32 s) = 36.60 °C within 1 %', { timeout: 60000 }, () => {
    // bar 0.1 m, k = 35, ρ = 7200, c = 440.5, T0 = 0; x = 0: T = 0; x = 0.1 m: T = 100 sin(πt/40)
    const mesh = bar(100, 4, 4, [50, 1, 1]);
    const table: [number, number][] = [];
    for (let i = 0; i <= 640; i++) { const tt = (i * 32) / 640; table.push([tt, Math.sin((Math.PI * tt) / 40)]); }
    const r = solveThermal({
      mesh, material: mat(35, 7.2, 440.5),
      loads: [
        { kind: 'temperature', id: 'zero', groups: [0], value: 0 },
        { kind: 'temperature', id: 'sine', groups: [1], value: 100, table },
      ],
      transient: { duration: 32, steps: 320, theta: 0.5, initial: 0 },
    });
    const T = meanAtX(mesh.nodes, r.temperature, 80);
    expect(Math.abs(T / 36.6 - 1), `T = ${T}`).toBeLessThan(0.01);
  });
});

import { solveStatic } from '@/engines/fea/solid/staticSolver';

describe('solid FEA — thermal stress coupling (α·ΔT initial strain)', () => {
  // Timoshenko & Goodier, Theory of Elasticity, §150: a free body under uniform ΔT is
  // stress free with δ = αLΔT; a bar whose ends cannot move axially carries σ = −EαΔT.
  const steel = { id: 's', name: 's', E: 210000, nu: 0.3, yieldStrength: 355, density: 7.85 };
  const alpha = 12e-6, L = 100, dT = 100;
  const kinematic = (X: Float64Array) => [
    { kind: 'support' as const, id: 'y0', groups: [], fix: [false, true, true] as [boolean, boolean, boolean], nodes: nodesWhere(X, (x, y, z) => x === 0 && Math.abs(y) < 1e-9 && Math.abs(z) < 1e-9) },
    { kind: 'support' as const, id: 'z0', groups: [], fix: [false, false, true] as [boolean, boolean, boolean], nodes: nodesWhere(X, (x, y, z) => x === 0 && Math.abs(y - 5) < 1e-9 && Math.abs(z) < 1e-9) },
  ];

  it('free bar under uniform ΔT: no stress, δ = αLΔT', () => {
    const mesh = bar(L, 10, 10, [10, 2, 2]);
    const T = new Float64Array(mesh.nodes.length / 3).fill(20 + dT);
    const r = solveStatic({
      mesh, material: steel,
      loads: [{ kind: 'support', id: 'x0', groups: [0], fix: [true, false, false] }, ...kinematic(mesh.nodes)],
      thermal: { temperature: T, reference: 20, alpha },
    });
    expect(r.maxVonMises).toBeLessThan(1e-4); // round-off vs. a 252 MPa scale
    expect(meanAtX(mesh.nodes, r.displacement.filter((_, i) => i % 3 === 0), L)).toBeCloseTo(alpha * L * dT, 8); // 0.12 mm
  });

  it('bar with both ends held axially: σxx = −EαΔT, lateral stresses zero', () => {
    const mesh = bar(L, 10, 10, [10, 2, 2]);
    const T = new Float64Array(mesh.nodes.length / 3).fill(20 + dT);
    const r = solveStatic({
      mesh, material: steel,
      loads: [{ kind: 'support', id: 'ends', groups: [0, 1], fix: [true, false, false] }, ...kinematic(mesh.nodes)],
      thermal: { temperature: T, reference: 20, alpha },
    });
    const expected = -steel.E * alpha * dT; // −252 MPa
    for (let n = 0; n < r.vonMises.length; n++) {
      expect(r.stress[n * 6] / expected).toBeCloseTo(1, 6);
      expect(Math.abs(r.stress[n * 6 + 1])).toBeLessThan(1e-4);
    }
    // reactions balance each other (self-equilibrated thermal load)
    expect(Math.abs(r.reaction[0]) / (steel.E * alpha * dT * 100)).toBeLessThan(1e-8); // vs. 25 200 N end forces
  });

  it('thermo-mechanical chain: steady thermal solve feeds the structural solve', () => {
    const mesh = bar(L, 10, 10, [10, 2, 2]);
    const th = solveThermal({ mesh, material: mat(50), loads: [{ kind: 'temperature', id: 't', groups: [0, 1], value: 20 + dT }] });
    const r = solveStatic({
      mesh, material: steel,
      loads: [{ kind: 'support', id: 'ends', groups: [0, 1], fix: [true, false, false] }, ...kinematic(mesh.nodes)],
      thermal: { temperature: th.temperature, reference: 20, alpha },
    });
    expect(r.stress[0] / (-steel.E * alpha * dT)).toBeCloseTo(1, 6);
  });
});
