/**
 * Hertz contact and drive-component engines — reference checks.
 *
 * Printed references:
 *  - Johnson, K. L., "Contact Mechanics", Cambridge University Press, 1985:
 *      §4.2 sphere, nu = 0.3: tau_max = 0.31 p0 at z = 0.48 a
 *      §4.3 cylinder:         tau_max = 0.30 p0 at z = 0.78 b
 *    (Shigley 10th ed. §3-19 prints the same cylinder result as 0.30 p_max at z = 0.786 b.)
 *  - Shigley 10th ed. §16-5: for uniform wear the clutch torque at given p_a and D is a
 *    maximum when d = D / sqrt(3) = 0.577 D.
 *  - Surface stress at the centre of a sphere contact, sigma_x = -(1 + 2 nu) / 2 * p_max
 *    (Shigley §3-19 sphere equations at z = 0) = -0.8 p_max for nu = 0.3.
 *
 * Printed values were entered by the implementing agent from the cited sources and were not
 * re-checked against a physical copy (ledger PARTIAL). The coupling and stopping checks are
 * formula-derived: no printed worked example is claimed for them.
 */

import { describe, expect, it } from 'vitest';
import { calculateHertzContact } from '@/lib/calculations/hertzContact';
import {
    calculateCoupling,
    calculateDiscClutch,
    calculateStopping,
    nominalTorque_nm,
    OPTIMAL_DIAMETER_RATIO,
} from '@/lib/calculations/driveComponents';

const steel = { elasticModulus_mpa: 207000, poisson: 0.3 };

describe('Hertz contact', () => {
    it('sphere on flat: printed shear ratio and depth (Johnson §4.2)', () => {
        const { result } = calculateHertzContact({
            geometry: 'sphere',
            body1: { ...steel, diameter_mm: 25 },
            body2: { ...steel, diameter_mm: Infinity },
            force_n: 1000,
        });
        expect(result.shearRatio).toBeCloseTo(0.31, 2);
        expect(result.depthRatio).toBeCloseTo(0.48, 2);
        expect(result.profile[0].sigmaX / result.maxPressure_mpa).toBeCloseTo(-0.8, 6);
        // Closed form (formula-derived): a = cbrt(3F/8 * 2(1-nu^2)/E / (1/25)), p = 3F/(2 pi a^2)
        const a = Math.cbrt(((3 * 1000) / 8) * ((2 * (1 - 0.09)) / 207000) * 25);
        expect(result.contactHalfWidth_mm).toBeCloseTo(a, 9);
        expect(result.maxPressure_mpa).toBeCloseTo((3 * 1000) / (2 * Math.PI * a * a), 6);
    });

    it('parallel cylinders: printed shear ratio and depth (Johnson §4.3, Shigley §3-19)', () => {
        const { result, metadata } = calculateHertzContact({
            geometry: 'cylinder',
            body1: { ...steel, diameter_mm: 40 },
            body2: { ...steel, diameter_mm: 60 },
            force_n: 5000,
            length_mm: 20,
        });
        expect(result.shearRatio).toBeCloseTo(0.30, 2);
        expect(result.depthRatio).toBeCloseTo(0.786, 2);
        expect(metadata.standardReference).toContain('§3-19');
    });

    it('rejects a concave body that would not touch convexly', () => {
        expect(() =>
            calculateHertzContact({ geometry: 'sphere', body1: { ...steel, diameter_mm: 20 }, body2: { ...steel, diameter_mm: -10 }, force_n: 10 }),
        ).toThrow();
    });
});

describe('Disc clutch / brake — Shigley 10th ed. §16-5', () => {
    const torqueAt = (ratio: number) =>
        calculateDiscClutch({ model: 'uniform-wear', outerDiameter_mm: 200, innerDiameter_mm: 200 * ratio, maxPressure_mpa: 1, friction: 0.3, frictionSurfaces: 2, requiredTorque_nm: 0 })
            .result.torqueCapacity_nm;

    it('uniform-wear torque is greatest at the printed ratio d/D = 0.577', () => {
        expect(OPTIMAL_DIAMETER_RATIO).toBeCloseTo(0.577, 3);
        const best = torqueAt(OPTIMAL_DIAMETER_RATIO);
        for (const r of [0.4, 0.5, 0.55, 0.6, 0.65, 0.7]) expect(torqueAt(r)).toBeLessThan(best);
    });

    it('uniform pressure gives more torque than uniform wear for the same geometry (formula-derived)', () => {
        const base = { outerDiameter_mm: 200, innerDiameter_mm: 120, maxPressure_mpa: 1, friction: 0.3, frictionSurfaces: 2, requiredTorque_nm: 1000 };
        const wear = calculateDiscClutch({ ...base, model: 'uniform-wear' }).result;
        const pressure = calculateDiscClutch({ ...base, model: 'uniform-pressure' }).result;
        // Uniform wear: F = pi*1*120*80/2 = 15079.6 N; T = F*0.3*(320)/4 * 2 = 723.8 N*m
        expect(wear.actuatingForce_n).toBeCloseTo(15079.6, 1);
        expect(wear.torqueCapacity_nm).toBeCloseTo(723.82, 1);
        expect(pressure.torqueCapacity_nm).toBeGreaterThan(wear.torqueCapacity_nm);
        expect(wear.safetyFactor).toBeCloseTo(0.7238, 3);
    });
});

describe('Coupling and stopping (formula-derived)', () => {
    it('coupling: T = P / omega x service factor', () => {
        expect(nominalTorque_nm(15, 1460)).toBeCloseTo(98.11, 2);
        const { result, metadata } = calculateCoupling({ power_kw: 15, speed_rpm: 1460, serviceFactor: 1.5, catalogTorque_nm: 160 });
        expect(result.requiredTorque_nm).toBeCloseTo(147.16, 2);
        expect(result.adequate).toBe(true);
        expect(metadata.methodologyType).toBe('heuristic');
    });

    it('stopping: energy, time and temperature rise', () => {
        const { result } = calculateStopping({
            inertia_kgm2: 2, initialSpeed_rpm: 1500, brakeTorque_nm: 100, loadTorque_nm: 0, heatMass_kg: 5, specificHeat_j_kgK: 460,
        });
        const w = (2 * Math.PI * 1500) / 60;
        expect(result.kineticEnergy_j).toBeCloseTo(w * w, 6); // I w^2 / 2 with I = 2
        expect(result.stoppingTime_s).toBeCloseTo((2 * w) / 100, 9);
        expect(result.brakeHeat_j).toBeCloseTo(result.kineticEnergy_j, 6); // no load torque
        expect(result.temperatureRise_k).toBeCloseTo((w * w) / (5 * 460), 6);
    });
});
