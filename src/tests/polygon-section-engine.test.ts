/**
 * Polygon section properties — checks against closed-form shapes.
 *
 * Closed forms (any mechanics-of-materials text, e.g. Gere & Goodno, Appendix "Properties of
 * plane areas"): rectangle Ix = b·h³/12; hollow rectangle (B·H³ − b·h³)/12; solid circle
 * I = π·r⁴/4; sharp-cornered equal angle 100 × 100 × 10 by composite areas + parallel axis:
 * A = 1900 mm², e = 28.684 mm, Ix = Iy = 1.80005·10⁶ mm⁴, Ixy = −1.06579·10⁶ mm⁴,
 * I1 = Ix + |Ixy| at 45°. (EN 10056-1 lists 177 cm⁴ for L100×100×10 because of root and toe
 * radii, from memory — the sharp-cornered value is used here.)
 */

import { describe, expect, it } from 'vitest';
import { angleSectionPoints, calculatePolygonSection, circlePoints, parsePointList, rectanglePoints } from '@/lib/calculations/polygonSection';

describe('Polygon section properties', () => {
    it('rectangle 100 × 50', () => {
        const r = calculatePolygonSection({ outer: rectanglePoints(100, 50) }).result;
        expect(r.area_mm2).toBeCloseTo(5000, 9);
        expect(r.centroidX_mm).toBeCloseTo(50, 9);
        expect(r.centroidY_mm).toBeCloseTo(25, 9);
        expect(r.ix_mm4).toBeCloseTo((100 * 50 ** 3) / 12, 4);
        expect(r.iy_mm4).toBeCloseTo((50 * 100 ** 3) / 12, 4);
        expect(r.ixy_mm4).toBe(0);
        expect(r.wx_mm3).toBeCloseTo((100 * 50 ** 2) / 6, 4);
        expect(r.massPerMetre_kg_per_m).toBeCloseTo(13.5, 9);
    });

    it('hollow rectangle 80 × 60 × 5, clockwise outer is normalised', () => {
        const outer = rectanglePoints(80, 60).reverse();
        const r = calculatePolygonSection({ outer, holes: [rectanglePoints(70, 50, 5, 5)] }).result;
        expect(r.area_mm2).toBeCloseTo(80 * 60 - 70 * 50, 9);
        expect(r.ix_mm4).toBeCloseTo((80 * 60 ** 3 - 70 * 50 ** 3) / 12, 3);
        expect(r.iy_mm4).toBeCloseTo((60 * 80 ** 3 - 50 * 70 ** 3) / 12, 3);
    });

    it('equal angle 100 × 100 × 10 (sharp corners)', () => {
        const r = calculatePolygonSection({ outer: angleSectionPoints(100, 100, 10) }).result;
        expect(r.area_mm2).toBeCloseTo(1900, 9);
        expect(r.centroidX_mm).toBeCloseTo(28.684, 3);
        expect(r.ix_mm4).toBeCloseTo(1.80005e6, -2);
        expect(r.ixy_mm4).toBeCloseTo(-1.06579e6, -2);
        expect(r.i1_mm4).toBeCloseTo(r.ix_mm4 + Math.abs(r.ixy_mm4), 3);
        expect(Math.abs(r.principalAngle_deg)).toBeCloseTo(45, 6);
    });

    it('circle r = 50 as a 720-gon and a tube', () => {
        const r = calculatePolygonSection({ outer: circlePoints(50, 720) }).result;
        expect(r.ix_mm4 / ((Math.PI * 50 ** 4) / 4)).toBeCloseTo(1, 3);
        const tube = calculatePolygonSection({ outer: circlePoints(50, 720), holes: [circlePoints(40, 720)] }).result;
        expect(tube.ix_mm4 / ((Math.PI * (50 ** 4 - 40 ** 4)) / 4)).toBeCloseTo(1, 3);
        expect(tube.polarMoment_mm4).toBeCloseTo(2 * tube.ix_mm4, 0);
    });

    it('point list parsing, invalid input throws, hole outside warns', () => {
        expect(parsePointList('0,0\n10 0\n10, 5; 0 5')).toHaveLength(4);
        expect(() => parsePointList('0,0,1')).toThrow();
        expect(() => calculatePolygonSection({ outer: [{ x: 0, y: 0 }, { x: 1, y: 1 }] })).toThrow();
        const out = calculatePolygonSection({ outer: rectanglePoints(10, 10), holes: [rectanglePoints(4, 4, 8, 8)] });
        expect(out.metadata.warnings.length).toBe(1);
    });
});
