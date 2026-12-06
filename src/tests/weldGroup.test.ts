/**
 * Regression — weld group in the /welding tool (src/lib/calculations/jointGroups.ts):
 * the two added layouts against Shigley 10th ed. Table 9-1 closed forms, a hand-calculated
 * eccentric bracket, and the EN 1993-1-8 §4.5.3.3 resistance check.
 * (two-vertical, box and C-shape are covered in joint-groups-and-gears-engines.test.ts.)
 */
import { describe, expect, it } from 'vitest';
import { calculateWeldGroup, weldGroupResistanceEN1993, weldPatternSegments } from '@/lib/calculations/jointGroups';

const load = { forceX_n: 0, forceY_n: -1000, pointX_mm: 50, pointY_mm: 0 };
const Ju = (p: Parameters<typeof weldPatternSegments>[0], b: number, d: number) =>
    calculateWeldGroup({ segments: weldPatternSegments(p, b, d), leg_mm: 6, load }).result.unitPolarMoment_mm3;

describe('added layouts — Shigley Table 9-1', () => {
    const b = 80, d = 150;
    it('single line: Ju = d³/12', () => expect(Ju('single-vertical', b, d)).toBeCloseTo(d ** 3 / 12, 6));
    it('L: Ju = [(b + d)⁴ − 6b²d²] / [12(b + d)]', () =>
        expect(Ju('l-shape', b, d)).toBeCloseTo(((b + d) ** 4 - 6 * b * b * d * d) / (12 * (b + d)), 6));
});

describe('eccentric bracket — hand calculation', () => {
    // two vertical welds b = 100, d = 200, throat 5 mm, P = 20 kN at 200 mm from the centroid
    const leg = 5 / 0.707;
    const { result: r } = calculateWeldGroup({
        segments: weldPatternSegments('two-vertical', 100, 200),
        leg_mm: leg,
        load: { forceX_n: 0, forceY_n: -20000, pointX_mm: 250, pointY_mm: 100 },
    });
    it('τ′ = 10 MPa, τmax = √(34.286² + 27.143²) = 43.73 MPa at the weld nearer the load', () => {
        expect(r.primaryShear_mpa).toBeCloseTo(10, 9);
        expect(r.maxShear_mpa).toBeCloseTo(43.73, 2);
        expect(r.criticalX_mm).toBe(100);
    });

    it('EN 1993-1-8 §4.5.3.3, S235: fvw,d = 360/(√3·0.8·1.25) = 207.8 MPa', () => {
        const { result: s, metadata } = weldGroupResistanceEN1993({ maxShear_mpa: r.maxShear_mpa, leg_mm: leg, fu_mpa: 360, betaW: 0.8 });
        expect(s.fvwd_mpa).toBeCloseTo(207.85, 2);
        expect(s.utilisation).toBeCloseTo(r.maxShear_mpa / s.fvwd_mpa, 12);
        expect(s.fwRd_nPerMm).toBeCloseTo(s.fvwd_mpa * 5, 9);
        expect(s.requiredLeg_mm).toBeCloseTo(leg * s.utilisation, 9);
        expect(metadata.standardReference).toContain('EN 1993-1-8');
        expect(metadata.methodologyType).toBe('normative');
    });

    it('required leg really gives 100 %', () => {
        const s = weldGroupResistanceEN1993({ maxShear_mpa: r.maxShear_mpa, leg_mm: leg, fu_mpa: 510, betaW: 0.9 }).result;
        const r2 = calculateWeldGroup({
            segments: weldPatternSegments('two-vertical', 100, 200),
            leg_mm: s.requiredLeg_mm,
            load: { forceX_n: 0, forceY_n: -20000, pointX_mm: 250, pointY_mm: 100 },
        }).result;
        expect(weldGroupResistanceEN1993({ maxShear_mpa: r2.maxShear_mpa, leg_mm: s.requiredLeg_mm, fu_mpa: 510, betaW: 0.9 }).result.utilisation).toBeCloseTo(1, 9);
    });
});
