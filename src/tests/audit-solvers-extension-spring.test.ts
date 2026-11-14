/**
 * Audit regression (AUDIT_SOLVERS.md, batch 1) — extension spring hook stress and initial tension.
 *
 * Independent references (quoted from memory; source text not re-read in this session):
 *  - Shigley's Mechanical Engineering Design, 9th ed., eq. (10-34): hook bending stress at A
 *      σA = F·[ (K)A · 16·D / (π·d³) + 4 / (π·d²) ],  (K)A = (4C1² − C1 − 1) / (4·C1·(C1 − 1))
 *    The bending moment on the hook is F·D/2 → 16·F·D/(π·d³), not 32·F·D/(π·d³).
 *    d = 2 mm, D = 16 mm (C1 = C = 8), F = 100 N → (K)A = 1.1027, σA = 1123.3 + 31.8 = 1155.1 MPa.
 *  - EN 13906-2:2013 §9 / Shigley eq. (10-6): initial tension stress is the UNCORRECTED shear
 *      τ0 = 8·D·F0 / (π·d³)  (no Wahl/Bergsträsser factor). F0 = 20 N → τ0 = 101.86 MPa.
 */
import { describe, expect, it } from 'vitest';
import { calculateHelicalSpring } from '@/data/mechanical/springStandards';

const base = {
    springKind: 'extension' as const,
    wireDiameter: 2,
    meanDiameter: 16,
    freeLength: 0,
    activeCoils: 10,
    endType: 'squared_ground' as const,
    hookType: 'german' as const,
    appliedForce1: 50,
    appliedForce2: 100,
    initialTensionForce: 20,
    materialId: 'en10270-1-sh',
};

describe('Extension spring hook bending & initial tension (audit)', () => {
    it('hook bending stress σb2 matches Shigley eq. 10-34 (1155 MPa)', () => {
        const r = calculateHelicalSpring(base);
        expect(r.sigma_b2).toBeCloseTo(1155.1, 0);
    });

    it('initial tension stress τ0 is uncorrected 8·D·F0/(π·d³) = 101.86 MPa', () => {
        const r = calculateHelicalSpring(base);
        expect(r.F0).toBe(20);
        expect(r.tau0).toBeCloseTo(101.86, 1);
    });
});
