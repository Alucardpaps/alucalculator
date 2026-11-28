/**
 * Assembly analysis: separately meshed parts joined by bonded contact (penalty ties).
 * References: Timoshenko beam deflection (Cowper 1966 shear factor); series elastic bars
 * δ = F/A · Σ Lᵢ/Eᵢ (Gere & Goodno, Mechanics of Materials, §2.4); composite plane wall
 * q = ΔT / Σ Lᵢ/kᵢ (Incropera 7th ed. §3.1.2, eq. 3.19).
 */
import { describe, it, expect } from 'vitest';
import { prepareSurface } from '@/engines/fea/solid/surface';
import { boxSurface } from '@/engines/fea/solid/shapes';
import { combinePrepared, meshAssembly } from '@/engines/fea/solid/assembly';
import { solveStatic } from '@/engines/fea/solid/staticSolver';
import { solveThermal } from '@/engines/fea/solid/thermal';
import type { PreparedSurface, SolidMaterial, ThermalMaterial } from '@/engines/fea/solid/types';

const steel: SolidMaterial = { id: 'steel', name: 'Steel', E: 210000, nu: 0.3, yieldStrength: 355, density: 7.85 };
const alu: SolidMaterial = { id: 'alu', name: 'Al', E: 70000, nu: 0.33, yieldStrength: 240, density: 2.7 };

/** face group (global id) of part k whose outward normal is n */
function groupOf(parts: PreparedSurface[], k: number, n: [number, number, number]): number {
  const all = combinePrepared(parts, parts.map((_, i) => `p${i}`));
  const g = parts[k].groups.find((x) => x.normal[0] * n[0] + x.normal[1] * n[1] + x.normal[2] * n[2] > 0.99)!;
  return g.id + all.groupStart[k];
}

/** mean of a nodal value over the nodes within ±band of the plane x (exact plane by default) */
const meanX = (X: Float64Array, v: Float64Array, x: number, comp: number, stride = 3, band = 1e-6) => {
  let s = 0, c = 0;
  for (let n = 0; n < X.length / 3; n++) if (Math.abs(X[n * 3] - x) <= band) { s += v[n * stride + comp]; c++; }
  return s / c;
};

function timoshenkoTip(F: number, L: number, h: number, b: number, E: number, nu: number): number {
  const I = (b * h ** 3) / 12, G = E / (2 * (1 + nu)), kappa = (10 * (1 + nu)) / (12 + 11 * nu);
  return (F * L ** 3) / (3 * E * I) + (F * L) / (kappa * G * b * h);
}

