import { describe, it, expect } from 'vitest';
import type { SheetMetalSpec } from '@/design-studio/sheetMetalEngine';
import { calculateSheetMetalAnalysis, calcSheetMetalBA, calcSheetMetalBD, calcSheetMetalOSSB } from '@/design-studio/sheetMetalEngine';
import {
  withKFactor, kTableForMaterial, sheetMaterialFamily, buildFlatPattern, polygonArea, checkSheetMetal, bendTable, bendTableToCsv,
  flatPatternToDxf, bendAllowanceFromDeduction, flatPatternMetadata, minFlangeForDie, minBendRadiusRatio,
} from '@/design-studio/sheetMetalFlatPattern';

const base = (over: Partial<SheetMetalSpec>): SheetMetalSpec => ({
  name: 't', materialName: 'S235 steel', yieldStrengthMpa: 235, densityGcm3: 7.85, thickness: 3, length: 100, firstFlange: 60,
  bends: [{ id: 'b1', angle: 90, radius: 3, flange: 50, direction: 'up' }], ...over,
});

describe('flat length against hand calculation', () => {
  it('L bracket 60/50, t=3, r=3, K=0.40: L = 110 − BD = 104.597', () => {
    const a = calculateSheetMetalAnalysis(withKFactor(base({}), { kOverride: 0.4 }));
    const ba = (Math.PI / 2) * (3 + 0.4 * 3); // 6.5973
    const bd = 2 * 6 - ba;                    // OSSB = (3+3)·tan45 = 6
    expect(a.totalFlatLengthMm).toBeCloseTo(110 - bd, 3);
    expect(a.totalFlatLengthMm).toBeCloseTo(104.597, 3);
  });
  it('U bracket 45/90/45, t=2.5, r=3, K=0.40: L = 180 − 2·BD = 170.566', () => {
    const spec = base({ thickness: 2.5, firstFlange: 45, bends: [
      { id: 'b1', angle: 90, radius: 3, flange: 90, direction: 'up' }, { id: 'b2', angle: 90, radius: 3, flange: 45, direction: 'up' }] });
    const a = calculateSheetMetalAnalysis(withKFactor(spec, { kOverride: 0.4 }));
    const ba = (Math.PI / 2) * (3 + 0.4 * 2.5); // 6.2832
    expect(a.totalFlatLengthMm).toBeCloseTo(180 - 2 * (2 * 5.5 - ba), 3);
    expect(a.totalFlatLengthMm).toBeCloseTo(170.566, 3);
  });
});

describe('BA / BD and K-factor', () => {
  it('BA = π/180·angle·(r+K·t) and the BA ↔ BD round trip', () => {
    for (const [ang, r, t, k] of [[90, 2, 2, 0.4], [45, 3, 1.5, 0.35], [120, 1, 2, 0.33]] as const) {
      const ba = calcSheetMetalBA(ang, r, k, t);
      expect(ba).toBeCloseTo((Math.PI / 180) * ang * (r + k * t), 9);
      const bd = calcSheetMetalBD(ang, r, k, t);
      expect(bendAllowanceFromDeduction(ang, r, t, bd)).toBeCloseTo(ba, 9);
      expect(bd).toBeCloseTo(2 * calcSheetMetalOSSB(ang, r, t) - ba, 9);
    }
  });
  it('K table follows the material family and r/t; manual override wins', () => {
    expect(sheetMaterialFamily('EN AW-5052 H32')).toBe('aluminum-soft');
    expect(sheetMaterialFamily('EN AW-6061 T6')).toBe('aluminum-hard');
    expect(sheetMaterialFamily('304 stainless')).toBe('stainless');
    expect(sheetMaterialFamily('S235 steel')).toBe('steel');
    const st = kTableForMaterial('stainless');
    expect(st.map((r) => r.k)).toEqual([0.38, 0.42, 0.46, 0.49]);
    const rows = calculateSheetMetalAnalysis(withKFactor(base({ materialName: 'stainless 304' }))).rows;
    expect(rows[0].kFactor).toBe(0.42); // r/t = 1 → second band
    expect(calculateSheetMetalAnalysis(withKFactor(base({}), { kOverride: 0.31 })).rows[0].kFactor).toBe(0.31);
  });
});

describe('flat outline and reliefs', () => {
  const partial = base({ length: 100, bends: [{ id: 'b1', angle: 90, radius: 3, flange: 40, direction: 'up', widthMode: 'partial', offsetStart: 20, flangeWidth: 40, reliefWidth: 3, reliefDepth: 6, reliefType: 'rectangular' }] });
  it('full-width part is a rectangle of the flat length', () => {
    const fp = buildFlatPattern(base({}));
    expect(polygonArea(fp.outline)).toBeCloseTo(fp.length * 100, 2);
    expect(fp.outline).toHaveLength(4);
  });
  it('a partial flange narrows the blank after the bend and cuts reliefs', () => {
    const fp = buildFlatPattern(partial);
    const full = fp.length * 100;
    expect(Math.abs(polygonArea(fp.outline))).toBeLessThan(full);
    const bendStart = fp.segments.find((s) => s.kind === 'bend')!.x0;
    const ys = fp.outline.filter((p) => p.x > bendStart + 1).map((p) => p.y);
    expect(Math.min(...ys)).toBeCloseTo(20, 6); expect(Math.max(...ys)).toBeCloseTo(60, 6);
    // rectangular relief notch 3 wide, 6 deep on both sides, into the base flange
    const notch = fp.outline.filter((p) => Math.abs(p.x - (bendStart - 6)) < 1e-6);
    expect(notch.length).toBe(4);
    expect(notch.map((p) => p.y).sort((a, b) => a - b)).toEqual([17, 20, 60, 63]);
  });
  it('obround relief rounds the notch end; tear relief adds a slit and no notch', () => {
    const ob = buildFlatPattern({ ...partial, bends: [{ ...partial.bends[0], reliefType: 'obround' }] });
    expect(ob.outline.length).toBeGreaterThan(20);
    const tear = buildFlatPattern({ ...partial, bends: [{ ...partial.bends[0], reliefType: 'tear' }] });
    expect(tear.slits).toHaveLength(2);
    expect(tear.slits[0].b.x - tear.slits[0].a.x).toBeCloseTo(6, 6);
  });
});

