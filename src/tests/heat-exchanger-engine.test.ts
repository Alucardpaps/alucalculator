/**
 * Heat exchanger — reference checks.
 *
 * References:
 *  - Incropera & DeWitt, Fundamentals of Heat and Mass Transfer (6th ed.), Example 11.1
 *    (quoted from memory): counterflow, oil 0.1 kg/s, cp 2131, 100 → 60 °C; water 0.2 kg/s,
 *    cp 4178, inlet 30 °C; U = 38.1 W/m²K ⇒ q = 8524 W, Tc,o = 40.2 °C, ΔT_lm = 43.2 K,
 *    A = 5.18 m² (L = 65.9 m for Ø25 mm).
 *  - Incropera Table 11.3: for Cr = 0 every arrangement gives ε = 1 − e^(−NTU); counterflow
 *    with Cr = 1 gives ε = NTU/(1 + NTU).
 */

import { describe, expect, it } from 'vitest';
import { calculateHeatExchanger, effectiveness, logMeanTemperatureDifference } from '@/lib/calculations/conveyorHeatExchanger';

const ex111 = { arrangement: 'counter' as const, hotInlet_c: 100, coldInlet_c: 30, hotCapacityRate_w_k: 0.1 * 2131, coldCapacityRate_w_k: 0.2 * 4178, overallU_w_m2k: 38.1 };

describe('Heat exchanger', () => {
    it('Incropera Example 11.1 sizing', () => {
        const r = calculateHeatExchanger({ ...ex111, mode: 'sizing', hotOutletTarget_c: 60 }).result;
        expect(r.duty_w).toBeCloseTo(8524, 0);
        expect(r.coldOutlet_c).toBeCloseTo(40.2, 1);
        expect(r.lmtd_k).toBeCloseTo(43.2, 1);
        expect(r.area_m2).toBeCloseTo(5.18, 2);
        expect(r.area_m2 / (Math.PI * 0.025)).toBeCloseTo(65.9, 0);
    });
    it('rating with the sized area returns the same outlet (LMTD ↔ ε-NTU consistency)', () => {
        const a = calculateHeatExchanger({ ...ex111, mode: 'sizing', hotOutletTarget_c: 60 }).result.area_m2;
        const r = calculateHeatExchanger({ ...ex111, mode: 'rating', area_m2: a }).result;
        expect(r.hotOutlet_c).toBeCloseTo(60, 6);
    });
    it('Table 11.3 limits', () => {
        for (const arr of ['counter', 'parallel', 'shell-tube-1-2'] as const) expect(effectiveness(2, 0, arr)).toBeCloseTo(1 - Math.exp(-2), 12);
        expect(effectiveness(3, 1, 'counter')).toBeCloseTo(0.75, 12);
        expect(effectiveness(50, 1, 'parallel')).toBeCloseTo(0.5, 9);
        expect(logMeanTemperatureDifference(20, 20)).toBe(20);
        expect(() => logMeanTemperatureDifference(-5, 10)).toThrow();
        expect(() => calculateHeatExchanger({ ...ex111, mode: 'sizing', hotOutletTarget_c: 20 })).toThrow();
    });
});
