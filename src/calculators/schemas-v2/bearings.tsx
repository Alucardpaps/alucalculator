/**
 * Rolling bearing rating life — schema wrapper (XR desks, Flow, the V1 registry).
 *
 * The ONE bearing-life schema. It used to exist twice (`bearings.ts` and `bearings.tsx`, same id,
 * different formulas): webpack resolved the registry import to the .tsx file and Vitest/tsc to
 * the .ts file. Both are now this file, and the math is the site engine that the /bearings page
 * uses (`analyzeBearingLife`, src/lib/mechanical/bearingLifeEngine.ts) — no second formula set.
 *
 * Normative tier — ISO 281:2007:
 *   §6.2 / Table 3   equivalent dynamic load P = X·Fr + Y·Fa (deep groove ball, f0·Fa/C0 interpolation)
 *   §6.1 / §7.1      basic rating life L10 = (C/P)^p, p = 3 (ball) / 10/3 (roller)
 *   §9.2 / Table 12  reliability factor a1
 *   §9.3, eqs 15–20  life modification factor aISO(ec·Cu/P, κ); κ = ν/ν1, ν1 from §9.3.3
 *   Annex B.3        fatigue load limit Cu estimate when the catalogue value is not given
 */
import React from 'react';
import type { CalculatorSchemaV2 } from '@/types/calculator-schema-v2';
import { createValidatedValue, type CalculationResult } from '@/types/engineering';
import { analyzeBearingLife, RELIABILITY_FACTORS } from '@/lib/mechanical/bearingLifeEngine';
import type { BearingData } from '@/data/skfBearings';
import { buildEngineMetadata } from '@/lib/calculations/engineTrace';

export const BEARINGS_ENGINE_VERSION = '3.0.0';

const STANDARD_REFERENCE = 'ISO 281:2007 §6.2 Table 3, §7.1, §9.2 Table 12, §9.3 eqs. (15)–(20), Annex B.3';

