/**
 * Audit regression (AUDIT_SOLVERS.md, batch 2) — EN 1993-1-8 correlation factor βw in the Welding module.
 *
 * Independent reference: EN 1993-1-8:2005 §4.5.3.3 eq. (4.4) fvw,d = fu / (√3·βw·γM2), and Table 4.1:
 * βw is set by the PARENT (base) steel grade — S235: 0.80, S275: 0.85, S355: 0.90, S420/S460: 1.00 —
 * with fu of the weaker part joined. S235 (fu = 360 MPa), γM2 = 1.25 → fvw,d = 207.8 MPa
 * (widely tabulated value, e.g. SCI P363 "Blue Book" weld resistance tables; quoted from memory).
 *
 * The module used the ELECTRODE yield strength to pick βw (E7018 fy 400 → βw = 1.0 even on S235),
 * which is not what Table 4.1 says. The calculation lives inside a React useMemo, so besides the
 * numeric check this test guards the call site.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { betaWFromFy, simplifiedFilletFwRd } from '@/data/mechanical/en1993Weld';

describe('EN 1993-1-8 βw from base metal (audit)', () => {
    it('S235 base → βw 0.8 and fvw,d = 207.8 MPa', () => {
        const bw = betaWFromFy(235);
        expect(bw).toBe(0.8);
        expect(simplifiedFilletFwRd(1, 360, bw, 1.25)).toBeCloseTo(207.8, 1);
    });

    it('WeldingModule picks βw from the base metal yield strength, not the electrode', () => {
        // The weld calculation moved from the module's useMemo to filletWeldDesign.ts (EN 1999 split).
        const src = readFileSync(join(__dirname, '../data/mechanical/filletWeldDesign.ts'), 'utf8');
        expect(src).toMatch(/betaWFromFy\(base\.fyMPa\)/);
        expect(src).not.toMatch(/betaWFromFy\(electrode\.yieldStrength\)/);
    });
});
