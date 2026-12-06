/**
 * Audit (calculator honesty pass, item 2) — ISO 6336 factors that replaced the heuristic fits.
 *
 * Sources and status:
 *  - YFa / YSa reference values: DIN 3990-3:1987 and ISO 6336-3 charts for load at the tip,
 *    basic rack αn 20°, haP0 = 1.25 mn, ρaP0 = 0.38 mn, x = 0, as tabulated in common handbooks
 *    (z 17: 2.97/1.52, 20: 2.80/1.55, 25: 2.62/1.59, 30: 2.52/1.625, 40: 2.40/1.67, 50: 2.32/1.70,
 *    100: 2.18/1.79). Read from memory of the chart tables, NOT from the printed standard — a human
 *    must check them. They were not used to fit anything: the 30° tangent geometry reproduces them.
 *  - Kv Method B / KHα Method B: no published worked example was available in this session
 *    (the ISO sample PDF is encrypted). The tests below check the implementation against a hand
 *    evaluation of the same equations, i.e. internal consistency only. Ledger status stays PARTIAL.
 * Written after the implementation (not red-first); the old heuristic YF (2.85 at z 20) would fail
 * the 0.02 tolerance of the chart check.
 */
import { describe, expect, it } from 'vitest';
import {
    calculateIso6336Mesh,
    iso6336KvMethodB,
    iso6336ToothRoot,
    iso6336TransverseFactors,
    stressCorrectionYS,
    toothFormFactorYF,
    ISO6336_FACTOR_METHODS,
} from '@/lib/iso6336';

const CHART: Array<[number, number, number]> = [
    [17, 2.97, 1.52],
    [20, 2.8, 1.55],
    [25, 2.62, 1.59],
    [30, 2.52, 1.625],
    [40, 2.4, 1.67],
    [50, 2.32, 1.7],
    [100, 2.18, 1.79],
];

describe('ISO 6336-3 30° tangent YF / YS', () => {
    it.each(CHART)('z = %i: YFa ≈ %f, YSa ≈ %f (chart, load at tip)', (z, yfa, ysa) => {
        expect(Math.abs(toothFormFactorYF(z, 0) - yfa)).toBeLessThan(0.02);
        expect(Math.abs(stressCorrectionYS(z, 0) - ysa)).toBeLessThan(0.015);
    });

    it('positive profile shift lowers YF and raises YS', () => {
        expect(toothFormFactorYF(20, 0.5)).toBeLessThan(toothFormFactorYF(20, 0));
        expect(stressCorrectionYS(20, 0.5)).toBeGreaterThan(stressCorrectionYS(20, 0));
    });

    it('Method B (outer point of single contact) moves the load inward: YF < YFa, YS > YSa', () => {
        const tip = iso6336ToothRoot({ zn: 20, loadAt: 'tip' });
        const b = iso6336ToothRoot({ zn: 20, loadAt: 'opstc', epsilonAlphaN: 1.6 });
        expect(b.YF).toBeLessThan(tip.YF);
        expect(b.YS).toBeGreaterThan(tip.YS);
        expect(b.sFn).toBeCloseTo(tip.sFn, 12); // the critical section does not depend on the load point
        expect(b.qs).toBeGreaterThanOrEqual(1);
    });

    it('mesh YF·YS (Method B) agrees with YFa·YSa·Yε (Method C) within 10 %', () => {
        const r = calculateIso6336Mesh({ mn: 2, z1: 20, z2: 40, b: 20, torqueNm: 50, rpmPinion: 1000 });
        const yEps = 0.25 + 0.75 / r.epsilonAlpha;
        const methodC = toothFormFactorYF(20) * stressCorrectionYS(20) * yEps;
        expect(Math.abs(r.YF1 * r.YS1 - methodC) / methodC).toBeLessThan(0.1);
    });
});

