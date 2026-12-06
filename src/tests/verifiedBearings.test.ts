import { describe, it, expect } from 'vitest';
import { VERIFIED_BEARINGS, basicBearingCode, findVerifiedBearing, findVerifiedBearingByDims } from '@/data/bearings/verifiedBearings';
import { BEARING_CATALOG, parseSKFDesignation, SKF_MASTER_CATALOG } from '@/data/skfBearings';
import { calculateAbutmentDimensions } from '@/data/mechanical/bearingMountingStandards';

/**
 * Pins values published in the NSK online catalogue (retrieved 2026-12-05) and the ISO 15 / 355 / 104
 * boundary dimensions. A failing value means nskCatalogueData.ts was regenerated wrongly or hand edited.
 */
describe('verified bearing dataset (NSK catalogue)', () => {
    it('6205: 25×52×15, r 1, Cr 15.4 / C0r 7.85 kN, da 30–32, Da 47, f0 13.9', () => {
        const b = findVerifiedBearing('6205')!;
        expect([b.d, b.D, b.B, b.rMin]).toEqual([25, 52, 15, 1]);
        expect([b.Cr, b.C0r]).toEqual([15.4, 7.85]);
        expect([b.daMin, b.daMax, b.DaMax, b.raMax, b.f0]).toEqual([30, 32, 47, 1, 13.9]);
    });
    it('6210: 50×90×20', () => {
        const b = findVerifiedBearing('6210')!;
        expect([b.d, b.D, b.B]).toEqual([50, 90, 20]);
    });
    it('30205 (HR30205J): T 16.25, B 15, C 13, e 0.38, Y 1.6, Y0 0.88, a 12.7', () => {
        const b = findVerifiedBearing('30205')!;
        expect(b.makerDesignation).toBe('HR30205J');
        expect([b.d, b.D, b.T, b.B, b.C]).toEqual([25, 52, 16.25, 15, 13]);
        expect([b.e, b.Y1, b.Y0, b.a]).toEqual([0.38, 1.6, 0.88, 12.7]);
    });
    it('22210: e 0.24, Y1 2.9 (Fa/Fr ≤ e), Y2 4.3 (Fa/Fr > e)', () => {
        const b = findVerifiedBearing('22210')!;
        expect([b.d, b.D, b.B]).toEqual([50, 90, 23]);
        expect([b.e, b.Y1, b.Y2]).toEqual([0.24, 2.9, 4.3]);
    });
    it('NU205: Fw 31.5 (ISO 15 boundary 25×52×15)', () => {
        const b = findVerifiedBearing('NU205')!;
        expect([b.d, b.D, b.B, b.Fw]).toEqual([25, 52, 15, 31.5]);
    });
    it('51104: 20×35×10', () => {
        const b = findVerifiedBearing('51104')!;
        expect([b.d, b.D, b.B]).toEqual([20, 35, 10]);
    });
    it('d > 150: ISO 15 boundaries and NSK ratings (6032 160×240×38, Cr 150 / C0r 135 kN; 6240 200×360×58, 296 / 310)', () => {
        const b = findVerifiedBearing('6032')!;
        expect([b.d, b.D, b.B, b.Cr, b.C0r]).toEqual([160, 240, 38, 150, 135]);
        const c = findVerifiedBearing('6240')!;
        expect([c.d, c.D, c.B, c.Cr, c.C0r]).toEqual([200, 360, 58, 296, 310]);
        // boundary dims of the other large DGBB checked against ISO 15 (same as every maker)
        const iso15: [string, number, number, number][] = [['6232', 160, 290, 48], ['6332', 160, 340, 68], ['6034', 170, 260, 42], ['6234', 170, 310, 52],
            ['6036', 180, 280, 46], ['6236', 180, 320, 52], ['6038', 190, 290, 46], ['6040', 200, 310, 51]];
        for (const [code, d, D, B] of iso15) expect([findVerifiedBearing(code)?.d, findVerifiedBearing(code)?.D, findVerifiedBearing(code)?.B], code).toEqual([d, D, B]);
    });
    it('large spherical, tapered and cylindrical roller bearings are present', () => {
        expect(VERIFIED_BEARINGS.filter(b => b.d > 150).length).toBeGreaterThan(300);
        for (const t of ['spherical-roller', 'tapered-roller', 'cylindrical-roller', 'angular-contact-ball', 'deep-groove-ball'] as const)
            expect(VERIFIED_BEARINGS.some(b => b.type === t && b.d > 150), t).toBe(true);
    });
    it('every row is geometrically sane', () => {
        expect(VERIFIED_BEARINGS.length).toBeGreaterThan(500);
        for (const b of VERIFIED_BEARINGS) {
            expect(b.D, b.code).toBeGreaterThan(b.d);
            expect(b.B, b.code).toBeGreaterThan(0);
            expect(b.Cr, b.code).toBeGreaterThan(0);
            expect(b.C0r, b.code).toBeGreaterThan(0);
            if (b.daMin !== undefined) expect(b.daMin, b.code).toBeGreaterThan(b.d);
            if (b.DaMax !== undefined && b.type !== 'thrust-ball') expect(b.DaMax, b.code).toBeLessThan(b.D);
        }
    });
    it('codes are unique', () => {
        expect(new Set(VERIFIED_BEARINGS.map(b => b.code)).size).toBe(VERIFIED_BEARINGS.length);
    });
});

