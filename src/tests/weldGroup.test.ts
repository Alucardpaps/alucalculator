/**
 * Regression — fillet weld group, elastic method.
 * Unit polar moments against Shigley 10th ed. Table 9-1 / Blodgett Table 5 closed forms, and a
 * full hand calculation for an eccentric bracket.
 */
import { describe, expect, it } from 'vitest';
import { computeWeldGroup, weldGroupMetadata, weldGroupProperties, weldGroupSegments } from '@/data/mechanical/weldGroup';

const Ju = (shape: Parameters<typeof weldGroupSegments>[0], b: number, d: number) =>
    weldGroupProperties(weldGroupSegments(shape, b, d)).Ju;

describe('unit polar moment Ju — Shigley Table 9-1', () => {
    const b = 80, d = 150;
    it('single line: d³/12', () => expect(Ju('line', b, d)).toBeCloseTo(d ** 3 / 12, 6));
    it('two vertical: d(3b² + d²)/6', () => expect(Ju('two-v', b, d)).toBeCloseTo((d * (3 * b * b + d * d)) / 6, 6));
    it('two horizontal: b(3d² + b²)/6', () => expect(Ju('two-h', b, d)).toBeCloseTo((b * (3 * d * d + b * b)) / 6, 6));
    it('L: [(b + d)⁴ − 6b²d²] / [12(b + d)]', () => expect(Ju('l', b, d)).toBeCloseTo(((b + d) ** 4 - 6 * b * b * d * d) / (12 * (b + d)), 6));
    it('C (open right): (8b³ + 6bd² + d³)/12 − b⁴/(2b + d)', () =>
        expect(Ju('c', b, d)).toBeCloseTo((8 * b ** 3 + 6 * b * d * d + d ** 3) / 12 - b ** 4 / (2 * b + d), 6));
    it('box: (b + d)³/6', () => expect(Ju('box', b, d)).toBeCloseTo((b + d) ** 3 / 6, 6));
    it('C centroid x̄ = b²/(2b + d)', () => {
        const p = weldGroupProperties(weldGroupSegments('c', b, d));
        expect(p.xc).toBeCloseTo((b * b) / (2 * b + d), 9);
        expect(p.yc).toBeCloseTo(d / 2, 9);
    });
});

describe('eccentric bracket — hand calculation', () => {
    // two vertical welds b = 100, d = 200, throat a = 5 mm (z = 5√2), P = 20 kN at 200 mm from the centroid
    const r = computeWeldGroup({ shape: 'two-v', b: 100, d: 200, z: 5 * Math.SQRT2, P: 20000, xP: 250, fu: 360, fy: 235 });
    it('geometry', () => {
        expect(r.Lw).toBe(400);
        expect(r.a).toBeCloseTo(5, 12);
        expect(r.J).toBeCloseTo(5 * (200 * (3 * 100 ** 2 + 200 ** 2)) / 6, 6);   // 11 666 666.7 mm⁴
        expect(r.M).toBeCloseTo(-20000 * 200, 6);                                 // clockwise
    });
    it('τ′ = 10 MPa, critical corner τ = √(34.286² + 27.143²) = 43.73 MPa', () => {
        expect(r.tauDirect).toBeCloseTo(10, 9);
        const tx = (4e6 * 100) / r.J, ty = 10 + (4e6 * 50) / r.J;
        expect(r.critical.tau).toBeCloseTo(Math.hypot(tx, ty), 9);
        expect(r.critical.tau).toBeCloseTo(43.73, 2);
        expect(r.critical.x).toBe(100);                                           // on the weld nearer the load
    });
    it('EN 1993-1-8 §4.5.3.3: S235 → βw 0.8, fvw,d = 360/(√3·0.8·1.25) = 207.8 MPa', () => {
        expect(r.betaW).toBe(0.8);
        expect(r.fvwd).toBeCloseTo(360 / (Math.sqrt(3) * 0.8 * 1.25), 9);
        expect(r.utilisation).toBeCloseTo(r.critical.tau / r.fvwd, 12);
        expect(r.zRequired).toBeCloseTo(5 * Math.SQRT2 * r.utilisation, 9);
    });
    it('a concentric load gives uniform shear', () => {
        const c = computeWeldGroup({ shape: 'box', b: 100, d: 100, z: 6, P: 10000, xP: 50, fu: 510, fy: 355 });
        expect(c.M).toBeCloseTo(0, 9);
        for (const p of c.points) expect(p.tau).toBeCloseTo(10000 / c.Aw, 9);
    });
    it('returns traceable metadata', () => {
        const m = weldGroupMetadata({ shape: 'two-v', b: 100, d: 200, z: 7, P: 20000, xP: 250, fu: 360, fy: 235 }, r);
        expect(m.standardReference).toContain('EN 1993-1-8');
        expect(m.methodologyType).toBe('empirical');
    });
});
