import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  validateFeaturePart,
  engineeringChecks,
  featurePartToPartDoc,
  roundProfile,
  resolveHole,
  resolveBearing,
  revolveTopAt,
  polygonArea,
  type AiFeaturePart,
} from '@/engines/cad/ai/aiFeaturePart';
import { buildFeaturePart } from '@/engines/cad/ai/aiFeatureBuild';
import { validateCadDocument } from '@/engines/cad/ai/aiCadSchema';

/** Recorded FORMAT D answers. */
export const REC_FLANGE = {
  format: 'part',
  name: 'Weld-neck style flange Ø160, 4 × M16 on PCD 125',
  materialId: 'steel-304',
  base: {
    type: 'revolve',
    profile: [
      { x: 30.15, y: 0 },
      { x: 80, y: 0 },
      { x: 80, y: 18, c: 1 },
      { x: 45, y: 18, r: 5 },
      { x: 45, y: 40, c: 1.5 },
      { x: 30.15, y: 40 },
    ],
  },
  features: [{ type: 'holes', id: 'bolts', size: 'M16', holeType: 'clearance', pcd: { diameter: 125, count: 4, startAngle: 45 } }],
};

export const REC_PLATE = {
  format: 'part',
  name: 'Bearing plate 200 × 150 × 12',
  materialId: 'al-6061-t6',
  base: { type: 'extrude', rect: { width: 200, depth: 150, cornerRadius: 10 }, thickness: 12 },
  features: [
    { type: 'holes', id: 'mount', size: 'M8', holeType: 'counterbore', positions: [{ x: -85, z: -60 }, { x: 85, z: -60 }, { x: 85, z: 60 }, { x: -85, z: 60 }] },
    { type: 'holes', id: 'cover', size: 'M6', holeType: 'tapped', positions: [{ x: -45, z: 0 }, { x: 45, z: 0 }] },
    { type: 'bore', id: 'seat', bearing: '6205', x: 0, z: 0 },
  ],
};

const pappusVolume = (pts: { x: number; y: number }[]) => {
  const A = polygonArea(pts);
  let cx = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    cx += (p.x + q.x) * (p.x * q.y - q.x * p.y);
  }
  cx /= 6 * A;
  return Math.abs(2 * Math.PI * cx * A);
};

const valid = (raw: unknown): AiFeaturePart => {
  const r = validateFeaturePart(raw as Record<string, any>);
  expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
  return r.part!;
};

describe('standard sizes come from the repo tables', () => {
  it('ISO 273 clearance, DIN 974-1 counterbore, DIN 7991 countersink, tap drill, bearing seat', () => {
    expect(resolveHole('M16', 'clearance')!.drill).toBe(17.5);
    const cb = resolveHole('M8', 'counterbore')!;
    expect([cb.drill, cb.cboreDiameter, cb.cboreDepth]).toEqual([9, 15, 8.6]);
    const cs = resolveHole('M10', 'countersink')!;
    expect([cs.drill, cs.csinkDiameter, cs.csinkAngle]).toEqual([11, 21.5, 90]);
    const tp = resolveHole('M6', 'tapped')!;
    expect([tp.drill, tp.threadPitch]).toEqual([5, 1]);
    expect(resolveHole('M7', 'clearance')).toBeNull();
    expect(resolveBearing('6205')).toEqual({ d: 25, D: 52, B: 15 });
    expect(cb.resolutions.every((r) => r.source && r.tier)).toBe(true);
  });

  it('every resolution is recorded with source and tier', () => {
    const p = valid(REC_PLATE);
    const sources = p.resolutions.map((r) => r.source).join(' | ');
    expect(sources).toContain('ISO 273');
    expect(sources).toContain('DIN 974-1');
    expect(sources).toContain('ISO 15');
    expect(p.resolutions.find((r) => r.quantity.includes('tap drill'))!.tier).toBe('heuristic');
  });
});

describe('FORMAT D validation', () => {
  it('routes through validateCadDocument', () => {
    const { doc, issues } = validateCadDocument(REC_FLANGE);
    expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(doc?.format).toBe('feature');
  });

  it('rejects sizes that are not in a table, negative radii and unknown features', () => {
    const r = validateFeaturePart({
      base: { type: 'revolve', profile: [{ x: -5, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }] },
      features: [{ type: 'holes', size: 'M7', positions: [{ x: 0, z: 0 }] }, { type: 'knurl' }, { type: 'bore', bearing: '9999' }],
    });
    expect(r.part).toBeNull();
    expect(r.issues.map((i) => i.code)).toEqual(expect.arrayContaining(['revolve-axis', 'hole-size', 'feature-type', 'bearing']));
  });
});

