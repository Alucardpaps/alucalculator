/**
 * Column buckling — schema wrapper (VR desks, Flow, desktop CalculatorLoader).
 *
 * Scientific tier: Euler elastic critical load Ncr = π²EI/(K·L)².
 * Normative tier:  EN 1993-1-1:2005 §6.3.1.2 eq. (6.49) reduction factor χ with the Table 6.1
 *                  imperfection factor α of the chosen buckling curve; λ̄ = √(A·fy/Ncr) (eq. 6.50),
 *                  Nb,Rd = χ·A·fy/γM1 (eq. 6.47). Same χ function as the /column-buckling page
 *                  (src/lib/structural/columnBuckling.ts), so both give identical numbers.
 */
import type { CalculatorSchemaV2 } from '@/types/calculator-schema-v2';
import { createValidatedValue, type CalculationResult } from '@/types/engineering';
import { buildEngineMetadata } from '@/lib/calculations/engineTrace';
import { CURVE_ALPHA, chiEC3, type BucklingCurve } from '@/lib/structural/columnBuckling';

const CURVES: BucklingCurve[] = ['a0', 'a', 'b', 'c', 'd'];

export const columnBucklingSchema: CalculatorSchemaV2 = {
    id: 'column-buckling',
    metadata: {
        title: 'Column Buckling (Euler + EC3)',
        description: 'Euler critical load and the EN 1993-1-1 buckling resistance Nb,Rd with curves a0–d.',
        category: 'civil',
        version: '2.0.0',
        author: 'AluCAD OS',
        lastUpdated: '2026-11-23',
        tags: ['buckling', 'euler', 'column', 'stability', 'eurocode 3', 'chi'],
        verifiedStandards: ['EN 1993-1-1:2005 §6.3.1 (eqs. 6.47–6.50, Table 6.1)', 'Euler elastic buckling'],
    },
    documentation: {
        assumptions: [
            { id: 'elastic', text: 'Euler load assumes a perfectly straight, linear-elastic column.', impact: 'high' },
            { id: 'ec3', text: 'Nb,Rd covers flexural buckling of a class 1–3 section about the weak axis (gross area); torsional and local buckling are not checked.', impact: 'high', source: 'EN 1993-1-1 §6.3.1' },
            { id: 'curve', text: 'Pick the curve from EN 1993-1-1 Table 6.2 (e.g. hot-finished hollow → a, cold-formed hollow → c, solid bar → c).', impact: 'medium', source: 'EN 1993-1-1 Table 6.2' },
        ],
        standards: [
            { code: 'EN 1993-1-1:2005', section: '§6.3.1.2, eqs. 6.47–6.50, Table 6.1', title: 'Flexural buckling resistance χ·A·fy/γM1 (Normative tier)' },
            { code: 'Euler (1757)', title: 'Elastic critical load π²EI/(KL)² (Scientific tier)' },
        ],
        formulaLatex: '\\chi = \\frac{1}{\\Phi + \\sqrt{\\Phi^2 - \\bar\\lambda^2}},\\ \\Phi = 0.5[1 + \\alpha(\\bar\\lambda - 0.2) + \\bar\\lambda^2],\\ N_{b,Rd} = \\frac{\\chi A f_y}{\\gamma_{M1}}',
    },
    inputs: [
        { key: 'length', label: 'Column Length (L)', description: 'Unsupported length', unit: 'mm', defaultValue: 1000, validation: { required: true, min: 1, step: 10 } },
        { key: 'modulus', label: 'Young\'s Modulus (E)', description: 'Material elasticity', unit: 'GPa', defaultValue: 210, validation: { required: true, min: 1, step: 5 } },
        { key: 'inertia', label: 'Moment of Inertia (I)', description: 'Weak axis inertia', unit: 'mm4', defaultValue: 10000, validation: { required: true, min: 1, step: 100 } },
        { key: 'area', label: 'Cross-Section Area (A)', description: 'Gross area', unit: 'mm2', defaultValue: 500, validation: { required: true, min: 0.1, step: 10 } },
        {
            key: 'kFactor', label: 'Effective Length Factor (K)', unit: '-', defaultValue: 1,
            description: '1.0 (Pinned-Pinned), 0.5 (Fixed-Fixed), 0.7 (Fixed-Pinned), 2.0 (Fixed-Free)',
            validation: { required: true, min: 0.1 },
        },
        { key: 'fy', label: 'Yield Strength (fy)', description: 'S235 = 235, S355 = 355 (EN 1993-1-1 Table 3.1, t ≤ 40 mm)', unit: 'MPa', defaultValue: 235, validation: { required: true, min: 1 } },
        {
            key: 'curve', label: 'EC3 Buckling Curve', unit: '-', defaultValue: 'c',
            description: 'EN 1993-1-1 Table 6.2 curve (α: a0 0.13, a 0.21, b 0.34, c 0.49, d 0.76)',
            options: CURVES.map((c) => ({ label: `${c} (α = ${CURVE_ALPHA[c]})`, value: c })),
            validation: { required: true },
        },
        { key: 'gammaM1', label: 'Partial Factor (γM1)', description: 'EN 1993-1-1 §6.1 recommended 1.0 (check the National Annex)', unit: '-', defaultValue: 1.0, validation: { required: true, min: 0.5 } },
        { key: 'axialLoad', label: 'Design Axial Load (NEd)', description: 'Applied design compression; 0 = skip the utilisation', unit: 'kN', defaultValue: 0, validation: { required: true, min: 0 } },
    ],
    outputs: [
        { key: 'criticalLoad', label: 'Critical Load (Ncr)', unit: 'kN', description: 'Euler elastic critical load', formulaLatex: 'N_{cr} = \\frac{\\pi^2 E I}{(KL)^2}' },
        { key: 'slenderness', label: 'Slenderness Ratio (λ)', unit: '-', description: 'KL / i (radius of gyration)', formulaLatex: '\\lambda = \\frac{K L}{i}' },
        { key: 'criticalStress', label: 'Critical Stress (σcr)', unit: 'MPa', description: 'Euler buckling stress = Ncr / A', formulaLatex: '\\sigma_{cr} = \\frac{\\pi^2 E}{\\lambda^2}' },
        { key: 'lambdaBar', label: 'Relative Slenderness (λ̄)', unit: '-', description: 'EN 1993-1-1 eq. 6.50', precision: 3, formulaLatex: '\\bar\\lambda = \\sqrt{A f_y / N_{cr}}' },
        { key: 'chi', label: 'Reduction Factor (χ)', unit: '-', description: 'EN 1993-1-1 eq. 6.49', precision: 4, formulaLatex: '\\chi = 1/(\\Phi + \\sqrt{\\Phi^2 - \\bar\\lambda^2}) \\le 1' },
        { key: 'NbRd', label: 'Buckling Resistance (Nb,Rd)', unit: 'kN', description: 'EN 1993-1-1 eq. 6.47', precision: 2, formulaLatex: 'N_{b,Rd} = \\chi A f_y / \\gamma_{M1}' },
        { key: 'utilisation', label: 'Utilisation (NEd/Nb,Rd)', unit: '-', description: '≤ 1.0 passes; 0 when NEd is not given', precision: 3, formulaLatex: 'N_{Ed} / N_{b,Rd}' },
    ],
    calculationEngine: (inputs) => {
        const L = Number(inputs.length.value);
        const E = Number(inputs.modulus.value) * 1000; // GPa → MPa
        const I = Number(inputs.inertia.value);
        const A = Number(inputs.area.value);
        const K = Number(inputs.kFactor.value);
        const fy = Number(inputs.fy?.value ?? 235);
        const curveRaw = String(inputs.curve?.value ?? 'c');
        const curve: BucklingCurve = (CURVES as string[]).includes(curveRaw) ? (curveRaw as BucklingCurve) : 'c';
        const gammaM1 = Number(inputs.gammaM1?.value ?? 1) || 1;
        const NEd_kN = Number(inputs.axialLoad?.value ?? 0) || 0;

        const Le = K * L;
        const Ncr = (Math.PI ** 2 * E * I) / (Le ** 2);           // N
        const i = A > 0 ? Math.sqrt(I / A) : 0;
        const slenderness = i > 0 ? Le / i : 0;
        const criticalStress = A > 0 ? Ncr / A : 0;

        // EN 1993-1-1 §6.3.1.2
        const lambdaBar = Ncr > 0 ? Math.sqrt((A * fy) / Ncr) : 0;
        const alpha = CURVE_ALPHA[curve];
        const chi = chiEC3(lambdaBar, alpha);
        const NbRd = (chi * A * fy) / gammaM1;                      // N
        const utilisation = NEd_kN > 0 && NbRd > 0 ? (NEd_kN * 1000) / NbRd : 0;

        const warnings: CalculationResult['warnings'] = [];
        if (lambdaBar <= 0.2) {
            warnings.push({ field: 'lambdaBar', message: 'λ̄ ≤ 0.2: buckling can be ignored (EN 1993-1-1 §6.3.1.2(4)); only the cross-section resistance A·fy/γM0 applies.', severity: 'info' });
        }
        if (criticalStress > fy) {
            warnings.push({ field: 'criticalStress', message: `σcr = ${criticalStress.toFixed(0)} MPa exceeds fy — Euler alone over-predicts; use Nb,Rd (inelastic range).`, severity: 'warning' });
        }
        if (utilisation > 1) {
            warnings.push({ field: 'utilisation', message: `NEd/Nb,Rd = ${utilisation.toFixed(2)} > 1 — the column fails the EN 1993-1-1 buckling check.`, severity: 'critical' });
        }

        const result = { Ncr, slenderness, criticalStress, lambdaBar, alpha, chi, NbRd, utilisation };
        return {
            outputs: {
                criticalLoad: createValidatedValue(Ncr / 1000, 'kN', 'derived'),
                slenderness: createValidatedValue(slenderness, '-', 'derived'),
                criticalStress: createValidatedValue(criticalStress, 'MPa', 'derived'),
                lambdaBar: createValidatedValue(lambdaBar, '-', 'derived'),
                chi: createValidatedValue(chi, '-', 'derived'),
                NbRd: createValidatedValue(NbRd / 1000, 'kN', 'derived'),
                utilisation: createValidatedValue(utilisation, '-', 'derived'),
            },
            verified: utilisation <= 1,
            warnings,
            timestamp: Date.now(),
            metadata: buildEngineMetadata({
                moduleName: 'column-buckling',
                engineVersion: '2.0.0',
                tier: 'Normative',
                standardReference: 'EN 1993-1-1:2005 §6.3.1.2 eqs. (6.47), (6.49), (6.50), Table 6.1; Euler Ncr = π²EI/(KL)²',
                methodologyCitation: 'Flexural buckling: Euler critical load → relative slenderness → EC3 reduction factor χ',
                assumptions: ['flexural buckling about the weak axis only', 'class 1–3 section, gross area', 'pin-ended equivalent length K·L'],
                input: { L, E, I, A, K, fy, curve, gammaM1, NEd_kN },
                result,
                warnings: warnings.map((w) => w.message),
            }),
        };
    },
    // Simple visualiser showing the buckled shape
    visualization: {
        type: 'svg-parametric',
        render: (_result: CalculationResult, inputs: Record<string, number>) => {
            const K = inputs['kFactor'] || 1;
            const cx = 150;
            const top = 50;
            const bot = 250;
            let d = `M${cx},${top} `;
            for (let s = 0; s <= 20; s++) {
                const t = s / 20;
                d += `L${cx + 20 * Math.sin(t * Math.PI)},${top + t * (bot - top)} `;
            }
            return (
                <svg viewBox="0 0 300 300">
                    <defs>
                        <marker id="cb-arrow" markerWidth="10" markerHeight="10" refX="9" refY="3" orient="auto"><path d="M0,0 L0,6 L9,3 z" fill="var(--bad)" /></marker>
                    </defs>
                    <path d={d} stroke="var(--cyan)" strokeWidth="3" fill="none" />
                    <line x1={cx} y1={20} x2={cx} y2={top} stroke="var(--bad)" strokeWidth="2" markerEnd="url(#cb-arrow)" />
                    <text x={cx + 10} y={30} fill="var(--bad)">P</text>
                    <text x="10" y="290" fill="var(--muted)" fontSize="10">K={K}</text>
                </svg>
            );
        },
    },
};

// the registry loaders (desktop CalculatorLoader and the VR desks) read the default export
export default columnBucklingSchema;
