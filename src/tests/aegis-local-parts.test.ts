import { beforeEach, describe, expect, it, vi } from 'vitest';

const { chat } = vi.hoisted(() => ({ chat: vi.fn() }));
vi.mock('@/lib/ai/providers', async (orig) => ({ ...(await orig<object>()), streamChat: chat }));
vi.mock('@/lib/ai/aiSettingsStore', async (orig) => ({
  ...(await orig<object>()),
  getActiveConnection: () => ({ provider: 'openai', model: 'test', apiKey: 'test-key' }),
}));

import { generateSolidFromPrompt, generateSolidWithAI, interpretAiSolid, normalizePartParams } from '@/engines/cad/AegisGenerativeEngine';
import { generate2DCadFromPrompt, generate2DCadWithAI, MASTER_2D_CAD_TRAINING_PROMPT } from '@/engines/cad/Aegis2DCadEngine';
import { partsExtents, partVolumeMm3, reviewAssembly } from '@/engines/cad/AegisAssemblyReview';
import { localDesignParts } from '@/engines/cad/AegisLibraryParts';
import { readLocalPart } from '@/engines/cad/local/localParts';
import { aiCadTrainingPromptFor, FEW_SHOT_CAD_TRAINING_EXAMPLES } from '@/engines/cad/training/AegisCadTrainingKnowledge';
import { LIBRARY_REQUESTS, PART_LIBRARY_EXAMPLES } from '@/engines/cad/training/partLibraryTraining';

const answer = (v: unknown) => JSON.stringify(v);
const interpret = (v: any, prompt = '') => interpretAiSolid(v, prompt, [], 'Test', 'test');
/** Overall size of a request, largest side first. */
const sizeOf = (prompt: string) => {
  const b = partsExtents(localDesignParts(readLocalPart(prompt)!))!;
  return [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z].sort((p, q) => q - p).map((v) => Math.round(v * 10) / 10);
};

beforeEach(() => chat.mockReset());

describe('local part library', () => {
  // Request, noun, overall size (largest first), holes
  const CASES: [string, string, number[], number?][] = [
    ['150x80x12 plaka 4 M8 delik, ortada Ø30 delik', 'plate', [150, 80, 12], 5],
    ['250 ye 180 plaka 10 mm kalınlık 4 adet 9 mm delik', 'plate', [250, 180, 10], 4],
    ['200x100x8 plaka 6 M8 delik', 'plate', [200, 100, 8], 6],
    ['plate 100 by 50, 1/4 in thick', 'plate', [100, 50, 6.4]],
    ['çapı 35 boyu 120 kamalı mil', 'shaft', [120, 35, 34.3]],
    ['DIN 6885 kamalı mil kesiti: mil çapı Ø40mm boyu 100', 'shaft', [100, 40, 39.1]],
    ['Ø30x40, Ø40x80, Ø25x30 kademeli mil', 'shaft', [150, 40, 40]],
    ['IPE 200 kiriş 600 mm', 'section', [600, 200, 100]],
    ['60x40x3 kutu profil 300 mm', 'section', [300, 60, 40]],
    ['DN80 PN16 flanş', 'flange', [200, 200, 20], 8],
    ['kutu profil 40x40x100 1mm et kalınlığı', 'section', [100, 40, 40]],
  ];
  it.each(CASES)('%s', (prompt, noun, size, holes) => {
    const d = readLocalPart(prompt)!;
    expect(d.noun).toBe(noun);
    sizeOf(prompt).forEach((v, i) => expect(v).toBeCloseTo(size[i], 0));
    if (holes) expect(d.solid.holes.length + d.solid.cuts.length).toBe(holes);
  });

  it('does not read an alloy number as a bearing', () => {
    expect(readLocalPart('6061 alüminyum plaka 100x100x10')!.noun).toBe('plate');
    expect(readLocalPart('6205 rulman')!.noun).toBe('bearing');
  });

  it('removes the exact hole volume', () => {
    const drilled = localDesignParts(readLocalPart('100x100x10 plaka, ortada Ø40 delik')!)[0];
    // π/4 · 40² · 10 = 12566 mm³; a faceted circle is slightly smaller
    expect(100000 - partVolumeMm3(drilled)).toBeGreaterThan(12566 * 0.97);
    expect(100000 - partVolumeMm3(drilled)).toBeLessThan(12566 * 1.001);
  });

  it('says so when it does not know the part', () => {
    const s = generateSolidFromPrompt('bisiklet');
    expect(s.unrecognized).toBe(true);
    expect(s.reviewIssues!.length).toBe(1);
    const d = generate2DCadFromPrompt('bisiklet');
    expect(d.unrecognized).toBe(true);
    expect(d.entities).toHaveLength(0);
  });

  it('names the values it assumed', () => {
    expect(generateSolidFromPrompt('mil Ø30').explanation.en).toContain('Assumed');
    expect(generateSolidFromPrompt('çelik S235 mil Ø30x200').explanation.en).not.toContain('Assumed');
  });

  it('reads thread sizes of bolts and nuts', () => {
    expect(normalizePartParams('hex-bolt', { size: 'M16x60' })).toMatchObject({ length: 60 });
    expect(sizeOf('M16 somun')[1]).toBeGreaterThan(23);
  });
});

