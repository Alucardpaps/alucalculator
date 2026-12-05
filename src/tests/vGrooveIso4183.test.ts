import { describe, expect, it } from 'vitest';
import {
    ISO4183_GROOVES,
    iso4183GrooveAngle,
    iso4183Runout,
    resolveVGrooveSection,
    vGrooveGeometry,
    vGrooveRimContour,
    vGrooveCentres,
} from '@/engines/belts/vGroove';

/** ISO 4183:1995 Table 2, transcribed row by row: wd, b min, h min, e, tol e, Σ e, f min. */
const TABLE2: Record<string, [number, number, number, number, number, number, number]> = {
    Y: [5.3, 1.6, 4.7, 8, 0.3, 0.6, 6],
    Z: [8.5, 2, 7, 12, 0.3, 0.6, 7],
    SPZ: [8.5, 2, 9, 12, 0.3, 0.6, 7],
    A: [11, 2.75, 8.7, 15, 0.3, 0.6, 9],
    SPA: [11, 2.75, 11, 15, 0.3, 0.6, 9],
    B: [14, 3.5, 10.8, 19, 0.4, 0.8, 11.5],
    SPB: [14, 3.5, 14, 19, 0.4, 0.8, 11.5],
    C: [19, 4.8, 14.3, 25.5, 0.5, 1, 16],
    SPC: [19, 4.8, 19, 25.5, 0.5, 1, 16],
    D: [27, 8.1, 19.9, 37, 0.6, 1.2, 23],
    E: [32, 9.6, 23.4, 44.5, 0.7, 1.4, 28],
};

/** ISO 4183:1995 Table 5. */
const TABLE5: Record<string, number> = { Y: 20, Z: 50, A: 75, B: 125, C: 200, D: 355, E: 500, SPZ: 63, SPA: 90, SPB: 140, SPC: 224 };

describe('ISO 4183:1995 groove table', () => {
    it('matches Table 2 for every section', () => {
        for (const [s, [wd, b, h, e, et, es, f]] of Object.entries(TABLE2)) {
            const r = ISO4183_GROOVES[s as keyof typeof ISO4183_GROOVES];
            expect([r.wd, r.bMin, r.hMin, r.e, r.eTol, r.eSumTol, r.fMin], s).toEqual([wd, b, h, e, et, es, f]);
        }
    });

    it('matches Table 5 minimum datum diameters', () => {
        for (const [s, dmin] of Object.entries(TABLE5)) expect(ISO4183_GROOVES[s as keyof typeof ISO4183_GROOVES].ddMin, s).toBe(dmin);
    });

    it('selects the Table 4 groove angle at the break diameters', () => {
        expect(iso4183GrooveAngle('Y', 60)).toBe(32);
        expect(iso4183GrooveAngle('Y', 63)).toBe(36);
        expect(iso4183GrooveAngle('SPZ', 80)).toBe(34);
        expect(iso4183GrooveAngle('SPZ', 85)).toBe(38);
        expect(iso4183GrooveAngle('SPA', 118)).toBe(34);
        expect(iso4183GrooveAngle('A', 125)).toBe(38);
        expect(iso4183GrooveAngle('SPB', 190)).toBe(34);
        expect(iso4183GrooveAngle('SPB', 200)).toBe(38);
        expect(iso4183GrooveAngle('SPC', 315)).toBe(34);
        expect(iso4183GrooveAngle('C', 335)).toBe(38);
        expect(iso4183GrooveAngle('D', 475)).toBe(36);
        expect(iso4183GrooveAngle('D', 500)).toBe(38);
        expect(iso4183GrooveAngle('E', 600)).toBe(36);
        expect(iso4183GrooveAngle('E', 630)).toBe(38);
    });

    it('gives the Table 3 run-out bands', () => {
        expect(iso4183Runout(100)).toBe(0.2);
        expect(iso4183Runout(106)).toBe(0.3);
        expect(iso4183Runout(250)).toBe(0.4);
        expect(iso4183Runout(265)).toBe(0.5);
        expect(iso4183Runout(630)).toBe(0.6);
        expect(iso4183Runout(1000)).toBe(0.8);
        expect(iso4183Runout(1600)).toBe(1);
        expect(iso4183Runout(2500)).toBe(1.2);
    });

    it('resolves section ids from the belt-drive profile list', () => {
        expect(resolveVGrooveSection('spa')).toBe('SPA');
        expect(resolveVGrooveSection('Classical A / 13x8')).toBe('A');
        expect(resolveVGrooveSection('xpb')).toBe('SPB');
        expect(resolveVGrooveSection('pk')).toBeNull();
    });
});

describe('derived groove geometry (Figure 1)', () => {
    it('SPA dd 160, 38°: de = dd + 2b, groove widths from wd and tan(α/2)', () => {
        const g = vGrooveGeometry({ section: 'SPA', dd: 160, grooves: 3 });
        expect(g.alpha).toBe(38);
        expect(g.de).toBeCloseTo(165.5, 9);
        expect(g.dr).toBeCloseTo(138, 9);
        const t = Math.tan((19 * Math.PI) / 180);
        expect(g.b1).toBeCloseTo(11 + 2 * 2.75 * t, 9); // 12.894
        expect(g.b1).toBeCloseTo(12.894, 3);
        expect(g.bb).toBeCloseTo(11 - 2 * 11 * t, 9); // 3.425
        expect(g.faceWidth).toBeCloseTo(2 * 15 + 2 * 9, 9);
        expect(g.ddTolerance).toBeCloseTo(1.28, 9);
        expect(g.runout).toBe(0.3);
        expect(g.warnings).toEqual([]);
    });

    it('SPZ dd 63, 34°: groove width at datum line equals wd', () => {
        const g = vGrooveGeometry({ section: 'SPZ', dd: 63 });
        expect(g.alpha).toBe(34);
        const pts = vGrooveRimContour(g);
        const [edgeL, botL, botR, edgeR] = pts.slice(1, 5);
        // width at the datum radius, interpolated along the flanks
        const rd = g.dd / 2;
        const zAt = (a: { r: number; z: number }, b: { r: number; z: number }) => a.z + ((rd - a.r) / (b.r - a.r)) * (b.z - a.z);
        expect(zAt(botR, edgeR) - zAt(edgeL, botL)).toBeCloseTo(8.5, 9);
        // flank angle equals α/2 from the radial direction
        const flank = Math.atan2(botL.z - edgeL.z, edgeL.r - botL.r) * (180 / Math.PI);
        expect(flank).toBeCloseTo(17, 9);
        expect(edgeL.r - botL.r).toBeCloseTo(2 + 9, 9);
    });

    it('places groove centres at f + i·e and warns below dd min / f min', () => {
        const g = vGrooveGeometry({ section: 'B', dd: 100, grooves: 2, f: 10 });
        expect(vGrooveCentres(g)).toEqual([-g.faceWidth / 2 + 11.5, -g.faceWidth / 2 + 11.5 + 19]);
        expect(g.f).toBe(11.5);
        expect(g.warnings.length).toBe(2);
    });

    it('keeps a positive flat bottom for every section at both angles', () => {
        for (const s of Object.keys(TABLE2)) {
            const r = ISO4183_GROOVES[s as keyof typeof ISO4183_GROOVES];
            for (const dd of [r.ddMin, r.alphaBreak + 10]) {
                expect(vGrooveGeometry({ section: s as never, dd }).bb, `${s} ${dd}`).toBeGreaterThan(0);
            }
        }
    });
});
