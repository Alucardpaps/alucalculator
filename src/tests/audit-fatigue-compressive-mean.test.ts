/**
 * Audit (calculator honesty pass, item 4) — compressive mean stress in mean-stress criteria.
 *
 * Source: Shigley's Mechanical Engineering Design, 9th ed., §6-12 (from memory): for ductile materials
 * with σm ≤ 0 the fatigue line is horizontal, Sa = Se → nf = Se/σa (no credit for compressive mean);
 * first-cycle yield in compression Sa − Sm = Sy → ny = Sy/(σa + |σm|). Goodman, Soderberg and Gerber
 * are stated for σm ≥ 0. Feeding a negative σm into (σa/Se + σm/Sut) = 1/n gives an unconservative n.
 *
 * Hand values: Sut 800, Sy 650, Se 0.85·0.9·400 = 306 MPa, σa 150, σm −100
 *   nf = 306/150 = 2.040 for Goodman, Soderberg and Gerber; ny = 650/250 = 2.600.
 *   The old code gave Goodman 1/(150/306 − 100/800) = 2.739 (+34 %) and ny = 650/50 = 13.0.
 */
import { describe, expect, it } from 'vitest';
import { meanStressSafetyFactors } from '@/lib/calculations/fatigueMeanStress';

const base = { Sut: 800, Sy: 650, Se: 306, sigmaA: 150 };

describe('mean-stress criteria with compressive mean stress', () => {
    it('σm < 0: fatigue factor limited by σa only (Shigley §6-12)', () => {
        const r = meanStressSafetyFactors({ ...base, sigmaM: -100 });
        expect(r.nGoodman).toBeCloseTo(2.04, 6);
        expect(r.nSoderberg).toBeCloseTo(2.04, 6);
        expect(r.nGerber).toBeCloseTo(2.04, 6);
        expect(r.nYield).toBeCloseTo(2.6, 6);
        expect(r.compressiveMean).toBe(true);
    });

    it('σm > 0: unchanged Goodman / Soderberg / Gerber / Langer', () => {
        const r = meanStressSafetyFactors({ ...base, sigmaM: 100 });
        expect(r.nGoodman).toBeCloseTo(1 / (150 / 306 + 100 / 800), 9);
        expect(r.nSoderberg).toBeCloseTo(1 / (150 / 306 + 100 / 650), 9);
        // Gerber: n·σa/Se + (n·σm/Sut)² = 1
        const n = r.nGerber;
        expect((n * 150) / 306 + ((n * 100) / 800) ** 2).toBeCloseTo(1, 9);
        expect(r.nYield).toBeCloseTo(650 / 250, 9);
        expect(r.compressiveMean).toBe(false);
    });

    it('a compressive mean never gives a larger factor than σm = 0', () => {
        const zero = meanStressSafetyFactors({ ...base, sigmaM: 0 });
        for (const sm of [-1, -50, -300]) {
            const r = meanStressSafetyFactors({ ...base, sigmaM: sm });
            expect(r.nGoodman).toBeLessThanOrEqual(zero.nGoodman + 1e-12);
            expect(r.nSoderberg).toBeLessThanOrEqual(zero.nSoderberg + 1e-12);
            expect(r.nYield).toBeLessThanOrEqual(zero.nYield + 1e-12);
        }
    });
});
