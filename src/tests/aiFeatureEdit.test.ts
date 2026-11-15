import { describe, it, expect } from 'vitest';
import { validateFeaturePart, featurePartToSource } from '@/engines/cad/ai/aiFeaturePart';
import { validateCadDocument, describeSceneForAi } from '@/engines/cad/ai/aiCadSchema';
import { runAiCadPipeline } from '@/engines/cad/ai/aiCadPipeline';
import { buildSolidFromAiDoc, featurePostCheck } from '@/engines/cad/AegisGenerativeEngine';
import { REC_FLANGE, REC_PLATE } from './aiFeaturePart.test';
import { REC_SHAFT, REC_BOX } from './aiFeaturePart2.test';
import type { DesignPart } from '@/design-studio/designStore';

const part = (raw: unknown) => validateFeaturePart(raw as Record<string, any>).part!;

describe('FORMAT D source round-trip', () => {
  for (const [name, rec] of Object.entries({ REC_FLANGE, REC_PLATE, REC_SHAFT, REC_BOX })) {
    it(`${name}: source → validate → source is stable`, () => {
      const src = featurePartToSource(part(rec));
      const again = validateFeaturePart(src);
      expect(again.issues.filter((i) => i.severity === 'error')).toEqual([]);
      expect(featurePartToSource(again.part!)).toEqual(src);
    });
  }
});

const flangeScene = (): DesignPart[] => [
  {
    id: 'cad-flange',
    name: 'Hub flange',
    kind: 'imported-model',
    params: { diameter: 160, height: 40, aiFeatureSource: featurePartToSource(part(REC_FLANGE)) },
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#e2e8f0',
    visible: true,
    locked: false,
    parentId: null,
  },
];

describe('feature parts in the scene description and edits', () => {
  it('the scene shows the FORMAT D source instead of primitive params', () => {
    const rows = JSON.parse(describeSceneForAi(flangeScene() as any));
    expect(rows[0].kind).toBe('feature-part');
    expect(rows[0].featurePart.base.type).toBe('revolve');
    expect(rows[0].params).toBeUndefined();
  });

  it('a feature part must be edited with "part", not params', () => {
    const { doc, issues } = validateCadDocument({ edits: [{ target: 'cad-flange', params: { height: 50 } }] }, { scene: flangeScene() as any });
    expect(doc).toBeNull();
    expect(issues[0].code).toBe('edit-feature-part');
  });

  it('"make the flange 10 mm thicker and add 6 × M8 on a 120 PCD" rebuilds the feature tree; the overlap check fires', async () => {
    const src = featurePartToSource(part(REC_FLANGE)) as any;
    const thicker = {
      ...src,
      base: {
        type: 'revolve',
        profile: [
          { x: 30.15, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 28, c: 1 },
          { x: 45, y: 28, r: 5 }, { x: 45, y: 50, c: 1.5 }, { x: 30.15, y: 50 },
        ],
      },
      features: [...src.features, { type: 'holes', id: 'm8', size: 'M8', holeType: 'clearance', pcd: { diameter: 120, count: 6, startAngle: 0 } }],
    };
    const answer = JSON.stringify({ edits: [{ target: 'cad-flange', part: thicker }] });
    const scene = flangeScene();
    const builds = new WeakMap();
    const r = await runAiCadPipeline({
      messages: [{ role: 'user', content: 'x' }],
      chat: async () => ({ text: answer }),
      validate: { scene: scene as any },
      postCheck: (d) => featurePostCheck(d, builds),
    });
    // M8 holes 15° from the M16 holes on nearly the same circle: wall below 0.5 × Ø
    expect(r.warnings.some((w) => w.code === 'min-wall' && w.path.startsWith('edits[0].part'))).toBe(true);
    const solid = buildSolidFromAiDoc(r, { providerLabel: 'test', scene, featureBuilds: builds });
    const rb = solid.sceneEdit!.featureRebuilds!['cad-flange'];
    expect(rb).toBeDefined();
    expect(rb.partDoc.features.filter((f) => f.type === 'circularPattern')).toHaveLength(2);
    rb.geometryMm.computeBoundingBox();
    expect(rb.geometryMm.boundingBox!.max.y).toBeCloseTo(50, 3);
    expect((rb.source as any).features).toHaveLength(2);
    expect(rb.params.height).toBe(50);
    expect(rb.record.massKg).toBeGreaterThan(0);
  });
});