describe('ISO 6336-1 Method B Kv (hand evaluation of the same equations)', () => {
    // z1 20, u 3, dm1 60, db1 56.38, steel, cγα 20, c′ 14, fpb,eff = ff,eff = 8 µm, KA·Ft/b 200 N/mm, εγ 1.6
    const base = {
        z1: 20, u: 3, dm1: 60, db1: 56.38, cPrime: 14, cGammaAlpha: 20,
        fpbEff: 8, ffEff: 8, lineLoadKA: 200, epsilonGamma: 1.6,
    };
    // mred = (π/8)(60/56.38)²·60² / (1/ρ + 1/(9ρ)) = 0.011283 kg/mm; nE1 = 30000/(20π)·sqrt(20/mred) = 20102 min⁻¹
    it('reduced mass and resonance speed', () => {
        const r = iso6336KvMethodB({ ...base, rpm1: 1000 });
        expect(r.mred).toBeCloseTo(0.011283, 5);
        expect(r.nE1).toBeCloseTo(20102.4, 0);
    });
    it('subcritical: Kv = N·(Cv1Bp + Cv2Bf + Cv3) + 1 = 1.0298 at 1000 min⁻¹', () => {
        const r = iso6336KvMethodB({ ...base, rpm1: 1000 });
        expect(r.regime).toBe('subcritical');
        expect(r.Bp).toBeCloseTo(0.56, 6);
        expect(r.Kv).toBeCloseTo(1.02983, 4);
    });
    it('main resonance (N = 1): Kv = Cv1Bp + Cv2Bf + Cv4 + 1 = 2.2696', () => {
        const r = iso6336KvMethodB({ ...base, rpm1: 20102.4 });
        expect(r.regime).toBe('main_resonance');
        expect(r.Kv).toBeCloseTo(2.2696, 4);
    });
    it('supercritical (N = 2): Kv = Cv5Bp + Cv6Bf + Cv7, Cv7 = 0.125·sin(π(εγ − 2)) + 0.875', () => {
        const r = iso6336KvMethodB({ ...base, rpm1: 2 * 20102.4 });
        expect(r.regime).toBe('supercritical');
        const cv7 = 0.125 * Math.sin(Math.PI * (1.6 - 2)) + 0.875;
        expect(r.Kv).toBeCloseTo(0.47 * 0.56 * 2 + cv7, 6);
    });
});

describe('ISO 6336-1 Method B KHα', () => {
    it('εγ ≤ 2: (εγ/2)(0.9 + 0.4·cγα(fpb − yα)/(FtH/b)), capped at εγ/(εα·Zε²)', () => {
        const r = iso6336TransverseFactors({ epsilonGamma: 1.6, epsilonAlpha: 1.6, Zeps: 0.93, cGammaAlpha: 20, fpbMinusYa: 5, FtHPerB: 400 });
        // term = 20·5/400 = 0.25 → 0.8·(0.9 + 0.1) = 0.8 → floored at 1
        expect(r.KHalpha).toBe(1);
        const r2 = iso6336TransverseFactors({ epsilonGamma: 1.6, epsilonAlpha: 1.6, Zeps: 0.93, cGammaAlpha: 20, fpbMinusYa: 20, FtHPerB: 100 });
        // term = 4 → 0.8·(0.9 + 1.6) = 2.0, cap 1/0.93² = 1.156
        expect(r2.KHalpha).toBeCloseTo(1 / 0.93 ** 2, 6);
    });
});

describe('labels', () => {
    it('KHβ is still declared Heuristic; Kv / KHα / YF are declared unverified Scientific', () => {
        expect(ISO6336_FACTOR_METHODS.KHbeta).toMatch(/Heuristic/);
        expect(ISO6336_FACTOR_METHODS.Kv).toMatch(/Scientific, unverified/);
        expect(ISO6336_FACTOR_METHODS.KHalpha).toMatch(/Scientific, unverified/);
        expect(ISO6336_FACTOR_METHODS.YF).toMatch(/30° tangent/);
    });
});
