/**
 * Studio parts with CSG holes reach the solid mesher: three-bvh-csg output is split into
 * many patches by T-junctions; prepareSurface must orient them, keep the volume and keep the
 * drilled hole as one cylindrical face group.
 */
import { describe, it, expect } from 'vitest';
import { DEFAULT_DEMO_PART } from '@/design-studio/designStore';
import { partToSurface } from '@/design-studio/analysis/partSurface';
import { prepareSurface } from '@/engines/fea/solid/surface';
import { meshSolid } from '@/engines/fea/solid/tetMesher';

describe('solid FEA on a studio CSG part', () => {
  it('demo plate 80×40×10 with a Ø9 (M8 clearance) through hole', { timeout: 60000 }, () => {
    const s = prepareSurface(partToSurface(DEFAULT_DEMO_PART));
    const expected = 80 * 40 * 10 - Math.PI * 4.5 ** 2 * 10;
    expect(s.diagnostics.watertight).toBe(true);
    // the faceted 48-gon hole is 0.3 % smaller in area than the circle
    expect(Math.abs(s.diagnostics.volume / expected - 1)).toBeLessThan(0.001);
    const holes = s.groups.filter((g) => g.kind === 'cylindrical');
    expect(holes.length).toBe(1);
    expect(holes[0].concave).toBe(true);
    expect(holes[0].radius!).toBeCloseTo(4.5, 1);
    expect(s.groups.filter((g) => g.kind === 'planar').length).toBe(6);
    const m = meshSolid(s, { elementSize: 2.5, elementType: 'tet10' });
    expect(m.quality.invertedElements).toBe(0);
    expect(Math.abs(m.quality.volume / s.diagnostics.volume - 1)).toBeLessThan(0.01);
  });
});
