/**
 * Part Studio sheet metal v2: DIN 6935 K-factor, handbook material table, bend table,
 * edge-flange radius, jogs, DXF flat pattern and traceability metadata.
 *
 * Reference values are computed by hand from DIN 6935:2011-10:
 *   k = 0.65 + 0.5·lg(r/s) (r/s < 5), k = 1 (r/s ≥ 5);  K = k/2
 *   L = a + b + v,  v = π·(180° − β)/180°·(r + s/2·k) − 2·(r + s)·tan((180° − β)/2)
 */
import { describe, it, expect } from 'vitest';
import { regenerate, ORIGIN_PLANES, type PartDoc, type SketchFeature, type PlaneFrame } from '@/cad/part/features';
import { emptySketch, addPoint, addLine, type Sketch } from '@/cad/part/sketch';
import { baseFlangeSection, sheetMetalBody, sheetMetalFlatDxf, chainWithJogs } from '@/cad/part/advancedFeatures';
import {
  din6935CorrectionFactor, din6935KFactor, kFactorFor, kRuleOf, bendValues, bendTableCsv, sheetMetalPartMetadata,
} from '@/cad/part/sheetMetalRules';

const P = (x: number, y: number) => ({ x, y });

function polySketch(pts: [number, number][]): Sketch {
  let s = emptySketch('sk', 'sk');
  const ids: string[] = [];
  for (const [x, y] of pts) { const r = addPoint(s, x, y); s = r.sketch; ids.push(r.id); }
  for (let i = 0; i < ids.length - 1; i++) s = addLine(s, ids[i], ids[i + 1]).sketch;
  return s;
}
const sketchF = (id: string, plane: PlaneFrame, sketch: Sketch): SketchFeature => ({ id, type: 'sketch', name: id, plane, planeLabel: id, sketch, visible: false });

/** DIN 6935 correction v for bend angle α (deviation from flat), outer-mould-line legs. */
const vDin = (alphaDeg: number, r: number, s: number) => {
  const k = din6935CorrectionFactor(r, s);
  const a = (alphaDeg * Math.PI) / 180;
  return a * (r + (s / 2) * k) - 2 * (r + s) * Math.tan(a / 2);
};

describe('DIN 6935 position factor and K-factor', () => {
  it('follows k = 0.65 + 0.5·lg(r/s) below r/s = 5 and k = 1 above', () => {
    expect(din6935CorrectionFactor(2, 2)).toBeCloseTo(0.65, 12);
    expect(din6935CorrectionFactor(4, 2)).toBeCloseTo(0.65 + 0.5 * Math.log10(2), 12);
    expect(din6935CorrectionFactor(6, 2)).toBeCloseTo(0.65 + 0.5 * Math.log10(3), 12);
    expect(din6935CorrectionFactor(10, 2)).toBe(1);
    expect(din6935CorrectionFactor(30, 2)).toBe(1);
    expect(din6935KFactor(2, 2)).toBeCloseTo(0.325, 12);
    expect(din6935KFactor(10, 2)).toBe(0.5);
  });

  it('is (almost) continuous at r/s = 5 and monotonic, unlike a banded table', () => {
    // 0.65 + 0.5·lg 5 = 0.99949 — DIN 6935 as written leaves a 0.0005 step
    expect(Math.abs(din6935CorrectionFactor(4.999999, 1) - 1)).toBeLessThan(6e-4);
    let prev = 0;
    for (let rs = 0.65; rs <= 6; rs += 0.05) {
      const k = din6935KFactor(rs, 1);
      expect(k).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = k;
    }
  });

  it('holds k at its r/s = 0.65 value for sharper bends instead of going negative (closed hems)', () => {
    const kMin = din6935CorrectionFactor(0.65, 1);
    expect(din6935CorrectionFactor(0.05, 2)).toBeCloseTo(kMin, 12);
    expect(din6935KFactor(0, 2)).toBeGreaterThan(0.25);
  });

  it('material table (handbook, r/t bands) and manual rules', () => {
    expect(kFactorFor({ method: 'material', material: 'aluminum-soft' }, 1, 2)).toBe(0.33); // r/t 0.5
    expect(kFactorFor({ method: 'material', material: 'steel' }, 2, 2)).toBe(0.40); // r/t 1
    expect(kFactorFor({ method: 'material', material: 'stainless' }, 8, 2)).toBe(0.46); // r/t 4
    expect(kFactorFor({ method: 'manual', k: 0.44 }, 2, 2)).toBe(0.44);
    expect(kFactorFor({ method: 'din6935' }, 2, 2)).toBeCloseTo(0.325, 12);
  });

  it('maps old documents: kFactor > 0 = manual, 0 = DIN 6935', () => {
    expect(kRuleOf({ kFactor: 0.42 }).method).toBe('manual');
    expect(kRuleOf({ kFactor: 0 }).method).toBe('din6935');
    expect(kRuleOf({ kFactor: 0, kMethod: 'material', material: 'steel' })).toEqual({ method: 'material', k: 0, material: 'steel' });
  });

  it('BA, OSSB and BD of a 90° bend', () => {
    const { ba, ossb, bd } = bendValues(90, 2, 2, 0.325);
    expect(ba).toBeCloseTo((Math.PI / 2) * 2.65, 12);
    expect(ossb).toBeCloseTo(4, 12);
    expect(bd).toBeCloseTo(8 - ba, 12);
  });
});

