import { describe, it, expect } from 'vitest';
import { calculateGearGeometry, DEFAULT_GEAR_PARAMS } from '@/engines/math/involute';
import { signedArea, hasSelfIntersection } from '@/engines/gears';
describe('legacy calculateGearGeometry via kernel', () => {
  it('closed, CCW, radii', () => {
    const g = calculateGearGeometry({ ...DEFAULT_GEAR_PARAMS, module: 2, teethCount: 20 });
    const c = g.fullGearContour;
    expect(c[0]).toEqual(c[c.length - 1]);
    const loop = c.slice(0, -1);
    expect(signedArea(loop)).toBeGreaterThan(0);
    expect(hasSelfIntersection(loop)).toBe(false);
    const rs = loop.map((p) => Math.hypot(p.x, p.y));
    expect(Math.max(...rs)).toBeCloseTo(g.addendumRadius, 3);
    expect(Math.min(...rs)).toBeCloseTo(g.dedendumRadius, 3);
    const st = g.singleToothProfile;
    const mid = (Math.atan2(st[0].y, st[0].x) + Math.atan2(st[st.length - 1].y, st[st.length - 1].x)) / 2;
    expect(mid).toBeCloseTo(Math.PI / 20, 2);
  });
});
