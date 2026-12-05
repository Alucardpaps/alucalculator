import { describe, expect, it } from 'vitest';
import { din5480Geometry } from '@/engines/splines/din5480';

// DIN 5480-1:2006 Table 3 / clause 7.1. Example W 30 × 2 × 14 (dB 30 row of Table 1, m 2).
describe('DIN 5480-1 spline diameters', () => {
    const g = din5480Geometry({ dB: 30, m: 2, z: 14 });

    it('addendum modification from dB = m·z + 2xm + 1.1m', () => {
        // 30 = 28 + 4x + 2.2  →  x = −0.05
        expect(g.x1).toBeCloseTo(-0.05, 12);
        expect(g.warnings).toEqual([]);
    });

    it('shaft tip / root and hub tip / root (theoretical, hfP = 0.55m)', () => {
        expect(g.da1).toBeCloseTo(30 - 0.2 * 2, 12);  // dB − 0.2m = 29.6
        expect(g.df1).toBeCloseTo(30 - 2.2 * 2, 12);  // dB − 2.2m = 25.6
        expect(g.da2).toBeCloseTo(30 - 2.0 * 2, 12);  // |da2| = dB − 2m = 26.0
        expect(g.df2).toBeCloseTo(30, 12);            // |df2| = dB
        expect(g.rootFilletRadius).toBeCloseTo(0.32, 12);
        expect(g.tier).toBe('Normative');
    });

    it('process-dependent roots (clause 7.1)', () => {
        expect(din5480Geometry({ dB: 30, m: 2, z: 14, process: 'hobbing' }).df1).toBeCloseTo(25.6 - 0.2, 12);
        const mb = din5480Geometry({ dB: 30, m: 2, z: 14, process: 'mill-broaching' });
        expect(mb.df1).toBeCloseTo(25.6 - 0.4, 12);
        expect(mb.df2).toBeCloseTo(30 + 0.4, 12);
        const cr = din5480Geometry({ dB: 30, m: 2, z: 14, process: 'cold-rolling' });
        expect(cr.df1).toBeCloseTo(25.6 - 1.16, 12);
        expect(cr.rootFilletRadius).toBeCloseTo(1.08, 12);
    });

    it('flags an addendum modification outside the DIN 5480 range', () => {
        expect(din5480Geometry({ dB: 30, m: 2, z: 10 }).warnings.length).toBe(1); // x = 0.95
    });
});
