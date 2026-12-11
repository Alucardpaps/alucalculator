import { describe, expect, it } from 'vitest';
import {
    BELT_MASS,
    calculateBeltTensioning,
    designTensionRatio,
    forceFromFrequencyN,
    openSpanLengthMm,
    spanFrequencyHz,
    type BeltTensioningInput,
} from '@/lib/beltTensioning';
import { BELT_PROFILES } from '@/data/mechanical/driveTypes';
import beltDriveSchema from '@/calculators/schemas-v2/belt-drive';
import { createValidatedValue } from '@/types/engineering';

const base: BeltTensioningInput = {
    family: 'narrow-v',
    profileId: 'spz',
    d1: 100,
    d2: 100,
    C: 500,
    Te: 400,
    v: 10,
    wrapRad: Math.PI,
    eulerRatio: 20,
    elements: 2,
};

function runSchema(overrides: Record<string, number | string>) {
    const inputs: any = {};
    beltDriveSchema.inputs.forEach((i) => {
        inputs[i.key] = createValidatedValue((overrides[i.key] ?? i.defaultValue) as any, i.unit, 'user');
    });
    const r = beltDriveSchema.calculationEngine(inputs);
    return { out: (k: string) => r.outputs[k]?.value as number, warnings: r.warnings ?? [] };
}

describe('belt installation tension', () => {
    it('matches a hand calculation for a V-belt at 180° wrap', () => {
        // r = 5 → (r+1)/(r−1) = 1.5; Te per belt = 200 N → 150 N; Tc = 0.072·10² = 7.2 N
        const r = calculateBeltTensioning(base);
        expect(r.F0).toBeCloseTo(157.2, 6);
        expect(r.F0New).toBeCloseTo(204.36, 6);
        expect(r.deflectionMm).toBeCloseTo(7.8125, 6);
        expect(r.deflectionForce).toBeCloseTo(9.825, 6);
        // f = √(157.2/0.072)/(2·0.5) = 46.73 Hz
        expect(r.f0).toBeCloseTo(46.73, 2);
        // Parallel strands, two belts: 4·F
        expect(r.shaftLoadStatic).toBeCloseTo(4 * 204.36, 6);
    });

    it('is identical to the 500·(2.5 − Kθ)/Kθ · P/(z·v) + m·v² form', () => {
        for (const deg of [120, 150, 163, 180]) {
            const K = 1.25 * (1 - Math.pow(5, -deg / 180));
            const P = 4; // kW, v = 10 m/s → Te = 400 N
            const expected = (500 * (2.5 - K) / K) * (P / (2 * 10)) + 0.072 * 100;
            const r = calculateBeltTensioning({ ...base, wrapRad: (deg * Math.PI) / 180 });
            expect(r.F0).toBeCloseTo(expected, 6);
        }
    });

    it('lets low friction govern over the design ratio', () => {
        expect(designTensionRatio('narrow-v', Math.PI, 3)).toBe(3);
        expect(designTensionRatio('narrow-v', Math.PI, 20)).toBeCloseTo(5, 9);
        expect(designTensionRatio('poly-v', Math.PI, 20)).toBeCloseTo(4, 9);
        expect(designTensionRatio('flat', Math.PI, 2.5)).toBe(2.5);
        expect(calculateBeltTensioning({ ...base, eulerRatio: 3 }).F0).toBeGreaterThan(calculateBeltTensioning(base).F0);
    });

    it('round-trips force and frequency and subtracts the pulley offset from the span', () => {
        const Ls = openSpanLengthMm(100, 250, 500);
        expect(Ls).toBeCloseTo(494.34, 2);
        expect(forceFromFrequencyN(spanFrequencyHz(300, 0.1, Ls), 0.1, Ls)).toBeCloseTo(300, 9);
    });

    it('keeps 10–30 % of Te on the timing belt slack side', () => {
        const r = calculateBeltTensioning({ ...base, family: 'timing', profileId: 'htd-8m', widthMm: 30, v: 0.001 });
        expect(r.beltCount).toBe(1);
        expect(r.massKgM).toBeCloseTo(0.186, 6);
        expect(r.Fmin).toBeCloseTo(240, 3);
        expect(r.F0).toBeCloseTo(280, 3);
        expect(r.Fmax).toBeCloseTo(320, 3);
        expect(r.F0New).toBe(r.F0);
    });

    it('treats a ribbed belt as one belt carrying all ribs', () => {
        const r = calculateBeltTensioning({ ...base, family: 'poly-v', profileId: 'pk', elements: 6 });
        expect(r.beltCount).toBe(1);
        expect(r.massKgM).toBeCloseTo(0.108, 6);
    });

    it('classifies a measured frequency', () => {
        const t = calculateBeltTensioning(base);
        const verdict = (measuredHz: number) => calculateBeltTensioning({ ...base, measuredHz }).verdict;
        expect(verdict(0)).toBe('not-measured');
        expect(verdict(t.fMin * 0.95)).toBe('low');
        expect(verdict(t.f0New)).toBe('ok');
        expect(verdict(t.fMax * 1.05)).toBe('high');
    });

    it('returns no numbers for an impossible geometry', () => {
        const r = calculateBeltTensioning({ ...base, d2: 1200, C: 500 });
        expect(r.valid).toBe(false);
        expect(r.F0).toBe(0);
        expect(r.f0).toBe(0);
        // Overlapping pulleys still have a positive tangent length, but are not a drive
        expect(calculateBeltTensioning({ ...base, d2: 250, C: 100 }).valid).toBe(false);
    });

    it('has a belt mass for every selectable profile', () => {
        for (const p of BELT_PROFILES) expect(BELT_MASS[p.id]?.kgPerM, p.id).toBeGreaterThan(0);
    });
});

describe('belt-drive schema tensioning', () => {
    it('gives finite targets for every profile', () => {
        for (const p of BELT_PROFILES) {
            const { out } = runSchema({ beltType: p.family, beltProfile: p.id });
            for (const k of ['tensionF0', 'tensionHz', 'deflectionForce', 'staticShaftLoad']) {
                expect(Number.isFinite(out(k)) && out(k) > 0, `${p.id} ${k}`).toBe(true);
            }
        }
    });

    it('spreads the load over the installed belts and flags too few', () => {
        const few = runSchema({ beltCount: 2 });
        const many = runSchema({ beltCount: 8 });
        expect(few.out('tensionF0')).toBeGreaterThan(many.out('tensionF0'));
        expect(few.warnings.some((w) => w.field === 'beltCount')).toBe(true);
        expect(many.warnings.some((w) => w.field === 'beltCount')).toBe(false);
    });

    it('warns on a slack belt and accepts the target frequency', () => {
        const target = runSchema({}).out('tensionHzNew');
        expect(runSchema({ measuredHz: target }).warnings.some((w) => w.field === 'measuredHz')).toBe(false);
        expect(runSchema({ measuredHz: target * 0.5 }).warnings.some((w) => w.field === 'measuredHz')).toBe(true);
    });
});
