/**
 * Regression — cylinder series data, ISO 286 part tolerances and the part-drawing exports.
 * References: Atos B137-29/E (ISO 6020-2 interchange dimensions), ISO 286-2 tables
 * (H8, H9, f7, f8 limit deviations), ISO 2768-1 class m, Festo DSBC (ISO 15552).
 */
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { ISO_6020_2, findIso6020Bore, findIso6020Rod, ISO_6020_2_FINISH } from '@/data/mechanical/hydraulicCylinderSeries';
import { boreOptionsFor, iso286Label } from '@/modules/mechanical/CylinderDesign/engine';
import { buildCylinderPartSheets, iso2768m, toleranceText, type PartSheetInput } from '@/modules/mechanical/CylinderDesign/partDrawings';
import { drawingScale, partSheetDxf, partSheetsCsv, partSheetsPdf } from '@/modules/mechanical/CylinderDesign/partExports';
import { ISO_CYLINDER_CATALOG, resolveCylinderCode } from '@/cad/blocks/dynamic/definitions/hydraulicCylinder';
import { findPneumaticSize } from '@/data/mechanical/pneumaticCylinderSeries';
import { parseDXF } from '@/cad/dxf/DxfParser';
import hydraulicCylinderSchema from '@/calculators/schemas-v2/hydraulic-cylinder';
import { createValidatedValue, type ValidatedEngineeringValue } from '@/types/engineering';

const hyd = (bore: number, rod: number, over: Partial<PartSheetInput> = {}): PartSheetInput => ({
    medium: 'hydraulic_mineral_oil', bore_mm: bore, rod_mm: rod, stroke_mm: 300, tubeOD_mm: bore + 20, tubeLength_mm: 400,
    rodLength_mm: 420, pistonLength_mm: 40, glandLength_mm: 50, rearCapLength_mm: 45, pressure_bar: 160,
    tubeMaterial: 'E355', rodMaterial: 'CK45 chrome', oringCord_mm: bore <= 63 ? 3 : 4, ...over,
});
const feature = (sheets: ReturnType<typeof buildCylinderPartSheets>['sheets'], part: string, id: string) =>
    sheets.find((s) => s.id === part)!.features.find((f) => f.id === id)!;

describe('ISO 6020-2 series (Atos B137-29/E)', () => {
    it('bores 25–200 and their rods', () => {
        expect(ISO_6020_2.map((b) => b.bore_mm)).toEqual([25, 32, 40, 50, 63, 80, 100, 125, 160, 200]);
        expect(findIso6020Bore(50)!.rods.map((r) => r.rod_mm)).toEqual([22, 28, 36]);
        expect(findIso6020Bore(100)!.rods.map((r) => r.rod_mm)).toEqual([45, 56, 70]);
        expect(findIso6020Bore(160)!.rods.map((r) => r.rod_mm)).toEqual([70, 90, 110]);
    });
    it('rod-end threads and mounting data', () => {
        expect(findIso6020Bore(50)!.rods.map((r) => r.kk)).toEqual(['M16×1.5', 'M20×1.5', 'M27×2']);
        expect(findIso6020Rod(100, 70)!.kk).toBe('M48×2');
        expect(findIso6020Rod(100, 70)!.a_mm).toBe(63);
        const b50 = findIso6020Bore(50)!;
        expect([b50.e_mm, b50.tg_mm, b50.rt, b50.cd_mm, b50.ee, b50.zj_mm]).toEqual([75, 52.3, 'M12×1.75', 20, 'G1/2', 159]);
        expect([findIso6020Bore(160)!.e_mm, findIso6020Bore(160)!.cd_mm, findIso6020Bore(160)!.tieRodTorque_nm]).toEqual([205, 56, 820]);
    });
    it('finish and stroke tolerance', () => {
        expect([ISO_6020_2_FINISH.boreFit, ISO_6020_2_FINISH.rodFit, ISO_6020_2_FINISH.boreRa_um]).toEqual(['H8', 'f7', 0.25]);
        expect(ISO_6020_2_FINISH.strokeTolerance(1000)).toEqual({ lower: 0, upper: 2 });
        expect(ISO_6020_2_FINISH.strokeTolerance(2000).upper).toBe(5);
    });
    it('the Cylinders tool offers the ISO 6020-2 rods for the tie-rod construction', () => {
        expect(boreOptionsFor('hydraulic_mineral_oil', 'tie_rod_iso6020_2').find((o) => o.boreD === 25)!.standardRods).toEqual([12, 18]);
        expect(boreOptionsFor('hydraulic_mineral_oil', 'tie_rod_iso6020_2').find((o) => o.boreD === 32)!.standardRods).toEqual([14, 22]);
    });
});