describe('profile fillets and chamfers', () => {
  it('rounds a 90° corner with tangent points r from the corner', () => {
    const { points, issues } = roundProfile([{ x: 0, y: 0 }, { x: 20, y: 0, r: 5 }, { x: 20, y: 20 }, { x: 0, y: 20 }], 'p');
    expect(issues).toEqual([]);
    expect(points.length).toBe(4 - 1 + 7);
    expect(points[1].x).toBeCloseTo(15);
    expect(points[7].y).toBeCloseTo(5);
  });

  it('a fillet larger than the adjacent wall is reported and left sharp', () => {
    const { points, issues } = roundProfile([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 4, r: 5 }, { x: 0, y: 4 }], 'p');
    expect(issues[0].code).toBe('fillet-too-large');
    expect(points.length).toBe(4);
  });

  it('revolveTopAt finds the face a hole starts from', () => {
    const prof = roundProfile(REC_FLANGE.base.profile as any, '').points;
    expect(revolveTopAt(prof, 62.5)).toBeCloseTo(18);
    expect(revolveTopAt(prof, 40)).toBeCloseTo(40);
  });
});

describe('engineering checks', () => {
  it('the recorded flange and plate pass', () => {
    expect(engineeringChecks(valid(REC_FLANGE))).toEqual([]);
    expect(engineeringChecks(valid(REC_PLATE))).toEqual([]);
  });

  it('edge distance, overlapping holes, blind depth, thread engagement, counterbore depth, missing material', () => {
    const p = valid({
      base: { type: 'extrude', rect: { width: 100, depth: 60 }, thickness: 6 },
      features: [
        { type: 'holes', id: 'a', size: 'M8', holeType: 'clearance', positions: [{ x: 44, z: 0 }] },
        { type: 'holes', id: 'b', size: 'M8', holeType: 'clearance', positions: [{ x: 0, z: 0 }, { x: 8, z: 0 }] },
        { type: 'holes', id: 'c', size: 'M6', holeType: 'tapped', depth: 4, positions: [{ x: -30, z: 15 }] },
        { type: 'holes', id: 'd', size: 'M8', holeType: 'counterbore', positions: [{ x: -30, z: -15 }] },
        { type: 'holes', id: 'e', size: 'M4', holeType: 'clearance', depth: 9, positions: [{ x: 20, z: 20 }] },
      ],
    });
    const codes = engineeringChecks(p).map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(['material-missing', 'edge-distance', 'min-wall', 'thread-engagement', 'counterbore-depth', 'depth-exceeds']));
  });

  it('a hole outside the part is reported', () => {
    const p = valid({ materialId: 'steel-s235', base: { type: 'extrude', circle: { diameter: 50 }, thickness: 10 }, features: [{ type: 'holes', size: 'M6', positions: [{ x: 30, z: 0 }] }] });
    expect(engineeringChecks(p).map((i) => i.code)).toContain('hole-outside');
  });
});

