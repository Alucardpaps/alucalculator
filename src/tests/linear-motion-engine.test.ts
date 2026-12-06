/**
 * Linear motion engine — reference checks.
 *
 * Printed references:
 *  - Power screw: Budynas & Nisbett, "Shigley's Mechanical Engineering Design", 10th ed.,
 *    Example 8-1 (square-thread power screw, d = 32 mm, p = 4 mm, double thread,
 *    f = fc = 0.08, dc = 40 mm, F = 6.4 kN). Printed answers: dm = 30 mm, dr = 28 mm,
 *    l = 8 mm, TR = 26.18 N*m, TL = 9.77 N*m, e = 0.311, tau = 6.07 MPa,
 *    sigma = -10.39 MPa, sigma_B = -12.9 MPa, sigma_b = 41.5 MPa, sigma' = 48.7 MPa.
 *  - Ball screw speed / buckling: THK General Catalog, Ball Screw, "Permissible Rotational
 *    Speed" (N1 = lambda2 * d1 / lb^2 * 1e7, lambda2 = 3.4 / 9.7 / 15.1 / 21.9) and
 *    "Permissible Axial Load" (P1 = eta2 * d1^4 / la^2 * 1e4, eta2 = 1.3 / 5.1 / 10.2 / 20.3).
 *    The catalogue coefficients are rounded, so they are matched within 5 % (worst case: 1.3 printed vs 1.25 exact).
 *
 * The printed values above were entered from the cited sources by the implementing agent
 * and cross-checked by hand calculation; page numbers were not re-checked against a
 * physical copy (see the ledger entry in verificationRegistry.ts).
 *
 * Formula-derived checks (not printed): ISO 3408-5 and ISO 14728-1 life equations.
 */

import { describe, expect, it } from 'vitest';
import {
    calculateBallScrew,
    calculateLinearGuide,
    calculatePowerScrew,
    type BallScrewInput,
    type ScrewEndFixity,
} from '@/modules/mechanical/LinearMotion/engine';

describe('Power screw — Shigley 10th ed. Example 8-1', () => {
    const { result, metadata } = calculatePowerScrew({
        threadForm: 'square',
        majorDiameter_mm: 32,
        pitch_mm: 4,
        starts: 2,
        axialLoad_n: 6400,
        threadFriction: 0.08,
        collarFriction: 0.08,
        collarMeanDiameter_mm: 40,
    });

    it('reproduces the printed geometry', () => {
        expect(result.meanDiameter_mm).toBe(30);
        expect(result.rootDiameter_mm).toBe(28);
        expect(result.lead_mm).toBe(8);
    });

    it('reproduces the printed torques and efficiency', () => {
        expect(result.raiseTorque_nm).toBeCloseTo(26.18, 2);
        expect(result.lowerTorque_nm).toBeCloseTo(9.77, 2);
        expect(result.threadLowerTorque_nm).toBeCloseTo(-0.466, 3);
        expect(result.efficiency).toBeCloseTo(0.311, 3);
        // Negative thread lowering torque = the thread alone is not self-locking.
        expect(result.selfLocking).toBe(false);
    });

    it('reproduces the printed stresses', () => {
        expect(result.bodyShearStress_mpa).toBeCloseTo(6.07, 2);
        expect(result.axialStress_mpa).toBeCloseTo(-10.39, 2);
        expect(result.threadBearingStress_mpa).toBeCloseTo(-12.9, 1);
        expect(result.threadRootBendingStress_mpa).toBeCloseTo(41.5, 1);
        expect(result.vonMisesStress_mpa).toBeCloseTo(48.7, 1);
    });

    it('returns traceable metadata with tier and source', () => {
        expect(metadata.methodologyType).toBe('empirical');
        expect(metadata.standardReference).toContain('Shigley');
        expect(metadata.methodologyCitation).toContain('Scientific tier');
        expect(metadata.calculationHash).toMatch(/^[0-9a-f]{16}$/);
        expect(metadata.validationStatus).toBe('warning');
    });

    it('rejects impossible inputs', () => {
        expect(() =>
            calculatePowerScrew({
                threadForm: 'square', majorDiameter_mm: 0, pitch_mm: 4, starts: 1, axialLoad_n: 1,
                threadFriction: 0.1, collarFriction: 0, collarMeanDiameter_mm: 0,
            }),
        ).toThrow();
    });
});

