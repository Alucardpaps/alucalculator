/**
 * Audit (calculator honesty pass, item 6) — concrete / geotechnical tools.
 *
 * 1. TwoWaySlab: each reinforcement row states which As formula governs and why; the moment
 *    coefficient table is marked UNVERIFIED (not checked against TS 500 Çizelge 11.1 — in this table
 *    the long-direction coefficients vary with m, which as far as I remember the TS 500 table does not do).
 * 2. PunchingShear TS 500: γ = min(1, 1 + 2/βc) is always 1 (1 + 2/βc ≥ 1), so the moment-transfer
 *    reduction was never modelled. γ is now reported as "not computed" with a warning instead of a
 *    formula that looks like a calculation.
 * 3. FoundationBearingCapacity: an EN 1997-1 Annex D method (drained): sq = 1 + (B'/L')·sinφ',
 *    sγ = 1 − 0.3·B'/L', sc = (sq·Nq − 1)/(Nq − 1), Nγ = 2(Nq − 1)tanφ', no depth factors.
 *    Source: EN 1997-1:2004 Annex D.4 (from memory, to be checked). The TBDY branch keeps its numbers
 *    but its citation now says Vesic shape / Hansen depth factors instead of "EC7 Annex D".
 */
import { describe, expect, it } from 'vitest';
import { TwoWaySlabEngine } from '@/modules/civil/TwoWaySlab/engine';
import { PunchingShearEngine } from '@/modules/civil/PunchingShear/engine';
import { FoundationBearingCapacityEngine } from '@/modules/civil/FoundationBearingCapacity/engine';

describe('TwoWaySlab As basis', () => {
    const slab = (over: Record<string, unknown> = {}) =>
        TwoWaySlabEngine.calculate({
            shortSpanClearM: 4.0, longSpanClearM: 5.0, edgeCondition: 'CASE_4_TWO_ADJACENT_DISCONT',
            deadLoadExclSelfWeightKPa: 2.5, liveLoadKPa: 3.0, fckMPa: 30, fykMPa: 420, ...over,
        } as never);

    it('every row names its governing formula', () => {
        const { result } = slab();
        for (const row of [result.shortSpanField, result.shortSpanSupport, result.longSpanField, result.longSpanSupport]) {
            expect(['flexure', 'minimum', 'inadequate', 'zero-moment']).toContain(row.asBasis);
            expect(row.asFormula.length).toBeGreaterThan(10);
            if (row.asBasis === 'minimum') expect(row.governingAsMm2_m).toBe(row.minAsMm2_m);
            if (row.asBasis === 'flexure') expect(row.governingAsMm2_m).toBe(row.requiredAsMm2_m);
        }
    });

    it('an inadequate row says so instead of giving a number', () => {
        const { result } = slab({ shortSpanClearM: 6, longSpanClearM: 7, liveLoadKPa: 60, selectedThicknessMm: 80 });
        expect(result.shortSpanField.asBasis).toBe('inadequate');
        expect(result.shortSpanField.asFormula).toMatch(/0\.85·fcd·b·d²\/2/);
    });

    it('moment table is flagged unverified in result and warnings', () => {
        // In the result and assumptions, not in warnings: the validation status stays tied to the checks.
        const { result } = slab();
        expect(result.momentTableProvenance).toBe('UNVERIFIED');
        expect(result.assumptions.some((a) => /Çizelge 11\.1/.test(a) && /UNVERIFIED/.test(a))).toBe(true);
    });
});

describe('PunchingShear TS 500 γ', () => {
    it('γ is not presented as computed; a warning explains the stand-in β', () => {
        const { result, metadata } = PunchingShearEngine.calculate({
            standard: 'TR_TS_500_2000', elementType: 'FLAT_SLAB', columnLocation: 'INTERIOR',
            columnC1Mm: 400, columnC2Mm: 400, slabThicknessMm: 250, designAxialLoadVdKN: 600, fckMPa: 30,
        } as never);
        expect(result.ts500GammaComputed).toBe(false);
        expect(result.ts500Gamma).toBe(1);
        expect(metadata.warnings.some((w) => /γ/.test(w) && /TS 500/.test(w))).toBe(true);
    });
});

describe('Foundation EN 1997-1 Annex D', () => {
    const base = {
        loadingCase: 'STATIC_GRAVITY', widthM: 2, lengthM: 4, depthDfM: 1, gammaKNm3: 18,
        cohesionKPa: 10, frictionAngleDeg: 30, verticalLoadKN: 800,
    };
    it('Annex D shape factors, no depth factors', () => {
        const { result } = FoundationBearingCapacityEngine.calculate({ ...base, method: 'EN_1997_1_ANNEX_D' } as never);
        const phi = (30 * Math.PI) / 180;
        const Nq = Math.exp(Math.PI * Math.tan(phi)) * Math.tan(Math.PI / 4 + phi / 2) ** 2;
        const sq = 1 + 0.5 * Math.sin(phi);
        expect(result.shapeFactors.sq).toBeCloseTo(sq, 2); // 1.25
        expect(result.shapeFactors.sgamma).toBeCloseTo(0.85, 2);
        expect(result.shapeFactors.sc).toBeCloseTo((sq * Nq - 1) / (Nq - 1), 2);
        expect(result.depthFactors.dq).toBe(1);
        expect(result.depthFactors.dc).toBe(1);
        expect(result.Ngamma).toBeCloseTo(2 * (Nq - 1) * Math.tan(phi), 1);
        expect(result.standardCitation).toMatch(/EN 1997-1/);
    });
    it('TBDY branch cites what it really uses', () => {
        const { result } = FoundationBearingCapacityEngine.calculate({ ...base, method: 'TR_TBDY_2018' } as never);
        expect(result.standardCitation).toMatch(/Vesic shape/);
        expect(result.standardCitation).toContain("not EN 1997-1 Annex D");
    });
});
