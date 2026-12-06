/**
 * Regression — Wire rope module (src/modules/mechanical/WireRope/engine.ts).
 * Tables against the FEM 1.001 Booklet 4 tables (reproduced by Kino Cranes, 2021) and
 * a hand calculation of a 4-fall hoist; slings against the EN 13414-1 mode factors.
 */
import { describe, expect, it } from 'vitest';
import {
    H_TABLE,
    ZP_TABLE,
    calculateHoistRope,
    calculateSling,
    reevingEfficiency,
    slingModeFactor,
    type HoistRopeInput,
} from '@/modules/mechanical/WireRope/engine';

describe('FEM 1.001 / ISO 4308-1 tables', () => {
    it('Zp running / static, Table T.4.2.2.1.2', () => {
        expect(Object.values(ZP_TABLE).map((z) => z.running)).toEqual([3.15, 3.35, 3.55, 4, 4.5, 5.6, 7.1, 9]);
        expect(Object.values(ZP_TABLE).map((z) => z.static)).toEqual([2.5, 2.5, 3, 3.5, 4, 4.5, 5, 5]);
    });
    it('H drums / pulleys / compensating, Table T.4.2.3.1.1', () => {
        expect(Object.values(H_TABLE).map((h) => h.drum)).toEqual([11.2, 12.5, 14, 16, 18, 20, 22.4, 25]);
        expect(Object.values(H_TABLE).map((h) => h.pulley)).toEqual([12.5, 14, 16, 18, 20, 22.4, 25, 28]);
        expect(Object.values(H_TABLE).map((h) => h.compensating)).toEqual([11.2, 12.5, 12.5, 14, 14, 16, 16, 18]);
    });
});

describe('reeving efficiency', () => {
    it('single fall or ideal sheaves → 1', () => {
        expect(reevingEfficiency(1, 0.98)).toBe(1);
        expect(reevingEfficiency(4, 1)).toBe(1);
    });
    it('4 falls, ηs = 0.98 → (1 − 0.98⁴)/(4·0.02) = 0.970398', () => {
        expect(reevingEfficiency(4, 0.98)).toBeCloseTo(0.970398, 6);
    });
});

describe('hoist rope — hand calculation', () => {
    // 5 t + 100 kg hook block, 4 falls, ηs 0.98, 1 guide sheave, M5 running, 14 mm 6×36 IWRC 1770
    const base: HoistRopeInput = {
        load_kg: 5000, hookBlockMass_kg: 100, falls: 4, sheaveEfficiency: 0.98, guideSheaves: 1,
        group: 'M5', duty: 'running', ropeDiameter_mm: 14,
        breakingForceSource: 'en12385', catalogueBreakingForce_kn: 0, ropeGrade_mpa: 1770, core: 'steel',
    };
    const { result: r, metadata } = calculateHoistRope(base);

    it('S = W / (n·ηR·ηs^k) = 13 148 N', () => {
        const W = 5100 * 9.80665;
        expect(r.hoistedWeight_n).toBeCloseTo(W, 9);
        expect(r.ropePull_n).toBeCloseTo(W / (4 * 0.970398 * 0.98), 0);
        expect(r.ropePull_n).toBeCloseTo(13148, 0);
    });
    it('EN 12385-4: Fmin = 0.356·14²·1770 = 123 503 N; Z = 9.39 ≥ Zp 4.5', () => {
        expect(r.minimumBreakingForce_n).toBeCloseTo(0.356 * 196 * 1770, 6);
        expect(r.requiredSafetyFactor).toBe(4.5);
        expect(r.actualSafetyFactor).toBeCloseTo(123503.52 / r.ropePull_n, 9);
        expect(r.safetyOk).toBe(true);
    });
    it('d_min meets Zp exactly; D_drum = 18d, D_pulley = 20d, r = 0.53d, attachment 2.5·S', () => {
        expect(r.minimumDiameter_mm).toBeCloseTo(14 * Math.sqrt(4.5 / r.actualSafetyFactor), 9);
        expect(0.356 * r.minimumDiameter_mm ** 2 * 1770 / r.ropePull_n).toBeCloseTo(4.5, 9);
        expect(r.minDrumDiameter_mm).toBeCloseTo(252, 9);
        expect(r.minPulleyDiameter_mm).toBeCloseTo(280, 9);
        expect(r.grooveRadius_mm).toBeCloseTo(7.42, 9);
        expect(r.attachmentForce_n).toBeCloseTo(2.5 * r.ropePull_n, 9);
        expect(metadata.standardReference).toContain('FEM 1.001');
        expect(metadata.methodologyType).toBe('normative');
    });
    it('catalogue breaking force takes precedence and too small a rope fails', () => {
        const c = calculateHoistRope({ ...base, breakingForceSource: 'catalogue', catalogueBreakingForce_kn: 50, group: 'M8' }).result;
        expect(c.minimumBreakingForce_n).toBe(50000);
        expect(c.requiredSafetyFactor).toBe(9);
        expect(c.safetyOk).toBe(false);
    });
    it('rejects invalid input', () => {
        expect(() => calculateHoistRope({ ...base, falls: 0 })).toThrow();
        expect(() => calculateHoistRope({ ...base, falls: 2.5 })).toThrow();
    });
});

describe('rope slings — EN 13414-1 mode factors', () => {
    it('1 leg 1.0; 2 legs 1.4 / 1.0; 3–4 legs 2.1 / 1.5', () => {
        expect(slingModeFactor(1, 0)).toBe(1);
        expect(slingModeFactor(2, 45)).toBe(1.4);
        expect(slingModeFactor(2, 50)).toBe(1.0);
        expect(slingModeFactor(4, 30)).toBe(2.1);
        expect(slingModeFactor(3, 60)).toBe(1.5);
        expect(() => slingModeFactor(2, 65)).toThrow();
    });
    it('2-leg 30°, 2 t per leg → WLL 2.8 t; 2.5 t load passes; leg tension W/(2 cos 30°)', () => {
        const { result } = calculateSling({ load_kg: 2500, legs: 2, legAngle_deg: 30, legWll_t: 2 });
        expect(result.slingWll_t).toBeCloseTo(2.8, 9);
        expect(result.ok).toBe(true);
        expect(result.equalShareLegTension_kn).toBeCloseTo((2500 * 9.80665) / (2 * Math.cos(Math.PI / 6)) / 1000, 9);
    });
});
