import { describe, it, expect } from 'vitest';
import { prepareSurface, SurfaceError } from '@/engines/fea/solid/surface';
import { meshSolid } from '@/engines/fea/solid/tetMesher';
import { boxSurface, bracketSurface, cylinderSurface, leverSurface, plateWithHoleSurface } from '@/engines/fea/solid/shapes';

describe('solid FE mesher (isosurface stuffing)', () => {
  it('prepares a box: 6 planar face groups, watertight, exact volume', () => {
    const s = prepareSurface(boxSurface(0, 0, 0, 100, 20, 10));
    expect(s.diagnostics.watertight).toBe(true);
    expect(s.groups.length).toBe(6);
    expect(s.groups.every((g) => g.kind === 'planar')).toBe(true);
    expect(s.diagnostics.volume).toBeCloseTo(20000, 6);
  });

  it('meshes a box with positive, well-shaped Tet10 elements and the right volume', () => {
    const s = prepareSurface(boxSurface(0, 0, 0, 100, 20, 10));
    const m = meshSolid(s, { elementSize: 4, elementType: 'tet10' });
    expect(m.quality.invertedElements).toBe(0);
    expect(m.quality.minScaledJacobian).toBeGreaterThan(0);
    expect(Math.abs(m.quality.volume / 20000 - 1)).toBeLessThan(0.01);
    // every boundary face got a face group
    expect(Array.from(m.boundaryFaceGroup).every((g) => g >= 0)).toBe(true);
    // console summary for tuning
    // eslint-disable-next-line no-console
    console.info('box', m.quality.elements, 'el', m.quality.nodes, 'nodes', 'SJmin', m.quality.minScaledJacobian.toFixed(3), 'SJmean', m.quality.meanScaledJacobian.toFixed(3), 'ARmax', m.quality.maxAspectRatio.toFixed(2), 'poor', m.quality.poorElements, 'JR', m.quality.minJacobianRatio.toFixed(3));
  });

  it('meshes a cylinder: one cylindrical face group of the right radius, volume within 1 %', () => {
    const s = prepareSurface(cylinderSurface(0, 0, 10, 0, 40, 64));
    const side = s.groups.find((g) => g.kind === 'cylindrical');
    expect(side).toBeDefined();
    expect(side!.radius!).toBeCloseTo(10, 1);
    expect(side!.concave).toBe(false);
    const m = meshSolid(s, { elementSize: 2, elementType: 'tet4' });
    const exact = s.diagnostics.volume;
    expect(Math.abs(m.quality.volume / exact - 1)).toBeLessThan(0.01);
    expect(m.quality.invertedElements).toBe(0);
  });

  it('meshes a plate with a hole and recognises the hole as a concave cylinder', () => {
    const s = prepareSurface(plateWithHoleSurface(100, 60, 10, 10));
    const hole = s.groups.find((g) => g.kind === 'cylindrical');
    expect(hole?.concave).toBe(true);
    expect(hole!.radius!).toBeCloseTo(10, 0);
    const m = meshSolid(s, { elementSize: 3, elementType: 'tet10' });
    expect(Math.abs(m.quality.volume / s.diagnostics.volume - 1)).toBeLessThan(0.015);
    expect(m.quality.invertedElements).toBe(0);
  });

  it('meshes the sample L-bracket and the two-hole lever (volume within 1.5 %)', () => {
    for (const surf of [bracketSurface(), leverSurface()]) {
      const s = prepareSurface(surf);
      expect(s.diagnostics.watertight).toBe(true);
      const m = meshSolid(s, { elementSize: 3, elementType: 'tet10' });
      expect(m.quality.invertedElements).toBe(0);
      expect(Math.abs(m.quality.volume / s.diagnostics.volume - 1)).toBeLessThan(0.015);
    }
    const lever = prepareSurface(leverSurface());
    expect(lever.groups.filter((g) => g.kind === 'cylindrical' && g.concave).length).toBe(2);
  });

  it('refuses an open surface with a clear message', () => {
    const b = boxSurface(0, 0, 0, 10, 10, 10);
    // drop the two triangles of one face → a 4-edge hole is closed automatically
    const closed = prepareSurface({ positions: b.positions, indices: b.indices.slice(0, 30) });
    expect(closed.diagnostics.holesFilled).toBe(1);
    expect(closed.diagnostics.volume).toBeCloseTo(1000, 6);
    // a large hole (limit 2 edges) is refused
    expect(() => prepareSurface({ positions: b.positions, indices: b.indices.slice(0, 30) }, { maxHoleEdges: 2 })).toThrow(SurfaceError);
    expect(() => prepareSurface({ positions: b.positions, indices: b.indices.slice(0, 30) }, { maxHoleEdges: 2 })).toThrow(/not watertight/);
  });

  it('merges coplanar faces split by T-junctions (STL with rectangular caps)', () => {
    const outline = [[0, 0], [40, 0], [40, 6], [23, 6], [23, 40], [17, 40], [17, 6], [0, 6]];
    const L = 120;
    const tris: number[][][] = [];
    const rects = [[[0, 0], [40, 0], [40, 6], [0, 6]], [[17, 6], [23, 6], [23, 40], [17, 40]]];
    for (const z of [0, L]) for (const r of rects) {
      const q = r.map(([x, y]) => [x, y, z]);
      if (z === 0) tris.push([q[0], q[2], q[1]], [q[0], q[3], q[2]]); else tris.push([q[0], q[1], q[2]], [q[0], q[2], q[3]]);
    }
    for (let i = 0; i < outline.length; i++) {
      const a = outline[i], b = outline[(i + 1) % outline.length];
      tris.push([[...a, 0], [...b, 0], [...b, L]], [[...a, 0], [...b, L], [...a, L]]);
    }
    const s = prepareSurface({ positions: Float64Array.from(tris.flat(2)), indices: new Uint32Array(0) });
    expect(s.diagnostics.tJunctionEdges).toBeGreaterThan(0);
    expect(s.diagnostics.watertight).toBe(true);
    expect(s.diagnostics.volume).toBeCloseTo((40 * 6 + 6 * 34) * L, 6);
    // 8 side faces + 2 end caps
    expect(s.groups.length).toBe(10);
    const m = meshSolid(s, { elementSize: 3, elementType: 'tet4' });
    expect(Math.abs(m.quality.volume / s.diagnostics.volume - 1)).toBeLessThan(0.01);
  });

  it('welds an unindexed STL-style triangle soup', () => {
    const b = boxSurface(0, 0, 0, 10, 20, 30);
    const soup = new Float64Array(b.indices.length * 3);
    for (let i = 0; i < b.indices.length; i++) soup.set(b.positions.subarray(b.indices[i] * 3, b.indices[i] * 3 + 3), i * 3);
    const s = prepareSurface({ positions: soup, indices: new Uint32Array(0) });
    expect(s.diagnostics.weldedVertices).toBe(8);
    expect(s.diagnostics.watertight).toBe(true);
  });
});