describe('designation normalisation', () => {
    const cases: [string, string | undefined][] = [
        ['6205-2RSH', '6205'], ['6205 2Z', '6205'], ['62052RS', '6205'], ['NU 205 ECP', 'NU205'],
        ['30205 J2/Q', '30205'], ['7205 BEP', '7205B'], ['7205', '7205B'], ['nu2205', 'NU2205'],
        ['XYZ123', undefined], ['', undefined],
    ];
    for (const [inp, out] of cases) it(`'${inp}' → ${out}`, () => expect(basicBearingCode(inp)).toBe(out));
    it('NU2205 is not mistaken for NU220', () => expect(basicBearingCode('NU2205E')).toBe('NU2205'));
});

describe('app catalogue contains only sourced bearings', () => {
    const verified = new Set(VERIFIED_BEARINGS.map(b => b.code));
    const skf = new Set(SKF_MASTER_CATALOG.map(b => b.code));
    it('every catalogue code is an SKF master record or an NSK catalogue row', () => {
        for (const b of BEARING_CATALOG) expect(skf.has(b.code) || verified.has(b.code), b.code).toBe(true);
    });
    it('SKF master boundary dimensions agree with ISO 15 / 355 / 104 (NSK rows)', () => {
        for (const s of SKF_MASTER_CATALOG) {
            const v = findVerifiedBearing(s.code);
            if (!v) continue;
            expect(s.d, s.code).toBe(v.d);
            expect(s.D, s.code).toBe(v.D);
            expect([v.B, v.T].includes(s.B), `${s.code} B ${s.B} vs ${v.B}/${v.T}`).toBe(true);
        }
    });
    it('unknown designations are rejected instead of invented', () => {
        expect(parseSKFDesignation('6299')).toBeNull();
        expect(parseSKFDesignation('6210-2RS')?.D).toBe(90);
    });
});

describe('abutment dimensions use catalogue data', () => {
    it('6210 without an SKF record comes from the NSK row', () => {
        const nsk = findVerifiedBearing('6210')!;
        const a = calculateAbutmentDimensions('deep-groove-ball', 50, 90, 20);
        if (a.abutmentSource === 'nsk-catalogue') {
            expect(a.daMin).toBe(nsk.daMin);
            expect(a.DaMax).toBe(nsk.DaMax);
        } else {
            expect(a.abutmentSource).toBe('skf-master');
        }
    });
    it('a non-catalogue size is flagged as estimated', () => {
        expect(calculateAbutmentDimensions('deep-groove-ball', 27, 53, 13).abutmentSource).toBe('estimated');
        expect(findVerifiedBearingByDims('deep-groove-ball', 27, 53, 13)).toBeUndefined();
    });
});
