/**
 * Anodising / plating allowance — reference checks.
 *
 * References:
 *  - ISO 286-2 limit deviations, 18–30 mm: H7 = +21 / 0 µm, g6 = −7 / −20 µm
 *    (quoted from memory). Ø25 H7/g6: clearance 7 … 41 µm.
 *  - MIL-A-8625 guidance (from memory): anodic growth ≈ 50 % of the layer per surface, so a
 *    25 µm hard-anodic layer grows a shaft diameter by 25 µm.
 *  - Electroplated layer: fully additive, 8 µm zinc grows a shaft diameter by 16 µm.
 */

import { describe, expect, it } from 'vitest';
import { calculateCoatingFit } from '@/lib/calculations/coatingAllowance';

const h7g6 = { holeMin_mm: 25.0, holeMax_mm: 25.021, shaftMin_mm: 24.98, shaftMax_mm: 24.993 };
const none = { type: 'none' as const, thickness_um: 0 };

describe('Coating allowance', () => {
    it('uncoated H7/g6 gives the ISO 286 clearance', () => {
        const r = calculateCoatingFit({ ...h7g6, holeCoating: none, shaftCoating: none }).result;
        expect(r.clearanceBeforeMin_um).toBeCloseTo(7, 6);
        expect(r.clearanceBeforeMax_um).toBeCloseTo(41, 6);
        expect(r.fitChanged).toBe(false);
    });
    it('hard anodising 25 µm grows the shaft diameter by 25 µm; zinc 8 µm by 16 µm', () => {
        expect(calculateCoatingFit({ ...h7g6, holeCoating: none, shaftCoating: { type: 'anodise-hard', thickness_um: 25 } }).result.shaftDiameterChange_um).toBeCloseTo(25, 9);
        expect(calculateCoatingFit({ ...h7g6, holeCoating: none, shaftCoating: { type: 'zinc', thickness_um: 8 } }).result.shaftDiameterChange_um).toBeCloseTo(16, 9);
    });
    it('10 µm anodising on both parts turns H7/g6 into a transition fit', () => {
        const out = calculateCoatingFit({ ...h7g6, holeCoating: { type: 'anodise-ii', thickness_um: 10 }, shaftCoating: { type: 'anodise-ii', thickness_um: 10 } });
        expect(out.result.clearanceAfterMin_um).toBeCloseTo(-13, 6);
        expect(out.result.clearanceAfterMax_um).toBeCloseTo(21, 6);
        expect(out.result.fitChanged).toBe(true);
        expect(out.result.holeMachineMin_mm).toBeCloseTo(25.01, 9);
        expect(out.result.shaftMachineMax_mm).toBeCloseTo(24.983, 9);
        expect(out.metadata.methodologyCitation).toMatch(/^Heuristic tier/);
    });
    it('layer tolerance is taken worst case; inverted limits throw', () => {
        const r = calculateCoatingFit({ ...h7g6, holeCoating: none, shaftCoating: { type: 'nickel', thickness_um: 10, thicknessTol_um: 2 } }).result;
        expect(r.shaftAfterMax_mm).toBeCloseTo(24.993 + 0.024, 9);
        expect(r.shaftAfterMin_mm).toBeCloseTo(24.98 + 0.016, 9);
        expect(() => calculateCoatingFit({ ...h7g6, holeMax_mm: 24.9, holeCoating: none, shaftCoating: none })).toThrow();
    });
});