export const bearingsSchema: CalculatorSchemaV2 = {
    id: 'bearings',
    metadata: {
        title: 'Bearing Rating Life (ISO 281)',
        description: 'Basic L10 and modified L10m life with a1 and aISO (lubrication κ, contamination ec) per ISO 281:2007.',
        category: 'mechanical',
        version: BEARINGS_ENGINE_VERSION,
        author: 'AluCAD OS',
        lastUpdated: '2026-11-23',
        tags: ['bearings', 'skf', 'life', 'l10', 'l10h', 'aiso', 'iso 281', 'machine elements'],
        verifiedStandards: ['ISO 281:2007'],
    },
    documentation: {
        assumptions: [
            { id: 'a1', text: 'Constant speed and constant load (use a load spectrum for variable duty).', impact: 'high' },
            { id: 'a2', text: 'Deep groove ball bearing X/Y factors (ISO 281 Table 3, f0 = 14) when type = ball; roller bearings take P = Fr.', impact: 'medium', source: 'ISO 281:2007 Table 3' },
            { id: 'a3', text: 'Cu is estimated from C0 (ISO 281 Annex B.3) — use the catalogue Cu when known.', impact: 'medium', source: 'ISO 281:2007 Annex B.3' },
            { id: 'a4', text: 'aISO is computed only when an operating viscosity ν > 0 is entered; otherwise aISO = 1.', impact: 'medium' },
        ],
        standards: [
            { code: 'ISO 281:2007', section: '§6–§7', title: 'Equivalent load and basic rating life (Normative tier)' },
            { code: 'ISO 281:2007', section: '§9.2–§9.3', title: 'Modified rating life Lnm = a1·aISO·L10 (Normative tier)' },
        ],
        formulaLatex: 'L_{nm} = a_1\\, a_{ISO}\\left(\\tfrac{C}{P}\\right)^p,\\quad L_{nmh} = \\tfrac{10^6}{60 n} L_{nm}',
    },
    inputs: [
        { key: 'Fr', label: 'Radial Load (Fr)', unit: 'N', defaultValue: 3000, description: 'Applied radial load', validation: { required: true, min: 0 } },
        { key: 'Fa', label: 'Axial Load (Fa)', unit: 'N', defaultValue: 500, description: 'Applied axial (thrust) load', validation: { required: true, min: 0 } },
        { key: 'rpm', label: 'Speed (n)', unit: 'rpm', defaultValue: 1500, description: 'Rotational speed of the bearing', validation: { required: true, min: 1 } },
        { key: 'C', label: 'Dynamic Load Rating (C)', unit: 'N', defaultValue: 13500, description: 'Basic dynamic load rating from the catalogue (6204: 13.5 kN)', validation: { required: true, min: 100 } },
        { key: 'C0', label: 'Static Load Rating (C0)', unit: 'N', defaultValue: 6550, description: 'Basic static load rating from the catalogue (6204: 6.55 kN)', validation: { required: true, min: 100 } },
        {
            key: 'bearingType', label: 'Bearing Type', unit: '-', defaultValue: 0,
            description: '0: Deep groove ball (p = 3), 1: Cylindrical roller (p = 10/3)',
            options: [{ label: 'Deep groove ball (p = 3)', value: 0 }, { label: 'Cylindrical roller (p = 10/3)', value: 1 }],
            validation: { required: true, min: 0, max: 1 },
        },
        { key: 'd', label: 'Bore (d)', unit: 'mm', defaultValue: 20, description: 'Bore diameter — with D gives dm for ν1 and Cu', validation: { required: true, min: 1 } },
        { key: 'D', label: 'Outside Diameter (D)', unit: 'mm', defaultValue: 47, description: 'Outside diameter', validation: { required: true, min: 2 } },
        { key: 'B', label: 'Width (B)', unit: 'mm', defaultValue: 14, description: 'Ring width (ISO 15 boundary dimension) — drawing only', validation: { required: true, min: 1 } },
        {
            key: 'reliability', label: 'Reliability', unit: '%', defaultValue: 90,
            description: 'ISO 281 Table 12 reliability factor a1',
            options: Object.keys(RELIABILITY_FACTORS).map((k) => ({ label: `${k}% (a1 = ${RELIABILITY_FACTORS[Number(k)]})`, value: Number(k) })),
            validation: { required: true },
        },
        { key: 'nu', label: 'Operating Viscosity (ν)', unit: 'mm²/s' as never, defaultValue: 0, description: 'Lubricant kinematic viscosity at operating temperature; 0 = skip aISO', validation: { required: true, min: 0 } },
        {
            key: 'ec', label: 'Contamination (ec)', unit: '-', defaultValue: 0.55,
            description: 'ISO 281 Table 13 contamination factor',
            options: [
                { label: 'Extreme cleanliness (1.0)', value: 1.0 },
                { label: 'High cleanliness (0.7)', value: 0.7 },
                { label: 'Normal cleanliness (0.55)', value: 0.55 },
                { label: 'Slight contamination (0.4)', value: 0.4 },
                { label: 'Typical contamination (0.2)', value: 0.2 },
                { label: 'Severe contamination (0.05)', value: 0.05 },
            ],
            validation: { required: true, min: 0, max: 1 },
        },
    ],
    outputs: [
        { key: 'Pe', label: 'Equivalent Load (P)', unit: 'N', description: 'Equivalent dynamic bearing load', precision: 1, formulaLatex: 'P = X F_r + Y F_a' },
        { key: 'L10', label: 'L10 Life', unit: 'Mrev', description: 'Basic rating life in millions of revolutions', precision: 2, formulaLatex: 'L_{10} = (C/P)^p' },
        { key: 'L10h', label: 'L10h Life', unit: 'hours', description: 'Basic rating life in operating hours', precision: 0, formulaLatex: 'L_{10h} = \\frac{10^6}{60 n} L_{10}' },
        { key: 'kappa', label: 'Viscosity Ratio (κ)', unit: '-', description: 'κ = ν / ν1 (0 when ν is not given)', precision: 2, formulaLatex: '\\kappa = \\nu / \\nu_1' },
        { key: 'aISO', label: 'Life Modification (aISO)', unit: '-', description: 'ISO 281 eqs. 15–20, capped at 50', precision: 3, formulaLatex: 'a_{ISO} = f\\!\\left(\\tfrac{e_C C_u}{P}, \\kappa\\right)' },
        { key: 'Lnmh', label: 'Modified Life (Lnmh)', unit: 'hours', description: 'Lnmh = a1·aISO·L10h', precision: 0, formulaLatex: 'L_{nmh} = a_1 a_{ISO} L_{10h}' },
        { key: 's0', label: 'Static Safety (s0)', unit: '-', description: 's0 = C0 / P0', precision: 2, formulaLatex: 's_0 = C_0 / P_0' },
    ],
    calculationEngine: (inputs) => {
        const num = (k: string, fallback = 0) => {
            const v = Number(inputs[k]?.value);
            return Number.isFinite(v) ? v : fallback;
        };
        const roller = num('bearingType') === 1;
        const bearing: BearingData = {
            code: 'custom',
            type: roller ? 'cylindrical-roller' : 'deep-groove-ball',
            d: num('d', 20),
            D: num('D', 47),
            B: num('B', 14),
            C: num('C') / 1000,   // N → kN (engine works in kN)
            C0: num('C0') / 1000,
        };
        const input = {
            bearing,
            fr: num('Fr') / 1000,
            fa: num('Fa') / 1000,
            rpm: Math.max(1, num('rpm', 1)),
            reliability: num('reliability', 90),
            baseViscosity: num('nu') > 0 ? num('nu') : undefined,
            contamination: num('ec', 0.55),
        };
        const r = analyzeBearingLife(input);

        const warnings: CalculationResult['warnings'] = (r.warnings ?? []).map((message) => ({ field: 'Pe', message, severity: 'warning' as const }));
        if (bearing.D <= bearing.d) warnings.push({ field: 'D', message: 'D must be larger than d.', severity: 'critical' });
        if (r.P > bearing.C) warnings.push({ field: 'Pe', message: 'Equivalent load exceeds the dynamic rating (P > C).', severity: 'critical' });
        if ((r.Lna ?? r.L10h) < 1000) warnings.push({ field: 'Lnmh', message: 'Modified life below 1000 h — consider a larger bearing.', severity: 'warning' });

        const outputs = {
            Pe: r.P * 1000,
            L10: r.L10,
            L10h: r.L10h,
            kappa: r.viscosityRatio ?? 0,
            aISO: r.aISO ?? 1,
            Lnmh: r.Lna ?? r.L10h,
            s0: r.staticSafety,
        };
        return {
            outputs: {
                Pe: createValidatedValue(outputs.Pe, 'N', 'derived'),
                L10: createValidatedValue(outputs.L10, 'Mrev', 'derived'),
                L10h: createValidatedValue(outputs.L10h, 'hours', 'derived'),
                kappa: createValidatedValue(outputs.kappa, '-', 'derived'),
                aISO: createValidatedValue(outputs.aISO, '-', 'derived'),
                Lnmh: createValidatedValue(outputs.Lnmh, 'hours', 'derived'),
                s0: createValidatedValue(outputs.s0, '-', 'derived'),
            },
            verified: !warnings.some((w) => w.severity === 'critical'),
            warnings,
            timestamp: Date.now(),
            metadata: buildEngineMetadata({
                moduleName: 'bearings',
                engineVersion: BEARINGS_ENGINE_VERSION,
                tier: 'Normative',
                standardReference: STANDARD_REFERENCE,
                methodologyCitation: 'ISO 281:2007 rating life with a1 (Table 12) and aISO (§9.3); Cu per Annex B.3 when no catalogue value',
                assumptions: ['constant load and speed', 'Cu estimated from C0', 'aISO = 1 when ν is not given'],
                input: { ...input, bearing: { ...bearing } },
                result: outputs,
                warnings: warnings.map((w) => w.message),
            }),
        };
    },
    visualization: {
        type: 'svg-parametric',
        render: (result: CalculationResult) => {
            const out = result.outputs || {};
            const life = Number(out.Lnmh?.value ?? out.L10h?.value ?? 0);
            const P = Number(out.Pe?.value ?? 0);
            const fill = Math.min(100, (life / 20000) * 100);
            const tone = life < 1000 ? 'var(--bad)' : life > 10000 ? 'var(--ok)' : 'var(--warn)';
            return (
                <div className="flex h-full w-full flex-col items-center justify-center gap-5 bg-[var(--bg-0)] p-6">
                    <svg viewBox="0 0 100 100" width="140" height="140" aria-hidden="true">
                        <circle cx="50" cy="50" r="45" fill="none" stroke="var(--line-strong)" strokeWidth="6" />
                        <circle cx="50" cy="50" r="25" fill="none" stroke="var(--line-strong)" strokeWidth="6" />
                        {Array.from({ length: 8 }).map((_, i) => {
                            const a = (i * Math.PI) / 4;
                            return <circle key={i} cx={50 + 35 * Math.cos(a)} cy={50 + 35 * Math.sin(a)} r="8" fill="var(--alu-dim)" />;
                        })}
                        <line x1="50" y1="2" x2="50" y2="18" stroke="var(--cyan)" strokeWidth="3" />
                        <line x1="98" y1="50" x2="84" y2="50" stroke="var(--warn)" strokeWidth="3" />
                    </svg>
                    <div className="w-full max-w-sm">
                        <div className="mb-2 flex items-end justify-between">
                            <span className="font-mono text-xs font-bold uppercase text-[var(--alu-dim)]">Lnmh</span>
                            <span className="font-mono text-2xl font-bold tabular-nums" style={{ color: tone }}>
                                {life >= 1e6 ? '>1M' : Math.round(life).toLocaleString()} <span className="text-xs text-[var(--muted)]">h</span>
                            </span>
                        </div>
                        <div className="relative h-3 overflow-hidden rounded-[var(--radius-s)] bg-[var(--bg-3)]">
                            <div className="absolute inset-y-0 left-0" style={{ width: `${fill}%`, backgroundColor: tone }} />
                            <div className="absolute inset-y-0 left-1/2 w-px bg-[var(--line-strong)]" />
                        </div>
                        <div className="mt-1 flex justify-between font-mono text-[10px] text-[var(--muted)]">
                            <span>0</span><span>10 000</span><span>20 000+</span>
                        </div>
                    </div>
                    <div className="font-mono text-[11px] text-[var(--alu-dim)]">P = <span className="text-[var(--ink)]">{Math.round(P)} N</span></div>
                </div>
            );
        },
    },
    tier: 'free',
};

export default bearingsSchema;
