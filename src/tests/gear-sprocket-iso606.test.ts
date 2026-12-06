import { describe, it, expect } from 'vitest';
import { generateSprocket, sprocketOutline, signedArea, hasSelfIntersection } from '@/engines/gears';

const DEG = Math.PI / 180;

describe('ISO 606 sprocket tooth form', () => {
    const base = { pitch: 12.7, rollerDiameter: 8.51 }; // 08B

    it('d, df, da range per ISO 606 (08B, z = 20)', () => {
        const s = generateSprocket({ ...base, z: 20 }).data;
        expect(s.d).toBeCloseTo(12.7 / Math.sin(Math.PI / 20), 9); // 81.18
        expect(s.df).toBeCloseTo(s.d - 8.51, 9);
        expect(s.daMax).toBeCloseTo(s.d + 1.25 * 12.7 - 8.51, 9);
        expect(s.daMin).toBeCloseTo(s.d + 12.7 * (1 - 1.6 / 20) - 8.51, 9);
        expect(s.da).toBeGreaterThanOrEqual(s.daMin);
        expect(s.da).toBeLessThanOrEqual(s.daMax);
    });

    it('min / max gap forms take ri, α, re from the right ISO limits', () => {
        const mn = generateSprocket({ ...base, z: 20, form: 'min' }).data;
        const mx = generateSprocket({ ...base, z: 20, form: 'max' }).data;
        expect(mn.ri).toBeCloseTo(0.505 * 8.51, 9);
        expect(mx.ri).toBeCloseTo(0.505 * 8.51 + 0.069 * Math.cbrt(8.51), 9);
        expect(mn.alphaDeg).toBeCloseTo(140 - 90 / 20, 9);
        expect(mx.alphaDeg).toBeCloseTo(120 - 90 / 20, 9);
        expect(mn.re).toBeCloseTo(0.008 * 8.51 * (400 + 180), 9);
        expect(mx.re).toBeCloseTo(0.12 * 8.51 * 22, 9);
    });

    for (const z of [9, 17, 20, 45]) {
        it(`z = ${z}: closed CCW outline, no self-intersection, roller seats without interference`, () => {
            const o = sprocketOutline({ ...base, z }, 0.002);
            expect(signedArea(o.outer)).toBeGreaterThan(0);
            expect(hasSelfIntersection(o.outer)).toBe(false);
            const s = generateSprocket({ ...base, z }).data;
            const rs = o.outer.map((p) => Math.hypot(p.x, p.y));
            expect(Math.max(...rs)).toBeLessThanOrEqual(s.da / 2 + 1e-6);
            // Bottom of the seat = r − ri (root diameter within the h11-type minus tolerance of df).
            expect(Math.min(...rs)).toBeCloseTo(s.d / 2 - s.ri, 3);
            // Every roller centre on the pitch circle keeps ≥ d1/2 clearance to the outline.
            for (let k = 0; k < z; k++) {
                const th = Math.PI / 2 + Math.PI / z + (2 * Math.PI * k) / z;
                const c = { x: (s.d / 2) * Math.cos(th), y: (s.d / 2) * Math.sin(th) };
                const dmin = Math.min(...o.outer.map((p) => Math.hypot(p.x - c.x, p.y - c.y)));
                expect(dmin).toBeGreaterThanOrEqual(8.51 / 2 - 1e-6);
            }
        });
    }

    it('flank is tangent to the seating arc (no kink at the junction)', () => {
        const h = generateSprocket({ ...base, z: 20 }, 0.001).halfProfile;
        let maxTurn = 0;
        for (let i = 1; i + 1 < h.length; i++) {
            const a1 = Math.atan2(h[i].y - h[i - 1].y, h[i].x - h[i - 1].x);
            const a2 = Math.atan2(h[i + 1].y - h[i].y, h[i + 1].x - h[i].x);
            let d = Math.abs(a2 - a1);
            if (d > Math.PI) d = 2 * Math.PI - d;
            maxTurn = Math.max(maxTurn, d);
        }
        expect(maxTurn).toBeLessThan(5 * DEG);
    });
});
