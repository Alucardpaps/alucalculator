/**
 * Audit regression (AUDIT_SOLVERS.md, batch 5) — TwoWaySlab inadequate section.
 *
 * Rectangular stress block (TS 500 §7.1 / EN 1992-1-1 §3.1.7): with a = d − sqrt(d² − 2·Md/(0.85·fcd·b)),
 * a real solution exists only if Md ≤ 0.85·fcd·b·d²/2. Beyond that the concrete compression zone
 * cannot carry the moment — no amount of tension steel helps; the depth must increase.
 * Example: h = 80 mm, cover 20, φ10 → dx = 55 mm, fck 30 → fcd = 20 MPa:
 *   Md,max = 0.85·20·1000·55²/2 = 25.7 kN·m/m. A 6 × 7 m panel with 60 kPa live load gives Msx ≫ 25.7.
 * The engine used to return As = M/(0.87·fyd·0.9d) silently (steel factor applied twice).
 */
import { describe, expect, it } from 'vitest';
import { TwoWaySlabEngine } from '@/modules/civil/TwoWaySlab/engine';

describe('TwoWaySlab inadequate section (audit)', () => {
    it('flags the section instead of returning a fallback As', () => {
        const { result, metadata } = TwoWaySlabEngine.calculate({
            shortSpanClearM: 6.0,
            longSpanClearM: 7.0,
            edgeCondition: 'CASE_4_TWO_ADJACENT_DISCONT',
            deadLoadExclSelfWeightKPa: 2.5,
            liveLoadKPa: 60,
            fckMPa: 30,
            fykMPa: 420,
            selectedThicknessMm: 80,
        } as never);
        const dMax = 0.85 * 20 * 1000 * 55 * 55 / 2 / 1e6;
        expect(dMax).toBeCloseTo(25.7, 1);
        expect(result.sectionInadequate).toBe(true);
        const field = result.shortSpanField;
        expect(field.designMomentKNm_m).toBeGreaterThan(dMax);
        expect(field.sectionAdequate).toBe(false);
        expect(metadata.warnings.some((w) => /inadequate|yetersiz/i.test(w))).toBe(true);
    });

    it('a normal slab stays adequate', () => {
        const { result } = TwoWaySlabEngine.calculate({
            shortSpanClearM: 4.0, longSpanClearM: 5.0, edgeCondition: 'CASE_4_TWO_ADJACENT_DISCONT',
            deadLoadExclSelfWeightKPa: 2.5, liveLoadKPa: 3.0, fckMPa: 30, fykMPa: 420,
        } as never);
        expect(result.sectionInadequate).toBe(false);
        expect([result.shortSpanField, result.shortSpanSupport, result.longSpanField, result.longSpanSupport].every((r) => r.sectionAdequate)).toBe(true);
    });
});
