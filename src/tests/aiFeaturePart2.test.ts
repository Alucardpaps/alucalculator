import { describe, it, expect } from 'vitest';
import { validateFeaturePart, engineeringChecks, featurePartToPartDoc, keywayRow, type AiFeaturePart } from '@/engines/cad/ai/aiFeaturePart';
import { buildFeaturePart } from '@/engines/cad/ai/aiFeatureBuild';
import { findRangeRow, DIN_6885 } from '@/data/machiningStandards';

const valid = (raw: unknown): AiFeaturePart => {
  const r = validateFeaturePart(raw as Record<string, any>);
  expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
  return r.part!;
};
const vol = (raw: unknown) => {
  const { build, issues } = buildFeaturePart(valid(raw));
  expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
  return { v: build!.volumeMm3, issues, build: build! };
};

/** Recorded FORMAT D answers. */
export const REC_SHAFT = {
  format: 'part',
  name: 'Stepped shaft Ø25 with keyway',
  materialId: 'steel-4140',
  base: { type: 'revolve', profile: [{ x: 0, y: 0 }, { x: 10, y: 0, c: 1 }, { x: 10, y: 30 }, { x: 12.5, y: 30 }, { x: 12.5, y: 90 }, { x: 16, y: 90 }, { x: 16, y: 100 }, { x: 0, y: 100 }] },
  features: [
    { type: 'keyway', id: 'kw', from: 40, to: 80, angle: 0 },
    { type: 'holes', id: 'pin', size: 'M5', holeType: 'clearance', face: 'side', positions: [{ angle: 90, y: 15 }] },
  ],
};
export const REC_BOX = {
  format: 'part',
  name: 'Housing 120 × 80 × 60, 3 mm wall',
  materialId: 'al-6061-t6',
  base: { type: 'extrude', rect: { width: 120, depth: 80, cornerRadius: 8 }, thickness: 60 },
  features: [
    { type: 'shell', id: 'sh', thickness: 3, open: 'top' },
    { type: 'holes', id: 'cable', size: 'M12', holeType: 'clearance', face: 'front', positions: [{ x: 0, y: 30 }] },
  ],
};

describe('DIN 6885-1 keyway sizing', () => {
  it('uses the documented over-to ranges (Ø30 → 8 × 7, t1 4) and records the table', () => {
    expect(keywayRow(25)).toMatchObject({ b: 8, h: 7, t1: 4 });
    expect(keywayRow(30)).toMatchObject({ b: 8, t1: 4 });
    expect(findRangeRow(DIN_6885, 30)!.b).toBe(8); // helper fixed to the documented over-to ranges
    const p = valid(REC_SHAFT);
    const kw = p.features.find((f) => f.type === 'keyway') as any;
    expect([kw.shaftDiameter, kw.width, kw.depth]).toEqual([25, 8, 4]);
    expect(p.resolutions.some((r) => r.source.includes('DIN 6885-1'))).toBe(true);
  });

  it('a keyway across a shoulder is reported', () => {
    const p = valid({ ...REC_SHAFT, features: [{ type: 'keyway', from: 70, to: 95 }] });
    expect(engineeringChecks(p).map((i) => i.code)).toContain('keyway-shoulder');
  });

  it('a keyway on an extrude base is rejected', () => {
    const r = validateFeaturePart({ base: { type: 'extrude', rect: { width: 10, depth: 10 }, thickness: 10 }, features: [{ type: 'keyway', from: 0, to: 5 }] });
    expect(r.issues[0].code).toBe('keyway');
  });
});

