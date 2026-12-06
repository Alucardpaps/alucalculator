/**
 * Helical compression spring geometry against EN 13906-1:2013 closed-form equations.
 * Values below are hand-evaluated from the equations quoted in springStandards.ts.
 */
import { describe, expect, it } from 'vitest';
import { calculateHelicalSpring } from '@/data/mechanical/springStandards';

const base = {
    wireDiameter: 2, meanDiameter: 20, freeLength: 60, activeCoils: 8,
    endType: 'squared_ground' as const, appliedForce1: 5, appliedForce2: 20, materialId: 'en10270-1-sh',
};

describe('EN 13906-1 compression spring', () => {
    it('rate R = G·d⁴ / (8·D³·n)', () => {
        const r = calculateHelicalSpring(base);
        expect(r.R).toBeCloseTo(81500 * 16 / (8 * 8000 * 8), 6); // 2.547 N/mm
    });
    it('stress correction k = (w + 0.5)/(w − 0.75) (Bergsträsser, eq. 8), not Wahl', () => {
        const r = calculateHelicalSpring(base);
        expect(r.kw).toBeCloseTo(10.5 / 9.25, 6); // 1.1351 (Wahl would give 1.1448)
    });
    it('ground ends: nt = n + 2, Lc = nt·d', () => {
        const r = calculateHelicalSpring(base);
        expect(r.nt).toBe(10);
        expect(r.Lc).toBeCloseTo(20, 9);
    });
    it('closed, unground ends: nt = n + 2, Lc = (nt + 1.5)·d', () => {
        const r = calculateHelicalSpring({ ...base, endType: 'squared_unground' });
        expect(r.nt).toBe(10);
        expect(r.Lc).toBeCloseTo(23, 9);
    });
    it('radial expansion at solid ΔDe = 0.1·(m² − 0.8·m·d − 0.2·d²)/D', () => {
        const r = calculateHelicalSpring(base);
        const m = (60 - 2 * 2) / 8; // 7 mm pitch
        expect(r.deltaDe_c).toBeCloseTo(0.1 * (m * m - 0.8 * m * 2 - 0.2 * 4) / 20, 9); // 0.1990 mm
    });
    it('buckling: short spring (L0/D = 3) is buckling-proof for ground ends', () => {
        const r = calculateHelicalSpring(base);
        expect(r.requiresMandrel).toBe(false);
        expect(r.criticalDeflection).toBe(60); // unchanged = no finite sK
    });
    it('buckling: sK from eq. (21) for a slender spring, ν = 0.5', () => {
        const r = calculateHelicalSpring({ ...base, freeLength: 200, activeCoils: 30, appliedForce2: 40 });
        const GE = 81500 / 206000;
        const root = 1 - ((1 - GE) / (0.5 + GE)) * (Math.PI * 20 / (0.5 * 200)) ** 2;
        const sK = 200 * (0.5 / (1 - GE)) * (1 - Math.sqrt(root));
        expect(r.criticalDeflection).toBeCloseTo(sK, 6); // ≈ 23.7 mm
        expect(r.s2).toBeGreaterThan(sK);
        expect(r.requiresMandrel).toBe(true);
    });
    it('natural frequency fe = (d / (2π·n·D²))·√(G/(2ρ)) ≈ 3.56·10⁵·d/(n·D²) Hz for steel', () => {
        const r = calculateHelicalSpring(base);
        expect(r.resonanceFreq / (3.56e5 * 2 / (8 * 400))).toBeGreaterThan(0.99);
        expect(r.resonanceFreq / (3.56e5 * 2 / (8 * 400))).toBeLessThan(1.02);
    });
});
