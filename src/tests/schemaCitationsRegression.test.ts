/**
 * Regression — V2 schemas that gained tier/source citations and EngineMetadata.
 * Each case is checked against a closed-form textbook or standard value.
 */
import { describe, expect, it } from 'vitest';
import type { CalculatorSchemaV2 } from '@/types/calculator-schema-v2';
import { createValidatedValue, type ValidatedEngineeringValue } from '@/types/engineering';
import columnBuckling from '@/calculators/schemas-v2/column-buckling';
import beamDeflection from '@/calculators/schemas-v2/beam-deflection';
import fatigueSn from '@/calculators/schemas-v2/fatigue-life-sn';
import pressureVessel from '@/calculators/schemas-v2/pressure-vessel';
import pumps from '@/calculators/schemas-v2/pumps';
import profileWeight from '@/calculators/schemas-v2/profile-weight';
import weldingFillet from '@/calculators/schemas-v2/welding-fillet';

function run(schema: CalculatorSchemaV2, over: Record<string, number | string> = {}) {
    const inputs: Record<string, ValidatedEngineeringValue> = {};
    for (const f of schema.inputs) {
        const v = f.key in over ? over[f.key] : f.defaultValue;
        inputs[f.key] = createValidatedValue(v as number, '-', 'user');
    }
    const r = schema.calculationEngine(inputs);
    return { r, o: (k: string) => Number(r.outputs[k].value) };
}

const SCHEMAS = { columnBuckling, beamDeflection, fatigueSn, pressureVessel, pumps, profileWeight, weldingFillet };

describe('every cited schema declares standards and returns EngineMetadata', () => {
    for (const [name, schema] of Object.entries(SCHEMAS)) {
        it(name, () => {
            expect(schema.metadata.verifiedStandards.length).toBeGreaterThan(0);
            expect(schema.documentation.standards.length).toBeGreaterThan(0);
            const { r } = run(schema);
            expect(r.metadata?.standardReference?.length ?? 0).toBeGreaterThan(5);
            expect(r.metadata?.methodologyCitation).toMatch(/^(Normative|Scientific|Heuristic) tier — /);
            expect(r.metadata?.calculationHash).toMatch(/^[0-9a-f]{16}$/);
        });
    }
});

describe('column buckling — EN 1993-1-1 §6.3.1', () => {
    // Geometry chosen so that λ̄ = 1.0 exactly: λ = λ1 = π√(E/fy)
    const E = 210000, fy = 235, A = 1000, Le = 2000;
    const lambda1 = Math.PI * Math.sqrt(E / fy);
    const I = A * (Le / lambda1) ** 2;
    const base = { length: Le, modulus: E / 1000, inertia: I, area: A, kFactor: 1, fy, gammaM1: 1 };

    it('λ̄ = 1.0, curve b → χ = 0.5970 (EN 1993-1-1 Fig. 6.4 / ECCS tables)', () => {
        const { o } = run(columnBuckling, { ...base, curve: 'b' });
        expect(o('lambdaBar')).toBeCloseTo(1.0, 6);
        expect(o('chi')).toBeCloseTo(0.5970, 4);
        expect(o('NbRd')).toBeCloseTo(0.5970 * A * fy / 1000, 1);
    });

    it('λ̄ = 1.0, curve c → χ = 0.5399; curve a → χ = 0.6656', () => {
        expect(run(columnBuckling, { ...base, curve: 'c' }).o('chi')).toBeCloseTo(0.5399, 4);
        expect(run(columnBuckling, { ...base, curve: 'a' }).o('chi')).toBeCloseTo(0.6656, 4);
    });

    it('Euler Ncr = π²EI/(KL)² and utilisation flags failure', () => {
        const { o, r } = run(columnBuckling, { ...base, curve: 'b', axialLoad: 200 });
        expect(o('criticalLoad')).toBeCloseTo((Math.PI ** 2 * E * I) / Le ** 2 / 1000, 6);
        expect(o('utilisation')).toBeCloseTo(200 / (0.5970 * 235), 2);
        expect(r.verified).toBe(false);
    });
});