describe('feature kernel builds the parts (Part Studio regenerate)', () => {
  it('flange: revolve + 4 holes as one hole and a circular pattern; volume matches Pappus − holes', () => {
    const part = valid(REC_FLANGE);
    const doc = featurePartToPartDoc(part);
    expect(doc.features.map((f) => f.type)).toEqual(['sketch', 'revolve', 'hole', 'circularPattern']);
    const { build, issues } = buildFeaturePart(part);
    expect(issues).toEqual([]);
    const expected = pappusVolume(roundProfile(REC_FLANGE.base.profile as any, '').points) - 4 * Math.PI * (17.5 / 2) ** 2 * 18;
    expect(build!.volumeMm3 / expected).toBeGreaterThan(0.97);
    expect(build!.volumeMm3 / expected).toBeLessThan(1.01);
    build!.geometryMm.computeBoundingBox();
    const bb = build!.geometryMm.boundingBox!;
    expect(bb.min.y).toBeCloseTo(0, 3);
    expect(bb.max.y).toBeCloseTo(40, 3);
    expect(bb.max.x).toBeCloseTo(80, 0);
  });

  it('plate: extrude + counterbores + tapped holes + bearing bore; material removed matches the tables', () => {
    const part = valid(REC_PLATE);
    const { build, issues } = buildFeaturePart(part);
    expect(issues).toEqual([]);
    const rect = 200 * 150 - (4 - Math.PI) * 10 * 10; // rounded corners
    const solid = rect * 12;
    const removed =
      4 * (Math.PI * (15 / 2) ** 2 * 8.6 + Math.PI * (9 / 2) ** 2 * (12 - 8.6)) +
      2 * Math.PI * (5 / 2) ** 2 * 12 +
      Math.PI * 26 ** 2 * 12;
    expect(build!.volumeMm3 / (solid - removed)).toBeGreaterThan(0.985);
    expect(build!.volumeMm3 / (solid - removed)).toBeLessThan(1.01);
    build!.geometryMm.computeBoundingBox();
    expect(build!.geometryMm.boundingBox!.getSize(new THREE.Vector3()).y).toBeCloseTo(12, 3);
  });

  it('a hole that misses the part comes back as a kernel error for the repair round', () => {
    const part = valid({ materialId: 'steel-s235', base: { type: 'extrude', circle: { diameter: 50 }, thickness: 10 }, features: [{ type: 'holes', size: 'M6', positions: [{ x: 200, z: 0 }] }] });
    const { issues } = buildFeaturePart(part);
    expect(issues.some((i) => i.severity === 'error' && i.message.includes('no-intersection'))).toBe(true);
  });
});

describe('FORMAT D through the AI pipeline (recorded answers)', async () => {
  const { runAiCadPipeline } = await import('@/engines/cad/ai/aiCadPipeline');
  const { buildSolidFromAiDoc, featurePostCheck } = await import('@/engines/cad/AegisGenerativeEngine');
  const base = [{ role: 'system' as const, content: 'sys' }, { role: 'user' as const, content: 'make a flange' }];

  it('kernel error → repair round with the kernel message → fixed part with record and real mass', async () => {
    const missing = JSON.stringify({ ...REC_PLATE, features: [{ type: 'holes', id: 'x', size: 'M8', holeType: 'clearance', positions: [{ x: 400, z: 0 }] }] });
    const answers = [missing, '```json\n' + JSON.stringify(REC_PLATE) + '\n```'];
    const calls: any[] = [];
    const builds = new WeakMap();
    const r = await runAiCadPipeline({
      messages: base,
      chat: async (m) => {
        calls.push(m);
        return { text: answers[calls.length - 1] };
      },
      postCheck: (doc) => featurePostCheck(doc, builds),
    });
    expect(calls.length).toBe(2);
    expect(calls[1][calls[1].length - 1].content).toMatch(/hole-outside|no-intersection/);
    expect(r.doc.format).toBe('feature');
    const part = (r.doc as any).part;
    const solid = buildSolidFromAiDoc(r, { providerLabel: 'test', prompt: 'bearing plate', featureBuild: builds.get(part), now: '2026-11-15T00:00:00.000Z' });
    const fp = solid.featurePart!;
    expect(fp.partDoc.features.some((f) => f.type === 'hole')).toBe(true);
    // mass from kernel volume × 2.70 g/cm³
    expect(solid.estimatedMassKg).toBeCloseTo((fp.volumeMm3 / 1000) * 2.7 / 1000, 4);
    expect(fp.record.materialId).toBe('al-6061-t6');
    expect(fp.record.standards.length).toBeGreaterThanOrEqual(3);
    expect(fp.record.createdAt).toBe('2026-11-15T00:00:00.000Z');
    expect(solid.params).toMatchObject({ width: 200, depth: 150, height: 12 });
    expect(solid.standards).toEqual(expect.arrayContaining(['ISO 273', 'DIN 974-1', 'ISO 15']));
    expect(solid.methodology?.tier).toBe('heuristic');
  });

  it('a part without material gets a warning and no invented mass', async () => {
    const noMat = { ...REC_FLANGE, materialId: undefined };
    const builds = new WeakMap();
    const r = await runAiCadPipeline({ messages: base, chat: async () => ({ text: JSON.stringify(noMat) }), postCheck: (d) => featurePostCheck(d, builds) });
    expect(r.warnings.map((w) => w.code)).toContain('material-missing');
    const solid = buildSolidFromAiDoc(r, { providerLabel: 'test', featureBuild: builds.get((r.doc as any).part) });
    expect(solid.estimatedMassKg).toBeUndefined();
    expect(solid.featurePart!.record.massKg).toBeUndefined();
  });
});