describe('side-face features in the kernel', () => {
  it('shaft: keyseat removes about b × L × t1, radial hole goes through', () => {
    const plain = vol({ ...REC_SHAFT, features: [] }).v;
    const withKey = vol({ ...REC_SHAFT, features: [REC_SHAFT.features[0]] }).v;
    const obround = 8 * (40 - 8) + Math.PI * 16;
    const removed = plain - withKey;
    expect(removed / (obround * 4)).toBeGreaterThan(0.8);
    expect(removed / (obround * 4)).toBeLessThan(1.02);
    const withHole = vol({ ...REC_SHAFT, features: [REC_SHAFT.features[1]] }).v;
    const hole = plain - withHole;
    expect(hole / (Math.PI * 2.75 ** 2 * 20)).toBeGreaterThan(0.9);
    expect(hole / (Math.PI * 2.75 ** 2 * 20)).toBeLessThan(1.02);
    // Ø5.5 cross hole in the Ø20 step is above 0.25 × D: the rule of thumb flags it
    expect(engineeringChecks(valid(REC_SHAFT)).map((i) => i.code)).toEqual(['cross-hole']);
  });

  it('housing: shell leaves a 3 mm wall open at the top; front hole cuts only the wall', () => {
    const solid = vol({ ...REC_BOX, features: [] }).v;
    const shelled = vol({ ...REC_BOX, features: [REC_BOX.features[0]] }).v;
    const area = (w: number, d: number, r: number) => w * d - (4 - Math.PI) * r * r;
    const cavity = area(114, 74, 5) * 57;
    expect(solid - shelled).toBeGreaterThan(cavity * 0.98);
    expect(solid - shelled).toBeLessThan(cavity * 1.02);
    const full = vol(REC_BOX).v;
    const hole = shelled - full;
    // a through hole crosses both walls (front and back)
    expect(hole / (2 * Math.PI * 6.75 ** 2 * 3)).toBeGreaterThan(0.85);
    expect(hole / (2 * Math.PI * 6.75 ** 2 * 3)).toBeLessThan(1.1);
    const oneWall = shelled - vol({ ...REC_BOX, features: [REC_BOX.features[0], { ...REC_BOX.features[1], depth: 3 }] }).v;
    expect(oneWall / (Math.PI * 6.75 ** 2 * 3)).toBeGreaterThan(0.85);
    expect(oneWall / (Math.PI * 6.75 ** 2 * 3)).toBeLessThan(1.1);
    expect(engineeringChecks(valid(REC_BOX))).toEqual([]);
  });

  it('side holes outside the face are reported', () => {
    const p = valid({ ...REC_BOX, features: [{ type: 'holes', size: 'M12', face: 'left', positions: [{ z: 0, y: 58 }] }] });
    expect(engineeringChecks(p).map((i) => i.code)).toContain('hole-outside');
  });
});

describe('perimeter fillet and chamfer on an extruded plate', () => {
  const plate = { format: 'part', name: 'p', materialId: 'steel-s235', base: { type: 'extrude', rect: { width: 100, depth: 60, cornerRadius: 10 }, thickness: 12 } };
  const perimeter = 2 * (100 + 60) - 8 * 10 + 2 * Math.PI * 10;

  it('chamfer 2 on the top edge removes c²/2 × perimeter (one tangent chain)', () => {
    const base = vol({ ...plate, features: [] }).v;
    const r = vol({ ...plate, features: [{ type: 'edgeFillet', edge: 'top', kind: 'chamfer', size: 2 }] });
    expect(r.issues).toEqual([]);
    const fil = r.build.partDoc.features.find((f) => f.type === 'fillet') as any;
    expect(fil.edges.length).toBe(1);
    expect(fil.edges[0].closed).toBe(true);
    const removed = base - r.v;
    expect(removed / (2 * perimeter)).toBeGreaterThan(0.95);
    expect(removed / (2 * perimeter)).toBeLessThan(1.05);
  });

  it('fillet 2 on the bottom edge removes r²(1 − π/4) × perimeter', () => {
    const base = vol({ ...plate, features: [] }).v;
    const r = vol({ ...plate, features: [{ type: 'edgeFillet', edge: 'bottom', kind: 'fillet', size: 2 }] });
    const removed = base - r.v;
    const expected = 4 * (1 - Math.PI / 4) * perimeter;
    expect(removed / expected).toBeGreaterThan(0.9);
    expect(removed / expected).toBeLessThan(1.1);
  });

  it('sharp rectangle: four edge chains are picked', () => {
    const r = vol({ ...plate, base: { type: 'extrude', rect: { width: 100, depth: 60 }, thickness: 12 }, features: [{ type: 'edgeFillet', edge: 'top', kind: 'chamfer', size: 1 }] });
    const fil = r.build.partDoc.features.find((f) => f.type === 'fillet') as any;
    expect(fil.edges.length).toBe(4);
  });

  it('dress features are placed right after the base in the feature tree', () => {
    const doc = featurePartToPartDoc(valid({ ...REC_BOX, features: [REC_BOX.features[1], REC_BOX.features[0], { type: 'edgeFillet', edge: 'bottom', kind: 'chamfer', size: 1 }] }));
    expect(doc.features.map((f) => f.type)).toEqual(['sketch', 'extrude', 'fillet', 'shell', 'hole']);
  });
});
