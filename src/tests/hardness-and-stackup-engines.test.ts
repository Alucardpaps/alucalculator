/**
 * Hardness conversion and tolerance stack-up engines — reference checks.
 *
 * Printed references:
 *  - ISO 18265:2013 Table A.1 (same values as the former DIN 50150 table):
 *      200 HV  -> 190 HB, 91.5 HRB, Rm 640 MPa
 *      300 HV  -> 285 HB, 29.8 HRC, Rm 965 MPa
 *      400 HV  -> 380 HB, 40.8 HRC, Rm 1290 MPa
 *      500 HV  -> 49.1 HRC, Rm 1630 MPa
 *      700 HV  -> 60.1 HRC
 *  - Shigley's Mechanical Engineering Design, 10th ed., Example 1-7 (shouldered screw with
 *    three sleeves): a = 1.750 +/- 0.003, b = 0.750 +/- 0.001, c = 0.120 +/- 0.005,
 *    d = 0.875 +/- 0.001 in; printed gap w = 0.005 +/- 0.010 in (w_max = 0.015, w_min = -0.005).
 *    The engine is unit-agnostic for this check (values entered as-is).
 *
 * The printed values were entered from the cited sources by the implementing agent; they
 * have not been re-checked against a physical copy (ledger status PARTIAL).
 * The RSS value for Example 1-7 is formula-derived, not printed.
 */

import { describe, expect, it } from 'vitest';
import { convertHardness, hardnessScaleRange, ISO_18265_TABLE_A1 } from '@/lib/calculations/hardnessConversion';
import { calculateToleranceStackup, type StackContributor } from '@/lib/calculations/toleranceStackup';

describe('Hardness conversion — ISO 18265:2013 Table A.1', () => {
    it('returns the printed row values for tabulated HV inputs', () => {
        const hv200 = convertHardness({ value: 200, from: 'HV' }).result;
        expect(hv200.HB).toBe(190);
        expect(hv200.HRB).toBe(91.5);
        expect(hv200.Rm_mpa).toBe(640);
        expect(hv200.HRC).toBeNull();

        const hv300 = convertHardness({ value: 300, from: 'HV' }).result;
        expect(hv300.HB).toBe(285);
        expect(hv300.HRC).toBe(29.8);
        expect(hv300.Rm_mpa).toBe(965);

        const hv400 = convertHardness({ value: 400, from: 'HV' }).result;
        expect(hv400.HB).toBe(380);
        expect(hv400.HRC).toBe(40.8);
        expect(hv400.Rm_mpa).toBe(1290);

        expect(convertHardness({ value: 500, from: 'HV' }).result.HRC).toBe(49.1);
        expect(convertHardness({ value: 500, from: 'HV' }).result.Rm_mpa).toBe(1630);
        expect(convertHardness({ value: 700, from: 'HV' }).result.HRC).toBe(60.1);
    });

    it('converts back from HRC, HB and Rm to the same row', () => {
        expect(convertHardness({ value: 40.8, from: 'HRC' }).result.HV).toBe(400);
        expect(convertHardness({ value: 285, from: 'HB' }).result.HRC).toBe(29.8);
        expect(convertHardness({ value: 965, from: 'Rm' }).result.HV).toBe(300);
    });

    it('interpolates linearly between adjacent rows', () => {
        const { result } = convertHardness({ value: 305, from: 'HV' });
        expect(result.interpolated).toBe(true);
        expect(result.HRC).toBeCloseTo((29.8 + 31.0) / 2, 10);
        expect(result.Rm_mpa).toBeCloseTo((965 + 995) / 2, 10);
    });

    it('never extrapolates (boundary cases)', () => {
        const low = convertHardness({ value: 10, from: 'HRC' });
        expect(low.result.inRange).toBe(false);
        expect(low.result.HV).toBeNull();
        expect(low.metadata.validationStatus).toBe('warning');
        expect(convertHardness({ value: 1000, from: 'HV' }).result.inRange).toBe(false);
        expect(hardnessScaleRange('HRC')).toEqual({ min: 20.3, max: 68.0 });
    });

    it('keeps every column monotonic (table sanity)', () => {
        for (const scale of ['HV', 'HB', 'HRC', 'HRB', 'Rm'] as const) {
            const values = ISO_18265_TABLE_A1.map((r) => r[scale]).filter((v): v is number => v !== null);
            for (let i = 1; i < values.length; i++) expect(values[i]).toBeGreaterThan(values[i - 1]);
        }
    });

    it('declares the normative source', () => {
        const { metadata } = convertHardness({ value: 300, from: 'HV' });
        expect(metadata.methodologyType).toBe('normative');
        expect(metadata.standardReference).toContain('ISO 18265:2013');
    });
});

describe('Tolerance stack-up — Shigley 10th ed. Example 1-7', () => {
    const stack: StackContributor[] = [
        { id: 'a', nominal_mm: 1.75, plusTol_mm: 0.003, minusTol_mm: 0.003, direction: 1 },
        { id: 'b', nominal_mm: 0.75, plusTol_mm: 0.001, minusTol_mm: 0.001, direction: -1 },
        { id: 'c', nominal_mm: 0.12, plusTol_mm: 0.005, minusTol_mm: 0.005, direction: -1 },
        { id: 'd', nominal_mm: 0.875, plusTol_mm: 0.001, minusTol_mm: 0.001, direction: -1 },
    ];

    it('reproduces the printed worst-case gap w = 0.005 +/- 0.010', () => {
        const { result, metadata } = calculateToleranceStackup(stack);
        expect(result.mean_mm).toBeCloseTo(0.005, 10);
        expect(result.worstCaseTol_mm).toBeCloseTo(0.01, 10);
        expect(result.worstCaseMax_mm).toBeCloseTo(0.015, 10);
        expect(result.worstCaseMin_mm).toBeCloseTo(-0.005, 10);
        // Printed conclusion of the example: interference is possible at the lower limit.
        expect(metadata.warnings?.some((w) => w.includes('interference'))).toBe(true);
    });

    it('gives the RSS tolerance sqrt(0.003^2 + 0.001^2 + 0.005^2 + 0.001^2) = 0.006 (formula-derived)', () => {
        const { result } = calculateToleranceStackup(stack);
        expect(result.rssTol_mm).toBeCloseTo(0.006, 10);
        expect(result.contributions.find((c) => c.id === 'c')?.rssShare).toBeCloseTo(25 / 36, 10);
    });

    it('shifts the mean for unequal tolerances', () => {
        const { result } = calculateToleranceStackup([
            { id: 'x', nominal_mm: 10, plusTol_mm: 0.2, minusTol_mm: 0, direction: 1 },
        ]);
        expect(result.nominal_mm).toBe(10);
        expect(result.mean_mm).toBeCloseTo(10.1, 10);
        expect(result.worstCaseMax_mm).toBeCloseTo(10.2, 10);
        expect(result.worstCaseMin_mm).toBeCloseTo(10.0, 10);
    });

    it('rejects an empty stack and negative tolerances', () => {
        expect(() => calculateToleranceStackup([])).toThrow();
        expect(() =>
            calculateToleranceStackup([{ id: 'x', nominal_mm: 1, plusTol_mm: -0.1, minusTol_mm: 0, direction: 1 }]),
        ).toThrow();
    });
});