describe('ISO 286 limits on the part drawings', () => {
    it('iso286Label: Ø50 H8 → +0.039 / 0; Ø125 H8 → +0.063 (the old strings said +0.054)', () => {
        expect(iso286Label(50, 'H8')).toContain('+0.039');
        expect(iso286Label(125, 'H8')).toContain('+0.063');
        expect(iso286Label(90, 'f7')).toContain('−0.036 / −0.071');
    });
    it('Ø125 / Ø90 hydraulic: bore H8, rod f7, pin bore CD 45 H9, pin f8', () => {
        const { sheets } = buildCylinderPartSheets(hyd(125, 90));
        const bore = feature(sheets, 'tube', 'bore');
        expect([bore.upper_mm, bore.lower_mm, bore.ra_um]).toEqual([0.063, 0, 0.25]);
        const rod = feature(sheets, 'rod', 'rod');
        expect(rod.upper_mm).toBeCloseTo(-0.036, 9);
        expect(rod.lower_mm).toBeCloseTo(-0.071, 9);
        const cd = feature(sheets, 'rearCap', 'cd');
        expect([cd.nominal_mm, cd.upper_mm, cd.lower_mm]).toEqual([45, 0.062, 0]);
        const pin = feature(sheets, 'pin', 'pin');
        expect(pin.upper_mm).toBeCloseTo(-0.025, 9);
        expect(pin.lower_mm).toBeCloseTo(-0.064, 9);
        expect(pin.verified).toBe(false); // f8 pairing is practice, not printed
    });
    it('Ø50 / Ø28 and Ø80 / Ø56: rod thread KK, pilot B f9, CH h14', () => {
        const s50 = buildCylinderPartSheets(hyd(50, 28)).sheets;
        expect(feature(s50, 'rod', 'kk').spec).toBe('6g');
        expect(feature(s50, 'rod', 'kk').nominal_mm).toBe(20);
        const b = feature(s50, 'gland', 'b'); // B = 42 f9: −0.025 / −0.087
        expect(b.nominal_mm).toBe(42);
        expect(b.upper_mm).toBeCloseTo(-0.025, 9);
        expect(b.lower_mm).toBeCloseTo(-0.087, 9);
        const s80 = buildCylinderPartSheets(hyd(80, 56)).sheets;
        expect(feature(s80, 'rod', 'ch').nominal_mm).toBe(48); // CH 48 h14: 0 / −0.62
        expect(feature(s80, 'rod', 'ch').lower_mm).toBeCloseTo(-0.62, 9);
        expect(feature(s80, 'tieRod', 'rt').label).toContain('M16×2');
    });
    it('ISO 2768-m general tolerances', () => {
        expect([iso2768m(5), iso2768m(25), iso2768m(100), iso2768m(400), iso2768m(1000), iso2768m(1500)]).toEqual([0.1, 0.2, 0.3, 0.5, 0.8, 1.2]);
        const { sheets } = buildCylinderPartSheets(hyd(63, 36));
        expect(feature(sheets, 'tube', 'length').upper_mm).toBe(0.5); // 400 mm
    });
});

describe('pneumatic sheets (ISO 15552)', () => {
    for (const [bore, rod, kk] of [[32, 12, 10], [63, 20, 16], [125, 32, 27]] as const) {
        it(`Ø${bore}: rod Ø${rod}, KK M${kk}`, () => {
            const { sheets } = buildCylinderPartSheets({ ...hyd(bore, rod), medium: 'pneumatic_air', pressure_bar: 6 });
            expect(feature(sheets, 'rod', 'rod').nominal_mm).toBe(rod);
            expect(feature(sheets, 'rod', 'kk').nominal_mm).toBe(kk);
            expect(feature(sheets, 'rod', 'rod').verified).toBe(false); // f8 is practice, not ISO 15552
            expect(sheets.some((s) => s.id === 'tieRod')).toBe(false);
        });
    }
});

describe('static O-ring grooves (ISO 3601-2, two cord sizes)', () => {
    for (const [bore, cord] of [[50, 3], [100, 4]] as const) {
        it(`Ø${bore}, cord ${cord}: depth < cord, squeeze in band, root = D − 2H`, () => {
            const { sheets } = buildCylinderPartSheets(hyd(bore, findIso6020Bore(bore)!.rods[0].rod_mm, { oringCord_mm: cord }));
            const H = feature(sheets, 'oringGroove', 'depth').nominal_mm;
            const b = feature(sheets, 'oringGroove', 'width').nominal_mm;
            expect(H).toBeGreaterThan(0.6 * cord);
            expect(H).toBeLessThan(cord);
            expect(b).toBeGreaterThan(cord);
            expect(feature(sheets, 'oringGroove', 'rootDia').nominal_mm).toBeCloseTo(bore - 2 * H, 2);
            expect(feature(sheets, 'oringGroove', 'squeeze').spec).toMatch(/pass/);
        });
    }
});

