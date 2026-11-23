import type { CalculatorSchemaV2 } from '@/types/calculator-schema-v2';
import { createValidatedValue } from '@/types/engineering';
import { buildEngineMetadata } from '@/lib/calculations/engineTrace';

/*
 * Scientific tier — Basquin stress-life relation (O. H. Basquin, Proc. ASTM 10, 1910):
 *   σa = σf′ (2N)^b   →   N = ½ (σa / σf′)^(1/b)
 *   Dowling, Mechanical Behavior of Materials, 4th ed., eq. 9.7; Shigley 10th ed. §6-7.
 * σf′ and b come from strain-controlled tests per ASTM E606 (data source, not the formula).
 * Fully reversed loading (σm = 0); valid in the high-cycle regime N > 10³.
 */

const fatigueLifeSnSchema: CalculatorSchemaV2 = {
    id: 'fatigue-advanced',
    metadata: {
        title: 'Fatigue Life S-N (Basquin)',
        description: 'Predict the expected cycle life of a component under fluctuating load.',
        category: 'mechanical',
        version: '1.0.0',
        author: 'AluCAD Engineering',
        lastUpdated: '2026-04-06',
        tags: ['fatigue', 'S-N curve', 'Basquin', 'life cycle', 'fracture'],
        verifiedStandards: ['Basquin (1910) — Dowling 4th ed. eq. 9.7', 'ASTM E606 (σf′, b test data)']
    },
    inputs: [
        { key: 'alternatingStress', label: 'Alt. Stress (σa)', unit: 'MPa' as any, defaultValue: 200, description: 'The half-amplitude of the fluctuating stress cycle.', validation: { required: true, min: 1 } },
        { key: 'tensileStrength', label: 'Tensile Strength (Sut)', unit: 'MPa' as any, defaultValue: 600, description: 'Material ultimate tensile strength.', validation: { required: true, min: 10 } },
        { key: 'fractureStrength', label: 'Fatigue Strength Coeff. (σf\')', unit: 'MPa' as any, defaultValue: 1000, description: 'Basquin fatigue strength coefficient σf′ (≈ true fracture strength; ASTM E606 data).', validation: { required: true, min: 1 } },
        { key: 'basquinExponent', label: 'Basquin Exp (b)', unit: '-' as any, defaultValue: -0.08, description: 'Fatigue strength exponent (typically -0.05 to -0.12).', validation: { required: true, max: -0.01 } }
    ],
    outputs: [
        { key: 'fatigueCycles', label: 'Cycle Life (N)', unit: 'Cycles' as any, formulaLatex: 'N = \\frac{1}{2}\\left(\\frac{\\sigma_a}{\\sigma_f\'}\\right)^{1/b}', precision: 0, description: 'Estimated number of cycles before failure.' },
        { key: 'regime', label: 'Fatigue Regime', unit: '-' as any, formulaLatex: 'N > 10^3', precision: 0, description: 'LCF (<10^3) vs HCF (>10^3) regime.' }
    ],
    calculationEngine: (inputs) => {
        const sa = Number(inputs.alternatingStress.value);
        const sf = Number(inputs.fractureStrength.value);
        const sut = Number(inputs.tensileStrength.value);
        const b = Number(inputs.basquinExponent.value);

        // N = 0.5 * (sa/sf)^(1/b)
        const cycles = 0.5 * Math.pow(sa / sf, 1 / b);
        const warnings: { field: string; message: string; severity: 'info' | 'warning' | 'critical' }[] = [];
        if (sa >= sut) warnings.push({ field: 'alternatingStress', message: 'σa ≥ Sut — static failure in the first cycle; the S-N relation does not apply.', severity: 'critical' });
        if (cycles < 1e3) warnings.push({ field: 'fatigueCycles', message: 'N < 10³: low-cycle fatigue — Basquin (stress-life) is not valid here; use strain-life (Coffin–Manson).', severity: 'critical' });
        else if (cycles < 1e4) warnings.push({ field: 'fatigueCycles', message: 'Short life (< 10⁴ cycles) — expect failure within service.', severity: 'warning' });

        return {
            outputs: {
                fatigueCycles: createValidatedValue(Math.round(cycles), 'Cycles' as any, 'derived'),
                regime: createValidatedValue(cycles > 1000 ? 1 : 0, '-' as any, 'derived')
            },
            verified: !warnings.some((w) => w.severity === 'critical'),
            warnings,
            timestamp: Date.now(),
            metadata: buildEngineMetadata({
                moduleName: 'fatigue-life-sn',
                engineVersion: '1.1.0',
                tier: 'Scientific',
                standardReference: 'Basquin 1910; Dowling, Mechanical Behavior of Materials 4th ed. eq. 9.7; Shigley 10th ed. §6-7',
                methodologyCitation: 'Basquin stress-life, fully reversed loading, N = ½(σa/σf′)^(1/b)',
                assumptions: ['fully reversed (σm = 0)', 'smooth specimen data (no Marin factors)', 'high-cycle regime N > 10³'],
                input: { sa, sut, sf, b },
                result: { cycles },
                warnings: warnings.map((w) => w.message),
            })
        };
    },
    documentation: {
        assumptions: [{ id: 'zero-mean', text: 'Analysis assumes fully reversed loading (Mean Stress = 0).', impact: 'high' }],
        standards: [
            { code: 'Basquin (1910)', section: 'Dowling 4th ed. eq. 9.7', title: 'Stress-life relation σa = σf′(2N)^b (Scientific tier)' },
            { code: 'ASTM E606', title: 'Strain-controlled fatigue testing — source of σf′ and b' }
        ],
        formulaLatex: '\\sigma_a = \\sigma_f\' (2N)^b'
    },
    tier: 'pro',
    visualization: { type: 'none' }
};

export default fatigueLifeSnSchema;
