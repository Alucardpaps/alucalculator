/**
 * Regression — seal and guide housings against the maker tables they were read from:
 * Trelleborg Turcon Glyd Ring Table 100 (ISO 7425-1), Turcon Stepseal 2K Table XII (ISO 7425-2),
 * Slydring Tables VIII / XII (ISO 10766), Busak+Shamban D-A-S compact seal Table XLIII (ISO 6547),
 * lead-in chamfers Table II — and the 1:1 piston / gland sheets built from them.
 */
import { describe, expect, it } from 'vitest';
import {
    DAS_COMPACT_TYPE_A, SLYDRING_PISTON, SLYDRING_ROD, dasCompactFor, glydRingFor, leadInFor, slydringClearance, slydringFor, stepsealFor,
} from '@/data/mechanical/sealHousings';
import { buildCylinderPartSheets, type PartSheetInput } from '@/modules/mechanical/CylinderDesign/partDrawings';

const input = (bore: number, rod: number, over: Partial<PartSheetInput> = {}): PartSheetInput => ({
    medium: 'hydraulic_mineral_oil', bore_mm: bore, rod_mm: rod, stroke_mm: 300, tubeOD_mm: bore + 20, tubeLength_mm: 400,
    rodLength_mm: 420, pistonLength_mm: 30, glandLength_mm: 40, rearCapLength_mm: 45, pressure_bar: 160,
    tubeMaterial: 'E355', rodMaterial: 'CK45 chrome', oringCord_mm: 3, ...over,
});
const feat = (bore: number, rod: number, part: string, id: string, over: Partial<PartSheetInput> = {}) =>
    buildCylinderPartSheets(input(bore, rod, over)).sheets.find((s) => s.id === part)!.features.find((f) => f.id === id)!;

describe('Glyd Ring piston grooves (Table 100, standard series)', () => {
    it('catalogue rows: 63 → 52.0 / 4.2; 20 → 12.5 / 3.2; 50.8 → 39.8 / 4.2; 8 → 3.1 / 2.2', () => {
        for (const [D, d1, L1] of [[63, 52, 4.2], [20, 12.5, 3.2], [50.8, 39.8, 4.2], [8, 3.1, 2.2]] as const) {
            const r = glydRingFor(D)!;
            expect(Number((D - r.offset).toFixed(2))).toBe(d1);
            expect(r.width).toBe(L1);
        }
        expect(glydRingFor(100)!.offset).toBe(15.5);
        expect(glydRingFor(160)!.width).toBe(8.1);
    });
});

describe('Stepseal 2K rod grooves (Table XII, standard series)', () => {
    it('rod 20 → D1 30.7, L1 4.2 (catalogue example); rod 8 → 15.3 / 3.2; rod 45 → 60.1 / 6.3', () => {
        for (const [d, D1, L1] of [[20, 30.7, 4.2], [8, 15.3, 3.2], [45, 60.1, 6.3]] as const) {
            const r = stepsealFor(d)!;
            expect(Number((d + r.offset).toFixed(2))).toBe(D1);
            expect(r.width).toBe(L1);
        }
    });
});

describe('Slydring guide grooves (ISO 10766, Tables VIII / XII)', () => {
    it('piston d2 = DN − 5.00 for the 2.5 mm rings, rod D2 = dN + 5.00', () => {
        expect(SLYDRING_PISTON.find((s) => s.series === 'GP69')!).toMatchObject({ offset: 5, width: 9.7, thickness: 2.5 });
        expect(SLYDRING_ROD.find((s) => s.series === 'GR65')!).toMatchObject({ offset: 5, width: 5.6 });
        expect(slydringFor(SLYDRING_PISTON, 63)!.series).toBe('GP69');
        expect(slydringFor(SLYDRING_PISTON, 32)!.series).toBe('GP65');
        expect(slydringFor(SLYDRING_ROD, 36)!.series).toBe('GR65');
        expect(slydringClearance(63)).toMatchObject({ min: 0.25, max: 0.4 });
    });
});