describe('Ball screw', () => {
    const base: BallScrewInput = {
        lead_mm: 10,
        rootDiameter_mm: 20,
        axialLoad_n: 5000,
        efficiency: 0.9,
        dynamicLoadRating_n: 25000,
        speed_rpm: 1000,
        unsupportedLength_mm: 1000,
        endFixity: 'supported-supported',
    };

    it('applies the ISO 3408-5 life equation (formula-derived)', () => {
        const { result, metadata } = calculateBallScrew(base);
        // (25000 / 5000)^3 * 1e6 = 125e6 rev; / (60 * 1000) = 2083.3 h; * 10 mm = 1250 km
        expect(result.life_rev).toBeCloseTo(125e6, 0);
        expect(result.life_h).toBeCloseTo(2083.33, 1);
        expect(result.life_km).toBeCloseTo(1250, 6);
        // T = 5000 * 10 / (2 * pi * 0.9) = 8842 N*mm
        expect(result.driveTorque_nm).toBeCloseTo(8.842, 3);
        expect(metadata.methodologyType).toBe('normative');
        expect(metadata.standardReference).toContain('ISO 3408-5');
    });

    const speedCoefficient: Record<ScrewEndFixity, number> = {
        'fixed-free': 3.4, 'supported-supported': 9.7, 'fixed-supported': 15.1, 'fixed-fixed': 21.9,
    };
    const bucklingCoefficient: Record<ScrewEndFixity, number> = {
        'fixed-free': 1.3, 'supported-supported': 5.1, 'fixed-supported': 10.2, 'fixed-fixed': 20.3,
    };

    it.each(Object.keys(speedCoefficient) as ScrewEndFixity[])(
        'matches the THK catalogue speed and buckling coefficients for %s',
        (endFixity) => {
            const { result } = calculateBallScrew({ ...base, endFixity });
            const d = base.rootDiameter_mm;
            const L = base.unsupportedLength_mm;
            const catalogSpeed = speedCoefficient[endFixity] * (d / L ** 2) * 1e7;
            const catalogLoad = bucklingCoefficient[endFixity] * (d ** 4 / L ** 2) * 1e4;
            expect(Math.abs(result.permissibleSpeed_rpm / catalogSpeed - 1)).toBeLessThan(0.05);
            expect(Math.abs(result.permissibleAxialLoad_n / catalogLoad - 1)).toBeLessThan(0.05);
        },
    );

    it('flags speed and buckling violations', () => {
        const { result, metadata } = calculateBallScrew({ ...base, speed_rpm: 5000, axialLoad_n: 9000 });
        expect(result.speedOk).toBe(false);
        expect(result.bucklingOk).toBe(false);
        expect(metadata.warnings).toHaveLength(2);
    });
});

describe('Linear guide — ISO 14728-1 life equation (formula-derived)', () => {
    it('ball guide rated at 50 km', () => {
        const { result } = calculateLinearGuide({
            rollingElement: 'ball', ratingBasis_km: 50, dynamicLoadRating_n: 20000,
            equivalentLoad_n: 2000, loadFactor: 1, stroke_mm: 500, cyclesPerMinute: 10,
        });
        // (20000 / 2000)^3 * 50 = 50 000 km; 50 000e6 mm / (2 * 500 * 10 * 60) = 83 333 h
        expect(result.life_km).toBeCloseTo(50000, 6);
        expect(result.life_h).toBeCloseTo(83333.33, 1);
    });

    it('roller guide rated at 100 km with a load factor', () => {
        const { result } = calculateLinearGuide({
            rollingElement: 'roller', ratingBasis_km: 100, dynamicLoadRating_n: 30000,
            equivalentLoad_n: 2000, loadFactor: 1.5, stroke_mm: 1000, cyclesPerMinute: 5,
        });
        // (30000 / 3000)^(10/3) * 100 = 215 443.5 km
        expect(result.lifeExponent).toBeCloseTo(10 / 3, 12);
        expect(result.life_km).toBeCloseTo(215443.47, 1);
    });
});