describe('beam deflection — Roark Table 8.1', () => {
    // I 100×50, tw 5, tf 8: Ix = 50·100³/12 − 45·84³/12 = 1 944 026.67 mm⁴
    const Ix = (50 * 100 ** 3) / 12 - (45 * 84 ** 3) / 12;
    it('simply supported, central load: δ = PL³/48EI', () => {
        const { o } = run(beamDeflection, { length: 1000, load: 1000, modulus: 200, profileType: 1, height: 100, width: 50, webThk: 5, flangeThk: 8, supportType: 1 });
        expect(o('inertia')).toBeCloseTo(Ix, 3);
        expect(o('deflection')).toBeCloseTo(1000 * 1e9 / (48 * 200000 * Ix), 9);
        expect(o('bendingStress')).toBeCloseTo((1000 * 1000 / 4) * 50 / Ix, 9);
    });
    it('cantilever, end load: δ = PL³/3EI', () => {
        const { o } = run(beamDeflection, { length: 1000, load: 1000, modulus: 200, profileType: 1, height: 100, width: 50, webThk: 5, flangeThk: 8, supportType: 2 });
        expect(o('deflection')).toBeCloseTo(1000 * 1e9 / (3 * 200000 * Ix), 9);
    });
});

describe('fatigue S-N — Basquin', () => {
    it('σa = 500, σf′ = 1000, b = −0.08 → 2N = 2^12.5, N = 2896', () => {
        const { o } = run(fatigueSn, { alternatingStress: 500, fractureStrength: 1000, basquinExponent: -0.08, tensileStrength: 900 });
        expect(o('fatigueCycles')).toBe(Math.round(0.5 * 2 ** 12.5));
    });
    it('round-trips σa = σf′(2N)^b', () => {
        const { o } = run(fatigueSn, { alternatingStress: 300, fractureStrength: 1200, basquinExponent: -0.1, tensileStrength: 1000 });
        expect(1200 * Math.pow(2 * o('fatigueCycles'), -0.1)).toBeCloseTo(300, 2);
    });
    it('σa ≥ Sut is flagged critical', () => {
        const { r } = run(fatigueSn, { alternatingStress: 700, tensileStrength: 600 });
        expect(r.verified).toBe(false);
    });
});

describe('pressure vessel — Lamé (Roark Table 13.5 case 1)', () => {
    it('ri 100, ro 150, pi 50 MPa: σt(ri) = 130, σl = 40, τmax = 90 MPa', () => {
        const { o } = run(pressureVessel, { ri: 100, ro: 150, pi: 50, po: 0, closedEnd: 1 });
        expect(o('sigTMax')).toBeCloseTo(130, 9);
        expect(o('sigL')).toBeCloseTo(40, 9);
        expect(o('sigRMax')).toBeCloseTo(-50, 9);
        expect(o('tauMax')).toBeCloseTo(90, 9);
    });
});

describe('pumps — ISO 9906 Pu = ρgQH', () => {
    it('0.01 m³/s, 10 m, water → 0.981 kW hydraulic', () => {
        const { o } = run(pumps, { flowRate: 0.01, head: 10, gravity: 9.81, density: 1000, pumpEfficiency: 75, motorEfficiency: 90 });
        expect(o('hydraulicPower')).toBeCloseTo(0.981, 9);
        expect(o('shaftPower')).toBeCloseTo(0.981 / 0.75, 9);
        expect(o('motorPower')).toBeCloseTo(0.981 / 0.75 / 0.9, 9);
    });
});

describe('profile weight — ρ·A·L', () => {
    it('steel I 100×50×5×8, 1 m → A 1220 mm², 9.577 kg', () => {
        const { o } = run(profileWeight, { material: 1, profileType: 1, height: 100, width: 50, thickness1: 5, thickness2: 8, length: 1000, costPerKg: 1 });
        expect(o('area')).toBeCloseTo(1220, 9);
        expect(o('weight')).toBeCloseTo(1220e-6 * 7850, 9);
    });
});

describe('fillet weld ASD — AISC 360-16 J2.4', () => {
    it('E70XX, z 6, L 100, single, 10 kN → τ = F/(z/√2·L), allowable 145 MPa', () => {
        const { o } = run(weldingFillet, { joint: 'single', electrode: 'E70XX', F: 10000, L: 100, a: 6 });
        const tau = 10000 / ((6 / Math.SQRT2) * 100);
        expect(o('tau')).toBeCloseTo(tau, 9);
        expect(o('SF')).toBeCloseTo(145 / tau, 9);
    });
});
