/**
 * Punching and deep drawing — reference checks.
 *
 * References:
 *  - Blank diameter of a flat-bottom cylindrical cup, sharp corner: area equality
 *    π/4·D² = π/4·d² + π·d·h ⇒ D = √(d² + 4dh). d = 50, h = 40 ⇒ D = 102.47 mm (closed form).
 *  - With corner radius, the widely tabulated formula D = √(d² + 4dh − 1.72dr − 0.56r²)
 *    (German DIN-table / Tabellenbuch form, quoted from memory) must agree with the exact
 *    Pappus result to the printed rounding.
 *  - Kalpakjian & Schmid, deep drawing: F_max = π·Dp·t·UTS·(D0/Dp − 0.7) (formula from
 *    memory, no printed worked example claimed). Hand value: Dp = 60, t = 1, UTS = 300,
 *    D0 = 110 ⇒ F = π·60·300·(1.8333 − 0.7) = 64.09 kN.
 *  - Punching hand value: Ø20 hole, t = 2 mm, Rm = 400 MPa, τs = 0.8·Rm = 320 MPa ⇒
 *    F = π·20·2·320 = 40.21 kN.
 */

import { describe, expect, it } from 'vitest';
import { blankDiameterCylindricalCup, calculateDeepDrawing, calculatePunching } from '@/lib/calculations/sheetForming';

describe('Punching', () => {
    it('round hole force, stripping and clearance', () => {
        const out = calculatePunching({ cutLength_mm: Math.PI * 20, thickness_mm: 2, tensileStrength_mpa: 400, clearanceClassId: 'mild-steel' });
        expect(out.result.punchForce_kn).toBeCloseTo(40.21, 2);
        expect(out.result.strippingForce_kn).toBeCloseTo(4.021, 3);
        expect(out.result.clearancePerSideMin_mm).toBeCloseTo(0.1, 9);
        expect(out.result.clearancePerSideMax_mm).toBeCloseTo(0.16, 9);
        expect(out.metadata.methodologyCitation).toMatch(/^Heuristic tier/);
    });
    it('Kalpakjian shear ratio 0.7 scales linearly; bad input throws', () => {
        const a = calculatePunching({ cutLength_mm: 100, thickness_mm: 3, tensileStrength_mpa: 500, shearRatio: 0.7, clearanceClassId: 'stainless' }).result.punchForce_kn;
        expect(a).toBeCloseTo(105, 9);
        expect(() => calculatePunching({ cutLength_mm: 100, thickness_mm: 0, tensileStrength_mpa: 500, clearanceClassId: 'stainless' })).toThrow();
    });
});

describe('Deep drawing', () => {
    it('sharp-corner blank diameter', () => {
        expect(blankDiameterCylindricalCup(50, 40, 0)).toBeCloseTo(Math.sqrt(10500), 9);
        expect(blankDiameterCylindricalCup(50, 40, 0)).toBeCloseTo(102.47, 2);
    });
    it('corner radius: exact Pappus result agrees with the tabulated 1.72 / 0.56 formula', () => {
        const d = 80, h = 60, r = 8;
        const table = Math.sqrt(d * d + 4 * d * h - 1.72 * d * r - 0.56 * r * r);
        expect(blankDiameterCylindricalCup(d, h, r)).toBeCloseTo(table, 1);
    });
    it('draw count and Kalpakjian force', () => {
        const out = calculateDeepDrawing({ cupDiameter_mm: 40, cupHeight_mm: 60, cornerRadius_mm: 4, thickness_mm: 1, tensileStrength_mpa: 300, limitingDrawRatio: 2.0, redrawRatio: 1.25 });
        const D = out.result.blankDiameter_mm;
        expect(out.result.drawRatio).toBeCloseTo(D / 40, 9);
        expect(out.result.draws).toBeGreaterThan(1);
        expect(out.result.drawDiameters_mm[0]).toBeCloseTo(D / 2, 9);
        expect(out.result.drawDiameters_mm.at(-1)).toBe(40);
        const ref = calculateDeepDrawing({ cupDiameter_mm: 60, cupHeight_mm: 35.4, cornerRadius_mm: 0, thickness_mm: 1, tensileStrength_mpa: 300, limitingDrawRatio: 2.2 });
        const D0 = ref.result.blankDiameter_mm;
        expect(ref.result.firstDrawForce_kn).toBeCloseTo((Math.PI * 60 * 300 * (D0 / 60 - 0.7)) / 1000, 9);
        expect((Math.PI * 60 * 300 * (110 / 60 - 0.7)) / 1000).toBeCloseTo(64.09, 2);
    });
});
