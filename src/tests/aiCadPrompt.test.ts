import { describe, it, expect } from 'vitest';
import { FEW_SHOT_CAD_TRAINING_EXAMPLES, MASTER_AI_CAD_TRAINING_PROMPT } from '@/engines/cad/training/AegisCadTrainingKnowledge';
import { validateCadDocument, AI_CAD_KINDS, type ScenePartLike } from '@/engines/cad/ai/aiCadSchema';
import { checkDocGeometry } from '@/engines/cad/ai/aiCadPipeline';
import { VALID_KINDS } from '@/engines/cad/AegisGenerativeEngine';

// Scene used by the FORMAT C example ("p1" = flat base plate 200 × 12 × 150 on the floor)
const EDIT_SCENE: ScenePartLike[] = [
  { id: 'p1', name: 'Base plate', kind: 'box', params: { width: 200, height: 12, depth: 150 }, position: { x: 0, y: 6, z: 0 }, rotation: { x: 0, y: 0, z: 0 } },
];

describe('3D system prompt few-shot examples pass the kernel schema and geometry checks', () => {
  FEW_SHOT_CAD_TRAINING_EXAMPLES.forEach((ex, i) => {
    it(`example ${i + 1}: ${ex.prompt.slice(0, 60)}`, () => {
      const { doc, issues } = validateCadDocument(ex.output, { scene: EDIT_SCENE });
      expect(issues).toEqual([]);
      expect(doc).not.toBeNull();
      expect(checkDocGeometry(doc!, EDIT_SCENE)).toEqual([]);
    });
  });
});

describe('3D system prompt content', () => {
  it('lists only kinds the kernel knows', () => {
    for (const k of AI_CAD_KINDS) expect(VALID_KINDS.has(k as never)).toBe(true);
    const used = new Set([...MASTER_AI_CAD_TRAINING_PROMPT.matchAll(/"kind":"([\w-]+)"/g)].map((m) => m[1]));
    for (const k of used) expect(AI_CAD_KINDS as readonly string[]).toContain(k);
  });

  it('keeps the grounding rules and states the plate orientation and bolt origin', () => {
    expect(MASTER_AI_CAD_TRAINING_PROMPT).toContain('Y = 0 is the floor');
    expect(MASTER_AI_CAD_TRAINING_PROMPT).toContain('A plate STANDS UPRIGHT');
    expect(MASTER_AI_CAD_TRAINING_PROMPT).toContain('underside of the head');
    expect(MASTER_AI_CAD_TRAINING_PROMPT).toContain('ISO 273');
    expect(MASTER_AI_CAD_TRAINING_PROMPT).toMatch(/unverified/);
  });

  it('stays a reasonable size for small-context models', () => {
    // ~6k tokens: fits every connected provider including 8k-context local models
    expect(MASTER_AI_CAD_TRAINING_PROMPT.length).toBeLessThan(24000);
  });
});

describe('AI guide 3D examples (training modal) pass the same schema and geometry checks', async () => {
  const { GUIDE_3D } = await import('@/design-studio/v2/aiGuide/aiGuideData');
  GUIDE_3D.examples.forEach((ex, i) => {
    it(`guide example ${i + 1}: ${ex.title.en}`, () => {
      const { doc, issues } = validateCadDocument(ex.output);
      expect(issues).toEqual([]);
      expect(checkDocGeometry(doc!)).toEqual([]);
    });
  });
});

describe('FORMAT D examples in the prompt build in the feature kernel without warnings', async () => {
  const { buildFeaturePart } = await import('@/engines/cad/ai/aiFeatureBuild');
  FEW_SHOT_CAD_TRAINING_EXAMPLES.filter((ex) => (ex.output as { format?: string }).format === 'part').forEach((ex) => {
    it(ex.prompt.slice(0, 50), () => {
      const { doc } = validateCadDocument(ex.output);
      expect(doc?.format).toBe('feature');
      const { build, issues } = buildFeaturePart((doc as any).part);
      expect(issues).toEqual([]);
      expect(build!.volumeMm3).toBeGreaterThan(0);
    });
  });
});