describe('Developed length against DIN 6935 L = a + b + v', () => {
  it('90° bend (r/s = 1)', () => {
    const { result } = baseFlangeSection([P(0, 50), P(0, 0), P(60, 0)], 3, 3, 'left');
    expect(result!.developedLength).toBeCloseTo(110 + vDin(90, 3, 3), 9);
  });

  it('60° bend (opening angle 120°, tan form of v) and r/s = 2.5', () => {
    const a = (60 * Math.PI) / 180;
    const chain = [P(-50, 0), P(0, 0), P(60 * Math.cos(a), 60 * Math.sin(a))];
    const { result } = baseFlangeSection(chain, 2, 5, 'left');
    expect(result!.bends[0].angle).toBeCloseTo(60, 9);
    expect(result!.bends[0].k).toBeCloseTo(din6935KFactor(5, 2), 12);
    expect(result!.developedLength).toBeCloseTo(110 + vDin(60, 5, 2), 9);
  });

  it('r/s ≥ 5: neutral fibre at mid thickness (k = 1)', () => {
    const { result } = baseFlangeSection([P(0, 50), P(0, 0), P(60, 0)], 1, 6, 'left');
    expect(result!.kFactor).toBe(0.5);
    expect(result!.developedLength).toBeCloseTo(110 + (Math.PI / 2) * 6.5 - 14, 9);
  });
});

describe('Bend table, edge-flange radius and flat pattern', () => {
  const L = [P(0, 50), P(0, 0), P(60, 0)];
  const opts = { thickness: 2, bendRadius: 2, side: 'left' as const, w0: 0, w1: 80 };

  it('lists base bends in flat order, then edge bends, with BD = 2·OSSB − BA', () => {
    const { body } = sheetMetalBody(L, { ...opts, edge: { sides: 'front', length: 25, angle: 90, segments: [], flip: false, gap: 1 }, flat: true });
    const rows = body!.bendTable;
    expect(rows.map((r) => r.kind)).toEqual(['bend', 'edge', 'edge']);
    expect(rows.map((r) => r.id)).toEqual(['B1', 'B2', 'B3']);
    for (const r of rows) {
      expect(r.bd).toBeCloseTo(2 * r.ossb - r.ba, 12);
      expect(r.k).toBeCloseTo(0.325, 12);
    }
    // base bend centre line sits at the first straight + BA/2 in the flat
    const ba = (Math.PI / 2) * (2 + 0.325 * 2);
    expect(rows[0].a.x).toBeCloseTo(50 - 4 + ba / 2, 6);
    expect(rows[0].a.x).toBeCloseTo(rows[0].b.x, 9);
  });

  it('edge flanges take their own bend radius (DIN 6935 blank width a + b − BD)', () => {
    const strip = [P(0, 0), P(100, 0)];
    const edge = { sides: 'front' as const, length: 20, angle: 90, segments: [], flip: false, gap: 2 };
    const r2 = sheetMetalBody(strip, { ...opts, w1: 60, edge, flat: true }).body!;
    const r5 = sheetMetalBody(strip, { ...opts, w1: 60, edge: { ...edge, radius: 5 }, flat: true }).body!;
    const bd = (r: number) => bendValues(90, r, 2, din6935KFactor(r, 2)).bd;
    expect(r2.blank.width).toBeCloseTo(60 + 20 - bd(2), 6);
    expect(r5.blank.width).toBeCloseTo(60 + 20 - bd(5), 6);
    expect(r5.bendTable[0].radius).toBe(5);
    expect(r5.bendTable[0].k).toBeCloseTo(din6935KFactor(5, 2), 12);
  });

  it('hem bends are tagged in the bend table', () => {
    const { body } = sheetMetalBody([P(0, 0), P(100, 0)], { ...opts, hemEnd: { length: 10, gap: 2 }, flat: true });
    expect(body!.bendTable.map((r) => r.kind)).toEqual(['hem', 'hem']);
    expect(body!.bendTable[0].radius).toBeCloseTo(1, 9);
  });

  it('writes bend zones, the bend table and an R12 header into the DXF', () => {
    const { body } = sheetMetalBody(L, { ...opts, flat: true });
    const dxf = sheetMetalFlatDxf(body!, 2, 'T');
    expect(dxf).toContain('AC1009');
    expect(dxf).toContain('5_BEND_ZONE');
    expect(dxf).toContain('6_BEND_TABLE');
    expect(dxf).toMatch(/B1\s+UP\s+90\.0\s+2\.00 0\.325/);
    const csv = bendTableCsv(body!.bendTable);
    expect(csv.split('\n')[0]).toContain('k_factor');
    expect(csv.split('\n')[1]).toMatch(/^B1,bend,up,90\.00,2\.000,0\.3250,/);
  });
});

