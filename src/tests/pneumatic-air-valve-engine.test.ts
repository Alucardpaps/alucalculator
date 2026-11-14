/**
 * Pneumatic air consumption and valve sizing — reference checks.
 *
 * References (quoted from memory, hand-checked):
 *  - Free air per stroke V0 = A·s·(p + 1.013)/1.013 (Festo / SMC air-consumption method):
 *    Ø50, stroke 100, 6 bar → 196 350 mm³ × 6.923 = 1.359 L per extend stroke.
 *  - Kv definition (IEC 60534): 1 m³/h of water at 1 bar drop ⇒ Kv = 1; Cv = 1.156·Kv.
 *    10 m³/h water at 4 bar ⇒ Kv = 5.
 *  - ISO 6358 choked flow: C = 1 dm³/(s·bar), p1 = 7 bar abs, 293 K ⇒ Q = 7 dm³/s = 420 NL/min,
 *    and at p2/p1 = b the subsonic law equals the choked value (continuity of the ellipse).
 */

import { describe, expect, it } from 'vitest';
import { calculateAirConsumption, calculatePneumaticValve, iso6358Flow_dm3_s, liquidKv, P_ATM_BAR } from '@/lib/calculations/fluidPowerSizing';

describe('Air consumption', () => {
    it('single-acting Ø50 × 100 at 6 bar', () => {
        const r = calculateAirConsumption({ bore_mm: 50, rod_mm: 20, stroke_mm: 100, pressure_bar: 6, cyclesPerMin: 10, action: 'single' }).result;
        expect(r.freeAirPerCycle_l).toBeCloseTo(1.359, 3);
        expect(r.freeAirFlow_nl_min).toBeCloseTo(13.59, 2);
        expect(r.extendForceTheoretical_n).toBeCloseTo(1178.1, 1);
    });
    it('double-acting adds the annulus stroke; bad input throws', () => {
        const r = calculateAirConsumption({ bore_mm: 50, rod_mm: 20, stroke_mm: 100, pressure_bar: 6, cyclesPerMin: 1, action: 'double' }).result;
        const annulus = ((Math.PI / 4) * (2500 - 400) * 100 * (6 + P_ATM_BAR)) / P_ATM_BAR / 1e6;
        expect(r.freeAirPerCycle_l).toBeCloseTo(1.359 + annulus, 3);
        expect(() => calculateAirConsumption({ bore_mm: 50, rod_mm: 60, stroke_mm: 100, pressure_bar: 6, cyclesPerMin: 1, action: 'double' })).toThrow();
    });
});

describe('Valve sizing', () => {
    it('liquid Kv / Cv', () => {
        expect(liquidKv(1, 1).kv).toBeCloseTo(1, 12);
        const r = liquidKv(10, 4);
        expect(r.kv).toBeCloseTo(5, 12);
        expect(r.cv).toBeCloseTo(5.78, 2);
    });
    it('ISO 6358 choked flow and continuity at p2/p1 = b', () => {
        expect(iso6358Flow_dm3_s(1, 7, 1, 0.3) * 60).toBeCloseTo(420, 9);
        expect(iso6358Flow_dm3_s(1, 7, 7 * 0.3, 0.3)).toBeCloseTo(7, 9);
        expect(iso6358Flow_dm3_s(1, 7, 7, 0.3)).toBeCloseTo(0, 9);
    });
    it('required C inverts the flow law', () => {
        const out = calculatePneumaticValve({ flow_nl_min: 600, upstream_bar: 6, downstream_bar: 5, criticalRatio_b: 0.3 });
        const back = iso6358Flow_dm3_s(out.result.sonicConductance, 6 + P_ATM_BAR, 5 + P_ATM_BAR, 0.3) * 60;
        expect(back).toBeCloseTo(600, 6);
        expect(out.result.choked).toBe(false);
        expect(() => calculatePneumaticValve({ flow_nl_min: 600, upstream_bar: 5, downstream_bar: 6, criticalRatio_b: 0.3 })).toThrow();
    });
});
