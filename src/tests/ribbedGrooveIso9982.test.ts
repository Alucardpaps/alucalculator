import { describe, expect, it } from 'vitest';
import { ISO9982_GROOVES, ISO9982_E_SUM_TOL, ribbedFaceWidth, resolveRibbedSection } from '@/engines/belts/ribbedGroove';

// Reference: Optibelt Technical Manual "Ribbed Belt Drives", Table 16 (DIN 7867 / ISO 9982), p. 35.
// Columns: db min, e (±tol), t min, f min, hb, rt min, rb max, 2hs, 2δ max.
const TABLE16: Record<string, number[]> = {
    PH: [13, 1.6, 0.03, 1.33, 1.3, 0.8, 0.15, 0.3, 0.11, 0.69],
    PJ: [20, 2.34, 0.03, 2.06, 1.8, 1.25, 0.2, 0.4, 0.23, 0.81],
    PK: [45, 3.56, 0.05, 3.45, 2.5, 1.6, 0.25, 0.5, 0.99, 1.68],
    PL: [75, 4.7, 0.05, 4.92, 3.3, 3.5, 0.4, 0.4, 2.36, 3.5],
    PM: [180, 9.4, 0.08, 10.03, 6.4, 5.0, 0.75, 0.75, 4.53, 5.92],
};

describe('poly-V groove data (DIN 7867 / ISO 9982 via Optibelt Table 16)', () => {
    for (const [p, row] of Object.entries(TABLE16)) {
        it(`${p} matches the published row`, () => {
            const g = ISO9982_GROOVES[resolveRibbedSection(p)!];
            expect([g.dbMin, g.e, g.eTol, g.tMin, g.fMin, g.hb, g.rtMin, g.rbMax, g.twoHs, g.twoDeltaMax]).toEqual(row);
            expect(g.alpha).toBe(40);
            expect(g.alphaTol).toBe(0.5);
            // 2hs never exceeds 2δ (da reduction 2δ − 2hs is non-negative)
            expect(g.twoDeltaMax - g.twoHs).toBeGreaterThanOrEqual(0);
        });
    }
    it('sum-of-pitch tolerance and face width b2 = e(z − 1) + 2f', () => {
        expect(ISO9982_E_SUM_TOL).toBe(0.3);
        expect(ribbedFaceWidth('PJ', 8)).toBeCloseTo(7 * 2.34 + 3.6, 9);
        expect(ribbedFaceWidth('PK', 6)).toBeCloseTo(5 * 3.56 + 5.0, 9);
    });
});