describe('exports', () => {
    const { sheets } = buildCylinderPartSheets(hyd(63, 36));
    it('DXF per part carries geometry and the tolerances', () => {
        const dxf = partSheetDxf(sheets.find((s) => s.id === 'tube')!);
        expect(dxf).toContain('SECTION');
        expect(dxf).toContain('LINE');
        expect(dxf).toContain('H8');
        expect(dxf).toContain('EOF');
    });
    it('CSV has one row per feature', () => {
        const csv = partSheetsCsv(sheets).trim().split('\n');
        expect(csv.length).toBe(1 + sheets.reduce((n, s) => n + s.features.length, 0));
        expect(csv[0]).toContain('upper_mm');
    });
    it('drawing scale is an ISO 5455 scale', () => {
        expect(drawingScale(sheets[0])).toMatch(/^1:(1|2|5|10|20|50|100)$/);
    });
    it('PDF set has one A3 sheet per part', async () => {
        const bytes = await partSheetsPdf(sheets, { drawingNumber: 'CYL-63-36' });
        expect(String.fromCharCode(...bytes.slice(0, 5))).toBe('%PDF-');
        const doc = await PDFDocument.load(bytes);
        expect(doc.getPageCount()).toBe(sheets.length);
    }, 30000);
    it('negative deviations keep their sign in the PDF text (ASCII minus)', async () => {
        const rod = buildCylinderPartSheets(hyd(63, 36)).sheets.find((s) => s.id === 'rod')!;
        expect(toleranceText(rod.features[0])).toBe('f7 (-0.025 / -0.050)');
    }, 30000);
});

describe('2D dynamic cylinder block catalogue', () => {
    it('every ISO 15552 entry carries the ISO 15552 rod; every ISO 6020-2 entry a tabulated rod', () => {
        for (const spec of Object.values(ISO_CYLINDER_CATALOG)) {
            if (spec.series.includes('ISO 15552')) expect(spec.rodD).toBe(findPneumaticSize('iso15552', spec.boreD)!.rod_mm);
            else expect(findIso6020Rod(spec.boreD, spec.rodD)).toBeDefined();
        }
        expect(ISO_CYLINDER_CATALOG['P15552_63_20'].rodExtL).toBe(37);
        expect(ISO_CYLINDER_CATALOG['H6020_63_36'].barrelOD).toBe(90);
    });
    it('legacy codes from saved drawings still resolve', () => {
        expect(resolveCylinderCode('ISO_63_40').code).toBe('H6020_63_45');
        expect(resolveCylinderCode('nonsense').code).toBe('H6020_63_36');
    });
});

describe('exported DXF opens in the 2D CAD importer', () => {
    it('tube and rod DXF round-trip through parseDXF', () => {
        const { sheets } = buildCylinderPartSheets(hyd(80, 45));
        for (const id of ['tube', 'rod'] as const) {
            const sheet = sheets.find((s) => s.id === id)!;
            const parsed = parseDXF(partSheetDxf(sheet));
            const lines = sheet.prims.filter((p) => p.k === 'line').length;
            expect(parsed.entities.length).toBeGreaterThanOrEqual(lines);
            expect(JSON.stringify(parsed.entities)).toContain(id === 'tube' ? 'H8' : 'f7');
        }
    });
});

describe('V2 hydraulic-cylinder schema uses the ISO 6020-2 series', () => {
    const run = (over: Record<string, number | string>) => {
        const inputs: Record<string, ValidatedEngineeringValue> = {};
        for (const fld of hydraulicCylinderSchema.inputs) inputs[fld.key] = createValidatedValue((fld.key in over ? over[fld.key] : fld.defaultValue) as number, '-', 'user');
        return hydraulicCylinderSchema.calculationEngine(inputs);
    };
    it('50 kN at 160 bar: A = 31.25 cm², D = 63.1 → Ø80, smallest rod with S ≥ 3.5 → Ø36', () => {
        const r = run({ F: 50, P: 160, stroke: 500 });
        expect(Number(r.outputs.Ap.value)).toBeCloseTo(31.25, 9);
        expect(Number(r.outputs.boreStd.value)).toBe(80);
        expect(Number(r.outputs.rodStd.value)).toBe(36);
        expect(r.metadata?.standardReference).toContain('ISO 6020-2');
    });
    it('a requirement above Ø200 is flagged instead of inventing a 250 / 320 bore', () => {
        const r = run({ F: 600, P: 160, stroke: 500 });
        expect(Number(r.outputs.boreStd.value)).toBe(200);
        expect(r.verified).toBe(false);
    });
});