describe('solid FEA — assemblies with bonded contact', () => {
  it('a cantilever made of two bonded halves deflects like one bar (within 3 % of Timoshenko)', { timeout: 120000 }, () => {
    const parts = [prepareSurface(boxSurface(0, -10, -10, 100, 10, 10)), prepareSurface(boxSurface(100, -10, -10, 200, 10, 10))];
    const mesh = meshAssembly(parts, ['root half', 'tip half'], { elementSize: 4, elementType: 'tet10' });
    expect(mesh.bodies!.length).toBe(2);
    expect(mesh.ties!.contacts).toEqual([{ a: 0, b: 1, ties: expect.any(Number) }]);
    expect(mesh.ties!.count).toBeGreaterThan(20);
    const res = solveStatic({
      mesh, material: steel, bodyMaterials: [steel, steel],
      loads: [{ kind: 'fixed', id: 'r', groups: [groupOf(parts, 0, [-1, 0, 0])] }, { kind: 'force', id: 'F', groups: [groupOf(parts, 1, [1, 0, 0])], force: [0, -1000, 0] }],
    });
    const tip = Math.abs(meanX(mesh.nodes, res.displacement, 200, 1));
    expect(Math.abs(tip / timoshenkoTip(1000, 200, 20, 20, steel.E, steel.nu) - 1)).toBeLessThan(0.03);
    expect(Math.abs(res.reaction[1] - 1000) / 1000).toBeLessThan(1e-4);
  });

  it('steel + aluminium bar in tension: δ = F/A · (L1/E1 + L2/E2) within 2 %', { timeout: 120000 }, () => {
    const parts = [prepareSurface(boxSurface(0, 0, 0, 60, 10, 10)), prepareSurface(boxSurface(60, 0, 0, 120, 10, 10))];
    const mesh = meshAssembly(parts, ['steel', 'aluminium'], { elementSize: 2.5, elementType: 'tet10' });
    const X = mesh.nodes;
    const at = (x: number, y: number, z: number) => { const r: number[] = []; for (let n = 0; n < X.length / 3; n++) if (Math.abs(X[n * 3] - x) < 1e-6 && Math.abs(X[n * 3 + 1] - y) < 1e-6 && Math.abs(X[n * 3 + 2] - z) < 1e-6) r.push(n); return r; };
    const F = 10000;
    const res = solveStatic({
      mesh, material: steel, bodyMaterials: [steel, alu],
      loads: [
        { kind: 'support', id: 'x0', groups: [groupOf(parts, 0, [-1, 0, 0])], fix: [true, false, false] },
        { kind: 'support', id: 'o', groups: [], fix: [false, true, true], nodes: at(0, 0, 0) },
        { kind: 'support', id: 'z', groups: [], fix: [false, false, true], nodes: at(0, 10, 0) },
        { kind: 'force', id: 'F', groups: [groupOf(parts, 1, [1, 0, 0])], force: [F, 0, 0] },
      ],
    });
    const expected = (F / 100) * (60 / steel.E + 60 / alu.E);
    expect(Math.abs(meanX(X, res.displacement, 120, 0) / expected - 1)).toBeLessThan(0.02);
    // stress is uniform F/A = 100 MPa in both materials, away from the joint
    expect(Math.abs(meanX(X, res.stress, 30, 0, 6, 2) / 100 - 1)).toBeLessThan(0.02);
    expect(Math.abs(meanX(X, res.stress, 90, 0, 6, 2) / 100 - 1)).toBeLessThan(0.02);
  });

  it('composite plane wall (two materials in series): interface T and heat flux within 1 %', { timeout: 120000 }, () => {
    const parts = [prepareSurface(boxSurface(0, 0, 0, 50, 10, 10)), prepareSurface(boxSurface(50, 0, 0, 100, 10, 10))];
    const mesh = meshAssembly(parts, ['low k', 'high k'], { elementSize: 2.5, elementType: 'tet10' });
    const m1: ThermalMaterial = { id: 'a', name: 'a', k: 50, density: 7.85, c: 450 };
    const m2: ThermalMaterial = { id: 'b', name: 'b', k: 200, density: 2.7, c: 900 };
    const r = solveThermal({
      mesh, material: m1, bodyMaterials: [m1, m2],
      loads: [
        { kind: 'temperature', id: 'hot', groups: [groupOf(parts, 0, [-1, 0, 0])], value: 100 },
        { kind: 'temperature', id: 'cold', groups: [groupOf(parts, 1, [1, 0, 0])], value: 0 },
      ],
    });
    const R1 = 0.05 / 50, R2 = 0.05 / 200;
    const q = 100 / (R1 + R2); // 80 000 W/m²
    const Ti = 100 * R2 / (R1 + R2); // 20 °C
    // the interface lies on two coincident node sets (one per body); average both
    expect(Math.abs(meanX(mesh.nodes, r.temperature, 50, 0, 1) - Ti)).toBeLessThan(1);
    expect(Math.abs(meanX(mesh.nodes, r.flux, 25, 0, 3, 2) / q - 1)).toBeLessThan(0.01);
    expect(Math.abs(meanX(mesh.nodes, r.flux, 75, 0, 3, 2) / q - 1)).toBeLessThan(0.01);
    expect(Math.abs(r.heat.fixedTemperature)).toBeLessThan(1e-6 * q * 1e-4); // in = out
  });

  it('parts that do not touch are not bonded and are reported', () => {
    const parts = [prepareSurface(boxSurface(0, 0, 0, 10, 10, 10)), prepareSurface(boxSurface(15, 0, 0, 25, 10, 10))];
    const mesh = meshAssembly(parts, ['a', 'b'], { elementSize: 2.5, elementType: 'tet4' });
    expect(mesh.ties!.count).toBe(0);
    expect(mesh.ties!.contacts.length).toBe(0);
  });
});
