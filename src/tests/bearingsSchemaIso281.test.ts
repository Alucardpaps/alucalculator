/**
 * Regression — the single bearings schema (schemas-v2/bearings.tsx) against ISO 281:2007 hand values.
 * Reference bearing: 6204, C = 13.5 kN, C0 = 6.55 kN, d = 20, D = 47 (SKF catalogue).
 */
import { describe, expect, it } from 'vitest';
import bearingsSchema from '@/calculators/schemas-v2/bearings';
import { CALCULATOR_REGISTRY_V2 } from '@/calculators/registry-v2';
import { createValidatedValue, type ValidatedEngineeringValue } from '@/types/engineering';

function run(over: Record<string, number> = {}) {
    const values: Record<string, number> = {
        Fr: 3000, Fa: 0, rpm: 1500, C: 13500, C0: 6550, bearingType: 0, d: 20, D: 47, reliability: 90, nu: 0, ec: 0.55, ...over,
    };
    const inputs: Record<string, ValidatedEngineeringValue> = {};
    for (const [k, v] of Object.entries(values)) inputs[k] = createValidatedValue(v, '-', 'user');
    const r = bearingsSchema.calculationEngine(inputs);
    const o = (k: string) => Number(r.outputs[k].value);
    return { r, o };
}

describe('bearings schema — ISO 281:2007', () => {
    it('pure radial: L10 = (C/P)^3 and L10h = 10^6 L10 / (60 n)', () => {
        const { o, r } = run();
        expect(o('Pe')).toBeCloseTo(3000, 6);
        expect(o('L10')).toBeCloseTo(91.125, 6);          // (13.5/3)^3
        expect(o('L10h')).toBeCloseTo(1012.5, 3);         // 91.125e6 / 90 000
        expect(o('aISO')).toBe(1);                         // no viscosity → aISO = 1
        expect(o('Lnmh')).toBeCloseTo(1012.5, 3);
        expect(r.metadata?.standardReference).toContain('ISO 281:2007');
        expect(r.metadata?.methodologyType).toBe('normative');
        expect(r.metadata?.calculationHash).toMatch(/^[0-9a-f]{16}$/);
    });

    it('Table 3 point f0·Fa/C0 = 2.07 → e = 0.34, Y = 1.31, X = 0.56', () => {
        const Fa = (2.07 * 6.55 / 14) * 1000;               // N
        const { o } = run({ Fr: 1000, Fa });
        expect(o('Pe')).toBeCloseTo(560 + 1.31 * Fa, 3);
    });

    it('Table 12 reliability: 99 % → a1 = 0.25', () => {
        const { o } = run({ reliability: 99 });
        expect(o('Lnmh')).toBeCloseTo(0.25 * 1012.5, 3);
    });

    it('roller bearing uses p = 10/3', () => {
        const { o } = run({ bearingType: 1 });
        expect(o('L10')).toBeCloseTo(Math.pow(4.5, 10 / 3), 6);
    });

    it('aISO: good lubrication + clean raises life, contamination lowers it', () => {
        const clean = run({ nu: 40, ec: 0.7 }).o('aISO');
        const dirty = run({ nu: 40, ec: 0.05 }).o('aISO');
        expect(clean).toBeGreaterThan(dirty);
        expect(clean).toBeLessThanOrEqual(50);
        expect(dirty).toBeGreaterThanOrEqual(0.1);
        expect(run({ nu: 40 }).o('kappa')).toBeGreaterThan(0);
    });

    it('the legacy id bearings-advanced loads the same schema', async () => {
        const a = await CALCULATOR_REGISTRY_V2['bearings'].loader();
        const b = await CALCULATOR_REGISTRY_V2['bearings-advanced'].loader();
        expect(a.default).toBe(b.default);
        expect((a.default as { id: string }).id).toBe('bearings');
    });
});
