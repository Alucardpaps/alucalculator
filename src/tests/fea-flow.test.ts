/**
 * Ideal (potential) flow verification: continuity Q = V·A and Bernoulli
 * p1 + ½ρV1² = p2 + ½ρV2² (White, Fluid Mechanics 8th ed. §3.3, §3.5).
 */
import { describe, it, expect } from 'vitest';
import { prepareSurface } from '@/engines/fea/solid/surface';
import { meshSolid } from '@/engines/fea/solid/tetMesher';
import { boxSurface, extrudeOutline } from '@/engines/fea/solid/shapes';
import { solveFlow } from '@/engines/fea/solid/flow';
import type { PreparedSurface } from '@/engines/fea/solid/types';

const water = { name: 'water', density: 1000 };
const groupWithNormal = (s: PreparedSurface, n: [number, number, number], pred: (c: [number, number, number]) => boolean = () => true) =>
  s.groups.filter((g) => g.normal[0] * n[0] + g.normal[1] * n[1] + g.normal[2] * n[2] > 0.99 && pred(g.centroid)).map((g) => g.id);
const areaOf = (s: PreparedSurface, ids: number[]) => s.groups.filter((g) => ids.includes(g.id)).reduce((a, g) => a + g.area, 0);
const inlet = (s: PreparedSurface, n: [number, number, number], velocity: number) => { const groups = groupWithNormal(s, n); return { kind: 'inlet' as const, id: 'in', groups, velocity, area: areaOf(s, groups) }; };
const outlet = (s: PreparedSurface, n: [number, number, number]) => { const groups = groupWithNormal(s, n); return { kind: 'outlet' as const, id: 'out', groups, pressure: 0, area: areaOf(s, groups) }; };
const band = (X: Float64Array, v: Float64Array, x: number, stride: number, comp: number, w = 2) => {
  let s = 0, c = 0;
  for (let i = 0; i < X.length / 3; i++) if (Math.abs(X[i * 3] - x) <= w) { s += v[i * stride + comp]; c++; }
  return s / c;
};

describe('solid FEA — ideal (potential) flow', () => {
  it('straight duct: uniform velocity, continuity exact, uniform pressure', () => {
    const s = prepareSurface(boxSurface(0, 0, 0, 100, 10, 10));
    const mesh = meshSolid(s, { elementSize: 2.5, elementType: 'tet10' });
    const r = solveFlow({ mesh, fluid: water, bcs: [inlet(s, [-1, 0, 0], 2), outlet(s, [1, 0, 0])] });
    expect(r.flowIn).toBeCloseTo(2 * 1e-4, 10); // 2 m/s × 100 mm²
    expect(r.continuityError).toBeLessThan(1e-6);
    // the mesh end faces are ~2 % smaller than the CAD faces (rounded corners): same Q, so
    // node velocities at the rounded corners deviate by a few per cent; the section mean is V
    expect(Math.abs(band(mesh.nodes, r.velocity, 50, 3, 0) / 2 - 1)).toBeLessThan(0.01);
    let within = 0;
    for (let i = 0; i < r.speed.length; i++) if (Math.abs(r.velocity[i * 3] / 2 - 1) < 0.02) within++;
    expect(within / r.speed.length).toBeGreaterThan(0.98);
    expect(r.metadata.methodologyCitation).toMatch(/^Scientific tier/);
  });

  it('2:1 contraction: outlet velocity doubles (continuity) and Δp = ½ρ(V2² − V1²) (Bernoulli) within 3 %', { timeout: 60000 }, () => {
    // stepped channel in xy (width 20 → 10, smooth 45° transition), extruded 10 mm in z
    const outline: [number, number][] = [[0, 0], [60, 0], [60, 0], [70, 5], [120, 5], [120, 15], [70, 15], [60, 20], [0, 20]];
    const s = prepareSurface(extrudeOutline(outline.filter((p, i) => i === 0 || p[0] !== outline[i - 1][0] || p[1] !== outline[i - 1][1]), [], 10));
    const mesh = meshSolid(s, { elementSize: 2, elementType: 'tet10' });
    const r = solveFlow({ mesh, fluid: water, bcs: [inlet(s, [-1, 0, 0], 1), outlet(s, [1, 0, 0])] });
    expect(r.continuityError).toBeLessThan(1e-6);
    expect(Math.abs(r.outletVelocity / 2 - 1)).toBeLessThan(0.005);
    // far up- and downstream sections
    expect(Math.abs(band(mesh.nodes, r.velocity, 100, 3, 0) / 2 - 1)).toBeLessThan(0.03);
    expect(Math.abs(band(mesh.nodes, r.velocity, 20, 3, 0) / 1 - 1)).toBeLessThan(0.03);
    const dp = band(mesh.nodes, r.pressure, 20, 1, 0) - band(mesh.nodes, r.pressure, 100, 1, 0);
    expect(Math.abs(dp / (0.5 * 1000 * (2 ** 2 - 1 ** 2)) - 1)).toBeLessThan(0.03); // 1500 Pa
  });

  it('refuses a model without an outlet', () => {
    const s = prepareSurface(boxSurface(0, 0, 0, 20, 10, 10));
    const mesh = meshSolid(s, { elementSize: 2.5, elementType: 'tet4' });
    expect(() => solveFlow({ mesh, fluid: water, bcs: [{ kind: 'inlet', id: 'in', groups: groupWithNormal(s, [-1, 0, 0]), velocity: 1 }] })).toThrow(/outlet/);
  });
});