describe('Jog', () => {
  const opts = { thickness: 2, bendRadius: 2, side: 'left' as const, w0: 0, w1: 50 };

  it('inserts a square Z-step and keeps the overall length', () => {
    const j = chainWithJogs([P(0, 0), P(100, 0)], [{ segment: 0, position: 40, offset: 10, angle: 90, flip: false }]);
    expect(j.pts).toEqual([P(0, 0), P(40, 0), P(40, 10), P(100, 10)]);
    expect(j.segMap).toEqual([[0, 2]]);
    const { body } = sheetMetalBody([P(0, 0), P(100, 0)], { ...opts, jogs: [{ segment: 0, position: 40, offset: 10, angle: 90, flip: false }], flat: false });
    const g = body!.geometry; g.computeBoundingBox();
    expect(g.boundingBox!.max.x).toBeCloseTo(100, 3);
    expect(g.boundingBox!.max.y).toBeCloseTo(12, 3);
    // mid-surface: 36 + 4 + 58 straight + 2 × BA(90°, R2, K 0.325)
    expect(body!.section.developedLength).toBeCloseTo(98 + 2 * (Math.PI / 2) * 2.65, 9);
    const rows = body!.bendTable;
    expect(rows.map((r) => r.kind)).toEqual(['jog', 'jog']);
    expect(rows[0].up).not.toBe(rows[1].up);
  });

  it('angled jog: run = offset / tan(angle)', () => {
    const j = chainWithJogs([P(0, 0), P(100, 0)], [{ segment: 0, position: 30, offset: 10, angle: 45, flip: true }]);
    expect(j.pts[2].x).toBeCloseTo(40, 9);
    expect(j.pts[2].y).toBeCloseTo(-10, 9);
    expect(j.pts[3].y).toBeCloseTo(-10, 9);
  });

  it('rejects a jog that does not fit its segment', () => {
    expect(sheetMetalBody([P(0, 0), P(50, 0)], { ...opts, jogs: [{ segment: 0, position: 60, offset: 10, angle: 90, flip: false }], flat: false }).error).toBe('sm-jog');
  });

  it('edge flanges follow both straight parts of a jogged segment', () => {
    const { body } = sheetMetalBody([P(0, 0), P(100, 0)], {
      ...opts, jogs: [{ segment: 0, position: 40, offset: 10, angle: 90, flip: false }],
      edge: { sides: 'front', length: 15, angle: 90, segments: [0], flip: false, gap: 1 }, flat: false,
    });
    expect(body!.bendTable.filter((r) => r.kind === 'edge')).toHaveLength(2);
  });
});

describe('Part Studio history and traceability', () => {
  const doc = (extra: object): PartDoc => ({
    name: 'sm',
    features: [
      sketchF('s', ORIGIN_PLANES.XY, polySketch([[0, 50], [0, 0], [60, 0]])),
      { id: 'sm', type: 'sheetMetal', name: 'sm', sketchId: 's', thickness: 2, bendRadius: 2, depth: 80, direction: 'normal', side: 'left', kFactor: 0, flat: false, operation: 'new', ...extra },
    ],
  });

  it('DIN 6935 default: normative metadata with a deterministic hash', () => {
    const a = regenerate(doc({})).info.sm;
    const b = regenerate(doc({})).info.sm;
    expect(a.metadata.methodologyType).toBe('normative');
    expect(a.metadata.standardReference).toContain('DIN 6935');
    expect(a.metadata.calculationHash).toBe(b.metadata.calculationHash);
    expect(a.metadata.validationStatus).toBe('success');
    expect(a.bendTable).toHaveLength(1);
  });

  it('material K table + jog through the history; empirical tier, K from the table', () => {
    const r = regenerate(doc({ kMethod: 'material', material: 'steel', jogs: [{ segment: 1, position: 20, offset: 8, angle: 90, flip: false }] }));
    expect(r.errors.sm).toBeUndefined();
    const info = r.info.sm;
    expect(info.metadata.methodologyType).toBe('empirical');
    expect(info.bendTable.map((x) => x.kind)).toEqual(['bend', 'jog', 'jog']);
    for (const row of info.bendTable) expect(row.k).toBe(0.40);
    expect(info.metadata.calculationHash).not.toBe(regenerate(doc({})).info.sm.metadata.calculationHash);
  });

  it('warns when the inner radius is below the thickness', () => {
    const m = sheetMetalPartMetadata(
      { thickness: 3, bendRadius: 1, depth: 50, rule: { method: 'din6935' } },
      { developedLength: 100, rows: [{ id: 'B1', kind: 'bend', angle: 90, radius: 1, k: 0.3, ba: 3, ossb: 4, bd: 5, up: true, a: P(0, 0), b: P(0, 1) }], blank: { length: 100, width: 50 } },
    );
    expect(m.validationStatus).toBe('warning');
    expect(m.warnings![0]).toMatch(/B1/);
  });
});
