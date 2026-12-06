/**
 * Taylor tool life — reference checks.
 *
 * References (quoted from memory, not proof-read):
 *  - Groover, Fundamentals of Modern Manufacturing, Taylor-equation table: cemented carbide
 *    on steel n ≈ 0.25, C ≈ 500 m/min. With v = 200 m/min: T = (500/200)^(1/0.25) = 39.06 min.
 *  - Gilbert (1950) / Groover machining economics: T_mincost = (1/n − 1)(tc + Ct/Co),
 *    T_maxrate = (1/n − 1) tc. For n = 0.25, tc = 2 min, Ct = 5, Co = 0.5 /min:
 *    T_mincost = 3 · (2 + 10) = 36 min, v = 500 / 36^0.25 = 204.1 m/min;
 *    T_maxrate = 6 min, v = 500 / 6^0.25 = 319.5 m/min. Hand-calculated from the formulas.
 */

import { describe, expect, it } from 'vitest';
import { calculateTaylorToolLife, fitTaylor } from '@/lib/calculations/cuttingMechanics';

describe('Taylor tool life', () => {
    it('basic form, carbide on steel', () => {
        expect(calculateTaylorToolLife({ cuttingSpeed_m_per_min: 200, n: 0.25, C_m_per_min: 500 }).result.toolLife_min).toBeCloseTo(39.0625, 6);
    });

    it('minimum-cost and maximum-rate speeds', () => {
        const r = calculateTaylorToolLife({ cuttingSpeed_m_per_min: 200, n: 0.25, C_m_per_min: 500, toolChangeTime_min: 2, toolCostPerEdge: 5, machineRatePerMin: 0.5 }).result;
        expect(r.minCostToolLife_min).toBeCloseTo(36, 9);
        expect(r.minCostSpeed_m_per_min!).toBeCloseTo(204.12, 1);
        expect(r.maxRateToolLife_min).toBeCloseTo(6, 9);
        expect(r.maxRateSpeed_m_per_min!).toBeCloseTo(319.5, 1);
    });

    it('extended form reduces to the basic form for f = ap = 1 and lowers life for larger feed', () => {
        const basic = calculateTaylorToolLife({ cuttingSpeed_m_per_min: 150, n: 0.3, C_m_per_min: 400 }).result.toolLife_min;
        const ext1 = calculateTaylorToolLife({ cuttingSpeed_m_per_min: 150, n: 0.3, C_m_per_min: 400, feed_mm_per_rev: 1, feedExponent: 0.6, depthOfCut_mm: 1, depthExponent: 0.2 }).result.toolLife_min;
        expect(ext1).toBeCloseTo(basic, 9);
        const ext2 = calculateTaylorToolLife({ cuttingSpeed_m_per_min: 150, n: 0.3, C_m_per_min: 400, feed_mm_per_rev: 0.5, feedExponent: -0.6 }).result.toolLife_min;
        expect(ext2).toBeLessThan(basic);
    });

    it('fit from two tests reproduces n and C; invalid input throws, extrapolation warns', () => {
        const fit = fitTaylor(200, 39.0625, 300, Math.pow(500 / 300, 4));
        expect(fit.n).toBeCloseTo(0.25, 9);
        expect(fit.C_m_per_min).toBeCloseTo(500, 6);
        expect(() => calculateTaylorToolLife({ cuttingSpeed_m_per_min: 200, n: 1.2, C_m_per_min: 500 })).toThrow();
        expect(calculateTaylorToolLife({ cuttingSpeed_m_per_min: 20, n: 0.25, C_m_per_min: 500 }).metadata.warnings.length).toBeGreaterThan(0);
    });
});