describe('training data', () => {
  const requests = [...LIBRARY_REQUESTS.matchAll(/"([^"]+)"/g)].map((m) => m[1]);

  it.each(requests)('library request "%s" builds and draws', (request) => {
    const solid = generateSolidFromPrompt(request);
    expect(solid.unrecognized).toBeUndefined();
    expect(solid.reviewIssues).toBeUndefined();
    const drawing = generate2DCadFromPrompt(request);
    expect(drawing.entities.length).toBeGreaterThan(4);
    expect(JSON.stringify(drawing.entities)).not.toMatch(/null|NaN/);
  });

  it('is part of both system prompts', () => {
    expect(aiCadTrainingPromptFor('80 lik flanş')).toContain(LIBRARY_REQUESTS);
    expect(MASTER_2D_CAD_TRAINING_PROMPT).toContain(LIBRARY_REQUESTS);
  });

  // FORMAT C (scene edit) and FORMAT D (feature part) examples go through the schema pipeline (aiCadPipeline tests)
  it.each([...FEW_SHOT_CAD_TRAINING_EXAMPLES.filter((e) => !('format' in e.output) && !('edits' in e.output)), ...PART_LIBRARY_EXAMPLES].map((e) => [e.prompt.slice(0, 50), e.output] as const))(
    'exemplar "%s" has no defect',
    (_, output) => {
      const s = interpret(output);
      expect(s.reviewIssues).toBeUndefined();
      const parts = s.assemblyParts;
      // The healer must have nothing to add to a training example
      const raw = (output as any).parts;
      if (parts && raw.every((p: any) => p.kind)) {
        expect(parts.map((p) => p.position.y)).toEqual(raw.map((p: any) => p.position.y));
        expect(partsExtents(parts)!.min.y).toBeCloseTo(0, 0);
      }
    }
  );
});

describe('AI answers', () => {
  it('builds a library part from its name', async () => {
    chat.mockResolvedValue(answer({ library: 'DN80 PN16 flange stainless', explanation: { tr: 'Flanş', en: 'Flange' } }));
    const s = await generateSolidWithAI('80 lik flanş');
    expect(chat).toHaveBeenCalledTimes(1);
    expect(s).toMatchObject({ aiSynthesized: true, materialId: 'steel-304' });
    expect(s.params.diameter).toBe(200);
    expect(s.holes).toHaveLength(8);
  });

  it('centres a placed library part and turns it', () => {
    const s = interpret({
      parts: [
        { name: 'base', kind: 'box', params: { width: 300, height: 20, depth: 100 }, position: { x: 0, y: 10, z: 0 } },
        { name: 'shaft', library: 'stepped shaft Ø30x40, Ø40x80, Ø25x30', position: { x: 0, y: 40, z: 0 }, rotation: { x: 0, y: 0, z: 90 } },
      ],
    });
    expect(s.reviewIssues).toBeUndefined();
    const b = partsExtents([s.assemblyParts![1]])!;
    expect([b.min.x, b.max.x, b.min.y, b.max.y].map(Math.round)).toEqual([-75, 75, 20, 60]);
  });

  it('stands a ready assembly on the given point', () => {
    const s = interpret({
      parts: [
        { name: 'base', kind: 'box', params: { width: 400, height: 20, depth: 300 }, position: { x: 0, y: 10, z: 0 } },
        { name: 'bearing unit', library: 'pillow block UCP205', position: { x: 100, y: 20, z: 0 }, rotation: { x: 0, y: 90, z: 0 } },
      ],
    });
    const b = partsExtents(s.assemblyParts!.slice(1))!;
    expect(b.min.y).toBeCloseTo(20, 1);
    expect((b.min.x + b.max.x) / 2).toBeCloseTo(100, 1);
    expect(b.max.z - b.min.z).toBeCloseTo(140, 0);
  });

  it('reports an unknown library request', () => {
    expect(interpret({ parts: [{ name: 'x', library: 'flux capacitor', position: {} }] }).reviewIssues!.join()).toContain('flux capacitor');
  });

  it('sends a wrong size and hole count back for correction', async () => {
    const plate = (w: number, xs: number[]) => ({
      name: 'plate', kind: 'plate', params: { width: w, height: 80, depth: 12 },
      holes: xs.flatMap((x) => [-25, 25].map((y) => ({ size: 'M8', x, y, face: 'front' }))),
    });
    chat.mockResolvedValueOnce(answer(plate(120, [0]))).mockResolvedValueOnce(answer(plate(150, [-60, 60])));
    const s = await generateSolidWithAI('150x80x12 plaka 4 M8 delik');
    const sent = chat.mock.calls[1][0].messages.at(-1).content;
    expect(sent).toContain('150 x 80 x 12');
    expect(sent).toContain('asks for 4');
    expect(s.params.width).toBe(150);
    expect(s.reviewIssues).toBeUndefined();
  });

  it('does not complain about an answer to an open request', () => {
    const plate = { name: 'p', kind: 'plate', params: { width: 90, height: 70, depth: 8 } };
    expect(interpret(plate, 'motor için bir montaj plakası').reviewIssues).toBeUndefined();
  });

  it('draws a library part in 2D and asks for missing sizes', async () => {
    chat.mockResolvedValueOnce(answer({ library: '150x80x12 plate 4x M8 holes' }));
    const d = await generate2DCadWithAI('150x80x12 plaka 4 M8 delik');
    expect(chat).toHaveBeenCalledTimes(1);
    expect(d).toMatchObject({ aiSynthesized: true, reviewIssues: undefined });

    chat.mockReset();
    chat.mockResolvedValue(answer({ entities: [{ geometry: { type: 'RECTANGLE', center: { x: 0, y: 0 }, width: 150, height: 80 } }] }));
    const bare = await generate2DCadWithAI('150x80x12 plaka');
    expect(chat.mock.calls[1][0].messages.at(-1).content).toContain('150, 80, 12');
    expect(bare.reviewIssues!.join()).toContain('150, 80, 12');
  });
});
