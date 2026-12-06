/**
 * Belt conveyor drive — reference checks.
 *
 * References (quoted from memory; values hand-checked):
 *  - Eytelwein / capstan: μ = 0.3, θ = 180° ⇒ e^(μθ) = e^0.9425 = 2.566; for F_U = 10 kN,
 *    T2 = 10 000/1.566 ≈ 6384 N and T1 ≈ 16 384 N.
 *  - ISO 5048 / DIN 22101 C·f form: load per metre m_G = Q/(3.6·v): 360 t/h at 2 m/s ⇒ 50 kg/m.
 *    Horizontal, L = 100 m, C = 1.78, f = 0.02, m_R = 20, m_B = 15, m_G = 50 kg/m:
 *    F_U = 1.78·0.02·100·9.81·(20 + 80) = 3492 N. Lift of 10 m adds 10·9.81·50 = 4905 N.
 */

import { describe, expect, it } from 'vitest';
import { calculateConveyor } from '@/lib/calculations/conveyorHeatExchanger';

const base = { length_m: 100, lift_m: 0, beltSpeed_m_s: 2, capacity_t_h: 360, beltMass_kg_m: 15, idlerMass_kg_m: 20, frictionFactor: 0.02, coefficientC: 1.78, drumDiameter_mm: 500, wrapAngle_deg: 180, frictionCoefficient: 0.3, driveEfficiency: 0.9 };

describe('Belt conveyor', () => {
    it('main resistance, power, drum speed and torque', () => {
        const r = calculateConveyor(base).result;
        expect(r.loadPerMetre_kg_m).toBeCloseTo(50, 9);
        expect(r.effectivePull_n).toBeCloseTo(3492.4, 1);
        expect(r.drumPower_kw).toBeCloseTo(6.985, 3);
        expect(r.drumSpeed_rpm).toBeCloseTo(76.39, 2);
        expect(r.drumTorque_nm).toBeCloseTo(873.1, 1);
    });
    it('lift term and Eytelwein tensions', () => {
        const l = calculateConveyor({ ...base, lift_m: 10 }).result;
        expect(l.liftResistance_n).toBeCloseTo(4905, 6);
        const r = calculateConveyor({ ...base, specialResistances_n: 10000 - 3492.4 }).result;
        expect(r.eytelweinFactor).toBeCloseTo(2.566, 3);
        expect(r.slackSideTension_n).toBeCloseTo(6384, -1);
        expect(r.tightSideTension_n / r.slackSideTension_n).toBeCloseTo(r.eytelweinFactor, 9);
    });
    it('downhill warns; invalid input throws', () => {
        expect(calculateConveyor({ ...base, lift_m: -15 }).metadata.warnings.some((w) => w.includes('regenerative'))).toBe(true);
        expect(() => calculateConveyor({ ...base, coefficientC: 0.5 })).toThrow();
    });
});
