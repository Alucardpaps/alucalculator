/**
 * Servo sizing with inertia matching — reference checks.
 *
 * Closed forms (rigid-body dynamics, any dynamics text; servo-maker sizing guides use the same):
 *  - Steel shaft Ø20 × 1000 mm, ρ = 7850 kg/m³: J = π·ρ·L·D⁴/32 = 1.233·10⁻⁴ kg·m².
 *  - 100 kg on a 10 mm lead screw: J = m·(l/2π)² = 2.533·10⁻⁴ kg·m².
 *  - Symmetric trapezoid with ta = t/3: v_max = 1.5·d/t (a common textbook profile result).
 *  - Gearbox i: reflected inertia scales with 1/i².
 */

import { describe, expect, it } from 'vitest';
import { calculateServoSizing, cylinderInertia_kgm2 } from '@/lib/calculations/servoSizing';

const screw = { kind: 'screw' as const, lead_mm: 10, screwDiameter_mm: 20, screwLength_mm: 1000, efficiency: 0.9 };
const base = { loadMass_kg: 100, externalForce_n: 0, transmission: screw, gearRatio: 1, motorInertia_kgm2: 1e-4, moveDistance_mm: 300, moveTime_s: 0.6, accelFraction: 1 / 3, dwellTime_s: 0.4 };

describe('Servo sizing', () => {
    it('screw shaft and reflected mass inertia', () => {
        expect(cylinderInertia_kgm2(20, 1000)).toBeCloseTo(1.233e-4, 6);
        const r = calculateServoSizing(base).result;
        expect(r.loadInertiaAtMotor_kgm2).toBeCloseTo(2.533e-4 + 1.233e-4, 6);
        expect(r.inertiaRatio).toBeCloseTo(3.766, 2);
    });
    it('trapezoid v_max = 1.5·d/t, torque from J·α, gearbox 1/i²', () => {
        const r = calculateServoSizing(base).result;
        expect(r.peakLinearSpeed_mm_s).toBeCloseTo(750, 9);
        expect(r.motorSpeed_rpm).toBeCloseTo(4500, 6);
        const alpha = (0.75 / 0.2) / (0.01 / (2 * Math.PI));
        expect(r.peakTorque_nm).toBeCloseTo(r.totalInertia_kgm2 * alpha, 9);
        const g = calculateServoSizing({ ...base, gearRatio: 3 }).result;
        expect(g.loadInertiaAtMotor_kgm2).toBeCloseTo(r.loadInertiaAtMotor_kgm2 / 9, 12);
    });
    it('load torque F·l/(2πη), RMS with dwell, ratio warning', () => {
        const r = calculateServoSizing({ ...base, externalForce_n: 500 }).result;
        expect(r.loadTorque_nm).toBeCloseTo((500 * 0.01) / (2 * Math.PI * 0.9), 9);
        const tc = 0.2;
        const rms = Math.sqrt((r.peakTorque_nm ** 2 * 0.2 + r.loadTorque_nm ** 2 * tc + r.decelTorque_nm ** 2 * 0.2) / 1.0);
        expect(r.rmsTorque_nm).toBeCloseTo(rms, 9);
        expect(calculateServoSizing({ ...base, motorInertia_kgm2: 2e-5 }).metadata.warnings.length).toBeGreaterThan(0);
        expect(() => calculateServoSizing({ ...base, accelFraction: 0.7 })).toThrow();
    });
});