describe('D-A-S compact seal set (Table XLIII)', () => {
    it('rows 32, 50, 100, 160', () => {
        expect(dasCompactFor(32)).toMatchObject({ d1: 24, d2: 28, L1: 15.5, d3: 31.4, L2: 3.2 });
        expect(dasCompactFor(50)).toMatchObject({ d1: 38, d2: 46, L1: 20.5, d3: 49.4, L2: 4.2 });
        expect(dasCompactFor(100)).toMatchObject({ d1: 86, d2: 96, L1: 22.5, d3: 99.4, L2: 5.2 });
        expect(dasCompactFor(160)).toMatchObject({ d1: 143, d2: 156, L1: 26.5, d3: 159.4, L2: 7.2, r: 0.8 });
        expect(DAS_COMPACT_TYPE_A.every((r) => r.d3 < r.bore)).toBe(true);
    });
    it('the Ø63 misprint (d3 63.4 > bore) is flagged, not used silently', () => {
        expect(dasCompactFor(63)!.d3Misprint).toBe(true);
        expect(feat(63, 36, 'piston', 'd3', { pistonSealing: 'compact' }).verified).toBe(false);
        expect(feat(50, 28, 'piston', 'd3', { pistonSealing: 'compact' }).verified).toBe(true);
    });
});

describe('lead-in chamfer (Table II)', () => {
    it('ΔD by groove width, at least 1.5 % of the diameter', () => {
        expect(leadInFor(4.2, 63)).toBe(1.9);
        expect(leadInFor(6.3, 100)).toBe(2.7);
        expect(leadInFor(8.1, 250)).toBe(3.75); // 1.5 % of 250 governs
    });
});

describe('1:1 piston and gland sheets', () => {
    it('Ø63 / Ø36 at 160 bar: Glyd groove 52.0 h9 × 4.2, guide 58.0 h8 × 9.7, land 62.5 h9 (gap 0.25)', () => {
        expect(feat(63, 36, 'piston', 'sealD').nominal_mm).toBe(52);
        expect(feat(63, 36, 'piston', 'sealD').spec).toBe('h9');
        expect(feat(63, 36, 'piston', 'sealW').nominal_mm).toBe(4.2);
        expect(feat(63, 36, 'piston', 'guideD').nominal_mm).toBe(58);
        expect(feat(63, 36, 'piston', 'guideW').nominal_mm).toBe(9.7);
        expect(feat(63, 36, 'piston', 'land').nominal_mm).toBe(62.5);
    });
    it('piston length grows to hold both guides, the seal and the lands', () => {
        expect(feat(63, 36, 'piston', 'length').nominal_mm).toBeGreaterThanOrEqual(2 * 9.7 + 4.2 + 4 * 3);
    });
    it('gland for rod 36: Stepseal D1 46.7 H9 × 4.2, guide D2 41.0 H8 × 5.6, guide bore 36.5 H9', () => {
        expect(feat(63, 36, 'gland', 'sealD').nominal_mm).toBe(46.7);
        expect(feat(63, 36, 'gland', 'sealW').nominal_mm).toBe(4.2);
        expect(feat(63, 36, 'gland', 'guideD').nominal_mm).toBe(41);
        expect(feat(63, 36, 'gland', 'guideW').nominal_mm).toBe(5.6);
        expect(feat(63, 36, 'gland', 'bore').nominal_mm).toBe(36.5);
        expect(feat(63, 36, 'gland', 'wiper').verified).toBe(false);
    });
    it('the tube lead-in comes from the seal table', () => {
        expect(feat(63, 36, 'tube', 'leadin').nominal_mm).toBe(1.9);
        expect(feat(63, 36, 'tube', 'leadin').verified).toBe(true);
    });
    it('pneumatic: no hydraulic seal tables are drawn', () => {
        expect(feat(63, 20, 'piston', 'sealGroove', { medium: 'pneumatic_air', pressure_bar: 6 }).verified).toBe(false);
    });
});