describe('checks report warnings', () => {
  it('flags minimum radius, short flange, hole near bend and overlapping cut-outs', () => {
    const spec = base({
      materialName: 'EN AW-6061 T6', thickness: 3, bends: [{ id: 'b1', angle: 90, radius: 2, flange: 8, direction: 'up' }],
      cutouts: [
        { id: 'h1', type: 'round_hole', flangeIndex: 0, posU: 52, posV: 50, diameter: 6 },
        { id: 'h2', type: 'round_hole', flangeIndex: 0, posU: 20, posV: 50, diameter: 6 },
        { id: 'h3', type: 'round_hole', flangeIndex: 0, posU: 22, posV: 52, diameter: 6 },
      ],
    });
    const codes = checkSheetMetal(spec).map((c) => c.code);
    expect(codes).toContain('min-radius');
    expect(codes).toContain('min-flange');
    expect(codes).toContain('hole-near-bend');
    expect(codes).toContain('self-overlap');
    const clean = checkSheetMetal(base({ bends: [{ id: 'b1', angle: 90, radius: 3, flange: 50, direction: 'up' }] }));
    expect(clean).toHaveLength(0);
    expect(minFlangeForDie(3)).toBeCloseTo(0.7 * 24, 9);
    expect(minBendRadiusRatio('EN AW-6061 T6')).toBe(2.5);
  });
  it('side-edge flange gets an explicit warning, side flanges overlapping are an error', () => {
    const spec = base({ bends: [
      { id: 'b1', angle: 90, radius: 3, flange: 40, direction: 'up', edge: 'side_a', targetFlangeIndex: 0 },
      { id: 'b2', angle: 90, radius: 3, flange: 40, direction: 'up', edge: 'side_a', targetFlangeIndex: 0 }] });
    const c = checkSheetMetal(spec);
    expect(c.filter((x) => x.code === 'side-flange')).toHaveLength(2);
    expect(c.some((x) => x.code === 'self-overlap' && x.severity === 'error')).toBe(true);
  });
});

describe('bend table and DXF', () => {
  const spec = withKFactor(base({ bends: [
    { id: 'b1', angle: 90, radius: 3, flange: 50, direction: 'up' }, { id: 'b2', angle: 90, radius: 3, flange: 30, direction: 'down' }],
    cutouts: [{ id: 'h', type: 'round_hole', flangeIndex: 0, posU: 25, posV: 50, diameter: 8.5 }] }), { kOverride: 0.4 });
  it('bend table rows carry sequence, angle, radius, direction and BA', () => {
    const rows = bendTable(spec);
    expect(rows.map((r) => r.direction)).toEqual(['up', 'down']);
    expect(rows[0].ba).toBeCloseTo(6.597, 3);
    expect(bendTableToCsv(rows).split('\r\n')).toHaveLength(3);
  });
  it('DXF: outline and cut-outs on CUT, bend lines on BEND_UP / BEND_DOWN', () => {
    const dxf = flatPatternToDxf(spec).split('\n');
    const layersOf = (type: string) => dxf.flatMap((l, i) => (l === type && dxf[i - 1] === '0' ? [dxf[i + 2]] : []));
    expect(new Set(layersOf('LINE'))).toEqual(new Set(['CUT', 'BEND_UP', 'BEND_DOWN']));
    expect(layersOf('CIRCLE')).toEqual(['CUT']);
    expect(layersOf('LINE').filter((l) => l === 'BEND_UP')).toHaveLength(1);
    expect(layersOf('LINE').filter((l) => l === 'BEND_DOWN')).toHaveLength(1);
    expect(layersOf('LINE').filter((l) => l === 'CUT')).toHaveLength(4);
    expect(dxf.join('\n')).toContain('$INSUNITS');
    expect(dxf[dxf.length - 1]).toBe('EOF');
  });
  it('metadata cites the method and marks K values as non-normative', () => {
    const m = flatPatternMetadata(spec, 0);
    expect(m.standardReference).toContain('DIN 6935');
    expect(m.standardReference).toContain('not normative');
    expect(m.calculationHash).toHaveLength(16);
    expect(m.validationStatus).toBe('success');
  });
});

describe('persistence', () => {
  it('a manual K and the material table survive a JSON round trip (stored with the part)', () => {
    for (const spec of [withKFactor(base({}), { kOverride: 0.35 }), withKFactor(base({ materialName: 'stainless 304' }))]) {
      const copy = JSON.parse(JSON.stringify(spec));
      expect(calculateSheetMetalAnalysis(copy).totalFlatLengthMm).toBeCloseTo(calculateSheetMetalAnalysis(spec).totalFlatLengthMm, 9);
    }
  });
});

describe('legacy persisted K tables', () => {
  it('an open-ended band serialised as null (JSON of Infinity) still resolves', () => {
    const legacy = base({ kTable: [{ rtMin: 0, rtMax: null as unknown as number, k: 0.35 }] });
    expect(calculateSheetMetalAnalysis(legacy).rows[0].kFactor).toBe(0.35);
  });
});
