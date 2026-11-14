/**
 * Hydraulic power unit — reference checks.
 *
 * References (fluid-power basics, quoted from memory; values hand-checked):
 *  - P[kW] = p[bar]·Q[L/min]/600: 100 bar at 60 L/min = 10 kW (the classic rule printed in
 *    hydraulic trainers, e.g. Bosch Rexroth, The Hydraulic Trainer Vol. 1).
 *  - Continuity: Ø63 piston at 100 mm/s → A = 3117.2 mm², Q = 18.70 L/min.
 *  - Line velocity: 60 L/min in a 20 mm bore → v = 0.001 / (π·0.01²) = 3.183 m/s.
 *  - Pressure from load: 50 kN on Ø100 (ηcyl = 1) → p = 50000 / 7853.98 mm² = 63.66 bar.
 */

import { describe, expect, it } from 'vitest';
import { calculateHydraulicUnit } from '@/lib/calculations/fluidPowerSizing';

const base = {
    bore_mm: 100,
    rod_mm: 56,
    extendSpeed_mm_s: 100,
    retractSpeed_mm_s: 100,
    extendLoad_n: 50000,
    cylinderEfficiency: 1,
    motorSpeed_rpm: 1450,
    lineId_mm: { suction: 50, pressure: 20, return: 32 },
};

describe('Hydraulic power unit', () => {
    it('pressure from load, flow from speed', () => {
        const r = calculateHydraulicUnit(base).result;
        expect(r.systemPressure_bar).toBeCloseTo(63.66, 2);
        expect(r.extendFlow_lpm).toBeCloseTo((7853.98 * 100 * 60) / 1e6, 2);
        expect(calculateHydraulicUnit({ ...base, bore_mm: 63, rod_mm: 36 }).result.extendFlow_lpm).toBeCloseTo(18.7, 2);
    });

    it('P = p·Q/600 and efficiency chain', () => {
        // Choose load and speed so that p = 100 bar and Q = 60 L/min on Ø100.
        const v = (60 * 1e6) / (60 * 7853.98163);
        const r = calculateHydraulicUnit({ ...base, extendLoad_n: 78539.8163, extendSpeed_mm_s: v, retractSpeed_mm_s: 10, pumpOverallEfficiency: 0.85, motorEfficiency: 0.9 }).result;
        expect(r.systemPressure_bar).toBeCloseTo(100, 6);
        expect(r.pumpFlow_lpm).toBeCloseTo(60, 6);
        expect(r.hydraulicPower_kw).toBeCloseTo(10, 6);
        expect(r.motorInputPower_kw).toBeCloseTo(10 / 0.85 / 0.9, 6);
        expect(r.lines.pressure.velocity_m_s).toBeCloseTo(3.183, 3);
        expect(r.tankVolume_l).toBeCloseTo(180, 6);
    });

    it('fast retract sets the pump; narrow suction line warns; bad input throws', () => {
        const out = calculateHydraulicUnit({ ...base, retractSpeed_mm_s: 400, lineId_mm: { suction: 15, pressure: 20, return: 32 } });
        expect(out.result.pumpFlow_lpm).toBeCloseTo(out.result.retractFlow_lpm, 9);
        expect(out.metadata.warnings.some((w) => w.startsWith('Suction'))).toBe(true);
        expect(out.metadata.methodologyCitation).toMatch(/^Heuristic tier/);
        expect(() => calculateHydraulicUnit({ ...base, rod_mm: 120 })).toThrow();
    });
});
